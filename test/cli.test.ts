import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { base64Url, clearCredentials, loadCredentials, pkcePair, refresh, saveCredentials, SignInError } from "../src/auth.ts"
import { parseArgs, run, usage } from "../src/cli.ts"
import { detailText, isLocalTarget, localReplayRequest, prettyJson, redactedQueryNames, summaryLine, type RequestDetail } from "../src/commands.ts"
import { parseRpcBody } from "../src/mcp.ts"

const stripeEvent: RequestDetail = {
    id: "ks7abc",
    endpointId: "kd7xyz",
    method: "POST",
    path: "/webhooks/stripe",
    receivedAt: "2026-12-01T10:00:00.000Z",
    bodyBytes: 52,
    contentType: "application/json",
    status: "invalid",
    query: "attempt=2",
    headers: [
        { name: "Content-Type", value: "application/json", redacted: false },
        { name: "Stripe-Signature", value: "t=1,v1=abc", redacted: false },
        { name: "Authorization", value: "[redacted]", redacted: true },
        { name: "Host", value: "in.hookkeep.com", redacted: false },
        { name: "CF-Connecting-IP", value: "203.0.113.7", redacted: false },
    ],
    body: { encoding: "utf8", content: "{\"id\":\"evt_1\",\"type\":\"invoice.payment_failed\"}", bytes: 52, truncated: false },
}

describe("arguments", () => {
    test("commands, valued flags and switches are parsed", () => {
        expect(parseArgs(["replay", "ks7abc", "--to", "http://localhost:3000/hook", "--yes"])).toEqual({ command: "replay", positional: ["ks7abc"], flags: { to: "http://localhost:3000/hook", yes: true } })
        expect(parseArgs(["list", "--limit=5", "--json"])).toEqual({ command: "list", positional: [], flags: { limit: "5", json: true } })
        expect(parseArgs([]).command).toBe("help")
    })

    test("help prints the usage and unknown commands fail with it", async () => {
        const lines: string[] = []
        await run(["help"], (line) => lines.push(line))
        expect(lines).toEqual([usage])
        await expect(run(["frobnicate"], () => {})).rejects.toThrow('Unknown command "frobnicate"')
    })
})

describe("server answers", () => {
    test("plain JSON and event-stream answers are both read", () => {
        expect(parseRpcBody("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}")).toEqual({ jsonrpc: "2.0", id: 1, result: {} })
        expect(parseRpcBody("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":true}}\n\n")).toEqual({ jsonrpc: "2.0", id: 2, result: { ok: true } })
    })
})

describe("replay", () => {
    test("only loopback and private addresses are replayed from this machine", () => {
        for (const url of ["http://localhost:3000/x", "http://127.0.0.1:8080", "http://[::1]:3000", "http://10.0.0.5", "http://192.168.1.2", "http://172.20.0.3", "http://api.localhost"]) {
            expect(isLocalTarget(new URL(url))).toBe(true)
        }
        for (const url of ["https://staging.example.com/hook", "http://172.32.0.1", "https://8.8.8.8"]) {
            expect(isLocalTarget(new URL(url))).toBe(false)
        }
    })

    test("a local replay keeps the method, body, query and signature header, and drops redacted and hop headers", () => {
        const { url, init } = localReplayRequest(stripeEvent, new URL("http://localhost:3000/webhooks/stripe"))
        expect(url).toBe("http://localhost:3000/webhooks/stripe?attempt=2")
        expect(init.method).toBe("POST")
        expect(init.body).toBe(stripeEvent.body.content)
        const headers = init.headers as Headers
        expect(headers.get("stripe-signature")).toBe("t=1,v1=abc")
        expect(headers.get("x-hookkeep-replay-of")).toBe("ks7abc")
        expect(headers.has("authorization")).toBe(false)
        expect(headers.has("host")).toBe(false)
        expect(headers.has("cf-connecting-ip")).toBe(false)
    })

    test("a truncated body is refused rather than replayed incomplete", () => {
        expect(() => localReplayRequest({ ...stripeEvent, body: { ...stripeEvent.body, truncated: true } }, new URL("http://localhost:3000"))).toThrow("too large")
    })
})

describe("output", () => {
    test("summaries and details are readable, with JSON pretty-printed and secrets shown as redacted", () => {
        expect(summaryLine(stripeEvent)).toBe("2026-12-01 10:00:00  POST   /webhooks/stripe  52 B  ks7abc  signature FAILED")
        const detail = detailText(stripeEvent)
        expect(detail).toContain("POST /webhooks/stripe?attempt=2")
        expect(detail).toContain("Authorization: [redacted]")
        expect(detail).toContain("  \"type\": \"invoice.payment_failed\"")
    })
})

describe("sign-in", () => {
    test("the PKCE challenge is the base64url SHA-256 of the verifier", () => {
        const { verifier, challenge } = pkcePair()
        expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
        expect(challenge).toBe(base64Url(createHash("sha256").update(verifier).digest()))
    })
})

describe("shared sign-in", () => {
    test("two refreshes at once spend the refresh token once, and a sign-out is not undone", async () => {
        const directory = await mkdtemp(join(tmpdir(), "hookkeep-test-"))
        const previous = process.env.XDG_CONFIG_HOME
        process.env.XDG_CONFIG_HOME = directory
        const used: string[] = []
        let whileRefreshing = async () => {}
        const server = Bun.serve({
            port: 0,
            async fetch(request) {
                used.push(new URLSearchParams(await request.text()).get("refresh_token") ?? "")
                await whileRefreshing()
                return Response.json({ access_token: `access-${used.length}`, refresh_token: `refresh-${used.length}`, expires_in: 3600 })
            },
        })
        const expired = { clientId: "client", accessToken: "access-0", refreshToken: "refresh-0", expiresAt: 0, tokenEndpoint: `http://127.0.0.1:${server.port}/token` }
        try {
            await saveCredentials(expired)
            const [left, right] = await Promise.all([refresh(expired), refresh(expired)])
            expect(used).toEqual(["refresh-0"])
            expect(left.accessToken).toBe("access-1")
            expect(right.accessToken).toBe("access-1")
            whileRefreshing = clearCredentials
            await expect(refresh(left)).rejects.toBeInstanceOf(SignInError)
            expect(await loadCredentials()).toBeNull()
        } finally {
            await server.stop(true)
            if (previous === undefined) delete process.env.XDG_CONFIG_HOME
            else process.env.XDG_CONFIG_HOME = previous
            await rm(directory, { recursive: true })
        }
    })
})

describe("safe replay and exact bodies", () => {
    test("redacted query values are left out, and redirects are not followed", () => {
        const { url, init } = localReplayRequest({ ...stripeEvent, query: "attempt=2&token=[redacted]" }, new URL("http://localhost:3000/hook"))
        expect(url).toBe("http://localhost:3000/hook?attempt=2")
        expect(init.redirect).toBe("manual")
        expect(redactedQueryNames("attempt=2&token=[redacted]")).toEqual(["token"])
    })

    test("JSON is indented without changing any value", () => {
        expect(prettyJson('{"id":9007199254740993,"price":10.00,"note":"a, {b}: \\"c\\"","empty":{},"list":[1,[]]}')).toBe('{\n  "id": 9007199254740993,\n  "price": 10.00,\n  "note": "a, {b}: \\"c\\"",\n  "empty": {},\n  "list": [\n    1,\n    []\n  ]\n}')
        const sample = JSON.stringify({ a: [{ b: null, c: true }, "x"], d: -1.5e10 })
        expect(prettyJson(sample)).toBe(JSON.stringify(JSON.parse(sample), null, 2))
    })

    test("a body of the largest size is laid out quickly", () => {
        const body = `[${Array.from({ length: 90_000 }, (_, index) => `{"n":${index}.10}`).join(",")}]`
        const started = performance.now()
        expect(prettyJson(body)).toContain('"n": 89999.10')
        expect(performance.now() - started).toBeLessThan(2_000)
    })
})

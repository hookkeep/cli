import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { base64Url, pkcePair } from "../src/auth.ts"
import { parseArgs, run, usage } from "../src/cli.ts"
import { detailText, isLocalTarget, localReplayRequest, summaryLine, type RequestDetail } from "../src/commands.ts"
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

import { describe, expect, test } from "bun:test"
import type { RequestDetail } from "../../src/commands.ts"
import { bodyExtension, comparableText, documentName, replayTargetProblem } from "../src/requests.ts"

const request: RequestDetail = {
    id: "ks7abcdef",
    endpointId: "kd7xyz",
    method: "POST",
    path: "/webhooks/stripe",
    receivedAt: "2026-12-01T10:00:00.000Z",
    bodyBytes: 11,
    contentType: "application/json; charset=utf-8",
    status: "valid",
    query: "",
    headers: [
        { name: "Stripe-Signature", value: "t=1", redacted: false },
        { name: "Authorization", value: "[redacted]", redacted: true },
        { name: "content-type", value: "application/json", redacted: false },
    ],
    body: { encoding: "utf8", content: "{\"a\":1}", bytes: 7, truncated: false },
}

describe("request documents", () => {
    test("names are safe file names that tell two requests apart", () => {
        expect(documentName(request)).toBe("POST webhooks-stripe abcdef")
        expect(documentName({ ...request, path: "/" })).toBe("POST abcdef")
        expect(documentName({ ...request, path: "/../a b?c" })).toBe("POST ..-a-b-c abcdef")
    })

    test("the body opens with the right language", () => {
        expect(bodyExtension(request.contentType)).toBe("json")
        expect(bodyExtension("application/xml")).toBe("xml")
        expect(bodyExtension(null)).toBe("txt")
    })

    test("comparison ignores header order, id and time, and keeps credentials hidden", () => {
        const later = { ...request, id: "ks7zzzzzz", receivedAt: "2026-12-02T10:00:00.000Z", headers: [...request.headers].reverse() }
        expect(comparableText(later)).toBe(comparableText(request))
        expect(comparableText(request)).toContain("Authorization: [redacted]")
        expect(comparableText(request)).not.toContain("ks7abcdef")
    })
})

describe("replay target", () => {
    test("only full http and https URLs are accepted", () => {
        expect(replayTargetProblem("http://localhost:3000/webhooks")).toBeUndefined()
        expect(replayTargetProblem("https://staging.example.com")).toBeUndefined()
        expect(replayTargetProblem("localhost:3000")).toBeDefined()
        expect(replayTargetProblem("file:///etc/passwd")).toBeDefined()
        expect(replayTargetProblem("")).toBeDefined()
    })
})

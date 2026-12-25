import { callTool } from "./mcp.ts"

export type Endpoint = { id: string, name: string, url: string, requestCount: number, lastRequestAt: string | null }
export type RequestSummary = { id: string, endpointId: string, method: string, path: string, receivedAt: string, bodyBytes: number, contentType: string | null, status: string }
export type Header = { name: string, value: string, redacted: boolean }
export type RequestDetail = RequestSummary & { query: string, headers: Header[], body: { encoding: "none" | "utf8" | "base64", content: string, bytes: number, truncated: boolean } }
type Difference = { section: string, path: string, change: string, left: string | null, right: string | null }

export const maximumLocalBodyBytes = 1024 * 1024

export function summaryLine(request: RequestSummary) {
    const time = request.receivedAt.replace("T", " ").slice(0, 19)
    const status = request.status === "invalid" ? "  signature FAILED" : request.status === "valid" ? "  signature ok" : ""
    return `${time}  ${request.method.padEnd(6)} ${request.path}  ${request.bodyBytes} B  ${request.id}${status}`
}

export function prettyJson(text: string) {
    JSON.parse(text)
    const output: string[] = []
    let depth = 0
    let opened = false
    const line = () => `\n${"  ".repeat(depth)}`
    for (const [token] of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g)) {
        if (token === "}" || token === "]") {
            depth -= 1
            output.push(opened ? token : `${line()}${token}`)
            opened = false
            continue
        }
        if (opened) output.push(line())
        opened = token === "{" || token === "["
        if (opened) depth += 1
        if (depth > 200) return text
        output.push(token === "," ? `,${line()}` : token === ":" ? ": " : token)
    }
    return output.join("")
}

export function prettyBody(body: RequestDetail["body"]) {
    if (body.encoding === "none") return "(no body)"
    if (body.encoding === "base64") return `(binary, ${body.bytes} bytes)`
    try {
        return prettyJson(body.content)
    } catch {
        return body.content + (body.truncated ? "\n… (truncated)" : "")
    }
}

export function detailText(request: RequestDetail) {
    const target = `${request.path}${request.query === "" ? "" : `?${request.query}`}`
    return [
        `${request.method} ${target}`,
        `id ${request.id}  received ${request.receivedAt}  ${request.bodyBytes} bytes`,
        "",
        ...request.headers.map((header) => `${header.name}: ${header.redacted ? "[redacted]" : header.value}`),
        "",
        prettyBody(request.body),
    ].join("\n")
}

export function isLocalTarget(url: URL) {
    const host = url.hostname.replace(/^\[|\]$/g, "")
    return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
}

const skippedHeaders = new Set(["host", "content-length", "connection", "transfer-encoding", "accept-encoding", "expect", "keep-alive", "proxy-connection", "te", "trailer", "upgrade", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-forwarded-for", "x-forwarded-proto", "x-real-ip"])

const redactedValue = "[redacted]"

export function redactedQueryNames(query: string) {
    return query.split("&").filter((part) => part.endsWith(`=${redactedValue}`)).map((part) => part.slice(0, -redactedValue.length - 1))
}

function sendableQuery(query: string) {
    return query.split("&").filter((part) => !part.endsWith(`=${redactedValue}`)).join("&")
}

export function localReplayRequest(request: RequestDetail, target: URL): { url: string, init: RequestInit } {
    if (request.body.truncated) throw new Error("This request's body is too large to replay.")
    const headers = new Headers()
    for (const header of request.headers) {
        if (header.redacted || skippedHeaders.has(header.name.toLowerCase())) continue
        headers.append(header.name, header.value)
    }
    headers.set("x-hookkeep-replay-of", request.id)
    const body = request.body.encoding === "none" ? undefined : request.body.encoding === "base64" ? Buffer.from(request.body.content, "base64") : request.body.content
    const url = new URL(target)
    if (url.search === "") url.search = sendableQuery(request.query)
    return { url: url.toString(), init: { method: request.method, headers, redirect: "manual", ...(body === undefined || request.method === "GET" || request.method === "HEAD" ? {} : { body }) } }
}

export async function listEndpoints() {
    return (await callTool<{ endpoints: Endpoint[] }>("list_endpoints", {})).endpoints
}

export async function createEndpoint(name: string) {
    return (await callTool<{ endpoint: Endpoint }>("create_endpoint", { name })).endpoint
}

export async function listRequests(options: { endpointId?: string, limit?: number, text?: string }) {
    return (await callTool<{ requests: RequestSummary[] }>("list_requests", {
        ...(options.endpointId === undefined ? {} : { endpointId: options.endpointId }),
        ...(options.text === undefined ? {} : { text: options.text }),
        limit: options.limit ?? 20,
    })).requests
}

export async function getRequest(requestId: string, reveal = false) {
    return (await callTool<{ request: RequestDetail }>("get_request", { requestId, maxBodyBytes: maximumLocalBodyBytes, ...(reveal ? { revealSecrets: true } : {}) })).request
}

export async function compareRequests(left: string, right: string) {
    const result = await callTool<{ identical: boolean, differences: Difference[], truncated: boolean }>("compare_requests", { leftRequestId: left, rightRequestId: right })
    if (result.identical) return "The two requests are identical."
    const lines = result.differences.map((difference) => {
        const fmt = (value: string | null) => value ?? ""
        const sign = difference.change === "added" ? "+" : difference.change === "removed" ? "-" : "~"
        return `${sign} ${difference.section} ${difference.path}${difference.change === "changed" ? `: ${fmt(difference.left)} → ${fmt(difference.right)}` : difference.change === "added" ? ` = ${fmt(difference.right)}` : ` (was ${fmt(difference.left)})`}`
    })
    return [...lines, ...(result.truncated ? ["… more differences not shown"] : [])].join("\n")
}

export async function replayRemote(requestId: string, url: string, forwardSecrets: boolean) {
    return await callTool<{ targetHost: string, responseStatus: number, durationMs: number }>("replay_request", { requestId, url, ...(forwardSecrets ? { forwardSecrets: true } : {}) })
}

export async function replayLocal(requestId: string, target: URL, forwardSecrets: boolean) {
    const request = await getRequest(requestId, forwardSecrets)
    const { url, init } = localReplayRequest(request, target)
    const started = Date.now()
    const response = await fetch(url, init)
    return { responseStatus: response.status, durationMs: Date.now() - started, body: (await response.text()).slice(0, 500) }
}

export async function tail(options: { endpointId?: string, intervalMs?: number, print: (line: string) => void, signal?: AbortSignal }) {
    const seen = new Set((await listRequests({ ...options, limit: 50 })).map((request) => request.id))
    options.print("Waiting for new requests. Press Ctrl+C to stop.")
    while (options.signal?.aborted !== true) {
        await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 2000))
        const fresh = (await listRequests({ ...options, limit: 50 })).filter((request) => !seen.has(request.id)).reverse()
        for (const request of fresh) {
            seen.add(request.id)
            options.print(summaryLine(request))
        }
    }
}

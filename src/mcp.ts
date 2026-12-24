import { client, currentCredentials, refresh, serverUrl, SignInError, userAgent, type Credentials } from "./auth.ts"

export class ToolError extends Error {}

export function parseRpcBody(text: string): Record<string, unknown> {
    const trimmed = text.trim()
    if (trimmed.startsWith("{")) return JSON.parse(trimmed) as Record<string, unknown>
    const data = trimmed.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim())
    const last = data.at(-1)
    if (last === undefined) throw new Error("The HookKeep server sent an empty answer.")
    return JSON.parse(last) as Record<string, unknown>
}

let nextId = 1
let session: string | null = null
let initialized = false

export function resetSession() {
    session = null
    initialized = false
}

async function post(credentials: Credentials, message: Record<string, unknown>) {
    return await fetch(serverUrl, {
        method: "POST",
        headers: {
            authorization: `Bearer ${credentials.accessToken}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
            "user-agent": userAgent(),
            ...(session === null ? {} : { "mcp-session-id": session }),
        },
        body: JSON.stringify(message),
    })
}

async function rpc(method: string, params: Record<string, unknown>) {
    let credentials = await currentCredentials()
    const message = { jsonrpc: "2.0", id: nextId++, method, params }
    let response = await post(credentials, message)
    if (response.status === 401) {
        credentials = await refresh(credentials)
        response = await post(credentials, message)
        if (response.status === 401) throw new SignInError(`Your sign-in has expired. ${client.signInHint}`)
    }
    session = response.headers.get("mcp-session-id") ?? session
    const body = parseRpcBody(await response.text())
    if (body.error !== undefined) {
        const error = body.error as { message?: string }
        throw new Error(error.message ?? `HookKeep answered HTTP ${response.status}`)
    }
    return body.result as Record<string, unknown>
}

export async function callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    if (!initialized) {
        await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: client.id, version: client.version } })
        initialized = true
    }
    const result = await rpc("tools/call", { name, arguments: args })
    const content = Array.isArray(result.content) ? result.content as Array<{ type: string, text?: string }> : []
    if (result.isError === true) {
        throw new ToolError(content.map((item) => item.text ?? "").join(" ").trim() || "The tool call failed.")
    }
    return (result.structuredContent ?? {}) as T
}

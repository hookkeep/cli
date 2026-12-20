import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const serverUrl = process.env.HOOKKEEP_MCP_URL ?? "https://mcp.hookkeep.com/mcp"
export const userAgent = "hookkeep-cli/0.1.3"
export const scopes = ["account:read", "endpoints:read", "endpoints:write", "requests:read", "requests:replay"]

export type Credentials = {
    clientId: string
    accessToken: string
    refreshToken: string
    expiresAt: number
    tokenEndpoint: string
}

export function credentialsPath() {
    const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config")
    return join(base, "hookkeep", "credentials.json")
}

export async function loadCredentials(): Promise<Credentials | null> {
    try {
        return JSON.parse(await readFile(credentialsPath(), "utf8")) as Credentials
    } catch {
        return null
    }
}

export async function saveCredentials(credentials: Credentials) {
    const path = credentialsPath()
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, JSON.stringify(credentials), { mode: 0o600 })
    await chmod(path, 0o600)
}

export async function clearCredentials() {
    await rm(credentialsPath(), { force: true })
}

export function base64Url(bytes: Uint8Array) {
    return Buffer.from(bytes).toString("base64url")
}

export function pkcePair() {
    const verifier = base64Url(randomBytes(48))
    const challenge = base64Url(createHash("sha256").update(verifier).digest())
    return { verifier, challenge }
}

async function json(url: string, init: RequestInit = {}) {
    const response = await fetch(url, { ...init, headers: { "user-agent": userAgent, accept: "application/json", ...init.headers } })
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok || body === null) {
        const detail = typeof body?.error_description === "string" ? body.error_description : `HTTP ${response.status}`
        throw new Error(`${new URL(url).pathname}: ${detail}`)
    }
    return body
}

export async function discover() {
    const origin = new URL(serverUrl).origin
    const resource = await json(`${origin}/.well-known/oauth-protected-resource${new URL(serverUrl).pathname}`).catch(() => json(`${origin}/.well-known/oauth-protected-resource`))
    const issuer = Array.isArray(resource.authorization_servers) && typeof resource.authorization_servers[0] === "string" ? resource.authorization_servers[0] : origin
    const metadata = await json(`${issuer.replace(/\/$/, "")}/.well-known/oauth-authorization-server`)
    return {
        authorizationEndpoint: String(metadata.authorization_endpoint),
        tokenEndpoint: String(metadata.token_endpoint),
        registrationEndpoint: String(metadata.registration_endpoint),
    }
}

function openBrowser(url: string) {
    const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open"
    const args = process.platform === "win32" ? ["/c", "start", "", url] : [url]
    try {
        spawn(command, args, { stdio: "ignore", detached: true }).unref()
    } catch {
        return
    }
}

function waitForCode(state: string) {
    return new Promise<{ port: number, code: Promise<string> }>((resolveServer) => {
        let deliver: (code: string) => void = () => {}
        let fail: (error: Error) => void = () => {}
        const code = new Promise<string>((resolve, reject) => {
            deliver = resolve
            fail = reject
        })
        const server = createServer((request, response) => {
            const url = new URL(request.url ?? "/", "http://127.0.0.1")
            if (url.pathname !== "/callback") {
                response.writeHead(404).end()
                return
            }
            const received = url.searchParams.get("code")
            const ok = received !== null && url.searchParams.get("state") === state
            response.writeHead(ok ? 200 : 400, { "content-type": "text/plain; charset=utf-8" })
            response.end(ok ? "HookKeep CLI is signed in. You can close this tab." : "Sign-in failed. Run hookkeep login again.")
            server.close()
            if (ok) deliver(received)
            else fail(new Error(url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "Sign-in was not completed."))
        })
        server.listen(0, "127.0.0.1", () => {
            const address = server.address()
            resolveServer({ port: typeof address === "object" && address !== null ? address.port : 0, code })
        })
        setTimeout(() => {
            server.close()
            fail(new Error("Sign-in timed out after 5 minutes."))
        }, 5 * 60_000).unref()
    })
}

export async function login(log: (line: string) => void) {
    const endpoints = await discover()
    const state = base64Url(randomBytes(16))
    const { port, code } = await waitForCode(state)
    const redirectUri = `http://127.0.0.1:${port}/callback`
    const client = await json(endpoints.registrationEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: "HookKeep CLI", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
    })
    const clientId = String(client.client_id)
    const { verifier, challenge } = pkcePair()
    const authorize = new URL(endpoints.authorizationEndpoint)
    for (const [key, value] of Object.entries({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: scopes.join(" "),
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: serverUrl,
    })) authorize.searchParams.set(key, value)
    log("Opening your browser to sign in to HookKeep. If it does not open, visit:")
    log(authorize.toString())
    openBrowser(authorize.toString())
    const tokens = await json(endpoints.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: await code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: serverUrl }),
    })
    const credentials = toCredentials(tokens, clientId, endpoints.tokenEndpoint)
    await saveCredentials(credentials)
    return credentials
}

function toCredentials(tokens: Record<string, unknown>, clientId: string, tokenEndpoint: string, previousRefresh?: string): Credentials {
    return {
        clientId,
        tokenEndpoint,
        accessToken: String(tokens.access_token),
        refreshToken: typeof tokens.refresh_token === "string" ? tokens.refresh_token : previousRefresh ?? "",
        expiresAt: Date.now() + Number(tokens.expires_in ?? 3600) * 1000,
    }
}

export async function refresh(credentials: Credentials) {
    const tokens = await json(credentials.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: credentials.refreshToken, client_id: credentials.clientId, resource: serverUrl }),
    })
    const next = toCredentials(tokens, credentials.clientId, credentials.tokenEndpoint, credentials.refreshToken)
    await saveCredentials(next)
    return next
}

export async function currentCredentials() {
    const credentials = await loadCredentials()
    if (credentials === null) throw new Error("Not signed in. Run: npx hookkeep login")
    if (credentials.expiresAt - 60_000 > Date.now()) return credentials
    try {
        return await refresh(credentials)
    } catch {
        throw new Error("Your sign-in has expired. Run: npx hookkeep login")
    }
}

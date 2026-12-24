import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const serverUrl = process.env.HOOKKEEP_MCP_URL ?? "https://mcp.hookkeep.com/mcp"
export const client = {
    name: "HookKeep CLI",
    id: "hookkeep-cli",
    version: "0.1.4",
    signInHint: "Run: npx hookkeep login",
    signInAgain: "Run hookkeep login again.",
}
export const scopes = ["account:read", "endpoints:read", "endpoints:write", "requests:read", "requests:replay"]

export type Credentials = {
    clientId: string
    accessToken: string
    refreshToken: string
    expiresAt: number
    tokenEndpoint: string
}

export class SignInError extends Error {}

class HttpError extends Error {
    constructor(message: string, readonly status: number) {
        super(message)
    }
}

export function userAgent() {
    return `${client.id}/${client.version}`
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
    const temporary = `${path}.${process.pid}.${randomBytes(4).toString("hex")}`
    await writeFile(temporary, JSON.stringify(credentials), { mode: 0o600 })
    await rename(temporary, path)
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
    const response = await fetch(url, { ...init, headers: { "user-agent": userAgent(), accept: "application/json", ...init.headers } })
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok || body === null) {
        const detail = typeof body?.error_description === "string" ? body.error_description : `HTTP ${response.status}`
        throw new HttpError(`${new URL(url).pathname}: ${detail}`, response.status)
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

function waitForCode(state: string, signal?: AbortSignal) {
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
            response.end(ok ? `${client.name} is signed in. You can close this tab.` : `Sign-in failed. ${client.signInAgain}`)
            server.close()
            if (ok) deliver(received)
            else fail(new Error(url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "Sign-in was not completed."))
        })
        server.listen(0, "127.0.0.1", () => {
            const address = server.address()
            resolveServer({ port: typeof address === "object" && address !== null ? address.port : 0, code })
        })
        const stop = (reason: string) => {
            server.close()
            fail(new Error(reason))
        }
        signal?.addEventListener("abort", () => stop("Sign-in was cancelled."), { once: true })
        setTimeout(() => stop("Sign-in timed out after 5 minutes."), 5 * 60_000).unref()
    })
}

export async function login(log: (line: string) => void, openUrl: (url: string) => void = openBrowser, signal?: AbortSignal) {
    const endpoints = await discover()
    const state = base64Url(randomBytes(16))
    const { port, code } = await waitForCode(state, signal)
    code.catch(() => {})
    const redirectUri = `http://127.0.0.1:${port}/callback`
    const registered = await json(endpoints.registrationEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: client.name, redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
    })
    const clientId = String(registered.client_id)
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
    signal?.throwIfAborted()
    log("Opening your browser to sign in to HookKeep. If it does not open, visit:")
    log(authorize.toString())
    openUrl(authorize.toString())
    const tokens = await json(endpoints.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: await code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: serverUrl }),
    })
    signal?.throwIfAborted()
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

const refreshTimeout = 10_000
const staleLock = 20_000

async function withCredentialsLock<T>(work: () => Promise<T>): Promise<T> {
    const path = `${credentialsPath()}.lock`
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    for (;;) {
        try {
            await (await open(path, "wx", 0o600)).close()
            break
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
            const age = await stat(path).then((file) => Date.now() - file.mtimeMs, () => 0)
            if (age > staleLock) await rm(path, { force: true })
            else await new Promise((resolve) => setTimeout(resolve, 100))
        }
    }
    try {
        return await work()
    } finally {
        await rm(path, { force: true })
    }
}

async function requestRefresh(credentials: Credentials) {
    const saved = await loadCredentials()
    if (saved === null) throw new SignInError(`Not signed in. ${client.signInHint}`)
    if (saved.accessToken !== credentials.accessToken && saved.expiresAt - 60_000 > Date.now()) return saved
    try {
        const tokens = await json(saved.tokenEndpoint, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: saved.refreshToken, client_id: saved.clientId, resource: serverUrl }),
            signal: AbortSignal.timeout(refreshTimeout),
        })
        const next = toCredentials(tokens, saved.clientId, saved.tokenEndpoint, saved.refreshToken)
        if (await loadCredentials() === null) throw new SignInError(`Not signed in. ${client.signInHint}`)
        await saveCredentials(next)
        return next
    } catch (error) {
        if (!(error instanceof HttpError) || error.status >= 500 || error.status === 429) throw error
        throw new SignInError(`Your sign-in has expired. ${client.signInHint}`)
    }
}

export async function refresh(credentials: Credentials) {
    return await withCredentialsLock(async () => await requestRefresh(credentials))
}

export async function currentCredentials() {
    const credentials = await loadCredentials()
    if (credentials === null) throw new SignInError(`Not signed in. ${client.signInHint}`)
    if (credentials.expiresAt - 60_000 > Date.now()) return credentials
    return await refresh(credentials)
}

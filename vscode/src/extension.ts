import * as vscode from "vscode"
import { clearCredentials, client, loadCredentials, login, SignInError } from "../../src/auth.ts"
import { createEndpoint, detailText, getRequest, isLocalTarget, listEndpoints, listRequests, localReplayRequest, redactedQueryNames, replayLocal, replayRemote, type Endpoint, type RequestSummary } from "../../src/commands.ts"
import { resetSession } from "../../src/mcp.ts"
import { bodyExtension, bodyText, comparableText, documentName, receivedText, replayTargetProblem, requestLabel } from "./requests.ts"

type EndpointNode = { kind: "endpoint", endpoint: Endpoint }
type RequestNode = { kind: "request", request: RequestSummary }
type Node = EndpointNode | RequestNode
type State = "loading" | "signedOut" | "empty" | "ready" | "failed"

const scheme = "hookkeep"
const requestsPerEndpoint = 50
const pollMilliseconds = 15_000
const lastTargetKey = "lastReplayTarget"

function message(error: unknown) {
    return error instanceof Error ? error.message : String(error)
}

class Inbox implements vscode.TreeDataProvider<Node> {
    private readonly changed = new vscode.EventEmitter<Node | undefined>()
    private endpoints: Endpoint[] | null = null
    private polling = false
    private state: State = "loading"
    private rejectedToken: string | null = null
    readonly onDidChangeTreeData = this.changed.event

    constructor(private readonly log: vscode.LogOutputChannel) {}

    async setState(state: State) {
        this.state = state
        await vscode.commands.executeCommand("setContext", "hookkeep.state", state)
    }

    refresh() {
        this.endpoints = null
        this.changed.fire(undefined)
    }

    async poll() {
        if (this.polling) return
        this.polling = true
        try {
            if (this.endpoints === null) {
                const saved = await loadCredentials()
                if (this.state === "signedOut" && saved !== null && saved.accessToken !== this.rejectedToken) this.refresh()
                return
            }
            const next = await listEndpoints()
            if (this.endpoints === null || JSON.stringify(next) === JSON.stringify(this.endpoints)) return
            this.endpoints = next
            this.changed.fire(undefined)
        } catch (error) {
            if (error instanceof SignInError) this.refresh()
            else this.log.warn(message(error))
        } finally {
            this.polling = false
        }
    }

    getTreeItem(node: Node) {
        if (node.kind === "endpoint") {
            const { endpoint } = node
            const item = new vscode.TreeItem(endpoint.name, vscode.TreeItemCollapsibleState.Expanded)
            item.id = endpoint.id
            item.contextValue = "endpoint"
            item.iconPath = new vscode.ThemeIcon("inbox")
            item.description = `${endpoint.requestCount} ${endpoint.requestCount === 1 ? "request" : "requests"}`
            item.tooltip = endpoint.url
            return item
        }
        const { request } = node
        const item = new vscode.TreeItem(requestLabel(request))
        item.id = request.id
        item.contextValue = "request"
        item.iconPath = request.status === "invalid" ? new vscode.ThemeIcon("warning", new vscode.ThemeColor("list.warningForeground")) : new vscode.ThemeIcon("arrow-small-right")
        item.description = receivedText(request.receivedAt, new Date())
        item.tooltip = `${requestLabel(request)}\n${new Date(request.receivedAt).toLocaleString()}\n${request.bodyBytes} bytes${request.status === "invalid" ? "\nSignature check failed" : request.status === "valid" ? "\nSignature check passed" : ""}`
        item.command = { command: "hookkeep.open", title: "Open Request", arguments: [node] }
        return item
    }

    async getChildren(node?: Node): Promise<Node[]> {
        try {
            if (node === undefined) {
                if (await loadCredentials() === null) {
                    await this.setState("signedOut")
                    return []
                }
                this.endpoints ??= await listEndpoints()
                await this.setState(this.endpoints.length === 0 ? "empty" : "ready")
                return this.endpoints.map((endpoint) => ({ kind: "endpoint", endpoint }))
            }
            if (node.kind === "request") return []
            return (await listRequests({ endpointId: node.endpoint.id, limit: requestsPerEndpoint })).map((request) => ({ kind: "request", request }))
        } catch (error) {
            this.log.error(message(error))
            if (error instanceof SignInError) {
                this.rejectedToken = (await loadCredentials())?.accessToken ?? null
                await this.setState("signedOut")
                return []
            }
            if (node === undefined) await this.setState("failed")
            void vscode.window.showErrorMessage(`HookKeep: ${message(error)}`)
            return []
        }
    }
}

class RequestDocuments implements vscode.TextDocumentContentProvider {
    async provideTextDocumentContent(uri: vscode.Uri) {
        const request = await getRequest(uri.authority)
        if (uri.query === "body") return bodyText(request)
        return uri.query === "compare" ? comparableText(request) : detailText(request)
    }
}

function requestUri(request: RequestSummary, view: "" | "body" | "compare" = "") {
    const extension = view === "body" ? bodyExtension(request.contentType) : "txt"
    return vscode.Uri.from({ scheme, authority: request.id, path: `/${documentName(request)}.${extension}`, query: view })
}

async function requestFrom(target: unknown): Promise<RequestSummary | undefined> {
    if (typeof target === "object" && target !== null && "kind" in target) {
        const node = target as Node
        return node.kind === "request" ? node.request : undefined
    }
    const uri = target instanceof vscode.Uri ? target : vscode.window.activeTextEditor?.document.uri
    return uri?.scheme === scheme ? await getRequest(uri.authority) : undefined
}

async function show(uri: vscode.Uri) {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true })
}

async function pickRequest(requests: RequestSummary[], placeHolder: string) {
    const picked = await vscode.window.showQuickPick(requests.map((request) => ({ label: requestLabel(request), description: receivedText(request.receivedAt, new Date()), detail: request.id, request })), { placeHolder, matchOnDetail: true })
    return picked?.request
}

async function replay(context: vscode.ExtensionContext, log: vscode.LogOutputChannel, target: unknown) {
    const selected = await requestFrom(target)
    if (selected === undefined) return
    const value = await vscode.window.showInputBox({
        title: `Replay ${requestLabel(selected)}`,
        prompt: "Where should this request go? Local URLs are sent from this computer.",
        value: context.globalState.get(lastTargetKey, "http://localhost:3000/webhooks"),
        validateInput: replayTargetProblem,
        ignoreFocusOut: true,
    })
    if (value === undefined) return
    const url = new URL(value.trim())
    const local = isLocalTarget(url)
    const request = await getRequest(selected.id)
    const queryIsCopied = local && url.search === ""
    const redacted = [...request.headers.filter((header) => header.redacted).map((header) => header.name), ...(queryIsCopied ? redactedQueryNames(request.query).map((name) => `?${name}`) : [])]
    let forwardSecrets = false
    if (redacted.length > 0) {
        const choice = await vscode.window.showQuickPick([
            { label: "Leave credentials out", forward: false },
            { label: "Include credentials", description: redacted.join(", "), forward: true },
        ], { placeHolder: "This request carried credentials", ignoreFocusOut: true })
        if (choice === undefined) return
        forwardSecrets = choice.forward
    }
    const destination = local ? localReplayRequest(request, url).url : url.toString()
    const detail = `${local ? "It is sent from this computer." : "HookKeep sends it. Replay to a public URL needs the paid plan."} The receiving server may act on it, and it can't be taken back.${forwardSecrets ? ` Credentials are included: ${redacted.join(", ")}.` : ""}`
    if (await vscode.window.showWarningMessage(`Send ${requestLabel(selected)} to ${destination}?`, { modal: true, detail }, "Send") !== "Send") return
    await context.globalState.update(lastTargetKey, url.toString())
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Sending to ${url.host}…` }, async () => {
        try {
            return local ? await replayLocal(selected.id, url, forwardSecrets) : await replayRemote(selected.id, url.toString(), forwardSecrets)
        } catch (error) {
            if (!local || !(error instanceof TypeError)) throw error
            const cause = error.cause as { code?: string, message?: string } | undefined
            throw new Error(cause?.code === "ECONNREFUSED" ? `Nothing answered at ${url.host}. Is your server running?` : `The replay to ${url.host} failed: ${cause?.message ?? error.message}`)
        }
    })
    const summary = `${url.host} answered ${result.responseStatus} in ${result.durationMs} ms`
    log.info(`${requestLabel(selected)} (${selected.id}): ${summary}`)
    if ("body" in result && typeof result.body === "string" && result.body !== "") log.info(result.body)
    const notify = result.responseStatus >= 300 ? vscode.window.showWarningMessage : vscode.window.showInformationMessage
    void notify(`${summary}.`, "Show Log").then((choice) => {
        if (choice === "Show Log") log.show(true)
    })
}

async function compare(target: unknown, selection: unknown) {
    const nodes = Array.isArray(selection) ? (selection as Node[]).filter((node): node is RequestNode => node.kind === "request").map((node) => node.request) : []
    let pair = nodes
    if (nodes.length !== 2) {
        const first = await requestFrom(target)
        if (first === undefined) return
        const others = (await listRequests({ endpointId: first.endpointId, limit: requestsPerEndpoint })).filter((request) => request.id !== first.id)
        const second = await pickRequest(others, `Compare ${requestLabel(first)} with`)
        if (second === undefined) return
        pair = [first, second]
    }
    const [older, newer] = [...pair].sort((left, right) => left.receivedAt.localeCompare(right.receivedAt))
    if (older === undefined || newer === undefined) return
    const now = new Date()
    await vscode.commands.executeCommand("vscode.diff", requestUri(older, "compare"), requestUri(newer, "compare"), `${requestLabel(newer)}: ${receivedText(older.receivedAt, now)} ↔ ${receivedText(newer.receivedAt, now)}`)
}

async function search() {
    const words = await vscode.window.showInputBox({ title: "Search webhooks", prompt: "Words in the path, headers or body, such as invoice.payment_failed" })
    if (words === undefined || words.trim() === "") return
    const requests = await listRequests({ text: words.trim(), limit: requestsPerEndpoint })
    if (requests.length === 0) {
        void vscode.window.showInformationMessage(`No captured webhook contains "${words.trim()}".`)
        return
    }
    const request = await pickRequest(requests, `${requests.length} found`)
    if (request !== undefined) await show(requestUri(request))
}

export function activate(context: vscode.ExtensionContext) {
    client.name = "HookKeep for VS Code"
    client.id = "hookkeep-vscode"
    client.version = String(context.extension.packageJSON.version)
    client.signInHint = "Sign in from the HookKeep view."
    client.signInAgain = "Go back to your editor and sign in again."

    const log = vscode.window.createOutputChannel("HookKeep", { log: true })
    const inbox = new Inbox(log)
    const view = vscode.window.createTreeView("hookkeep.inbox", { treeDataProvider: inbox, canSelectMany: true, showCollapseAll: true })

    const command = (name: string, run: (...values: unknown[]) => Promise<void>) => vscode.commands.registerCommand(`hookkeep.${name}`, async (...values: unknown[]) => {
        try {
            await run(...values)
        } catch (error) {
            if (error instanceof vscode.CancellationError) return
            log.error(message(error))
            if (error instanceof SignInError) {
                inbox.refresh()
                const choice = await vscode.window.showErrorMessage("HookKeep: you need to sign in first.", "Sign In")
                if (choice === "Sign In") await vscode.commands.executeCommand("hookkeep.signIn")
                return
            }
            void vscode.window.showErrorMessage(`HookKeep: ${message(error)}`)
        }
    })

    const timer = setInterval(() => {
        if (view.visible && vscode.window.state.focused) void inbox.poll()
    }, pollMilliseconds)

    context.subscriptions.push(
        log,
        view,
        { dispose: () => clearInterval(timer) },
        view.onDidChangeVisibility(({ visible }) => {
            if (visible) void inbox.poll()
        }),
        vscode.workspace.registerTextDocumentContentProvider(scheme, new RequestDocuments()),
        command("signIn", async () => {
            await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Finish signing in to HookKeep in your browser.", cancellable: true }, async (_, token) => {
                const controller = new AbortController()
                const cancelled = new Promise<never>((_resolve, reject) => token.onCancellationRequested(() => {
                    controller.abort()
                    reject(new vscode.CancellationError())
                }))
                const openUrl = (url: string) => {
                    void vscode.env.openExternal(vscode.Uri.parse(url.replaceAll("+", "%20"), true)).then(undefined, (error: unknown) => log.error(message(error)))
                }
                await Promise.race([cancelled, login(() => {}, openUrl, controller.signal)])
            })
            resetSession()
            inbox.refresh()
            void vscode.window.showInformationMessage("Signed in to HookKeep.")
        }),
        command("signOut", async () => {
            await clearCredentials()
            resetSession()
            inbox.refresh()
        }),
        command("refresh", async () => inbox.refresh()),
        command("search", search),
        command("createEndpoint", async () => {
            const name = await vscode.window.showInputBox({ title: "Create an endpoint", prompt: "Name it after the sender, such as stripe-test", validateInput: (value) => value.trim() === "" ? "Enter a name." : undefined })
            if (name === undefined) return
            const endpoint = await createEndpoint(name.trim())
            await vscode.env.clipboard.writeText(endpoint.url)
            inbox.refresh()
            void vscode.window.showInformationMessage(`Created ${endpoint.name} and copied its URL. Paste it into the sender's webhook settings.`)
        }),
        command("copyUrl", async (target) => {
            const node = target as Node | undefined
            if (node?.kind !== "endpoint") return
            await vscode.env.clipboard.writeText(node.endpoint.url)
            vscode.window.setStatusBarMessage(`Copied the URL of ${node.endpoint.name}`, 3000)
        }),
        command("open", async (target) => {
            const request = await requestFrom(target)
            if (request !== undefined) await show(requestUri(request))
        }),
        command("openBody", async (target) => {
            const request = await requestFrom(target)
            if (request !== undefined) await show(requestUri(request, "body"))
        }),
        command("replay", async (target) => await replay(context, log, target)),
        command("compare", async (target, selection) => await compare(target, selection)),
    )
}

import { createInterface } from "node:readline/promises"
import { clearCredentials, login } from "./auth.ts"
import { compareRequests, createEndpoint, detailText, getRequest, isLocalTarget, listEndpoints, listRequests, replayLocal, replayRemote, summaryLine, tail } from "./commands.ts"

export const usage = `HookKeep CLI: capture, inspect and replay webhooks.

  hookkeep login                     Sign in to HookKeep in your browser
  hookkeep logout                    Forget the saved sign-in
  hookkeep endpoints                 List your endpoints and their URLs
  hookkeep create <name>             Create a permanent endpoint and print its URL
  hookkeep list [--endpoint <id>] [--limit <n>] [--search <words>]
                                     Recent captured requests, newest first
  hookkeep tail [--endpoint <id>]    Print new requests as they arrive
  hookkeep inspect <request-id> [--reveal]
                                     One request in full: headers and body
  hookkeep diff <id-a> <id-b>        What changed between two requests
  hookkeep replay <request-id> --to <url> [--yes] [--forward-secrets]
                                     Send a captured request again. Local URLs
                                     (localhost, 127.0.0.1, private networks) are
                                     sent from this machine; public URLs from HookKeep.

  --json prints the raw result. Docs: https://hookkeep.com/docs?ref=npm`

export type Parsed = { command: string, positional: string[], flags: Record<string, string | true> }

export function parseArgs(argv: readonly string[]): Parsed {
    const positional: string[] = []
    const flags: Record<string, string | true> = {}
    const valued = new Set(["endpoint", "limit", "search", "to"])
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]!
        if (arg.startsWith("--")) {
            const [name, inline] = arg.slice(2).split("=", 2) as [string, string | undefined]
            if (inline !== undefined) flags[name] = inline
            else if (valued.has(name) && argv[index + 1] !== undefined) flags[name] = argv[++index]!
            else flags[name] = true
        } else {
            positional.push(arg)
        }
    }
    return { command: positional.shift() ?? "help", positional, flags }
}

function text(flag: string | true | undefined) {
    return typeof flag === "string" ? flag : undefined
}

async function confirm(question: string) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await prompt.question(`${question} [y/N] `)
    prompt.close()
    return /^y(es)?$/i.test(answer.trim())
}

export async function run(argv: readonly string[], print: (line: string) => void = (line) => console.log(line)) {
    const { command, positional, flags } = parseArgs(argv)
    const json = flags.json === true
    const out = (value: unknown, human: () => string) => print(json ? JSON.stringify(value, null, 2) : human())
    switch (command) {
        case "login": {
            await login(print)
            print("Signed in. Try: npx hookkeep endpoints")
            return
        }
        case "logout": {
            await clearCredentials()
            print("Signed out.")
            return
        }
        case "endpoints": {
            const endpoints = await listEndpoints()
            out(endpoints, () => endpoints.length === 0 ? "No endpoints yet. Create one: npx hookkeep create stripe-test" : endpoints.map((endpoint) => `${endpoint.name}  ${endpoint.url}  ${endpoint.requestCount} requests  ${endpoint.id}`).join("\n"))
            return
        }
        case "create": {
            const name = positional.join(" ").trim()
            if (name === "") throw new Error("Name the endpoint: npx hookkeep create stripe-test")
            const endpoint = await createEndpoint(name)
            out(endpoint, () => `${endpoint.url}\nPaste this URL into Stripe, GitHub or Shopify as the webhook URL, then run: npx hookkeep tail --endpoint ${endpoint.id}`)
            return
        }
        case "list": {
            const limitFlag = text(flags.limit)
            const requests = await listRequests({ ...(text(flags.endpoint) === undefined ? {} : { endpointId: text(flags.endpoint) }), ...(limitFlag === undefined ? {} : { limit: Number(limitFlag) }), ...(text(flags.search) === undefined ? {} : { text: text(flags.search) }) })
            out(requests, () => requests.length === 0 ? "No captured requests." : requests.map(summaryLine).join("\n"))
            return
        }
        case "tail": {
            const controller = new AbortController()
            process.once("SIGINT", () => controller.abort())
            await tail({ ...(text(flags.endpoint) === undefined ? {} : { endpointId: text(flags.endpoint) }), print, signal: controller.signal })
            return
        }
        case "inspect": {
            const id = positional[0]
            if (id === undefined) throw new Error("Give a request id: npx hookkeep inspect <request-id>")
            const request = await getRequest(id, flags.reveal === true)
            out(request, () => detailText(request))
            return
        }
        case "diff": {
            const [left, right] = positional
            if (left === undefined || right === undefined) throw new Error("Give two request ids: npx hookkeep diff <id-a> <id-b>")
            print(await compareRequests(left, right))
            return
        }
        case "replay": {
            const id = positional[0]
            const to = text(flags.to)
            if (id === undefined || to === undefined) throw new Error("Usage: npx hookkeep replay <request-id> --to <url>")
            const target = new URL(to)
            const forward = flags["forward-secrets"] === true
            const local = isLocalTarget(target)
            if (flags.yes !== true && !(await confirm(`Send request ${id} to ${target.toString()}${forward ? " including its credential headers" : ""}${local ? " from this machine" : ""}?`))) {
                print("Not sent.")
                return
            }
            const result = local ? await replayLocal(id, target, forward) : await replayRemote(id, target.toString(), forward)
            out(result, () => `${target.host} answered ${result.responseStatus} in ${result.durationMs} ms`)
            return
        }
        case "help":
        case "--help":
        case "-h":
            print(usage)
            return
        default:
            throw new Error(`Unknown command "${command}".\n\n${usage}`)
    }
}

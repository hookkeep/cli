# HookKeep CLI

Capture, inspect, diff and replay webhooks from Stripe, GitHub, Shopify or any sender, from your terminal. It talks to [HookKeep](https://hookkeep.com/?ref=npm), a private webhook inbox that keeps every request searchable.

```sh
npx hookkeep login                 # sign in through your browser
npx hookkeep create stripe-test    # a permanent webhook URL to paste into Stripe
npx hookkeep tail                  # watch requests arrive
npx hookkeep inspect <request-id>  # headers and pretty-printed body
npx hookkeep diff <id-a> <id-b>    # what changed between a good and a bad delivery
npx hookkeep replay <request-id> --to http://localhost:3000/webhooks
```

## Commands

| Command | What it does |
| --- | --- |
| `login` / `logout` | Sign in with OAuth in your browser; the sign-in is saved in `~/.config/hookkeep/credentials.json` (mode 600). |
| `endpoints` | Your endpoints, their URLs and request counts. |
| `create <name>` | Create a permanent endpoint and print its URL. |
| `list [--endpoint <id>] [--limit <n>] [--search <words>]` | Recent captured requests, newest first. |
| `tail [--endpoint <id>]` | Print new requests as they arrive (polls every 2 seconds). |
| `inspect <id> [--reveal]` | One request in full. Credential headers are shown as `[redacted]` unless you pass `--reveal`. |
| `diff <id-a> <id-b>` | Field-by-field differences between two requests. |
| `replay <id> --to <url> [--yes] [--forward-secrets]` | Send a captured request again. It asks before sending unless you pass `--yes`. |

Add `--json` to any command for machine-readable output.

### Replay

- **Local URLs** (`localhost`, `127.0.0.1`, private network addresses) are replayed from your machine: the CLI fetches the captured request and sends it to your local server with its method, body and application headers, including signature headers such as `Stripe-Signature`. A stored signature retains its timestamp. Use a fresh provider delivery when testing signature verification.
- **Public URLs** use hosted replay on the paid plan. Set the query string in the target URL. For local replay, the CLI copies the original query string if the target has none.
- Credential headers (Authorization, cookies, API keys) and credentials in the query string are left out unless you pass `--forward-secrets`.
- A redirect from the receiving server is reported, not followed.

## What it sends where

The CLI talks only to `https://mcp.hookkeep.com` (HookKeep's MCP server, signed in with OAuth 2.1 and PKCE) and, for local replays, to the local URL you name.

## VS Code

The [HookKeep extension](vscode/README.md) shows the same requests in the editor and shares this sign-in. Download `hookkeep.vsix` from [the release](https://github.com/hookkeep/cli/releases/tag/vscode-v0.1.1), then run `code --install-extension hookkeep.vsix`, or choose **Install from VSIX…** in the Extensions view.

## Requirements and pricing

Requires Node.js 18 or later and a HookKeep account.

The free plan includes 1 permanent endpoint, 1,000 captures a month and 7 days of history. The paid plan is $29 a month for 5 endpoints, 50,000 captures a month, 2 GB stored, 60 days of history and hosted replay. You’re charged when you subscribe and monthly until you cancel from Billing. Local replay with the CLI works with free captures too. [See pricing](https://hookkeep.com/pricing?ref=npm).

- [Docs](https://hookkeep.com/docs?ref=npm)
- Claude Code plugin: https://github.com/hookkeep/webhook-mcp-server
- Support: hello@hookkeep.com
- Privacy: https://hookkeep.com/privacy

MIT licence.

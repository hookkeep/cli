# HookKeep CLI

Capture, inspect, diff and replay webhooks from Stripe, GitHub, Shopify or any sender, from your terminal. It talks to [HookKeep](https://hookkeep.com), a private webhook inbox that keeps every request searchable.

```sh
npx hookkeep login                 # sign in in your browser (no API key to copy)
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

- **Local URLs** (`localhost`, `127.0.0.1`, private network addresses) are replayed from your machine: the CLI fetches the captured request and sends it to your local server with its method, body, query string and headers, including signature headers such as `Stripe-Signature`. Signed senders check timestamps, so relax the tolerance in development when replaying old events.
- **Public URLs** are replayed by HookKeep, on plans that include replay.
- Credential headers (Authorization, cookies, API keys) are left out unless you pass `--forward-secrets`.

## What it sends where

The CLI talks only to `https://mcp.hookkeep.com` (HookKeep's MCP server, signed in with OAuth 2.1 and PKCE) and, for local replays, to the local URL you name. It sends no analytics.

## Requirements and pricing

Node.js 18 or later and a HookKeep account. You can start free, with no card: 1 endpoint, 1,000 captured requests a month and 7-day history. The paid plan is $9 a month after a 7-day free trial that needs a card. See https://hookkeep.com/pricing.

- Docs: https://hookkeep.com/docs
- Claude Code plugin: https://github.com/hookkeep/webhook-mcp-server
- Support: hello@hookkeep.com
- Privacy: https://hookkeep.com/privacy

MIT licence.

# HookKeep for VS Code

See the webhooks Stripe, GitHub or any other sender delivered, read their headers and body, compare two of them, and replay one to your local server. All of it stays in the editor.

![The Webhooks view with three captured requests, and a failed Stripe payment open beside it](https://raw.githubusercontent.com/hookkeep/cli/main/vscode/media/screenshot.png)

## Start

1. Open the HookKeep view in the activity bar and choose **Sign in to HookKeep**. Your browser opens to finish the sign-in.
2. Choose **Create an Endpoint**. Its URL is copied for you.
3. Paste the URL into your sender: in Stripe, Developers → Webhooks; in GitHub, your repository's Settings → Webhooks.

New requests appear in the view within about 15 seconds while it is open. Refresh shows them at once.

If you already use the [HookKeep CLI](https://github.com/hookkeep/cli), you are signed in here too. Both use the same saved sign-in.

## What you can do

- **Inspect.** Click a request to see its method, path, headers and body. **Open Body** shows the body on its own, formatted if it is JSON.
- **Compare.** Select two requests, or choose **Compare With…** on one, to see what changed in the editor's own diff view.
- **Replay.** Send a request again with its original method, headers and body. A local URL such as `http://localhost:3000/webhooks` is sent from your computer. It always asks before sending.
- **Search.** Find requests by words in the path, headers or body, such as `invoice.payment_failed`.

## Good to know

- Credential headers (Authorization, cookies, API keys) and credentials in the query string are shown as `[redacted]`. A replay leaves them out unless you choose to include them. Credentials inside a body are shown as they arrived.
- A replayed Stripe event keeps its original signature and timestamp, so Stripe's library may reject it as too old. Resend the event from Stripe when you test signature checks.
- Your sign-in is saved in `~/.config/hookkeep/credentials.json`, readable only by you. **HookKeep: Sign Out** removes it.
- The extension talks to `mcp.hookkeep.com` and `hookkeep.com`, and to the URL you name when you replay. It has no telemetry.
- HookKeep holds requests sent to your endpoint after you create it. It can't recover earlier ones.

## Plans

The free plan needs no card: 1 permanent endpoint, 1,000 captures a month, 7 days of history, and replay to local URLs. The paid plan is $29 a month for 5 endpoints, 50,000 captures a month, 60 days of history for new captures, and replay to public URLs. You're charged when you subscribe and monthly until you cancel. [See pricing](https://hookkeep.com/pricing?ref=vscode-marketplace).

[Docs](https://hookkeep.com/docs?ref=vscode-marketplace) · [Privacy](https://hookkeep.com/privacy) · [Support](https://hookkeep.com/support) · hello@hookkeep.com

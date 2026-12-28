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
- HookKeep holds requests sent to your endpoint after you create it. It can't recover earlier ones.

## Your data

HookKeep is a hosted service, so the extension sends data to it. The service is run by Lalian Limited in the United Kingdom.

**When data is sent**

- When you act: sign in, open, search, compare or replay a request, create an endpoint, or refresh.
- In the background: while the HookKeep view is open, the editor window is in front and you are signed in, it asks for your list of endpoints every 15 seconds, and for the latest requests when that list has changed. It also renews your sign-in when it runs out.
- Nothing is sent to HookKeep before you sign in, here or in the HookKeep CLI. It never reads or sends your files, your code or your workspace.

**What is sent, and where**

- To `mcp.hookkeep.com`: your sign-in token, the extension's name and version, your network address (as with any connection), the names you give endpoints, the words you search for, the IDs of the requests you open and, when you replay to a public URL, that URL.
- To the URL you name when you replay: the captured request's method, headers and body. A replay to a local URL goes straight from your computer and also carries the captured query string, unless your URL has its own. A replay to a public URL is sent by HookKeep's server. Credential headers, and credentials in the query string, are included only if you choose so. Credentials inside a body are sent as they arrived.
- Sign-in happens in your browser, on HookKeep's own pages.

**What is kept, and for how long**

- Your endpoints and their names, until you delete them.
- Requests that senders deliver to your endpoints: 7 days on the free plan, 60 days on the paid plan. Headers, query string and body are encrypted. They can contain personal data or credentials, depending on the sender.
- For each call the extension makes: the time, the action, the app, whether it worked and how long it took, for 30 days. It never contains your search words or what was in a request. A daily count for each action stays for 400 days.
- For each sign-in: the app, the type of device, the country and the steps completed, for 90 days, without who it was. A scrambled form of your network address stays for up to two days, to stop abuse.
- When you replay to a public URL: that address's host name, the answer's status and the time, for as long as the request itself.
- On your computer: your sign-in in `~/.config/hookkeep/credentials.json`, shared with the HookKeep CLI, and the last URL you replayed to. **HookKeep: Sign Out** deletes the sign-in from this computer. To end the connection itself, disconnect HookKeep for VS Code in [your account](https://app.hookkeep.com).

**Who else handles it**

- Convex stores account data and request details in Ireland. Cloudflare carries the traffic and stores the encrypted requests, with Europe set as the preferred place. Both may also process data in other countries, including the United States.
- For your account itself: useSend and Amazon Simple Email Service send our emails, Google takes part if you sign in with Google, and Stripe takes payments if you subscribe.
- The server at the URL you replay to receives what you send it.
- We use it only to run HookKeep. We don't sell it, use it for advertising or train models on it.

**Is it anonymous?** No. It is tied to your account, so that you can see your own webhooks. The extension itself has no analytics.

You can delete your account and its data in Settings in your account. The [privacy policy](https://hookkeep.com/privacy) has the rest.

## Plans

The free plan needs no card: 1 permanent endpoint, 1,000 captures a month, 7 days of history, and replay to local URLs. The paid plan is $29 a month for 5 endpoints, 50,000 captures a month, 60 days of history for new captures, and replay to public URLs. You're charged when you subscribe and monthly until you cancel. [See pricing](https://hookkeep.com/pricing?ref=vscode-marketplace).

[Docs](https://hookkeep.com/docs?ref=vscode-marketplace) · [Privacy](https://hookkeep.com/privacy) · [Terms](https://hookkeep.com/terms) · [Support](https://hookkeep.com/support) · hello@hookkeep.com

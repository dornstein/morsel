# Morsel

Live mini-apps, called Morsels, rendered inline in chat. Ask for something like "show a countdown timer counting down from 100" and the model writes a small HTML app that runs right in the chat response.

## Try it

1. Run `npm install`.
2. Run `npm run install-extension`. It builds the Copilot extension into `dist/morsel` and copies it to `~/.copilot/extensions/morsel`.
3. Start a new chat in VS Code's Agents window, or run the `extensions_reload` tool in an open chat.
4. Ask: "show a countdown timer counting down from 100".

The installed folder is self-contained, so you can also copy `dist/morsel` to another machine's `~/.copilot/extensions/morsel`. It needs no Node.js, npm or VSIX.

## Design rules

- Morsel stays generic. Nothing in Morsel's code or config is ever added for a particular Morsel, site or service.
- Anything a Morsel does outside its own frame needs the user's approval. Today that means web requests, which the user approves in the Morsel canvas, once or from now on.

## How it works

Morsel is a Copilot SDK extension. The Copilot runtime starts one copy of [extension/extension.mjs](extension/extension.mjs) for each chat. It:

- adds the Morsel MCP server to the chat;
- gives each Morsel an ID;
- checks the web requests that Morsels ask for, and sends the ones that are allowed;
- provides the Morsel canvas.

The extension starts the MCP server ([src/server.js](src/server.js), bundled as `server.mjs`) with the editor's own runtime (`process.execPath` with `ELECTRON_RUN_AS_NODE=1`), and passes it the extension's local pipe in `MORSEL_PIPE`.

### Showing a Morsel

- The server has one model-facing tool, `show_morsel({ title, html })`, linked to an MCP App page, `ui://morsel/shell.html`.
- The chat shows that page in a sandboxed frame and passes it the tool's arguments. [src/shell.html](src/shell.html) performs the MCP Apps handshake, then inserts the model's HTML, runs its scripts, applies the editor theme and reports its height.
- The page also offers the chat one tool of its own, `morsel_status`, which only reports that the Morsel is running. VS Code keeps a Morsel running while it's scrolled out of view only if its page offers a tool; otherwise the Morsel restarts each time it scrolls back into view. VS Code adds this tool to the model's tool list.
- `show_morsel` is marked read-only, so it runs without a confirmation prompt. The frame has no direct network access.
- Clicking an http or https link asks the chat host to open it in the browser through MCP Apps' `ui/open-link` request, subject to the host's approval. Plain links work, including links inserted by a Morsel's script; no `window.open` is needed. A denied or failed request shows an error in the Morsel.
- `show_morsel` asks the extension for the Morsel's ID and returns it in the result's `_meta` as `morsel/id`. The shell receives it with the tool result and sends it, with the Morsel's title, with each request. The ID is an HMAC-SHA256 of the Morsel's HTML, keyed with a random key kept in `~/.copilot/morsel/morsel-id.key`, so the same HTML gets the same ID in every chat and a Morsel can't work out another chat's IDs.

### Fetching data from a Morsel

A Morsel's script gets data from the web with `const response = await morsel.fetch(url, options)`. It takes an absolute http or https URL and the usual `method`, `headers` and text `body` options, and resolves with a standard `Response`.

1. `morsel.fetch` asks the chat to call the server's `fetch` tool. Only Morsel pages can call it; the model can't.
2. The server passes the request over the pipe to the extension of the same chat.
3. The extension's request manager ([extension/requests.mjs](extension/requests.mjs)) has the web classifier ([extension/web.mjs](extension/web.mjs)) check the request, then blocks it, sends it, or asks the user (see below).
4. An allowed request is sent from the user's machine with Node's `http`/`https` modules, so CORS doesn't apply and no cookies or sign-ins are added. It connects only to the addresses the classifier checked, so a name can't be switched to a private address between the check and the request. Redirects aren't followed by themselves: each one is checked like a new request, up to 10.
5. The response comes back to the Morsel as a `Response`. A blocked or denied request, no answer within two minutes, no response within a minute, or a cancelled request makes `morsel.fetch` reject.

### Request rules

The classifier gives each request one of these verdicts:

- **Blocked**, whatever the user has remembered: URLs that aren't http or https, URLs with a user name or password, and hosts that are, or resolve to, an address on this computer, a private network or another special-use range (for example `127.0.0.0/8`, `10.0.0.0/8`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`). Odd forms such as `0x7f.1` and IPv4 addresses written as IPv6 are caught too.
- **Ask every time**: plain http, because it isn't encrypted.
- **Ask, or remembered**: https. The user can allow it once, deny it, or remember it for one of three scopes:
  - the exact method and URL;
  - any request to the origin, such as `https://api.github.com`;
  - any https request to the site and its subdomains, such as `github.com`. The site comes from the Public Suffix List (`tldts`), so it is never a whole public suffix like `github.io`.

  For each remembered approval the user also chooses which Morsel it's for (this Morsel or any Morsel) and where (this chat or all chats).

The canvas shows each request that needs an answer with **Allow once**, **Deny** and, for https, **Remember and allow**. It opens if it isn't showing; if the canvas the runtime lists as open doesn't load within a few seconds, the extension opens a new one. Identical requests waiting at the same time share one prompt, and remembering an approval also lets through other waiting requests it covers. The canvas is a separate page served by the extension, so a Morsel's own code can't answer the prompt.

Remembered approvals are shared by all chats and stored in `~/.copilot/morsel/grants.json`. Chats change the file one at a time (a lock folder next to it) and replace it whole, so a crash can't leave it half-written. If the file can't be read, no remembered approval applies and the user is asked.

### The Morsel canvas

Open the Morsel canvas beside the chat to see:

- **Trace**: the Morsels shown in this chat and the web requests they made (method, URL, who the request says it's from, what decided it, HTTP status, size, how long the request took not counting the wait for approval, outcome). Request and response contents are never recorded. The trace is kept in memory and is cleared when the chat's extensions restart.
- **Remembered**: all remembered approvals, with **Revoke** to remove one.
- **Help**: how Morsels work, the request rules and the known risks.

It also shows the prompt for each request that needs an answer (see above).

The canvas's `trace` action returns the same trace entries to the model.

## Known risks

- **Morsels in one chat can act for each other.** All Morsels in a chat share one web origin, so one Morsel can reach into another's page and send requests that claim to come from it. The canvas labels the sender as "Says it's from" and the trace records every request, but the claim can't be checked. Morsels in different chats are isolated from each other.
- **WebRTC.** VS Code's sandbox for MCP Apps blocks a Morsel's own network requests but not WebRTC connections, so a hostile Morsel could send out data it has without asking. Morsel doesn't try to block this; the defence is not running hostile Morsels.

## Dependencies

All packages are installed from the npm feed configured in `~/.npmrc`.

- Bundled into the extension and server: `@modelcontextprotocol/server` and `@modelcontextprotocol/ext-apps` (MCP server and MCP Apps), `zod` (tool input schemas), and `tldts` (Public Suffix List, for the site scope), with their own dependencies.
- Build only: `esbuild`.
- Address blocking, the grants file lock and atomic writes use Node's built-in modules.

## Building

- `npm run build` writes `dist/morsel`: the bundled `extension.mjs` and `server.mjs`, plus `canvas.html` and `shell.html`. The Copilot SDK isn't bundled; the Copilot runtime provides it.
- `npm run install-extension` also copies it to `~/.copilot/extensions/morsel`.

## Current limits

- Canvases, extension MCP servers and MCP Apps are experimental Copilot SDK features and may change.
- A Morsel restarts from its initial state when the chat is reopened, and runs only while its chat is open.
- VS Code keeps only the Morsels in the latest response, plus the last 3 in the chat, running while they're scrolled out of view. Older Morsels restart when scrolled back into view.
- VS Code shows Morsels only while `chat.mcp.apps.enabled` is on, which is the default.
- Morsels can only make web requests. They can't read or write files.
- A NAT64 address (`64:ff9b::/96`) that embeds a private IPv4 address isn't blocked.
- A remembered approval for "this chat" shows as "another chat" in the Remembered tab of other chats.

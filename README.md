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
- Anything a Morsel does outside its own frame needs the user's approval. Today that means web requests, which the user approves in a prompt in the Morsel, once or from now on.

## How it works

Morsel is a Copilot SDK extension. The Copilot runtime starts one copy of [extension/extension.mjs](extension/extension.mjs) for each chat. It:

- adds the Morsel MCP server to the chat;
- gives each Morsel an ID;
- checks the web requests that Morsels ask for, and sends the ones that are allowed;
- tells each Morsel page which of its requests are waiting for the user's answer, and takes the answers;
- provides the Morsel canvas.

The extension starts the MCP server ([src/server.js](src/server.js), bundled as `server.mjs`) with the editor's own runtime (`process.execPath` with `ELECTRON_RUN_AS_NODE=1`), and passes it the extension's local pipe in `MORSEL_PIPE`.

### Showing a Morsel

- Showing a Morsel takes two tool calls. `create_morsel({ title, html })` stores the Morsel and adds a tool for it, `show_morsel_<ID>`, which the model then calls to show it. A tool added during a reply can be called in the same reply.
- Each Morsel's show tool is linked to its own MCP App page, `ui://morsel/<ID>`. The page tells the chat the Morsel's title, so VS Code names the Morsel's tab after it when it's pinned in a side view. The chat's tool row shows the show tool's title, which is also the Morsel's.
- The added tools last as long as the server, which restarts when the chat is reopened or its extensions reload. `create_morsel({ morsel })`, with an ID from an earlier result, adds a Morsel's show tool back. Calling a show tool again shows that Morsel's latest version again at the end of the chat.
- The server serves every Morsel's page from one resource template: [src/shell.html](src/shell.html) with the Morsel's ID and title built in. The chat shows that page in a sandboxed frame. The page performs the MCP Apps handshake, loads the Morsel's latest stored version, and runs it in a frame of its own inside the page with the editor theme applied. It reports its own height to the chat.
- The Morsel's frame is sandboxed with the permissions VS Code gives the page, except `allow-same-origin`, so the Morsel's code runs in an origin of its own and can't reach the page, the chat host or other Morsels. A short script that runs before the Morsel's own passes everything else as messages to the page: `morsel.fetch` requests and their responses, link clicks, errors, the Morsel's height (the page sizes the frame to it) and theme changes. The page checks every message from the frame. Browser storage such as `localStorage` isn't available in an origin of its own.
- Morsels shown with the earlier `show_morsel` tool still show when their chat is reopened. The server still serves that tool's shared page, `ui://morsel/shell.html`, which learns the Morsel's ID from the tool call, or shows the HTML it was passed if the Morsel isn't stored. Their pinned tabs are named "Morsel".
- The page also offers the chat one tool of its own, `morsel_status`, which only reports that the Morsel is running. VS Code keeps a Morsel running while it's scrolled out of view only if its page offers a tool; otherwise the Morsel restarts each time it scrolls back into view. VS Code adds this tool to the model's tool list.
- `create_morsel` and the show tools are marked read-only, so they run without a confirmation prompt. The frame has no direct network access.
- Clicking an http or https link asks the chat host to open it in the browser through MCP Apps' `ui/open-link` request, subject to the host's approval. Plain links work, including links inserted by a Morsel's script; no `window.open` is needed. A denied or failed request shows an error in the Morsel.
- `create_morsel` asks the extension for the Morsel's ID and returns it in the result text so the model can refer to it later. The page sends the ID, with the Morsel's title, with each request; the Morsel's code can't change it. A new Morsel's ID is an HMAC-SHA256 of its HTML, keyed with a random key kept in `~/.copilot/morsel/morsel-id.key`, so the same HTML gets the same ID in every chat and a Morsel can't work out another chat's IDs.

### Updating a Morsel

- The extension stores each Morsel's latest version in `~/.copilot/morsel/morsels/`, one file per Morsel, shared by all chats. Creating a Morsel stores it as version 1; if it can't be stored, `create_morsel` fails.
- The model changes a Morsel with `update_morsel({ morsel, edits, html, title })`: either `edits`, a list of `{ find, replace }` changes applied in order where each `find` must match the current HTML exactly once, or the whole new `html`, and optionally a new `title`. It's marked read-only, so it runs without a confirmation prompt.
- Each shell watches for newer versions through `morsel_version`, a tool only Morsel pages can call, which waits up to 50 seconds for a newer version than the one the page has. When one arrives, the shell replaces the Morsel's frame with a new one running the new version. So every copy of the Morsel switches, including one pinned in a side view, and the old version stops running.
- By default the model updates in place, and also shows the Morsel again at the end of the chat unless it was in the previous reply, so the change is visible where the user is reading.
- A Morsel keeps its ID across versions, so approvals remembered for "this Morsel" still apply to its new versions.
- Creating a Morsel from HTML that's already stored, in any chat, gives that Morsel at its latest version.

### Fetching data from a Morsel

A Morsel's script gets data from the web with `const response = await morsel.fetch(url, options)`. It takes an absolute http or https URL and the usual `method`, `headers` and text `body` options, and resolves with a standard `Response`.

1. `morsel.fetch` sends the request to the Morsel's page, which asks the chat to call the server's `fetch` tool with the Morsel's ID and its frame's ID. Only Morsel pages can call it; the model can't.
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

The Morsel's page shows each of its requests that needs an answer in a prompt above the Morsel, with **Allow once**, **Deny** and, for https, **Remember and allow**:

- Each frame the page runs a Morsel version in gets a new random ID, which goes with the frame's requests. While its requests are in flight or a prompt is showing, the page calls `morsel_prompts`, a tool only Morsel pages can call. It returns the prompts that requests from that frame are waiting on, with a version number, and with that version waits up to 50 seconds for a change. The page sends the user's answer with `morsel_answer`, another tool only Morsel pages can call.
- A newer version's frame doesn't show the prompts of an older one's requests, which go unanswered and time out.
- Identical requests waiting at the same time share one prompt, shown in each frame that sent one, and remembering an approval also lets through other waiting requests it covers.
- The prompt is on the page, outside the Morsel's frame, so the Morsel's code can't reach it or answer it.
- No prompt opens anywhere else. A Morsel scrolled out of view still waits for an answer, and the trace shows its request as waiting for approval.

Remembered approvals are shared by all chats and stored in `~/.copilot/morsel/grants.json`. Chats change the file one at a time (a lock folder next to it) and replace it whole, so a crash can't leave it half-written. If the file can't be read, no remembered approval applies and the user is asked.

### The Morsel canvas

Open the Morsel canvas beside the chat to see:

- **Trace**: the Morsels shown and updated in this chat and the web requests they made (method, URL, who the request says it's from, what decided it, HTTP status, size, how long the request took not counting the wait for approval, outcome). Request and response contents are never recorded. The trace is kept in memory and is cleared when the chat's extensions restart.
- **Remembered**: all remembered approvals, with **Revoke** to remove one.
- **Help**: how Morsels work, the request rules and the known risks.

The canvas's `trace` action returns the same trace entries to the model.

## Known risks

- **WebRTC.** VS Code's sandbox for MCP Apps blocks a Morsel's own network requests but not WebRTC connections, so a hostile Morsel could send out data it has without asking. Morsel doesn't try to block this; the defence is not running hostile Morsels.
- **Prompt timing.** A Morsel decides when it sends a request, so it can make its prompt appear just as the user is about to click where the prompt's buttons will be.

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
- A Morsel restarts from its initial state when the chat is reopened or the Morsel is updated, and runs only while its chat is open.
- Morsels shown before Morsels could be updated aren't stored, so they can't be updated or shown again by ID.
- Each Morsel created or added back in a chat adds a show tool to the model's tool list until the chat's extensions restart.
- A pinned Morsel's tab keeps the title the Morsel had when it was pinned. MCP Apps has no way to rename it.
- Stored Morsels are never removed.
- An update made in another chat reaches a Morsel within about 50 seconds; one made in the same chat reaches it right away. If two chats update the same Morsel at the same moment, one change can be lost.
- VS Code keeps only the Morsels in the latest response, plus the last 3 in the chat, running while they're scrolled out of view. Older Morsels restart when scrolled back into view.
- VS Code shows Morsels only while `chat.mcp.apps.enabled` is on, which is the default.
- Morsels can only make web requests. They can't read or write files, or use browser storage such as `localStorage`.
- A NAT64 address (`64:ff9b::/96`) that embeds a private IPv4 address isn't blocked.
- A remembered approval for "this chat" shows as "another chat" in the Remembered tab of other chats.

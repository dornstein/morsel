# How Morsel works

[Home](../README.md)

## Runtime architecture

Each chat runs an [extension instance](../extension/extension.mjs), which owns storage access, request approvals, activity, and the canvas server. It starts the [MCP server](../src/server.js) with the editor's runtime and communicates over a local pipe (`MORSEL_PIPE`). The Copilot host supplies the SDK.

The host displays an MCP App [shell](../src/shell.html). The shell loads the mini-app into a second sandboxed frame without `allow-same-origin`. The app cannot reach the shell, host, other apps, or browser storage.

A bootstrap script relays requests, link clicks, height, theme, activity, and pictures. The shell checks messages and adds the Morsel and frame IDs. Approval controls stay outside the app's frame, so the app cannot answer them or impersonate another Morsel.

## App lifecycle

| Operation | Behavior |
| --- | --- |
| Create | `create_morsel({ title, html })` stores version 1 and adds `show_morsel_<ID>`. Storage failure fails creation. |
| Show | The model calls that tool, linked to `ui://morsel/<ID>`. A Morsel appears once in its owning chat. |
| Restore | `create_morsel({ morsel: ID })` restores the show tool after the server restarts. |
| Update | `update_morsel` accepts replacement HTML or ordered `{ find, replace }` edits; each find must match exactly once. |
| Clone | `create_morsel({ clone: ID })` creates an independent copy owned by the current chat, then the model shows it. |

Only the owning chat can show, read, or update a Morsel. Any chat can list and clone shared Morsels. Clones receive the latest app, title, picture, and approvals applicable to their chat or all chats. A family links each clone to the original.

Updates preserve identity and approvals but replace the running frame, resetting app state. A shell watches for versions through `morsel_version`; updates arrive immediately in the same chat and within about 50 seconds elsewhere. Update the existing app rather than showing it again.

Created and restored show tools last until server restart. Successful show calls in chat history determine whether an app is already shown; rewinding past one permits another show. Creation, show, and update tools are marked read-only; web access uses separate approvals.

## Web request flow

```text
app: morsel.fetch
  -> shell: page-only fetch tool
  -> MCP server: local pipe
  -> extension: classify, approve, send
  -> app: Response or rejection
```

[requests.mjs](../extension/requests.mjs) coordinates approvals; [web.mjs](../extension/web.mjs) classifies destinations and sends allowed requests using Node HTTP(S). Browser cookies and sign-ins are not included, and CORS does not apply.

Connections use only checked addresses to prevent DNS switching. Each redirect is checked separately, up to 10 redirects. Denial, blocking, cancellation, a two-minute approval timeout, or a one-minute response timeout rejects `morsel.fetch`.

The shell uses MCP Apps' `ui/open-link` for ordinary links, subject to host approval. Opening a link and fetching data are separate paths.

## Request rules

- **Block:** unsupported schemes, embedded credentials, and destinations on this computer, private networks, or special-use ranges. Remembered approval cannot override blocking; see the NAT64 exception below.
- **Ask every time:** unencrypted HTTP.
- **Ask or remember:** HTTPS, scoped by exact method and URL, origin, or site and subdomains; also by Morsel and chat.

Site scope uses `tldts` and the Public Suffix List, not whole public suffixes such as `github.io`. See the [user controls](users.md#approve-web-requests).

Every frame has a fresh ID. Page-only `morsel_watch` waits for approval/activity changes, and `morsel_answer` carries user decisions. Identical waiting requests share a prompt. A new app version does not inherit an older frame's unanswered requests.

## Storage and concurrency

Data lives under `~/.copilot/morsel`:

| Location | Contents |
| --- | --- |
| `morsels/` | Latest app, owner, version, family, and Morsel-specific approvals; PNG thumbnails alongside them |
| `grants.json` | Approvals for any Morsel |
| `history.json` | Kept and recent list, one representative per family |
| `morsel-id.key` | Key for identifying legacy apps in chat history |

[File locks and atomic replacement](../extension/files.mjs) protect concurrent writes. Changes re-read the current file before replacing it. An unreadable approval file grants no permission.

The [shared list](../extension/history.mjs) retains kept families and up to 16 recent others. Showing or updating a member makes it the family's representative. Removing a list entry does not delete stored apps or pictures.

Activity is memory-only: up to 50 entries per Morsel and 1,000 per chat, cleared on extension restart. It records decisions, destinations, timing, status, and errors, never request or response bodies. The shell and `morsel_activity` expose the same trace.

## Canvas and compatibility

The [canvas](../extension/canvas.html) is optional and starts a local server when opened. It refreshes cards in place, preserving focus. Choosing a card queues a clone-and-show request to the current chat; only the ID enters the prompt.

The shell requests thumbnails from the app and accepts only requested PNGs for the latest version, at most 1 MB. The app draws a script-free copy at up to 480px wide, cropped to 4:3; video, WebGL, and scroll positions may differ.

Legacy `show_morsel` pages remain readable through `ui://morsel/shell.html`. Their IDs are keyed hashes of HTML. Unstored legacy apps cannot be updated or restored by ID; startup migrates older stored Morsel-specific approvals into their app files.

## Known limitations

- Host features are experimental. Rendering requires `chat.mcp.apps.enabled`; pinned tabs cannot be renamed.
- Apps restart on reopen or update. The host keeps the latest response's apps plus the last three others running offscreen; older apps restart on return. The shell offers `morsel_status` to support host keep-alive behavior.
- Stored apps and pictures are not deleted. Chat-specific approvals also remain after chat deletion because the host does not report deletions.
- Approval changes from another chat can take up to 50 seconds to reach an open panel, or arrive when the app next makes a request.
- NAT64 addresses (`64:ff9b::/96`) embedding private IPv4 addresses are not blocked.
- The host does not block WebRTC connections, and apps control approval-prompt timing. Keep these [risks visible to users](users.md#known-risks); approvals are not an absolute security guarantee.

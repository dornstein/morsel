# How Morsel works

[Home](../README.md)

## Runtime architecture

Each chat runs an [extension instance](../extension/extension.mjs), which owns storage access, request approvals, activity, and the canvas server. It also serves the [MCP server](../src/server.js) to the chat over HTTP on a free local port. Only the chat's runtime gets the server's secret token, and the server accepts only requests addressed to this computer. The extension adds the server to the chat after it joins. It checks the server again whenever the chat loads its servers or the server changes, and adds it back or restarts it if the host lost it or it hasn't started. The Copilot host supplies the SDK.

The host displays an MCP App [shell](../src/shell.html). The shell loads the mini-app into a second sandboxed frame without `allow-same-origin`. The app cannot reach the shell, host, other apps, or browser storage.

A bootstrap script relays requests, link clicks, height, theme, activity, and pictures. The shell checks messages and adds the Morsel and frame IDs. Approval controls stay outside the app's frame, so the app cannot answer them or impersonate another Morsel.

## App lifecycle

| Operation | Behavior |
| --- | --- |
| Create | `create_morsel({ title, html })` stores version 1 and adds `show_morsel_<ID>`. Storage failure fails creation. |
| Show | The model calls that tool, linked to `ui://morsel/<ID>`. A Morsel appears once in its owning chat. |
| Restore | `create_morsel({ morsel: ID })` restores the show tool after the extension restarts. |
| Update | `update_morsel` accepts replacement HTML or ordered `{ find, replace }` edits; each find must match exactly once. |
| Clone | `create_morsel({ clone: ID })` creates an independent copy owned by the current chat, then the model shows it. |

Only the owning chat can show, read, or update a Morsel. Each Morsel records its owner's [workspace](#workspaces), and chats list the Morsels of their own workspace; any chat can clone a Morsel by ID. Clones receive the latest app, title, picture, and the approvals that apply in their chat and workspace.

Updates preserve identity and approvals but replace the running frame, resetting app state. A shell watches for versions through `morsel_version`; updates arrive immediately in the same chat and within about 50 seconds elsewhere. Update the existing app rather than showing it again.

Created and restored show tools last until the extension restarts. Successful show calls in chat history determine whether an app is already shown; rewinding past one permits another show. Creation, show, and update tools are marked read-only; web access uses separate approvals.

## Workspaces

A workspace is one copy of a repository on the computer: the folder it was cloned into, together with the worktrees made from that clone. Another clone of the same repository is another workspace. [workspaces.mjs](../extension/workspaces.mjs) keys it by the clone's shared git folder (what `git rev-parse --git-common-dir` reports), read from the files so git needn't be installed, and ignores letter case and `\\?\` prefixes on Windows. A folder outside any repository is its own workspace. Plain chats, whose folders the host creates under `~/.copilot/chats`, share one group with no workspace.

The extension reads the chat's folder with the experimental `session.rpc.workspaces.getWorkspace()`, falling back to its own working folder, and works the workspace out again on `session.context_changed`. The host's own "workspace" is one chat's folder record, not a group of chats.

| State | Scope |
| --- | --- |
| Morsel (app, title, version, picture) | Owned by one chat; listed in that chat's workspace; stored for the user |
| Morsels list and **Keep** | Workspace |
| Remembered approvals | This chat, this workspace, or everywhere; for one Morsel or any |
| Activity and waiting prompts | Chat, in memory only |

## Web request flow

```text
app: morsel.fetch
  -> shell: page-only fetch tool
  -> MCP server in the extension: local HTTP
  -> extension: classify, approve, send
  -> app: Response or rejection
```

[requests.mjs](../extension/requests.mjs) coordinates approvals; [web.mjs](../extension/web.mjs) classifies destinations and sends allowed requests using Node HTTP(S). Browser cookies and sign-ins are not included, and CORS does not apply.

Connections use only checked addresses to prevent DNS switching. Each redirect is checked separately, up to 10 redirects. Denial, blocking, cancellation, a two-minute approval timeout, or a one-minute response timeout rejects `morsel.fetch`.

The shell uses MCP Apps' `ui/open-link` for ordinary links, subject to host approval. Opening a link and fetching data are separate paths.

## Request rules

- **Block:** unsupported schemes, embedded credentials, and destinations on this computer, private networks, or special-use ranges. Remembered approval cannot override blocking; see the NAT64 exception below.
- **Ask every time:** unencrypted HTTP.
- **Ask or remember:** HTTPS, scoped by exact method and URL, origin, or site and subdomains; also by Morsel, and by chat, workspace, or everywhere.

Site scope uses `tldts` and the Public Suffix List, not whole public suffixes such as `github.io`. See the [user controls](users.md#approve-web-requests).

Every frame has a fresh ID. Page-only `morsel_watch` waits for approval/activity changes, and `morsel_answer` carries user decisions. Identical waiting requests share a prompt. A new app version does not inherit an older frame's unanswered requests.

## Storage and concurrency

Data lives under `~/.copilot/morsel`:

| Location | Contents |
| --- | --- |
| `morsels/` | Latest app, owner, workspace, version, and Morsel-specific approvals; PNG thumbnails alongside them |
| `grants.json` | Approvals for any Morsel |
| `history.json` | Each workspace's kept and recent Morsels |

[File locks and atomic replacement](../extension/files.mjs) protect concurrent writes. Changes re-read the current file before replacing it. An unreadable approval file grants no permission.

Each workspace's [list](../extension/history.mjs) retains kept Morsels and up to 16 recently shown or updated others. A clone is listed separately from its original. Removing a list entry does not delete the stored app or picture.

Activity is memory-only: up to 50 entries per Morsel and 1,000 per chat, cleared on extension restart. It records decisions, destinations, timing, status, and errors, never request or response bodies. The shell and `morsel_activity` expose the same trace.

## Canvas

The [canvas](../extension/canvas.html) is optional and starts a local server when opened. It shows the current chat's workspace: its Morsels list, and the approvals for any Morsel that can apply there. It refreshes cards in place, preserving focus. Choosing a card's clone button queues a clone-and-show request to the current chat; only the ID enters the prompt. The rest of the card does not activate cloning.

The shell requests thumbnails from the app and accepts only requested PNGs for the latest version, at most 1 MB. The app draws a script-free copy at up to 480px wide, cropped to 4:3; video, WebGL, and scroll positions may differ.

## Known limitations

- Host features are experimental. Rendering requires `chat.mcp.apps.enabled`; pinned tabs cannot be renamed.
- Apps restart on reopen or update. The host keeps the latest response's apps plus the last three others running offscreen; older apps restart on return. The shell offers `morsel_status` to support host keep-alive behavior.
- Stored apps and pictures are not deleted. Chat- and workspace-specific approvals also remain after the chat or clone is deleted because the host does not report deletions.
- Approval changes from another chat can take up to 50 seconds to reach an open panel, or arrive when the app next makes a request.
- NAT64 addresses (`64:ff9b::/96`) embedding private IPv4 addresses are not blocked.
- The host does not block WebRTC connections, and apps control approval-prompt timing. Keep these [risks visible to users](users.md#known-risks); approvals are not an absolute security guarantee.

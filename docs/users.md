# Using Morsel

[Home](../README.md)

## Set up

Use VS Code's Agents window with a Copilot runtime supporting extensions and MCP Apps. Keep `chat.mcp.apps.enabled` on (the default). These host features are experimental.

With Node.js and npm available, run from the repository root:

```sh
npm install
npm run install-extension
```

Start a new chat or reload extensions. The installed folder, `~/.copilot/extensions/morsel`, is self-contained and can be copied to another machine without Node.js, npm, or a VSIX.

Current runtimes do not automatically load extension-contributed skills. Install the [Morsel authoring skill](../extension/skills/morsel/SKILL.md) where Copilot looks for skills to load its guidance.

## Create, change, and reuse

Ask **"Show a countdown timer counting down from 100."** Use it in chat or pin it in a side view. To change it, ask in the same chat: **"Add a pause button."** Copilot updates it in place; other chats must clone it.

Open **Add Tab > Canvas > Morsel**, or ask Copilot to open the Morsel canvas:

- Choose the clone button (a chat bubble with a plus) on a card to clone it into this chat. Clicking or double-clicking elsewhere on the card does not clone it. Changes to the copy do not affect the original.
- Choose the star to keep it. **Recent** shows up to 16 other Morsels.
- Choose **✕**, then **Remove from list**, to remove the entry, not delete its stored app.

The canvas and Copilot list only the Morsels used in this chat's workspace. A workspace is one copy of a repository on your computer: the folder you cloned it into, including the worktrees Copilot makes from it. Cloning the same repository again somewhere else makes a separate workspace with its own list. A folder that isn't in a repository is a workspace of its own, and chats without a folder share one list.

A clone receives the latest app and the approvals that apply in this chat and workspace. Every Morsel is stored for your account on this computer, so a chat in any workspace can still clone one by its ID.

## Approve web requests

When a request needs permission, a prompt appears above its Morsel:

| Choice | Effect |
| --- | --- |
| **Allow once** | Send this request only. |
| **Deny** | Do not send it; the app receives an error. |
| **Allow Always** (HTTPS) | Send it and remember permission for matching requests. |

Read the tooltip before **Allow Always**. Its arrow selects the request scope (exact method and URL, origin, or site and subdomains), which Morsels (this one or any), and where (this chat, every chat in this workspace, or everywhere). Defaults are the origin, this Morsel, and this chat. Selector changes grant nothing until you click **Allow Always**.

Plain HTTP requires approval every time. Unsupported URL schemes, embedded credentials, and local/private or special-use addresses are blocked even with remembered approval, except for the [known NAT64 gap](how-it-works.md#known-limitations).

Requests come from your machine without browser cookies or sign-ins. Redirects are checked separately. Approval times out after two minutes; a response times out after one.

## Review and revoke

Move over or tab into a Morsel to reveal its bar. **Approvals** lists applicable permissions; **Trace** shows requests, decisions, timing, and errors. **Morsel** returns to the app, which keeps running while either panel is open.

Revoke this Morsel's approvals below it. Revoke approvals for **any Morsel** on the canvas's **Approvals** page, which lists those that can apply in this workspace. Revocation affects future matching requests.

Trace does not record request or response bodies and clears when extensions restart.

## Troubleshoot

- **Nothing appears:** check `chat.mcp.apps.enabled`, reload extensions or start a new chat, then ask Copilot to create and show the app.
- **A request fails:** inspect **Trace** or ask Copilot to inspect the activity.
- **Already shown:** ask to update the existing app, not show another copy.

## Limits and privacy

- Apps run only while the chat is open and restart after reopening or updating. Older offscreen apps can restart too; do not rely on saved app state or continuous background execution.
- Morsels cannot read or write files or use browser storage. Stored app definitions, pictures, and approvals are local; removing a list entry does not delete them.
- Cross-chat changes can take about 50 seconds to appear. Pinned tabs keep their original title. Pictures are approximate previews, not exact screenshots.

### Known risks

Only run Morsels from prompts and content you trust. Approval controls are not an absolute security guarantee:

- **WebRTC** connections are not blocked by the host sandbox; a hostile app could send out data without asking.
- **Prompt timing:** an app can make a prompt appear just as you click. Read it before answering.
- **NAT64:** an address embedding a private IPv4 address is not currently blocked.

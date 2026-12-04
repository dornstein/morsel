# Using Morsel

[Home](../README.md)

## Set up

Use the **Copilot** harness in VS Code's Chat view or Agents window, or the GitHub Copilot app. In VS Code, agent plugins (`chat.plugins.enabled`) and MCP Apps (`chat.mcp.apps.enabled`) must be enabled; both are on by default. In the GitHub Copilot app, turn on **MCP Apps** in the app's settings. See [host support](distribution.md#hosts).

The plugin includes the extension and the Morsel authoring skill; you don't need to clone the repository or build anything.

### Install from GitHub

Open the install link for [VS Code](https://vscode.dev/redirect?url=vscode%3A%2F%2Fchat-plugin%2Finstall%3Fsource%3Ddornstein%252Fmorsel%2526plugin%253Dmorsel%2526harness%253Dcopilot) or [VS Code Insiders](https://vscode.dev/redirect?url=vscode-insiders%3A%2F%2Fchat-plugin%2Finstall%3Fsource%3Ddornstein%252Fmorsel%2526plugin%253Dmorsel%2526harness%253Dcopilot) and choose **Install**.

For the GitHub Copilot app, open [Add the Morsel marketplace](https://github.com/copilot/app/launch?open=ghapp%3A%2F%2Fplugins%2Fmarketplace%2Fadd%3Fsource%3Ddornstein%252Fmorsel) and confirm, then open [Install Morsel](https://github.com/copilot/app/launch?open=ghapp%3A%2F%2Fplugins%2Finstall%3Fsource%3Dmorsel%2540morsel) and confirm. Each link opens the app's **Customize** page with the form filled in.

Or, with Copilot CLI installed, run:

```sh
copilot plugin marketplace add dornstein/morsel
copilot plugin install morsel@morsel
```

Once the marketplace has been added, you can also find Morsel under **Customize > Browse** in VS Code.

After installing, start a new chat with **Copilot** selected as the session target.

### Update

Choose **Check for and Apply Updates** in VS Code or run `copilot plugin update morsel@morsel`.

## Create, change, and reuse

Ask **"Show a countdown timer counting down from 100."** Use it in chat or pin it in a side view. To change it, ask in the same chat: **"Add a pause button."** Copilot updates it in place; other chats must clone it.

Ask Copilot to open the Morsel canvas, or use **Add Tab > Canvas > Morsel** in the Agents window:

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

## Approve file reads

Morsels can read files and list folders on your computer, but never write them. The same prompt asks first, showing the real path after links are resolved. **Allow Always** can remember the file (or the folder listing), its folder and subfolders, or the chat's project folder: the repository or folder the chat works in. Defaults are the file (for a listing, the folder and its subfolders), this Morsel, and this chat.

Files in places that hold credentials or Copilot's own data, such as `~/.ssh` and `~/.copilot`, require approval every time. Files on other computers, devices, and system files are blocked. A Morsel can send what it reads to any site it is allowed to reach.

A Morsel can also watch a file or folder, to be told when it changes while the Morsel runs. Watching is approved like a read, but a folder only by an approval for the folder and its subfolders or the project folder, and places that require approval every time can't be watched. Revoking the approval that allowed a watch stops it.

To stop a watch yourself, use **Stop** on the Morsel's **Watching** tab, or on the canvas's **Watching** page, which lists every watch in the chat, including those of Morsels scrolled out of view. The Morsel is told the watch ended. Your approvals stay as they are, so the Morsel can start watching again.

## Review and revoke

Move over or tab into a Morsel to reveal its bar. **Approvals** lists applicable permissions; **Watching** lists the files and folders it watches, with a count on the tab; **Trace** shows requests, decisions, timing, and errors. **Morsel** returns to the app, which keeps running while another tab is open.

Revoke this Morsel's approvals below it. Revoke approvals for **any Morsel** on the canvas's **Approvals** page, which lists those that can apply in this workspace. Revocation affects future matching requests.

Trace does not record request or response bodies and clears when extensions restart.

## Troubleshoot

- **Nothing appears:** check that Morsel is installed for Copilot and that MCP Apps is on: in VS Code, `chat.plugins.enabled` and `chat.mcp.apps.enabled`; in the GitHub Copilot app, **MCP Apps** in its settings. Start a new Copilot chat, then ask it to create and show the app.
- **A request fails:** inspect **Trace** or ask Copilot to inspect the activity.
- **Already shown:** ask to update the existing app, not show another copy.

## Limits and privacy

- Apps run only while the chat is open and restart after reopening or updating. Older offscreen apps can restart too; do not rely on saved app state or continuous background execution.
- Morsels cannot write files or use browser storage. Stored app definitions, pictures, and approvals are local; removing a list entry does not delete them.
- Cross-chat changes can take about 50 seconds to appear. Pinned tabs keep their original title. Pictures are approximate previews, not exact screenshots.
- On Windows, while a Morsel watches a folder, the folder that contains it can't be renamed or moved. It's freed when the watch stops (you can stop it on the **Watching** tab or page), or within three minutes of the Morsel closing.

### Known risks

Only run Morsels from prompts and content you trust. Approval controls are not an absolute security guarantee:

- **WebRTC** connections are not blocked by the host sandbox; a hostile app could send out data without asking.
- **Prompt timing:** an app can make a prompt appear just as you click. Read it before answering.
- **NAT64:** an address embedding a private IPv4 address is not currently blocked.

# Morsel

Live mini-apps, called Morsels, rendered inline in chat. Ask for something like "show a countdown timer counting down from 100" and the model writes a small HTML app that runs right in the chat response.

## Try it

1. Run `npm install`.
2. Install the Morsel extension, which lets Morsels run VS Code tools:
   ```
   cd extension
   npx @vscode/vsce package --allow-missing-repository --skip-license -o morsel.vsix
   code-insiders --install-extension morsel.vsix
   ```
   It starts in open windows without a reload. Installing a changed copy of the extension needs a higher `version` in [extension/package.json](extension/package.json), or a reload of the window.
3. Open this folder in VS Code 1.146 or later, or start a Copilot CLI session here. Both pick up the `morsel` server from [.mcp.json](.mcp.json).
4. In chat (agent mode), ask: "show a countdown timer counting down from 100".

To use Morsel from other folders, add the same server entry to your user MCP config, with an absolute path to `src/server.js`.

## Design rules

- Morsel stays generic. Nothing in Morsel's code or config is ever added for a particular Morsel, site or service.
- Anything a Morsel does outside its own frame goes through VS Code's normal tool approvals, just as it would in the main chat.

## How it works

- [src/server.js](src/server.js) is a stdio MCP server with one tool, `show_morsel({ title, html })`. The tool is linked to an MCP App page, `ui://morsel/shell.html`.
- The chat host shows that page in a sandboxed frame and passes it the tool's arguments. [src/shell.html](src/shell.html) performs the MCP Apps handshake, then inserts the model's HTML, runs its scripts, applies the editor theme and reports its height.
- Only the model can call `show_morsel`, and it's marked read-only, so it runs without a confirmation prompt. The frame has no direct network access.

### Running tools from a Morsel

A Morsel's script can run any tool VS Code offers: `const text = await morsel.callTool(name, input)`. The model finds suitable tools with the server's `list_morsel_tools` tool.

1. `morsel.callTool` (in [src/shell.html](src/shell.html)) asks the chat host to call the server's `call_tool` tool. Only Morsel pages can call `call_tool`; the model can't.
2. The server passes the request over a local pipe to the Morsel extension ([extension/extension.js](extension/extension.js)) in the VS Code window that was focused most recently. Each window lists its pipe in `morsel-broker` in the temp folder.
3. The extension runs the tool with `vscode.lm.invokeTool`. VS Code applies that tool's normal approval, shown as a dialog, before it runs. If the user declines, `morsel.callTool` rejects.

The extension runs in the Agents window because its manifest declares `capabilities.agentsWindow.supported`.

## Current limits

- Morsels can use only tools that work outside a chat request. For example, `run_in_terminal` refuses with "Invocation context must be provided for this tool".
- The Agents window has no web fetch tool: `vscode_fetchWebPage_internal` isn't registered there, so `copilot_fetchWebPage` fails with "Tool not found".
- Tools run in the most recently focused VS Code window, using that window's workspace.
- A Morsel restarts from its initial state when the chat is reopened.
- VS Code shows Morsels only while `chat.mcp.apps.enabled` is on, which is the default.

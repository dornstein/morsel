# Distributing Morsel

[Home](../README.md) · [Contributing](../CONTRIBUTING.md) · [Install Morsel](users.md#set-up)

Morsel ships as one Copilot plugin with the extension, its MCP server, and the authoring skill.

## Straight from GitHub

The [marketplace catalog](../.github/plugin/marketplace.json) lists the prebuilt [`plugin/`](../plugin/) directory on `main` as `morsel@morsel`. It holds the latest release, not every source change.

Follow the [GitHub install instructions](users.md#install-from-github). The VS Code links specify `harness=copilot` so they install into Copilot without asking which plugin store to use.

## Hosts

Using Morsel requires a host that runs Copilot extensions and renders MCP Apps.

| Host | Support |
| --- | --- |
| VS Code Agents window, Copilot session | Verified in VS Code 1.148 and VS Code Insiders. |
| VS Code Chat view, Copilot session | [Supports Copilot extensions](https://code.visualstudio.com/docs/agents/run/canvases); Morsel hasn't been verified there. |
| GitHub Copilot app | Verified. Requires **MCP Apps** turned on in the app's settings. |
| Copilot CLI in a terminal | Can install and update the plugin, but terminal chats don't render Morsels. |

## Releasing

From a clean `main` that matches `origin/main`, maintainers run [`npm run release`](../scripts/release.mjs). It defaults to a patch bump; pass `-- minor`, `-- major`, or `-- <version>` to choose another version.

The script tests and builds Morsel, updates the marketplace version, and commits and pushes the built `plugin/` to GitHub.

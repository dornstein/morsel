# Contributing to Morsel

[Home](README.md)

To build a mini-app rather than change the extension, use the [authoring skill](extension/skills/morsel/SKILL.md).

## Development setup

From the repository root, with Node.js and npm:

```sh
npm install
npm run build
```

The [build](scripts/build.mjs) targets Node 20 and writes `dist/morsel`, bundling runtime dependencies but leaving the host-provided Copilot SDK external. It also writes the same files as a Copilot plugin to `dist/plugin`. Dependencies are listed in [package.json](package.json); npm uses your configured registry.

For local development, run `npm run install-extension` to rebuild and replace `~/.copilot/extensions/morsel`, then reload extensions or start a new chat. The canvas marks any build the release script didn't make as **Dev build**, and **Help** › **About** shows its version, commit and folder. Uninstall any packaged copy first so only one copy loads. For the GitHub marketplace install, use `copilot plugin uninstall morsel@morsel`. See [host support](docs/distribution.md#hosts).

## Source map

- Runtime and tools: [extension.mjs](extension/extension.mjs), and [server.js](src/server.js), the MCP server it serves over HTTP.
- UI: [shell.html](src/shell.html) for mini-apps; [canvas.html](extension/canvas.html) for the shared collection and Help.
- State: [morsels.mjs](extension/morsels.mjs), [history.mjs](extension/history.mjs), [workspaces.mjs](extension/workspaces.mjs), [files.mjs](extension/files.mjs).
- Requests: [requests.mjs](extension/requests.mjs), [grants.mjs](extension/grants.mjs), [web.mjs](extension/web.mjs).

## Validate changes

Run the tests covering your change, for example:

```sh
node --test extension/morsels.test.mjs extension/history.test.mjs
```

For all existing tests:

```sh
npm test
npm run build
```

When you change how the extension registers or serves its MCP server, or a host updates its Copilot runtime, check Morsel in each Copilot host installed on this computer (VS Code, VS Code Insiders and the GitHub Copilot app):

```sh
npm run test:hosts
```

It builds Morsel, starts each host's own runtime the way the host does, with Morsel in temporary folders, and checks that a chat gets Morsel's tools, can create and show a Morsel, and can load its page. The chat is set up like a busy one: one MCP server is slow, so the chat's servers are still starting when Morsel joins. The last check reports what Morsel did to keep its server in the chat and fails if it couldn't. It doesn't call a model.

For UI changes, check affected layouts, themes, keyboard access, errors, and pinned updates in the host. A standalone page does not verify sandboxing or approvals.

## Distribution

[Distributing Morsel](docs/distribution.md) explains how maintainers release the plugin. The committed `plugin/` folder and the version in `.github/plugin/marketplace.json` are release output; don't edit them when making source changes.

## Design rules

- Keep the extension generic; app-specific code and libraries belong in each app's self-contained HTML.
- Keep the user's model of Morsel small. Don't add user-visible concepts, terms, groupings, or behaviors (in UI, docs, Help, or tool descriptions) unless the project owner explicitly asks for them. Propose them first.
- Use `morsel.fetch` for web access; never bypass approvals.
- Preserve ownership, in-place updates, approvals, and isolation. See [How it works](docs/how-it-works.md).
- Follow host themes and accessibility. Keep app content primary.
- Update the relevant audience guide, in-app Help, or authoring skill when behavior changes. Keep the skill self-contained.

## Skill loading limitation

The build copies the authoring skill into `dist/morsel/skills`. Current runtimes reject extension-provided `joinSession({ skills: { directories } })`, so do not reintroduce that startup-breaking option. Installing the plugin installs the skill; with a development copy, the skill must be installed where Copilot looks for skills.

## Brand icon

The standard mark is a chat bubble containing three app panels: conversation becoming software.

- [Canonical SVG](docs/assets/morsel.svg) inherits `currentColor` when inline; [inverse SVG](docs/assets/morsel-inverse.svg) is white for dark surfaces. Images do not inherit surrounding text color.
- Use 16-24px beside labels, 32-64px for larger placements. 12px loses interior detail.
- Preserve geometry, transparency, and scaled strokes. Do not use the logo as an approval or status indicator.
- Beside a label, use `aria-hidden="true"` (inline) or `alt=""` (image). Give standalone controls an accessible action name.

<details>
<summary>Actual-size icon previews (12-64px)</summary>


| 12px | 16px | 20px | 24px | 32px | 48px | 64px |
| --- | --- | --- | --- | --- | --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="12" height="12" alt="Morsel at 12px"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="16" height="16" alt="Morsel at 16px"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="20" height="20" alt="Morsel at 20px"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="24" height="24" alt="Morsel at 24px"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="32" height="32" alt="Morsel at 32px"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="48" height="48" alt="Morsel at 48px"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg"><img src="docs/assets/morsel.svg" width="64" height="64" alt="Morsel at 64px"></picture> |

</details>

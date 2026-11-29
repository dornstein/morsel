# Distributing Morsel

[Home](../README.md) · [Contributing](../CONTRIBUTING.md)

This page tracks how Morsel reaches people. Morsel is a personal project: its source lives in the GitHub repository `dornstein/morsel`, which will be public so anyone can install Morsel from it. Inside Microsoft, people get it through Agency, which receives only the built plugin.

| Route | Audience | Status |
| --- | --- | --- |
| [Straight from GitHub](#straight-from-github) | Anyone | 0.1.1 released; installs as `morsel@morsel` for people who can see the repository, which is private today |
| [Agency playground](#agency-playground) | Microsoft early adopters | 0.1.1 in [playground PR 33847](https://github.com/agency-microsoft/playground/pull/33847), waiting for a teammate's approval |
| [Agency curated](#agency-curated) | All Microsoft employees | After the playground |

## Package: one Copilot plugin

- Copilot CLI and Agency both install plugins. A plugin's `extensions` field carries Copilot extensions, supported since Copilot CLI 1.0.62. Agency ships its own canvases this way, in its `agency-gh-app-extensions` plugin.
- Installing a plugin copies a folder from git without building it, so the published folder must hold the built plugin: a manifest and `extensions/morsel/` with the [build](../scripts/build.mjs) output.
- `extension.mjs` must start with a `// Extension: morsel` comment and a one-line description, which Agency's catalog displays.
- A plugin can also carry skills. Installing the plugin installs the authoring skill, which a bare extension can't load (see [Skill loading limitation](../CONTRIBUTING.md#skill-loading-limitation)).
- Data lives in `~/.copilot/morsel` wherever the extension is installed. Keep only one copy installed: the plugin or a development copy in `~/.copilot/extensions/morsel`.
- `npm run build` writes the plugin to `dist/plugin`. Its manifest comes from `package.json`, and the build adds the `// Extension: morsel` comment.

## Hosts

Morsel needs a host that runs Copilot extensions and renders MCP Apps.

| Host | Status |
| --- | --- |
| VS Code Agents window | Works; developed here |
| VS Code Chat view, Copilot CLI session | Should work: [VS Code's docs](https://code.visualstudio.com/docs/agents/run/canvases) say extensions run in Copilot harness sessions in the Chat view. Not yet tried |
| VS Code Local, Claude or Codex sessions, browser clients | No extensions, per VS Code's docs |
| GitHub Copilot app | Loads extensions from `~/.copilot/extensions`, repositories and plugins ([GitHub docs](https://docs.github.com/en/copilot/how-tos/github-copilot-app/working-with-canvas-extensions)). Its executable mentions MCP App pages, but rendering is not yet tried. If it starts extensions with the `copilot` executable, as the terminal does, Morsel's server fails the same way |
| Copilot CLI in a terminal | Installs the plugin and starts the extension, but Morsel's server fails: the extension starts it with the program running the extension, which there is the `copilot` executable, not Node. It also can't show Morsels |

## Routes

### Straight from GitHub

- The repository is also a plugin marketplace named `morsel`. Its catalog, [`.github/plugin/marketplace.json`](../.github/plugin/marketplace.json), lists the plugin in `plugin/`, so Morsel's ID is `morsel@morsel`.
  - Keep both names: commands and settings that refer to Morsel use the ID.
  - The release script sets the catalog entry's version and description.
- Installing:
  - Terminal: `copilot plugin marketplace add dornstein/morsel`, then `copilot plugin install morsel@morsel`.
  - VS Code: the link `vscode://chat-plugin/install?source=dornstein%2Fmorsel&plugin=morsel` (`vscode-insiders://` for Insiders) adds the marketplace and installs Morsel after a confirmation. On a web page, wrap it in `https://vscode.dev/redirect?url=` with the link URL-encoded. Customize → Browse also lists Morsel once the marketplace is added. Not yet tried.
  - Updating: `copilot plugin update morsel@morsel`, or **Check for and Apply Updates** in VS Code.
  - Don't document `copilot plugin install dornstein/morsel:plugin`. It works, but the CLI deprecates direct installs, and installing both ways leaves two copies.
- Installing doesn't build, so the `plugin/` folder on `main` holds the built plugin from the latest release.
  - Only the release script updates it. People get only releases, and contributors never touch built files.
  - Between releases it deliberately lags the source.
- Needs the repository to be public, with a license.

### Agency playground

- Repository: `agency-microsoft/playground` (internal). Its CONTRIBUTING.md, README.md and `scripts/security_scan.py` are the source for the rules below.
- **Each release copies the built plugin into the playground**, at `plugins/morsel/`. People install from the playground and never need access to our repository. Full plugins with extensions already live there, such as `catalogs/copilot/plugins/evalcli`.
  - We don't use a stub pointing at `dornstein/morsel`. That needs a one-time Agency review, because a personal repository isn't in a trusted organization.
- Releasing, with `npm run release` ([release script](../scripts/release.mjs)):
  - It runs locally from a clean, pushed `main`. It runs the tests, bumps the version (the next patch version unless given `minor`, `major` or a version) in `package.json` and the marketplace catalog, builds, commits the build to `plugin/` and pushes `main`.
  - It then puts the same build, plus [`agency/agency.json`](../agency/agency.json) and [`agency/OWNERS`](../agency/OWNERS), on a new playground branch `morsel/release-<version>`, using the work account (`gh auth token --user davidorn_microsoft`), and opens the PR with auto-merge on. GitHub and Agency users get the same version.
  - `--dry-run` builds and lists the playground changes without changing anything. `--playground-only` publishes the committed `plugin/` folder again, to retry a failed playground step.
  - A teammate's approval is the only manual step. The playground requires one approval from someone other than the last pusher on every PR, then merges and deletes the branch once checks pass.
  - The script runs locally so that no work-account credential is stored in the personal repository.
- Layout for a Copilot-only plugin:
  - `plugin.json` at the plugin root.
  - `agency.json` with a new `pluginId` GUID that never changes, `"engines": ["copilot"]`, `category` and `authors`.
  - `extensions/morsel/` with the build output.
  - `skills/morsel/SKILL.md`.
  - An `OWNERS` file listing us. Curated promotion requires the PR author to be a code owner of the plugin folder.
- `agency plugin check` passes on this layout.
- Merging needs:
  - "Agency Open Contributor" CoreIdentity access (Reader, auto-approved for full-time employees) for the author and a reviewer.
  - One approval from that reviewer. The Agency team doesn't review playground PRs.
  - The required automated checks, including the security scan.
- What the security scan blocks on:
  - Anything secrets detection finds in any file (critical).
  - `eval(`, `new Function(` or `innerHTML =` inside JavaScript code blocks in `SKILL.md` files (high). Our skill has no code blocks.
  - JavaScript files aren't checked for code patterns; only Python is.
  - False positives can be exempted in `.security-exemptions.json` with a justification, which the reviewer sees.
- Branches inactive for 30 days are deleted, and images and archives (`.png`, `.zip` and similar) are rejected. The Morsel package has neither.

### Agency curated

- Repository: `agency-microsoft/.github-private`. A playground PR asks for promotion with the `promote-to-curated` label; `curated-preflight` checks readiness first.
- Requirements:
  - Two full-time employees named as contacts in `agency.json` `authors`.
  - An `es-metadata.yml` file naming the Service Tree ownership and the ADO routing for issues.
  - Support provided by us.
  - Tested and documented.
  - Full security scans (OWASP and CVE) with no critical or high findings.
  - Answers to the governance submission's seven sections.
  - One to two weeks of playground use with feedback.
- Promotion also runs CodeQL, which does scan JavaScript.
- A plugin that points at an outside source must pin it to a commit. A plugin kept in the playground is promoted from its folder.

## Next steps

- [ ] Try Morsel in a Chat view Copilot CLI session and in the GitHub Copilot app, then update the [host requirements](users.md#set-up).
- [x] Package Morsel as a plugin, including the authoring skill.
- [x] Write the release script.
- [x] Try the installed plugin in a new Agents window chat.
- [ ] Try installing from the marketplace in VS Code, and check that Morsel's extension loads.
- [ ] Find a reviewer with Agency Open Contributor access.
- [x] Run the first release (`npm run release`), which opens the playground PR.
- [ ] Make the repository public, with a license.
- [ ] After early adopters have used it, run `curated-preflight`, then promote.

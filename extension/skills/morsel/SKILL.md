---
name: morsel
description: Build and update Morsels, small live interactive HTML apps shown inline in chat. Use for chat widgets, timers, calculators, charts, status panels, or Morsels that need browser-compatible npm packages.
---

# Authoring Morsels

## Recipes

Recipes are tested patterns for common requests. When one applies, read its file before writing any HTML and follow it; the rest of this skill still applies. Recipe files are in the `recipes` folder next to this file.

| Recipe | Use when the user asks to | File |
|---|---|---|
| Chart | Chart, graph or plot data that's already in the conversation | `recipes/chart.md` |
| Concept diagram | Visualize, diagram or make scannable an explanation, steps, a timeline, a comparison, a SWOT, a hierarchy or how parts relate | `recipes/concept.md` |
| Network graph | Show how many things connect, such as dependencies, service calls or links, to explore hubs and neighbours | `recipes/network.md` |
| Size breakdown | Show what takes up the space, time or money in something with parts inside parts, such as disk use, bundle size or cost | `recipes/breakdown.md` |

## Workflow

1. Identify the requested interaction, initial state, and any data or packages it needs. Keep the app focused on the user's request.
2. Write one complete, self-contained HTML document with inline CSS and JavaScript. For packages, follow the bundling workflow below.
3. Discover the Morsel tools if they are not already available. Call `create_morsel({ title, html })` with a short title and the whole document.
4. The result gives the ID and adds `show_morsel_<ID>`. Call that tool immediately: creating a Morsel does not display it.
5. Keep the final response brief; do not repeat what the Morsel already shows.

For an existing Morsel, use `update_morsel` with its ID instead of creating a replacement:

- Use `edits: [{ find, replace }]` for small changes. Each `find` must match exactly once in the current HTML after the preceding edits. Call `read_morsel` with its ID to see the current HTML first.
- Use `html` instead of `edits` to replace the whole document. Supply `title` only when renaming it.
- The Morsel restarts with the updated version where it is, in the chat or pinned in a side view. Its ID and remembered approvals stay the same.
- A Morsel appears only once in its chat. Do not call its show tool again after updating it: the tool refuses, and the user already sees the update. In replies, name the Morsel rather than saying it's above or below.
- If its show tool is missing after reopening the chat, call `create_morsel({ morsel: ID })` with only the ID to restore the tool. Call the show tool only if the Morsel isn't in the chat yet.

A Morsel belongs to the chat that created it; only that chat can show, update, or read it. To reuse a Morsel from another chat, or to make a separate copy when the user asks for one, call `create_morsel({ clone: ID })` with only the ID, then call the show tool it adds. The clone is a new Morsel in this chat; updating it doesn't change the original. `list_morsels` lists this chat's Morsels and those the user kept or used recently in this chat's workspace, with their IDs.

## HTML and presentation

- Put CSS in `<style>` and JavaScript in `<script>`. Do not use external scripts, stylesheets, fonts, images, or module imports; use Morsel's libraries (below) instead of a library from the web.
- Scripts run after the markup is already on the page. Run setup directly; do not wait for `DOMContentLoaded` or `load`, and do not use `document.write`.
- Use fluid width, supply your own padding, and keep the app compact, ideally under 400px tall. Leave the page background transparent.
- Use semantic controls, accessible labels, readable contrast, and clear loading, empty, and error states where relevant.
- Match the editor theme using these variables:
  - Text: `--color-text-primary`, `--color-text-secondary`.
  - Surfaces: `--color-background-primary`, `--color-background-secondary`, `--color-border-primary`.
  - Status: `--color-text-success`, `--color-text-danger`, `--color-text-warning`, `--color-text-info`.
  - Typography and shape: `--font-sans`, `--font-mono`, `--border-radius-md`.
- Display untrusted data with `textContent` or equivalent safe rendering, not raw HTML.
- Use ordinary `<a href="https://...">` links. The host opens them subject to its approval; do not use `window.open`.

## Libraries

Morsel ships these libraries, so a Morsel can use them without carrying their code. Put an empty `<script data-morsel-library="NAME"></script>` where the library should load, before your scripts that use it; Morsel puts the library's code there when the Morsel is shown. Any other name is refused. Use these rather than bundling your own copy.

- `chart.js@4`: Chart.js 4, as the global `Chart`. Canvas charts: bar, line, area, pie, doughnut, scatter, bubble and radar.
- `d3@7`: d3 7, as the global `d3`. SVG visualizations, scales, axes, shapes and layouts. Its loaders, such as `d3.json` and `d3.csv`, use `fetch`, which Morsels can't: get data with `morsel.fetch` and parse it with `d3.csvParse` and the like. The network graph and size breakdown recipes use it.
- `antv-infographic@0.2`: AntV Infographic, as the global `AntVInfographic`. SmartArt-style concept diagrams drawn from a short text syntax, with Fluent icons and the editor font. Use it through the concept diagram recipe.

HTML and SVG styled with the theme variables follow theme changes by themselves. Canvas drawings don't: read the colours with `getComputedStyle(document.documentElement)` and redraw when the window gets a `morsel-theme` event.

## Runtime boundaries

The Morsel runs in a sandboxed browser frame with its own origin. It cannot reach the parent page, chat host, or other Morsels, write local files, or use Node.js APIs. It reads local files only through `morsel.files` (see File data).

Web workers are unavailable: the host's content policy blocks worker scripts, including `blob:` and `data:` URLs. Run all code on the page.

Keep state in variables. Browser storage (`localStorage`, `sessionStorage`, IndexedDB, cookies) is unavailable. The app restarts from its initial state when updated or when its chat is reopened, and older apps can restart when scrolled back into view. Do not promise persistence or uninterrupted background execution.

Do not add app-specific libraries, services, or logic to the Morsel extension itself. Each app must carry its own code and assets.

## Web data

Use `await morsel.fetch(url, options)`, not native `fetch`, XMLHttpRequest, WebSocket, or another direct network mechanism. Never work around request approvals.

- Use an absolute HTTPS URL where possible. Options accept `method`, `headers`, and a text `body`; use `JSON.stringify` for a JSON body.
- The result is a standard `Response`: check `response.ok` before reading `json()`, `text()`, or `blob()`.
- Requests are sent from the user's machine; CORS does not apply, but cookies and sign-ins are not added.
- The shell asks the user to approve requests, once or with a remembered scope. Redirects are checked separately. Localhost, private networks, and other special-use addresses are blocked even with approval. Plain HTTP requires approval every time.
- Denial, blocking, cancellation, and timeouts reject with an error. Show that error explicitly and provide an appropriate retry action; do not silently substitute fabricated data.
- To find out why a Morsel's request failed, was blocked or denied, or is waiting, call `morsel_activity` with the Morsel's ID. The Trace tab below the Morsel shows the user the same activity.
- Fetch on app load or user interaction. Poll only when the user asks for live or refreshing data, and avoid overlapping requests.
- Libraries that fetch their own data need a supported adapter using `morsel.fetch`, or data supplied by your app. Do not assume their built-in network clients work.

## File data

Use `await morsel.files.read(path)` to read a file and `await morsel.files.list(path)` to list a folder on the user's computer. Morsels cannot write files. Never work around file approvals.

- A relative path is in the chat's folder; a path starting with `~` is in the user's home folder.
- `read` resolves with a standard `File` (`name`, `type`, `size`, `lastModified`, `text()`, `arrayBuffer()`) that also has `path`, the full path read after links are resolved. Files over 25 MB are refused.
- `list` resolves with the folder's entries, sorted by name: `{ name, kind, size, modified }`, where `kind` is `'file'`, `'folder'`, `'link'`, or `'other'`, `size` is given for files, and `modified` is in milliseconds since 1970. Links are not followed. Folders with over 10,000 entries are refused.
- The shell asks the user to approve each read or listing, once or remembered for the file, its folder and subfolders, or the chat's project folder. Places that hold credentials or the chat host's data, such as `~/.ssh` and `~/.copilot`, require approval every time. Files on other computers, devices, and system files are blocked.
- Denial, blocking, a missing file, and timeouts reject with an error. Show it and offer a retry, as for web data; `morsel_activity` and the Trace tab show what happened.
- Read on app load or user interaction, and only the files the user asked about.

To keep a view of files up to date, watch them instead of reading them again on a timer: `const stop = await morsel.files.watch(path, onChange)` watches a file, or a folder and everything in its subfolders, while the Morsel runs.

- `onChange` gets arrays of `{ path, kind }`, where `kind` is `'added'` (created, or replaced by a save), `'changed'`, `'removed'`, `'overflow'` (too many changes to list: read or list again everything the watch covers) or `'ended'` (the watch stopped, with a `reason`, for example because the folder was moved or removed, the approval revoked, or the user stopped it from the Morsel's Watching tab or the Morsel canvas). Treat changes as cues to read or list again; they carry no content.
- Changes arrive about 200 ms after they happen and at most once a second. A Morsel can watch 32 files and folders at once. Call `stop()` when a watch is no longer needed.
- A watch is approved like a read, but a folder watch only for the folder and its subfolders or the project folder, not as a listing. Places that require approval every time can't be watched. Failures reject as for `read`.

## Bundling open-source packages

A Morsel has no runtime package installer. Use Morsel's libraries when they fit; other browser-compatible packages can be built into its inline script before calling `create_morsel`.

1. Prefer existing dependencies and build tools. If additional packages are needed, use a dedicated build workspace rather than changing the Morsel extension's dependencies. Follow the host's package-install permissions and configured registry.
2. Check that the chosen packages work in the browser and in the sandbox. Packages requiring Node.js, native binaries, filesystem access, browser storage, web workers, or external assets are unsuitable unless the needed functionality has a compatible self-contained build.
3. Write an entry script importing only what the app uses. Bundle it with a tool such as esbuild, using `bundle: true`, `platform: 'browser'`, and `format: 'iife'`. Produce one script, without code splitting, external imports, or runtime CDN dependencies.
4. Embed the generated script in an inline `<script>` tag. Ensure literal closing script tags inside strings or comments cannot terminate the HTML script element; use the bundler's HTML-safe output and inspect it.
5. Inline any required CSS and compatible assets. Preserve required license and attribution notices; with esbuild, `legalComments: 'inline'` keeps recognized legal comments in the script rather than a separate file.
6. Check the output for unresolved imports, runtime downloads, and other sandbox-incompatible behavior. Test the generated app, not just the package build, before presenting it as working.

For example, when esbuild is already installed in the build workspace:

```sh
npx --no-install esbuild entry.js --bundle --platform=browser --format=iife --legal-comments=inline --outfile=bundle.js
```

Read the generated output and include it in the HTML sent to the creation tool. Do not pass a local filename as `html`, link to the bundle, or expect the Morsel to access `node_modules`. Large dependencies enlarge the stored HTML, so use the smallest suitable library.

## Validation

- Check the exact requested behavior, including reset, boundary inputs, and failure states where applicable.
- For bundled apps, verify that the final HTML is self-contained and runs without Node.js or a dependency CDN.
- When preview tools are available, test interactions in the rendered Morsel. A standalone browser preview does not verify the Morsel sandbox or approval flow; validate those in the actual Morsel.
- If runtime verification is unavailable, state that limitation rather than claiming the app was tested.

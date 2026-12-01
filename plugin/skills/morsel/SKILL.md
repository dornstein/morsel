---
name: morsel
description: Build and update Morsels, small live interactive HTML apps shown inline in chat. Use for chat widgets, timers, calculators, charts, status panels, or Morsels that need browser-compatible npm packages.
---

# Authoring Morsels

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

- Put CSS in `<style>` and JavaScript in `<script>`. Do not use external scripts, stylesheets, fonts, images, or module imports.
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

## Runtime boundaries

The Morsel runs in a sandboxed browser frame with its own origin. It cannot reach the parent page, chat host, or other Morsels, read or write local files, or use Node.js APIs.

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

## Bundling open-source packages

A Morsel has no runtime package installer. Browser-compatible packages can be built into its inline script before calling `create_morsel`.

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

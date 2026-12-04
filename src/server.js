// The Morsel MCP server: the tools the model calls to create, show and change Morsels, the tools
// Morsel pages call, and each Morsel's page. The Morsel extension serves it for its chat over
// HTTP on this computer (startMorselServer) and answers each tool through `ask`.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { localhostHostValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { McpServer, ResourceTemplate, createMcpHandler } from '@modelcontextprotocol/server';
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { LIBRARIES } from '../extension/libraries.mjs';

// Each Morsel has its own page, with its ID and title built in. The chat host names the page's
// tab, for example when it's pinned in a side view, after the title the page gives.
const MORSEL_URI = 'ui://morsel/{morsel}';
const SHOW_PREFIX = 'show_morsel_';
const PAGE_MORSEL = '/* morsel */ null';
const shellHtml = await readFile(new URL('./shell.html', import.meta.url), 'utf8');

const description = `Create a Morsel: a small, live, interactive mini-app shown inline in the chat response, such as a countdown timer, clock, stopwatch, counter, calculator, chart, or status panel.

Use this whenever the user asks to show, display, build, or render a small widget, timer, or visual in the chat. Write the whole Morsel as one complete, self-contained HTML document and pass it as \`html\`, with a short \`title\`.

This tool stores the Morsel and adds a tool named show_morsel_<ID> that shows it. The Morsel isn't visible until you call that tool, so call it right after this one.

Rules for the HTML:
- Put all CSS and JavaScript inline in <style> and <script> tags. Don't load anything from a URL directly (scripts, stylesheets, fonts, images, fetch, XMLHttpRequest, WebSocket); the frame blocks it. Get data with morsel.fetch or morsel.files (see below).
- Scripts run after the markup is already on the page. Run setup code directly instead of waiting for DOMContentLoaded or load, and don't use document.write.
- It sits inside a chat bubble: keep it compact (ideally under 400px tall), use a fluid width, and add your own padding (the page has none).
- Match the editor theme with these CSS variables: --color-text-primary, --color-text-secondary, --color-background-primary, --color-background-secondary, --color-border-primary, --color-text-success, --color-text-danger, --color-text-warning, --color-text-info, --font-sans, --font-mono, --border-radius-md. Leave the page background transparent.
- The Morsel restarts from its initial state whenever the chat is reopened or the Morsel is updated.
- Use ordinary <a href="https://..."> links to open web pages. The shell sends link clicks to the chat host to open in the browser, subject to its approval; don't use window.open.
- The Morsel runs in a sandboxed frame with its own origin, so browser storage (localStorage, sessionStorage, IndexedDB, cookies) isn't available. Keep state in variables.

Morsel ships these libraries, so a Morsel can use them without including their code. Put an empty <script data-morsel-library="NAME"></script> where the library should load, before the scripts that use it, and Morsel puts the library there when the Morsel is shown. Any other name is refused.
${Object.entries(LIBRARIES).map(([name, { about }]) => `- ${name}: ${about}`).join('\n')}

To get data from the web, the Morsel's script calls \`await morsel.fetch(url, options)\` instead of fetch. It takes an absolute http or https URL and the usual fetch options method, headers and body (text only; use JSON.stringify for JSON), and resolves with a standard Response (ok, status, headers, text(), json(), blob()). The request is sent from the user's machine, so CORS doesn't apply, and no cookies or sign-ins are added. The user approves requests in a prompt shown in the Morsel, above its content, either once or from now on for a URL, origin or site; each redirect is checked like a new request. A bar below the Morsel lets the user see its approvals and a trace of its requests. Requests to this computer or a private network are always blocked. Plain http requests must be approved every time, so prefer https. morsel.fetch rejects with an Error when a request is blocked, denied or not answered. So make requests only when the Morsel loads or when the user acts, repeat them on a timer only when the user asks for live or refreshing data, and show loading and error states. To find out what happened to a Morsel's requests, call morsel_activity.

To read the user's files, the Morsel's script calls \`await morsel.files.read(path)\`, which resolves with a standard File (name, type, size, lastModified, text(), arrayBuffer()) that also has \`path\`, the full path it read, or \`await morsel.files.list(path)\`, which resolves with the folder's entries as { name, kind, size, modified } objects, where kind is 'file', 'folder', 'link' or 'other', and modified is in milliseconds since 1970. A relative path is in the chat's folder, and one that starts with ~ is in the user's home folder. Morsels can't write files. The user approves each read or listing in the Morsel's prompt, either once or from now on for the file, its folder or the chat's project folder. Reads in places that hold credentials or the chat host's own data, such as ~/.ssh and ~/.copilot, must be approved every time; files on other computers, devices and system files are always blocked; files over 25 MB and folders with over 10,000 entries are refused. Both reject with an Error when a read is blocked, denied, not answered or fails, so read files only when the Morsel loads or when the user acts, and show loading and error states.

To follow changes instead of reading again on a timer, call \`const stop = await morsel.files.watch(path, changes => ...)\` with a file, or a folder to watch it and its subfolders. It's approved like a read, but a folder only for the folder and its subfolders, and places that hold credentials or the chat host's data can't be watched. The function gets arrays of { path, kind }, where kind is 'added' (created or replaced), 'changed', 'removed', 'overflow' (too many changes to list: look again at everything) or 'ended' (the watch stopped, with a reason, for example because the folder was removed, the approval revoked or the user stopped it). Treat changes as a cue to read or list again. Changes come at most once a second, only while the Morsel runs; a Morsel can watch 32 files and folders at once. Call stop() when done.

The result gives the Morsel's ID. To change a Morsel, call update_morsel with its ID rather than creating a new Morsel. A Morsel appears only once in its chat, and the user may pin it in a side view: its show tool refuses to show it again, and the user sees each update where the Morsel is. So in replies, name the Morsel rather than saying it's above or below. If its show tool isn't available, for example after the chat was reopened, call this tool with only \`morsel\` set to the ID to add it back.

A Morsel belongs to the chat that created it, and only that chat can show, change or read it. To use a Morsel from another chat, or a separate copy of one in this chat, call this tool with only \`clone\` set to its ID: that makes a new Morsel in this chat with the same title, HTML and approvals, which you then show and can change without affecting the original. list_morsels lists this chat's Morsels and those kept or used recently in this chat's workspace.`;

const updateDescription = `Change one of this chat's Morsels, by its ID from the create_morsel result. Wherever it is, in the chat or pinned in a side view, it restarts with the new version, and so does the Morsel when the chat is reopened. The Morsel keeps its ID, and approvals remembered for it still apply. Don't call its show tool afterwards: the Morsel is already in the chat, and the user sees the update there. To see its current HTML first, call read_morsel.

Pass \`edits\` to change parts of the current HTML; each \`find\` must appear exactly once in the HTML as it is after the edits before it. Pass \`html\` instead to replace the whole document. The same rules for the HTML apply as for create_morsel.`;

const showDescription = (id, title) => `Show the "${title}" Morsel (ID ${id}) in the chat, at its latest version. The Morsel is visible to the user when this tool returns, so reply with a brief note rather than repeating its contents. A Morsel appears only once in its chat, so call this only once: to change it later, use update_morsel.`;

// A Morsel's own page: the shell with the Morsel's ID and title built in, escaped so they
// can't end the script.
function morselPage(id, title) {
	const page = JSON.stringify({ id, title }).replace(/</g, '\\u003c');
	return shellHtml.replace(PAGE_MORSEL, () => page);
}

// One server instance, for one HTTP request. `showTools` holds the chat's show_morsel_<ID> tools,
// by Morsel ID with their titles, and `toolsChanged` tells the client when they change.
function createServer({ ask, showTools, toolsChanged }) {
	const server = new McpServer({ name: 'morsel', version: '0.1.0' });

	for (const [id, title] of showTools) {
		registerShowTool(id, title);
	}

	// Adds a Morsel's show tool for this chat, or renames it.
	async function setShowTool(id, title, ctx) {
		if (showTools.get(id) !== title) {
			showTools.set(id, title);
			await toolsChanged(ctx);
		}
	}

	async function renameShowTool(id, title, ctx) {
		if (showTools.has(id)) {
			await setShowTool(id, title, ctx);
		}
	}

	function registerShowTool(id, title) {
		registerAppTool(
			server,
			`${SHOW_PREFIX}${id}`,
			{
				title,
				description: showDescription(id, title),
				inputSchema: z.object({}),
				// Showing a Morsel changes nothing outside the sandboxed frame, so the tool
				// doesn't need a confirmation.
				annotations: { readOnlyHint: true, openWorldHint: false },
				_meta: { ui: { resourceUri: `ui://morsel/${id}`, visibility: ['model'] } },
			},
			async (_, ctx) => {
				try {
					const shown = await ask({ op: 'show', morsel: id }, ctx.mcpReq.signal);
					return { content: [{ type: 'text', text: `The "${shown.title}" Morsel (ID ${shown.id}) is now showing in the chat, at version ${shown.version}.` }] };
				} catch (error) {
					return failed(error.message);
				}
			},
		);
	}

	registerAppTool(
		server,
		'create_morsel',
		{
			title: 'Create Morsel',
			description,
			inputSchema: z.object({
				title: z.string().optional().describe('Short name for a new Morsel, for example "Countdown from 100".'),
				html: z.string().optional().describe('Complete, self-contained HTML document for a new Morsel.'),
				morsel: z.string().optional().describe('ID of one of this chat\'s Morsels, to add back the tool that shows it. Leave out the other parameters.'),
				clone: z.string().optional().describe('ID of a Morsel from any chat, to make a new Morsel in this chat as a copy of it. Leave out the other parameters.'),
			}),
			// Creating a Morsel only stores it, so the tool doesn't need a confirmation.
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { visibility: ['model'] } },
		},
		async ({ title, html, morsel, clone }, ctx) => {
			const given = [morsel, clone, title ?? html].filter(each => each !== undefined).length;
			if (given !== 1) {
				return failed('Pass one of: title and html, for a new Morsel; morsel, to add back the tool that shows one of this chat\'s Morsels; or clone, to copy a Morsel into this chat. To change a Morsel, use update_morsel.');
			}
			if (morsel === undefined && clone === undefined && (title === undefined || html === undefined)) {
				return failed('A new Morsel needs both title and html.');
			}
			let created;
			try {
				created = await ask(
					morsel !== undefined ? { op: 'restore', morsel } : clone !== undefined ? { op: 'clone', morsel: clone } : { op: 'create', title, html },
					ctx.mcpReq.signal);
			} catch (error) {
				return failed(error.message);
			}
			await setShowTool(created.id, created.title, ctx);
			const tool = `${SHOW_PREFIX}${created.id}`;
			let text;
			if (morsel !== undefined) {
				text = `The "${created.title}" Morsel (ID ${created.id}) is at version ${created.version}. If it isn't in the chat yet, call ${tool} to show it; if it is, don't show it again.`;
			} else if (clone !== undefined) {
				text = `Cloned the "${created.from.title}" Morsel (ID ${created.from.id}) as the new "${created.title}" Morsel (ID ${created.id}), which belongs to this chat. It isn't showing yet: call ${tool} now to show it. Change the clone with update_morsel; the original isn't affected.`;
			} else {
				text = `Created the "${created.title}" Morsel (ID ${created.id}). It isn't showing yet: call ${tool} now to show it.`;
			}
			return { content: [{ type: 'text', text }] };
		},
	);

	registerAppTool(
		server,
		'update_morsel',
		{
			title: 'Update Morsel',
			description: updateDescription,
			inputSchema: z.object({
				morsel: z.string().describe('ID of the Morsel to change.'),
				edits: z.array(z.object({
					find: z.string().describe('Text in the current HTML to replace. It must appear exactly once.'),
					replace: z.string().describe('Text to put in its place.'),
				})).optional().describe('Changes to the current HTML, applied in order. Best for small changes.'),
				html: z.string().optional().describe('Complete new HTML document, replacing the current one.'),
				title: z.string().optional().describe('New short name for the Morsel.'),
			}),
			// Like creating a Morsel, changing one only changes what Morsel frames show, so the
			// tool doesn't need a confirmation.
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { visibility: ['model'] } },
		},
		async (change, ctx) => {
			try {
				const { id, title, version } = await ask({ op: 'update', ...change }, ctx.mcpReq.signal);
				await renameShowTool(id, title, ctx);
				return { content: [{ type: 'text', text: `The "${title}" Morsel (ID ${id}) is now at version ${version}. Wherever it's running, it has restarted with this version.` }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	registerAppTool(
		server,
		'read_morsel',
		{
			title: 'Read Morsel',
			description: 'Get the current title, version and HTML of one of this chat\'s Morsels, by its ID, for example to change it with update_morsel. Morsels from other chats can be cloned with create_morsel, but not read.',
			inputSchema: z.object({ morsel: z.string().describe('ID of the Morsel.') }),
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { visibility: ['model'] } },
		},
		async ({ morsel }, ctx) => {
			try {
				const { id, title, version, html } = await ask({ op: 'read', morsel }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: `The "${title}" Morsel (ID ${id}) is at version ${version}. Its HTML follows.\n\n${html}` }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	registerAppTool(
		server,
		'list_morsels',
		{
			title: 'List Morsels',
			description: 'List Morsels as JSON: workspace, the folder of this chat\'s workspace (one clone of a repository with its worktrees, a folder outside any repository, or "No workspace" for plain chats); thisChat, the Morsels shown in this chat, newest first; kept, those the user keeps in this workspace\'s Morsels list on the Morsel canvas; and recent, those last shown or changed in this workspace\'s chats. Each has its id, title and version, and whether it\'s in this chat and belongs to this chat. Clone one with create_morsel to use it here if it doesn\'t belong to this chat.',
			inputSchema: z.object({}),
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { visibility: ['model'] } },
		},
		async (_, ctx) => {
			try {
				const listed = await ask({ op: 'list' }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(listed) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// Only Morsel pages can call this tool. A page loads its Morsel's latest version with it,
	// then keeps calling it with wait to pick up updates.
	registerAppTool(
		server,
		'morsel_version',
		{
			title: 'Get a newer Morsel version',
			description: 'Used only by Morsels: returns a Morsel\'s latest version number as JSON, with its title and HTML if it is newer than `version`. With `wait`, waits up to 50 seconds for a newer version.',
			inputSchema: z.object({
				morsel: z.string().describe('ID of the Morsel.'),
				version: z.number().int().min(0).describe('Version the Morsel page has, or 0 for none.'),
				wait: z.boolean().optional().describe('Wait for a newer version.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ morsel, version, wait }, ctx) => {
			try {
				const latest = await ask({ op: 'version', morsel, version, wait: wait === true }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(latest) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// Only Morsel pages can call this tool, for morsel.fetch. The Morsel extension's request
	// manager blocks the request, sends it, or holds it until the user answers its prompt in the
	// Morsel frame that sent it.
	registerAppTool(
		server,
		'fetch',
		{
			title: 'Fetch a URL for a Morsel',
			description: 'Used only by Morsels: sends one HTTP request if it is allowed and returns the response as JSON (status, statusText, headers, base64 body).',
			inputSchema: z.object({
				url: z.string().describe('Absolute http or https URL.'),
				method: z.string().optional().describe('HTTP method. Defaults to GET.'),
				headers: z.record(z.string(), z.string()).optional().describe('Request headers.'),
				body: z.string().optional().describe('Request body, as text.'),
				from: z.object({
					morsel: z.string().optional().describe('ID of the Morsel sending the request.'),
					title: z.string().optional().describe('Title of the Morsel sending the request.'),
				}).optional().describe('Which Morsel is sending the request.'),
				caller: z.string().optional().describe('ID of the Morsel frame sending the request, which shows its prompt if it needs an answer.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async (request, ctx) => {
			try {
				const response = await ask({ op: 'fetch', ...request }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(response) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// Only Morsel pages can call this tool, for morsel.files. Like fetch, the request manager
	// blocks the read, listing or watch, does it, or holds it until the user answers.
	registerAppTool(
		server,
		'morsel_files',
		{
			title: 'Read a file or list a folder for a Morsel',
			description: 'Used only by Morsels: reads one file (path, name, size, modified, type, base64 body), lists one folder (path, entries) or starts watching a file or folder (watch, path, kind) if it is allowed, and returns the result as JSON.',
			inputSchema: z.object({
				action: z.enum(['read', 'list', 'watch']).describe('Read a file, list a folder, or watch a file or folder for changes.'),
				path: z.string().describe("Path of the file or folder. A relative path is in the chat's folder, and ~ is the user's home folder."),
				from: z.object({
					morsel: z.string().optional().describe('ID of the Morsel sending the request.'),
					title: z.string().optional().describe('Title of the Morsel sending the request.'),
				}).optional().describe('Which Morsel is sending the request.'),
				caller: z.string().optional().describe('ID of the Morsel frame sending the request, which shows its prompt if it needs an answer.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async (request, ctx) => {
			try {
				const response = await ask({ op: 'files', ...request }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(response) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// Only Morsel pages can call this tool. A page whose frame watches files keeps one call to it
	// waiting, however many files and folders the frame watches, and passes the changes it
	// returns to the frame.
	registerAppTool(
		server,
		'morsel_file_changes',
		{
			title: 'Get file changes for a Morsel',
			description: 'Used only by Morsels: returns, as JSON, what changed in the files and folders one Morsel frame watches (changes, each with watch, path and kind) and how many watches it has (watching). With `wait`, waits up to 50 seconds for changes. With `stop`, stops those watches instead.',
			inputSchema: z.object({
				caller: z.string().describe('ID of the Morsel frame.'),
				wait: z.boolean().optional().describe('Wait for changes.'),
				stop: z.union([z.literal('all'), z.array(z.string())]).optional().describe('IDs of watches to stop, or "all".'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ caller, wait, stop }, ctx) => {
			try {
				const latest = await ask({ op: 'file-changes', caller, stop, wait: wait === true }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(latest) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// Only Morsel pages can call these four tools. A page watches for what it shows outside the
	// Morsel's frame: the prompts its frame's requests wait on, the Morsel's activity, the
	// approvals that apply to it and the files and folders it watches. It sends the user's
	// answers, revokes the Morsel's own approvals and stops its watches.
	registerAppTool(
		server,
		'morsel_watch',
		{
			title: 'Get what a Morsel page shows',
			description: 'Used only by Morsels: returns, as JSON, the prompts that requests from one Morsel frame are waiting on, the Morsel\'s recent activity in this chat, the remembered approvals that apply to it, the files and folders it watches, and a version. With `version` and `wait`, waits up to 50 seconds for a change from that version.',
			inputSchema: z.object({
				caller: z.string().describe('ID of the Morsel frame.'),
				morsel: z.string().optional().describe('ID of the Morsel, if it has one.'),
				version: z.string().optional().describe('Version the Morsel page has.'),
				wait: z.boolean().optional().describe('Wait for a change from `version`.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ caller, morsel, version, wait }, ctx) => {
			try {
				const latest = await ask({ op: 'watch', caller, morsel, version, wait: wait === true }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(latest) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	registerAppTool(
		server,
		'morsel_answer',
		{
			title: 'Answer a Morsel request\'s prompt',
			description: 'Used only by Morsels: records the user\'s answer to a prompt from morsel_watch.',
			inputSchema: z.object({
				prompt: z.string().describe('ID of the prompt.'),
				answer: z.enum(['once', 'deny', 'remember']).describe('Allow once, deny, or allow from now on.'),
				scope: z.string().optional().describe('With remember: key of the scope to allow.'),
				morsel: z.enum(['this', 'any']).optional().describe('With remember: for this Morsel or any Morsel.'),
				where: z.enum(['chat', 'workspace', 'everywhere']).optional().describe('With remember: in this chat, in every chat in this workspace, or everywhere.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async (choice, ctx) => {
			try {
				await ask({ op: 'answer', ...choice }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: 'Answered.' }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	registerAppTool(
		server,
		'morsel_revoke',
		{
			title: 'Revoke a Morsel\'s approval',
			description: 'Used only by Morsels: removes one of a Morsel\'s own remembered approvals.',
			inputSchema: z.object({
				morsel: z.string().describe('ID of the Morsel.'),
				approval: z.string().describe('ID of the approval, from morsel_watch.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ morsel, approval }, ctx) => {
			try {
				await ask({ op: 'revoke', morsel, approval }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: 'Revoked.' }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	registerAppTool(
		server,
		'morsel_stop_watch',
		{
			title: 'Stop a Morsel\'s file watch',
			description: 'Used only by Morsels: stops one of a Morsel\'s own file watches. The Morsel is told the watch ended.',
			inputSchema: z.object({
				caller: z.string().describe('ID of the Morsel frame.'),
				morsel: z.string().optional().describe('ID of the Morsel, if it has one.'),
				watch: z.string().describe('ID of the watch, from morsel_watch.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ caller, morsel, watch }, ctx) => {
			try {
				await ask({ op: 'stop-watch', caller, morsel, watch }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: 'Stopped.' }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// A Morsel page sends a picture of the Morsel for the Morsel canvas's list of the chat's
	// Morsels.
	registerAppTool(
		server,
		'morsel_thumbnail',
		{
			title: 'Save a picture of a Morsel',
			description: 'Used only by Morsels: keeps a PNG picture of a Morsel\'s version, if it\'s still the latest.',
			inputSchema: z.object({
				morsel: z.string().describe('ID of the Morsel.'),
				version: z.number().int().describe('Version of the Morsel the picture shows.'),
				image: z.string().max(1_500_000).describe('The PNG image, base64-encoded.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ morsel, version, image }, ctx) => {
			try {
				const { kept } = await ask({ op: 'thumbnail', morsel, version, image }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: kept ? 'Saved.' : 'Not saved: the Morsel has a newer version.' }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// The model reads Morsel activity with this tool, for example to find out why a request
	// failed. Reading it changes nothing, so it doesn't need a confirmation.
	registerAppTool(
		server,
		'morsel_activity',
		{
			title: 'Get Morsel activity',
			description: 'Returns this chat\'s recent Morsel activity as JSON, newest last: Morsels shown and updated, each web request and file read a Morsel made (what, status, what allowed or refused it, HTTP status, size, time taken, error), and approvals remembered or revoked. Pass `morsel` for one Morsel\'s activity. Use it to find out why a Morsel\'s request failed, was blocked or denied, or is waiting for approval. It\'s kept in memory and cleared when the chat\'s extensions restart.',
			inputSchema: z.object({
				morsel: z.string().optional().describe('ID of a Morsel, for just its activity.'),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { visibility: ['model'] } },
		},
		async ({ morsel }, ctx) => {
			try {
				const { entries } = await ask({ op: 'activity', morsel }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(entries) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// The chat host reads a Morsel's page again when the chat is reopened, so this serves the
	// page for any stored Morsel, even one whose show tool this server hasn't added.
	registerAppResource(
		server,
		'Morsel page',
		new ResourceTemplate(MORSEL_URI, { list: undefined }),
		{ description: 'Page that shows one Morsel, by its ID.' },
		async (uri, { morsel }, ctx) => {
			const id = String(morsel);
			let title = 'Morsel';
			try {
				({ title } = await ask({ op: 'info', morsel: id }, ctx.mcpReq.signal));
			} catch (error) {
				// The page still loads the Morsel by its ID, or says it isn't available.
				console.error(`[morsel] Couldn't get the title of Morsel ${id}:`, error.message);
			}
			return { contents: [{ uri: uri.href, mimeType: RESOURCE_MIME_TYPE, text: morselPage(id, title) }] };
		},
	);

	return server;
}

function failed(text) {
	return { isError: true, content: [{ type: 'text', text }] };
}

// Serves the server on a free port on this computer, for the extension of one chat. `ask` answers
// each tool with the extension's state: ask(request, signal) resolves with a result or rejects with
// an Error whose message the tool returns. Every HTTP request gets a new server instance
// (createMcpHandler), so the chat's show tools are kept here.
//
// Only a client with the returned headers can use the server: their secret token keeps out other
// programs and other people on this computer, and the Host check keeps out web pages that point
// their own name at this address.
export async function startMorselServer({ ask, onerror = () => {} }) {
	const showTools = new Map();
	let handler;
	const toolsChanged = async ctx => {
		handler.notify.toolsChanged();
		// Clients of the 2025 protocol have no stream for changes, so the request that changed the
		// tools also carries the notice.
		await ctx?.mcpReq.notify({ method: 'notifications/tools/list_changed' }).catch(() => {});
	};
	handler = createMcpHandler(() => createServer({ ask, showTools, toolsChanged }), { onerror });
	const serve = toNodeHandler(handler, { onerror });
	const checkHost = localhostHostValidation();
	const token = randomBytes(32).toString('base64url');
	const expected = Buffer.from(`Bearer ${token}`);
	const server = http.createServer((request, response) => {
		if (!checkHost(request, response)) {
			return;
		}
		const given = Buffer.from(request.headers.authorization ?? '');
		if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
			response.writeHead(401, { 'Content-Type': 'text/plain' }).end('Unauthorized');
			return;
		}
		if (request.url?.split('?')[0] !== '/mcp') {
			response.writeHead(404).end();
			return;
		}
		serve(request, response).catch(onerror);
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
	return {
		url: `http://127.0.0.1:${server.address().port}/mcp`,
		headers: { Authorization: `Bearer ${token}` },
		close: async () => {
			await handler.close();
			server.closeAllConnections();
			await new Promise(resolve => server.close(resolve));
		},
	};
}
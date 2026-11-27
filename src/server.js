import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

// Morsels shown with the earlier show_morsel tool use this page, which learns which Morsel it
// shows from the tool call.
const SHELL_URI = 'ui://morsel/shell.html';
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
- Put all CSS and JavaScript inline in <style> and <script> tags. Don't load anything from a URL directly (scripts, stylesheets, fonts, images, fetch, XMLHttpRequest, WebSocket); the frame blocks it. Get data with morsel.fetch (see below).
- Scripts run after the markup is already on the page. Run setup code directly instead of waiting for DOMContentLoaded or load, and don't use document.write.
- It sits inside a chat bubble: keep it compact (ideally under 400px tall), use a fluid width, and add your own padding (the page has none).
- Match the editor theme with these CSS variables: --color-text-primary, --color-text-secondary, --color-background-primary, --color-background-secondary, --color-border-primary, --color-text-success, --color-text-danger, --color-text-warning, --color-text-info, --font-sans, --font-mono, --border-radius-md. Leave the page background transparent.
- The Morsel restarts from its initial state whenever the chat is reopened or the Morsel is updated.
- Use ordinary <a href="https://..."> links to open web pages. The shell sends link clicks to the chat host to open in the browser, subject to its approval; don't use window.open.
- The Morsel runs in a sandboxed frame with its own origin, so browser storage (localStorage, sessionStorage, IndexedDB, cookies) isn't available. Keep state in variables.

To get data from the web, the Morsel's script calls \`await morsel.fetch(url, options)\` instead of fetch. It takes an absolute http or https URL and the usual fetch options method, headers and body (text only; use JSON.stringify for JSON), and resolves with a standard Response (ok, status, headers, text(), json(), blob()). The request is sent from the user's machine, so CORS doesn't apply, and no cookies or sign-ins are added. The user approves requests in a prompt shown in the Morsel, above its content, either once or from now on for a URL, origin or site; each redirect is checked like a new request. Requests to this computer or a private network are always blocked. Plain http requests must be approved every time, so prefer https. morsel.fetch rejects with an Error when a request is blocked, denied or not answered. So make requests only when the Morsel loads or when the user acts, repeat them on a timer only when the user asks for live or refreshing data, and show loading and error states.

The result gives the Morsel's ID. To change a Morsel, call update_morsel with its ID rather than creating a new Morsel. To show a Morsel's latest version again, for example at the end of the chat, call its show_morsel_<ID> tool. If that tool isn't available, for example after the chat was reopened, call this tool with only \`morsel\` set to the ID to add it back.`;

const updateDescription = `Change a Morsel, by its ID from the create_morsel result. Every copy of it, in the chat or pinned in a side view, restarts with the new version, and so does the Morsel when the chat is reopened. The Morsel keeps its ID, and approvals remembered for it still apply.

Pass \`edits\` to change parts of the current HTML; each \`find\` must appear exactly once in the HTML as it is after the edits before it. Pass \`html\` instead to replace the whole document. The same rules for the HTML apply as for create_morsel.

If the Morsel was shown in your previous reply, the user sees the update there. Otherwise, also call its show_morsel_<ID> tool, so the user sees the new version in your reply.`;

const showDescription = (id, title) => `Show the "${title}" Morsel (ID ${id}) in the chat, at its latest version. The Morsel is visible to the user when this tool returns, so reply with a brief note rather than repeating its contents.`;

// A Morsel's own page: the shell with the Morsel's ID and title built in, escaped so they
// can't end the script.
function morselPage(id, title) {
	const page = JSON.stringify({ id, title }).replace(/</g, '\\u003c');
	return shellHtml.replace(PAGE_MORSEL, () => page);
}

function createServer() {
	const server = new McpServer({ name: 'morsel', version: '0.1.0' });

	// The show_morsel_<ID> tools added in this chat. They last as long as this server does.
	const showTools = new Map();

	function addShowTool(id, title) {
		const existing = showTools.get(id);
		if (existing) {
			renameShowTool(id, title);
			return;
		}
		showTools.set(id, registerAppTool(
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
			async () => {
				try {
					const shown = await askExtension({ op: 'identify', morsel: id });
					return { content: [{ type: 'text', text: `The "${shown.title}" Morsel (ID ${shown.id}) is now showing in the chat, at version ${shown.version}.` }] };
				} catch (error) {
					return failed(error.message);
				}
			},
		));
	}

	function renameShowTool(id, title) {
		const tool = showTools.get(id);
		if (tool && tool.title !== title) {
			tool.update({ title, description: showDescription(id, title) });
		}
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
				morsel: z.string().optional().describe('ID of an existing Morsel, to add back the tool that shows it. Leave out title and html.'),
			}),
			// Creating a Morsel only stores it, so the tool doesn't need a confirmation.
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { visibility: ['model'] } },
		},
		async ({ title, html, morsel }) => {
			if (morsel !== undefined && html !== undefined) {
				return failed('Pass either morsel, to add back the tool that shows a Morsel, or title and html, for a new Morsel. To change a Morsel, use update_morsel.');
			}
			if (morsel === undefined && (title === undefined || html === undefined)) {
				return failed('A new Morsel needs both title and html.');
			}
			let created;
			try {
				created = await askExtension(morsel !== undefined ? { op: 'identify', morsel } : { op: 'identify', title, html });
			} catch (error) {
				return failed(error.message);
			}
			addShowTool(created.id, created.title);
			const tool = `${SHOW_PREFIX}${created.id}`;
			let text;
			if (morsel !== undefined) {
				text = `The "${created.title}" Morsel (ID ${created.id}) is at version ${created.version}. Call ${tool} now to show it.`;
			} else if (created.version > 1) {
				text = `The same HTML was created and updated before, as the "${created.title}" Morsel (ID ${created.id}), now at version ${created.version}. It isn't showing yet: call ${tool} now to show it.`;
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
				const { id, title, version } = await askExtension({ op: 'update', ...change }, ctx.mcpReq.signal);
				renameShowTool(id, title);
				return { content: [{ type: 'text', text: `The "${title}" Morsel (ID ${id}) is now at version ${version}. Wherever it's running, it has restarted with this version.` }] };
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
				const latest = await askExtension({ op: 'version', morsel, version, wait: wait === true }, ctx.mcpReq.signal);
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
				const response = await askExtension({ op: 'fetch', ...request }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(response) }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	// Only Morsel pages can call these two tools. While its frame has requests in flight, a
	// page watches for the prompts they wait on, shows them, and sends the user's answers.
	registerAppTool(
		server,
		'morsel_prompts',
		{
			title: 'Get a Morsel frame\'s requests waiting for an answer',
			description: 'Used only by Morsels: returns, as JSON, the prompts that requests from one Morsel frame are waiting on, and their version. With `version` and `wait`, waits up to 50 seconds for them to change from that version.',
			inputSchema: z.object({
				caller: z.string().describe('ID of the Morsel frame.'),
				version: z.number().int().min(0).optional().describe('Version the Morsel page has.'),
				wait: z.boolean().optional().describe('Wait for a change from `version`.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ caller, version, wait }, ctx) => {
			try {
				const latest = await askExtension({ op: 'prompts', caller, version, wait: wait === true }, ctx.mcpReq.signal);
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
			description: 'Used only by Morsels: records the user\'s answer to a prompt from morsel_prompts.',
			inputSchema: z.object({
				prompt: z.string().describe('ID of the prompt.'),
				answer: z.enum(['once', 'deny', 'remember']).describe('Allow once, deny, or allow from now on.'),
				scope: z.string().optional().describe('With remember: key of the scope to allow.'),
				morsel: z.enum(['this', 'any']).optional().describe('With remember: for this Morsel or any Morsel.'),
				chat: z.enum(['this', 'all']).optional().describe('With remember: in this chat or all chats.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async (choice, ctx) => {
			try {
				await askExtension({ op: 'answer', ...choice }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: 'Answered.' }] };
			} catch (error) {
				return failed(error.message);
			}
		},
	);

	registerAppResource(
		server,
		'Morsel shell',
		SHELL_URI,
		{ description: 'Page that shows a Morsel shown with the earlier show_morsel tool.' },
		async () => ({
			contents: [{ uri: SHELL_URI, mimeType: RESOURCE_MIME_TYPE, text: shellHtml }],
		}),
	);

	// The chat host reads a Morsel's page again when the chat is reopened, so this serves the
	// page for any stored Morsel, even one whose show tool this server hasn't added.
	registerAppResource(
		server,
		'Morsel page',
		new ResourceTemplate(MORSEL_URI, { list: undefined }),
		{ description: 'Page that shows one Morsel, by its ID.' },
		async (uri, { morsel }) => {
			const id = String(morsel);
			let title = 'Morsel';
			try {
				({ title } = await askExtension({ op: 'identify', morsel: id }));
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

// The Morsel extension starts this server for one chat and passes the pipe it listens on.
// Each request is one JSON line sent on a new connection, answered by one JSON line. Closing
// the connection early cancels the request.
function askExtension(request, signal) {
	const pipe = process.env.MORSEL_PIPE;
	if (!pipe) {
		return Promise.reject(new Error("Morsels need the Morsel extension, which didn't start this server."));
	}
	return new Promise((resolve, reject) => {
		let reply = '';
		const socket = net.connect(pipe);
		const onAbort = () => {
			socket.destroy();
			reject(new Error('The request was cancelled.'));
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		socket.setEncoding('utf8');
		socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'));
		socket.on('data', chunk => reply += chunk);
		socket.on('error', error => reject(new Error(`Couldn't reach the Morsel extension: ${error.message}`)));
		socket.on('end', () => {
			signal?.removeEventListener('abort', onAbort);
			try {
				const { result, error } = JSON.parse(reply);
				if (error) {
					reject(new Error(error));
				} else {
					resolve(result);
				}
			} catch {
				reject(new Error('The Morsel extension sent a reply that could not be read.'));
			}
		});
	});
}

serveStdio(createServer, {
	onerror: error => console.error('[morsel]', error),
});

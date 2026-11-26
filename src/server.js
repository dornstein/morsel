import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

const SHELL_URI = 'ui://morsel/shell.html';
const shellHtml = await readFile(new URL('./shell.html', import.meta.url), 'utf8');

const description = `Show a Morsel: a small, live, interactive mini-app rendered inline in the chat response, such as a countdown timer, clock, stopwatch, counter, calculator, chart, or status panel.

Use this whenever the user asks to show, display, build, or render a small widget, timer, or visual in the chat. Write the whole Morsel as one complete, self-contained HTML document and pass it as \`html\`.

Rules for the HTML:
- Put all CSS and JavaScript inline in <style> and <script> tags. Don't load anything from a URL directly (scripts, stylesheets, fonts, images, fetch, XMLHttpRequest, WebSocket); the frame blocks it. Get data with morsel.fetch (see below).
- Scripts run after the markup is already on the page. Run setup code directly instead of waiting for DOMContentLoaded or load, and don't use document.write.
- It sits inside a chat bubble: keep it compact (ideally under 400px tall), use a fluid width, and add your own padding (the page has none).
- Match the editor theme with these CSS variables: --color-text-primary, --color-text-secondary, --color-background-primary, --color-background-secondary, --color-border-primary, --color-text-success, --color-text-danger, --color-text-warning, --color-text-info, --font-sans, --font-mono, --border-radius-md. Leave the page background transparent.
- The Morsel restarts from its initial state whenever the chat is reopened.
- Use ordinary <a href="https://..."> links to open web pages. The shell sends link clicks to the chat host to open in the browser, subject to its approval; don't use window.open.

To get data from the web, the Morsel's script calls \`await morsel.fetch(url, options)\` instead of fetch. It takes an absolute http or https URL and the usual fetch options method, headers and body (text only; use JSON.stringify for JSON), and resolves with a standard Response (ok, status, headers, text(), json(), blob()). The request is sent from the user's machine, so CORS doesn't apply, and no cookies or sign-ins are added. The user approves requests in the Morsel panel, either once or from now on for a URL, origin or site; each redirect is checked like a new request. Requests to this computer or a private network are always blocked. Plain http requests must be approved every time, so prefer https. morsel.fetch rejects with an Error when a request is blocked, denied or not answered. So make requests only when the Morsel loads or when the user acts, repeat them on a timer only when the user asks for live or refreshing data, and show loading and error states.

The Morsel is already visible to the user when this tool returns, so reply with a brief note rather than repeating its contents.`;

function createServer() {
	const server = new McpServer({ name: 'morsel', version: '0.1.0' });

	registerAppTool(
		server,
		'show_morsel',
		{
			title: 'Show Morsel',
			description,
			inputSchema: z.object({
				title: z.string().describe('Short name for the Morsel, for example "Countdown from 100".'),
				html: z.string().describe('Complete, self-contained HTML document for the Morsel.'),
			}),
			// Showing a Morsel changes nothing outside the sandboxed frame, so the tool
			// doesn't need a confirmation.
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { resourceUri: SHELL_URI, visibility: ['model'] } },
		},
		async ({ title, html }) => {
			// The ID tells the Morsel's page which Morsel it is, so its requests can say so.
			let id;
			try {
				({ id } = await askExtension({ op: 'identify', title, html }));
			} catch (error) {
				console.error('[morsel] Couldn\'t get a Morsel ID:', error.message);
			}
			return {
				content: [{ type: 'text', text: `The "${title}" Morsel is now showing in the chat.` }],
				...(id && { _meta: { 'morsel/id': id } }),
			};
		},
	);

	// Only Morsels can call this tool, through morsel.fetch. The Morsel extension's request
	// manager blocks it, sends it, or asks the user in the Morsel panel.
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
				}).optional().describe('Which Morsel says it is sending the request.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async (request, ctx) => {
			try {
				const response = await askExtension({ op: 'fetch', ...request }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: JSON.stringify(response) }] };
			} catch (error) {
				return { isError: true, content: [{ type: 'text', text: error.message }] };
			}
		},
	);

	registerAppResource(
		server,
		'Morsel shell',
		SHELL_URI,
		{ description: 'Page that renders the HTML passed to show_morsel.' },
		async () => ({
			contents: [{ uri: SHELL_URI, mimeType: RESOURCE_MIME_TYPE, text: shellHtml }],
		}),
	);

	return server;
}

// The Morsel extension starts this server for one chat and passes the pipe it listens on.
// Each request is one JSON line sent on a new connection, answered by one JSON line. Closing
// the connection early cancels the request.
function askExtension(request, signal) {
	const pipe = process.env.MORSEL_PIPE;
	if (!pipe) {
		return Promise.reject(new Error("The Morsel extension didn't start this server, so this Morsel can't fetch anything."));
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

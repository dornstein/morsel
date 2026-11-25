import { readdir, readFile, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

const SHELL_URI = 'ui://morsel/shell.html';
const shellHtml = await readFile(new URL('./shell.html', import.meta.url), 'utf8');

const description = `Show a Morsel: a small, live, interactive mini-app rendered inline in the chat response, such as a countdown timer, clock, stopwatch, counter, calculator, chart, or status panel.

Use this whenever the user asks to show, display, build, or render a small widget, timer, or visual in the chat. Write the whole Morsel as one complete, self-contained HTML document and pass it as \`html\`.

Rules for the HTML:
- Put all CSS and JavaScript inline in <style> and <script> tags. Don't load anything from a URL (scripts, stylesheets, fonts, images, fetch, WebSocket); the Morsel has no direct network access.
- Scripts run after the markup is already on the page. Run setup code directly instead of waiting for DOMContentLoaded or load, and don't use document.write.
- It sits inside a chat bubble: keep it compact (ideally under 400px tall), use a fluid width, and add your own padding (the page has none).
- Match the editor theme with these CSS variables: --color-text-primary, --color-text-secondary, --color-background-primary, --color-background-secondary, --color-border-primary, --color-text-success, --color-text-danger, --color-text-warning, --color-text-info, --font-sans, --font-mono, --border-radius-md. Leave the page background transparent.
- The Morsel restarts from its initial state whenever the chat is reopened.

To get data from outside the Morsel (web pages, files, services), the Morsel's script can run any tool VS Code offers: \`const text = await morsel.callTool(toolName, input)\`. It resolves with the tool's output as text, and rejects with an Error if the tool fails or the user declines it. Call list_morsel_tools first to find a suitable tool and its input schema, and use only tools it returns. VS Code may ask the user to approve a call. Make calls when the Morsel loads or when the user acts; repeat them on a timer only when the user asks for live or refreshing data, at the interval they ask for, and never in a tight loop. Show loading and error states.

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
		async ({ title }) => ({
			content: [{ type: 'text', text: `The "${title}" Morsel is now showing in the chat.` }],
		}),
	);

	server.registerTool(
		'list_morsel_tools',
		{
			title: 'List tools for Morsels',
			description: 'List the VS Code tools a Morsel can run with morsel.callTool. Without a query, returns every tool\'s name and a short description. With a query, returns only tools whose name or description contains one of its words, including each tool\'s input schema.',
			inputSchema: z.object({
				query: z.string().optional().describe('Words to search for, for example "fetch web".'),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ query }) => {
			const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
			const tools = (await askBroker({ op: 'list' }))
				.filter(tool => !words.length || words.some(word => `${tool.name} ${tool.description}`.toLowerCase().includes(word)))
				.map(({ name, description, inputSchema }) => words.length
					? { name, description: truncate(description, 500), inputSchema }
					: { name, description: truncate(description, 120) });
			return { content: [{ type: 'text', text: JSON.stringify(tools) }] };
		},
	);

	// Only Morsels can call this tool, through morsel.callTool. VS Code still applies the
	// requested tool's own approval, because the broker extension runs it.
	registerAppTool(
		server,
		'call_tool',
		{
			title: 'Run a tool for a Morsel',
			description: 'Used only by Morsels: runs a VS Code tool and returns its output as text.',
			inputSchema: z.object({
				tool: z.string().describe('Name of the VS Code tool to run.'),
				input: z.record(z.string(), z.unknown()).optional().describe('Input for the tool.'),
			}),
			_meta: { ui: { visibility: ['app'] } },
		},
		async ({ tool, input }, ctx) => {
			try {
				const parts = await askBroker({ op: 'invoke', tool, input: input ?? {} }, ctx.mcpReq.signal);
				return { content: [{ type: 'text', text: parts.map(partText).join('\n') }] };
			} catch (error) {
				const text = error.name === 'Canceled' ? `The user declined to run ${tool}.` : error.message;
				return { isError: true, content: [{ type: 'text', text }] };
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

// The Morsel VS Code extension (the broker) lists each VS Code window here. Requests go
// to the window that was focused most recently.
const BROKER_DIR = path.join(os.tmpdir(), 'morsel-broker');

async function askBroker(request, signal) {
	const entries = [];
	const files = await readdir(BROKER_DIR).catch(() => []);
	for (const file of files.filter(name => name.endsWith('.json'))) {
		const entryFile = path.join(BROKER_DIR, file);
		try {
			entries.push({ entryFile, ...JSON.parse(await readFile(entryFile, 'utf8')) });
		} catch {
			// The extension may be rewriting the file; skip it this time.
		}
	}
	entries.sort((a, b) => b.focusedAt - a.focusedAt);
	for (const { entryFile, pipe } of entries) {
		let socket;
		try {
			socket = await connect(pipe);
		} catch (error) {
			if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
				// That window closed without removing its entry.
				await rm(entryFile, { force: true });
				continue;
			}
			throw error;
		}
		return exchange(socket, request, signal);
	}
	throw new Error("The Morsel extension isn't running in VS Code, so this Morsel can't run tools.");
}

function connect(pipe) {
	return new Promise((resolve, reject) => {
		const socket = net.connect(pipe);
		socket.once('connect', () => resolve(socket));
		socket.once('error', reject);
	});
}

// Sends one JSON line and reads one back. Aborting closes the connection, which cancels
// the tool run in VS Code.
function exchange(socket, request, signal) {
	return new Promise((resolve, reject) => {
		let reply = '';
		const onAbort = () => {
			socket.destroy();
			reject(Object.assign(new Error('The tool run was cancelled.'), { name: 'Canceled' }));
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		socket.setEncoding('utf8');
		socket.on('data', chunk => reply += chunk);
		socket.on('error', reject);
		socket.on('end', () => {
			signal?.removeEventListener('abort', onAbort);
			try {
				const { result, error } = JSON.parse(reply);
				if (error) {
					reject(Object.assign(new Error(error.message), { name: error.name }));
				} else {
					resolve(result);
				}
			} catch {
				reject(new Error('The Morsel extension sent a reply that could not be read.'));
			}
		});
		socket.write(JSON.stringify(request) + '\n');
	});
}

function partText(part) {
	switch (part.type) {
		case 'text':
			return part.text;
		case 'promptTsx':
			return promptTsxText(part.value);
		case 'data':
			return /^text\/|json/.test(part.mimeType)
				? Buffer.from(part.base64, 'base64').toString('utf8')
				: `[${part.mimeType} data, ${Buffer.from(part.base64, 'base64').length} bytes]`;
		default:
			return '';
	}
}

// Prompt-tsx output is a JSON tree whose text pieces carry a `text` field.
function promptTsxText(node) {
	let text = '';
	const walk = value => {
		if (Array.isArray(value)) {
			value.forEach(walk);
		} else if (value && typeof value === 'object') {
			if (typeof value.text === 'string') {
				text += (value.lineBreakBefore && text ? '\n' : '') + value.text;
			} else {
				Object.values(value).forEach(walk);
			}
		}
	};
	walk(node);
	return text;
}

function truncate(text = '', max) {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

serveStdio(createServer, {
	onerror: error => console.error('[morsel]', error),
});

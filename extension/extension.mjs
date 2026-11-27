// Morsel Copilot extension. The Copilot runtime starts one copy of this file for each chat.
// It adds the Morsel MCP server to the chat, gives each Morsel an ID, stores each Morsel's
// latest version, sends the web requests Morsels ask for when the request manager allows them,
// and provides the Morsel canvas: approval prompts, this chat's activity trace, remembered
// approvals and a help page.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, joinSession } from '@github/copilot-sdk/extension';
import { GrantStore } from './grants.mjs';
import { MorselStore } from './morsels.mjs';
import { AnswerError, RequestManager } from './requests.mjs';
import { classifyWeb, sendWeb } from './web.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_NAME = 'morsel';
// Shared by every chat: the remembered approvals, each Morsel's latest version, and the key
// Morsel IDs are made with.
const DATA_FOLDER = path.join(os.homedir(), '.copilot', 'morsel');
const FETCH_TIMEOUT_MS = 60_000;
const APPROVAL_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
// How long a panel that should be open gets to poll before a new one is opened instead.
const PANEL_WAIT_MS = 3_000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// The chat's ID is set once the extension has joined the chat.
const requests = new RequestManager({
	grants: new GrantStore(DATA_FOLDER),
	approvalTimeoutMs: APPROVAL_TIMEOUT_MS,
	onAsk: async () => showPanel(await joined),
});

// When a panel page last polled. The runtime can still count a panel as open after VS Code
// stopped showing it, so only a page that is actually polling counts.
let lastPoll = 0;

async function polledSince(since, ms) {
	for (const end = Date.now() + ms; lastPoll < since && Date.now() < end;) {
		await delay(200);
	}
	return lastPoll >= since;
}

let showing;
function showPanel(session) {
	showing ??= (async () => {
		const open = instanceId => session.rpc.canvas.open({ canvasId: canvas.declaration.id, instanceId });
		const known = [...openInstances].at(-1);
		if (known) {
			// Re-opening an open panel brings it to the front.
			const since = Date.now();
			const reopened = await open(known).then(() => true, () => false);
			if (reopened && await polledSince(since, PANEL_WAIT_MS)) {
				return;
			}
			openInstances.delete(known);
		}
		await open(`morsel-${randomUUID()}`);
	})().finally(() => showing = undefined);
	return showing;
}

// Morsel IDs are an HMAC of the Morsel's HTML with a key kept in DATA_FOLDER, so a Morsel in
// one chat can't work out the ID of a Morsel in another chat.
async function loadKey() {
	const file = path.join(DATA_FOLDER, 'morsel-id.key');
	try {
		return Buffer.from(await readFile(file, 'utf8'), 'hex');
	} catch (error) {
		if (error.code !== 'ENOENT') {
			throw error;
		}
	}
	await mkdir(DATA_FOLDER, { recursive: true });
	const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
	await writeFile(temp, randomBytes(32).toString('hex'));
	try {
		// Linking fails if another chat made the key first, and never leaves a half-written key.
		await link(temp, file);
	} catch (error) {
		if (error.code !== 'EEXIST') {
			throw error;
		}
	} finally {
		await rm(temp, { force: true });
	}
	return Buffer.from(await readFile(file, 'utf8'), 'hex');
}

let key;
const morselKey = () => key ??= loadKey().catch(error => {
	key = undefined;
	throw error;
});

// The title each Morsel ID was shown with in this chat.
const titles = new Map();
const morsels = new MorselStore(path.join(DATA_FOLDER, 'morsels'));

// A new Morsel gets its ID and its first stored version. A Morsel shown again by ID comes
// from the store.
async function identify({ title, html, morsel }) {
	if (morsel !== undefined) {
		const stored = await morsels.get(morsel);
		if (!stored) {
			throw new Error(`There's no stored Morsel with ID ${morsel}. Morsels shown before they could be updated can't be shown again by ID; show a new one instead.`);
		}
		titles.set(stored.id, stored.title);
		return { id: stored.id, title: stored.title, version: stored.version };
	}
	const id = createHmac('sha256', await morselKey()).update(String(html)).digest('base64url').slice(0, 22);
	// A Morsel's page loads it from the store, so a Morsel that can't be stored can't be shown.
	const stored = await morsels.add(id, { title: String(title), html: String(html) });
	titles.set(id, stored.title);
	return { id, title: stored.title, version: stored.version };
}

async function update({ morsel, title, html, edits }) {
	const stored = await morsels.update(morsel, { title, html, edits });
	titles.set(stored.id, stored.title);
	return { id: stored.id, title: stored.title, version: stored.version };
}

// Who a request says it's from. Any Morsel in this chat can claim any ID or title, so this is
// only shown as what the request says.
function sender(chat, from) {
	const morsel = typeof from?.morsel === 'string' && from.morsel ? from.morsel : undefined;
	const claimed = typeof from?.title === 'string' && from.title ? from.title : undefined;
	return { chat, morsel, morselTitle: titles.get(morsel) ?? claimed };
}

function formatBytes(count) {
	return count < 1024 ? `${count} bytes` : `${(count / 1024).toFixed(1)} KB`;
}

// The next request after a redirect, following the rules browsers use.
function redirected(request, status, location) {
	const url = new URL(location, request.url).href;
	let { method, body, headers } = request;
	if (((status === 301 || status === 302) && method === 'POST') || (status === 303 && method !== 'GET' && method !== 'HEAD')) {
		method = 'GET';
		body = undefined;
		headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !/^content-/i.test(name)));
	}
	if (new URL(url).origin !== new URL(request.url).origin) {
		headers = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'authorization'));
	}
	return { method, url, headers, body, redirectedFrom: request.url };
}

// Sends a Morsel's request through the request manager, checking each redirect as a new request.
async function morselFetch({ url, method, headers, body, from }, signal) {
	const session = await joined;
	const claimed = sender(session.sessionId, from);
	let request = { method: String(method || 'GET').toUpperCase(), url: String(url), headers: headers ?? {}, body };
	for (let redirects = 0; ; redirects++) {
		const current = request;
		const response = await requests.run(
			{ kind: 'web', action: current.method, target: current.url, from: claimed },
			{
				classify: () => classifyWeb(current),
				execute: async (checked, cancel) => {
					const result = await sendWeb(current, checked, cancel, FETCH_TIMEOUT_MS);
					return { result, summary: `HTTP ${result.status} · ${formatBytes(result.body.length)}` };
				},
			},
			signal,
		);
		const location = response.headers.find(([name]) => name.toLowerCase() === 'location')?.[1];
		if (!REDIRECT_STATUSES.has(response.status) || !location) {
			return {
				url: current.url,
				status: response.status,
				statusText: response.statusText,
				headers: response.headers,
				body: response.body.toString('base64'),
			};
		}
		if (redirects === MAX_REDIRECTS) {
			throw new Error(`Stopped after ${MAX_REDIRECTS} redirects.`);
		}
		request = redirected(current, response.status, location);
	}
}

// The Morsel server sends each request on a new connection as one JSON line and reads one
// JSON line back. It closes the connection early to cancel.
const pipe = process.platform === 'win32'
	? `\\\\.\\pipe\\morsel-${randomUUID()}`
	: path.join(os.tmpdir(), `morsel-${randomUUID()}.sock`);

const broker = net.createServer(socket => {
	let request = '';
	let handled = false;
	const cancel = new AbortController();
	socket.setEncoding('utf8');
	socket.on('error', () => {});
	socket.on('close', () => cancel.abort());
	socket.on('data', async chunk => {
		request += chunk;
		const newline = request.indexOf('\n');
		if (handled || newline < 0) {
			return;
		}
		handled = true;
		let reply;
		try {
			const message = JSON.parse(request.slice(0, newline));
			if (message.op === 'identify') {
				reply = { result: await identify(message) };
			} else if (message.op === 'update') {
				reply = { result: await update(message) };
			} else if (message.op === 'version') {
				reply = { result: await morsels.newer(message.morsel, Number(message.version) || 0, { wait: message.wait === true, signal: cancel.signal }) };
			} else if (message.op === 'fetch') {
				reply = { result: await morselFetch(message, cancel.signal) };
			} else {
				throw new Error(`Unknown request: ${message.op}`);
			}
		} catch (error) {
			reply = { error: error.message };
		}
		if (!socket.destroyed) {
			socket.end(JSON.stringify(reply) + '\n');
		}
	});
});
await new Promise((resolve, reject) => {
	broker.once('error', reject);
	broker.listen(pipe, resolve);
});

// The canvas page is served on a random local port behind a random path, so only the
// canvas that receives its URL can read the trace or answer approval requests.
let page;
const openInstances = new Set();
const MAX_ANSWER_BYTES = 16 * 1024;

async function readJson(request) {
	let text = '';
	for await (const chunk of request.setEncoding('utf8')) {
		text += chunk;
		if (text.length > MAX_ANSWER_BYTES) {
			throw new AnswerError(413, 'The answer is too large.');
		}
	}
	try {
		return JSON.parse(text || '{}');
	} catch {
		throw new AnswerError(400, 'The answer isn\'t valid JSON.');
	}
}

function startPage() {
	page ??= new Promise((resolve, reject) => {
		const token = randomUUID();
		const server = http.createServer(async (request, response) => {
			const route = request.url?.startsWith(`/${token}/`) ? request.url.slice(token.length + 2).split('?')[0] : undefined;
			const parts = route?.split('/') ?? [];
			try {
				if (route === '') {
					response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
					response.end(await readFile(path.join(here, 'canvas.html')));
				} else if (route === 'state.json') {
					lastPoll = Date.now();
					response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
					response.end(JSON.stringify(await requests.state()));
				} else if (request.method === 'POST' && parts.length === 2 && parts[0] === 'approvals') {
					await requests.answer(parts[1], await readJson(request));
					response.writeHead(204).end();
				} else if (request.method === 'POST' && parts.length === 3 && parts[0] === 'grants' && parts[2] === 'revoke') {
					await requests.revoke(parts[1]);
					response.writeHead(204).end();
				} else {
					response.writeHead(404).end();
				}
			} catch (error) {
				response.writeHead(error instanceof AnswerError ? error.status : 500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(error.message);
			}
		});
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/${token}/` }));
	});
	return page;
}

const canvas = createCanvas({
	id: 'morsel',
	displayName: 'Morsel',
	description: 'Shows the Morsels in this chat and the web requests they made, asks the user to approve requests, lists remembered approvals, and has help on how Morsels work.',
	inputSchema: {
		type: 'object',
		properties: { page: { type: 'string', enum: ['trace', 'remembered', 'help'], description: 'Page to show. Defaults to trace.' } },
		additionalProperties: false,
	},
	actions: [{
		name: 'trace',
		description: 'Returns the recent trace for this chat: Morsels shown and updated and the web requests they made, with who each request says it is from and what decided it, newest last.',
		handler: () => ({ entries: requests.log.slice(-50) }),
	}],
	open: async ctx => {
		const { url } = await startPage();
		openInstances.add(ctx.instanceId);
		const tab = ctx.input?.page;
		return { url: tab === 'help' || tab === 'remembered' ? `${url}#${tab}` : url, title: 'Morsel' };
	},
	onClose: async ctx => {
		openInstances.delete(ctx.instanceId);
		if (openInstances.size === 0 && page) {
			const { server } = await page;
			page = undefined;
			server.close();
		}
	},
});

const joined = joinSession({
	canvases: [canvas],
	mcp: {
		servers: {
			[SERVER_NAME]: {
				type: 'stdio',
				// The extension runs on the editor's own runtime (Electron as Node), which also
				// runs the bundled server, so users don't need Node installed.
				command: process.execPath,
				args: [path.join(here, 'server.mjs')],
				env: { ELECTRON_RUN_AS_NODE: '1', MORSEL_PIPE: pipe },
				tools: ['*'],
			},
		},
	},
});

const session = await joined;
requests.chat = session.sessionId;

// The trace records each Morsel the model shows or updates: the status while the tool runs,
// then the action it did. Each Morsel has its own show tool, named after its ID.
const SHOW_PREFIX = 'show_morsel_';
const TRACED_TOOLS = { update_morsel: ['updating', 'updated'] };
const tracing = new Map();
session.on('tool.execution_start', ({ data }) => {
	const name = String(data.mcpToolName ?? '');
	const statuses = name.startsWith(SHOW_PREFIX) ? ['showing', 'shown'] : TRACED_TOOLS[name];
	if (!statuses || (data.mcpConfigServerName ?? data.mcpServerName) !== SERVER_NAME) {
		return;
	}
	const { title } = data.arguments ?? {};
	const morsel = name.startsWith(SHOW_PREFIX) ? name.slice(SHOW_PREFIX.length) : data.arguments?.morsel;
	const entry = requests.record({
		kind: 'morsel',
		action: statuses[1],
		title: typeof title === 'string' ? title : titles.get(morsel) ?? '(untitled)',
		status: statuses[0],
	});
	if (typeof title !== 'string' && typeof morsel === 'string' && !titles.has(morsel)) {
		morsels.get(morsel).then(stored => stored && (entry.title = stored.title), () => {});
	}
	tracing.set(data.toolCallId, entry);
});
session.on('tool.execution_complete', ({ data }) => {
	const entry = tracing.get(data.toolCallId);
	if (!entry) {
		return;
	}
	tracing.delete(data.toolCallId);
	entry.status = data.success ? entry.action : 'failed';
	entry.detail = data.error?.message;
});

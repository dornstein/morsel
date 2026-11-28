// Morsel Copilot extension. The Copilot runtime starts one copy of this file for each chat.
// It adds the Morsel MCP server to the chat, gives each Morsel an ID, stores each Morsel's
// latest version and its own approvals, sends the web requests Morsels ask for when the request
// manager allows them, and keeps this chat's activity. It tells each Morsel page what to show
// (its requests waiting for an answer, its activity and its approvals) and takes the user's
// answers, and provides the Morsel canvas: the Morsels shown in this chat, approvals for any
// Morsel, and a help page.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, joinSession } from '@github/copilot-sdk/extension';
import { GrantStore } from './grants.mjs';
import { MorselHistory } from './history.mjs';
import { MorselStore, isMorselId, newMorselId, otherChat, shownInChat } from './morsels.mjs';
import { RequestManager, moveMorselGrants } from './requests.mjs';
import { classifyWeb, sendWeb } from './web.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_NAME = 'morsel';
// Shared by every chat: the remembered approvals, each Morsel's latest version, the Morsels
// list, and the key earlier Morsel IDs were made with.
const DATA_FOLDER = path.join(os.homedir(), '.copilot', 'morsel');
const FETCH_TIMEOUT_MS = 60_000;
const APPROVAL_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const grants = new GrantStore(DATA_FOLDER);
const morsels = new MorselStore(path.join(DATA_FOLDER, 'morsels'));
const morselList = new MorselHistory(path.join(DATA_FOLDER, 'history.json'), morsels);

// The chat's ID is set once the extension has joined the chat.
const requests = new RequestManager({ grants, morsels, approvalTimeoutMs: APPROVAL_TIMEOUT_MS });

// Approvals for one Morsel used to be kept in the shared grants file. If moving them fails,
// they no longer apply and the Morsel asks again.
await moveMorselGrants(grants, morsels).catch(error => console.error('[morsel] Couldn\'t move approvals for single Morsels:', error.message));

// Morsels shown with the earlier show_morsel tool could be given as HTML. Their IDs are an HMAC
// of the HTML with a key kept in DATA_FOLDER, which the chat's history needs to work them out.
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
const idOf = (secret, html) => createHmac('sha256', secret).update(String(html)).digest('base64url').slice(0, 22);

// The title each Morsel ID was shown with in this chat.
const titles = new Map();
// Morsels whose show tool is running in this chat: until it ends, they aren't in the chat's
// history yet, but can't be shown a second time.
const showing = new Set();
// The Morsel each clone made in this chat came from.
const cloneSources = new Map();

const brief = ({ id, title, version }) => ({ id, title, version });

async function stored(id, missing) {
	const info = await morsels.info(id);
	if (!info) {
		throw new Error(missing ?? `There's no stored Morsel with ID ${id}.`);
	}
	titles.set(info.id, info.title);
	return info;
}

// A new Morsel gets a new ID and its first stored version, and belongs to this chat.
async function create({ title, html }) {
	const session = await joined;
	// A Morsel's page loads it from the store, so a Morsel that can't be stored can't be shown.
	const created = await morsels.create(newMorselId(), { title: String(title), html: String(html), owner: session.sessionId });
	titles.set(created.id, created.title);
	return brief(created);
}

// One of this chat's Morsels, to add back its show tool after the chat is reopened.
async function restore({ morsel }) {
	const session = await joined;
	const info = await stored(morsel, `There's no stored Morsel with ID ${morsel}. Morsels shown before they could be updated can't be shown again by ID; show a new one instead.`);
	if (info.owner !== undefined && info.owner !== session.sessionId) {
		throw otherChat(info, 'added back');
	}
	return brief(info);
}

// A Morsel appears once in its chat, and changes reach it there, so its show tool shows it only
// if it isn't in the chat yet. Only the chat that owns it can show it; one without an owner
// becomes this chat's. The first line of each refusal is for the user too.
async function show({ morsel }) {
	const session = await joined;
	const info = await stored(morsel, `Not shown: there's no stored Morsel with ID ${morsel}.`);
	if (info.owner !== undefined && info.owner !== session.sessionId) {
		throw otherChat(info, 'shown');
	}
	if (showing.has(info.id) || (await chatMorsels()).some(({ id }) => id === info.id)) {
		throw new Error(`Not shown again: the "${info.title}" Morsel is already in this chat.\nA Morsel appears only once in its chat, and the user may have pinned it in a side view. To change it, call update_morsel with its ID (${info.id}); the user sees the change where the Morsel is, so don't show it again. Clone it with create_morsel only if the user asks for a separate copy.`);
	}
	showing.add(info.id);
	try {
		if (info.owner === undefined) {
			await morsels.claim(info.id, session.sessionId);
		}
	} catch (error) {
		showing.delete(info.id);
		throw error;
	}
	return brief(info);
}

async function update({ morsel, title, html, edits }) {
	const session = await joined;
	const changed = await morsels.update(morsel, { title, html, edits, chat: session.sessionId });
	titles.set(changed.id, changed.title);
	return brief(changed);
}

// A new Morsel in this chat with the latest version of any Morsel. If this chat has a Morsel
// with its title, the clone's title says it's a clone.
async function clone({ morsel }) {
	const session = await joined;
	const source = await stored(morsel);
	const taken = new Set(await Promise.all((await chatMorsels()).map(({ id }) => morsels.info(id).then(info => info?.title, () => undefined))));
	let title = source.title;
	for (let count = 1; taken.has(title); count++) {
		title = `${source.title} (clone${count > 1 ? ` ${count}` : ''})`;
	}
	const created = await morsels.clone(source.id, newMorselId(), { chat: session.sessionId, title });
	titles.set(created.id, created.title);
	cloneSources.set(created.id, source.id);
	return { ...brief(created), from: brief(source) };
}

// One of this chat's Morsels with its HTML, so the model can change it.
async function read({ morsel }) {
	const session = await joined;
	const info = await stored(morsel);
	if (info.owner !== undefined && info.owner !== session.sessionId) {
		throw otherChat(info, 'read');
	}
	const { html, version, title } = await morsels.get(info.id);
	return { id: info.id, title, version, html };
}

// For the model: this chat's Morsels, and the Morsels list shared by all chats.
async function listMorsels() {
	const session = await joined;
	const [entries, inChat] = await Promise.all([morselList.list(), chatMorsels()]);
	const chatIds = new Set(inChat.map(({ id }) => id));
	const describe = async id => {
		const info = await morsels.info(id).catch(() => undefined);
		// A Morsel stored before Morsels had owners is this chat's if it's in this chat.
		const owned = info?.owner === session.sessionId || (info?.owner === undefined && chatIds.has(id));
		return info && { ...brief(info), inThisChat: chatIds.has(id), ownedByThisChat: owned };
	};
	const listed = await Promise.all(entries.map(async entry => {
		const info = await describe(entry.morsel);
		return info && { ...info, lastUsed: entry.used, kept: entry.kept === true };
	}));
	return {
		thisChat: (await Promise.all(inChat.map(({ id }) => describe(id)))).filter(Boolean),
		kept: listed.filter(each => each?.kept),
		recent: listed.filter(each => each && !each.kept),
	};
}

// Who a request is from: the Morsel whose page sent it. The page adds the ID it was built
// with, which the Morsel's own code, running in a frame of its own, can't change. Only a stored
// Morsel can have approvals of its own.
async function sender(chat, from) {
	const morsel = typeof from?.morsel === 'string' && from.morsel ? from.morsel : undefined;
	const claimed = typeof from?.title === 'string' && from.title ? from.title : undefined;
	const stored = morsel !== undefined && Boolean(await morsels.get(morsel).catch(() => undefined));
	return { chat, morsel, morselTitle: titles.get(morsel) ?? claimed, stored };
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
// caller is the ID of the Morsel frame that sent it, which shows any prompt it waits on. The
// request and its redirects share a chain ID, so the Morsel's activity can show them together.
async function morselFetch({ url, method, headers, body, from, caller }, signal) {
	const session = await joined;
	const claimed = await sender(session.sessionId, from);
	const frame = typeof caller === 'string' && caller ? caller : undefined;
	const chain = randomUUID();
	let request = { method: String(method || 'GET').toUpperCase(), url: String(url), headers: headers ?? {}, body };
	for (let redirects = 0; ; redirects++) {
		const current = request;
		const response = await requests.run(
			{ kind: 'web', action: current.method, target: current.url, from: claimed, caller: frame, chain },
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
			const operations = { info: ({ morsel }) => stored(morsel).then(brief), create, restore, show, update, clone, read, list: listMorsels };
			if (Object.hasOwn(operations, message.op)) {
				reply = { result: await operations[message.op](message) };
			} else if (message.op === 'version') {
				reply = { result: await morsels.newer(message.morsel, Number(message.version) || 0, { wait: message.wait === true, signal: cancel.signal }) };
			} else if (message.op === 'fetch') {
				reply = { result: await morselFetch(message, cancel.signal) };
			} else if (message.op === 'watch') {
				const page = { caller: String(message.caller), morsel: typeof message.morsel === 'string' && message.morsel ? message.morsel : undefined };
				const version = typeof message.version === 'string' ? message.version : undefined;
				reply = { result: await requests.watch(page, version, { wait: message.wait === true, signal: cancel.signal }) };
			} else if (message.op === 'answer') {
				await requests.answer(String(message.prompt), message);
				reply = { result: {} };
			} else if (message.op === 'revoke') {
				if (typeof message.morsel !== 'string' || !message.morsel) {
					throw new Error('Only a Morsel\'s own approvals can be revoked from the Morsel.');
				}
				await requests.revoke(String(message.approval), message.morsel);
				reply = { result: {} };
			} else if (message.op === 'activity') {
				const morsel = typeof message.morsel === 'string' && message.morsel ? message.morsel : undefined;
				reply = { result: { entries: requests.activity(morsel) } };
			} else if (message.op === 'thumbnail') {
				const image = Buffer.from(String(message.image), 'base64');
				reply = { result: { kept: await morsels.saveThumbnail(message.morsel, message.version, image) } };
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

// The Morsels shown in this chat, newest first: those in the chat's history when first asked,
// and those shown since. Rewinding the chat drops the turns it removes.
let chatHistory;
const shownSince = new Map();

async function chatMorsels() {
	const session = await joined;
	const loading = chatHistory ??= (async () => {
		const secret = await morselKey();
		return shownInChat(await session.getEvents(), { server: SERVER_NAME, idOf: html => idOf(secret, html) });
	})();
	let listed;
	try {
		listed = await loading;
	} catch (error) {
		if (chatHistory === loading) {
			chatHistory = undefined;
		}
		throw error;
	}
	const shown = new Map(listed.map(each => [each.id, each.shown]));
	for (const [id, time] of shownSince) {
		if (!(shown.get(id) >= time)) {
			shown.set(id, time);
		}
	}
	return [...shown].map(([id, time]) => ({ id, shown: time })).sort((a, b) => b.shown.localeCompare(a.shown));
}

// The canvas's Morsels list: a card for each entry, showing its Morsel's latest version with a
// picture if a page has sent one, whether it's in this chat, and how cloning it is going.
async function listCards() {
	const [entries, inChat] = await Promise.all([morselList.list(), chatMorsels().catch(() => [])]);
	const chatIds = new Set(inChat.map(({ id }) => id));
	const cards = await Promise.all(entries.map(async entry => {
		const [info, picture] = await Promise.all([morsels.info(entry.morsel), morsels.thumbnail(entry.morsel)].map(read => read.catch(() => undefined)));
		const cloning = clones.get(entry.family);
		return info && {
			family: entry.family,
			id: info.id,
			title: info.title,
			version: info.version,
			used: entry.used,
			kept: entry.kept === true,
			inChat: chatIds.has(info.id),
			thumbnail: picture ? `thumbnails/${info.id}?v=${Math.round(picture.modified)}` : null,
			clone: cloning ? { status: cloning.status, detail: cloning.detail } : null,
		};
	}));
	return cards.filter(Boolean);
}

// Clones asked for from the canvas, at most one per family at a time. The extension asks the
// chat's model to clone the Morsel. The clone has worked when its show tool succeeds, and hasn't
// if the chat goes idle after taking the request without showing one.
const CLONE_GIVE_UP_MS = 10 * 60_000;
const clones = new Map();

function settleClone(family, pending, status, detail) {
	if (clones.get(family) !== pending || pending.status !== 'cloning') {
		return;
	}
	Object.assign(pending, { status, detail });
	clearTimeout(pending.timer);
	pending.timer = setTimeout(() => {
		if (clones.get(family) === pending) {
			clones.delete(family);
		}
	}, status === 'cloned' ? 8_000 : 30_000);
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

async function requestClone(family) {
	const session = await joined;
	const entry = (await morselList.list()).find(each => each.family === family);
	const source = entry && await morsels.info(entry.morsel);
	if (!source) {
		throw httpError(404, 'That Morsel isn\'t in the Morsels list any more.');
	}
	if (clones.get(family)?.status === 'cloning') {
		throw httpError(409, 'It\'s already being cloned.');
	}
	clearTimeout(clones.get(family)?.timer);
	const pending = { status: 'cloning', source: source.id, turn: randomUUID(), taken: false };
	clones.set(family, pending);
	pending.timer = setTimeout(() => settleClone(family, pending, 'failed', 'Copilot didn\'t clone it within 10 minutes.'), CLONE_GIVE_UP_MS);
	try {
		// Only the ID, which the store checked, goes in the prompt. The title, which a Morsel's
		// author chose, is only displayed.
		await session.send({
			prompt: `The user asked, from the Morsels list on the Morsel canvas, for a clone of the Morsel with ID ${source.id} in this chat. Call create_morsel with clone set to "${source.id}", then call the show tool it adds. Reply with one short sentence.`,
			displayPrompt: `Clone "${source.title}" from the Morsels list`,
			mode: 'enqueue',
			clientTurnId: pending.turn,
		});
	} catch (error) {
		settleClone(family, pending, 'failed', `Couldn't ask Copilot to clone it: ${error.message}`);
		throw error;
	}
}

// The canvas page is served on a random local port behind a random path, so only the
// canvas that receives its URL can list Morsels or approvals from every chat, or change them.
// It starts when a canvas first opens and runs until the extension stops: the extension never
// opens a canvas itself, so it doesn't track which ones are open.
let page;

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
					const [state, cards] = await Promise.all([
						requests.state(),
						listCards().then(list => ({ morsels: list }), error => ({ morsels: [], morselsError: `Couldn't list the Morsels: ${error.message}` })),
					]);
					response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
					response.end(JSON.stringify({ ...state, ...cards }));
				} else if (parts.length === 2 && parts[0] === 'thumbnails' && (await morselList.list()).some(entry => entry.morsel === parts[1])) {
					const picture = await morsels.thumbnail(parts[1]);
					if (!picture) {
						response.writeHead(404).end();
						return;
					}
					const image = await readFile(picture.file);
					response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
					response.end(image);
				} else if (request.method === 'POST' && parts.length === 3 && parts[0] === 'grants' && parts[2] === 'revoke') {
					await requests.revoke(parts[1]);
					response.writeHead(204).end();
				} else if (request.method === 'POST' && parts.length === 3 && parts[0] === 'list' && isMorselId(parts[1])) {
					const [, family, action] = parts;
					if (action === 'clone') {
						await requestClone(family);
					} else if (action === 'keep' || action === 'unkeep') {
						await morselList.keep(family, action === 'keep');
					} else if (action === 'remove') {
						await morselList.remove(family);
					} else {
						throw httpError(404, `Unknown action: ${action}`);
					}
					response.writeHead(204).end();
				} else {
					response.writeHead(404).end();
				}
			} catch (error) {
				response.writeHead(error.status ?? 500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(error.message);
			}
		});
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/${token}/` }));
	});
	return page;
}

const PAGES = ['morsels', 'approvals', 'help'];
const canvas = createCanvas({
	id: 'morsel',
	displayName: 'Morsel',
	description: 'Lists Morsels from every chat on this computer (kept ones and the most recently used) as cards with pictures (choosing one clones it into this chat), lists the remembered approvals that apply to any Morsel, with Revoke, and has help on how Morsels work. Each Morsel shows its own activity and approvals below it.',
	inputSchema: {
		type: 'object',
		properties: { page: { type: 'string', enum: PAGES, description: 'Page to show. Defaults to morsels.' } },
		additionalProperties: false,
	},
	open: async ctx => {
		const { url } = await startPage();
		const shown = PAGES.includes(ctx.input?.page) ? ctx.input.page : PAGES[0];
		return { url: shown === PAGES[0] ? url : `${url}#${shown}`, title: 'Morsel' };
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

// Each Morsel's activity records when the model shows or updates it: the status while the tool
// runs, then the action it did. Each Morsel has its own show tool, named after its ID.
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
		morsel: typeof morsel === 'string' ? morsel : undefined,
		action: statuses[1],
		title: typeof title === 'string' ? title : titles.get(morsel) ?? '(untitled)',
		status: statuses[0],
	});
	if (typeof title !== 'string' && typeof morsel === 'string' && !titles.has(morsel)) {
		morsels.get(morsel).then(stored => stored && requests.update(entry, { title: stored.title }), () => {});
	}
	tracing.set(data.toolCallId, entry);
});
session.on('tool.execution_complete', ({ data }) => {
	const entry = tracing.get(data.toolCallId);
	if (!entry) {
		return;
	}
	tracing.delete(data.toolCallId);
	requests.update(entry, { status: data.success ? entry.action : 'failed', detail: data.error?.message });
	if (entry.action === 'shown') {
		showing.delete(entry.morsel);
	}
	if (data.success && entry.morsel && entry.action === 'shown') {
		shownSince.set(entry.morsel, new Date().toISOString());
		for (const [family, pending] of clones) {
			if (pending.source === cloneSources.get(entry.morsel)) {
				settleClone(family, pending, 'cloned');
			}
		}
	}
	if (data.success && entry.morsel) {
		morsels.info(entry.morsel).then(info => {
			if (info) {
				requests.update(entry, { version: info.version });
				return morselList.record(info);
			}
		}).catch(() => {});
	}
});
session.on('user.message', ({ data }) => {
	for (const pending of clones.values()) {
		if (data.clientTurnId !== undefined && pending.turn === data.clientTurnId) {
			pending.taken = true;
		}
	}
});
session.on('session.idle', () => {
	for (const [family, pending] of clones) {
		if (pending.taken) {
			settleClone(family, pending, 'failed', 'Copilot finished without showing a clone. See the chat for why.');
		}
	}
});
session.on('session.snapshot_rewind', () => {
	chatHistory = undefined;
	shownSince.clear();
	showing.clear();
});

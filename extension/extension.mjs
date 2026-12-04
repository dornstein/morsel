// Morsel Copilot extension. The Copilot runtime starts one copy of this file for each chat.
// It serves the Morsel MCP server (src/server.js) to the chat over HTTP on this computer, gives
// each Morsel an ID, stores each Morsel's
// latest version and its own approvals, sends the web requests and reads the files Morsels ask
// for when the request manager allows them, and keeps this chat's activity. It tells each Morsel
// page what to show (its requests waiting for an answer, its activity and its approvals) and
// takes the user's answers, and provides the Morsel canvas: the Morsels used in this chat's
// workspace, approvals for any Morsel, and a help page.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, joinSession } from '@github/copilot-sdk/extension';
import { classifyFile, formatBytes, listChecked, readChecked, resolvePath } from './disk.mjs';
import { GrantStore } from './grants.mjs';
import { MorselHistory } from './history.mjs';
import { LibraryFiles, checkLibraries } from './libraries.mjs';
import { MorselStore, isMorselId, newMorselId, otherChat, shownInChat } from './morsels.mjs';
import { RequestManager } from './requests.mjs';
import { WatchManager } from './watches.mjs';
import { classifyWeb, sendWeb } from './web.mjs';
import { NO_WORKSPACE, projectOf, workspaceOf } from './workspaces.mjs';
import { startMorselServer } from '../src/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Set by the build (scripts/build.mjs): the version, the commit it was built from, whether the
// working tree had other changes, and whether the release script built it.
const BUILD = JSON.parse(MORSEL_BUILD);
const SERVER_NAME = 'morsel';
// Shared by every chat: the remembered approvals, each Morsel's latest version, and the Morsels
// list of every workspace. Tests set MORSEL_DATA_FOLDER to keep their own.
const DATA_FOLDER = process.env.MORSEL_DATA_FOLDER || path.join(os.homedir(), '.copilot', 'morsel');
const FETCH_TIMEOUT_MS = 60_000;
const READ_TIMEOUT_MS = 60_000;
const APPROVAL_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const grants = new GrantStore(DATA_FOLDER);
const morsels = new MorselStore(path.join(DATA_FOLDER, 'morsels'));
const morselList = new MorselHistory(path.join(DATA_FOLDER, 'history.json'));
// The libraries Morsels can use, which the build puts beside this file.
const libraries = new LibraryFiles(path.join(here, 'libraries'));

// The workspace this chat is in (workspaces.mjs), worked out from the folder the chat works in
// and again whenever the chat moves to another folder, with that folder and its project folder,
// where Morsels' file reads start.
let workspaceCache;
function currentWorkspace() {
	workspaceCache ??= (async () => {
		const session = await joined;
		const folder = (await session.rpc.workspaces.getWorkspace().catch(() => undefined))?.workspace?.cwd ?? process.cwd();
		const [workspace, project] = await Promise.all([workspaceOf(folder), projectOf(folder)]);
		return { ...workspace, folder, project };
	})();
	const found = workspaceCache;
	found.catch(() => {
		if (workspaceCache === found) {
			workspaceCache = undefined;
		}
	});
	return found;
}
const workspaceKey = async () => (await currentWorkspace()).key;

// The chat's ID is set once the extension has joined the chat.
const requests = new RequestManager({ grants, morsels, workspace: workspaceKey, approvalTimeoutMs: APPROVAL_TIMEOUT_MS, watches: () => watches.list() });
// The Morsels' file watches. The Morsel's trace shows a watch that ends without the Morsel
// stopping it, and its page shows the watches it has.
const watches = new WatchManager({
	onEnd: (watch, reason) => requests.record({ kind: 'file', morsel: watch.morsel, caller: watch.caller, what: `Watch ${watch.path}`, status: 'ended', detail: reason }),
	onChange: () => requests.changed(),
});
// Why a watch the user stopped, from its Morsel's bar or the Morsel canvas, ended. The Morsel can
// watch again.
const STOPPED_BY_USER = 'You stopped it.';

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

// A new Morsel gets a new ID and its first stored version, and belongs to this chat and lists in
// its workspace.
async function create({ title, html }) {
	const session = await joined;
	checkLibraries(html);
	// A Morsel's page loads it from the store, so a Morsel that can't be stored can't be shown.
	const created = await morsels.create(newMorselId(), { title: String(title), html: String(html), owner: session.sessionId, workspace: await workspaceKey() });
	titles.set(created.id, created.title);
	return brief(created);
}

// One of this chat's Morsels, to add back its show tool after the chat is reopened.
async function restore({ morsel }) {
	const session = await joined;
	const info = await stored(morsel);
	if (info.owner !== session.sessionId) {
		throw otherChat(info, 'added back');
	}
	return brief(info);
}

// A Morsel appears once in its chat, and changes reach it there, so its show tool shows it only
// if it isn't in the chat yet. Only the chat that owns it can show it. The first line of each
// refusal is for the user too.
async function show({ morsel }) {
	const session = await joined;
	const info = await stored(morsel, `Not shown: there's no stored Morsel with ID ${morsel}.`);
	if (info.owner !== session.sessionId) {
		throw otherChat(info, 'shown');
	}
	if (showing.has(info.id) || (await chatMorsels()).some(({ id }) => id === info.id)) {
		throw new Error(`Not shown again: the "${info.title}" Morsel is already in this chat.\nA Morsel appears only once in its chat, and the user may have pinned it in a side view. To change it, call update_morsel with its ID (${info.id}); the user sees the change where the Morsel is, so don't show it again. Clone it with create_morsel only if the user asks for a separate copy.`);
	}
	showing.add(info.id);
	return brief(info);
}

async function update({ morsel, title, html, edits }) {
	const session = await joined;
	const changed = await morsels.update(morsel, { title, html, edits, chat: session.sessionId, check: checkLibraries });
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
	const created = await morsels.clone(source.id, newMorselId(), { chat: session.sessionId, workspace: await workspaceKey(), title });
	titles.set(created.id, created.title);
	cloneSources.set(created.id, source.id);
	return { ...brief(created), from: brief(source) };
}

// One of this chat's Morsels with its HTML, so the model can change it.
async function read({ morsel }) {
	const session = await joined;
	const info = await stored(morsel);
	if (info.owner !== session.sessionId) {
		throw otherChat(info, 'read');
	}
	const { html, version, title } = await morsels.get(info.id);
	return { id: info.id, title, version, html };
}

// For the model: this chat's Morsels, and the Morsels list of this chat's workspace.
async function listMorsels() {
	const session = await joined;
	const workspace = await currentWorkspace();
	const [entries, inChat] = await Promise.all([morselList.list(workspace.key), chatMorsels()]);
	const chatIds = new Set(inChat.map(({ id }) => id));
	const describe = async id => {
		const info = await morsels.info(id).catch(() => undefined);
		return info && { ...brief(info), inThisChat: chatIds.has(id), ownedByThisChat: info.owner === session.sessionId };
	};
	const listed = await Promise.all(entries.map(async entry => {
		const info = await describe(entry.morsel);
		return info && { ...info, lastUsed: entry.used, kept: entry.kept === true };
	}));
	return {
		workspace: workspace.label,
		thisChat: (await Promise.all(inChat.map(({ id }) => describe(id)))).filter(Boolean),
		kept: listed.filter(each => each?.kept),
		recent: listed.filter(each => each && !each.kept),
	};
}

// Who a request is from: the Morsel whose page sent it, in this chat and its workspace. The page
// adds the ID it was built with, which the Morsel's own code, running in a frame of its own,
// can't change. Only a stored Morsel can have approvals of its own.
async function sender(chat, from) {
	const morsel = typeof from?.morsel === 'string' && from.morsel ? from.morsel : undefined;
	const claimed = typeof from?.title === 'string' && from.title ? from.title : undefined;
	const stored = morsel !== undefined && Boolean(await morsels.get(morsel).catch(() => undefined));
	return { chat, workspace: await workspaceKey(), morsel, morselTitle: titles.get(morsel) ?? claimed, stored };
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

// Reads a file, lists a folder or starts watching a file or folder for a Morsel through the
// request manager. A relative path is in the chat's folder. caller is the ID of the Morsel frame
// that asked, which shows any prompt and gets a watch's changes.
async function morselFiles({ action, path: given, from, caller }, signal) {
	if (action !== 'read' && action !== 'list' && action !== 'watch') {
		throw new Error(`morsel.files can't ${action}.`);
	}
	const frame = typeof caller === 'string' && caller ? caller : undefined;
	if (action === 'watch' && frame === undefined) {
		throw new Error('morsel.files.watch needs the Morsel frame that watches.');
	}
	const session = await joined;
	const [claimed, { folder, project }] = await Promise.all([sender(session.sessionId, from), currentWorkspace()]);
	const target = typeof given === 'string' ? resolvePath(given, { folder }) : '';
	const request = {
		kind: 'file',
		action: { read: 'Read', list: 'List', watch: 'Watch' }[action],
		target,
		about: `the request to ${action} ${target}`,
		from: claimed,
		caller: frame,
		chain: randomUUID(),
	};
	let classification;
	return requests.run(
		request,
		{
			classify: async () => {
				classification = await classifyFile({ action, path: given, folder, project });
				// Not asking the user about a watch the Morsel can't have.
				if (action === 'watch' && classification.checked) {
					watches.room(frame);
				}
				return classification;
			},
			execute: async (checked, cancel, { remembered }) => {
				if (action === 'watch') {
					// A watch allowed by a remembered approval ends when the approval is revoked.
					const data = remembered ? { request, classification } : undefined;
					return { result: await watches.add({ caller: frame, morsel: claimed.morsel, title: claimed.morselTitle, ...checked, data }), summary: 'watching' };
				}
				if (action === 'list') {
					const result = await listChecked(checked, cancel, READ_TIMEOUT_MS);
					return { result, summary: `${result.entries.length} ${result.entries.length === 1 ? 'entry' : 'entries'}` };
				}
				const { body, ...file } = await readChecked(checked, cancel, READ_TIMEOUT_MS);
				return { result: { ...file, body: body.toString('base64') }, summary: formatBytes(file.size) };
			},
		},
		signal,
	);
}

// Revokes an approval, for any Morsel or with `morsel` one of its own, and ends the watches it
// allowed that no other remembered approval covers.
async function revokeApproval(id, morsel) {
	await requests.revoke(id, morsel);
	for (const watch of watches.list()) {
		if (watch.data && !await requests.covered(watch.data.request, watch.data.classification)) {
			watches.end(watch.id, 'The approval that allowed it was revoked.');
		}
	}
}

// This chat's file watches, for the Morsel canvas, by path: each { id, title, path }.
function canvasWatches() {
	return watches.list()
		.map(({ id, morsel, title, path: watched }) => ({ id, title: titles.get(morsel) ?? title ?? '(untitled)', path: watched }))
		.sort((a, b) => a.path.localeCompare(b.path) || a.title.localeCompare(b.title));
}

// The code of each library a version of a Morsel asks for, which its page puts in before it runs
// that version. The Morsel's trace records each one, so its activity shows what it ran with.
async function sendLibraries(morsel, html) {
	const codes = await libraries.forPage(html);
	for (const [name, code] of Object.entries(codes)) {
		requests.record({
			kind: 'library',
			morsel,
			action: 'loaded',
			status: code === null ? 'missing' : 'loaded',
			what: name,
			summary: code === null ? undefined : await libraries.describe(name),
			detail: code === null ? 'This version of Morsel doesn\'t have this library, so the Morsel can\'t run.' : undefined,
		});
	}
	return codes;
}

// Answers the Morsel server's tools (src/server.js) for this chat. `signal` aborts when the tool
// call is cancelled.
async function answer(message, signal) {
	const operations = { info: ({ morsel }) => stored(morsel).then(brief), create, restore, show, update, clone, read, list: listMorsels };
	if (Object.hasOwn(operations, message.op)) {
		return operations[message.op](message);
	} else if (message.op === 'version') {
		const latest = await morsels.newer(message.morsel, Number(message.version) || 0, { wait: message.wait === true, signal });
		return typeof latest?.html === 'string' ? { ...latest, libraries: await sendLibraries(message.morsel, latest.html) } : latest;
	} else if (message.op === 'fetch') {
		return morselFetch(message, signal);
	} else if (message.op === 'files') {
		return morselFiles(message, signal);
	} else if (message.op === 'file-changes') {
		const caller = String(message.caller);
		if (message.stop !== undefined) {
			return { changes: [], watching: watches.stop(caller, message.stop === 'all' ? 'all' : [].concat(message.stop).map(String)) };
		}
		return watches.next(caller, { wait: message.wait === true, signal });
	} else if (message.op === 'stop-watch') {
		// From the Morsel's bar, so only its own watches; one that already ended is stopped.
		const morsel = typeof message.morsel === 'string' && message.morsel ? message.morsel : undefined;
		const watch = watches.list().find(each => each.id === String(message.watch));
		if (watch && (morsel !== undefined ? watch.morsel !== morsel : watch.morsel !== undefined || watch.caller !== String(message.caller))) {
			throw new Error('Only a Morsel\'s own watches can be stopped from the Morsel.');
		}
		if (watch) {
			watches.end(watch.id, STOPPED_BY_USER);
		}
		return {};
	} else if (message.op === 'watch') {
		const page = { caller: String(message.caller), morsel: typeof message.morsel === 'string' && message.morsel ? message.morsel : undefined };
		const version = typeof message.version === 'string' ? message.version : undefined;
		return requests.watch(page, version, { wait: message.wait === true, signal });
	} else if (message.op === 'answer') {
		await requests.answer(String(message.prompt), message);
		return {};
	} else if (message.op === 'revoke') {
		if (typeof message.morsel !== 'string' || !message.morsel) {
			throw new Error('Only a Morsel\'s own approvals can be revoked from the Morsel.');
		}
		await revokeApproval(String(message.approval), message.morsel);
		return {};
	} else if (message.op === 'activity') {
		const morsel = typeof message.morsel === 'string' && message.morsel ? message.morsel : undefined;
		return { entries: requests.activity(morsel) };
	} else if (message.op === 'thumbnail') {
		const image = Buffer.from(String(message.image), 'base64');
		return { kept: await morsels.saveThumbnail(message.morsel, message.version, image) };
	}
	throw new Error(`Unknown request: ${message.op}`);
}
// The Morsels shown in this chat, newest first: those in the chat's history when first asked,
// and those shown since. Rewinding the chat drops the turns it removes.
let chatHistory;
const shownSince = new Map();

async function chatMorsels() {
	const session = await joined;
	const loading = chatHistory ??= session.getEvents().then(events => shownInChat(events, { server: SERVER_NAME }));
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

// The canvas's Morsels list, this chat's workspace's: a card for each entry, showing its Morsel's
// latest version with a picture if a page has sent one, whether it's in this chat, and how
// cloning it is going.
async function listCards() {
	const [entries, inChat] = await Promise.all([workspaceKey().then(key => morselList.list(key)), chatMorsels().catch(() => [])]);
	const chatIds = new Set(inChat.map(({ id }) => id));
	const cards = await Promise.all(entries.map(async entry => {
		const [info, picture] = await Promise.all([morsels.info(entry.morsel), morsels.thumbnail(entry.morsel)].map(read => read.catch(() => undefined)));
		const cloning = clones.get(entry.morsel);
		return info && {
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

// Clones asked for from the canvas, at most one per listed Morsel at a time, by the ID of the
// Morsel to clone. The extension asks the chat's model to clone the Morsel. The clone has worked
// when its show tool succeeds, and hasn't if the chat goes idle after taking the request without
// showing one.
const CLONE_GIVE_UP_MS = 10 * 60_000;
const clones = new Map();

function settleClone(source, pending, status, detail) {
	if (!pending || clones.get(source) !== pending || pending.status !== 'cloning') {
		return;
	}
	Object.assign(pending, { status, detail });
	clearTimeout(pending.timer);
	pending.timer = setTimeout(() => {
		if (clones.get(source) === pending) {
			clones.delete(source);
		}
	}, status === 'cloned' ? 8_000 : 30_000);
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

async function requestClone(id) {
	const session = await joined;
	const listed = (await morselList.list(await workspaceKey())).some(entry => entry.morsel === id);
	const source = listed && await morsels.info(id);
	if (!source) {
		throw httpError(404, 'That Morsel isn\'t in the Morsels list any more.');
	}
	if (clones.get(id)?.status === 'cloning') {
		throw httpError(409, 'It\'s already being cloned.');
	}
	clearTimeout(clones.get(id)?.timer);
	const pending = { status: 'cloning', turn: randomUUID(), taken: false };
	clones.set(id, pending);
	pending.timer = setTimeout(() => settleClone(id, pending, 'failed', 'Copilot didn\'t clone it within 10 minutes.'), CLONE_GIVE_UP_MS);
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
		settleClone(id, pending, 'failed', `Couldn't ask Copilot to clone it: ${error.message}`);
		throw error;
	}
}

// The canvas page is served on a random local port behind a random path, so only the
// canvas that receives its URL can list the workspace's Morsels or approvals, or change them.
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
					const [workspace, state, cards] = await Promise.all([
						currentWorkspace(),
						requests.state(),
						listCards().then(list => ({ morsels: list }), error => ({ morsels: [], morselsError: `Couldn't list the Morsels: ${error.message}` })),
					]);
					response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
					response.end(JSON.stringify({ ...state, ...cards, watches: canvasWatches(), workspace: { label: workspace.label, none: workspace.key === NO_WORKSPACE }, build: { ...BUILD, folder: here } }));
				} else if (parts.length === 2 && parts[0] === 'thumbnails' && (await morselList.list(await workspaceKey())).some(entry => entry.morsel === parts[1])) {
					const picture = await morsels.thumbnail(parts[1]);
					if (!picture) {
						response.writeHead(404).end();
						return;
					}
					const image = await readFile(picture.file);
					response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
					response.end(image);
				} else if (request.method === 'POST' && parts.length === 3 && parts[0] === 'grants' && parts[2] === 'revoke') {
					await revokeApproval(parts[1]);
					response.writeHead(204).end();
				} else if (request.method === 'POST' && parts.length === 3 && parts[0] === 'watches' && parts[2] === 'stop') {
					watches.end(parts[1], STOPPED_BY_USER);
					response.writeHead(204).end();
				} else if (request.method === 'POST' && parts.length === 3 && parts[0] === 'list' && isMorselId(parts[1])) {
					const [, id, action] = parts;
					if (action === 'clone') {
						await requestClone(id);
					} else if (action === 'keep' || action === 'unkeep') {
						await morselList.keep(await workspaceKey(), id, action === 'keep');
					} else if (action === 'remove') {
						await morselList.remove(await workspaceKey(), id);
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

const PAGES = ['morsels', 'approvals', 'watching', 'help'];
const canvas = createCanvas({
	id: 'morsel',
	displayName: 'Morsel',
	description: 'Lists the Morsels used in this chat\'s workspace (kept ones and the most recently used) as cards with pictures and clone buttons, lists the remembered approvals for any Morsel that can apply in this workspace, with Revoke, lists the files and folders this chat\'s Morsels are watching, with Stop, and has help on how Morsels work. Each Morsel shows its own activity, approvals and watches below it.',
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

// The Morsel MCP server runs in this extension, on a free port on this computer. The chat's
// runtime connects to it over HTTP with a secret token.
const mcp = await startMorselServer({ ask: answer, onerror: error => console.error('[morsel]', error) });

const joined = joinSession({ canvases: [canvas] });

const session = await joined;
requests.chat = session.sessionId;

// The extension adds its server to the chat after it has joined, and keeps it there: the GitHub
// Copilot app leaves a server added while the chat's servers are still starting unstarted, and later
// replaces the chat's servers with its own list. So the extension checks its server when it joins,
// whenever the chat loads its servers (before each turn), and whenever its server changes. It adds
// the server if the chat doesn't have it, and restarts it if it hasn't started or has failed. It
// tries a few times at most without seeing the server connected, so it can't loop, and a check
// that gets no answer doesn't hold up the next.
const serverConfig = { type: 'http', url: mcp.url, headers: mcp.headers, tools: ['*'] };
const MAX_TRIES = 5;
const CHECK_MS = 30_000;
let tries = 0;
let keeping = Promise.resolve();
async function checkServer(reason) {
	const { servers = [] } = await session.rpc.mcp.listConfigured();
	const entry = servers.find(server => server.name === SERVER_NAME);
	const status = entry?.live?.status;
	if (status === 'connected') {
		tries = 0;
		return;
	}
	if ((entry && status !== 'not_configured' && status !== 'failed') || tries >= MAX_TRIES) {
		return;
	}
	tries++;
	if (entry) {
		await session.rpc.mcp.restartServer({ serverName: SERVER_NAME, config: serverConfig });
	} else {
		await session.rpc.mcp.startServer({ serverName: SERVER_NAME, config: serverConfig });
	}
	console.error(`[morsel] ${entry ? 'Replaced' : 'Added'} the Morsel server (${reason}; it was ${status ?? 'missing'}).`);
}
function keepServer(reason) {
	keeping = keeping.then(() => {
		let timer;
		const timeout = new Promise((resolve, reject) => {
			timer = setTimeout(() => reject(new Error(`no answer in ${CHECK_MS / 1000} seconds`)), CHECK_MS);
		});
		return Promise.race([checkServer(reason), timeout]).finally(() => clearTimeout(timer));
	}).catch(error => console.error(`[morsel] Couldn't keep the Morsel server in the chat (${reason}):`, error));
}
keepServer('joined');
session.on('session.mcp_servers_loaded', () => keepServer('servers loaded'));
for (const event of ['session.mcp_server_removed', 'session.mcp_server_status_changed']) {
	session.on(event, ({ data }) => {
		if (data.serverName === SERVER_NAME) {
			keepServer(event);
		}
	});
}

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
		const source = cloneSources.get(entry.morsel);
		if (source !== undefined) {
			settleClone(source, clones.get(source), 'cloned');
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
	for (const [source, pending] of clones) {
		if (pending.taken) {
			settleClone(source, pending, 'failed', 'Copilot finished without showing a clone. See the chat for why.');
		}
	}
});
session.on('session.snapshot_rewind', () => {
	chatHistory = undefined;
	shownSince.clear();
	showing.clear();
});
// A chat that moves to another folder can be in another workspace.
session.on('session.context_changed', () => {
	workspaceCache = undefined;
});

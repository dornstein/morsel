// File reads for Morsels. classifyFile gives each file read, folder listing or watch a verdict for
// the request manager. readChecked and listChecked use only what classifyFile checked: the path with
// its links resolved, and the identity of the file or folder there. A read checks the file it
// opened is that one, so a link can't be switched to another file between the check and the read.
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isWithin, keyOf, withoutLongPathPrefix } from './workspaces.mjs';

export const MAX_READ_BYTES = 25 * 1024 * 1024;
export const MAX_LIST_ENTRIES = 10_000;

// Places in the user's home folder that hold credentials, and the chat host's own data (chats,
// settings and Morsel's approvals). Reading in them is allowed only once at a time.
const SENSITIVE = ['.ssh', '.aws', '.azure', '.kube', '.gnupg', '.docker', '.git-credentials', '.npmrc', '.copilot'];
// Windows gives these names to devices in every folder, whatever their extension.
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$|clock\$)(\..*)?$/i;
// Where Linux and macOS show processes, the kernel and devices as files.
const SYSTEM_FOLDERS = ['/proc', '/sys', '/dev'];
const TYPES = new Map(Object.entries({
	'.txt': 'text/plain', '.log': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values',
	'.json': 'application/json', '.xml': 'application/xml', '.yaml': 'application/yaml', '.yml': 'application/yaml',
	'.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
	'.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
	'.pdf': 'application/pdf',
}));

const inside = (file, folder) => keyOf(file) === keyOf(folder) || isWithin(file, folder);
const identity = info => `${info.dev}:${info.ino}`;

export function formatBytes(count) {
	return count < 1024 ? `${count} bytes` : count < 1024 * 1024 ? `${(count / 1024).toFixed(1)} KB` : `${(count / 1024 / 1024).toFixed(1)} MB`;
}

// The absolute path a Morsel's path names. A relative path is in the chat's folder, and one that
// starts with ~ is in the user's home folder.
export function resolvePath(given, { folder, home = os.homedir() }) {
	const text = String(given);
	if (/^~(?=$|[\\/])/.test(text)) {
		return path.resolve(home, `.${text.slice(1)}`);
	}
	return path.resolve(withoutLongPathPrefix(String(folder)), withoutLongPathPrefix(text));
}

// Why a path can't be read whatever the user allows, if it can't. Reading a file on another
// computer makes Windows sign in to it, and devices and system files aren't files on disk.
function blocked(file, { asked }) {
	if (process.platform === 'win32') {
		if (asked && file.startsWith('\\\\')) {
			return file.startsWith('\\\\.\\') || file.startsWith('\\\\?\\') ? `${file} names a device` : `${file} is on another computer`;
		}
		if (file.slice(2).includes(':')) {
			return `${file} names part of a file (an alternate data stream)`;
		}
		if (file.split(/[\\/]/).some(part => DEVICE_NAME.test(part))) {
			return `${file} names a device`;
		}
	} else if (SYSTEM_FOLDERS.some(folder => inside(file, folder))) {
		return `${file} is a system file, not a file on disk`;
	}
	return undefined;
}

function missing(file, error) {
	return new Error(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? `Couldn't find ${file}.` : `Couldn't read ${file} (${error.code ?? error.message}).`);
}

function tooBig(file, size) {
	return new Error(`${file} is ${formatBytes(Number(size))}; morsel.files.read reads files up to ${formatBytes(MAX_READ_BYTES)}.`);
}

// request: { action: 'read' | 'list' | 'watch', path, folder, project, home }, where folder is the
// chat's folder and project is its project folder (workspaces.mjs). A watch is of a file, or of a
// folder and everything in it (watches.mjs).
export async function classifyFile({ action, path: given, folder, project, home = os.homedir() }) {
	if (typeof given !== 'string' || !given || given.includes('\0')) {
		throw new Error('morsel.files needs the path of a file or folder.');
	}
	const listing = action === 'list';
	const watching = action === 'watch';
	const verb = watching ? 'Watch' : listing ? 'List' : 'Read';
	const resolved = resolvePath(given, { folder, home });
	const display = { title: `${verb} ${resolved}`, notes: [], copy: { text: resolved, what: 'path' } };
	const block = reason => ({ verdict: 'block', reason, display, scopes: [] });

	const refused = blocked(resolved, { asked: true });
	if (refused) {
		return block(refused);
	}
	let real;
	let info;
	try {
		real = withoutLongPathPrefix(await realpath(resolved));
		info = await stat(real, { bigint: true });
	} catch (error) {
		throw missing(resolved, error);
	}
	Object.assign(display, { title: `${verb} ${real}`, copy: { text: real, what: 'path' } });
	if (given !== real) {
		display.notes.push(`Asked for ${given}`);
	}
	const refusedReal = blocked(real, { asked: false });
	if (refusedReal) {
		return block(refusedReal);
	}
	if (watching ? !info.isFile() && !info.isDirectory() : listing ? !info.isDirectory() : !info.isFile()) {
		if (info.isDirectory()) {
			throw new Error(`${real} is a folder: list it with morsel.files.list.`);
		}
		if (info.isFile()) {
			throw new Error(`${real} is a file, not a folder: read it with morsel.files.read.`);
		}
		return block(`${real} isn't a file or a folder`);
	}
	const tree = watching && info.isDirectory();
	if (action === 'read') {
		if (info.size > MAX_READ_BYTES) {
			throw tooBig(real, info.size);
		}
		display.details = formatBytes(Number(info.size));
	}
	if (tree) {
		display.details = 'The folder and its subfolders';
	}
	display.notes.push(watching
		? `While the Morsel runs, it's told when ${tree ? 'anything in it' : 'it'} changes, and can send that to any site it can reach.`
		: `The Morsel can send what it ${listing ? 'lists' : 'reads'} to any site it can reach.`);
	const checked = { path: real, identity: identity(info), ...watching && { kind: tree ? 'folder' : 'file' } };

	// The user's own project folder can be inside one of these, as a plain chat's is.
	const sensitive = SENSITIVE.map(name => path.join(home, name))
		.find(place => inside(real, place) && !(project && isWithin(project, place) && inside(real, project)));
	if (sensitive && watching) {
		return block(`${sensitive} can hold credentials or the chat host's own data, so Morsels can't watch it`);
	}
	if (sensitive) {
		return { verdict: 'ask', reason: `${sensitive} can hold credentials or the chat host's own data, so it can only be allowed once.`, display, scopes: [], checked };
	}

	// Watching a folder tells the Morsel about everything in it, so only an approval for the
	// folder and its subfolders covers it.
	const folderOf = listing || tree ? real : path.dirname(real);
	const scopes = [
		...tree ? [] : [listing
			? { key: `listing:${keyOf(real)}`, label: `Listing ${real}` }
			: { key: `file:${keyOf(real)}`, label: `Reading ${real}`, default: true }],
		{ key: `folder:${keyOf(folderOf)}`, label: `Reading and listing in ${folderOf} and its subfolders`, default: listing || tree },
		...project && inside(real, project) ? [{ key: 'project', label: "Reading and listing in the chat's project folder" }] : [],
	];
	// An approval for any folder the file or folder is in covers it.
	const covers = new Set(scopes.map(scope => scope.key));
	for (let dir = folderOf; ; dir = path.dirname(dir)) {
		covers.add(`folder:${keyOf(dir)}`);
		if (path.dirname(dir) === dir) {
			break;
		}
	}
	return { verdict: 'ask-sticky', display, scopes, covers: [...covers], checked };
}

// Rejects when `stop` aborts, for work that can't be stopped itself, such as a read from a file
// that downloads when it's opened.
function until(work, stop) {
	return Promise.race([work, new Promise((resolve, reject) => {
		if (stop.aborted) {
			reject(stop.reason);
		}
		stop.addEventListener('abort', () => reject(stop.reason), { once: true });
	})]);
}

async function withTimeout(file, signal, timeoutMs, work) {
	const timeout = AbortSignal.timeout(timeoutMs);
	const stop = AbortSignal.any([signal, timeout]);
	try {
		return await until(work(stop), stop);
	} catch (error) {
		if (timeout.aborted) {
			throw Object.assign(new Error(`${file} wasn't read within ${timeoutMs / 1000} seconds.`), {
				status: 'timed out',
				detail: `It wasn't read within ${timeoutMs / 1000} seconds.`,
			});
		}
		throw Object.assign(new Error(`Couldn't read ${file}: ${error.message}`), { detail: error.message });
	}
}

// Reads the file classifyFile checked. Resolves with { path, name, size, modified, type, body },
// where body is a Buffer.
export function readChecked({ path: file, identity: checkedIdentity }, signal, timeoutMs) {
	return withTimeout(file, signal, timeoutMs, async stop => {
		const handle = await open(file, 'r');
		try {
			const info = await handle.stat({ bigint: true });
			if (!info.isFile() || identity(info) !== checkedIdentity) {
				throw new Error('it changed after it was checked.');
			}
			if (info.size > MAX_READ_BYTES) {
				throw tooBig('it', info.size);
			}
			const body = await handle.readFile({ signal: stop });
			if (body.length > MAX_READ_BYTES) {
				throw tooBig('it', body.length);
			}
			return { path: file, name: path.basename(file), size: body.length, modified: Number(info.mtimeMs), type: TYPES.get(path.extname(file).toLowerCase()) ?? '', body };
		} finally {
			handle.close().catch(() => {});
		}
	});
}

// Lists the folder classifyFile checked. Resolves with { path, entries }, each entry
// { name, kind: 'file' | 'folder' | 'link' | 'other', size, modified }, without following links.
export function listChecked({ path: folder, identity: checkedIdentity }, signal, timeoutMs) {
	return withTimeout(folder, signal, timeoutMs, async () => {
		const entries = await readdir(folder, { withFileTypes: true });
		if (identity(await stat(folder, { bigint: true })) !== checkedIdentity) {
			throw new Error('it changed after it was checked.');
		}
		if (entries.length > MAX_LIST_ENTRIES) {
			throw new Error(`it has ${entries.length} entries; morsel.files.list lists folders of up to ${MAX_LIST_ENTRIES}.`);
		}
		const listed = await Promise.all(entries.map(async entry => {
			const kind = entry.isFile() ? 'file' : entry.isDirectory() ? 'folder' : entry.isSymbolicLink() ? 'link' : 'other';
			const info = kind === 'other' ? undefined : await lstat(path.join(folder, entry.name)).catch(() => undefined);
			return { name: entry.name, kind, ...kind === 'file' && info && { size: info.size }, ...info && { modified: info.mtimeMs } };
		}));
		return { path: folder, entries: listed.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0) };
	});
}

// The latest version of each Morsel, one JSON file per Morsel in a folder shared by every chat,
// so any copy of a Morsel (in the chat, after the chat reopens, or pinned in a side view) can
// load it and watch for newer versions. A Morsel keeps its ID across versions. Its file also
// holds the approvals remembered for just that Morsel, which apply to all its versions, and a
// PNG file next to it holds a picture of its latest version for the Morsel canvas.
//
// A Morsel belongs to the chat that created it (its owner), and only that chat can show or
// change it. Other chats clone it: a clone is a new Morsel with its own ID, in the same family
// as the Morsel it was cloned from. Morsels stored before owners were recorded have none until
// a chat next shows or changes them.
import { randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { replace, withLock } from './files.mjs';

const ID = /^[\w-]{22}$/;
export const isMorselId = id => typeof id === 'string' && ID.test(id);
export const newMorselId = () => randomBytes(16).toString('base64url');
const WATCH_MS = 50_000;
const SHOW_PREFIX = 'show_morsel_';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MAX_THUMBNAIL_BYTES = 1024 * 1024;

export class MorselStore {
	#queues = new Map();
	#waiters = new Map();
	#infos = new Map();

	constructor(folder) {
		this.folder = folder;
	}

	// IDs are case-sensitive but Windows file names aren't, so the file name is the ID in hex.
	#file(id, extension = '.json') {
		if (typeof id !== 'string' || !ID.test(id)) {
			throw new Error(`"${id}" isn't a Morsel ID.`);
		}
		return path.join(this.folder, `${Buffer.from(id).toString('hex')}${extension}`);
	}

	async get(id) {
		try {
			return JSON.parse(await readFile(this.#file(id), 'utf8'));
		} catch (error) {
			if (error.code === 'ENOENT') {
				return undefined;
			}
			throw error;
		}
	}

	// Stores a new Morsel's first version, owned by the chat `owner`. An ID that's taken is refused.
	create(id, { title, html, owner, family, clonedFrom, approvals }) {
		return this.#change(id, current => {
			if (current) {
				throw new Error(`There's already a Morsel with ID ${id}.`);
			}
			return {
				id,
				version: 1,
				title,
				html,
				owner,
				...family && family !== id && { family },
				...clonedFrom && { clonedFrom },
				...approvals?.length && { approvals },
				updated: new Date().toISOString(),
			};
		});
	}

	// Stores a new Morsel, `id`, owned by the chat `chat`, with the latest version of the
	// Morsel `from` and the approvals of its that can apply in that chat. A clone starts with
	// the original's picture until it takes its own.
	async clone(from, id, { chat, title }) {
		const source = await this.get(from);
		if (!source) {
			throw new Error(`There's no stored Morsel with ID ${from}.`);
		}
		const approvals = (source.approvals ?? [])
			.filter(approval => approval.chat === '*' || approval.chat === chat)
			.map(approval => ({ ...approval, id: randomUUID() }));
		const created = await this.create(id, {
			title: title ?? source.title,
			html: source.html,
			owner: chat,
			family: familyOf(source),
			clonedFrom: source.id,
			approvals,
		});
		await copyFile(this.#file(from, '.png'), this.#file(id, '.png')).catch(() => {});
		return created;
	}

	// Stores a new version made from the whole new HTML, or from edits applied in order to the
	// current HTML. Each edit's `find` must appear exactly once. With `chat`, only the chat that
	// owns the Morsel can change it, and a Morsel without an owner becomes that chat's.
	update(id, { title, html, edits, chat }) {
		return this.#change(id, current => {
			if (!current) {
				throw new Error(`There's no stored Morsel with ID ${id}. Morsels shown before they could be updated can't be changed; show a new one instead.`);
			}
			if (chat !== undefined && current.owner !== undefined && current.owner !== chat) {
				throw otherChat(current, 'changed');
			}
			if (html !== undefined && edits !== undefined) {
				throw new Error('Pass either html or edits, not both.');
			}
			if (html === undefined && edits === undefined && title === undefined) {
				throw new Error('Nothing to change: pass html, edits or title.');
			}
			return {
				...current,
				version: current.version + 1,
				title: title ?? current.title,
				html: edits ? applyEdits(current.html, edits) : html ?? current.html,
				owner: current.owner ?? chat,
				updated: new Date().toISOString(),
			};
		});
	}

	// Makes a Morsel without an owner the chat's. Refuses a Morsel another chat owns.
	claim(id, chat) {
		return this.#change(id, current => {
			if (!current) {
				throw new Error(`There's no stored Morsel with ID ${id}.`);
			}
			if (current.owner !== undefined && current.owner !== chat) {
				throw otherChat(current, 'shown');
			}
			return current.owner === chat ? current : { ...current, owner: chat };
		});
	}

	// A Morsel's title, version, owner and family, without its HTML. It's kept in memory until
	// the Morsel's file changes, for pages that ask again and again.
	async info(id) {
		const file = this.#file(id);
		const modified = await stat(file).then(info => `${info.mtimeMs}:${info.size}`, error => {
			if (error.code === 'ENOENT') {
				return undefined;
			}
			throw error;
		});
		if (modified === undefined) {
			this.#infos.delete(id);
			return undefined;
		}
		const known = this.#infos.get(id);
		if (known?.modified === modified) {
			return known.info;
		}
		const stored = await this.get(id);
		const info = stored && summary(stored);
		this.#infos.set(id, { modified, info });
		return info;
	}

	// The `count` stored Morsels changed most recently, newest first, without their HTML.
	async recent(count) {
		let names;
		try {
			names = await readdir(this.folder);
		} catch (error) {
			if (error.code === 'ENOENT') {
				return [];
			}
			throw error;
		}
		const ids = names
			.filter(name => /^[0-9a-f]+\.json$/.test(name))
			.map(name => Buffer.from(name.slice(0, -'.json'.length), 'hex').toString())
			.filter(isMorselId);
		const infos = await Promise.all(ids.map(id => this.info(id).catch(() => undefined)));
		return infos.filter(Boolean).sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, count);
	}

	async approvals(id) {
		return (await this.get(id))?.approvals ?? [];
	}

	// Remembers an approval for one stored Morsel. An approval with an ID it already has isn't
	// added again.
	async addApproval(id, approval) {
		const added = { id: randomUUID(), created: new Date().toISOString(), ...approval };
		await this.#change(id, current => {
			if (!current) {
				throw new Error("This Morsel isn't stored, so its requests can only be allowed once or for any Morsel.");
			}
			const approvals = current.approvals ?? [];
			return approvals.some(each => each.id === added.id) ? current : { ...current, approvals: [...approvals, added] };
		});
		return added;
	}

	// Removes one of a Morsel's approvals, and returns it.
	async removeApproval(id, approvalId) {
		let removed;
		await this.#change(id, current => {
			removed = current?.approvals?.find(each => each.id === approvalId);
			return removed ? { ...current, approvals: current.approvals.filter(each => each !== removed) } : current;
		});
		return removed;
	}

	// Keeps a PNG picture of a Morsel's latest version. A picture of an older version, from a
	// page still running it, is dropped, and so is one for a Morsel that isn't stored. Returns
	// whether it was kept.
	async saveThumbnail(id, version, png) {
		const file = this.#file(id, '.png');
		if (!Buffer.isBuffer(png) || png.length > MAX_THUMBNAIL_BYTES || !png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
			throw new Error(`A Morsel's picture must be a PNG image of up to ${MAX_THUMBNAIL_BYTES / 1024} KB.`);
		}
		// The Morsel's lock keeps an update from landing between the version check and the write.
		await mkdir(this.folder, { recursive: true });
		return withLock(`${file.slice(0, -'.png'.length)}.lock`, async () => {
			if ((await this.get(id))?.version !== version) {
				return false;
			}
			const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
			try {
				await writeFile(temp, png);
				await replace(temp, file);
			} finally {
				await rm(temp, { force: true });
			}
			return true;
		});
	}

	// The file with a picture of the Morsel, and when it was saved, if it has one.
	async thumbnail(id) {
		const file = this.#file(id, '.png');
		try {
			return { file, modified: (await stat(file)).mtimeMs };
		} catch (error) {
			if (error.code === 'ENOENT') {
				return undefined;
			}
			throw error;
		}
	}

	// The latest version, with its title and HTML if it's newer than `version`. With `wait`, holds
	// until there's a newer one, `waitMs` passes or `signal` aborts, so a Morsel can watch for
	// updates. A Morsel that isn't stored has version 0.
	async newer(id, version, { wait = false, waitMs = WATCH_MS, signal } = {}) {
		const result = stored => !stored ? { version: 0 }
			: stored.version > version ? { version: stored.version, title: stored.title, html: stored.html }
			: { version: stored.version };
		if (!wait) {
			return result(await this.get(id));
		}
		this.#file(id);
		let done;
		const woken = new Promise(resolve => {
			const waiters = this.#waiters.get(id) ?? new Set();
			this.#waiters.set(id, waiters);
			const timer = setTimeout(() => done(), waitMs);
			done = () => {
				clearTimeout(timer);
				signal?.removeEventListener('abort', done);
				waiters.delete(done);
				if (waiters.size === 0 && this.#waiters.get(id) === waiters) {
					this.#waiters.delete(id);
				}
				resolve();
			};
			waiters.add(done);
			signal?.addEventListener('abort', done, { once: true });
		});
		try {
			// The waiter is in place before this read, so an update that lands now isn't missed.
			const stored = await this.get(id);
			if ((stored?.version ?? 0) > version || signal?.aborted) {
				return result(stored);
			}
			await woken;
			return result(await this.get(id));
		} finally {
			done();
		}
	}

	// Changes to one Morsel run one at a time in this chat, and hold the Morsel's lock so they
	// run one at a time across chats too. Each re-reads the file, applies just its change and
	// replaces the file in one step. Waiters in other chats see a new version when their wait
	// ends; a change that keeps the version (an approval) doesn't wake waiters.
	async #change(id, apply) {
		const file = this.#file(id);
		const run = (this.#queues.get(id) ?? Promise.resolve()).then(async () => {
			await mkdir(this.folder, { recursive: true });
			return withLock(`${file.slice(0, -'.json'.length)}.lock`, async () => {
				const current = await this.get(id);
				const changed = apply(current);
				if (changed !== current) {
					const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
					try {
						await writeFile(temp, JSON.stringify(changed));
						await replace(temp, file);
					} finally {
						await rm(temp, { force: true });
					}
					if (changed?.version !== current?.version) {
						for (const wake of [...this.#waiters.get(id) ?? []]) {
							wake();
						}
					}
				}
				return changed;
			});
		});
		const queued = run.then(() => {}, () => {});
		this.#queues.set(id, queued);
		queued.then(() => {
			if (this.#queues.get(id) === queued) {
				this.#queues.delete(id);
			}
		});
		return run;
	}
}

// A Morsel's family is the Morsel that it, or the Morsel it was cloned from, started as.
export const familyOf = stored => stored.family ?? stored.id;

function summary({ id, title, version, updated, owner, clonedFrom, ...stored }) {
	return { id, title, version, updated, owner, family: familyOf({ id, ...stored }), clonedFrom };
}

// The first line is for the user too: a Morsel's page shows it when its show tool refuses.
export function otherChat({ id, title }, doing) {
	return new Error(`Not ${doing}: the "${title}" Morsel belongs to another chat.\nOnly the chat that created a Morsel can show or change it. To use the Morsel (ID ${id}) in this chat, clone it: call create_morsel with clone set to "${id}", then call the show tool it adds.`);
}

// The Morsels a chat's events show, each with when it was last shown, newest first. Each Morsel
// has a show tool named after its ID. The earlier show_morsel tool took the Morsel's ID, or its
// HTML, whose ID `idOf` works out. Only shows that finished without an error count.
export function shownInChat(events, { server, idOf }) {
	const succeeded = new Set(events
		.filter(event => event.type === 'tool.execution_complete' && event.data?.success === true)
		.map(event => event.data.toolCallId));
	const shown = new Map();
	for (const { type, data, timestamp } of events) {
		if (type !== 'tool.execution_start' || (data?.mcpConfigServerName ?? data?.mcpServerName) !== server || !succeeded.has(data.toolCallId)) {
			continue;
		}
		const name = String(data.mcpToolName ?? '');
		const args = data.arguments ?? {};
		const id = name.startsWith(SHOW_PREFIX) ? name.slice(SHOW_PREFIX.length)
			: name !== 'show_morsel' ? undefined
			: typeof args.morsel === 'string' ? args.morsel
			: typeof args.html === 'string' ? idOf(args.html)
			: undefined;
		const time = String(timestamp ?? '');
		if (ID.test(id ?? '') && !(shown.get(id) >= time)) {
			shown.set(id, time);
		}
	}
	return [...shown].map(([id, time]) => ({ id, shown: time })).sort((a, b) => b.shown.localeCompare(a.shown));
}

function applyEdits(html, edits) {
	if (!Array.isArray(edits) || edits.length === 0) {
		throw new Error('edits must list at least one change.');
	}
	edits.forEach(({ find, replace: text } = {}, index) => {
		const label = edits.length > 1 ? `Edit ${index + 1}: ` : '';
		if (typeof find !== 'string' || !find) {
			throw new Error(`${label}find must be some of the Morsel's current HTML.`);
		}
		const at = html.indexOf(find);
		if (at < 0) {
			throw new Error(`${label}the text to find isn't in the Morsel's current HTML.`);
		}
		if (html.indexOf(find, at + 1) >= 0) {
			throw new Error(`${label}the text to find appears more than once. Include more of the HTML around it so it matches once.`);
		}
		html = html.slice(0, at) + String(text ?? '') + html.slice(at + find.length);
	});
	return html;
}

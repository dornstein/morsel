// The latest version of each Morsel, one JSON file per Morsel in a folder shared by every chat,
// so any copy of a Morsel (in the chat, after the chat reopens, or pinned in a side view) can
// load it and watch for newer versions. A Morsel keeps its ID across versions.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { replace } from './grants.mjs';

const ID = /^[\w-]{22}$/;
const WATCH_MS = 50_000;

export class MorselStore {
	#queues = new Map();
	#waiters = new Map();

	constructor(folder) {
		this.folder = folder;
	}

	// IDs are case-sensitive but Windows file names aren't, so the file name is the ID in hex.
	#file(id) {
		if (typeof id !== 'string' || !ID.test(id)) {
			throw new Error(`"${id}" isn't a Morsel ID.`);
		}
		return path.join(this.folder, `${Buffer.from(id).toString('hex')}.json`);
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

	// Stores a new Morsel's first version. Showing the same HTML again keeps its later versions.
	add(id, { title, html }) {
		return this.#change(id, current => current ?? { id, version: 1, title, html, updated: new Date().toISOString() });
	}

	// Stores a new version made from the whole new HTML, or from edits applied in order to the
	// current HTML. Each edit's `find` must appear exactly once.
	update(id, { title, html, edits }) {
		return this.#change(id, current => {
			if (!current) {
				throw new Error(`There's no stored Morsel with ID ${id}. Morsels shown before they could be updated can't be changed; show a new one instead.`);
			}
			if (html !== undefined && edits !== undefined) {
				throw new Error('Pass either html or edits, not both.');
			}
			if (html === undefined && edits === undefined && title === undefined) {
				throw new Error('Nothing to change: pass html, edits or title.');
			}
			return {
				id,
				version: current.version + 1,
				title: title ?? current.title,
				html: edits ? applyEdits(current.html, edits) : html ?? current.html,
				updated: new Date().toISOString(),
			};
		});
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

	// Changes to one Morsel run one at a time in this chat, and replace its file in one step.
	// Waiters in other chats see the change when their wait ends.
	async #change(id, apply) {
		const file = this.#file(id);
		const run = (this.#queues.get(id) ?? Promise.resolve()).then(async () => {
			const current = await this.get(id);
			const next = apply(current);
			if (next !== current) {
				await mkdir(this.folder, { recursive: true });
				const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
				try {
					await writeFile(temp, JSON.stringify(next));
					await replace(temp, file);
				} finally {
					await rm(temp, { force: true });
				}
				for (const wake of [...this.#waiters.get(id) ?? []]) {
					wake();
				}
			}
			return next;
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

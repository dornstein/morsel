// Remembered approvals ("grants"), shared by every chat's copy of the extension through one
// JSON file. A change takes a lock, re-reads the file, applies just that change and replaces
// the file in one step, so two chats saving at once can't lose each other's changes and a
// reader never sees a half-written file.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const LOCK_WAIT_MS = 5_000;
// A lock older than this was left by a copy that stopped partway through a save.
const LOCK_STALE_MS = 10_000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export class GrantStore {
	constructor(folder) {
		this.folder = folder;
		this.file = path.join(folder, 'grants.json');
		this.lock = path.join(folder, 'grants.lock');
	}

	async list() {
		let text;
		try {
			text = await readFile(this.file, 'utf8');
		} catch (error) {
			if (error.code === 'ENOENT') {
				return [];
			}
			throw error;
		}
		const grants = JSON.parse(text).grants;
		if (!Array.isArray(grants)) {
			throw new Error(`${this.file} has no list of grants.`);
		}
		return grants;
	}

	async add(grant) {
		const added = { id: randomUUID(), created: new Date().toISOString(), ...grant };
		await this.#update(grants => [...grants, added]);
		return added;
	}

	async remove(id) {
		await this.#update(grants => grants.filter(grant => grant.id !== id));
	}

	async #update(change) {
		await mkdir(this.folder, { recursive: true });
		await this.#takeLock();
		const temp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
		try {
			const grants = change(await this.list());
			await writeFile(temp, JSON.stringify({ version: 1, grants }, null, '\t'));
			await replace(temp, this.file);
		} finally {
			await rm(temp, { force: true });
			await rm(this.lock, { recursive: true, force: true });
		}
	}

	// Creating a folder fails if it already exists, so only one copy can hold the lock.
	async #takeLock() {
		for (const end = Date.now() + LOCK_WAIT_MS; ;) {
			try {
				await mkdir(this.lock);
				return;
			} catch (error) {
				if (error.code !== 'EEXIST') {
					throw error;
				}
			}
			const age = await stat(this.lock).then(info => Date.now() - info.mtimeMs, () => 0);
			if (age > LOCK_STALE_MS) {
				await rm(this.lock, { recursive: true, force: true });
			} else if (Date.now() > end) {
				throw new Error(`Couldn't save remembered approvals: ${this.lock} stayed locked.`);
			} else {
				await delay(20 + Math.random() * 40);
			}
		}
	}
}

// Windows briefly refuses to replace a file that another process is reading.
export async function replace(from, to) {
	for (let attempt = 1; ; attempt++) {
		try {
			await rename(from, to);
			return;
		} catch (error) {
			if (attempt === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
				throw error;
			}
			await delay(25);
		}
	}
}

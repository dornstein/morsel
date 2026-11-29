// Remembered approvals for any Morsel ("grants"), shared by every chat's copy of the extension
// through one JSON file. Approvals for one Morsel are kept with that Morsel (morsels.mjs).
//
// An approval of either kind applies in one chat (it has both chat and workspace), in every chat
// in one workspace (it has workspace), or everywhere (it has neither).
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { replace, withLock } from './files.mjs';

// Whether an approval applies in the chat `chat`, in the workspace `workspace`.
export const appliesIn = (approval, { chat, workspace }) =>
	(approval.workspace === undefined || approval.workspace === workspace) && (approval.chat === undefined || approval.chat === chat);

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

	// Removes the grants that match, and returns them.
	async removeWhere(match) {
		let removed = [];
		await this.#update(grants => {
			removed = grants.filter(match);
			return removed.length ? grants.filter(grant => !match(grant)) : grants;
		});
		return removed;
	}

	async #update(change) {
		await mkdir(this.folder, { recursive: true });
		await withLock(this.lock, async () => {
			const current = await this.list();
			const grants = change(current);
			if (grants === current) {
				return;
			}
			const temp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
			try {
				await writeFile(temp, JSON.stringify({ version: 1, grants }, null, '\t'));
				await replace(temp, this.file);
			} finally {
				await rm(temp, { force: true });
			}
		});
	}
}

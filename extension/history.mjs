// The Morsels list on the Morsel canvas: each workspace's Morsels, shown or changed in its chats
// (workspaces.mjs), in one file shared by every chat. Each entry is one Morsel. The user keeps
// entries they want to stay; the others are each workspace's most recently used, up to
// RECENT_LIMIT. Entries are trimmed only when one is added, so one the user stops keeping
// doesn't vanish at once.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { replace, withLock } from './files.mjs';
import { isMorselId } from './morsels.mjs';

export const RECENT_LIMIT = 16;

export class MorselHistory {
	constructor(file) {
		this.file = file;
	}

	// The workspace's entries, most recently used first: { workspace, morsel, used, kept }.
	async list(workspace) {
		return ((await this.#read()) ?? []).filter(entry => entry.workspace === workspace);
	}

	// Moves a Morsel to the top of its workspace's list.
	record({ id: morsel, workspace }) {
		const used = new Date().toISOString();
		return this.#change(entries => {
			const known = entries.find(entry => entry.workspace === workspace && entry.morsel === morsel);
			return known
				? entries.map(entry => entry === known ? { ...entry, used } : entry)
				: trim([{ workspace, morsel, used, kept: false }, ...entries], workspace);
		});
	}

	keep(workspace, morsel, kept) {
		return this.#change(entries => entries.map(entry =>
			entry.workspace === workspace && entry.morsel === morsel ? { ...entry, kept: kept === true } : entry));
	}

	// Takes a Morsel off its workspace's list, without removing it.
	remove(workspace, morsel) {
		return this.#change(entries => entries.filter(entry => !(entry.workspace === workspace && entry.morsel === morsel)));
	}

	// The list, or undefined if there's no file yet. A file that can't be read starts over.
	async #read() {
		let text;
		try {
			text = await readFile(this.file, 'utf8');
		} catch (error) {
			if (error.code === 'ENOENT') {
				return undefined;
			}
			throw error;
		}
		try {
			const entries = JSON.parse(text)?.entries;
			return sorted((Array.isArray(entries) ? entries : [])
				.filter(entry => typeof entry?.workspace === 'string' && entry.workspace && isMorselId(entry.morsel) && typeof entry.used === 'string')
				.map(({ workspace, morsel, used, kept }) => ({ workspace, morsel, used, kept: kept === true })));
		} catch {
			return [];
		}
	}

	// Each change takes the file's lock, re-reads it and replaces it whole.
	async #change(apply) {
		await mkdir(path.dirname(this.file), { recursive: true });
		return withLock(`${this.file.replace(/\.json$/, '')}.lock`, async () => {
			const current = await this.#read();
			const changed = sorted(apply(current ?? []));
			if (current === undefined || JSON.stringify(changed) !== JSON.stringify(current)) {
				const temp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
				try {
					await writeFile(temp, JSON.stringify({ entries: changed }));
					await replace(temp, this.file);
				} finally {
					await rm(temp, { force: true });
				}
			}
			return changed;
		});
	}
}

function sorted(entries) {
	return [...entries].sort((a, b) => b.used.localeCompare(a.used));
}

// The workspace's kept entries and its most recently used RECENT_LIMIT others, and every other
// workspace's entries.
function trim(entries, workspace) {
	let recent = 0;
	return sorted(entries).filter(entry => entry.workspace !== workspace || entry.kept || recent++ < RECENT_LIMIT);
}

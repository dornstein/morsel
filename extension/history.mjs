// The Morsels list on the Morsel canvas: Morsels shown or changed in any chat on this computer,
// in one file shared by every chat. Each entry is a family, a Morsel and its clones, listed as
// the member last shown or changed. The user keeps entries they want to stay; the others are
// the most recently used, up to RECENT_LIMIT. Entries are trimmed only when one is added, so
// one the user stops keeping doesn't vanish at once.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { replace, withLock } from './files.mjs';
import { familyOf, isMorselId } from './morsels.mjs';

export const RECENT_LIMIT = 16;

export class MorselHistory {
	// morsels: the MorselStore, whose most recently changed Morsels start the list.
	constructor(file, morsels) {
		this.file = file;
		this.morsels = morsels;
	}

	// The entries, most recently used first: { family, morsel, used, kept }.
	async list() {
		return (await this.#read()) ?? this.#change(entries => entries);
	}

	// Moves a Morsel's family to the top of the list, listed as that Morsel.
	record(stored) {
		const family = familyOf(stored);
		const used = new Date().toISOString();
		return this.#change(entries => {
			const known = entries.find(entry => entry.family === family);
			return known
				? entries.map(entry => entry === known ? { ...entry, morsel: stored.id, used } : entry)
				: trim([{ family, morsel: stored.id, used, kept: false }, ...entries]);
		});
	}

	keep(family, kept) {
		return this.#change(entries => entries.map(entry => entry.family === family ? { ...entry, kept: kept === true } : entry));
	}

	// Takes a family off the list, without removing its Morsels.
	remove(family) {
		return this.#change(entries => entries.filter(entry => entry.family !== family));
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
			return sorted((Array.isArray(entries) ? entries : []).filter(entry =>
				isMorselId(entry?.family) && isMorselId(entry.morsel) && typeof entry.used === 'string'));
		} catch {
			return [];
		}
	}

	// Each change takes the file's lock, re-reads it and replaces it whole. The first change
	// starts the list with the Morsels changed most recently.
	async #change(apply) {
		await mkdir(path.dirname(this.file), { recursive: true });
		return withLock(`${this.file.replace(/\.json$/, '')}.lock`, async () => {
			const current = await this.#read();
			const start = current ?? sorted((await this.morsels.recent(RECENT_LIMIT)).map(info =>
				({ family: info.family, morsel: info.id, used: String(info.updated ?? ''), kept: false })))
				.filter((entry, index, all) => all.findIndex(other => other.family === entry.family) === index);
			const changed = sorted(apply(start));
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

// All kept entries, and the most recently used RECENT_LIMIT others.
function trim(entries) {
	let recent = 0;
	return sorted(entries).filter(entry => entry.kept || recent++ < RECENT_LIMIT);
}

// Saving shared files that every chat's copy of the extension reads and changes. A change
// takes a lock, re-reads the file, applies just that change and replaces the file in one step,
// so two chats saving at once can't lose each other's changes and a reader never sees a
// half-written file.
import { mkdir, rename, rm, stat } from 'node:fs/promises';

const LOCK_WAIT_MS = 5_000;
// A lock older than this was left by a copy that stopped partway through a save.
const LOCK_STALE_MS = 10_000;

export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// Runs save() while holding the lock folder `lock`. Creating a folder fails if it already
// exists, so only one copy can hold the lock.
export async function withLock(lock, save) {
	for (const end = Date.now() + LOCK_WAIT_MS; ;) {
		try {
			await mkdir(lock);
			break;
		} catch (error) {
			if (error.code !== 'EEXIST') {
				throw error;
			}
		}
		const age = await stat(lock).then(info => Date.now() - info.mtimeMs, () => 0);
		if (age > LOCK_STALE_MS) {
			await rm(lock, { recursive: true, force: true });
		} else if (Date.now() > end) {
			throw new Error(`Couldn't save: ${lock} stayed locked.`);
		} else {
			await delay(20 + Math.random() * 40);
		}
	}
	try {
		return await save();
	} finally {
		await rm(lock, { recursive: true, force: true });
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

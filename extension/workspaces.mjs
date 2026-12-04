// Morsels are listed by workspace. A workspace is one copy of a repository on this computer:
// the folder it was cloned into, together with the worktrees made from that clone, so another
// clone of the same repository is another workspace. A folder that isn't in a repository is a
// workspace of its own. Plain chats, which the host gives each a folder under ~/.copilot/chats,
// share one group with no workspace.
import { readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const NO_WORKSPACE = 'none';

// The workspace of a chat working in `folder`: a key that's the same for every chat in it, and
// a label for people.
export async function workspaceOf(folder, { home = os.homedir() } = {}) {
	const cwd = path.resolve(withoutLongPathPrefix(String(folder)));
	if (isWithin(cwd, path.join(home, '.copilot', 'chats'))) {
		return { key: NO_WORKSPACE, label: 'No workspace' };
	}
	const common = await gitCommonDir(cwd);
	if (common) {
		// A clone's shared git folder is its .git folder; a bare repository's is the repository.
		return { key: `git:${keyOf(common)}`, label: await asOnDisk(path.basename(common) === '.git' ? path.dirname(common) : common) };
	}
	return { key: `folder:${keyOf(cwd)}`, label: await asOnDisk(cwd) };
}

// The folder a chat working in `folder` works on, which Morsels' file reads can be allowed for: the
// top of the working tree it's in (a clone's folder or a worktree's), or the folder itself
// outside a repository and for plain chats.
export async function projectOf(folder, { home = os.homedir() } = {}) {
	const cwd = path.resolve(withoutLongPathPrefix(String(folder)));
	if (!isWithin(cwd, path.join(home, '.copilot', 'chats'))) {
		for (let dir = cwd; ; dir = path.dirname(dir)) {
			if (await stat(path.join(dir, '.git')).then(() => true, () => false)) {
				return asOnDisk(dir);
			}
			if (path.dirname(dir) === dir) {
				break;
			}
		}
	}
	return asOnDisk(cwd);
}

// The folder's name with the letter case it has on disk, for showing.
const asOnDisk = folder => realpath(folder).catch(() => folder);

// The git folder a working tree shares with its clone's other worktrees: what
// `git rev-parse --git-common-dir` gives, worked out from the files so git needn't be installed.
async function gitCommonDir(cwd) {
	for (let dir = cwd; ; dir = path.dirname(dir)) {
		const dotGit = path.join(dir, '.git');
		const info = await stat(dotGit).catch(() => undefined);
		if (info?.isDirectory()) {
			return sharedFolder(dotGit);
		}
		if (info?.isFile()) {
			// A worktree's or submodule's .git file names its own git folder.
			const linked = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotGit, 'utf8').catch(() => ''))?.[1];
			if (linked) {
				return sharedFolder(path.resolve(dir, withoutLongPathPrefix(linked)));
			}
		}
		if (path.dirname(dir) === dir) {
			return undefined;
		}
	}
}

// A worktree's git folder names the folder it shares in its commondir file.
async function sharedFolder(gitDir) {
	const common = (await readFile(path.join(gitDir, 'commondir'), 'utf8').catch(() => '')).trim();
	return common ? path.resolve(gitDir, common) : gitDir;
}

export function withoutLongPathPrefix(folder) {
	return folder.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
}

// Paths that name the same folder give the same key: Windows ignores case.
export function keyOf(folder) {
	const key = path.resolve(folder).replace(/\\/g, '/').replace(/\/+$/, '');
	return process.platform === 'win32' ? key.toLowerCase() : key;
}

export function isWithin(folder, parent) {
	return keyOf(folder).startsWith(`${keyOf(parent)}/`);
}

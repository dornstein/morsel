import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { NO_WORKSPACE, workspaceOf } from './workspaces.mjs';

const root = await mkdtemp(path.join(tmpdir(), 'workspaces-'));
after(() => rm(root, { recursive: true, force: true }));
const home = path.join(root, 'home');

// A clone at repos/clone with a worktree at repos/clone.worktrees/task, and a second clone of
// the same repository at repos/other.
const clone = path.join(root, 'repos', 'clone');
const worktree = path.join(root, 'repos', 'clone.worktrees', 'task');
const other = path.join(root, 'repos', 'other');
await mkdir(path.join(clone, '.git', 'worktrees', 'task'), { recursive: true });
await mkdir(path.join(clone, 'src', 'deep'), { recursive: true });
await writeFile(path.join(clone, '.git', 'worktrees', 'task', 'commondir'), '../..\n');
await mkdir(worktree, { recursive: true });
await writeFile(path.join(worktree, '.git'), `gitdir: ${path.join(clone, '.git', 'worktrees', 'task').replace(/\\/g, '/')}\n`);
await mkdir(path.join(other, '.git'), { recursive: true });

test('a clone, its subfolders and its worktrees are one workspace, labelled with the clone\'s folder', async () => {
	const main = await workspaceOf(clone, { home });
	assert.match(main.key, /^git:/);
	assert.equal(main.label, await realpath(clone));
	assert.deepEqual(await workspaceOf(path.join(clone, 'src', 'deep'), { home }), main);
	assert.deepEqual(await workspaceOf(worktree, { home }), main);
});

test('another clone of the same repository is another workspace', async () => {
	assert.notEqual((await workspaceOf(other, { home })).key, (await workspaceOf(clone, { home })).key);
});

test('a folder outside any repository is its own workspace, and plain chats share none', async () => {
	const plain = path.join(root, 'notes');
	await mkdir(plain, { recursive: true });
	const folder = await workspaceOf(plain, { home });
	assert.match(folder.key, /^folder:/);
	assert.equal(folder.label, await realpath(plain));

	const chats = path.join(home, '.copilot', 'chats');
	await mkdir(path.join(chats, 'a'), { recursive: true });
	await mkdir(path.join(chats, 'b'), { recursive: true });
	assert.equal((await workspaceOf(path.join(chats, 'a'), { home })).key, NO_WORKSPACE);
	assert.equal((await workspaceOf(path.join(chats, 'b'), { home })).key, NO_WORKSPACE);
});

test('Windows long-path prefixes and letter case name the same workspace', { skip: process.platform !== 'win32' }, async () => {
	const main = await workspaceOf(clone, { home });
	assert.equal((await workspaceOf(`\\\\?\\${clone}`, { home })).key, main.key);
	assert.equal((await workspaceOf(clone.toUpperCase(), { home })).key, main.key);
});

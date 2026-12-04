import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { classifyFile, listChecked, readChecked, resolvePath } from './disk.mjs';
import { keyOf } from './workspaces.mjs';

const windows = process.platform === 'win32';
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'disk-')));
after(() => rm(root, { recursive: true, force: true }));

const home = path.join(root, 'home');
const project = path.join(home, 'project');
await mkdir(path.join(project, 'docs', 'deep'), { recursive: true });
await mkdir(path.join(home, '.ssh'), { recursive: true });
await mkdir(path.join(home, '.copilot', 'chats', 'chat-1'), { recursive: true });
await writeFile(path.join(project, 'docs', 'deep', 'notes.txt'), 'hello');
await writeFile(path.join(home, '.ssh', 'id_rsa'), 'secret');
await writeFile(path.join(home, '.copilot', 'chats', 'chat-1', 'data.json'), '{}');
await writeFile(path.join(home, 'outside.txt'), 'outside');

const signal = new AbortController().signal;
const classify = (action, given, options = {}) => classifyFile({ action, path: given, folder: project, project, home, ...options });

test('a relative path is in the chat folder and one starting with ~ is in the home folder', () => {
	assert.equal(resolvePath('docs/a.txt', { folder: project, home }), path.join(project, 'docs', 'a.txt'));
	assert.equal(resolvePath('~/a.txt', { folder: project, home }), path.join(home, 'a.txt'));
	assert.equal(resolvePath('~', { folder: project, home }), home);
	assert.equal(resolvePath('~other', { folder: project, home }), path.join(project, '~other'));
});

test("a file in the project can be remembered for itself, its folder or the project, and any folder it's in covers it", async () => {
	const result = await classify('read', 'docs/deep/notes.txt');
	const file = path.join(project, 'docs', 'deep', 'notes.txt');
	assert.equal(result.verdict, 'ask-sticky');
	assert.equal(result.display.title, `Read ${file}`);
	assert.deepEqual(result.display.copy, { text: file, what: 'path' });
	assert.equal(result.display.details, '5 bytes');
	assert.deepEqual(result.scopes.map(scope => [scope.key, scope.default === true]), [
		[`file:${keyOf(file)}`, true],
		[`folder:${keyOf(path.dirname(file))}`, false],
		['project', false],
	]);
	for (const folder of [path.join(project, 'docs'), project, home, path.parse(root).root]) {
		assert.ok(result.covers.includes(`folder:${keyOf(folder)}`), folder);
	}
	// A folder whose name only starts the same doesn't.
	assert.ok(!result.covers.includes(`folder:${keyOf(path.join(project, 'doc'))}`));

	const read = await readChecked(result.checked, signal, 5_000);
	assert.deepEqual([read.path, read.name, read.size, read.type, read.body.toString()], [file, 'notes.txt', 5, 'text/plain', 'hello']);
});

test('a file outside the project has no project scope, and listing a folder has its own scopes', async () => {
	const outside = await classify('read', '~/outside.txt');
	assert.deepEqual(outside.scopes.map(scope => scope.key), [`file:${keyOf(path.join(home, 'outside.txt'))}`, `folder:${keyOf(home)}`]);
	assert.deepEqual(outside.display.notes.slice(0, 1), ['Asked for ~/outside.txt']);

	const listing = await classify('list', 'docs');
	const folder = path.join(project, 'docs');
	assert.equal(listing.display.title, `List ${folder}`);
	assert.deepEqual(listing.scopes.map(scope => [scope.key, scope.default === true]), [[`listing:${keyOf(folder)}`, false], [`folder:${keyOf(folder)}`, true], ['project', false]]);
	const { entries } = await listChecked(listing.checked, signal, 5_000);
	assert.deepEqual(entries.map(({ name, kind }) => [name, kind]), [['deep', 'folder']]);
});

test("a folder watch is remembered only for the folder and its subfolders, a file watch as a read is, and places that hold credentials can't be watched", async () => {
	const folder = path.join(project, 'docs');
	const tree = await classify('watch', 'docs');
	assert.equal(tree.verdict, 'ask-sticky');
	assert.equal(tree.display.title, `Watch ${folder}`);
	assert.equal(tree.checked.kind, 'folder');
	assert.deepEqual(tree.scopes.map(scope => [scope.key, scope.default === true]), [[`folder:${keyOf(folder)}`, true], ['project', false]]);
	// Approving a listing of the folder doesn't let a Morsel watch everything in it.
	assert.ok(!tree.covers.includes(`listing:${keyOf(folder)}`));
	assert.ok(tree.covers.includes(`folder:${keyOf(project)}`));

	const file = path.join(folder, 'deep', 'notes.txt');
	const one = await classify('watch', 'docs/deep/notes.txt');
	assert.equal(one.checked.kind, 'file');
	assert.deepEqual(one.scopes.map(scope => [scope.key, scope.default === true]), [[`file:${keyOf(file)}`, true], [`folder:${keyOf(path.dirname(file))}`, false], ['project', false]]);

	for (const place of ['~/.ssh', '~/.ssh/id_rsa', '~/.copilot']) {
		const result = await classify('watch', place);
		assert.equal(result.verdict, 'block', place);
		assert.match(result.reason, /Morsels can't watch it/);
	}
});

test("places that hold credentials are asked about every time, except the chat's own folder in them", async () => {
	const key = await classify('read', '~/.ssh/id_rsa');
	assert.equal(key.verdict, 'ask');
	assert.deepEqual(key.scopes, []);
	assert.match(key.reason, /only be allowed once/);

	const chat = path.join(home, '.copilot', 'chats', 'chat-1');
	const own = await classify('read', 'data.json', { folder: chat, project: chat });
	assert.equal(own.verdict, 'ask-sticky');
	const other = await classify('read', '~/.ssh/id_rsa', { folder: chat, project: chat });
	assert.equal(other.verdict, 'ask');
});

test('a link is checked and remembered by the file it leads to', async () => {
	const link = path.join(project, 'link-to-ssh');
	await symlink(path.join(home, '.ssh'), link, windows ? 'junction' : 'dir');
	const result = await classify('read', 'link-to-ssh/id_rsa');
	assert.equal(result.verdict, 'ask');
	assert.equal(result.display.title, `Read ${path.join(home, '.ssh', 'id_rsa')}`);
	assert.deepEqual(result.display.notes.slice(0, 1), ['Asked for link-to-ssh/id_rsa']);
});

test("a file that changed after it was checked isn't read", async () => {
	const file = path.join(project, 'swap.txt');
	await writeFile(file, 'first');
	const result = await classify('read', 'swap.txt');
	await writeFile(path.join(project, 'other.txt'), 'second');
	await rename(path.join(project, 'other.txt'), file);
	await assert.rejects(readChecked(result.checked, signal, 5_000), /changed after it was checked/);
});

test("missing files throw, reading a folder or listing a file says what to use, and devices and other computers are blocked", async () => {
	await assert.rejects(classify('read', 'missing.txt'), /Couldn't find/);
	await assert.rejects(classify('read', 'docs'), /is a folder: list it with morsel\.files\.list/);
	await assert.rejects(classify('list', 'docs/deep/notes.txt'), /read it with morsel\.files\.read/);
	await assert.rejects(classify('read', ''), /needs the path/);
	const blocked = windows
		? [['\\\\server\\share\\a.txt', /another computer/], ['\\\\.\\PhysicalDrive0', /names a device/], ['docs\\nul.txt', /names a device/], ['docs\\deep\\notes.txt:secret', /alternate data stream/]]
		: [['/proc/self/environ', /system file/], ['/dev/zero', /system file/]];
	for (const [given, reason] of blocked) {
		const result = await classify('read', given);
		assert.equal(result.verdict, 'block', given);
		assert.match(result.reason, reason);
	}
});

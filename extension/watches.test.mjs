import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { watch as watchFolder } from 'node:fs';
import { mkdir, mkdtemp, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WatchManager } from './watches.mjs';

const windows = process.platform === 'win32';
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'watches-')));
const managers = [];
after(async () => {
	for (const manager of managers) {
		manager.close();
	}
	await rm(root, { recursive: true, force: true });
});

const NONE = { frames: 0, watches: 0, watchers: 0, queued: 0, waiting: 0 };

let named = 0;
async function makeFolders(count) {
	const folders = Array.from({ length: count }, () => path.join(root, `folder-${named++}`));
	await Promise.all(folders.map(folder => mkdir(folder)));
	return folders;
}

async function identityOf(target) {
	const info = await stat(target, { bigint: true });
	return `${info.dev}:${info.ino}`;
}

// Watches as morsel.files.watch does once classifyFile has checked the path.
async function add(watches, caller, target, kind = 'folder') {
	return (await watches.add({ caller, morsel: 'morsel', path: target, identity: await identityOf(target), kind })).watch;
}

// Stands in for fs.watch, so a test can send each watcher the events it likes.
function fakeWatchers() {
	const opened = [];
	const watch = (folder, { recursive }, listener) => {
		const watcher = Object.assign(new EventEmitter(), { folder, recursive, closed: false, send: listener });
		watcher.close = () => {
			watcher.closed = true;
		};
		opened.push(watcher);
		return watcher;
	};
	const live = () => opened.filter(watcher => !watcher.closed);
	return { watch, live, on: folder => live().find(watcher => watcher.folder === folder) };
}

function manager({ limits, real = false } = {}) {
	const fake = fakeWatchers();
	const counted = { events: 0, changes: 0 };
	const ended = [];
	const watches = new WatchManager({
		limits: { settleMs: 10, gapMs: 50, waitMs: 3_000, ...limits },
		watch: real
			? (folder, options, listener) => watchFolder(folder, options, (...event) => {
				counted.events++;
				listener(...event);
			})
			: fake.watch,
		onEnd: (watch, reason) => ended.push([watch.path, reason]),
		onChange: () => counted.changes++,
	});
	managers.push(watches);
	return { watches, fake, counted, ended };
}

// A frame's changes, until `done` is true of them or 5 seconds pass.
async function changesUntil(watches, caller, done) {
	const seen = [];
	const began = Date.now();
	while (!done(seen)) {
		assert.ok(Date.now() - began < 5_000, `Still waiting for changes after ${JSON.stringify(seen)}`);
		seen.push(...(await watches.next(caller, { wait: true })).changes);
	}
	return seen;
}
const has = (target, kind) => changes => changes.some(change => change.path === target && change.kind === kind);

test('a frame watching ten folders has one call waiting however often its page asks, and frames share watchers for the same folders', async () => {
	const { watches, fake } = manager();
	const folders = await makeFolders(10);
	const ids = { a: [], b: [] };
	for (const folder of folders) {
		ids.a.push(await add(watches, 'frame-a', folder));
		ids.b.push(await add(watches, 'frame-b', folder));
	}
	assert.deepEqual(watches.stats(), { frames: 2, watches: 20, watchers: 10, queued: 0, waiting: 0 });
	assert.ok(fake.live().every(watcher => watcher.recursive));

	const superseded = Array.from({ length: 100 }, () => watches.next('frame-a', { wait: true }));
	const a = superseded.pop();
	const b = watches.next('frame-b', { wait: true });
	assert.equal(watches.stats().waiting, 2);
	for (const call of await Promise.all(superseded)) {
		assert.deepEqual(call, { changes: [], watching: 10 });
	}

	const file = path.join(folders[3], 'notes.txt');
	await writeFile(file, 'hello');
	fake.on(folders[3]).send('change', 'notes.txt');
	assert.deepEqual(await a, { changes: [{ watch: ids.a[3], path: file, kind: 'changed' }], watching: 10 });
	assert.deepEqual(await b, { changes: [{ watch: ids.b[3], path: file, kind: 'changed' }], watching: 10 });
	assert.equal(watches.stats().waiting, 0);

	assert.equal(watches.stop('frame-a', 'all'), 0);
	assert.equal(watches.stats().watchers, 10);
	assert.equal(watches.stop('frame-b', ids.b), 0);
	assert.deepEqual(watches.stats(), NONE);
	assert.equal(fake.live().length, 0);
});

test('twenty frames each watching the same 32 folders cost 32 watchers and one waiting call each', async () => {
	const { watches, fake } = manager();
	const folders = await makeFolders(32);
	const frames = Array.from({ length: 20 }, (_, i) => `frame-${i}`);
	for (const frame of frames) {
		for (const folder of folders) {
			await add(watches, frame, folder);
		}
	}
	assert.deepEqual(watches.stats(), { frames: 20, watches: 640, watchers: 32, queued: 0, waiting: 0 });

	const calls = frames.map(frame => watches.next(frame, { wait: true }));
	assert.equal(watches.stats().waiting, 20);
	for (const folder of folders) {
		fake.on(folder).send('change', 'x.txt');
	}
	for (const { changes, watching } of await Promise.all(calls)) {
		assert.equal(changes.length, 32);
		assert.equal(watching, 32);
	}
	for (const frame of frames) {
		watches.stop(frame, 'all');
	}
	assert.deepEqual(watches.stats(), NONE);
	assert.equal(fake.live().length, 0);
});

test("a frame can't have more than perFrame watches, nor all frames more than `watchers` watchers, but sharing a watcher costs none", async () => {
	const { watches } = manager({ limits: { perFrame: 3, watchers: 4 } });
	const folders = await makeFolders(5);
	const a = [];
	for (const folder of folders.slice(0, 3)) {
		a.push(await add(watches, 'frame-a', folder));
	}
	await assert.rejects(add(watches, 'frame-a', folders[3]), /already watching 3 files and folders/);
	assert.throws(() => watches.room('frame-a'), /already watching 3 files and folders/);

	await add(watches, 'frame-b', folders[0]);
	await add(watches, 'frame-b', folders[3]);
	await assert.rejects(add(watches, 'frame-b', folders[4]), /already watching 4 folders/);
	await add(watches, 'frame-c', folders[1]);
	assert.deepEqual(watches.stats(), { frames: 3, watches: 6, watchers: 4, queued: 0, waiting: 0 });

	watches.stop('frame-a', [a[2]]);
	assert.equal(watches.stats().watchers, 3);
	watches.room('frame-a');
	await add(watches, 'frame-b', folders[4]);
	assert.equal(watches.stats().watchers, 4);
});

test('file watches in one folder share its watcher, and each hears only of its own file', async () => {
	const { watches, fake } = manager();
	const [folder] = await makeFolders(1);
	const one = path.join(folder, 'one.txt');
	const two = path.join(folder, 'two.txt');
	await writeFile(one, '1');
	await writeFile(two, '2');
	const first = await add(watches, 'frame', one, 'file');
	await add(watches, 'frame', two, 'file');
	assert.equal(watches.stats().watchers, 1);
	const [watcher] = fake.live();
	assert.equal(watcher.recursive, false);

	watcher.send('change', 'one.txt');
	watcher.send('rename', 'other.txt');
	assert.deepEqual(await watches.next('frame', { wait: true }), { changes: [{ watch: first, path: one, kind: 'changed' }], watching: 2 });
});

test("a flood of changes keeps at most `queued` paths for a watch, then tells it to look again, without losing other watches' changes", async () => {
	const { watches, fake } = manager({ limits: { queued: 100 } });
	const [noisy, quiet] = await makeFolders(2);
	const loud = await add(watches, 'frame', noisy);
	const calm = await add(watches, 'frame', quiet);
	const file = path.join(quiet, 'a.txt');
	await writeFile(file, 'a');

	let most = 0;
	for (let i = 0; i < 10_000; i++) {
		fake.on(noisy).send('rename', `file-${i}.txt`);
		most = Math.max(most, watches.stats().queued);
	}
	// Many changes to one file are one change.
	for (let i = 0; i < 1_000; i++) {
		fake.on(quiet).send('change', 'a.txt');
	}
	assert.equal(most, 100);
	assert.equal(watches.stats().queued, 1);
	assert.deepEqual((await watches.next('frame', { wait: true })).changes, [
		{ watch: loud, path: noisy, kind: 'overflow' },
		{ watch: calm, path: file, kind: 'changed' },
	]);

	// Once told, it hears of each change again.
	fake.on(noisy).send('rename', 'later.txt');
	assert.deepEqual((await watches.next('frame', { wait: true })).changes, [{ watch: loud, path: path.join(noisy, 'later.txt'), kind: 'removed' }]);
});

test('a steady stream of changes reaches a frame at most once every gapMs', async () => {
	const { watches, fake } = manager({ limits: { settleMs: 10, gapMs: 100 } });
	const [folder] = await makeFolders(1);
	await add(watches, 'frame', folder);
	const stream = setInterval(() => fake.on(folder).send('change', 'busy.txt'), 5);
	const sends = [];
	const began = Date.now();
	try {
		while (Date.now() - began < 1_000) {
			if ((await watches.next('frame', { wait: true })).changes.length > 0) {
				sends.push(Date.now());
			}
		}
	} finally {
		clearInterval(stream);
	}
	assert.ok(sends.length >= 5 && sends.length <= 11, `${sends.length} sends in a second`);
	for (let i = 1; i < sends.length; i++) {
		assert.ok(sends[i] - sends[i - 1] >= 85, `${sends[i] - sends[i - 1]} ms between sends`);
	}
});

test('a cancelled call leaves none waiting, and changes made between calls wait for the next', async () => {
	const { watches, fake } = manager();
	const [folder] = await makeFolders(1);
	const id = await add(watches, 'frame', folder);
	const cancel = new AbortController();
	const call = watches.next('frame', { wait: true, signal: cancel.signal });
	cancel.abort();
	assert.deepEqual(await call, { changes: [], watching: 1 });
	assert.equal(watches.stats().waiting, 0);

	const file = path.join(folder, 'new.txt');
	await writeFile(file, 'new');
	fake.on(folder).send('rename', 'new.txt');
	await delay(50);
	const began = Date.now();
	assert.deepEqual(await watches.next('frame', { wait: true }), { changes: [{ watch: id, path: file, kind: 'added' }], watching: 1 });
	assert.ok(Date.now() - began < 100);
});

test('a call waits at most waitMs, and a frame that stops calling loses its watches and their watchers', async () => {
	const { watches, fake, ended } = manager({ limits: { waitMs: 300, idleMs: 100 } });
	const [folder] = await makeFolders(1);
	await add(watches, 'frame', folder);

	// A waiting call keeps the watches for longer than idleMs.
	const began = Date.now();
	assert.deepEqual(await watches.next('frame', { wait: true }), { changes: [], watching: 1 });
	assert.ok(Date.now() - began >= 290, `${Date.now() - began} ms`);
	assert.equal(watches.stats().watches, 1);

	await delay(250);
	assert.deepEqual(watches.stats(), NONE);
	assert.equal(fake.live().length, 0);
	assert.deepEqual(ended, [[folder, "The Morsel didn't ask for changes for 0.1 seconds"]]);
	assert.deepEqual(await watches.next('frame', { wait: true }), { changes: [], watching: 0 });
});

test("a watch the extension ends is told to its frame once, with why; one the frame stops isn't, and stopping the last frees its call", async () => {
	const { watches, fake, ended, counted } = manager();
	const [one, two] = await makeFolders(2);
	const first = await add(watches, 'frame', one);
	const second = await add(watches, 'frame', two);
	assert.equal(counted.changes, 2);
	const call = watches.next('frame', { wait: true });
	watches.end(first, 'The approval that allowed it was revoked.');
	assert.deepEqual(await call, { changes: [{ watch: first, path: one, kind: 'ended', reason: 'The approval that allowed it was revoked.' }], watching: 1 });
	assert.deepEqual(ended, [[one, 'The approval that allowed it was revoked.']]);
	assert.equal(fake.live().length, 1);
	assert.equal(counted.changes, 3);
	watches.end(first, 'Again.');
	assert.equal(counted.changes, 3);

	const last = watches.next('frame', { wait: true });
	assert.equal(watches.stop('frame', [second]), 0);
	assert.deepEqual(await last, { changes: [], watching: 0 });
	assert.equal(ended.length, 1);
	assert.equal(counted.changes, 4);
	assert.deepEqual(watches.stats(), NONE);
});

test("a removed folder's flood of events ends its watches once and closes its watcher, and so does a watcher's error", async () => {
	const { watches, fake, ended } = manager();
	const [gone, failing] = await makeFolders(2);
	const a = await add(watches, 'frame-a', gone);
	await add(watches, 'frame-b', gone);
	const other = await add(watches, 'frame-a', failing);
	const watcher = fake.on(gone);
	await rm(gone, { recursive: true });
	// As Windows does: the watched folder's own path, over and over.
	for (let i = 0; i < 10_000; i++) {
		watcher.send('rename', gone);
	}
	assert.deepEqual(await watches.next('frame-a', { wait: true }), { changes: [{ watch: a, path: gone, kind: 'ended', reason: `${gone} was moved or removed` }], watching: 1 });
	assert.ok(watcher.closed);
	assert.equal(ended.length, 2);

	fake.on(failing).emit('error', new Error('boom'));
	assert.deepEqual(await watches.next('frame-a', { wait: true }), { changes: [{ watch: other, path: failing, kind: 'ended', reason: `Stopped watching ${failing}: boom` }], watching: 0 });
	assert.equal(watches.stats().watchers, 0);
});

test("a path that changed after it was checked isn't watched, and the system's limit on watchers is reported", async () => {
	const { watches } = manager();
	const [folder] = await makeFolders(1);
	await assert.rejects(watches.add({ caller: 'frame', morsel: 'morsel', path: folder, identity: '0:0', kind: 'folder' }), /changed after it was checked/);
	assert.deepEqual(watches.stats(), NONE);

	const full = new WatchManager({ watch: () => {
		throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
	} });
	await assert.rejects(add(full, 'frame', folder), /the system's limit on watched folders was reached \(ENOSPC\)/);
	assert.deepEqual(full.stats(), NONE);
});

test('watching a real folder reports files added, changed and removed in it and its subfolders within a second', async () => {
	const { watches } = manager({ real: true, limits: { settleMs: 50, gapMs: 100 } });
	const [folder] = await makeFolders(1);
	await mkdir(path.join(folder, 'sub'));
	await add(watches, 'frame', folder);
	const file = path.join(folder, 'a.txt');
	const deep = path.join(folder, 'sub', 'b.txt');

	const began = Date.now();
	await writeFile(file, 'one');
	await writeFile(deep, 'two');
	await changesUntil(watches, 'frame', changes => has(file, 'added')(changes) && has(deep, 'added')(changes));
	assert.ok(Date.now() - began < 1_000, `${Date.now() - began} ms`);

	await writeFile(file, 'three');
	await changesUntil(watches, 'frame', has(file, 'changed'));
	await rm(file);
	await changesUntil(watches, 'frame', has(file, 'removed'));
	watches.stop('frame', 'all');
});

test('watching a real file reports a save that replaces it, and not other files in its folder', async () => {
	const { watches } = manager({ real: true });
	const [folder] = await makeFolders(1);
	const file = path.join(folder, 'watched.txt');
	await writeFile(file, 'one');
	await add(watches, 'frame', file, 'file');
	await writeFile(path.join(folder, 'other.txt'), 'other');
	await delay(200);

	const temporary = path.join(folder, 'watched.txt.tmp');
	await writeFile(temporary, 'two');
	await rename(temporary, file);
	const changes = await changesUntil(watches, 'frame', has(file, 'added'));
	assert.ok(changes.every(change => change.path === file), JSON.stringify(changes));
	watches.stop('frame', 'all');
});

test('removing a real watched folder ends its watches and closes its watchers, so its events stop', async () => {
	const { watches, counted, ended } = manager({ real: true });
	const [folder] = await makeFolders(1);
	const file = path.join(folder, 'inside.txt');
	await writeFile(file, 'x');
	await add(watches, 'tree', folder);
	await add(watches, 'file', file, 'file');
	await rm(folder, { recursive: true });

	await changesUntil(watches, 'tree', has(folder, 'ended'));
	await changesUntil(watches, 'file', has(file, 'ended'));
	const reason = `${folder} was moved or removed`;
	assert.deepEqual(ended.map(([target, why]) => `${target}: ${why}`).sort(), [`${file}: ${reason}`, `${folder}: ${reason}`].sort());
	assert.equal(watches.stats().watchers, 0);
	const events = counted.events;
	await delay(300);
	assert.equal(counted.events, events);
});

test('a real watched folder that is moved ends its watches rather than reporting changes with the wrong paths', async () => {
	const { watches } = manager({ real: true });
	const [folder] = await makeFolders(1);
	await add(watches, 'frame', folder);
	const moved = `${folder}-moved`;
	await rename(folder, moved);
	await writeFile(path.join(moved, 'after.txt'), 'x');
	const changes = await changesUntil(watches, 'frame', has(folder, 'ended'));
	assert.deepEqual(changes.map(change => change.kind), ['ended']);
	assert.equal(watches.stats().watchers, 0);
});

test('stopping a watch closes its watcher, so the folder above it can be renamed again', async () => {
	const { watches } = manager({ real: true });
	const [parent] = await makeFolders(1);
	const inner = path.join(parent, 'inner');
	await mkdir(inner);
	const id = await add(watches, 'frame', inner);
	// Windows doesn't let a folder above a watched one be renamed.
	if (windows) {
		await assert.rejects(rename(parent, `${parent}-renamed`), { code: 'EPERM' });
	}
	watches.stop('frame', [id]);
	for (let tries = 0; ; tries++) {
		try {
			await rename(parent, `${parent}-renamed`);
			break;
		} catch (error) {
			assert.ok(tries < 20, error.message);
			await delay(50);
		}
	}
});

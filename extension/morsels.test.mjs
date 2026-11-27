import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MorselStore } from './morsels.mjs';

const folder = await mkdtemp(path.join(tmpdir(), 'morsels-'));
after(() => rm(folder, { recursive: true, force: true }));

const store = new MorselStore(folder);
const ID = 'abcdefghijklmnopqrstuv';

test('edits apply in order and must each match exactly once', async () => {
	await store.add(ID, { title: 'Timer', html: '<p>one</p><p>two</p>' });
	const next = await store.update(ID, { edits: [{ find: 'one', replace: 'uno' }, { find: '<p>uno', replace: '<p>1' }] });
	assert.equal(next.version, 2);
	assert.equal(next.html, '<p>1</p><p>two</p>');

	await assert.rejects(store.update(ID, { edits: [{ find: 'three', replace: 'x' }] }), /isn't in/);
	await assert.rejects(store.update(ID, { edits: [{ find: '<p>', replace: 'x' }] }), /more than once/);
	assert.equal((await store.get(ID)).version, 2);
});

test('a waiting check returns as soon as an update lands', async () => {
	const { version } = await store.get(ID);
	const waiting = store.newer(ID, version, { wait: true, waitMs: 10_000 });
	await store.update(ID, { title: 'Renamed' });
	const latest = await waiting;
	assert.equal(latest.version, version + 1);
	assert.equal(latest.title, 'Renamed');
});

test('IDs that differ only in case are separate Morsels, and bad IDs are refused', async () => {
	const upper = ID.toUpperCase();
	await store.add(upper, { title: 'Other', html: '<p>other</p>' });
	assert.equal((await store.get(upper)).title, 'Other');
	assert.equal((await store.get(ID)).title, 'Renamed');
	await assert.rejects(store.get('../escape'), /isn't a Morsel ID/);
});

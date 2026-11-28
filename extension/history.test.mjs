import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MorselHistory, RECENT_LIMIT } from './history.mjs';
import { MorselStore, newMorselId } from './morsels.mjs';

const folder = await mkdtemp(path.join(tmpdir(), 'morsel-history-'));
after(() => rm(folder, { recursive: true, force: true }));

async function setup(name) {
	const store = new MorselStore(path.join(folder, name, 'morsels'));
	return { store, list: new MorselHistory(path.join(folder, name, 'history.json'), store) };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the list starts with the most recently changed Morsels, one entry per family', async () => {
	const { store, list } = await setup('seed');
	const first = newMorselId();
	const second = newMorselId();
	await store.create(first, { title: 'First', html: '', owner: 'a' });
	await delay(5);
	await store.create(second, { title: 'Second', html: '', owner: 'a' });
	await delay(5);
	const clone = newMorselId();
	await store.clone(first, clone, { chat: 'b' });

	const entries = await list.list();
	assert.deepEqual(entries.map(({ family, morsel, kept }) => ({ family, morsel, kept })), [
		{ family: first, morsel: clone, kept: false },
		{ family: second, morsel: second, kept: false },
	]);
});

test('kept entries stay, others are trimmed to the most recent when one is added, and removing takes one off', async () => {
	const { store, list } = await setup('trim');
	assert.deepEqual(await list.list(), []);
	const ids = [];
	for (let index = 0; index < RECENT_LIMIT + 3; index++) {
		const id = newMorselId();
		ids.push(id);
		await store.create(id, { title: `M${index}`, html: '', owner: 'a' });
	}
	await list.record(await store.info(ids[0]));
	await list.keep(ids[0], true);
	for (const id of ids.slice(1)) {
		await delay(2);
		await list.record(await store.info(id));
	}
	let entries = await list.list();
	assert.equal(entries.length, RECENT_LIMIT + 1);
	assert.ok(entries.find(entry => entry.family === ids[0]).kept);
	assert.deepEqual(entries.filter(entry => !entry.kept).map(entry => entry.morsel), ids.slice(3).reverse());

	// Not keeping an entry any more doesn't trim it until another is added.
	await list.keep(ids[0], false);
	assert.equal((await list.list()).length, RECENT_LIMIT + 1);
	await delay(2);
	await list.record(await store.info(ids[2]));
	entries = await list.list();
	assert.equal(entries.length, RECENT_LIMIT);
	assert.equal(entries[0].morsel, ids[2]);
	assert.ok(!entries.some(entry => entry.family === ids[0]));

	await list.remove(ids[2]);
	assert.ok(!(await list.list()).some(entry => entry.family === ids[2]));
	assert.ok(await store.get(ids[2]));
});

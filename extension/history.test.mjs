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
	return { store, list: new MorselHistory(path.join(folder, name, 'history.json')) };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listed = entries => entries.map(entry => entry.morsel);

test('each workspace lists its own Morsels, a clone separately from its original, most recent first', async () => {
	const { store, list } = await setup('workspaces');
	const first = newMorselId();
	const second = newMorselId();
	const other = newMorselId();
	const clone = newMorselId();
	const cloneElsewhere = newMorselId();
	await store.create(first, { title: 'First', html: '', owner: 'a', workspace: 'ws-1' });
	await store.create(second, { title: 'Second', html: '', owner: 'a', workspace: 'ws-1' });
	await store.create(other, { title: 'Other', html: '', owner: 'c', workspace: 'ws-2' });
	await store.clone(first, clone, { chat: 'b', workspace: 'ws-1' });
	await store.clone(first, cloneElsewhere, { chat: 'c', workspace: 'ws-2' });
	for (const id of [first, second, clone, other, cloneElsewhere, second]) {
		await delay(2);
		await list.record(await store.info(id));
	}

	assert.deepEqual(listed(await list.list('ws-1')), [second, clone, first]);
	assert.deepEqual(listed(await list.list('ws-2')), [cloneElsewhere, other]);
	assert.deepEqual(await list.list('ws-3'), []);

	await list.keep('ws-1', first, true);
	await list.remove('ws-1', clone);
	assert.deepEqual((await list.list('ws-1')).map(({ morsel, kept }) => [morsel, kept]), [[second, false], [first, true]]);
	assert.deepEqual(listed(await list.list('ws-2')), [cloneElsewhere, other]);
});

test('kept entries stay, others are trimmed to the most recent when one is added, and removing takes one off', async () => {
	const { store, list } = await setup('trim');
	assert.deepEqual(await list.list('ws'), []);
	const elsewhere = newMorselId();
	await store.create(elsewhere, { title: 'Elsewhere', html: '', owner: 'b', workspace: 'other' });
	await list.record(await store.info(elsewhere));
	const ids = [];
	for (let index = 0; index < RECENT_LIMIT + 3; index++) {
		const id = newMorselId();
		ids.push(id);
		await store.create(id, { title: `M${index}`, html: '', owner: 'a', workspace: 'ws' });
	}
	await list.record(await store.info(ids[0]));
	await list.keep('ws', ids[0], true);
	for (const id of ids.slice(1)) {
		await delay(2);
		await list.record(await store.info(id));
	}
	let entries = await list.list('ws');
	assert.equal(entries.length, RECENT_LIMIT + 1);
	assert.ok(entries.find(entry => entry.morsel === ids[0]).kept);
	assert.deepEqual(entries.filter(entry => !entry.kept).map(entry => entry.morsel), ids.slice(3).reverse());
	assert.deepEqual((await list.list('other')).map(entry => entry.morsel), [elsewhere]);

	// Not keeping an entry any more doesn't trim it until another is added.
	await list.keep('ws', ids[0], false);
	assert.equal((await list.list('ws')).length, RECENT_LIMIT + 1);
	await delay(2);
	await list.record(await store.info(ids[2]));
	entries = await list.list('ws');
	assert.equal(entries.length, RECENT_LIMIT);
	assert.equal(entries[0].morsel, ids[2]);
	assert.ok(!entries.some(entry => entry.morsel === ids[0]));

	await list.remove('ws', ids[2]);
	assert.ok(!(await list.list('ws')).some(entry => entry.morsel === ids[2]));
	assert.ok(await store.get(ids[2]));
});

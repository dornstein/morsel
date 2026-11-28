import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MorselStore, newMorselId, shownInChat } from './morsels.mjs';

const folder = await mkdtemp(path.join(tmpdir(), 'morsels-'));
after(() => rm(folder, { recursive: true, force: true }));

const store = new MorselStore(folder);
const ID = 'abcdefghijklmnopqrstuv';

test('edits apply in order and must each match exactly once', async () => {
	await store.create(ID, { title: 'Timer', html: '<p>one</p><p>two</p>' });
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
	await store.create(upper, { title: 'Other', html: '<p>other</p>' });
	assert.equal((await store.get(upper)).title, 'Other');
	assert.equal((await store.get(ID)).title, 'Renamed');
	await assert.rejects(store.get('../escape'), /isn't a Morsel ID/);
});

test("a Morsel's approvals apply to its later versions, and only a stored Morsel can have them", async () => {
	const approval = await store.addApproval(ID, { kind: 'web', key: 'origin:https://example.com', label: 'example', chat: '*' });
	await store.update(ID, { title: 'Again' });
	assert.deepEqual((await store.approvals(ID)).map(each => each.id), [approval.id]);
	await assert.rejects(store.addApproval('zzzzzzzzzzzzzzzzzzzzzz', approval), /isn't stored/);
	assert.equal((await store.removeApproval(ID, approval.id)).id, approval.id);
	assert.deepEqual(await store.approvals(ID), []);
});

test('changes to one Morsel from two chats at once are all kept', async () => {
	const otherChat = new MorselStore(folder);
	const added = await Promise.all(Array.from({ length: 10 }, (_, index) =>
		(index % 2 ? store : otherChat).addApproval(ID, { kind: 'web', key: `key-${index}`, label: String(index), chat: '*' })));
	assert.deepEqual(new Set((await store.approvals(ID)).map(each => each.id)), new Set(added.map(each => each.id)));
});

test("a Morsel's picture is kept only if it's a PNG of its latest version", async () => {
	const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pixels')]);
	const { version } = await store.get(ID);
	assert.equal(await store.saveThumbnail(ID, version - 1, png), false);
	assert.equal(await store.thumbnail(ID), undefined);
	await assert.rejects(store.saveThumbnail(ID, version, Buffer.from('<svg/>')), /PNG/);
	assert.equal(await store.saveThumbnail('zzzzzzzzzzzzzzzzzzzzzz', 1, png), false);

	assert.equal(await store.saveThumbnail(ID, version, png), true);
	assert.deepEqual(await readFile((await store.thumbnail(ID)).file), png);
});

test("a chat's Morsels are those its show tools showed, newest first, without failed or unfinished shows or other servers' tools", () => {
	const OTHER = 'zyxwvutsrqponmlkjihgfe';
	const LEGACY = 'legacyMorselFromHtml00';
	const start = (toolCallId, mcpToolName, timestamp, args = {}, server = 'morsel') =>
		({ type: 'tool.execution_start', timestamp, data: { toolCallId, mcpToolName, mcpServerName: server, arguments: args } });
	const complete = (toolCallId, success = true) => ({ type: 'tool.execution_complete', data: { toolCallId, success } });
	const events = [
		start('1', `show_morsel_${ID}`, '2026-01-01T00:00:01Z'), complete('1'),
		start('2', 'show_morsel', '2026-01-01T00:00:02Z', { title: 'Old', html: '<p>old</p>' }), complete('2'),
		start('3', `show_morsel_${OTHER}`, '2026-01-01T00:00:03Z'), complete('3'),
		start('4', `show_morsel_${ID}`, '2026-01-01T00:00:04Z'), complete('4'),
		start('5', `show_morsel_${OTHER}`, '2026-01-01T00:00:05Z'), complete('5', false),
		start('6', `show_morsel_${'q'.repeat(22)}`, '2026-01-01T00:00:06Z', {}, 'elsewhere'), complete('6'),
		start('7', 'update_morsel', '2026-01-01T00:00:07Z', { morsel: OTHER }), complete('7'),
		start('8', `show_morsel_${'r'.repeat(22)}`, '2026-01-01T00:00:08Z'),
	];
	const idOf = html => html === '<p>old</p>' ? LEGACY : undefined;
	assert.deepEqual(shownInChat(events, { server: 'morsel', idOf }), [
		{ id: ID, shown: '2026-01-01T00:00:04Z' },
		{ id: OTHER, shown: '2026-01-01T00:00:03Z' },
		{ id: LEGACY, shown: '2026-01-01T00:00:02Z' },
	]);
});

test('only the chat that owns a Morsel can change it, and one without an owner becomes the first chat\'s', async () => {
	const id = newMorselId();
	await store.create(id, { title: 'Shared', html: '<p>x</p>' });
	assert.equal((await store.update(id, { title: 'Mine', chat: 'chat-a' })).owner, 'chat-a');
	await assert.rejects(store.update(id, { title: 'Theirs', chat: 'chat-b' }), /^Error: Not changed: the "Mine" Morsel belongs to another chat\.\n.*clone set to/);
	await assert.rejects(store.claim(id, 'chat-b'), /Not shown: .* belongs to another chat/);
	assert.equal((await store.claim(id, 'chat-a')).owner, 'chat-a');
	assert.equal((await store.get(id)).title, 'Mine');
});

test('a clone is a new Morsel in the cloning chat, with the HTML, picture and approvals that apply there', async () => {
	const source = newMorselId();
	await store.create(source, { title: 'Clock', html: '<p>tick</p>', owner: 'chat-a' });
	const everywhere = await store.addApproval(source, { kind: 'web', key: 'everywhere', label: 'all', chat: '*' });
	await store.addApproval(source, { kind: 'web', key: 'a-only', label: 'a', chat: 'chat-a' });
	const forB = await store.addApproval(source, { kind: 'web', key: 'b-only', label: 'b', chat: 'chat-b' });
	const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('clock')]);
	await store.saveThumbnail(source, 1, png);

	const copy = newMorselId();
	const cloned = await store.clone(source, copy, { chat: 'chat-b', title: 'Clock (clone)' });
	assert.deepEqual({ ...await store.info(copy), updated: undefined },
		{ id: copy, title: 'Clock (clone)', version: 1, updated: undefined, owner: 'chat-b', family: source, clonedFrom: source });
	assert.equal(cloned.html, '<p>tick</p>');
	assert.deepEqual(cloned.approvals.map(each => each.key), [everywhere.key, forB.key]);
	assert.ok(cloned.approvals.every(each => each.id !== everywhere.id && each.id !== forB.id));
	assert.deepEqual(await readFile((await store.thumbnail(copy)).file), png);

	await store.update(copy, { html: '<p>tock</p>', chat: 'chat-b' });
	assert.equal((await store.get(source)).html, '<p>tick</p>');
	const again = newMorselId();
	await store.clone(copy, again, { chat: 'chat-c' });
	assert.deepEqual([(await store.info(again)).family, (await store.info(again)).title], [source, 'Clock (clone)']);
	await assert.rejects(store.create(again, { title: 'Taken', html: '' }), /already a Morsel/);
});

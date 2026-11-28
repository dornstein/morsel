import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { GrantStore } from './grants.mjs';
import { MorselStore } from './morsels.mjs';
import { RequestManager, moveMorselGrants } from './requests.mjs';

const root = await mkdtemp(path.join(tmpdir(), 'requests-'));
after(() => rm(root, { recursive: true, force: true }));

const MORSEL = 'abcdefghijklmnopqrstuv';
const OTHER = 'ABCDEFGHIJKLMNOPQRSTUV';
const SCOPE = { key: 'origin:https://example.com', label: 'any request to https://example.com' };

let folders = 0;
async function setup() {
	const folder = path.join(root, String(folders++));
	const grants = new GrantStore(folder);
	const morsels = new MorselStore(path.join(folder, 'morsels'));
	await morsels.create(MORSEL, { title: 'Clock', html: '<p>clock</p>' });
	return { grants, morsels, requests: new RequestManager({ chat: 'chat', grants, morsels, approvalTimeoutMs: 60_000 }) };
}

function send(requests, caller, { morsel = MORSEL, verdict = 'ask' } = {}) {
	return requests.run(
		{ kind: 'web', action: 'GET', target: 'https://example.com/', from: { chat: 'chat', morsel }, caller, chain: `${caller}-chain` },
		{
			classify: async () => ({ verdict, display: { title: 'GET https://example.com/' }, scopes: [SCOPE], checked: {} }),
			execute: async () => ({ result: 'sent', summary: 'HTTP 200' }),
		},
		new AbortController().signal,
	);
}

async function promptFor(requests, caller) {
	let view = await requests.watch({ caller });
	while (view.prompts.length === 0) {
		view = await requests.watch({ caller }, view.version, { wait: true, waitMs: 5_000 });
	}
	return view.prompts[0];
}

test("a frame's waiting check returns its request's prompt, which goes once it's answered", async () => {
	const { requests } = await setup();
	const { version } = await requests.watch({ caller: 'frame-a' });
	const waiting = requests.watch({ caller: 'frame-a' }, version, { wait: true, waitMs: 10_000 });
	const sent = send(requests, 'frame-a');
	const { prompts } = await waiting;
	assert.equal(prompts.length, 1);
	assert.equal(prompts[0].display.title, 'GET https://example.com/');
	assert.equal((await requests.watch({ caller: 'frame-b' })).prompts.length, 0);

	await requests.answer(prompts[0].id, { answer: 'once' });
	assert.equal(await sent, 'sent');
	assert.equal((await requests.watch({ caller: 'frame-a' })).prompts.length, 0);
});

test('identical requests from two frames share one prompt, shown in both', async () => {
	const { requests } = await setup();
	const first = send(requests, 'frame-a');
	const second = send(requests, 'frame-b');
	const shownToA = await promptFor(requests, 'frame-a');
	const shownToB = await promptFor(requests, 'frame-b');
	assert.equal(shownToA.id, shownToB.id);

	await requests.answer(shownToA.id, { answer: 'deny' });
	await assert.rejects(first, /denied/);
	await assert.rejects(second, /denied/);
});

test("Allow Always for this Morsel is kept with the Morsel and covers its later requests, but not other Morsels'", async () => {
	const { grants, morsels, requests } = await setup();
	await morsels.create(OTHER, { title: 'Other', html: '<p>other</p>' });
	const first = send(requests, 'frame-a', { verdict: 'ask-sticky' });
	await requests.answer((await promptFor(requests, 'frame-a')).id, { answer: 'remember', scope: SCOPE.key, morsel: 'this', chat: 'this' });
	assert.equal(await first, 'sent');
	assert.deepEqual((await morsels.approvals(MORSEL)).map(each => each.key), [SCOPE.key]);
	assert.deepEqual(await grants.list(), []);

	assert.equal(await send(requests, 'frame-b', { verdict: 'ask-sticky' }), 'sent');
	assert.match(requests.activity(MORSEL).at(-1).decision, /^Remembered approval/);

	const other = send(requests, 'frame-c', { morsel: OTHER, verdict: 'ask-sticky' });
	await requests.answer((await promptFor(requests, 'frame-c')).id, { answer: 'deny' });
	await assert.rejects(other, /denied/);
});

test("a Morsel's page sees its activity and approvals, and can revoke only its own", async () => {
	const { grants, morsels, requests } = await setup();
	const own = await morsels.addApproval(MORSEL, { kind: 'web', key: SCOPE.key, label: SCOPE.label, chat: 'chat' });
	const any = await grants.add({ kind: 'web', key: 'site:example.org', label: 'example.org', chat: '*', morsel: '*' });
	await morsels.create(OTHER, { title: 'Other', html: '<p>other</p>' });
	await morsels.addApproval(OTHER, { kind: 'web', key: SCOPE.key, label: SCOPE.label, chat: 'chat' });
	await send(requests, 'frame-a', { verdict: 'ask-sticky' });

	const view = await requests.watch({ caller: 'frame-a', morsel: MORSEL });
	assert.deepEqual(view.approvals.map(({ id, own: mine }) => [id, mine]), [[own.id, true], [any.id, false]]);
	assert.deepEqual(view.activity.map(entry => [entry.kind, entry.status]), [['web', 'ok']]);
	assert.equal(view.activity[0].from, undefined);
	assert.equal((await requests.watch({ caller: 'frame-x', morsel: OTHER })).activity.length, 0);

	await requests.revoke(own.id);
	assert.equal((await morsels.approvals(MORSEL)).length, 1);
	await requests.revoke(own.id, MORSEL);
	assert.equal((await morsels.approvals(MORSEL)).length, 0);
	const later = await requests.watch({ caller: 'frame-a', morsel: MORSEL });
	assert.notEqual(later.version, view.version);
	assert.deepEqual(later.approvals.map(each => each.id), [any.id]);
	assert.equal(later.activity.at(-1).action, 'revoked');
	assert.equal((await morsels.approvals(OTHER)).length, 1);
});

test("approvals for one Morsel move from the grants file into the Morsel's record, or are dropped if it isn't stored", async () => {
	const { grants, morsels } = await setup();
	const kept = await grants.add({ kind: 'web', key: SCOPE.key, label: SCOPE.label, chat: 'chat', morsel: MORSEL });
	await grants.add({ kind: 'web', key: SCOPE.key, label: SCOPE.label, chat: 'chat', morsel: OTHER });
	const any = await grants.add({ kind: 'web', key: SCOPE.key, label: SCOPE.label, chat: '*', morsel: '*' });

	await moveMorselGrants(grants, morsels);
	await moveMorselGrants(grants, morsels);
	assert.deepEqual((await grants.list()).map(each => each.id), [any.id]);
	assert.deepEqual(await morsels.approvals(MORSEL), [{ id: kept.id, created: kept.created, kind: 'web', key: SCOPE.key, label: SCOPE.label, chat: 'chat' }]);
});

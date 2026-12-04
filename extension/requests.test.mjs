import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { GrantStore } from './grants.mjs';
import { MorselStore } from './morsels.mjs';
import { RequestManager } from './requests.mjs';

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
	await morsels.create(MORSEL, { title: 'Clock', html: '<p>clock</p>', owner: 'chat', workspace: 'ws' });
	return { grants, morsels, requests: new RequestManager({ chat: 'chat', workspace: async () => 'ws', grants, morsels, approvalTimeoutMs: 60_000 }) };
}

// A request from this chat, or with `chat` and `workspace`, as if from another chat.
function send(requests, caller, { morsel = MORSEL, verdict = 'ask', chat = 'chat', workspace = 'ws' } = {}) {
	return requests.run(
		{ kind: 'web', action: 'GET', target: 'https://example.com/', from: { chat, workspace, morsel }, caller, chain: `${caller}-chain` },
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
	await requests.answer((await promptFor(requests, 'frame-a')).id, { answer: 'remember', scope: SCOPE.key, morsel: 'this', where: 'chat' });
	assert.equal(await first, 'sent');
	assert.deepEqual((await morsels.approvals(MORSEL)).map(each => each.key), [SCOPE.key]);
	assert.deepEqual(await grants.list(), []);

	assert.equal(await send(requests, 'frame-b', { verdict: 'ask-sticky' }), 'sent');
	assert.match(requests.activity(MORSEL).at(-1).decision, /^Remembered approval/);

	const other = send(requests, 'frame-c', { morsel: OTHER, verdict: 'ask-sticky' });
	await requests.answer((await promptFor(requests, 'frame-c')).id, { answer: 'deny' });
	await assert.rejects(other, /denied/);
});

test("a Morsel's page lists its own file watches by path, and a waiting check wakes when they change", async () => {
	const { grants, morsels } = await setup();
	let watches = [
		{ id: 'w2', caller: 'frame-a', morsel: MORSEL, path: 'C:\\b' },
		{ id: 'w1', caller: 'frame-b', morsel: MORSEL, path: 'C:\\a' },
		{ id: 'w3', caller: 'frame-x', morsel: OTHER, path: 'C:\\c' },
		{ id: 'w4', caller: 'frame-n', path: 'C:\\d' },
	];
	const requests = new RequestManager({ chat: 'chat', workspace: async () => 'ws', grants, morsels, approvalTimeoutMs: 60_000, watches: () => watches });
	const view = await requests.watch({ caller: 'frame-a', morsel: MORSEL });
	assert.deepEqual(view.watching, [{ id: 'w1', path: 'C:\\a' }, { id: 'w2', path: 'C:\\b' }]);
	assert.deepEqual((await requests.watch({ caller: 'frame-n' })).watching, [{ id: 'w4', path: 'C:\\d' }]);
	assert.deepEqual((await requests.watch({ caller: 'frame-a' })).watching, []);

	const waiting = requests.watch({ caller: 'frame-a', morsel: MORSEL }, view.version, { wait: true, waitMs: 10_000 });
	watches = watches.filter(watch => watch.id !== 'w1');
	requests.changed();
	assert.deepEqual((await waiting).watching, [{ id: 'w2', path: 'C:\\b' }]);
});

test("a Morsel's page sees its activity and approvals, and can revoke only its own", async () => {
	const { grants, morsels, requests } = await setup();
	const own = await morsels.addApproval(MORSEL, { kind: 'web', key: SCOPE.key, label: SCOPE.label, workspace: 'ws', chat: 'chat' });
	const any = await grants.add({ kind: 'web', key: 'site:example.org', label: 'example.org', morsel: '*' });
	await grants.add({ kind: 'web', key: 'site:example.net', label: 'example.net', workspace: 'elsewhere', morsel: '*' });
	await morsels.create(OTHER, { title: 'Other', html: '<p>other</p>' });
	await morsels.addApproval(OTHER, { kind: 'web', key: SCOPE.key, label: SCOPE.label, workspace: 'ws', chat: 'chat' });
	await send(requests, 'frame-a', { verdict: 'ask-sticky' });

	const view = await requests.watch({ caller: 'frame-a', morsel: MORSEL });
	assert.deepEqual(view.approvals.map(({ id, own: mine, where }) => [id, mine, where]), [[own.id, true, 'this chat'], [any.id, false, 'everywhere']]);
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

// Whether a request is allowed by a remembered approval, without asking. One that asks is denied.
async function covered(requests, caller, from) {
	const sent = send(requests, caller, { verdict: 'ask-sticky', ...from });
	for (;;) {
		const { status } = requests.activity().findLast(entry => entry.caller === caller) ?? {};
		if (status === 'ok') {
			await sent;
			return true;
		}
		if (status === 'waiting for approval') {
			await requests.answer((await promptFor(requests, caller)).id, { answer: 'deny' });
			await assert.rejects(sent, /denied/);
			return false;
		}
		await new Promise(resolve => setImmediate(resolve));
	}
}

test('Allow Always in this chat, this workspace or everywhere covers requests from just there', async () => {
	for (const [where, expected] of [
		['chat', { thisChat: true, otherChat: false, otherWorkspace: false }],
		['workspace', { thisChat: true, otherChat: true, otherWorkspace: false }],
		['everywhere', { thisChat: true, otherChat: true, otherWorkspace: true }],
	]) {
		const { requests } = await setup();
		const first = send(requests, 'frame-a', { verdict: 'ask-sticky' });
		await requests.answer((await promptFor(requests, 'frame-a')).id, { answer: 'remember', scope: SCOPE.key, morsel: 'any', where });
		assert.equal(await first, 'sent');
		assert.deepEqual({
			thisChat: await covered(requests, 'frame-b', {}),
			otherChat: await covered(requests, 'frame-c', { chat: 'other' }),
			otherWorkspace: await covered(requests, 'frame-d', { chat: 'other', workspace: 'elsewhere' }),
		}, expected, where);
	}
});

test("a remembered approval covers only requests of its kind whose classifier lists its key, and refusals name the request", async () => {
	const { grants, requests } = await setup();
	await grants.add({ kind: 'file', key: 'folder:/home/me', label: 'Reading and listing in /home/me', morsel: '*' });
	const file = '/home/me/notes/a.txt';
	const read = kind => requests.run(
		{ kind, action: 'Read', target: file, about: `the request to read ${file}`, from: { chat: 'chat', workspace: 'ws', morsel: MORSEL }, caller: `frame-${kind}`, chain: `chain-${kind}` },
		{
			classify: async () => ({
				verdict: 'ask-sticky',
				display: { title: `Read ${file}` },
				scopes: [{ key: `file:${file}`, label: `Reading ${file}` }],
				covers: [`file:${file}`, 'folder:/home/me/notes', 'folder:/home/me', 'folder:/home', 'folder:/'],
				checked: {},
			}),
			execute: async () => ({ result: 'read', summary: '1 byte' }),
		},
		new AbortController().signal,
	);
	assert.equal(await read('file'), 'read');

	const web = read('web');
	await requests.answer((await promptFor(requests, 'frame-web')).id, { answer: 'deny' });
	await assert.rejects(web, { message: `The user denied the request to read ${file}.` });
});

test("a request whose workspace isn't known can be allowed once or everywhere, not for its chat or workspace", async () => {
	const { requests } = await setup();
	const sent = send(requests, 'frame-a', { verdict: 'ask-sticky', workspace: null });
	const prompt = await promptFor(requests, 'frame-a');
	for (const where of ['chat', 'workspace']) {
		await assert.rejects(requests.answer(prompt.id, { answer: 'remember', scope: SCOPE.key, morsel: 'any', where }), /workspace isn't known/);
	}
	await requests.answer(prompt.id, { answer: 'once' });
	assert.equal(await sent, 'sent');
});

test('a request is told whether a remembered approval allowed it, which stops covering it once revoked', async () => {
	const { morsels, requests } = await setup();
	const classification = { verdict: 'ask-sticky', display: { title: 'GET https://example.com/' }, scopes: [SCOPE], checked: {} };
	const told = [];
	const run = caller => {
		const request = { kind: 'web', action: 'GET', target: 'https://example.com/', from: { chat: 'chat', workspace: 'ws', morsel: MORSEL }, caller, chain: `${caller}-chain` };
		const sent = requests.run(request, {
			classify: async () => classification,
			execute: async (checked, cancel, { remembered }) => {
				told.push(remembered);
				return { result: 'sent', summary: 'HTTP 200' };
			},
		}, new AbortController().signal);
		return { request, sent };
	};
	const once = run('frame-a');
	await requests.answer((await promptFor(requests, 'frame-a')).id, { answer: 'once' });
	await once.sent;
	const always = run('frame-b');
	await requests.answer((await promptFor(requests, 'frame-b')).id, { answer: 'remember', scope: SCOPE.key, morsel: 'this', where: 'chat' });
	await always.sent;
	const later = run('frame-c');
	await later.sent;
	assert.deepEqual(told, [false, true, true]);

	assert.equal(await requests.covered(later.request, classification), true);
	const [approval] = await morsels.approvals(MORSEL);
	await requests.revoke(approval.id, MORSEL);
	assert.equal(await requests.covered(later.request, classification), false);
});

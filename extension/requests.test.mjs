import assert from 'node:assert/strict';
import test from 'node:test';
import { RequestManager } from './requests.mjs';

const grants = { list: async () => [], add: async grant => ({ id: 'grant', ...grant }), file: 'grants.json' };

function ask(requests, caller) {
	return requests.run(
		{ kind: 'web', action: 'GET', target: 'https://example.com/', from: { chat: 'chat', morsel: 'morsel' }, caller },
		{
			classify: async () => ({ verdict: 'ask', display: { title: 'GET https://example.com/' }, scopes: [], checked: {} }),
			execute: async () => ({ result: 'sent', summary: 'HTTP 200' }),
		},
		new AbortController().signal,
	);
}

test("a frame's waiting check returns its request's prompt, which goes once it's answered", async () => {
	const requests = new RequestManager({ chat: 'chat', grants, approvalTimeoutMs: 60_000 });
	const { version } = await requests.watch('frame-a');
	const waiting = requests.watch('frame-a', version, { wait: true, waitMs: 10_000 });
	const sent = ask(requests, 'frame-a');
	const { prompts } = await waiting;
	assert.equal(prompts.length, 1);
	assert.equal(prompts[0].display.title, 'GET https://example.com/');
	assert.equal((await requests.watch('frame-b')).prompts.length, 0);

	await requests.answer(prompts[0].id, { answer: 'once' });
	assert.equal(await sent, 'sent');
	assert.equal((await requests.watch('frame-a')).prompts.length, 0);
});

test('identical requests from two frames share one prompt, shown in both', async () => {
	const requests = new RequestManager({ chat: 'chat', grants, approvalTimeoutMs: 60_000 });
	const first = ask(requests, 'frame-a');
	const second = ask(requests, 'frame-b');
	await new Promise(resolve => setImmediate(resolve));
	const [shownToA] = (await requests.watch('frame-a')).prompts;
	const [shownToB] = (await requests.watch('frame-b')).prompts;
	assert.equal(shownToA.id, shownToB.id);

	await requests.answer(shownToA.id, { answer: 'deny' });
	await assert.rejects(first, /denied/);
	await assert.rejects(second, /denied/);
});

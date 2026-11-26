import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('./shell.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function shell() {
	const handlers = {};
	const messages = [];
	const boxes = new Map();
	class Element {
		constructor(link) {
			this.link = link;
		}
		closest() {
			return this.link;
		}
	}
	const parent = { postMessage: message => messages.push(message) };
	const context = {
		Element, URL, Map, Set, Promise, Object,
		window: {
			parent,
			addEventListener: (name, handler) => handlers[`window:${name}`] = handler,
		},
		document: {
			readyState: 'loading',
			addEventListener: (name, handler) => handlers[name] = handler,
			getElementById: id => boxes.get(id),
			createElement: () => ({}),
			body: { appendChild: box => boxes.set(box.id, box) },
		},
	};
	vm.runInNewContext(script, context);
	const click = (href, overrides = {}, download = false) => {
		const link = { href, getAttribute: () => href, hasAttribute: () => download };
		const event = {
			target: new Element(link),
			button: 0,
			defaultPrevented: false,
			preventDefault() { this.defaultPrevented = true; },
			...overrides,
		};
		return { event, done: handlers.click(event) };
	};
	const reply = message => handlers['window:message']({
		source: parent,
		data: { jsonrpc: '2.0', ...message },
	});
	return { click, reply, messages, boxes };
}

test('nested, dynamically inserted web links open through the host', async () => {
	const app = shell();
	const url = 'https://dev.azure.com/org/project/_git/repo/pullrequest/42';
	const { event, done } = app.click(url, { ctrlKey: true });
	assert.equal(event.defaultPrevented, true);
	const request = app.messages[0];
	assert.equal(request.method, 'ui/open-link');
	assert.equal(request.params.url, url);
	app.reply({ id: request.id, result: {} });
	await done;
	assert.equal(app.boxes.size, 0);
});

test('local navigation, downloads and app-handled clicks remain untouched', async () => {
	const app = shell();
	for (const [href, overrides, download] of [
		['#details', {}, false],
		['', {}, false],
		['mailto:user@example.com', {}, false],
		['https://example.com', { defaultPrevented: true }, false],
		['https://example.com', { button: 1 }, false],
		['https://example.com/file', {}, true],
		['https://example.com', { target: null }, false],
	]) {
		await app.click(href, overrides, download).done;
	}
	assert.equal(app.messages.length, 0);
});

test('host denial and protocol errors are shown and logged', async () => {
	for (const response of [
		{ result: { isError: true } },
		{ error: { message: 'Opening links is unavailable.' } },
	]) {
		const app = shell();
		const { done } = app.click('https://example.com');
		app.reply({ id: app.messages[0].id, ...response });
		await done;
		assert.match(app.boxes.get('morsel-error').textContent, /Couldn't open https:\/\/example.com/);
		assert.equal(app.messages[1].method, 'notifications/message');
		assert.equal(app.messages[1].params.level, 'error');
	}
});

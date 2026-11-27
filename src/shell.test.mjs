import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('./shell.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function shell(page) {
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
	class Observer {
		observe() {}
	}
	const parent = { postMessage: message => messages.push(message) };
	const context = {
		Element, URL, Map, Set, Promise, Object,
		MutationObserver: Observer,
		ResizeObserver: Observer,
		requestAnimationFrame: () => 0,
		setTimeout: () => 0,
		window: {
			parent,
			addEventListener: (name, handler) => handlers[`window:${name}`] = handler,
		},
		document: {
			readyState: 'loading',
			documentElement: {},
			addEventListener: (name, handler) => handlers[name] = handler,
			getElementById: id => boxes.get(id),
			createElement: () => ({}),
			body: { appendChild: box => boxes.set(box.id, box) },
		},
	};
	vm.runInNewContext(page ? script.replace('/* morsel */ null', JSON.stringify(page)) : script, context);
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
	return { click, reply, messages, boxes, ready: () => handlers.DOMContentLoaded() };
}

test("a Morsel's own page gives its title and loads it without waiting for the tool call", async () => {
	const app = shell({ id: 'AbCdEfGhIjKlMnOpQrStUv', title: 'Pink box' });
	app.ready();
	const initialize = app.messages[0];
	assert.equal(initialize.method, 'ui/initialize');
	assert.equal(initialize.params.appInfo.title, 'Pink box');
	app.reply({ id: initialize.id, result: {} });
	await new Promise(resolve => setImmediate(resolve));
	const load = app.messages.find(message => message.method === 'tools/call');
	assert.equal(load.params.name, 'morsel_version');
	assert.equal(load.params.arguments.morsel, 'AbCdEfGhIjKlMnOpQrStUv');
	assert.equal(load.params.arguments.version, 0);
});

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

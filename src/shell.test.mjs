import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('./shell.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const frameScript = html.match(/<script type="text\/plain" id="morsel-frame-script">([\s\S]*?)<\/script>/)[1];

const ID = 'AbCdEfGhIjKlMnOpQrStUv';
const tick = () => new Promise(resolve => setImmediate(resolve));
const toolText = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

class Node {
	constructor(tag, onAfter) {
		this.tag = tag;
		this.children = [];
		this.style = {};
		this.dataset = {};
		this.attributes = {};
		this.listeners = {};
		this.classList = { add() {} };
		this.onAfter = onAfter;
	}
	setAttribute(name, value) {
		this.attributes[name] = value;
	}
	append(...nodes) {
		this.children.push(...nodes);
	}
	addEventListener(name, handler) {
		this.listeners[name] = handler;
	}
	remove() {
		this.removed = true;
	}
	after(node) {
		this.onAfter(node);
	}
	find(tag, text) {
		for (const child of this.children) {
			if (child instanceof Node) {
				if (child.tag === tag && child.textContent === text) {
					return child;
				}
				const found = child.find(tag, text);
				if (found) {
					return found;
				}
			}
		}
	}
}

function shell(page) {
	const handlers = {};
	const messages = [];
	const boxes = new Map();
	const frames = [];
	const prompts = new Node('div', frame => frames.push(frame));
	class Observer {
		observe() {}
	}
	const parsed = {
		querySelectorAll: () => [],
		body: { append() {} },
		head: { prepend() {} },
		createElement: tag => new Node(tag),
		documentElement: { outerHTML: '<html></html>' },
	};
	const parent = { postMessage: message => messages.push(message) };
	const ids = { 'morsel-prompts': prompts, 'morsel-frame-script': { textContent: '' } };
	const context = {
		URL, Map, Set, Promise, Object, crypto,
		MutationObserver: Observer,
		ResizeObserver: Observer,
		DOMParser: class { parseFromString() { return parsed; } },
		getComputedStyle: () => ({ getPropertyValue: () => '', colorScheme: 'dark' }),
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
			getElementById: id => ids[id] ?? boxes.get(id),
			createElement: tag => {
				const node = new Node(tag);
				if (tag === 'iframe') {
					node.posted = [];
					node.contentWindow = { postMessage: message => node.posted.push(message) };
				}
				return node;
			},
			body: { appendChild: box => boxes.set(box.id, box) },
		},
	};
	vm.runInNewContext(page ? script.replace('/* morsel */ null', JSON.stringify(page)) : script, context);
	const reply = message => handlers['window:message']({ source: parent, data: { jsonrpc: '2.0', ...message } });
	const calls = name => messages.filter(message => message.method === 'tools/call' && message.params.name === name);
	const fromFrame = (data, source = frames.at(-1).contentWindow) => handlers['window:message']({ source, data });
	return { reply, calls, fromFrame, messages, boxes, frames, prompts, ready: () => handlers.DOMContentLoaded() };
}

// A Morsel's own page, connected to the host and showing the Morsel's first version.
async function shownMorsel() {
	const app = shell({ id: ID, title: 'Clock' });
	app.ready();
	app.reply({ id: app.messages[0].id, result: {} });
	await tick();
	app.reply({ id: app.calls('morsel_version')[0].id, result: toolText({ version: 1, title: 'Clock', html: '<p>tick</p>' }) });
	await tick();
	return app;
}

test("a Morsel's own page gives its title and loads it without waiting for the tool call", async () => {
	const app = shell({ id: ID, title: 'Pink box' });
	app.ready();
	const initialize = app.messages[0];
	assert.equal(initialize.method, 'ui/initialize');
	assert.equal(initialize.params.appInfo.title, 'Pink box');
	app.reply({ id: initialize.id, result: {} });
	await tick();
	const load = app.calls('morsel_version')[0];
	assert.equal(load.params.arguments.morsel, ID);
	assert.equal(load.params.arguments.version, 0);
});

test("the Morsel runs in a frame without the page's origin, and its request's prompt shows on the page", async () => {
	const app = await shownMorsel();
	const [frame] = app.frames;
	assert.match(frame.attributes.sandbox, /\ballow-scripts\b/);
	assert.doesNotMatch(frame.attributes.sandbox, /allow-same-origin/);

	app.fromFrame({ type: 'fetch', id: 7, url: 'http://example.com/data', method: 'GET', headers: { accept: 'text/plain' } });
	await tick();
	const fetch = app.calls('fetch')[0].params.arguments;
	assert.equal(fetch.url, 'http://example.com/data');
	assert.equal(fetch.from.morsel, ID);
	const check = app.calls('morsel_prompts')[0];
	assert.equal(check.params.arguments.caller, fetch.caller);
	assert.equal(check.params.arguments.wait, undefined);

	app.reply({ id: check.id, result: toolText({ version: 4, prompts: [{
		id: 'prompt-1',
		kind: 'web',
		verdict: 'ask',
		reason: "Plain http isn't encrypted, so it can only be allowed once.",
		display: { title: 'GET http://example.com/data' },
		scopes: [],
		from: { morsel: ID },
	}] }) });
	await tick();
	assert.equal(app.prompts.hidden, false);
	const [card] = app.prompts.children;
	assert.ok(card.find('div', 'GET http://example.com/data'));

	card.find('button', 'Allow once').listeners.click();
	const answer = app.calls('morsel_answer')[0];
	assert.equal(answer.params.arguments.prompt, 'prompt-1');
	assert.equal(answer.params.arguments.answer, 'once');
	app.reply({ id: answer.id, result: toolText('Answered.') });
	await tick();
	assert.equal(card.removed, true);
	assert.equal(app.prompts.hidden, true);
	const next = app.calls('morsel_prompts')[1].params.arguments;
	assert.equal(next.version, 4);
	assert.equal(next.wait, true);

	const response = { url: 'http://example.com/data', status: 200, statusText: 'OK', headers: [], body: 'aGk=' };
	app.reply({ id: app.calls('fetch')[0].id, result: toolText(response) });
	await tick();
	const fetched = frame.posted.find(message => message.type === 'fetched');
	assert.equal(fetched.id, 7);
	assert.equal(fetched.reply.body, 'aGk=');
});

test('links clicked in the frame open through the host, and failures are shown and logged', async () => {
	const app = await shownMorsel();
	app.fromFrame({ type: 'open-link', url: 'https://example.com/elsewhere' }, {});
	app.fromFrame({ type: 'open-link', url: 'mailto:user@example.com' });
	app.fromFrame({ type: 'open-link', url: 'https://example.com/page' });
	const opens = app.messages.filter(message => message.method === 'ui/open-link');
	assert.equal(opens.length, 1);
	assert.equal(opens[0].params.url, 'https://example.com/page');

	app.reply({ id: opens[0].id, error: { message: 'Opening links is unavailable.' } });
	await tick();
	assert.match(app.boxes.get('morsel-error').textContent, /Couldn't open https:\/\/example.com\/page/);
	const logged = app.messages.at(-1);
	assert.equal(logged.method, 'notifications/message');
	assert.equal(logged.params.level, 'error');
});

function frame() {
	const handlers = {};
	const sent = [];
	const parent = { postMessage: message => sent.push(message) };
	class Element {
		constructor(link) {
			this.link = link;
		}
		closest() {
			return this.link;
		}
	}
	const window = {
		parent,
		addEventListener: (name, handler) => handlers[`window:${name}`] = handler,
	};
	vm.runInNewContext(frameScript, {
		URL, Headers, Response, Uint8Array, atob, Map, Set, Promise, Object,
		ResizeObserver: class { observe() {} },
		requestAnimationFrame: () => 0,
		window,
		document: {
			addEventListener: (name, handler) => handlers[name] = handler,
			querySelector: () => null,
			documentElement: {},
		},
	});
	const click = (href, overrides = {}, download = false) => {
		const link = { href, getAttribute: () => href, hasAttribute: () => download };
		const event = {
			target: new Element(link),
			button: 0,
			defaultPrevented: false,
			preventDefault() { this.defaultPrevented = true; },
			...overrides,
		};
		handlers.click(event);
		return event;
	};
	const fromShell = data => handlers['window:message']({ source: parent, data });
	return { morsel: window.morsel, click, fromShell, sent: type => sent.filter(message => message.type === type) };
}

test("morsel.fetch in the frame goes through the page around it and resolves with a Response", async () => {
	const app = frame();
	const pending = app.morsel.fetch('https://example.com/data', { headers: { Accept: 'text/plain' } });
	const [request] = app.sent('fetch');
	assert.equal(request.url, 'https://example.com/data');
	assert.equal(request.method, 'GET');
	assert.equal(request.headers.accept, 'text/plain');
	app.fromShell({ type: 'fetched', id: request.id, reply: {
		url: 'https://example.com/data',
		status: 200,
		statusText: 'OK',
		headers: [['content-type', 'text/plain']],
		body: Buffer.from('hello').toString('base64'),
	} });
	const response = await pending;
	assert.equal(await response.text(), 'hello');
	assert.equal(response.url, 'https://example.com/data');

	const refused = app.morsel.fetch('https://example.com/other');
	app.fromShell({ type: 'fetched', id: app.sent('fetch')[1].id, error: 'The user denied the request to https://example.com/other.' });
	await assert.rejects(refused, /denied/);
});

test('web links clicked in the frame, even nested or inserted later, go to the page around it', () => {
	const app = frame();
	const url = 'https://dev.azure.com/org/project/_git/repo/pullrequest/42';
	const event = app.click(url, { ctrlKey: true });
	assert.equal(event.defaultPrevented, true);
	const [open] = app.sent('open-link');
	assert.equal(open.url, url);
});

test('local navigation, downloads and Morsel-handled clicks in the frame are left alone', () => {
	const app = frame();
	for (const [href, overrides, download] of [
		['#details', {}, false],
		['', {}, false],
		['mailto:user@example.com', {}, false],
		['https://example.com', { defaultPrevented: true }, false],
		['https://example.com', { button: 1 }, false],
		['https://example.com/file', {}, true],
		['https://example.com', { target: null }, false],
	]) {
		app.click(href, overrides, download);
	}
	assert.equal(app.sent('open-link').length, 0);
});

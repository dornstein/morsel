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
		this.style = { setProperty(name, value) { this[name] = value; } };
		this.dataset = {};
		this.attributes = {};
		this.listeners = {};
		const classes = new Set();
		this.classList = {
			add: name => classes.add(name),
			remove: name => classes.delete(name),
			toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
			contains: name => classes.has(name),
		};
		this.onAfter = onAfter;
	}
	setAttribute(name, value) {
		this.attributes[name] = value;
	}
	append(...nodes) {
		this.children.push(...nodes);
	}
	prepend(node) {
		this.children.unshift(node);
		this.onAfter?.(node);
	}
	replaceChildren(...nodes) {
		this.children = nodes;
	}
	addEventListener(name, handler) {
		this.listeners[name] = handler;
	}
	focus() {
		this.focused = true;
	}
	select() {
		this.selected = true;
	}
	contains(node) {
		return node === this || this.children.some(child => child instanceof Node && child.contains(node));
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
	findAll(tag, text) {
		return this.children.filter(child => child instanceof Node).flatMap(child => [
			...child.tag === tag && child.textContent === text ? [child] : [],
			...child.findAll(tag, text),
		]);
	}
	text() {
		return [this.textContent ?? '', ...this.children.map(child => child instanceof Node ? child.text() : String(child))].join(' ');
	}
}

function shell(page, { clipboard, copyCommand = () => false } = {}) {
	const handlers = {};
	const messages = [];
	const boxes = new Map();
	const frames = [];
	const prompts = new Node('div');
	const main = new Node('div', frame => frames.push(frame));
	const panel = new Node('div');
	panel.hidden = true;
	const bar = new Node('div');
	bar.classList.add('resting');
	bar.before = box => boxes.set(box.id, box);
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
	const timers = [];
	const ids = { 'morsel-prompts': prompts, 'morsel-main': main, 'morsel-panel': panel, 'morsel-bar': bar, 'morsel-frame-script': { textContent: '' } };
	const context = {
		URL, Map, Set, Promise, Object, crypto,
		navigator: { clipboard },
		MutationObserver: Observer,
		ResizeObserver: Observer,
		DOMParser: class { parseFromString() { return parsed; } },
		getComputedStyle: () => ({ getPropertyValue: () => '', colorScheme: 'dark' }),
		requestAnimationFrame: () => 0,
		setTimeout: callback => timers.push(callback),
		clearTimeout: id => {
			if (timers[id - 1]) {
				timers[id - 1] = () => {};
			}
		},
		window: {
			parent,
			addEventListener: (name, handler) => handlers[`window:${name}`] = handler,
		},
		document: {
			readyState: 'loading',
			documentElement: {},
			activeElement: undefined,
			focused: true,
			hasFocus() {
				return this.focused;
			},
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
			execCommand: copyCommand,
			body: { appendChild: box => boxes.set(box.id, box) },
		},
	};
	vm.runInNewContext(page ? script.replace('/* morsel */ null', JSON.stringify(page)) : script, context);
	const reply = message => handlers['window:message']({ source: parent, data: { jsonrpc: '2.0', ...message } });
	const calls = name => messages.filter(message => message.method === 'tools/call' && message.params.name === name);
	const fromFrame = (data, source = frames.at(-1).contentWindow) => handlers['window:message']({ source, data });
	return { reply, calls, fromFrame, messages, boxes, frames, prompts, main, panel, bar, timers, document: context.document, fire: (name, event = {}) => handlers[name](event), ready: () => handlers.DOMContentLoaded() };
}

// A Morsel's own page, connected to the host and showing the Morsel's first version.
async function shownMorsel(options) {
	const app = shell({ id: ID, title: 'Clock' }, options);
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

test('a page whose show tool refused says why, and stops running the Morsel and its updates', async () => {
	const app = await shownMorsel();
	const [frame] = app.frames;
	app.reply({ method: 'ui/notifications/tool-result', params: {
		isError: true,
		content: [{ type: 'text', text: 'Not shown again: the "Clock" Morsel is already in this chat.\nTo change it, call update_morsel.' }],
	} });
	assert.ok(frame.removed);
	const notice = app.boxes.get('morsel-error');
	assert.equal(notice.textContent, 'Not shown again: the "Clock" Morsel is already in this chat.');
	assert.ok(notice.classList.contains('refused'));

	app.reply({ id: app.calls('morsel_version')[1].id, result: toolText({ version: 2, title: 'Clock', html: '<p>tock</p>' }) });
	await tick();
	assert.equal(app.frames.length, 1);
	assert.equal(app.calls('morsel_version').length, 2);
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
	// The page looks once when the frame starts, and again for each request.
	const check = app.calls('morsel_watch')[0];
	assert.equal(check.params.arguments.caller, fetch.caller);
	assert.equal(check.params.arguments.morsel, ID);
	assert.equal(check.params.arguments.wait, undefined);

	const view = { version: 'v4', activity: [], approvals: [], prompts: [{
		id: 'prompt-1',
		kind: 'web',
		verdict: 'ask',
		reason: "Plain http isn't encrypted, so it can only be allowed once.",
		display: { title: 'GET http://example.com/data' },
		scopes: [],
		from: { morsel: ID },
	}] };
	app.reply({ id: check.id, result: toolText(view) });
	await tick();
	assert.equal(app.prompts.hidden, false);
	const [card] = app.prompts.children;
	assert.ok(card.find('div', 'GET http://example.com/data'));
	assert.equal(card.find('button', 'Allow Always'), undefined);
	app.reply({ id: app.calls('morsel_watch')[1].id, result: toolText(view) });
	await tick();

	card.find('button', 'Allow once').listeners.click();
	const answer = app.calls('morsel_answer')[0];
	assert.equal(answer.params.arguments.prompt, 'prompt-1');
	assert.equal(answer.params.arguments.answer, 'once');
	app.reply({ id: answer.id, result: toolText('Answered.') });
	await tick();
	assert.equal(card.removed, true);
	assert.equal(app.prompts.hidden, true);
	const next = app.calls('morsel_watch')[2].params.arguments;
	assert.equal(next.version, 'v4');
	assert.equal(next.wait, true);

	const response = { url: 'http://example.com/data', status: 200, statusText: 'OK', headers: [], body: 'aGk=' };
	app.reply({ id: app.calls('fetch')[0].id, result: toolText(response) });
	await tick();
	const fetched = frame.posted.find(message => message.type === 'fetched');
	assert.equal(fetched.id, 7);
	assert.equal(fetched.reply.body, 'aGk=');
});

const webScopes = [
	{ key: 'url:GET https://example.com/data', label: 'GET requests to https://example.com/data' },
	{ key: 'origin:https://example.com', label: 'Any request to https://example.com' },
	{ key: 'site:example.com', label: 'Any https request to example.com and its subdomains' },
];

async function promptedMorsel(options, prompt = {}) {
	const app = await shownMorsel(options);
	app.fromFrame({ type: 'fetch', id: 1, url: 'https://example.com/data' });
	await tick();
	app.reply({ id: app.calls('morsel_watch')[0].id, result: toolText({ version: 'v1', activity: [], approvals: [], prompts: [{
		id: 'prompt-1', kind: 'web', verdict: 'ask-sticky',
		display: { title: 'GET https://example.com/data' },
		scopes: webScopes, from: { morsel: ID }, ...prompt,
	}] }) });
	await tick();
	return app;
}

test('Allow Always discloses its scope, changes it without approval, and submits it explicitly', async () => {
	const app = await promptedMorsel();
	const [card] = app.prompts.children;
	const always = card.find('button', 'Allow Always');
	const toggle = card.find('button', '\u25be');
	const panel = card.children.find(node => node.className === 'scope-panel');
	const [scope, morsel, where] = panel.children.map(field => field.children[1]);
	assert.equal(panel.hidden, true);
	assert.match(always.title, /Any request to https:\/\/example.com.*this Morsel.*this chat/);
	toggle.listeners.click();
	assert.equal(panel.hidden, false);
	assert.equal(toggle.attributes['aria-expanded'], 'true');
	assert.equal(scope.focused, true);
	scope.value = webScopes[2].key;
	morsel.value = 'any';
	where.value = 'workspace';
	where.listeners.change();
	assert.match(always.title, /subdomains.*any Morsel.*this workspace/);
	assert.equal(app.calls('morsel_answer').length, 0);
	card.listeners.keydown({ key: 'Escape', preventDefault() {} });
	assert.equal(panel.hidden, true);
	assert.equal(toggle.focused, true);
	toggle.listeners.click();
	card.listeners.focusout({ relatedTarget: new Node('button') });
	assert.equal(panel.hidden, true);

	always.listeners.click();
	const answer = app.calls('morsel_answer')[0];
	assert.deepEqual(JSON.parse(JSON.stringify(answer.params.arguments)), {
		prompt: 'prompt-1', answer: 'remember', scope: webScopes[2].key, morsel: 'any', where: 'workspace',
	});
	assert.equal(scope.disabled, true);
	assert.equal(toggle.disabled, true);
	app.reply({ id: answer.id, error: { message: 'Could not save approval.' } });
	await tick();
	assert.equal(scope.disabled, false);
	assert.equal(always.disabled, false);
	assert.ok(card.find('div', 'Could not save approval.'));
});

test('every scope combination remains available, and unknown Morsels default explicitly to any', async () => {
	for (const scopeKey of webScopes.map(scope => scope.key)) {
		for (const morselValue of ['this', 'any']) {
			for (const whereValue of ['chat', 'workspace', 'everywhere']) {
				const app = await promptedMorsel();
				const [card] = app.prompts.children;
				const panel = card.children.find(node => node.className === 'scope-panel');
				const [scope, morsel, where] = panel.children.map(field => field.children[1]);
				scope.value = scopeKey;
				morsel.value = morselValue;
				where.value = whereValue;
				card.find('button', 'Allow Always').listeners.click();
				const answer = app.calls('morsel_answer')[0].params.arguments;
				assert.equal(answer.scope, scopeKey);
				assert.equal(answer.morsel, morselValue);
				assert.equal(answer.where, whereValue);
			}
		}
	}
	const app = await promptedMorsel(undefined, { from: {} });
	const [card] = app.prompts.children;
	assert.match(card.find('button', 'Allow Always').title, /any Morsel.*this chat/);
	const panel = card.children.find(node => node.className === 'scope-panel');
	const morsel = panel.children[1].children[1];
	assert.equal(morsel.children[0].disabled, true);
});

test('Copy uses the full URL without the method and exposes it in the trimmed target tooltip', async () => {
	const url = `https://example.com/data?query=${'long'.repeat(100)}`;
	const copied = [];
	const app = await promptedMorsel({ clipboard: { writeText: async text => copied.push(text) } }, {
		display: { title: `GET ${url}` },
	});
	const [card] = app.prompts.children;
	const target = card.find('div', `GET ${url}`);
	assert.equal(target.title, `GET ${url}`);
	assert.equal(target.className, 'target-text');
	const copy = card.find('button', 'Copy');
	await copy.listeners.click();
	assert.deepEqual(copied, [url]);
	assert.equal(copy.textContent, 'Copied');
	assert.equal(copy.disabled, false);
	assert.equal(app.calls('morsel_answer').length, 0);
});

test('clipboard refusal is explicit; hosts without Clipboard API use the user-activated copy command', async () => {
	const refused = await promptedMorsel({ clipboard: { writeText: async () => { throw new Error('Clipboard denied.'); } } });
	const [card] = refused.prompts.children;
	await card.find('button', 'Copy').listeners.click();
	assert.ok(card.find('div', "Couldn't copy the URL: Clipboard denied."));
	assert.equal(card.find('button', 'Copy').disabled, false);

	for (const available of [true, false]) {
		const commands = [];
		const app = await promptedMorsel({ copyCommand: command => { commands.push(command); return available; } });
		const [legacy] = app.prompts.children;
		const copy = legacy.find('button', 'Copy');
		await copy.listeners.click();
		assert.deepEqual(commands, ['copy']);
		const textarea = legacy.children.find(node => node.tag === 'textarea');
		assert.equal(textarea.value, 'https://example.com/data');
		assert.equal(textarea.selected, true);
		assert.equal(textarea.removed, true);
		assert.equal(copy.textContent, available ? 'Copied' : 'Copy');
		if (!available) {
			assert.ok(legacy.find('div', "Couldn't copy the URL: Clipboard access is unavailable."));
		}
	}
});

test("the bar below the Morsel switches between the Morsel, its approvals and a trace that follows changes while it shows", async () => {
	const app = await shownMorsel();
	// The bar's tabs are there from the start, so the page's height doesn't change later.
	assert.equal(app.bar.children.length, 3);
	app.fromFrame({ type: 'size', height: 120 });
	assert.equal(app.main.style['--morsel-height'], '120px');
	const time = new Date().toISOString();
	const view = { version: 'v1', prompts: [], activity: [
		{ kind: 'morsel', action: 'shown', status: 'shown', title: 'Clock', time },
		{ kind: 'web', chain: 'c1', what: 'GET https://time.example/now', status: 'ok', summary: 'HTTP 301 · 0 bytes', ms: 20, decision: 'You allowed it once', time },
		{ kind: 'web', chain: 'c1', what: 'GET https://time.example/now/', status: 'failed', ms: 30, detail: 'TLS handshake failed', time },
	], approvals: [
		{ id: 'own-1', label: 'Any request to https://time.example', where: 'this chat', own: true },
		{ id: 'any-1', label: 'Any https request to example.org', where: 'this workspace', own: false },
	] };
	app.reply({ id: app.calls('morsel_watch')[0].id, result: toolText(view) });
	await tick();
	const [morselTab, approvalsTab, traceTab] = app.bar.children;
	assert.deepEqual([morselTab, approvalsTab, traceTab].map(button => button.attributes['aria-selected']), ['true', 'false', 'false']);
	assert.equal(approvalsTab.children[0].textContent, '2');
	assert.equal(approvalsTab.children[0].hidden, false);
	assert.equal(traceTab.children[0].hidden, false);
	assert.equal(traceTab.attributes['aria-label'], 'Trace: the latest request was failed');
	assert.equal(app.panel.hidden, true);

	traceTab.listeners.click();
	await tick();
	assert.equal(traceTab.attributes['aria-selected'], 'true');
	assert.equal(app.main.classList.contains('viewing-panel'), true);
	assert.equal(app.panel.hidden, false);
	const [list] = app.panel.children;
	const [failed, redirect, shown] = list.children;
	assert.ok(failed.find('span', 'failed'));
	assert.ok(failed.find('div', 'GET https://time.example/now/'));
	assert.ok(failed.find('div', 'TLS handshake failed'));
	assert.ok(redirect.find('span', 'HTTP 301 · 0 bytes'));
	assert.ok(redirect.find('div', 'You allowed it once'));
	assert.match(shown.text(), /Morsel shown: .*Clock/);
	app.reply({ id: app.calls('morsel_watch')[1].id, result: toolText(view) });
	await tick();
	const follow = app.calls('morsel_watch')[2].params.arguments;
	assert.equal(follow.version, 'v1');
	assert.equal(follow.wait, true);

	app.bar.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
	assert.equal(approvalsTab.attributes['aria-selected'], 'true');
	assert.equal(approvalsTab.focused, true);
	assert.equal(approvalsTab.tabIndex, 0);
	assert.equal(traceTab.tabIndex, -1);
	assert.match(app.panel.text(), /Approvals for any Morsel are revoked on the Morsel canvas/);
	const revokes = app.panel.findAll('button', 'Revoke');
	assert.equal(revokes.length, 1);
	revokes[0].listeners.click();
	const call = app.calls('morsel_revoke')[0];
	assert.deepEqual(JSON.parse(JSON.stringify(call.params.arguments)), { morsel: ID, approval: 'own-1' });
	app.reply({ id: call.id, error: { message: 'Could not revoke.' } });
	await tick();
	assert.ok(app.panel.find('div', 'Could not revoke.'));
	assert.equal(revokes[0].disabled, false);

	morselTab.listeners.click();
	assert.equal(app.panel.hidden, true);
	assert.equal(app.main.classList.contains('viewing-panel'), false);
});

test("the page asks the frame for a picture after it starts, and saves only the PNG it asked for, for the version shown", async () => {
	const app = await shownMorsel();
	const [frame] = app.frames;
	const waiting = app.timers.length;
	app.fromFrame({ type: 'ready' });
	app.timers.slice(waiting).forEach(run => run());
	const ask = frame.posted.find(message => message.type === 'snapshot');
	assert.ok(ask?.id);

	app.fromFrame({ type: 'snapshot', id: 'guessed', image: 'data:image/png;base64,AAAA' });
	app.fromFrame({ type: 'snapshot', id: ask.id, image: 'data:image/png;base64,iVBO' });
	app.fromFrame({ type: 'snapshot', id: ask.id, image: 'data:image/png;base64,AAAA' });
	const saves = app.calls('morsel_thumbnail');
	assert.equal(saves.length, 1);
	assert.deepEqual(JSON.parse(JSON.stringify(saves[0].params.arguments)), { morsel: ID, version: 1, image: 'iVBO' });
});

test('the bar shows its tabs only while the Morsel is being used, or while a tab or focus holds them', async () => {
	const app = await shownMorsel();
	// Runs the timers set so far, once each.
	const wait = () => app.timers.forEach((run, at) => {
		app.timers[at] = () => {};
		run();
	});
	const resting = () => app.bar.classList.contains('resting');
	assert.equal(resting(), true);

	app.fromFrame({ type: 'activity' });
	assert.equal(resting(), false);
	wait();
	assert.equal(resting(), true);
	app.fire('pointermove');
	assert.equal(resting(), false);

	// Focus in the bar keeps it, but only while the page has focus: a browser doesn't always
	// say when focus leaves the page.
	app.document.activeElement = app.bar.children[1];
	wait();
	assert.equal(resting(), false);
	app.document.focused = false;
	wait();
	assert.equal(resting(), true);
	app.document.activeElement = undefined;
	app.document.focused = true;

	const traceTab = app.bar.children[2];
	traceTab.listeners.click();
	wait();
	assert.equal(resting(), false);
	wait();
	assert.equal(resting(), false);
	app.bar.children[0].listeners.click();
	wait();
	assert.equal(resting(), true);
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

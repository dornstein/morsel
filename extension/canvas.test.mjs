import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('./canvas.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

class Node {
	constructor(tag) {
		this.tag = tag;
		this.children = [];
		this.attributes = {};
		this.listeners = {};
		this.classList = { toggle() {} };
	}
	append(...nodes) { this.children.push(...nodes); }
	replaceChildren(...nodes) { this.children = nodes; }
	setAttribute(name, value) { this.attributes[name] = value; }
	addEventListener(name, handler) { this.listeners[name] = handler; }
	querySelector() { return null; }
	focus() { this.focused = true; }
	get tBodies() { return (this.bodies ??= [new Node('tbody')]); }
	insertRow() { const row = new Node('tr'); this.children.push(row); return row; }
	insertCell() { const cell = new Node('td'); this.children.push(cell); return cell; }
	contains(node) { return this === node || this.children.some(child => child.contains(node)); }
	async fire(type, event = {}) {
		if (!this.disabled) {
			await this.listeners[type]?.(event);
		}
	}
}

function canvas(post = async () => ({ ok: true })) {
	const nodes = new Map();
	const requests = [];
	const context = vm.createContext({
		location: { hash: '' },
		window: { addEventListener() {} },
		document: {
			createElement: tag => new Node(tag),
			getElementById: id => {
				if (!nodes.has(id)) { nodes.set(id, new Node('div')); }
				return nodes.get(id);
			},
			querySelector: () => new Node('a'),
		},
		setInterval() {},
		fetch: async (url, options) => {
			if (!options?.method) { return { ok: false }; }
			requests.push(url);
			return post(url);
		},
	});
	vm.runInContext(script, context);
	const parts = vm.runInContext(`makeCard('source')`, context);
	parts.card = { id: 'source', title: 'A long Morsel title', kept: false };
	context.parts = parts;
	const update = () => vm.runInContext('update(parts)', context);
	update();
	return { parts, requests, update, context, nodes };
}

test('only the explicit Clone button activates cloning, immediately left of Remove', async () => {
	const { parts, requests } = canvas();
	const rail = parts.node.children[0];
	assert.equal(rail.children[1], parts.clone);
	assert.equal(rail.children[2], parts.remove);
	assert.equal(parts.title.tag, 'div');
	assert.match(parts.clone.className, /\bicon\b/);
	assert.match(parts.clone.innerHTML, /^<svg [^>]*aria-hidden="true"/);
	assert.equal(parts.clone.attributes['aria-label'], 'Clone "A long Morsel title" into this chat');
	for (const target of [parts.node, parts.title, parts.picture]) {
		await target.fire('click');
		await target.fire('dblclick');
	}
	assert.deepEqual(requests, []);
	await parts.clone.fire('click');
	assert.deepEqual(requests, ['list/source/clone']);
});

test('Clone is unavailable during removal confirmation, an action, and pending cloning', async () => {
	let finish;
	const { parts, requests, update } = canvas(() => new Promise(resolve => { finish = resolve; }));
	await parts.remove.fire('click');
	assert.equal(parts.clone.disabled, true);
	await parts.clone.fire('click');
	assert.deepEqual(requests, []);
	await parts.confirm.children[1].fire('click');
	assert.equal(parts.clone.disabled, false);
	const action = parts.clone.fire('click');
	assert.equal(parts.clone.disabled, true);
	await parts.clone.fire('click');
	assert.equal(requests.length, 1);
	finish({ ok: true });
	await action;
	assert.equal(parts.clone.disabled, false);
	parts.card.clone = { status: 'cloning' };
	update();
	assert.equal(parts.clone.disabled, true);
	assert.equal(parts.status.textContent, 'Copilot is cloning it into this chat…');
});

test('a failed Clone shows the error and makes the explicit button available to retry', async () => {
	const { parts, requests } = canvas(async () => ({ ok: false, text: async () => 'Could not queue clone' }));
	await parts.clone.fire('click');
	assert.equal(parts.status.textContent, 'Could not queue clone');
	assert.equal(parts.clone.disabled, false);
	await parts.clone.fire('click');
	assert.equal(requests.length, 2);
});

test("the Watching page lists the chat's watches, and Stop ends one or shows why it couldn't", async () => {
	let answer = { ok: false, text: async () => 'Could not stop' };
	const { requests, context, nodes } = canvas(async () => answer);
	const show = watches => {
		context.state = { watches };
		vm.runInContext('renderWatches(state)', context);
	};
	show([{ id: 'w/1', title: 'Notes', path: 'C:\\notes' }]);
	const table = nodes.get('watches-table');
	assert.equal(nodes.get('watches-empty').hidden, true);
	assert.equal(table.hidden, false);
	const [row] = table.tBodies[0].children;
	assert.deepEqual(row.children.slice(0, 2).map(td => td.textContent), ['C:\\notes', 'Notes']);
	const [stop, error] = row.children[2].children;
	await stop.fire('click');
	assert.deepEqual(requests, ['watches/w%2F1/stop']);
	assert.equal(error.textContent, 'Could not stop');
	assert.equal(stop.disabled, false);

	answer = { ok: true };
	await stop.fire('click');
	assert.equal(requests.length, 2);
	show([]);
	assert.equal(nodes.get('watches-empty').hidden, false);
	assert.equal(table.hidden, true);
	assert.deepEqual(table.tBodies[0].children, []);
});

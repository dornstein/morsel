import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startMorselServer } from './server.js';

// A stand-in for the Morsel extension's answers, for one chat. It records each request.
function fakeExtension() {
	const stored = new Map();
	const requests = [];
	let count = 0;
	const ask = async (request, signal) => {
		requests.push({ ...request, signal });
		const brief = id => ({ id, ...stored.get(id) });
		switch (request.op) {
			case 'create': {
				const id = `morsel-${++count}`;
				stored.set(id, { title: request.title, version: 1 });
				return brief(id);
			}
			case 'show':
			case 'info':
				return brief(request.morsel);
			case 'update': {
				const morsel = stored.get(request.morsel);
				Object.assign(morsel, { title: request.title ?? morsel.title, version: morsel.version + 1 });
				return brief(request.morsel);
			}
			case 'version':
				await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
				break;
			default:
				throw new Error(`Not faked: ${request.op}`);
		}
	};
	return { ask, requests };
}

const servers = [];
after(() => Promise.all(servers.map(server => server.close())));

async function start() {
	const extension = fakeExtension();
	const server = await startMorselServer({ ask: extension.ask });
	servers.push(server);
	return { ...extension, server };
}

// Connects like a chat's runtime. `era` is 'legacy' for the 2025 protocol, or undefined to let
// the client find the newest protocol the server speaks. Resolves `changed` with the tool list
// each time the server says the tools changed.
async function connect(server, era) {
	const changes = [];
	let waiting;
	const client = new Client({ name: 'test', version: '1.0.0' }, {
		listChanged: {
			tools: {
				onChanged: (error, tools) => {
					changes.push(error ?? tools);
					waiting?.();
				},
			},
		},
	});
	const transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } });
	await client.connect(transport, era ? { prior: { kind: era } } : undefined);
	servers.push({ close: () => client.close() });
	const nextChange = async () => {
		const seen = changes.length;
		await new Promise((resolve, reject) => {
			waiting = () => changes.length > seen && resolve();
			setTimeout(() => reject(new Error('The server never said the tools changed.')), 5_000);
		});
		return changes.at(-1);
	};
	return { client, nextChange };
}

const text = result => result.content.map(part => part.text).join('\n');

test('only a client with the secret token, asking for this computer by name, can use the server', async () => {
	const { server } = await start();
	const { port } = new URL(server.url);
	const post = (headers) => new Promise((resolve, reject) => {
		const request = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, response => {
			response.resume();
			resolve(response.statusCode);
		});
		request.on('error', reject);
		request.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }));
	});
	assert.equal(await post({}), 401);
	assert.equal(await post({ Authorization: 'Bearer wrong' }), 401);
	assert.equal(await post({ ...server.headers, Host: 'attacker.example' }), 403);
	assert.notEqual(await post(server.headers), 401);
});

for (const era of [undefined, 'legacy']) {
	test(`a client ${era ? 'of the 2025 protocol ' : ''}finds, shows and renames a new Morsel's show tool`, async () => {
		const { server, requests } = await start();
		const { client, nextChange } = await connect(server, era);
		const names = (await client.listTools()).tools.map(tool => tool.name);
		assert.ok(['create_morsel', 'update_morsel', 'read_morsel', 'list_morsels', 'morsel_activity'].every(name => names.includes(name)));
		assert.ok(!names.some(name => name.startsWith('show_morsel_')));

		const changed = nextChange();
		const created = await client.callTool({ name: 'create_morsel', arguments: { title: 'Countdown', html: '<p>10</p>' } });
		assert.match(text(created), /call show_morsel_morsel-1 now/);
		const show = (await changed).find(tool => tool.name === 'show_morsel_morsel-1');
		assert.equal(show?.title, 'Countdown');
		assert.equal(show._meta?.ui?.resourceUri, 'ui://morsel/morsel-1');

		const shown = await client.callTool({ name: 'show_morsel_morsel-1', arguments: {} });
		assert.equal(shown.isError, undefined);
		assert.deepEqual(requests.filter(each => each.op === 'show').map(each => each.morsel), ['morsel-1']);

		const page = await client.readResource({ uri: 'ui://morsel/morsel-1' });
		assert.match(page.contents[0].text, /"id":"morsel-1","title":"Countdown"/);

		const renamed = nextChange();
		await client.callTool({ name: 'update_morsel', arguments: { morsel: 'morsel-1', title: 'Launch countdown' } });
		assert.equal((await renamed).find(tool => tool.name === 'show_morsel_morsel-1')?.title, 'Launch countdown');
	});
}

test('a tool call stops when the client\'s connection for it closes', async () => {
	const { server, requests } = await start();
	const { client } = await connect(server);
	const call = client.callTool({ name: 'morsel_version', arguments: { morsel: 'morsel-1', version: 1, wait: true } });
	while (!requests.some(each => each.op === 'version')) {
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	await client.close();
	await assert.rejects(call);
	const { signal } = requests.find(each => each.op === 'version');
	for (let tries = 0; !signal.aborted && tries < 100; tries++) {
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	assert.equal(signal.aborted, true);
});

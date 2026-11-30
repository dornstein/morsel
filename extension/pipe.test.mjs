import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { connectWhenListening, listenWhenFree, pipeName } from './pipe.mjs';

const folder = await mkdtemp(path.join(tmpdir(), 'morsel-pipe-'));
after(() => rm(folder, { recursive: true, force: true }));

let chats = 0;
const newPipe = () => pipeName(`test-${process.pid}-${++chats}`, folder);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// A copy of the extension: answers each connection with its name.
const copy = name => net.createServer(socket => socket.end(name));
const close = server => new Promise(resolve => server.close(resolve));

async function ask(pipe, options) {
	const socket = await connectWhenListening(pipe, options);
	let reply = '';
	socket.setEncoding('utf8');
	socket.on('data', chunk => reply += chunk);
	await new Promise(resolve => socket.on('end', resolve));
	return reply;
}

test('a second copy takes the chat\'s pipe over once the first copy exits', async () => {
	const pipe = newPipe();
	const first = copy('first');
	const second = copy('second');
	await listenWhenFree(first, pipe);
	let taken = false;
	const waiting = listenWhenFree(second, pipe, { retryMs: 20 }).then(() => taken = true);
	await delay(100);
	assert.equal(taken, false);
	assert.equal(await ask(pipe), 'first');
	await close(first);
	await waiting;
	assert.equal(await ask(pipe), 'second');
	await close(second);
});

test('the server waits for a copy to listen on the chat\'s pipe, then gives up', async () => {
	const pipe = newPipe();
	const asking = ask(pipe, { retryMs: 20 });
	await delay(100);
	const late = copy('late');
	await listenWhenFree(late, pipe);
	assert.equal(await asking, 'late');
	await close(late);
	await assert.rejects(connectWhenListening(newPipe(), { waitMs: 100, retryMs: 20 }), { code: 'ENOENT' });
});

test('waiting for the pipe stops when the request is cancelled', async () => {
	const cancel = new AbortController();
	const asking = connectWhenListening(newPipe(), { retryMs: 20, signal: cancel.signal });
	await delay(50);
	cancel.abort(new Error('cancelled'));
	await assert.rejects(asking, { message: 'cancelled' });
});

test('a socket file left by a copy that stopped without closing it is replaced', { skip: process.platform === 'win32' }, async () => {
	const pipe = newPipe();
	await writeFile(pipe, '');
	const server = copy('fresh');
	await listenWhenFree(server, pipe, { retryMs: 20 });
	assert.equal(await ask(pipe), 'fresh');
	await close(server);
});

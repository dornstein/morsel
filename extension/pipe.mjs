// The pipe between the Morsel extension and the Morsel server it starts for a chat. It's named
// after the chat, not the copy of the extension, so the server reaches whichever copy is running:
// some hosts start two copies of a plugin for one chat, or restart extensions without restarting
// the server, which keeps the pipe name it was started with.
import { rm } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

const RETRY_MS = 250;
const CONNECT_WAIT_MS = 10_000;
const WAITING = new Set(['ENOENT', 'ECONNREFUSED']);

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// The pipe for the chat `chat`. On Unix it's a socket file in `folder`, which should be one only
// this user can write to, so no one else can take the name first.
export function pipeName(chat, folder) {
	const name = `morsel-${String(chat).replace(/[^\w-]/g, '')}`;
	return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(folder, `${name}.sock`);
}

// Listens on `pipe` with `server`. While another copy of the extension holds the pipe, tries again
// until that copy exits. On Unix, replaces a socket file left by a copy that stopped without
// closing it.
export async function listenWhenFree(server, pipe, { retryMs = RETRY_MS } = {}) {
	for (;;) {
		try {
			await new Promise((resolve, reject) => {
				server.once('error', reject);
				server.listen(pipe, () => {
					server.off('error', reject);
					resolve();
				});
			});
			return;
		} catch (error) {
			if (error.code !== 'EADDRINUSE') {
				throw error;
			}
		}
		if (process.platform !== 'win32' && await refused(pipe)) {
			await rm(pipe, { force: true });
		} else {
			await delay(retryMs);
		}
	}
}

function refused(pipe) {
	return new Promise(resolve => {
		const socket = net.connect(pipe);
		socket.once('connect', () => {
			socket.destroy();
			resolve(false);
		});
		socket.once('error', error => resolve(error.code === 'ECONNREFUSED'));
	});
}

// Connects to `pipe`, waiting up to `waitMs` while no copy of the extension listens on it, such as
// while one copy hands over to another. Rejects with the last connection error, or when `signal`
// aborts.
export function connectWhenListening(pipe, { waitMs = CONNECT_WAIT_MS, retryMs = RETRY_MS, signal } = {}) {
	const end = Date.now() + waitMs;
	return new Promise((resolve, reject) => {
		let timer;
		let socket;
		const onAbort = () => {
			clearTimeout(timer);
			socket?.destroy();
			reject(signal.reason ?? new Error('Aborted'));
		};
		const attempt = () => {
			socket = net.connect(pipe);
			const onError = error => {
				if (WAITING.has(error.code) && Date.now() + retryMs < end && !signal?.aborted) {
					timer = setTimeout(attempt, retryMs);
				} else {
					signal?.removeEventListener('abort', onAbort);
					reject(error);
				}
			};
			socket.once('error', onError);
			socket.once('connect', () => {
				signal?.removeEventListener('abort', onAbort);
				socket.off('error', onError);
				resolve(socket);
			});
		};
		if (signal?.aborted) {
			reject(signal.reason ?? new Error('Aborted'));
			return;
		}
		signal?.addEventListener('abort', onAbort, { once: true });
		attempt();
	});
}

// Morsel's approval broker. The Morsel MCP server sends it requests from Morsels, and it
// runs them with vscode.lm.invokeTool, so VS Code applies each tool's normal approval.
// Keep this file thin: updating an installed extension needs a window reload, while the
// MCP server restarts with every chat.
const vscode = require('vscode');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

// Every VS Code window runs its own broker and lists it here. The MCP server sends each
// request to the window that was focused most recently.
const REGISTRY_DIR = path.join(os.tmpdir(), 'morsel-broker');

function activate(context) {
	const id = crypto.randomUUID();
	const pipe = process.platform === 'win32'
		? `\\\\.\\pipe\\morsel-broker-${id}`
		: path.join(os.tmpdir(), `morsel-broker-${id}.sock`);
	const entryFile = path.join(REGISTRY_DIR, `${id}.json`);
	let focusedAt = vscode.window.state.focused ? Date.now() : 0;
	let listening = false;
	const writeEntry = () => {
		if (listening) {
			fs.writeFileSync(entryFile, JSON.stringify({ pipe, focusedAt }));
		}
	};

	fs.mkdirSync(REGISTRY_DIR, { recursive: true });
	const server = net.createServer(serve);
	server.listen(pipe, () => {
		listening = true;
		writeEntry();
	});

	context.subscriptions.push(
		vscode.window.onDidChangeWindowState(state => {
			if (state.focused) {
				focusedAt = Date.now();
				writeEntry();
			}
		}),
		{
			dispose() {
				server.close();
				fs.rmSync(entryFile, { force: true });
			},
		},
	);
}

// One request per connection: a line of JSON in, a line of JSON out. Closing the
// connection early cancels the request.
function serve(socket) {
	const cancellation = new vscode.CancellationTokenSource();
	let buffer = '';
	let started = false;
	socket.setEncoding('utf8');
	socket.on('error', () => { });
	socket.on('close', () => cancellation.cancel());
	socket.on('data', async chunk => {
		buffer += chunk;
		const newline = buffer.indexOf('\n');
		if (started || newline < 0) {
			return;
		}
		started = true;
		let reply;
		try {
			reply = { result: await handle(JSON.parse(buffer.slice(0, newline)), cancellation.token) };
		} catch (error) {
			reply = { error: { name: error?.name ?? 'Error', message: error?.message ?? String(error) } };
		}
		if (!socket.destroyed) {
			socket.end(JSON.stringify(reply) + '\n');
		}
	});
}

async function handle(request, token) {
	switch (request.op) {
		case 'list':
			return vscode.lm.tools.map(({ name, description, inputSchema, tags }) => ({ name, description, inputSchema, tags }));
		case 'invoke': {
			const result = await vscode.lm.invokeTool(request.tool, { input: request.input ?? {}, toolInvocationToken: undefined }, token);
			return result.content.map(toPlainPart);
		}
		default:
			throw new Error(`Unknown Morsel broker request: ${request.op}`);
	}
}

function toPlainPart(part) {
	if (part instanceof vscode.LanguageModelTextPart) {
		return { type: 'text', text: part.value };
	}
	if (vscode.LanguageModelDataPart && part instanceof vscode.LanguageModelDataPart) {
		return { type: 'data', mimeType: part.mimeType, base64: Buffer.from(part.data).toString('base64') };
	}
	if (part instanceof vscode.LanguageModelPromptTsxPart) {
		return { type: 'promptTsx', value: part.value };
	}
	return { type: 'unknown' };
}

module.exports = { activate };

// Checks the built Morsel extension (npm run build) in each Copilot host installed on this
// computer: VS Code, VS Code Insiders and the GitHub Copilot app. For each, it starts the host's
// own Copilot runtime and launches extensions the way the host does, with Morsel in a temporary
// Copilot folder and data folder. The chat is set up like a busy one: one of its MCP servers is
// slow, so the chat's servers are still starting when Morsel joins. Then it checks that a chat gets
// Morsel's tools, can create a Morsel, picks up its new show tool, can show it, and can read its
// page as an inline app would; and that Morsel kept its server in the chat without errors.
//
//   npm run test:hosts [-- <host name>...]
//
// It doesn't call a model or need a GitHub sign-in. Hosts that aren't installed are skipped.
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const built = path.join(root, 'dist', 'morsel');
const SERVER = 'morsel';
const CONNECT_MS = 60_000;
const TOOLS_CHANGED_MS = 15_000;
const SLOW_MS = 8_000;

const exists = file => stat(file).then(() => true, () => false);

// An MCP server that never answers: it closes each connection after SLOW_MS.
function slowServer() {
	const sockets = new Set();
	const server = net.createServer(socket => {
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => {});
		setTimeout(() => socket.destroy(), SLOW_MS).unref();
	});
	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve({
			url: `http://127.0.0.1:${server.address().port}/mcp`,
			close: () => {
				for (const socket of sockets) {
					socket.destroy();
				}
				server.close();
			},
		}));
	});
}

// The log of Morsel's extension in a temporary Copilot folder.
async function morselLog(home) {
	let found = '';
	for (const log of (await readdir(path.join(home, 'logs')).catch(() => [])).filter(name => name.startsWith('process-'))) {
		const text = await readFile(path.join(home, 'logs', log), 'utf8').catch(() => '');
		if (text.includes('extensions\\morsel\\extension.mjs') || text.includes('extensions/morsel/extension.mjs')) {
			found += text;
		}
	}
	return found;
}

async function newestFolder(folder, test) {
	const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
	const found = [];
	for (const entry of entries.filter(each => each.isDirectory())) {
		const full = path.join(folder, entry.name);
		if (await test(full)) {
			found.push({ full, modified: (await stat(full)).mtimeMs });
		}
	}
	return found.sort((a, b) => b.modified - a.modified)[0]?.full;
}

// A VS Code install's Copilot SDK package: the runtime, the SDK and the extension bootstrap. VS
// Code's agent host runs each extension's bootstrap with the editor's own runtime.
async function vscode(name, installs, exe) {
	for (const install of installs) {
		const version = await newestFolder(install, folder => exists(path.join(folder, 'resources', 'app')));
		if (!version) {
			continue;
		}
		const unpacked = path.join(version, 'resources', 'app', 'node_modules.asar.unpacked');
		for (const scope of ['@microsoft', '@github']) {
			const sdkPackage = path.join(unpacked, scope, `copilot-sdk-${process.platform}-${process.arch}`);
			if (await exists(path.join(sdkPackage, 'copilot-sdk', 'index.js'))) {
				const executable = path.join(install, exe);
				return {
					name,
					sdk: path.join(sdkPackage, 'copilot-sdk'),
					runtime: path.join(sdkPackage, 'prebuilds', `${process.platform}-${process.arch}`, 'copilot-runtime.exe'),
					launch: extension => ({
						executable,
						args: [path.join(sdkPackage, 'preloads', 'extension_bootstrap.mjs')],
						env: { EXTENSION_PATH: extension, ELECTRON_RUN_AS_NODE: '1' },
					}),
				};
			}
		}
	}
}

// The GitHub Copilot app runs its runtime and extensions from the Copilot CLI it keeps up to date.
async function copilotApp() {
	const local = process.env.LOCALAPPDATA ?? '';
	const sdk = path.join(local, 'Programs', 'GitHub Copilot', 'copilot-sdk');
	const cli = await newestFolder(path.join(local, 'copilot-sdk', 'cli'), folder => exists(path.join(folder, 'copilot-runtime.exe')));
	if (!cli || !await exists(path.join(sdk, 'index.js'))) {
		return undefined;
	}
	return {
		name: 'GitHub Copilot app',
		sdk,
		runtime: path.join(cli, 'copilot-runtime.exe'),
		launch: extension => ({
			executable: path.join(cli, 'copilot.exe'),
			args: ['extension_bootstrap.mjs'],
			env: { EXTENSION_PATH: extension },
		}),
	};
}

async function findHosts() {
	if (process.platform !== 'win32') {
		throw new Error('The host checks find hosts in their Windows install folders only.');
	}
	const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
	const programs = path.join(process.env.LOCALAPPDATA ?? '', 'Programs');
	return [
		await vscode('VS Code', [path.join(programFiles, 'Microsoft VS Code'), path.join(programs, 'Microsoft VS Code')], 'Code.exe'),
		await vscode('VS Code Insiders', [path.join(programs, 'Microsoft VS Code Insiders'), path.join(programFiles, 'Microsoft VS Code Insiders')], 'Code - Insiders.exe'),
		await copilotApp(),
	];
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(what, ms, check) {
	for (const end = Date.now() + ms; ;) {
		const found = await check();
		if (found) {
			return found;
		}
		if (Date.now() > end) {
			throw new Error(`Timed out waiting for ${what}.`);
		}
		await delay(500);
	}
}

const resultText = result => (result?.content ?? result?.result?.content ?? [])
	.map(part => part.text ?? '').join('\n') || JSON.stringify(result);

// Runs the checks in one host. Each step's outcome goes in `steps`; the first failure ends them.
async function check(host) {
	const steps = [];
	const step = async (name, run) => {
		const started = Date.now();
		try {
			const detail = await run();
			steps.push({ name, ok: true, detail, ms: Date.now() - started });
			return detail;
		} catch (error) {
			steps.push({ name, ok: false, detail: error.message, ms: Date.now() - started });
			throw error;
		}
	};
	const scratch = await mkdtemp(path.join(os.tmpdir(), 'morsel-host-'));
	const home = path.join(scratch, 'copilot');
	const work = path.join(scratch, 'work');
	const data = path.join(scratch, 'morsel-data');
	await cp(built, path.join(home, 'extensions', 'morsel'), { recursive: true });
	await cp(path.join(root, 'README.md'), path.join(work, 'README.md'));
	const slow = await slowServer();
	await writeFile(path.join(home, 'mcp-config.json'), JSON.stringify({ mcpServers: { slow: { type: 'http', url: slow.url, tools: ['*'] } } }));
	const { CopilotClient, RuntimeConnection, approveAll } = await import(pathToFileURL(path.join(host.sdk, 'index.js')).href);
	const runtimeEnv = { ...process.env, COPILOT_HOME: home, COPILOT_MCP_APPS: 'true' };
	const connection = RuntimeConnection.forSpawnedStdio({ path: host.runtime, baseDirectory: home, env: runtimeEnv });
	const client = new CopilotClient({
		mode: 'coding-agent',
		connection,
		baseDirectory: home,
		logLevel: 'info',
		extensionLaunchProvider: {
			resolve: ({ modulePath, source }) => {
				if (source === 'session') {
					return {};
				}
				const launch = host.launch(modulePath);
				return { launch: { ...launch, env: { ...launch.env, MORSEL_DATA_FOLDER: data } } };
			},
		},
	});
	let session;
	try {
		await step('start the runtime', () => client.start?.());
		session = await step('open a chat with extensions and MCP Apps', () => client.createSession({
			workingDirectory: work,
			requestExtensions: true,
			extensionSdkPath: host.sdk,
			enableMcpApps: true,
			onPermissionRequest: approveAll,
		}));
		// listConfigured doesn't start or wait for servers, so checking doesn't keep the slow one busy.
		await step('Morsel\'s server connects', async () => {
			let last = 'missing';
			try {
				return await until('Morsel\'s server', CONNECT_MS, async () => {
					const { servers = [] } = await session.rpc.mcp.listConfigured();
					const live = servers.find(each => each.name === SERVER)?.live;
					last = live ? `${live.status}${live.error ? ` (${live.error})` : ''}` : 'missing';
					return live?.status === 'connected' && live.status;
				});
			} catch (error) {
				throw new Error(`${error.message} Its status was ${last}.`);
			}
		});
		const toolNames = async () => {
			const listed = await session.rpc.mcp.listTools({ serverName: SERVER });
			return (listed.tools ?? listed).map(tool => tool.name);
		};
		await step('the chat has create_morsel', async () => {
			const names = await toolNames();
			if (!names.includes('create_morsel')) {
				throw new Error(`Tools: ${names.join(', ')}`);
			}
			return `${names.length} tools`;
		});
		// Pages call tools through mcp.apps, naming the server of the page they're in. The model's
		// calls go through mcp.callTool.
		const appsCall = (toolName, args) => session.rpc.mcp.apps.callTool({ serverName: SERVER, originServerName: SERVER, toolName, arguments: args });
		const callTool = async (toolName, args) => {
			const result = await session.rpc.mcp.callTool({ serverName: SERVER, toolName, arguments: args });
			if (result?.isError || result?.result?.isError) {
				throw new Error(resultText(result));
			}
			return resultText(result);
		};
		const id = await step('create_morsel creates a Morsel', async () => {
			const text = await callTool('create_morsel', { title: 'Host check', html: '<p>Hello from the host check</p>' });
			const found = text.match(/\(ID ([\w-]{22})\)/)?.[1];
			if (!found) {
				throw new Error(text);
			}
			return found;
		});
		await step('the runtime picks up its show tool', () => until('the show tool', TOOLS_CHANGED_MS, async () => (await toolNames()).includes(`show_morsel_${id}`) && `show_morsel_${id}`));
		await step('its show tool shows it', () => callTool(`show_morsel_${id}`, {}));
		await step('its page loads as an inline app', async () => {
			const read = await session.rpc.mcp.apps.readResource({ serverName: SERVER, originServerName: SERVER, uri: `ui://morsel/${id}` });
			const page = read.contents?.[0]?.text ?? '';
			if (!page.includes(`"id":"${id}"`)) {
				throw new Error(`The page doesn't name the Morsel: ${page.slice(0, 200)}`);
			}
			return `${page.length} characters`;
		});
		await step('the page can load the Morsel\'s version', async () => {
			const result = await appsCall('morsel_version', { morsel: id, version: 0 });
			const latest = JSON.parse(resultText(result));
			if (latest.version !== 1 || !latest.html?.includes('Hello from the host check')) {
				throw new Error(resultText(result));
			}
			return `version ${latest.version}`;
		});
		await step('Morsel kept its server without errors', async () => {
			const lines = (await morselLog(home)).split('\n').filter(line => line.startsWith('[morsel] '));
			const failed = lines.filter(line => line.includes('Couldn\'t'));
			if (failed.length) {
				throw new Error(failed.join(' | '));
			}
			return lines.map(line => line.slice('[morsel] '.length).trim()).join(' | ') || 'it didn\'t need to';
		});
	} catch {
		// The failed step is recorded; show the extension's log to explain it.
		const log = await morselLog(home);
		if (log) {
			steps.at(-1).log = log.split('\n').slice(-25).join('\n');
		}
	} finally {
		await session?.disconnect?.().catch(() => {});
		await client.stop?.().catch(() => {});
		slow.close();
		await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
	}
	return steps;
}

const wanted = process.argv.slice(2).map(name => name.toLowerCase());
if (!await exists(path.join(built, 'extension.mjs'))) {
	console.error('Build Morsel first: npm run build');
	process.exit(1);
}
let failures = 0;
for (const host of await findHosts()) {
	if (!host) {
		continue;
	}
	if (wanted.length && !wanted.some(name => host.name.toLowerCase().includes(name))) {
		continue;
	}
	console.log(`\n${host.name}  (${host.runtime})`);
	const steps = await check(host).catch(error => [{ name: 'run the checks', ok: false, detail: error.stack ?? error.message }]);
	for (const { name, ok, detail, ms, log } of steps) {
		console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ms !== undefined ? ` (${ms} ms)` : ''}${detail && (!ok || typeof detail === 'string') ? `: ${String(detail).split('\n')[0]}` : ''}`);
		if (log) {
			console.log(log.replace(/^/gm, '       | '));
		}
	}
	if (!steps.length || steps.some(each => !each.ok)) {
		failures++;
	}
}
process.exitCode = failures ? 1 : 0;

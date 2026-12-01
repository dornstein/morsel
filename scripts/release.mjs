// Releases Morsel. It tests and builds Morsel, commits the built plugin to plugin/ on main and
// pushes it (people install it as morsel@morsel from the repository's marketplace), then opens a
// PR with auto-merge on that copies the same build to plugins/morsel/ in Agency's playground.
//
//   npm run release [-- <version | patch | minor | major>] [--dry-run] [--playground-only]
//
// The version defaults to the next patch version. --dry-run builds and checks access but changes
// nothing. --playground-only publishes the committed plugin/ folder again, to retry a release
// whose playground step failed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const builtPlugin = path.join(root, 'dist', 'plugin');
const committedPlugin = path.join(root, 'plugin');
const CATALOG = '.github/plugin/marketplace.json';
// The playground copy also gets Agency's metadata and the owners of its folder.
const agencyFiles = path.join(root, 'agency');
const WORK_ACCOUNT = 'davidorn_microsoft';
const PLAYGROUND = 'agency-microsoft/playground';
const PLAYGROUND_FOLDER = 'plugins/morsel';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const playgroundOnly = args.includes('--playground-only');
const versionArg = args.find((arg) => !arg.startsWith('--')) ?? 'patch';

function run(command, commandArgs, options = {}) {
	return execFileSync(command, commandArgs, {
		cwd: root,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'inherit'],
		...options,
	}).trim();
}

function fail(message) {
	console.error(message);
	process.exit(1);
}

function nextVersion(current, request) {
	if (/^\d+\.\d+\.\d+$/.test(request)) return request;
	const [major, minor, patch] = current.split('.').map(Number);
	if (request === 'major') return `${major + 1}.0.0`;
	if (request === 'minor') return `${major}.${minor + 1}.0`;
	if (request === 'patch') return `${major}.${minor}.${patch + 1}`;
	fail(`Unknown version "${request}". Use a version such as 1.2.3, or patch, minor or major.`);
}

async function readJson(file) {
	return JSON.parse(await readFile(path.join(root, file), 'utf8'));
}

async function writeJson(file, value) {
	await writeFile(path.join(root, file), `${JSON.stringify(value, null, 2)}\n`);
}

async function setVersion(version) {
	const pkg = await readJson('package.json');
	pkg.version = version;
	await writeJson('package.json', pkg);
	const lock = await readJson('package-lock.json');
	lock.version = version;
	lock.packages[''].version = version;
	await writeJson('package-lock.json', lock);
	const catalog = await readJson(CATALOG);
	const entry = catalog.plugins.find((plugin) => plugin.name === pkg.name);
	entry.version = version;
	entry.description = pkg.description;
	await writeJson(CATALOG, catalog);
}

// Tests, builds and commits the plugin to plugin/ on main, then pushes it.
async function releaseToGitHub() {
	if (run('git', ['branch', '--show-current']) !== 'main') fail('Release from the main branch.');
	const problems = [];
	if (run('git', ['status', '--porcelain'])) problems.push('There are uncommitted changes.');
	run('git', ['fetch', 'origin', 'main']);
	if (run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', 'origin/main'])) {
		problems.push('main differs from origin/main; pull or push first.');
	}
	if (problems.length && !dryRun) fail(problems.join('\n'));
	for (const problem of problems) console.warn(`${problem} (Ignored for a dry run.)`);

	console.log('Running tests');
	execFileSync(process.execPath, ['--test', 'extension/*.test.mjs', 'src/*.test.mjs'], {
		cwd: root,
		stdio: 'inherit',
	});
	const current = (await readJson('package.json')).version;
	const version = nextVersion(current, versionArg);
	if (!dryRun) await setVersion(version);
	execFileSync(process.execPath, ['scripts/build.mjs', '--release'], { cwd: root, stdio: 'inherit' });
	if (dryRun) {
		console.log(`Would release ${version}, commit the build to plugin/ and push main.`);
		return { version, folder: builtPlugin, commit: run('git', ['rev-parse', 'HEAD']) };
	}

	await rm(committedPlugin, { recursive: true, force: true });
	await cp(builtPlugin, committedPlugin, { recursive: true });
	run('git', ['add', 'package.json', 'package-lock.json', CATALOG, 'plugin']);
	run('git', ['commit', '-m', `Release Morsel ${version}`]);
	execFileSync('git', ['push', 'origin', 'main'], { cwd: root, stdio: 'inherit' });
	console.log(`Pushed Morsel ${version} to main.`);
	return { version, folder: committedPlugin, commit: run('git', ['rev-parse', 'HEAD']) };
}

async function filesIn(folder, prefix = '') {
	const files = new Map();
	for (const entry of await readdir(folder, { withFileTypes: true })) {
		const full = path.join(folder, entry.name);
		const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) for (const [name, file] of await filesIn(full, relative)) files.set(name, file);
		else files.set(relative, full);
	}
	return files;
}

// Git's ID for a file's content, to skip files the playground already has.
function blobSha(content) {
	return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
}

// Copies the plugin into the playground on a new branch and opens a PR with auto-merge on.
async function publishToPlayground({ version, folder, commit }) {
	let token;
	try {
		token = run('gh', ['auth', 'token', '--user', WORK_ACCOUNT]);
	} catch {
		fail(`Sign in to GitHub CLI as ${WORK_ACCOUNT} (gh auth login), then run again.`);
	}
	async function api(method, route, body) {
		const response = await fetch(`https://api.github.com/repos/${PLAYGROUND}${route}`, {
			method,
			headers: {
				accept: 'application/vnd.github+json',
				authorization: `Bearer ${token}`,
				'x-github-api-version': '2022-11-28',
				...(body && { 'content-type': 'application/json' }),
			},
			body: body && JSON.stringify(body),
		});
		if (response.status === 404 && method === 'GET') return undefined;
		if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`);
		return response.json();
	}

	const repo = await api('GET', '');
	if (!repo?.permissions?.push) fail(`${WORK_ACCOUNT} can't push to ${PLAYGROUND}.`);
	const branch = `morsel/release-${version}`;
	if (await api('GET', `/git/ref/heads/${branch}`)) fail(`The playground already has branch ${branch}.`);

	// The files the playground has now, so the release also removes ones the build no longer has.
	const main = await api('GET', '/git/ref/heads/main');
	const baseTree = (await api('GET', `/git/commits/${main.object.sha}`)).tree.sha;
	const existing = new Map();
	let tree = baseTree;
	for (const name of PLAYGROUND_FOLDER.split('/')) {
		tree = tree && (await api('GET', `/git/trees/${tree}`)).tree.find((entry) => entry.path === name)?.sha;
	}
	if (tree) {
		for (const entry of (await api('GET', `/git/trees/${tree}?recursive=1`)).tree) {
			if (entry.type === 'blob') existing.set(entry.path, entry.sha);
		}
	}

	const files = await filesIn(folder);
	for (const [name, file] of await filesIn(agencyFiles)) files.set(name, file);
	const changes = [];
	for (const [name, file] of files) {
		// Upload what git stores (LF), not a Windows checkout's CRLF. The plugin's files are all text.
		const content = Buffer.from((await readFile(file, 'utf8')).replace(/\r\n/g, '\n'));
		if (existing.get(name) !== blobSha(content)) changes.push({ name, content });
	}
	const removed = [...existing.keys()].filter((name) => !files.has(name));
	if (!changes.length && !removed.length) fail(`The playground already has this build of Morsel.`);
	console.log(`Playground changes in ${PLAYGROUND_FOLDER}/:`);
	for (const { name } of changes) console.log(`  ${existing.has(name) ? 'update' : 'add'} ${name}`);
	for (const name of removed) console.log(`  remove ${name}`);
	if (dryRun) {
		console.log(`Would open a playground PR from ${branch} with auto-merge on.`);
		return;
	}

	const entries = [];
	for (const { name, content } of changes) {
		const blob = await api('POST', '/git/blobs', { content: content.toString('base64'), encoding: 'base64' });
		entries.push({ path: `${PLAYGROUND_FOLDER}/${name}`, mode: '100644', type: 'blob', sha: blob.sha });
	}
	for (const name of removed) {
		entries.push({ path: `${PLAYGROUND_FOLDER}/${name}`, mode: '100644', type: 'blob', sha: null });
	}
	const newTree = await api('POST', '/git/trees', { base_tree: baseTree, tree: entries });
	const newCommit = await api('POST', '/git/commits', {
		message: `Morsel ${version}`,
		tree: newTree.sha,
		parents: [main.object.sha],
	});
	await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: newCommit.sha });

	const env = { ...process.env, GH_TOKEN: token };
	const body = [
		`Releases Morsel ${version}: ${(await readJson('package.json')).description}.`,
		'',
		`Built from https://github.com/dornstein/morsel/commit/${commit} by its release script.`,
	].join('\n');
	const url = run('gh', ['pr', 'create', '--repo', PLAYGROUND, '--base', 'main', '--head', branch,
		'--title', `Morsel ${version}`, '--body', body], { env }).split('\n').pop();
	run('gh', ['pr', 'merge', url, '--auto', '--squash'], { env });
	console.log(`Opened ${url} with auto-merge on. It merges once a teammate approves it and the checks pass.`);
}

let release;
if (playgroundOnly) {
	const manifest = await readJson('plugin/plugin.json').catch(() => fail('There is no plugin/ folder to publish.'));
	release = { version: manifest.version, folder: committedPlugin, commit: run('git', ['rev-parse', 'HEAD']) };
} else {
	release = await releaseToGitHub();
}
await publishToPlayground(release);

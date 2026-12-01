// Releases Morsel. It tests and builds Morsel, then commits the built plugin to plugin/ on main and
// pushes it. People install it as morsel@morsel from the repository's marketplace.
//
//   npm run release [-- <version | patch | minor | major>] [--dry-run]
//
// The version defaults to the next patch version. --dry-run builds but changes nothing.
import { execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const builtPlugin = path.join(root, 'dist', 'plugin');
const committedPlugin = path.join(root, 'plugin');
const CATALOG = '.github/plugin/marketplace.json';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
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
		return;
	}

	await rm(committedPlugin, { recursive: true, force: true });
	await cp(builtPlugin, committedPlugin, { recursive: true });
	run('git', ['add', 'package.json', 'package-lock.json', CATALOG, 'plugin']);
	run('git', ['commit', '-m', `Release Morsel ${version}`]);
	execFileSync('git', ['push', 'origin', 'main'], { cwd: root, stdio: 'inherit' });
	console.log(`Pushed Morsel ${version} to main.`);
}
await releaseToGitHub();

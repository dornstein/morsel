// Builds the Morsel Copilot extension into dist/morsel, and the same files as an installable
// Copilot plugin into dist/plugin. With --install, also copies dist/morsel to
// ~/.copilot/extensions/morsel, where the Copilot runtime finds it. The release script passes
// --release; the canvas marks every other build as a dev build.
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'dist', 'morsel');
const pluginOut = path.join(root, 'dist', 'plugin');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const release = process.argv.includes('--release');

function git(...args) {
	try {
		return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
	} catch {
		return undefined;
	}
}
// The canvas shows what the extension was built from. The release script builds after changing
// only the version, so a release build doesn't count those changes.
const buildInfo = {
	version: pkg.version,
	commit: git('rev-parse', '--short', 'HEAD'),
	changes: !release && Boolean(git('status', '--porcelain')),
	release,
};

await rm(out, { recursive: true, force: true });
await rm(pluginOut, { recursive: true, force: true });
const options = {
	bundle: true,
	platform: 'node',
	format: 'esm',
	target: 'node20',
	logLevel: 'warning',
};
await build({
	...options,
	// The extension serves the Morsel MCP server (src/server.js) itself, so it's the only bundle.
	entryPoints: [path.join(root, 'extension', 'extension.mjs')],
	outfile: path.join(out, 'extension.mjs'),
	// The Copilot runtime provides the SDK to the extensions it starts.
	external: ['@github/copilot-sdk', '@github/copilot-sdk/*'],
	define: { MORSEL_BUILD: JSON.stringify(JSON.stringify(buildInfo)) },
	// Agency's catalog shows the extension's name and description from these first lines.
	banner: { js: `// Extension: morsel\n// ${pkg.description}` },
});
for (const file of ['src/shell.html', 'extension/canvas.html']) {
	await cp(path.join(root, file), path.join(out, path.basename(file)));
}
await cp(path.join(root, 'extension', 'skills'), path.join(out, 'skills'), { recursive: true });
console.log(`Built ${out}`);

// A plugin carries the extension in extensions/morsel and delivers the authoring skill, which an
// extension can't load by itself.
await cp(out, path.join(pluginOut, 'extensions', 'morsel'), {
	recursive: true,
	filter: (source) => source !== path.join(out, 'skills'),
});
await cp(path.join(root, 'extension', 'skills'), path.join(pluginOut, 'skills'), { recursive: true });
const manifest = {
	name: 'morsel',
	description: pkg.description,
	version: pkg.version,
	author: { name: 'David Ornstein', url: 'https://github.com/dornstein' },
	homepage: 'https://github.com/dornstein/morsel',
	repository: 'https://github.com/dornstein/morsel',
	keywords: ['mcp-apps', 'mini-apps', 'canvas', 'extensions'],
	extensions: 'extensions',
};
await writeFile(path.join(pluginOut, 'plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Built ${pluginOut}`);

if (process.argv.includes('--install')) {
	const target = path.join(os.homedir(), '.copilot', 'extensions', 'morsel');
	await rm(target, { recursive: true, force: true });
	await cp(out, target, { recursive: true });
	console.log(`Installed ${target}`);
}

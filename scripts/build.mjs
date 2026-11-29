// Builds the Morsel Copilot extension into dist/morsel, and the same files as an installable
// Copilot plugin into dist/plugin. With --install, also copies dist/morsel to
// ~/.copilot/extensions/morsel, where the Copilot runtime finds it.
import { build } from 'esbuild';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'dist', 'morsel');
const pluginOut = path.join(root, 'dist', 'plugin');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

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
	entryPoints: [path.join(root, 'src', 'server.js')],
	outfile: path.join(out, 'server.mjs'),
});
await build({
	...options,
	entryPoints: [path.join(root, 'extension', 'extension.mjs')],
	outfile: path.join(out, 'extension.mjs'),
	// The Copilot runtime provides the SDK to the extensions it starts.
	external: ['@github/copilot-sdk', '@github/copilot-sdk/*'],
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

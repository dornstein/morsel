// Builds the Morsel Copilot extension into dist/morsel. With --install, also copies it to
// ~/.copilot/extensions/morsel, where the Copilot runtime finds it.
import { build } from 'esbuild';
import { cp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'dist', 'morsel');

await rm(out, { recursive: true, force: true });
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
});
for (const file of ['src/shell.html', 'extension/canvas.html']) {
	await cp(path.join(root, file), path.join(out, path.basename(file)));
}
await cp(path.join(root, 'extension', 'skills'), path.join(out, 'skills'), { recursive: true });
console.log(`Built ${out}`);

if (process.argv.includes('--install')) {
	const target = path.join(os.homedir(), '.copilot', 'extensions', 'morsel');
	await rm(target, { recursive: true, force: true });
	await cp(out, target, { recursive: true });
	console.log(`Installed ${target}`);
}

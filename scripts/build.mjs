// Builds the Morsel Copilot extension into dist/morsel, and the same files as an installable
// Copilot plugin into dist/plugin. With --install, also copies dist/morsel to
// ~/.copilot/extensions/morsel, where the Copilot runtime finds it. The release script passes
// --release; the canvas marks every other build as a dev build.
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIBRARIES, MANIFEST_FILE, libraryFile } from '../extension/libraries.mjs';
import { ICON_NAMES } from '../extension/library-builds/fluent-icons.mjs';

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

const packageFolder = packageName => path.join(root, 'node_modules', ...packageName.split('/'));

// What Morsel's library builds use instead of modules that reach for the web, by the end of the
// module's path in its package, and the hosts none of their code may name.
const REPLACED_MODULES = {
	// AntV Infographic's fonts, which it loads as style sheets from its CDN.
	'@antv/infographic/esm/renderer/fonts/built-in.js': 'export const BUILT_IN_FONTS = [];',
	// AntV Infographic's icon search, which sends icon phrases and item text to a web service.
	'@antv/infographic/esm/resource/loaders/search.js': 'export async function loadSearchResource() { return null; }',
};
const FORBIDDEN_HOSTS = ['assets.antv.antgroup.com', 'weavefox.cn'];

// Builds a library from its entry in extension/library-builds into one script that defines its
// global. `morsel:fluent-icons` gives the entry the Fluent icons it ships, by name, as the
// contents of each icon's SVG.
async function buildLibrary({ entry, globalName, packages }) {
	const replaced = new Set();
	const result = await build({
		entryPoints: [path.join(root, 'extension', 'library-builds', entry)],
		bundle: true,
		write: false,
		platform: 'browser',
		format: 'iife',
		globalName,
		target: 'es2020',
		minify: true,
		legalComments: 'inline',
		charset: 'utf8',
		logLevel: 'error',
		plugins: [{
			name: 'morsel-libraries',
			setup(builder) {
				builder.onResolve({ filter: /^morsel:fluent-icons$/ }, () => ({ path: 'fluent-icons', namespace: 'morsel' }));
				builder.onLoad({ filter: /.*/, namespace: 'morsel' }, async () => {
					const folder = path.join(packageFolder('@fluentui/svg-icons'), 'icons');
					const icons = {};
					for (const name of ICON_NAMES) {
						const svg = await readFile(path.join(folder, `${name}_24_regular.svg`), 'utf8');
						icons[name] = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1];
					}
					return { contents: `export default ${JSON.stringify(icons)};`, loader: 'js' };
				});
				builder.onLoad({ filter: /\.js$/ }, args => {
					const key = Object.keys(REPLACED_MODULES).find(end => args.path.replaceAll('\\', '/').endsWith(`/node_modules/${end}`));
					if (!key) {
						return undefined;
					}
					replaced.add(key);
					return { contents: REPLACED_MODULES[key], loader: 'js' };
				});
			},
		}],
	});
	const code = result.outputFiles[0].text;
	const missed = Object.keys(REPLACED_MODULES).filter(key => packages.some(name => key.startsWith(`${name}/`)) && !replaced.has(key));
	if (missed.length) {
		throw new Error(`The ${entry} library build didn't replace ${missed.join(', ')}; the package may have moved them.`);
	}
	const named = FORBIDDEN_HOSTS.filter(host => code.includes(host));
	if (named.length) {
		throw new Error(`The ${entry} library build still names ${named.join(', ')}.`);
	}
	return code;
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
});
for (const file of ['src/shell.html', 'extension/canvas.html']) {
	await cp(path.join(root, file), path.join(out, path.basename(file)));
}
await cp(path.join(root, 'extension', 'skills'), path.join(out, 'skills'), { recursive: true });

// The libraries Morsels can use (extension/libraries.mjs), each with its packages' licenses. A
// library is a file copied from its package, or a script built from an entry in
// extension/library-builds. The Morsel's page puts a library's code inside a <script> element,
// where </script would end it early and <!-- could change how it's read.
const librariesOut = path.join(out, 'libraries');
await mkdir(librariesOut, { recursive: true });
// Each library's exact version and size, for the Morsels' traces.
const libraryManifest = {};
for (const [name, library] of Object.entries(LIBRARIES)) {
	const code = library.entry ? await buildLibrary(library) : await readFile(path.join(packageFolder(library.package), library.file), 'utf8');
	if (/<\/script|<!--/i.test(code)) {
		throw new Error(`The ${name} library contains </script or <!--, so it can't be put inline.`);
	}
	await writeFile(path.join(librariesOut, libraryFile(name)), code);
	const main = library.package ?? library.packages[0];
	const { version } = JSON.parse(await readFile(path.join(packageFolder(main), 'package.json'), 'utf8'));
	libraryManifest[name] = { package: main, version, bytes: Buffer.byteLength(code) };
	const licenses = [];
	for (const packageName of library.packages ?? [library.package]) {
		const folder = packageFolder(packageName);
		// A package that doesn't include its license has it in extension/library-builds.
		const own = (await readdir(folder)).find(entry => /^licen[cs]e(\.|$)/i.test(entry));
		const kept = path.join(root, 'extension', 'library-builds', `${packageName.replace(/^@/, '').replace('/', '-')}.LICENSE.txt`);
		const license = own ? path.join(folder, own) : await readFile(kept).then(() => kept, () => undefined);
		if (!license) {
			throw new Error(`The ${packageName} package has no license file to ship with the ${name} library.`);
		}
		licenses.push(`${packageName}\n\n${await readFile(license, 'utf8')}`);
	}
	await writeFile(path.join(librariesOut, `${name}.LICENSE.txt`), licenses.join(`\n\n${'-'.repeat(72)}\n\n`));
}
await writeFile(path.join(librariesOut, MANIFEST_FILE), `${JSON.stringify(libraryManifest, null, 2)}\n`);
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

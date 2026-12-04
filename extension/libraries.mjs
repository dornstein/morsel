// The libraries any Morsel can use without carrying their code: vetted, pinned builds that ship
// with Morsel. A page asks for one with an empty <script data-morsel-library="NAME"></script>,
// and the Morsel's page (src/shell.html) puts the library's code there before running it, so it
// loads nothing from the web. Each name has the library's major version, which never changes
// meaning: a new major version gets a new name, so saved Morsels keep working.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Each library's npm package (pinned in package.json) and the file in it to ship, or the entry
// script Morsel builds it from (extension/library-builds) with the packages whose licenses it
// carries. Each shipped file must be a single classic script that loads nothing else; the build
// checks it.
export const LIBRARIES = {
	'chart.js@4': {
		package: 'chart.js',
		file: 'dist/chart.umd.min.js',
		about: 'Chart.js 4: canvas charts (bar, line, area, pie, doughnut, scatter, bubble, radar), as the global Chart.',
	},
	'd3@7': {
		package: 'd3',
		file: 'dist/d3.min.js',
		about: 'd3 7: SVG visualizations, scales, axes, shapes and layouts, as the global d3. Its loaders such as d3.json and d3.csv use fetch, which Morsels can\'t; get data with morsel.fetch and parse it with d3.csvParse and the like.',
	},
	// AntV Infographic is at version 0, where each minor version can break, so its name has both.
	'antv-infographic@0.2': {
		entry: 'antv-infographic.js',
		globalName: 'AntVInfographic',
		packages: ['@antv/infographic', '@fluentui/svg-icons'],
		about: 'AntV Infographic 0.2: SmartArt-style concept diagrams (lists, steps, processes, timelines, comparisons, SWOT, hierarchies, mind maps, relation flows) drawn from its short text syntax, as the global AntVInfographic, with Fluent icons and the editor font. Read the Morsel skill\'s concept diagram recipe before using it.',
	},
};

export const libraryFile = name => `${name}.js`;
// Beside the library files, the build lists each one's package, exact version and size.
export const MANIFEST_FILE = 'manifest.json';

const TAG = /<script\b[^>]*?\sdata-morsel-library\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

// The library names a page asks for, in order, without repeats.
export function librariesIn(html) {
	return [...new Set([...String(html).matchAll(TAG)].map(match => (match[1] ?? match[2] ?? match[3]).trim()))];
}

// Refuses a page that asks for a library Morsel doesn't have.
export function checkLibraries(html) {
	const unknown = librariesIn(html).filter(name => !Object.hasOwn(LIBRARIES, name));
	if (unknown.length) {
		throw new Error(`Morsel has no ${unknown.length > 1 ? 'libraries' : 'library'} named ${unknown.map(name => `"${name}"`).join(', ')}. Available: ${Object.keys(LIBRARIES).join(', ')}.`);
	}
}

// The shipped library files, in `folder`, read once each.
export class LibraryFiles {
	#loaded = new Map();
	#manifest;

	constructor(folder) {
		this.folder = folder;
	}

	#code(name) {
		let loading = this.#loaded.get(name);
		if (!loading) {
			loading = readFile(path.join(this.folder, libraryFile(name)), 'utf8');
			this.#loaded.set(name, loading);
			loading.catch(() => this.#loaded.delete(name));
		}
		return loading;
	}

	// The code of each library the page asks for, by name, or null for one Morsel doesn't have.
	async forPage(html) {
		const names = librariesIn(html);
		const codes = await Promise.all(names.map(name => Object.hasOwn(LIBRARIES, name) ? this.#code(name).catch(() => null) : null));
		return Object.fromEntries(names.map((name, index) => [name, codes[index]]));
	}

	// What a library is, for a trace: its package and exact version, and its size, such as
	// "chart.js 4.6.2, 208 KB".
	async describe(name) {
		this.#manifest ??= readFile(path.join(this.folder, MANIFEST_FILE), 'utf8').then(JSON.parse).catch(() => ({}));
		const about = (await this.#manifest)[name];
		return about ? `${about.package} ${about.version}, ${Math.round(about.bytes / 1024)} KB` : undefined;
	}
}

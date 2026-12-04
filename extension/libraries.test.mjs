import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LibraryFiles, checkLibraries, libraryFile, librariesIn } from './libraries.mjs';
import { DEFAULT_ICON, ICON_NAMES, iconName } from './library-builds/fluent-icons.mjs';

test('an icon phrase gets the Fluent icon its words name, through their synonyms, or a plain one', () => {
	const names = new Set(ICON_NAMES);
	assert.equal(iconName('document text', names), 'document_text');
	assert.equal(iconName('shield check', names), 'shield_checkmark');
	assert.equal(iconName('Rocket-Launch', names), 'rocket');
	assert.equal(iconName('users', names), 'people');
	assert.equal(iconName('quantum flux', names), DEFAULT_ICON);
	assert.ok(names.has(DEFAULT_ICON));
});

test('a page asks for libraries with placeholder script tags, quoted or not, each named once', () => {
	const html = `<script data-morsel-library="chart.js@4"></script>
		<SCRIPT type="text/javascript" data-morsel-library='d3@7'></SCRIPT>
		<script data-morsel-library=chart.js@4></script>
		<script>const tag = 'data-morsel-library';</script>`;
	assert.deepEqual(librariesIn(html), ['chart.js@4', 'd3@7']);
});

test("a page asking for a library Morsel doesn't have is refused, with the names it has", () => {
	checkLibraries('<script data-morsel-library="d3@7"></script>');
	assert.throws(() => checkLibraries('<script data-morsel-library="chart.js@3"></script><script data-morsel-library="three"></script>'),
		/no libraries named "chart\.js@3", "three"\. Available: chart\.js@4, d3@7, antv-infographic@0\.2\./);
});

test("a page gets the code of each library it asks for, and null for one Morsel doesn't have", async t => {
	const folder = await mkdtemp(path.join(os.tmpdir(), 'morsel-libraries-'));
	t.after(() => rm(folder, { recursive: true, force: true }));
	await writeFile(path.join(folder, libraryFile('d3@7')), 'window.d3 = {};');
	const files = new LibraryFiles(folder);
	assert.deepEqual(await files.forPage('<script data-morsel-library="d3@7"></script><script data-morsel-library="nope@1"></script>'),
		{ 'd3@7': 'window.d3 = {};', 'nope@1': null });
});

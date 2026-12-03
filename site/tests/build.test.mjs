// What `just check` reads in a built site (#793), held to a small built
// folder made here, so each guard is seen to fail when it should.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildFaults } from '../check-build.mjs';

const LIGHT = "<script>document.documentElement.dataset.theme = 'light';</script>";
const FACES = [
	'@font-face{font-family:"Zen Kaku Gothic New";src:url(/_astro/gothic.woff2) format("woff2")}',
	'@font-face{font-family:"Zen Old Mincho";src:url(data:font/woff2;base64,AAAA) format("woff2")}',
].join('\n');

/** A built folder holding a front page and an install page, both right. */
function built(change = {}) {
	const dist = mkdtempSync(path.join(tmpdir(), 'kamosu-site-'));
	const files = {
		'en/index.html': `${LIGHT}<a href="/en/run/install/">Install</a>`,
		'en/run/install/index.html': `${LIGHT}<a href="https://example.com">Out</a>`,
		'en/changelog/index.html': `${LIGHT}`,
		'en.md': '# Kamosu',
		'en/run/install.md': '# Install',
		'en/changelog.md': '# Changelog',
		'llms.txt':
			'- [Kamosu](https://d/en.md)\n- [Install](https://d/en/run/install.md)\n- [Changelog](https://d/en/changelog.md)',
		'_astro/site.css': FACES,
		'_astro/gothic.woff2': 'font',
		...change,
	};
	for (const [name, text] of Object.entries(files)) {
		if (text === null) continue;
		mkdirSync(path.dirname(path.join(dist, name)), { recursive: true });
		writeFileSync(path.join(dist, name), text);
	}
	return dist;
}

function faultsOf(change) {
	const dist = built(change);
	try {
		return buildFaults(dist);
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
}

test('a built site with everything it must hold has no fault', () => {
	assert.deepEqual(faultsOf(), []);
});

test('a typeface whose font file was not built is a fault, though its name is in the CSS', () => {
	const faults = faultsOf({
		'_astro/gothic.woff2': null,
		'_astro/tokens.css': ':root{--font-sans:"Zen Kaku Gothic New"}',
	});
	assert.deepEqual(faults, [
		'Zen Kaku Gothic New points at /_astro/gothic.woff2, which was not built',
	]);
});

test('a page missing its plain-text copy, or llms.txt not listing it, is a fault', () => {
	assert.deepEqual(faultsOf({ 'en/run/install.md': null }), [
		'en/run/install/index.html has no plain-text copy at en/run/install.md',
	]);
	assert.deepEqual(
		faultsOf({
			'llms.txt': '- [Kamosu](https://d/en.md)\n- [Changelog](https://d/en/changelog.md)',
		}),
		['llms.txt does not list en/run/install.md'],
	);
});

test('a link made from where a page stands, a counter, or a page not set light is a fault', () => {
	assert.deepEqual(faultsOf({ 'en/changelog/index.html': `${LIGHT}<a href="SECURITY.md">S</a>` }), [
		'en/changelog/index.html links to "SECURITY.md" from where it stands',
	]);
	assert.deepEqual(faultsOf({ 'en/index.html': `${LIGHT}<script data-website-id="x"></script>` }), [
		'en/index.html loads a counter, with its settings unset',
	]);
	assert.deepEqual(faultsOf({ 'en/index.html': '<p>dark</p>' }), [
		'en/index.html is not set light before it is drawn',
	]);
});

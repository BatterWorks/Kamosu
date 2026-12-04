// Which pages describe which code (#800): each page's `describes:` list, and
// the pages `just check` names for the paths a branch changed.
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { describedCode, pagesReport, pagesToLookAt, readDescriptions } from '../describes.mjs';

const repo = new URL('../../', import.meta.url);

test("a page's describes list is read from its frontmatter, and nothing else is", () => {
	const page = [
		'---',
		'title: Settings',
		'describes:',
		'  - src/config.rs',
		"  - 'ui/src/routes/settings/'",
		'sidebar:',
		'  order: 6',
		'---',
		'',
		'describes:',
		'  - src/not-this.rs',
	].join('\n');
	assert.deepEqual(describedCode(page), ['src/config.rs', 'ui/src/routes/settings/']);
	assert.deepEqual(describedCode('---\ntitle: Words\n---\n\nText.'), []);
	assert.deepEqual(describedCode(page.replaceAll('\n', '\r\n')), [
		'src/config.rs',
		'ui/src/routes/settings/',
	]);
	assert.deepEqual(describedCode("---\ndescribes: [src/a.rs, 'src/b/']\n---\n"), [
		'src/a.rs',
		'src/b/',
	]);
	assert.deepEqual(describedCode('No frontmatter.\ndescribes:\n  - src/x.rs'), []);
});

test('a folder covers everything under it, a file only itself', () => {
	const pages = [
		{ page: 'p/settings.md', describes: ['src/config.rs'] },
		{
			page: 'p/plan.md',
			describes: ['ui/src/routes/plan/', 'src/core/meal_plan.rs'],
		},
	];
	const changed = [
		'src/config.rs.bak',
		'ui/src/routes/plan/+page.svelte',
		'ui/src/routes/planner.ts',
		'p/plan.md',
	];
	assert.deepEqual(pagesToLookAt(pages, changed), [
		{
			page: 'p/plan.md',
			because: ['ui/src/routes/plan/+page.svelte'],
			pageChanged: true,
		},
	]);
});

test('the report names each page once, with at most three of its reasons', () => {
	assert.deepEqual(pagesReport([]), []);
	const lines = pagesReport([
		{ page: 'p/plan.md', because: ['a', 'b', 'c', 'd', 'e'], pageChanged: false },
	]);
	assert.equal(lines.length, 2);
	assert.equal(lines[1], '  p/plan.md, for a, b, c, 2 more');
});

test('every path a page says it describes is in the repository, a folder with its slash', () => {
	const descriptions = readDescriptions(fileURLToPath(repo));
	assert.ok(descriptions.length > 0, 'no page describes any code');
	for (const { page, describes } of descriptions) {
		for (const described of describes) {
			const where = new URL(described, repo);
			assert.ok(existsSync(where), `${page} describes ${described}, which is not there`);
			// Without its slash a folder would match no changed file (covers()).
			assert.equal(
				statSync(where).isDirectory(),
				described.endsWith('/'),
				`${page} describes ${described}: a folder ends in /, a file does not`,
			);
		}
	}
});

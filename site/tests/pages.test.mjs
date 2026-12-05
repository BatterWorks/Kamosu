// The changelog page and the plain-text copies (#793).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releasedOnly, repositoryLinks } from '../changelog.mjs';
import { copyAddress, plainCopy } from '../plain-copy.mjs';

test('the changelog page leaves out the title and what is not released yet', () => {
	const file = [
		'# Changelog',
		'',
		'## Unreleased',
		'',
		'### Added',
		'',
		'- Something new. [#9]',
		'',
		'[#9]: https://example.com/9',
		'',
		'## v0.2.0 - 2026-10-12',
		'',
		'### Fixed',
		'',
		'- Something old. [#3]',
		'',
		'[#3]: https://example.com/3',
	].join('\n');
	const shown = releasedOnly(file);
	assert.ok(shown.startsWith('## v0.2.0 - 2026-10-12'));
	assert.doesNotMatch(shown, /Unreleased|Something new|# Changelog/);
	assert.match(shown, /\[#3\]: https:\/\/example.com\/3/);
});

test("a page's copy is at its address with .md in place of the closing slash", () => {
	assert.equal(
		copyAddress('https://docs.example.com/en/run/install/'),
		'https://docs.example.com/en/run/install.md',
	);
	assert.equal(copyAddress('https://docs.example.com/en/'), 'https://docs.example.com/en.md');
	assert.equal(
		copyAddress('https://docs.example.com/en/run/install/#5-create-the-first-account'),
		'https://docs.example.com/en/run/install.md#5-create-the-first-account',
	);
});

test('the copy is the page, titled, its links sent to copies and its pictures described', () => {
	const copy = plainCopy({
		title: 'Cook a recipe',
		description: 'From the recipe to the last step.',
		body: 'Open it.\n\n![The recipe on a phone](../pictures/x.png)\n\nNext, [install](/en/run/install/) or [the demo](https://kamosu.example.com).',
		address: 'https://docs.example.com/en/cook/cook-a-recipe/',
		site: 'https://docs.example.com/',
	});
	assert.ok(copy.startsWith('# Cook a recipe\n\nFrom the recipe to the last step.\n'));
	assert.match(copy, /plain-text copy of https:\/\/docs.example.com\/en\/cook\/cook-a-recipe\//);
	assert.match(copy, /\[Picture: The recipe on a phone\]/);
	assert.match(copy, /\[install\]\(https:\/\/docs.example.com\/en\/run\/install.md\)/);
	assert.match(copy, /\[the demo\]\(https:\/\/kamosu.example.com\)/);
});

test("the changelog's links to the repository's own files point at them on GitHub", () => {
	assert.equal(
		repositoryLinks(
			'See [SECURITY.md](SECURITY.md), [the docs](docs/releasing.md) and [#3](https://x.com/3).',
		),
		'See [SECURITY.md](https://github.com/BatterWorks/Kamosu/blob/main/SECURITY.md), [the docs](https://github.com/BatterWorks/Kamosu/blob/main/docs/releasing.md) and [#3](https://x.com/3).',
	);
	assert.equal(
		repositoryLinks('[top](#v0.1.0) and [root](/en/)'),
		'[top](#v0.1.0) and [root](/en/)',
	);
	assert.match(
		releasedOnly('# Changelog\n\n## v0.1.0\n\n[S](SECURITY.md)'),
		/blob\/main\/SECURITY.md/,
	);
});

test('a copy leaves code blocks, links to files and links with a title as they are', () => {
	const copy = plainCopy({
		title: 'T',
		body: [
			'[llms](/llms.txt) and [a part](/en/run/install/#step-2) and [titled](/en/x/ "t")',
			'',
			'```sh',
			'echo ![x](y) [z](/en/a/)',
			'```',
		].join('\n'),
		address: 'https://d/en/t/',
		site: 'https://d/',
	});
	assert.match(copy, /\[llms\]\(\/llms.txt\)/);
	assert.match(copy, /\[a part\]\(https:\/\/d\/en\/run\/install.md#step-2\)/);
	assert.match(copy, /\[titled\]\(\/en\/x\/ "t"\)/);
	assert.match(copy, /echo !\[x\]\(y\) \[z\]\(\/en\/a\/\)/);
});

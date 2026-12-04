// The release hook publishes these files to Docker Hub as they are, two for
// Kamosu's page and two for its agent's (docs/releasing.md, "The release
// hook"). Docker Hub refuses text over its size limits, and it renders the
// overview away from this repository, so a relative address in it leads
// nowhere. This fails before a release does (#235, #345).

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Each page the hook publishes, by the repository it describes.
const PAGES = [
	{
		repository: 'battermanz/kamosu',
		overview: 'docs/docker-hub/overview.md',
		shortDescription: 'docs/docker-hub/short-description.txt',
	},
	{
		repository: 'battermanz/kamosu-agent',
		overview: 'docs/docker-hub/agent/overview.md',
		shortDescription: 'docs/docker-hub/agent/short-description.txt',
	},
];
const AGENT = PAGES[1];
// The docs site's page that starts the published agent beside a Runner.
const RUNNER_PAGE = 'site/src/content/docs/en/run/runner.md';

// Docker Hub's limits for the two fields.
const SHORT_DESCRIPTION_MAX_CHARACTERS = 100;
const OVERVIEW_MAX_BYTES = 25_000;

async function read(file) {
	return readFile(path.join(repositoryRoot, file), 'utf8');
}

// What is wrong with a short description, as a list of plain sentences. The
// hook publishes the one line without its final newline.
function descriptionFaults(text) {
	const lines = text.replace(/\n$/, '').split('\n');
	if (lines.length !== 1) {
		return [`${lines.length} lines, and Docker Hub takes one`];
	}
	const [line] = lines;
	const faults = [];
	if (line.trim() === '') {
		faults.push('empty');
	}
	if (line !== line.trim()) {
		faults.push('a space at its start or end');
	}
	const characters = [...line].length;
	if (characters > SHORT_DESCRIPTION_MAX_CHARACTERS) {
		faults.push(`${characters} characters, limit ${SHORT_DESCRIPTION_MAX_CHARACTERS}`);
	}
	return faults;
}

function overviewFaults(text) {
	const bytes = Buffer.byteLength(text, 'utf8');
	return bytes > OVERVIEW_MAX_BYTES ? [`${bytes} bytes, limit ${OVERVIEW_MAX_BYTES}`] : [];
}

// Prose only: a path inside a code block or a code span is not an address
// Docker Hub turns into a link.
function prose(markdown) {
	return markdown.replace(/^```.*\n[\s\S]*?^```$/gm, '').replace(/`[^`\n]*`/g, '');
}

// The target of every Markdown link and image, every link reference
// definition, and every HTML `href` or `src`.
function addresses(markdown) {
	const text = prose(markdown);
	return [
		...text.matchAll(/\]\(\s*<?([^)\s>]*)/g),
		...text.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S*?)>?\s*$/gm),
		...text.matchAll(/\b(?:href|src)\s*=\s*["']?([^"'\s>]*)/gi),
	].map(([, address]) => address);
}

for (const page of PAGES) {
	test(`the short description of ${page.repository} is one line within the limit`, async () => {
		assert.deepEqual(descriptionFaults(await read(page.shortDescription)), []);
	});

	test(`the overview of ${page.repository} fits the size limit`, async () => {
		assert.deepEqual(overviewFaults(await read(page.overview)), []);
	});

	test(`every link and image in the overview of ${page.repository} is an absolute address`, async () => {
		const found = addresses(await read(page.overview));
		assert.notEqual(found.length, 0, 'the overview links somewhere');
		assert.deepEqual(
			found.filter((address) => !/^https:\/\/[^/]/.test(address)),
			[],
			'relative addresses do not resolve on Docker Hub',
		);
	});
}

test('a short description past the limit is a fault, and one at it is not', () => {
	assert.deepEqual(descriptionFaults(`${'a'.repeat(100)}\n`), []);
	assert.deepEqual(descriptionFaults('a'.repeat(101)), ['101 characters, limit 100']);
	// The limit counts characters, so an accented letter is one of them.
	assert.deepEqual(descriptionFaults('é'.repeat(100)), []);
	assert.deepEqual(descriptionFaults('one\ntwo\n'), ['2 lines, and Docker Hub takes one']);
	assert.deepEqual(descriptionFaults('\n'), ['empty']);
	assert.deepEqual(descriptionFaults(' padded'), ['a space at its start or end']);
});

test('an overview past the limit is a fault, and one at it is not', () => {
	assert.deepEqual(overviewFaults('a'.repeat(25_000)), []);
	assert.deepEqual(overviewFaults('a'.repeat(25_001)), ['25001 bytes, limit 25000']);
	// The limit counts bytes, so an accented letter is two of them.
	assert.deepEqual(overviewFaults('é'.repeat(12_501)), ['25002 bytes, limit 25000']);
});

test('the address finder sees every way Markdown can point somewhere', () => {
	assert.deepEqual(
		addresses(
			[
				'[guide](docs/guide.md) and ![shot](assets/shot.png)',
				'[ref]: ../README.md',
				'<a href="#tags">Tags</a> <img src=assets/logo.svg>',
				'`[not](a-link)` in a code span',
				'```yaml',
				'- [nor](this)',
				'```',
			].join('\n'),
		),
		['docs/guide.md', 'assets/shot.png', '../README.md', '#tags', 'assets/logo.svg'],
	);
});

// The first yaml code block of a Markdown file, which is its Compose file.
async function composeBlock(file) {
	const block = /^```yaml\n([\s\S]*?)^```$/m.exec(await read(file));
	assert.ok(block, `a Compose file in a yaml code block of ${file}`);
	return block[1];
}

// The Compose file the Runner page writes with a heredoc, as a file.
async function heredocCompose(file) {
	const block = /^cat > docker-compose\.override\.yml <<EOF\n([\s\S]*?)^EOF$/m.exec(
		await read(file),
	);
	assert.ok(block, `a Compose file written by a heredoc in ${file}`);
	return block[1];
}

// The Runner page's file as the agent overview gives it to copy: at the
// reader's version, since the agent must match the Kamosu beside it, with its
// files at `~` where the heredoc writes the folder `$HOME` stood for, and
// with no container names, which the page gives so its later commands can
// name each one.
export function asTheOverviewGivesIt(heredoc) {
	return heredoc
		.replaceAll(':latest', ':<version>')
		.replaceAll('$HOME/', '~/')
		.split('\n')
		.filter((line) => !/^\s+container_name: /.test(line))
		.join('\n');
}

test("the agent overview's Compose file is the Runner page's", async () => {
	assert.equal(
		await composeBlock(AGENT.overview),
		asTheOverviewGivesIt(await heredocCompose(RUNNER_PAGE)),
	);
});

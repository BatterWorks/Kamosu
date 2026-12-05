// The README and the Docker Hub page each carry a short quick start, and the
// install page of the docs site is the whole of it (#798). This holds what a
// machine can compare: each command the two short ones show is one the
// install page shows, word for word, in the install page's order, and the
// line they give to paste into an agent is the docs front page's. Their prose
// is read by people, at review.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const INSTALL_PAGE = 'site/src/content/docs/en/run/install.md';
const FRONT_PAGE = 'site/src/content/docs/en/index.md';
const INSTALL_ADDRESS = 'https://docs-kamosu.battercloud.cc/en/run/install/';
const SHORT_QUICK_STARTS = ['README.md', 'docs/docker-hub/overview.md'];

async function read(file) {
	return readFile(path.join(repositoryRoot, file), 'utf8');
}

/** The text under a `## <heading>`, up to the next heading of that level. */
export function section(markdown, heading) {
	const lines = markdown.split('\n');
	const start = lines.indexOf(`## ${heading}`);
	if (start === -1) return null;
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => /^## /.test(line));
	return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

/** Every fenced `sh` block, its text without the fences. */
export function commandBlocks(markdown) {
	return [...markdown.matchAll(/^```sh\n([\s\S]*?)^```$/gm)].map(([, body]) => body.trimEnd());
}

/** The commands of a quick start that the install page does not show. */
export function commandsNotOnTheInstallPage(quickStart, installPage) {
	const shown = new Set(commandBlocks(installPage));
	return commandBlocks(quickStart).filter((block) => !shown.has(block));
}

/** The commands of a quick start shown after one the install page shows later. */
export function commandsOutOfOrder(quickStart, installPage) {
	const order = commandBlocks(installPage);
	let last = -1;
	const early = [];
	for (const block of commandBlocks(quickStart)) {
		const at = order.indexOf(block);
		if (at === -1) continue;
		if (at < last) early.push(block);
		else last = at;
	}
	return early;
}

/** The line that asks an agent to read the install page and install Kamosu. */
export function agentLine(markdown) {
	return markdown.split('\n').find((line) => line.includes('and install Kamosu for me')) ?? null;
}

for (const file of SHORT_QUICK_STARTS) {
	test(`every command in the quick start of ${file} is one the install page shows`, async () => {
		const quickStart = section(await read(file), 'Quick start');
		assert.ok(quickStart, `${file} has a section headed "Quick start"`);
		assert.notEqual(
			commandBlocks(quickStart).length,
			0,
			`the quick start of ${file} shows commands`,
		);
		assert.deepEqual(commandsNotOnTheInstallPage(quickStart, await read(INSTALL_PAGE)), []);
		assert.deepEqual(commandsOutOfOrder(quickStart, await read(INSTALL_PAGE)), []);
	});

	test(`the quick start of ${file} gives the front page's line to paste into an agent`, async () => {
		const line = agentLine(section(await read(file), 'Quick start') ?? '');
		assert.ok(line, `the quick start of ${file} has the line`);
		assert.equal(line, agentLine(await read(FRONT_PAGE)));
	});

	test(`the quick start of ${file} sends the reader to the install page`, async () => {
		assert.ok(section(await read(file), 'Quick start')?.includes(INSTALL_ADDRESS));
	});
}

test('a command the install page does not show, or shows otherwise, is named', () => {
	const install = [
		'```sh',
		'mkdir -p data',
		'```',
		'',
		'```sh',
		'docker compose up -d',
		'```',
	].join('\n');
	assert.deepEqual(
		commandsNotOnTheInstallPage(
			['```sh', 'mkdir -p data', '```', '```sh', 'docker compose up', '```'].join('\n'),
			install,
		),
		['docker compose up'],
	);
	// A block counts whole: two of the page's commands run together are not one of its blocks.
	assert.deepEqual(
		commandsNotOnTheInstallPage(
			['```sh', 'mkdir -p data', 'docker compose up -d', '```'].join('\n'),
			install,
		),
		['mkdir -p data\ndocker compose up -d'],
	);
});

test('a section ends at the next heading of its level', () => {
	const text = ['## Quick start', 'a', '### Deeper', 'b', '## Next', 'c'].join('\n');
	assert.equal(section(text, 'Quick start'), ['a', '### Deeper', 'b'].join('\n'));
	assert.equal(section(text, 'Missing'), null);
});

test('a command shown before one the install page shows earlier is named', () => {
	const install = ['```sh', 'mkdir data', '```', '```sh', 'chown data', '```'].join('\n');
	assert.deepEqual(
		commandsOutOfOrder(
			['```sh', 'chown data', '```', '```sh', 'mkdir data', '```'].join('\n'),
			install,
		),
		['mkdir data'],
	);
	assert.deepEqual(
		commandsOutOfOrder(
			['```sh', 'mkdir data', '```', '```sh', 'chown data', '```'].join('\n'),
			install,
		),
		[],
	);
});

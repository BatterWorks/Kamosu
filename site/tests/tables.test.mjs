// The tables a machine can compare with the code (#800): each table of
// variables names exactly the variables the code reads. A variable added,
// renamed or dropped in the code fails here until its page says so.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const repo = new URL('../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, repo), 'utf8');
const page = (name) => read(`site/src/content/docs/en/run/${name}.md`);

/** The variables a page's tables name in their first column. */
function tableVariables(text, prefix) {
	const names = new Set();
	for (const line of text.split('\n')) {
		const first = /^\|\s*`([A-Z0-9_]+)`\s*\|/.exec(line);
		if (first && first[1].startsWith(prefix)) names.add(first[1]);
	}
	return [...names].sort();
}

/** The names with that prefix written in some code, each once. */
function namesIn(code, prefix) {
	const pattern = new RegExp(`\\b${prefix}[A-Z0-9_]*[A-Z0-9]\\b`, 'g');
	return [...new Set(code.match(pattern) ?? [])].sort();
}

/** A Rust file without its tests, whose names need no page. */
const withoutTests = (rust) => rust.split(/^#\[cfg\(test\)\]/m)[0];

test('the reading of tables and code takes names, and only names', () => {
	const text = [
		'| Variable | Default |',
		'| --- | --- |',
		'| `KAMOSU_PORT` | `5266` |',
		'| Mention of `KAMOSU_LOG` | no |',
	].join('\n');
	assert.deepEqual(tableVariables(text, 'KAMOSU_'), ['KAMOSU_PORT']);
	assert.deepEqual(namesIn('text("KAMOSU_PORT"); "KAMOSU_PORT" // KAMOSU_', 'KAMOSU_'), [
		'KAMOSU_PORT',
	]);
});

test("the settings page's table names every variable src/config.rs reads, and no other", () => {
	assert.deepEqual(
		tableVariables(page('settings'), 'KAMOSU_'),
		namesIn(withoutTests(read('src/config.rs')), 'KAMOSU_'),
	);
});

test("the Runner reference's Runner table names every variable the Runner reads, and no other", () => {
	// The KAMOSU_RUNNER_TEST_ ones exist only in a build for tests.
	const code = ['src/runner.rs', 'src/model_relay.rs'].map((f) => withoutTests(read(f))).join('\n');
	const runnerReads = namesIn(code, 'KAMOSU_RUNNER_').filter(
		(name) => !name.startsWith('KAMOSU_RUNNER_TEST_'),
	);
	assert.deepEqual(tableVariables(page('runner-reference'), 'KAMOSU_RUNNER_'), runnerReads);
});

test("the Runner reference's agent tables name every variable the agent's image reads, and no other", () => {
	// KAMOSU_AGENT_API_KEY is the key an agent held before the relay. The page
	// tells it apart from the settings, below the tables, as the old way.
	const OLD_WAY = ['KAMOSU_AGENT_API_KEY'];
	const folder = new URL('agent-image/', repo);
	const code = readdirSync(folder)
		.filter((file) => !file.endsWith('.md'))
		.map((file) => readFileSync(new URL(file, folder), 'utf8'))
		.join('\n');
	const text = page('runner-reference');
	for (const name of OLD_WAY) assert.ok(text.includes(`\`${name}\``), `${name} is not on the page`);
	assert.deepEqual(
		tableVariables(text, 'KAMOSU_AGENT_'),
		namesIn(code, 'KAMOSU_AGENT_').filter((name) => !OLD_WAY.includes(name)),
	);
});

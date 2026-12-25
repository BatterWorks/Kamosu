// The whole of `just test` runs every part, whatever the others did, and ends
// by naming the ones that failed (#957). The recipe runs here as it is, with
// stand-ins for `cargo`, `npm` and `node` first on the path. Each writes down
// what it was asked, and fails where a test says so.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const INTERFACE_BUILD = 'ui: npm run --silent build';
const RUST_BUILD = 'kamosu: cargo test --features test-jobs --no-run';
const RUST_TESTS = 'kamosu: cargo test --features test-jobs --no-fail-fast';
const SCREEN_TESTS = 'ui: npm run --silent test';
const TOOLS_TESTS = 'ui: node --test';
const SITE_TESTS = 'site: npm run --silent test';
const EVERYTHING = [INTERFACE_BUILD, RUST_BUILD, RUST_TESTS, SCREEN_TESTS, TOOLS_TESTS, SITE_TESTS];

// What cargo 1.100 writes when two of its test programs fail.
const TWO_PROGRAMS_FAILED = `     Running tests/defences.rs (target/debug/deps/defences-1)
error: test failed, to rerun pass \`--test defences\`
     Running tests/parity.rs (target/debug/deps/parity-1)
error: test failed, to rerun pass \`--test parity\`
error: 2 targets failed:
    \`--test defences\`
    \`--test parity\`
`;

/** Runs `_test-full`, with the named commands failing. */
async function run(t, { failing = [], cargoSays = '', leavesBehind = false } = {}) {
	const folder = await mkdtemp(path.join(os.tmpdir(), 'kamosu-test-parts-'));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const asked = path.join(folder, 'asked');
	await writeFile(asked, '');
	await writeFile(path.join(folder, 'failing'), failing.map((line) => `${line}\n`).join(''));
	await writeFile(path.join(folder, 'cargo-says'), cargoSays);
	const left = path.join(folder, 'left');
	if (leavesBehind) await writeFile(path.join(folder, 'leaves-behind'), '');
	for (const command of ['cargo', 'npm', 'node']) {
		const file = path.join(folder, command);
		// The list of tool tests changes with every new one, so `node` is
		// written down without it.
		const words = command === 'node' ? 'node $1' : `${command} $*`;
		await writeFile(
			file,
			`#!/bin/sh
case "$PWD" in */ui) at=ui ;; */site) at=site ;; *) at=kamosu ;; esac
line="$at: ${words}"
# Installing packages is no part of the run, and happens only where they are
# missing or behind the lockfile.
[ "$line" = "$at: npm ci --no-audit --no-fund" ] && exit 0
echo "$line" >> '${asked}'
if [ -e '${folder}/leaves-behind' ] && [ "$line" = '${RUST_TESTS}' ]; then
	sleep 60 >/dev/null &
	echo $! > '${left}'
fi
grep -qxF "$line" '${folder}/failing' || exit 0
[ '${command}' = cargo ] && cat '${folder}/cargo-says' >&2
exit 101
`,
		);
		await chmod(file, 0o755);
	}
	const { status, stdout, stderr } = spawnSync('just', ['_test-full'], {
		cwd: repositoryRoot,
		encoding: 'utf8',
		env: { ...process.env, PATH: `${folder}:${process.env.PATH}` },
		timeout: 20_000,
	});
	if (leavesBehind) process.kill(Number(await readFile(left, 'utf8')));
	const ran = (await readFile(asked, 'utf8')).split('\n').filter((line) => line !== '');
	return { status, stdout, stderr, ran };
}

test('a failing Rust test program hides nothing, and is named at the end', async (t) => {
	const { status, stderr, ran } = await run(t, {
		failing: [RUST_TESTS],
		cargoSays: TWO_PROGRAMS_FAILED,
	});
	assert.deepEqual(ran, EVERYTHING);
	assert.notEqual(status, 0);
	assert.match(
		stderr,
		/just test: 2 parts failed:\n {2}the Rust tests, cargo test --features test-jobs --test defences\n {2}the Rust tests, cargo test --features test-jobs --test parity\n/,
	);
	// What cargo wrote is still shown where it happened.
	assert.ok(stderr.includes(TWO_PROGRAMS_FAILED));
});

test('every part that failed is named, and none hides the next', async (t) => {
	const { status, stderr, ran } = await run(t, {
		failing: [RUST_TESTS, SCREEN_TESTS, TOOLS_TESTS, SITE_TESTS],
		cargoSays: TWO_PROGRAMS_FAILED,
	});
	assert.deepEqual(ran, EVERYTHING);
	assert.notEqual(status, 0);
	assert.match(
		stderr,
		/just test: 5 parts failed:\n {2}the Rust tests, .* --test defences\n {2}the Rust tests, .* --test parity\n {2}the screen tests, just _screen-test\n {2}the dev tools' tests, just _tools-test\n {2}the docs site's tests, just _site-test\n/,
	);
});

test('Rust tests that fail with no program named still count as failed', async (t) => {
	const { status, stderr, ran } = await run(t, {
		failing: [RUST_TESTS],
		cargoSays: 'error: something else\n',
	});
	assert.deepEqual(ran, EVERYTHING);
	assert.notEqual(status, 0);
	assert.match(stderr, /just test: 1 part failed:\n {2}the Rust tests\n/);
});

test('a build that fails stops the run at once', async (t) => {
	const rustBuild = await run(t, {
		failing: [RUST_BUILD],
		cargoSays: 'error: could not compile\n',
	});
	assert.deepEqual(rustBuild.ran, [INTERFACE_BUILD, RUST_BUILD]);
	assert.notEqual(rustBuild.status, 0);
	assert.doesNotMatch(rustBuild.stderr, /just test:/);

	const interfaceBuild = await run(t, { failing: [INTERFACE_BUILD] });
	assert.deepEqual(interfaceBuild.ran, [INTERFACE_BUILD]);
	assert.notEqual(interfaceBuild.status, 0);
});

test('a process a Rust test leaves behind does not hold the run up', async (t) => {
	const { status, ran } = await run(t, { leavesBehind: true });
	assert.deepEqual(ran, EVERYTHING);
	assert.equal(status, 0);
});

test('a run where everything passes says nothing and succeeds', async (t) => {
	const { status, stderr, ran } = await run(t);
	assert.deepEqual(ran, EVERYTHING);
	assert.equal(status, 0);
	assert.doesNotMatch(stderr, /failed/);
});

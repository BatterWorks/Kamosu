// The build cache's size, as `just dev-start` and `just dev-status` say it
// (#953). A build beside them deletes files while `du` counts, and `du` then
// prints the size and still ends in failure. The recipes run here as they are,
// with a stand-in for `du` first on the path.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const OVER_THE_LIMIT = 54635062642;
const UNDER_THE_LIMIT = 1024;

/** Runs a recipe on a cache folder of the test's own. */
async function run(t, recipe, { du, cache = true }) {
	const folder = await mkdtemp(path.join(os.tmpdir(), 'kamosu-cache-size-'));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const target = path.join(folder, 'target');
	if (cache) await mkdir(target);
	const bin = path.join(folder, 'bin');
	await mkdir(bin);
	if (du) {
		await writeFile(path.join(bin, 'du'), `#!/bin/sh\n${du}\n`);
		await chmod(path.join(bin, 'du'), 0o755);
	}
	return spawnSync('just', [recipe], {
		cwd: repositoryRoot,
		encoding: 'utf8',
		env: { ...process.env, CARGO_TARGET_DIR: target, PATH: `${bin}:${process.env.PATH}` },
	});
}

/** A `du` that prints this size, then fails, as one does when a file vanishes. */
const printsAndFails = (size) => `printf '%s\\t%s\\n' ${size} "$2"; exit 1`;

test('a du that prints a size over the limit and fails still brings the warning', async (t) => {
	const { status, stdout, stderr } = await run(t, '_warn-cache-size', {
		du: printsAndFails(OVER_THE_LIMIT),
	});
	assert.equal(stderr, '');
	assert.match(stdout, /WARNING: build cache .* is 51GB, at or above the 20GB limit/);
	assert.equal(status, 0);
});

test('a du that prints a size under the limit and fails brings nothing', async (t) => {
	const { status, stdout, stderr } = await run(t, '_warn-cache-size', {
		du: printsAndFails(UNDER_THE_LIMIT),
	});
	assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: '', stderr: '' });
});

test('with no cache folder nothing is printed and nothing fails', async (t) => {
	const { status, stdout, stderr } = await run(t, '_warn-cache-size', { cache: false });
	assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: '', stderr: '' });
});

test('dev-status says the size a failing du printed, on one line', async (t) => {
	const { status, stdout, stderr } = await run(t, 'dev-status', {
		du: printsAndFails(OVER_THE_LIMIT),
	});
	assert.equal(stderr, '');
	assert.match(stdout, /^cargo target directory: .* \(51GB\)$/m);
	assert.match(stdout, /WARNING: build cache/);
	assert.equal(status, 0);
});

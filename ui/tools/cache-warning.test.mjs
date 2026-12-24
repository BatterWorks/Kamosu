// `_warn-cache-size` in the justfile judges the build cache's size (#953). These
// run the real recipe through `just`, with a `du` that prints a size and fails
// (as it does when a file vanishes under it), and with no cache folder at all.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const justfile = path.join(repository, 'justfile');

const scratch = await mkdtemp(path.join(tmpdir(), 'kamosu-cache-warning-test-'));
after(() => rm(scratch, { recursive: true, force: true }));

// A `du` that counts 54635062642 bytes and then fails, as a vanished file makes it.
const failingDu = path.join(scratch, 'failing-du-bin');
await mkdir(failingDu, { recursive: true });
await writeFile(
	path.join(failingDu, 'du'),
	'#!/usr/bin/env bash\nprintf \'54635062642\\t%s\\n\' "$2"\nexit 1\n',
);
await chmod(path.join(failingDu, 'du'), 0o755);

function warnCacheSize(target, extraPath) {
	return spawnSync(
		'just',
		[
			'--justfile',
			justfile,
			'--set',
			'target_dir',
			target,
			'--set',
			'build_cache_limit_bytes',
			'1000',
			'_warn-cache-size',
		],
		{
			cwd: repository,
			encoding: 'utf8',
			env: { ...process.env, PATH: extraPath ? `${extraPath}:${process.env.PATH}` : process.env.PATH },
		},
	);
}

test('the cache warning uses the size du printed when du also fails', () => {
	const result = warnCacheSize(path.join(scratch, 'target'), failingDu);

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, '');
	assert.match(result.stdout, /WARNING: build cache .* is 51GB, at or above the/);
	assert.doesNotMatch(result.stdout, /syntax error/);
});

test('the cache warning prints nothing and fails nothing when there is no cache folder', () => {
	const result = warnCacheSize(path.join(scratch, 'no-such-target'));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, '');
	assert.equal(result.stdout, '');
});

// `just check` and `just test` run through this (#616). It decides how much
// of each to run and says so on its first line:
//
// - **full**: everything, exactly as before. Any change outside the
//   documentation, and every run `just release-prepare` makes.
// - **site**: every changed path is documentation or the docs site's (#793):
//   anything under `site/`, and `CHANGELOG.md`, which its changelog page
//   reads. `check` builds the site, which fails on a dead link, and reads what
//   it built; `test` runs the site's tests and the tests that read
//   documentation. Nothing else is built.
// - **docs-only**: every path the branch changed since its merge base on `dev`
//   is documentation the site does not read, so nothing is built. `check` has
//   nothing to look at, since none of its checks reads documentation; `test`
//   runs the tests that do.
// - **remembered pass**: this recipe already passed on these exact contents,
//   in this mode or in a wider one, and the worktree is clean. Nothing runs.
//
// Whatever the mode and the result, `check` ends by naming the docs pages
// that describe code the branch changed, by each page's `describes:` list
// (#800, site/describes.mjs). It prints and never fails.
//
// A pass is recorded under the Cargo target folder, never in Git, keyed by the
// recipe, the hash of the working tree's contents and the mode. The hash is of
// the files as they stand, committed or not, so a run that passed before a
// commit is remembered after it. Only a clean worktree is answered from the
// record: "clean" is the condition the maintainer set, so a dirty one always
// runs.

import { spawnSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pagesReport, pagesToLookAt, readDescriptions } from '../../site/describes.mjs';

const RECIPES = ['check', 'test'];

// What counts as documentation: nothing under it is built, and no test reads
// it but the ones in DOCS_READING_TESTS. That is everything under docs/, and
// every Markdown file at the repository root, so a new one is documentation
// from the start (#658). A root file a test reads is the exception: it sends
// the branch to a full run. Markdown anywhere else may be shipped or read, as
// agent-image/instructions.md is, so it counts as code.
const DOCUMENTATION_FOLDER = 'docs/';
// tests/defences.rs reads SECURITY.md. Searched on 2026-11-19: no other root
// Markdown file is read by anything under src/, tests/, ui/, build.rs, the
// justfile or the Dockerfiles, but the tests in DOCS_READING_TESTS, which
// docs-only mode runs: the quick start test reads README.md (#798). Any
// other test that starts reading one adds it here.
const ROOT_DOCUMENTS_A_TEST_READS = new Set(['SECURITY.md']);

// The docs site (#793): its own folder, and the documentation its build reads.
// A change to any of these builds the site. What else it reads (the tokens in
// ui/src/app.css, Kamosu's fonts, icons and mark) is code, which runs in full
// mode, and full mode builds the site too.
const SITE_FOLDER = 'site/';
const DOCUMENTS_THE_SITE_READS = new Set(['CHANGELOG.md']);
// The one file under site/ that this gate itself runs (#800), so a change to
// it runs the gate's own tests, in full mode, as any other code does.
const SITE_FILES_THE_GATE_RUNS = new Set(['site/describes.mjs']);

// The tests that read documentation, which `just test` runs in docs-only mode
// and in site mode. The Docker Hub page test reads docs/docker-hub/ and the
// site's Runner page; the quick start test reads README.md, the Docker Hub
// overview and the site's install page (#798). Searched on 2026-11-16, and
// again on 2026-12-04: nothing else under src/, tests/, build.rs or ui/ reads
// docs/ or the root Markdown files above. A new test that reads one belongs
// here.
export const DOCS_READING_TESTS = [
	'ui/tools/docker-hub-page.test.mjs',
	'ui/tools/quick-start.test.mjs',
];

// Where the pass records live, inside the Cargo target folder. `just
// dev-clean` deletes only the profile folders, so it keeps them.
const RECORD_FOLDER = 'kamosu-passes';

// Records older than this are swept when a new one is written.
const RECORD_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

// The branch every piece of work is cut from (AGENTS.md, "Branching").
const INTEGRATION_BRANCHES = ['origin/dev', 'dev'];

export function isDocumentation(file) {
	if (file.startsWith(DOCUMENTATION_FOLDER)) {
		return true;
	}
	const atRoot = !file.includes('/');
	return atRoot && file.endsWith('.md') && !ROOT_DOCUMENTS_A_TEST_READS.has(file);
}

export function isSite(file) {
	return (
		(file.startsWith(SITE_FOLDER) && !SITE_FILES_THE_GATE_RUNS.has(file)) ||
		DOCUMENTS_THE_SITE_READS.has(file)
	);
}

// Docs-only when something changed and every change is documentation the
// site does not read; site when every change is documentation or the site's,
// and one of them is the site's. A branch with no change at all runs in full:
// there is nothing to narrow it to.
export function modeFor(changedPaths) {
	if (changedPaths.length === 0) return 'full';
	if (!changedPaths.every((file) => isDocumentation(file) || isSite(file))) return 'full';
	return changedPaths.some(isSite) ? 'site' : 'docs-only';
}

// Each mode's pass answers its own runs and the narrower ones': full answers
// all three, site answers site and docs-only, docs-only only itself.
const ANSWERED_BY = {
	full: ['full'],
	site: ['site', 'full'],
	'docs-only': ['docs-only', 'site', 'full'],
};

function git(root, args, env = {}) {
	const result = spawnSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		env: { ...process.env, ...env },
	});
	if (result.error) {
		throw result.error;
	}
	return result;
}

function gitOut(root, args, env) {
	const result = git(root, args, env);
	if (result.status !== 0) {
		throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
	}
	return result.stdout;
}

const nulSeparated = (text) => text.split('\0').filter((entry) => entry !== '');

// The merge base with the integration branch, or null when there is none to
// compare with, which makes the run full.
export function mergeBase(root) {
	for (const branch of INTEGRATION_BRANCHES) {
		if (git(root, ['rev-parse', '--verify', '--quiet', `${branch}^{commit}`]).status !== 0) {
			continue;
		}
		const result = git(root, ['merge-base', 'HEAD', branch]);
		if (result.status === 0) {
			return result.stdout.trim();
		}
	}
	return null;
}

// Every path that differs from the merge base: committed, staged, unstaged or
// untracked. A rename counts as both of its paths.
export function changedPaths(root, base) {
	const tracked = nulSeparated(gitOut(root, ['diff', '--name-only', '--no-renames', '-z', base]));
	const untracked = nulSeparated(
		gitOut(root, ['ls-files', '--others', '--exclude-standard', '-z']),
	);
	return [...new Set([...tracked, ...untracked])];
}

// The hash of the working tree as Git would commit it after `git add -A`,
// worked out in a throwaway index so the real one is left alone.
export function workingTreeHash(root) {
	const scratch = mkdtempSync(path.join(tmpdir(), 'kamosu-gate-'));
	try {
		const index = path.join(scratch, 'index');
		const real = path.resolve(root, gitOut(root, ['rev-parse', '--git-path', 'index']).trim());
		// Starting from a copy of the real index lets Git skip every file whose
		// stat has not changed. A repository with no index yet starts empty.
		if (existsSync(real)) {
			copyFileSync(real, index);
		}
		const env = { GIT_INDEX_FILE: index };
		gitOut(root, ['add', '--all', '--', ':/'], env);
		return gitOut(root, ['write-tree'], env).trim();
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

export function isClean(root) {
	return gitOut(root, ['status', '--porcelain', '--untracked-files=all']).trim() === '';
}

export function recordFolder(root, env = process.env) {
	return path.resolve(root, env.CARGO_TARGET_DIR || 'target', RECORD_FOLDER);
}

const recordName = (recipe, tree, mode) => `${recipe}-${tree}-${mode}`;

// The earlier pass that answers this run, or null. A wider pass answers a
// narrower run; a narrower pass never answers a wider one.
export function rememberedPass(folder, recipe, tree, mode) {
	for (const candidate of ANSWERED_BY[mode]) {
		const file = path.join(folder, recordName(recipe, tree, candidate));
		try {
			return { mode: candidate, at: statSync(file).mtime };
		} catch {
			// Not recorded in that mode.
		}
	}
	return null;
}

export function recordPass(folder, recipe, tree, mode, now = Date.now()) {
	mkdirSync(folder, { recursive: true });
	writeFileSync(
		path.join(folder, recordName(recipe, tree, mode)),
		`${new Date(now).toISOString()}\n`,
	);
	for (const name of readdirSync(folder)) {
		const file = path.join(folder, name);
		try {
			if (now - statSync(file).mtimeMs > RECORD_LIFETIME_MS) {
				rmSync(file, { force: true });
			}
		} catch {
			// Swept by another run at the same moment.
		}
	}
}

// What each recipe runs in each mode, as commands from the repository root.
// `_check-full` and `_test-full` include the site's own two. No other check in
// `_check-full` reads documentation (formatters, lints and freshness gates all
// look at code), so a docs-only `check` runs nothing.
export function stepsFor(recipe, mode) {
	if (mode === 'full') {
		return [['just', [`_${recipe}-full`]]];
	}
	const documentation = [['node', ['--test', ...DOCS_READING_TESTS]]];
	if (mode === 'site') {
		return recipe === 'check'
			? [['just', ['_site-check']]]
			: [...documentation, ['just', ['_site-test']]];
	}
	return recipe === 'check' ? [] : documentation;
}

function runStep(root, [command, args]) {
	const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
	if (result.error) {
		throw result.error;
	}
	return result.status ?? 1;
}

// One run of a recipe. Returns its exit status. `run` and `log` are seams for
// the tests; everything else is read from the repository at `root`.
export function gate({
	root,
	recipe,
	env = process.env,
	run = (step) => runStep(root, step),
	log = (line) => console.log(line),
}) {
	if (!RECIPES.includes(recipe)) {
		throw new Error(`gate: unknown recipe "${recipe}", expected one of ${RECIPES.join(', ')}`);
	}
	const asked = env.KAMOSU_CHECK_MODE ?? '';
	if (asked !== '' && asked !== 'full') {
		throw new Error(`gate: KAMOSU_CHECK_MODE is "${asked}", and only "full" is understood`);
	}
	const forced = asked === 'full';
	// The pages named at the end compare with dev even when a release forces
	// full mode, so the merge base is found either way.
	const base = mergeBase(root);
	const changed = base === null ? [] : changedPaths(root, base);
	const mode = forced || base === null ? 'full' : modeFor(changed);
	const tree = workingTreeHash(root);
	const folder = recordFolder(root, env);

	// `just check` ends, whatever its result, by naming the docs pages that
	// describe code the branch changed (#800). It prints; it never fails.
	const namePages = (status) => {
		if (recipe === 'check') {
			for (const line of pagesReport(pagesToLookAt(readDescriptions(root), changed))) log(line);
		}
		return status;
	};

	if (!forced && isClean(root)) {
		const earlier = rememberedPass(folder, recipe, tree, mode);
		if (earlier) {
			log(
				`just ${recipe}: remembered pass. These exact contents passed in ${earlier.mode} mode at ${earlier.at.toISOString()}, and the worktree is clean, so nothing runs.`,
			);
			return namePages(0);
		}
	}

	const why = forced
		? 'every check, as a release asks'
		: mode === 'docs-only'
			? 'only documentation changed since dev, so nothing is built'
			: mode === 'site'
				? 'only documentation and the docs site changed since dev, so only the site is built'
				: 'something beside documentation changed since dev';
	log(`just ${recipe}: ${mode} mode (${why}).`);

	for (const step of stepsFor(recipe, mode)) {
		const status = run(step);
		if (status !== 0) {
			return namePages(status);
		}
	}

	if (workingTreeHash(root) === tree) {
		recordPass(folder, recipe, tree, mode);
	} else {
		log(`just ${recipe}: the files changed during the run, so this pass is not remembered.`);
	}
	return namePages(0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const root = gitOut(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
	process.exitCode = gate({ root, recipe: process.argv[2] });
}

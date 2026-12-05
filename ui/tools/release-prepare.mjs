#!/usr/bin/env node

// `just release-prepare <version>`: the first of the two release commands
// (ADR 0047). It opens pull requests and a draft release, and stops. It never
// merges anything, never pushes to `dev` or `main`, and ticks no box on
// anyone's behalf.
//
// The first run cuts `docs/release-v<version>` off `dev`, sets the version in
// the four version files, dates the changelog's Unreleased section, runs
// `just check` and `just test`, and opens the version-bump pull request into
// `dev`, carrying the release checklist, beside a draft GitHub Release made
// from the changelog section. The review happens on that pull request, so a
// fix it needs is committed to the bump branch; a run while the pull request
// is open tests and pushes such a commit. Once the bump has merged, the next
// run opens the `dev` to `main` release pull request, which carries no
// checklist.
//
// Before the gates, each run that has a commit to test retakes every picture
// the docs show with `just docs-pictures` and commits the ones that changed
// on the bump branch, so the release ships pictures of itself. The bump pull
// request names every picture the branch changed, in its body when it opens
// and in a comment for a later commit that changed more, for the maintainer
// to see before approving the release (#801).
//
// Every run works out where the release stands from git and GitHub rather
// than from local notes, so re-running after any step, or after a crash,
// resumes at the first step not yet done instead of repeating one.

import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	VERSION_FILES,
	compareVersions,
	hasEntries,
	latestReleaseVersion,
	parseVersion,
	releaseHeadingPrefix,
	releaseNotes,
	picturesComment,
	picturesSection,
	releaseSection,
	renameUnreleased,
	renderChecklist,
	setVersions,
	undefinedReferences,
	unreleasedSection,
	versionDisagreements,
} from './release-common.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const REMOTE = 'origin';
const DEVELOPMENT = 'dev';
const MAIN = 'main';

// What a bump must pass before it is pushed: the repository's own gates.
const CHECKS = ['check', 'test'];

// The recipe that retakes every picture the docs show (#792, #801).
const PICTURES = 'docs-pictures';

class Refusal extends Error {}

function refuse(check, detail) {
	throw new Refusal(`release-prepare refused (${check}): ${detail}`);
}

function run(command, args, options = {}) {
	const result = spawnSync(command, args, {
		cwd: repositoryRoot,
		encoding: 'utf8',
		...options,
	});
	if (result.error) {
		throw result.error;
	}
	return result;
}

function checked(command, args) {
	const result = run(command, args);
	if (result.status !== 0) {
		throw new Error(
			`${command} ${args.join(' ')} failed: ${result.stderr.trim() || result.stdout.trim() || `exit ${result.status}`}`,
		);
	}
	return result.stdout.trim();
}

const git = (...args) => checked('git', args);
const gh = (...args) => checked('gh', args);

function refExists(ref) {
	return run('git', ['rev-parse', '--verify', '--quiet', ref]).status === 0;
}

function remoteBranch(branch) {
	return `refs/remotes/${REMOTE}/${branch}`;
}

function devChangelog() {
	return git('show', `${REMOTE}/${DEVELOPMENT}:CHANGELOG.md`);
}

function today() {
	const now = new Date();
	const pad = (value) => String(value).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

async function readRepositoryFile(file) {
	return readFile(path.join(repositoryRoot, file), 'utf8');
}

async function readVersionFiles() {
	const files = {};
	for (const file of VERSION_FILES) {
		files[file] = await readRepositoryFile(file);
	}
	return files;
}

// ---------------------------------------------------------------------------
// Step 1: refuse before touching anything

function requireCleanTree() {
	const status = git('status', '--porcelain', '--untracked-files=all');
	if (status !== '') {
		refuse('clean working tree', `commit, stash or remove these first:\n${status}`);
	}
}

function requireNewVersion(version) {
	const tags = git('tag', '--list', 'v*').split('\n').filter(Boolean);
	const latest = latestReleaseVersion(tags);
	if (latest !== null && compareVersions(version, latest) <= 0) {
		refuse('version', `${version} is not higher than the latest release tag, v${latest}.`);
	}
}

function requireUnreleasedEntries() {
	const section = unreleasedSection(devChangelog());
	if (!section || !hasEntries(section.body)) {
		refuse(
			'changelog',
			`"## Unreleased" in CHANGELOG.md on ${DEVELOPMENT} has no entries, so there is nothing to release.`,
		);
	}
}

// ---------------------------------------------------------------------------
// Where the release stands on GitHub

function existingRelease(tag) {
	const result = run('gh', ['release', 'view', tag, '--json', 'isDraft,url']);
	if (result.status === 0) {
		return JSON.parse(result.stdout);
	}
	if (/release not found/i.test(result.stderr)) {
		return null;
	}
	throw new Error(`gh release view ${tag} failed: ${result.stderr.trim()}`);
}

// A merged pull request wins over an open one, and an open one over a closed
// one, so a branch reused after a rejected attempt still resolves.
function bumpPullRequest(branch) {
	const pulls = JSON.parse(
		gh(
			'pr',
			'list',
			'--head',
			branch,
			'--base',
			DEVELOPMENT,
			'--state',
			'all',
			'--json',
			'number,url,state',
		),
	);
	for (const state of ['MERGED', 'OPEN', 'CLOSED']) {
		const pull = pulls.find((candidate) => candidate.state === state);
		if (pull) {
			return pull;
		}
	}
	return null;
}

// GitHub allows one open pull request per head and base, so an open one made
// for another version would block this release rather than stand in for it.
function openReleasePullRequest(version) {
	const pulls = JSON.parse(
		gh(
			'pr',
			'list',
			'--head',
			DEVELOPMENT,
			'--base',
			MAIN,
			'--state',
			'open',
			'--json',
			'number,url,title',
		),
	);
	const pull = pulls[0] ?? null;
	if (pull && pull.title !== `Release v${version}`) {
		refuse(
			'release pull request',
			`${pull.url} is already open from ${DEVELOPMENT} into ${MAIN} as "${pull.title}", not "Release v${version}". Close it or finish that release first.`,
		);
	}
	return pull;
}

// ---------------------------------------------------------------------------
// Steps 2 to 4: the version-bump pull request

function switchToBumpBranch(branch) {
	if (refExists(`refs/heads/${branch}`)) {
		git('switch', branch);
		console.log(`Resuming on ${branch}.`);
		return;
	}
	if (refExists(remoteBranch(branch))) {
		git('switch', '--create', branch, '--track', `${REMOTE}/${branch}`);
		console.log(`Resuming on ${branch}, checked out from ${REMOTE}.`);
		return;
	}
	requireUnreleasedEntries();
	git('switch', '--create', branch, '--no-track', `${REMOTE}/${DEVELOPMENT}`);
	console.log(`Cut ${branch} from ${REMOTE}/${DEVELOPMENT}.`);
}

// The bump is made once. When the branch already has the dated section, the
// bump commit exists and nothing is rewritten: a version file edited after it
// is for checkBump to judge, not for this to overwrite. The tree was clean
// when the run started, so a crash before the commit leaves edits that the
// clean-tree check refuses on the next run.
async function applyBump(version) {
	const changelog = await readRepositoryFile('CHANGELOG.md');
	if (releaseSection(changelog, version)) {
		return;
	}
	const unreleased = unreleasedSection(changelog);
	if (!unreleased) {
		refuse(
			'changelog',
			`CHANGELOG.md has neither "## Unreleased" nor a "${releaseHeadingPrefix(version)}" section.`,
		);
	}

	const files = await readVersionFiles();
	let bumped;
	try {
		bumped = setVersions(files, version);
	} catch (error) {
		refuse('version files', error.message);
	}
	for (const file of VERSION_FILES) {
		if (bumped[file] !== files[file]) {
			await writeFile(path.join(repositoryRoot, file), bumped[file]);
		}
	}
	await writeFile(
		path.join(repositoryRoot, 'CHANGELOG.md'),
		renameUnreleased(changelog, version, today()),
	);
	if (git('status', '--porcelain') === '') {
		return;
	}
	git('add', '--', ...VERSION_FILES, 'CHANGELOG.md');
	git(
		'commit',
		'--quiet',
		'-m',
		`docs: prepare the v${version} release`,
		'-m',
		`Sets the version to ${version} in ${VERSION_FILES.join(', ')}, and dates the changelog's Unreleased section as v${version}. Made by \`just release-prepare ${version}\`.`,
	);
	console.log(`Committed the version bump to ${version}.`);
}

// Step 3. The cheap checks run first so a typo does not cost a full test run.
// The branch is pushed only after `just check` and `just test` pass, so when
// the remote branch already holds this exact commit, they are not run again.
async function checkBump(version, branch) {
	const disagreements = versionDisagreements(await readVersionFiles(), version);
	if (disagreements.length > 0) {
		refuse('version files', `these do not say ${version}: ${disagreements.join(', ')}.`);
	}

	const changelog = await readRepositoryFile('CHANGELOG.md');
	const section = releaseSection(changelog, version);
	if (!section || !hasEntries(section.body)) {
		refuse(
			'changelog',
			`the "${releaseHeadingPrefix(version)}" section of CHANGELOG.md has no entries.`,
		);
	}
	const missing = undefinedReferences(changelog, section.body);
	if (missing.length > 0) {
		refuse(
			'changelog links',
			`the v${version} section references ${missing.join(', ')} with no link definition. Add a "[#N]: <url>" line for each at the foot of the section.`,
		);
	}

	if (isPushed(branch)) {
		console.log(
			`${branch} is already pushed at this commit, which passed \`just check\` and \`just test\` before the push.`,
		);
		return;
	}

	retakePictures(version, branch);

	for (const recipe of CHECKS) {
		console.log(
			`\nRunning \`just ${recipe}\`. A cold build takes several minutes; its output follows.\n`,
		);
		// Full mode, whatever the branch changed and whatever passed before:
		// a release is the one run with no shortcut (#616, ui/tools/gate.mjs).
		const result = spawnSync('just', [recipe], {
			cwd: repositoryRoot,
			stdio: 'inherit',
			env: { ...process.env, KAMOSU_CHECK_MODE: 'full' },
		});
		if (result.error) {
			throw result.error;
		}
		if (result.status !== 0) {
			refuse(
				`just ${recipe}`,
				`it exited with status ${result.status}. Fix the failure on ${branch}, commit it, and run this again.`,
			);
		}
	}
}

// The paths `git status` names, untracked files one by one.
function changedPaths() {
	// Not through `git()`, whose trim would take the first entry's leading
	// space, the half of its status that says it is unstaged.
	const result = run('git', ['status', '--porcelain', '-z', '--untracked-files=all']);
	if (result.status !== 0) {
		throw new Error(`git status failed: ${result.stderr.trim()}`);
	}
	return result.stdout
		.split('\0')
		.filter(Boolean)
		.map((entry) => entry.slice(3));
}

// Every picture the docs show, taken again from this commit's Sample Library,
// and the ones that changed committed to the bump branch, so the gates below
// test them and the release ships them (#801). The tree was clean when the run
// started, so whatever the run changed is its doing. It writes pictures and
// nothing else, and anything else it changed is left for a person to read.
function retakePictures(version, branch) {
	console.log(
		`\nRunning \`just ${PICTURES}\` to take every picture the docs show again. It builds the Sample Library and takes each picture on an instance of its own, which takes several minutes; its output follows.\n`,
	);
	const result = spawnSync('just', [PICTURES], { cwd: repositoryRoot, stdio: 'inherit' });
	if (result.error) {
		throw result.error;
	}
	if (result.status !== 0) {
		refuse(
			'pictures',
			`\`just ${PICTURES}\` exited with status ${result.status}, so a picture's steps no longer reach its screen. Its output above names the picture, and .dev/docs-pictures/ holds where it stopped. Fix it on ${branch}, commit it, and run this again.`,
		);
	}
	const changed = changedPaths();
	const others = changed.filter((file) => !file.endsWith('.png'));
	if (others.length > 0) {
		refuse(
			'pictures',
			`\`just ${PICTURES}\` changed files that are not pictures: ${others.join(', ')}. Read what changed, put the tree back as it was, and run this again.`,
		);
	}
	if (changed.length === 0) {
		console.log('Every picture came out as it is committed.');
		return;
	}
	git('add', '--', ...changed);
	git(
		'commit',
		'--quiet',
		'-m',
		`docs: retake the pictures for v${version}`,
		'-m',
		`Taken again from this release's Sample Library by \`just ${PICTURES}\`, run by \`just release-prepare ${version}\`.`,
	);
	console.log(`Committed ${changed.length} retaken picture${changed.length === 1 ? '' : 's'}.`);
}

// The pictures a range of commits added or changed, read from git, so a run
// that stopped between committing them and naming them still names them on
// the next run.
function picturesIn(range) {
	return git('diff', '--name-only', '--diff-filter=AM', '-z', range, '--', '*.png')
		.split('\0')
		.filter(Boolean);
}

// The remote branch must not hold a commit the local one lacks. Such a commit
// was pushed some other way, so no run of this command tested it, and pushing
// over it would fail only after a full test run.
function requireRemoteNotAhead(branch) {
	if (
		refExists(remoteBranch(branch)) &&
		run('git', ['merge-base', '--is-ancestor', remoteBranch(branch), 'HEAD']).status !== 0
	) {
		refuse(
			'bump branch',
			`${REMOTE}/${branch} has commits the local ${branch} lacks, so they were pushed without this command testing them. Bring them in with \`git pull --ff-only\`, run \`just check\` and \`just test\` yourself, since this command does not test a commit already on ${REMOTE}, and run this again.`,
		);
	}
}

function isPushed(branch) {
	return (
		refExists(remoteBranch(branch)) &&
		git('rev-parse', remoteBranch(branch)) === git('rev-parse', 'HEAD')
	);
}

function pushBranch(branch) {
	if (isPushed(branch)) {
		return;
	}
	git('push', '--quiet', '--set-upstream', REMOTE, branch);
	console.log(`Pushed ${branch}.`);
}

function bumpPullRequestBody(version, branch, pictures) {
	return `Sets the version to ${version} in ${VERSION_FILES.map((file) => `\`${file}\``).join(', ')}, and renames the changelog's \`## Unreleased\` section to \`## v${version} - <date>\`, leaving a new, empty \`## Unreleased\` above it.

The version files agree, every \`[#N]\` in the section has a link definition, and \`just check\` and \`just test\` passed on this branch.

The release is reviewed here, before this merges. Commit any fix the review needs to \`${branch}\` and run \`just release-prepare ${version}\` again, which tests and pushes it, so the fix ships in this release. \`just release-publish ${version}\` refuses while any box below is unticked. Tick each box only after doing the check it names, as \`docs/releasing.md\` describes it. From now until the release has merged into \`${MAIN}\`, nothing else may merge into \`${DEVELOPMENT}\`. Publishing waits for the maintainer to approve the release title and notes.

Made by \`just release-prepare ${version}\`. Once this has merged, run it again to open the release pull request into \`${MAIN}\`.

${picturesSection(version, pictures)}

## Release checklist

${renderChecklist()}
`;
}

// The notes come from the changelog passed in: the bump branch's before the
// bump merges, and `dev`'s after.
function ensureDraftRelease(version, release, changelog) {
	if (release) {
		console.log(`The draft release already exists: ${release.url}`);
		return release.url;
	}
	const tag = `v${version}`;
	const url = gh(
		'release',
		'create',
		tag,
		'--draft',
		'--target',
		MAIN,
		'--title',
		tag,
		'--notes',
		releaseNotes(changelog, version),
	);
	console.log(`Created the draft release: ${url}`);
	return url;
}

// A run while the bump is open brings it up to date instead of opening a
// second one: a commit made on the branch for the review is checked,
// including `just check` and `just test`, and pushed, and a draft release lost to a crash
// is created.
async function prepareBump(version, branch, bump, release) {
	switchToBumpBranch(branch);
	requireRemoteNotAhead(branch);
	await applyBump(version);
	await checkBump(version, branch);
	let pullUrl;
	if (bump) {
		pullUrl = bump.url;
		console.log(`The version-bump pull request is open: ${pullUrl}`);
		// A commit this run is about to push may hold pictures the pull
		// request does not name yet. Named before the push, so a run that
		// stops in between names them again rather than not at all.
		if (!isPushed(branch)) {
			const from = refExists(remoteBranch(branch))
				? remoteBranch(branch)
				: `${REMOTE}/${DEVELOPMENT}`;
			const pictures = picturesIn(`${from}..HEAD`);
			if (pictures.length > 0) {
				gh('pr', 'comment', pullUrl, '--body', picturesComment(version, pictures));
				console.log(`Named ${pictures.length} more retaken pictures on ${pullUrl}.`);
			}
		}
		pushBranch(branch);
	} else {
		pushBranch(branch);
		pullUrl = gh(
			'pr',
			'create',
			'--base',
			DEVELOPMENT,
			'--head',
			branch,
			'--title',
			`Prepare the v${version} release`,
			'--body',
			bumpPullRequestBody(version, branch, picturesIn(`${REMOTE}/${DEVELOPMENT}...HEAD`)),
		);
		console.log(`Opened the version-bump pull request: ${pullUrl}`);
	}
	const releaseUrl = ensureDraftRelease(version, release, await readRepositoryFile('CHANGELOG.md'));
	console.log(`
Next: work through the checklist on ${pullUrl}. Commit any fix the review needs to ${branch} and run \`just release-prepare ${version}\` again to test and push it. Draft the release title and notes on ${releaseUrl}; the maintainer approves them, after seeing the pictures ${pullUrl} names as retaken. Nothing else may merge into ${DEVELOPMENT} until the release is published. Once every box is ticked, merge the pull request into ${DEVELOPMENT} and run \`just release-prepare ${version}\` again to open the release pull request.`);
}

// ---------------------------------------------------------------------------
// Step 5: the release pull request

function releasePullRequestBody(version, bump) {
	return `Releases v${version}: merges \`${DEVELOPMENT}\` into \`${MAIN}\`.

The release was reviewed on the version-bump pull request, ${bump.url}. \`just release-publish ${version}\` merges this pull request, and refuses while any box in that pull request's checklist is unticked. Publishing waits for the maintainer to approve the release title and notes.
`;
}

async function prepareRelease(version, bump, release) {
	const changelog = devChangelog();
	if (!releaseSection(changelog, version)) {
		refuse(
			'changelog',
			`the version-bump pull request has merged, but CHANGELOG.md on ${DEVELOPMENT} has no "${releaseHeadingPrefix(version)}" section.`,
		);
	}

	let pullUrl;
	const existing = openReleasePullRequest(version);
	if (existing) {
		pullUrl = existing.url;
		console.log(`The release pull request is already open: ${pullUrl}`);
	} else {
		pullUrl = gh(
			'pr',
			'create',
			'--base',
			MAIN,
			'--head',
			DEVELOPMENT,
			'--title',
			`Release v${version}`,
			'--body',
			releasePullRequestBody(version, bump),
		);
		console.log(`Opened the release pull request: ${pullUrl}`);
	}

	const releaseUrl = ensureDraftRelease(version, release, changelog);

	console.log(`
Next: give the maintainer the release title and notes on ${releaseUrl} to approve, with every picture ${bump.url} names as retaken. \`just release-publish ${version}\` merges ${pullUrl}, and runs only after that approval.`);
}

// ---------------------------------------------------------------------------

function usage(message) {
	console.error(`release-prepare: ${message}`);
	console.error('Usage: just release-prepare <version>   (for example 0.2.0)');
	process.exit(2);
}

async function main() {
	const argv = process.argv.slice(2);
	if (argv.length !== 1) {
		usage('expected exactly one argument, the version.');
	}
	const [version] = argv;
	if (!parseVersion(version)) {
		refuse('version', `"${version}" is not a bare semantic version such as 0.2.0.`);
	}
	const branch = `docs/release-v${version}`;
	const tag = `v${version}`;

	requireCleanTree();
	git('fetch', '--quiet', '--prune', '--tags', REMOTE);
	requireNewVersion(version);

	const release = existingRelease(tag);
	if (release && !release.isDraft) {
		refuse('version', `${tag} is already published: ${release.url}`);
	}

	const bump = bumpPullRequest(branch);
	if (bump?.state === 'MERGED') {
		await prepareRelease(version, bump, release);
	} else if (bump?.state === 'OPEN') {
		await prepareBump(version, branch, bump, release);
	} else if (bump?.state === 'CLOSED' && refExists(remoteBranch(branch))) {
		// Once the branch is gone the closed pull request is history, and the
		// next run starts over with a new one.
		refuse(
			'bump pull request',
			`${bump.url} was closed without merging. Reopen it, or delete the ${branch} branch on ${REMOTE} and locally to start over.`,
		);
	} else {
		await prepareBump(version, branch, null, release);
	}
}

try {
	await main();
} catch (error) {
	if (error instanceof Refusal) {
		console.error(error.message);
		process.exit(1);
	}
	throw error;
}

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
	CHECKLIST_ITEMS,
	VERSION_FILES,
	compareVersions,
	hasEntries,
	latestReleaseVersion,
	parseChecklist,
	parseVersion,
	picturesComment,
	picturesSection,
	readVersions,
	releaseNotes,
	releaseSection,
	renameUnreleased,
	renderChecklist,
	setVersions,
	undefinedReferences,
	unreleasedSection,
	versionDisagreements,
} from './release-common.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('accepts only bare semantic versions', () => {
	assert.deepEqual(parseVersion('2.7.0'), [2, 7, 0]);
	assert.deepEqual(parseVersion('10.0.12'), [10, 0, 12]);
	for (const invalid of ['v2.7.0', '2.7', '2.7.0-rc.1', '2.07.0', '2.7.0+b', '']) {
		assert.equal(parseVersion(invalid), null, invalid);
	}
});

test('compares versions numerically, not as text', () => {
	assert.equal(compareVersions('2.10.0', '2.9.9'), 1);
	assert.equal(compareVersions('2.6.1', '2.6.1'), 0);
	assert.equal(compareVersions('1.99.99', '2.0.0'), -1);
});

test('the latest release ignores tags that are not v<version>', () => {
	assert.equal(
		latestReleaseVersion(['v2.6.0', 'v2.10.0', 'v2.9.1', 'podman-v3.0.0', '3.0.0', 'v4.0']),
		'2.10.0',
	);
	assert.equal(latestReleaseVersion([]), null);
});

const CHANGELOG = `# Changelog

## Unreleased

### Added
- A new thing. [#12]

### Fixed
- An old thing, see [#3] and [#9]. [#14]

[#12]: https://example.test/issues/12
[#14]: https://example.test/issues/14

## v1.0.0 - 2026-01-01

### Added
- The first thing. [#3]

[#3]: https://example.test/issues/3
`;

test('finds the Unreleased section up to the next release heading', () => {
	const section = unreleasedSection(CHANGELOG);
	assert.match(section.body, /A new thing/);
	assert.match(section.body, /### Fixed/);
	assert.doesNotMatch(section.body, /The first thing/);
	assert.equal(unreleasedSection('# Changelog\n\n## v1.0.0 - x\n'), null);
});

test('a section needs a list entry, not just headings or prose', () => {
	assert.equal(hasEntries(unreleasedSection(CHANGELOG).body), true);
	assert.equal(hasEntries('\n### Added\n\nSome intro prose.\n\n[#1]: https://x\n'), false);
});

test('dates the Unreleased section and leaves an empty one above it', () => {
	const renamed = renameUnreleased(CHANGELOG, '1.1.0', '2026-10-02');
	assert.match(renamed, /^# Changelog\n\n## Unreleased\n\n## v1\.1\.0 - 2026-10-02\n\n### Added$/m);
	assert.equal(hasEntries(unreleasedSection(renamed).body), false);
	assert.match(releaseSection(renamed, '1.1.0').body, /A new thing/);
	assert.throws(
		() => renameUnreleased('# Changelog\n\n## v1.0.0 - x\n', '1.2.0', '2026-10-02'),
		/no "## Unreleased"/,
	);
});

test('names references with no link definition anywhere in the file', () => {
	const body = unreleasedSection(CHANGELOG).body;
	// #3 is defined under v1.0.0, which still counts; #9 is defined nowhere.
	assert.deepEqual(undefinedReferences(CHANGELOG, body), ['#9']);
});

test('release notes drop the heading and carry definitions from elsewhere', () => {
	const renamed = renameUnreleased(CHANGELOG, '1.1.0', '2026-10-02');
	const notes = releaseNotes(renamed, '1.1.0');
	assert.doesNotMatch(notes, /^## /m);
	assert.match(notes, /^### Added\n- A new thing\. \[#12\]/);
	assert.match(
		notes,
		/\[#14\]: https:\/\/example\.test\/issues\/14\n\n\[#3\]: https:\/\/example\.test\/issues\/3\n$/,
	);
	assert.equal((notes.match(/^\[#12\]:/gm) ?? []).length, 1);
	assert.throws(() => releaseNotes(renamed, '9.9.9'), /no "## v9\.9\.9 - "/);
});

async function realVersionFiles() {
	const files = {};
	for (const file of VERSION_FILES) {
		files[file] = await readFile(path.join(repositoryRoot, file), 'utf8');
	}
	return files;
}

test('sets the version in the real files without moving anything else', async () => {
	const files = await realVersionFiles();
	const current = readVersions(files)['Cargo.toml'];
	assert.deepEqual(versionDisagreements(files, current), []);

	const bumped = setVersions(files, '99.0.0');
	assert.deepEqual(versionDisagreements(bumped, '99.0.0'), []);
	for (const [file, before] of Object.entries(files)) {
		const after = bumped[file].split('\n');
		const changed = before.split('\n').filter((line, index) => line !== after[index]);
		const expected = file === 'ui/package-lock.json' ? 2 : 1;
		assert.equal(changed.length, expected, `${file} changed ${changed.length} lines`);
		assert.equal(bumped[file].split('\n').length, before.split('\n').length, file);
	}
	// A dependency that happens to share the old version is left alone.
	assert.equal(setVersions(bumped, current)['Cargo.lock'], files['Cargo.lock']);
});

test('reports each file whose version disagrees', async () => {
	const files = setVersions(await realVersionFiles(), '3.0.0');
	files['ui/package.json'] = files['ui/package.json'].replace(
		'"version": "3.0.0"',
		'"version": "2.9.0"',
	);
	const lock = JSON.parse(files['ui/package-lock.json']);
	lock.packages[''].version = '2.9.1';
	files['ui/package-lock.json'] = JSON.stringify(lock, null, 2);
	assert.deepEqual(versionDisagreements(files, '3.0.0'), [
		'ui/package.json (2.9.0)',
		'ui/package-lock.json packages[""] (2.9.1)',
	]);
});

test('a version field inside another Cargo.toml table is not the package version', () => {
	const files = {
		'Cargo.toml':
			'[package]\nname = "app"\nkeywords = ["a", "b"]\nversion = "1.0.0"\n\n[dependencies]\nversion = "7"\n',
		'Cargo.lock': '[[package]]\nname = "app"\nversion = "1.0.0"\n',
		'ui/package.json': '{\n  "version": "1.0.0"\n}\n',
		'ui/package-lock.json':
			'{\n  "version": "1.0.0",\n  "packages": {\n    "": {\n      "version": "1.0.0"\n    }\n  }\n}\n',
	};
	const bumped = setVersions(files, '1.1.0');
	assert.match(bumped['Cargo.toml'], /^version = "1\.1\.0"$/m);
	assert.match(bumped['Cargo.toml'], /^version = "7"$/m);
});

test('renders every item unticked', () => {
	assert.equal(CHECKLIST_ITEMS.length, 12);
	assert.equal(renderChecklist(), CHECKLIST_ITEMS.map((item) => `- [ ] ${item}`).join('\n'));
});

test('parses a freshly rendered checklist as all unticked', () => {
	const parsed = parseChecklist(`Intro.\n\n${renderChecklist()}\n`);
	assert.deepEqual(parsed.missing, []);
	assert.equal(parsed.items.length, CHECKLIST_ITEMS.length);
	assert.ok(parsed.items.every((item) => item.checked === false));
});

test('reads ticks, and reports edited or deleted items as missing', () => {
	let body = renderChecklist().replace(
		`- [ ] ${CHECKLIST_ITEMS[0]}`,
		`- [x] ${CHECKLIST_ITEMS[0]}`,
	);
	body = body.replace(`- [ ] ${CHECKLIST_ITEMS[1]}`, `- [X] ${CHECKLIST_ITEMS[1]}`);
	body = body.replace(`- [ ] ${CHECKLIST_ITEMS[3]}`, '- [x] No ADR is contradicted, probably.');
	body = body.replace(`- [ ] ${CHECKLIST_ITEMS[7]}`, '');
	const parsed = parseChecklist(body.replace(/\n/g, '\r\n'));
	assert.deepEqual(parsed.missing, [CHECKLIST_ITEMS[3], CHECKLIST_ITEMS[7]]);
	assert.deepEqual(
		parsed.items.map((item) => item.checked),
		[true, true, false, false, false, false, false, false, false, false],
	);
});

test('a ticked box inside pasted output does not tick the real item', () => {
	// Output someone pasted above the list would hold the first match if
	// fenced lines were read.
	const last = CHECKLIST_ITEMS.at(-1);
	const parsed = parseChecklist(`\`\`\`text\n- [x] ${last}\n\`\`\`\n\n${renderChecklist()}`);
	assert.equal(parsed.items.find((item) => item.text === last).checked, false);
});

test('the checklist asks for what an After upgrading step needs of the public demo, which the release moves (#801)', () => {
	assert.ok(
		CHECKLIST_ITEMS.includes(
			'Every step under `### After upgrading` that a Demo needs is made on the public demo before the release moves it.',
		),
	);
});

test('the bump names every picture it retook, or says none changed (#801)', () => {
	const named = picturesSection('1.1.0', ['docs/a.png', 'site/b.png']);
	assert.match(named, /^## Pictures this release retook\n/);
	assert.match(named, /\n- `docs\/a\.png`\n- `site\/b\.png`$/);
	assert.match(named, /before approving the release/);
	const none = picturesSection('1.1.0', []);
	assert.match(none, /each came out as it is committed/);
	assert.doesNotMatch(none, /^- /m);
	assert.match(
		picturesComment('1.1.0', ['docs/a.png']),
		/approving v1\.1\.0[\s\S]*\n- `docs\/a\.png`\n$/,
	);
});

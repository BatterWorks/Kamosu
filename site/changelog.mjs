// The changelog page (#793) is CHANGELOG.md as it stands, never a second
// copy. The site shows the latest release, so the page leaves out the file's
// own title, which the page's title replaces, and the section of changes not
// yet released. A link the file makes to another file of the repository,
// such as `[SECURITY.md](SECURITY.md)`, points at that file on GitHub, since
// the site does not hold it.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { REPOSITORY } from './kamosu-look.mjs';

export const CHANGELOG = path.join(REPOSITORY, 'CHANGELOG.md');

/** Where a file of the repository is read on GitHub. */
export const REPOSITORY_FILES = 'https://github.com/BatterWorks/Kamosu/blob/main/';

/** A link to a file of the repository, written from its root, sent to GitHub. */
export function repositoryLinks(text) {
	return text.replace(
		/\]\((?![a-z][a-z0-9+.-]*:|#|\/)([^)\s]+)\)/gi,
		(_, target) => `](${REPOSITORY_FILES}${target.replace(/^\.\//, '')})`,
	);
}

/** CHANGELOG.md without its `# Changelog` title or its `## Unreleased` section. */
export function releasedOnly(text) {
	const lines = text.split('\n');
	const kept = [];
	let skipping = false;
	for (const line of lines) {
		if (/^# /.test(line)) continue;
		if (/^## /.test(line)) skipping = /^## Unreleased\s*$/i.test(line);
		if (!skipping) kept.push(line);
	}
	return repositoryLinks(kept.join('\n').replace(/^\s+/, ''));
}

/** A content loader holding the one entry `changelog`, rendered by Astro. */
export function changelogLoader() {
	return {
		name: 'kamosu-changelog',
		async load({ store, renderMarkdown, watcher }) {
			const load = async () => {
				const body = releasedOnly(await readFile(CHANGELOG, 'utf8'));
				store.clear();
				store.set({ id: 'changelog', data: {}, body, rendered: await renderMarkdown(body) });
			};
			watcher?.add(CHANGELOG);
			watcher?.on('change', (changed) => {
				if (path.resolve(changed) === CHANGELOG) load();
			});
			await load();
		},
	};
}

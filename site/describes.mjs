// Which pages describe which code (#800). A page names the code it describes
// in its frontmatter, as `describes:`, a list of repository paths: a file, or
// a folder written with its closing slash, which covers everything under it.
//
//     describes:
//       - src/config.rs
//       - ui/src/routes/plan/
//
// `just check` reads these to name the pages a branch should look at, since a
// change to what a person sees or does updates its page in the same commit,
// as it adds its changelog line (AGENTS.md, "The docs site").

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** Where the pages are, from the repository root. */
export const PAGES_FOLDER = 'site/src/content/docs/';

/**
 * The paths a page's frontmatter lists under `describes:`, in order. A page
 * with no frontmatter, or none listed, describes nothing.
 * @param {string} text the page's whole file
 */
export function describedCode(text) {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
	if (!frontmatter) return [];
	const lines = frontmatter[1].split(/\r?\n/);
	const start = lines.findIndex((line) => /^describes:/.test(line));
	if (start === -1) return [];
	const unquote = (item) => item.trim().replace(/^(['"])(.*)\1$/, '$2');
	// The list may also be written on its line, as `describes: [a, b]`.
	const inline = /^describes:\s*\[(.*)\]\s*$/.exec(lines[start]);
	if (inline)
		return inline[1]
			.split(',')
			.map(unquote)
			.filter((item) => item !== '');
	const paths = [];
	for (const line of lines.slice(start + 1)) {
		const item = /^\s+-\s+(.+?)\s*$/.exec(line);
		if (!item) break;
		paths.push(unquote(item[1]));
	}
	return paths;
}

/**
 * Every page under the pages folder that describes some code, as its path from
 * the repository root and what it describes. The rules for writing a page,
 * whose names start with `_`, are not pages. A repository with no pages
 * folder has none.
 * @param {string} root the repository root
 */
export function readDescriptions(root) {
	const folder = path.join(root, PAGES_FOLDER);
	if (!existsSync(folder)) return [];
	return readdirSync(folder, { recursive: true })
		.map(String)
		.filter((file) => file.endsWith('.md') && !path.basename(file).startsWith('_'))
		.sort()
		.map((file) => ({
			page: path.posix.join(PAGES_FOLDER, file.split(path.sep).join('/')),
			describes: describedCode(readFileSync(path.join(folder, file), 'utf8')),
		}))
		.filter((entry) => entry.describes.length > 0);
}

/** Whether a changed path falls under a described path. */
export function covers(described, changed) {
	return described.endsWith('/') ? changed.startsWith(described) : changed === described;
}

/**
 * The pages that describe code among the changed paths, each with the
 * changed paths it describes and whether the page itself changed too.
 * @param {{ page: string, describes: string[] }[]} descriptions
 * @param {string[]} changed paths from the repository root
 */
export function pagesToLookAt(descriptions, changed) {
	return descriptions
		.map(({ page, describes }) => ({
			page,
			because: changed.filter((file) => describes.some((d) => covers(d, file))).sort(),
			pageChanged: changed.includes(page),
		}))
		.filter((entry) => entry.because.length > 0);
}

/**
 * What `just check` prints about those pages, one line each after a heading,
 * or nothing when no page describes what changed.
 * @param {ReturnType<typeof pagesToLookAt>} pages
 */
export function pagesReport(pages) {
	if (pages.length === 0) return [];
	return [
		'Docs pages that describe code this branch changed. If what a page says is no longer true, update it in the same commit:',
		...pages.map(({ page, because, pageChanged }) => {
			const shown =
				because.length > 3 ? [...because.slice(0, 3), `${because.length - 3} more`] : because;
			return `  ${page}${pageChanged ? ' (changed on this branch)' : ''}, for ${shown.join(', ')}`;
		}),
	];
}

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// A page's plain-text copy (#793), what an agent is handed in place of the
// drawn page. Pages are plain Markdown, so the copy is the page itself, with
// three changes an agent reading it on its own needs:
//
// - the title and the page's own address on top, since the frontmatter is gone;
// - a link to another page of the site points at that page's copy, whole;
// - a picture becomes its description, since its file is not beside the copy.

/** The copy's address for a page's address: `/en/run/install/` → `/en/run/install.md`. */
export function copyAddress(pageAddress) {
	return pageAddress.replace(/\/?(#.*)?$/, '.md$1');
}

/**
 * @param {{ title: string, description?: string, body: string, address: string, site: string }} page
 */
export function plainCopy({ title, description, body, address, site }) {
	const text = outsideCode(body, (prose) =>
		prose
			// A picture, inline or on its own line, is left as what it shows.
			.replace(
				/!\[([^\]]*)\]\([^)]*\)/g,
				(_, alt) => `[Picture: ${alt.trim() || 'no description'}]`,
			)
			// A link to a page of the site, from its root, goes to that page's
			// copy. A link to a file (`/llms.txt`), or with a title, is left as
			// it is.
			.replace(
				/\]\((\/(?:[^)\s.]*\/)?(?:#[^)\s]*)?)\)/g,
				(_, target) => `](${copyAddress(new URL(target, site).href)})`,
			),
	).trim();
	const head = [`# ${title}`, ''];
	if (description) head.push(description, '');
	head.push(`This is the plain-text copy of ${address}`, '');
	return `${head.join('\n')}\n${text}\n`;
}

/**
 * `body` with `change` applied to its prose and never inside a fenced code
 * block, whose text an agent copies as it is.
 * @param {string} body
 * @param {(prose: string) => string} change
 */
function outsideCode(body, change) {
	return body
		.split(/(^```[^\n]*\n[\s\S]*?^```[^\n]*$)/m)
		.map((part, index) => (index % 2 === 1 ? part : change(part)))
		.join('');
}

/** The changelog page, which is not one of the pages' files but has a copy too. */
export const CHANGELOG_PAGE = {
	title: 'Changelog',
	description: 'What changed in each release of Kamosu, newest first.',
	slug: 'changelog',
};

/**
 * The list `llms.txt` opens with: every English page, by its title, at its
 * plain-text copy. Read from the pages' files, so a new page is listed at
 * the next build.
 * @param {string} site the address the site is built for
 */
export function pageList(site, folder = new URL('./src/content/docs/en/', import.meta.url)) {
	const pages = readdirSync(folder, { recursive: true })
		.filter((file) => String(file).endsWith('.md') && !path.basename(String(file)).startsWith('_'))
		.map((file) => {
			const text = readFileSync(new URL(String(file), folder), 'utf8');
			const title = /^title:\s*(.+)$/m.exec(text)?.[1].trim() ?? String(file);
			const slug = String(file)
				.replace(/(^|\/)index\.md$/, '')
				.replace(/\.md$/, '');
			const address = new URL(`/en/${slug}${slug ? '/' : ''}`, `${site}/`).href;
			return { title, slug, copy: copyAddress(address) };
		})
		.concat({
			title: CHANGELOG_PAGE.title,
			slug: CHANGELOG_PAGE.slug,
			copy: copyAddress(new URL(`/en/${CHANGELOG_PAGE.slug}/`, `${site}/`).href),
		})
		.sort((a, b) => (a.slug === '' ? -1 : b.slug === '' ? 1 : a.slug.localeCompare(b.slug)));
	return [
		'Every page has a plain-text copy: its address with `.md` in place of the closing slash. The English pages:',
		'',
		...pages.map((page) => `- [${page.title}](${page.copy})`),
	].join('\n');
}

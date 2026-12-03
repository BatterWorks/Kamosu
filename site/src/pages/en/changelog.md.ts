// The changelog page's plain-text copy (#793), as every page has one:
// CHANGELOG.md's released sections, as the changelog page shows them.
import type { APIRoute } from 'astro';
import { getEntry } from 'astro:content';
import { CHANGELOG_PAGE, plainCopy } from '../../../plain-copy.mjs';

export const GET: APIRoute = async ({ site }) => {
	const entry = await getEntry('changelog', 'changelog');
	if (!entry) throw new Error('the changelog collection holds no CHANGELOG.md');
	const text = plainCopy({
		title: CHANGELOG_PAGE.title,
		description: CHANGELOG_PAGE.description,
		body: entry.body ?? '',
		address: new URL(`/en/${CHANGELOG_PAGE.slug}/`, site).href,
		site: site?.href ?? '',
	});
	return new Response(text, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
};

// A plain-text copy of every page (#793): its address with `.md` in place of
// the closing slash, so `/en/run/install/` has `/en/run/install.md`. It is the
// page's own Markdown, which an agent reads as it is, with the title on top,
// a link to another page sent to that page's copy, and a picture left as its
// description.
import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import { plainCopy } from '../../plain-copy.mjs';

export const getStaticPaths = (async () => {
	const pages = await getCollection('docs');
	return pages.map((page) => ({ params: { slug: page.id }, props: { page } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props, site }) => {
	const { page } = props as {
		page: { id: string; body?: string; data: { title: string; description?: string } };
	};
	const text = plainCopy({
		title: page.data.title,
		description: page.data.description,
		body: page.body ?? '',
		address: new URL(`/${page.id}/`, site).href,
		site: site?.href ?? '',
	});
	return new Response(text, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
};

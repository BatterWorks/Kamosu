// The settings a build of the docs site reads from its environment (#793).
// Every one is optional, so a fork that sets nothing builds a site that counts
// nothing and names no host but the public docs address.

/** Where the site is served, which every absolute link and `llms.txt` uses. */
export const SITE_ADDRESS = 'KAMOSU_DOCS_SITE';
/** The public docs address, the default when the build is not told another. */
export const PUBLIC_ADDRESS = 'https://docs-kamosu.battercloud.cc';

/** The address of the visit counter's script, an Umami one, as a Demo's is. */
export const COUNTER_SCRIPT = 'KAMOSU_DOCS_UMAMI_SCRIPT';
/** The id the counter gave the docs site. */
export const COUNTER_SITE_ID = 'KAMOSU_DOCS_UMAMI_WEBSITE_ID';

/**
 * The counter, or null when the build counts nothing. Both settings or
 * neither: one alone counts nothing and fails the build, saying which is
 * missing, as a Demo's do at startup.
 */
export function counterFrom(env) {
	const script = (env[COUNTER_SCRIPT] ?? '').trim();
	const siteId = (env[COUNTER_SITE_ID] ?? '').trim();
	if (script === '' && siteId === '') return null;
	if (script === '') throw new Error(`${COUNTER_SITE_ID} is set without ${COUNTER_SCRIPT}`);
	if (siteId === '') throw new Error(`${COUNTER_SCRIPT} is set without ${COUNTER_SITE_ID}`);
	let url;
	try {
		url = new URL(script);
	} catch {
		throw new Error(`${COUNTER_SCRIPT} is not an address: ${script}`);
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new Error(`${COUNTER_SCRIPT} is not an http(s) address: ${script}`);
	}
	if (!/^[A-Za-z0-9-]+$/.test(siteId)) {
		throw new Error(`${COUNTER_SITE_ID} holds more than letters, digits and dashes: ${siteId}`);
	}
	return { script: url.href, siteId };
}

/** The address the site is built for, without a trailing slash. */
export function siteFrom(env) {
	const address = (env[SITE_ADDRESS] ?? '').trim() || PUBLIC_ADDRESS;
	return address.replace(/\/+$/, '');
}

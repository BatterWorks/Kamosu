/**
 * The service worker: what puts the cookbook on the phone (#76, ADR 0013).
 *
 * SvelteKit bundles and registers this file itself. Everything it decides is
 * in `#lib/offline/worker.ts`, where a test can reach it; this file only hands
 * the browser's events over, and fills the app's own cache on install.
 *
 * It is a TypeScript project of its own, `tsconfig.json` beside it, because a
 * worker's globals are not a page's (#525).
 *
 * A browser runs this only on a secure page — `https://`, or `localhost` — so
 * over plain `http://` none of it exists, which is what the app's "This
 * connection isn't secure" card is there to say.
 */

import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { createWorker, emptyKeptReads } from '#lib/offline/worker.js';
import { ASSETS_CACHE } from '#lib/offline/reads.js';
import { emptyCache, keepCopy } from '#lib/offline/storage.js';

/** This build's own files. Named by version, so an upgrade replaces them whole. */
const SHELL = `kamosu-shell-${version}`;
/**
 * A path the manifest names, as the path a request asks for. The manifest's
 * paths are relative to the base path, which is where this worker is served.
 */
const served = (path: string) => new URL(path, self.location.href).pathname;
/**
 * What SvelteKit compiled, and nothing else. It is empty in development, which
 * is how the worker knows not to answer a navigation itself (#95).
 */
const BUILT = immutable.map((file) => served(file.path));
/**
 * What the shell cache holds: the compiled app, plus `ui/static/`'s files,
 * which are served as they are and are worth having on the phone in either
 * build. That second half is why this cannot stand in for `BUILT`.
 */
const PRECACHED = [...BUILT, ...assets.map((file) => served(file.path))];

/**
 * What the binary serves beside the app and every screen needs: the stylesheet
 * (whose fonts are read out of it, so no list of them lives here to fall
 * behind) and the mark in the header. One the browser refuses to keep takes the
 * last build's out with it, so an old one never stands beside this app (#986).
 */
async function keepAssets(): Promise<void> {
	const store = await caches.open(ASSETS_CACHE);
	const sheet = await fetch('/assets/app.css');
	if (sheet.status !== 200) return;
	const css = await sheet.clone().text();
	await keepCopy(store, '/assets/app.css', sheet);
	const named = [...css.matchAll(/url\(\s*["']?(\/assets\/[^"')]+)["']?\s*\)/g)].map((m) => m[1]);
	await Promise.allSettled(
		[...new Set([...named, '/assets/img/kamosu-mark.svg'])].map(async (path) => {
			const asset = await fetch(path);
			if (asset.status === 200) await keepCopy(store, path, asset);
		}),
	);
}

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const store = await caches.open(SHELL);
			// The app, every language included — Paraglide compiles every
			// phrase into these chunks, so precaching them is precaching every
			// Reading Language alike (ADR 0013).
			await store.addAll([...PRECACHED, '/']);
			// The binary's assets are worth having, but never worth failing the
			// install over.
			await keepAssets().catch(() => undefined);
			await self.skipWaiting();
		})(),
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			let upgraded = false;
			for (const key of await caches.keys()) {
				if (key.startsWith('kamosu-shell-') && key !== SHELL) {
					// One the browser will not let go of only takes up room.
					await emptyCache(caches, key).catch(() => undefined);
					upgraded = true;
				}
			}
			// An upgrade throws the kept reads away, and notes when, so the
			// library fetches them again at once (#838): `emptyKeptReads` says why.
			if (upgraded) await emptyKeptReads(caches, Date.now());
			// Take the page that installed this at once, so a first visit's reads
			// start being kept without waiting for a second one.
			await self.clients.claim();
		})(),
	);
});

/**
 * One for the worker's life: it counts what this phone asks and saves, which
 * decides whether a kept read may still be shown first.
 */
const worker = createWorker({
	caches,
	fetch: (input, init) => fetch(input, init),
	now: () => Date.now(),
	origin: self.location.origin,
	shell: SHELL,
	built: BUILT,
	precached: PRECACHED,
	tell: (message) => {
		void self.clients
			.matchAll({ type: 'window' })
			.then((pages) => pages.forEach((page) => page.postMessage(message)));
	},
});

self.addEventListener('fetch', (event) => {
	const answer = worker.handle(event.request, (work) => event.waitUntil(work));
	if (answer) event.respondWith(answer);
});

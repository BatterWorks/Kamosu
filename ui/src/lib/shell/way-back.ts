/**
 * The way back from a page reached from another page (ADR 0044, #195).
 *
 * The wide layout draws a back arrow on every page the sidebar does not list.
 * It does what the device's own back does, so going back from a recipe
 * restores the search the way #191 makes back do. With nothing of Kamosu
 * behind the page (it was opened from a link, or the app was launched onto
 * it) it goes to the page's parent instead, so it never leaves the app and
 * never does nothing.
 */

import { places } from './places';

/** The parent of every page that has one, the first that matches. */
const PARENTS: [RegExp, string][] = [
	// A recipe, and its Thread and Share with it.
	[/^\/recipes\/./, '/recipes'],
	[/^\/foods\/./, '/foods'],
	// A Report, and what one source brought in.
	[/^\/imports\/./, '/imports'],
	// Reached from rows of Settings' menu (#469).
	[/^\/(foods|imports)$/, '/settings'],
	// One of Settings' pages, reached from its menu.
	[/^\/settings\/./, '/settings'],
];

/**
 * A Cookbook Invite or a Kitchen Invite is opened from a link somebody sent,
 * and no page of Kamosu leads to it. Its own two buttons are the ways on
 * (#214, #469).
 */
const OPENED_FROM_A_LINK = /^\/(cookbook|kitchen)-invite\//;

/**
 * Where a page's back arrow goes when there is nothing behind it. The tab
 * bar's places have no parent and so carry no arrow, and neither does a page
 * opened from a link. Settings is no tab, so on the phone it has one (#655,
 * G3). The wide layout lists it in the rail and asks for none.
 */
export function parentOf(pathname: string): string | undefined {
	if (places.some((place) => place.href === pathname)) return undefined;
	if (OPENED_FROM_A_LINK.test(pathname)) return undefined;
	return PARENTS.find(([page]) => page.test(pathname))?.[1] ?? '/';
}

/**
 * SvelteKit numbers every history entry it makes and keeps the number in the
 * entry's own state: one more for each page opened, the same for an entry it
 * replaces, and the entry's own again when back or forward returns to it. It
 * is the one place that says how far into Kamosu this tab has gone, since a
 * browser tells a page neither where it is in the history nor what is behind
 * it. The place is SvelteKit's own and no part of what it documents, so the
 * app reads it here and nowhere else: `historyIndex` under this key
 * (`HISTORY_METADATA_KEY` in its client). SvelteKit 3 moved it from a key of
 * its own, `sveltekit:history`, which left the arrow never going back (#525);
 * `way-back.spec.ts` reads SvelteKit's client to catch the next move.
 */
export const HISTORY_METADATA = 'sveltekit:metadata';

/**
 * Where each visit to Kamosu in this tab began: the number of the entry the
 * app was loaded on, one for every fresh load, kept for as long as the tab is.
 *
 * SvelteKit starts its numbering from the clock on every fresh load, so the
 * visits are in order and never overlap, and an entry belongs to the last
 * visit that began at or before it. One arrival would not do. A cook who
 * leaves for another site and comes back by a link has two visits in the tab,
 * and going back to the first page of the second must not walk out to that
 * site.
 */
export const VISITS = 'kamosu:visits-began-at';

/** More than a tab ever holds, and little enough to stay small. */
const KEPT = 20;

/** The number of the history entry on screen, before SvelteKit has set one: none. */
function entryNumber(): number | undefined {
	const metadata: unknown = (history.state as Record<string, unknown> | null)?.[HISTORY_METADATA];
	const number: unknown = (metadata as Record<string, unknown> | null | undefined)?.historyIndex;
	return typeof number === 'number' ? number : undefined;
}

function visits(): number[] {
	const kept: unknown = JSON.parse(sessionStorage.getItem(VISITS) ?? '[]');
	return Array.isArray(kept) ? kept.filter((began) => typeof began === 'number') : [];
}

/** Where the visit this entry belongs to began. */
function visitBegan(entry: number): number | undefined {
	const before = visits().filter((began) => began <= entry);
	return before.length ? Math.max(...before) : undefined;
}

/**
 * Remember the entry Kamosu was loaded on. Called once as the app starts.
 *
 * A fresh load begins a visit. A reload, or coming back to the app by back or
 * forward, lands on an entry of a visit already known and begins none. A link
 * opened in a new tab is a fresh load too, which matters because the new tab
 * is handed a copy of the storage of the tab it came from.
 */
export function noteArrival(): void {
	const entry = entryNumber();
	if (entry === undefined) return;
	try {
		const [load] = performance.getEntriesByType('navigation');
		const fresh = (load as PerformanceNavigationTiming | undefined)?.type === 'navigate';
		if (!fresh && visitBegan(entry) !== undefined) return;
		const began = [...visits().filter((other) => other !== entry), entry].slice(-KEPT);
		sessionStorage.setItem(VISITS, JSON.stringify(began));
	} catch {
		// Storage can be refused outright. The arrow then goes to the parent.
	}
}

/** Whether a page of this visit to Kamosu is behind the one on screen, for back to return to. */
export function somethingBehind(): boolean {
	const entry = entryNumber();
	if (entry === undefined) return false;
	try {
		const began = visitBegan(entry);
		return began !== undefined && entry > began;
	} catch {
		return false;
	}
}

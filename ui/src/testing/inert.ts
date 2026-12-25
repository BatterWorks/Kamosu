/**
 * Whether a browser would let nobody reach this, because it or something
 * around it is `inert`. jsdom knows nothing of `inert`, so a test's click or
 * typing goes through there; the property Svelte sets is all there is to ask.
 */
export function isInert(element: HTMLElement): boolean {
	for (let at: HTMLElement | null = element; at; at = at.parentElement) if (at.inert) return true;
	return false;
}

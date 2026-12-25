/**
 * `navigating` from `$app/state`: the page on its way, which is none until a
 * test sets off for one (#945).
 */
export const navigating = $state({
	from: null as { url: URL } | null,
	to: null as { url: URL } | null,
	type: null as string | null,
});

/** A link was pressed, and its page is still being fetched. */
export function setOff(from: string, to: string): void {
	const origin = 'https://kamosu.example';
	navigating.from = { url: new URL(from, origin) };
	navigating.to = { url: new URL(to, origin) };
	navigating.type = 'link';
}

/** It came, or the cook thought better of it. */
export function arrived(): void {
	navigating.from = null;
	navigating.to = null;
	navigating.type = null;
}

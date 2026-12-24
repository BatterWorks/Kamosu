/**
 * Which amount on the Shopping List was chosen last (#951).
 *
 * An amount chosen on a recipe reaches the list only once the recipe has been
 * read at it, and on a slow connection the cook may by then have set another
 * one on the list itself, or on the recipe opened again. A write sent as it is
 * made says no time, so the server takes the last to arrive for the last
 * chosen. So the order they were chosen in is kept here, across the screens of
 * one open Kamosu, and an amount read late is sent only if none newer went.
 *
 * Counted, not timed: a time off the phone's clock is wrong by as much as the
 * clock is, and one moved onto the server's clock (`sent_at`) by as long as
 * the request took, which is what goes wrong on a slow connection. A change
 * made on another device is not seen here.
 */

let count = 0;

/** For each recipe, where its newest amount on the list stands in the order, once every write on its way is answered. */
const newest = new Map<string, Promise<number>>();

/** The next place in the order: greater than every one given before. */
export const nextInOrder = (): number => (count += 1);

/**
 * Note a write that sets a recipe's amount on the list, and its place in the
 * order: the newest, unless given. One that fails set nothing. Answers the
 * write.
 */
export function noteAmount<T>(
	branchId: string,
	write: Promise<T>,
	place = nextInOrder(),
): Promise<T> {
	const before = newest.get(branchId) ?? Promise.resolve(0);
	const set = write.then(
		() => place,
		() => 0,
	);
	newest.set(
		branchId,
		Promise.all([before, set]).then((places) => Math.max(...places)),
	);
	return write;
}

/**
 * Send an amount read late, unless the recipe's amount on the list was set by
 * one that comes after it. One still on its way is waited for, since it may be
 * refused. `send` may answer nothing, to leave the list alone.
 *
 * Nothing is waited for between the last look and the note, so of two that
 * waited on the same write, the second sees the first.
 */
export async function sendUnlessNewer<T>(
	branchId: string,
	place: number,
	send: () => Promise<T> | undefined,
): Promise<void> {
	for (;;) {
		const known = newest.get(branchId);
		if (((await known) ?? 0) > place) return;
		if (newest.get(branchId) === known) break;
	}
	const write = send();
	if (write) await noteAmount(branchId, write, place);
}

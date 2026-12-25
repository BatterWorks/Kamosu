/**
 * Which came first: what the recipe page asked of Kamosu, or what was corrected
 * on it (#962, #984).
 *
 * Both are put in order by counting, never by the phone's clock, which can be
 * put back. What the page asks for itself has a place in the page's own count.
 * A copy the phone kept was asked for by the service worker, perhaps for another
 * tab or before this page was opened, so it has a place in the phone's count,
 * which goes on from one worker to the next. A correction has a place in both.
 */

export type Moment = {
	/** Its place among everything the page did. */
	place: number;
	/** Its place in the phone's count, where the service worker had a part in it. */
	onThePhone?: number | undefined;
};

/** How an answer was asked for: by the page, or by the phone, for a copy it kept. */
export type Asked =
	| { askedAt: Moment }
	| {
			/** Where in the phone's count the copy was asked for. */
			copyAskedAt: number;
	  };

let places = 0;
export const thisMoment = (onThePhone?: number): Moment => ({ place: ++places, onThePhone });

/** Before anything the page did. */
export const LONG_AGO: Moment = { place: 0 };

/**
 * Whether an answer was asked for after this moment, so holds what Kamosu was
 * told by then.
 *
 * A moment with no place in the phone's count is from before the service worker
 * took this page, on a first visit, and the phone kept nothing until it did.
 */
export function askedSince(asked: Asked, moment: Moment): boolean {
	if ('askedAt' in asked) return asked.askedAt.place > moment.place;
	return moment.onThePhone === undefined || asked.copyAskedAt > moment.onThePhone;
}

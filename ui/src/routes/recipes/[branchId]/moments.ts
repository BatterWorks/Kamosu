/**
 * Which came first: what the recipe page asked of Kamosu, or what was corrected
 * on it (#962, #981).
 *
 * What the page does itself it puts in order by counting. A copy the phone kept
 * was asked for by the service worker, which wrote down only the time on the
 * phone's clock, and a clock can be put back. So a moment also notes the clock,
 * and how far it is ahead of the time the page has been open. Putting the clock
 * back makes `ahead` smaller, and leaves the time the page has been open alone.
 */

export type Moment = {
	/** Its place among everything the page did. */
	place: number;
	/** The phone's clock, in milliseconds. */
	clock: number;
	/** That clock, less the time the page has been open. */
	ahead: number;
};

/** How an answer was asked for: by the page, or by the phone, for a copy it kept. */
export type Asked =
	| { askedAt: Moment }
	| {
			/** What the phone's clock said when the copy was asked for. */
			copyAskedAt: number;
			/** When the page was first handed it. */
			landedAt: Moment;
	  };

let places = 0;
export const thisMoment = (): Moment => {
	const clock = Date.now();
	return { place: ++places, clock, ahead: clock - performance.now() };
};

/** Before anything the page did. */
export const LONG_AGO: Moment = { place: 0, clock: 0, ahead: 0 };

/**
 * How each answer the page was handed was asked for, by when the phone's clock
 * said it was. The phone may hand over a copy of any of them later, after it
 * slept, which can stop the time the page has been open, or once its clock has
 * caught up. What the page knows of the answer holds for the copy.
 */
const known = new Map<number, Asked>();

/** As a fresh page starts, for the tests: one that moves the clock leaves its times here (#977). */
export const forgetMoments = (): void => known.clear();

/** Kamosu has just answered what the page asked at this moment, and the phone when its clock said this. */
export function handedByKamosu(askedAt: Moment, byThePhone: number | undefined): Asked {
	const asked = { askedAt };
	if (byThePhone !== undefined) known.set(byThePhone, asked);
	return asked;
}

/** A copy the phone kept, asked for when its clock said this, has just landed. */
export function handedByThePhone(copyAskedAt: number): Asked {
	const asked = known.get(copyAskedAt) ?? { copyAskedAt, landedAt: thisMoment() };
	known.set(copyAskedAt, asked);
	return asked;
}

/** The two clocks round, and drift apart a little: less than this is no clock put back. */
const DRIFT_MS = 1_000;

/**
 * Whether an answer was asked for after this moment, so holds what Kamosu was
 * told by then.
 *
 * A clock put back an hour gives an hour of times twice. A copy from that hour
 * counts as asked for the second time, since the first would hide a newer
 * correction behind an older one until the clock caught up (#981).
 */
export function askedSince(asked: Asked, moment: Moment): boolean {
	if ('askedAt' in asked) return asked.askedAt.place > moment.place;
	const { copyAskedAt, landedAt } = asked;
	if (landedAt.place < moment.place) return false;
	const lost = moment.ahead - landedAt.ahead;
	const putBack = lost > DRIFT_MS ? lost : 0;
	if (copyAskedAt > landedAt.clock) {
		// The copy is from before the clock was put back. Where the clock went
		// back after this moment, both are times on the clock as it was, and
		// compare as they are. Where it went back before, the copy is older.
		return putBack > 0 && copyAskedAt > moment.clock;
	}
	return copyAskedAt > moment.clock - putBack;
}

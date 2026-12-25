/**
 * HOW MUCH OF A RECIPE SOMEBODY MEANS (#109) — the choices a cook or a reader
 * is offered, worked out once for the cooking screen and the recipe page.
 *
 * What is chosen is a Yield: `{amount, noun}` counted in the recipe's own noun,
 * or a multiplier — a Yield with an empty noun, `{amount: '2', noun: ''}` —
 * for a recipe that never said what it makes, or where counting would land
 * between two whole servings. `null` is the recipe as written.
 *
 * NOTHING HERE TOUCHES AN INGREDIENT AMOUNT. The arithmetic below is on the
 * Yield — twelve servings doubled is twenty-four — and the amounts that follow
 * from it come back from the Core, scaled and converted in one line (ADR 0016,
 * #49). A screen shows what `get_recipe` answers and never works a line out.
 */
import type { ReadonlyURLSearchParams } from '$app/state';
import { m } from '#lib/paraglide/messages.js';
import { cutToFit, longest } from '#lib/longest.js';
import { parseAmount, yieldScale } from '#lib/offline/shopping.js';
import type { GetRecipeOutput } from '#lib/api/catalogue.js';

export type Written = GetRecipeOutput['versions'][number]['content']['yield'];
export type Wanted = GetRecipeOutput['versions'][number]['scaled_to'];
/** The Yield's noun for one and for many, from the Core (#705). */
export type YieldNouns = GetRecipeOutput['versions'][number]['yield_nouns'];

/**
 * The recipe's noun worded for `count` (#705): `1 serving`, `2 servings`.
 * One and any part of one take the singular, and two and more the plural.
 * Between the two a Language decides, French staying singular (*1½ portion*),
 * and the Core sends no Language, so the noun is as the recipe wrote it
 * (#709). So it is for a range, and with no nouns from the Core.
 */
export function nounFor(count: string, written: Written, nouns?: YieldNouns): string {
	const noun = written?.noun ?? '';
	const counted = parseAmount(count);
	if (!nouns || counted === null || counted <= 0) return noun;
	if (counted <= 1) return nouns.one;
	return counted >= 2 ? nouns.many : noun;
}

/**
 * Whether a choice is a multiplier (`×2`) rather than an amount of what the
 * recipe makes — the one place in the browser the empty noun is read as that,
 * as `core::is_multiplier` is on the server.
 */
export function isMultiplier(wanted: Wanted | Written): boolean {
	return wanted !== null && wanted.noun === '';
}

/** The multipliers offered beside the recipe as written, in the order shown. */
const TIMES = [0.5, 1, 2, 3] as const;

/** A multiplier in whole halves as it is written down and said: ½, 1½, 2. */
function timesText(times: number): string {
	const whole = Math.floor(times);
	return whole === times ? String(times) : `${whole || ''}½`;
}

/**
 * What the recipe makes, as a count to step from — or null where it cannot be
 * counted: no Yield, or one like `a dozen`.
 */
export function writtenCount(written: Written): number | null {
	const count = written ? parseAmount(written.amount) : null;
	return count !== null && count > 0 ? count : null;
}

/** Whether two choices are the same choice. */
export function same(a: Wanted, b: Wanted): boolean {
	if (a === null || b === null) return a === b;
	return a.amount.trim() === b.amount.trim() && a.noun === b.noun;
}

/**
 * The one choice for `times` the recipe: counted in its own noun wherever that
 * lands on a whole number, and a multiplier otherwise.
 */
export function timesOf(written: Written, times: number): Wanted {
	if (times === 1) return null;
	const count = writtenCount(written);
	const counted = count === null ? null : count * times;
	if (written && counted !== null && Number.isInteger(counted) && !tooLong(written.noun))
		return { amount: String(counted), noun: written.noun };
	return { amount: timesText(times), noun: '' };
}

/** Whether either half of a Yield is too long to send, as one stored before there was a limit may be (#967). */
const tooLong = (part: string) =>
	cutToFit(part, longest('plan_recipe', 'planned_yield.noun')) !== part;

/**
 * A choice as it can be sent: one counted in a noun too long to send is the
 * multiplier it comes to, which scales the recipe the same.
 */
export function sendable(wanted: Wanted, written: Written): Wanted {
	if (wanted === null || !(tooLong(wanted.noun) || tooLong(wanted.amount))) return wanted;
	const times = Number(yieldScale(wanted, written).toFixed(4));
	return times === 1 || times === 0 ? null : { amount: String(times), noun: '' };
}

/** One of the quick choices: what it is, and the two halves of its label. */
export interface Choice {
	/** Which of the four it is: half, as written, double or triple. */
	of: (typeof TIMES)[number];
	wanted: Wanted;
	/** `×2`, `×½`, or null for the recipe as written. */
	times: string | null;
	/** What it comes to in the recipe's own noun, where it counts: `24`. */
	count: string | null;
}

export function choices(written: Written): Choice[] {
	return TIMES.map((times) => {
		const wanted = timesOf(written, times);
		return {
			of: times,
			wanted,
			times: times === 1 ? null : `×${timesText(times)}`,
			count:
				wanted && !isMultiplier(wanted)
					? wanted.amount
					: times === 1
						? (written?.amount ?? null)
						: null,
		};
	});
}

/**
 * The count one step from what is chosen — `null` where that step lands back
 * on the recipe as written, and `undefined` where there is no step to take: a
 * recipe that says nothing, one like `a dozen`, or a step below one.
 *
 * From a multiplier it steps from what the multiplier comes to — half of three
 * servings is one and a half, so − is one serving and + is two.
 */
export function stepped(written: Written, wanted: Wanted, by: 1 | -1): Wanted | undefined {
	const count = writtenCount(written);
	if (!written || count === null || !Number.isInteger(count)) return undefined;
	const times = wanted && isMultiplier(wanted) ? parseAmount(wanted.amount) : null;
	const now =
		times !== null
			? count * times
			: wanted && wanted.noun === written.noun
				? (parseAmount(wanted.amount) ?? count)
				: count;
	// A multiplier `sendable` rounded to four figures comes back to the whole
	// number it was, however many the recipe makes.
	const rounded = Math.abs(now - Math.round(now)) <= count * 0.00005 + 1e-9;
	const from = rounded ? Math.round(now) : now;
	const next = Math.floor(from) + (by === -1 && !Number.isInteger(from) ? 0 : by);
	if (next < 1) return undefined;
	return next === count ? null : sendable({ amount: String(next), noun: written.noun }, written);
}

/**
 * The multiple one half of the recipe from what is chosen, for a recipe with
 * nothing to count from (#906): `null` where that is the recipe as written,
 * and `undefined` below half of it. A multiple between two halves goes to the
 * next one, and an amount that scales nothing steps from as written.
 */
export function steppedByHalf(written: Written, wanted: Wanted, by: 1 | -1): Wanted | undefined {
	const halves = yieldScale(wanted, written) * 2;
	const next = (by === 1 ? Math.floor(halves) + 1 : Math.ceil(halves) - 1) / 2;
	if (next <= 0) return undefined;
	return next === 1 ? null : { amount: timesText(next), noun: '' };
}

/** Whether − and + mean anything for this recipe. */
export function counts(written: Written): boolean {
	const count = writtenCount(written);
	return count !== null && Number.isInteger(count);
}

/**
 * A Yield as a reader says it — `24 servings`, or `×2` for a multiplier — or
 * null for none. What a recipe makes is said the same way.
 */
export function said(wanted: Wanted | Written, nouns?: YieldNouns): string | null {
	if (!wanted) return null;
	if (isMultiplier(wanted)) return `×${wanted.amount}`;
	return `${wanted.amount} ${nounFor(wanted.amount, wanted, nouns)}`;
}

/**
 * How much of a recipe is planned, shopped for or was cooked (#737), or what
 * it makes where nothing was chosen (#709). Its noun is worded only where it is the recipe's
 * own: one typed or sent by an agent, such as *trays*, scales nothing and
 * stays as it was typed, so it never reads as an amount that does.
 */
export function saidOf(wanted: Wanted, written: Written, nouns?: YieldNouns): string | null {
	const shown = wanted ?? written;
	return said(shown, shown?.noun === written?.noun ? nouns : null);
}

/**
 * Whether an answer from `get_recipe` was scaled to what is chosen now.
 *
 * It asks `yieldScale` — the offline Shopping List's mirror of
 * `core::yield_scale` (#77) — only whether a choice scales at all, which is
 * arithmetic on the Yield and never on an amount (ADR 0016). It is
 * not while the phone has no network (#77): the choice is kept and sent later,
 * and the amounts on screen are still the ones the phone had.
 *
 * A choice the Core would not scale by at all — twelve servings of a recipe
 * for twelve, or loaves against servings from an agent at the other Door —
 * comes back as `null`, and is caught up when it does.
 */
export function caughtUp(scaledTo: Wanted, wanted: Wanted, written: Written): boolean {
	return same(scaledTo, yieldScale(wanted, written) === 1 ? null : wanted);
}

/** A choice as the URL carries it from the recipe page to the cooking (#109). */
export function toSearch(wanted: Wanted): string {
	if (!wanted) return '';
	const params = new URLSearchParams({ amount: wanted.amount, noun: wanted.noun });
	return `?${params}`;
}

export function fromSearch(search: ReadonlyURLSearchParams): Wanted | undefined {
	const amount = search.get('amount');
	const noun = search.get('noun');
	if (amount === null || noun === null) return undefined;
	return { amount, noun };
}

/**
 * A quick choice's words (#651). Where it counts in the recipe's noun it is
 * the short name, and what it comes to stands beside it; where it does not,
 * it says what it is of the recipe in whole.
 */
export function choiceName(of: number, counted: boolean): string {
	if (counted)
		return of === 0.5
			? m.how_much_half()
			: of === 2
				? m.how_much_double()
				: of === 3
					? m.how_much_triple()
					: m.how_much_as_written();
	return wholeRecipe(of) ?? m.how_much_recipe_as_written();
}

/**
 * A multiple of the whole recipe in words, where it is one of the four:
 * *Twice the recipe* rather than `×2`, which the audit found needed decoding
 * (#651, C3). `timesTheRecipe` words any other multiple.
 */
export function wholeRecipe(of: number | null): string | null {
	if (of === 0.5) return m.how_much_half_recipe();
	if (of === 1) return m.how_much_recipe_as_written();
	if (of === 2) return m.how_much_twice_recipe();
	if (of === 3) return m.how_much_three_times_recipe();
	return null;
}

/** Any multiple in words, as its Yield writes it: *Twice the recipe*, *1½ times the recipe* (#906). */
export function timesTheRecipe(times: string): string {
	return wholeRecipe(parseAmount(times)) ?? m.how_much_times_recipe({ times });
}

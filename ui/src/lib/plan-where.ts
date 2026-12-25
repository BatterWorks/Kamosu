/**
 * Where a Planned Meal stands, in words (#487): a day, or any day of a week.
 *
 * One place says each, so "Plan this", Move, Plan again, writing on the plan
 * and the note that answers each name a week the same way.
 */
import { m } from '#lib/paraglide/messages.js';
import { aPlannedDate, aPlannedDay } from '#lib/dates.js';
import { mondayOf, today, weeksFrom, type Day, type Where } from '#lib/plan-days.js';

const away = (monday: Day): number => weeksFrom(mondayOf(today()), monday);

/** A week inside a sentence: `this week`, `next week`, `the week of 9 November`. */
export function weekInline(monday: Day): string {
	const weeks = away(monday);
	if (weeks === 0) return m.plan_inline_this_week();
	if (weeks === 1) return m.plan_inline_next_week();
	if (weeks === -1) return m.plan_inline_last_week();
	return m.plan_inline_week_of({ date: aPlannedDate(monday) });
}

/** The heading of a week's list with no day: `Any day this week`. */
export function anyDayName(monday: Day): string {
	const weeks = away(monday);
	if (weeks === 0) return m.plan_any_this_week();
	if (weeks === 1) return m.plan_any_next_week();
	if (weeks === -1) return m.plan_any_last_week();
	return m.plan_any_that_week();
}

/** Where something went, in a sentence: `on Thursday 5 November`, `any day next week`. */
export const whereSaid = (where: Where): string =>
	'day' in where
		? m.plan_on_day({ day: aPlannedDay(where.day) })
		: m.plan_any_day_of({ week: weekInline(where.week) });

/**
 * A phrase that puts a preposition before where a meal goes is two phrases, one
 * for a day and one for a week, so a Language can put its article before the
 * day: `Mover al sábado`, `Mover a la semana que viene` (#717, #720).
 */
const dayOrWeek = (
	where: Where,
	onDay: (said: { day: string }) => string,
	inWeek: (said: { week: string }) => string,
): string =>
	'day' in where
		? onDay({ day: aPlannedDay(where.day) })
		: inWeek({ week: weekInline(where.week) });

/**
 * What the + on a day or a week does, and the title of the sheet it opens:
 * `Add to Thursday 5 November`, `Add to any day next week` (#717).
 */
export const addTo = (where: Where): string =>
	dayOrWeek(where, m.plan_add_to_day, m.plan_add_to_any);

/** The button of that sheet: `Put it on Thursday 5 November`, `Put it on any day next week`. */
export const putItOn = (where: Where): string =>
	dayOrWeek(where, m.plan_put_it_on_day, m.plan_put_it_on_any);

/** The button of "Plan this": `Plan it for Thursday 5 November`, `Plan it for next week`. */
export const planItFor = (where: Where): string =>
	dayOrWeek(where, m.plan_it_for_day, m.plan_it_for_week);

/** The button of Move: `Move it to Thursday 5 November`, `Move it to next week`. */
export const moveItTo = (where: Where): string =>
	dayOrWeek(where, m.plan_move_it_to_day, m.plan_move_it_to_week);

/** The button of Plan again: `Plan it again for Thursday 5 November`, `Plan it again for next week`. */
export const planAgainFor = (where: Where): string =>
	dayOrWeek(where, m.plan_again_for_day, m.plan_again_for_week);

/** What a recipe says once planned: `Planned for Thursday 5 November, for 4 servings.` */
export const plannedFor = (where: Where, amount: string | null): string =>
	amount
		? dayOrWeek(
				where,
				({ day }) => m.plan_planned_for_amount_day({ day, amount }),
				({ week }) => m.plan_planned_for_amount_any({ week, amount }),
			)
		: dayOrWeek(where, m.plan_planned_for_day, m.plan_planned_for_any);

/** What a recipe says once planning it is undone: `Taken off the plan for any day next week.` */
export const takenOffFor = (where: Where): string =>
	dayOrWeek(where, m.plan_undone_day, m.plan_undone_any);

/** Where a meal stands, as a line under its sheet's title: `On Thursday 5 November`, `Any day next week` (#717). */
export const whereStands = (where: Where): string => capitalised(whereSaid(where));

/** What a meal is called on the plan: its recipe's title, or its words. */
export const mealName = (meal: { words: string | null; title: string | null }): string =>
	meal.words ?? meal.title ?? '';

/** A meal as a refusal names it once its sheet has gone (#993): with its recipe, where one opens. */
export const actedOn = (meal: {
	branch_id: string | null;
	gone: boolean;
	words: string | null;
	title: string | null;
}): { branchId: string | undefined; title: string } => ({
	branchId: meal.gone ? undefined : (meal.branch_id ?? undefined),
	title: mealName(meal),
});

const capitalised = (text: string): string =>
	text.replace(/^\p{L}/u, (first) => first.toUpperCase());

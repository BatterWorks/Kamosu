/**
 * The screen-seam test: the Plan, against a stand-in Kamosu (#486).
 *
 * The stand-in checks every answer against the shape the Catalogue declares,
 * so a test here can lie about the values and never about the shape. What it
 * is for is what a behaviour test cannot see: the week drawn as option B of
 * #486's prototype, a planned recipe opening at its planned Yield, one that
 * can no longer be read saying so, and an empty week saying how to plan. And
 * from #487's: the week's meals with no day above its days, written words,
 * the + on each day, moving, planning again and the order, and dragging on
 * the wide layout. And from #489's: "Cooked" on a recipe the server says was
 * cooked, and a past recipe nobody cooked faded on a day that no longer
 * fades as a whole.
 */

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import Page from './+page.svelte';
import Unsaid from '#lib/Unsaid.svelte';
import { renderScreen } from '../../testing/render';
import { goesOn, saidThere } from '../../testing/gone-on';
import { heldBack } from '../../testing/held-back';
import { setOff } from '../../testing/navigating.svelte';
import type {
	GetMealPlanInput,
	GetMealPlanOutput,
	SendToShoppingListOutput,
} from '#lib/api/catalogue.js';
import { landedSend } from '#lib/offline/device.svelte.js';
import { addDays, mondayOf, today } from '#lib/plan-days.js';
import { aPlannedDay, timeZoneHere } from '#lib/dates.js';
import { moveItTo } from '#lib/plan-where.js';
import { m } from '#lib/paraglide/messages.js';
import { setLocale } from '#lib/paraglide/runtime.js';

type Meal = GetMealPlanOutput['planned_meals'][number];

const monday = mondayOf(today());

const meal = (over: Partial<Meal> = {}): Meal => ({
	planned_meal_id: 'pm_0000000000000001',
	week: monday,
	day: addDays(monday, 3),
	position: 0,
	branch_id: 'b_katsu',
	words: null,
	title: 'Katsu Curry',
	gone: false,
	planned_yield: { amount: '6', noun: 'servings' },
	written_yield: { amount: '4', noun: 'servings' },
	yield_nouns: { one: 'serving', many: 'servings' },
	main_photo: null,
	sent_factor: null,
	sent_at: null,
	cooked: false,
	...over,
});

/** A meal as a write answers it: a write says nothing of cooking (#489). */
const asWritten = (meal: Meal): Omit<Meal, 'cooked'> => {
	const answer: Partial<Meal> = { ...meal };
	delete answer.cooked;
	return answer as Omit<Meal, 'cooked'>;
};

/** This week holds what a test says; every other week holds nothing. */
const weekOf =
	(meals: Meal[]) =>
	({ from }: GetMealPlanInput): GetMealPlanOutput => ({
		planned_meals: from === monday ? meals : [],
	});

describe('the Plan', () => {
	it('draws the week Monday to Sunday and opens a planned recipe at its planned Yield', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([
				meal(),
				meal({
					planned_meal_id: 'pm_0000000000000002',
					position: 1,
					branch_id: 'b_ceviche',
					title: 'Ceviche',
					planned_yield: null,
					written_yield: { amount: '2', noun: 'servings' },
				}),
				meal({
					planned_meal_id: 'pm_0000000000000003',
					day: addDays(monday, 5),
					branch_id: 'b_pie',
					title: 'Chicken pie',
					planned_yield: { amount: '2', noun: '' },
					written_yield: { amount: '4 to 6', noun: 'servings' },
				}),
			]),
		});

		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		expect(katsu).toHaveAttribute('href', '/recipes/b_katsu?amount=6&noun=servings');
		expect(katsu).toHaveTextContent('For 6 servings');
		// As written: no amount in the address, and the recipe's own in words.
		const ceviche = screen.getByRole('link', { name: /Ceviche/ });
		expect(ceviche).toHaveAttribute('href', '/recipes/b_ceviche?written');
		expect(ceviche).toHaveTextContent('For 2 servings');
		expect(screen.getByRole('link', { name: /Chicken pie/ })).toHaveTextContent('×2 the recipe');
		// The two on Thursday share its row, in the order they were put there.
		const thursday = katsu.closest('section') as HTMLElement;
		expect(
			within(thursday)
				.getAllByRole('link')
				.map((link) => link.getAttribute('href')?.split('?')[0]),
		).toEqual(['/recipes/b_katsu', '/recipes/b_ceviche']);
		// The week's list with no day, then its seven days.
		expect(document.querySelectorAll('section')).toHaveLength(8);
		// An empty day says nothing: its date and its + are enough (#654).
		expect(screen.queryByText(/^Nothing/)).toBeNull();
		expect(kamosu.calls).toContainEqual({
			operation: 'get_meal_plan',
			input: { from: monday, to: addDays(monday, 6), time_zone: timeZoneHere() },
		});
	});

	it('says one serving in the singular, on its day and in its change panel (#709)', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([
				meal({
					planned_yield: { amount: '1', noun: 'servings' },
					sent_factor: 0.25,
					sent_at: '2026-10-24T09:00:00.000Z',
				}),
			]),
		});

		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		expect(katsu).toHaveTextContent('For 1 serving');
		expect(katsu).not.toHaveTextContent('servings');

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		const sheet = await screen.findByRole('dialog', { name: 'Katsu Curry' });
		// The count between − and +, the button that opens it, and what it sent.
		expect(sheet).toHaveTextContent(/1 serving(?!s)/);
		expect(within(sheet).getByRole('link', { name: 'Open it for 1 serving' })).toBeVisible();
		expect(sheet).toHaveTextContent('Sent to your Shopping List for 1 serving on');
		expect(sheet).not.toHaveTextContent('1 servings');
		expect(sheet).toHaveTextContent('2 servings');
	});

	it('says how to plan something in a week with nothing planned', async () => {
		renderScreen(Page, { get_meal_plan: { planned_meals: [] } });

		expect(await screen.findByText('Nothing planned this week.')).toBeInTheDocument();
		// One sentence, naming the button a recipe has now (#649, #654).
		expect(screen.getByText('Press Plan on a recipe, or + on a day.')).toBeInTheDocument();
		const choose = screen.getByRole('link', { name: 'Choose a recipe' });
		expect(choose).toHaveAttribute('href', '/recipes');
		expect(choose).toHaveClass('second-button');
	});

	it('moves a week at a time, and back to this one', async () => {
		const { kamosu } = renderScreen(Page, { get_meal_plan: weekOf([meal()]) });
		await screen.findByRole('link', { name: /Katsu Curry/ });

		await fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
		expect(await screen.findByText('Next week')).toBeInTheDocument();
		expect(await screen.findByText('Nothing planned this week.')).toBeInTheDocument();
		expect(kamosu.calls.at(-1)?.input).toEqual({
			from: addDays(monday, 7),
			to: addDays(monday, 13),
			time_zone: timeZoneHere(),
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Back to this week' }));
		expect(await screen.findByRole('link', { name: /Katsu Curry/ })).toBeInTheDocument();
		expect(screen.getByText('This week')).toBeInTheDocument();
	});

	it('changes how much is planned from its sheet, which saves as it is tapped', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			set_planned_yield: ({ planned_meal_id, planned_yield }) => ({
				planned_meal: asWritten(meal({ planned_meal_id, planned_yield })),
			}),
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		const sheet = await screen.findByRole('dialog', { name: 'Katsu Curry' });
		expect(within(sheet).getByText(`On ${aPlannedDay(addDays(monday, 3))}`)).toBeInTheDocument();
		// The four choices, as how much is asked everywhere (#651); six servings
		// is none of them, so − and + stand open under them.
		const choices = within(sheet).getAllByRole('radio');
		expect(choices.map((each) => each.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Half 2 servings',
			'As written 4 servings',
			'Double 8 servings',
			'Triple 12 servings',
		]);
		expect(choices.every((each) => each.getAttribute('aria-checked') === 'false')).toBe(true);
		await fireEvent.click(within(sheet).getByRole('button', { name: 'One more' }));

		expect(kamosu.calls.at(-1)).toEqual({
			operation: 'set_planned_yield',
			input: {
				planned_meal_id: 'pm_0000000000000001',
				planned_yield: { amount: '7', noun: 'servings' },
			},
		});
		expect(
			await within(sheet).findByRole('link', { name: 'Open it for 7 servings' }),
		).toHaveAttribute('href', '/recipes/b_katsu?amount=7&noun=servings');
	});

	it('keeps a recipe that can no longer be read, by name, and takes it off', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([
				meal({ title: 'Shakshuka', gone: true, planned_yield: null, written_yield: null }),
			]),
			remove_planned_meal: { planned_meal: null },
		});

		expect(await screen.findByText('Shakshuka')).toBeInTheDocument();
		expect(screen.getByText('Can no longer be read')).toBeInTheDocument();
		expect(screen.queryByRole('link', { name: /Shakshuka/ })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByText(/no longer shared with you/)).toBeInTheDocument();
		expect(within(sheet).queryByRole('button', { name: 'One more' })).toBeNull();
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Take it off the plan' }));

		expect(kamosu.calls.at(-1)).toEqual({
			operation: 'remove_planned_meal',
			input: { planned_meal_id: 'pm_0000000000000001' },
		});
		expect(await screen.findByText('Nothing planned this week.')).toBeInTheDocument();
	});

	it('says a recipe planned as written that names no Yield is as written', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([meal({ planned_yield: null, written_yield: null })]),
		});

		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		expect(katsu).toHaveTextContent('As written');
		expect(katsu).toHaveAttribute('href', '/recipes/b_katsu?written');
	});

	it('says another week could not be read rather than drawing this one empty', async () => {
		renderScreen(Page, {
			get_meal_plan: ({ from }) =>
				from === monday ? { planned_meals: [meal()] } : { refuse: 'internal' as const },
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });

		await fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('The plan could not be read');
		expect(screen.queryByText('Nothing planned this week.')).toBeNull();

		// Back to a week that reads, the failure is gone with the week it was.
		await fireEvent.click(screen.getByRole('button', { name: 'Back to this week' }));
		expect(await screen.findByRole('link', { name: /Katsu Curry/ })).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('lays the week out as seven columns of cards on the wide layout', async () => {
		renderScreen(Page, { get_meal_plan: weekOf([meal()]) }, undefined, 'wide');

		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		expect(katsu.closest('.grid-cols-7')).not.toBeNull();
		// Each empty day is a box to drag a meal into, with no word in it (#654).
		expect(screen.queryByText('Nothing')).toBeNull();
		expect(document.querySelectorAll('[data-empty-day]')).toHaveLength(6);
	});
});

describe('the Plan, a week with no day and written words (#487)', () => {
	const words = (over: Partial<Meal> = {}): Meal =>
		meal({
			planned_meal_id: 'pm_00000000000000a1',
			branch_id: null,
			words: 'Leftovers',
			title: null,
			planned_yield: null,
			written_yield: null,
			...over,
		});
	const anyDay = (over: Partial<Meal> = {}): Meal =>
		meal({
			planned_meal_id: 'pm_00000000000000b1',
			day: null,
			branch_id: 'b_korean',
			title: 'Korean Fried Chicken',
			planned_yield: null,
			...over,
		});
	const answered = ({ planned_meal_id }: { planned_meal_id: string }) => ({
		planned_meal: asWritten(meal({ planned_meal_id })),
	});

	it("draws the week's meals with no day above Monday, and says so when there are none", async () => {
		renderScreen(Page, {
			get_meal_plan: ({ from }) => ({
				planned_meals: from === monday ? [anyDay()] : [meal({ week: from, day: addDays(from, 1) })],
			}),
		});

		const korean = await screen.findByRole('link', { name: /Korean Fried Chicken/ });
		const sections = [...document.querySelectorAll('section')];
		expect(sections[0]).toContainElement(korean);
		expect(sections[0]).toHaveTextContent('Any day');

		await fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
		expect(await screen.findByText('No day chosen yet')).toBeInTheDocument();
	});

	it('draws written words with no photo and nothing to open, and changes them on Done', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([words()]),
			set_planned_words: ({ planned_meal_id, words: typed }) => ({
				planned_meal: asWritten(words({ planned_meal_id, words: typed })),
			}),
		});

		const written = await screen.findByText('Leftovers');
		expect(written.closest('a')).toBeNull();
		expect(written.closest('li')?.querySelector('img')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).queryByRole('link', { name: /Open it/ })).toBeNull();
		expect(within(sheet).queryByRole('button', { name: 'One more' })).toBeNull();
		await fireEvent.input(within(sheet).getByLabelText('The words'), {
			target: { value: 'Leftovers and a salad ' },
		});
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));

		expect(kamosu.calls).toContainEqual({
			operation: 'set_planned_words',
			input: { planned_meal_id: 'pm_00000000000000a1', words: 'Leftovers and a salad' },
		});
		expect(await screen.findByText('Leftovers and a salad')).toBeInTheDocument();
	});

	it('writes words on a day from its +, and on the week from the list with no day', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			plan_words: ({ words: typed }) => ({ planned_meal: asWritten(words({ words: typed })) }),
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });
		const friday = addDays(monday, 4);

		const plus = screen.getAllByRole('button', { name: /^Add to / });
		expect(plus).toHaveLength(8);
		// The shared quiet button, tapped at 48 where it stood 40 × 33 (#654).
		for (const each of plus) expect(each).toHaveClass('quiet-button');
		await fireEvent.click(plus[5]);
		const sheet = await screen.findByRole('dialog', {
			name: `Add to ${aPlannedDay(addDays(monday, 4))}`,
		});
		const put = within(sheet).getByRole('button', { name: /^Put it on / });
		expect(put).toBeDisabled();
		expect(within(sheet).getByRole('link', { name: 'Choose a recipe to plan' })).toHaveAttribute(
			'href',
			'/recipes',
		);
		await fireEvent.input(within(sheet).getByLabelText('Write something'), {
			target: { value: 'Eating out' },
		});
		await fireEvent.click(put);
		expect(kamosu.calls).toContainEqual({
			operation: 'plan_words',
			input: { words: 'Eating out', day: friday },
		});
		expect(screen.queryByRole('dialog')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Add to any day this week' }));
		const again = await screen.findByRole('dialog', { name: 'Add to any day this week' });
		await fireEvent.input(within(again).getByLabelText('Write something'), {
			target: { value: 'Soup' },
		});
		await fireEvent.click(
			within(again).getByRole('button', { name: 'Put it on any day this week' }),
		);
		expect(kamosu.calls).toContainEqual({
			operation: 'plan_words',
			input: { words: 'Soup', week: monday },
		});
	});

	it('moves a meal to a week with no day from its sheet, and says where it went', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			move_planned_meal: answered,
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move' }),
		);
		const sheet = await screen.findByRole('dialog', { name: 'Move Katsu Curry' });
		expect(within(sheet).getByText(/^Now on /)).toBeInTheDocument();
		await fireEvent.click(within(sheet).getByRole('radio', { name: /^Any day next week/ }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Move it to next week' }));

		expect(kamosu.calls).toContainEqual({
			operation: 'move_planned_meal',
			input: { planned_meal_id: 'pm_0000000000000001', week: addDays(monday, 7) },
		});
		const said = await screen.findByRole('status');
		expect(said).toHaveTextContent('Moved: Katsu Curry, any day next week.');
		await fireEvent.click(within(said).getByRole('button', { name: 'See next week' }));
		expect(await screen.findByText('Next week')).toBeInTheDocument();
	});

	it.each([
		[
			'es',
			[
				'Cualquier día de la semana pasada',
				'Cualquier día de esta semana',
				'Cualquier día de la semana que viene',
			],
			/^Movido: Katsu Curry, cualquier día de la semana que viene\./,
			/^Movido: Katsu Curry, cualquier día de la semana del \d+ de \p{L}+\./u,
		],
		[
			'fr',
			[
				"N'importe quel jour de la semaine dernière",
				"N'importe quel jour de cette semaine",
				"N'importe quel jour de la semaine prochaine",
			],
			/^Déplacé : Katsu Curry, n'importe quel jour de la semaine prochaine\./,
			/^Déplacé : Katsu Curry, n'importe quel jour de la semaine du \d+(er)? \p{L}+\./u,
		],
	] as const)(
		'says de before the week of any day in %s (#740)',
		async (locale, [last, current, next], movedNext, movedLater) => {
			setLocale(locale, { reload: false });
			try {
				renderScreen(
					Page,
					{
						get_meal_plan: weekOf([anyDay({ title: 'Katsu Curry' })]),
						move_planned_meal: answered,
					},
					undefined,
					'wide',
				);
				await screen.findByRole('link', { name: /Katsu Curry/ });
				expect(screen.getByRole('heading', { name: current })).toBeInTheDocument();

				for (const [row, weeks, said] of [
					[next, 1, movedNext],
					[m.plan_any_that_week(), 2, movedLater],
				] as const) {
					await fireEvent.click(screen.getByRole('button', { name: m.plan_change() }));
					const change = await screen.findByRole('dialog', { name: 'Katsu Curry' });
					expect(within(change).getByText(current)).toBeInTheDocument();
					await fireEvent.click(within(change).getByRole('button', { name: m.plan_move() }));
					const sheet = await screen.findByRole('dialog', {
						name: m.plan_move_title({ title: 'Katsu Curry' }),
					});
					await fireEvent.click(
						within(sheet).getAllByRole('radio', { name: new RegExp(`^${row}`) })[0],
					);
					await fireEvent.click(
						within(sheet).getByRole('button', {
							name: moveItTo({ week: addDays(monday, 7 * weeks) }),
						}),
					);
					await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(said));
				}

				await fireEvent.click(screen.getByRole('button', { name: m.plan_week_before() }));
				expect(await screen.findByRole('heading', { name: last })).toBeInTheDocument();
			} finally {
				setLocale('en', { reload: false });
			}
		},
	);

	it('plans a recipe again at its amount and leaves the first where it is', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			plan_recipe: { planned_meal: asWritten(meal({ planned_meal_id: 'pm_00000000000000c1' })) },
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Plan again' }),
		);
		const sheet = await screen.findByRole('dialog', { name: 'Plan Katsu Curry again' });
		expect(
			within(sheet).getByText(/^Stays on .* too, and keeps 6 servings\.$/),
		).toBeInTheDocument();
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Show 3 more weeks' }));
		await fireEvent.click(within(sheet).getAllByRole('radio', { name: /^Any day that week/ })[0]);

		expect(kamosu.calls).toContainEqual({
			operation: 'get_meal_plan',
			input: { from: today(), to: addDays(monday, 41) },
		});
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Plan it again for / }));
		expect(kamosu.calls).toContainEqual({
			operation: 'plan_recipe',
			input: {
				branch_id: 'b_katsu',
				week: addDays(monday, 14),
				planned_yield: { amount: '6', noun: 'servings' },
			},
		});
		expect(kamosu.calls.some((call) => call.operation === 'move_planned_meal')).toBe(false);
		expect(await screen.findByRole('status')).toHaveTextContent(/^Planned again: Katsu Curry, /);
	});

	it.each([
		[
			'es',
			/^Mover al \p{L}+, \d+ de \p{L}+$/u,
			/^Mover a la semana que viene$/,
			/^Planificar de nuevo para el \p{L}+, \d+ de \p{L}+$/u,
			/^Planificar de nuevo para la semana que viene$/,
			[/^Añadir al \p{L}+, \d+ de \p{L}+$/u, /^Añadir al \p{L}+, \d+ de \p{L}+$/u],
			[/^Añadir a cualquier día de esta semana$/, /^Añadir a cualquier día de esta semana$/],
		],
		[
			'fr',
			/^Déplacer au \p{L}+ \d+(er)? \p{L}+$/u,
			/^Déplacer vers la semaine prochaine$/,
			/^Planifier à nouveau pour le \p{L}+ \d+(er)? \p{L}+$/u,
			/^Planifier à nouveau pour la semaine prochaine$/,
			[/^Ajouter au \p{L}+ \d+(er)? \p{L}+$/u, /^Ajouter pour le \p{L}+ \d+(er)? \p{L}+$/u],
			[
				/^Ajouter à n'importe quel jour de cette semaine$/,
				/^Ajouter pour n'importe quel jour de cette semaine$/,
			],
		],
	] as const)(
		'puts the article before a day on its buttons in %s (#720)',
		async (locale, moveDay, moveWeek, againDay, againWeek, writeDay, writeWeek) => {
			setLocale(locale, { reload: false });
			try {
				renderScreen(Page, { get_meal_plan: weekOf([meal()]) });
				await screen.findByRole('link', { name: /Katsu Curry/ });

				for (const [act, day, week] of [
					[m.plan_move(), moveDay, moveWeek],
					[m.plan_again(), againDay, againWeek],
				] as const) {
					await fireEvent.click(screen.getByRole('button', { name: m.plan_change() }));
					await fireEvent.click(
						within(await screen.findByRole('dialog')).getByRole('button', { name: act }),
					);
					const sheet = await screen.findByRole('dialog', { name: /Katsu Curry/ });
					await fireEvent.click(
						within(sheet).getByRole('radio', {
							name: new RegExp(`^${aPlannedDay(addDays(monday, 10))}`),
						}),
					);
					expect(within(sheet).getByRole('button', { name: day })).toBeInTheDocument();
					await fireEvent.click(
						within(sheet).getByRole('radio', { name: new RegExp(`^${m.plan_any_next_week()}`) }),
					);
					expect(within(sheet).getByRole('button', { name: week })).toBeInTheDocument();
					await fireEvent.click(within(sheet).getByRole('button', { name: m.plan_cancel() }));
				}

				for (const [title, button] of [writeDay, writeWeek]) {
					await fireEvent.click(screen.getAllByRole('button', { name: title })[0]);
					const sheet = await screen.findByRole('dialog', { name: title });
					expect(within(sheet).getByRole('button', { name: button })).toBeInTheDocument();
					await fireEvent.click(within(sheet).getByRole('button', { name: m.plan_cancel() }));
				}
			} finally {
				setLocale('en', { reload: false });
			}
		},
	);

	it('plans a recipe again whose noun is too long to send, at the same amount (#967)', async () => {
		const noun = 'n'.repeat(201);
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([
				meal({ planned_yield: { amount: '6', noun }, written_yield: { amount: '4', noun } }),
			]),
			plan_recipe: { planned_meal: asWritten(meal({ planned_meal_id: 'pm_00000000000000c1' })) },
		});
		expect(await screen.findByRole('link', { name: /Katsu Curry/ })).toHaveAttribute(
			'href',
			'/recipes/b_katsu?amount=1.5&noun=',
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Plan again' }),
		);
		const sheet = await screen.findByRole('dialog', { name: 'Plan Katsu Curry again' });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Show 3 more weeks' }));
		await fireEvent.click(within(sheet).getAllByRole('radio', { name: /^Any day that week/ })[0]);
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Plan it again for / }));
		expect(kamosu.calls.find((call) => call.operation === 'plan_recipe')?.input).toMatchObject({
			planned_yield: { amount: '1.5', noun: '' },
		});
	});

	it('plans written words again with the same words', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([words()]),
			plan_words: ({ words: typed }) => ({ planned_meal: asWritten(words({ words: typed })) }),
		});
		await screen.findByText('Leftovers');

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Plan again' }),
		);
		const sheet = await screen.findByRole('dialog', { name: 'Plan Leftovers again' });
		await fireEvent.click(within(sheet).getByRole('radio', { name: /^Any day next week/ }));
		await fireEvent.click(
			within(sheet).getByRole('button', { name: 'Plan it again for next week' }),
		);
		expect(kamosu.calls).toContainEqual({
			operation: 'plan_words',
			input: { words: 'Leftovers', week: addDays(monday, 7) },
		});
	});

	it('puts a meal earlier or later in its day, and says which of how many it is', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([
				meal(),
				meal({ planned_meal_id: 'pm_0000000000000002', position: 1, title: 'Ceviche' }),
			]),
			move_planned_meal: answered,
		});
		await screen.findByRole('link', { name: /Ceviche/ });

		await fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[1]);
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByText('2 of 2 on this day')).toBeInTheDocument();
		expect(within(sheet).getByRole('button', { name: /Later/ })).toBeDisabled();
		await fireEvent.click(within(sheet).getByRole('button', { name: /Earlier/ }));

		expect(kamosu.calls).toContainEqual({
			operation: 'move_planned_meal',
			input: { planned_meal_id: 'pm_0000000000000002', day: addDays(monday, 3), position: 0 },
		});
	});

	it('titles every sheet in one line, with no faint capitals above it (#717)', async () => {
		renderScreen(Page, { get_meal_plan: weekOf([meal()]) });
		await screen.findByRole('link', { name: /Katsu Curry/ });
		// No faint capitals anywhere, and the line that names the sheet at the title's size.
		const faint = (sheet: HTMLElement) => {
			const title = document.getElementById(sheet.getAttribute('aria-labelledby') ?? '');
			expect(title).toHaveClass('font-display', 'text-title');
			return sheet.querySelector('.text-support-2.uppercase');
		};
		const press = async (sheet: HTMLElement, name: string) => {
			await fireEvent.click(within(sheet).getByRole('button', { name }));
		};

		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		const change = await screen.findByRole('dialog', { name: 'Katsu Curry' });
		expect(faint(change)).toBeNull();
		await press(change, 'Move');
		const move = await screen.findByRole('dialog', { name: 'Move Katsu Curry' });
		expect(faint(move)).toBeNull();
		// Cancelling the move goes back to the meal's own sheet.
		await press(move, 'Cancel');
		await press(await screen.findByRole('dialog', { name: 'Katsu Curry' }), 'Plan again');
		const again = await screen.findByRole('dialog', { name: 'Plan Katsu Curry again' });
		expect(faint(again)).toBeNull();
		await press(again, 'Cancel');
		await press(await screen.findByRole('dialog', { name: 'Katsu Curry' }), 'Done');
		expect(screen.queryByRole('dialog')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Add to any day this week' }));
		const write = await screen.findByRole('dialog', { name: 'Add to any day this week' });
		expect(faint(write)).toBeNull();
		await press(write, 'Cancel');
		expect(screen.queryByRole('dialog')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		expect(
			faint(await screen.findByRole('dialog', { name: 'What are you shopping for?' })),
		).toBeNull();
	});

	it('offers no Earlier and Later for the only meal on its day', async () => {
		renderScreen(Page, { get_meal_plan: weekOf([meal()]) });
		await screen.findByRole('link', { name: /Katsu Curry/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).queryByRole('button', { name: /Earlier/ })).toBeNull();
	});

	it('moves a recipe that can no longer be read, and never plans it again', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([anyDay({ title: 'Shakshuka', gone: true, written_yield: null })]),
		});
		await screen.findByText('Shakshuka');
		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		const sheet = await screen.findByRole('dialog', { name: 'Shakshuka' });
		expect(within(sheet).getByRole('button', { name: 'Move' })).toBeInTheDocument();
		expect(within(sheet).queryByRole('button', { name: 'Plan again' })).toBeNull();
		expect(within(sheet).getByText(/^Any day this week$/)).toBeInTheDocument();
	});

	it('draws the week with no day as a band on the wide layout, and a meal dragged onto a day moves there', async () => {
		const { kamosu } = renderScreen(
			Page,
			{ get_meal_plan: weekOf([anyDay(), meal()]), move_planned_meal: answered },
			undefined,
			'wide',
		);

		const korean = await screen.findByRole('link', { name: /Korean Fried Chicken/ });
		const band = screen.getByRole('region', { name: 'Any day this week' });
		expect(band).toContainElement(korean);
		expect(screen.getByText(/^Drag a meal to another day/)).toBeInTheDocument();

		const card = korean.closest('li') as HTMLElement;
		const saturday = screen.getByRole('group', { name: aPlannedDay(addDays(monday, 5)) });
		await fireEvent.dragStart(card);
		await fireEvent.dragOver(saturday);
		// An empty day keeps its box under the pointer, lit, rather than
		// shrinking to a line and losing the drop (found live).
		const box = saturday.querySelector('[data-empty-day]');
		expect(box).toHaveClass('border-accent');
		await fireEvent.drop(saturday);

		expect(kamosu.calls).toContainEqual({
			operation: 'move_planned_meal',
			input: { planned_meal_id: 'pm_00000000000000b1', day: addDays(monday, 5), position: 0 },
		});
	});
});

describe('the Plan when something goes wrong or nothing is there (#487)', () => {
	it('keeps a + on every day of an empty week, as its sentence says', async () => {
		renderScreen(Page, { get_meal_plan: { planned_meals: [] } });

		expect(await screen.findByText(/or \+ on a day\.$/)).toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: /^Add to / })).toHaveLength(8);
	});

	it('says so when a move is refused, and keeps the sheet open', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			move_planned_meal: { refuse: 'not_found' as const },
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Change' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move' }),
		);
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(within(sheet).getByRole('radio', { name: /^Any day next week/ }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Move it to next week' }));

		expect(await within(sheet).findByRole('alert')).toHaveTextContent("That didn't save");
	});

	it('says so in the sheet when Earlier is refused', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([
				meal(),
				meal({ planned_meal_id: 'pm_0000000000000002', position: 1, title: 'Ceviche' }),
			]),
			move_planned_meal: { refuse: 'not_found' as const },
		});
		await screen.findByRole('link', { name: /Ceviche/ });
		await fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[1]);
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(within(sheet).getByRole('button', { name: /Earlier/ }));

		expect(await within(sheet).findByRole('alert')).toHaveTextContent("That didn't save");
	});

	it('says so when a move by dragging is refused', async () => {
		renderScreen(
			Page,
			{
				get_meal_plan: weekOf([meal()]),
				move_planned_meal: { refuse: 'not_found' as const },
			},
			undefined,
			'wide',
		);
		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		const saturday = screen.getByRole('group', { name: aPlannedDay(addDays(monday, 5)) });
		await fireEvent.dragStart(katsu.closest('li') as HTMLElement);
		await fireEvent.dragOver(saturday);
		await fireEvent.drop(saturday);

		expect(await screen.findByRole('alert')).toHaveTextContent("That didn't save");

		// Gone with the week it was said on.
		await fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('drops a meal onto an empty week with no day, and the lit box goes when the pointer leaves', async () => {
		const { kamosu } = renderScreen(
			Page,
			{
				get_meal_plan: weekOf([meal()]),
				move_planned_meal: ({ planned_meal_id }) => ({
					planned_meal: asWritten(meal({ planned_meal_id })),
				}),
			},
			undefined,
			'wide',
		);
		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		const band = screen.getByRole('region', { name: 'Any day this week' });
		// The phone's words on the wide band too: one explanation on the screen at most (U3, #654).
		const empty = within(band).getByText('No day chosen yet');

		await fireEvent.dragStart(katsu.closest('li') as HTMLElement);
		await fireEvent.dragOver(band);
		expect(empty).toHaveClass('text-accent');
		await fireEvent.dragLeave(band, { relatedTarget: document.body });
		expect(empty).not.toHaveClass('text-accent');
		await fireEvent.dragOver(band);
		await fireEvent.drop(band);

		expect(kamosu.calls).toContainEqual({
			operation: 'move_planned_meal',
			input: { planned_meal_id: 'pm_0000000000000001', week: monday, position: 0 },
		});
	});
});

describe('sending the plan to the Shopping List (#488)', () => {
	const katsu = meal();
	const ceviche = meal({
		planned_meal_id: 'pm_0000000000000002',
		position: 1,
		branch_id: 'b_ceviche',
		title: 'Ceviche',
		planned_yield: null,
		written_yield: { amount: '2', noun: 'servings' },
		sent_factor: 1,
		sent_at: '2026-10-24T09:00:00.000Z',
	});
	const leftovers = meal({
		planned_meal_id: 'pm_0000000000000003',
		day: addDays(monday, 4),
		branch_id: null,
		words: 'Leftovers',
		title: null,
		planned_yield: null,
		written_yield: null,
	});
	const list = { chosen: [], rows: [] };
	const answer = (over: Partial<SendToShoppingListOutput> = {}): SendToShoppingListOutput => ({
		outcome: 'sent',
		sent: [],
		already_sent: [],
		skipped: [],
		planned_meals: [],
		shopping_list: list,
		...over,
	});

	it('chooses a week in its sheet, says what each day would send, and says what went', async () => {
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([katsu, ceviche, leftovers]),
			send_to_shopping_list: answer({
				sent: [
					{
						branch_id: 'b_katsu',
						title: 'Katsu Curry',
						added_factor: 1.5,
						raised: false,
						planned_meals: [katsu.planned_meal_id],
						was_on_list: true,
						shopping_yield: { amount: '10', noun: 'servings' },
						written_yield: { amount: '4', noun: 'servings' },
						yield_nouns: { one: 'serving', many: 'servings' },
					},
				],
				already_sent: [
					{
						planned_meal_id: ceviche.planned_meal_id,
						branch_id: 'b_ceviche',
						title: 'Ceviche',
						planned_fewer: false,
					},
				],
				skipped: [
					{
						planned_meal_id: leftovers.planned_meal_id,
						title: null,
						words: 'Leftovers',
						reason: 'words',
					},
				],
			}),
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });

		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		const sheet = await screen.findByRole('dialog', { name: 'What are you shopping for?' });
		const go = within(sheet).getByRole('button', { name: 'Choose what to send' });
		expect(go).toBeDisabled();
		// What each day would send: a recipe at its amount, one sent, and words that stay.
		const thursday = within(sheet).getByRole('button', {
			name: new RegExp(aPlannedDay(addDays(monday, 3))),
		});
		expect(thursday).toHaveTextContent('Katsu Curry 6 servings');
		expect(thursday).toHaveTextContent('Ceviche sent');
		expect(
			within(sheet).getByRole('button', { name: new RegExp(aPlannedDay(addDays(monday, 4))) }),
		).toHaveTextContent('Leftovers stays on the plan');

		await fireEvent.click(within(sheet).getByRole('button', { name: /^This week/ }));
		expect(thursday).toBeDisabled();
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Send 1 recipe to shopping' }));

		expect(kamosu.calls).toContainEqual({
			operation: 'send_to_shopping_list',
			input: { days: [], weeks: [monday], any_day_of: [], send_id: expect.any(String) },
		});
		const said = await screen.findByRole('status');
		expect(said).toHaveTextContent('Sent to your Shopping List:');
		expect(said).toHaveTextContent('Katsu Curry, 6 servings · now 10 servings on the list');
		expect(said).toHaveTextContent('Already sent before: Ceviche.');
		expect(said).toHaveTextContent('Not sent: Leftovers (written words).');
		expect(within(said).getByRole('link', { name: 'See the list' })).toHaveAttribute(
			'href',
			'/shopping',
		);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('sends a day, or a week with no day, on its own', async () => {
		const undated = meal({
			planned_meal_id: 'pm_0000000000000004',
			day: null,
			branch_id: 'b_chili',
			title: 'Chili',
		});
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([undated, katsu]),
			send_to_shopping_list: answer(),
		});
		await screen.findByRole('link', { name: /Chili/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(await within(sheet).findByRole('button', { name: /^Any day/ }));
		await fireEvent.click(
			within(sheet).getByRole('button', { name: new RegExp(aPlannedDay(addDays(monday, 3))) }),
		);
		await fireEvent.click(
			within(sheet).getByRole('button', { name: 'Send 2 recipes to shopping' }),
		);
		expect(kamosu.calls).toContainEqual({
			operation: 'send_to_shopping_list',
			input: {
				days: [addDays(monday, 3)],
				weeks: [],
				any_day_of: [monday],
				send_id: expect.any(String),
			},
		});
		expect(await screen.findByRole('status')).toHaveTextContent(
			'Nothing to send: no recipe is planned on what you chose.',
		);
	});

	it('names a recipe once: not as sent before when it went now, nor when planned for fewer', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([katsu]),
			send_to_shopping_list: answer({
				sent: [
					{
						branch_id: 'b_katsu',
						title: 'Katsu Curry',
						added_factor: 0.5,
						raised: true,
						planned_meals: [katsu.planned_meal_id],
						was_on_list: false,
						shopping_yield: { amount: '2', noun: 'servings' },
						written_yield: { amount: '4', noun: 'servings' },
						yield_nouns: { one: 'serving', many: 'servings' },
					},
				],
				already_sent: [
					{
						planned_meal_id: 'pm_0000000000000009',
						branch_id: 'b_katsu',
						title: 'Katsu Curry',
						planned_fewer: false,
					},
					{
						planned_meal_id: 'pm_0000000000000008',
						branch_id: 'b_dandan',
						title: 'Dan Dan',
						planned_fewer: true,
					},
					{
						planned_meal_id: 'pm_0000000000000007',
						branch_id: 'b_ceviche',
						title: 'Ceviche',
						planned_fewer: false,
					},
				],
			}),
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(await within(sheet).findByRole('button', { name: /^This week/ }));
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Send/ }));
		const said = await screen.findByRole('status');
		expect(said).toHaveTextContent('Katsu Curry, 2 servings more');
		expect(said).toHaveTextContent('Already sent before: Ceviche.');
		expect(said).toHaveTextContent('Dan Dan: planned for fewer since it was sent');
	});

	it('says nothing is planned on what was chosen, rather than that it all went', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([katsu]),
			send_to_shopping_list: answer(),
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(await within(sheet).findByRole('button', { name: /^The week after/ }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Send to shopping' }));
		const said = await screen.findByRole('status');
		expect(said).toHaveTextContent('Nothing to send: no recipe is planned on what you chose.');
		expect(said).not.toHaveTextContent('went to your list');
	});

	it('never says words left behind went to the list', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([leftovers]),
			send_to_shopping_list: answer({
				skipped: [
					{
						planned_meal_id: leftovers.planned_meal_id,
						title: null,
						words: 'Leftovers',
						reason: 'words',
					},
				],
			}),
		});
		await screen.findByText('Leftovers');
		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(await within(sheet).findByRole('button', { name: /^This week/ }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Send to shopping' }));
		const said = await screen.findByRole('status');
		expect(said).toHaveTextContent('Nothing new to send. Not sent: Leftovers (written words).');
		expect(said).not.toHaveTextContent('went to your list');
	});

	it('marks what went, what more is to send, and what was planned for fewer', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([
				meal({ sent_factor: 1, sent_at: '2026-10-24T09:00:00.000Z' }),
				ceviche,
				meal({
					planned_meal_id: 'pm_0000000000000005',
					day: addDays(monday, 5),
					branch_id: 'b_pie',
					title: 'Chicken pie',
					planned_yield: { amount: '2', noun: '' },
					written_yield: { amount: '4 to 6', noun: 'servings' },
					sent_factor: 3,
					sent_at: '2026-10-24T09:00:00.000Z',
				}),
			]),
		});
		expect(await screen.findByRole('link', { name: /Katsu Curry/ })).toHaveTextContent(
			'Sent for 4 · 2 servings more to send',
		);
		expect(screen.getByRole('link', { name: /Ceviche/ })).toHaveTextContent('Sent to shopping');
		expect(screen.getByRole('link', { name: /Chicken pie/ })).toHaveTextContent('Sent for ×3');

		// The meal's own sheet says when, and what the next send would do.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[0]);
		const sheet = await screen.findByRole('dialog');
		expect(sheet).toHaveTextContent(
			`Sent to your Shopping List for 4 servings on ${aPlannedDay('2026-10-24')}. Planned for more since: the next send adds 2 servings.`,
		);
	});

	it('says a send made offline waits, and what it did once it landed', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([katsu]),
			send_to_shopping_list: answer({ outcome: 'waiting' }),
		});
		await screen.findByRole('link', { name: /Katsu Curry/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Send to shopping' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(await within(sheet).findByRole('button', { name: /^This week/ }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Send 1 recipe to shopping' }));
		expect(await screen.findByRole('status')).toHaveTextContent(
			'Waiting to send. This send waits on this phone',
		);
		expect(screen.getByRole('link', { name: /Katsu Curry/ })).not.toHaveTextContent('Sent');

		// The list changed on another device before it arrived.
		landedSend.answer = answer({ outcome: 'refused' });
		await vi.waitFor(() =>
			expect(screen.getByRole('status')).toHaveTextContent(
				'Nothing was sent. Your Shopping List changed on another device',
			),
		);
		expect(landedSend.answer).toBeNull();
	});
});

describe('what was cooked (#489)', () => {
	const lastMonday = addDays(monday, -7);
	/** Last week, as the server read it: what was cooked, and what was not. */
	const lastWeek = [
		meal({ planned_meal_id: 'pm_00000000000000d1', day: lastMonday, cooked: true }),
		meal({
			planned_meal_id: 'pm_00000000000000d2',
			day: addDays(lastMonday, 2),
			branch_id: 'b_ceviche',
			title: 'Ceviche',
			main_photo: 'p_ceviche',
		}),
		meal({
			planned_meal_id: 'pm_00000000000000d3',
			day: addDays(lastMonday, 2),
			branch_id: null,
			words: 'Eating out',
			title: null,
			planned_yield: null,
			written_yield: null,
		}),
		meal({
			planned_meal_id: 'pm_00000000000000d4',
			day: addDays(lastMonday, 4),
			branch_id: 'b_shakshuka',
			title: 'Shakshuka',
			gone: true,
			planned_yield: null,
			written_yield: null,
			// Said by an older server: the screen still shows nothing.
			cooked: true,
		}),
	];
	const recipeRow = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

	it('says a recipe was cooked, and fades a past one nobody cooked', async () => {
		renderScreen(Page, {
			get_meal_plan: ({ from }: GetMealPlanInput): GetMealPlanOutput => ({
				planned_meals: from === lastMonday ? lastWeek : [],
			}),
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'The week before' }));
		await screen.findByText('Ceviche');

		const katsu = recipeRow('Katsu Curry');
		expect(katsu).toHaveTextContent('Cooked');
		expect(screen.getByText('Katsu Curry')).not.toHaveClass('text-ink-2');
		const ceviche = recipeRow('Ceviche');
		expect(ceviche).not.toHaveTextContent('Cooked');
		expect(screen.getByText('Ceviche')).toHaveClass('text-ink-2');
		expect(ceviche.querySelector('img')).toHaveClass('grayscale');
		// Written words and a recipe that can no longer be read carry neither.
		expect(recipeRow('Eating out')).not.toHaveTextContent('Cooked');
		expect(recipeRow('Shakshuka')).not.toHaveTextContent('Cooked');
		expect(recipeRow('Eating out').querySelector('.grayscale, .opacity-45')).toBeNull();
		expect(recipeRow('Shakshuka').querySelector('.grayscale, .opacity-45')).toBeNull();
		// A past day no longer fades as a whole: only its date does.
		expect(document.querySelector('section.opacity-60')).toBeNull();
		expect(document.querySelectorAll('h2.opacity-60').length).toBeGreaterThan(0);
	});

	it('fades nothing on a day still to come, cooked or not', async () => {
		renderScreen(Page, {
			get_meal_plan: weekOf([
				meal({ day: addDays(monday, 7 - 1) }),
				meal({
					planned_meal_id: 'pm_0000000000000002',
					day: addDays(monday, 7 - 1),
					branch_id: 'b_ceviche',
					title: 'Ceviche',
					cooked: true,
				}),
			]),
		});
		await screen.findByText('Ceviche');
		expect(recipeRow('Katsu Curry')).not.toHaveTextContent('Cooked');
		expect(screen.getByText('Katsu Curry')).not.toHaveClass('text-ink-2');
		expect(recipeRow('Ceviche')).toHaveTextContent('Cooked');
	});
});

describe('a change to the plan refused once the cook has gone on (#993)', () => {
	const LEFTOVERS = { branch_id: null, words: 'Leftovers', title: null, written_yield: null };
	const onPlan = {
		'a recipe': { of: meal(), name: 'Katsu Curry' },
		'written words': {
			of: meal({ ...LEFTOVERS, planned_yield: null, yield_nouns: null }),
			name: 'Leftovers',
		},
	};

	const press = async (name: string | RegExp) =>
		fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));
	const change = async () =>
		fireEvent.click((await screen.findAllByRole('button', { name: 'Change' }))[0]!);
	const toNextWeek = async (act: string, does: RegExp) => {
		await change();
		await press(act);
		await fireEvent.click(await screen.findByRole('radio', { name: /^Any day next week/ }));
		await press(does);
	};
	const write = async () => {
		await fireEvent.click(await screen.findByRole('button', { name: 'Add to any day this week' }));
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Eating out' } });
		await press(/^Put it on/);
	};
	const send = async () => {
		await fireEvent.click(await screen.findByRole('button', { name: m.plan_send() }));
		await fireEvent.click(await screen.findByRole('button', { name: /^This week/ }));
		await press(/^Send/);
	};

	interface Act {
		operation: string;
		on?: keyof typeof onPlan;
		press: () => Promise<unknown>;
		said: string;
	}
	const ACTS: Record<string, Act> = {
		'a move': {
			operation: 'move_planned_meal',
			press: () => toNextWeek('Move', /^Move it to/),
			said: 'Katsu Curry was not moved on your plan',
		},
		'a move of written words': {
			operation: 'move_planned_meal',
			on: 'written words',
			press: () => toNextWeek('Move', /^Move it to/),
			said: 'Leftovers was not moved on your plan',
		},
		'planning it again': {
			operation: 'plan_recipe',
			press: () => toNextWeek('Plan again', /^Plan it again/),
			said: 'Katsu Curry was not planned',
		},
		'an amount': {
			operation: 'set_planned_yield',
			press: async () => {
				await change();
				await fireEvent.click(await screen.findByRole('radio', { name: /^Double/ }));
			},
			said: 'Katsu Curry was not changed on your plan',
		},
		'a place in its day': {
			operation: 'move_planned_meal',
			press: async () => {
				await change();
				await press(/Later/);
			},
			said: 'Katsu Curry was not moved on your plan',
		},
		'taking it off': {
			operation: 'remove_planned_meal',
			press: async () => {
				await change();
				await press(m.plan_take_off());
			},
			said: 'Katsu Curry was not taken off your plan',
		},
		'other words': {
			operation: 'set_planned_words',
			on: 'written words',
			press: async () => {
				await change();
				await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Eating out' } });
				await press(m.plan_done());
			},
			said: 'Leftovers was not changed on your plan',
		},
		'words on a day': {
			operation: 'plan_words',
			press: write,
			said: 'Eating out was not planned',
		},
		'a send': {
			operation: 'send_to_shopping_list',
			press: send,
			said: 'Your plan was not sent to your shopping list',
		},
	};

	/** An act pressed, and its answer held back. */
	async function pressed(act: Act) {
		const answer = heldBack<never>();
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([
				onPlan[act.on ?? 'a recipe'].of,
				meal({ planned_meal_id: 'pm_0000000000000002', position: 1, title: 'Ceviche' }),
			]),
			[act.operation]: () => answer.answer,
		});
		await act.press();
		await waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === act.operation)).toBe(true),
		);
		return () => answer.release({ refuse: 'internal' } as never);
	}
	const saysIt = async (act: Act) => {
		const said = await saidThere(act.said);
		expect(said).toHaveTextContent("That didn't save");
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		const recipe = within(said).queryByRole('button', { name: 'Open the recipe' });
		// A recipe can be opened. Words, and a whole week, cannot.
		expect(recipe !== null).toBe(act.said.startsWith('Katsu Curry'));
	};

	it.each(Object.keys(ACTS))('says %s on the next page', async (name) => {
		const refuse = await pressed(ACTS[name]!);
		goesOn();
		refuse();
		await saysIt(ACTS[name]!);
	});

	it.each(Object.keys(ACTS))('says %s on the Plan, once its sheet is closed', async (name) => {
		const refuse = await pressed(ACTS[name]!);
		render(Unsaid, { props: { pathname: '/plan' } });
		await fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
		refuse();
		await saysIt(ACTS[name]!);
	});

	it.each(Object.keys(ACTS))('says %s while the next page is still being fetched', async (name) => {
		const refuse = await pressed(ACTS[name]!);
		setOff('/plan', '/shopping');
		refuse();
		await screen.findByRole('alert');
		goesOn();
		await saysIt(ACTS[name]!);
	});

	it('gives the words changed on a meal to copy', async () => {
		const refuse = await pressed(ACTS['other words']!);
		goesOn();
		refuse();
		const said = await saidThere('Leftovers was not changed on your plan');
		expect(said).toHaveTextContent('Eating out');
		expect(within(said).getByRole('button', { name: 'Copy what I wrote' })).toBeInTheDocument();
	});

	it('offers no way to a recipe that can no longer be read', async () => {
		const answer = heldBack<never>();
		renderScreen(Page, {
			get_meal_plan: weekOf([meal({ gone: true })]),
			remove_planned_meal: () => answer.answer,
		});
		await fireEvent.click(await screen.findByRole('button', { name: m.plan_remove() }));
		await press(m.plan_take_off());
		goesOn();
		answer.release({ refuse: 'internal' } as never);
		const said = await saidThere('Katsu Curry was not taken off your plan');
		expect(within(said).queryByRole('button', { name: 'Open the recipe' })).toBeNull();
	});

	it('says nothing of an amount a later one has taken the place of', async () => {
		const answer = heldBack<never>();
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			set_planned_yield: () => answer.answer,
		});
		await change();
		await fireEvent.click(await screen.findByRole('radio', { name: /^Double/ }));
		kamosu.answer('set_planned_yield', { planned_meal: asWritten(meal()) });
		await fireEvent.click(await screen.findByRole('radio', { name: /^Triple/ }));
		goesOn();
		answer.release({ refuse: 'internal' } as never);
		await new Promise((wake) => setTimeout(wake, 20));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('says nothing of an amount a later one took the place of in the sheet opened again', async () => {
		const answer = heldBack<never>();
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([meal()]),
			set_planned_yield: () => answer.answer,
		});
		await change();
		await fireEvent.click(await screen.findByRole('radio', { name: /^Double/ }));
		await fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
		await change();
		kamosu.answer('set_planned_yield', { planned_meal: asWritten(meal()) });
		await fireEvent.click(await screen.findByRole('radio', { name: /^Triple/ }));
		goesOn();
		answer.release({ refuse: 'internal' } as never);
		await new Promise((wake) => setTimeout(wake, 20));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	/** Drag the Katsu Curry to Saturday, on the wide layout. */
	async function drag() {
		const answer = heldBack<never>();
		renderScreen(
			Page,
			{ get_meal_plan: weekOf([meal()]), move_planned_meal: () => answer.answer },
			undefined,
			'wide',
		);
		const katsu = await screen.findByRole('link', { name: /Katsu Curry/ });
		const saturday = screen.getByRole('group', { name: aPlannedDay(addDays(monday, 5)) });
		await fireEvent.dragStart(katsu.closest('li') as HTMLElement);
		await fireEvent.dragOver(saturday);
		await fireEvent.drop(saturday);
		return () => answer.release({ refuse: 'internal' } as never);
	}
	const MOVED = { operation: '', press: async () => {}, said: ACTS['a move']!.said };

	it('says a drag on the next page', async () => {
		const refuse = await drag();
		goesOn();
		refuse();
		await saysIt(MOVED);
	});

	it('says a drag on the card, not under another week', async () => {
		const refuse = await drag();
		render(Unsaid, { props: { pathname: '/plan' } });
		await fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
		refuse();
		await saysIt(MOVED);
	});
});

describe('a change to the plan answered once another sheet is open (#995)', () => {
	const OTHER = meal({
		planned_meal_id: 'pm_0000000000000002',
		position: 1,
		branch_id: null,
		words: 'Leftovers',
		title: null,
		written_yield: null,
		planned_yield: null,
		yield_nouns: null,
	});
	const FIRST = { ...OTHER, planned_meal_id: 'pm_0000000000000001', position: 0, words: 'Soup' };
	const press = async (name: string | RegExp) =>
		fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));
	const close = async () => fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
	const change = async (index: number) =>
		fireEvent.click((await screen.findAllByRole('button', { name: 'Change' }))[index]!);
	const box = () => within(screen.getByRole('dialog')).getByRole('textbox');
	const toNextWeek = async (act: string, does: RegExp) => {
		await change(0);
		await press(act);
		await fireEvent.click(await screen.findByRole('radio', { name: /^Any day next week/ }));
		await press(does);
	};
	const send = async () => {
		await fireEvent.click(await screen.findByRole('button', { name: m.plan_send() }));
		await fireEvent.click(await screen.findByRole('button', { name: /^This week/ }));
		await press(/^Send/);
	};
	const answer = { planned_meal: asWritten(FIRST) };

	const ACTS: Record<string, { operation: string; press: () => Promise<unknown>; yes: unknown }> = {
		'a move': {
			operation: 'move_planned_meal',
			press: () => toNextWeek('Move', /^Move it to/),
			yes: answer,
		},
		'planning it again': {
			operation: 'plan_words',
			press: () => toNextWeek('Plan again', /^Plan it again/),
			yes: answer,
		},
		'taking it off': {
			operation: 'remove_planned_meal',
			press: async () => {
				await change(0);
				await press(m.plan_take_off());
			},
			yes: { planned_meal: null },
		},
		'other words': {
			operation: 'set_planned_words',
			press: async () => {
				await change(0);
				await fireEvent.input(box(), { target: { value: 'Broth' } });
				await press(m.plan_done());
			},
			yes: { planned_meal: asWritten({ ...FIRST, words: 'Broth' }) },
		},
		'words on a day': {
			operation: 'plan_words',
			press: async () => {
				await fireEvent.click(
					await screen.findByRole('button', { name: 'Add to any day this week' }),
				);
				await fireEvent.input(box(), { target: { value: 'Eating out' } });
				await press(/^Put it on/);
			},
			yes: answer,
		},
		'a send': {
			operation: 'send_to_shopping_list',
			press: send,
			yes: {
				outcome: 'sent',
				sent: [],
				already_sent: [],
				skipped: [],
				planned_meals: [],
				shopping_list: { chosen: [], rows: [] },
			},
		},
	};

	/** An act pressed, and its yes held back. */
	async function pressed(name: string) {
		const act = ACTS[name]!;
		const held = heldBack<never>();
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: weekOf([FIRST, OTHER]),
			[act.operation]: () => held.answer,
		});
		await act.press();
		await waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === act.operation)).toBe(true),
		);
		return async () => {
			held.release(act.yes as never);
			await new Promise((wake) => setTimeout(wake, 20));
		};
	}

	it.each(Object.keys(ACTS))('leaves the sheet opened since open, after %s', async (name) => {
		const yes = await pressed(name);
		await close();
		// Move and Plan again rise in the place of the meal's own sheet, which comes back.
		if (screen.queryByRole('dialog')) await close();
		await change(1);
		await fireEvent.input(box(), { target: { value: 'Leftovers, twice' } });
		await yes();
		expect(box()).toHaveValue('Leftovers, twice');
	});

	it.each(Object.keys(ACTS))('closes its own sheet, after %s', async (name) => {
		const yes = await pressed(name);
		await yes();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it.each(['a move', 'planning it again'])(
		'leaves the meal’s own sheet open where it was gone back to, after %s',
		async (name) => {
			const yes = await pressed(name);
			await close();
			await fireEvent.input(box(), { target: { value: 'Soup, twice' } });
			await yes();
			expect(box()).toHaveValue('Soup, twice');
		},
	);

	it('keeps that sheet on a meal gone to next week, and opens none there by itself', async () => {
		const held = heldBack<never>();
		const gone = { ...FIRST, week: addDays(monday, 7), day: null };
		let landed = false;
		const { kamosu } = renderScreen(Page, {
			get_meal_plan: ({ from }: GetMealPlanInput) => ({
				planned_meals: from === monday ? (landed ? [OTHER] : [FIRST, OTHER]) : landed ? [gone] : [],
			}),
			move_planned_meal: () => held.answer,
			set_planned_words: { planned_meal: asWritten({ ...gone, words: 'Soup, twice' }) },
		});
		await toNextWeek('Move', /^Move it to/);
		await close();
		await fireEvent.input(box(), { target: { value: 'Soup, twice' } });
		landed = true;
		held.release({ planned_meal: asWritten(gone) } as never);
		await waitFor(() =>
			expect(screen.getAllByRole('button', { name: 'Change', hidden: true })).toHaveLength(1),
		);
		expect(box()).toHaveValue('Soup, twice');
		await press(m.plan_done());
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(kamosu.calls.filter((call) => call.operation === 'set_planned_words')).toHaveLength(1);
		await fireEvent.click(screen.getByRole('button', { name: 'The week after' }));
		await screen.findByText('Soup');
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('leaves other words being written open', async () => {
		const yes = await pressed('words on a day');
		await close();
		await fireEvent.click(screen.getByRole('button', { name: 'Add to any day this week' }));
		await fireEvent.input(box(), { target: { value: 'Pancakes' } });
		await yes();
		expect(box()).toHaveValue('Pancakes');
	});

	it('leaves another send being chosen open', async () => {
		const yes = await pressed('a send');
		await close();
		await fireEvent.click(screen.getByRole('button', { name: m.plan_send() }));
		await yes();
		expect(screen.getByRole('dialog')).toBeInTheDocument();
	});

	it('shows the words saved in the same sheet opened again, and does not send the old ones back', async () => {
		const yes = await pressed('other words');
		await close();
		await change(0);
		expect(box()).toHaveValue('Soup');
		await yes();
		expect(box()).toHaveValue('Broth');
	});
});

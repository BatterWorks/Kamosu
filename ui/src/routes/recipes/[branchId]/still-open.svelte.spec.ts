/**
 * The screen-seam test for what is open on the recipe page when the recipe is
 * read again with its lines moved, changed on another device or by a Co-author
 * (#972): an unfolded Component, its method at the foot of the page and a
 * Step's photograph stay with their own line, and where that line is gone or
 * reworded nothing else opens in its place. A Step's number is the one it has
 * in the list on screen. The marked lines of another version are tested in
 * `recipe.svelte.spec.ts`, beside the comparison they need.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { refreshed } from '#lib/offline/device.svelte.js';
import { standIn, type Answers } from '#lib/api/stand-in.js';
import type { GetRecipeOutput } from '#lib/api/catalogue.js';
import { m } from '#lib/paraglide/messages.js';
import RecipeTestHarness from './RecipeTestHarness.svelte';
import { heldBack } from '../../../testing/held-back';
import { changedSince } from '../../../testing/changed-since';
import { recipeAnswer, threadBranch } from '../../../testing/recipes';

type Component = GetRecipeOutput['versions'][number]['components'][number];
type Step = GetRecipeOutput['versions'][number]['content']['steps'][number];

/** The recipe a line names, unfolded: its one ingredient and its one step say whose they are. */
const naming = (title: string, ...path: number[]): Component => ({
	path,
	lineage_id: `l_${title}`,
	held: true,
	stopped: false,
	branch_id: `b_${title}`,
	title,
	share: 1,
	said: `${title}, the whole recipe`,
	content: {
		...recipeAnswer().versions[0]!.content,
		title,
		ingredients: [{ kind: 'ingredient', text: `flour for ${title}` }],
		steps: [{ kind: 'step', text: `Make ${title}.`, photo: null }],
	},
	readings: [null],
	measured: { ingredients: [null], steps: [null] },
});

const step = (text: string, photo: string | null = null): Step => ({ kind: 'step', text, photo });

/** The recipe at a Version. A line named after a recipe is a Component, unless told which are. */
function at(
	version_id: string,
	lines: string[],
	{
		steps = [step('Bake it.')],
		components = lines.flatMap((text, index) =>
			/^(Dough|Sauce)/.test(text) ? [naming(text, index)] : [],
		),
		branch_id = 'b_1',
	}: { steps?: Step[]; components?: Component[]; branch_id?: string } = {},
): GetRecipeOutput {
	const read = recipeAnswer({
		branch_id,
		title: branch_id === 'b_1' ? 'Pizza' : 'Calzone',
		steps,
		ingredients: lines.map((text) => ({ kind: 'ingredient' as const, text })),
	});
	const [head] = read.versions;
	return {
		...read,
		head_version_id: version_id,
		versions: [
			{
				...head!,
				version_id,
				components,
				readings: lines.map(() => null),
				measured: { ...head!.measured, ingredients: lines.map(() => null) },
			},
		],
	};
}

/** The page on a recipe, which another device can change. */
async function reading(first: GetRecipeOutput, over: Answers = {}) {
	let now = first;
	const kamosu = standIn({
		get_recipe: ({ branch_id }) =>
			branch_id === 'b_1'
				? now
				: at('v_calzone', ['Dough'], { branch_id, steps: [step('Bake it.', 'p_bake')] }),
		get_thread: {
			lineage_id: 'l_1',
			read_mark: 'm_1',
			title: 'Pizza',
			branches: [threadBranch('b_1')],
			versions: [],
			attempts: [],
		},
		list_attempts: { attempts: [] },
		get_recipe_job: { job: null },
		can_read_recipe_again: {
			can_read_again: false,
			from: null,
			link: null,
			original: null,
			reason: 'no_runner' as const,
		},
		changed_since: changedSince(),
		note_recipe_opened: { lineage_id: 'l_1', opened_at: '2026-12-24T00:00:00Z' },
		shopping_basis: {
			branch_id: 'b_1',
			read_mark: 'm_1',
			title: 'Pizza',
			written_yield: null,
			yield_nouns: null,
			lines: [],
		},
		get_shopping_list: { chosen: [], rows: [] },
		...over,
	});
	const { rerender } = render(RecipeTestHarness, {
		props: { client: kamosu.client, branchId: 'b_1' },
	});
	await screen.findByRole('heading', { name: 'Pizza' });
	const reads = () => kamosu.calls.filter((call) => call.operation === 'get_recipe').length;
	const settle = async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await tick();
	};
	return {
		/** The recipe is saved elsewhere, and the phone, which kept it, hears so. */
		async becomes(changed: GetRecipeOutput) {
			now = changed;
			const before = reads();
			refreshed.set('get_recipe', (refreshed.get('get_recipe') ?? 0) + 1);
			await vi.waitFor(() => expect(reads()).toBeGreaterThan(before));
			await settle();
		},
		async goTo(branchId: string, title: string) {
			await rerender({ client: kamosu.client, branchId });
			await screen.findByRole('heading', { name: title });
			await settle();
		},
	};
}

const said = (title: string) => screen.getByRole('button', { name: `${title}, the whole recipe` });
/** The recipes unfolded in the list, and those whose method stands at the foot of the page. */
const unfolded = () =>
	screen.queryAllByText(/^flour for /).map((each) => each.textContent!.replace('flour for ', ''));
const methods = () =>
	screen.queryAllByText(/^Make /).map((each) => each.textContent!.replace(/^Make |\.$/g, ''));

describe('an unfolded Component when the recipe is read again (#972)', () => {
	it('is the one unfolded after a line came in above it, its method included', async () => {
		const page = await reading(at('v_1', ['Dough']));
		await fireEvent.click(said('Dough'));
		await page.becomes(at('v_2', ['Sauce', 'Dough']));

		expect(said('Sauce')).toHaveAttribute('aria-expanded', 'false');
		expect(said('Dough')).toHaveAttribute('aria-expanded', 'true');
		expect(unfolded()).toEqual(['Dough']);
		expect(methods()).toEqual(['Dough']);
		const link = screen.getByRole('link', { name: m.recipe_component_method_below() });
		const foot = screen.getByText('Make Dough.').closest('section')!;
		expect(link).toHaveAttribute('href', `#${foot.id}`);

		// And it is that one a second tap folds.
		await fireEvent.click(said('Dough'));
		expect(unfolded()).toEqual([]);
		expect(methods()).toEqual([]);
	});

	it.each([
		['gone', ['Sauce']],
		['reworded', ['Sauce', 'Dough, rested']],
	])('folds where its line is %s, and nothing opens in its place', async (_, lines) => {
		const page = await reading(at('v_1', ['Dough']));
		await fireEvent.click(said('Dough'));
		await page.becomes(at('v_2', lines));
		expect(said('Sauce')).toBeInTheDocument();
		expect(unfolded()).toEqual([]);
		expect(methods()).toEqual([]);
	});

	it('is told apart from a line of the same words, as the Core tells them', async () => {
		const page = await reading(at('v_1', ['Dough', 'Dough']));
		await fireEvent.click(screen.getAllByRole('button', { name: /^Dough, the whole/ })[1]!);
		await page.becomes(at('v_2', ['Sauce', 'Dough', 'Dough']));
		const open = screen
			.getAllByRole('button', { name: /, the whole recipe$/ })
			.map((each) => each.getAttribute('aria-expanded'));
		expect(open).toEqual(['false', 'false', 'true']);
	});

	it('is folded on the next recipe, whose line reads the same', async () => {
		const page = await reading(at('v_1', ['Dough']));
		await fireEvent.click(said('Dough'));
		await page.goTo('b_2', 'Calzone');
		expect(unfolded()).toEqual([]);
		expect(methods()).toEqual([]);
		await page.goTo('b_1', 'Pizza');
		expect(unfolded()).toEqual([]);
	});

	it('is folded on the next recipe though it was unfolded while that one was read', async () => {
		const next = heldBack<GetRecipeOutput>();
		const page = await reading(at('v_1', ['Dough']), {
			get_recipe: ({ branch_id }) => (branch_id === 'b_1' ? at('v_1', ['Dough']) : next.answer),
		});
		const gone = page.goTo('b_2', 'Calzone');
		await tick();
		await fireEvent.click(said('Dough'));
		expect(unfolded()).toEqual(['Dough']);
		next.release(at('v_calzone', ['Dough'], { branch_id: 'b_2' }));
		await gone;
		expect(said('Dough')).toBeInTheDocument();
		expect(unfolded()).toEqual([]);
	});

	it('is unfolded again once its line is back', async () => {
		// As it is once an older copy the phone kept has been shown for a moment.
		const page = await reading(at('v_1', ['Dough']));
		await fireEvent.click(said('Dough'));
		await page.becomes(at('v_2', ['Sauce']));
		await page.becomes(at('v_1', ['Sauce', 'Dough']));
		expect(unfolded()).toEqual(['Dough']);
	});

	it('has the method of the recipe inside it at the foot of the page too', async () => {
		const nested = (index: number) => {
			const dough = naming('Dough', index);
			dough.content!.ingredients = [{ kind: 'ingredient', text: 'Starter' }];
			return [dough, naming('Starter', index, 0)];
		};
		const page = await reading(at('v_1', ['Dough'], { components: nested(0) }));
		expect(methods()).toEqual([]);
		await fireEvent.click(said('Dough'));
		const leads = () => {
			for (const link of screen.getAllByRole('link', { name: m.recipe_component_method_below() }))
				expect(
					document.querySelector(`[id="${link.getAttribute('href')!.slice(1)}"]`),
				).not.toBeNull();
			expect(methods()).toEqual(['Dough', 'Starter']);
		};
		leads();
		await page.becomes(at('v_2', ['1 l water', 'Dough'], { components: nested(1) }));
		leads();
	});
});

describe('the Steps when the recipe is read again (#972)', () => {
	/** Each Step as the page numbers it. */
	const numbered = () =>
		[...document.querySelectorAll('#method li')].map((row) =>
			row.textContent!.trim().replace(/\s+/g, ' '),
		);
	const shown = () => within(screen.getByRole('dialog')).getByAltText(/./).getAttribute('src');

	it('are numbered from one, wherever a Step or a heading came in', async () => {
		const page = await reading(at('v_1', [], { steps: [step('Knead.'), step('Bake.')] }));
		expect(numbered()).toEqual(['1 Knead.', '2 Bake.']);
		await page.becomes(
			at('v_2', [], {
				steps: [
					{ kind: 'section', text: 'The dough', photo: null },
					step('Weigh.'),
					step('Knead.'),
					{ kind: 'section', text: 'The oven', photo: null },
					step('Bake.'),
				],
			}),
		);
		expect(numbered()).toEqual(['The dough', '1 Weigh.', '2 Knead.', 'The oven', '3 Bake.']);
	});

	it('keep the photograph that is open, and put it away where its Step is gone', async () => {
		const knead = step('Knead.', 'p_knead');
		const page = await reading(at('v_1', [], { steps: [knead] }));
		await fireEvent.click(screen.getByRole('button', { name: m.step_photo_open({ number: 1 }) }));
		expect(shown()).toBe('/api/photographs/p_knead/page');

		const weigh = step('Weigh.', 'p_weigh');
		await page.becomes(at('v_2', [], { steps: [weigh, knead] }));
		expect(shown()).toBe('/api/photographs/p_knead/page');

		await page.becomes(at('v_3', [], { steps: [weigh] }));
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('keep the photograph that is open apart from one of a Step that reads the same', async () => {
		const [first, second] = [step('Mix.', 'p_first'), step('Mix.', 'p_second')];
		const page = await reading(at('v_1', [], { steps: [second] }));
		await fireEvent.click(screen.getByRole('button', { name: m.step_photo_open({ number: 1 }) }));
		await page.becomes(at('v_2', [], { steps: [first, second] }));
		expect(shown()).toBe('/api/photographs/p_second/page');
		await page.becomes(at('v_3', [], { steps: [first] }));
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('leave no photograph open on the next recipe, whose Step reads the same', async () => {
		// As a Copy's is, its photograph too.
		const page = await reading(at('v_1', [], { steps: [step('Bake it.', 'p_bake')] }));
		await fireEvent.click(screen.getByRole('button', { name: m.step_photo_open({ number: 1 }) }));
		await page.goTo('b_2', 'Calzone');
		expect(
			screen.getByRole('button', { name: m.step_photo_open({ number: 1 }) }),
		).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).toBeNull();
		await page.goTo('b_1', 'Pizza');
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('give the caret back to the photograph’s own Step, wherever that is by then', async () => {
		const [weigh, knead] = [step('Weigh.', 'p_weigh'), step('Knead.', 'p_knead')];
		const page = await reading(at('v_1', [], { steps: [knead] }));
		const opener = screen.getByRole('button', { name: m.step_photo_open({ number: 1 }) });
		opener.focus();
		await fireEvent.click(opener);
		await page.becomes(at('v_2', [], { steps: [weigh, knead] }));
		await fireEvent.click(screen.getByRole('button', { name: m.photo_close() }));
		await vi.waitFor(() =>
			expect(screen.getByRole('button', { name: m.step_photo_open({ number: 2 }) })).toHaveFocus(),
		);
	});

	it('have one photograph open at a time, and keep it through a space at a line’s end', async () => {
		const [weigh, knead] = [step('Weigh.', 'p_weigh'), step('Knead.', 'p_knead')];
		const page = await reading(at('v_1', [], { steps: [weigh, knead] }));
		await fireEvent.click(screen.getByRole('button', { name: m.step_photo_open({ number: 2 }) }));
		await page.becomes(at('v_2', [], { steps: [weigh] }));
		await fireEvent.click(screen.getByRole('button', { name: m.step_photo_open({ number: 1 }) }));
		await page.becomes(at('v_3', [], { steps: [step('Weigh. ', 'p_weigh'), knead] }));
		expect(screen.getAllByRole('dialog')).toHaveLength(1);
		expect(shown()).toBe('/api/photographs/p_weigh/page');
	});
});

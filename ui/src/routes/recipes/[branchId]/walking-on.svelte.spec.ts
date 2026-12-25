/**
 * The screen-seam test for going straight from one recipe to another on a slow
 * connection (#935): the page is reused, so the first recipe stays on it until
 * the second has answered. Nothing pressed in the meantime may be done to the
 * second, which nobody has seen yet, and an act already on its way stays with
 * the recipe it was pressed on. Nor may anything done on the first, or its
 * name, be left on the second, one that cannot be read included (#937). And an
 * answer that comes once what asked for it is gone closes nothing opened since
 * and takes the cook nowhere, on the same recipe too (#946). Nor can a word be
 * written on the edit screen that its own save, on its way, would lose (#959).
 * And a line being corrected stays that line when the recipe is read again (#960).
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import userEvent from '@testing-library/user-event';
import { refreshed } from '#lib/offline/device.svelte.js';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import type { Uploader } from '#lib/api/upload.js';
import type { GetRecipeOutput, GetThreadOutput } from '#lib/api/catalogue.js';
import { m } from '#lib/paraglide/messages.js';
import { noteAdded, takeTakenOut } from '#lib/adding/added.js';
import RecipeTestHarness from './RecipeTestHarness.svelte';
import { heldBack } from '../../../testing/held-back';
import { isInert } from '../../../testing/inert';
import { went } from '../../../testing/navigation';
import { changedSince } from '../../../testing/changed-since';
import {
	PROMOTED,
	diaryEntry,
	recipeAnswer,
	searchEntry,
	threadBranch,
	threadVersion,
} from '../../../testing/recipes';

/** The recipe the cook is on, and the one they go to: two versions of one dish. */
const FIRST = 'b_1';
const SECOND = 'b_2';

const YIELD = { amount: '4', noun: 'servings' };
const FIRST_RECIPE = recipeAnswer({ yield: YIELD });
const SECOND_RECIPE = recipeAnswer({ branch_id: SECOND, title: 'Tteokbokki', yield: YIELD });

/** What the page asks without changing anything. */
const ASKS =
	/^(get_|can_|list_|changed_since$|divergence$|note_recipe_opened$|shopping_basis$|runner_status$)/;

const CANNOT_READ_AGAIN = {
	can_read_again: false,
	from: null,
	link: null,
	original: null,
	reason: 'no_runner' as const,
};

/** The dish both recipes are of. */
const thread = (over: Partial<GetThreadOutput> = {}): GetThreadOutput => ({
	lineage_id: 'l_1',
	read_mark: 'm_1',
	title: 'Miso Soup',
	branches: [threadBranch(FIRST), threadBranch(SECOND)],
	versions: [],
	attempts: [],
	...over,
});

/** The page on the first recipe, with the second one's answer held back. */
async function onTheFirst(over: Answers = {}, upload?: Uploader, first = FIRST_RECIPE) {
	const second = heldBack<Answered<'get_recipe'>>();
	let firstIsGone = false;
	const kamosu = standIn({
		get_recipe: ({ branch_id }) => {
			if (branch_id !== FIRST) return second.answer;
			return firstIsGone ? { refuse: 'not_found' } : first;
		},
		get_thread: thread(),
		divergence: { refuse: 'not_found' },
		list_attempts: { attempts: [] },
		get_recipe_job: { job: null },
		can_read_recipe_again: CANNOT_READ_AGAIN,
		changed_since: changedSince(),
		note_recipe_opened: { lineage_id: 'l_1', opened_at: '2026-12-24T00:00:00Z' },
		shopping_basis: {
			branch_id: FIRST,
			read_mark: 'm_1',
			title: 'Miso Soup',
			written_yield: null,
			yield_nouns: null,
			lines: [],
		},
		get_shopping_list: { chosen: [], rows: [] },
		...over,
	});
	const { rerender, unmount } = render(RecipeTestHarness, {
		props: { client: kamosu.client, branchId: FIRST, upload },
	});
	await screen.findByRole('heading', { name: 'Miso Soup' });
	/** Everything sent that changes something, in order. */
	const sent = () => kamosu.calls.filter((call) => !ASKS.test(call.operation));
	return {
		kamosu,
		sent,
		/** Go to the second recipe, which has not answered: the first is still on screen. */
		async walkOn() {
			await rerender({ client: kamosu.client, branchId: SECOND, upload });
			await tick();
			expect(screen.getByRole('heading', { name: 'Miso Soup' })).toBeInTheDocument();
		},
		/** The second recipe answers, and is on screen. */
		async land(read: GetRecipeOutput = SECOND_RECIPE) {
			second.release(read);
			await screen.findByRole('heading', { name: 'Tteokbokki' });
			await tick();
		},
		/** The second recipe cannot be read, and the page says so in its place. */
		async refuse() {
			second.release({ refuse: 'internal' });
			expect(await screen.findByText(m.recipe_failed())).toBeInTheDocument();
		},
		/** The first recipe is deleted elsewhere, and the phone, which kept it, hears so. */
		async loseTheFirst() {
			firstIsGone = true;
			refreshed.set('get_recipe', (refreshed.get('get_recipe') ?? 0) + 1);
			expect(await screen.findByText(m.recipe_failed())).toBeInTheDocument();
		},
		/**
		 * The cook opens the cooking, Share or History screen of the first
		 * recipe. The address names it still, so only the page being gone says so.
		 */
		leave: unmount,
		/** Back to the first recipe. */
		async walkBack() {
			await rerender({ client: kamosu.client, branchId: FIRST, upload });
			await screen.findByRole('heading', { name: 'Miso Soup' });
		},
	};
}

/** Press a button if the page has it, as a cook would, and say whether it could be pressed. */
async function press(name: string | RegExp): Promise<boolean> {
	const button = screen.queryByRole<HTMLButtonElement>('button', { name });
	if (!button || button.disabled) return false;
	await fireEvent.click(button);
	await tick();
	return true;
}

/** Long enough for anything already on its way to be sent. */
const settle = async () => {
	await new Promise((resolve) => setTimeout(resolve, 20));
	await tick();
};

/** Choose an act from More. */
const inMore = async (name: string) => {
	await fireEvent.click(await screen.findByRole('button', { name: 'More' }));
	const more = await screen.findByRole('dialog', { name: 'More for this recipe' });
	await fireEvent.click(within(more).getByRole('button', { name }));
};

/** A cooking of the first recipe that changed a Step, not yet kept or left. */
// The page remembers a cooking kept on a Copy as long as it is loaded, so each
// test that keeps one there names its own.
const cookedDifferently = (id = 'at_1'): GetThreadOutput['attempts'][number] => ({
	id,
	lineage_id: 'l_1',
	person_id: 'p_1',
	version_id: 'v_1',
	eaten_version_id: 'v_1',
	person_name: 'Stéphane',
	mine: true,
	current_step_index: 0,
	ticked_ingredients: [],
	ticked_rests: [],
	cooking_yield: null,
	note: null,
	rating: null,
	finished_at: '2026-12-23T19:30:00.000Z',
	resumable: false,
	created_at: '2026-12-23T18:00:00.000Z',
	last_action_at: '2026-12-23T19:30:00.000Z',
	photographs: [],
	as_cooked: {
		version_id: 'v_cooked',
		content: FIRST_RECIPE.versions[0]!.content,
		against: { ingredients: [], steps: [] },
		promotion_declined: false,
		readings: [],
		measured: { ingredients: [], scaled_to: null },
	},
});

/** A Tag as the Core answers one. */
const tag = (id: string, name: string) => ({
	id,
	cookbook_id: 'c_1',
	name,
	language: 'en' as const,
	language_fallback: false,
	names: [{ language: 'en' as const, name }],
	recipes: 1,
	own_recipes: 1,
});

/** A Related Recipe as the Core answers one. */
const related = (lineage_id: string, title: string) => ({
	lineage_id,
	branch_id: `b_of_${lineage_id}`,
	title,
	main_photo: null,
	language: 'en',
	language_fallback: false,
});

/** The acts in More that open a sheet over the page, and the name of each sheet that has one. */
const SHEETS: [act: string, title: string | undefined][] = [
	['Name this version', 'Name this version'],
	['Translate this recipe', undefined],
];

/** The page on the first recipe, with one of its sheets open. */
async function withItsSheetOpen(act: string, title: string | undefined) {
	const versions = [threadVersion(FIRST, 'v_root'), threadVersion(SECOND, 'v_root')];
	const page = await onTheFirst({ get_thread: thread({ versions }) });
	await screen.findByText('This recipe, 2 versions');
	await inMore(act);
	await screen.findByRole('dialog', title ? { name: title } : {});
	return page;
}

/** Keep a cooking's changes: the offer, then the save it opens. */
async function keepTheChanges() {
	await fireEvent.click(await screen.findByRole('button', { name: m.recipe_keep_as_version() }));
	await fireEvent.click(await screen.findByRole('button', { name: m.recipe_save_as_version() }));
}

/** Save what the edit screen holds: its bar, then the sheet it opens. */
async function saveTheEdit(does: string | RegExp = /Save onto mine/) {
	const saveOnto = async () =>
		fireEvent.click((await screen.findAllByRole('button', { name: does })).at(-1)!);
	await saveOnto();
	await saveOnto();
}

/** An agent's Job being worked on, as the page reads it. */
const AT_WORK: Answers = {
	get_job: {
		id: 'j_agent',
		operation: 'read_by_agent',
		status: 'running',
		progress: { done: null, total: null, message: null },
		result: null,
		error: null,
		errorCode: null,
		created_at: '2026-12-24T11:10:00.000Z',
		updated_at: '2026-12-24T11:14:00.000Z',
	},
	runner_status: { has_runner: true, last_asked_at: '2026-12-24T11:14:00.000Z' },
};

const NO_LINK = {
	shared: false,
	share_id: null,
	url: null,
	shared_by: null,
	created_at: null,
	public_address: 'https://kamosu.example',
};

describe('while the next recipe has not answered (#935)', () => {
	it('opens nothing from More, so nothing there is done to it', async () => {
		const page = await onTheFirst({ get_share_link: NO_LINK, delete_recipe: { deleted: true } });
		await page.walkOn();

		expect(await press('More')).toBe(false);
		expect(screen.queryByRole('dialog')).toBeNull();

		await page.land();
		await inMore('Delete this recipe');
		// Asked once the next one is there, it names that one and deletes it.
		const asked = await screen.findByRole('dialog', { name: 'Delete Tteokbokki?' });
		await fireEvent.click(within(asked).getByRole('button', { name: 'Delete' }));
		expect(page.sent()).toEqual([{ operation: 'delete_recipe', input: { branch_id: SECOND } }]);
	});

	it('takes away the question whether to delete the last one', async () => {
		const page = await onTheFirst({ get_share_link: NO_LINK, delete_recipe: { deleted: true } });
		await inMore('Delete this recipe');
		await screen.findByRole('dialog', { name: 'Delete Miso Soup?' });

		await page.walkOn();
		expect(await press('Delete')).toBe(false);
		await page.land();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(page.sent()).toEqual([]);
	});

	it.each(SHEETS)('closes what “%s” opened, which would then act on it', async (act, title) => {
		const page = await withItsSheetOpen(act, title);

		await page.walkOn();
		expect(screen.queryByRole('dialog')).toBeNull();
		await page.land();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('leads Start cooking, Share and older versions to the recipe on screen', async () => {
		const ratedEarlier = {
			...FIRST_RECIPE,
			cooked: {
				count: 1,
				last_cooked_at: '2026-08-20T19:30:00.000Z',
				ratings: [
					{
						person_id: 'p_1',
						name: 'Stéphane',
						rating: 'again' as const,
						at: '2026-08-20T19:30:00.000Z',
						given_on: 'older' as const,
						version_id: 'v_0',
					},
				],
			},
		};
		const page = await onTheFirst({}, undefined, ratedEarlier);
		const leadsTo = (name: string | RegExp) =>
			screen.getByRole('link', { name }).getAttribute('href');

		await page.walkOn();
		expect(leadsTo('Start cooking')).toBe('/cook/b_1');
		expect(leadsTo('Share')).toBe('/recipes/b_1/share');
		expect(leadsTo(m.recipe_cooked_older_version())).toBe('/recipes/b_1/versions/v_0');

		await page.land();
		expect(leadsTo('Start cooking')).toBe('/cook/b_2');
		expect(leadsTo('Share')).toBe('/recipes/b_2/share');
	});

	it('chooses no amount for it', async () => {
		const page = await onTheFirst();
		await page.walkOn();
		expect(await press('Change amounts')).toBe(false);
		await page.land();
		expect(await press('Change amounts')).toBe(true);
	});

	it('keeps no cooking’s changes in it', async () => {
		const page = await onTheFirst({
			get_thread: thread({ attempts: [cookedDifferently()] }),
			promote_as_cooked: PROMOTED,
		});
		await screen.findByText(m.recipe_cooked_differently());
		await fireEvent.click(screen.getByRole('button', { name: m.recipe_keep_as_version() }));
		await screen.findByRole('button', { name: m.recipe_save_as_version() });

		await page.walkOn();
		expect(await press(m.recipe_save_as_version())).toBe(false);
		await settle();
		expect(page.sent()).toEqual([]);
	});

	it('puts no photo of a cooking on it', async () => {
		const page = await onTheFirst({
			list_attempts: { attempts: [diaryEntry({ photographs: ['p_first'] })] },
			promote_attempt_photograph: PROMOTED,
		});
		await fireEvent.click(await screen.findByRole('button', { name: m.recipe_use_photo() }));
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(await sheet.findByRole('button', { name: /The recipe's photo/ }));
		expect(sheet.getByRole('button', { name: 'Use this photo' })).toBeEnabled();

		await page.walkOn();
		expect(await press('Use this photo')).toBe(false);
		expect(await press(m.recipe_use_photo())).toBe(false);
		await settle();
		expect(page.sent()).toEqual([]);
	});

	it('asks for no reading again of it', async () => {
		const page = await onTheFirst({
			can_read_recipe_again: {
				can_read_again: true,
				from: 'link',
				link: 'https://example.com/soup',
				original: null,
				reason: null,
			},
			read_recipe_again: { job_id: 'j_again', branch_id: SECOND },
		});
		await screen.findByRole('region', { name: m.read_again_heading() });

		await page.walkOn();
		expect(await press(m.read_again_do())).toBe(false);
		await settle();
		expect(await press(m.read_again_do())).toBe(false);
		await page.land();
		expect(await screen.findByRole('button', { name: m.read_again_do() })).toBeEnabled();
		expect(page.sent()).toEqual([]);
	});

	it('stops no agent at work on it', async () => {
		const page = await onTheFirst({
			get_recipe_job: ({ branch_id }) => ({
				job: branch_id === SECOND ? { id: 'j_agent', status: 'running', yours: true } : null,
			}),
			...AT_WORK,
		});
		await page.walkOn();
		await settle();
		expect(screen.queryByRole('button', { name: m.agent_stop() })).toBeNull();
		await page.land();
		expect(await screen.findByRole('button', { name: m.agent_stop() })).toBeInTheDocument();
	});

	it('offers no Undo of one just added, until it is there to see', async () => {
		noteAdded(SECOND);
		const page = await onTheFirst({ delete_recipe: { deleted: true } });
		await page.walkOn();
		expect(await press('Undo')).toBe(false);
		await page.land();
		const said = await screen.findByRole('status', { name: 'Added to your recipes' });
		expect(said).toHaveTextContent(/under T\./);
		expect(within(said).getByRole('button', { name: 'Undo' })).toBeEnabled();
	});

	it('changes the Tags of the recipe on screen, and leaves the next one’s sheet closed', async () => {
		const spicy = tag('t_spicy', 'spicy');
		const page = await onTheFirst({
			list_tags: { tags: [spicy] },
			get_reading_preferences: { reading_language: 'en', reading_measures: 'metric' },
			set_recipe_tag: { tags: [spicy] },
		} as Answers);
		await fireEvent.click(await screen.findByRole('button', { name: 'Add a tag' }));
		const sheet = within(await screen.findByRole('dialog'));

		await page.walkOn();
		await fireEvent.click(await sheet.findByRole('switch', { name: /spicy/ }));
		await vi.waitFor(() =>
			expect(page.sent()).toEqual([
				{
					operation: 'set_recipe_tag',
					input: { branch_id: FIRST, tag_id: 't_spicy', carried: true },
				},
			]),
		);

		await page.land();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByRole('link', { name: /spicy/ })).toBeNull();
	});
});

describe('what was opened or read for the last recipe (#935)', () => {
	it('closes its Related Recipes sheet', async () => {
		const page = await onTheFirst({ search_recipes: { query: '', closest: false, recipes: [] } });
		await fireEvent.click(await screen.findByRole('button', { name: m.related_add() }));
		await screen.findByRole('dialog');
		await page.walkOn();
		await page.land();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('offers no photo of another dish while the diary is read', async () => {
		const diary = heldBack<Answered<'list_attempts'>>();
		let reads = 0;
		const page = await onTheFirst({
			list_attempts: () =>
				reads++ === 0 ? { attempts: [diaryEntry({ photographs: ['p_first'] })] } : diary.answer,
		});
		await screen.findByRole('button', { name: m.recipe_use_photo() });
		await page.walkOn();
		await page.land({ ...SECOND_RECIPE, lineage_id: 'l_2' });
		expect(screen.queryByRole('button', { name: m.recipe_use_photo() })).toBeNull();
	});
});

describe('what was done on the last recipe (#937)', () => {
	it('shows the next recipe’s own Tags after one is added', async () => {
		const spicy = tag('t_spicy', 'spicy');
		const page = await onTheFirst({
			list_tags: { tags: [spicy] },
			get_reading_preferences: { reading_language: 'en', reading_measures: 'metric' },
			set_recipe_tag: { tags: [spicy] },
		} as Answers);
		await fireEvent.click(await screen.findByRole('button', { name: 'Add a tag' }));
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(await sheet.findByRole('switch', { name: /spicy/ }));
		expect(await screen.findByRole('link', { name: /spicy/ })).toBeInTheDocument();

		await page.walkOn();
		await page.land({ ...SECOND_RECIPE, tags: [tag('t_quick', 'quick')] });
		expect(screen.getByRole('link', { name: /quick/ })).toBeInTheDocument();
		expect(screen.queryByRole('link', { name: /spicy/ })).toBeNull();
	});

	it('shows the next recipe’s own Related Recipes after one is added', async () => {
		const naan = related('l_naan', 'Naan');
		const page = await onTheFirst({
			search_recipes: { query: null, closest: false, recipes: [searchEntry('naan', 'Naan')] },
			set_related_recipe: { related_recipes: [naan] },
		});
		await fireEvent.click(await screen.findByRole('button', { name: m.related_add() }));
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(await sheet.findByRole('switch', { name: /Naan/ }));
		expect(await screen.findByRole('link', { name: /Naan/ })).toBeInTheDocument();

		await page.walkOn();
		await page.land({ ...SECOND_RECIPE, related_recipes: [related('l_kimchi', 'Kimchi')] });
		expect(screen.getByRole('link', { name: /Kimchi/ })).toBeInTheDocument();
		expect(screen.queryByRole('link', { name: /Naan/ })).toBeNull();
	});

	it('says nothing of a cooking kept in the last one, and makes its own offer', async () => {
		const cooked = cookedDifferently();
		const own = {
			...cooked,
			id: 'at_2',
			version_id: 'v_2',
			eaten_version_id: 'v_2',
			as_cooked: { ...cooked.as_cooked!, version_id: 'v_cooked_2' },
		};
		const page = await onTheFirst({
			get_thread: thread({ attempts: [cooked, own] }),
			promote_as_cooked: PROMOTED,
		});
		await keepTheChanges();
		expect(await screen.findByText(m.recipe_promoted())).toBeInTheDocument();
		expect(screen.queryByText(m.recipe_cooked_differently())).toBeNull();

		await page.walkOn();
		const [head] = SECOND_RECIPE.versions;
		await page.land({
			...SECOND_RECIPE,
			head_version_id: 'v_2',
			versions: [{ ...head!, version_id: 'v_2' }],
		});
		expect(await screen.findByText(m.recipe_cooked_differently())).toBeInTheDocument();
		expect(screen.queryByText(m.recipe_promoted())).toBeNull();
		// Its own cooking is what it offers to keep, in itself.
		await keepTheChanges();
		await vi.waitFor(() =>
			expect(page.sent().at(-1)).toEqual({
				operation: 'promote_as_cooked',
				input: { attempt_id: 'at_2', branch_id: SECOND },
			}),
		);
	});

	it('names the tab after the recipe on screen, and after none that cannot be read', async () => {
		const page = await onTheFirst();
		expect(document.title).toBe('Miso Soup · Kamosu');

		await page.walkOn();
		expect(document.title).toBe('Miso Soup · Kamosu');
		await page.refuse();
		expect(document.title).toBe('Kamosu');

		await page.walkBack();
		expect(document.title).toBe('Miso Soup · Kamosu');
	});

	it('leaves a recipe its own name on the tab when it can no longer be read', async () => {
		const page = await onTheFirst();
		await page.loseTheFirst();
		expect(document.title).toBe('Miso Soup · Kamosu');
	});

	it.each(SHEETS)(
		'closes what “%s” opened when its own recipe can no longer be read',
		async (act, title) => {
			const page = await withItsSheetOpen(act, title);
			await page.loseTheFirst();
			expect(screen.queryByRole('dialog')).toBeNull();
		},
	);

	it.each(SHEETS)(
		'closes what “%s” opened when the next recipe cannot be read',
		async (act, title) => {
			const page = await withItsSheetOpen(act, title);

			await page.walkOn();
			await page.refuse();
			expect(screen.queryByRole('dialog')).toBeNull();
			// Nor does it open again by itself on the way back.
			await page.walkBack();
			expect(screen.queryByRole('dialog')).toBeNull();
		},
	);
});

describe('an act on its way when the cook goes to the next recipe (#935)', () => {
	it('puts the recipe it was pressed on, on the Shopping List', async () => {
		const reread = heldBack<Answered<'get_shopping_list'>>();
		let reads = 0;
		const page = await onTheFirst({
			get_shopping_list: () => (reads++ === 1 ? reread.answer : { chosen: [], rows: [] }),
			add_to_shopping_list: { chosen: [], rows: [] },
		});
		const add = await screen.findByRole('button', { name: 'Shopping list' });
		await vi.waitFor(() => expect(add).toBeEnabled());
		await fireEvent.click(add);

		await page.walkOn();
		await page.land();
		reread.release({ chosen: [], rows: [] });
		await vi.waitFor(() =>
			expect(page.sent()).toEqual([
				{ operation: 'add_to_shopping_list', input: { branch_id: FIRST, listed_before: false } },
			]),
		);
		await settle();
		// The next recipe is not on the list, and does not say it is.
		expect(screen.getByRole('button', { name: 'Shopping list' })).toBeEnabled();
	});

	it('saves the edit screen’s words onto the recipe they were written on', async () => {
		const moved = heldBack<Answered<'changed_since'>>();
		const page = await onTheFirst({
			changed_since: () => moved.answer,
			save_recipe_version: { ...PROMOTED, language_offer: 'es', foods_created: [] },
		});
		await inMore('Edit this recipe');
		await saveTheEdit();
		await vi.waitFor(() =>
			expect(page.kamosu.calls.map((call) => call.operation)).toContain('changed_since'),
		);

		await page.walkOn();
		await page.land();
		moved.release(changedSince());
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		expect(page.sent()[0]).toMatchObject({
			operation: 'save_recipe_version',
			input: { branch_id: FIRST, title: 'Miso Soup' },
		});
		// The next recipe was not saved, and its Language is not in question.
		await settle();
		expect(screen.queryByText('Saved.')).toBeNull();
		expect(
			screen.queryByRole('button', {
				name: m.recipe_language_offer_accept({ language: 'Spanish' }),
			}),
		).toBeNull();
	});

	it('leaves the next recipe’s edit screen open when a save of the last one lands', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));

		await page.walkOn();
		await page.land();
		await inMore('Edit this recipe');
		const title = await screen.findByDisplayValue('Tteokbokki');
		saved.release({ ...PROMOTED, foods_created: [] });
		await settle();
		expect(title).toBeInTheDocument();
	});

	it('starts a variation of the recipe it was written from', async () => {
		const moved = heldBack<Answered<'changed_since'>>();
		const page = await onTheFirst({
			changed_since: () => moved.answer,
			start_variation: { refuse: 'internal' },
		});
		await inMore('Edit this recipe');
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save onto mine/ })).at(-1)!,
		);
		await fireEvent.click(await screen.findByRole('radio', { name: /As a variation beside it/ }));
		await fireEvent.input(await screen.findByLabelText('Call the variation'), {
			target: { value: 'Red miso' },
		});
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: 'Start the variation' })).at(-1)!,
		);

		await page.walkOn();
		await page.land();
		moved.release(changedSince());
		await vi.waitFor(() =>
			expect(page.sent()).toEqual([
				{ operation: 'start_variation', input: { branch_id: FIRST, name: 'Red miso' } },
			]),
		);
	});

	it('takes the cook nowhere when the last recipe is deleted', async () => {
		const gone = heldBack<Answered<'delete_recipe'>>();
		const page = await onTheFirst({ get_share_link: NO_LINK, delete_recipe: () => gone.answer });
		await inMore('Delete this recipe');
		await screen.findByRole('dialog', { name: 'Delete Miso Soup?' });
		await press('Delete');

		await page.walkOn();
		await page.land();
		went.mockClear();
		gone.release({ deleted: true });
		await settle();
		expect(page.sent()).toEqual([{ operation: 'delete_recipe', input: { branch_id: FIRST } }]);
		expect(went).not.toHaveBeenCalled();
	});

	it('takes the cook nowhere when one just added is taken out again', async () => {
		noteAdded(FIRST);
		const gone = heldBack<Answered<'delete_recipe'>>();
		const page = await onTheFirst({ delete_recipe: () => gone.answer });
		const said = await screen.findByRole('status', { name: 'Added to your recipes' });
		await fireEvent.click(within(said).getByRole('button', { name: 'Undo' }));

		await page.walkOn();
		await page.land();
		went.mockClear();
		gone.release({ deleted: true });
		await settle();
		expect(page.sent()).toEqual([{ operation: 'delete_recipe', input: { branch_id: FIRST } }]);
		expect(went).not.toHaveBeenCalled();
		// Nor does the library say so whenever it is next opened.
		expect(takeTakenOut()).toBe(false);
	});

	it('takes the cook nowhere when a cooking of the last recipe is kept as their Copy', async () => {
		const kept = heldBack<Answered<'promote_as_cooked'>>();
		const page = await onTheFirst({
			get_thread: thread({ attempts: [cookedDifferently('at_last')] }),
			promote_as_cooked: () => kept.answer,
		});
		await keepTheChanges();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));

		await page.walkOn();
		await page.land();
		went.mockClear();
		kept.release({ ...PROMOTED, branch_id: 'b_3', copied: true });
		await settle();
		expect(went).not.toHaveBeenCalled();
	});

	it('takes the cook nowhere when the last recipe’s Language is said', async () => {
		const said = heldBack<Answered<'set_recipe_language'>>();
		const page = await onTheFirst({ set_recipe_language: () => said.answer });
		await inMore('Translate this recipe');
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(await sheet.findByRole('button', { name: /^French/ }));
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));

		await page.walkOn();
		await page.land();
		went.mockClear();
		said.release({ branch_id: FIRST, language: 'fr', sequence: 4 });
		await settle();
		expect(went).not.toHaveBeenCalled();
	});

	it('says nothing on the next recipe of a photo put on the last', async () => {
		const put = heldBack<Answered<'promote_attempt_photograph'>>();
		const page = await onTheFirst({
			list_attempts: { attempts: [diaryEntry({ photographs: ['p_first'] })] },
			promote_attempt_photograph: () => put.answer,
		});
		await fireEvent.click(await screen.findByRole('button', { name: m.recipe_use_photo() }));
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(await sheet.findByRole('button', { name: /The recipe's photo/ }));
		await fireEvent.click(sheet.getByRole('button', { name: 'Use this photo' }));
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));

		await page.walkOn();
		await page.land();
		put.release(PROMOTED);
		await settle();
		expect(screen.queryByText('Saved.')).toBeNull();
	});

	it('keeps the next recipe on the Shopping List when Undo takes the last one off', async () => {
		const off = heldBack<Answered<'remove_from_shopping_list'>>();
		const entry = {
			branch_id: SECOND,
			gone: false,
			shopping_yield: null,
			title: 'Tteokbokki',
			written_yield: YIELD,
			yield_nouns: null,
		};
		const page = await onTheFirst({
			get_shopping_list: { chosen: [entry], rows: [] },
			add_to_shopping_list: { chosen: [entry], rows: [] },
			remove_from_shopping_list: () => off.answer,
		});
		const add = await screen.findByRole('button', { name: 'Shopping list' });
		await vi.waitFor(() => expect(add).toBeEnabled());
		await fireEvent.click(add);
		await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

		await page.walkOn();
		await page.land();
		await screen.findByRole('link', { name: m.recipe_act_on_list() });
		off.release({ chosen: [entry], rows: [] });
		await settle();
		expect(screen.getByRole('link', { name: m.recipe_act_on_list() })).toBeInTheDocument();
	});

	it('knows a recipe is on the list when the add answered behind its edit screen', async () => {
		const added = heldBack<Answered<'add_to_shopping_list'>>();
		await onTheFirst({ add_to_shopping_list: () => added.answer });
		const add = await screen.findByRole('button', { name: 'Shopping list' });
		await vi.waitFor(() => expect(add).toBeEnabled());
		await fireEvent.click(add);
		await inMore('Edit this recipe');
		await screen.findByDisplayValue('Miso Soup');
		added.release({ chosen: [], rows: [] });
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(await screen.findByRole('link', { name: m.recipe_act_on_list() })).toBeInTheDocument();
	});

	it('puts a tag still being made on the recipe it was made for', async () => {
		const weeknight = tag('t_new', 'weeknight');
		const made = heldBack<Answered<'create_tag'>>();
		const page = await onTheFirst({
			list_tags: { tags: [] },
			get_reading_preferences: { reading_language: 'en', reading_measures: 'metric' },
			create_tag: () => made.answer,
			set_recipe_tag: { tags: [weeknight] },
		} as Answers);
		await fireEvent.click(await screen.findByRole('button', { name: 'Add a tag' }));
		await fireEvent.input(await screen.findByPlaceholderText('Search tags, or type a new one'), {
			target: { value: 'weeknight' },
		});
		await fireEvent.click(await screen.findByRole('button', { name: /Create the tag/ }));

		await page.walkOn();
		await page.land();
		made.release(weeknight);
		await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
		expect(page.sent()[1]).toEqual({
			operation: 'set_recipe_tag',
			input: { branch_id: FIRST, tag_id: 't_new', carried: true },
		});
	});

	it('hands a photo still uploading to the recipe it was chosen for', async () => {
		const uploaded = heldBack<string>();
		const page = await onTheFirst(
			{
				can_read_recipe_again: ({ branch_id }) =>
					branch_id === FIRST
						? {
								can_read_again: false,
								from: 'original',
								link: null,
								original: 'picture',
								reason: 'needs_the_file',
							}
						: CANNOT_READ_AGAIN,
				read_recipe_again: { job_id: 'j_again', branch_id: FIRST },
				...AT_WORK,
			},
			() => uploaded.answer,
		);
		const panel = within(await screen.findByRole('region', { name: m.read_again_heading() }));
		await fireEvent.click(panel.getByRole('button', { name: m.read_again_do() }));
		await userEvent.upload(
			screen.getByLabelText(m.read_again_choose_picture()),
			new File(['jpeg'], 'IMG_2210.jpg', { type: 'image/jpeg' }),
		);
		await fireEvent.click(await panel.findByRole('button', { name: m.read_again_send() }));

		await page.walkOn();
		await page.land();
		uploaded.release('up_1');
		await vi.waitFor(() =>
			expect(page.sent()).toEqual([
				{ operation: 'read_recipe_again', input: { branch_id: FIRST, upload_id: 'up_1' } },
			]),
		);
		// The agent reads the first recipe, and the next one does not say it does.
		await settle();
		expect(screen.queryByRole('region', { name: m.agent_steps() })).toBeNull();
	});
});

/** Type in the edit screen's title, as the cook goes on writing. */
async function retitle(title: string) {
	const box = await screen.findByDisplayValue('Miso Soup');
	await fireEvent.input(box, { target: { value: title } });
	return box;
}

/** Save the edit, then leave its screen by Cancel, which does not wait for the save. */
async function saveThenCancel() {
	await inMore('Edit this recipe');
	await saveTheEdit();
	await press(m.write_back());
	await press('Cancel');
	expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
}

/** A Copy or a Translation of the first recipe, as a save answers it. */
const COPY = { ...PROMOTED, branch_id: 'b_3', copied: true, foods_created: [] };

/** How often the page has asked for the first recipe. */
const readsOf = (page: Awaited<ReturnType<typeof onTheFirst>>) =>
	page.kamosu.calls.filter((call) => call.operation === 'get_recipe').length;

describe('an answer that comes once what asked for it is gone (#946)', () => {
	it.each([
		['Cancel', async () => {}],
		[
			'another recipe',
			async (page: Awaited<ReturnType<typeof onTheFirst>>) => {
				await page.walkOn();
				await page.land();
				await page.walkBack();
			},
		],
	])('leaves the edit screen opened again by way of %s, and its words', async (_, away) => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await saveThenCancel();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await away(page);
		await inMore('Edit this recipe');
		const title = await retitle('Miso Soup with clams');

		const before = readsOf(page);
		saved.release({ ...PROMOTED, foods_created: [] });
		// The recipe is read again behind it.
		await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
		await settle();
		expect(title).toBeInTheDocument();
		expect(title).toHaveValue('Miso Soup with clams');
	});

	it('still says a save landed when its edit screen was closed first', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await saveThenCancel();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		saved.release({ ...PROMOTED, foods_created: [] });
		expect(await screen.findByText('Saved.')).toBeInTheDocument();
	});

	it.each([
		// The save is the cook's own, and what it changed is read afresh.
		['closes', 'on the recipe', { ...PROMOTED, foods_created: [] }, false],
		['keeps', 'on a Copy', COPY, true],
	])('%s a corrector opened since when the save lands %s', async (_, __, landed, stays) => {
		const [head] = FIRST_RECIPE.versions;
		const content = {
			...head!.content,
			ingredients: [{ kind: 'ingredient' as const, text: '200 g miso' }],
		};
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer }, undefined, {
			...FIRST_RECIPE,
			versions: [{ ...head!, content, readings: [null] }],
		});
		await saveThenCancel();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await fireEvent.click(await screen.findByRole('button', { name: '200 g miso' }));
		const amount = await screen.findByLabelText(m.reading_amount());
		await fireEvent.input(amount, { target: { value: '250' } });

		const before = readsOf(page);
		saved.release(landed);
		await screen.findByText(stays ? m.cooked_promoted_copy() : 'Saved.');
		await settle();
		if (!stays) {
			expect(screen.queryByLabelText(m.reading_amount())).toBeNull();
			return;
		}
		expect(screen.getByLabelText(m.reading_amount())).toHaveValue('250');
		// Read again, the recipe may be compared with the Copy, which draws its
		// lines afresh. So it is read once the corrector closes.
		expect(readsOf(page)).toBe(before);
		await press('Cancel');
		await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
	});

	it('reads the recipe again where the cook is back on it before the save lands', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		page.leave();
		const back = await onTheFirst();
		await settle();
		const before = readsOf(back);
		saved.release({ ...PROMOTED, foods_created: [] });
		await vi.waitFor(() => expect(readsOf(back)).toBeGreaterThan(before));
	});

	it('announces no save of the original when a translation lands', async () => {
		const translated = heldBack<Answered<'start_translation'>>();
		const page = await onTheFirst({ start_translation: () => translated.answer });
		await inMore('Translate this recipe');
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(await sheet.findByRole('button', { name: 'Into French' }));
		await saveTheEdit(m.write_translation_save());
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await press(m.write_back());
		await press('Cancel');

		const before = readsOf(page);
		translated.release({ ...FIRST_RECIPE, branch_id: 'b_fr', language: 'fr', foods_created: [] });
		await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
		await settle();
		expect(screen.queryByText('Saved.')).toBeNull();
		expect(went).not.toHaveBeenCalled();
	});

	it('leaves the sheet naming a version open when an earlier name lands', async () => {
		const named = heldBack<Answered<'rename_branch'>>();
		const versions = [threadVersion(FIRST, 'v_root'), threadVersion(SECOND, 'v_root')];
		const page = await onTheFirst({
			get_thread: thread({ versions }),
			rename_branch: () => named.answer,
		});
		await screen.findByText('This recipe, 2 versions');
		const typeAName = async (name: string) => {
			await inMore('Name this version');
			const box = await screen.findByLabelText(m.recipe_version_name_label());
			await fireEvent.input(box, { target: { value: name } });
			return box;
		};
		await typeAName('Red miso');
		await press(m.recipe_version_name_save());
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await press(m.recipe_version_name_cancel());
		const box = await typeAName('White miso');

		const before = readsOf(page);
		named.release({ branch_id: FIRST, name: 'Red miso' } as Answered<'rename_branch'>);
		await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
		await settle();
		expect(box).toBeInTheDocument();
		expect(box).toHaveValue('White miso');
	});

	it.each([
		['on it', FIRST],
		['on a Copy of it', 'b_3'],
	])('leaves the Language sheet open when an earlier Language lands %s', async (_, branch_id) => {
		const said = heldBack<Answered<'set_recipe_language'>>();
		const page = await onTheFirst({ set_recipe_language: () => said.answer });
		await inMore('Translate this recipe');
		const first = within(await screen.findByRole('dialog'));
		await fireEvent.click(await first.findByRole('button', { name: /^French/ }));
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		await inMore('Translate this recipe');
		const again = await screen.findByRole('dialog');

		const before = readsOf(page);
		said.release({ branch_id, language: 'fr', sequence: 2 });
		await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
		await settle();
		expect(again).toBeInTheDocument();
		expect(went).not.toHaveBeenCalled();
	});

	it('leaves the Plan sheet open when an earlier plan lands', async () => {
		const planned = heldBack<Answered<'plan_recipe'>>();
		const page = await onTheFirst({
			get_meal_plan: { planned_meals: [] },
			plan_recipe: () => planned.answer,
		});
		const plan = async () => {
			await fireEvent.click(await screen.findByRole('button', { name: 'Plan' }));
			return screen.findByRole('dialog');
		};
		const first = within(await plan());
		await fireEvent.click(first.getByRole('radio', { name: /^Tomorrow · / }));
		await fireEvent.click(first.getByRole('button', { name: /^Plan it/ }));
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await press(m.plan_cancel());
		const again = await plan();

		planned.release({ planned_meal: null } as Answered<'plan_recipe'>);
		await settle();
		expect(again).toBeInTheDocument();
	});

	describe('takes nobody off a screen opened since', () => {
		it('when a save lands on a Copy, after Cancel', async () => {
			const saved = heldBack<Answered<'save_recipe_version'>>();
			const page = await onTheFirst({ save_recipe_version: () => saved.answer });
			await saveThenCancel();
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			await inMore('Edit this recipe');
			const title = await retitle('Miso Soup with clams');
			saved.release(COPY);
			await settle();
			expect(title).toHaveValue('Miso Soup with clams');
			expect(title).toBeInTheDocument();
			expect(went).not.toHaveBeenCalled();
			// The original is not said to be saved, and says where the save went,
			// though the cook left it from the edit screen, which does not say so.
			page.leave();
			await onTheFirst();
			expect(await screen.findByText(m.cooked_promoted_copy())).toBeInTheDocument();
			expect(screen.queryByText('Saved.')).toBeNull();
		});

		it('when a save lands on a Copy, from another screen of the recipe', async () => {
			const saved = heldBack<Answered<'save_recipe_version'>>();
			const page = await onTheFirst({ save_recipe_version: () => saved.answer });
			await inMore('Edit this recipe');
			await saveTheEdit();
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			page.leave();
			saved.release(COPY);
			await settle();
			expect(went).not.toHaveBeenCalled();

			// Back on the recipe, they are told where it went, once.
			const back = await onTheFirst();
			expect(screen.getByText(m.cooked_promoted_copy())).toBeInTheDocument();
			back.leave();
			await onTheFirst();
			expect(screen.queryByText(m.cooked_promoted_copy())).toBeNull();
		});

		it('when a cooking is kept as their Copy, from another screen of the recipe', async () => {
			const kept = heldBack<Answered<'promote_as_cooked'>>();
			const get_thread = thread({ attempts: [cookedDifferently('at_away')] });
			const page = await onTheFirst({ get_thread, promote_as_cooked: () => kept.answer });
			await keepTheChanges();
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			page.leave();
			kept.release({ ...PROMOTED, branch_id: 'b_3', copied: true });
			await settle();
			expect(went).not.toHaveBeenCalled();

			// Back on the recipe, it is not offered again.
			await onTheFirst({ get_thread });
			await settle();
			expect(screen.getByText(m.cooked_promoted_copy())).toBeInTheDocument();
			expect(screen.queryByText(m.recipe_cooked_differently())).toBeNull();
		});

		it.each([
			// Its lines may have moved, as after a save.
			['on the recipe', PROMOTED, false],
			['as their Copy', { ...PROMOTED, branch_id: 'b_3', copied: true }, true],
		])('when a cooking is kept %s under an open corrector', async (_, landed, stays) => {
			const [head] = FIRST_RECIPE.versions;
			const ingredients = [{ kind: 'ingredient' as const, text: '200 g miso' }];
			const versions = [{ ...head!, content: { ...head!.content, ingredients }, readings: [null] }];
			const kept = heldBack<Answered<'promote_as_cooked'>>();
			const page = await onTheFirst(
				{
					get_thread: thread({ attempts: [cookedDifferently('at_corrector')] }),
					promote_as_cooked: () => kept.answer,
				},
				undefined,
				{ ...FIRST_RECIPE, versions },
			);
			await keepTheChanges();
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			await fireEvent.click(await screen.findByRole('button', { name: '200 g miso' }));
			await screen.findByLabelText(m.reading_amount());
			kept.release(landed);
			await settle();
			expect(went).not.toHaveBeenCalled();
			expect(screen.queryAllByLabelText(m.reading_amount())).toHaveLength(stays ? 1 : 0);
		});

		it('but leaves a deleted recipe that could not be read meanwhile', async () => {
			const gone = heldBack<Answered<'delete_recipe'>>();
			const page = await onTheFirst({ get_share_link: NO_LINK, delete_recipe: () => gone.answer });
			await inMore('Delete this recipe');
			await screen.findByRole('dialog', { name: 'Delete Miso Soup?' });
			await press('Delete');
			await page.loseTheFirst();
			gone.release({ deleted: true });
			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes', { replace: true }));
		});

		it('when a cooking is kept as their Copy', async () => {
			const kept = heldBack<Answered<'promote_as_cooked'>>();
			const page = await onTheFirst({
				get_thread: thread({ attempts: [cookedDifferently('at_edit')] }),
				promote_as_cooked: () => kept.answer,
			});
			await keepTheChanges();
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			await inMore('Edit this recipe');
			const title = await retitle('Miso Soup with clams');
			kept.release({ ...PROMOTED, branch_id: 'b_3', copied: true });
			await settle();
			expect(title).toBeInTheDocument();
			expect(went).not.toHaveBeenCalled();
			// Kept already, it is not offered again, which would start a second Copy.
			await press('Cancel');
			expect(await screen.findByText(m.cooked_promoted_copy())).toBeInTheDocument();
			expect(screen.queryByText(m.recipe_cooked_differently())).toBeNull();
		});

		it('when a cooking is kept as their Copy under a sheet opened since', async () => {
			const kept = heldBack<Answered<'promote_as_cooked'>>();
			const page = await onTheFirst({
				get_thread: thread({ attempts: [cookedDifferently('at_sheet')] }),
				promote_as_cooked: () => kept.answer,
			});
			await keepTheChanges();
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			await inMore('Translate this recipe');
			const sheet = await screen.findByRole('dialog');
			kept.release({ ...PROMOTED, branch_id: 'b_3', copied: true });
			await settle();
			expect(sheet).toBeInTheDocument();
			expect(went).not.toHaveBeenCalled();
			expect(screen.getByText(m.cooked_promoted_copy())).toBeInTheDocument();
			expect(screen.queryByText(m.recipe_cooked_differently())).toBeNull();
		});

		it('when the Language offered after a save is accepted on a Copy', async () => {
			const said = heldBack<Answered<'set_recipe_language'>>();
			const page = await onTheFirst({
				save_recipe_version: { ...PROMOTED, language_offer: 'fr', foods_created: [] },
				set_recipe_language: () => said.answer,
			});
			await inMore('Edit this recipe');
			await saveTheEdit();
			const accept = m.recipe_language_offer_accept({ language: 'French' });
			await fireEvent.click(await screen.findByRole('button', { name: accept }));
			await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
			await inMore('Edit this recipe');
			const title = await retitle('Miso Soup with clams');
			said.release({ branch_id: 'b_3', language: 'fr', sequence: 1 });
			await settle();
			expect(title).toBeInTheDocument();
			expect(went).not.toHaveBeenCalled();
		});

		it('when a cooking’s photo lands on a Copy', async () => {
			const put = heldBack<Answered<'promote_attempt_photograph'>>();
			const page = await onTheFirst({
				list_attempts: { attempts: [diaryEntry({ photographs: ['p_first'] })] },
				promote_attempt_photograph: () => put.answer,
			});
			await fireEvent.click(await screen.findByRole('button', { name: m.recipe_use_photo() }));
			const sheet = within(await screen.findByRole('dialog'));
			await fireEvent.click(await sheet.findByRole('button', { name: /The recipe's photo/ }));
			await fireEvent.click(sheet.getByRole('button', { name: 'Use this photo' }));
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			page.leave();
			put.release({ ...PROMOTED, branch_id: 'b_3', copied: true });
			await settle();
			expect(went).not.toHaveBeenCalled();
		});

		it('when the recipe is deleted', async () => {
			const gone = heldBack<Answered<'delete_recipe'>>();
			const page = await onTheFirst({ get_share_link: NO_LINK, delete_recipe: () => gone.answer });
			await inMore('Delete this recipe');
			await screen.findByRole('dialog', { name: 'Delete Miso Soup?' });
			await press('Delete');
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			page.leave();
			gone.release({ deleted: true });
			await settle();
			expect(went).not.toHaveBeenCalled();
		});

		it('when one just added is taken out again', async () => {
			noteAdded(FIRST);
			const gone = heldBack<Answered<'delete_recipe'>>();
			let deleted = false;
			const page = await onTheFirst({
				get_recipe: () => (deleted ? { refuse: 'not_found' } : FIRST_RECIPE),
				delete_recipe: () => gone.answer,
			});
			const said = await screen.findByRole('status', { name: 'Added to your recipes' });
			await fireEvent.click(within(said).getByRole('button', { name: 'Undo' }));
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			await inMore('Edit this recipe');
			const title = await retitle('Miso Soup with clams');
			deleted = true;
			gone.release({ deleted: true });
			await settle();
			expect(title).toBeInTheDocument();
			expect(went).not.toHaveBeenCalled();
			expect(takeTakenOut()).toBe(false);
			// Behind it, the recipe no longer reads as if it were there.
			await press('Cancel');
			expect(await screen.findByText(m.recipe_failed())).toBeInTheDocument();
		});
	});
});

/**
 * Write in a field as a cook would, and say whether it could be written in.
 * jsdom lets a test write in a field a browser would not.
 */
async function write(field: HTMLElement, value: string): Promise<boolean> {
	const box = field as HTMLInputElement | HTMLTextAreaElement;
	if (isInert(box) || box.matches(':disabled') || box.readOnly) return false;
	await fireEvent.input(box, { target: { value } });
	return true;
}

describe('the edit screen while its own save is on its way (#959)', () => {
	/** The first recipe with a line and a Step in it. */
	const [head] = FIRST_RECIPE.versions;
	const WRITTEN: GetRecipeOutput = {
		...FIRST_RECIPE,
		versions: [
			{
				...head!,
				content: {
					...head!.content,
					ingredients: [{ kind: 'ingredient', text: '200 g miso' }],
					steps: [{ kind: 'step', text: 'Stir in the miso.', photo: null }],
				},
				readings: [null],
			},
		],
	};
	const LANDED = { ...PROMOTED, foods_created: [] };

	type Saves = 'save_recipe_version' | 'start_translation';
	const FRENCH = { ...FIRST_RECIPE, branch_id: 'b_fr', language: 'fr', foods_created: [] };
	const landings: [string, Saves, Answered<Saves>][] = [
		['a save', 'save_recipe_version', LANDED],
		['a save that makes a Copy', 'save_recipe_version', COPY],
		['a translation', 'start_translation', FRENCH],
	];
	it.each(landings)(
		'takes no word %s would lose, and closes when it lands',
		async (_, by, landed) => {
			const saved = heldBack<Answered<Saves>>();
			const page = await onTheFirst({ [by]: () => saved.answer }, undefined, WRITTEN);
			if (by === 'start_translation') {
				await inMore('Translate this recipe');
				const sheet = within(await screen.findByRole('dialog'));
				await fireEvent.click(await sheet.findByRole('button', { name: 'Into French' }));
				await saveTheEdit(m.write_translation_save());
			} else {
				await inMore('Edit this recipe');
				await saveTheEdit();
			}
			await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
			await press(m.write_back());
			expect(screen.queryByRole('dialog')).toBeNull();

			for (const held of ['Miso Soup', '200 g miso', 'Stir in the miso.']) {
				const box = screen.getByDisplayValue(held);
				expect(await write(box, 'Typed since')).toBe(false);
			}
			// Nor is a row added, moved or taken out, or the whole pasted over.
			const reachable = screen
				.getAllByRole<HTMLButtonElement>('button')
				.filter((button) => !button.disabled && !isInert(button));
			expect(reachable.map((button) => button.textContent?.trim())).toEqual(['Cancel']);

			saved.release(landed);
			await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull());
			expect(page.sent()).toHaveLength(1);
		},
	);

	it('holds the save sheet’s own fields still too', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));

		const sheet = within(screen.getByRole('dialog'));
		for (const box of sheet.getAllByRole('textbox')) expect(await write(box, 'Late')).toBe(false);
		for (const choice of sheet.getAllByRole('radio')) expect(choice).toBeDisabled();
	});

	it('holds the name of a variation still too', async () => {
		const started = heldBack<Answered<'start_variation'>>();
		const page = await onTheFirst({ start_variation: () => started.answer });
		await inMore('Edit this recipe');
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save onto mine/ })).at(-1)!,
		);
		await fireEvent.click(screen.getAllByRole('radio').at(-1)!);
		const name = screen.getByLabelText(m.write_variation_name());
		expect(await write(name, 'With clams')).toBe(true);
		await fireEvent.click(screen.getAllByRole('button', { name: m.write_variation_do() }).at(-1)!);
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		expect(await write(name, 'With mussels')).toBe(false);
	});

	it('gives the fields back, as they were, when the save is refused', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		await onTheFirst({ save_recipe_version: () => saved.answer }, undefined, WRITTEN);
		await inMore('Edit this recipe');
		const title = await retitle('Miso Soup with clams');
		await saveTheEdit();
		await press(m.write_back());
		expect(await write(title, 'Typed since')).toBe(false);

		saved.release({ refuse: 'internal' });
		expect(await screen.findByRole('alert')).toBeInTheDocument();
		expect(title).toHaveValue('Miso Soup with clams');
		expect(await write(title, 'Miso Soup with mussels')).toBe(true);
	});
});

describe('a line being corrected when the recipe is read again (#960)', () => {
	type Slot = GetRecipeOutput['versions'][number]['readings'][number];

	/** The first recipe as it reads at a Version, each line with what Kamosu read of it. */
	const at = (
		version_id: string,
		lines: string[],
		readings: GetRecipeOutput['versions'][number]['readings'] = lines.map(() => null),
	): GetRecipeOutput => {
		const [head] = FIRST_RECIPE.versions;
		const ingredients = lines.map((text) => ({ kind: 'ingredient' as const, text }));
		return {
			...FIRST_RECIPE,
			head_version_id: version_id,
			versions: [
				{
					...head!,
					version_id,
					content: { ...head!.content, ingredients },
					readings,
					measured: { ...head!.measured, ingredients: lines.map(() => null) },
				},
			],
		};
	};

	/** The page on the first recipe with these lines, which another device can change. */
	async function reading(lines: string[], over: Answers = {}) {
		let now = at('v_1', lines);
		const page = await onTheFirst({
			get_recipe: ({ wanted_yield }) => ({
				...now,
				versions: now.versions.map((version) => ({ ...version, scaled_to: wanted_yield ?? null })),
			}),
			...over,
		});
		return {
			...page,
			/** The recipe is saved elsewhere, and the phone, which kept it, hears so. */
			async becomes(version_id: string, changed: string[]) {
				now = at(version_id, changed);
				const before = readsOf(page);
				refreshed.set('get_recipe', (refreshed.get('get_recipe') ?? 0) + 1);
				await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
				await settle();
			},
			/** The recipe is saved elsewhere, and nothing says so yet. */
			savedElsewhere: (version_id: string, changed: string[]) => (now = at(version_id, changed)),
			/** Kamosu has the correction, so what it is asked for next holds it. */
			holds: (version_id: string, lines: string[], readings: Slot[]) =>
				(now = at(version_id, lines, readings)),
		};
	}

	const amountBox = () => screen.queryByLabelText<HTMLInputElement>(m.reading_amount());
	/** The ingredient lines the page draws, in order, each with all that stands under it. */
	const rows = () =>
		[...document.querySelectorAll('.ingredient-marker')].map((marker) => marker.closest('li')!);
	/** Which row the box stands in, counted from the top. */
	const boxStandsIn = () => rows().findIndex((row) => row.contains(amountBox()));

	/** Tap the line at this place in the list and type an amount. */
	async function correct(place: number, amount = '250') {
		await fireEvent.click(within(rows()[place]!).getAllByRole('button')[0]!);
		await fireEvent.input(await screen.findByLabelText(m.reading_amount()), {
			target: { value: amount },
		});
	}
	const answered = (line_index: number, amount = '250') => ({
		line_index,
		reading: { amount, unit: 'g', target: 'miso', lineage_id: null },
		measured: null,
	});
	const corrections = (page: Awaited<ReturnType<typeof onTheFirst>>) =>
		page.sent().map(({ operation, input }) => {
			const { version_id, line_index, amount } = input as Record<string, unknown>;
			return { operation, version_id, line_index, amount };
		});
	const SENT = { operation: 'set_reading', version_id: 'v_1', line_index: 0, amount: '250' };

	it('follows its line, keeps what was typed, and is sent for that line', async () => {
		const page = await reading(['200 g miso'], { set_reading: answered(1) });
		await correct(0);
		await page.becomes('v_2', ['1 l dashi', '200 g miso']);

		expect(boxStandsIn()).toBe(1);
		expect(amountBox()).toHaveValue('250');
		await press(m.reading_save());
		expect(corrections(page)).toEqual([SENT]);

		// What it now reads stands under that line, and the box is closed.
		await vi.waitFor(() => expect(amountBox()).toBeNull());
		expect(rows()[0]).not.toHaveTextContent('250 g miso');
		expect(rows()[1]).toHaveTextContent('250 g miso');
	});

	it('is still sent for the line it was opened on after the recipe changes twice', async () => {
		const page = await reading(['200 g miso'], { set_reading: answered(2) });
		await correct(0);
		await page.becomes('v_2', ['1 l dashi', '200 g miso']);
		await page.becomes('v_3', ['1 l dashi', '1 leek', '200 g miso']);
		expect(boxStandsIn()).toBe(2);
		await press(m.reading_save());
		expect(corrections(page)).toEqual([SENT]);
	});

	it.each([
		['changed', ['1 l dashi', '300 g miso']],
		['gone', ['1 l dashi']],
	])('closes where its line is %s, and has its words when the line is back', async (_, changed) => {
		const page = await reading(['200 g miso'], { set_reading: answered(0) });
		await correct(0);
		await page.becomes('v_2', changed);
		expect(amountBox()).toBeNull();
		// As it is once an older copy the phone kept has been shown for a moment.
		await page.becomes('v_1', ['200 g miso']);
		expect(amountBox()).toHaveValue('250');
		await press(m.reading_save());
		expect(corrections(page)).toEqual([SENT]);
	});

	it('is over once saved, wherever its line is when the answer comes', async () => {
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await reading(['200 g miso'], { set_reading: () => saved.answer });
		await correct(0);
		await press(m.reading_save());
		await page.becomes('v_2', ['1 l dashi']);
		saved.release(answered(0));
		await settle();
		await page.becomes('v_1', ['200 g miso']);
		expect(amountBox()).toBeNull();
	});

	it('says a save was refused, though its line changed before the answer', async () => {
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await reading(['200 g miso'], { set_reading: () => saved.answer });
		await correct(0);
		await press(m.reading_save());
		await page.becomes('v_2', ['300 g miso']);
		expect(amountBox()).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
		saved.release({ refuse: 'bad_request' });
		expect(await screen.findByRole('alert')).toHaveTextContent(m.reading_failed());
	});

	it('closes the recipe picker when the save it was opened during lands', async () => {
		const saved = heldBack<Answered<'set_reading'>>();
		await reading(['200 g miso'], {
			set_reading: () => saved.answer,
			search_recipes: { query: null, closest: false, recipes: [] },
		});
		await correct(0);
		await press(m.reading_save());
		await press(m.reading_is_recipe());
		await screen.findByRole('dialog');
		saved.release(answered(0));
		await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(rows()[0]).toHaveTextContent('250 g miso');
	});

	it('follows its line when it was opened before what the page’s own save changed was read', async () => {
		const read = heldBack<void>();
		let saved = false;
		const page = await onTheFirst({
			get_recipe: async () => {
				if (!saved) return at('v_1', ['200 g miso']);
				await read.answer;
				return at('v_2', ['1 l dashi', '200 g miso']);
			},
			save_recipe_version: () => {
				saved = true;
				return { ...PROMOTED, foods_created: [] };
			},
			set_reading: answered(1),
		});
		await inMore('Edit this recipe');
		await saveTheEdit();
		await screen.findByText('Saved.');
		await correct(0);
		read.release();
		await screen.findByRole('button', { name: '1 l dashi' });
		expect(boxStandsIn()).toBe(1);
		await press(m.reading_save());
		expect(corrections(page).at(-1)).toEqual(SENT);
	});

	it('tells two lines of the same words apart, as the Core does', async () => {
		const page = await reading(['1 tsp salt', '200 g miso', '1 tsp salt']);
		await correct(2);
		await page.becomes('v_2', ['1 l dashi', '1 tsp salt', '1 tsp salt ', '200 g miso']);
		expect(boxStandsIn()).toBe(2);
		await page.becomes('v_3', ['1 l dashi', '1 tsp salt', '200 g miso']);
		expect(amountBox()).toBeNull();
	});

	it('follows its line when the page is read at another amount', async () => {
		const page = await reading(['200 g miso']);
		await correct(0);
		page.savedElsewhere('v_2', ['1 l dashi', '200 g miso']);
		await press('Change amounts');
		await fireEvent.click(await screen.findByRole('radio', { name: 'Double 8 servings' }));
		await screen.findByRole('button', { name: '1 l dashi' });
		expect(boxStandsIn()).toBe(1);
		expect(amountBox()).toHaveValue('250');
	});

	it('lands on its line when the recipe changes while it is on its way', async () => {
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await reading(['200 g miso'], { set_reading: () => saved.answer });
		await correct(0);
		await press(m.reading_save());
		await page.becomes('v_2', ['1 l dashi', '200 g miso']);
		// Still on its way, so not to be sent again.
		expect(await press(m.reading_save())).toBe(false);

		page.holds('v_2', ['1 l dashi', '200 g miso'], [null, answered(1).reading]);
		saved.release(answered(1));
		await vi.waitFor(() => expect(amountBox()).toBeNull());
		expect(rows()[0]).not.toHaveTextContent('250 g miso');
		expect(rows()[1]).toHaveTextContent('250 g miso');
		expect(corrections(page)).toEqual([SENT]);
	});

	it('says on its line that it could not be saved, wherever that is by then', async () => {
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await reading(['200 g miso'], { set_reading: () => saved.answer });
		await correct(0);
		await press(m.reading_save());
		await page.becomes('v_2', ['1 l dashi', '200 g miso']);
		saved.release({ refuse: 'internal' });
		expect(await within(rows()[1]!).findByRole('alert')).toBeInTheDocument();
		expect(amountBox()).toHaveValue('250');
	});

	it('moves a correction with its line where the read was asked for before it was saved', async () => {
		const read = heldBack<void>();
		let changed = false;
		const page = await onTheFirst({
			get_recipe: async () => {
				if (!changed) return at('v_1', ['200 g miso', '1 leek']);
				await read.answer;
				return at('v_2', ['1 l dashi', '200 g miso', '1 leek']);
			},
			set_reading: answered(0),
		});
		changed = true;
		const before = readsOf(page);
		refreshed.set('get_recipe', (refreshed.get('get_recipe') ?? 0) + 1);
		await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
		await correct(0);
		await press(m.reading_save());
		await vi.waitFor(() => expect(rows()[0]).toHaveTextContent('250 g miso'));

		read.release();
		await screen.findByRole('button', { name: '1 l dashi' });
		expect(rows()[0]).not.toHaveTextContent('250 g miso');
		expect(rows()[1]).toHaveTextContent('250 g miso');
		expect(rows()[2]).not.toHaveTextContent('250 g miso');
	});

	it('drops a correction where its line changed, though that reads as before once more', async () => {
		const page = await reading(['200 g miso', '1 leek'], { set_reading: answered(0) });
		await correct(0);
		await press(m.reading_save());
		await vi.waitFor(() => expect(rows()[0]).toHaveTextContent('250 g miso'));
		await page.becomes('v_3', ['1 l dashi', '300 g miso', '1 leek']);
		for (const row of rows()) expect(row).not.toHaveTextContent('250 g miso');
		// What Kamosu now holds is what was read.
		await page.becomes('v_2', ['1 l dashi', '200 g miso', '1 leek']);
		for (const row of rows()) expect(row).not.toHaveTextContent('250 g miso');
	});

	it.each([
		['the recipe could not be read', 'refused'],
		['its line was out of the recipe', 'gone'],
	])('does not open the recipe picker again after %s', async (_, how) => {
		let refused = false;
		const lines = ['200 g miso'];
		let now = at('v_1', lines);
		const page = await onTheFirst({
			search_recipes: { query: null, closest: false, recipes: [] },
			get_recipe: () => (refused ? { refuse: 'internal' } : now),
		});
		const again = async () => {
			const before = readsOf(page);
			refreshed.set('get_recipe', (refreshed.get('get_recipe') ?? 0) + 1);
			await vi.waitFor(() => expect(readsOf(page)).toBeGreaterThan(before));
			await settle();
		};
		await correct(0);
		await press(m.reading_is_recipe());
		await screen.findByRole('dialog');

		if (how === 'refused') refused = true;
		else now = at('v_2', ['1 l dashi']);
		await again();
		expect(screen.queryByRole('dialog')).toBeNull();
		refused = false;
		now = at('v_1', lines);
		await again();
		expect(amountBox()).toHaveValue('250');
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('leaves the recipe picker open, and names the recipe on the line it was opened for', async () => {
		const page = await reading(['200 g miso'], {
			search_recipes: { query: null, closest: false, recipes: [searchEntry('b_dashi', 'Dashi')] },
			set_reading: answered(1),
		});
		await correct(0);
		await press(m.reading_is_recipe());
		const sheet = await screen.findByRole('dialog');
		await page.becomes('v_2', ['1 l dashi', '200 g miso']);
		expect(sheet).toBeInTheDocument();
		await fireEvent.click(await within(sheet).findByRole('button', { name: 'Dashi' }));
		expect(
			within(rows()[1]!).getByText(m.reading_will_name({ title: 'Dashi' })),
		).toBeInTheDocument();
	});
});

// Last in the file: the page remembers a Copy for as long as it is loaded, and
// says so on that recipe in place of "Saved.", which the tests above look for.
describe('a Copy the page is following (#935)', () => {
	it('asks about its Language once it is on screen, and never the recipe it was copied from', async () => {
		const page = await onTheFirst({
			save_recipe_version: {
				...PROMOTED,
				branch_id: SECOND,
				copied: true,
				language_offer: 'fr',
				foods_created: [],
			},
			set_recipe_language: { refuse: 'internal' },
		});
		await inMore('Edit this recipe');
		await saveTheEdit();
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_2'));

		await page.walkOn();
		const accept = m.recipe_language_offer_accept({ language: 'French' });
		expect(await press(accept)).toBe(false);
		await page.land();
		expect(await screen.findByRole('button', { name: accept })).toBeInTheDocument();
	});
});

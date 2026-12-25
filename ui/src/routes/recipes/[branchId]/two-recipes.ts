/**
 * The recipe page on one recipe with the next one's answer held back, for the
 * tests of a cook who goes on before an act has answered (#935, #945).
 */
import { expect } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { refreshed } from '#lib/offline/device.svelte.js';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import type { Uploader } from '#lib/api/upload.js';
import type { GetRecipeOutput, GetThreadOutput } from '#lib/api/catalogue.js';
import { m } from '#lib/paraglide/messages.js';
import RecipeTestHarness from './RecipeTestHarness.svelte';
import { heldBack } from '../../../testing/held-back';
import { changedSince } from '../../../testing/changed-since';
import { recipeAnswer, threadBranch, threadVersion } from '../../../testing/recipes';

/** The recipe the cook is on, and the one they go to: two versions of one dish. */
export const FIRST = 'b_1';
export const SECOND = 'b_2';

export const YIELD = { amount: '4', noun: 'servings' };
export const FIRST_RECIPE = recipeAnswer({ yield: YIELD });
export const SECOND_RECIPE = recipeAnswer({ branch_id: SECOND, title: 'Tteokbokki', yield: YIELD });

/** What the page asks without changing anything. */
const ASKS =
	/^(get_|can_|list_|changed_since$|divergence$|note_recipe_opened$|shopping_basis$|runner_status$)/;

export const CANNOT_READ_AGAIN = {
	can_read_again: false,
	from: null,
	link: null,
	original: null,
	reason: 'no_runner' as const,
};

/** The dish both recipes are of. */
export const thread = (over: Partial<GetThreadOutput> = {}): GetThreadOutput => ({
	lineage_id: 'l_1',
	read_mark: 'm_1',
	title: 'Miso Soup',
	branches: [threadBranch(FIRST), threadBranch(SECOND)],
	versions: [],
	attempts: [],
	...over,
});

/** The page on the first recipe, with the second one's answer held back. */
export async function onTheFirst(over: Answers = {}, upload?: Uploader, first = FIRST_RECIPE) {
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
		/** The cook opens a page that is no recipe's, the library say. */
		async goElsewhere() {
			await rerender({ client: kamosu.client, branchId: undefined, upload });
			await tick();
		},
		/** Back to the first recipe, which may open on its edit screen (#945). */
		async walkBack({ writing = false } = {}) {
			await rerender({ client: kamosu.client, branchId: FIRST, upload });
			if (writing) return;
			await screen.findByRole('heading', { name: 'Miso Soup' });
		},
	};
}

/** Press a button if the page has it, as a cook would, and say whether it could be pressed. */
export async function press(name: string | RegExp): Promise<boolean> {
	const button = screen.queryByRole<HTMLButtonElement>('button', { name });
	if (!button || button.disabled) return false;
	await fireEvent.click(button);
	await tick();
	return true;
}

/** Long enough for anything already on its way to be sent. */
export const settle = async () => {
	await new Promise((resolve) => setTimeout(resolve, 20));
	await tick();
};

/** Choose an act from More. */
export const inMore = async (name: string) => {
	await fireEvent.click(await screen.findByRole('button', { name: 'More' }));
	const more = await screen.findByRole('dialog', { name: 'More for this recipe' });
	await fireEvent.click(within(more).getByRole('button', { name }));
};

/** A cooking of the first recipe that changed a Step, not yet kept or left. */
// The page remembers a cooking kept on a Copy as long as it is loaded, so each
// test that keeps one there names its own.
export const cookedDifferently = (id = 'at_1'): GetThreadOutput['attempts'][number] => ({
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
export const tag = (id: string, name: string) => ({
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
export const related = (lineage_id: string, title: string) => ({
	lineage_id,
	branch_id: `b_of_${lineage_id}`,
	title,
	main_photo: null,
	language: 'en',
	language_fallback: false,
});

/** The acts in More that open a sheet over the page, and the name of each sheet that has one. */
export const SHEETS: [act: string, title: string | undefined][] = [
	['Name this version', 'Name this version'],
	['Translate this recipe', undefined],
];

/** The page on the first recipe, with one of its sheets open. */
export async function withItsSheetOpen(act: string, title: string | undefined) {
	const versions = [threadVersion(FIRST, 'v_root'), threadVersion(SECOND, 'v_root')];
	const page = await onTheFirst({ get_thread: thread({ versions }) });
	await screen.findByText('This recipe, 2 versions');
	await inMore(act);
	await screen.findByRole('dialog', title ? { name: title } : {});
	return page;
}

/** Keep a cooking's changes: the offer, then the save it opens. */
export async function keepTheChanges() {
	await fireEvent.click(await screen.findByRole('button', { name: m.recipe_keep_as_version() }));
	await fireEvent.click(await screen.findByRole('button', { name: m.recipe_save_as_version() }));
}

/** Save what the edit screen holds: its bar, then the sheet it opens. */
export async function saveTheEdit(does: string | RegExp = /Save onto mine/) {
	const saveOnto = async () =>
		fireEvent.click((await screen.findAllByRole('button', { name: does })).at(-1)!);
	await saveOnto();
	await saveOnto();
}

/** An agent's Job being worked on, as the page reads it. */
export const AT_WORK: Answers = {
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

export const NO_LINK = {
	shared: false,
	share_id: null,
	url: null,
	shared_by: null,
	created_at: null,
	public_address: 'https://kamosu.example',
};

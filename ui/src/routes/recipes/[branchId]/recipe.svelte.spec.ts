/**
 * The screen-seam test: the recipe, and the Divergence, against a stand-in
 * Kamosu. Every answer below is checked against the Catalogue before the screen
 * sees it — a field renamed in `src/catalogue.rs` fails this test in the same
 * commit.
 *
 * What is being tested is ADR 0014's shape: whole recipes with a switch
 * between them, never a difference. Since #131 the switch is a strip of every
 * version, and the marks on any version compare it against your own. If any
 * assertion here starts describing a comparison view, the screen has gone
 * wrong.
 */

import { aDate } from '#lib/dates.js';
import { addDays, mondayOf, today } from '#lib/plan-days.js';
import { m } from '#lib/paraglide/messages.js';
import { setLocale } from '#lib/paraglide/runtime.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';
import userEvent from '@testing-library/user-event';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import { realFiles } from '#lib/api/files.js';
import { OperationError } from '#lib/api/client.js';
import { reached, refreshed } from '#lib/offline/device.svelte.js';
import type {
	DivergenceOutput,
	GetRecipeOutput,
	GetShoppingListOutput,
	GetThreadOutput,
	SendToShoppingListOutput,
} from '#lib/api/catalogue.js';
import RecipeTestHarness from './RecipeTestHarness.svelte';
import PlanPage from '../../plan/+page.svelte';
import ShoppingPage from '../../shopping/+page.svelte';
import Harness from '../../../testing/Harness.svelte';
import MoreSheet from './MoreSheet.svelte';
import { went } from '../../../testing/navigation';
import { changedSince } from '../../../testing/changed-since';
import { heldBack } from '../../../testing/held-back';
import { outlivingTheWait, withTheClockFaked } from '../../../testing/jobs';
import { cookbookLabel, threadBranch, writtenByMe } from '../../../testing/recipes';
import {
	HOUR,
	countsCorrections,
	keptCopy,
	phoneClock,
	phonesPlace,
} from '../../../testing/the-phone';
import { holdPaste, takePaste } from '#lib/pasted.svelte.js';
import { noteAdded, takeAdded, takeTakenOut } from '#lib/adding/added.js';

// Deleting ends by going back to the shelf, because there is nothing left to
// stand on. Where that goes is the router's business, not this screen's, so
// `setup.ts` stubs it and `went` says where the screen asked to go.

/** One slot of a Version's `readings`: what Kamosu understood, or nothing. */
type Slot = GetRecipeOutput['versions'][number]['readings'][number];

/** A recipe's Nutrition figure, or nothing — the Catalogue's own shape (#72). */
type Nutrition = GetRecipeOutput['versions'][number]['content']['nutrition'];

const line = (text: string, index: number) => ({
	kind: 'ingredient',
	text,
	index,
});
const step = (text: string, index: number) => ({ kind: 'step', text, index });

/** Stéphane's own Cookbook, under the name he gave it. */
const MY_COOKBOOK = cookbookLabel('c_mine', ['Stéphane'], 'Maison Batterman');
/** Marc's, which Stéphane sees because they share a Kitchen and never writes. */
const MARCS_COOKBOOK = cookbookLabel('c_marc', ['Marc'], 'Chez Marc');

const branch = (
	branch_id: string,
	cookbook: typeof MY_COOKBOOK,
	ingredients: { kind: 'section' | 'ingredient'; text: string }[],
	steps: { kind: 'section' | 'step'; text: string; photo: string | null }[],
) => ({
	branch_id,
	cookbook,
	name: null,
	mine: cookbook.id === MY_COOKBOOK.id,
	arrived: false,
	hand_id: `h_${branch_id}`,
	hand_name: null,
	language: 'en',
	head_version_id: `v_${branch_id}`,
	content: {
		title: 'Korean Fried Chicken',
		yield: { amount: '4', noun: 'servings' },
		prep_time_minutes: 20,
		cook_time_minutes: 30,
		note: null,
		main_photo: null,
		nutrition: null as Nutrition,
		source: { text: 'mykoreankitchen.com', link: null },
		ingredients,
		steps,
	},
	readings: ingredients.map(() => null),
	// Nothing to say beneath either side's lines: this reader measures the way
	// the recipe is already written (#49).
	measured: { ingredients: ingredients.map(() => null), steps: steps.map(() => null) },
	// Neither side composes anything. Both sides carry their own (#50): ADR
	// 0014 holds the two recipes as equals, so a dough that unfolded in one and
	// not the other would make one of them the lesser.
	components: [],
});

const MY_INGREDIENTS = [
	{ kind: 'ingredient' as const, text: '1 cup potato starch (or corn starch)' },
	{ kind: 'ingredient' as const, text: '¼ cup honey' },
	{ kind: 'ingredient' as const, text: '¼ cup brown sugar' },
	{ kind: 'ingredient' as const, text: '1 Tbsp rice vinegar' },
];
const THEIR_INGREDIENTS = [
	{ kind: 'ingredient' as const, text: '¾ cup potato starch' },
	{ kind: 'ingredient' as const, text: '¼ cup honey' },
	{ kind: 'ingredient' as const, text: '1 tsp gochugaru' },
];
const MY_STEPS = [
	{
		kind: 'step' as const,
		text: 'Deep fry at 190 C until crisp.',
		photo: null,
	},
];
const THEIR_STEPS = [
	{
		kind: 'step' as const,
		text: 'Air fry at 200 C for 18 minutes.',
		photo: null,
	},
	{
		kind: 'step' as const,
		text: 'Let it sit 5 minutes before saucing.',
		photo: null,
	},
];

/**
 * One Lineage, two Branches, one Branch Point — carrying every case at once:
 * a quantity altered and paired, a line the other side removed, two lines that
 * both arrived after the parting and are left unpaired, and a Step rewritten
 * past recognition.
 */
function divergence() {
	return {
		lineage_id: 'l_1',
		branch_point_version_id: 'v_base',
		mine: branch('mine', MY_COOKBOOK, MY_INGREDIENTS, MY_STEPS),
		theirs: branch('theirs', MARCS_COOKBOOK, THEIR_INGREDIENTS, THEIR_STEPS),
		ingredients: [
			{
				kind: 'ingredient',
				state: 'changed' as const,
				from_branch_point: true,
				place: { mine: 0, theirs: 0 },
				mine: line('1 cup potato starch (or corn starch)', 0),
				theirs: line('¾ cup potato starch', 0),
			},
			{
				kind: 'ingredient',
				state: 'same' as const,
				from_branch_point: true,
				place: { mine: 1, theirs: 1 },
				mine: line('¼ cup honey', 1),
				theirs: line('¼ cup honey', 1),
			},
			{
				// Marc took this out. It was at the Branch Point, so it can be
				// carried across as a removal, not only read.
				kind: 'ingredient',
				state: 'only-mine' as const,
				from_branch_point: true,
				place: { mine: 2, theirs: 2 },
				mine: line('¼ cup brown sugar', 2),
				theirs: null,
			},
			{
				// Mine, written after we parted. Nothing of his resembles it.
				kind: 'ingredient',
				state: 'only-mine' as const,
				from_branch_point: false,
				place: { mine: 3, theirs: 3 },
				mine: line('1 Tbsp rice vinegar', 3),
				theirs: null,
			},
			{
				// His, written after we parted, landing in the same place. The
				// Pairing declined to join these two, and neither is badged.
				kind: 'ingredient',
				state: 'only-theirs' as const,
				from_branch_point: false,
				place: { mine: 4, theirs: 4 },
				mine: null,
				theirs: line('1 tsp gochugaru', 2),
			},
		],
		steps: [
			{
				kind: 'step',
				state: 'only-mine' as const,
				from_branch_point: true,
				place: { mine: 0, theirs: 0 },
				mine: step('Deep fry at 190 C until crisp.', 0),
				theirs: null,
			},
			{
				kind: 'step',
				state: 'only-theirs' as const,
				from_branch_point: true,
				place: { mine: 1, theirs: 1 },
				mine: null,
				theirs: step('Air fry at 200 C for 18 minutes.', 0),
			},
			{
				kind: 'step',
				state: 'only-theirs' as const,
				from_branch_point: false,
				place: { mine: 2, theirs: 2 },
				mine: null,
				theirs: step('Let it sit 5 minutes before saucing.', 1),
			},
		],
		fields: {
			title: {
				same: true,
				mine: 'Korean Fried Chicken',
				theirs: 'Korean Fried Chicken',
			},
			yield: { same: true, mine: null, theirs: null },
			prep_time_minutes: { same: true, mine: 20, theirs: 20 },
			cook_time_minutes: { same: true, mine: 30, theirs: 30 },
			source: { same: true, mine: null, theirs: null },
			note: { same: true, mine: null, theirs: null },
			// Typed, unlike its neighbours: #84 marks this one, so a test has to
			// be able to put a figure on either side of it.
			nutrition: { same: true, mine: null as Nutrition, theirs: null as Nutrition },
			main_photo: { same: true, mine: null, theirs: null },
		},
	};
}

/** One occurrence of one Version on one Branch, as the Thread lists it. */
const occurrenceOf = (
	branch_id: string,
	sequence: number,
	version_id: string,
	parent_version_id: string | null,
) => ({
	branch_id,
	sequence,
	version_id,
	parent_version_id,
	hand_id: `h_${branch_id}`,
	hand_name: `Chez ${branch_id}`,
	name: null,
	change_note: null,
	created_at: '2026-08-09T00:00:00Z',
	translates_version_id: null,
	language: 'en',
});

/** Your own version, as the Thread names it. */
const MINE_IN_THREAD = threadBranch('mine', {
	cookbook: MY_COOKBOOK,
	hand_id: 'h_mine',
	head_version_id: 'v_mine',
});
/** Marc's version of the same recipe, in his own Cookbook. */
const THEIRS_IN_THREAD = threadBranch('theirs', {
	cookbook: MARCS_COOKBOOK,
	mine: false,
	hand_id: 'h_theirs',
	head_version_id: 'v_theirs',
});

function forked(extra: Answers = {}) {
	return {
		get_recipe: {
			branch_id: 'mine',
			lineage_id: 'l_1',
			read_mark: 'm_1',
			cookbook: MY_COOKBOOK,
			name: null,
			writes: true,
			mine: true,
			arrived: false,
			hand_id: 'h_mine',
			language: 'en',
			origin_address: null,
			head_version_id: 'v_mine',
			translation: null,
			versions: [
				{
					sequence: 1,
					version_id: 'v_mine',
					parent_version_id: null,
					hand_id: 'h_mine',
					name: null,
					change_note: null,
					created_at: '2026-08-09T00:00:00Z',
					translates_version_id: null,
					scaled_to: null,
					yield_nouns: null,
					language: 'en',
					// A recipe that composes nothing, which is nearly all of them (#50).
					components: [],
					content: divergence().mine.content,
					readings: MY_INGREDIENTS.map(() => null),
					measured: {
						ingredients: MY_INGREDIENTS.map(() => null),
						steps: MY_STEPS.map(() => null),
					},
					cooking: {
						steps: MY_STEPS.map(() => ({ uses: [], by_hand: false, timer_seconds: null })),
					},
				},
			],
			tags: [],
			related_recipes: [],
			cooked: { count: 0, last_cooked_at: null, ratings: [] },
		},
		get_thread: {
			lineage_id: 'l_1',
			read_mark: 'm_1',
			title: 'Tteokbokki',
			branches: [MINE_IN_THREAD, THEIRS_IN_THREAD],
			// **A real Divergence shares a Version.** Two Branches that parted
			// have a root in common and their own heads after it, and the page
			// reads exactly that to decide whether a pair can be laid over each
			// other at all — a Translation's chain starts fresh and shares
			// nothing, which is why asking the Core to pair one was refused
			// (#106, ADR 0006). An empty list here would describe a Lineage
			// whose Branches came from nowhere.
			versions: [
				occurrenceOf('mine', 1, 'v_root', null),
				occurrenceOf('mine', 2, 'v_mine', 'v_root'),
				occurrenceOf('theirs', 1, 'v_root', null),
				occurrenceOf('theirs', 2, 'v_theirs', 'v_root'),
			],
			attempts: [],
		},
		divergence: divergence(),
		...extra,
	} as Answers;
}

/**
 * Marc's version as `get_recipe` answers it, opened from the strip: his words,
 * in his Cookbook, which Stéphane may read and cook and not change.
 */
function marcsRecipe(): GetRecipeOutput {
	const mine = forked().get_recipe as GetRecipeOutput;
	const his = divergence().theirs;
	return {
		...mine,
		branch_id: 'theirs',
		cookbook: MARCS_COOKBOOK,
		writes: false,
		mine: false,
		arrived: false,
		hand_id: 'h_theirs',
		head_version_id: 'v_theirs',
		versions: [
			{
				...mine.versions[0]!,
				version_id: 'v_theirs',
				hand_id: 'h_theirs',
				content: his.content,
				readings: THEIR_INGREDIENTS.map(() => null),
				measured: {
					ingredients: THEIR_INGREDIENTS.map(() => null),
					steps: THEIR_STEPS.map(() => null),
				},
				cooking: {
					steps: THEIR_STEPS.map(() => ({ uses: [], by_hand: false, timer_seconds: null })),
				},
			},
		],
	};
}

/** Your own *Lemon tart*, another dish altogether, with no other version. */
function lemonTart(): GetRecipeOutput {
	const mine = forked().get_recipe as GetRecipeOutput;
	return {
		...mine,
		branch_id: 'another',
		lineage_id: 'l_2',
		versions: mine.versions.map((version) => ({
			...version,
			content: { ...version.content, title: 'Lemon tart' },
		})),
	};
}

/** Settles once the page has done what it would with every answer it has. */
const settled = async () => {
	await new Promise((resolve) => setTimeout(resolve, 0));
	await tick();
};

/** The service worker says the server's answer to `operation` has changed since. */
const answeredOtherwise = (operation: string) =>
	refreshed.set(operation, (refreshed.get(operation) ?? 0) + 1);

/**
 * Wait for the comparison with yours, which lands after his recipe does: his
 * words are on the page a moment before any mark is.
 */
const compared = () => screen.findByText(/you and Chez Marc don’t share/);

/** The page open on Marc's version: every mark compares it against yours. */
function onTheirs(extra: Answers = {}) {
	return forked({ get_recipe: marcsRecipe(), ...extra });
}

/** Nothing to read again: no Runner, unless a test says otherwise (#279). */
const NOT_READ_AGAIN = {
	can_read_again: false,
	from: null,
	link: null,
	original: null,
	reason: 'no_runner' as const,
};

/** Settles once the page's read of `branchId` has answered (#559). */
function readOf(kamosu: ReturnType<typeof standIn>, branchId: string): Promise<unknown> {
	const read = kamosu.client.getRecipe.bind(kamosu.client);
	return new Promise((resolve) => {
		kamosu.client.getRecipe = ((input) => {
			const answer = read(input);
			if (input.branch_id === branchId)
				answer.then(
					() => resolve(undefined),
					() => resolve(undefined),
				);
			return answer;
		}) as typeof kamosu.client.getRecipe;
	});
}

function renderRecipe(
	answers: Answers = forked(),
	branchId = 'mine',
	/** The phone it is on, and how it fetches a Sheet to share (#149). */
	on: Pick<ComponentProps<typeof RecipeTestHarness>, 'device' | 'files' | 'upload' | 'openAt'> = {},
) {
	// Your own cookings, read for their pictures (#110). Nobody here has
	// cooked anything unless a test says so.
	const kamosu = standIn({
		list_attempts: { attempts: [] },
		get_recipe_job: { job: null },
		can_read_recipe_again: NOT_READ_AGAIN,
		// A save asks first whether the recipe moved on (#852). It has not.
		changed_since: changedSince(),
		...answers,
	});
	const { rerender } = render(RecipeTestHarness, {
		props: { client: kamosu.client, branchId, ...on },
	});
	/** Walk to another recipe, the way tapping through to one does. */
	const goTo = (branchId: string) => rerender({ client: kamosu.client, branchId, ...on });
	return { kamosu, goTo };
}

/**
 * An act in the More sheet under Start cooking (#649), opening the sheet
 * first where it is not open already.
 */
async function inMore(name: string | RegExp, role: 'button' | 'link' = 'button') {
	const title = 'More for this recipe';
	if (!screen.queryByRole('dialog', { name: title }))
		await fireEvent.click(await screen.findByRole('button', { name: 'More' }));
	return within(await screen.findByRole('dialog', { name: title })).findByRole(role, { name });
}

/** A save that landed on your own version, as `edit_recipe` answers it. */
const SAVED_ONTO_MINE = {
	edit_recipe: {
		branch_id: 'mine',
		version_id: 'v_new',
		parent_version_id: 'v_mine',
		sequence: 2,
		copied: false,
		collapsed: false,
		language: 'en',
		language_offer: null,
		translates_version_id: null,
		foods_created: [],
	},
} as Answers;
/** The same, for the edit screen's save of the whole recipe. */
const WROTE_MINE = { save_recipe_version: SAVED_ONTO_MINE.edit_recipe } as Answers;

describe('a Divergence', () => {
	it('wears the other colour on his version and your own on your variation (#131)', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();
		expect(document.querySelector('[data-whose]')).toHaveAttribute('data-whose', 'theirs');
		cleanup();

		// Your own variation, read against your main one: still yours.
		const yoursVaried = {
			...marcsRecipe(),
			cookbook: cookbookLabel(),
			writes: true,
			name: 'Spicy',
		};
		renderRecipe(onTheirs({ get_recipe: yoursVaried }), 'theirs');
		await compared();
		expect(document.querySelector('[data-whose]')).toHaveAttribute('data-whose', 'mine');
	});

	it('says every line is the same, and offers nothing to hide, on a version that matches yours', async () => {
		const same = divergence();
		same.ingredients = same.ingredients.filter((row) => row.state === 'same');
		same.steps = [];
		renderRecipe(onTheirs({ divergence: same }), 'theirs');
		expect(await screen.findByText('Every line is the same as in yours.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Hide them/ })).toBeNull();
	});

	it('is a strip of whole recipes, each its own page, never a difference view', async () => {
		renderRecipe();

		// Your own, whole: nothing marked, and the strip says how to see the others.
		expect(await screen.findByText('This recipe, 2 versions')).toBeInTheDocument();
		expect(screen.getByText('1 cup potato starch (or corn starch)')).toBeInTheDocument();
		expect(screen.getByText('¼ cup honey')).toBeInTheDocument();
		expect(screen.getByText(/Tap another version to read it/)).toBeInTheDocument();
		expect(screen.queryByText('1 tsp gochugaru')).not.toBeInTheDocument();

		// Each version is a link to its own page, so the page is always the
		// recipe it says it is. Yours is the one you are on.
		const yours = screen.getByRole('link', { name: /Yours/ });
		expect(yours).toHaveAttribute('href', '/recipes/mine');
		expect(yours).toHaveAttribute('aria-current', 'page');
		const his = screen.getByRole('link', { name: /Chez Marc/ });
		expect(his).toHaveAttribute('href', '/recipes/theirs');
		expect(his).not.toHaveAttribute('aria-current');
	});

	it('reads Marc’s version whole and cookable, marked against yours', async () => {
		const { kamosu } = renderRecipe(onTheirs(), 'theirs');
		await compared();

		expect(await screen.findByText('¾ cup potato starch')).toBeInTheDocument();
		expect(screen.getByText('Air fry at 200 C for 18 minutes.')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: /Chez Marc/ })).toHaveAttribute('aria-current', 'page');
		// Compared with yours, whichever version is open (#131, screen choice 1).
		expect(kamosu.calls.find((call) => call.operation === 'divergence')?.input).toEqual({
			branch_id: 'mine',
			other_branch_id: 'theirs',
		});
		expect(screen.getByText(/lines you and Chez Marc don’t share/)).toBeInTheDocument();
	});

	it('asks for no comparison on your own version, where there is nothing to mark', async () => {
		const { kamosu } = renderRecipe();
		await screen.findByText('This recipe, 2 versions');
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('divergence');
	});

	it('marks your variation against your own once it has a name (#136)', async () => {
		// Your own named "Classic", and your variation "Spicy" beside it.
		const named = {
			...(forked().get_thread as Record<string, unknown>),
			branches: [
				{ ...MINE_IN_THREAD, name: 'Classic' },
				{ ...THEIRS_IN_THREAD, cookbook: MY_COOKBOOK, mine: true, name: 'Spicy' },
			],
		} as Answers['get_thread'];
		const { kamosu } = renderRecipe(onTheirs({ get_thread: named }), 'theirs');
		await compared();
		expect(kamosu.calls.find((call) => call.operation === 'divergence')?.input).toEqual({
			branch_id: 'mine',
			other_branch_id: 'theirs',
		});
		// The strip says which one the others are measured against.
		expect(screen.getByRole('link', { name: /Classic/ })).toHaveTextContent('your Cookbook');
		expect(screen.getByRole('link', { name: /Spicy/ })).toHaveTextContent('yours too');
		cleanup();

		// On Classic itself: nothing to mark, and the strip says how to see the others.
		const onClassic = renderRecipe(forked({ get_thread: named }));
		expect(await screen.findByText(/Tap another version to read it/)).toBeInTheDocument();
		expect(onClassic.kamosu.calls.map((call) => call.operation)).not.toContain('divergence');
		expect(screen.getByRole('link', { name: /Classic/ })).toHaveTextContent('your Cookbook');
	});

	describe('a comparison that answers after the page moved to another recipe (#926)', () => {
		/**
		 * Marc's version opened, then *Lemon tart* before its comparison has
		 * arrived. `letItArrive` answers that one; any asked for after it is
		 * answered at once.
		 */
		async function onToTheTart() {
			let asks = 0;
			let arrive!: (said: Answered<'divergence'>) => void;
			const held = new Promise<Answered<'divergence'>>((resolve) => (arrive = resolve));
			const thread = forked().get_thread as GetThreadOutput;
			const { kamosu, goTo } = renderRecipe(
				onTheirs({
					get_recipe: ({ branch_id }) => (branch_id === 'another' ? lemonTart() : marcsRecipe()),
					get_thread: ({ branch_id }) =>
						branch_id === 'another'
							? {
									...thread,
									branches: [{ ...MINE_IN_THREAD, branch_id: 'another' }],
									versions: [occurrenceOf('another', 1, 'v_tart', null)],
								}
							: thread,
					divergence: () => (asks++ === 0 ? held : divergence()),
				}),
				'theirs',
			);
			await vi.waitFor(() =>
				expect(kamosu.calls.map((call) => call.operation)).toContain('divergence'),
			);
			await goTo('another');
			await screen.findByRole('heading', { name: 'Lemon tart' });

			const letItArrive = async (said: Answered<'divergence'>) => {
				arrive(said);
				await settled();
			};
			return { goTo, letItArrive };
		}

		it('leaves the recipe you went to as it is, its marks and edit screen too', async () => {
			const { letItArrive } = await onToTheTart();

			await letItArrive(divergence());

			expect(screen.getByRole('heading', { name: 'Lemon tart' })).toBeInTheDocument();
			expect(screen.queryByRole('heading', { name: 'Korean Fried Chicken' })).toBeNull();
			expect(screen.queryByText(/you and Chez Marc don’t share/)).toBeNull();
			await fireEvent.click(await inMore('Edit this recipe'));
			expect(await screen.findByDisplayValue('Lemon tart')).toBeInTheDocument();
			expect(screen.queryByDisplayValue('Korean Fried Chicken')).toBeNull();
		});

		it('keeps the marks of the version you went to when the late one is a refusal', async () => {
			// Back on Marc's version, its second comparison is drawn before the
			// first one is refused.
			const { goTo, letItArrive } = await onToTheTart();
			await goTo('theirs');
			await compared();

			await letItArrive({ refuse: 'not_found' });

			expect(screen.getByText(/you and Chez Marc don’t share/)).toBeInTheDocument();
		});
	});

	describe('a line of his being corrected when his version changes (#960)', () => {
		/** The comparison once he put a line at the top of his. */
		function withDashiOnTop() {
			const before = divergence();
			const { theirs } = before;
			const down = (rows: typeof before.ingredients) =>
				rows.map((row) => ({
					...row,
					place: { mine: row.place.mine + 1, theirs: row.place.theirs + 1 },
					theirs: row.theirs && { ...row.theirs, index: row.theirs.index + 1 },
				}));
			return {
				...before,
				theirs: {
					...theirs,
					head_version_id: 'v_after',
					content: {
						...theirs.content,
						ingredients: [
							{ kind: 'ingredient' as const, text: '1 l dashi' },
							...theirs.content.ingredients,
						],
					},
					readings: [null, ...theirs.readings] as Slot[],
					measured: {
						...theirs.measured,
						ingredients: [null, ...theirs.measured.ingredients],
					},
				},
				ingredients: [
					{
						kind: 'ingredient',
						state: 'only-theirs' as const,
						from_branch_point: false,
						place: { mine: 0, theirs: 0 },
						mine: null,
						theirs: line('1 l dashi', 0),
					},
					...down(before.ingredients),
				],
			};
		}
		/** His recipe as `get_recipe` answers it by then. */
		function hisAfter(after: ReturnType<typeof withDashiOnTop>): GetRecipeOutput {
			const his = marcsRecipe();
			const { content, readings, measured } = after.theirs;
			return {
				...his,
				head_version_id: 'v_after',
				versions: [{ ...his.versions[0]!, version_id: 'v_after', content, readings, measured }],
			};
		}

		const amountBox = () => screen.queryByLabelText<HTMLInputElement>(m.reading_amount());
		/** The line the box stands under: a marked line has it in the row after its own. */
		function lineOfTheBox(): string | null | undefined {
			const row = amountBox()?.closest('li');
			const own = row?.querySelector('.ingredient-marker') ? row : row?.previousElementSibling;
			return own?.querySelector('.text-line')?.textContent?.trim();
		}
		const type = async (amount: string) =>
			fireEvent.input(await screen.findByLabelText(m.reading_amount()), {
				target: { value: amount },
			});
		const open: [string, () => Promise<void>][] = [
			[
				'¼ cup honey',
				async () => void (await fireEvent.click(await screen.findByText('¼ cup honey'))),
			],
			[
				'¾ cup potato starch',
				async () => {
					await fireEvent.click(await screen.findByText('¾ cup potato starch'));
					await fireEvent.click(screen.getByRole('button', { name: m.reading_fix() }));
				},
			],
		];

		/** The page on his version, compared with yours, which `after` can take the place of. */
		async function comparedThen(after = withDashiOnTop()) {
			let changed = false;
			const comparison = heldBack<Answered<'divergence'>>();
			const { kamosu } = renderRecipe(
				onTheirs({
					get_recipe: () => (changed ? hisAfter(after) : marcsRecipe()),
					divergence: () => (changed ? comparison.answer : divergence()),
					set_reading: ({ line_index }) => ({
						line_index,
						reading: { amount: '250', unit: 'g', target: 'starch', lineage_id: null },
						measured: null,
					}),
				}),
				'theirs',
			);
			await compared();
			return {
				sentFor: () =>
					kamosu.calls.filter((call) => call.operation === 'set_reading').map((call) => call.input),
				/**
				 * His recipe has answered and the comparison has not, so the page
				 * still draws the lines of the Version before.
				 */
				async changes() {
					changed = true;
					const asked = kamosu.calls.length;
					answeredOtherwise('get_recipe');
					await vi.waitFor(() =>
						expect(kamosu.calls.slice(asked).map((call) => call.operation)).toContain('divergence'),
					);
					await settled();
				},
				async arrives() {
					comparison.release(after);
					await settled();
				},
			};
		}

		it.each(open)('keeps the box under %s, and sends it for that line', async (text, tap) => {
			const page = await comparedThen();
			await tap();
			await type('250');
			await page.changes();
			expect(lineOfTheBox()).toBe(text);

			await page.arrives();
			expect(screen.getByText('1 l dashi')).toBeInTheDocument();
			expect(lineOfTheBox()).toBe(text);
			expect(amountBox()).toHaveValue('250');
			await fireEvent.click(screen.getByRole('button', { name: m.reading_save() }));
			const line_index = THEIR_INGREDIENTS.findIndex((each) => each.text === text);
			expect(page.sentFor()).toEqual([
				expect.objectContaining({ version_id: 'v_theirs', line_index, amount: '250' }),
			]);
		});

		it.each(open)('closes the box where %s is reworded', async (text, tap) => {
			// Its own copy: the fixtures' lines are shared with every other answer.
			const after = structuredClone(withDashiOnTop());
			const reworded = `${text}, sifted`;
			for (const each of after.theirs.content.ingredients)
				if (each.text === text) each.text = reworded;
			after.ingredients = after.ingredients.map((row) =>
				row.theirs?.text === text ? { ...row, theirs: { ...row.theirs, text: reworded } } : row,
			);
			const page = await comparedThen(after);
			await tap();
			await type('250');
			await page.changes();
			await page.arrives();
			expect(screen.getByText('1 l dashi')).toBeInTheDocument();
			expect(amountBox()).toBeNull();
		});

		it('closes the box where its marked line is taken out', async () => {
			const after = structuredClone(withDashiOnTop());
			const { content, readings, measured } = after.theirs;
			const gone = content.ingredients.findIndex((each) => each.text === '¾ cup potato starch');
			for (const list of [content.ingredients, readings, measured.ingredients])
				list.splice(gone, 1);
			// Yours still has its own starch, and each of his lines below moves up.
			after.ingredients = after.ingredients.map((row) => {
				if (row.mine && row.theirs?.index === gone)
					return { ...row, state: 'only-mine' as const, theirs: null };
				if (!row.theirs || row.theirs.index < gone) return row;
				return { ...row, theirs: { ...row.theirs, index: row.theirs.index - 1 } };
			});
			const page = await comparedThen(after);
			await open[1]![1]();
			await type('250');
			await page.changes();
			await page.arrives();
			expect(screen.getByText('1 l dashi')).toBeInTheDocument();
			expect(screen.queryByText('¾ cup potato starch')).toBeNull();
			expect(amountBox()).toBeNull();
		});

		/** The marked lines whose panel is open, as the page reads them. */
		const panelsOpen = () =>
			[...document.querySelectorAll('li.mark-diff, li.mark-ghost')]
				.filter((row) => within(row as HTMLElement).queryByText(OPEN_PANEL))
				.map((row) => row.querySelector('span.block')?.textContent?.trim());
		const OPEN_PANEL = new RegExp(
			`^(${[m.divergence_your_line(), m.divergence_what_happened()].join('|')})$`,
		);

		it.each([
			['a line both have', '¾ cup potato starch'],
			['a line only he has', '1 tsp gochugaru'],
			['a line he took out', '¼ cup brown sugar'],
			['a Step', 'Let it sit 5 minutes before saucing.'],
		])('keeps %s open when lines come in above it (#972)', async (_, text) => {
			const after = structuredClone(withDashiOnTop());
			after.theirs.content.steps.unshift({ kind: 'step', text: 'Warm the dashi.', photo: null });
			after.theirs.measured.steps.unshift(null);
			after.steps = [
				{
					kind: 'step',
					state: 'only-theirs' as const,
					from_branch_point: false,
					place: { mine: 0, theirs: 0 },
					mine: null,
					theirs: step('Warm the dashi.', 0),
				},
				...after.steps.map((row) => ({
					...row,
					place: { mine: row.place.mine + 1, theirs: row.place.theirs + 1 },
					theirs: row.theirs && { ...row.theirs, index: row.theirs.index + 1 },
				})),
			] as typeof after.steps;
			const page = await comparedThen(after);
			await fireEvent.click(await screen.findByText(text));
			expect(panelsOpen()).toEqual([text]);
			await page.changes();
			await page.arrives();
			expect(screen.getByText('1 l dashi')).toBeInTheDocument();
			expect(panelsOpen()).toEqual([text]);
			// His Steps are numbered from one, and the Ghost of yours takes none.
			expect(
				[...document.querySelectorAll('#method .w-6')].map((each) => each.textContent?.trim()),
			).toEqual(['1', '·', '2', '3']);

			await fireEvent.click(screen.getByText(text));
			expect(panelsOpen()).toEqual([]);
		});

		it('opens nothing in place of a marked line he reworded (#972)', async () => {
			const after = structuredClone(withDashiOnTop());
			const reworded = '¾ cup potato starch, sifted';
			after.theirs.content.ingredients[1]!.text = reworded;
			after.ingredients[1]!.theirs!.text = reworded;
			const page = await comparedThen(after);
			await fireEvent.click(await screen.findByText('¾ cup potato starch'));
			await page.changes();
			await page.arrives();
			expect(screen.getByText(reworded)).toBeInTheDocument();
			expect(panelsOpen()).toEqual([]);
		});

		it('opens nothing where he put back, in other words, a line he had taken out (#972)', async () => {
			const after = structuredClone(withDashiOnTop());
			const sugar = after.ingredients.find((row) => row.mine?.text === '¼ cup brown sugar')!;
			const at = after.theirs.content.ingredients.length;
			after.theirs.content.ingredients.push({ kind: 'ingredient', text: '¼ cup dark sugar' });
			after.theirs.readings.push(null);
			after.theirs.measured.ingredients.push(null);
			Object.assign(sugar, { state: 'changed', theirs: line('¼ cup dark sugar', at) });
			const page = await comparedThen(after);
			await fireEvent.click(await screen.findByText('¼ cup brown sugar'));
			await page.changes();
			await page.arrives();
			expect(screen.getByText('¼ cup dark sugar')).toBeInTheDocument();
			expect(panelsOpen()).toEqual([]);
		});

		it('folds a Component with its method where its line comes to be marked (#972)', async () => {
			const dough = {
				path: [1],
				lineage_id: 'l_dough',
				held: true,
				stopped: false,
				branch_id: 'b_dough',
				title: 'Honey',
				share: 1,
				said: 'Honey, the whole recipe',
				content: {
					...divergence().theirs.content,
					title: 'Honey',
					ingredients: [{ kind: 'ingredient' as const, text: 'Flowers' }],
					steps: [{ kind: 'step' as const, text: 'Ask the bees.', photo: null }],
				},
				readings: [null],
				measured: { ingredients: [null], steps: [null] },
			};
			const his = marcsRecipe();
			his.versions[0]!.components = [dough];
			const comparison = heldBack<Answered<'divergence'>>();
			renderRecipe(onTheirs({ get_recipe: his, divergence: () => comparison.answer }), 'theirs');
			await fireEvent.click(await screen.findByRole('button', { name: dough.said }));
			expect(screen.getByText('Ask the bees.')).toBeInTheDocument();

			// Yours has other honey, and a marked line unfolds nothing (#50).
			const marked = structuredClone(divergence());
			Object.assign(marked.theirs, { components: [dough] });
			Object.assign(marked.ingredients[1]!, {
				state: 'changed',
				mine: line('½ cup honey', 1),
			});
			comparison.release(marked);
			await compared();
			expect(screen.getByText(dough.said)).toBeInTheDocument();
			expect(screen.queryByText('Flowers')).toBeNull();
			expect(screen.queryByText('Ask the bees.')).toBeNull();
		});

		it('keeps a Step’s photograph open when the comparison comes, and where its Step is marked or not (#972)', async () => {
			const words = THEIR_STEPS[0]!.text;
			const photographed = (state: 'same' | 'changed') => {
				const answer = structuredClone(divergence());
				answer.theirs.content.steps[0]!.photo = 'p_fried' as never;
				Object.assign(answer.steps[1]!, {
					state,
					mine: step(state === 'same' ? words : `${words} Turn once.`, 0),
				});
				answer.steps.shift();
				return answer;
			};
			const his = structuredClone(marcsRecipe());
			his.versions[0]!.content.steps[0]!.photo = 'p_fried';
			const first = heldBack<Answered<'divergence'>>();
			let now: () => Answered<'divergence'> | Promise<Answered<'divergence'>> = () => first.answer;
			const { kamosu } = renderRecipe(
				onTheirs({ get_recipe: his, divergence: () => now() }),
				'theirs',
			);
			await fireEvent.click(
				await screen.findByRole('button', { name: m.step_photo_open({ number: 1 }) }),
			);
			const shown = () => screen.queryByRole('dialog')?.querySelector('img')?.getAttribute('src');
			const marked = () => screen.getByText(words).closest('li')!.matches('.mark-diff');
			first.release(photographed('same'));
			await compared();
			expect(marked()).toBe(false);
			expect(shown()).toBe('/api/photographs/p_fried/page');

			now = () => photographed('changed');
			const asked = kamosu.calls.length;
			answeredOtherwise('get_recipe');
			await vi.waitFor(() =>
				expect(kamosu.calls.slice(asked).map((call) => call.operation)).toContain('divergence'),
			);
			await settled();
			expect(marked()).toBe(true);
			expect(shown()).toBe('/api/photographs/p_fried/page');
			await fireEvent.click(screen.getByRole('button', { name: m.photo_close() }));
			expect(shown()).toBeUndefined();
		});

		it('moves a correction already saved with its marked line', async () => {
			const after = withDashiOnTop();
			const starch = { amount: '250', unit: 'g', target: 'starch', lineage_id: null };
			after.theirs.readings[1] = starch;
			const page = await comparedThen(after);
			await open[1]![1]();
			await type('250');
			await fireEvent.click(screen.getByRole('button', { name: m.reading_save() }));
			await screen.findByText('250 g starch');
			await page.changes();
			// Still drawn from the comparison of before, which lacks it (#962).
			expect(screen.getByText('¾ cup potato starch').closest('li')).toHaveTextContent(
				'250 g starch',
			);
			await page.arrives();
			expect(screen.getByText('1 l dashi').closest('li')).not.toHaveTextContent('250 g starch');
			expect(screen.getByText('¾ cup potato starch').closest('li')).toHaveTextContent(
				'250 g starch',
			);
		});

		it.each([
			['as written', undefined],
			['at the amount the address names', { amount: '8', noun: 'servings' }],
		])('shows a correction once it is saved, read %s (#962)', async (_, openAt) => {
			const { kamosu } = renderRecipe(
				onTheirs({
					set_reading: ({ line_index }) => ({
						line_index,
						reading: { amount: '250', unit: 'g', target: 'starch', lineage_id: null },
						measured: 'about 2 cups',
					}),
				}),
				'theirs',
				{ openAt },
			);
			await compared();
			await open[1]![1]();
			await type('250');
			await fireEvent.click(screen.getByRole('button', { name: m.reading_save() }));
			await vi.waitFor(() =>
				expect(kamosu.calls.map((call) => call.operation)).toContain('set_reading'),
			);
			await settled();
			// The comparison takes no amount, so the Core's own line is right here.
			expect(screen.getByText('¾ cup potato starch').closest('li')).toHaveTextContent(
				'about 2 cups',
			);
		});

		it('gives way to a comparison the phone was given since, its clock put back (#981)', async () => {
			const clock = phoneClock();
			const after = withDashiOnTop();
			after.theirs.readings[1] = { amount: '300', unit: 'g', target: 'starch', lineage_id: null };
			const { kamosu } = renderRecipe(
				onTheirs({
					set_reading: ({ line_index }) => ({
						line_index,
						reading: { amount: '250', unit: 'g', target: 'starch', lineage_id: null },
						measured: null,
					}),
				}),
				'theirs',
			);
			countsCorrections(kamosu.client);
			await compared();
			await open[1]![1]();
			await type('250');
			await fireEvent.click(screen.getByRole('button', { name: m.reading_save() }));
			await screen.findByText('250 g starch');

			clock.putBack(HOUR);
			clock.pass(1_000);
			const asked = phonesPlace();
			kamosu.client.divergence = async () =>
				keptCopy('divergence', after as DivergenceOutput, asked);
			answeredOtherwise('get_recipe');
			await screen.findByText('1 l dashi');
			expect(screen.getByText('¾ cup potato starch').closest('li')).toHaveTextContent(
				'300 g starch',
			);
		});

		it('sends the Version of the lines on screen while the comparison is on its way', async () => {
			const page = await comparedThen();
			await page.changes();
			// Opened now, on a line of the Version the comparison was of.
			await open[0]![1]();
			await type('250');
			await fireEvent.click(screen.getByRole('button', { name: m.reading_save() }));
			expect(page.sentFor()).toEqual([
				expect.objectContaining({ version_id: 'v_theirs', line_index: 1, amount: '250' }),
			]);
		});

		it.each(open.map(([text]) => text))(
			'keeps the box under %s, and its words, when the comparison first arrives',
			async (text) => {
				const comparison = heldBack<Answered<'divergence'>>();
				renderRecipe(onTheirs({ divergence: () => comparison.answer }), 'theirs');
				// Not compared yet, so every line is a plain one.
				await fireEvent.click(await screen.findByText(text));
				await type('250');

				comparison.release(withDashiOnTop());
				await compared();
				expect(lineOfTheBox()).toBe(text);
				expect(amountBox()).toHaveValue('250');
			},
		);

		it('keeps the box, and its words, when the marks are put away', async () => {
			await comparedThen();
			await open[1]![1]();
			await type('250');
			await fireEvent.click(screen.getByRole('button', { name: m.divergence_hide() }));
			expect(lineOfTheBox()).toBe('¾ cup potato starch');
			expect(amountBox()).toHaveValue('250');
		});
	});

	it('marks nothing where you have no version of your own to compare with', async () => {
		// Two of other people's versions and none of yours: there is no "how
		// is theirs different from mine" to answer.
		const { kamosu } = renderRecipe(
			onTheirs({
				get_thread: {
					...(forked().get_thread as Record<string, unknown>),
					branches: [
						{ ...MINE_IN_THREAD, cookbook: cookbookLabel('c_luc', ['Luc']), mine: false },
						THEIRS_IN_THREAD,
					],
				} as Answers['get_thread'],
			}),
			'theirs',
		);
		expect(await screen.findByText('This recipe, 2 versions')).toBeInTheDocument();
		expect(screen.getByText('¾ cup potato starch')).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('divergence');
		expect(screen.queryByText(/yours — Chez Marc/)).not.toBeInTheDocument();
	});

	it('keeps a photographed Step’s picture beside it where the Step is marked (#110)', async () => {
		// Marc's first Step is marked, since yours has not got it, so it is
		// drawn by the marked row and not the plain list, and still wears its picture.
		const fried = divergence();
		fried.theirs.content.steps = [{ ...THEIR_STEPS[0], photo: 'p_air' }, THEIR_STEPS[1]];
		renderRecipe(onTheirs({ divergence: fried }), 'theirs');
		await compared();
		const open = await screen.findByRole('button', { name: 'Show the photograph of step 1' });
		expect(open.querySelector('img')).toHaveAttribute('src', '/api/photographs/p_air/card');
		// Your deep-frying Step is a Ghost on his page, and a Ghost is not a
		// Step of the recipe being read: one picture, not two.
		expect(screen.getAllByRole('button', { name: /Show the photograph of step/ })).toHaveLength(1);
	});

	it('shows the Tags only where you write the recipe, never your filing on his', async () => {
		// Tags belong to the Cookbook that writes the recipe (#131, question
		// 3). Marc's version is read with his Cookbook's tags, which here are
		// none, and nobody who does not write it is offered a way to add one.
		const spicy = {
			id: 't_spicy',
			cookbook_id: MY_COOKBOOK.id,
			name: 'spicy',
			language: 'en',
			names: [{ language: 'en', name: 'spicy' }],
			recipes: 14,
			own_recipes: 14,
			// The Core decides this, against the Reading Language (#104).
			language_fallback: false,
		};
		renderRecipe(
			forked({
				list_tags: { tags: [spicy] },
				get_recipe: { ...(forked().get_recipe as GetRecipeOutput), tags: [spicy] },
			}),
		);
		expect(await screen.findByRole('link', { name: /spicy/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Add a tag' })).toBeInTheDocument();
		cleanup();

		renderRecipe(onTheirs(), 'theirs');
		await compared();
		await screen.findByText('¾ cup potato starch');
		expect(screen.queryByRole('link', { name: /spicy/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Add a tag' })).not.toBeInTheDocument();
	});

	it('shows a line of yours his has not got as a Ghost, named, in its own position', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();

		// Your rice vinegar is a Ghost on his recipe, and it says whose it is.
		// A struck-through line with no words beside it would read like
		// something crossed off a shopping list.
		expect(await screen.findByText('1 Tbsp rice vinegar')).toBeInTheDocument();
		expect(screen.getAllByText(/yours, not in Chez Marc’s/i).length).toBeGreaterThan(0);

		// It sits where it sits in yours: after the honey, not at the end.
		const texts = Array.from(document.querySelectorAll('ul li')).map((li) => li.textContent ?? '');
		const honey = texts.findIndex((t) => t.includes('¼ cup honey'));
		const vinegar = texts.findIndex((t) => t.includes('1 Tbsp rice vinegar'));
		expect(vinegar).toBeGreaterThan(honey);
	});

	it('shows an uncertain Pairing as both lines, unjoined, with nothing labelled a guess', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();

		// Your rice vinegar and his gochugaru both arrived after you parted and
		// land in the same part of the sauce. Both are on the page, separately.
		expect(await screen.findByText('1 tsp gochugaru')).toBeInTheDocument();
		expect(screen.getByText('1 Tbsp rice vinegar')).toBeInTheDocument();

		// No hedge of any kind, anywhere on the screen.
		const page = document.body.textContent ?? '';
		for (const hedge of ['probably', 'likely', 'uncertain', 'maybe', 'confidence', '%']) {
			expect(page.toLowerCase()).not.toContain(hedge);
		}
	});

	it('puts the marking away and leaves simply his recipe', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();
		await screen.findByText('1 Tbsp rice vinegar');

		await fireEvent.click(screen.getByRole('button', { name: /Hide them/i }));

		// Every Ghost goes: a Ghost is a line of YOUR recipe, and with the
		// marking away it has no business on his page at all.
		expect(screen.queryByText('1 Tbsp rice vinegar')).not.toBeInTheDocument();
		expect(screen.queryByText(/Chez Marc hasn’t got it/i)).not.toBeInTheDocument();
		// What is left is the list you would shop from, his.
		expect(screen.getByText('¾ cup potato starch')).toBeInTheDocument();
		expect(screen.getByText('1 tsp gochugaru')).toBeInTheDocument();
		expect(screen.getByText(/differences put away/)).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /Show them/i }));
		expect(await screen.findByText('1 Tbsp rice vinegar')).toBeInTheDocument();
	});

	it('carries a line of his into yours unsaved, and saving writes an ordinary Version with prose', async () => {
		const { kamosu } = renderRecipe(onTheirs(SAVED_ONTO_MINE), 'theirs');
		await compared();

		// The offer lives where you would want a line of his recipe: in it.
		await fireEvent.click(await screen.findByText('¾ cup potato starch'));
		await fireEvent.click(screen.getByRole('button', { name: /Write this into mine/i }));

		// It is on your recipe and it is not saved. Nothing has been sent yet.
		expect(screen.getByText(/sitting on your recipe. Not saved/i)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('edit_recipe');

		// It becomes real only when an ordinary Version is saved, and *what
		// changed* is pre-filled as a sentence rather than a pointer at his Branch.
		await fireEvent.click(screen.getByRole('button', { name: /Save a Version/i }));
		const note = screen.getByLabelText(/What changed/i) as HTMLTextAreaElement;
		expect(note.value).toBe('Took ¾ cup potato starch from Chez Marc.');
		expect(note.value).not.toMatch(/branch|version|v_/i);

		await fireEvent.click(
			screen.getAllByRole('button', { name: /^Save a Version$/i }).at(-1) as HTMLElement,
		);

		const saved = kamosu.calls.find((call) => call.operation === 'edit_recipe');
		const input = saved?.input as {
			branch_id: string;
			ingredients: { text: string }[];
			change_note: string;
		};
		// Onto YOUR version, even though his is the page you were reading.
		expect(input.branch_id).toBe('mine');
		// A whole recipe, with his line written in where the Pairing puts it.
		expect(input.ingredients.map((item) => item.text)).toEqual([
			'¾ cup potato starch',
			'¼ cup honey',
			'¼ cup brown sugar',
			'1 Tbsp rice vinegar',
		]);
		expect(input.change_note).toBe('Took ¾ cup potato starch from Chez Marc.');
	});

	/**
	 * The comparison once your ingredients read as `texts`, saved as `head`:
	 * his list stays as it is, and each of his lines yours holds pairs as the same.
	 */
	function nowMine(texts: string[], head: string): DivergenceOutput {
		// Its own copy: the fixtures' lines are shared with every other answer.
		const answer = structuredClone(divergence()) as unknown as DivergenceOutput;
		const row = (mine: number | null, theirs: number | null, state: string, place: number) => ({
			kind: 'ingredient',
			state,
			from_branch_point: theirs !== 2,
			place: { mine: place, theirs: place },
			mine: mine === null ? null : line(texts[mine]!, mine),
			theirs: theirs === null ? null : line(THEIR_INGREDIENTS[theirs]!.text, theirs),
		});
		const rows = texts.map((text, index) => {
			const same = THEIR_INGREDIENTS.findIndex((each) => each.text === text);
			if (same >= 0) return row(index, same, 'same', index);
			return /starch/.test(text)
				? row(index, 0, 'changed', index)
				: row(index, null, 'only-mine', index);
		});
		THEIR_INGREDIENTS.forEach((_, index) => {
			if (!rows.some((each) => each.theirs?.index === index))
				rows.push(row(null, index, 'only-theirs', rows.length));
		});
		answer.ingredients = rows as DivergenceOutput['ingredients'];
		answer.mine.head_version_id = head;
		answer.mine.content.ingredients = texts.map((text) => ({ kind: 'ingredient', text }));
		answer.mine.readings = texts.map(() => null);
		answer.mine.measured.ingredients = texts.map(() => null);
		return answer;
	}
	/** Tap one of his lines and carry it across. */
	async function carryOver(text: string, act: RegExp = /Write this into mine/i) {
		await fireEvent.click(await screen.findByText(text));
		await fireEvent.click(screen.getByRole('button', { name: act }));
	}
	/** Open the save sheet and save. */
	async function saveCarried() {
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		const sheet = within(await screen.findByRole('dialog', { name: 'Save a Version' }));
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));
	}
	type Sent = { change_note?: string; base_version_id?: string; ingredients: { text: string }[] };
	const sent = (kamosu: ReturnType<typeof standIn>) =>
		kamosu.calls
			.filter((call) => call.operation === 'edit_recipe')
			.map((call) => call.input as Sent);
	const texts = (input: Sent | undefined) => input?.ingredients.map((each) => each.text);
	/** A recipe that is really saved: each save becomes the comparison's `mine`. */
	function savedForReal() {
		let mine = MY_INGREDIENTS.map((each) => each.text);
		let saves = 0;
		return {
			/** A save made on another device. */
			elsewhere(to: string[]) {
				mine = to;
				saves += 1;
			},
			answers: {
				divergence: () => nowMine(mine, saves === 0 ? 'v_mine' : `v_mine_${saves}`),
				edit_recipe: (input) => {
					mine = input.ingredients!.map((each) => each.text);
					saves += 1;
					return {
						...(SAVED_ONTO_MINE.edit_recipe as object),
						version_id: `v_mine_${saves}`,
					} as never;
				},
			} as Answers,
		};
	}
	const STARCH = '1 cup potato starch (or corn starch)';
	const CHANGED = /One of the two recipes changed, so nothing is saved yet/;

	it('keeps the line the first save carried when a second is saved (#928)', async () => {
		const { answers } = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(answers), 'theirs');
		await compared();

		await carryOver('¾ cup potato starch');
		await saveCarried();
		await screen.findByText(/Those lines are part of your recipe now/);

		// The marks follow: his starch is yours now, so it is not one of them.
		await vi.waitFor(() =>
			expect(screen.getByText('¾ cup potato starch').closest('li')).not.toHaveTextContent(
				/yours|Marc/i,
			),
		);
		await carryOver('1 tsp gochugaru');
		await saveCarried();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(2));

		expect(texts(sent(kamosu)[1])).toEqual([
			'¾ cup potato starch',
			'¼ cup honey',
			'¼ cup brown sugar',
			'1 Tbsp rice vinegar',
			'1 tsp gochugaru',
		]);
	});

	it('leaves what is open on its own line when a save stops on a recipe that changed (#972)', async () => {
		const real = savedForReal();
		renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¾ cup potato starch');
		await fireEvent.click(screen.getByText('1 Tbsp rice vinegar'));
		real.elsewhere([
			'2 cloves garlic',
			'2 cups potato starch',
			'¼ cup honey',
			'1 Tbsp rice vinegar',
		]);
		await saveCarried();
		await screen.findByText(CHANGED);

		const open = (text: string) =>
			screen.getByText(text, { selector: '.text-line' }).closest('li')!.children.length > 1;
		expect(open('¾ cup potato starch')).toBe(true);
		expect(open('1 Tbsp rice vinegar')).toBe(true);
		expect(open('2 cloves garlic')).toBe(false);
		expect(open('1 tsp gochugaru')).toBe(false);
	});

	it('leaves an open corrector as it is when a save stops on a recipe that changed (#960)', async () => {
		const real = savedForReal();
		renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¾ cup potato starch');
		await fireEvent.click(screen.getByText('¼ cup honey'));
		await fireEvent.input(await screen.findByLabelText(m.reading_amount()), {
			target: { value: '250' },
		});
		real.elsewhere(['2 cups potato starch', '¼ cup honey', '1 Tbsp rice vinegar']);
		await saveCarried();
		await screen.findByText(CHANGED);
		const amount = screen.getByLabelText(m.reading_amount());
		expect(amount).toHaveValue('250');
		expect(amount.closest('li')).toHaveTextContent('¼ cup honey');
	});

	it('leaves a change made elsewhere in your recipe, and saves the chosen line onto it (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('1 tsp gochugaru');

		// Another device adds a line above, takes one out, and rewords a third.
		real.elsewhere([
			'2 cloves garlic',
			'2 cups potato starch',
			'¼ cup honey',
			'1 Tbsp rice vinegar',
		]);
		await saveCarried();
		await screen.findByText(/Those lines are part of your recipe now/);

		expect(sent(kamosu)).toHaveLength(1);
		expect(texts(sent(kamosu)[0])).toEqual([
			'2 cloves garlic',
			'2 cups potato starch',
			'¼ cup honey',
			'1 Tbsp rice vinegar',
			'1 tsp gochugaru',
		]);
		// Saved from the Version it was built on, so it folds into no other's.
		expect(sent(kamosu)[0]?.base_version_id).toBe('v_mine_1');
	});

	it('asks before replacing a line of yours that changed elsewhere (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¾ cup potato starch');
		await carryOver('1 tsp gochugaru');

		real.elsewhere(['2 cups potato starch', '¼ cup honey']);
		await saveCarried();

		expect(await screen.findByRole('alert')).toHaveTextContent(CHANGED);
		expect(sent(kamosu)).toHaveLength(0);
		// What it would replace is on the page, and both lines are still chosen.
		expect(screen.getByText('2 cups potato starch')).toBeInTheDocument();
		expect(screen.getByText(/2 lines from Chez Marc/)).toBeInTheDocument();

		await saveCarried();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));
		expect(texts(sent(kamosu)[0])).toEqual([
			'¾ cup potato starch',
			'¼ cup honey',
			'1 tsp gochugaru',
		]);
		expect(screen.queryByText(CHANGED)).toBeNull();
	});

	it('shows the line it would replace where the marks were put away, and keeps the note typed (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¾ cup potato starch');
		await fireEvent.click(screen.getByRole('button', { name: /Hide/i }));

		real.elsewhere(['2 cups potato starch', '¼ cup honey']);
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		await fireEvent.input(screen.getByLabelText(/What changed/i), {
			target: { value: 'Less starch, as Marc does' },
		});
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
		);
		expect(await screen.findByRole('alert')).toHaveTextContent(CHANGED);
		expect(screen.getByText('2 cups potato starch')).toBeInTheDocument();

		await saveCarried();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));
		expect(sent(kamosu)[0]?.change_note).toBe('Less starch, as Marc does');
	});

	it('names a chosen line that is no longer there, and still carries the others (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¼ cup brown sugar', /Take it out of mine as well/i);
		await carryOver('1 tsp gochugaru');

		real.elsewhere([STARCH, '¼ cup honey', '¼ cup dark sugar']);
		await saveCarried();

		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent(CHANGED);
		expect(said).toHaveTextContent('so no longer chosen: ¼ cup brown sugar.');
		expect(said).toHaveTextContent('Check the lines you chose, then save again.');
		expect(sent(kamosu)).toHaveLength(0);

		await saveCarried();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));
		expect(texts(sent(kamosu)[0])).toEqual([
			STARCH,
			'¼ cup honey',
			'¼ cup dark sugar',
			'1 tsp gochugaru',
		]);
		expect(sent(kamosu)[0]?.change_note).toBe('Took 1 tsp gochugaru from Chez Marc.');
	});

	it('says so in the bar where no chosen line is left, with nothing to save (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¼ cup brown sugar', /Take it out of mine as well/i);

		real.elsewhere([STARCH, '¼ cup honey', '¼ cup dark sugar', '1 Tbsp rice vinegar']);
		await saveCarried();

		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent('so no longer chosen: ¼ cup brown sugar.');
		expect(said).not.toHaveTextContent('save again');
		expect(screen.queryByRole('button', { name: 'Save a Version' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(screen.queryByRole('alert')).toBeNull();
		expect(sent(kamosu)).toHaveLength(0);
	});

	it('asks again where he reworded the line you chose (#928)', async () => {
		const real = savedForReal();
		const answer = nowMine(
			MY_INGREDIENTS.map((each) => each.text),
			'v_mine',
		);
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('1 tsp gochugaru');

		answer.theirs.head_version_id = 'v_theirs_1';
		answer.theirs.content.ingredients[2]!.text = '2 tsp gochugaru';
		answer.ingredients.at(-1)!.theirs!.text = '2 tsp gochugaru';
		kamosu.answer('divergence', answer);
		await saveCarried();

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'so no longer chosen: 1 tsp gochugaru.',
		);
		expect(screen.getByText('2 tsp gochugaru')).toBeInTheDocument();
		expect(sent(kamosu)).toHaveLength(0);
	});

	it('saves nothing from a comparison the phone kept, the server having failed (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('1 tsp gochugaru');

		// The service worker hands over its copy where the server went wrong.
		kamosu.client.divergence = async () =>
			keptCopy('divergence', divergence() as DivergenceOutput, 1);
		await saveCarried();

		expect(await screen.findByRole('alert')).toHaveTextContent('That could not be saved.');
		expect(sent(kamosu)).toHaveLength(0);
		// Said in the sheet, which is still open with the line still chosen.
		expect(screen.getByRole('dialog', { name: 'Save a Version' })).toContainElement(
			screen.getByRole('alert'),
		);

		// Pressed again, the old failure goes while the new save is on its way.
		kamosu.client.divergence = () => new Promise(() => {});
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
		);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('forgets the note typed for a line put back since (#928)', async () => {
		const real = savedForReal();
		renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¾ cup potato starch');
		real.elsewhere(['2 cups potato starch', '¼ cup honey']);
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		await fireEvent.input(screen.getByLabelText(/What changed/i), {
			target: { value: 'Less starch, as Marc does' },
		});
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
		);
		await screen.findByRole('alert');

		const row = screen.getByText('¾ cup potato starch').closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: /Put mine back/i }));
		await fireEvent.click(screen.getByText('¾ cup potato starch'));
		await carryOver('1 tsp gochugaru');
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		expect(screen.getByLabelText(/What changed/i)).toHaveValue(
			'Took 1 tsp gochugaru from Chez Marc.',
		);
	});

	it('saves nothing twice where another device already wrote the line in (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('1 tsp gochugaru');

		real.elsewhere([STARCH, '¼ cup honey', '1 tsp gochugaru']);
		await saveCarried();

		await screen.findByText(/Those lines are part of your recipe now/);
		expect(sent(kamosu)).toHaveLength(0);
	});

	it('says in History only what the save wrote (#928)', async () => {
		const real = savedForReal();
		const { kamosu } = renderRecipe(onTheirs(real.answers), 'theirs');
		await compared();
		await carryOver('¾ cup potato starch');
		await carryOver('1 tsp gochugaru');

		real.elsewhere([STARCH, '¼ cup honey', '1 tsp gochugaru']);
		await saveCarried();

		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));
		expect(sent(kamosu)[0]?.change_note).toBe('Took ¾ cup potato starch from Chez Marc.');
	});

	/** Press Save, and hold the read before it until `release`. */
	async function heldSave() {
		const real = savedForReal();
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		let asks = 0;
		const read = real.answers.divergence as () => DivergenceOutput;
		const page = renderRecipe(
			onTheirs({
				...real.answers,
				divergence: async () => {
					asks += 1;
					if (asks > 1) await held;
					return read();
				},
			}),
			'theirs',
		);
		await compared();
		await carryOver('1 tsp gochugaru');
		// Another device puts a line at the top and takes one out.
		real.elsewhere(['2 cloves garlic', STARCH, '¼ cup honey', '1 Tbsp rice vinegar']);
		await saveCarried();
		await vi.waitFor(() => expect(asks).toBe(2));
		return { ...page, release };
	}
	/** What that save has to send, whatever became of the page. */
	const WHOLE = [
		'2 cloves garlic',
		STARCH,
		'¼ cup honey',
		'1 Tbsp rice vinegar',
		'1 tsp gochugaru',
	];

	it('keeps the sheet up, busy, until the save has landed (#928)', async () => {
		const { kamosu, release } = await heldSave();
		const sheet = within(screen.getByRole('dialog', { name: 'Save a Version' }));
		expect(sheet.getByRole('button', { name: 'Saving…' })).toHaveAttribute('aria-busy', 'true');
		await fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
		expect(screen.getByRole('dialog', { name: 'Save a Version' })).toBeInTheDocument();
		release();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));
	});

	it('finishes a save the page was moved away from, and lays nothing on the next recipe (#928)', async () => {
		const { kamosu, goTo, release } = await heldSave();
		await goTo('mine');
		release();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));

		expect(sent(kamosu)[0]).toMatchObject({ branch_id: 'mine' });
		expect(texts(sent(kamosu)[0])).toEqual(WHOLE);
		await tick();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByText(/Those lines are part of your recipe now/)).toBeNull();
		expect(screen.queryByText(/you and Chez Marc don’t share/)).toBeNull();
	});

	it('sends the right lines where the screen was left before the save went (#928)', async () => {
		const { kamosu, release } = await heldSave();
		cleanup();
		release();
		await vi.waitFor(() => expect(sent(kamosu)).toHaveLength(1));
		expect(texts(sent(kamosu)[0])).toEqual(WHOLE);
	});

	describe('a save that answers after the page moved to another recipe (#930)', () => {
		const LANDED = SAVED_ONTO_MINE.edit_recipe as Answered<'edit_recipe'>;

		/** `answer` as another version of the dish has it, or another recipe of yours. */
		const onBranch = (branch_id: string, answer: GetRecipeOutput): GetRecipeOutput => ({
			...answer,
			branch_id,
		});
		/**
		 * A line carried from Marc's version and its save sent, then held until
		 * `answer`. `hers` is a third version of the dish, with his words.
		 */
		async function savedAndWaiting() {
			let answer!: (said: Answered<'edit_recipe'>) => void;
			let landed = false;
			const held = new Promise<Answered<'edit_recipe'>>((resolve) => (answer = resolve));
			const thread = forked().get_thread as GetThreadOutput;
			const page = renderRecipe(
				onTheirs({
					get_recipe: ({ branch_id }) =>
						branch_id === 'theirs' || branch_id === 'hers'
							? onBranch(branch_id, marcsRecipe())
							: onBranch(branch_id, forked().get_recipe as GetRecipeOutput),
					get_thread: ({ branch_id }) =>
						branch_id === 'another'
							? {
									...thread,
									branches: [{ ...MINE_IN_THREAD, branch_id: 'another' }],
									versions: [occurrenceOf('another', 1, 'v_another', null)],
								}
							: {
									...thread,
									branches: [...thread.branches, { ...THEIRS_IN_THREAD, branch_id: 'hers' }],
									versions: [
										...thread.versions,
										occurrenceOf('hers', 1, 'v_root', null),
										occurrenceOf('hers', 2, 'v_theirs', 'v_root'),
									],
								},
					divergence: ({ other_branch_id }) => {
						const both = landed
							? nowMine([...MY_INGREDIENTS.map((each) => each.text), '1 tsp gochugaru'], 'v_new')
							: divergence();
						return { ...both, theirs: { ...both.theirs, branch_id: other_branch_id } };
					},
					edit_recipe: () => held,
					// Asked for in passing. Unanswered, Kamosu's own mistake is said first.
					note_recipe_opened: { lineage_id: 'l_1', opened_at: '2026-09-22T00:00:00Z' },
					shopping_basis: { refuse: 'not_found' },
					get_shopping_list: { chosen: [], rows: [] },
				}),
				'theirs',
			);
			await compared();
			await carryOver('1 tsp gochugaru');
			await saveCarried();
			await vi.waitFor(() => expect(sent(page.kamosu)).toHaveLength(1));
			return {
				...page,
				reads: () => page.kamosu.calls.filter((call) => call.operation === 'get_recipe').length,
				answer: async (said: Answered<'edit_recipe'>) => {
					landed = said === LANDED;
					answer(said);
					// Time for the page to do what it would with it.
					await new Promise((resolve) => setTimeout(resolve, 0));
					await tick();
				},
			};
		}
		it.each([
			['landed', LANDED],
			['failed', { refuse: 'internal' } as Answered<'edit_recipe'>],
		])('says nothing there, and keeps what was carried there, where it %s', async (_, said) => {
			const { goTo, answer } = await savedAndWaiting();
			await goTo('hers');
			await compared();
			await carryOver('¾ cup potato starch');
			await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));

			await answer(said);

			expect(screen.queryByText(/Those lines are part of your recipe now/)).toBeNull();
			// A failure is on the card that names your recipe, and nowhere else (#945).
			const cards = screen.queryAllByRole('alert', { name: /^Your changes were not kept in / });
			expect(cards).toHaveLength(said === LANDED ? 0 : 1);
			const failures = screen.queryAllByText('That could not be saved.');
			expect(failures.filter((each) => !cards[0]?.contains(each))).toEqual([]);
			expect(screen.getByText(/One line from Chez Marc/)).toBeInTheDocument();
			expect(screen.getByRole('dialog', { name: 'Save a Version' })).toBeInTheDocument();
		});

		it('leaves a corrector open there, and does not read that recipe again', async () => {
			const { goTo, answer, reads } = await savedAndWaiting();
			await goTo('another');
			await fireEvent.click(await screen.findByText('¼ cup brown sugar'));
			await fireEvent.input(screen.getByLabelText(/What it is/i), {
				target: { value: 'muscovado' },
			});
			const before = reads();

			await answer(LANDED);

			expect(screen.getByLabelText(/What it is/i)).toHaveValue('muscovado');
			expect(reads()).toBe(before);
		});

		it('marks the line as yours on another version compared with the recipe it landed on', async () => {
			const { goTo, answer } = await savedAndWaiting();
			await goTo('hers');
			await compared();
			await carryOver('¾ cup potato starch');
			const saved = () => screen.getByText('1 tsp gochugaru').closest('li');
			expect(saved()).toHaveTextContent(/yours/i);

			await answer(LANDED);

			await vi.waitFor(() => expect(saved()).not.toHaveTextContent(/yours|Marc/i));
			expect(screen.getByText(/One line from Chez Marc/)).toBeInTheDocument();
		});

		it('reads the recipe it landed on again, where that is the one on the page', async () => {
			const { goTo, answer, reads } = await savedAndWaiting();
			await goTo('mine');
			await screen.findByText('¼ cup brown sugar');
			const before = reads();

			await answer(LANDED);

			expect(reads()).toBe(before + 1);
			expect(screen.queryByText(/Those lines are part of your recipe now/)).toBeNull();
		});
	});

	it('leaves a save sheet left open behind, on the next version too (#930)', async () => {
		const { goTo } = renderRecipe(onTheirs(), 'theirs');
		await compared();
		await carryOver('1 tsp gochugaru');
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		expect(screen.getByRole('dialog', { name: 'Save a Version' })).toBeInTheDocument();

		await goTo('mine');
		await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await goTo('theirs');
		await compared();

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByText(/One line from Chez Marc/)).toBeNull();
	});

	it('draws a Step he moved where he put it, says where yours has it, and saves yours in your order (#337)', async () => {
		const [a, b, c] = ['Marinate the chicken.', 'Coat it in starch.', 'Make the sauce.'];
		const answers = onTheirs(SAVED_ONTO_MINE);
		const d = (answers as Record<string, unknown>).divergence as DivergenceOutput;
		d.mine.content.steps = [a, b, c].map((text) => ({ kind: 'step' as const, text, photo: null }));
		d.theirs.content.steps = [c, a, b].map((text) => ({
			kind: 'step' as const,
			text,
			photo: null,
		}));
		d.steps = [
			{
				kind: 'step',
				state: 'same' as const,
				from_branch_point: true,
				place: { mine: 0, theirs: 1 },
				mine: step(a, 0),
				theirs: step(a, 1),
			},
			{
				kind: 'step',
				state: 'same' as const,
				from_branch_point: true,
				place: { mine: 1, theirs: 2 },
				mine: step(b, 1),
				theirs: step(b, 2),
			},
			{
				kind: 'step',
				state: 'moved' as const,
				from_branch_point: true,
				place: { mine: 2, theirs: 0 },
				mine: step(c, 2),
				theirs: step(c, 0),
			},
		];
		const { kamosu } = renderRecipe(answers, 'theirs');
		await compared();

		// His page reads his order, with the moved Step his first.
		const method = (await screen.findByText(c)).closest('ol') as HTMLElement;
		const order = [a, b, c].sort(
			(x, y) => method.textContent!.indexOf(x) - method.textContent!.indexOf(y),
		);
		expect(order).toEqual([c, a, b]);
		const moved = screen.getByText(c).closest('li') as HTMLElement;
		expect(moved).toHaveTextContent('yours has this as step 3');
		expect(moved).toHaveTextContent(/^1/);

		// The same words: there is nothing to carry.
		await fireEvent.click(screen.getByText(c));
		expect(
			screen.getByText(
				'The words are the same in both. Only the place differs: yours has this as step 3.',
			),
		).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Write this into mine/i })).toBeNull();

		// Carrying another line across leaves your own Steps in your order.
		await fireEvent.click(await screen.findByText('¾ cup potato starch'));
		await fireEvent.click(screen.getByRole('button', { name: /Write this into mine/i }));
		await fireEvent.click(screen.getByRole('button', { name: /Save a Version/i }));
		await fireEvent.click(
			screen.getAllByRole('button', { name: /^Save a Version$/i }).at(-1) as HTMLElement,
		);
		const saved = kamosu.calls.find((call) => call.operation === 'edit_recipe');
		expect((saved?.input as { steps: { text: string }[] }).steps.map((s) => s.text)).toEqual([
			a,
			b,
			c,
		]);
	});

	it('says an Ingredient Line he moved is higher up or lower down in yours (#337)', async () => {
		const answers = onTheirs();
		const d = (answers as Record<string, unknown>).divergence as DivergenceOutput;
		// His honey sits above his starch; yours sits below yours.
		d.theirs.content.ingredients = [
			THEIR_INGREDIENTS[1],
			THEIR_INGREDIENTS[0],
			THEIR_INGREDIENTS[2],
		];
		d.ingredients[0].place = { mine: 0, theirs: 1 };
		d.ingredients[0].theirs = line('¾ cup potato starch', 1);
		d.ingredients[1] = {
			...d.ingredients[1],
			state: 'moved' as const,
			place: { mine: 1, theirs: 0 },
			theirs: line('¼ cup honey', 0),
		};
		renderRecipe(answers, 'theirs');
		await compared();

		const honey = (await screen.findByText('¼ cup honey')).closest('li') as HTMLElement;
		expect(honey).toHaveTextContent('lower down in yours');
		const list = honey.closest('ul') as HTMLElement;
		expect(list.textContent!.indexOf('¼ cup honey')).toBeLessThan(
			list.textContent!.indexOf('¾ cup potato starch'),
		);
	});

	it('takes a line out of yours as he did, from his page', async () => {
		const { kamosu } = renderRecipe(onTheirs(SAVED_ONTO_MINE), 'theirs');
		await compared();

		// Your brown sugar, which he took out: the Ghost offers the removal.
		await fireEvent.click(await screen.findByText('¼ cup brown sugar'));
		await fireEvent.click(screen.getByRole('button', { name: /Take it out of mine as well/i }));
		await fireEvent.click(screen.getByRole('button', { name: /Save a Version/i }));
		await fireEvent.click(
			screen.getAllByRole('button', { name: /^Save a Version$/i }).at(-1) as HTMLElement,
		);

		const saved = kamosu.calls.find((call) => call.operation === 'edit_recipe');
		const input = saved?.input as { branch_id: string; ingredients: { text: string }[] };
		expect(input.branch_id).toBe('mine');
		expect(input.ingredients.map((item) => item.text)).not.toContain('¼ cup brown sugar');
	});

	it('sends the two lists alone, so the recipe keeps every other field (#72, #967)', async () => {
		// `edit_recipe` keeps what it is not sent, the nutrition figure among
		// it, and a title stored before titles had a limit could not be sent.
		const answers = onTheirs(SAVED_ONTO_MINE);
		const d = (answers as Record<string, unknown>).divergence as ReturnType<typeof divergence>;
		d.mine.content.nutrition = { calories: 308, basis: 'per_serving' };
		const { kamosu } = renderRecipe(answers, 'theirs');
		await compared();

		await fireEvent.click(await screen.findByText('¾ cup potato starch'));
		await fireEvent.click(screen.getByRole('button', { name: /Write this into mine/i }));
		await fireEvent.click(screen.getByRole('button', { name: /Save a Version/i }));
		await fireEvent.click(
			screen.getAllByRole('button', { name: /^Save a Version$/i }).at(-1) as HTMLElement,
		);

		const saved = kamosu.calls.find((call) => call.operation === 'edit_recipe');
		expect(Object.keys(saved!.input as object).sort()).toEqual([
			'base_version_id',
			'branch_id',
			'change_note',
			'ingredients',
			'steps',
		]);
	});

	it('marks a single value the two versions do not agree on, with what yours says', async () => {
		// ADR 0019: "The marking covers the whole recipe, not only the two lists.
		// Title, Yield, Prep Time, Cook Time and Source are single values."
		// On his page his values are the page; the mark is what YOURS has.
		const answers = onTheirs();
		const d = (answers as Record<string, unknown>).divergence as ReturnType<typeof divergence>;
		d.fields.title = { same: false, mine: 'Korean Fried Chicken', theirs: 'KFC, air fryer' };
		d.fields.cook_time_minutes = { same: false, mine: 30, theirs: 22 };
		d.theirs.content.title = 'KFC, air fryer';
		d.theirs.content.cook_time_minutes = 22;
		renderRecipe(answers, 'theirs');
		await compared();

		expect(await screen.findByText(/Korean Fried Chicken/)).toBeInTheDocument();
		// Chez Marc has 22, not 30: a mark naming him beside your value says
		// something false about his recipe.
		expect(screen.queryByText(/Chez Marc has 30/)).not.toBeInTheDocument();
		expect(screen.getByText('Yours: Korean Fried Chicken')).toBeInTheDocument();
		// A time reads with its unit, as it does in the strip (#175).
		expect(screen.getByText('Yours: 30 min')).toBeInTheDocument();
		expect(screen.queryByText(/Chez Marc has Korean Fried Chicken/)).not.toBeInTheDocument();
	});

	/**
	 * #72 gave `divergence` a `fields.nutrition` and nothing read it, so two
	 * Branches disagreeing about the figure said nothing at all. The mark goes
	 * with the figure, at the foot of the Ingredients, rather than with the
	 * marks at the top: the figure is there, so what the other version says
	 * about it belongs there too (#84).
	 */
	it('marks the figure the two versions do not agree on, beside the figure', async () => {
		const answers = onTheirs();
		const d = (answers as Record<string, unknown>).divergence as ReturnType<typeof divergence>;
		d.mine.content.nutrition = { calories: 308, basis: 'per_serving' };
		d.theirs.content.nutrition = { calories: 420, basis: 'per_serving' };
		d.fields.nutrition = {
			same: false,
			mine: { calories: 308, basis: 'per_serving' },
			theirs: { calories: 420, basis: 'per_serving' },
		};
		renderRecipe(answers, 'theirs');
		await compared();

		const mark = await screen.findByText('Yours: 308 kcal a serving');
		// Beside the figure it is about, not up with the Title and the Yield.
		expect(
			mark.compareDocumentPosition(screen.getByText('420 kcal a serving')) &
				Node.DOCUMENT_POSITION_PRECEDING,
		).toBeTruthy();
	});

	it('says so when your version carries no figure where his does', async () => {
		const answers = onTheirs();
		const d = (answers as Record<string, unknown>).divergence as ReturnType<typeof divergence>;
		d.theirs.content.nutrition = { calories: 420, basis: 'per_serving' };
		d.fields.nutrition = {
			same: false,
			mine: null,
			theirs: { calories: 420, basis: 'per_serving' },
		};
		renderRecipe(answers, 'theirs');
		await compared();

		expect(await screen.findByText('Yours: nothing')).toBeInTheDocument();
	});

	it('names every version in the strip when there are three', async () => {
		renderRecipe(
			forked({
				get_thread: {
					lineage_id: 'l_1',
					read_mark: 'm_1',
					title: 'Tteokbokki',
					branches: [
						MINE_IN_THREAD,
						THEIRS_IN_THREAD,
						threadBranch('camille', {
							cookbook: cookbookLabel('c_camille', ['Camille']),
							mine: false,
						}),
					],
					// All three parted from the same root, which is what makes
					// them versions of one recipe rather than unrelated recipes.
					versions: ['mine', 'theirs', 'camille'].flatMap((id) => [
						occurrenceOf(id, 1, 'v_root', null),
						occurrenceOf(id, 2, `v_${id}`, 'v_root'),
					]),
					attempts: [],
				},
			}),
		);

		// ADR 0014's switch was for two. Three or four versions of one dish is
		// ordinary under ADR 0041, so every one is a chip.
		expect(await screen.findByText('This recipe, 3 versions')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: /Camille’s/ })).toHaveAttribute(
			'href',
			'/recipes/camille',
		);
		expect(screen.getByRole('link', { name: /Chez Marc/ })).toHaveAttribute(
			'href',
			'/recipes/theirs',
		);
	});

	it('names Marc on a Ghost, and never you', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();
		await screen.findByText('¾ cup potato starch');

		// Your brown sugar, which HE took out. Reading his recipe does not make
		// you him, so the name on the mark is still his. Naming whichever
		// version you were not on once put "Maison Batterman took it out" on
		// your own line.
		expect(screen.getAllByText(/yours, Chez Marc took it out/i).length).toBeGreaterThan(0);
		expect(screen.queryByText(/Maison Batterman took it out/i)).not.toBeInTheDocument();
		// And his own changed line reads as not yours, not as "not Chez Marc's".
		expect(screen.getAllByText(/^not yours$/i).length).toBeGreaterThan(0);
	});

	it('offers no way to take a whole version at once', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();
		await screen.findByText('¾ cup potato starch');

		// The absence is the decision (ADR 0014): taking every line one at a
		// time is a person making a recipe; one button doing it is a merge.
		for (const label of [/take all/i, /take everything/i, /accept all/i, /merge/i]) {
			expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
		}
	});

	it('reads a recipe on its own when there is no second version', async () => {
		renderRecipe(
			forked({
				get_thread: {
					lineage_id: 'l_1',
					read_mark: 'm_1',
					title: 'Tteokbokki',
					branches: [MINE_IN_THREAD],
					versions: [],
					attempts: [],
				},
			}),
		);

		expect(await screen.findByText('1 cup potato starch (or corn starch)')).toBeInTheDocument();
		// No strip, because there is nowhere else to go.
		expect(screen.queryByText(/This recipe, \d+ versions/)).not.toBeInTheDocument();
		expect(screen.queryByText('1 tsp gochugaru')).not.toBeInTheDocument();
	});

	it('shows your own recipe, unmarked, once you walk back to it from his', async () => {
		// The screen is reused from one recipe to the next rather than remade,
		// so walking along the strip must not carry his page's comparison onto yours.
		const kamosu = standIn({
			list_attempts: { attempts: [] },
			get_recipe_job: { job: null },
			can_read_recipe_again: NOT_READ_AGAIN,
			...onTheirs(),
		});
		const { rerender } = render(RecipeTestHarness, {
			props: { client: kamosu.client, branchId: 'theirs' },
		});
		expect(await screen.findByText('1 Tbsp rice vinegar')).toBeInTheDocument();

		kamosu.answer('get_recipe', forked().get_recipe as GetRecipeOutput);
		await rerender({ client: kamosu.client, branchId: 'mine' });

		expect(await screen.findByText(/Tap another version to read it/)).toBeInTheDocument();
		expect(await screen.findByText('1 cup potato starch (or corn starch)')).toBeInTheDocument();
		expect(screen.queryByText('1 tsp gochugaru')).not.toBeInTheDocument();
		expect(screen.queryByText(/yours — Chez Marc/)).not.toBeInTheDocument();
	});
});

/**
 * Finishing a cook (#59) reaches the recipe as the Cooked section: how often,
 * when last, and each Person's most recent verdict by name.
 */
describe('the Cooked section', () => {
	const cooked = (extra: Partial<{ count: number; last_cooked_at: string | null }> = {}) =>
		forked({
			get_recipe: {
				...(forked().get_recipe as Record<string, unknown>),
				cooked: {
					count: 7,
					last_cooked_at: '2026-08-14T18:30:00Z',
					ratings: [
						{
							person_id: 'p_stephane',
							name: 'Stéphane',
							rating: 'again' as const,
							at: '2026-08-14T18:30:00Z',
							given_on: 'newest' as const,
							version_id: null,
						},
						{
							person_id: 'p_marie',
							name: 'Marie',
							rating: 'tweak' as const,
							at: '2026-08-02T19:00:00Z',
							given_on: 'older' as const,
							version_id: 'v_older',
						},
						{
							person_id: 'p_camille',
							name: 'Camille',
							rating: 'no' as const,
							at: '2026-07-20T19:00:00Z',
							given_on: 'older' as const,
							version_id: null,
						},
						{
							person_id: 'p_bruno',
							name: 'Bruno',
							rating: 'no' as const,
							at: '2026-07-11T19:00:00Z',
							given_on: 'another' as const,
							version_id: null,
						},
					],
					...extra,
				},
			},
		} as Answers);

	it('shows each Person’s own verdict beside their name, and never a score', async () => {
		renderRecipe(cooked());

		expect(await screen.findByText('Stéphane')).toBeInTheDocument();
		// Said whole beside the name, never one word that reads as a label (#649).
		expect(screen.getByText('Would cook again')).toBeInTheDocument();
		expect(screen.getByText('Marie')).toBeInTheDocument();
		expect(screen.getByText('Would change something')).toBeInTheDocument();

		// ADR 0015: no average, mean or aggregate anywhere on the page — and no
		// stars either, which is what a five-point scale would have left behind.
		expect(screen.queryByText(/average/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/★/)).not.toBeInTheDocument();
		expect(screen.queryByText(/out of 5/i)).not.toBeInTheDocument();
	});

	// #229, the quiet mark of ADR 0005: a verdict on the recipe as it was must
	// not read as a verdict on the recipe as it stands.
	it('marks a verdict given on an older version in the words History uses (#652), and leaves one on the newest bare', async () => {
		renderRecipe(cooked());
		const row = async (name: string) => (await screen.findByText(name)).closest('li')!;

		expect(within(await row('Stéphane')).queryByText('cooked from an older version')).toBeNull();
		expect(within(await row('Stéphane')).queryByRole('link')).toBeNull();

		// Where the recipe still carries that Version, the mark opens it.
		const kept = within(await row('Marie')).getByRole('link', {
			name: 'cooked from an older version',
		});
		expect(kept).toHaveAttribute('href', '/recipes/mine/versions/v_older');
		expect(within(await row('Marie')).getByText('Would change something')).toBeInTheDocument();

		// Where a later save folded it away there is no such page, so the mark
		// is still there and opens the Thread.
		const folded = within(await row('Camille')).getByRole('link', {
			name: 'cooked from an older version',
		});
		expect(folded).toHaveAttribute('href', '/recipes/mine/thread');

		// A verdict on a variation or a Translation is not an older state of
		// this recipe, and is not called one.
		expect(within(await row('Bruno')).queryByText('cooked from an older version')).toBeNull();
		const sibling = within(await row('Bruno')).getByRole('link', {
			name: 'cooked from another version',
		});
		expect(sibling).toHaveAttribute('href', '/recipes/mine/thread');
	});

	it('says how many times and when last, counting every cooking', async () => {
		renderRecipe(cooked());
		expect(await screen.findByText(/Cooked 7 times/)).toBeInTheDocument();
	});

	it('says plainly that a recipe has never been cooked rather than showing an empty list', async () => {
		renderRecipe(cooked({ count: 0, last_cooked_at: null }));

		expect(await screen.findByText('Not cooked yet.')).toBeInTheDocument();
		expect(screen.queryByText('Would cook again')).not.toBeInTheDocument();
	});
});

/**
 * The way into the Thread (#133). Behind More since #649, saying what tapping
 * it does, *See older versions*, rather than the Thread's own name or the
 * bare *History* it said before (U2).
 */
describe('the way into the Thread', () => {
	const button = () => inMore('See older versions', 'link');

	it('says See older versions and leads to the Thread', async () => {
		renderRecipe();
		expect((await button()).getAttribute('href')).toBe('/recipes/mine/thread');
		expect(screen.queryByText(/the thread/i)).not.toBeInTheDocument();
	});
});

/**
 * The recipe screen itself (#81): the written Ingredient Line, its Reading,
 * the Sections, correcting a Reading in place, and a recipe wearing none of
 * the optional things.
 *
 * The layout was chosen on 29 August 2026 and the reasoning is on
 * the issue. What is tested here is not how it looks but what ADR 0002 makes
 * true of it: the written Line is the truth of the ingredient, a Reading is
 * subordinate to it, a Reading may be absent, and nothing on the page marks
 * which is which.
 */
describe('the recipe screen', () => {
	it('sets a named version’s name under its title, and none on an unnamed one (#131)', async () => {
		const named = forked({
			get_recipe: { ...(forked().get_recipe as GetRecipeOutput), name: 'Vegetarian' },
		});
		renderRecipe(named);
		const name = await screen.findByText('Vegetarian');
		expect(
			screen
				.getByRole('heading', { level: 1, name: 'Korean Fried Chicken' })
				.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});

	const SECTIONED = [
		{ kind: 'section' as const, text: 'Chicken' },
		{ kind: 'ingredient' as const, text: '1.4 kg whole chicken' },
		{ kind: 'ingredient' as const, text: 'Some cooking oil (for deep frying)' },
		{ kind: 'section' as const, text: 'Sauce' },
		{ kind: 'ingredient' as const, text: '3 tbsp Ketchup' },
	];
	const SECTIONED_STEPS = [
		{ kind: 'section' as const, text: 'The day before', photo: null },
		{ kind: 'step' as const, text: 'Brine the chicken overnight.', photo: null },
		{ kind: 'section' as const, text: 'On the day', photo: null },
		{ kind: 'step' as const, text: 'Deep fry at 190 C until crisp.', photo: null },
	];

	/**
	 * One Branch, alone — no Divergence, which is the ordinary case. Two of the
	 * three Ingredient Lines carry a Reading and one does not, because that
	 * mixture is the thing ADR 0002 is about.
	 *
	 * Built as a real `GetRecipeOutput` rather than spread out of `forked()`
	 * and cast: a cast here would be the one place in this file where the
	 * Catalogue's shape stops being checked, which is the whole point of the
	 * stand-in.
	 */
	function solo(
		content: Record<string, unknown> = {},
		readings?: Slot[],
		measured?: GetRecipeOutput['versions'][number]['measured'],
		components?: GetRecipeOutput['versions'][number]['components'],
	): Answers {
		const base = divergence().mine.content;
		const recipe: GetRecipeOutput = {
			branch_id: 'mine',
			lineage_id: 'l_1',
			read_mark: 'm_1',
			cookbook: MY_COOKBOOK,
			name: null,
			writes: true,
			mine: true,
			arrived: false,
			hand_id: 'h_mine',
			language: 'en',
			origin_address: null,
			head_version_id: 'v_mine',
			translation: null,
			tags: [],
			related_recipes: [],
			cooked: { count: 0, last_cooked_at: null, ratings: [] },
			versions: [
				{
					sequence: 1,
					scaled_to: null,
					yield_nouns: null,
					version_id: 'v_mine',
					parent_version_id: null,
					hand_id: 'h_mine',
					name: null,
					change_note: null,
					created_at: '2026-08-09T00:00:00Z',
					translates_version_id: null,
					language: 'en',
					// A recipe that composes nothing, which is nearly all of them (#50).
					components: components ?? [],
					content: {
						...base,
						ingredients: SECTIONED,
						steps: SECTIONED_STEPS,
						...content,
					} as GetRecipeOutput['versions'][number]['content'],
					// A Reading is what Kamosu understood OF the line, not a copy
					// of it: it normalises the unit and names the Food. Sections
					// carry none — `set_reading` refuses one on a section.
					readings: readings ?? [
						null,
						{ amount: '1400', unit: 'g', target: 'chicken', lineage_id: null },
						null,
						null,
						{ amount: '3', unit: 'tbsp', target: 'ketchup', lineage_id: null },
					],
					// The one subordinate line the Core worked out for this
					// reader (#49). Null throughout by default: an American
					// reading a recipe already in her measures is told nothing,
					// and the Reading echo fills the slot instead.
					measured: measured ?? {
						ingredients: SECTIONED.map(() => null),
						steps: SECTIONED_STEPS.map(() => null),
					},
					// What the Core read out of each Step for the cooking screen
					// (#61): the Ingredient Lines it uses, and its timer. The
					// recipe page shows neither — it is here because one Version
					// has one declared shape wherever it is served.
					cooking: {
						steps: SECTIONED_STEPS.map((row) =>
							row.kind === 'step' ? { uses: [], by_hand: false, timer_seconds: null } : null,
						),
					},
				},
			],
		};
		return {
			get_recipe: recipe,
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [MINE_IN_THREAD],
				versions: [],
				attempts: [],
			},
		};
	}

	// ---- how much, for the errands (#109) -----------------------------------

	/**
	 * `solo()` whose recipe comes back scaled to eight servings whenever it is
	 * asked for at an amount — the chicken doubled, the oil with nothing Kamosu
	 * could scale, as the Core answers it.
	 */
	function scalable(extra: Answers = {}, on: Parameters<typeof renderRecipe>[2] = {}) {
		const plain = solo().get_recipe as GetRecipeOutput;
		const held: { kamosu?: ReturnType<typeof standIn> } = {};
		const asked = () =>
			(held.kamosu?.calls ?? [])
				.filter((call) => call.operation === 'get_recipe')
				.map((call) => (call.input as { wanted_yield?: { amount: string } }).wanted_yield)
				.at(-1);
		const answers: Answers = {
			...solo(),
			get_recipe: (input) => {
				const wanted = input.wanted_yield ?? asked();
				if (!wanted) return plain;
				return {
					...plain,
					versions: [
						{
							...plain.versions[0],
							scaled_to: { amount: wanted.amount, noun: 'servings' },
							measured: {
								// The Core's whole line at the new amount (#680). The ketchup
								// has an amount this answer could not scale.
								ingredients: [null, '2.8 kg whole chicken', null, null, null],
								steps: SECTIONED_STEPS.map(() => null),
							},
						},
					],
				};
			},
			get_shopping_list: { chosen: [], rows: [] },
			add_to_shopping_list: { chosen: [], rows: [] },
			set_shopping_yield: { chosen: [], rows: [] },
			...extra,
		};
		const rendered = renderRecipe(answers, 'mine', on);
		held.kamosu = rendered.kamosu;
		return rendered;
	}

	it('reads the recipe at another amount for the errands, from the Core', async () => {
		const { kamosu } = scalable();
		expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Change amounts' }));
		await fireEvent.click(await screen.findByRole('radio', { name: 'Double 8 servings' }));

		await vi.waitFor(() =>
			expect(kamosu.calls.at(-1)).toEqual({
				operation: 'get_recipe',
				input: { branch_id: 'mine', wanted_yield: { amount: '8', noun: 'servings' } },
			}),
		);
		expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
		// Every figure is the Core's, beneath the recipe's own unchanged line.
		expect(screen.getByText('1.4 kg whole chicken')).toBeInTheDocument();
		expect(screen.getByText('2.8 kg whole chicken')).toBeInTheDocument();
		// The line with an amount Kamosu could not scale says so, rather than
		// standing silent under a heading that says every amount is for eight.
		// The oil has no amount to scale, so nothing is said under it (#680).
		const kept = screen.getAllByText('kept as written');
		expect(kept).toHaveLength(1);
		expect(kept[0].parentElement?.textContent).toContain('3 tbsp Ketchup');
		// And nothing was written for having looked.
		const wrote = kamosu.calls.map((call) => call.operation);
		expect(wrote).not.toContain('save_recipe_version');
		expect(wrote).not.toContain('set_shopping_yield');
	});

	it('says a line holding a number Kamosu could not read was not scaled (#839)', async () => {
		const plain = solo().get_recipe as GetRecipeOutput;
		renderRecipe(
			{
				...solo(),
				get_recipe: (input) =>
					input.wanted_yield
						? {
								...plain,
								versions: [
									{
										...plain.versions[0],
										scaled_to: { amount: '8', noun: 'servings' },
										measured: {
											ingredients: [null, '2.8 kg whole chicken', null, null, null],
											steps: SECTIONED_STEPS.map(() => null),
											// The oil's line holds no amount Kamosu read, and the Core
											// says it holds a number all the same.
											not_scaled: [false, false, true, false, false],
										},
									},
								],
							}
						: plain,
				get_shopping_list: { chosen: [], rows: [] },
			},
			'mine',
		);
		await fireEvent.click(await screen.findByRole('button', { name: 'Change amounts' }));
		await fireEvent.click(await screen.findByRole('radio', { name: 'Double 8 servings' }));
		expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
		const kept = screen.getAllByText('kept as written');
		expect(kept.map((note) => note.parentElement?.textContent)).toEqual([
			expect.stringContaining('Some cooking oil'),
			expect.stringContaining('3 tbsp Ketchup'),
		]);
	});

	it('carries the amount onto the list and into the cooking', async () => {
		const { kamosu } = scalable();
		await fireEvent.click(await screen.findByRole('button', { name: 'Change amounts' }));
		await fireEvent.click(await screen.findByRole('radio', { name: 'Double 8 servings' }));
		expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();

		expect(screen.getByRole('link', { name: 'Start cooking' })).toHaveAttribute(
			'href',
			'/cook/mine?amount=8&noun=servings',
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Shopping list' }));
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'add_to_shopping_list')?.input).toEqual(
				{
					branch_id: 'mine',
					shopping_yield: { amount: '8', noun: 'servings' },
					listed_before: false,
				},
			),
		);
	});

	/** The Shopping List with *mine* on it at eight servings. */
	const listedAtEight: GetShoppingListOutput = {
		chosen: [
			{
				branch_id: 'mine',
				title: 'Korean Fried Chicken',
				gone: false,
				shopping_yield: { amount: '8', noun: 'servings' },
				written_yield: { amount: '4', noun: 'servings' },
				yield_nouns: { one: 'serving', many: 'servings' },
			},
		],
		rows: [],
	};

	it('opens at the Shopping List’s amount, and changing it changes the list', async () => {
		const { kamosu } = scalable({
			get_shopping_list: listedAtEight,
		});
		expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Change amounts' }));
		await fireEvent.click(await screen.findByRole('radio', { name: 'Triple 12 servings' }));
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'set_shopping_yield')?.input).toEqual({
				branch_id: 'mine',
				shopping_yield: { amount: '12', noun: 'servings' },
			}),
		);
	});

	const choose = async (name: string) => {
		await fireEvent.click(await screen.findByRole('button', { name: 'Change amounts' }));
		await fireEvent.click(await screen.findByRole('radio', { name }));
	};
	/** Each amount the Shopping List was told, in order. */
	const toldTheList = (kamosu: ReturnType<typeof standIn>) =>
		kamosu.calls
			.filter((call) => call.operation === 'set_shopping_yield')
			.map((call) => call.input);
	const twelve = { branch_id: 'mine', shopping_yield: { amount: '12', noun: 'servings' } };

	describe('an amount chosen on a recipe the page then leaves (#939)', () => {
		/** The page on *mine*, whose read at twelve servings waits to be let go. */
		function holdingBack(extra: Answers = {}, on: Parameters<typeof renderRecipe>[2] = {}) {
			const plain = solo().get_recipe as GetRecipeOutput;
			let let12Go: ((said?: Answered<'get_recipe'>) => void) | undefined;
			let held = true;
			const at = (branch_id: string, amount?: string): GetRecipeOutput => ({
				...plain,
				branch_id,
				versions: [
					{ ...plain.versions[0], scaled_to: amount ? { amount, noun: 'servings' } : null },
				],
			});
			const { kamosu, goTo } = scalable(
				{
					get_shopping_list: listedAtEight,
					get_recipe: ({ branch_id, wanted_yield }) => {
						const amount = wanted_yield?.amount;
						if (amount !== '12' || !held) return at(branch_id, amount);
						return new Promise((resolve) => {
							let12Go = (said) => resolve(said ?? at(branch_id, amount));
						});
					},
					...extra,
				},
				on,
			);
			const letGo = (said?: Answered<'get_recipe'>) => {
				held = false;
				let12Go!(said);
			};
			const walkTo = async (branchId: string) => {
				const answered = readOf(kamosu, branchId);
				await goTo(branchId);
				await answered;
				await tick();
			};
			const told = () => toldTheList(kamosu);
			return { letGo, walkTo, told };
		}

		it('reaches the list, and shows nothing on the next recipe', async () => {
			const { letGo, walkTo, told } = holdingBack();
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('Triple 12 servings');
			await walkTo('another');
			expect(told()).toEqual([]);

			letGo();
			await vi.waitFor(() => expect(told()).toEqual([twelve]));
			expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
			expect(screen.queryByText('Amounts for 12 servings')).toBeNull();
			expect(screen.getByRole('button', { name: 'Shopping list' })).toBeEnabled();
		});

		it('reaches the list when the page had not yet learnt the recipe is on it', async () => {
			let first = true;
			const { letGo, walkTo, told } = holdingBack({
				get_shopping_list: () => {
					if (!first) return listedAtEight;
					first = false;
					return new Promise<never>(() => {});
				},
			});
			await choose('Triple 12 servings');
			await walkTo('another');
			letGo();
			await vi.waitFor(() => expect(told()).toEqual([twelve]));
		});

		it('puts no recipe on the list that is not on it', async () => {
			const { letGo, walkTo, told } = holdingBack({
				get_shopping_list: { chosen: [], rows: [] },
			});
			await choose('Triple 12 servings');
			await walkTo('another');
			letGo();
			await settled();
			expect(told()).toEqual([]);
		});

		it('changes nothing on the list where the recipe could not be read', async () => {
			const { letGo, walkTo, told } = holdingBack();
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('Triple 12 servings');
			await walkTo('another');
			letGo({ refuse: 'internal', message: 'Kamosu could not be reached.' });
			await settled();
			expect(told()).toEqual([]);
		});

		it('reaches the list when the page, still open, had not learnt the recipe is on it', async () => {
			let first = true;
			const { letGo, told } = holdingBack({
				get_shopping_list: () => {
					if (!first) return listedAtEight;
					first = false;
					return new Promise<never>(() => {});
				},
			});
			await choose('Triple 12 servings');
			letGo();
			await vi.waitFor(() => expect(told()).toEqual([twelve]));
			expect(await screen.findByText('Amounts for 12 servings')).toBeInTheDocument();
		});

		it('moves the page with the list where the same recipe was opened again', async () => {
			const { letGo, walkTo, told } = holdingBack();
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('Triple 12 servings');
			await walkTo('another');
			await walkTo('mine');
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			letGo();
			expect(await screen.findByText('Amounts for 12 servings')).toBeInTheDocument();
			expect(told()).toEqual([twelve]);
		});

		it('leaves a planned amount where it is', async () => {
			const { letGo, walkTo, told } = holdingBack({}, { openAt: null });
			expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
			await vi.waitFor(() =>
				expect(screen.getByRole('link', { name: /list/i })).toBeInTheDocument(),
			);
			await choose('Triple 12 servings');
			await walkTo('another');
			await walkTo('mine');
			letGo();
			await vi.waitFor(() => expect(told()).toEqual([twelve]));
			await settled();
			expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
		});

		it('leaves alone an amount the recipe went on the list at since', async () => {
			let list: GetShoppingListOutput = { chosen: [], rows: [] };
			const { letGo, walkTo, told } = holdingBack({
				get_shopping_list: () => list,
				add_to_shopping_list: () => (list = listedAtEight),
			});
			const button = await screen.findByRole('button', { name: 'Shopping list' });
			await vi.waitFor(() => expect(button).toBeEnabled());
			await choose('Triple 12 servings');
			await walkTo('another');
			await walkTo('mine');
			await fireEvent.click(await screen.findByRole('button', { name: 'Shopping list' }));
			await vi.waitFor(() => expect(list.chosen).toHaveLength(1));
			letGo();
			await settled();
			expect(told()).toEqual([]);
		});

		it('lets an amount chosen while the list is being asked stand', async () => {
			let asked = 0;
			let answerTheList!: (said: GetShoppingListOutput) => void;
			const { letGo, walkTo, told } = holdingBack({
				get_shopping_list: () => {
					asked += 1;
					// Not when the page first asks, and only later for the amount.
					if (asked === 1) return new Promise<never>(() => {});
					if (asked === 3) return new Promise((resolve) => (answerTheList = resolve));
					return listedAtEight;
				},
			});
			await choose('Triple 12 servings');
			await walkTo('another');
			letGo();
			await vi.waitFor(() => expect(asked).toBe(3));
			await walkTo('mine');
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('As written 4 servings');
			await vi.waitFor(() => expect(told()).toHaveLength(1));
			answerTheList(listedAtEight);
			await settled();
			expect(told()).toEqual([{ branch_id: 'mine', shopping_yield: null }]);
			expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
		});

		it('never takes the list back from an amount chosen since', async () => {
			const { letGo, walkTo, told } = holdingBack();
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('Triple 12 servings');
			await walkTo('another');
			await walkTo('mine');
			await choose('As written 4 servings');
			await vi.waitFor(() => expect(told()).toEqual([{ branch_id: 'mine', shopping_yield: null }]));
			letGo();
			await settled();
			expect(told()).toHaveLength(1);
		});
	});

	/** Set *mine* to an amount of servings on the Shopping List. */
	async function setOnTheList(amount: string) {
		await fireEvent.click(
			await screen.findByRole('button', { name: 'How much of Korean Fried Chicken' }),
		);
		await fireEvent.input(screen.getByLabelText('How many'), { target: { value: amount } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
	}

	describe('an amount that reaches the list after one set since (#951)', () => {
		const six = { branch_id: 'mine', shopping_yield: { amount: '6', noun: 'servings' } };

		/**
		 * *Triple* chosen on *mine*, on the list at eight servings, on a page then
		 * left for another. Its read answers when let go.
		 */
		async function leftBeforeItAnswered(extra: Answers = {}) {
			const plain = solo().get_recipe as GetRecipeOutput;
			const twelveServings = heldBack<void>();
			const { kamosu } = scalable({
				get_shopping_list: listedAtEight,
				get_reading_preferences: { reading_language: 'en', reading_measures: 'us' },
				get_recipe: async ({ branch_id, wanted_yield }) => {
					if (wanted_yield?.amount === '12') await twelveServings.answer;
					const scaled_to = wanted_yield ?? null;
					return { ...plain, branch_id, versions: [{ ...plain.versions[0], scaled_to }] };
				},
				...extra,
			});
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('Triple 12 servings');
			cleanup();
			return {
				kamosu,
				told: () => toldTheList(kamosu),
				letGo: async () => {
					twelveServings.release();
					await settled();
				},
				openTheList: () =>
					render(Harness, { props: { component: ShoppingPage, client: kamosu.client } }),
				openTheRecipe: (branchId = 'mine') =>
					render(RecipeTestHarness, { props: { client: kamosu.client, branchId } }),
			};
		}

		it('leaves the one set on the Shopping List', async () => {
			const { letGo, openTheList, told } = await leftBeforeItAnswered();
			openTheList();
			await setOnTheList('6');
			await letGo();
			expect(told()).toEqual([six]);
		});

		it('waits for one still on its way from the Shopping List, and gives way to it', async () => {
			const onItsWay = heldBack<GetShoppingListOutput>();
			const { letGo, openTheList, told } = await leftBeforeItAnswered({
				set_shopping_yield: () => onItsWay.answer,
			});
			openTheList();
			await setOnTheList('6');
			await letGo();
			expect(told()).toEqual([six]);
			onItsWay.release(listedAtEight);
			await settled();
			expect(told()).toEqual([six]);
		});

		it('still reaches the list where the one set since was refused', async () => {
			const { letGo, openTheList, told } = await leftBeforeItAnswered({
				set_shopping_yield: ({ shopping_yield }) =>
					shopping_yield?.amount === '6' ? { refuse: 'busy' } : listedAtEight,
			});
			openTheList();
			await setOnTheList('6');
			await letGo();
			expect(told()).toEqual([six, twelve]);
		});

		it('leaves the one chosen on the recipe opened again', async () => {
			const { letGo, openTheRecipe, told } = await leftBeforeItAnswered();
			openTheRecipe();
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('As written 4 servings');
			await vi.waitFor(() => expect(told()).toHaveLength(1));
			await letGo();
			expect(told()).toEqual([{ branch_id: 'mine', shopping_yield: null }]);
		});

		it('leaves the later of two that waited on the same change', async () => {
			const onItsWay = heldBack<Answered<'set_shopping_yield'>>();
			const { letGo, openTheList, openTheRecipe, told } = await leftBeforeItAnswered({
				set_shopping_yield: ({ shopping_yield }) =>
					shopping_yield?.amount === '6' ? onItsWay.answer : listedAtEight,
			});
			openTheList();
			await setOnTheList('6');
			cleanup();
			openTheRecipe();
			expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
			await choose('As written 4 servings');
			expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
			await letGo();
			onItsWay.release({ refuse: 'busy' });
			await settled();
			expect(told()).toEqual([six, { branch_id: 'mine', shopping_yield: null }]);
		});

		it('reaches the list whatever else was added to it meanwhile', async () => {
			const { kamosu, letGo, openTheRecipe, told } = await leftBeforeItAnswered();
			openTheRecipe('another');
			const button = await screen.findByRole('button', { name: 'Shopping list' });
			await vi.waitFor(() => expect(button).toBeEnabled());
			await fireEvent.click(button);
			await vi.waitFor(() =>
				expect(kamosu.calls.map((call) => call.operation)).toContain('add_to_shopping_list'),
			);
			await letGo();
			expect(told()).toEqual([twelve]);
		});

		it('leaves the one the recipe was taken off and put back at', async () => {
			let list = listedAtEight;
			const { letGo, openTheRecipe, told } = await leftBeforeItAnswered({
				get_shopping_list: () => list,
				add_to_shopping_list: () => (list = listedAtEight),
			});
			list = { chosen: [], rows: [] };
			openTheRecipe();
			const button = await screen.findByRole('button', { name: 'Shopping list' });
			await vi.waitFor(() => expect(button).toBeEnabled());
			await fireEvent.click(button);
			await vi.waitFor(() => expect(list).toBe(listedAtEight));
			await letGo();
			expect(told()).toEqual([]);
		});

		it('follows an amount chosen here before the recipe was put on the list here', async () => {
			const plain = solo().get_recipe as GetRecipeOutput;
			const twelveServings = heldBack<GetRecipeOutput>();
			const { kamosu } = scalable({
				get_recipe: ({ wanted_yield }) => (wanted_yield ? twelveServings.answer : plain),
			});
			const button = await screen.findByRole('button', { name: 'Shopping list' });
			await vi.waitFor(() => expect(button).toBeEnabled());
			await choose('Triple 12 servings');
			await fireEvent.click(button);
			await screen.findByRole('link', { name: 'On the list' });
			twelveServings.release({
				...plain,
				versions: [{ ...plain.versions[0], scaled_to: { amount: '12', noun: 'servings' } }],
			});
			expect(await screen.findByText('Amounts for 12 servings')).toBeInTheDocument();
			await vi.waitFor(() => expect(toldTheList(kamosu)).toEqual([twelve]));
		});
	});

	describe('amounts in the order they were pressed (#964)', () => {
		const off: GetShoppingListOutput = { chosen: [], rows: [] };
		const servings = (amount: number | null) =>
			amount === null ? null : { amount: String(amount), noun: 'servings' };

		const chicken: GetShoppingListOutput['rows'][number] = {
			id: 'r_chicken',
			kind: 'line',
			lines: [{ branch_id: 'mine', recipe: 'Korean Fried Chicken', text: 'chicken' }],
			name: 'chicken',
			name_language: null,
			parts: [{ kind: 'as_written', sources: [], text: 'chicken' }],
			said: null,
		};

		/** The day planned for four servings of *mine*, a recipe for four. */
		const plannedMeal = {
			planned_meal_id: 'pm_0000000000000001',
			week: mondayOf(today()),
			day: today(),
			position: 0,
			branch_id: 'mine',
			words: null,
			title: 'Korean Fried Chicken',
			gone: false,
			planned_yield: null,
			written_yield: { amount: '4', noun: 'servings' },
			yield_nouns: { one: 'serving', many: 'servings' },
			main_photo: null,
			sent_factor: null,
			sent_at: null,
			cooked: false,
		};

		/**
		 * *mine* on a Shopping List that keeps what it is told, as the Core does:
		 * an add or a set replaces the servings, a plan adds four to them. `gates`
		 * hold back a call by its Operation, the first of each first, and
		 * `get_recipe` only at twelve servings. Writes reach the list one at a time
		 * in the order they are made, as the outbox sends them (#833).
		 */
		function slowly(start: number | undefined) {
			const plain = solo().get_recipe as GetRecipeOutput;
			let on = start;
			const gates: Record<string, Promise<void>[]> = {};
			const holdNext = (operation: string) => {
				const gate = heldBack<void>();
				(gates[operation] ??= []).push(gate.answer);
				return async () => {
					gate.release();
					await settled();
				};
			};
			const reaches = (operation: string) => gates[operation]?.shift();
			let line: Promise<unknown> = Promise.resolve();
			const inTurn = <T>(write: () => Promise<T>): Promise<T> => {
				const turn = line.then(write);
				line = turn;
				return turn;
			};
			const list = (): GetShoppingListOutput =>
				on === undefined
					? off
					: {
							chosen: [
								{ ...listedAtEight.chosen[0], shopping_yield: servings(on === 4 ? null : on) },
							],
							rows: [chicken],
						};
			let noConnection = false;
			const sentNothing = () => ({
				sent: [] as SendToShoppingListOutput['sent'],
				already_sent: [],
				skipped: [],
				planned_meals: [],
				shopping_list: list(),
			});
			const theSendLands = (): SendToShoppingListOutput => {
				const was_on_list = on !== undefined;
				on = (on ?? 0) + 4;
				const sent = {
					branch_id: 'mine',
					title: 'Korean Fried Chicken',
					added_factor: 1,
					raised: false,
					planned_meals: [plannedMeal.planned_meal_id],
					was_on_list,
					shopping_yield: servings(on === 4 ? null : on),
					written_yield: plannedMeal.written_yield,
					yield_nouns: plannedMeal.yield_nouns,
				};
				return { ...sentNothing(), outcome: 'sent', sent: [sent] };
			};
			const { kamosu, goTo } = scalable({
				get_reading_preferences: { reading_language: 'en', reading_measures: 'us' },
				get_recipe: async ({ branch_id, wanted_yield }) => {
					if (wanted_yield?.amount === '12') await reaches('get_recipe');
					const scaled_to = wanted_yield ?? null;
					return { ...plain, branch_id, versions: [{ ...plain.versions[0], scaled_to }] };
				},
				// Read as it stands when asked, and answered when let go.
				get_shopping_list: async () => {
					const asked = list();
					await reaches('get_shopping_list');
					return asked;
				},
				add_to_shopping_list: ({ shopping_yield }) =>
					inTurn(async () => {
						await reaches('add_to_shopping_list');
						on = Number(shopping_yield?.amount ?? 4);
						return list();
					}),
				set_shopping_yield: ({ shopping_yield }) =>
					inTurn(async () => {
						await reaches('set_shopping_yield');
						if (on === undefined) return { refuse: 'not_found' as const };
						on = Number(shopping_yield?.amount ?? 4);
						return list();
					}),
				// Off as soon as it is asked: what is held back is the answer.
				remove_from_shopping_list: () =>
					inTurn(async () => {
						on = undefined;
						await reaches('remove_from_shopping_list');
						return off;
					}),
				shopping_list_as_text: { text: '', holds: { branch_ids: ['mine'], item_ids: [] } },
				empty_shopping_list: () =>
					inTurn(async () => {
						on = undefined;
						return off;
					}),
				get_meal_plan: { planned_meals: [plannedMeal] },
				send_to_shopping_list: () =>
					inTurn(async () => {
						await reaches('send_to_shopping_list');
						if (noConnection) return { ...sentNothing(), outcome: 'waiting' as const };
						return theSendLands();
					}),
			});
			const leave = async () => {
				await settled();
				cleanup();
			};
			return {
				kamosu,
				goTo,
				holdNext,
				/** The phone holds a send from here. */
				connectionGone: () => (noConnection = true),
				/** The servings the list holds, or undefined with the recipe off it. */
				holds: () => on,
				openAgain: async () => {
					await leave();
					render(RecipeTestHarness, { props: { client: kamosu.client, branchId: 'mine' } });
				},
				openTheList: async () => {
					await leave();
					render(Harness, { props: { component: ShoppingPage, client: kamosu.client } });
				},
				/** Leave for the plan, and send the week holding the planned meal. */
				sendThePlan: async () => {
					await leave();
					render(Harness, { props: { component: PlanPage, client: kamosu.client } });
					await fireEvent.click(await screen.findByRole('button', { name: 'Send to shopping' }));
					const sheet = within(await screen.findByRole('dialog'));
					await fireEvent.click(await sheet.findByRole('button', { name: /^This week/ }));
					await fireEvent.click(sheet.getByRole('button', { name: 'Send 1 recipe to shopping' }));
					await settled();
				},
			};
		}

		const add = async () => {
			const button = await screen.findByRole('button', { name: 'Shopping list' });
			await vi.waitFor(() => expect(button).toBeEnabled());
			await fireEvent.click(button);
			await settled();
		};

		const takeOff = async () => {
			await fireEvent.click(
				await screen.findByRole('button', { name: 'Take Korean Fried Chicken off the list' }),
			);
			await settled();
		};

		const emptyIt = async () => {
			Object.assign(navigator, { clipboard: { writeText: async () => {} } });
			await fireEvent.click(await screen.findByRole('button', { name: 'Copy the list' }));
			await fireEvent.click(await screen.findByRole('button', { name: 'Empty it' }));
			await settled();
		};

		it('holds an amount read while the recipe is being added', async () => {
			const { holdNext, holds } = slowly(undefined);
			const readTwelve = holdNext('get_recipe');
			const letTheAddGo = holdNext('add_to_shopping_list');
			await choose('Triple 12 servings');
			await add();
			await readTwelve();
			expect(await screen.findByText('Amounts for 12 servings')).toBeInTheDocument();
			await letTheAddGo();
			expect(await screen.findByRole('link', { name: 'On the list' })).toBeInTheDocument();
			expect(holds()).toBe(12);
		});

		it('holds an amount read once the recipe was added and its page left', async () => {
			const { holdNext, holds, goTo } = slowly(undefined);
			const readTwelve = holdNext('get_recipe');
			await choose('Triple 12 servings');
			await add();
			expect(holds()).toBe(4);
			await goTo('another');
			await settled();
			await readTwelve();
			expect(holds()).toBe(12);
		});

		it('tells the list nothing of an amount read once Undo took the recipe off it', async () => {
			const { kamosu, holdNext, holds } = slowly(undefined);
			const readTwelve = holdNext('get_recipe');
			await choose('Triple 12 servings');
			await add();
			await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
			await settled();
			await readTwelve();
			expect(holds()).toBeUndefined();
			expect(toldTheList(kamosu)).toEqual([]);
			// Put back on, it goes at the amount on screen.
			await add();
			expect(holds()).toBe(12);
		});

		it('leaves the newer of two adds, when the older one’s read of the list lands last', async () => {
			const { holdNext, holds, openAgain } = slowly(undefined);
			await screen.findByText('Amounts for 4 servings');
			await settled();
			const readTheList = holdNext('get_shopping_list');
			await add();
			await openAgain();
			await choose('Double 8 servings');
			await add();
			expect(holds()).toBe(8);
			await readTheList();
			expect(holds()).toBe(8);
		});

		it('leaves the newer of two adds, when the older one is still on its way', async () => {
			const { holdNext, holds, openAgain } = slowly(undefined);
			const letTheAddGo = holdNext('add_to_shopping_list');
			await add();
			await openAgain();
			await choose('Double 8 servings');
			await add();
			await letTheAddGo();
			expect(holds()).toBe(8);
		});

		it('counts a planned meal sent after an amount that is read late', async () => {
			const { kamosu, holdNext, holds, sendThePlan } = slowly(8);
			const readTwelve = holdNext('get_recipe');
			await screen.findByText('Amounts for 8 servings');
			await choose('Triple 12 servings');
			await sendThePlan();
			expect(holds()).toBe(12);
			await readTwelve();
			expect(holds()).toBe(16);
			expect(toldTheList(kamosu)).toEqual([{ branch_id: 'mine', shopping_yield: servings(16) }]);
		});

		it('counts a planned meal still on its way when the amount is read', async () => {
			const { holdNext, holds, sendThePlan } = slowly(8);
			const readTwelve = holdNext('get_recipe');
			const letThePlanGo = holdNext('send_to_shopping_list');
			await screen.findByText('Amounts for 8 servings');
			await choose('Triple 12 servings');
			await sendThePlan();
			await readTwelve();
			await letThePlanGo();
			expect(holds()).toBe(16);
		});

		it.each([
			['before', [8, 16]],
			['after', [4, 16]],
		])(
			'counts a planned meal beside a late add and an amount, the add landing %s the amount',
			async (order, [then, atLast]) => {
				const { holdNext, holds, sendThePlan } = slowly(undefined);
				await screen.findByText('Amounts for 4 servings');
				await settled();
				const readTwelve = holdNext('get_recipe');
				const readTheList = holdNext('get_shopping_list');
				await choose('Triple 12 servings');
				await add();
				await sendThePlan();
				expect(holds()).toBe(4);
				await (order === 'before' ? readTheList : readTwelve)();
				expect(holds()).toBe(then);
				await (order === 'before' ? readTwelve : readTheList)();
				expect(holds()).toBe(atLast);
			},
		);

		it('does not hold a late add back for a send the phone holds', async () => {
			const { holdNext, holds, sendThePlan, connectionGone } = slowly(undefined);
			await screen.findByText('Amounts for 4 servings');
			await settled();
			const readTheList = holdNext('get_shopping_list');
			await add();
			connectionGone();
			await sendThePlan();
			await readTheList();
			expect(holds()).toBe(4);
		});

		it.each([
			['an amount', 8, 'get_recipe', 'set_shopping_yield'],
			['an add', undefined, 'get_shopping_list', 'add_to_shopping_list'],
		] as const)(
			'names to Kamosu the send the phone holds, writing %s late (#975)',
			async (_, start, read, write) => {
				const { kamosu, holdNext, sendThePlan, connectionGone } = slowly(start);
				await screen.findByText(`Amounts for ${start ?? 4} servings`);
				await settled();
				const theReadAnswers = holdNext(read);
				await (start ? choose('Triple 12 servings') : add());
				connectionGone();
				await sendThePlan();
				await theReadAnswers();
				const told = (operation: string) =>
					kamosu.calls.findLast((call) => call.operation === operation)?.input;
				const send_id = expect.stringMatching(/^ss_[0-9a-f]{16}$/);
				const send = told('send_to_shopping_list') as { send_id: string };
				expect(send).toMatchObject({ send_id });
				expect(told(write)).toMatchObject({ before_sends: [send.send_id] });
			},
		);

		it('leaves an amount set on the Shopping List since a late add', async () => {
			const { holdNext, holds, sendThePlan, openTheList } = slowly(undefined);
			await screen.findByText('Amounts for 4 servings');
			await settled();
			const readTheList = holdNext('get_shopping_list');
			await add();
			await sendThePlan();
			await openTheList();
			await setOnTheList('6');
			await settled();
			await readTheList();
			expect(holds()).toBe(6);
		});

		it.each([
			['taken off', () => takeOff()],
			['emptied off', () => emptyIt()],
		])('leaves a recipe off that was %s the list since a late add', async (_, goes) => {
			const { holdNext, holds, sendThePlan, openTheList } = slowly(undefined);
			await screen.findByText('Amounts for 4 servings');
			await settled();
			const readTheList = holdNext('get_shopping_list');
			await add();
			await sendThePlan();
			await openTheList();
			await goes();
			await readTheList();
			expect(holds()).toBeUndefined();
		});

		it('leaves a recipe off that was taken off while a plan was on its way', async () => {
			const { holdNext, holds, sendThePlan, openTheList } = slowly(8);
			const letTheSetGo = holdNext('set_shopping_yield');
			await openTheList();
			await setOnTheList('6');
			await sendThePlan();
			await openTheList();
			await takeOff();
			await letTheSetGo();
			expect(holds()).toBeUndefined();
		});

		it('adds a recipe again while Undo is still being answered', async () => {
			const { holdNext, holds, openAgain } = slowly(undefined);
			await add();
			const undoAnswers = holdNext('remove_from_shopping_list');
			await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
			await openAgain();
			await settled();
			const readTheList = holdNext('get_shopping_list');
			await add();
			await undoAnswers();
			await readTheList();
			expect(holds()).toBe(4);
		});

		it('leaves a recipe only the plan put on the list at what was planned', async () => {
			const { holdNext, holds, sendThePlan } = slowly(undefined);
			const readTwelve = holdNext('get_recipe');
			await choose('Triple 12 servings');
			await sendThePlan();
			await readTwelve();
			expect(holds()).toBe(4);
		});
	});

	describe('an amount chosen while the page is being read (#950)', () => {
		/**
		 * The page on *mine*, on the list at eight servings. The list answers when
		 * told to, and so does each read at an amount, oldest first.
		 */
		function holdingEveryRead() {
			const plain = solo().get_recipe as GetRecipeOutput;
			const waiting: { amount: string; answer: (refused?: boolean) => void }[] = [];
			let answerTheList!: (said: GetShoppingListOutput) => void;
			const { kamosu } = scalable({
				get_shopping_list: () => new Promise((resolve) => (answerTheList = resolve)),
				get_recipe: ({ wanted_yield }) => {
					if (wanted_yield === undefined) return plain;
					return new Promise((resolve) =>
						waiting.push({
							amount: wanted_yield?.amount ?? 'as written',
							answer: (refused) =>
								resolve(
									refused
										? { refuse: 'internal', message: 'Kamosu could not be reached.' }
										: {
												...plain,
												versions: [{ ...plain.versions[0], scaled_to: wanted_yield }],
											},
								),
						}),
					);
				},
				set_reading: ({ line_index }) => ({
					line_index,
					reading: plain.versions[0].readings[line_index],
					measured: null,
				}),
			});
			/** Say that `line` holds another amount than Kamosu read. */
			const correct = async (line: string, amount: string) => {
				await fireEvent.click(await screen.findByText(line));
				await fireEvent.input(screen.getByLabelText(/^Amount$/i), { target: { value: amount } });
				await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));
				await settled();
			};
			/** The oldest read at `amount` still waiting answers, or cannot. */
			const land = async (amount: string, refused = false) => {
				const next = () => waiting.findIndex((read) => read.amount === amount);
				await vi.waitFor(() => expect(next()).toBeGreaterThanOrEqual(0));
				waiting.splice(next(), 1)[0].answer(refused);
				await settled();
			};
			const listAnswers = async (amount = '8') => {
				await vi.waitFor(() => expect(answerTheList).toBeDefined());
				const shopping_yield = { amount, noun: 'servings' };
				answerTheList({ chosen: [{ ...listedAtEight.chosen[0], shopping_yield }], rows: [] });
				await settled();
			};
			const told = () => toldTheList(kamosu);
			return { land, listAnswers, told, correct };
		}

		it('stands, and the list takes it, when the list’s own read lands last', async () => {
			const { land, listAnswers, told } = holdingEveryRead();
			await choose('Triple 12 servings');
			await listAnswers();
			await land('12');
			await land('8');
			expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
			expect(told()).toEqual([twelve]);
		});

		it('stands when it was chosen while the list’s amount was being read', async () => {
			const { land, listAnswers, told } = holdingEveryRead();
			await listAnswers();
			await choose('Triple 12 servings');
			await land('12');
			await land('8');
			expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
			expect(told()).toEqual([twelve]);
		});

		it('stands, and nothing says otherwise, when the list’s amount could not be read', async () => {
			const { land, listAnswers } = holdingEveryRead();
			await choose('Triple 12 servings');
			await listAnswers();
			await land('12');
			await land('8', true);
			expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
			expect(screen.queryByText('Scaling needs Kamosu to be reachable.')).toBeNull();
		});

		it.each([
			['before', ['12', '8']],
			['after', ['8', '12']],
		])(
			'leaves the page at the list’s amount, saying so, when it failed %s that was read',
			async (_, order) => {
				const { land, listAnswers, told } = holdingEveryRead();
				await choose('Triple 12 servings');
				await listAnswers();
				for (const amount of order) await land(amount, amount === '12');
				expect(screen.getByText('Amounts for 8 servings')).toBeInTheDocument();
				expect(screen.getByText('Scaling needs Kamosu to be reachable.')).toBeInTheDocument();
				expect(told()).toEqual([]);
			},
		);

		it('stands when the page was being read again at the amount before it', async () => {
			const { land, listAnswers, told } = holdingEveryRead();
			await listAnswers();
			await land('8');
			expect(screen.getByText('Amounts for 8 servings')).toBeInTheDocument();
			answeredOtherwise('get_recipe');
			await settled();
			await choose('Triple 12 servings');
			await land('12');
			await land('8');
			// What had changed is read again, at the amount chosen.
			await land('12');
			expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
			expect(told()).toEqual([twelve]);
		});

		it('leaves the page at the list’s amount, saying so, when it failed before the list answered', async () => {
			const { land, listAnswers, told } = holdingEveryRead();
			await choose('Triple 12 servings');
			await land('12', true);
			await listAnswers();
			await land('8');
			expect(screen.getByText('Amounts for 8 servings')).toBeInTheDocument();
			expect(screen.getByText('Scaling needs Kamosu to be reachable.')).toBeInTheDocument();
			expect(told()).toEqual([]);
		});

		it('stands, and nothing says otherwise, when an earlier choice fails after it', async () => {
			const { land, listAnswers, told } = holdingEveryRead();
			await listAnswers();
			await land('8');
			await choose('Triple 12 servings');
			await fireEvent.click(screen.getByRole('radio', { name: 'As written 4 servings' }));
			await land('as written');
			await land('12', true);
			expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
			expect(screen.queryByText('Scaling needs Kamosu to be reachable.')).toBeNull();
			expect(told()).toEqual([{ branch_id: 'mine', shopping_yield: null }]);
		});

		it('leaves the page at the list’s newest amount where nothing was chosen', async () => {
			const { land, listAnswers } = holdingEveryRead();
			await listAnswers();
			answeredOtherwise('get_recipe');
			await settled();
			await listAnswers('6');
			await land('8');
			await land('6');
			expect(screen.getByText('Amounts for 6 servings')).toBeInTheDocument();
		});

		it('says scaling failed no longer than the page’s own reads do', async () => {
			const { land, listAnswers, correct } = holdingEveryRead();
			await listAnswers();
			await land('8');
			await correct('1.4 kg whole chicken', '1500');
			await correct('3 tbsp Ketchup', '5');
			await land('8', true);
			expect(screen.getByText('Scaling needs Kamosu to be reachable.')).toBeInTheDocument();
			await land('8');
			expect(screen.queryByText('Scaling needs Kamosu to be reachable.')).toBeNull();
		});
	});

	it('says scaling needs Kamosu, and keeps the amounts it had, with no network', async () => {
		const { kamosu } = scalable();
		expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
		kamosu.answer('get_recipe', { refuse: 'internal', message: 'Kamosu could not be reached.' });
		await fireEvent.click(screen.getByRole('button', { name: 'Change amounts' }));
		await fireEvent.click(await screen.findByRole('radio', { name: 'Double 8 servings' }));
		expect(await screen.findByText('Scaling needs Kamosu to be reachable.')).toBeInTheDocument();
		expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
		expect(screen.queryByText('about 2.8 kg')).not.toBeInTheDocument();
	});

	it.each([
		['the next recipe', ['another']],
		['the same recipe opened again', ['another', 'mine']],
	])(
		'says nothing on %s of an amount that failed after the page moved on (#930)',
		async (_, walk) => {
			let fail!: (said: Answered<'get_recipe'>) => void;
			const held = new Promise<Answered<'get_recipe'>>((resolve) => (fail = resolve));
			const plain = solo().get_recipe as GetRecipeOutput;
			const { kamosu, goTo } = scalable({
				get_recipe: ({ branch_id, wanted_yield }) =>
					wanted_yield ? held : { ...plain, branch_id },
			});
			await fireEvent.click(await screen.findByRole('button', { name: 'Change amounts' }));
			await fireEvent.click(await screen.findByRole('radio', { name: 'Double 8 servings' }));
			for (const branchId of walk) {
				const answered = readOf(kamosu, branchId);
				await goTo(branchId);
				await answered;
			}

			fail({ refuse: 'internal', message: 'Kamosu could not be reached.' });
			await new Promise((resolve) => setTimeout(resolve, 0));
			await tick();

			expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
			expect(screen.queryByText('Scaling needs Kamosu to be reachable.')).toBeNull();
		},
	);

	/**
	 * THE NUTRITION FIGURE CLOSES THE INGREDIENTS (#84). That
	 * placement was chosen on 21 September 2026 against four treatments drawn on both
	 * surfaces: a fourth cell in the meta strip, a line directly under the
	 * strip, this, and a place beside the Source. The list is where what goes
	 * into the dish is already the subject, and the strip keeps the three cells
	 * #81 gave it.
	 *
	 * The figure always says what it counts. 308 on its own says nothing, and
	 * the two bases do not convert into each other without a weight the recipe
	 * does not carry (GLOSSARY.md, "Nutrition").
	 */
	it('closes the Ingredients with the figure, saying what it counts', async () => {
		renderRecipe(solo({ nutrition: { calories: 308, basis: 'per_serving' } }));

		const figure = await screen.findByText('308 kcal a serving');
		const last = screen.getByText('3 tbsp Ketchup');
		const method = screen.getByText('Method');
		// Under the last Ingredient Line and above the Method: the foot of the
		// list, rather than a fifth thing floating between two sections.
		expect(figure.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
		expect(figure.compareDocumentPosition(method) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('says per 100 g where that is what the figure counts', async () => {
		renderRecipe(solo({ nutrition: { calories: 154, basis: 'per_100g' } }));

		expect(await screen.findByText('154 kcal per 100 g')).toBeInTheDocument();
	});

	it('shows no gap, no placeholder and no zero where a recipe carries none', async () => {
		// Most recipes carry no figure, and that is an ordinary state rather
		// than a missing one — so there is nothing there at all, not a dash.
		renderRecipe(solo());
		await screen.findByText('1.4 kg whole chicken');

		expect(screen.queryByText(/kcal/i)).not.toBeInTheDocument();
	});

	it('sets the written Line at full size with its Reading subordinate beneath it', async () => {
		renderRecipe(solo());

		// ADR 0002: the written line is the truth of the ingredient. The Reading
		// is Kamosu's understanding OF it and is set beneath, smaller.
		const line = await screen.findByText('1.4 kg whole chicken');
		const read = screen.getByText('1400 g chicken');
		expect(line).toBeInTheDocument();
		expect(read).toHaveClass('text-read');
		// One row, so the Reading belongs to that line and to no other.
		expect(line.closest('li')).toBe(read.closest('li'));
		// Subordinate means literally underneath it in the row, not beside it.
		expect(read.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
	});

	/**
	 * The converted line, as the Core worked it out for a metric reader of a
	 * recipe written in American measures (#49). Only the two lines that carry
	 * a Reading can produce one; the step is the one with a temperature on it.
	 */
	const CONVERTED = {
		ingredients: [null, null, null, null, 'about 45 ml'],
		steps: [null, null, null, [{ written: '190 C', measured: 'about 375 °F' }]],
	};

	it('gives the converted amount the subordinate slot, and the Reading fills in', async () => {
		renderRecipe(solo({}, undefined, CONVERTED));

		// Scaling and conversion get ONE slot with the Reading echo (ADR 0016),
		// so the ketchup line says what it means for this cook rather than
		// repeating what Kamosu understood.
		const ketchup = await screen.findByText('3 tbsp Ketchup');
		const row = ketchup.closest('li') as HTMLElement;
		const beneath = Array.from(row.querySelectorAll('.text-read')).map((node) =>
			node.textContent?.trim(),
		);
		expect(beneath).toEqual(['about 45 ml']);
		expect(screen.queryByText('3 tbsp ketchup')).not.toBeInTheDocument();

		// The line above is untouched: a conversion is never a rewrite.
		expect(ketchup).toHaveClass('text-line');

		// A line with a Reading and nothing to convert keeps the echo, because
		// a blank slot would tell this cook less than the echo does — and this
		// echo does say something: the line says `1.4 kg`, Kamosu read `1400 g`.
		const chicken = screen.getByText('1.4 kg whole chicken').closest('li') as HTMLElement;
		expect(
			Array.from(chicken.querySelectorAll('.text-read')).map((node) => node.textContent?.trim()),
		).toEqual(['1400 g chicken']);
	});

	it('says nothing beneath a line whose Reading only repeats it', async () => {
		// Since #71 Kamosu reads every line it can, so most Readings are the
		// line again in fewer words. An echo of one would be a repetition
		// ADR 0016 forbids — and, appearing on exactly the lines Kamosu
		// managed to read, the badge ADR 0002 refuses.
		renderRecipe(
			solo(
				{
					ingredients: [
						{ kind: 'ingredient' as const, text: '2 gousses d’ail' },
						{ kind: 'ingredient' as const, text: 'Za’tar' },
						{ kind: 'ingredient' as const, text: '200 g de farine' },
					],
				},
				[
					{ amount: '2', unit: 'gousses', target: 'ail', lineage_id: null },
					{ amount: null, unit: null, target: 'Za’tar', lineage_id: null },
					// The one a person corrected: the line says 200 g of flour,
					// Kamosu has been told it is 250 g of wheat flour.
					{ amount: '250', unit: 'g', target: 'farine de blé', lineage_id: null },
				],
				{ ingredients: [null, null, null], steps: SECTIONED_STEPS.map(() => null) },
			),
		);

		const beneath = async (text: string) => {
			const row = (await screen.findByText(text)).closest('li') as HTMLElement;
			return Array.from(row.querySelectorAll('.text-read')).map((node) => node.textContent?.trim());
		};

		expect(await beneath('2 gousses d’ail')).toEqual([]);
		expect(await beneath('Za’tar')).toEqual([]);
		// The corrected Reading earns its slot: it says what the line does not.
		expect(await beneath('200 g de farine')).toEqual(['250 g farine de blé']);
	});

	it('never puts two small lines under one written line', async () => {
		renderRecipe(solo({}, undefined, CONVERTED));
		await screen.findByText('3 tbsp Ketchup');

		for (const line of Array.from(document.querySelectorAll('ul li'))) {
			expect(line.querySelectorAll('.text-read').length).toBeLessThanOrEqual(1);
		}
	});

	it('offers an oven temperature straight after the one written, and rewrites nothing', async () => {
		renderRecipe(solo({}, undefined, CONVERTED));

		// The ladder's answer sits right after the temperature it converts
		// (#150, option A): an addition drawn between the Step's words, never
		// written into them (ADR 0016).
		const converted = await screen.findByText('(about 375 °F)');
		const step = converted.closest('p') as HTMLElement;
		expect(converted).toHaveClass('text-read');
		expect(step.textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'Deep fry at 190 C (about 375 °F) until crisp.',
		);
		const bare = step.cloneNode(true) as HTMLElement;
		bare.querySelectorAll('.text-read').forEach((span) => span.remove());
		expect(
			bare.textContent
				?.replace(/\u00a0/g, '')
				.replace(/\s+/g, ' ')
				.trim(),
		).toBe('Deep fry at 190 C until crisp.');

		// The step with no temperature is offered nothing at all.
		const brine = screen.getByText('Brine the chicken overnight.').closest('li') as HTMLElement;
		expect(brine.querySelector('.text-read')).toBeNull();
	});

	it('puts each conversion straight after what it converts in a Step, and changes no word', async () => {
		// Option A (#150), chosen over one line of figures beneath the Step.
		const written = 'Place 1 lb. ground chicken on the tray; preheat to 425°.';
		renderRecipe(
			solo(
				{
					steps: [
						{ kind: 'section' as const, text: 'The day before', photo: null },
						{ kind: 'step' as const, text: 'Brine the chicken overnight.', photo: null },
						{ kind: 'section' as const, text: 'On the day', photo: null },
						{ kind: 'step' as const, text: written, photo: null },
					],
				},
				undefined,
				{
					ingredients: SECTIONED.map(() => null),
					steps: [
						null,
						null,
						null,
						[
							{ written: '1 lb.', measured: 'about 455 g' },
							{ written: '425°', measured: 'about 220 °C' },
						],
					],
				},
			),
		);

		const addition = await screen.findByText('(about 455 g)');
		const paragraph = addition.closest('p') as HTMLElement;
		expect(addition).toHaveClass('text-read', 'text-ink-2');
		// The amount and its figure never break across a line (found live: "3"
		// ended one line and "oz. (about 85 g)" began the next).
		const held = addition.parentElement as HTMLElement;
		expect(held).toHaveClass('whitespace-nowrap');
		expect(held.textContent?.replace(/\s+/g, ' ')).toBe('1 lb. (about 455 g)');
		expect(paragraph.textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'Place 1 lb. (about 455 g) ground chicken on the tray; preheat to 425° (about 220 °C).',
		);
		const bare = paragraph.cloneNode(true) as HTMLElement;
		bare.querySelectorAll('.text-read').forEach((span) => span.remove());
		expect(
			bare.textContent
				?.replace(/\u00a0/g, '')
				.replace(/\s+/g, ' ')
				.trim(),
		).toBe(written);

		// The oven sits after its own temperature, with no line of its own.
		expect(paragraph.contains(screen.getByText('(about 220 °C)'))).toBe(true);
		expect(screen.queryByText('about 220 °C')).not.toBeInTheDocument();
	});

	it('redraws the converted line the moment a Reading is corrected', async () => {
		renderRecipe({
			...solo({}, undefined, CONVERTED),
			set_reading: {
				line_index: 2,
				reading: { amount: '500', unit: 'ml', target: 'frying oil', lineage_id: null },
				measured: 'about 2⅛ cups',
			},
		});

		await fireEvent.click(await screen.findByText('Some cooking oil (for deep frying)'));
		await fireEvent.input(screen.getByLabelText(/What it is/i), {
			target: { value: 'frying oil' },
		});
		await fireEvent.input(screen.getByLabelText(/^Amount$/i), { target: { value: '500' } });
		await fireEvent.input(screen.getByLabelText(/^Unit$/i), { target: { value: 'ml' } });
		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));

		// The Core answered with the line the corrected Reading now produces, so
		// the cook sees the new number rather than waiting for a refetch.
		expect(await screen.findByText('about 2⅛ cups')).toBeInTheDocument();
		expect(screen.queryByText('500 ml frying oil')).not.toBeInTheDocument();
	});

	it('shows a line with no Reading in full, and assumes no quantity anywhere', async () => {
		renderRecipe(solo());

		// "Some cooking oil (for deep frying)" has no amount in it at all, and
		// nothing read from it. ADR 0002: any code path that assumes a quantity
		// exists is a bug — so the line is simply the line.
		const line = await screen.findByText('Some cooking oil (for deep frying)');
		expect(line).toBeInTheDocument();
		const row = line.closest('li') as HTMLElement;
		expect(row.querySelector('.text-read')).toBeNull();
	});

	it('puts no mark on a line Kamosu read, nor on one it did not', async () => {
		renderRecipe(solo());
		await screen.findByText('1.4 kg whole chicken');

		// ADR 0002, and #44's own acceptance: a badge that fires sometimes
		// teaches people it fires always. Read and unread rows differ only in
		// whether a Reading is there to show.
		const read = (screen.getByText('1.4 kg whole chicken') as HTMLElement).closest(
			'li',
		) as HTMLElement;
		const unread = (screen.getByText('Some cooking oil (for deep frying)') as HTMLElement).closest(
			'li',
		) as HTMLElement;
		expect(unread.className).toBe(read.className);

		const page = document.body.textContent ?? '';
		for (const badge of [
			'unread',
			'not read',
			'unrecognised',
			'unknown quantity',
			'needs review',
		]) {
			expect(page.toLowerCase()).not.toContain(badge);
		}
	});

	it('renders a Section in either list as a real heading, not as an ingredient', async () => {
		renderRecipe(solo());

		for (const heading of ['Chicken', 'Sauce', 'The day before', 'On the day']) {
			expect(await screen.findByText(heading)).toBeInTheDocument();
		}

		// A Section is not a line of the list: it carries no marker, no Reading
		// and — in the Method — no step number.
		const sauce = (screen.getByText('Sauce') as HTMLElement).closest('li') as HTMLElement;
		expect(sauce.querySelector('.text-read')).toBeNull();
		// The two real steps are numbered 1 and 2; the Sections take no number.
		const numbers = Array.from(document.querySelectorAll('ol li'))
			.map((li) => li.querySelector('span')?.textContent?.trim())
			.filter((text) => text && /^\d+$/.test(text));
		expect(numbers).toEqual(['1', '2']);
	});

	it('corrects a Reading in place, through set_reading, making no Version', async () => {
		const { kamosu } = renderRecipe({
			...solo(),
			set_reading: {
				line_index: 2,
				reading: { amount: '500', unit: 'ml', target: 'frying oil', lineage_id: null },
				measured: null,
			},
		});

		// #32 item 193: a bad Reading is a tap to fix on screen. The gesture is
		// on the line itself, because that is what the Reading was read from.
		await fireEvent.click(await screen.findByText('Some cooking oil (for deep frying)'));
		const target = screen.getByLabelText(/What it is/i) as HTMLInputElement;
		await fireEvent.input(target, { target: { value: 'frying oil' } });
		await fireEvent.input(screen.getByLabelText(/^Amount$/i), { target: { value: '500' } });
		await fireEvent.input(screen.getByLabelText(/^Unit$/i), { target: { value: 'ml' } });
		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));

		const sent = kamosu.calls.find((call) => call.operation === 'set_reading');
		expect(sent?.input).toEqual({
			branch_id: 'mine',
			version_id: 'v_mine',
			line_index: 2,
			amount: '500',
			unit: 'ml',
			target: 'frying oil',
			lineage_id: null,
		});

		// Correcting a Reading is not an edit to the recipe: no Version is made,
		// so it can never appear in the Thread as a change to the words.
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('save_recipe_version');

		// And you are still on the recipe — the correction landed under the line.
		expect(await screen.findByText('500 ml frying oil')).toBeInTheDocument();
		expect(screen.getByText('Some cooking oil (for deep frying)')).toBeInTheDocument();
	});

	it('saves a Reading on Enter from any of its boxes (#203)', async () => {
		const user = userEvent.setup();
		const { kamosu } = renderRecipe({
			...solo(),
			set_reading: {
				line_index: 2,
				reading: { amount: '500', unit: 'ml', target: null, lineage_id: null },
				measured: null,
			},
		});

		await user.click(await screen.findByText('Some cooking oil (for deep frying)'));
		await user.type(screen.getByLabelText(/^Amount$/i), '500');
		await user.type(screen.getByLabelText(/^Unit$/i), 'ml{Enter}');

		const sent = kamosu.calls.filter((call) => call.operation === 'set_reading');
		expect(sent).toHaveLength(1);
		expect(sent[0].input).toMatchObject({ line_index: 2, amount: '500', unit: 'ml' });
	});

	/**
	 * The first of the two doors onto a Food (#107). It carries the SAVED word
	 * rather than whatever is in the box, and it hands over a word rather than
	 * an id, because a Reading has no Food id to hand — `reading_schema` keeps
	 * one out so that a Reading means the same thing in a Bundle elsewhere.
	 */
	it('offers the way to the Food a line named, carrying the word it was read from', async () => {
		renderRecipe(solo());

		await fireEvent.click(await screen.findByText('1.4 kg whole chicken'));
		const door = screen.getByRole('link', { name: /About chicken/i });
		expect(door).toHaveAttribute('href', '/foods?q=chicken');
	});

	it('offers no way to a Food where Kamosu read no Food, which has none to visit', async () => {
		// A line with no Reading is an ordinary state, not a failure (ADR 0002),
		// and there is no Food behind it to go and look at.
		renderRecipe(solo());

		await fireEvent.click(await screen.findByText('Some cooking oil (for deep frying)'));
		expect(screen.getByText('What Kamosu read')).toBeInTheDocument();
		expect(screen.queryByRole('link', { name: /^About / })).not.toBeInTheDocument();
	});

	it('clears a Reading entirely when Kamosu read nothing there', async () => {
		const { kamosu } = renderRecipe({
			...solo(),
			set_reading: { line_index: 1, reading: null, measured: null },
		});

		await fireEvent.click(await screen.findByText('1.4 kg whole chicken'));
		await fireEvent.click(screen.getByRole('button', { name: /Kamosu read nothing here/i }));

		// All three absent clears it: a line with no Reading is an ordinary
		// state, not a failure.
		expect(kamosu.calls.find((call) => call.operation === 'set_reading')?.input).toEqual({
			branch_id: 'mine',
			version_id: 'v_mine',
			line_index: 1,
			amount: null,
			unit: null,
			target: null,
			// The WHOLE Reading, every time — the pointer at a Recipe included
			// (#50, ADR 0008). Leaving it out would not leave it alone: the
			// Operation replaces what is there, so an omitted Lineage is a
			// cleared one, and a Component would quietly become an ordinary
			// ingredient the first time somebody fixed its amount.
			lineage_id: null,
		});
		expect(screen.queryByText('1400 g chicken')).not.toBeInTheDocument();
		expect(screen.getByText('1.4 kg whole chicken')).toBeInTheDocument();
	});

	/**
	 * Making a line a Component from the corrector (#87). Until this there was
	 * no way to make one from the interface at all: `set_reading` took a
	 * `lineage_id` and nothing in the app ever sent one.
	 */
	const SHELF = {
		search_recipes: {
			query: null,
			closest: false,
			recipes: [
				{
					lineage_id: 'l_brine',
					read_mark: 'm_1',
					branch_id: 'b_brine',
					head_version_id: 'v_brine',
					branches: [{ branch_id: 'b_brine', head_version_id: 'v_brine' }],
					title: 'Overnight Brine',
					language: 'en',
					language_fallback: false,
					main_photo: null,
					yield: { amount: '2', noun: 'litres' },
					matched: null,
					...writtenByMe(),
				},
			],
		},
	} as Answers;

	it('makes a line a Component by choosing a recipe, never by matching its words', async () => {
		const { kamosu } = renderRecipe({
			...solo(),
			...SHELF,
			set_reading: {
				line_index: 1,
				reading: { amount: '1.4', unit: 'kg', target: null, lineage_id: 'l_brine' },
				measured: null,
			},
		});

		await fireEvent.click(await screen.findByText('1.4 kg whole chicken'));
		// Nothing here has guessed anything: the corrector offers a way into the
		// library and suggests no recipe at all (ADR 0008).
		expect(screen.queryByText(/Overnight Brine/)).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /This line is a recipe/i }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Overnight Brine' }));

		// Chosen, the Food field is gone: a Reading names a Food or a Recipe and
		// never both, and the Core refuses a Reading claiming to be both.
		expect(screen.queryByLabelText(/What it is/i)).not.toBeInTheDocument();
		expect(screen.getByText(/will name Overnight Brine/)).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));
		expect(kamosu.calls.find((call) => call.operation === 'set_reading')?.input).toEqual({
			branch_id: 'mine',
			version_id: 'v_mine',
			line_index: 1,
			// The amount and the Unit are untouched by naming a recipe — they
			// are what says how MUCH of it is wanted (ADR 0008).
			amount: '1400',
			unit: 'g',
			target: null,
			// The Lineage, never a Branch and never a Version, so it goes on
			// resolving to whatever Branch of the brine its reader holds.
			lineage_id: 'l_brine',
		});
		// And no Version: saying a line names a recipe is a Reading, not an
		// edit to the words above it.
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('save_recipe_version');

		// The recipe IS re-read, though. A Component is not a Reading on this
		// page but the Core's unfolding of one — the title, how much of that
		// recipe is wanted, its scaled lines — and none of that can be worked
		// out here (ADR 0008). Without the re-read the page would go on drawing
		// the line exactly as it was.
		expect(kamosu.calls.filter((call) => call.operation === 'get_recipe').length).toBeGreaterThan(
			1,
		);
	});

	it('un-makes a Component, taking the line back to an ordinary one', async () => {
		const asComponent: Slot[] = [
			null,
			{ amount: '1.4', unit: 'kg', target: null, lineage_id: 'l_brine' },
			null,
			null,
			{ amount: '3', unit: 'tbsp', target: 'ketchup', lineage_id: null },
		];
		const { kamosu } = renderRecipe({
			// The Reading AND the Component the Core unfolds from it — the two
			// always arrive together, and a screen that saw one without the
			// other would be testing a state the server cannot produce.
			...solo({}, asComponent, undefined, [
				{
					path: [1],
					lineage_id: 'l_brine',
					held: true,
					stopped: false,
					branch_id: 'b_brine',
					title: 'Overnight Brine',
					share: 0.7,
					said: 'Overnight Brine · 0.7 of the recipe',
					content: null,
					readings: null,
					measured: null,
				},
			]),
			...SHELF,
			set_reading: {
				line_index: 1,
				reading: { amount: '1.4', unit: 'kg', target: 'whole chicken', lineage_id: null },
				measured: null,
			},
		});

		await fireEvent.click(await screen.findByText('1.4 kg whole chicken'));
		await fireEvent.click(screen.getByRole('button', { name: /This line is not a recipe/i }));

		// The Food field comes back, because the slot the Lineage was in is the
		// slot the Food goes in. Nothing was written to get here: un-making is
		// a draft change like every other field in the box.
		const target = screen.getByLabelText(/What it is/i) as HTMLInputElement;
		await fireEvent.input(target, { target: { value: 'whole chicken' } });
		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));

		expect(kamosu.calls.find((call) => call.operation === 'set_reading')?.input).toEqual({
			branch_id: 'mine',
			version_id: 'v_mine',
			line_index: 1,
			amount: '1.4',
			unit: 'kg',
			target: 'whole chicken',
			lineage_id: null,
		});
		// Un-making re-reads for the same reason making does: the unfolding
		// this line had is the Core's, and only the Core can say it is gone.
		expect(kamosu.calls.filter((call) => call.operation === 'get_recipe').length).toBeGreaterThan(
			1,
		);
	});

	it('re-reads when a Component keeps its recipe but changes how much is wanted', async () => {
		// The pointer is untouched here — only the amount moves. Everything that
		// says how much of the dough is wanted is the Core's, worked out from
		// that amount: the share, the sentence under the line, and the inner
		// recipe's own lines scaled by it (ADR 0008). Comparing pointers alone
		// would leave the row reading 250 g above an unfolding still at 500.
		const { kamosu } = renderRecipe({
			...solo(
				{},
				[
					null,
					{ amount: '500', unit: 'g', target: null, lineage_id: 'l_brine' },
					null,
					null,
					{ amount: '3', unit: 'tbsp', target: 'ketchup', lineage_id: null },
				],
				undefined,
				[
					{
						path: [1],
						lineage_id: 'l_brine',
						held: true,
						stopped: false,
						branch_id: 'b_brine',
						title: 'Overnight Brine',
						share: 0.5,
						said: 'Overnight Brine · ½ of the recipe',
						content: null,
						readings: null,
						measured: null,
					},
				],
			),
			...SHELF,
			set_reading: {
				line_index: 1,
				reading: { amount: '250', unit: 'g', target: null, lineage_id: 'l_brine' },
				measured: null,
			},
		});

		await fireEvent.click(await screen.findByText('1.4 kg whole chicken'));
		await fireEvent.input(screen.getByLabelText(/^Amount$/i), { target: { value: '250' } });
		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));

		expect(kamosu.calls.filter((call) => call.operation === 'get_recipe').length).toBeGreaterThan(
			1,
		);
	});

	it('hands the edit screen what each Step uses, and says when a tick did not take (#456)', async () => {
		renderRecipe({
			...solo(),
			...WROTE_MINE,
			set_step_uses: { refuse: 'internal' },
		} as Answers);
		await fireEvent.click(await inMore('Edit this recipe'));
		const buttons = await screen.findAllByRole('button', { name: 'Ingredients · none' });
		await fireEvent.click(buttons[0] as HTMLElement);
		const sheet = screen.getByRole('dialog');
		await fireEvent.click(within(sheet).getAllByRole('checkbox')[0] as HTMLElement);
		await fireEvent.click(within(sheet).getByRole('button', { name: m.step_uses_done() }));
		const save = await screen.findAllByRole('button', { name: /Save onto mine/ });
		await fireEvent.click(save[0] as HTMLElement);
		const inSheet = await screen.findAllByRole('button', { name: /Save onto mine/ });
		await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);
		expect(await screen.findByText('Saved.')).toBeInTheDocument();
		expect(screen.getByRole('alert')).toHaveTextContent(m.write_step_uses_failed());
	});

	it('asks what changed since the Version whose words the edit screen holds (#852)', async () => {
		// The recipe was read again and the comparison not yet, so the page
		// shows the comparison's words, of the Version before.
		const { kamosu } = renderRecipe(
			onTheirs({
				...WROTE_MINE,
				get_recipe: { ...marcsRecipe(), head_version_id: 'v_after' },
			}),
			'theirs',
		);
		await compared();
		const shown = divergence().theirs.head_version_id;
		await fireEvent.click(await inMore('Edit this recipe'));
		const save = await screen.findAllByRole('button', { name: /Start my own copy/ });
		await fireEvent.click(save[0] as HTMLElement);
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: /Start my own copy/ }),
		);
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'changed_since')?.input).toEqual({
				branch_id: 'theirs',
				version_id: shown,
			}),
		);
		expect(shown).not.toBe('v_after');
	});

	it('opens the edit screen again on the newer recipe, and saves from that one (#852)', async () => {
		const opened = solo().get_recipe as GetRecipeOutput;
		const before = opened.versions.at(-1)?.content;
		const { kamosu } = renderRecipe({
			...solo(),
			...WROTE_MINE,
			get_person: { person_id: 'p_x', name: 'Someone', is_operator: false },
			changed_since: ({ version_id }) =>
				version_id === 'v_newer'
					? changedSince()
					: changedSince(before, { title: 'The newer title' }),
		} as Answers);
		const saveIt = async () => {
			const save = await screen.findAllByRole('button', { name: /Save onto mine/ });
			await fireEvent.click(save[0] as HTMLElement);
			await fireEvent.click(
				within(await screen.findByRole('dialog')).getByRole('button', { name: /Save onto mine/ }),
			);
		};
		await fireEvent.click(await inMore('Edit this recipe'));
		await fireEvent.input(await screen.findByRole('textbox', { name: 'Title' }), {
			target: { value: 'What I typed' },
		});
		await saveIt();
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Start again from the newer one' }),
		);

		expect(
			await screen.findByText('This is the newer version. Carry on from here.'),
		).toBeInTheDocument();
		expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('The newer title');
		// The page reads the recipe again behind it, which leaves the typing be.
		await fireEvent.input(screen.getByRole('textbox', { name: 'Title' }), {
			target: { value: 'Newer still' },
		});
		await new Promise((done) => setTimeout(done, 20));
		expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Newer still');

		await saveIt();
		expect(await screen.findByText('Saved.')).toBeInTheDocument();
		expect(
			kamosu.calls.filter((call) => call.operation === 'save_recipe_version').map((c) => c.input),
		).toEqual([expect.objectContaining({ title: 'Newer still', base_version_id: 'v_newer' })]);
	});

	it('leaves what a save did behind when you walk to another recipe', async () => {
		// This screen is reused from one recipe to the next rather than remade,
		// so a banner that is not cleared follows you to a recipe you never
		// wrote on. Harmless for *Saved*; for #87's *a line could not be
		// marked* it is an alert about a defect that is not there.
		const { goTo } = renderRecipe({
			...solo(),
			save_recipe_version: {
				branch_id: 'mine',
				version_id: 'v_2',
				parent_version_id: 'v_mine',
				sequence: 2,
				collapsed: false,
				copied: false,
				language: 'en',
				language_offer: null,
				translates_version_id: null,
				foods_created: [],
			},
			// Walking to a second Branch makes the page ask whether the two have
			// diverged. Nothing here is about a Divergence, so it answers that
			// there is none to read.
			divergence: { refuse: 'not_found' },
		} as Answers);

		await fireEvent.click(await inMore('Edit this recipe'));
		const save = await screen.findAllByRole('button', { name: /Save onto mine/ });
		await fireEvent.click(save[0] as HTMLElement);
		const inSheet = await screen.findAllByRole('button', { name: /Save onto mine/ });
		await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);
		expect(await screen.findByText('Saved.')).toBeInTheDocument();

		await goTo('another');
		await tick();
		expect(screen.queryByText('Saved.')).not.toBeInTheDocument();
	});

	it('closes the writing screen when you walk to another recipe, and saves nothing onto it (#549)', async () => {
		// The browser's Back button moves this same screen to the recipe you
		// came from. A draft left open would be one recipe's words, saved as a
		// Version of the other.
		const { kamosu, goTo } = renderRecipe({
			...solo(),
			divergence: { refuse: 'not_found' },
		} as Answers);

		await fireEvent.click(await inMore('Edit this recipe'));
		expect(await screen.findAllByRole('button', { name: /Save onto mine/ })).not.toHaveLength(0);

		// The recipe walked to has not answered yet, so the last one is still
		// on screen. Its Edit must not open the last recipe's words under the
		// new recipe's name, so More, which holds it, waits (#935).
		const read = kamosu.client.getRecipe.bind(kamosu.client);
		kamosu.client.getRecipe = ((input) =>
			input.branch_id === 'another'
				? new Promise(() => {})
				: read(input)) as typeof kamosu.client.getRecipe;
		await goTo('another');
		await tick();
		expect(screen.queryByRole('button', { name: /Save onto/ })).toBeNull();

		expect(screen.getByRole('button', { name: 'More' })).toBeDisabled();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('save_recipe_version');
	});

	it('leaves a corrected Reading behind when you walk to another recipe (#559)', async () => {
		// A correction is laid over the line by its words, and the next recipe
		// has a line that reads the same.
		const { kamosu, goTo } = renderRecipe({
			...solo(),
			divergence: { refuse: 'not_found' },
			set_reading: {
				line_index: 2,
				reading: { amount: '500', unit: 'ml', target: 'frying oil', lineage_id: null },
				measured: null,
			},
		} as Answers);
		await fireEvent.click(await screen.findByText('Some cooking oil (for deep frying)'));
		await fireEvent.input(screen.getByLabelText(/What it is/i), {
			target: { value: 'frying oil' },
		});
		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));
		await screen.findByText('500 ml frying oil');

		// Gone at once, while the last recipe is still on screen, and still gone
		// once the next one has answered.
		const answered = readOf(kamosu, 'another');
		await goTo('another');
		await tick();
		expect(screen.queryByText('500 ml frying oil')).not.toBeInTheDocument();
		await answered;
		await tick();
		expect(screen.getByText('Some cooking oil (for deep frying)')).toBeInTheDocument();
		expect(screen.queryByText('500 ml frying oil')).not.toBeInTheDocument();
	});

	it('closes a corrector left open when you walk to another recipe (#559)', async () => {
		// Its fields hold the last recipe's Reading, and saving them would write
		// that Reading onto the new recipe's line.
		const { kamosu, goTo } = renderRecipe({
			...solo(),
			divergence: { refuse: 'not_found' },
		} as Answers);
		await fireEvent.click(await screen.findByText('Some cooking oil (for deep frying)'));
		expect(screen.getByLabelText(/What it is/i)).toBeInTheDocument();

		const answered = readOf(kamosu, 'another');
		await goTo('another');
		await tick();
		expect(screen.queryByLabelText(/What it is/i)).toBeNull();
		await answered;
		await tick();
		expect(screen.queryByLabelText(/What it is/i)).toBeNull();
		// Once the recipe walked to has answered, its own lines correct.
		await fireEvent.click(screen.getByText('Some cooking oil (for deep frying)'));
		expect(screen.getByLabelText(/What it is/i)).toBeInTheDocument();
	});

	it('opens no corrector on the last recipe while the next one is still being read (#559)', async () => {
		// Until the recipe walked to answers, the last one stays on screen. A
		// corrector opened on its line would send that line's Reading as a
		// correction of the new recipe.
		const { kamosu, goTo } = renderRecipe({
			...solo(),
			divergence: { refuse: 'not_found' },
		} as Answers);
		await screen.findByText('Some cooking oil (for deep frying)');

		const read = kamosu.client.getRecipe.bind(kamosu.client);
		kamosu.client.getRecipe = ((input) =>
			input.branch_id === 'another'
				? new Promise(() => {})
				: read(input)) as typeof kamosu.client.getRecipe;
		await goTo('another');
		await tick();

		await fireEvent.click(screen.getByText('Some cooking oil (for deep frying)'));
		await tick();
		expect(screen.queryByLabelText(/What it is/i)).toBeNull();
	});

	it('does not re-read the recipe for a correction that touches no Component', async () => {
		// The ordinary correction, which is nearly every correction. Everything
		// it changes is laid over the Readings on this page already, so a
		// refetch would be a round trip that changes nothing on screen.
		const { kamosu } = renderRecipe({
			...solo(),
			set_reading: {
				line_index: 2,
				reading: { amount: '500', unit: 'ml', target: 'frying oil', lineage_id: null },
				measured: null,
			},
		});
		await fireEvent.click(await screen.findByText('Some cooking oil (for deep frying)'));
		await fireEvent.input(screen.getByLabelText(/What it is/i), {
			target: { value: 'frying oil' },
		});
		await fireEvent.click(screen.getByRole('button', { name: /Save the Reading/i }));
		await screen.findByText('500 ml frying oil');
		expect(kamosu.calls.filter((call) => call.operation === 'get_recipe')).toHaveLength(1);
	});

	// #175, reading option 1: the unit moves into the figure, so a 9-hour
	// prove reads 9 h rather than 540 over "min cook".
	it('writes each time with its unit in the figure, in hours once it passes an hour', async () => {
		renderRecipe(solo({ prep_time_minutes: 90, cook_time_minutes: 540 }));
		const prep = (await screen.findByText('prep')).previousElementSibling;
		const cook = screen.getByText('cook').previousElementSibling;
		expect(prep).toHaveTextContent(/^1\s*h\s*30\s*min$/);
		expect(cook).toHaveTextContent(/^9\s*h$/);
		expect(screen.queryByText(/540/)).not.toBeInTheDocument();
	});

	// #175: the + on Recipes makes the recipe from its title and hands the
	// pasted lines here, where they wait for Save like a paste made here does.
	it('opens a recipe the + made from pasted text on its writing screen, filled and unsaved', async () => {
		holdPaste('mine', {
			title: 'Korean Fried Chicken',
			note: 'Best eaten the day it is fried.',
			source: null,
			ingredients: [
				{ kind: 'section', text: 'Brine' },
				{ kind: 'ingredient', text: '1 lemon' },
			],
			steps: [{ kind: 'step', text: 'Squeeze it over.' }],
		});
		const { kamosu } = renderRecipe(solo({ ingredients: [], steps: [] }));

		expect(await screen.findByDisplayValue('1 lemon')).toBeInTheDocument();
		expect(screen.getByDisplayValue('Brine')).toBeInTheDocument();
		expect(screen.getByDisplayValue('Squeeze it over.')).toBeInTheDocument();
		// What the paste said about the recipe waits in its note (#176).
		expect(screen.getByDisplayValue('Best eaten the day it is fried.')).toBeInTheDocument();
		expect(kamosu.calls.some((call) => call.operation === 'save_recipe_version')).toBe(false);
		// Held once: nothing is waiting for this recipe any more.
		expect(takePaste('mine')).toBeUndefined();
	});

	it('still opens on the paste when the page walks to that recipe rather than opening on it (#549)', async () => {
		// Walking to another recipe closes the writing screen. A paste waiting
		// for the recipe walked to must open it after that, not be closed by it.
		const { goTo } = renderRecipe({
			...solo({ ingredients: [], steps: [] }),
			divergence: { refuse: 'not_found' },
		} as Answers);
		await screen.findByRole('link', { name: 'Start cooking' });

		holdPaste('another', {
			title: 'Korean Fried Chicken',
			note: null,
			source: null,
			ingredients: [{ kind: 'ingredient', text: '1 lemon' }],
			steps: [{ kind: 'step', text: 'Squeeze it over.' }],
		});
		await goTo('another');

		expect(await screen.findByDisplayValue('1 lemon')).toBeInTheDocument();
		expect(takePaste('another')).toBeUndefined();
	});

	// #301: a page with no recipe data, read from its own text, brings its
	// page along as the Source the recipe is saved with.
	it('fills the Source of a recipe made from a page read as text', async () => {
		holdPaste('mine', {
			title: 'Vietnamese Beef Curry',
			note: null,
			source: { text: 'blog.example', link: 'https://blog.example/cari-bo.html' },
			ingredients: [{ kind: 'ingredient', text: '2 tbsp grated fresh ginger' }],
			steps: [{ kind: 'step', text: 'Simmer for an hour.' }],
		});
		renderRecipe(solo({ ingredients: [], steps: [], source: null }));

		expect(
			await screen.findByDisplayValue('https://blog.example/cari-bo.html'),
		).toBeInTheDocument();
		expect(screen.getByDisplayValue('blog.example')).toBeInTheDocument();
	});

	it('leaves a paste held for another recipe where it is', async () => {
		const draft = {
			title: 'Not this one',
			note: null,
			source: null,
			ingredients: [{ kind: 'ingredient' as const, text: 'a stray line' }],
			steps: [],
		};
		holdPaste('someone-else', draft);
		renderRecipe(solo());

		expect(await inMore('Edit this recipe')).toBeInTheDocument();
		expect(screen.queryByDisplayValue('a stray line')).not.toBeInTheDocument();
		expect(takePaste('someone-else')).toEqual(draft);
	});

	it('writes a time under an hour in minutes', async () => {
		renderRecipe(solo({ prep_time_minutes: 20, cook_time_minutes: 5 }));
		expect((await screen.findByText('prep')).previousElementSibling).toHaveTextContent(
			/^20\s*min$/,
		);
		expect(screen.getByText('cook').previousElementSibling).toHaveTextContent(/^5\s*min$/);
	});

	it('reads whole with no photo, no Yield, no times, no Note and no Source', async () => {
		renderRecipe(
			solo({
				main_photo: null,
				nutrition: null,
				source: null,
				note: null,
				yield: null,
				prep_time_minutes: null,
				cook_time_minutes: null,
			}),
		);

		// ADR 0002's degrade-gracefully rule reaches every optional field, not
		// only the quantity: what is left is a whole, cookable recipe.
		expect(await screen.findByText('1.4 kg whole chicken')).toBeInTheDocument();
		expect(screen.getByText('Brine the chicken overnight.')).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Korean Fried Chicken' })).toBeInTheDocument();

		// Nothing is left standing empty where a field used to be.
		expect(screen.queryByText(/^prep$/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/^cook$/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/^From /i)).not.toBeInTheDocument();
	});

	// ── Components (#50, ADR 0008) ───────────────────────────────────────────
	//
	// A Component is an ordinary Ingredient Line whose Reading names a Recipe
	// rather than a Food. Everything the screen shows about one — which recipe,
	// how much of it, and the three sentences for when there is nothing to
	// unfold — is worded in the Core, so what these tests hold is the LAYOUT
	// Chosen on 3 September 2026: B, the annexe.

	/** A recipe whose first line names another recipe. */
	function withComponent(
		component: Partial<GetRecipeOutput['versions'][number]['components'][number]> = {},
	): Answers {
		const answers = solo({}, [
			null,
			{ amount: '500', unit: 'g', target: null, lineage_id: 'l_dough' },
			null,
			null,
			null,
		]);
		const recipe = answers.get_recipe as GetRecipeOutput;
		recipe.versions[0].components = [
			{
				path: [1],
				lineage_id: 'l_dough',
				held: true,
				stopped: false,
				branch_id: 'b_dough',
				title: 'Neapolitan Pizza Dough',
				share: 0.5,
				said: 'Neapolitan Pizza Dough · ½ of the recipe',
				content: {
					title: 'Neapolitan Pizza Dough',
					yield: { amount: '1', noun: 'kg' },
					prep_time_minutes: null,
					cook_time_minutes: null,
					note: null,
					main_photo: null,
					nutrition: null as Nutrition,
					source: null,
					ingredients: [{ kind: 'ingredient', text: '600 g tipo 00 flour' }],
					steps: [{ kind: 'step', text: 'Knead for ten minutes.', photo: null }],
				},
				readings: [{ amount: '600', unit: 'g', target: 'flour', lineage_id: null }],
				measured: { ingredients: ['about 300 g'], steps: [null] },
				...component,
			} as GetRecipeOutput['versions'][number]['components'][number],
		];
		return answers;
	}

	it('leaves a Component closed, saying which recipe it names and how much of it', async () => {
		renderRecipe(withComponent());

		// ADR 0008: closed by default. The row says what is behind it and the
		// recipe itself is a tap away — so the dough's fifteen steps are not
		// sitting between two ingredients nobody asked to move apart.
		const said = await screen.findByRole('button', {
			name: /Neapolitan Pizza Dough · ½ of the recipe/,
		});
		expect(said).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByText('600 g tipo 00 flour')).not.toBeInTheDocument();
		expect(screen.queryByText('Knead for ten minutes.')).not.toBeInTheDocument();

		// The written line is untouched and still its own tap, as every line is.
		expect(await screen.findByText(SECTIONED[1].text)).toBeInTheDocument();
	});

	it('unfolds a Component in place and sets its method at the foot of the page', async () => {
		renderRecipe(withComponent());
		await fireEvent.click(
			await screen.findByRole('button', { name: /Neapolitan Pizza Dough · ½ of the recipe/ }),
		);

		// Its INGREDIENT LINES unfold here, already scaled by how much of that
		// recipe this line asks for — so the list stays a list you can shop from.
		const inner = await screen.findByText('600 g tipo 00 flour');
		expect(inner).toBeInTheDocument();
		expect(screen.getByText('about 300 g')).toHaveClass('text-read');

		// Its STEPS are NOT among them. Treatment B puts them at the foot, under
		// a heading of their own, and the row says where they went.
		const method = await screen.findByText('Knead for ten minutes.');
		const heading = screen.getByRole('heading', {
			level: 2,
			name: 'Neapolitan Pizza Dough · its own method',
		});
		expect(inner.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(heading.compareDocumentPosition(method) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		// The outer Method never grew the dough's Steps: composition says WHAT
		// and never WHEN (ADR 0008).
		const ownMethod = screen.getByText(SECTIONED_STEPS.find((row) => row.kind === 'step')!.text);
		expect(
			ownMethod.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();

		// And the row links to it, because the foot of the page is a long way off.
		const link = screen.getByRole('link', { name: /at the foot of the page/i });
		expect(link).toHaveAttribute('href', '#annexe-1');
		// What it lands on is the `Section` that heading is drawn by (#762).
		expect(heading.closest('section')).toHaveAttribute('id', 'annexe-1');
	});

	it('folds a Component away again, method and all', async () => {
		renderRecipe(withComponent());
		const said = await screen.findByRole('button', {
			name: /Neapolitan Pizza Dough · ½ of the recipe/,
		});
		await fireEvent.click(said);
		expect(await screen.findByText('Knead for ten minutes.')).toBeInTheDocument();

		await fireEvent.click(said);
		// The foot of the page holds exactly what the list above says is open.
		expect(screen.queryByText('Knead for ten minutes.')).not.toBeInTheDocument();
		expect(screen.queryByText('600 g tipo 00 flour')).not.toBeInTheDocument();
	});

	it('leaves a sentence rather than a hole where the recipe is not here', async () => {
		renderRecipe(
			withComponent({
				held: false,
				branch_id: null,
				title: null,
				share: null,
				said: 'Kamosu does not have this recipe.',
				content: null,
				readings: null,
				measured: null,
			}),
		);

		// The written line still reads correctly — it was always the truth
		// (ADR 0002) — and beneath it one sentence, with nothing to tap: a
		// missing recipe is not a door.
		expect(await screen.findByText(SECTIONED[1].text)).toBeInTheDocument();
		const said = await screen.findByText('Kamosu does not have this recipe.');
		expect(said).toHaveClass('text-read');
		expect(said.tagName).toBe('SPAN');
		expect(said.closest('button')).toBeNull();
	});

	it('says plainly where unfolding stopped at a repeat', async () => {
		renderRecipe(
			withComponent({
				stopped: true,
				branch_id: null,
				share: null,
				said: 'Pizza Margherita is already open above — Kamosu stops here.',
				content: null,
				readings: null,
				measured: null,
			}),
		);

		// A cycle is never refused (ADR 0008); it stops, and says so. Nothing to
		// open, because there is nothing behind it.
		const said = await screen.findByText(
			'Pizza Margherita is already open above — Kamosu stops here.',
		);
		expect(said.tagName).toBe('SPAN');
		expect(said.closest('button')).toBeNull();
	});

	// ---- planning it (#486) ---------------------------------------------------

	it('plans the version on screen on a day, at an amount, and says where it went (#486)', async () => {
		const { kamosu } = scalable({
			get_meal_plan: { planned_meals: [] },
			plan_recipe: { planned_meal: null },
		});
		await screen.findByText('Amounts for 4 servings');
		await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByRole('button', { name: 'Choose a day' })).toBeDisabled();
		const tomorrow = addDays(today(), 1);
		await fireEvent.click(within(sheet).getByRole('radio', { name: /^Tomorrow · / }));
		// − and + are behind Another amount, as everywhere how much is asked (#651).
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Another amount' }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'One more' }));
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Plan it for / }));

		expect(kamosu.calls).toContainEqual({
			operation: 'plan_recipe',
			input: {
				branch_id: 'mine',
				day: tomorrow,
				planned_yield: { amount: '5', noun: 'servings' },
			},
		});
		const said = await screen.findByRole('status', { name: '' });
		expect(said).toHaveTextContent(/^Planned for .*, for 5 servings\./);
		expect(within(said).getByRole('link', { name: 'See the plan' })).toHaveAttribute(
			'href',
			`/plan?week=${mondayOf(tomorrow)}`,
		);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it.each([
		[
			'es',
			/^Planificarla para el \p{L}+, \d+ de \p{L}+$/u,
			/^Planificarla para la semana que viene$/,
			/^Planificada para el \p{L}+, \d+ de \p{L}+\.$/u,
			/^Planificada para el \p{L}+, \d+ de \p{L}+, para 5 servings\.$/u,
			/^Quitada del plan para el \p{L}+, \d+ de \p{L}+\.$/u,
			/^Planificada para cualquier día de la semana que viene\.$/,
			/^Planificada para cualquier día de la semana que viene, para 5 servings\.$/,
			/^Quitada del plan para cualquier día de la semana que viene\.$/,
		],
		[
			'fr',
			/^La planifier pour le \p{L}+ \d+(er)? \p{L}+$/u,
			/^La planifier pour la semaine prochaine$/,
			/^Planifiée pour le \p{L}+ \d+(er)? \p{L}+\.$/u,
			/^Planifiée pour le \p{L}+ \d+(er)? \p{L}+, pour 5 servings\.$/u,
			/^Retirée du planning pour le \p{L}+ \d+(er)? \p{L}+\.$/u,
			/^Planifiée pour n'importe quel jour de la semaine prochaine\.$/,
			/^Planifiée pour n'importe quel jour de la semaine prochaine, pour 5 servings\.$/,
			/^Retirée du planning pour n'importe quel jour de la semaine prochaine\.$/,
		],
	] as const)(
		'puts the article before a day it plans in %s (#720)',
		async (
			locale,
			onDay,
			inWeek,
			plannedDay,
			plannedDayAmount,
			undoneDay,
			plannedAny,
			plannedAnyAmount,
			undoneAny,
		) => {
			setLocale(locale, { reload: false });
			try {
				const { cooked, ...meal } = plannedOn(
					addDays(today(), 1),
					'mine',
					'Korean Fried Chicken',
					'pm_00000000000000aa',
				);
				void cooked;
				scalable({
					get_meal_plan: { planned_meals: [] },
					plan_recipe: { planned_meal: meal },
					remove_planned_meal: { planned_meal: meal },
				});
				const tomorrow = new RegExp(`^${m.plan_tomorrow_day({ day: '' })}`);
				// Plans it as written, or at 5 servings, and answers the card that says so.
				const plan = async (row: RegExp | string, button: RegExp, more: boolean, says: RegExp) => {
					const act = await screen.findByRole('button', { name: m.recipe_act_plan() });
					await vi.waitFor(() => expect(act).toBeEnabled());
					await fireEvent.click(act);
					const sheet = await screen.findByRole('dialog');
					await fireEvent.click(within(sheet).getByRole('radio', { name: row }));
					if (more) {
						await fireEvent.click(
							within(sheet).getByRole('button', { name: m.how_much_another() }),
						);
						await fireEvent.click(within(sheet).getByRole('button', { name: m.how_much_more() }));
					}
					await fireEvent.click(within(sheet).getByRole('button', { name: button }));
					return (await screen.findByText(says)).closest('section')!;
				};

				for (const [row, button, planned, plannedAmount, undone] of [
					[tomorrow, onDay, plannedDay, plannedDayAmount, undoneDay],
					[m.plan_any_next_week(), inWeek, plannedAny, plannedAnyAmount, undoneAny],
				] as const) {
					await plan(row, button, false, planned);
					const card = await plan(row, button, true, plannedAmount);
					await fireEvent.click(within(card).getByRole('button', { name: m.recipe_added_undo() }));
					expect(await screen.findByText(undone)).toBeInTheDocument();
				}
			} finally {
				setLocale('en', { reload: false });
			}
		},
	);

	it('plans the version on screen on any day of a week, and says so (#487)', async () => {
		const { kamosu } = scalable({
			get_meal_plan: { planned_meals: [] },
			plan_recipe: { planned_meal: null },
		});
		await screen.findByText('Amounts for 4 servings');
		await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
		const sheet = await screen.findByRole('dialog');
		const nextMonday = addDays(mondayOf(today()), 7);
		await fireEvent.click(within(sheet).getByRole('radio', { name: 'Any day next week' }));
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Plan it for next week' }));

		expect(kamosu.calls).toContainEqual({
			operation: 'plan_recipe',
			input: { branch_id: 'mine', week: nextMonday },
		});
		const said = await screen.findByRole('status', { name: '' });
		expect(said).toHaveTextContent(/^Planned for any day next week\./);
		expect(within(said).getByRole('link', { name: 'See the plan' })).toHaveAttribute(
			'href',
			`/plan?week=${nextMonday}`,
		);
	});

	/** A Planned Meal on a day, as `get_meal_plan` answers it. */
	const plannedOn = (day: string, branch_id: string, title: string, id: string) => ({
		planned_meal_id: id,
		week: mondayOf(day),
		day,
		position: 0,
		branch_id,
		words: null,
		title,
		gone: false,
		planned_yield: null,
		written_yield: { amount: '4', noun: 'servings' },
		yield_nouns: { one: 'serving', many: 'servings' },
		main_photo: null,
		sent_factor: null,
		sent_at: null,
		cooked: false,
	});

	it('shows the recipe joining what a day holds, and only the chosen day as chosen (#654)', async () => {
		const tomorrow = addDays(today(), 1);
		const later = addDays(today(), 3);
		scalable({
			get_meal_plan: {
				planned_meals: [
					plannedOn(tomorrow, 'b_katsu', 'Katsu Curry', 'pm_0000000000000001'),
					plannedOn(later, 'mine', 'Korean Fried Chicken', 'pm_0000000000000002'),
				],
			},
		});
		await screen.findByText('Amounts for 4 servings');
		await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
		const sheet = await screen.findByRole('dialog', { name: 'Plan Korean Fried Chicken' });

		// Nothing looks chosen before something is: "any day" is a row like the others.
		const anyDay = within(sheet).getByRole('radio', { name: /^Any day this week/ });
		expect(anyDay.closest('label')).not.toHaveClass('bg-ground-2');
		expect(anyDay.closest('label')).not.toHaveClass('bg-card');

		const tomorrowRow = (await within(sheet).findByText('Katsu Curry')).closest('label')!;
		expect(within(tomorrowRow).queryByText('+ Korean Fried Chicken')).toBeNull();
		await fireEvent.click(within(tomorrowRow).getByRole('radio'));

		// The day keeps what it held, and the recipe is seen joining it (ADR 0058).
		expect(tomorrowRow).toHaveClass('bg-card');
		expect(within(tomorrowRow).getByText('Katsu Curry')).toBeInTheDocument();
		expect(within(tomorrowRow).getByText('+ Korean Fried Chicken')).toBeInTheDocument();
		expect(anyDay.closest('label')).not.toHaveClass('bg-card');

		// A day that already holds this recipe says so in the accent.
		const its = within(sheet).getByText('Korean Fried Chicken', { selector: '.text-accent' });
		expect(its.closest('label')).not.toBe(tomorrowRow);
	});

	it('takes a meal just planned back off with Undo, and says so (#654)', async () => {
		const tomorrow = addDays(today(), 1);
		// A write answers the meal without whether it was cooked (#489).
		const { cooked, ...planned } = plannedOn(
			tomorrow,
			'mine',
			'Korean Fried Chicken',
			'pm_00000000000000aa',
		);
		void cooked;
		const { kamosu } = scalable({
			get_meal_plan: { planned_meals: [] },
			plan_recipe: { planned_meal: planned },
			remove_planned_meal: { planned_meal: planned },
		});
		await screen.findByText('Amounts for 4 servings');
		await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(within(sheet).getByRole('radio', { name: /^Tomorrow · / }));
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Plan it for / }));

		const said = await screen.findByText(/^Planned for /);
		const card = said.closest('section')!;
		expect(within(card).getByRole('link', { name: 'See the plan' })).toHaveAttribute(
			'href',
			`/plan?week=${mondayOf(tomorrow)}`,
		);
		// Plan stays Plan: pressing it again plans the recipe once more.
		expect(screen.getByRole('button', { name: 'Plan' })).toBeInTheDocument();

		await fireEvent.click(within(card).getByRole('button', { name: 'Undo' }));
		expect(kamosu.calls).toContainEqual({
			operation: 'remove_planned_meal',
			input: { planned_meal_id: 'pm_00000000000000aa' },
		});
		expect(await screen.findByText(/^Taken off the plan for /)).toBeInTheDocument();
		expect(screen.queryByText(/^Planned for /)).toBeNull();
	});

	it('says so when Undo could not take a meal back off, and keeps the card (#654)', async () => {
		const tomorrow = addDays(today(), 1);
		const { cooked, ...planned } = plannedOn(
			tomorrow,
			'mine',
			'Korean Fried Chicken',
			'pm_00000000000000aa',
		);
		void cooked;
		scalable({
			get_meal_plan: { planned_meals: [] },
			plan_recipe: { planned_meal: planned },
			remove_planned_meal: { refuse: 'internal' as const },
		});
		await screen.findByText('Amounts for 4 servings');
		await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(within(sheet).getByRole('radio', { name: /^Tomorrow · / }));
		await fireEvent.click(within(sheet).getByRole('button', { name: /^Plan it for / }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

		expect(await screen.findByRole('alert')).toHaveTextContent("That didn't save.");
		expect(screen.getByText(/^Planned for /)).toBeInTheDocument();
	});

	it('says a refused Undo at the top once another act has taken its card (#945)', async () => {
		const { cooked, ...planned } = plannedOn(
			addDays(today(), 1),
			'mine',
			'Korean Fried Chicken',
			'pm_00000000000000aa',
		);
		void cooked;
		const taken = heldBack<Answered<'remove_planned_meal'>>();
		scalable({
			get_meal_plan: { planned_meals: [] },
			plan_recipe: { planned_meal: planned },
			remove_planned_meal: () => taken.answer,
			note_recipe_opened: { lineage_id: 'l_1', opened_at: '2026-09-22T00:00:00Z' },
			shopping_basis: { refuse: 'not_found' },
		});
		await screen.findByText('Amounts for 4 servings');
		const planIt = async () => {
			await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
			const sheet = await screen.findByRole('dialog');
			await fireEvent.click(within(sheet).getByRole('radio', { name: /^Tomorrow · / }));
			await fireEvent.click(within(sheet).getByRole('button', { name: /^Plan it for / }));
		};
		await planIt();
		await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
		await planIt();
		await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		taken.release({ refuse: 'internal', message: 'The disk is full.' });

		expect(
			await screen.findByRole('alert', {
				name: 'Korean Fried Chicken was not taken off your plan',
			}),
		).toHaveTextContent('The disk is full.');
	});

	it('opens a recipe planned as written as written, whatever the list holds (#486)', async () => {
		const { kamosu } = scalable(
			{
				get_shopping_list: {
					chosen: [
						{
							branch_id: 'mine',
							title: 'Korean Fried Chicken',
							gone: false,
							shopping_yield: { amount: '8', noun: 'servings' },
							written_yield: { amount: '4', noun: 'servings' },
							yield_nouns: { one: 'serving', many: 'servings' },
						},
					],
					rows: [],
				},
			},
			{ openAt: null },
		);
		expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'get_shopping_list')).toBe(true),
		);
		await tick();
		const asked = kamosu.calls
			.filter((call) => call.operation === 'get_recipe')
			.map((call) => (call.input as { wanted_yield?: unknown }).wanted_yield);
		expect(asked).toEqual([null]);
		expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
	});

	it('opens a recipe planned as written with no network, from the copy the phone holds (#486)', async () => {
		const plain = solo().get_recipe as GetRecipeOutput;
		const { kamosu } = renderRecipe(
			{
				...solo(),
				get_shopping_list: { chosen: [], rows: [] },
				get_recipe: (input) => {
					if (!('wanted_yield' in input)) return plain;
					throw new OperationError('get_recipe', 'internal', 'Kamosu could not be reached.', {
						reached: false,
					});
				},
			},
			'mine',
			{ openAt: null },
		);
		expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
		expect(kamosu.calls.filter((call) => call.operation === 'get_recipe')).toHaveLength(2);
	});

	it('opens a recipe planned at an amount with no network, as written, saying scaling needs Kamosu (#838)', async () => {
		// The phone keeps the recipe as written, never at the Plan's amount, so
		// with no network the page reads that copy, as the Shopping List's
		// amount does, rather than saying the recipe could not be read.
		const plain = solo().get_recipe as GetRecipeOutput;
		const { kamosu } = renderRecipe(
			{
				...solo(),
				get_shopping_list: { chosen: [], rows: [] },
				get_recipe: (input) => {
					if (!('wanted_yield' in input)) return plain;
					throw new OperationError('get_recipe', 'internal', 'Kamosu could not be reached.', {
						reached: false,
					});
				},
			},
			'mine',
			{ openAt: { amount: '6', noun: 'servings' } },
		);
		expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
		expect(screen.getByRole('alert')).toHaveTextContent('Scaling needs Kamosu to be reachable.');
		expect(screen.queryByText('This recipe could not be read')).not.toBeInTheDocument();
		expect(
			kamosu.calls
				.filter((call) => call.operation === 'get_recipe')
				.map((call) => (call.input as { wanted_yield?: unknown }).wanted_yield),
		).toEqual([{ amount: '6', noun: 'servings' }, undefined]);
	});

	it.each([
		['as written', null],
		['at an amount', { amount: '6', noun: 'servings' }],
	])(
		"opens a recipe planned %s with no network, never at the Shopping List's amount (#838)",
		async (_, openAt) => {
			const plain = solo().get_recipe as GetRecipeOutput;
			const { kamosu } = renderRecipe(
				{
					...solo(),
					get_shopping_list: {
						chosen: [
							{
								branch_id: 'mine',
								title: 'Katsu Curry',
								gone: false,
								shopping_yield: { amount: '8', noun: 'servings' },
								written_yield: { amount: '4', noun: 'servings' },
								yield_nouns: { one: 'serving', many: 'servings' },
							},
						],
						rows: [],
					},
					// The phone kept the read at the list's amount, as it does once
					// the recipe was opened online from the list.
					get_recipe: (input) => {
						if (!('wanted_yield' in input)) return plain;
						const wanted = input.wanted_yield as { amount: string } | null;
						if (wanted?.amount === '8')
							return {
								...plain,
								versions: [{ ...plain.versions[0], scaled_to: { amount: '8', noun: 'servings' } }],
							};
						throw new OperationError('get_recipe', 'internal', 'Kamosu could not be reached.', {
							reached: false,
						});
					},
				},
				'mine',
				{ openAt },
			);
			expect(await screen.findByText('Amounts for 4 servings')).toBeInTheDocument();
			await vi.waitFor(() =>
				expect(kamosu.calls.some((call) => call.operation === 'get_shopping_list')).toBe(true),
			);
			await tick();
			expect(screen.getByText('Amounts for 4 servings')).toBeInTheDocument();
			expect(
				kamosu.calls
					.filter((call) => call.operation === 'get_recipe')
					.map(
						(call) => (call.input as { wanted_yield?: { amount: string } }).wanted_yield?.amount,
					),
			).not.toContain('8');
		},
	);

	it('opens at the amount a planned recipe names (#486)', async () => {
		const { kamosu } = scalable({}, { openAt: { amount: '8', noun: 'servings' } });
		expect(await screen.findByText('Amounts for 8 servings')).toBeInTheDocument();
		expect(kamosu.calls.find((call) => call.operation === 'get_recipe')?.input).toEqual({
			branch_id: 'mine',
			wanted_yield: { amount: '8', noun: 'servings' },
		});
	});
});

/**
 * Correcting a Reading where a Divergence is on the page. The gesture belongs
 * to the recipe, not to the marking.
 */
describe('correcting a Reading beside a Divergence', () => {
	it('offers the corrector on every line of your own version', async () => {
		renderRecipe();
		expect(await screen.findByText('¼ cup honey')).toBeInTheDocument();
		expect(screen.getByText('¼ cup honey').closest('button')).toBeInTheDocument();
		expect(
			screen.getByText('1 cup potato starch (or corn starch)').closest('button'),
		).toBeInTheDocument();
	});

	it('closes an open panel when the marking is put away', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();

		// Putting the marks away rebuilds the list from a different set of
		// rows, so an open panel would reopen on whatever line lands at that index.
		await fireEvent.click(await screen.findByText('¾ cup potato starch'));
		expect(screen.getByRole('button', { name: /Write this into mine/i })).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: /Hide them/i }));
		expect(screen.queryByRole('button', { name: /Write this into mine/i })).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /Show them/i }));
		expect(await screen.findByText('¾ cup potato starch')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Write this into mine/i })).not.toBeInTheDocument();
	});
});

describe('a Sheet (#75)', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const sheetJob = {
		id: 'j_sheet',
		operation: 'make_sheet',
		status: 'completed' as const,
		progress: {},
		error: null,
		errorCode: null,
		created_at: '2026-09-19T20:00:00.000Z',
		updated_at: '2026-09-19T20:00:01.000Z',
		result: {
			file_name: 'Korean Fried Chicken.pdf',
			fetch_at: '/api/sheets/j_sheet',
			paper: 'a4',
			pages: 1,
			kept_as: 's_0-1.pdf',
		},
	};

	it('asks the server to set this recipe, waits on the Job, and opens the PDF in a tab', async () => {
		// The tab is opened at the tap and filled once the Job ends: a tab
		// opened from a promise is one a browser may block.
		const tab = { location: { href: '' }, close: vi.fn() };
		const open = vi.fn(() => tab);
		vi.stubGlobal('open', open);
		const { kamosu } = renderRecipe({
			...forked(),
			make_sheet: { job_id: 'j_sheet' },
			get_job: sheetJob,
		});
		await screen.findByText('This recipe, 2 versions');

		await fireEvent.click(await inMore(/Print this recipe/i));
		expect(open).toHaveBeenCalledWith('', '_blank');
		await vi.waitFor(() => expect(tab.location.href).toBe('/api/sheets/j_sheet'));
		expect(kamosu.calls.find((call) => call.operation === 'make_sheet')?.input).toEqual({
			branch_id: 'mine',
		});
	});

	it('says so when the sheet could not be made, and closes the tab it opened', async () => {
		const tab = { location: { href: '' }, close: vi.fn() };
		vi.stubGlobal(
			'open',
			vi.fn(() => tab),
		);
		renderRecipe({
			...forked(),
			make_sheet: { job_id: 'j_sheet' },
			get_job: { ...sheetJob, status: 'failed', result: null, error: 'no such Branch' },
		});
		await screen.findByText('This recipe, 2 versions');

		await fireEvent.click(await inMore(/Print this recipe/i));
		expect(await screen.findByRole('alert')).toHaveTextContent(/could not be made/);
		expect(tab.close).toHaveBeenCalled();
	});

	it('says a sheet still being set is still being set, and opens it when it is ready (#117)', () =>
		withTheClockFaked(async () => {
			const tab = { location: { href: '' }, close: vi.fn() };
			vi.stubGlobal(
				'open',
				vi.fn(() => tab),
			);
			renderRecipe({
				...forked(),
				make_sheet: { job_id: 'j_sheet' },
				get_job: outlivingTheWait(
					{ ...sheetJob, status: 'running' as const, result: null },
					sheetJob,
				),
			});
			await screen.findByText('This recipe, 2 versions');

			await fireEvent.click(await inMore(/Print this recipe/i));
			// Several lines on this screen are statuses, so the sentence is found by
			// its words and then checked for the role.
			expect(await screen.findByText(/The sheet is taking a while/)).toHaveAttribute(
				'role',
				'status',
			);
			expect(screen.queryByText(/could not be made/)).not.toBeInTheDocument();
			// Not offered again while being set: `MoreSheet` holds that, tested
			// below, since on a faked clock the sheet the tap closed never leaves.

			// The wait goes on, and the Sheet lands in the tab that was promised.
			await vi.waitFor(() => expect(tab.location.href).toBe('/api/sheets/j_sheet'));
			expect(tab.close).not.toHaveBeenCalled();
		}));

	it('is not offered again while one is being set: a second press is a second tab', async () => {
		const paper = {
			printing: 'stillSetting',
			setting: true,
			sharing: false,
			share: () => {},
		} as unknown as ComponentProps<typeof MoreSheet>['paper'];
		const nothing = () => {};
		render(MoreSheet, {
			props: {
				branchId: 'mine',
				paper,
				deletes: true,
				onEdit: nothing,
				onTranslate: nothing,
				onPrint: nothing,
				onRename: nothing,
				onDelete: nothing,
				onClose: nothing,
			},
		});
		expect(await screen.findByRole('button', { name: /Setting the sheet/ })).toBeDisabled();
	});

	/** A Sheet still being set, asked for and outwaited, on the recipe `mine`. */
	async function stillSetting() {
		const tab = { location: { href: '' }, close: vi.fn() };
		vi.stubGlobal(
			'open',
			vi.fn(() => tab),
		);
		const rendered = renderRecipe({
			...forked(),
			make_sheet: { job_id: 'j_sheet' },
			get_job: outlivingTheWait({ ...sheetJob, status: 'running' as const, result: null }),
		});
		await screen.findByText('This recipe, 2 versions');
		await fireEvent.click(await inMore(/Print this recipe/i));
		await screen.findByText(/The sheet is taking a while/);
		return { tab, ...rendered };
	}

	it('stops waiting on a sheet, and closes its empty tab, when the cook walks to another recipe (#117)', () =>
		withTheClockFaked(async () => {
			const { tab, goTo } = await stillSetting();

			await goTo('theirs');

			await vi.waitFor(() => expect(tab.close).toHaveBeenCalled());
			// The sheet was the last recipe's: this one offers its own.
			expect(screen.queryByText(/The sheet is taking a while/)).not.toBeInTheDocument();
			expect(await inMore(/Print this recipe/)).toBeEnabled();
		}));

	it('stops waiting on a sheet, and closes its empty tab, when the screen closes (#117)', () =>
		withTheClockFaked(async () => {
			const { tab } = await stillSetting();

			cleanup();

			await vi.waitFor(() => expect(tab.close).toHaveBeenCalled());
			expect(tab.location.href).toBe('');
		}));

	describe('in the app installed on an iPhone (#149)', () => {
		const installedApple = { installed: true, apple: true };

		/**
		 * The share sheet, as iOS offers it to an installed app. `canShare` says
		 * yes to one PDF; `share` answers what the test says.
		 */
		function theShareSheet(answer: () => Promise<void> = async () => {}) {
			const share = vi.fn<(data: ShareData) => Promise<void>>(() => answer());
			const canShare = vi.fn(
				(data?: ShareData) =>
					data?.files?.length === 1 && data.files[0]?.type === 'application/pdf',
			);
			Object.defineProperty(navigator, 'share', { value: share, configurable: true });
			Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
			return share;
		}

		/** `/api/sheets/…` as the server answers it, headers and all. */
		function theSheetRoute() {
			const fetch = vi.fn(
				async () =>
					new Response('%PDF-1.7', {
						headers: {
							'content-type': 'application/pdf',
							'content-disposition':
								'inline; filename="Korean Fried Chicken.pdf"; filename*=UTF-8\'\'Korean%20Fried%20Chicken.pdf',
						},
					}),
			);
			return { fetch, files: realFiles(fetch as unknown as typeof globalThis.fetch) };
		}

		afterEach(() => {
			Reflect.deleteProperty(navigator, 'share');
			Reflect.deleteProperty(navigator, 'canShare');
		});

		/** Print tapped and the Sheet ready: the button now shares it. */
		async function readyToShare(
			share = theShareSheet(),
			answers: Answers = { ...forked(), make_sheet: { job_id: 'j_sheet' }, get_job: sheetJob },
		) {
			const open = vi.fn();
			vi.stubGlobal('open', open);
			const route = theSheetRoute();
			const rendered = renderRecipe(answers, 'mine', {
				device: installedApple,
				files: route.files,
			});
			await screen.findByText('This recipe, 2 versions');
			await fireEvent.click(await inMore(/Print this recipe/i));
			const button = await screen.findByRole('button', { name: 'Share the sheet' });
			return { open, share, route, button, ...rendered };
		}

		it('opens no tab, and shares the Sheet as one PDF named as the server named it', async () => {
			const { open, share, route, button } = await readyToShare();

			expect(open).not.toHaveBeenCalled();
			expect(route.fetch).toHaveBeenCalledWith('/api/sheets/j_sheet');
			await fireEvent.click(button);

			expect(share).toHaveBeenCalledTimes(1);
			const files = share.mock.calls[0]?.[0].files ?? [];
			expect(files).toHaveLength(1);
			expect(files[0]?.name).toBe('Korean Fried Chicken.pdf');
			expect(files[0]?.type).toBe('application/pdf');
		});

		it('shares in the tap itself, with the file already fetched', async () => {
			const { share, route, button } = await readyToShare();
			const fetchedBefore = route.fetch.mock.calls.length;

			// Not awaited: the share sheet must be asked for before the tap's
			// handler gives the browser back, or iOS no longer counts the tap.
			const tapped = fireEvent.click(button);
			expect(share).toHaveBeenCalledTimes(1);
			expect(route.fetch).toHaveBeenCalledTimes(fetchedBefore);
			await tapped;
		});

		it('keeps the Sheet ready, and says nothing went wrong, when the share sheet is closed', async () => {
			const share = theShareSheet(async () => {
				throw new DOMException('Share canceled', 'AbortError');
			});
			const { button } = await readyToShare(share);

			await fireEvent.click(button);
			await tick();

			expect(screen.queryByText(/could not be made/)).not.toBeInTheDocument();
			const again = screen.getByRole('button', { name: 'Share the sheet' });
			expect(again).toBeEnabled();
			await fireEvent.click(again);
			expect(share).toHaveBeenCalledTimes(2);
			expect(share.mock.calls[1]?.[0].files?.[0]).toBe(share.mock.calls[0]?.[0].files?.[0]);
		});

		it('says the sheet could not be made when the share sheet refuses it', async () => {
			const share = theShareSheet(async () => {
				throw new DOMException('Not allowed', 'NotAllowedError');
			});
			const { button } = await readyToShare(share);

			await fireEvent.click(button);

			expect(await screen.findByRole('alert')).toHaveTextContent(/could not be made/);
			expect(await inMore(/Print this recipe/i)).toBeEnabled();
		});

		it('offers a fresh sheet once one has been shared', async () => {
			const { button } = await readyToShare();

			await fireEvent.click(button);

			expect(await inMore(/Print this recipe/i)).toBeEnabled();
		});

		it('shares a Sheet already on the phone while the server is out of reach', async () => {
			const { share } = await readyToShare();
			Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
			try {
				window.dispatchEvent(new Event('offline'));
				await tick();

				await fireEvent.click(screen.getByRole('button', { name: 'Share the sheet' }));
				expect(share).toHaveBeenCalledTimes(1);
			} finally {
				Reflect.deleteProperty(navigator, 'onLine');
			}
		});

		it('drops the Sheet ready to share when the cook walks to another recipe', async () => {
			const { goTo } = await readyToShare();

			await goTo('theirs');

			expect(await inMore(/Print this recipe/i)).toBeEnabled();
			expect(screen.queryByRole('button', { name: 'Share the sheet' })).not.toBeInTheDocument();
		});

		it('says a slow sheet can be shared when it is ready, and not that it opens', () =>
			withTheClockFaked(async () => {
				theShareSheet();
				vi.stubGlobal('open', vi.fn());
				renderRecipe(
					{
						...forked(),
						make_sheet: { job_id: 'j_sheet' },
						get_job: outlivingTheWait(
							{ ...sheetJob, status: 'running' as const, result: null },
							sheetJob,
						),
					},
					'mine',
					{ device: installedApple, files: theSheetRoute().files },
				);
				await screen.findByText('This recipe, 2 versions');
				await fireEvent.click(await inMore(/Print this recipe/i));

				expect(
					await screen.findByText(/Stay on this page and you can share it when it is ready/),
				).toHaveAttribute('role', 'status');
				expect(await screen.findByRole('button', { name: 'Share the sheet' })).toBeEnabled();
			}));

		it.each([
			['a Safari tab on an iPhone', { installed: false, apple: true }],
			['an installed app that is not on Apple', { installed: true, apple: false }],
		])('still opens the Sheet in a tab in %s', async (_, device) => {
			const share = theShareSheet();
			const tab = { location: { href: '' }, close: vi.fn() };
			const open = vi.fn(() => tab);
			vi.stubGlobal('open', open);
			const route = theSheetRoute();
			renderRecipe({ ...forked(), make_sheet: { job_id: 'j_sheet' }, get_job: sheetJob }, 'mine', {
				device,
				files: route.files,
			});
			await screen.findByText('This recipe, 2 versions');

			await fireEvent.click(await inMore(/Print this recipe/i));

			expect(open).toHaveBeenCalledWith('', '_blank');
			await vi.waitFor(() => expect(tab.location.href).toBe('/api/sheets/j_sheet'));
			expect(route.fetch).not.toHaveBeenCalled();
			expect(share).not.toHaveBeenCalled();
		});

		it('still opens the Sheet in a tab where the phone cannot share a file', async () => {
			const tab = { location: { href: '' }, close: vi.fn() };
			vi.stubGlobal(
				'open',
				vi.fn(() => tab),
			);
			renderRecipe({ ...forked(), make_sheet: { job_id: 'j_sheet' }, get_job: sheetJob }, 'mine', {
				device: installedApple,
				files: theSheetRoute().files,
			});
			await screen.findByText('This recipe, 2 versions');

			await fireEvent.click(await inMore(/Print this recipe/i));

			await vi.waitFor(() => expect(tab.location.href).toBe('/api/sheets/j_sheet'));
		});
	});
});

describe('on the phone (#76)', () => {
	const kept = new Date(2026, 8, 12);

	function offlineWithKeptCopy() {
		Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
		vi.stubGlobal('caches', {
			match: async () =>
				new Response('{}', { headers: { 'x-kamosu-kept': String(kept.getTime()) } }),
		});
	}

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, 'onLine');
		localStorage.clear();
	});

	it('says offline that a recipe the phone’s library does not hold is a copy, and from when', async () => {
		localStorage.setItem('kamosu.library', JSON.stringify({ held: ['another'] }));
		offlineWithKeptCopy();
		renderRecipe();
		expect(await screen.findByText(`Kept from ${aDate(kept)}`)).toBeInTheDocument();
	});

	it('says nothing of the kind before the phone knows what its library holds', async () => {
		offlineWithKeptCopy();
		renderRecipe();
		await screen.findByText('This recipe, 2 versions');
		expect(screen.queryByText(/Kept from/)).not.toBeInTheDocument();
	});

	it('says nothing of the kind about a recipe the library holds', async () => {
		localStorage.setItem(
			'kamosu.library',
			JSON.stringify({ filledAt: Date.now(), held: ['mine'] }),
		);
		offlineWithKeptCopy();
		renderRecipe();
		await screen.findByText('This recipe, 2 versions');
		expect(screen.queryByText(/Kept from/)).not.toBeInTheDocument();
	});
});

/**
 * Deleting this recipe (#120).
 *
 * The three facts the confirmation owes a person are what these assert: which
 * recipe, that the cooking history stays, and the Share Link only when one is
 * live. The fourth thing tested is that nothing happens until it is confirmed.
 */
/**
 * What a cook does with a recipe, on its first screen (#649): option A of the
 * prototype chosen on 20 November 2026 (`en-short-A-phone.html`). Start
 * cooking is the one main button; under it Plan, Shopping list, Share and
 * More; behind More the rarer acts, with deleting apart from them.
 */
describe("the recipe's acts (#649)", () => {
	/** A row of the list holding one of a recipe's lines. */
	const row = (text: string, branch_id = 'mine') => ({
		id: `r_${text}`,
		kind: 'line' as const,
		lines: [{ branch_id, recipe: 'Korean Fried Chicken', text }],
		name: text,
		name_language: null,
		parts: [{ kind: 'as_written' as const, sources: [], text }],
		said: null,
	});
	const shopping = () => ({
		get_shopping_list: { chosen: [], rows: [] },
		// What went on is counted off the list's own answer: three of this
		// recipe's lines, beside another recipe's already there.
		add_to_shopping_list: {
			chosen: [],
			rows: [
				row('¼ cup honey'),
				row('¼ cup brown sugar'),
				row('1 Tbsp rice vinegar'),
				row('salt', 'b_other'),
			],
		},
		remove_from_shopping_list: { chosen: [], rows: [] },
	});

	it('closes More from its own Close, with nothing done', async () => {
		renderRecipe(forked());
		const close = await inMore('Close');
		await fireEvent.click(close);
		expect(screen.queryByRole('dialog', { name: 'More for this recipe' })).toBeNull();
	});

	it('puts Start cooking and the four everyday acts above the Ingredients, and none at the foot', async () => {
		renderRecipe(forked());
		const start = await screen.findByRole('link', { name: 'Start cooking' });
		const ingredients = screen.getByRole('heading', { name: /ingredients/i });
		const acts = [
			screen.getByRole('button', { name: 'Plan' }),
			screen.getByRole('button', { name: 'Shopping list' }),
			screen.getByRole('link', { name: 'Share' }),
			screen.getByRole('button', { name: 'More' }),
		];

		expect(start.className).toContain('main-button');
		expect(start.getAttribute('href')).toBe('/cook/mine');
		expect(acts[2]).toHaveAttribute('href', '/recipes/mine/share');
		for (const act of [start, ...acts]) {
			expect(
				act.compareDocumentPosition(ingredients) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		}
		// The grid of tiles at the foot is gone, and with it every act it held.
		expect(document.querySelector('.act-tile')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Edit this recipe' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Delete this recipe' })).toBeNull();
	});

	it('keeps the rarer acts behind More, with deleting apart under them', async () => {
		renderRecipe(forked());
		await fireEvent.click(await screen.findByRole('button', { name: 'More' }));
		const sheet = within(await screen.findByRole('dialog'));

		expect(sheet.getByRole('heading', { name: 'More for this recipe' })).toBeInTheDocument();
		const rows = sheet.getAllByRole('listitem').map((row) => row.textContent?.trim());
		// The forked recipe has a second version, so this one may be named (#134).
		expect(rows).toEqual([
			'Edit this recipe',
			'See older versions',
			'Translate this recipe',
			'Name this version',
			'Print this recipe',
		]);
		expect(sheet.getByRole('link', { name: 'See older versions' })).toHaveAttribute(
			'href',
			'/recipes/mine/thread',
		);
		const del = sheet.getByRole('button', { name: 'Delete this recipe' });
		expect(del.className).toContain('loses');
		expect(del.closest('li')).toBeNull();
	});

	it('opens what an act in More does once the sheet has closed', async () => {
		renderRecipe(forked());
		await fireEvent.click(await screen.findByRole('button', { name: 'More' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete this recipe' }),
		);
		const asked = await screen.findByRole('dialog');

		expect(within(asked).getByText(/Delete Korean Fried Chicken\?/)).toBeInTheDocument();
		expect(within(asked).queryByText('More for this recipe')).toBeNull();
	});

	it('offers no deleting in More on a version somebody else writes', async () => {
		renderRecipe(onTheirs());
		await fireEvent.click(await screen.findByRole('button', { name: 'More' }));
		const sheet = within(await screen.findByRole('dialog'));

		expect(sheet.getByRole('button', { name: 'Edit this recipe' })).toBeInTheDocument();
		expect(sheet.queryByRole('button', { name: 'Delete this recipe' })).toBeNull();
	});

	it('puts a recipe on the list at an open cooking’s amount whose noun is too long to send (#967)', async () => {
		const answers = forked(shopping()) as Record<string, unknown>;
		const recipe = structuredClone(answers.get_recipe) as GetRecipeOutput;
		const noun = 'n'.repeat(201);
		const head = recipe.versions.at(-1)!;
		head.content.yield = { amount: '4', noun };
		head.scaled_to = { amount: '8', noun };
		const { kamosu } = renderRecipe({ ...answers, get_recipe: recipe } as Answers);
		await fireEvent.click(await screen.findByRole('button', { name: 'Shopping list' }));

		await screen.findByText('3 ingredients added to the shopping list.');
		expect(kamosu.calls.find((call) => call.operation === 'add_to_shopping_list')?.input).toEqual({
			branch_id: 'mine',
			shopping_yield: { amount: '2', noun: '' },
			listed_before: false,
		});
	});

	it('says how much went on the list, takes it back with Undo, and leads to the list once on it', async () => {
		const { kamosu } = renderRecipe(forked(shopping()));
		await fireEvent.click(await screen.findByRole('button', { name: 'Shopping list' }));

		const went = await screen.findByText('3 ingredients added to the shopping list.');
		expect(kamosu.calls.find((call) => call.operation === 'add_to_shopping_list')?.input).toEqual({
			branch_id: 'mine',
			listed_before: false,
		});
		// The same card as after planning: a way to see it, and Undo (#654).
		expect(
			within(went.closest('section')!).getByRole('link', { name: 'See the list' }),
		).toHaveAttribute('href', '/shopping');
		const on = screen.getByRole('link', { name: 'On the list' });
		expect(on).toHaveAttribute('href', '/shopping');
		expect(on.className).toContain('main-button');

		await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		expect(
			kamosu.calls.find((call) => call.operation === 'remove_from_shopping_list')?.input,
		).toEqual({ branch_id: 'mine' });
		expect(await screen.findByRole('button', { name: 'Shopping list' })).toBeInTheDocument();
		expect(screen.queryByText(/added to the shopping list/)).toBeNull();
		expect(screen.getByRole('status')).toHaveTextContent('Taken off the shopping list.');
	});

	it('leaves what was added, and its Undo, behind when you walk to another recipe', async () => {
		const { goTo } = renderRecipe(forked(shopping()));
		await fireEvent.click(await screen.findByRole('button', { name: 'Shopping list' }));
		expect(await screen.findByText(/added to the shopping list/)).toBeInTheDocument();

		await goTo('theirs');
		await screen.findByRole('link', { name: 'Start cooking' });
		expect(screen.queryByText(/added to the shopping list/)).toBeNull();
		expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
	});

	it('offers to add only once it knows the recipe is off the list (#834)', async () => {
		const { kamosu } = renderRecipe(
			forked({ ...shopping(), get_shopping_list: { refuse: 'internal' } }),
		);
		const add = await screen.findByRole('button', { name: 'Shopping list' });
		// Once the refused read has settled, not merely before it answers.
		await vi.waitFor(() =>
			expect(kamosu.calls.map((call) => call.operation)).toContain('get_shopping_list'),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(add).toBeDisabled();
	});

	it('adds nothing when the list gained the recipe on another device since the page read it (#834)', async () => {
		const onIt = {
			chosen: [
				{
					branch_id: 'mine',
					title: 'Korean Fried Chicken',
					gone: false,
					shopping_yield: { amount: '16', noun: 'servings' },
					written_yield: { amount: '4', noun: 'servings' },
					yield_nouns: { one: 'serving', many: 'servings' },
				},
			],
			rows: [],
		};
		let reads = 0;
		const { kamosu } = renderRecipe(
			forked({
				...shopping(),
				// Off the list as the page opens; on it, at 16, by the tap.
				get_shopping_list: () => (reads++ === 0 ? { chosen: [], rows: [] } : onIt),
			}),
		);
		const add = await screen.findByRole('button', { name: 'Shopping list' });
		await vi.waitFor(() => expect(add).toBeEnabled());
		await fireEvent.click(add);

		expect(await screen.findByRole('link', { name: 'On the list' })).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('add_to_shopping_list');
		expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
	});

	it('says nothing was added when the recipe was on the list before the page opened', async () => {
		renderRecipe(
			forked({
				...shopping(),
				get_shopping_list: {
					chosen: [
						{
							branch_id: 'mine',
							title: 'Korean Fried Chicken',
							gone: false,
							shopping_yield: null,
							written_yield: { amount: '4', noun: 'servings' },
							yield_nouns: { one: 'serving', many: 'servings' },
						},
					],
					rows: [],
				},
			}),
		);
		expect(await screen.findByRole('link', { name: 'On the list' })).toBeInTheDocument();
		expect(screen.queryByText(/added to the shopping list/)).toBeNull();
	});
});

describe("the recipe's page, read plainly (#649)", () => {
	it('says what the recipe makes under "makes"', async () => {
		renderRecipe(forked());
		const strip = (await screen.findByText('makes')).closest('div')!;
		expect(strip).toHaveTextContent(/^4\s*servings\s*makes$/);
	});

	it('heads the Ingredients, the Method and the note with the shared Section, the note without a bar', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		const withNote = structuredClone(mine);
		withNote.versions[0]!.content.note = 'Rest the batter overnight.';
		renderRecipe(forked({ get_recipe: withNote }));

		for (const name of [/ingredients/i, /^method$/i, /^notes$/i]) {
			const heading = await screen.findByRole('heading', { level: 2, name });
			// The rule is under the heading, or under the row it shares with an act.
			const ruled = heading.className.includes('border-b') ? heading : heading.parentElement!;
			expect(ruled.className).toContain('border-b');
			expect(heading.closest('section')).not.toBeNull();
		}
		const note = screen.getByText('Rest the batter overnight.');
		expect(note.className).not.toContain('border-l-2');
	});

	it('puts the Tags after the Method, each saying it opens the recipes tagged with it', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		renderRecipe(
			forked({
				get_recipe: {
					...mine,
					tags: [
						{
							cookbook_id: 'c_mine',
							id: 't_dinner',
							language: 'en',
							language_fallback: false,
							name: 'Dinner',
							names: [{ language: 'en', name: 'Dinner' }],
							recipes: 1,
							own_recipes: 1,
						},
					],
				},
			}),
		);
		const tags = await screen.findByRole('heading', { name: 'Tags' });
		const method = screen.getByRole('heading', { name: /^method$/i });
		expect(method.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		const tag = screen.getByRole('link', { name: /Dinner/ });
		expect(tag).toHaveAttribute('href', '/recipes?tag=t_dinner');
		expect(tag).toHaveTextContent('›');
	});

	it('offers a jump from the Ingredients to the Method on the phone', async () => {
		renderRecipe(forked());
		const jump = await screen.findByRole('link', { name: 'Go to the method' });
		expect(jump).toHaveAttribute('href', '#method');
		expect(document.getElementById('method')).toContainElement(
			screen.getByRole('heading', { name: /^method$/i }),
		);
	});

	it('says a verdict in the log whole, beside the name', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		renderRecipe(
			forked({
				get_recipe: {
					...mine,
					cooked: {
						count: 1,
						last_cooked_at: '2026-10-31T18:00:00Z',
						ratings: [
							{
								person_id: 'p_camille',
								name: 'Camille',
								rating: 'again',
								at: '2026-10-31T18:00:00Z',
								given_on: 'newest',
								version_id: null,
							},
						],
					},
				},
			}),
		);
		expect(await screen.findByText('Would cook again')).toBeInTheDocument();
		expect(screen.queryByText('Again')).toBeNull();
	});
});

describe('deleting a recipe', () => {
	/**
	 * What `get_share_link` answers, whole. The stand-in checks every answer
	 * against the Catalogue's output schema before the screen sees it, so a
	 * partial one is refused — which is the guarantee working: an answer
	 * missing `public_address` would have made the screen's catch swallow the
	 * ask and the Share Link line silently never appear.
	 */
	const shareLink = (shared: boolean) => ({
		shared,
		share_id: shared ? 'sh_1' : null,
		url: shared ? 'https://kamosu.example/s/tk_1' : null,
		shared_by: shared ? 'Stéphane' : null,
		created_at: shared ? '2026-09-20T00:00:00Z' : null,
		public_address: 'https://kamosu.example',
	});

	/** Open the confirmation the way a thumb does, and let its ask settle. */
	async function openTheSheet(answers: Answers) {
		const rendered = renderRecipe(answers);
		await fireEvent.click(await inMore('Delete this recipe'));
		// It opens a frame after More has gone, once the caret is back on More.
		await screen.findByRole('dialog', { name: /^Delete / });
		await tick();
		return rendered;
	}

	it('is not offered on a version somebody else writes (#131)', async () => {
		renderRecipe(
			forked({
				get_share_link: shareLink(false),
				get_recipe: { ...(forked().get_recipe as GetRecipeOutput), writes: false },
			}),
		);
		await inMore('Edit this recipe');
		expect(screen.queryByRole('button', { name: 'Delete this recipe' })).toBeNull();
	});

	it('asks before it does anything, and asking alone deletes nothing', async () => {
		const { kamosu } = await openTheSheet(forked({ get_share_link: shareLink(false) }));

		expect(await screen.findByRole('dialog')).toBeInTheDocument();
		expect(kamosu.calls.some((call) => call.operation === 'delete_recipe')).toBe(false);
	});

	it('names the recipe and promises the cooking history, counted and impersonal', async () => {
		const answers = forked({
			get_share_link: shareLink(false),
		}) as Record<string, unknown>;
		const recipe = answers.get_recipe as { cooked: GetRecipeOutput['cooked'] };
		recipe.cooked = { count: 11, last_cooked_at: '2026-09-14T00:00:00Z', ratings: [] };

		await openTheSheet(answers as Answers);
		const sheet = await screen.findByRole('dialog');

		expect(sheet).toHaveTextContent('Delete Korean Fried Chicken?');
		expect(sheet).toHaveTextContent(/Its 11 cookings stay, with their ratings/i);
		expect(sheet).toHaveTextContent(/This cannot be undone/i);

		// **Never "you".** `cooked.count` is the HOUSEHOLD's tally across the
		// whole Lineage — housemates' cookings and the translation's included —
		// so a sheet saying "you cooked this 11 times" tells somebody who cooked
		// it twice a flat untruth. The Cooked section above is impersonal for
		// the same reason; this must not drift from it.
		expect(sheet).not.toHaveTextContent(/you cooked this/i);
	});

	it('does not invent a cooking history for a recipe nobody has cooked', async () => {
		await openTheSheet(forked({ get_share_link: shareLink(false) }));
		const sheet = await screen.findByRole('dialog');

		expect(sheet).toHaveTextContent(/Never cooked/i);
		expect(sheet).not.toHaveTextContent(/0 times/);
		expect(sheet).not.toHaveTextContent(/you have never/i);
	});

	it('warns about the Share Link only when one is live', async () => {
		await openTheSheet(forked({ get_share_link: shareLink(false) }));
		expect(await screen.findByRole('dialog')).not.toHaveTextContent(/link you shared/i);
	});

	it('warns about the Share Link when one is', async () => {
		await openTheSheet(forked({ get_share_link: shareLink(true) }));
		// Found rather than asserted in one go: the line appears when the ask
		// about the Share Link answers, which is after the sheet is drawn.
		expect(
			await screen.findByText(/link you shared for this recipe will stop working/i),
		).toBeInTheDocument();
	});

	it('says it could not tell, rather than staying quiet, when the ask fails', async () => {
		// Silence here would hide a link that really is about to stop working,
		// and an invented warning would frighten somebody about one they never
		// minted. Saying which of the two it is is the only honest third option.
		await openTheSheet(
			forked({ get_share_link: { refuse: 'internal', message: 'the server fell over' } }),
		);

		const sheet = await screen.findByRole('dialog');
		expect(
			await screen.findByText(/Couldn't check whether this recipe is shared/i),
		).toBeInTheDocument();
		expect(sheet).not.toHaveTextContent(
			/^The link you shared for this recipe will stop working\.$/,
		);
	});

	it('deletes nothing when the ask is turned down', async () => {
		const { kamosu } = await openTheSheet(forked({ get_share_link: shareLink(false) }));

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await tick();

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(kamosu.calls.some((call) => call.operation === 'delete_recipe')).toBe(false);
	});

	it('deletes the Branch in the URL, and goes back to the shelf', async () => {
		went.mockClear();
		const { kamosu } = await openTheSheet(
			forked({
				get_share_link: shareLink(false),
				delete_recipe: { deleted: true },
			}),
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
		await tick();
		await tick();

		const asked = kamosu.calls.find((call) => call.operation === 'delete_recipe');
		expect(asked?.input).toEqual({ branch_id: 'mine' });
		expect(went).toHaveBeenCalledWith('/recipes', { replace: true });
	});

	it('says what came back when Kamosu refuses, and stays where it is', async () => {
		went.mockClear();
		const { kamosu } = await openTheSheet(
			forked({
				get_share_link: shareLink(false),
				delete_recipe: { refuse: 'not_found', message: 'no such Branch' },
			}),
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
		await tick();
		await tick();

		expect(await screen.findByRole('alert')).toHaveTextContent('no such Branch');
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(went).not.toHaveBeenCalledWith('/recipes', { replace: true });
		expect(kamosu.calls.some((call) => call.operation === 'delete_recipe')).toBe(true);
	});
});

// ---- the Language offer, at the seam it was dropped at (#106, ADR 0006) ---
//
// `Language.svelte`, `LanguageSheet` and `LanguageOffer` are tested on their
// own in `language.svelte.spec.ts`. What is tested HERE is the wiring those
// cannot see: `save_recipe_version` answers `language_offer`, `Writing` hands
// it up, and this page has to put it. That hand-off is the exact shape of the
// original defect — a field the Core answered and the interface dropped — so
// it is tested where the drop would happen.

/** What the recipe page asks for on the side and never waits on. */
const ON_THE_SIDE = {
	note_recipe_opened: { lineage_id: 'l_1', opened_at: '2026-09-22T00:00:00Z' },
	shopping_basis: {
		branch_id: 'mine',
		read_mark: 'm_1',
		title: 'Korean Fried Chicken',
		written_yield: null,
		yield_nouns: null,
		lines: [],
	},
	get_shopping_list: { chosen: [], rows: [] },
} as Answers;

/** A save that landed, and what Language its text read as. */
const savedReading = (language_offer: string | null, extra: Record<string, unknown> = {}) =>
	({
		save_recipe_version: {
			branch_id: 'mine',
			version_id: 'v_new',
			parent_version_id: 'v_mine',
			sequence: 2,
			copied: false,
			collapsed: false,
			language: 'en',
			language_offer,
			translates_version_id: null,
			foods_created: [],
			...extra,
		},
	}) as Answers;

/** Open the writing screen and take the save all the way through its sheet. */
async function editAndSave() {
	await fireEvent.click(await inMore('Edit this recipe'));
	const act = /Save onto mine/;
	await fireEvent.click((await screen.findAllByRole('button', { name: act }))[0] as HTMLElement);
	const inSheet = await screen.findAllByRole('button', { name: act });
	await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);
}

/** The Thread as it reads when this recipe has one Translation and no Divergence. */
const withATranslation = (extra: Answers = {}) =>
	forked({
		...ON_THE_SIDE,
		get_thread: {
			lineage_id: 'l_1',
			read_mark: 'm_1',
			title: 'Tteokbokki',
			branches: [
				MINE_IN_THREAD,
				threadBranch('b_fr', {
					cookbook: MY_COOKBOOK,
					hand_id: 'h_mine',
					language: 'fr',
					head_version_id: 'v_fr',
					// A Translation renders a Version of this Branch, and its own
					// chain starts fresh, so it shares no Version with it.
					translation: {
						translates_version_id: 'v_mine',
						source_branch_id: 'mine',
						versions_behind: 0,
					},
				}),
			],
			versions: [],
			attempts: [],
		},
		...extra,
	});

describe('a recipe that has a Translation', () => {
	it('never asks for a Divergence against it, and reads perfectly well', async () => {
		// The defect #106 surfaced: a Lineage holding exactly two Branches used
		// to be paired unconditionally, so the one Lineage shape this ticket
		// creates — a recipe and its Translation — asked the Core to find a
		// shared Version between two chains that start apart. The Core refuses,
		// the refusal is an internal error, and this screen turned that into a
		// blank recipe. It was invisible only because no screen could make a
		// Translation before now.
		const { kamosu } = renderRecipe(withATranslation());

		expect(await screen.findByText('Korean Fried Chicken')).toBeInTheDocument();
		// Awaited, because the Translation arrives with the Thread rather than
		// with the recipe — and this is the assertion that proves the page did
		// not blank out on a refused Divergence.
		expect(await screen.findByRole('link', { name: 'Read it in French' })).toHaveAttribute(
			'href',
			'/recipes/b_fr',
		);
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('divergence');
	});

	it('does not call a Translation a crowd of Branches either', async () => {
		renderRecipe(withATranslation());

		expect(await screen.findByRole('link', { name: 'Read it in French' })).toBeInTheDocument();
		expect(screen.queryByText(/other versions of this recipe|too many/i)).not.toBeInTheDocument();
	});
});

describe('a Copy started from a draft that changed nothing (#329)', () => {
	it('says no copy was made, never that it saved', async () => {
		// The Core makes no Copy of content the head already holds: merely
		// reading a recipe you cannot change must never start one (ADR 0041).
		// It answers the Branch that was open, with `copied: false`.
		renderRecipe(
			onTheirs({
				save_recipe_version: {
					branch_id: 'theirs',
					version_id: 'v_theirs',
					parent_version_id: null,
					sequence: 1,
					collapsed: false,
					copied: false,
					language: 'en',
					language_offer: null,
					translates_version_id: null,
					foods_created: [],
				},
			}),
			'theirs',
		);
		await compared();

		await fireEvent.click(await inMore('Edit this recipe'));
		const act = /Start my own copy/;
		await fireEvent.click((await screen.findAllByRole('button', { name: act }))[0] as HTMLElement);
		const inSheet = await screen.findAllByRole('button', { name: act });
		await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);

		expect(await screen.findByText('Nothing changed, so no copy was made.')).toBeInTheDocument();
		expect(screen.queryByText(/^Saved\./)).not.toBeInTheDocument();
	});

	it('says Saved where the draft changed nothing but which lines a Step uses (#456)', async () => {
		// The ticks go on the Version the recipe already holds, which anyone
		// who can see it may correct (ADR 0054): that is a change, if no Copy.
		renderRecipe(
			onTheirs({
				save_recipe_version: {
					branch_id: 'theirs',
					version_id: 'v_theirs',
					parent_version_id: null,
					sequence: 1,
					collapsed: false,
					copied: false,
					language: 'en',
					language_offer: null,
					translates_version_id: null,
					foods_created: [],
				},
				set_step_uses: { step_index: 0, uses: [], by_hand: true },
			}),
			'theirs',
		);
		await compared();

		await fireEvent.click(await inMore('Edit this recipe'));
		const buttons = await screen.findAllByRole('button', { name: /^Ingredients ·/ });
		await fireEvent.click(buttons[0] as HTMLElement);
		const sheet = screen.getByRole('dialog');
		await fireEvent.click(within(sheet).getAllByRole('checkbox')[0] as HTMLElement);
		await fireEvent.click(within(sheet).getByRole('button', { name: m.step_uses_done() }));
		const act = /Start my own copy/;
		await fireEvent.click((await screen.findAllByRole('button', { name: act }))[0] as HTMLElement);
		const inSheet = await screen.findAllByRole('button', { name: act });
		await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);

		expect(await screen.findByText('Saved.')).toBeInTheDocument();
		expect(screen.queryByText('Nothing changed, so no copy was made.')).not.toBeInTheDocument();
	});

	it('still says Saved where the save wrote a Version the page did not hold', async () => {
		// The page can hold `writes: false` after the cook was made a Co-author
		// elsewhere: the Core then writes onto the recipe itself. Only a save
		// that answers the Version already there changed nothing.
		renderRecipe(
			onTheirs({
				save_recipe_version: {
					branch_id: 'theirs',
					version_id: 'v_after',
					parent_version_id: 'v_theirs',
					sequence: 2,
					collapsed: false,
					copied: false,
					language: 'en',
					language_offer: null,
					translates_version_id: null,
					foods_created: [],
				},
			}),
			'theirs',
		);
		await compared();

		await fireEvent.click(await inMore('Edit this recipe'));
		const act = /Start my own copy/;
		await fireEvent.click((await screen.findAllByRole('button', { name: act }))[0] as HTMLElement);
		const inSheet = await screen.findAllByRole('button', { name: act });
		await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);

		expect(await screen.findByText('Saved.')).toBeInTheDocument();
		expect(screen.queryByText('Nothing changed, so no copy was made.')).not.toBeInTheDocument();
	});
});

describe('the Language offer on the recipe', () => {
	it('puts the offer where the save already speaks, once a save answers one', async () => {
		renderRecipe({ ...forked({ ...ON_THE_SIDE, ...savedReading('fr') }) });
		await screen.findByText('This recipe, 2 versions');

		await editAndSave();

		expect(await screen.findByText('Saved.')).toBeInTheDocument();
		expect(
			screen.getByText('This recipe is filed as English, but it reads as French.'),
		).toBeInTheDocument();
	});

	it('says nothing when the save’s text agreed with the Language the recipe carries', async () => {
		renderRecipe({ ...forked({ ...ON_THE_SIDE, ...savedReading(null) }) });
		await screen.findByText('This recipe, 2 versions');

		await editAndSave();

		expect(await screen.findByText('Saved.')).toBeInTheDocument();
		expect(screen.queryByText(/but it reads as/)).not.toBeInTheDocument();
	});
});

/**
 * Naming a version of the recipe from its page (#134, choice B): a
 * line among the actions opening a small sheet. A "version" here is a Branch,
 * the thing the strip at the top counts, and never one saved Version.
 */
describe('naming a version (#134)', () => {
	/** The Core's own sentence for clearing a second unnamed version, said as it came. */
	const SECOND_UNNAMED =
		'another version of this recipe in your Cookbook already goes without a name, so this one needs one';

	/**
	 * Your own recipe and a variation of it, both in your Cookbook, with the
	 * page open on one of them. Both parted from one root, so both are versions
	 * in the strip.
	 */
	function withAVariation(
		onPage: 'mine' | 'veg',
		names: { mine: string | null; veg: string | null },
	): Answers {
		const base = forked().get_recipe as GetRecipeOutput;
		return forked({
			get_recipe: { ...base, branch_id: onPage, name: names[onPage] },
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					{ ...MINE_IN_THREAD, name: names.mine },
					threadBranch('veg', { cookbook: MY_COOKBOOK, name: names.veg }),
				],
				versions: [
					occurrenceOf('mine', 1, 'v_root', null),
					occurrenceOf('mine', 2, 'v_mine', 'v_root'),
					occurrenceOf('veg', 1, 'v_root', null),
					occurrenceOf('veg', 2, 'v_veg', 'v_root'),
				],
				attempts: [],
			},
		});
	}

	/** Tap the line among the actions, and wait for the sheet it opens. */
	async function openTheSheet(label: string) {
		await fireEvent.click(await inMore(label));
		return screen.findByRole('dialog', { name: label });
	}

	/** The name set under the title, which is a paragraph; the chip's is inside a link. */
	const nameUnderTitle = (name: string) =>
		screen.queryAllByText(name).find((element) => element.tagName === 'P');

	it('renames a named version, and both the line under the title and its chip say so', async () => {
		const { kamosu } = renderRecipe(
			withAVariation('veg', { mine: null, veg: 'Vegetarian' }),
			'veg',
		);
		const sheet = await openTheSheet('Rename this version');
		const field = within(sheet).getByLabelText('Name for this version');
		expect(field).toHaveValue('Vegetarian');
		expect(sheet).toHaveTextContent("The recipe and its History don't change.");

		// What the Core holds after the rename, read back rather than patched in.
		const after = withAVariation('veg', { mine: null, veg: 'Veggie' });
		kamosu.answer('rename_branch', { branch_id: 'veg', name: 'Veggie' });
		kamosu.answer('get_recipe', after.get_recipe);
		kamosu.answer('get_thread', after.get_thread);
		await fireEvent.input(field, { target: { value: '  Veggie ' } });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

		await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(kamosu.calls.find((call) => call.operation === 'rename_branch')?.input).toEqual({
			branch_id: 'veg',
			name: 'Veggie',
		});
		await vi.waitFor(() => expect(nameUnderTitle('Veggie')).toBeDefined());
		expect(await screen.findByRole('link', { name: /Veggie/ })).toHaveAttribute(
			'href',
			'/recipes/veg',
		);
		expect(nameUnderTitle('Vegetarian')).toBeUndefined();
	});

	it('names your own unnamed version, which then shows its name in both places', async () => {
		const { kamosu } = renderRecipe(withAVariation('mine', { mine: null, veg: 'Vegetarian' }));
		const sheet = await openTheSheet('Name this version');
		const field = within(sheet).getByLabelText('Name for this version');
		expect(field).toHaveValue('');
		// It has no name, so there is none to remove.
		expect(within(sheet).queryByRole('button', { name: 'Remove the name' })).toBeNull();

		const after = withAVariation('mine', { mine: 'Classic', veg: 'Vegetarian' });
		kamosu.answer('rename_branch', { branch_id: 'mine', name: 'Classic' });
		kamosu.answer('get_recipe', after.get_recipe);
		kamosu.answer('get_thread', after.get_thread);
		await fireEvent.input(field, { target: { value: 'Classic' } });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

		await vi.waitFor(() => expect(nameUnderTitle('Classic')).toBeDefined());
		expect(await screen.findByRole('link', { name: /Classic/ })).toHaveAttribute(
			'href',
			'/recipes/mine',
		);
		// Named now, so More offers a rename rather than a name.
		expect(await inMore('Rename this version')).toBeInTheDocument();
	});

	it('clears a name where another version of yours has one', async () => {
		const { kamosu } = renderRecipe(
			withAVariation('veg', { mine: 'Classic', veg: 'Vegetarian' }),
			'veg',
		);
		const sheet = await openTheSheet('Rename this version');

		const after = withAVariation('veg', { mine: 'Classic', veg: null });
		kamosu.answer('rename_branch', { branch_id: 'veg', name: null });
		kamosu.answer('get_recipe', after.get_recipe);
		kamosu.answer('get_thread', after.get_thread);
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Remove the name' }));

		await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(kamosu.calls.find((call) => call.operation === 'rename_branch')?.input).toEqual({
			branch_id: 'veg',
			name: null,
		});
		await vi.waitFor(() => expect(nameUnderTitle('Vegetarian')).toBeUndefined());
		expect(await screen.findByRole('link', { name: /Yours/ })).toHaveAttribute(
			'href',
			'/recipes/veg',
		);
	});

	it('saves no name of only spaces, which would quietly clear it', async () => {
		const { kamosu } = renderRecipe(
			withAVariation('veg', { mine: null, veg: 'Vegetarian' }),
			'veg',
		);
		const sheet = await openTheSheet('Rename this version');
		const field = within(sheet).getByLabelText('Name for this version');
		await fireEvent.input(field, { target: { value: '   ' } });

		await fireEvent.submit(field.closest('form')!);

		expect(kamosu.calls.some((call) => call.operation === 'rename_branch')).toBe(false);
		expect(screen.getByRole('dialog', { name: 'Rename this version' })).toBe(sheet);
		expect(field).toHaveValue('');
	});

	it('says the Core’s refusal as it came, keeps what was typed, and changes no name', async () => {
		const { kamosu } = renderRecipe(
			withAVariation('veg', { mine: null, veg: 'Vegetarian' }),
			'veg',
		);
		const sheet = await openTheSheet('Rename this version');
		const field = within(sheet).getByLabelText('Name for this version');
		await fireEvent.input(field, { target: { value: 'Veg' } });
		kamosu.answer('rename_branch', { refuse: 'bad_request', message: SECOND_UNNAMED });
		const reads = kamosu.calls.filter((call) => call.operation === 'get_recipe').length;

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Remove the name' }));

		expect(await within(sheet).findByRole('alert')).toHaveTextContent(SECOND_UNNAMED);
		expect(screen.getByRole('dialog', { name: 'Rename this version' })).toBe(sheet);
		expect(field).toHaveValue('Veg');
		expect(nameUnderTitle('Vegetarian')).toBeDefined();
		expect(kamosu.calls.filter((call) => call.operation === 'get_recipe')).toHaveLength(reads);
	});

	it('says plainly that the name could not be saved when Kamosu was not reached', async () => {
		const { kamosu } = renderRecipe(
			withAVariation('veg', { mine: null, veg: 'Vegetarian' }),
			'veg',
		);
		const sheet = await openTheSheet('Rename this version');
		const field = within(sheet).getByLabelText('Name for this version');
		await fireEvent.input(field, { target: { value: 'Veggie' } });
		kamosu.answer('rename_branch', () => {
			throw new OperationError('rename_branch', 'internal', 'Kamosu could not be reached.', {
				reached: false,
			});
		});

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

		expect(await within(sheet).findByRole('alert')).toHaveTextContent(
			'The name could not be saved. Try again.',
		);
		expect(field).toHaveValue('Veggie');
	});

	it('offers no rename on a version you do not write', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();
		await inMore('Edit this recipe');

		expect(screen.queryByRole('button', { name: 'Rename this version' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Name this version' })).toBeNull();
	});

	it('offers a name only once there is another version to tell it from', async () => {
		const alone = (name: string | null) =>
			forked({
				get_recipe: { ...(forked().get_recipe as GetRecipeOutput), name },
				get_thread: {
					lineage_id: 'l_1',
					read_mark: 'm_1',
					title: 'Tteokbokki',
					branches: [{ ...MINE_IN_THREAD, name }],
					versions: [occurrenceOf('mine', 1, 'v_mine', null)],
					attempts: [],
				},
			});

		const { kamosu } = renderRecipe(alone(null));
		// Whether a name is offered is read off the Thread, so wait for that read.
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'get_thread')).toBe(true),
		);
		await tick();
		await inMore('Edit this recipe');
		expect(screen.queryByRole('button', { name: 'Name this version' })).toBeNull();
		cleanup();

		// A version with a name can always lose or change it, alone or not.
		renderRecipe(alone('Classic'));
		expect(await inMore('Rename this version')).toBeInTheDocument();
	});
});

/**
 * A recipe's Source line, where its link can be tapped (#152,
 * choice A). The line is set on the photograph when there is one and on paper
 * under a Cover when there is not (#81), and the same holds in both places.
 */
describe('the Source line', () => {
	const withSource = (source: { text: string; link: string | null }, main_photo: string | null) => {
		const recipe = forked().get_recipe as GetRecipeOutput;
		const version = recipe.versions[0]!;
		return forked({
			get_recipe: {
				...recipe,
				versions: [{ ...version, content: { ...version.content, source, main_photo } }],
			},
		});
	};

	const LINK = 'https://www.allrecipes.com/recipe/143809/best-steak-marinade/';

	for (const [layout, photo] of [
		['a photograph', 'p_steak'],
		['a Cover', null],
	] as const) {
		it(`makes the line itself the link on ${layout}, opening outside Kamosu`, async () => {
			renderRecipe(withSource({ text: 'Allrecipes', link: LINK }, photo));
			const link = await screen.findByRole('link', { name: /From Allrecipes/ });
			expect(link).toHaveAttribute('href', LINK);
			expect(link).toHaveAttribute('target', '_blank');
			expect(link).toHaveAttribute('rel', 'noopener noreferrer');
			// Not colour alone: on the wash it keeps the line's own colour.
			expect(link.className).toContain('underline');
			// Set apart from the words, and never wrapped onto a line of its own.
			expect(link.textContent).toContain('From Allrecipes\u00a0↗');
			expect(link).toHaveAccessibleName('From Allrecipes, opens the original page');
		});

		it(`draws a Source with no link as the plain line on ${layout}`, async () => {
			renderRecipe(withSource({ text: 'Allrecipes', link: null }, photo));
			const line = await screen.findByText('From Allrecipes');
			expect(line.tagName).toBe('P');
			expect(line.querySelector('a')).toBeNull();
			expect(screen.queryByRole('link', { name: /Allrecipes/ })).not.toBeInTheDocument();
		});

		it(`never offers a link that is not a web address on ${layout}`, async () => {
			renderRecipe(withSource({ text: 'Allrecipes', link: 'javascript:alert(1)' }, photo));
			const line = await screen.findByText('From Allrecipes');
			expect(line.querySelector('a')).toBeNull();
			expect(document.querySelector('a[href^="javascript"]')).toBeNull();
		});
	}
});

/**
 * An agent's Job on the recipe (#277), option B as chosen on 2026-10-15: the
 * tracking line above "Cook this", and nothing on the recipe greyed out.
 */
describe("an agent's Job on the recipe", () => {
	const HEARD = { has_runner: true, last_asked_at: new Date().toISOString() };
	const agentJob = (status: 'queued' | 'running' | 'completed') => ({
		id: 'j_agent',
		operation: 'read_by_agent',
		status,
		progress: { done: null, total: null, message: null },
		result: null,
		error: null,
		errorCode: null,
		created_at: '2026-10-15T11:10:00.000Z',
		updated_at: '2026-10-15T11:14:00.000Z',
	});
	const bare = () => {
		const recipe = forked().get_recipe as GetRecipeOutput;
		const version = recipe.versions[0]!;
		return {
			...recipe,
			versions: [{ ...version, content: { ...version.content, ingredients: [], steps: [] } }],
		};
	};

	it('draws the tracking line above Cook this for the cook who asked, and leaves Cook this', async () => {
		renderRecipe(
			forked({
				...ON_THE_SIDE,
				get_recipe: bare(),
				get_recipe_job: { job: { id: 'j_agent', status: 'queued', yours: true } },
				get_job: agentJob('queued'),
				runner_status: HEARD,
			}),
		);

		const leave = await screen.findByText(m.agent_leave());
		expect(screen.getByRole('button', { name: m.agent_stop() })).toBeInTheDocument();
		const cook = screen.getByRole('link', { name: m.recipe_cook_this() });
		expect(leave.compareDocumentPosition(cook) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('tells a Co-author an agent is reading the recipe again, and offers no stopping', async () => {
		renderRecipe(
			forked({
				...ON_THE_SIDE,
				get_recipe_job: { job: { id: 'j_agent', status: 'running', yours: false } },
				get_job: { ...agentJob('running'), result: { source_kind: 'read_again' } },
				runner_status: HEARD,
			}),
		);

		expect(await screen.findByText(m.agent_updating())).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: m.agent_stop() })).toBeNull();
	});

	it('reads the recipe again once the Job has ended, and the line goes', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				get_recipe: bare(),
				get_recipe_job: { job: { id: 'j_agent', status: 'running', yours: true } },
				get_job: agentJob('running'),
				runner_status: HEARD,
			}),
		);
		await screen.findByText(m.agent_leave());
		const readsBefore = kamosu.calls.filter((call) => call.operation === 'get_recipe').length;

		kamosu.answer('get_recipe_job', { job: null });
		kamosu.answer('get_job', agentJob('completed'));

		await vi.waitFor(
			() =>
				expect(
					kamosu.calls.filter((call) => call.operation === 'get_recipe').length,
				).toBeGreaterThan(readsBefore),
			{ timeout: 5000 },
		);
		expect(screen.queryByText(m.agent_leave())).toBeNull();
	});

	it('draws no line on a recipe with no Job on it', async () => {
		const { kamosu } = renderRecipe(forked(ON_THE_SIDE));

		await screen.findByRole('link', { name: m.recipe_cook_this() });
		// Once the page has been told there is no Job, and has drawn what it was told.
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'get_recipe_job')).toBe(true),
		);
		await new Promise((wake) => setTimeout(wake, 20));
		expect(screen.queryByRole('region', { name: m.agent_steps() })).toBeNull();
	});
});

describe('reading the recipe again (#279)', () => {
	const FROM_THE_LINK = {
		can_read_again: true,
		from: 'link' as const,
		link: 'https://www.mykoreankitchen.com/korean-fried-chicken/',
		original: null,
		reason: null,
	};
	const PHOTO_GONE = {
		can_read_again: false,
		from: 'original' as const,
		link: null,
		original: 'picture' as const,
		reason: 'needs_the_file' as const,
	};
	const TEXT_GONE = { ...PHOTO_GONE, original: 'pasted_text' as const };
	const HEARD = { has_runner: true, last_asked_at: new Date().toISOString() };
	const WAITING = {
		id: 'j_again',
		operation: 'read_by_agent',
		status: 'queued' as const,
		progress: { done: null, total: null, message: null },
		result: { source_kind: 'read_again' },
		error: null,
		errorCode: null,
		created_at: new Date().toISOString(),
		updated_at: new Date().toISOString(),
	};

	afterEach(() => {
		Reflect.deleteProperty(navigator, 'onLine');
	});

	it('offers it after the recipe, asks once, and the page then says the agent is on it', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				can_read_recipe_again: FROM_THE_LINK,
				read_recipe_again: { job_id: 'j_again', branch_id: 'mine' },
				get_job: WAITING,
				runner_status: HEARD,
			}),
		);

		const panel = await screen.findByRole('region', { name: m.read_again_heading() });
		expect(panel).toHaveTextContent(
			m.read_again_lede_link({ site: 'mykoreankitchen.com' }) + ' ' + m.read_again_keeps(),
		);
		// After the recipe it reads again, now the acts are at the top (#649).
		const method = screen.getByRole('heading', { name: /^method$/i });
		expect(method.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		// The first press asks, saying what it costs; nothing is sent yet.
		expect(panel).toHaveTextContent(m.read_again_cost());
		expect(kamosu.calls.some((call) => call.operation === 'read_recipe_again')).toBe(false);
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_no() }));
		expect(panel).not.toHaveTextContent(m.read_again_cost());

		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'read_recipe_again')?.input).toEqual({
				branch_id: 'mine',
			}),
		);
		// The card above Cook this takes over, and the panel goes while it stands.
		expect(await screen.findByRole('region', { name: m.agent_steps() })).toBeInTheDocument();
		expect(screen.queryByRole('region', { name: m.read_again_heading() })).toBeNull();
	});

	it('offers no stopping when the answer is a reading a Co-author asked for a moment before', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				can_read_recipe_again: FROM_THE_LINK,
				read_recipe_again: { job_id: 'j_theirs', branch_id: 'mine' },
				get_job: { ...WAITING, id: 'j_theirs' },
				runner_status: HEARD,
			}),
		);
		const panel = await screen.findByRole('region', { name: m.read_again_heading() });
		// Marc asked while this page stood open; the page has not read it yet.
		kamosu.answer('get_recipe_job', { job: { id: 'j_theirs', status: 'queued', yours: false } });
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));

		expect(await screen.findByRole('region', { name: m.agent_steps() })).toBeInTheDocument();
		await vi.waitFor(() =>
			expect(
				kamosu.calls.filter((call) => call.operation === 'get_recipe_job').length,
			).toBeGreaterThan(1),
		);
		await new Promise((wake) => setTimeout(wake, 20));
		expect(screen.queryByRole('button', { name: m.agent_stop() })).toBeNull();
	});

	it('offers stopping once the page has read that the reading is yours', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				can_read_recipe_again: FROM_THE_LINK,
				read_recipe_again: { job_id: 'j_again', branch_id: 'mine' },
				get_job: WAITING,
				runner_status: HEARD,
			}),
		);
		const panel = await screen.findByRole('region', { name: m.read_again_heading() });
		kamosu.answer('get_recipe_job', { job: { id: 'j_again', status: 'queued', yours: true } });
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		expect(await screen.findByRole('button', { name: m.agent_stop() })).toBeInTheDocument();
	});

	it.each([
		['someone who sees it through a Kitchen', 'not_a_co_author'],
		['an instance with no Runner', 'no_runner'],
		['a recipe received and never changed', 'would_start_a_copy'],
		['a recipe with nothing to read again', 'nothing_to_read'],
		['a recipe read again already', 'already_read_again'],
		['a translation, whose link is the original’s page (#850)', 'a_translation'],
	] as const)('offers nothing to %s', async (_, reason) => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				can_read_recipe_again: { ...FROM_THE_LINK, can_read_again: false, reason },
			}),
		);
		await screen.findByRole('link', { name: m.recipe_cook_this() });
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'can_read_recipe_again')).toBe(true),
		);
		await new Promise((wake) => setTimeout(wake, 20));
		expect(screen.queryByRole('region', { name: m.read_again_heading() })).toBeNull();
	});

	it('asks for the photo again once Kamosu has deleted it, shows it, and sends it', async () => {
		const upload = vi.fn(async () => 'up_1');
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				can_read_recipe_again: PHOTO_GONE,
				read_recipe_again: { job_id: 'j_again', branch_id: 'mine' },
				get_job: WAITING,
				runner_status: HEARD,
			}),
			'mine',
			{ upload },
		);
		const panel = await screen.findByRole('region', { name: m.read_again_heading() });
		expect(panel).toHaveTextContent(m.read_again_lede_picture());

		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		expect(panel).toHaveTextContent(m.read_again_gone_picture());
		expect(
			within(panel).getByRole('button', { name: m.read_again_choose_picture() }),
		).toBeInTheDocument();

		const photo = new File(['jpeg'], 'IMG_2210.jpg', { type: 'image/jpeg' });
		await userEvent.upload(screen.getByLabelText(m.read_again_choose_picture()), photo);
		expect(await within(panel).findByText('IMG_2210.jpg')).toBeInTheDocument();
		expect(within(panel).getByRole('img', { name: m.send_photo_alt() })).toBeInTheDocument();

		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_send() }));
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'read_recipe_again')?.input).toEqual({
				branch_id: 'mine',
				upload_id: 'up_1',
			}),
		);
		expect(upload).toHaveBeenCalledWith(photo);
	});

	it('takes the text pasted again once Kamosu has deleted it', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				can_read_recipe_again: TEXT_GONE,
				read_recipe_again: { job_id: 'j_again', branch_id: 'mine' },
				get_job: WAITING,
				runner_status: HEARD,
			}),
		);
		const panel = await screen.findByRole('region', { name: m.read_again_heading() });
		await fireEvent.click(within(panel).getByRole('button', { name: m.read_again_do() }));
		const send = within(panel).getByRole('button', { name: m.read_again_send() });
		expect(send).toBeDisabled();

		await fireEvent.input(within(panel).getByLabelText(m.read_again_paste_label()), {
			target: { value: 'Biscuit de Savoie\n6 œufs' },
		});
		await fireEvent.click(send);
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'read_recipe_again')?.input).toEqual({
				branch_id: 'mine',
				text: 'Biscuit de Savoie\n6 œufs',
			}),
		);
	});

	it('says offline that reading again waits for the server', async () => {
		renderRecipe(forked({ ...ON_THE_SIDE, can_read_recipe_again: FROM_THE_LINK }));
		const panel = await screen.findByRole('region', { name: m.read_again_heading() });
		Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
		window.dispatchEvent(new Event('offline'));
		await tick();
		expect(within(panel).getByRole('button', { name: m.read_again_waits() })).toBeDisabled();
	});

	it('leads to the Report once the reading has ended, while the page watched it', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				get_recipe_job: { job: { id: 'j_again', status: 'running', yours: true } },
				get_job: { ...WAITING, status: 'running' },
				runner_status: HEARD,
			}),
		);
		await screen.findByText(m.agent_updating());
		kamosu.answer('get_recipe_job', { job: null });
		kamosu.answer('get_job', { ...WAITING, status: 'completed' });

		const link = await screen.findByRole(
			'link',
			{ name: m.read_again_done_link() },
			{ timeout: 5000 },
		);
		expect(link).toHaveAttribute('href', '/imports/j_again');
		expect(link.closest('p')).toHaveTextContent(/The version before is in its History\./);
	});

	it('says nothing changed where the recipe read again already matched its source', async () => {
		const { kamosu } = renderRecipe(
			forked({
				...ON_THE_SIDE,
				get_recipe_job: { job: { id: 'j_again', status: 'running', yours: true } },
				get_job: { ...WAITING, status: 'running' },
				runner_status: HEARD,
			}),
		);
		await screen.findByText(m.agent_updating());
		kamosu.answer('get_recipe_job', { job: null });
		kamosu.answer('get_job', {
			...WAITING,
			status: 'completed',
			result: {
				...WAITING.result,
				agent_jobs: [{ job_id: 'j_again', agent_report: { already_matched: true } }],
			},
		});

		const link = await screen.findByRole(
			'link',
			{ name: m.read_again_done_link() },
			{ timeout: 5000 },
		);
		expect(link.closest('p')).toHaveTextContent(/It already matched its source\./);
		expect(link.closest('p')).not.toHaveTextContent(/History/);
	});
});

describe('two columns where the window is roomy (#198)', () => {
	it('puts the Ingredients in one column, the Method in the other, and the rest under both', async () => {
		renderRecipe();
		const line = await screen.findByText('1 cup potato starch (or corn starch)');
		const step = screen.getByText('Deep fry at 190 C until crisp.');

		const columns = line.closest('.recipe-columns')!;
		expect(columns).not.toBeNull();
		expect(columns.children).toHaveLength(2);
		expect(columns.children[0]).toContainElement(line);
		expect(columns.children[0]).toContainElement(
			screen.getByRole('heading', { name: 'Ingredients' }),
		);
		expect(columns.children[1]).toContainElement(step);
		expect(columns.children[1]).toContainElement(screen.getByRole('heading', { name: 'Method' }));

		// The part that stays in view is a box inside the left column, never
		// the column. As the column it stayed for the whole page and rode over
		// everything under the Method, which was found on the iPad.
		const stays = line.closest('.stays-in-view')!;
		expect(stays.parentElement).toBe(columns.children[0]);
		expect(stays).not.toContainElement(step);

		// What leads the page is above both columns, and what follows is under
		// both: neither is squeezed into one of them.
		for (const outside of [
			screen.getByRole('heading', { name: 'Tags' }),
			screen.getByRole('heading', { name: 'Cooked' }),
			screen.getByRole('button', { name: 'More' }),
			screen.getByRole('link', { name: 'Start cooking' }),
		]) {
			expect(columns).not.toContainElement(outside);
		}
	});

	it('keeps a recipe read against another Branch in one column (#192)', async () => {
		renderRecipe(onTheirs(), 'theirs');
		await compared();

		expect(document.querySelector('.recipe-columns')).toBeNull();
		expect(document.querySelector('.stays-in-view')).toBeNull();
		expect(document.querySelector('.recipe-page')).toBeNull();
	});
});

describe('a recipe just added from a web page (#650)', () => {
	afterEach(() => {
		takeAdded('mine');
	});

	it('says it was added and where, under its photograph, once', async () => {
		noteAdded('mine');
		renderRecipe();
		const notice = await screen.findByRole('status', { name: 'Added to your recipes' });
		expect(notice).toHaveTextContent(/Find it on Recipes, under [A-Z#]\./);
		expect(within(notice).getByRole('button', { name: 'Undo' })).toHaveClass('second-button');

		// Said once: the next visit to the recipe says nothing.
		cleanup();
		renderRecipe();
		await screen.findByRole('link', { name: 'Start cooking' });
		expect(screen.queryByText('Added to your recipes')).not.toBeInTheDocument();
	});

	it('says nothing on a recipe that was not just added', async () => {
		noteAdded('elsewhere');
		renderRecipe();
		await screen.findByRole('link', { name: 'Start cooking' });
		expect(screen.queryByText('Added to your recipes')).not.toBeInTheDocument();
		takeAdded('elsewhere');
	});

	it('leaves the notice and its Undo behind when the cook walks on to another recipe', async () => {
		noteAdded('mine');
		const { goTo } = renderRecipe();
		await screen.findByRole('status', { name: 'Added to your recipes' });
		goTo('theirs');
		await vi.waitFor(() =>
			expect(screen.queryByText('Added to your recipes')).not.toBeInTheDocument(),
		);
		expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
	});

	it('takes it back out on Undo, and lands on Recipes saying so', async () => {
		noteAdded('mine');
		const { kamosu } = renderRecipe({ ...forked(), delete_recipe: { deleted: true } });
		await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes', { replace: true }));
		expect(kamosu.calls).toContainEqual({
			operation: 'delete_recipe',
			input: { branch_id: 'mine' },
		});
		// Recipes, once, says the recipe was taken out.
		expect(takeTakenOut()).toBe(true);
		expect(takeTakenOut()).toBe(false);
	});
});

describe('a recipe that could not be read (#929)', () => {
	it('leaves that behind when the cook goes back to one that can', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		const { goTo } = renderRecipe({
			...forked(),
			get_recipe: ({ branch_id }) => (branch_id === 'another' ? { refuse: 'not_found' } : mine),
		});
		await screen.findByRole('heading', { name: 'Korean Fried Chicken' });

		await goTo('another');
		expect(await screen.findByRole('alert')).toHaveTextContent('This recipe could not be read.');
		expect(screen.queryByRole('heading', { name: 'Korean Fried Chicken' })).toBeNull();

		await goTo('mine');
		expect(
			await screen.findByRole('heading', { name: 'Korean Fried Chicken' }),
		).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows the recipe once a later read of it succeeds', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		let there = false;
		renderRecipe({
			...forked(),
			get_recipe: () => (there ? mine : { refuse: 'not_found' }),
		});
		expect(await screen.findByRole('alert')).toHaveTextContent('This recipe could not be read.');

		there = true;
		answeredOtherwise('get_recipe');

		expect(
			await screen.findByRole('heading', { name: 'Korean Fried Chicken' }),
		).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('draws nothing of the last recipe on the way from it to a third', async () => {
		// The page still holds the first recipe. Drawn under the third one's
		// address, its acts would be done on the third.
		const mine = forked().get_recipe as GetRecipeOutput;
		const { goTo } = renderRecipe({
			...forked(),
			get_recipe: ({ branch_id }) =>
				branch_id === 'mine'
					? mine
					: branch_id === 'another'
						? { refuse: 'not_found' }
						: new Promise<Answered<'get_recipe'>>(() => {}),
		});
		await screen.findByRole('heading', { name: 'Korean Fried Chicken' });
		await goTo('another');
		await screen.findByRole('alert');

		await goTo('theirs');
		await tick();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.getByText('Loading…')).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Korean Fried Chicken' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
	});

	it('keeps More closed once the cook is back from it', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		const { goTo } = renderRecipe({
			...forked(),
			get_recipe: ({ branch_id }) => (branch_id === 'another' ? { refuse: 'not_found' } : mine),
		});
		await inMore('Edit this recipe');
		await goTo('another');
		await screen.findByRole('alert');

		await goTo('mine');
		await screen.findByRole('heading', { name: 'Korean Fried Chicken' });
		expect(screen.queryByRole('dialog', { name: 'More for this recipe' })).toBeNull();
	});

	it('shows the recipe once it is read, though its Thread is refused (#936)', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		let there = false;
		renderRecipe({
			...forked(),
			get_recipe: () => (there ? mine : { refuse: 'not_found' }),
			get_thread: { refuse: 'not_found' },
		});
		await screen.findByRole('alert');

		there = true;
		answeredOtherwise('get_recipe');
		expect(
			await screen.findByRole('heading', { name: 'Korean Fried Chicken' }),
		).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

describe('a recipe whose Thread could not be read (#936)', () => {
	const STRIP = 'This recipe, 2 versions';
	const thread = forked().get_thread as GetThreadOutput;

	/** A cooking of `v_mine` that changed something, not yet kept or left. */
	const cookedDifferently: GetThreadOutput['attempts'][number] = {
		id: 'at_1',
		lineage_id: 'l_1',
		person_id: 'p_1',
		version_id: 'v_mine',
		eaten_version_id: 'v_mine',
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
			content: divergence().mine.content,
			against: { ingredients: [], steps: [] },
			promotion_declined: false,
			readings: [],
			measured: { ingredients: [], scaled_to: null },
		},
	};

	/** The first recipe's Thread, holding one of each thing the page draws from it. */
	const everything: GetThreadOutput = {
		...thread,
		branches: [
			...thread.branches,
			threadBranch('b_fr', { cookbook: MY_COOKBOOK, language: 'fr', head_version_id: 'v_fr' }),
		],
		attempts: [cookedDifferently],
	};

	const drawsNothingOfAThread = () => {
		expect(screen.queryByText(STRIP)).toBeNull();
		expect(screen.queryByRole('link', { name: 'Read it in French' })).toBeNull();
		expect(screen.queryByText(m.recipe_cooked_differently())).toBeNull();
	};

	it.each<[string, () => Answered<'get_thread'>]>([
		['refused', () => ({ refuse: 'not_found' })],
		[
			'unreachable',
			() => {
				throw new OperationError('get_thread', 'internal', 'Kamosu could not be reached.', {
					reached: false,
				});
			},
		],
	])('shows the recipe, ready to cook, where the Thread is %s', async (_, get_thread) => {
		renderRecipe(forked({ get_thread }));

		expect(
			await screen.findByRole('heading', { name: 'Korean Fried Chicken' }),
		).toBeInTheDocument();
		await settled();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.getByText('¼ cup brown sugar')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Start cooking' })).toHaveAttribute(
			'href',
			'/cook/mine',
		);
		drawsNothingOfAThread();
	});

	it('shows none of the last recipe’s versions, cookings or Languages on this one', async () => {
		let refuse!: (said: Answered<'get_thread'>) => void;
		const held = new Promise<Answered<'get_thread'>>((resolve) => (refuse = resolve));
		const mine = forked().get_recipe as GetRecipeOutput;
		const { goTo } = renderRecipe({
			...forked(),
			get_recipe: ({ branch_id }) => (branch_id === 'another' ? lemonTart() : mine),
			get_thread: ({ branch_id }) => (branch_id === 'another' ? held : everything),
		});
		expect(await screen.findByText(STRIP)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Read it in French' })).toBeInTheDocument();
		expect(screen.getByText(m.recipe_cooked_differently())).toBeInTheDocument();

		await goTo('another');
		await screen.findByRole('heading', { name: 'Lemon tart' });
		// Before its own Thread has answered, and after it is refused.
		drawsNothingOfAThread();
		refuse({ refuse: 'not_found' });
		await settled();
		expect(screen.getByRole('heading', { name: 'Lemon tart' })).toBeInTheDocument();
		drawsNothingOfAThread();
	});

	it('brings the rest in once a later read of the Thread succeeds', async () => {
		let there = false;
		renderRecipe(forked({ get_thread: () => (there ? everything : { refuse: 'not_found' }) }));
		await screen.findByRole('heading', { name: 'Korean Fried Chicken' });
		await settled();
		drawsNothingOfAThread();

		there = true;
		answeredOtherwise('get_thread');
		expect(await screen.findByText(STRIP)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Read it in French' })).toBeInTheDocument();
		expect(screen.getByText(m.recipe_cooked_differently())).toBeInTheDocument();
	});

	it('shows the recipe as it now reads, not the comparison read before it', async () => {
		// The comparison's words are drawn in place of the recipe's own.
		const his = marcsRecipe();
		let changed = false;
		renderRecipe(
			onTheirs({
				get_recipe: () =>
					changed
						? {
								...his,
								versions: his.versions.map((version) => ({
									...version,
									content: { ...version.content, title: 'Air-fried chicken' },
								})),
							}
						: his,
				get_thread: () => (changed ? { refuse: 'not_found' } : thread),
			}),
			'theirs',
		);
		await compared();

		changed = true;
		answeredOtherwise('get_recipe');
		expect(await screen.findByRole('heading', { name: 'Air-fried chicken' })).toBeInTheDocument();
		expect(screen.queryByText(/you and Chez Marc don’t share/)).toBeNull();
	});

	it('keeps the strip up on the way to another version of the same recipe', async () => {
		const mine = forked().get_recipe as GetRecipeOutput;
		const { goTo } = renderRecipe({
			...forked(),
			get_recipe: ({ branch_id }) => (branch_id === 'theirs' ? marcsRecipe() : mine),
			get_thread: ({ branch_id }) =>
				branch_id === 'theirs' ? new Promise<Answered<'get_thread'>>(() => {}) : thread,
		});
		await screen.findByText(STRIP);

		await goTo('theirs');
		await screen.findByText('¾ cup potato starch');
		expect(screen.getByText(STRIP)).toBeInTheDocument();
	});

	it('says nothing of a Translation’s original', async () => {
		// Only the Thread says whether the original is on this shelf.
		const mine = forked().get_recipe as GetRecipeOutput;
		renderRecipe(
			forked({
				get_recipe: {
					...mine,
					translation: {
						translates_version_id: 'v_fr',
						source_branch_id: 'b_fr',
						versions_behind: 2,
					},
				},
				get_thread: { refuse: 'not_found' },
			}),
		);
		await screen.findByRole('heading', { name: 'Korean Fried Chicken' });
		await settled();
		expect(screen.queryByText(m.recipe_language_source_unseen())).toBeNull();
		expect(screen.queryByText(m.recipe_language_behind_unseen({ count: 2 }))).toBeNull();
	});

	it.each([
		['lost while the page is open', true],
		['already lost when it opens', false],
	])('reads the Thread again once Kamosu is back in reach, %s', async (_, there) => {
		reached(there);
		let back = false;
		const { kamosu } = renderRecipe(
			forked({
				get_thread: () => {
					if (back) return everything;
					reached(false);
					throw new OperationError('get_thread', 'internal', 'Kamosu could not be reached.', {
						reached: false,
					});
				},
			}),
		);
		await screen.findByRole('heading', { name: 'Korean Fried Chicken' });
		await settled();
		drawsNothingOfAThread();

		back = true;
		reached(true);
		expect(await screen.findByText(STRIP)).toBeInTheDocument();

		// With nothing missing, coming back into reach reads nothing again.
		const reads = () => kamosu.calls.filter((call) => call.operation === 'get_thread').length;
		const before = reads();
		reached(false);
		await tick();
		reached(true);
		await settled();
		expect(reads()).toBe(before);
	});

	it('drops the comparison once there is none of yours left to compare with', async () => {
		let gone = false;
		// Two of other people's versions, so the strip stays and could say it.
		const noneOfYours = [
			{ ...MINE_IN_THREAD, cookbook: cookbookLabel('c_luc', ['Luc']), mine: false },
			THEIRS_IN_THREAD,
		];
		renderRecipe(
			onTheirs({ get_thread: () => (gone ? { ...thread, branches: noneOfYours } : thread) }),
			'theirs',
		);
		await compared();

		gone = true;
		answeredOtherwise('get_thread');
		await vi.waitFor(() => expect(screen.queryByText(/you and Chez Marc don’t share/)).toBeNull());
		expect(screen.getByText(STRIP)).toBeInTheDocument();
		expect(screen.getByText('¾ cup potato starch')).toBeInTheDocument();
	});
});

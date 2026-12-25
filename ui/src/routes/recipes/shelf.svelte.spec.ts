/**
 * The screen-seam test: Recipes, against a stand-in Kamosu (#62).
 *
 * The stand-in checks every answer below against the shape the Catalogue
 * declares before the screen sees it, so a test here can lie about the values
 * and never about the shape — rename a field in `src/catalogue.rs` and this
 * fails in the same commit.
 *
 * What it is really for is the two things a behaviour test cannot reach,
 * because neither is an Operation's answer: that **nothing found explains
 * itself** rather than showing an empty screen, and that a filter is held on
 * this screen and nowhere else.
 */

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import Recipes from './+page.svelte';
import { standIn, type StandIn } from '#lib/api/stand-in.js';
import { renderScreen } from '../../testing/render';
import ShelfTestHarness from './ShelfTestHarness.svelte';
import RouteTestHarness from './RouteTestHarness.svelte';
import type { MeaningSearchStatusOutput, ReadPastedRecipeOutput } from '#lib/api/catalogue.js';
import {
	cookbookLabel,
	kitchenAnswer,
	searchesSent as searches,
	serverAnsweredSearchesOtherwise,
	writtenByMe,
} from '../../testing/recipes';
import { went } from '../../testing/navigation';
import { heldBack } from '../../testing/held-back';
import { saidThere } from '../../testing/gone-on';
import Unsaid from '#lib/Unsaid.svelte';
import { noteTakenOut, takeAdded } from '#lib/adding/added.js';
import { carrying } from '../../testing/drops';
import { takePaste } from '#lib/pasted.svelte.js';
import { forgetArrival, theArrival } from '#lib/arrival.svelte.js';
import { Library } from '#lib/offline/library.svelte.js';
import { canonical } from '#lib/offline/reads.js';
import { OperationError } from '#lib/api/client.js';

const kitchen = kitchenAnswer('k_home', {
	name: 'Maison',
	members: [{ person_id: 'p_1', name: 'Stéphane' }],
});

/**
 * Marc's Kitchen, which sees his Cookbook as well as Stéphane's: the shelf's
 * Kitchen filter narrows to whatever Cookbooks the chosen Kitchen sees.
 */
const marcsKitchen = kitchenAnswer('k_marc', {
	name: 'Chez Marc',
	members: [
		{ person_id: 'p_1', name: 'Stéphane' },
		{ person_id: 'p_marc', name: 'Marc' },
	],
	cookbooks: [cookbookLabel(), cookbookLabel('c_marc', ['Marc'])],
});

/**
 * Meaning Search as most instances have it: never asked about, so the offer is
 * live for an Operator and searching matches on words alone (ADR 0029). Every
 * render below needs an answer to this, because the screen asks on open — the
 * tests that are *about* Meaning Search override what they care about.
 */
const meaningOff = (over: Partial<MeaningSearchStatusOutput> = {}): MeaningSearchStatusOutput => ({
	state: 'unasked',
	on: false,
	offer: false,
	may_change: false,
	model: 'EmbeddingGemma-300M (4-bit)',
	terms_url: 'https://ai.google.dev/gemma/terms',
	prohibited_use_policy_url: 'https://ai.google.dev/gemma/prohibited_use_policy',
	terms_version: '2026-04-01',
	accepted_by: null,
	accepted_via_access_key: null,
	accepted_at: null,
	declined_at: null,
	model_present: false,
	indexed_at: null,
	recipes_not_yet_indexed: 0,
	...over,
});

/** One entry on the shelf, with everything the Catalogue requires present. */
const entry = (over: Record<string, unknown> = {}) => ({
	lineage_id: 'l_1',
	read_mark: 'm_1',
	branch_id: 'b_1',
	head_version_id: 'v_1',
	branches: [{ branch_id: 'b_1', head_version_id: 'v_1' }],
	title: 'Miso Soup',
	language: 'en',
	language_fallback: false,
	main_photo: null,
	yield: null,
	matched: null,
	...writtenByMe(),
	...over,
});

/** One of a Cookbook's tags, with everything the Catalogue requires present. */
const shelfTag = (id: string, name: string, recipes: number, cookbook_id = 'c_1') => ({
	id,
	cookbook_id,
	name,
	language: 'en',
	names: [{ language: 'en', name }],
	recipes,
	own_recipes: recipes,
	language_fallback: false,
});

/**
 * The button for one group in the row under the search box (#445): its name
 * alone, or its name and what it holds.
 */
const groupButton = (group: string) =>
	screen.findByRole('button', { name: new RegExp(`^${group}`) });

/** Opens one group's list over the shelf, and answers it. */
async function openGroup(group: string) {
	await fireEvent.click(await groupButton(group));
	return within(await screen.findByRole('dialog'));
}

/** Picks one choice in a group's list. A one-at-a-time list closes on it. */
async function pick(group: string, choice: string | RegExp) {
	const list = await openGroup(group);
	await fireEvent.click(list.getByRole('button', { name: choice }));
}

describe('the recipes screen', () => {
	it('shows the shelf it was given, one card per Lineage', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [
					entry({ lineage_id: 'l_1', title: 'Airfried Cauliflower' }),
					entry({ lineage_id: 'l_2', branch_id: 'b_2', title: 'Miso Soup' }),
				],
			},
		});

		expect(await screen.findByText('Airfried Cauliflower')).toBeInTheDocument();
		expect(screen.getByText('Miso Soup')).toBeInTheDocument();
		expect(screen.getByText('2 recipes, A to Z')).toBeInTheDocument();
	});

	it('keeps Add a recipe beside the title when nothing was found, and says each offer once', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
		});

		await screen.findByText(/Nothing called .osso buco./);
		// Add a recipe is always in the same place, so it stays; its sheet is
		// closed, so the three offers below are the only ones showing (#174, #650).
		expect(screen.getByRole('button', { name: 'Add a recipe' })).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: /Add one from a web page/ })).toHaveLength(1);
		expect(screen.getAllByRole('button', { name: 'Add one from a recipe file' })).toHaveLength(1);
	});

	it('offers the things you were about to do, the one main among them (#650)', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
		});

		// It names what was searched for — from the answer, not from the field —
		// the way every empty list says itself: the empty-state piece, not a
		// heading (#632's split, chosen on #671), with the offers under it.
		const said = await screen.findByText(/Nothing called .osso buco./);
		expect(said.tagName).toBe('P');
		expect(said).toHaveClass('border-dashed', 'bg-ground-2', 'text-ink-2');
		expect(screen.queryByRole('heading', { name: /Nothing called/ })).not.toBeInTheDocument();
		// Under the box, not inside it: a button in the sentence would follow it too.
		expect(said.querySelector('button')).toBeNull();
		expect(
			said.compareDocumentPosition(
				screen.getByRole('button', { name: /Add a recipe called .osso buco./ }),
			) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();

		// What the search looks through is the search box's own hint now, so
		// no sentence says it again here (#650, U3).
		expect(screen.getByRole('searchbox')).toHaveAttribute('placeholder', 'Name, ingredient, step…');
		expect(screen.queryByText(/searched every title/)).not.toBeInTheDocument();

		// Adding it by the name just typed is the main act; the other two beside it.
		expect(screen.getByRole('button', { name: /Add a recipe called .osso buco./ })).toHaveClass(
			'main-button',
		);
		expect(screen.getByRole('button', { name: /Add one from a web page/ })).toHaveClass(
			'second-button',
		);
		expect(screen.getByRole('button', { name: 'Add one from a recipe file' })).toHaveClass(
			'second-button',
		);

		// And no offer to turn Meaning Search on, because this reader cannot:
		// only an Operator can, and an offer somebody cannot act on is worse
		// than none (ADR 0029). Whether to make it is the Operation's answer.
		expect(screen.queryByRole('button', { name: /Turn it on/ })).not.toBeInTheDocument();
	});

	it('offers Meaning Search inside nothing-found, saying what accepting costs', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff({ offer: true }),
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
		});

		await screen.findByText(/Nothing called .osso buco./);

		// The offer says what is actually being agreed to before the button
		// rather than after it: Kamosu ships no weights, so this downloads
		// somebody else's under somebody else's terms (ADR 0029).
		expect(screen.getByText(/EmbeddingGemma/)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: /Gemma terms/ })).toHaveAttribute(
			'href',
			'https://ai.google.dev/gemma/terms',
		);
		expect(screen.getByRole('link', { name: /prohibited use policy/ })).toHaveAttribute(
			'href',
			'https://ai.google.dev/gemma/prohibited_use_policy',
		);
		expect(screen.getByRole('button', { name: /Turn it on/ })).toBeInTheDocument();
	});

	it('declines Meaning Search through the Operation, so it is never offered again', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			// Asked once, then answered: the second reading is what the screen
			// sees after declining, and it carries no offer.
			meaning_search_status: (() => {
				let asked = 0;
				return () =>
					asked++ === 0
						? meaningOff({ offer: true })
						: meaningOff({ state: 'declined', declined_at: '2026-08-30T00:00:00Z' });
			})(),
			decline_meaning_search: { state: 'declined' },
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
		});

		await fireEvent.click(await screen.findByRole('button', { name: /No thanks/ }));

		await vi.waitFor(() => {
			expect(kamosu.calls.map((call) => call.operation)).toContain('decline_meaning_search');
		});
		await vi.waitFor(() => {
			expect(screen.queryByRole('button', { name: /Turn it on/ })).not.toBeInTheDocument();
		});
	});

	it('shows the closest anyway, under exactly that label, rather than an empty screen', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff({ state: 'on', on: true, model_present: true }),
			search_recipes: {
				query: 'something with squid',
				// Meaning-matching always has a nearest neighbour, so "nothing
				// found" means "nothing close enough". Kamosu says exactly that
				// and shows the closest under that label — never letting a weak
				// match pass as a good one (ADR 0027).
				closest: true,
				recipes: [
					entry({
						title: 'Calamari',
						matched: {
							where: 'ingredient',
							line: '500 g calamari',
							step_number: null,
							by: 'meaning',
						},
					}),
				],
			},
		});

		expect(await screen.findByText(/Nothing called .something with squid./)).toBeInTheDocument();
		expect(screen.getByText('The closest anyway')).toBeInTheDocument();
		expect(screen.getByText('Calamari')).toBeInTheDocument();
		// The quoted line does not carry the words that were typed — that is
		// the whole point of a meaning match — so the card says which half of
		// searching found it, or it reads as a search gone wrong.
		expect(screen.getByText('Close in meaning')).toBeInTheDocument();
		expect(screen.getByText('500 g calamari')).toBeInTheDocument();
	});

	it('adds the recipe it offered to add, rather than pointing at a screen to add it on', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
			create_recipe: {
				branch_id: 'b_new',
				lineage_id: 'l_new',
				read_mark: 'm_1',
				cookbook: cookbookLabel(),
				name: null,
				writes: true,
				mine: true,
				arrived: false,
				hand_id: 'h_1',
				language: 'en',
				origin_address: null,
				head_version_id: 'v_new',
				versions: [],
				translation: null,
				tags: [],
				related_recipes: [],
				cooked: { count: 0, last_cooked_at: null, ratings: [] },
				foods_created: [],
			},
		});

		await fireEvent.click(
			await screen.findByRole('button', { name: /Add a recipe called .osso buco./ }),
		);

		// A recipe needs only a title (#6), so the query is the whole recipe:
		// it is made in the writer's own Cookbook and opened, with no screen
		// in between.
		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'create_recipe');
			expect(asked?.input).toEqual({ title: 'osso buco' });
		});
	});

	it('asks nothing of a cook in several Kitchens: a new recipe is always their own (#131)', async () => {
		// Before #131 a cook in several Kitchens was asked whose recipe it was
		// (#111). A recipe now lives in the Cookbook of whoever writes it, and
		// every Kitchen they cook in sees that, so there is nothing to ask.
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen, marcsKitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
			create_recipe: {
				branch_id: 'b_new',
				lineage_id: 'l_new',
				read_mark: 'm_1',
				cookbook: cookbookLabel(),
				name: null,
				writes: true,
				mine: true,
				arrived: false,
				hand_id: 'h_1',
				language: 'en',
				origin_address: null,
				head_version_id: 'v_new',
				versions: [],
				translation: null,
				tags: [],
				related_recipes: [],
				cooked: { count: 0, last_cooked_at: null, ratings: [] },
				foods_created: [],
			},
		});
		await fireEvent.click(
			await screen.findByRole('button', { name: /Add a recipe called .osso buco./ }),
		);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryAllByRole('radio')).toHaveLength(0);
		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'create_recipe');
			expect(asked?.input).toEqual({ title: 'osso buco' });
		});
	});

	it('reads the link it offered to import, waiting on the Job it is', async () => {
		const { kamosu } = renderScreen(Recipes, {
			runner_status: { has_runner: false, last_asked_at: null },
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: 'osso buco', closest: false, recipes: [] },
			import_web_link: { job_id: 'j_1' },
			get_job: {
				id: 'j_1',
				operation: 'import_web_link',
				status: 'completed',
				progress: {},
				error: null,
				errorCode: null,
				created_at: '2026-08-28T20:00:00.000Z',
				updated_at: '2026-08-28T20:00:01.000Z',
				result: {
					import_id: 'i_1',
					cookbook_id: 'c_1',
					source_kind: 'web',
					arrived: [
						{
							branch_id: 'b_landed',
							lineage_id: 'l_landed',
							foreign_id: 'https://example.test/osso-buco',
							status: 'created',
							title: 'Osso Buco',
						},
					],
					offered: [],
					unreadable: [],
				},
			},
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Add one from a web page/ }));
		const field = await screen.findByLabelText(/address/);
		await fireEvent.input(field, { target: { value: 'https://example.test/osso-buco' } });
		await fireEvent.submit(field.closest('form')!);

		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'import_web_link');
			expect(asked?.input).toMatchObject({ url: 'https://example.test/osso-buco' });
		});
		// Reading a page is slow, so it is a Job, and a Job is read back the one
		// way any Job ever is (ADR 0032).
		await vi.waitFor(() => {
			expect(kamosu.calls.map((call) => call.operation)).toContain('get_job');
		});
	});

	it('says the shelf is empty rather than that a search failed, when nothing was searched for', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [] },
		});

		expect(await screen.findByText(/The shelf is empty/)).toBeInTheDocument();
		expect(screen.queryByText(/Nothing called/)).not.toBeInTheDocument();
	});

	it('quotes the line that matched, and says where it came from', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: {
				query: 'chocolate',
				closest: false,
				recipes: [
					entry({
						title: 'Chilli con carne',
						matched: {
							where: 'ingredient',
							line: '50 g dark chocolate',
							step_number: null,
							by: 'words',
						},
					}),
					entry({
						lineage_id: 'l_2',
						branch_id: 'b_2',
						title: 'Braised Beef',
						matched: {
							where: 'step',
							line: 'Stir in a square of chocolate.',
							step_number: 2,
							by: 'words',
						},
					}),
				],
			},
		});

		const ingredient = (await screen.findByText('Ingredient')).parentElement!;
		expect(ingredient).toHaveTextContent('50 g dark chocolate');
		// The word typed is set bold in the line, so it shows why it matched (#650).
		expect(within(ingredient).getByText('chocolate').tagName).toBe('B');
		// The number is the one the recipe page shows, Sections taking none.
		expect(screen.getByText('Step 2').parentElement).toHaveTextContent(
			'Stir in a square of chocolate.',
		);
	});

	it('says a title match by its label alone, since the title is already on the card (#650)', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: {
				query: 'miso',
				closest: false,
				recipes: [
					entry({
						matched: { where: 'title', line: 'Miso Soup', step_number: null, by: 'words' },
					}),
				],
			},
		});

		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		expect(screen.getAllByText('Miso Soup')).toHaveLength(1);
		// Every result says why it matched, a title's included (R6).
		expect(screen.getByText('In the name')).toBeInTheDocument();
	});

	it('marks nothing bold in a line found by its meaning, which holds no word typed', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff({ on: true }),
			search_recipes: {
				query: 'kimchi pancake',
				closest: false,
				recipes: [
					entry({
						matched: {
							where: 'step',
							line: 'Flip the pancake and cook the other side.',
							step_number: 3,
							by: 'meaning',
						},
					}),
				],
			},
		});
		const label = await screen.findByText('Close in meaning');
		expect(label.parentElement).toHaveTextContent('Flip the pancake and cook the other side.');
		expect(label.parentElement!.querySelector('b')).toBeNull();
	});

	it('marks a recipe shown in a Language its reader did not ask for', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [
					entry({ title: 'Îles Flottantes', language: 'fr', language_fallback: true }),
					entry({ lineage_id: 'l_2', branch_id: 'b_2', title: 'Miso Soup' }),
				],
			},
		});

		// Shown, not hidden: a Language preference never hides a recipe from
		// its owner (ADR 0006). The mark says which Language it fell back to.
		expect(await screen.findByText('Îles Flottantes')).toBeInTheDocument();
		expect(screen.getByText('fr')).toBeInTheDocument();
		expect(screen.getByText('In French')).toBeInTheDocument();
		expect(screen.queryByText('In English')).not.toBeInTheDocument();
	});

	it('marks the English recipes, and not the French, for somebody reading in French (#112)', async () => {
		// What the shelf looks like the moment a cook sets their Reading
		// Language to French: the Core has already chosen each title and said
		// which fell back, and the screen marks exactly those, recipes and Tags
		// alike, in words rather than codes.
		renderScreen(Recipes, {
			list_tags: {
				tags: [
					{
						id: 't_weeknight',
						cookbook_id: 'c_1',
						name: 'weeknight',
						language: 'en',
						names: [{ language: 'en', name: 'weeknight' }],
						recipes: 12,
						own_recipes: 12,
						language_fallback: true,
					},
				],
			},
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [
					entry({ title: 'Poulet frit coréen', language: 'fr' }),
					entry({
						lineage_id: 'l_2',
						branch_id: 'b_2',
						title: 'Miso Soup',
						language: 'en',
						language_fallback: true,
					}),
				],
			},
		});

		expect(await screen.findByText('Poulet frit coréen')).toBeInTheDocument();
		expect(screen.queryByText('In French')).not.toBeInTheDocument();
		// One mark on the card, one on the Tag chip in the Tags list (#445):
		// both say the word.
		expect(screen.getAllByText('In English')).toHaveLength(1);
		const tags = await openGroup('Tags');
		expect(tags.getByText('In English')).toBeInTheDocument();
		expect(screen.queryByText('In en')).not.toBeInTheDocument();
	});

	it('marks nothing on a recipe whose Language is unknown', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [
					entry({
						title: 'Sukiyaki Udon',
						language: 'unknown',
						language_fallback: false,
					}),
				],
			},
		});

		// A recipe honestly written in two Languages is not in a Language its
		// reader failed to ask for — it is in no single one. So it shows to
		// everybody exactly as it is: no badge, no nag (ADR 0006).
		expect(await screen.findByText('Sukiyaki Udon')).toBeInTheDocument();
		expect(screen.queryByText('unknown')).not.toBeInTheDocument();
		expect(screen.queryByText(/^In /)).not.toBeInTheDocument();
	});

	it('names no Kitchen on a card, and offers a line of Kitchens only where there are several', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});

		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Maison' })).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Kitchens' })).not.toBeInTheDocument();
		// No chip stands for the whole shelf: with nothing held, that is what shows (#231).
		expect(screen.queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
	});

	it('offers one filter per Kitchen where the Person cooks in several, and asks with it', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: {
				kitchens: [kitchen, marcsKitchen],
			},
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});

		await pick('Kitchens', 'Chez Marc');

		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(-1)?.input).toMatchObject({ kitchen_id: 'k_marc' });
		});
		// The list closed on the pick, and a chip says what is held, its ×
		// letting it go in one tap (#650).
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(await groupButton('Kitchens')).toHaveTextContent(/^Kitchens$/);
		expect(screen.getByRole('button', { name: 'Stop showing only Chez Marc' })).toHaveTextContent(
			'Chez Marc',
		);

		// Held on the screen and nowhere else: nothing was written to the URL,
		// so a filter cannot greet you tomorrow or survive the back button.
		expect(window.location.search).toBe('');
	});

	// --- How it was cooked (#445) -------------------------------------------

	it('holds several Cooking choices at once, says them on its button, and asks with them', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: ({ cooking }) => ({
				query: null,
				closest: false,
				recipes: cooking?.includes('no') ? [] : [entry()],
			}),
		});

		const list = await openGroup('Cooked or not');
		expect(
			list
				.getAllByRole('button')
				.filter((one) => one.hasAttribute('aria-pressed'))
				.map((one) => one.textContent?.trim()),
		).toEqual([
			'Never cooked',
			'Cooked, not rated',
			'Would cook again',
			'Would change something',
			"Wouldn't cook again",
		]);
		expect(list.getByText('Shows recipes that match any you tick.')).toBeInTheDocument();

		// Several at once, and the list stays open between them.
		await fireEvent.click(list.getByRole('button', { name: 'Would change something' }));
		await fireEvent.click(list.getByRole('button', { name: 'Would cook again' }));
		expect(list.getByRole('button', { name: 'Would cook again' })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		// In the list's order, not the order tapped: one set of choices is one
		// ask, so the phone keeps one answer for it.
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cooking: ['again', 'tweak'] }),
		);
		await fireEvent.click(list.getByRole('button', { name: 'Done' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		// One chip for each, in the list's order, each letting its own go (#650).
		expect(
			screen
				.getAllByRole('button', { name: /^Stop showing only/ })
				.map((chip) => chip.textContent?.trim()),
		).toEqual(['Would cook again', 'Would change something']);

		// Narrowed to nothing, it says a filter did it rather than that the shelf is empty.
		await fireEvent.click(
			(await openGroup('Cooked or not')).getByRole('button', { name: "Wouldn't cook again" }),
		);
		expect(await screen.findByText(/Nothing here matches/)).toBeInTheDocument();

		// Show all recipes lets go of all of them, and closes the list.
		await fireEvent.click(
			(await openGroup('Cooked or not')).getByRole('button', { name: 'Show all recipes' }),
		);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		// Nothing held is no `cooking` at all: the ask the phone kept answers for
		// before there was a Cooking list.
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).not.toHaveProperty('cooking'));
		expect(screen.queryByRole('button', { name: /^Stop showing only/ })).not.toBeInTheDocument();
		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
	});

	// --- Browsing by tag (#104) ---------------------------------------------
	//
	// The half of the choice that makes a tag something you get around
	// by rather than a word a search happens to match. The three states are
	// covered between these: a library with no tags, which is every new
	// instance and was this project's own on the day it imported 86 recipes; a
	// handful; and a full shelf with one tag named in another Language.

	it('draws no tag row at all where no Cookbook files by anything yet', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});

		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		// A button over nothing is worse than no button. The tick that
		// always exists is untouched, and so is Cooking, which always has its five.
		expect(screen.queryByRole('button', { name: /^Tags/ })).not.toBeInTheDocument();
		expect(await groupButton('Cooked or not')).toBeInTheDocument();
		expect(
			screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' }),
		).toBeInTheDocument();
	});

	it('narrows the shelf by a tag, through the Operation, and counts by that tag', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: {
				tags: [
					shelfTag('t_spicy', 'spicy', 14),
					shelfTag('t_batch', 'batch cook', 9),
					// Named only in French, read by somebody reading English.
					{
						id: 't_mijote',
						cookbook_id: 'c_1',
						name: 'mijoté',
						language: 'fr',
						names: [{ language: 'fr', name: 'mijoté' }],
						recipes: 7,
						own_recipes: 7,
						// The Core says this, not the screen (#104).
						language_fallback: true,
					},
				],
			},
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});

		// Alphabetical by the word the reader sees, which is the only order a
		// person can predict.
		const list = await openGroup('Tags');
		// A tag named in another Language keeps its own word and says which
		// Language that is (ADR 0006).
		expect(list.getByRole('button', { name: /mijoté/ })).toBeInTheDocument();
		expect(list.getByText('fr')).toBeInTheDocument();
		expect(list.getByText('In French')).toBeInTheDocument();
		await fireEvent.click(list.getByRole('button', { name: /spicy/ }));

		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(-1)?.input).toMatchObject({ tag_id: 't_spicy' });
		});

		// The count is said by the tag rather than by the shelf, because that is
		// the question the reader just asked.
		expect(await screen.findByText('1 tagged spicy')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Stop showing only spicy' })).toBeInTheDocument();

		// Tapping the held chip again lets it go, and so does Clear.
		const again = await openGroup('Tags');
		expect(again.getByRole('button', { name: /spicy/ })).toHaveAttribute('aria-pressed', 'true');
		await fireEvent.click(again.getByRole('button', { name: /spicy/ }));
		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(-1)?.input).toMatchObject({ tag_id: null });
		});
	});

	it('says which tag found nothing, rather than that the library is empty', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [shelfTag('t_try', 'to try', 0)] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [] },
		});

		await pick('Tags', /to try/);

		// "You have no recipes" would be a lie about the other eighty-five.
		await vi.waitFor(() => {
			expect(kamosu.calls.at(-1)?.input).toMatchObject({ tag_id: 't_try' });
		});
		expect(await screen.findByText('Nothing is tagged to try yet.')).toBeInTheDocument();
	});

	it('does not say a tag found nothing when a Cooking choice narrowed the shelf too (#445)', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [shelfTag('t_vegan', 'Vegan', 12)] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: ({ cooking, tag_id }) => ({
				query: null,
				closest: false,
				recipes: cooking?.length && tag_id ? [] : [entry()],
			}),
		});

		await pick('Tags', /Vegan/);
		const list = await openGroup('Cooked or not');
		await fireEvent.click(list.getByRole('button', { name: "Wouldn't cook again" }));
		await fireEvent.click(list.getByRole('button', { name: 'Done' }));

		// Twelve recipes are tagged Vegan; none of them was rated No.
		expect(await screen.findByText(/Nothing here matches/)).toBeInTheDocument();
		expect(screen.queryByText(/Nothing is tagged/)).not.toBeInTheDocument();
	});

	it('offers each Kitchen the words its own Cookbooks file by, and lets the narrowing go with them', async () => {
		// The chips follow the Kitchen chip: a word no Cookbook in that Kitchen
		// files by can only ever find nothing, and worse, left lit it narrows
		// the shelf to nothing with no chip on screen to turn off. Each
		// Kitchen's words are its own list, read once (#131): the one-per-word
		// list keeps ONE Tag per word, and that Tag may belong to a Cookbook the
		// Kitchen does not see.
		const ines = kitchenAnswer('k_ines', {
			name: 'Chez Inès',
			cookbooks: [cookbookLabel(), cookbookLabel('c_ines', ['Inès'])],
		});
		const everywhere = [
			shelfTag('t_spicy', 'spicy', 14),
			shelfTag('t_marc', 'from Marc', 3, 'c_marc'),
			shelfTag('t_ines', 'from Inès', 2, 'c_ines'),
		];
		const kamosu = standIn({
			list_tags: () => {
				const asked = kamosu.calls.filter((call) => call.operation === 'list_tags').at(-1)
					?.input as { kitchen_id?: string } | undefined;
				if (asked?.kitchen_id === 'k_marc') {
					return { tags: [everywhere[0]!, everywhere[1]!] };
				}
				if (asked?.kitchen_id) return { tags: [everywhere[0]!, everywhere[2]!] };
				return { tags: everywhere };
			},
			list_kitchens: { kitchens: [kitchen, marcsKitchen, ines] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
		render(ShelfTestHarness, { props: { client: kamosu.client, tag: null } });

		// Every word to begin with, because the shelf is every Kitchen.
		const words = await openGroup('Tags');
		expect(words.getByRole('button', { name: /from Marc/ })).toBeInTheDocument();
		await fireEvent.click(words.getByRole('button', { name: /from Inès/ }));
		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(-1)?.input).toMatchObject({ tag_id: 't_ines' });
		});
		// Once for every word, once for each of three Kitchens, once for each of
		// the three Cookbooks they see (#231).
		expect(kamosu.calls.filter((call) => call.operation === 'list_tags')).toHaveLength(7);

		// Filtering to Marc's Kitchen offers his Kitchen's words: Inès's goes,
		// and the narrowing goes with it rather than stranding an invisible
		// filter. Stéphane's own words stay: his Cookbook is seen there too.
		await pick('Kitchens', 'Chez Marc');

		await vi.waitFor(async () => {
			expect(await groupButton('Tags')).toHaveTextContent(/^Tags$/);
		});
		const theirs = await openGroup('Tags');
		expect(theirs.queryByRole('button', { name: /from Inès/ })).not.toBeInTheDocument();
		expect(theirs.getByRole('button', { name: /from Marc/ })).toBeInTheDocument();
		expect(theirs.getByRole('button', { name: /spicy/ })).toBeInTheDocument();
		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(-1)?.input).toMatchObject({ kitchen_id: 'k_marc', tag_id: null });
		});
	});

	it('asks once for every word on the shelf, and once for each Kitchen’s and each Cookbook’s (#131, #231)', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [shelfTag('t_spicy', 'spicy', 14)] },
			list_kitchens: { kitchens: [kitchen, marcsKitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
		expect(await groupButton('Tags')).toBeInTheDocument();
		await vi.waitFor(() =>
			expect(kamosu.calls.filter((call) => call.operation === 'list_tags')).toHaveLength(5),
		);
		const asked = kamosu.calls
			.filter((call) => call.operation === 'list_tags')
			.map((call) => call.input);
		expect(asked).toEqual([
			{ everywhere: true },
			{ kitchen_id: kitchen.id },
			{ kitchen_id: 'k_marc' },
			{ cookbook_id: 'c_1' },
			{ cookbook_id: 'c_marc' },
		]);
	});

	it('shows the shelf rather than a failure when ?tag= names a tag that is not here', async () => {
		// Stale, or somebody else's: `search_recipes` answers not-found (ADR
		// 0040). Left standing, that wore the whole screen as a failure with no
		// chip lit to turn the filter off.
		const kamosu = standIn({
			list_tags: { tags: [shelfTag('t_spicy', 'spicy', 14)] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: () => {
				const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
				return asked.some((call) => (call.input as { tag_id?: string }).tag_id === 't_gone')
					? { refuse: 'not_found' as const, message: 'no such Tag' }
					: { query: null, closest: false, recipes: [entry()] };
			},
		});
		render(ShelfTestHarness, { props: { client: kamosu.client, tag: 't_gone' } });

		// The shelf, not "Your recipes could not be searched just now."
		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		expect(screen.queryByText(/could not be searched/)).not.toBeInTheDocument();
		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(-1)?.input).toMatchObject({ tag_id: null });
		});
	});

	it('opens already narrowed when a chip on a recipe sent the reader here', async () => {
		// `?tag=` is a message from the recipe page, read by the route into a
		// prop. Nothing on this screen ever writes it, which is why arriving
		// tagged and arriving by the tab bar are two different renders rather
		// than one screen with a memory.
		const kamosu = standIn({
			list_tags: { tags: [shelfTag('t_spicy', 'spicy', 14)] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
		render(ShelfTestHarness, { props: { client: kamosu.client, tag: 't_spicy' } });

		// The first ask already carries the tag: the reader does not watch the
		// whole shelf draw and then collapse.
		await vi.waitFor(() => {
			const asked = kamosu.calls.filter((call) => call.operation === 'search_recipes');
			expect(asked.at(0)?.input).toMatchObject({ tag_id: 't_spicy' });
		});
		expect(await screen.findByText('1 tagged spicy')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Stop showing only spicy' })).toBeInTheDocument();
	});

	// --- Searching as you type (#121) ---------------------------------------
	//
	// The shelf, the Component picker and the Related sheet share one helper for
	// the waiting and the dropping of stale answers. Svelte re-asks only when a
	// value it SAW read changes, so a helper that reads the search box in the
	// wrong place still works on first open and then silently stops following
	// the thumb. These drive the real inputs, which is the only place that fails.

	it('follows what is typed, and asks again when a filter or a tag changes', async () => {
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [shelfTag('t_spicy', 'spicy', 1)] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: ({ query }) =>
				query === 'curry'
					? {
							query,
							closest: false,
							recipes: [entry({ lineage_id: 'l_curry', title: 'Katsu Curry' })],
						}
					: { query: query ?? null, closest: false, recipes: [entry()] },
		});
		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();

		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'curry' } });

		expect(await screen.findByText('Katsu Curry')).toBeInTheDocument();
		expect(screen.queryByText('Miso Soup')).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' }));
		await vi.waitFor(() => {
			expect(searches(kamosu).at(-1)).toMatchObject({ query: 'curry', mine: true });
		});

		await pick('Tags', /spicy/);
		await vi.waitFor(() => {
			expect(searches(kamosu).at(-1)).toMatchObject({
				query: 'curry',
				mine: true,
				tag_id: 't_spicy',
			});
		});

		const cooking = await openGroup('Cooked or not');
		await fireEvent.click(cooking.getByRole('button', { name: 'Never cooked' }));
		await vi.waitFor(() => {
			expect(searches(kamosu).at(-1)).toMatchObject({
				query: 'curry',
				mine: true,
				tag_id: 't_spicy',
				cooking: ['never_cooked'],
			});
		});
	});

	it('asks the same search again once Meaning Search is on, so what it finds appears', async () => {
		let on = false;
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: () =>
				on ? meaningOff({ state: 'on', on: true }) : meaningOff({ offer: true }),
			accept_meaning_search_terms: { state: 'accepted' },
			download_meaning_model: { job_id: 'j_model' },
			build_meaning_index: () => {
				on = true;
				return { job_id: 'j_index' };
			},
			get_job: ({ job_id }) => ({
				id: job_id,
				operation: job_id === 'j_model' ? 'download_meaning_model' : 'build_meaning_index',
				status: 'completed',
				progress: {},
				error: null,
				errorCode: null,
				created_at: '2026-09-26T10:00:00.000Z',
				updated_at: '2026-09-26T10:00:01.000Z',
				result:
					job_id === 'j_model'
						? {
								model: 'embeddinggemma-300m',
								repository: 'google/embeddinggemma-300m',
								revision: 'r1',
							}
						: { indexed: 1 },
			}),
			// Words alone find nothing; by meaning, the stew is close enough.
			search_recipes: ({ query }) => ({
				query: query ?? null,
				closest: false,
				recipes: on ? [entry({ lineage_id: 'l_stew', title: 'Veal Stew' })] : [],
			}),
		});

		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'osso buco' } });
		await fireEvent.click(await screen.findByRole('button', { name: /Turn it on/ }));

		expect(await screen.findByText('Veal Stew')).toBeInTheDocument();
		expect(searches(kamosu).at(-1)).toMatchObject({ query: 'osso buco' });
	});

	it('asks its current search again when the server answers otherwise than the phone did (#76)', async () => {
		let served = 'phone';
		const { kamosu } = renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: ({ query }) => ({
				query: query ?? null,
				closest: false,
				recipes: [
					served === 'phone' ? entry() : entry({ lineage_id: 'l_curry', title: 'Katsu Curry' }),
				],
			}),
		});
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'soup' } });
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ query: 'soup' }));
		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();

		served = 'server';
		serverAnsweredSearchesOtherwise();

		expect(await screen.findByText('Katsu Curry')).toBeInTheDocument();
		expect(searches(kamosu).at(-1)).toMatchObject({ query: 'soup' });
	});
});

describe('adding a recipe (#174, #650)', () => {
	afterEach(() => {
		Reflect.deleteProperty(navigator, 'onLine');
	});

	/**
	 * A full shelf that already holds a chicken curry, which is the whole case,
	 * on an instance with no Runner, as most are (#278).
	 */
	const fullShelf = {
		runner_status: { has_runner: false, last_asked_at: null },
		list_tags: { tags: [] },
		list_kitchens: { kitchens: [kitchen] },
		meaning_search_status: meaningOff(),
		search_recipes: {
			query: null,
			closest: false,
			recipes: [
				entry({ title: 'Chicken katsu curry' }),
				entry({ lineage_id: 'l_2', branch_id: 'b_2', title: 'Miso Soup' }),
			],
		},
	};

	const made = {
		branch_id: 'b_new',
		lineage_id: 'l_new',
		read_mark: 'm_1',
		cookbook: cookbookLabel(),
		name: null,
		writes: true,
		mine: true,
		arrived: false,
		hand_id: 'h_1',
		language: 'en',
		origin_address: null,
		head_version_id: 'v_new',
		versions: [],
		translation: null,
		tags: [],
		related_recipes: [],
		cooked: { count: 0, last_cooked_at: null, ratings: [] },
		foods_created: [],
	};

	describe('an offer of a search that found nothing, answered once another search is typed (#998)', () => {
		async function pressed() {
			const held = heldBack<never>();
			const { kamosu } = renderScreen(Recipes, {
				...fullShelf,
				create_recipe: () => held.answer,
				search_recipes: ({ query }) =>
					query === 'osso buco' ? { query, closest: false, recipes: [] } : fullShelf.search_recipes,
			});
			const box = await screen.findByRole('searchbox');
			await fireEvent.input(box, { target: { value: 'osso buco' } });
			await fireEvent.click(await screen.findByRole('button', { name: /called .osso buco./ }));
			await fireEvent.input(box, { target: { value: '' } });
			await vi.waitFor(() => expect(screen.queryByText(/Nothing called/)).toBeNull());
			expect(kamosu.calls.some((call) => call.operation === 'create_recipe')).toBe(true);
			return held.release;
		}

		it('still opens the recipe, since the cook never left the page', async () => {
			(await pressed())(made as never);
			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_new'));
		});

		it('says a refusal on the card, since the offer that would have said it is gone', async () => {
			const release = await pressed();
			render(Unsaid, { props: { pathname: '/recipes' } });
			release({ refuse: 'internal', message: 'The disk is full.' } as never);
			expect(await saidThere('osso buco was not added')).toHaveTextContent('The disk is full.');
		});
	});

	/** *Add a recipe* beside the title, and the sheet it opens (#650). */
	async function openTheSheet() {
		const add = await screen.findByRole('button', { name: 'Add a recipe' });
		await fireEvent.click(add);
		// It asks whether there is a Runner first (#278).
		await screen.findByRole('dialog', { name: 'Add a recipe' });
		return add;
	}

	it('is there with a full library and no search, and offers the five sources', async () => {
		renderScreen(Recipes, fullShelf);
		await screen.findByText('Chicken katsu curry');

		await openTheSheet();
		expect(screen.getByRole('button', { name: /From a web page/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /From a recipe file/ })).toBeInTheDocument();
		// A PDF has a row of its own, apart from the zip file (#176, settled on #174).
		expect(
			screen.getByRole('button', { name: /From a PDF.*A recipe printed or saved as a PDF/ }),
		).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /Write it yourself/ })).toBeInTheDocument();
		// The fourth, from #175: pasted text, before any recipe page exists.
		expect(
			screen.getByRole('button', {
				name: /From text you copied.*Kamosu sorts it into title, ingredients and method/,
			}),
		).toBeInTheDocument();
		// With no Runner there is no photo or video to offer, and nothing is grouped (#278, #349).
		expect(
			screen.queryByRole('button', { name: /From a photo of a page/ }),
		).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /From a video/ })).not.toBeInTheDocument();
		expect(screen.queryByText(/Kamosu's AI agent/)).not.toBeInTheDocument();
		// The quiet row #93 put above the shelf is gone, replaced by this.
		expect(screen.queryByText('Add a recipe from a link')).not.toBeInTheDocument();
	});

	it('writes a recipe whose title shares words with one already here, and opens it', async () => {
		const { kamosu } = renderScreen(Recipes, { ...fullShelf, create_recipe: made });

		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /Write it yourself/ }));
		// The list closes and the title is asked for in place (ADR 0027).
		expect(screen.queryByRole('button', { name: /From a web page/ })).not.toBeInTheDocument();
		const field = screen.getByLabelText('What is it called?');
		await fireEvent.input(field, { target: { value: 'Chicken curry' } });
		await fireEvent.submit(field.closest('form')!);

		// A search for these words finds the katsu curry and never offers to add
		// one. The + asks for no search, and a title is a whole recipe (#6), made
		// in the writer's own Cookbook with nothing asked (ADR 0041).
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_new'));
		const asked = kamosu.calls.find((call) => call.operation === 'create_recipe');
		expect(asked?.input).toEqual({ title: 'Chicken curry' });
	});

	/** A lemon loaf as `read_pasted_recipe` answers it: a title, a heading, and the split. */
	const LEMON_LOAF: ReadPastedRecipeOutput = {
		title: 'Lemon drizzle loaf',
		lines: [
			{ kind: 'line', text: '225g butter, softened' },
			{ kind: 'line', text: '4 eggs' },
			{ kind: 'section', text: 'For the drizzle' },
			{ kind: 'line', text: '1½ lemons, juiced' },
			{ kind: 'line', text: 'Beat the butter and sugar until pale.' },
			{ kind: 'line', text: 'Pour the drizzle over the warm cake.' },
		],
		boundary: 4,
		note: null,
	};

	async function pasteThroughThePlus(text = 'Lemon drizzle loaf\n225g butter…') {
		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From text you copied/ }));
		const field = screen.getByLabelText('The recipe, pasted as text');
		await fireEvent.input(field, { target: { value: text } });
		await fireEvent.submit(field.closest('form')!);
		// The check sheet takes the add sheet's place, under the same name (#650).
		await screen.findByLabelText('Title');
		return screen.getByRole('dialog', { name: 'From text you copied' });
	}

	// #175, as chosen: pasted text is a fourth source, so the recipe
	// is made from the text rather than from a title somebody makes up first.
	it('reads pasted text, shows what it made, and makes the recipe from it unsaved', async () => {
		const { kamosu } = renderScreen(Recipes, {
			...fullShelf,
			read_pasted_recipe: LEMON_LOAF,
			create_recipe: made,
		});

		const sheet = await pasteThroughThePlus();
		expect(kamosu.calls.find((call) => call.operation === 'read_pasted_recipe')?.input).toEqual({
			text: 'Lemon drizzle loaf\n225g butter…',
		});
		expect(sheet).toHaveTextContent('3 ingredients and 2 steps.');
		expect(screen.getByLabelText('Title')).toHaveValue('Lemon drizzle loaf');
		expect(sheet).toHaveTextContent('Nothing is saved until you save.');

		await fireEvent.click(screen.getByRole('button', { name: 'Make this recipe' }));
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_new'));
		// Made from its title alone; the lines wait on the writing screen for Save.
		expect(kamosu.calls.find((call) => call.operation === 'create_recipe')?.input).toEqual({
			title: 'Lemon drizzle loaf',
		});
		expect(kamosu.calls.some((call) => call.operation === 'save_recipe_version')).toBe(false);
		expect(takePaste('b_new')).toEqual({
			title: 'Lemon drizzle loaf',
			note: null,
			source: null,
			ingredients: [
				{ kind: 'ingredient', text: '225g butter, softened' },
				{ kind: 'ingredient', text: '4 eggs' },
				{ kind: 'section', text: 'For the drizzle' },
				{ kind: 'ingredient', text: '1½ lemons, juiced' },
			],
			steps: [
				{ kind: 'step', text: 'Beat the butter and sugar until pale.' },
				{ kind: 'step', text: 'Pour the drizzle over the warm cake.' },
			],
		});
		// Taken once: a reload later opens the recipe as it is saved.
		expect(takePaste('b_new')).toBeUndefined();
	});

	it('asks for a title when the paste carried none, before anything is made', async () => {
		const { kamosu } = renderScreen(Recipes, {
			...fullShelf,
			read_pasted_recipe: { ...LEMON_LOAF, title: null },
			create_recipe: made,
		});

		const sheet = await pasteThroughThePlus();
		expect(sheet).toHaveTextContent('No title in it, so give it one here.');
		const make = screen.getByRole('button', { name: 'Make this recipe' });
		expect(make).toBeDisabled();

		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Lemon loaf' } });
		await fireEvent.click(make);
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_new'));
		expect(kamosu.calls.find((call) => call.operation === 'create_recipe')?.input).toEqual({
			title: 'Lemon loaf',
		});
		expect(takePaste('b_new')?.title).toBe('Lemon loaf');
	});

	it('says why the paste could not be read, where it was pasted', async () => {
		renderScreen(Recipes, {
			...fullShelf,
			read_pasted_recipe: { refuse: 'bad_request', message: 'too long' },
		});
		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From text you copied/ }));
		const field = screen.getByLabelText('The recipe, pasted as text');
		await fireEvent.input(field, { target: { value: 'something' } });
		await fireEvent.submit(field.closest('form')!);
		// Said in the add sheet, under the text, which stays to be changed (#650).
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('too long');
		expect(screen.getByRole('dialog', { name: 'From text you copied' })).toContainElement(alert);
		expect(screen.getByLabelText('The recipe, pasted as text')).toHaveValue('something');
	});

	it('says why writing was refused, where the title was typed', async () => {
		renderScreen(Recipes, {
			...fullShelf,
			create_recipe: { refuse: 'bad_request', message: 'a recipe needs a title' },
		});

		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /Write it yourself/ }));
		const field = screen.getByLabelText('What is it called?');
		await fireEvent.input(field, { target: { value: 'Chicken curry' } });
		await fireEvent.submit(field.closest('form')!);

		expect(await screen.findByRole('alert')).toHaveTextContent('a recipe needs a title');
		expect(went).not.toHaveBeenCalled();
	});

	it('reads a link in place, waiting on the Job it is', async () => {
		const { kamosu } = renderScreen(Recipes, {
			...fullShelf,
			import_web_link: { job_id: 'j_1' },
			get_job: {
				id: 'j_1',
				operation: 'import_web_link',
				status: 'completed',
				progress: {},
				error: null,
				errorCode: null,
				created_at: '2026-09-27T10:00:00.000Z',
				updated_at: '2026-09-27T10:00:01.000Z',
				result: {
					import_id: 'i_1',
					cookbook_id: 'c_1',
					source_kind: 'web',
					arrived: [
						{
							branch_id: 'b_landed',
							lineage_id: 'l_landed',
							foreign_id: 'https://example.test/chicken-curry',
							status: 'created',
							title: 'Chicken curry',
						},
					],
					offered: [],
					unreadable: [],
				},
			},
		});

		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From a web page/ }));
		const field = await screen.findByLabelText(/address/);
		await fireEvent.input(field, { target: { value: 'https://example.test/chicken-curry' } });
		await fireEvent.submit(field.closest('form')!);

		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_landed'));
		expect(kamosu.calls.find((call) => call.operation === 'import_web_link')?.input).toEqual({
			url: 'https://example.test/chicken-curry',
		});
		// The recipe it made says so when it opens, with Undo (#650).
		expect(takeAdded('b_landed')).toBe(true);
	});

	it('says nothing was added when the address lands on a recipe already here (#650)', async () => {
		renderScreen(Recipes, {
			...fullShelf,
			import_web_link: { job_id: 'j_1' },
			get_job: {
				id: 'j_1',
				operation: 'import_web_link',
				status: 'completed',
				progress: {},
				error: null,
				errorCode: null,
				created_at: '2026-09-27T10:00:00.000Z',
				updated_at: '2026-09-27T10:00:01.000Z',
				result: {
					import_id: 'i_1',
					cookbook_id: 'c_1',
					source_kind: 'web',
					arrived: [
						{
							branch_id: 'b_had',
							lineage_id: 'l_had',
							foreign_id: 'https://example.test/chicken-curry',
							status: 'unchanged',
							title: 'Chicken curry',
						},
					],
					offered: [],
					unreadable: [],
				},
			},
		});

		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From a web page/ }));
		const field = await screen.findByLabelText(/address/);
		await fireEvent.input(field, { target: { value: 'https://example.test/chicken-curry' } });
		await fireEvent.submit(field.closest('form')!);

		// It opens the recipe the cook already had, and offers no Undo that would delete it.
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_had'));
		expect(takeAdded('b_had')).toBe(false);
	});

	/** A blog post with no recipe data, as an instance with no Runner reads it (#301). */
	const READ_FROM_THE_PAGE = {
		title: 'Vietnamese Beef Curry (Cari Bo)',
		lines: [
			{ kind: 'section' as const, text: 'Ingredients' },
			{ kind: 'line' as const, text: '2 tbsp grated fresh ginger' },
			{ kind: 'line' as const, text: '4 tbsp fish sauce' },
			{ kind: 'section' as const, text: 'Method :' },
			{ kind: 'line' as const, text: 'Simmer the beef for an hour.' },
		],
		boundary: 3,
		note: 'Cari Bo\nMy mum makes this once a month.',
		source: { text: 'blog.example', link: 'https://blog.example/cari-bo.html' },
	};

	/** `import_web_link` answering what it read, having landed nothing. */
	const readNotLanded = {
		import_web_link: { job_id: 'j_1' },
		get_job: {
			id: 'j_1',
			operation: 'import_web_link',
			status: 'completed' as const,
			progress: {},
			error: null,
			errorCode: null,
			created_at: '2026-10-14T10:00:00.000Z',
			updated_at: '2026-10-14T10:00:01.000Z',
			result: { to_check: READ_FROM_THE_PAGE },
		},
	};

	// #301: with no Runner, a page with no recipe data comes back read from
	// its own text, and is checked on the sheet a paste is checked on.
	it('checks a page read from its own text on the paste sheet, and keeps the page as its Source', async () => {
		const { kamosu } = renderScreen(Recipes, {
			...fullShelf,
			...readNotLanded,
			create_recipe: made,
		});

		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From a web page/ }));
		const field = await screen.findByLabelText(/address/);
		await fireEvent.input(field, { target: { value: 'https://blog.example/cari-bo.html' } });
		await fireEvent.submit(field.closest('form')!);

		// The check sheet takes the add sheet's place, under the same name.
		expect(await screen.findByLabelText('Title')).toHaveValue('Vietnamese Beef Curry (Cari Bo)');
		const sheet = screen.getByRole('dialog', { name: 'From a web page' });
		// Why a check is asked, said before anything else (the choice on #301).
		expect(sheet).toHaveTextContent(
			"Kamosu found no recipe on this page, so it read the page's own text.",
		);
		expect(sheet).toHaveTextContent('2 ingredients and 1 steps.');
		expect(sheet).toHaveTextContent('My mum makes this once a month.');
		expect(went).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Make this recipe' }));
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_new'));
		expect(kamosu.calls.some((call) => call.operation === 'save_recipe_version')).toBe(false);
		expect(takePaste('b_new')).toMatchObject({
			title: 'Vietnamese Beef Curry (Cari Bo)',
			source: { text: 'blog.example', link: 'https://blog.example/cari-bo.html' },
			ingredients: [
				{ kind: 'section', text: 'Ingredients' },
				{ kind: 'ingredient', text: '2 tbsp grated fresh ginger' },
				{ kind: 'ingredient', text: '4 tbsp fish sauce' },
			],
		});
	});

	it('checks a page read from its own text where a search found nothing, too', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: 'cari bo', closest: false, recipes: [] },
			runner_status: { has_runner: false, last_asked_at: null },
			...readNotLanded,
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Add one from a web page/ }));
		const field = await screen.findByLabelText(/address/);
		await fireEvent.input(field, { target: { value: 'https://blog.example/cari-bo.html' } });
		await fireEvent.submit(field.closest('form')!);

		// The check sheet takes the add sheet's place, under the same name.
		expect(await screen.findByLabelText('Title')).toHaveValue('Vietnamese Beef Curry (Cari Bo)');
		const sheet = screen.getByRole('dialog', { name: 'From a web page' });
		expect(sheet).toHaveTextContent('Kamosu found no recipe on this page');
		await fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		// Back on the add sheet's address field, the address still there (#650).
		expect(await screen.findByLabelText(/address/)).toHaveValue(
			'https://blog.example/cari-bo.html',
		);
		expect(went).not.toHaveBeenCalled();
	});

	it('opens the phone’s own picker for a Kamosu zip file, and brings the file in', async () => {
		const upload = vi.fn(async () => 'u_staged');
		const kamosu = standIn({
			...fullShelf,
			import_bundle: { job_id: 'j_9' },
			get_job: {
				id: 'j_9',
				operation: 'import_bundle',
				status: 'completed',
				progress: { done: 1, total: 1 },
				error: null,
				errorCode: null,
				created_at: '2026-09-27T10:00:00.000Z',
				updated_at: '2026-09-27T10:00:02.000Z',
				result: {
					import_id: 'i_1',
					cookbook_id: 'c_home',
					source_kind: 'bundle',
					arrived: [
						{
							foreign_id: 'b_theirs',
							status: 'created',
							lineage_id: 'l_soba',
							branch_id: 'b_soba',
							title: 'Soba with walnut miso',
							subject: true,
						},
					],
					offered: [],
					unreadable: [],
					left_out: [],
					related_candidates: [],
				},
			},
		});
		render(ShelfTestHarness, { props: { client: kamosu.client, upload } });
		const picked = vi.spyOn(HTMLInputElement.prototype, 'click');

		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From a recipe file/ }));
		// No field of its own: the tap is the picker (ADR 0027).
		const field = screen.getByLabelText('Add a recipe from a Kamosu zip file');
		expect(picked.mock.contexts).toContain(field);
		picked.mockRestore();

		await fireEvent.change(field, {
			target: { files: [new File(['PK'], 'soba.zip', { type: 'application/zip' })] },
		});
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_soba'));
		expect(kamosu.calls.find((call) => call.operation === 'import_bundle')?.input).toEqual({
			upload_id: 'u_staged',
		});
	});

	/** Biscuit de Savoie as `read_recipe_pdf` answers it: headings, the split, and a note. */
	const BISCUIT: ReadPastedRecipeOutput = {
		title: 'Biscuit de Savoie',
		lines: [
			{ kind: 'section', text: 'Ingrédients :' },
			{ kind: 'line', text: 'Trois gros œufs' },
			{ kind: 'line', text: '150 g de sucre' },
			{ kind: 'section', text: 'Préparation' },
			{ kind: 'line', text: '1. Préparer les jaunes : on ajoute le sucre aux jaunes.' },
			{ kind: 'line', text: '2. Incorporer les poudres : la farine, puis la fécule.' },
		],
		boundary: 3,
		note: 'Ce gros gâteau est incroyablement léger.\n\nSuggestions de service : une salade de fruits.',
	};

	/** Pick a PDF from the + the way a phone does: the tap is the picker. */
	async function pickAPdf() {
		const picked = vi.spyOn(HTMLInputElement.prototype, 'click');
		await openTheSheet();
		await fireEvent.click(screen.getByRole('button', { name: /From a PDF/ }));
		const field = screen.getByLabelText('Add a recipe from a PDF');
		expect(picked.mock.contexts).toContain(field);
		picked.mockRestore();
		expect(field).toHaveAttribute('accept', '.pdf,application/pdf');
		await fireEvent.change(field, {
			target: { files: [new File(['%PDF-1.4'], 'biscuit.pdf', { type: 'application/pdf' })] },
		});
	}

	// #176: a PDF lands on the sheet a paste is checked on, with the reader's
	// answer, and is made from there the way a paste is.
	it('reads a picked PDF onto the paste sheet, where the split moves and the recipe is made', async () => {
		const upload = vi.fn(async () => 'u_pdf');
		const kamosu = standIn({ ...fullShelf, read_recipe_pdf: BISCUIT, create_recipe: made });
		render(ShelfTestHarness, { props: { client: kamosu.client, upload } });

		await pickAPdf();
		const sheet = await screen.findByRole('dialog', { name: 'From a PDF' });
		expect(kamosu.calls.find((call) => call.operation === 'read_recipe_pdf')?.input).toEqual({
			upload_id: 'u_pdf',
		});
		expect(screen.getByLabelText('Title')).toHaveValue('Biscuit de Savoie');
		expect(sheet).toHaveTextContent('2 ingredients and 2 steps.');
		// What it said about the recipe is shown, in neither list.
		expect(sheet).toHaveTextContent('Ce gros gâteau est incroyablement léger.');

		// The split moves, as it does for a paste.
		await fireEvent.click(screen.getByRole('button', { name: /^A line earlier/ }));
		expect(sheet).toHaveTextContent('1 ingredients and 3 steps.');
		await fireEvent.click(screen.getByRole('button', { name: /^A line later/ }));
		expect(sheet).toHaveTextContent('2 ingredients and 2 steps.');

		// And to a line chosen among them all, by the keyboard, there and back (#763).
		const user = userEvent.setup();
		for (const [line, counts] of [
			['Trois gros œufs', '0 ingredients and 4 steps.'],
			['Préparation', '2 ingredients and 2 steps.'],
		] as const) {
			screen.getByRole('button', { name: 'Choose the line' }).focus();
			await user.keyboard('{Enter}');
			screen.getByRole('button', { name: `Start the method at: ${line}` }).focus();
			await user.keyboard('{Enter}');
			expect(sheet).toHaveTextContent(counts);
			await new Promise((done) => setTimeout(done, 400));
		}

		await fireEvent.click(screen.getByRole('button', { name: 'Make this recipe' }));
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_new'));
		expect(kamosu.calls.find((call) => call.operation === 'create_recipe')?.input).toEqual({
			title: 'Biscuit de Savoie',
		});
		expect(kamosu.calls.some((call) => call.operation === 'save_recipe_version')).toBe(false);
		expect(takePaste('b_new')).toEqual({
			title: 'Biscuit de Savoie',
			note: BISCUIT.note,
			source: null,
			ingredients: [
				{ kind: 'section', text: 'Ingrédients :' },
				{ kind: 'ingredient', text: 'Trois gros œufs' },
				{ kind: 'ingredient', text: '150 g de sucre' },
			],
			steps: [
				{ kind: 'section', text: 'Préparation' },
				{ kind: 'step', text: '1. Préparer les jaunes : on ajoute le sucre aux jaunes.' },
				{ kind: 'step', text: '2. Incorporer les poudres : la farine, puis la fécule.' },
			],
		});
	});

	it('says in its own words why a scanned PDF could not be read, and makes nothing', async () => {
		const upload = vi.fn(async () => 'u_scan');
		const kamosu = standIn({
			...fullShelf,
			read_recipe_pdf: {
				refuse: 'bad_request',
				message: 'the Core says it in English',
				reason: 'pdf_has_no_text',
			},
		});
		render(ShelfTestHarness, { props: { client: kamosu.client, upload } });

		await pickAPdf();
		// The wording chosen on #176: why, and what to do instead.
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This PDF is a scan or a photo of a page, so it has no text to read. If it came from a website, use From a web page instead, or copy its text and use From text you copied.',
		);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(kamosu.calls.some((call) => call.operation === 'create_recipe')).toBe(false);
	});

	it('says any other refusal of a PDF in the words it was refused with', async () => {
		const upload = vi.fn(async () => 'u_bad');
		const kamosu = standIn({
			...fullShelf,
			read_recipe_pdf: { refuse: 'bad_request', message: 'that file is not a PDF' },
		});
		render(ShelfTestHarness, { props: { client: kamosu.client, upload } });

		await pickAPdf();
		expect(await screen.findByRole('alert')).toHaveTextContent('that file is not a PDF');
	});

	it('closes its sheet on Escape, and by its own Close (#650)', async () => {
		renderScreen(Recipes, fullShelf);

		await openTheSheet();
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

		await openTheSheet();
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }),
		);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	it('says offline that each source waits for the server', async () => {
		Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
		renderScreen(Recipes, fullShelf);

		await openTheSheet();
		// None of the three is queued: an offline import queue would be a
		// merge, and Kamosu never merges (#76, ADR 0013). The outbox keeps no
		// new recipe either, so each row stays and says what it waits for.
		expect(
			screen.getByRole('button', { name: 'Importing from a link waits for the server' }),
		).toBeDisabled();
		expect(
			screen.getByRole('button', { name: 'Bringing a recipe in waits for the server' }),
		).toBeDisabled();
		expect(
			screen.getByRole('button', { name: 'Writing a recipe waits for the server' }),
		).toBeDisabled();
	});

	describe("with Kamosu's AI agent (#278)", () => {
		const withAgent = {
			...fullShelf,
			runner_status: { has_runner: true, last_asked_at: '2026-10-15T12:00:00.000Z' },
			// No Demo, so no examples to replay (#406).
			list_replays: { replays: [] },
		};
		/** What `import_by_agent` answers for a new Job. */
		const sentAs = (source_kind: 'picture' | 'pdf' | 'pasted_text' | 'web') => ({
			job_id: 'j_agent',
			source_kind,
		});
		const aPhoto = () => new File(['jpeg bytes'], 'IMG_4182.jpg', { type: 'image/jpeg' });
		/**
		 * A PDF whose objects are in plain text: two pages, the second edited
		 * and saved again, so written twice, as an edited PDF is.
		 */
		const aScan = () =>
			new File(
				[
					'%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >> endobj\n' +
						'2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type/Page >> endobj\n' +
						'%%EOF\n3 0 obj << /Type /Page /Rotate 90 >> endobj\n%%EOF',
				],
				'tarts.pdf',
				{ type: 'application/pdf' },
			);

		beforeEach(() => {
			URL.createObjectURL = vi.fn(() => 'blob:the-photo');
			URL.revokeObjectURL = vi.fn();
		});

		/** The + drawn on an instance with a Runner, with an uploader. */
		function shelfWithAgent(answers: object = {}) {
			const upload = vi.fn(async () => 'u_handed');
			const kamosu = standIn({ ...withAgent, ...answers });
			render(ShelfTestHarness, { props: { client: kamosu.client, upload } });
			return { upload, kamosu };
		}

		async function pick(row: RegExp, label: string, file: File) {
			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: row }));
			await fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
		}

		it("groups what Kamosu's AI agent reads under the quick ways, asking each time it opens", async () => {
			const { kamosu } = shelfWithAgent();
			await screen.findByText('Chicken katsu curry');

			await openTheSheet();
			const sheet = screen.getByRole('dialog', { name: 'Add a recipe' });
			const rows = [...sheet.querySelectorAll('button.list-row')].map(
				(button) => button.querySelector('.font-medium')?.textContent,
			);
			expect(rows).toEqual([
				'From a web page',
				'From a recipe file',
				'Write it yourself',
				'From a photo of a page',
				'From a PDF',
				'From text you copied',
				'From a video',
			]);
			// The heading sits between the two groups, saying it takes minutes.
			const heading = screen.getByText('Kamosu’s AI reads it for you · a few minutes');
			expect(
				heading.compareDocumentPosition(screen.getByRole('button', { name: /Write it yourself/ })),
			).toBe(Node.DOCUMENT_POSITION_PRECEDING);
			expect(
				heading.compareDocumentPosition(
					screen.getByRole('button', { name: /From a photo of a page/ }),
				),
			).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
			expect(
				screen.getByRole('button', { name: /From a PDF.*Printed, saved or scanned/ }),
			).toBeInTheDocument();

			// Read from the server every time, never kept (#278).
			await fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
			await openTheSheet();
			expect(kamosu.calls.filter((call) => call.operation === 'runner_status')).toHaveLength(2);
		});

		it('shows a chosen photo once, and sends it to the agent and opens its Import', async () => {
			const { upload, kamosu } = shelfWithAgent({ import_by_agent: sentAs('picture') });
			const photo = aPhoto();

			await pick(/From a photo of a page/, "Send a photo of a page to Kamosu's AI agent", photo);
			expect(screen.getByLabelText("Send a photo of a page to Kamosu's AI agent")).toHaveAttribute(
				'accept',
				'image/*',
			);
			const sheet = await screen.findByRole('dialog', {
				name: "Send this photo to Kamosu's AI agent?",
			});
			expect(screen.getByRole('img', { name: 'The photo you chose' })).toHaveAttribute(
				'src',
				'blob:the-photo',
			);
			expect(sheet).toHaveTextContent('IMG_4182.jpg');
			expect(sheet).toHaveTextContent(
				"Kamosu's AI agent makes the recipe and puts it in your Cookbook. That usually takes a few minutes, and you can leave meanwhile.",
			);
			// Nothing is sent before Send.
			expect(upload).not.toHaveBeenCalled();

			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_agent'));
			expect(upload).toHaveBeenCalledWith(photo);
			expect(kamosu.calls.find((call) => call.operation === 'import_by_agent')?.input).toEqual({
				upload_id: 'u_handed',
			});
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		});

		it('sends several photos picked together as the pages of one recipe, in order (#452)', async () => {
			const { upload, kamosu } = shelfWithAgent({ import_by_agent: sentAs('picture') });
			const page = (name: string) => new File(['jpeg bytes'], name, { type: 'image/jpeg' });
			const [first, second, third, fourth] = ['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg'].map(page);

			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: /From a photo of a page/ }));
			const field = screen.getByLabelText("Send a photo of a page to Kamosu's AI agent");
			expect(field).toHaveAttribute('multiple');
			await fireEvent.change(field, { target: { files: [first, second, third] } });

			const sheet = await screen.findByRole('dialog', {
				name: "Send these 3 photos to Kamosu's AI agent?",
			});
			expect(
				within(sheet)
					.getAllByRole('img')
					.map((img) => img.getAttribute('alt')),
			).toEqual(['Page 1', 'Page 2', 'Page 3']);
			expect(sheet).toHaveTextContent('3 pages, in the order you picked them');
			expect(sheet).toHaveTextContent(
				"Kamosu's AI agent reads the pages as one recipe, in this order",
			);

			// The second taken out, and one more added at the end.
			await fireEvent.click(within(sheet).getByRole('button', { name: 'Take out page 2' }));
			await fireEvent.change(screen.getByLabelText('Add a page'), {
				target: { files: [fourth] },
			});
			expect(sheet).toHaveTextContent('3 pages, in the order you picked them');
			expect(upload).not.toHaveBeenCalled();

			await fireEvent.click(within(sheet).getByRole('button', { name: 'Send' }));
			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_agent'));
			expect(upload.mock.calls.map((call) => ((call as unknown[])[0] as File).name)).toEqual([
				'p1.jpg',
				'p3.jpg',
				'p4.jpg',
			]);
			expect(kamosu.calls.find((call) => call.operation === 'import_by_agent')?.input).toEqual({
				pictures: [{ upload_id: 'u_handed' }, { upload_id: 'u_handed' }, { upload_id: 'u_handed' }],
			});
		});

		it('says so when more photos are picked than one recipe may be (#452)', async () => {
			shelfWithAgent();
			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: /From a photo of a page/ }));
			const twelve = Array.from(
				{ length: 12 },
				(_, at) => new File(['x'], `p${at}.jpg`, { type: 'image/jpeg' }),
			);
			await fireEvent.change(screen.getByLabelText("Send a photo of a page to Kamosu's AI agent"), {
				target: { files: twelve },
			});
			const sheet = await screen.findByRole('dialog', {
				name: "Send these 10 photos to Kamosu's AI agent?",
			});
			expect(within(sheet).getByRole('alert')).toHaveTextContent(
				'One recipe is at most 10 photos, so only the first 10 are here.',
			);
		});

		it('offers a second page under one photo, which makes it a row of pages (#452)', async () => {
			shelfWithAgent();
			await pick(/From a photo of a page/, "Send a photo of a page to Kamosu's AI agent", aPhoto());
			const sheet = await screen.findByRole('dialog', {
				name: "Send this photo to Kamosu's AI agent?",
			});
			expect(within(sheet).getByRole('button', { name: 'Add another page' })).toBeInTheDocument();
			await fireEvent.change(screen.getByLabelText('Add a page'), {
				target: { files: [aPhoto()] },
			});
			expect(
				await screen.findByRole('dialog', { name: "Send these 2 photos to Kamosu's AI agent?" }),
			).toBeInTheDocument();
		});

		it('sends nothing when Back is pressed on the sheet', async () => {
			const { upload, kamosu } = shelfWithAgent();
			await pick(/From a photo of a page/, "Send a photo of a page to Kamosu's AI agent", aPhoto());
			await screen.findByRole('dialog');

			await fireEvent.click(screen.getByRole('button', { name: 'Back' }));
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
			expect(upload).not.toHaveBeenCalled();
			expect(kamosu.calls.some((call) => call.operation === 'import_by_agent')).toBe(false);
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:the-photo');
		});

		it('sends a PDF, a scan included, to the agent rather than reading it into a draft', async () => {
			const { kamosu } = shelfWithAgent({ import_by_agent: sentAs('pdf') });

			await pick(/From a PDF/, 'Add a recipe from a PDF', aScan());
			const sheet = await screen.findByRole('dialog', {
				name: "Send this PDF to Kamosu's AI agent?",
			});
			expect(sheet).toHaveTextContent('tarts.pdf');
			await vi.waitFor(() => expect(sheet).toHaveTextContent('2 pages'));

			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_agent'));
			expect(kamosu.calls.some((call) => call.operation === 'read_recipe_pdf')).toBe(false);
		});

		it('sends pasted text to the agent with no draft to sort', async () => {
			const { kamosu } = shelfWithAgent({ import_by_agent: sentAs('pasted_text') });

			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: /From text you copied/ }));
			expect(
				screen.getByText(
					"Copy the whole recipe from anywhere. Kamosu's AI agent makes the recipe from it, and it arrives in a few minutes.",
				),
			).toBeInTheDocument();
			const field = screen.getByLabelText('The recipe, pasted as text');
			await fireEvent.input(field, { target: { value: 'Lemon drizzle loaf\n225g butter…' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));

			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_agent'));
			expect(kamosu.calls.find((call) => call.operation === 'import_by_agent')?.input).toEqual({
				text: 'Lemon drizzle loaf\n225g butter…',
			});
			expect(kamosu.calls.some((call) => call.operation === 'read_pasted_recipe')).toBe(false);
			// No draft to check: the sheet a paste is checked on never rose.
			expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
		});

		it("sends a video's link straight to the agent, reading nothing first (#349)", async () => {
			const { kamosu } = shelfWithAgent({ import_by_agent: sentAs('web') });

			await openTheSheet();
			await fireEvent.click(
				screen.getByRole('button', {
					name: /From a video.*A cooking video on YouTube, Instagram or TikTok/,
				}),
			);
			expect(
				screen.getByText(
					"Paste the video's link. Kamosu's AI agent makes the recipe from it, and it arrives in a few minutes.",
				),
			).toBeInTheDocument();
			const field = screen.getByLabelText("The video's web address");
			await fireEvent.input(field, {
				target: { value: ' https://www.youtube.com/watch?v=tarte ' },
			});
			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));

			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_agent'));
			expect(kamosu.calls.find((call) => call.operation === 'import_by_agent')?.input).toEqual({
				link: 'https://www.youtube.com/watch?v=tarte',
			});
			expect(kamosu.calls.some((call) => call.operation === 'import_web_link')).toBe(false);
		});

		it('says under the video field why the agent was refused, and keeps the link there', async () => {
			shelfWithAgent({
				import_by_agent: {
					refuse: 'refused',
					message: 'this Kamosu has no Runner',
					reason: 'no_runner',
				},
			});
			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: /From a video/ }));
			const field = screen.getByLabelText("The video's web address");
			await fireEvent.input(field, { target: { value: 'https://www.youtube.com/watch?v=tarte' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));

			await vi.waitFor(() =>
				expect(screen.getByRole('alert')).toHaveTextContent('this Kamosu has no Runner'),
			);
			expect(screen.getAllByRole('alert')).toHaveLength(1);
			expect(field).toHaveValue('https://www.youtube.com/watch?v=tarte');
			expect(went).not.toHaveBeenCalledWith(expect.stringMatching(/^\/imports\//));
		});

		it('opens the recipe a photo was already read into, saying so, and makes nothing', async () => {
			shelfWithAgent({
				import_by_agent: { source_kind: 'picture', branch_id: 'b_read', title: 'Tarte au citron' },
			});
			await pick(/From a photo of a page/, "Send a photo of a page to Kamosu's AI agent", aPhoto());
			await screen.findByRole('dialog');
			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));

			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_read'));
			expect(theArrival()).toMatchObject({
				branchId: 'b_read',
				title: 'Tarte au citron',
				how: 'read_before',
			});
			expect(theArrival()?.jobId).toBeUndefined();
			forgetArrival();
		});

		it('says on the sheet why the agent was refused, and keeps the photo there', async () => {
			shelfWithAgent({
				import_by_agent: {
					refuse: 'refused',
					message: 'this Kamosu has no Runner',
					reason: 'no_runner',
				},
			});
			await pick(/From a photo of a page/, "Send a photo of a page to Kamosu's AI agent", aPhoto());
			const sheet = await screen.findByRole('dialog');
			await fireEvent.click(screen.getByRole('button', { name: 'Send' }));

			await vi.waitFor(() =>
				expect(within(sheet).getByRole('alert')).toHaveTextContent('this Kamosu has no Runner'),
			);
			expect(went).not.toHaveBeenCalledWith(expect.stringMatching(/^\/imports\//));
		});

		it('puts away what the last act said when a new source is chosen', async () => {
			shelfWithAgent();
			await screen.findByText('Chicken katsu curry');
			const dataTransfer = carrying({
				files: [new File(['x'], 'sheet.xlsx', { type: 'application/vnd.ms-excel' })],
			});
			await fireEvent.dragEnter(document.body, { dataTransfer });
			await fireEvent.drop(document.body, { dataTransfer });
			expect(await screen.findByRole('alert')).toHaveTextContent(/didn't go anywhere/);

			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: /From text you copied/ }));
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		});

		it("says offline that each of the agent's three waits for the server", async () => {
			shelfWithAgent();
			await openTheSheet();
			await fireEvent.click(
				within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }),
			);
			Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
			window.dispatchEvent(new Event('offline'));

			await openTheSheet();
			for (const words of [
				'Sending a photo waits for the server',
				'Sending a PDF waits for the server',
				'Sending pasted text waits for the server',
			]) {
				expect(screen.getByRole('button', { name: words })).toBeDisabled();
			}
		});

		describe('in a Demo (#406)', () => {
			const REPLAYS = {
				replays: [
					{ kind: 'picture', job_id: 'j_card', photograph_id: 'p_card', excerpt: null },
					{ kind: 'pdf', job_id: 'j_page', photograph_id: 'p_page', excerpt: null },
					{
						kind: 'pasted_text',
						job_id: 'j_blog',
						photograph_id: null,
						excerpt: 'Sunny Side Up Kitchen. THE Shakshuka That Got Me Through Last Winter',
					},
					{ kind: 'video', job_id: 'j_video', photograph_id: 'p_frame', excerpt: null },
				],
			};
			/** What a Demo answers a visitor's own file, text or link. */
			const refusedInDemo = {
				refuse: 'refused',
				message: 'This is a demo of Kamosu, where only cooking, planning and shopping are saved.',
				reason: 'demo',
			};
			const inADemo = (answers: object = {}) =>
				shelfWithAgent({ list_replays: REPLAYS, ...answers });

			it("opens the agent's group with a row that shows the four examples", async () => {
				inADemo();
				await openTheSheet();
				const sheet = screen.getByRole('dialog', { name: 'Add a recipe' });
				const rows = [...sheet.querySelectorAll('button.list-row')].map(
					(button) => button.querySelector('.font-medium')?.textContent,
				);
				expect(rows).toEqual([
					'From a web page',
					'From a recipe file',
					'Write it yourself',
					'Watch it read an example',
					'From a photo of a page',
					'From a PDF',
					'From text you copied',
					'From a video',
				]);
				expect(
					screen.getByRole('button', {
						name: /Watch it read an example.*Four ready examples, sped up/,
					}),
				).toBeInTheDocument();

				await fireEvent.click(screen.getByRole('button', { name: /Watch it read an example/ }));
				const panel = await screen.findByRole('dialog', {
					name: "Watch Kamosu's AI agent at work",
				});
				// The panel stands in the add sheet's place, one sheet at a time.
				expect(screen.queryByRole('dialog', { name: 'Add a recipe' })).not.toBeInTheDocument();
				expect(panel).toHaveTextContent('Pick one of four things a cook handed the agent.');
				expect(panel).toHaveTextContent('a real read takes a few minutes');
				const tiles = within(panel)
					.getAllByRole('button')
					.filter((button) => button.textContent !== 'Back');
				expect(tiles.map((tile) => tile.querySelector('.font-display')?.textContent)).toEqual([
					'A handwritten card',
					'A magazine page',
					'A blog post, pasted',
					'A YouTube video',
				]);
				// Each is drawn as what was handed over: a picture, or the top of the text.
				expect(tiles[0].querySelector('img')).toHaveAttribute(
					'src',
					'/api/photographs/p_card/card',
				);
				expect(tiles[2].querySelector('img')).toBeNull();
				expect(tiles[2]).toHaveTextContent('THE Shakshuka That Got Me Through Last Winter');
			});

			it('replays the example picked from the moment it is picked', async () => {
				inADemo();
				await openTheSheet();
				await fireEvent.click(screen.getByRole('button', { name: /Watch it read an example/ }));
				const panel = await screen.findByRole('dialog');
				const before = Date.now();
				await fireEvent.click(within(panel).getByRole('button', { name: /A YouTube video/ }));

				await vi.waitFor(() =>
					expect(went).toHaveBeenCalledWith(
						expect.stringMatching(/^\/imports\/j_video\?replay=\d+$/),
					),
				);
				const address = went.mock.calls.at(-1)![0] as string;
				const startedAt = Number(new URL(address, 'http://kamosu.test').searchParams.get('replay'));
				expect(startedAt).toBeGreaterThanOrEqual(before);
				expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
			});

			it("refuses a visitor's own photo under Send, and leads to the examples instead", async () => {
				const { kamosu } = inADemo({ import_by_agent: refusedInDemo });
				await pick(
					/From a photo of a page/,
					"Send a photo of a page to Kamosu's AI agent",
					aPhoto(),
				);
				const sheet = await screen.findByRole('dialog');
				await fireEvent.click(within(sheet).getByRole('button', { name: 'Send' }));

				const said = await within(sheet).findByRole('alert');
				expect(said).toHaveTextContent(
					"This is a demo, so Kamosu's AI agent reads only its four examples here, never a photo of your own. Install Kamosu to send yours.",
				);
				// Under Send, as R1 drew it, and only once.
				const send = within(sheet).getByRole('button', { name: 'Send' });
				expect(send.compareDocumentPosition(said)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
				expect(within(sheet).getAllByRole('alert')).toHaveLength(1);
				expect(went).not.toHaveBeenCalledWith(expect.stringMatching(/^\/imports\//));

				await fireEvent.click(
					within(sheet).getByRole('button', { name: 'Watch it read an example' }),
				);
				await screen.findByRole('dialog', { name: "Watch Kamosu's AI agent at work" });
				expect(
					screen.queryByRole('dialog', { name: "Send this photo to Kamosu's AI agent?" }),
				).not.toBeInTheDocument();
				expect(kamosu.calls.filter((call) => call.operation === 'import_by_agent')).toHaveLength(1);
			});

			it("refuses a visitor's own video link in its field, with the way to the examples", async () => {
				inADemo({ import_by_agent: refusedInDemo });
				await openTheSheet();
				await fireEvent.click(screen.getByRole('button', { name: /From a video/ }));
				const field = screen.getByLabelText("The video's web address");
				await fireEvent.input(field, {
					target: { value: 'https://www.youtube.com/watch?v=tarte' },
				});
				await fireEvent.click(screen.getByRole('button', { name: 'Send' }));

				await vi.waitFor(() =>
					expect(screen.getByRole('alert')).toHaveTextContent(
						"This is a demo, so Kamosu's AI agent reads only its four examples here, never a link of your own. Install Kamosu to send yours.",
					),
				);
				await fireEvent.click(screen.getByRole('button', { name: 'Watch it read an example' }));
				await screen.findByRole('dialog', { name: "Watch Kamosu's AI agent at work" });
			});

			it("says no way to the examples beside a refusal that is not a Demo's", async () => {
				inADemo({
					import_by_agent: {
						refuse: 'refused',
						message: 'this Kamosu has no Runner',
						reason: 'no_runner',
					},
				});
				await openTheSheet();
				await fireEvent.click(screen.getByRole('button', { name: /From a video/ }));
				await fireEvent.input(screen.getByLabelText("The video's web address"), {
					target: { value: 'https://www.youtube.com/watch?v=tarte' },
				});
				await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
				await vi.waitFor(() =>
					expect(screen.getByRole('alert')).toHaveTextContent('this Kamosu has no Runner'),
				);
				expect(
					screen.queryByRole('button', { name: 'Watch it read an example' }),
				).not.toBeInTheDocument();
			});

			it('puts the way to the examples away when a later try says something else', async () => {
				inADemo({ import_by_agent: refusedInDemo });
				await openTheSheet();
				await fireEvent.click(screen.getByRole('button', { name: /From text you copied/ }));
				const box = screen.getByLabelText('The recipe, pasted as text');
				await fireEvent.input(box, { target: { value: 'Shakshuka. 4 eggs, 1 tin tomatoes.' } });
				await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
				await vi.waitFor(() =>
					expect(screen.getByRole('alert')).toHaveTextContent('never text of your own'),
				);
				expect(
					screen.getByRole('button', { name: 'Watch it read an example' }),
				).toBeInTheDocument();

				await fireEvent.input(box, { target: { value: '   ' } });
				await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
				await vi.waitFor(() =>
					expect(screen.getByRole('alert')).toHaveTextContent('There is nothing in that paste.'),
				);
				expect(
					screen.queryByRole('button', { name: 'Watch it read an example' }),
				).not.toBeInTheDocument();
			});

			it('says offline that watching an example waits for the server', async () => {
				inADemo();
				await openTheSheet();
				await fireEvent.click(
					within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }),
				);
				Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
				window.dispatchEvent(new Event('offline'));

				await openTheSheet();
				expect(
					screen.getByRole('button', { name: 'Watching an example waits for the server' }),
				).toBeDisabled();
			});
		});

		describe('dropped on Recipes', () => {
			it('says a photo held over it goes to the agent, and shows it once before it does', async () => {
				const { kamosu } = shelfWithAgent({ import_by_agent: sentAs('picture') });
				await screen.findByText('Chicken katsu curry');
				const dataTransfer = carrying({ files: [aPhoto()] });

				await fireEvent.dragEnter(document.body, { dataTransfer });
				expect(
					await screen.findByText("Drop to send this photo to Kamosu's AI agent"),
				).toBeInTheDocument();
				expect(
					screen.getByText(
						'You see it once more before it goes. The recipe arrives in a few minutes.',
					),
				).toBeInTheDocument();
				await fireEvent.drop(document.body, { dataTransfer });

				await screen.findByRole('dialog', { name: "Send this photo to Kamosu's AI agent?" });
				expect(kamosu.calls.some((call) => call.operation === 'import_by_agent')).toBe(false);
			});

			it('takes several photos dropped together as the pages of one recipe (#452)', async () => {
				shelfWithAgent();
				await screen.findByText('Chicken katsu curry');
				const dataTransfer = carrying({ files: [aPhoto(), aPhoto(), aPhoto()] });

				await fireEvent.dragEnter(document.body, { dataTransfer });
				expect(
					await screen.findByText("Drop to send these 3 photos to Kamosu's AI agent"),
				).toBeInTheDocument();
				await fireEvent.drop(document.body, { dataTransfer });
				await screen.findByRole('dialog', { name: "Send these 3 photos to Kamosu's AI agent?" });
			});

			it('refuses a PDF dropped among photos, as anything that is no recipe', async () => {
				shelfWithAgent();
				await screen.findByText('Chicken katsu curry');
				const dataTransfer = carrying({ files: [aPhoto(), aScan()] });
				await fireEvent.dragEnter(document.body, { dataTransfer });
				await fireEvent.drop(document.body, { dataTransfer });
				expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
			});

			it('sends a dropped PDF to the agent rather than reading it', async () => {
				const { kamosu } = shelfWithAgent();
				await screen.findByText('Chicken katsu curry');
				const dataTransfer = carrying({ files: [aScan()] });

				await fireEvent.dragEnter(document.body, { dataTransfer });
				expect(
					await screen.findByText("Drop to send this PDF to Kamosu's AI agent"),
				).toBeInTheDocument();
				await fireEvent.drop(document.body, { dataTransfer });

				await screen.findByRole('dialog', { name: "Send this PDF to Kamosu's AI agent?" });
				expect(kamosu.calls.some((call) => call.operation === 'read_recipe_pdf')).toBe(false);
			});

			it('names a photo among what Recipes takes when something else is held over it', async () => {
				shelfWithAgent();
				await screen.findByText('Chicken katsu curry');
				const dataTransfer = carrying({
					files: [new File(['x'], 'sheet.xlsx', { type: 'application/vnd.ms-excel' })],
				});
				await fireEvent.dragEnter(document.body, { dataTransfer });
				expect(
					await screen.findByText(
						'Recipes takes a photo of a page, a PDF, a Kamosu zip file, or a link to a web page.',
					),
				).toBeInTheDocument();
			});
		});
	});

	describe('dropping a recipe onto Recipes (#204)', () => {
		const aPdf = () => new File(['%PDF-1.4'], 'biscuit.pdf', { type: 'application/pdf' });

		/** A Job that is done, as `get_job` answers it. */
		const finished = (operation: string, result: object) => ({
			id: 'j_1',
			operation,
			status: 'completed',
			progress: {},
			error: null,
			errorCode: null,
			created_at: '2026-10-07T10:00:00.000Z',
			updated_at: '2026-10-07T10:00:01.000Z',
			result,
		});

		/** The shelf drawn, an uploader, and what each drop goes through. */
		async function shelf(answers: object = {}) {
			const upload = vi.fn(async () => 'u_dropped');
			const kamosu = standIn({ ...fullShelf, ...answers });
			render(ShelfTestHarness, { props: { client: kamosu.client, upload } });
			await screen.findByText('Chicken katsu curry');
			// Asking whether there is a Runner starts nothing (#278).
			const asked = () =>
				kamosu.calls.map((call) => call.operation).filter((name) => name !== 'runner_status');
			return { upload, kamosu, started: asked().length, asked };
		}

		it('says a PDF held over it will be read, and reads it as the + does', async () => {
			const { upload, kamosu } = await shelf({ read_recipe_pdf: BISCUIT });
			const dataTransfer = carrying({ files: [aPdf()] });

			await fireEvent.dragEnter(document.body, { dataTransfer });
			expect(screen.getByText('Drop to read this PDF')).toBeInTheDocument();
			expect(screen.getByText(/You check it before the recipe is made/)).toBeInTheDocument();
			// Holding it there is what lets a browser send the drop at all.
			expect(await fireEvent.dragOver(document.body, { dataTransfer })).toBe(false);

			expect(await fireEvent.drop(document.body, { dataTransfer })).toBe(false);
			expect(screen.queryByText('Drop to read this PDF')).not.toBeInTheDocument();
			await screen.findByRole('dialog', { name: 'From a PDF' });
			expect(upload).toHaveBeenCalledWith(dataTransfer.files[0]);
			expect(kamosu.calls.find((call) => call.operation === 'read_recipe_pdf')?.input).toEqual({
				upload_id: 'u_dropped',
			});
		});

		it('brings in a dropped Kamosu zip file as the + does', async () => {
			const { upload, kamosu } = await shelf({
				import_bundle: { job_id: 'j_1' },
				get_job: finished('import_bundle', {
					import_id: 'i_1',
					cookbook_id: 'c_home',
					source_kind: 'bundle',
					arrived: [
						{
							foreign_id: 'b_theirs',
							status: 'created',
							lineage_id: 'l_soba',
							branch_id: 'b_soba',
							title: 'Soba with walnut miso',
							subject: true,
						},
					],
					offered: [],
					unreadable: [],
					left_out: [],
					related_candidates: [],
				}),
			});
			// What Windows calls a zip.
			const zip = new File(['PK'], 'soba.zip', { type: 'application/x-zip-compressed' });
			const dataTransfer = carrying({ files: [zip] });

			await fireEvent.dragEnter(document.body, { dataTransfer });
			expect(screen.getByText('Drop to bring in this recipe')).toBeInTheDocument();
			await fireEvent.drop(document.body, { dataTransfer });

			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_soba'));
			expect(upload).toHaveBeenCalledWith(zip);
			expect(kamosu.calls.find((call) => call.operation === 'import_bundle')?.input).toEqual({
				upload_id: 'u_dropped',
			});
		});

		it('imports a link dragged from another tab as the + does, and says it is reading', async () => {
			const { upload, kamosu } = await shelf({
				import_web_link: { job_id: 'j_1' },
				get_job: finished('import_web_link', {
					import_id: 'i_1',
					cookbook_id: 'c_1',
					source_kind: 'web',
					arrived: [
						{
							branch_id: 'b_landed',
							lineage_id: 'l_landed',
							foreign_id: 'https://example.test/chicken-curry',
							status: 'created',
							title: 'Chicken curry',
						},
					],
					offered: [],
					unreadable: [],
				}),
			});
			const dataTransfer = carrying({ link: 'https://example.test/chicken-curry' });

			await fireEvent.dragEnter(document.body, { dataTransfer });
			expect(screen.getByText('Drop to import this page')).toBeInTheDocument();
			await fireEvent.drop(document.body, { dataTransfer });
			// The address field is not open, so the line under the search box says it.
			expect(screen.getByText('Reading the page…')).toBeInTheDocument();

			await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/recipes/b_landed'));
			expect(upload).not.toHaveBeenCalled();
			expect(kamosu.calls.find((call) => call.operation === 'import_web_link')?.input).toEqual({
				url: 'https://example.test/chicken-curry',
			});
		});

		it.each([
			[
				'a photograph',
				[new File(['x'], 'tarte.jpg', { type: 'image/jpeg' })],
				"A photograph doesn't go here",
			],
			[
				'a spreadsheet',
				[new File(['x'], 'courses.csv', { type: 'text/csv' })],
				"This doesn't go here",
			],
			['two PDFs at once', [aPdf(), aPdf()], "This doesn't go here"],
		])(
			'refuses %s in words, before and after it is let go, and starts nothing',
			async (_, files, headline) => {
				const { upload, started, asked } = await shelf();
				const dataTransfer = carrying({ files });

				await fireEvent.dragEnter(document.body, { dataTransfer });
				expect(screen.getByText(headline)).toBeInTheDocument();
				expect(
					screen.getByText('Recipes takes a PDF, a Kamosu zip file, or a link to a web page.'),
				).toBeInTheDocument();

				// Still turned away from the browser, which would open the file.
				expect(await fireEvent.drop(document.body, { dataTransfer })).toBe(false);
				expect(screen.getByRole('alert')).toHaveTextContent(
					"That didn't go anywhere. Recipes takes a PDF, a Kamosu zip file, or a link to a web page.",
				);
				expect(screen.queryByText(headline)).not.toBeInTheDocument();
				expect(upload).not.toHaveBeenCalled();
				expect(asked()).toHaveLength(started);
			},
		);

		it('refuses a link that is no web address', async () => {
			const { started, asked } = await shelf();
			await fireEvent.dragEnter(document.body, {
				dataTransfer: carrying({ link: 'file:///etc/hosts' }),
			});
			await fireEvent.drop(document.body, {
				dataTransfer: carrying({ link: 'file:///etc/hosts' }),
			});
			expect(screen.getByRole('alert')).toHaveTextContent("That didn't go anywhere.");
			expect(asked()).toHaveLength(started);
		});

		it('asks only for a recipe where the browser cannot name the file yet, and judges it by name once dropped', async () => {
			const { kamosu } = await shelf({ read_recipe_pdf: BISCUIT });
			const unnamed = new File(['%PDF-1.4'], 'biscuit.PDF', { type: '' });
			const dataTransfer = carrying({ files: [unnamed] });

			await fireEvent.dragEnter(document.body, { dataTransfer });
			expect(screen.getByText('Drop a recipe here')).toBeInTheDocument();
			await fireEvent.drop(document.body, { dataTransfer });
			await screen.findByRole('dialog', { name: 'From a PDF' });
			expect(kamosu.calls.some((call) => call.operation === 'read_recipe_pdf')).toBe(true);
		});

		it('takes the words away when the drag leaves, and not while it moves from one thing to the next', async () => {
			await shelf();
			const dataTransfer = carrying({ files: [aPdf()] });
			const card = screen.getByText('Miso Soup');

			await fireEvent.dragEnter(document.body, { dataTransfer });
			// A browser says the next thing was entered before the last was left.
			await fireEvent.dragEnter(card, { dataTransfer });
			await fireEvent.dragLeave(document.body, { dataTransfer });
			expect(screen.getByText('Drop to read this PDF')).toBeInTheDocument();

			await fireEvent.dragLeave(card, { dataTransfer });
			expect(screen.queryByText('Drop to read this PDF')).not.toBeInTheDocument();
		});

		it.each([
			['a PDF', { files: [aPdf()] }, 'Reading a PDF waits for the server'],
			[
				'a Kamosu zip file',
				{ files: [new File(['PK'], 'soba.zip', { type: 'application/zip' })] },
				'Bringing a recipe in waits for the server',
			],
			[
				'a link',
				{ link: 'https://example.test/curry' },
				'Importing from a link waits for the server',
			],
		])('says offline of %s what the + says offline, and sends nothing', async (_, what, waits) => {
			Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
			const { upload, started, asked } = await shelf();
			const dataTransfer = carrying(what);

			await fireEvent.dragEnter(document.body, { dataTransfer });
			expect(screen.getByText(waits)).toBeInTheDocument();
			expect(screen.queryByText(/^Drop to/)).not.toBeInTheDocument();

			await fireEvent.drop(document.body, { dataTransfer });
			// Once, and as the line under the search box: the cover is gone.
			expect(screen.getByText(waits)).toHaveAttribute('role', 'status');
			expect(upload).not.toHaveBeenCalled();
			expect(asked()).toHaveLength(started);
		});

		it('takes no drop while the add sheet is open, and leaves the text being pasted (#650)', async () => {
			const { upload } = await shelf();
			await openTheSheet();
			await fireEvent.click(screen.getByRole('button', { name: /From text you copied/ }));
			const dataTransfer = carrying({ files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] });

			await fireEvent.dragEnter(document.body, { dataTransfer });
			await fireEvent.drop(document.body, { dataTransfer });
			expect(upload).not.toHaveBeenCalled();
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
			expect(screen.getByLabelText('The recipe, pasted as text')).toBeInTheDocument();
		});

		it('takes the words away by itself when a drag stops saying it is there', async () => {
			await shelf();
			vi.useFakeTimers();
			try {
				await fireEvent.dragEnter(document.body, { dataTransfer: carrying({ files: [aPdf()] }) });
				expect(screen.getByText('Drop to read this PDF')).toBeInTheDocument();
				// No leave ever comes from an element redrawn away under the pointer.
				await vi.advanceTimersByTimeAsync(1500);
				expect(screen.queryByText('Drop to read this PDF')).not.toBeInTheDocument();
			} finally {
				vi.useRealTimers();
			}
		});

		it('takes no drop while the sheet a PDF is checked on is open', async () => {
			const { upload } = await shelf({ read_recipe_pdf: BISCUIT });
			await fireEvent.drop(document.body, { dataTransfer: carrying({ files: [aPdf()] }) });
			expect(upload).not.toHaveBeenCalled();

			await fireEvent.dragEnter(document.body, { dataTransfer: carrying({ files: [aPdf()] }) });
			await fireEvent.drop(document.body, { dataTransfer: carrying({ files: [aPdf()] }) });
			await screen.findByRole('dialog', { name: 'From a PDF' });
			expect(upload).toHaveBeenCalledTimes(1);

			await fireEvent.dragEnter(document.body, { dataTransfer: carrying({ files: [aPdf()] }) });
			expect(screen.queryByText('Drop to read this PDF')).not.toBeInTheDocument();
			await fireEvent.drop(document.body, { dataTransfer: carrying({ files: [aPdf()] }) });
			expect(upload).toHaveBeenCalledTimes(1);
		});

		it('leaves a recipe card dragged across the shelf alone', async () => {
			const { started, asked } = await shelf();
			const card = screen.getByText('Miso Soup');
			const dataTransfer = carrying({ link: 'https://kamosu.example/recipes/b_2' });

			await fireEvent.dragStart(card, { dataTransfer });
			await fireEvent.dragEnter(document.body, { dataTransfer });
			expect(screen.queryByText('Drop to import this page')).not.toBeInTheDocument();
			await fireEvent.drop(document.body, { dataTransfer });
			await fireEvent.dragEnd(card, { dataTransfer });
			expect(asked()).toHaveLength(started);
		});
	});
});

describe('going back to the shelf (#191)', () => {
	afterEach(() => {
		// `scrollTo` is spied on below, and test files share one window.
		vi.restoreAllMocks();
	});

	/**
	 * A shelf that answers what it was asked: the search box's words find the
	 * one recipe with them in its title, and the filters are read off the ask,
	 * so a test can see which of them came back.
	 */
	const answering = (kitchens = [kitchen, marcsKitchen]) =>
		standIn({
			list_tags: { tags: [shelfTag('t_spicy', 'spicy', 1)] },
			list_kitchens: { kitchens },
			meaning_search_status: meaningOff(),
			search_recipes: (input) => {
				const everything = [
					entry({ lineage_id: 'l_1', title: 'Chicken Katsu' }),
					entry({ lineage_id: 'l_2', branch_id: 'b_2', title: 'Miso Soup' }),
				];
				const query = input.query ?? null;
				return {
					query,
					closest: false,
					recipes: query
						? everything.filter((one) => one.title.toLowerCase().includes(query))
						: everything,
				};
			},
		});

	type Route = ReturnType<typeof render<typeof RouteTestHarness>>;

	/** Opening a recipe: SvelteKit keeps the shelf, then the screen is taken down. */
	const leave = (route: Route) => {
		const left = route.component.snapshot().capture();
		cleanup();
		return left;
	};

	/** Going back: a new screen, handed what was kept, as SvelteKit does on back. */
	const goBack = (kamosu: StandIn, left: unknown) => {
		const route = render(RouteTestHarness, { props: { client: kamosu.client } });
		route.component.snapshot().restore(left);
		return route;
	};

	const katsuAtMarcsSpicy = { query: 'katsu', kitchen_id: 'k_marc', tag_id: 't_spicy' };

	it('comes back with the words, the filters, the results and the place in the list', async () => {
		const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		const kamosu = answering();
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });

		await fireEvent.input(await screen.findByRole('searchbox'), { target: { value: 'katsu' } });
		await pick('Kitchens', 'Chez Marc');
		await pick('Tags', /spicy/);
		const cooking = await openGroup('Cooked or not');
		await fireEvent.click(cooking.getByRole('button', { name: 'Would cook again' }));
		await fireEvent.click(cooking.getByRole('button', { name: 'Would change something' }));
		await fireEvent.click(cooking.getByRole('button', { name: 'Done' }));
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({
				...katsuAtMarcsSpicy,
				cooking: ['again', 'tweak'],
			}),
		);
		await screen.findByText('1 found');
		vi.stubGlobal('scrollY', 640);

		const left = leave(first);
		vi.unstubAllGlobals();
		goBack(kamosu, left);

		await vi.waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue('katsu'));
		expect(
			await screen.findByRole('button', { name: 'Stop showing only Chez Marc' }),
		).toBeInTheDocument();
		await vi.waitFor(async () =>
			expect(screen.getByRole('button', { name: 'Stop showing only spicy' })).toBeInTheDocument(),
		);
		expect(
			screen
				.getAllByRole('button', { name: /^Stop showing only/ })
				.map((chip) => chip.textContent?.trim()),
		).toEqual(expect.arrayContaining(['Would cook again', 'Would change something']));
		expect(await screen.findByText('Chicken Katsu')).toBeInTheDocument();
		expect(screen.queryByText('Miso Soup')).not.toBeInTheDocument();
		expect(searches(kamosu).at(-1)).toMatchObject({
			...katsuAtMarcsSpicy,
			cooking: ['again', 'tweak'],
		});
		// Where the list was, once the list is there to scroll.
		await vi.waitFor(() => expect(scrolled).toHaveBeenCalledWith(0, 640));
		expect(scrolled).toHaveBeenCalledTimes(1);
	});

	it('comes back to a Tag held with no words typed', async () => {
		vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		const kamosu = answering();
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });

		await pick('Tags', /spicy/);
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ tag_id: 't_spicy' }));

		goBack(kamosu, leave(first));

		await vi.waitFor(async () =>
			expect(screen.getByRole('button', { name: 'Stop showing only spicy' })).toBeInTheDocument(),
		);
		expect(screen.getByRole('searchbox')).toHaveValue('');
		expect(await groupButton('Kitchens')).toHaveTextContent(/^Kitchens$/);
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({
				query: null,
				kitchen_id: null,
				mine: false,
				tag_id: 't_spicy',
			}),
		);
	});

	it('lets go of a Kitchen filter it can no longer offer a chip for', async () => {
		vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		const kamosu = answering();
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });

		await pick('Kitchens', 'Chez Marc');
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ kitchen_id: 'k_marc' }));
		const left = leave(first);

		// Left Marc's Kitchen since: one Kitchen is no row of Kitchen chips,
		// so a filter held on his would have nothing to turn it off.
		const fewer = answering([kitchen]);
		goBack(fewer, left);

		await vi.waitFor(() =>
			expect(searches(fewer).at(-1)).toMatchObject({ kitchen_id: null, mine: false }),
		);
		expect(screen.queryByRole('button', { name: /^Kitchens/ })).not.toBeInTheDocument();
	});

	it('forgets the place in the list when the search it came back to fails', async () => {
		const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		const kamosu = answering();
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });
		await fireEvent.input(await screen.findByRole('searchbox'), { target: { value: 'katsu' } });
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ query: 'katsu' }));
		vi.stubGlobal('scrollY', 640);
		const left = leave(first);
		vi.unstubAllGlobals();

		// Back with the server gone quiet, then a new search once it answers.
		let down = true;
		const flaky = standIn({
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: () =>
				down
					? { refuse: 'busy' as const, message: 'the server is away' }
					: { query: 'miso', closest: false, recipes: [entry()] },
		});
		goBack(flaky, left);
		await screen.findByText(/shelf could not be read/);

		down = false;
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'miso' } });
		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		// The reader is somewhere else now; jumping them to 640 would be a lurch.
		expect(scrolled).not.toHaveBeenCalled();
	});

	it('starts a whole shelf from something kept that is not a shelf', async () => {
		const kamosu = answering();
		// Written by an older Kamosu into this tab's storage, say.
		goBack(kamosu, { query: 'katsu', kitchen: 'k_marc' });

		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		expect(screen.getByRole('searchbox')).toHaveValue('');
		expect(searches(kamosu).at(-1)).toMatchObject({ query: null, kitchen_id: null, tag_id: null });
	});

	it('starts a fresh shelf when Recipes is arrived at rather than gone back to', async () => {
		const kamosu = answering();
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });

		await fireEvent.input(await screen.findByRole('searchbox'), { target: { value: 'katsu' } });
		await pick('Kitchens', 'Chez Marc');
		await pick('Cooked or not', 'Never cooked');
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ query: 'katsu', cooking: ['never_cooked'] }),
		);

		// The tab bar is a new visit: SvelteKit restores nothing into it.
		leave(first);
		render(RouteTestHarness, { props: { client: kamosu.client } });

		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		expect(screen.getByRole('searchbox')).toHaveValue('');
		expect(await groupButton('Kitchens')).toHaveTextContent(/^Kitchens$/);
		expect(await groupButton('Cooked or not')).toHaveTextContent(/^Cooked or not$/);
		expect(searches(kamosu).at(-1)).toMatchObject({
			query: null,
			kitchen_id: null,
			mine: false,
			tag_id: null,
		});
		expect(searches(kamosu).at(-1)).not.toHaveProperty('cooking');
	});
});

describe('filtering the shelf to one Cookbook (#231)', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	const marcs = cookbookLabel('c_marc', ['Marc']);
	/** One Kitchen whose two members each write a Cookbook: the case that was asked for. */
	const shared = kitchenAnswer('k_home', { name: 'Maison', cookbooks: [cookbookLabel(), marcs] });
	/** Two more Kitchens: one sees Marc's again, the other a Cookbook two people named. */
	const club = kitchenAnswer('k_club', { name: 'Club', cookbooks: [cookbookLabel(), marcs] });
	const family = kitchenAnswer('k_family', {
		name: 'Famille',
		cookbooks: [cookbookLabel(), cookbookLabel('c_mamie', ['Odile', 'Inès'], 'Les carnets')],
	});

	const shelf = (kitchens: (typeof shared)[], tags = [shelfTag('t_spicy', 'spicy', 14)]) =>
		standIn({
			list_tags: { tags },
			list_kitchens: { kitchens },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
	const show = (kamosu: StandIn) =>
		render(ShelfTestHarness, { props: { client: kamosu.client, tag: null } });
	/** The choices in one group's list, by what each says, closing it again (#445). */
	const line = async (group: string) => {
		const list = await openGroup(group);
		const named = list
			.getAllByRole('button', { pressed: undefined })
			.filter((one) => one.hasAttribute('aria-pressed'))
			.map((one) => one.textContent?.trim());
		await fireEvent.click(list.getByRole('button', { name: 'Done' }));
		return named;
	};
	/** Whether a choice is held in a group's list, closing it again. */
	const held = async (group: string, choice: string | RegExp) => {
		const list = await openGroup(group);
		const pressed = list.getByRole('button', { name: choice }).getAttribute('aria-pressed');
		await fireEvent.click(list.getByRole('button', { name: 'Done' }));
		return pressed === 'true';
	};

	it('names each Cookbook under its own heading where one Kitchen sees two', async () => {
		const kamosu = shelf([shared]);
		show(kamosu);

		expect(await line('Cookbooks')).toEqual(['Mine', 'Marc’s']);
		expect(screen.queryByRole('button', { name: /^Kitchens/ })).not.toBeInTheDocument();

		await pick('Cookbooks', 'Marc’s');
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_marc', kitchen_id: null }),
		);
		expect(
			await screen.findByRole('button', { name: 'Stop showing only Marc’s' }),
		).toBeInTheDocument();
		expect(await held('Cookbooks', 'Marc’s')).toBe(true);

		// Each list works as the Tags list does: a second tap lets go.
		await pick('Cookbooks', 'Marc’s');
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: null }));
		expect(await groupButton('Cookbooks')).toHaveTextContent(/^Cookbooks$/);

		await pick('Cookbooks', 'Mine');
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_1' }));

		// And Clear lets go of whatever the list holds.
		const list = await openGroup('Cookbooks');
		await fireEvent.click(list.getByRole('button', { name: 'Show all recipes' }));
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: null }));
	});

	it('names every Cookbook once and every Kitchen, and holds one of them at a time', async () => {
		const kamosu = shelf([shared, club, family]);
		show(kamosu);

		// Marc's is seen in two Kitchens and is one choice. A Cookbook that was
		// given a name says it.
		expect(await line('Cookbooks')).toEqual(['Mine', 'Marc’s', 'Les carnets']);
		expect(await line('Kitchens')).toEqual(['Maison', 'Club', 'Famille']);

		await pick('Kitchens', 'Club');
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ kitchen_id: 'k_club' }));
		await pick('Cookbooks', 'Les carnets');
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_mamie', kitchen_id: null }),
		);
		expect(await groupButton('Kitchens')).toHaveTextContent(/^Kitchens$/);
	});

	it('shows no Cookbook line to a reader who sees only their own', async () => {
		const kamosu = shelf([kitchen]);
		show(kamosu);

		expect(await groupButton('Tags')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /^Cookbooks/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /^Kitchens/ })).not.toBeInTheDocument();
		// Nothing to choose between, so nothing was asked about one Cookbook.
		expect(
			kamosu.calls.filter((call) => call.operation === 'list_tags').map((call) => call.input),
		).toEqual([{ everywhere: true }, { kitchen_id: 'k_home' }]);
	});

	it('ticks the history on top of a Cookbook rather than in place of it', async () => {
		const kamosu = shelf([shared]);
		show(kamosu);

		await pick('Cookbooks', 'Marc’s');
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' }));
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_marc', mine: true }),
		);
		expect(
			await screen.findByRole('button', { name: 'Stop showing only Marc’s' }),
		).toBeInTheDocument();
	});

	it('keeps the tick in reach when it narrows the shelf to nothing', async () => {
		const kamosu = standIn({
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [shared] },
			meaning_search_status: meaningOff(),
			search_recipes: ({ mine }) => ({
				query: null,
				closest: false,
				recipes: mine ? [] : [entry()],
			}),
		});
		show(kamosu);

		await fireEvent.click(
			await screen.findByRole('checkbox', { name: 'Only ones I wrote or cooked' }),
		);
		// Not "the shelf is empty": the library is still there behind the tick.
		expect(await screen.findByText(/Nothing here matches/)).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' }));
		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
	});

	it('offers only the chosen Cookbook’s Tags, and lets go of one it no longer offers', async () => {
		const spicy = shelfTag('t_spicy', 'spicy', 14);
		const fromMarc = shelfTag('t_marc', 'from Marc', 3, 'c_marc');
		const kamosu = standIn({
			list_tags: () => {
				const asked = kamosu.calls.filter((call) => call.operation === 'list_tags').at(-1)
					?.input as { cookbook_id?: string } | undefined;
				if (asked?.cookbook_id === 'c_marc') return { tags: [fromMarc] };
				if (asked?.cookbook_id) return { tags: [spicy] };
				return { tags: [spicy, fromMarc] };
			},
			list_kitchens: { kitchens: [shared] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
		show(kamosu);

		await pick('Tags', /spicy/);
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ tag_id: 't_spicy' }));
		await pick('Cookbooks', 'Marc’s');

		await vi.waitFor(async () => expect(await groupButton('Tags')).toHaveTextContent(/^Tags$/));
		// Each with how many recipes carry it (#650).
		expect(await line('Tags')).toEqual(['from Marc  3']);
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_marc', tag_id: null }),
		);
	});

	it('keeps a word held across a Cookbook chip, under that Cookbook’s own Tag for it', async () => {
		const mine = shelfTag('t_dessert', 'Dessert', 4);
		const his = shelfTag('t_dessert_marc', 'dessert', 2, 'c_marc');
		const kamosu = standIn({
			list_tags: () => {
				const asked = kamosu.calls.filter((call) => call.operation === 'list_tags').at(-1)
					?.input as { cookbook_id?: string } | undefined;
				// One entry per word everywhere, the reader's own first.
				return { tags: [asked?.cookbook_id === 'c_marc' ? his : mine] };
			},
			list_kitchens: { kitchens: [shared] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
		show(kamosu);

		await pick('Tags', /^Dessert/);
		await pick('Cookbooks', 'Marc’s');
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({
				cookbook_id: 'c_marc',
				tag_id: 't_dessert_marc',
			}),
		);
		expect(await held('Tags', /^dessert/)).toBe(true);

		// And back again when the Cookbook is let go.
		await pick('Cookbooks', 'Marc’s');
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: null, tag_id: 't_dessert' }),
		);
	});

	it('joins two writers the short way on a chip', async () => {
		const together = kitchenAnswer('k_home', {
			cookbooks: [cookbookLabel(), cookbookLabel('c_two', ['Sam', 'Inès'])],
		});
		show(shelf([together]));
		expect(await line('Cookbooks')).toEqual(['Mine', 'Sam & Inès’s']);
	});

	/** Leaving for a recipe and going back, as the #191 tests above do it. */
	const leaveAndGoBack = (
		first: ReturnType<typeof render<typeof RouteTestHarness>>,
		to: StandIn,
	) => {
		const left = first.component.snapshot().capture();
		cleanup();
		const route = render(RouteTestHarness, { props: { client: to.client } });
		route.component.snapshot().restore(left);
	};

	it('comes back to the Cookbook and the tick on going back, and to neither by the tab bar', async () => {
		vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		const kamosu = shelf([shared]);
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });
		await pick('Cookbooks', 'Marc’s');
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' }));
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_marc', mine: true }),
		);

		leaveAndGoBack(first, kamosu);
		await vi.waitFor(async () =>
			expect(screen.getByRole('button', { name: 'Stop showing only Marc’s' })).toBeInTheDocument(),
		);
		expect(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' })).toBeChecked();
		expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_marc', mine: true });

		// The tab bar is a new visit: SvelteKit restores nothing into it.
		cleanup();
		render(RouteTestHarness, { props: { client: kamosu.client } });
		expect(await groupButton('Cookbooks')).toHaveTextContent(/^Cookbooks$/);
		expect(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' })).not.toBeChecked();
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: null, mine: false }),
		);
	});

	it('lets go of a Cookbook it can no longer offer a chip for', async () => {
		vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		const kamosu = shelf([shared]);
		const first = render(RouteTestHarness, { props: { client: kamosu.client } });
		await pick('Cookbooks', 'Marc’s');
		await vi.waitFor(() =>
			expect(searches(kamosu).at(-1)).toMatchObject({ cookbook_id: 'c_marc' }),
		);

		// Marc has left the Kitchen since, so his Cookbook is out of sight.
		const alone = shelf([kitchen]);
		leaveAndGoBack(first, alone);
		await vi.waitFor(() => expect(searches(alone).at(-1)).toMatchObject({ cookbook_id: null }));
		expect(screen.queryByRole('button', { name: /^Cookbooks/ })).not.toBeInTheDocument();
	});
});

describe('finding your way on Recipes (#650)', () => {
	/** A shelf of fifteen, A to Z with gaps, as the Operation sends it in the shelf's order. */
	const TITLES = [
		'10 minute tofu',
		'Apple pie',
		'Avocado rice',
		'Banana bread',
		'Crêpes',
		'Dal',
		'Éclair',
		'Eggs Benedict',
		'Fish pie',
		'Miso soup',
		'Pad thai',
		'Ramen',
		'Shakshuka',
		'Soba',
		'Tarte Tatin',
	];
	const longShelf = (over: Record<string, unknown> = {}) => ({
		list_tags: { tags: [shelfTag('t_dessert', 'Dessert', 3)] },
		list_kitchens: { kitchens: [kitchen] },
		meaning_search_status: meaningOff(),
		search_recipes: ({ query }: { query?: string | null }) => ({
			query: query ?? null,
			closest: false,
			recipes: (query
				? TITLES.filter((title) => title.toLowerCase().includes(query.toLowerCase()))
				: TITLES
			).map((title, at) =>
				entry({
					lineage_id: `l_${at}`,
					branch_id: `b_${at}`,
					title,
					matched: query ? { where: 'title', line: title, step_number: null, by: 'words' } : null,
				}),
			),
		}),
		...over,
	});

	it('says once that a recipe was taken back out, where Undo on its page lands', async () => {
		noteTakenOut();
		renderScreen(Recipes, longShelf());
		expect(await screen.findByText('Taken out of your recipes.')).toBeInTheDocument();
		cleanup();
		renderScreen(Recipes, longShelf());
		await screen.findByText('15 recipes, A to Z');
		expect(screen.queryByText('Taken out of your recipes.')).not.toBeInTheDocument();
	});

	it('has no subtitle, and says the order its count is in', async () => {
		renderScreen(Recipes, longShelf());
		expect(await screen.findByText('15 recipes, A to Z')).toBeInTheDocument();
		expect(screen.queryByText(/One shelf/)).not.toBeInTheDocument();
	});

	it('runs the letters down the edge, each a letter some recipe starts with or greyed', async () => {
		renderScreen(Recipes, longShelf());
		const letters = await screen.findByRole('navigation', { name: 'Jump to a letter' });
		const named = within(letters)
			.getAllByRole('button')
			.map((letter) => letter.textContent?.trim());
		expect(named).toEqual(['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']);
		expect(within(letters).getByRole('button', { name: 'S' }).firstElementChild).toHaveClass(
			'text-accent',
		);
		expect(within(letters).getByRole('button', { name: 'Z' }).firstElementChild).toHaveClass(
			'text-rule',
		);
	});

	it('takes the list to the first recipe under a letter, or the next one held', async () => {
		const scrolled: string[] = [];
		// jsdom lays nothing out and has no scrolling of its own: what was
		// asked to scroll into view is what is recorded, and put back after.
		const before = Element.prototype.scrollIntoView;
		Element.prototype.scrollIntoView = function (this: Element) {
			scrolled.push(this.textContent ?? '');
		};
		onTestFinished(() => {
			Element.prototype.scrollIntoView = before;
		});
		renderScreen(Recipes, longShelf());
		const letters = await screen.findByRole('navigation', { name: 'Jump to a letter' });

		await fireEvent.click(within(letters).getByRole('button', { name: 'S' }));
		expect(scrolled.at(-1)).toContain('Shakshuka');
		// Accents folded: Éclair is filed under E, before Eggs.
		await fireEvent.click(within(letters).getByRole('button', { name: 'E' }));
		expect(scrolled.at(-1)).toContain('Éclair');
		// No recipe starts with N: the list goes to the next letter held.
		await fireEvent.click(within(letters).getByRole('button', { name: 'N' }));
		expect(scrolled.at(-1)).toContain('Pad thai');
	});

	it('has no letters on a search, whose results are in the order they matched', async () => {
		renderScreen(Recipes, longShelf());
		await screen.findByRole('navigation', { name: 'Jump to a letter' });
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'pie' } });
		expect(await screen.findByText('2 found')).toBeInTheDocument();
		expect(screen.queryByRole('navigation', { name: 'Jump to a letter' })).not.toBeInTheDocument();
	});

	it('has no letters on a shelf short enough to flick through', async () => {
		renderScreen(Recipes, {
			list_tags: { tags: [] },
			list_kitchens: { kitchens: [kitchen] },
			meaning_search_status: meaningOff(),
			search_recipes: { query: null, closest: false, recipes: [entry()] },
		});
		await screen.findByText('Miso Soup');
		expect(screen.queryByRole('navigation', { name: 'Jump to a letter' })).not.toBeInTheDocument();
	});

	it('says what its search box searches, and clears it in one tap', async () => {
		renderScreen(Recipes, longShelf());
		const box = await screen.findByRole('searchbox');
		expect(box).toHaveAttribute('placeholder', 'Name, ingredient, step…');
		// Above the list, where a cook deep in it still reaches it.
		expect(box.closest('.sticky')).not.toBeNull();
		expect(screen.queryByRole('button', { name: 'Clear the search' })).not.toBeInTheDocument();

		await fireEvent.input(box, { target: { value: 'pie' } });
		await fireEvent.click(await screen.findByRole('button', { name: 'Clear the search' }));
		expect(box).toHaveValue('');
		expect(box).toHaveFocus();
		expect(await screen.findByText('15 recipes, A to Z')).toBeInTheDocument();
	});

	it('lets a filter that is on go in one tap, from its chip under the buttons', async () => {
		const { kamosu } = renderScreen(Recipes, longShelf());
		await pick('Tags', /^Dessert/);
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ tag_id: 't_dessert' }));

		const chip = screen.getByRole('button', { name: 'Stop showing only Dessert' });
		expect(chip).toHaveClass('quiet-button');
		// On a line of its own, never at the end of the buttons' row, which a
		// phone scrolls sideways off its edge (#650, choice A after the build).
		const buttons = (await groupButton('Tags')).parentElement!;
		expect(buttons).not.toContainElement(chip);
		expect(chip.parentElement).toHaveClass('flex-wrap');
		await fireEvent.click(chip);
		await vi.waitFor(() => expect(searches(kamosu).at(-1)).toMatchObject({ tag_id: null }));
		expect(screen.queryByRole('button', { name: /^Stop showing only/ })).not.toBeInTheDocument();
	});

	it('says how a tag applies, and lists the most used first with their counts', async () => {
		renderScreen(
			Recipes,
			longShelf({
				list_tags: {
					tags: [shelfTag('t_a', 'Asian', 2), shelfTag('t_v', 'Vegetarian', 9)],
				},
			}),
		);
		const list = await openGroup('Tags');
		expect(
			list.getByText('Shows only recipes with the tag you tap. Tap it again to show them all.'),
		).toBeInTheDocument();
		expect(
			list
				.getAllByRole('button')
				.filter((one) => one.hasAttribute('aria-pressed'))
				.map((one) => one.textContent?.replace(/\s+/g, ' ').trim()),
		).toEqual(['Vegetarian 9', 'Asian 2']);
		expect(list.getByRole('button', { name: 'Close' })).toBeInTheDocument();
		expect(list.getByRole('button', { name: 'Show all recipes' })).toHaveClass('second-button');
	});

	it('asks for a web address in the add sheet, with nothing written there first', async () => {
		renderScreen(Recipes, longShelf({ runner_status: { has_runner: false, last_asked_at: null } }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Add a recipe' }));
		await fireEvent.click(await screen.findByRole('button', { name: /From a web page/ }));

		const sheet = screen.getByRole('dialog', { name: 'From a web page' });
		const field = within(sheet).getByLabelText('The page’s address');
		expect(field).toHaveValue('');
		expect(field).toHaveAttribute('placeholder', 'Paste it here');
		const add = within(sheet).getByRole('button', { name: 'Add this recipe' });
		expect(add).toBeDisabled();
		await fireEvent.input(field, { target: { value: 'https://example.test/osso-buco' } });
		expect(add).toBeEnabled();

		// The way back to every source, and nothing under the search box.
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Back' }));
		expect(screen.getByRole('dialog', { name: 'Add a recipe' })).toBeInTheDocument();
		// The field went with its step: no address box stands anywhere, under the search box least of all.
		expect(screen.queryByLabelText('The page’s address')).not.toBeInTheDocument();
	});
});

/**
 * The shelf with Kamosu out of reach (#808). The phone answers a read only
 * from what it kept, and it keeps an answer under its input written out
 * whole, so the stand-in here answers exactly the inputs the library fill
 * asked with and fails every other ask as a phone with no network does.
 */
describe('the recipes screen offline', () => {
	beforeEach(() => {
		localStorage.clear();
		// A page a service worker controls, as on a phone.
		vi.stubGlobal('isSecureContext', true);
		Object.defineProperty(navigator, 'serviceWorker', {
			value: { controller: {}, addEventListener() {}, removeEventListener() {} },
			configurable: true,
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, 'serviceWorker');
		localStorage.clear();
	});

	const marcs = cookbookLabel('c_marc', ['Marc']);
	// A to Z, as the server answers the whole shelf.
	const library = [
		entry({ lineage_id: 'l_2', branch_id: 'b_2', title: 'Apple Tart' }),
		entry({ lineage_id: 'l_4', branch_id: 'b_4', title: 'Crème brûlée' }),
		entry({
			lineage_id: 'l_3',
			branch_id: 'b_3',
			title: 'Marc’s Tart',
			cookbook: marcs,
			mine: false,
			writes: false,
		}),
		entry({ lineage_id: 'l_1', branch_id: 'b_1', title: 'Miso Soup' }),
	];
	/** Two Kitchens, so every filter Recipes has is offered: Marc's sees his Cookbook too. */
	const kept = {
		list_kitchens: {
			kitchens: [
				kitchen,
				kitchenAnswer('k_marc', { name: 'Chez Marc', cookbooks: [cookbookLabel(), marcs] }),
			],
		},
		list_tags: { tags: [shelfTag('t_spicy', 'spicy', 1)] },
	};
	/** The titles on the shelf, top to bottom. */
	const titles = () =>
		library
			.map(({ title }) => screen.queryByText(title))
			.filter((found): found is HTMLElement => found !== null)
			.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
			.map((found) => found.textContent);

	/** The inputs of every `search_recipes` the library fill asked, as the phone keys them. */
	async function keptByTheFill(): Promise<Set<string>> {
		const online = standIn({
			search_recipes: { query: null, closest: false, recipes: library },
			get_person: { person_id: 'p_1', name: 'Stéphane', is_operator: false },
		});
		await new Library(online.client).start(false);
		return new Set(
			online.calls
				.filter((call) => call.operation === 'search_recipes')
				.map((call) => canonical(call.input ?? {})),
		);
	}

	/** Every read fails as one with no network, but what the phone kept. */
	const unreachable = (operation: string) => () => {
		throw new OperationError(operation, 'internal', 'Kamosu could not be reached.', {
			reached: false,
		});
	};

	function offline(kept: Set<string>, answered: Record<string, unknown> = {}) {
		return {
			list_tags: unreachable('list_tags'),
			list_kitchens: unreachable('list_kitchens'),
			...answered,
			meaning_search_status: unreachable('meaning_search_status'),
			runner_status: unreachable('runner_status'),
			search_recipes: (input: unknown) =>
				kept.has(canonical(input))
					? { query: null, closest: false, recipes: library }
					: unreachable('search_recipes')(),
		} as Record<string, unknown>;
	}

	it('lists the kept library on its first visit, never opened online', async () => {
		renderScreen(Recipes, offline(await keptByTheFill()));
		const miso = await screen.findByText('Miso Soup');
		const tart = screen.getByText('Apple Tart');
		// Apple Tart comes first on the page.
		expect(tart.compareDocumentPosition(miso) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(screen.queryByText(/shelf could not be read/)).not.toBeInTheDocument();
	});

	it('says only that Kamosu could not be reached where nothing is kept and nothing is held', async () => {
		renderScreen(Recipes, offline(new Set()));
		expect(await screen.findByText('Kamosu could not be reached.')).toBeInTheDocument();
		expect(screen.queryByText(/This filter needs/)).not.toBeInTheDocument();
		expect(screen.queryByText(/restarting/)).not.toBeInTheDocument();
	});

	it('narrows the kept shelf to the titles holding a word, and says it reads titles alone (#811)', async () => {
		renderScreen(Recipes, offline(await keptByTheFill()));
		await screen.findByText('Miso Soup');
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'TART' } });
		await vi.waitFor(() => expect(titles()).toEqual(['Apple Tart', 'Marc’s Tart']));
		expect(
			screen.getByText(
				'Kamosu could not be reached, so this searches recipe titles on this phone only.',
			),
		).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.getByText('2 found')).toBeInTheDocument();

		// Folded as Kamosu folds a search: no capitals, no accents.
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'creme' } });
		await vi.waitFor(() => expect(titles()).toEqual(['Crème brûlée']));

		// Every word, in any order, however its apostrophe was typed (#851).
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: '"tart" marc\'s' } });
		await vi.waitFor(() => expect(titles()).toEqual(['Marc’s Tart']));
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'soup  miso' } });
		await vi.waitFor(() => expect(titles()).toEqual(['Miso Soup']));

		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'osso buco' } });
		expect(await screen.findByText('Nothing called “osso buco”')).toBeInTheDocument();

		// Emptied, the box gives the whole shelf back, and the line goes.
		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: '' } });
		await vi.waitFor(() => expect(titles()).toHaveLength(4));
		expect(screen.queryByText(/searches recipe titles/)).not.toBeInTheDocument();
	});

	it.each([
		['a Kitchen', () => pick('Kitchens', 'Chez Marc')],
		// A recipe with a variation in Marc's Cookbook is one kept entry
		// carrying one Cookbook, so the phone cannot tell it is in both.
		['a Cookbook', () => pick('Cookbooks', 'Marc’s')],
		['a Tag', () => pick('Tags', /spicy/)],
		['Cooked or not', () => pick('Cooked or not', 'Never cooked')],
		[
			'Only ones I wrote or cooked',
			() => fireEvent.click(screen.getByRole('checkbox', { name: 'Only ones I wrote or cooked' })),
		],
	])('says %s waits for Kamosu, and blames no restart (#811)', async (_, hold) => {
		renderScreen(Recipes, offline(await keptByTheFill(), kept));
		await screen.findByText('Miso Soup');
		await hold();
		expect(
			await screen.findByText('This filter needs Kamosu, which could not be reached.'),
		).toBeInTheDocument();
		expect(titles()).toEqual([]);
		expect(screen.queryByText(/restarting/)).not.toBeInTheDocument();
	});
});

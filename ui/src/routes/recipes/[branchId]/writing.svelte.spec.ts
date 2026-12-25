/**
 * The screen-seam test for writing a recipe (#83), against a stand-in Kamosu.
 * Every answer below is checked against the Catalogue before the screen sees
 * it, and so is every input the screen sends — a field renamed in
 * `src/catalogue.rs` fails this test in the same commit.
 *
 * What is being tested is the shape chosen on 20 September 2026:
 * ONE PAGE, both lists on it, an Ingredient Line as one free-text field, and
 * a save that says which of two things it is about to do. If an assertion here
 * starts describing a second screen, or a line split into amount and unit
 * boxes, the screen has gone wrong.
 *
 * The recipe underneath is the awkward one on purpose: headings in BOTH lists,
 * and lines with no quantity at all — 239 of the 863 Ingredient Lines in the
 * real corpus carry none, so it is the ordinary case rather than the edge.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import type { GetRecipeOutput } from '#lib/api/catalogue.js';
import type { Whose } from '#lib/cookbook.js';
import type { Room } from '#lib/room.svelte.js';
import WritingTestHarness from './WritingTestHarness.svelte';
import { changedSince } from '../../../testing/changed-since';
import { recipeAnswer, writtenByMe } from '../../../testing/recipes';
import { carrying } from '../../../testing/drops';
import { heldBack } from '../../../testing/held-back';
import { isInert } from '../../../testing/inert';
import { m } from '#lib/paraglide/messages.js';

type Content = GetRecipeOutput['versions'][number]['content'];

const content = (): Content => ({
	title: 'Dan Dan Noodles',
	yield: { amount: '4', noun: 'servings' },
	prep_time_minutes: 15,
	cook_time_minutes: 15,
	note: null,
	main_photo: null,
	nutrition: null,
	source: { text: 'recipetineats.com', link: null },
	ingredients: [
		{ kind: 'section', text: 'Dan Dan Sauce' },
		{ kind: 'ingredient', text: '2 tbsp Chinese sesame paste' },
		// No quantity at all, which is 28% of the real corpus.
		{ kind: 'ingredient', text: 'chilli oil, to taste' },
		{ kind: 'section', text: 'To serve' },
		{ kind: 'ingredient', text: '3 tbsp peanuts (finely chopped)' },
	],
	steps: [
		{ kind: 'section', text: 'Dan Dan Sauce', photo: null },
		{ kind: 'step', text: 'Mix everything except the oil.', photo: null },
		{ kind: 'section', text: 'Assemble', photo: null },
		{ kind: 'step', text: 'Pile in noodles and top with pork.', photo: null },
	],
});

const SAVED = {
	// The recipe has not moved since the screen opened (#852).
	changed_since: changedSince(),
	save_recipe_version: {
		branch_id: 'mine',
		version_id: 'v_2',
		parent_version_id: 'v_1',
		sequence: 2,
		collapsed: false,
		copied: false,
		language: 'en',
		language_offer: null,
		translates_version_id: null,
		foods_created: [],
	},
} as Answers;

type Components = GetRecipeOutput['versions'][number]['components'];

function renderWriting(
	answers: Answers = {},
	/** Whether the reader writes the recipe's Cookbook; a save makes a Copy where not. */
	writes = true,
	components: Components = [],
	/** The recipe underneath, where a test needs one that is not Dan Dan Noodles. */
	start: Content = content(),
	/** Translating into this Language rather than editing (#106). */
	translatingInto?: 'en' | 'fr' | 'es',
	/** Why a save makes a Copy, where it does; Hélène's Cookbook unless given (#132). */
	whose?: Omit<Whose, 'writes'>,
) {
	const onSaved = vi.fn();
	const onCancel = vi.fn();
	const kamosu = standIn({ ...SAVED, ...answers });
	const { rerender } = render(WritingTestHarness, {
		props: {
			client: kamosu.client,
			content: start,
			writes,
			components,
			translatingInto,
			...(whose ? { whose } : {}),
			onSaved,
			onCancel,
		},
	});
	return { kamosu, onSaved, onCancel, rerender };
}

/** A recipe that holds nothing yet — a new one, which is where a paste lands. */
const empty = (): Content => ({ ...content(), title: '', ingredients: [], steps: [] });

/**
 * The facts strip's boxes by the words drawn beside them (#175): each time's
 * label and its unit, and the yield's heading and each half's caption.
 */
const TIME_BOXES = ['Prep time h', 'Prep time min', 'Cook time h', 'Cook time min'];
const YIELD_BOXES = ['Makes How many', 'Makes Of what: servings, a loaf, jars…'];

// ---- naming another recipe from a line (#87) -----------------------------
//
// The library the picker searches, and the recipe read back after a save so
// the pointer can be attached without clearing the amount the Core has just
// worked out of the line.

const SHELF = {
	search_recipes: {
		query: null,
		closest: false,
		recipes: [
			{
				lineage_id: 'l_chilli',
				read_mark: 'm_1',
				branch_id: 'b_chilli',
				head_version_id: 'v_chilli',
				branches: [{ branch_id: 'b_chilli', head_version_id: 'v_chilli' }],
				title: 'Chilli Oil',
				language: 'en',
				language_fallback: false,
				main_photo: null,
				yield: { amount: '1', noun: 'jar' },
				matched: null,
				...writtenByMe(),
			},
		],
	},
} as Answers;

/**
 * The recipe as it stands the instant after the save: the Core has read
 * `2 tbsp Chinese sesame paste` into an amount, a Unit and a Food of its own.
 * Those are exactly what a pointer must not throw away.
 */
const READ_BACK = {
	get_recipe: {
		branch_id: 'mine',
		lineage_id: 'l_1',
		read_mark: 'm_1',
		cookbook: { id: 'c_1', name: null, authors: [{ person_id: 'p_1', name: 'Stéphane' }] },
		name: null,
		writes: true,
		mine: true,
		arrived: false,
		hand_id: 'h_mine',
		language: 'en',
		origin_address: null,
		head_version_id: 'v_2',
		translation: null,
		versions: [
			{
				sequence: 2,
				version_id: 'v_2',
				parent_version_id: 'v_1',
				hand_id: 'h_mine',
				name: null,
				change_note: null,
				created_at: '2026-09-21T00:00:00Z',
				translates_version_id: null,
				scaled_to: null,
				yield_nouns: null,
				language: 'en',
				components: [],
				content: content(),
				readings: [
					null,
					{ amount: '2', unit: 'tbsp', target: 'Chinese sesame paste', lineage_id: null },
					{ amount: null, unit: null, target: 'chilli oil', lineage_id: null },
					null,
					{ amount: '3', unit: 'tbsp', target: 'peanuts', lineage_id: null },
				],
				measured: {
					ingredients: content().ingredients.map(() => null),
					steps: content().steps.map(() => null),
				},
				cooking: {
					steps: content().steps.map(() => ({ uses: [], by_hand: false, timer_seconds: null })),
				},
			},
		],
		tags: [],
		related_recipes: [],
		cooked: { count: 0, last_cooked_at: null, ratings: [] },
	},
	set_reading: { line_index: 1, reading: null, measured: null },
} as Answers;

/**
 * What `start_translation` answers: a whole recipe, because what it makes is a
 * recipe (#106, ADR 0006). There is no Translation object for it to answer.
 */
const TRANSLATED = {
	start_translation: {
		...(READ_BACK.get_recipe as Record<string, unknown>),
		...({ foods_created: [] } as Record<string, unknown>),
		branch_id: 'b_fr',
		language: 'fr',
		translation: {
			translates_version_id: 'v_2',
			source_branch_id: 'mine',
			versions_behind: 0,
		},
	},
} as Answers;

/** Open the picker on one line and choose the only recipe the shelf holds. */
async function nameARecipe(line: string) {
	const row = (await screen.findByRole('textbox', { name: line })).closest('li') as HTMLElement;
	await fireEvent.click(within(row).getByRole('button', { name: 'Recipe' }));
	// The library is asked on the shelf's own short delay, so the entry is
	// waited for rather than expected to be there already.
	await fireEvent.click(await screen.findByRole('button', { name: 'Chilli Oil' }));
}

/** What the screen sent to `set_reading`, in order. */
const readings = (kamosu: ReturnType<typeof standIn>) =>
	kamosu.calls
		.filter((call) => call.operation === 'set_reading')
		.map((call) => call.input as Record<string, unknown>);

/** What the screen actually sent, once it has sent it. */
const sent = (kamosu: ReturnType<typeof standIn>) =>
	kamosu.calls.find((call) => call.operation === 'save_recipe_version')?.input as
		Record<string, unknown> | undefined;

/**
 * The fields that are rows of a list, in document order. Scoped by their
 * accessible names, because the note and the source link are textboxes too
 * and neither is a row of anything.
 */
const rowFields = () =>
	screen
		.getAllByRole('textbox')
		.filter((field) =>
			/^(Ingredient line \d+|Step \d+|Heading)$/.test(field.getAttribute('aria-label') ?? ''),
		) as HTMLTextAreaElement[];

/**
 * Walk the save through the sheet that states the outcome.
 *
 * The control is waited for rather than assumed present. Reading it
 * synchronously happened to work while an answer landed on a particular tick,
 * and broke the moment anything upstream of the client took one more (#98).
 */
async function saveThrough(name: RegExp) {
	await fireEvent.click((await screen.findAllByRole('button', { name }))[0] as HTMLElement);
	const inSheet = await screen.findAllByRole('button', { name });
	await fireEvent.click(inSheet[inSheet.length - 1] as HTMLElement);
	// A save is several asks, one after another. Every answer here is ready at
	// once, so by the next task they have all been made, and a test may say
	// what was sent and what never was.
	await new Promise((done) => setTimeout(done));
}

afterEach(() => {
	Reflect.deleteProperty(navigator, 'onLine');
	vi.restoreAllMocks();
});

describe('writing a recipe', () => {
	it('is one page: both lists are on it, with their headings as real headings', async () => {
		renderWriting();

		// The ingredients and the method are both here, on one page. A separate
		// compose screen was drawn and rejected; finding only one list here
		// would mean the other had been moved off somewhere.
		const fields = await screen.findAllByRole('textbox');
		const values = fields.map((field) => (field as HTMLTextAreaElement).value);
		expect(values).toContain('2 tbsp Chinese sesame paste');
		expect(values).toContain('Mix everything except the oil.');

		// A heading in each list, editable as itself rather than as a line
		// pretending to be one.
		const headings = screen.getAllByRole('textbox', { name: 'Heading' });
		expect(headings).toHaveLength(4);
		expect(headings.map((h) => (h as HTMLTextAreaElement).value)).toEqual([
			'Dan Dan Sauce',
			'To serve',
			'Dan Dan Sauce',
			'Assemble',
		]);
	});

	it('writes an Ingredient Line as one free-text field and changes not a character of it', async () => {
		const { kamosu } = renderWriting();

		// One field for the whole line. If this screen ever grows an amount box
		// and a unit box, this is where it fails (ADR 0002, #43).
		const line = await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		expect((line as HTMLTextAreaElement).value).toBe('2 tbsp Chinese sesame paste');
		expect(screen.queryByRole('textbox', { name: /amount/i })).not.toBeInTheDocument();
		expect(screen.queryByRole('textbox', { name: /unit/i })).not.toBeInTheDocument();

		await fireEvent.input(line, { target: { value: '2 poignées de farine, environ' } });
		await saveThrough(/Save onto mine/);

		const input = sent(kamosu);
		expect(input?.ingredients).toEqual([
			{ kind: 'section', text: 'Dan Dan Sauce' },
			{ kind: 'ingredient', text: '2 poignées de farine, environ' },
			{ kind: 'ingredient', text: 'chilli oil, to taste' },
			{ kind: 'section', text: 'To serve' },
			{ kind: 'ingredient', text: '3 tbsp peanuts (finely chopped)' },
		]);
	});

	it('says which Version it was written from, so a stale tab never folds away a newer save', async () => {
		const { kamosu, rerender } = renderWriting();

		const line = await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.input(line, { target: { value: '3 tbsp Chinese sesame paste' } });
		// The page re-reads the recipe behind the open editor and finds a
		// newer Version, saved on another device. The draft is still the one
		// written from the Version the screen opened on.
		await rerender({ baseVersionId: 'v_newer' });
		await saveThrough(/Save onto mine/);

		// The Version the recipe stood on when it was opened (#536): where
		// somebody saved since, the Core keeps both saves as Versions.
		await waitFor(() => expect(sent(kamosu)?.base_version_id).toBe('v_opened'));
	});

	it('puts the caret in the row Return just made, so a long list is one run of typing', async () => {
		renderWriting();

		// The bug this pins: the row appeared and the caret stayed put, so
		// every line after the first went into the first field. Found on a
		// real 21-line recipe, not here, which is why it is here now.
		const second = await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		second.focus();
		await fireEvent.keyDown(second, { key: 'Enter' });
		await tick();

		const active = document.activeElement as HTMLTextAreaElement;
		expect(active.tagName).toBe('TEXTAREA');
		expect(active.value).toBe('');
		expect(active).not.toBe(second);
		// And it is the row directly under the one Return was pressed in.
		const order = rowFields();
		expect(order.indexOf(active)).toBe(order.indexOf(second as HTMLTextAreaElement) + 1);
	});

	it('adds a line and a heading to each list, and removes one', async () => {
		const { kamosu } = renderWriting();

		await fireEvent.click(await screen.findByRole('button', { name: 'Add a line' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Add a step' }));
		await fireEvent.click(screen.getAllByRole('button', { name: 'Add a heading' })[1]!);

		// Three new rows, each empty and each waiting to be written in.
		const empties = rowFields().filter((field) => field.value === '');
		expect(empties.length).toBe(3);
		await fireEvent.input(empties[0]!, { target: { value: '1 tbsp black vinegar' } });
		await fireEvent.input(empties[1]!, { target: { value: 'Toast the peanuts.' } });
		await fireEvent.input(empties[2]!, { target: { value: 'At the table' } });

		// And a line taken out is gone from what is sent.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[2]!);

		await saveThrough(/Save onto mine/);
		const input = sent(kamosu);
		expect(input?.ingredients).toEqual([
			{ kind: 'section', text: 'Dan Dan Sauce' },
			{ kind: 'ingredient', text: '2 tbsp Chinese sesame paste' },
			{ kind: 'section', text: 'To serve' },
			{ kind: 'ingredient', text: '3 tbsp peanuts (finely chopped)' },
			{ kind: 'ingredient', text: '1 tbsp black vinegar' },
		]);
		expect(input?.steps).toEqual([
			{ kind: 'section', text: 'Dan Dan Sauce', photo: null },
			{ kind: 'step', text: 'Mix everything except the oil.', photo: null },
			{ kind: 'section', text: 'Assemble', photo: null },
			{ kind: 'step', text: 'Pile in noodles and top with pork.', photo: null },
			{ kind: 'step', text: 'Toast the peanuts.', photo: null },
			{ kind: 'section', text: 'At the table', photo: null },
		]);
	});

	it('rearranges a list by its handle, and from the keyboard', async () => {
		const { kamosu } = renderWriting();

		// The peanuts are stranded at the foot under the wrong heading. The
		// handle is dragged to move them; the arrow keys walk the same code one
		// row at a time, and are what a test can drive without a pointer.
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		const lines = rowFields().filter((field) =>
			(field.getAttribute('aria-label') ?? '').startsWith('Ingredient line'),
		);
		const peanuts = lines[lines.length - 1]!.closest('li')!;
		const grip = within(peanuts).getByRole('button', { name: /Drag to move/ });

		// Up three: past the heading it does not belong under, and up into the
		// sauce where it does. The row is found again each time by the words in
		// it, because a bound field holds its text as a value rather than as
		// anything the row's own textContent can see.
		const rowHolding = (text: string) =>
			rowFields()
				.find((f) => f.value === text)!
				.closest('li')!;
		for (let press = 0; press < 3; press += 1) {
			const here = rowHolding('3 tbsp peanuts (finely chopped)');
			await fireEvent.keyDown(within(here).getByRole('button', { name: /Drag to move/ }), {
				key: 'ArrowUp',
			});
		}
		// The same handle throughout: the row is moved, never rebuilt, which is
		// what keeps a drag alive across a rearrange.
		expect(grip).toBe(
			within(rowHolding('3 tbsp peanuts (finely chopped)')).getByRole('button', {
				name: /Drag to move/,
			}),
		);

		// Three places up, across a heading on the way: the list it lands in is
		// the one it was dragged through, with everything else in order.
		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.ingredients).toEqual([
			{ kind: 'section', text: 'Dan Dan Sauce' },
			{ kind: 'ingredient', text: '3 tbsp peanuts (finely chopped)' },
			{ kind: 'ingredient', text: '2 tbsp Chinese sesame paste' },
			{ kind: 'ingredient', text: 'chilli oil, to taste' },
			{ kind: 'section', text: 'To serve' },
		]);
	});

	it('stops a row at the end of its own list rather than sliding it into the other', async () => {
		const { kamosu } = renderWriting();
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });

		// The first row, pushed up. There is nowhere above it, and the method
		// below is a different list — a row must not fall out of its own.
		const first = rowFields()[0]!.closest('li')!;
		await fireEvent.keyDown(within(first).getByRole('button', { name: /Drag to move/ }), {
			key: 'ArrowUp',
		});

		await saveThrough(/Save onto mine/);
		const input = sent(kamosu);
		expect((input?.ingredients as { text: string }[])[0]!.text).toBe('Dan Dan Sauce');
		expect(input?.steps).toHaveLength(4);
	});

	it('settles a short row dragged over a tall one, frame after frame (#293)', async () => {
		renderWriting();
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });

		// jsdom lays nothing out, so each row is given a height and stacked in
		// the order the list is in now. The chilli oil row is tall, the way a
		// line that wraps to two is; every other row is 80px.
		const TALL = 'chilli oil, to taste';
		const heightOf = (row: Element) =>
			(row.querySelector('textarea') as HTMLTextAreaElement | null)?.value === TALL ? 140 : 80;
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: HTMLElement,
		) {
			const list = this.closest('ul, ol');
			if (!this.matches('li[data-row]') || !list) return new DOMRect(0, 0, 0, 0);
			let top = 0;
			for (const row of list.querySelectorAll('li[data-row]')) {
				if (row === this) break;
				top += heightOf(row);
			}
			return new DOMRect(0, top, 300, heightOf(this));
		});
		// The scroll tick runs settle on every frame. The frames are kept and
		// run by hand, so the test says how many have passed.
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
			frames.push(callback);
			return frames.length;
		});
		const nextFrame = async () => {
			frames.shift()?.(0);
			await tick();
		};
		// Every row of the Ingredients, headings included, so a line that slid
		// under the next heading is caught as well as one in the wrong place.
		const ingredients = screen
			.getByRole('textbox', { name: 'Ingredient line 1' })
			.closest('ul, ol') as HTMLElement;
		const order = () =>
			Array.from(ingredients.querySelectorAll('textarea'), (field) => field.value);

		// The sesame paste row sits from 80 to 160, the chilli oil row under it
		// from 160 to 300. Held at 135 the finger is past the middle of the
		// short row and short of the middle of the tall one, the band where the
		// two used to swap on every frame.
		const sesame = rowFields()
			.find((field) => field.value === '2 tbsp Chinese sesame paste')!
			.closest('li')!;
		await fireEvent.pointerDown(within(sesame).getByRole('button', { name: /Drag to move/ }), {
			button: 0,
			clientY: 100,
		});
		await fireEvent.pointerMove(window, { clientY: 135 });
		const held = [
			'Dan Dan Sauce',
			'2 tbsp Chinese sesame paste',
			TALL,
			'To serve',
			'3 tbsp peanuts (finely chopped)',
		];
		expect(order()).toEqual(held);
		for (let frame = 0; frame < 6; frame += 1) {
			await nextFrame();
			expect(order()).toEqual(held);
		}

		// Past the middle of the tall row the short one goes below it, and stays.
		await fireEvent.pointerMove(window, { clientY: 240 });
		const moved = [
			'Dan Dan Sauce',
			TALL,
			'2 tbsp Chinese sesame paste',
			'To serve',
			'3 tbsp peanuts (finely chopped)',
		];
		expect(order()).toEqual(moved);
		for (let frame = 0; frame < 6; frame += 1) {
			await nextFrame();
			expect(order()).toEqual(moved);
		}
		await fireEvent.pointerUp(window);
	});

	it('renames and reorders a heading in the METHOD too, not only in the list', async () => {
		// The spec asks for all four verbs in BOTH lists. Adding and removing
		// are covered above; these two were only ever proved on the
		// ingredients, which is where a second list quietly goes wrong.
		const { kamosu } = renderWriting();

		const assemble = (await screen.findAllByRole('textbox', { name: 'Heading' }))[3]!;
		expect((assemble as HTMLTextAreaElement).value).toBe('Assemble');
		await fireEvent.input(assemble, { target: { value: 'To finish' } });

		// And move it up past the step above it.
		await fireEvent.keyDown(
			within(assemble.closest('li')!).getByRole('button', { name: /Drag to move/ }),
			{
				key: 'ArrowUp',
			},
		);

		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.steps).toEqual([
			{ kind: 'section', text: 'Dan Dan Sauce', photo: null },
			{ kind: 'section', text: 'To finish', photo: null },
			{ kind: 'step', text: 'Mix everything except the oil.', photo: null },
			{ kind: 'step', text: 'Pile in noodles and top with pork.', photo: null },
		]);
	});

	it('sends a Step photograph to the server, never a name only this phone knows', async () => {
		// A photograph taken while cooking is kept under a `local:…` name and
		// given its real one when the cooking is sent. Nothing rewrites those
		// inside a save_recipe_version, so a recipe that took that path would
		// store a name no server has ever heard of.
		const photograph = vi.fn(async () => 'p_realname');
		const kamosu = standIn({ ...SAVED });
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: content(), photograph },
		});

		const picture = new File([new Uint8Array([1, 2, 3])], 'plate.jpg', { type: 'image/jpeg' });
		const choosers = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
		await fireEvent.change(choosers[choosers.length - 1]!, { target: { files: [picture] } });
		await vi.waitFor(() => expect(photograph).toHaveBeenCalledOnce());

		await saveThrough(/Save onto mine/);
		const steps = sent(kamosu)?.steps as { photo: string | null }[];
		expect(steps.some((step) => step.photo === 'p_realname')).toBe(true);
		expect(steps.every((step) => !step.photo?.startsWith('local:'))).toBe(true);
	});

	it('opens on a recipe with nothing in it, which is what a new one is', async () => {
		// A new recipe is the same page, empty (#83's decision). Both lists
		// say so rather than being absent, and all four controls are there.
		const kamosu = standIn({ ...SAVED });
		const bare = content();
		bare.ingredients = [];
		bare.steps = [];
		bare.yield = null;
		bare.prep_time_minutes = null;
		bare.cook_time_minutes = null;
		bare.source = null;
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: bare },
		});

		expect(await screen.findByText('No ingredients yet.')).toBeInTheDocument();
		expect(screen.getByText('No method yet.')).toBeInTheDocument();
		// Each list stands in the `Section` its heading is drawn by (#762).
		for (const [heading, name] of [
			['Ingredients', 'Add a line'],
			['Method', 'Add a step'],
		]) {
			const section = screen.getByRole('heading', { level: 2, name: heading }).closest('section');
			expect(section).toContainElement(screen.getByRole('button', { name }));
		}
		expect(screen.getAllByRole('button', { name: 'Add a heading' })).toHaveLength(2);

		// Nothing empty is an error state: the save is offered straight away.
		await saveThrough(/Save onto mine/);
		const input = sent(kamosu);
		expect(input?.ingredients).toEqual([]);
		expect(input?.steps).toEqual([]);
		expect(input?.yield).toBeNull();
	});

	it('has no timer, temperature or duration anywhere on it', async () => {
		renderWriting();
		await screen.findByRole('textbox', { name: 'Step 1' });

		// #43 and ADR 0011: a Step is a sentence, and the amounts for it are
		// worked out from the Readings rather than typed into fields here.
		for (const forbidden of [/timer/i, /temperature/i, /duration/i, /degrees/i]) {
			expect(screen.queryByRole('textbox', { name: forbidden })).not.toBeInTheDocument();
			expect(screen.queryByRole('spinbutton', { name: forbidden })).not.toBeInTheDocument();
		}
	});

	// #118 and #32's item 43: an overnight prove is cook time, and the quick
	// tonight shelf is only as right as that number.
	it('says that resting, proving, marinating and chilling belong in Cook', async () => {
		renderWriting();

		const cook = await screen.findByLabelText('Cook time h');
		expect(cook).toHaveAccessibleDescription(
			'Include time spent resting, proving, marinating or chilling.',
		);
		expect(
			screen.getByText('Include time spent resting, proving, marinating or chilling.'),
		).toBeVisible();
	});

	it('lets every fact be emptied, and sends nothing rather than a blank', async () => {
		const { kamosu } = renderWriting();

		for (const name of [...TIME_BOXES, ...YIELD_BOXES]) {
			await fireEvent.input(await screen.findByLabelText(name), { target: { value: '' } });
		}
		await fireEvent.input(screen.getByRole('textbox', { name: 'Source' }), {
			target: { value: '' },
		});

		await saveThrough(/Save onto mine/);
		const input = sent(kamosu);
		expect(input?.prep_time_minutes).toBeNull();
		expect(input?.cook_time_minutes).toBeNull();
		expect(input?.yield).toBeNull();
		expect(input?.source).toBeNull();
		expect(input?.note).toBeNull();
	});

	it('keeps a link typed without a name, named by its host (#152)', async () => {
		const { kamosu } = renderWriting();

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Source' }), {
			target: { value: '' },
		});
		await fireEvent.input(screen.getByRole('textbox', { name: 'Its link' }), {
			target: { value: 'https://www.bonappetit.com/recipe/x' },
		});

		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.source).toEqual({
			text: 'bonappetit.com',
			link: 'https://www.bonappetit.com/recipe/x',
		});
	});

	it('sends no Source when both its name and its link are empty', async () => {
		const { kamosu } = renderWriting();

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Source' }), {
			target: { value: '' },
		});
		await fireEvent.input(screen.getByRole('textbox', { name: 'Its link' }), {
			target: { value: '  ' },
		});

		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.source).toBeNull();
	});

	/**
	 * THE FIGURE IS TYPED WHERE IT IS READ (#84): at the foot of the
	 * Ingredients, which is the treatment chosen on 21 September 2026
	 * for both surfaces. Reading and writing share it rather than each making
	 * their own choice.
	 *
	 * The basis is typed with the number and is not a setting. 308 says nothing
	 * until it says what it counts, and the two do not convert into each other
	 * without a weight a recipe does not carry (GLOSSARY.md, "Nutrition").
	 */
	it('types the figure at the foot of the Ingredients, with what it counts', async () => {
		const { kamosu } = renderWriting();

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Nutrition, in kcal' }), {
			target: { value: '308' },
		});
		await fireEvent.change(screen.getByRole('combobox', { name: 'What the figure counts' }), {
			target: { value: 'per_100g' },
		});

		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.nutrition).toEqual({ calories: 308, basis: 'per_100g' });
	});

	it('opens on the figure the recipe already carries', async () => {
		const onSaved = vi.fn();
		const kamosu = standIn({ ...SAVED });
		const held = content();
		held.nutrition = { calories: 308, basis: 'per_serving' };
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: held, onSaved },
		});

		expect(await screen.findByRole('textbox', { name: 'Nutrition, in kcal' })).toHaveValue('308');
		expect(screen.getByRole('combobox', { name: 'What the figure counts' })).toHaveValue(
			'per_serving',
		);
		// Opening the screen and saving changes nothing it did not touch.
		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.nutrition).toEqual({ calories: 308, basis: 'per_serving' });
	});

	it('sends nothing rather than a zero where the figure is left blank', async () => {
		// A field holding nothing is no part of the fingerprint (ADR 0038), and
		// a zero would be a claim this recipe has no calories in it.
		const { kamosu } = renderWriting();

		await screen.findByRole('textbox', { name: 'Nutrition, in kcal' });
		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.nutrition).toBeNull();
	});

	it('empties a figure the recipe carried when it is cleared', async () => {
		const onSaved = vi.fn();
		const kamosu = standIn({ ...SAVED });
		const held = content();
		held.nutrition = { calories: 308, basis: 'per_serving' };
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: held, onSaved },
		});

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Nutrition, in kcal' }), {
			target: { value: '' },
		});
		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.nutrition).toBeNull();
	});

	it('will not let a Nutrition figure that is not a number be dropped in silence', async () => {
		const { kamosu } = renderWriting();

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Nutrition, in kcal' }), {
			target: { value: 'quite a lot' },
		});

		expect(await screen.findByText(/Nutrition figure has to be a number/i)).toBeInTheDocument();
		expect(sent(kamosu)).toBeUndefined();
	});

	it('says it is writing a Version onto yours, and asks the two optional things', async () => {
		const { kamosu } = renderWriting();
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });

		await fireEvent.click((await screen.findAllByRole('button', { name: /Save onto mine/ }))[0]!);
		// The outcome is stated before it happens, naming the recipe — "Save"
		// and "Save" are the same word for two different acts. Onto the recipe
		// is where it starts; beside it is the other choice (#131).
		expect(screen.getByRole('radio', { name: /Onto your Dan Dan Noodles/ })).toBeChecked();
		expect(screen.getByText('A new Version of it, in your Cookbook.')).toBeInTheDocument();

		await fireEvent.input(screen.getByRole('textbox', { name: /Name this version/ }), {
			target: { value: 'Less chilli' },
		});
		await fireEvent.input(screen.getByRole('textbox', { name: /What changed/ }), {
			target: { value: 'Moved the vinegar into the sauce' },
		});
		const buttons = screen.getAllByRole('button', { name: /Save onto mine/ });
		await fireEvent.click(buttons[buttons.length - 1]!);

		const input = sent(kamosu);
		expect(input?.name).toBe('Less chilli');
		expect(input?.change_note).toBe('Moved the vinegar into the sauce');
	});

	it('says a save onto a recipe somebody else writes will fork, and is not the same control', async () => {
		renderWriting({}, false);
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });

		// The forking save wears its own words. Finding *Save onto mine* here
		// would mean the two acts had been collapsed into one button.
		expect(screen.queryByRole('button', { name: /Save onto mine/ })).not.toBeInTheDocument();
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Start my own copy/ }))[0]!,
		);
		// Why, and what stays: whose Cookbook it is in, never "not yours" (#132).
		expect(
			screen.getByText(
				'This recipe is in Hélène’s Cookbook, so your changes go into your own copy of Dan Dan Noodles, in your Cookbook. Hélène’s stays as it is.',
			),
		).toBeInTheDocument();
		expect(screen.queryByText(/yours to change/)).not.toBeInTheDocument();
		// Where it goes is not a question: your own Cookbook, always (#131).
		expect(screen.queryAllByRole('radio')).toHaveLength(0);
	});

	it('says a recipe sent to you makes a copy because it was sent (#132)', async () => {
		const sent: Omit<Whose, 'writes'> = {
			mine: true,
			arrived: true,
			cookbook: { id: 'c_me', name: null, authors: [{ person_id: 'p_me', name: 'Stéphane' }] },
		};
		renderWriting({}, false, [], content(), undefined, sent);
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Start my own copy/ }))[0]!,
		);
		expect(
			screen.getByText(
				'You were sent this recipe, so your changes go into your own copy of Dan Dan Noodles, in your Cookbook. The one you were sent stays as it arrived.',
			),
		).toBeInTheDocument();
		// Not "in Stéphane's Cookbook": it is in the reader's own.
		expect(screen.queryByText(/Stéphane/)).not.toBeInTheDocument();
	});

	it('names a Cookbook by the name its writers gave it (#132)', async () => {
		const named: Omit<Whose, 'writes'> = {
			mine: false,
			arrived: false,
			cookbook: { id: 'c_n', name: 'Chez nous', authors: [{ person_id: 'p_h', name: 'Hélène' }] },
		};
		renderWriting({}, false, [], content(), undefined, named);
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Start my own copy/ }))[0]!,
		);
		expect(
			screen.getByText(
				'This recipe is in Chez nous, so your changes go into your own copy of Dan Dan Noodles, in your Cookbook. Hélène’s stays as it is.',
			),
		).toBeInTheDocument();
	});

	it('hands a collapse up to the page, which is what is still on screen afterwards', async () => {
		// Saving closes this screen, so what happened has to be handed up: a
		// line drawn here would be destroyed before anybody read it. The
		// recipe page draws it.
		const { kamosu, onSaved } = renderWriting({
			changed_since: changedSince(),
			save_recipe_version: {
				branch_id: 'mine',
				version_id: 'v_1',
				parent_version_id: null,
				sequence: 1,
				collapsed: true,
				copied: false,
				language: 'en',
				language_offer: null,
				translates_version_id: null,
				foods_created: [],
			},
		} as Answers);

		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)).toBeDefined();
		expect(onSaved).toHaveBeenCalledWith({
			branch_id: 'mine',
			title: 'Dan Dan Noodles',
			version_id: 'v_1',
			collapsed: true,
			copied: false,
			named: true,
			stepped: true,
			corrected: false,
			// The save's Language offer travels up with the rest (#106): this
			// save's text agreed with the Language the recipe carries, so there
			// is nothing to put to the cook.
			language_offer: null,
		});
	});

	it('hands up the NEW Branch a Copy landed on, not the one that was open', async () => {
		// The Version went somewhere else. A page that stayed put would leave
		// the cook reading the recipe they deliberately did not change.
		const { onSaved } = renderWriting(
			{
				changed_since: changedSince(),
				save_recipe_version: {
					branch_id: 'b_my_copy',
					version_id: 'v_9',
					parent_version_id: 'v_1',
					sequence: 1,
					collapsed: false,
					copied: true,
					language: 'en',
					language_offer: null,
					translates_version_id: null,
					foods_created: [],
				},
			} as Answers,
			false,
		);

		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await saveThrough(/Start my own copy/);
		expect(onSaved).toHaveBeenCalledWith({
			branch_id: 'b_my_copy',
			title: 'Dan Dan Noodles',
			version_id: 'v_9',
			collapsed: false,
			copied: true,
			named: true,
			stepped: true,
			corrected: false,
			language_offer: null,
		});
	});

	it('will not offer a save it cannot make, and says why', async () => {
		const { kamosu } = renderWriting();

		// A title is all a recipe needs (#6), so a recipe without one is the
		// one thing this screen refuses. The save is not offered rather than
		// offered and then rejected.
		await fireEvent.input(await screen.findByRole('textbox', { name: 'Title' }), {
			target: { value: '   ' },
		});
		expect(await screen.findByText('A recipe needs a title.')).toBeInTheDocument();
		for (const button of screen.getAllByRole('button', { name: /Save/ })) {
			expect(button).toBeDisabled();
		}
		expect(sent(kamosu)).toBeUndefined();
	});

	it('will not let half a Yield be dropped in silence', async () => {
		// A Yield is a number AND a word for what it makes; the Catalogue
		// carries neither alone. Typing `4` and no noun used to be thrown away
		// on the way out.
		const { kamosu } = renderWriting();
		await fireEvent.input(await screen.findByLabelText(YIELD_BOXES[1]), {
			target: { value: '' },
		});
		expect(await screen.findByText('Makes needs both how many and of what.')).toBeInTheDocument();
		expect(sent(kamosu)).toBeUndefined();
	});

	it('will not let a time that is not minutes be dropped in silence', async () => {
		const { kamosu } = renderWriting();
		await fireEvent.input(await screen.findByLabelText('Prep time h'), {
			target: { value: 'about an hour' },
		});
		expect(
			await screen.findByText('Prep time takes whole hours and minutes, or nothing.'),
		).toBeInTheDocument();
		expect(sent(kamosu)).toBeUndefined();
	});

	// #175: "What does min mean? There are two boxes without a name."
	it('names every fact by words on the screen, never by an aria-label alone', async () => {
		renderWriting();
		await screen.findByLabelText('Prep time h');
		for (const name of [...TIME_BOXES, ...YIELD_BOXES]) {
			const field = screen.getByLabelText(name);
			expect(field).not.toHaveAttribute('aria-label');
			// Every word of its name is drawn on the page, so a sighted person
			// reads the same label with the box empty.
			// jsdom paints nothing, so `toBeVisible` cannot see `sr-only`: the
			// class is what hides it, so the class is what is checked.
			for (const id of field.getAttribute('aria-labelledby')!.split(' ')) {
				const words = document.getElementById(id)!;
				expect(words).toBeVisible();
				expect(words.closest('.sr-only')).toBeNull();
				expect(words.textContent!.trim()).not.toBe('');
			}
		}
		expect(screen.getByText('Prep time')).toBeVisible();
		expect(screen.getByText('Cook time')).toBeVisible();
		expect(screen.getByText('Makes')).toBeVisible();
		expect(screen.queryByText(/min prep|min cook/i)).not.toBeInTheDocument();
	});

	it('opens each time split into hours and minutes', async () => {
		renderWriting({}, true, [], {
			...content(),
			prep_time_minutes: 90,
			cook_time_minutes: 540,
		});
		expect(await screen.findByLabelText('Prep time h')).toHaveValue('1');
		expect(screen.getByLabelText('Prep time min')).toHaveValue('30');
		expect(screen.getByLabelText('Cook time h')).toHaveValue('9');
		expect(screen.getByLabelText('Cook time min')).toHaveValue('');
	});

	it('saves hours and minutes as the minutes Kamosu keeps, so nobody works out 9 hours', async () => {
		const { kamosu } = renderWriting();
		await fireEvent.input(await screen.findByLabelText('Prep time h'), { target: { value: '1' } });
		await fireEvent.input(screen.getByLabelText('Prep time min'), { target: { value: '30' } });
		await fireEvent.input(screen.getByLabelText('Cook time h'), { target: { value: '9' } });
		await fireEvent.input(screen.getByLabelText('Cook time min'), { target: { value: '' } });

		await saveThrough(/Save onto mine/);
		const input = sent(kamosu);
		expect(input?.prep_time_minutes).toBe(90);
		expect(input?.cook_time_minutes).toBe(540);
	});

	it('starts a variation beside the recipe, under the name it is given', async () => {
		// Screen choice 3 of 24 September 2026: a variation is chosen inside
		// the save sheet, and the draft lands on it rather than on the recipe.
		const { kamosu, onSaved } = renderWriting({
			start_variation: recipeAnswer({ branch_id: 'b_veg' }),
		} as Answers);
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.click((await screen.findAllByRole('button', { name: /Save onto mine/ }))[0]!);
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(sheet.getByRole('radio', { name: /As a variation beside it/ }));
		expect(sheet.getByText(/A second Dan Dan Noodles/)).toBeInTheDocument();

		// Nothing tells two unnamed recipes apart, so the button waits for a name.
		const start = sheet.getByRole('button', { name: 'Start the variation' });
		expect(start).toBeDisabled();
		await fireEvent.input(sheet.getByRole('textbox', { name: /Call the variation/ }), {
			target: { value: 'Vegetarian' },
		});
		await fireEvent.click(start);

		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(kamosu.calls.find((call) => call.operation === 'start_variation')?.input).toEqual({
			branch_id: 'mine',
			name: 'Vegetarian',
		});
		// The draft goes onto the variation, never onto the recipe it came from.
		expect(sent(kamosu)?.branch_id).toBe('b_veg');
		expect(onSaved).toHaveBeenCalledWith(
			expect.objectContaining({ branch_id: 'b_veg', varied: 'Vegetarian' }),
		);
	});

	it('says which text is too long on a recipe stored before the limit, and saves once it is shortened (#967)', async () => {
		const { kamosu } = renderWriting({}, true, [], { ...content(), title: 't'.repeat(201) });
		const title = await screen.findByRole('textbox', { name: 'Title' });
		expect(screen.getByRole('alert')).toHaveTextContent(
			'Title is longer than 200 characters. Shorten it to save.',
		);
		// Neither a save nor a variation is begun and then refused half-way.
		for (const save of screen.getAllByRole('button', { name: /Save/ })) expect(save).toBeDisabled();

		await fireEvent.input(title, { target: { value: 'Dan Dan Noodles' } });
		expect(screen.queryByRole('alert')).toBeNull();
		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.title).toBe('Dan Dan Noodles');
	});

	/** Start a variation called Vegetarian with a note, through the save sheet. */
	async function startNotedVariation(save: Answers['save_recipe_version']) {
		const rendered = renderWriting({
			start_variation: recipeAnswer({ branch_id: 'b_veg' }),
			changed_since: changedSince(),
			save_recipe_version: save,
		} as Answers);
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.click((await screen.findAllByRole('button', { name: /Save onto mine/ }))[0]!);
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(sheet.getByRole('radio', { name: /As a variation beside it/ }));
		await fireEvent.input(sheet.getByRole('textbox', { name: /Call the variation/ }), {
			target: { value: 'Vegetarian' },
		});
		await fireEvent.input(sheet.getByRole('textbox', { name: /What changed/ }), {
			target: { value: 'No pork.' },
		});
		await fireEvent.click(sheet.getByRole('button', { name: 'Start the variation' }));
		await waitFor(() => expect(rendered.onSaved).toHaveBeenCalled());
		return rendered.kamosu.calls
			.filter((call) => call.operation === 'save_recipe_version')
			.map((call) => call.input as Record<string, unknown>);
	}

	it("puts a variation's note on the Version its change made (#165)", async () => {
		// A new variation's head is the recipe's own Version, which the note
		// does not describe; the Core refuses a note there. So the draft goes
		// first, and the note follows onto the Version the draft made.
		const saves = await startNotedVariation({
			...SAVED.save_recipe_version!,
			branch_id: 'b_veg',
			version_id: 'v_2',
		} as Answers['save_recipe_version']);
		expect(saves).toHaveLength(2);
		expect(saves[0]).not.toHaveProperty('change_note');
		expect(saves[1]).toMatchObject({ branch_id: 'b_veg', change_note: 'No pork.' });
	});

	it('sends no note for a variation that changed nothing, rather than failing it (#165)', async () => {
		const saves = await startNotedVariation({
			...SAVED.save_recipe_version!,
			branch_id: 'b_veg',
			// The Version the variation started at: the draft minted nothing.
			version_id: 'v_1',
		} as Answers['save_recipe_version']);
		expect(saves).toHaveLength(1);
		expect(saves[0]).not.toHaveProperty('change_note');
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

/**
 * Saying *this line is a recipe* (#87) — the act that makes a Component, and
 * the one part of a Reading this screen edits.
 *
 * ADR 0008 refuses guessing which recipe a line means, so every test here
 * checks that the recipe was CHOSEN. Nothing on this screen may ever arrive at
 * a pointer by matching words.
 */
describe('two columns where the window is roomy (#198)', () => {
	/** The same edit, made in a window of the given Room, and what it saved. */
	async function editIn(room: Room) {
		const kamosu = standIn({ ...SAVED });
		const { unmount } = render(WritingTestHarness, {
			props: { client: kamosu.client, content: content(), room },
		});
		const line = await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.input(line, { target: { value: '3 tbsp Chinese sesame paste' } });
		const step = screen.getByRole('textbox', { name: 'Step 1' });
		await fireEvent.input(step, { target: { value: 'Mix everything, the oil last.' } });
		// A row moved from the keyboard, in each list.
		for (const field of [line, step]) {
			await fireEvent.keyDown(
				within(field.closest('li')!).getByRole('button', { name: /Drag to move/ }),
				{ key: 'ArrowDown' },
			);
		}
		await saveThrough(/Save onto mine/);
		const input = sent(kamosu);
		unmount();
		return input;
	}

	// The ticket asks for this by name. It holds today because the columns are
	// the stylesheet's and the editor never asks the Room anything, and a
	// screen test lays nothing out. It is here for the day somebody draws the
	// two columns as a second editor.
	it('saves from two columns exactly what the same edit saves on the phone', async () => {
		const onThePhone = await editIn('phone');
		const inTwoColumns = await editIn('roomy');

		expect(onThePhone?.ingredients).toContainEqual({
			kind: 'ingredient',
			text: '3 tbsp Chinese sesame paste',
		});
		expect(inTwoColumns).toEqual(onThePhone);
	});

	it('puts the Ingredient Lines in one column and the Steps in the other', async () => {
		renderWriting();
		const line = await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		const step = screen.getByRole('textbox', { name: 'Step 1' });

		const columns = line.closest('.recipe-columns')!;
		expect(columns).not.toBeNull();
		expect(columns.children).toHaveLength(2);
		expect(columns.children[0]).toContainElement(line);
		expect(columns.children[1]).toContainElement(step);

		// The part that stays in view is a box inside the left column, never
		// the column. As the column it stayed for the whole page and rode over
		// everything under the Method, which was found on the iPad.
		const stays = line.closest('.stays-in-view')!;
		expect(stays.parentElement).toBe(columns.children[0]);
		expect(stays).not.toContainElement(step);

		// The note, the Source and the save are under both columns, not in one.
		for (const below of [
			screen.getByRole('textbox', { name: 'A note about this recipe' }),
			screen.getByRole('textbox', { name: 'Source' }),
			screen.getAllByRole('button', { name: /Save onto mine/ }).at(-1)!,
		]) {
			expect(columns).not.toContainElement(below);
		}
	});
});

describe('where a Copy goes (#111, #131)', () => {
	it('never asks: a Copy is started in your own Cookbook', async () => {
		const { kamosu } = renderWriting({}, false);
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Start my own copy/ }))[0]!,
		);

		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).queryAllByRole('radio')).toHaveLength(0);
		expect(
			within(sheet).getByText(/your own copy of Dan Dan Noodles, in your Cookbook/),
		).toBeInTheDocument();
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Start my own copy' }));
		await waitFor(() => expect(sent(kamosu)).toBeDefined());
		expect(sent(kamosu)).not.toHaveProperty('kitchen_id');
	});

	it('asks nothing about where a Translation goes either', async () => {
		const { kamosu } = renderWriting({ ...TRANSLATED } as Answers, false, [], content(), 'fr');
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save the translation/ }))[0] as HTMLElement,
		);
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).queryAllByRole('radio')).toHaveLength(0);
		await fireEvent.click(within(sheet).getByRole('button', { name: /Save the translation/ }));
		await waitFor(() => {
			const input = kamosu.calls.find((call) => call.operation === 'start_translation')?.input;
			expect(input).toBeDefined();
			expect(input).not.toHaveProperty('kitchen_id');
		});
	});
});

describe('naming another recipe from a line', () => {
	it('offers no recipe until one is searched for, and pre-selects nothing', async () => {
		renderWriting({ ...SHELF, ...READ_BACK });
		const row = (
			await screen.findByRole('textbox', {
				name: 'Ingredient line 1',
			})
		).closest('li') as HTMLElement;

		// Closed, the row says nothing about recipes: the control is an offer,
		// never a suggestion that this line looks like one.
		expect(within(row).queryByText(/Names/)).not.toBeInTheDocument();

		await fireEvent.click(within(row).getByRole('button', { name: 'Recipe' }));
		// Open, the library is a list to pick from and nothing in it is chosen.
		// `aria-pressed` would be the tell of a pre-selection; there is none.
		const chosen = await screen.findByRole('button', { name: 'Chilli Oil' });
		expect(chosen).not.toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByText(/For the line: 2 tbsp Chinese sesame paste/)).toBeInTheDocument();
	});

	it('attaches the pointer after the save, keeping the amount the Core just read', async () => {
		const { kamosu, onSaved } = renderWriting({ ...SHELF, ...READ_BACK });
		await nameARecipe('Ingredient line 1');
		await saveThrough(/Save onto mine/);

		// The written line is untouched by any of this: naming a recipe is a
		// Reading, and a Reading never rewrites the words above it (ADR 0002).
		const saved = sent(kamosu) as { ingredients: { text: string }[] };
		expect(saved.ingredients[1]?.text).toBe('2 tbsp Chinese sesame paste');

		// One line changed, so one Reading was set — and it carries the amount
		// and the Unit the Core worked out of the line during the save. Sending
		// the pointer alone would have cleared them, and a Component with no
		// quantity is the WHOLE of the inner recipe (ADR 0008).
		expect(readings(kamosu)).toEqual([
			{
				branch_id: 'mine',
				version_id: 'v_2',
				line_index: 1,
				amount: '2',
				unit: 'tbsp',
				// The two are exclusive, so naming a Recipe puts the Food down.
				target: null,
				lineage_id: 'l_chilli',
			},
		]);
		// Handed up only after the read-back and the Reading have landed, which
		// is three asks deep — waited for rather than counted in ticks.
		await waitFor(() =>
			expect(onSaved).toHaveBeenCalledWith(
				expect.objectContaining({ branch_id: 'mine', named: true }),
			),
		);
	});

	it('takes a line that names a recipe back to an ordinary one', async () => {
		// The save carried the pointer forward on its own, because the line was
		// not edited — so what the read-back finds is a Component, and taking it
		// back to an ordinary line is a change this screen has to send.
		const carried = {
			get_recipe: {
				...(READ_BACK.get_recipe as Record<string, unknown>),
				versions: [
					{
						...((READ_BACK.get_recipe as { versions: Record<string, unknown>[] })
							.versions[0] as Record<string, unknown>),
						readings: [
							null,
							// A Component's Reading names a Lineage and no Food:
							// the two are one slot (ADR 0008).
							{ amount: '2', unit: 'tbsp', target: null, lineage_id: 'l_chilli' },
							{ amount: null, unit: null, target: 'chilli oil', lineage_id: null },
							null,
							{ amount: '3', unit: 'tbsp', target: 'peanuts', lineage_id: null },
						],
					},
				],
			},
		} as Answers;
		const { kamosu } = renderWriting({ ...SHELF, ...READ_BACK, ...carried }, true, [
			{
				path: [1],
				lineage_id: 'l_chilli',
				held: true,
				stopped: false,
				branch_id: 'b_chilli',
				title: 'Chilli Oil',
				share: null,
				said: 'Chilli Oil',
				content: null,
				readings: null,
				measured: null,
			},
		]);

		// It opens SAYING SO, rather than looking like an ordinary line whose
		// pointer somebody is about to lose without noticing.
		const row = (
			await screen.findByRole('textbox', {
				name: 'Ingredient line 1',
			})
		).closest('li') as HTMLElement;
		expect(within(row).getByRole('button', { name: 'Names Chilli Oil' })).toBeInTheDocument();

		await fireEvent.click(within(row).getByRole('button', { name: 'Not a recipe' }));
		expect(within(row).getByRole('button', { name: 'Recipe' })).toBeInTheDocument();
		await saveThrough(/Save onto mine/);

		// The pointer is dropped and the amount is left standing. No Food takes
		// its place, because a Component never had one to put back — the target
		// and the Lineage are one slot, and it held the Lineage. The line reads
		// exactly as it always did, and what it is can be typed in the
		// corrector on the reading page.
		expect(readings(kamosu)).toEqual([
			{
				branch_id: 'mine',
				version_id: 'v_2',
				line_index: 1,
				amount: '2',
				unit: 'tbsp',
				target: null,
				lineage_id: null,
			},
		]);
	});

	it('sends nothing at all when no line names a recipe', async () => {
		// The ordinary save, which is nearly every save. A recipe that composes
		// nothing must not pay a read-back and a round of Readings for a
		// feature it does not use.
		const { kamosu } = renderWriting({ ...SHELF, ...READ_BACK });
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await saveThrough(/Save onto mine/);
		expect(readings(kamosu)).toEqual([]);
		expect(kamosu.calls.some((call) => call.operation === 'get_recipe')).toBe(false);
	});

	it('says the Version landed even when the pointer did not', async () => {
		// The save SUCCEEDED. A line that reads correctly but is not a
		// Component is exactly the failure nobody would otherwise notice, so it
		// is reported beside the save rather than instead of it.
		const { onSaved } = renderWriting({
			...SHELF,
			...READ_BACK,
			set_reading: { refuse: 'internal' },
		} as Answers);
		await nameARecipe('Ingredient line 1');
		await saveThrough(/Save onto mine/);
		// Handed up only after the read-back and the Reading have landed, which
		// is three asks deep — waited for rather than counted in ticks.
		await waitFor(() =>
			expect(onSaved).toHaveBeenCalledWith(
				expect.objectContaining({ branch_id: 'mine', collapsed: false, named: false }),
			),
		);
	});
});

// ---- pasting a whole recipe (#94) ----------------------------------------
//
// The screen seam, not the parser: what the Operation answers is the
// stand-in's to say, and what is tested here is that the screen SHOWS it
// before anything lands, splits by the boundary it was given, re-splits when
// that boundary is moved WITHOUT asking again, and says what it is about to
// replace.
//
// The parser itself is measured in Rust, against the real 86-recipe export
// (`tests/pasting_corpus.rs`).

/** A paste with Sections in BOTH blocks — the awkward case, on purpose. */
const WITH_HEADINGS = {
	read_pasted_recipe: {
		title: 'Dan Dan Noodles',
		lines: [
			{ kind: 'section', text: 'Dan Dan Sauce:' },
			{ kind: 'line', text: '2 tbsp Chinese sesame paste' },
			{ kind: 'line', text: 'chilli oil, to taste' },
			{ kind: 'section', text: 'Assemble:' },
			{ kind: 'line', text: 'Mix the sauce and pour it over the noodles.' },
		],
		boundary: 3,
		note: null,
	},
} as Answers;

/** And one with no Section at all, which is most of them. */
const NO_HEADINGS = {
	read_pasted_recipe: {
		title: null,
		lines: [
			{ kind: 'line', text: '200 g plain flour' },
			{ kind: 'line', text: '2 poignées de farine, environ' },
			{ kind: 'line', text: 'Heat the oven and butter a tin thoroughly.' },
		],
		boundary: 2,
		note: null,
	},
} as Answers;

/**
 * Open the paste sheet, put text in it, and have it read. The offer is the
 * empty recipe's card unless it is named: on a recipe that holds something it
 * is `⋯`'s "Replace with pasted text" (#175).
 */
async function pasteIn(
	text = 'anything, since the stand-in answers',
	offer = 'Paste it, Kamosu sorts it out',
) {
	await fireEvent.click(screen.getByRole('button', { name: offer }));
	const field = await screen.findByRole('textbox', { name: 'The recipe, pasted as text' });
	await fireEvent.input(field, { target: { value: text } });
	await fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
	return screen.findByRole('button', { name: 'Use it' });
}

/**
 * How many rows the sheet draws on each side of the split, read off the page
 * rather than off the answer — Sections included, since they are what moving
 * the boundary most often carries across.
 */
function pasteSides(): [number, number] {
	const headings = screen.getAllByRole('heading', { level: 3 });
	const rows = within(screen.getByRole('dialog')).getAllByRole('listitem');
	const method = headings[1] as HTMLElement;
	const below = rows.filter(
		(row) => method.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
	);
	return [rows.length - below.length, below.length];
}

/** How many times the paste was actually sent to be read. */
const reads = (kamosu: ReturnType<typeof standIn>) =>
	kamosu.calls.filter((call) => call.operation === 'read_pasted_recipe');

describe('pasting a whole recipe', () => {
	// #176: what the paste said about the recipe goes to its note, after
	// whatever the note already held, since nothing warned it would go.
	it('puts what the paste said about the recipe in its note, after the note it had', async () => {
		const withNote = {
			read_pasted_recipe: {
				...(WITH_HEADINGS.read_pasted_recipe as object),
				note: 'Suggestions de service : une salade de fruits.',
			},
		} as Answers;
		renderWriting(withNote, true, [], { ...empty(), note: 'From Grand-mère.' });
		const use = await pasteIn();
		expect(screen.getByRole('dialog')).toHaveTextContent(
			'Suggestions de service : une salade de fruits.',
		);
		await fireEvent.click(use);

		const note = screen.getByRole('textbox', { name: 'A note about this recipe' });
		expect(note).toHaveValue('From Grand-mère.\n\nSuggestions de service : une salade de fruits.');
	});

	it('becomes a title, an ingredient list and a method, headings kept as Sections', async () => {
		renderWriting(WITH_HEADINGS, true, [], empty());
		await pasteIn();
		await fireEvent.click(screen.getByRole('button', { name: 'Use it' }));

		// The title it found is on the page, in the title field.
		const title = (await screen.findByRole('textbox', { name: 'Title' })) as HTMLTextAreaElement;
		expect(title.value).toBe('Dan Dan Noodles');

		// Split at the boundary it was given: two ingredients above, one step
		// below, and a heading in each — as real Sections, not lines wearing a
		// colon.
		expect(rowFields().map((field) => field.value)).toEqual([
			'Dan Dan Sauce:',
			'2 tbsp Chinese sesame paste',
			'chilli oil, to taste',
			'Assemble:',
			'Mix the sauce and pour it over the noodles.',
		]);
		const headings = screen.getAllByRole('textbox', { name: 'Heading' });
		expect(headings.map((h) => (h as HTMLTextAreaElement).value)).toEqual([
			'Dan Dan Sauce:',
			'Assemble:',
		]);
		expect(screen.getAllByRole('textbox', { name: /^Ingredient line/ })).toHaveLength(2);
		expect(screen.getAllByRole('textbox', { name: /^Step/ })).toHaveLength(1);
	});

	it('takes a paste with no headings at all, exactly as it was pasted', async () => {
		renderWriting(NO_HEADINGS, true, [], empty());
		await pasteIn();
		await fireEvent.click(screen.getByRole('button', { name: 'Use it' }));

		// No heading anywhere, and every line unchanged — no amount lifted out
		// of `2 poignées de farine, environ`, no rewording (ADR 0002).
		expect(screen.queryAllByRole('textbox', { name: 'Heading' })).toHaveLength(0);
		expect(rowFields().map((field) => field.value)).toEqual([
			'200 g plain flour',
			'2 poignées de farine, environ',
			'Heat the oven and butter a tin thoroughly.',
		]);
	});

	it('says what it made of the paste before anything lands', async () => {
		renderWriting(WITH_HEADINGS, true, [], empty());
		await pasteIn();

		// The counts and the title are on screen, and the page underneath is
		// still empty: nothing lands until *Use it*.
		expect(screen.getByText(/2 ingredients and 1 steps/)).toBeInTheDocument();
		expect(screen.getByText(/Dan Dan Noodles/)).toBeInTheDocument();
		expect(rowFields()).toHaveLength(0);
	});

	it('re-splits when the boundary is moved, without reading a line again', async () => {
		const { kamosu } = renderWriting(WITH_HEADINGS, true, [], empty());
		await pasteIn();
		expect(reads(kamosu)).toHaveLength(1);

		// One line later: `Assemble:` was the first row of the method and is
		// now the last row of the list. Asserted on WHICH SIDE it is drawn on,
		// because the counts alone would not have moved — a Section is neither
		// an ingredient nor a step, so a count-only assertion here witnesses
		// nothing at all.
		expect(pasteSides()).toEqual([3, 2]);
		await fireEvent.click(screen.getByRole('button', { name: /^A line later/ }));
		expect(pasteSides()).toEqual([4, 1]);

		// All the way to the end: the method empties, and says so in its own
		// words rather than in the ingredients'.
		await fireEvent.click(screen.getByRole('button', { name: /^A line later/ }));
		expect(pasteSides()).toEqual([5, 0]);
		// Scoped to the sheet: the page underneath is an empty recipe, so it is
		// saying the same thing for its own reasons.
		expect(within(screen.getByRole('dialog')).getByText('No method yet.')).toBeInTheDocument();

		// And a long way, by choosing the line the method starts at:
		// back from four to two, which a screen offering only the two buttons
		// would have taken two taps to do.
		await fireEvent.click(screen.getByRole('button', { name: 'Choose the line' }));
		await fireEvent.click(
			screen.getByRole('button', {
				name: 'Start the method at: chilli oil, to taste',
			}),
		);
		expect(pasteSides()).toEqual([2, 3]);
		await fireEvent.click(screen.getByRole('button', { name: 'Use it' }));

		// Every line is still there, in the order it was pasted. Only where the
		// two lists part has moved.
		expect(rowFields().map((field) => field.value)).toEqual([
			'Dan Dan Sauce:',
			'2 tbsp Chinese sesame paste',
			'chilli oil, to taste',
			'Assemble:',
			'Mix the sauce and pour it over the noodles.',
		]);
		expect(screen.getAllByRole('textbox', { name: /^Ingredient line/ })).toHaveLength(1);
		expect(screen.getAllByRole('textbox', { name: /^Step/ })).toHaveLength(2);

		// THE WHOLE POINT: moving it never asked again.
		expect(reads(kamosu)).toHaveLength(1);
	});

	it('says what it replaces on a recipe that already holds something', async () => {
		// Reached through `⋯` rather than in the open, because pasting over a
		// recipe replaces it.
		const { kamosu } = renderWriting(WITH_HEADINGS);
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await fireEvent.click(screen.getByRole('button', { name: 'More' }));
		// Named for what it does here (#175), and the empty recipe's card is gone.
		expect(
			screen.queryByRole('button', { name: 'Paste it, Kamosu sorts it out' }),
		).not.toBeInTheDocument();
		await pasteIn(undefined, 'Replace with pasted text');

		// The three ingredients and two steps of Dan Dan Noodles, named before
		// they go.
		expect(screen.getByText(/replaces the 3 ingredients and 2 steps here/)).toBeInTheDocument();
		expect(reads(kamosu)).toHaveLength(1);
	});

	// #175: the quiet outlined button became a card with the page's one filled
	// button, and a name that says Kamosu sorts the text out.
	it('offers pasting on an empty recipe as a card saying what Kamosu does with it', async () => {
		renderWriting(WITH_HEADINGS, true, [], { ...empty(), title: 'Tuesday supper' });
		expect(
			await screen.findByRole('heading', { name: 'Have the recipe as text already?' }),
		).toBeVisible();
		expect(screen.getByText(/Kamosu sorts it into title, ingredients and method/)).toBeVisible();
		expect(screen.getByRole('button', { name: 'Paste it, Kamosu sorts it out' })).toBeVisible();
		expect(screen.getByText('or fill it in yourself below')).toBeVisible();
		// Nothing to replace, so nothing under `⋯`.
		expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
	});

	it('says the title goes too, on a recipe that is only a title', async () => {
		// `create_recipe` takes a title and nothing else, so this is the state
		// every brand-new recipe is in. The two lists are empty, so the offer
		// is still in the open — but a paste carrying its own title would
		// replace one somebody typed a moment ago, and that is a loss of its
		// own rather than part of the lists'.
		renderWriting(WITH_HEADINGS, true, [], { ...empty(), title: 'Tuesday supper' });
		await pasteIn();
		expect(screen.getByText(/also replaces the title Tuesday supper/)).toBeInTheDocument();
		expect(screen.queryByText(/ingredients and .* steps here/)).not.toBeInTheDocument();
	});

	it('says nothing about replacing anything when the recipe is empty', async () => {
		renderWriting(WITH_HEADINGS, true, [], empty());
		await pasteIn();
		expect(screen.queryByText(/replaces/)).not.toBeInTheDocument();
		expect(screen.getByText('Nothing is saved until you save.')).toBeInTheDocument();
	});

	it('saves nothing by itself — the paste fills the page and stops', async () => {
		const { kamosu } = renderWriting(WITH_HEADINGS, true, [], empty());
		await pasteIn();
		await fireEvent.click(screen.getByRole('button', { name: 'Use it' }));
		expect(kamosu.calls.some((call) => call.operation === 'save_recipe_version')).toBe(false);
		expect(kamosu.calls.some((call) => call.operation === 'create_recipe')).toBe(false);
	});

	it('says so when the paste could not be read', async () => {
		renderWriting(
			{ read_pasted_recipe: { refuse: 'bad_request', message: 'too long' } } as Answers,
			true,
			[],
			empty(),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Paste it, Kamosu sorts it out' }));
		const field = await screen.findByRole('textbox', { name: 'The recipe, pasted as text' });
		await fireEvent.input(field, { target: { value: 'something' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
		// By its text rather than by `role="alert"`: an empty recipe is already
		// showing one, since it has no title yet.
		expect(await screen.findByText('too long')).toBeInTheDocument();
	});
});

// ---- translating (#106, ADR 0006) ---------------------------------------

describe('translating a recipe', () => {
	it('is the same screen, saying what it is doing and what the save will make', async () => {
		// A translation is a recipe, so it is written where recipes are written.
		// The draft opens on the source's own words, which is what a person
		// replaces — so without the screen saying so, the only difference from
		// an ordinary edit would be the button, by which point they have
		// retyped the recipe.
		renderWriting({ ...TRANSLATED }, true, [], content(), 'fr');

		expect(await screen.findByText('Translating into French')).toBeInTheDocument();
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save the translation/ }))[0] as HTMLElement,
		);
		expect(
			await screen.findByText(
				'This makes a new recipe in French, in the same family. The original is untouched.',
			),
		).toBeInTheDocument();
	});

	it('calls start_translation with the Language, and never save_recipe_version', async () => {
		const { kamosu, onSaved } = renderWriting({ ...TRANSLATED }, true, [], content(), 'fr');

		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await saveThrough(/Save the translation/);

		const asked = kamosu.calls.map((call) => call.operation);
		expect(asked).toContain('start_translation');
		// The recipe being translated is not touched. A Version on it would be
		// an edit nobody asked for.
		expect(asked).not.toContain('save_recipe_version');

		const input = kamosu.calls.find((call) => call.operation === 'start_translation')
			?.input as Record<string, unknown>;
		expect(input.language).toBe('fr');
		expect(input.branch_id).toBe('mine');

		// It lands on a Branch of its own, and answers no offer: it declared
		// the Language it is written in, so there is nothing to put to the cook.
		expect(onSaved).toHaveBeenCalledWith({
			branch_id: 'b_fr',
			title: 'Dan Dan Noodles',
			// The new Branch's head: the Version the Translation just made.
			version_id: 'v_2',
			collapsed: false,
			copied: false,
			named: true,
			stepped: true,
			corrected: false,
			language_offer: null,
		});
	});

	it('names the Version it was translated from, though the recipe moved on since (#850)', async () => {
		const { kamosu, rerender } = renderWriting({ ...TRANSLATED }, true, [], content(), 'fr');
		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		// Somebody saves the original while this stands open, and the page
		// behind it reads the recipe again.
		await rerender({ baseVersionId: 'v_newer' });
		await saveThrough(/Save the translation/);
		const input = kamosu.calls.find((call) => call.operation === 'start_translation')?.input;
		expect(input).toMatchObject({ translates_version_id: 'v_opened' });
	});

	it('is never dressed as a fork, whoever writes the recipe being translated', async () => {
		// `start_translation` makes a Branch of the same Lineage in your own
		// Cookbook whoever writes the source, so #54's two sentences — save
		// onto this one, start my own copy — are both wrong here.
		renderWriting({ ...TRANSLATED }, false, [], content(), 'fr');

		expect(await screen.findByText('Translating into French')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Start my own copy/ })).not.toBeInTheDocument();
	});
});

describe('the Language offer a save answers', () => {
	it('hands the offered Language up, rather than dropping it', async () => {
		// The whole of #106's cause: the Core answers this on every save and
		// no production code in ui/ read it, so the offered half of ADR 0006
		// never happened for anybody using a browser.
		const { onSaved } = renderWriting({
			changed_since: changedSince(),
			save_recipe_version: {
				branch_id: 'mine',
				version_id: 'v_2',
				parent_version_id: 'v_1',
				sequence: 2,
				collapsed: false,
				copied: false,
				language: 'en',
				language_offer: 'fr',
				translates_version_id: null,
				foods_created: [],
			},
		} as Answers);

		await screen.findByRole('textbox', { name: 'Ingredient line 1' });
		await saveThrough(/Save onto mine/);

		expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ language_offer: 'fr' }));
	});
});

describe('dropping a photograph where it goes (#205)', () => {
	const picture = () => new File([new Uint8Array([1, 2, 3])], 'plate.jpg', { type: 'image/jpeg' });
	const aPdf = () => new File(['%PDF'], 'tarte.pdf', { type: 'application/pdf' });

	function drawn() {
		const photograph = vi.fn(async () => 'p_dropped');
		const kamosu = standIn({ ...SAVED });
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: content(), photograph },
		});
		return { kamosu, photograph };
	}

	it("makes a photograph dropped on the recipe's photograph the recipe's, as its button does", async () => {
		const { kamosu, photograph } = drawn();
		const hero = screen.getByLabelText('Title');
		const dataTransfer = carrying({ files: [picture()] });

		await fireEvent.dragEnter(hero, { dataTransfer });
		expect(screen.getByText('Drop to use this photograph')).toBeInTheDocument();
		expect(
			screen.getByText("It becomes the recipe's photograph when you save."),
		).toBeInTheDocument();
		// Holding it there is what lets a browser send the drop at all.
		expect(await fireEvent.dragOver(hero, { dataTransfer })).toBe(false);
		expect(await fireEvent.drop(hero, { dataTransfer })).toBe(false);
		expect(screen.queryByText('Drop to use this photograph')).not.toBeInTheDocument();
		await vi.waitFor(() => expect(photograph).toHaveBeenCalledOnce());

		await saveThrough(/Save onto mine/);
		expect(sent(kamosu)?.main_photo).toBe('p_dropped');
	});

	it('takes no photograph dropped while the save is on its way (#959)', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const photograph = vi.fn(async () => 'p_late');
		const kamosu = standIn({ ...SAVED, save_recipe_version: () => saved.answer });
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: content(), photograph },
		});
		await saveThrough(/Save onto mine/);
		await vi.waitFor(() => expect(sent(kamosu)).toBeDefined());
		await fireEvent.click(screen.getByRole('button', { name: 'Back' }));

		const dataTransfer = carrying({ files: [picture()] });
		for (const place of ['Title', 'Step 1']) {
			await fireEvent.dragEnter(screen.getByLabelText(place), { dataTransfer });
			await fireEvent.drop(screen.getByLabelText(place), { dataTransfer });
		}
		await tick();
		expect(photograph).not.toHaveBeenCalled();
	});

	it('puts a photograph dropped on a Step on that Step, and on no other', async () => {
		const { kamosu, photograph } = drawn();
		const step = screen.getByLabelText('Step 2');
		const dataTransfer = carrying({ files: [picture()] });

		await fireEvent.dragEnter(step, { dataTransfer });
		expect(screen.getByText('Drop to add it to step 2')).toBeInTheDocument();
		expect(screen.queryByText('Drop to add it to step 1')).not.toBeInTheDocument();
		await fireEvent.drop(step, { dataTransfer });
		await vi.waitFor(() => expect(photograph).toHaveBeenCalledOnce());

		await saveThrough(/Save onto mine/);
		expect((sent(kamosu)?.steps as { photo: string | null }[]).map((s) => s.photo)).toEqual([
			null,
			null,
			null,
			'p_dropped',
		]);
		expect(sent(kamosu)?.main_photo).toBeNull();
	});

	it('says before it is let go that something else does not go there, and keeps nothing', async () => {
		const { photograph } = drawn();
		const step = screen.getByLabelText('Step 1');
		const dataTransfer = carrying({ files: [aPdf()] });

		await fireEvent.dragEnter(step, { dataTransfer });
		expect(screen.getByText('Only a photograph goes here')).toBeInTheDocument();
		// Taken and refused, so the browser never opens the file in place of Kamosu.
		expect(await fireEvent.drop(step, { dataTransfer })).toBe(false);
		expect(screen.getByRole('alert')).toHaveTextContent(
			"That didn't go anywhere. A step's photograph has to be a picture.",
		);
		expect(photograph).not.toHaveBeenCalled();

		// The next thing held over it is a new try.
		await fireEvent.dragEnter(step, { dataTransfer: carrying({ files: [picture()] }) });
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it("refuses anything but a picture on the recipe's photograph, in words", async () => {
		const { photograph } = drawn();
		const hero = screen.getByLabelText('Title');
		const dataTransfer = carrying({ files: [aPdf()] });

		await fireEvent.dragEnter(hero, { dataTransfer });
		expect(screen.getByText("This doesn't go here")).toBeInTheDocument();
		expect(screen.getByText("A recipe's photograph has to be a picture.")).toBeInTheDocument();
		await fireEvent.drop(hero, { dataTransfer });
		expect(screen.getByRole('alert')).toHaveTextContent(
			"That didn't go anywhere. A recipe's photograph has to be a picture.",
		);
		expect(photograph).not.toHaveBeenCalled();
	});

	it('refuses two photographs at once, since the button takes one', async () => {
		const { photograph } = drawn();
		const step = screen.getByLabelText('Step 1');
		const dataTransfer = carrying({ files: [picture(), picture()] });
		await fireEvent.dragEnter(step, { dataTransfer });
		expect(screen.getByText('Only a photograph goes here')).toBeInTheDocument();
		await fireEvent.drop(step, { dataTransfer });
		expect(photograph).not.toHaveBeenCalled();
	});

	it('asks for a photograph where the browser cannot name the file yet, and judges it by name once dropped', async () => {
		const { photograph } = drawn();
		const step = screen.getByLabelText('Step 1');
		const dataTransfer = carrying({ files: [new File(['x'], 'plate.HEIC', { type: '' })] });
		await fireEvent.dragEnter(step, { dataTransfer });
		expect(screen.getByText('Drop a photograph for step 1')).toBeInTheDocument();
		await fireEvent.drop(step, { dataTransfer });
		await vi.waitFor(() => expect(photograph).toHaveBeenCalledOnce());

		const unknown = carrying({ files: [new File(['x'], 'notes', { type: '' })] });
		await fireEvent.dragEnter(step, { dataTransfer: unknown });
		await fireEvent.drop(step, { dataTransfer: unknown });
		expect(screen.getByRole('alert')).toBeInTheDocument();
		expect(photograph).toHaveBeenCalledOnce();
	});

	it('leaves a link held over a Step to be typed into its field', async () => {
		drawn();
		const step = screen.getByLabelText('Step 1');
		const dataTransfer = carrying({ link: 'https://example.test/a' });
		await fireEvent.dragEnter(step, { dataTransfer });
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		expect(await fireEvent.dragOver(step, { dataTransfer })).toBe(true);
	});

	it('says what the button says when the picture cannot be sent', async () => {
		const photograph = vi.fn(async () => {
			throw new Error('offline');
		});
		render(WritingTestHarness, {
			props: { client: standIn({ ...SAVED }).client, content: content(), photograph },
		});
		const hero = screen.getByLabelText('Title');
		const dataTransfer = carrying({ files: [picture()] });
		await fireEvent.dragEnter(hero, { dataTransfer });
		await fireEvent.drop(hero, { dataTransfer });
		expect(await screen.findByRole('alert')).toHaveTextContent('That picture could not be kept.');
	});
});

describe('a save a Demo refuses (#407)', () => {
	it('says so under the bar, beside the Save that was pressed, with the way to installing', async () => {
		renderWriting({
			changed_since: changedSince(),
			save_recipe_version: { refuse: 'bad_request', reason: 'demo', message: 'In English.' },
		} as Answers);

		await saveThrough(/Save onto mine/);

		// Announced once, at the top: the line at the foot says it again unannounced.
		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent(m.demo_refused());
		expect(within(said).getByRole('link', { name: m.demo_refused_install() })).toBeInTheDocument();
		const bar = screen.getByRole('button', { name: m.write_save() }).parentElement as HTMLElement;
		expect(bar.nextElementSibling).toBe(said);
		expect(screen.getAllByText(m.demo_refused_install())).toHaveLength(2);
	});
});

// ---- which ingredients a Step uses (#456) --------------------------------
//
// Option B of 25 October 2026: a button on each Step of this screen opens a
// sheet of tick boxes, and what was ticked goes to `set_step_uses` after the
// save, on the Version the save left (ADR 0054).

type Cooking = GetRecipeOutput['versions'][number]['cooking'];

/**
 * What Kamosu read on Dan Dan Noodles: the sauce Step uses the sesame paste,
 * and the assembly Step was corrected by hand to the sesame paste and the
 * peanuts, where Kamosu reads only the peanuts.
 */
const cooking = (): Cooking => ({
	steps: [
		null,
		{ uses: [1], by_hand: false, timer_seconds: null },
		null,
		{ uses: [1, 4], by_hand: true, as_read: [4], timer_seconds: null },
	],
});

function renderUses(answers: Answers = {}, props: Record<string, unknown> = {}) {
	const onSaved = vi.fn();
	const kamosu = standIn({
		...SAVED,
		set_step_uses: { step_index: 0, uses: [], by_hand: false },
		...answers,
	});
	render(WritingTestHarness, {
		props: { client: kamosu.client, content: content(), cooking: cooking(), onSaved, ...props },
	});
	return { kamosu, onSaved };
}

/** What the screen sent to `set_step_uses`, in order. */
const stepUses = (kamosu: ReturnType<typeof standIn>) =>
	kamosu.calls
		.filter((call) => call.operation === 'set_step_uses')
		.map((call) => call.input as Record<string, unknown>);

/** The tick box of one Ingredient Line, in the open sheet. */
const tickBox = (line: string) => {
	const sheet = screen.getByRole('dialog');
	return within(sheet).getByRole('checkbox', { name: new RegExp(line) });
};

describe('which ingredients a Step uses (#456)', () => {
	it('says on each Step how many lines it uses, and which were set by hand', async () => {
		renderUses();
		expect(await screen.findByRole('button', { name: 'Ingredients · 1' })).toBeInTheDocument();
		expect(
			screen.getByRole('button', { name: 'Ingredients · 2 · set by hand' }),
		).toBeInTheDocument();
		// A heading uses nothing and has no button.
		expect(screen.getAllByRole('button', { name: /^Ingredients/ })).toHaveLength(2);
	});

	it('opens a sheet of every line under its heading, ticked as the Step stands', async () => {
		renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		const sheet = screen.getByRole('dialog');
		expect(within(sheet).getByText('Step 1 · what it uses')).toBeInTheDocument();
		expect(within(sheet).getByText('Mix everything except the oil.')).toBeInTheDocument();
		// The headings are there to read, never to tick.
		expect(within(sheet).getByText('Dan Dan Sauce')).toBeInTheDocument();
		expect(within(sheet).getByText('To serve')).toBeInTheDocument();
		expect(within(sheet).getAllByRole('checkbox')).toHaveLength(3);
		expect(tickBox('sesame paste')).toHaveAttribute('aria-checked', 'true');
		expect(tickBox('chilli oil')).toHaveAttribute('aria-checked', 'false');
		// The sesame paste goes in twice, and says so.
		expect(within(tickBox('sesame paste')).getByText('Also in step 2')).toBeInTheDocument();
		expect(within(sheet).getByText(m.step_uses_note())).toBeInTheDocument();
	});

	it('sends what was ticked after the save, on the lines and Steps as saved', async () => {
		const { kamosu } = renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		// Both Steps now read as set by hand.
		expect(screen.getAllByRole('button', { name: 'Ingredients · 2 · set by hand' })).toHaveLength(
			2,
		);
		// Nothing goes before the save: the ticks travel with it.
		expect(stepUses(kamosu)).toEqual([]);

		// A line added between them moves the chilli oil down one.
		const first = screen.getByRole('textbox', { name: 'Ingredient line 1' });
		first.focus();
		await fireEvent.click(screen.getByRole('button', { name: m.write_add_line() }));
		await tick();
		await fireEvent.input(document.activeElement as HTMLTextAreaElement, {
			target: { value: '1 tsp sugar' },
		});

		// And a heading taken out of the Method moves the Step up one.
		const heading = screen.getAllByRole('textbox', { name: 'Heading' })[2] as HTMLElement;
		await fireEvent.click(
			within(heading.closest('li') as HTMLElement).getByRole('button', { name: m.write_remove() }),
		);

		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 0, uses: [1, 3] },
			]),
		);
		const asked = kamosu.calls.map((call) => call.operation);
		expect(asked.indexOf('save_recipe_version')).toBeLessThan(asked.indexOf('set_step_uses'));
	});

	it('sends nothing for ticks that are just what Kamosu reads', async () => {
		const { kamosu, onSaved } = renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		expect(screen.getByRole('button', { name: 'Ingredients · 1' })).toBeInTheDocument();
		await saveThrough(/Save onto mine/);
		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(stepUses(kamosu)).toEqual([]);
	});

	it('takes a correction away when its ticks are put back to what Kamosu reads', async () => {
		const { kamosu } = renderUses();
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Ingredients · 2 · set by hand' }),
		);
		expect(tickBox('peanuts')).toHaveAttribute('aria-checked', 'true');
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_put_back() }));
		// Back to the peanuts alone, beside Step 1's sesame paste.
		expect(screen.getAllByRole('button', { name: 'Ingredients · 1' })).toHaveLength(2);
		expect(screen.queryByRole('button', { name: /set by hand/ })).not.toBeInTheDocument();
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 3, uses: null },
			]),
		);
	});

	it('ticking exactly what Kamosu reads on a corrected Step takes the correction away too', async () => {
		const { kamosu } = renderUses();
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Ingredients · 2 · set by hand' }),
		);
		await fireEvent.click(tickBox('sesame paste'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 3, uses: null },
			]),
		);
	});

	it('sends an empty list for a Step that adds nothing', async () => {
		const { kamosu } = renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('sesame paste'));
		expect(screen.getByText(m.step_uses_nothing())).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		expect(
			screen.getByRole('button', { name: 'Ingredients · none · set by hand' }),
		).toBeInTheDocument();
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 1, uses: [] },
			]),
		);
	});

	it('greys a Step whose words changed, which the save reads again, and sends nothing for it', async () => {
		const { kamosu, onSaved } = renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		await fireEvent.input(screen.getByRole('textbox', { name: 'Step 1' }), {
			target: { value: 'Mix everything, oil and all.' },
		});
		expect(screen.getByRole('button', { name: m.write_step_uses_changed() })).toBeDisabled();
		await saveThrough(/Save onto mine/);
		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(stepUses(kamosu)).toEqual([]);
	});

	it('greys a Step written in this edit, which Kamosu has not read yet', async () => {
		renderUses();
		const step = await screen.findByRole('textbox', { name: 'Step 2' });
		step.focus();
		await fireEvent.click(screen.getByRole('button', { name: m.write_add_step() }));
		await tick();
		await fireEvent.input(document.activeElement as HTMLTextAreaElement, {
			target: { value: 'Serve.' },
		});
		expect(screen.getByRole('button', { name: m.write_step_uses_new() })).toBeDisabled();
	});

	it('goes on to the next Step from the sheet', async () => {
		const { kamosu } = renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_next({ number: 2 }) }));
		expect(
			within(screen.getByRole('dialog')).getByText('Step 2 · what it uses'),
		).toBeInTheDocument();
		// The last Step has nowhere to go on to.
		expect(screen.queryByRole('button', { name: /Then step/ })).not.toBeInTheDocument();
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: m.step_uses_cancel() }),
		);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 1, uses: [1, 2] },
			]),
		);
	});

	it('keeps nothing ticked in a sheet that was cancelled', async () => {
		renderUses();
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: m.step_uses_cancel() }),
		);
		expect(screen.getByRole('button', { name: 'Ingredients · 1' })).toBeInTheDocument();
	});

	it('offers nothing while translating, where every Step is other words', async () => {
		renderUses({}, { translatingInto: 'fr' });
		await screen.findByRole('textbox', { name: 'Step 1' });
		expect(screen.queryByRole('button', { name: /^Ingredients/ })).not.toBeInTheDocument();
	});

	it('holds the lines still until the ticks counted in them are sent (#959)', async () => {
		const ticked = heldBack<Answered<'set_step_uses'>>();
		const { kamosu, onSaved } = renderUses({ set_step_uses: () => ticked.answer });
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		const line = screen.getByRole('textbox', { name: 'Ingredient line 1' });
		expect(isInert(line)).toBe(false);
		await saveThrough(/Save onto mine/);
		await waitFor(() => expect(stepUses(kamosu)).toHaveLength(1));

		// The Version has landed, and the ticks have not.
		expect(isInert(line)).toBe(true);
		expect(isInert(screen.getByRole('button', { name: m.write_add_line() }))).toBe(true);
		expect(onSaved).not.toHaveBeenCalled();
		ticked.release({ step_index: 0, uses: [], by_hand: false });
		await waitFor(() => expect(onSaved).toHaveBeenCalled());
	});

	it('leaves no sheet open that could change the draft while it is saved (#959)', async () => {
		renderUses();
		// Tab reaches Save from behind a sheet, though a finger does not.
		const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		const openers = [
			() => fireEvent.click(screen.getByRole('button', { name: 'Ingredients · 1' })),
			() => fireEvent.click(screen.getAllByRole('button', { name: m.write_line_recipe() })[0]!),
			async () => {
				await fireEvent.click(screen.getByRole('button', { name: m.write_paste_more() }));
				await fireEvent.click(screen.getByRole('button', { name: m.write_paste_replace() }));
			},
		];
		for (const open of openers) {
			await open();
			expect(screen.getAllByRole('dialog')).toHaveLength(1);
			await save();
			expect(screen.getByRole('dialog', { name: m.write_will_save() })).toBeInTheDocument();
			expect(screen.getAllByRole('dialog')).toHaveLength(1);
			await fireEvent.click(screen.getByRole('button', { name: m.write_back() }));
			expect(screen.queryByRole('dialog')).toBeNull();
		}
	});

	it('says the Version landed even when the ticks did not', async () => {
		const { onSaved } = renderUses({ set_step_uses: { refuse: 'internal' } } as Answers);
		await fireEvent.click(await screen.findByRole('button', { name: 'Ingredients · 1' }));
		await fireEvent.click(tickBox('chilli oil'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(onSaved).toHaveBeenCalledWith(
				expect.objectContaining({ branch_id: 'mine', named: true, stepped: false }),
			),
		);
	});
});

describe('which ingredients a Step uses, as the lines change in the same edit (#456)', () => {
	it('does not count a line emptied here, and Done on what is shown changes nothing', async () => {
		const { kamosu, onSaved } = renderUses();
		await fireEvent.input(await screen.findByRole('textbox', { name: 'Ingredient line 1' }), {
			target: { value: '' },
		});
		// Step 1 used the sesame paste alone. The corrected Step named it
		// too, so the save will read that one again.
		await fireEvent.click(screen.getByRole('button', { name: 'Ingredients · none' }));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		expect(screen.getByRole('button', { name: 'Ingredients · none' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: m.write_step_uses_changed() })).toBeEnabled();
		await saveThrough(/Save onto mine/);
		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(stepUses(kamosu)).toEqual([]);
	});

	it('sends a correction again where the save would drop it for a line changed here', async () => {
		const { kamosu } = renderUses();
		await fireEvent.input(await screen.findByRole('textbox', { name: 'Ingredient line 3' }), {
			target: { value: '4 tbsp peanuts (finely chopped)' },
		});
		await fireEvent.click(screen.getByRole('button', { name: m.write_step_uses_changed() }));
		expect(tickBox('peanuts')).toHaveAttribute('aria-checked', 'true');
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		expect(
			screen.getByRole('button', { name: 'Ingredients · 2 · set by hand' }),
		).toBeInTheDocument();
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 3, uses: [1, 4] },
			]),
		);
	});

	it('sends what was ticked where the lines changed, even if it is what Kamosu read before', async () => {
		const { kamosu } = renderUses();
		// A line added: what Kamosu reads of the Step may change with it.
		const last = await screen.findByRole('textbox', { name: 'Ingredient line 3' });
		last.focus();
		await fireEvent.click(screen.getByRole('button', { name: m.write_add_line() }));
		await tick();
		await fireEvent.input(document.activeElement as HTMLTextAreaElement, {
			target: { value: 'sesame seeds' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Ingredients · 2 · set by hand' }));
		await fireEvent.click(tickBox('sesame paste'));
		await fireEvent.click(screen.getByRole('button', { name: m.step_uses_done() }));
		await saveThrough(/Save onto mine/);
		await waitFor(() =>
			expect(stepUses(kamosu)).toEqual([
				{ branch_id: 'mine', version_id: 'v_2', step_index: 3, uses: [4] },
			]),
		);
	});
});

describe('a photograph still on its way (#852)', () => {
	/** An upload each test lands, or fails, when it says so. */
	function slowly() {
		const uploads: { land: (name: string) => void; fail: () => void }[] = [];
		const photograph = () =>
			new Promise<string>((land, no) => {
				uploads.push({ land, fail: () => no(new Error('no network')) });
			});
		const kamosu = standIn(SAVED);
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: content(), photograph },
		});
		return { kamosu, uploads };
	}
	const choose = (input: Element | null | undefined) =>
		fireEvent.change(input as HTMLInputElement, {
			target: { files: [new File(['x'], 'pan.jpg', { type: 'image/jpeg' })] },
		});
	const mainInput = () => document.querySelector('input[type="file"]');
	const stepInput = (name: string) =>
		screen.getByRole('textbox', { name }).closest('li')?.querySelector('input[type="file"]');
	const held = () => screen.queryAllByRole('button', { name: 'Adding the photo…' });

	it('holds both Save buttons, saying why, and saves the recipe with it once it lands', async () => {
		const { kamosu, uploads } = slowly();
		await choose(mainInput());

		await waitFor(() => expect(held()).toHaveLength(2));
		for (const button of held()) {
			expect(button).toBeDisabled();
			expect(button).toHaveAttribute('aria-busy', 'true');
		}
		expect(screen.queryByRole('button', { name: 'Save onto mine' })).toBeNull();

		uploads[0]?.land('p_landed');
		await waitFor(() => expect(held()).toHaveLength(0));
		await saveThrough(/^Save onto mine$/);
		await waitFor(() => expect(sent(kamosu)?.main_photo).toBe('p_landed'));
	});

	it("waits for a Step's as well, and for no Step that was taken out", async () => {
		slowly();
		await choose(stepInput('Step 2'));
		await waitFor(() => expect(held()).toHaveLength(2));
		const row = screen.getByRole('textbox', { name: 'Step 2' }).closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
		expect(held()).toHaveLength(0);
	});

	it('says by Save that it did not arrive, before the editor can close', async () => {
		const { uploads } = slowly();
		await choose(stepInput('Step 2'));
		uploads[0]?.fail();
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'That picture could not be kept. Choose it again, or save without it.',
		);
		expect(held()).toHaveLength(0);
	});

	it("keeps saying one did not arrive while another place's is chosen, and drops it with its Step", async () => {
		const { uploads } = slowly();
		await choose(stepInput('Step 2'));
		uploads[0]?.fail();
		await screen.findByRole('alert');
		await choose(mainInput());
		uploads[1]?.land('p_main');
		await waitFor(() => expect(held()).toHaveLength(0));
		expect(screen.getByRole('alert')).toHaveTextContent('That picture could not be kept');
		const row = screen.getByRole('textbox', { name: 'Step 2' }).closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('keeps the picture chosen last, whichever lands last', async () => {
		const { kamosu, uploads } = slowly();
		await choose(mainInput());
		await choose(mainInput());
		uploads[1]?.land('p_second');
		await waitFor(() => expect(held()).toHaveLength(0));
		uploads[0]?.land('p_first');
		await tick();
		await saveThrough(/^Save onto mine$/);
		await waitFor(() => expect(sent(kamosu)?.main_photo).toBe('p_second'));
	});

	it('stops waiting for one taken off before it landed', async () => {
		const { kamosu, uploads } = slowly();
		await choose(mainInput());
		await fireEvent.click(await screen.findByRole('button', { name: 'Remove the photograph' }));
		expect(held()).toHaveLength(0);
		uploads[0]?.land('p_late');
		await tick();
		await saveThrough(/^Save onto mine$/);
		await waitFor(() => expect(sent(kamosu)).toBeDefined());
		expect(sent(kamosu)?.main_photo).toBeNull();
	});
});

describe('a recipe that changed while it was being edited (#852)', () => {
	const NEWER = {
		note: 'Use the big pan',
		cook_time_minutes: 100,
		ingredients: [
			...content().ingredients.slice(0, 4),
			{ kind: 'ingredient' as const, text: '5 tbsp peanuts' },
			{ kind: 'ingredient' as const, text: '1 bunch coriander' },
		],
		steps: content().steps.map((row, index) => (index === 1 ? { ...row, photo: 'p_new' } : row)),
	};
	const moved = {
		changed_since: changedSince(content(), NEWER),
		get_person: { person_id: 'p_1', name: 'Stéphane', is_operator: false },
	} as Answers;
	const panel = () =>
		screen.findByRole('dialog', { name: 'This recipe changed while you were editing' });

	function draw(answers: Answers = moved, writes = true) {
		const onStartAgain = vi.fn();
		const onSaved = vi.fn();
		const kamosu = standIn({ ...SAVED, ...answers });
		render(WritingTestHarness, {
			props: { client: kamosu.client, content: content(), writes, onStartAgain, onSaved },
		});
		return { kamosu, onStartAgain, onSaved };
	}

	it('stops the save, says who saved it and shows each change', async () => {
		const { kamosu } = draw();
		await saveThrough(/^Save onto mine$/);
		const shown = within(await panel());

		expect(shown.getByText(/^Hélène saved it on 21 Sept 2026/)).toBeInTheDocument();
		const rows = shown.getAllByRole('listitem').map((row) => row.textContent?.replace(/\s+/g, ' '));
		expect(rows).toHaveLength(5);
		expect(
			shown.getByText('Hélène’s changes leave the recipe. They stay in the History.'),
		).toBeInTheDocument();
		expect(rows[0]).toContain('3 tbsp peanuts (finely chopped)');
		expect(rows[0]).toContain('5 tbsp peanuts');
		expect(rows[1]).toMatch(/Ingredient · added.*1 bunch coriander/);
		expect(rows[2]).toMatch(/Step 1.*Photo added/);
		expect(rows[3]).toMatch(/Cook time.*15 min.*1 h 40 min/);
		expect(rows[4]).toMatch(/note.*added.*Use the big pan/);
		expect(sent(kamosu)).toBeUndefined();
		expect(kamosu.calls.find((call) => call.operation === 'changed_since')?.input).toEqual({
			branch_id: 'mine',
			version_id: 'v_opened',
		});
	});

	it('names nobody where several saved it since, and says one change of one', async () => {
		const many = changedSince(content(), NEWER);
		draw({
			...moved,
			changed_since: { ...many, newest_save: { ...many.newest_save, alone: false } },
		} as Answers);
		await saveThrough(/^Save onto mine$/);
		expect(await screen.findByText(/^These changes leave the recipe/)).toBeInTheDocument();
		cleanup();

		draw({ ...moved, changed_since: changedSince(content(), { note: 'One' }) } as Answers);
		await saveThrough(/^Save onto mine$/);
		expect(await screen.findByText(/^That change leaves the recipe/)).toBeInTheDocument();
	});

	it('keeps mine: saves the draft, still from the Version it was opened on', async () => {
		const { kamosu, onSaved } = draw();
		await saveThrough(/^Save onto mine$/);
		await fireEvent.click(within(await panel()).getByRole('button', { name: 'Keep my version' }));
		await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
		// Named as the base, the older Version is what stops the save folding
		// the other change out of the History (#536).
		expect(sent(kamosu)).toMatchObject({ base_version_id: 'v_opened', note: null });
	});

	it('asks again where the recipe moved once more while it was being asked', async () => {
		let asked = 0;
		const { kamosu } = draw({
			...moved,
			changed_since: () =>
				changedSince(content(), { note: `Note ${(asked += 1)}` }, { head: `v_${asked}` }),
		} as Answers);
		await saveThrough(/^Save onto mine$/);
		await fireEvent.click(within(await panel()).getByRole('button', { name: 'Keep my version' }));
		expect(await screen.findByText('Note 2')).toBeInTheDocument();
		expect(sent(kamosu)).toBeUndefined();
	});

	it('hands up the newer recipe to start again from, and saves nothing', async () => {
		const { kamosu, onStartAgain } = draw();
		await saveThrough(/^Save onto mine$/);
		const shown = within(await panel());
		expect(shown.getByText('What you typed here is lost.')).toBeInTheDocument();
		await fireEvent.click(shown.getByRole('button', { name: 'Start again from the newer one' }));
		expect(onStartAgain).toHaveBeenCalledOnce();
		expect(onStartAgain.mock.calls[0]?.[0].mine.head_version_id).toBe('v_newer');
		expect(sent(kamosu)).toBeUndefined();
	});

	it('goes back to editing with everything typed still there', async () => {
		draw();
		await fireEvent.input(await screen.findByRole('textbox', { name: 'Title' }), {
			target: { value: 'My noodles' },
		});
		await saveThrough(/^Save onto mine$/);
		await fireEvent.click(within(await panel()).getByRole('button', { name: 'Back to editing' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('My noodles');
	});

	it('asks the same of a save that makes a Copy', async () => {
		const { kamosu } = draw(moved, false);
		await saveThrough(/^Start my own copy$/);
		const shown = within(await panel());
		expect(
			shown.getByText('Your copy is made without these changes. Hélène’s recipe keeps them.'),
		).toBeInTheDocument();
		expect(sent(kamosu)).toBeUndefined();
		await fireEvent.click(shown.getByRole('button', { name: 'Start my copy from my version' }));
		await waitFor(() => expect(sent(kamosu)).toBeDefined());
	});

	it('asks the same of a variation, before it is started', async () => {
		const { kamosu } = draw();
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: 'Save onto mine' }))[0] as HTMLElement,
		);
		await fireEvent.click(await screen.findByRole('radio', { name: /As a variation beside it/ }));
		await fireEvent.input(screen.getByRole('textbox', { name: 'Call the variation' }), {
			target: { value: 'Mild' },
		});
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Start the variation' }),
		);
		expect(
			within(await panel()).getByRole('button', { name: 'Start the variation from my version' }),
		).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('start_variation');
	});

	it('says "you" of a save of your own', async () => {
		const mine = changedSince(content(), NEWER);
		draw({
			...moved,
			changed_since: {
				...mine,
				newest_save: { ...mine.newest_save, hand_id: 'p_1', hand_name: 'Stéphane' },
			},
		} as Answers);
		await saveThrough(/^Save onto mine$/);
		expect(
			within(await panel()).getByText(/^You saved it on another device on 21 Sept 2026/),
		).toBeInTheDocument();
	});

	it('says nothing of a change the cook wrote in too, and asks nothing once all are', async () => {
		const { kamosu } = draw({
			...moved,
			changed_since: changedSince(content(), {
				note: 'Use the big pan',
				cook_time_minutes: 100,
			}),
		} as Answers);
		await saveThrough(/^Save onto mine$/);
		await fireEvent.click(within(await panel()).getByRole('button', { name: 'Back to editing' }));
		const note = screen.getByRole('textbox', { name: 'A note about this recipe' });
		await fireEvent.input(note, { target: { value: 'Use the big pan' } });
		await saveThrough(/^Save onto mine$/);
		const left = within(await panel()).getAllByRole('listitem');
		expect(left).toHaveLength(1);
		expect(left[0]).toHaveTextContent(/Cook time/);
		expect(sent(kamosu)).toBeUndefined();
		cleanup();

		// All of it, as after a save that landed with its answer lost.
		const same = draw({
			...moved,
			changed_since: changedSince({ title: 'x' }, content()),
		} as Answers);
		await saveThrough(/^Save onto mine$/);
		await waitFor(() => expect(sent(same.kamosu)).toBeDefined());
	});

	it('keeps the caret in the panel, not on the Save behind it', async () => {
		draw();
		const save = (await screen.findAllByRole('button', { name: /^Save onto mine$|^Save$/ }))[0];
		(save as HTMLElement).focus();
		await saveThrough(/^Save onto mine$/);
		const shown = await panel();
		await new Promise((done) => setTimeout(done, 60));
		expect(shown).toContainElement(document.activeElement as HTMLElement);
	});

	it('saves where Kamosu has no record of the Version it was opened on', async () => {
		const { kamosu } = draw({ changed_since: { refuse: 'bad_request' } } as Answers);
		await saveThrough(/^Save onto mine$/);
		await waitFor(() => expect(sent(kamosu)).toBeDefined());
	});
});

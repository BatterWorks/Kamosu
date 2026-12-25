/**
 * The screen-seam test: an older Version opened as a recipe page (#211),
 * against a stand-in Kamosu. The answers below are checked against the
 * Catalogue before the screen sees them.
 */

import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import type { ChangedSinceOutput } from '#lib/api/catalogue.js';
import OlderVersionTestHarness from './OlderVersionTestHarness.svelte';
import { m } from '#lib/paraglide/messages.js';
import { setOff } from '../../../../testing/navigating.svelte';
import { goesOn, saidThere } from '../../../../testing/gone-on';
import { heldBack } from '../../../../testing/held-back';
import { cookbookLabel, recipeAnswer } from '../../../../testing/recipes';

type Side = ChangedSinceOutput['mine'];
type Lines = Side['content']['ingredients'];
type Steps = Side['content']['steps'];

const NOW: Lines = [
	{ kind: 'ingredient', text: '1 cup potato starch' },
	{ kind: 'ingredient', text: '¼ cup honey' },
	{ kind: 'ingredient', text: '1 Tbsp sesame oil' },
];
const THEN: Lines = [
	{ kind: 'ingredient', text: '¾ cup potato starch' },
	{ kind: 'ingredient', text: '¼ cup honey' },
	{ kind: 'ingredient', text: '1 Tbsp rice vinegar' },
];
const STEPS_NOW: Steps = [
	{ kind: 'step', text: 'Coat the chicken and rest it 30 minutes.', photo: 'p_coat' },
	{ kind: 'step', text: 'Deep fry at 175 C until golden.', photo: null },
];
const STEPS_THEN: Steps = [
	{ kind: 'step', text: 'Coat the chicken.', photo: null },
	{ kind: 'step', text: 'Deep fry at 175 C until golden.', photo: null },
];

const side = (version_id: string, ingredients: Lines, steps: Steps): Side => ({
	branch_id: 'b_1',
	cookbook: cookbookLabel('c_1', ['Stéphane']),
	name: null,
	mine: true,
	arrived: false,
	hand_id: 'p_stephane',
	hand_name: 'Stéphane',
	language: 'en',
	head_version_id: version_id,
	content: {
		title: 'Korean Fried Chicken',
		yield: { amount: '4', noun: 'servings' },
		prep_time_minutes: 20,
		cook_time_minutes: 30,
		note: null,
		main_photo: null,
		nutrition: null,
		source: null,
		ingredients,
		steps,
	},
	readings: ingredients.map(() => null),
	measured: { ingredients: ingredients.map(() => null), steps: steps.map(() => null) },
	components: [],
});

const line = (text: string, index: number) => ({ kind: 'ingredient', text, index });
const step = (text: string, index: number) => ({ kind: 'step', text, index });
const field = (value: unknown) => ({ same: true, mine: value, theirs: value });

/** One Branch at two moments: a line changed, one taken out, one written since. */
function compared(over: Partial<ChangedSinceOutput> = {}): ChangedSinceOutput {
	return {
		lineage_id: 'l_1',
		branch_point_version_id: 'v_then',
		version: {
			version_id: 'v_then',
			sequence: 1,
			name: 'Less sweet',
			change_note: null,
			created_at: '2026-08-14T10:00:00Z',
			hand_id: 'p_stephane',
			hand_name: 'Stéphane',
			newest: false,
			folded: false,
		},
		newest_save: {
			hand_id: 'p_stephane',
			hand_name: 'Stéphane',
			created_at: '2026-10-10T10:00:00Z',
			alone: true,
		},
		cooking: { steps: STEPS_NOW.map(() => null) },
		writes: true,
		keeping_needs_name: true,
		mine: side('v_now', NOW, STEPS_NOW),
		theirs: side('v_then', THEN, STEPS_THEN),
		ingredients: [
			{
				kind: 'ingredient',
				state: 'changed',
				from_branch_point: true,
				place: { mine: 0, theirs: 0 },
				mine: line('1 cup potato starch', 0),
				theirs: line('¾ cup potato starch', 0),
			},
			{
				kind: 'ingredient',
				state: 'same',
				from_branch_point: true,
				place: { mine: 1, theirs: 1 },
				mine: line('¼ cup honey', 1),
				theirs: line('¼ cup honey', 1),
			},
			{
				kind: 'ingredient',
				state: 'only-theirs',
				from_branch_point: true,
				place: { mine: 2, theirs: 2 },
				mine: null,
				theirs: line('1 Tbsp rice vinegar', 2),
			},
			{
				kind: 'ingredient',
				state: 'only-mine',
				from_branch_point: false,
				place: { mine: 3, theirs: 3 },
				mine: line('1 Tbsp sesame oil', 2),
				theirs: null,
			},
		],
		steps: [
			{
				kind: 'step',
				state: 'changed',
				from_branch_point: true,
				place: { mine: 0, theirs: 0 },
				mine: step('Coat the chicken and rest it 30 minutes.', 0),
				theirs: step('Coat the chicken.', 0),
			},
			{
				kind: 'step',
				state: 'same',
				from_branch_point: true,
				place: { mine: 1, theirs: 1 },
				mine: step('Deep fry at 175 C until golden.', 1),
				theirs: step('Deep fry at 175 C until golden.', 1),
			},
		],
		fields: {
			title: field('Korean Fried Chicken'),
			yield: field({ amount: '4', noun: 'servings' }),
			prep_time_minutes: field(20),
			cook_time_minutes: field(30),
			source: field(null),
			note: field(null),
			nutrition: field(null),
			main_photo: field(null),
		},
		...over,
	};
}

/** A cooking of this dish, pinned to one Version. */
const attempt = (version_id: string) => ({
	id: 'at_1',
	lineage_id: 'l_1',
	person_id: 'p_stephane',
	version_id,
	current_step_index: 0,
	ticked_ingredients: [],
	ticked_rests: [],
	cooking_yield: null,
	note: null,
	rating: null,
	finished_at: null,
	resumable: true,
	created_at: '2026-10-10T00:00:00Z',
	last_action_at: '2026-10-10T00:00:00Z',
	as_cooked: null,
	photographs: [],
});

/** What a save answers. */
const SAVED = {
	branch_id: 'b_1',
	version_id: 'v_next',
	parent_version_id: 'v_now',
	sequence: 3,
	copied: false,
	collapsed: false,
	language: 'en',
	language_offer: null,
	translates_version_id: null,
};

/** Who is reading: not the cook who saved this Version, unless a test says so. */
const READER = { person_id: 'p_camille', name: 'Camille', is_operator: false };

function renderOlder(answers: Answers = {}) {
	const went: string[] = [];
	const kamosu = standIn({ changed_since: compared(), get_person: READER, ...answers });
	render(OlderVersionTestHarness, {
		props: {
			client: kamosu.client,
			branchId: 'b_1',
			versionId: 'v_then',
			navigate: async (to: string) => void went.push(to),
		},
	});
	return { kamosu, went };
}

/** The row a line sits in, to read its caption and its panel. */
const rowOf = (text: string) => screen.getByText(text).closest('li')!;

describe('an older Version, opened as a recipe page (#211)', () => {
	it('is the Version whole, and says plainly that it is an older one', async () => {
		const { kamosu } = renderOlder();

		expect(
			await screen.findByRole('heading', { level: 1, name: 'Korean Fried Chicken' }),
		).toBeInTheDocument();
		expect(kamosu.calls.find((call) => call.operation === 'changed_since')?.input).toEqual({
			branch_id: 'b_1',
			version_id: 'v_then',
		});

		// The bar that follows the reader down the page, its way back full size (#652).
		expect(screen.getByText('An older version')).toBeInTheDocument();
		expect(screen.getByText('Saved 14 Aug 2026')).toBeInTheDocument();
		const back = screen.getByRole('link', { name: 'The recipe now' });
		expect(back).toHaveAttribute('href', '/recipes/b_1');
		expect(back).toHaveClass('second-button');
		expect(screen.getByText('Saved by Stéphane · “Less sweet”')).toBeInTheDocument();

		// Its own words, not the recipe's.
		expect(screen.getByText('¾ cup potato starch')).toBeInTheDocument();
		expect(screen.getByText('¼ cup honey')).toBeInTheDocument();
		expect(screen.getByText('Coat the chicken.')).toBeInTheDocument();
		// What is different in the recipe now, in one sentence (#652, V8).
		expect(screen.getByText('Different in the recipe now:').closest('p')).toHaveTextContent(
			'Different in the recipe now: 3 ingredients and 1 step.',
		);
		expect(screen.getByText('Each one is marked below.')).toBeInTheDocument();
	});

	it('marks a changed line in place, and unfolds what the recipe says now', async () => {
		renderOlder();
		const starch = within(
			await screen.findByText('¾ cup potato starch').then(() => rowOf('¾ cup potato starch')),
		);
		// What the recipe says now, under the line it replaced (#652).
		expect(starch.getByText('Now: 1 cup potato starch')).toBeInTheDocument();
		expect(starch.queryByText('1 cup potato starch')).toBeNull();

		await fireEvent.click(starch.getByText('¾ cup potato starch'));
		expect(starch.getByText('The recipe now')).toBeInTheDocument();
		expect(starch.getByText('1 cup potato starch')).toBeInTheDocument();
		expect(
			starch.getByRole('button', { name: 'Write this line back into the recipe' }),
		).toBeInTheDocument();
	});

	it('shows a line added since as a Ghost: struck through, where the recipe has it', async () => {
		renderOlder();
		await screen.findByText('¾ cup potato starch');
		// The caption carries the line, dashed and not struck through (#652).
		const added = screen.getByText('Added since: 1 Tbsp sesame oil');
		const oil = within(added.closest('li')!);
		expect(added.closest('li')).toHaveClass('mark-added');
		expect(screen.queryByText('1 Tbsp sesame oil')).toBeNull();

		await fireEvent.click(added);
		expect(
			oil.getByText('This line was written after this version was saved.'),
		).toBeInTheDocument();
		expect(
			oil.getByRole('button', { name: 'Take it out of the recipe again' }),
		).toBeInTheDocument();
	});

	it('marks a line taken out since, which this Version still has', async () => {
		renderOlder();
		await screen.findByText('¾ cup potato starch');
		const vinegar = within(rowOf('1 Tbsp rice vinegar'));
		expect(vinegar.getByText('taken out since')).toBeInTheDocument();
		expect(rowOf('1 Tbsp rice vinegar')).toHaveClass('mark-diff');

		await fireEvent.click(vinegar.getByText('1 Tbsp rice vinegar'));
		expect(
			vinegar.getByText('This line was taken out after this version was saved.'),
		).toBeInTheDocument();
		expect(
			vinegar.getByRole('button', { name: 'Put this line back into the recipe' }),
		).toBeInTheDocument();
	});

	it('marks a single value the recipe now holds differently', async () => {
		const answer = compared();
		answer.theirs.content.yield = { amount: '2', noun: 'servings' };
		answer.fields.yield = {
			same: false,
			mine: { amount: '4', noun: 'servings' },
			theirs: { amount: '2', noun: 'servings' },
		};
		renderOlder({ changed_since: answer });
		expect(await screen.findByText('Yield now: 4 servings')).toBeInTheDocument();
	});

	it('puts the marks away and brings them back', async () => {
		renderOlder();
		await fireEvent.click(await screen.findByRole('button', { name: 'Hide the marks' }));
		expect(screen.getByText('The marks are hidden.')).toBeInTheDocument();
		expect(screen.queryByText(/^Now: /)).toBeNull();
		expect(screen.queryByText('1 Tbsp sesame oil')).toBeNull();
		expect(screen.getByText('1 Tbsp rice vinegar')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Show the marks' }));
		expect(screen.getAllByText(/^Now: /)).toHaveLength(2);
	});

	it('leaves to the recipe as it stands everything that is the recipe’s', async () => {
		renderOlder();
		await screen.findByText('¾ cup potato starch');
		for (const gone of ['Tags', 'Related recipes', 'Cooked'])
			expect(screen.queryByRole('heading', { name: gone })).toBeNull();
		for (const gone of [
			'Edit this recipe',
			'Translate this recipe',
			'Share',
			'Print this recipe',
			'Shopping list',
			'More',
			'Delete this recipe',
			'Change',
		])
			expect(screen.queryByRole('button', { name: gone })).toBeNull();
		expect(screen.queryByRole('link', { name: 'Share this recipe' })).toBeNull();

		// The bar holds the way back, and the History is among this Version's
		// four acts, after cooking it (#649, #652).
		expect(screen.getByRole('link', { name: 'The recipe now' })).toHaveAttribute(
			'href',
			'/recipes/b_1',
		);
		const older = screen.getByRole('link', { name: 'See all versions' });
		expect(older).toHaveAttribute('href', '/recipes/b_1/thread');
		const cook = screen.getByRole('button', { name: 'Cook this version' });
		const ingredients = screen.getByRole('heading', { name: /ingredients/i });
		expect(cook.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(
			older.compareDocumentPosition(ingredients) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(screen.queryByRole('link', { name: 'The recipe as it stands' })).toBeNull();
	});

	it('cooks from this Version: the Attempt is pinned to it', async () => {
		const { kamosu, went } = renderOlder({ start_attempt: attempt('v_then') });
		await fireEvent.click(await screen.findByRole('button', { name: 'Cook this version' }));
		await expect.poll(() => went).toEqual(['/cook/b_1']);
		expect(kamosu.calls.find((call) => call.operation === 'start_attempt')?.input).toEqual({
			branch_id: 'b_1',
			version_id: 'v_then',
		});
	});

	it('says so and stays where a cooking from another Version is already under way', async () => {
		const { went } = renderOlder({ start_attempt: attempt('v_now') });
		await fireEvent.click(await screen.findByRole('button', { name: 'Cook this version' }));
		expect(await screen.findByRole('alert')).toHaveTextContent(/already under way/);
		expect(screen.getByRole('link', { name: 'Open that cooking' })).toHaveAttribute(
			'href',
			'/cook/b_1',
		);
		expect(went).toEqual([]);
	});

	it('draws a Step moved since in this Version’s order, and says where it is now (#337)', async () => {
		const [coat, fry] = ['Coat the chicken.', 'Deep fry at 175 C until golden.'];
		const answer = compared();
		answer.mine.content.steps = [fry, coat].map((text) => ({ kind: 'step', text, photo: null }));
		answer.theirs.content.steps = [coat, fry].map((text) => ({ kind: 'step', text, photo: null }));
		answer.mine.measured.steps = [null, null];
		answer.steps = [
			{
				kind: 'step',
				state: 'moved',
				from_branch_point: true,
				place: { mine: 0, theirs: 1 },
				mine: step(fry, 0),
				theirs: step(fry, 1),
			},
			{
				kind: 'step',
				state: 'same',
				from_branch_point: true,
				place: { mine: 1, theirs: 0 },
				mine: step(coat, 1),
				theirs: step(coat, 0),
			},
		];
		renderOlder({ changed_since: answer, edit_recipe: { ...SAVED, foods_created: [] } });

		const moved = (await screen.findByText(fry)).closest('li')!;
		expect(moved).toHaveTextContent('step 1 in the recipe now');
		const method = moved.closest('ol')!;
		expect(method.textContent!.indexOf(coat)).toBeLessThan(method.textContent!.indexOf(fry));

		await fireEvent.click(screen.getByText(fry));
		expect(
			screen.getByText(
				'The words are the same now. Only the place differs: step 1 in the recipe now.',
			),
		).toBeInTheDocument();
		expect(within(moved).queryAllByRole('button')).toHaveLength(1);
	});

	it('puts a Step back with the Photograph it had', async () => {
		const answer = compared();
		answer.theirs.content.steps = [
			...STEPS_THEN,
			{ kind: 'step', text: 'Rest it.', photo: 'p_rest' },
		];
		answer.theirs.measured.steps = [null, null, null];
		answer.steps.push({
			kind: 'step',
			state: 'only-theirs',
			from_branch_point: true,
			place: { mine: answer.steps.length, theirs: answer.steps.length },
			mine: null,
			theirs: step('Rest it.', 2),
		});
		const { kamosu } = renderOlder({
			changed_since: answer,
			edit_recipe: { ...SAVED, foods_created: [] },
		});
		await fireEvent.click(await screen.findByText('Rest it.'));
		await fireEvent.click(
			screen.getByRole('button', { name: 'Put this line back into the recipe' }),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
		);
		await screen.findByText('Saved. The recipe has those lines now.');
		expect(kamosu.calls.find((call) => call.operation === 'edit_recipe')?.input).toMatchObject({
			steps: [STEPS_NOW[0], STEPS_NOW[1], { kind: 'step', text: 'Rest it.', photo: 'p_rest' }],
		});
	});

	it('writes a line back into the recipe as an ordinary Version, once it is saved', async () => {
		const { kamosu } = renderOlder({ edit_recipe: { ...SAVED, foods_created: [] } });
		await screen.findByText('¾ cup potato starch');

		// The starch as it was, the vinegar back, the sesame oil out, and the
		// first Step as it was.
		await fireEvent.click(screen.getByText('¾ cup potato starch'));
		await fireEvent.click(
			screen.getByRole('button', { name: 'Write this line back into the recipe' }),
		);
		await fireEvent.click(screen.getByText('1 Tbsp rice vinegar'));
		await fireEvent.click(
			screen.getByRole('button', { name: 'Put this line back into the recipe' }),
		);
		await fireEvent.click(screen.getByText('Added since: 1 Tbsp sesame oil'));
		await fireEvent.click(screen.getByRole('button', { name: 'Take it out of the recipe again' }));
		await fireEvent.click(screen.getByText('Coat the chicken.'));
		await fireEvent.click(
			within(rowOf('Coat the chicken.')).getByRole('button', {
				name: 'Write this line back into the recipe',
			}),
		);

		// Nothing is saved yet, and each row says what a save will do.
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('edit_recipe');
		expect(
			within(rowOf('1 Tbsp sesame oil')).getByText('leaving the recipe when you save'),
		).toBeInTheDocument();
		expect(
			screen.getByText('4 lines from this version are set to go into the recipe. Not saved.'),
		).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		const sheet = within(await screen.findByRole('dialog'));
		expect(sheet.getByRole('textbox')).toHaveValue(
			'Put back ¾ cup potato starch, 1 Tbsp rice vinegar and the step that starts “Coat the chicken.” from the version of 14 Aug 2026. Took out 1 Tbsp sesame oil, as in the version of 14 Aug 2026.',
		);
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));

		expect(await screen.findByText('Saved. The recipe has those lines now.')).toBeInTheDocument();
		const saved = kamosu.calls.find((call) => call.operation === 'edit_recipe')?.input;
		expect(saved).toMatchObject({
			branch_id: 'b_1',
			ingredients: [
				{ kind: 'ingredient', text: '¾ cup potato starch' },
				{ kind: 'ingredient', text: '¼ cup honey' },
				{ kind: 'ingredient', text: '1 Tbsp rice vinegar' },
			],
			// The Step is the recipe's own, reworded: it keeps its Photograph.
			steps: [
				{ kind: 'step', text: 'Coat the chicken.', photo: 'p_coat' },
				{ kind: 'step', text: 'Deep fry at 175 C until golden.', photo: null },
			],
		});
		// Read just before the save, and again once the recipe has moved.
		expect(kamosu.calls.filter((call) => call.operation === 'changed_since')).toHaveLength(3);
	});

	it('keeps a change made elsewhere since the page opened, and asks before replacing one (#928)', async () => {
		const { kamosu } = renderOlder({ edit_recipe: { ...SAVED, foods_created: [] } });
		const save = async () => {
			await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
			await fireEvent.click(
				within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
			);
		};
		const sent = () => kamosu.calls.filter((call) => call.operation === 'edit_recipe');
		await fireEvent.click(await screen.findByText('Coat the chicken.'));
		await fireEvent.click(
			screen.getByRole('button', { name: 'Write this line back into the recipe' }),
		);

		// Another device rewords the honey, and the very Step chosen here.
		const newer = compared();
		newer.mine = side(
			'v_newer',
			[NOW[0]!, { kind: 'ingredient', text: '½ cup honey' }, NOW[2]!],
			[{ kind: 'step', text: 'Coat it and rest it overnight.', photo: 'p_night' }, STEPS_NOW[1]!],
		);
		newer.ingredients[1] = {
			...newer.ingredients[1]!,
			state: 'changed',
			mine: line('½ cup honey', 1),
		};
		newer.steps[0] = { ...newer.steps[0]!, mine: step('Coat it and rest it overnight.', 0) };
		kamosu.answer('changed_since', newer);
		await save();

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The recipe changed, so nothing is saved yet.',
		);
		expect(sent()).toHaveLength(0);
		expect(rowOf('Coat the chicken.')).toHaveTextContent('Coat it and rest it overnight.');

		await save();
		await screen.findByText('Saved. The recipe has those lines now.');
		expect(sent()[0]?.input).toMatchObject({
			base_version_id: 'v_newer',
			ingredients: [NOW[0], { kind: 'ingredient', text: '½ cup honey' }, NOW[2]],
			steps: [{ kind: 'step', text: 'Coat the chicken.', photo: 'p_night' }, STEPS_NOW[1]],
		});
	});

	it('offers nothing back on a recipe the reader does not write', async () => {
		renderOlder({ changed_since: compared({ writes: false }) });
		await fireEvent.click(await screen.findByText('¾ cup potato starch'));
		expect(screen.getByText('1 cup potato starch')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /into the recipe/ })).toBeNull();
	});

	it('puts the Version back as the recipe once the sheet is confirmed (#354)', async () => {
		const { kamosu, went } = renderOlder({ put_back_version: { ...SAVED, version_id: 'v_then' } });
		await fireEvent.click(await screen.findByRole('button', { name: 'Put this version back' }));
		const sheet = within(await screen.findByRole('dialog'));
		expect(sheet.getByText(/The History keeps every version/)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('put_back_version');
		await fireEvent.click(sheet.getByRole('button', { name: 'Put it back' }));
		await expect.poll(() => went).toEqual(['/recipes/b_1']);
		expect(kamosu.calls.find((call) => call.operation === 'put_back_version')?.input).toEqual({
			branch_id: 'b_1',
			version_id: 'v_then',
		});
	});

	it('starts a named variation from this Version (#354)', async () => {
		const { kamosu, went } = renderOlder({
			start_variation: recipeAnswer({ branch_id: 'b_variation' }),
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Start a variation from it' }));
		const sheet = within(await screen.findByRole('dialog'));
		const start = sheet.getByRole('button', { name: 'Start the variation' });
		expect(start).toBeDisabled();
		await fireEvent.input(sheet.getByRole('textbox'), { target: { value: '  As it was  ' } });
		await fireEvent.click(start);
		await expect.poll(() => went).toEqual(['/recipes/b_variation']);
		expect(kamosu.calls.find((call) => call.operation === 'start_variation')?.input).toEqual({
			branch_id: 'b_1',
			name: 'As it was',
			version_id: 'v_then',
		});
	});

	it('offers its writer the two acts, and nobody else either of them (#354)', async () => {
		renderOlder({ changed_since: compared({ writes: false }) });
		await screen.findByText('¾ cup potato starch');
		expect(screen.queryByRole('button', { name: 'Put this version back' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Start a variation from it' })).toBeNull();
		expect(
			screen.getByRole('button', { name: 'Keep this version as your own copy' }),
		).toBeInTheDocument();
	});

	it('gives its writer no copy to keep (#354)', async () => {
		renderOlder();
		await screen.findByRole('button', { name: 'Put this version back' });
		expect(screen.queryByRole('button', { name: 'Keep this version as your own copy' })).toBeNull();
	});

	it('keeps the Version as a reader’s own copy, saying whose stays as it is (#354)', async () => {
		const { kamosu, went } = renderOlder({
			changed_since: compared({ writes: false, keeping_needs_name: false }),
			keep_version_as_copy: recipeAnswer({ branch_id: 'b_mine' }),
		});
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Keep this version as your own copy' }),
		);
		const sheet = within(await screen.findByRole('dialog'));
		expect(sheet.getByText(/Stéphane’s stays as it is/)).toBeInTheDocument();
		expect(sheet.queryByRole('textbox')).toBeNull();
		await fireEvent.click(sheet.getByRole('button', { name: 'Keep my own copy' }));
		await expect.poll(() => went).toEqual(['/recipes/b_mine']);
		expect(kamosu.calls.find((call) => call.operation === 'keep_version_as_copy')?.input).toEqual({
			branch_id: 'b_1',
			version_id: 'v_then',
		});
	});

	it('asks a reader who has their own copy already to name this one (#354)', async () => {
		const { kamosu } = renderOlder({
			changed_since: compared({ writes: false, keeping_needs_name: true }),
			keep_version_as_copy: recipeAnswer({ branch_id: 'b_mine' }),
		});
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Keep this version as your own copy' }),
		);
		const sheet = within(await screen.findByRole('dialog'));
		expect(sheet.getByText(/You already have your own Korean Fried Chicken/)).toBeInTheDocument();
		await fireEvent.input(sheet.getByRole('textbox'), { target: { value: 'Stéphane’s' } });
		await fireEvent.click(sheet.getByRole('button', { name: 'Keep my own copy' }));
		await expect
			.poll(() => kamosu.calls.find((call) => call.operation === 'keep_version_as_copy')?.input)
			.toEqual({ branch_id: 'b_1', version_id: 'v_then', name: 'Stéphane’s' });
	});

	it('says what the Core refused and stays open (#354)', async () => {
		const { went } = renderOlder({ put_back_version: { refuse: 'bad_request' } });
		await fireEvent.click(await screen.findByRole('button', { name: 'Put this version back' }));
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.click(sheet.getByRole('button', { name: 'Put it back' }));
		expect(await sheet.findByRole('alert')).toBeInTheDocument();
		expect(went).toEqual([]);
	});

	it('sends the newest Version’s address to the recipe, which is what it is', async () => {
		const answer = compared();
		answer.version.newest = true;
		const { went } = renderOlder({ changed_since: answer });
		await expect.poll(() => went).toEqual(['/recipes/b_1']);
		expect(screen.queryByText('An older version')).toBeNull();
	});

	it('says so when the Version cannot be read', async () => {
		renderOlder({ changed_since: { refuse: 'not_found' } });
		expect(await screen.findByRole('alert')).toHaveTextContent('This version could not be read.');
	});
});

describe('what is different in the recipe now, on an older version (#652)', () => {
	/** The audit's case: the last save changed the photo and nothing else. */
	function onlyThePhoto(): ChangedSinceOutput {
		const answer = compared();
		answer.ingredients = answer.ingredients
			.filter((row) => row.state === 'same')
			.map((row) => ({ ...row }));
		answer.steps = answer.steps.filter((row) => row.state === 'same');
		answer.mine.content.main_photo = 'p_cake';
		answer.fields.main_photo = { same: false, mine: 'p_cake', theirs: null };
		return answer;
	}

	it('says only the photo is different, and shows the two side by side', async () => {
		renderOlder({ changed_since: onlyThePhoto() });
		expect(
			(await screen.findByText('Different in the recipe now:')).closest('p'),
		).toHaveTextContent('Different in the recipe now: the photo.');
		expect(screen.getByText('Every ingredient and step is the same as here.')).toBeInTheDocument();
		const now = screen.getByText('The recipe now', { selector: 'figcaption' }).closest('figure');
		expect(now?.querySelector('img')).toHaveAttribute('src', '/api/photographs/p_cake/card');
		expect(screen.getByText('This version', { selector: 'figcaption' })).toBeInTheDocument();
		// Nothing is marked on the page, so there are no marks to hide.
		expect(screen.queryByRole('button', { name: /the marks/ })).toBeNull();
	});

	it('lists every value that is different, as a sentence', async () => {
		const answer = compared();
		answer.fields.yield = { same: false, mine: { amount: '4', noun: 'servings' }, theirs: null };
		answer.fields.note = { same: false, mine: 'Rest it longer.', theirs: null };
		renderOlder({ changed_since: answer });
		expect(
			(await screen.findByText('Different in the recipe now:')).closest('p'),
		).toHaveTextContent(
			'Different in the recipe now: 3 ingredients, 1 step, how much it makes and the note.',
		);
	});

	it('says so when nothing is different', async () => {
		const answer = onlyThePhoto();
		answer.fields.main_photo = { same: true, mine: null, theirs: null };
		answer.mine.content.main_photo = null;
		renderOlder({ changed_since: answer });
		expect(
			await screen.findByText(
				'Nothing is different: this version reads exactly as the recipe now.',
			),
		).toBeInTheDocument();
	});

	it('counts a heading of the list, and a Step whose photograph alone changed', async () => {
		const answer = onlyThePhoto();
		answer.fields.main_photo = { same: true, mine: null, theirs: null };
		answer.mine.content.main_photo = null;
		answer.ingredients = [
			...answer.ingredients,
			{
				kind: 'section',
				state: 'changed',
				from_branch_point: true,
				place: { mine: 3, theirs: 3 },
				mine: { kind: 'section', text: 'For the glaze', index: 3 },
				theirs: { kind: 'section', text: 'Glaze', index: 3 },
			},
		];
		// The Step both have, word for word, with a photograph only the recipe has now.
		answer.mine.content.steps = answer.mine.content.steps.map((each, index) =>
			index === 1 ? { ...each, photo: 'p_fry' } : each,
		);
		renderOlder({ changed_since: answer });
		expect(
			(await screen.findByText('Different in the recipe now:')).closest('p'),
		).toHaveTextContent('Different in the recipe now: 1 ingredient and 1 step.');
	});

	it('draws no page for a Version a later save took the place of (#852)', async () => {
		const then = compared();
		renderOlder({ changed_since: { ...then, version: { ...then.version, folded: true } } });
		await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
		expect(screen.queryByRole('button', { name: 'Put this version back' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Cook this version' })).toBeNull();
	});

	it('says you saved it, where you did', async () => {
		renderOlder({ get_person: { person_id: 'p_stephane', name: 'Stéphane', is_operator: false } });
		expect(await screen.findByText('Saved by you · “Less sweet”')).toBeInTheDocument();
	});

	it('draws no main button: cooking it is one of four acts of one weight', async () => {
		renderOlder();
		const cook = await screen.findByRole('button', { name: 'Cook this version' });
		expect(document.querySelector('.main-button')).toBeNull();
		for (const act of [
			cook,
			screen.getByRole('button', { name: 'Put this version back' }),
			screen.getByRole('button', { name: 'Start a variation from it' }),
			screen.getByRole('link', { name: 'See all versions' }),
		])
			expect(act).toHaveClass('second-button');
	});
});

/**
 * No link leads from one older Version to another, but the browser's history
 * does, and the route keeps the screen it has (#940).
 */
describe('going straight from one older version to another (#940)', () => {
	const EARLIER_THEN: Lines = [
		{ kind: 'ingredient', text: '½ cup potato starch' },
		NOW[1]!,
		THEN[2]!,
	];

	/** The Version gone to: the same rows, its starch another amount. */
	function earlier(): ChangedSinceOutput {
		const answer = compared();
		answer.version = { ...answer.version, version_id: 'v_earlier', name: 'First try' };
		answer.theirs = side('v_earlier', EARLIER_THEN, STEPS_THEN);
		answer.ingredients[0] = {
			...answer.ingredients[0]!,
			theirs: line('½ cup potato starch', 0),
		};
		return answer;
	}

	/** The page on `v_then`, and the way to another Version of the recipe. */
	function onThePage(answers: Answers = {}) {
		const went: string[] = [];
		const kamosu = standIn({
			changed_since: ({ version_id }) => (version_id === 'v_earlier' ? earlier() : compared()),
			get_person: READER,
			...answers,
		});
		const props = {
			client: kamosu.client,
			branchId: 'b_1',
			versionId: 'v_then',
			navigate: async (to: string) => void went.push(to),
		};
		const { rerender, unmount } = render(OlderVersionTestHarness, { props });
		return {
			kamosu,
			went,
			goTo: (versionId: string) => rerender({ ...props, versionId }),
			leave: unmount,
		};
	}

	/** Whatever a late answer sets off has happened once this is over. */
	const settled = async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await tick();
	};

	const writeBack = async (text: string) => {
		await fireEvent.click(await screen.findByText(text));
		await fireEvent.click(
			within(rowOf(text)).getByRole('button', { name: 'Write this line back into the recipe' }),
		);
	};
	const openTheSheet = async () => {
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		return within(await screen.findByRole('dialog'));
	};
	const UNSAVED = 'One line from this version is set to go into the recipe. Not saved.';

	it('closes the save sheet, leaves the chosen lines behind, and marks as on a fresh opening', async () => {
		const { goTo } = onThePage();
		await fireEvent.click(await screen.findByText('1 Tbsp rice vinegar'));
		await writeBack('Coat the chicken.');
		await openTheSheet();

		await goTo('v_earlier');
		await screen.findByText('½ cup potato starch');

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByText(UNSAVED)).toBeNull();
		// No row is unfolded, and each says what the recipe has now.
		expect(screen.queryByRole('button', { name: /into the recipe/ })).toBeNull();
		expect(rowOf('½ cup potato starch')).toHaveTextContent('Now: 1 cup potato starch');
		expect(rowOf('1 Tbsp rice vinegar')).toHaveTextContent('taken out since');

		// Nor does either wait on the way back.
		await goTo('v_then');
		await screen.findByText('¾ cup potato starch');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByText(UNSAVED)).toBeNull();
	});

	it.each([
		['landed', { ...SAVED, foods_created: [] }],
		['failed', { refuse: 'internal', message: 'Kamosu could not be reached.' }],
	] as const)('says nothing there of a save that %s late', async (_, answer) => {
		const save = heldBack<Answered<'edit_recipe'>>();
		const { kamosu, goTo } = onThePage({ edit_recipe: () => save.answer });
		await writeBack('Coat the chicken.');
		const sheet = await openTheSheet();
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));
		const sent = () => kamosu.calls.filter((call) => call.operation === 'edit_recipe');
		await expect.poll(() => sent().length).toBe(1);

		await goTo('v_earlier');
		await writeBack('½ cup potato starch');
		const here = await openTheSheet();
		await fireEvent.input(here.getByRole('textbox'), { target: { value: 'Less starch.' } });

		save.release(answer as Answered<'edit_recipe'>);
		await settled();

		// The save was the first Version's, and went to the recipe whole.
		expect(sent()).toHaveLength(1);
		expect(sent()[0]?.input).toMatchObject({
			branch_id: 'b_1',
			steps: [{ kind: 'step', text: 'Coat the chicken.', photo: 'p_coat' }, STEPS_NOW[1]],
		});
		expect(here.getByRole('textbox')).toHaveValue('Less starch.');
		expect(here.getByRole('button', { name: 'Save a Version' })).toBeEnabled();
		expect(screen.getByText(UNSAVED)).toBeInTheDocument();
		expect(screen.queryByText('Saved. The recipe has those lines now.')).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('words a save by the version its lines are from, wherever the page is by then', async () => {
		const read = heldBack<Answered<'changed_since'>>();
		const next = heldBack<Answered<'changed_since'>>();
		let opened = false;
		const { kamosu, goTo } = onThePage({
			changed_since: ({ version_id }) => {
				if (version_id === 'v_earlier') return next.answer;
				if (opened) return read.answer;
				opened = true;
				return compared();
			},
			edit_recipe: { ...SAVED, foods_created: [] },
		});
		await writeBack('Coat the chicken.');
		const sheet = await openTheSheet();
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));

		// Gone before the save has read the recipe as it stands.
		await goTo('v_earlier');
		read.release(compared());
		await settled();

		const sent = kamosu.calls.find((call) => call.operation === 'edit_recipe');
		expect(sent?.input).toMatchObject({
			change_note:
				'Put back the step that starts “Coat the chicken.” from the version of 14 Aug 2026.',
		});
	});

	it('keeps the page where the recipe cannot be read again after a late save', async () => {
		const save = heldBack<Answered<'edit_recipe'>>();
		let landed = false;
		const { goTo } = onThePage({
			changed_since: ({ version_id }) =>
				landed ? { refuse: 'internal' } : version_id === 'v_earlier' ? earlier() : compared(),
			edit_recipe: () => save.answer,
		});
		await writeBack('Coat the chicken.');
		const sheet = await openTheSheet();
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));
		await settled();
		await goTo('v_earlier');
		await writeBack('½ cup potato starch');

		landed = true;
		save.release({ ...SAVED, foods_created: [] });
		await settled();

		expect(screen.getByText(UNSAVED)).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows nothing of the last version while the next is read, nor that it could not be', async () => {
		const next = heldBack<Answered<'changed_since'>>();
		const { goTo } = onThePage({
			changed_since: ({ version_id }) =>
				version_id === 'v_earlier'
					? next.answer
					: version_id === 'v_gone'
						? { refuse: 'not_found' }
						: compared(),
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Put this version back' }));
		await screen.findByRole('dialog');

		await goTo('v_earlier');
		// Its acts would be done to the Version nobody has seen yet.
		expect(screen.queryByText('¾ cup potato starch')).toBeNull();
		expect(screen.queryByRole('dialog')).toBeNull();
		next.release(earlier());
		await screen.findByText('½ cup potato starch');
		expect(screen.queryByRole('dialog')).toBeNull();

		await goTo('v_gone');
		expect(await screen.findByRole('alert')).toHaveTextContent('This version could not be read.');
		await goTo('v_then');
		expect(await screen.findByText('¾ cup potato starch')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('folds an open line when the recipe is read again under it', async () => {
		const save = heldBack<Answered<'edit_recipe'>>();
		let landed = false;
		const { goTo } = onThePage({
			changed_since: ({ version_id }) => {
				if (version_id !== 'v_earlier') return compared();
				const answer = earlier();
				// The save took the honey out, so the vinegar's row moves up a place.
				if (landed) answer.ingredients.splice(1, 1);
				return answer;
			},
			edit_recipe: () => save.answer,
		});
		await writeBack('Coat the chicken.');
		const sheet = await openTheSheet();
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));
		await settled();
		await goTo('v_earlier');
		await fireEvent.click(await screen.findByText('1 Tbsp rice vinegar'));
		expect(screen.getByText('What happened')).toBeInTheDocument();

		landed = true;
		save.release({ ...SAVED, foods_created: [] });
		await settled();

		expect(screen.queryByText('What happened')).toBeNull();
	});

	it('numbers its Steps from one when the recipe is read again under it (#972)', async () => {
		onThePage({ edit_recipe: { ...SAVED, foods_created: [] } });
		await writeBack('Coat the chicken.');
		const numbers = () =>
			['Coat the chicken.', 'Deep fry at 175 C until golden.'].map((text) =>
				rowOf(text).querySelector('.w-6')?.textContent?.trim(),
			);
		expect(numbers()).toEqual(['1', '2']);
		const sheet = await openTheSheet();
		await fireEvent.click(sheet.getByRole('button', { name: 'Save a Version' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await settled();
		expect(numbers()).toEqual(['1', '2']);
	});

	it('opens no cooking once the reader has left the page', async () => {
		const cooking = heldBack<Answered<'start_attempt'>>();
		const { went, leave } = onThePage({ start_attempt: () => cooking.answer });
		await fireEvent.click(await screen.findByRole('button', { name: 'Cook this version' }));
		leave();
		cooking.release(attempt('v_then'));
		await settled();
		expect(went).toEqual([]);
	});

	it('stays there when a version put back, or a cooking, answers late', async () => {
		const back = heldBack<Answered<'put_back_version'>>();
		const cooking = heldBack<Answered<'start_attempt'>>();
		const { kamosu, went, goTo } = onThePage({
			put_back_version: () => back.answer,
			start_attempt: () => cooking.answer,
		});
		const asked = (operation: string) =>
			kamosu.calls.filter((call) => call.operation === operation).length;
		await fireEvent.click(await screen.findByRole('button', { name: 'Cook this version' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Put this version back' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Put it back' }),
		);
		await goTo('v_earlier');
		await screen.findByText('½ cup potato starch');
		const reads = asked('changed_since');

		back.release({ ...SAVED, version_id: 'v_then' });
		cooking.release(attempt('v_then'));
		await settled();

		expect(went).toEqual([]);
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.getByRole('button', { name: 'Cook this version' })).toBeEnabled();
		// The recipe has moved, so what is different in it now is read again.
		expect(asked('changed_since')).toBe(reads + 1);
	});
});

describe('an act on an older version refused once the reader has gone (#945)', () => {
	const asked = (kamosu: ReturnType<typeof standIn>, operation: string) =>
		waitFor(() => expect(kamosu.calls.some((call) => call.operation === operation)).toBe(true));

	it('says a version that was not put back, naming the recipe', async () => {
		const back = heldBack<Answered<'put_back_version'>>();
		const { kamosu } = renderOlder({ put_back_version: () => back.answer });
		await fireEvent.click(await screen.findByRole('button', { name: 'Put this version back' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Put it back' }));
		await asked(kamosu, 'put_back_version');

		goesOn();
		back.release({ refuse: 'internal', message: 'The disk is full.' });
		expect(
			await saidThere('The older version of Korean Fried Chicken was not put back'),
		).toHaveTextContent('The disk is full.');
	});

	it('says a variation that was not made', async () => {
		const started = heldBack<Answered<'start_variation'>>();
		const { kamosu } = renderOlder({ start_variation: () => started.answer });
		await fireEvent.click(await screen.findByRole('button', { name: 'Start a variation from it' }));
		const sheet = within(await screen.findByRole('dialog'));
		await fireEvent.input(sheet.getByRole('textbox'), { target: { value: 'As it was' } });
		await fireEvent.click(sheet.getByRole('button', { name: 'Start the variation' }));
		await asked(kamosu, 'start_variation');

		goesOn();
		started.release({ refuse: 'internal', message: 'The disk is full.' });
		expect(
			await saidThere('The variation of Korean Fried Chicken was not started'),
		).toHaveTextContent('The disk is full.');
	});

	it('says a copy that was not made', async () => {
		const kept = heldBack<Answered<'keep_version_as_copy'>>();
		const { kamosu } = renderOlder({
			changed_since: compared({ writes: false, keeping_needs_name: false }),
			keep_version_as_copy: () => kept.answer,
		});
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Keep this version as your own copy' }),
		);
		await fireEvent.click(await screen.findByRole('button', { name: 'Keep my own copy' }));
		await asked(kamosu, 'keep_version_as_copy');

		goesOn();
		kept.release({ refuse: 'internal', message: 'The disk is full.' });
		expect(await saidThere('Your copy of Korean Fried Chicken was not made')).toHaveTextContent(
			'The disk is full.',
		);
	});

	it('says lines that were not written back', async () => {
		const saved = heldBack<Answered<'edit_recipe'>>();
		const { kamosu } = renderOlder({ edit_recipe: () => saved.answer });
		await fireEvent.click(await screen.findByText('Coat the chicken.'));
		await fireEvent.click(
			screen.getByRole('button', { name: 'Write this line back into the recipe' }),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
		);
		await asked(kamosu, 'edit_recipe');

		goesOn();
		saved.release({ refuse: 'internal', message: 'The disk is full.' });
		expect(await saidThere('Your changes were not kept in Korean Fried Chicken')).toHaveTextContent(
			'That could not be saved.',
		);
	});

	it.each(['refused', 'stopped because the recipe changed'])(
		'says lines %s while the next page is still being fetched',
		async (how) => {
			const saved = heldBack<Answered<'edit_recipe'>>();
			const read = heldBack<Answered<'changed_since'>>();
			const { kamosu } = renderOlder({ edit_recipe: () => saved.answer });
			await fireEvent.click(await screen.findByText('Coat the chicken.'));
			await fireEvent.click(
				screen.getByRole('button', { name: 'Write this line back into the recipe' }),
			);
			if (how !== 'refused') kamosu.answer('changed_since', () => read.answer);
			await fireEvent.click(screen.getByRole('button', { name: 'Save a Version' }));
			await fireEvent.click(
				within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save a Version' }),
			);
			if (how === 'refused') await asked(kamosu, 'edit_recipe');

			setOff('/recipes/b_1/versions/v_then', '/cooked');
			if (how === 'refused') saved.release({ refuse: 'internal', message: 'The disk is full.' });
			else {
				const newer = compared();
				newer.mine = side('v_newer', NOW, [
					{ kind: 'step', text: 'Coat it and rest it overnight.', photo: null },
					STEPS_NOW[1]!,
				]);
				newer.steps[0] = { ...newer.steps[0]!, mine: step('Coat it and rest it overnight.', 0) };
				read.release(newer);
			}
			await new Promise((resolve) => setTimeout(resolve, 20));
			goesOn();
			expect(
				await saidThere('Your changes were not kept in Korean Fried Chicken'),
			).toHaveTextContent(
				how === 'refused' ? 'That could not be saved.' : m.divergence_recipe_changed(),
			);
		},
	);
});

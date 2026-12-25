/**
 * An act that is refused after the cook has gone to another recipe (#945). The
 * refusal used to be written into the piece of the page that asked, which was
 * gone by then, so nobody read it, and a refused save took the words written
 * with it. It is said on a card at the top of whatever page is open, naming the
 * recipe it is about, and nothing is said on the next recipe as its own.
 */

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/svelte';
import type { Answered, Answers } from '#lib/api/stand-in.js';
import type { GetShoppingListOutput, Operations } from '#lib/api/catalogue.js';
import { noteAdded } from '#lib/adding/added.js';
import { putMistakeAway, wentWrong } from '#lib/mistake.svelte.js';
import { noteAmount, noteTakenOff } from '#lib/listed-amounts.js';
import { m } from '#lib/paraglide/messages.js';
import { sessionBegan, signedOutHere } from '#lib/offline/library.svelte.js';
import { arrived, setOff } from '../../../testing/navigating.svelte';
import { heldBack } from '../../../testing/held-back';
import { changedSince } from '../../../testing/changed-since';
import { went } from '../../../testing/navigation';
import { PROMOTED, diaryEntry, searchEntry, threadVersion } from '../../../testing/recipes';
import {
	AT_WORK,
	FIRST,
	FIRST_RECIPE,
	NO_LINK,
	SECOND,
	cookedDifferently,
	inMore,
	keepTheChanges,
	onTheFirst,
	press,
	saveTheEdit,
	settle,
	tag,
	thread,
} from './two-recipes';

/** The cook has pressed a link whose page is still being fetched: this one is still drawn. */
const setsOffFor = (path: string) => setOff(`/recipes/${FIRST}`, path);

/** The card about an act of the first recipe, by what it is called. */
const card = (name: string) => screen.findByRole('alert', { name });
const noCard = (name: string) => expect(screen.queryByRole('alert', { name })).toBeNull();
const onTheCard = async (name: string, button: string) =>
	fireEvent.click(within(await card(name)).getByRole('button', { name: button }));

const NOT_SAVED = 'Miso Soup was not saved';
const REFUSED = { refuse: 'internal', message: 'The disk is full.' } as const;

/** Write a new title on the first recipe's edit screen, and press Save. */
async function saveATitle(title: string, does?: string) {
	await fireEvent.input(await screen.findByDisplayValue('Miso Soup'), {
		target: { value: title },
	});
	await saveTheEdit(does);
}

/** A title saved on the first recipe, whose answer is held back until the cook is on the next. */
async function aSaveRefusedOnTheNext() {
	const saved = heldBack<Answered<'save_recipe_version'>>();
	const page = await onTheFirst({ save_recipe_version: () => saved.answer });
	await inMore('Edit this recipe');
	await saveATitle('Miso Soup with clams');
	await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
	await page.walkOn();
	await page.land();
	saved.release(REFUSED);
	await card(NOT_SAVED);
	return page;
}

/** Miso Soup naming another recipe on a line, which a save sends after its Version. */
const LINKED = {
	...FIRST_RECIPE,
	versions: FIRST_RECIPE.versions.map((version) => ({
		...version,
		content: {
			...version.content,
			ingredients: [{ kind: 'ingredient' as const, text: '1 l dashi' }],
		},
		readings: [{ amount: '1', unit: 'l', target: null, lineage_id: 'l_dashi' }],
		measured: { ...version.measured, ingredients: [null] },
		components: [
			{
				path: [0],
				lineage_id: 'l_dashi',
				title: 'Dashi',
				held: true,
				stopped: false,
				branch_id: 'b_dashi',
				share: 1,
				said: 'Dashi',
				content: null,
				readings: null,
				measured: null,
			},
		],
	})),
} as unknown as typeof FIRST_RECIPE;

describe('a save refused once the cook has gone to another recipe (#945)', () => {
	it('is said on the next one, naming its recipe, and gives the words back', async () => {
		const page = await aSaveRefusedOnTheNext();
		expect(await card(NOT_SAVED)).toHaveTextContent(
			'The disk is full. What you wrote is still here.',
		);
		expect(screen.getByRole('heading', { name: 'Tteokbokki' })).toBeInTheDocument();
		// The only thing said: the next recipe says nothing of its own.
		expect(screen.getAllByRole('alert')).toHaveLength(1);

		went.mockClear();
		await onTheCard(NOT_SAVED, 'Open my changes');
		expect(went).toHaveBeenCalledWith(`/recipes/${FIRST}`);
		await page.walkBack({ writing: true });
		expect(await screen.findByDisplayValue('Miso Soup with clams')).toBeInTheDocument();
		// Said where it was pressed, as it is to a cook who stayed, and no more on the card.
		expect(screen.getAllByText('The disk is full.')[0]).toBeInTheDocument();
		noCard(NOT_SAVED);

		// And the words can be saved from there, onto the recipe they were written on.
		page.kamosu.answer('save_recipe_version', { ...PROMOTED, foods_created: [] });
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
		expect(page.sent()[1]?.input).toMatchObject({
			branch_id: FIRST,
			base_version_id: 'v_1',
			title: 'Miso Soup with clams',
		});
	});

	it('gives back every kind of thing written, and its rows can still be added to', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await screen.findByDisplayValue('Miso Soup');
		await fireEvent.click(screen.getByRole('button', { name: m.write_add_line() }));
		const lines = () =>
			screen.getAllByRole<HTMLTextAreaElement>('textbox', { name: /ingredient/i });
		await fireEvent.input(lines().at(-1)!, { target: { value: '300 g clams' } });
		const written = lines().map((line) => line.value);
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await page.goElsewhere();
		saved.release(REFUSED);

		await onTheCard(NOT_SAVED, 'Open my changes');
		await page.walkBack({ writing: true });
		await screen.findByDisplayValue('300 g clams');
		expect(lines().map((line) => line.value)).toEqual(written);
		await fireEvent.click(screen.getByRole('button', { name: m.write_add_line() }));
		expect(lines()).toHaveLength(written.length + 1);
	});

	it('waits while the cook is writing on the next one, and is said after', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await page.walkOn();
		await page.land();
		await inMore('Edit this recipe');
		const title = await screen.findByDisplayValue('Tteokbokki');
		saved.release(REFUSED);
		await settle();
		noCard(NOT_SAVED);
		expect(title).toBeInTheDocument();

		await press('Cancel');
		await card(NOT_SAVED);
	});

	it.each([
		['a page that is no recipe’s', 'goElsewhere'],
		['the same recipe, its edit screen closed', undefined],
	] as const)('is said on %s', async (_, go) => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		if (go) await page[go]();
		else {
			await press(m.write_back());
			await press('Cancel');
		}
		saved.release(REFUSED);

		await onTheCard(NOT_SAVED, 'Open my changes');
		if (go) await page.walkBack({ writing: true });
		expect(await screen.findByDisplayValue('Miso Soup with clams')).toBeInTheDocument();
	});

	it('is not said on a card to a cook who stayed', async () => {
		await onTheFirst({ save_recipe_version: REFUSED });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		expect((await screen.findAllByText('The disk is full.'))[0]).toBeInTheDocument();
		await press(m.write_back());
		await press('Cancel');
		noCard(NOT_SAVED);
	});

	it('drops the words only where the cook says so', async () => {
		const page = await aSaveRefusedOnTheNext();
		await onTheCard(NOT_SAVED, 'Drop my changes');
		noCard(NOT_SAVED);
		await page.walkBack();
		expect(screen.queryByDisplayValue('Miso Soup with clams')).toBeNull();
	});

	it('gives the words back though the recipe can no longer be read', async () => {
		const page = await aSaveRefusedOnTheNext();
		page.kamosu.answer('get_recipe', { refuse: 'not_found' });
		await onTheCard(NOT_SAVED, 'Open my changes');
		await page.walkBack({ writing: true });
		expect(await screen.findByDisplayValue('Miso Soup with clams')).toBeInTheDocument();
	});

	it('says of a translation that landed what did not follow it, on the page still open', async () => {
		const page = await onTheFirst(
			{
				start_translation: { ...FIRST_RECIPE, branch_id: 'b_french', foods_created: [] },
				set_reading: REFUSED,
			},
			undefined,
			LINKED,
		);
		await inMore('Translate this recipe');
		await fireEvent.click(await screen.findByRole('button', { name: 'Into French' }));
		page.kamosu.answer('get_recipe', FIRST_RECIPE);
		await saveATitle('Soupe miso', m.write_translation_save());

		expect(await card('Soupe miso was saved, but not all of it')).toHaveTextContent(
			m.write_components_failed(),
		);
	});

	it('is said, and its words kept, where the next page was still being fetched', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		setsOffFor('/cooked');
		saved.release(REFUSED);
		await settle();
		await page.goElsewhere();

		await onTheCard(NOT_SAVED, 'Open my changes');
		arrived();
		await page.walkBack({ writing: true });
		expect(await screen.findByDisplayValue('Miso Soup with clams')).toBeInTheDocument();
	});

	it('is not said again once a cook who never left has saved after all', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		setsOffFor('/cooked');
		saved.release(REFUSED);
		await settle();
		// The page never came, and the cook saves again.
		arrived();
		page.kamosu.answer('save_recipe_version', { ...PROMOTED, foods_created: [] });
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
		await page.goElsewhere();
		await settle();
		noCard(NOT_SAVED);
	});

	it('is said where the cook set off a moment after, with no time to read it', async () => {
		const page = await onTheFirst({ save_recipe_version: REFUSED });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await screen.findAllByText('The disk is full.');
		setsOffFor('/cooked');
		await settle();
		await page.goElsewhere();
		expect(await card(NOT_SAVED)).toHaveTextContent('The disk is full.');
	});

	it('is not said again to a cook whose next page never came, and who read it', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		setsOffFor('/cooked');
		await settle();
		saved.release(REFUSED);
		expect((await screen.findAllByText('The disk is full.'))[0]).toBeInTheDocument();
		arrived();
		await settle();
		await press(m.write_back());
		await press('Cancel');
		await settle();
		noCard(NOT_SAVED);
	});

	it('is not said again to a cook who read it, and then left', async () => {
		const page = await onTheFirst({ save_recipe_version: REFUSED });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await screen.findAllByText('The disk is full.');
		const readFor = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
		try {
			setsOffFor('/cooked');
			await settle();
			await page.goElsewhere();
			await settle();
			noCard(NOT_SAVED);
		} finally {
			readFor.mockRestore();
		}
	});

	it('is said still where a second link was pressed on the way', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		setsOffFor('/cooked');
		await settle();
		saved.release(REFUSED);
		await screen.findAllByText('The disk is full.');
		const later = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
		try {
			setsOffFor('/plan');
			await settle();
			await page.goElsewhere();
			expect(await card(NOT_SAVED)).toHaveTextContent('The disk is full.');
		} finally {
			later.mockRestore();
		}
	});

	it('is not offered back to a cook who cancelled on the way out', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		setsOffFor('/cooked');
		await settle();
		saved.release(REFUSED);
		await screen.findAllByText('The disk is full.');
		await press(m.write_back());
		await press('Cancel');
		await settle();
		noCard(NOT_SAVED);
	});

	it('is said on the page where only its address changed', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		setsOffFor(`/recipes/${FIRST}?servings=4`);
		saved.release(REFUSED);
		expect((await screen.findAllByText('The disk is full.'))[0]).toBeInTheDocument();
		await page.goElsewhere();
		noCard(NOT_SAVED);
	});

	it('gives a translation back as the translation it was', async () => {
		const translated = heldBack<Answered<'start_translation'>>();
		const page = await onTheFirst({ start_translation: () => translated.answer });
		await inMore('Translate this recipe');
		await fireEvent.click(await screen.findByRole('button', { name: 'Into French' }));
		await saveATitle('Soupe miso', m.write_translation_save());
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await page.walkOn();
		await page.land();
		translated.release(REFUSED);

		await onTheCard(NOT_SAVED, 'Open my changes');
		await page.walkBack({ writing: true });
		await screen.findByDisplayValue('Soupe miso');
		await saveTheEdit(m.write_translation_save());
		await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
		expect(page.sent()[1]).toMatchObject({
			operation: 'start_translation',
			input: { branch_id: FIRST, language: 'fr', title: 'Soupe miso' },
		});
	});

	it('gives back every box the edit screen and its sheet have', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({ save_recipe_version: () => saved.answer });
		await inMore('Edit this recipe');
		await screen.findByDisplayValue('Miso Soup');
		const boxes = () =>
			[...document.querySelectorAll<HTMLInputElement>('input, textarea')].filter(
				(box) => !['radio', 'checkbox', 'file', 'hidden'].includes(box.type) && !box.disabled,
			);
		const held = () => boxes().map((box) => box.value);
		/** Something of its own in each, a number where only a number goes. */
		const fill = async () => {
			for (const at of boxes().keys()) {
				const box = boxes()[at];
				const number = ['numeric', 'decimal'].includes(box.inputMode);
				const value = number
					? String(at + 1)
					: box.type === 'url'
						? `https://example.com/${at}`
						: `written ${at}`;
				await fireEvent.input(box, { target: { value } });
			}
		};
		await fill();
		const written = held();
		expect(new Set(written).size).toBeGreaterThan(8);
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save onto mine/ })).at(-1)!,
		);
		await fireEvent.input(await screen.findByLabelText(/Name this version/), {
			target: { value: 'Sunday' },
		});
		await fireEvent.input(screen.getByLabelText(/What changed/), {
			target: { value: 'More miso' },
		});
		await fireEvent.click(screen.getAllByRole('button', { name: /Save onto mine/ }).at(-1)!);
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await page.walkOn();
		await page.land();
		saved.release(REFUSED);

		await onTheCard(NOT_SAVED, 'Open my changes');
		await page.walkBack({ writing: true });
		await vi.waitFor(() => expect(held()).toEqual(written));
		await saveTheEdit();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
		// What the second save sends is what the first did, name and note included.
		expect(page.sent()[1]?.input).toEqual(page.sent()[0]?.input);
		expect(page.sent()[1]?.input).toMatchObject({ name: 'Sunday', change_note: 'More miso' });
	});

	it('writes on the variation already started, and starts no second one', async () => {
		const saved = heldBack<Answered<'save_recipe_version'>>();
		const page = await onTheFirst({
			start_variation: { ...FIRST_RECIPE, branch_id: 'b_variation' },
			save_recipe_version: () => saved.answer,
		});
		await inMore('Edit this recipe');
		await screen.findByDisplayValue('Miso Soup');
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save onto mine/ })).at(-1)!,
		);
		await fireEvent.click(await screen.findByRole('radio', { name: /As a variation beside it/ }));
		await fireEvent.input(await screen.findByLabelText('Call the variation'), {
			target: { value: 'Red miso' },
		});
		const start = async () =>
			fireEvent.click(
				(await screen.findAllByRole('button', { name: 'Start the variation' })).at(-1)!,
			);
		const asked = (operation: string) =>
			page.kamosu.calls.filter((call) => call.operation === operation);
		await start();
		await vi.waitFor(() => expect(asked('save_recipe_version')).toHaveLength(1));
		await page.walkOn();
		await page.land();
		saved.release(REFUSED);

		await onTheCard(NOT_SAVED, 'Open my changes');
		await page.walkBack({ writing: true });
		await start();
		await start();
		await vi.waitFor(() => expect(asked('save_recipe_version')).toHaveLength(2));
		expect(asked('save_recipe_version')[1]?.input).toMatchObject({ branch_id: 'b_variation' });
		expect(asked('start_variation')).toHaveLength(1);
	});

	it('gives a variation back with its name', async () => {
		const started = heldBack<Answered<'start_variation'>>();
		const page = await onTheFirst({ start_variation: () => started.answer });
		await inMore('Edit this recipe');
		await fireEvent.click(
			(await screen.findAllByRole('button', { name: /Save onto mine/ })).at(-1)!,
		);
		await fireEvent.click(await screen.findByRole('radio', { name: /As a variation beside it/ }));
		await fireEvent.input(await screen.findByLabelText('Call the variation'), {
			target: { value: 'Red miso' },
		});
		const start = async () =>
			fireEvent.click(
				(await screen.findAllByRole('button', { name: 'Start the variation' })).at(-1)!,
			);
		await start();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await page.walkOn();
		await page.land();
		started.release(REFUSED);

		await onTheCard(NOT_SAVED, 'Open my changes');
		await page.walkBack({ writing: true });
		await start();
		expect(await screen.findByLabelText('Call the variation')).toHaveValue('Red miso');
	});

	it.each([
		['once the cook has gone', false],
		['while the next page is still being fetched', true],
	])('says of a save that landed what did not follow it, %s', async (_, fetching) => {
		const pointed = heldBack<Answered<'set_reading'>>();
		const page = await onTheFirst(
			{
				save_recipe_version: { ...PROMOTED, foods_created: [] },
				set_reading: () => pointed.answer,
			},
			undefined,
			LINKED,
		);
		await inMore('Edit this recipe');
		await screen.findByDisplayValue('Miso Soup');
		// Kamosu reads the new Version's line without the recipe it names.
		page.kamosu.answer('get_recipe', FIRST_RECIPE);
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() => expect(page.sent().at(-1)?.operation).toBe('set_reading'));
		if (fetching) {
			setsOffFor('/cooked');
			pointed.release(REFUSED);
			await settle();
			await page.goElsewhere();
		} else {
			await page.goElsewhere();
			pointed.release(REFUSED);
		}

		expect(await card('Miso Soup with clams was saved, but not all of it')).toHaveTextContent(
			m.write_components_failed(),
		);
	});
});

describe('a save that finds the recipe changed, once the cook has gone (#945)', () => {
	it.each([
		['on the next one', false],
		['while the next page is still being fetched', true],
	])('is said %s, and asks its question again over the words written', async (_, fetching) => {
		const moved = heldBack<Answered<'changed_since'>>();
		const page = await onTheFirst({
			changed_since: () => moved.answer,
			get_person: { person_id: 'p_1', name: 'Stéphane', is_operator: false },
		});
		await inMore('Edit this recipe');
		await saveATitle('Miso Soup with clams');
		await vi.waitFor(() =>
			expect(page.kamosu.calls.map((call) => call.operation)).toContain('changed_since'),
		);
		const changed = changedSince({ title: 'Miso Soup' }, { note: 'Rinse the clams twice.' });
		if (fetching) {
			setsOffFor('/cooked');
			moved.release(changed);
			await settle();
			await page.goElsewhere();
			arrived();
		} else {
			await page.walkOn();
			await page.land();
			moved.release(changed);
		}

		expect(await card(NOT_SAVED)).toHaveTextContent(
			'It changed while you were editing. What you wrote is still here.',
		);
		expect(page.sent()).toEqual([]);
		await onTheCard(NOT_SAVED, 'See what changed');
		await page.walkBack({ writing: true });
		const asked = await screen.findByRole('dialog', { name: m.meanwhile_title() });
		expect(asked).toHaveTextContent('Rinse the clams twice.');
		expect(screen.getByDisplayValue('Miso Soup with clams')).toBeInTheDocument();
	});
});

/** An act of the first recipe: how it is pressed, what it asks, and what is said when it fails. */
interface Act {
	operation: keyof Operations;
	press: () => Promise<unknown>;
	said: string;
	why?: string;
	over?: Answers;
}

const shoppingList = async () => {
	const add = await screen.findByRole('button', { name: 'Shopping list' });
	await vi.waitFor(() => expect(add).toBeEnabled());
	await fireEvent.click(add);
};
const plan = async () => {
	await fireEvent.click(await screen.findByRole('button', { name: 'Plan' }));
	const sheet = within(await screen.findByRole('dialog'));
	await fireEvent.click(sheet.getByRole('radio', { name: /^Tomorrow · / }));
	await fireEvent.click(sheet.getByRole('button', { name: /^Plan it/ }));
};

const TAGS = {
	list_tags: { tags: [tag('t_spicy', 'spicy')] },
	get_reading_preferences: { reading_language: 'en', reading_measures: 'metric' },
} as Answers;

const ACTS: Record<string, Act> = {
	'a delete': {
		operation: 'delete_recipe',
		over: { get_share_link: NO_LINK },
		press: async () => {
			await inMore('Delete this recipe');
			await screen.findByRole('dialog', { name: 'Delete Miso Soup?' });
			await press('Delete');
		},
		said: 'Miso Soup was not deleted',
	},
	'the Undo of one just added': {
		operation: 'delete_recipe',
		press: async () => {
			const added = await screen.findByRole('status', { name: 'Added to your recipes' });
			await fireEvent.click(within(added).getByRole('button', { name: 'Undo' }));
		},
		said: 'Miso Soup was not deleted',
	},
	'a version’s name': {
		operation: 'rename_branch',
		over: {
			get_thread: thread({
				versions: [threadVersion(FIRST, 'v_root'), threadVersion(SECOND, 'v_root')],
			}),
		},
		press: async () => {
			await screen.findByText('This recipe, 2 versions');
			await inMore('Name this version');
			await fireEvent.input(await screen.findByLabelText(m.recipe_version_name_label()), {
				target: { value: 'Red miso' },
			});
			await press(m.recipe_version_name_save());
		},
		said: 'A version of Miso Soup was not renamed',
	},
	'its Language': {
		operation: 'set_recipe_language',
		press: async () => {
			await inMore('Translate this recipe');
			await fireEvent.click(await screen.findByRole('button', { name: /^French/ }));
		},
		said: 'The language of Miso Soup was not changed',
	},
	'the Language offered after a save': {
		operation: 'set_recipe_language',
		over: { save_recipe_version: { ...PROMOTED, language_offer: 'fr', foods_created: [] } },
		press: async () => {
			await inMore('Edit this recipe');
			await saveTheEdit();
			const accept = m.recipe_language_offer_accept({ language: 'French' });
			await fireEvent.click(await screen.findByRole('button', { name: accept }));
		},
		said: 'The language of Miso Soup was not changed',
	},
	'a photo': {
		operation: 'promote_attempt_photograph',
		over: { list_attempts: { attempts: [diaryEntry({ photographs: ['p_first'] })] } },
		press: async () => {
			await fireEvent.click(await screen.findByRole('button', { name: m.recipe_use_photo() }));
			const sheet = within(await screen.findByRole('dialog'));
			await fireEvent.click(await sheet.findByRole('button', { name: /The recipe's photo/ }));
			await fireEvent.click(sheet.getByRole('button', { name: 'Use this photo' }));
		},
		said: 'The photo was not put on Miso Soup',
	},
	'a kept cooking': {
		operation: 'promote_as_cooked',
		over: { get_thread: thread({ attempts: [cookedDifferently('at_refused')] }) },
		press: keepTheChanges,
		said: 'Your changes were not kept in Miso Soup',
		why: m.recipe_promote_failed(),
	},
	'a reading again': {
		operation: 'read_recipe_again',
		over: {
			can_read_recipe_again: {
				can_read_again: true,
				from: 'link',
				link: 'https://example.com/soup',
				original: null,
				reason: null,
			},
		},
		press: async () => {
			await fireEvent.click(await screen.findByRole('button', { name: m.read_again_do() }));
			await fireEvent.click(await screen.findByRole('button', { name: m.read_again_do() }));
		},
		said: 'Miso Soup was not read again',
	},
	'stopping the agent': {
		operation: 'cancel_job',
		over: {
			get_recipe_job: ({ branch_id }) => ({
				job: branch_id === FIRST ? { id: 'j_agent', status: 'running', yours: true } : null,
			}),
			...AT_WORK,
		},
		press: async () => {
			await fireEvent.click(await screen.findByRole('button', { name: m.agent_stop() }));
			await press(m.agent_stop_yes());
		},
		said: 'The AI agent reading Miso Soup was not stopped',
	},
	'a tag': {
		operation: 'set_recipe_tag',
		over: TAGS,
		press: async () => {
			await fireEvent.click(await screen.findByRole('button', { name: 'Add a tag' }));
			await fireEvent.click(await screen.findByRole('switch', { name: /spicy/ }));
		},
		said: 'The tags of Miso Soup were not changed',
	},
	'a tag being made': {
		operation: 'create_tag',
		over: { ...TAGS, list_tags: { tags: [] } },
		press: async () => {
			await fireEvent.click(await screen.findByRole('button', { name: 'Add a tag' }));
			await fireEvent.input(await screen.findByPlaceholderText('Search tags, or type a new one'), {
				target: { value: 'weeknight' },
			});
			await fireEvent.click(await screen.findByRole('button', { name: /Create the tag/ }));
		},
		said: 'The tags of Miso Soup were not changed',
	},
	'a related recipe': {
		operation: 'set_related_recipe',
		over: {
			search_recipes: { query: null, closest: false, recipes: [searchEntry('naan', 'Naan')] },
		},
		press: async () => {
			await fireEvent.click(await screen.findByRole('button', { name: m.related_add() }));
			await fireEvent.click(await screen.findByRole('switch', { name: /Naan/ }));
		},
		said: 'The related recipes of Miso Soup were not changed',
	},
	'the Shopping List': {
		operation: 'add_to_shopping_list',
		press: shoppingList,
		said: 'Miso Soup was not put on your shopping list',
	},
	'the Undo of the Shopping List': {
		operation: 'remove_from_shopping_list',
		over: { add_to_shopping_list: { chosen: [], rows: [] } },
		press: async () => {
			await shoppingList();
			await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
		},
		said: 'Miso Soup was not taken off your shopping list',
	},
	'a plan': {
		operation: 'plan_recipe',
		over: { get_meal_plan: { planned_meals: [] } },
		press: plan,
		said: 'Miso Soup was not planned',
		why: m.plan_write_failed(),
	},
};

describe('any other act refused once the cook has gone (#945)', () => {
	/** Press an act on the first recipe and hold its answer back. */
	async function pressed(name: string) {
		const act = ACTS[name]!;
		if (name === 'the Undo of one just added') noteAdded(FIRST);
		const answer = heldBack<never>();
		const page = await onTheFirst({ ...act.over, [act.operation]: () => answer.answer });
		await act.press();
		await vi.waitFor(() => expect(page.sent().at(-1)?.operation).toBe(act.operation));
		return { act, page, refuse: () => answer.release(REFUSED as never) };
	}

	it.each(Object.keys(ACTS))('says %s on the next recipe, naming its own', async (name) => {
		const { act, page, refuse } = await pressed(name);
		await page.walkOn();
		await page.land();
		refuse();

		expect(await card(act.said)).toHaveTextContent(act.why ?? 'The disk is full.');
		// Said once, and nothing is said on the next recipe as if it were its own.
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		went.mockClear();
		await onTheCard(act.said, 'Open the recipe');
		expect(went).toHaveBeenCalledWith(`/recipes/${FIRST}`);
		noCard(act.said);
	});

	it.each(Object.keys(ACTS))('says %s while the next page is still being fetched', async (name) => {
		const { act, page, refuse } = await pressed(name);
		setsOffFor('/cooked');
		refuse();
		await settle();
		await page.goElsewhere();
		await card(act.said);
	});

	it.each(Object.keys(ACTS))(
		'says %s while the next recipe’s page is still being fetched',
		async (name) => {
			const { act, page, refuse } = await pressed(name);
			setsOffFor('/recipes/b_2');
			await settle();
			refuse();
			await settle();
			await page.walkOn();
			await page.land();
			await card(act.said);
			arrived();
			expect(screen.getAllByRole('alert')).toHaveLength(1);
		},
	);

	it.each(Object.keys(ACTS))('says %s while the next recipe is still being read', async (name) => {
		const { act, page, refuse } = await pressed(name);
		await page.walkOn();
		refuse();
		await card(act.said);
		await page.land();
		await card(act.said);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	});

	it.each(Object.keys(ACTS))('says %s on a page that is no recipe’s', async (name) => {
		const { act, page, refuse } = await pressed(name);
		await page.goElsewhere();
		refuse();
		expect(await card(act.said)).toHaveTextContent(act.why ?? 'The disk is full.');
	});

	it.each([
		['on the next recipe', false],
		['while the next page is still being fetched', true],
	])('says a corrected line %s', async (_, fetching) => {
		const [head] = FIRST_RECIPE.versions;
		const corrected = heldBack<Answered<'set_reading'>>();
		const page = await onTheFirst({ set_reading: () => corrected.answer }, undefined, {
			...FIRST_RECIPE,
			versions: [
				{
					...head!,
					content: {
						...head!.content,
						ingredients: [{ kind: 'ingredient', text: '200 g miso' }],
					},
					readings: [null],
					measured: { ...head!.measured, ingredients: [null] },
				},
			],
		});
		const row = document.querySelector('.ingredient-marker')!.closest('li')!;
		await fireEvent.click(within(row).getAllByRole('button')[0]!);
		await fireEvent.input(await screen.findByLabelText(m.reading_amount()), {
			target: { value: '250' },
		});
		await press(m.reading_save());
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		if (fetching) {
			setsOffFor('/cooked');
			corrected.release(REFUSED);
			await settle();
			await page.goElsewhere();
		} else {
			await page.walkOn();
			await page.land();
			corrected.release(REFUSED);
		}

		expect(await card('A line of Miso Soup was not corrected')).toHaveTextContent(
			m.reading_failed(),
		);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	});

	it('is said over the same recipe where only its sheet was closed', async () => {
		const { act, refuse } = await pressed('its Language');
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		refuse();
		const said = await card(act.said);
		// Nothing to open: the cook is on it.
		expect(within(said).queryByRole('button', { name: 'Open the recipe' })).toBeNull();
		await onTheCard(act.said, 'Got it');
		noCard(act.said);
	});

	it('waits behind what Kamosu itself got wrong, one card at a time', async () => {
		await aSaveRefusedOnTheNext();
		wentWrong(new Error('a mistake'));
		await settle();
		noCard(NOT_SAVED);
		putMistakeAway();
		await card(NOT_SAVED);
	});

	it('says nothing of a tag that was changed, where only the counts could not be read', async () => {
		const counted = heldBack<Answered<'list_tags'>>();
		let asked = 0;
		const page = await onTheFirst({
			list_tags: () => (asked++ === 0 ? { tags: [tag('t_quick', 'quick')] } : counted.answer),
			set_recipe_tag: { tags: [tag('t_quick', 'quick')] },
			get_reading_preferences: { reading_language: 'en', reading_measures: 'metric' },
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Add a tag' }));
		await fireEvent.click(await screen.findByRole('switch', { name: /quick/ }));
		await vi.waitFor(() => expect(asked).toBe(2));
		await page.goElsewhere();
		counted.release(REFUSED);
		await settle();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('says two one after the other', async () => {
		const deleted = heldBack<Answered<'delete_recipe'>>();
		const planned = heldBack<Answered<'plan_recipe'>>();
		const page = await onTheFirst({
			get_share_link: NO_LINK,
			get_meal_plan: { planned_meals: [] },
			plan_recipe: () => planned.answer,
			delete_recipe: () => deleted.answer,
		});
		await plan();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(1));
		await press(m.plan_cancel());
		await ACTS['a delete']!.press();
		await vi.waitFor(() => expect(page.sent()).toHaveLength(2));
		await page.goElsewhere();
		planned.release(REFUSED);
		deleted.release(REFUSED);

		await card('Miso Soup was not planned');
		noCard('Miso Soup was not deleted');
		await onTheCard('Miso Soup was not planned', 'Got it');
		await card('Miso Soup was not deleted');
	});

	it.each([
		['signing out', () => signedOutHere()],
		['somebody else signing in', () => sessionBegan('p_somebody_else')],
	])('is not kept past %s', async (_, happens) => {
		await aSaveRefusedOnTheNext();
		happens();
		await settle();
		noCard(NOT_SAVED);
	});
});

describe('the shopping list refusing while the cook is still on the recipe (#993)', () => {
	const NOT_ADDED = 'Miso Soup was not put on your shopping list.';

	it('is said under the acts, and the button can be pressed again', async () => {
		const page = await onTheFirst({ add_to_shopping_list: REFUSED });
		await shoppingList();
		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent(`${NOT_ADDED} The disk is full.`);
		expect(screen.getByRole('button', { name: 'Shopping list' })).toBeEnabled();

		// It goes with the next act.
		page.kamosu.answer('add_to_shopping_list', { chosen: [], rows: [] });
		await shoppingList();
		await screen.findByRole('link', { name: m.recipe_act_on_list() });
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('goes once the recipe is planned instead', async () => {
		await onTheFirst({
			add_to_shopping_list: REFUSED,
			get_meal_plan: { planned_meals: [] },
			plan_recipe: { planned_meal: null },
		});
		await shoppingList();
		await screen.findByRole('alert');
		await plan();
		await settle();
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

/** The first recipe, on the shopping list for 4 servings as it is written. */
const ON_THE_LIST = {
	chosen: [
		{
			branch_id: FIRST,
			title: 'Miso Soup',
			shopping_yield: null,
			written_yield: { amount: '4', noun: 'servings' },
			yield_nouns: { one: 'serving', many: 'servings' },
			gone: false,
		},
	],
	rows: [],
} as unknown as Answered<'get_shopping_list'>;

describe('an amount the shopping list refuses (#993)', () => {
	const KEPT = 'Your shopping list kept the amount it had.';
	const NOT_CHANGED = 'The amount of Miso Soup on your shopping list was not changed';

	/** The recipe on the list, its amount doubled, and the list's answer held back. */
	async function anAmountChosen(over: Answers = {}) {
		const set = heldBack<Answered<'set_shopping_yield'>>();
		const page = await onTheFirst({
			get_shopping_list: ON_THE_LIST,
			set_shopping_yield: () => set.answer,
			...over,
		});
		await screen.findByRole('link', { name: m.recipe_act_on_list() });
		await fireEvent.click(await screen.findByRole('button', { name: m.recipe_how_much_change() }));
		await choose(/^Double/);
		await vi.waitFor(() => expect(page.sent().at(-1)?.operation).toBe('set_shopping_yield'));
		return { page, set };
	}
	const choose = async (amount: RegExp) =>
		fireEvent.click(await screen.findByRole('radio', { name: amount }));

	it('is said beside the amount, until one the list takes', async () => {
		const { page, set } = await anAmountChosen();
		set.release(REFUSED);
		expect(await screen.findByText(KEPT, { exact: false })).toHaveTextContent('The disk is full.');

		page.kamosu.answer('set_shopping_yield', ON_THE_LIST);
		await choose(/^Triple/);
		await settle();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it.each([
		[
			'on the next recipe',
			async (page: Awaited<ReturnType<typeof onTheFirst>>) => {
				await page.walkOn();
				await page.land();
			},
		],
		[
			'on a page that is no recipe’s',
			(page: Awaited<ReturnType<typeof onTheFirst>>) => page.goElsewhere(),
		],
	])('is said %s', async (_, go) => {
		const { page, set } = await anAmountChosen();
		await go(page);
		set.release(REFUSED);
		expect(await card(NOT_CHANGED)).toHaveTextContent('The disk is full.');
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	});

	it('is said where the next page was still being fetched', async () => {
		const { page, set } = await anAmountChosen();
		setsOffFor('/cooked');
		set.release(REFUSED);
		await settle();
		await page.goElsewhere();
		await card(NOT_CHANGED);
	});

	it('says nothing of an amount a later one has taken the place of', async () => {
		const { page, set } = await anAmountChosen();
		page.kamosu.answer('set_shopping_yield', ON_THE_LIST);
		await choose(/^Triple/);
		await settle();
		set.release(REFUSED);
		await settle();
		await vi.waitFor(() =>
			expect(
				page.sent().filter(({ operation }) => operation === 'set_shopping_yield'),
			).toHaveLength(2),
		);
		await settle();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	type Later = Promise<GetShoppingListOutput>;
	it.each([
		['set', (landed: Later) => noteAmount(FIRST, landed)],
		['taken off', (landed: Later) => noteTakenOff([FIRST], landed)],
	])('says nothing of an amount on a recipe %s on the list since', async (_, onTheListItself) => {
		const { page, set } = await anAmountChosen();
		await page.goElsewhere();
		const later = heldBack<Answered<'set_shopping_yield'>>();
		void onTheListItself(later.answer as Later);
		// The phone sends its writes in turn, so that one lands after the refusal.
		set.release(REFUSED);
		await settle();
		later.release(ON_THE_LIST);
		await settle();
		noCard(NOT_CHANGED);
	});

	it('is said on the card where the edit screen was opened, and then left', async () => {
		const { page, set } = await anAmountChosen();
		await inMore('Edit this recipe');
		await screen.findByDisplayValue('Miso Soup');
		set.release(REFUSED);
		await settle();
		await page.goElsewhere();
		await card(NOT_CHANGED);
	});

	it('is over once the recipe has gone on the list again at the amount on screen', async () => {
		const page = await onTheFirst({
			add_to_shopping_list: ON_THE_LIST,
			remove_from_shopping_list: { chosen: [], rows: [] },
			set_shopping_yield: REFUSED,
		});
		await shoppingList();
		await fireEvent.click(await screen.findByRole('button', { name: m.recipe_how_much_change() }));
		await choose(/^Double/);
		await screen.findByText(KEPT, { exact: false });
		await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		await vi.waitFor(() => expect(page.sent().at(-1)?.operation).toBe('remove_from_shopping_list'));
		await shoppingList();
		await screen.findByRole('link', { name: m.recipe_act_on_list() });
		await settle();
		expect(screen.queryByText(KEPT, { exact: false })).toBeNull();
	});

	it('offers to put it on a list that turns out not to hold it', async () => {
		const { set } = await anAmountChosen();
		set.release({ refuse: 'not_found', message: 'this recipe is not on your list' });
		expect(await screen.findByRole('button', { name: 'Shopping list' })).toBeEnabled();
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

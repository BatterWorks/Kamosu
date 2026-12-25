/**
 * The screen-seam test for a line corrected while the page is being read
 * (#962). The page asks for the recipe more than once, at the amount chosen or
 * the Shopping List's and again after a change elsewhere, and an answer asked
 * for before the correction may land after it. Whichever lands last, the line
 * never goes back to what Kamosu read before.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { OperationError } from '#lib/api/client.js';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import type { GetRecipeOutput, GetShoppingListOutput } from '#lib/api/catalogue.js';
import { refreshed } from '#lib/offline/device.svelte.js';
import { m } from '#lib/paraglide/messages.js';
import RecipeTestHarness from './RecipeTestHarness.svelte';
import { heldBack } from '../../../testing/held-back';
import { changedSince } from '../../../testing/changed-since';
import { PROMOTED, recipeAnswer, threadBranch } from '../../../testing/recipes';
import {
	HOUR,
	MINUTE,
	countsCorrections,
	keptCopy,
	phoneClock,
	phonesPlace,
	throughAWorker,
} from '../../../testing/the-phone';

type Slot = GetRecipeOutput['versions'][number]['readings'][number];

const MISO = '200 g miso';
const LEEK = '1 leek';
const DOUGH = '500 g dough';
const WRITTEN = { amount: '4', noun: 'servings' };

const settle = async () => {
	await new Promise((resolve) => setTimeout(resolve, 0));
	await tick();
};

/** What Kamosu reads of each line until somebody corrects it. */
const asRead = (): Record<string, Slot> => ({
	[MISO]: { amount: '200', unit: 'g', target: 'miso', lineage_id: null },
	[LEEK]: { amount: '1', unit: null, target: 'leek', lineage_id: null },
	[DOUGH]: { amount: '500', unit: 'g', target: null, lineage_id: 'l_dough' },
});

/**
 * A Kamosu holding one recipe, and the page open on it. Each answer is what
 * Kamosu held when it was asked, however long it takes to land.
 */
async function open(
	over: Answers = {},
	{ lines = [MISO, LEEK], listedAt }: { lines?: string[]; listedAt?: string } = {},
) {
	const held = { lines, readings: asRead(), version: 'v_1' };
	/** Whether each ask of the recipe waits to be let go. */
	let holding = false;
	const waiting: { amount: string | undefined; land: (refused?: boolean) => void }[] = [];

	const answerNow = (amount: string | undefined): GetRecipeOutput => {
		const recipe = recipeAnswer({
			yield: WRITTEN,
			ingredients: held.lines.map((text) => ({ kind: 'ingredient' as const, text })),
		});
		const readings = held.lines.map((text) => structuredClone(held.readings[text] ?? null));
		const times = Number(amount ?? 4) / 4;
		return {
			...recipe,
			head_version_id: held.version,
			versions: [
				{
					...recipe.versions[0]!,
					version_id: held.version,
					scaled_to: amount ? { amount, noun: 'servings' } : null,
					readings,
					components: readings.flatMap((slot, index) =>
						slot?.lineage_id
							? [
									{
										path: [index],
										lineage_id: slot.lineage_id,
										held: true,
										stopped: false,
										branch_id: 'b_dough',
										title: 'Dough',
										share: 1,
										said: `Dough, ${Number(slot.amount) * times} g of it`,
										content: null,
										readings: null,
										measured: null,
									},
								]
							: [],
					),
					measured: {
						...recipe.versions[0]!.measured,
						ingredients: readings.map((slot) =>
							amount && slot ? `${Number(slot.amount) * times} g for ${amount}` : null,
						),
					},
				},
			],
		};
	};

	const chosen = listedAt
		? [
				{
					branch_id: 'b_1',
					title: 'Miso Soup',
					gone: false,
					shopping_yield: { amount: listedAt, noun: 'servings' },
					written_yield: WRITTEN,
					yield_nouns: { one: 'serving', many: 'servings' },
				},
			]
		: [];
	const list = heldBack<GetShoppingListOutput>();
	const kamosu = standIn({
		get_recipe: ({ wanted_yield }) => {
			const answer = answerNow(wanted_yield?.amount);
			if (!holding) return answer;
			return new Promise<Answered<'get_recipe'>>((resolve) =>
				waiting.push({
					amount: wanted_yield?.amount,
					land: (refused) => resolve(refused ? { refuse: 'internal' } : answer),
				}),
			);
		},
		set_reading: ({ line_index, amount, unit, target, lineage_id }) => {
			const reading = {
				amount: amount ?? null,
				unit: unit ?? null,
				target: target ?? null,
				lineage_id: lineage_id ?? null,
			};
			held.readings[held.lines[line_index]!] = { ...reading };
			return { line_index, reading, measured: null };
		},
		get_thread: {
			lineage_id: 'l_1',
			read_mark: 'm_1',
			title: 'Miso Soup',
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
			reason: 'no_runner',
		},
		changed_since: changedSince(),
		note_recipe_opened: { lineage_id: 'l_1', opened_at: '2026-12-25T00:00:00Z' },
		shopping_basis: {
			branch_id: 'b_1',
			read_mark: 'm_1',
			title: 'Miso Soup',
			written_yield: null,
			yield_nouns: null,
			lines: [],
		},
		get_shopping_list: () => list.answer,
		set_shopping_yield: { chosen: [], rows: [] },
		...over,
	});
	countsCorrections(kamosu.client);
	const { unmount } = render(RecipeTestHarness, {
		props: { client: kamosu.client, branchId: 'b_1' },
	});
	await screen.findByText(MISO);
	await settle();

	const reads = () => kamosu.calls.filter((call) => call.operation === 'get_recipe').length;
	return {
		kamosu,
		held,
		reads,
		unmount,
		answerNow,
		/** From here on, each ask of the recipe waits. */
		hold: () => (holding = true),
		/** The Shopping List answers, with the recipe on it. */
		async listAnswers() {
			list.release({ chosen, rows: [] });
			await settle();
		},
		/** The service worker says the recipe changed elsewhere. */
		async changedElsewhere() {
			const before = reads();
			refreshed.set('get_recipe', (refreshed.get('get_recipe') ?? 0) + 1);
			await vi.waitFor(() => expect(reads()).toBeGreaterThan(before));
			await settle();
		},
		/** The oldest ask at this amount still waiting lands, or fails. */
		async land(amount?: string, refused = false) {
			const next = () => waiting.findIndex((read) => read.amount === amount);
			await vi.waitFor(() => expect(next()).toBeGreaterThanOrEqual(0));
			waiting.splice(next(), 1)[0]!.land(refused);
			await settle();
		},
		waitingFor: () => waiting.map((read) => read.amount),
	};
}

/** The phone answers with a copy it kept, asked of Kamosu at this place in its count. */
const fromThePhone = (
	page: Awaited<ReturnType<typeof open>>,
	copy: GetRecipeOutput,
	asked: number,
) => {
	page.kamosu.client.getRecipe = async () => {
		page.kamosu.calls.push({ operation: 'get_recipe', input: {} });
		return keptCopy('get_recipe', copy, asked);
	};
};

/** Kamosu answers through the phone, which keeps a copy. */
const throughThePhone = (page: Awaited<ReturnType<typeof open>>, answer: GetRecipeOutput) => {
	page.kamosu.client.getRecipe = async () => {
		page.kamosu.calls.push({ operation: 'get_recipe', input: {} });
		return answer;
	};
};

const row = (line: string) =>
	screen.getAllByText(line, { selector: '.text-line' })[0]!.closest('li')!;
const amountBox = () => screen.queryByLabelText<HTMLInputElement>(m.reading_amount());
const tap = async (line: string) => {
	await fireEvent.click(within(row(line)).getAllByRole('button')[0]!);
	await tick();
};
const press = async (name: string) => {
	await fireEvent.click(screen.getByRole('button', { name }));
	await settle();
};
const type = async (amount: string) =>
	fireEvent.input(await screen.findByLabelText(m.reading_amount()), { target: { value: amount } });
/** Say that this line holds another amount than Kamosu read. */
const correct = async (line: string, amount: string) => {
	await tap(line);
	await type(amount);
	await press(m.reading_save());
};
const choose = async (name: string) => {
	await press('Change amounts');
	await fireEvent.click(await screen.findByRole('radio', { name }));
	await settle();
};

describe('a line corrected while the page is being read (#962)', () => {
	beforeEach(() => refreshed.clear());

	it('shows its correction from the moment a chosen amount lands', async () => {
		const page = await open();
		page.hold();
		await choose('Triple 12 servings');
		await correct(MISO, '250');
		await page.land('12');
		expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
		expect(row(MISO)).toHaveTextContent('250 g miso');
		expect(row(MISO)).not.toHaveTextContent('600 g for 12');
		expect(row(LEEK)).toHaveTextContent('3 g for 12');

		// Read once more, so its amount is worked out for twelve too.
		await page.land('12');
		expect(row(MISO)).toHaveTextContent('750 g for 12');
		expect(page.waitingFor()).toEqual([]);
	});

	it('still shows it where the read after that fails', async () => {
		const page = await open();
		page.hold();
		await choose('Triple 12 servings');
		await correct(MISO, '250');
		await page.land('12');
		await page.land('12', true);
		expect(row(MISO)).toHaveTextContent('250 g miso');
		expect(page.waitingFor()).toEqual([]);
	});

	it('shows it over the Shopping List’s amount, and where the read after fails', async () => {
		const page = await open({}, { listedAt: '8' });
		page.hold();
		await page.listAnswers();
		await correct(MISO, '250');
		await page.land('8');
		expect(screen.getByText('Amounts for 8 servings')).toBeInTheDocument();
		expect(row(MISO)).toHaveTextContent('250 g miso');
		await page.land('8', true);
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('shows it at an amount chosen over the list’s, corrected between the two', async () => {
		const page = await open({}, { listedAt: '8' });
		await page.listAnswers();
		await screen.findByText('Amounts for 8 servings');
		page.hold();
		await choose('Triple 12 servings');
		await correct(MISO, '250');
		await page.land('12');
		// The page's own read at eight, once it was corrected, changes nothing.
		await page.land('8');
		expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
		expect(row(MISO)).toHaveTextContent('250 g miso');
		await page.land('12');
		expect(row(MISO)).toHaveTextContent('750 g for 12');
	});

	it.each([
		['as written', undefined],
		['at the list’s amount', '8'],
	])('shows it when the page, %s, was being read again', async (_, amount) => {
		const page = await open({}, { listedAt: amount });
		await page.listAnswers();
		page.hold();
		await page.changedElsewhere();
		await correct(MISO, '250');
		await page.land(amount);
		expect(row(MISO)).toHaveTextContent(/250 g miso|500 g for 8/);
		while (page.waitingFor().length > 0) {
			await page.land(amount, true);
			// A failed read of the whole page is another matter: the page is gone.
			expect(row(MISO)).toHaveTextContent(/250 g miso|500 g for 8/);
		}
	});

	it('shows it on a line Kamosu had read nothing of, not that it was kept as written', async () => {
		const page = await open({}, { lines: [MISO, 'some salt'] });
		page.hold();
		await choose('Triple 12 servings');
		await correct('some salt', '5');
		await page.land('12');
		expect(row('some salt')).toHaveTextContent('5');
		expect(row('some salt')).not.toHaveTextContent('kept as written');
	});

	it('shows under it no amount Kamosu worked out for other servings', async () => {
		const page = await open({
			set_reading: {
				line_index: 0,
				reading: { amount: '250', unit: 'g', target: 'miso', lineage_id: null },
				measured: 'about 1 cup',
			},
		});
		page.hold();
		await choose('Triple 12 servings');
		await correct(MISO, '250');
		expect(row(MISO)).toHaveTextContent('about 1 cup');
		await page.land('12');
		expect(row(MISO)).not.toHaveTextContent('about 1 cup');
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('gives way to a newer correction made elsewhere, in the box too', async () => {
		const page = await open();
		await correct(MISO, '250');
		expect(row(MISO)).toHaveTextContent('250 g miso');
		page.held.readings[MISO]!.amount = '300';
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('300 g miso');
		await tap(MISO);
		expect(amountBox()).toHaveValue('300');
	});

	it('stands over an older copy the phone kept, which is not asked for again and again', async () => {
		const page = await open();
		const [before, asked] = [page.answerNow('12'), phonesPlace()];
		await correct(MISO, '250');
		fromThePhone(page, before, asked);
		const reads = page.reads();
		await choose('Triple 12 servings');
		expect(screen.getByText('Amounts for 12 servings')).toBeInTheDocument();
		expect(row(MISO)).toHaveTextContent('250 g miso');
		expect(page.reads()).toBe(reads + 1);
	});

	it('gives way to a read as written, asked once the read at an amount had failed (#981)', async () => {
		const page = await open();
		await choose('Triple 12 servings');
		let fail = () => {};
		const failed = new Promise<never>((_, reject) => {
			fail = () => reject(new OperationError('get_recipe', 'internal', '', { reached: false }));
		});
		page.kamosu.client.getRecipe = async ({ wanted_yield }) => {
			page.kamosu.calls.push({ operation: 'get_recipe', input: {} });
			return wanted_yield ? failed : page.answerNow(undefined);
		};
		await page.changedElsewhere();
		await correct(MISO, '250');
		page.held.readings[MISO]!.amount = '300';
		fail();
		await settle();
		expect(row(MISO)).toHaveTextContent('300 g miso');
	});

	it('gives way to a copy the phone was given after it', async () => {
		const clock = phoneClock();
		const page = await open();
		await correct(MISO, '250');
		page.held.readings[MISO]!.amount = '300';
		clock.pass(1_000);
		fromThePhone(page, page.answerNow(undefined), phonesPlace());
		await page.changedElsewhere();
		await vi.waitFor(() => expect(row(MISO)).toHaveTextContent('300 g miso'));
	});

	it('shows it while what the page’s own save changed is read', async () => {
		const page = await open({ save_recipe_version: { ...PROMOTED, foods_created: [] } });
		await correct(MISO, '250');
		page.hold();
		await press('More');
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Edit this recipe' }),
		);
		for (let pressed = 0; pressed < 2; pressed += 1)
			await fireEvent.click(
				(await screen.findAllByRole('button', { name: /Save onto mine/ })).at(-1)!,
			);
		await screen.findByText('Saved.');
		expect(page.waitingFor()).toEqual([undefined]);
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('shows it once its line is back, asked for before the save and again after', async () => {
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await open({ set_reading: () => saved.answer });
		await correct(MISO, '250');
		page.held.lines = [LEEK];
		await page.changedElsewhere();
		expect(screen.queryByText(MISO)).toBeNull();
		page.held.lines = [MISO, LEEK];
		page.hold();
		await page.changedElsewhere();
		page.held.readings[MISO]!.amount = '250';
		saved.release({
			line_index: 0,
			reading: { amount: '250', unit: 'g', target: 'miso', lineage_id: null },
			measured: null,
		});
		await settle();
		await page.land();
		await page.land();
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('names no old amount of a recipe a line is made of', async () => {
		const page = await open({}, { lines: [MISO, DOUGH] });
		expect(row(DOUGH)).toHaveTextContent('Dough, 500 g of it');
		page.hold();
		await correct(DOUGH, '250');
		expect(row(DOUGH)).not.toHaveTextContent('500 g of it');
		expect(row(DOUGH)).toHaveTextContent('250 g');
		// Opened again before it is read, the box still names the recipe.
		await tap(DOUGH);
		expect(screen.getByText(m.reading_names_recipe({ title: 'Dough' }))).toBeInTheDocument();
		await press(m.reading_cancel());
		await page.land();
		expect(row(DOUGH)).toHaveTextContent('Dough, 250 g of it');
	});
});

describe('a correction on its way when the cook goes on (#962)', () => {
	beforeEach(() => refreshed.clear());

	const answered = {
		line_index: 0,
		reading: { amount: '250', unit: 'g', target: 'miso', lineage_id: null },
		measured: null,
	};
	/** The miso corrected, and its save not answered yet. */
	async function saving() {
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await open({ set_reading: () => saved.answer });
		await correct(MISO, '250');
		return { page, saved };
	}

	it('is shown though another line was opened meanwhile, which stays open', async () => {
		const { saved } = await saving();
		await tap(LEEK);
		await type('2');
		saved.release(answered);
		await settle();
		expect(row(MISO)).toHaveTextContent('250 g miso');
		expect(row(LEEK)).toContainElement(amountBox());
		expect(amountBox()).toHaveValue('2');
	});

	it('is shown though the box was closed, since Kamosu has it', async () => {
		const { saved } = await saving();
		await press(m.reading_cancel());
		saved.release(answered);
		await settle();
		expect(row(MISO)).toHaveTextContent('250 g miso');
		expect(amountBox()).toBeNull();
	});

	it.each([
		['another line was opened', () => tap(LEEK)],
		['its box was closed', () => press(m.reading_cancel())],
	])('is said under its line to have failed though %s, and opens as typed', async (_, leave) => {
		const { saved } = await saving();
		await leave();
		expect(screen.queryByRole('alert')).toBeNull();
		saved.release({ refuse: 'internal' });
		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent(m.reading_failed());
		expect(row(MISO)).toContainElement(said);
		await tap(MISO);
		expect(amountBox()).toHaveValue('250');
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		await tap(LEEK);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('opens again on what was typed, held still until Kamosu answers', async () => {
		const { page, saved } = await saving();
		await tap(LEEK);
		await tap(MISO);
		expect(amountBox()).toHaveValue('250');
		expect(amountBox()).toHaveAttribute('readonly');
		await press(m.reading_save());
		expect(page.kamosu.calls.filter((call) => call.operation === 'set_reading')).toHaveLength(1);
		saved.release(answered);
		await settle();
		expect(amountBox()).toBeNull();
		await tap(MISO);
		expect(amountBox()).toHaveValue('250');
	});

	it('gives way to a newer one made elsewhere, read before its save answered', async () => {
		const { page, saved } = await saving();
		page.held.readings[MISO]!.amount = '300';
		await page.changedElsewhere();
		saved.release(answered);
		await vi.waitFor(() => expect(row(MISO)).toHaveTextContent('300 g miso'));
	});

	it('is read by the page opened since, where the one it was saved on is gone', async () => {
		const { page, saved } = await saving();
		page.unmount();
		render(RecipeTestHarness, { props: { client: page.kamosu.client, branchId: 'b_1' } });
		await screen.findByText(MISO);
		await settle();
		expect(row(MISO)).not.toHaveTextContent('250');
		page.held.readings[MISO]!.amount = '250';
		saved.release(answered);
		await vi.waitFor(() => expect(row(MISO)).toHaveTextContent('250 g miso'));
	});
});

describe('a line corrected on a phone whose clock is put back (#981)', () => {
	beforeEach(() => refreshed.clear());

	/** What Kamosu holds of the miso once it was changed elsewhere. */
	const changedTo = (page: Awaited<ReturnType<typeof open>>, amount: string) => {
		page.held.readings[MISO]!.amount = amount;
		return page.answerNow(undefined);
	};

	it.each([
		['an hour', HOUR, 2 * MINUTE],
		['ten seconds', 10_000, 2_000],
		['an hour, which has caught up since', HOUR, 2 * HOUR],
	])('gives way to a copy asked for since, put back by %s', async (_, back, until) => {
		const clock = phoneClock();
		const page = await open();
		await correct(MISO, '250');
		clock.putBack(back);
		const newer = changedTo(page, '300');
		clock.pass(1_000);
		const asked = phonesPlace();
		clock.pass(until - 1_000);
		fromThePhone(page, newer, asked);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('300 g miso');
		expect(row(MISO)).not.toHaveTextContent('250 g miso');
	});

	it('gives way to the same copy again once the phone has slept', async () => {
		const clock = phoneClock();
		const page = await open();
		await correct(MISO, '250');
		clock.putBack(HOUR);
		const newer = changedTo(page, '300');
		clock.pass(MINUTE);
		fromThePhone(page, newer, phonesPlace());
		await page.changedElsewhere();
		clock.sleep(20 * MINUTE);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('300 g miso');
	});

	it.each([
		['the phone', fromThePhone],
		['Kamosu', throughThePhone],
	])('stands over a copy %s had handed the page, once the clock caught up', async (_, first) => {
		const clock = phoneClock();
		const page = await open();
		const [older, asked] = [page.answerNow(undefined), phonesPlace()];
		first(page, older, asked);
		await page.changedElsewhere();
		clock.pass(MINUTE);
		await correct(MISO, '250');
		clock.putBack(HOUR);
		clock.pass(2 * HOUR);
		fromThePhone(page, older, asked);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('gives way to a copy of Kamosu’s newer answer, corrected long before', async () => {
		const clock = phoneClock();
		const page = await open();
		await correct(MISO, '250');
		clock.sleep(2 * HOUR);
		const [newer, asked] = [changedTo(page, '300'), phonesPlace()];
		throughThePhone(page, newer);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('300 g miso');
		clock.putBack(HOUR);
		fromThePhone(page, newer, asked);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('300 g miso');
	});

	it('gives way to a copy asked for before the clock was put back', async () => {
		const clock = phoneClock();
		const page = await open();
		await correct(MISO, '250');
		clock.pass(MINUTE);
		const [newer, asked] = [changedTo(page, '300'), phonesPlace()];
		clock.putBack(HOUR);
		fromThePhone(page, newer, asked);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('300 g miso');
	});

	it('stands over a copy asked for before it', async () => {
		const clock = phoneClock();
		const page = await open();
		const [older, asked] = [page.answerNow(undefined), phonesPlace()];
		clock.pass(MINUTE);
		await correct(MISO, '250');
		clock.putBack(HOUR);
		fromThePhone(page, older, asked);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('stands over a copy from before the clock was put back, corrected since', async () => {
		const clock = phoneClock();
		const page = await open();
		clock.pass(MINUTE);
		const [older, asked] = [page.answerNow(undefined), phonesPlace()];
		clock.putBack(HOUR);
		await correct(MISO, '250');
		fromThePhone(page, older, asked);
		await page.changedElsewhere();
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('stands over a copy that had landed before the clock was put back', async () => {
		const clock = phoneClock();
		const page = await open();
		clock.pass(MINUTE);
		fromThePhone(page, page.answerNow(undefined), phonesPlace());
		await page.changedElsewhere();
		clock.putBack(HOUR);
		await correct(MISO, '250');
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('gives way to a copy read while its save was on its way', async () => {
		const clock = phoneClock();
		const saved = heldBack<Answered<'set_reading'>>();
		const page = await open({ set_reading: () => saved.answer });
		await correct(MISO, '250');
		clock.putBack(HOUR);
		const newer = changedTo(page, '300');
		clock.pass(1_000);
		const ask = page.kamosu.client.getRecipe;
		fromThePhone(page, newer, phonesPlace());
		await page.changedElsewhere();
		page.kamosu.client.getRecipe = ask;
		saved.release({
			line_index: 0,
			reading: { amount: '250', unit: 'g', target: 'miso', lineage_id: null },
			measured: null,
		});
		await settle();
		await vi.waitFor(() => expect(row(MISO)).toHaveTextContent('300 g miso'));
	});
});

describe('a line corrected beside a copy the page was never handed (#984)', () => {
	beforeEach(() => refreshed.clear());

	/** The page open on a phone whose own service worker stands before Kamosu. */
	async function onAPhone() {
		const clock = phoneClock();
		const page = await open();
		const phone = throughAWorker(page.kamosu.client);
		const { getRecipe } = page.kamosu.client;
		page.kamosu.client.getRecipe = (input) => {
			page.kamosu.calls.push({ operation: 'get_recipe', input });
			return getRecipe(input);
		};
		return {
			clock,
			page,
			/** Another tab reads the recipe, so the phone keeps a copy this page is not handed. */
			keepsACopy: () => phone.elsewhere('get_recipe', { branch_id: 'b_1' }),
			/** The miso is another amount now, changed on another device. */
			changedTo: (amount: string) => void (page.held.readings[MISO]!.amount = amount),
			/** With no network, the page reads the recipe again: the phone's copy answers. */
			async readsOffline() {
				phone.offline();
				await page.changedElsewhere();
			},
		};
	}

	it('stands over a copy asked for before it, in an hour the clock gave twice', async () => {
		const { clock, keepsACopy, readsOffline } = await onAPhone();
		await keepsACopy();
		clock.pass(10 * MINUTE);
		await correct(MISO, '250');
		clock.putBack(HOUR);
		clock.pass(55 * MINUTE);
		await readsOffline();
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('stands over a copy asked for before it, the clock put back before it and after', async () => {
		const { clock, keepsACopy, readsOffline } = await onAPhone();
		await keepsACopy();
		clock.putBack(HOUR);
		clock.pass(MINUTE);
		await correct(MISO, '250');
		clock.putBack(HOUR);
		clock.pass(MINUTE);
		await readsOffline();
		expect(row(MISO)).toHaveTextContent('250 g miso');
	});

	it('gives way to a copy asked for since, the clock put forward and then back', async () => {
		const { clock, keepsACopy, changedTo, readsOffline } = await onAPhone();
		await correct(MISO, '250');
		clock.putBack(-HOUR);
		clock.pass(MINUTE);
		changedTo('300');
		await keepsACopy();
		clock.putBack(HOUR);
		clock.pass(MINUTE);
		await readsOffline();
		expect(row(MISO)).toHaveTextContent('300 g miso');
	});

	it('gives way to a copy asked for since, the phone asleep before it is first shown', async () => {
		const { clock, keepsACopy, changedTo, readsOffline } = await onAPhone();
		await correct(MISO, '250');
		clock.putBack(HOUR);
		clock.pass(MINUTE);
		changedTo('300');
		await keepsACopy();
		clock.sleep(2 * HOUR);
		await readsOffline();
		expect(row(MISO)).toHaveTextContent('300 g miso');
	});
});

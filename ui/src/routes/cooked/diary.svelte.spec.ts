/**
 * The screen-seam test: Cooked, the cooking diary, against a stand-in Kamosu
 * (#60).
 *
 * The stand-in checks every answer below against the shape the Catalogue
 * declares before the screen sees it, so a test here can lie about the values
 * and never about the shape — rename a field in `src/catalogue.rs` and this
 * fails in the same commit.
 *
 * What it is really for is the part a behaviour test cannot reach, because
 * none of it is an Operation's answer: that an unfinished cooking is **shown
 * and marked** rather than quietly left out, that the mark tells In Progress
 * apart from one somebody walked away from, that a recipe which has left the
 * shelf still reads under the name it was known by with nothing to tap, and
 * that correcting or deleting a cooking happens here without leaving.
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import Unsaid from '#lib/Unsaid.svelte';
import Cooked from './+page.svelte';
import { keepingForTests, renderScreen } from '../../testing/render';
import { MY_KITCHENS, PROMOTED, recipeAnswer } from '../../testing/recipes';
import type { Answered } from '#lib/api/stand-in.js';
import { goesOn, saidThere } from '../../testing/gone-on';
import { heldBack } from '../../testing/held-back';
import { setOff } from '../../testing/navigating.svelte';
import { carrying } from '../../testing/drops';
import { m } from '#lib/paraglide/messages.js';
import { refreshed } from '#lib/offline/device.svelte.js';

/**
 * One Attempt as `edit_attempt` answers it — with everything the Catalogue
 * requires present, and no recipe beside it. The recipe is the diary's own
 * addition, and the seam refuses an answer carrying what the Catalogue does not
 * declare, which is how a test finds out it was about to lie about the shape.
 */
const attempt = (over: Record<string, unknown> = {}) => ({
	id: 'at_1',
	lineage_id: 'l_1',
	person_id: 'p_1',
	version_id: 'v_1',
	current_step_index: 0,
	ticked_ingredients: [],
	ticked_rests: [],
	cooking_yield: null,
	note: null,
	rating: null,
	finished_at: '2026-08-20T19:30:00.000Z',
	resumable: false,
	created_at: '2026-08-20T18:00:00.000Z',
	last_action_at: '2026-08-20T19:30:00.000Z',
	as_cooked: null,
	photographs: [],
	...over,
});

/** One line of the diary: that same Attempt, and the recipe it was cooked from. */
const entry = (over: Record<string, unknown> = {}) => ({
	...attempt(),
	recipe: { branch_id: 'b_1', title: 'Miso Soup', written_yield: null, yield_nouns: null },
	unkept: null,
	...over,
});

describe('the cooking diary', () => {
	it('lists the cookings it was given, under the month each one happened in', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({ id: 'at_2', created_at: '2026-08-20T18:00:00.000Z' }),
					entry({
						id: 'at_1',
						created_at: '2026-07-03T18:00:00.000Z',
						recipe: {
							branch_id: 'b_2',
							title: 'Katsu Curry',
							written_yield: null,
							yield_nouns: null,
						},
					}),
				],
			},
		});

		expect(await screen.findByText('Miso Soup')).toBeInTheDocument();
		expect(screen.getByText('Katsu Curry')).toBeInTheDocument();
		expect(screen.getByText('2 cookings')).toBeInTheDocument();

		// Filed by date, not by dish: that is the whole reason this screen is
		// not the shelf with a different sort on it.
		const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
		expect(headings).toEqual(['August 2026', 'July 2026']);
		// Each month is drawn by `Section` (#762).
		for (const heading of screen.getAllByRole('heading', { level: 2 })) {
			expect(heading.closest('section')).toHaveClass('mt-8');
		}
	});

	it('says how much was cooked, where it was not the recipe as written (#109)', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({
						id: 'at_3',
						cooking_yield: { amount: '24', noun: 'servings' },
						recipe: {
							branch_id: 'b_3',
							title: 'Cookies',
							written_yield: { amount: '12', noun: 'servings' },
							yield_nouns: { one: 'serving', many: 'servings' },
						},
					}),
					entry({
						id: 'at_2',
						cooking_yield: { amount: '2', noun: '' },
						recipe: { branch_id: 'b_2', title: 'Pain', written_yield: null, yield_nouns: null },
					}),
					entry({
						id: 'at_0',
						cooking_yield: { amount: '½', noun: '' },
						recipe: {
							branch_id: 'b_4',
							title: 'Soupe',
							written_yield: { amount: '3', noun: 'servings' },
							yield_nouns: { one: 'serving', many: 'servings' },
						},
					}),
					entry({ id: 'at_1' }),
				],
			},
		});
		expect(
			await screen.findByText('24 servings · the recipe makes 12 servings'),
		).toBeInTheDocument();
		// Halved where counting would land between two servings: still both.
		expect(screen.getByText('×½ · the recipe makes 3 servings')).toBeInTheDocument();
		// A recipe that never said what it makes was multiplied, and says so.
		expect(screen.getByText('×2')).toBeInTheDocument();
		// As written wears nothing: the Miso Soup's line is only its title and date.
		const miso = screen.getByText('Miso Soup').closest('button');
		expect(miso?.textContent).not.toMatch(/servings|×/);
	});

	it('words the noun for its count, on both sides (#737)', async () => {
		const nouns = { one: 'serving', many: 'servings' };
		const four = {
			branch_id: 'b_3',
			title: 'Soup',
			written_yield: { amount: '4', noun: 'servings' },
			yield_nouns: nouns,
		};
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({ id: 'at_3', cooking_yield: { amount: '1', noun: 'servings' }, recipe: four }),
					entry({
						id: 'at_2',
						cooking_yield: { amount: '2', noun: 'servings' },
						recipe: { ...four, written_yield: { amount: '1', noun: 'servings' } },
					}),
					// Not the recipe's own noun, so it scaled nothing and stays as typed.
					entry({ id: 'at_1', cooking_yield: { amount: '1', noun: 'trays' }, recipe: four }),
					// As written: nothing is said.
					entry({ id: 'at_0', recipe: { ...four, title: 'Plain soup' } }),
				],
			},
		});
		expect(await screen.findByText('1 serving · the recipe makes 4 servings')).toBeInTheDocument();
		expect(screen.getByText('2 servings · the recipe makes 1 serving')).toBeInTheDocument();
		expect(screen.getByText('1 trays · the recipe makes 4 servings')).toBeInTheDocument();
		const plain = screen.getByText('Plain soup').closest('button');
		expect(plain?.textContent).not.toMatch(/serving/);
	});

	it('marks a cooking nobody finished, however long ago it was started', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({
						id: 'at_now',
						recipe: { branch_id: 'b_1', title: 'Pain', written_yield: null, yield_nouns: null },
						finished_at: null,
						resumable: true,
					}),
					entry({
						id: 'at_gone_cold',
						recipe: {
							branch_id: 'b_2',
							title: 'Katsu Curry',
							written_yield: null,
							yield_nouns: null,
						},
						finished_at: null,
						resumable: false,
					}),
					entry({
						id: 'at_done',
						recipe: {
							branch_id: 'b_3',
							title: 'Miso Soup',
							written_yield: null,
							yield_nouns: null,
						},
					}),
				],
			},
		});

		// Starting is what makes a cooking real (ADR 0010) — all three are here.
		expect(await screen.findByText('Pain')).toBeInTheDocument();
		expect(screen.getByText('Katsu Curry')).toBeInTheDocument();
		expect(screen.getByText('Miso Soup')).toBeInTheDocument();

		// The two unfinished ones are marked the SAME. They differ only in
		// `resumable`, which says whether resuming is still offered and never
		// whether the cooking happened (ADR 0010) — and `start_attempt` hands
		// either of them straight back. A mark that flipped at seventy-two
		// hours would be describing Kamosu's prompt, not the evening.
		expect(screen.getAllByText('Still cooking')).toHaveLength(2);

		// And the ordinary case wears no mark at all.
		expect(screen.queryByText(/Never finished/)).not.toBeInTheDocument();
	});

	it('shows the date and the verdict on every entry that has one', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({ rating: 'again', created_at: '2026-08-20T18:00:00.000Z' }),
					entry({
						id: 'at_2',
						rating: null,
						created_at: '2026-08-14T18:00:00.000Z',
						recipe: { branch_id: 'b_2', title: 'Pain', written_yield: null, yield_nouns: null },
					}),
				],
			},
		});

		// The date the cooking happened, beside the recipe it was of — its own
		// on every line, since two cookings in one month is the ordinary case.
		// Day-first, as every date in Kamosu is written since #224.
		expect(await screen.findByText('20 August')).toBeInTheDocument();
		expect(screen.getByText('14 August')).toBeInTheDocument();
		expect(screen.getByText('Again')).toBeInTheDocument();

		// A rating is optional and its absence says nothing at all — there is
		// no "unrated" to print (ADR 0015 refuses the arithmetic that would
		// need one).
		expect(screen.getAllByText(/Again|Tweak it|No/)).toHaveLength(1);
	});

	it('still names a recipe that has left the shelf, and offers nothing to tap', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({
						recipe: { branch_id: null, title: 'Miso Soup', written_yield: null, yield_nouns: null },
					}),
				],
			},
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));

		expect(screen.getByText(/no longer on your shelf/)).toBeInTheDocument();
		expect(screen.queryByRole('link', { name: 'Open the recipe' })).not.toBeInTheDocument();
	});

	it('opens onto the recipe it was cooked from, while that recipe is still held', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({
						recipe: {
							branch_id: 'b_1',
							title: 'Miso Soup',
							written_yield: null,
							yield_nouns: null,
						},
					}),
				],
			},
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));

		expect(screen.getByRole('link', { name: 'Open the recipe' })).toHaveAttribute(
			'href',
			'/recipes/b_1',
		);
	});

	it('corrects a cooking in place — an Attempt is its cook’s to edit', async () => {
		const { kamosu } = renderScreen(Cooked, {
			list_attempts: { attempts: [entry({ rating: 'no', note: 'Trop salé.' })] },
			edit_attempt: attempt({ rating: 'again', note: 'Mieux au dashi.' }),
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Again' }));
		await fireEvent.input(screen.getByRole('textbox'), {
			target: { value: 'Mieux au dashi.' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'edit_attempt');
			expect(asked?.input).toMatchObject({
				attempt_id: 'at_1',
				rating: 'again',
				note: 'Mieux au dashi.',
			});
		});

		// The correction shows here without a refetch: editing an Attempt makes
		// no Version and there is no history for it to appear in (ADR 0005).
		expect(await screen.findByText('Mieux au dashi.')).toBeInTheDocument();
	});

	it('sends only what the cook changed, so a note written on the iPad since survives a rating (#833)', async () => {
		const { kamosu } = renderScreen(Cooked, {
			list_attempts: { attempts: [entry({ rating: null, note: null })] },
			edit_attempt: attempt({ rating: 'again', note: 'Écrit sur l’iPad.' }),
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Again' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'edit_attempt');
			expect(asked?.input).toEqual({ attempt_id: 'at_1', rating: 'again' });
		});
	});

	it('compares with what the panel opened with, not a diary read again behind it (#833)', async () => {
		let reads = 0;
		const { kamosu } = renderScreen(Cooked, {
			list_attempts: () => {
				reads += 1;
				// The phone's copy first, then the server's: a note written on the iPad.
				return {
					attempts: [
						entry({ rating: null, note: reads === 1 ? 'Trop salé.' : 'Écrit sur l’iPad.' }),
					],
				};
			},
			edit_attempt: attempt({ rating: 'again', note: 'Écrit sur l’iPad.' }),
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		refreshed.set('list_attempts', (refreshed.get('list_attempts') ?? 0) + 1);
		await vi.waitFor(() => expect(reads).toBe(2));
		await fireEvent.click(screen.getByRole('button', { name: 'Again' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'edit_attempt');
			expect(asked?.input).toEqual({ attempt_id: 'at_1', rating: 'again' });
		});
	});

	it('closes with nothing sent when nothing was changed (#833)', async () => {
		const { kamosu } = renderScreen(Cooked, {
			list_attempts: { attempts: [entry({ rating: 'no', note: 'Trop salé.' })] },
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		await vi.waitFor(() =>
			expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument(),
		);
		expect(kamosu.calls.some((call) => call.operation === 'edit_attempt')).toBe(false);
	});

	it('shows a cooking’s photographs and adds one beside them (#77)', async () => {
		const keeping = keepingForTests();
		const { kamosu } = renderScreen(
			Cooked,
			{
				list_attempts: { attempts: [entry({ photographs: ['p_plate'] })] },
				edit_attempt: attempt({ photographs: ['p_plate', 'local:0000000000000001'] }),
				instance_status: {
					version: '0.1.0',
					setup_complete: true,
					password_minimum: 15,
					passkey_origin: null,
					demo: false,
				},
			},
			keeping,
		);

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		expect(screen.getByRole('heading', { name: 'Photographs' })).toBeInTheDocument();
		const shown = await screen.findAllByAltText('A photograph of this cooking');
		expect(shown.map((image) => image.getAttribute('src'))).toEqual([
			'/api/photographs/p_plate/card',
		]);

		const picture = new File(['a plate'], 'plate.jpg', { type: 'image/jpeg' });
		await fireEvent.change(screen.getByLabelText('Add another'), {
			target: { files: [picture] },
		});
		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'edit_attempt');
			expect(asked?.input).toEqual({
				attempt_id: 'at_1',
				add_photographs: ['local:0000000000000001'],
			});
		});
		await vi.waitFor(() =>
			expect(screen.getAllByAltText('A photograph of this cooking')).toHaveLength(2),
		);
	});

	it('asks before deleting a cooking, and takes it out of the diary once it has', async () => {
		const { kamosu } = renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({
						id: 'at_1',
						recipe: {
							branch_id: 'b_1',
							title: 'Miso Soup',
							written_yield: null,
							yield_nouns: null,
						},
					}),
					entry({
						id: 'at_2',
						recipe: {
							branch_id: 'b_2',
							title: 'Katsu Curry',
							written_yield: null,
							yield_nouns: null,
						},
					}),
				],
			},
			delete_attempt: { deleted: true },
		});

		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete this cooking' }));

		// Deleting a cooking is how a false start is undone, so it is offered
		// plainly — and asked about once, because it does not come back.
		expect(screen.getByText(/gone for good/)).toBeInTheDocument();
		expect(kamosu.calls.some((call) => call.operation === 'delete_attempt')).toBe(false);

		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		await vi.waitFor(() => {
			const asked = kamosu.calls.find((call) => call.operation === 'delete_attempt');
			expect(asked?.input).toMatchObject({ attempt_id: 'at_1' });
		});
		await vi.waitFor(() => {
			expect(screen.queryByText('Miso Soup')).not.toBeInTheDocument();
		});
		expect(screen.getByText('Katsu Curry')).toBeInTheDocument();
	});

	it('says the diary is empty rather than that it failed, when nothing has been cooked', async () => {
		renderScreen(Cooked, { list_attempts: { attempts: [] } });

		expect(await screen.findByText(/Nothing cooked yet/)).toBeInTheDocument();
	});

	it('says so when the diary could not be read', async () => {
		renderScreen(Cooked, { list_attempts: { refuse: 'internal' } });

		const said = await screen.findByRole('alert');
		expect(within(said).getByText(/diary could not be read/)).toBeInTheDocument();
	});
});

/**
 * A cooking's picture made the recipe's (#110, option A): tap it in the diary,
 * say where on the recipe, and read what that does before it is done.
 */
describe('putting a cooking’s picture on the recipe', () => {
	const open = async (answers: Parameters<typeof renderScreen>[1] = {}) => {
		const rendered = renderScreen(
			Cooked,
			{
				list_attempts: { attempts: [entry({ photographs: ['p_plate', 'p_pot'] })] },
				get_recipe: recipeAnswer(),
				list_kitchens: MY_KITCHENS,
				promote_attempt_photograph: PROMOTED,
				...answers,
			},
			keepingForTests(),
		);
		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		return rendered;
	};
	const sheet = () => screen.findByRole('dialog', { name: 'Use a cooking photo on the recipe' });

	it('makes a tapped photograph the Main Photo, saying first what that does', async () => {
		const { kamosu } = await open();
		expect(screen.getByText('Tap a photo to put it on the recipe.')).toBeInTheDocument();

		await fireEvent.click(
			screen.getAllByRole('button', { name: 'Put this photo on the recipe' })[1],
		);
		const on = within(await sheet());
		// Nothing is said, and nothing can be pressed, until a place is picked.
		expect(
			await on.findByRole('button', {
				name: "The recipe's photo Instead of the Cover it wears now",
			}),
		).toBeInTheDocument();
		expect(on.queryByText(/stops being private/)).not.toBeInTheDocument();
		expect(on.getByRole('button', { name: 'Use this photo' })).toBeDisabled();

		await fireEvent.click(on.getByRole('button', { name: /The recipe's photo/ }));
		// A Version, and a picture that stops being private: both, beside the button.
		expect(on.getByText('This will save')).toBeInTheDocument();
		expect(
			on.getByText(
				'Saving adds a Version to your Miso Soup, in your Cookbook. It shows in the history like any edit.',
			),
		).toBeInTheDocument();
		expect(on.getByText(/The photo stops being private/)).toBeInTheDocument();

		await fireEvent.click(on.getByRole('button', { name: 'Use this photo' }));
		await vi.waitFor(() =>
			expect(
				kamosu.calls.find((call) => call.operation === 'promote_attempt_photograph')?.input,
			).toEqual({
				attempt_id: 'at_1',
				photograph_id: 'p_pot',
				branch_id: 'b_1',
				step_index: null,
			}),
		);
		expect(await screen.findByText('It is on the recipe now.')).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		// Promoting is not moving: the cooking still holds both pictures.
		expect(screen.getAllByAltText('A photograph of this cooking')).toHaveLength(2);
	});

	it('puts it on a named Step, by that Step’s place in the recipe', async () => {
		const { kamosu } = await open();
		await fireEvent.click(
			screen.getAllByRole('button', { name: 'Put this photo on the recipe' })[0],
		);
		const on = within(await sheet());
		await fireEvent.click(await on.findByText("A step's photo…"));
		// Steps are numbered as the recipe numbers them — the section heading
		// takes no number — and a Step that already has a picture says so.
		const whisk = on.getByRole('button', { name: /Whisk in the miso/ });
		expect(within(whisk).getByText('2')).toBeInTheDocument();
		expect(within(whisk).getByText('has one')).toBeInTheDocument();
		await fireEvent.click(whisk);
		await fireEvent.click(on.getByRole('button', { name: 'Use this photo' }));

		await vi.waitFor(() =>
			expect(
				kamosu.calls.find((call) => call.operation === 'promote_attempt_photograph')?.input,
			).toMatchObject({ photograph_id: 'p_plate', step_index: 2 }),
		);
	});

	it('says it will start your own copy on a recipe somebody else writes', async () => {
		const { kamosu } = await open({
			get_recipe: recipeAnswer({ writes: false }),
			promote_attempt_photograph: { ...PROMOTED, branch_id: 'b_copy', copied: true },
		});
		await fireEvent.click(
			screen.getAllByRole('button', { name: 'Put this photo on the recipe' })[0],
		);
		const on = within(await sheet());
		await fireEvent.click(await on.findByRole('button', { name: /The recipe's photo/ }));
		expect(on.getByText('This will start your own copy')).toBeInTheDocument();
		expect(
			on.getByText(
				'This recipe is in Stéphane’s Cookbook, so your changes go into your own copy of Miso Soup, in your Cookbook. Stéphane’s stays as it is.',
			),
		).toBeInTheDocument();
		await fireEvent.click(on.getByRole('button', { name: 'Start my own copy' }));

		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'promote_attempt_photograph')).toBe(
				true,
			),
		);
		expect(
			await screen.findByText('It is on your own copy of the recipe now.'),
		).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Open your copy' })).toHaveAttribute(
			'href',
			'/recipes/b_copy',
		);
	});

	it('says a copy starts because the recipe was sent to you (#132)', async () => {
		await open({ get_recipe: recipeAnswer({ writes: false, arrived: true }) });
		await fireEvent.click(
			screen.getAllByRole('button', { name: 'Put this photo on the recipe' })[0],
		);
		const on = within(await sheet());
		await fireEvent.click(await on.findByRole('button', { name: /The recipe's photo/ }));
		expect(on.getByText('This will start your own copy')).toBeInTheDocument();
		expect(
			on.getByText(
				'You were sent this recipe, so your changes go into your own copy of Miso Soup, in your Cookbook. The one you were sent stays as it arrived.',
			),
		).toBeInTheDocument();
	});

	it('says why, and keeps the sheet open, when the Core refuses', async () => {
		await open({
			promote_attempt_photograph: {
				refuse: 'bad_request',
				message: 'that Photograph is not one of this Attempt’s',
			},
		});
		await fireEvent.click(
			screen.getAllByRole('button', { name: 'Put this photo on the recipe' })[0],
		);
		const on = within(await sheet());
		await fireEvent.click(await on.findByRole('button', { name: /The recipe's photo/ }));
		await fireEvent.click(on.getByRole('button', { name: 'Use this photo' }));
		expect(await on.findByRole('alert')).toHaveTextContent(/not one of this Attempt/);
		expect(screen.queryByText('It is on the recipe now.')).not.toBeInTheDocument();
	});

	it('says a photo that was not put on it on the page the cook went on to (#945)', async () => {
		const put = heldBack<Answered<'promote_attempt_photograph'>>();
		await open({ promote_attempt_photograph: () => put.answer });
		await fireEvent.click(
			screen.getAllByRole('button', { name: 'Put this photo on the recipe' })[0],
		);
		const on = within(await sheet());
		await fireEvent.click(await on.findByRole('button', { name: /The recipe's photo/ }));
		await fireEvent.click(on.getByRole('button', { name: 'Use this photo' }));
		goesOn();
		put.release({ refuse: 'internal', message: 'The disk is full.' });
		expect(await saidThere('The photo was not put on Miso Soup')).toHaveTextContent(
			'The disk is full.',
		);
	});

	it('offers nothing on a cooking with no photographs, the ordinary case', async () => {
		await open({ list_attempts: { attempts: [entry()] } });
		expect(screen.queryByText('Tap a photo to put it on the recipe.')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Put this photo on the recipe' })).toBeNull();
	});

	it('offers nothing while a picture is still only on this phone, or the recipe has gone', async () => {
		await open({
			list_attempts: {
				attempts: [
					entry({ id: 'at_1', photographs: ['local:0000000000000001'] }),
					entry({
						id: 'at_2',
						photographs: ['p_plate'],
						recipe: { branch_id: null, title: 'Gone Soup', written_yield: null, yield_nouns: null },
					}),
				],
			},
		});
		expect(screen.queryByRole('button', { name: 'Put this photo on the recipe' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: /Gone Soup/ }));
		expect(screen.queryByRole('button', { name: 'Put this photo on the recipe' })).toBeNull();
		expect(screen.queryByText('Tap a photo to put it on the recipe.')).not.toBeInTheDocument();
	});
});

describe('a photograph added in a Demo (#403)', () => {
	it('stands where it would go, saying the demo keeps none', async () => {
		renderScreen(
			Cooked,
			{
				list_attempts: { attempts: [entry({ photographs: ['p_plate'] })] },
				edit_attempt: attempt({ photographs: ['p_plate'] }),
				instance_status: {
					version: '0.1.0',
					setup_complete: true,
					password_minimum: 15,
					passkey_origin: null,
					demo: true,
				},
			},
			keepingForTests(),
		);
		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		await fireEvent.change(screen.getByLabelText('Add another'), {
			target: { files: [new File(['a plate'], 'plate.jpg', { type: 'image/jpeg' })] },
		});
		await vi.waitFor(() =>
			expect(screen.getAllByAltText('A photograph of this cooking')).toHaveLength(2),
		);
		expect(
			await screen.findByText(/This is a demo, so photographs aren't kept/),
		).toBeInTheDocument();
	});
});

describe('dropping a photograph on a cooking (#205)', () => {
	async function opened() {
		const drawn = renderScreen(
			Cooked,
			{
				list_attempts: { attempts: [entry({ photographs: ['p_plate'] })] },
				edit_attempt: attempt({ photographs: ['p_plate', 'local:0000000000000001'] }),
				instance_status: {
					version: '0.1.0',
					setup_complete: true,
					password_minimum: 15,
					passkey_origin: null,
					demo: false,
				},
			},
			keepingForTests(),
		);
		await fireEvent.click(await screen.findByRole('button', { name: /Miso Soup/ }));
		return { ...drawn, place: screen.getByRole('heading', { name: 'Photographs' }) };
	}

	it('adds a dropped photograph to the cooking, as Add another does', async () => {
		const { kamosu, place } = await opened();
		const dataTransfer = carrying({
			files: [new File(['a plate'], 'plate.jpg', { type: 'image/jpeg' })],
		});
		await fireEvent.dragEnter(place, { dataTransfer });
		expect(screen.getByText('Drop to add it')).toBeInTheDocument();
		expect(await fireEvent.dragOver(place, { dataTransfer })).toBe(false);
		await fireEvent.drop(place, { dataTransfer });
		expect(screen.queryByText('Drop to add it')).not.toBeInTheDocument();
		await vi.waitFor(() =>
			expect(kamosu.calls.find((call) => call.operation === 'edit_attempt')?.input).toEqual({
				attempt_id: 'at_1',
				add_photographs: ['local:0000000000000001'],
			}),
		);
	});

	it('refuses anything else in words and changes nothing', async () => {
		const { kamosu, place } = await opened();
		const dataTransfer = carrying({
			files: [new File(['%PDF'], 'tarte.pdf', { type: 'application/pdf' })],
		});
		await fireEvent.dragEnter(place, { dataTransfer });
		expect(screen.getByText('Only a photograph')).toBeInTheDocument();
		await fireEvent.drop(place, { dataTransfer });
		expect(screen.getByRole('alert')).toHaveTextContent(
			"That didn't go anywhere. A cooking's photograph has to be a picture.",
		);
		expect(kamosu.calls.some((call) => call.operation === 'edit_attempt')).toBe(false);
	});
});

describe('keeping a tweaked cooking as a Version, from the diary (#210)', () => {
	const line = (kind: string, text: string, index: number) => ({ kind, text, index });

	/** A cooking with more panko than the recipe says, and the water left out. */
	const AS_COOKED = {
		version_id: 'v_cooked',
		content: {
			title: 'Chicken Katsu Curry',
			yield: null,
			prep_time_minutes: null,
			cook_time_minutes: null,
			note: null,
			main_photo: null,
			nutrition: null,
			source: null,
			ingredients: [{ kind: 'ingredient' as const, text: '2 cups panko' }],
			steps: [{ kind: 'step' as const, text: 'Coat the chicken in panko.', photo: null }],
		},
		against: {
			ingredients: [
				{
					kind: 'ingredient',
					state: 'changed' as const,
					from_branch_point: true,
					place: { mine: 0, theirs: 0 },
					mine: line('ingredient', '1 cup panko', 0),
					theirs: line('ingredient', '2 cups panko', 0),
				},
				{
					kind: 'ingredient',
					state: 'only-mine' as const,
					from_branch_point: true,
					place: { mine: 1, theirs: 1 },
					mine: line('ingredient', '800 ml water', 1),
					theirs: null,
				},
			],
			steps: [
				{
					kind: 'step',
					state: 'same' as const,
					from_branch_point: true,
					place: { mine: 0, theirs: 0 },
					mine: line('step', 'Coat the chicken in panko.', 0),
					theirs: line('step', 'Coat the chicken in panko.', 0),
				},
			],
		},
		promotion_declined: false,
		// Not read here: what the cooking screen scales (#713).
		readings: [],
		measured: { ingredients: [], scaled_to: null },
	};

	/** Where the Core says the changes would be kept: the cook's own recipe. */
	const UNKEPT = {
		branch_id: 'b_1',
		moved_on: false,
		writes: true,
		mine: true,
		arrived: false,
		cookbook: { id: 'c_1', name: null, authors: [{ person_id: 'p_1', name: 'Stéphane' }] },
	};

	const tweaked = (over: Record<string, unknown> = {}) =>
		entry({
			recipe: {
				branch_id: 'b_1',
				title: 'Chicken Katsu Curry',
				written_yield: null,
				yield_nouns: null,
			},
			as_cooked: AS_COOKED,
			unkept: UNKEPT,
			...over,
		});

	const openTweaked = async (answers: Record<string, unknown> = {}, over = {}) => {
		const rendered = renderScreen(Cooked, {
			list_attempts: { attempts: [tweaked(over)] },
			promote_as_cooked: PROMOTED,
			...answers,
		});
		await fireEvent.click(await screen.findByRole('button', { name: /chicken katsu curry/i }));
		return rendered;
	};

	it('shows what the cooking changed, and offers to keep it', async () => {
		await openTweaked();

		const section = screen.getByRole('heading', { name: 'What you changed' }).parentElement!;
		expect(within(section).getByText('2 cups panko')).toBeInTheDocument();
		expect(within(section).getByText('1 cup panko')).toHaveClass('line-through');
		expect(within(section).getByText('You left this out')).toBeInTheDocument();
		expect(within(section).getByText('800 ml water')).toHaveClass('line-through');
		expect(
			within(section).getByRole('button', { name: 'Keep it as a new Version' }),
		).toBeInTheDocument();
	});

	it('keeps nothing on the first tap, and the same Version the recipe page would on the second', async () => {
		const { kamosu } = await openTweaked();

		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
		expect(kamosu.calls.some((call) => call.operation === 'promote_as_cooked')).toBe(false);

		await fireEvent.click(screen.getByRole('button', { name: 'Save as a new Version' }));
		await vi.waitFor(() => {
			expect(kamosu.calls.find((call) => call.operation === 'promote_as_cooked')?.input).toEqual({
				attempt_id: 'at_1',
				branch_id: 'b_1',
			});
		});

		// Kept: the entry says so and links to the recipe, and offers nothing more.
		const said = await screen.findByText(/Kept\. It's a new Version of the recipe now\./);
		expect(within(said).getByRole('link', { name: 'Open the recipe' })).toHaveAttribute(
			'href',
			'/recipes/b_1',
		);
		expect(screen.queryByRole('button', { name: 'Keep it as a new Version' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Save as a new Version' })).toBeNull();
	});

	it('keeps two cookings in one visit, each saying so and neither offered again', async () => {
		const { kamosu } = renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					tweaked({ id: 'at_2', created_at: '2026-08-21T18:00:00.000Z' }),
					tweaked({
						id: 'at_1',
						recipe: {
							branch_id: 'b_1',
							title: 'Miso Soup',
							written_yield: null,
							yield_nouns: null,
						},
					}),
				],
			},
			promote_as_cooked: PROMOTED,
		});
		for (const name of [/chicken katsu curry/i, /miso soup/i]) {
			await fireEvent.click(await screen.findByRole('button', { name }));
			await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
			await fireEvent.click(screen.getByRole('button', { name: 'Save as a new Version' }));
			expect(await screen.findByText(/Kept\. It's a new Version/)).toBeInTheDocument();
		}
		expect(
			kamosu.calls
				.filter((call) => call.operation === 'promote_as_cooked')
				.map((call) => (call.input as { attempt_id: string }).attempt_id),
		).toEqual(['at_2', 'at_1']);

		// Back on the first: it still says it was kept, and offers nothing.
		await fireEvent.click(screen.getByRole('button', { name: /chicken katsu curry/i }));
		expect(screen.getByText(/Kept\. It's a new Version/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Keep it as a new Version' })).toBeNull();
	});

	it('answers nothing with Not now: the offer is still there (the choice of 10 October 2026)', async () => {
		const { kamosu } = await openTweaked();

		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Not now' }));

		expect(screen.getByRole('button', { name: 'Keep it as a new Version' })).toBeInTheDocument();
		expect(kamosu.calls.some((call) => call.operation === 'decline_promotion')).toBe(false);
		expect(kamosu.calls.some((call) => call.operation === 'promote_as_cooked')).toBe(false);
	});

	it('still offers a cooking left in the diary from the recipe page', async () => {
		await openTweaked({}, { as_cooked: { ...AS_COOKED, promotion_declined: true } });
		expect(screen.getByRole('button', { name: 'Keep it as a new Version' })).toBeInTheDocument();
	});

	it('says first that the recipe has changed since, where it has', async () => {
		await openTweaked({}, { unkept: { ...UNKEPT, moved_on: true } });
		expect(screen.queryByText(/recipe has changed since you cooked it/i)).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
		expect(screen.getByText(/recipe has changed since you cooked it/i)).toBeInTheDocument();
	});

	it('starts a copy on a recipe that was sent, saying so first, and links to the copy', async () => {
		const { kamosu } = await openTweaked(
			{ promote_as_cooked: { ...PROMOTED, branch_id: 'b_copy', copied: true } },
			{ unkept: { ...UNKEPT, writes: false, arrived: true } },
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as your own copy' }));
		expect(screen.getByText(/will start your own copy/i)).toBeInTheDocument();
		expect(screen.getByText(/You were sent this recipe/)).toHaveTextContent('Chicken Katsu Curry');

		await fireEvent.click(screen.getByRole('button', { name: 'Start my own copy' }));
		await vi.waitFor(() => {
			expect(kamosu.calls.some((call) => call.operation === 'promote_as_cooked')).toBe(true);
		});
		const said = await screen.findByText(/Kept, on your own copy of the recipe\./);
		expect(within(said).getByRole('link', { name: 'Open your copy' })).toHaveAttribute(
			'href',
			'/recipes/b_copy',
		);
	});

	it('shows no offer on a cooking that followed the recipe, or whose changes are kept', async () => {
		renderScreen(Cooked, {
			list_attempts: {
				attempts: [
					entry({
						id: 'at_2',
						recipe: {
							branch_id: 'b_2',
							title: 'Miso Soup',
							written_yield: null,
							yield_nouns: null,
						},
					}),
					// Changed and already a Version: the Core answers nothing unkept.
					tweaked({ unkept: null }),
				],
			},
		});
		for (const name of [/miso soup/i, /chicken katsu curry/i]) {
			await fireEvent.click(await screen.findByRole('button', { name }));
			expect(screen.queryByRole('heading', { name: 'What you changed' })).toBeNull();
			expect(screen.queryByRole('button', { name: /keep it as/i })).toBeNull();
		}
	});

	it('waits for the server in words when there is none', async () => {
		Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
		try {
			await openTweaked();
			expect(
				screen.getByRole('button', { name: /keeping it waits for the server/i }),
			).toBeDisabled();
			expect(screen.queryByRole('button', { name: 'Keep it as a new Version' })).toBeNull();
			// What was changed is on the phone and is shown all the same.
			expect(screen.getByText('2 cups panko')).toBeInTheDocument();
		} finally {
			Reflect.deleteProperty(navigator, 'onLine');
		}
	});

	it('says so and keeps the offer when the Core refuses', async () => {
		await openTweaked({ promote_as_cooked: { refuse: 'not_found' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save as a new Version' }));

		expect(await screen.findByRole('alert')).toHaveTextContent(/could not keep it/i);
		expect(screen.getByRole('button', { name: 'Save as a new Version' })).toBeInTheDocument();
	});

	it('says it on the page the cook went on to, naming the recipe (#945)', async () => {
		const kept = heldBack<Answered<'promote_as_cooked'>>();
		const { kamosu } = await openTweaked({ promote_as_cooked: () => kept.answer });
		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save as a new Version' }));
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'promote_as_cooked')).toBe(true),
		);

		goesOn();
		kept.release({ refuse: 'not_found' });
		expect(await saidThere('Your changes were not kept in Chicken Katsu Curry')).toHaveTextContent(
			/could not keep it/i,
		);
	});

	it("says a Demo's refusal in the Demo's words, with the way to installing (#407)", async () => {
		await openTweaked({ promote_as_cooked: { refuse: 'bad_request', reason: 'demo' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Keep it as a new Version' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save as a new Version' }));

		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent(m.demo_refused());
		expect(within(said).getByRole('link', { name: m.demo_refused_install() })).toBeInTheDocument();
	});
});

describe('a change to a cooking refused once the cook has gone on (#993)', () => {
	const REFUSED = { refuse: 'internal', message: 'The disk is full.' } as const;

	/** Two cookings, the Miso Soup open, and what a write answers held back. */
	async function openOf(operation: 'edit_attempt' | 'delete_attempt') {
		const written = heldBack<never>();
		const { kamosu } = renderScreen(
			Cooked,
			{
				list_attempts: {
					attempts: [
						entry(),
						entry({
							id: 'at_2',
							recipe: {
								branch_id: 'b_2',
								title: 'Katsu Curry',
								written_yield: null,
								yield_nouns: null,
							},
						}),
					],
				},
				[operation]: () => written.answer,
			},
			keepingForTests(),
		);
		await toggle('Miso Soup');
		return {
			kamosu,
			refuse: () => written.release(REFUSED as never),
			asked: () =>
				vi.waitFor(() =>
					expect(kamosu.calls.some((call) => call.operation === operation)).toBe(true),
				),
		};
	}
	const toggle = async (title: string) =>
		fireEvent.click((await screen.findByText(title)).closest('button')!);
	const press = async (name: string) => fireEvent.click(screen.getByRole('button', { name }));
	const writeANote = async (note: string) => {
		await fireEvent.input(screen.getByLabelText('Note'), { target: { value: note } });
		await press(m.cooked_save());
	};
	const NOT_CHANGED = 'Your cooking of Miso Soup was not changed';

	it('says a note on the next page, and gives its words to copy', async () => {
		const copied = vi.fn(async () => {});
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: copied },
			configurable: true,
		});
		const { refuse, asked } = await openOf('edit_attempt');
		await writeANote('Less miso.\nMore clams.');
		await asked();
		goesOn();
		refuse();

		const said = await saidThere(NOT_CHANGED);
		expect(said).toHaveTextContent('The disk is full. What you wrote is still here.');
		expect(said).toHaveTextContent('Less miso. More clams.');
		await fireEvent.click(within(said).getByRole('button', { name: 'Copy what I wrote' }));
		expect(copied).toHaveBeenCalledWith('Less miso.\nMore clams.');
		expect(await within(said).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
		await fireEvent.click(within(said).getByRole('button', { name: 'Got it' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('says a rating on the next page, with the way to the recipe', async () => {
		const { refuse, asked } = await openOf('edit_attempt');
		await press(m.rating_again());
		await press(m.cooked_save());
		await asked();
		goesOn();
		refuse();
		const said = await saidThere(NOT_CHANGED);
		expect(said).not.toHaveTextContent('What you wrote is still here.');
		expect(within(said).getByRole('button', { name: 'Open the recipe' })).toBeInTheDocument();
	});

	it('says a photo on the next page', async () => {
		const { refuse, asked } = await openOf('edit_attempt');
		await fireEvent.change(document.querySelector('input[type=file]')!, {
			target: { files: [new File(['x'], 'soup.jpg', { type: 'image/jpeg' })] },
		});
		await asked();
		goesOn();
		refuse();
		expect(
			await saidThere('The photo was not added to your cooking of Miso Soup'),
		).toHaveTextContent('The disk is full.');
	});

	it('says a delete on the next page', async () => {
		const { refuse, asked } = await openOf('delete_attempt');
		await press(m.cooked_delete());
		await press(m.cooked_delete_yes());
		await asked();
		goesOn();
		refuse();
		expect(await saidThere('Your cooking of Miso Soup was not deleted')).toHaveTextContent(
			'The disk is full.',
		);
	});

	it.each([
		['a note', 'edit_attempt', () => writeANote('Less miso.'), NOT_CHANGED],
		[
			'a delete',
			'delete_attempt',
			async () => {
				await press(m.cooked_delete());
				await press(m.cooked_delete_yes());
			},
			'Your cooking of Miso Soup was not deleted',
		],
	] as const)(
		'says %s while the next page is still being fetched',
		async (_, operation, act, name) => {
			const { refuse, asked } = await openOf(operation);
			await act();
			await asked();
			setOff('/cooked', '/recipes');
			refuse();
			await screen.findByRole('alert');
			goesOn();
			await saidThere(name);
		},
	);

	it('says a note on a cooking the diary turns out to have lost', async () => {
		const { kamosu, refuse, asked } = await openOf('edit_attempt');
		await writeANote('Less miso.');
		await asked();
		render(Unsaid, { props: { pathname: '/cooked' } });
		// The phone's own copy was on screen, and the server's lacks the cooking.
		kamosu.answer('list_attempts', { attempts: [] });
		refreshed.set('list_attempts', (refreshed.get('list_attempts') ?? 0) + 1);
		await vi.waitFor(() => expect(screen.queryByLabelText('Note')).toBeNull());
		refuse();
		expect(await saidThere(NOT_CHANGED)).toHaveTextContent('Less miso.');
	});

	it('warns that the words go, until they are copied, and keeps the button under the finger', async () => {
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: async () => {} },
			configurable: true,
		});
		const { refuse, asked } = await openOf('edit_attempt');
		await writeANote('Less miso.');
		await asked();
		goesOn();
		refuse();
		const said = within(await saidThere(NOT_CHANGED));
		expect(said.getByRole('button', { name: 'Drop my changes' })).toHaveClass('loses');
		const copy = said.getByRole('button', { name: 'Copy what I wrote' });
		copy.focus();
		await fireEvent.click(copy);
		expect(await said.findByRole('button', { name: 'Copied' })).toHaveFocus();
		expect(said.queryByRole('button', { name: 'Drop my changes' })).toBeNull();
	});

	it('is not said under another cooking opened since', async () => {
		const { refuse, asked } = await openOf('edit_attempt');
		await writeANote('Less miso.');
		await asked();
		await toggle('Katsu Curry');
		render(Unsaid, { props: { pathname: '/cooked' } });
		refuse();
		expect(await saidThere(NOT_CHANGED)).toHaveTextContent('Less miso.');
		expect(screen.queryByText(m.cooked_write_failed(), { exact: false })).toBeNull();
	});

	it('is said on the card where the same cooking was closed and opened again', async () => {
		const { refuse, asked } = await openOf('edit_attempt');
		await writeANote('Less miso.');
		await asked();
		await toggle('Miso Soup');
		await toggle('Miso Soup');
		render(Unsaid, { props: { pathname: '/cooked' } });
		refuse();
		// The box holds the old note again, so the words are on the card.
		expect(await saidThere(NOT_CHANGED)).toHaveTextContent('Less miso.');
	});

	it('is said in place to a cook who stayed, and on no card', async () => {
		const { refuse } = await openOf('edit_attempt');
		await writeANote('Less miso.');
		refuse();
		expect(await screen.findByRole('alert')).toHaveTextContent('The disk is full.');
		goesOn();
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

describe('a change to a cooking answered once another panel is open (#995)', () => {
	const SECOND = entry({
		id: 'at_2',
		recipe: { branch_id: 'b_2', title: 'Katsu Curry', written_yield: null, yield_nouns: null },
	});
	const toggle = async (title: string) =>
		fireEvent.click((await screen.findByText(title)).closest('button')!);
	const press = async (name: string) => fireEvent.click(screen.getByRole('button', { name }));
	const note = () => screen.getByLabelText<HTMLTextAreaElement>('Note');
	const type = (value: string) => fireEvent.input(note(), { target: { value } });
	const throwAway = async () => {
		await press(m.cooked_delete());
		await press(m.cooked_delete_yes());
	};
	const settled = () => new Promise((wake) => setTimeout(wake, 20));

	/** The Miso Soup open, its note changed or itself deleted, and the answer held back. */
	async function pressed(what: 'a save' | 'a delete') {
		const edited = heldBack<never>();
		const deleted = heldBack<never>();
		renderScreen(Cooked, {
			list_attempts: { attempts: [entry({ note: 'Too salty.' }), SECOND] },
			edit_attempt: () => edited.answer,
			delete_attempt: () => deleted.answer,
		});
		await toggle('Miso Soup');
		if (what === 'a save') {
			await type('Less miso.');
			await press(m.cooked_save());
		} else await throwAway();
		return async () => {
			edited.release({ ...attempt(), note: 'Less miso.', rating: 'again' } as never);
			deleted.release({ deleted: true } as never);
			await settled();
		};
	}

	it.each(['a save', 'a delete'] as const)(
		'leaves the other cooking open with its note, after %s',
		async (what) => {
			const answer = await pressed(what);
			await toggle('Katsu Curry');
			await type('More curry.');
			await answer();
			expect(note()).toHaveValue('More curry.');
			// What was asked was done all the same.
			if (what === 'a save') expect(screen.getByText('Less miso.')).toBeInTheDocument();
			else expect(screen.queryByText('Miso Soup')).toBeNull();
		},
	);

	it.each(['a save', 'a delete'] as const)('closes its own panel, after %s', async (what) => {
		const answer = await pressed(what);
		await answer();
		expect(screen.queryByLabelText('Note')).toBeNull();
	});

	it('leaves the same cooking open where it was opened again, with what was typed since', async () => {
		const answer = await pressed('a save');
		await toggle('Miso Soup');
		await toggle('Miso Soup');
		await type('Too salty. More clams.');
		await answer();
		expect(note()).toHaveValue('Too salty. More clams.');
	});

	it('shows what was saved in the same cooking opened again, where nothing was typed since', async () => {
		const answer = await pressed('a save');
		await toggle('Miso Soup');
		await toggle('Miso Soup');
		expect(note()).toHaveValue('Too salty.');
		await answer();
		expect(note()).toHaveValue('Less miso.');
		expect(screen.getByRole('button', { name: m.rating_again() })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
	});
});

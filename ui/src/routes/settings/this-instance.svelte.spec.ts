/**
 * The screen-seam test: Settings' This instance pages, which were the
 * Operator's screen (#103) until #469, against a stand-in Kamosu.
 *
 * The answers below are checked against the Catalogue before the screen sees
 * them, so this cannot quietly keep passing against a shape the Core no longer
 * serves. That is not hypothetical here: `list_backups` was declared to answer
 * a Backup's `tier` while the Core has always sent `slot`, and a test written
 * against the declaration passed while the real screen would have rendered a
 * blank. The declaration is now `slot`, and this file asserts the word.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, fireEvent, within, waitFor } from '@testing-library/svelte';
import People from './people/+page.svelte';
import Backups from './backups/+page.svelte';
import Runner from './runner/+page.svelte';
import Address from './address/+page.svelte';
import Meaning from './meaning/+page.svelte';
import Upkeep from './upkeep/+page.svelte';
import { renderScreen, type ScreenComponent } from '../../testing/render';
import type { Answers } from '#lib/api/stand-in.js';
import { setLocale } from '#lib/paraglide/runtime.js';
import type {
	ListBackupsOutput,
	ListFoodsOutput,
	RereadIngredientLinesOutput,
} from '#lib/api/catalogue.js';

type Food = ListFoodsOutput['foods'][number];

const food = (over: Partial<Food> & Pick<Food, 'id'>): Food => ({
	name: null,
	language: null,
	names: [],
	cup_weight_grams: null,
	nutrition: null,
	reading_count: 0,
	...over,
});

const flour = food({ id: 'f_flour', name: 'flour', language: 'en', reading_count: 9 });
const farine = food({ id: 'f_farine', name: 'farine', language: 'fr', reading_count: 5 });

/**
 * An instance in the state most instances are in: two accounts, three Backups,
 * an empty worklist, and every Food in use.
 */
const quiet: Answers = {
	get_person: { person_id: 'p_1', name: 'Stéphane', is_operator: true },
	list_accounts: {
		accounts: [
			{
				name: 'Stéphane',
				is_operator: true,
				disabled: false,
				is_you: true,
				created_at: '2026-01-04T10:00:00Z',
			},
			{
				name: 'Camille',
				is_operator: false,
				disabled: false,
				is_you: false,
				created_at: '2026-09-21T10:00:00Z',
			},
		],
	},
	list_backups: {
		backups: [
			{
				name: 'kamosu-backup-daily-20260920T175418Z.zip',
				slot: 'daily',
				taken_at: '2026-09-20T17:54:18Z',
				size_bytes: 21_895_835,
			},
		],
		paused: false,
		last_failure: null,
	},
	list_merge_suggestions: { suggestions: [] },
	list_foods: { foods: [flour, farine] },
	get_public_address: { public_address: 'https://kamosu.example', passkeys: 0 },
	list_runner_keys: { runner_keys: [] },
	runner_status: { has_runner: false, last_asked_at: null },
	get_house_notes: { notes: null, saved_by: null, saved_at: null },
	// An Operator in no Kitchen yet, so an Invite offers none to arrive in.
	list_kitchens: { kitchens: [] },
	list_account_links: { links: [] },
};

/** An Invite that makes an Operator, and a recovery link for Camille, both unused (#535). */
const operatorInvite = {
	id: 'al_invite',
	kind: 'invite' as const,
	operator: true,
	person: null,
	created_at: '2026-09-20T10:00:00Z',
};
const camillesRecovery = {
	id: 'al_recovery',
	kind: 'recovery' as const,
	operator: false,
	person: 'Camille',
	created_at: '2026-09-21T10:00:00Z',
};

/** The same instance, with one pair of Foods waiting to be looked at. */
const withSuggestion: Answers = {
	...quiet,
	list_merge_suggestions: {
		suggestions: [
			{
				foods: [flour, farine],
				reason: 'arrived_as_one',
				words: [
					{ language: 'en', name: 'flour' },
					{ language: 'fr', name: 'farine' },
				],
				created_at: '2026-09-18T15:20:44Z',
			},
		],
	},
};

/**
 * Open one Person's actions and hand back their row.
 *
 * The four acts a Person can be subject to are their own row's business and
 * are not on the screen until it is tapped, so every test that reaches for one
 * comes through here.
 */
async function openPerson(name: string) {
	const row = (await screen.findByText(name)).closest('li') as HTMLElement;
	await fireEvent.click(within(row).getByRole('button', { expanded: false }));
	return row;
}

/**
 * Upkeep counts the Foods that look alike and folds them behind one button
 * (#653): open them, as an Operator would.
 */
async function openPairs() {
	await fireEvent.click(await screen.findByRole('button', { name: /^Look at the/ }));
}

describe("This instance's pages", () => {
	it.each([
		['People', People, 'list_kitchens'],
		['Backups', Backups, 'list_backups'],
		['Runner and House Notes', Runner, 'list_runner_keys'],
		['Public address', Address, 'get_public_address'],
		['Meaning Search', Meaning, 'meaning_search_status'],
		['Upkeep', Upkeep, 'list_foods'],
	] as [string, ScreenComponent, string][])(
		'%s shows nothing at all to a Person who is not an Operator',
		async (_, page, asks) => {
			const { kamosu } = renderScreen(page, {
				get_person: { person_id: 'p_2', name: 'Camille', is_operator: false },
			});

			expect(await screen.findByText(/nothing here for you/i)).toBeInTheDocument();
			// Not merely hidden: the page is never asked about. One that listed
			// Backups and then declined to show them would still have asked.
			// Nor is the cook sent to ask anything an Operator alone may ask,
			// to be refused (#533).
			expect(kamosu.calls.map((call) => call.operation)).not.toContain(asks);
			expect(kamosu.calls.map((call) => call.operation)).toEqual(['get_person']);
		},
	);

	it('names who holds an account, and which one is you', async () => {
		renderScreen(People, quiet);

		expect(await screen.findByText('Stéphane')).toBeInTheDocument();
		expect(screen.getByText('Camille')).toBeInTheDocument();
		expect(screen.getByText('You')).toBeInTheDocument();
	});

	it('is no window onto anyone', async () => {
		renderScreen(People, quiet);
		await screen.findByText('Camille');

		// ADR 0007: no recipe, Attempt or Kitchen of anybody's is reachable here.
		// Asserted on what the page actually rendered, with the screen-reader
		// text stripped first so a hidden word cannot pass for a visible one.
		// The Operator's own Kitchens are offered to an Invite where they have
		// any (#469); this one has none.
		const shown = document.body.cloneNode(true) as HTMLElement;
		for (const hidden of shown.querySelectorAll('.sr-only')) hidden.remove();
		const words = (shown.textContent ?? '').toLowerCase();
		for (const forbidden of ['recipe', 'attempt', 'kitchen']) {
			expect(words).not.toContain(forbidden);
		}
	});

	it('shows the empty worklist, which is where most instances live', async () => {
		renderScreen(Upkeep, quiet);

		expect(await screen.findByText(/nothing to look at/i)).toBeInTheDocument();
		// Every Food here is in use, so none is offered for deleting.
		expect(screen.getByText(/is used by a recipe/i)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
	});

	it('announces what a Merge will move before it moves it, and says that figure back', async () => {
		const { kamosu } = renderScreen(Upkeep, {
			...withSuggestion,
			preview_food_merge: {
				survivor: flour,
				absorbed: farine,
				ingredient_lines: 14,
				readings: 20,
				cup_weight_conflict: false,
				survivor_cup_weight_grams: 125,
				absorbed_cup_weight_grams: null,
			},
			merge_food: { food: flour, ingredient_lines: 14, readings: 20 },
		});

		await openPairs();
		expect(screen.getByText(/arrived as one recipe/i)).toBeInTheDocument();
		await fireEvent.click(await screen.findByRole('button', { name: 'Keep flour' }));

		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByText('14')).toBeInTheDocument();
		expect(
			within(sheet).getByText(/Ingredient Lines move from farine to flour/),
		).toBeInTheDocument();
		expect(within(sheet).getByText(/no un-merge/i)).toBeInTheDocument();

		// Nothing has moved yet: the announcement is the whole point.
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('merge_food');

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Join them' }));
		const merge = kamosu.calls.find((call) => call.operation === 'merge_food');
		expect(merge?.input).toMatchObject({
			survivor_food_id: 'f_flour',
			absorbed_food_id: 'f_farine',
			// The figure the preview announced, said back — the safety net, not a
			// formality. Recomputing it here would defeat what it is for.
			ingredient_lines: 14,
		});
	});

	it('lets the Operator choose which Cup Weight survives when the two disagree', async () => {
		// #844: the preview said they disagreed and the screen sent no figure,
		// so the Core refused every such merge.
		const { kamosu } = renderScreen(Upkeep, {
			...withSuggestion,
			preview_food_merge: {
				survivor: flour,
				absorbed: farine,
				ingredient_lines: 3,
				readings: 3,
				cup_weight_conflict: true,
				survivor_cup_weight_grams: 120,
				absorbed_cup_weight_grams: 125,
			},
			merge_food: { food: flour, ingredient_lines: 3, readings: 3 },
		});

		await openPairs();
		await fireEvent.click(await screen.findByRole('button', { name: 'Keep flour' }));
		const sheet = await screen.findByRole('dialog');
		const kept = within(sheet).getByRole('radio', { name: '120 g, as flour has it' });
		const theirs = within(sheet).getByRole('radio', { name: '125 g, as farine has it' });
		expect(kept).toBeChecked();
		expect(theirs).not.toBeChecked();

		await fireEvent.click(theirs);
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Join them' }));
		const merge = kamosu.calls.find((call) => call.operation === 'merge_food');
		expect(merge?.input).toMatchObject({
			survivor_food_id: 'f_flour',
			absorbed_food_id: 'f_farine',
			ingredient_lines: 3,
			cup_weight_grams: 125,
		});
	});

	it('sends no Cup Weight when the two agree', async () => {
		const { kamosu } = renderScreen(Upkeep, {
			...withSuggestion,
			preview_food_merge: {
				survivor: flour,
				absorbed: farine,
				ingredient_lines: 3,
				readings: 3,
				cup_weight_conflict: false,
				survivor_cup_weight_grams: 125,
				absorbed_cup_weight_grams: 125,
			},
			merge_food: { food: flour, ingredient_lines: 3, readings: 3 },
		});

		await openPairs();
		await fireEvent.click(await screen.findByRole('button', { name: 'Keep flour' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).queryByRole('radio')).toBeNull();
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Join them' }));
		const merge = kamosu.calls.find((call) => call.operation === 'merge_food');
		expect(merge?.input).not.toHaveProperty('cup_weight_grams');
	});

	it('tells two Foods apart when they carry the same name', async () => {
		// Found in live acceptance: a Merge gives the survivor every name both
		// Foods held, so the next suggestion naming it read "liveflour ·
		// liveflour" over two identical Keep buttons, and neither said which
		// Food it kept. ADR 0022 makes doubt produce a new Food rather than a
		// merge, so same-named Foods are ordinary, not pathological.
		const english = food({ id: 'f_en', name: 'flour', language: 'en' });
		const french = food({ id: 'f_fr', name: 'flour', language: 'fr' });
		renderScreen(Upkeep, {
			...quiet,
			list_merge_suggestions: {
				suggestions: [
					{
						foods: [english, french],
						reason: 'name_typed_onto_another',
						words: [{ language: 'en', name: 'flour' }],
						created_at: '2026-09-18T15:20:44Z',
					},
				],
			},
		});

		await openPairs();
		expect(await screen.findByRole('button', { name: 'Keep flour (en)' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Keep flour (fr)' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Keep flour' })).not.toBeInTheDocument();
	});

	it('still tells them apart when even the language is the same', async () => {
		// The case the first fix missed, caught in live acceptance: both Foods
		// on the dev corpus were English, so naming the language printed the
		// identical label twice. The id always differs.
		renderScreen(Upkeep, {
			...quiet,
			list_merge_suggestions: {
				suggestions: [
					{
						foods: [
							food({ id: 'f_aaaaaaaa', name: 'flour', language: 'en' }),
							food({ id: 'f_bbbbbbbb', name: 'flour', language: 'en' }),
						],
						reason: 'name_typed_onto_another',
						words: [{ language: 'en', name: 'flour' }],
						created_at: '2026-09-18T15:20:44Z',
					},
				],
			},
		});

		await openPairs();
		const keeps = await screen.findAllByRole('button', { name: /^Keep flour/ });
		expect(keeps).toHaveLength(2);
		const labels = keeps.map((button) => button.textContent?.trim());
		expect(new Set(labels).size).toBe(2);
	});

	it('asks before deleting an account, and offers the reversible act beside it', async () => {
		const { kamosu } = renderScreen(People, { ...quiet, delete_account: { deleted: true } });

		const camille = await openPerson('Camille');
		await fireEvent.click(within(camille).getByRole('button', { name: 'Delete' }));

		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByText('Delete Camille?')).toBeInTheDocument();
		expect(within(sheet).getByText(/can't sign in any more/i)).toBeInTheDocument();
		expect(sheet).toHaveTextContent(/keys, and Kitchen and Cookbook invites end at once/);
		expect(within(sheet).getByText(/cannot be undone/i)).toBeInTheDocument();
		expect(within(sheet).getByRole('button', { name: 'Disable' })).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('delete_account');

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Delete the account' }));
		expect(kamosu.calls.find((call) => call.operation === 'delete_account')?.input).toMatchObject({
			name: 'Camille',
		});
	});

	it("shows the Core's refusal when the last Operator is the one being ended", async () => {
		const refusal =
			"'Stéphane' is the only Operator this instance has, and deleting the account would leave it with nobody able to administer it and no way to appoint anybody. Make somebody else an Operator first.";
		renderScreen(People, {
			...quiet,
			delete_account: { refuse: 'bad_request', message: refusal },
		});

		const you = await openPerson('Stéphane');
		await fireEvent.click(within(you).getByRole('button', { name: 'Delete' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Delete the account' }));

		// In the words it arrived in: the reason is the useful half, and a
		// paraphrase here would keep only the fact.
		expect(await within(sheet).findByText(/only Operator this instance has/)).toBeInTheDocument();
		expect(within(sheet).getByText(/Make somebody else an Operator first/)).toBeInTheDocument();
	});

	it('shows an Invite once, and says it works once', async () => {
		renderScreen(People, {
			...quiet,
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Make the invite link' }));
		// Whole, with the address it is read from in front of it, where the
		// instance has no public address: what is on the screen is what you
		// send somebody, and `/invite/…` alone is a path.
		expect(
			await screen.findByText(`${window.location.origin}/invite/8f2c1a94e07b`),
		).toBeInTheDocument();
		expect(screen.getByRole('status', { name: 'Invite link for a new account' })).toHaveTextContent(
			'Works once, for the first person who opens it, until you cancel it.',
		);
	});

	it('hands over an Invite at the public address once one is set (#648)', async () => {
		renderScreen(People, {
			...quiet,
			mint_invite: {
				id: 'al_1',
				link: '/invite/8f2c1a94e07b',
				url: 'https://kamosu.example/invite/8f2c1a94e07b',
			},
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Make the invite link' }));
		expect(
			await screen.findByText('https://kamosu.example/invite/8f2c1a94e07b'),
		).toBeInTheDocument();
	});

	it('cancels the Invite just made once asked, as revoking it from the list does (#648)', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
			revoke_account_link: { revoked: true },
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Make the invite link' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Cancel this invite…' }));
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel the invite' }),
		);
		await waitFor(() =>
			expect(kamosu.calls).toContainEqual({
				operation: 'revoke_account_link',
				input: { id: 'al_1' },
			}),
		);
		await waitFor(() =>
			expect(
				screen.queryByText(`${window.location.origin}/invite/8f2c1a94e07b`),
			).not.toBeInTheDocument(),
		);
	});

	it('keeps a Person\u2019s four acts in their own row, one row open at a time', async () => {
		renderScreen(People, quiet);

		// The list is a list of people first. Four buttons under every one of
		// them at once is what made this room a page of buttons with the names
		// lost among them.
		expect(await screen.findByText('Camille')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Recovery link' })).not.toBeInTheDocument();

		const camille = await openPerson('Camille');
		expect(within(camille).getByRole('button', { name: 'Recovery link' })).toBeInTheDocument();
		expect(within(camille).getByRole('button', { name: 'Disable' })).toBeInTheDocument();

		// Opening somebody else closes them, so the screen never grows two sets.
		await openPerson('St\u00e9phane');
		expect(
			within(camille).queryByRole('button', { name: 'Recovery link' }),
		).not.toBeInTheDocument();
	});

	it('hands over the whole Invite, not the path it was minted as', async () => {
		const written: string[] = [];
		Object.assign(navigator, {
			clipboard: {
				writeText: (text: string) => {
					written.push(text);
					return Promise.resolve();
				},
			},
		});
		renderScreen(People, {
			...quiet,
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Make the invite link' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Copy the link' }));

		// Forty hex characters selected by dragging on a phone is the failure
		// this button exists to prevent, so what it hands over is the thing you
		// can send somebody and not the Core's path.
		expect(written).toEqual([`${window.location.origin}/invite/8f2c1a94e07b`]);
		expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
	});

	it('shows a recovery link under the Person it belongs to', async () => {
		renderScreen(People, {
			...quiet,
			mint_recovery_link: { link: '/recover/3b71d0ae5c92', url: null },
		});

		const camille = await openPerson('Camille');
		await fireEvent.click(within(camille).getByRole('button', { name: 'Recovery link' }));

		// Shown once means shown where the eye already is: at the top of the
		// room it would be off-screen behind however many people came first.
		expect(
			await within(camille).findByText(`${window.location.origin}/recover/3b71d0ae5c92`),
		).toBeInTheDocument();
		expect(within(camille).getByText(/recovery link for Camille/i)).toBeInTheDocument();
	});

	it('takes a recovery link off the screen once its Person is disabled (#824)', async () => {
		renderScreen(People, {
			...quiet,
			mint_recovery_link: { link: '/recover/3b71d0ae5c92', url: null },
			disable_account: { disabled: true },
		});

		const camille = await openPerson('Camille');
		await fireEvent.click(within(camille).getByRole('button', { name: 'Recovery link' }));
		await within(camille).findByText(/recovery link for Camille/i);

		// Disabling ends the link, so offering it for copying offers a link
		// that is always refused.
		await fireEvent.click(within(camille).getByRole('button', { name: 'Disable' }));
		const sheet = await screen.findByRole('dialog');
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Disable' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(screen.queryByText(/recovery link for Camille/i)).not.toBeInTheDocument();
	});

	it('shows a recovery link at the public address once one is set (#663)', async () => {
		renderScreen(People, {
			...quiet,
			mint_recovery_link: {
				link: '/recover/3b71d0ae5c92',
				url: 'https://cuisine.example/recover/3b71d0ae5c92',
			},
		});

		const camille = await openPerson('Camille');
		await fireEvent.click(within(camille).getByRole('button', { name: 'Recovery link' }));

		// Whoever forgot their password may be away from home when they open it.
		expect(
			await within(camille).findByText('https://cuisine.example/recover/3b71d0ae5c92'),
		).toBeInTheDocument();
	});

	it('lists the Invites and recovery links not yet used, and says what each does (#535)', async () => {
		renderScreen(People, {
			...quiet,
			list_account_links: { links: [operatorInvite, camillesRecovery] },
		});

		const section = (await screen.findByRole('heading', { name: 'Links not opened yet' })).closest(
			'section',
		) as HTMLElement;
		expect(await within(section).findByText('Operator Invite')).toBeInTheDocument();
		expect(within(section).getByText('Recovery link for Camille')).toBeInTheDocument();
		expect(within(section).getAllByText(/^Made /)).toHaveLength(2);
		expect(within(section).getAllByRole('button', { name: 'Revoke' })).toHaveLength(2);
	});

	it('shows the three newest links, and the rest behind one button (#653)', async () => {
		const invites = Array.from({ length: 5 }, (_, index) => ({
			...operatorInvite,
			id: `l_${index}`,
			operator: false,
		}));
		renderScreen(People, { ...quiet, list_account_links: { links: invites } });

		const section = (await screen.findByRole('heading', { name: 'Links not opened yet' })).closest(
			'section',
		) as HTMLElement;
		await within(section).findAllByText('Invite');
		expect(within(section).getAllByRole('button', { name: 'Revoke' })).toHaveLength(3);
		await fireEvent.click(within(section).getByRole('button', { name: 'Show the other 2' }));
		expect(within(section).getAllByRole('button', { name: 'Revoke' })).toHaveLength(5);
		expect(within(section).queryByRole('button', { name: /Show the other/ })).toBeNull();
	});

	it('says when no link is waiting', async () => {
		renderScreen(People, quiet);
		expect(await screen.findByText('No Invite or recovery link is waiting.')).toBeInTheDocument();
	});

	it('says why the links cannot be listed, rather than that none is waiting (#535)', async () => {
		renderScreen(People, {
			...quiet,
			list_account_links: { refuse: 'internal', message: 'the database is unreadable' },
		});
		expect(await screen.findByText(/the database is unreadable/)).toBeInTheDocument();
		expect(screen.queryByText('No Invite or recovery link is waiting.')).not.toBeInTheDocument();
	});

	it('asks before revoking a link, and revokes that one alone (#535)', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			list_account_links: { links: [operatorInvite, camillesRecovery] },
			revoke_account_link: { revoked: true },
		});

		const row = (await screen.findByText('Recovery link for Camille')).closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
		const sheet = await screen.findByRole('dialog', {
			name: 'Revoke Camille’s recovery link?',
		});
		expect(within(sheet).getByText(/stops working for everyone/)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('revoke_account_link');

		kamosu.answer('list_account_links', { links: [operatorInvite] });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Revoke' }));

		expect(kamosu.calls.find((call) => call.operation === 'revoke_account_link')?.input).toEqual({
			id: 'al_recovery',
		});
		await vi.waitFor(() =>
			expect(screen.queryByText('Recovery link for Camille')).not.toBeInTheDocument(),
		);
		expect(screen.getByText('Operator Invite')).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	it('takes a link off the list when revoking it is refused because it is gone (#535)', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			list_account_links: { links: [camillesRecovery] },
			revoke_account_link: {
				refuse: 'not_found',
				message: 'no live Invite or recovery link has that id',
			},
		});
		const row = (await screen.findByText('Recovery link for Camille')).closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
		const sheet = await screen.findByRole('dialog');
		kamosu.answer('list_account_links', { links: [] });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Revoke' }));

		expect(await within(sheet).findByText(/no live Invite/)).toBeInTheDocument();
		await vi.waitFor(() =>
			expect(screen.getByText('No Invite or recovery link is waiting.')).toBeInTheDocument(),
		);
	});

	it('lists an Invite as soon as it is made (#535)', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
		});
		await screen.findByText('No Invite or recovery link is waiting.');

		kamosu.answer('list_account_links', {
			links: [{ ...operatorInvite, operator: false }],
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Make the invite link' }));

		const section = screen
			.getByRole('heading', { name: 'Links not opened yet' })
			.closest('section') as HTMLElement;
		expect(await within(section).findByText('Invite')).toBeInTheDocument();
	});

	it('says how a disable is undone, and offers Enable on a disabled row (#805)', async () => {
		const disabled: Answers = {
			...quiet,
			list_accounts: {
				accounts: [
					{
						name: 'Stéphane',
						is_operator: true,
						disabled: false,
						is_you: true,
						created_at: '2026-01-04T10:00:00Z',
					},
					{
						name: 'Camille',
						is_operator: false,
						disabled: true,
						is_you: false,
						created_at: '2026-09-21T10:00:00Z',
					},
				],
			},
			enable_account: { enabled: true },
		};
		const { kamosu } = renderScreen(People, disabled);

		const camille = await openPerson('Camille');
		expect(within(camille).queryByRole('button', { name: 'Disable' })).not.toBeInTheDocument();
		// A recovery link for a disabled account is always refused, so the
		// row does not offer one (#824).
		expect(
			within(camille).queryByRole('button', { name: 'Recovery link' }),
		).not.toBeInTheDocument();
		// Enabling loses nothing, so it acts at once with no panel first.
		await fireEvent.click(within(camille).getByRole('button', { name: 'Enable' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(kamosu.calls.find((call) => call.operation === 'enable_account')?.input).toEqual({
			name: 'Camille',
		});

		// The disable panel promises the undo the row now offers.
		const you = await openPerson('Stéphane');
		expect(within(you).queryByRole('button', { name: 'Enable' })).not.toBeInTheDocument();
		await fireEvent.click(within(you).getByRole('button', { name: 'Disable' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByText(/enable the account again/i)).toBeInTheDocument();
		expect(sheet).toHaveTextContent(/keys, and Kitchen and Cookbook invites end at once/);
	});

	it('raises a Person to Operator and stands one down, by name', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			set_operator: { name: 'Camille', is_operator: true },
		});

		const camille = await openPerson('Camille');
		await fireEvent.click(within(camille).getByRole('button', { name: 'Make an Operator' }));
		expect(kamosu.calls.find((call) => call.operation === 'set_operator')?.input).toEqual({
			name: 'Camille',
			is_operator: true,
		});

		// Somebody who already administers is offered the other direction.
		const you = await openPerson('Stéphane');
		expect(within(you).getByRole('button', { name: 'Stand down' })).toBeInTheDocument();
	});

	it('says what standing an Operator down ends, and asks first (#858, #897)', async () => {
		const account = { disabled: false, created_at: '2026-01-04T10:00:00Z' };
		const { kamosu } = renderScreen(People, {
			...quiet,
			list_accounts: {
				accounts: [
					{ ...account, name: 'Stéphane', is_operator: true, is_you: true },
					{ ...account, name: 'Camille', is_operator: true, is_you: false },
				],
			},
			set_operator: { name: 'Camille', is_operator: false },
			list_account_links: { links: [operatorInvite] },
		});
		expect(await screen.findByText('Operator Invite')).toBeInTheDocument();
		const asked = () => kamosu.calls.filter((call) => call.operation === 'set_operator');

		const row = await openPerson('Camille');
		await fireEvent.click(within(row).getByRole('button', { name: 'Stand down' }));
		const sheet = await screen.findByRole('dialog', { name: 'Stand Camille down?' });
		expect(sheet).toHaveTextContent(
			/Runner Keys, recovery links and new-account invites they made end at once/,
		);
		expect(asked()).toHaveLength(0);

		// The links that ended leave the list.
		kamosu.answer('list_account_links', { links: [] });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Stand down' }));
		expect(asked().map((call) => call.input)).toEqual([{ name: 'Camille', is_operator: false }]);
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(screen.queryByText('Operator Invite')).toBeNull();
	});

	it('shows no link of an Operator who stood themself down (#897)', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			set_operator: { name: 'Stéphane', is_operator: false },
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
			list_account_links: { links: [operatorInvite] },
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Make the invite link' }));
		expect(await screen.findByText(/8f2c1a94e07b/)).toBeInTheDocument();

		const row = await openPerson('Stéphane');
		await fireEvent.click(within(row).getByRole('button', { name: 'Stand down' }));
		const sheet = await screen.findByRole('dialog', { name: 'Stand Stéphane down?' });
		kamosu.answer('list_account_links', { refuse: 'unauthorized', message: 'not an Operator' });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Stand down' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(screen.queryByText('Operator Invite')).toBeNull();
		expect(screen.queryByText(/8f2c1a94e07b/)).toBeNull();
	});

	it('mints an Invite that carries whether they arrive as an Operator', async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
		});

		await fireEvent.click(
			await screen.findByRole('checkbox', { name: 'They run this Kamosu too' }),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Make the invite link' }));
		expect(kamosu.calls.find((call) => call.operation === 'mint_invite')?.input).toEqual({
			is_operator: true,
		});
	});

	it("brings the newcomer into the Operator's own Kitchen, or none (#469)", async () => {
		const { kamosu } = renderScreen(People, {
			...quiet,
			list_kitchens: {
				kitchens: [
					{ id: 'k_home', name: 'Home', nickname: null, members: [], cookbooks: [], invites: [] },
					{
						id: 'k_cabin',
						name: 'The cabin',
						nickname: null,
						members: [],
						cookbooks: [],
						invites: [],
					},
				],
			},
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
		});

		// The first of the Operator's own is chosen to start with.
		const kitchen = await screen.findByRole('combobox', { name: 'Their Kitchen' });
		await vi.waitFor(() => expect(kitchen).toHaveValue('k_home'));
		await fireEvent.click(screen.getByRole('button', { name: 'Make the invite link' }));
		expect(kamosu.calls.find((call) => call.operation === 'mint_invite')?.input).toEqual({
			is_operator: false,
			kitchen_id: 'k_home',
		});
		expect(await screen.findByText('They arrive in Home.')).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
		await fireEvent.change(await screen.findByRole('combobox', { name: 'Their Kitchen' }), {
			target: { value: '' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Make the invite link' }));
		expect(kamosu.calls.filter((call) => call.operation === 'mint_invite')[1]?.input).toEqual({
			is_operator: false,
		});
		// The second link is on screen before anything is said of it.
		expect(
			await screen.findByText(`${window.location.origin}/invite/8f2c1a94e07b`),
		).toBeInTheDocument();
		expect(screen.queryByText(/They arrive in/)).not.toBeInTheDocument();
	});

	it('counts the Foods no line uses, and shows five at a time (#653)', async () => {
		const unused = Array.from({ length: 23 }, (_, index) =>
			food({ id: `f_${index}`, name: `leftover ${index}`, language: 'en' }),
		);
		renderScreen(Upkeep, { ...quiet, list_foods: { foods: [flour, ...unused] } });

		expect(
			await screen.findByText('23 foods that no ingredient line uses any more.'),
		).toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(5);
		await fireEvent.click(screen.getByRole('button', { name: 'Show 15 more' }));
		expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(20);
		await fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
		expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(23);
		expect(screen.queryByRole('button', { name: /^Show \d+ more/ })).toBeNull();
	});

	it('asks before sweeping, because a swept Photograph does not come back', async () => {
		const { kamosu } = renderScreen(Upkeep, {
			...quiet,
			sweep_photographs: {
				referenced: 65,
				newly_unreferenced: 0,
				back_in_use: 0,
				swept: 2,
				swept_photograph_ids: ['ph_1', 'ph_2'],
			},
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Clear them now' }));
		const sheet = await screen.findByRole('dialog');
		expect(within(sheet).getByText(/cannot be undone/i)).toBeInTheDocument();
		expect(within(sheet).getByText(/A picture a recipe shows is kept/i)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('sweep_photographs');

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Clear them now' }));
		expect(kamosu.calls.map((call) => call.operation)).toContain('sweep_photographs');
		expect(await screen.findByText(/Swept 2\. 65 are still in use\./)).toBeInTheDocument();
	});

	it('reads every line again and says what it changed (#166)', async () => {
		const line = (index: number): RereadIngredientLinesOutput['changed'][number] => ({
			branch_id: 'b_char_siu',
			title: 'Air Fryer Char Siu Chicken',
			line_index: index,
			line: `${index + 1} lb boneless, skinless chicken thighs`,
			before: { amount: `${index + 1}`, unit: 'lb', target: 'boneless' },
			after: { amount: `${index + 1}`, unit: 'lb', target: 'boneless, skinless chicken thighs' },
			on_head: true,
			older_versions: index === 0 ? 1 : 0,
		});
		const changed = [...Array(7).keys()].map(line);
		changed.push({
			...line(7),
			branch_id: 'b_dan_dan',
			title: 'Dan dan noodles',
			line: '1/2 lb ground pork or beef',
			before: { amount: '1/2', unit: 'lb', target: 'ground pork or beef' },
			after: { amount: '1/2', unit: 'lb', target: null },
		});
		changed.push({
			...line(8),
			branch_id: 'b_dan_dan',
			title: 'Dan dan noodles',
			line: '1/4 cup yacai or preserved mustard greens',
			before: { amount: '1/4', unit: 'cup', target: 'yacai or preserved mustard greens' },
			after: { amount: '1/4', unit: 'cup', target: null },
			on_head: false,
			older_versions: 2,
		});
		const { kamosu } = renderScreen(Upkeep, {
			...quiet,
			reread_ingredient_lines: { job_id: 'j_reread' },
			get_job: {
				id: 'j_reread',
				operation: 'reread_ingredient_lines',
				status: 'completed',
				progress: {},
				error: null,
				errorCode: null,
				created_at: '2026-09-27T20:00:00.000Z',
				updated_at: '2026-09-27T20:00:01.000Z',
				result: {
					changed,
					older_versions_changed: 3,
					emptied_foods: [{ food_id: 'f_boneless', name: 'boneless' }],
					kept_by_hand: 3,
				},
			},
		});

		expect(await screen.findByText(/Lines set by hand stay/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Read the unread lines' })).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Read every line again' }));

		expect(
			await screen.findByText(
				'Changed 8 lines in 2 recipes, and 3 in their older versions. Left alone 3 lines you set by hand.',
			),
		).toBeInTheDocument();
		expect(screen.getByText(/1 Food now has nothing pointing at it/)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).toContain('reread_ingredient_lines');
		expect(
			kamosu.calls.filter((call) => call.operation === 'list_foods'),
			'the Foods it emptied join the list above',
		).toHaveLength(2);

		// Six changes at first, the rest behind "Show all".
		expect(screen.getAllByText('Air Fryer Char Siu Chicken')).toHaveLength(6);
		expect(screen.getByText('and 1 older version')).toBeInTheDocument();
		expect(screen.queryByText('Dan dan noodles')).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 9 changes' }));
		const [danDan, danDanOlder] = screen
			.getAllByText('Dan dan noodles')
			.map((title) => title.closest('li')!);
		expect(danDanOlder.textContent, 'a change only in older versions is listed too').toContain(
			'Only in older versions: 2',
		);
		expect(danDan.textContent).toMatch(/1\/2 lb ·\s+ground pork or beef\s*→\s*1\/2 lb ·\s+no Food/);
	});

	it('says so when reading every line again changed nothing', async () => {
		renderScreen(Upkeep, {
			...quiet,
			reread_ingredient_lines: { job_id: 'j_reread' },
			get_job: {
				id: 'j_reread',
				operation: 'reread_ingredient_lines',
				status: 'completed',
				progress: {},
				error: null,
				errorCode: null,
				created_at: '2026-09-27T20:00:00.000Z',
				updated_at: '2026-09-27T20:00:01.000Z',
				result: { changed: [], older_versions_changed: 0, emptied_foods: [], kept_by_hand: 4 },
			},
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Read every line again' }));
		expect(
			await screen.findByText(/Nothing changed\. 4 lines you set by hand/),
		).toBeInTheDocument();
		expect(screen.queryByText(/nothing pointing at them/)).not.toBeInTheDocument();
	});

	it('says why the accounts cannot be listed, rather than listing none (#533)', async () => {
		renderScreen(People, {
			...quiet,
			list_accounts: { refuse: 'internal', message: 'the database is unreadable' },
			mint_invite: { id: 'al_1', link: '/invite/8f2c1a94e07b', url: null },
		});

		expect(await screen.findByText('the database is unreadable')).toBeInTheDocument();
		expect(screen.queryByText(/nothing here for you/i)).not.toBeInTheDocument();
		// An act that follows does not wipe why the list is empty.
		await fireEvent.click(screen.getByRole('button', { name: 'Make the invite link' }));
		await screen.findByText(`${window.location.origin}/invite/8f2c1a94e07b`);
		expect(screen.getByText('the database is unreadable')).toBeInTheDocument();
	});

	it('does not mistake a broken Kamosu for a page that is not yours', async () => {
		renderScreen(People, {
			...quiet,
			get_person: { refuse: 'internal', message: 'the database is unreadable' },
		});

		// An Operator whose instance is failing is owed the reason, not an
		// empty room that says the powers were never theirs.
		expect(await screen.findByText('the database is unreadable')).toBeInTheDocument();
		expect(screen.queryByText(/nothing here for you/i)).not.toBeInTheDocument();
	});

	it('lists the Backups that exist, each by its slot', async () => {
		renderScreen(Backups, quiet);

		// `slot`, the word the Core has always sent. This assertion is what the
		// declaration's old `tier` would now fail on.
		expect(await screen.findByText(/daily · 21\.9 MB/)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Get' })).toHaveAttribute(
			'href',
			'/api/backups/kamosu-backup-daily-20260920T175418Z.zip',
		);
	});

	it('names the archive an Operator took apart from the rotation’s (#837)', async () => {
		renderScreen(Backups, {
			...quiet,
			list_backups: {
				backups: [
					{
						name: 'kamosu-backup-manual-20260921T091500Z.zip',
						slot: 'manual',
						taken_at: '2026-09-21T09:15:00Z',
						size_bytes: 21_900_000,
					},
				],
				paused: false,
				last_failure: null,
			},
		});
		expect(await screen.findByText(/taken by hand · 21\.9 MB/)).toBeInTheDocument();
	});

	it('says the rotation is paused after a restore, and carries on when asked (#837)', async () => {
		const { kamosu } = renderScreen(Backups, {
			...quiet,
			list_backups: { ...(quiet.list_backups as ListBackupsOutput), paused: true },
			resume_backups: { backups: [] },
		});
		expect(await screen.findByText(/Paused after a restore/)).toBeInTheDocument();
		kamosu.answer('list_backups', { ...(quiet.list_backups as ListBackupsOutput), paused: false });
		await fireEvent.click(screen.getByRole('button', { name: 'Carry on taking Backups' }));
		expect(await screen.findByText(/Backups carry on/)).toHaveAttribute('role', 'status');
		expect(screen.queryByText(/Paused after a restore/)).not.toBeInTheDocument();
		expect(kamosu.calls.filter((call) => call.operation === 'resume_backups')).toHaveLength(1);
	});

	it('says when the last Backup failed and why (#837)', async () => {
		renderScreen(Backups, {
			...quiet,
			list_backups: {
				...(quiet.list_backups as ListBackupsOutput),
				last_failure: { at: '2026-09-21T03:00:00Z', why: 'cannot write the Backup: No space left' },
			},
		});
		expect(await screen.findByRole('alert')).toHaveTextContent(
			/The last Backup failed .*cannot write the Backup: No space left/,
		);
	});

	it('writes a Backup’s size with a decimal comma in Dutch (#496)', async () => {
		setLocale('nl', { reload: false });
		try {
			renderScreen(Backups, quiet);
			expect(await screen.findByText(/21,9 MB/)).toBeInTheDocument();
		} finally {
			setLocale('en', { reload: false });
		}
	});

	it('tells the truth about what changing the public address reaches', async () => {
		renderScreen(Address, quiet);

		expect(await screen.findByText('https://kamosu.example')).toBeInTheDocument();
		const warning = screen.getByText(/Links already sent/);
		expect(warning).toHaveTextContent(/keep the old one/);
		// The false promise #103 corrected must not come back.
		expect(warning.textContent ?? '').not.toMatch(/follow/i);
	});

	it('changes the address at once where no passkey would stop working', async () => {
		const { kamosu } = renderScreen(Address, {
			...quiet,
			set_public_address: { public_address: 'https://recipes.kamosu.example' },
		});

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Public address' }), {
			target: { value: 'https://recipes.kamosu.example' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Change the address' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(kamosu.calls.find((call) => call.operation === 'set_public_address')?.input).toEqual({
			public_address: 'https://recipes.kamosu.example',
		});
		expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
	});

	it('asks first where passkeys would stop working, and says how many (#469)', async () => {
		const { kamosu } = renderScreen(Address, {
			...quiet,
			get_public_address: { public_address: 'https://kamosu.example', passkeys: 2 },
			set_public_address: { public_address: 'https://recipes.kamosu.example' },
		});

		await fireEvent.input(await screen.findByRole('textbox', { name: 'Public address' }), {
			target: { value: 'https://recipes.kamosu.example' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Change the address' }));

		const sheet = await screen.findByRole('dialog', { name: 'Change the public address?' });
		expect(within(sheet).getByText(/2 passkeys were added at this address/)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('set_public_address');

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Change the address' }));
		expect(kamosu.calls.map((call) => call.operation)).toContain('set_public_address');
		await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
	});
});

/**
 * The Runner (#275), on Runner and House Notes, as option 1 of 15 October
 * 2026 drew it. It is 15 Oct 2026, 10:42 in every test: "Kitchen laptop" asked a
 * minute ago, "Old server" last asked 3 days ago.
 */
describe('the Runner', () => {
	const NOW = new Date('2026-10-15T10:42:00Z');
	const RECENT = '2026-10-15T10:41:00Z';
	const STALE = '2026-10-12T09:15:00Z';

	const key = (id: string, name: string, last_used_at: string | null, revoked = false) => ({
		id,
		name,
		created_at: '2026-10-01T08:00:00Z',
		last_used_at,
		revoked,
	});

	const laptop = key('rk_laptop', 'Kitchen laptop', RECENT);
	const server = key('rk_server', 'Old server', STALE);

	const runner = (keys: ReturnType<typeof key>[], last_asked_at: string | null): Answers => ({
		...quiet,
		list_runner_keys: { runner_keys: keys },
		runner_status: { has_runner: keys.some((k) => !k.revoked), last_asked_at },
	});

	const section = async () =>
		(await screen.findByRole('heading', { name: 'Runner' })).closest('section') as HTMLElement;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(NOW);
	});
	afterEach(() => vi.useRealTimers());

	it('says what a Runner is, and that none has asked when there is no key', async () => {
		renderScreen(Runner, runner([], null));
		const runnerSection = await section();

		expect(
			within(runnerSection).getByText(/Hands what Kamosu can't read alone, a photo or a video/),
		).toBeInTheDocument();
		expect(
			await within(runnerSection).findByText('No Runner has asked for work yet.'),
		).toBeInTheDocument();
		expect(within(runnerSection).getByText(/Make a Runner Key below/)).toBeInTheDocument();
		expect(within(runnerSection).getByText('No Runner Keys yet.')).toBeInTheDocument();
	});

	it('tells a key whose Runner never asked from no key at all', async () => {
		renderScreen(Runner, runner([key('rk_laptop', 'Kitchen laptop', null)], null));
		const runnerSection = await section();

		expect(await within(runnerSection).findByText('Never used')).toBeInTheDocument();
		expect(
			within(runnerSection).getByText('No Runner has asked for work yet.'),
		).toBeInTheDocument();
		expect(within(runnerSection).getByText(/Once one is started/)).toBeInTheDocument();
	});

	it('says how long ago a Runner asked, and each key its last use', async () => {
		renderScreen(Runner, runner([laptop, server], RECENT));
		const runnerSection = await section();

		expect(
			await within(runnerSection).findByText('A Runner asked for work 1 minute ago.'),
		).toBeInTheDocument();
		expect(within(runnerSection).getByText(/asks every few seconds/)).toBeInTheDocument();
		const keys = within(runnerSection).getAllByRole('list')[0];
		const rows = within(keys).getAllByRole('listitem');
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringMatching(/Kitchen laptop.*Last used 1 minute ago/),
			expect.stringMatching(/Old server.*Last used 3 days ago/),
		]);
	});

	it('says a Runner quiet for days may need looking at', async () => {
		renderScreen(Runner, runner([server], STALE));
		const runnerSection = await section();

		expect(
			await within(runnerSection).findByText('A Runner last asked for work 3 days ago.'),
		).toBeInTheDocument();
		expect(within(runnerSection).getByText(/check that it's still running/)).toBeInTheDocument();
	});

	it('stops describing a working Runner once every key is revoked', async () => {
		renderScreen(Runner, runner([key('rk_old', 'Gone', STALE, true)], RECENT));
		const runnerSection = await section();

		expect(
			await within(runnerSection).findByText('A Runner last asked for work 1 minute ago.'),
		).toBeInTheDocument();
		expect(within(runnerSection).getByText(/Make a Runner Key below/)).toBeInTheDocument();
		expect(within(runnerSection).queryByText(/asks every few seconds/)).not.toBeInTheDocument();
	});

	it('lists no revoked key', async () => {
		renderScreen(Runner, runner([laptop, key('rk_old', 'Gone', STALE, true)], RECENT));
		const runnerSection = await section();

		expect(await within(runnerSection).findByText('Kitchen laptop')).toBeInTheDocument();
		expect(within(runnerSection).queryByText('Gone')).not.toBeInTheDocument();
	});

	it('mints a named key and shows its Secret once, in a sheet', async () => {
		const { kamosu } = renderScreen(Runner, {
			...runner([], null),
			mint_runner_key: { id: 'rk_new', name: 'Kitchen laptop', secret: 'kr_SECRET' },
		});
		const runnerSection = await section();

		await fireEvent.input(within(runnerSection).getByLabelText(/A name, to tell this Runner/), {
			target: { value: 'Kitchen laptop' },
		});
		kamosu.answer('list_runner_keys', { runner_keys: [key('rk_new', 'Kitchen laptop', null)] });
		await fireEvent.click(within(runnerSection).getByRole('button', { name: 'Make a Runner Key' }));

		const sheet = await screen.findByRole('dialog', { name: 'Your Runner Key for Kitchen laptop' });
		expect(within(sheet).getByText('kr_SECRET')).toBeInTheDocument();
		expect(within(sheet).getByText(/won't show it again/)).toBeInTheDocument();
		expect(kamosu.calls.find((call) => call.operation === 'mint_runner_key')?.input).toEqual({
			name: 'Kitchen laptop',
		});

		await fireEvent.click(within(sheet).getByRole('button', { name: 'Done, I copied it' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		// The list was asked again: the new key is there by name, its Secret is not.
		expect(await within(runnerSection).findByText('Never used')).toBeInTheDocument();
		expect(screen.queryByText('kr_SECRET')).not.toBeInTheDocument();
	});

	it('asks before revoking, and revokes that key alone', async () => {
		const { kamosu } = renderScreen(Runner, {
			...runner([laptop, server], RECENT),
			revoke_runner_key: { revoked: true },
		});
		const runnerSection = await section();

		const row = (await within(runnerSection).findByText('Kitchen laptop')).closest(
			'li',
		) as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
		const sheet = await screen.findByRole('dialog', { name: 'Revoke Kitchen laptop?' });
		expect(within(sheet).getByText(/cannot be undone/)).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).not.toContain('revoke_runner_key');

		kamosu.answer('list_runner_keys', { runner_keys: [{ ...laptop, revoked: true }, server] });
		await fireEvent.click(within(sheet).getByRole('button', { name: 'Revoke' }));

		expect(kamosu.calls.find((call) => call.operation === 'revoke_runner_key')?.input).toEqual({
			runner_key_id: 'rk_laptop',
		});
		await vi.waitFor(() =>
			expect(within(runnerSection).queryByText('Kitchen laptop')).not.toBeInTheDocument(),
		);
		expect(within(runnerSection).getByText('Old server')).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});
	describe('House Notes for the agent (#344)', () => {
		/** The page's section, not the sheet of the same name over it. */
		const notesRow = async () =>
			(await screen.findAllByRole('heading', { name: 'House Notes' }))
				.map((heading) => heading.closest('section'))
				.find(Boolean) as HTMLElement;
		const write = async () =>
			fireEvent.click(
				within(await notesRow()).getByRole('button', { name: 'Write the House Notes' }),
			);

		it('says none are written', async () => {
			renderScreen(Runner, runner([], null));
			const row = await notesRow();

			expect(row.textContent).toMatch(/Nothing written yet/);
			expect(row.textContent).toMatch(/Added to the agent's instructions for every Job\./);
		});

		it('shows the first line, and who saved them and when', async () => {
			renderScreen(Runner, {
				...runner([laptop], RECENT),
				get_house_notes: {
					notes: 'Grams, never cups.\nTag every dessert Sweet.',
					saved_by: 'Stéphane',
					saved_at: STALE,
				},
			});
			const row = await notesRow();

			expect(row.textContent).toMatch(/Grams, never cups\./);
			expect(row.textContent).not.toMatch(/Tag every dessert/);
			expect(row.textContent).toMatch(/Saved by Stéphane, 3 days ago\./);
		});

		it('writes them in a sheet, with Save off until they change', async () => {
			const saved = {
				notes: 'Grams, never cups.',
				saved_by: 'Stéphane',
				saved_at: RECENT,
			};
			const { kamosu } = renderScreen(Runner, {
				...runner([laptop], RECENT),
				set_house_notes: saved,
			});
			await write();

			const sheet = await screen.findByRole('dialog', { name: 'House Notes' });
			expect(within(sheet).getByText(/win where the two disagree/)).toBeInTheDocument();
			expect(within(sheet).getByText(/reads house_notes from each Job/)).toBeInTheDocument();
			expect(
				within(sheet).getByText(/Nothing written yet\. The agent follows/),
			).toBeInTheDocument();
			const save = within(sheet).getByRole('button', { name: 'Save' });
			expect(save).toBeDisabled();

			const box = within(sheet).getByRole('textbox', { name: 'House Notes' });
			await fireEvent.input(box, { target: { value: 'Grams, never cups.' } });
			expect(save).toBeEnabled();
			await fireEvent.click(save);

			expect(kamosu.calls.find((call) => call.operation === 'set_house_notes')?.input).toEqual({
				notes: 'Grams, never cups.',
			});
			// The sheet stays open and says who saved them; the row behind it
			// says so too.
			expect(
				await within(sheet).findByText('Saved by Stéphane, 1 minute ago.'),
			).toBeInTheDocument();
			expect(save).toBeDisabled();
			expect((await notesRow()).textContent).toMatch(/Grams, never cups\./);

			await fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		});

		it('takes them away when the box is saved blank', async () => {
			const { kamosu } = renderScreen(Runner, {
				...runner([laptop], RECENT),
				get_house_notes: { notes: 'Grams, never cups.', saved_by: 'Stéphane', saved_at: STALE },
				set_house_notes: { notes: null, saved_by: 'Stéphane', saved_at: RECENT },
			});
			await write();
			const sheet = await screen.findByRole('dialog', { name: 'House Notes' });
			const box = within(sheet).getByRole('textbox', { name: 'House Notes' });
			expect(box).toHaveValue('Grams, never cups.');

			await fireEvent.input(box, { target: { value: '' } });
			await fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

			expect(kamosu.calls.find((call) => call.operation === 'set_house_notes')?.input).toEqual({
				notes: '',
			});
			expect(
				await within(sheet).findByText(/Nothing written yet\. The agent follows/),
			).toBeInTheDocument();
			expect((await notesRow()).textContent).toMatch(/Nothing written yet/);
		});

		it("shows the Core's refusal in its own words", async () => {
			renderScreen(Runner, {
				...runner([laptop], RECENT),
				set_house_notes: {
					refuse: 'bad_request',
					message: 'the house notes are longer than 4000 characters',
				},
			});
			await write();
			const sheet = await screen.findByRole('dialog', { name: 'House Notes' });
			await fireEvent.input(within(sheet).getByRole('textbox'), { target: { value: 'Cups.' } });
			await fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

			expect(await within(sheet).findByRole('alert')).toHaveTextContent(
				'the house notes are longer than 4000 characters',
			);
		});
	});
});

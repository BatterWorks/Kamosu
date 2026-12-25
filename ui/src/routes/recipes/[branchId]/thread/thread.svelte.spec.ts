/**
 * The screen-seam test: the Thread, against a stand-in Kamosu. The answers
 * below are checked against the Catalogue before the screen sees them — a
 * field renamed in `src/catalogue.rs` fails this test in the same commit.
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { standIn, type Answered, type Answers } from '#lib/api/stand-in.js';
import type { GetThreadOutput } from '#lib/api/catalogue.js';
import ThreadTestHarness from './ThreadTestHarness.svelte';
import { cookbookLabel, threadBranch } from '../../../../testing/recipes';
import { goesOn, saidThere } from '../../../../testing/gone-on';
import { heldBack } from '../../../../testing/held-back';

/** Who is reading. Nobody in these fixtures unless a test says otherwise. */
const NOBODY = { person_id: 'p_nobody', name: 'Nobody', is_operator: false };

/** The lines that leave a row's dot, drawn in its gutter (#250). */
const SPROUTS = 'span[aria-hidden="true"] > svg path';

function renderThread(branchId: string, answers: Answers) {
	const kamosu = standIn({ get_person: NOBODY, ...answers });
	render(ThreadTestHarness, { props: { client: kamosu.client, branchId } });
	return { kamosu };
}

describe('the Thread screen', () => {
	it('is headed History (#133), which a recipe opens as See older versions (#649)', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [threadBranch('b_mine', { cookbook: cookbookLabel('c_1', ['Stéphane']) })],
				versions: [],
				attempts: [],
			},
		});
		expect(await screen.findByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();
	});

	it("reads one Branch's Versions newest first, the newest marked, an Attempt hanging off it (#652)", async () => {
		const { kamosu } = renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					{
						branch_id: 'b_mine',
						cookbook: cookbookLabel('c_1', ['Stéphane']),
						name: null,
						mine: true,
						arrived: false,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						language: 'en',
						head_version_id: 'v_2',
						translation: null,
					},
				],
				versions: [
					{
						branch_id: 'b_mine',
						sequence: 1,
						version_id: 'v_1',
						parent_version_id: null,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Imported from mykoreankitchen.com',
						created_at: '2026-03-03T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_mine',
						sequence: 2,
						version_id: 'v_2',
						parent_version_id: 'v_1',
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: 'Hotter second fry',
						change_note: null,
						created_at: '2026-03-14T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
				],
				attempts: [
					{
						id: 'at_1',
						lineage_id: 'l_1',
						person_id: 'p_1',
						person_name: 'Stéphane',
						mine: true,
						version_id: 'v_1',
						current_step_index: 0,
						ticked_ingredients: [],
						ticked_rests: [],
						cooking_yield: null,
						note: 'Stayed crisp all the way through dinner.',
						rating: 'again' as const,
						finished_at: '2026-03-21T00:00:00Z',
						resumable: false,
						created_at: '2026-03-21T00:00:00Z',
						last_action_at: '2026-03-21T00:00:00Z',
						as_cooked: null,
						eaten_version_id: 'v_1',
						photographs: [],
					},
				],
			},
		});

		expect(await screen.findByText('Imported from mykoreankitchen.com')).toBeInTheDocument();
		// The page names the recipe it is the history of.
		expect(
			screen.getByText('Every saved version of Tteokbokki, newest first.'),
		).toBeInTheDocument();
		const [newest, oldest] = screen.getAllByRole('listitem');
		// Newest on top, marked as the recipe as it stands, by its date and who saved it.
		expect(newest).toHaveTextContent('14 Mar 2026 · Stéphane');
		expect(within(newest).getByText('The recipe now')).toBeInTheDocument();
		expect(within(newest).getByText('“Hotter second fry”')).toBeInTheDocument();
		expect(within(newest).getByText('No note was written.')).toBeInTheDocument();
		expect(oldest).toHaveTextContent('3 Mar 2026 · Stéphane');
		expect(within(oldest).queryByText('The recipe now')).toBeNull();
		// A rating is the cook's verdict about next time, not a score (#59), said in words.
		expect(
			within(oldest).getByRole('button', { name: 'You cooked this · Would cook again' }),
		).toBeInTheDocument();
		expect(kamosu.calls.map((call) => call.operation)).toContain('get_thread');
	});

	it('splits into a line per Branch at the Branch Point, and names each Branch', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					{
						branch_id: 'b_mine',
						cookbook: cookbookLabel('c_1', ['Stéphane']),
						name: null,
						mine: true,
						arrived: false,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						language: 'en',
						head_version_id: 'v_3',
						translation: null,
					},
					{
						branch_id: 'b_marc',
						cookbook: cookbookLabel('c_marc', ['Marc']),
						name: null,
						mine: false,
						arrived: false,
						hand_id: 'h_marc',
						hand_name: 'Marc',
						language: 'en',
						head_version_id: 'v_4',
						translation: null,
					},
				],
				versions: [
					{
						branch_id: 'b_mine',
						sequence: 1,
						version_id: 'v_1',
						parent_version_id: null,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Imported',
						created_at: '2026-03-03T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_marc',
						sequence: 1,
						version_id: 'v_1',
						parent_version_id: null,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Imported',
						created_at: '2026-03-03T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_mine',
						sequence: 2,
						version_id: 'v_3',
						parent_version_id: 'v_1',
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Hotter second fry',
						created_at: '2026-08-09T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_marc',
						sequence: 2,
						version_id: 'v_4',
						parent_version_id: 'v_1',
						hand_id: 'h_marc',
						hand_name: 'Marc',
						name: null,
						change_note: 'Air fryer',
						created_at: '2026-06-02T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
				],
				attempts: [],
			},
		});

		expect(await screen.findByText('Hotter second fry')).toBeInTheDocument();
		// No row of its own says the recipe splits (#250): Marc's line comes
		// out of the dot of the Version the two share.
		expect(screen.queryByText(/Splits into/)).toBeNull();
		// Newest first (#652): the Version the two share is the last row, its line going up.
		expect(screen.getAllByRole('listitem').at(-1)?.querySelectorAll(SPROUTS)).toHaveLength(1);
		// Each Branch is named as the version switch names it (#131): your own
		// is Yours, another Cookbook's is whose it is. Each Version still says
		// who wrote it.
		expect(screen.getAllByText('Yours').length).toBeGreaterThan(0);
		expect(screen.getAllByText('Marc’s').length).toBeGreaterThan(0);
		expect(screen.getAllByText(/· Stéphane$/).length).toBeGreaterThan(0);
		expect(screen.getAllByText(/· Marc$/).length).toBeGreaterThan(0);
		// A Hand is shown by its name, never by the id a person cannot read (#113).
		expect(screen.queryByText(/h_stephane|h_marc/)).not.toBeInTheDocument();
		expect(screen.getByText('Hotter second fry')).toBeInTheDocument();
		expect(screen.getByText('Air fryer')).toBeInTheDocument();
	});

	it('splits again where a Branch forks off another Branch, not the trunk', async () => {
		// b_camille forks off b_marc's m1, not off the shared trunk v1: the
		// case #53's side-by-side lanes could not draw as a third column. As a
		// graph it is one more split, drawn where it happened (#115).
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					{
						branch_id: 'b_mine',
						cookbook: cookbookLabel('c_1', ['Stéphane']),
						name: null,
						mine: true,
						arrived: false,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						language: 'en',
						head_version_id: 'v_2',
						translation: null,
					},
					{
						branch_id: 'b_marc',
						cookbook: cookbookLabel('c_marc', ['Marc']),
						name: null,
						mine: false,
						arrived: false,
						hand_id: 'h_marc',
						hand_name: 'Marc',
						language: 'en',
						head_version_id: 'm_2',
						translation: null,
					},
					{
						branch_id: 'b_camille',
						cookbook: cookbookLabel('c_camille', ['Camille']),
						name: null,
						mine: false,
						arrived: false,
						hand_id: 'h_camille',
						hand_name: 'Camille',
						language: 'fr',
						head_version_id: 'c_1',
						translation: null,
					},
				],
				versions: [
					{
						branch_id: 'b_mine',
						sequence: 1,
						version_id: 'v_1',
						parent_version_id: null,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Imported',
						created_at: '2026-03-03T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_marc',
						sequence: 1,
						version_id: 'v_1',
						parent_version_id: null,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Imported',
						created_at: '2026-03-03T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_camille',
						sequence: 1,
						version_id: 'v_1',
						parent_version_id: null,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Imported',
						created_at: '2026-03-03T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_mine',
						sequence: 2,
						version_id: 'v_2',
						parent_version_id: 'v_1',
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						name: null,
						change_note: 'Hotter second fry',
						created_at: '2026-08-09T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_marc',
						sequence: 2,
						version_id: 'm_1',
						parent_version_id: 'v_1',
						hand_id: 'h_marc',
						hand_name: 'Marc',
						name: null,
						change_note: 'Air fryer',
						created_at: '2026-06-02T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_camille',
						sequence: 2,
						version_id: 'm_1',
						parent_version_id: 'v_1',
						hand_id: 'h_marc',
						hand_name: 'Marc',
						name: null,
						change_note: 'Air fryer',
						created_at: '2026-06-02T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_marc',
						sequence: 3,
						version_id: 'm_2',
						parent_version_id: 'm_1',
						hand_id: 'h_marc',
						hand_name: 'Marc',
						name: 'Kid-friendly',
						change_note: null,
						created_at: '2026-08-10T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
					{
						branch_id: 'b_camille',
						sequence: 3,
						version_id: 'c_1',
						parent_version_id: 'm_1',
						hand_id: 'h_camille',
						hand_name: 'Camille',
						name: null,
						change_note: 'Translated into French',
						created_at: '2026-08-12T00:00:00Z',
						translates_version_id: null,
						language: 'en',
					},
				],
				attempts: [],
			},
		});

		// Two partings happened: v1 parts mine from {marc, camille}, then m1
		// parts marc from camille. Each is one line coming out of one dot.
		await screen.findByText(/Kid-friendly/);
		const sprouting = screen.getAllByRole('listitem').filter((item) => item.querySelector(SPROUTS));
		expect(sprouting).toHaveLength(2);
		// Newest first (#652): m1, where Marc and Camille part, is above v1.
		expect(within(sprouting[0]).getByText('Air fryer')).toBeInTheDocument();

		// "Air fryer" (m_1's change note) must appear exactly once: Marc and
		// Camille share it, so it is one row, not one per Branch.
		expect(screen.getAllByText('Air fryer')).toHaveLength(1);

		expect(screen.getByText(/Kid-friendly/)).toBeInTheDocument();
		expect(screen.getByText('Translated into French')).toBeInTheDocument();
	});

	it('opens a past Version as a page of its own, and the newest as the recipe (#211)', async () => {
		const went: string[] = [];
		const version = (sequence: number, change_note: string) => ({
			branch_id: 'b_mine',
			sequence,
			version_id: `v_${sequence}`,
			parent_version_id: sequence === 1 ? null : `v_${sequence - 1}`,
			hand_id: 'h_stephane',
			hand_name: 'Stéphane',
			name: null,
			change_note,
			created_at: `2026-03-0${sequence}T00:00:00Z`,
			translates_version_id: null,
			language: 'en',
		});
		const kamosu = standIn({
			get_person: NOBODY,
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					threadBranch('b_mine', {
						cookbook: cookbookLabel('c_1', ['Stéphane']),
						head_version_id: 'v_2',
					}),
				],
				versions: [version(1, 'Imported'), version(2, 'Less sugar')],
				attempts: [],
			},
		});
		render(ThreadTestHarness, {
			props: {
				client: kamosu.client,
				branchId: 'b_mine',
				navigate: async (to: string) => void went.push(to),
			},
		});

		await fireEvent.click(await screen.findByText('Imported'));
		expect(went).toEqual(['/recipes/b_mine/versions/v_1']);
		// No sheet over the Thread: the Version is a page.
		expect(screen.queryByRole('dialog')).toBeNull();

		await fireEvent.click(screen.getByText('Less sugar'));
		expect(went.at(-1)).toBe('/recipes/b_mine');
	});

	it('collapses a run of four or more quiet saves, and expands it on request', async () => {
		const versions = [1, 2, 3, 4, 5].map((n) => ({
			branch_id: 'b_mine',
			sequence: n,
			version_id: `v_${n}`,
			parent_version_id: n === 1 ? null : `v_${n - 1}`,
			hand_id: 'h_stephane',
			hand_name: 'Stéphane',
			name: null,
			// The newest says what it did, and is the recipe now: never folded.
			change_note: n === 5 ? 'Less salt' : null,
			created_at: `2026-08-1${n}T00:00:00Z`,
			translates_version_id: null,
			language: 'en',
		}));

		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					{
						branch_id: 'b_mine',
						cookbook: cookbookLabel('c_1', ['Stéphane']),
						name: null,
						mine: true,
						arrived: false,
						hand_id: 'h_stephane',
						hand_name: 'Stéphane',
						language: 'en',
						head_version_id: 'v_5',
						translation: null,
					},
				],
				versions,
				attempts: [],
			},
		});

		expect(
			await screen.findByText('4 versions with no note, 11 Aug 2026 to 14 Aug 2026'),
		).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Show them' }));
		expect(screen.getAllByText('No note was written.')).toHaveLength(3);
		expect(screen.getByText('The recipe as it was first saved.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Fold them away' })).toBeInTheDocument();
	});

	it('never folds away the recipe now, however many quiet saves lead up to it (#652)', async () => {
		const versions = [1, 2, 3, 4, 5].map((n) => ({
			branch_id: 'b_mine',
			sequence: n,
			version_id: `v_${n}`,
			parent_version_id: n === 1 ? null : `v_${n - 1}`,
			hand_id: 'h_stephane',
			hand_name: 'Stéphane',
			name: null,
			change_note: n === 1 ? 'Imported' : null,
			created_at: `2026-08-1${n}T00:00:00Z`,
			translates_version_id: null,
			language: 'en',
		}));
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [threadBranch('b_mine', { head_version_id: 'v_5' })],
				versions,
				attempts: [],
			},
		});
		const [newest] = await screen.findAllByRole('listitem');
		expect(within(newest).getByText('The recipe now')).toBeInTheDocument();
		// The three quiet saves under it are too few to fold.
		expect(screen.queryByText(/versions with no note/)).toBeNull();
	});

	it('opens the recipe it was opened from on the row it shares with another (#652)', async () => {
		const went: string[] = [];
		const shared = (branch_id: string) => ({
			branch_id,
			sequence: 1,
			version_id: 'v_1',
			parent_version_id: null,
			hand_id: 'h_stephane',
			hand_name: 'Stéphane',
			name: null,
			change_note: 'Imported',
			created_at: '2026-03-01T00:00:00Z',
			translates_version_id: null,
			language: 'en',
		});
		const kamosu = standIn({
			get_person: NOBODY,
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					threadBranch('b_mine', { head_version_id: 'v_2' }),
					threadBranch('b_gf', { name: 'Gluten-free', head_version_id: 'v_1' }),
				],
				versions: [
					shared('b_mine'),
					shared('b_gf'),
					{
						...shared('b_mine'),
						sequence: 2,
						version_id: 'v_2',
						parent_version_id: 'v_1',
						change_note: 'Less sugar',
						created_at: '2026-03-05T00:00:00Z',
					},
				],
				attempts: [],
			},
		});
		render(ThreadTestHarness, {
			props: {
				client: kamosu.client,
				branchId: 'b_gf',
				navigate: async (to: string) => void went.push(to),
			},
		});
		const row = (await screen.findByText('Imported')).closest('li') as HTMLElement;
		expect(within(row).getByText('The recipe now')).toBeInTheDocument();
		await fireEvent.click(within(row).getByText('Imported'));
		expect(went).toEqual(['/recipes/b_gf']);
	});
});

describe('a cooking that changed the recipe, in the Thread (#209)', () => {
	const version = (sequence: number, change_note: string) => ({
		branch_id: 'b_mine',
		sequence,
		version_id: `v_${sequence}`,
		parent_version_id: sequence === 1 ? null : `v_${sequence - 1}`,
		hand_id: 'h_stephane',
		hand_name: 'Stéphane',
		name: null,
		change_note,
		created_at: `2026-03-0${sequence}T00:00:00Z`,
		translates_version_id: null,
		language: 'en',
	});

	/** A cooking that started from the first Version and was rated Again. */
	const tweaked = (eaten_version_id: string) => ({
		id: 'at_1',
		lineage_id: 'l_1',
		person_id: 'p_1',
		person_name: 'Stéphane',
		mine: true,
		version_id: 'v_1',
		eaten_version_id,
		current_step_index: 0,
		ticked_ingredients: [],
		ticked_rests: [],
		cooking_yield: null,
		note: null,
		rating: 'again' as const,
		finished_at: '2026-03-02T00:00:00Z',
		resumable: false,
		created_at: '2026-03-02T00:00:00Z',
		last_action_at: '2026-03-02T00:00:00Z',
		as_cooked: null,
		photographs: [],
	});

	/** Two Versions on one Branch, and whichever cookings a test hangs off them. */
	const threadWith = <Cooking>(attempts: Cooking[]) => ({
		lineage_id: 'l_1',
		read_mark: 'm_1',
		title: 'Tteokbokki',
		branches: [threadBranch('b_mine', { head_version_id: 'v_2' })],
		versions: [version(1, 'As it came'), version(2, 'Less five-spice')],
		attempts,
	});

	function renderCooked(eaten_version_id: string) {
		renderThread('b_mine', { get_thread: threadWith([tweaked(eaten_version_id)]) });
	}

	const rowOf = async (changeNote: string) =>
		(await screen.findByText(changeNote)).closest('li') as HTMLElement;

	it('shows the cooking and its rating under the Version it was kept as, and nowhere else', async () => {
		renderCooked('v_2');

		const keptAs = await rowOf('Less five-spice');
		expect(
			within(keptAs).getByRole('button', { name: 'You cooked this · Would cook again' }),
		).toBeInTheDocument();
		const startedFrom = await rowOf('As it came');
		expect(within(startedFrom).queryByRole('button', { name: /cooked/ })).not.toBeInTheDocument();
	});

	it('leaves a cooking nobody kept under the Version it started from', async () => {
		renderCooked('v_1');

		const startedFrom = await rowOf('As it came');
		expect(
			within(startedFrom).getByRole('button', { name: 'You cooked this · Would cook again' }),
		).toBeInTheDocument();
		const newer = await rowOf('Less five-spice');
		expect(within(newer).queryByRole('button', { name: /cooked/ })).not.toBeInTheDocument();
	});

	it('keeps a cooking on the History where a Thread kept on the phone names no eaten Version', async () => {
		// Built by hand, past the stand-in's check: this is the shape an answer
		// kept before #209 has, and the Catalogue no longer declares it.
		const before: Partial<ReturnType<typeof tweaked>> = tweaked('v_1');
		delete before.eaten_version_id;
		const onThePhone = threadWith([before]) as GetThreadOutput;
		const { client } = standIn({ get_person: NOBODY });
		render(ThreadTestHarness, {
			props: {
				client: { ...client, getThread: () => Promise.resolve(onThePhone) },
				branchId: 'b_mine',
			},
		});

		const startedFrom = await rowOf('As it came');
		expect(
			within(startedFrom).getByRole('button', { name: 'You cooked this · Would cook again' }),
		).toBeInTheDocument();
	});

	describe('a Version cooked several times (#249)', () => {
		type Rating = 'again' | 'tweak' | 'no' | null;
		const NAMES: Record<string, string> = { p_me: 'Stéphane', p_camille: 'Camille', p_sam: 'Sam' };

		/** A cooking of the first Version, on a day in March, by the reader unless said. */
		const cooking = (day: number, rating: Rating, note: string | null = null, by = 'p_me') => ({
			...tweaked('v_1'),
			id: `at_${day}`,
			person_id: by,
			person_name: NAMES[by],
			mine: by === 'p_me',
			rating,
			note,
			created_at: `2026-03-${String(day).padStart(2, '0')}T12:00:00Z`,
		});

		/** The buttons saying who cooked the first Version, as their words (#652). */
		async function badges(attempts: ReturnType<typeof cooking>[]) {
			renderThread('b_mine', { get_thread: threadWith(attempts) });
			const row = await rowOf('As it came');
			// The first button is the Version itself. Nobody here may name it,
			// so the rest say who cooked it.
			const [, ...cooked] = within(row).getAllByRole('button');
			return { row, words: cooked.map((button) => button.textContent.trim()) };
		}

		/** What the open sheet says, line by line. */
		const sheetLines = () =>
			[...screen.getByRole('dialog').querySelectorAll('li')].map((line) =>
				(line.textContent ?? '').replace(/\s+/g, ' ').trim(),
			);

		it('says one cooking of yours in words with its verdict, and opens it (#652)', async () => {
			const { row, words } = await badges([cooking(2, 'again', 'Crisp.')]);
			expect(words).toEqual(['You cooked this · Would cook again']);

			await fireEvent.click(
				within(row).getByRole('button', { name: 'You cooked this · Would cook again' }),
			);
			const sheet = screen.getByRole('dialog', { name: 'Cooked 2 Mar 2026' });
			expect(within(sheet).getByText('Would cook again')).toBeInTheDocument();
			expect(within(sheet).getByText('Crisp.')).toBeInTheDocument();
		});

		it('says a cooking with no rating in words alone', async () => {
			const { words } = await badges([cooking(2, null)]);
			expect(words).toEqual(['You cooked this']);
		});

		it('says how often you cooked it, with the verdict once however often it was given', async () => {
			const { row, words } = await badges([
				cooking(2, 'again', 'First go.'),
				cooking(5, 'again'),
				cooking(9, 'again', 'Third go.'),
			]);
			const said = 'You cooked this 3 times · Would cook again';
			expect(words).toEqual([said]);

			// Every cooking is still one press away, newest first.
			await fireEvent.click(within(row).getByRole('button', { name: said }));
			expect(
				screen.getByRole('dialog', { name: 'You cooked this version 3 times' }),
			).toBeInTheDocument();
			expect(sheetLines()).toEqual([
				'9 Mar 2026 · Would cook again Third go.',
				'5 Mar 2026 · Would cook again No notes written down.',
				'2 Mar 2026 · Would cook again First go.',
			]);
		});

		it('shows the last rating where they differ, and the older ones on opening', async () => {
			const { row, words } = await badges([cooking(2, 'again'), cooking(5, 'no', 'Too salty.')]);
			const said = "You cooked this 2 times · Wouldn't cook again";
			expect(words).toEqual([said]);

			await fireEvent.click(within(row).getByRole('button', { name: said }));
			expect(sheetLines()).toEqual([
				"5 Mar 2026 · Wouldn't cook again Too salty.",
				'2 Mar 2026 · Would cook again No notes written down.',
			]);
		});

		it('keeps the last rating given when a later cooking has none', async () => {
			const { row, words } = await badges([cooking(2, 'again'), cooking(5, null)]);
			const said = 'You cooked this 2 times · Would cook again';
			expect(words).toEqual([said]);

			await fireEvent.click(within(row).getByRole('button', { name: said }));
			expect(sheetLines()).toEqual([
				'5 Mar 2026 No notes written down.',
				'2 Mar 2026 · Would cook again No notes written down.',
			]);
		});

		it('puts everyone else together in a second button, by name', async () => {
			const { row, words } = await badges([
				cooking(2, 'again'),
				cooking(3, 'tweak', 'Less vanilla.', 'p_sam'),
				cooking(4, 'again', null, 'p_camille'),
				cooking(5, 'again', null, 'p_sam'),
			]);
			expect(words).toEqual(['You cooked this · Would cook again', 'Cooked by Sam ×2 · Camille']);

			await fireEvent.click(
				within(row).getByRole('button', { name: 'Cooked by Sam ×2 · Camille' }),
			);
			expect(
				screen.getByRole('dialog', { name: 'Others cooked this version 3 times' }),
			).toBeInTheDocument();
			expect(sheetLines()).toEqual([
				'Sam · 5 Mar 2026 · Would cook again No notes written down.',
				'Camille · 4 Mar 2026 · Would cook again No notes written down.',
				'Sam · 3 Mar 2026 · Would change something Less vanilla.',
			]);
		});

		it('opens the one cooking of someone else with their name on it', async () => {
			const { row, words } = await badges([cooking(4, 'no', 'Sour.', 'p_camille')]);
			expect(words).toEqual(['Cooked by Camille']);

			await fireEvent.click(within(row).getByRole('button', { name: 'Cooked by Camille' }));
			const sheet = screen.getByRole('dialog', { name: 'Camille cooked 4 Mar 2026' });
			expect(within(sheet).getByText("Wouldn't cook again")).toBeInTheDocument();
			expect(within(sheet).getByText('Sour.')).toBeInTheDocument();
		});

		it('tells whose a cooking is by its id where a Thread kept on the phone does not say', async () => {
			// Built by hand, as the test above: the shape an answer kept before #249 has.
			const kept = [cooking(2, 'again', null, 'p_nobody'), cooking(3, 'no', null, 'p_camille')].map(
				(each) => {
					const before: Partial<typeof each> = { ...each };
					delete before.mine;
					delete before.person_name;
					return before;
				},
			);
			const { client } = standIn({ get_person: NOBODY });
			render(ThreadTestHarness, {
				props: {
					client: {
						...client,
						getThread: () => Promise.resolve(threadWith(kept) as GetThreadOutput),
					},
					branchId: 'b_mine',
				},
			});

			const row = await rowOf('As it came');
			expect(
				await within(row).findByRole('button', { name: 'You cooked this · Would cook again' }),
			).toBeInTheDocument();
			expect(
				within(row).getByRole('button', { name: 'Cooked by Someone Kamosu has no name for' }),
			).toBeInTheDocument();
		});
	});
});

describe('a Language said, in the Thread', () => {
	/** One occurrence on one Branch, with everything the Catalogue requires. */
	const occurrence = (sequence: number, version_id: string, language: string, extra = {}) => ({
		branch_id: 'b_mine',
		sequence,
		version_id,
		parent_version_id: sequence === 1 ? null : 'v_1',
		hand_id: 'h_stephane',
		hand_name: 'Stéphane',
		name: null,
		change_note: null,
		created_at: '2026-09-22T00:00:00Z',
		translates_version_id: null,
		language,
		...extra,
	});

	/**
	 * Saying a recipe's Language appends an occurrence of the head content
	 * carrying the new Language — the SAME Version id, occurring twice, told
	 * apart by its sequence. That is what `set_recipe_language` does.
	 */
	const saidItIsFrench = {
		get_thread: {
			lineage_id: 'l_1',
			read_mark: 'm_1',
			title: 'Tteokbokki',
			branches: [
				{
					branch_id: 'b_mine',
					cookbook: cookbookLabel('c_1', ['Stéphane']),
					name: null,
					mine: true,
					arrived: false,
					hand_id: 'h_stephane',
					hand_name: 'Stéphane',
					language: 'fr',
					head_version_id: 'v_1',
					translation: null,
				},
			],
			versions: [
				occurrence(1, 'v_1', 'en', { change_note: 'Written down' }),
				occurrence(2, 'v_1', 'fr'),
			],
			attempts: [],
		},
	} as Answers;

	it('says which entry changed the Language, rather than repeating the row', async () => {
		// #106's promise, kept: a Language change MAKES a Version, unlike
		// tagging (#104) or relating (#105), and the sheet says so before it is
		// tapped. Without this the trace it leaves is a second identical row
		// with nothing to say for itself — the Version is there and nobody can
		// see why.
		renderThread('b_mine', saidItIsFrench);

		expect(await screen.findByText('Said this recipe is in French.')).toBeInTheDocument();
		// And it is not passed off as an ordinary save with nothing written down.
		expect(screen.queryByText('No note was written.')).not.toBeInTheDocument();
	});

	it('never folds a Language said into a run of quiet saves', async () => {
		// It carries no name and no change note, so the fold would take it —
		// and folding away the one row that explains the duplicate is worse
		// than not drawing it at all.
		const many = {
			get_thread: {
				...(saidItIsFrench.get_thread as Record<string, unknown>),
				versions: [
					occurrence(1, 'v_1', 'en'),
					occurrence(2, 'v_2', 'en'),
					occurrence(3, 'v_3', 'en'),
					occurrence(4, 'v_4', 'en'),
					occurrence(5, 'v_4', 'fr'),
				],
			},
		} as Answers;
		renderThread('b_mine', many);

		expect(await screen.findByText('Said this recipe is in French.')).toBeInTheDocument();
	});

	it('reads a save that changed the words as the save it was', async () => {
		// The first save that fills a bare recipe sets a guessed Language with
		// its words (#321). Nobody said that Language, so the row says what the
		// save wrote down.
		const filled = {
			get_thread: {
				...(saidItIsFrench.get_thread as Record<string, unknown>),
				versions: [
					occurrence(1, 'v_1', 'en'),
					occurrence(2, 'v_2', 'fr', { change_note: 'Read from the page' }),
				],
			},
		} as Answers;
		renderThread('b_mine', filled);

		expect(await screen.findByText('Read from the page')).toBeInTheDocument();
		expect(screen.queryByText('Said this recipe is in French.')).not.toBeInTheDocument();
	});
});

describe('who wrote each Version, in the Thread (#113)', () => {
	const version = (sequence: number, hand_name: string | null) => ({
		branch_id: 'b_mine',
		sequence,
		version_id: `v_${sequence}`,
		parent_version_id: sequence === 1 ? null : `v_${sequence - 1}`,
		hand_id: sequence === 1 ? 'p_stranger' : 'p_stephane',
		hand_name,
		name: null,
		change_note: `Save ${sequence}`,
		created_at: `2026-09-0${sequence}T00:00:00Z`,
		translates_version_id: null,
		language: 'en',
	});

	it('names every Version by the name the server has for its Hand now, and says so when it has none', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [
					{
						branch_id: 'b_mine',
						cookbook: cookbookLabel('c_1', ['Chez nous']),
						name: null,
						mine: true,
						arrived: false,
						hand_id: 'k_1',
						hand_name: 'Chez nous',
						language: 'en',
						head_version_id: 'v_3',
						translation: null,
					},
				],
				// The server names a Hand live, so the oldest Version of a
				// Person who renamed themselves carries the new name too.
				versions: [version(1, null), version(2, 'Stéphane Dupont'), version(3, 'Stéphane Dupont')],
				attempts: [],
			},
		});

		expect(await screen.findAllByText(/· Stéphane Dupont$/)).toHaveLength(2);
		expect(screen.getByText(/· Someone Kamosu has no name for$/)).toBeInTheDocument();
		expect(screen.queryByText(/p_stranger|p_stephane/)).not.toBeInTheDocument();
	});
});

describe('naming a Version from the Thread (#115)', () => {
	const ME = { person_id: 'p_stephane', name: 'Stéphane', is_operator: false };
	const branch = (branch_id: string, hand_name: string) =>
		threadBranch(branch_id, {
			cookbook: cookbookLabel(`c_${branch_id}`, ['Stéphane', 'Camille'], hand_name),
			hand_id: `c_${branch_id}`,
			hand_name,
			head_version_id: 'v_3',
		});
	const saved = (
		branch_id: string,
		sequence: number,
		hand_id: string,
		extra: Record<string, unknown> = {},
	) => ({
		branch_id,
		sequence,
		version_id: `v_${sequence}`,
		parent_version_id: sequence === 1 ? null : `v_${sequence - 1}`,
		hand_id,
		hand_name: hand_id === 'p_stephane' ? 'Stéphane' : 'Camille',
		name: null,
		change_note: null,
		created_at: `2026-09-0${sequence}T00:00:00Z`,
		translates_version_id: null,
		language: 'en',
		...extra,
	});

	/**
	 * A Thread the stand-in keeps names for, the way the server does: a
	 * rename lands in it, and the next `get_thread` reads it back.
	 */
	function threadKeepingNames(
		versions: ReturnType<typeof saved>[],
		branches = [branch('b_mine', 'Chez nous')],
	) {
		const names = new Map<string, string | null>(
			versions.map((v) => [`${v.branch_id}:${v.sequence}`, v.name as string | null]),
		);
		return {
			get_person: ME,
			get_thread: () => ({
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches,
				versions: versions.map((v) => ({
					...v,
					name: names.get(`${v.branch_id}:${v.sequence}`) ?? null,
				})),
				attempts: [],
			}),
			rename_version: () => ({ name: null }),
			names,
		};
	}

	/** The Versions drawn, in order. */
	const rows = () => screen.getAllByRole('listitem');

	it('names your quiet save in place, and offers nothing on a Version another cook saved', async () => {
		const world = threadKeepingNames([
			saved('b_mine', 1, 'p_camille', { change_note: 'Mamie’s way' }),
			saved('b_mine', 2, 'p_stephane'),
		]);
		const { kamosu } = renderThread('b_mine', {
			...world,
			rename_version: () => {
				world.names.set('b_mine:2', 'Weeknight');
				return { name: 'Weeknight' };
			},
		});

		await screen.findByText('Mamie’s way');
		// Camille's row, the older: readable, nothing to rename.
		expect(within(rows()[1]).queryByRole('button', { name: /Name|Rename/ })).toBeNull();

		// Your own save is said to be yours (#652).
		expect(rows()[0]).toHaveTextContent('2 Sept 2026 · you');
		await fireEvent.click(
			await within(rows()[0]).findByRole('button', { name: 'Name this version' }),
		);
		const field = screen.getByRole('textbox', { name: 'A name for this version' });
		await fireEvent.input(field, { target: { value: 'Weeknight' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));

		expect(await screen.findByRole('status')).toHaveTextContent(
			'Named. Nothing else about this version changed.',
		);
		// The name has a line of its own, in quotes.
		expect(within(rows()[0]).getByText('“Weeknight”')).toBeInTheDocument();
		const renames = kamosu.calls.filter((call) => call.operation === 'rename_version');
		expect(renames.map((call) => call.input)).toEqual([
			{ branch_id: 'b_mine', sequence: 2, name: 'Weeknight' },
		]);
		// Naming is not saving: no Version was minted (ADR 0015).
		expect(kamosu.calls.some((call) => call.operation === 'save_recipe_version')).toBe(false);
	});

	it('clears a name as an ordinary answer, never as a mistake', async () => {
		const world = threadKeepingNames([
			saved('b_mine', 1, 'p_stephane', { name: 'Sunday gratin', change_note: 'Gruyère on top' }),
		]);
		const { kamosu } = renderThread('b_mine', {
			...world,
			rename_version: () => {
				world.names.set('b_mine:1', null);
				return { name: null };
			},
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Rename this version' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Take the name off' }));

		expect(await screen.findByRole('status')).toHaveTextContent(
			'Name removed. Nothing else about this version changed.',
		);
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.queryByText(/Sunday gratin/)).toBeNull();
		expect(kamosu.calls.find((call) => call.operation === 'rename_version')?.input).toEqual({
			branch_id: 'b_mine',
			sequence: 1,
			name: null,
		});
		// With no name left, the row offers to name it again.
		expect(screen.getByRole('button', { name: 'Name this version' })).toBeInTheDocument();
	});

	it('shows what changed beside the name, and never as something to edit', async () => {
		renderThread(
			'b_mine',
			threadKeepingNames([saved('b_mine', 1, 'p_stephane', { change_note: 'Gruyère on top' })]),
		);

		await fireEvent.click(await screen.findByRole('button', { name: 'Name this version' }));
		// The name is the only field; the note is read, with the reason it stays.
		expect(screen.getAllByRole('textbox')).toHaveLength(1);
		expect(screen.getByText('What changed')).toBeInTheDocument();
		expect(screen.getAllByText('Gruyère on top').length).toBeGreaterThan(0);
		expect(
			screen.getByText('Written when it was saved. It stays as it was written.'),
		).toBeInTheDocument();
	});

	it('names a Version several Branches share on each of them, since it is drawn once', async () => {
		const world = threadKeepingNames(
			[
				saved('b_mine', 1, 'p_stephane', { change_note: 'Written down' }),
				saved('b_chalet', 1, 'p_stephane', { change_note: 'Written down' }),
				saved('b_mine', 2, 'p_stephane', { version_id: 'v_mine', change_note: 'Less salt' }),
				saved('b_chalet', 2, 'p_camille', { version_id: 'v_chalet', change_note: 'More salt' }),
			],
			[branch('b_mine', 'Chez nous'), branch('b_chalet', 'Le Chalet')],
		);
		const { kamosu } = renderThread('b_mine', world);

		expect(await screen.findByText('Less salt')).toBeInTheDocument();
		// Newest first (#652): the Version the two share is the last row.
		await fireEvent.click(within(rows()[2]).getByRole('button', { name: 'Name this version' }));
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'The first' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));

		await screen.findByRole('status');
		expect(
			kamosu.calls.filter((call) => call.operation === 'rename_version').map((call) => call.input),
		).toEqual([
			{ branch_id: 'b_mine', sequence: 1, name: 'The first' },
			{ branch_id: 'b_chalet', sequence: 1, name: 'The first' },
		]);
		// Camille's own Version on the Chalet's line, the newest, is hers alone to name.
		expect(within(rows()[0]).queryByRole('button', { name: /Name|Rename/ })).toBeNull();
	});

	it('offers no rename on a shared Version another cook saved on one of its Branches', async () => {
		// Naming a shared row names every Branch's occurrence, and the server
		// refuses the one that is not yours, so the screen must not offer it.
		renderThread(
			'b_mine',
			threadKeepingNames(
				[
					saved('b_mine', 1, 'p_stephane', { change_note: 'Written down' }),
					saved('b_chalet', 1, 'p_camille', { change_note: 'Written down' }),
					saved('b_mine', 2, 'p_stephane', { version_id: 'v_mine', change_note: 'Less salt' }),
					saved('b_chalet', 2, 'p_camille', { version_id: 'v_chalet', change_note: 'More salt' }),
				],
				[branch('b_mine', 'Chez nous'), branch('b_chalet', 'Le Chalet')],
			),
		);

		expect(await screen.findByText('Less salt')).toBeInTheDocument();
		expect(within(rows()[2]).queryByRole('button', { name: /Name|Rename/ })).toBeNull();
		expect(
			within(rows()[1]).getByRole('button', { name: 'Name this version' }),
		).toBeInTheDocument();
	});

	it('says a failed rename failed, and reads the Thread again to show what did land', async () => {
		const world = threadKeepingNames([
			saved('b_mine', 1, 'p_stephane', { change_note: 'Gruyère' }),
		]);
		const { kamosu } = renderThread('b_mine', {
			...world,
			rename_version: { refuse: 'internal' },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Name this version' }));
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Sunday' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The name could not be saved. Try again.',
		);
		expect(screen.queryByRole('status')).toBeNull();
		await vi.waitFor(() =>
			expect(kamosu.calls.filter((call) => call.operation === 'get_thread')).toHaveLength(2),
		);
	});

	it('says it on the page the cook went on to, naming the recipe (#945)', async () => {
		const named = heldBack<Answered<'rename_version'>>();
		const { kamosu } = renderThread('b_mine', {
			...threadKeepingNames([saved('b_mine', 1, 'p_stephane', { change_note: 'Gruyère' })]),
			rename_version: () => named.answer,
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Name this version' }));
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Sunday' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'rename_version')).toBe(true),
		);

		goesOn();
		named.release({ refuse: 'internal' });
		expect(await saidThere('A version of Tteokbokki was not renamed')).toHaveTextContent(
			'The name could not be saved. Try again.',
		);
	});
});

describe('a Translation, and a Branch nothing was saved on, in the Thread (#250)', () => {
	const saved = (
		branch_id: string,
		sequence: number,
		version_id: string,
		day: string,
		extra: Partial<GetThreadOutput['versions'][number]> = {},
	): GetThreadOutput['versions'][number] => ({
		branch_id,
		sequence,
		version_id,
		parent_version_id: null,
		hand_id: 'p_stephane',
		hand_name: 'Stéphane',
		name: null,
		change_note: null,
		created_at: `2026-05-${day}T00:00:00Z`,
		translates_version_id: null,
		language: 'en',
		...extra,
	});
	const recipe = [
		saved('b_mine', 1, 'v_1', '03', { name: 'The original' }),
		saved('b_mine', 2, 'v_2', '10', { change_note: 'More flour' }),
		saved('b_mine', 3, 'v_3', '12', { change_note: 'One more egg' }),
	];
	const french = threadBranch('b_fr', { language: 'fr' });
	const rows = () => screen.getAllByRole('listitem');

	it('puts a Translation under the Version it translates, however late it was written', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [threadBranch('b_mine'), french],
				versions: [
					...recipe,
					saved('b_fr', 1, 'v_fr', '24', { translates_version_id: 'v_1', language: 'fr' }),
				],
				attempts: [],
			},
		});
		await screen.findByText('One more egg');
		// Written last and drawn just above the first Version, newest first (#652).
		expect(rows()).toHaveLength(4);
		expect(within(rows()[3]).getByText(/The original/)).toBeInTheDocument();
		// Its line comes out of that Version's dot.
		expect(rows()[3].querySelectorAll(SPROUTS)).toHaveLength(1);
		// The row names its Branch and keeps its date; nothing says what it
		// translates, since where it sits does.
		expect(rows()[2]).toHaveTextContent('Yours (French)');
		expect(rows()[2]).toHaveTextContent('24 May 2026');
		expect(screen.queryByText(/Translates/)).toBeNull();
		expect(screen.queryByText(/Splits into/)).toBeNull();
		// Rows name their Branch from the second line on, and not before it.
		expect(rows()[3]).not.toHaveTextContent('Yours');
		expect(rows()[1]).toHaveTextContent('Yours');
	});

	it('says so where the Version a Translation translates is not in the History', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [threadBranch('b_mine'), french],
				versions: [
					...recipe,
					saved('b_fr', 1, 'v_fr', '04', { translates_version_id: 'v_elsewhere', language: 'fr' }),
				],
				attempts: [],
			},
		});
		const said = await screen.findByText('Translates a version that is not in this History.');
		// Apart from the recipe's line, at the top now the History reads newest
		// first (#652), whatever its date, and nothing claims the recipe split.
		expect(rows()[0]).toContainElement(said);
		// Two Branches and no dot to say where they part: every row names its own.
		expect(rows().at(-1)).toHaveTextContent('Yours');
		expect(document.querySelector(SPROUTS)).toBeNull();
	});

	it('gives a variation nothing was saved on a row of its own, by the name it was given', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [threadBranch('b_mine'), threadBranch('b_gf', { name: 'Gluten-free' })],
				versions: [
					...recipe,
					saved('b_gf', 1, 'v_1', '03', { name: 'The original' }),
					saved('b_gf', 2, 'v_2', '10', { change_note: 'More flour' }),
				],
				attempts: [],
			},
		});
		await screen.findByText('One more egg');
		// Above the Version it starts from, and below the recipe's next one (#652).
		expect(rows()[1]).toHaveTextContent('Gluten-free');
		expect(rows()[1]).toHaveTextContent('Starts here. Nothing changed yet.');
		// It is no Version: nothing to open, name or cook from.
		expect(within(rows()[1]).queryByRole('button')).toBeNull();
		expect(rows()[0]).toHaveTextContent('One more egg');
	});

	it('says nothing changed since on the recipe, where only its variation went on', async () => {
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: [threadBranch('b_mine'), threadBranch('b_vegan', { name: 'Vegan' })],
				versions: [
					...recipe,
					...recipe.map((each) => ({ ...each, branch_id: 'b_vegan' })),
					saved('b_vegan', 4, 'v_vegan', '20', { change_note: 'No eggs' }),
				],
				attempts: [],
			},
		});
		await screen.findByText('No eggs');
		// Above the last Version it holds, by its own name: it did not start there.
		expect(rows()[1]).toHaveTextContent('Yours');
		expect(rows()[1]).toHaveTextContent('Nothing changed since.');
		expect(screen.queryByText('Starts here. Nothing changed yet.')).toBeNull();
		expect(rows()[0]).toHaveTextContent('Vegan');
		// The recipe as it stands is the Version both still hold.
		expect(within(rows()[2]).getByText('The recipe now')).toBeInTheDocument();
		expect(within(rows()[0]).getByText('Vegan as it is now')).toBeInTheDocument();
	});

	it('draws five Branches in five colours', async () => {
		const ids = ['b_mine', 'b_2', 'b_3', 'b_4', 'b_5'];
		renderThread('b_mine', {
			get_thread: {
				lineage_id: 'l_1',
				read_mark: 'm_1',
				title: 'Tteokbokki',
				branches: ids.map((id, index) =>
					threadBranch(id, index ? { name: `Variation ${index}` } : {}),
				),
				versions: ids.flatMap((id, index) => [
					saved(id, 1, 'v_1', '03'),
					saved(id, 2, `v_${id}`, `1${index}`, { change_note: `Change ${index}` }),
				]),
				attempts: [],
			},
		});
		await screen.findByText('Change 4');
		const colours = rows()
			.slice(0, -1)
			.map((row) => row.querySelector('span[style^="color"]')?.getAttribute('style'));
		expect(new Set(colours).size).toBe(5);
	});
});

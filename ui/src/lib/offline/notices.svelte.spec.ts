/**
 * "Not right now", said once at the top of the page (#76, option C).
 *
 * What these guard: one card at a time, most pressing first; each put away
 * once and remembered for as long as it should be; the offline card telling a
 * recipe the Kitchen holds from one merely kept; and the first fill waiting
 * for the person, never arriving over mobile data by surprise.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heardWhetherSignedIn } from '#lib/shell/signing-in.svelte.js';
import { aDate } from '#lib/dates.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { standIn, type Answers } from '#lib/api/stand-in.js';
import { METHOD_NAMES, type GetRecipeOutput } from '#lib/api/catalogue.js';
import {
	cookbookLabel,
	kitchenAnswer,
	theirBranch,
	threadBranch,
	threadVersion,
	writtenByMe,
} from '../../testing/recipes';
import { putAway, sayLater, theUnsaid } from '#lib/unsaid.svelte.js';
import NoticesTestHarness from './NoticesTestHarness.svelte';
import ThisDevice from '../../routes/settings/device/+page.svelte';
import { createClient, OperationError } from '#lib/api/client.js';
import type { Device } from './device.svelte';
import { sessionBegan } from './library.svelte';
import { holdTheInstallOffer, reached, recipeUnkept } from './device.svelte';
import { standing } from './standing.svelte';
import { demo } from '#lib/demo.svelte.js';
import { setLocale } from '#lib/paraglide/runtime.js';
import { fakeCaches } from '../../testing/fake-caches';
import { anInstallOffer, offerToInstall } from '../../testing/install';
import { shelfAsk } from '#lib/search.svelte.js';
import {
	BEHIND_HEADER,
	EMPTIED_NOTE,
	KEPT_HEADER,
	NOTES_CACHE,
	PHOTOGRAPHS_CACHE,
	READS_CACHE,
	readKey,
} from './reads';

/** One shelf card; `others` are the other versions of it the shelf names (#838). */
const entry = (branch_id: string, main_photo: string | null = null, others: string[] = []) => ({
	lineage_id: `l_${branch_id}`,
	read_mark: 'm_1',
	branch_id,
	head_version_id: `v_${branch_id}`,
	branches: [branch_id, ...others].map((id) => ({ branch_id: id, head_version_id: `v_${id}` })),
	title: `Recipe ${branch_id}`,
	language: 'en',
	language_fallback: false,
	main_photo,
	yield: null,
	matched: null,
	...writtenByMe(),
});

const recipe = (branch_id: string): GetRecipeOutput => ({
	branch_id,
	lineage_id: `l_${branch_id}`,
	read_mark: 'm_1',
	cookbook: cookbookLabel(),
	name: null,
	writes: true,
	mine: true,
	arrived: false,
	hand_id: 'h_1',
	language: 'en',
	origin_address: null,
	head_version_id: `v_${branch_id}`,
	translation: null,
	versions: [
		{
			sequence: 1,
			version_id: `v_${branch_id}`,
			parent_version_id: null,
			hand_id: 'h_1',
			name: null,
			change_note: null,
			created_at: '2026-09-01T00:00:00Z',
			translates_version_id: null,
			scaled_to: null,
			yield_nouns: null,
			language: 'en',
			components: [],
			content: {
				title: `Recipe ${branch_id}`,
				yield: null,
				prep_time_minutes: null,
				cook_time_minutes: null,
				note: null,
				main_photo: `p_${branch_id}`,
				nutrition: null,
				source: null,
				ingredients: [],
				steps: [],
			},
			readings: [],
			measured: { ingredients: [], steps: [] },
			cooking: { steps: [] },
		},
	],
	tags: [],
	related_recipes: [],
	cooked: { count: 0, last_cooked_at: null, ratings: [] },
});

/**
 * A recipe's Thread: the reader's own version first, then each other one,
 * every one grown from the same first Version so the page compares them.
 */
const thread = (branch_id: string, others: string[] = []) => ({
	lineage_id: `l_${branch_id}`,
	read_mark: 'm_1',
	title: 'Soup',
	branches: [threadBranch(branch_id), ...others.map((id) => theirBranch(id))],
	versions: [branch_id, ...others].flatMap((id) => [
		threadVersion(id, 'v_root'),
		threadVersion(id, `v_${id}`, 2, 'v_root'),
	]),
	attempts: [],
});

const kitchen = (id: string) => kitchenAnswer(id);

/** An instance that is no Demo. */
const ordinary = () => ({
	version: '0.1.0',
	setup_complete: true,
	password_minimum: 15,
	passkey_origin: null,
	demo: false,
});

/** A Kitchen of two recipes, one with a picture. */
const library = (): Answers => ({
	instance_status: ordinary(),
	get_person: { person_id: 'p_1', name: 'Carl', is_operator: false },
	search_recipes: { query: null, closest: false, recipes: [entry('b_1', 'p_1'), entry('b_2')] },
	get_recipe: () => recipe('b_1'),
	get_thread: () => thread('b_1'),
	// b_2's Thread names b_1 as its one other Branch, so its page would ask.
	divergence: { refuse: 'not_found' },
	list_kitchens: { kitchens: [kitchen('k_b_1'), kitchen('k_b_2')] },
	shopping_basis: {
		branch_id: 'b_1',
		read_mark: 'm_1',
		title: 'b_1',
		written_yield: null,
		yield_nouns: null,
		lines: [],
	},
	// What the phone adds its Shopping List up in with no network (#746).
	get_reading_preferences: { reading_language: 'en', reading_measures: 'metric' },
	// Home's shelves, which offline Home shows after a first visit's fill (#812).
	home_shelves: { quick_tonight_minutes: 30, shelves: [] },
	// The Shopping List, which offline Shopping shows (#834).
	get_shopping_list: { chosen: [], rows: [] },
});

const device = (over: Partial<Device> = {}): Device => ({
	secure: true,
	installed: false,
	apple: true,
	wifi: () => undefined,
	...over,
});

const fetched: string[] = [];

/** Set by `aPhoneKeeping`: what the phone does with each answer to a read. */
let keepsWhatIsAnswered:
	((operation: string, input: unknown, result: unknown) => Promise<void>) | undefined;

function setOnline(value: boolean) {
	Object.defineProperty(navigator, 'onLine', { value, configurable: true });
	dispatchEvent(new Event(value ? 'online' : 'offline'));
}

beforeEach(() => {
	// The install card is for somebody in the app (#226); the tests are.
	heardWhetherSignedIn(true);
	localStorage.clear();
	fetched.length = 0;
	keepsWhatIsAnswered = undefined;
	standing.branchId = undefined;
	standing.keptAt = undefined;
	// A page a service worker controls: reading is keeping.
	vi.stubGlobal('isSecureContext', true);
	Object.defineProperty(navigator, 'serviceWorker', {
		value: { controller: {}, addEventListener() {}, removeEventListener() {} },
		configurable: true,
	});
	vi.stubGlobal('fetch', async (url: string) => {
		fetched.push(url);
		return new Response('webp');
	});
	setOnline(true);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(navigator, 'onLine');
	Reflect.deleteProperty(navigator, 'serviceWorker');
});

function show(
	answers: Answers = library(),
	on: Device = device(),
	room: 'phone' | 'wide' = 'phone',
	below?: typeof ThisDevice,
) {
	const kamosu = standIn(answers);
	const client = keepsWhatIsAnswered
		? createClient(async (operation, input) => {
				const ask = kamosu.client[METHOD_NAMES[operation]] as (input: unknown) => Promise<unknown>;
				const answer = await ask(input);
				await keepsWhatIsAnswered?.(operation, input, answer);
				return answer;
			})
		: kamosu.client;
	render(NoticesTestHarness, { props: { client, device: on, room, below } });
	return kamosu;
}

const filled = (held: string[], more: { brought?: string[] } = {}) =>
	localStorage.setItem('kamosu.library', JSON.stringify({ filledAt: Date.now(), held, ...more }));

describe('the first fill', () => {
	it('waits to be asked, saying what it costs', async () => {
		const kamosu = show();
		expect(await screen.findByText("Your library isn't on this phone yet")).toBeInTheDocument();
		expect(screen.getByText(/2 recipes and their pictures, about 116 KB/)).toBeInTheDocument();
		// Nothing was fetched: an iPhone cannot tell wifi from mobile data.
		expect(kamosu.calls.filter((c) => c.operation === 'get_recipe')).toHaveLength(0);
	});

	it('waits its turn while a refused act is being said, one card at a time (#945)', async () => {
		sayLater({ branchId: 'b_1', title: 'Miso Soup was not deleted', why: 'The disk is full.' });
		show();
		const asked = () => screen.queryByText("Your library isn't on this phone yet");
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(asked()).toBeNull();
		putAway(theUnsaid()!);
		await vi.waitFor(() => expect(asked()).toBeInTheDocument());
	});

	it.each([
		['en', /^1 recipe and its pictures, about/],
		['fr', /^1 recette et ses photos, environ/],
		['es', /^1 receta y sus fotos, unos/],
		['nl', /^1 recept en de foto's, ongeveer/],
	] as const)(
		'says a library of one recipe in the singular, in %s (#533)',
		async (locale, said) => {
			setLocale(locale, { reload: false });
			try {
				show({
					...library(),
					search_recipes: { query: null, closest: false, recipes: [entry('b_1', 'p_1')] },
				});
				expect(await screen.findByText(said)).toBeInTheDocument();
			} finally {
				setLocale('en', { reload: false });
			}
		},
	);

	it('reads every recipe as its page would, with its pictures, when asked', async () => {
		const kamosu = show({
			...library(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [entry('b_1', 'p_1', ['b_friend']), entry('b_2')],
			},
			get_thread: () => thread('b_1', ['b_friend']),
			divergence: { refuse: 'not_found' },
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Fetch it now' }));

		await waitFor(() =>
			expect(screen.queryByText("Your library isn't on this phone yet")).not.toBeInTheDocument(),
		);
		const asked = kamosu.calls.map((c) => c.operation);
		const read = kamosu.calls
			.filter((c) => c.operation === 'get_recipe')
			.map((c) => (c.input as { branch_id: string }).branch_id);
		// Both shelf cards, and the friend's version the Thread named (#131).
		expect(read).toEqual(expect.arrayContaining(['b_1', 'b_2', 'b_friend']));
		expect(asked.filter((o) => o === 'get_thread').length).toBe(read.length);
		// What each puts on a Shopping List, so the list adds up with no network (#77).
		expect(asked.filter((o) => o === 'shopping_basis').length).toBe(read.length);
		// And the list itself, so offline it is the list and not an empty one (#834).
		expect(asked).toContain('get_shopping_list');
		// The friend's version laid over the reader's own, which is what the
		// switch compares every version against (#131, screen choice 1).
		expect(
			kamosu.calls
				.filter((c) => c.operation === 'divergence')
				.map((c) => c.input as { branch_id: string; other_branch_id: string }),
		).toContainEqual({ branch_id: 'b_1', other_branch_id: 'b_friend' });
		expect(fetched).toContain('/api/photographs/p_1/card');
		expect(fetched).toContain('/api/photographs/p_b_1/page');
		// Remembered, so the next start only tops it up.
		expect(JSON.parse(localStorage.getItem('kamosu.library')!).held.sort()).toEqual([
			'b_1',
			'b_2',
			'b_friend',
		]);
	});

	it('also fills every other version of a recipe the Thread names', async () => {
		// The shelf shows one card per Lineage, and names every other version
		// of it this Person may see, as the Thread does (#131, #838).
		const kamosu = show({
			...library(),
			search_recipes: { query: null, closest: false, recipes: [entry('b_1', null, ['b_other'])] },
			get_thread: () => thread('b_1', ['b_other']),
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Fetch it now' }));
		await waitFor(() =>
			expect(JSON.parse(localStorage.getItem('kamosu.library') ?? '{}').filledAt).toBeDefined(),
		);
		const read = kamosu.calls
			.filter((c) => c.operation === 'get_recipe')
			.map((c) => (c.input as { branch_id: string }).branch_id);
		expect(read).toEqual(['b_1', 'b_other']);
	});

	it('compares nothing on a recipe the Person has no version of', async () => {
		// Two of somebody else's versions, and none of the reader's: the page
		// has nothing to mark them against, so nothing is asked (#131).
		const kamosu = show({
			...library(),
			search_recipes: { query: null, closest: false, recipes: [entry('b_1')] },
			get_thread: () => ({
				...thread('b_1', ['b_2']),
				branches: [theirBranch('b_1'), theirBranch('b_2', 'Luc')],
			}),
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Fetch it now' }));
		await waitFor(() =>
			expect(JSON.parse(localStorage.getItem('kamosu.library') ?? '{}').filledAt).toBeDefined(),
		);
		expect(kamosu.calls.filter((c) => c.operation === 'divergence')).toHaveLength(0);
	});

	it("learns which recipes are the Kitchen's before any fill, and keeps that", async () => {
		show();
		await screen.findByText("Your library isn't on this phone yet");
		expect(JSON.parse(localStorage.getItem('kamosu.library')!)).toEqual({
			held: ['b_1', 'b_2'],
			recipes: 2,
		});
	});

	it('starts by itself where the phone says it is on wifi', async () => {
		const kamosu = show(library(), device({ wifi: () => true }));
		await waitFor(() =>
			expect(kamosu.calls.filter((c) => c.operation === 'get_recipe')).toHaveLength(2),
		);
	});

	it('steps aside until next time on "When I\'m on wifi"', async () => {
		show();
		await fireEvent.click(await screen.findByRole('button', { name: "When I'm on wifi" }));
		expect(screen.queryByText("Your library isn't on this phone yet")).not.toBeInTheDocument();
		// The next thing worth saying takes its place.
		expect(screen.getByText('Keep Kamosu on your phone')).toBeInTheDocument();
	});

	describe('on a first visit, while the service worker installs (#820)', () => {
		/** A page no worker answers yet; `takes()` is the worker taking it. */
		function aFirstVisit() {
			const workers = new EventTarget() as EventTarget & { controller: object | null };
			workers.controller = null;
			Object.defineProperty(navigator, 'serviceWorker', { value: workers, configurable: true });
			return () => {
				workers.controller = {};
				workers.dispatchEvent(new Event('controllerchange'));
			};
		}

		beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
		afterEach(() => vi.useRealTimers());

		it('is offered however long the worker takes to take the page', async () => {
			const takes = aFirstVisit();
			const kamosu = show();
			await vi.advanceTimersByTimeAsync(30_000);
			expect(kamosu.calls.filter((c) => c.operation === 'search_recipes')).toHaveLength(0);
			expect(screen.queryByText("Your library isn't on this phone yet")).not.toBeInTheDocument();

			takes();
			expect(await screen.findByRole('button', { name: 'Fetch it now' })).toBeInTheDocument();
		});

		it('is looked at once when a Session begins while it waits', async () => {
			const takes = aFirstVisit();
			const kamosu = show();
			await vi.advanceTimersByTimeAsync(1_000);
			sessionBegan();
			await vi.advanceTimersByTimeAsync(1_000);

			takes();
			await screen.findByRole('button', { name: 'Fetch it now' });
			expect(kamosu.calls.filter((c) => c.operation === 'search_recipes')).toHaveLength(1);
		});
	});

	it('is forgotten when someone else signs in on this phone', async () => {
		filled(['b_1']);
		sessionBegan();
		expect(localStorage.getItem('kamosu.library')).toBeNull();
	});
});

describe('counting the library (#809)', () => {
	/**
	 * Two recipes on the shelf, as Recipes counts them, and three versions to
	 * keep: b_1's card names a friend's version the shelf shows no card of.
	 */
	const withAFriendsVersion = (): Answers => ({
		...library(),
		search_recipes: {
			query: null,
			closest: false,
			recipes: [entry('b_1', 'p_1', ['b_friend']), entry('b_2')],
		},
		get_thread: (input: unknown) =>
			(input as { branch_id: string }).branch_id === 'b_1'
				? thread('b_1', ['b_friend'])
				: thread((input as { branch_id: string }).branch_id),
	});

	it("counts toward the shelf's number while it fetches, and never moves it", async () => {
		const progress: string[] = [];
		const answers = withAFriendsVersion();
		const kamosu = show({
			...answers,
			// Each read waits a turn, so the screen has drawn the count before
			// it is read off.
			get_recipe: async (input: unknown) => {
				await new Promise((resolve) => setTimeout(resolve, 0));
				const said = document.body.textContent?.match(/Fetching your library · \d+ of \d+/);
				if (said) progress.push(said[0]);
				return recipe((input as { branch_id: string }).branch_id);
			},
		});
		expect(await screen.findByText(/^2 recipes and their pictures/)).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Fetch it now' }));
		await waitFor(() =>
			expect(JSON.parse(localStorage.getItem('kamosu.library') ?? '{}').filledAt).toBeDefined(),
		);
		// All three versions were brought over, and the count stayed the shelf's.
		expect(kamosu.calls.filter((c) => c.operation === 'get_recipe')).toHaveLength(3);
		expect(progress.length).toBeGreaterThan(0);
		for (const said of progress) expect(said).toMatch(/ of 2$/);
	});

	it('says on This device the number Recipes says, not how many versions it keeps', async () => {
		show(withAFriendsVersion(), device(), 'phone', ThisDevice);
		// Offered by Home's card and by This device alike.
		const [fetch] = await screen.findAllByRole('button', { name: 'Fetch it now' });
		await fireEvent.click(fetch);
		expect(await screen.findByText(/^2 recipes on this phone, updated/)).toBeInTheDocument();
		expect(JSON.parse(localStorage.getItem('kamosu.library')!).held).toHaveLength(3);
	});

	it('says the same number offline, from what the device kept', async () => {
		localStorage.setItem(
			'kamosu.library',
			JSON.stringify({ filledAt: Date.now(), held: ['b_1', 'b_2', 'b_friend'], recipes: 2 }),
		);
		show(
			{
				...library(),
				search_recipes: () => {
					throw new OperationError('search_recipes', 'internal', 'gone', { reached: false });
				},
			},
			device(),
			'phone',
			ThisDevice,
		);
		expect(await screen.findByText(/^2 recipes on this phone, updated/)).toBeInTheDocument();
	});

	it('says "Bring it up to date" ran, even with nothing new to bring', async () => {
		filled(['b_1', 'b_2']);
		show(library(), device(), 'phone', ThisDevice);
		await fireEvent.click(await screen.findByRole('button', { name: 'Bring it up to date' }));
		expect(
			await screen.findByText('Checked just now: your library is up to date.'),
		).toHaveAttribute('role', 'status');
	});

	it('says when "Bring it up to date" could not reach Kamosu', async () => {
		filled(['b_1', 'b_2']);
		show(
			{
				...library(),
				get_recipe: () => {
					throw new OperationError('get_recipe', 'internal', 'gone', { reached: false });
				},
			},
			device(),
			'phone',
			ThisDevice,
		);
		await fireEvent.click(await screen.findByRole('button', { name: 'Bring it up to date' }));
		expect(await screen.findByText('Kamosu could not be reached.')).toBeInTheDocument();
	});

	it('asks what the library is now, so a recipe added since is brought and counted', async () => {
		filled(['b_1', 'b_2']);
		const kamosu = show(library(), device(), 'phone', ThisDevice);
		const bring = await screen.findByRole('button', { name: 'Bring it up to date' });
		expect(screen.getByText(/^2 recipes on this phone/)).toBeInTheDocument();
		kamosu.answer('search_recipes', {
			query: null,
			closest: false,
			recipes: [entry('b_1', 'p_1'), entry('b_2'), entry('b_3')],
		});
		await fireEvent.click(bring);
		expect(
			await screen.findByText('Checked just now: your library is up to date.'),
		).toBeInTheDocument();
		expect(screen.getByText(/^3 recipes on this phone/)).toBeInTheDocument();
		expect(
			kamosu.calls
				.filter((c) => c.operation === 'get_recipe')
				.map((c) => (c.input as { branch_id: string }).branch_id),
		).toContain('b_3');
	});

	it('says to sign in again when the Session has ended', async () => {
		const phone = aPhoneKeeping();
		filled(['b_1', 'b_2'], { brought: ['b_1', 'b_2'] });
		const kamosu = show(library(), device(), 'phone', ThisDevice);
		const bring = await screen.findByRole('button', { name: 'Bring it up to date' });
		kamosu.answer('search_recipes', {
			refuse: 'unauthorized',
			reason: 'credential_names_nobody',
		});
		// The worker empties the reads with the Session.
		phone.forget('search_recipes', shelfAsk());
		await fireEvent.click(bring);
		expect(
			await screen.findByText(
				'This device is signed out. Sign in again to bring your library up to date.',
			),
		).toHaveAttribute('role', 'status');
	});
});

/**
 * What the phone keeps, as the page sees it: the reads the worker kept, the
 * pictures, and the worker's notes, standing in for the browser's caches.
 */
function aPhoneKeeping() {
	const { stores, caches: ofThePhone, phone } = fakeCaches();
	vi.stubGlobal('caches', ofThePhone);
	const { open } = ofThePhone;
	const keep = (operation: string, input: unknown, result: unknown) =>
		open(READS_CACHE).then((store) =>
			store.put(
				readKey(location.origin, operation, input),
				new Response(JSON.stringify({ ok: true, result }), {
					headers: { [KEPT_HEADER]: '1000' },
				}),
			),
		);
	/**
	 * What the worker does with an answer: keeps it. A copy a test put there
	 * itself is left, for the test to say what becomes of it.
	 */
	const kept = new Set<string>();
	keepsWhatIsAnswered = async (operation, input, result) => {
		const key = readKey(location.origin, operation, input);
		// A phone with no storage left still hands the answer over.
		if (stores.get(READS_CACHE)?.has(key) && !kept.has(key)) return;
		await keep(operation, input, result).then(
			() => kept.add(key),
			() => {},
		);
	};
	const ask = globalThis.fetch;
	vi.stubGlobal('fetch', async (path: string) => {
		const picture = await ask(path);
		const store = await open(PHOTOGRAPHS_CACHE);
		await store.put(path, picture.clone()).catch(() => {});
		return picture;
	});
	return {
		phone,
		/** A recipe kept whole at this read mark, as a fill leaves it (#869). */
		recipe(branchId: string, read_mark = 'm_1') {
			return Promise.all([
				keep('get_recipe', { branch_id: branchId }, { ...recipe(branchId), read_mark }),
				keep('shopping_basis', { branch_id: branchId }, { read_mark }),
				keep('get_thread', { branch_id: branchId }, { ...thread(branchId), read_mark }),
				open(PHOTOGRAPHS_CACHE).then((store) =>
					store.put(`/api/photographs/p_${branchId}/card`, new Response('webp')),
				),
			]);
		},
		/** One answer about a recipe kept again on its own, as opening its page does. */
		again: (operation: string, branch_id: string, read_mark: string) =>
			keep(operation, { branch_id }, { read_mark }),
		/** One answer let go of. */
		forget: (operation: string, input: unknown) =>
			stores.get(READS_CACHE)?.delete(readKey(location.origin, operation, input)),
		/** The Recipes shelf as the phone kept it, which the survey asks again. */
		shelf: () => keep('search_recipes', shelfAsk(), { query: null, closest: false, recipes: [] }),
		/** The worker's note that an upgrade emptied the reads at `at`. */
		emptied(at: number) {
			stores.delete(READS_CACHE);
			void open(NOTES_CACHE).then((store) => store.put(EMPTIED_NOTE, new Response(String(at))));
		},
		behind: (operation: string, input: unknown) =>
			stores
				.get(READS_CACHE)
				?.get(readKey(location.origin, operation, input))
				?.headers.has(BEHIND_HEADER),
	};
}

const recipesRead = (kamosu: ReturnType<typeof standIn>) =>
	kamosu.calls
		.filter((c) => c.operation === 'get_recipe')
		.map((c) => (c.input as { branch_id: string }).branch_id);

describe('keeping the library level with Kamosu (#838)', () => {
	it('reads again a recipe saved since the phone kept it, and only that one', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1', 'm_old');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		const marked: Record<string, boolean | undefined> = {};
		const kamosu = show({
			...library(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [{ ...entry('b_1', 'p_b_1'), read_mark: 'm_new' }, entry('b_2', 'p_b_2')],
			},
			get_recipe: (input: unknown) => {
				const { branch_id } = input as { branch_id: string };
				marked.recipe = phone.behind('get_recipe', { branch_id });
				marked.thread = phone.behind('get_thread', { branch_id });
				marked.other = phone.behind('get_recipe', { branch_id: 'b_2' });
				return recipe(branch_id);
			},
		});
		await waitFor(() => expect(recipesRead(kamosu)).toEqual(['b_1']));
		// Marked behind before it is read, so the worker asks Kamosu rather
		// than answering with the copy being replaced; the other is left be.
		expect(marked).toEqual({ recipe: true, thread: true, other: false });
	});

	it('reads again a recipe corrected with no new Version (#869)', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1', 'm_old');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		const kamosu = show({
			...library(),
			search_recipes: {
				query: null,
				closest: false,
				// The head the phone kept it at, and another mark.
				recipes: [{ ...entry('b_1', 'p_b_1'), read_mark: 'm_new' }, entry('b_2', 'p_b_2')],
			},
		});
		const basisRead = () =>
			kamosu.calls.filter((c) => c.operation === 'shopping_basis').map((c) => c.input);
		await waitFor(() => expect(basisRead()).toEqual([{ branch_id: 'b_1' }]));
		expect(recipesRead(kamosu)).toEqual(['b_1']);
	});

	it.each(['shopping_basis', 'get_thread'])(
		'reads a recipe again when only its kept %s is behind, its page opened since (#869)',
		async (operation) => {
			const phone = aPhoneKeeping();
			await phone.recipe('b_1', 'm_new');
			await phone.again(operation, 'b_1', 'm_old');
			await phone.recipe('b_2');
			filled(['b_1', 'b_2']);
			const kamosu = show({
				...library(),
				search_recipes: {
					query: null,
					closest: false,
					recipes: [{ ...entry('b_1', 'p_b_1'), read_mark: 'm_new' }, entry('b_2', 'p_b_2')],
				},
			});
			await waitFor(() => expect(recipesRead(kamosu)).toEqual(['b_1']));
		},
	);

	it('reads nothing again when no recipe has moved', async () => {
		const phone = aPhoneKeeping();
		phone.recipe('b_1');
		phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		const kamosu = show({
			...library(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [entry('b_1', 'p_b_1'), entry('b_2', 'p_b_2')],
			},
		});
		const before = JSON.parse(localStorage.getItem('kamosu.library')!).filledAt;
		await waitFor(() =>
			expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeGreaterThan(before),
		);
		expect(recipesRead(kamosu)).toEqual([]);
	});

	it('reads again another version saved on its own, with the rest of its recipe', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1');
		await phone.recipe('b_friend', 'm_old');
		await phone.recipe('b_2');
		filled(['b_1', 'b_friend', 'b_2']);
		const kamosu = show({
			...library(),
			search_recipes: {
				query: null,
				closest: false,
				recipes: [entry('b_1', 'p_b_1', ['b_friend']), entry('b_2', 'p_b_2')],
			},
			// Kamosu's answer replaces the copy, as the worker does.
			get_recipe: async (input: unknown) => {
				const { branch_id } = input as { branch_id: string };
				await phone.recipe(branch_id);
				return recipe(branch_id);
			},
		});
		await waitFor(() => expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_friend']));
		// The card's Thread too, which names the version that moved.
		expect(
			kamosu.calls
				.filter((c) => c.operation === 'get_thread')
				.map((c) => (c.input as { branch_id: string }).branch_id),
		).toContain('b_1');
	});

	it('asks Kamosu what the library is, never the shelf the phone kept', async () => {
		const phone = aPhoneKeeping();
		await phone.shelf();
		filled(['b_1', 'b_2']);
		const was = JSON.parse(localStorage.getItem('kamosu.library')!).filledAt;
		let markedWhenAsked: boolean | undefined;
		show({
			...library(),
			// What the worker does with Kamosu reached: the new shelf replaces
			// the copy, with no mark.
			search_recipes: async () => {
				markedWhenAsked = phone.behind('search_recipes', shelfAsk());
				await phone.shelf();
				return { query: null, closest: false, recipes: [entry('b_1'), entry('b_2')] };
			},
		});
		await waitFor(() =>
			expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeGreaterThan(was),
		);
		// Marked behind before it was asked, so the worker asked Kamosu.
		expect(markedWhenAsked).toBe(true);
	});

	it('says nothing is updated when the shelf the phone kept answered instead', async () => {
		const phone = aPhoneKeeping();
		await phone.shelf();
		await phone.recipe('b_1');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		const was = JSON.parse(localStorage.getItem('kamosu.library')!).filledAt;
		const kamosu = show(library(), device(), 'phone', ThisDevice);
		await fireEvent.click(await screen.findByRole('button', { name: 'Bring it up to date' }));
		expect(await screen.findByText('Kamosu could not be reached.')).toBeInTheDocument();
		expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBe(was);
		expect(recipesRead(kamosu)).toEqual([]);
		// The mark comes off, so Recipes opens on its copy at once until Kamosu answers.
		expect(phone.behind('search_recipes', shelfAsk())).toBe(false);
	});

	it('says "updated" only once a recipe saved since is the new one', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1', 'm_old');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		const was = JSON.parse(localStorage.getItem('kamosu.library')!).filledAt;
		let reachable = false;
		const kamosu = show(
			{
				...library(),
				search_recipes: {
					query: null,
					closest: false,
					recipes: [{ ...entry('b_1', 'p_b_1'), read_mark: 'm_new' }, entry('b_2', 'p_b_2')],
				},
				// What the worker does: Kamosu's answer replaces the copy, or,
				// with Kamosu out of reach, the copy answers and stays behind.
				get_recipe: async (input: unknown) => {
					const { branch_id } = input as { branch_id: string };
					if (reachable) await phone.recipe(branch_id, 'm_new');
					return recipe(branch_id);
				},
			},
			device(),
			'phone',
			ThisDevice,
		);
		await waitFor(() => expect(recipesRead(kamosu)).toEqual(['b_1']));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBe(was);

		reachable = true;
		await fireEvent.click(await screen.findByRole('button', { name: 'Bring it up to date' }));
		expect(
			await screen.findByText('Checked just now: your library is up to date.'),
		).toBeInTheDocument();
		expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeGreaterThan(was);
	});

	describe('after an update emptied what the phone kept', () => {
		it('no longer says the library is here, and fetches it again at once, wifi or not', async () => {
			const phone = aPhoneKeeping();
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({ filledAt: Date.now() - 60_000, held: ['b_1', 'b_2'], recipes: 2 }),
			);
			phone.emptied(Date.now() - 1_000);
			const kamosu = show(library(), device({ wifi: () => undefined }));
			await waitFor(() => expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_2']));
			await waitFor(() =>
				expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeGreaterThan(
					Date.now() - 1_000,
				),
			);
		});

		it('says only what was opened is here while it cannot fetch it', async () => {
			const phone = aPhoneKeeping();
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({ filledAt: Date.now() - 60_000, held: ['b_1', 'b_2'], recipes: 2 }),
			);
			phone.emptied(Date.now() - 1_000);
			show({
				...library(),
				get_recipe: () => {
					throw new OperationError('get_recipe', 'internal', 'gone', { reached: false });
				},
			});
			await waitFor(() =>
				expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeUndefined(),
			);
			// Offered again, never called kept with nothing kept.
			expect(await screen.findByText("Your library isn't on this phone yet")).toBeInTheDocument();
			setOnline(false);
			expect(await screen.findByText(/only what you've opened/)).toBeInTheDocument();
		});

		it('fetches it again once, even when the clock was put back since', async () => {
			const phone = aPhoneKeeping();
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({ filledAt: Date.now() - 60_000, held: ['b_1', 'b_2'], recipes: 2 }),
			);
			// Noted an hour ahead of this clock.
			phone.emptied(Date.now() + 3_600_000);
			const kamosu = show();
			await waitFor(() =>
				expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeDefined(),
			);
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_2']);
		});

		it('fetches it again where the clock was put back before the update (#984)', async () => {
			const phone = aPhoneKeeping();
			// Filled an hour ahead of the clock as it now stands.
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({
					filledAt: Date.now() + 3_600_000,
					held: ['b_1', 'b_2'],
					recipes: 2,
				}),
			);
			phone.emptied(Date.now() - 1_000);
			show({
				...library(),
				get_recipe: () => {
					throw new OperationError('get_recipe', 'internal', 'gone', { reached: false });
				},
			});
			await waitFor(() =>
				expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeUndefined(),
			);
		});

		it('looks once the new worker that took the page mid-visit has emptied it', async () => {
			const phone = aPhoneKeeping();
			await phone.recipe('b_1');
			await phone.recipe('b_2');
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({ filledAt: Date.now() - 1_000, held: ['b_1', 'b_2'], recipes: 2 }),
			);
			const workers = new EventTarget() as EventTarget & { controller: object | null };
			workers.controller = { state: 'activated' };
			Object.defineProperty(navigator, 'serviceWorker', { value: workers, configurable: true });
			const kamosu = show({
				...library(),
				search_recipes: {
					query: null,
					closest: false,
					recipes: [entry('b_1', 'p_b_1'), entry('b_2', 'p_b_2')],
				},
			});
			await waitFor(() =>
				expect(JSON.parse(localStorage.getItem('kamosu.library')!).filledAt).toBeGreaterThan(
					Date.now() - 1_000,
				),
			);
			expect(recipesRead(kamosu)).toEqual([]);

			// The new worker takes the page as it starts, before it has emptied
			// anything (#838): nothing is looked at yet.
			const upgrade = Object.assign(new EventTarget(), { state: 'activating' });
			workers.controller = upgrade;
			workers.dispatchEvent(new Event('controllerchange'));
			const searched = kamosu.calls.filter((c) => c.operation === 'search_recipes').length;
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(kamosu.calls.filter((c) => c.operation === 'search_recipes')).toHaveLength(searched);

			phone.emptied(Date.now());
			upgrade.state = 'activated';
			upgrade.dispatchEvent(new Event('statechange'));
			await waitFor(() => expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_2']));
		});

		it.each([
			['', 0],
			[', the clock put back meanwhile (#984)', 3_600_000],
		])('reads again what a fill running across the update read before it%s', async (_, back) => {
			const phone = aPhoneKeeping();
			await phone.recipe('b_1');
			await phone.recipe('b_2', 'm_old');
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({ filledAt: Date.now() - 1_000, held: ['b_1', 'b_2'], recipes: 2 }),
			);
			const workers = new EventTarget() as EventTarget & { controller: object | null };
			workers.controller = { state: 'activated' };
			Object.defineProperty(navigator, 'serviceWorker', { value: workers, configurable: true });
			// b_2 was saved elsewhere, and its read hangs while the update lands.
			let release = () => {};
			const hanging = new Promise<void>((resolve) => (release = resolve));
			const kamosu = show({
				...library(),
				search_recipes: {
					query: null,
					closest: false,
					recipes: [entry('b_1', 'p_b_1'), { ...entry('b_2', 'p_b_2'), read_mark: 'm_new' }],
				},
				get_recipe: async (input: unknown) => {
					const { branch_id } = input as { branch_id: string };
					if (branch_id === 'b_2') await hanging;
					await phone.recipe(branch_id, branch_id === 'b_2' ? 'm_new' : 'm_1');
					return recipe(branch_id);
				},
			});
			await waitFor(() => expect(recipesRead(kamosu)).toEqual(['b_2']));

			// b_1 was found kept and passed over; now the update empties it.
			phone.emptied(Date.now() - back);
			workers.controller = { state: 'activated' };
			workers.dispatchEvent(new Event('controllerchange'));
			await waitFor(() =>
				expect(kamosu.calls.filter((c) => c.operation === 'search_recipes').length).toBe(2),
			);
			release();
			await waitFor(() => expect(recipesRead(kamosu)).toContain('b_1'));
		});

		it('fetches again every other version of a recipe the shelf names', async () => {
			const phone = aPhoneKeeping();
			localStorage.setItem(
				'kamosu.library',
				JSON.stringify({
					filledAt: Date.now() - 60_000,
					held: ['b_1', 'b_friend', 'b_2'],
					recipes: 2,
				}),
			);
			phone.emptied(Date.now() - 1_000);
			const kamosu = show({
				...library(),
				search_recipes: {
					query: null,
					closest: false,
					recipes: [entry('b_1', 'p_1', ['b_friend']), entry('b_2')],
				},
			});
			await waitFor(() => expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_2', 'b_friend']));
		});
	});
});

describe('with no storage left (#986)', () => {
	const NO_ROOM =
		'This phone has no storage left for your library. Free some up, then fetch it again.';
	const twoRecipes = (first = {}): Answers => ({
		...library(),
		search_recipes: {
			query: null,
			closest: false,
			recipes: [{ ...entry('b_1', 'p_b_1'), ...first }, entry('b_2', 'p_b_2')],
		},
		get_recipe: (input: unknown) => recipe((input as { branch_id: string }).branch_id),
	});
	const filledAt = () => JSON.parse(localStorage.getItem('kamosu.library') ?? '{}').filledAt;

	it.each([
		['anything', () => true],
		['the pictures', (cache: string) => cache === PHOTOGRAPHS_CACHE],
		['a Thread', (_: string, url: string) => url.includes('get_thread')],
	])('a fill that cannot keep %s does not end as kept, and says why', async (_, refuses) => {
		aPhoneKeeping().phone.refuses = refuses;
		show(twoRecipes(), device(), 'phone', ThisDevice);
		const [fetch] = await screen.findAllByRole('button', { name: 'Fetch it now' });
		await fireEvent.click(fetch);
		// On the card and in Settings alike.
		expect(await screen.findAllByText(NO_ROOM)).toHaveLength(2);
		expect(screen.queryByText(/on this phone, updated/)).not.toBeInTheDocument();
		// It is no wifi the phone is short of.
		expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
		expect(filledAt()).toBeUndefined();
		setOnline(false);
		expect(await screen.findByText(/only what you've opened/)).toBeInTheDocument();
	});

	it('fetches it once there is storage again', async () => {
		const { phone } = aPhoneKeeping();
		phone.refuses = () => true;
		show(twoRecipes(), device(), 'phone', ThisDevice);
		const [fetch] = await screen.findAllByRole('button', { name: 'Fetch it now' });
		await fireEvent.click(fetch);
		await screen.findAllByText(NO_ROOM);
		phone.refuses = () => false;
		await fireEvent.click(screen.getAllByRole('button', { name: 'Fetch it now' })[0]);
		expect(await screen.findByText(/^2 recipes on this phone, updated/)).toBeInTheDocument();
		expect(screen.queryByText(NO_ROOM)).not.toBeInTheDocument();
	});

	it('goes on saying the library is here, as old as it is, while every copy still stands', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1', 'm_old');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		const was = filledAt();
		phone.phone.refuses = (_, url) => !url.includes('search_recipes');
		const kamosu = show(twoRecipes({ read_mark: 'm_new' }), device(), 'phone', ThisDevice);
		await fireEvent.click(await screen.findByRole('button', { name: 'Bring it up to date' }));
		expect(await screen.findByText(NO_ROOM)).toHaveAttribute('role', 'status');
		expect(screen.getByText(/^2 recipes on this phone, updated/)).toBeInTheDocument();
		expect(filledAt()).toBe(was);
		// The old copy, taking no mark, would have answered: b_1 is not read.
		expect(recipesRead(kamosu)).not.toContain('b_1');
	});

	it('says so where the shelf it kept takes no mark, never that it is up to date', async () => {
		const phone = aPhoneKeeping();
		await phone.shelf();
		await phone.recipe('b_1');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		phone.phone.refuses = () => true;
		show(twoRecipes(), device(), 'phone', ThisDevice);
		await fireEvent.click(await screen.findByRole('button', { name: 'Bring it up to date' }));
		expect(await screen.findByText(NO_ROOM)).toBeInTheDocument();
	});

	it('is not filled from a shelf it never read', async () => {
		const phone = aPhoneKeeping();
		await phone.shelf();
		phone.phone.refuses = () => true;
		show(twoRecipes(), device(), 'phone', ThisDevice);
		expect(await screen.findAllByText(NO_ROOM)).toHaveLength(2);
		await fireEvent.click(screen.getAllByRole('button', { name: 'Fetch it now' })[0]);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(screen.getAllByText(NO_ROOM)).toHaveLength(2);
		expect(filledAt()).toBeUndefined();
	});

	it('is not filled from an empty list where Kamosu was not reached to say what it is', async () => {
		const phone = aPhoneKeeping();
		await phone.shelf();
		phone.phone.refuses = () => true;
		const kamosu = show(twoRecipes(), device(), 'phone', ThisDevice);
		await screen.findAllByText(NO_ROOM);
		phone.phone.refuses = () => false;
		phone.forget('search_recipes', shelfAsk());
		kamosu.answer('search_recipes', () => {
			throw new OperationError('search_recipes', 'internal', 'gone', { reached: false });
		});
		const fetchIt = () => screen.findAllByRole('button', { name: 'Fetch it now' });
		await fireEvent.click((await fetchIt())[0]);
		await fireEvent.click((await fetchIt())[0]);
		await fetchIt();
		expect(filledAt()).toBeUndefined();

		kamosu.answer('search_recipes', twoRecipes().search_recipes!);
		await fireEvent.click((await fetchIt())[0]);
		expect(await screen.findByText(/^2 recipes on this phone, updated/)).toBeInTheDocument();
		expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_2']);
	});

	it('does not say the library is here without the shelf that lists it', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		phone.phone.refuses = (_, url) => url.includes('search_recipes');
		show(twoRecipes(), device(), 'phone', ThisDevice);
		expect(await screen.findAllByText(NO_ROOM)).toHaveLength(2);
		expect(filledAt()).toBeUndefined();
	});

	describe('with no network', () => {
		const unreached = {
			...library(),
			search_recipes: () => {
				throw new OperationError('search_recipes', 'internal', 'gone', { reached: false });
			},
		};
		/** A library of two recipes that arrived whole, as the last page left it. */
		async function arrived() {
			const phone = aPhoneKeeping();
			await Promise.all([phone.shelf(), phone.recipe('b_1'), phone.recipe('b_2')]);
			filled(['b_1', 'b_2'], { brought: ['b_1', 'b_2'] });
			setOnline(false);
			return phone;
		}
		const OPENED = /only what you've opened/;
		const EVERY = /Every recipe in your Kitchen is on this phone/;

		it.each([
			['a recipe', 'get_recipe', { branch_id: 'b_2' }],
			['a Thread', 'get_thread', { branch_id: 'b_2' }],
			['the shelf', 'search_recipes', shelfAsk()],
		])('looks whether %s went while no page was open', async (_, operation, input) => {
			const phone = await arrived();
			phone.forget(operation, input);
			show(unreached);
			expect(await screen.findByText(OPENED)).toBeInTheDocument();
		});

		it('says the library is here where all that arrived still is', async () => {
			await arrived();
			show(unreached);
			expect(await screen.findByText(EVERY)).toBeInTheDocument();
		});

		it('does not disown it for a recipe added since, which never arrived', async () => {
			await arrived();
			filled(['b_1', 'b_2', 'b_3'], { brought: ['b_1', 'b_2'] });
			show(unreached);
			await screen.findByText("You're offline");
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(screen.getByText(EVERY)).toBeInTheDocument();
		});
	});

	it('looks at what is here where the shelf takes no mark, and brings back what is missing', async () => {
		const phone = aPhoneKeeping();
		await Promise.all([phone.shelf(), phone.recipe('b_1')]);
		filled(['b_1', 'b_2'], { brought: ['b_1', 'b_2'] });
		phone.phone.refuses = () => true;
		show(twoRecipes(), device(), 'phone', ThisDevice);
		expect(await screen.findAllByText(NO_ROOM)).toHaveLength(2);
		expect(filledAt()).toBeUndefined();

		cleanup();
		phone.phone.refuses = () => false;
		phone.forget('search_recipes', shelfAsk());
		const kamosu = show(twoRecipes(), device(), 'phone', ThisDevice);
		expect(await screen.findByText(/^2 recipes on this phone, updated/)).toBeInTheDocument();
		expect(recipesRead(kamosu).sort()).toEqual(['b_1', 'b_2']);
	});

	it('blames storage no more once Kamosu has answered with some to spare', async () => {
		const phone = aPhoneKeeping();
		await phone.shelf();
		phone.phone.refuses = () => true;
		show(twoRecipes(), device(), 'phone', ThisDevice);
		await screen.findAllByText(NO_ROOM);
		phone.phone.refuses = () => false;
		phone.forget('search_recipes', shelfAsk());
		sessionBegan('p_2');
		expect(await screen.findAllByText(/^2 recipes and their pictures/)).toHaveLength(2);
		expect(screen.queryByText(NO_ROOM)).not.toBeInTheDocument();
	});

	it('stops saying the library is here once the worker had to let the shelf go', async () => {
		const phone = aPhoneKeeping();
		await Promise.all([phone.recipe('b_1'), phone.recipe('b_2')]);
		filled(['b_1', 'b_2']);
		show(twoRecipes(), device(), 'phone', ThisDevice);
		await screen.findByText(/on this phone, updated/);
		for (const told of recipeUnkept) told();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(screen.getByText(/on this phone, updated/)).toBeInTheDocument();
		phone.forget('search_recipes', shelfAsk());
		for (const told of recipeUnkept) told();
		expect(await screen.findAllByText(NO_ROOM)).toHaveLength(2);
	});

	it('stops saying every recipe is here once the worker had to let one go', async () => {
		const phone = aPhoneKeeping();
		await phone.recipe('b_1');
		await phone.recipe('b_2');
		filled(['b_1', 'b_2']);
		show(
			{
				...library(),
				search_recipes: () => {
					throw new OperationError('search_recipes', 'internal', 'gone', { reached: false });
				},
			},
			device(),
			'phone',
			ThisDevice,
		);
		await screen.findByText(/on this phone, updated/);
		// Kept again since, so still here.
		for (const told of recipeUnkept) told('b_1');
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(screen.getByText(/on this phone, updated/)).toBeInTheDocument();
		phone.forget('get_thread', { branch_id: 'b_2' });
		for (const told of recipeUnkept) told('b_2');
		expect(await screen.findAllByText(NO_ROOM)).toHaveLength(2);
		expect(filledAt()).toBeUndefined();
	});
});

describe('offline', () => {
	it('says the whole Kitchen is here once the library is', async () => {
		filled(['b_1', 'b_2']);
		setOnline(false);
		show();
		expect(await screen.findByText("You're offline")).toBeInTheDocument();
		expect(screen.getByText(/Every recipe in your Kitchen is on this phone/)).toBeInTheDocument();
	});

	it('is said when the server is out of reach even though the browser thinks it is online', async () => {
		// A wifi with nothing behind it, or the Kamosu at home down while the
		// phone has signal: navigator.onLine says yes, and the server does not answer.
		filled(['b_1']);
		show();
		await screen.findByText('Keep Kamosu on your phone');
		reached(false);
		expect(await screen.findByText("You're offline")).toBeInTheDocument();
		reached(true);
		await waitFor(() => expect(screen.queryByText("You're offline")).not.toBeInTheDocument());
	});

	it('says only what was opened is here before the library has arrived', async () => {
		setOnline(false);
		show();
		expect(await screen.findByText(/only what you've opened/)).toBeInTheDocument();
	});

	it('says a recipe the Kitchen does not hold is the copy from the day it was opened', async () => {
		filled(['b_1']);
		standing.branchId = 'b_friend';
		standing.keptAt = new Date(2026, 8, 12);
		setOnline(false);
		show();
		expect(
			await screen.findByText(
				new RegExp(`copy kept when you opened it on ${aDate(new Date(2026, 8, 12))}`),
			),
		).toBeInTheDocument();
	});

	it('claims nothing about a recipe before this phone has learned what the Kitchen holds', async () => {
		standing.branchId = 'b_1';
		standing.keptAt = new Date(2026, 8, 12);
		setOnline(false);
		show();
		expect(await screen.findByText(/only what you've opened/)).toBeInTheDocument();
		expect(screen.queryByText(/isn't in your Kitchen/)).not.toBeInTheDocument();
	});

	it("does not call a recipe of the Kitchen's a copy, even before the first fill", async () => {
		localStorage.setItem('kamosu.library', JSON.stringify({ held: ['b_1'] }));
		standing.branchId = 'b_1';
		standing.keptAt = new Date(2026, 8, 12);
		setOnline(false);
		show();
		expect(await screen.findByText(/only what you've opened/)).toBeInTheDocument();
		expect(screen.queryByText(/isn't in your Kitchen/)).not.toBeInTheDocument();
	});

	it('is put away for this spell offline, and said again the next', async () => {
		filled(['b_1']);
		setOnline(false);
		show();
		await fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
		expect(screen.queryByText("You're offline")).not.toBeInTheDocument();

		setOnline(true);
		setOnline(false);
		expect(await screen.findByText("You're offline")).toBeInTheDocument();
	});
});

describe('over plain http://', () => {
	it('warns that nothing can be kept, once, and remembers being put away', async () => {
		show(library(), device({ secure: false }));
		expect(await screen.findByText("This connection isn't secure")).toBeInTheDocument();
		expect(screen.getByRole('alert')).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
		expect(screen.queryByText("This connection isn't secure")).not.toBeInTheDocument();

		cleanup();
		show(library(), device({ secure: false }));
		// Kamosu still works: nothing else stands in the way.
		await Promise.resolve();
		expect(screen.queryByText("This connection isn't secure")).not.toBeInTheDocument();
	});
});

describe('in a browser tab', () => {
	it('offers no install on the wide layout, where "keep Kamosu on your phone" means nothing to a laptop (#226)', async () => {
		filled(['b_1']);
		show(library(), device({ apple: true }), 'wide');
		await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
		expect(screen.queryByText(/Keep Kamosu on/)).not.toBeInTheDocument();
	});

	it('offers no install before anyone is signed in (#226, #214)', async () => {
		filled(['b_1']);
		heardWhetherSignedIn(false);
		show(library(), device({ apple: true }));
		await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
		expect(screen.queryByText('Keep Kamosu on your phone')).not.toBeInTheDocument();
	});

	it('waits for the next page after Kamosu’s words change, whose load says so (#653, G9)', async () => {
		filled(['b_1']);
		sessionStorage.setItem('kamosu.words-changed', '1');
		show(library(), device({ apple: true }));
		// Given the time the card takes to arrive on the next page below, it
		// does not arrive on this one.
		await expect(
			screen.findByText('Keep Kamosu on your phone', {}, { timeout: 500 }),
		).rejects.toThrow();
		// Asked once and forgotten: the next page offers it.
		expect(sessionStorage.getItem('kamosu.words-changed')).toBeNull();
		cleanup();
		show(library(), device({ apple: true }));
		expect(await screen.findByText('Keep Kamosu on your phone')).toBeInTheDocument();
	});

	it('explains how to add it to the Home Screen on an iPhone, and never refuses', async () => {
		filled(['b_1']);
		show(library(), device({ apple: true }));
		expect(await screen.findByText('Keep Kamosu on your phone')).toBeInTheDocument();
		expect(screen.getByText(/after 7 days without a visit/)).toBeInTheDocument();
		expect(screen.getByText('Choose Add to Home Screen')).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
		expect(screen.queryByText('Keep Kamosu on your phone')).not.toBeInTheDocument();
		expect(JSON.parse(localStorage.getItem('kamosu.put-away')!)).toEqual({ install: true });
	});

	it('writes the steps out elsewhere while no browser offers to install', async () => {
		filled(['b_1']);
		show(library(), device({ apple: false }));
		expect(
			await screen.findByText('Choose Install app, or Add to Home screen'),
		).toBeInTheDocument();
		expect(screen.getByText('Open the browser menu')).toBeInTheDocument();
		// Safari's 7 days are an iPhone's problem, not Android's.
		expect(screen.queryByText(/7 days/)).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Install Kamosu' })).not.toBeInTheDocument();
	});

	it('says nothing at all once installed, filled and online', async () => {
		filled(['b_1']);
		show(library(), device({ installed: true }));
		await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});
});

describe('when the browser offers to install Kamosu (#173)', () => {
	let stop: () => void;
	beforeEach(() => {
		stop = holdTheInstallOffer();
	});
	afterEach(() => stop());

	it('takes the offer app.html caught before the app started', async () => {
		stop();
		window.kamosuInstallOffer = anInstallOffer('accepted').event;
		stop = holdTheInstallOffer();
		expect(window.kamosuInstallOffer).toBeUndefined();
		filled(['b_1']);
		show(library(), device({ apple: false }));
		expect(await screen.findByRole('button', { name: 'Install Kamosu' })).toBeInTheDocument();
	});

	it("holds an offer sent before the card is drawn, and keeps Chrome's own bar away", async () => {
		filled(['b_1']);
		const { event } = offerToInstall('accepted');
		expect(event.defaultPrevented).toBe(true);
		show(library(), device({ apple: false }));
		expect(await screen.findByRole('button', { name: 'Install Kamosu' })).toBeInTheDocument();
		// The button stands in for the steps, and Not now stays.
		expect(screen.queryByText('Open the browser menu')).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
	});

	it("opens the browser's dialog, and puts the card away once accepted", async () => {
		filled(['b_1']);
		show(library(), device({ apple: false }));
		await screen.findByText('Keep Kamosu on your phone');
		const { prompt } = offerToInstall('accepted');
		await fireEvent.click(await screen.findByRole('button', { name: 'Install Kamosu' }));
		expect(prompt).toHaveBeenCalledOnce();
		await waitFor(() =>
			expect(screen.queryByText('Keep Kamosu on your phone')).not.toBeInTheDocument(),
		);
		expect(JSON.parse(localStorage.getItem('kamosu.put-away')!)).toEqual({ install: true });
	});

	it('falls back to the written steps when the dialog is turned down', async () => {
		filled(['b_1']);
		offerToInstall('dismissed');
		show(library(), device({ apple: false }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Install Kamosu' }));
		expect(await screen.findByText('Open the browser menu')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Install Kamosu' })).not.toBeInTheDocument();
		expect(screen.getByText('Keep Kamosu on your phone')).toBeInTheDocument();
		expect(localStorage.getItem('kamosu.put-away')).toBeNull();

		// Chrome offers again straight after a Cancel, as seen live in desktop
		// Chrome. The person just said no: the steps stay, and so does the bar away.
		const { event } = offerToInstall('accepted');
		expect(event.defaultPrevented).toBe(true);
		await Promise.resolve();
		expect(screen.queryByRole('button', { name: 'Install Kamosu' })).not.toBeInTheDocument();
		expect(screen.getByText('Open the browser menu')).toBeInTheDocument();
	});

	it('drops the offer and the card once Kamosu is installed some other way', async () => {
		filled(['b_1']);
		offerToInstall('accepted');
		show(library(), device({ apple: false }));
		await screen.findByRole('button', { name: 'Install Kamosu' });
		dispatchEvent(new Event('appinstalled'));
		await waitFor(() =>
			expect(screen.queryByText('Keep Kamosu on your phone')).not.toBeInTheDocument(),
		);
	});

	it('leaves the iPhone card as it was, offer or none', async () => {
		filled(['b_1']);
		offerToInstall('accepted');
		show(library(), device({ apple: true }));
		expect(await screen.findByText('Choose Add to Home Screen')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Install Kamosu' })).not.toBeInTheDocument();
	});
});

describe('in a Demo (#426, option 1)', () => {
	/** A Demo's library: put back every morning, so never worth keeping on a phone. */
	const demoLibrary = (): Answers => ({
		...library(),
		instance_status: { ...ordinary(), demo: true, demo_access_key: 'k' },
	});

	// A first arrival: nothing on this device says it is a Demo yet.
	beforeEach(() => {
		demo.is = false;
	});

	/** Until the library has been looked at, and whatever that would start has had time to. */
	async function libraryLookedAt(kamosu: ReturnType<typeof show>) {
		await waitFor(() => expect(kamosu.calls.map((c) => c.operation)).toContain('search_recipes'));
		await new Promise((settle) => setTimeout(settle, 50));
	}

	it('never offers the library, so the welcome card is the first thing a visitor reads', async () => {
		const kamosu = show(demoLibrary());
		await libraryLookedAt(kamosu);
		expect(screen.queryByText("Your library isn't on this phone yet")).not.toBeInTheDocument();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('copies nothing by itself, even on wifi, on a first arrival with no hint yet', async () => {
		const kamosu = show(demoLibrary(), device({ wifi: () => true }));
		await libraryLookedAt(kamosu);
		expect(kamosu.calls.filter((c) => c.operation === 'get_recipe')).toHaveLength(0);
		expect(screen.queryByText(/Fetching your library/)).not.toBeInTheDocument();
	});

	it('brings nothing level by itself after a fill asked for in Settings', async () => {
		filled(['b_1']);
		const kamosu = show(demoLibrary(), device({ wifi: () => true }));
		await libraryLookedAt(kamosu);
		expect(kamosu.calls.filter((c) => c.operation === 'get_recipe')).toHaveLength(0);
	});

	it('never asks to be kept on the Home Screen, not even before it knows it is a Demo', async () => {
		filled(['b_1']);
		const kamosu = show(demoLibrary(), device({ apple: true }));
		expect(screen.queryByText('Keep Kamosu on your phone')).not.toBeInTheDocument();
		await libraryLookedAt(kamosu);
		expect(screen.queryByText('Keep Kamosu on your phone')).not.toBeInTheDocument();
	});

	it('still says it is offline, once it knows it is a Demo', async () => {
		setOnline(false);
		const kamosu = show(demoLibrary());
		await libraryLookedAt(kamosu);
		expect(screen.getByText("You're offline")).toBeInTheDocument();
	});
});

/**
 * The library on the phone (#76, ADR 0013).
 *
 * *Your cookbook is on your phone, the rest of the instance is on the server.*
 * Every recipe of every Kitchen the Person cooks in is read once, the way the
 * recipe screen reads it, with its pictures — and because the service worker
 * keeps every read that passes through it, reading is all filling takes.
 *
 * The first fill waits: a library arriving over mobile data by surprise is
 * the thing ADR 0013 rules out. Where the browser can tell it is on wifi it
 * starts by itself; an iPhone cannot tell, so there it waits for a tap. After
 * that, each start only fetches what the phone does not hold yet.
 */

import { getContext, setContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { KamosuClient } from '#lib/api/catalogue.js';
import { OperationError } from '#lib/api/client.js';
import { PHOTOGRAPHS_CACHE, keptAt } from './reads';
import { forgetEverythingHeld } from './outbox';
import { recipeGone } from './device.svelte';
import { yoursAmong } from '#lib/cookbook.js';
import { shelfAsk } from '#lib/search.svelte.js';

/**
 * What one recipe costs the phone, measured on the dev library (2026-09-19,
 * 12 recipes): a card Display Copy averaged 34 KB and a page one 70 KB, and a
 * recipe with its Thread 5 KB. Only used to say *about* how much a first fill
 * is before it starts; nothing is decided by it.
 */
const BYTES_PER_PHOTOGRAPH = 104_000;
const BYTES_PER_RECIPE = 6_000;

/** How many recipes are read at once. Enough to be quick, few enough to be polite. */
const AT_ONCE = 3;

/** What survives on the device between visits. */
interface Kept {
	/** When the whole library last finished arriving; absent before the first fill has. */
	filledAt?: number;
	/**
	 * Which recipes are the Person's Kitchens', as last asked — saved the moment
	 * it is known rather than when a fill ends, because offline it is the only
	 * way to tell a recipe of theirs from one they only opened.
	 */
	held: string[];
	/**
	 * How many recipes the library is, counted as the Recipes shelf counts
	 * them, one per Lineage (#809), so the device says the same number
	 * offline. Absent where a device kept its library before it saved this.
	 */
	recipes?: number;
}

const KEY = 'kamosu.library';

function load(): Kept | undefined {
	try {
		const raw = localStorage.getItem(KEY);
		return raw ? (JSON.parse(raw) as Kept) : undefined;
	} catch {
		return undefined;
	}
}

function save(kept: Kept): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(kept));
	} catch {
		// Private browsing, or storage refused. The library still arrives; the
		// phone simply asks again next time.
	}
}

/**
 * - `unknown`: not yet looked at, this visit, or waiting on a first visit for
 *   the service worker to take the page.
 * - `unavailable`: nothing can be kept here — not a secure page, no service
 *   worker, or nobody signed in.
 * - `absent`: never filled; the first fill is waiting.
 * - `filling`: arriving now.
 * - `kept`: on the phone.
 */
export type Phase = 'unknown' | 'unavailable' | 'absent' | 'filling' | 'kept';

/**
 * How bringing the library over ended (#809): `done`, with all of it on the
 * device, or stopped because Kamosu was `unreached` or the Session ended
 * (`signed-out`).
 */
export type Checked = 'done' | 'unreached' | 'signed-out';

type Entry = { branch_id: string; main_photo: string | null };

export class Library {
	phase = $state<Phase>('unknown');
	/**
	 * Recipes in the Person's Kitchens, counted as the Recipes shelf counts
	 * them: one per Lineage, however many versions of it the phone keeps
	 * (#809). Every place that says how much of the library is here says this.
	 */
	count = $state(0);
	/** About how much a fill costs, in bytes. */
	bytes = $state(0);
	/** Recipes a fill has brought, each with every version of it, out of `total`. */
	done = $state(0);
	/** What a fill counts toward, fixed when it starts: `count` (#809). */
	total = $state(0);
	filledAt = $state<Date | undefined>(undefined);
	/** Branches held by the Person's Kitchens, as last known. */
	readonly held = new SvelteSet<string>();
	/** Whether `held` has ever been learned on this device. Until it has, nothing is claimed about a recipe. */
	known = $state(false);

	#kamosu: KamosuClient;
	#entries: Entry[] = [];
	#running: Promise<Checked> | undefined;
	/** Counts starts, so one overtaken while it waited for the worker can tell. */
	#latestStart = 0;

	constructor(kamosu: KamosuClient) {
		this.#kamosu = kamosu;
		this.#recall();
		recipeGone.add((branchId) => this.#gone(branchId));
	}

	/**
	 * A recipe the server says is not there any more, deleted or out of the
	 * Person's sight, which the phone has stopped keeping (#537): no longer
	 * counted as on the phone.
	 */
	#gone(branchId: string): void {
		const before = this.#entries.length;
		this.#entries = this.#entries.filter((entry) => entry.branch_id !== branchId);
		// One of the shelf's own cards, so one recipe fewer as Recipes counts
		// them; another version of a recipe leaves the count as it was.
		const shelved = this.#entries.length < before;
		if (shelved) this.count = this.#entries.length;
		this.held.delete(branchId);
		// Taken out of what the device keeps as it stands, rather than writing
		// this Library's whole view back: a sign-in since may have changed it,
		// and a fill still running saves its own at the end.
		const kept = load();
		if (kept?.held.includes(branchId)) {
			save({
				...kept,
				held: kept.held.filter((id) => id !== branchId),
				...(shelved ? { recipes: this.count } : {}),
			});
		}
	}

	/** What the device remembers of the library, which a new Session wipes. */
	#recall(): void {
		const kept = load();
		this.filledAt = kept?.filledAt ? new Date(kept.filledAt) : undefined;
		this.known = kept !== undefined;
		// A device that kept its library before it saved the count says how
		// many versions it holds until it next reaches the server.
		this.count = kept?.recipes ?? kept?.held.length ?? 0;
		this.held.clear();
		for (const id of kept?.held ?? []) this.held.add(id);
	}

	#remember(): void {
		save({ filledAt: this.filledAt?.getTime(), held: [...this.held], recipes: this.count });
		this.known = true;
	}

	/**
	 * Whether the page is showing a recipe the Person only opened — a copy from
	 * that day — rather than one of their Kitchens', which the library keeps
	 * whole. Nothing is claimed until the device has learned which are which.
	 */
	onlyOpened(branchId: string): boolean {
		return this.known && !this.held.has(branchId);
	}

	/**
	 * Find out what the library is, and bring what the phone holds level with
	 * it: silently if it was filled before, on wifi if the browser can say, and
	 * otherwise by waiting for `fill()`. A Demo brings nothing over unasked
	 * (#426), so `byItself: false` leaves both to `fill()`.
	 */
	async start(wifi: boolean | undefined, { byItself = true } = {}): Promise<void> {
		this.#recall();
		const started = ++this.#latestStart;
		if (!(await controlled())) {
			this.phase = 'unavailable';
			return;
		}
		// A Session begun while this start waited for the worker started again,
		// and that later start looks at the library in its place.
		if (started !== this.#latestStart) return;
		// Who this device is signed in as, for a device signed in before it
		// kept that (#537): what they hold offline then stays theirs when they
		// sign back in after their Session ends elsewhere. Not written over a
		// sign-in that happened while this was being asked.
		if (!signedInAs()) {
			const began = sessions.began;
			void this.#kamosu
				.getPerson()
				.then((person) => {
					if (sessions.began === began) noteSignedInAs(person.person_id);
				})
				.catch(() => {});
		}
		if ((await this.#survey()) !== 'done') {
			// Signed out, or no server: nothing to fill, and nothing to offer.
			this.phase = this.filledAt ? 'kept' : 'unavailable';
			return;
		}

		if (this.filledAt) {
			this.phase = 'kept';
			if (byItself) await this.fill({ owed: true });
		} else if (wifi === true && byItself) {
			await this.fill();
		} else {
			this.phase = 'absent';
		}
	}

	/**
	 * Ask the server what the library is now, as the Recipes shelf asks, and
	 * count it as that shelf does. Answers how the asking ended.
	 */
	async #survey(): Promise<Checked> {
		try {
			// Exactly what the Recipes shelf asks on first open, written by the
			// shelf's own function, so surveying the library is also what puts
			// that shelf on the phone (#808).
			const found = await this.#kamosu.searchRecipes(shelfAsk());
			this.#entries = found.recipes;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			return error.sessionEnded ? 'signed-out' : 'unreached';
		}
		this.count = this.#entries.length;
		const photographs = new Set(this.#entries.flatMap((e) => (e.main_photo ? [e.main_photo] : [])));
		this.bytes = photographs.size * BYTES_PER_PHOTOGRAPH + this.count * BYTES_PER_RECIPE;
		// The shelf shows one entry per Lineage; a second Branch of it in another
		// of the Person's Kitchens joins `held` when the fill reads its Thread.
		// Added to rather than replaced, because a top-up reads no Thread and
		// would otherwise forget those; a new Session starts it afresh.
		for (const entry of this.#entries) this.held.add(entry.branch_id);
		this.#remember();
		return 'done';
	}

	/**
	 * Bring it up to date now, as a cook asks it to: look at what the library
	 * is on the server, then bring every recipe of it over again (#809).
	 * Answers how it ended, so a check that found nothing missing still says
	 * it ran.
	 */
	async bringUpToDate(): Promise<Checked> {
		// A fill already under way works from what the library was when it
		// started, so this one starts after it, from what it is now.
		await this.#running;
		const surveyed = await this.#survey();
		return surveyed === 'done' ? this.fill() : surveyed;
	}

	/**
	 * Bring the whole library onto the phone now. `owed` fetches only what is
	 * missing. Answers how it ended: `done` once the whole library is on the
	 * phone, otherwise whether the network or the Session went first.
	 */
	fill(options: { owed?: boolean } = {}): Promise<Checked> {
		this.#running ??= this.#fill(options.owed ?? false).finally(() => (this.#running = undefined));
		return this.#running;
	}

	async #fill(owed: boolean): Promise<Checked> {
		const was = this.phase;
		const queue = [...this.#entries];
		// Counted as Recipes counts: one per shelf card, each done once every
		// version of it is in, so the total never moves under the cook (#809).
		this.total = queue.length;
		this.done = 0;
		if (!owed) this.phase = 'filling';
		void persist();

		/** What stopped the fill, if anything has: the network, or the Session. */
		let stopped: Checked | undefined;
		const stopping = (error: OperationError | TypeError): Checked | undefined =>
			error instanceof TypeError || !error.reached
				? 'unreached'
				: error.sessionEnded
					? 'signed-out'
					: undefined;
		// Reads kept for screens that read no recipe, each asked on its own, so
		// one refused leaves the other asked. Only a network gone stops the fill.
		const keep = async (read: () => Promise<unknown>) => {
			if (stopped) return;
			try {
				await read();
			} catch (error) {
				if (!(error instanceof OperationError)) throw error;
				stopped ??= stopping(error);
			}
		};
		// How this Person reads, which the phone adds its Shopping List up in
		// with no network (#746). Read at every fill, top-ups included, so a
		// change made online is what the next offline list follows; a screen
		// that never opened Settings would otherwise leave nothing kept, and
		// the list would fall back to American measures in English.
		await keep(() => this.#kamosu.getReadingPreferences());
		// The Shopping List itself (#834). With none kept, the phone offline had
		// no list to show or to change but an empty one, and an empty sent from
		// it wiped what other devices had added. Read at every fill, like the
		// preferences, so the copy is the one last seen online.
		await keep(() => this.#kamosu.getShoppingList({}));
		// Home's shelves, asked as Home asks them (#812). Home's own first read
		// on a first visit goes out before the service worker takes the page,
		// so it is never kept, and offline Home would have nothing to show.
		// Only when the phone holds none: Home keeps its own copy fresh each
		// time it opens online, and asking again would refresh it behind and
		// reshuffle *never cooked* under a cook looking at Home.
		if (!(await keptAt('home_shelves', {}))) await keep(() => this.#kamosu.homeShelves({}));
		const reader = async () => {
			for (let card = queue.shift(); card && !stopped; card = queue.shift()) {
				// The shelf's card, then every other version of it its Thread
				// names, which the shelf's one-entry-per-Lineage never shows.
				const versions = [card];
				for (let entry = versions.shift(); entry && !stopped; entry = versions.shift()) {
					try {
						if (!owed || (await missing(entry))) {
							for (const sibling of await this.#read(entry)) {
								if (this.held.has(sibling.branch_id)) continue;
								this.held.add(sibling.branch_id);
								versions.push(sibling);
							}
						}
					} catch (error) {
						if (!(error instanceof OperationError) && !(error instanceof TypeError)) throw error;
						// The network went, or the Session did: stop, and let the next
						// start pick up the rest. A single recipe refused, deleted
						// while this ran, is simply skipped.
						// Never put back by another reader's single refused recipe.
						stopped ??= stopping(error);
					}
				}
				if (!stopped) this.done += 1;
			}
		};
		await Promise.all(Array.from({ length: AT_ONCE }, reader));

		if (stopped) {
			this.phase = was === 'kept' ? 'kept' : 'absent';
			return stopped;
		}
		this.filledAt = new Date();
		this.#remember();
		this.phase = 'kept';
		return 'done';
	}

	/**
	 * One recipe, read as the recipe screen reads it on opening — the recipe,
	 * its pictures at the two sizes the shelf and the page show, its Thread,
	 * and every other version of it laid over the reader's own, which is what
	 * the switch compares against (#131) — so that opening any of them with no
	 * network finds every answer that screen asks for.
	 *
	 * Answers the other versions of the recipe the Person may see, which the
	 * shelf's one-entry-per-Lineage never named. The Thread answers only what
	 * they may see, so every one it names is theirs to keep.
	 */
	async #read(entry: Entry): Promise<Entry[]> {
		const recipe = await this.#kamosu.getRecipe({ branch_id: entry.branch_id });
		// What it puts on a Shopping List, so the list's rows can be worked out
		// here with no network (#77, ADR 0024).
		// Refused, the list simply waits for the server to add this recipe up;
		// only a network gone stops the fill.
		await this.#kamosu.shoppingBasis({ branch_id: entry.branch_id }).catch((error: unknown) => {
			if (!(error instanceof OperationError) || unreachable(error)) throw error;
		});
		const page = recipe.versions.at(-1)?.content.main_photo;
		await Promise.all([
			entry.main_photo ? picture(`/api/photographs/${entry.main_photo}/card`) : undefined,
			page ? picture(`/api/photographs/${page}/page`) : undefined,
		]);
		const thread = await this.#kamosu.getThread({ branch_id: entry.branch_id });
		// The page's own rule for which versions go on the switch: those that
		// share a Version with this one, which no Translation does.
		const held = new Map<string, Set<string>>();
		for (const occurrence of thread.versions) {
			const seen = held.get(occurrence.branch_id) ?? new Set<string>();
			seen.add(occurrence.version_id);
			held.set(occurrence.branch_id, seen);
		}
		const own = held.get(entry.branch_id) ?? new Set<string>();
		const family = thread.branches.filter((each) =>
			[...(held.get(each.branch_id) ?? [])].some((id) => own.has(id)),
		);
		// The page's own rule for which is yours (#136).
		const yours = yoursAmong(family);
		// Every version is filled, Translations included: the Thread names only
		// what this Person may see, and the page's language switch opens those.
		const others = thread.branches.filter((each) => each.branch_id !== entry.branch_id);
		for (const other of family) {
			if (!yours || other.branch_id === yours.branch_id) continue;
			try {
				await this.#kamosu.divergence({
					branch_id: yours.branch_id,
					other_branch_id: other.branch_id,
				});
			} catch (error) {
				// Refused, the page will be refused the same, and nothing else
				// about this recipe depends on it. Only a network gone stops the fill.
				if (!(error instanceof OperationError) || unreachable(error)) throw error;
			}
		}
		// No card picture: the shelf shows one card per Lineage, and it is this one's.
		return others.map((each) => ({ branch_id: each.branch_id, main_photo: null }));
	}
}

/** The network is gone, or the Session is: no point asking for the next recipe. */
const unreachable = (error: OperationError) => !error.reached || error.sessionEnded;

/** Whether a service worker is answering this page's requests, so reading is keeping. */
async function controlled(): Promise<boolean> {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !isSecureContext) {
		return false;
	}
	const workers = navigator.serviceWorker;
	if (workers.controller) return true;
	// A first visit: the worker installs, then takes this page (`clients.claim`),
	// however long that takes on a slow phone (#820). Until then the library
	// stays `unknown`, which every screen draws as it draws `unavailable`.
	return new Promise((resolve) => {
		workers.addEventListener('controllerchange', () => resolve(true), { once: true });
	});
}

/** Whether the phone still owes this recipe. */
async function missing(entry: Entry): Promise<boolean> {
	if (!(await keptAt('get_recipe', { branch_id: entry.branch_id }))) return true;
	if (!(await keptAt('shopping_basis', { branch_id: entry.branch_id }))) return true;
	if (!entry.main_photo) return false;
	const cached = await caches.match(`/api/photographs/${entry.main_photo}/card`, {
		cacheName: PHOTOGRAPHS_CACHE,
	});
	return cached === undefined;
}

async function picture(url: string): Promise<void> {
	const response = await fetch(url);
	// Read to the end, so the worker has finished keeping it.
	await response.arrayBuffer();
}

/**
 * Ask the browser not to clear what is kept here when space runs short. It may
 * say no; the library is kept either way, just less firmly.
 */
async function persist(): Promise<void> {
	try {
		await navigator.storage?.persist?.();
	} catch {
		// Nothing to do: this is a request, not a requirement.
	}
}

/**
 * Bumped whenever a Session begins on this device. The service worker empties
 * what it kept for the last one; this forgets that the library was ever
 * filled, so the next person's first fill waits for wifi like anyone's, and
 * the library is looked at again for them.
 */
export const sessions = $state({ began: 0 });

/** Who last signed in on this device, so what they held offline stays theirs. */
const SIGNED_IN_AS = 'kamosu.signed-in-as';

/** Who this device last knew to be signed in, if it knows. */
function signedInAs(): string | null {
	try {
		return localStorage.getItem(SIGNED_IN_AS);
	} catch {
		return null;
	}
}

/** Note who is signed in on this device, learned from the server. */
function noteSignedInAs(personId: string): void {
	try {
		localStorage.setItem(SIGNED_IN_AS, personId);
	} catch {
		// Not kept: held changes are let go at the next sign-in, as before.
	}
}

/**
 * This device signed out. What it held is thrown away now, as the sign-out
 * sheet said it would be, so the same Person signing back in does not send
 * changes they chose to lose (#537).
 */
export function signedOutHere(): void {
	try {
		localStorage.removeItem(SIGNED_IN_AS);
	} catch {
		// Nothing kept, then nothing to forget.
	}
	void forgetEverythingHeld();
}

/**
 * A Session began on this device for `personId`, as the sign-in answered.
 * What a different Person wrote offline is never sent as this one (#77), so
 * it goes. The same Person signing back in, after their Session was ended on
 * another device, keeps what they held, and it is sent (#537). Where the
 * device never learned who held it, it goes, as it always did.
 */
export function sessionBegan(personId?: string): void {
	let before: string | null = null;
	try {
		localStorage.removeItem(KEY);
		before = localStorage.getItem(SIGNED_IN_AS);
		if (personId) localStorage.setItem(SIGNED_IN_AS, personId);
		else localStorage.removeItem(SIGNED_IN_AS);
	} catch {
		// Nothing kept, then nothing to forget.
	}
	if (!personId || before !== personId) void forgetEverythingHeld();
	sessions.began += 1;
}

const LIBRARY = Symbol('library');

export function provideLibrary(library: () => Library): void {
	setContext(LIBRARY, library);
}

export function useLibrary(): Library {
	const library = getContext<(() => Library) | undefined>(LIBRARY)?.();
	if (!library) throw new Error('no Library in context — render inside <Kamosu>');
	return library;
}

/** A size a person reads: "13 MB", never "13,107,200 bytes". */
export function readableSize(bytes: number): string {
	if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
	return `${Math.round(bytes / 1_000_000)} MB`;
}

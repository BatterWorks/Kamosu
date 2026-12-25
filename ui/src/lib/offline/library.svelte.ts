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
 * that, each start only fetches what the phone does not hold yet, and every
 * recipe saved or corrected since the phone kept it (#838, #869).
 *
 * Reading is keeping only while the phone has storage left (#986), so a fill
 * looks for each answer it read, and stops at the first the phone did not keep.
 */

import { getContext, setContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { KamosuClient, OperationName } from '#lib/api/catalogue.js';
import { OperationError } from '#lib/api/client.js';
import {
	MARKED,
	PHOTOGRAPHS_CACHE,
	keptAt,
	keptKeys,
	keptMark,
	markBehind,
	markReadBehind,
	readKey,
	readsEmptiedAt,
	stillBehind,
} from './reads';
import { forgetEverythingHeld } from './outbox';
import { recipeGone, recipeUnkept } from './device.svelte';
import { yoursAmong } from '#lib/cookbook.js';
import { shelfAsk } from '#lib/search.svelte.js';
import { forgetUnsaid } from '#lib/unsaid.svelte.js';
import { forgetPaste } from '#lib/pasted.svelte.js';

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
	/**
	 * An upgrade emptied what the library had kept (#838), and it has not
	 * all come back yet. It comes back by itself at the next start, wifi or
	 * not: the cook chose to keep it once, and only the reads went, the
	 * pictures staying.
	 */
	refill?: boolean;
	/**
	 * The last upgrade the library knows of, by when its worker noted it: it
	 * arrived after that one, or has let go of what that one emptied (#838). 0 is
	 * none. A note of any other is an upgrade since, whatever the clock says
	 * (#984). Absent where a device kept its library before it saved this, which
	 * was before any upgrade left a note.
	 */
	emptiedSeen?: number;
	/**
	 * Which of `held` were on the phone whole when the library last finished
	 * arriving (#986): one saved since may never have come, and one the phone let
	 * go of has. Absent where a device kept its library before it saved this.
	 */
	brought?: string[];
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
 * (`signed-out`), or because the phone had no storage left (`full`, #986).
 */
export type Checked = 'done' | 'unreached' | 'signed-out' | 'full';

/** Read from Kamosu, and not on the phone afterwards: it has no storage left (#986). */
class NoStorage extends Error {}

/** Reads something, and throws `NoStorage` where the phone did not keep it. */
type Keeps = <T>(read: () => Promise<T>, isKept: () => Promise<boolean>) => Promise<T>;

/**
 * One version of a recipe the library keeps, with the read mark the server
 * gives the recipe now (#869). Only the shelf's card carries a picture: the shelf shows one card
 * per Lineage, and it is that one's.
 */
type Entry = { branch_id: string; main_photo: string | null; read_mark: string };

/** A shelf card, as the survey reads it: every version of the recipe (#838). */
type Card = Entry & { branches: { branch_id: string }[] };

/** Every version of the recipe this card stands for, the card's own first. */
const versionsOf = (card: Card): Entry[] => [
	card,
	...card.branches
		.filter((each) => each.branch_id !== card.branch_id)
		.map(({ branch_id }) => ({ branch_id, main_photo: null, read_mark: card.read_mark })),
];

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
	#entries: Card[] = [];
	#running: Promise<Checked> | undefined;
	/** Counts starts, so one overtaken while it waited for the worker can tell. */
	#latestStart = 0;
	/** An upgrade emptied the library and it is owed back whole (#838). */
	#refill = false;
	/** See `Kept.emptiedSeen`. */
	#emptiedSeen: number | undefined;
	/** See `Kept.brought`. */
	#brought: string[] | undefined;
	/**
	 * Whether the last look at the library, or fill of it, stopped because the
	 * phone had no storage left (#986).
	 */
	full = $state(false);
	/** Whether `#entries` is what Kamosu last said the library is. */
	#surveyed = false;

	constructor(kamosu: KamosuClient) {
		this.#kamosu = kamosu;
		this.#recall();
		recipeGone.add((branchId) => this.#gone(branchId));
		recipeUnkept.add((branchId) => void this.#unkept(branchId));
	}

	/**
	 * The phone let go of a copy of this recipe that had changed, or of a list of
	 * recipes where none is named, with no storage left for the new one (#986).
	 * Unless it has been kept again since, the library is not all here.
	 */
	async #unkept(branchId?: string): Promise<void> {
		if (branchId !== undefined && !this.held.has(branchId)) return;
		// A fill under way ends first, and may bring it back.
		await this.#running?.catch(() => {});
		const here = branchId ? keptWhole(branchId) : isKept('search_recipes', shelfAsk());
		if (!this.filledAt || (await here)) return;
		this.#notAllHere();
		if (this.phase === 'kept') this.phase = 'absent';
	}

	/** Part of the library is not on the phone, which has no storage left for it (#986). */
	#notAllHere(): void {
		this.full = true;
		this.filledAt = undefined;
		this.#remember();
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
		this.#refill = kept?.refill ?? false;
		this.#emptiedSeen = kept?.emptiedSeen;
		this.#brought = kept?.brought;
		this.known = kept !== undefined;
		// A device that kept its library before it saved the count says how
		// many versions it holds until it next reaches the server.
		this.count = kept?.recipes ?? kept?.held.length ?? 0;
		this.held.clear();
		for (const id of kept?.held ?? []) this.held.add(id);
	}

	#remember(): void {
		save({
			filledAt: this.filledAt?.getTime(),
			held: [...this.held],
			recipes: this.count,
			...(this.#refill ? { refill: true } : {}),
			...(this.#emptiedSeen !== undefined ? { emptiedSeen: this.#emptiedSeen } : {}),
			...(this.#brought ? { brought: this.#brought } : {}),
		});
		this.known = true;
	}

	/**
	 * If an upgrade emptied what the phone kept since the library last
	 * arrived (#838), the library is not on the phone any more: forget that it
	 * was, so nothing says it is until it is back, and owe it back whole.
	 */
	async #forgetIfEmptied(): Promise<void> {
		const emptied = await readsEmptiedAt();
		if (emptied === undefined || emptied === this.#emptiedSeen || !this.filledAt) return;
		this.#emptiedSeen = emptied;
		this.filledAt = undefined;
		this.#refill = true;
		this.#remember();
	}

	/**
	 * Where Kamosu did not say what the library is, whether all that arrived of it
	 * is still on the phone. A copy let go of for want of storage while no page was
	 * open, or by an upgrade that had none to note it, was never heard of here
	 * (#986). It is owed back whole, the pictures still here not fetched again. A
	 * Session that ended took it all, and there signing in is what there is to say.
	 */
	async #forgetIfGone(surveyed: Checked): Promise<void> {
		if (surveyed === 'signed-out') return;
		const kept = this.filledAt && this.#brought && (await keptKeys());
		if (!kept) return;
		const stillHeld = this.#brought!.filter((id) => this.held.has(id));
		const shelf = kept.has(readKey(location.origin, 'search_recipes', shelfAsk()));
		if (shelf && stillHeld.every((id) => wholeAmong(kept, id))) return;
		this.filledAt = undefined;
		this.#refill = true;
		this.#remember();
		if (this.phase === 'kept') this.phase = 'absent';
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
		const surveyed = await this.#survey();
		// Looked at after the survey, so a start that waited on Kamosu sees a
		// note an upgrade wrote meanwhile (#838).
		await this.#forgetIfEmptied();
		if (surveyed !== 'done') {
			await this.#forgetIfGone(surveyed);
			// Signed out, or no server: nothing to fill, and nothing to offer. With
			// no storage left, that is what there is to say (#986).
			this.phase = this.filledAt ? 'kept' : surveyed === 'full' ? 'absent' : 'unavailable';
			return;
		}

		if (this.filledAt) {
			this.phase = 'kept';
			if (byItself) await this.fill({ owed: true });
		} else if ((wifi === true || this.#refill) && byItself) {
			// An upgrade emptied it (#838), or some of it went (#986): back at
			// once, as it was.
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
		// Exactly what the Recipes shelf asks on first open, written by the
		// shelf's own function, so surveying the library is also what puts
		// that shelf on the phone (#808).
		const asked = shelfAsk();
		// Asked of Kamosu, not answered from the shelf the phone kept, whose
		// marks are the old copies' own and would find nothing behind (#838).
		this.#surveyed = false;
		if (!(await markReadBehind('search_recipes', asked))) {
			this.full = true;
			return 'full';
		}
		try {
			const found = await this.#kamosu.searchRecipes(asked);
			this.#entries = found.recipes;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			return error.sessionEnded ? 'signed-out' : 'unreached';
		}
		// Answered from the kept shelf after all: Kamosu was not reached.
		if (await stillBehind('search_recipes', asked)) {
			if (await markReadBehind('search_recipes', asked, { on: false })) return 'unreached';
			// Or it was, and the phone had no storage left for the same answer
			// again, as it has none to take the mark off (#986).
			this.full = true;
			return 'full';
		}
		this.#surveyed = true;
		this.full = false;
		this.count = this.#entries.length;
		const photographs = new Set(this.#entries.flatMap((e) => (e.main_photo ? [e.main_photo] : [])));
		this.bytes = photographs.size * BYTES_PER_PHOTOGRAPH + this.count * BYTES_PER_RECIPE;
		// The shelf shows one entry per Lineage, and names every version of it
		// the Person may see, which are what the library holds (#838).
		this.held.clear();
		for (const card of this.#entries) {
			for (const each of card.branches) this.held.add(each.branch_id);
			this.held.add(card.branch_id);
		}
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
		if (surveyed === 'done') return this.fill();
		await this.#forgetIfGone(surveyed);
		return surveyed;
	}

	/**
	 * Bring the whole library onto the phone now. `owed` fetches only what is
	 * missing. Answers how it ended: `done` once the whole library is on the
	 * phone, otherwise whether the network, the Session or the phone's storage
	 * went first.
	 */
	fill(options: { owed?: boolean } = {}): Promise<Checked> {
		this.#running ??= this.#fill(options.owed ?? false).finally(() => (this.#running = undefined));
		return this.#running;
	}

	/** `again`: this is the one fill again after an upgrade emptied the last (#838). */
	async #fill(owed: boolean, again = false): Promise<Checked> {
		const was = this.phase;
		if (!owed) this.phase = 'filling';
		if (!this.#surveyed) {
			// Never filled from a list that is not the library's (#986): with none,
			// it would end at once and call the library kept.
			this.done = 0;
			this.total = this.count;
			const surveyed = await this.#survey();
			if (surveyed !== 'done') {
				this.phase = was;
				return surveyed;
			}
		}
		this.full = false;
		const queue = [...this.#entries];
		// Counted as Recipes counts: one per shelf card, each done once every
		// version of it is in, so the total never moves under the cook (#809).
		this.total = queue.length;
		this.done = 0;
		void persist();
		const emptiedBefore = await readsEmptiedAt();
		/**
		 * Whether an upgrade has emptied the reads since. Only a note this fill did
		 * not begin with says so, whatever the clock says (#984): a sign-out takes
		 * the note away.
		 */
		const upgradedSince = async () => {
			const emptied = await readsEmptiedAt();
			return emptied !== undefined && emptied !== emptiedBefore;
		};

		/**
		 * Read something and see that the phone kept it. Not there, it is read once
		 * more: a sign-out may have emptied the phone meanwhile, and Kamosu then
		 * says so. One an upgrade emptied is no want of storage either: this fill
		 * runs again, below (#838).
		 */
		const kept: Keeps = async (read, isKept) => {
			const answer = await read();
			const lost = async () => !(await isKept()) && !(await upgradedSince());
			if (await lost()) {
				await read();
				if (await lost()) throw new NoStorage();
			}
			return answer;
		};

		/** What stopped the fill, if anything has: the network, the Session or the storage. */
		let stopped: Checked | undefined;
		const stopping = (error: OperationError | TypeError | NoStorage): Checked | undefined =>
			error instanceof NoStorage
				? 'full'
				: error instanceof TypeError || !error.reached
					? 'unreached'
					: error.sessionEnded
						? 'signed-out'
						: undefined;
		// Reads kept for screens that read no recipe, each asked on its own, so
		// one refused leaves the other asked. Only a network gone stops the fill.
		const keep = async (
			operation: OperationName,
			read: () => Promise<unknown>,
			input: unknown = {},
		) => {
			if (stopped) return;
			try {
				await kept(read, () => isKept(operation, input));
			} catch (error) {
				if (!(error instanceof OperationError) && !(error instanceof NoStorage)) throw error;
				stopped ??= stopping(error);
			}
		};
		// How this Person reads, which the phone adds its Shopping List up in
		// with no network (#746). Read at every fill, top-ups included, so a
		// change made online is what the next offline list follows; a screen
		// that never opened Settings would otherwise leave nothing kept, and
		// the list would fall back to American measures in English.
		await keep('get_reading_preferences', () => this.#kamosu.getReadingPreferences());
		// The Shopping List itself (#834). With none kept, the phone offline had
		// no list to show or to change but an empty one, and an empty sent from
		// it wiped what other devices had added. Read at every fill, like the
		// preferences, so the copy is the one last seen online.
		await keep('get_shopping_list', () => this.#kamosu.getShoppingList({}));
		// Home's shelves, asked as Home asks them (#812). Home's own first read
		// on a first visit goes out before the service worker takes the page,
		// so it is never kept, and offline Home would have nothing to show.
		// Only when the phone holds none: Home keeps its own copy fresh each
		// time it opens online, and asking again would refresh it behind and
		// reshuffle *never cooked* under a cook looking at Home.
		if (!(await keptAt('home_shelves', {})))
			await keep('home_shelves', () => this.#kamosu.homeShelves({}));
		// The Recipes shelf, which the survey read. The worker lets go of a copy
		// that changed where the phone has no storage left for the new one.
		const shelf = shelfAsk();
		if (!(await isKept('search_recipes', shelf)))
			await keep('search_recipes', () => this.#kamosu.searchRecipes(shelf), shelf);
		/** A recipe read and not kept whole, so the library is not all here. */
		let cutShort = false;
		const reader = async () => {
			for (let card = queue.shift(); card && !stopped; card = queue.shift()) {
				// The shelf's card, then every other version of it the shelf
				// names, which its one-entry-per-Lineage never shows.
				const versions = versionsOf(card);
				const owes: Awaited<ReturnType<typeof owing>>[] = [];
				for (const entry of versions) owes.push(await owing(entry));
				// The recipe changed since the phone kept it, and the copies of
				// every version are behind: each one's Thread names the others,
				// and each comparison two of them. The worker answers a read from
				// the copy it holds, so they are marked behind first, and the
				// worker asks Kamosu (#838).
				const behind = owes.includes('behind');
				if (behind) {
					for (const entry of versions) {
						// Unmarked, the old copy would answer in Kamosu's place (#986).
						if (!(await markBehind(entry.branch_id))) stopped ??= 'full';
					}
				}
				// Kamosu not reached: the marks come off, so each copy answers at
				// once as it did, and the next start finds them behind again.
				const unmark = async () => {
					if (!behind) return;
					for (const entry of versions) {
						// Kamosu may have answered the same, with no storage left to keep
						// it unmarked, as there is none to take the mark off (#986).
						if (!(await markBehind(entry.branch_id, { on: false }))) stopped = 'full';
					}
				};
				for (const [at, entry] of versions.entries()) {
					if (stopped) break;
					if (owed && !behind && owes[at] === 'nothing') continue;
					try {
						await this.#read(entry, kept);
						// Kamosu did not answer, and the old copy did.
						if (behind && (await answeredFromTheCopy(entry.branch_id))) stopped ??= 'unreached';
					} catch (error) {
						if (
							!(error instanceof OperationError) &&
							!(error instanceof TypeError) &&
							!(error instanceof NoStorage)
						)
							throw error;
						// The network went, or the Session did: stop, and let the next
						// start pick up the rest. A single recipe refused, deleted
						// while this ran, is simply skipped.
						// Never put back by another reader's single refused recipe.
						stopped ??= stopping(error);
						cutShort ||= error instanceof NoStorage;
					}
				}
				if (stopped) await unmark();
				if (!stopped) this.done += 1;
			}
		};
		await Promise.all(Array.from({ length: AT_ONCE }, reader));

		if (stopped === 'full') this.full = true;
		if (cutShort || (stopped === 'full' && (await this.#anyMissing()))) this.#notAllHere();
		if (stopped) {
			// Kept only where it still is: an upgrade's refill stopped part
			// way leaves nothing to call kept, and offers it again (#838).
			this.phase = was === 'kept' && this.filledAt ? 'kept' : 'absent';
			return stopped;
		}
		// An upgrade emptied the reads while this ran (#838): what it read
		// before that went with them, so it is not all here. Read it again.
		// Whether or not a start has seen the note since: a start meanwhile
		// is handed this fill, not a new one. Once only.
		if (!again && (await upgradedSince())) return this.#fill(false, true);
		this.#refill = false;
		this.#emptiedSeen = emptiedBefore ?? 0;
		this.filledAt = new Date();
		const keys = await keptKeys();
		this.#brought = keys && [...this.held].filter((id) => wholeAmong(keys, id));
		this.#remember();
		this.phase = 'kept';
		return 'done';
	}

	/** Whether any recipe of the library, or the shelf listing them, is not on the phone. */
	async #anyMissing(): Promise<boolean> {
		if (!(await isKept('search_recipes', shelfAsk()))) return true;
		for (const card of this.#entries) {
			for (const entry of versionsOf(card)) {
				if ((await owing(entry)) === 'missing') return true;
			}
		}
		return false;
	}

	/**
	 * One recipe, read as the recipe screen reads it on opening — the recipe,
	 * its pictures at the two sizes the shelf and the page show, its Thread,
	 * and every other version of it laid over the reader's own, which is what
	 * the switch compares against (#131) — so that opening any of them with no
	 * network finds every answer that screen asks for. Throws `NoStorage` at the
	 * first of them the phone did not keep.
	 */
	async #read(entry: Entry, kept: Keeps): Promise<void> {
		const about = { branch_id: entry.branch_id };
		const picture = async (path: string) => {
			let answered = false;
			const read = async () => {
				const response = await fetch(path);
				// Read to the end, so the worker has finished keeping it.
				await response.arrayBuffer();
				answered = response.status === 200;
			};
			await kept(read, async () => !answered || (await isPictureKept(path)));
		};
		const recipe = await kept(
			() => this.#kamosu.getRecipe(about),
			() => isKept('get_recipe', about),
		);
		// What it puts on a Shopping List, so the list's rows can be worked out
		// here with no network (#77, ADR 0024).
		// Refused, the list simply waits for the server to add this recipe up;
		// only a network gone stops the fill.
		try {
			await kept(
				() => this.#kamosu.shoppingBasis(about),
				() => isKept('shopping_basis', about),
			);
		} catch (error) {
			if (!(error instanceof OperationError) || unreachable(error)) throw error;
		}
		const page = recipe.versions.at(-1)?.content.main_photo;
		await Promise.all([
			entry.main_photo ? picture(`/api/photographs/${entry.main_photo}/card`) : undefined,
			page ? picture(`/api/photographs/${page}/page`) : undefined,
		]);
		const thread = await kept(
			() => this.#kamosu.getThread(about),
			() => isKept('get_thread', about),
		);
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
		for (const other of family) {
			if (!yours || other.branch_id === yours.branch_id) continue;
			try {
				const compared = { branch_id: yours.branch_id, other_branch_id: other.branch_id };
				await kept(
					() => this.#kamosu.divergence(compared),
					() => isKept('divergence', compared),
				);
			} catch (error) {
				// Refused, the page will be refused the same, and nothing else
				// about this recipe depends on it. Only a network gone stops the fill.
				if (!(error instanceof OperationError) || unreachable(error)) throw error;
			}
		}
	}
}

/** The network is gone, or the Session is: no point asking for the next recipe. */
const unreachable = (error: OperationError) => !error.reached || error.sessionEnded;

/** The page's service workers, where it can have any: a secure page in a browser with them. */
function serviceWorkers(): ServiceWorkerContainer | undefined {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !isSecureContext) {
		return undefined;
	}
	return navigator.serviceWorker;
}

/**
 * Call `then` each time an upgrade's service worker has taken this page and
 * emptied what the phone kept (#838). A first visit's worker taking the page
 * is no upgrade: `controlled()` already waits for that. Answers how to stop.
 *
 * The new worker takes the page as it starts, before it has emptied the
 * reads, and the page's reads are answered meanwhile: a library looked at
 * then finds every recipe still there, and the reads go a moment later. Seen
 * in live acceptance. So `then` waits for the worker to have finished
 * starting, `activated`, by when the reads are gone and the note says so.
 */
export function whenAnUpgradeTakesThePage(then: () => void): () => void {
	const workers = serviceWorkers();
	if (!workers) return () => {};
	let nextChangeIsAnUpgrade = Boolean(workers.controller);
	const changed = () => {
		const upgrade = nextChangeIsAnUpgrade;
		nextChangeIsAnUpgrade = true;
		if (!upgrade) return;
		const worker = workers.controller;
		if (!worker || worker.state === 'activated') {
			then();
			return;
		}
		const settled = () => {
			if (worker.state !== 'activated' && worker.state !== 'redundant') return;
			stopWaiting();
			if (worker.state === 'activated') then();
		};
		stopWaiting();
		worker.addEventListener('statechange', settled);
		stopWaiting = () => worker.removeEventListener('statechange', settled);
	};
	/** Stops waiting on a worker still starting, if one is. */
	let stopWaiting = () => {};
	workers.addEventListener('controllerchange', changed);
	return () => {
		workers.removeEventListener('controllerchange', changed);
		stopWaiting();
	};
}

/** Whether a service worker is answering this page's requests, so reading is keeping. */
async function controlled(): Promise<boolean> {
	const workers = serviceWorkers();
	if (!workers) return false;
	if (workers.controller) return true;
	// A first visit: the worker installs, then takes this page (`clients.claim`),
	// however long that takes on a slow phone (#820). Until then the library
	// stays `unknown`, which every screen draws as it draws `unavailable`.
	return new Promise((resolve) => {
		workers.addEventListener('controllerchange', () => resolve(true), { once: true });
	});
}

/**
 * Whether a read of this version marked behind was answered by the old copy
 * after all, its own or its Thread or what it puts on a Shopping List: the
 * worker answers with the copy when Kamosu is not reached (#838).
 */
async function answeredFromTheCopy(branchId: string): Promise<boolean> {
	for (const operation of MARKED) {
		if (await stillBehind(operation, { branch_id: branchId })) return true;
	}
	return false;
}

/**
 * What the phone still owes of this recipe: `nothing`; some of it,
 * `missing`; or all of it again, `behind`, because the recipe was saved since
 * the phone kept it (#838), or changed with no new Version, as a corrected
 * Reading does (#869). Each kept answer is asked, since opening the recipe
 * refreshes some of them and never what it puts on a Shopping List.
 */
async function owing(entry: Entry): Promise<'nothing' | 'missing' | 'behind'> {
	if (!(await keptAt('get_recipe', { branch_id: entry.branch_id }))) return 'missing';
	for (const operation of MARKED) {
		const mark = await keptMark(operation, entry.branch_id);
		if (mark !== undefined && mark !== entry.read_mark) return 'behind';
	}
	if (!(await keptWhole(entry.branch_id))) return 'missing';
	if (!entry.main_photo) return 'nothing';
	const card = await isPictureKept(`/api/photographs/${entry.main_photo}/card`);
	return card ? 'nothing' : 'missing';
}

/**
 * Whether an answer is on the phone. Outside a secure page there is no cache to
 * look in, and no worker either, so nothing is claimed to be missing.
 */
async function isKept(operation: OperationName, input: unknown): Promise<boolean> {
	return typeof caches === 'undefined' || (await keptAt(operation, input)) !== undefined;
}

/** The same of a picture. */
async function isPictureKept(path: string): Promise<boolean> {
	if (typeof caches === 'undefined') return true;
	try {
		return (await caches.match(path, { cacheName: PHOTOGRAPHS_CACHE })) !== undefined;
	} catch {
		return false;
	}
}

/** The same as `keptWhole`, of many recipes at once: among the keys of all the phone keeps. */
const wholeAmong = (keys: Set<string>, branchId: string): boolean =>
	MARKED.every((each) => keys.has(readKey(location.origin, each, { branch_id: branchId })));

/** Whether every answer the library counts on for this recipe is on the phone. */
async function keptWhole(branchId: string): Promise<boolean> {
	const kept = await Promise.all(MARKED.map((each) => isKept(each, { branch_id: branchId })));
	return kept.every(Boolean);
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
	forgetUnsaid();
	forgetPaste();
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
	if (!personId || before !== personId) {
		void forgetEverythingHeld();
		// Nor are the words they wrote given to anybody else (#945).
		forgetUnsaid();
		forgetPaste();
	}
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

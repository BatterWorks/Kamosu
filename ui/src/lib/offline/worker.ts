/**
 * What the service worker does with each request (#76, ADR 0013).
 *
 * Kept apart from `src/service-worker/index.ts` so it can be exercised in a test
 * with a cache and a network of the test's own: the worker file only hands
 * browser events to this.
 *
 * The rules, in one place:
 *
 * - **A read is answered from the phone first and refreshed behind**, so
 *   opening Kamosu never waits on the network for something it already holds.
 * - **A write goes to the server and nowhere else.** It is never kept, never
 *   queued and never replayed: an offline edit queue is a merge, and Kamosu
 *   never merges.
 * - **After this phone writes, the next read of anything asks the server
 *   first**, so a change you just made is never shown undone by an older copy.
 *   An answer asked for before the write is such a copy too, though it was kept
 *   after it (#962).
 *   A write that changes no recipe, such as opening one, does not do this.
 * - **What came first is counted, never timed** (#984): a phone's clock can be
 *   put back. The clock says only how young a copy is.
 * - **When the server does not answer, the kept copy does**, whether the
 *   network failed, something in front of Kamosu answered for it, or Kamosu
 *   could not answer just then.
 * - **What the phone keeps belongs to the Session that filled it.** Logging in,
 *   logging out, a Session that names nobody any more and ending this phone's
 *   own Session all empty it, so a second person on the same phone never reads
 *   the first one's recipes. Ending another device's Session leaves it, and so
 *   does a refusal about what the Person may do, such as an Operator's
 *   Operation asked by a cook (#537).
 * - **A recipe the server says is not there is not kept either** (#537):
 *   deleted, or out of the reader's sight. Its kept reads go, with the
 *   pictures nothing else kept names, and every page is told.
 */

import { SHARED_PATH, receiveShare } from './shared';
import {
	ASKED_HEADER,
	ASSETS_CACHE,
	BEHIND_HEADER,
	COUNT_CACHE,
	EMPTIED_NOTE,
	KEPT_HEADER,
	NOTES_CACHE,
	PHOTOGRAPHS_CACHE,
	READS_CACHE,
	SAVED_HEADER,
	WRITTEN_HEADER,
	listAnsweredBy,
	markKept,
	namesBranch,
	readsChangedBy,
	policyFor,
	readKey,
	serverAnswered,
} from './reads';

export interface WorkerWorld {
	caches: CacheStorage;
	fetch: typeof fetch;
	now: () => number;
	/** The origin the app is served from. */
	origin: string;
	/** The cache holding this build's app files. */
	shell: string;
	/**
	 * Paths of what SvelteKit compiled. **Empty in development and only in
	 * development**, which is the one thing here that can tell the two apart.
	 */
	built: readonly string[];
	/**
	 * Every path put in the shell cache on install: what was compiled, and the
	 * files served as they are out of `ui/static/`. The second half is there in
	 * development too, so this says nothing about which build it is.
	 */
	precached: readonly string[];
	/** Tell every open page something: a read came back changed, or the server's reach. */
	tell: (message: WorkerMessage) => void;
}

/** Keeps the worker alive until background work finishes: the fetch event's own. */
type WaitUntil = (work: Promise<unknown>) => void;

/**
 * What a page is told: that a read it was shown has since changed, or whether
 * the server was reached — which `navigator.onLine` cannot say.
 */
export type WorkerMessage =
	| { type: 'kamosu:refreshed'; operation: string }
	| { type: 'kamosu:reach'; reached: boolean }
	| { type: 'kamosu:gone'; branch_id: string };

interface Envelope {
	ok?: boolean;
	result?: { current?: boolean };
	error?: { kind?: string; reason?: string };
}

/**
 * Whether a refusal says the Secret names nobody: the Session has ended. Every
 * other refusal of kind `unauthorized` is about what a Person Kamosu did
 * recognise may do, and empties nothing (#537).
 */
const namesNobody = (envelope: Envelope | undefined) =>
	envelope?.error?.kind === 'unauthorized' && envelope.error.reason === 'credential_names_nobody';

const parse = (text: string): Envelope | undefined => {
	try {
		return JSON.parse(text) as Envelope;
	} catch {
		return undefined;
	}
};

/**
 * Where the place of the last write is noted, so it outlives the worker. Not
 * `last-write`, where a build before #984 noted a time: read as a place, that
 * would overtake every answer for good.
 */
const LAST_WRITE = '/__kamosu/last-write-place';

/** Where the number of workers there have been on this phone is noted. */
const WORKERS = '/__kamosu/workers';
/** The places one worker has to give out before the next one's begin. */
const PLACES_EACH = 1e9;

/**
 * How young a kept answer is when it is not refreshed behind: the server gave
 * it a moment ago, so it is as current as asking again.
 *
 * This is what stops a page chasing its own tail. Told that a read changed,
 * the page asks again — and if that ask refreshed behind too, a read whose
 * answer differs every time would be told of a change forever. Home's shuffled
 * *never cooked* (#151) is one, and it asked sixty times a second on every
 * phone that had kept it. The page's ask again arrives within milliseconds;
 * the margin is for a slow phone.
 */
const JUST_KEPT_MS = 10_000;

/** A kept answer a write changed, refreshed behind on its next ask however young. */
const OWED_HEADER = 'x-kamosu-owed';

/**
 * **An upgrade throws the kept reads away**, and notes when (#838).
 *
 * A kept read is a copy of an answer the Catalogue of *that* build described,
 * and an upgrade is free to change an Operation's shape: #86 moved a Shopping
 * List's lines from an index to a path. Code written for the new shape
 * reading a copy in the old one is the crash that cannot be caught, because
 * nothing about the copy says which build wrote it. Discarding them costs
 * almost nothing, and the alternative is a shim per changed field, carried
 * for ever. The database is the truth and this was only ever a copy (ADR
 * 0003). Photographs are a separate cache and are untouched.
 *
 * The note is what tells the library its recipes went, so it stops saying
 * they are on the phone and fetches them again at once (#838). Nothing else
 * would: the library looks at the phone once a visit, and on the visit that
 * brought the upgrade it has usually looked already.
 */
export async function emptyKeptReads(storage: CacheStorage, now: number): Promise<void> {
	// Noted before the reads go, so a fill that ends while they go finds the
	// note, and fills again.
	await (await storage.open(NOTES_CACHE)).put(EMPTIED_NOTE, new Response(String(now)));
	await storage.delete(READS_CACHE);
}

export function createWorker(world: WorkerWorld) {
	const announce = (operation: string) => world.tell({ type: 'kamosu:refreshed', operation });

	/**
	 * Every request to the server goes through here, and every page is told
	 * each time whether it got there — every time, not only on a change, so a
	 * page opened while the server was already gone learns it from its first
	 * read rather than from its first failed button.
	 */
	async function toServer(request: Request): Promise<Response> {
		// Only an Operation's answer is judged: a picture or a stylesheet is
		// not the envelope, and says nothing about whether Kamosu is there.
		const operation = new URL(request.url).pathname.startsWith('/api/op/');
		const judge = (outcome: unknown) => {
			if (!operation) return;
			const answered = serverAnswered(outcome);
			if (answered !== undefined) world.tell({ type: 'kamosu:reach', reached: answered });
		};
		try {
			const response = await world.fetch(request);
			judge(response);
			return response;
		} catch (error) {
			judge(error);
			throw error;
		}
	}

	/** How many workers came before this one, noted for the next. */
	let earlier: Promise<number> | undefined;
	/** The last place given out. */
	let last = 0;

	async function countEarlier(): Promise<number> {
		let before = 0;
		try {
			const store = await world.caches.open(COUNT_CACHE);
			before = Number((await (await store.match(WORKERS))?.text()) ?? 0) || 0;
			await store.put(WORKERS, new Response(String(before + 1)));
		} catch {
			// Storage refused it. What is asked or saved still reaches the server,
			// and the next place tries again.
			earlier = undefined;
		}
		return before;
	}

	/**
	 * The next place in the order of what this phone asked and saved (#984). It
	 * only ever goes up, whatever the clock does, and a worker started after this
	 * one goes on above it, so only the start of a worker is written down.
	 */
	async function nextPlace(): Promise<number> {
		earlier ??= countEarlier();
		const start = ((await earlier) + 1) * PLACES_EACH;
		last = Math.max(last, start) + 1;
		return last;
	}

	/**
	 * The place at which this phone last changed something on the server.
	 * Written to the notes cache as well as held here, because the browser stops
	 * an idle worker and a fresh one would otherwise start at zero — and show an
	 * older copy over a change made a minute before.
	 */
	let lastWrite: number | undefined;

	async function lastWritten(): Promise<number> {
		if (lastWrite === undefined) {
			const noted = await (await world.caches.open(NOTES_CACHE)).match(LAST_WRITE);
			const before = Number((await noted?.text()) ?? 0) || 0;
			// A write may have landed while the note was read, and is the later.
			lastWrite ??= before;
		}
		return lastWrite;
	}

	async function wrote(saved: number): Promise<void> {
		lastWrite = Math.max(lastWrite ?? 0, saved);
		await (await world.caches.open(NOTES_CACHE)).put(LAST_WRITE, new Response(String(lastWrite)));
	}

	/**
	 * The place at which a write last aged each read. One asked for before then
	 * and still on its way owes a refresh too, once it is kept (#962). An answer
	 * awaited keeps the worker running, so this needs no note.
	 */
	const agedAt = new Map<string, number>();

	/**
	 * Mark what was kept for these reads as owing a refresh, so the next ask is
	 * still answered from the phone and refreshed behind it, however recently
	 * it was kept. Never removed: offline, the old copy is the only one. The
	 * refresh keeps a new copy, which carries no mark.
	 */
	async function aged(operations: readonly string[], saved: number): Promise<void> {
		for (const operation of operations) agedAt.set(operation, saved);
		const store = await world.caches.open(READS_CACHE);
		const paths = new Set(operations.map((operation) => `/__kamosu/read/${operation}`));
		await markKept(store, (keyUrl) => paths.has(new URL(keyUrl).pathname), OWED_HEADER);
	}

	/** Everything this Session's reads put on the phone, its pictures included. */
	async function forget(): Promise<void> {
		lastWrite = 0;
		await Promise.all([
			world.caches.delete(READS_CACHE),
			world.caches.delete(PHOTOGRAPHS_CACHE),
			world.caches.delete(NOTES_CACHE),
		]);
	}

	/**
	 * Every kept read about one recipe, and each picture they named that no
	 * read still kept names, and every page told so the library stops counting
	 * it (#537). A picture another recipe or the diary shows stays.
	 */
	async function forgetRecipe(branchId: string): Promise<void> {
		const reads = await world.caches.open(READS_CACHE);
		const left: string[] = [];
		const dropped: string[] = [];
		for (const request of await reads.keys()) {
			const body = (await (await reads.match(request))?.text()) ?? '';
			if (namesBranch(request.url, branchId)) {
				dropped.push(body);
				await reads.delete(request);
			} else {
				left.push(body);
			}
		}
		const pictures = await world.caches.open(PHOTOGRAPHS_CACHE);
		for (const request of await pictures.keys()) {
			const id = new URL(request.url).pathname.split('/')[3];
			if (!id) continue;
			if (dropped.some((body) => body.includes(id)) && !left.some((body) => body.includes(id))) {
				await pictures.delete(request);
			}
		}
		world.tell({ type: 'kamosu:gone', branch_id: branchId });
	}

	/**
	 * The place at which a write's list was last kept. A read asked before then
	 * may be looking up the copy that stood as it was put there, so it looks here
	 * as it keeps its own.
	 */
	let listKeptAt = 0;

	/**
	 * Keep the Shopping List a write answered in place of the copy a read left
	 * (#987). Asked, as far as a read is concerned, as the write was saved: a read
	 * asked before then may not hold it, and does not take its place. Where
	 * storage refuses it, the older copy goes, rather than answer without it.
	 */
	async function keepTheList(store: Cache, list: unknown, saved: number): Promise<void> {
		listKeptAt = Math.max(listKeptAt, saved);
		const key = readKey(world.origin, 'get_shopping_list', {});
		try {
			await store.put(
				key,
				new Response(JSON.stringify({ ok: true, result: list }), {
					headers: {
						'content-type': 'application/json',
						[KEPT_HEADER]: String(world.now()),
						[ASKED_HEADER]: String(saved),
						[WRITTEN_HEADER]: '1',
					},
				}),
			);
		} catch {
			await store.delete(key).catch(() => false);
		}
	}

	/** A write, or anything else not kept: straight to the server. */
	async function passThrough(
		request: Request,
		operation: string,
		write: boolean,
	): Promise<Response> {
		const listIn = listAnsweredBy(operation);
		// Opened before the write leaves: should the Session end meanwhile, this
		// store goes with it, and so does what is put in it.
		const store = listIn && (await world.caches.open(READS_CACHE).catch(() => undefined));
		const asked = write ? await nextPlace() : 0;
		const response = await toServer(request);
		const body = await response.clone().text();
		const envelope = parse(body);
		if (envelope?.ok && write) {
			const saved = await nextPlace();
			const changed = readsChangedBy(operation);
			await (changed ? aged(changed, saved) : wrote(saved));
			if (store) await keepTheList(store, listIn!(envelope.result), saved);
			// Ending the Session in this phone's hand is signing out, and the
			// server says whether it was (#291). Another device's leaves this
			// phone signed in and its library where it is.
			if (operation === 'revoke_session' && envelope.result?.current !== false) await forget();
			// The page is told both places, so it knows which copies hold this (#984).
			const headers = new Headers(response.headers);
			headers.set(ASKED_HEADER, String(asked));
			headers.set(SAVED_HEADER, String(saved));
			return new Response(body, { status: response.status, headers });
		} else if (namesNobody(envelope)) {
			await forget();
		}
		return response;
	}

	async function answer(
		request: Request,
		operation: string,
		waitUntil: WaitUntil,
	): Promise<Response> {
		const policy = policyFor(operation);
		if (policy === undefined) return passThrough(request, operation, true);
		if (policy === 'never') return passThrough(request, operation, false);

		const input: unknown = await request
			.clone()
			.json()
			.catch(() => ({}));
		const key = readKey(world.origin, operation, input);
		const store = await world.caches.open(READS_CACHE);
		const kept = await store.match(key);
		// Read now: once `kept` is handed to the page its body is spent, and the
		// refresh behind needs it to tell whether anything changed.
		const before = kept ? await kept.clone().text() : undefined;

		/**
		 * The server's answer, kept when it is one. An answer that is not one —
		 * the proxy's 502 while Kamosu restarts, a hotel wifi's page, Kamosu
		 * saying it is busy or went wrong — throws as the network failing does,
		 * so the kept copy answers in its place (#291). Kamosu refusing the read,
		 * a recipe not found or a Session ended, is its answer, and is not.
		 */
		const refresh = async () => {
			const asked = await nextPlace();
			const response = await toServer(request);
			if (serverAnswered(response) === false || response.status >= 500) {
				if (kept) throw new Error(`not Kamosu's answer: ${response.status}`);
				return response;
			}
			if (response.status !== 200) {
				const refusal = parse(await response.clone().text());
				if (namesNobody(refusal)) await refused();
				else if (refusal?.error?.kind === 'not_found') await gone();
				return response;
			}
			const body = await response.clone().text();
			const envelope = parse(body);
			if (envelope?.ok) {
				const since = (place = 0) => place > asked;
				const standing = Number((await store.match(key))?.headers.get(ASKED_HEADER) ?? 0);
				// Two asks may land out of order, and the later one's answer stays.
				const overtaken = operation === 'get_shopping_list' && since(listKeptAt);
				if (!since(standing) && !overtaken) {
					await store.put(
						key,
						new Response(body, {
							headers: {
								'content-type': 'application/json',
								[KEPT_HEADER]: String(world.now()),
								[ASKED_HEADER]: String(asked),
								...(since(agedAt.get(operation)) ? { [OWED_HEADER]: '1' } : {}),
							},
						}),
					);
				}
				if (before !== undefined && (before !== body || kept?.headers.has(WRITTEN_HEADER)))
					announce(operation);
			} else if (namesNobody(envelope)) {
				await refused();
			}
			return response;
		};

		/**
		 * The server says what was asked for is not there: deleted, or out of
		 * this reader's sight. The kept answer goes, and a recipe takes every
		 * kept read about it with it, so it is not read from the phone again,
		 * online or off (#537). A page shown the kept answer is told to ask
		 * again, and now hears what the server said.
		 */
		async function gone() {
			const branchId = (input as { branch_id?: unknown } | null)?.branch_id;
			// The recipe's own answer goes with the rest of its reads, and is
			// read first for the pictures it named.
			if (operation === 'get_recipe' && typeof branchId === 'string') {
				await forgetRecipe(branchId);
			} else if (kept) {
				await store.delete(key);
			}
			if (kept) announce(operation);
		}

		/**
		 * The Session is gone. If the page was already shown a kept answer, it
		 * is told to ask again — which now reaches the server and is refused,
		 * so a signed-out phone lands on the sign-in form rather than a library.
		 */
		async function refused() {
			await forget();
			if (kept) announce(operation);
		}

		const keptAt = Number(kept?.headers.get(KEPT_HEADER) ?? 0);
		// A copy the library marked behind is the server's to answer first
		// (#838), as one asked for before this phone's last write landed is (#962).
		const place = Number(kept?.headers.get(ASKED_HEADER) ?? 0);
		const current =
			kept !== undefined && !kept.headers.has(BEHIND_HEADER) && place > (await lastWritten());
		if (policy === 'phone-first' && current) {
			// Kept ahead of the clock, it was kept before that was put back, and
			// nothing says how long ago (#984).
			const age = world.now() - keptAt;
			if (age < 0 || age >= JUST_KEPT_MS || kept.headers.has(OWED_HEADER)) {
				waitUntil(refresh().catch(() => undefined));
			}
			return kept;
		}

		try {
			return await refresh();
		} catch (error) {
			// What stands now, where a write has kept a newer list meanwhile (#987).
			if (kept) return (await store.match(key).catch(() => undefined)) ?? kept;
			throw error;
		}
	}

	/**
	 * Cache first, and kept for good: the same URL is always the same bytes. A
	 * Display Copy only — `card` or `page` — since the phone keeps what it
	 * shows, and an original is for Export, PDF and Backup (ADR 0013).
	 */
	async function photograph(request: Request): Promise<Response> {
		const store = await world.caches.open(PHOTOGRAPHS_CACHE);
		const kept = await store.match(request);
		if (kept) return kept;
		const response = await toServer(request);
		if (response.status === 200) await store.put(request, response.clone());
		return response;
	}

	/** From the phone, refreshed behind: these are replaced in place on an upgrade. */
	async function asset(request: Request, waitUntil: WaitUntil): Promise<Response> {
		const store = await world.caches.open(ASSETS_CACHE);
		const kept = await store.match(request);
		const refresh = toServer(request).then(async (response) => {
			if (response.status === 200) await store.put(request, response.clone());
			return response;
		});
		if (kept) {
			waitUntil(refresh.catch(() => undefined));
			return kept;
		}
		return refresh;
	}

	/** The server first, and the last copy when there is none. */
	async function serverFirst(request: Request, cache: string): Promise<Response> {
		const store = await world.caches.open(cache);
		try {
			const response = await toServer(request);
			if (response.status === 200) await store.put(request, response.clone());
			return response;
		} catch (error) {
			const kept = await store.match(request);
			if (kept) return kept;
			throw error;
		}
	}

	/**
	 * Every screen is the same shell (ADR 0028), so any navigation inside the
	 * app is answered with it.
	 *
	 * In development SvelteKit compiles nothing, so `built` is empty and the
	 * server answers instead. Vite's shell works its base path out of the
	 * address it was opened at, so handing the copy cached at `/` to a browser
	 * asking for `/recipes/<id>` draws "404 Not Found". A compiled shell fixes
	 * its base and does not care (#95). Never ask this question of `precached`,
	 * which holds `ui/static/`'s files in development too.
	 */
	async function screen(request: Request): Promise<Response> {
		const store = await world.caches.open(world.shell);
		if (world.built.length > 0) {
			const kept = await store.match('/');
			if (kept) return kept;
		}
		try {
			return await toServer(request);
		} catch (error) {
			const kept = await store.match('/');
			if (kept) return kept;
			throw error;
		}
	}

	/**
	 * The answer to one request, or `undefined` to leave it to the browser.
	 * Anything on another origin, and anything not listed here, is left alone.
	 */
	function handle(request: Request, waitUntil: WaitUntil): Promise<Response> | undefined {
		const url = new URL(request.url);
		if (url.origin !== world.origin) return undefined;
		const path = url.pathname;

		if (request.method === 'POST') {
			if (path.startsWith('/api/op/'))
				return answer(request, path.slice('/api/op/'.length), waitUntil);
			// Something shared from Android's Share menu (#452).
			if (path === SHARED_PATH) return receiveShare(request, toServer, world.origin, world.caches);
			// A new Session, whoever it belongs to: nothing kept for the last one
			// may be shown to it.
			if (path.startsWith('/auth/')) {
				return toServer(request).then(async (response) => {
					if (response.status === 200) await forget();
					return response;
				});
			}
			return undefined;
		}
		if (request.method !== 'GET') return undefined;

		if (world.precached.includes(path)) {
			return world.caches
				.open(world.shell)
				.then((store) => store.match(path))
				.then((kept) => kept ?? toServer(request));
		}
		if (/^\/api\/photographs\/[^/]+\/(card|page)$/.test(path)) return photograph(request);
		if (path.startsWith('/assets/')) return asset(request, waitUntil);
		// The Share Link page is drawn by the server, not the app (ADR 0013).
		// Kept once opened, like anything else a person has read.
		if (path.startsWith('/s/')) return serverFirst(request, READS_CACHE);
		// A Calendar Link's file (#491) is the server's alone, every time: a
		// browser opening one gets the file, never the app, and nothing of a
		// plan is kept under a Secret's address.
		if (path.startsWith('/calendar/')) return undefined;
		if (request.mode === 'navigate' && !path.startsWith('/api/') && !path.startsWith('/auth/')) {
			return screen(request);
		}
		return undefined;
	}

	return { handle };
}

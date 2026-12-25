/**
 * The service worker's rules (#76, ADR 0013), against a cache and a server of
 * the test's own.
 *
 * What these guard: a read is answered from the phone and refreshed behind; a
 * write is never kept or replayed; your own change is never shown undone by an
 * older copy; and what one Session filled is never shown to the next.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, httpTransport } from '#lib/api/client.js';
import { Library } from './library.svelte';
import { Outbox, type Kept } from './outbox';
import { createWorker, emptyKeptReads } from './worker';
import { fakeCaches } from '../../testing/fake-caches';
import { heldBack } from '../../testing/held-back';
import { HOUR } from '../../testing/the-phone';
import {
	ASKED_HEADER,
	ASSETS_CACHE,
	COUNT_CACHE,
	KEPT_HEADER,
	NOTES_CACHE,
	markBehind,
	readsEmptiedAt,
	PHOTOGRAPHS_CACHE,
	READS_CACHE,
	SAVED_HEADER,
	canonical,
	policyFor,
	readKey,
	serverAnswered,
} from './reads';

const ORIGIN = 'https://kamosu.test';
const SHELL = 'kamosu-shell-test';

/**
 * What the server does: Kamosu's envelope, a page from something standing in
 * front of it (a proxy's 502 while Kamosu restarts), or no answer at all.
 */
type Answer = { status?: number; body: unknown } | { status: number; page: string } | 'unreachable';

/** A server answering from a script, and remembering what it was asked. */
function fakeServer(script: (path: string, input: unknown) => Answer | Promise<Answer>) {
	const asked: string[] = [];
	const fetch = async (input: RequestInfo | URL): Promise<Response> => {
		const request = input as Request;
		const path = new URL(request.url).pathname;
		const body = request.method === 'POST' ? await request.clone().json() : undefined;
		asked.push(path);
		const answer = await script(path, body);
		if (answer === 'unreachable') throw new TypeError('Failed to fetch');
		if ('page' in answer) {
			return new Response(answer.page, {
				status: answer.status,
				headers: { 'content-type': 'text/html' },
			});
		}
		return new Response(JSON.stringify(answer.body), {
			status: answer.status ?? 200,
			headers: { 'content-type': 'application/json' },
		});
	};
	return { asked, fetch: fetch as typeof globalThis.fetch };
}

/** Kamosu as a page asks it, through this worker. */
const clientThrough = (worker: ReturnType<typeof createWorker>) =>
	createClient(
		httpTransport({
			fetch: async (path, init) => {
				const request = new Request(new URL(String(path), location.origin), init);
				return (await worker.handle(request, () => undefined))!;
			},
		}),
	);

/** The two path lists a worker is given: what was compiled, and what the shell cache holds. */
type BuildLists = { built?: readonly string[]; precached?: readonly string[] };

function world(
	script: (path: string, input: unknown) => Answer | Promise<Answer>,
	shared: ReturnType<typeof fakeCaches> & { clock: { at: number } } = {
		...fakeCaches(ORIGIN),
		clock: { at: 1000 },
	},
	lists: BuildLists = {},
	origin = ORIGIN,
) {
	const { stores, caches, clock, phone } = shared;
	const server = fakeServer(script);
	const announced: string[] = [];
	const reached: boolean[] = [];
	const gone: string[] = [];
	const unkept: (string | undefined)[] = [];
	const background: Promise<unknown>[] = [];
	const worker = createWorker({
		caches,
		fetch: server.fetch,
		now: () => clock.at++,
		origin,
		shell: SHELL,
		built: lists.built ?? [],
		precached: lists.precached ?? [],
		tell: (message) =>
			message.type === 'kamosu:refreshed'
				? announced.push(message.operation)
				: message.type === 'kamosu:reach'
					? reached.push(message.reached)
					: message.type === 'kamosu:gone'
						? gone.push(message.branch_id)
						: unkept.push(message.branch_id),
	});
	const call = async (operation: string, input: unknown = {}) => {
		const request = new Request(`${origin}/api/op/${operation}`, {
			method: 'POST',
			body: JSON.stringify(input),
		});
		const response = await worker.handle(request, (work) => background.push(work));
		return (await response!.json()) as { ok: boolean; result?: unknown };
	};
	/** A browser that stopped this worker and started a fresh one over the same caches. */
	const restarted = () => world(script, shared, lists, origin);
	const settle = async () => {
		await Promise.all(background.splice(0));
	};
	/** A minute on: whatever was kept is old enough to be asked about again. */
	const later = () => {
		clock.at += 60_000;
	};
	return {
		worker,
		stores,
		phone,
		clock,
		caches,
		server,
		announced,
		reached,
		gone,
		unkept,
		call,
		settle,
		restarted,
		later,
	};
}

const ok = (result: unknown): Answer => ({ body: { ok: true, result } });
/** The refusal of a Secret that names nobody: the Session has ended. */
const sessionEnded: Answer = {
	status: 401,
	body: { ok: false, error: { kind: 'unauthorized', reason: 'credential_names_nobody' } },
};
/** The reverse proxy answering for a Kamosu that is restarting. */
const badGateway: Answer = { status: 502, page: '<html>502 Bad Gateway</html>' };

describe('what the phone keeps', () => {
	it('knows a read from a write by the Catalogue alone', () => {
		expect(policyFor('get_recipe')).toBe('phone-first');
		expect(policyFor('get_current_attempt')).toBe('server-first');
		// #108: an import just run must be on the list, and a ledger just
		// forgotten must not still be counted.
		expect(policyFor('list_imports')).toBe('server-first');
		// #111: whether a new recipe asks whose it is depends on the Kitchens
		// you cook in now, not the ones you cooked in last time.
		expect(policyFor('list_kitchens')).toBe('server-first');
		// #486: a plan made on the phone must be on the iPad's Plan when it opens.
		expect(policyFor('get_meal_plan')).toBe('server-first');
		// #834: the list is changed on more than one device, and its text is
		// never answered from a copy older than the list the screen shows.
		expect(policyFor('get_shopping_list')).toBe('server-first');
		expect(policyFor('shopping_list_as_text')).toBe('never');
		// #211, #928: a line carried across is saved as the whole recipe, built
		// from the comparison, so a kept one would undo a change made since.
		expect(policyFor('changed_since')).toBe('server-first');
		expect(policyFor('divergence')).toBe('server-first');
		expect(policyFor('get_job')).toBe('never');
		expect(policyFor('promote_as_cooked')).toBeUndefined();
	});

	it('names one input one way, whatever order its keys arrived in', () => {
		expect(canonical({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe(
			canonical({ a: { c: null, d: [2, { e: 0, f: 1 }] }, b: 1 }),
		);
		expect(readKey(ORIGIN, 'get_recipe', { branch_id: 'b_1' })).not.toBe(
			readKey(ORIGIN, 'get_recipe', { branch_id: 'b_2' }),
		);
	});
});

describe('a read', () => {
	it('is answered from the phone once kept, and refreshed behind', async () => {
		let title = 'Dan Dan Noodles';
		const w = world(() => ok({ title }));

		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({ title });
		await w.settle();

		title = 'Dan Dan Noodles, less chilli';
		w.later();
		// Answered at once from what was kept…
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({
			title: 'Dan Dan Noodles',
		});
		await w.settle();
		// …while the server was asked behind it, the copy brought level, and the
		// open page told that what it shows has changed.
		expect(w.server.asked).toHaveLength(2);
		expect(w.announced).toEqual(['get_recipe']);
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({ title });
	});

	it('says nothing when the refresh brought nothing new', async () => {
		const w = world(() => ok({ title: 'Same' }));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		expect(w.announced).toEqual([]);
	});

	it('whose answer differs on every ask is refreshed once, not chased forever', async () => {
		// Home's *never cooked* is shuffled each time it is asked (#151), so the
		// server never gives the same answer twice.
		let shuffle = 0;
		const w = world(() => ok({ order: ++shuffle }));
		await w.call('home_shelves');
		await w.settle();

		// Home is opened again…
		w.later();
		await w.call('home_shelves');
		await w.settle();
		// …and asks again each time it is told what it shows has changed, the
		// way the page does. Before this, every ask refreshed behind, every
		// refresh was a new shuffle, and Home asked sixty times a second.
		for (let told = 0; told < w.announced.length && told < 10; told++) {
			await w.call('home_shelves');
			await w.settle();
		}
		expect(w.announced).toEqual(['home_shelves']);
		expect(w.server.asked).toHaveLength(2);
	});

	it('is still answered with no network, from what was kept', async () => {
		let online = true;
		const w = world(() => (online ? ok({ title: 'Korean Fried Chicken' }) : 'unreachable'));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();

		online = false;
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({
			title: 'Korean Fried Chicken',
		});
		await w.settle();
	});

	it('tells the page each time whether the server was reached, so a page opened late still learns', async () => {
		let online = true;
		const w = world(() => (online ? ok({ title: 'x' }) : 'unreachable'));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		online = false;
		w.later();
		// Answered from the phone, while the refresh behind it finds no server.
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		online = true;
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		expect(w.reached).toEqual([true, false, false, true]);
	});

	it('is still answered from what was kept when a proxy answers for the server', async () => {
		// #291: a 502 from the proxy is no answer from Kamosu, and was handed to
		// the page in place of the kept copy.
		let restarting = false;
		const w = world((path) =>
			restarting
				? badGateway
				: path.endsWith('add_to_shopping_list')
					? ok({})
					: ok({ title: 'Korean Fried Chicken' }),
		);
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.call('get_current_attempt');
		await w.settle();
		// A write makes every kept read ask the server first.
		await w.call('add_to_shopping_list', { branch_id: 'b_1' });

		restarting = true;
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({
			title: 'Korean Fried Chicken',
		});
		// And a read that is about being current, which always asks first.
		expect((await w.call('get_current_attempt')).result).toEqual({
			title: 'Korean Fried Chicken',
		});
		await w.settle();
		expect(w.reached.at(-1)).toBe(false);
	});

	it('is answered from what was kept when Kamosu says it is busy, but not when it refuses', async () => {
		let answer: Answer = ok({ title: 'Korean Fried Chicken' });
		const w = world((path) => (path.endsWith('add_to_shopping_list') ? ok({}) : answer));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		await w.call('add_to_shopping_list', { branch_id: 'b_1' });

		answer = { status: 503, body: { ok: false, error: { kind: 'busy' } } };
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({
			title: 'Korean Fried Chicken',
		});
		// A recipe deleted on another device is Kamosu's answer, not a failure.
		answer = { status: 404, body: { ok: false, error: { kind: 'not_found' } } };
		expect(await w.call('get_recipe', { branch_id: 'b_1' })).toEqual({
			ok: false,
			error: { kind: 'not_found' },
		});
	});

	it('hands on what a proxy answered when nothing was kept', async () => {
		const w = world(() => badGateway);
		const request = new Request(`${ORIGIN}/api/op/get_recipe`, {
			method: 'POST',
			body: JSON.stringify({ branch_id: 'b_never' }),
		});
		const response = await w.worker.handle(request, () => undefined);
		expect(response!.status).toBe(502);
	});

	it('fails as the network does when nothing was ever kept', async () => {
		const w = world(() => 'unreachable');
		await expect(w.call('get_recipe', { branch_id: 'b_never' })).rejects.toThrow();
	});

	it('keeps no refusal', async () => {
		let refuse = true;
		const w = world(() =>
			refuse
				? { status: 404, body: { ok: false, error: { kind: 'not_found' } } }
				: ok({ title: 'Found' }),
		);
		await w.call('get_recipe', { branch_id: 'b_1' });
		refuse = false;
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({ title: 'Found' });
	});

	it('that is about being current asks the server first', async () => {
		let step = 1;
		const w = world(() => ok({ step }));
		await w.call('get_current_attempt');
		step = 4;
		expect((await w.call('get_current_attempt')).result).toEqual({ step: 4 });
	});

	it('that is a Job’s progress is never kept at all', async () => {
		const w = world(() => ok({ done: 1 }));
		await w.call('get_job', { job_id: 'j_1' });
		expect(w.stores.get(READS_CACHE)?.size ?? 0).toBe(0);
	});
});

describe('whether the server was reached', () => {
	it('is judged from what came back', () => {
		const json = { 'content-type': 'application/json' };
		expect(serverAnswered(new TypeError('Failed to fetch'))).toBe(false);
		expect(serverAnswered(new Response('{}', { status: 200, headers: json }))).toBe(true);
		// Kamosu refusing is Kamosu answering.
		expect(
			serverAnswered(
				new Response('{"ok":false}', {
					status: 503,
					headers: { 'content-type': 'application/json' },
				}),
			),
		).toBe(true);
	});

	it("counts anything but Kamosu's envelope as not reached", () => {
		// The proxy in front of a Kamosu that is down…
		expect(serverAnswered(new Response('Bad Gateway', { status: 502 }))).toBe(false);
		expect(serverAnswered(new Response('<html>', { status: 504 }))).toBe(false);
		// …and a hotel wifi's login page, which answers 200.
		expect(
			serverAnswered(new Response('<html>', { headers: { 'content-type': 'text/html' } })),
		).toBe(false);
	});

	it('takes nothing from a cancelled request or an answer the phone kept', () => {
		expect(serverAnswered(new DOMException('gone', 'AbortError'))).toBeUndefined();
		expect(serverAnswered(new Response('{}', { headers: { [KEPT_HEADER]: '1' } }))).toBeUndefined();
	});
});

describe('a change to the Shopping List (#987)', () => {
	/** A Kamosu holding one list, whose reads wait for `letGo` while `slow`. */
	function shopping() {
		const state = { amount: 4, online: true, slow: false };
		const waiting: (() => void)[] = [];
		const w = world((path) => {
			if (!state.online) return 'unreachable';
			if (path.endsWith('set_shopping_yield')) return ok({ amount: ++state.amount });
			if (path.endsWith('send_to_shopping_list')) {
				state.amount += 10;
				return ok({ outcome: 'sent', shopping_list: { amount: state.amount } });
			}
			const answer = ok({ amount: state.amount });
			return state.slow ? new Promise((resolve) => waiting.push(() => resolve(answer))) : answer;
		});
		return { ...w, state, letGo: () => waiting.shift()!(), waiting };
	}

	it('is in the list the phone shows with no network', async () => {
		const { call, state } = shopping();
		await call('get_shopping_list');
		await call('set_shopping_yield', { branch_id: 'b_1' });
		state.online = false;
		expect((await call('get_shopping_list')).result).toEqual({ amount: 5 });
	});

	it('is there too where it was days of the Meal Plan sent to it', async () => {
		const { call, state } = shopping();
		await call('get_shopping_list');
		await call('send_to_shopping_list', { days: [] });
		state.online = false;
		expect((await call('get_shopping_list')).result).toEqual({ amount: 14 });
	});

	it('is not undone by a read asked for before it and answered after', async () => {
		const { call, state, letGo, waiting } = shopping();
		state.slow = true;
		const read = call('get_shopping_list');
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		await call('set_shopping_yield', { branch_id: 'b_1' });
		letGo();
		await read;
		state.online = false;
		expect((await call('get_shopping_list')).result).toEqual({ amount: 5 });
	});

	it('is not undone where the copy it replaces was just being looked up', async () => {
		const { call, state, letGo, waiting, caches } = shopping();
		const looking = heldBack<void>();
		let hold = false;
		let looked = false;
		const open = caches.open;
		vi.spyOn(caches, 'open').mockImplementation(async (name) => {
			const store = await open(name);
			const match = store.match;
			store.match = async (request) => {
				const found = await match(request);
				if (hold) {
					looked = true;
					await looking.answer;
				}
				return found;
			};
			return store;
		});
		state.slow = true;
		const read = call('get_shopping_list');
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		// The late read looks at the copy standing, and the change is answered
		// before it acts on what it saw: its list waits its turn, and is kept last.
		hold = true;
		letGo();
		await vi.waitFor(() => expect(looked).toBe(true));
		const change = call('set_shopping_yield', { branch_id: 'b_1' });
		await new Promise((resolve) => setTimeout(resolve, 20));
		hold = false;
		looking.release();
		await Promise.all([read, change]);
		state.online = false;
		expect((await call('get_shopping_list')).result).toEqual({ amount: 5 });
	});

	it('is not answered by an older list the phone could not replace (#986)', async () => {
		const { call, state, letGo, waiting, phone } = shopping();
		await call('get_shopping_list');
		state.slow = true;
		const read = call('get_shopping_list');
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		phone.refuses = () => true;
		await call('set_shopping_yield', { branch_id: 'b_1' });
		phone.refuses = () => false;
		// Asked before the change, and landing with storage to spare again.
		letGo();
		await read;
		state.online = false;
		await expect(call('get_shopping_list')).rejects.toThrow();
	});

	it('is told of once, though the phone has no storage left to keep it read (#986)', async () => {
		const { call, announced, phone } = shopping();
		await call('get_shopping_list');
		await call('set_shopping_yield', { branch_id: 'b_1' });
		phone.refuses = () => true;
		// Told, the page reads again, and must not be told by that.
		await call('get_shopping_list');
		await call('get_shopping_list');
		expect(announced).toEqual(['get_shopping_list']);
	});

	it('answers a read asked before it whose connection went', async () => {
		let fail: () => void = () => {};
		let slow = false;
		const w = world((path) => {
			if (path.endsWith('set_shopping_yield')) return ok({ amount: 5 });
			if (!slow) return ok({ amount: 4 });
			return new Promise<Answer>((resolve) => (fail = () => resolve('unreachable')));
		});
		await w.call('get_shopping_list');
		slow = true;
		const read = w.call('get_shopping_list');
		await vi.waitFor(() => expect(w.server.asked).toHaveLength(2));
		await w.call('set_shopping_yield', { branch_id: 'b_1' });
		fail();
		expect((await read).result).toEqual({ amount: 5 });
	});

	it('reaches Kamosu though the browser refuses the storage it would be kept in', async () => {
		const w = world(() => ok({ amount: 5 }));
		const open = w.caches.open;
		vi.spyOn(w.caches, 'open').mockImplementation(async (name) => {
			if (name === READS_CACHE) throw new DOMException('no', 'UnknownError');
			return open(name);
		});
		expect((await w.call('set_shopping_yield', { branch_id: 'b_1' })).result).toEqual({
			amount: 5,
		});
	});

	it('is still there once another is made with no network', async () => {
		const entry = (branch_id: string, amount: string) => ({
			branch_id,
			title: branch_id,
			gone: false,
			shopping_yield: { amount, noun: 'servings' },
			written_yield: { amount: '4', noun: 'servings' },
			yield_nouns: null,
		});
		let online = true;
		const chosen = [entry('b_1', '4'), entry('b_2', '4')];
		const w = world((path, input) => {
			if (!online) return 'unreachable';
			if (path.endsWith('set_shopping_yield')) {
				const { branch_id, shopping_yield } = input as { branch_id: string; shopping_yield: never };
				chosen.find((each) => each.branch_id === branch_id)!.shopping_yield = shopping_yield;
			}
			return ok({ chosen, rows: [] });
		});
		let kept: Kept | undefined;
		const outbox = new Outbox({
			inner: httpTransport({
				fetch: (path, init) =>
					w.worker.handle(new Request(new URL(String(path), ORIGIN), init), () => {})!,
			}),
			storage: { load: () => kept, save: (value) => (kept = structuredClone(value)) },
			pictures: { keep: async () => {}, read: async () => undefined, forget: async () => {} },
			upload: async () => '',
			now: () => new Date(),
			mint: () => 'f'.repeat(16),
		});
		const kamosu = createClient(outbox.transport);
		await kamosu.getShoppingList({});
		const amount = (servings: string) => ({ amount: servings, noun: 'servings' });
		await kamosu.setShoppingYield({ branch_id: 'b_1', shopping_yield: amount('8') });
		online = false;
		const list = await kamosu.setShoppingYield({ branch_id: 'b_2', shopping_yield: amount('6') });
		expect(list.chosen.map((each) => each.shopping_yield?.amount)).toEqual(['8', '6']);
	});

	it('is still told to the pages open by the next read', async () => {
		const { call, announced } = shopping();
		await call('get_shopping_list');
		await call('set_shopping_yield', { branch_id: 'b_1' });
		await call('get_shopping_list');
		expect(announced).toEqual(['get_shopping_list']);
		await call('get_shopping_list');
		expect(announced).toEqual(['get_shopping_list']);
	});

	it('refused, leaves the list the phone kept as it was', async () => {
		let online = true;
		const w = world((path) =>
			!online
				? 'unreachable'
				: path.endsWith('set_shopping_yield')
					? { status: 400, body: { ok: false, error: { kind: 'bad_request' } } }
					: ok({ amount: 4 }),
		);
		await w.call('get_shopping_list');
		await w.call('set_shopping_yield', { branch_id: 'b_1' });
		online = false;
		expect((await w.call('get_shopping_list')).result).toEqual({ amount: 4 });
	});

	it('answered once the Session has ended keeps nothing for the next one', async () => {
		let answer: (value: Answer) => void = () => {};
		const w = world((path) =>
			path.endsWith('set_shopping_yield')
				? new Promise<Answer>((resolve) => (answer = resolve))
				: ok({ current: true }),
		);
		await w.call('get_shopping_list');
		const change = w.call('set_shopping_yield', { branch_id: 'b_1' });
		await vi.waitFor(() => expect(w.server.asked).toHaveLength(2));
		await w.call('revoke_session', { session_id: 's_1' });
		answer(ok({ amount: 5 }));
		await change;
		expect(w.stores.get(READS_CACHE)?.size ?? 0).toBe(0);
	});
});

describe('a write', () => {
	it('goes to the server, and is neither kept nor answered by the phone', async () => {
		let online = true;
		const w = world((path) =>
			!online ? 'unreachable' : path.endsWith('promote_as_cooked') ? ok({}) : ok({ v: 1 }),
		);
		await w.call('promote_as_cooked', { attempt_id: 'a_1' });
		expect(w.stores.get(READS_CACHE)?.size ?? 0).toBe(0);

		// No queue: offline, a write simply does not happen.
		online = false;
		await expect(w.call('promote_as_cooked', { attempt_id: 'a_1' })).rejects.toThrow();
	});

	it('that changes no recipe leaves what was kept current (#291)', async () => {
		// Opening a recipe tells the server so, for Home's *recently opened*.
		// It counted as a write, and every kept read then waited on the server.
		let title = 'Dan Dan Noodles';
		const w = world((path) =>
			path.endsWith('note_recipe_opened') ? ok({ lineage_id: 'l_2' }) : ok({ title }),
		);
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();

		await w.call('note_recipe_opened', { branch_id: 'b_2' });
		title = 'Dan Dan Noodles, less chilli';
		w.later();
		// From the phone at once, not from the server that has since changed.
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({
			title: 'Dan Dan Noodles',
		});
		await w.settle();
		expect(w.announced).toEqual(['get_recipe']);
	});

	it('that changes no recipe still brings Home level, however soon Home is back', async () => {
		// Home, a recipe opened from it, and Home again within seconds: the
		// recently opened shelf must not stay as it was before the opening.
		let recent = 'none';
		const w = world(
			(path) => (path.endsWith('note_recipe_opened') ? ok({ lineage_id: 'l_1' }) : ok({ recent })),
			// A clock where a browser's is, well past the ten seconds a kept answer is young.
			{ ...fakeCaches(ORIGIN), clock: { at: Date.UTC(2026, 9, 16) } },
		);
		await w.call('home_shelves');
		await w.settle();
		await w.call('note_recipe_opened', { branch_id: 'b_1' });
		recent = 'b_1';

		// From the phone at once, and refreshed behind it…
		expect((await w.call('home_shelves')).result).toEqual({ recent: 'none' });
		await w.settle();
		expect(w.announced).toEqual(['home_shelves']);
		// …so the page's ask again shows the recipe just opened.
		expect((await w.call('home_shelves')).result).toEqual({ recent: 'b_1' });
	});

	it('that changes no recipe leaves Home phone-first just after a real write', async () => {
		let recent = 'none';
		const w = world(
			(path) =>
				path.endsWith('note_recipe_opened') || path.endsWith('add_to_shopping_list')
					? ok({})
					: ok({ recent }),
			{ ...fakeCaches(ORIGIN), clock: { at: Date.UTC(2026, 9, 16) } },
		);
		await w.call('add_to_shopping_list', { branch_id: 'b_2' });
		// Asked of the server, the write being newer, and kept.
		await w.call('home_shelves');
		await w.call('note_recipe_opened', { branch_id: 'b_1' });
		recent = 'b_1';
		// Still from the phone, a few seconds after the write.
		expect((await w.call('home_shelves')).result).toEqual({ recent: 'none' });
		await w.settle();
		expect(w.announced).toEqual(['home_shelves']);
	});

	it('makes the next read ask the server, so your own change is never shown undone', async () => {
		let onList = false;
		const w = world((path) => {
			if (path.endsWith('add_to_shopping_list')) {
				onList = true;
				return ok({});
			}
			return ok({ chosen: onList ? ['b_1'] : [] });
		});
		await w.call('get_shopping_list');
		await w.settle();

		await w.call('add_to_shopping_list', { branch_id: 'b_1' });
		// Even when the browser stopped the worker in between and started a
		// fresh one, which remembers the write only through its notes.
		const again = w.restarted();
		expect((await again.call('get_shopping_list')).result).toEqual({ chosen: ['b_1'] });
		expect((await w.call('get_shopping_list')).result).toEqual({ chosen: ['b_1'] });

		// And once brought level, it is phone-first again.
		w.later();
		const before = w.server.asked.length;
		await w.call('get_shopping_list');
		expect(w.server.asked.length).toBe(before + 1); // the refresh behind, not a wait
		await w.settle();
	});
});

describe('an answer a write overtook (#962)', () => {
	/**
	 * A Kamosu holding one amount, whose reads each answer what it held when
	 * asked, and land when told once `hold` is called.
	 */
	function overtaken(origin = ORIGIN) {
		let amount = '200 g';
		let holding = false;
		const waiting: (() => void)[] = [];
		const clock = { at: Date.UTC(2026, 11, 25) };
		const w = world(
			(path) => {
				if (path.endsWith('set_reading')) {
					amount = '250 g';
					return ok({});
				}
				const answer = ok({ amount, recipes: [] });
				if (!holding) return answer;
				return new Promise<Answer>((resolve) => waiting.push(() => resolve(answer)));
			},
			{ ...fakeCaches(origin), clock },
			{},
			origin,
		);
		return {
			...w,
			clock,
			hold: () => (holding = true),
			/** Every read held back lands, and none is held from here on. */
			land: () => {
				holding = false;
				for (const go of waiting.splice(0)) go();
			},
			asks: () => w.server.asked.filter((path) => !path.endsWith('set_reading')).length,
		};
	}

	it('is kept, and the next ask goes to the server', async () => {
		const w = overtaken();
		w.hold();
		const read = w.call('get_recipe', { branch_id: 'b_1' });
		await vi.waitFor(() => expect(w.asks()).toBe(1));
		await w.call('set_reading', { branch_id: 'b_1' });
		w.land();
		expect((await read).result).toMatchObject({ amount: '200 g' });

		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toMatchObject({
			amount: '250 g',
		});
		// Level now, so the phone answers.
		await w.call('get_recipe', { branch_id: 'b_1' });
		expect(w.asks()).toBe(2);
	});

	it('is not taken for current when it was being refreshed behind', async () => {
		const w = overtaken();
		await w.call('get_recipe', { branch_id: 'b_1' });
		w.later();
		w.hold();
		await w.call('get_recipe', { branch_id: 'b_1' });
		await vi.waitFor(() => expect(w.asks()).toBe(2));
		await w.call('set_reading', { branch_id: 'b_1' });
		w.land();
		await w.settle();
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toMatchObject({
			amount: '250 g',
		});
	});

	it('never replaces a later answer, which is what no network leaves', async () => {
		let amount = '200 g';
		let reachable = true;
		const waiting: (() => void)[] = [];
		const w = world((path) => {
			if (!reachable) return 'unreachable';
			if (path.endsWith('set_reading')) {
				amount = '250 g';
				return ok({});
			}
			const answer = ok({ amount });
			return new Promise<Answer>((resolve) => waiting.push(() => resolve(answer)));
		});
		const first = w.call('get_recipe', { branch_id: 'b_1' });
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		await w.call('set_reading', { branch_id: 'b_1' });
		const second = w.call('get_recipe', { branch_id: 'b_1' });
		await vi.waitFor(() => expect(waiting).toHaveLength(2));
		waiting[1]!();
		await second;
		waiting[0]!();
		await first;
		reachable = false;
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toMatchObject({
			amount: '250 g',
		});
	});

	it('is refreshed behind at once where the write only ages it, as opening a recipe does', async () => {
		const shelves = heldBack<Answer>();
		let asks = 0;
		const w = world((path) => {
			if (path.endsWith('note_recipe_opened')) return ok({});
			asks += 1;
			return asks === 1 ? shelves.answer : ok({ opened: ['b_1'] });
		});
		const read = w.call('home_shelves');
		await vi.waitFor(() => expect(asks).toBe(1));
		await w.call('note_recipe_opened', { branch_id: 'b_1' });
		shelves.release(ok({ opened: [] }));
		await read;
		await w.call('home_shelves');
		await w.settle();
		expect((await w.call('home_shelves')).result).toEqual({ opened: ['b_1'] });
		await w.settle();
		expect(asks).toBe(2);
	});

	it('is not taken for current by a worker just started, still reading when the last write was', async () => {
		const shared = { ...fakeCaches(ORIGIN), clock: { at: 1000 } };
		const { open } = shared.caches;
		const note = heldBack<void>();
		const beingRead = heldBack<void>();
		let slow = false;
		shared.caches.open = async (name) => {
			const store = await open(name);
			if (name !== NOTES_CACHE) return store;
			const { match } = store;
			store.match = async (request) => {
				const noted = await match(request);
				if (slow) {
					beingRead.release();
					await note.answer;
				}
				return noted;
			};
			return store;
		};
		let amount = '200 g';
		const w = world((path) => {
			if (!path.endsWith('set_reading')) return ok({ amount });
			amount = '250 g';
			return ok({});
		}, shared);
		await w.call('get_recipe', { branch_id: 'b_1' });

		const started = w.restarted();
		slow = true;
		const read = started.call('get_recipe', { branch_id: 'b_1' });
		await beingRead.answer;
		await started.call('set_reading', { branch_id: 'b_1' });
		note.release();
		expect((await read).result).toEqual({ amount: '250 g' });
	});

	it('does not have every answer asked again for a clock put back', async () => {
		const w = overtaken();
		await w.call('set_reading', { branch_id: 'b_1' });
		await w.call('note_recipe_opened', { branch_id: 'b_1' });
		w.clock.at -= 3_600_000;
		const before = w.asks();
		await w.call('home_shelves');
		await w.settle();
		w.clock.at += 5;
		await w.call('home_shelves');
		await w.settle();
		w.clock.at += 5;
		await w.call('home_shelves');
		await w.settle();
		expect(w.asks() - before).toBeLessThanOrEqual(2);
	});

	describe('once the clock is put back (#984)', () => {
		const recipe = { branch_id: 'b_1' };

		it('has a copy kept before it refreshed behind, once', async () => {
			let amount = '200 g';
			let asks = 0;
			const w = world(() => {
				asks += 1;
				return ok({ amount });
			});
			w.clock.at = Date.UTC(2026, 11, 25);
			await w.call('get_recipe', recipe);
			amount = '300 g';
			w.clock.at -= HOUR;
			expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '200 g' });
			await w.settle();
			expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '300 g' });
			await w.settle();
			expect(asks).toBe(2);
		});

		it.each(['the same worker', 'one started since'])(
			'never shows your own change undone, asked of %s',
			async (which) => {
				const w = overtaken();
				await w.call('get_recipe', recipe);
				await w.call('set_reading', recipe);
				w.clock.at -= HOUR;
				const asked = which === 'the same worker' ? w : w.restarted();
				expect((await asked.call('get_recipe', recipe)).result).toMatchObject({ amount: '250 g' });
			},
		);

		it('keeps the later answer where an earlier ask lands after it', async () => {
			const first = heldBack<Answer>();
			let asks = 0;
			let reachable = true;
			const w = world(() => {
				if (!reachable) return 'unreachable';
				asks += 1;
				return asks === 1 ? first.answer : ok({ amount: '300 g' });
			});
			const slow = w.call('get_recipe', recipe);
			await vi.waitFor(() => expect(asks).toBe(1));
			w.clock.at -= HOUR;
			await w.call('get_recipe', recipe);
			first.release(ok({ amount: '200 g' }));
			await slow;
			reachable = false;
			expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '300 g' });
		});

		it('refreshes Home behind where a recipe was opened while Home was asked for', async () => {
			const shelves = heldBack<Answer>();
			let asks = 0;
			const w = world((path) => {
				if (path.endsWith('note_recipe_opened')) return ok({});
				asks += 1;
				return asks === 1 ? shelves.answer : ok({ opened: ['b_1'] });
			});
			const read = w.call('home_shelves');
			await vi.waitFor(() => expect(asks).toBe(1));
			w.clock.at -= HOUR;
			await w.call('note_recipe_opened', recipe);
			shelves.release(ok({ opened: [] }));
			await read;
			await w.call('home_shelves');
			await w.settle();
			expect((await w.call('home_shelves')).result).toEqual({ opened: ['b_1'] });
		});
	});

	it('says it was asked before the write, and one asked by a later worker says after (#984)', async () => {
		let reachable = true;
		const w = world(() => (reachable ? ok({ v: 1 }) : 'unreachable'));
		const ask = async (operation: string, from = w) =>
			(await from.worker.handle(
				new Request(`${ORIGIN}/api/op/${operation}`, {
					method: 'POST',
					body: JSON.stringify({ branch_id: 'b_1' }),
				}),
				() => undefined,
			))!;
		const place = (response: Response, header: string) => Number(response.headers.get(header));

		await ask('get_recipe');
		const first = await ask('set_reading');
		expect(first.headers.has(KEPT_HEADER)).toBe(false);
		expect(await first.clone().json()).toEqual({ ok: true, result: { v: 1 } });
		reachable = false;
		const before = place(await ask('get_recipe'), ASKED_HEADER);
		expect(before).toBeGreaterThan(0);
		expect(before).toBeLessThan(place(first, ASKED_HEADER));
		expect(place(first, ASKED_HEADER)).toBeLessThan(place(first, SAVED_HEADER));

		// The clock put back, a worker started since, and signing in between.
		reachable = true;
		w.clock.at -= 1_000;
		await w.worker.handle(
			new Request(`${ORIGIN}/auth/login`, { method: 'POST', body: '{}' }),
			() => undefined,
		);
		const started = w.restarted();
		await ask('get_recipe', started);
		reachable = false;
		const after = await ask('get_recipe', started);
		expect(after.headers.has(KEPT_HEADER)).toBe(true);
		expect(place(after, ASKED_HEADER)).toBeGreaterThan(place(first, SAVED_HEADER));
	});

	it('that took longer than ten seconds is young all the same, so it is not chased', async () => {
		let asks = 0;
		const shared = { ...fakeCaches(ORIGIN), clock: { at: Date.UTC(2026, 11, 25) } };
		const w = world(() => {
			// A different answer each time, as Home's shuffled shelf gives.
			shared.clock.at += 15_000;
			return ok({ shuffled: (asks += 1) });
		}, shared);
		await w.call('home_shelves');
		await w.call('home_shelves');
		await w.settle();
		expect(asks).toBe(1);
		expect(w.announced).toEqual([]);
	});

	describe('while the library looks for new recipes', () => {
		beforeEach(() => {
			localStorage.clear();
			localStorage.setItem('kamosu.signed-in-as', 'p_1');
		});
		afterEach(() => vi.unstubAllGlobals());

		it('does not make it say Kamosu is unreachable', async () => {
			const w = overtaken(location.origin);
			vi.stubGlobal('caches', w.caches);
			const client = clientThrough(w.worker);
			const library = new Library(client);
			// The shelf is on the phone already, so the library marks it behind.
			await library.bringUpToDate();
			const before = w.asks();
			w.hold();
			const checked = library.bringUpToDate();
			await vi.waitFor(() => expect(w.asks()).toBe(before + 1));
			await w.call('set_reading', { branch_id: 'b_1' });
			w.land();
			expect(await checked).toBe('done');
		});
	});
});

it('asks again how far the count had got where the browser refused to say (#984)', async () => {
	let v = 1;
	const shared = { ...fakeCaches(ORIGIN), clock: { at: 1000 } };
	let refusing = false;
	const { open } = shared.caches;
	shared.caches.open = async (name) => {
		if (refusing && name === COUNT_CACHE) throw new DOMException('no', 'UnknownError');
		return open(name);
	};
	const w = world(() => ok({ v }), shared);
	await w.call('get_recipe', { branch_id: 'b_2' });
	const second = w.restarted();
	await second.call('get_recipe', { branch_id: 'b_1' });
	const started = second.restarted();
	refusing = true;
	expect((await started.call('set_reading', { branch_id: 'b_2' })).ok).toBe(true);
	refusing = false;
	v = 2;
	started.later();
	await started.call('get_recipe', { branch_id: 'b_1' });
	await started.settle();
	expect((await started.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({ v: 2 });
});

it('replaces a copy a build before #984 stamped with a time', async () => {
	const w = world(() => ok({ v: 2 }));
	const store = await w.caches.open(READS_CACHE);
	await store.put(
		readKey(ORIGIN, 'get_recipe', { branch_id: 'b_1' }),
		new Response(JSON.stringify({ ok: true, result: { v: 1 } }), {
			headers: { [KEPT_HEADER]: '1', 'x-kamosu-asked': String(Date.UTC(2026, 11, 25)) },
		}),
	);
	w.later();
	await w.call('get_recipe', { branch_id: 'b_1' });
	await w.settle();
	expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({ v: 2 });
});

describe('a Session', () => {
	it('that changes empties everything the last one filled', async () => {
		const w = world((path) => (path.startsWith('/auth/') ? ok({}) : ok({ title: 'Mine' })));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.worker.handle(new Request(`${ORIGIN}/api/photographs/p_1/card`), () => undefined);
		expect(w.stores.get(READS_CACHE)?.size).toBe(1);
		expect(w.stores.get(PHOTOGRAPHS_CACHE)?.size).toBe(1);

		await w.worker.handle(
			new Request(`${ORIGIN}/auth/login`, { method: 'POST', body: '{}' }),
			() => undefined,
		);
		expect(w.stores.has(READS_CACHE)).toBe(false);
		// Its pictures are its recipes' too.
		expect(w.stores.has(PHOTOGRAPHS_CACHE)).toBe(false);
	});

	it('that is refused empties it too', async () => {
		let signedIn = true;
		const w = world(() => (signedIn ? ok({ title: 'Mine' }) : sessionEnded));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		signedIn = false;
		w.later();
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.settle();
		expect(w.stores.has(READS_CACHE)).toBe(false);
	});

	it('that has ended tells the page it was shown a kept answer, so it asks again', async () => {
		let signedIn = true;
		const w = world(() => (signedIn ? ok({ shelves: [] }) : sessionEnded));
		await w.call('home_shelves');
		await w.settle();
		signedIn = false;
		w.later();
		// Answered from the phone, and then told otherwise…
		expect((await w.call('home_shelves')).ok).toBe(true);
		await w.settle();
		expect(w.announced).toEqual(['home_shelves']);
		// …so the page's next ask reaches the server and lands on the sign-in form.
		expect((await w.call('home_shelves')).ok).toBe(false);
	});

	it('is not ended by a refusal about what its Person may do (#537)', async () => {
		// Settings asks whether a cook is an Operator by asking for what only
		// an Operator may read, and a cook is refused. Their library stays.
		const w = world((path) =>
			path.endsWith('list_accounts')
				? { status: 401, body: { ok: false, error: { kind: 'unauthorized' } } }
				: ok({ title: 'Mine' }),
		);
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.worker.handle(new Request(`${ORIGIN}/api/photographs/p_1/card`), () => undefined);
		expect((await w.call('list_accounts')).ok).toBe(false);
		await w.call('delete_recipe', { branch_id: 'b_1' });
		await w.settle();
		expect(w.stores.get(READS_CACHE)?.size).toBe(1);
		expect(w.stores.get(PHOTOGRAPHS_CACHE)?.size).toBe(1);
	});

	it('that is ended here empties it', async () => {
		const w = world((path) =>
			path.endsWith('revoke_session')
				? ok({ revoked: true, current: true })
				: ok({ title: 'Mine' }),
		);
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.call('revoke_session', { session_id: 's_1' });
		expect(w.stores.has(READS_CACHE)).toBe(false);
	});

	it("that is another device's leaves this phone's library alone (#291)", async () => {
		const w = world((path) =>
			path.endsWith('revoke_session')
				? ok({ revoked: true, current: false })
				: ok({ title: 'Mine' }),
		);
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.worker.handle(new Request(`${ORIGIN}/api/photographs/p_1/card`), () => undefined);
		await w.call('revoke_session', { session_id: 's_tablet' });
		expect(w.stores.get(READS_CACHE)?.size).toBe(1);
		expect(w.stores.get(PHOTOGRAPHS_CACHE)?.size).toBe(1);
	});
});

describe('a navigation', () => {
	/** What a browser asking for a screen is. A Request cannot be built with that mode. */
	function navigationTo(path: string): Request {
		const request = new Request(`${ORIGIN}${path}`);
		Object.defineProperty(request, 'mode', { value: 'navigate' });
		return request;
	}

	/** A worker whose shell cache holds what install put there, and nothing else. */
	async function installed(lists: BuildLists) {
		const shared = { ...fakeCaches(ORIGIN), clock: { at: 1000 } };
		const store = await shared.caches.open(SHELL);
		for (const path of [...(lists.precached ?? []), '/']) {
			await store.put(path, new Response(`the copy of ${path}`));
		}
		return world(() => ({ body: 'from the server' }), shared, lists);
	}

	it('reaches the server in development, where the cached home page would read 404 (#95)', async () => {
		// `ui/static/` is precached in development too, so a precache list with
		// something in it and no compiled output is exactly the state that used
		// to be mistaken for a build.
		const w = await installed({ built: [], precached: ['/manifest.webmanifest', '/robots.txt'] });
		const answer = await w.worker.handle(navigationTo('/recipes/b_1'), () => undefined);
		expect(await answer!.json()).toBe('from the server');
		expect(w.server.asked).toEqual(['/recipes/b_1']);
	});

	it('is answered from the cached shell once there is a build, which is what #76 is', async () => {
		const w = await installed({
			built: ['/_app/immutable/entry/app.js'],
			precached: ['/_app/immutable/entry/app.js', '/manifest.webmanifest'],
		});
		const answer = await w.worker.handle(navigationTo('/recipes/b_1'), () => undefined);
		expect(await answer!.text()).toBe('the copy of /');
		expect(w.server.asked).toEqual([]);
	});

	it("leaves a Calendar Link's file to the server, never the cached shell (#491)", async () => {
		const w = await installed({
			built: ['/_app/immutable/entry/app.js'],
			precached: ['/_app/immutable/entry/app.js'],
		});
		const answer = w.worker.handle(navigationTo('/calendar/a1b2.ics'), () => undefined);
		expect(answer).toBeUndefined();
	});

	it('leaves a precached static file to the shell cache in development too', async () => {
		const w = await installed({ built: [], precached: ['/manifest.webmanifest'] });
		const answer = await w.worker.handle(
			new Request(`${ORIGIN}/manifest.webmanifest`),
			() => undefined,
		);
		expect(await answer!.text()).toBe('the copy of /manifest.webmanifest');
		expect(w.server.asked).toEqual([]);
	});
});

describe('what was kept', () => {
	it('carries when it was kept', async () => {
		const w = world(() => ok({ title: 'x' }));
		await w.call('get_recipe', { branch_id: 'b_1' });
		const kept = w.stores
			.get(READS_CACHE)!
			.get(readKey(ORIGIN, 'get_recipe', { branch_id: 'b_1' }));
		expect(Number(kept?.headers.get(KEPT_HEADER))).toBeGreaterThan(0);
	});

	it('includes a Photograph, kept for good once seen', async () => {
		const w = world(() => ({ body: 'webp' }));
		const ask = () =>
			w.worker.handle(new Request(`${ORIGIN}/api/photographs/p_1/page`), () => undefined);
		await ask();
		await ask();
		expect(w.server.asked).toEqual(['/api/photographs/p_1/page']);
	});

	it('never includes an original, only the Display Copies a screen shows', () => {
		const w = world(() => ({ body: 'webp' }));
		expect(
			w.worker.handle(new Request(`${ORIGIN}/api/photographs/p_1`), () => undefined),
		).toBeUndefined();
		expect(
			w.worker.handle(new Request(`${ORIGIN}/api/photographs/p_1/print`), () => undefined),
		).toBeUndefined();
	});

	it('leaves another origin’s requests to the browser', () => {
		const w = world(() => ok({}));
		expect(w.worker.handle(new Request('https://example.com/x'), () => undefined)).toBe(undefined);
	});
});

describe('a copy the library knows is behind (#838)', () => {
	it("is asked of the server first, and the server's answer kept in its place", async () => {
		let title = 'Tarte Tatin';
		const w = world(() => ok({ title }));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await w.call('get_thread', { branch_id: 'b_1' });
		await w.call('get_recipe', { branch_id: 'b_2' });
		await w.settle();

		title = 'Tarte Tatin, more butter';
		await markBehind('b_1', { storage: w.caches });
		// Read again at once: a copy only marked owing would be answered from
		// the phone, so the library would keep the copy it meant to replace.
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({ title });
		expect((await w.call('get_thread', { branch_id: 'b_1' })).result).toEqual({ title });
		// Another recipe's copy is not behind, and is answered from the phone.
		expect((await w.call('get_recipe', { branch_id: 'b_2' })).result).toEqual({
			title: 'Tarte Tatin',
		});
		expect(w.server.asked).toHaveLength(5);
		// The new copy carries no mark: the next ask is phone-first again.
		await w.call('get_recipe', { branch_id: 'b_1' });
		expect(w.server.asked).toHaveLength(5);
	});

	it('still answers with no network, the copy being the only one', async () => {
		let reachable = true;
		const w = world(() => (reachable ? ok({ title: 'Tarte Tatin' }) : 'unreachable'));
		await w.call('get_recipe', { branch_id: 'b_1' });
		await markBehind('b_1', { storage: w.caches });
		reachable = false;
		expect((await w.call('get_recipe', { branch_id: 'b_1' })).result).toEqual({
			title: 'Tarte Tatin',
		});
	});
});

describe('an upgrade (#838)', () => {
	it('empties the kept reads and notes when, so the library knows to fill again', async () => {
		const w = world(() => ok({ title: 'Tarte Tatin' }));
		await w.call('get_recipe', { branch_id: 'b_1' });
		expect(await readsEmptiedAt(w.caches)).toBeUndefined();

		await emptyKeptReads(w.caches, 5_000);
		expect(w.stores.has(READS_CACHE)).toBe(false);
		expect(await readsEmptiedAt(w.caches)).toBe(5_000);
	});
});

describe('a recipe the server says is not there (#537)', () => {
	it('is no longer kept, nor its other reads, nor pictures only it showed', async () => {
		let deleted = false;
		const w = world((path, input) => {
			const branch = (input as { branch_id?: string } | undefined)?.branch_id;
			if (deleted && branch === 'b_gone') {
				return { status: 404, body: { ok: false, error: { kind: 'not_found' } } };
			}
			if (path.endsWith('get_recipe')) {
				return ok({ branch_id: branch, main_photo: branch === 'b_gone' ? 'p_only' : 'p_shared' });
			}
			if (path.endsWith('list_attempts')) return ok({ photographs: ['p_shared'] });
			return ok({ branch_id: branch, note: 'p_shared' });
		});
		await w.call('get_recipe', { branch_id: 'b_gone' });
		await w.call('get_thread', { branch_id: 'b_gone' });
		await w.call('get_recipe', { branch_id: 'b_kept' });
		await w.call('list_attempts');
		for (const id of ['p_only', 'p_shared']) {
			await w.worker.handle(new Request(`${ORIGIN}/api/photographs/${id}/card`), () => undefined);
		}
		await w.settle();
		expect(w.stores.get(READS_CACHE)?.size).toBe(4);

		deleted = true;
		w.later();
		// Answered from the phone once, then told it has gone…
		expect((await w.call('get_recipe', { branch_id: 'b_gone' })).ok).toBe(true);
		await w.settle();
		expect(w.announced).toContain('get_recipe');
		expect(w.gone).toEqual(['b_gone']);
		// …so it is not read from the phone again, online or off.
		const kept = [...(w.stores.get(READS_CACHE)?.keys() ?? [])];
		expect(kept.some((key) => key.includes('b_gone'))).toBe(false);
		expect(kept).toHaveLength(2);
		expect([...(w.stores.get(PHOTOGRAPHS_CACHE)?.keys() ?? [])]).toEqual([
			`${ORIGIN}/api/photographs/p_shared/card`,
		]);
		expect((await w.call('get_recipe', { branch_id: 'b_gone' })).ok).toBe(false);
	});
});

describe('a phone with no storage left (#986)', () => {
	const recipe = { branch_id: 'b_1' };
	const everything = () => true;

	/** A Kamosu holding one amount, which `set_reading` changes, on a phone of its own. */
	function kitchen(script: (path: string) => Answer | undefined = () => undefined) {
		const kamosu = { amount: '200 g', reachable: true };
		const w = world((path) => {
			if (!kamosu.reachable) return 'unreachable';
			if (path.endsWith('set_reading')) {
				kamosu.amount = '250 g';
				return ok({});
			}
			return script(path) ?? ok({ amount: kamosu.amount });
		});
		return { ...w, kamosu };
	}
	const get = (w: ReturnType<typeof world>, path: string) =>
		w.worker.handle(new Request(`${ORIGIN}${path}`), () => undefined)!;

	it('hands over the answer to a write', async () => {
		const w = kitchen();
		w.phone.refuses = everything;
		expect((await w.call('set_reading', recipe)).ok).toBe(true);
		expect((await w.call('note_recipe_opened', recipe)).ok).toBe(true);
	});

	it('hands over a read it cannot keep', async () => {
		const w = kitchen();
		w.phone.refuses = everything;
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '200 g' });
		expect(w.unkept).toEqual([]);
	});

	it('hands over a photograph, a shared recipe and an asset it cannot keep', async () => {
		const w = world(() => ({ body: 'bytes' }));
		w.phone.refuses = everything;
		for (const path of ['/api/photographs/p_1/card', '/s/abc', '/assets/app.css']) {
			expect(await (await get(w, path)).json()).toBe('bytes');
		}
	});

	it('hands over what Kamosu answers where not even a cache opens', async () => {
		const w = kitchen((path) => (path.startsWith('/auth/') ? ok({}) : undefined));
		await w.worker.handle(
			new Request(`${ORIGIN}/auth/login`, { method: 'POST', body: '{}' }),
			() => undefined,
		);
		w.caches.open = async () => {
			throw new DOMException('Unexpected internal error.', 'UnknownError');
		};
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '200 g' });
		expect((await w.call('set_reading', recipe)).ok).toBe(true);
		expect((await get(w, '/api/photographs/p_1/card')).status).toBe(200);
		expect((await get(w, '/assets/app.css')).status).toBe(200);
	});

	it('drops a copy changed elsewhere, and tells the page', async () => {
		const w = kitchen();
		await w.call('get_recipe', recipe);
		w.phone.refuses = everything;
		w.kamosu.amount = '300 g';
		w.later();
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '200 g' });
		await w.settle();
		expect(w.announced).toEqual(['get_recipe']);
		expect(w.unkept).toEqual(['b_1']);
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '300 g' });
		w.kamosu.reachable = false;
		await expect(w.call('get_recipe', recipe)).rejects.toThrow();
	});

	it('makes way for the new copy with the old one, where that is room enough', async () => {
		const w = kitchen();
		await w.call('get_recipe', recipe);
		w.phone.refuses = (cache) => (w.stores.get(cache)?.size ?? 0) > 0;
		w.kamosu.amount = '300 g';
		w.later();
		await w.call('get_recipe', recipe);
		await w.settle();
		w.kamosu.reachable = false;
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '300 g' });
		expect(w.unkept).toEqual([]);
	});

	it('leaves a copy that is still right, which answers with no network', async () => {
		const w = kitchen();
		await w.call('get_recipe', recipe);
		await w.call('get_shopping_list');
		await get(w, '/assets/app.css');
		w.phone.refuses = everything;
		w.later();
		await w.call('get_recipe', recipe);
		await w.call('get_shopping_list');
		await get(w, '/assets/app.css');
		await w.settle();
		w.kamosu.reachable = false;
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '200 g' });
		expect((await w.call('get_shopping_list')).result).toEqual({ amount: '200 g' });
		expect((await get(w, '/assets/app.css')).status).toBe(200);
		expect(w.unkept).toEqual([]);
	});

	it('never drops a newer copy for an older answer that lands after it', async () => {
		const first = heldBack<Answer>();
		let asks = 0;
		let reachable = true;
		const w = world(() => {
			if (!reachable) return 'unreachable';
			asks += 1;
			return asks === 1 ? first.answer : ok({ amount: '300 g' });
		});
		const slow = w.call('get_recipe', recipe);
		await vi.waitFor(() => expect(asks).toBe(1));
		await w.call('get_recipe', recipe);
		w.phone.refuses = everything;
		first.release(ok({ amount: '200 g' }));
		await slow;
		reachable = false;
		expect((await w.call('get_recipe', recipe)).result).toEqual({ amount: '300 g' });
	});

	it('shows a worker started since no copy from before a write it could not note', async () => {
		const w = kitchen();
		await w.call('get_recipe', recipe);
		await w.call('get_recipe', { branch_id: 'b_2' });
		w.phone.refuses = everything;
		await w.call('set_reading', recipe);
		const started = w.restarted();
		expect((await started.call('get_recipe', recipe)).result).toEqual({ amount: '250 g' });
		// The other copies are still there for when there is no network.
		w.kamosu.reachable = false;
		expect((await started.call('get_recipe', { branch_id: 'b_2' })).result).toEqual({
			amount: '200 g',
		});
	});

	it('still answers from the phone first in a worker started since nothing was written', async () => {
		const w = kitchen();
		await w.call('get_recipe', recipe);
		w.kamosu.amount = '300 g';
		expect((await w.restarted().call('get_recipe', recipe)).result).toEqual({ amount: '200 g' });
	});

	it('refreshes Home behind after a recipe is opened, though the copy takes no mark', async () => {
		let opened: string[] = [];
		const w = kitchen((path) => (path.endsWith('home_shelves') ? ok({ opened }) : undefined));
		await w.call('home_shelves');
		w.phone.refuses = everything;
		await w.call('note_recipe_opened', recipe);
		opened = ['b_1'];
		await w.call('home_shelves');
		await w.settle();
		expect((await w.call('home_shelves')).result).toEqual({ opened: ['b_1'] });
	});

	it('gives out no place twice when the count of workers takes no note', async () => {
		const w = kitchen();
		const ask = async (from: ReturnType<typeof world>, operation: string, seen = 0) =>
			(await from.worker.handle(
				new Request(`${ORIGIN}/api/op/${operation}`, {
					method: 'POST',
					body: JSON.stringify(recipe),
					headers: seen ? { [ASKED_HEADER]: String(seen) } : {},
				}),
				() => undefined,
			))!;
		const place = (response: Response, header: string) => Number(response.headers.get(header));

		await w.call('get_recipe', { branch_id: 'b_2' });
		w.phone.refuses = (cache) => cache === COUNT_CACHE;
		const uncounted = w.restarted();
		await uncounted.call('get_recipe', recipe);
		w.kamosu.reachable = false;
		const kept = place(await ask(uncounted, 'get_recipe'), ASKED_HEADER);
		w.kamosu.reachable = true;
		// One started since goes on above every copy that one kept…
		const sent = await ask(uncounted.restarted(), 'set_reading');
		expect(place(sent, ASKED_HEADER)).toBeGreaterThan(kept);
		// …and above what an open page heard, with nothing kept to go by.
		const saved = place(sent, SAVED_HEADER);
		w.stores.clear();
		const next = await ask(w.restarted(), 'set_reading', saved);
		expect(place(next, ASKED_HEADER)).toBeGreaterThan(saved);
	});

	it('tells the page of a copy the browser itself let go of', async () => {
		// A full disk: the refused `put` takes the old copy with it.
		const w = kitchen();
		await w.call('get_recipe', recipe);
		w.phone.refuses = (cache, url) => {
			w.stores.get(cache)?.delete(url);
			return true;
		};
		w.later();
		await w.call('get_recipe', recipe);
		await w.settle();
		expect(w.unkept).toEqual(['b_1']);
	});

	it('gives each of several things asked at once a place of its own', async () => {
		const w = world(() => ok({}));
		const places = await Promise.all(
			['set_as_cooked', 'set_as_cooked', 'set_as_cooked'].map(async (write) => {
				const request = new Request(`${ORIGIN}/api/op/${write}`, { method: 'POST', body: '{}' });
				return (await w.worker.handle(request, () => undefined))!.headers.get(ASKED_HEADER);
			}),
		);
		expect(new Set(places).size).toBe(3);
	});

	it('leaves no old asset beside the new app when its replacement is refused', async () => {
		let sheet = 'old';
		let reachable = true;
		const w = world(() => (reachable ? { body: sheet } : 'unreachable'));
		await get(w, '/assets/app.css');
		sheet = 'new';
		w.phone.refuses = everything;
		await get(w, '/assets/app.css');
		await vi.waitFor(() => expect(w.stores.get(ASSETS_CACHE)?.size).toBe(0));
		expect(await (await get(w, '/assets/app.css')).json()).toBe('new');
		reachable = false;
		await expect(get(w, '/assets/app.css')).rejects.toThrow();
	});

	it('empties the kept reads at an update that cannot note it, and notes it in their room', async () => {
		const w = kitchen();
		await w.call('get_recipe', recipe);
		w.phone.refuses = () => w.stores.has(READS_CACHE);
		await emptyKeptReads(w.caches, 5_000);
		expect(w.stores.has(READS_CACHE)).toBe(false);
		expect(await readsEmptiedAt(w.caches)).toBe(5_000);

		await w.call('get_recipe', recipe);
		w.phone.refuses = everything;
		await emptyKeptReads(w.caches, 6_000);
		expect(w.stores.has(READS_CACHE)).toBe(false);
	});

	it('leaves nothing of one person for the next where the disk itself is full', async () => {
		const w = kitchen((path) => (path.startsWith('/auth/') ? ok({}) : undefined));
		await w.call('get_recipe', recipe);
		await get(w, '/api/photographs/p_1/card');
		w.phone.diskFull = true;
		const signedIn = await w.worker.handle(
			new Request(`${ORIGIN}/auth/login`, { method: 'POST', body: '{}' }),
			() => undefined,
		);
		expect(signedIn!.status).toBe(200);
		expect(w.stores.get(READS_CACHE)?.size ?? 0).toBe(0);
		expect(w.stores.get(PHOTOGRAPHS_CACHE)?.size ?? 0).toBe(0);
	});

	it('tells every page when the shelf goes and cannot be kept anew', async () => {
		let recipes = ['b_1'];
		const w = world(() => ok({ recipes }));
		await w.call('search_recipes');
		recipes = ['b_1', 'b_2'];
		w.phone.refuses = everything;
		w.later();
		await w.call('search_recipes');
		await w.settle();
		expect(w.unkept).toEqual([undefined]);
	});

	describe('filling the library', () => {
		beforeEach(() => {
			localStorage.clear();
			localStorage.setItem('kamosu.signed-in-as', 'p_1');
		});
		afterEach(() => vi.unstubAllGlobals());

		it.each([
			['no storage at all', () => true, 'full'],
			[
				'none for the last thing read',
				(_: string, url: string) => url.includes('get_thread'),
				'full',
			],
			['storage enough', () => false, 'done'],
		])('with %s ends as it went', async (_, refuses, ended) => {
			const shared = { ...fakeCaches(location.origin), clock: { at: 1000 } };
			shared.phone.refuses = refuses;
			const recipes = [{ branch_id: 'b_1', main_photo: null, read_mark: 'm_1', branches: [] }];
			const answers = { recipes, versions: [], branches: [], read_mark: 'm_1' };
			const w = world(() => ok(answers), shared, {}, location.origin);
			vi.stubGlobal('caches', w.caches);
			const library = new Library(clientThrough(w.worker));
			expect(await library.bringUpToDate()).toBe(ended);
			expect(library.full).toBe(ended === 'full');
			expect(library.filledAt !== undefined).toBe(ended === 'done');
		});

		it('is not all here without a comparison the phone had no storage left for', async () => {
			const shared = { ...fakeCaches(location.origin), clock: { at: 1000 } };
			const recipes = [{ branch_id: 'b_1', main_photo: null, read_mark: 'm_1', branches: [] }];
			const versions = ['b_1', 'b_2'].map((branch_id) => ({
				branch_id,
				version_id: 'v_1',
				content: {},
			}));
			const branches = [
				{ branch_id: 'b_1', mine: true, arrived: false, name: null },
				{ branch_id: 'b_2', mine: false, arrived: false, name: null },
			];
			const answers = { recipes, versions, branches, read_mark: 'm_1' };
			const w = world(() => ok(answers), shared, {}, location.origin);
			vi.stubGlobal('caches', w.caches);
			const library = new Library(clientThrough(w.worker));
			expect(await library.bringUpToDate()).toBe('done');

			for (const [key] of [...w.stores.get(READS_CACHE)!]) {
				if (key.includes('divergence')) w.stores.get(READS_CACHE)!.delete(key);
			}
			w.phone.refuses = (_, url) => url.includes('divergence');
			expect(await library.bringUpToDate()).toBe('full');
			expect(library.filledAt).toBeUndefined();
		});

		it('is not all here either where the network went before storage was found short', async () => {
			const shared = { ...fakeCaches(location.origin), clock: { at: 1000 } };
			const recipes = ['b_1', 'b_2'].map((branch_id) => ({
				branch_id,
				main_photo: null,
				read_mark: 'm_1',
				branches: [],
			}));
			const answers = { recipes, versions: [], branches: [], read_mark: 'm_1' };
			const thread = heldBack<Answer>();
			let failing = false;
			const w = world(
				async (path, input) => {
					if (failing && path.endsWith('get_thread')) {
						return (input as { branch_id: string }).branch_id === 'b_1'
							? 'unreachable'
							: thread.answer;
					}
					return ok(answers);
				},
				shared,
				{},
				location.origin,
			);
			vi.stubGlobal('caches', w.caches);
			const library = new Library(clientThrough(w.worker));
			expect(await library.bringUpToDate()).toBe('done');

			failing = true;
			for (const key of [...w.stores.get(READS_CACHE)!.keys()]) {
				if (key.includes('get_thread')) w.stores.get(READS_CACHE)!.delete(key);
			}
			w.phone.refuses = (_, url) => url.includes('get_thread');
			const ended = library.bringUpToDate();
			await vi.waitFor(() =>
				expect(w.server.asked.slice(-2).every((path) => path.endsWith('get_thread'))).toBe(true),
			);
			await new Promise((resolve) => setTimeout(resolve, 20));
			thread.release(ok(answers));
			expect(await ended).toBe('unreached');
			expect(library.filledAt).toBeUndefined();
		});

		it('says the Session ended, not that storage did, when somebody signs out meanwhile', async () => {
			const shared = { ...fakeCaches(location.origin), clock: { at: 1000 } };
			let signedIn = true;
			const thread = heldBack<Answer>();
			const recipes = [{ branch_id: 'b_1', main_photo: null, read_mark: 'm_1', branches: [] }];
			const answers = ok({ recipes, versions: [], branches: [], read_mark: 'm_1' });
			const w = world(
				(path) => {
					if (path.endsWith('revoke_session')) {
						signedIn = false;
						return ok({ current: true });
					}
					if (!signedIn) return sessionEnded;
					return path.endsWith('get_thread') ? thread.answer : answers;
				},
				shared,
				{},
				location.origin,
			);
			vi.stubGlobal('caches', w.caches);
			// An earlier upgrade left its note, which a sign-out takes with it.
			await emptyKeptReads(w.caches, 500);
			const filling = new Library(clientThrough(w.worker)).bringUpToDate();
			await vi.waitFor(() => expect(w.server.asked.at(-1)).toMatch(/get_thread$/));
			await w.call('revoke_session', { session_id: 's_1' });
			// Read for a Session that has ended, into a cache already emptied.
			thread.release(answers);
			expect(await filling).toBe('signed-out');
		});
	});
});

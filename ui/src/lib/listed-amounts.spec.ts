/**
 * Amounts written late, beside a send of the Meal Plan the phone holds or whose
 * answer was lost (#975): the real outbox, over a Shopping List kept in memory.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	KamosuClient,
	OperationName,
	SendToShoppingListOutput,
	ShoppingBasisOutput,
} from '#lib/api/catalogue.js';
import { createClient, OperationError } from '#lib/api/client.js';
import type { Wanted } from '#lib/how-much.js';
import { Outbox, type Kept } from '#lib/offline/outbox.js';

const servings = (amount: number): Wanted => ({ amount: String(amount), noun: 'servings' });
const written_yield = { amount: '4', noun: 'servings' };
const yield_nouns = { one: 'serving', many: 'servings' };

let recipes = 0;

/** What Kamosu knows of its own presses, which goes when it is closed. */
let amounts: typeof import('./listed-amounts');
async function openKamosu() {
	vi.resetModules();
	amounts = await import('./listed-amounts');
}
beforeEach(openKamosu);

/** A recipe for four, with `on` servings of it on the list, or none of it. */
function phone(on: number | undefined) {
	const branch_id = `b_${(recipes += 1)}`;
	let connected = true;
	let loseNext: OperationName | undefined;
	let refuseSend = false;
	let kept: Kept | undefined;
	let minted = 0;
	let clock = Date.parse('2026-12-25T12:00:00.000Z');
	/** The planned meals not sent yet, four servings each. */
	let planned = 1;
	/** What each send added, by its id, as the Core keeps it. */
	const sends = new Map<string, { was_on_list: boolean; answer: SendToShoppingListOutput }>();

	const list = () => ({
		chosen:
			on === undefined
				? []
				: [
						{
							branch_id,
							title: 'Chili',
							gone: false,
							shopping_yield: servings(on),
							written_yield,
							yield_nouns,
						},
					],
		rows: [],
	});
	const send = (id: string): SendToShoppingListOutput => {
		const before = sends.get(id);
		if (before) return { ...before.answer, shopping_list: list() };
		const nothing = { skipped: [], planned_meals: [], outcome: 'sent' as const };
		if (planned === 0) return { ...nothing, sent: [], already_sent: [], shopping_list: list() };
		const was_on_list = on !== undefined;
		on = (on ?? 0) + 4 * planned;
		const added = {
			branch_id,
			title: 'Chili',
			added_factor: planned,
			raised: false,
			planned_meals: [],
			was_on_list,
			shopping_yield: servings(on),
			written_yield,
			yield_nouns,
		};
		planned = 0;
		const answer = { ...nothing, sent: [added], already_sent: [], shopping_list: list() };
		if (id) sends.set(id, { was_on_list, answer });
		return answer;
	};
	/** What the sends a write names added, and whether it may be made beside them. */
	const named = ({ before_sends, listed_before }: Record<string, unknown>) => {
		const those = ((before_sends ?? []) as string[]).flatMap((id) => sends.get(id) ?? []);
		return {
			servings: those.reduce((sum, each) => sum + 4 * each.answer.sent[0].added_factor, 0),
			allowed:
				listed_before === undefined ||
				listed_before === (on !== undefined && those.every((each) => each.was_on_list)),
		};
	};
	const amount = (input: Record<string, unknown>) =>
		Number((input.shopping_yield as Wanted)?.amount ?? 4);
	const kamosuDoes = (operation: OperationName, input: Record<string, unknown>): unknown => {
		const sent = named(input);
		switch (operation) {
			case 'get_shopping_list':
				return list();
			case 'set_shopping_yield':
				if (on !== undefined && sent.allowed) on = amount(input) + sent.servings;
				return list();
			case 'add_to_shopping_list':
				if (sent.allowed) on = amount(input) + sent.servings;
				return list();
			case 'remove_from_shopping_list':
				on = undefined;
				return list();
			case 'send_to_shopping_list':
				return send(input.send_id as string);
			case 'shopping_basis':
				return {
					branch_id,
					read_mark: 'm_1',
					title: 'Chili',
					written_yield,
					yield_nouns,
					lines: [],
				} satisfies ShoppingBasisOutput;
			case 'get_reading_preferences':
				return { reading_language: 'en', reading_measures: 'metric' };
			default:
				throw new Error(`${operation} is not part of this`);
		}
	};
	const lost = (operation: OperationName) =>
		new OperationError(operation, 'internal', 'Kamosu could not be reached.', { reached: false });
	/** The reads the phone kept, as its service worker does. */
	const reads = new Map<string, unknown>();
	const open = () =>
		new Outbox({
			inner: async (operation, input) => {
				const key = `${operation} ${JSON.stringify(input)}`;
				if (!connected) {
					if (reads.has(key)) return structuredClone(reads.get(key));
					throw lost(operation);
				}
				if (refuseSend && operation === 'send_to_shopping_list') {
					refuseSend = false;
					throw new OperationError(operation, 'bad_request', 'No.');
				}
				const answer = structuredClone(
					kamosuDoes(operation, (input ?? {}) as Record<string, unknown>),
				);
				if (loseNext === operation) {
					loseNext = undefined;
					connected = false;
					throw lost(operation);
				}
				reads.set(key, answer);
				return answer;
			},
			storage: {
				load: () => structuredClone(kept),
				save: (value) => (kept = structuredClone(value)),
			},
			pictures: { keep: async () => {}, read: async () => undefined, forget: async () => {} },
			upload: async () => '',
			now: () => new Date((clock += 1000)),
			mint: () => (minted += 1).toString(16).padStart(16, '0'),
			landed: (answer, id) => amounts.noteLandedSend(id, answer),
		});
	let outbox = open();
	const kamosu: KamosuClient = createClient((operation, input) =>
		outbox.transport(operation, input),
	);

	return {
		branch_id,
		holds: () => on,
		queue: () => kept?.queue.map((each) => each.operation) ?? [],
		/** The phone keeps the list as it stands, and the recipe's lines. */
		read: async () => {
			await outbox.transport('shopping_basis', { branch_id });
			return kamosu.getShoppingList({});
		},
		/** Kamosu answers the next send with a refusal. */
		refuseTheNextSend: () => (refuseSend = true),
		goOffline: () => (connected = false),
		/** The next of these reaches Kamosu, and the connection goes before its answer. */
		loseTheAnswerTo: (operation: OperationName) => (loseNext = operation),
		reconnect: async () => {
			connected = true;
			await outbox.flush();
		},
		/** Kamosu closed and opened again: only what the phone kept is left. */
		reopen: async () => {
			await openKamosu();
			outbox = open();
			amounts.noteHeldSends(outbox.heldSends());
		},
		planAnother: () => (planned += 1),
		sendThePlan: () => {
			const send_id = `ss_${(recipes * 1000 + (minted += 1)).toString(16).padStart(16, '0')}`;
			return amounts.noteSend(
				kamosu.sendToShoppingList({ days: ['2026-12-26'], send_id }),
				send_id,
			);
		},
		takeOff: () => amounts.noteTakenOff([branch_id], kamosu.removeFromShoppingList({ branch_id })),
		/** An amount pressed now. Answers its write, for when its read has come. */
		choose: (amount: number) => {
			const place = amounts.nextInOrder();
			return () =>
				amounts.setUnlessNewer(branch_id, place, servings(amount), (shopping_yield, beside) =>
					kamosu.setShoppingYield({
						branch_id,
						shopping_yield,
						...beside,
					}),
				);
		},
		/** The Shopping list button pressed now, its read of the list held back. */
		pressTheButton: (amount: number) => {
			let answer: (on: boolean) => void = () => {};
			const listRead = new Promise<boolean>((resolve) => (answer = resolve));
			const pressed = amounts.putOnTheList(branch_id, servings(amount), {
				openedAt: amounts.nextInOrder(),
				onIt: () => listRead,
				write: (shopping_yield, beside) =>
					kamosu.addToShoppingList({
						branch_id,
						...(shopping_yield ? { shopping_yield } : {}),
						...beside,
					}),
			});
			return async (says: boolean) => {
				answer(says);
				return pressed;
			};
		},
	};
}

type Phone = ReturnType<typeof phone>;

/** The two ways the phone ends up holding a send. */
const held: [string, (at: Phone) => void][] = [
	['never left the phone', (at) => at.goOffline()],
	['reached Kamosu and lost its answer', (at) => at.loseTheAnswerTo('send_to_shopping_list')],
];

describe.each(held)('beside a planned meal whose send %s (#975)', (_, cut) => {
	it('counts both, the amount written while the phone holds the send', async () => {
		const at = phone(8);
		await at.read();
		const twelveIsRead = at.choose(12);
		cut(at);
		expect((await at.sendThePlan()).outcome).toBe('waiting');
		await twelveIsRead();
		await at.reconnect();
		expect(at.holds()).toBe(16);
		expect(at.queue()).toEqual([]);
	});

	it('counts both, the amount written once the send has landed', async () => {
		const at = phone(8);
		await at.read();
		const twelveIsRead = at.choose(12);
		cut(at);
		await at.sendThePlan();
		await at.reconnect();
		expect(at.holds()).toBe(12);
		await twelveIsRead();
		expect(at.holds()).toBe(16);
	});

	it('counts every send held since the amount', async () => {
		const at = phone(8);
		await at.read();
		const twelveIsRead = at.choose(12);
		cut(at);
		await at.sendThePlan();
		at.planAnother();
		await at.sendThePlan();
		await twelveIsRead();
		await at.reconnect();
		expect(at.holds()).toBe(20);
	});

	it('keeps the amount when Kamosu is closed before the connection is back', async () => {
		const at = phone(8);
		await at.read();
		const twelveIsRead = at.choose(12);
		cut(at);
		await at.sendThePlan();
		await twelveIsRead();
		expect(at.queue()).toEqual(['send_to_shopping_list', 'set_shopping_yield']);
		await at.reopen();
		await at.reconnect();
		expect(at.holds()).toBe(16);
	});

	it('counts both beside a recipe added late, closed before the connection is back', async () => {
		const at = phone(undefined);
		await at.read();
		const theListIsRead = at.pressTheButton(8);
		cut(at);
		await at.sendThePlan();
		expect((await theListIsRead(false)).kind).toBe('added');
		expect(at.queue()).toEqual(['send_to_shopping_list', 'add_to_shopping_list']);
		await at.reopen();
		await at.reconnect();
		expect(at.holds()).toBe(12);
	});

	it('counts an add and an amount chosen after it, both written late', async () => {
		const at = phone(undefined);
		await at.read();
		const theListIsRead = at.pressTheButton(4);
		const twelveIsRead = at.choose(12);
		cut(at);
		await at.sendThePlan();
		await theListIsRead(false);
		await twelveIsRead();
		await at.reconnect();
		expect(at.holds()).toBe(16);
	});

	it('leaves a recipe taken off since at what was planned', async () => {
		const at = phone(8);
		await at.read();
		const twelveIsRead = at.choose(12);
		await at.takeOff();
		cut(at);
		await at.sendThePlan();
		await twelveIsRead();
		await at.reconnect();
		expect(at.holds()).toBe(4);
	});
});

describe('a recipe the list holds only for a send whose answer was lost (#975)', () => {
	it('still takes the add pressed before that send', async () => {
		const at = phone(undefined);
		await at.read();
		const theListIsRead = at.pressTheButton(8);
		at.loseTheAnswerTo('send_to_shopping_list');
		await at.sendThePlan();
		expect(at.holds()).toBe(4);
		await theListIsRead(true);
		await at.reconnect();
		expect(at.holds()).toBe(12);
	});

	it('takes no amount chosen while it was off the list', async () => {
		const at = phone(undefined);
		await at.read();
		const twelveIsRead = at.choose(12);
		at.loseTheAnswerTo('send_to_shopping_list');
		await at.sendThePlan();
		await twelveIsRead();
		await at.reconnect();
		expect(at.holds()).toBe(4);
	});
});

describe('presses beside more than one send (#975)', () => {
	it('counts an add beside a send that was answered and one that was not', async () => {
		const at = phone(undefined);
		await at.read();
		const theListIsRead = at.pressTheButton(8);
		await at.sendThePlan();
		at.planAnother();
		at.goOffline();
		await at.sendThePlan();
		expect((await theListIsRead(false)).kind).toBe('added');
		await at.reconnect();
		expect(at.holds()).toBe(16);
	});

	it('leaves the newer of two adds made before a send', async () => {
		const at = phone(undefined);
		await at.read();
		const theListIsRead = at.pressTheButton(4);
		const theListIsReadAgain = at.pressTheButton(8);
		at.goOffline();
		await at.sendThePlan();
		await theListIsRead(false);
		await theListIsReadAgain(false);
		await at.reconnect();
		expect(at.holds()).toBe(12);
	});

	it('takes an amount chosen after the button, the list read once the send had landed', async () => {
		const at = phone(undefined);
		await at.read();
		const theListIsRead = at.pressTheButton(8);
		const twelveIsRead = at.choose(12);
		at.loseTheAnswerTo('send_to_shopping_list');
		await at.sendThePlan();
		await theListIsRead(true);
		await twelveIsRead();
		await at.reconnect();
		expect(at.holds()).toBe(16);
	});

	it.each<[string, (at: Phone) => unknown]>([
		['is held', () => {}],
		['is held, Kamosu closed since', (at) => at.reopen()],
	])('leaves the meal of a send that %s, the button pressed after it', async (_, since) => {
		const at = phone(undefined);
		await at.read();
		at.goOffline();
		await at.sendThePlan();
		await since(at);
		// The phone's list does not hold it yet. Kamosu may leave the add
		// alone, and an Undo would take the meal off.
		expect((await at.pressTheButton(8)(false)).kind).toBe('already on it');
		await at.reconnect();
		expect(at.holds()).toBe(4);
	});

	it.each<[string, (at: Phone) => unknown]>([
		['', () => {}],
		[', Kamosu closed since', (at) => at.reopen()],
	])('leaves the meal of a send answered before the list was read again%s', async (_, since) => {
		const at = phone(undefined);
		await at.read();
		await at.sendThePlan();
		at.goOffline();
		await since(at);
		// The list as the phone kept it, from before the send.
		await at.pressTheButton(8)(false);
		await at.reconnect();
		expect(at.holds()).toBe(4);
	});

	it('leaves an earlier add and the meal sent since, the list not read again', async () => {
		const at = phone(undefined);
		await at.read();
		await at.pressTheButton(8)(false);
		await at.sendThePlan();
		at.goOffline();
		expect((await at.pressTheButton(4)(false)).kind).toBe('already on it');
		await at.reconnect();
		expect(at.holds()).toBe(12);
	});

	it('leaves both when they were answered only once the button was pressed', async () => {
		const at = phone(undefined);
		await at.read();
		const added = at.pressTheButton(8)(false);
		const sent = at.sendThePlan();
		const theListIsRead = at.pressTheButton(4);
		await Promise.all([added, sent]);
		at.goOffline();
		await theListIsRead(false);
		await at.reconnect();
		expect(at.holds()).toBe(12);
	});

	it('says a recipe was added once a held send was refused', async () => {
		const at = phone(undefined);
		await at.read();
		at.goOffline();
		await at.sendThePlan();
		at.refuseTheNextSend();
		await at.reconnect();
		expect(at.queue()).toEqual([]);
		expect((await at.pressTheButton(8)(false)).kind).toBe('added');
		expect(at.holds()).toBe(8);
	});

	it('knows of a send the phone holds as Kamosu opens', async () => {
		const send_id = 'ss_00000000000000aa';
		const waiting = { id: 'one', operation: 'send_to_shopping_list', input: { send_id } };
		localStorage.setItem('kamosu.outbox', JSON.stringify({ queue: [waiting] }));
		const { realOutbox } = await import('./offline/outbox');
		realOutbox();
		localStorage.removeItem('kamosu.outbox');
		const write = vi.fn(async () => ({ chosen: [], rows: [] }));
		const pressed = await amounts.putOnTheList('b_mine', servings(8), {
			openedAt: amounts.nextInOrder(),
			onIt: async () => false,
			write,
		});
		expect(pressed.kind).toBe('already on it');
	});

	it('knows nothing of a send once somebody else signs in', async () => {
		const at = phone(undefined);
		await at.read();
		at.goOffline();
		await at.sendThePlan();
		const { forgetEverythingHeld } = await import('./offline/outbox');
		await forgetEverythingHeld();
		expect((await at.pressTheButton(8)(false)).kind).toBe('added');
	});

	it('says a recipe off the list was added', async () => {
		const at = phone(undefined);
		await at.read();
		expect((await at.pressTheButton(8)(false)).kind).toBe('added');
		expect(at.holds()).toBe(8);
	});
});

describe('a recipe the list held before the send (#975)', () => {
	it('keeps its amount when its button was pressed before the send', async () => {
		const at = phone(8);
		await at.read();
		const theListIsRead = at.pressTheButton(4);
		at.goOffline();
		await at.sendThePlan();
		expect((await theListIsRead(true)).kind).toBe('already on it');
		expect((await at.read()).chosen[0].shopping_yield).toEqual(servings(8));
		await at.reconnect();
		await vi.waitFor(() => expect(at.holds()).toBe(12));
	});
});

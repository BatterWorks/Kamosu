/**
 * The amounts on the Shopping List, in the order they were pressed (#951, #964).
 *
 * The outbox hands one phone's writes to the server in the order they are made
 * (#833), but two are made late. An amount chosen on a recipe is written only
 * once the recipe has been read at it, and a recipe is added only once the list
 * has been read. On a slow connection the cook may by then have set another
 * amount, added the recipe again, sent a Planned Meal of it or taken it off. So
 * the order of the presses is kept here, across the screens of one open Kamosu,
 * and the list ends where it would have, had each been answered at once:
 *
 * - A late amount gives way to one set or added since, and to the recipe being
 *   taken off.
 * - A Planned Meal adds to what the list holds, so one sent since is added to
 *   the late amount, which would otherwise take its place.
 *
 * Only a late write waits, for those made before it that it has to know of.
 * Every other is made as it is pressed, and only noted here.
 *
 * A place in the order is counted, not timed: a time off the phone's clock is
 * wrong by as much as the clock is, and one moved onto the server's clock
 * (`sent_at`) by as long as the request took, which is what goes wrong on a
 * slow connection. A change made on another device is not seen here.
 *
 * What a send adds is not known while the phone holds it, whether it never left
 * or only its answer was lost (#975). A late write does not wait for that, since
 * closing Kamosu meanwhile would lose it: it goes at once, naming the sends
 * pressed after it, and Kamosu adds what each of them added. Where only such a
 * send can say whether the list held the recipe before, the write says what it
 * needs, and Kamosu decides.
 *
 * Every change noted here is what the Shopping screen shows, too, whichever
 * screen made it (`shown-list.svelte.ts`, #987).
 */

import type {
	GetShoppingListOutput,
	SendToShoppingListOutput,
	SetShoppingYieldInput,
} from '#lib/api/catalogue.js';
import { sendable, type Wanted, type Written } from '#lib/how-much.js';
import { addedTo } from '#lib/offline/shopping.js';
import { shownList } from '#lib/shown-list.svelte.js';

/** What every change to the list answers, but a send: the whole list. */
type List = GetShoppingListOutput;

let count = 0;

/** The next place in the order: greater than every one given before. */
export const nextInOrder = (): number => (count += 1);

/** What one send of the Meal Plan added to a recipe on the list. */
interface Send {
	place: number;
	/** How much of the recipe as written: 2 is twice it over. */
	factor: number;
	written: Written;
	/** It put the recipe on the list, which did not hold it. */
	putItOn: boolean;
}

/** What has happened to one recipe on the list, each a place in the order. */
interface History {
	/** The newest amount set or added. */
	set: number;
	/** The sends after that one. */
	sends: Send[];
	/** When the list was last known to hold it, 0 once taken off. */
	on: number;
	/** When it was last taken off. */
	off: number;
	/** When an amount last reached the list, 0 once taken off. */
	amountAt: number;
}

const histories = new Map<string, History>();
function historyOf(branchId: string): History {
	const history = histories.get(branchId) ?? { set: 0, sends: [], on: 0, off: 0, amountAt: 0 };
	histories.set(branchId, history);
	return history;
}

/** Whether a send since `place` put the recipe on the list. */
const putOnSince = (history: History, place: number): boolean =>
	history.sends.some((send) => send.putItOn && send.place > place);

// What is on its way, none of which ever fails: every amount set or added and
// every taking off, for each recipe; every send; and for each recipe, every
// press of its Shopping list button not yet done with.
const writes = new Map<string, Promise<unknown>>();
let sends: Promise<unknown> = Promise.resolve();
const presses = new Map<string, Promise<unknown>>();

/** Every send whose answer the phone does not have, by its id, and its place. */
const unanswered = new Map<string, number>();

/** Forget every press, for a new Session: none of it is theirs. */
export function forgetPresses(): void {
	histories.clear();
	writes.clear();
	presses.clear();
	unanswered.clear();
	sends = Promise.resolve();
	shownList.forget();
}

/** The unanswered sends that may have added to what the list holds of a recipe. */
const unansweredFor = (history: History) => [...unanswered].filter(([, at]) => at > history.off);
/** Those of them pressed since `place`, by id. */
const unansweredSince = (history: History, place: number): string[] =>
	unansweredFor(history)
		.filter(([, at]) => at > place)
		.map(([id]) => id);

/** `work` beside what was on its way before it. */
const beside = (before: Promise<unknown> | undefined, work: Promise<unknown>): Promise<unknown> =>
	Promise.all([before, work.catch(() => {})]);

/**
 * Note a write that sets a recipe's amount on the list, and its place in the
 * order: the newest, unless given. One that fails set nothing, and one Kamosu
 * may have left undone is not `sure`. `amount` is what the list will say, left
 * out where only Kamosu knows. Answers the write.
 */
export function noteAmount<T extends List>(
	branchId: string,
	write: Promise<T>,
	{
		amount,
		place = nextInOrder(),
		sure = true,
	}: { amount?: Wanted; place?: number; sure?: boolean } = {},
): Promise<T> {
	shownList.heard(write, amount === undefined ? undefined : { branchId, amount });
	const landed = write.then(() => {
		const history = historyOf(branchId);
		history.set = Math.max(history.set, place);
		history.sends = history.sends
			.filter((send) => send.place > history.set)
			.map((send) => ({ ...send, putItOn: false }));
		history.on = nextInOrder();
		if (sure) history.amountAt = history.on;
	});
	writes.set(branchId, beside(writes.get(branchId), landed));
	return write;
}

/** Note a write that types an item onto the list, or takes one off. */
export function noteItems(write: Promise<List>): void {
	shownList.heard(write);
}

/** Note a write that takes recipes off the list, and what was set on them with it. */
export function noteTakenOff<T extends List>(branchIds: string[], write: Promise<T>): Promise<T> {
	shownList.heard(write);
	const place = nextInOrder();
	for (const branchId of branchIds) {
		const landed = write.then(() =>
			histories.set(branchId, { set: 0, sends: [], on: 0, off: place, amountAt: 0 }),
		);
		writes.set(branchId, beside(writes.get(branchId), landed));
	}
	return write;
}

/**
 * Note a send of the Meal Plan, by the `send_id` it was made with. Its answer
 * says what it added to each recipe, or that the phone holds it: then
 * `noteLandedSend` hears it.
 */
export function noteSend(
	answer: Promise<SendToShoppingListOutput>,
	sendId: string,
): Promise<SendToShoppingListOutput> {
	unanswered.set(sendId, nextInOrder());
	// Held on the phone, it has changed nothing yet, and refused, the Plan says so.
	shownList.heard(
		answer.then(
			(answered) => (answered.outcome === 'waiting' ? undefined : answered.shopping_list),
			() => undefined,
		),
	);
	const landed = answer.then(
		(answered) => {
			if (answered.outcome !== 'waiting') noteLandedSend(sendId, answered);
		},
		() => unanswered.delete(sendId),
	);
	sends = beside(sends, landed);
	return answer;
}

/** Note the sends the phone still holds as Kamosu opens, each pressed before anything here. */
export function noteHeldSends(sendIds: string[]): void {
	for (const id of sendIds) unanswered.set(id, nextInOrder());
}

/** Note what a send came to, once Kamosu has answered it. Refused, it has no answer. */
export function noteLandedSend(sendId: string, answer?: SendToShoppingListOutput): void {
	const place = unanswered.get(sendId);
	if (place === undefined) return;
	unanswered.delete(sendId);
	for (const each of answer?.sent ?? []) added(each, place);
}

function added(each: SendToShoppingListOutput['sent'][number], place: number): void {
	const history = historyOf(each.branch_id);
	// Taken off since, and what this added with it.
	if (history.off > place) return;
	const send: Send = {
		place,
		factor: each.added_factor,
		written: each.written_yield,
		// An amount written since the press stands, whatever put the recipe on.
		putItOn: !each.was_on_list && history.amountAt < place,
	};
	// Off the list by then, what was sent before went with it.
	history.sends = send.putItOn ? [send] : [...history.sends, send];
	history.on = nextInOrder();
}

/** What a late write says of the unanswered sends beside it, empty where none matters. */
type BesideSends = Pick<SetShoppingYieldInput, 'before_sends' | 'listed_before'>;
type LateWrite<T> = (amount: Wanted, beside: BesideSends) => Promise<T> | undefined;

/**
 * Make a write that comes late, for what was pressed at `place`, unless
 * `overtaken` says something pressed since stands. `awaited` is what it has to
 * know of first: one still on its way may yet be refused. `write` is given the
 * amount with every answered send since `place` added to it, and what to tell
 * Kamosu of the unanswered ones. It may answer nothing, to leave the list alone.
 *
 * Nothing is waited for between the last look and the note, so of two that
 * waited on the same write, the second sees the first.
 */
async function writeLate<T extends List>(
	branchId: string,
	wanted: Wanted,
	late: {
		place: number;
		/** Where the amount stands once written, where that is not `place`. */
		notedAt?: number;
		awaited?: () => Promise<unknown> | undefined;
		overtaken: (history: History) => boolean;
		/** What the list must have held before the unanswered sends, where only they can say. */
		listedBefore: (history: History) => boolean | undefined;
		/** Whether the list holds the recipe once this is written, whatever it held. */
		putsItOn: boolean;
		write: LateWrite<T>;
	},
): Promise<T | undefined> {
	const { place, notedAt = place } = late;
	const onTheirWay = () => [sends, writes.get(branchId), late.awaited?.()];
	for (;;) {
		const before = onTheirWay();
		await Promise.all(before);
		const now = onTheirWay();
		if (now.every((each, at) => each === before[at])) break;
	}
	const history = historyOf(branchId);
	if (late.overtaken(history)) return undefined;
	const since = history.sends.filter((send) => send.place > place);
	const factor = since.reduce((sum, send) => sum + send.factor, 0);
	const last = since.at(-1);
	const before_sends = unansweredSince(history, place);
	const listed_before = late.listedBefore(history);
	const amount = last ? sendable(addedTo(wanted, last.written, factor), last.written) : wanted;
	const write = late.write(amount, {
		...(before_sends.length > 0 ? { before_sends } : {}),
		...(listed_before === undefined ? {} : { listed_before }),
	});
	const sure = late.putsItOn || listed_before === undefined;
	// Beside an unanswered send, only Kamosu knows what the list will say.
	const known = before_sends.length === 0 && listed_before === undefined;
	return (
		write && noteAmount(branchId, write, { place: notedAt, sure, ...(known ? { amount } : {}) })
	);
}

/**
 * Set the amount chosen at `place` on a recipe the list held, unless another
 * was set since, or the recipe was taken off. Where a send has put it on again,
 * the amount went when it was taken off, unless a press of its Shopping list
 * button not yet done with came before that send: then the send adds to it, and
 * the amount stands over it.
 */
export async function setUnlessNewer(
	branchId: string,
	place: number,
	wanted: Wanted,
	write: LateWrite<List>,
): Promise<void> {
	await writeLate(branchId, wanted, {
		place,
		awaited: () => (putOnSince(historyOf(branchId), place) ? presses.get(branchId) : undefined),
		overtaken: (history) =>
			history.set > place ||
			(history.off > place && history.on === 0) ||
			putOnSince(history, place),
		// One of those sends may be all that put it on, and the amount was not
		// for that, unless an amount has reached the list from here.
		listedBefore: (history) =>
			history.amountAt === 0 && unansweredSince(history, place).length > 0 ? true : undefined,
		putsItOn: false,
		write,
	});
}

/**
 * Whether an amount refused at `place` no longer matters: another was set or
 * added since, or the recipe was taken off (#993). The outbox sends one phone's
 * writes in turn, so what was pressed since is still on its way as this one is
 * refused, and is waited for.
 */
export async function overtakenSince(branchId: string, place: number): Promise<boolean> {
	let before: Promise<unknown> | undefined;
	while (writes.get(branchId) !== before) {
		before = writes.get(branchId);
		await before;
	}
	const history = historyOf(branchId);
	return history.set > place || history.off > place;
}

/** What a press of the Shopping list button came to. */
export type Pressed<T> =
	| { kind: 'added'; answer: T }
	/** The list held the recipe already, or may have, so there is nothing to undo (#834). */
	| { kind: 'already on it' }
	/** An amount set or added since stands, or the recipe was taken off since. */
	| { kind: 'overtaken' };

/**
 * Put a recipe on the list, as its button was pressed, at the amount on screen.
 * `onIt` reads whether the list holds it already.
 *
 * The amount on screen is noted at `openedAt`, when the recipe was opened: one
 * chosen on the page since, and still being read, comes after it.
 */
export function putOnTheList<T extends List>(
	branchId: string,
	wanted: Wanted,
	press: {
		openedAt: number;
		onIt: () => Promise<boolean>;
		write: LateWrite<T>;
	},
): Promise<Pressed<T>> {
	const place = nextInOrder();
	const work = (async (): Promise<Pressed<T>> => {
		// A send before the press may be what puts it on the list.
		await sends;
		const found = await press.onIt();
		await sends;
		// Where a send since the press put it on, the press still came first, and
		// the send adds to it. Where one unanswered may have, only Kamosu knows.
		const onItBefore = (history: History) =>
			found &&
			!putOnSince(history, place) &&
			(history.amountAt > 0 || unansweredSince(history, place).length === 0);
		// The list as read lacks what a send from before the press put on, where
		// the phone holds that send, or could only read the list it had kept.
		const sentBefore = (history: History) =>
			[
				...unansweredFor(history).map(([, at]) => at),
				...history.sends.map((send) => send.place),
			].some((at) => at < place);
		if (!onItBefore(historyOf(branchId))) {
			let mayBeLeft = false;
			const answer = await writeLate(branchId, wanted, {
				place,
				notedAt: press.openedAt,
				overtaken: (history) => onItBefore(history) || Math.max(history.set, history.off) > place,
				// The button adds a recipe that is off the list. What was read may
				// be from before a send, or show what one since put on, so Kamosu
				// is asked to look, unless an amount from here, no send after it, has
				// reached it since.
				listedBefore: (history) => {
					const putOnFromHere = history.amountAt > place && !sentBefore(history);
					if (putOnSince(history, place) || putOnFromHere) return undefined;
					mayBeLeft = found || sentBefore(history);
					return false;
				},
				putsItOn: true,
				write: press.write,
			});
			// Left as it was, Undo would take off what the list held (#834).
			if (answer !== undefined)
				return mayBeLeft ? { kind: 'already on it' } : { kind: 'added', answer };
			if (!onItBefore(historyOf(branchId))) return { kind: 'overtaken' };
		}
		historyOf(branchId).on = nextInOrder();
		return { kind: 'already on it' };
	})();
	presses.set(branchId, beside(presses.get(branchId), work));
	return work;
}

/**
 * Whether this Kamosu has put a recipe on the list, or found it there, since a
 * place in the order. What is on its way to do so is waited for.
 */
export async function onTheListSince(branchId: string, place: number): Promise<boolean> {
	const known = () => historyOf(branchId).on > place;
	if (known()) return true;
	await Promise.all([sends, presses.get(branchId)]);
	return known();
}

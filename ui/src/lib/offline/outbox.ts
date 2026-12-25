/**
 * What a phone with no network may still write, kept until it can be sent
 * (#77, ADR 0013).
 *
 * **Everything on an Attempt's side of Promotion works offline; nothing on the
 * recipe's side does.** Starting a cooking, moving through it, ticking,
 * writing down what you did differently, photographing it, finishing, rating
 * and noting it are facts about one person on one afternoon, and so is the
 * Shopping List (ADR 0024). This keeps exactly those writes when the server
 * cannot be reached, answers the screen as though they had landed, and sends
 * them in order once it can. Every other write still goes straight to the
 * server and nowhere else: an offline edit queue for a recipe would be a
 * merge, and Kamosu never merges.
 *
 * **Nothing here asks anybody anything when it sends.** Each write carries
 * when it was really made, and the server decides from that (`written_at`):
 * a move older than where the cook now stands changes nothing, and so does a
 * change to a Shopping List older than the list's last one. The last one to
 * move on wins, which is what those things already meant (ADR 0010, ADR 0024).
 * A cooking finished on another device is final: a move or a finish the
 * phone sends it afterwards changes nothing and fails nothing.
 *
 * **The screens do not know this exists.** It sits in the transport every
 * Operation already goes through, so a screen that advances a Step calls
 * `advanceAttempt` exactly as it always did and gets an Attempt back either
 * way. The only new things a screen asks of it are about photographs, because
 * a picture is bytes before it is an id.
 *
 * **What it keeps belongs to the Session that wrote it**, like everything else
 * the phone keeps (#76): a new Session begins with nothing held.
 */

import { CATALOGUE } from '#lib/api/catalogue.js';
import type {
	SetAsCookedInput,
	EmptyShoppingListInput,
	SendToShoppingListOutput,
	GetCurrentAttemptOutput,
	GetMealPlanOutput,
	GetRecipeOutput,
	GetReadingPreferencesOutput,
	GetShoppingListOutput,
	ListAttemptsOutput,
	OperationName,
	ShoppingBasisOutput,
	ShoppingListAsTextOutput,
	StartAttemptOutput,
} from '#lib/api/catalogue.js';
import { getContext, setContext } from 'svelte';
import { OperationError, httpTransport, type Transport } from '#lib/api/client.js';
import { realPhotographUpload } from '#lib/api/upload.js';
import { landedSend, noteReach, refreshed } from './device.svelte';
import { forgetPresses, noteHeldSends, noteLandedSend } from '#lib/listed-amounts.js';
import { asText, rows, yieldScale, type List, type Row } from './shopping';
import { emptyCache } from './storage';
import { mondayOf, type Day } from '#lib/plan-days.js';
import { cookedVersion } from '#lib/cooked-version.js';
import { asCookedToFit } from '#lib/longest.js';

/** The recipe a cooking sends as it was cooked. */
type CookedInput = NonNullable<SetAsCookedInput['as_cooked']>;

type Attempt = StartAttemptOutput;
type DiaryEntry = ListAttemptsOutput['attempts'][number];
type Input = Record<string, unknown>;

/** The writes on an Attempt's side of Promotion (ADR 0013). */
const ATTEMPT_WRITES = new Set<OperationName>([
	'start_attempt',
	'advance_attempt',
	'set_as_cooked',
	'finish_attempt',
	'edit_attempt',
	'delete_attempt',
]);

/** The Shopping List's writes, which ADR 0024 put on the same side. */
const SHOPPING_WRITES = new Set<OperationName>([
	'add_to_shopping_list',
	'remove_from_shopping_list',
	'set_shopping_yield',
	'add_loose_item',
	'remove_loose_item',
	'empty_shopping_list',
]);

/**
 * The Meal Plan's writes (#486, #487, ADR 0058): a Person's own, written with
 * the last device winning, as the Shopping List's are.
 */
const PLAN_WRITES = new Set<OperationName>([
	'plan_recipe',
	'plan_words',
	'set_planned_yield',
	'set_planned_words',
	'move_planned_meal',
	'remove_planned_meal',
]);

/**
 * Sending days of the plan to the Shopping List (#488): one write on the
 * list's clock that marks the plan too. With no network it is held and sent
 * later, and answers that it waits: nothing is added or marked until Kamosu
 * has it, because only Kamosu knows what the list holds by then.
 */
const SEND = 'send_to_shopping_list';

type Meal = GetMealPlanOutput['planned_meals'][number];

/** Where a meal planned with no network stands on its day, until the server says. */
const PLANNED_HERE = 1_000_000;

/** How many Planned Meals the phone remembers from its reads of the plan. */
const PLAN_SEEN_KEPT = 400;

/**
 * The writes that say when they were made — read off the Catalogue, which
 * declares `written_at` on exactly those (#77), so this cannot fall out of
 * step with what the server accepts. `start_attempt` says it as `started_at`.
 */
const SAYS_WHEN = new Set<OperationName>(
	CATALOGUE.filter(
		(declaration) =>
			'written_at' in ((declaration.input_schema as { properties?: object }).properties ?? {}),
	).map((declaration) => declaration.name as OperationName),
);

/** How many cookings that are over the phone remembers (`#settle`). */
const SETTLED_KEPT = 20;

/** A picture kept on the phone is named this until the server names it by its bytes. */
const KEPT_PICTURE = 'local:';

/**
 * Whether a cooking's picture is still only on this phone, under its kept
 * name. The server knows nothing by that name, so nothing can be done with it
 * there — promoting it to a recipe included (#110) — until it has been sent.
 */
export const onlyOnThisPhone = (photograph: string): boolean => photograph.startsWith(KEPT_PICTURE);

/** One write not yet sent, as it will be sent. */
interface Pending {
	/**
	 * Which write this is, so the one the server has just answered is the one
	 * taken out — not whatever happens to be first by then.
	 */
	id: string;
	operation: OperationName;
	input: Input;
	/** When it was made, which is what the server judges it by. */
	written_at: string;
	/**
	 * Sent once already, straight away, and held because no answer came. The
	 * server may have it all the same (#833).
	 */
	tried?: boolean;
	/** A start `#startAgain` added, for a cooking the server no longer held. */
	again?: boolean;
}

/**
 * A cooking as this phone last had it: one it wrote to offline, one the
 * server answered with, or one that is over — finished or thrown away — and
 * remembered only so a stale read cannot hand it back (`#settle`).
 */
interface Held {
	attempt: Attempt;
	/** What the diary calls it, for a cooking the server has never heard of. */
	recipe: DiaryEntry['recipe'];
	/** Thrown away, here or online. */
	gone?: boolean;
	/**
	 * Missing from a diary that held a cooking begun after it, so thrown away
	 * elsewhere (#833): when the newest cooking that diary held began. Not
	 * resumed with no network. A read naming it puts it back only if it holds
	 * a cooking begun later still, and a write's answer always does; a copy
	 * kept from before proves nothing either way.
	 */
	unheard?: string;
	/** Sent again as a cooking of its own once already (`#startAgain`). */
	again?: boolean;
}

/**
 * What the Version cooked says it makes, for the diary (#109), and its noun
 * for one and for many (#737), which a copy kept from before #705 has not.
 */
function makes(
	recipe: GetRecipeOutput,
	versionId: string,
): Pick<Held['recipe'], 'written_yield' | 'yield_nouns'> {
	const cooked = cookedVersion(recipe, versionId);
	return {
		written_yield: cooked?.content.yield ?? null,
		yield_nouns: cooked?.yield_nouns ?? null,
	};
}

/** Still going: neither finished nor thrown away. */
const live = (held: Held) => !held.gone && held.attempt.finished_at === null;

/** Everything this keeps, as one value, so it can be saved and read back whole. */
export interface Kept {
	queue: Pending[];
	/**
	 * Every cooking the phone knows, by id: what it answers for while writes
	 * wait, what it resumes when the network goes mid-cook, and what it will
	 * not resume because it is over.
	 */
	attempts: Record<string, Held>;
	/**
	 * The Shopping List as the phone has it, while changes to it are waiting.
	 * Null when nothing is: the list is then the server's.
	 */
	shopping: { chosen: List['chosen']; loose: { id: string; text: string }[] } | null;
	/**
	 * The Meal Plan's changes the phone holds, while they wait: each meal it
	 * planned or changed, and each it took off. Null when nothing is: the
	 * plan is then the server's. A read of the plan is answered from what the
	 * phone kept of it, with these laid over it.
	 */
	plan?: { changed: Record<string, Meal>; removed: string[] } | null;
	/**
	 * Every Planned Meal the phone has read, by id, so a change made with no
	 * network has the meal to change.
	 */
	planSeen?: Record<string, Meal>;
	/**
	 * A cooking started here that the server answered with another it already
	 * had In Progress (ADR 0010): everything written to the first goes to the
	 * second.
	 */
	renamed: Record<string, string>;
	/** A picture kept here, and the Photograph the server made of it. */
	photographs: Record<string, string>;
	/**
	 * By the phone's clock, no earlier than the date the server gave the last
	 * write that landed or may have, while more waits (#833). Nothing sent
	 * after it lands before it.
	 */
	landedBy?: string;
	/**
	 * The waiting write on its way to the server, while it is. Kept here
	 * rather than in memory so that another open tab, deleting a cooking
	 * whose start is being sent, sees it too.
	 */
	sending?: string;
}

const nothingKept = (): Kept => ({
	queue: [],
	attempts: {},
	shopping: null,
	renamed: {},
	photographs: {},
});

/** Where the queue is saved between visits. A test hands in its own. */
export interface Storage {
	load(): Kept | undefined;
	save(kept: Kept): void;
}

/** Where pictures wait for the server. A test hands in its own. */
export interface Pictures {
	keep(name: string, picture: Blob): Promise<void>;
	read(name: string): Promise<Blob | undefined>;
	forget(name: string): Promise<void>;
}

export interface World {
	/** The transport that actually reaches Kamosu — through the service worker, which answers reads from the phone. */
	inner: Transport;
	storage: Storage;
	pictures: Pictures;
	/** Send one picture's bytes, answering the id the server gives the Photograph it makes of them. */
	upload: (picture: Blob) => Promise<string>;
	now: () => Date;
	/** Sixteen lower-case hex digits, fresh each time: the shape Kamosu mints its own ids in. */
	mint: () => string;
	/**
	 * Whether the browser believes it has a network. A write that failed
	 * while it did may have reached the server and lost only its answer
	 * (#833); one that failed while it did not never left. Absent is yes.
	 */
	online?: () => boolean;
	/** Run the sending alone, across every open tab. */
	lock?: (work: () => Promise<void>) => Promise<void>;
	/** Tell the screens that these reads may now say something different. */
	told?: (operations: OperationName[]) => void;
	/**
	 * A send to the Shopping List held with no network has landed, and this is
	 * what Kamosu answered (#488), with the `send_id` it was made with (#975).
	 * Refused, it has no answer.
	 */
	landed?: (answer: SendToShoppingListOutput | undefined, sendId: string) => void;
}

/** What a screen may ask of it: about photographs, and what is still waiting. */
export interface Keeping {
	/** Whether this phone holds writes to this cooking that it has not sent yet. */
	holds(attemptId: string): boolean;
	/** Keep a picture on the phone. Answers the name to put on the cooking. */
	keepPhotograph(picture: Blob): Promise<string>;
	/** Where to draw one of a cooking's photographs from, whether or not it has reached the server. */
	photographSrc(id: string, size: 'card' | 'page'): Promise<string | undefined>;
	/**
	 * Send what is waiting now, and answer how many writes the server has still
	 * not taken. Asked before signing out, which would lose them (#380).
	 */
	sendWaiting(): Promise<number>;
}

/**
 * The refusal of a held write to a cooking thrown away after the write was
 * made (#833): it is dropped, and the cooking stays thrown away.
 */
const THROWN_AWAY_SINCE = 'thrown_away_since';

/** Whether a read of the diary holds a cooking begun after `moment`. */
const newerThan = (diary: Attempt[], moment: string): boolean =>
	diary.some((attempt) => attempt.created_at > moment);

/** When the newest cooking a read holds began. */
const newest = (diary: Attempt[]): string =>
	diary.reduce(
		(latest, attempt) => (attempt.created_at > latest ? attempt.created_at : latest),
		'',
	);

const isUnreached = (error: unknown): error is OperationError =>
	error instanceof OperationError && !error.reached;

export class Outbox implements Keeping {
	#world: World;
	#sending: Promise<void> | undefined;
	#again = false;
	/**
	 * Every change to what is kept, one after another. Holding a write reads
	 * the queue, may wait on the phone for a recipe or a list, and writes the
	 * queue back; two of those interleaved — two taps, or a tap and the sender
	 * finishing a write — would each write back a queue missing the other's
	 * change.
	 */
	#turn: Promise<unknown> = Promise.resolve();
	/** Writes being held right now, not yet in the queue a direct write checks. */
	#holding = 0;
	/**
	 * The last write sent straight to the server, until it is answered. A tap
	 * made meanwhile waits behind it, so one phone's writes reach the server
	 * in the order they were made (#833).
	 */
	#direct: Promise<void> = Promise.resolve();
	/** How many writes are waiting on `#direct` or answering it. */
	#unanswered = 0;
	/** Pictures drawn from the phone this visit, so each is read from storage once. */
	#drawn = new Map<string, string>();

	constructor(world: World) {
		this.#world = world;
	}

	/** The sends of the Meal Plan still waiting, by the `send_id` each was made with (#975). */
	heldSends(): string[] {
		return this.#read().queue.flatMap(({ operation, input }) =>
			operation === SEND && typeof input.send_id === 'string' ? [input.send_id] : [],
		);
	}

	/** Read afresh every time: another tab, or a new Session, may have changed it. */
	#read(): Kept {
		return { ...nothingKept(), ...(this.#world.storage.load() ?? {}) };
	}

	#write(kept: Kept): void {
		this.#world.storage.save(kept);
	}

	/** Run `change` once every change before it has finished. */
	#exclusive<T>(change: () => Promise<T> | T): Promise<T> {
		const turn = this.#turn.then(change, change);
		this.#turn = turn.catch(() => undefined);
		return turn;
	}

	/** The transport screens use: the one they had, with this in front of it. */
	readonly transport: Transport = (operation, input) =>
		this.#call(operation, (input ?? {}) as Input);

	async #call(operation: OperationName, input: Input): Promise<unknown> {
		if (
			ATTEMPT_WRITES.has(operation) ||
			SHOPPING_WRITES.has(operation) ||
			PLAN_WRITES.has(operation) ||
			operation === SEND
		) {
			return this.#writeOne(operation, input);
		}
		const kept = this.#read();
		switch (operation) {
			case 'get_current_attempt': {
				const held = this.#heldFor(kept, input.lineage_id as string);
				if (held) return { attempt: live(held) ? held.attempt : null };
				const read = (await this.#world.inner(operation, input)) as GetCurrentAttemptOutput;
				// A cooking the phone knows is over is over, whatever an older
				// copy of this read says: the server never makes one In
				// Progress again once it has finished or gone.
				const known = read.attempt && kept.attempts[this.#renamed(kept, read.attempt.id)];
				if (known && !live(known)) return { attempt: null };
				this.#notice(operation, read);
				return read;
			}
			case 'list_attempts':
				if (this.#waiting(kept).size > 0) return this.#diary(kept);
				break;
			case 'get_shopping_list':
				if (kept.shopping) return this.#list(kept.shopping);
				break;
			case 'get_meal_plan':
				if (kept.plan) return this.#plan(kept, input);
				break;
			case 'shopping_list_as_text': {
				if (kept.shopping) return this.#asText(kept.shopping);
				// Never kept on its own (#834): with no network, the text is
				// written from the list the phone kept, which is the list the
				// screen shows, so a copy is never older than it.
				try {
					return await this.#world.inner(operation, input);
				} catch (error) {
					if (!isUnreached(error)) throw error;
					return this.#asText(await this.#shoppingFromServer(() => error));
				}
			}
		}
		const answer = await this.#world.inner(operation, input);
		this.#notice(operation, answer, input);
		if (operation === 'list_attempts' || operation === 'get_thread') {
			this.#freshen((answer as { attempts: Attempt[] }).attempts, operation === 'list_attempts');
		}
		return answer;
	}

	/**
	 * Mark as finished any of the phone's copies of cookings that a read says
	 * have finished — the diary and a recipe's Thread both carry each
	 * cooking's own state — so one finished on the iPad is known to be over
	 * here, and is not resumed the next time the network goes. The diary
	 * holds every cooking, so one missing from a diary that holds a cooking
	 * begun after it was thrown away elsewhere (#833), and is not resumed with
	 * no network. A diary with nothing newer may only be a copy older than it,
	 * which proves nothing. A cooking held on a copy the server no longer has
	 * is sent as one of its own all the same (`#startAgain`).
	 */
	#freshen(fresh: Attempt[], whole: boolean): void {
		const kept = this.#read();
		const waiting = this.#waiting(kept);
		const said = new Map(fresh.map((attempt) => [attempt.id, attempt]));
		let changed = false;
		for (const [id, held] of Object.entries(kept.attempts)) {
			if (waiting.has(id) || !live(held)) continue;
			const now = said.get(id);
			if (now && now.finished_at !== null) {
				held.attempt = { ...held.attempt, finished_at: now.finished_at, resumable: false };
				changed = true;
			} else if (!now && whole && !held.unheard && newerThan(fresh, held.attempt.created_at)) {
				held.unheard = newest(fresh);
				changed = true;
			} else if (now && whole && held.unheard && newerThan(fresh, held.unheard)) {
				delete held.unheard;
				changed = true;
			}
		}
		if (changed) {
			this.#settle(kept);
			this.#write(kept);
		}
	}

	// ---- writing --------------------------------------------------------------

	async #writeOne(operation: OperationName, given: Input): Promise<unknown> {
		const input = { ...given };
		// Named here, always, so that the write means the same thing whether it
		// is sent now or in an hour, and sending it twice is sending it once. A
		// send of the plan comes named already, by the screen that notes it (#975).
		if (operation === 'start_attempt' && input.attempt_id === undefined) {
			input.attempt_id = `at_${this.#world.mint()}`;
		}
		if (operation === 'add_loose_item' && input.item_id === undefined) {
			input.item_id = `i_${this.#world.mint()}`;
		}
		if (
			(operation === 'plan_recipe' || operation === 'plan_words') &&
			input.planned_meal_id === undefined
		) {
			input.planned_meal_id = `pm_${this.#world.mint()}`;
		}

		// When the tap was made, which is what the server judges it by — not
		// when a request that timed out gave up, or when this write's turn came.
		const written_at = this.#world.now().toISOString();

		// Behind any write sent straight away and not yet answered: if that one
		// is held, this one is held behind it rather than overtaking it (#833).
		const earlier = this.#unanswered > 0 ? this.#direct : undefined;
		let answered: () => void = () => {};
		this.#direct = new Promise<void>((resolve) => (answered = resolve));
		this.#unanswered += 1;
		try {
			if (earlier) await earlier;
			// Nothing waiting, so nothing this could overtake: try the server.
			if (this.#holding === 0 && this.#read().queue.length === 0) {
				// With a network as it left, a write that never heard back may
				// have reached the server all the same (#833).
				const leftOnline = this.#world.online?.() ?? true;
				try {
					const answer = await this.#send(operation, input);
					this.#notice(operation, answer, input);
					return answer;
				} catch (error) {
					if (!isUnreached(error)) throw error;
					return await this.#hold(operation, input, written_at, error, leftOnline);
				}
			}
			return await this.#hold(operation, input, written_at, undefined, false);
		} finally {
			this.#unanswered -= 1;
			answered();
		}
	}

	/**
	 * Keep one write and answer as though it had landed. `unreached` is the
	 * failure that sent it here, rethrown where the phone cannot answer for the
	 * server either — a recipe it has never held cannot be cooked from it.
	 */
	async #hold(
		operation: OperationName,
		input: Input,
		written_at: string,
		unreached: OperationError | undefined,
		tried: boolean,
	): Promise<unknown> {
		this.#holding += 1;
		try {
			return await this.#exclusive(() =>
				this.#holdNow(operation, input, written_at, unreached, tried),
			);
		} finally {
			this.#holding -= 1;
			void this.flush();
		}
	}

	async #holdNow(
		operation: OperationName,
		input: Input,
		written_at: string,
		unreached: OperationError | undefined,
		tried: boolean,
	): Promise<unknown> {
		const kept = this.#read();
		const cannot = () =>
			unreached ??
			new OperationError(operation, 'internal', 'Kamosu could not be reached.', {
				reached: false,
			});
		const answer = SHOPPING_WRITES.has(operation)
			? await this.#holdShopping(kept, operation, input, cannot)
			: operation === SEND
				? await this.#holdSend(kept, input)
				: PLAN_WRITES.has(operation)
					? await this.#holdPlan(kept, operation, input, cannot)
					: await this.#holdAttempt(kept, operation, input, written_at, cannot);
		if (answer.send)
			kept.queue.push({
				id: this.#world.mint(),
				operation,
				input: answer.send,
				written_at,
				...(tried ? { tried: true } : {}),
			});
		// Whatever the sender marked meanwhile. In this tab it cannot have —
		// the sender marks inside the same `#exclusive` turn — but a sender in
		// another open tab can.
		kept.sending = this.#read().sending;
		this.#write(kept);
		return answer.value;
	}

	async #holdAttempt(
		kept: Kept,
		operation: OperationName,
		input: Input,
		written_at: string,
		cannot: () => OperationError,
	): Promise<{ value: unknown; send?: Input }> {
		if (operation === 'start_attempt') return this.#holdStart(kept, input, written_at, cannot);

		const id = this.#renamed(kept, input.attempt_id as string);
		const held = kept.attempts[id] ?? (await this.#fromDiary(kept, id));
		if (!held || held.gone) throw cannot();
		const attempt = { ...held.attempt, last_action_at: written_at };

		switch (operation) {
			case 'advance_attempt':
				if (input.current_step_index !== undefined)
					attempt.current_step_index = input.current_step_index as number;
				if (input.ticked_ingredients !== undefined)
					attempt.ticked_ingredients = input.ticked_ingredients as number[];
				if (input.ticked_rests !== undefined)
					attempt.ticked_rests = input.ticked_rests as Attempt['ticked_rests'];
				if (input.cooking_yield !== undefined)
					attempt.cooking_yield = input.cooking_yield as Attempt['cooking_yield'];
				break;
			case 'set_as_cooked':
				// The cook's own words stay with the cooking screen, which keeps
				// them while this cooking is held (`holds`). What the server
				// reads out of them — which line changed, which was added — is
				// the server's to say once it has them (ADR 0019): nothing on
				// the phone pairs one list against another.
				if (input.as_cooked === null) attempt.as_cooked = null;
				break;
			case 'finish_attempt':
				attempt.finished_at = written_at;
				attempt.resumable = false;
				judge(attempt, input);
				break;
			case 'edit_attempt':
				judge(attempt, input);
				break;
			case 'delete_attempt': {
				// A cooking the server has never heard of goes without a word to
				// it: every write to it is simply dropped.
				// Unless that start is on its way to the server right now: then the
				// server will hear of it, and is told of the deletion after it.
				const start = kept.queue.find(
					(pending) =>
						pending.operation === 'start_attempt' &&
						pending.input.attempt_id === id &&
						pending.id !== kept.sending,
				);
				if (start) {
					kept.queue = kept.queue.filter((pending) => pending.input.attempt_id !== id);
					// Unless it was sent once already and no answer came: the
					// server may have it, so it is told (#833).
					if (start.tried) {
						held.gone = true;
						return { value: { deleted: true }, send: { attempt_id: id } };
					}
					delete kept.attempts[id];
					return { value: { deleted: true } };
				}
				held.gone = true;
				return { value: { deleted: true }, send: { attempt_id: id } };
			}
		}
		held.attempt = attempt;
		return { value: attempt, send: { ...input, attempt_id: id } };
	}

	/**
	 * Start cooking with no network. Where this phone already knows a cooking
	 * of this dish In Progress, that is the one: starting twice is the same
	 * Attempt seen twice (ADR 0010). Otherwise the phone begins one, pinned to
	 * the Version it has in front of it, and the server hears of it later.
	 */
	async #holdStart(
		kept: Kept,
		input: Input,
		written_at: string,
		cannot: () => OperationError,
	): Promise<{ value: unknown; send?: Input }> {
		const recipe = (await this.#world
			.inner('get_recipe', { branch_id: input.branch_id })
			.catch(() => {
				throw cannot();
			})) as GetRecipeOutput;
		// Any cooking of this dish the phone knows In Progress — one it wrote
		// to offline first, or one it was answered with online before the
		// network went, which is the usual way a cook ends up here.
		const waiting = this.#waiting(kept);
		// Of this recipe's Branch (#847): begun on it, or pinned to a Version
		// of the chain the phone holds for it, as the Core tells by the chain.
		// A cooking of a variation or a Translation is over, and the server
		// ends it too when this start reaches it, so the cooking on screen is
		// the one written to. The phone cannot see a Version folded into the
		// chain, and its copy of the chain may be older than a cooking begun
		// elsewhere; the server's answer to this start settles either.
		const chainVersions = new Set(recipe.versions.map((version) => version.version_id));
		const ofThisBranch = (attempt: Attempt, begunOn?: string | null) =>
			begunOn === recipe.branch_id || chainVersions.has(attempt.version_id);
		const inProgress = Object.values(kept.attempts).filter(
			(held) =>
				held.attempt.lineage_id === recipe.lineage_id &&
				live(held) &&
				(!held.unheard || waiting.has(held.attempt.id)),
		);
		const thisBranchCookings = inProgress.filter((held) =>
			ofThisBranch(held.attempt, held.recipe.branch_id),
		);
		for (const held of inProgress.filter((each) => !thisBranchCookings.includes(each)))
			held.attempt = {
				...held.attempt,
				finished_at: held.attempt.last_action_at,
				resumable: false,
			};
		const known =
			thisBranchCookings.find((held) => waiting.has(held.attempt.id)) ?? thisBranchCookings[0];
		if (known) {
			// Which recipe it is, for sending it again should the server no
			// longer hold it (#833): a cooking answered online came with none.
			known.recipe.branch_id ??= recipe.branch_id;
			return { value: known.attempt };
		}
		const current = (await this.#world
			.inner('get_current_attempt', { lineage_id: recipe.lineage_id })
			.catch(() => ({ attempt: null }))) as GetCurrentAttemptOutput;
		const title = recipe.versions.at(-1)?.content.title ?? '';
		// A cooking the read names that the phone already knows is one of
		// those over, or it would have been resumed above: however the server
		// described it before the network went, it is not one to resume.
		const onPhone = current.attempt && kept.attempts[this.#renamed(kept, current.attempt.id)];
		if (current.attempt && !onPhone && ofThisBranch(current.attempt)) {
			kept.attempts[current.attempt.id] = {
				attempt: current.attempt,
				recipe: {
					branch_id: recipe.branch_id,
					title,
					...makes(recipe, current.attempt.version_id),
				},
			};
			return { value: current.attempt };
		}

		const id = input.attempt_id as string;
		const version_id = (input.version_id as string | undefined) ?? recipe.head_version_id;
		const someone = Object.values(kept.attempts)[0]?.attempt.person_id ?? '';
		const attempt: Attempt = {
			id,
			lineage_id: recipe.lineage_id,
			person_id: someone,
			version_id,
			current_step_index: 0,
			ticked_ingredients: [],
			ticked_rests: [],
			cooking_yield: null,
			note: null,
			rating: null,
			finished_at: null,
			resumable: true,
			created_at: written_at,
			last_action_at: written_at,
			photographs: [],
			as_cooked: null,
		};
		kept.attempts[id] = {
			attempt,
			recipe: { branch_id: recipe.branch_id, title, ...makes(recipe, version_id) },
		};
		// Pinned to what the phone had, which a recipe edited meanwhile at home
		// does not change: the Version cooked still exists, so this lands
		// exactly as it was cooked (ADR 0013). Its Lineage goes too, so a
		// recipe deleted or out of reach by then still lands it in the diary
		// (#537).
		return {
			value: attempt,
			send: { ...input, version_id, started_at: written_at, lineage_id: recipe.lineage_id },
		};
	}

	async #holdShopping(
		kept: Kept,
		operation: OperationName,
		input: Input,
		cannot: () => OperationError,
	): Promise<{ value: unknown; send?: Input }> {
		const state = kept.shopping ?? (await this.#shoppingFromServer(cannot));
		const branchId = input.branch_id as string | undefined;
		const wanted = (input.shopping_yield ?? null) as List['chosen'][number]['shopping_yield'];
		switch (operation) {
			case 'add_to_shopping_list': {
				const chosen = state.chosen.find((entry) => entry.branch_id === branchId);
				if (chosen) {
					// Only Kamosu knows whether this was off before a send (#975).
					if (input.listed_before !== false) chosen.shopping_yield = wanted;
					break;
				}
				const basis = await this.#basis(branchId!);
				const recipe = basis
					? undefined
					: ((await this.#world
							.inner('get_recipe', { branch_id: branchId })
							.catch(() => undefined)) as GetRecipeOutput | undefined);
				const content = recipe?.versions.at(-1)?.content;
				if (!basis && !content) throw cannot();
				state.chosen.push({
					branch_id: branchId!,
					title: basis?.title ?? content!.title,
					gone: false,
					shopping_yield: wanted,
					written_yield: basis?.written_yield ?? content!.yield,
					// A copy the phone kept from before #709 has no nouns.
					yield_nouns: basis?.yield_nouns ?? recipe?.versions.at(-1)?.yield_nouns ?? null,
				});
				break;
			}
			case 'remove_from_shopping_list':
				state.chosen = state.chosen.filter((entry) => entry.branch_id !== branchId);
				break;
			case 'set_shopping_yield': {
				const chosen = state.chosen.find((entry) => entry.branch_id === branchId);
				if (chosen) chosen.shopping_yield = wanted;
				break;
			}
			case 'add_loose_item':
				if (!state.loose.some((item) => item.id === input.item_id))
					state.loose.push({ id: input.item_id as string, text: (input.text as string).trim() });
				break;
			case 'remove_loose_item':
				state.loose = state.loose.filter((item) => item.id !== input.item_id);
				break;
			case 'empty_shopping_list': {
				// Only what a copy of the list held, where the copy named it
				// (#834): a line added since never left in the text.
				const holds = input.holds as EmptyShoppingListInput['holds'];
				if (holds) {
					state.chosen = state.chosen.filter(
						(entry) => !holds.branch_ids.includes(entry.branch_id),
					);
					state.loose = state.loose.filter((item) => !holds.item_ids.includes(item.id));
				} else {
					state.chosen = [];
					state.loose = [];
				}
				break;
			}
		}
		kept.shopping = state;
		return { value: await this.#list(state), send: input };
	}

	/**
	 * A send to the Shopping List with no network (#488): kept, and answered
	 * as waiting, with the list as the phone has it.
	 */
	async #holdSend(kept: Kept, input: Input): Promise<{ value: unknown; send?: Input }> {
		const list: List = kept.shopping
			? await this.#list(kept.shopping)
			: ((await this.#world
					.inner('get_shopping_list', {})
					.catch(() => ({ chosen: [], rows: [] }))) as List);
		const value: SendToShoppingListOutput = {
			outcome: 'waiting',
			sent: [],
			already_sent: [],
			skipped: [],
			planned_meals: [],
			shopping_list: list,
		};
		return { value, send: input };
	}

	/**
	 * A change to the plan with no network (#486): kept, laid over what the
	 * phone last read of the plan, and answered as the server would.
	 */
	async #holdPlan(
		kept: Kept,
		operation: OperationName,
		input: Input,
		cannot: () => OperationError,
	): Promise<{ value: unknown; send?: Input }> {
		const plan = kept.plan ?? { changed: {}, removed: [] };
		const id = input.planned_meal_id as string;
		const known = plan.changed[id] ?? kept.planSeen?.[id];
		// Where a write puts its meal: a day, or a week with no day (#487).
		const day = (input.day as Day | undefined) ?? null;
		const week = day ? mondayOf(day) : (input.week as Day);
		// After whatever the list already holds, which is where the server puts
		// it too: no position the server gives comes near this, and each
		// planned here comes after the last.
		const last = PLANNED_HERE + Object.keys(plan.changed).length;
		switch (operation) {
			case 'plan_recipe': {
				const recipe = (await this.#world
					.inner('get_recipe', { branch_id: input.branch_id })
					.catch(() => {
						throw cannot();
					})) as GetRecipeOutput;
				const content = recipe.versions.at(-1)?.content;
				if (!content) throw cannot();
				plan.changed[id] = {
					planned_meal_id: id,
					week,
					day,
					position: last,
					branch_id: input.branch_id as string,
					words: null,
					title: content.title,
					gone: false,
					planned_yield: (input.planned_yield ?? null) as Meal['planned_yield'],
					written_yield: content.yield,
					yield_nouns: recipe.versions.at(-1)?.yield_nouns ?? null,
					main_photo: content.main_photo ?? null,
					sent_factor: null,
					sent_at: null,
					// Only the server reads the cookings (#489); the next read says.
					cooked: false,
				};
				break;
			}
			case 'plan_words':
				plan.changed[id] = {
					planned_meal_id: id,
					week,
					day,
					position: last,
					branch_id: null,
					words: (input.words as string).trim(),
					title: null,
					gone: false,
					planned_yield: null,
					written_yield: null,
					yield_nouns: null,
					main_photo: null,
					sent_factor: null,
					sent_at: null,
					cooked: false,
				};
				break;
			case 'set_planned_yield':
				if (!known) throw cannot();
				plan.changed[id] = {
					...known,
					planned_yield: (input.planned_yield ?? null) as Meal['planned_yield'],
				};
				break;
			case 'set_planned_words':
				if (!known) throw cannot();
				plan.changed[id] = { ...known, words: (input.words as string).trim() };
				break;
			case 'move_planned_meal': {
				if (!known) throw cannot();
				// The list it lands in, as the phone knows it, numbered again
				// with it in its place, as the server will.
				const gone = new Set(plan.removed);
				const all = { ...(kept.planSeen ?? {}), ...plan.changed };
				const list = Object.values(all)
					.filter(
						(meal) =>
							meal.planned_meal_id !== id &&
							!gone.has(meal.planned_meal_id) &&
							meal.week === week &&
							meal.day === day,
					)
					.sort((a, b) => a.position - b.position);
				const at = Math.min(
					Math.max(0, (input.position as number | undefined) ?? list.length),
					list.length,
				);
				// Whether it was cooked belongs to the day it stood on (#489): on
				// another one, the next read says.
				const stays = known.week === week && known.day === day;
				list.splice(at, 0, { ...known, week, day, cooked: stays && known.cooked });
				list.forEach((meal, position) => {
					plan.changed[meal.planned_meal_id] = { ...meal, position };
				});
				break;
			}
			case 'remove_planned_meal':
				delete plan.changed[id];
				if (!plan.removed.includes(id)) plan.removed.push(id);
				kept.plan = plan;
				return { value: { planned_meal: null }, send: input };
		}
		plan.removed = plan.removed.filter((gone) => gone !== id);
		kept.plan = plan;
		return { value: { planned_meal: plan.changed[id] }, send: input };
	}

	/**
	 * The plan from one day to another, as the phone holds it: what it last
	 * read of those days, or nothing where it read none, with its own waiting
	 * changes laid over. A week's meals with no day come with any of its days,
	 * as the server answers them (#487).
	 */
	async #plan(kept: Kept, input: Input): Promise<GetMealPlanOutput> {
		const plan = kept.plan!;
		const from = input.from as string;
		const to = input.to as string;
		const read = (await this.#world
			.inner('get_meal_plan', input)
			.catch(() => ({ planned_meals: [] }))) as GetMealPlanOutput;
		const mine = new Set([...plan.removed, ...Object.keys(plan.changed)]);
		const inRange = (meal: Meal) =>
			meal.day === null
				? meal.week >= mondayOf(from) && meal.week <= to
				: meal.day >= from && meal.day <= to;
		const meals = [
			...read.planned_meals.filter((meal) => !mine.has(meal.planned_meal_id)),
			...Object.values(plan.changed).filter(inRange),
		];
		// A week at a time; in each, its meals with no day first, then each day's.
		const key = (meal: Meal) => `${meal.week} ${meal.day ?? ''}`;
		meals.sort((a, b) => (key(a) === key(b) ? a.position - b.position : key(a) < key(b) ? -1 : 1));
		return { planned_meals: meals };
	}

	/**
	 * A finished cooking, read off the diary the phone last kept, so its
	 * rating and note can be written with no network: that is where they are
	 * usually written, a day after the cooking (#59, #60).
	 */
	async #fromDiary(kept: Kept, id: string): Promise<Held | undefined> {
		try {
			const diary = (await this.#world.inner('list_attempts', {})) as ListAttemptsOutput;
			const entry = diary.attempts.find((each) => each.id === id);
			if (!entry) return undefined;
			const { recipe, ...attempt } = entry;
			kept.attempts[id] = { attempt, recipe };
			return kept.attempts[id];
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			return undefined;
		}
	}

	/**
	 * The list as the phone last read it, to change. Where it never read one,
	 * `cannot`: an empty list built from nothing would be shown as the list,
	 * and an empty sent from it would wipe what other devices added (#834).
	 */
	async #shoppingFromServer(cannot: () => OperationError): Promise<NonNullable<Kept['shopping']>> {
		try {
			const list = (await this.#world.inner('get_shopping_list', {})) as GetShoppingListOutput;
			return {
				chosen: list.chosen.map((entry) => ({ ...entry })),
				loose: list.rows
					.filter((row) => row.kind === 'loose')
					.map((row) => ({ id: row.id, text: row.name })),
			};
		} catch (error) {
			if (isUnreached(error)) throw cannot();
			throw error;
		}
	}

	// ---- reading, while something is held ------------------------------------

	/**
	 * The list as text, written on the phone, with what it was built from, as
	 * the server answers it (#834).
	 */
	async #asText(state: NonNullable<Kept['shopping']>): Promise<ShoppingListAsTextOutput> {
		const list = await this.#list(state);
		const { reading_language } = await this.#preferences();
		// The server's date is the instance's day in UTC; so is this.
		const today = this.#world.now().toISOString().slice(0, 10);
		// A recipe whose lines the phone does not hold puts no row in the text
		// (`#list`), so the copy does not hold it either, and emptying after
		// the copy leaves it on the list. One gone away holds no lines anywhere.
		const branch_ids: string[] = [];
		for (const entry of state.chosen)
			if (entry.gone || (await this.#basis(entry.branch_id))) branch_ids.push(entry.branch_id);
		return {
			text: asText(list, today, reading_language),
			holds: { branch_ids, item_ids: state.loose.map((item) => item.id) },
		};
	}

	/** The phone's Shopping List: its choosing, and the rows added up here (`shopping.ts`). */
	async #list(state: NonNullable<Kept['shopping']>): Promise<List> {
		const { reading_language, reading_measures } = await this.#preferences();
		const chosen = [];
		for (const entry of state.chosen) {
			if (entry.gone) continue;
			const basis = await this.#basis(entry.branch_id);
			// A recipe the phone does not hold contributes nothing until the
			// server adds it up, rather than a guess (ADR 0024).
			if (!basis) continue;
			chosen.push({
				branch_id: entry.branch_id,
				title: entry.title,
				scale: yieldScale(entry.shopping_yield, entry.written_yield),
				lines: basis.lines,
			});
		}
		const loose: Row[] = state.loose.map((item) => ({
			id: item.id,
			kind: 'loose',
			name: item.text,
			name_language: null,
			parts: [],
			lines: [],
			// A Loose Item is never interpreted, deliberately (ADR 0024), so
			// Kamosu has nothing to say about it.
			said: null,
		}));
		return {
			chosen: state.chosen,
			rows: rows(chosen, loose, reading_measures, reading_language),
		};
	}

	async #basis(branchId: string): Promise<ShoppingBasisOutput | undefined> {
		try {
			return (await this.#world.inner('shopping_basis', {
				branch_id: branchId,
			})) as ShoppingBasisOutput;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			return undefined;
		}
	}

	async #preferences(): Promise<GetReadingPreferencesOutput> {
		try {
			return (await this.#world.inner(
				'get_reading_preferences',
				{},
			)) as GetReadingPreferencesOutput;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			// The stated default, as the server's own is (ADR 0016).
			return { reading_language: 'en', reading_measures: 'us' };
		}
	}

	/** The diary as the server last said it, with this phone's waiting cookings laid over it. */
	async #diary(kept: Kept): Promise<ListAttemptsOutput> {
		let entries: DiaryEntry[] = [];
		try {
			const diary = (await this.#world.inner('list_attempts', {})) as ListAttemptsOutput;
			entries = diary.attempts;
		} catch (error) {
			if (!isUnreached(error)) throw error;
		}
		const waiting = this.#waiting(kept);
		const byId = new Map(entries.map((entry) => [entry.id, entry]));
		for (const id of waiting) {
			const held = kept.attempts[id];
			if (!held) continue;
			if (held.gone) {
				byId.delete(id);
				continue;
			}
			byId.set(id, {
				...held.attempt,
				recipe: byId.get(id)?.recipe ?? (await this.#named(held.recipe, held.attempt.version_id)),
				// Whether there are changes still to keep is the server's to
				// say (#210), and keeping them needs it. Until it has spoken
				// about this cooking, nothing is offered.
				unkept: byId.get(id)?.unkept ?? null,
			});
		}
		const attempts = [...byId.values()].sort((a, b) =>
			a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1,
		);
		return { attempts };
	}

	/**
	 * A diary entry's recipe with its name. A cooking the phone only learned of
	 * from the server's answer to starting it knows which recipe, not what it
	 * is called, and the recipe itself is on the phone to say. One learned
	 * some other way knows neither and stays nameless; no screen reaches that
	 * today, because a cooking corrected from the diary is named by the diary.
	 *
	 * What the Version cooked says it makes comes from the same copy (#109), so
	 * the diary can say how much was cooked beside it.
	 */
	async #named(recipe: Held['recipe'], versionId: string): Promise<Held['recipe']> {
		if (recipe.title !== '' || recipe.branch_id === null) return recipe;
		try {
			const read = (await this.#world.inner('get_recipe', {
				branch_id: recipe.branch_id,
			})) as GetRecipeOutput;
			return {
				...recipe,
				title: read.versions.at(-1)?.content.title ?? '',
				...makes(read, versionId),
			};
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			return recipe;
		}
	}

	/** The cooking this phone holds for a dish, if it holds writes to one. */
	#heldFor(kept: Kept, lineageId: string): Held | undefined {
		const waiting = this.#waiting(kept);
		const ofThisDish = Object.values(kept.attempts).filter(
			(held) => held.attempt.lineage_id === lineageId && waiting.has(held.attempt.id),
		);
		// The one still In Progress, where there is one: a dish cooked and
		// finished this afternoon and started again is two cookings, and the
		// second is the one the cook is standing in (ADR 0010).
		return ofThisDish.find(live) ?? ofThisDish[0];
	}

	/** Every cooking with a write still waiting. */
	#waiting(kept: Kept): Set<string> {
		return new Set(
			kept.queue
				.filter((pending) => ATTEMPT_WRITES.has(pending.operation))
				.map((pending) => this.#renamed(kept, pending.input.attempt_id as string)),
		);
	}

	#renamed(kept: Kept, id: string): string {
		// A cooking sent again under a new name may be renamed once more by
		// the answer to that start, so follow the names to the last.
		let name = id;
		for (let hops = 0; kept.renamed[name] && hops < 8; hops += 1) name = kept.renamed[name];
		return name;
	}

	/**
	 * Remember the cookings the server answers with, so a move made after the
	 * network goes has something to move, and remember which are over, so a
	 * stale read cannot resume one — but never over a cooking this phone is
	 * still holding writes to, which the server has not heard yet.
	 */
	#notice(operation: OperationName, answer: unknown, input: Input = {}): void {
		const kept = this.#read();
		if (operation === 'get_meal_plan' || PLAN_WRITES.has(operation) || operation === SEND) {
			// Kept so a change made with no network has the meal to change:
			// every meal a read or a write answered with. The newest win a
			// place, and the oldest go past a few hundred.
			const answered =
				operation === 'get_meal_plan' || operation === SEND
					? (answer as { planned_meals: Meal[] }).planned_meals
					: [(answer as { planned_meal: Meal | null }).planned_meal].filter(
							(meal): meal is Meal => meal !== null,
						);
			const seen = { ...(kept.planSeen ?? {}) };
			// A read is the truth for the days it covers: a meal it no longer
			// holds there was taken off or moved elsewhere, and is forgotten, so
			// a move made later with no network does not bring it back (#487).
			if (operation === 'get_meal_plan') {
				const from = input.from as string;
				const to = input.to as string;
				for (const [id, meal] of Object.entries(seen)) {
					const covered =
						meal.day === null
							? meal.week >= mondayOf(from) && meal.week <= to
							: meal.day >= from && meal.day <= to;
					if (covered) delete seen[id];
				}
			}
			// A write that answers with no meal took it off the plan.
			if (PLAN_WRITES.has(operation) && answered.length === 0)
				delete seen[input.planned_meal_id as string];
			for (const meal of answered) {
				delete seen[meal.planned_meal_id];
				seen[meal.planned_meal_id] = meal;
			}
			const ids = Object.keys(seen);
			for (const old of ids.slice(0, Math.max(0, ids.length - PLAN_SEEN_KEPT))) delete seen[old];
			kept.planSeen = seen;
			this.#write(kept);
			return;
		}
		if (operation === 'delete_attempt') {
			// Thrown away online: remembered as thrown away, so a read the phone
			// kept from before cannot hand it back to a cook with no network.
			const held = kept.attempts[this.#renamed(kept, input.attempt_id as string)];
			if (held) held.gone = true;
			this.#settle(kept);
			this.#write(kept);
			return;
		}
		const attempt =
			operation === 'get_current_attempt'
				? (answer as GetCurrentAttemptOutput).attempt
				: ATTEMPT_WRITES.has(operation)
					? (answer as Attempt)
					: null;
		const waiting = this.#waiting(kept);
		if (!attempt || waiting.has(attempt.id)) return;
		// One In Progress per Lineage (ADR 0010): the server answering with
		// this one means any other the phone had for the dish is over.
		if (attempt.finished_at === null) {
			for (const [id, held] of Object.entries(kept.attempts)) {
				if (
					id !== attempt.id &&
					held.attempt.lineage_id === attempt.lineage_id &&
					live(held) &&
					!waiting.has(id)
				)
					// Marked over rather than forgotten, so an older copy of a
					// read cannot hand it back (`#settle` keeps a few).
					held.gone = true;
			}
		}
		// A finished one is kept too, for the same reason as a thrown-away one.
		const was = kept.attempts[attempt.id];
		const before = was?.recipe;
		kept.attempts[attempt.id] = {
			attempt,
			// A read of the cooking In Progress may be a copy kept from before
			// the diary that said it was thrown away (#833); a write's answer
			// is the server's now.
			...(operation === 'get_current_attempt' && was?.unheard ? { unheard: was.unheard } : {}),
			...(was?.again ? { again: true } : {}),
			recipe: {
				branch_id: before?.branch_id ?? (input.branch_id as string | undefined) ?? null,
				title: before?.title ?? '',
				written_yield: before?.written_yield ?? null,
				yield_nouns: before?.yield_nouns ?? null,
			},
		};
		this.#settle(kept);
		this.#write(kept);
	}

	/**
	 * Keep only the newest cookings that are over — finished or thrown away,
	 * with nothing left to send. They are remembered only so that a stale read
	 * cannot resume them, and a few are all that could be.
	 */
	#settle(kept: Kept): void {
		const waiting = this.#waiting(kept);
		const over = Object.values(kept.attempts)
			.filter((held) => !waiting.has(held.attempt.id) && !live(held))
			.sort((a, b) => (a.attempt.last_action_at < b.attempt.last_action_at ? 1 : -1));
		for (const held of over.slice(SETTLED_KEPT)) delete kept.attempts[held.attempt.id];
	}

	// ---- sending ----------------------------------------------------------

	/**
	 * One write to the server, with the phone's names swapped for the
	 * server's. A write that says when it was made also says when it was sent,
	 * by the phone's clock as it leaves, after any picture has gone up, as
	 * `sentAt` reckons it from that reading (#537, #833).
	 */
	async #send(
		operation: OperationName,
		input: Input,
		sentAt?: (now: number) => string,
	): Promise<unknown> {
		const kept = this.#read();
		const sent = { ...input };
		if (typeof sent.attempt_id === 'string' && operation !== 'start_attempt') {
			sent.attempt_id = this.#renamed(kept, sent.attempt_id);
		}
		for (const field of ['photographs', 'add_photographs']) {
			const names = sent[field];
			if (Array.isArray(names)) sent[field] = await this.#photographed(names as string[]);
		}
		if (sentAt && ('written_at' in sent || 'started_at' in sent))
			sent.sent_at = sentAt(this.#world.now().getTime());
		return this.#world.inner(operation, sent);
	}

	/**
	 * The server's names for a cooking's pictures, sending any it has not had
	 * yet. This is where a photograph taken with no network reaches the door,
	 * is remade there, and is named by its bytes (ADR 0017).
	 */
	async #photographed(names: string[]): Promise<string[]> {
		const out = [];
		for (const name of names) {
			if (!name.startsWith(KEPT_PICTURE)) {
				out.push(name);
				continue;
			}
			const kept = this.#read();
			let id = kept.photographs[name];
			// Dropped in a Demo already: not sent again.
			if (id === '') continue;
			if (!id) {
				const picture = await this.#world.pictures.read(name);
				// Gone from the phone — its storage cleared — so there is nothing
				// left to send, and a name pointing at nothing is refused.
				if (!picture) continue;
				try {
					id = await this.#world.upload(picture);
				} catch (error) {
					// A Demo keeps no photograph (#403). The picture is left out
					// and the rest of the write is sent, so the cooking's note
					// is never thrown away with it. Named by nothing, it is still
					// drawn from the phone until the phone is level, and then
					// forgotten with the others.
					if (!(error instanceof OperationError) || error.reason !== 'demo') throw error;
					const now = this.#read();
					now.photographs[name] = '';
					this.#write(now);
					continue;
				}
				const now = this.#read();
				now.photographs[name] = id;
				this.#write(now);
			}
			out.push(id);
		}
		return out;
	}

	/**
	 * Send everything waiting, in the order it was written, until the server
	 * stops answering. A write the server refuses is dropped: it would be
	 * refused again, and holding it would hold everything behind it. Nothing
	 * is sent while the Session has ended: what it wrote waits for it.
	 */
	flush(): Promise<void> {
		// Asked again while sending — the server just came back, or a write
		// arrived after the sender last looked — so go round once more when
		// this pass ends rather than trusting a pass that may have given up.
		if (this.#sending) {
			this.#again = true;
			return this.#sending;
		}
		this.#sending = (async () => {
			try {
				for (;;) {
					this.#again = false;
					let stopped = false;
					await (this.#world.lock ?? ((work) => work()))(async () => {
						stopped = await this.#flush();
					});
					const more = !stopped && this.#read().queue.length > 0;
					if (!this.#again && !more) break;
				}
			} finally {
				this.#sending = undefined;
			}
		})();
		return this.#sending;
	}

	/** Send what is waiting. Answers whether the server stopped answering. */
	async #flush(): Promise<boolean> {
		let sentAny = false;
		// The server moves each write by the time between the phone's clock as
		// it says it sent it and its own as it arrives, and a slow request or
		// a picture's upload adds to that (#833). So each write says it was
		// sent as early as it must to land no earlier than the one before it
		// can have landed (`landedBy`), and no earlier: the order they were
		// made in is the order they land in, across passes too, and no write
		// is dated later than it needs, time spent offline included.
		let landedBy = Date.parse(this.#read().landedBy ?? '') || 0;
		for (;;) {
			// Chosen and marked on its way in one turn of `#exclusive`, so a
			// write being held — a deletion of this very cooking, say — sees the
			// queue either before this leaves or after it is marked, never
			// halfway. Held writes carry the mark forward.
			const next = await this.#exclusive(() => {
				const kept = this.#read();
				const first = kept.queue[0];
				if (first) this.#write({ ...kept, sending: first.id });
				return first;
			});
			if (!next) break;
			// With what this phone's clock read as the pass began, so the server
			// moves each time onto its own clock: a phone a minute slow does
			// not write a minute in the past (#537).
			const written = Date.parse(next.written_at);
			let sentAt = 0;
			const stamp = (now: number) => {
				sentAt = now - Math.max(0, landedBy - written);
				return new Date(sentAt).toISOString();
			};
			// No earlier than the server can have dated it.
			const landing = () => {
				landedBy = Math.max(landedBy, written + (this.#world.now().getTime() - sentAt));
				return new Date(landedBy).toISOString();
			};
			const held =
				next.operation === 'set_as_cooked' && next.input.as_cooked
					? // Held since before there was a limit (#967).
						{ ...next.input, as_cooked: asCookedToFit(next.input.as_cooked as CookedInput) }
					: next.input;
			const input = SAYS_WHEN.has(next.operation)
				? { ...held, written_at: next.written_at }
				: next.operation === 'start_attempt'
					? this.#withItsFinish(next)
					: held;
			let answer: unknown;
			let refused: unknown;
			const leftOnline = this.#world.online?.() ?? true;
			try {
				answer = await this.#send(next.operation, input, stamp);
			} catch (error) {
				refused = error;
				const maybeArrived = isUnreached(error) && leftOnline;
				const by = maybeArrived && sentAt > 0 ? landing() : undefined;
				await this.#exclusive(() => {
					const kept = this.#read();
					// No answer, with a network: the server may have it (#833),
					// and what follows must land after it.
					if (maybeArrived)
						for (const pending of kept.queue) if (pending.id === next.id) pending.tried = true;
					this.#write({ ...kept, sending: undefined, ...(by ? { landedBy: by } : {}) });
				});
				if (isUnreached(error)) return true;
				// A Session that has ended cannot send anything; what it wrote
				// waits for it rather than being thrown away one write at a time.
				// Any other refusal of what the Person may do is this write's own.
				if (error instanceof OperationError && error.sessionEnded) return true;
				// Neither can a server answering as many requests as it takes
				// (#368): it would have taken the write a moment later, so the
				// write waits for that moment rather than being thrown away.
				if (error instanceof OperationError && error.kind === 'busy') return true;
				// A cooking the server does not hold, written to on a copy the
				// phone kept: sent again as a cooking of its own rather than
				// dropped whole (#833).
				if (
					error instanceof OperationError &&
					error.kind === 'not_found' &&
					error.reason !== THROWN_AWAY_SINCE &&
					(await this.#exclusive(() => this.#startAgain(next)))
				)
					continue;
				console.warn(`Kamosu refused ${next.operation} written offline`, error);
			}
			const by = refused === undefined && sentAt > 0 ? landing() : undefined;
			await this.#exclusive(() => {
				this.#sent(next, answer, refused);
				const after = this.#read();
				if (by && after.queue.length > 0) this.#write({ ...after, landedBy: by });
			});
			sentAny = true;
		}
		if (!sentAny) return false;
		return this.#exclusive(() => this.#level());
	}

	/**
	 * A held start, with when the phone finished that cooking where it holds
	 * the finish too (#833): a cooking In Progress that another device began
	 * after that is another cooking, and the server keeps both.
	 */
	#withItsFinish(next: Pending): Input {
		const kept = this.#read();
		const id = this.#renamed(kept, next.input.attempt_id as string);
		const finish = kept.queue.find(
			(pending) =>
				pending.operation === 'finish_attempt' &&
				this.#renamed(kept, pending.input.attempt_id as string) === id,
		);
		return finish ? { ...next.input, finished_at: finish.written_at } : next.input;
	}

	/**
	 * A held write refused because the server holds no such cooking, and not
	 * because it was thrown away after the write was made: one the phone
	 * resumed from a copy thrown away before that, or never heard of (#833).
	 * It is sent again as a cooking of its own, begun when the first of these
	 * writes was made, and everything held for the old one goes to it.
	 * Answers whether it was: never for a start or a delete, a cooking that
	 * was over before the phone wrote to it, nor twice for one cooking.
	 */
	#startAgain(next: Pending): boolean {
		if (next.operation === 'start_attempt' || next.operation === 'delete_attempt') return false;
		const kept = this.#read();
		const was = this.#renamed(kept, next.input.attempt_id as string);
		const held = kept.attempts[was];
		if (!held || held.again || !ATTEMPT_WRITES.has(next.operation)) return false;
		const id = `at_${this.#world.mint()}`;
		const finished = held.attempt.finished_at;
		const finishHeld = kept.queue.some(
			(pending) =>
				pending.operation === 'finish_attempt' &&
				this.#renamed(kept, pending.input.attempt_id as string) === was,
		);
		// A cooking that was over before the phone wrote to it, a diary entry
		// rated or noted, is not sent again: what was cooked was thrown away,
		// and a note alone brings back nothing that happened (#833).
		if (finished !== null && !finishHeld) return false;
		const begun = next.written_at;
		const again: Pending[] = [
			{
				id: this.#world.mint(),
				operation: 'start_attempt',
				input: {
					branch_id: held.recipe.branch_id ?? '',
					version_id: held.attempt.version_id,
					attempt_id: id,
					started_at: begun,
					lineage_id: held.attempt.lineage_id,
				},
				written_at: begun,
				again: true,
			},
		];
		kept.queue.unshift(...again);
		rename(kept, was, { ...held.attempt, id });
		kept.attempts[id].again = true;
		delete kept.attempts[id].unheard;
		delete kept.attempts[id].gone;
		kept.sending = undefined;
		this.#write(kept);
		return true;
	}

	/** Note that a waiting write has gone, and what the server named in answer. */
	#sent(next: Pending, answer: unknown, refused?: unknown): void {
		if (next.operation === SEND)
			this.#world.landed?.(
				answer as SendToShoppingListOutput | undefined,
				String(next.input.send_id ?? ''),
			);
		const after = this.#read();
		if (next.operation === 'start_attempt' && answer) {
			const given = next.input.attempt_id as string;
			if ((answer as Attempt).id !== given) rename(after, given, answer as Attempt);
			// When the server says it began, on its clock, which a diary read
			// is compared with (`#freshen`).
			const held = after.attempts[(answer as Attempt).id];
			if (held) held.attempt = { ...held.attempt, created_at: (answer as Attempt).created_at };
		}
		// A start sent again for a cooking the server no longer held, refused
		// all the same: what is held for it would only be refused in turn, so
		// it goes with it (#833).
		if (next.again && refused !== undefined) {
			const id = this.#renamed(after, next.input.attempt_id as string);
			after.queue = after.queue.filter(
				(pending) =>
					!ATTEMPT_WRITES.has(pending.operation) ||
					this.#renamed(after, pending.input.attempt_id as string) !== id,
			);
			const held = after.attempts[id];
			if (held) held.gone = true;
		}
		// Thrown away on another device after this was written (#833): over
		// here too, so it is not resumed with no network.
		if (refused instanceof OperationError && refused.reason === THROWN_AWAY_SINCE) {
			const held = after.attempts[this.#renamed(after, next.input.attempt_id as string)];
			if (held) held.gone = true;
		}
		// A finish the server did not make, the cooking moved on elsewhere since
		// (#833): it goes on, here too.
		if (next.operation === 'finish_attempt' && answer && (answer as Attempt).finished_at === null) {
			const held = after.attempts[this.#renamed(after, next.input.attempt_id as string)];
			if (held) held.attempt = { ...held.attempt, finished_at: null, resumable: true };
		}
		// A delete the server answers it did not make: the cooking was taken up
		// on another device after it was thrown away here (#833). Not over,
		// then, and the server's reads say what it is.
		if (next.operation === 'delete_attempt' && (answer as { deleted?: boolean })?.deleted === false)
			delete after.attempts[this.#renamed(after, next.input.attempt_id as string)];
		after.queue = after.queue.filter((pending) => pending.id !== next.id);
		after.sending = undefined;
		this.#write(after);
	}

	/**
	 * Level with the server: what the phone was holding is now the server's
	 * to say, whatever it said about it. Unless something was written while
	 * the last write was on its way, which the next pass sends.
	 */
	async #level(): Promise<boolean> {
		const done = this.#read();
		if (done.queue.length > 0) return false;
		done.shopping = null;
		done.plan = null;
		delete done.landedBy;
		this.#settle(done);
		// Which cooking the server answered for one begun here, and which
		// Photograph it made of each picture, stay known for the whole Session:
		// a screen still showing the phone's name for either goes on sending
		// and drawing it, and neither is a thing to be wrong about.
		const pictures = Object.keys(done.photographs);
		this.#write(done);
		await Promise.all(pictures.map((name) => this.#world.pictures.forget(name)));
		this.#world.told?.([
			'get_shopping_list',
			'shopping_list_as_text',
			'get_meal_plan',
			'list_attempts',
			'get_current_attempt',
			'get_recipe',
		]);
		return false;
	}

	// ---- what a screen may ask ------------------------------------------------

	holds(attemptId: string): boolean {
		const kept = this.#read();
		return this.#waiting(kept).has(this.#renamed(kept, attemptId));
	}

	async sendWaiting(): Promise<number> {
		await this.flush();
		return this.#read().queue.length;
	}

	async keepPhotograph(picture: Blob): Promise<string> {
		const name = `${KEPT_PICTURE}${this.#world.mint()}`;
		await this.#world.pictures.keep(name, picture);
		return name;
	}

	async photographSrc(id: string, size: 'card' | 'page'): Promise<string | undefined> {
		const known = id.startsWith(KEPT_PICTURE) ? this.#read().photographs[id] : id;
		if (known) return `/api/photographs/${known}/${size}`;
		const drawn = this.#drawn.get(id);
		if (drawn) return drawn;
		const picture = await this.#world.pictures.read(id);
		if (!picture) return undefined;
		const url = URL.createObjectURL(picture);
		this.#drawn.set(id, url);
		return url;
	}
}

/**
 * Everything written to the cooking the phone called `was` goes to `to` from
 * now on, and the phone's copy moves across: the server answered a start with
 * a cooking it already had In Progress (ADR 0010).
 */
function rename(kept: Kept, was: string, to: Attempt): void {
	kept.renamed[was] = to.id;
	const held = kept.attempts[was];
	if (held) kept.attempts[to.id] = { ...held, attempt: { ...held.attempt, id: to.id } };
	delete kept.attempts[was];
}

/** A rating, a note and pictures, laid over a cooking as the server lays them. */
function judge(attempt: Attempt, input: Input): void {
	if (input.note !== undefined) attempt.note = (input.note as string | null)?.trim() || null;
	if (input.rating !== undefined) attempt.rating = input.rating as Attempt['rating'];
	if (input.photographs !== undefined)
		attempt.photographs = (input.photographs as string[] | null) ?? [];
	if (Array.isArray(input.add_photographs)) {
		const held = [...attempt.photographs];
		for (const name of input.add_photographs as string[]) if (!held.includes(name)) held.push(name);
		attempt.photographs = held;
	}
}

// ---- the browser's own storage --------------------------------------------------

const KEY = 'kamosu.outbox';
const PICTURES_CACHE = 'kamosu-outbox-pictures';

/** The queue, in `localStorage`: small, and read by every tab alike. */
export const browserStorage: Storage = {
	load() {
		try {
			const raw = localStorage.getItem(KEY);
			return raw ? (JSON.parse(raw) as Kept) : undefined;
		} catch {
			return undefined;
		}
	},
	save(kept) {
		try {
			localStorage.setItem(KEY, JSON.stringify(kept));
		} catch {
			// Storage refused. What was written still goes to the server when it
			// can be reached; it just is not kept across a reload.
		}
	},
};

/**
 * Pictures, in a cache of their own, which the service worker never empties.
 * Outside a secure page there is no cache at all, and a picture waits in
 * memory for as long as the page is open.
 */
export function browserPictures(): Pictures {
	const memory = new Map<string, Blob>();
	const url = (name: string) => `${location.origin}/__kamosu/picture/${encodeURIComponent(name)}`;
	const store = () => (typeof caches === 'undefined' ? undefined : caches.open(PICTURES_CACHE));
	return {
		async keep(name, picture) {
			const cache = await store();
			if (cache) await cache.put(url(name), new Response(picture));
			else memory.set(name, picture);
		},
		async read(name) {
			const cache = await store();
			const kept = await cache?.match(url(name));
			return kept ? await kept.blob() : memory.get(name);
		},
		async forget(name) {
			const cache = await store();
			await cache?.delete(url(name));
			memory.delete(name);
		},
	};
}

/** Forget everything held, for a new Session: none of it is theirs. */
export async function forgetEverythingHeld(): Promise<void> {
	forgetPresses();
	try {
		localStorage.removeItem(KEY);
		// And a cooking's own words, kept while it waited (`as-cooked.svelte.ts`).
		for (const key of Object.keys(localStorage)) {
			if (key.startsWith('kamosu.as-cooked.')) localStorage.removeItem(key);
		}
	} catch {
		// Nothing kept, then nothing to forget.
	}
	if (typeof caches !== 'undefined') await emptyCache(caches, PICTURES_CACHE).catch(() => {});
}

/** Sixteen lower-case hex digits. */
export function mintHex(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(8));
	return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** One sender at a time across every tab, where the browser can arrange it. */
export function browserLock(work: () => Promise<void>): Promise<void> {
	const locks = (navigator as Navigator & { locks?: LockManager }).locks;
	return locks ? locks.request('kamosu-outbox', work) : work();
}

/** The one outbox the app runs on, made once by the root layout. */
export function realOutbox(): Outbox {
	const outbox = new Outbox({
		inner: httpTransport({ observe: noteReach }),
		storage: browserStorage,
		pictures: browserPictures(),
		upload: realPhotographUpload(),
		now: () => new Date(),
		mint: mintHex,
		online: () => navigator.onLine,
		lock: browserLock,
		told: (operations) => {
			for (const operation of operations)
				refreshed.set(operation, (refreshed.get(operation) ?? 0) + 1);
		},
		landed: (answer, sendId) => {
			if (answer) landedSend.answer = answer;
			noteLandedSend(sendId, answer);
		},
	});
	noteHeldSends(outbox.heldSends());
	return outbox;
}

const KEEPING = Symbol('keeping');

export function provideKeeping(keeping: () => Keeping): void {
	setContext(KEEPING, keeping);
}

/** What a screen may ask the outbox: about photographs, and whether a cooking is still waiting. */
export function useKeeping(): Keeping {
	const keeping = getContext<(() => Keeping) | undefined>(KEEPING)?.();
	if (!keeping) throw new Error('no outbox in context — render inside <Kamosu>');
	return keeping;
}

/**
 * The Shopping List as its screen shows it (#987).
 *
 * Every change to the list answers the whole list, and so does a read, so what
 * is on screen is the newest answer. On a slow connection the newest to arrive
 * is not always the newest, and a change may be answered after its screen has
 * gone. So this is kept beside the order of the presses (`listed-amounts.ts`),
 * which hears every change to the list, whichever screen made it:
 *
 * - A read asked for before a change was answered is dropped: that answer is a
 *   whole list, and holds the change where the read may not.
 * - An amount still on its way to Kamosu is laid over the list, so what is
 *   shown, and what the next tap steps from, is the last one chosen here.
 *   Refused, it goes, and the list says what Kamosu last said it holds.
 */

import { SvelteMap } from 'svelte/reactivity';
import type { GetShoppingListOutput } from '#lib/api/catalogue.js';
import { OperationError } from '#lib/api/client.js';
import type { Wanted } from '#lib/how-much.js';

type List = GetShoppingListOutput;

class ShownList {
	#answered = $state.raw<List | undefined>(undefined);
	/** The last amount chosen for each recipe with one on its way, and how many are. */
	#onTheirWay = new SvelteMap<string, { amount: Wanted; count: number }>();
	/** How many changes have been answered. */
	#changes = 0;
	/** Replaced as a Session ends, so an answer to the last one is known for it. */
	#session = {};

	/** The list to draw, or nothing until one has been answered since the screen opened. */
	readonly list = $derived.by<List | undefined>(() => {
		const answered = this.#answered;
		if (!answered || this.#onTheirWay.size === 0) return answered;
		return {
			...answered,
			chosen: answered.chosen.map((entry) => {
				const chosen = this.#onTheirWay.get(entry.branch_id);
				return chosen ? { ...entry, shopping_yield: chosen.amount } : entry;
			}),
		};
	});

	/**
	 * Why the last read was not answered: `'unreached'` where Kamosu could not
	 * be reached and the phone holds no copy of the list to answer with (#834).
	 */
	unread = $state<false | 'refused' | 'unreached'>(false);
	/** A change was refused, and none made since has been saved. */
	unsaved = $state(false);
	/** How many changes have been refused. */
	#refused = 0;

	/** The screen opens: the list is read again, never shown from the last visit. */
	open(): void {
		this.#answered = undefined;
		this.unread = false;
	}

	/** Show what a read answers. Returns what stops it, for a later read or a screen gone. */
	read(asked: Promise<List>): () => void {
		const changes = this.#changes;
		const session = this.#session;
		let stopped = false;
		const overtaken = () => stopped || session !== this.#session || changes !== this.#changes;
		asked.then(
			(answered) => {
				if (overtaken()) return;
				this.#answered = answered;
				this.unread = false;
			},
			(error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				if (!overtaken()) this.unread = error.reached ? 'refused' : 'unreached';
			},
		);
		return () => {
			stopped = true;
		};
	}

	/**
	 * Hear what a change to the list answers: the list as it is then, or nothing
	 * where the answer does not say. `sets` is the amount it chooses for a recipe.
	 */
	heard(change: Promise<List | undefined>, sets?: { branchId: string; amount: Wanted }): void {
		const session = this.#session;
		const refused = this.#refused;
		if (sets) {
			const count = (this.#onTheirWay.get(sets.branchId)?.count ?? 0) + 1;
			this.#onTheirWay.set(sets.branchId, { amount: sets.amount, count });
		}
		const arrived = () => {
			const chosen = sets && this.#onTheirWay.get(sets.branchId);
			if (!chosen) return;
			if (chosen.count === 1) this.#onTheirWay.delete(sets.branchId);
			else this.#onTheirWay.set(sets.branchId, { ...chosen, count: chosen.count - 1 });
		};
		change.then(
			(answered) => {
				if (session !== this.#session) return;
				if (answered) {
					this.#changes += 1;
					this.#answered = answered;
					this.unread = false;
					// One made before the refusal says nothing about what was lost.
					if (refused === this.#refused) this.unsaved = false;
				}
				arrived();
			},
			(error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				if (session !== this.#session) return;
				arrived();
				// A later amount for the same recipe takes its place, and says for
				// itself whether it was saved.
				if (sets && this.#onTheirWay.has(sets.branchId)) return;
				this.#refused += 1;
				this.unsaved = true;
			},
		);
	}

	/** Forget it all, for a new Session: none of it is theirs. */
	forget(): void {
		this.#session = {};
		this.#onTheirWay.clear();
		this.#answered = undefined;
		this.unread = false;
		this.unsaved = false;
	}
}

/** The one Shopping List of this open Kamosu. */
export const shownList = new ShownList();

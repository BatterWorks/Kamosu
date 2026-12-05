/**
 * Searching the shelf as you type (#121).
 *
 * Three screens have a search box over `search_recipes`: the shelf, the
 * Component picker and the Related Recipes sheet. Each needs the same three
 * things, and this is the one place they are written:
 *
 * 1. wait a moment after the last keystroke, so typing *curry* asks once
 *    rather than five times;
 * 2. ask `search_recipes`, the one Operation — Meaning Search arrived inside
 *    it rather than beside it (ADR 0029), so every box finds what the shelf
 *    finds for the same words;
 * 3. drop an answer if something newer has been asked since, so a slow reply
 *    cannot land on top of a fresher one.
 *
 * What each screen searches for stays its own: the shelf has filters and the
 * pickers have none (#62). A screen says that in `ask`, and nothing else.
 *
 * Out of reach, the phone answers only the exact asks it kept, and the whole
 * shelf is the one the library fill keeps. The shelf asks for that instead
 * and narrows it itself (#811): see `narrowKept`.
 *
 * `ask` IS CALLED INSIDE THE EFFECT, BEFORE THE DELAY, and that is the whole
 * of what makes this work. Svelte re-asks only when a value it saw read
 * changes; read the search box inside the timer instead and the box goes on
 * working on first open, then silently stops following the thumb. The screen
 * tests type into the real boxes for exactly that reason.
 */

import { OperationError } from '#lib/api/client.js';
import { refreshed } from '#lib/offline/device.svelte.js';
import type { KamosuClient, SearchRecipesInput, SearchRecipesOutput } from '#lib/api/catalogue.js';

/**
 * Long enough that typing a recipe's name is one ask rather than twelve, short
 * enough that the list keeps up with the thumb.
 */
const SETTLE_MS = 180;

/**
 * The shelf's ask, written once (#808). The phone keeps an answer under its
 * input written out whole, an empty filter included, so the library fill
 * asks this with nothing held: the answer it keeps is then the very one the
 * shelf asks for first, offline as well as on.
 *
 * `cooking` is sent only when something is held, so the ask with nothing
 * held stays the one the phone kept answers for before Cooking existed.
 */
export function shelfAsk(held: SearchRecipesInput = {}): SearchRecipesInput {
	return {
		query: held.query ?? null,
		kitchen_id: held.kitchen_id ?? null,
		cookbook_id: held.cookbook_id ?? null,
		mine: held.mine ?? false,
		tag_id: held.tag_id ?? null,
		...(held.cooking && held.cooking.length > 0 ? { cooking: held.cooking } : {}),
	};
}

/**
 * A title folded close to the way Kamosu folds a search, `folded_for_search`
 * on the server: decomposed, lower case, its accents taken off. Typing
 * *creme* on a phone keyboard finds *Crème brûlée* there, and does here too.
 * The server's full Unicode case folding also turns *ß* into *ss*, which
 * `toLowerCase` does not, so that one is written out.
 */
function folded(text: string): string {
	return text.normalize('NFD').toLowerCase().replace(/ß/g, 'ss').replace(/\p{M}/gu, '');
}

/**
 * Whether the phone can answer this ask from the kept whole shelf (#811),
 * words being the one thing it can narrow by. A kept entry says the title
 * on its card and nothing else a filter reads: no Tag, no Kitchen, nothing
 * about who cooked it. Not even every Cookbook it is in, since a recipe
 * with a variation in another Cookbook is one entry carrying one of them.
 * So every filter waits for Kamosu.
 */
export function answerableFromKept(input: SearchRecipesInput): boolean {
	return (
		!input.kitchen_id &&
		!input.cookbook_id &&
		!input.tag_id &&
		!input.mine &&
		(input.cooking ?? []).length === 0
	);
}

/**
 * The kept whole shelf, narrowed to the titles holding the words (#811).
 * Kamosu's own search also reads Tags, ingredients, steps, Notes, Attempts
 * and the titles of a recipe's other Branches, so the screen says this one
 * reads titles alone.
 *
 * Ordered as Kamosu orders a title match: an exact title first, the rest
 * left A to Z, as the whole shelf came.
 */
export function narrowKept(whole: SearchRecipesOutput, query: string | null): SearchRecipesOutput {
	const asked = query?.trim() || null;
	if (asked === null) return { query: null, closest: false, recipes: whole.recipes };

	const needle = folded(asked);
	const found = whole.recipes
		.filter((entry) => folded(entry.title).includes(needle))
		.map((entry) => ({
			...entry,
			matched: {
				by: 'words' as const,
				where: 'title' as const,
				line: entry.title,
				step_number: null,
			},
		}));
	const exact = (title: string) => (folded(title) === needle ? 0 : 1);
	found.sort((a, b) => exact(a.title) - exact(b.title));
	return { query: asked, closest: false, recipes: found };
}

export class RecipeSearch {
	/** The last answer, for whatever was asked most recently. `undefined` until one arrives. */
	answer = $state<SearchRecipesOutput | undefined>(undefined);
	/** Whether the most recent ask was refused. */
	failed = $state(false);
	/**
	 * Whether the most recent ask failed for want of Kamosu: the network, or a
	 * server that is down, with no answer kept on the phone. Not a refusal,
	 * so the screen does not say Kamosu may be restarting (#808).
	 */
	unreached = $state(false);
	/**
	 * Whether the answer is the kept whole shelf narrowed on the phone, because
	 * Kamosu could not be reached (#811). Only where the screen asked for it.
	 */
	narrowed = $state(false);

	/**
	 * Made while a component is being set up, like any `$effect`; the search
	 * stops with the component.
	 *
	 * `invalidatedBy` is for something besides the input that changes what the
	 * same search finds. The shelf passes Meaning Search's generation: turning
	 * it on asks the search again, and an answer that left before the change is
	 * dropped rather than shown.
	 *
	 * `keptShelf` is the shelf's alone: out of reach, an ask the phone kept no
	 * answer for is answered from the kept whole shelf (#811). A picker leaves
	 * it off, so what it offers to write down is always Kamosu's own answer.
	 */
	constructor(
		kamosu: KamosuClient,
		ask: () => SearchRecipesInput,
		invalidatedBy: () => unknown = () => undefined,
		{ keptShelf = false }: { keptShelf?: boolean } = {},
	) {
		$effect(() => {
			const input = ask();
			const asked = invalidatedBy();
			// The phone answered first and the server has since answered
			// otherwise (#76). That matters most in the pickers: a stale entry on
			// the shelf is read, and a stale entry in a picker is written down.
			void refreshed.get('search_recipes');

			let current = true;
			const timer = setTimeout(() => {
				void (async () => {
					try {
						const found = await kamosu.searchRecipes(input);
						if (current && asked === invalidatedBy()) {
							this.answer = found;
							this.failed = false;
							this.unreached = false;
							this.narrowed = false;
						}
					} catch (error) {
						if (!(error instanceof OperationError)) throw error;
						if (keptShelf && !error.reached && answerableFromKept(input)) {
							await this.#answerFromKept(
								kamosu,
								input.query ?? null,
								() => current && asked === invalidatedBy(),
							);
							return;
						}
						if (current) {
							this.failed = true;
							this.unreached = !error.reached;
							this.narrowed = false;
						}
					}
				})();
			}, SETTLE_MS);

			return () => {
				current = false;
				clearTimeout(timer);
			};
		});
	}

	/**
	 * Out of reach: the whole shelf the phone kept, narrowed for this ask. The
	 * phone answers the whole-shelf ask from what the library fill kept; with
	 * nothing kept, that fails as the ask itself did.
	 */
	async #answerFromKept(kamosu: KamosuClient, query: string | null, still: () => boolean) {
		try {
			const whole = await kamosu.searchRecipes(shelfAsk());
			if (still()) {
				this.answer = narrowKept(whole, query);
				this.failed = false;
				this.unreached = false;
				this.narrowed = true;
			}
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (still()) {
				this.failed = true;
				this.unreached = !error.reached;
				this.narrowed = false;
			}
		}
	}
}

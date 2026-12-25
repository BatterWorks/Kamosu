/**
 * What Kamosu refused once the cook had gone on (#945, option A of its
 * prototype).
 *
 * An act on a recipe says a refusal where it was pressed. The answer can come
 * after that place is gone: the page shows another recipe, or none, or the
 * sheet was closed. It is handed here instead, and `Unsaid.svelte` says it at
 * the top of whatever page is open, naming its recipe. One at a time, the
 * oldest first, until each is put away.
 *
 * Held for this visit and nowhere else, the words of a refused save included.
 */

import { onDestroy, untrack } from 'svelte';
import { navigating } from '$app/state';
import { m } from '#lib/paraglide/messages.js';
import type { HeldDraft } from '../routes/recipes/[branchId]/held-draft.js';

export interface Refused {
	branchId: string;
	/** What did not happen, naming the recipe: "Miso Soup was not deleted". */
	title: string;
	/** Why, in the words the page would have said. */
	why: string;
	/** What was written, where a save was refused. */
	draft?: HeldDraft;
}

let waiting = $state.raw<readonly Refused[]>([]);
/** The one whose words the cook asked for, until the edit screen takes them. */
let wanted = $state.raw<Refused | undefined>(undefined);
/** How many edit screens are open: the card waits, since it leads away from them. */
let editing = $state(0);

/**
 * Another page is on its way. The one it replaces is drawn until that page's
 * code and words are fetched, which on a slow connection is long enough for a
 * refusal to be written on it and go with it. An address that changes on the
 * same page, as another amount does, is no other page.
 */
export function onTheWayOut(): boolean {
	const { from, to } = navigating;
	return to !== null && to.url.pathname !== from?.url.pathname;
}

/** Say this on the next page the cook has in front of them. */
export function sayLater(refused: Refused): void {
	waiting = [...waiting, refused];
}

/**
 * Says a refusal later where the place it was pressed is gone, and answers
 * whether it did. `what` words what did not happen, by the recipe's title.
 */
export type SayElsewhere = (what: (of: { title: string }) => string, why: string) => boolean;

/**
 * For a piece of the page that acts on a recipe. Call it once as the component
 * is made, and what it returns as each act is pressed: the recipe is the one it
 * was pressed on. The refusal is then said here (`false`), or on a card where
 * the cook has gone from this piece, or this piece to another recipe (`true`).
 */
export function refusedElsewhere(
	recipe: () => {
		branchId: string;
		/** Undefined until it is read, where an act can be pressed before. */
		title: string | undefined;
		/** The place it would be said is going, or gone, though this piece is not. */
		leaving?: boolean;
	},
): () => SayElsewhere {
	let here = true;
	onDestroy(() => (here = false));
	return () => {
		const { branchId, title } = recipe();
		return (what, why) => {
			const stays = here && !onTheWayOut() && !recipe().leaving;
			if (stays && recipe().branchId === branchId) return false;
			sayLater({ branchId, title: title ? what({ title }) : m.unsaid_recipe_left(), why });
			return true;
		};
	};
}

/** The one to say now, or nothing. */
export function theUnsaid(): Refused | undefined {
	return editing > 0 ? undefined : waiting[0];
}

export function putAway(refused: Refused): void {
	waiting = waiting.filter((each) => each !== refused);
	if (wanted === refused) wanted = undefined;
}

/**
 * The cook wants these words back. The note stays until the recipe's page has
 * taken them, so nothing is lost where that page never opens.
 */
export function wantBack(refused: Refused): void {
	wanted = refused;
}

/** The words asked for, taken once by the page of the recipe they were written on. */
export function takeDraft(branchId: string): HeldDraft | undefined {
	const asked = wanted;
	if (!asked || asked.branchId !== branchId) return undefined;
	putAway(asked);
	return asked.draft;
}

/** An edit screen is open, until what this returns is called. */
export function whileEditing(): () => void {
	untrack(() => (editing += 1));
	return () => (editing -= 1);
}

/** Nothing held: somebody else is signing in, or a test file is over. */
export function forgetUnsaid(): void {
	waiting = [];
	wanted = undefined;
}

/**
 * A save landed once the cook had gone, but what goes with its Version did not
 * all follow: the page that would have said so is not there to.
 */
export function saySavedInPart(landed: {
	branch_id: string;
	title: string;
	named: boolean;
	stepped: boolean;
}): void {
	const why = [
		...(landed.named ? [] : [m.write_components_failed()]),
		...(landed.stepped ? [] : [m.write_step_uses_failed()]),
	];
	if (why.length === 0) return;
	sayLater({
		branchId: landed.branch_id,
		title: m.unsaid_saved_in_part({ title: landed.title }),
		why: why.join(' '),
	});
}

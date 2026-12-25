/**
 * What Kamosu refused once the cook had gone on (#945, option A of its
 * prototype).
 *
 * An act on a recipe, a cooking, the plan, a Food, an import, a send to the
 * AI agent (#995) or a recipe being added (#998) says a refusal where it was pressed.
 * The answer can come after that place is gone: the page shows another recipe,
 * or none, or the sheet was closed. It is handed here instead, and
 * `Unsaid.svelte` says it at the top of whatever page is open, naming what it
 * was about. One at a time, the oldest first, until each is put away.
 *
 * Held for this visit and nowhere else, the words of a refused save included.
 */

import { onDestroy, untrack } from 'svelte';
import { navigating } from '$app/state';
import { m } from '#lib/paraglide/messages.js';
import type { HeldDraft } from '../routes/recipes/[branchId]/held-draft.js';

export interface Refused {
	/** The recipe it is about, where there is one to open (#993). */
	branchId?: string;
	/** What did not happen, naming the recipe: "Miso Soup was not deleted". */
	title: string;
	/** Why, in the words the page would have said. */
	why: string;
	/** What was written, where a save was refused. */
	draft?: HeldDraft;
	/** What was typed, where no screen can take it back: shown, to be copied (#993). */
	typed?: string;
}

let waiting = $state.raw<readonly Refused[]>([]);
/** The one whose words the cook asked for, until the edit screen takes them. */
let wanted = $state.raw<Refused | undefined>(undefined);
/** How many edit screens are open: the card waits, since it leads away from them. */
let editing = $state(0);

/** A refusal this fresh when the cook sets off, in milliseconds, is one they had no time to read. */
const UNREAD = 1000;

/**
 * For a refusal said in place that may go with its page before it is read.
 *
 * A link pressed leaves this page drawn until the next one's code is fetched,
 * long enough on a slow connection for a refusal to be written here and vanish.
 * So it is said here all the same, and `gone` says it again on the card where
 * the page went and the refusal came after the cook had set off, or just
 * before. A page that never comes, or a refusal read and left, says no more.
 *
 * Call it once as the component is made.
 */
export function saidInPassing() {
	let owed: { sayAgain: () => void; at: number }[] = [];
	/** When the cook set off for the page on its way, where one is. */
	let setOffAt: number | undefined;
	$effect.pre(() => {
		const { from, to } = navigating;
		// An address that changes on the same page, as another amount does, is no other page.
		const leaves = to !== null && to.url.pathname !== from?.url.pathname;
		// Another link pressed on the way is the same leaving.
		setOffAt = leaves ? (setOffAt ?? performance.now()) : undefined;
	});
	return {
		said(sayAgain: () => void): void {
			owed.push({ sayAgain, at: performance.now() });
		},
		/** Another try is made, or it was read and let go: what was said is over. */
		forget(): void {
			owed = [];
		},
		/** The place it was said is gone. */
		gone(): void {
			const last = owed;
			owed = [];
			if (setOffAt === undefined) return;
			const unread = setOffAt - UNREAD;
			for (const each of last) if (each.at > unread) each.sayAgain();
		},
	};
}

/** Counted up each time what is held is forgotten. */
let forgotten = 0;

/**
 * Whether nobody has signed out, nor anybody else in, since this was called.
 * What was asked before is then not theirs to be told of (#998).
 */
export function sameCook(): () => boolean {
	const then = forgotten;
	return () => then === forgotten;
}

/** Say this on the next page the cook has in front of them. */
export function sayLater(refused: Refused): void {
	waiting = [...waiting, refused];
}

/**
 * Says a refusal later where the place it was pressed is gone, and answers
 * whether it did. `what` words what did not happen, by the title of what it was on.
 */
export type SayElsewhere = (
	what: (of: { title: string }) => string,
	why: string,
	typed?: string,
) => boolean;

/** What an act is on: a recipe, or what is none, as a meal of only words (#993) or a Food (#995). */
export interface ActedOn {
	/** The recipe, where there is one to open. */
	branchId?: string;
	/** Undefined until it is read, where an act can be pressed before. Empty where `what` names nothing. */
	title?: string;
}

/**
 * For a piece of the page that acts on something of the cook's. Call it once as the component
 * is made, and what it returns as each act is pressed: the recipe is the one it
 * was pressed on. The refusal is then said here (`false`), or on a card where
 * the cook has gone from this piece, or this piece to another recipe (`true`).
 *
 * A piece holding several recipes says which as the act is pressed.
 */
export function refusedElsewhere(
	about: () => ActedOn & {
		/** What this piece has to be on still for the refusal to be said here, where not the recipe. */
		place?: string;
		/** The place it would be said is going, or gone, though this piece is not. */
		leaving?: boolean;
	},
): (on?: ActedOn) => SayElsewhere {
	const passing = saidInPassing();
	let here = true;
	const placeNow = () => {
		const { place, branchId } = about();
		return place ?? branchId;
	};
	/** The place a refusal was last said at here. */
	let saidOn: string | undefined;
	onDestroy(() => {
		here = false;
		passing.gone();
	});
	// This piece can stay while the recipe under it goes.
	$effect(() => {
		const { leaving } = about();
		if (leaving || (saidOn !== undefined && saidOn !== placeNow())) untrack(passing.gone);
	});
	return (on = about()) => {
		passing.forget();
		const { branchId, title } = on;
		const place = placeNow();
		const stillTheirs = sameCook();
		return (what, why, typed) => {
			const refused = {
				branchId,
				title: title === undefined ? m.unsaid_recipe_left() : what({ title }),
				why,
				typed,
			};
			if (here && !about().leaving && placeNow() === place) {
				saidOn = place;
				passing.said(() => sayLater(refused));
				return false;
			}
			if (stillTheirs()) sayLater(refused);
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
	forgotten += 1;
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

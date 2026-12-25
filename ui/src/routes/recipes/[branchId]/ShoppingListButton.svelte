<!--
	Onto the Shopping List (#73, ADR 0024), as one of the four acts under Start
	cooking (#649, option A). A button and not a link while the recipe is not
	on the list: adding is one act that finishes here. What it stores is the
	choosing — the Branch, at whatever Version it is on when the list is next
	read.

	Once the recipe is on the list it is a link to the list, filled, saying so
	(`en-short-A-phone.html?state=added`). Taking it back off is the Undo the
	page offers beside what was added (U12), and the list's own business after
	that; a second tap on the same button taking the recipe off again was the
	surprise the UX audit's U12 rules out.

	Whether the recipe is on the list is the recipe screen's to know, since the
	list's amount is what the page opens at (#109); this only changes it. Until
	the screen knows, the button waits, disabled: adding a recipe the list
	already holds would move its amount (#834).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import type { Wanted } from '#lib/how-much.js';
	import { putOnTheList } from '#lib/listed-amounts.js';
	import ActIcon from './ActIcon.svelte';

	interface Props {
		branchId: string;
		/**
		 * The recipe's title, which a refusal said on another page names it by
		 * (#945), or nothing until the page has read it.
		 */
		title: string | undefined;
		/** What the page is scaled to, or null where it is as written. */
		scaledTo: Wanted;
		/**
		 * When the recipe was opened, in the order of `listed-amounts.ts`. The
		 * amount added is the one on screen, so it stands over any chosen before
		 * that, and one chosen here since and still being read comes after it
		 * (#951). Asked at the press, since the page may be opened again.
		 */
		openedAt: () => number;
		/**
		 * Whether the recipe is on the list, or undefined until that is known:
		 * the button adds only once it knows the recipe is off it (#834).
		 */
		onTheList: boolean | undefined;
		/**
		 * A recipe was found or put on the list. It names the recipe, since the
		 * page may show another by the time the list answers (#935).
		 */
		onListed: (branchId: string, on: boolean) => void;
		/**
		 * It has just gone on the list from here, with how many of the list's
		 * lines came from it, so the page can say what went. Counted off the
		 * list's answer: a line naming another recipe puts that recipe's own
		 * lines on the list, never itself (#50).
		 */
		onAdded: (lines: number) => void;
		/**
		 * Why it did not go on the list, for the page to say while the cook is
		 * still on it (#993), and nothing as the button is pressed again.
		 */
		onRefused: (why: string | undefined) => void;
	}

	let { branchId, title, scaledTo, openedAt, onTheList, onListed, onAdded, onRefused }: Props =
		$props();

	const kamosu = useKamosu();
	const elsewhere = refusedElsewhere(() => ({ branchId, title }));
	let adding = $state(false);

	async function add() {
		// The recipe and the amount as pressed: the page may go to another
		// recipe while the list is read, and that one was not asked for (#935).
		const asked = branchId;
		const amount = scaledTo;
		const opened = openedAt();
		const sayElsewhere = elsewhere();
		adding = true;
		onRefused(undefined);
		try {
			// At the amount on screen (#109): what the errands scaler is for.
			const pressed = await putOnTheList(asked, amount, {
				openedAt: opened,
				// The list again, as the tap is made (#834): another device may have
				// put the recipe on it since the page read it, and adding it here
				// would move its amount, and Undo would take it off. Then nothing is
				// added, and the button says it is on the list.
				onIt: async () =>
					(await kamosu.getShoppingList({})).chosen.some((entry) => entry.branch_id === asked),
				write: (shopping_yield, beside) =>
					kamosu.addToShoppingList({
						branch_id: asked,
						...(shopping_yield ? { shopping_yield } : {}),
						...beside,
					}),
			});
			// What was pressed since stands, and has said so itself (#964).
			if (pressed.kind === 'overtaken') return;
			onListed(asked, true);
			if (pressed.kind === 'added')
				onAdded(
					pressed.answer.rows.flatMap((row) => row.lines).filter((line) => line.branch_id === asked)
						.length,
				);
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			if (!sayElsewhere(m.unsaid_listed, error.message)) onRefused(error.message);
		} finally {
			adding = false;
		}
	}
</script>

{#if onTheList}
	<a href="/shopping" class="main-button act-stack">
		<ActIcon name="onList" />{m.recipe_act_on_list()}
	</a>
{:else}
	<button
		type="button"
		disabled={adding || onTheList === undefined}
		aria-busy={adding || onTheList === undefined ? 'true' : undefined}
		class="second-button act-stack"
		onclick={add}
	>
		<ActIcon name="shopping" />{m.recipe_act_shopping()}
	</button>
{/if}

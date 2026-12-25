<!--
	"Plan this" (#486, #487): put the recipe on a day of your Meal Plan, or on
	a week with no day yet, at a Yield.

	**Chosen on 31 October 2026**, sheet 2 of the prototype recorded on #486:
	the days ahead as a list, today first, each saying what is already planned
	on it, with a heading at each week that stays in view while its days
	scroll. #487's option A put a row for any day of each week at the top of
	its days, and "Show 3 more weeks" at the foot (`PlanPicker`). Below the
	list, the recipe page's own "how much" picker, starting at the recipe as
	written.

	It plans the Branch on screen, so a cook choosing between a recipe's
	versions plans the one they are reading.

	Its title names what is planned, "Plan Margherita pizza", in full ink,
	where a faint "PLAN THIS" stood above the name (PL4 of the UX audit; panel
	A of #654's prototype, 27 November 2026).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import HowMuch from '#lib/HowMuch.svelte';
	import PlanPicker from '#lib/PlanPicker.svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import { planItFor } from '#lib/plan-where.js';
	import type { Wanted, Written, YieldNouns } from '#lib/how-much.js';
	import type { Where } from '#lib/plan-days.js';
	import { stillOnThePage } from '#lib/still-here.js';

	interface Props {
		branchId: string;
		title: string;
		written: Written;
		/** The noun for one and for many, from the Core (#705). */
		nouns?: YieldNouns;
		/**
		 * Planned: where, at what, and the Planned Meal it made, which Undo
		 * takes off again. Null where the write answered none. `stillHere` is
		 * false where this sheet was closed first (#946).
		 */
		onPlanned: (
			where: Where,
			wanted: Wanted,
			plannedMealId: string | null,
			stillHere: boolean,
		) => void;
		onClose: () => void;
	}

	let { branchId, title, written, nouns, onPlanned, onClose }: Props = $props();

	const kamosu = useKamosu();
	const elsewhere = refusedElsewhere(() => ({ branchId, title }));
	const stillHere = stillOnThePage();
	const uid = $props.id();

	let chosen = $state<Where | null>(null);
	let wanted = $state<Wanted>(null);
	let working = $state(false);
	let failed = $state(false);

	async function plan() {
		if (!chosen || working) return;
		working = true;
		const sayElsewhere = elsewhere();
		try {
			const answer = await kamosu.planRecipe({
				branch_id: branchId,
				...chosen,
				...(wanted ? { planned_yield: wanted } : {}),
			});
			onPlanned(chosen, wanted, answer.planned_meal?.planned_meal_id ?? null, stillHere());
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			failed = !sayElsewhere(m.unsaid_planned, m.plan_write_failed());
		} finally {
			working = false;
		}
	}
</script>

<SheetFrame labelledby="{uid}-title" tall={88} class="flex flex-col bg-ground" onclose={onClose}>
	<div class="min-h-0 flex-1 overflow-y-auto px-gutter pt-4 pb-4">
		<h3 id="{uid}-title" class="font-display text-title font-semibold">
			{m.plan_this_title({ title })}
		</h3>
		<PlanPicker {chosen} {branchId} joining={title} onchoose={(where) => (chosen = where)} />
		<div class="mt-4 border-t border-rule pt-3">
			<HowMuch {written} {wanted} {nouns} room="page" onchoose={(next) => (wanted = next)} />
		</div>
		{#if failed}
			<p class="mt-3 text-read text-support" role="alert">{m.plan_write_failed()}</p>
		{/if}
	</div>
	<div class="grid gap-2 border-t border-rule px-gutter py-3">
		<button
			type="button"
			class="main-button w-full"
			disabled={!chosen || working}
			onclick={() => void plan()}
		>
			{chosen ? planItFor(chosen) : m.plan_choose_a_day()}
		</button>
		<button type="button" class="second-button w-full" onclick={onClose}>
			{m.plan_cancel()}
		</button>
	</div>
</SheetFrame>

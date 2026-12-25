<!--
	Moving a Planned Meal, or planning it again (#487): the list of days and
	weeks "Plan this" uses, and one button.

	**Chosen on 31 October 2026**, as drawn in the prototype recorded on #487:
	under the meal's name, where it is now, or that it stays there too, and at
	what amount; then the list; then "Move it to <day>" or "Plan it again for
	<day>", which waits until something is chosen. Planning again keeps the
	original where it is, and the copy keeps its amount.

	Its title says what it does to which meal, "Move Margherita pizza", in
	full ink, where a faint "MOVE" stood above the name (option A of #717's
	prototype, 27 November 2026).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import PlanPicker from '#lib/PlanPicker.svelte';
	import { OperationError } from '#lib/api/client.js';
	import type { GetMealPlanOutput } from '#lib/api/catalogue.js';
	import { saidOf } from '#lib/how-much.js';
	import { whereOf, type Where } from '#lib/plan-days.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import { actedOn, mealName, moveItTo, planAgainFor, whereSaid } from '#lib/plan-where.js';

	type Meal = GetMealPlanOutput['planned_meals'][number];

	interface Props {
		meal: Meal;
		/** Planning it again, rather than moving it. */
		again: boolean;
		/** Chosen: the write is the Plan's, which says what it did. */
		onChosen: (where: Where) => Promise<void>;
		onClose: () => void;
	}

	let { meal, again, onChosen, onClose }: Props = $props();

	const elsewhere = refusedElsewhere(() => ({ ...actedOn(meal), place: meal.planned_meal_id }));
	const uid = $props.id();
	let chosen = $state<Where | null>(null);
	let working = $state(false);
	let failed = $state(false);

	const now = $derived(whereSaid(whereOf(meal)));
	const amount = $derived(
		meal.planned_yield && saidOf(meal.planned_yield, meal.written_yield, meal.yield_nouns),
	);

	async function go() {
		if (!chosen || working) return;
		working = true;
		const sayElsewhere = elsewhere();
		const what = again ? m.unsaid_planned : m.unsaid_moved;
		try {
			await onChosen(chosen);
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			failed = !sayElsewhere(what, m.plan_write_failed());
		} finally {
			working = false;
		}
	}
</script>

<SheetFrame labelledby="{uid}-title" tall={88} class="flex flex-col bg-ground" onclose={onClose}>
	<div class="min-h-0 flex-1 overflow-y-auto px-gutter pt-4 pb-4">
		<h3 id="{uid}-title" class="font-display text-title font-semibold">
			{again
				? m.plan_again_title({ title: mealName(meal) })
				: m.plan_move_title({ title: mealName(meal) })}
		</h3>
		<p class="mt-2 text-read text-ink-2">
			{#if !again}
				{m.plan_now_on({ where: now })}
			{:else if amount}
				{m.plan_stays_on_amount({ where: now, amount })}
			{:else}
				{m.plan_stays_on({ where: now })}
			{/if}
		</p>
		<PlanPicker
			{chosen}
			skip={again ? undefined : meal.planned_meal_id}
			branchId={meal.branch_id}
			joining={mealName(meal)}
			onchoose={(where) => (chosen = where)}
		/>
		{#if failed}
			<p class="mt-3 text-read text-support" role="alert">{m.plan_write_failed()}</p>
		{/if}
	</div>
	<div class="grid gap-2 border-t border-rule px-gutter py-3">
		<button
			type="button"
			class="main-button w-full"
			disabled={!chosen || working}
			onclick={() => void go()}
		>
			{#if !chosen}
				{m.plan_choose_a_day()}
			{:else if again}
				{planAgainFor(chosen)}
			{:else}
				{moveItTo(chosen)}
			{/if}
		</button>
		<button type="button" class="second-button w-full" onclick={onClose}>
			{m.plan_cancel()}
		</button>
	</div>
</SheetFrame>

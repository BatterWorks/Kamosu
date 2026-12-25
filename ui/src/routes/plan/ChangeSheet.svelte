<!--
	A Planned Meal's sheet (#486, #487): how much of it, opening it at that
	amount, moving it, planning it again, its place in its list, and taking it
	off the plan. Chosen with the Plan on 31 October 2026, as drawn: the recipe
	page's own "how much" picker, which saves as it is tapped, a large button
	that opens the recipe at what is planned, then Move and Plan again side by
	side (#487, option A), Earlier and Later where its list holds more than
	one, and the taking off below, in the colour of a thing that removes.

	Written words have no Yield and nothing to open: their sheet holds the
	words to change, saved on Done.

	A recipe that can no longer be read has no Yield to change, nothing to
	open and nothing to plan again, so its sheet says why and offers to move it
	or take it off.

	Under "how much", what it sent to the Shopping List and when, and what the
	next send would do now (#488).

	Its title is the meal's name in full ink, with where it stands under it,
	"On Saturday 28 November", where a faint line of capitals naming the day
	stood above a smaller name (option A of #717's prototype, 27 November
	2026).
-->
<script module lang="ts">
	/** Counts the amounts chosen for each meal, in this sheet and the ones closed before it. */
	const amounts = new Map<string, number>();
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { longest } from '#lib/longest.js';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import HowMuch from '#lib/HowMuch.svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import type { GetMealPlanOutput } from '#lib/api/catalogue.js';
	import { aPlannedDay } from '#lib/dates.js';
	import { saidOf, type Wanted } from '#lib/how-much.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import { stillOnThePage } from '#lib/still-here.js';
	import { actedOn, mealName, whereStands } from '#lib/plan-where.js';
	import { today, whereOf } from '#lib/plan-days.js';
	import { TICK, amountOf, sentOf } from '#lib/plan-sent.js';

	type Meal = GetMealPlanOutput['planned_meals'][number];

	interface Props {
		meal: Meal;
		/** Its place in its list, from 0, and how many the list holds. */
		place: number;
		count: number;
		/** Where opening it goes: the recipe at its planned Yield. */
		opens: string;
		/** A write landed: the meal as it now stands, or null once it is off the plan. */
		landed: (id: string, now: Omit<Meal, 'cooked'> | null) => void;
		/** Put it at another place in its own list. */
		onOrder: (position: number) => Promise<void>;
		onMove: () => void;
		onAgain: () => void;
		onClose: () => void;
	}

	let { meal, place, count, opens, landed, onOrder, onMove, onAgain, onClose }: Props = $props();

	const kamosu = useKamosu();
	/** A sheet opened since the answer was asked for is not this one's to close (#995). */
	const stillHere = stillOnThePage();
	const uid = $props.id();
	let failed = $state(false);
	/**
	 * The words as typed in the sheet, saved on Done: a read again landing
	 * mid-word must not overwrite them. Until something is typed the box shows
	 * the meal's own. Opened again before its new words were answered, it would
	 * otherwise send the old ones back on Done (#995).
	 */
	let edited = $state<string | undefined>(undefined);
	const words = $derived(edited ?? meal.words ?? '');

	const elsewhere = refusedElsewhere(() => ({ ...actedOn(meal), place: meal.planned_meal_id }));

	async function choose(wanted: Wanted) {
		const { planned_meal_id } = meal;
		const sayElsewhere = elsewhere();
		const choice = (amounts.get(planned_meal_id) ?? 0) + 1;
		amounts.set(planned_meal_id, choice);
		try {
			const answer = await kamosu.setPlannedYield({ planned_meal_id, planned_yield: wanted });
			failed = false;
			landed(planned_meal_id, answer.planned_meal);
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			// One refused after a later was chosen is not the one to say.
			if (choice === amounts.get(planned_meal_id))
				failed = !sayElsewhere(m.unsaid_plan_changed, m.plan_write_failed());
		}
	}

	async function takeOff() {
		const { planned_meal_id } = meal;
		const sayElsewhere = elsewhere();
		try {
			await kamosu.removePlannedMeal({ planned_meal_id });
			landed(planned_meal_id, null);
			if (stillHere()) onClose();
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			failed = !sayElsewhere(m.unsaid_unplanned, m.plan_write_failed());
		}
	}

	async function order(position: number) {
		const sayElsewhere = elsewhere();
		try {
			await onOrder(position);
			failed = false;
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			failed = !sayElsewhere(m.unsaid_moved, m.plan_write_failed());
		}
	}

	async function done() {
		const typed = words.trim();
		const { planned_meal_id } = meal;
		if (meal.words !== null && typed && typed !== meal.words) {
			const sayElsewhere = elsewhere();
			try {
				const answer = await kamosu.setPlannedWords({ planned_meal_id, words: typed });
				landed(planned_meal_id, answer.planned_meal);
			} catch (error: unknown) {
				if (!(error instanceof OperationError)) throw error;
				failed = !sayElsewhere(m.unsaid_plan_changed, m.plan_write_failed(), typed);
				return;
			}
		}
		if (stillHere()) onClose();
	}

	const amount = $derived(saidOf(meal.planned_yield, meal.written_yield, meal.yield_nouns));
	const sent = $derived(sentOf(meal));
	const stands = $derived(whereStands(whereOf(meal)));
</script>

<SheetFrame labelledby="{uid}-title" tall={85} class="flex flex-col bg-ground" onclose={onClose}>
	<div class="min-h-0 flex-1 overflow-y-auto px-gutter pt-4 pb-4">
		<h3 id="{uid}-title" class="font-display text-title font-semibold">
			{mealName(meal)}
		</h3>
		<p class="mt-1 text-read text-ink-2">{stands}</p>
		{#if meal.words !== null}
			<label class="mt-4 block text-label text-ink-2 uppercase" for="{uid}-words"
				>{m.plan_words_label()}</label
			>
			<input
				id="{uid}-words"
				class="mt-2 block min-h-12 w-full rounded-sm border border-rule bg-card px-3 text-body text-ink"
				bind:value={() => words, (typed) => (edited = typed)}
				maxlength={longest('set_planned_words', 'words')}
			/>
			<p class="mt-2 text-read text-ink-2">{m.plan_words_kept()}</p>
		{:else if meal.gone}
			<p class="mt-3 text-read text-ink-2">{m.plan_gone_explained()}</p>
		{:else}
			<div class="mt-4 border-t border-rule pt-3">
				<HowMuch
					written={meal.written_yield}
					wanted={meal.planned_yield}
					nouns={meal.yield_nouns}
					room="page"
					onchoose={(wanted) => void choose(wanted)}
				/>
			</div>
			<p class="mt-3 flex items-start gap-2 text-read text-ink-2">
				{#if meal.sent_factor !== null && meal.sent_at !== null}
					<svg
						viewBox="0 0 24 24"
						class="mt-[3px] h-[18px] w-[18px] shrink-0 text-support-2"
						fill="none"
						stroke="currentColor"
						stroke-width="2.2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"><path d={TICK} /></svg
					>
					<span>
						{m.plan_sent_on({
							amount: amountOf(meal.written_yield, meal.sent_factor, meal.yield_nouns),
							day: aPlannedDay(today(new Date(meal.sent_at))),
						})}
						{#if sent.kind === 'more'}
							{m.plan_sent_raised({
								amount: amountOf(meal.written_yield, sent.more, meal.yield_nouns),
							})}
						{:else if sent.kind === 'fewer'}
							{m.plan_sent_lowered()}
						{/if}
					</span>
				{:else}
					{m.plan_not_sent_yet()}
				{/if}
			</p>
		{/if}
		{#if failed}
			<p class="mt-3 text-read text-support" role="alert">{m.plan_write_failed()}</p>
		{/if}
	</div>
	<div class="grid gap-2 border-t border-rule px-gutter py-3">
		{#if meal.words === null && !meal.gone}
			<a href={opens} class="main-button w-full" data-sheet-focus>
				{amount ? m.plan_open_for({ amount }) : m.plan_open()}
			</a>
		{/if}
		<div class="grid grid-cols-2 gap-2">
			<button type="button" class="second-button" onclick={onMove}>{m.plan_move()}</button>
			{#if !meal.gone}
				<button type="button" class="second-button" onclick={onAgain}>{m.plan_again()}</button>
			{/if}
		</div>
		{#if count > 1}
			<div class="grid grid-cols-2 gap-2">
				<button
					type="button"
					class="second-button"
					disabled={place === 0}
					onclick={() => void order(place - 1)}
				>
					<span aria-hidden="true">↑&nbsp;</span>{m.plan_earlier()}
				</button>
				<button
					type="button"
					class="second-button"
					disabled={place === count - 1}
					onclick={() => void order(place + 1)}
				>
					<span aria-hidden="true">↓&nbsp;</span>{m.plan_later()}
				</button>
			</div>
			<p class="text-read text-ink-2" aria-live="polite">
				{meal.day
					? m.plan_place_on_day({ place: place + 1, count })
					: m.plan_place_any({ place: place + 1, count })}
			</p>
		{/if}
		<button
			type="button"
			class="min-h-12 text-read text-support underline"
			onclick={() => void takeOff()}
		>
			{m.plan_take_off()}
		</button>
		<button
			type="button"
			class="min-h-12 text-read text-accent underline"
			onclick={() => void done()}
		>
			{m.plan_done()}
		</button>
	</div>
</SheetFrame>

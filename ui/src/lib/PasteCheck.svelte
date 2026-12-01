<!--
	What Kamosu made of a pasted recipe, before anything is filled in (#94):
	the counts, the split drawn, and the split moveable.

	THE GUESS IS NEVER APPLIED SILENTLY. Measured on the real 86-recipe export,
	the boundary lands exactly on 77.5% of recipes and within one line on 95%.
	The 5% is why this exists at all: it names the counts, draws the split,
	and lets it be moved. A parser right four times in five and silent the
	fifth is worse than one that says so.

	Moving the split re-splits an answer already held. No line is read a second
	time and no request is made. It is off by one line on 95%, so the ordinary
	correction is one line (hence the two buttons) and the occasional one is a
	long way (hence *Choose the line*, where every line can take the split).

	The lines are plain text to read until *Choose the line* is pressed (#763,
	option B chosen on 1 December 2026): then each is a row to tap, and tapping
	one, or Cancel, puts the text back.

	Two places draw it (#175): the writing screen's paste sheet, and the sheet
	the add sheet on Recipes raises, for pasted text or a PDF (#176). Each says its own title line and its own buttons
	around it, because one fills a page and the other makes a recipe.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { ReadPastedRecipeOutput } from '#lib/api/catalogue.js';

	interface Props {
		pasted: ReadPastedRecipeOutput;
		/** Where the method starts: seeded from the answer, then moved by hand. */
		boundary: number;
	}

	let { pasted, boundary = $bindable() }: Props = $props();

	const above = $derived(pasted.lines.slice(0, boundary));
	const below = $derived(pasted.lines.slice(boundary));
	/** The counts it names. A Section is neither an ingredient nor a step. */
	const countOf = (rows: { kind: string }[]) => rows.filter((row) => row.kind === 'line').length;
	const sections = $derived(pasted.lines.filter((row) => row.kind === 'section').length);

	/** Whether the lines are rows, one of which is to be tapped. */
	let choosing = $state(false);
	let methodHeading = $state<HTMLElement | undefined>(undefined);

	const QUIET = 'quiet-button flex-auto';

	/**
	 * A thumb that bounces lands a second tap on the same spot, where the
	 * buttons have just changed: Cancel would move the split too. A tap that
	 * soon after a change is the bounce, and is passed over. The time is the
	 * cooking screen's, measured there (#681).
	 */
	const BOUNCE_MS = 350;
	let changedAt = -Infinity;
	const bounced = () => performance.now() - changedAt < BOUNCE_MS;

	function move(by: 1 | -1) {
		if (bounced()) return;
		boundary = Math.min(pasted.lines.length, Math.max(0, boundary + by));
	}

	function toggleChoosing() {
		if (bounced()) return;
		changedAt = performance.now();
		choosing = !choosing;
	}

	/**
	 * The method starts at this line. The rows are text again, so the caret
	 * and the eye go to the heading the line now stands under.
	 */
	async function startAt(line: number) {
		boundary = line;
		choosing = false;
		await tick();
		methodHeading?.focus({ preventScroll: true });
		methodHeading?.scrollIntoView?.({ block: 'center' });
	}

	/** The line each move takes across, which is said with it; none where it cannot move. */
	const intoMethod = $derived(above.at(-1)?.text);
	const intoIngredients = $derived(below[0]?.text);

	const lookOf = (row: { kind: string }) =>
		row.kind === 'section' ? 'text-label text-ink-2 uppercase' : 'text-line text-ink';
</script>

<p class="mt-1 text-read text-ink-2">
	{m.write_paste_made({ ingredients: countOf(above), steps: countOf(below) })}
	{#if sections > 0}
		{m.write_paste_headings({ headings: sections })}
	{/if}
</p>

<div class="mt-3">
	<span class="text-label text-ink-2 uppercase" aria-live="polite">
		{choosing ? m.write_paste_choosing() : m.write_paste_boundary()}
	</span>
	<div class="mt-2 flex flex-wrap gap-2">
		{#if !choosing}
			<button
				type="button"
				class="{QUIET} text-ink-2"
				aria-label={intoMethod === undefined
					? undefined
					: m.write_paste_earlier_moves({ line: intoMethod })}
				disabled={boundary === 0}
				onclick={() => move(-1)}
			>
				{m.write_paste_earlier()}
			</button>
			<button
				type="button"
				class="{QUIET} text-ink-2"
				aria-label={intoIngredients === undefined
					? undefined
					: m.write_paste_later_moves({ line: intoIngredients })}
				disabled={boundary >= pasted.lines.length}
				onclick={() => move(1)}
			>
				{m.write_paste_later()}
			</button>
		{/if}
		<!-- One button whose word changes, so the caret stays on it. -->
		<button
			type="button"
			class="{QUIET} {choosing ? 'text-ink-2' : 'text-accent'}"
			onclick={toggleChoosing}
		>
			{choosing ? m.write_cancel() : m.write_paste_choose()}
		</button>
	</div>
</div>

<!--
	Every line, in the order it was pasted, on the side it landed. While
	choosing, each one takes the split itself, so a boundary eight lines out
	is one tap rather than eight, and the row is a real button, so it is
	reachable from a keyboard.
-->
<h3 class="mt-4 font-display text-label font-semibold text-accent uppercase">
	{m.recipe_ingredients()}
</h3>
{@render rows(above, 0, m.write_empty_ingredients())}
<h3
	bind:this={methodHeading}
	tabindex="-1"
	class="mt-3 border-t border-rule pt-3 font-display text-label font-semibold text-accent uppercase"
>
	{m.recipe_method()}
</h3>
{@render rows(below, boundary, m.write_empty_steps())}

<!--
	What the paste said about the recipe rather than in it (#176): a
	description, serving suggestions. It is in neither list, so it is shown
	where it will land, and moving the split leaves it where it is.
-->
{#if pasted.note}
	<h3
		class="mt-3 border-t border-rule pt-3 font-display text-label font-semibold text-accent uppercase"
	>
		{m.write_paste_note()}
	</h3>
	<p class="py-1 text-read whitespace-pre-wrap text-ink-2">{pasted.note}</p>
{/if}

{#snippet rows(lines: ReadPastedRecipeOutput['lines'], from: number, empty: string)}
	{#if lines.length === 0}
		<p class="py-1 text-read text-ink-2">{empty}</p>
	{/if}
	<ul>
		{#each lines as row, index (from + index)}
			<li>
				{#if choosing}
					<button
						type="button"
						aria-label={m.write_paste_start_here({ line: row.text })}
						aria-current={from + index === boundary ? 'true' : undefined}
						data-kind={row.kind}
						class="paste-line {lookOf(row)}"
						onclick={() => startAt(from + index)}
					>
						<span class="min-w-0">{row.text}</span>
					</button>
				{:else}
					<p
						class="py-[2px] {row.kind === 'section' ? 'mt-[6px]' : ''} {lookOf(row)} leading-[1.35]"
					>
						{row.text}
					</p>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

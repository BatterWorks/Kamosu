<!--
	The recipe changed while the edit screen was open (#852): on Save, what
	changed, and the choice between the two.

	Option A of 22 December 2026 (`A-many.html`), a panel in the save sheet's
	place. The list scrolls by itself, so the choices never leave the panel.

	It is the one list of differences Kamosu draws, and ADR 0014 says why.
	Nothing here merges the two: a cook who wants both goes back to editing and
	writes the change in, and what they wrote in leaves the list.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import type { ChangedSinceOutput } from '#lib/api/catalogue.js';
	import { aClock, aMoment } from '#lib/dates.js';
	import type { Change } from './meanwhile';

	interface Props {
		since: ChangedSinceOutput;
		/** What a save would take out of the recipe (`leaving`). */
		changes: Change[];
		/** The reader, whose own saves it says "you" of. */
		me: string | undefined;
		/** What the save it stopped would have made. */
		making: 'version' | 'copy' | 'variation';
		saving: boolean;
		onKeep: () => void;
		onStartAgain: () => void;
		onBack: () => void;
	}

	let { since, changes, me, making, saving, onKeep, onStartAgain, onBack }: Props = $props();

	const saved = $derived.by(() => {
		const { hand_id, hand_name, created_at } = since.newest_save;
		const today = new Date(created_at).toDateString() === new Date().toDateString();
		// Said whole where it is yours: "you" is "ti" after "por".
		if (hand_id === me) {
			return today
				? m.meanwhile_you_at({ time: aClock(created_at) })
				: m.meanwhile_you_on({ when: aMoment(created_at) });
		}
		const who = hand_name ?? m.thread_unnamed_hand();
		return today
			? m.meanwhile_who_at({ who, time: aClock(created_at) })
			: m.meanwhile_who_on({ who, when: aMoment(created_at) });
	});

	/** What a row is about, and whether it came or went. */
	const heading = ({ what, was, now, instead }: Change) =>
		instead || (was !== null && now !== null)
			? what
			: `${what} · ${was === null ? m.meanwhile_added() : m.meanwhile_out()}`;

	const KEEP = {
		version: m.meanwhile_keep,
		copy: m.meanwhile_keep_copy,
		variation: m.meanwhile_keep_variation,
	} as const;
	/** What becomes of the changes listed, once the cook's own version is kept. */
	const kept = $derived.by(() => {
		const one = changes.length === 1;
		const { hand_id, hand_name, alone } = since.newest_save;
		// Named only where every change is theirs.
		const who = alone && hand_id !== me ? hand_name : null;
		if (making === 'variation')
			return one ? m.meanwhile_keep_variation_said_one() : m.meanwhile_keep_variation_said();
		if (making === 'copy') {
			if (one) return m.meanwhile_keep_copy_said_one();
			return who ? m.meanwhile_keep_copy_said_who({ who }) : m.meanwhile_keep_copy_said();
		}
		if (one) return m.meanwhile_keep_said_one();
		return who ? m.meanwhile_keep_said_who({ who }) : m.meanwhile_keep_said();
	});
</script>

<SheetFrame
	label={m.meanwhile_title()}
	tall={88}
	class="flex flex-col overflow-y-auto bg-ground px-gutter pt-4"
	onclose={() => {
		if (!saving) onBack();
	}}
>
	<h2 class="shrink-0 font-display text-list-title font-semibold text-ink">
		{m.meanwhile_title()}
	</h2>
	<p class="mt-1 shrink-0 text-body">{saved}</p>
	<!-- It scrolls, so the keyboard has to be able to reach it. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="mt-3 min-h-[64px] overflow-y-auto border border-rule bg-card px-3"
		role="region"
		aria-label={m.meanwhile_list()}
		tabindex="0"
	>
		<ul>
			{#each changes as change, index (index)}
				<li class="border-b border-rule py-[10px] wrap-anywhere last:border-b-0">
					<span class="block text-label text-ink-2 uppercase">
						{heading(change)}
					</span>
					{#if change.was !== null}
						<del class="block text-read whitespace-pre-wrap text-ink-2">{change.was}</del>
					{/if}
					{#if change.now !== null}
						<span class="block text-body whitespace-pre-wrap text-ink">{change.now}</span>
					{/if}
					{#if change.instead}
						<span class="block text-read text-ink">{change.instead}</span>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
	<p class="mt-4 shrink-0 text-read text-ink">{kept}</p>
	<button
		type="button"
		class="mt-[6px] main-button w-full shrink-0"
		disabled={saving}
		aria-busy={saving ? 'true' : undefined}
		onclick={onKeep}
	>
		{saving ? m.write_saving() : KEEP[making]()}
	</button>
	<p class="mt-4 shrink-0 text-read text-ink">{m.meanwhile_again_said()}</p>
	<button
		type="button"
		class="mt-[6px] second-button w-full shrink-0 loses"
		disabled={saving}
		onclick={onStartAgain}
	>
		{m.meanwhile_again()}
	</button>
	<button
		type="button"
		class="mt-4 mb-3 second-button w-full shrink-0"
		disabled={saving}
		onclick={onBack}
	>
		{m.meanwhile_back()}
	</button>
</SheetFrame>

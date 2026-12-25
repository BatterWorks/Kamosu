<!--
	What an act that landed nothing says, where it was asked (#93, #117), and
	what a dropped file that started none says (#204).

	In the add sheet the cook may have gone back to the list, or into another
	way, before the answer: it is said there too, naming what was not added
	(#1000).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Refusal from '#lib/Refusal.svelte';
	import type { Adding, Way } from './adding.svelte';

	interface Props {
		adding: Adding;
		/** Where in the add sheet this stands. Left out where it stands under the page's title. */
		at?: 'list' | Way;
		class?: string;
	}

	let { adding, at, class: spacing = 'mt-2' }: Props = $props();

	/** Said by name, where it was asked in another way than the one open. */
	const undone = $derived(
		at !== undefined && adding.asked?.way !== at ? adding.asked?.undone : undefined,
	);
</script>

{#if adding.failed}
	<p class="{spacing} text-read text-support" role="alert">
		{#if undone}<strong class="block font-semibold">{undone}</strong>{/if}
		<Refusal words={adding.failed} />
	</p>
{:else if adding.waiting}
	<p class="{spacing} text-read text-ink-2" role="status">{adding.waiting}</p>
{:else if adding.stillGoing}
	<p class="{spacing} text-read text-ink-2" role="status">
		{m.bring_in_still_going({ where: `${m.settings_title()} › ${m.settings_brought_in()}` })}
	</p>
{/if}

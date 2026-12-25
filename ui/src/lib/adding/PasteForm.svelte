<!--
	A whole recipe pasted as text, read, checked, and made (#175).

	This sits in the add sheet as one of its sources (#650),
	because you usually hold the text before any recipe page exists: making a
	title up first, only for the paste to replace it, was the long way round.
	It opens inside that sheet, as From a web page does.

	Reading asks `read_pasted_recipe`, which saves nothing. What it made is
	shown in `PasteSheet`, which `ToCheck` raises, as it does for a PDF (#176).

	On an instance with a Runner the text goes to Kamosu's AI agent instead,
	with no draft to sort (#278): the box says so and its button is Send. No
	sheet asks first, since the text is already in view. Whether there is a
	Runner is read again when the button is pressed.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Said from './Said.svelte';
	import WatchExamples from './WatchExamples.svelte';
	import type { Adding } from './adding.svelte';

	interface Props {
		adding: Adding;
		/**
		 * What is typed, which the place holding this form keeps: the form can go
		 * before the answer, and what was refused is still there to send again (#1000).
		 */
		text: string;
		/** Whether this box is the one last sent from, where the page has several. */
		mine?: boolean;
		/** Whether what was refused is this box's to say, where the page has several. */
		says?: boolean;
		/** The text is on its way. */
		onsend?: () => void;
	}

	let { adding, text = $bindable(), mine = true, says = true, onsend }: Props = $props();

	/** Said by a box opened again meanwhile, too. */
	const going = $derived(mine && adding.busy && adding.asked?.way === 'paste' && !adding.onASheet);

	function send() {
		onsend?.();
		void adding.text(text);
	}
</script>

<form
	class="grid gap-2"
	onsubmit={(event) => {
		event.preventDefault();
		send();
	}}
>
	<p class="text-read text-ink">
		{adding.runner ? m.plus_agent_paste_hint() : m.plus_paste_hint()}
	</p>
	<textarea
		bind:value={text}
		rows="8"
		data-sheet-focus
		aria-label={m.write_paste_label()}
		class="block w-full rounded-sm border border-ink-2 bg-card p-2 text-body text-ink"></textarea>
	{#if says}
		<Said {adding} at="paste" class="" />
		<WatchExamples {adding} />
	{/if}
	<button class="main-button w-full" disabled={adding.busy} aria-busy={going ? 'true' : undefined}>
		{#if adding.runner}
			{going ? m.send_doing() : m.send_do()}
		{:else}
			{going ? m.write_paste_reading() : m.write_paste_read()}
		{/if}
	</button>
</form>

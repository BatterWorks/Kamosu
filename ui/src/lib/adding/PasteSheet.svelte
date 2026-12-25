<!--
	What Kamosu made of a whole recipe, checked before it is made (#175): the
	title in a field of its own, the split drawn by `PasteCheck`, and "Make
	this recipe".

	Three things raise it: pasted text (`PasteForm`), a PDF chosen from the add
	sheet (#176), which `read_recipe_pdf` answers in the very shape a paste
	gets, and a link to a page with no recipe data on an instance with no
	Runner (#301), read from the page's own text and carrying the page as its
	Source. Neither saves anything until "Make this recipe" makes the recipe from
	its title and opens its writing screen with the lines filled in and unsaved.

	A recipe needs a title (#6), and a paste that carried none must be given
	one here, before the recipe exists.
-->
<script lang="ts">
	import { longest } from '#lib/longest.js';
	import { m } from '#lib/paraglide/messages.js';
	import Refusal from '#lib/Refusal.svelte';
	import type { ReadPastedRecipeOutput } from '#lib/api/catalogue.js';
	import type { PageReading } from '#lib/pasted.svelte.js';
	import PasteCheck from '#lib/PasteCheck.svelte';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import { drafted } from '#lib/pasted.svelte.js';
	import type { Adding } from './adding.svelte';

	interface Props {
		adding: Adding;
		/** What the reader made of it. */
		pasted: ReadPastedRecipeOutput | PageReading;
		/** The line over the sheet: which source this came from. */
		heading: string;
		/**
		 * What to say under it before anything else, or nothing. A link says
		 * why a check is asked of somebody who expected a recipe (#301).
		 */
		why?: string;
	}

	let { adding, pasted, heading, why }: Props = $props();

	const uid = $props.id();

	// Seeded once from the answer, then moved and typed by hand. A new answer
	// is a new sheet: whoever raises it draws it afresh.
	// svelte-ignore state_referenced_locally
	let boundary = $state(pasted.boundary);
	// svelte-ignore state_referenced_locally
	let title = $state(pasted.title?.trim() ?? '');

	/** What the button is held to, and Enter with it (#196). */
	const makeable = $derived(title.trim() !== '' && !adding.busy);
	const make = () => adding.paste(title, drafted(pasted, boundary));
	/** The sheet stays until the answer, as the photo's does, so a refusal is said here (#1000). */
	const making = $derived(adding.working === 'paste');
</script>

<SheetFrame
	labelledby="{uid}-called"
	tall={85}
	class="overflow-y-auto bg-ground px-gutter pt-4"
	onclose={adding.leaveSheet}
	onconfirm={() => {
		if (makeable) make();
	}}
>
	<p id="{uid}-called" class="text-label text-ink-2 uppercase">{heading}</p>
	{#if why}
		<p class="mt-2 text-read text-ink">{why}</p>
	{/if}
	<label class="mt-3 block">
		<span class="block text-label text-ink-2 uppercase">{m.write_title_label()}</span>
		<input
			bind:value={title}
			maxlength={longest('create_recipe', 'title')}
			required
			class="mt-1 min-h-12 w-full rounded-sm border border-rule bg-card px-3 text-body text-ink"
		/>
	</label>
	{#if (pasted.title ?? '').trim() === ''}
		<p class="mt-1 text-read text-ink-2">{m.plus_paste_no_title()}</p>
	{/if}
	<PasteCheck {pasted} bind:boundary />
	<p class="mt-4 text-read text-ink-2">{m.write_paste_fresh()}</p>
	<button
		type="button"
		class="mt-3 main-button w-full"
		disabled={!makeable}
		aria-busy={making ? 'true' : undefined}
		onclick={make}
	>
		{making ? m.write_saving() : m.plus_paste_make()}
	</button>
	{#if adding.failed}
		<p class="mt-2 text-read text-support" role="alert"><Refusal words={adding.failed} /></p>
	{/if}
	<button
		type="button"
		class="mt-2 second-button w-full"
		disabled={making}
		onclick={adding.leaveSheet}
	>
		{m.write_back()}
	</button>
</SheetFrame>

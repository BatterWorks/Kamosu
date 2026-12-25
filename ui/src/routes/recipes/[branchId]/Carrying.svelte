<!--
	What has been carried across from the other version and not yet saved, and
	the sheet that saves it. It becomes real only when an ordinary Version is
	saved — there is no other kind of save here. `marking.svelte.ts` holds the
	state, since the reading page it sits on can be swapped out for writing.
-->
<script lang="ts">
	import { longest } from '#lib/longest.js';
	import { m } from '#lib/paraglide/messages.js';
	import NeedsServer from '#lib/offline/NeedsServer.svelte';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import type { Marking } from './marking.svelte';
	import { between, type Words } from './divergence';

	interface Props {
		marking: Marking;
		/** Whose the other version is, named plainly. Left out where `words` is given. */
		otherKitchen?: string;
		/** What it says where the other recipe is an older Version (#211). */
		words?: Words;
	}

	let { marking, otherKitchen = '', words = undefined }: Props = $props();
	const say = $derived(words ?? between(otherKitchen));
</script>

{#if marking.taken.size > 0 || marking.stopped}
	<div
		class="fixed inset-x-0 bottom-tabbar z-30 mx-auto max-w-2xl border-t border-on-accent/25 bg-accent px-gutter py-3 text-on-accent"
	>
		<!-- Said here and not on the page, where it could be out of sight (#928). -->
		{#if marking.stopped}
			<div class="mb-2 text-body wrap-anywhere" role="alert">
				<p>{say.changed}</p>
				{#if marking.stopped.gone.length > 0}
					<p>{m.divergence_lines_gone({ lines: marking.stopped.gone.join(', ') })}</p>
				{/if}
				{#if marking.taken.size > 0}
					<p>{m.divergence_check_lines()}</p>
				{/if}
			</div>
		{/if}
		{#if marking.taken.size > 0}
			<p class="mb-2 text-read">
				{say.unsaved(marking.taken.size)}
			</p>
			<div class="flex gap-2">
				<!-- Saving a Version is editing the recipe: it waits for the server,
			     and what was carried across stays carried until then (#76). -->
				<NeedsServer
					label={m.divergence_save()}
					waiting={m.offline_waits_save()}
					onclick={marking.startSaving}
					shapeClass="second-button flex-1"
					lookClass=""
					idleClass="text-ink-2 opacity-55"
				/>
				<button type="button" onclick={marking.undoAll} class="quiet-button shrink-0 text-support">
					{m.divergence_undo()}
				</button>
			</div>
		{:else}
			<button type="button" onclick={marking.undoAll} class="second-button w-full">
				{m.plus_close()}
			</button>
		{/if}
	</div>
{/if}

{#if marking.saving}
	<SheetFrame
		label={m.divergence_save()}
		tall={78}
		class="overflow-y-auto bg-ground px-gutter pt-4"
		onclose={() => (marking.saving = false)}
	>
		<h3 class="font-display text-title font-semibold">{m.divergence_save()}</h3>
		<label class="mt-4 block text-label text-ink-2 uppercase" for="what-changed">
			{m.divergence_what_changed()}
		</label>
		<textarea
			id="what-changed"
			rows="3"
			bind:value={marking.changeNote}
			maxlength={longest('edit_recipe', 'change_note')}
			class="mt-1 w-full rounded-sm border border-rule bg-card p-3 text-body"></textarea>
		<p class="mt-2 text-read text-ink-2">
			{say.saveHint}
		</p>
		{#if marking.saved === 'failed'}
			<p class="mt-4 text-body text-support" role="alert">{m.divergence_save_failed()}</p>
		{/if}
		<NeedsServer
			label={marking.busy ? m.write_saving() : m.divergence_save()}
			waiting={m.offline_waits_save()}
			onclick={marking.save}
			busy={marking.busy}
			shapeClass="mt-4 main-button w-full"
			lookClass=""
			idleClass=""
		/>
		<button
			type="button"
			disabled={marking.busy}
			onclick={() => (marking.saving = false)}
			class="mt-2 second-button w-full"
		>
			{m.divergence_cancel()}
		</button>
	</SheetFrame>
{/if}

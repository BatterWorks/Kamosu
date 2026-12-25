<!--
	Your own pictures of the dish, and the way to put one on the recipe (#110,
	option B): among how the dish has actually gone, because that is what they
	are. Nothing at all when you have none, which is nearly always; and only in
	your own Branch, for the reason the Tags row is. `my-pictures.svelte.ts`
	holds which pictures are yours.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import NeedsServer from '#lib/offline/NeedsServer.svelte';
	import AttemptPhoto from '#lib/offline/AttemptPhoto.svelte';
	import PhotoToRecipe, { type Offered } from '#lib/PhotoToRecipe.svelte';
	import type { PromoteAttemptPhotographOutput } from '#lib/api/catalogue.js';
	import { stillOnThePage } from '#lib/still-here.js';

	interface Props {
		branchId: string;
		pictures: Offered[];
		/** `stillHere` is false where the row and its sheet had left the page first (#946). */
		onPromoted: (landed: PromoteAttemptPhotographOutput, stillHere: boolean) => void;
	}

	let { branchId, pictures, onPromoted }: Props = $props();

	const stillHere = stillOnThePage();

	/** The recipe a picture is being put on, while the sheet is open. */
	let promotingOn = $state<string | undefined>(undefined);
</script>

{#if pictures.length > 0}
	<div class="mt-3">
		<h3 class="mb-2 text-label text-ink-2 uppercase">{m.recipe_my_photos()}</h3>
		<ul class="flex flex-wrap gap-2">
			{#each pictures as picture (picture.attempt + picture.photograph)}
				<li>
					<AttemptPhoto id={picture.photograph} alt={m.promote_taken({ date: picture.taken })} />
				</li>
			{/each}
		</ul>
		<NeedsServer
			label={m.recipe_use_photo()}
			waiting={m.offline_waits_edit()}
			onclick={() => (promotingOn = branchId)}
			shapeClass="second-button mt-2 w-full"
			lookClass=""
			idleClass="text-ink-2 opacity-55"
		/>
	</div>
{/if}

{#if promotingOn !== undefined}
	<PhotoToRecipe
		{branchId}
		{pictures}
		onPromoted={(landed) => {
			// Not told to the page once it is on another recipe (#935).
			if (promotingOn === branchId) onPromoted(landed, stillHere());
			promotingOn = undefined;
		}}
		onClose={() => (promotingOn = undefined)}
	/>
{/if}

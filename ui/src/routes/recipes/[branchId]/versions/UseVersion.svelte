<!--
	Taking an older Version whole (#354): putting it back as the recipe,
	starting a variation from it, or, for somebody who does not write the
	recipe, keeping it as their own copy.

	CHOICE C OF 18 OCTOBER 2026, WITH CONFIRMATION. The acts are tiles at the
	foot of the older Version's page, and each opens this sheet, which says
	what will happen before it does. Putting back is confirmed here even
	though nothing is lost by it: the recipe the cook is standing in changes
	under them, and the sheet is where they are told the Thread keeps it.

	THE CORE DOES THE WORK. Each act is one call naming the Branch and the
	Version; the screen never rebuilds the content and saves it.

	A NAME ONLY WHERE ONE IS NEEDED. A variation always has one, since nothing
	else tells it from the recipe. A kept copy needs one only where the
	reader's Cookbook already holds its own copy of this recipe, which the
	Core answers as `keeping_needs_name`, and the sheet says why.

	WHAT THE CORE REFUSES IS SAID AS IT CAME, as in `RenameSheet`. A request
	that never reached Kamosu gets a plain failure line.
-->
<script lang="ts" module>
	export type Act = 'back' | 'variation' | 'keep';
</script>

<script lang="ts">
	import { longest } from '#lib/longest.js';
	import { m } from '#lib/paraglide/messages.js';
	import Refusal from '#lib/Refusal.svelte';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import type { ChangedSinceOutput } from '#lib/api/catalogue.js';
	import { joinedNames } from '#lib/cookbook.js';
	import { stillOnThePage } from '#lib/still-here.js';

	interface Props {
		act: Act;
		branchId: string;
		versionId: string;
		/** The older Version laid over the recipe, as the page read it. */
		compared: ChangedSinceOutput;
		/** When the Version was saved, as the page says it. */
		when: string;
		/**
		 * Where the act landed: the Branch the reader goes to now. `stillHere`
		 * is false where the page went elsewhere while it was on its way, which
		 * took this sheet with it (#940).
		 */
		onDone: (branchId: string, stillHere: boolean) => void;
		onClose: () => void;
	}

	let { act, branchId, versionId, compared, when, onDone, onClose }: Props = $props();

	const kamosu = useKamosu();
	const uid = $props.id();

	let name = $state('');
	let working = $state(false);
	let refused = $state<string | null>(null);
	const stillHere = stillOnThePage();

	/** The recipe as it stands is what each sentence names. */
	const title = $derived(compared.mine.content.title);
	const elsewhere = refusedElsewhere(() => ({ branchId, title }));
	/** What did not happen, where the refusal is said on another page (#945). */
	const NOT_DONE = {
		back: m.unsaid_put_back,
		variation: m.unsaid_variation,
		keep: m.unsaid_copy,
	};
	/** `?? false` because a phone may hold an answer read before #354. */
	const named = $derived(
		act === 'variation' || (act === 'keep' && (compared.keeping_needs_name ?? false)),
	);

	const heading = $derived(
		act === 'back'
			? m.older_put_back()
			: act === 'variation'
				? m.older_variation()
				: m.older_keep(),
	);

	const said = $derived.by(() => {
		if (act === 'back') return m.older_put_back_said({ title, when });
		if (act === 'variation') return m.older_variation_said({ title });
		if (named) return m.older_keep_named({ title });
		const whose = compared.mine;
		if (whose.mine && whose.arrived) return m.older_keep_said_sent({ title, when });
		const names = joinedNames(whose.cookbook.authors.map((author) => author.name));
		return m.older_keep_said_theirs({ title, when, names });
	});

	const does = $derived(
		act === 'back'
			? m.older_put_back_do()
			: act === 'variation'
				? m.write_variation_do()
				: m.older_keep_do(),
	);

	async function run() {
		if (working || (named && name.trim() === '')) return;
		working = true;
		refused = null;
		// Held here: by the time this answers, the page may be on another.
		const on = { branch_id: branchId, version_id: versionId };
		const notDone = NOT_DONE[act];
		const sayElsewhere = elsewhere();
		try {
			if (act === 'back') {
				await kamosu.putBackVersion(on);
				onDone(on.branch_id, stillHere());
			} else if (act === 'variation') {
				const started = await kamosu.startVariation({ ...on, name: name.trim() });
				onDone(started.branch_id, stillHere());
			} else {
				const kept = await kamosu.keepVersionAsCopy({
					...on,
					...(named ? { name: name.trim() } : {}),
				});
				onDone(kept.branch_id, stillHere());
			}
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			const why = error.reached ? error.message : m.older_act_failed();
			if (!sayElsewhere(notDone, why)) refused = why;
		} finally {
			working = false;
		}
	}
</script>

<SheetFrame
	labelledby="{uid}-title"
	tall={78}
	class="overflow-y-auto bg-ground px-gutter pt-4"
	onclose={() => {
		if (!working) onClose();
	}}
	onconfirm={() => void run()}
>
	<h3 id="{uid}-title" class="text-label text-ink-2 uppercase">{heading}</h3>
	<p class="mt-2 text-body">{said}</p>
	{#if named}
		<label class="mt-4 block">
			<span class="block text-label text-ink-2 uppercase">{m.write_variation_name()}</span>
			<input
				bind:value={name}
				maxlength={longest('start_variation', 'name')}
				data-sheet-focus
				class="mt-1 w-full rounded-sm border border-rule bg-card px-3 py-2 text-body"
			/>
		</label>
	{/if}
	{#if refused}
		<p class="mt-3 text-read text-support" role="alert"><Refusal words={refused} /></p>
	{/if}
	<button
		type="button"
		class="mt-4 main-button w-full"
		disabled={working || (named && name.trim() === '')}
		onclick={run}
	>
		{does}
	</button>
	<button type="button" class="mt-2 mb-4 second-button w-full" disabled={working} onclick={onClose}>
		{m.write_back()}
	</button>
</SheetFrame>

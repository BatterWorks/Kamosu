<!--
	Correcting a Reading, in place, on the line it belongs to (#81; #32 item 193:
	"a bad Reading is a tap to fix on screen").

	Three things about this are decisions rather than styling:

	It opens UNDER THE LINE and nowhere else. The written Ingredient Line is the
	truth of the ingredient (ADR 0002) and the Reading is Kamosu's understanding
	of it, so the place to disagree with the understanding is beside the words it
	was read from — not on a settings screen, not in a queue of things to review.

	It makes NO VERSION. `set_reading` writes to the Branch's current head and
	nothing else, so a corrected Reading never appears in the Thread as a change
	to the recipe. The cook did not edit their recipe; they told Kamosu it had
	misread one. An append-only history that recorded the second as the first
	would be lying about what happened.

	It sends the WHOLE Reading, every time. `set_reading` takes amount, unit and
	target together and replaces what is there — there is no per-field patch, so
	a field left blank here is a field cleared, not a field left alone. All three
	blank clears the Reading entirely, which is what "Kamosu read nothing here"
	sends: a line with no Reading is an ordinary state, not a failure (ADR 0002).

	ON A COMPONENT, THE POINTER IS CARRIED AND THE TARGET FIELD IS NOT OFFERED
	(#50, ADR 0008). A Reading's target is either a Food's written word or the
	Lineage of a Recipe, never both, and the Core refuses a Reading claiming to
	be both. So a line naming a recipe says which one instead of offering a word
	to type, and its amount and Unit are corrected as on any other line — which
	is what changes how much of that recipe is wanted.

	Because the whole Reading is sent every time, leaving the Lineage out would
	not leave it alone: it would clear it, and a Component would quietly become
	an ordinary ingredient the first time somebody fixed its amount. So it is
	carried explicitly. "Kamosu read nothing here" still clears everything, the
	pointer included.

	SINCE #87 THE POINTER IS ALSO MADE AND UNMADE HERE. Until then `set_reading`
	could attach one and nothing in the interface called it, so a Component
	could only be made by an agent at the MCP door or by `curl` — and everything
	built on top of it, the unfolding and the annexe and the Passenger on a
	Share Link, was reachable only for a Component somebody had made that way.

	It belongs here for the reason everything else in this box does: this is
	already where you disagree with Kamosu's reading of a line, and saying "this
	line is a recipe" is exactly that disagreement — Kamosu read a Food and it
	is a Recipe. The two are one slot (ADR 0008), so they are one control, and
	picking a recipe puts the target field away rather than sitting beside it.

	NOTHING HERE GUESSES. The picker opens with nothing selected and suggests
	nothing, because ADR 0008 refuses matching `500 g plain flour` against a
	flour recipe in as many words.
-->
<script lang="ts">
	import { longest } from '#lib/longest.js';
	import { m } from '#lib/paraglide/messages.js';
	import Refusal from '#lib/Refusal.svelte';
	import { demoRefusalOr } from '#lib/demo.svelte.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import type { SaidElsewhere } from '#lib/unsaid.svelte.js';
	import type { SetReadingOutput } from '#lib/api/catalogue.js';
	import type { OpenCorrector, Slot } from './corrections.svelte';

	interface Props {
		/** The line it is open on, and what is typed in it (`corrections.svelte.ts`). */
		box: OpenCorrector;
		/** The Reading as it stands, or null where Kamosu recorded none. */
		reading: Slot;
		/**
		 * Kamosu's answer: the corrected Reading and the one subordinate line it
		 * now produces, handed back so the page redraws the whole row. The converted line is
		 * the Core's answer rather than anything worked out here (#49). The box
		 * it was saved from comes too, since it may be closed by then.
		 */
		onDone: (box: OpenCorrector, answer: SetReadingOutput) => void;
		onCancel: () => void;
		/**
		 * Asked as a correction is sent. A refusal is said on a card where the page
		 * is on another recipe by then, and on this line where it is not, its box
		 * closed or open (#945, #962).
		 */
		elsewhere: () => SaidElsewhere;
	}

	let { box, reading, onDone, onCancel, elsewhere }: Props = $props();

	const kamosu = useKamosu();

	/** Whether this line names a Recipe rather than a Food (ADR 0008). */
	const isComponent = $derived(box.namedRecipe !== null);
	/** Whether the pointer in the box is not the one that is saved. */
	const changed = $derived((box.namedRecipe?.lineageId ?? null) !== (reading?.lineage_id ?? null));

	/**
	 * The way in to the library, in matcha — the colour of a Reading that
	 * points at a recipe everywhere else on this page (#50). Named once because
	 * it is worn by two controls here. The shared secondary button in that ink
	 * (#666), with `matcha` as `loses` gives it beni.
	 */
	const MATCHA = 'second-button matcha';

	/** A field's value, or null where nothing was written. `set_reading`
	 *  distinguishes the two, and an empty string is not a quantity. */
	const orNothing = (value: string) => (value.trim() === '' ? null : value.trim());

	async function send(next: {
		amount: string | null;
		unit: string | null;
		target: string | null;
		lineage_id: string | null;
	}) {
		// The box on the page may be another by the time this answers.
		const sent = box;
		const { branchId, versionId, index } = sent.openedOn;
		sent.send();
		const saidElsewhere = elsewhere();
		try {
			const answered = await kamosu.setReading({
				branch_id: branchId,
				...(versionId ? { version_id: versionId } : {}),
				line_index: index,
				...next,
			});
			onDone(sent, answered);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			sent.failed = demoRefusalOr(error, m.reading_failed());
			saidElsewhere(m.unsaid_line, sent.failed);
			sent.saving = false;
		}
	}

	const save = () =>
		send({
			amount: orNothing(box.amount),
			unit: orNothing(box.unit),
			// The two are exclusive, and the Core refuses a Reading claiming to
			// be both. A Component keeps its pointer and offers no word to type.
			target: isComponent ? null : orNothing(box.target),
			lineage_id: box.namedRecipe?.lineageId ?? null,
		});
	const clear = () => send({ amount: null, unit: null, target: null, lineage_id: null });
</script>

<div class="mt-3 border border-accent bg-card p-3">
	<p class="text-label font-semibold text-accent uppercase">{m.reading_heading()}</p>

	<!-- A form, so Enter in any of its boxes saves the Reading (#203). -->
	<form
		onsubmit={(event) => {
			event.preventDefault();
			void save();
		}}
	>
		<div class="mt-2 grid grid-cols-2 gap-2">
			<label class="block">
				<span class="block text-label text-ink-2 uppercase">{m.reading_amount()}</span>
				<input
					bind:value={box.amount}
					maxlength={longest('set_reading', 'amount')}
					readonly={box.saving}
					inputmode="decimal"
					class="mt-1 w-full rounded-sm border border-rule bg-ground p-2 text-body"
				/>
			</label>
			<label class="block">
				<span class="block text-label text-ink-2 uppercase">{m.reading_unit()}</span>
				<input
					bind:value={box.unit}
					maxlength={longest('set_reading', 'unit')}
					readonly={box.saving}
					class="mt-1 w-full rounded-sm border border-rule bg-ground p-2 text-body"
				/>
			</label>
			<!--
			The one slot, in its two spellings (ADR 0008). A line names a Food or
			it names a Recipe, so what sits here is either the word to type or the
			recipe it points at — never both, and never one beside the other.
		-->
			{#if isComponent}
				<div class="col-span-2">
					<p class="text-read text-support-2">
						{changed
							? m.reading_will_name({ title: box.namedRecipe?.title ?? '' })
							: m.reading_names_recipe({ title: box.namedRecipe?.title ?? '' })}
					</p>
					<div class="mt-2 flex flex-wrap gap-2">
						<button type="button" class={MATCHA} onclick={() => (box.picking = true)}>
							{m.reading_change_recipe()}
						</button>
						<!--
						Un-making it is a DRAFT change like every other field in this
						box: the target field comes back and nothing is written until
						the Reading is saved. Clearing the Reading outright is still
						offered below, and is a different act — it says Kamosu read
						nothing here at all.
					-->
						<button
							type="button"
							class="quiet-button text-ink-2"
							onclick={() => (box.namedRecipe = null)}
						>
							{m.reading_not_recipe()}
						</button>
					</div>
				</div>
			{:else}
				<label class="col-span-2 block">
					<span class="block text-label text-ink-2 uppercase">{m.reading_target()}</span>
					<input
						bind:value={box.target}
						maxlength={longest('set_reading', 'target')}
						readonly={box.saving}
						class="mt-1 w-full rounded-sm border border-rule bg-ground p-2 text-body"
					/>
				</label>
				<!--
				Matcha, because that is the colour of a Reading that points at a
				recipe everywhere else on this page (#50). It is the way IN to the
				library, and it suggests nothing: ADR 0008 refuses guessing which
				recipe a line means.
			-->
				<button type="button" class="col-span-2 {MATCHA}" onclick={() => (box.picking = true)}>
					{m.reading_is_recipe()}
				</button>
			{/if}
		</div>

		<div class="mt-3 flex gap-2">
			<button type="submit" disabled={box.saving} class="second-button flex-1">
				{m.reading_save()}
			</button>
			<button type="button" onclick={onCancel} class="quiet-button self-center text-ink-2">
				{m.reading_cancel()}
			</button>
		</div>
	</form>

	<!--
		THE WAY TO THE FOOD ITSELF (#107). One line, not a panel: everything a
		Food needs saying — its names in each Language, what a cup of it
		weighs, how many lines point at it — is a screen's worth, and this box
		already carries five controls.

		It carries the SAVED word rather than what is in the box above, because
		the saved word is the one that resolved to a Food. Linking to whatever
		somebody is halfway through typing would go looking for a Food that does
		not exist yet.

		It hands over the WORD and not an id, because a Reading has no id to
		hand: a Food is instance-local and `reading_schema` keeps an id out of
		the Reading deliberately, so that a Reading means the same thing in a
		Bundle on somebody else's instance. The Foods screen resolves the word,
		and shows both where two Foods answer to it (ADR 0022) rather than
		guessing which was meant.

		Matcha, like every other way out of this page into another (#50).
	-->
	{#if !isComponent && reading?.target}
		<a href="/foods?q={encodeURIComponent(reading.target)}" class="mt-2 flex w-full {MATCHA}">
			{m.reading_about_food({ food: reading.target })}
		</a>
	{/if}

	<button
		type="button"
		onclick={clear}
		disabled={box.saving}
		class="mt-2 second-button w-full loses"
	>
		{m.reading_clear()}
	</button>

	{#if box.failed}
		<p class="mt-2 text-read text-support" role="alert"><Refusal words={box.failed} /></p>
	{:else}
		<p class="mt-2 text-read text-ink-2">{m.reading_no_version()}</p>
	{/if}
</div>

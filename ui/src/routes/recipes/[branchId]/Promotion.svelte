<!--
	Promotion offered on the recipe (#58, ADR 0005): a band above `Cook this`
	saying that a cooking of this dish departed from the words below, and
	offering to keep them.

	IT IS HERE RATHER THAN IN THE DIARY, and that was the choice on
	4 September 2026 against a treatment that put it beside the cooking's
	rating. The argument that won: what you are being asked is a question about
	the recipe — should these words become part of it — and this is where the
	recipe's Versions already live. You are standing in the thing you would be
	changing, with the Thread one control away.

	THE DIARY OFFERS IT TOO, SINCE #210, and asks nothing. Having to leave the
	diary and find the recipe is why a tweak got kept late or not at all, so an
	open cooking there has a section of its own (`cooked/KeepCooking.svelte`)
	that keeps through the same Operation. The question, and the answer
	"Leave it in the diary", are still only here.

	PRESSING IT DOES NOT MINT A VERSION. It opens what you would be keeping,
	and the save is a second, deliberate tap. Promotion is the point at which an
	Attempt's freedoms end and the recipe's append-only rules begin, so the one
	irreversible act on this screen is not something a thumb can spend by
	brushing past it. When the recipe's own editing screen lands (#83) this
	expansion becomes it, pre-filled, and the shape does not change.

	WHAT IT SHOWS IS THE CORE'S READING, never its own. `as_cooked.against` is
	the As Cooked laid over the Version cooked by the same Pairing two Branches
	are laid over each other with (ADR 0019). Nothing here matches a line to a
	line: index arithmetic in a screen would be wrong exactly where a cook
	dropped a line or added one, which they may.

	ALREADY PROMOTED NEEDS NO FLAG. An As Cooked's `version_id` is a fingerprint
	of its own content, so once promoted it simply IS one of the Branch's
	Versions — and the band is not drawn. Nothing stored can disagree with that.

	The fingerprint has one consequence worth knowing, and it is deliberate: a
	cook who happened to cook a recipe into EXACTLY a previous state of its own
	text holds an As Cooked whose id is already in the chain, so the band does
	not offer. The alternative — comparing against the head alone — would ask
	again after every later edit of the recipe, which is a nag rather than a
	question. Those words are in the recipe's history either way, and the
	cooking keeps its own record of them.

	ON A RECIPE THAT IS NOT YOURS TO CHANGE, KEEPING IS A COPY, and the band
	says so in the writing screen's own words before the tap, by the one rule
	the Core answers on the recipe as `writes` (ADR 0041). The Copy lands in
	your own Cookbook, so there is nothing to ask. Kept, the Copy is where the
	cook goes next: the recipe on screen did not change, and a "Kept" over it
	would say it had.
-->
<script lang="ts">
	import { aDay } from '#lib/dates.js';
	import Refusal from '#lib/Refusal.svelte';
	import { demoRefusalOr } from '#lib/demo.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import type { SvelteSet } from 'svelte/reactivity';
	import type { GetRecipeOutput, GetThreadOutput } from '#lib/api/catalogue.js';
	import NeedsServer from '#lib/offline/NeedsServer.svelte';
	import NoticeCard from '#lib/NoticeCard.svelte';
	import Section from '#lib/shell/Section.svelte';
	import { Online } from '#lib/offline/device.svelte.js';
	import { copySaid, type Whose } from '#lib/cookbook.js';
	import { changedLines } from '#lib/as-cooked.js';
	import ChangedLines from '#lib/ChangedLines.svelte';

	type Attempt = GetThreadOutput['attempts'][number];

	interface Props {
		branchId: string;
		/** The recipe's title, which a refusal said on another page names it by (#945). */
		title: string;
		/** Whether keeping lands on this Branch, or starts the cook's own Copy, and why (#132). */
		whose: Whose;
		/** Every Attempt on this Lineage, whatever Branch it cooked; only this Branch's is offered. */
		attempts: Attempt[];
		/** This Branch's chain, which says what has already been kept. */
		versions: GetRecipeOutput['versions'];
		/**
		 * The cookings kept on a Copy from this page. This Branch's chain does
		 * not show them, and offered again they would start a second Copy. The
		 * page holds them, since the offer goes while the edit screen is open.
		 */
		keptOnCopy: SvelteSet<string>;
		/**
		 * Kept, on this Branch or on the cook's own Copy. The page reads the
		 * recipe again, or goes to the Copy, which this waits for.
		 */
		promoted: (landed: { branch_id: string }) => void | Promise<void>;
	}

	let { branchId, title, whose, attempts, versions, keptOnCopy, promoted }: Props = $props();

	const kamosu = useKamosu();
	const elsewhere = refusedElsewhere(() => ({ branchId, title }));

	let opened = $state(false);
	let saving = $state(false);
	let saved = $state(false);
	/** What a failed keep said, a Demo's refusal or the screen's own words. */
	let failed = $state<string | undefined>(undefined);
	/** Answered, and answered away — laid over the list without a re-read. */
	let declinedHere = $state(new Set<string>());

	/**
	 * Whether the server is reachable. Promotion is the one thing on this screen
	 * that needs it — everything on an Attempt's side of the line works offline
	 * and this does not (ADR 0013) — so its button says what it is waiting for
	 * rather than failing when pressed (#76). Leaving it in the diary is an
	 * answer too, so it waits for the server with it, and is simply not offered.
	 */
	const online = new Online();

	/**
	 * The cooking being offered: the most recent one of this Branch that
	 * departed from the recipe and whose words are not already in it. There is
	 * at most one band, because being asked about four afternoons at once is a
	 * list to work through rather than a question to answer.
	 *
	 * Of this Branch (#847): cooked from a Version in its chain, which is how
	 * the Core tells a Branch's cookings from a variation's or a Translation's.
	 * A variation's cooking kept here would write the variation's whole text
	 * over this recipe; it is offered on the variation, and in the diary.
	 */
	const kept = $derived(new Set(versions.map((version) => version.version_id)));
	const pending = $derived(
		attempts
			.filter(
				(attempt) =>
					kept.has(attempt.version_id) &&
					attempt.as_cooked &&
					!attempt.as_cooked.promotion_declined &&
					!declinedHere.has(attempt.id) &&
					!keptOnCopy.has(attempt.id) &&
					!kept.has(attempt.as_cooked.version_id),
			)
			.sort((a, b) => b.created_at.localeCompare(a.created_at))
			.at(0),
	);

	/** Keeping onto a recipe that is not the cook's to change starts their own. */
	const forking = $derived(!whose.writes);

	/**
	 * Whether the recipe has moved since this cooking. Promotion appends onto
	 * wherever the Branch stands now and never merges (ADR 0004), so a cook
	 * about to keep Tuesday's words over Friday's recipe is told so before they
	 * press — the lines struck below are what the recipe said THEN.
	 */
	const movedOn = $derived(
		pending !== undefined && versions.at(-1)?.version_id !== pending.version_id,
	);

	const when = $derived(pending ? aDay(pending.created_at) : '');

	/** The lines this cooking did not leave alone, in the recipe's own order. */
	const marked = $derived(changedLines(pending?.as_cooked?.against));

	/**
	 * The diary is where it stays. This answers the offer and touches the As
	 * Cooked not at all — the cooking keeps every word of what was cooked, and
	 * changing your mind later is an ordinary edit of your own Attempt.
	 */
	async function decline() {
		if (!pending) return;
		const id = pending.id;
		// Off the screen before the round trip: the cook has answered, and a
		// question that lingers while a server thinks reads as one not heard.
		declinedHere = new Set([...declinedHere, id]);
		try {
			await kamosu.declinePromotion({ attempt_id: id, declined: true });
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			// It will be asked again next time, which is the honest failure:
			// nothing was lost and nothing was decided.
			declinedHere = new Set([...declinedHere].filter((held) => held !== id));
			failed = demoRefusalOr(error, m.recipe_promote_failed());
		}
	}

	async function promote() {
		if (!pending) return;
		const asked = branchId;
		const saidElsewhere = elsewhere();
		const cooking = pending.id;
		saving = true;
		failed = undefined;
		try {
			const landed = await kamosu.promoteAsCooked({
				attempt_id: cooking,
				branch_id: asked,
			});
			if (landed.copied) keptOnCopy.add(cooking);
			if (branchId !== asked) return;
			// Closed on a Copy too: another cooking may be the one offered now, and
			// keeping it is a tap of its own.
			opened = false;
			if (!landed.copied) saved = true;
			await promoted(landed);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			const why = demoRefusalOr(error, m.recipe_promote_failed());
			if (!saidElsewhere(m.unsaid_kept, why)) failed = why;
		} finally {
			saving = false;
		}
	}
</script>

{#if saved}
	<p class="mx-gutter mt-6 text-read text-accent" role="status">{m.recipe_promoted()}</p>
{:else if pending}
	<NoticeCard
		title={m.recipe_cooked_differently()}
		tone="waiting"
		announce={false}
		class="mx-gutter mt-6"
	>
		<p>{m.recipe_cooked_differently_on({ when })}</p>

		{#if opened}
			{#if movedOn}
				<p class="mt-3 text-read text-support">{m.recipe_moved_on_since()}</p>
			{/if}
			<Section heading={m.recipe_as_cooked_lines()} class="mt-4!">
				<ChangedLines lines={marked} />
			</Section>

			{#if forking && pending.as_cooked}
				<p class="mt-4 text-label text-support uppercase">{m.write_will_fork()}</p>
				<p class="mt-1 text-read">
					{copySaid(whose, pending.as_cooked.content.title)}
				</p>
			{/if}
			<NeedsServer
				label={!forking ? m.recipe_save_as_version() : m.write_do_fork()}
				waiting={m.offline_waits_keep()}
				disabled={saving}
				onclick={promote}
				shapeClass="mt-3 second-button w-full"
				lookClass={forking ? 'loses' : ''}
				idleClass="text-ink-2 opacity-55"
			/>
			<button
				type="button"
				onclick={() => (opened = false)}
				class="quiet-button mt-2 w-full whitespace-normal text-ink-2"
			>
				{m.recipe_not_now()}
			</button>
		{:else}
			<NeedsServer
				label={forking ? m.recipe_keep_as_copy() : m.recipe_keep_as_version()}
				waiting={m.offline_waits_keep()}
				onclick={() => (opened = true)}
				shapeClass="mt-3 second-button w-full"
				lookClass=""
				idleClass="text-ink-2 opacity-55"
			/>
			{#if online.current}
				<button
					type="button"
					onclick={decline}
					class="quiet-button mt-2 w-full whitespace-normal text-ink-2"
				>
					{m.recipe_leave_in_diary()}
				</button>
			{/if}
		{/if}

		{#if failed}
			<p class="mt-2 text-read text-support" role="alert"><Refusal words={failed} /></p>
		{/if}
	</NoticeCard>
{/if}

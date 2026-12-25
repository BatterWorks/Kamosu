<!--
	Everything you sent to Kamosu's AI agent, and how each one ended (#463):
	option A of 28 October 2026, a page of its own under Settings › Add
	recipes (the decision is a comment on #463). The prototype is
	`.dev/prototypes/463-agent-list/`, its `a-list-phone.html` and
	`a-list-macbook.html`.

	**Why a list of its own, beside Brought in.** Brought in lists the same
	Jobs under the source each came in by, and a row there is a date and a
	count. A reel shared from a phone that failed two minutes later told
	nobody, and finding why took a look at the server. Here every send is one
	row, newest first under its day: what was sent, as far as Kamosu still
	holds it, and how it ended, a failure in the agent's own words with what
	to do next on the row itself.

	**What to do next is the server's to say** (`next`), as the Operations
	that do it would answer: read the recipe again, send the same file again
	while Kamosu keeps it, send a link again, or paste the recipe's text. Each
	lands where the add sheet lands it: on the new Job's Report, which follows it.

	**The newest 20 first** (#653, approved as drawn on 24 November 2026,
	`.dev/prototypes/653-settings/agent.html`): a list of every send there ever
	was ran to 39 screenfuls on the dev library. *Show 20 older* brings the
	next, and choosing what to show starts again from the newest.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import { aClock } from '#lib/dates.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere, type ActedOn } from '#lib/unsaid.svelte.js';
	import { stillToMove } from '#lib/still-here.js';
	import Refusal from '#lib/Refusal.svelte';
	import AgentTag from '#lib/agent/AgentTag.svelte';
	import { EVERY_MS } from '#lib/agent/agent.js';
	import NeedsServer from '#lib/offline/NeedsServer.svelte';
	import Section from '#lib/shell/Section.svelte';
	import { useAdding } from '#lib/adding/adding.svelte.js';
	import PasteForm from '#lib/adding/PasteForm.svelte';
	import FilePicker from '#lib/adding/FilePicker.svelte';
	import ToCheck from '#lib/adding/ToCheck.svelte';
	import { Online } from '#lib/offline/device.svelte.js';
	import {
		byDay,
		howStopped,
		kindOf,
		shortLink,
		shows,
		whatWasSent,
		working,
		type Next,
		type Sent,
		type Showing,
	} from '#lib/sent-to-agent.js';

	interface Props {
		/** How often to read again while the agent waits on or reads a row. */
		every?: number;
	}

	let { every = EVERY_MS }: Props = $props();

	const kamosu = useKamosu();
	const adding = useAdding();
	const online = new Online();

	let sent = $state<Sent[] | undefined>(undefined);
	/** The Core's own refusal, where one arrived. Its words, not a paraphrase. */
	let refused = $state<string | undefined>(undefined);
	/** Moved while the agent waits on or reads a row, to read the list again. */
	let again = $state(0);

	$effect(() => {
		void again;
		let current = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		kamosu
			.listAgentJobs()
			.then((answer) => {
				if (!current) return;
				sent = answer.jobs;
				if (answer.jobs.some(working)) timer = setTimeout(() => (again += 1), every);
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				if (!current) return;
				// A second reading that fails leaves the list that is drawn,
				// and tries again while a row on it waits or is read.
				if (sent === undefined) refused = error.message || m.sent_unreachable();
				else if (sent.some(working)) timer = setTimeout(() => (again += 1), every);
			});
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});

	let showing = $state<Showing>('all');
	/** How many sends show, newest first, and how many more each tap brings. */
	const STEP = 20;
	let shown = $state(STEP);
	const counts = $derived({
		all: sent?.length ?? 0,
		failed: sent?.filter((row) => shows(row, 'failed')).length ?? 0,
		working: sent?.filter(working).length ?? 0,
	});
	const chosen = $derived((sent ?? []).filter((row) => shows(row, showing)));
	const days = $derived(byDay(chosen.slice(0, shown)));

	/** One of this page's own acts is under way. */
	let acting = $state(false);
	/** Why this page's own act on a row was refused, and the words that say it did not happen. */
	let said = $state<{ jobId: string; undone: string; words: string } | undefined>(undefined);
	/** The row whose recipe is being pasted instead, under it. */
	let pasting = $state<string | undefined>(undefined);
	/** What was pasted under each row, kept while its box is closed (#1000). */
	const pastedText = $state<Record<string, string>>({});

	/** The row something was last asked on. */
	let askedOn = $state<string | undefined>(undefined);
	const drawn = $derived(new Set(chosen.slice(0, shown).map((row) => row.job_id)));
	/** What `adding` refused, unless a sheet of its own says it. */
	const turnedAway = $derived(
		adding.failed && askedOn && !adding.onASheet
			? { jobId: askedOn, undone: adding.asked?.undone, words: adding.failed }
			: undefined,
	);
	/** It was pasted, and the box it was pasted in is in view and says it. */
	const saidInTheBox = $derived(
		turnedAway !== undefined &&
			adding.asked?.way === 'paste' &&
			pasting === askedOn &&
			drawn.has(turnedAway.jobId),
	);
	/** Every other refusal, said under its row (#1000), or over the list where the cook has hidden the row. */
	const refusals = $derived(
		[said, saidInTheBox ? undefined : turnedAway].filter((each) => each !== undefined),
	);

	/** What was sent need not have made a recipe, so what is said elsewhere may name none (#995). */
	const elsewhere = refusedElsewhere(() => ({ title: '' }));
	const mayMove = stillToMove();

	/** Something new is asked on a row: what the last one said goes. */
	function askedFrom(row: Sent) {
		said = undefined;
		adding.quiet();
		askedOn = row.job_id;
	}

	/** `ask` answers where to go, if anywhere. */
	async function act(
		row: Sent,
		what: (of: { title: string }) => string,
		ask: () => Promise<string | undefined>,
		on?: ActedOn,
	) {
		const sayElsewhere = elsewhere(on);
		acting = true;
		askedFrom(row);
		try {
			const at = await ask();
			if (at && mayMove()) await goto(at);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (!sayElsewhere(what, error.message)) {
				const undone = what({ title: on?.title ?? '' });
				said = { jobId: row.job_id, undone, words: error.message };
			}
		} finally {
			acting = false;
		}
	}

	const readRecipeAgain = (row: Sent) =>
		act(
			row,
			m.unsaid_read_again,
			async () => {
				const asked = await kamosu.readRecipeAgain({ branch_id: row.recipe?.branch_id ?? '' });
				return `/imports/${asked.job_id}`;
			},
			{ branchId: row.recipe?.branch_id, title: row.recipe?.title },
		);

	const sendAgain = (row: Sent) =>
		act(row, m.unsaid_sent_again, async () => {
			const asked = await kamosu.readJobAgain({ job_id: row.job_id });
			if (asked.job_id) return `/imports/${asked.job_id}`;
			return asked.branch_id ? `/recipes/${asked.branch_id}` : undefined;
		});

	/**
	 * A link sent again goes as the add sheet sends one, and lands where it does.
	 * `adding` says itself what is refused once the cook has left (#998).
	 */
	function sendLinkAgain(row: Sent) {
		askedFrom(row);
		void adding.send({ link: row.link ?? '' }, { again: true });
	}

	/** The pickers another photo or PDF is chosen with, as the add sheet chooses one. */
	let photoPicker = $state<FilePicker | undefined>(undefined);
	let pdfPicker = $state<FilePicker | undefined>(undefined);

	/** Each thing to do about a failure: what its button says, and what it does. */
	const NEXT: Record<Next, { label: (row: Sent) => string; run: (row: Sent) => void }> = {
		read_recipe_again: { label: () => m.read_again_do(), run: readRecipeAgain },
		send_again: {
			label: (row) =>
				row.kind === 'picture'
					? m.report_again_picture()
					: row.kind === 'pdf'
						? m.report_again_pdf()
						: m.report_again_pasted_text(),
			run: sendAgain,
		},
		send_link_again: { label: () => m.sent_try_again(), run: sendLinkAgain },
		choose_another: {
			label: (row) => (row.kind === 'pdf' ? m.sent_choose_pdf() : m.sent_choose_photo()),
			run: (row) => {
				askedFrom(row);
				(row.kind === 'pdf' ? pdfPicker : photoPicker)?.open();
			},
		},
		paste_instead: {
			label: () => m.sent_paste_instead(),
			run: (row) => {
				pastedText[row.job_id] ??= '';
				pasting = pasting === row.job_id ? undefined : row.job_id;
				// The paste box says what it does by whether there is an agent,
				// which the add sheet reads as it opens and this page has not.
				if (pasting && online.current) void adding.readRunner();
			},
		},
	};

	const BUTTON = 'second-button';
</script>

{#snippet thumb(row: Sent)}
	<span
		class="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-ground-2 text-ink-2"
	>
		{#if row.preview}
			<img src={row.preview} alt="" loading="lazy" class="h-full w-full object-cover" />
			{#if row.pages > 1}
				<span
					class="absolute right-[2px] bottom-[2px] rounded-sm bg-ink px-1 text-label tracking-[0] text-on-accent"
					>{row.pages}</span
				>
			{/if}
		{:else}
			<svg
				viewBox="0 0 24 24"
				aria-hidden="true"
				class="h-6 w-6"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				{#if row.read_again}
					<path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" />
				{:else if row.kind === 'link'}
					<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
					<path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
				{:else if row.kind === 'pdf'}
					<path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4" /><path d="M9.5 13h5M9.5 16.5h5" />
				{:else if row.kind === 'picture'}
					<rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" />
					<path d="m21 17-5-5-8 7" />
				{:else}
					<path d="M5 6h14M5 10h14M5 14h10M5 18h7" />
				{/if}
			</svg>
		{/if}
	</span>
{/snippet}

{#snippet recipeLink(words: string, recipe: { branch_id: string; title: string })}
	<span class="mt-1 block text-read text-ink-2"
		>{words}
		<a href="/recipes/{recipe.branch_id}" class="text-accent underline underline-offset-2"
			>{recipe.title}</a
		></span
	>
{/snippet}

{#snippet refusal(words: string, undone?: string)}
	<p class="mt-2 text-read text-support" role="alert">
		{#if undone}<strong class="block font-semibold">{undone}</strong>{/if}
		<Refusal {words} />
	</p>
{/snippet}

{#snippet whatNext(row: Sent)}
	{#if row.next.length > 0}
		<span class="mt-2 flex flex-wrap gap-2">
			{#each row.next as next (next)}
				{#if next === 'paste_instead'}
					<!-- Opens the paste box under the row, which asks the server
					     itself when its own button is pressed. -->
					<button
						type="button"
						class={BUTTON}
						aria-expanded={pasting === row.job_id}
						onclick={() => NEXT[next].run(row)}>{NEXT[next].label(row)}</button
					>
				{:else}
					<NeedsServer
						label={NEXT[next].label(row)}
						waiting={m.report_again_waits()}
						disabled={acting || adding.busy}
						onclick={() => NEXT[next].run(row)}
						shapeClass={BUTTON}
						lookClass=""
					/>
				{/if}
			{/each}
		</span>
	{/if}
	{#each refusals.filter(({ jobId }) => jobId === row.job_id) as { words }, at (at)}
		{@render refusal(words)}
	{/each}
	{#if pasting === row.job_id}
		<div class="mt-3">
			{#if row.link}
				<p class="mb-2 text-read text-ink-2">{m.sent_paste_for({ link: shortLink(row.link) })}</p>
			{/if}
			<PasteForm
				{adding}
				bind:text={pastedText[row.job_id]}
				mine={askedOn === row.job_id}
				says={saidInTheBox}
				onsend={() => askedFrom(row)}
			/>
		</div>
	{/if}
{/snippet}

{#snippet ending(row: Sent)}
	{#if row.status === 'queued'}
		<span class="mt-1 block text-read text-ink-2"><AgentTag at="waiting" /> {m.sent_waiting()}</span
		>
	{:else if row.status === 'running'}
		<span class="mt-1 block text-read text-ink-2"><AgentTag at="reading" /></span>
	{:else if row.status === 'completed'}
		{#if row.recipe}
			{@render recipeLink(
				`✓ ${row.read_again ? m.sent_read_again_into() : row.fills_in ? m.sent_filled_in() : m.sent_made()}`,
				row.recipe,
			)}
		{:else}
			<span class="mt-1 block text-read text-ink-2">✓ {m.sent_made_gone()}</span>
		{/if}
	{:else if row.status === 'cancelled'}
		{#if row.recipe}
			{@render recipeLink(howStopped(row), row.recipe)}
		{:else}
			<span class="mt-1 block text-read text-ink-2">{howStopped(row)}</span>
		{/if}
		{@render whatNext(row)}
	{:else}
		<span class="mt-[6px] block border-l-3 border-support bg-card px-3 py-1">
			<span class="block text-read font-semibold text-support">{m.sent_failed()}</span>
			<span class="block text-read break-words text-ink-2">
				{row.reason === null
					? m.sent_failed_no_reason()
					: row.in_agents_words
						? m.report_agent_said({ reason: row.reason })
						: m.report_agent_failed({ reason: row.reason })}
			</span>
		</span>
		{#if row.recipe}
			{@render recipeLink(row.fills_in ? m.sent_stays_as_read() : m.sent_stays(), row.recipe)}
		{/if}
		{@render whatNext(row)}
	{/if}
{/snippet}

<p class="text-read text-ink">{m.sent_blurb()}</p>

{#if refused}
	<p class="mt-4 border-l-3 border-support bg-card px-3 py-2 text-body" role="alert">
		<Refusal words={refused} />
	</p>
{:else if sent === undefined}
	<p class="mt-4 text-body text-ink-2">{m.loading()}</p>
{:else if sent.length === 0}
	<p class="mt-4 text-body text-ink-2">{m.sent_none()}</p>
{:else}
	<div class="mt-3 flex flex-wrap gap-2" role="group" aria-label={m.sent_show()}>
		{#each [['all', m.sent_show_all( { count: counts.all } )], ['failed', m.sent_show_failed( { count: counts.failed } )], ['working', m.sent_show_working( { count: counts.working } )]] as [choice, label] (choice)}
			<button
				type="button"
				aria-pressed={showing === choice}
				onclick={() => {
					showing = choice as Showing;
					shown = STEP;
				}}
				class="second-button">{label}</button
			>
		{/each}
	</div>

	<!-- Named here, with no row beside it to say what it was. -->
	{#each refusals.filter(({ jobId }) => !drawn.has(jobId)) as { words, undone }, at (at)}
		{@render refusal(words, undone)}
	{/each}
	{#if days.length === 0}
		<p class="mt-4 text-body text-ink-2">{m.sent_none_showing()}</p>
	{/if}
	{#each days as day (day.heading)}
		<Section heading={day.heading} class="mt-6!">
			<ul>
				{#each day.rows as row (row.job_id)}
					{@const what = whatWasSent(row)}
					<li class="flex gap-3 border-b border-rule py-3">
						{@render thumb(row)}
						<span class="min-w-0 flex-1">
							<span class="block text-read text-ink-2">
								{kindOf(row)} · {aClock(row.created_at)}
							</span>
							<span
								class={[
									// Two lines of a quote, one of a link or a count. A clamp
									// draws its own box, so the quote is not also a block.
									'text-body break-words',
									what.gone ? 'text-ink-2 italic' : 'text-ink',
									what.quoted ? 'line-clamp-2' : ['block', !what.gone && 'truncate'],
								]}>{what.quoted ? `“${what.said}”` : what.said}</span
							>
							{@render ending(row)}
						</span>
					</li>
				{/each}
			</ul>
		</Section>
	{/each}
	{#if chosen.length > shown}
		<button type="button" class="mt-4 second-button w-full" onclick={() => (shown += STEP)}>
			{m.sent_show_older({ count: Math.min(STEP, chosen.length - shown) })}
		</button>
	{/if}
{/if}

<FilePicker {adding} kind="picture" bind:this={photoPicker} />
<FilePicker {adding} kind="pdf" bind:this={pdfPicker} />
<ToCheck {adding} />

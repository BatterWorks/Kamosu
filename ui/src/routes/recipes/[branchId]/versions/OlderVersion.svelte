<!--
	An older Version, opened as a recipe page (#211).

	ADR 0014 again: the reader stands in a whole recipe, and what differs is
	marked on the line it belongs to. Here the two recipes are one Branch at
	two moments. The page is the Version in the URL, and the lines it does not
	share with the newest Version of its Branch are marked the way two
	Branches are, by the same rows and the same row component. The Core pairs
	them (`changed_since`); nothing here does.

	THREE CHOICES were made against a prototype on 10 October 2026, and are
	recorded on #211:

	  · a dark bar stays at the top of the window for as long as the page is
	    read, so the amounts five screens down are never read as the
	    recipe's. It is ink, where the strip of versions is indigo or beni
	    and holds chips: an older Version is not another Branch;
	  · the page keeps what is read and cooked from, and leaves the rest to
	    the recipe as it stands. No Tags, Related Recipes or Cooked, which are
	    the dish's. No editing, Language, renaming, sharing or deleting,
	    which change a recipe, and a Version never changes. No amount picker,
	    Sheet or Shopping List, which read a Branch. A Reading is not
	    corrected here either;
	  · a marked line can be written back into the recipe, by whoever may
	    write the recipe. It is carried and saved exactly as a line from
	    another Branch is: unsaved until an ordinary Version is saved.

	The Version can be taken whole as well (#354, choice C of 18 October
	2026): tiles at the foot, beside the way back and the Thread, each opening a
	sheet that says what happens first (`UseVersion.svelte`). Whoever writes
	the recipe puts the Version back or starts a variation from it; anybody
	else keeps it as their own copy. A put-back drops lines carried here and
	not saved, which the Version put back holds already.

	One column at reading width on every layout, as every page with marks is
	(#192, story 64).

	The newest Version is the recipe, so its address goes there.

	REDRAWN BY #652 (`older-phone.html?lay=A&step=A`, 21 November 2026): the
	bar says "An older version" and when it was saved, and its way back to
	the recipe now is a full-size button. A box under the hero says what is
	different in the recipe now, the photo included, with the two photos side
	by side when that differs: the audit's reader, told only that every line
	was the same, took a Version whose photo alone had changed for the wrong
	one (V8). Cooking it is one act among four, no longer the page's main
	button (V9), and a changed line says what the recipe has now.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import Cover from '#lib/cover/Cover.svelte';
	import { aDate } from '#lib/dates.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import type { ChangedSinceOutput } from '#lib/api/catalogue.js';
	import StepWords from '#lib/StepWords.svelte';
	import StepPhoto from '#lib/StepPhoto.svelte';
	import { tappableLink } from '#lib/source.js';
	import Hero from '../Hero.svelte';
	import MetaStrip from '../MetaStrip.svelte';
	import MarkedRow from '../MarkedRow.svelte';
	import ComponentLine from '../ComponentLine.svelte';
	import Unfolded from '../Unfolded.svelte';
	import Annexe from '../Annexe.svelte';
	import Carrying from '../Carrying.svelte';
	import {
		elsewhere,
		inOrder,
		isMarked,
		nutritionText,
		rowKey,
		see,
		stepNumbers,
		stepRows,
	} from '../divergence';
	import { marking } from '../marking.svelte';
	import { unfolding } from '../unfolding.svelte';
	import { openLines } from '../open-lines.svelte';
	import { corrections } from '../corrections.svelte';
	import { LONG_AGO } from '../moments';
	import { proseSince, sinceThen } from './older';
	import NeedsServer from '#lib/offline/NeedsServer.svelte';
	import Section from '#lib/shell/Section.svelte';
	import { parentOf } from '#lib/shell/way-back.js';
	import ActIcon from '../ActIcon.svelte';
	import type { ActIconName } from '../act-icons';
	import UseVersion, { type Act } from './UseVersion.svelte';

	interface Props {
		branchId: string;
		versionId: string;
		/** Going to another page. A test hands in its own. */
		navigate?: (to: string, how?: { replace: boolean }) => Promise<void>;
	}

	let { branchId, versionId, navigate = goto }: Props = $props();

	const kamosu = useKamosu();

	/**
	 * What each single value is called where the recipe now holds another.
	 * The mark stands apart from the value it is about, and two of them on
	 * one page both read "nothing", so each says which it is.
	 */
	const WHAT = {
		title: m.older_what_title,
		source: m.older_what_source,
		yield: m.older_what_yield,
		prep_time_minutes: m.older_what_prep,
		cook_time_minutes: m.older_what_cook,
		nutrition: m.older_what_nutrition,
	};

	let compared = $state<ChangedSinceOutput | undefined>(undefined);
	/** The reader, whose own saves the page says "you" of (#652). */
	let me = $state<string | undefined>(undefined);
	let failed = $state(false);
	/** Bumped after a save, to read the two again: the recipe has moved. */
	let reread = $state(0);
	let cooking = $state<'idle' | 'starting' | 'failed' | 'another'>('idle');
	/** The act whose sheet is open, if one is. */
	let using = $state<Act | null>(null);

	$effect(() => {
		void reread;
		const asked = { branch_id: branchId, version_id: versionId };
		let current = true;
		kamosu
			.changedSince(asked)
			.then((answer) => {
				if (!current) return;
				// The newest Version is the recipe. Its page is the recipe's.
				if (answer.version.newest) {
					void navigate(`/recipes/${asked.branch_id}`, { replace: true });
					return;
				}
				// A later save took its place, so it is not one of the History's
				// to put back or start from. Only the edit screen asks after one.
				if (answer.version.folded) {
					failed = true;
					return;
				}
				// This page folds its marked rows each time it is read again.
				if (compared) marks.foldRows();
				compared = answer;
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				// A page read again after a save keeps what it shows (#940).
				if (current && !compared) failed = true;
			});
		return () => {
			current = false;
		};
	});

	$effect(() => {
		kamosu
			.getPerson()
			.then((person) => (me = person.person_id))
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
			});
	});

	/** When this Version was saved, as every sentence here says it. */
	const when = $derived(compared ? aDate(compared.version.created_at) : '');
	const words = $derived(sinceThen(compared?.writes ?? false));

	/** The marks, and what has been carried back to the recipe and not saved. */
	const marks = marking({
		kamosu,
		divergence: () => compared,
		read: ({ theirs }) =>
			kamosu.changedSince({ branch_id: theirs.branch_id, version_id: theirs.head_version_id }),
		lay: (newer) => {
			// The page may show another Version by now.
			if (newer.version.version_id !== versionId) return;
			compared = newer;
			marks.foldRows();
			unfold.closeAll();
		},
		onToggled: () => unfold.closeAll(),
		onSaved: () => (reread += 1),
		older: {
			field(name, value) {
				if (name === 'note') return m.older_field_note_now({ value });
				// The Main Photo is never marked in words: the page shows it.
				return name === 'main_photo' ? '' : m.older_field_now({ what: WHAT[name](), value });
			},
			prose: proseSince,
		},
	});

	/**
	 * Counted each time a Version is opened here. The route keeps this screen
	 * from one older Version to the next, which only the browser's history
	 * leads to, so each starts it afresh: what was chosen, asked or read on
	 * the last is not about this one (#940).
	 */
	let visit = 0;
	onDestroy(() => {
		visit += 1;
		marks.reset();
	});
	let opened: string | undefined;
	$effect(() => {
		const here = `${branchId}/${versionId}`;
		if (opened === here) return;
		opened = here;
		visit += 1;
		untrack(() => {
			compared = undefined;
			failed = false;
			cooking = 'idle';
			using = null;
			unfold.closeAll();
			photographs.closeAll();
			marks.reset();
		});
	});

	const then = $derived(compared?.theirs);
	const content = $derived(then?.content);
	const measured = $derived(then?.measured ?? { ingredients: [], steps: [] });
	const unfold = unfolding({
		branchId: () => branchId,
		lines: () => content?.ingredients ?? [],
		components: () => then?.components ?? [],
		marked: (index) =>
			marks.showing && compared !== undefined && isMarked(compared.ingredients, 'theirs', index),
	});
	/**
	 * The Step whose photograph is open. Two Steps may read the same, so a Step
	 * is known by its photograph too.
	 */
	const photographs = openLines({
		oneAtATime: true,
		branchId: () => branchId,
		lines: () =>
			(content?.steps ?? []).map(({ kind, text, photo }) => ({
				kind,
				text: `${text.trim()} ${photo}`,
			})),
	});
	/** Only read from: the one line beneath an Ingredient Line, as the recipe words it. */
	const beneath = corrections({
		readings: () => then?.readings ?? [],
		measured: () => measured,
		branchId: () => branchId,
		versionId: () => then?.head_version_id,
		// Nothing is corrected here, so nothing is ever laid over it.
		asked: () => ({ askedAt: LONG_AGO }),
		atCookingAmount: () => true,
		lines: () => content?.ingredients ?? [],
	});

	const saved = $derived.by(() => {
		if (!compared) return '';
		const name = compared.version.name;
		// Said whole where it is yours: "you" is "ti" after "por", "jou" after "door".
		if (compared.version.hand_id === me) {
			return name ? m.older_saved_by_you_named({ name }) : m.older_saved_by_you();
		}
		const who = compared.version.hand_name ?? m.thread_unnamed_hand();
		return name ? m.older_saved_named({ who, name }) : m.older_saved({ who });
	});

	/**
	 * What is different in the recipe now (#652, V8), in the order the page
	 * reads: lines first, by how many, then each single value, the photo last.
	 * A line moved is marked on the page, so it counts, and so does a heading
	 * of the list, which is marked as a line is. A Step whose words are the
	 * same counts where its photograph is not. Empty when nothing is.
	 */
	const differs = (rows: ChangedSinceOutput['steps'], photos = false) =>
		rows.filter((row) => {
			if (row.state !== 'same') return true;
			if (!photos || !compared || !row.mine || !row.theirs) return false;
			const now = compared.mine.content.steps[row.mine.index]?.photo ?? null;
			const then = compared.theirs.content.steps[row.theirs.index]?.photo ?? null;
			return now !== then;
		}).length;
	const different = $derived.by((): string[] => {
		if (!compared) return [];
		const ingredients = differs(compared.ingredients);
		const steps = differs(compared.steps, true);
		const said: string[] = [];
		if (ingredients === 1) said.push(m.older_diff_ingredient());
		else if (ingredients > 1) said.push(m.older_diff_ingredients({ count: ingredients }));
		if (steps === 1) said.push(m.older_diff_step());
		else if (steps > 1) said.push(m.older_diff_steps({ count: steps }));
		const fields = compared.fields;
		const values: [keyof typeof fields, () => string][] = [
			['title', m.older_diff_title],
			['source', m.older_diff_source],
			['yield', m.older_diff_yield],
			['prep_time_minutes', m.older_diff_prep],
			['cook_time_minutes', m.older_diff_cook],
			['nutrition', m.older_diff_nutrition],
			['note', m.older_diff_note],
			['main_photo', m.older_diff_photo],
		];
		for (const [name, words] of values) if (!fields[name].same) said.push(words());
		return said;
	});
	/** Whether every ingredient and step reads as the recipe has it now. */
	const linesSame = $derived(
		!!compared && differs(compared.ingredients) + differs(compared.steps, true) === 0,
	);
	/**
	 * What is different, the list joined as each Language joins one. Kamosu's
	 * English is British, with no comma before the last "and".
	 */
	const differentList = $derived.by(() => {
		const locale = getLocale() === 'en' ? 'en-GB' : getLocale();
		return new Intl.ListFormat(locale, { type: 'conjunction' }).format(different);
	});
	/** The photo now, where it is not this Version's: the box shows the two side by side. */
	const photoMoved = $derived(compared ? !compared.fields.main_photo.same : false);

	/**
	 * Cook this Version. The Attempt is pinned to it, and the cooking screen
	 * is handed the cooking that is already under way (ADR 0005, ADR 0011).
	 *
	 * A dish has one cooking at a time, so where one is under way from
	 * another Version the Core hands that one back. Going to it would open a
	 * recipe other than the one the button named, so the page says so
	 * and stays. It says and opens nothing once the reader has gone
	 * elsewhere (#940).
	 */
	async function cook() {
		const asked = { branch_id: branchId, version_id: versionId };
		const askedOn = visit;
		cooking = 'starting';
		try {
			const started = await kamosu.startAttempt(asked);
			if (askedOn !== visit) return;
			if (started.version_id !== asked.version_id) {
				cooking = 'another';
				return;
			}
			await navigate(`/cook/${asked.branch_id}`);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (askedOn === visit) cooking = 'failed';
		}
	}

	/**
	 * An act on the whole Version landed on this Branch. Where the page has
	 * gone to another Version meanwhile it stays there, and reads again what
	 * is different in the recipe, which may be what moved (#940).
	 */
	function landed(on: string, stillHere: boolean) {
		if (stillHere) void navigate(`/recipes/${on}`);
		else reread += 1;
	}
</script>

<svelte:head>
	<title>{content ? `${content.title} · ` : ''}{m.older_bar_title()} · {m.app_name()}</title>
</svelte:head>

{#snippet sourceLine(source: NonNullable<NonNullable<typeof content>['source']>)}
	{@const href = tappableLink(source.link)}
	{#if href}
		<a
			{href}
			target="_blank"
			rel="noopener noreferrer"
			class="tap-out underline underline-offset-2"
		>
			{m.recipe_from_source({ source: source.text })}<span aria-hidden="true">&nbsp;↗</span><span
				class="sr-only">, {m.recipe_source_opens()}</span
			>
		</a>
	{:else}
		{m.recipe_from_source({ source: source.text })}
	{/if}
{/snippet}

{#snippet titleOnHero()}
	{#if content?.main_photo && content.source}
		<p class="text-read font-medium text-on-accent">{@render sourceLine(content.source)}</p>
	{/if}
	<h1 class="mt-1 font-display text-title font-semibold text-on-accent">{content?.title}</h1>
{/snippet}

{#snippet fieldMarks(names: Parameters<typeof marks.markOf>[0][])}
	{#each names as name (name)}
		{#if marks.markOf(name)}
			<p class="mt-1 px-gutter text-read text-accent">{marks.markOf(name)}</p>
		{/if}
	{/each}
{/snippet}

{#snippet ingredientLine(text: string, at: number)}
	{@const component = unfold.at([], at)}
	<li class="flex gap-3 border-b border-rule py-3">
		<span
			class="ingredient-marker shrink-0 {component ? 'bg-support-2' : 'bg-accent'}"
			aria-hidden="true"
		></span>
		<div class="min-w-0 flex-1">
			<span class="block text-line">{text}</span>
			{#if component}
				<ComponentLine {component} open={unfold.isOpen(at)} toggle={() => unfold.toggle(at)} />
				{#if unfold.isOpen(at)}
					<Unfolded {component} at={unfold.at} />
				{/if}
			{:else if beneath.beneathLine(at)}
				<span class="block text-read text-ink-2">{beneath.beneathLine(at)}</span>
			{/if}
		</div>
	</li>
{/snippet}

{#snippet stepLine(text: string, at: number, n: number | null, photo: string | null)}
	<li class="flex gap-3 border-b border-rule py-3">
		<span class="w-6 shrink-0 font-display text-line font-semibold text-accent">{n}</span>
		<div class="min-w-0 flex-1">
			<p class="text-body">
				<StepWords
					{text}
					conversions={measured.steps[at] ?? []}
					readingClass="text-read text-ink-2"
				/>
			</p>
		</div>
		{#if photo && n !== null}
			<StepPhoto
				photograph={photo}
				number={n}
				bind:open={() => photographs.isOpen(at), (open) => photographs.set(at, open)}
				shapeClass="h-[var(--photo-thumb)] w-[var(--photo-thumb)]"
			/>
		{/if}
	</li>
{/snippet}

{#snippet section(text: string, moved: string | null = null)}
	<li class="border-b border-rule py-4 pb-1">
		<h3 class="font-display text-label text-ink-2 uppercase">{text}</h3>
		<!-- A heading moved word for word says where it is now, as a line does (#337). -->
		{#if moved}
			<p class="mt-1 text-label text-accent uppercase">{moved}</p>
		{/if}
	</li>
{/snippet}

{#snippet thumb(said: string, photo: string | null)}
	<figure class="grid gap-1">
		<figcaption class="text-label text-ink-2 uppercase">{said}</figcaption>
		<div class="h-[72px] w-[96px] overflow-hidden rounded-sm">
			{#if photo}
				<img src="/api/photographs/{photo}/card" alt="" class="h-[72px] w-[96px] object-cover" />
			{:else if compared}
				<Cover lineageId={compared.lineage_id} title="" height="72px" band={false} />
			{/if}
		</div>
	</figure>
{/snippet}

<div class="older mx-auto max-w-2xl pb-tabbar">
	{#if failed}
		<p class="px-gutter py-6 text-body text-support" role="alert">{m.older_failed()}</p>
	{:else if !compared || !content}
		<p class="px-gutter py-6 text-body text-ink-2">{m.loading()}</p>
	{:else}
		<!--
			The bar that follows (choice B). Ink, with the paper's colour for
			its words: `text-on-accent` is also what tells the stylesheet what
			shows under the pointer on a dark ground (#203).
		-->
		<div class="older-bar flex min-h-12 items-center gap-3 bg-ink px-gutter py-2 text-on-accent">
			<p class="min-w-0 flex-1 text-read">
				<b class="block font-display text-body font-semibold">{m.older_bar_title()}</b>
				{m.older_bar_saved({ when })}
			</p>
			<!-- The way back, full size and never the smallest control (#652, V9). -->
			<a
				href="/recipes/{branchId}"
				class="second-button shrink-0 gap-1 pl-2 font-semibold whitespace-nowrap"
				style="--button-ink: var(--color-ink)"
			>
				<svg
					viewBox="0 0 24 24"
					aria-hidden="true"
					class="h-[20px] w-[20px] shrink-0"
					fill="none"
					stroke="currentColor"
					stroke-width="1.75"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path d="m15 5-7 7 7 7" />
				</svg>
				{m.older_bar_back()}
			</a>
		</div>

		<Hero
			lineageId={compared.lineage_id}
			title={content.title}
			photo={content.main_photo}
			over={titleOnHero}
			back={parentOf(`/recipes/${branchId}`)}
		/>

		<p class="px-gutter pt-3 text-read text-ink-2">{saved}</p>
		{#if content.source && !content.main_photo}
			<p class="px-gutter pt-3 text-read font-medium text-ink-2">
				{@render sourceLine(content.source)}
			</p>
		{/if}

		<!--
			What is different in the recipe now (#652, V8): the list, the two
			photos side by side when the photo is one of them, and the marks'
			switch where any line is marked.
		-->
		<div class="mx-gutter mt-3 border-l-3 border-accent bg-card p-3">
			<p class="text-body text-ink">
				{#if different.length}
					<b class="font-semibold">{m.older_diff_lead()}</b>
					{differentList}.
				{:else}
					{m.older_diff_none()}
				{/if}
			</p>
			{#if different.length && linesSame}
				<p class="text-body text-ink">{m.older_diff_lines_same()}</p>
			{/if}
			{#if photoMoved}
				<div class="mt-3 flex items-end gap-3">
					{@render thumb(m.older_photo_this(), content.main_photo)}
					<span class="pb-6 text-ink-2" aria-hidden="true">→</span>
					{@render thumb(m.older_photo_now(), compared.mine.content.main_photo)}
				</div>
			{/if}
			{#if marks.unshared > 0}
				<p class="mt-2 text-read text-ink">
					{marks.marks ? m.older_marks_shown() : m.older_marks_hidden()}
				</p>
				<button type="button" onclick={marks.toggleMarks} class="mt-2 second-button">
					{marks.marks ? m.older_marks_hide() : m.older_marks_show()}
				</button>
			{/if}
		</div>
		{@render fieldMarks(['title', 'source'])}

		<MetaStrip {content} />
		{@render fieldMarks(['prep_time_minutes', 'cook_time_minutes', 'yield'])}

		<!--
			What can be done with this Version (#649), four acts of one weight
			(#652): cooking it is one of them and not the page's main button,
			since a reader comes here to read (V9). Two by two on the phone, in
			one row on the wide layout.
		-->
		{#snippet act(icon: ActIconName, label: string, waiting: string, what: Act)}
			<NeedsServer
				{label}
				{waiting}
				onclick={() => (using = what)}
				shapeClass="second-button act-line"
				lookClass=""
				idleClass="text-ink-2 opacity-55"
			>
				{#snippet before()}<ActIcon name={icon} />{/snippet}
			</NeedsServer>
		{/snippet}
		<div
			class="mx-gutter mt-4 grid gap-2 {compared.writes
				? 'grid-cols-2 wide:grid-cols-4'
				: 'grid-cols-3'}"
		>
			<button
				type="button"
				disabled={cooking === 'starting' || cooking === 'another'}
				onclick={cook}
				class="second-button act-line"
			>
				<ActIcon name="cook" />{m.older_cook()}
			</button>
			{#if compared.writes}
				{@render act('putBack', m.older_put_back(), m.offline_waits_edit(), 'back')}
				{@render act('variation', m.older_variation(), m.offline_waits_edit(), 'variation')}
			{:else}
				{@render act('copy', m.older_keep(), m.offline_waits_copy(), 'keep')}
			{/if}
			<a href="/recipes/{branchId}/thread" class="second-button act-line">
				<ActIcon name="history" />{m.older_see_all()}
			</a>
		</div>
		{#if cooking === 'another'}
			<p class="mx-gutter mt-2 text-read text-support" role="alert">
				{m.older_cooking_another()}
				<a href="/cook/{branchId}" class="text-accent underline underline-offset-2">
					{m.older_cooking_open()}
				</a>
			</p>
		{:else if cooking === 'failed'}
			<p class="mx-gutter mt-2 text-read text-support" role="alert">
				{m.thread_cooking_failed()}
			</p>
		{/if}

		<Section heading={m.recipe_ingredients()} class="px-gutter">
			<ul>
				{#if marks.showing}
					{#each inOrder(compared.ingredients, 'theirs') as { row, index } (rowKey('ingredients', index))}
						{@const key = rowKey('ingredients', index)}
						{@const own = row.theirs}
						{@const moved = elsewhere(compared.ingredients, index, 'theirs')}
						{#if row.kind === 'section'}
							{@render section(
								(own ?? row.mine)?.text ?? '',
								moved ? words.caption(see(row, 'theirs', moved), 'theirs', undefined) : null,
							)}
						{:else if row.state === 'same'}
							{@render ingredientLine(own?.text ?? '', own?.index ?? -1)}
						{:else}
							<!-- A marked line that names a recipe says which, and does not
						     unfold, as on the recipe page (#50). -->
							<MarkedRow
								{row}
								side="theirs"
								{words}
								{moved}
								beneath={own
									? (unfold.at([], own.index)?.said ?? beneath.beneathLine(own.index))
									: ''}
								open={marks.isOpen(key)}
								taken={marks.taken.get(key)}
								onToggle={() => marks.toggle(key)}
								onCarry={(what) => marks.carry(key, what)}
							/>
						{/if}
					{/each}
				{:else}
					{#each content.ingredients as item, index (index)}
						{#if item.kind === 'section'}
							{@render section(item.text)}
						{:else}
							{@render ingredientLine(item.text, index)}
						{/if}
					{/each}
				{/if}
			</ul>
		</Section>
		{#if nutritionText(content.nutrition ?? null)}
			<p class="mt-3 px-gutter text-read text-ink-2">{nutritionText(content.nutrition ?? null)}</p>
		{/if}
		{@render fieldMarks(['nutrition'])}

		<Section heading={m.recipe_method()} class="px-gutter">
			<ol>
				{#if marks.showing}
					{#each stepRows(compared.steps, 'theirs') as { row, index, number: n } (rowKey('steps', index))}
						{@const key = rowKey('steps', index)}
						{@const own = row.theirs}
						{@const moved = elsewhere(compared.steps, index, 'theirs')}
						{#if row.kind === 'section'}
							{@render section(
								(own ?? row.mine)?.text ?? '',
								moved ? words.caption(see(row, 'theirs', moved), 'theirs', undefined) : null,
							)}
						{:else if row.state === 'same' && own}
							{@render stepLine(own.text, own.index, n, content.steps[own.index]?.photo ?? null)}
						{:else}
							<MarkedRow
								{row}
								side="theirs"
								{words}
								{moved}
								number={n}
								conversions={own ? (measured.steps[own.index] ?? []) : []}
								photo={own ? (content.steps[own.index]?.photo ?? null) : null}
								bind:photoOpen={
									() => own !== null && photographs.isOpen(own.index),
									(open) => own && photographs.set(own.index, open)
								}
								open={marks.isOpen(key)}
								taken={marks.taken.get(key)}
								onToggle={() => marks.toggle(key)}
								onCarry={(what) => marks.carry(key, what)}
							/>
						{/if}
					{/each}
				{:else}
					{@const numbers = stepNumbers(content.steps)}
					{#each content.steps as item, index (index)}
						{#if item.kind === 'section'}
							{@render section(item.text)}
						{:else}
							{@render stepLine(item.text, index, numbers[index] ?? null, item.photo)}
						{/if}
					{/each}
				{/if}
			</ol>
		</Section>

		{#each unfold.annexes as component (component.path.join('.'))}
			<Annexe {component} />
		{/each}

		{#if content.note}
			<Section heading={m.recipe_notes()} class="px-gutter">
				<p class="text-body whitespace-pre-wrap">{content.note}</p>
			</Section>
		{/if}
		{@render fieldMarks(['note'])}

		{#if marks.saved === 'yes'}
			<p class="mx-gutter mt-4 text-read text-accent" role="status">
				{m.older_saved_as_version()}
			</p>
		{/if}

		{#if using}
			<UseVersion
				act={using}
				{branchId}
				{versionId}
				{compared}
				{when}
				onDone={landed}
				onClose={() => (using = null)}
			/>
		{/if}

		<Carrying marking={marks} {words} />
	{/if}
</div>

<style>
	/* A marked line takes indigo and a Ghost beni, as on a reader's own
	   recipe: both are one Branch, so neither is anybody else's. `MarkedRow`
	   reads `--whose`, and turns the two round under `data-side='theirs'`,
	   which this page therefore does not say. */
	.older {
		--whose: var(--color-accent);
	}

	/* Stays at the top of the window while the page is read, below the
	   phone's own status bar where the app is installed. */
	.older-bar {
		position: sticky;
		top: env(safe-area-inset-top);
		z-index: 15;
	}
</style>

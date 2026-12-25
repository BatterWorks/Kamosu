<!--
	Shopping: one Person's standing choice of what they are about to cook (#73,
	ADR 0024).

	**The choosing is stored; the rows are computed.** Nothing on this screen is
	worked out here — every row, every amount and every word of an amount
	arrives from the Core, which is what lets an agent asked *what is on my
	list* get the identical answer through the other Door. This file decides
	what a row looks like and nothing about what it says.

	**What a row looks like was chosen on 2026-09-01**, out of four
	treatments of one real list served side by side, and the reasoning is
	recorded on issue #73. The shape is *Three admissions*:

	- A row whose amounts added stays on **one line** — the Food reads left, the
	  amount sits right in its own tabular column.
	- A row the arithmetic could not close **breaks open** into the recipes it
	  came from, each amount under the name of the recipe that wanted it. That
	  is the whole point of it: standing in a shop, `about 30 ml + 4 cloves`
	  tells you two amounts but not which dish goes short if you buy one.
	- A row nobody wrote an amount for says **some** where the figure would be,
	  in the quiet ink and in the same slot every other amount uses.
	- A line kept as typed carries **no amount slot at all**.

	The stated cost, which was put in front of him and accepted: a taller row
	now means *Kamosu could not add this*, and that is a shape appearing only
	sometimes. It survives ADR 0015 for the same reason the recipe screen's
	subordinate line does — the two lines are not a badge *about* the amounts,
	they *are* the amounts.

	**Nothing here is ticked** (ADR 0024, ADR 0019). A row is derived from a
	Food and however many recipes mention it, and it changes shape the moment a
	Yield moves, so there is no name to staple a tick to. The list leaves as
	text and something else carries it round the shop.

	**On the wide layout the two things the list holds stand side by side**
	(#202, ADR 0044): the recipes chosen in two fifths of a page as wide as a
	recipe's, staying in view, and what to buy in the other three. Each recipe
	there has − and + either side of how much of it is being shopped for, so
	one more is one tap, and the amount between them still opens the two
	boxes. This was chosen on 6 October 2026 over a column 300 wide that
	kept the phone's sentence. The phone's screen is what it was.

	**A recipe with nothing to count from goes by halves of the recipe**
	(#906, option C of its prototype): one making `4–6 servings` or `a dozen
	cookies`, or saying nothing. − and + stand in its row on the wide layout,
	and in a panel under it on the phone, so nothing can be typed that would
	scale nothing.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { longest } from '#lib/longest.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import type { GetShoppingListOutput, ShoppingListAsTextOutput } from '#lib/api/catalogue.js';
	import Screen from '#lib/shell/Screen.svelte';
	import Section from '#lib/shell/Section.svelte';
	import Empty from '#lib/shell/Empty.svelte';
	import { rereads } from '#lib/offline/device.svelte.js';
	import { yieldScale } from '#lib/offline/shopping.js';
	import { noteAmount, noteTakenOff } from '#lib/listed-amounts.js';
	import {
		counts,
		isMultiplier,
		said,
		saidOf,
		sendable,
		same,
		stepped,
		steppedByHalf,
		timesTheRecipe,
		writtenCount,
		type Wanted,
	} from '#lib/how-much.js';
	import { useRoom } from '#lib/room.svelte.js';

	const kamosu = useKamosu();
	const room = useRoom();

	type List = GetShoppingListOutput;
	type Row = List['rows'][number];
	type Chosen = List['chosen'][number];

	let list = $state<List | undefined>(undefined);
	/**
	 * The last read or write failed: `'unreached'` where Kamosu could not be
	 * reached and the phone holds no copy of the list to answer with (#834).
	 */
	let failed = $state<false | 'refused' | 'unreached'>(false);
	/** Why an Operation failed, as `failed` says it. */
	const failure = (error: OperationError) => (error.reached ? 'refused' : 'unreached');
	/** The row whose written lines are open. One at a time: this is a shop. */
	let opened = $state<string | null>(null);
	let typing = $state(false);
	let typed = $state('');
	/**
	 * The chosen recipe whose Yield is being changed, and the two boxes for it.
	 * One at a time, like the row that is open: this is a screen read
	 * one-handed.
	 */
	let sizing = $state<string | null>(null);
	/** The recipe with nothing to count from whose − and + are open on the phone (#906). */
	let halving = $state<string | null>(null);
	let sizeAmount = $state('');
	let sizeNoun = $state('');
	/** What the entry being sized is shopped for is a multiplier, so an amount typed with no noun is one (#109). */
	let sizingTimes = $state(false);
	/** The list as text, once it has been copied, and how that went. */
	let sent = $state<'no' | 'yes' | 'failed'>('no');
	let offering = $state(false);
	/**
	 * What the copied text was built from, which the offer to empty empties
	 * and nothing else (#834): the list may have changed on another device
	 * since, and what was added there never left in the text.
	 */
	let copied = $state<ShoppingListAsTextOutput['holds'] | undefined>(undefined);

	/**
	 * Read the list again once changes written with no network have reached
	 * the server (#77). The last device to write the list wins, so the
	 * server's list may not be the one this phone was showing.
	 */
	const reread = rereads('get_shopping_list');

	// How this Person reads, asked only so the phone keeps it: with no
	// network, the phone adds this list up itself in those measures and that
	// Language, and with nothing kept it would fall back to American measures
	// in English (#746). Its answer is not this screen's to show.
	$effect(() => {
		kamosu.getReadingPreferences({}).catch((error: unknown) => {
			if (!(error instanceof OperationError)) throw error;
		});
	});

	$effect(() => {
		void reread.count;
		let current = true;
		kamosu
			.getShoppingList({})
			.then((answered) => {
				if (current) {
					take(answered);
					failed = false;
				}
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				if (current) failed = failure(error);
			});
		return () => {
			current = false;
		};
	});

	/**
	 * What − and + have shown for a recipe while a tap of theirs waits for its
	 * answer: the amount on screen, and the one Kamosu last said it holds. Not
	 * state: the list drawn is what carries it.
	 */
	const tapped: Record<string, { shown: Wanted; held: Wanted; waiting: number }> = {};

	/**
	 * Put an answered list on screen. An answer to an earlier tap does not take
	 * back a later one still on its way, so the next tap steps from what is on
	 * screen (#906).
	 */
	function take(answered: List) {
		for (const entry of answered.chosen) {
			const taps = tapped[entry.branch_id];
			if (!taps) continue;
			taps.held = entry.shopping_yield;
			entry.shopping_yield = taps.shown;
		}
		list = answered;
	}

	/**
	 * Every one of the list's Operations answers the whole list, so acting on it
	 * is one call and one assignment. There is no local copy to keep in step,
	 * which is the same guarantee the Core has: nothing computed is stored.
	 * It answers whether the Operation did.
	 */
	async function act(work: () => Promise<List>): Promise<boolean> {
		try {
			take(await work());
			failed = false;
			return true;
		} catch (error: unknown) {
			if (!(error instanceof OperationError)) throw error;
			failed = failure(error);
			return false;
		}
	}

	/**
	 * Nothing chosen and nothing typed. The sentence still goes up, and so does
	 * the one thing you can do from here — an empty screen is an invitation to
	 * act, not a dead end, and a Loose Item belongs on an empty list as much as
	 * on a full one.
	 */
	const empty = $derived(list !== undefined && list.chosen.length === 0 && list.rows.length === 0);

	/** A row the arithmetic could not close, which is the one that breaks open. */
	const brokenOpen = (row: Row) => row.parts.length > 1;

	/**
	 * A recipe with nothing to count from: it states no Yield (#843), or one
	 * like `a dozen cookies` (#877) or `4–6 servings`. It is shopped for by
	 * halves of the recipe, never by an amount typed (#906, option C).
	 */
	const uncounted = (entry: Chosen) => writtenCount(entry.written_yield) === null;

	/**
	 * How much of a recipe is being shopped for. An amount that scales nothing,
	 * such as the `6 servings` once typed for a recipe making `4–6`, buys for
	 * the recipe as written, so a recipe with nothing to count from says that.
	 */
	function wantedOf(entry: Chosen): Wanted {
		const wanted = entry.shopping_yield;
		return uncounted(entry) && yieldScale(wanted, entry.written_yield) === 1 ? null : wanted;
	}

	/** How much of a recipe is being shopped for, in words. */
	function shoppingFor(entry: Chosen): string {
		const wanted = wantedOf(entry);
		if (!wanted && !entry.written_yield) return '';
		// `saidOf`: a multiplier from the recipe page (#109) is `×2`, not `2 `.
		return m.shopping_shopping_for({
			amount: saidOf(wanted, entry.written_yield, entry.yield_nouns) ?? '',
		});
	}

	function typeItem(event: SubmitEvent) {
		event.preventDefault();
		const text = typed.trim();
		if (!text) return;
		typed = '';
		typing = false;
		void act(() => kamosu.addLooseItem({ text }));
	}

	/** Set how much of a recipe is shopped for, over one chosen before and still on its way (#951). */
	const setAmount = (branch_id: string, shopping_yield: Chosen['shopping_yield']) =>
		noteAmount(branch_id, kamosu.setShoppingYield({ branch_id, shopping_yield }));

	/** Take a recipe off, and any amount of it still on its way (#964). */
	const takeOff = (branch_id: string) =>
		noteTakenOff([branch_id], kamosu.removeFromShoppingList({ branch_id }));

	/**
	 * One serving more or fewer of a chosen recipe, from − and + on the wide
	 * layout (#202), or half a recipe on either layout where there is nothing
	 * to count from (#906). The step is worked out where the recipe page's is,
	 * and one that lands on what the recipe is written for goes back to `null`.
	 */
	function step(entry: Chosen, by: 1 | -1) {
		const next = nextOf(entry, by);
		if (next === undefined) return;
		sizing = null;
		// Shown at once, before the Core answers, so that a second tap steps
		// from where the first one landed and two quick taps are two servings.
		// The answer to the last tap replaces the whole list, this with it.
		const { branch_id } = entry;
		const taps = (tapped[branch_id] ??= { shown: next, held: entry.shopping_yield, waiting: 0 });
		taps.shown = next;
		taps.waiting += 1;
		entry.shopping_yield = next;
		const answered = () => {
			taps.waiting -= 1;
			if (taps.waiting === 0) delete tapped[branch_id];
		};
		void act(() => setAmount(branch_id, next).finally(answered)).then((done) => {
			const now = list?.chosen.find((each) => each.branch_id === branch_id);
			if (!done && now && taps.waiting === 0) now.shopping_yield = taps.held;
		});
	}

	/** Where one step from − or + lands, or `undefined` where there is none. */
	const nextOf = (entry: Chosen, by: 1 | -1) =>
		(uncounted(entry) ? steppedByHalf : stepped)(entry.written_yield, entry.shopping_yield, by);

	/**
	 * Whether − and + mean anything for a chosen recipe: its Yield is a whole
	 * number, and what is being shopped for is counted in the same noun or is
	 * a multiplier. Two trays of a recipe written for four servings has no
	 * step, since one more would have to say five servings.
	 */
	function steps(entry: Chosen): boolean {
		const wanted = entry.shopping_yield;
		return (
			counts(entry.written_yield) &&
			(wanted === null || isMultiplier(wanted) || wanted.noun === entry.written_yield?.noun)
		);
	}

	/**
	 * Open the Yield boxes on one chosen recipe, filled with what it says now.
	 * One with nothing to count from opens − and + there instead, and the same
	 * button puts them away (#906).
	 */
	function sizeUp(entry: Chosen) {
		if (uncounted(entry)) {
			sizing = null;
			halving = halving === entry.branch_id ? null : entry.branch_id;
			return;
		}
		const wanted = entry.shopping_yield ?? entry.written_yield;
		sizeAmount = wanted?.amount ?? '';
		sizeNoun = wanted?.noun ?? '';
		sizingTimes = isMultiplier(wanted);
		halving = null;
		sizing = entry.branch_id;
	}

	/**
	 * Say how much of one recipe is being shopped for. An empty amount is the
	 * recipe **as written** — not zero, and not a guess: `null` is what the
	 * Operation takes for it, and every amount the recipe contributes goes back
	 * to what its own Yield says.
	 */
	function setYield(event: SubmitEvent, branch_id: string) {
		event.preventDefault();
		const amount = sizeAmount.trim();
		const noun = sizeNoun.trim();
		sizing = null;
		// A multiplier set on the recipe page (#109) has no noun, and leaving
		// the noun empty keeps it one rather than quietly putting the recipe
		// back to as written.
		const kept =
			amount && noun ? { amount, noun } : amount && sizingTimes ? { amount, noun: '' } : null;
		const written = list?.chosen.find((each) => each.branch_id === branch_id)?.written_yield;
		void act(() => setAmount(branch_id, sendable(kept, written ?? null)));
	}

	/**
	 * **The list leaves as text and Kamosu lets go of it** (ADR 0024). The text
	 * is rendered by the Core, from the same answer this screen drew, so the
	 * note and the screen cannot disagree about a number.
	 *
	 * Copying does not empty the list. Kamosu offers and does not act: a list
	 * that emptied itself on the way out would be silent and unrecoverable, and
	 * the offer sits there until it is taken or waved off.
	 */
	async function send() {
		try {
			const { text, holds } = await kamosu.shoppingListAsText({});
			await navigator.clipboard.writeText(text);
			copied = holds;
			sent = 'yes';
			offering = true;
		} catch (error: unknown) {
			// A clipboard a browser would not open is the same failure to a
			// shopper as an Operation that would not answer: the list did not
			// leave. Both say so and neither pretends.
			if (error instanceof OperationError || error instanceof Error) {
				sent = 'failed';
				offering = false;
				return;
			}
			throw error;
		}
	}
</script>

<!-- − or + of one chosen recipe, by one serving, or by half the recipe where there is nothing to count from. -->
{#snippet stepButton(entry: Chosen, by: 1 | -1, drawn: string)}
	{@const recipe = entry.title}
	<button
		type="button"
		class={drawn}
		disabled={nextOf(entry, by) === undefined}
		aria-label={uncounted(entry)
			? by === 1
				? m.shopping_half_more_of({ recipe })
				: m.shopping_half_less_of({ recipe })
			: by === 1
				? m.shopping_more_of({ recipe })
				: m.shopping_fewer_of({ recipe })}
		onclick={() => step(entry, by)}
	>
		{by === 1 ? '+' : '−'}
	</button>
{/snippet}

<Screen title={m.shopping_title()} blurb={m.shopping_blurb()} columns>
	{#if failed === 'unreached' && list === undefined}
		<p class="text-read text-support" role="alert">
			{room.wide ? m.shopping_not_kept_device() : m.shopping_not_kept()}
		</p>
	{:else if failed}
		<p class="text-read text-support" role="alert">{m.shopping_failed()}</p>
	{/if}

	{#if empty && !room.wide}
		<Empty>{m.shopping_empty()}</Empty>
	{/if}

	{#if list}
		<!--
			Two columns on the wide layout and one after the other on the
			phone, by the stylesheet alone. The inner box is the one that
			stays in view: on the column itself, which is the grid's own
			item, it would have nothing to stay within.
		-->
		<div class="shopping-columns">
			<!--
			The choosing, in the order it was made. A recipe that has gone away
			is here too, keeping the name it was known by and saying why it
			contributes nothing — a thing that quietly disappears from a
			shopping list is a thing that does not get bought (ADR 0024).
		-->
			<!--
			On the wide layout the recipes' side always stands, since a column
			that came and went would move the list across the page. With
			nothing chosen it says what the list is for.
		-->
			{#if list.chosen.length > 0 || room.wide}
				<div>
					<div class="shopping-chosen">
						<Section heading={m.shopping_chosen()}>
							{#if empty}
								<Empty>{m.shopping_empty()}</Empty>
							{/if}
							<ul>
								{#each list.chosen as entry (entry.branch_id)}
									{@const countable = room.wide && !entry.gone && steps(entry)}
									{@const byHalves = room.wide && !entry.gone && uncounted(entry)}
									<!--
										The title on a row of its own, on both layouts (#226). On the
										phone it shared its row with "shopping for 4 servings" and
										TAKE OFF THE LIST, which left it 70px and four lines.
									-->
									<li
										class="flex flex-wrap border-b border-rule py-3 {room.wide
											? 'items-center gap-x-3 gap-y-1'
											: 'items-center gap-y-2'}"
									>
										<div class="w-full min-w-0">
											{#if entry.gone}
												<span class="block text-line text-ink-2">{entry.title}</span>
											{:else}
												<a class="block text-line" href="/recipes/{entry.branch_id}"
													>{entry.title}</a
												>
											{/if}
										</div>
										<div
											class="flex gap-3 {room.wide
												? 'min-w-0 flex-1 flex-wrap items-center gap-y-1'
												: 'w-full items-center justify-between'}"
										>
											{#if entry.gone}
												<span class="text-read text-support">{m.shopping_gone()}</span>
											{:else if byHalves}
												{@const multiple = wantedOf(entry)}
												<!--
													The same place and the same buttons as a
													recipe counted in servings, by halves of the
													recipe (#906, option C).
												-->
												<span class="flex min-w-0 items-center gap-2">
													{@render stepButton(entry, -1, 'step-button')}
													<span
														class="min-w-[88px] text-center text-read font-medium text-ink"
														aria-live="polite"
													>
														{#if multiple}
															{timesTheRecipe(multiple.amount)}
														{:else}
															{said(entry.written_yield, entry.yield_nouns) ??
																m.how_much_as_written()}
														{/if}
													</span>
													{@render stepButton(entry, 1, 'step-button')}
												</span>
											{:else if countable}
												<!--
										− and + count in the recipe's own noun,
										as the recipe page's do (#109). Drawn
										only where there is a whole number to
										step from: `1½` keeps the sentence below.
									-->
												<span class="flex items-center gap-2">
													{@render stepButton(entry, -1, 'step-button')}
													<button
														type="button"
														class="min-h-12 min-w-[88px] text-center text-read font-medium whitespace-nowrap text-ink"
														aria-label={m.shopping_yield_label({ recipe: entry.title })}
														onclick={() => sizeUp(entry)}
													>
														{saidOf(entry.shopping_yield, entry.written_yield, entry.yield_nouns)}
													</button>
													{@render stepButton(entry, 1, 'step-button')}
												</span>
											{:else}
												<!--
										**How much of this recipe is being shopped
										for** (ADR 0024). It reads as a sentence
										and opens as two boxes, because the Yield
										is stored as an amount and its noun and
										Kamosu never guesses at either, or as − and +
										where there is nothing to count from (#906).
									-->
												<button
													type="button"
													class="quiet-button text-ink-2"
													aria-label={m.shopping_yield_label({ recipe: entry.title })}
													aria-expanded={uncounted(entry) ? halving === entry.branch_id : undefined}
													onclick={() => sizeUp(entry)}
												>
													{shoppingFor(entry) || m.shopping_yield_set()}
												</button>
											{/if}
											<button
												type="button"
												class="text-label text-accent uppercase {room.wide
													? 'ml-auto whitespace-nowrap'
													: ''}"
												aria-label={m.shopping_take_off_named({ name: entry.title })}
												onclick={() => act(() => takeOff(entry.branch_id))}
											>
												{room.wide ? m.shopping_take_off_short() : m.shopping_take_off()}
											</button>
										</div>
										{#if room.wide && wantedOf(entry) && entry.written_yield && !same(entry.shopping_yield, entry.written_yield)}
											<!--
									− and + drift from what the cook wrote one
									tap at a time, so a recipe that has moved
									says where it started.
								-->
											<p class="w-full text-read text-ink-2">
												{m.shopping_written_for({
													amount: said(entry.written_yield, entry.yield_nouns) ?? '',
												})}
											</p>
										{/if}
									</li>
									{#if halving === entry.branch_id && uncounted(entry) && !room.wide && !entry.gone}
										<!--
											Half a recipe at a time, and nothing to type
											that would scale nothing (#906, option C). On
											the wide layout − and + are in the row itself.
										-->
										<li class="border-b border-rule bg-ground-2 px-3 py-3">
											<p class="text-label text-ink-2 uppercase">{m.how_much_question()}</p>
											<div class="flex items-center gap-3 pt-3">
												{@render stepButton(entry, -1, 'second-button how-much-step')}
												<p
													class="min-w-0 flex-1 text-center text-line font-semibold"
													aria-live="polite"
												>
													{timesTheRecipe(wantedOf(entry)?.amount ?? '1')}
												</p>
												{@render stepButton(entry, 1, 'second-button how-much-step')}
											</div>
											<p class="pt-3 text-read text-ink-2">
												{entry.written_yield
													? m.shopping_by_halves()
													: m.shopping_by_halves_says_nothing()}
											</p>
											<button
												type="button"
												class="quiet-button mt-3 text-accent"
												onclick={() => (halving = null)}
											>
												{m.shopping_yield_done()}
											</button>
										</li>
									{:else if sizing === entry.branch_id && !uncounted(entry)}
										<!--
								Two boxes and a way out. Clearing the amount is
								*as written* rather than zero — a recipe has no
								zero, and the Yield the cook wrote is always
								somewhere to go back to.
							-->
										<li class="border-b border-rule bg-ground-2 px-3 py-3">
											<form
												class="flex flex-wrap items-end gap-3"
												onsubmit={(e) => setYield(e, entry.branch_id)}
											>
												<span class="min-w-0 flex-1">
													<label class="block text-label text-ink-2 uppercase" for="yield-amount">
														{m.shopping_yield_amount()}
													</label>
													<input
														id="yield-amount"
														class="mt-1 w-full rounded-sm border border-rule bg-card px-3 py-2 text-line"
														bind:value={sizeAmount}
														maxlength={longest('set_shopping_yield', 'shopping_yield.amount')}
														placeholder={m.shopping_as_written()}
														autocomplete="off"
														inputmode="decimal"
													/>
												</span>
												<span class="min-w-0 flex-1">
													<label class="block text-label text-ink-2 uppercase" for="yield-noun">
														{m.shopping_yield_noun()}
													</label>
													<input
														id="yield-noun"
														class="mt-1 w-full rounded-sm border border-rule bg-card px-3 py-2 text-line"
														bind:value={sizeNoun}
														maxlength={longest('set_shopping_yield', 'shopping_yield.noun')}
														autocomplete="off"
													/>
												</span>
												<!-- Under the two boxes on the wide layout, whose column is narrow. -->
												<span class="contents wide:flex wide:w-full wide:gap-3">
													<button type="submit" class="py-2 text-label text-accent uppercase">
														{m.shopping_yield_save()}
													</button>
													<button
														type="button"
														class="py-2 text-label text-ink-2 uppercase"
														onclick={() => (sizing = null)}
													>
														{m.shopping_cancel()}
													</button>
												</span>
											</form>
										</li>
									{/if}
								{/each}
							</ul>
							<!--
					A recipe joins the list from its own page, where you can see
					what you are choosing. There is no picker here, because
					choosing a recipe by its title alone is choosing a Branch
					blind — and a Branch is exactly what this list holds.
				-->
							<a class="quiet-button mt-3 text-accent" href="/recipes">{m.shopping_add_recipe()}</a>
						</Section>
					</div>
				</div>
			{/if}

			<div>
				<Section heading={m.shopping_to_buy()}>
					<ul>
						{#each list.rows as row (row.id)}
							{@const open = opened === row.id}
							<li class="border-b border-rule">
								<button
									type="button"
									class="flex w-full items-start gap-3 py-3 text-left"
									aria-expanded={open}
									aria-label={m.shopping_lines_for({ name: row.name })}
									onclick={() => (opened = open ? null : row.id)}
								>
									<span class="ingredient-marker shrink-0 bg-accent" aria-hidden="true"></span>
									<span class="min-w-0 flex-1">
										{#if brokenOpen(row)}
											<!--
										The row that could not be added: its Food at
										full size, and beneath it one line per
										recipe that wanted it, behind a hairline.
									-->
											<span class="block text-line">{row.name}</span>
											<span class="mt-2 block border-l border-rule pl-3">
												{#each row.parts as part, index (index)}
													<span class="flex items-baseline justify-between gap-3 py-px">
														<span class="text-label text-ink-2 uppercase">
															{part.sources.join(' · ')}
														</span>
														<span
															class="shrink-0 text-read whitespace-nowrap {part.kind === 'no_amount'
																? 'text-ink-2'
																: ''}"
														>
															{part.text}
														</span>
													</span>
												{/each}
											</span>
										{:else}
											<!--
										The ordinary row: one line, the amount right
										in its own column. A row made of somebody's
										own words has no amount slot at all.
									-->
											<span class="flex items-baseline justify-between gap-3">
												<span class="min-w-0 text-line">{row.name}</span>
												{#if row.parts.length === 1}
													<span
														class="shrink-0 text-read {row.parts[0].kind === 'no_amount'
															? 'text-ink-2'
															: ''}"
													>
														{row.parts[0].text}
													</span>
												{/if}
											</span>
										{/if}
										{#if row.said}
											<!--
										**Why a row that buys nothing buys nothing**
										(ADR 0008): this line stands for a recipe
										Kamosu could not open, and without the
										sentence it reads exactly like a line
										Kamosu could not interpret. Worded in the
										Core, so the recipe page says it the same
										way. Quiet, and never a warning: nobody did
										anything wrong.
									-->
											<span class="mt-1 block text-read text-ink-2">{row.said}</span>
										{/if}
									</span>
								</button>

								{#if open}
									<!--
								**The written lines, one tap away** (ADR 0002,
								ADR 0019). Whole, unrewritten, each under the
								recipe it came from — because where a machine
								judgement might mislead, Kamosu shows the
								originals rather than a badge about them.
							-->
									<div class="mb-3 border-t border-rule bg-ground-2 px-3 py-3">
										<p class="mb-3 text-label text-ink-2 uppercase">{m.shopping_made_from()}</p>
										{#if row.kind === 'loose'}
											<p class="text-read text-ink-2">{m.shopping_typed_by_you()}</p>
											<button
												type="button"
												class="mt-3 text-label text-accent uppercase"
												onclick={() => act(() => kamosu.removeLooseItem({ item_id: row.id }))}
											>
												{m.shopping_take_off()}
											</button>
										{:else}
											<ul class="grid gap-3">
												{#each row.lines as line, index (index)}
													<li>
														<span class="block text-label text-ink-2 uppercase">{line.recipe}</span>
														<span class="block text-line">{line.text}</span>
													</li>
												{/each}
											</ul>
										{/if}
									</div>
								{/if}
							</li>
						{/each}

						<!--
					A **Loose Item** is typed straight onto the list and never
					read: it carries no amount and merges with nothing, so
					typing *flour* beside a recipe that wants flour gives two
					lines (ADR 0024).
				-->
						<li class="py-3">
							{#if typing}
								<form class="flex items-center gap-3" onsubmit={typeItem}>
									<label class="sr-only" for="loose-item">{m.shopping_loose_label()}</label>
									<!-- svelte-ignore a11y_autofocus -->
									<input
										id="loose-item"
										class="min-w-0 flex-1 rounded-sm border border-rule bg-card px-3 py-2 text-line"
										bind:value={typed}
										maxlength={longest('add_loose_item', 'text')}
										placeholder={m.shopping_loose_placeholder()}
										autocomplete="off"
										autofocus
									/>
									<button type="submit" class="text-label text-accent uppercase">
										{m.shopping_loose_save()}
									</button>
									<button
										type="button"
										class="text-label text-ink-2 uppercase"
										onclick={() => {
											typing = false;
											typed = '';
										}}
									>
										{m.shopping_cancel()}
									</button>
								</form>
							{:else}
								<button
									type="button"
									class="quiet-button text-accent"
									onclick={() => (typing = true)}
									>{m.shopping_add_loose()}
								</button>
							{/if}
						</li>
					</ul>

					<!--
				**The way out** (ADR 0024). Nothing is ticked inside Kamosu
				because the list leaves and something else — Apple Notes,
				through a Shortcut — carries it round the shop and holds the
				ticks. A list with no door would make the missing tick a
				refusal rather than a boundary, so this is not a convenience:
				it is the other half of the decision.

				**Kamosu offers to empty and never does it.** The offer appears
				after the copy and waits. Emptying on the way out would be
				silent and unrecoverable, and this is the same instinct that
				makes a Merge Suggestion evidence rather than an instruction.
			-->
					{#if list.rows.length > 0}
						<div class="mt-6 border-t border-rule pt-6">
							<button type="button" class="quiet-button text-accent" onclick={send}>
								{m.shopping_send()}
							</button>

							{#if sent === 'failed'}
								<p class="mt-3 text-read text-support" role="alert">{m.shopping_send_failed()}</p>
							{:else if sent === 'yes'}
								<p class="mt-3 text-read text-ink-2">{m.shopping_sent()}</p>
							{/if}

							{#if offering}
								<div class="mt-3 flex flex-wrap items-baseline gap-3">
									<span class="text-read">{m.shopping_empty_offer()}</span>
									<button
										type="button"
										class="text-label text-accent uppercase"
										onclick={() => {
											offering = false;
											sent = 'no';
											const holds = copied;
											const gone = holds?.branch_ids ?? list?.chosen.map((each) => each.branch_id);
											void act(() =>
												noteTakenOff(gone ?? [], kamosu.emptyShoppingList(holds ? { holds } : {})),
											);
										}}
									>
										{m.shopping_empty_yes()}
									</button>
									<button
										type="button"
										class="text-label text-ink-2 uppercase"
										onclick={() => (offering = false)}
									>
										{m.shopping_empty_kept()}
									</button>
								</div>
							{/if}
						</div>
					{/if}
				</Section>
			</div>
		</div>
	{/if}
</Screen>

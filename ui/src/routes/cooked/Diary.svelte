<!--
	Cooked: the cooking diary (#60).

	Your Attempts sorted by date rather than by recipe, which is the whole of
	why this screen exists — *what did I cook that week* is a question the shelf
	cannot answer however it is filtered, because the shelf is filed by dish.
	So the headings here are months, and a recipe cooked four times appears
	four times.

	**Cookings nobody ever finished are in it**, marked and never hidden — see
	the mark itself, below, for why there is exactly one mark and not two.

	Everything here is one person's own. `list_attempts` is scoped to its
	caller in the Core, so there is no filter on this screen to get wrong and
	nothing to say about whose diary it is: it is yours, and there is no other.
-->
<script lang="ts">
	import { aMonth } from '#lib/dates.js';
	import Refusal from '#lib/Refusal.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { ratingLabel } from '#lib/rating.js';
	import { longest } from '#lib/longest.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import type { ListAttemptsOutput, PromoteAsCookedOutput } from '#lib/api/catalogue.js';
	import Screen from '#lib/shell/Screen.svelte';
	import Section from '#lib/shell/Section.svelte';
	import Empty from '#lib/shell/Empty.svelte';
	import { rereads } from '#lib/offline/device.svelte.js';
	import { useKeeping } from '#lib/offline/outbox.js';
	import { photographCooking, pickedFile } from '#lib/offline/photograph.js';
	import { FilePlace, isPicture } from '#lib/drop.svelte.js';
	import { DRAWN } from '#lib/drop-drawings.js';
	import DropHere from '#lib/DropHere.svelte';
	import AttemptPhoto from '#lib/offline/AttemptPhoto.svelte';
	import { said, saidOf } from '#lib/how-much.js';
	import { cookingDay } from '#lib/cooking-day.js';
	import { onlyOnThisPhone } from '#lib/offline/outbox.js';
	import PhotoToRecipe from '#lib/PhotoToRecipe.svelte';
	import KeepCooking from './KeepCooking.svelte';

	const kamosu = useKamosu();
	const keeping = useKeeping();

	/** One line of the diary: an Attempt, and the recipe it was cooked from. */
	type Entry = ListAttemptsOutput['attempts'][number];

	let entries = $state<Entry[] | undefined>(undefined);
	let failed = $state(false);

	/**
	 * Read the diary again once what this phone wrote with no network has
	 * reached the server (#77): the server's diary is then the truth, and it
	 * may say something the phone could not, such as a cooking the iPad
	 * started first.
	 */
	const reread = rereads('list_attempts');

	$effect(() => {
		void reread.count;
		let current = true;
		kamosu
			.listAttempts({})
			.then((diary) => {
				if (current) {
					entries = diary.attempts;
					failed = false;
				}
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				if (current) failed = true;
			});
		return () => {
			current = false;
		};
	});

	/**
	 * The months, newest first, each holding its own cookings in the order the
	 * Core sent them. A month is the heading a diary wants: fine enough that
	 * *that week* is a glance rather than a scroll, coarse enough that a run of
	 * evenings does not become a run of headings.
	 */
	const months = $derived.by(() => {
		const grouped: { key: string; heading: string; of: Entry[] }[] = [];
		for (const entry of entries ?? []) {
			const when = new Date(entry.created_at);
			const key = `${when.getFullYear()}-${when.getMonth()}`;
			const last = grouped.at(-1);
			if (last?.key === key) {
				last.of.push(entry);
			} else {
				grouped.push({
					key,
					heading: aMonth(when),
					of: [entry],
				});
			}
		}
		return grouped;
	});

	// --- opening one, correcting it, putting it away ----------------------
	//
	// An Attempt is freely editable and deletable by its cook, deliberately
	// unlike the recipe it was cooked from (ADR 0005): append-only is the price
	// of history that is shared and built upon, and a private diary is neither.

	/** Which entry has its panel open, by id — one at a time. */
	let opened = $state<string | null>(null);
	let draftNote = $state('');
	/**
	 * The verdict being chosen, which includes *none* — a rating is optional and
	 * taking one back off is an edit like any other. Typed off the field it
	 * edits rather than restated, so the day a fourth verdict is declared this
	 * offers it or fails the build.
	 */
	let draftRating = $state<Entry['rating']>(null);
	/**
	 * The note and rating the panel opened with, which the draft is compared
	 * against (#833): a diary read again meanwhile may already hold a note
	 * written on another device, and the cook never saw it to change it.
	 */
	let openedWith = $state<Pick<Entry, 'note' | 'rating'>>({ note: null, rating: null });
	let saving = $state(false);
	let deleting = $state(false);
	/** The open entry, with delete asked for and not yet confirmed. */
	let confirming = $state(false);
	let writeFailed = $state<string | undefined>(undefined);

	/** Counts the times one was opened: opened again, it holds the note as it was before. */
	let opening = $state(0);
	/** Whether a panel is drawn: a diary read again may have lost the cooking it was of. */
	const panelOpen = $derived(entries?.some(({ id }) => id === opened) ?? false);
	const elsewhere = refusedElsewhere(() => ({ place: panelOpen ? `${opening}` : 'none' }));
	/** For a change to this cooking, whose refusal may come once its panel has gone (#993). */
	const changing = ({ recipe }: Entry) =>
		elsewhere({ branchId: recipe.branch_id ?? undefined, title: recipe.title });

	/**
	 * Closes the panel this is asked in, as its answer comes, and no other
	 * (#995): not one opened since, the same cooking's opened again included.
	 */
	function closingThis() {
		const pressedIn = opening;
		return () => {
			if (opening === pressedIn) opened = null;
		};
	}

	/**
	 * The same cooking opened again before its save was answered holds the note
	 * as it was. It takes what was saved, but for what the cook changed since,
	 * so the panel and the entry under it say the same.
	 */
	function freshen(entry: Entry, saved: Pick<Entry, 'note' | 'rating'>) {
		if (opened !== entry.id) return;
		if (draftNote === (openedWith.note ?? '')) draftNote = saved.note ?? '';
		if (draftRating === openedWith.rating) draftRating = saved.rating;
		openedWith = { note: saved.note, rating: saved.rating };
	}

	function open(entry: Entry) {
		if (opened === entry.id) {
			opened = null;
			return;
		}
		opened = entry.id;
		opening += 1;
		draftNote = entry.note ?? '';
		draftRating = entry.rating;
		openedWith = { note: entry.note, rating: entry.rating };
		confirming = false;
		writeFailed = undefined;
	}

	/** Lay a saved change over the list in place. Nothing here needs refetching. */
	function layOver(id: Entry['id'], change: Partial<Entry>) {
		entries = (entries ?? []).map((entry) => (entry.id === id ? { ...entry, ...change } : entry));
	}

	/**
	 * Only what the cook changed since opening the panel is sent (#833). The
	 * diary may be the copy the phone last read, and a note sent back as it
	 * stood there would count as written now, over the one written on another
	 * device since.
	 */
	async function save(entry: Entry) {
		const trimmed = draftNote.trim();
		const note = trimmed === '' ? null : trimmed;
		const changed = {
			...(note !== openedWith.note ? { note } : {}),
			...(draftRating !== openedWith.rating ? { rating: draftRating } : {}),
		};
		if (Object.keys(changed).length === 0) {
			opened = null;
			return;
		}
		saving = true;
		const close = closingThis();
		const sayElsewhere = changing(entry);
		writeFailed = undefined;
		try {
			const edited = await kamosu.editAttempt({ attempt_id: entry.id, ...changed });
			layOver(entry.id, { note: edited.note, rating: edited.rating });
			close();
			freshen(entry, edited);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (!sayElsewhere(m.unsaid_cooking, error.message, changed.note ?? undefined))
				writeFailed = error.message;
		} finally {
			saving = false;
		}
	}

	/**
	 * A picture added to a cooking after the fact (#77): the other way in,
	 * beside the one at the stove, for the plate photographed at the table.
	 */
	let photographing = $state(false);
	/** The cooking a photograph was just put on in a Demo, which will not keep it (#403). */
	let photoInDemo = $state<string | undefined>(undefined);
	async function photograph(entry: Entry, picture: File | undefined) {
		if (!picture) return;
		photographing = true;
		const sayElsewhere = changing(entry);
		writeFailed = undefined;
		photoInDemo = undefined;
		try {
			const taken = await photographCooking(kamosu, keeping, entry.id, picture);
			layOver(entry.id, { photographs: taken.photographs });
			if (taken.inADemo) photoInDemo = entry.id;
		} catch (error) {
			if (!(error instanceof OperationError) && !(error instanceof DOMException)) throw error;
			if (!sayElsewhere(m.unsaid_cooking_photo, error.message)) writeFailed = error.message;
		} finally {
			photographing = false;
		}
	}

	/**
	 * A photograph dropped on the open cooking's own (ADR 0044, #205), which
	 * is Add a photo by another road: the same `photograph`, kept on the phone
	 * where there is no network, and not while one is already on its way.
	 */
	const photoPlace = new FilePlace(
		isPicture,
		(picture) => {
			const entry = entries?.find((entry) => entry.id === opened);
			if (entry) void photograph(entry, picture);
		},
		() => !photographing,
	);

	/**
	 * A cooking's picture on its way to the recipe (#110, option A): the one
	 * tapped, and the cooking that holds it. The sheet does the rest.
	 */
	let promoting = $state<{ entry: Entry; photograph: string } | null>(null);
	/**
	 * What the last promotion did, said on the cooking it came from — the sheet
	 * that did it has closed. By the Branch it landed on, which after a Copy is
	 * not the one this cooking was of.
	 */
	let promoted = $state<{ entry: Entry['id']; branchId: string; copied: boolean } | null>(null);

	/**
	 * Whether a picture can go onto the recipe from here: the recipe is still
	 * on the shelf, and the picture has reached the server. One taken with no
	 * network waits on the phone under a name the server does not know.
	 */
	const promotable = (entry: Entry, photograph: string) =>
		entry.recipe.branch_id !== null && !onlyOnThisPhone(photograph);

	/**
	 * The cookings whose changes were kept as a Version from here (#210), each
	 * with what `promote_as_cooked` answered: it names the Branch the Version
	 * is on now, which after a Copy is not the one the cooking was of. Held
	 * here and not in the section, so that reading the diary again does not
	 * take the words away. The entry is told at once that nothing is unkept,
	 * so it cannot offer again what was just kept.
	 */
	let keptAs = $state<Record<Entry['id'], PromoteAsCookedOutput>>({});

	function kept(entry: Entry, landed: PromoteAsCookedOutput) {
		keptAs[entry.id] = landed;
		layOver(entry.id, { unkept: null });
	}

	async function remove(entry: Entry) {
		deleting = true;
		const close = closingThis();
		const sayElsewhere = changing(entry);
		writeFailed = undefined;
		try {
			await kamosu.deleteAttempt({ attempt_id: entry.id });
			entries = (entries ?? []).filter((held) => held.id !== entry.id);
			close();
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (!sayElsewhere(m.unsaid_cooking_deleted, error.message)) writeFailed = error.message;
		} finally {
			deleting = false;
		}
	}

	/**
	 * How much was cooked, where it was not the recipe as written (#109):
	 * `24 servings · the recipe makes 12`, or `×2` for a recipe that never said
	 * what it makes. Nothing at all for a cooking as written — the ordinary
	 * case wears nothing here, as a finished cooking wears no mark.
	 *
	 * `?? null` because a diary the phone kept before #109 has no
	 * `written_yield` on it. One kept before #737 has no `yield_nouns`, and
	 * says the noun as the recipe wrote it.
	 */
	function howMuchCooked(entry: ListAttemptsOutput['attempts'][number]): string | null {
		const written = entry.recipe.written_yield ?? null;
		const nouns = entry.recipe.yield_nouns;
		const cooked = entry.cooking_yield && saidOf(entry.cooking_yield, written, nouns);
		// A multiplier on a recipe that says what it makes still says both —
		// `×½ · the recipe makes 3 servings` (#109: `×2` alone only where the
		// recipe says nothing).
		if (!cooked || !written) return cooked;
		return m.cooked_how_much({ amount: cooked, made: said(written, nouns) ?? '' });
	}
</script>

<Screen title={m.cooked_title()} blurb={m.cooked_blurb()} fills>
	{#if failed}
		<p class="text-body text-support" role="alert">{m.cooked_failed()}</p>
	{:else if !entries}
		<p class="text-body text-ink-2">{m.loading()}</p>
	{:else if entries.length === 0}
		<Empty>{m.cooked_empty()}</Empty>
	{:else}
		<p class="mb-3 text-label text-ink-2 uppercase" role="status">
			{entries.length === 1 ? m.cooked_count_one() : m.cooked_count({ count: entries.length })}
		</p>

		{#each months as month (month.key)}
			<Section heading={month.heading} class="mt-6!">
				<!--
					On the wide layout a month is a grid of cards (#201), and a
					cooking opens inside its own card. A card is as tall as the
					tallest in its row. Its button fills it and holds the card's
					padding, so a tap anywhere on a card opens it, the foot of a
					short one included.
				-->
				<ul class="diary-grid">
					{#each month.of as entry (entry.id)}
						<li
							class="border-b border-rule py-3 wide:flex wide:flex-col wide:rounded-sm wide:border wide:bg-card wide:p-0"
						>
							<button
								type="button"
								class="block w-full text-left wide:flex wide:flex-1 wide:flex-col wide:px-4 wide:py-3"
								aria-expanded={opened === entry.id}
								onclick={() => open(entry)}
							>
								<!-- The day goes under the name in a card, which is narrower than the phone's row. -->
								<span class="flex items-baseline justify-between gap-3 wide:flex-col wide:gap-0">
									<span class="min-w-0 font-display text-line">{entry.recipe.title}</span>
									<span class="shrink-0 text-read text-ink-2">{cookingDay(entry.created_at)}</span>
								</span>
								{#if howMuchCooked(entry)}
									<span class="mt-1 block text-read text-ink-2">{howMuchCooked(entry)}</span>
								{/if}

								<!--
									The mark, and only where there is something to mark: a
									finished cooking is the ordinary case and wears nothing.

									`finished_at` is the whole of the question. Kamosu also
									knows `resumable` — still unfinished, and touched inside
									three days — and this screen deliberately does not read
									it, because that interval decides whether resuming is
									*offered* and never whether the cooking happened
									(ADR 0010). A pan you walked away from a fortnight ago is
									still the cooking `start_attempt` hands you back, so it
									reads the same here as one from this evening. A mark that
									flipped at seventy-two hours, with nobody having touched
									anything, would be Kamosu describing its own prompt.
								-->
								{#if entry.finished_at === null}
									<span class="mt-1 block text-read text-support">
										{m.cooked_in_progress()}
									</span>
								{/if}
								{#if entry.rating}
									<span class="mt-1 block text-read text-accent uppercase">
										{ratingLabel(entry.rating)}
									</span>
								{/if}
								{#if entry.note}
									<span class="mt-1 block text-read text-ink-2">{entry.note}</span>
								{/if}
							</button>

							{#if opened === entry.id}
								<!-- Inside a card on the wide layout it is the card's own body under a
							     hairline, not a second box: boxed and tinted it read as the card
							     having ended where the body began (#227). -->
								<div
									class="mt-3 rounded-sm border border-rule bg-ground-2 p-3 wide:mx-4 wide:mt-0 wide:mb-3 wide:rounded-none wide:border-0 wide:border-t wide:bg-transparent wide:px-0 wide:pt-3"
								>
									{#if entry.recipe.branch_id}
										<a
											href={`/recipes/${entry.recipe.branch_id}`}
											class="block min-h-12 py-3 text-body text-accent"
										>
											{m.cooked_open_recipe()}
										</a>
									{:else}
										<!--
											Leaving a Kitchen is not a deletion: the cooking
											stays, under the name it was known by, and there
											is simply nowhere for it to open (#32's story 20).
										-->
										<p class="py-3 text-read text-ink-2">{m.cooked_gone()}</p>
									{/if}

									<!--
										The verdict, as a toggle group — the house pattern
										from Settings, named once by the heading the group
										points at. *Not said* is one of the four on purpose:
										a rating you can set and never take back off is not
										the freely editable Attempt ADR 0005 promised.
									-->
									<div class="mt-2 border-t border-rule pt-3">
										<h3 id={`${entry.id}-verdict`} class="mb-2 text-label text-ink-2 uppercase">
											{m.cooked_rating()}
										</h3>
										<ul class="flex flex-wrap gap-2" aria-labelledby={`${entry.id}-verdict`}>
											{#each [null, 'again', 'tweak', 'no'] as const as verdict (verdict ?? 'none')}
												<li>
													<button
														type="button"
														aria-pressed={draftRating === verdict}
														onclick={() => (draftRating = verdict)}
														class="second-button"
													>
														{verdict === null ? m.cooked_rating_none() : ratingLabel(verdict)}
													</button>
												</li>
											{/each}
										</ul>
									</div>

									<!--
										The cooking's pictures, and a way to add one (#77,
										option A). Taken at the stove or here, with or without a
										network: one not yet sent is shown from the phone.
									-->
									<div class="relative mt-3 border-t border-rule pt-3" {@attach photoPlace.listen}>
										{#if photoPlace.held}
											<DropHere part="frame" held={photoPlace.held} off />
										{/if}
										<h3 class="mb-2 text-label text-ink-2 uppercase">
											{m.cooked_photographs()}
										</h3>
										<div class="flex flex-wrap items-center gap-2">
											{#each entry.photographs as id (id)}
												{#if promotable(entry, id)}
													<button
														type="button"
														aria-label={m.cooked_use_photo()}
														onclick={() => (promoting = { entry, photograph: id })}
													>
														<AttemptPhoto {id} alt={m.cooked_photo_alt()} />
													</button>
												{:else}
													<AttemptPhoto {id} alt={m.cooked_photo_alt()} />
												{/if}
											{/each}
											<label
												class="relative flex min-h-12 cursor-pointer items-center rounded-sm border border-rule px-3 text-read text-ink-2
													{photographing ? 'opacity-60' : ''}"
											>
												{#if photoPlace.held}
													<DropHere
														part="words"
														held={photoPlace.held}
														icon={DRAWN.picture}
														edged
														says={{
															ok: m.drop_photo_cooking(),
															unsure: m.drop_photo_cooking_unsure(),
															no: m.drop_photo_cooking_only(),
														}}
													/>
												{/if}
												{entry.photographs.length > 0
													? m.cooked_add_another()
													: m.cooked_add_photo()}
												<input
													type="file"
													accept="image/*"
													class="sr-only"
													disabled={photographing}
													onchange={(event) => photograph(entry, pickedFile(event))}
												/>
											</label>
										</div>
										{#if photoPlace.refused}
											<p class="mt-2 text-read text-support" role="alert">
												{m.drop_photo_cooking_refused()}
											</p>
										{/if}
										{#if photoInDemo === entry.id}
											<p class="mt-2 text-read text-ink-2" role="status">{m.cook_photo_demo()}</p>
										{/if}
										{#if promoted?.entry === entry.id}
											<p class="mt-2 text-read text-accent" role="status">
												{#if promoted.copied}
													<!--
														A Copy is a different recipe from the one this
														cooking opens, so it gets its own way there.
													-->
													{m.cooked_promoted_copy()}
													<a href={`/recipes/${promoted.branchId}`} class="underline">
														{m.cooked_open_copy()}
													</a>
												{:else}
													{m.cooked_promoted()}
												{/if}
											</p>
										{:else if entry.photographs.some((id) => promotable(entry, id))}
											<p class="mt-2 text-read text-ink-2">{m.cooked_tap_photo()}</p>
										{/if}
									</div>

									<!--
										What this cooking changed, and keeping it as a Version
										(#210, option A). `?? null` because a diary the phone kept
										before #210 has no `unkept` on it.
									-->
									{#if (entry.unkept ?? null) !== null || keptAs[entry.id]}
										<KeepCooking
											{entry}
											kept={keptAs[entry.id] ?? null}
											onKept={(landed) => kept(entry, landed)}
										/>
									{/if}

									<label class="mt-3 grid gap-1 text-label text-ink-2 uppercase">
										{m.cooked_note()}
										<textarea
											bind:value={draftNote}
											maxlength={longest('edit_attempt', 'note')}
											rows="3"
											placeholder={m.cooked_no_note()}
											class="w-full rounded-sm border border-rule bg-card p-2 text-body text-ink"
										></textarea>
									</label>

									<div class="mt-3 grid gap-2">
										<button
											type="button"
											onclick={() => save(entry)}
											disabled={saving || deleting}
											class="main-button"
										>
											{saving ? m.cooked_saving() : m.cooked_save()}
										</button>

										{#if confirming}
											<p class="text-read text-support">{m.cooked_delete_confirm()}</p>
											<!-- In a card the two wrap onto two rows where their words do not fit side by side. -->
											<div class="flex gap-2 wide:flex-wrap">
												<button
													type="button"
													onclick={() => remove(entry)}
													disabled={deleting}
													class="second-button flex-1 loses"
												>
													{m.cooked_delete_yes()}
												</button>
												<button
													type="button"
													onclick={() => (confirming = false)}
													class="second-button flex-1"
												>
													{m.cooked_delete_no()}
												</button>
											</div>
										{:else}
											<button
												type="button"
												onclick={() => (confirming = true)}
												class="second-button loses"
											>
												{m.cooked_delete()}
											</button>
										{/if}

										{#if writeFailed}
											<p class="text-read text-support" role="alert">
												{m.cooked_write_failed()}
												<Refusal words={writeFailed} />
											</p>
										{/if}
									</div>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			</Section>
		{/each}
	{/if}

	{#if promoting?.entry.recipe.branch_id}
		{@const { entry, photograph } = promoting}
		<PhotoToRecipe
			branchId={promoting.entry.recipe.branch_id}
			pictures={[{ photograph, attempt: entry.id, taken: cookingDay(entry.created_at) }]}
			picked={photograph}
			onPromoted={(landed) => {
				promoted = { entry: entry.id, branchId: landed.branch_id, copied: landed.copied };
				promoting = null;
			}}
			onClose={() => (promoting = null)}
		/>
	{/if}
</Screen>

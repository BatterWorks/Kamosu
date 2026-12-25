<!--
	One Food: what it is called, what a cup of it weighs, and how much it matters (#107).

	Chosen on 22 September 2026 from three designs drawn at a phone
	viewport — a Food is a page, reached two ways: from the Ingredient Line that
	named it, and from the Foods list in Settings. The alternative designs put
	the whole of this inside the Reading corrector, or only in Settings; the
	first cannot reach a Food no recipe in front of you names, and the second is
	a screen away from the moment somebody is holding the bag.

	**NOTHING HERE IS RECIPE CONTENT (ADR 0002).** A Food is Kamosu's
	understanding of an Ingredient Line, never the line itself. Correcting one
	writes no Version, changes no written line and appears in no Thread — which
	is said on the page rather than merely being true, because a screen that
	quietly edits recipes and a screen that quietly does not look identical.

	**THE READING COUNT IS THE HONEST MEASURE.** `get_food` answers how many
	Readings point at this Food, and that is the only fact on the page that says
	whether correcting it is worth anything. A Food nothing points at is a Food
	nobody will notice you fixed.

	**A NAME PER LANGUAGE IS NOT A TRANSLATION OF ANYTHING** (ADR 0006). Teaching
	the Food called `flour` that it is also `farine` is what puts both on one
	shopping-list line. It says nothing about any recipe's Language, and the page
	says so, because "add French" on a screen full of English otherwise reads as
	an offer to translate a recipe.

	**SEVERAL NAMES IN ONE LANGUAGE ARE ONE ROW** (#179, option B, chosen on
	27 September 2026 over a row per name). A Food may answer to
	"œufs" and "œuf", and a line naming either reads as it. The row shows them
	joined "œufs · œuf", as the Foods list already does, and Change opens a box
	per name with Take off beside it, an empty box for another, and one Save for
	the Language. The first name is the one lists show, and the editor says so.

	**THE LAST NAME CANNOT BE TAKEN OFF.** A Food is known by its words alone, so
	the Core refuses `set_food_names` when it would leave none. The refusal is
	worded here as a sentence and Take off is simply absent on a Food's only
	name — a button that exists to explain why it does not work is worse than no
	button. The Core's refusal is still shown verbatim if it ever arrives, since
	it is written to be read.

	**SAID ONCE, WHERE IT MATTERS** (#653, approved as drawn on 24 November
	2026, `.dev/prototypes/653-settings/food.html`). One sentence under the
	title says what a Food is and that changing it changes no recipe. A row per
	Language, its name or a dash, with *Add* or *Change*. What a name in
	another Language does, and why the last name stays, are said inside the
	form that *Add* and *Change* open, where somebody is deciding.

	**WHAT IS NOT HERE.** No nutrition editor: #72 made nutrition a manual
	per-recipe field and deferred per-ingredient data, and all 607 Foods answer
	`nutrition: null` correctly. No merge, no delete, no merge preview: those are
	the Operator's and live on the Operator's screen (#103).

	**ON THE WIDE LAYOUT IT IS A CARD BESIDE THE FOODS LIST** (#199, ADR 0044),
	and one Food follows another there without the page being left. The Food on
	screen stays until the next has been read, so walking the list with the
	arrows does not blink "Loading" between every two. Nothing can be saved in
	that moment, since what is on screen is no longer the Food the address
	names.
-->
<script lang="ts">
	import { longest } from '#lib/longest.js';
	import { m } from '#lib/paraglide/messages.js';
	import Refusal from '#lib/Refusal.svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { useRoom } from '#lib/room.svelte.js';
	import { useCorrected } from '../corrected.svelte';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import Screen from '#lib/shell/Screen.svelte';
	import Section from '#lib/shell/Section.svelte';
	import { languageName } from '#lib/language.js';
	import {
		cupWeightBox,
		linesPointingAt,
		NAME_LANGUAGES,
		namesIn,
		type Food,
		type NameLanguage,
	} from '#lib/foods.js';

	interface Props {
		foodId: string;
	}

	let { foodId }: Props = $props();

	const kamosu = useKamosu();
	const room = useRoom();
	const corrected = useCorrected();
	/**
	 * A card, where the Foods list is beside this page: on the wide layout,
	 * which is the one place the list is kept (`Foods.svelte`, #199).
	 */
	const card = $derived(room.wide);

	let food = $state<Food | undefined>(undefined);
	/** Set when the Food itself could not be read: there is no page without it. */
	let unreachable = $state(false);
	/** A refusal from an act, shown in the words it arrived in. */
	let said = $state<string | undefined>(undefined);
	let working = $state(false);
	/**
	 * The Food the address names is being read. Where one Food follows another
	 * (#199), the last one is still on screen meanwhile and nothing of it may
	 * be saved.
	 */
	let reading = $state(false);
	const held = $derived(working || reading);

	/**
	 * Which Language's names are open, the names it had as they are being
	 * edited, and the empty box for one more.
	 */
	let editing = $state<NameLanguage | null>(null);
	let drafts = $state<string[]>([]);
	let another = $state('');

	/** What is refused once the cook is on another page, or another Food's, is said there (#995). */
	const elsewhere = refusedElsewhere(() => ({
		title: food?.name ?? m.food_unnamed(),
		place: foodId,
	}));

	/** The Cup Weight box. Seeded from the Food each time one is loaded. */
	let grams = $state('');

	$effect(() => {
		let current = true;
		// What was open or said about the last Food is not about this one.
		unreachable = false;
		said = undefined;
		editing = null;
		reading = true;
		kamosu
			.getFood({ food_id: foodId })
			.then((answer) => {
				if (!current) return;
				reading = false;
				food = answer;
				grams = cupWeightBox(answer.cup_weight_grams);
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				if (!current) return;
				reading = false;
				unreachable = true;
			});
		return () => {
			current = false;
		};
	});

	/**
	 * Every act on this page answers with the whole Food, so what is drawn after
	 * one is the Core's own answer rather than anything patched together here.
	 * `settle` is the form it was saved from, and no other: what is typed in the
	 * other form is not saved, nor is what was typed since in this one (#997).
	 */
	async function act(
		run: () => Promise<Food>,
		what: (of: { title: string }) => string,
		settle: (answered: Food) => void,
	) {
		const acted = foodId;
		// Another Food may be opened in place of this one before the answer
		// arrives (#199). The answer is still told to the list, whose row it is,
		// and no longer drawn here, where it would be the last Food under this
		// one's address.
		const still = () => foodId === acted;
		const sayElsewhere = elsewhere();
		working = true;
		said = undefined;
		try {
			const answered = await run();
			if (corrected) corrected.latest = answered;
			if (!still()) return;
			food = answered;
			settle(answered);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (!sayElsewhere(what, error.message)) said = error.message;
		} finally {
			working = false;
		}
	}

	/** What Save would send: every box that holds something, in order. */
	const wanted = $derived(
		[...drafts, another].map((name) => name.trim()).filter((name) => name !== ''),
	);

	/** Whether some other Language still names the Food while this one is open. */
	const namedElsewhere = $derived(food?.names.some((named) => named.language !== editing) ?? false);

	function saveNames(language: NameLanguage) {
		const names = wanted;
		return act(
			() => kamosu.setFoodNames({ food_id: foodId, language, names }),
			m.unsaid_food_names,
			() => {
				if (names.join('\n') === wanted.join('\n')) editing = null;
			},
		);
	}

	/**
	 * An empty box clears the Cup Weight back to "offers millilitres instead of
	 * grams", which is an ordinary state and the one every Food starts in — not
	 * a failure to fill something in.
	 */
	function saveCupWeight() {
		const typed = grams.trim();
		const save = (cup_weight_grams: number | null) =>
			act(
				() => kamosu.setFoodCupWeight({ food_id: foodId, cup_weight_grams }),
				m.unsaid_food_cup_weight,
				(answered) => {
					if (grams.trim() === typed) grams = cupWeightBox(answered.cup_weight_grams);
				},
			);
		if (typed === '') return save(null);
		// Comma or point: a French keyboard writes 125,5 and means what an
		// English one writes as 125.5.
		const value = Number(typed.replace(',', '.'));
		if (!Number.isFinite(value) || value <= 0) {
			said = m.food_cup_weight_must_be_a_number();
			return Promise.resolve();
		}
		return save(value);
	}

	const nameCount = $derived(food?.names.length ?? 0);

	function startEditing(language: NameLanguage) {
		drafts = food ? namesIn(food, language) : [];
		another = '';
		editing = language;
	}

	function takeOff(index: number) {
		drafts = drafts.filter((_, at) => at !== index);
	}
</script>

{#if unreachable}
	<Screen {card} title={m.food_unknown_title()} blurb={m.food_unknown_blurb()} />
{:else if food === undefined}
	<Screen {card} title={m.loading()} />
{:else}
	<Screen {card} title={food.name ?? m.food_unnamed()} blurb={m.food_blurb()}>
		<p class="text-body text-ink">
			{linesPointingAt(food.reading_count)}
		</p>

		<Section heading={m.food_called()}>
			{#each NAME_LANGUAGES as language (language)}
				{@const named = namesIn(food, language)}
				<div class="border-b border-rule py-3">
					{#if editing === language}
						<!-- A form, so Enter in a name saves the names (#203). -->
						<form
							onsubmit={(event) => {
								event.preventDefault();
								void saveNames(language);
							}}
						>
							<span class="block text-label text-ink-2 uppercase">{languageName(language)}</span>
							{#each drafts, index}
								{@const label = m.food_name_numbered({
									language: languageName(language),
									number: index + 1,
								})}
								<div class="mt-2 flex items-center gap-2">
									<input
										bind:value={drafts[index]}
										maxlength={longest('set_food_names', 'names[]')}
										aria-label={label}
										class="w-full min-w-0 rounded-sm border border-rule bg-ground p-2 text-body"
									/>
									<!--
									Absent on a Food's only name: the Core refuses it, and the
									sentence below the names says why. Typing a replacement into
									the empty box makes it a name that may go.
								-->
									{#if wanted.length > 1 || namedElsewhere}
										<button
											type="button"
											onclick={() => takeOff(index)}
											aria-label={m.food_name_remove_named({ name: drafts[index].trim() || label })}
											class="quiet-button shrink-0 text-support"
										>
											{m.food_name_remove()}
										</button>
									{/if}
								</div>
							{/each}
							<input
								bind:value={another}
								maxlength={longest('set_food_names', 'names[]')}
								aria-label={m.food_name_another({ language: languageName(language) })}
								placeholder={m.food_name_another({ language: languageName(language) })}
								class="mt-2 w-full rounded-sm border border-rule bg-ground p-2 text-body"
							/>
							<p class="mt-2 text-read text-ink">{m.food_names_first_shown()}</p>
							<p class="mt-2 text-read text-ink">{m.food_names_not_a_translation()}</p>
							{#if nameCount <= 1}
								<p class="mt-2 text-read text-ink">{m.food_keeps_one_name()}</p>
							{/if}
							<div class="mt-3 grid grid-cols-2 gap-3">
								<button type="button" onclick={() => (editing = null)} class="second-button">
									{m.food_name_cancel()}
								</button>
								<button
									type="submit"
									disabled={held || (wanted.length === 0 && !namedElsewhere)}
									class="main-button"
								>
									{m.food_name_save()}
								</button>
							</div>
						</form>
					{:else}
						<div class="flex items-center justify-between gap-3">
							<span class="min-w-0">
								<span class="block text-read text-ink-2">{languageName(language)}</span>
								{#if named.length === 0}
									<span class="block text-body text-ink-2">
										<span aria-hidden="true">—</span>
										<span class="sr-only">
											{m.food_not_named({ language: languageName(language) })}
										</span>
									</span>
								{:else}
									<span class="block text-body text-ink">{named.join(' · ')}</span>
								{/if}
							</span>
							<!--
								The button says `Add` or `Change`, which is all the room a phone
								has and all a reader needs beside the Language it sits next to.
								Anybody listening to the page instead gets the whole sentence,
								because three identical `Change`s read aloud in a row name
								nothing at all.
							-->
							<button
								type="button"
								disabled={held}
								onclick={() => startEditing(language)}
								aria-label={named.length === 0
									? m.food_name_add_in({ language: languageName(language) })
									: m.food_name_change_in({ language: languageName(language) })}
								class="quiet-button shrink-0 text-accent"
							>
								{named.length === 0 ? m.food_name_add() : m.food_name_change()}
							</button>
						</div>
					{/if}
				</div>
			{/each}
		</Section>

		<Section heading={m.food_cup_weight()}>
			<!-- A form, so Enter in the box saves what a cup weighs (#203). -->
			<form
				onsubmit={(event) => {
					event.preventDefault();
					void saveCupWeight();
				}}
			>
				<div class="flex items-center gap-2">
					<input
						bind:value={grams}
						inputmode="decimal"
						aria-label={m.food_cup_weight()}
						placeholder={m.food_cup_weight_none()}
						class="w-40 min-h-12 rounded-sm border border-rule bg-card px-2 text-body"
					/>
					<span class="text-body text-ink">{m.food_grams()}</span>
				</div>
				<p class="mt-2 text-read text-ink">{m.food_cup_weight_explained()}</p>
				<button type="submit" disabled={held} class="mt-3 second-button">
					{m.food_cup_weight_save()}
				</button>
			</form>
		</Section>

		{#if said}
			<p class="mt-4 text-body text-support" role="alert"><Refusal words={said} /></p>
		{/if}
	</Screen>
{/if}

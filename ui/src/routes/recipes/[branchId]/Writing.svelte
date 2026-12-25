<!--
	Writing a recipe (#83). The other half of #81, which only reads.

	THE PAGE IS THE PAGE. Direction A was chosen on 20 September 2026,
	against four full mockups drawn on Dan Dan Noodles out of the real
	86-recipe export, and the reasoning is on #83 rather than repeated here.
	What it settled, and what this file has to keep true:

	  · there is NO SECOND SCREEN. Hero, the facts, Ingredients, and the Method
	    underneath them, in the order #81 puts them, each part becoming a field
	    where it already sits. A separate compose screen was drawn (B) and
	    rejected, so moving any part of this onto its own route undoes the
	    choice;
	  · a long list is ONE RUN OF TYPING. Return at the end of a line makes the
	    next one, so twenty-one lines is not twenty-one taps of *add another*;
	  · both lists carry BOTH controls — a line or a step, and a heading — and
	    each drops the new thing in where the cursor is, so a heading goes into
	    the middle of a list without retyping what follows it.

	One argument was put for the separate screen and it was wrong:
	that a long list gets more room there. The hero scrolls away, so it does
	not. That mistake is recorded on #83 so nobody re-derives it.

	AN INGREDIENT LINE IS ONE FREE-TEXT FIELD (ADR 0002, #43). Never an amount
	box, a unit box and a food box. `2 poignées de farine, environ` goes in and
	comes out as typed, and nothing here rewrites a character of it. What
	Kamosu understands OF that line — the amount, the Unit, the Food — is the
	Reading, and it is corrected on the reading page and is no part of this
	screen (ADR 0021).

	ONE PART OF THE READING IS HERE, AND ONLY ONE (#87): whether the line names
	a RECIPE rather than a Food. It was settled on 20 September 2026 that the
	act of saying *this line is a recipe* is designed once against both screens
	and wears the same small matcha control on both, so it is here as well as in
	the reading page's corrector.

	It is not the exception it looks like. The other three are Kamosu's reading
	of words you wrote, which is why correcting them belongs where you read
	them. This one is not readable from the words at all and never will be:
	ADR 0008 refuses matching `500 g plain flour` against a flour recipe in as
	many words. Only the person typing the line knows, and this is where they
	are.

	WHAT IT COSTS, AND WHY IT IS PAID AFTER THE SAVE. A Reading is keyed to the
	Version it belongs to, and the Version this screen is writing does not exist
	yet — so a pointer cannot be attached until the save lands. It is applied
	immediately afterwards, with `set_reading`, against the Version that just
	landed. The recipe is re-read first for one reason: `set_reading` replaces
	the WHOLE Reading, and the amount and the Unit it would otherwise clear are
	the ones the Core has just worked out of the new line. `500 g pizza dough`
	losing its 500 does not look broken — it silently means the whole dough
	(ADR 0008).

	A SECTION IS A REAL OBJECT in both lists, not a line pretending to be one:
	it is stored as `kind: "section"` and it survives a save as itself.

	A LINE IS DRAGGED, AND THE LIST REARRANGES UNDER IT. You put the line where
	you can see it going, rather than describing the move and watching it
	happen afterwards. This is the handle the mockup drew, and it is the
	control that was approved, so a two-step *move, then choose where* is not
	a substitute for it.

	It is built on pointer events. HTML5 drag-and-drop does not fire on touch
	at all, which on a phone-first app would make rearranging a desktop-only
	feature. The handle captures the pointer, so the drag survives the row
	moving out from under the finger — which happens immediately, because that
	is the point. The arrow keys move a row one place at a time, because a
	control that can only be dragged cannot be reached from a keyboard and
	`svelte-check` counts that as a build failure here (ADR 0012).

	THE SAVE SAYS WHICH OF TWO THINGS IT IS ABOUT TO DO (#54), before it does
	it, in fixed words, and the two are not the same control. Saving a recipe
	one of your Kitchens holds writes a Version on that Branch. Saving one they
	do not forks a Branch of the same Lineage, held by you. Whether this is a
	fork is read off the Kitchens the caller actually cooks in, never guessed.

	WHAT A SAVE DID IS SAID BY THE PAGE, NOT BY THIS SCREEN. Saving closes this
	screen, so a line drawn here would be destroyed before anybody read it —
	which is exactly what happened the first time it was written that way. The
	outcome goes up through `onSaved` and the recipe page says it.

	There are two things worth saying. A second save by the same Hand within
	`COLLAPSE_WINDOW_SECONDS` joins the Version already being shaped instead of
	appending (`src/core/recipes.rs`), and a save that silently made no Thread
	entry reads as a save that did not happen. And a Copy lands on a DIFFERENT
	Branch: the answer's `branch_id` is the new one, so the page has to go
	there or the cook is left reading the recipe they did not change.

	WHILE A SAVE IS ON ITS WAY NOTHING HERE CAN BE WRITTEN (#959). The save
	closes this screen when it lands, so a word typed after the tap would go
	with it, under a page saying *Saved.* The recipe links and the Steps' ticks
	are sent after the Version, counted in the lines as they stand here, and
	must not find them moved. Cancel still answers, and leaves at once (#946).
	So a field added to the draft goes inside the part that is `inert` while
	`saving`, one added to the save sheet is `readonly` or `disabled` then, and
	a sheet that changes the draft is closed by `openSheet`.

	OFFLINE THIS SCREEN IS NOT REACHED (ADR 0013, #76). Editing needs the
	server and the button that opens this says so, drawn with `NeedsServer`.
	There is no queue, because an offline edit queue is a merge.

	THERE IS STILL NO DELETE HERE, and now for a better reason. The mockup drew
	one; until #120 Kamosu had no `delete_recipe` Operation at all, and a
	button for an Operation that does not exist is worse than its absence.

	The Operation exists now, and the act lives on the recipe page instead —
	set apart below the actions, where `Recipe.svelte` records why. Keeping it
	off this screen was decided rather than inherited: this screen holds an
	unsaved draft the whole time it is open, so a delete sitting beside Save
	would let one set of buttons ask both "keep what I typed?" and "destroy the
	recipe?". Those are not questions to answer in the same glance.
-->
<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { cutToFit, longest } from '#lib/longest.js';
	import Refusal from '#lib/Refusal.svelte';
	import type { Attachment } from 'svelte/attachments';
	import { m } from '#lib/paraglide/messages.js';
	import SheetFrame from '#lib/SheetFrame.svelte';
	import Section from '#lib/shell/Section.svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { usePhotograph } from '#lib/api/upload.js';
	import type {
		ChangedSinceOutput,
		GetRecipeOutput,
		ReadPastedRecipeOutput,
	} from '#lib/api/catalogue.js';
	import { languageName, type WrittenLanguage } from '#lib/language.js';
	import { hostOf } from '#lib/source.js';
	import { copySaid, type Whose } from '#lib/cookbook.js';
	import Cover from '#lib/cover/Cover.svelte';
	import { FilePlace, isPicture } from '#lib/drop.svelte.js';
	import { DRAWN, drawnFor } from '#lib/drop-drawings.js';
	import DropCover from '#lib/DropCover.svelte';
	import DropHere from '#lib/DropHere.svelte';
	import ComponentPicker, { type NamedRecipe } from './ComponentPicker.svelte';
	import StepUsesSheet from './StepUsesSheet.svelte';
	import ChangedMeanwhile from './ChangedMeanwhile.svelte';
	import { leaving, type DraftLine } from './meanwhile';
	import type { ChangedUnder, HeldDraft, Line, OpenedOn, Step, Written } from './held-draft';
	import PasteCheck from '#lib/PasteCheck.svelte';
	import { drafted as splitPaste, readPasted } from '#lib/pasted.svelte.js';
	import { joined, split } from '#lib/duration.js';
	import { stillOnThePage } from '#lib/still-here.js';
	import { saidInPassing, sayLater, saySavedInPart, whileEditing } from '#lib/unsaid.svelte.js';

	type Content = GetRecipeOutput['versions'][number]['content'];
	type Cooking = GetRecipeOutput['versions'][number]['cooking'];

	interface Props {
		branchId: string;
		lineageId: string;
		/**
		 * Whether a save lands on this Branch, and why not where it does not:
		 * the Core's answer, from whose Cookbook the Branch is in and whether
		 * it arrived there (ADR 0041, #132). Where it does not, a save starts
		 * the cook's own Branch in their own Cookbook.
		 */
		whose: Whose;
		/** The recipe as it stands, which is what the draft below starts from. */
		content: Content;
		/**
		 * The Version the Branch stands on, read once when this screen opens and sent
		 * with the save (#536). Where somebody saved since, from another tab
		 * or device too, the Core makes this save a Version of its own rather
		 * than folding it into theirs.
		 */
		baseVersionId: string;
		/**
		 * The Components of the recipe as it stands, so a line that already
		 * names a Recipe opens saying so rather than looking like an ordinary
		 * line somebody is about to lose the pointer on. Only the top level:
		 * a Component inside a Component belongs to the inner recipe, and is
		 * edited on the inner recipe's own page.
		 */
		components?: GetRecipeOutput['versions'][number]['components'];
		/**
		 * Which lines each Step of the recipe as it stands uses (#456), as the
		 * Core reads it or a cook set it by hand (ADR 0054). Only where the
		 * draft below starts from that recipe's own Steps and lines: a paste
		 * put in their place has nothing read yet.
		 */
		cooking?: Cooking;
		/**
		 * **Translating rather than editing** (#106, ADR 0006): the Language
		 * the draft below is being rendered into. Set, the save calls
		 * `start_translation` and makes an ordinary Branch of the same Lineage
		 * in that Language; the recipe being translated is not touched.
		 *
		 * The screen is otherwise the same screen, which is the point. A
		 * translation is a recipe, so it is written where recipes are written —
		 * there is no translation editor, and the draft starts as the source's
		 * own words because replacing them in place is what translating is.
		 */
		translatingInto?: WrittenLanguage;
		/**
		 * What was written here before, given back after its save was refused
		 * with the cook gone (#945). The rest of these are then what that screen
		 * was opened on.
		 */
		held?: HeldDraft;
		/** Whether this is the newer recipe, opened in a dropped draft's place (#852). */
		again?: boolean;
		onCancel: () => void;
		/**
		 * The recipe changed while this was open, and the cook chose the newer
		 * one (#852): this draft is dropped, and the page opens the screen again
		 * on what `changed_since` answered.
		 */
		onStartAgain: (since: ChangedSinceOutput) => void;
		/**
		 * A Version landed. The page re-reads and this screen closes, so what
		 * happened is handed UP rather than said here: a line drawn by a
		 * component that is about to be destroyed is a line nobody reads.
		 *
		 * `branch_id` is the Branch the Version is on, which after a Copy is
		 * the NEW one rather than the one that was open. `varied` is the name
		 * of a variation this save started beside the recipe (#131), which the
		 * page says on the one it lands on.
		 *
		 * `named` is false where the Version landed but a line naming another
		 * recipe could not be marked (#87). It travels with the rest for the
		 * same reason they do: the screen that knows is closing.
		 *
		 * `version_id` is the Version the Branch now stands on. Where it is the
		 * one the page already held, the save changed nothing (#329).
		 *
		 * `language_offer` is the Language this text reads as where that
		 * disagrees with the one the recipe carries — an offer to be put to
		 * the cook and never a change (#106, ADR 0006). It travels up with the
		 * rest because it belongs to THIS save and to no later read: nothing
		 * stores it, and `get_recipe` does not answer it. A Translation's
		 * first save answers none, since it declared its own Language.
		 *
		 * `stepped` is false where the Version landed but which lines a Step
		 * uses could not be set (#456), for the reason `named` travels.
		 * `corrected` is whether this save sent any Step's lines at all,
		 * which is a change even where the Version is the one already held.
		 *
		 * `stillHere` is false where this screen was closed before the save
		 * answered (#946): another edit may be open in its place.
		 */
		onSaved: (
			landed: {
				branch_id: string;
				/** What the recipe is called now. */
				title: string;
				version_id: string;
				collapsed: boolean;
				copied: boolean;
				named: boolean;
				stepped: boolean;
				corrected: boolean;
				language_offer: string | null;
				varied?: string;
			},
			stillHere: boolean,
		) => void;
	}

	let {
		branchId,
		lineageId,
		whose,
		content,
		baseVersionId,
		components = [],
		cooking,
		translatingInto,
		held,
		again = false,
		onCancel,
		onStartAgain,
		onSaved,
	}: Props = $props();

	/**
	 * The base, read once when the screen opens, as the draft is (#536). The
	 * page re-reads the recipe behind an open editor, and a base that followed
	 * it would say a draft written from the old Version came from the new one.
	 */
	const openedFrom = untrack(() => baseVersionId);

	/**
	 * The recipe the draft is of, read once for the same reason (#935). The page
	 * may go to another recipe while a save is on its way, and `branchId` with
	 * it: these words are not that one's, and neither is what the save answers.
	 */
	const draftOf = untrack(() => branchId);

	/** All this opened on, for a save refused once the cook has gone (#945). */
	const openedOn: OpenedOn = untrack(() => ({
		lineageId,
		whose,
		baseVersionId,
		content,
		components,
		cooking,
		translatingInto,
	}));

	/** The words each list was seeded with, by place (#852). */
	const seededWith = untrack(() => ({
		ingredients: content.ingredients.map((line) => line.text),
		steps: content.steps.map((line) => line.text),
	}));

	/** Whether this screen is rendering the recipe into another Language rather than editing it. */
	const translating = $derived(translatingInto !== undefined);

	const kamosu = useKamosu();
	const stillHere = stillOnThePage();
	const passing = saidInPassing();
	onDestroy(passing.gone);
	const sendPhotograph = usePhotograph();
	const uid = $props.id();
	/** Ties the Cook box to the line beneath the strip that says what goes in it (#118). */
	const cookHintId = `${uid}-cook-hint`;

	let nextId = untrack(() =>
		held ? Math.max(0, ...[...held.written.lines, ...held.written.steps].map((row) => row.id)) : 0,
	);
	/** Every row has an id of its own, which its list is keyed by (`held-draft.ts`). */
	const id = () => (nextId += 1);

	// ---- the draft ------------------------------------------------------

	/**
	 * Which lines already name a Recipe, by index into the written list. Read
	 * off the Components the Core unfolded rather than off the Readings,
	 * because the Component is the one that carries the title.
	 */
	const namedAtOpening = new Map<number, NamedRecipe>(
		openedOn.components
			.filter((component) => component.path.length === 1)
			.map((component) => [
				component.path[0] as number,
				{ lineageId: component.lineage_id, title: component.title },
			]),
	);

	/** The recipe as this screen writes it, before anything is typed. */
	const asItStands = (from: Content): Written => ({
		title: from.title,
		mainPhoto: from.main_photo,
		prep: split(from.prep_time_minutes),
		cook: split(from.cook_time_minutes),
		yieldAmount: from.yield?.amount ?? '',
		yieldNoun: from.yield?.noun ?? '',
		note: from.note ?? '',
		sourceText: from.source?.text ?? '',
		sourceLink: from.source?.link ?? '',
		calories: from.nutrition === null ? '' : String(from.nutrition.calories),
		basis: from.nutrition?.basis ?? 'per_serving',
		lines: from.ingredients.map((item, index) => ({
			id: id(),
			kind: item.kind,
			text: item.text,
			namedRecipe: namedAtOpening.get(index) ?? null,
			from: index,
		})),
		steps: from.steps.map((item, index) => ({
			id: id(),
			kind: item.kind,
			text: item.text,
			photo: item.photo ?? null,
			from: index,
			ticked: null,
		})),
		versionName: '',
		changeNote: '',
		beside: false,
		variationName: '',
	});

	/**
	 * Seeded ONCE, from the recipe as it stood when this opened or from the words
	 * a refused save gives back. Deliberately not derived from the prop: a
	 * re-read landing mid-sentence must not overwrite what somebody is halfway
	 * through typing.
	 */
	const seed = untrack(() => held?.written ?? asItStands(openedOn.content));

	let title = $state(seed.title);
	let mainPhoto = $state(seed.mainPhoto);
	/**
	 * Each time is two boxes, hours and minutes (#175): a 9-hour prove is `9`
	 * in the hours box, and nobody works out that it is 540 minutes. What is
	 * saved is still whole minutes, joined on the way out.
	 */
	const prep = $state({ ...seed.prep });
	const cook = $state({ ...seed.cook });
	let yieldAmount = $state(seed.yieldAmount);
	let yieldNoun = $state(seed.yieldNoun);
	let note = $state(seed.note);
	let sourceText = $state(seed.sourceText);
	let sourceLink = $state(seed.sourceLink);
	/**
	 * The Nutrition figure, typed at the foot of the Ingredients — where #84
	 * put it for reading, so writing it is in the same place. The basis is
	 * typed WITH the number rather than being a setting somewhere: 308 says
	 * nothing until it says what it counts, and a serving and 100 g do not
	 * convert into each other without a weight the recipe does not carry.
	 *
	 * An empty number means the recipe has no figure, whatever the basis says.
	 * Most recipes have none, so that is the ordinary path rather than the edge.
	 *
	 * The `per_serving` it opens at is the control's opening position on a
	 * recipe that carries no figure at all, not a guess about one that does:
	 * where there IS a figure its own basis is read off it.
	 */
	let calories = $state(seed.calories);
	let basis = $state(seed.basis);
	let lines = $state(seed.lines);
	let steps = $state(seed.steps);

	/**
	 * The row last written in, so *Add a line* and *Add a heading* put the new
	 * thing beside it rather than always at the foot. It deliberately survives
	 * the field losing focus, because pressing one of those buttons is what
	 * takes focus away and the row it inserts after still has to be known. A
	 * removal or a move clears it, since the index it holds stops meaning
	 * anything then.
	 */
	let cursor = $state<{ list: 'lines' | 'steps'; index: number } | null>(null);
	/** The row under the finger, while one is being dragged. */
	let dragging = $state<{ list: 'lines' | 'steps'; index: number } | null>(null);
	/** The two lists' own elements, which a drag measures the rows of. */
	let linesEl = $state<HTMLElement | undefined>(undefined);
	let stepsEl = $state<HTMLElement | undefined>(undefined);

	/** The places whose last picture did not arrive (#852). */
	const unkept = new SvelteSet<PhotoPlace>();
	/**
	 * Which line the picker is open for, by the row's own id rather than its
	 * index (#87) — the same reason the list is keyed by id: an index stops
	 * meaning the row it meant the moment anything above it moves.
	 */
	let picking = $state<number | null>(null);
	/** The row it is open for, or nothing — looked up by id, never by position. */
	const pickingFor = $derived(lines.find((row) => row.id === picking));
	let asking = $state(false);
	/** A save is on its way, its recipe links and Steps' ticks included: nothing can be written. */
	let saving = $state(false);
	/** How the draft is drawn while it cannot be written on, once the sheet is put away (#959). */
	const faded = $derived(saving && !asking ? 'opacity-55' : '');
	let failed = $state(untrack(() => held?.refused));
	let versionName = $state(seed.versionName);
	let changeNote = $state(seed.changeNote);

	// ---- pasting a whole recipe (#94) -----------------------------------
	//
	// C's one advantage, kept as a WAY IN rather than as a way of working
	// (#83): paste a whole recipe, and Kamosu says what it made of it BEFORE
	// anything lands. The engine is `read_pasted_recipe`, an Operation rather
	// than a second parser in a second language — it rests on `reading.rs`,
	// whose Unit vocabulary is in each Language's word file. What it made is
	// drawn by `PasteCheck`, which holds why the guess is never applied
	// silently.
	//
	// NOTHING IS SAVED HERE. Using a paste fills the fields on this page and
	// stops. The save is the ordinary save underneath, which still states
	// which of the two acts it is about to be.

	let pasteOpen = $state(false);
	/** The `⋯` menu, which is how the offer is reached once the page holds something. */
	let moreOpen = $state(false);
	let pasteText = $state('');
	let reading = $state(false);
	let pasteFailed = $state<string | undefined>(undefined);
	/** What came back, or nothing while the paste has not been read yet. */
	let pasted = $state<ReadPastedRecipeOutput | null>(null);
	/**
	 * Where the method starts. Seeded from the answer and then moved by hand,
	 * which RE-SPLITS THE SAME ANSWER: every line came back already read, so
	 * moving this re-reads not one character of any line.
	 */
	let boundary = $state(0);

	/** Whether this recipe already holds something a paste would replace. */
	const holdsSomething = $derived(lines.length > 0 || steps.length > 0);

	/**
	 * **What using this paste would overwrite.** A recipe made by
	 * `create_recipe` holds a title and two empty lists, so the lists alone do
	 * not answer this: a paste carrying its own title would silently replace
	 * one somebody typed a moment ago. Said separately because it is a
	 * separate loss.
	 */
	const replacesTitle = $derived(
		title.trim() !== '' && pasted !== null && (pasted.title ?? '').trim() !== '',
	);

	function openPaste() {
		moreOpen = false;
		pasteOpen = true;
		pasteText = '';
		pasted = null;
		pasteFailed = undefined;
	}

	async function readPaste() {
		reading = true;
		pasteFailed = undefined;
		try {
			const answer = await readPasted(kamosu, pasteText);
			if (typeof answer === 'string') {
				pasteFailed = answer;
			} else {
				pasted = answer;
				boundary = answer.boundary;
			}
		} finally {
			reading = false;
		}
	}

	/** Put the paste onto the page, split where the sheet last put the method's start. */
	function usePaste() {
		if (!pasted) return;
		const draft = splitPaste(pasted, boundary);
		if (draft.title !== null) title = draft.title;
		// What the paste said about the recipe goes to its note (#176), after
		// whatever the note already holds rather than over it: nothing
		// warned that it would be replaced, so nothing is.
		if (draft.note !== null) note = note.trim() === '' ? draft.note : `${note}\n\n${draft.note}`;
		lines = draft.ingredients.map((row) => ({
			id: id(),
			...row,
			// A pasted line naming a recipe on the shelf is an ordinary
			// Ingredient Line until somebody says otherwise (ADR 0008).
			namedRecipe: null,
			from: null,
		}));
		steps = draft.steps.map((row) => ({
			id: id(),
			...row,
			photo: null,
			from: null,
			ticked: null,
		}));
		cursor = null;
		pasteOpen = false;
		pasted = null;
	}

	// ---- which of the two saves this is ---------------------------------

	/**
	 * A Copy, not a Version: the recipe is not the cook's to change — a
	 * Kitchen-mate's, or one that arrived from elsewhere — so the save starts
	 * a Branch of their own in their own Cookbook (ADR 0041). The Core says
	 * which on the recipe itself, so there is nothing to ask first and
	 * nothing to guess.
	 */
	const forking = $derived(!whose.writes);

	/**
	 * **Onto the recipe, or beside it** (#131, screen choice 3). Saving your
	 * own recipe may instead start a variation of it — a second one in your
	 * Cookbook, named, the first left exactly as it was. Offered in the sheet
	 * that already asks what a save is, never on a recipe that is not yours,
	 * where every save starts one of your own anyway.
	 */
	let beside = $state(seed.beside);
	let variationName = $state(seed.variationName);
	/** Started by a save whose words were then refused: trying again starts no second one. */
	let variationStarted = $state.raw(seed.variationStarted);
	/** A variation given back keeps its name the first time the sheet asks (#945). */
	let givenBack = untrack(() => held?.written);

	/**
	 * The sheet states the outcome before the save, so every save opens it. What
	 * else is open over the draft closes first: Tab reaches Save from behind a
	 * sheet, which could then change the draft while it is saved (#959).
	 */
	function openSheet() {
		moreOpen = false;
		pasteOpen = false;
		picking = null;
		choosingFor = null;
		beside = givenBack?.beside ?? false;
		variationName = givenBack?.variationName ?? '';
		givenBack = undefined;
		asking = true;
	}

	/**
	 * **What this save is, in words** — the one place the three acts are told
	 * apart, so the bar, the button and the sheet cannot drift into saying
	 * three different things about the same tap.
	 *
	 * Translating is checked FIRST and is never a fork: `start_translation`
	 * makes a Branch of the same Lineage in your own Cookbook, whoever writes
	 * the recipe being translated, so #54's two sentences are both wrong for it.
	 */
	const act = $derived.by(() => {
		if (translatingInto) {
			const language = languageName(translatingInto);
			return {
				called: m.write_translation_heading({ language }),
				said: m.write_translation_what({ language }),
				does: m.write_translation_save(),
				/** Beni is reserved for a fork, and a Translation is not one. */
				grave: false,
			};
		}
		if (forking) {
			return {
				called: m.write_will_fork(),
				said: copySaid(whose, title.trim()),
				does: m.write_do_fork(),
				grave: true,
			};
		}
		if (beside) {
			return {
				called: m.write_will_save(),
				said: m.write_where_beside_said({ title: title.trim() }),
				does: m.write_variation_do(),
				grave: false,
			};
		}
		return {
			called: m.write_will_save(),
			said: m.write_said_save({ title: title.trim() }),
			does: m.write_do_save(),
			grave: false,
		};
	});

	// ---- the lists ------------------------------------------------------

	/**
	 * A row's number within its own kind, so a heading takes none and the
	 * first ingredient is *line 1* rather than *line 2*. The Step numbers are
	 * also what the page shows, counted the way the reading page counts them.
	 */
	const numbered = (rows: { kind: string }[], kind: string) => {
		let n = 0;
		return rows.map((row) => (row.kind === kind ? (n += 1) : null));
	};
	const stepNumbers = $derived(numbered(steps, 'step'));
	const lineNumbers = $derived(numbered(lines, 'ingredient'));

	/** Where a new row goes: after the row the caret is in, else at the foot. */
	const insertAt = (list: 'lines' | 'steps', length: number) =>
		cursor && cursor.list === list ? cursor.index + 1 : length;

	/**
	 * THE CARET GOES INTO THE NEW ROW. Without this the row appears and the
	 * caret stays where it was, so *Return, type, Return, type* puts the whole
	 * list into the first field — which is exactly what it did the first time
	 * this was tried on a real 21-line recipe. A long list being one run of
	 * typing is the whole of why this direction was chosen, and it rests
	 * entirely on this line.
	 */
	async function writeIn(list: 'lines' | 'steps', index: number) {
		await tick();
		rowsOf(list)[index]?.querySelector('textarea')?.focus();
	}

	function addLine(kind: 'ingredient' | 'section') {
		const at = insertAt('lines', lines.length);
		lines.splice(at, 0, { id: id(), kind, text: '', namedRecipe: null, from: null });
		cursor = { list: 'lines', index: at };
		void writeIn('lines', at);
	}

	function addStep(kind: 'step' | 'section') {
		const at = insertAt('steps', steps.length);
		steps.splice(at, 0, { id: id(), kind, text: '', photo: null, from: null, ticked: null });
		cursor = { list: 'steps', index: at };
		void writeIn('steps', at);
	}

	/**
	 * Return makes the next row rather than a newline: a list is lines, and a
	 * line that wraps is still one line. Shift and Return are left alone, so a
	 * step that genuinely wants a paragraph can still have one.
	 */
	function onKey(event: KeyboardEvent, list: 'lines' | 'steps', index: number) {
		if (event.key !== 'Enter' || event.shiftKey) return;
		event.preventDefault();
		cursor = { list, index };
		if (list === 'lines') addLine('ingredient');
		else addStep('step');
	}

	function remove(list: 'lines' | 'steps', index: number) {
		if (list === 'lines') lines.splice(index, 1);
		else steps.splice(index, 1);
		cursor = null;
	}

	// ---- rearranging ----------------------------------------------------
	//
	// A row is DRAGGED, and the list rearranges under it as it goes — you put
	// the line where you can see it going, rather than describing the move and
	// watching it happen afterwards.
	//
	// Pointer events rather than HTML5 drag-and-drop, which does not fire on
	// touch at all and would make this a desktop-only control on a phone-first
	// app. The handle captures the pointer, so the drag survives the finger
	// leaving the row it started on — which it does immediately, because the
	// row moves out from under it.
	//
	// The arrow keys do the same thing one row at a time. A control that can
	// only be dragged cannot be reached from a keyboard at all, and
	// `svelte-check` counts that as a build failure here (ADR 0012).

	/** The box the Ingredient Lines stay in view in, on a roomy window (#198). */
	let linesStayEl = $state<HTMLElement | undefined>(undefined);

	/** Where the finger is, kept so the scroll tick can re-read it. */
	let pointerAt = 0;
	let ticking = 0;

	const rowsOf = (list: 'lines' | 'steps') =>
		Array.from(
			(list === 'lines' ? linesEl : stepsEl)?.querySelectorAll<HTMLElement>('li[data-row]') ?? [],
		);

	/** Put a row somewhere else in its own list. The whole of the arithmetic. */
	function shift(list: 'lines' | 'steps', from: number, to: number) {
		const rows = list === 'lines' ? lines : steps;
		if (to < 0 || to >= rows.length || to === from) return false;
		const [row] = rows.splice(from, 1);
		rows.splice(to, 0, row as never);
		// The row the caret was in has moved, so where a new line would land
		// stops meaning what it meant.
		cursor = null;
		return true;
	}

	/**
	 * Which row the finger is over now, and the list rearranged to match.
	 *
	 * The row being dragged is left out of the count: its place is the number
	 * of OTHER rows whose middle the finger has passed. Counting it as well
	 * made a short row over a tall one swap back and forth on every frame,
	 * because moving the short row moves the tall one's middle past the finger
	 * and back (#293).
	 */
	function settle() {
		if (!dragging) return;
		const { list, index } = dragging;
		const to = rowsOf(list).filter((row, at) => {
			if (at === index) return false;
			const box = row.getBoundingClientRect();
			return box.top + box.height / 2 < pointerAt;
		}).length;
		if (shift(list, index, to)) dragging = { list, index: to };
	}

	/**
	 * Dragging towards the top or the bottom of the screen scrolls the page.
	 * Without it a line can only be moved as far as the screen is tall, and
	 * the list this was built for is twenty-one lines long.
	 */
	function autoScroll() {
		if (!dragging) return;
		const EDGE = 96;
		const above = pointerAt - EDGE;
		const below = window.innerHeight - EDGE - pointerAt;
		const by = above < 0 ? Math.max(-20, above / 3) : below < 0 ? Math.min(20, -below / 3) : 0;
		if (by !== 0 && !scrollTheLines(by)) window.scrollBy(0, by);
		settle();
		ticking = requestAnimationFrame(autoScroll);
	}

	/**
	 * Where the window is roomy the Ingredient Lines stay in view in a box that
	 * scrolls on its own once it is taller than the window (#198). A line
	 * dragged to the edge scrolls that box, and the page is left where it is:
	 * the box stays put while the page moves, so scrolling the page would move
	 * nothing under the pointer and run off to the foot of the Method. The
	 * page is scrolled only to bring the rest of the box into the window.
	 *
	 * Everywhere else the box scrolls nothing, this answers no, and the page
	 * scrolls as it always did.
	 */
	function scrollTheLines(by: number) {
		const box = dragging?.list === 'lines' ? linesStayEl : undefined;
		if (!box || getComputedStyle(box).overflowY !== 'auto') return false;
		const before = box.scrollTop;
		box.scrollBy(0, by);
		if (box.scrollTop !== before) return true;
		const { top, bottom } = box.getBoundingClientRect();
		return by > 0 ? bottom <= window.innerHeight : top >= 0;
	}

	function startDrag(list: 'lines' | 'steps', index: number, event: PointerEvent) {
		// Left button or a finger, never a right-click or the browser's own
		// text selection starting under the handle.
		if (event.button !== 0) return;
		event.preventDefault();
		dragging = { list, index };
		pointerAt = event.clientY;

		// THE MOVES ARE LISTENED FOR ON THE WINDOW, not on the handle. Pointer
		// capture is the tidier mechanism and it is asked for below, but it is
		// not what this relies on: where the browser refuses the capture the
		// finger leaves the handle on the very first move — the row slides out
		// from under it by design — and every move after that would be
		// delivered somewhere else. Watching the window cannot miss them.
		try {
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		} catch {
			// An id the browser will not capture. The window listeners stand.
		}
		window.addEventListener('pointermove', onDrag);
		window.addEventListener('pointerup', endDrag);
		window.addEventListener('pointercancel', endDrag);
		ticking = requestAnimationFrame(autoScroll);
	}

	function onDrag(event: PointerEvent) {
		if (!dragging) return;
		// Otherwise the phone reads the drag as a page scroll partway through.
		event.preventDefault();
		pointerAt = event.clientY;
		settle();
	}

	function endDrag() {
		dragging = null;
		cancelAnimationFrame(ticking);
		window.removeEventListener('pointermove', onDrag);
		window.removeEventListener('pointerup', endDrag);
		window.removeEventListener('pointercancel', endDrag);
	}

	// A drag interrupted by the screen going away leaves no listeners behind.
	$effect(() => endDrag);

	function onHandleKey(event: KeyboardEvent, list: 'lines' | 'steps', index: number) {
		const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
		if (by === 0) return;
		event.preventDefault();
		if (!shift(list, index, index + by)) return;
		// The focus goes with the row. Without it the next arrow press moves
		// whatever has landed here instead, which is not what anybody holding
		// the key down is asking for.
		void (async () => {
			await tick();
			rowsOf(list)[index + by]?.querySelector<HTMLElement>('[data-handle]')?.focus();
		})();
	}

	// ---- photographs ----------------------------------------------------

	/**
	 * A picture is remade at the door and named by its own bytes (ADR 0017),
	 * so what a recipe stores is the name the server answers with.
	 *
	 * IT GOES TO THE SERVER NOW, not to the outbox. A photograph taken while
	 * cooking is kept on the phone under a `local:…` name and given its real
	 * one when the cooking is finally sent, because the outbox rewrites those
	 * names on the way out. NOTHING rewrites them inside a
	 * `save_recipe_version`, so a recipe that took that path would store a
	 * name no server has ever heard of and draw a broken picture for ever.
	 * This screen needs the server anyway, so there is nothing to keep.
	 */
	async function takePhoto(file: File, place: PhotoPlace, onto: (name: string) => void) {
		const ticket = (choices += 1);
		unkept.delete(place);
		latest.set(place, ticket);
		sending.add(place);
		let name: string | undefined;
		try {
			name = await sendPhotograph(file);
		} catch {
			// Said below, where the picture is still wanted.
		}
		// Another was chosen for the same place meanwhile, or it was taken off.
		if (latest.get(place) !== ticket) return;
		sending.delete(place);
		if (name === undefined) unkept.add(place);
		else onto(name);
	}

	/** Where a picture goes: the recipe's own, or the Step with this row id. */
	type PhotoPlace = 'main' | number;
	let choices = 0;
	/** Whether a place still wants its picture: a Step taken out does not. */
	const wanted = (place: PhotoPlace) =>
		place === 'main' || steps.some((row) => row.kind === 'step' && row.id === place);
	/** The picture chosen last for each place, so an earlier one landing late is dropped. */
	const latest = new Map<PhotoPlace, number>();
	/** The places whose picture is still on its way. */
	const sending = new SvelteSet<PhotoPlace>();
	/**
	 * Whether a picture this recipe will hold is still on its way, which Save
	 * waits for (#852): saved now, the recipe would be without it. One chosen
	 * for a Step since taken out is waited for by nobody.
	 */
	const waiting = $derived([...sending].some(wanted));
	/** Whether a picture this recipe wanted did not arrive. */
	const photoFailed = $derived([...unkept].some(wanted));

	/** Take a picture off, one still on its way too. */
	function dropPhoto(place: PhotoPlace, off: () => void) {
		latest.delete(place);
		sending.delete(place);
		unkept.delete(place);
		off();
	}

	const pick = (event: Event, place: PhotoPlace, onto: (name: string) => void) => {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		// Cleared so choosing the same file twice in a row still fires.
		input.value = '';
		if (file) void takePhoto(file, place, onto);
	};

	/**
	 * A photograph dropped where it goes (ADR 0044, #205): onto the recipe's
	 * own, or onto a Step. Each is what the button there does, through
	 * `takePhoto`, so it says what the button says when the picture cannot be
	 * sent. The recipe's photograph is covered while one is held over it, as
	 * Recipes is; a Step is too small for that and is framed instead.
	 */
	const mainPlace = new FilePlace(
		isPicture,
		(file) => {
			void takePhoto(file, 'main', (name) => (mainPhoto = name));
		},
		() => !saving,
	);
	const MAIN_SAYS = {
		ok: [m.drop_photo_recipe, m.drop_photo_recipe_then],
		unsure: [m.drop_photo_recipe_unsure, m.drop_photo_recipe_then],
		no: [m.drop_recipes_no, m.drop_photo_recipe_takes],
	};

	/** Each Step's place, made the first time the Step is drawn and kept by the row's id. */
	const stepPlaces = new Map<number, FilePlace>();
	function stepPlace(id: number): FilePlace {
		let place = stepPlaces.get(id);
		if (!place) {
			place = new FilePlace(
				isPicture,
				(file) => {
					// Found again when the picture lands: the row may have moved since.
					void takePhoto(file, id, (name) => {
						const row = steps.find((step) => step.id === id);
						if (row) row.photo = name;
					});
				},
				() => !saving,
			);
			stepPlaces.set(id, place);
		}
		return place;
	}

	// ---- saving ---------------------------------------------------------

	/** A field left blank is a field with nothing in it, never an empty string. */
	const orNothing = (value: string) => (value.trim() === '' ? null : value.trim());
	/** A time's two boxes as whole minutes, or nothing. `wrong` never gets this far. */
	const minutes = (time: { hours: string; minutes: string }) => {
		const total = joined(time.hours, time.minutes);
		return total === 'wrong' ? null : total;
	};
	/**
	 * The Nutrition figure in kcal, or nothing. Not whole, unlike minutes: the
	 * Catalogue declares a number rather than an integer, and a source page
	 * stating 154.5 per 100 g is stating a figure Kamosu has no business
	 * rounding.
	 *
	 * `Number.isFinite` rather than `!Number.isNaN`, because `Number` reads
	 * `Infinity` as a number and `JSON.stringify` then writes it as `null` —
	 * which reaches the Core as a shape error instead of the sentence below.
	 */
	const kcal = (value: string) => {
		const n = Number(value.trim());
		return value.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n;
	};

	/**
	 * What cannot be saved as typed, in words. A Yield is one amount AND one
	 * noun — `4` on its own says nothing and the Catalogue will not carry it —
	 * and a time is whole hours and minutes. Both were being dropped in silence, which
	 * loses something somebody typed on purpose.
	 */
	const wrong = $derived.by(() => {
		const amount = yieldAmount.trim();
		const noun = yieldNoun.trim();
		if (title.trim() === '') return m.write_needs_title();
		if ((amount === '') !== (noun === '')) return m.write_needs_both_yield();
		for (const [time, label] of [
			[prep, m.write_prep_time()],
			[cook, m.write_cook_time()],
		] as const) {
			if (joined(time.hours, time.minutes) === 'wrong') {
				return m.write_needs_minutes({ field: label });
			}
		}
		if (calories.trim() !== '' && kcal(calories) === null) return m.write_needs_nutrition();
		// A box stops at its limit, but a recipe stored before there was one opens
		// longer (#967).
		for (const [text, field, label] of [
			[title, 'title', m.write_title_label()],
			[amount, 'yield.amount', m.write_makes()],
			[noun, 'yield.noun', m.write_makes()],
			[sourceText, 'source.text', m.write_source_text()],
			[sourceLink, 'source.link', m.write_source_link()],
		] as const) {
			const most = longest('save_recipe_version', field);
			if (cutToFit(text.trim(), most) !== text.trim()) {
				return m.write_too_long({ field: label, most: String(most) });
			}
		}
		return undefined;
	});

	/** The rows that are actually lines of the recipe, in the order they save in. */
	const keptLines = () => lines.filter((row) => row.text.trim() !== '');

	/**
	 * **Attach the pointers this screen was given, to the Version that just
	 * landed** (#87). Answers whether every one of them took.
	 *
	 * The recipe is read back first because `set_reading` replaces the whole
	 * Reading: the amount and the Unit have just been worked out of the new
	 * line by the Core, and sending the pointer without them would clear them.
	 * A Component with no quantity is the WHOLE of the inner recipe (ADR 0008),
	 * so `500 g pizza dough` losing its 500 would quietly double the dough
	 * rather than look broken.
	 *
	 * Only the lines whose pointer actually differs from what is now saved are
	 * sent. A line nobody touched already carries its pointer across the save
	 * on its own, so the ordinary edit of a recipe with a Component in it makes
	 * no requests here at all.
	 */
	async function attachNamedRecipes(branch: string): Promise<void> {
		const wanted = keptLines().map((row) => row.namedRecipe?.lineageId ?? null);
		// The common case by a distance: no line on this recipe names another
		// one, and none did when the screen opened. Nothing to reconcile, and
		// no reason to read the recipe back.
		if (wanted.every((pointer) => pointer === null) && namedAtOpening.size === 0) return;

		const recipe = await kamosu.getRecipe({ branch_id: branch });
		const landed = recipe.versions.at(-1);
		const saved = landed?.readings ?? [];
		for (const [index, pointer] of wanted.entries()) {
			const was = saved[index] ?? null;
			if ((was?.lineage_id ?? null) === pointer) continue;
			await kamosu.setReading({
				branch_id: branch,
				// The lines are counted in the Version just read back, so a
				// save landing in between moves the pointer with its line (#849).
				...(landed ? { version_id: landed.version_id } : {}),
				line_index: index,
				amount: was?.amount ?? null,
				unit: was?.unit ?? null,
				// The two are exclusive and the Core refuses a Reading claiming
				// to be both, so naming a Recipe puts the Food down.
				//
				// Un-naming one does NOT pick a Food back up, and cannot: a
				// Component's Reading never held one, and reading the line again
				// is the Core's job and not this screen's (ADR 0021, ADR 0036).
				// The line keeps its quantity and loses only the pointer, which
				// leaves it reading exactly as written — and what it is can be
				// typed into the corrector on the reading page, where every
				// other part of a Reading is corrected.
				target: pointer === null ? (was?.target ?? null) : null,
				lineage_id: pointer,
			});
		}
	}

	// ---- which lines a Step uses (#456) ---------------------------------
	//
	// Option B of 25 October 2026: a button on each Step opens a sheet of tick
	// boxes, and what was ticked is sent after the save with `set_step_uses`,
	// on the Version the save left. It waits for the save for the reason a
	// line's Recipe does above: a correction belongs to one Version (ADR 0054),
	// and the one this screen is writing does not exist yet.
	//
	// A Step is corrected here only while its words are the ones Kamosu read.
	// Change them and the save drops any correction and reads the Step again,
	// so ticks for the old words would be about a sentence that is gone. A
	// correction naming a line changed in this edit is dropped by the save as
	// well, so its Step says it will be read again, and stays open to be
	// ticked afresh: those ticks are about the lines as they now stand.

	/**
	 * What Kamosu read when this opened, and the Steps' words then: held
	 * still, as the draft is, so a re-read landing mid-edit moves nothing.
	 */
	// svelte-ignore state_referenced_locally
	const readAtOpening = cooking;
	// svelte-ignore state_referenced_locally
	const stepsAtOpening = content.steps.map((item) => item.text.trim());
	// svelte-ignore state_referenced_locally
	const linesAtOpening = content.ingredients.map((item) => item.text.trim());

	/** The Step the sheet is open for, by its row's id. */
	let choosingFor = $state<number | null>(null);
	const choosing = $derived(steps.find((row) => row.id === choosingFor));

	/** The rows that sat at these places when the screen opened, by id. */
	function rowsAt(places: number[]): number[] {
		return places.flatMap((place) => {
			const row = lines.find((line) => line.from === place);
			return row ? [row.id] : [];
		});
	}

	const opened = (row: Step) =>
		row.from === null ? null : (readAtOpening?.steps[row.from] ?? null);

	/** Whether a line stands where and as it stood when the screen opened. */
	const asOpened = (line: Line, at: number) =>
		line.from === at && linesAtOpening[at] === line.text.trim();

	/** Whether the list saves as it stood, so what Kamosu read of it still holds. */
	function linesAsOpened(): boolean {
		const kept = keptLines();
		return kept.length === linesAtOpening.length && kept.every(asOpened);
	}

	/**
	 * Whether a Step's correction, untouched here, names a line this edit
	 * changed or took away, which the save drops it for (ADR 0054).
	 */
	function stale(row: Step): boolean {
		const was = opened(row);
		if (row.ticked !== null || !was?.by_hand) return false;
		return was.uses.some((place) => {
			const line = keptLines().find((kept) => kept.from === place);
			return line === undefined || linesAtOpening[place] !== line.text.trim();
		});
	}

	/** Whether this Step's lines can be ticked here: one Kamosu read, its words as they were. */
	function correctable(row: Step): boolean {
		return (
			!translating &&
			row.kind === 'step' &&
			opened(row) !== null &&
			row.from !== null &&
			stepsAtOpening[row.from] === row.text.trim()
		);
	}

	/** What Kamosu reads for a Step, by row id. */
	function asRead(row: Step): number[] {
		const was = opened(row);
		return was ? rowsAt(was.as_read ?? was.uses) : [];
	}

	/** The lines a Step uses as this screen now stands, by row id, in list order. */
	function usesOf(row: Step): number[] {
		const was = opened(row);
		const ids = Array.isArray(row.ticked)
			? row.ticked
			: row.ticked === 'reading'
				? asRead(row)
				: rowsAt(was?.uses ?? []);
		// The rows that save: a line emptied here is no line of the recipe.
		return keptLines()
			.filter((line) => line.kind === 'ingredient' && ids.includes(line.id))
			.map((line) => line.id);
	}

	function byHand(row: Step): boolean {
		if (Array.isArray(row.ticked)) return true;
		if (row.ticked === 'reading' || stale(row)) return false;
		return opened(row)?.by_hand ?? false;
	}

	const same = (a: number[], b: number[]) =>
		a.length === b.length && a.every((value) => b.includes(value));

	/**
	 * What the sheet handed back. Ticking just what Kamosu reads is no
	 * correction at all: on a Step already corrected it takes the correction
	 * away, and on any other it leaves the Step to the reading. That holds
	 * only while the lines are as Kamosu read them, since the save reads the
	 * Step again against any it changed, so once they are not, what was
	 * ticked is sent as it is. So is what was ticked on a Step whose
	 * correction the save would otherwise drop.
	 */
	function tickedFor(row: Step, ids: number[]) {
		if (!stale(row) && same(ids, usesOf(row))) return;
		if (linesAsOpened() && same(ids, asRead(row))) backToReading(row);
		else row.ticked = ids;
	}

	/** Leave the Step to Kamosu's reading, taking away a correction it opened with. */
	function backToReading(row: Step) {
		row.ticked = opened(row)?.by_hand ? 'reading' : null;
	}

	function putBack(row: Step) {
		backToReading(row);
		choosingFor = null;
	}

	/** The next Step after this one whose lines can be ticked. */
	function nextAfter(row: Step): Step | undefined {
		return steps.slice(steps.indexOf(row) + 1).find(correctable);
	}

	const numberOf = (row: Step) => stepNumbers[steps.indexOf(row)] ?? 0;

	/** The other Steps that use a line, by the numbers this screen shows. */
	function elsewhere(row: Step, line: number): number[] {
		return steps
			.filter((other) => other !== row && correctable(other) && usesOf(other).includes(line))
			.map(numberOf);
	}

	/** What a Step's button says. */
	function usesLabel(row: Step): string {
		if (!correctable(row)) {
			return row.from === null || opened(row) === null
				? m.write_step_uses_new()
				: m.write_step_uses_changed();
		}
		if (stale(row)) return m.write_step_uses_changed();
		const count = usesOf(row).length;
		if (byHand(row)) {
			return count === 0 ? m.write_step_uses_none_by_hand() : m.write_step_uses_by_hand({ count });
		}
		return count === 0 ? m.write_step_uses_none() : m.write_step_uses({ count });
	}

	/**
	 * Whether any Step has ticks to send. Asked first so the ordinary save,
	 * which has none, hands up what it did without waiting on anything.
	 */
	const ticksOwed = () => steps.some((row) => row.ticked !== null && correctable(row));

	/** Whether every tick took. The Version has landed either way. */
	async function stepUsesSent(branch: string, version: string): Promise<boolean> {
		try {
			await sendStepUses(branch, version);
			return true;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			return false;
		}
	}

	/**
	 * **Send what was ticked, on the Version that just landed.** Only the
	 * Steps whose ticks the cook changed: a correction nobody touched is
	 * carried across the save by the Core while its words are (ADR 0054), so
	 * the ordinary save makes no request here at all. Lines and Steps are
	 * named by where they sit in what was saved.
	 */
	async function sendStepUses(branch: string, version: string): Promise<void> {
		const kept = keptLines();
		const keptSteps = steps.filter((row) => row.text.trim() !== '');
		for (const [index, row] of keptSteps.entries()) {
			if (row.ticked === null || !correctable(row)) continue;
			const ticked = row.ticked;
			const uses =
				ticked === 'reading'
					? null
					: kept.flatMap((line, at) =>
							line.kind === 'ingredient' && ticked.includes(line.id) ? [at] : [],
						);
			// Counted in the Version this save landed (#849).
			await kamosu.setStepUses({ branch_id: branch, version_id: version, step_index: index, uses });
		}
	}

	/** The Source as written, or nothing. A link typed with no name is kept and
	 *  named by its host (#152): the name used to be the only thing that made a
	 *  Source, so a link on its own was thrown away without a word. */
	function draftedSource() {
		const link = orNothing(sourceLink);
		const text = orNothing(sourceText) ?? (link === null ? null : (hostOf(link) ?? link));
		return text === null ? null : { text, link };
	}

	function drafted() {
		const amount = yieldAmount.trim();
		const noun = yieldNoun.trim();
		const figure = kcal(calories);
		return {
			branch_id: draftOf,
			title: title.trim(),
			// A field holding nothing is no part of the fingerprint (ADR 0038),
			// so nothing here has to invent a default to keep ids still.
			yield: amount === '' || noun === '' ? null : { amount, noun },
			prep_time_minutes: minutes(prep),
			cook_time_minutes: minutes(cook),
			note: orNothing(note),
			main_photo: mainPhoto,
			source: draftedSource(),
			// The figure and what it counts, or nothing at all (#84). An empty
			// number is no figure, whatever the basis beside it says — and a
			// field holding nothing is no part of the fingerprint (ADR 0038).
			nutrition: figure === null ? null : { calories: figure, basis },
			// A row with nothing written in it is not a line of the recipe.
			// The Recipe a line names is no part of the content and never can
			// be: it is a Reading, it is named by no fingerprint, and putting
			// it here would move the id of every recipe holding one (ADR 0004,
			// ADR 0038). It is attached after the save instead.
			ingredients: keptLines().map((row) => ({ kind: row.kind, text: row.text.trim() })),
			steps: steps
				.filter((row) => row.text.trim() !== '')
				.map((row) => ({ kind: row.kind, text: row.text.trim(), photo: row.photo })),
		};
	}

	/**
	 * What changed on the recipe since this screen opened (#852), while the
	 * cook is asked which of the two to keep. Nothing where nothing did.
	 */
	let meanwhile = $state.raw<ChangedUnder | undefined>(untrack(() => held?.meanwhile));
	/** The newest Version the cook was shown, and chose to save their own over. */
	let overruled: string | undefined;

	/**
	 * **Whether the recipe moved while this was open** (#852), asked just
	 * before a save. The Core takes a save from a Version that is no longer
	 * the newest, and keeps the other change in History (ADR 0004, #536), so
	 * without this it would leave the recipe and nobody would be told. A Copy
	 * and a variation start from the newest Version as well.
	 *
	 * Never for a Translation: it is a recipe of its own, which names the
	 * Version it renders and is shown as behind (#850).
	 */
	async function movedOn(): Promise<boolean> {
		if (translating) return false;
		let since: ChangedSinceOutput;
		try {
			since = await kamosu.changedSince({ branch_id: draftOf, version_id: openedFrom });
		} catch (error) {
			// The Core has no record of the Version this opened on, from a copy
			// the phone kept from long ago. There is nothing to lay the recipe
			// against, and refusing would leave the cook no way to save.
			if (error instanceof OperationError && error.kind === 'bad_request') return false;
			throw error;
		}
		if (since.version.newest || since.mine.head_version_id === overruled) return false;
		// Everything that changed is written here too, so nothing would leave.
		const changes = leaving(since, {
			...drafted(),
			ingredients: draftLines(since, 'ingredients', keptLines()),
			steps: draftLines(since, 'steps', steps),
		});
		if (changes.length === 0) return false;
		const me = await kamosu.getPerson().then(
			(person) => person.person_id,
			() => undefined,
		);
		meanwhile = { since, changes, me };
		return true;
	}

	/**
	 * The rows a save would send, each with the line it was when this opened.
	 * Opened on a paste, the rows are the paste's, so a place counts only where
	 * the Version really holds that line.
	 */
	function draftLines(
		since: ChangedSinceOutput,
		list: 'ingredients' | 'steps',
		rows: (Line | Step)[],
	): DraftLine[] {
		return rows
			.filter((row) => row.text.trim() !== '')
			.map((row) => {
				const at = row.from === null ? undefined : since.theirs.content[list][row.from];
				const seeded = row.from === null ? undefined : seededWith[list][row.from];
				return {
					kind: row.kind,
					text: row.text,
					photo: 'photo' in row ? row.photo : null,
					from: at && seeded === at.text ? row.from : null,
				};
			});
	}

	/** Save what is written here over the newer Version the cook was just shown. */
	function keepMine() {
		overruled = meanwhile?.since.mine.head_version_id;
		void save();
	}

	async function save() {
		// Belt and braces: both controls are already disabled while `wrong` is
		// set, and the reason is on screen beside them. So they are while a
		// picture is on its way, but Enter saves from the sheet too.
		if (wrong || waiting || saving) return;
		// A variation is named, since nothing else tells the two apart: the
		// button waits for one (ADR 0041).
		if (beside && variationName.trim() === '') return;
		// As pressed: the page forgets it when the cook goes to another recipe.
		const into = translatingInto;
		// A row under another finger is heard on the window, past any `inert`.
		endDrag();
		saving = true;
		failed = undefined;
		passing.forget();
		try {
			if (await movedOn()) {
				saving = false;
				keepWhereLeft({ meanwhile });
				return;
			}
			if (beside) {
				await startVariation();
				return;
			}
			const common = {
				...drafted(),
				...(versionName.trim() === '' ? {} : { name: versionName.trim() }),
				...(changeNote.trim() === '' ? {} : { change_note: changeNote.trim() }),
			};
			// Two Operations, one screen. Translating makes a Branch of the same
			// Lineage carrying its own Language and pointing at the Version of
			// the source it renders; editing writes a Version on this Branch.
			// Neither is a mode of the other, which is why the answers differ in
			// shape and are read apart rather than merged (#106, ADR 0006).
			const answered = into
				? {
						// The Version these words render, so a change saved to the
						// original meanwhile is one this is behind (#850).
						...(await kamosu.startTranslation({
							...common,
							language: into,
							translates_version_id: openedFrom,
						})),
						// A Translation's first Version is its own first Version:
						// it joins nothing and forks nothing, and it declared the
						// Language it is in, so there is no offer to make.
						collapsed: false,
						copied: false,
						language_offer: null,
					}
				: await kamosu.saveRecipeVersion({ ...common, base_version_id: openedFrom });
			// The Version has landed. Whatever happens to the pointers now, it
			// has landed — so a failure here is reported beside the save rather
			// than as one, and never as an error that hides what did work.
			let named = true;
			try {
				await attachNamedRecipes(answered.branch_id);
			} catch (error) {
				if (!(error instanceof OperationError)) throw error;
				named = false;
			}
			// A Translation answers its whole new Branch, which stands on the
			// Version it just made.
			const landed = 'head_version_id' in answered ? answered.head_version_id : answered.version_id;
			const corrected = ticksOwed();
			const stepped = corrected ? await stepUsesSent(answered.branch_id, landed) : true;
			asking = false;
			saving = false;
			if (branchId !== draftOf) {
				saySavedInPart({ branch_id: answered.branch_id, title: title.trim(), named, stepped });
				return;
			}
			onSaved(
				{
					branch_id: answered.branch_id,
					title: title.trim(),
					version_id: landed,
					collapsed: answered.collapsed,
					copied: answered.copied,
					named,
					stepped,
					corrected,
					language_offer: answered.language_offer,
				},
				stillHere(),
			);
		} catch (error) {
			// Before the error is told apart: until then nothing can be written.
			saving = false;
			if (!(error instanceof OperationError)) throw error;
			failed = error.message;
			asking = false;
			meanwhile = undefined;
			keepWhereLeft({ refused: error.message });
		}
	}

	// A card over this screen would lead away from words not saved yet.
	$effect(whileEditing);

	/**
	 * Nothing was saved and the cook has left this screen (#945): it is said on
	 * the page they are on, which can open this one again as it was.
	 */
	/** Cancelled, a refusal said here included: it was read. */
	function letGo() {
		passing.forget();
		onCancel();
	}

	/** On the card now where the cook has left, and else only if this screen goes unread. */
	function keepWhereLeft(why: Pick<HeldDraft, 'refused' | 'meanwhile'>) {
		if (stillHere()) passing.said(() => keepForLater(why));
		else keepForLater(why);
	}

	function keepForLater(why: Pick<HeldDraft, 'refused' | 'meanwhile'>) {
		sayLater({
			branchId: draftOf,
			title: m.unsaid_saved({ title: openedOn.content.title }),
			why: why.refused ?? m.unsaid_changed_meanwhile(),
			draft: { openedOn, written: written(), ...why },
		});
	}

	/** Everything written here, as it stands. */
	const written = (): Written =>
		$state.snapshot({
			title,
			mainPhoto,
			prep,
			cook,
			yieldAmount,
			yieldNoun,
			note,
			sourceText,
			sourceLink,
			calories,
			basis,
			lines,
			steps,
			versionName,
			changeNote,
			beside,
			variationName,
			variationStarted,
		});

	/**
	 * **Start a variation, and put what was written on it** (#131). The
	 * variation starts as the recipe exactly as it stands, which is what
	 * `start_variation` makes; the draft is then saved onto the variation,
	 * never onto the recipe it came from. Saved with no change at all, it is
	 * simply the recipe a second time, under its name.
	 */
	async function startVariation() {
		const name = variationName.trim();
		if (variationStarted?.name !== name) {
			const fresh = await kamosu.startVariation({ branch_id: draftOf, name });
			variationStarted = {
				branchId: fresh.branch_id,
				name,
				headVersionId: fresh.head_version_id,
			};
		}
		const started = variationStarted;
		// Saved whether or not anything changed: the Core mints nothing for
		// content its head already holds, so an unchanged draft costs nothing.
		const saved = await kamosu.saveRecipeVersion({ ...drafted(), branch_id: started.branchId });
		// The note follows only where the draft made a Version for it to
		// describe (#165). The variation's head is the recipe's own Version,
		// which the note does not describe and the Core would refuse it on; an
		// unchanged variation is the recipe again, and its name says why.
		if (changeNote.trim() !== '' && saved.version_id !== started.headVersionId) {
			await kamosu.saveRecipeVersion({
				...drafted(),
				branch_id: started.branchId,
				change_note: changeNote.trim(),
			});
		}
		let named = true;
		try {
			await attachNamedRecipes(started.branchId);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			named = false;
		}
		const corrected = ticksOwed();
		const stepped = corrected ? await stepUsesSent(started.branchId, saved.version_id) : true;
		asking = false;
		saving = false;
		if (branchId !== draftOf) {
			saySavedInPart({ branch_id: started.branchId, title: title.trim(), named, stepped });
			return;
		}
		onSaved(
			{
				branch_id: started.branchId,
				title: title.trim(),
				version_id: saved.version_id,
				collapsed: false,
				copied: true,
				named,
				stepped,
				corrected,
				language_offer: null,
				varied: name,
			},
			stillHere(),
		);
	}

	/**
	 * A field that grows with what is in it. An attachment rather than an
	 * action because it re-runs when the state it reads changes, which is what
	 * makes a pasted or moved line size itself without a second mechanism.
	 */
	const grows = (text: string): Attachment<HTMLTextAreaElement> => {
		return (node) => {
			const fit = () => {
				node.style.height = 'auto';
				node.style.height = `${node.scrollHeight}px`;
			};
			// Re-runs whenever the text changes, which is what sizes a field as
			// it is typed into, pasted into, or moved.
			void text;
			fit();

			// Measuring once is not enough. At the moment a row mounts the page
			// has not settled, so a line that will wrap to three measures as one
			// and the field stays a line tall with its own words hidden inside
			// it — which is what happened on the real 21-line Dan Dan Noodles
			// the first time this screen was opened. Watching the field's WIDTH
			// catches that, and the later ones a rotated phone and a font
			// arriving late both cause.
			//
			// Width alone, deliberately: fitting changes the height, and a
			// height-sensitive observer would answer its own change for ever.
			if (typeof ResizeObserver === 'undefined') return;
			let was = -1;
			const watch = new ResizeObserver((entries) => {
				const wide = entries[0]?.contentRect.width ?? -1;
				if (wide === was) return;
				was = wide;
				fit();
			});
			watch.observe(node);
			return () => watch.disconnect();
		};
	};

	const FIELD =
		'block w-full resize-none rounded-sm border border-rule bg-card px-2 py-1 text-line text-ink';
	const HEADING_FIELD =
		'block w-full resize-none rounded-sm border border-rule bg-card px-2 py-1 text-label text-ink-2 uppercase';
	const SMALL = 'min-h-12 w-full rounded-sm border border-rule bg-card px-3 text-body text-ink';
	/** A time's hours or minutes box: SMALL, narrower inside, since two share half a phone. */
	const TIME_BOX =
		'min-h-12 w-full min-w-0 rounded-sm border border-rule bg-card px-2 text-body text-ink';
	/** A small word beside something; the caller gives its ink. Two side by side stand `gap-3` apart (U10). */
	const QUIET = 'quiet-button';
	/**
	 * A tool beside a line or a Step, as a mark and no word (#225): twenty lines
	 * carried forty words of button. The word is the accessible name, and the
	 * title says it under a pointer. Drawn at 32 and tapped at 48 through
	 * `tap-out` (ADR 0044, 10 October 2026), so the tools in a row stand 16
	 * apart.
	 */
	const TOOL = 'tap-out flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border';
	/**
	 * The way in to the library, in matcha — the colour of a Reading that points
	 * at a recipe everywhere else (#50). `Correcting.svelte` wears the same one
	 * on the same act, which is what "one control on both screens" means (#83).
	 */
	const MATCHA = 'second-button matcha';
</script>

<div class="mx-auto recipe-page">
	<!--
		The bar that says you are writing. It stays at the top of the page
		rather than following the scroll: this is one page, and a bar pinned
		over it would be the beginning of the second screen A refused.
	-->
	<div class="flex items-center gap-2 border-b border-rule px-gutter py-2">
		<button type="button" class="text-body text-ink-2" onclick={letGo}>
			{m.write_cancel()}
		</button>
		<!--
			What this screen is doing, said where it says it is being written on.
			A translation opens on the source's own words, so without this the
			only difference between translating and editing would be the button
			at the foot — and by then you have retyped the recipe.
		-->
		<span class="flex-1 text-center text-label text-ink-2 uppercase">
			{translating ? act.called : m.write_editing()}
		</span>
		<!--
			The way in to a paste, once the page holds something (#83). Pasting
			over a recipe REPLACES it, so it does not sit in the open beside
			*Add a line*; it sits under `⋯`, and the sheet says what it replaces
			before it does it. Its name says so too (#175): "Replace with
			pasted text", not the offer's own words.
		-->
		{#if holdsSomething}
			<div class="relative {faded}" inert={saving}>
				<button
					type="button"
					aria-label={m.write_paste_more()}
					aria-expanded={moreOpen}
					class="px-1 text-body text-ink-2"
					onclick={() => (moreOpen = !moreOpen)}
				>
					⋯
				</button>
				{#if moreOpen}
					<div class="w-56 absolute end-0 z-30 mt-1 border border-rule bg-card p-1 text-start">
						<button
							type="button"
							class="block w-full px-2 py-2 text-start text-body text-accent"
							onclick={openPaste}
						>
							{m.write_paste_replace()}
						</button>
					</div>
				{/if}
			</div>
		{/if}
		<button
			type="button"
			class="text-body font-medium {!wrong && !waiting ? 'text-accent' : 'text-ink-2'}"
			disabled={saving || waiting || Boolean(wrong)}
			aria-busy={waiting || saving ? 'true' : undefined}
			onclick={openSheet}
		>
			{saving ? m.write_saving() : waiting ? m.write_photo_sending() : m.write_save()}
		</button>
	</div>
	<!--
		A refused save said under the bar too, beside the Save that was pressed
		(#407): said only at the foot of the page, it was out of sight of the
		person who pressed it, which a Demo's refusal made plain.
	-->
	{#if failed}
		<p class="border-b border-rule px-gutter py-3 text-read text-support" role="alert">
			<Refusal words={failed} />
		</p>
	{/if}
	<!-- A picture that did not arrive, said by Save: saved now, the recipe is
	     without it (#852). A Step's may be far down the page from here, so it is
	     said again by the Save at the foot. -->
	{#if photoFailed}
		<p class="border-b border-rule px-gutter py-3 text-read text-support" role="alert">
			{m.write_photo_failed()}
		</p>
	{/if}
	{#if again}
		<p class="border-b border-rule px-gutter py-3 text-read text-ink" role="status">
			{m.meanwhile_again_done()}
		</p>
	{/if}
</div>

<!-- The draft: everything that can be written, held still while a save is on its way (#959). -->
<div class="mx-auto recipe-page {faded}" inert={saving}>
	<!--
		And in the open on a recipe that holds nothing yet, which is when you
		actually have one as text and there is nothing to lose by pasting it.
		A card with the page's one filled button (#175, option 1):
		it was a quiet outlined button before, easy to miss, and its name said
		"paste" but not that Kamosu sorts the text out for you.
	-->
	{#if !holdsSomething}
		<div class="mx-gutter mt-3 rounded-sm border border-accent bg-card p-4">
			<h2 class="font-display text-body font-semibold text-ink">{m.write_paste_card_title()}</h2>
			<p class="mt-1 text-read text-ink-2">{m.write_paste_card_body()}</p>
			<button type="button" class="mt-3 main-button w-full" onclick={openPaste}>
				{m.write_paste_offer()}
			</button>
		</div>
		<p class="mt-2 mb-3 text-center text-read text-ink-2">{m.write_paste_or_yourself()}</p>
	{/if}

	<!-- The hero, and the title typed onto it — #81's layout, made writable. -->
	<div class="relative overflow-hidden" {@attach mainPlace.listen}>
		{#if mainPhoto}
			<img
				src="/api/photographs/{mainPhoto}/page"
				alt=""
				class="block w-full object-cover"
				style="height: var(--hero-h)"
			/>
			<div class="pointer-events-none absolute inset-x-0 bottom-0 wash"></div>
		{:else}
			<Cover {lineageId} {title} band={false} />
		{/if}
		<div class="absolute inset-x-0 bottom-0 px-gutter pt-8 pb-4">
			<label class="block">
				<span class="sr-only">{m.write_title_label()}</span>
				<textarea
					bind:value={title}
					maxlength={longest('save_recipe_version', 'title')}
					rows="1"
					{@attach grows(title)}
					class="block w-full resize-none rounded-sm border border-on-accent bg-card px-2 py-1 font-display text-title font-semibold text-ink"
				></textarea>
			</label>
		</div>
		{#if mainPlace.held}
			<DropCover
				class="absolute inset-0 z-20"
				icon={drawnFor(mainPlace.held, DRAWN.picture)}
				headline={MAIN_SAYS[mainPlace.held][0]()}
				sentence={MAIN_SAYS[mainPlace.held][1]()}
				refuses={mainPlace.held === 'no'}
			/>
		{/if}
	</div>
	<div class="flex flex-wrap items-center gap-3 border-b border-rule px-gutter py-2">
		<label class="{QUIET} cursor-pointer text-accent">
			{mainPhoto ? m.write_photo_change() : m.write_photo_add()}
			<input
				type="file"
				accept="image/*"
				class="hidden"
				onchange={(event) => {
					mainPlace.refused = false;
					pick(event, 'main', (name) => (mainPhoto = name));
				}}
			/>
		</label>
		{#if mainPhoto || sending.has('main')}
			<button
				type="button"
				class="{QUIET} text-support"
				onclick={() => dropPhoto('main', () => (mainPhoto = null))}
			>
				{m.write_photo_remove()}
			</button>
		{:else}
			<span class="text-read text-ink-2">{m.write_photo_cover()}</span>
		{/if}
	</div>
	{#if mainPlace.refused}
		<p class="px-gutter pt-2 text-read text-support" role="alert">
			{m.drop_photo_recipe_refused()}
		</p>
	{/if}

	<!--
		The facts (#175, option A): #81's strip, in two rows now so
		real labels fit on a phone. Every field is named by words on the screen,
		not by an `aria-label` only a screen reader hears. The reading page's
		"min prep" read as nonsense here, above an empty box, and the yield was
		two boxes with no name at all (2026-09-26).

		Each time is two boxes, hours and minutes, because a time can be either
		and nobody should work out that 9 hours is 540 minutes. Each box is named
		by the time's label AND its unit, `Prep time h`, both drawn beside it.
	-->
	<div class="border-y border-rule">
		<div class="flex">
			{@render time(prep, m.write_prep_time(), 'prep')}
			{@render time(cook, m.write_cook_time(), 'cook', cookHintId)}
		</div>
		<div class="border-t border-rule p-2">
			<span id="{uid}-makes" class="block text-label text-ink-2 uppercase">{m.write_makes()}</span>
			<div class="mt-1 flex gap-2">
				<div class="w-[88px] shrink-0">
					<input
						bind:value={yieldAmount}
						maxlength={longest('save_recipe_version', 'yield.amount')}
						inputmode="numeric"
						placeholder={m.write_makes_amount_example()}
						aria-labelledby="{uid}-makes {uid}-makes-amount"
						class={SMALL}
					/>
					<span id="{uid}-makes-amount" class="mt-1 block text-read text-ink-2">
						{m.write_makes_amount()}
					</span>
				</div>
				<div class="min-w-0 flex-1">
					<input
						bind:value={yieldNoun}
						maxlength={longest('save_recipe_version', 'yield.noun')}
						placeholder={m.write_makes_noun_example()}
						aria-labelledby="{uid}-makes {uid}-makes-noun"
						class={SMALL}
					/>
					<span id="{uid}-makes-noun" class="mt-1 block text-read text-ink-2">
						{m.write_makes_noun()}
					</span>
				</div>
			</div>
		</div>
	</div>
	<!-- An overnight prove is cook time, or the quick tonight shelf suggests the
	     bread for a Tuesday (#32's item 43). The wording is 1B on #118. -->
	<p id={cookHintId} class="px-gutter pt-2 text-read text-ink-2">{m.write_cook_hint()}</p>

	<!--
		The page's two columns where the window is roomy (#198), since the
		editor is the page (#83). `Recipe.svelte` holds the choice and why the
		part that stays in view is a box inside the left column.
	-->
	<div class="recipe-columns">
		<div>
			<div class="stays-in-view" bind:this={linesStayEl}>
				<!-- Ingredients. The rows reach the column's edges and carry the gutter themselves. -->
				<Section heading={m.recipe_ingredients()} class="px-gutter">
					<div class="-mx-gutter">
						<ul bind:this={linesEl}>
							{#each lines as row, index (row.id)}
								<li
									data-row
									class="flex items-start gap-2 border-b border-rule px-gutter py-2 {dragging?.list ===
										'lines' && dragging.index === index
										? 'bg-card'
										: ''}"
								>
									{@render handle('lines', index)}
									{#if row.kind === 'ingredient'}
										<span class="ingredient-marker shrink-0 bg-accent" aria-hidden="true"></span>
									{/if}
									<div class="min-w-0 flex-1">
										<textarea
											bind:value={row.text}
											rows="1"
											{@attach grows(row.text)}
											aria-label={row.kind === 'section'
												? m.write_heading_aria()
												: m.write_line_aria({ number: lineNumbers[index] ?? 0 })}
											class={row.kind === 'section' ? HEADING_FIELD : FIELD}
											onfocus={() => (cursor = { list: 'lines', index })}
											onkeydown={(event) => onKey(event, 'lines', index)}></textarea>
										<div class="flex flex-wrap items-center gap-4 pt-1">
											<!--
									THE ONE PART OF THE READING THAT IS EDITED HERE (#87):
									whether this line names a Recipe rather than a Food.
									Matcha, which is the colour of a Reading that points at a
									recipe everywhere else (#50), and small, because most lines
									are not recipes and this must not shout on all of them.

									A heading carries no Reading at all, so it carries no
									control: `set_reading` refuses one on a section, and a
									button that always fails is worse than no button.
								-->
											{#if row.kind === 'ingredient'}
												{#if row.namedRecipe}
													<button type="button" class={MATCHA} onclick={() => (picking = row.id)}>
														{m.write_line_names({
															title: row.namedRecipe.title ?? m.write_line_recipe(),
														})}
													</button>
													<button
														type="button"
														class="{QUIET} text-ink-2"
														onclick={() => (row.namedRecipe = null)}
													>
														{m.write_line_not_recipe()}
													</button>
												{:else}
													<button
														type="button"
														class="{TOOL} border-support-2 text-support-2"
														aria-label={m.write_line_recipe()}
														title={m.write_line_recipe()}
														onclick={() => (picking = row.id)}
													>
														<svg
															viewBox="0 0 24 24"
															aria-hidden="true"
															class="h-4 w-4"
															fill="none"
															stroke="currentColor"
															stroke-width="1.5"
															stroke-linecap="round"
															stroke-linejoin="round"
															><path
																d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"
															/></svg
														>
													</button>
												{/if}
											{/if}
											<button
												type="button"
												class="{TOOL} border-rule text-support"
												aria-label={m.write_remove()}
												title={m.write_remove()}
												onclick={() => remove('lines', index)}
											>
												<svg
													viewBox="0 0 24 24"
													aria-hidden="true"
													class="h-4 w-4"
													fill="none"
													stroke="currentColor"
													stroke-width="1.75"
													stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg
												>
											</button>
										</div>
									</div>
								</li>
							{/each}
						</ul>
						{#if lines.length === 0}
							<p class="px-gutter py-2 text-read text-ink-2">{m.write_empty_ingredients()}</p>
						{/if}
						<div class="flex gap-3 px-gutter pt-2">
							<button
								type="button"
								class="{QUIET} flex-1 whitespace-normal text-accent"
								onclick={() => addLine('ingredient')}
							>
								{m.write_add_line()}
							</button>
							<button
								type="button"
								class="{QUIET} flex-1 whitespace-normal text-accent"
								onclick={() => addLine('section')}
							>
								{m.write_add_heading()}
							</button>
						</div>
						<p class="px-gutter pt-2 text-read text-ink-2">{m.write_add_where()}</p>
					</div>
				</Section>

				<!--
		The Nutrition figure, typed where it is read (#84): at the foot of the
		Ingredients, which is the treatment chosen on 21 September 2026
		for both surfaces. Reading and writing share it rather than each making
		their own choice.

		The basis sits beside the number rather than being a setting elsewhere,
		because it is part of the figure. Kamosu never works the number out from
		the lines above — a plausible-but-wrong calorie count is worse than an
		empty field — and the hint says so, since a box under a list of
		ingredients otherwise looks like one it would fill in.
	-->
				<div class="mt-4 flex items-end gap-2 border-t border-rule px-gutter pt-3">
					<label class="flex-1">
						<span class="block text-label text-ink-2 uppercase">{m.write_nutrition_label()}</span>
						<!--
				`decimal` rather than `numeric`: a source page stating 154.5 per
				100 g is stating a figure Kamosu does not round, and a
				digits-only keypad has no separator to type it with.
			-->
						<input bind:value={calories} inputmode="decimal" class={SMALL} />
					</label>
					<!--
			No visible label on the basis: its own two options say what it is,
			beside a box that says Calories. The name is there for anyone not
			reading it off the screen.
		-->
					<select bind:value={basis} aria-label={m.write_nutrition_basis()} class="{SMALL} flex-1">
						<option value="per_serving">{m.write_nutrition_per_serving()}</option>
						<option value="per_100g">{m.write_nutrition_per_100g()}</option>
					</select>
				</div>
				<p class="px-gutter pt-2 text-read text-ink-2">{m.write_nutrition_hint()}</p>
			</div>
		</div>
		<div>
			<!-- The Method: underneath the Ingredients, or beside them where the window is roomy. Its rows reach the column's edges too. -->
			<Section heading={m.recipe_method()} class="px-gutter">
				<div class="-mx-gutter">
					<ol bind:this={stepsEl}>
						{#each steps as row, index (row.id)}
							{@const place = row.kind === 'step' ? stepPlace(row.id) : null}
							<li
								data-row
								class="relative flex items-start gap-2 border-b border-rule px-gutter py-2 {dragging?.list ===
									'steps' && dragging.index === index
									? 'bg-card'
									: ''}"
								{@attach place?.listen}
							>
								{#if place?.held}
									<DropHere part="frame" held={place.held} />
								{/if}
								{@render handle('steps', index)}
								{#if row.kind === 'step'}
									<span class="w-6 shrink-0 pt-1 font-display text-line font-semibold text-accent">
										{stepNumbers[index]}
									</span>
								{/if}
								<div class="min-w-0 flex-1">
									<textarea
										bind:value={row.text}
										rows="1"
										{@attach grows(row.text)}
										aria-label={row.kind === 'section'
											? m.write_heading_aria()
											: m.write_step_aria({ number: stepNumbers[index] ?? 0 })}
										class={row.kind === 'section' ? HEADING_FIELD : FIELD}
										onfocus={() => (cursor = { list: 'steps', index })}
										onkeydown={(event) => onKey(event, 'steps', index)}></textarea>
									<div class="flex flex-wrap items-center gap-4 pt-1">
										{#if row.kind === 'step' && readAtOpening && !translating}
											<!--
												Which lines the Step uses (#456), opened in a sheet.
												Greyed where the save will read the Step again.
											-->
											<button
												type="button"
												class="tap-out flex h-8 shrink-0 items-center rounded-sm border border-rule px-[10px] text-read text-accent disabled:text-ink-2"
												disabled={!correctable(row)}
												onclick={() => (choosingFor = row.id)}
											>
												{usesLabel(row)}
											</button>
										{/if}
										{#if row.kind === 'step'}
											<label
												class="{TOOL} relative cursor-pointer border-rule text-accent"
												title={row.photo ? m.write_photo_change() : m.write_step_photo()}
											>
												{#if place?.held}
													{@const number = stepNumbers[index] ?? 0}
													<DropHere
														part="words"
														held={place.held}
														icon={DRAWN.picture}
														edged
														says={{
															ok: m.drop_photo_step({ number }),
															unsure: m.drop_photo_step_unsure({ number }),
															no: m.drop_photo_step_only(),
														}}
													/>
												{/if}
												<svg
													viewBox="0 0 24 24"
													aria-hidden="true"
													class="h-4 w-4"
													fill="none"
													stroke="currentColor"
													stroke-width="1.5"
													stroke-linecap="round"
													stroke-linejoin="round"
												>
													<path d="M4 7h3l2-2h6l2 2h3v12H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8" />
												</svg>
												<span class="sr-only"
													>{row.photo ? m.write_photo_change() : m.write_step_photo()}</span
												>
												<input
													type="file"
													accept="image/*"
													class="hidden"
													onchange={(event) => pick(event, row.id, (name) => (row.photo = name))}
												/>
											</label>
											{#if row.photo || sending.has(row.id)}
												<button
													type="button"
													class="{TOOL} border-rule text-support"
													aria-label={m.write_step_photo_remove()}
													title={m.write_step_photo_remove()}
													onclick={() => dropPhoto(row.id, () => (row.photo = null))}
												>
													<svg
														viewBox="0 0 24 24"
														aria-hidden="true"
														class="h-4 w-4"
														fill="none"
														stroke="currentColor"
														stroke-width="1.75"
														stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg
													>
												</button>
											{/if}
										{/if}
										<button
											type="button"
											class="{TOOL} border-rule text-support"
											aria-label={m.write_remove()}
											title={m.write_remove()}
											onclick={() => remove('steps', index)}
										>
											<svg
												viewBox="0 0 24 24"
												aria-hidden="true"
												class="h-4 w-4"
												fill="none"
												stroke="currentColor"
												stroke-width="1.75"
												stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg
											>
										</button>
									</div>
									{#if place?.refused}
										<p class="pt-1 text-read text-support" role="alert">
											{m.drop_photo_step_refused()}
										</p>
									{/if}
								</div>
							</li>
						{/each}
					</ol>
					{#if steps.length === 0}
						<p class="px-gutter py-2 text-read text-ink-2">{m.write_empty_steps()}</p>
					{/if}
					<div class="flex gap-3 px-gutter pt-2">
						<button
							type="button"
							class="{QUIET} flex-1 whitespace-normal text-accent"
							onclick={() => addStep('step')}
						>
							{m.write_add_step()}
						</button>
						<button
							type="button"
							class="{QUIET} flex-1 whitespace-normal text-accent"
							onclick={() => addStep('section')}
						>
							{m.write_add_heading()}
						</button>
					</div>
					<p class="px-gutter pt-2 text-read text-ink-2">{m.write_step_rule()}</p>
				</div>
			</Section>
		</div>
	</div>

	<!-- The note, and where the recipe came from, back in the one column (#198). -->
	<div class="roomy:mx-auto roomy:max-w-2xl">
		<label class="mt-6 block px-gutter">
			<span class="block text-label text-ink-2 uppercase">{m.write_note_label()}</span>
			<textarea
				bind:value={note}
				rows="3"
				class="mt-1 block w-full rounded-sm border border-rule bg-card p-2 text-body text-ink"
			></textarea>
		</label>
		<label class="mt-4 block px-gutter">
			<span class="block text-label text-ink-2 uppercase">{m.write_source_text()}</span>
			<input
				bind:value={sourceText}
				maxlength={longest('save_recipe_version', 'source.text')}
				class="mt-1 {SMALL}"
			/>
		</label>
		<label class="mt-2 block px-gutter">
			<span class="block text-label text-ink-2 uppercase">{m.write_source_link()}</span>
			<input
				bind:value={sourceLink}
				maxlength={longest('save_recipe_version', 'source.link')}
				type="url"
				placeholder="https://"
				class="mt-1 {SMALL}"
			/>
		</label>
	</div>
</div>

<div class="mx-auto recipe-page pb-tabbar">
	<div class="roomy:mx-auto roomy:max-w-2xl">
		{#if failed}
			<!-- Announced once, by the line under the bar. -->
			<p class="mt-4 px-gutter text-read text-support"><Refusal words={failed} /></p>
		{/if}
		{#if photoFailed}
			<p class="mt-4 px-gutter text-read text-support">{m.write_photo_failed()}</p>
		{/if}

		<div class="px-gutter py-6">
			{#if wrong}
				<p class="mb-2 text-read text-support" role="alert">{wrong}</p>
			{/if}
			<button
				type="button"
				class="w-full {act.grave && !wrong ? 'second-button loses' : 'main-button'}"
				disabled={saving || waiting || Boolean(wrong)}
				aria-busy={waiting || saving ? 'true' : undefined}
				onclick={openSheet}
			>
				{waiting ? m.write_photo_sending() : saving ? m.write_saving() : act.does}
			</button>
		</div>
	</div>
</div>

<!--
	The handle. It is what you drag, and the list rearranges under it as you go.
	`touch-action: none` is what stops the phone reading the drag as a scroll
	and taking the gesture away before this ever sees it.

	It is a real button, so it takes focus, and the arrow keys move the row one
	place at a time for anybody who is not dragging anything.
-->
<!--
	The library, raised over the page you are standing on (#87) — never a route,
	which on this screen would throw away everything typed since the last save.
-->
{#if pickingFor}
	<ComponentPicker
		line={pickingFor.text}
		onChoose={(chosen) => {
			if (pickingFor) pickingFor.namedRecipe = chosen;
			picking = null;
		}}
		onCancel={() => (picking = null)}
	/>
{/if}

<!--
	Which lines a Step uses (#456), keyed by the Step so going on to the next
	one opens a fresh sheet rather than carrying this one's ticks across.
-->
{#if choosing}
	{#key choosing.id}
		{@const row = choosing}
		{@const next = nextAfter(row)}
		<StepUsesSheet
			number={numberOf(row)}
			text={row.text}
			lines={keptLines().map((line) => ({ id: line.id, kind: line.kind, text: line.text }))}
			ticked={usesOf(row)}
			byHand={byHand(row)}
			elsewhere={(line) => elsewhere(row, line)}
			next={next ? numberOf(next) : null}
			onDone={(ids) => {
				tickedFor(row, ids);
				choosingFor = null;
			}}
			onNext={(ids) => {
				tickedFor(row, ids);
				choosingFor = next?.id ?? null;
			}}
			onPutBack={() => putBack(row)}
			onCancel={() => (choosingFor = null)}
		/>
	{/key}
{/if}

{#snippet handle(list: 'lines' | 'steps', index: number)}
	<button
		type="button"
		data-handle
		aria-label={m.write_move()}
		class="shrink-0 cursor-grab touch-none px-1 pt-1 text-body text-ink-2 select-none"
		onpointerdown={(event) => startDrag(list, index, event)}
		onkeydown={(event) => onHandleKey(event, list, index)}
	>
		⠿
	</button>
{/snippet}

<!--
	THE SHEET THAT SAYS WHAT KAMOSU MADE OF A PASTE, BEFORE IT LANDS (#94).

	It is the whole reason the parser is allowed to guess at all: `PasteCheck`
	says how often the guess is right, and how it is moved.

	Moving it re-splits an answer this screen already holds. No line is read a
	second time and no request is made.
-->
{#if pasteOpen}
	<SheetFrame
		label={m.write_paste_offer()}
		tall={85}
		class="overflow-y-auto bg-ground px-gutter pt-4"
		onclose={() => (pasteOpen = false)}
	>
		<p class="text-label text-ink-2 uppercase">{m.write_paste_offer()}</p>

		{#if !pasted}
			<p class="mt-2 text-read text-ink-2">{m.write_paste_hint()}</p>
			<textarea
				bind:value={pasteText}
				rows="10"
				aria-label={m.write_paste_label()}
				class="mt-3 block w-full rounded-sm border border-rule bg-card p-2 text-body text-ink"
			></textarea>
			{#if pasteFailed}
				<p class="mt-2 text-read text-support" role="alert"><Refusal words={pasteFailed} /></p>
			{/if}
			<button
				type="button"
				class="mt-3 main-button w-full"
				disabled={reading}
				aria-busy={reading ? 'true' : undefined}
				onclick={readPaste}
			>
				{reading ? m.write_paste_reading() : m.write_paste_read()}
			</button>
		{:else}
			<!-- What it made of it: the title, then the counts and the split, drawn by PasteCheck. -->
			<p class="mt-2 text-body">
				{pasted.title === null || pasted.title.trim() === ''
					? m.write_paste_no_title()
					: m.write_paste_found_title({ title: pasted.title })}
			</p>
			<PasteCheck {pasted} bind:boundary />

			<p class="mt-4 text-read {holdsSomething || replacesTitle ? 'text-support' : 'text-ink-2'}">
				{#if holdsSomething}
					{m.write_paste_replaces({
						ingredients: lines.filter((row) => row.kind === 'ingredient').length,
						steps: steps.filter((row) => row.kind === 'step').length,
					})}
				{/if}
				{#if replacesTitle}
					{m.write_paste_replaces_title({ title: title.trim() })}
				{/if}
				{#if !holdsSomething && !replacesTitle}
					{m.write_paste_fresh()}
				{/if}
			</p>
			<button
				type="button"
				class="mt-3 w-full {holdsSomething || replacesTitle
					? 'second-button loses'
					: 'main-button'}"
				onclick={usePaste}
			>
				{m.write_paste_use()}
			</button>
		{/if}
		<button type="button" class="mt-2 second-button w-full" onclick={() => (pasteOpen = false)}>
			{m.write_back()}
		</button>
	</SheetFrame>
{/if}

{#snippet time(
	value: { hours: string; minutes: string },
	label: string,
	key: string,
	/** The line beneath the strip that says what goes in this time, if one does. */
	hint?: string,
)}
	<!--
		A label that takes two lines, *Temps de préparation* at 360 px (#767),
		pushes only its own boxes down: the boxes stand at the foot, so the two
		times' boxes stay in one line whatever their labels do.
	-->
	<div class="flex min-w-0 flex-1 flex-col border-l border-rule p-2 first:border-l-0">
		<span id="{uid}-{key}" class="block text-label text-ink-2 uppercase">{label}</span>
		<div class="mt-auto flex items-center gap-1 pt-1">
			<input
				bind:value={value.hours}
				inputmode="numeric"
				aria-labelledby="{uid}-{key} {uid}-{key}-h"
				aria-describedby={hint}
				class={TIME_BOX}
			/>
			<span id="{uid}-{key}-h" class="text-read text-ink-2">{m.time_unit_hours()}</span>
			<input
				bind:value={value.minutes}
				inputmode="numeric"
				aria-labelledby="{uid}-{key} {uid}-{key}-min"
				aria-describedby={hint}
				class={TIME_BOX}
			/>
			<span id="{uid}-{key}-min" class="text-read text-ink-2">{m.time_unit_minutes()}</span>
		</div>
	</div>
{/snippet}

<!--
	The sheet that says which of the saves this is, before it happens (#54):
	onto your recipe, beside it as a variation (#131), or — on a recipe that is
	not yours — your own copy. It names the recipe, because *Save* and *Save*
	are the same word for different acts.
-->
{#if meanwhile}
	<ChangedMeanwhile
		since={meanwhile.since}
		changes={meanwhile.changes}
		me={meanwhile.me}
		making={forking ? 'copy' : beside ? 'variation' : 'version'}
		{saving}
		onKeep={keepMine}
		onStartAgain={() => {
			passing.forget();
			if (meanwhile) onStartAgain(meanwhile.since);
		}}
		onBack={() => {
			meanwhile = undefined;
			asking = false;
		}}
	/>
{:else if asking}
	<!--
		Enter saves, from the sheet or from one of its fields (#196), under the
		same conditions the button is held to. Only where the sheet asks one
		thing, a copy or a translation: with onto and beside to choose between,
		a key must not choose, which is `Confirm`'s rule as well.
	-->
	<SheetFrame
		label={act.called}
		tall={78}
		class="overflow-y-auto bg-ground px-gutter pt-4"
		onclose={() => {
			if (!saving) asking = false;
		}}
		onconfirm={forking || translating
			? () => {
					if (!saving) void save();
				}
			: undefined}
	>
		<!--
			A translation is neither of the two saves #54 named. It is never a
			fork — it makes a Branch of the same Lineage in your own Cookbook,
			whoever writes the source — and it is never a Version on this Branch. So it says
			its own sentence rather than borrowing the closer of two wrong ones.
		-->
		<p class="text-label text-ink-2 uppercase">{act.called}</p>
		{#if !forking && !translating}
			<!--
				Onto the recipe, or beside it (#131, screen choice 3): the two
				places a save of your own recipe can go, chosen here rather than
				behind a button of their own. Onto is where it starts.
			-->
			<fieldset class="mt-3 grid gap-2" disabled={saving}>
				<legend class="sr-only">{act.called}</legend>
				{#each [false, true] as choice (choice)}
					<label
						class="flex items-start gap-3 rounded-sm border bg-card p-3 {beside === choice
							? 'border-accent'
							: 'border-rule'}"
					>
						<input
							type="radio"
							name="{uid}-where"
							checked={beside === choice}
							onchange={() => (beside = choice)}
							class="mt-1 h-4 w-4 shrink-0 accent-accent"
						/>
						<span class="min-w-0">
							<span class="block text-body font-semibold text-ink">
								{choice ? m.write_where_beside() : m.write_where_onto({ title: title.trim() })}
							</span>
							<span class="block text-read text-ink-2">
								{choice
									? m.write_where_beside_said({ title: title.trim() })
									: m.write_where_onto_said()}
							</span>
						</span>
					</label>
				{/each}
			</fieldset>
		{:else}
			<p class="mt-2 text-body">{act.said}</p>
		{/if}
		{#if beside}
			<label class="mt-4 block">
				<span class="block text-label text-ink-2 uppercase">{m.write_variation_name()}</span>
				<input
					bind:value={variationName}
					maxlength={longest('start_variation', 'name')}
					readonly={saving}
					class="mt-1 {SMALL}"
				/>
			</label>
		{:else}
			<label class="mt-4 block">
				<span class="block text-label text-ink-2 uppercase">
					{m.write_name_label()} · {m.write_optional()}
				</span>
				<input
					bind:value={versionName}
					maxlength={longest('save_recipe_version', 'name')}
					readonly={saving}
					class="mt-1 {SMALL}"
				/>
			</label>
		{/if}
		<label class="mt-3 block">
			<span class="block text-label text-ink-2 uppercase">
				{m.write_changed_label()} · {m.write_optional()}
			</span>
			<input
				bind:value={changeNote}
				maxlength={longest('save_recipe_version', 'change_note')}
				readonly={saving}
				class="mt-1 {SMALL}"
			/>
		</label>
		<p class="mt-1 text-read text-ink-2">{m.write_changed_now()}</p>
		<button
			type="button"
			class="mt-4 w-full {act.grave ? 'second-button loses' : 'main-button'}"
			disabled={saving || waiting || (beside && variationName.trim() === '')}
			aria-busy={waiting || saving ? 'true' : undefined}
			onclick={save}
		>
			{waiting ? m.write_photo_sending() : saving ? m.write_saving() : act.does}
		</button>
		<button type="button" class="mt-2 second-button w-full" onclick={() => (asking = false)}>
			{m.write_back()}
		</button>
	</SheetFrame>
{/if}

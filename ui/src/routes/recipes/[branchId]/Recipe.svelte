<!--
	The recipe screen, and — when a second Branch of the same Lineage is on this
	instance — the Divergence.

	ADR 0014, which refuses the obvious thing: holding two Branches shows TWO
	WHOLE RECIPES WITH A SWITCH BETWEEN THEM, never a difference. There is no
	comparison screen here, no side-by-side and no object called "the
	difference". You stand inside one recipe or the other — whole, in order,
	cookable — and the threshold at the top moves you between them.

	A line the other Branch has and yours has not is a GHOST: struck through, in
	the position it holds over there, saying whose it is. A removal seen from
	their side and an addition seen from yours are the same object, so one
	mechanism serves both and the page reads the same whichever recipe you are in.

	Which line is which is read against the Branch Point by the `divergence`
	Operation (ADR 0019). Nothing here pairs anything, and no line carries an id.

	THE PAGE'S OWN LAYOUT was chosen on 29 August 2026 against three
	full mockups drawn on real recipes, and the reasoning is on #81 rather than
	repeated here. What it settled:

	  · the hero is the photograph at 320px with the title standing ON it, over
	    an indigo wash — near-solid at the hem, so the title is readable over a
	    photograph whose colours nobody chose;
	  · with no photograph the Cover leads and carries the title the same way,
	    bare, because its dye was chosen and needs no wash (#46). Only the 10.5px
	    Source line cannot clear the contrast bar there, so on a Cover it is set
	    on paper beneath the hero instead;
	  · the meta is one full-bleed ruled strip of three cells;
	  · an Ingredient Line is a hairline-ruled row led by a small indigo square,
	    its Reading subordinate beneath it;
	  · a Step is a number in a narrow column, in indigo, and the step at body
	    size;
	  · a Section, in either list, is the quiet uppercase heading over a rule.

	The Reading is also CORRECTED here, in place, on the line it belongs to (#32
	item 193) — see `Correcting.svelte`, which owns why that makes no Version.

	No mark distinguishes a line Kamosu read from one it did not (ADR 0002): the
	Reading is simply there or it is not. A badge that fires sometimes teaches
	people it fires always.

	THE SUBORDINATE LINE IS ONE SLOT (#49, ADR 0016). Scaling and conversion are
	one act and share it with the Reading echo, so a row never carries two small
	lines under its written one. What the slot holds, in order: the converted
	amount where this reader needs one — `about 250 g` under `2 cups flour` for
	a metric cook — and otherwise the echo of what Kamosu read. A reader already
	in her own measures gets the echo, because the conversion has nothing to say
	and a blank slot would tell her less than the echo does. Both are quiet, both
	are visibly Kamosu's rather than the cook's, and neither is ever a badge.

	SINCE #71 THE ECHO IS SILENT WHERE IT WOULD ONLY REPEAT THE LINE, which is
	the rule the conversion already obeyed. The echo was chosen while a Reading
	existed only because somebody had typed one — it was the only way to see
	what Kamosu held. Now Kamosu reads every line it can, so an unfiltered echo
	would set `Za’tar` under `Za’tar` on most rows, and would appear on exactly
	the lines Kamosu managed to read: the badge ADR 0002 refuses, arrived at
	sideways. The echo that survives is the one that earns its place — a Reading
	somebody CORRECTED, saying something the written line does not.

	A Step's slot holds its conversions — the oven in the other system, on the
	conventional ladder, and each amount it writes — drawn straight after what
	each converts, never written into the sentence (#150).

	A COMPONENT UNFOLDS IN PLACE, ITS STEPS AT THE FOOT (#50, ADR 0008). An
	Ingredient whose Reading names a Lineage rather than a Food is a Component —
	the dough inside a pizza — and it is an ordinary Ingredient Line in every
	respect but two: the square in front of it is matcha rather than indigo, and
	it opens.

	What it opens into was chosen on 3 September 2026 against two
	treatments drawn on real recipes, recorded on #50. He was offered A · the
	nest, which put the inner recipe's Steps inside the row with its
	Ingredients, and chose B · the annexe:

	  · its INGREDIENT LINES unfold here, indented under the row behind a matcha
	    rule, already scaled by how much of that recipe this line asks for — so
	    the list stays a list you can shop from;
	  · its STEPS are set at the FOOT of the page, after this recipe's Method,
	    under a heading of their own. Never spliced into the method: composition
	    says WHAT and never WHEN, and Kamosu does not know the dough is made the
	    day before.

	What decided it was the library rather than taste. Every dough in the real
	86-recipe export runs to twelve or fifteen Steps, so the nest put fifteen
	steps between `Dough for 2 pizzas` and `250 g mozzarella` in the case the
	whole feature is written about.

	NONE OF THE ARITHMETIC OR THE WORDING IS HERE. How much of the inner recipe
	is wanted, its scaled amounts, and the one line beneath a Component's
	written line all arrive worded from the Core — which is why the Share Link
	page and an agent at the MCP door say exactly what this screen says.
-->
<script lang="ts" module>
	import { SvelteSet } from 'svelte/reactivity';

	/**
	 * The Branch a Copy just landed on, so the page it opens can say so. It
	 * lives on the module rather than on the component because the Copy
	 * navigates: the component that knew is destroyed on the way (#83).
	 *
	 * It carries `named` for the same reason it carries the Branch (#87). A
	 * Copy is the save where EVERY pointer has to be attached afresh — the new
	 * Branch's first Version has no Readings to carry any of them forward — so
	 * it is the save where a failure to attach one matters most, and it was the
	 * one save that could not say so: the page that knew was already gone.
	 *
	 * It carries the save's Language offer for exactly the same reason (#106).
	 * The Core answers one on a copied save like any other, and writing French
	 * onto a recipe somebody else's Kitchen wrote is *where an offer is most
	 * likely* — so a Copy dropping it on the floor would leave the one case
	 * that needed it most as the one case that never got it.
	 */
	let copiedInto = $state<
		| {
				branchId: string;
				named: boolean;
				/** Whether a Step's ticks were all set (#456), carried for `named`'s reason. */
				stepped: boolean;
				languageOffer: string | null;
				varied?: string;
		  }
		| undefined
	>(undefined);

	/**
	 * The recipe a change to which landed on the cook's own Copy after they had
	 * opened something else, so they were not taken there (#946). It says so
	 * where `wrote` is, once. On the module for the reason above: the answer may
	 * come while they are on the cooking screen, with the page gone.
	 */
	let copiedAwayFrom = $state<string | undefined>(undefined);

	/**
	 * The cookings kept on a Copy, which `Promotion` offers no more: kept again,
	 * each would start another Copy. On the module for the same reason.
	 */
	const keptOnCopy = new SvelteSet<string>();

	/**
	 * Counts the answers that came once the page that asked was gone. The cook
	 * may be back on the recipe by then, on a page read before the answer, which
	 * is read again (#946).
	 */
	let answeredLate = $state(0);
</script>

<script lang="ts">
	import { aDate, aTime } from '#lib/dates.js';
	// What the page is made of. The screen keeps its own state — the recipe it
	// is reading, the Thread around it, the Divergence, how much it is read at,
	// and what the last save did — and composes the rest. Each concern that
	// stands on its own lives beside it (#188):
	//
	//   · `RecipeActs` and `MoreSheet`: what a cook does with it, on its
	//     first screen (#649);
	//   · `sheet.svelte.ts` and `PrintStatus`: printing a Sheet (#75, #149);
	//   · `DeleteRecipe`: deleting it (#120);
	//   · `on-the-phone.svelte.ts`: the kept copy and the refresh counter (#76);
	//   · `unfolding.svelte.ts`, `ComponentLine`, `Unfolded` and `Annexe`: its
	//     Components (#50);
	//   · `corrections.svelte.ts`: correcting a Reading in place (#32 item 193);
	//   · `marking.svelte.ts` and `Carrying`: the Divergence's marks and what
	//     was carried across;
	//   · `my-pictures.svelte.ts` and `MyPictures`: your pictures of the
	//     dish (#110);
	//   · `HowMuchRow`, `ShoppingListButton`, `MetaStrip`, `Cooked`,
	//     `language-family.ts` and `sharing-a-chain.ts`:
	//     the rest.
	//
	// The sheets a component raises — deleting's confirmation, the save of
	// what was carried, a picture onto the recipe — are drawn by that
	// component, on the reading page. Each is modal, so nothing can swap the
	// page to Writing while one is open.
	//
	// State that has to outlive the reading page being swapped out for writing
	// (#83) is made here, once, by a `.svelte.ts` module; a component drawn on
	// the reading page holds only what may be forgotten when it goes.

	import { onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { answeredByThePhone, askedByThePhone, OperationError } from '#lib/api/client.js';
	import type {
		ChangedSinceOutput,
		DivergenceOutput,
		GetRecipeOutput,
		GetThreadOutput,
	} from '#lib/api/catalogue.js';
	import Hero from './Hero.svelte';
	import VersionStrip from './VersionStrip.svelte';
	import { branchPlainName, yoursAmong } from '#lib/cookbook.js';
	import MarkedRow from './MarkedRow.svelte';
	import StepWords from '#lib/StepWords.svelte';
	import Correcting from './Correcting.svelte';
	import ComponentPicker from './ComponentPicker.svelte';
	import Writing from './Writing.svelte';
	import { aSheetIsOpen } from '#lib/SheetFrame.svelte';
	import { stillOnThePage } from '#lib/still-here.js';
	import type { HeldDraft, OpenedOn } from './held-draft';
	import {
		refusedElsewhere,
		saidInPassing,
		saySavedInPart,
		takeDraft,
	} from '#lib/unsaid.svelte.js';
	import Promotion from './Promotion.svelte';
	import Tags from './Tags.svelte';
	import RelatedRecipes from './RelatedRecipes.svelte';
	import Language from './Language.svelte';
	import LanguageSheet from './LanguageSheet.svelte';
	import RenameSheet from './RenameSheet.svelte';
	import LanguageOffer from './LanguageOffer.svelte';
	import JustAdded from './JustAdded.svelte';
	import MetaStrip from './MetaStrip.svelte';
	import ComponentLine from './ComponentLine.svelte';
	import Unfolded from './Unfolded.svelte';
	import Refusal from '#lib/Refusal.svelte';
	import Annexe from './Annexe.svelte';
	import HowMuchRow from './HowMuchRow.svelte';
	import Cooked from './Cooked.svelte';
	import MyPictures from './MyPictures.svelte';
	import PrintStatus from './PrintStatus.svelte';
	import RecipeActs from './RecipeActs.svelte';
	import MoreSheet from './MoreSheet.svelte';
	import DeleteRecipe from './DeleteRecipe.svelte';
	import Carrying from './Carrying.svelte';
	import { asBranchLanguage, type WrittenLanguage } from '#lib/language.js';
	import { tappableLink } from '#lib/source.js';
	import Section from '#lib/shell/Section.svelte';
	import { parentOf } from '#lib/shell/way-back.js';
	import { useRoom } from '#lib/room.svelte.js';
	import StepPhoto from '#lib/StepPhoto.svelte';
	import { thisDevice, type Device } from '#lib/offline/device.svelte.js';
	import { SHEET, sharesFiles, useFiles } from '#lib/api/files.js';
	import { same, sendable, toSearch, type Wanted } from '#lib/how-much.js';
	import {
		overtakenSince,
		nextInOrder,
		onTheListSince,
		setUnlessNewer,
	} from '#lib/listed-amounts.js';
	import { takePaste, type PastedDraft } from '#lib/pasted.svelte.js';
	import {
		between,
		elsewhere,
		inOrder,
		nutritionText,
		isMarked,
		rowKey,
		see,
		stepNumbers,
		stepRows,
		type Row,
	} from './divergence';
	import { sheet } from './sheet.svelte';
	import { onThePhone } from './on-the-phone.svelte';
	import { unfolding } from './unfolding.svelte';
	import { openLines } from './open-lines.svelte';
	import { keysOf } from './known-line';
	import { corrections, type OpenCorrector } from './corrections.svelte';
	import { askedSince, LONG_AGO, thisMoment, type Asked, type Moment } from './moments';
	import { marking } from './marking.svelte';
	import { myPictures } from './my-pictures.svelte';
	import { languageFamily } from './language-family';
	import { sharingAChain } from './sharing-a-chain';
	import AgentWork from '#lib/agent/AgentWork.svelte';
	import ReadAgain from './ReadAgain.svelte';
	import type { GetJobOutput, GetRecipeJobOutput, SetReadingOutput } from '#lib/api/catalogue.js';

	interface Props {
		branchId: string;
		/**
		 * Whether this is the app installed on an iPhone or iPad, where a Sheet
		 * goes to the share sheet rather than a tab (#149). A test hands in its own.
		 */
		device?: Pick<Device, 'installed' | 'apple'>;
		/**
		 * The amount to open at, where the address names one: a planned
		 * recipe opens at its planned Yield (#486), as `toSearch` writes it,
		 * and null where it was planned as written, so neither the Shopping
		 * List nor an open cooking moves it.
		 */
		openAt?: Wanted;
	}

	let { branchId, device = thisDevice(), openAt }: Props = $props();

	const kamosu = useKamosu();
	const files = useFiles();

	let recipe = $state<GetRecipeOutput | undefined>(undefined);
	/**
	 * Which Branch `recipe` was read for. This screen is reused across
	 * `/recipes/A` → `/recipes/B`, and A stays on it until B's read answers, so
	 * anything that writes onto `branchId` waits until the two agree (#549),
	 * and a link leads to the recipe on screen, `shownId` (#935). An act that
	 * answers after the page has gone to another recipe tells the page nothing:
	 * each panel compares its `branchId`, which is the page's now, with the one
	 * it was pressed on.
	 */
	let readFor = $state<string | undefined>(undefined);
	/**
	 * How `recipe` was read: how it was asked of Kamosu, which decides what
	 * corrected here it lacks (#962), and the amount it was asked at, undefined
	 * where none was named.
	 */
	let readAs = $state.raw<{ asked: Asked; at: Wanted | undefined }>({
		asked: { askedAt: LONG_AGO },
		at: undefined,
	});
	/** How an answer that just landed was asked of Kamosu: by the page then, or by the phone before. */
	const howAsked = (answer: object, moment: Moment): Asked =>
		answeredByThePhone(answer)
			? { copyAskedAt: askedByThePhone(answer) ?? 0 }
			: { askedAt: moment };
	/** Whether what is on screen is the recipe `branchId` names, not the last one. */
	const readHere = $derived(recipe !== undefined && readFor === branchId);
	/** The recipe whose words are on screen, which is the last one's until the next answers. */
	const shownId = $derived(recipe?.branch_id ?? branchId);
	let divergence = $state<DivergenceOutput | undefined>(undefined);
	/** How `divergence` was asked of Kamosu, as `readAs` says it of the recipe. */
	let comparedAs = $state.raw<Asked>({ askedAt: LONG_AGO });
	/** When the comparison a save reads just before it was asked for. */
	let comparingAt = LONG_AGO;
	/**
	 * The Thread of the recipe on screen, or undefined while it has not been
	 * read: the recipe is shown without it (#936). Any Branch of a Lineage
	 * answers the same Thread, so it stays while the page goes from one version
	 * to another. It goes when a recipe of another Lineage lands, and when a
	 * read of it is refused, until one succeeds.
	 */
	let thread = $state.raw<GetThreadOutput | undefined>(undefined);
	/**
	 * Every version of this recipe the reader may see, for the switch (#131):
	 * every Copy and variation of it and never a Translation. See
	 * `sharing-a-chain.ts` for why a Translation cannot be paired.
	 */
	const versions = $derived(thread ? sharingAChain(thread, shownId) : []);
	/**
	 * Your own version, the one the others are marked against (#131, screen
	 * choice 1): the one in your own Cookbook that you wrote, unnamed or, once
	 * named, kept longest (#136).
	 */
	const yoursId = $derived(yoursAmong(versions)?.branch_id);
	/**
	 * Which Branch the page last failed to read, until it reads one. This
	 * screen is reused from one recipe to the next, so the failure names the
	 * recipe it was about and says nothing of another (#929). Until then
	 * `recipe` may be an older one, and the page draws none of it. A Thread that
	 * could not be read is not a failure of the recipe (#936).
	 */
	let failedFor = $state<string | undefined>(undefined);
	const failed = $derived(failedFor === branchId);
	/**
	 * The cookings of this dish, which the Thread already answers. Kept because
	 * one of them may hold an As Cooked nobody has decided about yet (#58) —
	 * the recipe screen is where Promotion is offered.
	 */
	const attempts = $derived(thread?.attempts ?? []);
	/** Bumped after a Promotion, to read the recipe back with its new Version. */
	let reread = $state(0);

	/** The Divergence's marks, and what has been carried across from it. */
	const divergent = marking({
		kamosu,
		divergence: () => divergence,
		read: (on) => {
			comparingAt = thisMoment();
			return compareWithYours(on.mine.branch_id, on.theirs.branch_id);
		},
		lay: (newer) => {
			// What is open goes with its line (#960, #972).
			divergence = newer;
			comparedAs = howAsked(newer, comparingAt);
			// The rest of the page still holds the Version before.
			reread += 1;
		},
		otherKitchen: () => otherKitchen,
		onToggled: () => unfold.closeAll(),
		// Your recipe has moved, so what shows it is read again (#928). A save
		// that answers after the page went to another recipe reads that one
		// again only where it is yours, or is compared with yours (#930).
		onSaved: (onto, stillHere) => {
			if (onto !== branchId && onto !== yoursId) return;
			// The corrector closes: its line may not be in the Version read next.
			if (stillHere || onto === branchId) fixes.close();
			reread += 1;
		},
	});

	/** For a read the page does without where Kamosu refuses it or is out of reach. */
	const undefinedWhereRefused = (error: unknown): undefined => {
		if (!(error instanceof OperationError)) throw error;
		return undefined;
	};

	/** Your own version laid over another, yours first: whichever page this is. */
	const compareWithYours = (yours: string, other: string) =>
		kamosu.divergence({ branch_id: yours, other_branch_id: other });

	/**
	 * Whether this recipe is on the reader's own Shopping List (#73).
	 *
	 * Read here rather than folded into `get_recipe`, for the reason
	 * `note_recipe_opened` is its own Operation: a Shopping List is one
	 * **Person's**, and a recipe is a Kitchen's, so a recipe reading its
	 * reader's private list on the side would tie the two together. Nothing
	 * waits on it. Undefined until it answers, and the button offers to add
	 * only once it knows the recipe is off the list (#834): adding a recipe
	 * already there moves its amount, and Undo would take it off.
	 */
	let onTheList = $state<boolean | undefined>(undefined);

	/** The More sheet, holding the rarer acts, is open (#649). */
	let more = $state(false);
	/** Deleting's confirmation, which the More sheet asks for. */
	let deleter = $state<DeleteRecipe>();
	/** Two columns, where the Method needs no jump to it (#198). */
	const room = useRoom();

	// ---- how much, for the errands (#109) ---------------------------------
	//
	// A VIEW THAT CARRIES FORWARD, the choice of 23 September 2026. The
	// amounts are asked of the Core at the Yield named here, and nothing is
	// stored for having named it: Add to shopping list puts the recipe on the
	// list at it, Cook this opens the cooking's own question already set to it,
	// and a Sheet prints it. A recipe already on the list opens at the list's
	// amount, and changing it here changes the list. Leave with nothing added
	// and it is forgotten.

	/**
	 * How much this page is read at, where somebody named it — the reader, or
	 * the Shopping List the recipe is on. Undefined is the page as the Core
	 * sends it unasked: as written, or at the Yield an open cooking is at.
	 */
	let named = $state<Wanted | undefined>(undefined);
	/** The picker is open under the ingredients' heading. */
	let choosingHowMuch = $state(false);
	/**
	 * The page could not be read at another amount, with no network usually: one
	 * the cook chose, or one it read for itself. A chosen one that failed is still
	 * said once the page has moved to the Shopping List's amount (#950).
	 */
	let howMuchFailed = $state<'chosen' | 'read' | undefined>(undefined);

	/**
	 * Why the Shopping List did not take the amount on screen (#993), until
	 * another is chosen that it can be asked to take.
	 */
	let listRefusal = $state<string | undefined>(undefined);

	/** Printing a Sheet (#75), which outlives the reading page (see `sheet.svelte.ts`). */
	const paper = sheet(kamosu, files, () => sharesFiles(device, SHEET));

	/**
	 * Whether the page is being written on rather than read (#83). It is the
	 * same page either way, which is the whole of the direction
	 * chosen: no second route, no compose screen.
	 */
	let writing = $state(false);
	/**
	 * A paste the add sheet on Recipes read and made this recipe from (#175). The
	 * recipe holds only its title; the lines wait here, on the writing screen,
	 * for Save, the way a paste made on that screen does (#83).
	 */
	let pastedDraft = $state<PastedDraft | undefined>(undefined);
	/**
	 * The newer recipe the writing screen was started again from (#852), as
	 * `changed_since` answered it: `get_recipe` may answer the phone's kept
	 * copy, which is the older one.
	 */
	let startedAgain = $state.raw<ChangedSinceOutput | undefined>(undefined);
	/** What a refused save gives back, once the cook asks for it (#945). */
	let heldDraft = $state.raw<HeldDraft | undefined>(undefined);
	function startAgain(since: ChangedSinceOutput) {
		pastedDraft = undefined;
		heldDraft = undefined;
		startedAgain = since;
		window.scrollTo(0, 0);
		// The page behind is the older recipe too, and Cancel goes back to it.
		reread += 1;
	}
	/** Close the writing screen and drop its draft: Cancel, and leaving the recipe (#549). */
	function closeWriting() {
		writing = false;
		if (startedAgain) reread += 1;
		startedAgain = undefined;
		pastedDraft = undefined;
		heldDraft = undefined;
		translatingInto = undefined;
	}
	$effect(() => {
		// Taken once this recipe is read, so it is never laid over the last one's.
		if (!readHere || !content || writing) return;
		const draft = takePaste(branchId);
		if (!draft) return;
		pastedDraft = draft;
		writing = true;
	});
	/**
	 * What the last save did, said HERE rather than on the writing screen:
	 * saving closes that screen, so anything it drew would be destroyed before
	 * it could be read (#83).
	 */
	let wrote = $state<
		| {
				collapsed: boolean;
				copied: boolean;
				named: boolean;
				/** Whether a Step's ticks were all set (#456). */
				stepped: boolean;
				language_offer: string | null;
				/**
				 * The save stayed on a recipe the cook cannot change, on the
				 * Version it already stood on: nothing changed, so the Core
				 * made no Copy (#329).
				 */
				nothingToCopy: boolean;
		  }
		| undefined
	>(undefined);

	// Said once: gone when the cook leaves a page that said it, which one behind
	// its edit screen has not. An answer that
	// comes after that is for the next one.
	onDestroy(() => {
		if (copiedAwayFrom === saidFor && !writing) copiedAwayFrom = undefined;
		// A save of another version's lines still on its way is over for this page (#945).
		divergent.reset();
		passing.gone();
	});

	/**
	 * The Language sheet is open (#106) — where a recipe's Language is said by
	 * hand and where a Translation is started. Both mint a Version, which is
	 * why they are here among the acts and not up beside the Tags row.
	 */
	let sayingLanguage = $state(false);
	/**
	 * The sheet naming this version is open (#134): a Branch's name, which its
	 * chip in the strip and the line under the title both show.
	 */
	let renaming = $state(false);
	/**
	 * Whether to offer naming this version at all. Only a Co-author may, so
	 * only where the reader writes it. An unnamed version is offered a name only
	 * once the strip shows, since a recipe on its own has nothing to tell apart
	 * (the default stated with #134's options); a named one can always be
	 * renamed or cleared.
	 */
	const offersRename = $derived(
		recipe !== undefined && recipe.writes && (recipe.name !== null || versions.length > 1),
	);
	/** What that line says, and what the sheet it opens is called. */
	const renameLabel = $derived(
		recipe?.name ? m.recipe_version_rename() : m.recipe_version_name_it(),
	);
	/**
	 * Translating into this Language: the writing screen opens on this
	 * recipe's own words, to be replaced. Undefined is the ordinary edit.
	 */
	let translatingInto = $state<WrittenLanguage | undefined>(undefined);

	/**
	 * This recipe among the other Languages of its Lineage (#106, ADR 0006),
	 * told from every Branch the Thread lists.
	 */
	const family = $derived(languageFamily(shownId, recipe, thread?.branches));

	/**
	 * **Go to the Branch a write landed on, or read this one again** where it
	 * landed here.
	 *
	 * Different writes on this page can land somewhere else: a save that
	 * Copied, a Translation, a cooking kept, and either half of #106 acting on a
	 * recipe another Kitchen writes. They are one rule, since staying here
	 * would leave the cook reading a recipe that is no longer the one they
	 * just changed, so it is written once.
	 *
	 * The cook goes only where what asked is still in front of them (#946). An
	 * answer that comes later takes them nowhere: this page is read again, and
	 * shows the other version among its own.
	 */
	function goOrReadAgain(landedOn: string, mayLeave: boolean): void | Promise<void> {
		if (landedOn !== branchId && mayLeave) return goto(`/recipes/${landedOn}`);
		// This recipe has not changed, only the versions beside it. Read now, it
		// may be compared with the new one, which draws every line afresh and
		// takes the caret out of an open corrector.
		if (landedOn !== branchId && pageHere()) readOnceCorrected();
		else readAgain();
	}

	/** Read the recipe again, on whichever page shows it by now. */
	function readAgain() {
		if (pageHere()) reread += 1;
		else answeredLate += 1;
	}

	/** Read it again, once no corrector is open: until then its line stays where it is. */
	function readOnceCorrected() {
		if (fixes.correcting !== null) rereadOwed = true;
		else reread += 1;
	}
	/** A read held back until the corrector closes. */
	let rereadOwed = false;
	$effect(() => {
		if (fixes.correcting !== null || !rereadOwed) return;
		rereadOwed = false;
		reread += 1;
	});
	let heard = answeredLate;
	$effect(() => {
		if (answeredLate === heard) return;
		heard = answeredLate;
		untrack(readOnceCorrected);
	});

	/**
	 * `goOrReadAgain` for a change to a recipe the cook cannot change, which
	 * starts their own Copy. Left on this page, they are told it went there.
	 */
	function followCopy(landedOn: string, mayLeave: boolean): void | Promise<void> {
		if (landedOn !== branchId && !mayLeave) {
			wrote = undefined;
			copiedAwayFrom = branchId;
		}
		return goOrReadAgain(landedOn, mayLeave);
	}

	const pageHere = stillOnThePage();
	/** What a save said here that did not all follow it. */
	const passing = saidInPassing();
	/** For a line corrected here: this page goes on standing when its box is closed. */
	const lineElsewhere = refusedElsewhere(() => ({ branchId, title: content?.title }));
	/** For an amount the Shopping List is asked to follow. */
	const amountElsewhere = refusedElsewhere(() => ({
		branchId,
		title: content?.title,
		// The amount is drawn on neither the edit screen nor a comparison.
		leaving: writing || divergence !== undefined,
	}));
	/** Whether the cook is on this page, and not on its edit screen or another one. */
	const onThisPage = () => pageHere() && !writing;
	/**
	 * Whether they also have nothing open on it that going elsewhere would
	 * close: a sheet, a corrector, or lines taken from another version (#946).
	 */
	const nothingOpen = () =>
		onThisPage() && !aSheetIsOpen() && fixes.correcting === null && divergent.taken.size === 0;

	/** The recipe is deleted: goes to the library, or is read again, as one that is gone. */
	function mayLeaveDeleted(): boolean {
		if (onThisPage()) return true;
		readAgain();
		return false;
	}

	/**
	 * **What a save that edited this recipe leaves behind** — the writing
	 * screen's, and a cooking's picture promoted onto it (#110), which is an
	 * ordinary edit making a Version and so ends the same two ways.
	 *
	 * `stillHere` is false where the screen or sheet that saved was gone when
	 * the save answered (#946).
	 */
	function afterSave(
		landed: {
			branch_id: string;
			version_id: string;
			collapsed: boolean;
			copied: boolean;
			named: boolean;
			/** Absent where the save was not the writing screen's, which ticks nothing. */
			stepped?: boolean;
			/** Whether the save sent any Step's lines (#456): a change, even on the same Version. */
			corrected?: boolean;
			language_offer: string | null;
			varied?: string;
		},
		stillHere: boolean,
	) {
		// A Copy put the Version on a NEW Branch, and a Translation is one of its
		// own. Staying here would leave the cook reading the recipe they
		// deliberately did not change, so the page follows the one they now
		// hold, unless they have opened something since.
		if (landed.branch_id !== branchId) {
			// Said on the page it lands on rather than this one. `copied` is
			// remembered across the navigation because a Copy is the one save
			// whose outcome is not obvious from what is on screen afterwards:
			// the recipe looks the same, and only the Kitchen it now sits in
			// changed.
			// The Language offer rides along for the same reason (#106). A
			// Translation answers no offer: it declared the Language it is in.
			if (landed.copied) {
				copiedInto = {
					branchId: landed.branch_id,
					named: landed.named,
					stepped: landed.stepped ?? true,
					languageOffer: landed.language_offer,
					varied: landed.varied,
				};
			}
			// A variation is not the cook's Copy of this, and the strip names it.
			if (landed.copied && !landed.varied) void followCopy(landed.branch_id, stillHere);
			else void goOrReadAgain(landed.branch_id, stillHere);
			return;
		}
		// A corrector opened since the save closes too (#946). What was corrected
		// here stands until the Version read next, which holds it (#962).
		fixes.close();
		if (copiedAwayFrom === branchId) copiedAwayFrom = undefined;
		// A save on a recipe the cook cannot change that answers the Version
		// the page already held made nothing: the Core starts no Copy for
		// content the recipe already holds (ADR 0041), so "Saved." would be
		// untrue (#329). Both halves are asked, since `writes` alone can be
		// out of date and the Version alone says nothing about a Copy.
		wrote = {
			...landed,
			stepped: landed.stepped ?? true,
			// Ticks sent on the same Version did change something (#456).
			nothingToCopy:
				recipe?.writes === false &&
				landed.version_id === recipe.head_version_id &&
				!landed.corrected,
		};
		readAgain();
	}

	/** Your own pictures of this dish (#110), read once per dish. */
	const pictures = myPictures(kamosu, () => recipe?.lineage_id);

	/**
	 * The Language this save's text reads as, narrowed to one this build can
	 * act on. `language_offer` is declared as a plain string, so a newer
	 * server could answer a Language this build has no word for — not a thing
	 * to offer, since accepting it could not be carried out.
	 *
	 * Read from the Copy as well as the ordinary save: a copied save answers
	 * an offer like any other, and the page it lands on is the one that has to
	 * put it (#106).
	 */
	const offeredLanguage = $derived.by(() => {
		const offered =
			copiedInto?.branchId === branchId
				? copiedInto.languageOffer
				: (wrote?.language_offer ?? null);
		return offered ? asBranchLanguage(offered) : null;
	});

	/**
	 * Read the recipe at another amount (#109). The Core scales every line it
	 * can and says what it scaled to; nothing here works an amount out, and
	 * nothing is stored. With no network the read fails and the page stays as
	 * it was, saying so — a scale is the Core's to work out.
	 *
	 * Where the recipe is on the Shopping List, the list follows: it is the
	 * errand this scaler is for. It follows wherever the page is by the time the
	 * read answers (#939), and another recipe's page shows nothing of it.
	 */
	async function chooseHowMuch(wanted: Wanted) {
		const asked = branchId;
		const askedOn = visit;
		const listedThen = onTheList;
		const choice = nextInOrder();
		const moment = thisMoment();
		const sayElsewhere = amountElsewhere();
		/** The recipe is on the list, and the list is being asked. */
		let listAsked = false;
		try {
			const read = await kamosu.getRecipe({ branch_id: asked, wanted_yield: wanted });
			// A later choice for this recipe answered first, and stands.
			if ((newestAnswered.get(asked) ?? 0) > choice) return;
			newestAnswered.set(asked, choice);
			if (askedOn === visit) {
				putAt(read, wanted, moment);
				choicesShown += 1;
				howMuchFailed = undefined;
				listRefusal = undefined;
				workOutCorrected(read);
			}
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			// Said where it was asked, and not on the next recipe (#930), nor over a
			// later choice the page is already at (#950).
			if (askedOn === visit && (newestAnswered.get(asked) ?? 0) < choice) howMuchFailed = 'chosen';
			return;
		}
		try {
			// `onTheList` is about the recipe the page is on now, so once that is
			// another, what counts is what was known when the amount was chosen.
			const known = () => (askedOn === visit ? onTheList : listedThen);
			// It may be going on the list as this is read, or have gone since (#964).
			if (!known() && !(await onTheListSince(asked, askedOn))) {
				// A list that had not answered yet is asked.
				const listed =
					known() ??
					(await kamosu.getShoppingList({})).chosen.some((entry) => entry.branch_id === asked);
				if (!listed) return;
			}
			listAsked = true;
			// One set since, on the list or on this recipe opened again, stands
			// (#951), and a planned meal sent since is added to this one (#964).
			await setUnlessNewer(asked, choice, wanted, (shopping_yield, beside) => {
				// A later choice here may have been read meanwhile, and sends its own.
				if (newestAnswered.get(asked) !== choice) return;
				// The recipe was opened again meanwhile, at what the list held, so the
				// page moves with the list. A planned amount is the Plan's to say (#486).
				if (askedOn !== visit && asked === branchId && openAt === undefined) {
					named = shopping_yield;
					choicesShown += 1;
					reread += 1;
				}
				return kamosu.setShoppingYield({ branch_id: asked, shopping_yield, ...beside });
			});
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			// A list that could not be read may not hold the recipe, and a later
			// amount, chosen here or set on the list, says for itself (#993).
			if (!listAsked || (await overtakenSince(asked, choice))) return;
			if (newestAnswered.get(asked) !== choice) return;
			// Taken off on another device: the button offers to put it on again.
			if (error.kind === 'not_found') {
				if (askedOn === visit) onTheList = false;
				return;
			}
			if (!sayElsewhere(m.unsaid_amount, error.message)) listRefusal = error.message;
		}
	}

	/**
	 * Read the page at an amount nobody pressed: the Shopping List's, or its own
	 * once more after a correction. **An amount the cook chose stands over it**
	 * (#950): where one has landed since this was asked, this changes nothing,
	 * whichever answers last. The list is told nothing.
	 */
	async function readAt(wanted: Wanted) {
		const askedOn = visit;
		const shownThen = choicesShown;
		const overtaken = () => askedOn !== visit || choicesShown !== shownThen;
		const moment = thisMoment();
		try {
			const read = await kamosu.getRecipe({ branch_id: branchId, wanted_yield: wanted });
			if (overtaken()) return;
			putAt(read, wanted, moment);
			if (howMuchFailed === 'read') howMuchFailed = undefined;
			workOutCorrected(read);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (!overtaken()) howMuchFailed ??= 'read';
		}
	}

	/** Show the recipe as it was read at an amount, asked for at this moment. */
	function putAt(read: GetRecipeOutput, wanted: Wanted, moment: Moment) {
		recipe = read;
		readAs = { asked: howAsked(read, moment), at: wanted };
		named = wanted;
	}

	/**
	 * Where a line was corrected after the recipe on screen was asked for, its
	 * amount for the servings named is worked out only by another read (#962).
	 * The correction stands meanwhile, and where that read fails. Not over a
	 * copy the phone kept: Kamosu was not reached, and it would be the same one.
	 */
	function workOutCorrected(read: GetRecipeOutput) {
		if (named === undefined || answeredByThePhone(read)) return;
		if (fixes.lacksCorrection(readAs.asked)) void readAt(named);
	}

	/** Counts the chosen amounts the page was put at, so its own reads step back. */
	let choicesShown = 0;
	/** The newest amount to have answered for each recipe, by its place in the order. */
	const newestAnswered = new Map<string, number>();

	// ---- on the phone (#76) ---------------------------------------------

	const phone = onThePhone(
		() => branchId,
		() => (reread += 1),
		() => readHere && thread === undefined,
	);

	/** Which Branch Home has been told was opened: once per visit, not per read. */
	let notedOpening: string | undefined;

	/**
	 * **What the last save did belongs to the recipe it was done on.** This
	 * screen is reused across `/recipes/A` → `/recipes/B` rather than remade,
	 * so without this the banner follows you to a recipe you never wrote on —
	 * which for the stale *saved* line is noise, and for #87's *a line could
	 * not be marked* is an alert about a defect that is not there.
	 */
	let saidFor: string | undefined;
	/**
	 * Another each time a recipe is opened here, the same one again included, and
	 * its place among the amounts chosen before and since (`listed-amounts.ts`).
	 */
	let visit = 0;
	$effect(() => {
		if (saidFor !== branchId) {
			const last = saidFor;
			saidFor = branchId;
			visit = nextInOrder();
			untrack(() => {
				wrote = undefined;
				if (copiedAwayFrom === last && !writing) copiedAwayFrom = undefined;
				named = undefined;
				// A draft belongs to the recipe it was opened on (#549). The
				// browser's Back button lands here too, and a writing screen
				// left open would save A's words as a Version of B.
				closeWriting();
				// A corrector left open holds the last recipe's Reading (#559).
				fixes.close();
				// Nothing opened on the last recipe is open on this one (#972).
				unfold.closeAll();
				photographs.closeAll();
				// The comparison was the last version's. Walking along the strip
				// to your own must not carry its marks, or anything taken from
				// it, onto a page that has nothing to compare (#131).
				divergence = undefined;
				divergent.reset();
				passing.gone();
				choosingHowMuch = false;
				howMuchFailed = undefined;
				listRefusal = undefined;
				// A sheet asked for on the last recipe would act on this one (#935).
				more = false;
				renaming = false;
				sayingLanguage = false;
				// Whether the last recipe was on the list says nothing of this
				// one, and Add waits until this one's read says (#834).
				onTheList = undefined;
				// A Sheet being set was the last recipe's, and stops being
				// waited on (#117); a Sheet ready to share was that recipe's
				// too (#149).
				paper.leave();
			});
		}
	});

	$effect(() => {
		// Read again when a Promotion has just put a Version on this Branch, so
		// the recipe below the band becomes the recipe that was cooked (#58).
		void reread;
		const asked = branchId;
		let current = true;
		void (async () => {
			try {
				// At the amount already named here, so a Promotion or a Component
				// re-read does not quietly put the page back to the recipe as
				// written underneath somebody doing the errands (#109).
				// A planned recipe opens at its planned Yield (#486), which the
				// Plan's link names as the cooking's does (`toSearch`).
				const namedThen = untrack(() => named);
				const at = namedThen ?? untrack(() => openAt);
				/** Read as written in place of `at`, with no network. */
				let fellBack = false;
				let moment = thisMoment();
				const read = await kamosu
					.getRecipe(
						at === undefined ? { branch_id: branchId } : { branch_id: branchId, wanted_yield: at },
					)
					.catch((error: unknown) => {
						// With no network the phone holds the recipe as written, as
						// it was read unasked. Asked as written, that is the same
						// text. Asked at an amount, as the Plan's link asks (#838),
						// the page opens as written and says scaling needs Kamosu,
						// as it does when the Shopping List's amount cannot be read.
						if (at !== undefined && error instanceof OperationError && !error.reached) {
							fellBack = true;
							moment = thisMoment();
							return kamosu.getRecipe({ branch_id: branchId });
						}
						throw error;
					});
				if (!current) return;
				// The page was put at another amount while this was read, so it is
				// read again at that one (#950).
				if (untrack(() => named) !== namedThen) {
					reread += 1;
					return;
				}
				recipe = read;
				readAs = { asked: howAsked(read, moment), at: fellBack ? undefined : at };
				readFor = asked;
				failedFor = undefined;
				if (thread?.lineage_id !== read.lineage_id) thread = undefined;
				// The page says scaling needs Kamosu only while it could not be
				// read at the amount asked for (#838). Read as written in its
				// place, it is not at that amount, so the amount is not named
				// and the page's next read asks for it again. As written was
				// what was asked, so it is named whichever way it was read.
				if (at !== undefined && at !== null) howMuchFailed = fellBack ? 'read' : undefined;
				if (at !== undefined && (!fellBack || at === null) && untrack(() => named) === undefined)
					named = at;
				workOutCorrected(read);

				// Home's *recently opened* shelf, and the whole of what feeds it
				// (#64, ADR 0027). It is a separate Operation rather than
				// something `get_recipe` does on the side, because `get_recipe`
				// must stay a read: a read-only Access Key may read every recipe,
				// and making the reading itself a write would lock it out of the
				// library.
				//
				// Nothing waits on it and nothing is shown if it fails. It is one
				// timestamp that never travels and costs nothing if lost, so it
				// may never be the reason a cook cannot read a recipe — a
				// read-only Key is refused here every time, and reads on.
				if (notedOpening !== branchId) {
					notedOpening = branchId;
					void kamosu.noteRecipeOpened({ branch_id: branchId }).catch(() => {});
					// What it would put on a Shopping List, read once so the list
					// can be worked out on the phone with no network (#77). The
					// library fill reads it too; this covers a recipe written since.
					void kamosu.shoppingBasis({ branch_id: branchId }).catch(() => {});
				}

				void kamosu
					.getShoppingList({})
					.then((list) => {
						if (!current) return;
						const entry = list.chosen.find((each) => each.branch_id === branchId);
						onTheList = entry !== undefined;
						// On the list, so the page opens at the list's amount (#109) —
						// as written included, where an open cooking would otherwise
						// have scaled the page to its own.
						const onScreen = read.versions.at(-1)?.scaled_to ?? null;
						const listed = entry ? sendable(entry.shopping_yield, entry.written_yield) : null;
						// Never over a planned amount the page could not be read at
						// (#838): the Plan's amount is the one asked for.
						if (entry && !fellBack && untrack(() => named) === undefined && !same(listed, onScreen))
							void readAt(listed);
					})
					.catch(() => {});

				// Any Branch of the Lineage answers the same Thread, so this is how
				// the screen learns the other versions of the recipe exist at all.
				// Read on its own, so a refusal costs what the Thread holds and
				// never the recipe (#936).
				const answered = await kamosu
					.getThread({ branch_id: branchId })
					.catch(undefinedWhereRefused);
				if (!current) return;
				thread = answered;
				// **Marks compare against your own.** On your own version there is
				// nothing to mark; on any other the rows are read with yours as
				// `mine`, and the page draws `theirs`. With none of your own there
				// is nothing to compare against at all. A comparison read earlier
				// goes: its words are drawn in place of the recipe's own.
				if (!yoursId || yoursId === branchId) {
					divergence = undefined;
					return;
				}

				// Read on its own too. Whatever the Core declines to pair, the cook
				// is still holding a recipe they can read and cook from.
				const momentCompared = thisMoment();
				const compared = await compareWithYours(yoursId, branchId).catch(undefinedWhereRefused);
				// The page draws the comparison's words in place of the recipe's
				// own, so one that answers after the page moved on would lay the
				// last recipe over this one, edit screen included (#926).
				if (!current) return;
				divergence = compared;
				if (compared) {
					comparedAs = howAsked(compared, momentCompared);
					divergent.side = 'theirs';
				}
			} catch (error) {
				if (!(error instanceof OperationError)) throw error;
				if (!current) return;
				failedFor = asked;
				// They go with the page, and must not rise again when that is back.
				more = false;
				renaming = false;
				sayingLanguage = false;
				if (fixes.open) fixes.open.picking = false;
			}
		})();
		return () => {
			current = false;
		};
	});

	// ---- where you are standing ------------------------------------------

	const here = $derived(divergent.side === 'mine' ? divergence?.mine : divergence?.theirs);
	/**
	 * Whose the other version is — `divergence.theirs`, named plainly for the
	 * marks' own sentences ("not Hélène’s"). Reading their recipe does not
	 * make you them, so a Ghost is described in terms of them from either side.
	 */
	const otherKitchen = $derived(divergence ? branchPlainName(divergence.theirs) : '');

	const content = $derived(here?.content ?? recipe?.versions.at(-1)?.content);
	/**
	 * The recipe the tab names (#224): the one on screen, and never the last
	 * one's where this one could not be read (#937). A recipe that was read,
	 * and cannot be any more, keeps its own name there.
	 */
	const tabTitle = $derived(readHere || failedFor === undefined ? content?.title : undefined);
	/** The Yield's noun for one and for many, for the head the page reads (#705). */
	const yieldNouns = $derived(recipe?.versions.at(-1)?.yield_nouns);

	/**
	 * What the edit screen opens on while the page is being written on, and
	 * nothing while it is read. Words given back need no read of the recipe:
	 * they come with the recipe they were written on (#945).
	 */
	const editing = $derived.by((): OpenedOn | undefined => {
		if (!writing) return undefined;
		if (heldDraft)
			return {
				...heldDraft.openedOn,
				whose: readHere && recipe ? recipe : heldDraft.openedOn.whose,
			};
		if (!readHere || !recipe || !content) return undefined;
		const head = recipe.versions.at(-1);
		const opensOn = { lineageId: recipe.lineage_id, whose: recipe, translatingInto };
		if (startedAgain) {
			const { mine, cooking } = startedAgain;
			return {
				...opensOn,
				baseVersionId: mine.head_version_id,
				content: mine.content,
				components: mine.components,
				cooking,
			};
		}
		const onScreen = {
			...opensOn,
			baseVersionId: here?.head_version_id ?? recipe.head_version_id,
			components: here?.components ?? head?.components ?? [],
		};
		if (pastedDraft)
			return {
				...onScreen,
				content: {
					...content,
					title: pastedDraft.title ?? content.title,
					note: pastedDraft.note ?? content.note,
					source: pastedDraft.source ?? content.source,
					ingredients: pastedDraft.ingredients,
					steps: pastedDraft.steps.map((step) => ({ ...step, photo: null })),
				},
				cooking: undefined,
			};
		return {
			...onScreen,
			content,
			cooking: here && here.head_version_id !== recipe.head_version_id ? undefined : head?.cooking,
		};
	});

	// After the effect that closes the last recipe's edit screen, so these words
	// are not dropped with it.
	$effect(() => {
		if (writing) return;
		const draft = takeDraft(branchId);
		if (!draft) return;
		heldDraft = draft;
		writing = true;
	});

	// ---- an agent's Job on it (#277) --------------------------------------
	//
	// Read with the recipe, and again each time the recipe is: an agent's Job
	// waits, is read and ends without this page doing anything. The tracker
	// reads the Job itself while it shows, and says when it ends, which reads
	// the recipe again so the page is the recipe as it now is. A Job that
	// ended stays named here until another recipe opens, so a tracker that was
	// just stopped goes on saying so; it draws nothing for a Job that ended
	// any other way.

	let agentJob = $state<GetRecipeJobOutput['job']>(null);
	let agentJobFor: string | undefined;
	$effect(() => {
		void reread;
		const asked = branchId;
		let current = true;
		// Another recipe opened: the last one's Job is not this one's.
		if (agentJobFor !== asked) agentJob = null;
		kamosu
			.getRecipeJob({ branch_id: asked })
			.then((read) => {
				if (!current) return;
				if (read.job || agentJobFor !== asked) agentJob = read.job;
				agentJobFor = asked;
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				// Out of reach: say nothing about a Job rather than something old.
				if (current) agentJob = null;
			});
		return () => {
			current = false;
		};
	});

	/**
	 * A reading again that ended while the page watched it, with when (#279):
	 * the line above Cook this that leads to its Import Report. Gone when
	 * another recipe opens; afterwards the Report is under Brought in.
	 */
	let readAgainEnded = $state<{ jobId: string; at: string; matched: boolean } | null>(null);
	let readAgainFor: string | undefined;
	$effect(() => {
		if (readAgainFor !== branchId) readAgainEnded = null;
		readAgainFor = branchId;
	});
	/** The Job named above once it has ended: it stays named, and stands no more. */
	let endedJob = $state<string | undefined>(undefined);
	const jobStands = $derived(agentJob !== null && agentJob.id !== endedJob);
	function agentEnded(
		jobId: string,
		status: GetJobOutput['status'],
		readingAgain: boolean,
		at: string,
		matched: boolean,
	) {
		endedJob = jobId;
		if (status === 'completed' && readingAgain) readAgainEnded = { jobId, at, matched };
		reread += 1;
	}
	const readings = $derived(here?.readings ?? recipe?.versions.at(-1)?.readings ?? []);
	/**
	 * The one subordinate line the Core worked out for THIS reader — scaling and
	 * conversion in a single slot (#49). Computed there rather than here on
	 * purpose: an agent at the MCP door gets the same answer this screen shows,
	 * and the arithmetic lives in one place beneath both Doors.
	 */
	const measured = $derived(
		here?.measured ?? recipe?.versions.at(-1)?.measured ?? { ingredients: [], steps: [] },
	);
	/**
	 * The Components of the recipe you are standing in, unfolded by the Core
	 * (#50, ADR 0008) — flat, depth first, each carrying the `path` of line
	 * indexes that reaches it. Both sides of a Divergence carry their own, so a
	 * dough unfolds whichever recipe you are standing in.
	 */
	const components = $derived(here?.components ?? recipe?.versions.at(-1)?.components ?? []);
	/**
	 * What this page's amounts are scaled to, in the Core's own word for it, or
	 * null where they are as written (#109). Not while a Divergence is shown:
	 * both sides come from `divergence`, which scales to an open cooking and
	 * takes no named amount, so the scaler is not offered there at all.
	 * `?? null`: a recipe the phone kept before #109 has no `scaled_to`.
	 */
	const pageScaledTo = $derived(divergence ? null : (recipe?.versions.at(-1)?.scaled_to ?? null));

	// A line corrected since the Core unfolded it is worked out afresh by the read
	// that follows. Until then what it unfolds into is for the old amount, or is
	// another recipe, so the line stands alone (#962).
	const unfold = unfolding({
		branchId: () => shownId,
		lines: () => content?.ingredients ?? [],
		components: () => components.filter(({ path }) => !fixes.laidOn(path[0]!)),
		marked: (index) =>
			divergent.showing &&
			divergence !== undefined &&
			isMarked(divergence.ingredients, divergent.side, index),
	});

	/**
	 * The Step whose photograph is open. Two Steps may read the same, so a Step
	 * is known by its photograph too.
	 */
	const photographs = openLines({
		oneAtATime: true,
		branchId: () => shownId,
		lines: () =>
			(content?.steps ?? []).map(({ kind, text, photo }) => ({
				kind,
				text: `${text.trim()} ${photo}`,
			})),
	});

	// ---- correcting a Reading --------------------------------------------

	/** How the lines on screen were asked of Kamosu: the comparison's, or the recipe's. */
	const shownAsked = $derived(here ? comparedAs : readAs.asked);
	const fixes = corrections({
		branchId: () => shownId,
		asked: () => shownAsked,
		// A comparison takes no named amount: both sides follow a cooking.
		atCookingAmount: () => here !== undefined || readAs.at === undefined,
		// The comparison is read after the recipe, and its lines are the ones on
		// screen, so it is their Version and not the newest read (#960).
		versionId: () => here?.head_version_id ?? recipe?.head_version_id,
		lines: () => content?.ingredients ?? [],
		readings: () => readings,
		measured: () => measured,
	});

	/**
	 * A Reading may be corrected on any version you may see, somebody else's
	 * included: correcting what Kamosu read of a line mints no Version, and
	 * #131 put it with cooking and the shopping list, on the *may see* side
	 * of ADR 0041 (answer 7 on the issue). The Core checks the same thing.
	 *
	 * This is the whole of the rule. A marked row reaches the corrector too,
	 * through a second target inside its unfolded panel rather than through its
	 * own tap — see `MarkedRow`'s `onFixReading`.
	 *
	 * Only once what is on screen is the recipe `branchId` names: walking to
	 * another leaves the last one up until it answers, and a corrector opened
	 * on its line would send that line's Reading as a correction of the new
	 * recipe (#559), as an Edit opened then would have saved its words (#549).
	 */
	const correctable = $derived(readHere);

	function corrected(box: OpenCorrector, answer: SetReadingOutput) {
		// The page that saved it is gone, and one opened since may have been read
		// before it was saved.
		if (!pageHere()) {
			answeredLate += 1;
			return;
		}
		const index = fixes.lay(box, answer);
		if (box.openedOn.branchId !== branchId) return;

		// **A correction on a line that is, or was, a Component re-reads the
		// recipe** (#87). Everything else a correction changes is laid over the
		// Readings — but a Component is not a Reading on this page, it is the
		// Core's unfolding of one, and every part of that is worked out on the
		// server from the Reading that just changed: which recipe it names, how
		// much of it is wanted, and the inner recipe's own lines already scaled
		// by that share (ADR 0008).
		//
		// So the pointer is not the only thing worth refetching for. Correcting
		// `500 g` to `250 g` on a dough leaves the pointer alone and halves the
		// share, and the row does not unfold until it is read (#962).
		//
		// An ordinary line's correction still refetches nothing: there is
		// nothing on screen for it that the overlay does not already hold. Only
		// what was read while it was on its way may hold a newer one, made
		// elsewhere, and nothing here can tell: that is asked again (#962).
		const wasComponent = components.some(({ path }) => path.length === 1 && path[0] === index);
		const isNowComponent = (answer.reading?.lineage_id ?? null) !== null;
		const readSinceSent = askedSince(shownAsked, box.sentAt);
		if (wasComponent || isNowComponent || (named === undefined && readSinceSent)) {
			reread += 1;
		} else if (named !== undefined) {
			// `set_reading` words the corrected line at the amount a cooking is
			// at, and knows nothing of this page's: read it again at this one.
			void readAt(named);
		}
	}
</script>

<!--
	The Source line, wherever it is set (#152, choice A of
	25 September 2026). Where the Source has a web link, the line itself is the
	link: the same place, size and colour, with an underline and a ↗ so it does
	not lean on colour alone, which on the wash it could not. It opens outside
	Kamosu, and an installed app on iOS shows it in a Safari view with Done.
	Without a link, or with one that is not a web address, it is the plain line
	it always was.
-->
{#snippet sourceLine(source: NonNullable<GetRecipeOutput['versions'][number]['content']['source']>)}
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

<!--
	What stands on the hero on THIS screen: the Source, where a photograph is
	carrying it, and the title. On a Cover the Source cannot clear the
	contrast bar at 10.5px, so it is set on paper beneath the hero instead
	(#81) — which is why this snippet asks whether there is a photograph and
	the one on the writing screen does not.
-->
{#snippet titleOnHero()}
	{#if content?.main_photo && content.source}
		<p class="text-read font-medium text-on-accent">
			{@render sourceLine(content.source)}
		</p>
	{/if}
	<h1 class="mt-1 font-display text-title font-semibold text-on-accent">
		{content?.title}
	</h1>
{/snippet}

<!--
	Writing (#83). The page becomes writable in place, which is why this is a
	swap on the same route and not a screen of its own: that was chosen
	over a separate compose screen, and a `/recipes/<id>/edit` route would be
	the rejected option wearing the chosen one's name. `Writing.svelte` holds
	why the shape is what it is.
-->
{#if editing}
	{#key startedAgain ?? heldDraft}
		<Writing
			{branchId}
			{...editing}
			held={heldDraft}
			again={startedAgain !== undefined}
			onStartAgain={startAgain}
			onCancel={closeWriting}
			onSaved={(landed, stillHere) => {
				// Closed already, another edit may be open in its place (#946).
				if (stillHere) closeWriting();
				// This page is gone too, and says nothing any more (#945). Nor does it
				// of a translation, which opens as a recipe of its own.
				const onItsOwn = landed.branch_id !== branchId && !landed.copied;
				if (!pageHere() || onItsOwn) saySavedInPart(landed);
				// A Copy's own page says it.
				else if (landed.branch_id === branchId) passing.said(() => saySavedInPart(landed));
				afterSave(landed, stillHere);
			}}
		/>
	{/key}
{:else}
	<div
		class="mx-auto pb-tabbar {divergence ? 'max-w-2xl' : 'recipe-page'}"
		data-side={divergent.side}
		data-whose={recipe && !recipe.writes ? 'theirs' : 'mine'}
	>
		{#if failed}
			<p class="px-gutter py-6 text-body text-support" role="alert">{m.recipe_failed()}</p>
		{:else if !content || failedFor !== undefined}
			<p class="px-gutter py-6 text-body text-ink-2">{m.loading()}</p>
		{:else}
			{#if versions.length > 1}
				<VersionStrip
					{versions}
					current={branchId}
					yours={yoursId}
					compared={divergence ? { unshared: divergent.unshared, with: otherKitchen } : undefined}
					marks={divergent.marks}
					toggleMarks={divergent.toggleMarks}
				/>
			{/if}

			<!--
			What leads the recipe: its Main Photo, or — for the roughly one
			recipe in three that has none — its Cover (#46). A Cover is not a
			placeholder for a missing picture; it is what a recipe without one
			wears. That it is one of these two things is #46's; that the title
			stands on whichever it is, is #81's.
		-->
			{#if recipe}
				<Hero
					lineageId={recipe.lineage_id}
					title={content.title}
					photo={content.main_photo}
					over={titleOnHero}
					back={parentOf(`/recipes/${branchId}`)}
				/>
				<!-- Just added from a web page: said here, under the photograph, with Undo
				     (#650). Only on that recipe, so walking on to another one (a
				     translation, a variation) takes the notice and its Undo with it,
				     and one just added is not undone before it is there to see (#935). -->
				{#if readHere}
					<JustAdded {branchId} title={content.title} mayLeave={mayLeaveDeleted} />
				{/if}
			{/if}

			<!--
			On a Cover the hero carries the title alone: kinari over the pasta
			shape measures 3.9:1, which the title clears at large-text's 3:1 and
			10.5px text does not (the title is 25px since #88, still large text
			at weight 600, so this is unchanged). So the Source is set here instead, on paper.
		-->
			<!--
			A named version's name, under its title (#131, screen choice 3): a
			variation, or a Branch named when two Cookbooks joined. On paper
			rather than on the hero, for the contrast reason above.
		-->
			{#if recipe?.name}
				<p class="px-gutter pt-3 font-display text-list-title font-semibold text-ink">
					{recipe.name}
				</p>
			{/if}
			{#if content.source && !content.main_photo}
				<p class="px-gutter pt-3 text-read font-medium text-ink-2">
					{@render sourceLine(content.source)}
				</p>
			{/if}
			{#if divergent.markOf('source')}
				<p class="px-gutter pt-2 text-read text-accent">{divergent.markOf('source')}</p>
			{/if}
			{#if divergent.markOf('title')}
				<p class="px-gutter pt-2 text-read text-accent">{divergent.markOf('title')}</p>
			{/if}

			<!--
			What this recipe says about its Language, and nothing at all on the
			ordinary recipe that has nothing to say (#106, ADR 0006). The
			choice of 22 September 2026; `Language.svelte` holds the reasoning
			and the rule that an empty state here would undo it.

			NOT DRAWN WHEN YOU HAVE CROSSED TO THE OTHER BRANCH, for the reason
			the Tags row is not. `recipe.language` and `recipe.translation` are
			THIS Branch's, and a Divergence does not carry theirs — so standing
			in their recipe under a line describing yours would say something
			false about which recipe you are reading.
		-->
			{#if recipe}
				<Language
					language={recipe.language}
					translation={recipe.translation}
					others={family.others}
				/>
			{/if}

			<MetaStrip {content} />
			{#each ['prep_time_minutes', 'cook_time_minutes', 'yield'] as const as name (name)}
				{#if divergent.markOf(name)}
					<p class="mt-1 px-gutter text-read text-accent">{divergent.markOf(name)}</p>
				{/if}
			{/each}

			<!--
			Into the cooking screen (#61, ADR 0011), alone, directly under the
			servings (#220, 10 October 2026). It stood at the foot of the page
			among the other acts, five screens down on a phone, and it is the
			one act a cook opened the page for; every other act, Edit included,
			is in the grid at the foot. A link rather than a button that starts
			something: opening the screen IS starting the Attempt, and one
			already In Progress is handed back rather than doubled — so there is
			nothing here to press twice by mistake.
		-->
			{#if agentJob && readHere}
				{@const jobId = agentJob.id}
				{#key jobId}
					<AgentWork
						{jobId}
						mine={agentJob.yours}
						recipe={{ branchId, title: content.title }}
						ended={(status, readingAgain, at, matched) =>
							agentEnded(jobId, status, readingAgain, at, matched)}
					/>
				{/key}
			{/if}
			{#if readAgainEnded}
				<p
					class="mx-gutter mt-4 border-l-3 border-accent bg-card px-3 py-2 text-read"
					role="status"
				>
					{readAgainEnded.matched
						? m.read_again_matched({ time: aTime(readAgainEnded.at) })
						: m.read_again_done({ time: aTime(readAgainEnded.at) })}
					<a href="/imports/{readAgainEnded.jobId}" class="text-accent underline"
						>{m.read_again_done_link()}</a
					>
				</p>
			{/if}

			<!--
				Start cooking, the one main button, and under it the four acts a
				cook reaches for: option A of the prototype chosen on 20 November
				2026 (#649, `en-short-A-phone.html`), replacing Cook this and Plan
				this side by side (#486) and the grid of acts at the foot (#220).
			-->
			<div class="mx-gutter mt-4">
				<a href="/cook/{shownId}{toSearch(pageScaledTo)}" class="main-button w-full">
					{m.recipe_cook_this()}
				</a>
			</div>
			{#key branchId}
				<RecipeActs
					branchId={shownId}
					plans={readHere && recipe
						? {
								branchId: recipe.branch_id,
								title: content.title,
								written: content.yield,
								nouns: yieldNouns,
							}
						: null}
					scaledTo={sendable(pageScaledTo, content.yield)}
					openedAt={() => visit}
					{onTheList}
					onListed={(of, on) => {
						if (of !== branchId) return;
						onTheList = on;
						// Put on, it is on at the amount on screen.
						listRefusal = undefined;
					}}
					onMore={() => (more = true)}
				/>
			{/key}
			<PrintStatus sheet={paper} />
			<!--
				What a save just did, and the Language offer that rides on it (#106),
				said under the acts since #649, where the cook is looking once Edit
				or Translate in More has closed (U12). They stood at the foot of the
				page, under the grid of acts that opened them.
			-->
			{#if copiedInto?.branchId === branchId}
				<p class="mx-gutter mt-4 text-read text-accent" role="status">
					{copiedInto.varied
						? m.write_saved_varied({ name: copiedInto.varied })
						: m.write_saved_copied()}
				</p>
			{:else if copiedAwayFrom === branchId}
				<p class="mx-gutter mt-4 text-read text-accent" role="status">
					{m.cooked_promoted_copy()}
				</p>
			{:else if wrote?.nothingToCopy}
				<p class="mx-gutter mt-4 text-read text-accent" role="status">
					{m.write_saved_nothing_to_copy()}
				</p>
			{:else if wrote}
				<p class="mx-gutter mt-4 text-read text-accent" role="status">
					{m.write_saved()}{#if wrote.collapsed}&nbsp;{m.write_saved_collapsed()}{/if}
				</p>
			{/if}
			<!--
			The Version landed and a line naming another recipe did not take
			(#87). Said apart from the save rather than instead of it: the
			recipe IS saved, and a line that reads correctly but is not a
			Component is exactly the failure nobody would otherwise notice.
		-->
			{#if (wrote && !wrote.named) || (copiedInto?.branchId === branchId && !copiedInto.named)}
				<p class="mx-gutter mt-2 text-read text-support" role="alert">
					{m.write_components_failed()}
				</p>
			{/if}
			<!-- The same, for which lines a Step uses (#456). -->
			{#if (wrote && !wrote.stepped) || (copiedInto?.branchId === branchId && !copiedInto.stepped)}
				<p class="mx-gutter mt-2 text-read text-support" role="alert">
					{m.write_step_uses_failed()}
				</p>
			{/if}

			<!--
		The Language offer, put to the cook (#106, ADR 0006) — the half of
		that ADR the interface never kept. It lands HERE, under the save's
		own line, which is the choice of 22 September 2026 against a
		band at the top of the page: the offer arrives at the moment of
		saving, so it goes where the save already speaks.

		It belongs to one save. `language_offer` rides out on the save's
		answer and nothing stores it, so there is nothing to come back to —
		declining ends it, and `wrote` being cleared when the page moves to
		another recipe ends it too.
	-->
			{#if recipe && readHere && offeredLanguage}
				<LanguageOffer
					{branchId}
					title={content.title}
					filed={recipe.language}
					offered={offeredLanguage}
					onSaid={(landed) => void followCopy(landed.branch_id, nothingOpen())}
				/>
			{/if}

			<!--
			`nutrition` is deliberately absent from that loop. Its mark goes with
			the figure, at the foot of the Ingredients, because that is where
			#84 put the figure and a mark separated from the thing it
			marks is a sentence about nothing.
		-->

			{#if phone.onlyKept && phone.keptOn}
				<p class="mt-3 px-gutter text-read text-ink-2">
					{m.offline_kept_from({ date: aDate(phone.keptOn) })}
				</p>
			{/if}

			<!--
			One Ingredient Line, marked or not — the same row either way, because
			a list a cook shops from must keep one rhythm whether or not a second
			Branch happens to exist. `at` is the line's index into the written
			list, or -1 for a row with no line of its own to correct.
		-->
			{#snippet ingredientLine(text: string, at: number)}
				{@const readable = correctable && at >= 0}
				{@const component = unfold.at([], at)}
				{@const box = fixes.openOn(at)}
				<li class="flex gap-3 border-b border-rule py-3">
					<!--
					Matcha rather than indigo where the line names a recipe (#50). The
					token was reserved for exactly this. It has a job: every line on
					this page is already tappable, to correct its Reading, so
					tappability alone cannot say there is a recipe behind this one.
				-->
					<span
						class="ingredient-marker shrink-0 {component ? 'bg-support-2' : 'bg-accent'}"
						aria-hidden="true"
					></span>
					<div class="min-w-0 flex-1">
						{#if readable}
							<!--
								Tapped 48px tall (#649, U10), except over a line naming a recipe,
								whose second button sits right under it.
							-->
							<button
								type="button"
								class={['block w-full text-left', !component && 'tap-tall']}
								aria-expanded={fixes.correcting === at}
								onclick={() => fixes.toggle(at, component?.title)}
							>
								{@render written(text, at, Boolean(component))}
							</button>
						{:else}
							{@render written(text, at, Boolean(component))}
						{/if}
						{#if component}
							<ComponentLine
								{component}
								open={unfold.isOpen(at)}
								toggle={() => unfold.toggle(at)}
							/>
						{/if}
						{#if readable && box}
							<Correcting
								{box}
								reading={fixes.readingAt(at)}
								onDone={corrected}
								onCancel={fixes.close}
								elsewhere={lineElsewhere}
							/>
						{/if}
						{@render refused(fixes.refusedOn(at))}
						{#if component && unfold.isOpen(at)}
							<Unfolded {component} at={unfold.at} />
						{/if}
					</div>
				</li>
			{/snippet}

			<!-- What a refused save said, where no open box says it (#962). -->
			{#snippet refused(words: string | undefined)}
				{#if words}
					<p class="mt-2 text-read text-support" role="alert"><Refusal {words} /></p>
				{/if}
			{/snippet}

			<!--
			The written Line, and beneath it the one subordinate line — smaller,
			quieter, and simply absent where there is nothing to say. Nothing here
			says whether it is a conversion or an echo, and nothing says whether
			Kamosu read the line at all (ADR 0002).

			A COMPONENT'S SLOT IS FILLED BY `ComponentLine` INSTEAD, outside this
			snippet — it is a target, and this one is rendered inside the button
			that opens the corrector.
		-->
			{#snippet written(text: string, at: number, isComponent: boolean)}
				<span class="block text-line">{text}</span>
				{@const beneath = isComponent ? '' : fixes.beneathLine(at)}
				{#if !isComponent && pageScaledTo && at >= 0 && !measured.ingredients[at] && !(fixes.laidOn(at) && beneath) && (fixes.readingAt(at)?.amount || measured.not_scaled?.[at])}
					<!--
						Asked for another amount, and this line has one Kamosu could not
						scale (#109), read or not: a number it could not read says so
						too (#839). A line with no number has nothing to scale, so it
						says nothing (#680). A correction this read lacks was never tried
						at this amount, and stands as it was typed (#962).
					-->
					<span class="block text-read text-ink-2">{m.how_much_not_scaled()}</span>
				{:else if beneath}
					<span class="block text-read text-ink-2">{beneath}</span>
				{/if}
			{/snippet}

			<!--
			A Step's words, with what the Core added for this reader: its oven in
			the other system, on the conventional ladder, and each amount converted
			and scaled, each drawn straight after what it converts (#150, ADR 0016).
			Additions BESIDE the sentence, never written into it — a Step's truth is
			its text — and absent from most steps, which need none.
		-->
			{#snippet stepWithAdditions(text: string, at: number)}
				<p class="text-body">
					<StepWords
						{text}
						conversions={(at >= 0 ? measured.steps[at] : null) ?? []}
						readingClass="text-read text-ink-2"
					/>
				</p>
			{/snippet}

			<!--
			A Step's photograph, where it has one (#110): a small square at the end
			of the row, which opens the picture across the screen. Chosen
			(R2) over a full-width picture beneath the words, which pulled
			the Method apart; `StepPhoto` holds the rest.
		-->
			{#snippet stepPhoto(photo: string | null | undefined, n: number | null, at: number)}
				{#if photo && n !== null}
					<StepPhoto
						photograph={photo}
						number={n}
						bind:open={() => photographs.isOpen(at), (open) => photographs.set(at, open)}
						shapeClass="h-[var(--photo-thumb)] w-[var(--photo-thumb)]"
					/>
				{/if}
			{/snippet}

			<!-- A heading read against another recipe. One moved word for word says
			     where the other has it, as a line does (#337). -->
			{#snippet dividedSection(
				row: Row,
				line: { text: string } | null,
				moved: ReturnType<typeof elsewhere>,
			)}
				<li class="border-b border-rule py-4 pb-1">
					<h3 class="font-display text-label text-ink-2 uppercase">{line?.text}</h3>
					{#if moved}
						<p class="mt-1 text-label text-accent uppercase">
							{between(otherKitchen).caption(
								see(row, divergent.side, moved),
								divergent.side,
								undefined,
							)}
						</p>
					{/if}
				</li>
			{/snippet}

			<!--
			TWO COLUMNS WHERE THE WINDOW IS ROOMY (#198, ADR 0044): the Ingredients
			on the left in two fifths, the Method on the right in three, and the
			Ingredients staying in view while the Method scrolls. This was
			chosen on 5 October 2026 over two even halves that both scroll away, and
			over a narrower Ingredients column beside the photograph. Everywhere
			else, a phone and an upright tablet included, these are plain boxes
			and the page is the one column it was.

			The part that stays is a box INSIDE the left column, and the column
			is as tall as the Method. Making the column itself the part that
			stays held it for the whole page, and it rode over Related recipes,
			Cooked and the buttons; he found that on the iPad.

			NOT WHILE THE PAGE IS A DIVERGENCE. A recipe read against another
			Branch stays one column at reading width (#192, story 64): its marks
			and Ghosts are read down one list, and nobody chose a layout for
			them side by side.
		-->
			<div class={{ 'recipe-columns': !divergence }}>
				<div>
					<div class={{ 'stays-in-view': !divergence }}>
						<!-- Ingredients ------------------------------------------------------ -->
						<!--
							Headed by the shared `Section` (#632, U9), chosen for this page on
							20 November 2026 (#649). Where the Method follows in the one
							column, a jump to it stands at the heading's end (#649, P1).
						-->
						<Section heading={m.recipe_ingredients()} class="px-gutter">
							{#snippet aside()}
								{#if divergence || !room.roomy}
									<a
										href="#method"
										class="tap-out text-read font-medium text-accent underline underline-offset-4"
										aria-label={m.recipe_go_to_method()}>{m.recipe_method()}&nbsp;↓</a
									>
								{/if}
							{/snippet}
							{#if !divergence}
								<HowMuchRow
									written={content.yield}
									nouns={yieldNouns}
									scaledTo={pageScaledTo}
									bind:choosing={choosingHowMuch}
									waiting={!readHere}
									failed={howMuchFailed !== undefined}
									{listRefusal}
									onchoose={(chosen) => void chooseHowMuch(chosen)}
								/>
							{/if}
							<ul>
								{#if divergent.showing && divergence}
									{#each inOrder(divergence.ingredients, divergent.side) as { row, index } (rowKey('ingredients', index))}
										{@const key = rowKey('ingredients', index)}
										{@const own = divergent.side === 'mine' ? row.mine : row.theirs}
										{@const moved = elsewhere(divergence.ingredients, index, divergent.side)}
										{#if row.kind === 'section'}
											{@render dividedSection(row, own ?? row.mine ?? row.theirs, moved)}
										{:else if row.state === 'same'}
											{@render ingredientLine(own?.text ?? '', own?.index ?? -1)}
										{:else}
											<!--
							A CHANGED LINE THAT NAMES A RECIPE still says which one, in
							the same slot (#50). It does not unfold: a marked row is
							already carrying two Kitchens' words and a take-his offer,
							and a dough opened inside that is #55's question rather
							than this ticket's. The sentence is what stops the row
							going silent about what it is.
						-->
											{@const marked = own ? unfold.at([], own.index) : undefined}
											<MarkedRow
												{row}
												side={divergent.side}
												{otherKitchen}
												{moved}
												beneath={marked?.said ?? (own ? fixes.beneathLine(own.index) : '')}
												open={divergent.isOpen(key)}
												taken={divergent.taken.get(key)}
												onToggle={() => divergent.toggle(key)}
												onCarry={(what) => divergent.carry(key, what)}
												onFixReading={correctable && own
													? () => fixes.toggle(own.index, marked?.title)
													: undefined}
											/>
											{@const box = own ? fixes.openOn(own.index) : undefined}
											{#if correctable && own && box}
												<li class="border-b border-rule pb-3 pl-3">
													<Correcting
														{box}
														reading={fixes.readingAt(own.index)}
														onDone={corrected}
														onCancel={fixes.close}
														elsewhere={lineElsewhere}
													/>
												</li>
											{:else if own && fixes.refusedOn(own.index)}
												<li class="border-b border-rule pb-3 pl-3">
													{@render refused(fixes.refusedOn(own.index))}
												</li>
											{/if}
										{/if}
									{/each}
								{:else}
									{#each content.ingredients as item, index (index)}
										{#if item.kind === 'section'}
											<li class="border-b border-rule py-4 pb-1">
												<h3 class="font-display text-label text-ink-2 uppercase">{item.text}</h3>
											</li>
										{:else}
											{@render ingredientLine(item.text, index)}
										{/if}
									{/each}
								{/if}
							</ul>
							<!-- Apart from the corrector it is chosen for, which is drawn
						     afresh where its line moves (#960). -->
							{#if correctable && fixes.open?.picking}
								{@const box = fixes.open}
								<ComponentPicker
									line={box.line.text}
									onChoose={(chosen) => box.name(chosen)}
									onCancel={() => (box.picking = false)}
								/>
							{/if}
							<!-- Its line changed while the save was on its way, and took the
						     box with it (#960). -->
							{@render refused(fixes.refusedUnseen)}

							<!--
			THE NUTRITION FIGURE CLOSES THE LIST (#84). This was chosen on
			21 September 2026 against four treatments drawn on both surfaces —
			a fourth cell in the meta strip, a line directly under the strip,
			this, and a place beside the Source. The list is where what goes
			into the dish is already the subject, and the strip keeps the three
			cells #81 gave it rather than being squeezed to four on a phone.

			It always says what it counts: 308 on its own says nothing, and a
			serving and 100 g do not convert into each other without a weight
			the recipe does not carry (GLOSSARY.md, "Nutrition"). Most recipes
			carry no figure, and then there is nothing here at all — no dash, no
			placeholder and no zero, because zero would be a claim.
		-->
							{#if nutritionText(content.nutrition ?? null)}
								<p class="mt-3 text-read text-ink-2">
									{nutritionText(content.nutrition ?? null)}
								</p>
							{/if}
							{#if divergent.markOf('nutrition')}
								<p class="mt-1 text-read text-accent">{divergent.markOf('nutrition')}</p>
							{/if}
						</Section>
					</div>
				</div>
				<div>
					<!-- Method ----------------------------------------------------------- -->
					<Section heading={m.recipe_method()} id="method" class="scroll-mt-4 px-gutter">
						<ol>
							{#if divergent.showing && divergence}
								{#each stepRows(divergence.steps, divergent.side) as { row, index, number: n } (rowKey('steps', index))}
									{@const key = rowKey('steps', index)}
									{@const own = divergent.side === 'mine' ? row.mine : row.theirs}
									{@const moved = elsewhere(divergence.steps, index, divergent.side)}
									{#if row.kind === 'section'}
										{@render dividedSection(row, own ?? row.mine ?? row.theirs, moved)}
									{:else if row.state === 'same'}
										<li class="flex gap-3 border-b border-rule py-3">
											<span class="w-6 shrink-0 font-display text-line font-semibold text-accent"
												>{n}</span
											>
											<div class="min-w-0 flex-1">
												{@render stepWithAdditions(own?.text ?? '', own?.index ?? -1)}
											</div>
											{@render stepPhoto(
												own && content.steps[own.index]?.photo,
												n,
												own?.index ?? -1,
											)}
										</li>
									{:else}
										<MarkedRow
											{row}
											side={divergent.side}
											{otherKitchen}
											{moved}
											number={n}
											conversions={own ? (measured.steps[own.index] ?? []) : []}
											photo={own ? (content.steps[own.index]?.photo ?? null) : null}
											bind:photoOpen={
												() => own !== null && photographs.isOpen(own.index),
												(open) => own && photographs.set(own.index, open)
											}
											open={divergent.isOpen(key)}
											taken={divergent.taken.get(key)}
											onToggle={() => divergent.toggle(key)}
											onCarry={(what) => divergent.carry(key, what)}
										/>
									{/if}
								{/each}
							{:else}
								{@const numbers = stepNumbers(content.steps)}
								{@const keys = keysOf(content.steps)}
								{#each content.steps as item, index (keys[index])}
									{#if item.kind === 'section'}
										<li class="border-b border-rule py-4 pb-1">
											<h3 class="font-display text-label text-ink-2 uppercase">{item.text}</h3>
										</li>
									{:else}
										{@const n = numbers[index] ?? null}
										<li class="flex gap-3 border-b border-rule py-3">
											<span class="w-6 shrink-0 font-display text-line font-semibold text-accent">
												{n}
											</span>
											<div class="min-w-0 flex-1">
												{@render stepWithAdditions(item.text, index)}
											</div>
											{@render stepPhoto(item.photo, n, index)}
										</li>
									{/if}
								{/each}
							{/if}
						</ol>
					</Section>

					<!-- The annexe (#50): every Component's Steps, in the order the page met them. -->
					{#each unfold.annexes as component (component.path.join('.'))}
						<Annexe {component} />
					{/each}

					<!--
						The cook's note, under a heading of its own and without the bar the
						app's messages wear, so it is not read as one of them (#649, P14).
					-->
					{#if content.note}
						<Section heading={m.recipe_notes()} class="px-gutter">
							<p class="text-body whitespace-pre-wrap">{content.note}</p>
						</Section>
					{/if}
					{#if divergent.markOf('note')}
						<p class="mx-gutter mt-1 text-read text-accent">{divergent.markOf('note')}</p>
					{/if}
				</div>
			</div>

			<!--
			What follows the two columns goes back to the one column every other
			page is drawn in (#198). A button 1040 wide says no more than one 672
			wide, and a diary line that long is hard to read.
		-->
			<div class="roomy:mx-auto roomy:max-w-2xl">
				<!--
			What this recipe goes with (#105, #52). The choice of
			22 September 2026: the shelf's own cards, here between the Method and
			Cooked, and `RelatedRecipes.svelte` holds why.

			NOT DRAWN WHEN YOU HAVE CROSSED TO THE OTHER BRANCH, for the reason
			the Tags row is not. A Divergence does not mark Related Recipes
			(ADR 0019) and the `divergence` Operation carries none, so there is
			nothing of theirs to show, and showing yours beside their recipe
			would say something false about whose shelf the links are on.
		-->
				<!--
					What this Kitchen says about the dish (#104), after the method since
					#649, so the first screen reaches the Ingredients (P1). The row is
					drawn on every recipe, tagged or not, by choice, and `Tags.svelte`
					holds why.

					NOT DRAWN WHEN YOU HAVE CROSSED TO THE OTHER BRANCH. A Divergence
					does not mark tags (ADR 0019) and the `divergence` Operation
					therefore carries none, so there is nothing of theirs to show and
					showing yours beside their recipe would say something false about
					whose filing it is. Standing in your own Branch — which is every
					recipe that has no second Branch at all — the row is simply there.
				-->
				{#if recipe}
					<!-- Made again for each recipe: a sheet left open on the last one
					     holds that one's ticks, and would act on this one (#935). -->
					{#key recipe.branch_id}
						<Tags
							branchId={recipe.branch_id}
							title={content.title}
							leaving={!readHere}
							writes={recipe.writes}
							tags={recipe.tags}
						/>
						<RelatedRecipes
							branchId={recipe.branch_id}
							title={content.title}
							leaving={!readHere}
							writes={recipe.writes}
							related={recipe.related_recipes}
						/>
					{/key}
				{/if}

				{#if recipe}
					<Cooked cooked={recipe.cooked} branchId={recipe.branch_id}>
						{#if readHere}
							<MyPictures
								{branchId}
								pictures={pictures.list}
								onPromoted={(landed, stillHere) => {
									// Nothing to name: a promotion changes a photograph and
									// no Ingredient Line, so no Component is left behind.
									afterSave({ ...landed, named: true }, stillHere);
								}}
							/>
						{/if}
					</Cooked>
				{/if}

				{#if divergent.saved === 'yes'}
					<p class="mx-gutter mt-4 text-read text-accent" role="status">{m.divergence_saved()}</p>
				{/if}

				<!--
			Promotion (#58, ADR 0005). Above the acts because it is a question
			about the recipe you are standing in, and drawn at all only where a
			cooking departed from these words and nobody has decided about it yet.
			A recipe nobody cooked differently carries nothing here — which is
			every recipe, nearly always.
		-->
				{#if recipe && readHere}
					<Promotion
						{branchId}
						title={content.title}
						whose={recipe}
						{attempts}
						versions={recipe.versions}
						{keptOnCopy}
						promoted={(landed) => {
							// The kept words may have moved the lines, as a save's may.
							if (landed.branch_id === branchId) fixes.close();
							return followCopy(landed.branch_id, nothingOpen());
						}}
					/>
				{/if}

				<!--
			Reading the recipe again (#279): a panel of its own above the acts,
			drawn by `ReadAgain.svelte` only where the server says this Person
			may have it read again, and not while an agent's Job stands on it,
			which the card above Cook this already says.
		-->
				{#if recipe && readHere && !jobStands}
					<ReadAgain
						{branchId}
						title={content.title}
						asOf={reread}
						asked={(id) => {
							readAgainEnded = null;
							// The answer may be a Job a Co-author asked for a moment
							// earlier, so whose it is comes from the read that follows.
							agentJob = { id, status: 'queued', yours: false };
							reread += 1;
						}}
					/>
				{/if}
			</div>
		{/if}

		{#if divergence}
			<Carrying marking={divergent} {otherKitchen} />
		{/if}
	</div>
{/if}

<!--
	The sheet naming this version (#134). What landed is read back rather than
	patched in, so the chip and the line under the title say what the Core now
	holds.
-->
<!-- The tab, the history and a bookmark read the recipe's name (#224). -->
<svelte:head>
	<title>{tabTitle ? `${tabTitle} · ` : ''}{m.app_name()}</title>
</svelte:head>

<!-- The rarer acts, behind More (#649), and deleting's confirmation, which it asks for. -->
{#if more && recipe && readHere && failedFor === undefined}
	<MoreSheet
		branchId={recipe.branch_id}
		{paper}
		rename={offersRename ? renameLabel : undefined}
		deletes={recipe.writes}
		onEdit={() => (writing = true)}
		onTranslate={() => (sayingLanguage = true)}
		onPrint={() => void paper.print(branchId, divergence ? undefined : named)}
		onRename={() => (renaming = true)}
		onDelete={() => void deleter?.ask()}
		onClose={() => (more = false)}
	/>
{/if}
<!-- Gone with the recipe when a read of it fails, as it went with the page (#188),
     and when the page goes to another, which is not the one it names (#935). -->
{#if recipe?.writes && readHere && failedFor === undefined}
	<DeleteRecipe
		bind:this={deleter}
		{branchId}
		title={recipe.versions.at(-1)?.content.title ?? ''}
		cookings={recipe.cooked.count}
		mayLeave={mayLeaveDeleted}
	/>
{/if}

{#if renaming && recipe && readHere}
	<RenameSheet
		{branchId}
		name={recipe.name}
		title={renameLabel}
		recipeTitle={content?.title ?? ''}
		onRenamed={(stillHere) => {
			// Closed already, it may be open again with another name typed (#946).
			if (stillHere) renaming = false;
			readAgain();
		}}
		onClose={() => (renaming = false)}
	/>
{/if}

<!--
	The Language sheet (#106): what this recipe is written in, and the way into
	translating it. Raised over the page rather than a route, as `TagSheet` and
	`RelatedSheet` are — going to another screen and coming back loses the
	place you were standing in.
-->
{#if sayingLanguage && recipe && readHere}
	<LanguageSheet
		{branchId}
		title={content?.title ?? ''}
		language={recipe.language}
		inAFamily={family.inAFamily}
		taken={family.taken}
		onSaid={(landed, stillHere) => {
			if (stillHere) sayingLanguage = false;
			// Saying this about a recipe another Kitchen writes is a Copy like
			// any other change (ADR 0020), so the Version may have landed on a
			// new Branch and the page follows the recipe the cook now holds.
			void followCopy(landed.branch_id, stillHere);
		}}
		onTranslate={(into) => {
			sayingLanguage = false;
			// The writing screen opens on THIS recipe's words, which is what a
			// person replaces to translate it. It is the same screen as an
			// edit on purpose: a translation is a recipe.
			translatingInto = into;
			writing = true;
		}}
		onClose={() => (sayingLanguage = false)}
	/>
{/if}

<style>
	/* Whose recipe you are reading colours the page: indigo is yours, beni is
	   anybody else's (#131, screen choice 1). A variation of your own is
	   yours, although it is read against your main one as `theirs`, so the
	   colour follows who writes the page and not which side the marks take.
	   It is what lets the marking stay quiet on the lines themselves, and
	   `MarkedRow` reads `--whose` for its margin rule. */
	[data-whose='mine'] {
		--whose: var(--color-accent);
	}
	[data-whose='theirs'] {
		--whose: var(--color-support);
	}

	/* The wash under the title is `@utility wash` in ui/src/app.css. It moved
	   there in #65, which gave the Share Link page the same hero and the
	   messaging-app card a picture of it: one gradient rendered three ways is
	   exactly what the stylesheet exists to keep from drifting. Its fitted
	   height and stops, and why they are what they are, are recorded beside it.
	*/
</style>

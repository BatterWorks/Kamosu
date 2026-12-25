/**
 * What was written on the edit screen, kept when a save is refused after the
 * cook has left it (#945): the words, and the recipe as it stood when the
 * screen opened, since every line of the draft is told by its place there.
 */
import type { ChangedSinceOutput, GetRecipeOutput } from '#lib/api/catalogue.js';
import type { Whose } from '#lib/cookbook.js';
import type { WrittenLanguage } from '#lib/language.js';
import type { NamedRecipe } from './ComponentPicker.svelte';
import type { Nutrition } from './divergence';
import type { Change } from './meanwhile';

type Version = GetRecipeOutput['versions'][number];

export interface Line {
	/**
	 * A row carries an id of its own because the list is keyed by it. Keying by
	 * index would move focus to a different row the moment anything above the
	 * caret is inserted, removed or moved, which on a twenty-one line list is
	 * the difference between typing and fighting.
	 */
	id: number;
	kind: 'ingredient' | 'section';
	text: string;
	/** The Recipe this line names, where it names one (#87, ADR 0008). */
	namedRecipe: NamedRecipe | null;
	/** Where the line sat in the recipe as it stands, or nothing for a new one. */
	from: number | null;
}

export interface Step {
	id: number;
	kind: 'step' | 'section';
	text: string;
	photo: string | null;
	/** Where the Step sat in the recipe as it stands, or nothing for a new one. */
	from: number | null;
	/**
	 * The lines a cook ticked for it in this edit (#456), by row id, or
	 * `reading` where they put Kamosu's reading back. Nothing where the
	 * sheet was never used, which is nearly always.
	 */
	ticked: number[] | 'reading' | null;
}

/** A variation that exists before the words written for it are on it. */
export interface StartedVariation {
	branchId: string;
	name: string;
	/** The recipe's own Version it started on. */
	headVersionId: string;
}

/** Everything the edit screen holds that a cook can write. */
export interface Written {
	title: string;
	mainPhoto: string | null;
	prep: { hours: string; minutes: string };
	cook: { hours: string; minutes: string };
	yieldAmount: string;
	yieldNoun: string;
	note: string;
	sourceText: string;
	sourceLink: string;
	calories: string;
	basis: Nutrition['basis'];
	lines: Line[];
	steps: Step[];
	/** The sheet's own boxes: the Version's name, what changed, and a variation beside. */
	versionName: string;
	changeNote: string;
	beside: boolean;
	variationName: string;
	/** The variation a refused save had already started, which the next try writes on. */
	variationStarted?: StartedVariation;
}

/** What the edit screen was opened on. */
export interface OpenedOn {
	lineageId: string;
	whose: Whose;
	baseVersionId: string;
	content: Version['content'];
	components: Version['components'];
	cooking: Version['cooking'] | undefined;
	translatingInto: WrittenLanguage | undefined;
}

/** What changed on the recipe since the edit screen opened (#852), as the question says it. */
export interface ChangedUnder {
	since: ChangedSinceOutput;
	changes: Change[];
	/** The reader, whose own save the question says "you" of. */
	me: string | undefined;
}

export interface HeldDraft {
	openedOn: OpenedOn;
	written: Written;
	/** What the refusal said, or the question that was never seen. */
	refused?: string;
	meanwhile?: ChangedUnder;
}

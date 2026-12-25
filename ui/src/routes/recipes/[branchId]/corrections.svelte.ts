/**
 * Correcting a Reading on the recipe screen (#32 item 193), and the one line
 * beneath an Ingredient Line that a correction changes.
 *
 * `set_reading` makes no Version, so there is nothing to refetch and nothing
 * that would show up in the Thread — the line simply reads differently from
 * now on. What was corrected here is laid over what was fetched until the
 * page is read again. `Correcting.svelte` owns why that makes no Version; this
 * owns which line has the corrector open, what is typed in it, and what each
 * line now says.
 *
 * **Everything here belongs to a line, never to a place in the list** (#960).
 * The page may read the recipe again at any moment, changed on another device
 * or by a Co-author, and the same place is then another ingredient. So the
 * open box and each correction know their line by its words, and stand
 * wherever the list on screen now has it, or are not drawn.
 */
import type { GetRecipeOutput } from '#lib/api/catalogue.js';
import type { NamedRecipe } from './ComponentPicker.svelte';
import { alike, reading } from './divergence';

type Version = GetRecipeOutput['versions'][number];
/** One slot of `readings`: what Kamosu understood of a line, or nothing. */
export type Slot = Version['readings'][number];
/** The written list on screen, its headings included. */
type Lines = Version['content']['ingredients'];

/**
 * One line known by its words, and by which of the lines with those same words
 * it is, since a recipe may list its salt twice. This is how the Core pairs
 * the lines of two Versions (`kept_lines` in `src/core/recipes.rs`), so the
 * box stands on the line the Core would put its correction on.
 */
type KnownLine = Lines[number] & { nth: number };

function lineAt(lines: Lines, index: number): KnownLine | undefined {
	const line = lines[index];
	return line && { ...line, nth: lines.slice(0, index).filter((each) => alike(each, line)).length };
}

/** Where a line is in this list, or null where it is not in it. */
function placeOf(line: KnownLine, lines: Lines): number | null {
	const places = lines.flatMap((each, index) => (alike(each, line) ? [index] : []));
	return places[line.nth] ?? null;
}

/**
 * A line corrected here: the Reading as it now stands, and the one
 * subordinate line it now produces. They travel together because
 * `set_reading` answers with both — the conversion is the Core's, and this
 * screen only ever displays it.
 */
type Fixed = { line: KnownLine; reading: Slot; measured: string | null };

/**
 * The corrector open on one line, and what is typed in it. It is held here
 * rather than by `Correcting.svelte`, which is drawn afresh wherever its line
 * goes: what was typed, and a save on its way, go with it (#960).
 *
 * The fields are a draft, seeded ONCE from the Reading as it stands when the
 * corrector opens. They are not bound to it, so a redraw cannot overwrite
 * what somebody is halfway through typing.
 */
export class OpenCorrector {
	readonly line: KnownLine;
	/**
	 * The Version the line was read in and its place there, which a save is
	 * sent with whatever the page has read since: the Core moves the
	 * correction with its line, or refuses it where the line changed (#849).
	 */
	readonly openedOn: { versionId: string | undefined; index: number };
	amount = $state('');
	unit = $state('');
	target = $state('');
	/**
	 * The Recipe this line names, as the box currently stands: seeded from the
	 * Reading and then changed by the picker and by *this line is not a
	 * recipe*. Nothing is written until the Reading is saved, which is why *not
	 * a recipe* only puts the target field back.
	 */
	namedRecipe = $state.raw<NamedRecipe | null>(null);
	/** The picker is open over the page. */
	picking = $state(false);
	saving = $state(false);
	/** What a failed correction said, a Demo's refusal or the screen's own words. */
	failed = $state<string | undefined>(undefined);

	constructor(
		line: KnownLine,
		openedOn: OpenCorrector['openedOn'],
		read: Slot,
		componentTitle: string | null,
	) {
		this.line = line;
		this.openedOn = openedOn;
		this.amount = read?.amount ?? '';
		this.unit = read?.unit ?? '';
		this.target = read?.target ?? '';
		if (read?.lineage_id) this.namedRecipe = { lineageId: read.lineage_id, title: componentTitle };
	}

	/** What the picker chose. */
	name(recipe: NamedRecipe) {
		this.namedRecipe = recipe;
		this.picking = false;
	}
}

/** What the page is showing, read afresh each time it is asked. */
export interface Page {
	/** The Version whose lines are on screen, which is not always the newest read. */
	versionId(): string | undefined;
	/** The written lines on screen. */
	lines(): Lines;
	readings(): Slot[];
	/** The converted amount beneath each Ingredient Line, worded by the Core. */
	measured(): Version['measured'];
}

export interface Corrections {
	/** The corrector that is open, if one is and its line is on screen. */
	readonly open: OpenCorrector | undefined;
	/** Which Ingredient Line it is open on, by index into the list on screen. */
	readonly correcting: number | null;
	/** What a refused save said, where the box that would say it is out of sight. */
	readonly refusedUnseen: string | undefined;
	/** The corrector open on this line, if it is this one. */
	openOn(index: number): OpenCorrector | undefined;
	/** Open the corrector on this line, or close it. The title is its Component's, where it is one. */
	toggle(index: number, componentTitle?: string | null): void;
	/** Close the corrector, keeping what was corrected. */
	close(): void;
	/** The Reading on one line, with anything corrected here laid over it. */
	readingAt(index: number): Slot;
	/** The one line beneath an Ingredient Line, or '' where there is none. */
	beneathLine(index: number): string;
	/**
	 * Lay a correction over the line this corrector is open on, close it, and
	 * say where that is: null where it was closed since, or its line is not on
	 * screen, and nothing is laid. `measured` is null where the answer's line
	 * cannot be shown (see `corrected` on the recipe screen).
	 */
	lay(box: OpenCorrector, reading: Slot, measured: string | null): number | null;
	/** The page was read again, and carries every correction made here since. */
	dropOverlay(): void;
	/** Close the corrector and drop every correction laid over the page. */
	forget(): void;
}

export function corrections(page: Page): Corrections {
	let opened = $state.raw<OpenCorrector | undefined>(undefined);
	let fixed = $state.raw<Fixed[]>([]);

	const place = $derived(opened ? placeOf(opened.line, page.lines()) : null);
	/** Each correction by where its line is now. */
	const laid = $derived(
		new Map(
			fixed.flatMap((each) => {
				const at = placeOf(each.line, page.lines());
				return at === null ? [] : [[at, each] as const];
			}),
		),
	);

	// An effect, since what a list held is forgotten once the next one is drawn.
	// A correction whose line has gone is dropped for good: a line that comes
	// back was read afresh. The box only waits out of sight, with what was typed
	// in it, since the page may show an older copy the phone kept for a moment.
	// The picker would come back over the page by itself, so that one closes.
	$effect.pre(() => {
		if (laid.size < fixed.length) fixed = [...laid.values()];
		if (opened && place === null) opened.picking = false;
	});

	const readingAt = (index: number): Slot => {
		const correction = laid.get(index);
		return correction ? correction.reading : (page.readings()[index] ?? null);
	};

	return {
		get open() {
			return place === null ? undefined : opened;
		},
		get correcting() {
			return place;
		},
		get refusedUnseen() {
			return place === null ? opened?.failed : undefined;
		},
		openOn(index) {
			return place === index ? opened : undefined;
		},
		toggle(index, componentTitle = null) {
			const line = lineAt(page.lines(), index);
			opened =
				line && place !== index
					? new OpenCorrector(
							line,
							{ versionId: page.versionId(), index },
							readingAt(index),
							componentTitle,
						)
					: undefined;
		},
		close() {
			opened = undefined;
		},
		readingAt,
		/**
		 * **The one line beneath an Ingredient Line**, and the whole of the
		 * rule: the converted amount where this reader needs one, the echo of
		 * what Kamosu read where she does not, and nothing at all where there is
		 * neither. Never both (#49, ADR 0016).
		 *
		 * **The echo is silent where it would only repeat the line above it**,
		 * which is the same rule the conversion already obeys. It was written
		 * when a Reading existed only because somebody had typed one, so an echo
		 * was the only way to see what Kamosu held; since #71 Kamosu reads every
		 * line it can, and an echo that parrots the line is two things it must
		 * not be — a repetition ADR 0016 says must be absent, and a mark on
		 * exactly the lines Kamosu managed to read, which is the badge ADR 0002
		 * refuses. What is left is the echo that earns its place: the Reading
		 * somebody **corrected**, which says something the line does not.
		 */
		beneathLine(index) {
			if (index < 0) return '';
			const correction = laid.get(index);
			const converted = correction
				? correction.measured
				: (page.measured().ingredients[index] ?? null);
			if (converted) return converted;
			const echo = reading(readingAt(index));
			return echo && saysMoreThan(echo, page.lines()[index]?.text ?? '') ? echo : '';
		},
		lay(box, reading, measured) {
			if (opened !== box) return null;
			const at = place;
			opened = undefined;
			if (at === null) return null;
			const others = [...laid].filter(([index]) => index !== at).map(([, each]) => each);
			fixed = [...others, { line: box.line, reading, measured }];
			return at;
		},
		dropOverlay() {
			fixed = [];
		},
		forget() {
			opened = undefined;
			fixed = [];
		},
	};
}

/**
 * Whether an echo is worth showing under the line it was read from: it is,
 * only where some word of it is not already up there. Compared as bare
 * letters and digits, because the echo drops the punctuation and the articles
 * the line keeps — `2 gousses ail` is entirely inside `2 gousses d’ail` and
 * says nothing new, while a corrected `250 g farine de blé` under `200 g de
 * farine` says two things.
 */
export function saysMoreThan(echo: string, line: string): boolean {
	const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '');
	const written = bare(line);
	return bare(echo)
		.split(/\s+/)
		.filter(Boolean)
		.some((word) => !written.includes(word));
}

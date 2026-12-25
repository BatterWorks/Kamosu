/**
 * The Divergence's marks on the recipe screen (ADR 0014, ADR 0019): which side
 * you are standing in, whether the marks are shown, which marked rows are
 * open, and what has been carried across from the other version and not yet
 * saved.
 *
 * Carried across and not yet saved is all it is. It becomes real only when an
 * ordinary Version is saved — there is no other kind of save here.
 *
 * Nothing here pairs anything: which line is which is read against the Branch
 * Point by the `divergence` Operation, which the recipe screen reads and
 * hands in.
 *
 * A save sends both lists whole, so it is built from a comparison read just
 * before it, never from the one the page opened with (#928): the lines chosen
 * are then the only ones it changes. Where a chosen line's own row changed in
 * the meantime, the page shows it and saves nothing until asked again.
 */
import { m } from '#lib/paraglide/messages.js';
import { answeredByThePhone, OperationError } from '#lib/api/client.js';
import type { DivergenceOutput, KamosuClient } from '#lib/api/catalogue.js';
import { timeText } from '#lib/duration.js';
import { cutToFit, longest } from '#lib/longest.js';
import { saidInPassing, sayLater } from '#lib/unsaid.svelte.js';
import {
	choose,
	draftVersion,
	drawnFrom,
	fieldText,
	find,
	prose,
	rowAt,
	rowKey,
	shortly,
	type Choice,
	type Found,
	type ListName,
	type Side,
	type Taken,
} from './divergence';
import { lineAt, placeOf, type KnownLine } from './known-line';

type Field = keyof DivergenceOutput['fields'];

export interface Marking {
	/**
	 * Which side of the Divergence the page draws. `mine` is always the
	 * reader's own recipe (#131), so on anybody else's version the page is
	 * `theirs`: the rows are the same rows, read from the other side, and the
	 * page is still the recipe in the URL.
	 */
	side: Side;
	/** Whether the divergence is marked at all. Off is simply the recipe. */
	readonly marks: boolean;
	/** Marked rows are only ever drawn when there IS a divergence and it is shown. */
	readonly showing: boolean;
	/** How many rows the two versions do not share. */
	readonly unshared: number;
	readonly taken: ReadonlyMap<string, Taken>;
	/** The sheet saving what was carried is open. */
	saving: boolean;
	/** That save is on its way, and the sheet stays until it has landed. */
	readonly busy: boolean;
	/**
	 * The last save stopped, since a recipe changed under a chosen line (#928).
	 * `gone` names the lines that could not be found again, chosen no more.
	 */
	readonly stopped: { gone: string[] } | undefined;
	/** What that save says changed, prefilled from what was carried. */
	changeNote: string;
	readonly saved: 'no' | 'yes' | 'failed';
	/** What the other side has for a single value, when the two do not agree. */
	markOf(name: Field): string | null;
	isOpen(key: string): boolean;
	toggle(key: string): void;
	toggleMarks(): void;
	carry(key: string, what: Taken | 'undo'): void;
	/** Fold every marked row. */
	foldRows(): void;
	/** Put back everything carried. */
	undoAll(): void;
	startSaving(): void;
	save(): Promise<void>;
	/**
	 * The page moved to another recipe, or another older Version: nothing
	 * marked on the last one follows.
	 */
	reset(): void;
}

/** A marked line left open: the words its row draws, in the recipe they are a line of. */
type OpenLine = { list: ListName; from: Side; line: KnownLine };

/** The rows chosen lines are on, and what each is carried as. */
function rowsOf(found: { choice: Choice; at: Found }[]): Map<string, Taken> {
	return new Map(
		found.flatMap(({ choice, at }) => (at.state === 'row' ? [[at.key, choice.what] as const] : [])),
	);
}

export function marking<Compared extends DivergenceOutput>(page: {
	kamosu: KamosuClient;
	divergence: () => Compared | undefined;
	/** Read this comparison again. */
	read: (on: Compared) => Promise<Compared>;
	/** Draw this newer comparison in place of the one on the page. */
	lay: (newer: Compared) => void;
	/**
	 * Whose the other version is, named plainly for the marks' own sentences.
	 * Left out where the other recipe is nobody else's (`older`).
	 */
	otherKitchen?: () => string;
	/** The cook put the marks away or brought them back. */
	onToggled: () => void;
	/**
	 * What was carried was saved as a Version of `onto`, your recipe.
	 * `stillHere` is false where the page called `reset` since the save was
	 * asked for, having gone elsewhere (#930, #940).
	 */
	onSaved: (onto: string, stillHere: boolean) => void;
	/**
	 * Given where the other recipe is an older Version of this same Branch
	 * (#211), and left out for two Branches. It words the two things said
	 * here: a single value the recipe now holds differently, and the *what
	 * changed* line of the save. And since both recipes are then one Branch,
	 * a Step reworded from the older one keeps its Photograph (`draftList`).
	 */
	older?: {
		field(name: Field, value: string): string;
		prose(divergence: Compared, taken: ReadonlyMap<string, Taken>): string;
	};
}): Marking {
	/** An older Version's page always stands in the older one (#211). */
	const opensOn: Side = page.older ? 'theirs' : 'mine';
	let side = $state<Side>(opensOn);
	let marks = $state(true);
	/**
	 * Known by their lines: the comparison is read again under them (#972). One
	 * that is gone is only out of sight, as in `open-lines.svelte.ts`.
	 */
	let opened = $state.raw<OpenLine[]>([]);
	let choices = $state.raw<readonly Choice[]>([]);
	let saving = $state(false);
	let busy = $state(false);
	let stopped = $state.raw<{ gone: string[] } | undefined>(undefined);
	let changeNote = $state('');
	/** What the note was prefilled with, to tell what the cook wrote from it. */
	let prefilled = '';
	/** The cook's own note from a save that stopped, for the next one. */
	let written: string | undefined;
	let saved = $state<'no' | 'yes' | 'failed'>('no');

	/** A save refused, or stopped, as the cook goes (#945). */
	const passing = saidInPassing();
	/** What the page is on, counted: a save says nothing on the next one. */
	let visit = 0;

	/** Each chosen line, and where the comparison on the page now has it. */
	const placed = $derived.by(() => {
		const divergence = page.divergence();
		if (!divergence) return [];
		return choices.map((choice) => ({ choice, at: find(divergence, choice) }));
	});
	const taken = $derived(rowsOf(placed));

	/** The line the row called `key` draws, as something to keep open. */
	function lineOf(divergence: Compared, key: string): OpenLine[] {
		const { list, row } = rowAt(divergence, key);
		if (!row) return [];
		const from = drawnFrom(row, side);
		const lines: { kind: string; text: string }[] = divergence[from].content[list];
		const line = lineAt(lines, row[from]?.index ?? -1);
		return line ? [{ list, from, line }] : [];
	}
	/** The row drawing that line now, or none where it is gone or reads otherwise. */
	function rowOf(divergence: Compared, { list, from, line }: OpenLine): string | undefined {
		const place = placeOf(line, divergence[from].content[list]);
		const index = divergence[list].findIndex(
			(row) => row[from] && row[from].index === place && drawnFrom(row, side) === from,
		);
		return index < 0 ? undefined : rowKey(list, index);
	}
	/** The rows that are open, on the comparison the page has now. */
	const open = $derived.by(() => {
		const divergence = page.divergence();
		return new Set(divergence ? opened.map((each) => rowOf(divergence, each)) : []);
	});
	const said = (divergence: Compared, rows: ReadonlyMap<string, Taken>) =>
		cutToFit((page.older?.prose ?? prose)(divergence, rows), longest('edit_recipe', 'change_note'));

	const shown = $derived(Boolean(page.divergence()) && marks);
	const unshared = $derived.by(() => {
		const divergence = page.divergence();
		return divergence
			? [...divergence.ingredients, ...divergence.steps].filter((row) => row.state !== 'same')
					.length
			: 0;
	});

	/**
	 * A marked value in words. The two times are minutes, so they read with
	 * their unit, `1 h 30 min`, as they do in the strip (#175); everything else is
	 * `fieldText`'s.
	 */
	function markText(name: Field, value: unknown): string {
		const time = name === 'prep_time_minutes' || name === 'cook_time_minutes';
		return time && typeof value === 'number' ? timeText(value) : fieldText(value);
	}

	return {
		get side() {
			return side;
		},
		set side(value) {
			side = value;
		},
		get marks() {
			return marks;
		},
		get showing() {
			return shown;
		},
		get unshared() {
			return unshared;
		},
		get taken() {
			return taken;
		},
		get saving() {
			return saving;
		},
		set saving(value) {
			if (!busy) saving = value;
		},
		get busy() {
			return busy;
		},
		get stopped() {
			return stopped;
		},
		get changeNote() {
			return changeNote;
		},
		set changeNote(value) {
			changeNote = value;
		},
		get saved() {
			return saved;
		},
		/**
		 * The marking covers the whole recipe, not only the two lists (ADR
		 * 0019): a Title renamed or a Yield halved is a difference a cook needs
		 * to see.
		 */
		markOf(name) {
			const divergence = page.divergence();
			if (!shown || !divergence) return null;
			const field = divergence.fields[name];
			if (field.same) return null;
			// A Note is a block of prose; "{kitchen} has {value}" reads as nonsense
			// against one, so it is introduced as the note it is.
			if (page.older) return page.older.field(name, markText(name, field.mine));
			if (side === 'theirs') {
				// Their value is the page, so the mark says what YOURS has (#131):
				// naming them beside your value would say something false about
				// their recipe.
				const value = markText(name, field.mine);
				return name === 'note'
					? m.divergence_field_note_yours({ value })
					: m.divergence_field_yours({ value });
			}
			const value = markText(name, field.theirs);
			const kitchen = page.otherKitchen?.() ?? '';
			return name === 'note'
				? m.divergence_field_note({ kitchen, value })
				: m.divergence_field_differs({ kitchen, value });
		},
		isOpen(key) {
			return open.has(key);
		},
		toggle(key) {
			const divergence = page.divergence();
			if (!divergence) return;
			opened = open.has(key)
				? opened.filter((each) => rowOf(divergence, each) !== key)
				: [...opened, ...lineOf(divergence, key)];
		},
		// Marks put away and brought back are read afresh, with nothing open.
		toggleMarks() {
			marks = !marks;
			opened = [];
			page.onToggled();
		},
		carry(key, what) {
			const divergence = page.divergence();
			if (!divergence) return;
			const others = placed
				.filter(({ at }) => at.state !== 'row' || at.key !== key)
				.map(({ choice }) => choice);
			const chosen = what === 'undo' ? null : choose(divergence, key, what);
			choices = chosen ? [...others, chosen] : others;
			stopped = undefined;
			// A note typed for lines all put back since is about none to come.
			if (choices.length === 0) written = undefined;
			saved = 'no';
		},
		foldRows() {
			opened = [];
		},
		undoAll() {
			choices = [];
			stopped = undefined;
			written = undefined;
		},
		startSaving() {
			const divergence = page.divergence();
			if (!divergence) return;
			prefilled = said(divergence, taken);
			changeNote = written ?? prefilled;
			saved = 'no';
			saving = true;
		},
		async save() {
			const on = page.divergence();
			if (!on || busy) return;
			// Everything the save needs is held here: the page may be left
			// while it is on its way, and what the page works out stops with it.
			const chosen = choices;
			const own = changeNote === prefilled ? undefined : changeNote;
			const asked = visit;
			const here = () => asked === visit;
			/** On a card naming your recipe once the cook has gone, or if they go before reading it here (#945). */
			const notSaved = (why: string) => {
				const say = () =>
					sayLater({
						branchId: on.mine.branch_id,
						title: m.unsaid_kept({ title: on.mine.content.title }),
						why,
					});
				if (here()) passing.said(say);
				else say();
			};
			busy = true;
			saved = 'no';
			passing.forget();
			try {
				const newer = await page.read(on);
				if (answeredByThePhone(newer)) {
					if (here()) saved = 'failed';
					notSaved(m.divergence_save_failed());
					return;
				}
				const found = chosen.map((choice) => ({ choice, at: find(newer, choice) }));
				const now = page.divergence();
				if (
					here() &&
					(newer.mine.head_version_id !== now?.mine.head_version_id ||
						newer.theirs.head_version_id !== now.theirs.head_version_id)
				) {
					page.lay(newer);
				}
				const rows = rowsOf(found);
				const moved = found.flatMap(({ at }) =>
					at.state === 'row' && !at.settled ? [at.key] : [],
				);
				const gone = found.flatMap(({ choice, at }) =>
					at.state === 'gone' ? [shortly({ ...choice, isStep: choice.kind === 'step' })] : [],
				);
				if (moved.length > 0 || gone.length > 0) {
					notSaved(m.divergence_recipe_changed());
					if (!here()) return;
					// Chosen over what the page shows now, so the next save goes through.
					choices = [...rows].flatMap(([key, what]) => choose(newer, key, what) ?? []);
					stopped = { gone };
					written = own;
					saving = false;
					// Shown and unfolded, so the line it would replace is read beside it.
					marks = true;
					opened = [...opened, ...moved.flatMap((key) => lineOf(newer, key))];
					return;
				}
				// None is left where another device wrote every one of them in.
				if (rows.size > 0) {
					await page.kamosu.editRecipe(
						draftVersion(newer, rows, own ?? said(newer, rows), page.older !== undefined),
					);
				}
				if (here()) {
					choices = [];
					opened = [];
					stopped = undefined;
					written = undefined;
					saving = false;
					saved = 'yes';
				}
				page.onSaved(newer.mine.branch_id, here());
			} catch (error) {
				if (!(error instanceof OperationError)) throw error;
				if (here()) saved = 'failed';
				notSaved(m.divergence_save_failed());
			} finally {
				if (here()) busy = false;
			}
		},
		reset() {
			passing.gone();
			visit += 1;
			saving = false;
			busy = false;
			stopped = undefined;
			written = undefined;
			side = opensOn;
			marks = true;
			opened = [];
			choices = [];
			changeNote = '';
			saved = 'no';
		},
	};
}

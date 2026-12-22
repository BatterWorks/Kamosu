/**
 * What a save would take out of a recipe that changed while the edit screen
 * was open (#852).
 *
 * The rows are `changed_since`'s, asked with the Version the editor opened on:
 * `theirs` is the recipe as it was then, `mine` the recipe as it stands. A
 * change the draft holds too is left out, since saving the draft keeps it: a
 * cook who went back and wrote it in is not told it leaves, and neither is one
 * whose own save landed with its answer lost.
 */
import { m } from '#lib/paraglide/messages.js';
import type { ChangedSinceOutput } from '#lib/api/catalogue.js';
import { timeText } from '#lib/duration.js';
import { fieldText, inOrder, numbering, type ListName } from './divergence';

type Content = ChangedSinceOutput['mine']['content'];

/** A line as the edit screen holds it: `from` is its place when the screen opened. */
export interface DraftLine {
	kind: string;
	text: string;
	photo?: string | null;
	from: number | null;
}
/** What the edit screen would save. */
export type Draft = Pick<Content, 'main_photo' | 'source' | (typeof VALUES)[number][0]> &
	Record<ListName, DraftLine[]>;

export interface Change {
	what: string;
	was: string | null;
	now: string | null;
	/** Said in place of the words, where they are the same on both sides. */
	instead?: string;
}

const VALUES = [
	['title', m.older_what_title],
	['yield', m.older_what_yield],
	['prep_time_minutes', m.older_what_prep],
	['cook_time_minutes', m.older_what_cook],
	['nutrition', m.older_what_nutrition],
	['note', m.write_note_label],
] as const;

/** A single value as it reads, or nothing where there is none. */
const valueText = (name: string, value: unknown): string | null =>
	value === null || value === undefined
		? null
		: name.endsWith('_minutes')
			? timeText(value as number)
			: fieldText(value);

/** A Source whole: its link can change while its name does not. */
const sourceText = (from: Content['source']): string | null =>
	!from ? null : from.link ? `${from.text} (${from.link})` : from.text;

const photoText = (was: unknown, now: unknown) =>
	!was ? m.meanwhile_photo_added() : !now ? m.meanwhile_photo_out() : m.meanwhile_photo_changed();

/** Two lines alike: their kind and their words, but for the space the screen trims. */
const alike = (a: { kind: string; text: string }, b: { kind: string; text: string }) =>
	a.kind === b.kind && a.text.trim() === b.text.trim();
const trimmed = (text: string | null) => text?.trim() ?? null;

/** One list's changes, in the order the recipe now reads. */
function changesOf(since: ChangedSinceOutput, list: ListName, drafted: DraftLine[]): Change[] {
	const head: { kind: string; text: string; photo?: string | null }[] = since.mine.content[list];
	const opened: typeof head = since.theirs.content[list];
	type Line = (typeof head)[number];
	// The draft is the newer list, line for line, however it came to be.
	if (
		drafted.length === head.length &&
		head.every((line, at) => {
			const own = drafted[at];
			return own && alike(own, line) && (own.photo ?? null) === (line.photo ?? null);
		})
	)
		return [];

	/** How many lines are alike, since a recipe may list its salt twice. */
	const count = (lines: Line[], line: Line) => lines.filter((each) => alike(each, line)).length;
	/** The draft's own of a line it opened on, reworded or not. */
	const own = (index: number) => drafted.find((line) => line.from === index);

	// The draft's lines by their place in the recipe as it stands. In rising
	// order, it already reads in the newer order, whatever else it holds.
	const nowAt = new Map(
		since[list].flatMap((row) =>
			row.theirs && row.mine ? [[row.theirs.index, row.mine.index] as const] : [],
		),
	);
	const places = drafted.flatMap((line) => {
		const at =
			line.from === null ? head.findIndex((each) => alike(each, line)) : nowAt.get(line.from);
		return at === undefined || at < 0 ? [] : [at];
	});
	const reordered = places.every((at, index) => index === 0 || (places[index - 1] ?? 0) < at);

	const number = numbering();
	return inOrder(since[list], 'mine').flatMap(({ row }): Change[] => {
		const step = row.kind === 'step' ? number(!row.mine) : null;
		const what =
			row.kind === 'section'
				? m.write_heading_aria()
				: row.kind === 'ingredient'
					? m.meanwhile_ingredient()
					: step
						? m.write_step_aria({ number: step })
						: m.meanwhile_step();
		const then = row.theirs ? opened[row.theirs.index] : undefined;
		const here = row.mine ? head[row.mine.index] : undefined;
		const was = then?.text ?? null;
		const now = here?.text ?? null;
		const mine = row.theirs ? own(row.theirs.index) : undefined;
		const changes: Change[] = [];
		// Two lines pair as the same across case and spacing, which a save
		// would still put back, so the words themselves are compared.
		if (trimmed(was) !== trimmed(now)) {
			// Written in: the new line is there, and the old one is not, nor
			// anything of the cook's own making in its place.
			const kept =
				(!here || count(drafted, here) >= count(head, here)) &&
				(!then || count(drafted, then) <= count(head, then)) &&
				(!mine || (count(head, mine) > 0 && count(drafted, mine) <= count(head, mine)));
			if (!kept) changes.push({ what, was, now });
		} else if (row.state === 'moved' && !reordered) {
			changes.push({ what, was: null, now, instead: m.meanwhile_moved() });
		}
		if (here) {
			const photo = here.photo ?? null;
			const held = mine ?? drafted.find((line) => alike(line, here));
			// A Step the Core paired with none may still be one the cook typed
			// over, holding the photo it opened with.
			const from = held?.from ?? null;
			const before = (then ?? (from === null ? undefined : opened[from]))?.photo ?? null;
			if (photo !== before && (held?.photo ?? null) !== photo) {
				changes.push({ what, was: null, now: null, instead: photoText(before, photo) });
			}
		}
		return changes;
	});
}

/** Every change a save of this draft would take out, the lists first. */
export function leaving(since: ChangedSinceOutput, draft: Draft): Change[] {
	const { mine, theirs } = since;
	const changes = [
		...changesOf(since, 'ingredients', draft.ingredients),
		...changesOf(since, 'steps', draft.steps),
	];
	for (const [name, what] of VALUES) {
		const now = valueText(name, mine.content[name]);
		const was = valueText(name, theirs.content[name]);
		if (trimmed(was) === trimmed(now)) continue;
		if (trimmed(valueText(name, draft[name])) === trimmed(now)) continue;
		changes.push({ what: what(), was, now });
	}
	const now = sourceText(mine.content.source);
	const was = sourceText(theirs.content.source);
	if (trimmed(was) !== trimmed(now) && trimmed(sourceText(draft.source)) !== trimmed(now)) {
		changes.push({ what: m.older_what_source(), was, now });
	}
	const photo = mine.content.main_photo;
	if (theirs.content.main_photo !== photo && draft.main_photo !== photo) {
		changes.push({
			what: m.meanwhile_main_photo(),
			was: null,
			now: null,
			instead: photoText(theirs.content.main_photo, photo),
		});
	}
	return changes;
}

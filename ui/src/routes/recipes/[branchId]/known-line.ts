/**
 * A line of a recipe known by its words rather than by its place in the list.
 *
 * The page may read the recipe again at any moment, changed on another device
 * or by a Co-author, and the same place is then another line. So a box open
 * on a line (#960), or its being open itself (#972), is held for a `KnownLine`,
 * and stands wherever the list on screen has it. A line chosen to be carried is
 * a `Choice` (`divergence.ts`), held more strictly, since a save is made of it.
 */
export type Line = { kind: string; text: string };

/** Two lines alike: their kind and their words, but for the space around them. */
export const alike = (a: Line, b: Line) => a.kind === b.kind && a.text.trim() === b.text.trim();

/**
 * One line known by its words, and by which of the lines with those same words
 * it is, since a recipe may list its salt twice. This is how the Core pairs
 * the lines of two Versions (`kept_lines` in `src/core/recipes.rs`), so a
 * correction stands on the line the Core would put it on.
 */
export type KnownLine<L extends Line = Line> = L & { nth: number };

export function lineAt<L extends Line>(lines: L[], index: number): KnownLine<L> | undefined {
	const line = lines[index];
	return line && { ...line, nth: lines.slice(0, index).filter((each) => alike(each, line)).length };
}

/** Where a line is in this list, or null where it is not in it. */
export function placeOf(line: KnownLine, lines: Line[]): number | null {
	const places = lines.flatMap((each, index) => (alike(each, line) ? [index] : []));
	return places[line.nth] ?? null;
}

/** A key for each line, for a list whose rows go with their lines: the caret then does too. */
export const keysOf = (lines: Line[]): string[] =>
	lines.map((line, index) => `${line.kind}:${lineAt(lines, index)?.nth}:${line.text.trim()}`);

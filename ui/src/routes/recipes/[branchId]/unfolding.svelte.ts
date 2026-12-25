/**
 * The Components of the recipe you are standing in, and which of them are
 * unfolded (#50, ADR 0008).
 *
 * The Core unfolds them — flat, depth first, each carrying the `path` of line
 * indexes that reaches it — so both sides of a Divergence carry their own,
 * and a dough unfolds whichever recipe you are standing in. What is held here
 * is only which of them the cook has opened, each known by its line and not by
 * its place, since the recipe may be read again with its lines moved (#972).
 */
import type { GetRecipeOutput } from '#lib/api/catalogue.js';
import { lineAt, placeOf, type KnownLine } from './known-line';

/** One Component of the recipe being read, unfolded by the Core (ADR 0008). */
export type Component = GetRecipeOutput['versions'][number]['components'][number];

/** A Component's path as one string: what the annexe's anchor is named by. */
export const pathKey = (path: number[]) => path.join('.');

export interface Unfolding {
	/** One Component, or nothing: the entry sitting at `index` of the list at `parent`. */
	at(parent: number[], index: number): Component | undefined;
	/** Whether the Component on this line of the recipe is unfolded. */
	isOpen(index: number): boolean;
	toggle(index: number): void;
	/** Fold everything away. */
	closeAll(): void;
	/**
	 * **Every open Component's Steps, in the order the page meets them** — the
	 * foot of the page under treatment B. Folding a Component away takes its
	 * method with it, so the foot of the page holds exactly what the list above
	 * says is open. A Component with no Steps, one this instance does not hold,
	 * and one that stopped at a repeat all contribute nothing.
	 */
	readonly annexes: Component[];
}

/** What the page is showing, read afresh each time it is asked. */
interface Page {
	/** The recipe on screen: a line of the same words in another is another line. */
	branchId(): string;
	/** The written lines on screen. */
	lines(): GetRecipeOutput['versions'][number]['content']['ingredients'];
	components(): Component[];
	/** Whether a line is drawn as a marked row, which unfolds nothing (#50). */
	marked(index: number): boolean;
}

export function unfolding(page: Page): Unfolding {
	/**
	 * The lines whose Component is open. **Closed by default** (ADR 0008): the
	 * row says which recipe it names and how much of it, and the recipe itself
	 * is a tap away. A Component inside a Component is open with the one it is
	 * in, which draws it.
	 */
	let opened = $state.raw<{ branchId: string; line: KnownLine }[]>([]);
	const placeNow = ({ branchId, line }: (typeof opened)[number]) =>
		branchId === page.branchId() ? placeOf(line, page.lines()) : null;
	const places = $derived(new Set(opened.map(placeNow)));
	const isOpen = (index: number) => places.has(index) && !page.marked(index);
	const annexes = $derived(
		page
			.components()
			.filter((component) => component.content?.steps.length && isOpen(component.path[0]!)),
	);

	return {
		at(parent, index) {
			return page
				.components()
				.find(
					(component) =>
						component.path.length === parent.length + 1 &&
						parent.every((step, depth) => component.path[depth] === step) &&
						component.path[parent.length] === index,
				);
		},
		isOpen,
		toggle(index) {
			const line = lineAt(page.lines(), index);
			if (places.has(index)) opened = opened.filter((each) => placeNow(each) !== index);
			else if (line) opened = [...opened, { branchId: page.branchId(), line }];
		},
		closeAll() {
			opened = [];
		},
		get annexes() {
			return annexes;
		},
	};
}

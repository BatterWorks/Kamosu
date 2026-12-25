/**
 * Which lines of the list on screen are open, each known by its words, so what
 * was opened goes with its line when the recipe is read again, and nothing
 * opens in the place of a line that is gone (#972).
 *
 * A line that is gone is only out of sight here, as the box correcting one is
 * (#960): the page may show an older copy the phone kept for a moment, and
 * what the cook opened is open once their line is back.
 */
import { lineAt, placeOf, type KnownLine, type Line } from './known-line';

export interface OpenLines {
	isOpen(index: number): boolean;
	set(index: number, open: boolean): void;
	closeAll(): void;
}

export function openLines(page: {
	/** The recipe on screen: a line of the same words in another is another line. */
	branchId(): string;
	/** The lines on screen. */
	lines(): Line[];
	/** Opening one closes any other, as a photograph across the screen does. */
	oneAtATime?: boolean;
}): OpenLines {
	let opened = $state.raw<{ branchId: string; line: KnownLine }[]>([]);
	const placeNow = ({ branchId, line }: (typeof opened)[number]) =>
		branchId === page.branchId() ? placeOf(line, page.lines()) : null;
	const places = $derived(new Set(opened.map(placeNow)));

	return {
		isOpen: (index) => places.has(index),
		set(index, open) {
			const others = page.oneAtATime ? [] : opened.filter((each) => placeNow(each) !== index);
			const line = open && lineAt(page.lines(), index);
			opened = line ? [...others, { branchId: page.branchId(), line }] : others;
		},
		closeAll() {
			opened = [];
		},
	};
}

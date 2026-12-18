/**
 * The words of a search, and where a line holds them (#851).
 *
 * `src/core/search_words.rs` is the same rule for Kamosu's own search. Change
 * the two together, or the phone finds offline what Kamosu does not.
 *
 * A text is folded a character at a time, each remembering where it came from,
 * so a word found in the folded text can be set bold in the line as written.
 */

const QUOTES = /["“”„‚«»‹›]/g;
/** The keyboard's hyphen, the two Unicode adds, and a web page's soft one. */
const HYPHENS = new Set(['-', '\u2010', '\u2011', '\u00ad']);
/** What is no part of a word at its start or its end. */
const EDGES = /^[ ',.;:!?()]+|[ ',.;:!?()]+$/g;

/** A text folded, and for each of its characters the stretch of the original it stands for. */
interface Form {
	text: string;
	from: number[];
	to: number[];
}

/**
 * A text in both the ways its hyphens can be read: as a space, and as nothing.
 * So *T-bone* answers to *t bone* and to *tbone*.
 */
interface Folded {
	spaced: Form;
	joined: Form;
}

/** A word searched for, in the same two forms. */
export interface SearchWord {
	spaced: string;
	joined: string;
}

/**
 * One character folded close to the way Kamosu folds a search: decomposed,
 * lower case, its accents taken off. Upper case first, since that is what
 * opens *ß* into *ss* and the *ﬁ* a PDF leaves into *fi*, and makes the Greek
 * *ς* a *σ*, as Kamosu's full Unicode case folding does. Then the ligatures and
 * the apostrophes a keyboard writes two ways.
 */
function foldedCharacter(character: string): string {
	return character
		.normalize('NFD')
		.toUpperCase()
		.toLowerCase()
		.replace(/\p{M}/gu, '')
		.replace(/œ/g, 'oe')
		.replace(/æ/g, 'ae')
		.replace(/[’‘ʼ]/g, "'")
		.replace(QUOTES, ' ');
}

function folded(text: string): Folded {
	const spaced: Form = { text: '', from: [], to: [] };
	const joined: Form = { text: '', from: [], to: [] };
	const write = (form: Form, written: string, from: number, to: number) => {
		// An accent typed as a character of its own belongs to the letter before it.
		if (written === '' && form.to.length > 0) form.to[form.to.length - 1] = to;
		form.text += written;
		for (let each = 0; each < written.length; each += 1) {
			form.from.push(from);
			form.to.push(to);
		}
	};
	let at = 0;
	for (const character of text) {
		const to = at + character.length;
		if (HYPHENS.has(character)) {
			write(spaced, ' ', at, to);
		} else {
			const written = foldedCharacter(character);
			write(spaced, written, at, to);
			write(joined, written, at, to);
		}
		at = to;
	}
	return { spaced, joined };
}

/**
 * The words somebody searched for. Their order, the spaces between them,
 * quotation marks, and punctuation at either end of one are no part of them.
 */
export function searchWords(query: string): SearchWord[] {
	return query
		.replace(QUOTES, ' ')
		.split(/\s+/)
		.map((word) => {
			const { spaced, joined } = folded(word);
			return {
				spaced: spaced.text.replace(EDGES, ''),
				joined: joined.text.replace(EDGES, ''),
			};
		})
		.filter(({ joined }) => joined !== '');
}

/** Whether a text holds every one of the words, in any order. */
export function holdsEvery(text: string, words: readonly SearchWord[]): boolean {
	const { spaced, joined } = folded(text);
	return (
		words.length > 0 &&
		words.every((word) => spaced.text.includes(word.spaced) || joined.text.includes(word.joined))
	);
}

/** Whether a title is these words in this order and nothing else. */
export function areExactly(words: readonly SearchWord[], title: string): boolean {
	const written = searchWords(title);
	const same = (form: keyof SearchWord) =>
		words.map((word) => word[form]).join(' ') === written.map((word) => word[form]).join(' ');
	return same('spaced') || same('joined');
}

/**
 * The stretches of a line that are a word searched for, left to right and
 * none touching another. Words of one letter are left out, since they would
 * light up half the line.
 */
export function stretchesOf(line: string, query: string): { from: number; to: number }[] {
	const { spaced, joined } = folded(line);
	const found: { from: number; to: number }[] = [];
	for (const word of searchWords(query)) {
		if (word.joined.length < 2) continue;
		for (const [form, wanted] of [
			[spaced, word.spaced],
			[joined, word.joined],
		] as const) {
			let at = form.text.indexOf(wanted);
			while (at !== -1) {
				found.push({ from: form.from[at] ?? 0, to: form.to[at + wanted.length - 1] ?? 0 });
				at = form.text.indexOf(wanted, at + wanted.length);
			}
		}
	}
	found.sort((a, b) => a.from - b.from);
	const apart: { from: number; to: number }[] = [];
	for (const each of found) {
		const last = apart.at(-1);
		if (last && each.from <= last.to) last.to = Math.max(last.to, each.to);
		else apart.push({ ...each });
	}
	return apart;
}

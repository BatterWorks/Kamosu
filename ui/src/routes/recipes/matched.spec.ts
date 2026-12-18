import { describe, expect, it } from 'vitest';
import { parts } from './matched.js';

/** A line with what is set bold in it between brackets. */
const marked = (line: string, query: string | null, by: 'words' | 'meaning' = 'words') =>
	parts(line, query, by)
		.map(({ text, typed }) => (typed ? `[${text}]` : text))
		.join('');

describe('the words set bold in a quoted line', () => {
	it('marks every word typed, in whatever order', () => {
		expect(marked('50 g dark chocolate', 'Chocolate')).toBe('50 g dark [chocolate]');
		expect(marked('Roast the chicken', 'chicken roast')).toBe('[Roast] the [chicken]');
	});

	it('marks a word the search found spelled another way (#851)', () => {
		expect(marked('2 œufs', 'oeufs')).toBe('2 [œufs]');
		expect(marked('huile d’olive', '"d\'olive"')).toBe('huile [d’olive]');
		expect(marked('1 T-bone steak', 'tbone')).toBe('1 [T-bone] steak');
		expect(marked('1 T bone steak', 't-bone')).toBe('1 [T bone] steak');
		expect(marked('la crème', 'creme')).toBe('la [crème]');
		// The accent typed as a character of its own, the last one included.
		expect(marked('un pa\u0302te\u0301', 'pate')).toBe('un [pa\u0302te\u0301]');
	});

	it('marks no word of one letter, and nothing in a line found by its meaning', () => {
		expect(marked('a pinch of salt', 'a salt')).toBe('a pinch of [salt]');
		expect(marked('Flip the pancake', 'pancake', 'meaning')).toBe('Flip the pancake');
		expect(marked('Flip the pancake', null)).toBe('Flip the pancake');
		expect(marked('Flip the pancake', '"')).toBe('Flip the pancake');
	});
});

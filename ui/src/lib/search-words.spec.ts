import { describe, expect, it } from 'vitest';
import { areExactly, holdsEvery, searchWords } from './search-words.js';

// The cases of `src/core/search_words.rs`, since the two are one rule.
const finds = (query: string, line: string) => holdsEvery(line, searchWords(query));

describe('the words of a search (#851)', () => {
	it('reads a ligature and its two letters as one spelling', () => {
		expect(finds('boeuf', 'Bœuf bourguignon')).toBe(true);
		expect(finds('BŒUF', 'Boeuf bourguignon')).toBe(true);
		expect(finds('oeufs', '3 ŒUFS')).toBe(true);
		expect(finds('aebleskiver', 'Æbleskiver')).toBe(true);
		expect(finds('æbleskiver', 'Aebleskiver')).toBe(true);
		expect(finds('buf', 'Bœuf')).toBe(false);
	});

	it('folds case as Kamosu does, a character that opens into two included', () => {
		expect(finds('filet', 'ﬁlet mignon')).toBe(true);
		expect(finds('strasse', 'Straße')).toBe(true);
		expect(finds('ΜΟΥΣΑΚΑΣ', 'Μουσακάς')).toBe(true);
	});

	it('reads every apostrophe as one', () => {
		for (const typed of ["za'atar", 'za’atar', 'za‘atar', 'zaʼatar'])
			for (const written of ["Za'atar", 'Za’atar', 'Za‘atar', 'Zaʼatar'])
				expect(finds(typed, written), `${typed} finds ${written}`).toBe(true);
	});

	it('reads a hyphen as a space or as nothing', () => {
		for (const typed of ['t-bone', 't bone', 'tbone', 't\u2011bone'])
			expect(finds(typed, 'T-bone steak'), typed).toBe(true);
		for (const written of ['T bone', 'Tbone', 'T\u2010bone', 'T\u00adbone'])
			expect(finds('t-bone', written), written).toBe(true);
	});

	it('finds words in any order, whatever stands between them', () => {
		for (const typed of [
			'dough pizza',
			'pizza  dough',
			'"dough" “pizza”',
			'« dough pizza »',
			'‹dough› ‚pizza‘',
			"'dough pizza'",
			'dough, pizza',
		])
			expect(finds(typed, 'Pizza dough'), typed).toBe(true);
		expect(finds('dough pasta', 'Pizza dough')).toBe(false);
	});

	it('finds nothing for a query holding no word', () => {
		for (const typed of ['"', '-', "' '", '« »']) {
			expect(searchWords(typed), typed).toEqual([]);
			expect(finds(typed, 'Pizza dough'), typed).toBe(false);
		}
	});

	it('takes the same words in the same order as the exact title', () => {
		const exact = (query: string, title: string) => areExactly(searchWords(query), title);
		expect(exact('"pizza  dough"', 'Pizza Dough')).toBe(true);
		expect(exact('tbone steak', 'T-bone Steak')).toBe(true);
		expect(exact('t bone steak', 'T-bone Steak')).toBe(true);
		expect(exact('boeuf', 'Bœuf')).toBe(true);
		expect(exact('dough pizza', 'Pizza Dough')).toBe(false);
		expect(exact('pizza', 'Pizza Dough')).toBe(false);
	});
});

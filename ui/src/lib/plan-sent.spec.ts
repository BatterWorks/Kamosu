/** How much a Planned Meal sent, in words (#702). */
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '#lib/paraglide/runtime.js';
import { amountOf, countOf } from './plan-sent';

afterEach(() => setLocale('en', { reload: false }));

describe('how much a meal sent', () => {
	it('says a third as a third', () => {
		expect(amountOf({ amount: '4', noun: 'servings' }, 4 / 3)).toBe('5⅓ servings');
		expect(countOf(null, 2 / 3)).toBe('×⅔');
	});

	it('words the noun for its count (#709)', () => {
		const four = { amount: '4', noun: 'servings' };
		const nouns = { one: 'serving', many: 'servings' };
		expect(amountOf(four, 0.25, nouns)).toBe('1 serving');
		expect(amountOf(four, 0.5, nouns)).toBe('2 servings');
		expect(amountOf(null, 2, null)).toBe('×2');
	});

	it('never says a little as nothing, and writes it with the decimal mark of the Language', () => {
		expect(countOf(null, 0.05)).toBe('×0.05');
		setLocale('fr', { reload: false });
		expect(countOf(null, 0.05)).toBe('×0,05');
	});
});

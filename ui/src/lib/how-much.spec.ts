/**
 * The choices a cook or a reader is offered for how much of a recipe they
 * mean (#109). Arithmetic on the Yield only — the amounts that follow are the
 * Core's, and nothing here could produce one.
 */
import { describe, expect, it } from 'vitest';
import {
	caughtUp,
	choices,
	fromSearch,
	nounFor,
	said,
	saidOf,
	sendable,
	stepped,
	steppedByHalf,
	timesOf,
	toSearch,
} from './how-much';

const twelve = { amount: '12', noun: 'servings' };

describe('how much', () => {
	it('counts the quick choices in the recipe’s own noun', () => {
		expect(choices(twelve).map((choice) => [choice.times, choice.wanted])).toEqual([
			['×½', { amount: '6', noun: 'servings' }],
			[null, null],
			['×2', { amount: '24', noun: 'servings' }],
			['×3', { amount: '36', noun: 'servings' }],
		]);
	});

	it('falls back to a multiplier where counting would land between two servings', () => {
		expect(timesOf({ amount: '3', noun: 'servings' }, 0.5)).toEqual({ amount: '½', noun: '' });
		// A Yield like `a dozen` cannot be counted from at all.
		expect(timesOf({ amount: 'a dozen', noun: 'cookies' }, 2)).toEqual({ amount: '2', noun: '' });
	});

	it('offers a recipe that never said what it makes only multipliers', () => {
		expect(choices(null).map((choice) => choice.wanted)).toEqual([
			{ amount: '½', noun: '' },
			null,
			{ amount: '2', noun: '' },
			{ amount: '3', noun: '' },
		]);
		expect(stepped(null, null, 1)).toBeUndefined();
	});

	it('steps one serving at a time, back to as written, and never below one', () => {
		expect(stepped(twelve, null, 1)).toEqual({ amount: '13', noun: 'servings' });
		expect(stepped(twelve, { amount: '13', noun: 'servings' }, -1)).toBeNull();
		expect(stepped({ amount: '1', noun: 'servings' }, null, -1)).toBeUndefined();
		// From half of three servings — one and a half — down is one, up is two.
		const three = { amount: '3', noun: 'servings' };
		const half = { amount: '½', noun: '' };
		expect(stepped(three, half, -1)).toEqual({ amount: '1', noun: 'servings' });
		expect(stepped(three, half, 1)).toEqual({ amount: '2', noun: 'servings' });
	});

	it('steps by halves of a recipe with nothing to count from (#906)', () => {
		const range = { amount: '4–6', noun: 'servings' };
		expect(steppedByHalf(range, null, 1)).toEqual({ amount: '1½', noun: '' });
		expect(steppedByHalf(range, { amount: '1½', noun: '' }, 1)).toEqual({ amount: '2', noun: '' });
		expect(steppedByHalf(range, { amount: '1½', noun: '' }, -1)).toBeNull();
		expect(steppedByHalf(null, null, -1)).toEqual({ amount: '½', noun: '' });
		expect(steppedByHalf(null, { amount: '½', noun: '' }, -1)).toBeUndefined();
		// One an agent or the Plan set between two halves goes to the next one.
		expect(steppedByHalf(null, { amount: '2.25', noun: '' }, 1)).toEqual({
			amount: '2½',
			noun: '',
		});
		expect(steppedByHalf(null, { amount: '2.25', noun: '' }, -1)).toEqual({
			amount: '2',
			noun: '',
		});
		// An amount that scales nothing is the recipe as written.
		expect(steppedByHalf(range, { amount: '6', noun: 'servings' }, 1)).toEqual({
			amount: '1½',
			noun: '',
		});
	});

	it('chooses by multiplier where the noun is too long to send (#967)', () => {
		const long = { amount: '4', noun: 'n'.repeat(201) };
		expect(timesOf(long, 2)).toEqual({ amount: '2', noun: '' });
		expect(stepped(long, null, 1)).toEqual({ amount: '1.25', noun: '' });
		expect(stepped(long, { amount: '1.25', noun: '' }, -1)).toBeNull();
		// A third of a serving more each time is rounded to be sent, and still
		// lands on whole servings.
		const three = { ...long, amount: '3' };
		const four = stepped(three, null, 1)!;
		expect(four).toEqual({ amount: '1.3333', noun: '' });
		expect(stepped(three, four, 1)).toEqual({ amount: '1.6667', noun: '' });
		expect(stepped(three, four, -1)).toBeNull();
		// However many it makes, + goes on.
		const gross = { ...long, amount: '144' };
		const next = stepped(gross, null, 1)!;
		expect(stepped(gross, next, 1)).toEqual({ amount: '1.0139', noun: '' });
	});

	it('sends a stored choice as the multiplier it comes to, where it is too long (#967)', () => {
		const long = { amount: '4', noun: 'n'.repeat(201) };
		expect(sendable({ ...long, amount: '8' }, long)).toEqual({ amount: '2', noun: '' });
		expect(sendable(long, long)).toBeNull();
		expect(sendable(null, long)).toBeNull();
		expect(sendable({ amount: '8', noun: 'servings' }, long)).toEqual({
			amount: '8',
			noun: 'servings',
		});
	});

	it('says a choice the way a reader would', () => {
		expect(said({ amount: '24', noun: 'servings' })).toBe('24 servings');
		expect(said({ amount: '2', noun: '' })).toBe('×2');
		expect(said(null)).toBeNull();
	});

	it('knows an answer kept from before a change from one scaled to it', () => {
		const eight = { amount: '8', noun: 'servings' };
		const four = { amount: '4', noun: 'servings' };
		expect(caughtUp(eight, eight, four)).toBe(true);
		// Chosen with no network: the phone still has the recipe as written.
		expect(caughtUp(null, eight, four)).toBe(false);
		// A choice the Core would not scale by comes back as written, and is level.
		expect(caughtUp(null, { amount: '2', noun: 'loaves' }, four)).toBe(true);
	});

	it('words the noun for its count with the nouns the Core gives (#705)', () => {
		const four = { amount: '4', noun: 'servings' };
		const nouns = { one: 'serving', many: 'servings' };
		expect(nounFor('1', four, nouns)).toBe('serving');
		expect(nounFor('2', four, nouns)).toBe('servings');
		expect(said({ amount: '1', noun: 'servings' }, nouns)).toBe('1 serving');
		expect(said({ amount: '2', noun: '' }, nouns)).toBe('×2');
		// A part of one is said in the singular too, and a range never is.
		expect(nounFor('½', four, nouns)).toBe('serving');
		// Between one and two the Language decides, so it is as written.
		const portion = { one: 'portion', many: 'portions' };
		expect(nounFor('1½', { amount: '1½', noun: 'portion' }, portion)).toBe('portion');
		expect(nounFor('1½', four, nouns)).toBe('servings');
		expect(nounFor('1 to 2', four, nouns)).toBe('servings');
		// With no nouns from the Core the noun is as the recipe wrote it.
		expect(nounFor('1', four)).toBe('servings');
	});

	it('words only the noun the recipe counts in (#709)', () => {
		const four = { amount: '4', noun: 'servings' };
		const nouns = { one: 'serving', many: 'servings' };
		expect(saidOf({ amount: '1', noun: 'servings' }, four, nouns)).toBe('1 serving');
		expect(saidOf(null, four, nouns)).toBe('4 servings');
		expect(saidOf(null, null, null)).toBeNull();
		// Neither of these scales the recipe, so neither reads as if it did.
		expect(saidOf({ amount: '1', noun: 'trays' }, four, nouns)).toBe('1 trays');
		expect(saidOf({ amount: '8', noun: 'serving' }, four, nouns)).toBe('8 serving');
	});

	it('carries a choice from the recipe page to the cooking through the address', () => {
		const eight = { amount: '8', noun: 'servings' };
		expect(fromSearch(new URLSearchParams(toSearch(eight)))).toEqual(eight);
		const twice = { amount: '2', noun: '' };
		expect(fromSearch(new URLSearchParams(toSearch(twice)))).toEqual(twice);
		expect(toSearch(null)).toBe('');
		expect(fromSearch(new URLSearchParams(''))).toBeUndefined();
	});
});

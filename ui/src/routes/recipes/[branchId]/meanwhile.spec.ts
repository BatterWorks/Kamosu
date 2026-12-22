/**
 * What a save would take out of a recipe that changed meanwhile (#852). The
 * rows are written as the Core pairs them: a line that changed kind is two
 * rows, and a moved one says so.
 */
import { describe, expect, it } from 'vitest';
import type { ChangedSinceOutput } from '#lib/api/catalogue.js';
import { changedSince } from '../../../testing/changed-since';
import { leaving, type DraftLine } from './meanwhile';

type Lines = { kind: 'ingredient' | 'section'; text: string }[];
const ing = (...texts: string[]): Lines => texts.map((text) => ({ kind: 'ingredient', text }));
/** Pairs of places, then and now: null on the side that has no such line. */
type Pairs = [number | null, number | null, ('same' | 'changed' | 'moved')?][];

function since(then: Lines, now: Lines, pairs: Pairs): ChangedSinceOutput {
	const at = (lines: Lines, index: number | null) =>
		index === null ? null : { ...(lines[index] as Lines[number]), index };
	return {
		...changedSince({ ingredients: then }, { ingredients: now }),
		ingredients: pairs.map(([was, is, state], place) => ({
			kind: (at(now, is) ?? at(then, was))!.kind,
			state: state ?? (was === null ? 'only-mine' : is === null ? 'only-theirs' : 'same'),
			from_branch_point: was !== null,
			place: { mine: is ?? place, theirs: was ?? place },
			mine: at(now, is),
			theirs: at(then, was),
		})),
	} as ChangedSinceOutput;
}
function left(changed: ChangedSinceOutput, draft: Partial<Parameters<typeof leaving>[1]>) {
	const { content } = changed.theirs;
	const untouched = (lines: { kind: string; text: string }[]) =>
		lines.map((line, from) => ({ ...line, from }));
	return leaving(changed, {
		...content,
		ingredients: untouched(content.ingredients),
		steps: untouched(content.steps),
		...draft,
	});
}
const row = (text: string, from: number | null, kind = 'ingredient'): DraftLine => ({
	kind,
	text,
	from,
});

describe('what a save would take out (#852)', () => {
	const cream = since(ing('1 leek', '1 dl cream'), ing('1 leek'), [
		[0, 0],
		[1, null],
	]);
	it('says a line taken out comes back, reworded or with its outer space trimmed too', () => {
		expect(left(cream, {})).toHaveLength(1);
		expect(left(cream, { ingredients: [row('1 leek', 0), row('2 dl cream', 1)] })).toHaveLength(1);
		const spaced = since(ing('1 leek', '1 dl cream '), ing('1 leek'), [
			[0, 0],
			[1, null],
		]);
		expect(left(spaced, { ingredients: [row('1 leek', 0), row('1 dl cream', 1)] })).toHaveLength(1);
	});
	it('says nothing of it once the cook took it out as well', () => {
		expect(left(cream, { ingredients: [row('1 leek', 0)] })).toEqual([]);
	});

	it('says a line became a heading', () => {
		const heading = since(
			ing('Sauce'),
			[{ kind: 'section', text: 'Sauce' }],
			[
				[null, 0],
				[0, null],
			],
		);
		expect(left(heading, {})).toHaveLength(2);
		expect(left(heading, { ingredients: [row('Sauce', null, 'section')] })).toEqual([]);
	});

	it('counts a rewording written in only where the old line is gone', () => {
		const onions = since(ing('1 onion'), ing('2 onions'), [[0, 0, 'changed']]);
		expect(left(onions, { ingredients: [row('1 onion', 0), row('2 onions', null)] })).toHaveLength(
			1,
		);
		expect(left(onions, { ingredients: [row('2 onions', 0)] })).toEqual([]);
		expect(left(onions, { ingredients: [row('2 onions', null)] })).toEqual([]);
	});

	it('says nothing of a line typed over into the newer one, however little they share', () => {
		const pairs: Pairs = [
			[null, 0],
			[0, null],
			[1, 1],
		];
		const shallots = since(ing('1 onion', 'salt'), ing('2 shallots, sliced', 'salt'), pairs);
		const typed = row('2 shallots, sliced', 0);
		expect(left(shallots, { ingredients: [typed, row('salt', 1)] })).toEqual([]);
		// And with a line of the cook's own besides.
		expect(
			left(shallots, { ingredients: [typed, row('salt', 1), row('1 tbsp oil', null)] }),
		).toEqual([]);
	});

	it('says a line taken out comes back as a second of another', () => {
		const onions = since(ing('1 onion', '2 onions'), ing('2 onions'), [
			[0, null],
			[1, 0],
		]);
		expect(left(onions, { ingredients: [row('2 onions', 0), row('2 onions', 1)] })).toHaveLength(1);
	});

	it('says a photo taken off a rewritten Step comes back with the Step typed over', () => {
		const step = (text: string, photo: string | null) => ({ kind: 'step' as const, text, photo });
		const now = 'Cook it slowly in the big pan.';
		const changed = changedSince({ steps: [step('Fry.', 'p1')] }, { steps: [step(now, null)] });
		const [one] = changed.steps;
		changed.steps = [
			{ ...one!, state: 'only-mine', theirs: null },
			{ ...one!, state: 'only-theirs', mine: null },
		];
		const typed = { kind: 'step', text: now, from: 0 };
		expect(left(changed, { steps: [{ ...typed, photo: 'p1' }] })).toMatchObject([
			{ instead: 'Photo taken off' },
		]);
		expect(left(changed, { steps: [{ ...typed, photo: null }] })).toEqual([]);
	});

	it('says a move is undone where the cook wrote the line again in its old place', () => {
		const moved = since(ing('a', 'b', 'c'), ing('c', 'a', 'b'), [
			[0, 1],
			[1, 2],
			[2, 0, 'moved'],
		]);
		expect(left(moved, { ingredients: [row('a', 0), row('b', 1), row('c', null)] })).toHaveLength(
			1,
		);
	});

	it('counts a move the cook made too, whatever else they reworded', () => {
		const moved = since(ing('a', 'b', 'c'), ing('c', 'a', 'b'), [
			[0, 1],
			[1, 2],
			[2, 0, 'moved'],
		]);
		expect(left(moved, {})).toHaveLength(1);
		expect(left(moved, { ingredients: [row('c', 2), row('a', 0), row('b!', 1)] })).toEqual([]);
	});

	it('says a Source gained its link, its words the same', () => {
		const text = 'https://a.example/r';
		const linked = changedSince({ source: { text, link: null } }, { source: { text, link: text } });
		expect(left(linked, {})).toHaveLength(1);
		expect(left(linked, { source: { text, link: text } })).toEqual([]);
	});

	it('says which of two like Steps lost its photo', () => {
		const stir = (photo: string | null) => ({ kind: 'step' as const, text: 'Stir.', photo });
		const off = changedSince(
			{ steps: [stir('p1'), stir(null)] },
			{ steps: [stir(null), stir(null)] },
		);
		expect(left(off, {})).toHaveLength(1);
	});
});

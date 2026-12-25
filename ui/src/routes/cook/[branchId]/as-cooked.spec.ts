/**
 * What a cooking sends of a recipe stored before its texts had a limit (#967).
 */
import { describe, expect, it } from 'vitest';
import type { GetRecipeOutput } from '#lib/api/catalogue.js';
import { seed, serialise } from './as-cooked.svelte.js';

type Content = GetRecipeOutput['versions'][number]['content'];

const content = (over: Partial<Content> = {}): Content => ({
	title: 'Lemon tart',
	yield: { amount: '8', noun: 'servings' },
	prep_time_minutes: null,
	cook_time_minutes: null,
	note: 'x'.repeat(5000),
	main_photo: null,
	source: { text: 'An old notebook', link: null },
	nutrition: null,
	ingredients: [{ kind: 'ingredient', text: '3 lemons' }],
	steps: [{ kind: 'step', text: 'Bake it.', photo: null }],
	...over,
});

describe('what a cooking sends', () => {
	it('is the recipe as written where everything fits', () => {
		const sent = serialise(content(), seed(content(), null));
		expect(sent).toMatchObject({
			title: 'Lemon tart',
			yield: { amount: '8', noun: 'servings' },
			note: 'x'.repeat(5000),
			source: { text: 'An old notebook', link: null },
		});
	});

	it('is as much of each over-long text as the limit takes', () => {
		const long = content({
			title: 't'.repeat(300),
			yield: { amount: 'a'.repeat(300), noun: 'n'.repeat(300) },
			source: { text: 's'.repeat(3000), link: `https://example.com/${'l'.repeat(3000)}` },
		});
		const sent = serialise(long, seed(long, null));
		expect(sent.title).toBe('t'.repeat(200));
		expect(sent.yield).toEqual({ amount: 'a'.repeat(200), noun: 'n'.repeat(200) });
		expect(sent.source?.text).toHaveLength(2000);
		expect(sent.source?.link).toHaveLength(2048);
	});
});

/**
 * Which side the marks are read from, on a page of either kind. The older
 * Version's page draws its rows from `theirs` by name, so no screen test
 * would see the marks stand on the other side (#940).
 */
import { describe, expect, it } from 'vitest';
import { standIn } from '#lib/api/stand-in.js';
import { marking } from './marking.svelte';

const page = {
	kamosu: standIn({}).client,
	divergence: () => undefined,
	read: () => Promise.reject(new Error('nothing is read here')),
	lay: () => {},
	onToggled: () => {},
	onSaved: () => {},
};

describe('the side the marks are read from', () => {
	it('is the older one on an older version, and stays so on the next (#940)', () => {
		const marks = marking({ ...page, older: { field: () => '', prose: () => '' } });
		expect(marks.side).toBe('theirs');
		marks.reset();
		expect(marks.side).toBe('theirs');
	});

	it('is yours on a recipe, and yours again on the next', () => {
		const marks = marking(page);
		expect(marks.side).toBe('mine');
		marks.side = 'theirs';
		marks.reset();
		expect(marks.side).toBe('mine');
	});
});

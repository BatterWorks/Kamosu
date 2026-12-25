/**
 * Which side the marks are read from, on a page of either kind. The older
 * Version's page draws its rows from `theirs` by name, so no screen test
 * would see the marks stand on the other side (#940).
 */
import { afterEach, describe, expect, it } from 'vitest';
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

/** Made as a page makes it: what it watches ends with the page. */
const ends: (() => void)[] = [];
function made(of: Parameters<typeof marking>[0]) {
	let marks!: ReturnType<typeof marking>;
	ends.push($effect.root(() => void (marks = marking(of))));
	return marks;
}
afterEach(() => {
	for (const end of ends.splice(0)) end();
});

describe('the side the marks are read from', () => {
	it('is the older one on an older version, and stays so on the next (#940)', () => {
		const marks = made({ ...page, older: { field: () => '', prose: () => '' } });
		expect(marks.side).toBe('theirs');
		marks.reset();
		expect(marks.side).toBe('theirs');
	});

	it('is yours on a recipe, and yours again on the next', () => {
		const marks = made(page);
		expect(marks.side).toBe('mine');
		marks.side = 'theirs';
		marks.reset();
		expect(marks.side).toBe('mine');
	});
});

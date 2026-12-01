/**
 * The lines of a pasted recipe, and choosing the one its method starts at
 * (#763, option B of 1 December 2026). Both sheets that draw it have tests of
 * their own; what is here is the same in both: the names a screen reader
 * says, in every Language, where the caret goes, and the rows' tapped areas,
 * measured in Chrome (`docs/ux-rules.md`, U10).
 */

import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { locales, setLocale } from '#lib/paraglide/runtime.js';
import PasteCheck from '#lib/PasteCheck.svelte';
import type { ReadPastedRecipeOutput } from '#lib/api/catalogue.js';
import { CHROME_HOOK_MS, drawn, startChrome } from '../testing/chrome';
import { NARROWEST_PHONE } from '../../tools/sizes.mjs';

const PASTED: ReadPastedRecipeOutput = {
	title: 'Lemon drizzle loaf',
	lines: [
		{ kind: 'line', text: '225g butter, softened' },
		{ kind: 'section', text: 'For the drizzle' },
		{ kind: 'line', text: '1½ lemons, juiced' },
		{ kind: 'line', text: 'Beat the butter and sugar until pale.' },
		{ kind: 'line', text: 'Pour the drizzle over the warm cake.' },
	],
	boundary: 3,
	note: null,
};

const draw = () => render(PasteCheck, { props: { pasted: PASTED, boundary: PASTED.boundary } });
const rows = () => [...document.querySelectorAll<HTMLElement>('li button')];
const buttons = () => [...document.querySelectorAll<HTMLElement>('button')];

afterEach(() => setLocale('en', { reload: false }));

/** Long enough that the next tap is a tap of its own, and not a bounce. */
const past = () => new Promise((done) => setTimeout(done, 400));

describe('choosing the line the method starts at', () => {
	it('reads as plain text until it is asked for, and again after Cancel', async () => {
		draw();
		expect(rows()).toHaveLength(0);
		expect(screen.getByText('Where the method starts')).toBeInTheDocument();

		const choose = screen.getByRole('button', { name: 'Choose the line' });
		choose.focus();
		await fireEvent.click(choose);
		expect(screen.getByText('Choose the line where the method starts')).toBeInTheDocument();
		expect(rows()).toHaveLength(5);
		expect(screen.queryByRole('button', { name: /^A line/ })).not.toBeInTheDocument();

		// The caret stayed on the button, which is Cancel now.
		expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
		await past();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(rows()).toHaveLength(0);
		expect(screen.getAllByRole('list').map((list) => list.children.length)).toEqual([3, 2]);
	});

	it('passes over the second tap of a bounce, which lands on what took the place of the first', async () => {
		draw();
		await fireEvent.click(screen.getByRole('button', { name: 'Choose the line' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(rows()).toHaveLength(5);

		await past();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await fireEvent.click(screen.getByRole('button', { name: /^A line later/ }));
		expect(screen.getAllByRole('list').map((list) => list.children.length)).toEqual([3, 2]);

		await past();
		await fireEvent.click(screen.getByRole('button', { name: /^A line later/ }));
		await fireEvent.click(screen.getByRole('button', { name: /^A line earlier/ }));
		await fireEvent.click(screen.getByRole('button', { name: /^A line earlier/ }));
		expect(screen.getAllByRole('list').map((list) => list.children.length)).toEqual([2, 3]);
	});

	it('marks the line it starts at now, and moves it to the one chosen', async () => {
		draw();
		await fireEvent.click(screen.getByRole('button', { name: 'Choose the line' }));
		expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([
			null,
			null,
			null,
			'true',
			null,
		]);

		await fireEvent.click(rows()[1]!);
		await tick();
		expect(rows()).toHaveLength(0);
		expect(screen.getAllByRole('list').map((list) => list.children.length)).toEqual([1, 4]);
		// The row that was pressed is text now: the caret is on what moved.
		expect(screen.getByRole('heading', { name: 'Method' })).toHaveFocus();
	});

	it.each(locales)('says the line with what it does, in %s', async (locale) => {
		setLocale(locale, { reload: false });
		draw();
		const [earlier, later, choose] = buttons();
		expect(earlier).toHaveAccessibleName(expect.stringContaining('1½ lemons, juiced'));
		expect(later).toHaveAccessibleName(
			expect.stringContaining('Beat the butter and sugar until pale.'),
		);
		// What is seen on a button opens what is said of it.
		for (const button of [earlier!, later!]) {
			expect(button.getAttribute('aria-label')).toMatch(
				new RegExp(`^${button.textContent!.trim()}`),
			);
		}

		await fireEvent.click(choose!);
		const names = rows().map((row) => row.getAttribute('aria-label') ?? '');
		expect(names).toHaveLength(PASTED.lines.length);
		names.forEach((name, i) => {
			const line = PASTED.lines[i]!.text;
			expect(name).toContain(line);
			// What it does as well as the line.
			expect(name.replace(line, '').length).toBeGreaterThan(10);
		});
	});

	it('names the line a move takes across, down to the last', async () => {
		draw();
		await fireEvent.click(screen.getByRole('button', { name: /^A line later/ }));
		const later = screen.getByRole('button', {
			name: 'A line later, moving to the ingredients: Pour the drizzle over the warm cake.',
		});
		await fireEvent.click(later);
		expect(screen.getByText('No method yet.')).toBeInTheDocument();
		expect(later).toBeDisabled();
	});
});

describe('the tapped areas', () => {
	let browser: Browser;
	beforeAll(async () => {
		browser = await startChrome();
	}, CHROME_HOOK_MS);
	afterAll(async () => {
		await browser?.close();
	}, CHROME_HOOK_MS);

	it.each(locales)('are 48 tall and overlap none, in %s', async (locale) => {
		setLocale(locale, { reload: false });
		draw();
		const reading = document.body.innerHTML;
		await fireEvent.click(buttons()[2]!);
		for (const markup of [reading, document.body.innerHTML]) {
			const page = await drawn(browser, `<div style="padding: 20px">${markup}</div>`, {
				size: NARROWEST_PHONE,
				lang: locale,
			});
			try {
				const areas = await page.evaluate(() =>
					[...document.querySelectorAll('button')].map((button) => {
						const box = button.getBoundingClientRect();
						const round = window.getComputedStyle(button, '::after');
						// The round counts from inside the 1px border.
						const reach = (side: string) => (round.content === 'none' ? 0 : -parseFloat(side) - 1);
						return {
							x: box.left - reach(round.left),
							right: box.right + reach(round.right),
							top: box.top - reach(round.top),
							bottom: box.bottom + reach(round.bottom),
						};
					}),
				);
				expect(areas.length).toBeGreaterThan(2);
				for (const [i, a] of areas.entries()) {
					expect(a.bottom - a.top).toBeGreaterThanOrEqual(48);
					expect(a.right - a.x).toBeGreaterThanOrEqual(48);
					expect(a.right).toBeLessThanOrEqual(NARROWEST_PHONE[0]!);
					for (const b of areas.slice(i + 1)) {
						// Laid out in fractions of a pixel: touching is not overlapping.
						const apart =
							a.right <= b.x || b.right <= a.x || a.bottom <= b.top || b.bottom <= a.top;
						expect(apart).toBe(true);
					}
				}
			} finally {
				await page.close();
			}
		}
	});

	it('a line with no place to break stays inside the sheet', async () => {
		render(PasteCheck, {
			props: {
				pasted: { ...PASTED, lines: [{ kind: 'line', text: 'x'.repeat(80) }, ...PASTED.lines] },
				boundary: 4,
			},
		});
		await fireEvent.click(buttons()[2]!);
		const page = await drawn(
			browser,
			`<div style="padding: 20px">${document.body.innerHTML}</div>`,
			{
				size: NARROWEST_PHONE,
			},
		);
		try {
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
				NARROWEST_PHONE[0],
			);
		} finally {
			await page.close();
		}
	});
});

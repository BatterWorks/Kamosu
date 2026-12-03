/**
 * The heading of the week's meals with no day stands inside its box on the
 * phone, in every Language (#756).
 *
 * On the phone layout that heading stood in the 52px column each day's name
 * stands in. "CUALQUIER" in Spanish and "N'IMPORTE" in French are wider than
 * that in the label style, and a word does not wrap, so the heading started
 * left of its grey box and ran into the sentence beside it. It now stands on
 * a line of its own across the top of the box, and its + stays in the column,
 * lined up with the days' + below.
 *
 * jsdom lays nothing out, so the screen is drawn as the other tests draw it
 * and measured in Chrome (`src/testing/chrome.ts`), at the narrowest phone
 * and the photographed one, at the ordinary text size and the largest (#228).
 */

import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/svelte';
import { getLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime.js';
import type { GetMealPlanInput, GetMealPlanOutput } from '#lib/api/catalogue.js';
import { addDays, mondayOf, today } from '#lib/plan-days.js';
import { m } from '#lib/paraglide/messages.js';
import { renderScreen } from '../../testing/render';
import { CHROME_HOOK_MS, drawn, startChrome } from '../../testing/chrome';
import { NARROWEST_PHONE, SIZES } from '../../../tools/sizes.mjs';
import Page from './+page.svelte';

type Meal = GetMealPlanOutput['planned_meals'][number];

const monday = mondayOf(today());

const meal = (over: Partial<Meal>): Meal => ({
	planned_meal_id: 'pm_0000000000000001',
	week: monday,
	day: null,
	position: 0,
	branch_id: 'b_korean',
	words: null,
	title: 'Korean Fried Chicken',
	gone: false,
	planned_yield: null,
	written_yield: { amount: '4', noun: 'servings' },
	yield_nouns: { one: 'serving', many: 'servings' },
	main_photo: null,
	sent_factor: null,
	sent_at: null,
	cooked: false,
	...over,
});

/** The week with no day empty, so the sentence stands beside the heading. */
const EMPTY = [meal({ day: addDays(monday, 2) })];
/** A meal in the week with no day, so a row stands beside the heading. */
const HELD = [meal({}), meal({ planned_meal_id: 'pm_0000000000000002', day: addDays(monday, 2) })];

/** The root at the ordinary text size and at the largest, 16 × 1.35. */
const TEXT_SIZES = ['16px', '21.6px'];

let browser: Browser;
beforeAll(async () => {
	browser = await startChrome();
}, CHROME_HOOK_MS);
afterAll(async () => {
	await browser?.close();
}, CHROME_HOOK_MS);

/** The Plan's markup on the phone layout in `language`, its week drawn. */
async function markupIn(language: Locale, meals: Meal[]): Promise<string> {
	const before = getLocale();
	setLocale(language, { reload: false });
	try {
		renderScreen(Page, {
			get_meal_plan: ({ from }: GetMealPlanInput) => ({
				planned_meals: from === monday ? meals : [],
			}),
		});
		await screen.findAllByText(m.plan_any_day());
		return document.body.innerHTML;
	} finally {
		cleanup();
		setLocale(before, { reload: false });
	}
}

/**
 * What is wrong with the heading at `size`, as plain sentences: its words
 * outside the grey box, its words within 4px of what stands beside or below
 * it, a + out of line with the days' + below, and meals out of line with the
 * days' meals. Empty when nothing is.
 */
async function faults(
	markup: string,
	language: Locale,
	size: readonly number[],
	rootFontSize: string,
) {
	const page = await drawn(browser, markup, { size, lang: language, rootFontSize });
	try {
		return await page.evaluate(() => {
			const found: string[] = [];
			const box = document.querySelector('section.bg-ground-2')!;
			const heading = box.querySelector('h2')!;
			/** Where the visible words under `root` stand, leaving out `skip`. */
			const wordsIn = (root: Element, skip?: Element) => {
				const rects: DOMRect[] = [];
				const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
				for (let node = walker.nextNode(); node; node = walker.nextNode()) {
					if (skip?.contains(node) || node.parentElement?.closest('.sr-only')) continue;
					const range = document.createRange();
					range.selectNodeContents(node);
					rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 1));
				}
				return rects;
			};
			const words = wordsIn(heading);
			const edge = box.getBoundingClientRect();
			for (const word of words) {
				if (word.left < edge.left || word.right > edge.right || word.top < edge.top) {
					found.push(`a line of the heading runs outside its box`);
				}
			}
			// What stands by it as a reader sees it: the words, the buttons and
			// the pictures, not the padding round them.
			const beside = wordsIn(box, heading);
			for (const el of box.querySelectorAll('button, img')) {
				beside.push(el.getBoundingClientRect());
			}
			for (const word of words) {
				for (const other of beside) {
					const apart = Math.max(
						other.left - word.right,
						word.left - other.right,
						other.top - word.bottom,
						word.top - other.bottom,
					);
					if (apart < 4) found.push(`the heading comes within ${apart}px of what stands by it`);
				}
			}
			// Each section's own + is the button that reads "+" alone.
			const pluses = [...document.querySelectorAll('section')].flatMap((section) =>
				[...section.querySelectorAll('button')].filter((b) => b.textContent?.trim() === '+'),
			);
			const lefts = new Set(pluses.map((plus) => Math.round(plus.getBoundingClientRect().left)));
			if (lefts.size !== 1) found.push(`the + buttons stand at ${[...lefts].join(', ')}px`);
			// And what each holds, a list of meals or the sentence, starts at one place.
			const rows = new Set(
				[...document.querySelectorAll('section ul, section p.flex-1')].map((el) =>
					Math.round(el.getBoundingClientRect().left),
				),
			);
			if (rows.size !== 1) found.push(`the meals stand at ${[...rows].join(', ')}px`);
			return found;
		});
	} finally {
		await page.close();
	}
}

describe("the heading of the week's meals with no day, on the phone", () => {
	for (const language of locales) {
		for (const [name, meals] of [
			['empty', EMPTY],
			['holding a meal', HELD],
		] as const) {
			it(`stands inside its box in ${language}, ${name}`, async () => {
				const markup = await markupIn(language, meals);
				for (const size of [NARROWEST_PHONE, SIZES.phone]) {
					for (const text of TEXT_SIZES) {
						expect({ size, text, faults: await faults(markup, language, size, text) }).toEqual({
							size,
							text,
							faults: [],
						});
					}
				}
			});
		}
	}
});

/**
 * Every place's word fits its tab and the rail, and the header its row, at
 * every text size a reader can set (#600, #608, #655).
 *
 * The words grow with the reader's text size, and the bar, the rail and the
 * header grow no wider. At the type unit's 1.35px top, in spaced capitals, "COOKED"
 * ran off a 360px phone and "SHOPPING" out of the 88px rail. Closing the words
 * up then set two side by side in the bar touching, "SHOPPINGCOOKED", so the
 * space between two words is held here too. At the ordinary size French
 * touched on a 360px phone, and #608 left it so. The audit of November 2026
 * rated that (G11), so since #655 the ordinary size is held with the rest.
 *
 * The bar, the rail and the header are drawn here as the tests draw them, in
 * each Language, and measured in Chrome (`src/testing/chrome.ts`) with the
 * root at each size from 16px to 21.6px, 16 × 1.35.
 *
 * The room kept clear of the bar is held here too: what is fixed to the foot
 * of a phone screen, and the end of every page, against the bar itself (#934).
 */

import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { cleanup, render } from '@testing-library/svelte';
import { getLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime.js';
import Carrying from '../../routes/recipes/[branchId]/Carrying.svelte';
import type { Marking } from '../../routes/recipes/[branchId]/marking.svelte';
import Header from './Header.svelte';
import Screen from './Screen.svelte';
import TabBar from './TabBar.svelte';
import Sidebar from './Sidebar.svelte';
import { CHROME_HOOK_MS, drawn, startChrome } from '../../testing/chrome';
import { AUDIT_PHONES, NARROWEST_PHONE, SIZES } from '../../../tools/sizes.mjs';

/**
 * The root sizes a reader's text can take, every tenth of a pixel from the
 * ordinary 16px to the largest, 21.6px. Where a word breaks onto a second
 * line the space beside it jumps, so a coarser step can step over a size where
 * two words meet or one breaks.
 */
const TEXT_SIZES = (() => {
	const ordinary = 160; // tenths of a pixel: the root at type unit 1px
	const largest = 216; // 16 × 1.35, the type unit's top in `ui/src/app.css`
	return Array.from({ length: largest - ordinary + 1 }, (_, i) => `${(ordinary + i) / 10}px`);
})();
/**
 * The least space between two words side by side, in CSS pixels, the same
 * in every Language: before #605, two pairs of Dutch words touched on a
 * 360px phone.
 */
const APART = 4;
/** The narrowest phone the bar is held to, and the phone every tool draws. */
const PHONES = { 'a 360px phone': NARROWEST_PHONE, 'a 390px phone': SIZES.phone };

let browser: Browser;
beforeAll(async () => {
	browser = await startChrome();
}, CHROME_HOOK_MS);
afterAll(async () => {
	await browser?.close();
}, CHROME_HOOK_MS);

/** What `draw` puts on the page in `language`, the interface left in the one it was in. */
function markupIn(language: Locale, draw: () => unknown): string {
	const before = getLocale();
	setLocale(language, { reload: false });
	try {
		draw();
		return document.body.innerHTML;
	} finally {
		cleanup();
		setLocale(before, { reload: false });
	}
}

const tabBar = () => render(TabBar, { props: { pathname: '/' } });
const rail = () => render(Sidebar, { props: { pathname: '/' } });

/**
 * What is wrong with the navigation's words at each text size, in CSS
 * pixels, keyed by the root size: each place whose word runs past either
 * side of its link inside the link's border, where the current place's line
 * is drawn, or past the screen, with how far; each whose word breaks onto a
 * second line; and each two words side by side less than `APART` apart, with
 * how far apart. A word is measured itself rather than by its link's scroll
 * width, which counts only the right of a centred word's overflow, in whole
 * pixels. One page is drawn and its root's size changed, which lays it out
 * again, and each place in turn is made the current one, whose word is bold.
 */
async function faults(markup: string, language: Locale, size: readonly number[]) {
	const page = await drawn(browser, markup, { size, lang: language, rootFontSize: TEXT_SIZES[0] });
	try {
		return await page.evaluate(
			([apart, textSizes]) => {
				const found: Record<string, number> = {};
				const links = [...document.querySelectorAll<HTMLElement>('.place-link')];
				for (const textSize of textSizes) {
					document.documentElement.style.fontSize = textSize;
					for (const current of links) {
						for (const link of links) link.removeAttribute('aria-current');
						current.setAttribute('aria-current', 'page');
						const at = `${textSize}, on ${current.textContent?.trim()}`;
						const words: { name: string; box: DOMRect }[] = [];
						for (const link of links) {
							const name = link.textContent?.trim() ?? '';
							// The word is the link's last child, after its icon.
							const range = document.createRange();
							range.selectNodeContents(link.lastChild ?? link);
							const box = range.getBoundingClientRect();
							const style = getComputedStyle(link);
							const edges = link.getBoundingClientRect();
							const left = Math.max(edges.left + parseFloat(style.borderLeftWidth), 0);
							const right = Math.min(
								edges.right - parseFloat(style.borderRightWidth),
								document.documentElement.clientWidth,
							);
							const past = Math.max(left - box.left, box.right - right);
							if (past > 0) found[`${at}: ${name} cut`] = past;
							const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
							if (lines > 1) found[`${at}: ${name} on two lines`] = lines;
							words.push({ name, box });
						}
						for (const [i, { name, box }] of words.slice(1).entries()) {
							const before = words[i];
							const sideBySide = box.top < before.box.bottom && before.box.top < box.bottom;
							const gap = box.left - before.box.right;
							if (sideBySide && gap < apart) found[`${at}: ${before.name} and ${name} touch`] = gap;
						}
					}
				}
				return found;
			},
			[APART, TEXT_SIZES] as const,
		);
	} finally {
		await page.close();
	}
}

describe('the navigation at every text size', () => {
	for (const language of locales) {
		for (const [phone, size] of Object.entries(PHONES)) {
			it(`fits every word of the tab bar in ${language} on ${phone}`, async () => {
				expect(await faults(markupIn(language, tabBar), language, size)).toEqual({});
			});
		}
		it(`fits every word of the rail in ${language}`, async () => {
			expect(await faults(markupIn(language, rail), language, SIZES['mini-sideways'])).toEqual({});
		});
	}

	it.each([
		['the tab bar', tabBar, SIZES.phone],
		['the rail', rail, SIZES['mini-sideways']],
	])(
		'reads at a contrast that passes in %s, and lights the current place (H5)',
		async (_, draw, size) => {
			const page = await drawn(browser, markupIn('en', draw), { size });
			try {
				const colours = await page.evaluate(() =>
					[...document.querySelectorAll<HTMLElement>('.place-link')].map((link) => {
						const own = getComputedStyle(link).backgroundColor;
						const bar = getComputedStyle(link.closest('nav')!).backgroundColor;
						return {
							current: link.hasAttribute('aria-current'),
							text: getComputedStyle(link).color,
							weight: Number(getComputedStyle(link).fontWeight),
							lit: own !== bar && own !== 'rgba(0, 0, 0, 0)',
							ground: own === 'rgba(0, 0, 0, 0)' ? bar : own,
						};
					}),
				);
				expect(colours.filter(({ current }) => current)).toHaveLength(1);
				for (const { current, lit, weight } of colours) {
					expect({ lit, bold: weight >= 700 }).toEqual({ lit: current, bold: current });
				}
				// WCAG's AA for text of this size is 4.5, and 5.8 was found faint (H5),
				// so this holds AAA's 7.
				for (const { text, ground } of colours) expect(contrast(text, ground)).toBeGreaterThan(7);
			} finally {
				await page.close();
			}
		},
	);
});

describe('the header at every text size', () => {
	for (const language of locales) {
		for (const [which, props] of Object.entries({
			'with the way into Settings': { onSettings: false },
			'on Settings': { onSettings: true },
			'for somebody not yet in the app': { onSettings: false, bare: true },
		})) {
			it(`holds its words whole on a 360px phone in ${language}, ${which}`, async () => {
				const markup = markupIn(language, () => render(Header, { props }));
				const page = await drawn(browser, markup, {
					size: NARROWEST_PHONE,
					lang: language,
					rootFontSize: TEXT_SIZES[0],
				});
				try {
					const found = await page.evaluate((textSizes) => {
						const wrong: string[] = [];
						const row = document.querySelector<HTMLElement>('header > *')!;
						for (const textSize of textSizes) {
							document.documentElement.style.fontSize = textSize;
							// What `just ux-measure` counts as cut off.
							for (const el of row.querySelectorAll<HTMLElement>('*')) {
								const { overflowX, overflowY } = getComputedStyle(el);
								if (
									el instanceof SVGElement ||
									el instanceof HTMLImageElement ||
									(overflowX === 'visible' && overflowY === 'visible')
								)
									continue;
								wrong.push(`${textSize}: ${el.tagName} hides what runs past it`);
							}
							let reach = 0;
							for (const part of row.children) {
								const box = part.getBoundingClientRect();
								if (box.left < reach)
									wrong.push(`${textSize}: ${part.textContent?.trim()} overlaps`);
								// The words themselves: a small button's invisible round runs past it.
								const words = document.createRange();
								words.selectNodeContents(part);
								const held = words.getBoundingClientRect();
								if (held.left < box.left || held.right > box.right + 0.5)
									wrong.push(`${textSize}: ${part.textContent?.trim()} runs out of its box`);
								reach = box.right;
							}
							if (reach > document.documentElement.clientWidth - 20)
								wrong.push(`${textSize}: past the gutter`);
						}
						return wrong;
					}, TEXT_SIZES);
					expect(found).toEqual([]);
				} finally {
					await page.close();
				}
			});
		}
	}

	it('leaves the page at least 85% of the first screenful, with the tab bar (Room, limit 15%)', async () => {
		const bars = markupIn('en', () => {
			render(Header, { props: { onSettings: false } });
			tabBar();
		});
		const [width, height] = AUDIT_PHONES['phone-402'];
		const page = await drawn(browser, bars, { size: [width, height] });
		try {
			const covered = await page.evaluate(
				() =>
					document.querySelector('header')!.getBoundingClientRect().height +
					document.querySelector('nav')!.getBoundingClientRect().height,
			);
			expect(covered / height).toBeLessThanOrEqual(0.15);
		} finally {
			await page.close();
		}
	});
});

/**
 * The stylesheet took the bar for 48px high while it was drawn at 66.5, so the
 * tray of unsaved lines covered the top of its icons, and the end of every
 * page stood 13.5px above it in place of 32 (#934).
 */
describe('the room kept for the tab bar', () => {
	/** `--spacing-8`, the step of air between a page's end and the bar. */
	const AIR = 32;
	/** The ordinary text size, the middle one and the largest: the bar grows evenly between. */
	const SIZES_READ = [0, 0.5, 1].map((at) => TEXT_SIZES[at * (TEXT_SIZES.length - 1)]);
	const raw = (html: string) => createRawSnippet(() => ({ render: () => html }));
	/** One line carried across and not saved, which is when the tray stands. */
	const carried = { taken: new Map([['line', {}]]) } as unknown as Marking;

	for (const language of locales) {
		it.each([...Object.entries(PHONES), ['a 402px phone', AUDIT_PHONES['phone-402']] as const])(
			`is what the bar takes in ${language} on %s`,
			async (_, size) => {
				const markup = markupIn(language, () => {
					render(Screen, {
						props: { title: 'Soba', children: raw('<p id="last" style="height: 1200px"></p>') },
					});
					render(Carrying, { props: { marking: carried, otherKitchen: 'Camille' } });
					// Tall as a Demo's strip is, and drawn only when the page is a Demo's.
					render(TabBar, {
						props: {
							pathname: '/recipes',
							above: raw('<div id="strip" class="demo-strip"></div>'),
						},
					});
				});
				const page = await drawn(browser, markup, { size, lang: language });
				const chrome = await page.context().newCDPSession(page);
				try {
					for (const homeIndicator of [0, 34]) {
						await chrome.send('Emulation.setSafeAreaInsetsOverride', {
							insets: { bottom: homeIndicator },
						});
						for (const demo of [false, true]) {
							const found = await page.evaluate(
								([demo, textSizes]) => {
									const root = document.documentElement;
									root.classList.toggle('demo-strip-shown', demo);
									document.getElementById('strip')!.style.display = demo ? '' : 'none';
									return textSizes.map((textSize) => {
										root.style.fontSize = textSize;
										window.scrollTo(0, root.scrollHeight);
										const bar = document.querySelector('nav')!.parentElement!;
										const top = bar.getBoundingClientRect().top;
										const foot = (el: Element) => el.getBoundingClientRect().bottom;
										return {
											textSize,
											safeArea: parseFloat(
												getComputedStyle(document.querySelector('nav')!).paddingBottom,
											),
											trayToBar: top - foot(document.querySelector('.bottom-tabbar')!),
											pageToBar: top - foot(document.getElementById('last')!),
										};
									});
								},
								[demo, SIZES_READ] as const,
							);
							for (const { textSize, safeArea, trayToBar, pageToBar } of found) {
								const where = `${textSize}, home indicator ${homeIndicator}, demo ${demo}`;
								expect(safeArea, where).toBe(Math.max(8, homeIndicator));
								// Chrome lays out in 64ths of a pixel, and a sum may round by one.
								// It scrolls to a whole pixel, so the page's end may stand part of one off.
								expect(Math.abs(trayToBar), `the tray, ${where}`).toBeLessThan(0.05);
								expect(Math.abs(pageToBar - AIR), `the page's end, ${where}`).toBeLessThan(1);
							}
						}
					}
				} finally {
					await page.close();
				}
			},
		);
	}
});

/** The contrast of two opaque colours as Chrome writes them, WCAG's ratio. */
function contrast(one: string, other: string): number {
	const luminance = (colour: string) => {
		const [r, g, b] = (colour.match(/[\d.]+/g) ?? [])
			.slice(0, 3)
			.map((v) => Number(v) / 255)
			.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
	return (light + 0.05) / (dark + 0.05);
}

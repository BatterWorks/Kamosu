/**
 * The header, at the seam (#102, #218, #655).
 *
 * What this guards is #102's complaint: the header used to be a logo that
 * was secretly a settings button, because the only thing naming its destination
 * was hidden from everyone who can see. #218 made the way in a gear with no
 * word, and the audit of November 2026 found nobody could say what it opened
 * (H6), so since #655 the word stands beside it. What the eye gets is asked
 * through `painted()`, which strips `.sr-only` first, so a test cannot stay
 * green on a word only a screen reader hears.
 *
 * The header takes no client. That is not an accident of testing but the design
 * (ADR 0027): nothing about a Kitchen reaches it, so no number of Kitchens can
 * change it. The Kitchen half of the criterion is proved where a Kitchen count
 * is real — on the Settings screen, in `settings.svelte.spec.ts`.
 */

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import Header from './Header.svelte';
import { m } from '#lib/paraglide/messages.js';

function header(onSettings = false, bare = false) {
	render(Header, { props: { onSettings, bare } });
}

/** The way into Settings, by the word anybody reads on it. */
function way(): HTMLElement {
	return screen.getByRole('link', { name: m.open_settings() });
}

/**
 * What the eye gets: the element's text with every `sr-only` descendant
 * removed, whitespace flattened. A clone, so the rendered DOM is untouched.
 */
function painted(element: HTMLElement): string {
	const copy = element.cloneNode(true) as HTMLElement;
	copy.querySelectorAll('.sr-only').forEach((hidden) => hidden.remove());
	return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('the header', () => {
	it('holds one way into Settings: a gear with its word beside it', () => {
		header();

		expect(way()).toHaveAttribute('href', '/settings');
		expect(painted(way())).toBe(m.open_settings());
		expect(way().querySelector('svg')).not.toBeNull();
	});

	it('draws that way as the shared small button, which is tapped at 48px', () => {
		header();

		expect(way().className).toContain('quiet-button');
	});

	it('carries the mark and the name, and tapping them goes Home', () => {
		header();

		expect(screen.getAllByRole('link')).toHaveLength(2);
		const home = screen.getByRole('link', { name: `${m.app_name()}, ${m.nav_home()}` });
		expect(home).toHaveAttribute('href', '/');
		expect(home.querySelector('img')).not.toBeNull();
		expect(painted(home)).toBe(m.app_name());
	});

	it('paints the name and the word Settings, and nothing else', () => {
		header();

		// Pinned whole, which is what forbids a Kitchen's name — or anything
		// else — quietly appearing here later. ADR 0027 rules out a switcher,
		// and filtering by Kitchen lives on the Recipes shelf (#62).
		expect(painted(screen.getByRole('banner'))).toBe(`${m.app_name()} ${m.open_settings()}`);
	});

	it('scrolls away with the page rather than staying at the top (#218)', () => {
		header();

		expect(screen.getByRole('banner').className).not.toContain('sticky');
	});

	it('is the current page on Settings, and drops the expanding name there', () => {
		header(true);

		expect(way()).toHaveAttribute('aria-current', 'page');
		// Naming both halves of an expanding pair on one screen is not a pair
		// (ADR 0012): on Settings the button *is* the page.
		expect(way().getAttribute('style') ?? '').not.toContain('view-transition-name');
	});

	it('is the other half of the expanding pair everywhere else', () => {
		header();

		// The same name the Settings screen puts on its title, which is what
		// makes the button grow into the page rather than the screen swapping.
		expect(way().getAttribute('style')).toContain('view-transition-name: settings');
		expect(way().getAttribute('style')).toContain('view-transition-class: expanding');
		expect(way()).not.toHaveAttribute('aria-current');
	});

	it('drawn bare, for somebody not yet in the app, holds the name and no door at all', () => {
		header(false, true);

		expect(screen.queryByRole('link')).toBeNull();
		expect(painted(screen.getByRole('banner'))).toBe(m.app_name());
	});
});

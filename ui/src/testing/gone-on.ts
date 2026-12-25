/** The cook leaves the page under test for the library, where a refusal is said (#945). */
import { cleanup, render, screen } from '@testing-library/svelte';
import Unsaid from '#lib/Unsaid.svelte';

export function goesOn(): void {
	cleanup();
	render(Unsaid, { props: { pathname: '/recipes' } });
}

/** The card there, by what it says did not happen. */
export const saidThere = (name: string) => screen.findByRole('alert', { name });

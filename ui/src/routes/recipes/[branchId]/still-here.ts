/**
 * Whether the piece of the page that asked for something is still on it when
 * the answer comes (#946). An edit screen left by Cancel, a sheet closed, and a
 * page gone to the cooking screen are all gone, and the address cannot say so:
 * it may name the same recipe, and another edit screen may stand there.
 *
 * Call it once as the component is made, and what it returns as each answer
 * comes. The page closes a screen or a sheet, and goes to a Copy, only where
 * what asked is still here. Otherwise it reads the recipe again, and what the
 * cook opened since stays open.
 */
import { onDestroy } from 'svelte';

export function stillOnThePage(): () => boolean {
	let here = true;
	onDestroy(() => (here = false));
	return () => here;
}

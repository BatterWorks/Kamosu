<!--
	The shell's top on the phone layout: Kamosu's mark and name on the left, and
	the one way into Settings on the right (#102). The wide layout draws the
	sidebar in its place, which lists Settings itself (#194).

	One row of 48px (#655, option A of 1 December 2026, the prototype's
	`A-2-en-home.html`). It was 72 until then, and with the tab bar it took
	16.9% of a phone's first screenful, over the 15% the rules allow (U7).

	The way in is a gear with its word, a `quiet-button` (#655). It was the
	*You* card from #102 and a gear with no word from #218 until the audit of
	November 2026: nobody could say whether a bare gear opened the app's
	settings or the recipe's options (H6). On Settings and its pages it is
	filled, which says where the cook is (G3). The way back is the arrow
	(`way-back.ts`), which Settings carries too since #655.

	The mark and the name go Home, as a name at the top of a page is expected
	to (#655). The audit asked whether they were Home or decoration (H6), and a
	tap now answers. #102 took their link away because it went to Settings,
	which nothing said.

	No Kitchen is named here at any number of Kitchens. ADR 0027 ruled out a
	switcher, and filtering by Kitchen already lives where it belongs — as chips
	on the Recipes shelf (#62).

	The header scrolls away with the page (#218): it held nothing a reader of
	a long recipe needed. The way back on such a page is the arrow (#219),
	which stays.

	Nothing here is cut short: the words are short in every Language, and
	`navigation-fits.spec.ts` holds them whole on a 360px phone at every text
	size.

	The way into Settings is also the shell's expanding pair: it and the
	Settings screen's title share `view-transition-name: settings`, so it grows
	into the page rather than the screen swapping (ADR 0012). On Settings itself
	it *is* the page, so it drops the name — naming both halves of a pair on one
	screen is not a pair.

	On a page somebody reads before they are in the app (the account form, an
	Invite, a recovery link), the header is drawn `bare`: the mark and the
	name, which open nothing, and no way into a Settings that cannot load
	(#218, #214).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settings } from './places';

	interface Props {
		/** Whether Settings or a page its menu opens is on screen, which fills the button. */
		onSettings: boolean;
		/** Drawn for somebody not yet in the app: the mark and the name, no way in. */
		bare?: boolean;
	}

	let { onSettings, bare = false }: Props = $props();
</script>

{#snippet name()}
	<img src="/assets/img/kamosu-mark.svg" alt="" class="h-[28px] w-[28px] shrink-0 rounded-sm" />
	{m.app_name()}
{/snippet}

<header class="border-b border-rule bg-ground pt-safe">
	<div class="mx-auto flex min-h-12 max-w-2xl items-center justify-between gap-3 px-gutter">
		{#if bare}
			<span class="header-name">{@render name()}</span>
		{:else}
			<a href="/" aria-label="{m.app_name()}, {m.nav_home()}" class="header-name">
				{@render name()}
			</a>
			<a
				href={settings.href}
				aria-current={onSettings ? 'page' : undefined}
				class="quiet-button shrink-0 gap-2 text-accent"
				style={onSettings
					? undefined
					: 'view-transition-name: settings; view-transition-class: expanding'}
			>
				<svg
					viewBox="0 0 24 24"
					aria-hidden="true"
					class="h-[20px] w-[20px] shrink-0"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path d={settings.path} />
				</svg>
				{settings.label()}
			</a>
		{/if}
	</div>
</header>

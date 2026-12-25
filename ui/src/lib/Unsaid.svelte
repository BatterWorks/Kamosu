<!--
	What Kamosu refused once the cook had gone on, said at the top of whatever
	page is open (#945, option A, chosen on its prototype).

	The title names the recipe, so nobody reads it as being about the one on
	screen. A refused save hands the words back: its main button opens the edit
	screen as it was left. Any other act leads to its recipe, where it can be
	tried again.

	`Notices` stands aside while this shows (U7). It is not drawn over the
	cooking screen, and waits for an edit screen to close, since what it leads to
	is another page.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import Notice from '#lib/offline/Notice.svelte';
	import { mistake } from '#lib/mistake.svelte.js';
	import Refusal from '#lib/Refusal.svelte';
	import { putAway, theUnsaid, wantBack, type Refused } from '#lib/unsaid.svelte.js';

	interface Props {
		/** Where the reader is, handed down as `Arrived`'s is. */
		pathname: string;
	}

	let { pathname }: Props = $props();

	/** After what Kamosu itself got wrong, which outranks it: one card at a time (U7). */
	const refused = $derived(mistake.made === undefined ? theUnsaid() : undefined);

	const pageOf = ({ branchId }: Refused) => `/recipes/${branchId}`;

	function actionsFor(about: Refused) {
		if (about.draft) {
			return [
				{
					label: about.draft.meanwhile ? m.unsaid_see_changed() : m.unsaid_open_changes(),
					primary: true,
					act: () => {
						wantBack(about);
						void goto(pageOf(about));
					},
				},
				{ label: m.unsaid_drop_changes(), loses: true, act: () => putAway(about) },
			];
		}
		const gotIt = { label: m.notice_got_it(), act: () => putAway(about) };
		if (pathname === pageOf(about)) return [gotIt];
		return [
			{
				label: m.unsaid_open_recipe(),
				primary: true,
				act: () => {
					putAway(about);
					void goto(pageOf(about));
				},
			},
			gotIt,
		];
	}
</script>

{#if refused}
	<Notice title={refused.title} tone="warning" actions={actionsFor(refused)}>
		<p>
			<Refusal words={refused.why} />
			{#if refused.draft}{m.unsaid_words_kept()}{/if}
		</p>
	</Notice>
{/if}

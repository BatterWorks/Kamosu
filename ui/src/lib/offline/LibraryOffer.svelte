<!--
	What the phone says of a library it does not hold, on the card and in
	Settings alike: what fetching it costs, or that there is no storage left for
	it (#986).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { useRoom } from '#lib/room.svelte.js';
	import { readableSize, useLibrary } from './library.svelte';

	const room = useRoom();
	const library = useLibrary();
</script>

<p>
	{#if library.full}
		{room.wide ? m.offline_library_full_device() : m.offline_library_full()}
	{:else}
		{m.offline_library_body({ count: library.count, size: readableSize(library.bytes) })}
	{/if}
</p>

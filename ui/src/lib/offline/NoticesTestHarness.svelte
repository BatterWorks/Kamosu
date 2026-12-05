<!--
	Test-only: the cards as the layout places them, inside the provider, with a
	device of the test's choosing.
-->
<script lang="ts">
	import type { Component } from 'svelte';
	import type { KamosuClient } from '#lib/api/catalogue.js';
	import Kamosu from '#lib/shell/Kamosu.svelte';
	import Notices from './Notices.svelte';
	import type { Device } from './device.svelte';
	import type { Room } from '#lib/room.svelte.js';

	interface Props {
		client: KamosuClient;
		device: Device;
		room?: Room;
		/** A screen drawn under the cards, reading the same library. */
		below?: Component<Record<string, never>>;
	}

	let { client, device, room = 'phone', below: Below }: Props = $props();
</script>

<Kamosu {client} {room}>
	<Notices {device} />
	{#if Below}<Below />{/if}
</Kamosu>

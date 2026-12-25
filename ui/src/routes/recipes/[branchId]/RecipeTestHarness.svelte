<!--
	Test-only, for the same reason the Thread's harness exists: Recipe.svelte
	takes `branchId` as a real prop so a test can drive it directly, which the
	shared prop-less `renderScreen` helper cannot do.

	The card that says what was refused once the cook has gone on (#945) is drawn
	above it, as the layout draws it, and stays when the page is another one.
-->
<script lang="ts">
	import type { KamosuClient } from '#lib/api/catalogue.js';
	import type { FileFetcher } from '#lib/api/files.js';
	import type { Uploader } from '#lib/api/upload.js';
	import type { Device } from '#lib/offline/device.svelte.js';
	import type { Wanted } from '#lib/how-much.js';
	import Kamosu from '#lib/shell/Kamosu.svelte';
	import Unsaid from '#lib/Unsaid.svelte';
	import Recipe from './Recipe.svelte';

	interface Props {
		client: KamosuClient;
		/** The recipe the page is on, or none for a page that is no recipe's. */
		branchId: string | undefined;
		device?: Pick<Device, 'installed' | 'apple'>;
		files?: FileFetcher;
		/** Where a file handed over again goes (#279). */
		upload?: Uploader;
		/** The amount the address names (#486). */
		openAt?: Wanted;
	}

	let { client, branchId, device, files, upload, openAt }: Props = $props();
</script>

<Kamosu {client} {files} {upload}>
	<Unsaid pathname={branchId === undefined ? '/recipes' : `/recipes/${branchId}`} />
	{#if branchId !== undefined}
		<Recipe {branchId} {device} {openAt} />
	{/if}
</Kamosu>

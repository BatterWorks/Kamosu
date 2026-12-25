<!--
	Test-only: the page `AddOrImportTestHarness` stands for, which holds the add
	sheet's `Adding` and its own `mayMove`, as Recipes does (#998).
-->
<script lang="ts">
	import AddOrImport from './AddOrImport.svelte';
	import AddRecipe from './adding/AddRecipe.svelte';
	import { useAdding } from './adding/adding.svelte';
	import { stillToMove } from './still-here';

	const mayMove = stillToMove();
	const adding = useAdding(mayMove);
	let addRecipe = $state<AddRecipe | undefined>(undefined);
</script>

<AddRecipe {adding} bind:this={addRecipe} />
<AddOrImport title="Chicken curry" onlink={() => addRecipe?.open('link')} {mayMove} />

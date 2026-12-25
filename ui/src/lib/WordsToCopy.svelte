<!--
	What a cook wrote and Kamosu refused, where no screen can take it back: shown
	to be selected, beside the button that copies it (#993, #997).
-->
<script lang="ts">
	interface Props {
		typed: string;
	}

	let { typed }: Props = $props();
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<p
	class="mt-2 max-h-12 overflow-y-auto border-l-3 border-rule pl-3 break-words whitespace-pre-wrap select-text"
	tabindex="0"
>
	{typed}
</p>

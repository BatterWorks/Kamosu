<!--
	Asking for Kamosu's AI agent to read this recipe again (#279): option 2,
	"a panel of its own above the acts, which asks in place", as chosen on
	15 October 2026 (the decision is a comment on #279; the pages are
	`2-<state>.phone.html` in `.dev/prototypes/279-read-again/`).

	**It is drawn only where `can_read_recipe_again` says it can be read
	again, or that it needs the file handed over again**, read from the server
	each time (never from the phone, `reads.ts`). Everyone else sees nothing
	here: someone who sees the recipe through a Kitchen, an instance with no
	Runner, a recipe with nothing to read again, one received and never
	changed, a translation (#850), and one already read again, which a recipe
	is once (#279). The page draws none of it while an agent's Job stands on
	the recipe, since the card above Cook this says so.

	**It asks in place.** Reading again takes an agent minutes and costs
	whoever runs it, so the first press says so and asks; the second sends.
	Where Kamosu has deleted what the recipe was read from (#270), the press
	asks for the photo or the PDF again, shows it once as the add sheet does (#278),
	or takes the text pasted again.

	Offline, every button says what it waits for, as the other acts do.
-->
<script lang="ts">
	import { MOST_PAGES } from '#lib/adding/adding.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import Refusal from '#lib/Refusal.svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { useUpload } from '#lib/api/upload.js';
	import { OperationError } from '#lib/api/client.js';
	import { refusedElsewhere } from '#lib/unsaid.svelte.js';
	import NeedsServer from '#lib/offline/NeedsServer.svelte';
	import NoticeCard from '#lib/NoticeCard.svelte';
	import { Online } from '#lib/offline/device.svelte.js';
	import { ICON } from '#lib/adding/sources.js';
	import type { CanReadRecipeAgainOutput } from '#lib/api/catalogue.js';

	interface Props {
		branchId: string;
		/** The recipe's title, which a refusal said on another page names it by (#945). */
		title: string;
		/** Moved when the recipe is read again from the server, to ask again too. */
		asOf: number;
		/** Said with the Job once one is asked for. */
		asked: (jobId: string) => void;
	}

	let { branchId, title, asOf, asked }: Props = $props();

	const kamosu = useKamosu();
	const elsewhere = refusedElsewhere(() => ({ branchId, title }));
	const upload = useUpload();
	const uid = $props.id();
	const online = new Online();

	let answer = $state<CanReadRecipeAgainOutput | undefined>(undefined);
	$effect(() => {
		void asOf;
		const id = branchId;
		let current = true;
		kamosu
			.canReadRecipeAgain({ branch_id: id })
			.then((read) => {
				if (current) answer = read;
			})
			.catch((error: unknown) => {
				if (!(error instanceof OperationError)) throw error;
				// Out of reach: offer nothing rather than something it cannot vouch for.
				if (current) answer = undefined;
			});
		return () => {
			current = false;
		};
	});

	/** Where the panel is: at rest, asking, or taking what was read again. */
	type Step = 'rest' | 'asking' | 'choosing' | 'pasting';
	let step = $state<Step>('rest');
	/** What is handed over again: a PDF, or the photos, the pages in order (#452). */
	let chosen = $state<File[] | null>(null);
	let pasted = $state('');
	let sending = $state(false);
	let said = $state<string | undefined>(undefined);

	const offered = $derived(
		answer !== undefined && (answer.can_read_again || answer.reason === 'needs_the_file'),
	);
	const needsTheFile = $derived(answer?.reason === 'needs_the_file');
	const original = $derived(answer?.original ?? null);

	/** The site, as the page names it under the title: no scheme, no www. */
	const site = $derived.by(() => {
		if (!answer?.link) return '';
		try {
			return new URL(answer.link).hostname.replace(/^www\./, '');
		} catch {
			return answer.link;
		}
	});

	const lede = $derived(
		original === 'picture'
			? m.read_again_lede_picture()
			: original === 'pdf'
				? m.read_again_lede_pdf()
				: original === 'pasted_text'
					? m.read_again_lede_pasted_text()
					: m.read_again_lede_link({ site }),
	);

	const gone = $derived(
		original === 'picture'
			? m.read_again_gone_picture()
			: original === 'pdf'
				? m.read_again_gone_pdf()
				: m.read_again_gone_pasted_text(),
	);

	/** Each photo as the browser holds it, let go when it is put away. */
	const shown = $derived(
		chosen && original === 'picture' ? chosen.map((file) => URL.createObjectURL(file)) : [],
	);
	$effect(() => {
		const urls = shown;
		return () => {
			for (const url of urls) URL.revokeObjectURL(url);
		};
	});

	let field = $state<HTMLInputElement | undefined>(undefined);

	function press() {
		said = undefined;
		if (!needsTheFile) step = 'asking';
		else if (original === 'pasted_text') step = 'pasting';
		else step = 'choosing';
	}

	function back() {
		if (sending) return;
		step = 'rest';
		chosen = null;
		pasted = '';
		said = undefined;
	}

	/** One file as itself, several photos in order as the pages of one recipe. */
	async function handOver(files: File[]) {
		const ids: string[] = [];
		for (const file of files) ids.push(await upload(file));
		return ids.length === 1
			? { upload_id: ids[0] }
			: { pictures: ids.map((upload_id) => ({ upload_id })) };
	}

	async function send() {
		// Photos take a while to upload, and the page may go to another recipe
		// meanwhile, which they are not of (#935).
		const asking = branchId;
		const saidElsewhere = elsewhere();
		sending = true;
		said = undefined;
		try {
			const handed = step === 'pasting' ? { text: pasted } : chosen ? await handOver(chosen) : {};
			const answered = await kamosu.readRecipeAgain({ branch_id: asking, ...handed });
			step = 'rest';
			chosen = null;
			pasted = '';
			if (branchId === asking) asked(answered.job_id);
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			if (!saidElsewhere(m.unsaid_read_again, error.message)) said = error.message;
		} finally {
			sending = false;
		}
	}

	/** The panel's act, and the way back out of it, under the page's one main button (U6). */
	const ACT = 'second-button w-full';
	const AWAY = 'quiet-button w-full text-ink-2 whitespace-normal';
</script>

{#if offered}
	<NoticeCard title={m.read_again_heading()} announce={false} class="mx-gutter mt-6">
		<p class="text-ink-2">{lede} {m.read_again_keeps()}</p>

		{#if step === 'rest'}
			<NeedsServer
				label={m.read_again_do()}
				waiting={m.read_again_waits()}
				onclick={press}
				shapeClass="mt-3 {ACT}"
				lookClass=""
				idleClass="text-ink-2 opacity-55"
			/>
		{:else}
			<div class="mt-3 border-t border-rule pt-1">
				{#if step === 'asking'}
					<p class="mt-2 text-read">{m.read_again_cost()}</p>
				{:else if step === 'choosing' && !chosen}
					<p class="mt-2 text-read">{gone}</p>
					<p class="mt-2 text-read">{m.read_again_keeps()} {m.read_again_cost()}</p>
				{:else if step === 'choosing' && chosen}
					<div class="mt-3">
						{#if shown.length === 1}
							<img
								src={shown[0]}
								alt={m.send_photo_alt()}
								class="block max-h-[30vh] w-full rounded-sm bg-ground-2 object-contain"
							/>
							<p class="mt-1 text-read break-words text-ink-2">{chosen[0].name}</p>
						{:else if shown.length > 1}
							<ul class="flex [scrollbar-width:none] gap-2 overflow-x-auto">
								{#each shown as url, at (url)}
									<li class="h-[132px] w-[99px] shrink-0 overflow-hidden rounded-sm bg-ground-2">
										<img
											src={url}
											alt={m.send_page_alt({ number: at + 1 })}
											class="block h-full w-full object-cover"
										/>
									</li>
								{/each}
							</ul>
							<p class="mt-1 text-read text-ink-2">
								{m.send_pages_order({ count: shown.length })}
							</p>
						{:else}
							<p class="mt-1 text-read break-words text-ink-2">{chosen[0].name}</p>
						{/if}
					</div>
					<p class="mt-2 text-read">{m.read_again_keeps()} {m.read_again_cost()}</p>
				{:else if step === 'pasting'}
					<p class="mt-2 text-read">{gone}</p>
					<label class="sr-only" for="{uid}-pasted">{m.read_again_paste_label()}</label>
					<textarea
						id="{uid}-pasted"
						rows="6"
						class="mt-3 block w-full rounded-sm border border-rule bg-card p-2 text-body text-ink"
						bind:value={pasted}></textarea>
					<p class="mt-2 text-read">{m.read_again_keeps()} {m.read_again_cost()}</p>
				{/if}

				{#if said}
					<p class="mt-2 text-read text-support" role="alert"><Refusal words={said} /></p>
				{/if}

				{#if step === 'asking'}
					<div class="mt-3 grid grid-cols-2 gap-2">
						<NeedsServer
							label={sending ? m.read_again_sending() : m.read_again_do()}
							waiting={m.read_again_waits()}
							disabled={sending}
							onclick={send}
							shapeClass={ACT}
							lookClass=""
							idleClass="text-ink-2 opacity-55"
						/>
						<button type="button" class={AWAY} disabled={sending} onclick={back}
							>{m.read_again_no()}</button
						>
					</div>
				{:else if step === 'choosing' && !chosen}
					<input
						type="file"
						accept={original === 'pdf' ? '.pdf,application/pdf' : 'image/*'}
						multiple={original === 'picture'}
						class="hidden"
						aria-hidden="true"
						tabindex="-1"
						aria-label={original === 'pdf'
							? m.read_again_choose_pdf()
							: m.read_again_choose_picture()}
						bind:this={field}
						onchange={(event) => {
							// Several photos are the pages of one recipe, at most as many as
							// the server keeps for one (#452).
							const files = [...(event.currentTarget.files ?? [])].slice(0, MOST_PAGES);
							// Cleared at once, so choosing the same file twice is two choices.
							event.currentTarget.value = '';
							if (files.length > 0) chosen = original === 'picture' ? files : files.slice(0, 1);
						}}
					/>
					<div class="mt-3 grid gap-2">
						<!-- Not NeedsServer: the chosen page draws a camera beside the words. -->
						{#if online.current}
							<button type="button" class={ACT} onclick={() => field?.click()}>
								{#if original === 'picture'}
									<svg
										viewBox="0 0 24 24"
										aria-hidden="true"
										class="h-6 w-6"
										fill="none"
										stroke="currentColor"
										stroke-width="1.5"
										stroke-linecap="round"
										stroke-linejoin="round"><path d={ICON.picture} /></svg
									>
								{/if}
								{original === 'pdf' ? m.read_again_choose_pdf() : m.read_again_choose_picture()}
							</button>
						{:else}
							<button type="button" disabled class={ACT}>{m.read_again_waits()}</button>
						{/if}
						<button type="button" class={AWAY} onclick={back}>{m.read_again_back()}</button>
					</div>
				{:else}
					<div class="mt-3 grid gap-2">
						<NeedsServer
							label={sending ? m.read_again_sending() : m.read_again_send()}
							waiting={m.read_again_waits()}
							disabled={sending || (step === 'pasting' && pasted.trim() === '')}
							onclick={send}
							shapeClass={ACT}
							lookClass=""
							idleClass="text-ink-2 opacity-55"
						/>
						{#if step === 'choosing'}
							<button type="button" class={AWAY} disabled={sending} onclick={() => (chosen = null)}
								>{m.read_again_choose_another()}</button
							>
						{:else}
							<button type="button" class={AWAY} disabled={sending} onclick={back}
								>{m.read_again_back()}</button
							>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</NoticeCard>
{/if}

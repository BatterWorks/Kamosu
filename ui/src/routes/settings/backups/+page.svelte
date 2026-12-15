<!-- Backups (#103, ADR 0039, #469, #837): a page of This instance. -->
<script lang="ts">
	import NoticeCard from '#lib/NoticeCard.svelte';
	import Refusal from '#lib/Refusal.svelte';
	import { aDate, aMoment } from '#lib/dates.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { withDecimalMark } from '#lib/offline/shopping.js';
	import { useKamosu } from '#lib/kamosu.js';
	import { OperationError } from '#lib/api/client.js';
	import { waitForJob } from '#lib/api/job.js';
	import type { ListBackupsOutput } from '#lib/api/catalogue.js';
	import OperatorOnly from '../OperatorOnly.svelte';

	const kamosu = useKamosu();

	/**
	 * A Backup copies the database and every Photograph: minutes on a small
	 * machine, so the wait suits that rather than the default that suits the
	 * shortest Job in Kamosu.
	 */
	const LONG_ENOUGH = 30 * 60_000;

	let backups = $state<ListBackupsOutput['backups']>([]);
	/** After a restore, the rotation deletes nothing until the Operator carries on (#837). */
	let paused = $state(false);
	let lastFailure = $state<ListBackupsOutput['last_failure']>(null);
	let resumed = $state(false);
	let resuming = $state(false);
	let taking = $state(false);
	let saying = $state('');
	let said = $state<string | undefined>(undefined);

	function holdWhatIsListed(listed: ListBackupsOutput) {
		backups = listed.backups;
		paused = listed.paused;
		lastFailure = listed.last_failure;
	}

	async function load() {
		try {
			holdWhatIsListed(await kamosu.listBackups({}));
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			said = error.message;
		}
	}

	async function resume() {
		said = undefined;
		resuming = true;
		try {
			await kamosu.resumeBackups({});
			holdWhatIsListed(await kamosu.listBackups({}));
			resumed = true;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
			said = error.message;
		} finally {
			resuming = false;
		}
	}

	const slotWords: Record<ListBackupsOutput['backups'][number]['slot'], () => string> = {
		daily: m.operator_backup_slot_daily,
		weekly: m.operator_backup_slot_weekly,
		monthly: m.operator_backup_slot_monthly,
		manual: m.operator_backup_slot_manual,
	};

	async function take() {
		taking = true;
		saying = '';
		said = undefined;
		try {
			await waitForJob(kamosu, (await kamosu.takeBackup({})).job_id, {
				giveUpAfter: LONG_ENOUGH,
				whileWaiting: (job) => {
					if (job.progress.message) saying = job.progress.message;
				},
			});
			holdWhatIsListed(await kamosu.listBackups({}));
		} catch (error) {
			// A Job that failed arrives as a plain Error from waitForJob; a
			// refused Operation as an OperationError. Both are shown as what
			// they say.
			if (!(error instanceof Error)) throw error;
			said = error.message;
		} finally {
			taking = false;
			saying = '';
		}
	}

	/**
	 * Megabytes, to one place, with the decimal mark the reader writes (#496).
	 * An archive is never small enough for bytes.
	 */
	const weight = (bytes: number) =>
		`${withDecimalMark((bytes / 1_000_000).toFixed(1), getLocale())} MB`;
</script>

<OperatorOnly title={m.settings_backups()} onallowed={load}>
	<p class="mb-3 text-read text-ink-2">{m.operator_backups_blurb()}</p>
	{#if said}
		<p class="mb-3 text-body text-support" role="alert"><Refusal words={said} /></p>
	{/if}
	{#if lastFailure}
		<p class="mb-3 text-body text-support" role="alert">
			{m.operator_backups_failed({ when: aMoment(lastFailure.at), why: lastFailure.why })}
		</p>
	{/if}
	{#if paused}
		<NoticeCard
			tone="waiting"
			class="mb-3"
			actions={[
				{
					label: m.operator_backups_resume(),
					act: resume,
					main: true,
					busy: resuming,
				},
			]}
		>
			{m.operator_backups_paused()}
		</NoticeCard>
	{:else if resumed}
		<p class="mb-3 text-body text-ink" role="status">{m.operator_backups_resumed()}</p>
	{/if}
	<ul class="overflow-hidden rounded-sm border border-rule bg-card">
		{#each backups as backup (backup.name)}
			<li class="flex items-center gap-3 border-b border-rule p-3 last:border-b-0">
				<span class="min-w-0 flex-1">
					<span class="block text-body text-ink">{aDate(backup.taken_at)}</span>
					<span class="block text-read text-ink-2"
						>{slotWords[backup.slot]()} · {weight(backup.size_bytes)}</span
					>
				</span>
				<a href="/api/backups/{backup.name}" class="second-button shrink-0">
					{m.operator_backup_get()}
				</a>
			</li>
		{:else}
			<li class="p-3 text-body text-ink-2">{m.operator_backups_empty()}</li>
		{/each}
	</ul>
	<button type="button" disabled={taking} onclick={take} class="mt-3 second-button w-full">
		{taking ? saying || m.operator_working() : m.operator_backup_take()}
	</button>
</OperatorOnly>

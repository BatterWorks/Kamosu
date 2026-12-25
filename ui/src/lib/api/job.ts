/**
 * The Job envelope, which is the same for every Job there will ever be.
 *
 * Asking for slow work answers a job id at once; state, progress and result are
 * read back through the ordinary Operations `get_job` and `list_jobs`
 * (ADR 0032). That shape is the one thing a Job's own declaration does not
 * describe — its declared output is its eventual result — so it is written here
 * once rather than generated per Operation. Everything else about a Job, its
 * states included, comes from the generated declarations.
 */

import type { GetJobOutput, KamosuClient } from './catalogue';
import { OperationError } from './client';

/** What asking for a Job answers, immediately, whatever the Job is. */
export interface JobAsk {
	job_id: string;
}

/**
 * What `waitForJob` throws when its caller's patience runs out first. The Job
 * has not failed: it carries on, and its result lands wherever it would have.
 * Only the waiting stopped — so a screen that catches this says the work is
 * still going, never that it went wrong (#117).
 */
export class StillRunning extends Error {
	constructor() {
		super('the job is still running');
		this.name = 'StillRunning';
	}
}

/** The states a Job never leaves once it reaches one. */
const ENDED = ['completed', 'failed', 'cancelled'] as const;

/**
 * Wait for one Job to reach an end state, by asking `get_job` — the ordinary
 * Operation, at the ordinary Door. There is no push channel and no second way
 * in: a Job's row is the truth about it, and polling that row is how every
 * caller reads one, an agent at the MCP door included (ADR 0032).
 *
 * A Job that failed is raised as the error it is, so a caller writes one happy
 * path rather than checking a status by hand and forgetting the other two.
 *
 * `whileWaiting` is handed each poll's answer, so a caller that wants to show
 * how far the work has got reads the same row every other caller reads. Some
 * Jobs are long — downloading a model is hundreds of megabytes — so
 * `giveUpAfter` is the caller's to set rather than a constant that fits the
 * shortest one.
 *
 * Waiting past `giveUpAfter` throws `StillRunning`, which is not a failure.
 * The screens whose waits are short say so (#117); those that wait for hours
 * (the Import Report, Meaning Search, the Operator's Backups and line reading)
 * show its message as they show any other, and were deliberately left so.
 *
 * `stopped` lets a screen that has closed stop asking: the waiting ends with
 * the last answer read, and the Job itself carries on — only the reading of it
 * stops.
 *
 * `unwatched` says nobody is looking any more, though how the Job ends is still
 * to be told (#998). A read that never got an answer is then tried again, since
 * it says nothing about the Job, which carries on. Nor does the wait run out
 * then, until no read has been answered for the whole of it.
 *
 * `answersWhenFailed` returns a failed Job instead of raising it, for the one
 * caller that reads a failure as a result: an agent's Job that read a file is
 * its own Import, and ends failed with a Report saying why (#276).
 *
 * `answersWhenCancelled` returns a cancelled Job the same way, for that same
 * Import stopped by the cook: there is nothing wrong to say (#277).
 */
export async function waitForJob(
	kamosu: KamosuClient,
	jobId: string,
	{
		every = 400,
		giveUpAfter = 120_000,
		whileWaiting,
		stopped,
		unwatched,
		answersWhenFailed,
		answersWhenCancelled,
	}: {
		every?: number;
		giveUpAfter?: number;
		whileWaiting?: (job: GetJobOutput) => void;
		stopped?: () => boolean;
		unwatched?: () => boolean;
		answersWhenFailed?: (job: GetJobOutput) => boolean;
		answersWhenCancelled?: (job: GetJobOutput) => boolean;
	} = {},
): Promise<GetJobOutput> {
	let since = Date.now();
	for (;;) {
		const job = await kamosu.getJob({ job_id: jobId }).catch((error: unknown) => {
			if (error instanceof OperationError && error.kind === 'internal' && unwatched?.())
				return null;
			throw error;
		});
		if (job && (ENDED as readonly string[]).includes(job.status)) {
			if (job.status === 'completed') return job;
			if (job.status === 'failed' && answersWhenFailed?.(job)) return job;
			if (job.status === 'cancelled' && answersWhenCancelled?.(job)) return job;
			throw new Error(job.error ?? `the job ${job.status}`);
		}
		if (job) {
			whileWaiting?.(job);
			if (stopped?.()) return job;
		}
		// Nobody is there to be told it is still going, only how it ends.
		if (job && unwatched?.()) since = Date.now();
		if (Date.now() > since + giveUpAfter) throw new StillRunning();
		await new Promise((wake) => setTimeout(wake, every));
	}
}

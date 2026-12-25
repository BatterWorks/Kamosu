/** What a phone does to an answer, and what its owner does to its clock. */

import { onTestFinished, vi } from 'vitest';
import { readEnvelope } from '#lib/api/client.js';
import { ASKED_HEADER, KEPT_HEADER } from '#lib/offline/reads.js';

export const HOUR = 3_600_000;
export const MINUTE = 60_000;

/** The phone's clock and the time the page has been open, moved by a test. */
export function phoneClock() {
	const [now, open] = [Date.now, performance.now];
	let passed = 0;
	let slept = 0;
	let setBack = 0;
	const clock = vi
		.spyOn(Date, 'now')
		.mockImplementation(() => now.call(Date) + passed + slept - setBack);
	const page = vi
		.spyOn(performance, 'now')
		.mockImplementation(() => open.call(performance) + passed);
	onTestFinished(() => {
		clock.mockRestore();
		page.mockRestore();
	});
	return {
		/** This many milliseconds go by. */
		pass: (by: number) => void (passed += by),
		/** The phone sleeps this long, which the time the page has been open leaves out. */
		sleep: (by: number) => void (slept += by),
		/** Somebody puts the clock back. The time the page has been open goes on. */
		putBack: (by: number) => void (setBack += by),
	};
}

const through = async <T extends object>(operation: string, answer: T, headers: HeadersInit) =>
	(await readEnvelope(
		operation,
		new Response(JSON.stringify({ ok: true, result: answer }), { headers }),
	)) as T;

/** This answer as a copy the phone kept, asked of Kamosu at this moment. */
export const keptCopy = <T extends object>(operation: string, answer: T, asked: number) =>
	through(operation, answer, { [KEPT_HEADER]: String(asked), [ASKED_HEADER]: String(asked) });

/** This answer from Kamosu itself, which the phone asked for at this moment. */
export const kamosusAnswer = <T extends object>(operation: string, answer: T, asked: number) =>
	through(operation, answer, { [ASKED_HEADER]: String(asked) });

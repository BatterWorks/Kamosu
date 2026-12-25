/** What a phone does to an answer, and what its owner does to its clock. */

import { onTestFinished, vi } from 'vitest';
import { METHOD_NAMES, type KamosuClient, type OperationName } from '#lib/api/catalogue.js';
import { createClient, httpTransport, readEnvelope } from '#lib/api/client.js';
import { ASKED_HEADER, KEPT_HEADER, SAVED_HEADER } from '#lib/offline/reads.js';
import { createWorker } from '#lib/offline/worker.js';
import { fakeCaches } from './fake-caches';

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

let counted = 0;
/** The next place in the phone's count, as its service worker gives them out. */
export const phonesPlace = () => ++counted;

/** This answer as a copy the phone kept, asked of Kamosu at this place in its count. */
export const keptCopy = <T extends object>(operation: string, answer: T, asked: number) =>
	through(operation, answer, { [KEPT_HEADER]: String(Date.now()), [ASKED_HEADER]: String(asked) });

/** Have the phone say of each corrected Reading where in its count it was sent and saved. */
export function countsCorrections(client: KamosuClient) {
	const { setReading } = client;
	client.setReading = async (input) => {
		const asked = phonesPlace();
		const answer = await setReading(input);
		return through('set_reading', answer, {
			[ASKED_HEADER]: String(asked),
			[SAVED_HEADER]: String(phonesPlace()),
		});
	};
}

/**
 * Put the real service worker between a page and its Kamosu, for the recipe and
 * a corrected Reading, with a cache of its own and the phone's clock.
 */
export function throughAWorker(client: KamosuClient) {
	const kamosu = { ...client } as unknown as Record<string, (input: unknown) => Promise<unknown>>;
	let online = true;
	const worker = createWorker({
		caches: fakeCaches().caches,
		fetch: async (input) => {
			if (!online) throw new TypeError('Failed to fetch');
			const request = input as Request;
			const operation = new URL(request.url).pathname.split('/').at(-1) as OperationName;
			const result = await kamosu[METHOD_NAMES[operation]]!(await request.clone().json());
			return Response.json({ ok: true, result });
		},
		now: () => Date.now(),
		origin: location.origin,
		shell: 'kamosu-shell-test',
		built: [],
		precached: [],
		tell: () => {},
	});
	const transport = httpTransport({
		fetch: async (path, init) =>
			(await worker.handle(
				new Request(new URL(String(path), location.origin), init),
				() => undefined,
			))!,
	});
	const { getRecipe, setReading } = createClient(transport);
	Object.assign(client, { getRecipe, setReading });
	return {
		/** Another tab asks for this. */
		elsewhere: transport,
		/** The network goes. */
		offline: () => void (online = false),
	};
}

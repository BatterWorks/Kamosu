/**
 * What a phone with no network may still write (#77, ADR 0013), against a
 * pretend server that can be switched off and a pretend phone that keeps
 * what it last read — which is what the service worker is.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	GetRecipeOutput,
	OperationName,
	ShoppingBasisOutput,
	StartAttemptOutput,
} from '#lib/api/catalogue.js';
import { OperationError, createClient } from '#lib/api/client.js';
import { Outbox, type Kept, type Pictures } from './outbox';
import { Library } from './library.svelte';

const attempt = (over: Partial<StartAttemptOutput> = {}): StartAttemptOutput => ({
	id: 'at_server000000001',
	lineage_id: 'l_1',
	person_id: 'p_1',
	version_id: 'v_1',
	current_step_index: 0,
	ticked_ingredients: [],
	ticked_rests: [],
	cooking_yield: null,
	note: null,
	rating: null,
	finished_at: null,
	resumable: true,
	created_at: '2026-09-19T10:00:00.000Z',
	last_action_at: '2026-09-19T10:00:00.000Z',
	photographs: [],
	as_cooked: null,
	...over,
});

const katsu = (version_id: string) => ({
	version_id,
	content: { title: 'Katsu Curry', yield: { amount: '4', noun: 'servings' } },
	yield_nouns: { one: 'serving', many: 'servings' },
});

/** A recipe of two Versions, the older one the cookings below are pinned to. */
const recipe = {
	branch_id: 'b_1',
	lineage_id: 'l_1',
	read_mark: 'm_1',
	head_version_id: 'v_2',
	versions: [katsu('v_1'), katsu('v_2')],
} as unknown as GetRecipeOutput;

const basis = (branch_id: string, title: string, grams: number): ShoppingBasisOutput => ({
	branch_id,
	read_mark: 'm_1',
	title,
	written_yield: { amount: '4', noun: 'servings' },
	yield_nouns: { one: 'serving', many: 'servings' },
	lines: [
		{
			path: [0],
			from: null,
			said: null,
			text: `${grams} g flour`,
			food: {
				id: 'f_flour',
				name: 'flour',
				name_language: 'en',
				amount: grams,
				unit: 'g',
				unit_id: 'gram',
				unit_key: 'g',
				cup_weight_grams: 125,
			},
		},
	],
});

/**
 * A server that can be switched off, behind a phone that answers the reads
 * it has already read when the server cannot — the service worker's rule.
 */
function world(
	answers: Partial<Record<OperationName, (input: Record<string, unknown>) => unknown>>,
	/** How long a request takes to reach the server, where a test says. */
	travel: (operation: OperationName, input: Record<string, unknown>) => number = () => 0,
) {
	let online = true;
	/** A Demo, which refuses every photograph (#403). */
	let demo = false;
	let refusedUploads = 0;
	/** Each write the server took, and its own clock as the write arrived. */
	const sent: { operation: OperationName; input: Record<string, unknown>; at: number }[] = [];
	const kept = new Map<string, unknown>();
	let stored: Kept | undefined;
	const pictures = new Map<string, Blob>();
	const uploaded: Blob[] = [];
	/** The phone's clock as each picture finished going up. */
	const uploadedAt: number[] = [];
	let minted = 0;
	let clock = Date.parse('2026-09-19T12:00:00.000Z');

	const inner = async (operation: OperationName, input: unknown) => {
		const key = `${operation} ${JSON.stringify(input)}`;
		if (!online) {
			if (kept.has(key)) return structuredClone(kept.get(key));
			throw new OperationError(operation, 'internal', 'Kamosu could not be reached.', {
				reached: false,
			});
		}
		clock += travel(operation, input as Record<string, unknown>);
		sent.push({ operation, input: input as Record<string, unknown>, at: clock });
		// An answer may be a promise, so a test can hold a request on its way.
		const answer = await answers[operation]?.(input as Record<string, unknown>);
		if (answer instanceof OperationError) throw answer;
		kept.set(key, answer);
		return structuredClone(answer);
	};
	const picturesStore: Pictures = {
		keep: async (name, picture) => void pictures.set(name, picture),
		read: async (name) => pictures.get(name),
		forget: async (name) => void pictures.delete(name),
	};
	const told = vi.fn();
	const landed = vi.fn();
	const outbox = new Outbox({
		inner,
		storage: {
			load: () => structuredClone(stored),
			save: (value) => (stored = structuredClone(value)),
		},
		pictures: picturesStore,
		upload: async (picture) => {
			if (!online)
				throw new OperationError('upload', 'internal', 'Kamosu could not be reached.', {
					reached: false,
				});
			if (demo) refusedUploads += 1;
			if (demo)
				throw new OperationError('upload_photograph', 'bad_request', 'This is a demo.', {
					reason: 'demo',
				});
			uploaded.push(picture);
			// A picture takes a while to go up.
			clock += 5 * 60_000;
			uploadedAt.push(clock);
			return `p_${uploaded.length}`;
		},
		now: () => new Date((clock += 60_000)),
		mint: () => (minted += 1).toString(16).padStart(16, '0'),
		online: () => online,
		told,
		landed,
	});
	return {
		outbox,
		// Loose on purpose: each Operation answers its own shape, and every test
		// below checks the fields it is about rather than the type.
		call: (operation: OperationName, input: Record<string, unknown> = {}) =>
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			outbox.transport(operation, input) as Promise<any>,
		sent,
		landed,
		pictures,
		uploaded,
		uploadedAt,
		told,
		kept: () => stored,
		offline: () => (online = false),
		online: () => (online = true),
		demo: () => (demo = true),
		/** Time passing on both clocks, with nothing done. */
		wait: (ms: number) => (clock += ms),
		refusedUploads: () => refusedUploads,
	};
}

describe('writing with no network', () => {
	it('sends straight to the server when it can, and keeps nothing', async () => {
		const at = world({
			advance_attempt: (input) =>
				attempt({ current_step_index: input.current_step_index as number }),
		});
		const moved = await at.call('advance_attempt', {
			attempt_id: 'at_server000000001',
			current_step_index: 1,
		});
		expect(moved.current_step_index).toBe(1);
		expect(at.sent).toHaveLength(1);
		expect(at.kept()?.queue ?? []).toEqual([]);
	});

	it('passes a refusal straight back: the server answered, and would again', async () => {
		const at = world({
			advance_attempt: () => new OperationError('advance_attempt', 'bad_request', 'finished'),
		});
		await expect(
			at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 1 }),
		).rejects.toMatchObject({ kind: 'bad_request' });
		expect(at.kept()?.queue ?? []).toEqual([]);
	});

	it('cooks a whole dish with the server off, then sends it all in order, each saying when', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: (input) =>
				attempt({ id: input.attempt_id as string, version_id: input.version_id as string }),
			advance_attempt: (input) => attempt({ id: input.attempt_id as string }),
			set_as_cooked: (input) => attempt({ id: input.attempt_id as string }),
			finish_attempt: (input) => attempt({ id: input.attempt_id as string, finished_at: 'x' }),
			edit_attempt: (input) => attempt({ id: input.attempt_id as string, finished_at: 'x' }),
			list_attempts: () => ({ attempts: [] }),
		});
		// Read once while online, as opening the recipe does: now the phone has it.
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		await at.call('list_attempts');
		at.offline();

		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(started.id).toBe('at_0000000000000001');
		expect(started.version_id).toBe('v_2');
		const moved = await at.call('advance_attempt', {
			attempt_id: started.id,
			current_step_index: 2,
			ticked_ingredients: [0],
			ticked_rests: [{ step_index: 2, ingredient_index: 0 }],
		});
		expect(moved).toMatchObject({
			current_step_index: 2,
			ticked_ingredients: [0],
			ticked_rests: [{ step_index: 2, ingredient_index: 0 }],
		});
		await at.call('set_as_cooked', { attempt_id: started.id, as_cooked: { title: 'Katsu Curry' } });
		const finished = await at.call('finish_attempt', { attempt_id: started.id });
		expect(finished.finished_at).not.toBeNull();
		await at.call('edit_attempt', {
			attempt_id: started.id,
			rating: 'again',
			note: 'Chez mes parents',
		});

		// Read back with the server still off: the phone answers from what it holds.
		expect(at.outbox.holds(started.id)).toBe(true);
		const current = await at.call('get_current_attempt', { lineage_id: 'l_1' });
		expect(current.attempt).toBeNull();
		const diary = await at.call('list_attempts');
		expect(diary.attempts).toHaveLength(1);
		expect(diary.attempts[0]).toMatchObject({
			id: started.id,
			rating: 'again',
			note: 'Chez mes parents',
			recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
		});

		const before = at.sent.length;
		at.online();
		await at.outbox.flush();
		const sent = at.sent.slice(before);
		expect(sent.map((each) => each.operation)).toEqual([
			'start_attempt',
			'advance_attempt',
			'set_as_cooked',
			'finish_attempt',
			'edit_attempt',
		]);
		expect(sent[0].input).toMatchObject({
			attempt_id: started.id,
			version_id: 'v_2',
			started_at: started.created_at,
			// So the cooking still lands if the recipe is gone by now (#537).
			lineage_id: 'l_1',
		});
		expect(sent[0].input.written_at).toBeUndefined();
		// Each with the phone's clock as it went, which the server moves the
		// times by (#537), and never earlier than the time it carries.
		for (const each of sent) {
			const when = (each.input.written_at ?? each.input.started_at) as string;
			expect(Date.parse(each.input.sent_at as string)).toBeGreaterThan(Date.parse(when));
		}
		const whens = sent.slice(1).map((each) => each.input.written_at as string);
		expect(whens.every(Boolean)).toBe(true);
		expect([...whens].sort()).toEqual(whens);
		expect(at.kept()?.queue).toEqual([]);
		expect(at.outbox.holds(started.id)).toBe(false);
		expect(at.told).toHaveBeenCalledWith(expect.arrayContaining(['list_attempts']));
	});

	it('sends a cooking held since before the limit with as much of the title as fits (#967)', async () => {
		const at = world({
			set_as_cooked: (input) => attempt({ id: input.attempt_id as string }),
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: attempt() }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const steps = [{ kind: 'step', text: 'Fry it longer.' }];
		await at.call('set_as_cooked', {
			attempt_id: attempt().id,
			as_cooked: { title: 't'.repeat(300), steps },
		});
		at.online();
		await at.outbox.flush();
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'set_as_cooked',
			input: { as_cooked: { title: 't'.repeat(200), steps } },
		});
	});

	it('keeps how much a cooking started offline is making, and sends it once there is a network (#109)', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: (input) =>
				attempt({ id: input.attempt_id as string, version_id: input.version_id as string }),
			advance_attempt: (input) =>
				attempt({
					id: input.attempt_id as string,
					cooking_yield: input.cooking_yield as { amount: string; noun: string },
				}),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		at.offline();

		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		const twice = { amount: '2', noun: '' };
		const held = await at.call('advance_attempt', {
			attempt_id: started.id,
			cooking_yield: twice,
		});
		// The phone says it at once, and the screen shows it chosen.
		expect(held.cooking_yield).toEqual(twice);

		at.online();
		await at.outbox.flush();
		const sent = at.sent.filter((each) => each.operation === 'advance_attempt');
		expect(sent).toHaveLength(1);
		expect(sent[0].input).toMatchObject({ attempt_id: started.id, cooking_yield: twice });
		expect(sent[0].input.written_at).toBeTruthy();
		// And the recipe is read again, which is how the amounts arrive scaled.
		expect(at.told).toHaveBeenCalledWith(expect.arrayContaining(['get_recipe']));
	});

	it('follows the cooking another device began, whatever the phone called its own', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: () => attempt({ id: 'at_fromtheipad0001' }),
			advance_attempt: (input) => attempt({ id: input.attempt_id as string }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('advance_attempt', { attempt_id: started.id, current_step_index: 1 });
		at.online();
		await at.outbox.flush();
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'advance_attempt',
			input: { attempt_id: 'at_fromtheipad0001' },
		});
	});

	it('drops a write the server refuses and sends the ones behind it', async () => {
		const at = world({
			advance_attempt: () => new OperationError('advance_attempt', 'bad_request', 'out of range'),
			add_loose_item: () => ({ chosen: [], rows: [] }),
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			get_current_attempt: () => ({ attempt: attempt() }),
		});
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		await at.call('get_shopping_list');
		await at.call('get_reading_preferences');
		at.offline();
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 1 });
		await at.call('add_loose_item', { text: 'bin bags' });
		at.online();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await at.outbox.flush();
		warn.mockRestore();
		expect(at.sent.map((each) => each.operation).slice(-2)).toEqual([
			'advance_attempt',
			'add_loose_item',
		]);
		expect(at.kept()?.queue).toEqual([]);
	});

	it('keeps a write the server was too busy to take, and sends it later (#368)', async () => {
		let busy = true;
		const at = world({
			add_loose_item: () =>
				busy ? new OperationError('add_loose_item', 'busy', 'busy') : { chosen: [], rows: [] },
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
		});
		await at.call('get_shopping_list');
		await at.call('get_reading_preferences');
		at.offline();
		await at.call('add_loose_item', { text: 'bin bags' });
		at.online();
		await at.outbox.flush();
		expect(at.kept()?.queue.map((each) => each.operation)).toEqual(['add_loose_item']);
		busy = false;
		await at.outbox.flush();
		expect(at.kept()?.queue).toEqual([]);
	});

	it('waits for a Session that has ended, and drops only what the Person may not do (#537)', async () => {
		let refusal: OperationError | undefined = new OperationError(
			'add_loose_item',
			'unauthorized',
			'this Credential does not name anyone',
			{ reason: 'credential_names_nobody' },
		);
		const at = world({
			add_loose_item: () => refusal ?? { chosen: [], rows: [] },
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
		});
		await at.call('get_shopping_list');
		await at.call('get_reading_preferences');
		at.offline();
		await at.call('add_loose_item', { text: 'saffron' });
		at.online();
		await at.outbox.flush();
		expect(at.kept()?.queue.map((each) => each.operation)).toEqual(['add_loose_item']);

		// Signed in again, and refused for something else: that write is its own.
		refusal = new OperationError('add_loose_item', 'unauthorized', 'not yours to change');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await at.outbox.flush();
		warn.mockRestore();
		expect(at.kept()?.queue).toEqual([]);
	});

	it('forgets an unsent cooking outright when it is thrown away', async () => {
		const at = world({ get_recipe: () => recipe, get_current_attempt: () => ({ attempt: null }) });
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('advance_attempt', { attempt_id: started.id, current_step_index: 1 });
		expect(await at.call('delete_attempt', { attempt_id: started.id })).toEqual({ deleted: true });
		expect(at.kept()?.queue).toEqual([]);
	});

	it('cannot cook a recipe the phone has never held', async () => {
		const at = world({});
		at.offline();
		await expect(at.call('start_attempt', { branch_id: 'b_1' })).rejects.toMatchObject({
			reached: false,
		});
	});
});

describe('a photograph taken with no network', () => {
	it('waits on the phone, is shown from there, and is named by the server when it arrives', async () => {
		const at = world({
			get_current_attempt: () => ({ attempt: attempt() }),
			edit_attempt: (input) => attempt({ photographs: input.add_photographs as string[] }),
		});
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const name = await at.outbox.keepPhotograph(new Blob(['a picture']));
		const edited = await at.call('edit_attempt', {
			attempt_id: 'at_server000000001',
			add_photographs: [name],
		});
		expect(edited.photographs).toEqual([name]);
		globalThis.URL.createObjectURL ??= () => 'blob:kept';
		expect(await at.outbox.photographSrc(name, 'card')).toMatch(/^blob:/);

		at.online();
		await at.outbox.flush();
		expect(at.uploaded).toHaveLength(1);
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'edit_attempt',
			input: { add_photographs: ['p_1'] },
		});
		expect(at.pictures.size).toBe(0);
		expect(await at.outbox.photographSrc('p_1', 'page')).toBe('/api/photographs/p_1/page');
	});
});

describe('a photograph in a Demo, which keeps none (#403)', () => {
	it('is left out, and the note written with it is still sent', async () => {
		const at = world({
			get_current_attempt: () => ({ attempt: attempt() }),
			edit_attempt: (input) =>
				attempt({
					photographs: input.add_photographs as string[],
					note: (input.note as string | undefined) ?? null,
				}),
		});
		at.demo();
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const name = await at.outbox.keepPhotograph(new Blob(['a picture']));
		await at.call('edit_attempt', {
			attempt_id: 'at_server000000001',
			note: 'Moins de sucre.',
			add_photographs: [name],
		});

		at.online();
		await at.outbox.flush();
		expect(at.uploaded).toHaveLength(0);
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'edit_attempt',
			input: { note: 'Moins de sucre.', add_photographs: [] },
		});
		expect(at.kept()?.queue).toEqual([]);
		// Gone from the phone once it is level with the server.
		expect(at.pictures.size).toBe(0);
		// And never sent again by a later write that still names it.
		await at.call('edit_attempt', {
			attempt_id: 'at_server000000001',
			photographs: [name],
		});
		expect(at.refusedUploads()).toBe(1);
		expect(at.sent.at(-1)).toMatchObject({ input: { photographs: [] } });
	});

	it('still stands where it was put when taken with the server there', async () => {
		const at = world({
			edit_attempt: (input) => attempt({ photographs: input.add_photographs as string[] }),
		});
		at.demo();
		const name = await at.outbox.keepPhotograph(new Blob(['a picture']));
		const edited = await at.call('edit_attempt', {
			attempt_id: 'at_server000000001',
			add_photographs: [name],
		});
		expect(edited.photographs).toEqual([]);
		globalThis.URL.createObjectURL ??= () => 'blob:kept';
		expect(await at.outbox.photographSrc(name, 'card')).toMatch(/^blob:/);
	});
});

describe('the Shopping List with no network', () => {
	it('works the rows out on the phone while changes wait, and hands back to the server after', async () => {
		const at = world({
			get_shopping_list: () => ({
				chosen: [
					{
						branch_id: 'b_tart',
						title: 'Tarte',
						gone: false,
						shopping_yield: null,
						written_yield: { amount: '4', noun: 'servings' },
						yield_nouns: { one: 'serving', many: 'servings' },
					},
				],
				rows: [],
			}),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			shopping_basis: (input) =>
				input.branch_id === 'b_tart' ? basis('b_tart', 'Tarte', 500) : basis('b_cake', 'Cake', 700),
			add_to_shopping_list: () => ({ chosen: [], rows: [] }),
			set_shopping_yield: () => ({ chosen: [], rows: [] }),
			add_loose_item: () => ({ chosen: [], rows: [] }),
		});
		for (const read of ['get_shopping_list', 'get_reading_preferences'] as const)
			await at.call(read);
		await at.call('shopping_basis', { branch_id: 'b_tart' });
		await at.call('shopping_basis', { branch_id: 'b_cake' });
		at.offline();

		await at.call('add_to_shopping_list', { branch_id: 'b_cake' });
		await at.call('set_shopping_yield', {
			branch_id: 'b_tart',
			shopping_yield: { amount: '8', noun: 'servings' },
		});
		const list = await at.call('add_loose_item', { text: 'bin bags' });
		expect(list.chosen.map((entry: { title: string }) => entry.title)).toEqual(['Tarte', 'Cake']);
		expect(list.rows.map((row: { name: string }) => row.name)).toEqual(['bin bags', 'flour']);
		expect(list.rows[1].parts[0].text).toBe('about 1.7 kg');

		const read = await at.call('get_shopping_list');
		expect(read).toEqual(list);
		const text = await at.call('shopping_list_as_text');
		expect(text.text).toContain('- [ ] flour — about 1.7 kg');

		at.online();
		await at.outbox.flush();
		expect(at.sent.slice(-3).map((each) => each.operation)).toEqual([
			'add_to_shopping_list',
			'set_shopping_yield',
			'add_loose_item',
		]);
		expect(at.sent.at(-1)?.input).toMatchObject({
			text: 'bin bags',
			item_id: expect.stringMatching(/^i_/),
		});
		expect(at.kept()?.shopping).toBeNull();
	});
});

describe('the Shopping List on a phone whose copy may be old (#834)', () => {
	const tart = {
		branch_id: 'b_tart',
		title: 'Tarte',
		gone: false,
		shopping_yield: null,
		written_yield: { amount: '4', noun: 'servings' },
		yield_nouns: { one: 'serving', many: 'servings' },
	};
	const loose = (id: string, name: string) => ({
		id,
		kind: 'loose',
		name,
		name_language: null,
		parts: [],
		lines: [],
		said: null,
	});

	it('copies offline from the list it kept, and empties only what that copy held', async () => {
		const at = world({
			get_shopping_list: () => ({ chosen: [tart], rows: [loose('i_milk', 'milk')] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			shopping_basis: () => basis('b_tart', 'Tarte', 500),
			empty_shopping_list: () => ({ chosen: [], rows: [] }),
		});
		for (const read of ['get_shopping_list', 'get_reading_preferences'] as const)
			await at.call(read);
		await at.call('shopping_basis', { branch_id: 'b_tart' });
		at.offline();

		const copied = await at.call('shopping_list_as_text');
		expect(copied.text).toContain('Tarte');
		expect(copied.text).toContain('- [ ] milk');
		expect(copied.holds).toEqual({ branch_ids: ['b_tart'], item_ids: ['i_milk'] });

		await at.call('empty_shopping_list', { holds: copied.holds });
		at.online();
		await at.outbox.flush();
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'empty_shopping_list',
			input: { holds: { branch_ids: ['b_tart'], item_ids: ['i_milk'] } },
		});
	});

	it('empties on the phone only what the copy held, leaving a line typed after it', async () => {
		const at = world({
			get_shopping_list: () => ({ chosen: [tart], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			shopping_basis: () => basis('b_tart', 'Tarte', 500),
		});
		for (const read of ['get_shopping_list', 'get_reading_preferences'] as const)
			await at.call(read);
		await at.call('shopping_basis', { branch_id: 'b_tart' });
		at.offline();
		const copied = await at.call('shopping_list_as_text');
		await at.call('add_loose_item', { text: 'bin bags' });
		const emptied = await at.call('empty_shopping_list', { holds: copied.holds });
		expect(emptied.chosen).toEqual([]);
		expect(emptied.rows.map((row: { name: string }) => row.name)).toEqual(['bin bags']);
	});

	it('names in what it copied only the recipes whose lines it could write out', async () => {
		const cake = { ...tart, branch_id: 'b_cake', title: 'Cake' };
		const at = world({
			get_shopping_list: () => ({ chosen: [tart, cake], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			shopping_basis: () => basis('b_tart', 'Tarte', 500),
		});
		for (const read of ['get_shopping_list', 'get_reading_preferences'] as const)
			await at.call(read);
		// The cake's lines were never read on this phone.
		await at.call('shopping_basis', { branch_id: 'b_tart' });
		at.offline();
		const copied = await at.call('shopping_list_as_text');
		expect(copied.holds.branch_ids).toEqual(['b_tart']);
	});

	it('refuses to write to a list it never kept, rather than to an empty one', async () => {
		const at = world({
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
		});
		await at.call('get_reading_preferences');
		at.offline();
		await expect(at.call('add_loose_item', { text: 'bin bags' })).rejects.toMatchObject({
			reached: false,
		});
		await expect(at.call('empty_shopping_list')).rejects.toMatchObject({ reached: false });
		await expect(at.call('shopping_list_as_text')).rejects.toMatchObject({ reached: false });
		expect(at.kept()?.queue ?? []).toEqual([]);
		expect(at.kept()?.shopping ?? null).toBeNull();
	});
});

describe('the Meal Plan with no network (#486)', () => {
	const meal = (over: Record<string, unknown>) => ({
		planned_meal_id: 'pm_server0000000001',
		week: '2026-11-02',
		day: '2026-11-05',
		position: 0,
		branch_id: 'b_tart',
		words: null,
		title: 'Tarte',
		gone: false,
		planned_yield: null,
		written_yield: { amount: '4', noun: 'servings' },
		yield_nouns: { one: 'serving', many: 'servings' },
		main_photo: null,
		...over,
	});
	const week = { from: '2026-11-02', to: '2026-11-08' };

	it('lays its changes over the week it last read, and hands back to the server after', async () => {
		const at = world({
			get_meal_plan: () => ({ planned_meals: [meal({})] }),
			get_recipe: () => recipe,
			plan_recipe: () => ({ planned_meal: null }),
			set_planned_yield: () => ({ planned_meal: null }),
			remove_planned_meal: () => ({ planned_meal: null }),
		});
		await at.call('get_meal_plan', week);
		await at.call('get_recipe', { branch_id: 'b_1' });
		at.offline();

		const planned = await at.call('plan_recipe', {
			branch_id: 'b_1',
			day: '2026-11-05',
			planned_yield: { amount: '6', noun: 'servings' },
		});
		expect(planned.planned_meal).toMatchObject({
			planned_meal_id: expect.stringMatching(/^pm_[0-9a-f]{16}$/),
			title: 'Katsu Curry',
			planned_yield: { amount: '6', noun: 'servings' },
			// Worded as the server would (#709).
			yield_nouns: { one: 'serving', many: 'servings' },
		});
		const changed = await at.call('set_planned_yield', {
			planned_meal_id: 'pm_server0000000001',
			planned_yield: { amount: '2', noun: '' },
		});
		expect(changed.planned_meal.planned_yield).toEqual({ amount: '2', noun: '' });

		const read = await at.call('get_meal_plan', week);
		expect(read.planned_meals.map((each: { title: string }) => each.title)).toEqual([
			'Tarte',
			'Katsu Curry',
		]);
		expect(read.planned_meals[0].planned_yield).toEqual({ amount: '2', noun: '' });
		await at.call('remove_planned_meal', { planned_meal_id: 'pm_server0000000001' });
		const after = await at.call('get_meal_plan', week);
		expect(after.planned_meals.map((each: { title: string }) => each.title)).toEqual([
			'Katsu Curry',
		]);

		at.online();
		await at.outbox.flush();
		const sent = at.sent.slice(-3);
		expect(sent.map((each) => each.operation)).toEqual([
			'plan_recipe',
			'set_planned_yield',
			'remove_planned_meal',
		]);
		expect(sent[0].input).toMatchObject({
			planned_meal_id: planned.planned_meal.planned_meal_id,
			written_at: expect.any(String),
		});
		expect(at.kept()?.plan).toBeNull();
		expect(at.told).toHaveBeenCalledWith(expect.arrayContaining(['get_meal_plan']));
	});

	it('drops "cooked" from a meal moved to another day with no network, and keeps it on its own (#489)', async () => {
		const at = world({
			get_meal_plan: () => ({
				planned_meals: [
					meal({ cooked: true }),
					meal({ planned_meal_id: 'pm_server0000000002', position: 1, cooked: true }),
				],
			}),
			move_planned_meal: () => ({ planned_meal: null }),
		});
		await at.call('get_meal_plan', week);
		at.offline();

		await at.call('move_planned_meal', {
			planned_meal_id: 'pm_server0000000001',
			day: '2026-11-06',
		});
		await at.call('move_planned_meal', {
			planned_meal_id: 'pm_server0000000002',
			day: '2026-11-05',
			position: 0,
		});
		const read = await at.call('get_meal_plan', week);
		expect(
			read.planned_meals.map((each: { planned_meal_id: string; cooked: boolean }) => [
				each.planned_meal_id,
				each.cooked,
			]),
		).toEqual([
			['pm_server0000000002', true],
			['pm_server0000000001', false],
		]);
	});

	it('writes words, moves and reorders with no network, as the server will (#487)', async () => {
		const at = world({
			get_meal_plan: () => ({
				planned_meals: [
					meal({}),
					meal({ planned_meal_id: 'pm_server0000000002', position: 1, title: 'Soupe' }),
				],
			}),
			plan_words: () => ({ planned_meal: null }),
			set_planned_words: () => ({ planned_meal: null }),
			move_planned_meal: () => ({ planned_meal: null }),
		});
		await at.call('get_meal_plan', week);
		at.offline();

		const written = await at.call('plan_words', { words: ' Leftovers ', week: '2026-11-02' });
		expect(written.planned_meal).toMatchObject({
			planned_meal_id: expect.stringMatching(/^pm_[0-9a-f]{16}$/),
			week: '2026-11-02',
			day: null,
			words: 'Leftovers',
			branch_id: null,
		});
		const id = written.planned_meal.planned_meal_id;
		await at.call('set_planned_words', { planned_meal_id: id, words: 'Leftovers, again' });
		// The soup to the top of Thursday, and the tart to the week with no day.
		await at.call('move_planned_meal', {
			planned_meal_id: 'pm_server0000000002',
			day: '2026-11-05',
			position: 0,
		});
		await at.call('move_planned_meal', {
			planned_meal_id: 'pm_server0000000001',
			week: '2026-11-02',
			position: 0,
		});

		// The words back above the tart, in a list that keeps both.
		await at.call('move_planned_meal', { planned_meal_id: id, week: '2026-11-02', position: 0 });

		// A read from the Saturday still has the week's meals with no day.
		const read = await at.call('get_meal_plan', week);
		expect(
			read.planned_meals.map((each: { title: string | null; words: string | null }) => [
				each.title ?? each.words,
			]),
		).toEqual([['Leftovers, again'], ['Tarte'], ['Soupe']]);
		const saturday = await at.call('get_meal_plan', { from: '2026-11-07', to: '2026-11-20' });
		expect(saturday.planned_meals.map((each: { day: string | null }) => each.day)).toEqual([
			null,
			null,
		]);

		at.online();
		await at.outbox.flush();
		expect(at.sent.slice(-5).map((each) => each.operation)).toEqual([
			'plan_words',
			'set_planned_words',
			'move_planned_meal',
			'move_planned_meal',
			'move_planned_meal',
		]);
		expect(at.sent.at(-5)?.input).toMatchObject({
			planned_meal_id: id,
			written_at: expect.any(String),
		});
		expect(at.kept()?.plan).toBeNull();
	});

	it('forgets a meal a later read no longer holds, so a move offline does not bring it back (#487)', async () => {
		let held = [
			meal({}),
			meal({ planned_meal_id: 'pm_server0000000002', position: 1, title: 'Soupe' }),
		];
		const at = world({
			get_meal_plan: () => ({ planned_meals: held }),
			move_planned_meal: () => ({ planned_meal: null }),
		});
		await at.call('get_meal_plan', week);
		// Another device took the soup off; this phone reads the week again.
		held = [meal({})];
		await at.call('get_meal_plan', week);
		at.offline();

		await at.call('move_planned_meal', {
			planned_meal_id: 'pm_server0000000001',
			day: '2026-11-05',
			position: 0,
		});
		const read = await at.call('get_meal_plan', week);
		expect(read.planned_meals.map((each: { title: string }) => each.title)).toEqual(['Tarte']);
	});

	it('changes offline a meal it planned online, before any read of the plan', async () => {
		const at = world({
			plan_recipe: () => ({ planned_meal: meal({ planned_meal_id: 'pm_server0000000009' }) }),
			set_planned_yield: () => ({ planned_meal: null }),
		});
		await at.call('plan_recipe', { branch_id: 'b_tart', day: '2026-11-05' });
		at.offline();

		const changed = await at.call('set_planned_yield', {
			planned_meal_id: 'pm_server0000000009',
			planned_yield: { amount: '3', noun: '' },
		});
		expect(changed.planned_meal).toMatchObject({
			title: 'Tarte',
			planned_yield: { amount: '3', noun: '' },
		});
	});

	it('forgets a meal taken off online, so no change offline brings it back', async () => {
		const at = world({
			get_meal_plan: () => ({ planned_meals: [meal({})] }),
			remove_planned_meal: () => ({ planned_meal: null }),
		});
		await at.call('get_meal_plan', week);
		await at.call('remove_planned_meal', { planned_meal_id: 'pm_server0000000001' });
		at.offline();

		await expect(
			at.call('set_planned_yield', {
				planned_meal_id: 'pm_server0000000001',
				planned_yield: null,
			}),
		).rejects.toThrow();
	});

	it('cannot plan a recipe the phone has never held', async () => {
		const at = world({});
		at.offline();
		await expect(
			at.call('plan_recipe', { branch_id: 'b_unknown', day: '2026-11-05' }),
		).rejects.toThrow();
	});

	it('holds a send to the Shopping List, answers that it waits, and says what it did once it lands (#488)', async () => {
		const sentAnswer = {
			outcome: 'refused',
			sent: [],
			already_sent: [],
			skipped: [],
			planned_meals: [meal({ sent_factor: null, sent_at: null })],
			shopping_list: { chosen: [], rows: [] },
		};
		const at = world({
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			send_to_shopping_list: () => sentAnswer,
		});
		await at.call('get_shopping_list');
		at.offline();

		const send_id = 'ss_00000000000000aa';
		const held = await at.call('send_to_shopping_list', { weeks: ['2026-11-02'], send_id });
		expect(held).toMatchObject({ outcome: 'waiting', sent: [], planned_meals: [] });
		expect(at.landed).not.toHaveBeenCalled();

		at.online();
		await at.outbox.flush();
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'send_to_shopping_list',
			input: { weeks: ['2026-11-02'], send_id, written_at: expect.any(String) },
		});
		expect(at.landed).toHaveBeenCalledWith(sentAnswer, send_id);
		expect(at.told).toHaveBeenCalledWith(
			expect.arrayContaining(['get_meal_plan', 'get_shopping_list']),
		);

		// Online, it goes straight through and lands nothing later.
		await at.call('send_to_shopping_list', { days: ['2026-11-05'] });
		expect(at.landed).toHaveBeenCalledTimes(1);
	});
});

describe('two things at once', () => {
	it('goes on sending to the cooking the server answered with, after everything waiting has gone', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: () => attempt({ id: 'at_fromtheipad0001' }),
			advance_attempt: (input) => attempt({ id: input.attempt_id as string }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		at.online();
		await at.outbox.flush();
		// The cooking screen still holds the phone's name for it.
		await at.call('advance_attempt', { attempt_id: started.id, current_step_index: 2 });
		expect(at.sent.at(-1)).toMatchObject({
			operation: 'advance_attempt',
			input: { attempt_id: 'at_fromtheipad0001' },
		});
	});

	it('loses no write to two taps made at once', async () => {
		const at = world({
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			add_loose_item: () => ({ chosen: [], rows: [] }),
		});
		await at.call('get_shopping_list');
		await at.call('get_reading_preferences');
		at.offline();
		await Promise.all([
			at.call('add_loose_item', { text: 'bin bags' }),
			at.call('add_loose_item', { text: 'coffee' }),
			at.call('add_loose_item', { text: 'tea' }),
		]);
		expect(at.kept()?.queue.map((pending) => pending.input.text)).toEqual([
			'bin bags',
			'coffee',
			'tea',
		]);
		const list = await at.call('get_shopping_list');
		expect(list.rows).toHaveLength(3);
	});
});

describe('starting a dish again', () => {
	it('resumes the cooking in progress, not one already finished of the same dish', async () => {
		const at = world({ get_recipe: () => recipe, get_current_attempt: () => ({ attempt: null }) });
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const first = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('finish_attempt', { attempt_id: first.id });
		const second = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('advance_attempt', { attempt_id: second.id, current_step_index: 1 });

		// The cook leaves the screen and comes back to it.
		const again = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(again.id).toBe(second.id);
		expect(again.current_step_index).toBe(1);
		const current = await at.call('get_current_attempt', { lineage_id: 'l_1' });
		expect(current.attempt?.id).toBe(second.id);
	});
});

describe('starting a dish while a variation of it is cooking (#847)', () => {
	it('ends the variation’s cooking and starts one of the recipe on screen', async () => {
		const pear = attempt({ version_id: 'v_pear', last_action_at: '2026-09-19T10:30:00.000Z' });
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => pear,
			get_current_attempt: () => ({ attempt: pear }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		// Begun online on the variation, then the network went.
		await at.call('start_attempt', { branch_id: 'b_pear' });
		at.offline();

		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(started.id).not.toBe(pear.id);
		expect(started.version_id).toBe('v_2');
		const ended = at.kept()!.attempts[pear.id].attempt;
		expect(ended.finished_at).toBe('2026-09-19T10:30:00.000Z');
		expect(ended.resumable).toBe(false);
		// And Cook on the recipe again is that same cooking of the recipe.
		expect((await at.call('start_attempt', { branch_id: 'b_1' })).id).toBe(started.id);
	});

	it('never takes up a variation’s cooking it last read of online', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: attempt({ version_id: 'v_pear' }) }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(started.id).not.toBe('at_server000000001');
		expect(started.version_id).toBe('v_2');
	});
});

describe('starting a dish again, from what the phone last read', () => {
	it('never resumes a cooking finished here, whatever the phone last read about it', async () => {
		const at = world({
			get_recipe: () => recipe,
			// Online, the phone read this cooking as In Progress, and kept that.
			get_current_attempt: () => ({ attempt: attempt() }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const first = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(first.id).toBe('at_server000000001');
		await at.call('finish_attempt', { attempt_id: first.id });

		const again = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(again.id).not.toBe(first.id);
		expect(again.finished_at).toBeNull();
		const diary = at.kept()!.attempts[first.id].attempt;
		expect(diary.finished_at).not.toBeNull();
	});
});

describe('throwing a cooking away while its start is on its way', () => {
	it('tells the server after the start rather than losing a write', async () => {
		let arrive: () => void = () => {};
		const onItsWay = new Promise<void>((resolve) => (arrive = resolve));
		let holding = true;
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: async (input) => {
				if (holding) await onItsWay;
				return attempt({ id: input.attempt_id as string });
			},
			delete_attempt: () => ({ deleted: true }),
			add_loose_item: () => ({ chosen: [], rows: [] }),
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
		});
		for (const read of ['get_shopping_list', 'get_reading_preferences'] as const)
			await at.call(read);
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('add_loose_item', { text: 'bin bags' });
		await at.outbox.flush();
		at.online();

		// The start leaves and is held on its way; the cook throws it away.
		const sending = at.outbox.flush();
		await vi.waitFor(() => expect(at.kept()?.sending).toBeDefined());
		await at.call('delete_attempt', { attempt_id: started.id });
		holding = false;
		arrive();
		await sending;
		await at.outbox.flush();

		const sent = at.sent.map((each) => each.operation);
		expect(sent.slice(sent.indexOf('start_attempt'))).toEqual([
			'start_attempt',
			'add_loose_item',
			'delete_attempt',
		]);
		expect(at.kept()?.queue).toEqual([]);
	});
});

describe('starting a dish again, after the network went mid-cook', () => {
	it('resumes the cooking begun online, from nothing but the answer to starting it', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt({ current_step_index: 2 }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		at.offline();
		const reopened = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(reopened.id).toBe(online.id);
		expect(reopened.current_step_index).toBe(2);
		expect(at.kept()?.queue ?? []).toEqual([]);
	});

	it('never resumes a cooking finished online, however old the phone’s copy of it', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: attempt() }),
			finish_attempt: () => attempt({ finished_at: '2026-09-19T11:00:00.000Z', resumable: false }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		await at.call('finish_attempt', { attempt_id: 'at_server000000001' });
		at.offline();
		const again = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(again.id).not.toBe('at_server000000001');
	});
});

describe('a cooking finished on another device', () => {
	it('learns from the diary that it finished elsewhere, and does not resume it', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			list_attempts: () => ({
				attempts: [
					{
						...attempt({ finished_at: '2026-09-19T11:00:00.000Z', resumable: false }),
						recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
					},
				],
			}),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('start_attempt', { branch_id: 'b_1' });
		// Finished on the iPad; the phone reads its diary.
		await at.call('list_attempts');
		at.offline();
		const again = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(again.id).not.toBe('at_server000000001');
	});
});

describe('a cooking thrown away online', () => {
	it('is never resumed by a phone that has lost the network since', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			delete_attempt: () => ({ deleted: true }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('delete_attempt', { attempt_id: online.id });
		at.offline();
		const again = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(again.id).not.toBe(online.id);
	});
});

describe('the diary with no network', () => {
	it('names a cooking begun online by its recipe, from the copy the phone holds', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			list_attempts: () => ({ attempts: [] }),
			advance_attempt: (input) => attempt({ id: input.attempt_id as string }),
		});
		await at.call('list_attempts');
		await at.call('get_recipe', { branch_id: 'b_1' });
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		at.offline();
		await at.call('advance_attempt', { attempt_id: started.id, current_step_index: 1 });
		const diary = await at.call('list_attempts');
		// And what the recipe makes, so the diary can say how much was cooked (#109).
		expect(diary.attempts[0].recipe).toEqual({
			branch_id: 'b_1',
			title: 'Katsu Curry',
			written_yield: { amount: '4', noun: 'servings' },
			yield_nouns: { one: 'serving', many: 'servings' },
		});
	});

	it('words the Yield of a cooking begun offline as the recipe does (#737)', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			list_attempts: () => ({ attempts: [] }),
		});
		await at.call('list_attempts');
		await at.call('get_recipe', { branch_id: 'b_1' });
		at.offline();
		await at.call('start_attempt', { branch_id: 'b_1' });
		const diary = await at.call('list_attempts');
		expect(diary.attempts[0].recipe.yield_nouns).toEqual({ one: 'serving', many: 'servings' });
	});

	it('words it as the Version cooked does in the Language last set (#737)', async () => {
		const held = (version_id: string, one: string) => ({
			version_id,
			content: { title: 'Stoofvlees', yield: { amount: '4', noun: 'porties' } },
			yield_nouns: { one, many: 'porties' },
		});
		const stew = {
			...recipe,
			head_version_id: 'v_2',
			// Written in English, then said to be Dutch, then edited.
			versions: [held('v_1', 'porty'), held('v_1', 'portie'), held('v_2', 'later')],
		} as unknown as GetRecipeOutput;
		const at = world({
			get_recipe: () => stew,
			get_current_attempt: () => ({ attempt: null }),
			list_attempts: () => ({ attempts: [] }),
		});
		await at.call('list_attempts');
		await at.call('get_recipe', { branch_id: 'b_1' });
		at.offline();
		await at.call('start_attempt', { branch_id: 'b_1', version_id: 'v_1' });
		const diary = await at.call('list_attempts');
		expect(diary.attempts[0].recipe.yield_nouns).toEqual({ one: 'portie', many: 'porties' });
	});
});

describe('signing out with writes waiting (#380)', () => {
	it('sends what waits first, and says how many writes the server has not taken', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: (input) =>
				attempt({ id: input.attempt_id as string, version_id: input.version_id as string }),
			advance_attempt: (input) => attempt({ id: input.attempt_id as string }),
		});
		expect(await at.outbox.sendWaiting()).toBe(0);
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('advance_attempt', { attempt_id: started.id, current_step_index: 1 });

		// Still no server: both wait, and nothing is thrown away by asking.
		expect(await at.outbox.sendWaiting()).toBe(2);
		expect(at.kept()?.queue).toHaveLength(2);

		at.online();
		expect(await at.outbox.sendWaiting()).toBe(0);
		expect(at.sent.map((sent) => sent.operation)).toEqual([
			'get_recipe',
			'get_current_attempt',
			'start_attempt',
			'advance_attempt',
		]);
	});
});

describe('the Shopping List with no network, on a phone that kept the library (#746)', () => {
	beforeEach(() => {
		localStorage.clear();
		// A page a service worker controls, as on a phone.
		vi.stubGlobal('isSecureContext', true);
		Object.defineProperty(navigator, 'serviceWorker', {
			value: { controller: {}, addEventListener() {}, removeEventListener() {} },
			configurable: true,
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, 'serviceWorker');
	});

	it('reads in the account’s Language and Measures, never opened in Settings, and follows a change', async () => {
		let preferences = { reading_language: 'fr', reading_measures: 'metric' };
		const at = world({
			search_recipes: () => ({
				recipes: [
					{
						branch_id: 'b_tart',
						main_photo: null,
						head_version_id: 'v_tart',
						branches: [{ branch_id: 'b_tart', head_version_id: 'v_tart' }],
					},
				],
			}),
			get_person: () => ({ person_id: 'p_1', name: 'Carl', is_operator: false }),
			get_recipe: () => ({ ...recipe, branch_id: 'b_tart' }),
			shopping_basis: () => basis('b_tart', 'Tarte', 100),
			get_thread: () => ({ versions: [], branches: [] }),
			get_reading_preferences: () => preferences,
			get_shopping_list: () => ({
				chosen: [
					{
						branch_id: 'b_tart',
						title: 'Tarte',
						gone: false,
						shopping_yield: null,
						written_yield: { amount: '4', noun: 'servings' },
						yield_nouns: { one: 'serving', many: 'servings' },
					},
				],
				rows: [],
			}),
			add_loose_item: () => ({ chosen: [], rows: [] }),
		});
		const library = new Library(createClient(at.outbox.transport));
		await library.start(true);
		await at.call('get_shopping_list');
		at.offline();

		const list = await at.call('add_loose_item', { text: 'bin bags' });
		const flour = list.rows.find((row: { name: string }) => row.name === 'flour');
		expect(flour.parts[0].text).toBe('environ 100 g');

		at.online();
		await at.outbox.flush();
		preferences = { reading_language: 'en', reading_measures: 'us' };
		await library.start(true);
		at.offline();

		const after = await at.call('add_loose_item', { text: 'soap' });
		const again = after.rows.find((row: { name: string }) => row.name === 'flour');
		expect(again.parts[0].text).toMatch(/^about .*oz/);
	});
});

describe('one cooking written from two devices (#833)', () => {
	it('learns from the diary that a cooking was thrown away elsewhere, and does not resume it', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			// A cooking begun after it is there, so this is no older copy.
			list_attempts: () => ({
				attempts: [
					{
						...attempt({
							id: 'at_later0000000001',
							created_at: '2026-09-19T11:00:00.000Z',
							finished_at: '2026-09-19T11:30:00.000Z',
							resumable: false,
						}),
						recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
					},
				],
			}),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		// Thrown away on the iPad; the phone reads its diary.
		await at.call('list_attempts');
		at.offline();
		const again = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(again.id).not.toBe(online.id);
	});

	it('sends a cooking done on a copy the server no longer holds as a cooking of its own', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: attempt() }),
			start_attempt: (input) =>
				attempt({ id: input.attempt_id as string, version_id: input.version_id as string }),
			advance_attempt: (input) =>
				input.attempt_id === 'at_server000000001'
					? new OperationError('advance_attempt', 'not_found', 'no such Attempt')
					: attempt({ id: input.attempt_id as string }),
			finish_attempt: (input) => attempt({ id: input.attempt_id as string, finished_at: 'x' }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const resumed = await at.call('start_attempt', { branch_id: 'b_1' });
		expect(resumed.id).toBe('at_server000000001');
		await at.call('advance_attempt', { attempt_id: resumed.id, current_step_index: 2 });
		await at.call('finish_attempt', { attempt_id: resumed.id, note: 'Chez mes parents' });

		const before = at.sent.length;
		at.online();
		await at.outbox.flush();
		const sent = at.sent.slice(before);
		expect(sent.map((each) => each.operation)).toEqual([
			'advance_attempt',
			'start_attempt',
			'advance_attempt',
			'finish_attempt',
		]);
		const fresh = sent[1].input.attempt_id as string;
		expect(fresh).not.toBe('at_server000000001');
		expect(sent[1].input).toMatchObject({
			branch_id: 'b_1',
			version_id: 'v_1',
			lineage_id: 'l_1',
			started_at: sent[0].input.written_at,
			finished_at: sent[3].input.written_at,
		});
		expect(sent[2].input).toMatchObject({ attempt_id: fresh, current_step_index: 2 });
		expect(sent[3].input).toMatchObject({ attempt_id: fresh, note: 'Chez mes parents' });
		expect(at.kept()?.queue).toEqual([]);
	});

	it('says, with a cooking it held whole, when it finished it', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: (input) => attempt({ id: input.attempt_id as string }),
			finish_attempt: (input) => attempt({ id: input.attempt_id as string, finished_at: 'x' }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		const finished = await at.call('finish_attempt', { attempt_id: started.id });
		at.online();
		await at.outbox.flush();
		const start = at.sent.find((each) => each.operation === 'start_attempt')!;
		expect(start.input.finished_at).toBe(finished.finished_at);
	});

	it('drops a held write to a cooking thrown away after it was made, and sends nothing again', async () => {
		const gone = (operation: string) =>
			new OperationError(operation, 'not_found', 'no such Attempt', {
				reason: 'thrown_away_since',
			});
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			start_attempt: () => gone('start_attempt'),
			advance_attempt: () => gone('advance_attempt'),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('advance_attempt', { attempt_id: started.id, current_step_index: 1 });
		const before = at.sent.length;
		at.online();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await at.outbox.flush();
		warn.mockRestore();
		expect(at.sent.slice(before).map((each) => each.operation)).toEqual([
			'start_attempt',
			'advance_attempt',
		]);
		expect(at.kept()?.queue).toEqual([]);
		// Over here too: not resumed with no network.
		at.offline();
		expect((await at.call('start_attempt', { branch_id: 'b_1' })).id).not.toBe(started.id);
	});

	it('brings back no diary entry thrown away elsewhere for a note written to it after', async () => {
		const finished = attempt({
			finished_at: '2026-09-12T11:00:00.000Z',
			created_at: '2026-09-12T10:00:00.000Z',
			resumable: false,
		});
		const at = world({
			list_attempts: () => ({
				attempts: [{ ...finished, recipe: { branch_id: 'b_1', title: 'Katsu Curry' } }],
			}),
			edit_attempt: () => new OperationError('edit_attempt', 'not_found', 'no such Attempt'),
		});
		await at.call('list_attempts');
		at.offline();
		await at.call('edit_attempt', { attempt_id: finished.id, note: 'Trop salé.' });
		const before = at.sent.length;
		at.online();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await at.outbox.flush();
		warn.mockRestore();
		expect(at.sent.slice(before).map((each) => each.operation)).toEqual(['edit_attempt']);
		expect(at.kept()?.queue).toEqual([]);
	});

	it('goes on with a cooking whose held finish the server did not make', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			// Moved on on the iPad since: the finish does not end it.
			finish_attempt: () => attempt({ current_step_index: 2 }),
			get_current_attempt: () => ({ attempt: attempt({ current_step_index: 2 }) }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		at.offline();
		await at.call('finish_attempt', { attempt_id: online.id });
		at.online();
		await at.outbox.flush();
		const current = await at.call('get_current_attempt', { lineage_id: 'l_1' });
		expect(current.attempt?.id).toBe(online.id);
	});

	it('sends a cooking again once at most, whatever refuses it', async () => {
		const at = world({
			get_current_attempt: () => ({ attempt: attempt() }),
			advance_attempt: () => new OperationError('advance_attempt', 'not_found', 'no such Attempt'),
			start_attempt: () => new OperationError('start_attempt', 'bad_request', 'no'),
		});
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 1 });
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 2 });
		const before = at.sent.length;
		at.online();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await at.outbox.flush();
		warn.mockRestore();
		expect(at.sent.slice(before).map((each) => each.operation)).toEqual([
			'advance_attempt',
			'start_attempt',
		]);
		expect(at.kept()?.queue).toEqual([]);
	});

	it('resumes a cooking a diary older than it leaves out', async () => {
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			list_attempts: () => ({ attempts: [] }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('list_attempts');
		at.offline();
		expect((await at.call('start_attempt', { branch_id: 'b_1' })).id).toBe(online.id);
	});

	it('is not told by a diary no newer than the one that left it out that a cooking is there', async () => {
		const later = {
			...attempt({ id: 'at_later0000000001', created_at: '2026-09-19T11:00:00.000Z' }),
			recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
		};
		const diary: { attempts: unknown[] } = { attempts: [later] };
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			list_attempts: () => diary,
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.call('list_attempts');
		// An older copy, from before it was thrown away, names it.
		diary.attempts = [later, { ...attempt(), recipe: later.recipe }];
		await at.call('list_attempts');
		at.offline();
		expect((await at.call('start_attempt', { branch_id: 'b_1' })).id).not.toBe(online.id);
	});

	it('is told only by a diary newer still that a cooking thrown away is there after all', async () => {
		const diary: { attempts: unknown[] } = {
			attempts: [
				{
					...attempt({ id: 'at_later0000000001', created_at: '2026-09-19T11:00:00.000Z' }),
					recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
				},
			],
		};
		const at = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			get_current_attempt: () => ({ attempt: attempt() }),
			list_attempts: () => diary,
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		// A read of the cooking In Progress made before it was thrown away.
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		await at.call('list_attempts');
		at.offline();
		// With no network, that read is answered from the copy kept: no proof.
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		expect((await at.call('start_attempt', { branch_id: 'b_1' })).id).not.toBe(online.id);

		const again = world({
			get_recipe: () => recipe,
			start_attempt: () => attempt(),
			list_attempts: () => diary,
		});
		diary.attempts = [
			{
				...attempt({ id: 'at_later0000000001', created_at: '2026-09-19T11:00:00.000Z' }),
				recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
			},
		];
		await again.call('get_recipe', { branch_id: 'b_1' });
		await again.call('start_attempt', { branch_id: 'b_1' });
		await again.call('list_attempts');
		diary.attempts = [
			{
				...attempt({ id: 'at_later0000000001', created_at: '2026-09-19T11:00:00.000Z' }),
				recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
			},
			{
				...attempt({ id: 'at_later0000000002', created_at: '2026-09-19T12:00:00.000Z' }),
				recipe: { branch_id: 'b_1', title: 'Katsu Curry' },
			},
			{ ...attempt(), recipe: { branch_id: 'b_1', title: 'Katsu Curry' } },
		];
		await again.call('list_attempts');
		again.offline();
		expect((await again.call('start_attempt', { branch_id: 'b_1' })).id).toBe(online.id);
	});

	it('keeps one phone’s order when the network cuts a sending short', async () => {
		let cut = false;
		const at = world(
			{
				get_current_attempt: () => ({ attempt: attempt() }),
				edit_attempt: (input) => attempt({ id: input.attempt_id as string }),
				advance_attempt: (input) => {
					if (cut && input.current_step_index === 2) {
						at.offline();
						return new OperationError('advance_attempt', 'internal', 'lost', { reached: false });
					}
					return attempt({ id: input.attempt_id as string });
				},
			},
			// Step 2 reaches the server late, and its answer is lost.
			(operation, input) =>
				cut && operation === 'advance_attempt' && input.current_step_index === 2 ? 10 * 60_000 : 0,
		);
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const name = await at.outbox.keepPhotograph(new Blob(['plate']));
		await at.call('edit_attempt', { attempt_id: 'at_server000000001', add_photographs: [name] });
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 1 });
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 2 });
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 3 });
		cut = true;
		at.online();
		await at.outbox.flush();
		cut = false;
		at.online();
		await at.outbox.flush();
		const landed = at.sent
			.filter((each) => each.operation === 'advance_attempt' && each.input.current_step_index)
			.map(
				(each) =>
					Date.parse(each.input.written_at as string) +
					(each.at - Date.parse(each.input.sent_at as string)),
			);
		// Step 1, step 2 whose answer was lost, step 2 again, step 3.
		expect(landed).toHaveLength(4);
		expect(landed[0]).toBeLessThan(landed[2]);
		// The server may have taken step 2 the first time: step 3 lands after it.
		expect(landed[1]).toBeLessThan(landed[3]);
	});

	it('adds none of the time spent offline to what it sends after a sending was cut short', async () => {
		let cut = true;
		const at = world({
			get_current_attempt: () => ({ attempt: attempt() }),
			advance_attempt: (input) => {
				if (cut && input.current_step_index === 2) {
					at.offline();
					return new OperationError('advance_attempt', 'internal', 'lost', { reached: false });
				}
				return attempt({ id: input.attempt_id as string });
			},
			delete_attempt: () => ({ deleted: false }),
		});
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 1 });
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 2 });
		at.online();
		await at.outbox.flush();
		cut = false;
		// An hour with no network, then the cook throws it away.
		at.wait(60 * 60_000);
		const thrown = await at.call('delete_attempt', { attempt_id: 'at_server000000001' });
		expect(thrown).toEqual({ deleted: true });
		at.online();
		await at.outbox.flush();
		const sent = at.sent.find((each) => each.operation === 'delete_attempt')!;
		const landed =
			Date.parse(sent.input.written_at as string) +
			(sent.at - Date.parse(sent.input.sent_at as string));
		expect(landed - Date.parse(sent.input.written_at as string)).toBeLessThan(10 * 60_000);
	});

	it('still tells the server of a cooking thrown away whose start may have reached it', async () => {
		let lost = true;
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: null }),
			// The server takes the start, and its answer never reaches the phone.
			start_attempt: (input) =>
				lost
					? new OperationError('start_attempt', 'internal', 'lost', { reached: false })
					: attempt({ id: input.attempt_id as string }),
			delete_attempt: () => ({ deleted: true }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		const started = await at.call('start_attempt', { branch_id: 'b_1' });
		await at.outbox.flush();
		expect(at.kept()?.queue.map((each) => each.operation)).toEqual(['start_attempt']);
		at.offline();
		await at.call('delete_attempt', { attempt_id: started.id });
		lost = false;
		const before = at.sent.length;
		at.online();
		await at.outbox.flush();
		const sent = at.sent.slice(before);
		expect(sent.map((each) => each.operation)).toEqual(['delete_attempt']);
		expect(sent[0].input.attempt_id).toBe(started.id);
		expect(at.kept()?.queue).toEqual([]);
	});

	it('forgets having thrown away a cooking the server kept, taken up elsewhere since', async () => {
		const at = world({
			get_recipe: () => recipe,
			get_current_attempt: () => ({ attempt: attempt({ current_step_index: 2 }) }),
			start_attempt: () => attempt(),
			delete_attempt: () => ({ deleted: false }),
		});
		await at.call('get_recipe', { branch_id: 'b_1' });
		const online = await at.call('start_attempt', { branch_id: 'b_1' });
		at.offline();
		await at.call('delete_attempt', { attempt_id: online.id });
		at.online();
		await at.outbox.flush();
		const current = await at.call('get_current_attempt', { lineage_id: 'l_1' });
		expect(current.attempt?.id).toBe(online.id);
	});

	it('lands one phone’s held writes in the order they were made, whatever a picture’s upload took', async () => {
		const at = world({
			get_current_attempt: () => ({ attempt: attempt() }),
			edit_attempt: (input) => attempt({ id: input.attempt_id as string }),
			advance_attempt: (input) => attempt({ id: input.attempt_id as string }),
		});
		await at.call('get_current_attempt', { lineage_id: 'l_1' });
		at.offline();
		const name = await at.outbox.keepPhotograph(new Blob(['plate']));
		await at.call('edit_attempt', { attempt_id: 'at_server000000001', add_photographs: [name] });
		await at.call('advance_attempt', { attempt_id: 'at_server000000001', current_step_index: 2 });
		at.online();
		await at.outbox.flush();
		// Each time as the server moves it: by the gap between its own clock as
		// the write arrives and the phone's clock the write says it was sent at.
		const landed = at.sent
			.filter((each) => each.input.written_at)
			.map(
				(each) =>
					Date.parse(each.input.written_at as string) +
					(each.at - Date.parse(each.input.sent_at as string)),
			);
		expect(landed).toHaveLength(2);
		expect(landed[0]).toBeLessThan(landed[1]);
	});

	it('holds a tap made while an earlier one is unanswered behind it', async () => {
		let release: () => void = () => {};
		const hang = new Promise<void>((resolve) => (release = resolve));
		let asked = 0;
		const at = world({
			get_shopping_list: () => ({ chosen: [], rows: [] }),
			get_reading_preferences: () => ({ reading_language: 'en', reading_measures: 'metric' }),
			add_loose_item: async () => {
				asked += 1;
				if (asked > 1) return { chosen: [], rows: [] };
				await hang;
				return new OperationError('add_loose_item', 'internal', 'lost', { reached: false });
			},
		});
		await at.call('get_shopping_list');
		await at.call('get_reading_preferences');
		const first = at.call('add_loose_item', { text: 'curry roux' });
		await vi.waitFor(() => expect(asked).toBe(1));
		const second = at.call('add_loose_item', { text: 'milk' });
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(asked).toBe(1);
		release();
		await Promise.all([first, second]);
		await at.outbox.flush();
		const sent = at.sent
			.filter((each) => each.operation === 'add_loose_item')
			.map((each) => each.input.text);
		expect(sent).toEqual(['curry roux', 'curry roux', 'milk']);
		expect(at.kept()?.queue).toEqual([]);
	});
});

/**
 * Every way of adding a recipe, answered once the cook has gone to another page
 * (#998): nobody is moved, and a refusal is said once on the card. The acts are
 * `Adding`'s, pressed in the add sheet, as on Recipes and Home.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import AddOrImportTestHarness from '../AddOrImportTestHarness.svelte';
import { standIn, type Answers } from '#lib/api/stand-in.js';
import { waitForJob } from '#lib/api/job.js';
import { forgetArrival, theArrival } from '#lib/arrival.svelte.js';
import { forgetPaste, takePaste } from '#lib/pasted.svelte.js';
import Unsaid from '#lib/Unsaid.svelte';
import { signedOutHere } from '#lib/offline/library.svelte.js';
import { takeAdded } from './added';
import { Adding } from './adding.svelte';
import { goesOn, saidThere } from '../../testing/gone-on';
import { heldBack } from '../../testing/held-back';
import { arrived, setOff } from '../../testing/navigating.svelte';
import { went } from '../../testing/navigation';
import { cookbookLabel } from '../../testing/recipes';

afterEach(() => {
	arrived();
	forgetArrival();
	forgetPaste();
});

const FULL = 'The disk is full.';
const PAGE = 'https://example.test/osso-buco';
const REEL = 'https://www.instagram.com/reel/C8kqZr3t0Lm';
const TEXT = 'Lemon loaf\n4 eggs\nBake it.';

const report = (over: Record<string, unknown> = {}) => ({
	import_id: 'i_1',
	cookbook_id: 'c_home',
	source_kind: 'web',
	arrived: [
		{
			foreign_id: 'b_theirs',
			status: 'created',
			lineage_id: 'l_soba',
			branch_id: 'b_made',
			title: 'Soba with walnut miso',
		},
	],
	offered: [],
	unreadable: [],
	left_out: [],
	related_candidates: [],
	...over,
});
const finished = (operation: string, result: unknown) => ({
	id: 'j_9',
	operation,
	status: 'completed' as const,
	progress: { done: 1, total: 1 },
	error: null,
	errorCode: null,
	created_at: '2026-12-25T10:00:00.000Z',
	updated_at: '2026-12-25T10:00:02.000Z',
	result,
});
const READ = {
	title: 'Lemon loaf',
	lines: [
		{ kind: 'line', text: '4 eggs' },
		{ kind: 'line', text: 'Bake it.' },
	],
	boundary: 1,
	note: null,
};
const MADE = {
	branch_id: 'b_made',
	lineage_id: 'l_new',
	read_mark: 'm_1',
	cookbook: cookbookLabel(),
	name: null,
	writes: true,
	mine: true,
	arrived: false,
	hand_id: 'h_1',
	language: 'en',
	origin_address: null,
	head_version_id: 'v_new',
	versions: [],
	translation: null,
	tags: [],
	related_recipes: [],
	cooked: { count: 0, last_cooked_at: null, ratings: [] },
	foods_created: [],
};

async function openAt(row: RegExp) {
	// The sheet's own list: the offer beside it opens it at the address.
	await fireEvent.click(screen.getByRole('button', { name: /Add one from a web page/ }));
	await fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
	await fireEvent.click(await screen.findByRole('button', { name: row }));
}
async function type(label: string | RegExp, value: string) {
	const field = await screen.findByLabelText(label);
	await fireEvent.input(field, { target: { value } });
	await fireEvent.submit(field.closest('form')!);
}
async function pick(label: string, name: string, kind: string) {
	await fireEvent.change(screen.getAllByLabelText(label)[0]!, {
		target: { files: [new File(['x'], name, { type: kind })] },
	});
}

/** A way that asks for words in the sheet: its row, its field, and what was typed into it. */
const TYPED: Record<string, { row: RegExp; field: string | RegExp; value: string }> = {
	'a web page': { row: /From a web page/, field: /address/, value: PAGE },
	'text Kamosu reads': {
		row: /From text you copied/,
		field: 'The recipe, pasted as text',
		value: TEXT,
	},
	'a title': { row: /Write it yourself/, field: 'What is it called?', value: 'Granola' },
	'text for the agent': {
		row: /From text you copied/,
		field: 'The recipe, pasted as text',
		value: TEXT,
	},
	'a video': { row: /From a video/, field: "The video's web address", value: REEL },
};
async function ask(name: string) {
	const { row, field, value } = TYPED[name];
	await openAt(row);
	await type(field, value);
}

interface Way {
	/** The Operation held back. */
	operation: keyof Answers;
	agent?: boolean;
	answers?: Answers;
	press: () => Promise<void>;
	yes: unknown;
	said: string;
	/** What the card hands back to copy. */
	typed?: string;
	/** Where a cook who waited is taken; nowhere for what is checked first. */
	opens?: string;
}

const WAYS: Record<string, Way> = {
	'a web page': {
		operation: 'import_web_link',
		answers: { get_job: finished('import_web_link', report()) as never },
		press: () => ask('a web page'),
		yes: { job_id: 'j_9' },
		said: 'The web page was not added',
		typed: PAGE,
		opens: '/recipes/b_made',
	},
	'a recipe file': {
		operation: 'import_bundle',
		answers: { get_job: finished('import_bundle', report({ source_kind: 'bundle' })) as never },
		press: () => pick('Add a recipe from a Kamosu zip file', 'soba.zip', 'application/zip'),
		yes: { job_id: 'j_9' },
		said: 'soba.zip was not added',
		opens: '/recipes/b_made',
	},
	'a PDF Kamosu reads': {
		operation: 'read_recipe_pdf',
		press: () => pick('Add a recipe from a PDF', 'loaf.pdf', 'application/pdf'),
		yes: READ,
		said: 'loaf.pdf was not added',
	},
	'text Kamosu reads': {
		operation: 'read_pasted_recipe',
		press: () => ask('text Kamosu reads'),
		yes: READ,
		said: 'The recipe you pasted was not added',
		typed: TEXT,
	},
	'text once checked': {
		operation: 'create_recipe',
		answers: { read_pasted_recipe: READ as never },
		press: async () => {
			await openAt(/From text you copied/);
			await type('The recipe, pasted as text', TEXT);
			await fireEvent.click(await screen.findByRole('button', { name: 'Make this recipe' }));
		},
		yes: MADE,
		said: 'Lemon loaf was not added',
		typed: '4 eggs\nBake it.',
		opens: '/recipes/b_made',
	},
	'a title': {
		operation: 'create_recipe',
		press: () => ask('a title'),
		yes: MADE,
		said: 'Granola was not added',
		opens: '/recipes/b_made',
	},
	'a photo for the agent': {
		operation: 'import_by_agent',
		agent: true,
		press: async () => {
			await pick("Send a photo of a page to Kamosu's AI agent", 'card.jpg', 'image/jpeg');
			await fireEvent.click(await screen.findByRole('button', { name: 'Send' }));
		},
		yes: { job_id: 'j_new', source_kind: 'picture' },
		said: 'Your recipe was not sent to the AI agent',
		opens: '/imports/j_new',
	},
	'a PDF for the agent': {
		operation: 'import_by_agent',
		agent: true,
		press: async () => {
			await pick('Add a recipe from a PDF', 'loaf.pdf', 'application/pdf');
			await fireEvent.click(await screen.findByRole('button', { name: 'Send' }));
		},
		yes: { job_id: 'j_new', source_kind: 'pdf' },
		said: 'Your recipe was not sent to the AI agent',
		opens: '/imports/j_new',
	},
	'text for the agent': {
		operation: 'import_by_agent',
		agent: true,
		press: () => ask('text for the agent'),
		yes: { job_id: 'j_new', source_kind: 'pasted_text' },
		said: 'Your recipe was not sent to the AI agent',
		typed: TEXT,
		opens: '/imports/j_new',
	},
	'a video': {
		operation: 'import_by_agent',
		agent: true,
		press: () => ask('a video'),
		yes: { job_id: 'j_new', source_kind: 'web' },
		said: 'Your recipe was not sent to the AI agent',
		typed: REEL,
		opens: '/imports/j_new',
	},
};
const names = Object.keys(WAYS);
/** A page with no recipe data, on an instance with no Runner (#301): the same act, another end. */
WAYS['a web page read as text'] = {
	...WAYS['a web page'],
	answers: {
		get_job: finished(
			'import_web_link',
			report({ arrived: [], to_check: { ...READ, source: { text: 'example.test', link: PAGE } } }),
		) as never,
	},
};
const moving = names.filter((name) => WAYS[name].opens);
const checked = names.filter((name) => !WAYS[name].opens);

async function pressed(name: string) {
	const way = WAYS[name];
	const held = heldBack<never>();
	const kamosu = standIn({
		runner_status: { has_runner: way.agent ?? false, last_asked_at: null },
		list_replays: { replays: [] },
		...way.answers,
		[way.operation]: () => held.answer,
	});
	render(AddOrImportTestHarness, {
		props: { client: kamosu.client, upload: vi.fn(async () => 'u_staged') },
	});
	await way.press();
	await vi.waitFor(() =>
		expect(kamosu.calls.some((call) => call.operation === way.operation)).toBe(true),
	);
	return {
		refuse: () => held.release({ refuse: 'internal', message: FULL } as never),
		accept: async () => {
			held.release(way.yes as never);
			await new Promise((wake) => setTimeout(wake, 30));
		},
	};
}

async function saysIt(name: string, why = FULL) {
	const { said, typed } = WAYS[name];
	const card = await saidThere(said);
	expect(card).toHaveTextContent(why);
	expect(screen.getAllByRole('alert')).toHaveLength(1);
	const copy = within(card).queryByRole('button', { name: 'Copy what I wrote' });
	expect(copy !== null).toBe(typed !== undefined);
	if (typed) expect(card.textContent).toContain(typed);
	// Said once: put away, nothing waits behind it.
	await fireEvent.click(
		within(card).getByRole('button', { name: typed ? 'Drop my changes' : 'Got it' }),
	);
	expect(screen.queryByRole('alert')).toBeNull();
}

describe('adding a recipe, answered once the cook has gone on (#998)', () => {
	it.each(names)('says %s refused on the next page', async (name) => {
		const { refuse } = await pressed(name);
		goesOn();
		refuse();
		await saysIt(name);
	});

	it.each(names)('says %s refused while the next page is still being fetched', async (name) => {
		const { refuse } = await pressed(name);
		setOff('/recipes', '/plan');
		refuse();
		await screen.findByText(FULL);
		goesOn();
		await saysIt(name);
	});

	it.each(names)('says %s refused in place to a cook who stayed, and on no card', async (name) => {
		const { refuse } = await pressed(name);
		refuse();
		expect(await screen.findByText(FULL)).toBeInTheDocument();
		goesOn();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it.each(moving)('moves nobody who has left, after %s', async (name) => {
		const { accept } = await pressed(name);
		goesOn();
		await accept();
		expect(went).not.toHaveBeenCalled();
		// A paste is made of its title first, and its lines still wait to be saved.
		if (name === 'text once checked') await saidThere('Lemon loaf was added with only its title');
		else expect(screen.queryByRole('alert')).toBeNull();
		// Nothing greets them as just added when they open it another day.
		expect(takeAdded('b_made')).toBe(false);
		expect(theArrival()).toBeUndefined();
	});

	it.each(moving)('moves nobody on their way to another page, after %s', async (name) => {
		const { accept } = await pressed(name);
		setOff('/recipes', '/plan');
		await accept();
		expect(went).not.toHaveBeenCalled();
	});

	it.each(moving)('still takes a cook who waited to what %s made', async (name) => {
		const { accept } = await pressed(name);
		await accept();
		expect(went).toHaveBeenCalledWith(WAYS[name].opens);
	});

	it.each(checked)('says %s was read with nobody left to check it', async (name) => {
		const { accept } = await pressed(name);
		goesOn();
		await accept();
		await saysIt(name, 'Kamosu read it, but you left before checking what it made of it.');
	});

	it('says a web page read as text was not added, with nobody left to check it', async () => {
		const { accept } = await pressed('a web page read as text');
		goesOn();
		await accept();
		await saysIt('a web page', 'you left before checking what it made of it');
	});

	it('hands back the address of a page read as text, where its recipe was refused', async () => {
		const read = { ...READ, source: { text: 'example.test', link: PAGE } };
		const held = heldBack<never>();
		const { client } = standIn({
			runner_status: { has_runner: false, last_asked_at: null },
			list_replays: { replays: [] },
			import_web_link: { job_id: 'j_9' },
			get_job: finished('import_web_link', report({ arrived: [], to_check: read })) as never,
			create_recipe: () => held.answer,
		});
		render(AddOrImportTestHarness, { props: { client, upload: vi.fn() } });
		await openAt(/From a web page/);
		await type(/address/, PAGE);
		await fireEvent.click(await screen.findByRole('button', { name: 'Make this recipe' }));
		goesOn();
		held.release({ refuse: 'internal', message: FULL } as never);
		expect(await saidThere('Lemon loaf was not added')).toHaveTextContent(PAGE);
	});

	it.each([
		['a PDF', () => pick('Add a recipe from a PDF', 'loaf.pdf', 'application/pdf'), 'loaf.pdf'],
		[
			'a photo',
			() => pick("Send a photo of a page to Kamosu's AI agent", 'card.jpg', 'image/jpeg'),
			'card.jpg',
		],
	])('says %s chosen just before leaving was not sent', async (_, press, name) => {
		const held = heldBack<never>();
		let asked = 0;
		const { client } = standIn({
			runner_status: () => {
				asked += 1;
				return held.answer;
			},
			list_replays: { replays: [] },
		});
		render(AddOrImportTestHarness, { props: { client, upload: vi.fn() } });
		await press();
		await vi.waitFor(() => expect(asked).toBe(1));
		goesOn();
		held.release({ has_runner: true, last_asked_at: null } as never);
		expect(await saidThere(`${name} was not added`)).toHaveTextContent(
			'You left before sending it to the AI agent.',
		);
	});

	it('takes no read that failed on the way out for a refusal, since the import carries on', async () => {
		let reads = 0;
		const held = heldBack<never>();
		const { client } = standIn({
			runner_status: { has_runner: false, last_asked_at: null },
			list_replays: { replays: [] },
			import_web_link: { job_id: 'j_9' },
			get_job: () =>
				++reads === 1 ? held.answer : (finished('import_web_link', report()) as never),
		});
		render(AddOrImportTestHarness, { props: { client, upload: vi.fn() } });
		await openAt(/From a web page/);
		await type(/address/, PAGE);
		await vi.waitFor(() => expect(reads).toBe(1));
		setOff('/recipes', '/plan');
		held.release({ refuse: 'internal', message: 'Kamosu could not be reached.' } as never);
		await vi.waitFor(() => expect(reads).toBe(2), { timeout: 3000 });
		goesOn();
		await new Promise((wake) => setTimeout(wake, 30));
		expect(screen.queryByRole('alert')).toBeNull();
		expect(went).not.toHaveBeenCalled();
	});

	it('says a paste made after leaving holds its title alone, and keeps its lines', async () => {
		const { accept } = await pressed('text once checked');
		goesOn();
		await accept();
		const card = await saidThere('Lemon loaf was added with only its title');
		expect(within(card).getByRole('button', { name: 'Open the recipe' })).toBeVisible();
		expect(takePaste('b_made')?.ingredients).toEqual([{ kind: 'ingredient', text: '4 eggs' }]);
		// Its page has them, so the card has nothing left to say.
		await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
	});

	it.each(names)(
		'says nothing of %s to whoever is there once the cook has signed out',
		async (name) => {
			const { refuse } = await pressed(name);
			goesOn();
			signedOutHere();
			refuse();
			await new Promise((wake) => setTimeout(wake, 30));
			expect(screen.queryByRole('alert')).toBeNull();
		},
	);

	it('keeps no paste made after its cook signed out', async () => {
		const { accept } = await pressed('text once checked');
		goesOn();
		signedOutHere();
		await accept();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(takePaste('b_made')).toBeUndefined();
	});
});

const typedIn = Object.keys(TYPED);

describe('adding a recipe, refused to a cook who went back in the sheet (#1000)', () => {
	const back = async () => fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
	const choose = (row: RegExp) =>
		fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: row }));

	/** Said once, in the sheet, and on no card under it. */
	async function saidInTheSheet(name: string) {
		const said = await within(screen.getByRole('dialog')).findByRole('alert');
		expect(said).toHaveTextContent(FULL);
		expect(said).toHaveTextContent(WAYS[name].said);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	}
	async function pressedWithTheCard(name: string) {
		const way = await pressed(name);
		render(Unsaid, { props: { pathname: '/recipes' } });
		return way;
	}

	it.each(typedIn)('says %s on the list of ways, and keeps what was typed', async (name) => {
		const { refuse } = await pressedWithTheCard(name);
		await back();
		refuse();
		await saidInTheSheet(name);

		await choose(TYPED[name].row);
		expect(await screen.findByLabelText(TYPED[name].field)).toHaveValue(TYPED[name].value);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it.each(typedIn)('names %s where another way is open by then', async (name) => {
		const { refuse } = await pressedWithTheCard(name);
		await back();
		await choose(name === 'a title' ? /From text you copied/ : /Write it yourself/);
		refuse();
		await saidInTheSheet(name);
	});

	it.each(typedIn)('says %s with no name where its own way is still open', async (name) => {
		const { refuse } = await pressedWithTheCard(name);
		refuse();
		const said = await within(screen.getByRole('dialog')).findByRole('alert');
		expect(said.textContent?.trim()).toBe(FULL);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	});

	it.each(typedIn)('says %s under the title once the sheet was closed', async (name) => {
		const { refuse } = await pressedWithTheCard(name);
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		refuse();
		expect(await screen.findByRole('alert')).toHaveTextContent(FULL);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('names a file refused once the sheet was opened again', async () => {
		const { refuse } = await pressedWithTheCard('a recipe file');
		await fireEvent.click(screen.getByRole('button', { name: /Add one from a web page/ }));
		await back();
		refuse();
		await saidInTheSheet('a recipe file');
	});

	it('says a text is still on its way in a box opened again meanwhile', async () => {
		const { refuse } = await pressedWithTheCard('text for the agent');
		await back();
		await choose(/From text you copied/);
		expect(screen.getByRole('button', { name: 'Sending…' })).toHaveAttribute('aria-busy', 'true');
		refuse();
		expect(await screen.findByRole('button', { name: 'Send' })).toBeEnabled();
	});

	it('still shows a text to check to a cook who went back', async () => {
		const { accept } = await pressedWithTheCard('text Kamosu reads');
		await back();
		await accept();
		expect(await screen.findByRole('button', { name: 'Make this recipe' })).toBeVisible();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('holds the sheet a text is checked on until its recipe is made or refused', async () => {
		const { refuse } = await pressedWithTheCard('text once checked');
		const sheetBack = screen.getByRole('button', { name: 'Back' });
		expect(sheetBack).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Saving…' })).toHaveAttribute('aria-busy', 'true');
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		refuse();
		expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(FULL);
		expect(screen.getAllByRole('alert')).toHaveLength(1);

		// Said once: the box it goes back to does not say it again.
		await fireEvent.click(sheetBack);
		expect(await screen.findByLabelText('The recipe, pasted as text')).toHaveValue(TEXT);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('keeps the sheet a text is checked on until the recipe it made has opened', async () => {
		const { accept } = await pressedWithTheCard('text once checked');
		const opening = heldBack<void>();
		went.mockReturnValueOnce(opening.answer);
		await accept();
		expect(went).toHaveBeenCalledWith('/recipes/b_made');
		expect(screen.getByRole('button', { name: 'Saving…' })).toBeInTheDocument();
		opening.release();
		await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Saving…' })).toBeNull());
	});

	it('takes a fault of its own for no refusal, while it reads a text', async () => {
		const fault = new TypeError('no lines');
		const { client } = standIn({ runner_status: { has_runner: false, last_asked_at: null } });
		const broken = { ...client, readPastedRecipe: () => Promise.reject(fault) };
		const adding = new Adding(broken, vi.fn(), {
			mayMove: () => true,
			unwatched: () => false,
			elsewhere: () => () => false,
		});
		await expect(adding.text(TEXT)).rejects.toBe(fault);
		expect(adding.failed).toBeUndefined();
		expect(adding.busy).toBe(false);
	});

	it('says what was refused on the photo sheet there only', async () => {
		const { refuse } = await pressedWithTheCard('a photo for the agent');
		refuse();
		expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(FULL);
		await back();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('takes no other act while a chosen photo waits to hear of an agent', async () => {
		const held = heldBack<never>();
		let asked = 0;
		const { client } = standIn({
			// The sheet asks as it opens, and the photo asks again.
			runner_status: () =>
				++asked === 1 ? ({ has_runner: false, last_asked_at: null } as never) : held.answer,
			list_replays: { replays: [] },
		});
		render(AddOrImportTestHarness, { props: { client, upload: vi.fn() } });
		await openAt(/Write it yourself/);
		await fireEvent.input(screen.getByLabelText('What is it called?'), {
			target: { value: 'Granola' },
		});
		await pick("Send a photo of a page to Kamosu's AI agent", 'card.jpg', 'image/jpeg');
		await vi.waitFor(() => expect(asked).toBe(2));
		expect(screen.getByRole('button', { name: 'Write a recipe' })).toBeDisabled();
		await back();
		for (const row of [/From a recipe file/, /From a PDF/])
			expect(screen.getByRole('button', { name: row })).toBeDisabled();
		held.release({ has_runner: false, last_asked_at: null } as never);
		expect(await screen.findByRole('alert')).toHaveTextContent('card.jpg was not added');
		expect(screen.getByRole('button', { name: /From a PDF/ })).toBeEnabled();
	});
});

describe('waiting for a Job nobody watches any more (#998)', () => {
	const unreachable = { refuse: 'internal', message: 'Kamosu could not be reached.' } as const;
	it('reads on past the wait, to say how it ends', async () => {
		let reads = 0;
		const { client } = standIn({
			get_job: () =>
				({
					...finished('import_web_link', report()),
					...(++reads < 4 ? { status: 'running', result: null } : {}),
				}) as never,
		});
		const wait = { every: 5, giveUpAfter: 1, unwatched: () => true };
		expect((await waitForJob(client, 'j_9', wait)).status).toBe('completed');
	});

	it('outlives one read that failed past the wait', async () => {
		let reads = 0;
		const { client } = standIn({
			get_job: () => {
				reads += 1;
				if (reads === 8) return unreachable;
				const over = reads < 10 ? { status: 'running', result: null } : {};
				return { ...finished('import_web_link', report()), ...over } as never;
			},
		});
		const wait = { every: 20, giveUpAfter: 80, unwatched: () => true };
		expect((await waitForJob(client, 'j_9', wait)).status).toBe('completed');
	});

	const asked = (watched: boolean) => {
		let reads = 0;
		const { client } = standIn({
			get_job: () =>
				++reads === 1 ? unreachable : (finished('import_web_link', report()) as never),
		});
		return waitForJob(client, 'j_9', { every: 1, unwatched: () => !watched });
	};

	it('reads it again where a read got no answer, since the Job carries on', async () => {
		expect((await asked(false)).status).toBe('completed');
	});

	it('says so to a cook who is waiting for it', async () => {
		await expect(asked(true)).rejects.toThrow('Kamosu could not be reached.');
	});
});

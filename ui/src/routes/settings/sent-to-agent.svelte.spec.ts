/**
 * Everything sent to Kamosu's AI agent (#463, option A), a page of Settings'
 * Add recipes, against a stand-in Kamosu.
 */

import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import Settings from './+page.svelte';
import SentPage from './agent/+page.svelte';
import { renderScreen } from '../../testing/render';
import { went } from '../../testing/navigation';
import { goesOn, saidThere } from '../../testing/gone-on';
import { heldBack } from '../../testing/held-back';
import { setOff } from '../../testing/navigating.svelte';
import Harness from '../../testing/Harness.svelte';
import { standIn, type Answers } from '#lib/api/stand-in.js';
import type { Sent } from '#lib/sent-to-agent.js';

const today = (hour: number, minute = 0) => {
	const at = new Date();
	at.setHours(hour, minute, 0, 0);
	return at.toISOString();
};
const daysAgo = (days: number) => {
	const at = new Date();
	at.setDate(at.getDate() - days);
	at.setHours(12, 0, 0, 0);
	return at.toISOString();
};

let id = 0;
function sent(more: Partial<Sent>): Sent {
	return {
		job_id: `j_${++id}`,
		created_at: today(9),
		ended_at: null,
		status: 'queued',
		kind: 'link',
		pages: 1,
		link: null,
		kept: true,
		first_words: null,
		preview: null,
		read_again: false,
		fills_in: false,
		recipe: null,
		reason: null,
		in_agents_words: false,
		ended_key: null,
		next: [],
		...more,
	};
}

const READING = sent({
	job_id: 'j_reading',
	created_at: today(10, 41),
	status: 'running',
	link: 'https://www.youtube.com/watch?v=y2AYFpYn8ws',
});
const PHOTOS = sent({
	job_id: 'j_photos',
	created_at: today(10, 39),
	kind: 'picture',
	pages: 3,
	preview: '/api/originals/j_photos/preview',
});
const REEL = sent({
	job_id: 'j_reel',
	created_at: daysAgo(1),
	ended_at: daysAgo(1),
	status: 'failed',
	link: 'https://www.instagram.com/reel/C8kqZr3t0Lm',
	reason: 'Instagram showed a sign-in page instead of the reel.',
	in_agents_words: true,
	next: ['send_link_again', 'paste_instead'],
});
const MADE = sent({
	job_id: 'j_made',
	created_at: daysAgo(1),
	ended_at: daysAgo(1),
	status: 'completed',
	kind: 'pasted_text',
	first_words: 'Pad kra pao. Serves 2. 300 g minced pork',
	recipe: { branch_id: 'b_pad', title: 'Pad kra pao' },
});
const JUMBLE = sent({
	job_id: 'j_jumble',
	created_at: daysAgo(1),
	ended_at: daysAgo(1),
	status: 'failed',
	kind: 'pasted_text',
	first_words: 'Korean Fried Chicken. 1 kg chicken wings',
	reason: 'The pasted text is a jumble of two dishes.',
	in_agents_words: true,
	next: ['send_again'],
});
const BARE = sent({
	job_id: 'j_bare',
	created_at: daysAgo(3),
	ended_at: daysAgo(3),
	status: 'failed',
	link: 'https://en.wikipedia.org/wiki/Tarte_Tatin',
	fills_in: true,
	recipe: { branch_id: 'b_tatin', title: 'Tarte Tatin' },
	reason: 'Kamosu tried this Job 3 times, and it never finished.',
	next: ['read_recipe_again'],
});
const STOPPED = sent({
	job_id: 'j_stopped',
	created_at: daysAgo(5),
	ended_at: daysAgo(5),
	status: 'cancelled',
	link: 'https://www.tiktok.com/@someone/video/1',
});
const GONE = sent({
	job_id: 'j_gone',
	created_at: daysAgo(40),
	ended_at: daysAgo(40),
	status: 'completed',
	kind: 'picture',
	kept: false,
	recipe: { branch_id: 'b_cake', title: 'Orange drizzle cake' },
});

const EVERY = [READING, PHOTOS, REEL, MADE, JUMBLE, BARE, STOPPED, GONE];

const signedIn: Answers = {
	list_sessions: { sessions: [] },
	meaning_search_status: { refuse: 'unauthorized' },
	runner_status: { has_runner: true, last_asked_at: today(10, 40) },
};

function sentPage(jobs: Sent[], more: Answers = {}) {
	return renderScreen(SentPage, { ...signedIn, list_agent_jobs: { jobs }, ...more });
}

/** The row a piece of its text is in. */
const rowOf = (text: string | RegExp) => screen.getByText(text).closest('li')!;

describe('the list of everything sent to the AI agent (#463)', () => {
	it('is a row of Add recipes on the Settings menu, under Brought in', async () => {
		renderScreen(Settings, {
			...signedIn,
			get_person: { person_id: 'p_1', name: 'Stéphane', is_operator: false },
		});
		const row = await screen.findByRole('link', { name: /Sent to the AI agent/ });
		expect(row).toHaveAttribute('href', '/settings/agent');
		expect(row).toHaveTextContent('Each link, text or photo, and how it ended');
		const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
		expect(links.indexOf('/settings/agent')).toBe(links.indexOf('/imports') + 1);
	});

	it('lists each send under its day, saying what was sent and how it ended', async () => {
		sentPage(EVERY);

		expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Yesterday' })).toBeInTheDocument();

		const reading = rowOf('youtube.com/watch?v=y2AYFpYn8ws');
		expect(reading).toHaveTextContent('Web link · 10:41');
		expect(within(reading).getByText('Reading')).toBeInTheDocument();

		const photos = rowOf('3 photos');
		expect(photos).toHaveTextContent('Photos · 10:39');
		expect(photos).toHaveTextContent("Waiting for Kamosu's AI agent");
		expect(photos.querySelector('img')).toHaveAttribute('src', '/api/originals/j_photos/preview');

		const made = rowOf(/Pad kra pao\. Serves 2/);
		expect(made).toHaveTextContent('“Pad kra pao. Serves 2. 300 g minced pork”');
		expect(within(made).getByRole('link', { name: 'Pad kra pao' })).toHaveAttribute(
			'href',
			'/recipes/b_pad',
		);

		const reel = rowOf('instagram.com/reel/C8kqZr3t0Lm');
		expect(reel).toHaveTextContent("Didn't work");
		expect(reel).toHaveTextContent(
			'The AI agent said: "Instagram showed a sign-in page instead of the reel."',
		);
		expect(within(reel).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
		expect(
			within(reel).getByRole('button', { name: 'Paste the text instead' }),
		).toBeInTheDocument();

		// Kamosu's own words are not put in the agent's mouth.
		const bare = rowOf('en.wikipedia.org/wiki/Tarte_Tatin');
		expect(bare).toHaveTextContent(
			"The AI agent couldn't finish: Kamosu tried this Job 3 times, and it never finished.",
		);
		expect(bare).toHaveTextContent('The recipe stays as Kamosu read it: Tarte Tatin');
		expect(within(bare).getByRole('button', { name: 'Read it again' })).toBeInTheDocument();

		expect(rowOf('tiktok.com/@someone/video/1')).toHaveTextContent(
			'You stopped it. Nothing arrived.',
		);

		const gone = rowOf('A photo. Kamosu keeps one for 30 days only.');
		expect(gone.querySelector('img')).toBeNull();
		expect(within(gone).getByRole('link', { name: 'Orange drizzle cake' })).toBeInTheDocument();
	});

	it('says a key ended where that is what stopped a send, and what to do', async () => {
		const recipe = { branch_id: 'b_pie', title: 'Plum pie' };
		const { kamosu } = sentPage(
			[
				{ ...STOPPED, link: 'https://a.example/', ended_key: 'add_only_key' },
				{ ...STOPPED, job_id: 'j_2', link: 'https://b.example/', ended_key: 'access_key' },
				{
					...STOPPED,
					job_id: 'j_3',
					link: 'https://c.example/',
					ended_key: 'add_only_key',
					recipe,
					next: ['read_recipe_again'],
				},
				{
					...STOPPED,
					job_id: 'j_4',
					link: 'https://d.example/',
					ended_key: 'access_key',
					recipe,
				},
			],
			{ read_recipe_again: { job_id: 'j_read', branch_id: 'b_pie' } },
		);

		expect((await screen.findByText('a.example/')).closest('li')).toHaveTextContent(
			"Stopped because your phone's key ended. Nothing arrived. Make a new setup code under Save from your phone, then share it again.",
		);
		expect(rowOf('b.example/')).toHaveTextContent(
			'Stopped because the key that sent it ended. Nothing arrived.',
		);
		expect(rowOf('c.example/')).toHaveTextContent(
			"Stopped because your phone's key ended. The recipe stays as it was: Plum pie",
		);
		expect(rowOf('d.example/')).toHaveTextContent(
			'Stopped because the key that sent it ended. The recipe stays as it was: Plum pie',
		);
		expect(screen.queryByText(/You stopped it/)).not.toBeInTheDocument();

		// Offered only where the Core says it would be answered.
		expect(within(rowOf('d.example/')).queryByRole('button')).not.toBeInTheDocument();
		await fireEvent.click(
			within(rowOf('c.example/')).getByRole('button', { name: 'Read it again' }),
		);
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_read'));
		expect(kamosu.calls).toContainEqual({
			operation: 'read_recipe_again',
			input: { branch_id: 'b_pie' },
		});
	});

	it('shows only what did not work, or only what is still working', async () => {
		sentPage(EVERY);

		await fireEvent.click(await screen.findByRole('button', { name: "Didn't work 3" }));
		const shown = () => screen.getAllByRole('listitem').length;
		expect(shown()).toBe(3);
		expect(screen.queryByText('youtube.com/watch?v=y2AYFpYn8ws')).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Still working 2' }));
		expect(shown()).toBe(2);
		expect(screen.getByRole('button', { name: 'Still working 2' })).toHaveAttribute(
			'aria-pressed',
			'true',
		);

		await fireEvent.click(screen.getByRole('button', { name: 'All 8' }));
		expect(shown()).toBe(8);
	});

	it('sends the same file again, and opens the new Job', async () => {
		const { kamosu } = sentPage([JUMBLE], {
			read_job_again: { job_id: 'j_again', source_kind: 'pasted_text' },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Send the same text again' }));
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_again'));
		expect(kamosu.calls).toContainEqual({
			operation: 'read_job_again',
			input: { job_id: 'j_jumble' },
		});
	});

	it('reads a recipe again, and opens the new Job', async () => {
		const { kamosu } = sentPage([BARE], {
			read_recipe_again: { job_id: 'j_read', branch_id: 'b_tatin' },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Read it again' }));
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_read'));
		expect(kamosu.calls).toContainEqual({
			operation: 'read_recipe_again',
			input: { branch_id: 'b_tatin' },
		});
	});

	it('says why, under the row, when asking again is refused', async () => {
		sentPage([JUMBLE], {
			read_job_again: { refuse: 'bad_request', message: 'Kamosu deleted what was handed over.' },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Send the same text again' }));
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Kamosu deleted what was handed over.',
		);
		expect(went).not.toHaveBeenCalled();
	});

	it('sends a link again as the + sends one', async () => {
		const { kamosu } = sentPage([REEL], {
			import_by_agent: { job_id: 'j_link', source_kind: 'web' },
		});

		await fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
		await vi.waitFor(() => expect(went).toHaveBeenCalledWith('/imports/j_link'));
		expect(kamosu.calls).toContainEqual({
			operation: 'import_by_agent',
			input: { link: REEL.link },
		});
	});

	it('offers another photo where the agent said this one holds no recipe', async () => {
		sentPage([
			sent({
				status: 'failed',
				kind: 'picture',
				reason: 'The picture you sent is solid black.',
				in_agents_words: true,
				next: ['choose_another'],
			}),
		]);

		const choose = await screen.findByRole('button', { name: 'Choose another photo' });
		const field = document.querySelector<HTMLInputElement>('input[type="file"][accept^="image"]')!;
		const opened = vi.spyOn(field, 'click');
		await fireEvent.click(choose);
		expect(opened).toHaveBeenCalled();
	});

	it('opens the paste box under a link that made nothing', async () => {
		sentPage([REEL]);

		const paste = await screen.findByRole('button', { name: 'Paste the text instead' });
		expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
		await fireEvent.click(paste);
		expect(paste).toHaveAttribute('aria-expanded', 'true');
		expect(rowOf('instagram.com/reel/C8kqZr3t0Lm')).toHaveTextContent(
			'The recipe from instagram.com/reel/C8kqZr3t0Lm, pasted here:',
		);
		expect(
			within(rowOf('instagram.com/reel/C8kqZr3t0Lm')).getByRole('textbox'),
		).toBeInTheDocument();
		// It sends to the agent, as the + does on an instance with a Runner.
		expect(
			await within(rowOf('instagram.com/reel/C8kqZr3t0Lm')).findByRole('button', {
				name: 'Send',
			}),
		).toBeInTheDocument();
	});

	it('reads the list again while the agent waits on a row', async () => {
		const { kamosu } = sentPage([PHOTOS]);
		await screen.findByText('3 photos');

		kamosu.answer('list_agent_jobs', {
			jobs: [
				{
					...PHOTOS,
					status: 'completed',
					ended_at: today(10, 45),
					recipe: { branch_id: 'b_card', title: 'Apple cake' },
				},
			],
		});
		expect(
			await screen.findByRole('link', { name: 'Apple cake' }, { timeout: 5000 }),
		).toBeInTheDocument();
	});

	it('keeps reading again after one reading fails, while a row still waits', async () => {
		const { kamosu } = sentPage([PHOTOS]);
		await screen.findByText('3 photos');

		kamosu.answer('list_agent_jobs', { refuse: 'busy' });
		await vi.waitFor(
			() => expect(kamosu.calls.filter((c) => c.operation === 'list_agent_jobs')).toHaveLength(2),
			{ timeout: 5000 },
		);
		expect(screen.getByText('3 photos')).toBeInTheDocument();

		kamosu.answer('list_agent_jobs', {
			jobs: [
				{
					...PHOTOS,
					status: 'completed',
					ended_at: today(10, 45),
					recipe: { branch_id: 'b_card', title: 'Apple cake' },
				},
			],
		});
		expect(
			await screen.findByRole('link', { name: 'Apple cake' }, { timeout: 5000 }),
		).toBeInTheDocument();
	});

	it('says when nothing has been sent', async () => {
		sentPage([]);
		expect(await screen.findByText(/Nothing sent to the AI agent yet\./)).toBeInTheDocument();
		expect(screen.queryByRole('group')).not.toBeInTheDocument();
	});

	it('shows the newest 20 first, and 20 older on each tap (#653)', async () => {
		const many = Array.from({ length: 45 }, (_, index) =>
			sent({
				link: `https://example.com/recipe-${index}`,
				status: 'completed',
				ended_at: daysAgo(index),
				created_at: daysAgo(index),
				recipe: { branch_id: `b_${index}`, title: `Recipe ${index}` },
			}),
		);
		sentPage(many);

		expect(await screen.findByText('Recipe 0')).toBeInTheDocument();
		expect(screen.getByText('Recipe 19')).toBeInTheDocument();
		expect(screen.queryByText('Recipe 20')).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Show 20 older' }));
		expect(screen.getByText('Recipe 39')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Show 5 older' }));
		expect(screen.getByText('Recipe 44')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /older$/ })).toBeNull();
	});
});

describe('asking again from the list, answered once the cook has gone on (#995)', () => {
	const NOT_SENT = 'What you sent to the AI agent was not sent again';
	const ACTS = {
		'sending a text again': {
			row: JUMBLE,
			operation: 'read_job_again',
			button: 'Send the same text again',
			said: NOT_SENT,
			yes: { job_id: 'j_new', source_kind: 'pasted_text' },
		},
		'sending a link again': {
			row: REEL,
			operation: 'import_by_agent',
			button: 'Try again',
			said: NOT_SENT,
			yes: { job_id: 'j_new', source_kind: 'web' },
		},
		'reading a recipe again': {
			row: BARE,
			operation: 'read_recipe_again',
			button: 'Read it again',
			said: 'Tarte Tatin was not read again',
			yes: { job_id: 'j_new', branch_id: 'b_tatin' },
		},
	};
	const names = Object.keys(ACTS) as (keyof typeof ACTS)[];

	async function pressed(name: keyof typeof ACTS) {
		const act = ACTS[name];
		const held = heldBack<never>();
		const { kamosu } = sentPage([act.row], { [act.operation]: () => held.answer });
		await fireEvent.click(await screen.findByRole('button', { name: act.button }));
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === act.operation)).toBe(true),
		);
		return {
			refuse: () => held.release({ refuse: 'internal', message: 'The disk is full.' } as never),
			accept: async () => {
				held.release(act.yes as never);
				await new Promise((wake) => setTimeout(wake, 20));
			},
		};
	}
	const saysIt = async (name: keyof typeof ACTS) => {
		const said = await saidThere(ACTS[name].said);
		expect(said).toHaveTextContent('The disk is full.');
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		const recipe = within(said).queryByRole('button', { name: 'Open the recipe' });
		expect(recipe !== null).toBe(name === 'reading a recipe again');
	};

	it.each(names)('says %s refused on the next page', async (name) => {
		const { refuse } = await pressed(name);
		goesOn();
		refuse();
		await saysIt(name);
	});

	it.each(names)('says %s refused while the next page is still being fetched', async (name) => {
		const { refuse } = await pressed(name);
		setOff('/settings/agent', '/recipes');
		refuse();
		await screen.findByText('The disk is full.');
		goesOn();
		await saysIt(name);
	});

	it.each(names)(
		'says %s refused under its row to a cook who stayed, and on no card',
		async (name) => {
			const { refuse } = await pressed(name);
			refuse();
			expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
			goesOn();
			expect(screen.queryByRole('alert')).toBeNull();
		},
	);

	it.each(names)('moves nobody who has left, after %s', async (name) => {
		const { accept } = await pressed(name);
		goesOn();
		await accept();
		expect(went).not.toHaveBeenCalled();
	});

	it.each(names)('moves nobody on their way to another page, after %s', async (name) => {
		const { accept } = await pressed(name);
		setOff('/settings/agent', '/recipes');
		await accept();
		expect(went).not.toHaveBeenCalled();
	});

	it.each(names)('still opens the new Report from the list, after %s', async (name) => {
		const { accept } = await pressed(name);
		await accept();
		expect(went).toHaveBeenCalledWith('/imports/j_new');
	});
});

describe('pasting the text instead, answered once the cook has gone on (#998)', () => {
	const TEXT = 'Korean fried chicken\n1 kg wings';
	const NOT_SENT = 'Your recipe was not sent to the AI agent';

	async function pasted() {
		const held = heldBack<never>();
		const { kamosu } = sentPage([REEL], { import_by_agent: () => held.answer });
		await fireEvent.click(await screen.findByRole('button', { name: 'Paste the text instead' }));
		await screen.findByRole('button', { name: 'Send' });
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: TEXT } });
		await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'import_by_agent')).toBe(true),
		);
		return {
			refuse: () => held.release({ refuse: 'internal', message: 'The disk is full.' } as never),
			accept: async () => {
				held.release({ job_id: 'j_new', source_kind: 'pasted_text' } as never);
				await new Promise((wake) => setTimeout(wake, 20));
			},
		};
	}

	it('says it refused on the next page, with the text to copy', async () => {
		const { refuse } = await pasted();
		goesOn();
		refuse();
		const said = await saidThere(NOT_SENT);
		expect(said).toHaveTextContent('The disk is full.');
		expect(said.textContent).toContain(TEXT);
		expect(within(said).getByRole('button', { name: 'Copy what I wrote' })).toBeInTheDocument();
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	});

	it('says it refused in its box to a cook who stayed, and on no card', async () => {
		const { refuse } = await pasted();
		refuse();
		expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
		goesOn();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('says a text Kamosu read itself was not added, where its box was closed meanwhile', async () => {
		const held = heldBack<never>();
		const { kamosu } = sentPage([REEL], {
			runner_status: { has_runner: false, last_asked_at: null },
			read_pasted_recipe: () => held.answer,
		});
		const box = await screen.findByRole('button', { name: 'Paste the text instead' });
		await fireEvent.click(box);
		await fireEvent.input(await screen.findByRole('textbox'), { target: { value: TEXT } });
		await fireEvent.submit(screen.getByRole('textbox').closest('form')!);
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === 'read_pasted_recipe')).toBe(true),
		);
		await fireEvent.click(box);
		held.release({
			title: null,
			lines: [{ kind: 'line', text: '1 kg wings' }],
			boundary: 1,
			note: null,
		} as never);
		goesOn();
		const said = await saidThere('The recipe you pasted was not added');
		expect(said).toHaveTextContent('you left before checking what it made of it');
		expect(said.textContent).toContain(TEXT);
	});

	it('moves nobody who has left, and opens the new Report from the list', async () => {
		const gone = await pasted();
		goesOn();
		await gone.accept();
		expect(went).not.toHaveBeenCalled();
		cleanup();

		const stayed = await pasted();
		await stayed.accept();
		expect(went).toHaveBeenCalledWith('/imports/j_new');
	});
});

describe('refused to a cook still on the list (#1000)', () => {
	const TEXT = 'Korean fried chicken\n1 kg wings';
	const FULL = 'The disk is full.';
	const REFUSED = { refuse: 'internal', message: FULL } as never;
	const NO_AGENT = { has_runner: false, last_asked_at: null };
	const READ = {
		title: 'Wings',
		lines: [{ kind: 'line', text: '1 kg wings' }],
		boundary: 1,
		note: null,
	} as never;
	const OTHER = sent({
		job_id: 'j_other',
		created_at: daysAgo(1),
		ended_at: daysAgo(1),
		status: 'failed',
		link: 'https://www.instagram.com/reel/other',
		next: ['send_link_again', 'paste_instead'],
	});
	const PHOTO = sent({
		job_id: 'j_photo',
		created_at: daysAgo(1),
		ended_at: daysAgo(1),
		status: 'failed',
		kind: 'picture',
		reason: 'The picture you sent is solid black.',
		next: ['choose_another'],
	});
	const PDF = { ...PHOTO, job_id: 'j_pdf', kind: 'pdf' as const, reason: 'The PDF is empty.' };

	/** The list, where a file can be sent. */
	function withFiles(jobs: Sent[], more: Answers) {
		const { client } = standIn({ ...signedIn, list_agent_jobs: { jobs }, ...more });
		render(Harness, { props: { component: SentPage, client, upload: async () => 'u_staged' } });
	}
	const reel = () => rowOf('instagram.com/reel/C8kqZr3t0Lm');
	const other = () => rowOf('instagram.com/reel/other');
	const boxOf = (row: HTMLElement) =>
		within(row).getByRole('button', { name: 'Paste the text instead' });
	const pick = (accept: string, name: string, type: string) =>
		fireEvent.change(document.querySelector(`input[type="file"][accept*="${accept}"]`)!, {
			target: { files: [new File(['x'], name, { type })] },
		});
	/** Said once on the page, in this row. */
	async function saidUnder(row: () => HTMLElement, words: string) {
		expect(await within(row()).findByRole('alert')).toHaveTextContent(words);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	}

	/** A text pasted under the reel's row and sent, its answer held back. */
	async function pastedUnderTheReel(operation = 'import_by_agent', more: Answers = {}) {
		const held = heldBack<never>();
		const { kamosu } = sentPage([REEL, OTHER], { [operation]: () => held.answer, ...more });
		await screen.findByText('instagram.com/reel/other');
		await fireEvent.click(boxOf(reel()));
		await fireEvent.input(await within(reel()).findByRole('textbox'), { target: { value: TEXT } });
		await fireEvent.submit(within(reel()).getByRole('textbox').closest('form')!);
		if (operation === 'create_recipe')
			await fireEvent.click(await screen.findByRole('button', { name: 'Make this recipe' }));
		await vi.waitFor(() =>
			expect(kamosu.calls.some((call) => call.operation === operation)).toBe(true),
		);
		return held;
	}
	const READERS: [string, string, Answers][] = [
		['sent to the agent', 'import_by_agent', {}],
		['Kamosu reads itself', 'read_pasted_recipe', { runner_status: NO_AGENT }],
	];

	it.each(READERS)('says a text %s was refused in its open box', async (_, operation, more) => {
		const held = await pastedUnderTheReel(operation, more);
		held.release(REFUSED);
		await saidUnder(reel, FULL);
		expect(within(reel()).getByRole('textbox')).toHaveValue(TEXT);
	});

	it.each(READERS)(
		'says a text %s was refused under its row with the box closed, and keeps it',
		async (_, operation, more) => {
			const held = await pastedUnderTheReel(operation, more);
			await fireEvent.click(boxOf(reel()));
			held.release(REFUSED);
			await saidUnder(reel, FULL);
			expect(screen.queryByRole('textbox')).toBeNull();

			await fireEvent.click(boxOf(reel()));
			await saidUnder(reel, FULL);
			expect(within(reel()).getByRole('textbox')).toHaveValue(TEXT);
		},
	);

	it.each(READERS)(
		"says a text %s was refused under its row with another row's box open",
		async (_, operation, more) => {
			const held = await pastedUnderTheReel(operation, more);
			await fireEvent.click(boxOf(other()));
			// The other box sent nothing, and does not say it does.
			const waits = within(other()).getByRole('button', { name: /^(Send|Read it)$/ });
			expect(waits).toBeDisabled();
			expect(waits).not.toHaveAttribute('aria-busy');
			held.release(REFUSED);
			await saidUnder(reel, FULL);
			expect(within(other()).getByRole('textbox')).toHaveValue('');
			await fireEvent.click(boxOf(reel()));
			expect(within(reel()).getByRole('textbox')).toHaveValue(TEXT);
		},
	);

	it.each(READERS)(
		'says a text %s was refused over the list, its row hidden with the box open',
		async (_, operation, more) => {
			const held = await pastedUnderTheReel(operation, more);
			await fireEvent.click(screen.getByRole('button', { name: 'Still working 0' }));
			held.release(REFUSED);
			const said = await screen.findByRole('alert');
			expect(said).toHaveTextContent(FULL);
			expect(said).toHaveTextContent(
				/Your recipe was not sent|The recipe you pasted was not added/,
			);
			await fireEvent.click(screen.getByRole('button', { name: 'All 2' }));
			await saidUnder(reel, FULL);
			expect(within(reel()).getByRole('textbox')).toHaveValue(TEXT);
		},
	);

	it('says what was refused on the sheet a text is checked on there only', async () => {
		const held = await pastedUnderTheReel('create_recipe', {
			runner_status: NO_AGENT,
			read_pasted_recipe: READ,
		});
		held.release(REFUSED);
		expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(FULL);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		await fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		expect(screen.queryByRole('alert')).toBeNull();
		expect(within(reel()).getByRole('textbox')).toHaveValue(TEXT);
	});

	it('shows what Kamosu read to be checked, its box closed meanwhile', async () => {
		const held = await pastedUnderTheReel('read_pasted_recipe', { runner_status: NO_AGENT });
		await fireEvent.click(boxOf(reel()));
		held.release(READ);
		expect(await screen.findByRole('button', { name: 'Make this recipe' })).toBeVisible();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it("says a link refused under its row alone, with another row's box open", async () => {
		sentPage([REEL, OTHER], { import_by_agent: REFUSED });
		await screen.findByText('instagram.com/reel/other');
		await fireEvent.click(boxOf(other()));
		await within(other()).findByRole('button', { name: 'Send' });
		await fireEvent.click(within(reel()).getByRole('button', { name: 'Try again' }));
		await saidUnder(reel, FULL);
	});

	it('says another photo was turned away, with no agent any more, under its row', async () => {
		sentPage([PDF, PHOTO], { runner_status: NO_AGENT });
		await fireEvent.click(await screen.findByRole('button', { name: 'Choose another photo' }));
		await pick('image', 'card.jpg', 'image/jpeg');
		await saidUnder(
			() => rowOf(/solid black/),
			'Recipes takes a PDF, a Kamosu zip file, or a link to a web page.',
		);
	});

	it('says another PDF Kamosu could not read under its row', async () => {
		withFiles([PDF, PHOTO], {
			runner_status: NO_AGENT,
			read_recipe_pdf: { refuse: 'bad_request', message: 'This PDF is locked.' },
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Choose another PDF' }));
		await pick('pdf', 'loaf.pdf', 'application/pdf');
		await saidUnder(() => rowOf(/The PDF is empty/), 'This PDF is locked.');
	});

	it('says what was refused on the photo sheet there only', async () => {
		withFiles([PHOTO], { import_by_agent: REFUSED });
		await fireEvent.click(await screen.findByRole('button', { name: 'Choose another photo' }));
		await pick('image', 'card.jpg', 'image/jpeg');
		await fireEvent.click(await screen.findByRole('button', { name: 'Send' }));
		expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(FULL);
		expect(screen.getAllByRole('alert')).toHaveLength(1);
		await fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('says a refusal over the list while its row is not shown', async () => {
		const held = heldBack<never>();
		sentPage([PHOTOS, JUMBLE], { read_job_again: () => held.answer });
		await fireEvent.click(await screen.findByRole('button', { name: 'Send the same text again' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Still working 1' }));
		held.release(REFUSED);
		const said = await screen.findByRole('alert');
		expect(said).toHaveTextContent(FULL);
		expect(said).toHaveTextContent('What you sent to the AI agent was not sent again');
		await fireEvent.click(screen.getByRole('button', { name: 'All 2' }));
		await saidUnder(() => rowOf(/Korean Fried Chicken/), FULL);
	});
});

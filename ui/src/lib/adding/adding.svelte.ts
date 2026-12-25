/**
 * The ways a new recipe starts, written once (#174): a web page, a Bundle
 * somebody sent you (a Kamosu zip file, ADR 0020), a title you type yourself,
 * a whole recipe pasted as text (#175), and a recipe PDF (#176). On an
 * instance with a Runner a photo of a page and a video are ones too, and a
 * photo, a video, a PDF and pasted text go to Kamosu's AI agent rather than
 * to a draft sorted by hand (#278, #349).
 *
 * Two places offer them. The sheet *Add a recipe* opens on Recipes and Home
 * offers every one (#650), and a search that matched nothing offers three as
 * full-width buttons (`AddOrImport`). Each place holds its own
 * `Adding`, so one screen's work never quiets the other's buttons, but the acts
 * themselves live here and nowhere else. One act written twice is one act that
 * will eventually be two, which is how #93 moved the first two out of
 * `AddOrImport` and why #174 moved the third out after them.
 *
 * **Every act *does* the thing and ends on the recipe** (ADR 0027). A link and
 * a file are one recipe each and open it; a title *is* a recipe (#6), so
 * writing one opens it too. Nobody is asked where it goes: a recipe written or
 * brought in lands in its writer's own Cookbook (ADR 0041).
 *
 * **An answer that comes once the cook has gone to another page moves nobody**
 * (#998). What was made is in the library, and what was refused is said on the
 * card (`#lib/unsaid`), with the text or the address they gave to copy.
 */

import { goto } from '$app/navigation';
import { m } from '#lib/paraglide/messages.js';
import { useKamosu } from '#lib/kamosu.js';
import { useUpload, type Uploader } from '#lib/api/upload.js';
import { OperationError } from '#lib/api/client.js';
import { StillRunning, waitForJob } from '#lib/api/job.js';
import { receiveStaged, type Asker } from '#lib/receive.js';
import {
	refusedElsewhere,
	putAway,
	sameCook,
	sayLater,
	type SayElsewhere,
} from '#lib/unsaid.svelte.js';
import { stillOnThePage, stillToMove } from '#lib/still-here.js';
import type {
	ImportWebLinkOutput,
	KamosuClient,
	ListReplaysOutput,
	ReadPastedRecipeOutput,
} from '#lib/api/catalogue.js';
import {
	holdPaste,
	readPasted,
	readPdf,
	wordsOf,
	type PageReading,
	type PastedDraft,
} from '#lib/pasted.svelte.js';
import { noteArrival } from '#lib/arrival.svelte.js';
import { noteAdded } from './added';

/**
 * `send` is handing a photo, a PDF, pasted text or a video's link to Kamosu's
 * AI agent (#278, #349), and `read` is Kamosu reading pasted text itself.
 * `video` is the row that asks for that link.
 */
export type Act =
	'link' | 'file' | 'pdf' | 'picture' | 'video' | 'write' | 'paste' | 'send' | 'read';

/** A way into *Add a recipe*, each a row of its sheet. */
export type Way = Exclude<Act, 'send' | 'read'>;

/** What was asked last: the way it came by, and the words that say it did not happen (#1000). */
export interface Asked {
	way: Way;
	undone: string;
}

/**
 * A photo or a PDF chosen or dropped, shown once before it goes to the agent
 * (#278). Several photos are the pages of one recipe, in order (#452): a PDF
 * is always one file.
 */
export interface ToSend {
	files: File[];
	kind: 'picture' | 'pdf';
}

/** What an act is, for the card to say it did not happen (#998). */
interface ActWords {
	way: Way;
	what: (of: { title: string }) => string;
	/** What it was on, by name, where `what` names one. */
	title?: string;
	/** What the cook typed or pasted for it, to copy. */
	typed?: string;
}

/** Where the cook is as an answer comes, and how a refusal is said to one who has gone. */
export interface Following extends Asker {
	elsewhere: (on: { title: string }) => SayElsewhere;
}

/** The most photos one recipe may be, as the server holds it (`MOST_PAGES`). */
export const MOST_PAGES = 10;

export class Adding {
	/** The act running now, or none. Every button offering an act quiets while one runs. */
	working = $state<Act | null>(null);
	/** Why the last act landed nothing, in the words it failed with. */
	failed = $state<string | undefined>(undefined);
	/**
	 * What `failed` is about. The cook may have gone back, or to another way,
	 * by the time it is said, and it is then said by name (#1000).
	 */
	asked = $state.raw<Asked | undefined>(undefined);
	/**
	 * The wait ran out before the Job did (#117). Not a failure: the recipe
	 * still arrives, and the screen says so rather than what went wrong.
	 */
	stillGoing = $state(false);
	/**
	 * A PDF read and waiting to be checked (#176), or none. It is checked on
	 * the sheet a paste is checked on, and made the same way.
	 */
	fromPdf = $state<ReadPastedRecipeOutput | null>(null);
	/** Pasted text Kamosu read itself, waiting to be checked (#175), or none. */
	fromText = $state<ReadPastedRecipeOutput | null>(null);
	/**
	 * A web page with no recipe data, read from its own text and waiting to
	 * be checked (#301), or none. Only an instance with no Runner answers
	 * one: it is checked on the sheet a paste is checked on, and its page
	 * goes with it as the recipe's Source.
	 */
	fromLink = $state<PageReading | null>(null);
	/**
	 * What an act is waiting for, said where it was asked (#204). A button
	 * says this in its own label and cannot be pressed; a file dropped while
	 * the server is out of reach has no label to read, so it is said here.
	 */
	waiting = $state<string | undefined>(undefined);
	/**
	 * Whether this instance has a Runner, so that a photo, a PDF and pasted
	 * text go to Kamosu's AI agent (#278), or nothing while that has not been
	 * read yet. Read from the server each time it matters, never from what
	 * the phone kept (`runner_status` is never cached), and `null` reads as
	 * no Runner: the add sheet then offers what it offers on every instance.
	 */
	runner = $state<boolean | null>(null);
	/** A photo or a PDF waiting on the sheet that asks before it is sent, or none. */
	toSend = $state<ToSend | null>(null);
	/**
	 * The examples a Demo replays the agent's work on (#406), or none on any
	 * other instance. Read from the server each time the add sheet opens, and from
	 * what the phone kept when it is out of reach.
	 */
	replays = $state<ListReplaysOutput['replays']>([]);
	/** Whether the panel of examples is showing. */
	showingReplays = $state(false);
	/**
	 * A Demo refused what was sent to the agent, a visitor's own file, text or
	 * link (#406): `failed` says so, and points at the examples.
	 */
	refusedInDemo = $state(false);

	#kamosu: KamosuClient;
	#upload: Uploader;
	#cook: Following;

	constructor(kamosu: KamosuClient, upload: Uploader, cook: Following) {
		this.#kamosu = kamosu;
		this.#upload = upload;
		this.#cook = cook;
	}

	/** A refusal said on the card once the page is gone (#998). */
	#elsewhere = (title = '') => this.#cook.elsewhere({ title });

	/** An act runs, or one is about to: every button that starts one waits. */
	get busy(): boolean {
		return this.working !== null || this.#choosing;
	}

	/** A sheet of this one's own stands, and says itself what is refused on it. */
	get onASheet(): boolean {
		return Boolean(this.toSend ?? this.fromPdf ?? this.fromLink ?? this.fromText);
	}

	/** Reading a web page is slow, so importing is a Job (ADR 0032). */
	link = (url: string) =>
		this.#run(
			'link',
			{ way: 'link', what: m.unsaid_added_page, typed: url.trim() },
			async (sayIfGone) => {
				const asked = await this.#kamosu.importWebLink({ url: url.trim() });
				const finished = await waitForJob(this.#kamosu, asked.job_id, {
					unwatched: this.#cook.unwatched,
				});
				const result = finished.result as ImportWebLinkOutput;
				// Nothing landed: the page was read from its own text, and waits
				// to be checked before anything is made of it (#301).
				if (result.to_check) {
					if (sayIfGone(m.unsaid_unchecked())) return undefined;
					this.fromLink = result.to_check;
					return undefined;
				}
				// A Share Link arrives as the Bundle it serves (#169), so its Report
				// names the shared recipe as its subject beside the Passengers that
				// travelled with it. A web page's single row names no subject.
				const landed =
					result.arrived?.find((row) => row.subject) ?? result.arrived?.[0] ?? result.offered?.[0];
				if (landed) {
					if (!this.#cook.mayMove()) return undefined;
					// A web page that made a new recipe says so on it, with Undo
					// (#650). Not one already here, which a second import of the
					// same address lands on, nor a Share Link's, which brings others
					// with it: Undo there would delete what the cook already had.
					const made =
						result.arrived?.length === 1 &&
						landed === result.arrived[0] &&
						!landed.subject &&
						landed.status === 'created';
					if (made) noteAdded(landed.branch_id);
					await goto(`/recipes/${landed.branch_id}`);
					return undefined;
				}
				// The page was reached and held no recipe this instance could read.
				// Saying so is the whole answer; there is nothing to open.
				return result.unreadable?.[0]?.reason ?? m.recipes_import_unreadable();
			},
		);

	/**
	 * A Bundle, sent as its own bytes and then named to the Operation.
	 *
	 * One recipe carrying photographs is megabytes, and base64 inside a JSON
	 * body would be a third larger again and would sit whole in the Job's
	 * stored input, so it travels to `POST /api/uploads` and `import_bundle` is
	 * asked with the id that answers (#93, ADR 0001).
	 */
	file = (file: File) =>
		this.#run('file', { way: 'file', what: m.unsaid_added, title: file.name }, async () =>
			receiveStaged(this.#kamosu, await this.#upload(file), this.#cook),
		);

	/**
	 * A recipe PDF (#176), sent as its own bytes the way a Bundle is and read
	 * by `read_recipe_pdf`, which saves nothing. What it made waits in
	 * `fromPdf` for the sheet a paste is checked on; nothing is made until
	 * that sheet's "Make this recipe".
	 */
	pdf = (file: File) =>
		this.#run('pdf', { way: 'pdf', what: m.unsaid_added, title: file.name }, async (sayIfGone) => {
			const answer = await readPdf(this.#kamosu, await this.#upload(file));
			if (typeof answer === 'string') return answer;
			if (sayIfGone(m.unsaid_unchecked())) return undefined;
			this.fromPdf = answer;
			return undefined;
		});

	/**
	 * A whole recipe pasted as text: to Kamosu's AI agent where there is one
	 * (#278), or read here and checked on a sheet of its own (#175). Whether
	 * there is an agent is read again first, and what is said meanwhile is
	 * this act's.
	 */
	text = (text: string) =>
		this.#chosen(async () => {
			this.quiet();
			const asked: Asked = { way: 'paste', undone: m.unsaid_added_text() };
			this.asked = asked;
			const stillTheirs = sameCook();
			const runner = await this.readRunner();
			if (!stillTheirs()) return;
			if (text.trim() === '') {
				this.refuse(m.write_paste_nothing(), asked);
			} else if (runner) {
				await this.send({ text });
			} else {
				const said: ActWords = { way: 'paste', what: m.unsaid_added_text, typed: text };
				await this.#run('read', said, async (sayIfGone) => {
					const answer = await readPasted(this.#kamosu, text);
					if (typeof answer === 'string') return answer;
					if (sayIfGone(m.unsaid_unchecked())) return undefined;
					this.fromText = answer;
					return undefined;
				});
			}
		});

	/**
	 * Read again whether this instance has a Runner (#278). A refusal leaves
	 * what was known: the add sheet then draws what it drew.
	 */
	async readRunner(): Promise<boolean> {
		try {
			const status = await this.#kamosu.runnerStatus({});
			this.runner = status.has_runner;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
		}
		return this.runner === true;
	}

	/**
	 * Read again which examples this instance replays, none but in a Demo
	 * (#406). A refusal leaves what was known.
	 */
	async readReplays(): Promise<void> {
		try {
			this.replays = (await this.#kamosu.listReplays({})).replays;
		} catch (error) {
			if (!(error instanceof OperationError)) throw error;
		}
	}

	/** Put away whatever was being sent, and show the examples instead (#406). */
	watchExamples() {
		if (this.working) return;
		this.toSend = null;
		this.failed = undefined;
		this.refusedInDemo = false;
		this.showingReplays = true;
	}

	/**
	 * A PDF was chosen or dropped. With a Runner it goes to the agent, a scan
	 * included, once the sheet has shown it; without one it is read into a
	 * draft as it always was (#176).
	 */
	pdfChosen = (file: File) =>
		this.#chosen(async () => {
			const sayElsewhere = this.#elsewhere(file.name);
			if (!(await this.readRunner())) await this.pdf(file);
			else if (!sayElsewhere(m.unsaid_added, m.unsaid_unsent()))
				this.offer({ files: [file], kind: 'pdf' });
		});

	/**
	 * A photo of a page was chosen or dropped (#278), or several: the pages of
	 * one recipe, in the order they came (#452). Only an instance with a
	 * Runner reads one, and a photo dropped on one without is refused in the
	 * words a drop is refused with.
	 */
	pictureChosen = (files: File[]) =>
		this.#chosen(async () => {
			if (files.length === 0) return;
			const title = files[0].name;
			const sayElsewhere = this.#elsewhere(title);
			if (await this.readRunner()) {
				if (sayElsewhere(m.unsaid_added, m.unsaid_unsent())) return;
				this.offer({ files: files.slice(0, MOST_PAGES), kind: 'picture' });
				if (files.length > MOST_PAGES) this.failed = m.send_too_many({ count: MOST_PAGES });
			} else if (!sayElsewhere(m.unsaid_added, m.drop_recipes_refused()))
				this.refuse(m.drop_recipes_refused(), {
					way: 'picture',
					undone: m.unsaid_added({ title }),
				});
		});

	/**
	 * More pages added on the sheet, after the ones there, as many as one
	 * recipe may be. The sheet stays the same sheet: only its photos change.
	 */
	addPages(files: File[]) {
		const shown = this.toSend;
		if (this.working || !shown || shown.kind !== 'picture') return;
		const room = MOST_PAGES - shown.files.length;
		shown.files.push(...files.slice(0, room));
		// What did not fit is said, never dropped in silence.
		this.failed = files.length > room ? m.send_too_many({ count: MOST_PAGES }) : undefined;
	}

	/** One page taken out of the sheet. The last one taken out puts the sheet away. */
	takeOut(index: number) {
		const shown = this.toSend;
		if (this.working || !shown) return;
		shown.files.splice(index, 1);
		if (shown.files.length > 0) return;
		this.toSend = null;
		this.failed = undefined;
	}

	/** A file or a text given while whether there is a Runner is still being read. */
	#choosing = $state(false);

	/**
	 * One at a time: a second chosen or dropped while the first waits for the
	 * server's answer is let go, as one is while an act runs.
	 */
	async #chosen(decide: () => Promise<void>) {
		if (this.busy) return;
		this.#choosing = true;
		try {
			await decide();
		} finally {
			this.#choosing = false;
		}
	}

	/**
	 * Put away the sheet that stands, making and sending nothing. What it refused
	 * was said on it, and is not said again where it stood (#1000). While its act
	 * runs it stays, to say how that ended.
	 */
	leaveSheet = () => {
		if (this.working) return;
		this.toSend = null;
		this.fromPdf = null;
		this.fromLink = null;
		this.fromText = null;
		this.quiet();
	};

	/** Forget what the last act said, as a new choice starts. */
	quiet() {
		if (this.working) return;
		this.asked = undefined;
		this.failed = undefined;
		this.refusedInDemo = false;
		this.waiting = undefined;
		this.stillGoing = false;
	}

	/** Show a photo or a PDF on the sheet that asks before it is sent. */
	offer(chosen: ToSend) {
		this.failed = undefined;
		this.refusedInDemo = false;
		this.waiting = undefined;
		this.stillGoing = false;
		this.toSend = chosen;
	}

	/**
	 * Hand a photo, a PDF, pasted text or a video's link to Kamosu's AI agent
	 * (#278, #349), and go to its Import, which says whether it waits or is
	 * being read (#277). A file handed over before is known by its contents
	 * (#271): a Job still on it is that same Import, and a recipe already
	 * made from it opens, saying it was read before. A link is never matched,
	 * and Kamosu does not read it first, so nothing lands before the agent's
	 * recipe.
	 *
	 * A Demo refuses it, whatever it is, and says so in words that point at
	 * the examples it replays instead (#406). A file is refused at its
	 * upload, which a Demo refuses as it refuses the Operation.
	 *
	 * `again` is a link the list of sends still shows (#995), so the card does
	 * not hand it back.
	 */
	send = (
		handed: { text: string } | { link: string } | { files: File[] },
		{ again = false }: { again?: boolean } = {},
	) => {
		const typed = 'text' in handed ? handed.text : 'link' in handed ? handed.link : undefined;
		const way: Way =
			'text' in handed ? 'paste' : 'link' in handed ? 'video' : (this.toSend?.kind ?? 'picture');
		const said = again
			? { way, what: m.unsaid_sent_again }
			: { way, what: m.unsaid_to_agent, typed };
		return this.#run('send', said, async () => {
			// What was handed over, and the words a Demo refuses it in.
			const [handOver, refused] =
				'text' in handed
					? [async () => ({ text: handed.text }), m.send_refused_text]
					: 'link' in handed
						? [async () => ({ link: handed.link.trim() }), m.send_refused_link]
						: [
								async () => {
									// One by one and in order, as the server reads them.
									const ids: string[] = [];
									for (const file of handed.files) ids.push(await this.#upload(file));
									return ids.length === 1
										? { upload_id: ids[0] }
										: { pictures: ids.map((upload_id) => ({ upload_id })) };
								},
								this.toSend?.kind === 'pdf' ? m.send_refused_pdf : m.send_refused_picture,
							];
			let answer;
			try {
				answer = await this.#kamosu.importByAgent(await handOver());
			} catch (error) {
				if (!(error instanceof OperationError) || error.reason !== 'demo') throw error;
				this.refusedInDemo = true;
				return refused();
			}
			this.toSend = null;
			if (!this.#cook.mayMove()) return undefined;
			if (answer.job_id) {
				await goto(`/imports/${answer.job_id}`);
				return undefined;
			}
			if (answer.branch_id) {
				noteArrival({
					branchId: answer.branch_id,
					title: answer.title ?? '',
					how: 'read_before',
					passengers: [],
				});
				await goto(`/recipes/${answer.branch_id}`);
			}
			return undefined;
		});
	};

	/**
	 * A recipe needs only a title (#6), so the title *is* the recipe. A title of
	 * nothing but spaces is not one, and asks nothing.
	 */
	write = (title: string) =>
		this.#run('write', { way: 'write', what: m.unsaid_added, title: title.trim() }, async () => {
			if (title.trim() === '') return undefined;
			const made = await this.#kamosu.createRecipe({ title: title.trim() });
			if (this.#cook.mayMove()) await goto(`/recipes/${made.branch_id}`);
			return undefined;
		});

	/**
	 * A pasted recipe, already read and checked (#175). The recipe is made from
	 * its title alone, like writing one, and opens on its writing screen with
	 * the lines filled in and NOT saved: they wait for Save, as a paste made
	 * on that screen does (#83). Nothing about the lines can be refused here,
	 * so only the title's refusal is this act's to say. A cook who has gone on
	 * is told the recipe holds its title alone, and finds the lines on its page.
	 */
	paste = (title: string, draft: PastedDraft) => {
		const said: ActWords = {
			way: 'paste',
			what: m.unsaid_added,
			title: title.trim(),
			typed: wordsOf(draft),
		};
		return this.#run('paste', said, async () => {
			if (title.trim() === '') return undefined;
			const stillTheirs = sameCook();
			const made = await this.#kamosu.createRecipe({ title: title.trim() });
			if (!stillTheirs()) return undefined;
			const waiting = {
				branchId: made.branch_id,
				title: m.unsaid_lines_wait({ title: title.trim() }),
				why: m.unsaid_lines_wait_why(),
			};
			const lines = { ...draft, title: title.trim() };
			holdPaste(made.branch_id, lines, () => putAway(waiting));
			if (this.#cook.mayMove()) await goto(`/recipes/${made.branch_id}`);
			else sayLater(waiting);
			// Only now: the sheet stands until the recipe's page does, however slow.
			this.fromPdf = null;
			this.fromLink = null;
			this.fromText = null;
			return undefined;
		});
	};

	/**
	 * Say why nothing was started, where an act would have said it (#204):
	 * something was dropped that is no recipe. Never over an act that is
	 * running, whose own answer is still to come.
	 */
	refuse(words: string, asked?: Asked) {
		if (this.working) return;
		this.asked = asked;
		this.stillGoing = false;
		this.waiting = undefined;
		this.refusedInDemo = false;
		this.failed = words;
	}

	/** Say what a dropped recipe waits for, while the server is out of reach (#204). */
	waitFor(words: string) {
		if (this.working) return;
		this.stillGoing = false;
		this.failed = undefined;
		this.refusedInDemo = false;
		this.waiting = words;
	}

	/**
	 * Every act starts and ends through here. An act answers the sentence to
	 * say where it was asked when nothing landed, or nothing once it has gone
	 * to the recipe.
	 *
	 * A Job that failed arrives as a plain Error from `waitForJob`, and a
	 * refused Operation as an OperationError: both are the act's to say, because
	 * a person who has just chosen a file or pasted a link is owed a sentence,
	 * never a silence (#93). An ended Share Link is the first kind: its Job
	 * fails in the share page's own words, which the reader is owed (#169).
	 *
	 * It is said on the card instead where the place that asked is gone (#998).
	 * `sayIfGone` does that for an act that ends in something to check, which
	 * nobody is there to check.
	 */
	async #run(
		act: Act,
		{ way, what, title = '', typed }: ActWords,
		perform: (sayIfGone: (why: string) => boolean) => Promise<string | undefined>,
	) {
		if (this.working) return;
		const sayElsewhere = this.#elsewhere(title);
		const sayIfGone = (why: string) => sayElsewhere(what, why, typed);
		this.working = act;
		this.asked = { way, undone: what({ title }) };
		this.failed = undefined;
		this.refusedInDemo = false;
		this.waiting = undefined;
		this.stillGoing = false;
		try {
			const nothingLanded = await perform(sayIfGone);
			if (nothingLanded !== undefined && !sayIfGone(nothingLanded)) this.failed = nothingLanded;
		} catch (error) {
			if (!(error instanceof Error)) throw error;
			// Writing, pasting, reading a paste and sending are one Operation each and no Job
			// (an upload first, for a file), so only a
			// refusal is theirs to say; anything else is a Mistake for the
			// layers that catch those.
			// Kept here rather than in `write`, so every act leaves `working`
			// the same way.
			if (
				(act === 'write' || act === 'paste' || act === 'send' || act === 'read') &&
				!(error instanceof OperationError)
			)
				throw error;
			if (error instanceof StillRunning) this.stillGoing = true;
			else if (!sayIfGone(error.message)) this.failed = error.message;
		} finally {
			this.working = null;
		}
	}
}

/**
 * An `Adding` on this screen's client and uploader. Call it while the component
 * is being made. `mayMove` is the page's, where this is a piece of one that can
 * go while the page stays.
 */
export function useAdding(mayMove: () => boolean = stillToMove()): Adding {
	const stillHere = stillOnThePage();
	return new Adding(useKamosu(), useUpload(), {
		mayMove,
		unwatched: () => !stillHere() || !mayMove(),
		elsewhere: refusedElsewhere(() => ({ title: '' })),
	});
}

/**
 * `just docs-pictures [picture…]` (#792): take every picture the docs show,
 * or the named ones, from the Sample Library, and name the files that differ
 * from what is committed.
 *
 * The pictures are declared once, in `docs-pictures.mjs`: which file each
 * writes, which cook looks, at which size, in which Language, and how to get
 * there, a path or a recipe and then steps named by the words a person sees,
 * as `just ux-walk`'s tasks are. A step whose control is not there fails the
 * run naming the picture and the step, with a picture of where it stopped.
 *
 * **Never on the dev instance.** The run builds the Sample Library itself,
 * into a throwaway folder, and each picture is taken on its own throwaway
 * instance holding a fresh copy, signed in through `kamosu recover` as
 * `just ux-walk` does.
 *
 * **The same code gives the same files, on any day.** Three clocks decide
 * what a picture shows, and the run fixes all three at the list's `CLOCK`:
 * the Sample Library's build, which moves every date to the day it is built;
 * the instance, which asks SQLite for today when it reads the Meal Plan and
 * the recent cookings; and the browser. The first two run under libfaketime,
 * their clock starting at that moment and ticking from there, and the
 * browser's clock starts there too, in UTC. What the instance mints while a
 * picture is staged, a secret or a new recipe's Lineage id, the browser shows
 * as a fixed stand-in (`holdMintedStill`, #818).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
	ROOT,
	ToolError,
	fromRoot,
	op,
	openBrowser,
	openSettled,
	run,
	signedInContext,
	toolContext,
} from './dev.mjs';
import { CLOCK, PICTURES, TIMEZONE } from './docs-pictures.mjs';
import { samePicture } from './screens-same.mjs';
import { AUDIT_PHONES, MOUSE_SIZES, SIZES } from './sizes.mjs';
import { leaveNothingNow, startInstance, throwawayFolder } from './throwaway.mjs';
import {
	Stopped,
	controlOf,
	copySampleLibrary,
	firstVisible,
	inView,
	picture as photograph,
	settle,
	signInAs,
	startOf,
	stepFaults,
	stopHere,
	watchRequests,
} from './ux-walk.mjs';

/** How long a screen is given to settle, and a control to appear. */
const LIMIT_MS = 30_000;

/**
 * The longest a slow instance is waited on (#817): for a picture's words
 * while its screen keeps changing, and for the service worker to become
 * active. A debug build on a busy machine fetched the Sample Library's copy
 * for over a minute, the screen counting the whole time.
 */
const SLOW_INSTANCE_MS = 5 * 60_000;

/** Every size a picture may be taken at, by name. */
const ALL_SIZES = /** @type {Record<string, number[]>} */ ({ ...SIZES, ...AUDIT_PHONES });

/**
 * @typedef {(import('./ux-walk.mjs').Step & { choose?: string }) | { scroll: string } | { elsewhere: Record<string, unknown> }} PictureStep
 *   a tap, a typed entry, a scroll that puts the words it names at the top of the screen, or
 *   a change the same cook saves to the start's recipe on another device meanwhile (#852).
 *   A tap that opens the file chooser names the file it chooses, under `sample-library/`
 *   (#799)
 */

/**
 * @typedef {object} Picture
 * @property {string} file where it is written, from the repo root: under `docs/`, or beside the
 *   docs site's pages under `site/src/content/docs/` (#793)
 * @property {string} as the Sample Library's cook who looks
 * @property {string} size a size in `sizes.mjs`
 * @property {string} language a Language the interface speaks
 * @property {string | { recipe: string } | Invite | Shared} start a path, a recipe of the
 *   library by its title, an Invite another cook makes, or a recipe's Share Link (#799)
 * @property {boolean} [signedOut] taken with no Session, as a stranger holding the link sees
 *   it (#799)
 * @property {boolean} [keepsCopy] the service worker let in, so Kamosu keeps its copy of the
 *   library on the device, for a picture of that copy (#799). The worker's own requests pass
 *   the tools' routes by (`leaveNoTrace`), so such a picture shows nothing those hold still.
 *   Its start is opened again once the worker is active (#817)
 * @property {PictureStep[]} steps what is done before the picture, each one tap, typed entry or scroll
 * @property {string} shows words the screen shows once there, waited for before the picture
 */

/**
 * @typedef {object} Invite an Invite a cook of the Sample Library makes for the picture to
 *   open: one that makes an account, which only an Operator makes, one into a Kitchen of theirs,
 *   or one to write their Cookbook together (#799)
 * @property {'account' | 'kitchen' | 'cookbook'} invite
 * @property {string} from the cook who makes it
 * @property {string} [kitchen] the Kitchen, by its name, for a Kitchen invite
 */

/**
 * @typedef {object} Shared a recipe's Share Link, as a stranger holding it opens it (#799)
 * @property {string} shared the recipe, by its title
 * @property {string} from the cook who shares it, making the link if it has none
 */

/** The Invites a picture can open, each a kind a cook makes (#799). */
const INVITES = ['account', 'kitchen', 'cookbook'];

/**
 * What a picture's start is, read once for the list's check and for the run:
 * a path, a recipe by its title, an Invite another cook makes, a recipe's
 * Share Link, or nothing it can be (#799).
 * @param {unknown} start
 * @returns {'path' | 'recipe' | 'invite' | 'shared' | undefined}
 */
export function startKind(start) {
	if (typeof start === 'string') return start.startsWith('/') ? 'path' : undefined;
	if (typeof start !== 'object' || start === null) return undefined;
	const named = /** @type {Record<string, unknown>} */ (start);
	if ('recipe' in named) return typeof named.recipe === 'string' ? 'recipe' : undefined;
	if ('shared' in named) {
		return typeof named.shared === 'string' && named.shared.trim() !== '' ? 'shared' : undefined;
	}
	if ('invite' in named) return INVITES.includes(String(named.invite)) ? 'invite' : undefined;
	return undefined;
}

/**
 * Where a picture's file may be written: under `docs/`, or beside the docs
 * site's pages, in the folder of the Language it shows (#793).
 */
const PICTURE_FOLDERS = ['site/src/content/docs/', 'docs/'];

/**
 * A picture's name: its file under `docs/` or the site's pages, without `.png`.
 * @param {Pick<Picture, 'file'>} picture
 */
export function nameOf(picture) {
	const folder = PICTURE_FOLDERS.find((place) => picture.file.startsWith(place)) ?? '';
	return picture.file.slice(folder.length).replace(/\.png$/, '');
}

/** The cooks of the Sample Library's story, who may look. */
function cooksOfTheStory() {
	const story = JSON.parse(
		fs.readFileSync(path.join(ROOT, 'sample-library', 'story.json'), 'utf8'),
	);
	return story.steps.flatMap(
		(/** @type {{ first_person?: string, person?: string }} */ step) =>
			step.first_person ?? step.person ?? [],
	);
}

/** The Sample Library's Operator: the first Person of its story (#799). */
function operatorOfTheStory() {
	const story = JSON.parse(
		fs.readFileSync(path.join(ROOT, 'sample-library', 'story.json'), 'utf8'),
	);
	return story.steps.find((/** @type {{ first_person?: string }} */ step) => step.first_person)
		?.first_person;
}

/** The Languages the interface speaks, one message file each. */
function languages() {
	return fs
		.readdirSync(path.join(ROOT, 'ui', 'messages'))
		.filter((name) => name.endsWith('.json'))
		.map((name) => name.replace(/\.json$/, ''));
}

/**
 * What is wrong with the list, one line each, or nothing.
 * @param {unknown[]} pictures
 * @returns {string[]}
 */
export function pictureFaults(pictures) {
	/** @type {string[]} */
	const faults = [];
	const cooks = cooksOfTheStory();
	const operator = operatorOfTheStory();
	const spoken = languages();
	const seen = new Set();
	for (const raw of pictures) {
		const picture = /** @type {Partial<Picture>} */ (raw ?? {});
		const file = picture.file ?? '';
		const placed = PICTURE_FOLDERS.some(
			(place) =>
				file.startsWith(place) && /^[a-z0-9][a-z0-9/-]*\.png$/.test(file.slice(place.length)),
		);
		if (!placed || file.includes('//')) {
			faults.push(`${file || 'a picture'}: its file is not a .png under docs/ or the site's pages`);
			continue;
		}
		const name = nameOf({ file });
		if (!(String(picture.size) in ALL_SIZES))
			faults.push(`${name}: there is no size "${picture.size}" in ui/tools/sizes.mjs`);
		if (!spoken.includes(String(picture.language)))
			faults.push(`${name}: the interface speaks no Language "${picture.language}"`);
		if (!cooks.includes(String(picture.as)))
			faults.push(`${name}: the Sample Library has no cook "${picture.as}"`);
		const start = /** @type {Record<string, unknown>} */ (picture.start);
		const kind = startKind(start);
		if (!kind) {
			faults.push(
				`${name}: its start is none of a path, a recipe, an Invite or a recipe's Share Link`,
			);
		} else if (kind === 'shared') {
			if (!cooks.includes(String(start.from)))
				faults.push(`${name}: the Sample Library has no cook "${start.from}" to share its recipe`);
		} else if (kind === 'invite') {
			if (!cooks.includes(String(start.from)))
				faults.push(`${name}: the Sample Library has no cook "${start.from}" to make its invite`);
			else if (start.invite === 'account' && start.from !== operator)
				faults.push(
					`${name}: only ${operator}, the Operator, makes an Invite that makes an account`,
				);
			if (
				start.invite === 'kitchen' &&
				!(typeof start.kitchen === 'string' && start.kitchen.trim())
			)
				faults.push(`${name}: a Kitchen invite names its Kitchen`);
		}
		if (picture.signedOut !== undefined && typeof picture.signedOut !== 'boolean')
			faults.push(`${name}: signedOut is true or false`);
		if (picture.keepsCopy !== undefined && typeof picture.keepsCopy !== 'boolean')
			faults.push(`${name}: keepsCopy is true or false`);
		if (!picture.shows?.trim()) faults.push(`${name}: it names no words its screen shows`);
		for (const [at, step] of (picture.steps ?? []).entries()) {
			const where = `${name}, step ${at + 1}`;
			if ('scroll' in step) {
				if (!step.scroll?.trim()) faults.push(`${where}: it names nothing to scroll to`);
			} else if ('elsewhere' in step) {
				if (kind !== 'recipe') faults.push(`${where}: only a recipe is changed elsewhere`);
			} else {
				faults.push(...stepFaults(step, where));
				if (step.choose !== undefined) faults.push(...chooseFaults(step, where));
			}
		}
		if (seen.has(name)) faults.push(`${name}: declared twice`);
		seen.add(name);
	}
	return faults;
}

/**
 * What is wrong with a step that chooses a file, or nothing: only a tap opens
 * the chooser, and the file is one of the Sample Library's, so a picture never
 * hands a browser anything else from the repository.
 * @param {{ tap?: string, choose?: string }} step
 * @param {string} where
 */
function chooseFaults(step, where) {
	if (step.tap === undefined) return [`${where}: only a tap chooses a file`];
	const file = String(step.choose);
	const inside =
		file.startsWith('sample-library/') &&
		!file.split('/').includes('..') &&
		fs.existsSync(path.join(ROOT, file)) &&
		fs.statSync(path.join(ROOT, file)).isFile();
	return inside
		? []
		: [`${where}: it chooses "${file}", which is not a file under sample-library/`];
}

/**
 * The pictures a run takes: every one, or the ones named.
 * @param {Picture[]} pictures
 * @param {string[]} names
 */
export function chosen(pictures, names) {
	if (names.length === 0) return pictures;
	const known = pictures.map(nameOf);
	const unknown = names.filter((name) => !known.includes(name));
	if (unknown.length) {
		throw new ToolError(
			`there is no picture ${unknown.join(', ')}; the pictures are ${known.join(', ')}`,
		);
	}
	return pictures.filter((picture) => names.includes(nameOf(picture)));
}

/** Where libfaketime is installed, on the systems this has been run on. */
const FAKETIME_PLACES = [
	'/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1',
	'/usr/lib/aarch64-linux-gnu/faketime/libfaketimeMT.so.1',
	'/usr/lib/faketime/libfaketimeMT.so.1',
	'/usr/lib64/faketime/libfaketimeMT.so.1',
	'/usr/local/lib/faketime/libfaketimeMT.so.1',
];

/**
 * libfaketime's library for a program with threads, as Kamosu is.
 * @param {string[]} [places]
 */
export function faketimeLibrary(places = FAKETIME_PLACES) {
	const found = places.find((place) => fs.existsSync(place));
	if (!found) {
		throw new ToolError(
			`libfaketime is not installed (the package is libfaketime); looked in ${places.join(', ')}`,
		);
	}
	return found;
}

/**
 * The environment that starts a program's clock at `clock` and lets it tick:
 * its `SystemTime`, and SQLite's `now` inside it. Its timers keep the real
 * clock, so nothing waits on a jump. libfaketime reads the moment in the
 * program's own zone, the one the browser reads the clock in too.
 * @param {string} clock a moment in UTC, `2026-06-17T12:00:00Z`
 * @param {string} library libfaketime's
 * @param {string} [zone]
 */
export function clockEnv(clock, library, zone = TIMEZONE) {
	const moment = new Date(clock).toLocaleString('sv-SE', { timeZone: zone });
	return {
		LD_PRELOAD: library,
		FAKETIME: `@${moment}`,
		FAKETIME_DONT_FAKE_MONOTONIC: '1',
		TZ: zone,
	};
}

/**
 * The files that differ from what is committed at HEAD, one line each.
 * @param {string[]} files from the repo root
 * @param {string} [root]
 */
export function changedFiles(files, root = ROOT) {
	/** @type {string[]} */
	const lines = [];
	for (const file of files) {
		let committed;
		try {
			committed = execFileSync('git', ['-C', root, 'show', `HEAD:${file}`], {
				stdio: ['ignore', 'pipe', 'ignore'],
				maxBuffer: 64 * 1024 * 1024,
			});
		} catch {
			lines.push(`${file}: new, never committed`);
			continue;
		}
		if (!samePicture(committed, path.join(root, file)))
			lines.push(`${file}: differs from the committed one`);
	}
	return lines;
}

/**
 * Take one picture in a page signed in to `origin`: its browser's clock
 * started at `clock`, its start opened, each step done, its words waited for, and the
 * window written to `file`. A control that is not there, or words the screen
 * never shows, stop it with a picture of where it stopped and what the screen
 * held, for a screen reader, in `stoppedIn`, and no file written.
 * @param {import('playwright').Page} page
 * @param {string} origin
 * @param {Picture & { start: string }} picture its start already a path
 * @param {string} file
 * @param {{ clock: string, stoppedIn: string, limit?: number,
 *   saveElsewhere?: (changes: Record<string, unknown>) => Promise<unknown> }} options
 *   `saveElsewhere` saves an `elsewhere` step's change to the start's recipe
 */
export async function takePicture(
	page,
	origin,
	picture,
	file,
	{ clock, stoppedIn, limit = LIMIT_MS, saveElsewhere },
) {
	const name = nameOf(picture);
	fs.rmSync(stoppedIn, { recursive: true, force: true });
	// Started at the moment and ticking, never held still: the cooking screen
	// ignores a tap that comes too soon after the last by `Date.now()`, so a
	// clock that never moves takes no "Next step" at all.
	await page.clock.install({ time: new Date(clock) });
	const requests = watchRequests(page);
	/** @param {string} where @param {string} why */
	const stop = (where, why) => stopHere(page, stoppedIn, `${name}, ${where}: ${why}`);
	const unsettled = await openSettled(page, origin + picture.start, { limit });
	if (unsettled) await stop('its start', `the screen did not settle: ${unsettled}`);
	if (picture.keepsCopy) {
		// Kamosu's library starts on a page the worker already holds, and gives
		// one installing on a first visit ten seconds: on a busy machine it took
		// longer, and the library said nothing could be kept (#817). So the
		// start is opened again once the worker is active, however long it took.
		const active = await page
			.evaluate(
				(longest) =>
					Promise.race([
						navigator.serviceWorker.ready.then(() => true),
						new Promise((done) => setTimeout(() => done(false), longest)),
					]),
				SLOW_INSTANCE_MS,
			)
			.catch(() => false);
		if (!active) await stop('its start', 'the service worker never became active');
		const again = await openSettled(page, origin + picture.start, { limit });
		if (again) await stop('its start', `the screen did not settle: ${again}`);
	}
	for (const [at, step] of picture.steps.entries()) {
		const where = `step ${at + 1}`;
		if ('scroll' in step) {
			const words = await firstVisible(page.getByText(step.scroll, { exact: false }), limit);
			if (!words) return await stop(where, `the screen does not show "${step.scroll}"`);
			await words.evaluate((element) => element.scrollIntoView({ block: 'start' }));
		} else if ('elsewhere' in step) {
			if (!saveElsewhere) return await stop(where, 'nothing saves the recipe elsewhere');
			await saveElsewhere(step.elsewhere);
		} else {
			const named = /** @type {string} */ (step.tap ?? step.into);
			const control = await firstVisible(controlOf(page, step), limit);
			if (!control) {
				return await stop(
					where,
					`there is no ${step.tap !== undefined ? 'control' : 'field'} "${named}"`,
				);
			}
			if (!(await inView(control))) {
				await control.evaluate((element) => element.scrollIntoView({ block: 'center' }));
			}
			if ('choose' in step && step.choose !== undefined) {
				const [chooser] = await Promise.all([
					page.waitForEvent('filechooser', { timeout: limit }).catch(() => undefined),
					control.click(),
				]);
				if (!chooser) return await stop(where, `"${named}" opened no file chooser`);
				await chooser.setFiles(path.join(ROOT, step.choose));
			} else if (step.tap !== undefined) await control.click();
			else await control.fill(/** @type {string} */ (step.type));
		}
		const still = await settle(page, requests);
		if (still) await stop(where, `the screen did not settle after it: ${still}`);
	}
	const shown = await shownWhileChanging(page, picture.shows, limit);
	if (!shown) await stop('its screen', `it does not show "${picture.shows}"`);
	await drawAgain(page);
	const still = await settle(page, requests);
	if (still) await stop('its screen', `the screen did not settle: ${still}`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	await photograph(page, file);
}

/**
 * The words a picture's screen shows, waited for in turns of `limit`: another
 * turn while the screen changed during the last one, and none past
 * `SLOW_INSTANCE_MS` (#817). A screen still changing is on its way: This
 * device counts a library arriving, which took over a minute on a busy
 * machine. A still screen that does not show them stops after one turn, as
 * before.
 * @param {import('playwright').Page} page
 * @param {string} words
 * @param {number} limit
 */
async function shownWhileChanging(page, words, limit) {
	const longest = Date.now() + SLOW_INSTANCE_MS;
	for (;;) {
		const turn = Math.min(limit, Math.max(0, longest - Date.now()));
		const shown = await firstVisible(page.getByText(words, { exact: false }), turn);
		if (shown || Date.now() >= longest) return shown;
		const sinceChange = await page
			.evaluate(() => performance.now() - /** @type {any} */ (window).__lastChange)
			.catch(() => Infinity);
		if (!(sinceChange < limit)) return undefined;
	}
}

/**
 * Have Chrome draw the whole screen again, from the same layout, with
 * everything scrolled where it was. Chrome draws a page whose lines sit
 * between two pixels in one of two ways, by how its first drawing went: on a
 * busy machine, the recipe page's ingredients came out a pixel lower one run
 * in two, every box and font the same (#792). Drawn again once still, it
 * comes out the same way every time.
 * @param {import('playwright').Page} page
 */
async function drawAgain(page) {
	await page.evaluate(() => {
		const scrolled = [document.scrollingElement, ...document.querySelectorAll('*')]
			.filter((element) => element && (element.scrollTop > 0 || element.scrollLeft > 0))
			.map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }));
		const body = document.body;
		body.style.display = 'none';
		void body.offsetHeight;
		body.style.display = '';
		for (const { element, top, left } of scrolled) element.scrollTo(left, top);
	});
}

/** The letters a minted value is drawn from, by its kind (#818). */
const LETTERS = {
	hex: '0123456789abcdef',
	// A Share Link's random part, as `src/core/share_links.rs` draws it.
	link: 'abcdefghjkmnpqrstuvwxyz23456789',
};

/**
 * The fixed value a picture shows for the `n`th value the instance minted
 * while it was staged (#818): as long as the value, drawn from the letters of
 * its kind, and the same for the same `n` on every run. Published in the
 * docs, it is a working secret of no instance: one minted at random is never
 * it.
 *
 * Written whole, with nothing from outside it but `LETTERS`, since the
 * pictures' browser runs it from its text.
 * @param {{ value: string, kind: 'hex' | 'link' }} minted
 * @param {number} n
 */
export function shownInstead({ value, kind }, n) {
	const letters = LETTERS[kind];
	let state = 2_654_435_761 * (n + 1);
	let drawn = '';
	while (drawn.length < value.length) {
		state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
		drawn += letters[(state >>> 8) % letters.length];
	}
	return drawn === value ? shownInstead({ value, kind }, n + 1_000) : drawn;
}

/**
 * The values an Operation's answer holds that the instance minted (#818): a
 * Secret, as a `secret` field holds it or as the last part of a `link` or
 * `url` that carries one, as an Invite's and a recovery link's do; a Share
 * Link's random part, after the recipe's name in the `url` a Share Link
 * answer holds; and the Lineage id of a recipe `create_recipe` wrote, which
 * its Cover is drawn from.
 *
 * Written whole, as `shownInstead` is.
 * @param {string} op
 * @param {unknown} answer
 * @returns {{ value: string, kind: 'hex' | 'link' }[]}
 */
export function mintedIn(op, answer) {
	/** @type {{ value: string, kind: 'hex' | 'link' }[]} */
	const minted = [];
	const sharing = ['share_recipe', 'get_share_link', 'end_share_link'].includes(op);
	/** @param {unknown} value @param {string} [key] */
	const walk = (value, key) => {
		if (typeof value === 'string') {
			const found =
				(key === 'secret' && /^([0-9a-f]+)$/.exec(value)) ||
				((key === 'link' || key === 'url') && /\/([0-9a-f]{64})(?:\.ics)?$/.exec(value)) ||
				(op === 'create_recipe' && key === 'lineage_id' && /^l_([0-9a-f]+)$/.exec(value));
			if (found) minted.push({ value: found[1], kind: 'hex' });
			const shared =
				sharing && key === 'url' ? /\/s\/(?:[a-z0-9-]*-)?([a-z0-9]+)$/.exec(value) : null;
			if (shared) minted.push({ value: shared[1], kind: 'link' });
		} else if (Array.isArray(value)) {
			for (const each of value) walk(each);
		} else if (value && typeof value === 'object') {
			for (const [name, each] of Object.entries(value)) walk(each, name);
		}
	};
	walk(answer);
	return minted;
}

/**
 * Inside the pictures' browser: every answer an Operation gives passes
 * through here, its minted values swapped for what is shown instead, and
 * every request the page sends has them swapped back, so the instance hears
 * the real ones (#818). What has been swapped is kept for the tab, across a
 * page opened again.
 *
 * It wraps the page's `fetch` rather than routing as `leaveNoTrace` does: a
 * route that rewrote every answer would answer in place of those routes, and
 * the app calls every Operation through `fetch`. A stand-in is as long as its
 * value, so an answer keeps its length.
 */
function swapMintedInPage() {
	const KEPT = 'kamosu-docs-pictures-stand-ins';
	/** @type {{ real: string, shown: string }[]} */
	let swaps = [];
	try {
		swaps = JSON.parse(sessionStorage.getItem(KEPT) ?? '[]');
	} catch {
		// A page with no storage of its own, such as about:blank: it starts empty.
	}
	/** @param {string} text */
	const toShown = (text) =>
		swaps.reduce((done, { real, shown }) => done.split(real).join(shown), text);
	/** @param {string} text */
	const toReal = (text) =>
		swaps.reduce((done, { real, shown }) => done.split(shown).join(real), text);
	const realFetch = globalThis.fetch.bind(globalThis);
	globalThis.fetch = async (input, init) => {
		if (typeof input === 'string') input = toReal(input);
		if (init && typeof init.body === 'string') init = { ...init, body: toReal(init.body) };
		const response = await realFetch(input, init);
		const path = new URL(response.url || String(input), location.href).pathname;
		if (!path.startsWith('/api/op/')) return response;
		const text = await response.text();
		/** @type {unknown} */
		let answer;
		try {
			answer = JSON.parse(text);
		} catch {
			// Not an answer of JSON: nothing in it to swap.
		}
		for (const minted of mintedIn(path.slice('/api/op/'.length), answer)) {
			if (!swaps.some(({ real }) => real === minted.value)) {
				swaps.push({ real: minted.value, shown: shownInstead(minted, swaps.length) });
			}
		}
		try {
			sessionStorage.setItem(KEPT, JSON.stringify(swaps));
		} catch {
			// Kept for this page alone, then.
		}
		return new Response(toShown(text), {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	};
}

/**
 * Hold what the instance mints while a picture is staged still on the
 * screen (#818). A Share Link, an Invite and a Calendar Link each show a
 * fresh secret, and a recipe written for the picture a fresh Lineage id,
 * which picks its Cover, so no two runs drew them alike. The pictures'
 * browser shows a fixed value in each one's place, the same every run, and
 * hands the instance the real one back: the instance itself is left as it
 * is, and the docs never show one of its secrets.
 * @param {import('playwright').BrowserContext} context
 */
export async function holdMintedStill(context) {
	await context.addInitScript({
		content: `(() => {
const LETTERS = ${JSON.stringify(LETTERS)};
${shownInstead}
${mintedIn}
(${swapMintedInPage})();
})();`,
	});
}

/**
 * The path of an Invite a cook makes, as that cook would send it (#799).
 * @param {string} binary
 * @param {string} data
 * @param {string} api
 * @param {Invite} invite
 * @param {Record<string, string>} clock
 */
async function inviteLink(binary, data, api, invite, clock) {
	const secret = await signInAs(binary, data, api, invite.from, clock);
	if (invite.invite === 'account') return (await op(api, secret, 'mint_invite', {})).link;
	if (invite.invite === 'cookbook') {
		return `/cookbook-invite/${(await op(api, secret, 'invite_to_cookbook', {})).secret}`;
	}
	const { kitchens } = await op(api, secret, 'list_kitchens', {});
	const kitchen = kitchens.find((/** @type {{ name: string }} */ k) => k.name === invite.kitchen);
	if (!kitchen) throw new ToolError(`${invite.from} cooks in no Kitchen named "${invite.kitchen}"`);
	const made = await op(api, secret, 'invite_to_kitchen', { kitchen_id: kitchen.id });
	return `/kitchen-invite/${made.secret}`;
}

/**
 * The path of a recipe's Share Link, made by the cook who shares it if the
 * recipe has none yet (#799).
 * @param {string} binary
 * @param {string} data
 * @param {string} api
 * @param {Shared} shared
 * @param {Record<string, string>} clock
 */
async function sharedLink(binary, data, api, shared, clock) {
	const secret = await signInAs(binary, data, api, shared.from, clock);
	const recipe = await startOf(api, secret, { recipe: shared.shared });
	const branch_id = recipe.slice('/recipes/'.length);
	let link = await op(api, secret, 'get_share_link', { branch_id });
	if (!link.shared) link = await op(api, secret, 'share_recipe', { branch_id });
	return new URL(link.url).pathname;
}

/** A run's length as people read it. */
const took = (/** @type {number} */ ms) =>
	`${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;

async function main() {
	const began = Date.now();
	const args = process.argv.slice(2);
	const binaryAt = args.indexOf('--binary');
	const binary = binaryAt >= 0 ? args.splice(binaryAt, 2)[1] : undefined;
	if (!binary) throw new ToolError('usage: just docs-pictures [picture…]');
	const faults = pictureFaults(PICTURES);
	if (faults.length) throw new ToolError(`ui/tools/docs-pictures.mjs:\n${faults.join('\n')}`);
	const pictures = chosen(PICTURES, args);
	const clock = clockEnv(CLOCK, faketimeLibrary());

	// What a failed picture leaves to be read: where it stopped, and its
	// instance's log. Gitignored, and emptied at the start of each run.
	const kept = fromRoot('.dev/docs-pictures');
	fs.rmSync(kept, { recursive: true, force: true });
	fs.mkdirSync(kept, { recursive: true });

	// Each picture is taken into the throwaway folder, and they are put
	// where the docs read them only once every one was taken: a run that
	// stops leaves the docs as they were.
	const scratch = throwawayFolder('docs-pictures');
	const taken = path.join(scratch, 'pictures');
	const browser = await openBrowser().catch((error) => {
		leaveNothingNow();
		throw error;
	});
	try {
		const library = path.join(scratch, 'library');
		console.log(`building the Sample Library as of ${CLOCK}`);
		execFileSync(binary, ['sample-library', library], {
			env: { ...process.env, ...clock },
			stdio: ['ignore', 'ignore', 'inherit'],
		});
		for (const picture of pictures) {
			const name = nameOf(picture);
			const folder = name.replaceAll('/', '--');
			const data = path.join(scratch, folder);
			copySampleLibrary(library, data);
			const log = path.join(kept, `${folder}.log`);
			const instance = await startInstance(binary, data, log, { env: clock });
			let done = false;
			try {
				// The cook who makes an Invite signs in first: signing in through a
				// recovery link ends every Session that cook held before.
				const kind = startKind(picture.start);
				const invited =
					kind === 'invite'
						? await inviteLink(
								binary,
								data,
								instance.api,
								/** @type {Invite} */ (picture.start),
								clock,
							)
						: kind === 'shared'
							? await sharedLink(
									binary,
									data,
									instance.api,
									/** @type {Shared} */ (picture.start),
									clock,
								)
							: undefined;
				const secret = await signInAs(binary, data, instance.api, picture.as, clock);
				const start =
					invited ??
					(await startOf(
						instance.api,
						secret,
						/** @type {string | { recipe: string }} */ (picture.start),
					));
				const options = {
					touch: !MOUSE_SIZES.includes(picture.size),
					timezone: TIMEZONE,
					worker: picture.keepsCopy === true,
				};
				const context = picture.signedOut
					? await toolContext(browser, ALL_SIZES[picture.size], picture.language, options)
					: await signedInContext(
							browser,
							instance.origin,
							secret,
							ALL_SIZES[picture.size],
							picture.language,
							options,
						);
				try {
					await holdMintedStill(context);
					const page = await context.newPage();
					/** @type {string[]} */
					const errors = [];
					page.on('pageerror', (error) => errors.push(String(error)));
					await takePicture(
						page,
						instance.origin,
						{ ...picture, start },
						path.join(taken, picture.file),
						{
							clock: CLOCK,
							stoppedIn: path.join(kept, name),
							saveElsewhere: (changes) =>
								op(instance.api, secret, 'edit_recipe', {
									branch_id: start.slice('/recipes/'.length),
									...changes,
								}),
						},
					).catch((error) => {
						if (error instanceof Stopped && errors.length) {
							error.message += `\n  the page also failed on its own:\n${errors.join('\n')}`;
						}
						throw error;
					});
					if (errors.length) {
						throw new ToolError(`${name}: the page failed on its own:\n${errors.join('\n')}`);
					}
					done = true;
					console.log(`took ${name}`);
				} finally {
					await context.close();
				}
			} finally {
				await instance.stop();
				fs.rmSync(data, { recursive: true, force: true });
				if (done) fs.rmSync(log, { force: true });
			}
		}
		for (const picture of pictures) {
			fs.mkdirSync(path.dirname(fromRoot(picture.file)), { recursive: true });
			fs.copyFileSync(path.join(taken, picture.file), fromRoot(picture.file));
		}
	} finally {
		await browser.close();
		leaveNothingNow();
	}
	const written = pictures.map((picture) => picture.file);
	const changed = changedFiles(written);
	console.log(
		changed.length
			? `${changed.length} of ${written.length} pictures differ from what is committed:\n${changed.join('\n')}`
			: `all ${written.length} pictures are the same as what is committed`,
	);
	console.log(`run time: ${took(Date.now() - began)}`);
}

if (process.argv[1] === import.meta.filename) await run(main);

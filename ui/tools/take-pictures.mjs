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
 * browser's clock starts there too, in UTC.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
	ROOT,
	ToolError,
	fromRoot,
	openBrowser,
	openSettled,
	run,
	signedInContext,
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

/** Every size a picture may be taken at, by name. */
const ALL_SIZES = /** @type {Record<string, number[]>} */ ({ ...SIZES, ...AUDIT_PHONES });

/**
 * @typedef {import('./ux-walk.mjs').Step | { scroll: string }} PictureStep a tap,
 *   a typed entry, or a scroll that puts the words it names at the top of the screen
 */

/**
 * @typedef {object} Picture
 * @property {string} file where it is written, from the repo root: under `docs/`, or beside the
 *   docs site's pages under `site/src/content/docs/` (#793)
 * @property {string} as the Sample Library's cook who looks
 * @property {string} size a size in `sizes.mjs`
 * @property {string} language a Language the interface speaks
 * @property {string | { recipe: string }} start a path, or a recipe of the library by its title
 * @property {PictureStep[]} steps what is done before the picture, each one tap, typed entry or scroll
 * @property {string} shows words the screen shows once there, waited for before the picture
 */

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
		const start = picture.start;
		const startsRight =
			(typeof start === 'string' && start.startsWith('/')) ||
			(typeof start === 'object' && start !== null && typeof start.recipe === 'string');
		if (!startsRight) faults.push(`${name}: its start is neither a path nor a recipe`);
		if (!picture.shows?.trim()) faults.push(`${name}: it names no words its screen shows`);
		for (const [at, step] of (picture.steps ?? []).entries()) {
			const where = `${name}, step ${at + 1}`;
			if ('scroll' in step) {
				if (!step.scroll?.trim()) faults.push(`${where}: it names nothing to scroll to`);
			} else faults.push(...stepFaults(step, where));
		}
		if (seen.has(name)) faults.push(`${name}: declared twice`);
		seen.add(name);
	}
	return faults;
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
 * @param {{ clock: string, stoppedIn: string, limit?: number }} options
 */
export async function takePicture(
	page,
	origin,
	picture,
	file,
	{ clock, stoppedIn, limit = LIMIT_MS },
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
	for (const [at, step] of picture.steps.entries()) {
		const where = `step ${at + 1}`;
		if ('scroll' in step) {
			const words = await firstVisible(page.getByText(step.scroll, { exact: false }), limit);
			if (!words) return await stop(where, `the screen does not show "${step.scroll}"`);
			await words.evaluate((element) => element.scrollIntoView({ block: 'start' }));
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
			if (step.tap !== undefined) await control.click();
			else await control.fill(/** @type {string} */ (step.type));
		}
		const still = await settle(page, requests);
		if (still) await stop(where, `the screen did not settle after it: ${still}`);
	}
	const shown = await firstVisible(page.getByText(picture.shows, { exact: false }), limit);
	if (!shown) await stop('its screen', `it does not show "${picture.shows}"`);
	await drawAgain(page);
	const still = await settle(page, requests);
	if (still) await stop('its screen', `the screen did not settle: ${still}`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	await photograph(page, file);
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
				const secret = await signInAs(binary, data, instance.api, picture.as, clock);
				const start = await startOf(instance.api, secret, picture.start);
				const context = await signedInContext(
					browser,
					instance.origin,
					secret,
					ALL_SIZES[picture.size],
					picture.language,
					{ touch: !MOUSE_SIZES.includes(picture.size), timezone: TIMEZONE },
				);
				try {
					const page = await context.newPage();
					/** @type {string[]} */
					const errors = [];
					page.on('pageerror', (error) => errors.push(String(error)));
					await takePicture(
						page,
						instance.origin,
						{ ...picture, start },
						path.join(taken, picture.file),
						{ clock: CLOCK, stoppedIn: path.join(kept, name) },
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

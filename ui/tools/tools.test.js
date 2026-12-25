/**
 * The dev tools' own rules (#216): the parts that decide a name, a refusal or
 * a difference, tested without a dev instance. How a screen is settled and
 * what the tools keep off it (#529) is tested in a real Chrome against a page
 * served here; what they do against Kamosu's own screens is checked live,
 * through the `just` recipes.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	ROOT,
	ToolError,
	browserCardTitles,
	chromePath,
	devEnv,
	hideBrowserCards,
	holdCodeStill,
	holdWindowStill,
	leaveNoTrace,
	openBrowser,
	openSettled,
	readEnv,
	sessionFile,
	signedInArgs,
	slugOf,
} from './dev.mjs';
import { secretFrom } from './dev-session.mjs';
import { fileFor, folderOf, server } from './proto-serve.mjs';
import { captureScreen, indexOf, pageOf, photoName } from './proto-new.mjs';
import { PICTURE_LIMIT, pictureName, piecesOf, takeScreen } from './screens.mjs';
import { compare } from './screens-same.mjs';
import { AUDIT_PHONES, SIZES } from './sizes.mjs';
import {
	coverage,
	missingPages,
	olderVersionIn,
	readArgs,
	routesThatChange,
	rowsFor,
	screenNames,
	tableFingerprints,
	tableOf,
} from './ux-measure.mjs';
import { measureInPage, valuesOf } from './ux-measures.mjs';
import { TASKS } from './ux-tasks.mjs';
import { CLOCK, PICTURES } from './docs-pictures.mjs';
import {
	changedFiles,
	chosen,
	clockEnv,
	faketimeLibrary,
	holdMintedStill,
	mintedIn,
	nameOf,
	pictureFaults,
	shownInstead,
	takePicture,
} from './take-pictures.mjs';
import { Stopped, depthTable, faultsOf, walkTask, writeHandover } from './ux-walk.mjs';

/** @type {string} */
let tmp;
beforeEach(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kamosu-tools-'));
});
afterEach(() => {
	fs.rmSync(tmp, { recursive: true, force: true });
});

/**
 * @param {string} folder
 * @param {Record<string, string>} files
 */
function fill(folder, files) {
	const dir = path.join(tmp, folder);
	fs.mkdirSync(dir, { recursive: true });
	for (const [name, content] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), content);
	}
	return dir;
}

describe('the env file', () => {
	it('gives each value by its key, without its quotes or the comments', () => {
		const env = readEnv('# the dev account\nNAME=cook\nHOST="dev.kamosu.example"\n\nEMPTY=\n');
		expect(env).toEqual({ NAME: 'cook', HOST: 'dev.kamosu.example', EMPTY: '' });
	});
});

describe('a Session label', () => {
	it('names a cookie file under .dev/sessions', () => {
		expect(sessionFile('live-216')).toMatch(/\.dev\/sessions\/live-216\.cookie$/);
	});

	it('is refused when it would name a file somewhere else', () => {
		expect(() => sessionFile('../../etc/passwd')).toThrow(ToolError);
		expect(() => sessionFile('')).toThrow(ToolError);
	});
});

describe('signing in', () => {
	it('takes the Secret from the Session cookie and no other', () => {
		const lines = ['other=1; Path=/', '__Host-kamosu_session=abc123; Path=/; HttpOnly; Secure'];
		expect(secretFrom(lines)).toBe('abc123');
		expect(secretFrom(['other=1'])).toBeNull();
		// The name it had before #368, which no Kamosu sets any longer.
		expect(secretFrom(['kamosu_session=abc123; Path=/'])).toBeNull();
	});
});

describe('the browser', () => {
	it('is the one .env names, before anything on the path', () => {
		const dir = fill('bin', { 'google-chrome': '' });
		expect(chromePath({ KAMOSU_DEV_BROWSER: '/opt/other/chrome' }, dir)).toBe('/opt/other/chrome');
	});

	it('is the Chrome on the path when .env names none', () => {
		const dir = fill('bin', { chromium: '' });
		expect(chromePath({}, `/nowhere${path.delimiter}${dir}`)).toBe(path.join(dir, 'chromium'));
	});

	it('is asked for by name when there is none', () => {
		expect(() => chromePath({}, '/nowhere')).toThrow(/KAMOSU_DEV_BROWSER/);
	});

	// The dev instance's proxy ends an HTTP/2 connection after 1000 requests,
	// and a request Chrome had just put on it failed (#640).
	it('speaks HTTP/1.1 to a server that offers HTTP/2', async () => {
		const dir = fill('tls', {});
		const key = path.join(dir, 'key.pem');
		const cert = path.join(dir, 'cert.pem');
		execFileSync(
			'openssl',
			[
				...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
				...['-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', key, '-out', cert],
			],
			{ stdio: 'ignore' },
		);
		/** @type {string[]} */
		const versions = [];
		const site = http2.createSecureServer(
			{ key: fs.readFileSync(key), cert: fs.readFileSync(cert), allowHTTP1: true },
			(request, response) => {
				versions.push(request.httpVersion);
				response.end('<p>here</p>');
			},
		);
		await new Promise((done) => site.listen(0, '127.0.0.1', () => done(undefined)));
		const env = fs.existsSync(path.join(ROOT, '.env')) ? devEnv() : {};
		const browser = await openBrowser({ env });
		try {
			const context = await browser.newContext({ ignoreHTTPSErrors: true });
			const page = await context.newPage();
			const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
			await page.goto(`https://127.0.0.1:${port}/`);
			// Chrome may ask for /favicon.ico as well, over the same version.
			expect([...new Set(versions)]).toEqual(['1.1']);
		} finally {
			await browser.close();
			site.close();
		}
	});
});

describe('a picture', () => {
	it('is named for its path and its size', () => {
		expect(slugOf('/')).toBe('home');
		expect(pictureName('/recipes/b_12?tab=notes', 'phone')).toBe(
			'recipes-b_12-tab-notes.phone.png',
		);
	});

	it('of a page too tall for one is named piece by piece', () => {
		expect(pictureName('/recipes', 'phone-sideways', 1)).toBe('recipes.phone-sideways-1.png');
		expect(pictureName('/recipes', 'phone-sideways', 2)).toBe('recipes.phone-sideways-2.png');
	});

	it('is one piece while the page fits, the limit itself included', () => {
		expect(piecesOf(844, PICTURE_LIMIT)).toEqual([{ y: 0, height: 844 }]);
		expect(piecesOf(PICTURE_LIMIT, PICTURE_LIMIT)).toEqual([{ y: 0, height: PICTURE_LIMIT }]);
	});

	it('of a taller page is pieces that stack to its whole height, none past the limit', () => {
		// The recipe list sideways on the phone, measured on #522.
		const pieces = piecesOf(40811, PICTURE_LIMIT);
		expect(pieces).toEqual([
			{ y: 0, height: 32767 },
			{ y: 32767, height: 8044 },
		]);
		for (const height of [32768, 65534, 65535, 100000]) {
			const each = piecesOf(height, PICTURE_LIMIT);
			let top = 0;
			for (const piece of each) {
				expect(piece.y).toBe(top);
				expect(piece.height).toBeGreaterThan(0);
				expect(piece.height).toBeLessThanOrEqual(PICTURE_LIMIT);
				top += piece.height;
			}
			expect(top).toBe(height);
		}
	});

	it('is taken at the phone and at every size #192 names', () => {
		expect(SIZES.phone).toEqual([390, 844]);
		expect(SIZES.macbook).toEqual([1512, 982]);
		expect(SIZES['ipad-upright']).toEqual([834, 1194]);
		expect(Object.keys(SIZES)).toHaveLength(9);
	});
});

describe('what a tool is asked for', () => {
	it('is refused before any browser starts when a path has no slash', async () => {
		await expect(signedInArgs(['--session', 'c', 'before', 'recipes'], 'x')).rejects.toThrow(
			/starts with a slash.*recipes/,
		);
	});

	it('is refused with its usage when the folder, the paths or the Session is missing', async () => {
		await expect(signedInArgs(['--session', 'c', 'before'], 'just x <folder>')).rejects.toThrow(
			'usage: just x <folder>',
		);
		await expect(signedInArgs(['before', '/recipes'], 'just x <folder>')).rejects.toThrow(
			ToolError,
		);
	});

	it('is refused before any browser starts when it names a Language the interface lacks', async () => {
		await expect(
			signedInArgs(['--session', 'c', '--locale', 'de', 'before', '/recipes'], 'x'),
		).rejects.toThrow(/--locale/);
	});
});

describe('comparing two sets of pictures', () => {
	it('passes when every picture is the same', () => {
		const before = fill('before', { 'a.phone.png': 'one', 'b.phone.png': 'two' });
		const after = fill('after', { 'a.phone.png': 'one', 'b.phone.png': 'two' });
		expect(compare(before, after)).toEqual({ compared: 2, differences: [] });
	});

	it('names the picture that differs', () => {
		const before = fill('before', { 'a.phone.png': 'one', 'b.phone.png': 'two' });
		const after = fill('after', { 'a.phone.png': 'one', 'b.phone.png': 'TWO' });
		expect(compare(before, after).differences).toEqual(['b.phone.png: differs']);
	});

	it('counts a picture only one set has', () => {
		const before = fill('before', { 'a.phone.png': 'one', 'gone.phone.png': 'x' });
		const after = fill('after', { 'a.phone.png': 'one', 'new.phone.png': 'y' });
		const { differences } = compare(before, after);
		expect(differences).toHaveLength(2);
		expect(differences[0]).toMatch(/^gone\.phone\.png: only in .*before$/);
		expect(differences[1]).toMatch(/^new\.phone\.png: only in .*after$/);
	});

	it('pairs the pieces of a tall page by name', () => {
		const pieces = { 'r.phone-sideways-1.png': 'top', 'r.phone-sideways-2.png': 'foot' };
		expect(compare(fill('before', pieces), fill('after', pieces))).toEqual({
			compared: 2,
			differences: [],
		});
	});

	it('counts a page that became pieces, or took more of them, as differing', () => {
		const whole = fill('before', { 'r.phone-sideways.png': 'all' });
		const two = fill('after', {
			'r.phone-sideways-1.png': 'top',
			'r.phone-sideways-2.png': 'foot',
		});
		expect(compare(whole, two).differences).toEqual([
			expect.stringMatching(/^r\.phone-sideways-1\.png: only in .*after$/),
			expect.stringMatching(/^r\.phone-sideways-2\.png: only in .*after$/),
			expect.stringMatching(/^r\.phone-sideways\.png: only in .*before$/),
		]);
		const three = fill('third', {
			'r.phone-sideways-1.png': 'top',
			'r.phone-sideways-2.png': 'foot',
			'r.phone-sideways-3.png': 'more',
		});
		expect(compare(two, three).differences).toEqual([
			expect.stringMatching(/^r\.phone-sideways-3\.png: only in .*third$/),
		]);
	});

	it('refuses two empty folders, which would pass by holding nothing', () => {
		expect(() => compare(fill('before', {}), fill('after', {}))).toThrow(ToolError);
		expect(() => compare(path.join(tmp, 'missing'), fill('after', {}))).toThrow(ToolError);
	});
});

describe('a captured page', () => {
	it('loads the stylesheet from the folder’s root and asks for no icon', () => {
		const page = pageOf({
			title: 'Recipes <Kamosu>',
			htmlAttributes: ' lang="en"',
			styles: '<style>.x{}</style>\n',
			body: '<body><p>hi</p></body>',
		});
		expect(page).toContain('<html lang="en">');
		expect(page).toContain('<link rel="stylesheet" href="/assets/app.css">');
		expect(page).toContain('<link rel="icon" href="data:,">');
		expect(page).toContain('<title>Recipes &lt;Kamosu></title>');
		expect(page).not.toContain('<script');
	});

	it('keeps a photograph under a name a file can have', () => {
		expect(photoName('/api/photographs/p_1f?width=640&v=2')).toBe('p_1f_width_640_v_2');
	});

	it('is listed in the index under its path, sizes in the order of the list', () => {
		const index = indexOf('216-tools', ['recipes.macbook.html', 'recipes.phone.html']);
		expect(index.indexOf('recipes.phone.html')).toBeLessThan(index.indexOf('recipes.macbook.html'));
		expect(index).toContain('<a href="captured/recipes.phone.html">phone</a> 390 × 844');
	});
});

describe('serving a prototype', () => {
	it('serves a prototype by its name, and no other folder', () => {
		const prototypes = fill('prototypes', { '216-tools/index.html': 'hi' });
		expect(folderOf('216-tools', prototypes)).toBe(path.join(prototypes, '216-tools'));
		expect(() => folderOf('..', prototypes)).toThrow(ToolError);
		expect(() => folderOf('.', prototypes)).toThrow(ToolError);
		expect(() => folderOf('/etc', prototypes)).toThrow(ToolError);
		expect(() => folderOf('missing', prototypes)).toThrow(ToolError);
	});

	it('gives a file inside the folder and nothing outside it', () => {
		const folder = fill('proto', { 'index.html': 'hi', 'captured/a.html': 'a' });
		fill('secret', { 'key.txt': 'no' });
		expect(fileFor(folder, '/')).toBe(path.join(folder, 'index.html'));
		expect(fileFor(folder, '/captured/a.html?v=3')).toBe(path.join(folder, 'captured/a.html'));
		expect(fileFor(folder, '/../secret/key.txt')).toBeUndefined();
		expect(fileFor(folder, '/%2e%2e/secret/key.txt')).toBeUndefined();
		expect(fileFor(folder, '/missing.html')).toBeUndefined();
	});

	it('tells the browser to keep nothing, found or not', async () => {
		const folder = fill('proto', { 'index.html': '<p>hi</p>', 'assets/app.css': 'p{}' });
		const running = server(folder);
		await new Promise((resolve) => running.listen(0, '127.0.0.1', () => resolve(undefined)));
		try {
			const { port } = /** @type {import('node:net').AddressInfo} */ (running.address());
			const page = await fetch(`http://127.0.0.1:${port}/`);
			expect(page.headers.get('cache-control')).toBe('no-store');
			expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
			expect(await page.text()).toBe('<p>hi</p>');
			const css = await fetch(`http://127.0.0.1:${port}/assets/app.css`);
			expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
			const missing = await fetch(`http://127.0.0.1:${port}/nope`);
			expect(missing.status).toBe(404);
			expect(missing.headers.get('cache-control')).toBe('no-store');
		} finally {
			running.close();
		}
	});
});

// A real Chrome: each test takes a few seconds, more on a busy machine.
describe('a screen photographed', () => {
	/** @type {import('playwright').Browser} */
	let browser;
	/** @type {import('node:http').Server} */
	let site;
	/** Whether a page said anything over the stand-in's WebSocket. */
	let spoke = false;
	/** The stand-in's WebSockets, ended with it. */
	/** @type {import('node:stream').Duplex[]} */
	const sockets = [];
	/** The answers the stand-in never gives, ended with it. */
	/** @type {import('node:http').ServerResponse[]} */
	const held = [];
	let origin = '';
	/** Every Operation the page asked the stand-in instance for. */
	/** @type {string[]} */
	const asked = [];

	/** The pages the stand-in serves, by path. */
	const PAGES = {
		// Asks for its list only after Playwright's own "network idle" (500ms
		// with nothing open) has passed, as a pane waiting on the Person does.
		'/late': `<p id="pane">Loading</p><script>
			setTimeout(async () => {
				const answer = await fetch('/api/op/slow', { method: 'POST' });
				document.getElementById('pane').textContent = await answer.text();
			}, 800);
		</script>`,
		'/restless': `<p id="n">0</p><script>
			setInterval(() => { const n = document.getElementById('n'); n.textContent = +n.textContent + 1; }, 100);
		</script>`,
		// Loaded again once by itself, as the dev server does when it writes a
		// file it watches.
		'/reloads': `<p id="state">first</p><img src="/slow.svg"><script>
			if (sessionStorage.getItem('again')) document.getElementById('state').textContent = 'again';
			else setTimeout(() => { sessionStorage.setItem('again', '1'); location.reload(); }, 300);
		</script>`,
		// Sends itself to the path before it without loading a page, as
		// /settings/account sends itself to Signing in.
		'/goes-back': `<script>setTimeout(() => history.replaceState(null, '', '/tall'), 200);</script>`,
		// Loaded again once, at the path before it, as the dev server's reload
		// does when it lands after the tools have moved on.
		'/sent-back': `<p id="where">here</p><script>
			if (!sessionStorage.getItem('sent')) {
				sessionStorage.setItem('sent', '1');
				history.replaceState(null, '', '/tall');
				location.reload();
			}
		</script>`,
		// Hears what the stand-in's WebSocket says, as Vite's client does.
		'/socket': `<p id="heard"></p><script>
			const socket = new WebSocket(location.origin.replace('http', 'ws') + '/socket');
			socket.onopen = () => socket.send('ping');
			socket.onmessage = (event) => { document.getElementById('heard').textContent += JSON.parse(event.data).type + ' '; };
		</script>`,
		// Asks for more code while the next page is on its way, as the recipe
		// list preloaded a recipe's page as the cooking screen replaced it
		// (#635). The answer never comes, and once the next page is in,
		// nothing says how the request ended.
		'/leaves-behind': `<p>leaving</p><script>
			addEventListener('beforeunload', () => setTimeout(() => {
				const link = document.createElement('link');
				link.rel = 'modulepreload';
				link.href = '/never.js';
				document.head.append(link);
			}, 100));
		</script>`,
		// Starts loading a page that never comes, then changes its own address
		// while a slow answer is on its way, which is still the screen's to
		// wait for.
		'/stays': `<p id="pane">Loading</p><script>
			setTimeout(() => {
				location.href = '/empty';
				setTimeout(async () => {
					const answer = fetch('/api/op/slower', { method: 'POST' });
					history.pushState(null, '', '/stays-on');
					document.getElementById('pane').textContent = await (await answer).text();
				}, 300);
			}, 100);
		</script>`,
		// Answered late, so the page before it has time to ask for more.
		'/arrives-late': '<p>arrived</p>',
		// The screen under the install card, which the stand-in puts up on
		// every other visit, as the dev instance does by how far the library
		// and the sign-in had got (#660).
		'/carded': '<main style="height: 600px; background: #fde">the screen</main>',
		'/tall': `<div style="height: 5000px">tall</div><script>
			window.heard = [];
			addEventListener('resize', () => window.heard.push(innerWidth + 'x' + innerHeight));
		</script>`,
		'/sessions': `<pre id="out"></pre><script>
			(async () => {
				await fetch('/api/op/note_recipe_opened', { method: 'POST', body: '{}' });
				const answer = await fetch('/api/op/list_sessions', { method: 'POST', body: '{}' });
				document.getElementById('out').textContent = await answer.text();
			})();
		</script>`,
		// Reads Home twice, as two runs of the tools do.
		'/home': `<pre id="out"></pre><script>
			(async () => {
				const read = async () => (await fetch('/api/op/home_shelves', { method: 'POST', body: '{}' })).json();
				document.getElementById('out').textContent = JSON.stringify([await read(), await read()]);
			})();
		</script>`,
	};

	/** @param {string} title */
	const card = (title) => ({ lineage_id: title.toLowerCase(), title });
	/** Home's *never cooked*, cut to two of three and shuffled anew on each read. */
	const SHUFFLES = [
		['Crumble', 'Aioli'],
		['Brioche', 'Crumble'],
	];
	let homeReads = 0;
	let cardedVisits = 0;
	/** The install card's title as the stand-in draws it, in the Language under test. */
	let installTitle = '';
	/** What search_recipes was asked, by the tools' route. */
	/** @type {unknown[]} */
	const searched = [];

	beforeAll(async () => {
		const env = fs.existsSync(path.join(ROOT, '.env')) ? devEnv() : {};
		browser = await chromium.launch({ executablePath: chromePath(env) });
		site = http.createServer((request, response) => {
			const url = request.url ?? '/';
			if (url.startsWith('/api/op/')) {
				const name = url.slice('/api/op/'.length);
				asked.push(name);
				const json = (/** @type {unknown} */ body) => {
					response.setHeader('content-type', 'application/json');
					response.end(JSON.stringify(body));
				};
				if (name === 'slow') {
					setTimeout(() => response.end('Arrived'), 400);
				} else if (name === 'slower') {
					setTimeout(() => response.end('Arrived'), 2500);
				} else if (name === 'home_shelves') {
					const never = SHUFFLES[homeReads++ % SHUFFLES.length];
					json({
						ok: true,
						result: {
							quick_tonight_minutes: 30,
							shelves: [
								{ name: 'recently_added', recipes: [card('Crumble'), card('Aioli')] },
								{ name: 'never_cooked', recipes: never.map(card) },
							],
						},
					});
				} else if (name === 'search_recipes') {
					let body = '';
					request.on('data', (chunk) => (body += chunk));
					request.on('end', () => {
						searched.push(JSON.parse(body));
						// "aioli" in lower case: the order is by name whatever the case.
						json({
							ok: true,
							result: {
								closest: false,
								query: null,
								recipes: ['Crumble', 'aioli', 'Brioche'].map(card),
							},
						});
					});
				} else if (name === 'list_sessions') {
					json({
						ok: true,
						result: {
							sessions: [
								{
									id: 's1',
									created_at: '2026-10-15T08:00:00Z',
									last_used_at: '2026-11-08T20:07:00Z',
									current: true,
								},
								{
									id: 's2',
									created_at: '2026-10-01T08:00:00Z',
									last_used_at: '2026-11-08T19:00:00Z',
									current: false,
								},
							],
						},
					});
				} else {
					json({ ok: true, result: {} });
				}
				return;
			}
			if (url === '/empty') {
				response.statusCode = 204;
				response.end();
				return;
			}
			if (url === '/never.js') {
				held.push(response);
				return;
			}
			if (url === '/slow.svg') {
				// Held long enough that a look at the page is waiting on it when
				// the page loads again.
				response.setHeader('content-type', 'image/svg+xml');
				setTimeout(() => response.end('<svg xmlns="http://www.w3.org/2000/svg"/>'), 600);
				return;
			}
			response.setHeader('content-type', 'text/html');
			if (url === '/carded') {
				const install = cardedVisits++ % 2 === 0;
				response.end(
					(install
						? `<section aria-label="${installTitle}" style="height: 280px; background: white">${installTitle}</section>`
						: '') + PAGES[url],
				);
				return;
			}
			if (url === '/arrives-late') {
				setTimeout(() => response.end(PAGES[url]), 400);
				return;
			}
			response.end(PAGES[/** @type {keyof typeof PAGES} */ (url)] ?? '');
		});
		// A WebSocket written out by hand, as far as a test needs: the
		// handshake, five short text frames from the server, and a note of
		// whether the page said anything back.
		site.on('upgrade', (request, socket) => {
			sockets.push(socket);
			socket.on('data', () => (spoke = true));
			const accept = crypto
				.createHash('sha1')
				.update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
				.digest('base64');
			socket.write(
				`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
			);
			for (const type of ['connected', 'update', 'full-reload', 'error', 'custom']) {
				const text = Buffer.from(JSON.stringify({ type }));
				socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
			}
		});
		await new Promise((done) => site.listen(0, '127.0.0.1', () => done(undefined)));
		const address = /** @type {import('node:net').AddressInfo} */ (site.address());
		origin = `http://127.0.0.1:${address.port}`;
	});
	afterAll(async () => {
		await browser?.close();
		for (const socket of sockets) socket.destroy();
		for (const response of held) response.destroy();
		await new Promise((done) => site?.close(done));
	});

	beforeEach(() => {
		asked.length = 0;
		searched.length = 0;
	});

	it.each(['en', 'nl'])(
		'is the same with the install card up as without it, in %s (#660)',
		async (locale) => {
			installTitle = JSON.parse(
				fs.readFileSync(path.join(ROOT, 'ui', 'messages', `${locale}.json`), 'utf8'),
			).offline_install_title;
			const visits = cardedVisits;
			const pictures = [];
			for (const run of ['with-card', 'without-card']) {
				const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
				const out = path.join(tmp, run);
				fs.mkdirSync(out);
				expect(await takeScreen(page, origin, '/carded', out, 'phone', locale)).toEqual([]);
				pictures.push(out);
				await page.close();
			}
			// One visit with the card and one without.
			expect(cardedVisits - visits).toBe(2);
			expect(compare(pictures[0], pictures[1])).toEqual({ compared: 1, differences: [] });
		},
	);

	it('keeps hidden a card drawn after the cards were hidden (#660)', async () => {
		const page = await browser.newPage();
		await page.setContent('<p>the screen</p>');
		await hideBrowserCards(page, 'en');
		const title = browserCardTitles('en')[0];
		const shown = await page.evaluate((label) => {
			const card = document.createElement('section');
			card.setAttribute('aria-label', label);
			card.textContent = label;
			document.body.prepend(card);
			return getComputedStyle(card).display;
		}, title);
		expect(shown).toBe('none');
		await page.close();
	});

	it.each(['en', 'fr', 'nl', 'es'])(
		'is captured without the cards of the browser, in %s (#759)',
		async (locale) => {
			const titles = browserCardTitles(locale);
			expect(titles.length).toBeGreaterThan(0);
			const page = await browser.newPage();
			await page.setContent('<p>the screen</p><section aria-label="Kept">Kept</section>');
			await page.evaluate((labels) => {
				for (const label of labels) {
					const card = document.createElement('section');
					card.setAttribute('aria-label', label);
					card.textContent = label;
					document.body.prepend(card);
				}
			}, titles);
			const { body } = await captureScreen(page, locale);
			for (const title of titles) expect(body).not.toContain(title);
			expect(body).toContain('the screen');
			expect(body).toContain('Kept');
			await page.close();
		},
	);

	it('waits for a request the page makes after the first quiet moment', async () => {
		const page = await browser.newPage();
		expect(await openSettled(page, `${origin}/late`)).toBeUndefined();
		expect(await page.textContent('#pane')).toBe('Arrived');
		await page.close();
	});

	it('waits out the page loading again by itself', async () => {
		const page = await browser.newPage();
		expect(await openSettled(page, `${origin}/reloads`, { limit: 8000 })).toBeUndefined();
		expect(await page.textContent('#state')).toBe('again');
		await page.close();
	});

	it('leaves a screen that sends itself to the path before', async () => {
		const page = await browser.newPage();
		await openSettled(page, `${origin}/tall`);
		expect(await openSettled(page, `${origin}/goes-back`, { limit: 8000 })).toBeUndefined();
		expect(new URL(page.url()).pathname).toBe('/tall');
		await page.close();
	});

	it('sends on a page loaded again at the path before', async () => {
		const page = await browser.newPage();
		await openSettled(page, `${origin}/tall`);
		expect(await openSettled(page, `${origin}/sent-back`, { limit: 8000 })).toBeUndefined();
		expect(new URL(page.url()).pathname).toBe('/sent-back');
		expect(await page.textContent('#where')).toBe('here');
		await page.close();
	});

	it('is not held by what the page before asked for as it left', async () => {
		// Routed as the tools' own contexts are, which changes how Chrome
		// reports each request to Playwright.
		const context = await browser.newContext();
		await leaveNoTrace(context);
		const page = await context.newPage();
		const before = held.length;
		await openSettled(page, `${origin}/leaves-behind`);
		expect(await openSettled(page, `${origin}/arrives-late`, { limit: 5000 })).toBeUndefined();
		expect(held.length).toBeGreaterThan(before);
		await context.close();
	});

	it('waits for its own request after a page that never came', async () => {
		const page = await browser.newPage();
		expect(await openSettled(page, `${origin}/stays`, { limit: 8000 })).toBeUndefined();
		expect(await page.textContent('#pane')).toBe('Arrived');
		await page.close();
	});

	it('fails at once on a path that answers with no page', async () => {
		const page = await browser.newPage();
		const started = Date.now();
		await expect(openSettled(page, `${origin}/empty`)).rejects.toThrow(/ERR_ABORTED/);
		expect(Date.now() - started).toBeLessThan(3000);
		await page.close();
	});

	it('says so when the page never stops changing', async () => {
		const page = await browser.newPage();
		expect(await openSettled(page, `${origin}/restless`, { limit: 2000 })).toMatch(
			/still changing after 2s: the page just changed/,
		);
		await page.close();
	});

	it('keeps the resize of a full-page picture from the page', async () => {
		const [width, height] = SIZES['mini-sideways'];
		const context = await browser.newContext({ viewport: { width, height } });
		const page = await context.newPage();
		await page.goto(`${origin}/tall`);
		await page.screenshot({ fullPage: true });
		// Chrome's own way of taking it, which the guard must stop: the page hears it.
		expect(await page.evaluate(() => /** @type {any} */ (window).heard.length)).toBeGreaterThan(0);
		await context.close();

		const held = await browser.newContext({ viewport: { width, height } });
		await holdWindowStill(held);
		const heldPage = await held.newPage();
		await heldPage.goto(`${origin}/tall`);
		await heldPage.screenshot({ fullPage: true });
		const heard = await heldPage.evaluate(() => /** @type {any} */ (window).heard);
		expect(heard.filter((/** @type {string} */ size) => size !== `${width}x${height}`)).toEqual([]);
		await held.close();
	});

	it('keeps the dev server code updates from the page, and passes the rest', async () => {
		const context = await browser.newContext();
		await holdCodeStill(context);
		const page = await context.newPage();
		await page.goto(`${origin}/socket`);
		await expect.poll(() => page.textContent('#heard')).toBe('connected custom ');
		await expect.poll(() => spoke).toBe(true);
		await context.close();
	});

	it('shows its own Session as last used when it began, and opens no recipe', async () => {
		const context = await browser.newContext();
		await leaveNoTrace(context);
		const page = await context.newPage();
		await openSettled(page, `${origin}/sessions`);
		const { sessions } = JSON.parse((await page.textContent('#out')) ?? '').result;
		expect(sessions[0].last_used_at).toBe('2026-10-15T08:00:00Z');
		expect(sessions[1].last_used_at).toBe('2026-11-08T19:00:00Z');
		expect(asked).toEqual(['list_sessions']);
		await context.close();
	});

	it('holds Home’s never cooked still across two shuffles, and leaves the other shelves be', async () => {
		const context = await browser.newContext();
		await leaveNoTrace(context);
		const page = await context.newPage();
		await openSettled(page, `${origin}/home`);
		const [first, second] = JSON.parse((await page.textContent('#out')) ?? '');
		/** @param {any} answer @param {string} name */
		const titles = (answer, name) =>
			answer.result.shelves
				.find((/** @type {any} */ shelf) => shelf.name === name)
				.recipes.map((/** @type {any} */ recipe) => recipe.title);
		// Every recipe never cooked, by name, cut to the length the instance cut it to.
		expect(titles(first, 'never_cooked')).toEqual(['aioli', 'Brioche']);
		expect(titles(second, 'never_cooked')).toEqual(['aioli', 'Brioche']);
		expect(titles(first, 'recently_added')).toEqual(['Crumble', 'Aioli']);
		expect(searched).toEqual([
			{ cooking: ['never_cooked'], mine: true },
			{ cooking: ['never_cooked'], mine: true },
		]);
		await context.close();
	});
});

describe('what a screen was answered', () => {
	it('is every string and number of each answer, a refusal’s words included, whitespace made single', () => {
		const values = valuesOf({
			ok: true,
			result: { title: ' Tarte  tatin', yield: 4, tags: ['Sweet'] },
		});
		valuesOf({ ok: false, error: { message: 'No such recipe' } }, values);
		expect([...values].sort()).toEqual(['4', 'No such recipe', 'Sweet', 'Tarte tatin']);
	});
});

describe('a screen measured', () => {
	/** @type {import('playwright').Browser} */
	let browser;
	beforeAll(async () => {
		const env = fs.existsSync(path.join(ROOT, '.env')) ? devEnv() : {};
		browser = await chromium.launch({ executablePath: chromePath(env) });
	});
	afterAll(async () => {
		await browser?.close();
	});

	/**
	 * Measure a page as `just ux-measure` does, in a real Chrome. `cpuMs` is
	 * the processor time the page's main thread spent on it, in milliseconds.
	 * Unlike the clock on the wall, it leaves out the time spent waiting for a
	 * processor that other work holds.
	 * @param {string} html
	 * @param {{ values?: string[], probe?: boolean, breakage?: boolean, size?: number[] }} [options]
	 */
	async function measure(
		html,
		{ values = [], probe = false, breakage = false, size = [390, 844] } = {},
	) {
		const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
		await page.setContent(html);
		const devtools = await page.context().newCDPSession(page);
		await devtools.send('Performance.enable', { timeDomain: 'threadTicks' });
		const cpuSeconds = async () => {
			const { metrics } = await devtools.send('Performance.getMetrics');
			return metrics.find((m) => m.name === 'TaskDuration')?.value ?? NaN;
		};
		const before = await cpuSeconds();
		const result = await page.evaluate(measureInPage, {
			values,
			accents: ['#1d2b4c'],
			probe,
			breakage,
		});
		const cpuMs = ((await cpuSeconds()) - before) * 1000;
		await page.close();
		return { ...result, cpuMs };
	}

	it('counts a word only when it holds a letter or a digit', async () => {
		const { words } = await measure('<p>Add 3 eggs — then stir · ok</p>');
		expect(words.interfacePage).toBe(6);
	});

	it('splits sentences after a full stop, a question mark, an exclamation mark or an ellipsis', async () => {
		const { words } = await measure('<p>Saved. Is it right? Yes! Wait… and then</p>');
		expect(words.sentences).toEqual(['Saved.', 'Is it right?', 'Yes!', 'Wait…', 'and then']);
	});

	it('takes a text for content on an exact match, or three words inside one with nothing touching', async () => {
		const { words } = await measure(
			['Plan', 'Plant', 'fritters with lime', 'ake the cake', 'the cake', 'Bake the cake']
				.map((t) => `<p>${t}</p>`)
				.join(''),
			{ values: ['Plantain fritters with lime', 'Plan', 'Bake the cake until golden'] },
		);
		expect(words.interfaceTexts).toEqual(['Plant', 'ake the cake', 'the cake']);
	});

	it('ends a sentence where content comes between, so a title does not join two', async () => {
		const { words } = await measure(
			'<p>Cook <b>Tarte tatin</b> for the dinner with friends and family next week.</p>',
			{ values: ['Tarte tatin'] },
		);
		expect(words.sentences).toEqual(['Cook', 'for the dinner with friends and family next week.']);
	});

	it('counts a placeholder’s size and colour with the rest of the text', async () => {
		const { type } = await measure(
			'<style>input::placeholder { color: rgb(200, 0, 0) }</style><p style="font-size: 16px; color: rgb(0, 0, 0)">Seen</p><input placeholder="Search" style="font-size: 20px">',
		);
		expect(type.sizes).toEqual([16, 20]);
		expect(type.colours).toHaveLength(2);
	});

	it('counts no word nobody can see: a box of one pixel, or nothing drawn', async () => {
		const { words } = await measure(
			'<p>Seen</p><span style="position: absolute; width: 1px; height: 1px">Hidden one pixel</span><p style="opacity: 0">Hidden clear</p>',
		);
		expect(words.interfaceTexts).toEqual(['Seen']);
	});

	/** A phone-sized page holding what each measure looks for. */
	const SCREEN = `<!doctype html><html><head><style>
		body { margin: 0 16px; background: #faf7f0; color: #222; font: 16px/1.4 sans-serif; }
		header { height: 60px; display: flex; align-items: center; }
		nav { position: fixed; bottom: 0; left: 0; right: 0; margin: 0; height: 64px; background: #fff; display: flex; }
		nav a { flex: 1; height: 64px; display: flex; align-items: center; justify-content: center; color: #222; text-decoration: none; }
		.small { width: 24px; height: 24px; padding: 0; background: none; border: 0; position: relative; color: #222; font: inherit; }
		.grown::after { content: ''; position: absolute; inset: -12px; }
		.main { height: 48px; width: 120px; background: #1d2b4c; color: #fff; border: 0; }
		.notice { border: 1px solid #c33; padding: 8px; }
		.apart { margin: 40px 0; display: flex; gap: 40px; }
		.close { display: flex; gap: 4px; margin-top: 40px; }
	</style></head><body>
		<header><button class="small" aria-label="Menu">≡</button></header>
		<main>
			<h1>Tarte tatin</h1>
			<p>This screen shows everything you saved for later today. Plan</p>
			<p>Bake the apples until golden, then turn the tart over.</p>
			<button class="main">Cook</button>
			<div role="status" class="notice">Saved</div>
			<div class="apart">
				<button class="small grown" aria-label="Grown">+</button>
				<button class="small" aria-label="Tiny">x</button>
			</div>
			<div class="close">
				<button class="small grown" aria-label="Left">a</button>
				<button class="small grown" aria-label="Right">b</button>
			</div>
		</main>
		<nav><a href="/">Home</a><a href="/plan">Plan</a></nav>
	</body></html>`;
	const VALUES = ['Tarte tatin', 'Bake the apples until golden, then turn the tart over.'];

	it('tells the words a page was answered from the interface’s own', async () => {
		const { words } = await measure(SCREEN, { values: VALUES });
		expect(words.contentPage).toBe(2 + 10);
		expect(words.explanationsFirst).toEqual([
			'This screen shows everything you saved for later today.',
		]);
		// The same sentence ending in "Plan", then Cook, Saved, x, a, b, Home and Plan.
		expect(words.interfacePage).toBe(10 + 7);
		expect(words.interfaceTexts).toContain('Cook');
		expect(words.interfaceTexts).not.toContain('Tarte tatin');
	});

	it('counts the room bars and notice cards take, once where they overlap, and the main buttons', async () => {
		const result = await measure(SCREEN, { values: VALUES });
		expect(result.notices).toBe(1);
		const notice = result.room - (60 + 64) / 844;
		expect(notice).toBeGreaterThan(30 / 844);
		expect(notice).toBeLessThan(50 / 844);
		expect(result.controls.mainButtons).toEqual(['Cook']);
		// A notice pinned over the tab bar covers no room the bar has not.
		const doubled = await measure(
			SCREEN.replace(
				'.notice {',
				'.notice { position: fixed; bottom: 0; left: 0; right: 0; height: 40px;',
			),
			{ values: VALUES },
		);
		expect(doubled.room).toBe(Math.round(((60 + 64) / 844) * 1000) / 1000);
	});

	it('calls a plain action outside a bar unmarked, and one inside a bar not', async () => {
		const { unmarked } = await measure(SCREEN, { values: VALUES });
		expect(unmarked).toContain('Tiny');
		expect(unmarked).not.toContain('Menu');
		expect(unmarked).not.toContain('Home');
	});

	it('reports a small button by what a finger hits, so one grown to 48 is not small', async () => {
		const { tap, gaps } = await measure(SCREEN, { values: VALUES, probe: true });
		const small = tap.small.map((/** @type {{ label: string }} */ s) => s.label);
		expect(small).toContain('Tiny');
		expect(small).not.toContain('Grown');
		expect(small).not.toContain('Cook');
		// Right's layer lies over Left's, so a finger at the overlap taps Right:
		// Left keeps 12 + 24 + 4 - 12 across, and the two layers overlap.
		const left = tap.small.find((/** @type {{ label: string }} */ s) => s.label === 'Left');
		expect(left?.width).toBe(28);
		expect(small).not.toContain('Right');
		expect(gaps.overlapping).toEqual([['Left', 'Right']]);
		expect(gaps.smallest).toEqual({ px: 4, between: ['Left', 'Right'] });
	});

	it('walks a long list’s tapped areas in little processor time (#638)', async () => {
		// Chrome hit-tests the whole page for every point the walk asks, and a
		// list of boxes that each clip what they hold made every point dear:
		// the recipe list took 20 seconds, and 150 rows like these 9.6 of
		// processor time on a quiet machine. They now take 0.6, or 1.1 on a
		// machine given three times the work it can do, and the limit sits
		// between. Read off the clock, a busy machine failed this (#722). Under
		// 50 ms the walk was not in what Chrome counted.
		const row = (/** @type {number} */ i) =>
			`<li style="position: relative; overflow: hidden; height: 96px"><a href="/r/${i}" style="display: flex; height: 96px; position: relative; overflow: hidden"><span style="position: absolute; inset: 0; overflow: hidden"><span style="display: block; width: 80px; height: 80px; background: #ccc"></span></span><span style="margin-left: 96px">Recipe ${i}</span></a></li>`;
		const list = `<body style="margin: 0"><ul style="margin: 0; padding: 0; list-style: none">${Array.from({ length: 150 }, (_, i) => row(i)).join('')}</ul></body>`;
		const { tap, gaps, cpuMs } = await measure(list, { probe: true, size: [402, 874] });
		expect(cpuMs).toBeGreaterThan(50);
		expect(cpuMs).toBeLessThan(4000);
		expect(tap.small).toEqual([]);
		expect(tap.covered).toEqual([]);
		expect(gaps.overlapping).toEqual([]);
	});

	it('names what covers a control by all its words, those lying far down the page too', async () => {
		const { tap } = await measure(
			`<body style="margin: 0; height: 5000px">
			<button style="position: absolute; top: 100px; left: 100px; width: 60px; height: 60px">Hidden</button>
			<div style="position: absolute; top: 0; left: 0; width: 300px; height: 300px">
				<p style="position: absolute; top: 4000px; margin: 0">Far</p><p style="margin: 0">Near</p>
			</div>
		</body>`,
			{ probe: true },
		);
		expect(tap.covered).toEqual([{ label: 'Hidden', by: 'Far Near' }]);
	});

	it('at 360, names text cut off, boxes drawn over each other and a sideways scroll', async () => {
		const result = await measure(
			`<body style="margin: 0 16px">
			<p style="width: 100px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">A title far too long for its box</p>
			<div style="width: 80px; overflow: hidden; white-space: nowrap"><span>Clipped by its parent box</span></div>
			<p style="width: 100px">Fits</p>
			<div style="position: relative; height: 40px">
				<span>Under</span><button style="position: absolute; left: 0; top: 0">Over</button>
			</div>
			<div style="width: 400px">Wide</div>
			<nav style="position: fixed; bottom: 0; left: 0; right: 0; height: 60px; background: #fff">
				<a href="/" style="position: absolute; left: 0">Home tab</a><a href="/plan" style="position: absolute; left: 20px">Plan tab</a>
			</nav>
		</body>`,
			{ breakage: true, size: [360, 760] },
		);
		expect(result.cutOff).toEqual([
			'A title far too long for its box',
			'Clipped by its parent box',
		]);
		expect(result.overlaps).toEqual([
			['Under', 'Over'],
			['Home tab', 'Plan tab'],
		]);
		expect(result.sideways).toBe(16 + 400 - 360);
	});
});

/**
 * What ux-measure finds in a library, with the older version it opens.
 * @param {{ recipe: string, version: string } | null} olderVersion
 */
const foundWith = (olderVersion) => ({
	shortRecipe: 'b_short',
	longRecipe: 'b_long',
	shortFood: 'f_short',
	longFood: 'f_long',
	search: 'tart',
	olderVersion,
	importJob: 'j_1',
	secrets: {
		invite: '/invite/s1',
		kitchen: '/kitchen-invite/s2',
		cookbook: '/cookbook-invite/s3',
		recovery: '/recover/s4',
	},
});

describe('what ux-measure covers', () => {
	const found = foundWith({ recipe: 'b_long', version: 'v_old' });
	const rows = coverage(found);
	/** @param {(row: typeof rows[number]) => boolean} which */
	const keys = (which) =>
		new Set(rows.filter(which).map((r) => `${r.screen} ${r.size} ${r.locale}`));

	it('measures each everyday screen at the four sizes in the four languages', () => {
		const everyday = rows.filter((r) => r.group === 'everyday' && !r.breakage);
		const screens = new Set(everyday.map((r) => r.screen));
		expect([...screens].sort()).toEqual(
			[
				'home',
				'recipes',
				'search',
				'recipe-short',
				'recipe-long',
				'share',
				'plus-menu',
				'cooking',
				'shopping',
				'plan',
				'food-short',
				'food-long',
			].sort(),
		);
		expect(everyday).toHaveLength(12 * 4 * 4);
		expect(new Set(everyday.map((r) => r.size))).toEqual(
			new Set(['phone-402', 'phone-412', 'ipad-upright', 'macbook']),
		);
		expect(everyday.find((r) => r.screen === 'search')).toMatchObject({
			path: '/recipes',
			open: 'search',
			typed: 'tart',
		});
		expect(everyday.find((r) => r.screen === 'share')?.path).toBe('/recipes/b_short/share');
	});

	it('opens every size as a touch screen but the MacBook, so a phone hides what only a mouse sees', () => {
		expect(new Set(rows.filter((r) => !r.touch).map((r) => r.size))).toEqual(new Set(['macbook']));
		expect(rows.filter((r) => r.size === 'macbook').every((r) => !r.touch)).toBe(true);
	});

	it('photographs in English and French only', () => {
		expect(new Set(rows.filter((r) => r.picture).map((r) => r.locale))).toEqual(
			new Set(['en', 'fr']),
		);
		expect(rows.filter((r) => !r.picture).every((r) => !['en', 'fr'].includes(r.locale))).toBe(
			true,
		);
	});

	it('measures Settings and the operator pages at the two phones in English, and every page but /tokens', () => {
		const settings = rows.filter((r) => r.group === 'settings' && !r.breakage);
		expect(new Set(settings.map((r) => r.size))).toEqual(new Set(['phone-402', 'phone-412']));
		expect(new Set(settings.map((r) => r.locale))).toEqual(new Set(['en']));
		const paths = new Set(rows.map((r) => r.path));
		for (const route of [
			'/imports/from/mealie',
			'/recipes/b_long/versions/v_old',
			'/imports/j_1',
			'/settings',
			'/settings/account',
			'/settings/tags',
			'/operator',
			'/foods',
			'/about',
		]) {
			expect(paths).toContain(route);
		}
		expect(paths).not.toContain('/tokens');
	});

	it('opens the four secret-link pages signed out, on the empty instance', () => {
		const secret = rows.filter((r) => r.group === 'secret' && !r.breakage);
		expect(new Set(secret.map((r) => r.path))).toEqual(new Set(Object.values(found.secrets)));
		expect(secret.every((r) => r.instance === 'empty' && r.signedOut)).toBe(true);
	});

	it('checks every screen for breakage at 360 px in English and French', () => {
		const measured = keys((r) => !r.breakage);
		const screens = new Set([...measured].map((k) => k.split(' ')[0]));
		const broken = rows.filter((r) => r.breakage);
		expect(broken.every((r) => r.size === 'narrowest')).toBe(true);
		for (const screen of screens) {
			for (const locale of ['en', 'fr']) {
				expect(broken.some((r) => r.screen === screen && r.locale === locale)).toBe(true);
			}
		}
	});

	it('leaves the nine sizes just screens photographs as they were', () => {
		expect(Object.keys(SIZES)).toHaveLength(9);
		expect(SIZES.phone).toEqual([390, 844]);
	});
});

describe('the older version ux-measure opens', () => {
	/**
	 * @param {string} id
	 * @param {number} size
	 * @param {string[]} versions oldest first, the last the newest
	 */
	const recipe = (id, size, versions) => ({
		id,
		size,
		head_version_id: versions.at(-1) ?? '',
		versions: versions.map((version_id, i) => ({ version_id, sequence: i + 1 })),
	});

	it("is not its recipe's newest, when the longest recipe holds one Version and another holds two", () => {
		const library = [
			recipe('b_long', 30, ['v_only']),
			recipe('b_short', 5, ['v_first', 'v_second']),
		];
		expect(olderVersionIn(library)).toEqual({ recipe: 'b_short', version: 'v_first' });
	});

	it('comes from the longest recipe that has more than one Version, its first', () => {
		const library = [
			recipe('b_mid', 12, ['v_m1', 'v_m2']),
			recipe('b_long', 30, ['v_l1', 'v_l2', 'v_l3']),
			recipe('b_short', 5, ['v_s1', 'v_s2']),
		];
		expect(olderVersionIn(library)).toEqual({ recipe: 'b_long', version: 'v_l1' });
	});

	it('is the same on every run when two recipes are as long, the lower id', () => {
		const library = [recipe('b_b', 10, ['v_b1', 'v_b2']), recipe('b_a', 10, ['v_a1', 'v_a2'])];
		expect(olderVersionIn(library)).toEqual({ recipe: 'b_a', version: 'v_a1' });
	});

	it('is none when every recipe holds one Version, and then no row and one fault say so', () => {
		const library = [recipe('b_long', 30, ['v_l']), recipe('b_short', 5, ['v_s'])];
		expect(olderVersionIn(library)).toBeNull();
		const found = foundWith(null);
		const rows = coverage(found);
		expect(rows.some((r) => r.screen === 'recipe-version')).toBe(false);
		expect(rows.some((r) => r.path.includes('/versions/'))).toBe(false);
		const faults = missingPages(found);
		expect(faults).toHaveLength(1);
		expect(faults[0]).toMatch(/recipe-version/);
		expect(faults[0]).toMatch(/one Version/);
	});

	it("opens the chosen recipe's own page for that Version, whichever recipe it is", () => {
		const found = foundWith({ recipe: 'b_short', version: 'v_first' });
		const version = coverage(found).filter((r) => r.screen === 'recipe-version');
		expect(version.length).toBeGreaterThan(0);
		expect(new Set(version.map((r) => r.path))).toEqual(
			new Set(['/recipes/b_short/versions/v_first']),
		);
		expect(missingPages(found)).toEqual([]);
	});
});

describe('the screens a ux-measure run is named (#684)', () => {
	const found = foundWith({ recipe: 'b_long', version: 'v_old' });
	const binary = ['--binary', '/bin/kamosu'];

	it('knows every screen a full run measures before any library is open', () => {
		expect(screenNames()).toEqual([...new Set(coverage(found).map((r) => r.screen))]);
	});

	it('measures with no names exactly what a full run always measured', () => {
		expect(rowsFor(found, readArgs([...binary, '.dev/x']))).toEqual({
			rows: coverage(found),
			faults: [],
		});
	});

	it('measures a named screen alone, at every size and in every language a full run gives it', () => {
		const { rows, faults } = rowsFor(found, readArgs([...binary, '.dev/x', 'plan', 'settings']));
		expect(new Set(rows.map((r) => r.screen))).toEqual(new Set(['plan', 'settings']));
		expect(rows).toEqual(coverage(found).filter((r) => ['plan', 'settings'].includes(r.screen)));
		expect(faults).toEqual([]);
	});

	it('refuses an unknown name and lists every screen it could have been, one to a line', () => {
		expect(() => readArgs([...binary, '.dev/x', 'plan', 'planning'])).toThrow(ToolError);
		/** @type {string} */
		let message = '';
		try {
			readArgs([...binary, '.dev/x', 'planning']);
		} catch (error) {
			message = /** @type {Error} */ (error).message;
		}
		const [first, ...listed] = message.split('\n');
		expect(first).toMatch(/planning/);
		expect(listed).toEqual(screenNames());
	});

	it('refuses a flag it does not know, so a misspelt --everyday starts no full run', () => {
		expect(() => readArgs([...binary, '.dev/x', '--everday'])).toThrow(/--everday/);
	});

	it('refuses names beside --everyday, which already chooses the screens', () => {
		expect(() => readArgs([...binary, '.dev/x', 'plan', '--everyday'])).toThrow(ToolError);
	});

	it('reads the folder, the binary and --everyday as before', () => {
		expect(readArgs(['--binary', '/bin/kamosu', '.dev/x', '--everyday'])).toEqual({
			folder: '.dev/x',
			binary: '/bin/kamosu',
			everydayOnly: true,
			names: [],
			checkOnly: false,
		});
		expect(readArgs([...binary, '--check-only', '.dev/x', 'plan'])).toMatchObject({
			checkOnly: true,
			names: ['plan'],
		});
		expect(() => readArgs(['.dev/x'])).toThrow(/usage/);
	});

	it('says a named screen the library holds no page for was not measured', () => {
		const bare = foundWith(null);
		const { rows, faults } = rowsFor(bare, readArgs([...binary, '.dev/x', 'recipe-version']));
		expect(rows).toEqual([]);
		expect(faults).toEqual(missingPages(bare));
	});

	it('leaves the missing older version out of a named run that did not ask for it', () => {
		expect(rowsFor(foundWith(null), readArgs([...binary, '.dev/x', 'plan'])).faults).toEqual([]);
	});

	it('says a named import page was not measured when the library holds no import', () => {
		const noImport = { ...found, importJob: null };
		const { rows, faults } = rowsFor(
			noImport,
			readArgs([...binary, '.dev/x', 'import-job', 'plan']),
		);
		expect(new Set(rows.map((r) => r.screen))).toEqual(new Set(['plan']));
		expect(faults).toHaveLength(1);
		expect(faults[0]).toMatch(/^import-job: not measured/);
	});

	it('opens the cooking and share screens first however few screens are named, as a full run does', () => {
		expect(routesThatChange(found, 'library')).toEqual(['/recipes/b_short/share', '/cook/b_short']);
		expect(routesThatChange(found, 'empty')).toEqual([]);
	});
});

describe('the dev database ux-measure watches', () => {
	it('sees a changed row, and not the last-used stamps the dev server writes by itself', () => {
		const file = path.join(tmp, 'watched.db');
		const db = new DatabaseSync(file);
		db.exec(
			"CREATE TABLE sessions (id TEXT, name TEXT, last_used_at TEXT); INSERT INTO sessions VALUES ('s1', 'phone', '1')",
		);
		const first = tableFingerprints(file);
		db.exec("UPDATE sessions SET last_used_at = '2'");
		expect(tableFingerprints(file)).toEqual(first);
		db.exec("UPDATE sessions SET name = 'laptop'");
		expect(tableFingerprints(file)).not.toEqual(first);
		db.close();
	});
});

describe('the table ux-measure writes', () => {
	it('gives a measured row its counts and a 360 row its breakage, each blank where it was not counted', () => {
		const row = {
			screen: 'home',
			path: '/',
			instance: 'library',
			size: 'phone-402',
			locale: 'en',
			breakage: false,
		};
		const measures = {
			words: {
				interfaceFirst: 12,
				interfacePage: 40,
				contentFirst: 3,
				contentPage: 9,
				explanationsFirst: [],
				explanationsPage: ['A b c d e f.'],
				long: [],
			},
			room: 0.19,
			controls: { first: 14, mainButtons: ['Cook'] },
			unmarked: [],
			tap: { small: [], cutShort: [], covered: [], inSentence: [] },
			gaps: { overlapping: [], smallest: { px: 8, between: ['a', 'b'] } },
			type: { sizes: [14, 16, 26], colours: ['1,2,3,1'] },
			length: { screenfuls: 2.5, mainActionAt: 0.4 },
			notices: 0,
		};
		const table = tableOf([
			{ ...row, measures, picture: 'pictures/en/home.phone-402.png' },
			{
				...row,
				size: 'narrowest',
				breakage: true,
				broken: { cutOff: ['Long'], overlaps: [], sideways: 0 },
			},
		]).split('\n');
		const header = table[0].split(',');
		const cells = (/** @type {string} */ line) =>
			Object.fromEntries(line.split(',').map((v, i) => [header[i], v]));
		expect(cells(table[1])).toMatchObject({
			interface_words_first: '12',
			room_percent: '19',
			main_buttons_first: '1',
			text_cut_off: '',
		});
		expect(cells(table[2])).toMatchObject({
			interface_words_first: '',
			text_cut_off: '1',
			sideways_px: '0',
		});
	});
});

describe('the hand-over command', () => {
	/** A folder outside the repo holding the command and two tasks' pictures, and nothing else. */
	function evaluatorFolder() {
		const pictures = fill('walk', { 'a1.png': 'A1', 'a2.png': 'A2', 'b1.png': 'B1' });
		const folder = path.join(tmp, 'evaluator');
		writeHandover(folder, [
			{
				id: 'plan',
				goal: 'Plan this recipe for Thursday.',
				pictures: [path.join(pictures, 'a1.png'), path.join(pictures, 'a2.png')],
			},
			{ id: 'share', goal: 'Share this recipe.', pictures: [path.join(pictures, 'b1.png')] },
		]);
		fs.rmSync(pictures, { recursive: true });
		return folder;
	}

	/**
	 * Run the command as an evaluator does, in its own folder, with nothing of the repo around it.
	 * @param {string} folder
	 * @param {string[]} args
	 */
	function walk(folder, args) {
		try {
			return {
				code: 0,
				out: execFileSync('node', ['walk.mjs', ...args], { cwd: folder, encoding: 'utf8' }),
			};
		} catch (error) {
			const failed = /** @type {{ status: number, stdout: string, stderr: string }} */ (error);
			return { code: failed.status, out: failed.stdout + failed.stderr };
		}
	}

	it('names the tasks and their goals, and lists no picture before one is asked for', () => {
		const folder = evaluatorFolder();
		const { code, out } = walk(folder, []);
		expect(code).toBe(0);
		expect(out).toContain('plan');
		expect(out).toContain('Plan this recipe for Thursday.');
		expect(out).toContain('Share this recipe.');
		const listed = fs.readdirSync(folder, { recursive: true }).map(String);
		expect(listed.filter((name) => name.endsWith('.png'))).toEqual([]);
	});

	it('gives one picture at a time, and the next only once the last has a guess', () => {
		const folder = evaluatorFolder();
		const first = walk(folder, ['next', 'plan']);
		expect(first.code).toBe(0);
		expect(first.out).toContain('Plan this recipe for Thursday.');
		const shown = /(\S+\.png)/.exec(first.out)?.[1] ?? '';
		expect(fs.readFileSync(path.join(folder, shown), 'utf8')).toBe('A1');
		expect(
			fs
				.readdirSync(folder, { recursive: true })
				.map(String)
				.filter((n) => n.endsWith('.png')),
		).toHaveLength(1);

		const early = walk(folder, ['next', 'plan']);
		expect(early.code).not.toBe(0);
		expect(early.out).toMatch(/guess/);

		expect(walk(folder, ['guess', 'plan', '--tap', 'Plan', '--why', 'it says plan']).code).toBe(0);
		const second = walk(folder, ['next', 'plan']);
		expect(second.code).toBe(0);
		const next = /(\S+\.png)/.exec(second.out)?.[1] ?? '';
		expect(fs.readFileSync(path.join(folder, next), 'utf8')).toBe('A2');
	});

	it('keeps every guess in order in one file, and says when a task has no pictures left', () => {
		const folder = evaluatorFolder();
		walk(folder, ['next', 'share']);
		walk(folder, ['guess', 'share', '--tap', 'Done', '--why', 'it is shared', '--unclear', 'no']);
		walk(folder, ['next', 'plan']);
		walk(folder, ['guess', 'plan', '--tap', 'Plan', '--why', 'the word']);
		walk(folder, ['next', 'plan']);
		walk(folder, ['guess', 'plan', '--tap', 'Thursday', '--why', 'the day asked']);

		const over = walk(folder, ['next', 'plan']);
		expect(over.code).toBe(0);
		expect(over.out).toMatch(/no more pictures/i);

		const kept = fs
			.readFileSync(path.join(folder, 'guesses.jsonl'), 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line));
		expect(kept.map((g) => [g.task, g.picture, g.tap])).toEqual([
			['share', 1, 'Done'],
			['plan', 1, 'Plan'],
			['plan', 2, 'Thursday'],
		]);
		expect(kept[0]).toMatchObject({ why: 'it is shared', unclear: 'no' });
	});

	it('refuses a guess with no picture shown, or with nothing to say what it would tap', () => {
		const folder = evaluatorFolder();
		expect(walk(folder, ['guess', 'plan', '--tap', 'Plan', '--why', 'x']).code).not.toBe(0);
		walk(folder, ['next', 'plan']);
		expect(walk(folder, ['guess', 'plan', '--why', 'x']).code).not.toBe(0);
		expect(walk(folder, ['next', 'nothing']).code).not.toBe(0);
	});
});

describe('the tasks ux-walk records', () => {
	it('declares every task of the audit, everyday first, with no fault', () => {
		expect(faultsOf(TASKS)).toEqual([]);
		expect(TASKS.map((t) => t.id)).toEqual([
			'find-search',
			'find-browse',
			'find-tag',
			'read',
			'share',
			'cook',
			'shopping',
			'plan',
			'link',
			'language',
			'invite',
			'old-version',
		]);
		const occasional = TASKS.map((t) => Boolean(t.occasional));
		expect(occasional.indexOf(true)).toBe(occasional.lastIndexOf(false) + 1);
	});

	it('refuses a step named by a selector, a step that both taps and types, and a task with no goal', () => {
		const faults = faultsOf([
			{ id: 'a', goal: 'Do it.', start: '/', finish: 'Done', steps: [{ tap: '#save' }] },
			{ id: 'b', goal: 'Do it.', start: '/', finish: 'Done', steps: [{ tap: 'Save', type: 'x' }] },
			{
				id: 'c',
				goal: '',
				start: 'home',
				finish: 'Done',
				steps: [{ type: 'x', into: 'button.go' }],
			},
			{ id: 'a', goal: 'Again.', start: { recipe: 'Tart' }, finish: 'Done', steps: [] },
		]);
		expect(faults).toEqual([
			'a, step 1: "#save" is a selector, not words',
			'b, step 1: a step taps one control or types into one field',
			'c: it has no goal',
			'c: its start is neither a path nor a recipe',
			'c, step 1: "button.go" is a selector, not words',
			'a: declared twice',
			'a: it has no steps',
		]);
	});
});

describe('the Depth table', () => {
	it('counts each task’s taps, typing, scrolls and screens, and says how each control was reached', () => {
		const table = depthTable([
			{
				id: 'plan',
				taken: [
					{ picture: '01.png', screen: '/r', does: 'scroll', control: 'Plan this' },
					{ picture: '02.png', screen: '/r', does: 'tap', control: 'Plan this', reached: 'scroll' },
					{ picture: '03.png', screen: '/r', does: 'tap', control: 'Tomorrow', reached: 'menu' },
					{
						picture: '04.png',
						screen: '/plan',
						does: 'type',
						control: 'Words',
						typed: 'x',
						reached: 'visible',
					},
					{ picture: '05.png', screen: '/r', does: 'finish' },
				],
			},
		]).split('\n');
		expect(table[0]).toBe('task,taps,typed,scrolls,screens,screens_passed,steps');
		expect(table[1]).toBe(
			'plan,2,1,1,3,/r > /plan > /r,1 Plan this (scroll); 2 Tomorrow (menu); 3 Words (visible)',
		);
	});
});

// A real Chrome against a page served here, as `a screen photographed` does.
describe('a task walked', () => {
	/** @type {import('playwright').Browser} */
	let browser;
	/** @type {import('node:http').Server} */
	let site;
	let origin = '';

	// A button below the fold that opens a panel after a moment, a choice in
	// it, and a message once chosen.
	const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
		<body style="margin:0;font:16px sans-serif">
		<div style="height:1200px">Top</div>
		<button id="open" style="height:48px">Plan this</button>
		<div id="panel" role="dialog" hidden style="position:fixed;inset:auto 0 0 0;background:#eee;padding:16px">
			<button id="tomorrow">Tomorrow · Friday</button>
		</div>
		<p id="said"></p>
		<script>
			document.getElementById('open').onclick = () =>
				setTimeout(() => { document.getElementById('panel').hidden = false; }, 300);
			document.getElementById('tomorrow').onclick = () => {
				document.getElementById('panel').hidden = true;
				document.getElementById('said').textContent = 'Planned for Friday';
			};
		</script>`;

	// A button inside the window but under a bar fixed to its foot, as the
	// tab bar is on the phone.
	const COVERED = `<!doctype html><meta charset="utf-8">
		<body style="margin:0;font:16px sans-serif">
		<div style="height:820px">Top</div>
		<button style="height:48px;display:block">Save</button>
		<div style="height:1200px"></div>
		<nav style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#123">Tabs</nav>
		<p>Saved</p>`;

	beforeAll(async () => {
		site = http.createServer((request, response) => {
			response.setHeader('content-type', 'text/html');
			response.end(request.url === '/covered' ? COVERED : PAGE);
		});
		await new Promise((done) => site.listen(0, '127.0.0.1', () => done(undefined)));
		const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
		origin = `http://127.0.0.1:${port}`;
		browser = await openBrowser({ env: fs.existsSync(path.join(ROOT, '.env')) ? devEnv() : {} });
	});
	afterAll(async () => {
		await browser?.close();
		site?.close();
	});

	/** @param {import('./ux-walk.mjs').Task & { start: string }} task */
	async function walked(task) {
		const page = await (
			await browser.newContext({
				viewport: { width: AUDIT_PHONES['phone-402'][0], height: AUDIT_PHONES['phone-402'][1] },
			})
		).newPage();
		try {
			return await walkTask(page, origin, task, path.join(tmp, task.id), { limit: 2000 });
		} finally {
			await page.context().close();
		}
	}

	it('takes a picture before each step and one at the finish line, the panel caught open', async () => {
		const taken = await walked({
			id: 'plan',
			goal: 'Plan it for tomorrow.',
			start: '/',
			steps: [
				{ tap: 'Plan this', opens: true },
				{ tap: 'Tomorrow', partial: true },
			],
			finish: 'Planned for',
		});
		expect(taken.map((t) => [t.picture, t.does, t.control, t.reached])).toEqual([
			['01.png', 'scroll', 'Plan this', undefined],
			['02.png', 'tap', 'Plan this', 'scroll'],
			['03.png', 'tap', 'Tomorrow', 'menu'],
			['04.png', 'finish', undefined, undefined],
		]);
		const folder = path.join(tmp, 'plan');
		expect(fs.readdirSync(folder).sort()).toEqual(['01.png', '02.png', '03.png', '04.png']);
		// The panel covers the foot of the screen in 03 alone.
		const [scrolled, open, done] = ['02.png', '03.png', '04.png'].map((f) =>
			fs.readFileSync(path.join(folder, f)),
		);
		expect(open.equals(scrolled)).toBe(false);
		expect(open.equals(done)).toBe(false);
	});

	it('stops on a control that is not there, naming the task and the step, with a picture', async () => {
		const walking = walked({
			id: 'gone',
			goal: 'Plan it.',
			start: '/',
			steps: [{ tap: 'Plan this' }, { tap: 'Next week' }],
			finish: 'Planned for',
		});
		await expect(walking).rejects.toThrow(Stopped);
		await expect(walking).rejects.toThrow(/gone, step 2: there is no control "Next week"/);
		expect(fs.existsSync(path.join(tmp, 'gone', 'stopped.png'))).toBe(true);
		expect(fs.readFileSync(path.join(tmp, 'gone', 'stopped.aria.txt'), 'utf8')).toContain(
			'Tomorrow · Friday',
		);
	});

	it('counts a control under a bar fixed to the foot of the screen as one scrolled to', async () => {
		const taken = await walked({
			id: 'covered',
			goal: 'Save it.',
			start: '/covered',
			steps: [{ tap: 'Save' }],
			finish: 'Saved',
		});
		expect(taken.map((t) => [t.does, t.reached])).toEqual([
			['scroll', undefined],
			['tap', 'scroll'],
			['finish', undefined],
		]);
	});

	it('stops on a finish line the screen does not show', async () => {
		await expect(
			walked({
				id: 'short',
				goal: 'Plan it.',
				start: '/',
				steps: [{ tap: 'Plan this' }],
				finish: 'Planned for',
			}),
		).rejects.toThrow(/short, its finish line: the screen does not show "Planned for"/);
	});
});

describe('the pictures docs-pictures takes (#792)', () => {
	/** @param {Partial<import('./take-pictures.mjs').Picture>} change */
	const one = (change = {}) => ({
		file: 'docs/readme/home.png',
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: '/',
		steps: [],
		shows: 'Home',
		...change,
	});

	it('declares the README’s six and the cook guide’s with no fault, every phone at 390 × 844', () => {
		expect(pictureFaults(PICTURES)).toEqual([]);
		expect(PICTURES.map(nameOf)).toEqual([
			'readme/wide-recipe',
			'readme/wide-cooking',
			'readme/home-shelves',
			'readme/history',
			'readme/cooking',
			'readme/cooked-changed',
			'en/pictures/cook-a-recipe/recipes',
			'en/pictures/cook-a-recipe/recipe',
			'en/pictures/cook-a-recipe/amounts',
			'en/pictures/cook-a-recipe/settings',
			'en/pictures/cook-a-recipe/measures',
			'en/pictures/cook-a-recipe/how-much',
			'en/pictures/cook-a-recipe/first-step',
			'en/pictures/cook-a-recipe/more',
			'en/pictures/cook-a-recipe/cooked',
			'en/pictures/your-first-day/tour',
			'en/pictures/your-first-day/join',
			'en/pictures/your-first-day/keep-on-phone',
			'en/pictures/your-first-day/log-in',
			'en/pictures/your-first-day/help',
			'en/pictures/add-a-recipe/add',
			'en/pictures/add-a-recipe/web-page',
			'en/pictures/add-a-recipe/send-photo',
			'en/pictures/add-a-recipe/paste',
			'en/pictures/add-a-recipe/video',
			'en/pictures/add-a-recipe/report',
			'en/pictures/add-a-recipe/sent',
			'en/pictures/add-a-recipe/write',
			'en/pictures/add-a-recipe/new-recipe',
			'en/pictures/add-a-recipe/editing',
			'en/pictures/add-a-recipe/save',
			'en/pictures/add-a-recipe/save-from-phone',
			'en/pictures/record-how-it-went/note-a-change',
			'en/pictures/record-how-it-went/diary',
			'en/pictures/record-how-it-went/cooking',
			'en/pictures/record-how-it-went/use-photo',
			'en/pictures/record-how-it-went/keep',
			'en/pictures/versions-and-history/more',
			'en/pictures/versions-and-history/editing',
			'en/pictures/versions-and-history/save',
			'en/pictures/versions-and-history/changed-meanwhile',
			'en/pictures/versions-and-history/history',
			'en/pictures/versions-and-history/older',
			'en/pictures/versions-and-history/put-back',
			'en/pictures/versions-and-history/variation',
			'en/pictures/versions-and-history/two-versions',
			'en/pictures/versions-and-history/translate',
			'en/pictures/kitchens-and-cookbooks/kitchens',
			'en/pictures/kitchens-and-cookbooks/kitchen-invite-link',
			'en/pictures/kitchens-and-cookbooks/join-kitchen',
			'en/pictures/kitchens-and-cookbooks/change-kitchen',
			'en/pictures/kitchens-and-cookbooks/start-kitchen',
			'en/pictures/kitchens-and-cookbooks/leave-kitchen',
			'en/pictures/kitchens-and-cookbooks/cookbook',
			'en/pictures/kitchens-and-cookbooks/join-cookbook',
			'en/pictures/kitchens-and-cookbooks/cookbook-invite-link',
			'en/pictures/kitchens-and-cookbooks/leave-cookbook',
			'en/pictures/plan-the-week/plan',
			'en/pictures/plan-the-week/plan-recipe',
			'en/pictures/plan-the-week/add-to-day',
			'en/pictures/plan-the-week/choose-recipe',
			'en/pictures/plan-the-week/change',
			'en/pictures/plan-the-week/move',
			'en/pictures/plan-the-week/send',
			'en/pictures/plan-the-week/calendar',
			'en/pictures/plan-the-week/calendar-link',
			'en/pictures/the-shopping-list/added',
			'en/pictures/the-shopping-list/list',
			'en/pictures/the-shopping-list/how-much',
			'en/pictures/the-shopping-list/halves',
			'en/pictures/the-shopping-list/own',
			'en/pictures/the-shopping-list/copied',
			'en/pictures/search-and-tags/search',
			'en/pictures/search-and-tags/filter-tags',
			'en/pictures/search-and-tags/filter-cookbooks',
			'en/pictures/search-and-tags/filter-cooked',
			'en/pictures/search-and-tags/add-tag',
			'en/pictures/search-and-tags/tags',
			'en/pictures/search-and-tags/tag',
			'en/pictures/share-a-recipe/share',
			'en/pictures/share-a-recipe/before',
			'en/pictures/share-a-recipe/link',
			'en/pictures/share-a-recipe/shared-page',
			'en/pictures/share-a-recipe/end',
			'en/pictures/your-account/settings',
			'en/pictures/your-account/name',
			'en/pictures/your-account/password',
			'en/pictures/your-account/history',
			'en/pictures/your-account/sign-out',
			'en/pictures/using-it-offline/device',
		]);
		for (const picture of PICTURES.filter((p) => !nameOf(p).startsWith('readme/wide'))) {
			expect(SIZES[/** @type {keyof typeof SIZES} */ (picture.size)]).toEqual([390, 844]);
		}
	});

	it('names each picture by its file under docs/ or the site’s pages, without the ending', () => {
		expect(nameOf(one({ file: 'docs/site/plan/week.png' }))).toBe('site/plan/week');
		expect(nameOf(one({ file: 'site/src/content/docs/en/pictures/plan/week.png' }))).toBe(
			'en/pictures/plan/week',
		);
		expect(
			pictureFaults([one({ file: 'site/src/content/docs/en/pictures/plan/week.png' })]),
		).toEqual([]);
	});

	it('refuses a file outside docs/ and the site’s pages, an unknown size, Language or cook, and a name declared twice', () => {
		const faults = pictureFaults([
			one({ file: 'README.png' }),
			one({ file: 'docs/../x.png' }),
			one({ file: 'site/src/pictures/x.png' }),
			one({ file: 'docs/a.png', size: 'watch' }),
			one({ file: 'docs/b.png', language: 'de' }),
			one({ file: 'docs/c.png', as: 'Stéphane' }),
			one({ file: 'docs/d.png', start: 'home' }),
			one({ file: 'docs/e.png', shows: '' }),
			one({ file: 'docs/f.png', steps: [{ tap: '#save' }, { scroll: '' }] }),
			one({ file: 'docs/f.png' }),
		]);
		expect(faults).toEqual([
			"README.png: its file is not a .png under docs/ or the site's pages",
			"docs/../x.png: its file is not a .png under docs/ or the site's pages",
			"site/src/pictures/x.png: its file is not a .png under docs/ or the site's pages",
			'a: there is no size "watch" in ui/tools/sizes.mjs',
			'b: the interface speaks no Language "de"',
			'c: the Sample Library has no cook "Stéphane"',
			"d: its start is none of a path, a recipe, an Invite or a recipe's Share Link",
			'e: it names no words its screen shows',
			'f, step 1: "#save" is a selector, not words',
			'f, step 2: it names nothing to scroll to',
			'f: declared twice',
		]);
	});

	it('takes a picture signed out, at an Invite or a Share Link another cook makes, and chooses a file of the Sample Library (#799)', () => {
		expect(
			pictureFaults([
				one({ file: 'docs/g.png', signedOut: true, start: { invite: 'account', from: 'Camille' } }),
				one({
					file: 'docs/g2.png',
					as: 'Lucía',
					start: { invite: 'kitchen', from: 'Camille', kitchen: 'Family' },
				}),
				one({ file: 'docs/g3.png', as: 'Mum', start: { invite: 'cookbook', from: 'Camille' } }),
				one({
					file: 'docs/g4.png',
					signedOut: true,
					start: { shared: 'Tarte Tatin', from: 'Camille' },
				}),
				one({ file: 'docs/g5.png', keepsCopy: true, steps: [{ tap: 'Fetch it now' }] }),
				one({
					file: 'docs/h.png',
					steps: [
						{
							tap: 'From a photo of a page',
							partial: true,
							choose: 'sample-library/originals/orange-cake-card.jpg',
						},
					],
				}),
			]),
		).toEqual([]);
		expect(
			pictureFaults([
				one({ file: 'docs/i.png', signedOut: /** @type {any} */ ('yes') }),
				one({
					file: 'docs/m.png',
					start: /** @type {any} */ ({ invite: 'party', from: 'Camille' }),
				}),
				one({ file: 'docs/n.png', start: { invite: 'account', from: 'Stéphane' } }),
				one({
					file: 'docs/o.png',
					start: /** @type {any} */ ({ invite: 'kitchen', from: 'Camille' }),
				}),
				one({ file: 'docs/p.png', start: { shared: 'Tarte Tatin', from: 'Inès' } }),
				one({ file: 'docs/q.png', start: { shared: ' ', from: 'Camille' } }),
				one({ file: 'docs/r.png', keepsCopy: /** @type {any} */ (1) }),
				one({
					file: 'docs/s.png',
					start: /** @type {any} */ ({ invite: 'kitchen', from: 'Camille', kitchen: 3 }),
				}),
				one({ file: 'docs/t.png', start: { invite: 'account', from: 'Lucía' } }),
				one({ file: 'docs/u.png', start: '/recipes', steps: [{ elsewhere: { note: 'x' } }] }),
				one({ file: 'docs/j.png', steps: [{ tap: 'Pick', choose: '.env' }] }),
				one({ file: 'docs/k.png', steps: [{ tap: 'Pick', choose: 'sample-library/none.jpg' }] }),
				one({
					file: 'docs/l.png',
					steps: [{ type: 'x', into: 'Name', choose: 'sample-library/story.json' }],
				}),
			]),
		).toEqual([
			'i: signedOut is true or false',
			"m: its start is none of a path, a recipe, an Invite or a recipe's Share Link",
			'n: the Sample Library has no cook "Stéphane" to make its invite',
			'o: a Kitchen invite names its Kitchen',
			'p: the Sample Library has no cook "Inès" to share its recipe',
			"q: its start is none of a path, a recipe, an Invite or a recipe's Share Link",
			'r: keepsCopy is true or false',
			's: a Kitchen invite names its Kitchen',
			't: only Camille, the Operator, makes an Invite that makes an account',
			'u, step 1: only a recipe is changed elsewhere',
			'j, step 1: it chooses ".env", which is not a file under sample-library/',
			'k, step 1: it chooses "sample-library/none.jpg", which is not a file under sample-library/',
			'l, step 1: only a tap chooses a file',
		]);
	});

	it('takes every picture unless some are named, and refuses a name it does not know', () => {
		const list = [one(), one({ file: 'docs/readme/plan.png' })];
		expect(chosen(list, [])).toEqual(list);
		expect(chosen(list, ['readme/plan'])).toEqual([list[1]]);
		expect(() => chosen(list, ['readme/plna'])).toThrow(
			/there is no picture readme\/plna; the pictures are readme\/home, readme\/plan/,
		);
	});
});

describe('the clock docs-pictures fixes (#792)', () => {
	it('starts an instance’s clock at the list’s moment and lets it tick, in UTC', () => {
		expect(CLOCK).toMatch(/^\d{4}-\d\d-\d\dT12:00:00Z$/);
		const env = clockEnv('2026-06-17T12:00:00Z', '/lib/libfaketimeMT.so.1');
		expect(env).toEqual({
			LD_PRELOAD: '/lib/libfaketimeMT.so.1',
			FAKETIME: '@2026-06-17 12:00:00',
			FAKETIME_DONT_FAKE_MONOTONIC: '1',
			TZ: 'UTC',
		});
	});

	it('names the package to install when libfaketime is not there', () => {
		expect(() => faketimeLibrary([path.join(tmp, 'nowhere.so')])).toThrow(
			/libfaketime is not installed/,
		);
		const there = fill('lib', { 'libfaketimeMT.so.1': '' });
		expect(
			faketimeLibrary([path.join(tmp, 'nowhere.so'), path.join(there, 'libfaketimeMT.so.1')]),
		).toBe(path.join(there, 'libfaketimeMT.so.1'));
	});

	// A machine without libfaketime cannot take the pictures either, and says
	// so as a skipped test rather than a pass.
	const installed = (() => {
		try {
			return faketimeLibrary();
		} catch {
			return '';
		}
	})();
	it.skipIf(!installed)('moves the clock of a program it starts, and of SQLite', () => {
		const library = installed;
		const env = { ...process.env, ...clockEnv('2026-06-17T12:00:00Z', library) };
		expect(execFileSync('date', ['-u', '+%F'], { env, encoding: 'utf8' }).trim()).toBe(
			'2026-06-17',
		);
		const sqlite = execFileSync('sqlite3', [':memory:', "SELECT date('now')"], {
			env,
			encoding: 'utf8',
		});
		expect(sqlite.trim()).toBe('2026-06-17');
	});
});

describe('the pictures that differ from what is committed (#792)', () => {
	it('names a picture changed and one never committed, and passes over one unchanged', () => {
		const repo = fill('repo', { 'docs/a.png': 'one', 'docs/b.png': 'two' });
		const git = (/** @type {string[]} */ ...args) =>
			execFileSync('git', ['-C', repo, ...args], {
				env: {
					...process.env,
					GIT_AUTHOR_NAME: 't',
					GIT_AUTHOR_EMAIL: 't@example.com',
					GIT_COMMITTER_NAME: 't',
					GIT_COMMITTER_EMAIL: 't@example.com',
				},
			});
		git('init', '-q');
		git('add', '.');
		git('commit', '-q', '-m', 'pictures');
		fs.writeFileSync(path.join(repo, 'docs/b.png'), 'TWO');
		fs.writeFileSync(path.join(repo, 'docs/c.png'), 'three');
		expect(changedFiles(['docs/a.png', 'docs/b.png', 'docs/c.png'], repo)).toEqual([
			'docs/b.png: differs from the committed one',
			'docs/c.png: new, never committed',
		]);
	});
});

// A real Chrome against a page served here, as `a task walked` does.
describe('a picture taken (#792)', () => {
	/** @type {import('playwright').Browser} */
	let browser;
	/** @type {import('node:http').Server} */
	let site;
	let origin = '';

	// Today's date as the page's clock reads it, a button that shows a panel,
	// and words far below the first screen.
	const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
		<body style="margin:0;font:16px sans-serif">
		<p id="today"></p>
		<button id="open">History</button>
		<p id="said"></p>
		<button id="pick">Pick</button><input id="file" type="file" hidden>
		<p id="picked"></p>
		<div style="height:2000px"></div>
		<h2 id="far">Cooked on Sunday</h2>
		<div style="height:2000px"></div>
		<script>
			const loaded = Date.now();
			document.getElementById('today').textContent = new Date().toISOString().slice(0, 10);
			const file = document.getElementById('file');
			document.getElementById('pick').onclick = () => file.click();
			file.onchange = () => {
				document.getElementById('picked').textContent = 'Chose ' + file.files[0].name;
			};
			document.getElementById('open').onclick = () => {
				document.getElementById('said').textContent =
					'Every save is a Version' + (Date.now() > loaded ? ', the clock ticking' : '');
			};
		</script>`;

	// A screen still changing long after the limit, as Settings › This device
	// counts a library arriving over a slow instance (#817). Still for its
	// first 1.5s, so the start settles, then a step every 1.5s, longer than the
	// screen must be still to settle: the words come after 7.5s.
	const COUNTING = `<!doctype html><meta charset="utf-8"><body>
		<p id="line">Fetching your library · 0 of 4</p>
		<script>
			let done = 0;
			const line = document.getElementById('line');
			let tick;
			setTimeout(() => (tick = setInterval(() => {
				done += 1;
				line.textContent = done < 4 ? 'Fetching your library · ' + done + ' of 4' : 'Bring it up to date';
				if (done === 4) clearInterval(tick);
			}, 1500)), 1500);
		</script>`;

	// A page that keeps a copy only when the service worker already held it as
	// it loaded, as Kamosu's library does, and a worker slow to install (#817).
	const KEEPING = `<!doctype html><meta charset="utf-8"><body>
		<p id="kept"></p>
		<script>
			document.getElementById('kept').textContent = navigator.serviceWorker.controller
				? 'Fetch it now'
				: 'Nothing can be kept here';
			navigator.serviceWorker.register('/slow-worker.js');
		</script>`;
	const SLOW_WORKER = `
		self.addEventListener('install', (event) =>
			event.waitUntil(new Promise((done) => setTimeout(done, 3000))));
		self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
		self.addEventListener('fetch', () => {});`;

	beforeAll(async () => {
		site = http.createServer((request, response) => {
			if (request.url === '/slow-worker.js') {
				response.setHeader('content-type', 'text/javascript');
				return response.end(SLOW_WORKER);
			}
			response.setHeader('content-type', 'text/html');
			response.end(
				request.url === '/counting' ? COUNTING : request.url === '/keeping' ? KEEPING : PAGE,
			);
		});
		await new Promise((done) => site.listen(0, '127.0.0.1', () => done(undefined)));
		const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
		origin = `http://127.0.0.1:${port}`;
		browser = await openBrowser({ env: fs.existsSync(path.join(ROOT, '.env')) ? devEnv() : {} });
	});
	afterAll(async () => {
		await browser?.close();
		site?.close();
	});

	/** @param {Partial<import('./take-pictures.mjs').Picture>} change */
	async function taken(change) {
		const picture = {
			file: 'docs/readme/test.png',
			as: 'Camille',
			size: 'phone',
			language: 'en',
			start: '/',
			steps: [],
			shows: 'History',
			...change,
		};
		const page = await (
			await browser.newContext({ viewport: { width: 390, height: 844 } })
		).newPage();
		const file = path.join(tmp, 'out', 'test.png');
		try {
			await takePicture(page, origin, picture, file, {
				clock: '2026-06-17T12:00:00Z',
				stoppedIn: path.join(tmp, 'stopped'),
				limit: 2000,
			});
			const far = await page.evaluate(
				() => document.getElementById('far')?.getBoundingClientRect().top,
			);
			return { page: await page.evaluate(() => document.body.innerText), file, far };
		} finally {
			await page.context().close();
		}
	}

	it('writes the window as a picture of its size, the page’s clock started at the moment and ticking', async () => {
		// The cooking screen ignores a tap too soon after the last by the
		// clock, so one held still takes no tap at all.
		const { page, file } = await taken({ steps: [{ tap: 'History' }], shows: 'Every save' });
		expect(page).toContain('2026-06-17');
		expect(page).toContain('the clock ticking');
		const png = fs.readFileSync(file);
		expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844]);
	});

	it('puts the words a scroll step names at the top of the screen', async () => {
		const { far } = await taken({ steps: [{ scroll: 'Cooked on Sunday' }], shows: 'Cooked' });
		expect(far).toBeCloseTo(0, 0);
		expect((await taken({ steps: [], shows: 'History' })).far).toBeGreaterThan(844);
	});

	it('stops on a control that is not there, naming the picture and the step, with a picture', async () => {
		await expect(taken({ steps: [{ tap: 'History' }, { tap: 'Translate' }] })).rejects.toThrow(
			/readme\/test, step 2: there is no control "Translate"/,
		);
		expect(fs.existsSync(path.join(tmp, 'stopped', 'stopped.png'))).toBe(true);
		expect(fs.existsSync(path.join(tmp, 'out', 'test.png'))).toBe(false);
	});

	it('chooses the named file through the chooser a tap opens (#799)', async () => {
		const { page } = await taken({
			steps: [{ tap: 'Pick', choose: 'sample-library/originals/orange-cake-card.jpg' }],
			shows: 'Chose orange-cake-card.jpg',
		});
		expect(page).toContain('Chose orange-cake-card.jpg');
	});

	it('stops on a tap meant to choose a file that opens no chooser (#799)', async () => {
		await expect(
			taken({ steps: [{ tap: 'History', choose: 'sample-library/story.json' }] }),
		).rejects.toThrow(/readme\/test, step 1: "History" opened no file chooser/);
	});

	it('waits for the words as long as the screen keeps changing, past the limit (#817)', async () => {
		const { page } = await taken({ start: '/counting', shows: 'Bring it up to date' });
		expect(page).toContain('Bring it up to date');
	});

	it('opens a picture that keeps a copy on a page the service worker already holds (#817)', async () => {
		const { page } = await taken({ start: '/keeping', keepsCopy: true, shows: 'Fetch it now' });
		expect(page).toContain('Fetch it now');
	});

	it('stops when the screen never shows the words it names', async () => {
		await expect(taken({ shows: 'Shopping list' })).rejects.toThrow(
			/readme\/test, its screen: it does not show "Shopping list"/,
		);
	});
});

describe('what the instance mints, held still on a picture (#818)', () => {
	const hex = (/** @type {string} */ value) => ({ value, kind: /** @type {const} */ ('hex') });
	const link = (/** @type {string} */ value) => ({ value, kind: /** @type {const} */ ('link') });

	it('shows a value of the same length and letters in its place, the same for the same place', () => {
		const secret = crypto.randomBytes(32).toString('hex');
		const other = crypto.randomBytes(32).toString('hex');
		expect(shownInstead(hex(secret), 0)).toMatch(/^[0-9a-f]{64}$/);
		expect(shownInstead(hex(secret), 0)).toBe(shownInstead(hex(other), 0));
		expect(shownInstead(hex(secret), 0)).not.toBe(shownInstead(hex(secret), 1));
		expect(shownInstead(link('xbhxtq'), 0)).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/);
		// A Share Link's part that happens to read as hex is still a Share Link's.
		expect(shownInstead(link('bad2c4'), 0)).toBe(shownInstead(link('65wp5z'), 0));
	});

	it('finds a secret, a Share Link’s random part and a new recipe’s Lineage id', () => {
		const secret = 'ab'.repeat(32);
		expect(
			mintedIn('invite_to_kitchen', { ok: true, result: { invite_id: 'i_1', secret } }),
		).toEqual([hex(secret)]);
		expect(mintedIn('mint_invite', { result: { id: 'i_1', link: `/invite/${secret}` } })).toEqual([
			hex(secret),
		]);
		expect(
			mintedIn('get_share_link', {
				ok: true,
				result: { shared: true, url: 'https://demo.kamosu.example/s/tarte-tatin-xbhxtq' },
			}),
		).toEqual([link('xbhxtq')]);
		expect(mintedIn('share_recipe', { result: { url: 'https://x.example/s/k7m2xqab9c' } })).toEqual(
			[link('k7m2xqab9c')],
		);
		// A recipe's Source on some site's /s/ page is not a Share Link.
		expect(mintedIn('get_recipe', { result: { url: 'https://site.example/s/bread' } })).toEqual([]);
		expect(
			mintedIn('create_recipe', { result: { lineage_id: 'l_0123456789abcdef', branch_id: 'b_1' } }),
		).toEqual([hex('0123456789abcdef')]);
		// A recipe read is the Sample Library's, whose ids hold still already.
		expect(mintedIn('get_recipe', { result: { lineage_id: 'l_0123456789abcdef' } })).toEqual([]);
	});

	/** @type {import('playwright').Browser} */
	let browser;
	/** @type {import('node:http').Server} */
	let site;
	let origin = '';
	/** @type {string[]} */
	let heard = [];
	/** @type {string[]} */
	let sent = [];

	// A page that asks for an Invite and shows its link, and sends the secret
	// back when asked to end it, as Kamosu's Kitchens screen does.
	const PAGE = `<!doctype html><meta charset="utf-8"><body>
		<p id="link"></p><button id="end">End it</button>
		<script>
			let secret;
			fetch('/api/op/invite_to_kitchen', { method: 'POST', body: '{}' })
				.then((response) => response.json())
				.then((answer) => {
					secret = answer.result.secret;
					document.getElementById('link').textContent = answer.result.url;
				});
			document.getElementById('end').onclick = () =>
				fetch('/api/op/cancel_kitchen_invite', {
					method: 'POST',
					body: JSON.stringify({ secret }),
				});
		</script>`;

	beforeAll(async () => {
		site = http.createServer((request, response) => {
			if (!request.url?.startsWith('/api/op/')) {
				response.setHeader('content-type', 'text/html');
				return response.end(PAGE);
			}
			let body = '';
			request.on('data', (chunk) => (body += chunk));
			request.on('end', () => {
				heard.push(body);
				const secret = crypto.randomBytes(32).toString('hex');
				sent.push(secret);
				response.setHeader('content-type', 'application/json');
				response.end(
					JSON.stringify({
						ok: true,
						result: { secret, url: `https://demo.kamosu.example/kitchen-invite/${secret}` },
					}),
				);
			});
		});
		await new Promise((done) => site.listen(0, '127.0.0.1', () => done(undefined)));
		const { port } = /** @type {import('node:net').AddressInfo} */ (site.address());
		origin = `http://127.0.0.1:${port}`;
		browser = await openBrowser({ env: fs.existsSync(path.join(ROOT, '.env')) ? devEnv() : {} });
	});
	afterAll(async () => {
		await browser?.close();
		site?.close();
	});

	async function shown() {
		heard = [];
		sent = [];
		const context = await browser.newContext();
		try {
			await holdMintedStill(context);
			const page = await context.newPage();
			await page.goto(origin);
			await page.waitForFunction(() => document.getElementById('link')?.textContent);
			const link = await page.locator('#link').textContent();
			await page.click('#end');
			await expect.poll(() => heard.length).toBe(2);
			return { link, heard, sent };
		} finally {
			await context.close();
		}
	}

	it('shows the same stand-in on every run, and the instance hears the real secret', async () => {
		const first = await shown();
		const second = await shown();
		expect(first.link).toBe(
			`https://demo.kamosu.example/kitchen-invite/${shownInstead(hex('0'.repeat(64)), 0)}`,
		);
		expect(second.link).toBe(first.link);
		expect(first.sent[0]).not.toBe(second.sent[0]);
		expect(first.link).not.toContain(first.sent[0]);
		expect(JSON.parse(first.heard[1]).secret).toBe(first.sent[0]);
	});
});

// `just check` reads the built site for what every build must hold (#793):
// a plain-text copy of every page and `llms.txt` naming them, every page drawn
// light, Kamosu's own typefaces with their font files, no link made from where
// a page stands, and no counter when the counter's settings are unset. Run as `node check-build.mjs dist` after a build with them unset.
import fs from 'node:fs';
import path from 'node:path';

/** What is wrong with a built folder, one line each, or nothing. */
export function buildFaults(dist) {
	const faults = [];
	const files = fs.readdirSync(dist, { recursive: true }).map(String);
	const pages = files.filter((file) => file.endsWith('index.html') && file.startsWith('en'));
	if (pages.length === 0) faults.push('no English page was built');
	const llms = path.join(dist, 'llms.txt');
	const list = fs.existsSync(llms) ? fs.readFileSync(llms, 'utf8') : '';
	if (!list) faults.push('there is no llms.txt');
	for (const page of pages) {
		const folder = path.dirname(page);
		const copy = `${folder}.md`;
		if (!files.includes(copy)) faults.push(`${page} has no plain-text copy at ${copy}`);
		else if (!list.includes(`/${copy})`)) faults.push(`llms.txt does not list ${copy}`);
	}
	for (const file of files.filter((name) => name.endsWith('.html'))) {
		const html = fs.readFileSync(path.join(dist, file), 'utf8');
		if (/data-website-id/.test(html))
			faults.push(`${file} loads a counter, with its settings unset`);
		if (/counted without cookies/.test(html))
			faults.push(`${file} says visits are counted, with nothing counting`);
		if (html.includes('<starlight-theme-select')) faults.push(`${file} offers a theme switch`);
		// A link a page makes from where it stands, as CHANGELOG.md once made
		// to SECURITY.md, leads nowhere on the site.
		for (const [, href] of html.matchAll(/<a [^>]*href="([^"]*)"/g)) {
			if (!/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(href))
				faults.push(`${file} links to "${href}" from where it stands`);
		}
		if (file.startsWith('en') && !html.includes("dataset.theme = 'light'"))
			faults.push(`${file} is not set light before it is drawn`);
	}
	// A typeface loads when a @font-face rule names it and the font file that
	// rule points at was built. The names alone prove nothing: the colour and
	// type tokens on :root carry them too.
	const css = files
		.filter((name) => name.endsWith('.css'))
		.map((name) => fs.readFileSync(path.join(dist, name), 'utf8'))
		.join('\n');
	const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
	for (const family of ['Zen Kaku Gothic New', 'Zen Old Mincho']) {
		const own = faces.filter((face) => face.includes(family));
		if (own.length === 0) faults.push(`no @font-face loads ${family}`);
		for (const face of own) {
			for (const [, url] of face.matchAll(/url\(([^)]+)\)/g)) {
				const target = url.replace(/^['"]|['"]$/g, '');
				// Vite puts a small font straight into the stylesheet.
				if (target.startsWith('data:font/')) continue;
				const file = target.replace(/^\//, '');
				if (!files.includes(path.normalize(file)))
					faults.push(`${family} points at ${target}, which was not built`);
			}
		}
	}
	if (!files.includes(path.join('en', 'changelog', 'index.html')))
		faults.push('there is no changelog page');
	return faults;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
	const faults = buildFaults(path.resolve(process.argv[2] ?? 'dist'));
	if (faults.length > 0) {
		console.error(`the built site is missing what it must hold:\n- ${faults.join('\n- ')}`);
		process.exit(1);
	}
	console.log('the built site holds every page as plain text, light only, with no counter.');
}

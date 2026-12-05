// The site wears Kamosu's paper, ink, typefaces and mark (#793), and takes
// each of them from where Kamosu keeps it, never from a copy:
//
// - the colours, the two typefaces and the corner radius from the tokens in
//   `ui/src/app.css`, read when the site is built;
// - the typefaces' files from `assets/fonts/`, by the `@font-face` rules in
//   that same stylesheet;
// - the mark from `assets/img/kamosu-mark.svg`.
//
// `writeLook` turns the first two into `src/styles/kamosu-tokens.css`, which
// Git ignores, so a token moved in the stylesheet moves on the site at its
// next build. A token the site needs that the stylesheet no longer declares
// fails the build by name, rather than leaving the site a default colour.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY = path.resolve(here, '..');
export const STYLESHEET = path.join(REPOSITORY, 'ui/src/app.css');
export const GENERATED = path.join(here, 'src/styles/kamosu-tokens.css');

/** The tokens the site's stylesheet reads, each by its name in `app.css`. */
export const NEEDED = [
	'--color-ground',
	'--color-ground-2',
	'--color-card',
	'--color-ink',
	'--color-ink-2',
	'--color-rule',
	'--color-accent',
	'--color-accent-2',
	'--color-on-accent',
	'--color-support',
	'--color-support-2',
	'--font-sans',
	'--font-display',
	'--radius-md',
];

/** Every custom property declared in the stylesheet's `@theme static` block. */
export function readTokens(css) {
	const start = css.indexOf('@theme static {');
	if (start === -1) {
		throw new Error('ui/src/app.css has no `@theme static` block to read the tokens from');
	}
	const block = css.slice(start, closingBrace(css, start));
	const tokens = new Map();
	const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
	for (const match of withoutComments.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
		tokens.set(match[1], match[2].trim());
	}
	return tokens;
}

/** The `@font-face` rules, their files addressed from `site/src/styles/`. */
export function readFontFaces(css) {
	const rules = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
	if (rules.length === 0) {
		throw new Error('ui/src/app.css declares no @font-face rule for the site to load');
	}
	return rules.map((rule) => rule.replaceAll('url(/assets/fonts/', 'url(../../../assets/fonts/'));
}

/** The generated stylesheet: the needed tokens on `:root`, then the faces. */
export function lookCss(css) {
	const tokens = readTokens(css);
	const missing = NEEDED.filter((name) => !tokens.has(name));
	if (missing.length > 0) {
		throw new Error(
			`ui/src/app.css no longer declares ${missing.join(', ')}, which the docs site wears (site/kamosu-look.mjs)`,
		);
	}
	const lines = NEEDED.map((name) => `  ${name}: ${tokens.get(name)};`);
	return [
		'/* Written by site/kamosu-look.mjs from ui/src/app.css at every build. Never edit it: change the stylesheet. */',
		`:root {\n${lines.join('\n')}\n}`,
		...readFontFaces(css),
		'',
	].join('\n');
}

export function writeLook() {
	const css = lookCss(readFileSync(STYLESHEET, 'utf8'));
	mkdirSync(path.dirname(GENERATED), { recursive: true });
	writeFileSync(GENERATED, css);
}

function closingBrace(text, from) {
	let depth = 0;
	for (let i = text.indexOf('{', from); i < text.length; i++) {
		if (text[i] === '{') depth++;
		if (text[i] === '}' && --depth === 0) return i;
	}
	throw new Error('ui/src/app.css: the `@theme static` block never closes');
}

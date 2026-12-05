// The site's colours and typefaces are Kamosu's own, read from
// ui/src/app.css at every build (#793). These hold that reading to the
// stylesheet, so the two cannot drift apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NEEDED, STYLESHEET, lookCss, readFontFaces, readTokens } from '../kamosu-look.mjs';

const stylesheet = readFileSync(STYLESHEET, 'utf8');

test('every token the site wears is declared in ui/src/app.css, with the value it has there', () => {
	const tokens = readTokens(stylesheet);
	const css = lookCss(stylesheet);
	for (const name of NEEDED) {
		assert.ok(tokens.has(name), `${name} is not in ui/src/app.css`);
		assert.ok(
			css.includes(`  ${name}: ${tokens.get(name)};`),
			`${name} is not copied as it stands`,
		);
	}
	assert.equal(tokens.get('--color-ground'), '#f4efe3');
	assert.equal(tokens.get('--color-accent'), '#1d2b4c');
});

test('the typefaces load from assets/fonts, every face the stylesheet declares', () => {
	const faces = readFontFaces(stylesheet);
	assert.equal(faces.length, (stylesheet.match(/@font-face\s*\{/g) ?? []).length);
	assert.ok(faces.length >= 10);
	for (const face of faces) {
		assert.match(face, /url\(\.\.\/\.\.\/\.\.\/assets\/fonts\/[a-z0-9-]+\.woff2\)/);
		assert.doesNotMatch(face, /url\(\/assets/);
	}
});

test('a token the site needs and the stylesheet lost fails the build by name', () => {
	const without = stylesheet.replace(/--color-rule:[^;]+;/, '');
	assert.throws(() => lookCss(without), /no longer declares --color-rule/);
});

test('a token in a comment does not count as declared', () => {
	const css = '@theme static {\n  /* --color-ink: #000; */\n  --color-card: #fff;\n}';
	assert.deepEqual([...readTokens(css).keys()], ['--color-card']);
});

test("the site's stylesheet names no colour of its own, only Kamosu's tokens", () => {
	const own = readFileSync(new URL('../src/styles/kamosu.css', import.meta.url), 'utf8');
	const withoutComments = own.replace(/\/\*[\s\S]*?\*\//g, '');
	assert.doesNotMatch(withoutComments, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
});

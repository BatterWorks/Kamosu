// The build's settings (#793): a site counts visits only when both of the
// counter's settings are given, and is built for the public address unless
// told another.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PUBLIC_ADDRESS, counterFrom, siteFrom } from '../settings.mjs';

test('with neither setting the site counts nothing', () => {
	assert.equal(counterFrom({}), null);
	assert.equal(
		counterFrom({ KAMOSU_DOCS_UMAMI_SCRIPT: ' ', KAMOSU_DOCS_UMAMI_WEBSITE_ID: '' }),
		null,
	);
});

test('with both it counts, by that script and that id', () => {
	assert.deepEqual(
		counterFrom({
			KAMOSU_DOCS_UMAMI_SCRIPT: 'https://count.example.com/script.js',
			KAMOSU_DOCS_UMAMI_WEBSITE_ID: '1b2c-3d',
		}),
		{ script: 'https://count.example.com/script.js', siteId: '1b2c-3d' },
	);
});

test('one without the other fails the build, naming the missing one', () => {
	assert.throws(
		() => counterFrom({ KAMOSU_DOCS_UMAMI_SCRIPT: 'https://count.example.com/script.js' }),
		/KAMOSU_DOCS_UMAMI_SCRIPT is set without KAMOSU_DOCS_UMAMI_WEBSITE_ID/,
	);
	assert.throws(
		() => counterFrom({ KAMOSU_DOCS_UMAMI_WEBSITE_ID: 'abc' }),
		/KAMOSU_DOCS_UMAMI_WEBSITE_ID is set without KAMOSU_DOCS_UMAMI_SCRIPT/,
	);
});

test('a script that is not an http(s) address, or an id holding more than an id, is refused', () => {
	const id = { KAMOSU_DOCS_UMAMI_WEBSITE_ID: 'abc' };
	assert.throws(
		() => counterFrom({ ...id, KAMOSU_DOCS_UMAMI_SCRIPT: 'script.js' }),
		/not an address/,
	);
	assert.throws(
		() => counterFrom({ ...id, KAMOSU_DOCS_UMAMI_SCRIPT: 'javascript:alert(1)' }),
		/not an http\(s\) address/,
	);
	assert.throws(
		() =>
			counterFrom({
				KAMOSU_DOCS_UMAMI_SCRIPT: 'https://count.example.com/s.js',
				KAMOSU_DOCS_UMAMI_WEBSITE_ID: 'a" onload="x',
			}),
		/more than letters, digits and dashes/,
	);
});

test('the site is built for the public address unless told another', () => {
	assert.equal(siteFrom({}), PUBLIC_ADDRESS);
	assert.equal(siteFrom({ KAMOSU_DOCS_SITE: 'http://192.0.2.10:5267/' }), 'http://192.0.2.10:5267');
});

test("Astro's telemetry is off in every script that runs Astro", () => {
	const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	const astro = Object.entries(scripts).filter(([, command]) => /\bastro\b/.test(command));
	assert.ok(astro.length >= 2);
	for (const [name, command] of astro) {
		assert.match(
			command,
			/^ASTRO_TELEMETRY_DISABLED=1 astro /,
			`${name} runs Astro with telemetry on`,
		);
	}
});

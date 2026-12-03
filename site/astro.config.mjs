// The docs site (#793): Starlight, wearing Kamosu's look, built to static
// files. Its pages are plain Markdown under src/content/docs/<language>/, and
// the rules for writing one are in src/content/docs/_rules.md.
//
// Starlight is held at the version it was added at, like every dependency
// here (AGENTS.md, Dependencies). ADR 0062 records why (docs/adr/0062-the-docs-site-is-one-markdown-folder-built-by-starlight.md).

import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightGithubAlerts from 'starlight-github-alerts';
import starlightLinksValidator from 'starlight-links-validator';
import starlightLlmsTxt from 'starlight-llms-txt';
import { REPOSITORY, writeLook } from './kamosu-look.mjs';
import { pageList } from './plain-copy.mjs';
import { counterFrom, siteFrom } from './settings.mjs';

// The colours and typefaces, read from ui/src/app.css before anything else.
writeLook();

const counter = counterFrom(process.env);
const site = siteFrom(process.env);

export default defineConfig({
	site,
	// Kamosu's own icons and mark are served from where Kamosu keeps them.
	publicDir: '../assets/icons',
	vite: {
		// The typefaces and the changelog sit outside site/.
		server: { fs: { allow: [REPOSITORY] } },
	},
	// Each page lives under its Language, and the bare address opens English.
	redirects: { '/': '/en/' },
	integrations: [
		starlight({
			title: 'Kamosu docs',
			description:
				'Kamosu is a self-hosted cookbook that keeps every version of your recipes. How to run it, and how to cook with it.',
			logo: { src: '../assets/img/kamosu-mark.svg', alt: '' },
			favicon: '/favicon-32.png',
			defaultLocale: 'en',
			locales: {
				en: { label: 'English', lang: 'en' },
			},
			sidebar: [
				{ label: 'Run it', items: [{ autogenerate: { directory: 'run' } }] },
				{ label: 'Cook with it', items: [{ autogenerate: { directory: 'cook' } }] },
				// Until the ideas pages are written, the front page's pitch stands
				// in this group, so the sidebar shows its three groups.
				{
					label: 'Ideas behind it',
					items: [
						{ label: 'What Kamosu is', link: '/en/' },
						{ autogenerate: { directory: 'ideas' } },
					],
				},
				{ label: 'Changelog', link: '/en/changelog/' },
			],
			// One light theme for code, so no part of a page follows a dark one.
			expressiveCode: { themes: ['github-light'] },
			customCss: ['./src/styles/kamosu-tokens.css', './src/styles/kamosu.css'],
			components: {
				// Light only: Kamosu has no dark mode (ADR 0045).
				ThemeProvider: './src/components/LightOnly.astro',
				ThemeSelect: './src/components/NoThemeSwitch.astro',
				Footer: './src/components/Footer.astro',
			},
			head: counter
				? [
						{
							tag: 'script',
							attrs: { defer: true, src: counter.script, 'data-website-id': counter.siteId },
						},
					]
				: [],
			plugins: [
				starlightGithubAlerts(),
				starlightLinksValidator({
					errorOnLocalLinks: true,
					// The changelog is a page of the site's own code, not of
					// src/content/docs, so the validator cannot see it (#797).
					exclude: ['/en/changelog/'],
				}),
				starlightLlmsTxt({
					projectName: 'Kamosu',
					details: pageList(site),
				}),
			],
		}),
	],
});

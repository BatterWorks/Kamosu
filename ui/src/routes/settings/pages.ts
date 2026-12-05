/**
 * Settings' menu: groups by whose a thing is, and a page for each job
 * (#469, option C of 26 October 2026; reordered and reworded by #653,
 * option C of 24 November 2026).
 *
 * It was seven pages that mixed what is yours, what is the household's and
 * what is the instance's, and the Operator screen beside them behind a link.
 * People could not tell which part was theirs. Now *You*, *Your household*
 * and *Add recipes* are everybody's, and *This instance* is the Operator's
 * and nobody else's (ADR 0040). Each row is a name and a short line saying
 * what is inside. The prototype is `.dev/prototypes/469-settings/`, its
 * `c-menu-phone.html` and `c-menu-macbook.html`.
 *
 * #653 put the Language row first, named in every Language Kamosu speaks,
 * since the person who needs another language is the least able to read an
 * English list, and the people you cook with next, each row saying which one
 * invites people to do what. Titles stayed short; four that said Kamosu's own
 * words were renamed, and every line under a title is in full ink. The
 * prototype is `.dev/prototypes/653-settings/menu-C.html`.
 *
 * Foods and Import history keep their own screens at `/foods` and
 * `/imports`, since each is a list with what is open beside it (#199).
 */

import { m } from '#lib/paraglide/messages.js';
import { KEPT_FOR_DAYS } from '#lib/security-record.js';
import { appsInBrief } from '#lib/other-apps.js';
import { demo } from '#lib/demo.svelte.js';

export interface PageEntry {
	href: string;
	title: () => string;
	/** What the page holds, in one line under its name on the menu. */
	inside: () => string;
	/** Whether the menu offers it here, where it is not offered everywhere. */
	offered?: () => boolean;
	/** A page outside Kamosu, opened in a new tab: the words a screen reader adds to say so. */
	newTab?: () => string;
}

export interface Group {
	heading: () => string;
	/** Shown to an Operator alone, as every Operator surface is (ADR 0040). */
	operator?: boolean;
	entries: PageEntry[];
}

/** Your name, which the card at the top of the menu opens. */
export const NAME_PAGE = '/settings/name';

/** The page the wide layout opens beside the menu when none is named. */
export const FIRST_PAGE = '/settings/signing-in';

/** First under your name, outside the groups, in every Language at once. */
export const LANGUAGE: PageEntry = {
	href: '/settings/language',
	title: m.settings_language_row,
	inside: m.settings_language_inside,
};

export const GROUPS: Group[] = [
	{
		heading: m.settings_group_household,
		entries: [
			{
				href: '/settings/kitchens',
				title: m.settings_kitchens_page,
				inside: m.settings_kitchens_inside,
			},
			{
				href: '/settings/cookbook',
				title: m.settings_cookbook,
				inside: m.settings_cookbook_inside,
			},
		],
	},
	{
		heading: m.settings_group_you,
		entries: [
			{ href: FIRST_PAGE, title: m.settings_signing_in, inside: m.settings_signing_in_inside },
			{ href: '/settings/keys', title: m.settings_keys, inside: m.settings_keys_inside },
			// The Calendar Link (#491). A Demo refuses making one, so it does not offer the page.
			{
				href: '/settings/calendar',
				title: m.settings_calendar,
				inside: m.settings_calendar_inside,
				offered: () => !demo.is,
			},
			{ href: '/settings/device', title: m.settings_device, inside: m.settings_device_inside },
			{
				href: '/settings/security',
				title: m.settings_security_record,
				inside: () => m.settings_security_record_inside({ days: KEPT_FOR_DAYS }),
			},
		],
	},
	{
		heading: m.settings_group_recipes,
		entries: [
			{ href: '/settings/tags', title: m.settings_tags, inside: m.settings_tags_inside },
			{ href: '/foods', title: m.settings_foods, inside: m.settings_foods_inside },
		],
	},
	{
		heading: m.settings_group_add,
		entries: [
			{ href: '/settings/import', title: m.settings_import_page, inside: appsInBrief },
			// A Demo refuses imports, so it does not offer the page (ADR 0055).
			{
				href: '/settings/share',
				title: m.settings_share_page,
				inside: m.settings_share_inside,
				offered: () => !demo.is,
			},
			{ href: '/imports', title: m.settings_brought_in, inside: m.settings_brought_in_inside },
			// What went to the agent and how it ended (#463). A Demo refuses
			// what a visitor sends it, so it has nothing to list.
			{
				href: '/settings/agent',
				title: m.settings_sent_page,
				inside: m.settings_sent_inside,
				offered: () => !demo.is,
			},
		],
	},
	{
		heading: m.settings_group_instance,
		operator: true,
		entries: [
			{ href: '/settings/people', title: m.settings_people, inside: m.settings_people_inside },
			{ href: '/settings/backups', title: m.settings_backups, inside: m.settings_backups_inside },
			{ href: '/settings/runner', title: m.settings_runner, inside: m.settings_runner_inside },
			{ href: '/settings/address', title: m.settings_address, inside: m.settings_address_inside },
			{ href: '/settings/meaning', title: m.settings_meaning, inside: m.settings_meaning_inside },
			{ href: '/settings/upkeep', title: m.settings_upkeep, inside: m.settings_upkeep_inside },
			{
				href: '/settings/instance-security',
				title: m.settings_instance_record,
				inside: () => m.settings_instance_record_inside({ days: KEPT_FOR_DAYS }),
			},
		],
	},
];

/**
 * The cook guide's first page on the docs site, which Help opens (#801). The
 * site shows the latest release, and is in English alone for now (ADR 0062).
 * The public docs address is one of the two hosts the repository may name,
 * beside the public demo's (#791).
 */
export const COOK_GUIDE = 'https://docs-kamosu.battercloud.cc/en/cook/your-first-day/';

/**
 * Help, at the foot above About Kamosu, for everyone (#801, option A of
 * 4 December 2026): the one way into the guide, which opens in a new tab.
 * No screen carries a help link of its own (#791, decision 12). The
 * prototype is `.dev/prototypes/801-help/`, its `A-phone.html`.
 */
export const HELP: PageEntry = {
	href: COOK_GUIDE,
	title: m.settings_help,
	inside: m.settings_help_inside,
	newTab: m.settings_help_opens,
};

/** At the foot of the menu, outside the groups, for everyone. */
export const ABOUT: PageEntry = {
	href: '/settings/about',
	title: m.settings_about,
	inside: m.settings_about_inside,
};

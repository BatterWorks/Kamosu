/**
 * Every picture the docs show, each declared once for `just docs-pictures`
 * (#792): the file it writes, under `docs/`; the Sample Library's cook who
 * looks; the size, from `sizes.mjs`; the Language; and how to get there, a
 * path or a recipe by its title, then steps named by the words a person sees,
 * as `ux-tasks.mjs` names them, and words the screen shows once there.
 *
 * A step is `{ tap }`, `{ type, into }`, `{ scroll }`, which puts the words
 * it names at the top of the screen, or `{ elsewhere }`, a change to the
 * recipe saved from another device while the screen is open (#852). A picture that needs something the
 * Sample Library lacks gets it in `sample-library/story.json`, never staged by
 * hand, so a Demo shows it too.
 *
 * The README's six keep its layout: the wide recipe with its photograph
 * first, then the wide cooking, then four phone pictures at 390 × 844.
 */

/**
 * The moment every picture is taken at, by all three clocks: the Sample
 * Library's build, the instance's and the browser's. Moving it changes every
 * date a picture shows.
 */
export const CLOCK = '2026-06-17T12:00:00Z';

/** The zone the browser reads the clock in, so a date is drawn alike anywhere. */
export const TIMEZONE = 'UTC';

// The docs site's cook page, Cook a recipe (#793): one cook on a phone,
// from the recipe to the last step. A cook page shows every screen it
// names, once, and no second picture of a screen already shown (the
// maintainer's choice on #793). The pictures sit beside the page, in the
// folder of the Language they show.
const COOK = 'site/src/content/docs/en/pictures/cook-a-recipe';

/** @type {import('./take-pictures.mjs').Picture[]} */
const COOK_A_RECIPE = [
	{
		// Recipes, the list a cook opens a recipe from.
		file: `${COOK}/recipes.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: '/recipes',
		steps: [],
		shows: 'Add a recipe',
	},
	{
		file: `${COOK}/recipe.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [],
		shows: 'Start cooking',
	},
	{
		// The quantity choices, open on the recipe.
		file: `${COOK}/amounts.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [{ tap: 'Change amounts' }],
		shows: 'Double',
	},
	{
		file: `${COOK}/settings.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: '/settings',
		steps: [],
		shows: 'Language · Langue · Idioma · Taal',
	},
	{
		file: `${COOK}/measures.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: '/settings/language',
		steps: [{ scroll: 'Under each ingredient line' }],
		shows: 'Grams',
	},
	{
		// The question before the first step.
		file: `${COOK}/how-much.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [{ tap: 'Start cooking' }],
		shows: 'How much are you making?',
	},
	{
		file: `${COOK}/first-step.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [{ tap: 'Start cooking' }, { tap: 'Start cooking' }],
		shows: 'Step 1 of 6',
	},
	{
		// More on the cooking screen, which holds keeping the screen awake.
		file: `${COOK}/more.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [{ tap: 'Start cooking' }, { tap: 'Start cooking' }, { tap: 'More' }],
		shows: 'Throw this cooking away',
	},
	{
		file: `${COOK}/cooked.png`,
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [
			{ tap: 'Start cooking' },
			{ tap: 'Start cooking' },
			{ tap: 'Next step' },
			{ tap: 'Next step' },
			{ tap: 'Next step' },
			{ tap: 'Next step' },
			{ tap: 'Next step' },
			{ tap: 'Finish cooking' },
		],
		shows: 'Cooked',
	},
];

// The cook guide's other pages (#799), each in its own folder beside the
// page, by the same rule: every screen a page names, once.
const SITE = 'site/src/content/docs/en/pictures';

/**
 * A phone picture of the cook guide, in English.
 * @param {string} file under the site's pictures, without `.png`
 * @param {string} as
 * @param {Omit<import('./take-pictures.mjs').Picture, 'file' | 'as' | 'size' | 'language'>} rest
 * @returns {import('./take-pictures.mjs').Picture}
 */
const phone = (file, as, rest) => ({
	file: `${SITE}/${file}.png`,
	as,
	size: 'phone',
	language: 'en',
	...rest,
});

const SHAKSHUKA = { recipe: 'Sunny Side Shakshuka' };
const ISLANDS = { recipe: 'Floating islands' };

/** @type {import('./take-pictures.mjs').Picture[]} */
const YOUR_FIRST_DAY = [
	// The Invite a newcomer opens, made by Camille, the Operator, and opened
	// by nobody signed in. Its `as` is who would be signed in, were anyone.
	phone('your-first-day/tour', 'Camille', {
		start: { invite: 'account', from: 'Camille' },
		signedOut: true,
		steps: [],
		shows: 'Every recipe you cook, in one place.',
	}),
	phone('your-first-day/join', 'Camille', {
		start: { invite: 'account', from: 'Camille' },
		signedOut: true,
		steps: [{ tap: 'Skip' }, { tap: 'Create my account' }],
		shows: 'Join Kamosu',
	}),
	phone('your-first-day/keep-on-phone', 'Camille', {
		start: '/',
		steps: [],
		shows: 'Keep Kamosu on your phone',
	}),
	phone('your-first-day/log-in', 'Camille', {
		start: '/',
		signedOut: true,
		steps: [],
		shows: 'Welcome back',
	}),
	// The foot of Settings, where Help opens this guide (#801). As Mum, a
	// cook who runs nothing, so no group of the instance's is in the way.
	phone('your-first-day/help', 'Mum', {
		start: '/settings',
		steps: [{ scroll: 'How to cook with Kamosu, on its website' }],
		shows: 'About Kamosu',
	}),
];

// Lucía, since signing in as Camille through a recovery link ends the
// Runner Key she minted, and with it every way in that the AI agent reads.
const ADD = { tap: 'Add a recipe' };
const PASTE = { tap: 'From text you copied', partial: true };
const WRITE = { tap: 'Write it yourself', partial: true };
const GRANOLA = [
	ADD,
	WRITE,
	{ type: 'Granola', into: 'What is it called?' },
	{ tap: 'Write a recipe' },
];

/** @type {import('./take-pictures.mjs').Picture[]} */
const ADD_A_RECIPE = [
	phone('add-a-recipe/add', 'Lucía', { start: '/', steps: [ADD], shows: 'From a video' }),
	phone('add-a-recipe/web-page', 'Lucía', {
		start: '/',
		steps: [ADD, { tap: 'From a web page', partial: true }],
		shows: 'Add this recipe',
	}),
	phone('add-a-recipe/send-photo', 'Lucía', {
		start: '/',
		steps: [
			ADD,
			{
				tap: 'From a photo of a page',
				partial: true,
				choose: 'sample-library/originals/orange-cake-card.jpg',
			},
		],
		shows: "Send this photo to Kamosu's AI agent?",
	}),
	phone('add-a-recipe/paste', 'Lucía', {
		start: '/',
		steps: [ADD, PASTE],
		shows: "Kamosu's AI agent makes the recipe from it",
	}),
	phone('add-a-recipe/video', 'Lucía', {
		start: '/',
		steps: [ADD, { tap: 'From a video', partial: true }],
		shows: "The video's web address",
	}),
	// A read the agent finished, with what it left undone: Lucía's banana
	// bread cookies, from a TikTok video, found in Import history by when it arrived,
	// since a Job's id differs from one build of the Sample Library to the next.
	phone('add-a-recipe/report', 'Lucía', {
		start: '/imports',
		steps: [
			{ tap: 'Web links', partial: true },
			{ tap: '19 May 2026, 15:20', partial: true },
		],
		shows: 'The AI agent left undone',
	}),
	phone('add-a-recipe/sent', 'Lucía', {
		start: '/settings/agent',
		steps: [],
		shows: 'Everything you handed it',
	}),
	phone('add-a-recipe/write', 'Lucía', {
		start: '/',
		steps: [ADD, WRITE],
		shows: 'What is it called?',
	}),
	phone('add-a-recipe/new-recipe', 'Lucía', {
		start: '/',
		steps: [...GRANOLA, { tap: 'More' }],
		shows: 'Edit this recipe',
	}),
	phone('add-a-recipe/editing', 'Lucía', {
		start: '/',
		steps: [...GRANOLA, { tap: 'More' }, { tap: 'Edit this recipe' }],
		shows: 'Include time spent resting',
	}),
	phone('add-a-recipe/save', 'Lucía', {
		start: '/',
		steps: [
			...GRANOLA,
			{ tap: 'More' },
			{ tap: 'Edit this recipe' },
			{ type: 'Honey granola', into: 'Title' },
			{ tap: 'Save' },
		],
		shows: 'Onto your Honey granola',
	}),
	phone('add-a-recipe/save-from-phone', 'Lucía', {
		start: '/settings/share',
		steps: [],
		shows: 'Make the code',
	}),
];

const COOKING = [{ tap: 'Start cooking' }, { tap: 'Start cooking' }];

/** @type {import('./take-pictures.mjs').Picture[]} */
const RECORD_HOW_IT_WENT = [
	phone('record-how-it-went/note-a-change', 'Camille', {
		start: SHAKSHUKA,
		steps: [...COOKING, { tap: 'More' }, { tap: 'Note a change' }],
		shows: 'Write what you did differently',
	}),
	phone('record-how-it-went/diary', 'Camille', {
		start: '/cooked',
		steps: [],
		shows: 'Every cooking you started',
	}),
	phone('record-how-it-went/cooking', 'Camille', {
		start: '/cooked',
		steps: [{ tap: 'Sunny Side Shakshuka', partial: true }],
		shows: 'Delete this cooking',
	}),
	phone('record-how-it-went/use-photo', 'Camille', {
		start: '/cooked',
		steps: [
			{ tap: 'Orange Cake', partial: true },
			{ tap: 'Put this photo on the recipe', partial: true },
		],
		shows: 'Use this photo',
	}),
	phone('record-how-it-went/keep', 'Camille', {
		start: '/cooked',
		steps: [
			{ tap: 'Easiest Actually Good Pizza Dough', partial: true },
			{ scroll: 'What you changed' },
			{ tap: 'Keep it as a new Version' },
		],
		shows: 'Save as a new Version',
	}),
];

const HISTORY = [{ tap: 'More' }, { tap: 'See older versions' }];
const FIRST_SAVE = [...HISTORY, { tap: 'The recipe as it was first saved.', partial: true }];

/** @type {import('./take-pictures.mjs').Picture[]} */
const VERSIONS_AND_HISTORY = [
	phone('versions-and-history/more', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'More' }],
		shows: 'Edit this recipe',
	}),
	phone('versions-and-history/editing', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'More' }, { tap: 'Edit this recipe' }],
		shows: 'Include time spent resting',
	}),
	phone('versions-and-history/save', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'More' }, { tap: 'Edit this recipe' }, { tap: 'Save' }],
		shows: 'As a variation beside it',
	}),
	phone('versions-and-history/changed-meanwhile', 'Camille', {
		start: SHAKSHUKA,
		steps: [
			{ tap: 'More' },
			{ tap: 'Edit this recipe' },
			{ elsewhere: { prep_time_minutes: 15, cook_time_minutes: 35 } },
			{ tap: 'Save' },
			{ tap: 'Save onto mine' },
		],
		shows: 'This recipe changed while you were editing',
	}),
	phone('versions-and-history/history', 'Camille', {
		start: ISLANDS,
		steps: HISTORY,
		shows: 'Every saved version',
	}),
	phone('versions-and-history/older', 'Camille', {
		start: ISLANDS,
		steps: [...HISTORY, { tap: 'In English, for Lucía.', partial: true }],
		shows: 'Different in the recipe now',
	}),
	phone('versions-and-history/put-back', 'Camille', {
		start: SHAKSHUKA,
		steps: [...FIRST_SAVE, { tap: 'Put this version back' }],
		shows: 'Put it back',
	}),
	phone('versions-and-history/variation', 'Camille', {
		start: SHAKSHUKA,
		steps: [...FIRST_SAVE, { tap: 'Start a variation from it' }],
		shows: 'Call the variation',
	}),
	phone('versions-and-history/two-versions', 'Camille', {
		start: { recipe: 'T-bone steak, seared then oven-finished' },
		steps: [],
		shows: 'Tap another version',
	}),
	phone('versions-and-history/translate', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'More' }, { tap: 'Translate this recipe' }],
		shows: 'Into French',
	}),
];

const CHANGE_KITCHEN = { tap: 'Change this Kitchen', partial: true };

/** @type {import('./take-pictures.mjs').Picture[]} */
const KITCHENS_AND_COOKBOOKS = [
	phone('kitchens-and-cookbooks/kitchens', 'Camille', {
		start: '/settings/kitchens',
		steps: [],
		shows: 'Who sees and cooks your recipes',
	}),
	phone('kitchens-and-cookbooks/kitchen-invite-link', 'Camille', {
		start: '/settings/kitchens',
		steps: [{ tap: 'Invite someone to Family' }],
		shows: 'Copy the link',
	}),
	// Camille's invite into Family, as Lucía, who cooks in no Kitchen of hers.
	phone('kitchens-and-cookbooks/join-kitchen', 'Lucía', {
		start: { invite: 'kitchen', from: 'Camille', kitchen: 'Family' },
		steps: [],
		shows: 'Joining shows them your recipes',
	}),
	phone('kitchens-and-cookbooks/change-kitchen', 'Camille', {
		start: '/settings/kitchens',
		steps: [CHANGE_KITCHEN],
		shows: 'Your own name for it',
	}),
	phone('kitchens-and-cookbooks/start-kitchen', 'Camille', {
		start: '/settings/kitchens',
		steps: [{ tap: 'Start another Kitchen' }],
		shows: 'Its name',
	}),
	phone('kitchens-and-cookbooks/leave-kitchen', 'Camille', {
		start: '/settings/kitchens',
		steps: [CHANGE_KITCHEN, { tap: 'Leave Family', partial: true }],
		shows: 'You keep',
	}),
	phone('kitchens-and-cookbooks/cookbook', 'Camille', {
		start: '/settings/cookbook',
		steps: [],
		shows: 'Who can change your recipes',
	}),
	// Camille's invite to write her Cookbook together, as Mum, who writes her own.
	phone('kitchens-and-cookbooks/join-cookbook', 'Mum', {
		start: { invite: 'cookbook', from: 'Camille' },
		steps: [],
		shows: 'Write together',
	}),
	phone('kitchens-and-cookbooks/cookbook-invite-link', 'Camille', {
		start: '/settings/cookbook',
		steps: [{ tap: 'Invite someone to write it with you' }],
		shows: 'Whoever opens it can change every recipe',
	}),
	phone('kitchens-and-cookbooks/leave-cookbook', 'Camille', {
		start: '/settings/cookbook',
		steps: [{ tap: 'Leave this Cookbook' }],
		shows: 'You take a copy',
	}),
];

/** @type {import('./take-pictures.mjs').Picture[]} */
const PLAN_THE_WEEK = [
	phone('plan-the-week/plan', 'Camille', { start: '/plan', steps: [], shows: 'Only you see it' }),
	phone('plan-the-week/plan-recipe', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'Plan' }],
		shows: 'Which day?',
	}),
	phone('plan-the-week/add-to-day', 'Camille', {
		start: '/plan',
		steps: [{ tap: 'Add to Friday', partial: true }],
		shows: 'Choose a recipe to plan',
	}),
	// Recipes, opened to pick the recipe a day gets.
	phone('plan-the-week/choose-recipe', 'Camille', {
		start: '/plan',
		steps: [{ tap: 'Add to Friday', partial: true }, { tap: 'Choose a recipe to plan' }],
		shows: 'Only ones I wrote or cooked',
	}),
	phone('plan-the-week/change', 'Camille', {
		start: '/plan',
		steps: [{ tap: 'Change', partial: true }],
		shows: 'Take it off the plan',
	}),
	phone('plan-the-week/move', 'Camille', {
		start: '/plan',
		steps: [{ tap: 'Change', partial: true }, { tap: 'Move' }],
		shows: 'Move Lasagna Soup',
	}),
	phone('plan-the-week/send', 'Camille', {
		start: '/plan',
		steps: [{ tap: 'Send to shopping' }],
		shows: 'What are you shopping for?',
	}),
	phone('plan-the-week/calendar', 'Camille', {
		start: '/settings/calendar',
		steps: [],
		shows: 'Make the link',
	}),
	phone('plan-the-week/calendar-link', 'Camille', {
		start: '/settings/calendar',
		steps: [{ tap: 'Make the link' }],
		shows: 'It is shown this once',
	}),
];

/** @type {import('./take-pictures.mjs').Picture[]} */
const THE_SHOPPING_LIST = [
	phone('the-shopping-list/added', 'Camille', {
		start: { recipe: 'Orange Cake' },
		steps: [{ tap: 'Shopping list' }],
		shows: 'added to the shopping list',
	}),
	phone('the-shopping-list/list', 'Camille', { start: '/shopping', steps: [], shows: 'To buy' }),
	phone('the-shopping-list/how-much', 'Camille', {
		start: { recipe: 'Gratin dauphinois' },
		steps: [
			{ tap: 'Shopping list' },
			{ tap: 'See the list' },
			{ tap: 'How much of Gratin dauphinois' },
		],
		shows: 'How many',
	}),
	phone('the-shopping-list/halves', 'Camille', {
		start: '/shopping',
		steps: [{ tap: 'How much of Bacon', partial: true }],
		shows: 'How much are you making?',
	}),
	phone('the-shopping-list/own', 'Camille', {
		start: '/shopping',
		steps: [{ tap: 'Add something of your own' }],
		shows: 'What to buy',
	}),
	phone('the-shopping-list/copied', 'Camille', {
		start: '/shopping',
		steps: [{ tap: 'Copy the list' }, { scroll: 'Add something of your own' }],
		shows: 'Empty the list?',
	}),
];

/** @type {import('./take-pictures.mjs').Picture[]} */
const SEARCH_AND_TAGS = [
	phone('search-and-tags/search', 'Camille', {
		start: '/recipes',
		steps: [{ type: 'aubergine', into: 'Name, ingredient, step…' }],
		shows: '1 found',
	}),
	phone('search-and-tags/filter-tags', 'Camille', {
		start: '/recipes',
		steps: [{ tap: 'Tags' }],
		shows: 'Shows only recipes with the tag',
	}),
	phone('search-and-tags/filter-cookbooks', 'Camille', {
		start: '/recipes',
		steps: [{ tap: 'Cookbooks' }],
		shows: 'Shows only the recipes of the one you tap',
	}),
	phone('search-and-tags/filter-cooked', 'Camille', {
		start: '/recipes',
		steps: [{ tap: 'Cooked or not' }],
		shows: 'Shows recipes that match any you tick',
	}),
	phone('search-and-tags/add-tag', 'Camille', {
		start: { recipe: 'Orange Cake' },
		steps: [{ tap: 'Add a tag' }],
		shows: 'Search tags, or type a new one',
	}),
	phone('search-and-tags/tags', 'Camille', {
		start: '/settings/tags',
		steps: [],
		shows: 'A change here reaches every recipe',
	}),
	phone('search-and-tags/tag', 'Camille', {
		start: '/settings/tags',
		steps: [{ tap: 'Baking', partial: true }],
		shows: 'Merge into another tag',
	}),
];

const TARTE = { recipe: 'Tarte Tatin' };

/** @type {import('./take-pictures.mjs').Picture[]} */
const SHARE_A_RECIPE = [
	phone('share-a-recipe/share', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'Share' }],
		shows: 'Make a link anyone can open',
	}),
	phone('share-a-recipe/before', 'Camille', {
		start: SHAKSHUKA,
		steps: [{ tap: 'Share' }, { tap: 'Make a link…' }],
		shows: 'Before you make the link',
	}),
	// Tarte Tatin, which Camille shared six days before the library was built.
	phone('share-a-recipe/link', 'Camille', {
		start: TARTE,
		steps: [{ tap: 'Share' }],
		shows: 'Anyone with this link can read this recipe.',
	}),
	phone('share-a-recipe/shared-page', 'Camille', {
		start: { shared: 'Tarte Tatin', from: 'Camille' },
		signedOut: true,
		steps: [],
		shows: 'Tarte Tatin',
	}),
	phone('share-a-recipe/end', 'Camille', {
		start: TARTE,
		steps: [{ tap: 'Share' }, { tap: 'End the link…' }],
		shows: 'End this link?',
	}),
];

/** @type {import('./take-pictures.mjs').Picture[]} */
const YOUR_ACCOUNT = [
	// Lucía, who runs nothing, so Settings shows a cook's own.
	phone('your-account/settings', 'Lucía', { start: '/settings', steps: [], shows: 'Signing in' }),
	phone('your-account/name', 'Lucía', {
		start: '/settings/name',
		steps: [],
		shows: 'Change my name',
	}),
	phone('your-account/password', 'Lucía', {
		start: '/settings/signing-in',
		steps: [{ tap: 'Change your password' }],
		shows: 'Change the password',
	}),
	phone('your-account/history', 'Lucía', {
		start: '/settings/security',
		steps: [],
		shows: 'The last 90 days',
	}),
	phone('your-account/sign-out', 'Lucía', {
		start: '/settings',
		steps: [{ tap: 'Sign out' }],
		shows: 'Sign out on this device?',
	}),
];

// Kamosu's copy of the library on the phone, which takes the service worker.
// Its pictures offline wait for #808: Home and Recipes offline failed to read
// their lists in two runs in three.
const FETCH = { tap: 'Fetch it now' };

/** @type {import('./take-pictures.mjs').Picture[]} */
const USING_IT_OFFLINE = [
	phone('using-it-offline/device', 'Camille', {
		start: '/',
		keepsCopy: true,
		steps: [FETCH, { tap: 'Settings' }, { tap: 'This device', partial: true }],
		shows: 'Bring it up to date',
	}),
];

/** @type {import('./take-pictures.mjs').Picture[]} */
export const PICTURES = [
	{
		// A household recipe, its photograph across the top, with a translation.
		file: 'docs/readme/wide-recipe.png',
		as: 'Camille',
		size: 'macbook',
		language: 'en',
		start: { recipe: 'Beef bourguignon' },
		steps: [],
		shows: 'Start cooking',
	},
	{
		// The first step: a timer, four lines to tick, and the next step beside it.
		file: 'docs/readme/wide-cooking.png',
		as: 'Camille',
		size: 'ipad-sideways',
		language: 'en',
		start: { recipe: 'Sunny Side Shakshuka' },
		steps: [{ tap: 'Start cooking' }, { tap: 'Start cooking' }],
		shows: 'Step 1 of 6',
	},
	{
		file: 'docs/readme/home-shelves.png',
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: '/',
		steps: [],
		shows: 'Recently added',
	},
	{
		// Three cooks and a translation: Camille's first save, her English
		// version, Lucía's grams, and Mum's French one.
		file: 'docs/readme/history.png',
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Floating islands' },
		steps: [{ tap: 'More' }, { tap: 'See older versions' }],
		shows: 'Every saved version',
	},
	{
		// The second step: a timer, three lines to tick, and the step's photograph.
		file: 'docs/readme/cooking.png',
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: { recipe: 'Garlic Butter Noodles' },
		steps: [{ tap: 'Start cooking' }, { tap: 'Start cooking' }, { tap: 'Next step' }],
		shows: 'Step 2 of 5',
	},
	{
		// The pizza dough's cooking, its changed step never kept.
		file: 'docs/readme/cooked-changed.png',
		as: 'Camille',
		size: 'phone',
		language: 'en',
		start: '/cooked',
		steps: [
			{ tap: 'Easiest Actually Good Pizza Dough', partial: true },
			{ scroll: 'Easiest Actually Good Pizza Dough' },
		],
		shows: 'Keep it as a new Version',
	},
	...COOK_A_RECIPE,
	...YOUR_FIRST_DAY,
	...ADD_A_RECIPE,
	...RECORD_HOW_IT_WENT,
	...VERSIONS_AND_HISTORY,
	...KITCHENS_AND_COOKBOOKS,
	...PLAN_THE_WEEK,
	...THE_SHOPPING_LIST,
	...SEARCH_AND_TAGS,
	...SHARE_A_RECIPE,
	...YOUR_ACCOUNT,
	...USING_IT_OFFLINE,
];

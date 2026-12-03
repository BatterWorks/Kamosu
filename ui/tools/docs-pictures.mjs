/**
 * Every picture the docs show, each declared once for `just docs-pictures`
 * (#792): the file it writes, under `docs/`; the Sample Library's cook who
 * looks; the size, from `sizes.mjs`; the Language; and how to get there, a
 * path or a recipe by its title, then steps named by the words a person sees,
 * as `ux-tasks.mjs` names them, and words the screen shows once there.
 *
 * A step is `{ tap }`, `{ type, into }`, or `{ scroll }`, which puts the words
 * it names at the top of the screen. A picture that needs something the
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
];

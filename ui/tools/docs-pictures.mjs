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
];

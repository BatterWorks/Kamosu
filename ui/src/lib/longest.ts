/**
 * The most characters a field takes, as its Operation declares it (#538).
 *
 * Read from the Catalogue rather than written here, so a box on a screen and
 * the Core that checks what it sends cannot disagree. A box that stops at the
 * limit matters most offline: a write the server refuses later is dropped
 * from the outbox, and its words with it.
 *
 * A browser counts `maxlength` in UTF-16 units, so a character outside the
 * basic plane counts twice there and once at the server. The box can only
 * stop short of the limit, never let past it.
 */

import { CATALOGUE, type OperationName, type SetAsCookedInput } from '#lib/api/catalogue.js';

interface Declared {
	maxLength?: number;
	items?: Declared;
	properties?: Record<string, Declared>;
}

/**
 * `field` is where it sits in what the Operation takes: `name`, `yield.noun`,
 * or `names[]` for each text of a list.
 */
export function longest(operation: OperationName, field: string): number | undefined {
	const declaration = CATALOGUE.find((each) => each.name === operation);
	let declared = declaration?.input_schema as Declared | undefined;
	for (const name of field.replace('[]', '.[]').split('.'))
		declared = name === '[]' ? declared?.items : declared?.properties?.[name];
	return declared?.maxLength;
}

/**
 * As much of a text as fits, counted as the server counts. For a text the
 * screen sends back though nobody typed it there: a recipe stored before there
 * was a limit may have a title too long to send (#967).
 */
export function cutToFit(text: string, most: number | undefined): string {
	if (most === undefined || text.length <= most) return text;
	return [...text].slice(0, most).join('');
}

type AsCooked = NonNullable<SetAsCookedInput['as_cooked']>;

/**
 * A cooking's recipe with every short text cut to what `set_as_cooked` takes.
 * The cook never typed them: they are the recipe's own, and the Core reads as
 * much as fits of one as the whole of it (`whole_where_cut`, #967).
 */
export function asCookedToFit<T extends AsCooked>(cooked: T): T {
	const fits = (text: string, field: string) =>
		cutToFit(text, longest('set_as_cooked', `as_cooked.${field}`));
	const { yield: makes, source } = cooked;
	return {
		...cooked,
		title: fits(cooked.title, 'title'),
		...(makes && {
			yield: {
				...makes,
				amount: fits(makes.amount, 'yield.amount'),
				noun: fits(makes.noun, 'yield.noun'),
			},
		}),
		...(source && {
			source: {
				...source,
				text: fits(source.text, 'source.text'),
				link: source.link && fits(source.link, 'source.link'),
			},
		}),
	};
}

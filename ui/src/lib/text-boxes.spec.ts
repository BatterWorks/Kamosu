/**
 * Every box a person types a text into stops at the length Kamosu takes, or is
 * named here with why it has none (#967). A box that lets more be typed ends in
 * a refusal after the typing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OperationName } from '#lib/api/catalogue.js';
import { longest } from './longest.js';

const SRC = join(import.meta.dirname, '..');

/** By what the box is bound to or shows, in the file that draws it. */
const WITH_NONE: Record<string, string[]> = {
	// A recipe's own lines, Steps and note, as long as the recipe is.
	'routes/recipes/[branchId]/Writing.svelte': [
		'row.text',
		'note',
		'pasteText',
		// Numbers.
		'calories',
		'value.hours',
		'value.minutes',
	],
	'routes/cook/[branchId]/Cooking.svelte': ['amount.row.text', 'line.row.text', 'here.row.text'],
	'routes/recipes/[branchId]/ReadAgain.svelte': ['pasted'],
	'lib/adding/PasteForm.svelte': ['text'],
	'routes/foods/[foodId]/Food.svelte': ['grams'],
	// A link or an address, which the Core checks whole and says what is wrong.
	'lib/adding/AddressForm.svelte': ['link'],
	'lib/adding/VideoForm.svelte': ['link'],
	'routes/import/ImportShared.svelte': ['address'],
	'routes/recipes/[branchId]/share/Share.svelte': ['address'],
	'routes/settings/address/+page.svelte': ['typed'],
	// Narrows a list already on the screen, and is never sent.
	'routes/settings/Tags.svelte': ['found'],
	'routes/foods/FoodList.svelte': ['typed'],
	// Opens the search screen, and holds nothing.
	'routes/Home.svelte': [''],
	// Held to a length by the Core, which says so.
	'lib/operator/HouseNotes.svelte': ['text'],
};

/** Boxes that hold no text, or a password, which has its own rule. */
const NO_TEXT = /type="(checkbox|radio|file|password|date|number|hidden)"/;

function boxes(source: string): string[] {
	const found: string[] = [];
	for (const start of source.matchAll(/<(?:input|textarea)\b/g)) {
		let depth = 0;
		let end = start.index;
		for (; end < source.length; end += 1) {
			if (source[end] === '{') depth += 1;
			else if (source[end] === '}') depth -= 1;
			else if (source[end] === '>' && depth === 0) break;
		}
		found.push(source.slice(start.index, end));
	}
	return found;
}

describe('the text boxes', () => {
	it('stop at the limit of what they send, or say why not', () => {
		const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
			(file) => file.endsWith('.svelte') && !/Test(Harness|StandIn)\.svelte$/.test(file),
		);
		const unlimited = files.flatMap((file) =>
			boxes(readFileSync(join(SRC, file), 'utf8'))
				.filter((box) => !NO_TEXT.test(box) && !/\bmaxlength=/.test(box))
				.map((box) => /(?:bind:)?value=\{([^}]*)\}/.exec(box)?.[1] ?? '')
				.filter((held) => !WITH_NONE[file]?.includes(held))
				.map((held) => `${file}: ${held}`),
		);
		// `longest` says nothing of a field it does not find, which is no limit.
		const missed = files.flatMap((file) =>
			boxes(readFileSync(join(SRC, file), 'utf8'))
				.map((box) => /\bmaxlength=\{([^}]*)\}/.exec(box)?.[1])
				.filter((limit) => limit !== undefined)
				.filter((limit) => {
					const [, operation, field] = /\blongest\('(\w+)', '([^']+)'\)$/.exec(limit) ?? [];
					return !field || !longest(operation as OperationName, field);
				})
				.map((limit) => `${file}: ${limit}`),
		);
		expect(missed).toEqual([]);
		expect(files.length).toBeGreaterThan(50);
		expect(unlimited).toEqual([]);
	});
});

import { describe, expect, it } from 'vitest';
import { cutToFit, longest } from './longest.js';

describe('longest', () => {
	it('reads the limit each text box is held to from the Catalogue', () => {
		expect(longest('add_loose_item', 'text')).toBe(2000);
		expect(longest('plan_words', 'words')).toBe(2000);
		expect(longest('set_planned_words', 'words')).toBe(2000);
		expect(longest('edit_attempt', 'note')).toBe(10000);
		expect(longest('create_tag', 'name')).toBe(200);
		expect(longest('rename_tag', 'name')).toBe(200);
	});

	it('finds a field inside another, and each text of a list', () => {
		expect(longest('save_recipe_version', 'yield.noun')).toBe(200);
		expect(longest('set_as_cooked', 'as_cooked.source.link')).toBe(2048);
		expect(longest('set_food_names', 'names[]')).toBe(200);
	});

	it('says nothing of a field with no limit', () => {
		expect(longest('add_loose_item', 'item_id')).toBeUndefined();
	});
});

describe('cutToFit', () => {
	it('keeps as many characters as the server counts, and none in half', () => {
		expect(cutToFit('🍋🍋🍋', 2)).toBe('🍋🍋');
		expect(cutToFit('🍋🍋', 2)).toBe('🍋🍋');
		expect(cutToFit('tart', undefined)).toBe('tart');
	});
});

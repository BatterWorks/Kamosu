import type { GetRecipeOutput } from '#lib/api/catalogue.js';

/**
 * The occurrence of the Version a cooking is pinned to in `get_recipe`'s
 * answer, or the head where the Branch no longer holds it. Setting a recipe's
 * Language holds its Version a second time, and the answer lists occurrences
 * oldest first: the later one words its nouns, amounts and Step uses in the
 * Language the recipe has now, as the Core's `cooked_language` reads it
 * (#737, #754). The cooking screen and the diary both read it here, so they
 * cannot drift apart again.
 */
export function cookedVersion(
	recipe: GetRecipeOutput,
	versionId: string | undefined,
): GetRecipeOutput['versions'][number] | undefined {
	return (
		recipe.versions.findLast((each) => each.version_id === versionId) ?? recipe.versions.at(-1)
	);
}

---
title: Search and Tags
description: Find a recipe by any word in it, narrow the list by Cookbook, cooking or tag, and tag recipes with your own words.
describes:
  - src/core/search.rs
  - src/core/search_words.rs
  - src/core/tags.rs
  - ui/src/routes/recipes/+page.svelte
  - ui/src/routes/recipes/FilterList.svelte
  - ui/src/routes/settings/tags/
sidebar:
  order: 9
---

Kamosu finds a recipe by any word in it, and by words of your own that you
put on it, called tags. This page goes from searching to tagging and tidying
your tags.

## Search

Tap **Recipes** at the foot of the screen, then the box
*Name, ingredient, step…* at the top, and type a word. The list keeps only the
recipes with that word, and shows under each where it found it, such as
*Ingredient: 1 aubergine*.

Type several words to find the recipes that have all of them, in any order:
*noodles peanuts* finds one with noodles in its name and peanuts in a step.
Accents, capitals, hyphens and quotation marks make no difference, and *boeuf*
finds *bœuf*.

![Recipes on a phone with aubergine typed in the search box: 1 found, Summer ratatouille, sliced and baked, with Ingredient 1 aubergine under it](../pictures/search-and-tags/search.png)

**Home** has the same box.

> [!NOTE]
> Some Kamosus also search by meaning, so *something with aubergines* finds
> a recipe that never says the word. The person who runs your Kamosu turns
> that on.

## Narrow the list

Three buttons sit under the search box:

- **Cookbooks** shows only one Cookbook's recipes, such as yours, or Mum's.
- **Cooked or not** shows recipes you never cooked, cooked without saying,
  would cook again, would change or wouldn't cook again. Tick as many as you
  like.
- **Tags** shows only the recipes with one tag.

Tap one, then your choice. **Cookbooks** and **Tags** close by themselves;
after **Cooked or not**, tap **Done**.

![Cookbooks open over Recipes: Shows only the recipes of the one you tap, then Mine and Mum's, and Show all recipes and Done](../pictures/search-and-tags/filter-cookbooks.png)

![Cooked or not open over Recipes: Shows recipes that match any you tick, then Never cooked, Cooked, not rated, Would cook again, Would change something and Wouldn't cook again, and Show all recipes and Done](../pictures/search-and-tags/filter-cooked.png)

![Tags open over Recipes: Shows only recipes with the tag you tap, then Dessert 6, Weeknight 6, Instagram 4 and more, each with how many recipes have it](../pictures/search-and-tags/filter-tags.png)

Your choice then shows as a dark button above the list, such as *Mum's ✕*.
Tap it to show every recipe again. The search box's **✕** clears the search.

Tick **Only ones I wrote or cooked**, beside the count, to hide the recipes
you have neither written nor cooked.

## Tag a recipe

A tag is your own word for a recipe, such as *weeknight* or *too spicy*. Open
the recipe and scroll to **Tags**, then tap **Add a tag**. Tap a tag you
already use, or type a new word and tick **Create the tag**, with your word.
Tap **Done**. A tag holds up to 200 characters.

![Add a tag open on a recipe: the box Search tags, or type a new one, then Baking, Dessert, Drinks and the other tags with their counts, and Done](../pictures/search-and-tags/add-tag.png)

Tap a tag on a recipe to see every recipe with it.

## Tidy your tags

Open **Settings**, then **Tags**. Each tag shows how many recipes have it,
including other people's that you can see. A change here leaves theirs alone.

![Tags in Settings: A change here reaches every recipe of yours with the tag, then Baking, Dessert, Drinks and the others, each with how many recipes have it](../pictures/search-and-tags/tags.png)

Tap one to:

- rename it: tap its name, type the new one, and tap **Save the name**;
- **See its recipes**;
- **Merge into another tag**, so its recipes take the other tag instead;
- **Delete this tag…**.

![A tag open in Settings: Baking, On 3 recipes. Tap the name to change it, See its 3 recipes, Merge into another tag, and Delete this tag](../pictures/search-and-tags/tag.png)

## Next

[Share a recipe with someone outside](/en/cook/share-a-recipe/) is the page
after this one.

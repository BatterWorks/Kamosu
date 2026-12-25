---
title: Versions and History
description: Change a recipe, read every version it went through, put an older one back, start a variation, and translate it.
describes:
  - src/core/recipes.rs
  - src/core/translation.rs
  - ui/src/routes/recipes/[branchId]/
  - ui/src/lib/Unsaid.svelte
  - ui/src/lib/unsaid.svelte.ts
sidebar:
  order: 5
---

Kamosu never writes over a recipe. Each time someone saves a change, the
recipe gets a new version, and the old one stays in its History. This page
goes from changing a recipe to reading, cooking and putting back the
versions before it.

## Change a recipe

Open the recipe, tap **More**, then **Edit this recipe**.

![More for this recipe open on a phone: Edit this recipe, See older versions, Translate this recipe, Print this recipe and Delete this recipe](../pictures/versions-and-history/more.png)

![A recipe being changed on a phone: Cancel, Editing and Save at the top, then the title, the photograph, Prep time, Cook time, Makes and Ingredients](../pictures/versions-and-history/editing.png)

Change what you need. Each ingredient and each step is a box of its own;
**Add a line**, under the ingredients, adds one. Then tap **Save** at the top.
**Cancel** leaves the recipe as it was.

Kamosu asks what to save:

- **Onto your** and the recipe's name, such as *Onto your Sunny Side
  Shakshuka*: a new version of it, the usual choice;
- **As a variation beside it**: a second recipe, the first staying as it was
  (see *Start a variation* below).

You can also name this version and say what changed, both optional. Tap
**Save onto mine**.

![This will save: Onto your Sunny Side Shakshuka, As a variation beside it, Name this version · optional, What changed · optional, and Save onto mine and Back](../pictures/versions-and-history/save.png)

The recipe now reads as you saved it, for you and everyone who cooks it. The
version before is in its History. If you save again within the hour, Kamosu
counts the two saves as one version.

On a slow connection, **Save** reads *Saving…* until Kamosu has answered, and
nothing more can be typed until then. **Cancel** leaves the page at once, but
the save still goes through.

If the save does not go through once you have left, a card at the top of the
page you are on says so, and names the recipe. **Open my changes** brings back
the edit screen with what you wrote, and **Drop my changes** throws it away.
Kamosu keeps your words only while it stays open, so open them before you
close it. Anything else you do to a recipe, such as deleting it or naming a
version, is said the same way when Kamosu could not do it after you left. So
is a change to your diary or your Plan.

If you just chose a photo, **Save** reads *Adding the photo…* until it has
arrived. When a photo could not be kept, Kamosu says so under **Save**: choose
it again, or save without it.

If the recipe changed while you were editing, on another device or by
someone who shares your Cookbook, Kamosu tells you when you save. It says who
saved it and when, and lists what changed: the words before are struck
through, the words now are under them.

![This recipe changed while you were editing, on a phone: You saved it on another device at 12:00, Prep time 10 min and now 15 min, Cook time 20 min and now 35 min, then Keep my version, Start again from the newer one and Back to editing](../pictures/versions-and-history/changed-meanwhile.png)

- **Keep my version** saves what you wrote. The other changes leave the
  recipe, and stay in its History.
- **Start again from the newer one** opens the newer recipe to edit. What you
  typed is lost.
- **Back to editing** saves nothing yet, so you can write the other changes
  into yours.

If you had already left the page, the card at the top says that it changed.
**See what changed** opens your edit with this same question.

> [!NOTE]
> A recipe from someone else's Cookbook, such as one you cook in a shared
> Kitchen, is theirs to change. When you change it, Kamosu makes you a copy in
> your own Cookbook, and theirs stays as it is. The same goes for a recipe
> someone sent you. Your copy is the one you open from then on, under the
> same Tags, and on your Shopping List and Plan it takes the original's place.

## Read the History

Tap **More**, then **See older versions**. **History** lists every saved
version, newest first: who saved it, when, and what they wrote about the
change. *The recipe now* marks the one you see when you open the recipe, and
*You cooked this* the versions you cooked.

A recipe with copies or translations shows them in the same History, each on
its own coloured line, such as *Mum's (French) as it is now* beside yours.

![History on a phone: Every saved version of Floating islands, newest first, with the recipe now, Name this version, the English version for Lucía and the first French one](../pictures/versions-and-history/history.png)

To give a version a name you will recognise, such as *Sunday version*, tap
**Name this version** under it, type the name, and tap **Save the name**.

## Read an older version

Tap a version in the History. Kamosu shows the recipe as it was then, and
says at the top what is different in the recipe now, such as
*5 ingredients*. Each difference is marked in the recipe below: *Added since*
for a line written later, *Taken out since* for one removed. **Hide the marks**
reads it plain.

![An older version of Floating islands: Different in the recipe now: 5 ingredients, Hide the marks, Cook this version, Put this version back, Start a variation from it, then the ingredients with Added since and Taken out since marks](../pictures/versions-and-history/older.png)

Four buttons sit under it:

- **Cook this version** cooks it as it was, without changing the recipe.
- **Put this version back** makes it the recipe again.
- **Start a variation from it** makes a second recipe from it.
- **See all versions** goes back to the History.

## Put an older version back

Tap **Put this version back**. Kamosu says what will happen: the recipe
becomes what it was on that day, as a new version on top. Tap **Put it back**.

![Put this version back: Sunny Side Shakshuka becomes what it was on 22 Nov 2026 again, as a new version on top. The History keeps every version, then Put it back and Back](../pictures/versions-and-history/put-back.png)

Nothing is lost: the version you replaced stays in the History too.

## Start a variation

A variation is a second recipe of the same dish, such as a pan-seared steak
beside the oven-finished one. Open a version from the History, tap
**Start a variation from it**, name it under **Call the variation**, and tap
**Start the variation**. The first recipe stays exactly as it is.

![Start a variation from it: A second Sunny Side Shakshuka, starting from this version. The first stays exactly as it is., the box Call the variation, and Start the variation and Back](../pictures/versions-and-history/variation.png)

A recipe with variations, or with other people's copies, says so at the top,
such as *This recipe, 2 versions*. Tap another to read it: the lines it does
not share with yours are marked.

![A T-bone steak recipe headed This recipe, 2 versions, with Yours and Pan-seared side by side and Tap another version to read it](../pictures/versions-and-history/two-versions.png)

## Translate a recipe

Tap **More**, then **Translate this recipe**. Scroll down to
**Translate this recipe** and tap the language you want, such as
**Into French**.

![Language and Translate this recipe on a phone: the recipe's language, English, then Into French, Into Spanish and Into Dutch, and Done](../pictures/versions-and-history/translate.png)

The editor opens, headed *Translating into French*, holding the recipe's
own words. Write each one in French, then tap **Save** at the top, and
**Save the translation**.

A translation is a recipe of its own in the same family: cooking it counts as
cooking this dish. The recipe then offers **Read it in French** at the top,
and the translation says when the recipe it came from has changed since.

The same panel says which language the recipe is written in. If Kamosu
guessed wrong, tap the right one. Kamosu reads the ingredients in the
language you chose, keeping any amounts you corrected by hand. Other copies
and variations keep their own language and amounts.

## Next

Kamosu is better with people to cook with.
[Kitchens and Cookbooks](/en/cook/kitchens-and-cookbooks/) is the page after
this one.

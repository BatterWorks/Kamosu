---
title: Add a recipe
description: Bring a recipe into Kamosu from a web page, a photo, a PDF, a video, text you copied or your phone's Share menu, or write it yourself.
describes:
  - src/core/sharing.rs
  - src/core/originals.rs
  - src/web_import.rs
  - ui/src/routes/import/
  - ui/src/routes/imports/
  - ui/src/lib/adding/
  - ui/src/routes/settings/SentToAgent.svelte
sidebar:
  order: 2
---

Every recipe you add goes into your Cookbook, and the people you cook with see
it there. This page goes through each way in, from the button that starts them
all.

## Open Add a recipe

Tap **Add a recipe**, at the top of **Home** or **Recipes**. A panel rises with
every way in.

![Add a recipe open on a phone: From a web page, From a recipe file and Write it yourself, then under Kamosu's AI reads it for you · a few minutes: From a photo of a page, From a PDF, From text you copied and From a video](../pictures/add-a-recipe/add.png)

The ways at the top are quick: Kamosu does them itself, in a second. The ways
under *Kamosu's AI reads it for you · a few minutes* go to Kamosu's AI agent,
which reads what you give it and writes the recipe. That takes a few minutes,
and you can leave meanwhile.

If you go to another page before Kamosu has answered, you stay there, and the
recipe is on **Recipes** once it is made. If it could not be added, a card at
the top of the page you are on says so. For text or an address you gave,
**Copy what I wrote** on the card gives it back.

If you only pressed **Back** in the panel, it says there what could not be
added, and what you typed is still in its box.

A PDF, text or web page Kamosu read for you to check is not added until you
have checked it. Leave before that, and the card asks you to add it again.

> [!NOTE]
> The AI agent is something the person who runs your Kamosu sets up. Without
> it, the panel shows no AI group: **From a PDF** and **From text you copied**
> are in the quick list, Kamosu reads them itself, and you check what it made
> before the recipe is kept. There is no **From a photo of a page** and no
> **From a video**.

## From a web page

Copy the address of a page with a recipe on it. Tap **From a web page**, paste
the address into *The page's address*, and tap **Add this recipe**.

![From a web page on a phone: the box The page's address and the button Add this recipe](../pictures/add-a-recipe/web-page.png)

Kamosu reads the page and opens the recipe it made, with a link back to the
page it came from. A total time, or the whole of *4 to 6 servings*, is in the
recipe's Note. A page with no recipe Kamosu can read goes to the AI agent
instead, and arrives a few minutes later.

## From a photo of a page

A cookbook page or a recipe card. Tap **From a photo of a page** and take the
photo, or pick one you already have. A recipe across several pages takes up to
ten photos: pick them in order, or **Add a page** after the first.

Kamosu shows what you chose and asks **Send this photo to Kamosu's AI
agent?** Tap **Send**.

![Send this photo to Kamosu's AI agent? on a phone: the photo of a handwritten recipe card, Add a page, then Back and Send](../pictures/add-a-recipe/send-photo.png)

**From a PDF** works the same way, for a recipe printed, saved or scanned.

## From text you copied

Copy the whole recipe from wherever it is: a message, a note, a website. Tap
**From text you copied**, paste it into the box, and tap **Send**.

![From text you copied on a phone: Copy the whole recipe from anywhere, the box to paste into, and Send](../pictures/add-a-recipe/paste.png)

## From a video

A cooking video on YouTube, Instagram or TikTok. Copy the video's link, tap
**From a video**, paste it into *The video's web address*, and tap **Send**.

![From a video on a phone: Paste the video's link, the box The video's web address, and Send](../pictures/add-a-recipe/video.png)

## While the AI agent reads it

After **Send**, Kamosu opens a page that follows what you sent: *Sent*,
*Waiting*, *Reading*, *Ready*. You can leave it. The recipe arrives in your
Cookbook by itself, usually within a few minutes.

When it is ready, the same page says what the agent made, under
**Needs you**: *Have a look at* the recipe, what *The AI agent left undone*,
such as an oven temperature the video never gave, and what
*The AI agent was not sure of*. Tap the recipe's name to open it.

![A finished read on a phone: The link you brought in, 1 recipe is on your shelf, then Needs you, Have a look at Soft and fluffy banana bread cookies, The AI agent left undone with three things the video did not give, and The AI agent was not sure of](../pictures/add-a-recipe/report.png)

If *Waiting* turns red and says *Kamosu's AI agent isn't answering right
now*, let whoever runs your Kamosu know. **Stop the AI agent** cancels the
read.

Everything you sent to the AI agent is listed in **Settings**, under
**Sent to the AI agent**: each one, newest first, and how it ended. Tap the
recipe's name under one that worked to open it. If you send one again, choose
another photo or PDF, or tap **Paste the text instead**, and Kamosu could not do
it, it says so under that line, and a text you pasted is still in its box. If you have left the page, a card at
the top of the page you are on says so.

![Sent to the AI agent on a phone: All, Didn't work and Still working, then each thing sent, such as a web link, with Made and the recipe's name](../pictures/add-a-recipe/sent.png)

The recipe it made ends with a box from *Kamosu's AI agent*. If something is
wrong or missing, **Read it again** has the agent read the same photo, text or
page once more. The recipe as it was stays in its History.

## From a recipe file

A recipe someone sent you from their Kamosu, as a file. Tap
**From a recipe file** and pick the file. Kamosu brings the recipe in, with
every version the file carried, and opens it.

## Write it yourself

Tap **Write it yourself**, type the recipe's name under
**What is it called?**, and tap **Write a recipe**.

![Write it yourself on a phone: What is it called? and Write a recipe](../pictures/add-a-recipe/write.png)

Kamosu makes the recipe, with nothing in it yet, and opens it. To fill it
in, tap **More**, then **Edit this recipe**: the photograph, how long it
takes, what it makes, the ingredients one per line, and the steps.

![A new recipe called Granola, empty, with More for this recipe open: Edit this recipe, See older versions, Translate this recipe, Print this recipe and Delete this recipe](../pictures/add-a-recipe/new-recipe.png)

![The new recipe in the editor: Cancel, Editing and Save at the top, Have the recipe as text already? with Paste it, Kamosu sorts it out, then the title, Add a photograph, Prep time and Cook time](../pictures/add-a-recipe/editing.png)

If you have the recipe as text already, the editor offers
**Paste it, Kamosu sorts it out** at the top: paste it there, and Kamosu fills
in what it can. Each ingredient and each step is a box of its own:
**Add a line** and **Add a step** add one, and Return in a box starts the
next.

Tap **Save** at the top when you are done. Kamosu asks what to save: leave
**Onto your** and your recipe's name picked, and tap **Save onto mine**.
[Versions and History](/en/cook/versions-and-history/) says what the other
choice does.

![This will save, for a recipe renamed Honey granola: Onto your Honey granola, As a variation beside it, Name this version and What changed, both optional, and Save onto mine and Back](../pictures/add-a-recipe/save.png)

## From your phone's Share menu

You can send a recipe to Kamosu without opening it first, from the **Share**
button in Safari, Instagram, Photos or any other app.

**On Android**, once Kamosu is on your Home screen it is in every app's Share
menu, with nothing to set up. [Your first day](/en/cook/your-first-day/) says how to
put it there.

**On an iPhone**, a Shortcut puts it there. Open **Settings**, then
**Save from your phone**, and follow its three steps:

1. **Choose what the agent reads**: **Only what Kamosu can't read alone**, or
   **Everything**, recipe sites included.
2. Tap **Make the code**. Kamosu shows a setup code once. Copy it.
3. Tap **Get the Shortcut**, then **Set Up Shortcut**, paste the code when it
   asks, and tap **Add Shortcut**.

![Save from your phone on a phone: 1 Choose what the agent reads, 2 Make your setup code with Make the code, 3 Install the Shortcut with Get the Shortcut](../pictures/add-a-recipe/save-from-phone.png)

From then on, tap **Share** in any app and choose **Add to Kamosu**.

A recipe another cook shared with you from Kamosu arrives whole, with its
History, whichever you chose for the agent.

## Next

Your recipe is in. [Cook a recipe](/en/cook/cook-a-recipe/) is the page after
this one.

---
title: Using it offline
description: Keep your recipes on your phone, cook with no connection, and know what waits until you are back online.
describes:
  - ui/src/lib/offline/
  - ui/src/service-worker/
  - ui/src/routes/settings/device/
  - src/core/cooking.rs
sidebar:
  order: 12
---

A kitchen often has the worst signal in the house. Kamosu keeps a copy of
your recipes on your phone, so you can cook with no connection at all. This
page goes from getting that copy to cooking offline.

## Get your recipes onto your phone

The first time you open Kamosu on a phone, **Home** says
*Your library isn't on this phone yet*, with how many recipes and how much
space they take, pictures included. Tap **Fetch it now**, or
**When I'm on wifi** to wait. On wifi, Kamosu fetches them by itself.

While it works, the box counts the recipes fetched: *Fetching your library ·
16 of 40*. It takes a minute or so. When it is done, the box goes away, and
Home may then ask you to keep Kamosu on your phone: see
[Your first day](/en/cook/your-first-day/).

> [!NOTE]
> On an iPhone, Safari deletes the copy after 7 days without a visit. Put
> Kamosu on your Home screen and it stays: see
> [Your first day](/en/cook/your-first-day/).

## See what is on your phone

Open **Settings**, then **This device**, under **You**. Under
**Offline copy**, Kamosu says how many recipes are on the phone and when
they were last brought up to date. It counts recipes as **Recipes** does,
one for each, though the phone also keeps each one's translations and other
people's copies.

![This device on a phone: Offline copy with how many recipes are on this phone and when it was updated, Bring it up to date, then Home screen](../pictures/using-it-offline/device.png)

Kamosu keeps the copy up to date by itself whenever you open it with a
connection, fetching each recipe added or changed since. **Bring it up to
date** does it now, such as just before you go somewhere with no signal. It
then says *Checked just now: your library is up to date*, that Kamosu could
not be reached, or that the phone has no storage left.

When Kamosu itself is updated, the phone lets go of its copy of the recipes
and fetches it again at once, wifi or not. The pictures stay, so it is
quick. Until it is back, the box at the top says *Fetching your library*,
and offline Kamosu says *Your library isn't on this phone yet, only what
you've opened*.

## When the phone is full

With no storage left, Kamosu cannot keep the whole copy. It says *This
phone has no storage left for your library. Free some up, then fetch it
again*. Delete something you no longer need on the phone, then tap
**Fetch it now**, or **Bring it up to date** in **Settings**. Until then
Kamosu works as usual with a connection, and what you save is saved.
Offline, a recipe may be missing: when one has changed and the phone cannot
keep the new one, it lets go of the old one.

## Cook with no connection

When the connection goes, Kamosu says *You're offline* at the top, and goes
on working from the copy. **Got it** puts the box away. Open a recipe from
**Home** and cook it as usual: the amounts,
ticking off ingredients, timers and the steps all work.

A recipe planned for more or fewer people opens as written, and says
*Scaling needs Kamosu to be reachable*.

What you do while offline is kept on the phone and sent once you are back:
your cookings, your notes and photos in the diary, your Plan and your
Shopping List.

If you go on with the same cooking on another device meanwhile, what you did
there last stays. A cooking you threw away, finished or noted on the phone
before you picked it up on the other device is left as that device has it.
A cooking you did whole on the phone stays in the diary as one of its own,
beside one you started on the other device afterwards.

## What waits for a connection

Some things need Kamosu itself, so they wait until you are back online:
changing a recipe, adding one, sharing, and anything sent to the AI agent.
Their buttons say so, such as *Editing waits for the server*.

Offline, **Shopping** shows the list as Kamosu last had it with a
connection, which the copy on your phone keeps. A phone that has never had it
says *Your list isn't on this phone yet*, and the list waits until you are
back online.

> [!CAUTION]
> Signing out removes the copy, and anything still waiting to be sent. Kamosu
> warns you first if something has not reached it yet.

## Next

That is the cook's guide. [What Kamosu is, and is not](/en/ideas/what-kamosu-is/)
says what Kamosu is for, and what it leaves out on purpose.

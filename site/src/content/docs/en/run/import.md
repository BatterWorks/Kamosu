---
title: Bringing recipes from another app
description: Import the export file of Mealie, Paprika, Tandoor, Crouton and other recipe apps into Kamosu, and what happens when you import it again.
describes:
  - src/other_apps.rs
  - src/mealie.rs
  - src/mealie_backup.rs
  - src/paprika.rs
  - src/tandoor.rs
  - src/crouton.rs
  - src/schema_org.rs
  - src/bar_assistant.rs
  - src/kitchenowl.rs
  - src/core/imports.rs
  - src/core/limits.rs
  - ui/src/routes/settings/import/
sidebar:
  order: 11
---

Kamosu reads the export file of ten other recipe apps, works out which app
made it, and puts every recipe it holds into your Cookbook. Importing the same
file again matches what is already there instead of doubling it, so you can
import once to try Kamosu and again on the day you move.

Each person imports into their own Cookbook. An Operator importing for
someone else signs in as them, or gives them this page.

## What Kamosu reads

| App | The file to bring |
| --- | --- |
| Mealie | Its recipe export, a `.zip`. Or a whole Mealie backup `.zip`, which also brings each recipe's *I Made This* history and its meal plan |
| Paprika | Its export, a `.paprikarecipes` file |
| Tandoor | Its *Default* export `.zip`, or its *Recipe Sage* `.json` |
| Crouton | Its library `.zip` of `.crumb` files, or one `.crumb` |
| Nextcloud Cookbook | Its folder of recipes, as a `.zip` |
| RecipeSage | Its JSON-LD `.json` export |
| Recipya | Its JSON export `.zip` |
| CookCLI | Its schema.org `.json` files, one alone or zipped together |
| Bar Assistant | Its JSON Schema or JSON-LD export `.zip` |
| KitchenOwl | Its household export, a `.json` file |

A file Kamosu does not know, or an app's export in a shape Kamosu was not
tested with, lands nothing, and Kamosu says why.

## What you need

- **An account on Kamosu.**
- **The export file**, made by your old app, on the device you import from.
  Each app's own documentation says where its export is.
- **Behind a reverse proxy, room for the file.** nginx refuses anything over
  1 MB unless told otherwise, as
  [HTTPS and a reverse proxy](/en/run/https/#another-proxy-than-caddy) shows.

## 1. Import the file

In Kamosu, open **Settings › Import from another app**. Press **Choose an
export file** and pick the file, or drop it onto **Drop your export here** on
a computer.

**You should see** *Sending…* with its size, *Looking inside the file…*, and
then a report: how many recipes arrived, and what each app's export held that
Kamosu left out, such as ratings, extra photos or a tag longer than 200
characters. A recipe whose title is longer than 200 characters arrives with it
shortened, and the whole title at the top of its note. An amount it makes, or a
source, that is too long to keep is in the note too.

**If you see something else:**

| What you see | What it means | What to do |
| --- | --- | --- |
| Kamosu does not know the file | It is not one of the exports above, or not in a shape Kamosu reads | Check it is the export file itself, not a folder or a backup of the whole app. **Ask for it on GitHub** opens a request for that app |
| A Mealie backup asks which household | The backup holds several households' recipes | Choose one. The upload is kept a day for that |
| A card at the top of another page says the recipes in your file were not brought in | You left the page and Kamosu then refused the file. The card says why | Open **Settings › Import from another app** and bring the file again |
| The upload stops with an error from your proxy | The proxy refuses a file that big | Raise its limit, as above |

**Settings › Import history** keeps each import's report.

## 1, from a terminal

An agent imports the same way, with an Access Key in `$KAMOSU_ACCESS_KEY`, as
[Connecting an agent](/en/run/agents/#from-a-terminal) makes, in two requests: one sends the
file, one imports it. Name your own file in place of `export.zip`:

```sh
curl -s -X POST http://localhost:5266/api/uploads \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" --data-binary @export.zip
```

**You should see** `{"ok":true,"result":{"upload_id":"u_…"}}`.

```sh
curl -s -X POST http://localhost:5266/api/op/import_from_another_app \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" -H 'Content-Type: application/json' \
  -d '{"upload_id":"u_…"}'
```

**You should see** `{"ok":true,"result":{"job_id":"j_…"}}`. Ask how it went
with that `job_id`, again every few seconds until it says `completed`: a big
export takes a while.

```sh
curl -s -X POST http://localhost:5266/api/op/get_job \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" -H 'Content-Type: application/json' \
  -d '{"job_id":"j_…"}'
```

**You should see** `"status":"completed"` and, under `result`, `arrived`
listing each recipe with its `title` and `"status":"created"`, and
`left_out` listing what Kamosu did not bring. A file Kamosu does not know
answers `refused` with the reason instead.

## 2. Check the recipes arrived

Open **Recipes**: the imported recipes are there, in your Cookbook, with
their photos where the export held them. From a terminal, `search_recipes`
lists them:

```sh
curl -s -X POST http://localhost:5266/api/op/search_recipes \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" -H 'Content-Type: application/json' -d '{}'
```

**You should see** each imported recipe's title.

## Importing again

Run the same import again, with the same file or a newer export from the same
app. Kamosu knows each recipe by the old app's own id, or by its name and web
address where the app gives none:

- a recipe it already brought, unchanged, is matched and left alone;
- one changed in the old app since is *offered*, never written over: the
  import's report, in **Settings › Import history**, lists it waiting for a
  tap to keep the old app's version as the recipe's next version;
- one new in the old app arrives as a new recipe.

If you renamed a recipe in Tandoor, Recipya or CookCLI since the last import,
it arrives as a new recipe. Delete the one you don't want.

From a terminal, the first two show in `get_job`'s result as
`"status":"unchanged"` under `arrived`, and under `offered`.

## Other ways in

One recipe at a time, a cook brings a web page, pasted text, a PDF or a
recipe file from another Kamosu with **Add a recipe** on **Recipes**. With a
[Runner](/en/run/runner/), also a photo of a cookbook page, a scanned PDF or a
cooking video.

## What next

[Running a Demo](/en/run/demo/), or [Security and the Security
Record](/en/run/security/).

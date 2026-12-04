---
title: Meaning Search
description: Turn on searching by what a recipe is about, what it costs your machine, and how to turn it off.
describes:
  - src/meaning.rs
  - ui/src/routes/settings/meaning/
sidebar:
  order: 7
---

Searching by words works from the first minute. **Meaning Search** finds a
recipe by what it is about, so "that thing with aubergines" finds a recipe
that never says aubergine. Each result says whether it matched on words or on
meaning.

It needs a model, Google's EmbeddingGemma, which Kamosu does not ship and
does not download until an Operator accepts Google's terms for it. The model
runs on your own machine: no recipe leaves it.

## What it costs

- **About 220 MB of disk**, in `model/` in the data folder.
- **A few hundred megabytes of memory** once the model is loaded.
- **A first index build of a few minutes** on a small machine for a library
  of about a hundred recipes. After that, each changed recipe is caught up
  within a minute.
- **One download** from Hugging Face, of one fixed version of the model.

An instance that leaves it off pays none of this.

## What you need

- **An Operator's account.** Only an Operator turns it on or off, for
  everyone.
- **Internet access from the machine**, for the download.

## 1. Turn it on

Kamosu offers it where it is useful: the first time an Operator's search
finds nothing.

1. In **Recipes**, search for a word no recipe holds, such as `zzzz`.
2. Under the empty result, Kamosu says *Meaning search finds a recipe you
   describe instead of name*, with the download's size. **Read the Gemma
   terms** and **Read the prohibited use policy** open Google's two pages.
3. Press **Turn it on**. That accepts the terms for this instance.

**You should see** *Accepting the terms…*, *Fetching the model…*, then
*Reading your recipes…*, and at the end *Meaning search is on. Try that
search again.*

Once the offer has been answered, with **Turn it on** or **No thanks**,
**Settings › Meaning Search** is where it is turned on and off.

### From a terminal

Three requests, with a Session opened as
[The first account and inviting people](/en/run/first-account/) shows. The
first accepts Google's terms, so read them first:
[the Gemma terms](https://ai.google.dev/gemma/terms) and
[the prohibited use policy](https://ai.google.dev/gemma/prohibited_use_policy).

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/accept_meaning_search_terms \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `{"ok":true,"result":{"state":"accepted"}}`.

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/download_meaning_model \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `{"ok":true,"result":{"job_id":"j_…"}}`. The download runs
in the background. Ask how it goes with that `job_id`:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/get_job \
  -H 'Content-Type: application/json' -d '{"job_id":"j_…"}'
```

**You should see** `"status":"running"` with a `progress` count while it
downloads, then `"status":"completed"`. Ask again every ten seconds or so
until it says so. Then build the index:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/build_meaning_index \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** a `job_id` again. Follow it with `get_job` in the same
way until it is `completed`.

## 2. Check it is on

**Settings › Meaning Search** says *On, using EmbeddingGemma-300M (4-bit).*

From a terminal:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/meaning_search_status \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `"on":true`, `"model_present":true` and `"state":"on"`.

**If you see something else:**

| What you see | What it means | What to do |
| --- | --- | --- |
| The download's Job ends `failed` | The machine could not reach Hugging Face, or the disk is full | Check the machine reaches `https://huggingface.co`, and `df -h` for room, then turn it on again |
| `"state":"declined"` | Someone pressed **No thanks** | **Settings › Meaning Search**, **Turn it on** |
| `"recipes_not_yet_indexed"` above 0 | Recipes changed since the last index | Nothing: Kamosu catches up within a minute |

## Turning it off

In **Settings › Meaning Search**, press **Turn it off**. From a terminal:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/turn_off_meaning_search \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `{"ok":true,"result":{"state":"accepted"}}`: off, with the
terms still accepted. `meaning_search_status` then answers `"on":false`.

Search goes back to words alone, and the index is thrown away. It is built from the recipes, so
nothing is lost. The model stays on disk and the terms stay accepted, so
turning it on again needs no download.

To get the disk back too, turn it off, stop Kamosu, delete `model/` from the
data folder (`sudo rm -r kamosu-data/model` in Kamosu's folder, or
`podman unshare rm -r kamosu-data/model` with rootless Podman), and start it
again. Turning it on again then downloads the model again.

## What next

[Connecting an agent, and what a key can do](/en/run/agents/).

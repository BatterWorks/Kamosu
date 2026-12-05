---
title: Running a Demo
description: Run a public Kamosu that anyone can open signed in, with a ready-made library that puts itself back every day.
describes:
  - src/core/demo.rs
  - src/sample_library.rs
  - sample-library/
sidebar:
  order: 12
---

A *Demo* is a Kamosu for showing Kamosu to strangers, like
[the live one](https://kamosu.battercloud.cc). Anyone who opens it arrives
signed in, with nothing to type, as Camille, who runs it, so every screen
opens. Cooking, planning and shopping save. Anything else that would change
the library, reach beyond it or do work for a visitor is refused with a note
that this is a Demo: writing or importing a recipe, uploading a photo,
fetching a link, accounts, keys, Kitchens and every Operator setting.

It holds the *Sample Library*: a family's library of about 40 recipes with
their versions, cookings, a Meal Plan and a shopping list, every date moved
forward so it reads as recent. **Add a recipe** replays four ready examples
of the AI agent reading a recipe, since no model runs.

> [!CAUTION]
> **A Demo erases its library** when it starts and every day at 04:00 UTC,
> and puts the Sample Library in its place. Never turn it on for a Kamosu you
> keep recipes in. Give it a data folder of its own.

## What you need

- **A machine with Docker or Podman that runs no other Kamosu**, as for
  [Install with Docker or Podman](/en/run/install/). The steps below name the
  container `kamosu` and use port 5266, as the install page does, so they
  would reach and remove a Kamosu already there.
- **HTTPS at a public address**, as
  [HTTPS and a reverse proxy](/en/run/https/) sets up. Visitors stay signed in
  by the same cookie as anyone else, which a browser sends only over HTTPS.
  `https://demo.example.com` below stands for yours.

## 1. Start it once as an ordinary Kamosu

Meaning Search must be on before the Demo starts: a Demo refuses to turn it
on, and keeps it through its daily cleaning. Without it, the Demo searches by
words only, and you can skip to step 2.

1. Start Kamosu on the Demo's own data folder exactly as
   [the install page](/en/run/install/) does, in a folder of its own, such as
   `~/kamosu-demo`, and create the first account, from a terminal as in its
   *Without a browser*. The Demo erases that account with the rest of the
   library.
2. Turn Meaning Search on, as [Meaning Search](/en/run/meaning-search/) shows.
3. Remove the container: `docker rm -f kamosu`, or `podman rm -f kamosu`.

## 2. Start it as a Demo

Start it again on the same folder with two more settings: the one that makes
it a Demo, and its public address, which the Demo's shared recipe builds its
link on.

```sh
cd ~/kamosu-demo
docker run -d --name kamosu-demo --restart unless-stopped \
  -e KAMOSU_DEMO_ERASES_LIBRARY_DAILY=true \
  -e KAMOSU_DEMO_PUBLIC_ADDRESS=https://demo.example.com \
  -v ./kamosu-data:/data -p 5266:5266 battermanz/kamosu:latest
```

With Podman, write `podman` for `docker` here and in step 3, `--restart
always`, and `docker.io/battermanz/kamosu:latest`. With Docker Compose, put the two under
`environment:` in `docker-compose.yml`, as
[Settings and environment variables](/en/run/settings/#setting-one) shows,
and `docker compose up -d`.

## 3. Check it is a Demo

Building the Sample Library takes a few seconds to a minute. Then:

```sh
docker logs kamosu-demo
```

**You should see**, after the lines about the database:

```text
Kamosu 0.7.0 serving on http://0.0.0.0:5266 (data in /data)
This is a Demo (KAMOSU_DEMO_ERASES_LIBRARY_DAILY): anyone arrives signed in, and only cooking and shopping save
Its public address is https://demo.example.com
```

and, when step 1 turned it on, a line saying Meaning Search is on.

```sh
curl -s -X POST http://localhost:5266/api/op/instance_status \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `"demo":true` and a `demo_access_key`. That key reads the
Demo as a visitor's agent does, which checks the Sample Library is in, with
the key in place of `<demo_access_key>`:

```sh
curl -s -X POST http://localhost:5266/api/op/home_shelves \
  -H 'Authorization: Bearer <demo_access_key>' -H 'Content-Type: application/json' -d '{}'
```

**You should see** shelves of recipes, written by the Sample Library's cooks,
such as Camille.

Open the public address in a browser: you arrive on Home, signed in, with the
Sample Library's recipes.

**If you see something else:**

| What you see | What it means | What to do |
| --- | --- | --- |
| No `This is a Demo` line | `KAMOSU_DEMO_ERASES_LIBRARY_DAILY` is not `true` | Check the spelling. Any other value leaves a library alone |
| A line saying `KAMOSU_DEMO_PUBLIC_ADDRESS is not an address starting https:// or http://` | The address lacks `https://`, or holds more than an address | Write it as `https://` and the name, nothing after |
| Visitors land on the sign-in page again and again | The Demo is reached over plain `http://` | Reach it through the HTTPS proxy |

## Counting visits

A Demo can count its visits with [Umami](https://umami.is), cookie-free and
self-hosted. Add both of these to step 2's command:

```sh
  -e KAMOSU_DEMO_UMAMI_SCRIPT=https://umami.example.com/script.js \
  -e KAMOSU_DEMO_UMAMI_WEBSITE_ID=<the website id Umami gave the Demo> \
```

The Demo's pages load that script, and its security policy lets that one
address through. The script must send its counts to its own address, as a
self-hosted Umami does. One setting without the other counts nothing, and the
log says so. An instance that is not a Demo ignores both and sends nothing
anywhere.

## A visitor's agent

A visitor's own AI agent can read the Demo too. The welcome card shows the
Demo's MCP address and a read-only Access Key, the `demo_access_key` above.
Every Kamosu Demo publishes the same key, and an instance that is not a Demo
refuses it.

## Upgrading a Demo

A Demo upgrades as any Kamosu does, as [Upgrading](/en/run/upgrading/) shows,
and builds its Sample Library afresh when it starts. Read the release's
**After upgrading** notes all the same, in case one names a Demo.

## What next

[Security and the Security Record](/en/run/security/).

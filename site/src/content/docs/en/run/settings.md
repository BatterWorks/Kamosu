---
title: Settings and environment variables
description: The eight environment variables Kamosu reads, none of them required, and the Settings an Operator changes from inside Kamosu.
describes:
  - src/config.rs
  - ui/src/routes/settings/instance/
sidebar:
  order: 6
---

Kamosu needs no setting to run: with none, it listens on port 5266, keeps
everything in `/data` and sends nothing anywhere. Eight environment variables
change that, four of them for a public Demo alone. Everything else an
Operator sets from inside Kamosu, under **Settings**.

## The environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `KAMOSU_ADDRESS` | `0.0.0.0` | The address Kamosu listens on, inside the container. |
| `KAMOSU_PORT` | `5266` | The port Kamosu listens on, inside the container. |
| `KAMOSU_DATA_DIR` | `/data` | The folder that holds everything. In a container, leave it and change the folder you mount instead. |
| `KAMOSU_LOG` | `info` | How much Kamosu writes to its log, as a filter such as `warn` for less or `debug` for more. Kamosu writes nothing of its own below `info` today, so `debug` adds little. |
| `KAMOSU_DEMO_ERASES_LIBRARY_DAILY` | unset | `true` makes this instance a public Demo, which **erases its library** when it starts and every day. Never set it on a Kamosu you keep recipes in. See [Running a Demo](/en/run/demo/). |
| `KAMOSU_DEMO_PUBLIC_ADDRESS` | unset | In a Demo only, the address visitors reach it at. |
| `KAMOSU_DEMO_UMAMI_SCRIPT` | unset | In a Demo only, the address of an Umami script that counts visits. |
| `KAMOSU_DEMO_UMAMI_WEBSITE_ID` | unset | In a Demo only, the website id Umami gave it. Needed with the one above. |

An address or a port Kamosu cannot read falls back to the default. A
`KAMOSU_LOG` it cannot read stops it at start, with a log line saying
`KAMOSU_LOG must be a valid tracing filter`. `KAMOSU_DEMO_ERASES_LIBRARY_DAILY`
is on only for the word `true`: anything else leaves the library alone.

### Setting one

**With Docker Compose**, add an `environment:` block to the `kamosu` service
in the `docker-compose.yml` the install page downloaded, indented as `ports:`
is, such as just above `restart:`, then `docker compose up -d`:

```yaml
    environment:
      KAMOSU_LOG: warn
```

**With Docker or Podman**, remove the container and start it again with
`-e` for each variable, before the image's name:

```sh
docker rm -f kamosu
docker run -d --name kamosu --restart unless-stopped \
  -e KAMOSU_LOG=warn \
  -v ./kamosu-data:/data -p 5266:5266 battermanz/kamosu:latest
```

With Podman, the same, as the install page starts it: `podman rm -f kamosu`,
then its `podman run` command with `-e KAMOSU_LOG=warn` before the image's
name. The data folder is kept, as it always is.

**You should see** the setting inside the container:

```sh
docker inspect kamosu --format '{{.Config.Env}}'
```

(`podman inspect` with Podman)

lists `KAMOSU_LOG=warn`. With `warn`, `docker logs kamosu` no longer shows the
lines marked `INFO` that a start writes. The line `Kamosu … serving on …`
still shows: it carries no level. To go back to the default, remove the
block or the `-e`, and start it again the same way.

> [!NOTE]
> To answer on another port, change the port outside the container, not
> `KAMOSU_PORT`: `-p 8080:5266` with Docker and Podman, or `"8080:5266"` in
> `docker-compose.yml`. Kamosu still listens on 5266 inside.

### What Kamosu does not read

- **`HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY`.** Kamosu fetches a recipe's
  page and pictures itself, from public internet addresses only. Through a
  proxy it could not tell whether a link leads into your own network.
- **Forwarded headers** from a reverse proxy, such as `X-Forwarded-For`. See
  [HTTPS and a reverse proxy](/en/run/https/).

## Settings inside Kamosu

An Operator's **Settings** has a group, **This instance**, that a cook does
not see:

| In Settings | What it changes | More |
| --- | --- | --- |
| **People** | Accounts, Operators, invites and recovery links | [The first account and inviting people](/en/run/first-account/) |
| **Backups** | The Backups, taking one now, and carrying on after a restore | [Backups and where the data lives](/en/run/backups/) |
| **Runner and House Notes** | Runner Keys, and the notes every agent's Job follows | [Set up a Runner](/en/run/runner/) |
| **Public address** | The `https://` address every link Kamosu gives out is built on, and where passkeys work | [HTTPS and a reverse proxy](/en/run/https/) |
| **Meaning Search** | Searching by what a recipe is about, as well as its words | [Meaning Search](/en/run/meaning-search/) |
| **Upkeep** | Foods that look alike or that no recipe uses, photographs nothing shows, and reading every ingredient line again after an upgrade | |
| **Instance security record** | Changes to the instance, sign-ins refused in a crowd, keys, for 90 days | [Security and the Security Record](/en/run/security/) |

Each of these is also an operation an agent with an Operator key can call.
[Connecting an agent](/en/run/agents/) says how to make one.

## What next

[Meaning Search](/en/run/meaning-search/).

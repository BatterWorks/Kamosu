---
title: Troubleshooting
description: What to do when Kamosu will not start, will not keep you signed in, shows an old recipe, or an agent cannot connect.
sidebar:
  order: 14
---

Find what you see, then do what its line says. Commands use `docker`; with
Podman, write `podman`. Each page of this guide has a table for its own
steps, linked at the end.

## Kamosu will not start

Read its log first:

```sh
docker logs kamosu
```

| What you see | What it means | What to do |
| --- | --- | --- |
| `cannot open /data`, or `attempt to write a readonly database`, and the container keeps restarting or has `Exited` | The data folder, or files in it, do not belong to user 65532 | Stop Kamosu, run `sudo chown -R 65532:65532 kamosu-data`, or `podman unshare chown -R 65532:65532 kamosu-data` with rootless Podman, then start it again |
| `address already in use` when starting it | Another program holds port 5266 | `docker rm -f kamosu`, since the failed start left the container behind, then start it with `-p 8080:5266`, or another free port, and use that port |
| `NEWER than what this Kamosu understands` | The folder was opened by a newer release than this image | Run the newer image. Never run an older one on that folder |
| `migration … failed` | A change to the database could not be made, and nothing was changed | Go back to the release before, as [Upgrading](/en/run/upgrading/#going-back-to-the-release-before) says, and report it with the log |
| `curl` answers `Connection refused` | Kamosu is not running | `docker ps -a`: `Restarting` or `Exited` means it stopped, and `docker logs kamosu` says why |
| Kamosu stops soon after you log out, with rootless Podman | Linger is off, so the machine ends what you started when you log out | Run the first two commands under [With Podman](/en/run/install/#with-podman) on the install page, then `podman start kamosu`. With a Runner, start its three too: `podman start kamosu-agent-fence kamosu-agent kamosu-runner` |
| Nothing comes back after the machine restarts, with rootless Podman | Podman starts again only containers with `--restart always`, and only with its restart service on | Turn it on as [the install page](/en/run/install/#with-podman) shows |

## Signing in

| What you see | What it means | What to do |
| --- | --- | --- |
| You sign in and land back on the sign-in page | You reach Kamosu over plain `http://` from another device, and the browser refuses the sign-in cookie | Reach it through your HTTPS proxy. See [HTTPS and a reverse proxy](/en/run/https/) |
| The first page said *Welcome back*, not *Set up Kamosu* | Someone or something made the first account before you | The instance holds nothing yet: remove it, empty the data folder and start again. Never keep an instance you did not set up |
| A person forgot their password | | An Operator sends them a **Recovery link** from **Settings › People**. See [The first account and inviting people](/en/run/first-account/#looking-after-accounts) |
| You forgot yours, and you are the only Operator | | `docker exec kamosu /app/kamosu recover "Your name"`, as [The first account and inviting people](/en/run/first-account/#when-you-forgot-your-own-password) shows |
| Passkeys are not offered | Kamosu has no `https://` public address, or it is an IP address | Set one under **Settings › Public address**. See [HTTPS and a reverse proxy](/en/run/https/#4-tell-kamosu-its-address) |
| Passkeys stopped working for everyone | The public address changed | Each person signs in with their password and adds a passkey again |
| An invite or recovery link does not open for the person it was sent to | It carries the address your browser had open, made before a public address was set | Set the public address, then make the link again |

## On a phone

| What you see | What it means | What to do |
| --- | --- | --- |
| A phone still shows an old version of a recipe | Each phone keeps a copy of the library for cooking offline | **Settings › This device** says when it was last brought up to date. **Bring it up to date** does it now |
| Recipes do not open with no signal | The phone has not kept the library, or reached Kamosu over plain `http://` | Reach Kamosu over HTTPS, open it once with a signal, and check **Settings › This device** |

## Agents and the Runner

| What you see | What it means | What to do |
| --- | --- | --- |
| Codex cannot connect to Kamosu | Codex opens the connection the old way, which Kamosu refuses | Start it with the profile that turns on revision 2026-07-28, as [Connecting an agent](/en/run/agents/#codex) shows |
| An agent says the key names nobody | The key is mistyped, ended, or its account was disabled | Make a new key in **Settings › Keys** |
| An agent's write is refused as read-only | The key was made **Read-only** | Make a key without it |
| *Kamosu's AI agent isn't answering right now* on a recipe | A Job waits and no Runner has asked for work in five minutes | Check the Runner, as [Set up a Runner](/en/run/runner/#when-nothing-happens) says |

## Other things

| What you see | What it means | What to do |
| --- | --- | --- |
| An upload stops with an error before Kamosu answers | The reverse proxy refuses a body that big | Raise its limit, as [HTTPS and a reverse proxy](/en/run/https/#another-proxy-than-caddy) shows for nginx |
| A link to a recipe on your own network will not import | Kamosu fetches public internet addresses only, on purpose | Copy the recipe's text and use **From text you copied** |
| Podman shows no health status on an older image | Releases up to 0.5.0 carried no health check Podman reads on amd64 | Upgrade |

## When this page does not have it

- Run `docker logs kamosu` and read the last lines before the trouble began.
- Ask, or report a fault, on
  [GitHub](https://github.com/BatterWorks/Kamosu/issues), with the release
  (**Settings › About Kamosu**), how you run it, and what the log says. Leave
  out anything secret: keys, passwords, and your instance's address if you
  would rather.

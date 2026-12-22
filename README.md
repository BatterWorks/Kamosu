<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/wordmark-dark.png">
    <img src="docs/readme/wordmark.png" alt="Kamosu" width="340">
  </picture>
</p>

<p align="center">
  <a href="https://kamosu.battercloud.cc"><img alt="Live demo" src="https://img.shields.io/badge/live_demo-kamosu.battercloud.cc-e4572e"></a>
  <a href="https://docs-kamosu.battercloud.cc"><img alt="Docs" src="https://img.shields.io/badge/docs-docs--kamosu.battercloud.cc-3d3a8c"></a>
  <a href="https://hub.docker.com/r/battermanz/kamosu"><img alt="Docker Hub" src="https://img.shields.io/docker/v/battermanz/kamosu?sort=semver&label=docker%20hub&color=2496ed"></a>
  <a href="Dockerfile"><img alt="Rootless and distroless image" src="https://img.shields.io/badge/image-rootless_%26_distroless-2ea44f"></a>
  <a href="https://docs-kamosu.battercloud.cc/en/run/agents/"><img alt="MCP 2026-07-28" src="https://img.shields.io/badge/MCP-2026--07--28-1d2b4c"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

# Kamosu

**A self-hosted cookbook that keeps every version of your recipes. Nothing you
change is ever lost, everyone you cook with keeps their own recipes, and your
AI agent can do everything you can.**

Kamosu keeps your recipes and every change ever made to them. Every save is a
new version, so you can open an older one, cook from it, or see line by line
what has changed since. It keeps each time someone cooked a recipe and how it
went, with what they did differently that day, and a change that earned its
place becomes the recipe's next version.

Each person writes in their own Cookbook. Put the people you cook with in a
Kitchen, your household, your parents, a group of friends, and each of you can
open, cook and record how it went for everyone else's recipes, while only the
person who wrote a recipe can change it. Change someone else's, and you get
your own version of it, side by side with theirs.

Everything you can do in the web app, an agent can do over MCP (the Model
Context Protocol), because both are built from the same list of operations.
Kamosu runs on a machine you own, in one container with one folder and one
port, and it sends your data nowhere.

<p align="center">
  <b><a href="https://kamosu.battercloud.cc">&#9654;&nbsp; Try the live demo</a></b>: a family's library of
  about 40 recipes with their history, where you arrive signed in and can cook, plan and shop. It goes
  back to how it was every morning.
</p>

<p align="center">
  <img src="docs/readme/wide-recipe.png" width="880" alt="A recipe on a computer: a sidebar on the left, the photograph across the top, the ingredients and the method in two columns">
</p>
<p align="center"><sub><b>A recipe</b> on a tablet or a computer</sub></p>

<p align="center">
  <img src="docs/readme/wide-cooking.png" width="880" alt="Cooking mode on a tablet: one step in large type, the amounts it uses, a timer, and the next step beside it">
</p>
<p align="center"><sub><b>Cooking mode</b>: one step, what it uses, the next one</sub></p>

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/readme/home-shelves.png" width="260" alt="Home on a phone: recipe shelves for recently added and most cooked">
      <p align="center"><sub><b>Home</b> on a phone</sub></p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/readme/history.png" width="260" alt="A recipe's History on a phone: your first save, your English version and Lucía's change to it, and Mum's French one, with what changed written under each">
      <p align="center"><sub><b>History</b></sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/readme/cooking.png" width="260" alt="Cooking mode on a phone, on one step, with its ingredients to tick off and a timer">
      <p align="center"><sub><b>Cooking mode</b></sub></p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/readme/cooked-changed.png" width="260" alt="A cooking in the diary on a phone: a step reworded to rest the dough overnight, above the line it replaced, and a button to keep it as a new version">
      <p align="center"><sub><b>Cooked</b></sub></p>
    </td>
  </tr>
</table>

## The docs

**[docs-kamosu.battercloud.cc](https://docs-kamosu.battercloud.cc)** is the
manual, and shows the latest release. *Run it* is for whoever installs and
looks after Kamosu: installing, HTTPS, inviting people, upgrading, Backups,
settings, Meaning Search, agents, a Runner, imports, a Demo, security and
troubleshooting. *Cook with it* is for everyone who cooks from it.

## What you get

- **Cook from your phone, offline.** Cooking mode walks you through the steps
  with the amounts each step needs, and turns a time in a step into a timer.
  Install it to your home screen like an app.
- **On a tablet or a computer too**, with a sidebar and a recipe in two
  columns.
- **A recipe keeps its whole history.** Start a variation or a translation
  beside the original, see how two versions differ line by line, and put an
  older one back.
- **A diary of what you cooked**, dated and rated, with photos, notes and what
  you did differently, which can become the recipe's next version.
- **Scaling and conversions.** Cook for 3 instead of 6 and every amount
  follows, with metric or US measures beside the amounts as written.
- **A plan for the days ahead**, sent to a shopping list worked out from the
  recipes, and to your calendar app.
- **Search by words, or by meaning**, so "that thing with aubergines" finds a
  recipe that never says aubergine.
- **Bring your recipes in** from a web page, pasted text, a PDF, a phone's
  Share menu, another Kamosu, or the export of Mealie, Paprika, Tandoor,
  KitchenOwl, Nextcloud Cookbook, RecipeSage, Recipya, CookCLI, Bar Assistant
  or Crouton. With a [Runner](https://docs-kamosu.battercloud.cc/en/run/runner/),
  also a photo of a cookbook page, a scanned PDF or a cooking video.
- **Share with anyone.** A Share Link shows one recipe to whoever holds it, no
  account needed.
- **Agents are first-class.** Each person makes their own Access Keys and
  connects Claude Code, Codex, Hermes or any MCP client to `/mcp`. See
  [Connecting an agent](https://docs-kamosu.battercloud.cc/en/run/agents/).
- **In English, French and Spanish, and Dutch as a preview.** The Dutch is
  machine-translated, and corrections are welcome through the Dutch issue
  form.

## Who it is for

Kamosu suits a person, a household or a group of people who want to keep their
recipes on their own server, cook from a phone, and let an agent add, fix or
translate recipes for them.

It is not a hosted service, a nutrition tracker or a public recipe site. There
is no Kamosu cloud and no signup: every account starts from an invite, and
nothing is visible to strangers unless you share a link. It is young, too:
about ten people cook from one instance, and one other person runs a Kamosu of
their own.

## Quick start

You need Docker or Podman on a Linux machine, amd64 or arm64.
[Install with Docker or Podman](https://docs-kamosu.battercloud.cc/en/run/install/)
is the same thing step by step, with what you should see after each command.

Make Kamosu's folder, and give its data folder to the user Kamosu runs as
(65532, not root):

```sh
mkdir -p ~/kamosu/kamosu-data
cd ~/kamosu
```

```sh
sudo chown 65532:65532 kamosu-data
```

With rootless Podman, use this in place of `sudo chown`:

```sh
podman unshare chown 65532:65532 kamosu-data
```

Start it with Docker Compose:

```sh
curl -fsSLO https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docker-compose.yml
docker compose up -d
```

Or with Podman. With rootless Podman, run these two first, or Kamosu can stop
when you log out and stays off after the machine restarts:

```sh
loginctl enable-linger "$USER"
systemctl --user enable --now podman-restart.service
```

With Podman run as root, run
`sudo systemctl enable --now podman-restart.service` instead. Then, rootless or
not:

```sh
podman run -d --name kamosu --restart always \
  -v ./kamosu-data:/data -p 5266:5266 docker.io/battermanz/kamosu:latest
```

On Fedora, RHEL and other systems with SELinux, write the folder as
`-v ./kamosu-data:/data:Z`.

Open `http://localhost:5266` and create the first account. **The first person
to open Kamosu becomes its Operator**, the account that runs it and invites
everyone else, so do this straight after the first start. To use it from a
phone, put it behind HTTPS next:
[HTTPS and a reverse proxy](https://docs-kamosu.battercloud.cc/en/run/https/).

Or let an agent do it. Paste this line into your AI agent, on the machine that
will run Kamosu:

```text
Read https://docs-kamosu.battercloud.cc/en/run/install.md and install Kamosu for me.
```

## Your data and its safety

Everything Kamosu keeps is in the one folder mounted at `/data`, and it sends
none of it anywhere. It takes its own Backups, reaching back a day, a week and a
month, which you copy off the machine
([Backups and where the data lives](https://docs-kamosu.battercloud.cc/en/run/backups/)).
Read a release's *After upgrading* notes before you
[upgrade](https://docs-kamosu.battercloud.cc/en/run/upgrading/): migrations
only go forward.

Authorisation happens in one place and depends only on who you signed in as.
Every secret can be revoked on its own, passwords need 15 characters, and
links Kamosu fetches for you reach public addresses only. It keeps a Security
Record of sign-ins, keys and changes to the instance for 90 days. Nobody has
audited it.
[Security and the Security Record](https://docs-kamosu.battercloud.cc/en/run/security/)
says how to run it safely, and [SECURITY.md](SECURITY.md) how to report a
vulnerability and what Kamosu defends and does not.

## Building from source

```sh
docker build -t kamosu .
podman build --format docker --ulimit nofile=65536:65536 -t kamosu .
```

Add `--build-arg VERSION=<version> --build-arg GIT_SHA=<commit>` to either
command and the image says which build it is, in its
`org.opencontainers.image.version` and `org.opencontainers.image.revision`
labels. Left out, both labels are empty.

With Podman, `--format docker` keeps the image's health check, which Podman's
default format drops, and the higher open-files limit lets the interface build
write its files; Podman's default of 1024 is too few. The image carries one
binary with the web app compiled into it. For development, see
[AGENTS.md](AGENTS.md): everything runs through [`just`](https://just.systems).
Design decisions and their reasons are in [`docs/adr/`](docs/adr/), and
[`GLOSSARY.md`](GLOSSARY.md) defines the words Kamosu uses.

## License

Kamosu is licensed under the [GNU Affero General Public License v3.0
only](LICENSE). Bundled fonts, the programs in the agent image and the
optional search model are covered in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

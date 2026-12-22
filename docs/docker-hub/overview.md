![Kamosu](https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docs/readme/wordmark.png)

# Kamosu

**A self-hosted cookbook that keeps every version of your recipes. Nothing you change is ever lost, everyone you cook with keeps their own recipes, and your AI agent can do everything you can.**

Kamosu keeps your recipes and every change ever made to them. Every save is a new version, so you can open an older one, cook from it, or see line by line what has changed since. It keeps each time someone cooked a recipe and how it went, with what they did differently that day, and a change that earned its place becomes the recipe's next version.

Each person writes in their own Cookbook. Put the people you cook with in a Kitchen, your household, your parents, a group of friends, and each of you can open, cook and record how it went for everyone else's recipes, while only the person who wrote a recipe can change it. Change someone else's, and you get your own version of it, side by side with theirs.

Everything you can do in the web app, an agent can do over MCP (the Model Context Protocol), because both are built from the same list of operations. Kamosu runs on a machine you own, in one container with one folder and one port, and it sends your data nowhere.

![A recipe on a computer: a sidebar on the left, the photograph across the top, the ingredients and the method in two columns](https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docs/readme/wide-recipe.png)

**A recipe** on a tablet or a computer

| | |
| --- | --- |
| ![Home: recipe shelves for recently added and most cooked](https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docs/readme/home-shelves.png) | ![A recipe's History: Mum's original, your two versions with what changed under each, a French translation, and how each cooking went](https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docs/readme/history.png) |
| **Home**: shelves worked out from what you cook | **History**: every version of a recipe, and how each cooking went |
| ![Cooking mode on one step, with its ingredients to tick off](https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docs/readme/cooking.png) | ![A cooking in the diary: more garlic, basil added and a reworded step, each above the line it replaced, and a button to keep them as a new version](https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docs/readme/cooked-changed.png) |
| **Cooking mode**: one step and what it uses | **Cooked**: what you changed at the stove, to keep as a new version |

- **Try the live demo:** https://kamosu.battercloud.cc, a family's library of about 40 recipes, where you arrive signed in and can cook, plan and shop. It goes back to how it was every morning.
- **The docs:** https://docs-kamosu.battercloud.cc, how to run Kamosu and how to cook with it.
- **Source:** https://github.com/BatterWorks/Kamosu
- **Changelog:** https://github.com/BatterWorks/Kamosu/blob/main/CHANGELOG.md

## What you get

- **Cook from your phone, offline.** Cooking mode walks you through the steps with the amounts each step needs, and turns a time in a step into a timer. Install it to your home screen like an app.
- **A recipe keeps its whole history.** Start a variation or a translation beside the original, see how two versions differ line by line, and put an older one back.
- **A diary of what you cooked**, dated and rated, with photos, notes and what you did differently, which can become the recipe's next version.
- **Scaling and conversions.** Cook for 3 instead of 6 and every amount follows, with metric or US measures beside the amounts as written.
- **A plan for the days ahead**, sent to a shopping list worked out from the recipes, and to your calendar app.
- **Search by words, or by meaning**, so "that thing with aubergines" finds a recipe that never says aubergine.
- **Bring your recipes in** from a web page, pasted text, a PDF, a phone's Share menu, another Kamosu, or the export of Mealie, Paprika, Tandoor, KitchenOwl, Nextcloud Cookbook, RecipeSage, Bar Assistant, Crouton and others. With a [Runner](https://docs-kamosu.battercloud.cc/en/run/runner/), also a photo of a cookbook page, a scanned PDF or a cooking video.
- **Agents are first-class.** Each person makes their own Access Keys and connects any MCP client to `/mcp`. See [Connecting an agent](https://docs-kamosu.battercloud.cc/en/run/agents/).
- **In English, French and Spanish, and Dutch as a preview.**

## Who it is for

Kamosu suits a person, a household or a group of people who want to keep their recipes on their own server, cook from a phone, and let an agent add, fix or translate recipes for them.

It is not a hosted service, a nutrition tracker or a public recipe site. Every account starts from an invite, and nothing is visible to strangers unless you share a link.

## Tags

- `latest` and `<version>`, for Docker and Podman alike

Releases up to 0.5.0 also published `podman-latest` and `podman-<version>`. Those tags are no longer published and no longer move.

Every tag is built for amd64 and arm64. The image is distroless and rootless: it has no shell and runs as the unprivileged user `65532`. It also holds the Runner, `/app/kamosu runner`; the agent beside it is [`battermanz/kamosu-agent`](https://hub.docker.com/r/battermanz/kamosu-agent), under the same version tags.

## Quick start

[Install with Docker or Podman](https://docs-kamosu.battercloud.cc/en/run/install/) is the same thing step by step, with what you should see after each command.

Make Kamosu's folder, and give its data folder to the user Kamosu runs as:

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

Or with Podman. With rootless Podman, run these two first, or Kamosu can stop when you log out and stays off after the machine restarts:

```sh
loginctl enable-linger "$USER"
systemctl --user enable --now podman-restart.service
```

With Podman run as root, run `sudo systemctl enable --now podman-restart.service` instead. Then, rootless or not:

```sh
podman run -d --name kamosu --restart always \
  -v ./kamosu-data:/data -p 5266:5266 docker.io/battermanz/kamosu:latest
```

On Fedora, RHEL and other systems with SELinux, write the folder as `-v ./kamosu-data:/data:Z`.

Open `http://localhost:5266` and create the first account. **The first person to open Kamosu becomes its Operator**, the account that runs it and invites everyone else, so do this straight after the first start. To use it from a phone, put it behind HTTPS next: [HTTPS and a reverse proxy](https://docs-kamosu.battercloud.cc/en/run/https/).

Or paste this line into your AI agent, on the machine that will run Kamosu:

```text
Read https://docs-kamosu.battercloud.cc/en/run/install.md and install Kamosu for me.
```

## Your data and its safety

Everything Kamosu keeps is in the one folder mounted at `/data`, and it sends none of it anywhere. It takes its own Backups, reaching back a day, a week and a month, which you copy off the machine ([Backups](https://docs-kamosu.battercloud.cc/en/run/backups/)). Pin a version tag to choose when you [upgrade](https://docs-kamosu.battercloud.cc/en/run/upgrading/): migrations only go forward. No environment variable is required; [Settings](https://docs-kamosu.battercloud.cc/en/run/settings/) lists the ones there are.

Authorisation happens in one place, every secret can be revoked on its own, and links Kamosu fetches for you reach public addresses only. [Security and the Security Record](https://docs-kamosu.battercloud.cc/en/run/security/) says how to run it safely.

## License

AGPL-3.0-only

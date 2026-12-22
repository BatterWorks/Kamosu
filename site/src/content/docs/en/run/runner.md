---
title: Set up a Runner
description: Start the agent Kamosu publishes beside your Kamosu, so a photo of a page, a scanned PDF or a video becomes a recipe, and check it.
describes:
  - src/core/runners.rs
  - agent-image/
  - ui/src/routes/settings/runner/
sidebar:
  order: 9
---

By itself, Kamosu reads a web page's recipe data, and splits pasted text or a
PDF into a draft someone sorts by hand. A photo of a cookbook page, a scanned
PDF, a cooking video or a page with no recipe data needs a model to read it,
and Kamosu calls none. A **Runner** is how it gets them read: a small program
beside Kamosu that asks it for work and hands each piece to an AI agent, which
saves the recipe into the Cookbook of whoever sent it.

An instance without a Runner is complete. Nothing in it waits for one.

This page starts the agent Kamosu publishes, on the machine that runs Kamosu,
in three containers:

- **the Runner**, Kamosu's own image started as `kamosu runner`. It holds the
  two keys, Kamosu's and the model provider's;
- **the agent**, `battermanz/kamosu-agent`: opencode, the tools it needs and
  its instructions. It never sees either key, and starts afresh for each
  recipe;
- **the fence**, the agent's image started another way, which keeps the agent
  off your own network while letting it reach the internet and Kamosu.

To bring an agent of your own, or to look up a setting or a message, see the
[Runner reference](/en/run/runner-reference/).

## What you need

- **A Kamosu you are an Operator of**, running with Docker or Podman as
  [Install with Docker or Podman](/en/run/install/) leaves it, in `~/kamosu`.
- **An account with a model provider** and a key for its API: OpenRouter,
  OpenAI, Anthropic, Google, or any service with an OpenAI-compatible API,
  and a model there that reads pictures. **Set a spending limit at the
  provider.** Most recipes cost under three cents; a video up to about ten.
- **About 1 GB of free memory** while a recipe is read, more for a long video.

## 1. Make a Runner Key

The Runner signs in with a *Runner Key*. It can ask for work and report on
it, and nothing else: it acts as nobody and cannot touch a recipe.

In Kamosu, open **Settings › Runner and House Notes**. Under **Runner**, give
the key a name that tells this Runner from another, such as `kitchen
machine`, and press **Make a Runner Key**. Copy it: Kamosu shows it once.

From this moment Kamosu has a Runner, running or not: **Add a recipe**
offers the AI agent's ways in, and a link Kamosu cannot read waits for one.
Carry on to step 3 now, or revoke the key until you are ready.

From a terminal, with a Session opened as
[The first account and inviting people](/en/run/first-account/) shows:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/mint_runner_key \
  -H 'Content-Type: application/json' -d '{"name":"kitchen machine"}'
```

**You should see** an answer holding `"secret":"…"`: the key.

## 2. Write the two settings files

Each container reads its settings from a file of its own, readable by you
alone. Keys go in with `read -rs`, which takes what you paste without showing
it and without it landing in your shell's history. Run each `read` line, paste
the key, and press Enter.

The Runner's file, with the Runner Key:

```sh
mkdir -p ~/.config
install -m 600 /dev/null ~/.config/kamosu-runner.env
read -rs key && printf 'KAMOSU_RUNNER_KEY=%s\n' "$key" >> ~/.config/kamosu-runner.env; unset key
```

Then the model provider's key, and its address from the table below:

```sh
read -rs key && printf 'KAMOSU_RUNNER_MODEL_KEY=%s\n' "$key" >> ~/.config/kamosu-runner.env; unset key
printf 'KAMOSU_RUNNER_MODEL_ADDRESS=%s\n' https://openrouter.ai/api/v1 >> ~/.config/kamosu-runner.env
```

| Provider | `KAMOSU_RUNNER_MODEL_ADDRESS` | The model's name begins |
| --- | --- | --- |
| OpenRouter | `https://openrouter.ai/api/v1` | `openrouter/` |
| OpenAI | `https://api.openai.com/v1` | `openai/` |
| Anthropic | `https://api.anthropic.com/v1` | `anthropic/` |
| Google | `https://generativelanguage.googleapis.com/v1beta` | `google/` |

A service with an OpenAI-compatible API that is not in the table is set up
as the [Runner reference](/en/run/runner-reference/#every-setting) says.

Then the two sockets the containers talk through:

```sh
printf '%s\n' KAMOSU_RUNNER_AGENT_SOCKET=/run/kamosu-agent/agent.sock \
  KAMOSU_RUNNER_MODEL_SOCKET=/run/kamosu-relay/model.sock >> ~/.config/kamosu-runner.env
```

The agent's file names the model: the beginning from the table, then the
model's id as the provider's own model list writes it. Put yours in place of
`the-model-id`:

```sh
install -m 600 /dev/null ~/.config/kamosu-agent.env
printf 'KAMOSU_AGENT_MODEL=%s\n' openrouter/the-model-id >> ~/.config/kamosu-agent.env
```

The [Runner reference](/en/run/runner-reference/#every-setting) shows how to
list the models your key opens.

**You should see** nothing from any of these. Check what you wrote, without
showing the keys:

```sh
sed 's/KEY=.*/KEY=(hidden)/' ~/.config/kamosu-runner.env ~/.config/kamosu-agent.env
```

**You should see** five lines for the Runner, the keys hidden, and one for the agent.

## 3. Start the three containers

Use the way you started Kamosu.

### With Docker Compose

Docker Compose reads `docker-compose.override.yml` beside
`docker-compose.yml` by itself, so the three go in that file, in Kamosu's
folder. There, the Runner reaches Kamosu as `kamosu:5266`:

```sh
cd ~/kamosu
printf 'KAMOSU_RUNNER_INSTANCE=%s\n' http://kamosu:5266 >> ~/.config/kamosu-runner.env
```

Then write the file. It names the two settings files by their full path,
since `docker compose` run with `sudo` would read `~` as root's home:

```sh
cat > docker-compose.override.yml <<EOF
services:
  kamosu-agent-fence:
    image: docker.io/battermanz/kamosu-agent:latest
    container_name: kamosu-agent-fence
    entrypoint: ["/opt/kamosu-agent/fence"]
    user: "0:0"
    restart: always
    environment:
      KAMOSU_AGENT_FENCE_ALLOW: kamosu:5266
    read_only: true
    cap_drop: [ALL]
    cap_add: [NET_ADMIN, SETUID, SETGID]
    security_opt: [no-new-privileges:true]

  kamosu-agent:
    image: docker.io/battermanz/kamosu-agent:latest
    container_name: kamosu-agent
    restart: always
    network_mode: service:kamosu-agent-fence
    depends_on: [kamosu-agent-fence]
    env_file: $HOME/.config/kamosu-agent.env
    read_only: true
    tmpfs:
      - /tmp:rw,exec,mode=1777,size=4g
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    volumes:
      - agent-socket:/run/kamosu-agent
      - relay-socket:/run/kamosu-relay

  kamosu-runner:
    image: docker.io/battermanz/kamosu:latest
    container_name: kamosu-runner
    command: [runner]
    restart: on-failure:3
    env_file: $HOME/.config/kamosu-runner.env
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    healthcheck:
      disable: true
    volumes:
      - agent-socket:/run/kamosu-agent
      - relay-socket:/run/kamosu-relay

volumes:
  agent-socket:
    driver_opts:
      type: tmpfs
      device: tmpfs
      o: size=1m,uid=1000,gid=1000,mode=0755
  relay-socket:
    driver_opts:
      type: tmpfs
      device: tmpfs
      o: size=1m,uid=65532,gid=65532,mode=0755
EOF
grep env_file docker-compose.override.yml
docker compose up -d
```

**You should see** the two `env_file` lines with your home folder's path,
such as `/home/sam/.config/kamosu-agent.env`, then the agent's image pulled, then each container `Started`,
`kamosu` among them as it was.

### With Docker or Podman, without Compose

Here the containers reach Kamosu at the machine's own address. Write it into
the Runner's settings:

```sh
printf 'KAMOSU_RUNNER_INSTANCE=http://%s:5266\n' "$(hostname -I | awk '{print $1}')" >> ~/.config/kamosu-runner.env
tail -1 ~/.config/kamosu-runner.env
```

**You should see** a line such as `KAMOSU_RUNNER_INSTANCE=http://192.168.1.20:5266`.

With **rootless Podman**, the fence and the Runner reach that address through
Podman's `slirp4netns` network. On Debian and Ubuntu, install it first:
`sudo apt-get install -y slirp4netns`. Then check that the three will keep
running once you log out: `loginctl show-user "$USER" -p Linger` must answer
`Linger=yes`. If it answers `Linger=no`, run the first two commands under
[With Podman](/en/run/install/#with-podman) on the install page.

Then start the three in one go, the fence first, since the agent joins its
network. **Change the two lines at the top** for your engine: `engine` is
`docker` or `podman`, and `net` is `--network=slirp4netns` for rootless
Podman, and empty (`net=`) for Docker or Podman run as root.

```sh
engine=podman
net=--network=slirp4netns
ip=$(hostname -I | awk '{print $1}')
$engine volume create --opt type=tmpfs --opt device=tmpfs \
  --opt o=size=1m,uid=1000,gid=1000,mode=0755 kamosu-agent-socket
$engine volume create --opt type=tmpfs --opt device=tmpfs \
  --opt o=size=1m,uid=65532,gid=65532,mode=0755 kamosu-relay-socket
$engine run -d --name kamosu-agent-fence --restart always --user 0:0 $net \
  --read-only --cap-drop all --cap-add NET_ADMIN --cap-add SETUID --cap-add SETGID \
  --security-opt no-new-privileges -e KAMOSU_AGENT_FENCE_ALLOW="$ip:5266" \
  --entrypoint /opt/kamosu-agent/fence docker.io/battermanz/kamosu-agent:latest
$engine run -d --name kamosu-agent --restart always \
  --network container:kamosu-agent-fence \
  --read-only --tmpfs /tmp:rw,exec,mode=1777,size=4g \
  --cap-drop all --security-opt no-new-privileges \
  --env-file ~/.config/kamosu-agent.env \
  -v kamosu-agent-socket:/run/kamosu-agent -v kamosu-relay-socket:/run/kamosu-relay \
  docker.io/battermanz/kamosu-agent:latest
$engine run -d --name kamosu-runner --restart on-failure:3 $net \
  --read-only --cap-drop all --security-opt no-new-privileges --no-healthcheck \
  --env-file ~/.config/kamosu-runner.env \
  -v kamosu-agent-socket:/run/kamosu-agent -v kamosu-relay-socket:/run/kamosu-relay \
  docker.io/battermanz/kamosu:latest runner
```

**You should see** each volume's name, then three container ids. Podman
refuses a volume that already exists: when you run this again, leave out the
two `volume create` commands.

With rootless Podman, the fence and the agent come back after a reboot
through the same `podman-restart.service` the install page turned on. The
Runner, which is never `always`, does not: start it again with
`podman start kamosu-runner` after a reboot.

> [!CAUTION]
> Never give the Runner `--restart always` or `unless-stopped`. A Runner
> Kamosu refuses, for a revoked key or another release, ends at once, and
> those would start it again for ever, several times a second.

## 4. Check the three are up

Give them half a minute, then read each one's log (`podman` for `docker` if
that is your engine; `docker compose logs <name>` works too):

```sh
docker logs kamosu-agent-fence
docker logs kamosu-agent
docker logs kamosu-runner
```

**You should see**:

- the fence saying `The fence is up: this network reaches the internet,`
  then Kamosu's address and the DNS server;
- the agent updating its video downloader, yt-dlp, then nothing more while it
  waits;
- the Runner saying `Kamosu Runner <version> asking http://…:5266/ for work.`

**Settings › Runner and House Notes** now says *A Runner asked for work*,
with when. From a terminal, with a Session, `runner_status` says the same:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/runner_status \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `"has_runner":true` and a `last_asked_at` a few seconds
old.

The agent's container ends after every Job and starts again empty for the
next, so its uptime in `docker ps` is often seconds. That is how it is
meant to work.

## 5. Check it reads a recipe

1. In Kamosu, on **Recipes**, press **Add a recipe**, then **From text you
   copied** under *Kamosu's AI reads it for you*.
2. Paste a short recipe, such as:

   ```text
   Runner check soup
   1 onion
   500 ml stock
   Soften the onion, add the stock and simmer for 10 minutes.
   ```

3. Send it.

**You should see**, within about ten seconds, the Runner's log saying
`Working Job j_…`, and usually within a minute `Reported Job j_… as completed.`
**Runner check soup** is then in your Cookbook, and the agent's log says how
long the Job took and what it cost, such as
`Job j_… took 25 s and cost $0.0083`. Delete that recipe afterwards, from
**More** on its page.

From a terminal, with an Access Key as
[Connecting an agent](/en/run/agents/) makes, the same is:

```sh
curl -s -X POST http://localhost:5266/api/op/import_by_agent \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" -H 'Content-Type: application/json' \
  -d '{"text":"Runner check soup\n1 onion\n500 ml stock\nSoften the onion, add the stock and simmer for 10 minutes."}'
```

**You should see** a `job_id`. `get_job` with it, as on
[Meaning Search](/en/run/meaning-search/), says `"status":"completed"` once
the agent is done, with the recipe and its `branch_id` in its result. Delete
the recipe with that `branch_id`:

```sh
curl -s -X POST http://localhost:5266/api/op/delete_recipe \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" -H 'Content-Type: application/json' \
  -d '{"branch_id":"b_…"}'
```

**You should see** `{"ok":true,"result":{"deleted":true}}`.

If nothing happens, see [When nothing happens](#when-nothing-happens).

## 6. Check the agent is kept off your network

The agent reads pages strangers wrote, and a page can try to trick it. The
fence keeps it to the internet and Kamosu, never your router or your other
services. Ask from inside the agent's container for your router's address,
which it must not reach, and for a public site, which it must:

```sh
docker exec kamosu-agent curl -sS -m 5 -o /dev/null http://192.168.1.1/
docker exec kamosu-agent curl -sS -m 5 -o /dev/null -w '%{http_code}\n' https://example.com/
```

Put your router's address in place of `192.168.1.1`: `ip route | awk '/default/ {print $3}'`
prints it.

**You should see** the first fail with `Failed to connect`, or time out, and
the second print `200`.

## House Notes

To change one rule of how the agent reads, such as "grams, never cups" or
"put the Tag Sweet on every dessert", write it in **Settings › Runner and
House Notes**, under **House Notes**. Every Job's agent reads them after its
own instructions, and follows them where the two disagree. Only an Operator
sees them.

## What a Job costs

Kamosu cannot see what a Job cost: the bill is the provider's, and any limit
on it is set there. After each Job, the agent's log says how long it worked
and what it cost at the provider's list prices:

```text
Job j_… took 52 s and cost $0.0112: 22 tokens in, 5139 out, …
```

Measured on one small model at medium effort, most Jobs took from 15 seconds
to 2 minutes and cost under three cents. A video read off its frames took up
to seven minutes and ten cents. The
[Runner reference](/en/run/runner-reference/#time-tries-and-cost) has the
figures by model.

## Upgrading

The Runner and the agent must be of the same release as Kamosu: Kamosu
refuses a Runner of any other. Upgrade the three with Kamosu, as
[Upgrading](/en/run/upgrading/) does: with Compose, `docker compose pull` and
`docker compose up -d` take all of them; without it, pull both images, run
`docker rm -f kamosu-runner kamosu-agent kamosu-agent-fence`, and run step 3's
three `run` commands again, with its two lines at the top. A release named by
its number goes on every image, Kamosu's, the Runner's and the agent's.

## When nothing happens

Start with the Runner's log, then **Settings › Runner and House Notes**,
which says when a Runner last asked for work.

| What you see | What it means | What to do |
| --- | --- | --- |
| `Kamosu refused this Runner for its version` | The Runner and Kamosu are of different releases | Pull both images again, of the same release |
| `Kamosu does not know this Runner Key` | The key was revoked, ended by a recovery of its maker's password, ended because its maker stood down or their account was disabled or deleted, made after the Backup Kamosu was restored from, or made on another Kamosu | Make a new one, put it in the Runner's file in place of the old line, and start the Runner again |
| `Kamosu at … is out of reach` | The Runner cannot open Kamosu's address | Check `KAMOSU_RUNNER_INSTANCE`. With rootless Podman, check the Runner has `--network=slirp4netns` |
| `answered with a redirect` | The address sends the Runner elsewhere | Give it the address the redirect leads to |
| *No Runner has asked for work yet* | The Runner is not running, or asks another Kamosu | Read its log |
| The agent's log says the agent's network is not fenced | The fence is not up | Start the fence, then the agent |
| `The fence could not set its rules` | The fence was started without `NET_ADMIN`, or not as user 0 | Start it as step 3 does |
| The agent's log says `KAMOSU_AGENT_MODEL` is missing | The agent's file has no model | Add it, and start the agent again |
| `The relay could not reach the model's provider` | The Runner's machine cannot open `KAMOSU_RUNNER_MODEL_ADDRESS` | Check that address from the machine |
| The model answers 404 | `KAMOSU_RUNNER_MODEL_ADDRESS` misses a part, such as `/v1` | Write it whole, from the table in step 2 |
| The Job fails, saying the model refused the key | The provider's key is wrong, or out of credit | Check it at the provider, and write it again as in step 2 |

The [Runner reference](/en/run/runner-reference/#every-message) lists every
message.

## What next

[Bringing recipes from another app](/en/run/import/).

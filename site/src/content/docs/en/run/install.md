---
title: Install with Docker or Podman
description: Start Kamosu in one container on a machine you own, and create its first account.
describes:
  - Dockerfile
  - docker-compose.yml
sidebar:
  order: 1
---

Kamosu runs as one container, keeps everything in one folder and answers on
one port. This page starts it and creates the first account. Follow it in
order: each step says what you should see, and what to do when you see
something else.

## What you need

- **A Linux machine you can type commands on**, with an Intel or AMD
  processor (amd64) or an ARM one (arm64), such as a Raspberry Pi 4 or 5.
- **Docker or Podman.** Either works. Rootless Podman works too.
- **Port 5266 free on that machine.** Kamosu listens on it. If something
  else already uses it, step 4 says what to change.
- **A browser**, on that machine or on another device on the same network,
  to create the first account.

To use Kamosu from a phone, you will later put it behind a reverse proxy that
serves HTTPS. You do not need that to install it and look around.

## 1. Check Docker or Podman is there

Run the one for the engine you use:

```sh
docker --version
```

```sh
podman --version
```

**You should see** a line such as `Docker version 29.1.3` or
`podman version 5.4.2`.

**If you see `command not found`**, install the engine first, with
[Docker's instructions](https://docs.docker.com/engine/install/) or
[Podman's](https://podman.io/docs/installation), then come back to this step.
On Debian and Ubuntu, Podman is one command:
`sudo apt-get install -y podman`.

With Docker, check that your user may run it:

```sh
docker ps
```

**You should see** a header line starting `CONTAINER ID`, with or without
containers under it. **If you see `permission denied`**, either put `sudo`
in front of every `docker` command on this page, or add yourself to the
`docker` group as
[Docker explains](https://docs.docker.com/engine/install/linux-postinstall/)
and log in again.

## 2. Make Kamosu's folder

Everything Kamosu keeps goes in one folder: its database, the photographs and
its Backups. Make a folder for Kamosu, and the data folder inside it:

```sh
mkdir -p ~/kamosu/kamosu-data
cd ~/kamosu
```

The data folder must be empty: Kamosu treats whatever it finds there as its
own. `ls kamosu-data` prints nothing for an empty one.

Kamosu does not run as root. It runs as the user numbered 65532, so the data
folder must belong to that user.

With Docker, or with Podman run as root:

```sh
sudo chown 65532:65532 kamosu-data
```

With rootless Podman (Podman run as your own user: `sudo` installs it, and
never runs it):

```sh
podman unshare chown 65532:65532 kamosu-data
```

**You should see** nothing, or, right after Podman was installed, the warnings
below.

> [!NOTE]
> Right after Podman is installed, every `podman` command over SSH can print
> warnings, `podman logs` included, such as `The cgroupv2 manager is set to
> systemd but there is no systemd user session available` and `Failed to add
> pause process to systemd sandbox cgroup`. They are harmless, and the command
> still worked. Some suggest `loginctl enable-linger`, which step 3 runs. They
> stop once the machine has restarted.

## 3. Start Kamosu

Pick one of the three ways below, and run it in Kamosu's folder: `cd ~/kamosu`
first if you opened a new terminal. Each one downloads the image the first
time, which takes a minute or so.

### With Docker Compose

Download Kamosu's compose file into the folder, then start it:

```sh
curl -fsSLO https://raw.githubusercontent.com/BatterWorks/Kamosu/main/docker-compose.yml
docker compose up -d
```

**You should see** lines about pulling the image, then
`Container kamosu  Started`.

### With Docker

```sh
docker run -d --name kamosu --restart unless-stopped \
  -v ./kamosu-data:/data -p 5266:5266 battermanz/kamosu:latest
```

**You should see** download progress, then one long line of letters and
digits: the new container's id.

### With Podman

With rootless Podman, run these two first. Without them, the machine can stop
Kamosu about ten seconds after you log out, and does not start it again after
a restart:

```sh
loginctl enable-linger "$USER"
systemctl --user enable --now podman-restart.service
```

The first, called *linger*, keeps what you started running once you log out.
The second starts your containers again after a restart, but only those
started with `--restart always`, as the command below is.

**You should see** one line, `Created symlink …`, or nothing if the service
was on already. `loginctl show-user "$USER" -p Linger` then answers
`Linger=yes`.

**If you see something else:**

- `Linger=no`: run `sudo loginctl enable-linger "$USER"`.
- `Failed to connect to user scope bus`, or to `bus`: you became this user
  with `su` or `sudo`. Run `export XDG_RUNTIME_DIR=/run/user/$(id -u)`, then
  the second command again.

With Podman run as root, run this one instead, so Kamosu starts again after a
restart: `sudo systemctl enable --now podman-restart.service`.

Then start Kamosu, with `sudo` in front if you run Podman as root:

```sh
podman run -d --name kamosu --restart always \
  -v ./kamosu-data:/data -p 5266:5266 docker.io/battermanz/kamosu:latest
```

**You should see** download progress, then the new container's id.

> [!NOTE]
> On Fedora, RHEL and other systems with SELinux, write the folder as
> `-v ./kamosu-data:/data:Z` instead, or Kamosu cannot open it.

After a restart of the machine, check Kamosu with step 4's `curl`. If it does
not answer, `podman inspect kamosu --format '{{.HostConfig.RestartPolicy.Name}}'`
must say `always`. If it says anything else, run `podman rm -f kamosu`, which
keeps the data folder, and start Kamosu again with the command above.

## 4. Check that it answers

Give it ten seconds, then read its log. Use `podman` in place of `docker` if
that is your engine:

```sh
docker logs kamosu
```

**You should see**, after a few lines about the database, a line such as:

```text
Kamosu 0.7.0 serving on http://0.0.0.0:5266 (data in /data)
```

Then ask it whether it is ready to set up:

```sh
curl -s -X POST http://localhost:5266/api/op/instance_status \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** an answer holding `"setup_complete":false`: Kamosu is
running and nobody has an account yet.

**If you see something else** (with Podman, write `podman` wherever this
says `docker`):

| What you see | What it means | What to do |
| --- | --- | --- |
| The log says it cannot open `/data` | The data folder does not belong to user 65532 | `docker rm -f kamosu`, run step 2's `chown` again, then step 3 again |
| Starting it said `address already in use` | Another program holds port 5266 | `docker rm -f kamosu`, then start it again with `-p 8080:5266` in place of `-p 5266:5266`, and use 8080 wherever this page says 5266 |
| `"setup_complete":true`, before anyone made an account | The data folder already held a Kamosu, so this one opened its data | `docker rm -f kamosu`, then start again from step 2 with a new, empty folder |
| The log says `attempt to write a readonly database` | The data folder holds files another user made | The same: a new, empty folder from step 2 |
| `curl` says `Connection refused` | Kamosu is not running | `docker ps -a`: a status of `Restarting` or `Exited` means it stopped, and `docker logs kamosu` says why |

With Docker Compose, change the port in `docker-compose.yml` instead: the
first `5266` in `"5266:5266"`.

Removing the container (`docker rm -f kamosu`) keeps the data folder and
everything in it. Starting a container on the same folder again picks up where
it left off.

## 5. Create the first account

**The first person to open Kamosu becomes its Operator**, the account that
runs it and invites everyone else. There is no password in a log and no setup
file, so do this straight after the first start.

Open Kamosu in a browser:

- on the machine itself, at `http://localhost:5266`;
- from another device on the same network, at `http://` followed by the
  machine's address and `:5266`, such as `http://192.168.1.20:5266`.
  `hostname -I` on the machine prints its addresses.

**You should see** *Set up Kamosu*. Fill in your name and a password of at
least 15 characters, and press the button under them.

From another device over plain `http://`, you land back on the sign-in page
afterwards. That is expected: your browser only keeps the sign-in for Kamosu
over HTTPS. The account was created, and the sign-in page now says
*Welcome back*.

> [!CAUTION]
> **If the first page you see says *Welcome back* rather than *Set up Kamosu***,
> someone or something created the first account before you did. Kamosu holds
> nothing yet, so start again from nothing: remove the container, empty the
> data folder and go back to step 3. Never keep an instance you did not set
> up yourself.

### Without a browser

An agent installing Kamosu for someone can create the account with one
request. Ask the person for the name and password they want, and never choose
a password for them:

```sh
curl -s -X POST http://localhost:5266/auth/first-person \
  -H 'Content-Type: application/json' \
  -d '{"name":"Their name","password":"a password of 15 characters or more","session_name":"setup"}'
```

**You should see** an answer holding the new account. Asking
`instance_status` as in step 4 now answers `"setup_complete":true`.

## What next

Kamosu is running. Before anyone uses it from a phone, put it behind HTTPS:
the sign-in only stays on over HTTPS, and offline cooking needs it too.
[HTTPS and a reverse proxy](/en/run/https/) does it.

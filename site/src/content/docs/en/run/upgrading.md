---
title: Upgrading
description: Move Kamosu to a new release, check it came up, and go back to the release before if you need to.
sidebar:
  order: 4
---

A new release of Kamosu is a new image. Upgrading is pulling it and starting
the container again on the same data folder. Before the new release touches
the database, Kamosu copies it aside as a *Snapshot*, so there is always a
way back.

## What you need

- **Kamosu running** with Docker Compose, Docker or Podman, as
  [Install with Docker or Podman](/en/run/install/) leaves it.
- **A terminal on the machine that runs it**, in Kamosu's folder
  (`cd ~/kamosu`).

## 1. See which release you run

```sh
curl -s -X POST http://localhost:5266/api/op/instance_status \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `"version":"0.6.0"`, or whichever release you run.
**Settings › About Kamosu** says the same.

## 2. Read what the new release asks of you

Open the [changelog](/en/changelog/) and read every release after yours.
A release that needs something from you says so under **After upgrading**,
such as pressing a button once on the Operator page. Do those after step 4.

## 3. Pull the new image and start it again

Use the way you started Kamosu. Each one keeps the data folder: removing a
container never touches it.

### With Docker Compose

If the `image:` line of `docker-compose.yml` names a release, such as
`battermanz/kamosu:0.5.0`, change it to the new one, or to `latest`, first:
`pull` fetches what that line names.

```sh
docker compose pull
docker compose up -d
```

**You should see** the new image pulled, then `Container kamosu  Started`, or
`Recreated` and `Started`.

### With Docker

```sh
docker pull battermanz/kamosu:latest
docker rm -f kamosu
docker run -d --name kamosu --restart unless-stopped \
  -v ./kamosu-data:/data -p 5266:5266 battermanz/kamosu:latest
```

**You should see** the new image pulled, the old container's name, then the
new container's id. Start it with the same options as before: the same port,
and `:Z` on the folder if your system needs it.

### With Podman

```sh
podman pull docker.io/battermanz/kamosu:latest
podman rm -f kamosu
podman run -d --name kamosu --restart always \
  -v ./kamosu-data:/data -p 5266:5266 docker.io/battermanz/kamosu:latest
```

**You should see** the new image pulled, the old container's name, then the
new container's id.

> [!NOTE]
> `latest` is always the newest release. To choose when you upgrade, name a
> release instead, such as `battermanz/kamosu:0.6.0`, in the commands above
> or on the `image:` line of `docker-compose.yml`, and change it when you
> upgrade.

## 4. Check it came up

Give it ten seconds, then read its log (`podman` for `docker` if that is your
engine):

```sh
docker logs kamosu
```

**You should see**, when the release changed the database, a line holding
`schema migrated forward; Snapshot kept beside the database` and the
Snapshot's name, then `Kamosu <version> serving on http://0.0.0.0:5266`.
Asking `instance_status` as in step 1 answers the new version.

Then do what the release's **After upgrading** asked.

**If you see something else:**

| What you see | What it means | What to do |
| --- | --- | --- |
| `migration … failed`, and Kamosu stops | A change to the database could not be made. Nothing was changed | Go back, as below, and report it with the log |
| `NEWER than what this Kamosu understands` | The data folder was opened by a newer release than this image | Start the newer image again. Never run an older one on that folder |
| The old version still answers | The container still runs the old image | `docker ps` shows which image it runs. Remove it and start it again, as in step 3 |

> [!NOTE]
> A Runner must be of the same release as the Kamosu it asks. Upgrade it at
> the same time, as [Set up a Runner](/en/run/runner/) says.

## Going back to the release before

There is no downgrade: a release only moves the database forward. Going back
is putting the Snapshot back and running the release before.

1. Stop Kamosu: `docker rm -f kamosu`, or `docker compose down`.
2. Find the Snapshot the upgrade left, in the data folder:

   ```sh
   sudo ls kamosu-data
   ```

   **You should see** `kamosu.db` and the files beside it, and one or more
   Snapshots.

   It is named for the database versions it stands between, such as
   `kamosu-snapshot-v64-to-v75-1796333636.db`, and the upgrade's log line in
   step 4 names it. Take the newest. The one from `v0` was taken when Kamosu
   first started, before it had anything in it. With
   rootless Podman, write `podman unshare` in place of `sudo` here and below.

   No Snapshot newer than the upgrade means the release changed nothing in
   the database. Skip to step 4: the release before opens the folder as it is.

3. Put it in the database's place, and remove the two files beside the
   database. They belong to the newer database and would be replayed over
   the old one:

   ```sh
   sudo rm -f kamosu-data/kamosu.db-wal kamosu-data/kamosu.db-shm
   sudo cp kamosu-data/kamosu-snapshot-v64-to-v75-1796333636.db kamosu-data/kamosu.db
   ```

   **You should see** nothing: both are silent when they work. Copying over
   `kamosu.db` keeps the file's owner, user 65532. The Snapshots stay in the
   folder, which does no harm.

4. Start the release before by its number, such as `battermanz/kamosu:0.5.0`,
   with the command for your engine under *3. Pull the new image and start it
   again*, the image named by its number in place of `latest`. With Docker
   Compose, write that on the `image:` line of `docker-compose.yml` first, and
   on each image line of a Runner's `docker-compose.override.yml`, then run
   `docker compose up -d`.

   **You should see** in `docker logs kamosu` the release before serving,
   and `instance_status` answering its version.

Anything saved since the upgrade is lost: the Snapshot is the database as it
was just before it.

## What next

The Snapshot covers an upgrade. For everything else, see
[Backups and where the data lives](/en/run/backups/).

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

**You should see** `"version":"0.7.0"`, or whichever release you run.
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
`battermanz/kamosu:0.6.0`, change it to the new one, or to `latest`, first:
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

With rootless Podman, check first that Kamosu will keep running once you log
out, and start again after a restart:

```sh
loginctl show-user "$USER" -p Linger
systemctl --user is-enabled podman-restart.service
```

**You should see** `Linger=yes`, then `enabled`. **If you see `Linger=no` or
`disabled`**, run the first two commands under
[With Podman](/en/run/install/#with-podman) on the install page, then come
back.

Then, rootless or not:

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
> release instead, such as `battermanz/kamosu:0.7.0`, in the commands above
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
is putting back the Snapshot this upgrade wrote, if it wrote one, and running
the release before.

1. Read which Snapshot this upgrade wrote, while the container is still
   there. Removing it removes its log (`podman` for `docker` if that is your
   engine):

   ```sh
   docker logs kamosu 2>&1 | grep 'Snapshot kept'
   ```

   **You should see** one line for each upgrade this container ran that
   changed the database. The last one names this upgrade's Snapshot after
   `snapshot=`, such as `/data/kamosu-snapshot-v64-to-v75-1796333636.db`:
   the file `kamosu-snapshot-v64-to-v75-1796333636.db` in `kamosu-data`.

   Then note when this container started, which step 4 may need:

   ```sh
   docker inspect -f '{{.State.StartedAt}}' kamosu
   ```

   **You should see** a date and time in UTC, such as
   `2026-12-15T10:59:28.412Z`, or with Podman
   `2026-12-15 10:59:28.412 +0000 UTC`.

   **If you see nothing**, either this upgrade wrote no Snapshot, or the
   container was started again since and its log no longer reaches back.
   Step 4 tells which. Never put back an older Snapshot in place of this
   upgrade's: it is the database as it stood before an earlier upgrade, and
   everything saved since that one would be lost.

2. Stop Kamosu: `docker rm -f kamosu`, or `docker compose down`.
3. Keep a copy of the database as it stands now, out of the data folder, so
   going back loses nothing for good:

   ```sh
   sudo mkdir kamosu-before-going-back
   sudo sh -c 'cp -p kamosu-data/kamosu.db* kamosu-before-going-back/'
   sudo ls kamosu-before-going-back
   ```

   With rootless Podman, write `podman unshare` in place of `sudo` here and
   below. If the folder is there already from an earlier going back,
   `mkdir` says `File exists`: give this copy another name, such as
   `kamosu-before-going-back-2`, in all three commands.

   **You should see** `kamosu.db`, and `kamosu.db-wal` and `kamosu.db-shm`
   when they were there. To return to this database later, stop Kamosu,
   remove `kamosu.db-wal` and `kamosu.db-shm` from `kamosu-data` as in step
   5, copy these files back in their place, and start the newer release
   again.

4. If step 1 named a Snapshot, go on to step 5. Otherwise list the data
   folder newest first, with when each file was written:

   ```sh
   sudo env TZ=UTC ls -lt --full-time kamosu-data
   ```

   **You should see** `kamosu.db` and the files beside it, then one or more
   Snapshots, named for the database versions they stand between, each with
   the second it was written, in UTC. The first Snapshot listed is the
   newest. It is this upgrade's when it was written in the seconds after the
   time step 1 noted: go on to step 5 with it. When it was written before
   that time, this upgrade wrote none: skip to step 6, and the release
   before opens the folder as it is. The one from `v0` was taken when
   Kamosu first started, before it had anything in it.

5. Put the Snapshot in the database's place, and remove the two files beside
   the database. They belong to the newer database and would be replayed
   over the old one:

   ```sh
   sudo rm -f kamosu-data/kamosu.db-wal kamosu-data/kamosu.db-shm
   sudo cp kamosu-data/kamosu-snapshot-v64-to-v75-1796333636.db kamosu-data/kamosu.db
   ```

   with your Snapshot's name. **You should see** nothing: both are silent
   when they work. Copying over `kamosu.db` keeps the file's owner, user
   65532. The Snapshots stay in the folder, which does no harm.

6. Start the release before by its number, such as `battermanz/kamosu:0.6.0`,
   with the command for your engine under *3. Pull the new image and start it
   again*, the image named by its number in place of `latest`. With Docker
   Compose, write that on the `image:` line of `docker-compose.yml` first, and
   on each image line of a Runner's `docker-compose.override.yml`, then run
   `docker compose up -d`.

   **You should see** in `docker logs kamosu` the release before serving,
   and `instance_status` answering its version.

   **If it stops with** `NEWER than what this Kamosu understands`, this
   upgrade did write a Snapshot, though you skipped step 5: the container
   had been started again since the upgrade. Stop it, do step 5 with the
   newest Snapshot, and start it again. Nothing was changed by the refusal.

With a Snapshot put back, anything saved since the upgrade is gone from
Kamosu: the Snapshot is the database as it was just before it. The copy from
step 3 still holds it.

The Backups the newer release took stay in `backups/`. Kamosu takes and
deletes none on its own until you say you are done with them, as
[After restoring](/en/run/backups/#after-restoring) says. A release from
before this pause came in does not wait: it replaces them as they come due,
the daily within a day. Copy any you need out of `kamosu-data/backups/` before
starting it.

## What next

The Snapshot covers an upgrade. For everything else, see
[Backups and where the data lives](/en/run/backups/).

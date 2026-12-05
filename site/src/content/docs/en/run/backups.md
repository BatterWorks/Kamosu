---
title: Backups and where the data lives
description: What Kamosu keeps in its data folder, the three Backups it takes by itself, how to carry one off the machine, and how to restore one.
describes:
  - src/backups.rs
  - src/core/keeping_backups.rs
  - ui/src/routes/settings/backups/
sidebar:
  order: 5
---

Everything Kamosu keeps is in its one data folder, `kamosu-data` on the
install page, which the container sees as `/data`. Kamosu takes its own
Backups of it, and keeps three. It never sends one anywhere: carrying a copy
off the machine is up to you, and this page shows how.

## What the data folder holds

| In the folder | What it is |
| --- | --- |
| `kamosu.db`, `kamosu.db-wal`, `kamosu.db-shm` | **The database: the truth.** Every account, recipe and its history, cooking, plan and shopping list. The two files beside it are part of it while Kamosu runs |
| `photographs/` | Every photograph, as it was uploaded |
| `backups/` | The three Backups |
| `kamosu-snapshot-v…-to-v….db` | The database as it was before an upgrade, kept for going back. See [Upgrading](/en/run/upgrading/) |
| `display/`, `cards/`, `sheets/`, `bundles/`, `uploads/` | Copies Kamosu makes and can make again: smaller pictures, printed recipes, files on their way in or out |
| `originals/` | A photo, text or PDF handed to a Runner's agent, deleted 30 days after its Job ends. In no Backup |
| `model/` | Meaning Search's model, about 220 MB, if an Operator turned it on. In no Backup, and fetched again on demand |

**Losing the database loses everything.** No other file rebuilds it.

## The three Backups

Every hour, Kamosu checks whether a Backup is owed, and takes it. It keeps
three, each replaced on its own rhythm:

- **daily**, replaced every day;
- **weekly**, replaced every seventh day;
- **monthly**, replaced every thirtieth day.

So you can always reach back about a day, a week and a month. Each is one zip
named for its place and the moment it was taken, such as
`kamosu-backup-daily-20261203T204518Z.zip`, holding the database and the
photographs. The first one comes an hour after Kamosu first starts.

**Settings › Backups** lists them. **Take one now** takes the daily one at
once, which is worth doing before you change anything on the machine.

> [!CAUTION]
> A Backup holds every account's password hash and every recipe. Keep copies
> where only you can read them. Kamosu notes each Backup downloaded in its
> Security Record.

## 1. Take one now

In **Settings › Backups**, press **Take one now**.

From a terminal, with a Session opened as
[The first account and inviting people](/en/run/first-account/) shows:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/take_backup \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `{"ok":true,"result":{"job_id":"j_…"}}`. The Backup is
taken in the background, in a second or so for a small library. Then list
them:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/list_backups \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** each Backup's `name`, `slot`, `size_bytes` and
`taken_at`. The very first time, all three places are filled at once.

## 2. Carry a copy off the machine

A Backup on the same disk as Kamosu is lost with that disk. Copy one
elsewhere, in either of two ways.

**Download it.** In **Settings › Backups**, press **Get** beside one. From a
terminal, with the Session and a name from `list_backups`:

```sh
curl -s -b ~/kamosu-session.txt -o kamosu-backup.zip \
  http://localhost:5266/api/backups/kamosu-backup-daily-20261203T204518Z.zip
unzip -l kamosu-backup.zip
```

**You should see** `kamosu.db` listed, and a `photographs/` entry for each
photograph. `sudo apt-get install -y unzip` if `unzip` is missing.

**Copy the folder.** Whatever already backs up that machine (restic, Borg, a
NAS's own tool, `rsync` in a timer) can copy `kamosu-data/backups/`. The
files belong to user 65532, so run it as root, or with rootless Podman
through `podman unshare`. Copy `backups/`, not the live `kamosu.db`: a copy of
a database being written to can be broken.

## 3. Restore one

Restoring puts the whole instance back as it was when the Backup was taken.
Everything saved since is lost, and a device signed in since the Backup must
sign in again. Run these in Kamosu's folder (`cd ~/kamosu`), with the Backup's
zip there as `kamosu-backup.zip`. With Docker, put `sudo` in front of `docker`
if your user may not run it, as on the install page.

1. Stop Kamosu: `docker compose down` with Docker Compose,
   `docker rm -f kamosu` with Docker, `podman rm -f kamosu` with Podman.
2. Remove the database and the two files beside it. Those two would be
   replayed over the restored database:

   ```sh
   sudo rm -f kamosu-data/kamosu.db kamosu-data/kamosu.db-wal kamosu-data/kamosu.db-shm
   ```

3. Unzip the Backup over the folder, and give what it wrote to user 65532:

   ```sh
   sudo unzip -o kamosu-backup.zip -d kamosu-data
   sudo chown -R 65532:65532 kamosu-data
   ```

   With rootless Podman, write `podman unshare` in place of `sudo`, here and
   in step 2.

4. Start Kamosu again: `docker compose up -d` with Docker Compose, or the
   `docker run` or `podman run` command you started it with.

**You should see** Kamosu serving in `docker logs kamosu`, and your recipes
as they stood at the Backup's moment. A line saying
`1 Job(s) were mid-flight at shutdown; marked failed…` is the Backup itself,
which was being taken when the copy was made, and does no harm.

A Backup from an older release restores the same way. The release you start
moves its database forward, as an upgrade does.

## Taking a recipe elsewhere

A Backup is the whole instance. To take one recipe out, a cook uses the
recipe's own **Share**: a zip of readable Markdown notes holding the recipe
and its whole history, which another Kamosu imports and any text editor
opens, or a PDF.

## What next

[Settings and environment variables](/en/run/settings/).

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
sign in again. That includes who may get in:

> [!CAUTION]
> - **What was ended or changed since the Backup comes back**: a device
>   signed out, a key ended, a Share Link or calendar link ended, an old
>   password, an account disabled or deleted. The Security Record goes back
>   too, so it no longer shows those endings.
> - **What was made since the Backup is gone**: Runner Keys, Access Keys and
>   Add-only keys, Share Links, calendar links and passkeys. Whatever held
>   one is refused from then on: the Runner, an agent, the phone's Shortcut,
>   someone opening a Share Link, a calendar app.
>
> *After restoring*, below, puts both right.

Run these in Kamosu's folder (`cd ~/kamosu`), with the Backup's zip there as
`kamosu-backup.zip`. With Docker, put `sudo` in front of `docker` if your user
may not run it, as on the install page.

1. Keep Kamosu's log, while the container is still there. Removing it removes
   its log, and the log names what was ended since the Backup (`podman` for
   `docker` if that is your engine):

   ```sh
   docker logs kamosu > kamosu-log-before-restore.txt 2>&1
   ```

   **You should see** nothing. The file holds the log as far back as this
   container goes. On a new machine with no container yet, skip this step.

2. Stop Kamosu: `docker compose down` with Docker Compose,
   `docker rm -f kamosu` with Docker, `podman rm -f kamosu` with Podman.
3. Remove the database and the two files beside it. Those two would be
   replayed over the restored database:

   ```sh
   sudo rm -f kamosu-data/kamosu.db kamosu-data/kamosu.db-wal kamosu-data/kamosu.db-shm
   ```

4. Unzip the Backup over the folder, and give what it wrote to user 65532
   (`sudo apt-get install -y unzip` if `unzip` is missing):

   ```sh
   sudo unzip -o kamosu-backup.zip -d kamosu-data
   sudo chown -R 65532:65532 kamosu-data
   ```

   With rootless Podman, write `podman unshare` in place of `sudo`, here and
   in step 3.

5. Start Kamosu again: `docker compose up -d` with Docker Compose, or the
   `docker run` or `podman run` command you started it with.

**You should see** Kamosu serving in `docker logs kamosu`, and your recipes
as they stood at the Backup's moment. A line saying
`1 Job(s) were mid-flight at shutdown; marked failed…` is the Backup itself,
which was being taken when the copy was made, and does no harm.

A Backup from an older release restores the same way. The release you start
moves its database forward, as an upgrade does.

### After restoring

**End again what was ended since the Backup.** The log you kept in step 1
says what kind of thing was ended, when, and in whose account. It reaches
back only to when the container last started, so also ask each person what
they ended since the Backup:

```sh
grep -E '^kamosu-security event=(session_ended|access_key_ended|runner_key_revoked|calendar_link_ended|password_changed|passkey_removed|account_disabled|account_deleted)' kamosu-log-before-restore.txt
```

**You should see** one line for each, or nothing when none was. Read the
ones whose time, after `at=`, comes after the Backup's moment: `event=` says
what was ended, and `person=` whose account it was, or who did it. Then:

- Each person ends again, in their own **Settings**, what they ended since:
  a device in **Settings › Signing in**, a key in **Settings › Keys**, their
  calendar link in **Settings › Calendar**. A password changed since is the
  old one again: they change it again in **Settings › Signing in**.
- An Operator revokes again a Runner Key in
  **Settings › Runner and House Notes**, and disables or deletes an account
  again in **Settings › People**.
- Someone who recovered their password since the Backup gets a new recovery
  link, as [The first account and inviting people](/en/run/first-account/#looking-after-accounts)
  says: the old password works again, and so does everything the recovery
  ended. The log does not show a recovery: you know of it from the link you
  sent, or from the person.
- A Share Link leaves no line. Whoever ended one since the Backup ends it
  again, as [Share a recipe](/en/cook/share-a-recipe/#stop-sharing) says.

**Make again what was made since the Backup**, and give each to whatever held
it:

| What was made | Made again in | Given to |
| --- | --- | --- |
| A Runner Key | **Settings › Runner and House Notes** | The Runner's file, as [Set up a Runner](/en/run/runner/) says, then start the Runner again |
| An Access Key | **Settings › Keys** | The agent it was for, as [Connecting an agent](/en/run/agents/) says |
| An Add-only key | **Settings › Save from your phone** | The phone's Shortcut |
| A Share Link | The recipe's **Share** | Whoever had the old link |
| A calendar link | **Settings › Calendar** | The calendar app, in place of the old link |
| A passkey | **Settings › Signing in** | The device it signs in on |

## Taking a recipe elsewhere

A Backup is the whole instance. To take one recipe out, a cook uses the
recipe's own **Share**: a zip of readable Markdown notes holding the recipe
and its whole history, which another Kamosu imports and any text editor
opens, or a PDF.

## What next

[Settings and environment variables](/en/run/settings/).

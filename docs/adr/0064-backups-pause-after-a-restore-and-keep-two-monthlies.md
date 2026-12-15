# Backups pause after a restore, keep two monthlies, and take one now apart

_Built for [#837](https://github.com/BatterWorks/Kamosu/issues/837), 15 December 2026. It replaces the rotation of [ADR 0039](./0039-a-backup-is-three-archives-at-three-distances.md) where the two differ; the rest of ADR 0039 stands: one archive of the database and the Photographs, `VACUUM INTO`, a zip, nothing sent anywhere, fetching as an Operator power._

ADR 0039 kept one archive per slot and replaced each once it was its slot's age. An audit of `dev` on 12 December 2026 found four ways that rotation could leave no Backup holding the work an Operator needs, each losing it for good:

1. **"Take one now" replaced yesterday's daily.** The Backups page advised taking one before changing anything, so an Operator about to restore yesterday's daily deleted it by following the advice.
2. **After a restore, the rotation deleted the newer Backups within a day.** The slots were due by the stamps in the file names, and a restore leaves `backups/` alone, so the first tick replaced the daily with an archive of the restored, older library, and the weekly went within a week. Going back to the release before did the same to the archives the newer release took.
3. **For about a week after each monthly, nothing reached back past a few days.** The monthly was retaken on day 30 beside a weekly from day 28. ADR 0039 said that overlap "lasts a day"; it lasted until day 35, and the reach came back to a month only on day 60.
4. **A failed Backup told nobody**, and a full disk or a power cut could leave a part-written archive under a valid name with the one it replaced already deleted.

The maintainer chose on 15 December 2026 to change the design, not only the docs, and chose a second monthly over a page saying the reach dips.

## What was decided

| Place | Kept | A new one when the newest is | Reaches back |
| --- | --- | --- | --- |
| `daily` | 1 | a day old | to yesterday |
| `weekly` | 1 | seven days old | up to a week |
| `monthly` | 2 | thirty days old | from 30 to 60 days |
| `manual` | 1 | never by itself | to the last time an Operator asked |

- **"Take one now" writes a `manual` archive**, which replaces only the previous `manual` one. The rotation never takes it and it never takes the rotation's.
- **The monthly place keeps two.** A new monthly is taken when the newest is thirty days old, and the one before stays until the next, so some archive is always between 30 and 60 days old.
- **The database remembers the newest Backup it took**, in `backup_record`, written before each archive's snapshot, so each archive holds its own moment. A database put back from a Backup or a Snapshot remembers less than `backups/` holds, and that is the pause: **while the folder holds an archive newer than the database remembers, the hourly tick takes nothing and nothing is deleted.** "Take one now" still writes a `manual` archive, and deletes none, not even the `manual` before it. Settings › Backups says the rotation is paused. `resume_backups`, an Operator power noted in the Security Record as `backups_resumed`, says the restore is settled: the database takes the newest archive's moment, each place drops back to what it keeps, and the rotation carries on.
- **Every archive takes its name only once it is whole on disk.** It is written under a working name, synced, then renamed; the copies for further places go the same way, and the folder itself is synced before any archive it replaces is deleted.
- **A failed Backup is said in Settings › Backups**, with when and why, until one succeeds.
- **A `photographs/` folder that cannot be listed fails the Backup.** No folder at all is an instance with no Photographs yet, and backs up as before.

## Why

- **A restore is known from the database, not from the files.** ADR 0039 read everything off the file names so that nothing could disagree with what an Operator can restore. That stays true of what is listed and what is due. But a restore leaves the folder untouched and changes only the database, so only the database can say it went back. One stamp in it is the smallest thing that can: it travels inside every archive, and it covers a return to the release before with no code of its own, since a Snapshot is an older database too.
- **Pausing, not guessing.** Kamosu cannot tell whether an Operator still needs the newer archives. Only the Operator knows when the work has been picked back out of them, so the rotation waits for them to say so, and Settings says it is waiting.
- **Nothing is deleted while paused, and nothing new is taken by the tick.** A tick that took archives while paused would either delete one to keep the count, which is what the pause exists to stop, or grow the folder by an archive a day for as long as nobody looks. Taking none is the choice that cannot fill a disk. An Operator who wants a copy of the restored library takes one now.
- **Two monthlies cost one archive more** than ADR 0039's three, and buy a reach of a month that never dips. With three places of one file each, the oldest is always the next to be replaced, and the two left are at most a week old, so no rotation of three files can always reach a month.
- **The failure is held in memory.** A full disk is among the reasons a Backup fails, and the database is on the same disk. A failure kept in memory is lost at a restart, and the next tick, an hour on, finds it again.

## Considered options

- **Say on the Backups page what the rotation really reaches**, and keep three files. The ticket offered it; the maintainer chose the second monthly.
- **Detect a restore from the archives' own contents**, opening the newest to compare it with the live database. Rejected: it reads a whole archive every hour to answer what one stamp answers.
- **Pause on any database older than the newest archive by a margin.** Rejected: any margin is a guess about how long a restore takes, and the stamp needs none.
- **Keep taking Backups while paused, into new names.** Rejected: see above, it either deletes or fills the disk.

## Consequences

- **`/data` holds up to five archives**, each about the size of the library, and more while paused if an Operator keeps taking one now.
- **Archives taken before this change carry no stamp.** A database restored from one, or a Snapshot from before it, remembers nothing, and the rotation cannot tell it went back. The protection starts with the first Backup this release takes. A release before this one, gone back to, still rotates as ADR 0039 said.
- **The first "Take one now" on a new instance fills only `manual`.** The rotation's three places fill at the first tick, an hour after Kamosu starts.
- **An Operator who never says the restore is settled has no new Backups taken by the tick.** Settings › Backups says so for as long as it lasts.
- **A clock gone back pauses the rotation.** Each Backup writes its own moment, even when it is earlier than the one before, so a clock moved back looks like a restore until an Operator carries on. The other way round, keeping the latest moment ever seen, would let one reading of a clock far ahead stay in every archive after it and turn the pause off for good. A pause that need not have been loses nothing.
- **The moment is written through the instance's own connection**, never the snapshot's, so a Backup never commits between another write's read and its write.
- **Saying the restore is settled waits a few seconds for a Backup being taken**, then is refused as busy: one taken by hand can take longer than a request may.

//! Backups: taking one, listing them, the hourly tick that keeps them at
//! three distances, and carrying on after a restore (ADR 0039, ADR 0064).

use super::*;

impl Core {
    /// How often Kamosu looks at whether a Backup is owed.
    ///
    /// Hourly, which is not the same as backing up hourly: the three slots are
    /// due on their own cadences (ADR 0039) and the wake-up finds nothing owed
    /// twenty-three times out of twenty-four. It is a short tick rather than a
    /// daily one so that a server restarted every evening still gets a Backup
    /// — a daily timer that resets at every boot is a daily timer that never
    /// fires.
    const BACKUP_TICK: std::time::Duration = std::time::Duration::from_secs(60 * 60);

    // --- Backups (#78, ADR 0039) --------------------------------------------

    /// Take a Backup now: one archive holding a consistent database snapshot
    /// and every Photograph, written under `/data` beside the database.
    ///
    /// The same work the hourly tick does, asked for by name, into a place of
    /// its own: somebody asking for a Backup is usually about to do something
    /// to the server, and must not lose yesterday's daily by asking (#837).
    ///
    /// A **Job**, because a Backup is the size of the library: on an instance
    /// with years of cooking in it this copies gigabytes, which is what
    /// `Kind::Job` means (`catalogue::Kind`). It also puts the work on the
    /// blocking pool rather than the runtime the Doors answer on.
    pub fn take_backup(&self, job: Option<&JobProgress>) -> Result<Value, OpError> {
        if let Some(job) = job {
            job.report(0, Some(1), "copying the database and the Photographs");
        }
        self.keep_backups(backups::Ask::Now)
    }

    /// One run of the Backups, by the tick or by name, and what it leaves
    /// Settings to say: a failure is kept, with its moment and its reason, and
    /// a success forgets it (#837). Kept in memory rather than the database,
    /// because a full disk is among the reasons a Backup fails.
    pub fn keep_backups(&self, ask: backups::Ask) -> Result<Value, OpError> {
        let ran = backups::run(&self.db, ask);
        match &ran {
            // Only a Backup taken forgets a failure: a tick with nothing
            // owed, or one while paused, took none and proves nothing.
            Ok(report)
                if report["taken"]
                    .as_array()
                    .is_some_and(|taken| !taken.is_empty()) =>
            {
                *self.backup_failure() = None;
            }
            Ok(_) => {}
            Err(error) => self.note_backup_failure(&error.message),
        }
        ran
    }

    fn backup_failure(&self) -> std::sync::MutexGuard<'_, Option<Value>> {
        self.backup_failure
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Keep why the last Backup failed, for Settings to say.
    pub(super) fn note_backup_failure(&self, why: &str) {
        // On SQLite's clock, as every timestamp is, but not through the
        // instance's database, which may be what failed.
        let at: String = rusqlite::Connection::open_in_memory()
            .and_then(|clock| {
                clock.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')", [], |row| {
                    row.get(0)
                })
            })
            .unwrap_or_default();
        *self.backup_failure() = Some(json!({ "at": at, "why": why }));
    }

    /// Every Backup this instance holds, newest first, whether the rotation
    /// is paused after a restore, and why the last Backup failed if it did.
    /// The list is recomputed from the directory each time rather than from a
    /// table: the files are the truth about what can be restored, and a tally
    /// could disagree with them.
    pub fn list_backups(&self) -> Result<Value, OpError> {
        let held = backups::list(&self.data_dir())?;
        let paused = self.db.with_conn(|conn| backups::is_paused(conn, &held))?;
        let last_failure = self.backup_failure().clone();
        Ok(json!({
            "backups": backups::as_json(&held),
            "paused": paused,
            "last_failure": last_failure,
        }))
    }

    /// Say a restore is settled: the rotation carries on, and the archives
    /// kept while it was paused drop back to what each place keeps (#837).
    pub fn resume_backups(&self, by: &Caller) -> Result<Value, OpError> {
        let (resumed, was_paused) = backups::resume(&self.db)?;
        if was_paused {
            self.note(
                Event::instance("backups_resumed", Some(by)).naming(self.named_credential(by)),
            );
        }
        Ok(resumed)
    }

    /// Where one named Backup sits, for the out-of-band route to send. An
    /// archive is far too large to wrap in a JSON envelope, so it travels as
    /// its own bytes exactly as a Photograph does (ADR 0001). Asking is
    /// fetching it, and every Operator's Security Record says who did
    /// (#371): an archive holds every password hash on the instance.
    pub fn fetch_backup(&self, by: &Caller, name: &str) -> Result<std::path::PathBuf, OpError> {
        let path = backups::archive_path(&self.data_dir(), name)?;
        if !path.is_file() {
            return Err(OpError::not_found("no such Backup"));
        }
        self.note(
            Event::instance("backup_fetched", Some(by))
                .naming(self.named_credential(by))
                .saying(json!({ "backup": name })),
        );
        Ok(path)
    }
}

/// Keep the Backups current for as long as the instance serves (#78).
///
/// Deliberately not a Job, for the same reason the orphan sweep is not one:
/// nobody asked for this and nobody is watching it. A failed run is logged and
/// kept for Settings › Backups to say (#837), and the next wake-up recomputes
/// what is owed from the files themselves, so there is no state a failure can
/// corrupt.
///
/// The first wake-up is one tick away rather than immediate. Backing up at
/// startup would put a copy of the whole library between an Operator restarting
/// the instance and it answering, and would take a fresh archive after every
/// restart — which is how three slots become one moment repeated three times.
pub(super) fn spawn_backups(core: Arc<Core>) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval_at(
            tokio::time::Instant::now() + Core::BACKUP_TICK,
            Core::BACKUP_TICK,
        );
        loop {
            ticker.tick().await;
            let core = core.clone();
            // Blocking SQLite and a great many file bytes: never on the
            // runtime the Doors answer on.
            let keeping = core.clone();
            let taken = tokio::task::spawn_blocking(move || {
                keeping.keep_backups(crate::backups::Ask::WhenDue)
            })
            .await;
            match taken {
                Ok(Ok(report)) => {
                    let taken = report["taken"].as_array().map(Vec::len).unwrap_or(0);
                    if taken > 0 {
                        tracing::info!(target: "kamosu::backups", report = %report, "Backup taken");
                    }
                }
                Ok(Err(error)) => {
                    tracing::warn!(target: "kamosu::backups", %error, "Backup failed");
                }
                Err(error) => {
                    tracing::warn!(target: "kamosu::backups", %error, "Backup panicked");
                    core.note_backup_failure(&format!("the Backup stopped unexpectedly: {error}"));
                }
            }
        }
    });
}

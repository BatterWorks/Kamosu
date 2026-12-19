//! Photographs: storing and reading them, who may see one, display copies,
//! and the daily sweep of pictures nothing refers to any more.

use super::*;

impl Core {
    /// How often the orphan sweep runs by itself.
    ///
    /// Daily, and never on a schedule anyone has to configure: a picture worth
    /// keeping for a week is not worth an environment variable.
    const SWEEP_EVERY: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

    /// Remake an uploaded picture and give it its identity (ADR 0017). Two
    /// uploads of the same picture — including this one, again — answer the
    /// same id: the write is `INSERT OR IGNORE`, never a duplicate.
    /// Busy while two pictures are being remade (#538).
    pub fn store_photograph(&self, bytes: &[u8]) -> Result<Value, OpError> {
        let remade = self.pictures.remake(bytes)?;
        self.store_remade(&remade)
    }

    /// [`Core::store_photograph`] for a picture an import brings, which waits
    /// its turn rather than being answered busy: busy, it would be left out
    /// of what landed (#538).
    pub fn store_photograph_in_turn(&self, bytes: &[u8]) -> Result<Value, OpError> {
        let remade = self.pictures.remake_in_turn(bytes)?;
        self.store_remade(&remade)
    }

    /// Test-only, compiled only under the `test-jobs` feature: hold one of
    /// the places a picture is remade in until the answer is dropped (#538).
    #[cfg(feature = "test-jobs")]
    pub fn hold_a_picture_place(&self) -> Result<photographs::Place<'_>, OpError> {
        self.pictures.hold_a_place()
    }

    fn store_remade(&self, remade: &[u8]) -> Result<Value, OpError> {
        let hash = photographs::hash_bytes(remade);
        self.record_photograph(&hash, remade)?;
        Ok(json!({ "photograph_id": hash }))
    }

    /// Store a Photograph exactly as it arrived, with no remaking (ADR 0017):
    /// one already made and travelling in a Bundle is stored byte-for-byte, so
    /// that two instances receiving the same Bundle cannot re-encode their way
    /// into disagreeing about what its bytes are. `import_bundle` stores
    /// every Photograph whose bytes hash to the name it arrived under this way,
    /// through [`Core::upload_photograph_verbatim`].
    pub fn store_photograph_verbatim(&self, bytes: &[u8]) -> Result<Value, OpError> {
        // Kept as it arrived, but not taken on trust: a Bundle is a file a
        // stranger wrote, and the picture inside it is checked by its header
        // exactly as an uploaded one is (ADR 0017, ADR 0034). What is refused
        // here is refused before any decode, which is the whole point of
        // checking at all.
        photographs::check(bytes)?;
        let hash = photographs::hash_bytes(bytes);
        self.record_photograph(&hash, bytes)?;
        Ok(json!({ "photograph_id": hash }))
    }

    /// Write a Photograph's bytes under its hash if not already present, and
    /// record the hash — the part `store_photograph` and
    /// `store_photograph_verbatim` share once each has decided what the bytes
    /// to store actually are.
    ///
    /// **Whether the file is there is asked under the database lock, with the
    /// row written** (#541). The sweep removes a file under that lock too,
    /// and only while no row names it, so the two take turns. Asked outside
    /// it, a picture uploaded again just after the sweep forgot its row would
    /// find the file still there, skip writing it, and put its row back for
    /// the sweep to take the file from under: a row that is never swept
    /// again, naming bytes that are gone.
    ///
    /// **A file at the name is kept only when its bytes hash to it** (#835).
    /// One a full disk cut short, before writes were whole, or restored from
    /// a Backup taken mid-write, would otherwise be kept for good, however
    /// often the picture is sent again.
    pub(super) fn record_photograph(&self, hash: &str, bytes: &[u8]) -> Result<(), OpError> {
        let path = photographs::photograph_path(&self.data_dir(), hash)?;
        self.db().with_conn(|conn| {
            if !photographs::file_holds(&path, hash) {
                std::fs::create_dir_all(photographs::photographs_dir(&self.data_dir())).map_err(
                    |e| OpError::internal(format!("cannot create Photographs directory: {e}")),
                )?;
                photographs::write_whole(&path, bytes)
                    .map_err(|e| OpError::internal(format!("cannot store Photograph: {e}")))?;
                // A Display Copy drawn from what stood here before is drawn
                // again from the picture as it is now.
                for size in photographs::DisplaySize::ALL {
                    let _ = std::fs::remove_file(photographs::display_path(
                        &self.data_dir(),
                        hash,
                        size,
                    )?);
                }
            }
            // A picture recorded again starts its week afresh: its old mark
            // would have the next sweep take it before the save that names it.
            conn.execute(
                "INSERT INTO photographs (hash) VALUES (?1)
                 ON CONFLICT (hash) DO UPDATE SET unreferenced_since = NULL",
                params![hash],
            )
            .map_err(|e| OpError::internal(format!("cannot record Photograph: {e}")))?;
            Ok(())
        })
    }

    /// A picture a Person uploaded, remembered as theirs so they can read it
    /// back before anything names it (#99). What the upload answers is exactly
    /// what [`Core::store_photograph`] answers, whether or not the picture was
    /// already here, so uploading still tells the caller nothing.
    pub fn upload_photograph(&self, caller: &Caller, bytes: &[u8]) -> Result<Value, OpError> {
        let stored = self.store_photograph(bytes)?;
        self.remember_upload(caller, stored)
    }

    /// [`Core::upload_photograph`] for a picture an import brings in, waiting
    /// its turn (#538). Whoever imports it handed its bytes over, so it is
    /// theirs to name in the recipe that lands (#857).
    pub fn upload_photograph_in_turn(
        &self,
        caller: &Caller,
        bytes: &[u8],
    ) -> Result<Value, OpError> {
        let stored = self.store_photograph_in_turn(bytes)?;
        self.remember_upload(caller, stored)
    }

    /// [`Core::upload_photograph`] for a picture a Bundle carries, stored as it
    /// arrived.
    pub(super) fn upload_photograph_verbatim(
        &self,
        caller: &Caller,
        bytes: &[u8],
    ) -> Result<Value, OpError> {
        let stored = self.store_photograph_verbatim(bytes)?;
        self.remember_upload(caller, stored)
    }

    /// Remember a picture just stored as this Person's upload, and when they
    /// last made it: one made again is put somewhere again (#857).
    fn remember_upload(&self, caller: &Caller, stored: Value) -> Result<Value, OpError> {
        let hash = stored["photograph_id"]
            .as_str()
            .ok_or_else(|| OpError::internal("a stored Photograph came back with no id"))?;
        self.db().with_conn(|conn| {
            conn.execute(
                "INSERT INTO photograph_uploads (hash, person_id) VALUES (?1, ?2)
                 ON CONFLICT (hash, person_id) DO UPDATE SET uploaded_at = excluded.uploaded_at",
                params![hash, caller.person_id],
            )
            .map_err(|e| OpError::internal(format!("cannot record the upload: {e}")))?;
            Ok(())
        })?;
        Ok(stored)
    }

    /// Read a Photograph's own bytes back, for a caller who may see it — the
    /// out-of-band Web Door route asks for these directly; no Operation wraps
    /// binary output in JSON.
    ///
    /// **Who may see it is asked here and not in the Door** (ADR 0001): the
    /// route carries raw bytes, so it never passes through the Catalogue's
    /// dispatch, and a check written into the Door would be the bug that rule
    /// names. A caller who may not see it is told exactly what a hash this
    /// instance never held is told (ADR 0040) — a Photograph's id is a hash of
    /// its bytes, so anybody holding the file can name it (ADR 0017).
    pub fn read_photograph(&self, caller: &Caller, hash: &str) -> Result<Vec<u8>, OpError> {
        self.may_see_photograph(caller, hash)?;
        self.photograph_bytes(hash)
    }

    /// Read a Photograph's bytes with no question asked of who wants them —
    /// for the paths that have already decided: a Share Link that carries the
    /// picture, a Sheet or Bundle of a recipe the caller may read.
    pub(super) fn photograph_bytes(&self, hash: &str) -> Result<Vec<u8>, OpError> {
        std::fs::read(photographs::photograph_path(&self.data_dir(), hash)?)
            .map_err(|_| photographs::no_such_photograph())
    }

    /// Refuse, as if the picture were not here at all, unless this caller can
    /// already see it somewhere (#99). Three places count, and ADR 0026's
    /// boundary — the Kitchens you cook in — is the whole of the first two:
    ///
    /// - **a Version** naming it, carried by a Branch of a Kitchen the caller
    ///   cooks in. Every Version the Branch carries, not only its head,
    ///   because the Thread opens any of them (ADR 0005); a Translation is a
    ///   Branch like any other, so it is covered by the same join (ADR 0006).
    /// - **an Attempt** holding it, of the caller's own or of anybody in the
    ///   household: the people sharing with them a Kitchen that holds the
    ///   Lineage, the scope [`cooking_record`] already uses. A household
    ///   Attempt counts for its own pictures only; the Version it pins is the
    ///   cook's own business, while their own Attempts count whole, since the
    ///   Diary shows them after the recipe has gone.
    /// - **an upload** of it by the caller, or an import of theirs that
    ///   brought it. This is what lets the writing screen show a picture
    ///   before the save names it, and the save name it (#857).
    ///
    /// A Branch that arrived in a Bundle short of a picture withholds it: its
    /// Versions name the picture, and neither they nor a cooking of them
    /// count as the first two do (#857).
    ///
    /// The uploader keeps it for good, not only while it is attached to
    /// nothing. Limiting it that way makes an oracle of its own: upload a picture, and whether you can
    /// read it back would say whether some recipe on the instance shows it.
    /// An uploader holds the bytes already, so reading them back leaks
    /// nothing. The household, meanwhile, loses a detached picture at once
    /// rather than when the sweep takes it a week later.
    ///
    /// **Asked fresh every time, not kept in a table beside the sweep.** The
    /// Recipes screen asks for dozens of Display Copies at once, so this runs
    /// in bursts — but each one is a few indexed joins filtered by `instr` on
    /// the stored JSON, so only the rows that could name this hash are parsed.
    /// A kept table would need the sweep's reasoning about tallies (see
    /// [`Core::referenced_photographs`]) and would only move the cost to the
    /// writes, where a stale row wrongly *grants* a picture.
    ///
    /// Runs before any file is read, so a refused ask never draws a Display
    /// Copy: that is work a stranger could cause at will (ADR 0032).
    fn may_see_photograph(&self, caller: &Caller, hash: &str) -> Result<(), OpError> {
        let seen = self
            .db()
            .with_conn(|conn| photograph_seen_by(conn, &caller.person_id, hash))?;
        if seen {
            Ok(())
        } else {
            Err(photographs::no_such_photograph())
        }
    }

    /// How long a Photograph nothing points at is kept before the sweep takes
    /// it. A week, so that detaching a picture and putting it back — or
    /// editing a recipe in two sittings — never costs you the picture.
    const ORPHAN_GRACE_DAYS: i64 = 7;

    /// Every Photograph anything still points at, worked out **from scratch**.
    ///
    /// Three things reach a Version, and all count:
    ///
    /// - a Branch, at every sequence and not merely its head — a Version is
    ///   never rewritten and the Thread lets a person open and cook from any of
    ///   them (ADR 0005), so a picture named by an old Version is still in use;
    /// - an Attempt, which pins the Version it is cooking from (ADR 0010) —
    ///   that Version's pictures are on a screen in a kitchen right now;
    /// - an Attempt's As Cooked, the recipe as it was cooked: the cooking
    ///   shows its pictures, and promoting it writes them into the recipe
    ///   (#835).
    ///
    /// An Attempt also holds Photographs of its **own** — the pictures taken
    /// during that cooking (#59) — which belong to no Version at all. They are
    /// counted here for the same reason the rest is: a cooking record is a
    /// diary somebody keeps, and the sweep taking its pictures away a week
    /// later because no recipe happens to name them is the one failure this
    /// whole design exists to prevent.
    ///
    /// What does *not* count is a row left in `versions` that nothing reaches.
    /// A collapsing save repoints `branch_versions` at a fresh Version and
    /// leaves the one it replaced behind (ADR 0005's append-only rule applies
    /// to what a Branch carries, not to the row store). Reading `versions`
    /// whole would count those as live and the sweep would never take
    /// anything — the bug this join exists to prevent.
    ///
    /// Recomputing this each run is what makes the sweep safe. The alternative
    /// — a count kept as pictures are attached and detached — has one failure
    /// mode that deletes a picture still on screen, silently and permanently.
    ///
    /// Takes the connection rather than reaching for one, so the sweep can do
    /// its whole read-and-write inside a single `with_conn` — see
    /// [`Core::sweep_photographs`] for why that matters.
    fn referenced_photographs(
        conn: &rusqlite::Connection,
    ) -> Result<std::collections::HashSet<String>, OpError> {
        let mut statement = conn
            .prepare(
                "SELECT versions.content FROM versions
                 JOIN branch_versions ON branch_versions.version_id = versions.id
                 UNION
                 SELECT versions.content FROM versions
                 JOIN attempts ON attempts.version_id = versions.id
                 UNION
                 SELECT versions.content FROM versions
                 JOIN attempts ON attempts.as_cooked_version_id = versions.id",
            )
            .map_err(|e| OpError::internal(format!("cannot read Versions: {e}")))?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| OpError::internal(format!("cannot read Versions: {e}")))?;

        let mut referenced = std::collections::HashSet::new();
        for row in rows {
            let content =
                row.map_err(|e| OpError::internal(format!("cannot read a Version: {e}")))?;
            // A Version whose content will not parse is a damaged row, not a
            // licence to delete pictures. Skipping it here would treat its
            // photographs as unreferenced, so it is a hard failure.
            let value: Value = serde_json::from_str(&content).map_err(|e| {
                OpError::internal(format!("a Version's content is not readable: {e}"))
            })?;
            if let Some(hash) = value.get("main_photo").and_then(Value::as_str) {
                referenced.insert(hash.to_string());
            }
            if let Some(steps) = value.get("steps").and_then(Value::as_array) {
                for step in steps {
                    if let Some(hash) = step.get("photo").and_then(Value::as_str) {
                        referenced.insert(hash.to_string());
                    }
                }
            }
        }

        // The Photographs an Attempt holds in its own right (#59). Read from
        // the Attempts themselves, since no Version names them.
        let mut statement = conn
            .prepare("SELECT photographs FROM attempts")
            .map_err(|e| OpError::internal(format!("cannot read Attempts: {e}")))?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| OpError::internal(format!("cannot read Attempts: {e}")))?;
        for row in rows {
            let stored =
                row.map_err(|e| OpError::internal(format!("cannot read an Attempt: {e}")))?;
            // As above: an unreadable row is a damaged row, never a licence to
            // delete somebody's pictures.
            let listed: Vec<String> = serde_json::from_str(&stored).map_err(|e| {
                OpError::internal(format!("an Attempt's Photographs are not readable: {e}"))
            })?;
            referenced.extend(listed);
        }

        Ok(referenced)
    }

    /// The orphan sweep: take away Photographs nothing has pointed at for a
    /// week, and their Display Copies with them (#46, ADR 0017).
    ///
    /// Each run recomputes what is referenced rather than trusting a tally,
    /// then writes `unreferenced_since` to match. So the mark is a *derived*
    /// fact that every run re-derives: a picture detached and re-attached
    /// inside the week has its mark cleared and survives, and a mark that is
    /// somehow wrong is corrected by the next run rather than compounding.
    ///
    /// Display Copies go with the Photograph because they are worked out from
    /// it and are worth nothing without it.
    ///
    /// **The whole decision happens inside one `with_conn`**, which holds the
    /// one database connection's lock for its duration and so cannot interleave
    /// with a `save_recipe_version`. Working out what is referenced, aging the
    /// marks and deleting the rows in separate locks would leave a window in
    /// which a picture re-attached after the check is deleted anyway — the
    /// exact failure this design exists to prevent, and the one failure here
    /// that no later run can undo.
    ///
    /// Files are removed only once that transaction has committed, so the
    /// bytes never go while a row that names them could still be rolled back.
    /// A crash between the two leaves unreferenced files with no rows, which
    /// costs disk and nothing else. They are removed under the lock again,
    /// each only while no row names it: the same picture uploaded in between
    /// has put its row back and keeps its bytes (#541, `record_photograph`).
    pub fn sweep_photographs(&self) -> Result<Value, OpError> {
        let (referenced_count, newly_marked, cleared, swept) = self.db().with_conn(|conn| {
            let referenced = Self::referenced_photographs(conn)?;

            let known: Vec<(String, Option<String>)> = {
                let mut statement = conn
                    .prepare("SELECT hash, unreferenced_since FROM photographs")
                    .map_err(|e| OpError::internal(format!("cannot list Photographs: {e}")))?;
                let rows = statement
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                    .map_err(|e| OpError::internal(format!("cannot list Photographs: {e}")))?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| OpError::internal(format!("cannot list a Photograph: {e}")))?
            };

            let mut newly_marked = 0_i64;
            let mut cleared = 0_i64;
            let mut swept: Vec<String> = Vec::new();

            for (hash, unreferenced_since) in known {
                if referenced.contains(&hash) {
                    // In use. Clear any mark: the spell has ended.
                    if unreferenced_since.is_some() {
                        conn.execute(
                            "UPDATE photographs SET unreferenced_since = NULL WHERE hash = ?1",
                            params![hash],
                        )
                        .map_err(|e| OpError::internal(format!("cannot clear the mark: {e}")))?;
                        cleared += 1;
                    }
                    continue;
                }

                match unreferenced_since {
                    // First sweep to find it unreferenced: start the clock,
                    // take nothing. Nothing is ever deleted on the run that
                    // first notices it.
                    None => {
                        conn.execute(
                            "UPDATE photographs
                             SET unreferenced_since = strftime('%Y-%m-%dT%H:%M:%fZ','now')
                             WHERE hash = ?1",
                            params![hash],
                        )
                        .map_err(|e| OpError::internal(format!("cannot mark: {e}")))?;
                        newly_marked += 1;
                    }
                    Some(_) => {
                        // Old enough? Ask SQLite, so the comparison uses the
                        // same clock and format every other timestamp does.
                        let due: bool = conn
                            .query_row(
                                "SELECT unreferenced_since <= \
                                 strftime('%Y-%m-%dT%H:%M:%fZ','now', ?2) \
                                 FROM photographs WHERE hash = ?1",
                                params![hash, format!("-{} days", Self::ORPHAN_GRACE_DAYS)],
                                |row| row.get(0),
                            )
                            .map_err(|e| {
                                OpError::internal(format!("cannot age a Photograph: {e}"))
                            })?;
                        if !due {
                            continue;
                        }
                        conn.execute("DELETE FROM photographs WHERE hash = ?1", params![hash])
                            .map_err(|e| {
                                OpError::internal(format!("cannot forget a Photograph: {e}"))
                            })?;
                        swept.push(hash);
                    }
                }
            }

            Ok((referenced.len(), newly_marked, cleared, swept))
        })?;

        self.remove_swept_files(&swept)?;
        let data_dir = self.data_dir();
        for folder in [
            photographs::photographs_dir(&data_dir),
            photographs::display_dir(&data_dir),
            photographs::cards_dir(&data_dir),
        ] {
            photographs::remove_writes_left_behind(&folder);
        }

        Ok(json!({
            "referenced": referenced_count,
            "newly_unreferenced": newly_marked,
            "back_in_use": cleared,
            "swept": swept.len(),
            "swept_photograph_ids": swept,
        }))
    }

    /// Remove the bytes of Photographs whose rows the sweep has forgotten,
    /// with their Display Copies. A file that will not delete is left for the
    /// next sweep to meet again.
    ///
    /// Done under the database lock, and only for a hash no row names now:
    /// one uploaded again since its row went has its row back, and
    /// `record_photograph` decided under the same lock that its file was
    /// there to keep (#541).
    fn remove_swept_files(&self, swept: &[String]) -> Result<(), OpError> {
        if swept.is_empty() {
            return Ok(());
        }
        self.db().with_conn(|conn| {
            for hash in swept {
                let recorded_again = conn
                    .query_row(
                        "SELECT 1 FROM photographs WHERE hash = ?1",
                        params![hash],
                        |_| Ok(()),
                    )
                    .optional()
                    .map_err(|e| OpError::internal(format!("cannot read a Photograph: {e}")))?
                    .is_some();
                if recorded_again {
                    continue;
                }
                for size in photographs::DisplaySize::ALL {
                    let _ = std::fs::remove_file(photographs::display_path(
                        &self.data_dir(),
                        hash,
                        size,
                    )?);
                }
                let _ = std::fs::remove_file(photographs::photograph_path(&self.data_dir(), hash)?);
            }
            Ok(())
        })
    }

    /// Read a Display Copy, generating and caching it on first ask. Display
    /// Copies are worked out from the Photograph and kept only for
    /// convenience (ADR 0017), so a missing one is made rather than an error.
    ///
    /// Asks [`Core::may_see_photograph`] first, before the cache as much as
    /// before the drawing: a cached copy is still somebody's picture.
    pub fn read_display_copy(
        &self,
        caller: &Caller,
        hash: &str,
        size: photographs::DisplaySize,
    ) -> Result<Vec<u8>, OpError> {
        self.may_see_photograph(caller, hash)?;
        self.display_copy_bytes(hash, size)
    }

    /// [`Core::read_display_copy`] with no question asked of who wants it,
    /// for the paths that have already decided, as [`Core::photograph_bytes`].
    pub(super) fn display_copy_bytes(
        &self,
        hash: &str,
        size: photographs::DisplaySize,
    ) -> Result<Vec<u8>, OpError> {
        let path = photographs::display_path(&self.data_dir(), hash, size)?;
        if let Ok(cached) = std::fs::read(&path) {
            return Ok(cached);
        }
        let source = self.photograph_bytes(hash)?;
        let copy = photographs::display_copy(&source, size.long_edge())?;
        std::fs::create_dir_all(photographs::display_dir(&self.data_dir())).map_err(|e| {
            OpError::internal(format!("cannot create Display Copies directory: {e}"))
        })?;
        // Whole or not at all (#835): a copy cut short at its name would be
        // read back from the cache for good.
        photographs::write_whole(&path, &copy)
            .map_err(|e| OpError::internal(format!("cannot cache Display Copy: {e}")))?;
        Ok(copy)
    }
}

/// Run the orphan sweep on a timer for as long as the instance serves (#46).
///
/// Deliberately not a Job: a Job is work someone asked for and can watch, and
/// nobody asks for this. It answers to nothing, reports to nothing, and a
/// failed run is logged and forgotten — the next run recomputes everything
/// from scratch anyway, so there is no state for a failure to corrupt.
///
/// The same daily pass clears staged uploads nobody used (#69), the other
/// kind of file Kamosu holds only for as long as something needs it, and
/// Originals 30 days after their Job ended (#270).
///
/// The work itself is blocking SQLite and filesystem calls, so it goes to a
/// blocking thread rather than stalling the runtime the Doors answer on.
pub(super) fn spawn_orphan_sweep(core: Arc<Core>) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Core::SWEEP_EVERY);
        loop {
            ticker.tick().await;
            let core = core.clone();
            let swept = tokio::task::spawn_blocking(move || {
                let uploads = core.sweep_uploads()?;
                // A fault among the Originals leaves the rest of the pass
                // to run, and the next day's tries them again.
                let originals = core.sweep_originals().unwrap_or_else(|error| {
                    tracing::warn!(target: "kamosu::sweep", %error, "Originals sweep failed");
                    0
                });
                let security_events = core.sweep_security_record().unwrap_or_else(|error| {
                    tracing::warn!(target: "kamosu::sweep", %error, "Security Record sweep failed");
                    0
                });
                let mut report = core.sweep_photographs()?;
                report["uploads_swept"] = json!(uploads);
                report["originals_swept"] = json!(originals);
                report["security_events_swept"] = json!(security_events);
                Ok::<_, OpError>(report)
            })
            .await;
            match swept {
                Ok(Ok(report)) => {
                    tracing::info!(target: "kamosu::sweep", report = %report, "orphan sweep");
                }
                Ok(Err(error)) => {
                    tracing::warn!(target: "kamosu::sweep", %error, "orphan sweep failed");
                }
                Err(error) => {
                    tracing::warn!(target: "kamosu::sweep", %error, "orphan sweep panicked");
                }
            }
        }
    });
}

/// The `meta` key that says Display Copies and cards from before #835 are
/// gone.
const DERIVED_PICTURES_WRITTEN_WHOLE: &str = "derived_pictures_written_whole";

/// Throw away every Display Copy and Share Link card, once (#835).
///
/// Not a numbered migration: a migration's Rust half is handed the
/// connection alone, never the data folder, and this is files.
///
/// Until then each was written straight to its name, so one a full disk cut
/// short stands there still and would be served for good. Both are drawn
/// again from what they are made of on the next ask, so emptying their
/// folders loses nothing. The database remembers it was done, so a start
/// after that keeps what was drawn whole since.
pub(super) fn throw_away_derived_pictures_once(db: &Db) -> Result<(), OpError> {
    let data_dir = db.data_dir().to_path_buf();
    db.with_conn(|conn| {
        let done = conn
            .query_row(
                "SELECT 1 FROM meta WHERE key = ?1",
                [DERIVED_PICTURES_WRITTEN_WHOLE],
                |_| Ok(()),
            )
            .optional()
            .map_err(|e| OpError::internal(format!("cannot read the meta ledger: {e}")))?
            .is_some();
        if done {
            return Ok(());
        }
        for folder in [
            photographs::display_dir(&data_dir),
            photographs::cards_dir(&data_dir),
        ] {
            match std::fs::remove_dir_all(&folder) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(OpError::internal(format!(
                        "cannot empty {}: {e}",
                        folder.display()
                    )));
                }
            }
        }
        conn.execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES (?1, '1')",
            [DERIVED_PICTURES_WRITTEN_WHOLE],
        )
        .map_err(|e| OpError::internal(format!("cannot write the meta ledger: {e}")))?;
        Ok(())
    })
}

/// Whether this Person can already see this Photograph somewhere — the rule
/// [`Core::may_see_photograph`] explains.
///
/// Every query narrows with `instr` on the stored JSON before anything is
/// parsed, so a burst of Display Copies costs a string search per candidate
/// row rather than a parse of the whole library. What `instr` finds is then
/// confirmed field by field: a hash typed into a recipe's words is not a
/// picture the recipe shows.
pub(crate) fn photograph_seen_by(
    conn: &Connection,
    person_id: &str,
    hash: &str,
) -> Result<bool, OpError> {
    let failed = |e: rusqlite::Error| OpError::internal(format!("cannot read who sees it: {e}"));

    let uploaded: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM photograph_uploads WHERE hash = ?1 AND person_id = ?2)",
            params![hash, person_id],
            |row| row.get(0),
        )
        .map_err(failed)?;
    if uploaded {
        return Ok(true);
    }

    // A Version carried by a Branch of a Cookbook this Person may see.
    let mut statement = conn
        .prepare_cached(
            "SELECT versions.content FROM versions
               JOIN branch_versions ON branch_versions.version_id = versions.id
               JOIN branches ON branches.id = branch_versions.branch_id
              WHERE branches.cookbook_id IN
                        (SELECT cookbook_id FROM visible_cookbooks WHERE person_id = ?2)
                AND instr(versions.content, ?1) > 0
                AND NOT EXISTS (SELECT 1 FROM photographs_withheld AS withheld
                                 WHERE withheld.holder_id = branches.id AND withheld.hash = ?1)",
        )
        .map_err(failed)?;
    let contents = statement
        .query_map(params![hash, person_id], |row| row.get::<_, String>(0))
        .map_err(failed)?;
    for content in contents {
        if stored_content_shows(&content.map_err(failed)?, hash) {
            return Ok(true);
        }
    }

    // An Attempt: this Person's own, whole — its pictures and the Versions it
    // pins — or one of their company's on a recipe they may see, for the
    // pictures it holds itself (#131, question 1). The Versions do not count
    // where the Branch cooked, or the cooking itself, withholds the picture.
    let mut statement = conn
        .prepare_cached(
            &"SELECT attempts.person_id = ?2 AND NOT EXISTS (
                        SELECT 1 FROM photographs_withheld AS withheld
                         WHERE withheld.hash = ?1
                           AND withheld.holder_id IN (attempts.branch_id, attempts.id)),
                    attempts.photographs,
                    pinned.content, as_cooked.content
               FROM attempts
               JOIN versions AS pinned ON pinned.id = attempts.version_id
               LEFT JOIN versions AS as_cooked ON as_cooked.id = attempts.as_cooked_version_id
              WHERE (instr(attempts.photographs, ?1) > 0
                     OR instr(pinned.content, ?1) > 0
                     OR instr(as_cooked.content, ?1) > 0)
                AND (attempts.person_id = ?2 OR (
                      attempts.person_id IN (COMPANY)
                      AND EXISTS (
                        SELECT 1 FROM branches
                         WHERE branches.lineage_id = attempts.lineage_id
                           AND branches.cookbook_id IN
                               (SELECT cookbook_id FROM visible_cookbooks WHERE person_id = ?2))))"
                .replace("COMPANY", &company_of("?2")),
        )
        .map_err(failed)?;
    let attempts = statement
        .query_map(params![hash, person_id], |row| {
            Ok((
                row.get::<_, bool>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(failed)?;
    for attempt in attempts {
        let (versions_count, held, pinned, as_cooked) = attempt.map_err(failed)?;
        let held: Vec<String> = serde_json::from_str(&held).unwrap_or_default();
        if held.iter().any(|photograph| photograph == hash) {
            return Ok(true);
        }
        if !versions_count {
            continue;
        }
        if std::iter::once(pinned)
            .chain(as_cooked)
            .any(|content| stored_content_shows(&content, hash))
        {
            return Ok(true);
        }
    }

    Ok(false)
}

/// [`content_shows_photograph`] over a Version's content as it is stored.
///
/// A row that will not parse shows nothing, so its pictures are refused: the
/// safe way to fail here, where the sweep's hard failure would be the unsafe
/// one. It is still said, since a damaged Version is worth knowing about.
fn stored_content_shows(stored: &str, hash: &str) -> bool {
    match serde_json::from_str::<Value>(stored) {
        Ok(content) => content_shows_photograph(&content, hash),
        Err(error) => {
            tracing::warn!("a Version's content is not readable: {error}");
            false
        }
    }
}

/// Refuse content naming a picture its saver may not see (#857): a save that
/// took one would open it to them, since a picture on a recipe or a cooking
/// of yours is one you see. `held` says which pictures the recipe being
/// changed holds already. Those may be named again whoever is asking: a tab
/// opened before somebody else replaced the photo sends the old one back, and
/// an Operator sees the recipe only for that one call.
///
/// Every picture refused says the same, held here or not (ADR 0040).
pub(super) fn ensure_may_name_photographs(
    conn: &Connection,
    person_id: &str,
    content: &Value,
    held: impl Fn(&str) -> Result<bool, OpError>,
) -> Result<(), OpError> {
    for hash in photographs::photo_links(content).filter_map(Value::as_str) {
        if !held(hash)? {
            ensure_may_name_photograph(conn, person_id, hash)?;
        }
    }
    Ok(())
}

/// [`ensure_may_name_photographs`] for one picture. A bad request and not an
/// absence: on a cooking, an absence would say the cooking is gone, and a
/// phone sending one it held offline would start it again.
pub(super) fn ensure_may_name_photograph(
    conn: &Connection,
    person_id: &str,
    hash: &str,
) -> Result<(), OpError> {
    if photograph_seen_by(conn, person_id, hash)? {
        Ok(())
    } else {
        Err(OpError::bad_request(photographs::NO_SUCH_PHOTOGRAPH))
    }
}

/// Whether any Version this Branch holds names this photo link, a Version a
/// collapse replaced included ([`VERSIONS_HELD`]).
pub(super) fn branch_names_photo(
    conn: &Connection,
    branch_id: &str,
    link: &str,
) -> Result<bool, OpError> {
    let failed = |e: rusqlite::Error| OpError::internal(format!("cannot read a Thread: {e}"));
    let mut statement = conn
        .prepare_cached(&format!(
            "SELECT versions.content FROM {VERSIONS_HELD} AS held
               JOIN versions ON versions.id = held.version_id
              WHERE held.branch_id = ?1 AND instr(versions.content, ?2) > 0"
        ))
        .map_err(failed)?;
    // Looked for as it is stored, quotes and escapes included.
    let contents = statement
        .query_map(params![branch_id, json!(link).to_string()], |row| {
            row.get::<_, String>(0)
        })
        .map_err(failed)?;
    for content in contents {
        if stored_content_shows(&content.map_err(failed)?, link) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `content` with each photo link `keep` turns down taken out.
pub(super) fn with_photo_links_where(
    content: &Value,
    mut keep: impl FnMut(&str) -> Result<bool, OpError>,
) -> Result<Value, OpError> {
    let mut content = content.clone();
    let mut check = |photo: Option<&mut Value>| -> Result<(), OpError> {
        if let Some(photo) = photo
            && let Some(link) = photo.as_str()
            && !keep(link)?
        {
            *photo = Value::Null;
        }
        Ok(())
    };
    check(content.get_mut("main_photo"))?;
    for step in content
        .get_mut("steps")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        check(step.get_mut("photo"))?;
    }
    Ok(content)
}

/// `content` without each photo link that names no Photograph and that the
/// recipe being changed holds already (#857). One saved before ids were
/// checked shows no picture, so the next save drops it, where refusing it
/// would leave a recipe nobody could change.
pub(super) fn without_stale_photo_links(
    content: &Value,
    held: impl Fn(&str) -> Result<bool, OpError>,
) -> Result<Value, OpError> {
    with_photo_links_where(content, |link| {
        Ok(photographs::is_photograph_id(link) || !held(link)?)
    })
}

// --- Pictures a Bundle names and did not carry (#857) ------------------------
//
// A Bundle may name a picture it does not carry: its sender lost the file, or
// somebody wrote the id in by hand. The Branch goes on naming it, since taking
// the name out would change what its Versions are (ADR 0004), and *withholds*
// it: the picture is seen through that Branch by nobody. Every Branch grown
// from it withholds it too, and so does a cooking that came to show it.
//
// It opens where somebody puts the picture there themselves: they uploaded it
// since, and saved. Seeing it some other way is not enough, or a cook mending
// a typo in a recipe somebody sent them would open their own picture to
// everybody who sees that recipe.

/// Withhold these pictures on a Branch or a cooking.
pub(super) fn withhold_photographs<'a>(
    conn: &Connection,
    holder_id: &str,
    hashes: impl IntoIterator<Item = &'a str>,
) -> Result<(), OpError> {
    for hash in hashes {
        conn.execute(
            "INSERT OR IGNORE INTO photographs_withheld (holder_id, hash) VALUES (?1, ?2)",
            params![holder_id, hash],
        )
        .map_err(|e| OpError::internal(format!("cannot withhold a Photograph: {e}")))?;
    }
    Ok(())
}

/// Stop withholding these pictures on a Branch.
pub(super) fn open_photographs<'a>(
    conn: &Connection,
    branch_id: &str,
    hashes: impl IntoIterator<Item = &'a str>,
) -> Result<(), OpError> {
    for hash in hashes {
        conn.execute(
            "DELETE FROM photographs_withheld WHERE holder_id = ?1 AND hash = ?2",
            params![branch_id, hash],
        )
        .map_err(|e| OpError::internal(format!("cannot open a Photograph: {e}")))?;
    }
    Ok(())
}

/// What one Branch withholds, a Branch grown from it withholds too.
pub(super) fn carry_withheld_photographs(
    conn: &Connection,
    from: &str,
    onto: &str,
) -> Result<(), OpError> {
    conn.execute(
        "INSERT OR IGNORE INTO photographs_withheld (holder_id, hash, since) \
         SELECT ?2, hash, since FROM photographs_withheld WHERE holder_id = ?1",
        params![from, onto],
    )
    .map_err(|e| OpError::internal(format!("cannot withhold a Photograph: {e}")))?;
    Ok(())
}

/// Before `drop` is folded into `keep` (#131): the kept Branch shows a picture
/// either of them showed, and withholds one that only the other named.
pub(super) fn fold_withheld_photographs(
    conn: &Connection,
    drop: &str,
    keep: &str,
) -> Result<(), OpError> {
    let on = |holder_id: &str| -> Result<Vec<String>, OpError> {
        conn.prepare_cached("SELECT hash FROM photographs_withheld WHERE holder_id = ?1")
            .and_then(|mut statement| {
                statement
                    .query_map(params![holder_id], |row| row.get(0))?
                    .collect()
            })
            .map_err(|e| OpError::internal(format!("cannot read what a recipe withholds: {e}")))
    };
    let (on_drop, on_keep) = (on(drop)?, on(keep)?);
    for hash in &on_keep {
        if !on_drop.contains(hash) && branch_names_photo(conn, drop, hash)? {
            open_photographs(conn, keep, [hash.as_str()])?;
        }
    }
    for hash in &on_drop {
        if !branch_names_photo(conn, keep, hash)? {
            withhold_photographs(conn, keep, [hash.as_str()])?;
        }
    }
    Ok(())
}

/// The pictures this save puts on a Branch that withholds them: ones the
/// saver uploaded since, or that nothing on it named before. Asked before the
/// save is written, which names them all.
pub(super) fn photographs_put_there(
    conn: &Connection,
    person_id: &str,
    content: &Value,
    branch_id: &str,
) -> Result<Vec<String>, OpError> {
    let mut put_there = Vec::new();
    for hash in photographs::photo_links(content).filter_map(Value::as_str) {
        if !is_withheld(conn, branch_id, hash)? {
            continue;
        }
        let uploaded_since: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM photographs_withheld AS withheld
                                  JOIN photograph_uploads AS uploads ON uploads.hash = withheld.hash
                                 WHERE withheld.holder_id = ?1 AND withheld.hash = ?2
                                   AND uploads.person_id = ?3
                                   AND uploads.uploaded_at >= withheld.since)",
                params![branch_id, hash, person_id],
                |row| row.get(0),
            )
            .map_err(|e| OpError::internal(format!("cannot read an upload: {e}")))?;
        if uploaded_since || !branch_names_photo(conn, branch_id, hash)? {
            put_there.push(hash.to_string());
        }
    }
    Ok(put_there)
}

/// Keep a cooking from opening what the recipe it was kept on withholds: its
/// As Cooked takes that recipe's pictures, and the cooking may have been of
/// another Branch, which withholds nothing. Asked before the cooking shows
/// them, so a picture its cook sees already stays.
pub(super) fn withhold_from_cooking(
    conn: &Connection,
    person_id: &str,
    attempt_id: &str,
    content: &Value,
    branch_id: &str,
) -> Result<(), OpError> {
    for hash in photographs::photo_links(content).filter_map(Value::as_str) {
        if is_withheld(conn, branch_id, hash)? && !photograph_seen_by(conn, person_id, hash)? {
            withhold_photographs(conn, attempt_id, [hash])?;
        }
    }
    Ok(())
}

/// The same for a cooking that lands on a recipe out of its cook's sight, or
/// deleted (#537). The cooking keeps its place in the diary. The recipe's
/// pictures do not come with it unless the cook sees them already: a Version's
/// id can be worked out from its words and a picture's id, so landing on one
/// is no proof of having seen it. Asked before the cooking is written.
pub(super) fn withhold_from_late_cooking(
    conn: &Connection,
    person_id: &str,
    attempt_id: &str,
    version_id: &str,
) -> Result<(), OpError> {
    let content = version_content(conn, version_id)?;
    for hash in photographs::photo_links(&content).filter_map(Value::as_str) {
        if !photograph_seen_by(conn, person_id, hash)? {
            withhold_photographs(conn, attempt_id, [hash])?;
        }
    }
    Ok(())
}

/// Whether this Branch names a picture without showing it.
pub(super) fn is_withheld(conn: &Connection, branch_id: &str, hash: &str) -> Result<bool, OpError> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM photographs_withheld WHERE holder_id = ?1 AND hash = ?2)",
        params![branch_id, hash],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read what a recipe withholds: {e}")))
}

/// A Branch's content as a page that asks nobody who they are may draw it, a
/// Share Link's or a Sheet's: without the pictures it withholds.
pub(super) fn without_withheld_photographs(
    conn: &Connection,
    branch_id: &str,
    content: &Value,
) -> Result<Value, OpError> {
    with_photo_links_where(content, |hash| Ok(!is_withheld(conn, branch_id, hash)?))
}

/// Whether a Version's content shows this Photograph, read off the content
/// alone.
pub(super) fn content_shows_photograph(content: &Value, hash: &str) -> bool {
    photographs::photo_links(content).any(|link| link.as_str() == Some(hash))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_kamosu() -> (tempfile::TempDir, Core) {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(crate::db::Db::open(dir.path()).unwrap());
        (dir, Core::open(db))
    }

    fn forget_the_row(core: &Core, hash: &str) {
        core.db()
            .with_conn(|conn| {
                conn.execute("DELETE FROM photographs WHERE hash = ?1", params![hash])
                    .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
    }

    /// The sweep forgets a row under the database lock and removes the file
    /// after (#541). A picture recorded again in between, its file still on
    /// disk, has its row back by then, and the sweep leaves its bytes. Run in
    /// the order the race runs it, one step at a time.
    #[test]
    fn a_picture_recorded_again_while_it_is_swept_keeps_its_file() {
        let (_dir, core) = a_kamosu();
        let bytes = b"a picture nothing has shown for a week";
        let hash = photographs::hash_bytes(bytes);
        let file = photographs::photograph_path(&core.data_dir(), &hash).unwrap();
        core.record_photograph(&hash, bytes).unwrap();

        // The sweep has forgotten the row and released the lock.
        forget_the_row(&core, &hash);
        // The same picture arrives again; its file is still there.
        core.record_photograph(&hash, bytes).unwrap();
        // The sweep comes back for the file.
        core.remove_swept_files(std::slice::from_ref(&hash))
            .unwrap();
        assert!(file.exists(), "a recorded picture lost its bytes");

        // Not recorded again, its file goes as before.
        forget_the_row(&core, &hash);
        core.remove_swept_files(std::slice::from_ref(&hash))
            .unwrap();
        assert!(!file.exists(), "a forgotten picture kept its bytes");
    }

    /// A picture unused for more than a week, sent again before the next
    /// sweep, is not taken by that sweep: being sent again restarts its
    /// week, so the recipe saved with it a moment later finds its bytes.
    #[test]
    fn a_picture_sent_again_after_a_week_unused_starts_its_week_again() {
        let (_dir, core) = a_kamosu();
        let bytes = b"a picture last shown long ago";
        let hash = photographs::hash_bytes(bytes);
        let file = photographs::photograph_path(&core.data_dir(), &hash).unwrap();
        core.record_photograph(&hash, bytes).unwrap();
        core.db()
            .with_conn(|conn| {
                conn.execute(
                    "UPDATE photographs SET unreferenced_since = '2020-01-01T00:00:00.000Z'
                     WHERE hash = ?1",
                    params![hash],
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();

        core.record_photograph(&hash, bytes).unwrap();
        let swept = core.sweep_photographs().unwrap();
        assert_eq!(swept["swept"], json!(0), "{swept}");
        assert!(file.exists(), "a picture sent again lost its bytes");
    }

    /// The other order: the sweep took the file first, while the picture's
    /// upload was on its way. Recording it then writes the bytes again.
    #[test]
    fn a_picture_recorded_after_its_file_was_swept_writes_it_again() {
        let (_dir, core) = a_kamosu();
        let bytes = b"a picture swept a moment ago";
        let hash = photographs::hash_bytes(bytes);
        let file = photographs::photograph_path(&core.data_dir(), &hash).unwrap();
        core.record_photograph(&hash, bytes).unwrap();

        forget_the_row(&core, &hash);
        core.remove_swept_files(std::slice::from_ref(&hash))
            .unwrap();
        assert!(!file.exists());

        core.record_photograph(&hash, bytes).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), bytes);
    }
}

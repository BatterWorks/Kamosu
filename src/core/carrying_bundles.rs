//! Bundles in both directions: writing one out, and receiving one in.

use super::shopping_list::follow_written_yield;
use super::*;
use crate::other_apps::LeftOut;

impl Core {
    // ── Bundles (#66, ADR 0020) ──────────────────────────────────────────────

    /// **Write one Bundle** of the Branch a Person names: that Branch, its
    /// Translations, every Component it needs as a Passenger, and every
    /// Photograph any of their Versions shows.
    ///
    /// Nothing about who can see the Passengers changes: they travel because
    /// the recipe needs them (ADR 0008). The one thing written is that each
    /// carried Branch's head has left (#328), so the next save starts a
    /// Version rather than collapsing into the one the receiver holds.
    pub fn bundle(&self, person_id: &str, branch_id: &str) -> Result<bundles::Written, OpError> {
        let (mut contents, hashes) = self.db().with_conn(|conn| {
            let cookbook_id = ensure_sees_branch(conn, branch_id, person_id)?;
            let gathered = bundle_contents(conn, branch_id, &cookbook_id)?;
            mark_heads_carried(conn, &gathered.0)?;
            Ok(gathered)
        })?;
        self.fill_photographs(&mut contents, hashes);
        bundles::write(&contents)
    }

    /// Put every Photograph a gathered Bundle shows into it.
    ///
    /// Read off disk outside the database lock: a Photograph is a file, and
    /// there is no reason to hold every other request up while it loads. One
    /// that has gone missing does not cost the recipe — the note still reads —
    /// but the Bundle says so rather than being quietly short.
    fn fill_photographs(&self, contents: &mut bundles::Contents, hashes: Vec<String>) {
        for hash in hashes {
            match self.photograph_bytes(&hash) {
                Ok(bytes) => contents.photographs.push((hash, bytes)),
                Err(_) => contents.missing_photographs.push(hash),
            }
        }
    }

    /// Which of a Bundle's Photographs this instance still holds, without
    /// reading one: the answer `export_bundle` describes a Bundle by, and the
    /// answer a kept Bundle is keyed on.
    fn split_photographs(&self, hashes: Vec<String>) -> (Vec<String>, Vec<String>) {
        let data_dir = self.data_dir();
        hashes.into_iter().partition(|hash| {
            photographs::photograph_path(&data_dir, hash).is_ok_and(|path| path.is_file())
        })
    }

    /// What `export_bundle` answers: the Bundle described, and where to fetch
    /// its bytes. Described from what would be gathered rather than by
    /// building it, so asking costs a read of the database and not a zip of
    /// every Photograph; the bytes are built once, when they are fetched.
    pub fn export_bundle(&self, person_id: &str, branch_id: &str) -> Result<Value, OpError> {
        let (contents, hashes) = self.gather_bundle(person_id, branch_id)?;
        let (present, mut missing) = self.split_photographs(hashes);
        missing.extend(contents.missing_photographs.iter().cloned());
        let described = |subject: bool| -> Vec<Value> {
            let mut seen = HashSet::new();
            contents
                .branches
                .iter()
                .map(|carried| &carried.record)
                .filter(|record| {
                    let about = record["lineage_id"]
                        .as_str()
                        .is_some_and(|lineage| contents.subjects.iter().any(|s| s == lineage));
                    about == subject
                })
                .filter(|record| {
                    seen.insert(record["lineage_id"].as_str().unwrap_or("").to_string())
                })
                .map(|record| {
                    json!({
                        "lineage_id": record["lineage_id"],
                        "title": bundles::title_of(record),
                    })
                })
                .collect()
        };
        Ok(json!({
            "file_name": bundles::file_name(&contents),
            "fetch_at": format!("/api/bundles/{branch_id}"),
            "subjects": described(true),
            "passengers": described(false),
            "notes": bundles::note_names(&contents.branches),
            "photographs": present.len(),
            "missing_photographs": missing,
        }))
    }

    /// **The Bundle a Share Link hands over** (#65, #66, ADR 0020, ADR 0032).
    ///
    /// The same zip `export_bundle` describes, for a stranger who holds the
    /// token and no Credential at all. Holding the link is the whole of the
    /// permission, so the Branch is gathered against the **sharing Kitchen**,
    /// which is the rule the page itself already reads by.
    ///
    /// A link that was ended hands over nothing. It is the same refusal a Sheet
    /// gets: withdrawing a link stops anyone new arriving, and taking the
    /// recipe away is arriving (ADR 0018).
    ///
    /// One zip per recipe rather than one per Translation. A Bundle carries
    /// every Translation and every Passenger whichever page you asked from, so
    /// reading a share in French and taking the file is the same file.
    pub fn shared_bundle(&self, token: &str) -> Result<bundles::Written, OpError> {
        self.shared_bundle_marking(token, true)
    }

    /// The same Bundle, for a preview or an import on the instance that
    /// shared it (#170). Nothing leaves: the receiver's Branch is written
    /// here, beside the sender's, and holds the Version that way. Marking
    /// the head as carried would close the hour on a preview nobody took.
    pub fn shared_bundle_here(&self, token: &str) -> Result<bundles::Written, OpError> {
        self.shared_bundle_marking(token, false)
    }

    fn shared_bundle_marking(&self, token: &str, mark: bool) -> Result<bundles::Written, OpError> {
        let shared = self.read_shared_recipe(token, None)?;
        if shared["ended"].as_bool().unwrap_or(false) {
            return Err(OpError::not_found(
                "this Share Link was ended, so it no longer hands over a recipe file",
            ));
        }
        let branch_id = shared["recipe"]["branch_id"]
            .as_str()
            .ok_or_else(|| OpError::internal("a shared recipe carries no Branch"))?
            .to_string();
        let (mut contents, hashes) = self.db().with_conn(|conn| {
            let cookbook_id = branch_cookbook(conn, &branch_id)?;
            let gathered = bundle_contents(conn, &branch_id, &cookbook_id)?;
            if mark {
                mark_heads_carried(conn, &gathered.0)?;
            }
            Ok(gathered)
        })?;

        let data_dir = self.data_dir();
        let (present, mut missing) = self.split_photographs(hashes);
        missing.append(&mut contents.missing_photographs);
        bundles::prune(&data_dir);
        let key = bundles::key_of(&contents, &present, &missing);
        let file_name = bundles::file_name(&contents);
        if let Some(bytes) = bundles::kept(&data_dir, &key) {
            return Ok(bundles::Written { file_name, bytes });
        }

        contents.missing_photographs = missing.clone();
        self.fill_photographs(&mut contents, present);
        let written = bundles::write(&contents)?;
        // Keep only what the key actually describes. The key is made from a
        // Photograph's *presence* on disk, which is cheap; the zip is made from
        // reading it, which can still fail. Keeping a short Bundle under a key
        // that promised a whole one would serve the shortfall for a day.
        if contents.missing_photographs == missing {
            bundles::keep(&data_dir, &key, &written.bytes);
        }
        Ok(written)
    }

    /// Everything one Bundle carries but the Photographs' bytes, for a Person
    /// who may see the Branch — the same circle that may read it, and the one
    /// `share_recipe` lets mint a link to it.
    fn gather_bundle(
        &self,
        person_id: &str,
        branch_id: &str,
    ) -> Result<(bundles::Contents, Vec<String>), OpError> {
        self.db().with_conn(|conn| {
            let cookbook_id = ensure_sees_branch(conn, branch_id, person_id)?;
            bundle_contents(conn, branch_id, &cookbook_id)
        })
    }

    /// **Receive a Bundle** into the caller's own Cookbook (#67, ADR 0020,
    /// ADR 0041).
    ///
    /// Every Branch the Bundle carries is placed under the sender's Lineage id
    /// and Hands — held here, written by them — travelling on under the
    /// sender's Branch id, and every Version, Reading and Photograph arrives as
    /// it was sent, never recomputed. The row itself takes a local id of this
    /// instance's own (#90), which is what the Report names it by and what
    /// every Operation and URL here asks for. A Branch this Kitchen already
    /// holds is extended by what the Bundle carries past it, which is how the
    /// same friend's second Bundle continues their recipe rather than lining up
    /// a third. Another Kitchen here holding the sender's Branch is no part of
    /// the question: each household receives its own copy. Receiving makes
    /// nothing of your own: changing what arrived is what starts your Branch
    /// (`cookbook_writes_branch`).
    ///
    /// A Branch whose history is damaged keeps the dinner and loses where it
    /// came from: its words arrive as a new recipe of the caller's own, with
    /// no history and no Lineage id, and the Report says all three. One
    /// damaged Branch costs only itself. A file whose sidecar is missing or
    /// unreadable is the same answer reached by a different road (ADR 0020):
    /// each of its notes is read back into a recipe of the caller's own.
    ///
    /// The answer is the Import Report every importer answers (ADR 0025), each
    /// carried Branch named in it by the Branch id it carried. A damaged one
    /// is one row, in `unreadable`, pointing at the recipe its words became.
    pub fn import_bundle(
        &self,
        caller: &Caller,
        bytes: &[u8],
        into: Option<&str>,
        progress: Option<&JobProgress>,
    ) -> Result<Value, OpError> {
        let (cookbook_id, import_id) = self.db().with_conn(|conn| {
            let cookbook_id = lands_in(conn, caller, into)?;
            let import_id = find_or_create_import(conn, &cookbook_id, "bundle")?;
            Ok((cookbook_id, import_id))
        })?;
        let mut arrived: Vec<Value> = Vec::new();
        let mut unreadable: Vec<Value> = Vec::new();
        let mut left_out: Vec<Value> = Vec::new();
        let report = |arrived: Vec<Value>, unreadable: Vec<Value>, left_out: Vec<Value>| {
            json!({
                "import_id": import_id,
                "cookbook_id": cookbook_id,
                "source_kind": "bundle",
                "arrived": arrived,
                "offered": [],
                "unreadable": unreadable,
                "left_out": left_out,
                "related_candidates": [],
            })
        };

        let mut opened = match bundles::open(bytes) {
            Ok(opened) => opened,
            Err(unopened) if unopened.notes.is_empty() => {
                unreadable.push(json!({ "foreign_id": Value::Null, "reason": unopened.reason }));
                return Ok(report(arrived, unreadable, left_out));
            }
            Err(unopened) => {
                for (note, content) in &unopened.notes {
                    let why = &unopened.reason;
                    let fate = self.db().with_conn(|conn| {
                        keep_words_as_new_recipe(
                            conn,
                            caller,
                            &cookbook_id,
                            content,
                            &HashSet::new(),
                            None,
                            |named| {
                                format!(
                                    "{named} was read from its note alone, because this Bundle's \
                                 machine half could not be used ({why}). Its words were kept as \
                                 a new recipe of your own, with no history, no photographs and \
                                 no link to the recipe it came from."
                                )
                            },
                        )
                    })?;
                    unreadable.push(fate.row(&json!(note), false));
                }
                return Ok(report(arrived, unreadable, left_out));
            }
        };

        // Every Photograph is weighed before any is stored, so a Bundle that
        // unpacks past the cap leaves nothing behind (#296).
        let carried = match opened.photographs() {
            Ok(carried) => carried,
            Err(reason) => {
                unreadable.push(json!({ "foreign_id": Value::Null, "reason": reason }));
                return Ok(report(arrived, unreadable, left_out));
            }
        };

        // The Photographs first, and off the database lock: each is a file.
        // Stored exactly as they arrived, since a Photograph from another
        // instance is already made (ADR 0017), and one at a time, so only
        // one picture's bytes are held at once.
        let mut brought: HashSet<String> = HashSet::new();
        for photograph in carried {
            match photograph {
                bundles::CarriedPhotograph::Sound { hash, name } => {
                    let Some(bytes) = opened.photograph(&name) else {
                        unreadable.push(json!({
                            "foreign_id": name,
                            "reason": bundles::MISSING_PHOTOGRAPH,
                        }));
                        continue;
                    };
                    // Two different failures, kept apart on purpose. A picture
                    // that is not one, or that claims a size Kamosu will not
                    // open, is left out and named: losing a picture costs a
                    // picture, while losing a recipe is discovered weeks later
                    // looking for a dish you were sure you had. A disk that
                    // will not take the bytes is not that, and must not be
                    // reported to an Operator as a bad picture.
                    match photographs::check(&bytes) {
                        Err(why) => unreadable.push(json!({
                            "foreign_id": hash,
                            "reason": format!(
                                "{}, so it was left out; the recipe shows no picture there",
                                why.message
                            ),
                        })),
                        Ok(()) => {
                            self.upload_photograph_verbatim(caller, &bytes)?;
                            brought.insert(hash);
                        }
                    }
                }
                bundles::CarriedPhotograph::Unusable { name, reason } => {
                    unreadable.push(json!({ "foreign_id": name, "reason": reason }));
                }
            }
        }

        let subjects = subjects_of(&opened.sidecar);
        let records = opened.sidecar["branches"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let total = records.len() as u64;

        let held_before = self.db().with_conn(|conn| {
            let held_before = conn
                .prepare("SELECT DISTINCT version_id FROM reading_languages")
                .and_then(|mut statement| {
                    statement
                        .query_map([], |row| row.get::<_, String>(0))?
                        .collect::<Result<HashSet<_>, _>>()
                })
                .map_err(|e| OpError::internal(format!("cannot read held Versions: {e}")))?;
            // Every sound Version's words go in before any Branch is placed, so
            // a Translation can point at the Versions of what it translates
            // wherever in the Bundle that sits. A Version is its content and
            // nothing else, so storing one places nothing and says nothing
            // about who holds it.
            for record in records.iter().filter(|r| bundles::damage(r).is_none()) {
                for version in record["versions"].as_array().into_iter().flatten() {
                    let (id, text) = stored_version(&version["content"]);
                    let held: bool = conn
                        .query_row(
                            "SELECT COUNT(*) > 0 FROM versions WHERE id = ?1",
                            params![id],
                            |row| row.get(0),
                        )
                        .map_err(|e| OpError::internal(format!("cannot read Version: {e}")))?;
                    if !held {
                        conn.execute(
                            "INSERT INTO versions (id, content) VALUES (?1, ?2)",
                            params![id, text],
                        )
                        .map_err(|e| OpError::internal(format!("cannot record Version: {e}")))?;
                    }
                }
            }
            Ok(held_before)
        })?;

        let mut food_matches = FoodMatches::default();
        // Each Branch placed so far, by the Travelling id it carried, at the
        // Local id it is held under here: a Translation names the Branch it
        // renders by the first, and is recorded here against the second
        // (#570). The shared Branch comes first in every Bundle, so it is
        // placed before the Translations that name it.
        let mut placed_at: HashMap<String, String> = HashMap::new();
        for (done, record) in records.iter().enumerate() {
            // Reported between Branches and never under the lock: a Job's
            // progress is itself written to the database.
            if let Some(progress) = progress {
                progress.report(done as u64, Some(total), format!("{done} of {total}"));
            }
            let foreign_id = record["branch_id"].clone();
            let subject = is_subject(record, &subjects);

            // Each Branch in a transaction of its own: one that cannot be
            // placed leaves nothing half-written, and costs nothing else.
            let fate = self.db().with_conn(|conn| {
                let transaction = conn
                    .unchecked_transaction()
                    .map_err(|e| OpError::internal(format!("cannot begin: {e}")))?;
                // What this Branch names and the Bundle did not bring, unless a
                // Branch already here names it: that one shows it or not as it
                // did. Asked before the Branch is placed (#857).
                let mut not_brought: HashSet<&str> = HashSet::new();
                let already_here = branch_travelling_as(conn, &cookbook_id, record)?;
                for hash in ["versions", "folded_versions"]
                    .iter()
                    .filter_map(|held| record[held].as_array())
                    .flatten()
                    .flat_map(|version| photographs::photo_links(&version["content"]))
                    .filter_map(Value::as_str)
                {
                    let named_already = match &already_here {
                        Some(branch_id) => branch_names_photo(conn, branch_id, hash)?,
                        None => false,
                    };
                    if !brought.contains(hash) && !named_already {
                        not_brought.insert(hash);
                    }
                }
                let fate = match bundles::damage(record) {
                    None => place_carried_branch(
                        conn,
                        &cookbook_id,
                        caller,
                        record,
                        &held_before,
                        &placed_at,
                        &mut food_matches,
                    )?,
                    Some(damage) => {
                        let language = record["language"].as_str();
                        let words = bundles::head(record).map(|version| &version["content"]);
                        match words {
                            Some(content) => keep_words_as_new_recipe(
                                conn,
                                caller,
                                &cookbook_id,
                                content,
                                &brought,
                                language,
                                |named| {
                                    format!(
                                        "The history of {named} was refused, because {damage}. \
                                         Its words were kept as a new recipe of your own, with no \
                                         history and no link to the recipe it came from."
                                    )
                                },
                            )?,
                            None => Fate::Refused(format!(
                                "a recipe in this Bundle arrived damaged — {damage} — and \
                                 carried no words to keep, so nothing of it was kept"
                            )),
                        }
                    }
                };
                if let Fate::Placed { branch_id, .. } = &fate {
                    keep_carried_folds(conn, branch_id, record)?;
                    withhold_photographs(conn, branch_id, not_brought)?;
                    open_photographs(conn, branch_id, brought.iter().map(String::as_str))?;
                }
                if !matches!(fate, Fate::Refused(_)) {
                    transaction
                        .commit()
                        .map_err(|e| OpError::internal(format!("cannot commit: {e}")))?;
                }
                Ok(fate)
            })?;
            if let (Fate::Placed { branch_id, .. }, Some(travelling_id)) =
                (&fate, foreign_id.as_str())
            {
                placed_at.insert(travelling_id.to_string(), branch_id.clone());
            }
            if let Fate::Placed {
                branch_id,
                title,
                long_tags: long_tags @ 1..,
                ..
            } = &fate
            {
                let travelling_id = foreign_id.as_str().unwrap_or_default();
                left_out.push(LeftOut::LongTags(*long_tags).row(travelling_id, branch_id, title));
            }
            match fate {
                Fate::Placed { .. } => arrived.push(fate.row(&foreign_id, subject)),
                _ => unreadable.push(fate.row(&foreign_id, subject)),
            }
        }

        if let Some(progress) = progress {
            progress.report(total, Some(total), "finished".to_string());
        }
        Ok(report(arrived, unreadable, left_out))
    }

    /// **What importing a shared recipe would do**, said before anything is
    /// written (#170, choices 1 and 3 of 26 September 2026).
    ///
    /// Reads the Bundle a Share Link served and answers the recipe it is about
    /// — its title, its Source, who wrote it, how many Versions it carries, a
    /// small picture — and whether the caller's own Cookbook already holds it,
    /// with how many newer Versions the file carries past what is held. That
    /// last is [`place_carried_branch`]'s own test run without writing: held is
    /// the travelling id in this Cookbook, and newer is the file's chain
    /// running on past the held one.
    ///
    /// The file is staged as the caller's upload, so importing is
    /// `import_bundle` with the id this answers: the recipe is fetched once,
    /// and what is imported is exactly what was previewed. An upload nobody
    /// imports is swept after a day like any other.
    ///
    /// The picture travels as a `data:` address, since the file's Photographs
    /// are stored nowhere until it is imported and a stranger's instance is
    /// no address the app may load an image from (#139).
    pub fn preview_shared_bundle(
        &self,
        caller: &Caller,
        bytes: &[u8],
        shared_by: Option<&str>,
    ) -> Result<Value, OpError> {
        let cannot_read = |reason: &str| {
            OpError::bad_request(format!(
                "this link did not hand over a recipe Kamosu can read: {reason}"
            ))
        };
        let mut opened = bundles::open(bytes).map_err(|unopened| cannot_read(&unopened.reason))?;
        // Weighed whole, as `import_bundle` will weigh it, so a file that
        // import would refuse is refused here, before anything is staged.
        let carried = opened
            .photographs()
            .map_err(|reason| cannot_read(&reason))?;
        // Taken out of the opened Bundle, which stays open to read the picture.
        let sidecar = std::mem::take(&mut opened.sidecar);
        let subjects = subjects_of(&sidecar);
        let records = sidecar["branches"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let record = records
            .iter()
            .find(|record| is_subject(record, &subjects))
            .or_else(|| records.first())
            .ok_or_else(|| {
                OpError::bad_request("this link did not hand over a recipe: its file carries none")
            })?;

        let content = bundles::head(record)
            .map(|version| &version["content"])
            .unwrap_or(&Value::Null);
        let versions = record["versions"].as_array().map_or(0, Vec::len);
        let source = match (
            text_at(&content["source"], "text"),
            text_at(&content["source"], "link"),
        ) {
            (None, None) => Value::Null,
            (text, link) => json!({ "text": text, "link": link }),
        };
        let photo = content["main_photo"].as_str().and_then(|wanted| {
            let name = carried.iter().find_map(|photograph| match photograph {
                bundles::CarriedPhotograph::Sound { hash, name } if hash == wanted => Some(name),
                _ => None,
            })?;
            let bytes = opened.photograph(name)?;
            photographs::check(&bytes).ok()?;
            let small = photographs::display_copy(&bytes, PREVIEW_PICTURE_EDGE).ok()?;
            use base64::Engine;
            Some(format!(
                "data:image/webp;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(small)
            ))
        });

        let held = match self.db().with_conn(|conn| {
            let cookbook_id = cookbook_of_person(conn, &caller.person_id)?;
            receiving(conn, &cookbook_id, record)
        })? {
            Receiving::New => Value::Null,
            Receiving::Held {
                branch_id,
                arrived,
                since,
                verdict,
            } => json!({
                "branch_id": branch_id,
                "arrived": arrived,
                "since": since,
                "newer": match verdict {
                    Verdict::Extends { held } => versions - held,
                    _ => 0,
                },
                "diverged": matches!(verdict, Verdict::Refused(_)),
            }),
        };

        // One preview staged per Person at a time. Opening `/import?link=…` is
        // enough to ask for one, so a link crafted to be opened over and over
        // must not fill the disk a recipe file at a time: each preview replaces
        // the last, and only the one on screen can be imported.
        let (upload_id, path) = self.begin_upload(&caller.person_id)?;
        let marker = path.with_file_name(STAGED_PREVIEW);
        if let Ok(previous) = std::fs::read_to_string(&marker)
            && let Ok(staged) = self.staged_upload(&caller.person_id, previous.trim())
        {
            let _ = std::fs::remove_file(staged);
        }
        std::fs::write(&path, bytes)
            .map_err(|e| OpError::internal(format!("cannot stage the recipe file: {e}")))?;
        std::fs::write(&marker, &upload_id)
            .map_err(|e| OpError::internal(format!("cannot stage the recipe file: {e}")))?;

        Ok(json!({
            "upload_id": upload_id,
            "title": bundles::title_of(record),
            "shared_by": shared_by,
            "written_by": text_at(&record["hand"], "name"),
            "source": source,
            "versions": versions,
            "photo": photo,
            "held": held,
        }))
    }
}

/// The Lineages a Bundle says it is about (ADR 0020).
fn subjects_of(sidecar: &Value) -> HashSet<String> {
    sidecar["subjects"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|lineage| lineage.as_str().map(str::to_string))
        .collect()
}

/// Whether a carried Branch is one the Bundle is about rather than a
/// Passenger: as the record says, or, from a writer that did not say, as its
/// Lineage is one of the Bundle's subjects.
fn is_subject(record: &Value, subjects: &HashSet<String>) -> bool {
    record["subject"].as_bool().unwrap_or_else(|| {
        record["lineage_id"]
            .as_str()
            .is_some_and(|lineage| subjects.contains(lineage))
    })
}

/// The file beside a Person's staged uploads naming the one their last
/// preview staged. Not an upload id's shape, so no Operation can name it.
const STAGED_PREVIEW: &str = "preview";

/// How large the picture a preview carries is, on its long edge: sharp at the
/// 72 px (`--photo-thumb`) the confirm screen draws it at on a phone's
/// triple-density screen, and a few kilobytes inside the answer.
const PREVIEW_PICTURE_EDGE: u32 = 216;

/// A text field of a JSON object, when it holds any text.
fn text_at<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value[key]
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// What receiving one carried Branch into a Cookbook does, decided before
/// anything is written: the one answer both [`place_carried_branch`] acts on
/// and `preview_shared_bundle` reports (#170), so a preview cannot promise
/// what an import would then refuse.
enum Receiving {
    /// The Cookbook holds no Branch travelling under this id.
    New,
    /// It holds one already, which the file would leave or carry forward.
    Held {
        /// The **Local id** it is held under here (#90).
        branch_id: String,
        /// Whether it arrived from elsewhere, rather than being written here.
        arrived: bool,
        /// When the Cookbook first held it.
        since: String,
        verdict: Verdict,
    },
}

/// What a file does to a Branch the Cookbook already holds.
enum Verdict {
    /// It carries nothing the Cookbook does not hold: a Bundle that left here
    /// and came back, or the same one received twice.
    Unchanged,
    /// It carries the held chain and more; `held` is how many Versions of it
    /// are here already, so what arrives is everything past that.
    Extends { held: usize },
    /// It cannot be placed without undoing or overwriting what is here, and
    /// this is the sentence that says why. Nothing is changed.
    Refused(String),
}

/// The Branch `cookbook_id` holds already under the id this record travels as.
fn branch_travelling_as(
    conn: &Connection,
    cookbook_id: &str,
    record: &Value,
) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT id FROM branches WHERE COALESCE(travelling_id, id) = ?1 AND cookbook_id = ?2",
        params![
            record["branch_id"].as_str().unwrap_or_default(),
            cookbook_id
        ],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))
}

/// Decide what receiving `record` into `cookbook_id` would do.
///
/// Scoped to the Cookbook receiving it. A Cookbook next door holding the same
/// sender's Branch is another household's business, and neither an import nor
/// a preview reads it or says it is there.
fn receiving(conn: &Connection, cookbook_id: &str, record: &Value) -> Result<Receiving, OpError> {
    let travelling_id = record["branch_id"].as_str().unwrap_or_default();
    let title = bundles::title_of(record);
    let held: Option<(String, String, String, bool, String)> = conn
        .query_row(
            "SELECT id, lineage_id, hand_id, arrived, created_at FROM branches \
              WHERE COALESCE(travelling_id, id) = ?1 AND cookbook_id = ?2",
            params![travelling_id, cookbook_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;
    let Some((branch_id, held_lineage, held_hand, arrived, since)) = held else {
        return Ok(Receiving::New);
    };
    let held = |verdict| {
        Ok(Receiving::Held {
            branch_id: branch_id.clone(),
            arrived,
            since: since.clone(),
            verdict,
        })
    };

    if held_lineage != record["lineage_id"].as_str().unwrap_or_default() {
        return held(Verdict::Refused(format!(
            "«{title}» names a Branch your Cookbook already holds as a different recipe, \
             so it was left out and nothing here was changed"
        )));
    }
    if held_hand != record["hand"]["id"].as_str().unwrap_or_default() {
        // A Branch has one Cookbook writing it (ADR 0020), so a Bundle naming
        // this Branch under another Hand is not its next chapter.
        return held(Verdict::Refused(format!(
            "«{title}» names a Branch held here under another Hand, \
             so it was left out and nothing here was changed"
        )));
    }

    let mut statement = conn
        .prepare("SELECT version_id FROM branch_versions WHERE branch_id = ?1 ORDER BY sequence")
        .map_err(|e| OpError::internal(format!("cannot read Branch chain: {e}")))?;
    let chain: Vec<String> = statement
        .query_map(params![&branch_id], |row| row.get(0))
        .map_err(|e| OpError::internal(format!("cannot read Branch chain: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Branch chain: {e}")))?;
    let versions = record["versions"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if let Some(at) = chain
        .iter()
        .zip(versions)
        .position(|(held, arriving)| arriving["version_id"].as_str() != Some(held.as_str()))
    {
        return held(Verdict::Refused(format!(
            "«{title}» disagrees with the one held here from Version {} on, \
             so the one here was kept as it is",
            at + 1
        )));
    }
    if versions.len() <= chain.len() {
        return held(Verdict::Unchanged);
    }
    if !arrived {
        // Only this Cookbook writes this Branch, so no Bundle can hold more of
        // it than this instance does. One that claims to is not believed.
        return held(Verdict::Refused(format!(
            "«{title}» claims Versions of a recipe written here that were never written \
             here, so they were left out and nothing here was changed"
        )));
    }
    held(Verdict::Extends { held: chain.len() })
}

/// **What one Bundle carries** (ADR 0020): the Lineages it is about and every
/// Branch that travels, with the hash of every Photograph those show beside it.
///
/// The Branch shared and its Translations are the subjects — the same
/// Translations a Share Link carries, by the same test. Every Component their
/// head Versions unfold to, at any depth, travels as a Passenger, resolved
/// against the Cookbook holding the shared Branch exactly as the Share Link
/// page resolves one.
fn bundle_contents(
    conn: &Connection,
    branch_id: &str,
    cookbook_id: &str,
) -> Result<(bundles::Contents, Vec<String>), OpError> {
    let (lineage_id, language): (String, String) = conn
        .query_row(
            "SELECT lineage_id, language FROM branches WHERE id = ?1",
            params![branch_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;

    let mut order: Vec<String> = vec![branch_id.to_string()];
    let mut statement = conn
        .prepare(
            "SELECT id FROM branches WHERE lineage_id = ?1 AND id <> ?2 AND cookbook_id = ?3 \
              ORDER BY created_at ASC, id ASC",
        )
        .map_err(|e| OpError::internal(format!("cannot read Translations: {e}")))?;
    let siblings: Vec<String> = statement
        .query_map(params![lineage_id, branch_id, cookbook_id], |row| {
            row.get(0)
        })
        .map_err(|e| OpError::internal(format!("cannot read Translations: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Translations: {e}")))?;
    for sibling in siblings {
        // Only a Translation travels, as on the Share Link page: a Copy or a
        // Divergence beside this Branch is somebody else's recipe.
        let translates = translation_of_branch(conn, &lineage_id, &sibling)?
            .get("source_branch_id")
            .and_then(Value::as_str)
            == Some(branch_id);
        if translates {
            order.push(sibling);
        }
    }
    let translations_end = order.len();

    // Walk every carried Branch's head for Components, Passengers included,
    // so a dough inside a dough travels too. `order` grows as the walk finds
    // them, and a Branch already carried is never added twice.
    let mut carried: Vec<bundles::Carried> = Vec::new();
    let mut index = 0;
    while index < order.len() {
        let this = order[index].clone();
        let record = bundle_branch(conn, &this)?;
        let head = bundles::head(&record)
            .and_then(|version| version["version_id"].as_str())
            .unwrap_or("")
            .to_string();
        let this_lineage = record["lineage_id"].as_str().unwrap_or("").to_string();
        let mut walk = Unfolding {
            open: vec![this_lineage],
            ..Unfolding::default()
        };
        unfold_components(
            conn,
            &Unfolds::AsPassenger {
                cookbook_id,
                language: record["language"].as_str().unwrap_or(&language),
                reader: None,
            },
            &head,
            &this,
            record["language"].as_str().unwrap_or(&language),
            1.0,
            &mut walk,
        )?;
        for component in &walk.found {
            if let Some(passenger) = component["branch_id"].as_str()
                && !order.iter().any(|held| held == passenger)
            {
                order.push(passenger.to_string());
            }
        }
        carried.push(bundles::Carried {
            local_id: this,
            record,
            components: walk.found,
        });
        index += 1;
    }
    // Each Translation names the carried Branch it renders, by the id that
    // Branch travels under (#570). A Variation shares its head Version with the
    // Branch it grew from, so a receiver holding both could not tell from the
    // Version alone which one was translated. Outside every Version's content,
    // so no fingerprint moves.
    let shared_travelling_id = carried[0].record["branch_id"].clone();
    for translation in &mut carried[1..translations_end] {
        translation.record["translates_branch_id"] = shared_travelling_id.clone();
    }
    let rendered: Vec<String> = order[1..translations_end].to_vec();
    let folded = folded_versions_rendered(conn, branch_id, &rendered)?;
    if !folded.is_empty() {
        carried[0].record["folded_versions"] = json!(folded);
    }

    let mut hashes: Vec<String> = Vec::new();
    let mut withheld: Vec<String> = Vec::new();
    for branch in &carried {
        for version in branch.record["versions"].as_array().into_iter().flatten() {
            for hash in photographs::photo_links(&version["content"]).filter_map(Value::as_str) {
                let found = if is_withheld(conn, &branch.local_id, hash)? {
                    &mut withheld
                } else {
                    &mut hashes
                };
                if !found.iter().any(|held| held == hash) {
                    found.push(hash.to_string());
                }
            }
        }
    }
    withheld.retain(|hash| !hashes.contains(hash));
    // The Photographs themselves are read by the caller, off the lock. One
    // that a Branch withholds is missing from this Bundle as it was from the
    // one the Branch arrived in (#857).
    let contents = bundles::Contents {
        subjects: vec![lineage_id],
        branches: carried,
        photographs: Vec::new(),
        missing_photographs: withheld,
    };
    Ok((contents, hashes))
}

/// The Versions a collapse replaced on `branch_id` that one of these
/// Translations renders, as the Bundle carries them (#850): its place on the
/// chain and its words. Without them a receiver has nothing for the
/// Translation to point at, and a stale Translation travels labelled
/// (ADR 0006). One that nobody rendered is never carried.
fn folded_versions_rendered(
    conn: &Connection,
    branch_id: &str,
    translations: &[String],
) -> Result<Vec<Value>, OpError> {
    let failed = |e| OpError::internal(format!("cannot read what a Translation renders: {e}"));
    let mut statement = conn
        .prepare(
            "SELECT folded.version_id, folded.sequence, versions.content \
               FROM folded_versions AS folded JOIN versions ON versions.id = folded.version_id \
              WHERE folded.branch_id = ?1 \
                AND EXISTS (SELECT 1 FROM branch_versions AS translation \
                             WHERE translation.branch_id IN (SELECT value FROM json_each(?2)) \
                               AND translation.translates_version_id = folded.version_id) \
              ORDER BY folded.sequence, folded.version_id",
        )
        .map_err(failed)?;
    let rows: Vec<(String, i64, String)> = statement
        .query_map(params![branch_id, json!(translations).to_string()], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .map_err(failed)?
        .collect::<Result<_, _>>()
        .map_err(failed)?;
    rows.into_iter()
        .map(|(version_id, sequence, content)| {
            let content: Value = serde_json::from_str(&content).map_err(|e| {
                OpError::internal(format!("a Version's content is unreadable: {e}"))
            })?;
            Ok(json!({ "version_id": version_id, "sequence": sequence, "content": content }))
        })
        .collect()
}

/// Keep the folded Versions a Bundle carried, on the Branch just placed, so
/// the Translations after it have them to point at (#850). One whose content
/// is not what its id says, that names a picture by no Photograph's id, or
/// whose place the chain does not have, is passed over: it costs a
/// Translation's count and nothing else.
fn keep_carried_folds(conn: &Connection, branch_id: &str, record: &Value) -> Result<(), OpError> {
    let failed = |e| OpError::internal(format!("cannot keep a folded Version: {e}"));
    for folded in record["folded_versions"].as_array().into_iter().flatten() {
        let (id, text) = stored_version(&folded["content"]);
        if folded["version_id"].as_str() != Some(id.as_str())
            || bundles::has_a_malformed_photo_link(&folded["content"])
        {
            continue;
        }
        conn.execute(
            "INSERT OR IGNORE INTO versions (id, content) VALUES (?1, ?2)",
            params![id, text],
        )
        .map_err(failed)?;
        conn.execute(
            "INSERT OR IGNORE INTO folded_versions (branch_id, version_id, sequence) \
             SELECT branch_id, ?2, sequence FROM branch_versions \
              WHERE branch_id = ?1 AND sequence = ?3",
            params![branch_id, id, folded["sequence"].as_i64()],
        )
        .map_err(failed)?;
    }
    Ok(())
}

/// Say that a Bundle carried away the head of every Branch it holds (#328).
///
/// A collapse replaces the head in place, which is right only while nobody
/// else has it. Once a receiver holds that Version, replacing it would make
/// the sender's next Bundle disagree with their chain from that Version on,
/// and they could receive no Bundle of the recipe again. Marked in the same
/// lock as the gathering, so no save slips between what was read and what is
/// marked. A Bundle whose zip then fails to build has marked one Version too
/// many, which costs an extra Version and nothing else.
fn mark_heads_carried(conn: &Connection, contents: &bundles::Contents) -> Result<(), OpError> {
    for carried in &contents.branches {
        conn.execute(
            "UPDATE branch_versions SET bundled = 1 \
              WHERE branch_id = ?1 \
                AND sequence = (SELECT MAX(sequence) FROM branch_versions WHERE branch_id = ?1)",
            params![carried.local_id],
        )
        .map_err(|e| OpError::internal(format!("cannot mark what a Bundle carried: {e}")))?;
    }
    Ok(())
}

/// One Branch as a Bundle's sidecar records it: its ids, its Language, the
/// Cookbook's Hand, its name where it is a variation (#131, question 10), its
/// origin address, its Tags as names, and its complete chain of Versions.
///
/// The origin address is carried exactly as stored and never filled in from
/// this instance's own address (ADR 0020: nothing in v1 writes one). A Branch
/// that arrived carrying one keeps it, which is what stops a reshare laundering
/// where a recipe came from.
///
/// The `branch_id` written here is the **Travelling id**, never this instance's
/// **Local id** (#90). On a Branch minted here the two are the same; on one
/// that arrived, the Travelling id is the sender's, so a reshare continues the
/// sender's Branch at the next instance rather than starting a third.
fn bundle_branch(conn: &Connection, branch_id: &str) -> Result<Value, OpError> {
    let (travelling_id, lineage_id, language, hand_id, origin_address, branch_name): (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    ) = conn
        .query_row(
            "SELECT COALESCE(travelling_id, id), lineage_id, language, hand_id, origin_address, name \
               FROM branches WHERE id = ?1",
            params![branch_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?
        .ok_or_else(no_such_branch)?;
    // A received Branch's Hand is the sender's, named by what arrived with it
    // (#67): resharing it names them, not this Cookbook. One written here is
    // named after the Cookbook answering to it now.
    let hand_name: Option<String> = conn
        .query_row(
            &format!("SELECT {}", hand_name_sql("?1")),
            params![hand_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read a Hand's name: {e}")))?;

    // Tags travel as names, in every Language each has one in (ADR 0020).
    let mut statement = conn
        .prepare(
            "SELECT tag_names.tag_id, tag_names.language, tag_names.name \
               FROM branch_tags JOIN tag_names ON tag_names.tag_id = branch_tags.tag_id \
              WHERE branch_tags.branch_id = ?1 \
              ORDER BY tag_names.tag_id, tag_names.language",
        )
        .map_err(|e| OpError::internal(format!("cannot read Tags: {e}")))?;
    let rows: Vec<(String, String, String)> = statement
        .query_map(params![branch_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .map_err(|e| OpError::internal(format!("cannot read Tags: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Tags: {e}")))?;
    let mut tags: Vec<(String, serde_json::Map<String, Value>)> = Vec::new();
    for (tag_id, tag_language, name) in rows {
        if tags.last().is_none_or(|(held, _)| *held != tag_id) {
            tags.push((tag_id, serde_json::Map::new()));
        }
        if let Some((_, names)) = tags.last_mut() {
            names.insert(tag_language, json!(name));
        }
    }
    let tags: Vec<Value> = tags
        .into_iter()
        .map(|(_, names)| json!({ "names": names }))
        .collect();

    // The chain, complete back to the first Version (ADR 0018). The Access Key
    // that wrote each one is deliberately not selected: it is for its author
    // to read on this instance and never travels (ADR 0015).
    let mut statement = conn
        .prepare(
            "SELECT branch_versions.sequence, branch_versions.version_id, \
                    branch_versions.parent_version_id, branch_versions.translates_version_id, \
                    branch_versions.language, branch_versions.name, branch_versions.change_note, \
                    branch_versions.created_at, branch_versions.hand_id, versions.content \
               FROM branch_versions JOIN versions ON versions.id = branch_versions.version_id \
              WHERE branch_versions.branch_id = ?1 ORDER BY branch_versions.sequence ASC",
        )
        .map_err(|e| OpError::internal(format!("cannot read the Thread: {e}")))?;
    type Row = (
        i64,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
        String,
        String,
    );
    let rows: Vec<Row> = statement
        .query_map(params![branch_id], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
                row.get(7)?,
                row.get(8)?,
                row.get(9)?,
            ))
        })
        .map_err(|e| OpError::internal(format!("cannot read the Thread: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read the Thread: {e}")))?;
    let mut versions = Vec::with_capacity(rows.len());
    for (
        sequence,
        version_id,
        parent,
        translates,
        at_language,
        name,
        change_note,
        created_at,
        hand,
        content,
    ) in rows
    {
        // The content exactly as stored, never normalised on the way out: it
        // is what the receiver fingerprints to check this Version is what its
        // id says it is (ADR 0004, ADR 0020).
        let content: Value = serde_json::from_str(&content)
            .map_err(|e| OpError::internal(format!("a Version's content is unreadable: {e}")))?;
        let line_count = content["ingredients"].as_array().map(Vec::len).unwrap_or(0);
        versions.push(json!({
            "sequence": sequence,
            "version_id": version_id,
            "parent_version_id": parent,
            "translates_version_id": translates,
            "language": at_language,
            "name": name,
            "change_note": change_note,
            "created_at": created_at,
            "hand": { "id": hand, "name": person_name(conn, &hand)? },
            // The slot a signature would sit in, empty: v1 signs nothing, and
            // keeping the slot is what keeps that decision reversible.
            "signature": Value::Null,
            "readings": bundle_readings(conn, &version_id, at_language.as_deref().unwrap_or(&language), branch_id, line_count)?,
            "content": content,
        }));
    }

    Ok(json!({
        "branch_id": travelling_id,
        "lineage_id": lineage_id,
        "language": language,
        "hand": { "id": hand_id, "name": hand_name },
        // A variation's name travels, outside the fingerprint like a
        // Version's, so a receiver can tell "Classic" from "Vegetarian"
        // (#131, question 10). Absent on every other Branch.
        "name": branch_name,
        "origin_address": origin_address,
        "tags": tags,
        "versions": versions,
    }))
}

/// A Food as a Bundle carries it: its words and nothing else (ADR 0021).
/// `names` holds the one name per Language it always held, the one shown, so
/// an instance written before a Food could hold several reads it exactly as
/// it did; `other_names` carries the rest, in order, and is absent when there
/// are none (#179). `held` comes ordered by Language, then by position.
fn food_names_carried(held: Vec<(String, String)>) -> Value {
    let mut names = serde_json::Map::new();
    let mut other_names = serde_json::Map::new();
    for (language, name) in held {
        if names.contains_key(&language) {
            other_names
                .entry(language)
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .expect("other_names holds lists")
                .push(json!(name));
        } else {
            names.insert(language, json!(name));
        }
    }
    if other_names.is_empty() {
        json!({ "names": names })
    } else {
        json!({ "names": names, "other_names": other_names })
    }
}

/// A Version's Readings as they travel: one slot per Ingredient Line, null
/// where there is none, each carried as stored and never recomputed (ADR 0021).
///
/// Where a Reading points at a **Food**, the Food travels as every name it
/// has, in every Language, and nothing else: no id, since two instances
/// mint their *farine* separately, and no Cup Weight or nutrition, since what
/// this instance learned stays this instance's (ADR 0016, ADR 0021).
fn bundle_readings(
    conn: &Connection,
    version_id: &str,
    language: &str,
    branch_id: &str,
    line_count: usize,
) -> Result<Vec<Value>, OpError> {
    let mut slots = vec![Value::Null; line_count];
    // The recipe's Readings as its sender reads them, corrections included.
    let mut statement = conn
        .prepare(&format!(
            "SELECT line_index, amount, unit, target, lineage_id, food_id FROM {} AS readings",
            readings_read_by("?1", "?2", "?3")
        ))
        .map_err(|e| OpError::internal(format!("cannot read Readings: {e}")))?;
    type Row = (
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let rows: Vec<Row> = statement
        .query_map(params![version_id, language, branch_id], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
            ))
        })
        .map_err(|e| OpError::internal(format!("cannot read Readings: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Readings: {e}")))?;
    let mut names_of = conn
        .prepare(
            "SELECT language, name FROM food_names WHERE food_id = ?1 \
             ORDER BY language, position",
        )
        .map_err(|e| OpError::internal(format!("cannot read a Food's names: {e}")))?;
    for (line_index, amount, unit, target, lineage_id, food_id) in rows {
        let food = match food_id {
            Some(food_id) => {
                let held: Vec<(String, String)> = names_of
                    .query_map(params![food_id], |row| Ok((row.get(0)?, row.get(1)?)))
                    .map_err(|e| OpError::internal(format!("cannot read a Food's names: {e}")))?
                    .collect::<Result<_, _>>()
                    .map_err(|e| OpError::internal(format!("cannot read a Food's names: {e}")))?;
                food_names_carried(held)
            }
            None => Value::Null,
        };
        if let Some(slot) = usize::try_from(line_index)
            .ok()
            .and_then(|index| slots.get_mut(index))
        {
            *slot = json!({
                "amount": amount,
                "unit": unit,
                "target": target,
                "lineage_id": lineage_id,
                "food": food,
            });
        }
    }
    Ok(slots)
}

/// What became of one recipe a Bundle carried.
enum Fate {
    /// Held here under the Lineage id it carried, travelling on under the
    /// Branch id it carried: `created`, `extended` or `unchanged`.
    Placed {
        status: &'static str,
        lineage_id: String,
        /// The **Local id**, never the Travelling id (#90): this is what the
        /// Import Report names the recipe by, and what opens it here.
        branch_id: String,
        title: String,
        /// How many Tags it carried under a name too long to keep (#956).
        long_tags: usize,
    },
    /// Its history refused and its words kept as a new recipe of the
    /// caller's own (ADR 0020), with the sentence that says so.
    Kept {
        reason: String,
        lineage_id: String,
        branch_id: String,
        title: String,
    },
    /// Nothing of it kept, and why.
    Refused(String),
}

impl Fate {
    /// This fate as one row of the Import Report: `arrived` for a placed
    /// Branch, `unreadable` for everything else — a damaged one pointing at
    /// the recipe its words became (#67).
    fn row(&self, foreign_id: &Value, subject: bool) -> Value {
        match self {
            Fate::Placed {
                status,
                lineage_id,
                branch_id,
                title,
                ..
            } => json!({
                "foreign_id": foreign_id,
                "status": status,
                "lineage_id": lineage_id,
                "branch_id": branch_id,
                "title": title,
                "subject": subject,
            }),
            Fate::Kept {
                reason,
                lineage_id,
                branch_id,
                title,
            } => json!({
                "foreign_id": foreign_id,
                "reason": reason,
                "kept_as": { "lineage_id": lineage_id, "branch_id": branch_id, "title": title },
            }),
            Fate::Refused(reason) => json!({ "foreign_id": foreign_id, "reason": reason }),
        }
    }
}

/// Place one sound carried Branch (#67, ADR 0020): new to this Cookbook, it is
/// held by `cookbook_id` under the sender's Lineage id and Hands, travelling
/// under the sender's Branch id; already here, it is extended by whatever the
/// Bundle carries past the Version held.
///
/// **The question is always about this Cookbook's copy** (#90, ADR 0041). A
/// Branch's **Travelling id** is unique per Cookbook rather than per instance,
/// so the lookup is scoped to `cookbook_id` and what another household here
/// holds is neither consulted nor mentioned. The row itself gets a freshly
/// minted **Local id**, and that is what the Import Report names it by, since
/// that is the id every Operation and every URL here takes.
///
/// A Translation new here records the Branch it renders where the Bundle
/// names one it carried and that Branch was placed (#570): `placed_at` holds
/// each placed Branch's Local id by its Travelling id. A Translation that
/// names none, as every Bundle written before did, or names one refused here,
/// is measured as before. Where the Version it renders is not here either, it
/// records that Version's id instead: no Branch answers to it, so it changes no
/// measure, and it is all that still says this is a Translation (#850). One
/// already held keeps what it had, and records that id only where it had none.
///
/// A Branch placed here is the sender's writing, and **arrives**: the first
/// change to it starts a Branch of the receiver's own. The one exception is a
/// Branch carrying a Hand this Cookbook answers to — its own recipe coming
/// home — which it goes on writing. A variation's name, where the Bundle
/// carries one, comes with it (#131, question 10).
///
/// `Fate::Refused` is for a Branch that cannot be placed without undoing or
/// overwriting something already here — which a well-formed Bundle never asks
/// for, since only the Cookbook writing a Branch ever adds to it.
fn place_carried_branch(
    conn: &Connection,
    cookbook_id: &str,
    caller: &Caller,
    record: &Value,
    held_before: &HashSet<String>,
    placed_at: &HashMap<String, String>,
    food_matches: &mut FoodMatches,
) -> Result<Fate, OpError> {
    let travelling_id = record["branch_id"].as_str().unwrap_or_default();
    let lineage_id = record["lineage_id"].as_str().unwrap_or_default();
    let hand_id = record["hand"]["id"].as_str().unwrap_or_default();
    let title = bundles::title_of(record);
    let versions = record["versions"].as_array().cloned().unwrap_or_default();
    let head_version_id = versions
        .last()
        .and_then(|version| version["version_id"].as_str())
        .unwrap_or_default();
    // A Language this instance does not know is stood in for by Unknown, which
    // shows the recipe to every reader rather than to none (ADR 0006).
    let language = record["language"]
        .as_str()
        .filter(|language| supported_branch_language(language).is_ok())
        .unwrap_or(crate::language::UNKNOWN);
    let origin_address = record["origin_address"].as_str().filter(|a| !a.is_empty());
    let placed = |status, branch_id: &str, long_tags| Fate::Placed {
        status,
        lineage_id: lineage_id.to_string(),
        branch_id: branch_id.to_string(),
        title: title.to_string(),
        long_tags,
    };

    let missing_source = match versions
        .last()
        .and_then(|version| version["translates_version_id"].as_str())
    {
        Some(rendered) if !version_is_stored(conn, rendered)? => Some(rendered),
        _ => None,
    };

    let (branch_id, verdict) = match receiving(conn, cookbook_id, record)? {
        Receiving::Held {
            branch_id, verdict, ..
        } => (branch_id, verdict),
        Receiving::New => {
            let branch_id = new_id("b");
            conn.execute(
                "INSERT OR IGNORE INTO lineages (id) VALUES (?1)",
                params![lineage_id],
            )
            .map_err(|e| OpError::internal(format!("cannot record Lineage: {e}")))?;
            let comes_home: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM cookbook_hands WHERE hand_id = ?1 AND cookbook_id = ?2)",
                params![hand_id, cookbook_id],
                |row| row.get(0),
            )
            .map_err(|e| OpError::internal(format!("cannot read Hands: {e}")))?;
            let name = record["name"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty());
            // Its own recipe coming home keeps the naming rule the Cookbook
            // keeps for everything it writes.
            let name = match name {
                Some(name) => Some(name.to_string()),
                None if comes_home => name_on_arrival(
                    conn,
                    cookbook_id,
                    lineage_id,
                    language,
                    record["hand"]["name"].as_str().unwrap_or_default(),
                )?,
                None => None,
            };
            let translated_from = record["translates_branch_id"]
                .as_str()
                .and_then(|carried| placed_at.get(carried))
                .map_or(missing_source, |placed| Some(placed.as_str()));
            // The origin address is a hint and stays one: stored as it came, never
            // fetched, and carried on unchanged by every reshare (ADR 0020).
            conn.execute(
                "INSERT INTO branches \
             (id, travelling_id, lineage_id, cookbook_id, hand_id, language, origin_address, \
              head_version_id, name, started_by, arrived, translated_from_branch_id) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    branch_id,
                    travelling_id,
                    lineage_id,
                    cookbook_id,
                    hand_id,
                    language,
                    origin_address,
                    head_version_id,
                    name,
                    caller.person_id,
                    !comes_home as i64,
                    translated_from
                ],
            )
            .map_err(|e| OpError::internal(format!("cannot place Branch: {e}")))?;
            write_carried_versions(
                conn,
                &branch_id,
                &versions,
                language,
                held_before,
                food_matches,
            )?;
            let long_tags = file_carried_tags(conn, cookbook_id, &branch_id, record)?;
            remember_arrived_hands(conn, record)?;
            return Ok(placed("created", &branch_id, long_tags));
        }
    };
    let held = match verdict {
        Verdict::Refused(why) => return Ok(Fate::Refused(why)),
        Verdict::Unchanged => return Ok(placed("unchanged", &branch_id, 0)),
        Verdict::Extends { held } => held,
    };

    write_carried_versions(
        conn,
        &branch_id,
        &versions[held..],
        language,
        held_before,
        food_matches,
    )?;
    conn.execute(
        // The Language a Bundle carries is the sender's, never a guess here
        // (#321).
        "UPDATE branches SET head_version_id = ?1, language = ?2, language_guessed = 0, \
                origin_address = COALESCE(?3, origin_address), \
                translated_from_branch_id = COALESCE(translated_from_branch_id, ?5) \
          WHERE id = ?4",
        params![
            head_version_id,
            language,
            origin_address,
            branch_id,
            missing_source
        ],
    )
    .map_err(|e| OpError::internal(format!("cannot move Branch head: {e}")))?;
    // Its cookings read in the Language it now says (#883).
    super::cooking::cookings_follow_branch_language(conn, &branch_id)?;
    follow_written_yield(conn, &branch_id, head_version_id)?;
    remember_arrived_hands(conn, record)?;
    Ok(placed("extended", &branch_id, 0))
}

/// Whether this instance has a Version's words, on whatever Branch or none.
fn version_is_stored(conn: &Connection, version_id: &str) -> Result<bool, OpError> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM versions WHERE id = ?1)",
        params![version_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read Version: {e}")))
}

/// Write carried Versions onto a Branch's chain, each at the sequence it
/// carried, with its Hand, name, *what changed* line and date as they came —
/// and, for a Version this instance did not already hold, its Readings as they
/// were sent (ADR 0021). A held Version keeps its Readings, read again where
/// the arriving occurrence names a new Language. The Access Key that wrote a Version never travels, so
/// none is recorded.
///
/// A Translation's pointer is kept only where the Version it names is here: a
/// Bundle of a Translation on its own does not carry what it translates, and a
/// pointer at nothing is not one the database will hold. Losing it costs only
/// the "how far behind" count, never the recipe.
fn write_carried_versions(
    conn: &Connection,
    branch_id: &str,
    versions: &[Value],
    branch_language: &str,
    held_before: &HashSet<String>,
    food_matches: &mut FoodMatches,
) -> Result<(), OpError> {
    for (index, version) in versions.iter().enumerate() {
        let version_id = version["version_id"].as_str().unwrap_or_default();
        let translates = match version["translates_version_id"].as_str() {
            Some(id) if version_is_stored(conn, id)? => Some(id),
            _ => None,
        };
        let language = version["language"]
            .as_str()
            .filter(|language| supported_branch_language(language).is_ok())
            .unwrap_or(branch_language);
        conn.execute(
            "INSERT INTO branch_versions \
             (branch_id, sequence, version_id, parent_version_id, hand_id, name, change_note, \
              created_at, translates_version_id, language) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, \
                     COALESCE(?8, strftime('%Y-%m-%dT%H:%M:%fZ','now')), ?9, ?10)",
            params![
                branch_id,
                version["sequence"].as_i64(),
                version_id,
                version["parent_version_id"].as_str(),
                version["hand"]["id"].as_str(),
                version["name"].as_str().filter(|n| !n.is_empty()),
                version["change_note"].as_str().filter(|n| !n.is_empty()),
                version["created_at"].as_str(),
                translates,
                language,
            ],
        )
        .map_err(|e| OpError::internal(format!("cannot place a carried Version: {e}")))?;
        let reading_language = language;
        if held_before.contains(version_id) {
            // A locally held Version keeps the local interpretation, using
            // this Branch's previous Language first when it held the Version.
            let previous: Option<String> = conn
                .query_row(
                    "SELECT language FROM reading_languages WHERE version_id = ?1
                   ORDER BY language = ?2 DESC,
                            language = (SELECT language FROM branch_versions
                               WHERE branch_id = ?3 AND version_id = ?1 AND sequence < ?4
                               ORDER BY sequence DESC LIMIT 1) DESC, language LIMIT 1",
                    params![
                        version_id,
                        reading_language,
                        branch_id,
                        version["sequence"].as_i64()
                    ],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| {
                    OpError::internal(format!("cannot read carried Reading Language: {e}"))
                })?;
            if let Some(previous) = previous {
                read_again_in_language(conn, version_id, &previous, reading_language)?;
            }
            // The Readings this recipe arrived with stay its own where they
            // differ from the ones held here, unless it corrected the
            // Version itself already (#849): the Bundle may carry its
            // sender's corrections, which are no longer the Version's.
            write_carried_readings(
                conn,
                version_id,
                reading_language,
                Some(branch_id),
                version,
                food_matches,
            )?;
        } else if mark_reading_language(conn, version_id, reading_language)? {
            // Each Language sent on a freshly received Version carries its
            // own Readings. Reading it again could discard a sender's correction.
            write_carried_readings(
                conn,
                version_id,
                reading_language,
                None,
                version,
                food_matches,
            )?;
        }
        if index + 1 == versions.len() {
            read_again_in_language(conn, version_id, reading_language, branch_language)?;
        }
    }
    Ok(())
}

/// A Reading as it is compared with a carried one: amount, Unit, target
/// and Lineage.
type HeldReading = (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

/// A carried Version's Readings, written as they were sent and never
/// recomputed (ADR 0021) — a line the sender had no Reading for stays unread
/// here too. A Food arrives as its names and goes through the one Food Match
/// every door uses (ADR 0022), with every name it carried at once: that is the
/// one place two names can hit two Foods, and doubt then makes a third. The
/// import makes it once, however many Versions carry the line (#292).
///
/// `onto` names the recipe that arrived where the Version is held here
/// already (#849): each carried Reading that differs from the one held here
/// is kept on that recipe as its own, and the shared ones are left alone. A
/// recipe that already corrected the Version keeps its corrections whole.
fn write_carried_readings(
    conn: &Connection,
    version_id: &str,
    language: &str,
    onto: Option<&str>,
    version: &Value,
    food_matches: &mut FoodMatches,
) -> Result<(), OpError> {
    if let Some(onto) = onto {
        let corrected: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM readings WHERE version_id = ?1 AND branch_id = ?2)",
                params![version_id, onto],
                |row| row.get(0),
            )
            .map_err(|e| OpError::internal(format!("cannot read a recipe's corrections: {e}")))?;
        if corrected {
            return Ok(());
        }
    }
    let lines = version["content"]["ingredients"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let slots = version["readings"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    for (index, (line, slot)) in lines.iter().zip(slots).enumerate() {
        if !slot.is_object() || line["kind"].as_str() == Some("section") {
            continue;
        }
        let text = |field: &str| slot[field].as_str().filter(|value| !value.is_empty());
        let (amount, unit) = (text("amount"), text("unit"));
        // A Reading's target is a Food or a Lineage, never both (ADR 0008).
        let (target, lineage_id) = match text("lineage_id") {
            Some(lineage_id) => (None, Some(lineage_id)),
            None => (text("target"), None),
        };
        // A Food's shown name per Language, then the others it answers to
        // there (#179). A Bundle written before a Food could hold several
        // carries no `other_names`, and reads exactly as it did.
        let others = slot["food"]["other_names"]
            .as_object()
            .into_iter()
            .flatten()
            .flat_map(|(language, names)| {
                names
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(move |name| (language, name))
            });
        let names: Vec<(&str, &str)> = slot["food"]["names"]
            .as_object()
            .into_iter()
            .flatten()
            .chain(others)
            .filter_map(|(language, name)| {
                Some((
                    language.as_str(),
                    name.as_str().filter(|n| !n.trim().is_empty())?,
                ))
            })
            .collect();
        if amount.is_none() && unit.is_none() && target.is_none() && lineage_id.is_none() {
            continue;
        }
        // Resolved only for a Reading that is written: resolving can
        // create a Food (#178).
        let mut food_id = || match (lineage_id, names.is_empty()) {
            (None, false) => food_matches.resolve(conn, &names).map(Some),
            _ => Ok(None),
        };
        if let Some(onto) = onto {
            let held: Option<HeldReading> =
                conn.query_row(
                    "SELECT amount, unit, target, lineage_id FROM readings \
                      WHERE version_id = ?1 AND language = ?2 AND branch_id = '' AND line_index = ?3",
                    params![version_id, language, index as i64],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read a held Reading: {e}")))?;
            let carried = (
                amount.map(str::to_string),
                unit.map(str::to_string),
                target.map(str::to_string),
                lineage_id.map(str::to_string),
            );
            if held.as_ref() != Some(&carried) {
                let food_id = food_id()?;
                conn.execute(
                    "INSERT OR IGNORE INTO readings \
                     (version_id, line_index, amount, unit, target, lineage_id, food_id, language, branch_id, by_hand) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '', ?8, 1)",
                    params![version_id, index as i64, amount, unit, target, lineage_id, food_id, onto],
                )
                .map_err(|e| OpError::internal(format!("cannot record a carried Reading: {e}")))?;
            }
            continue;
        }
        let food_id = food_id()?;
        // Left as the reader's (`by_hand` 0), so a re-read may improve it:
        // the Bundle does not say which Readings the sender corrected, and
        // the re-read reports every change it makes (#166, chosen there).
        conn.execute(
            "INSERT OR IGNORE INTO readings \
             (version_id, line_index, amount, unit, target, lineage_id, food_id, language) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                version_id,
                index as i64,
                amount,
                unit,
                target,
                lineage_id,
                food_id,
                language
            ],
        )
        .map_err(|e| OpError::internal(format!("cannot record a carried Reading: {e}")))?;
    }
    Ok(())
}

/// Keep the name each Hand a Bundle carried arrived under (GLOSSARY.md,
/// "Hand"): the Kitchen's on the Branch, and the Person's on each Version.
/// A Hand minted here is named live and is never renamed by what arrives.
/// Neither is a deleted Kitchen's, kept here once its row is gone (#129).
fn remember_arrived_hands(conn: &Connection, record: &Value) -> Result<(), OpError> {
    let hands = std::iter::once(&record["hand"]).chain(
        record["versions"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|version| &version["hand"]),
    );
    for hand in hands {
        let (Some(id), Some(name)) = (
            hand["id"].as_str().filter(|id| !id.is_empty()),
            hand["name"].as_str().filter(|name| !name.trim().is_empty()),
        ) else {
            continue;
        };
        conn.execute(
            "INSERT INTO arrived_hands (hand_id, name) \
             SELECT ?1, ?2 \
              WHERE NOT EXISTS (SELECT 1 FROM people WHERE id = ?1) \
                AND NOT EXISTS (SELECT 1 FROM kitchens WHERE hand_id = ?1) \
                AND NOT EXISTS (SELECT 1 FROM cookbook_hands WHERE hand_id = ?1) \
             ON CONFLICT (hand_id) DO UPDATE SET name = excluded.name \
              WHERE arrived_hands.minted_here = 0",
            params![id, name],
        )
        .map_err(|e| OpError::internal(format!("cannot keep a Hand's name: {e}")))?;
    }
    Ok(())
}

/// File a newly arrived Branch under the Tags it carried, in the receiving
/// Cookbook's own list ([`arriving_tag`]). A name too long to keep is left out
/// ([`tag_name_fits`]), and the answer is how many Tags had no other.
fn file_carried_tags(
    conn: &Connection,
    cookbook_id: &str,
    branch_id: &str,
    record: &Value,
) -> Result<usize, OpError> {
    let mut long_tags = 0;
    for tag in record["tags"].as_array().into_iter().flatten() {
        let (names, long): (Vec<(&str, &str)>, Vec<_>) = tag["names"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(language, name)| {
                let name = name.as_str()?.trim();
                (supported_language(language).is_ok() && !name.is_empty())
                    .then_some((language.as_str(), name))
            })
            .partition(|(_, name)| tag_name_fits(name));
        if names.is_empty() && !long.is_empty() {
            long_tags += 1;
        }
        if let Some(tag_id) = arriving_tag(conn, cookbook_id, &names)? {
            file_branch_under(conn, branch_id, &tag_id)?;
        }
    }
    Ok(long_tags)
}

/// **A damaged Bundle keeps the dinner and loses where it came from** (ADR
/// 0020): its words — a damaged Branch's as they read at its newest Version, or
/// a note read back when there was no sidecar to trust — arrive as a new recipe
/// of the caller's own: a Lineage minted here, the caller's Hand on it, and
/// nothing carried over that claims to know where it came from. It is read
/// here as any recipe written here is, since the Readings it carried belong
/// to the history that was refused. `said` writes the Report's sentence from
/// the recipe's name.
fn keep_words_as_new_recipe(
    conn: &Connection,
    caller: &Caller,
    cookbook_id: &str,
    words: &Value,
    brought: &HashSet<String>,
    language: Option<&str>,
    said: impl FnOnce(&str) -> String,
) -> Result<Fate, OpError> {
    let title = words["title"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();
    let named = if title.is_empty() {
        "A recipe".to_string()
    } else {
        format!("«{title}»")
    };
    // Only the pictures the Bundle brought: these words are written anew, so
    // nothing holds them to a name that shows nothing (#857).
    let words = with_photo_links_where(words, |hash| Ok(brought.contains(hash)))?;
    let Ok(content) = parse_recipe_content(&words) else {
        return Ok(Fate::Refused(format!(
            "{named} arrived damaged, and its words could not be read either, \
             so nothing of it was kept"
        )));
    };
    let (version_id, content_text) = stored_version(&content);
    let lineage_id = new_id("l");
    let branch_id = new_id("b");
    let stated = language.filter(|language| supported_branch_language(language).is_ok());
    let language = language_for_new_branch(conn, &caller.person_id, stated, &content)?;
    insert_new_lineage_and_branch(
        conn,
        &lineage_id,
        &branch_id,
        cookbook_id,
        &cookbook_hand(conn, cookbook_id)?,
        &language,
        &version_id,
        &content_text,
        caller,
        &[],
    )?;
    Ok(Fate::Kept {
        reason: said(&named),
        lineage_id,
        branch_id,
        title,
    })
}

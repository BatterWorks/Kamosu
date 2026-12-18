//! Ingredient Lines, Readings and Foods: reading a line, correcting a Reading,
//! measuring one, and merging Foods (ADR 0021, ADR 0022).

use super::*;

/// **A whole Reading, as somebody sends one in.** The four fields travel
/// together because they describe one understanding of one line — the same
/// whole-state convention `save_recipe_version` uses for a whole recipe — so
/// correcting the unit means sending the amount and the target with it, and
/// all four absent clears the Reading entirely (ADR 0021).
///
/// `target` and `lineage_id` are the one slot in two spellings: a Reading's
/// target is either a Food's written word or the Lineage of a Recipe, never
/// both (ADR 0008).
pub struct Reading<'a> {
    pub amount: Option<&'a str>,
    pub unit: Option<&'a str>,
    pub target: Option<&'a str>,
    pub lineage_id: Option<&'a str>,
}

impl Core {
    /// **Read the Ingredient Lines of every recipe on this instance** that
    /// nothing has read yet, as a Job (#71).
    ///
    /// A save reads the lines it wrote, so an instance that has only ever been
    /// written to is already read and this finds nothing. What it is for is the
    /// library that existed before Kamosu could read a line at all, and the
    /// day this module gets better at reading them: a Reading is derived from
    /// the written line and can always be worked out again (ADR 0003), which
    /// is what makes running this safe to repeat.
    ///
    /// It reads the head of every Branch and no earlier Version. A Reading
    /// belongs to the Version it was laid over, and re-reading a history
    /// nobody is looking at would be work with no reader.
    ///
    /// **A line that already carries a Reading is left exactly as it is**,
    /// whether Kamosu wrote it or a person corrected it (ADR 0003).
    ///
    /// **A Reading somebody cleared stays cleared** (#849): clearing one
    /// writes an empty correction on the recipes it reached, which stands in
    /// front of whatever this reads. A line every recipe holding the Version
    /// corrected is not read at all, since nobody reads Kamosu's Reading of it.
    pub fn read_ingredient_lines(
        &self,
        progress: Option<&crate::jobs::JobProgress>,
    ) -> Result<Value, OpError> {
        // **The database lock is never held across the whole walk** — the
        // same rule Meaning Search's build follows, and for a sharper reason
        // here: reporting progress takes the very lock this holds, so holding
        // it across the loop would not merely block the instance, it would
        // deadlock against itself on the first report.
        let heads = self.db().with_conn(|conn| {
            let mut statement = conn
                .prepare(
                    "SELECT branches.head_version_id, branches.language, versions.content \
                       FROM branches JOIN versions ON versions.id = branches.head_version_id",
                )
                .map_err(|e| OpError::internal(format!("cannot read the library: {e}")))?;
            let heads = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })
                .map_err(|e| OpError::internal(format!("cannot read the library: {e}")))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| OpError::internal(format!("cannot read the library: {e}")))?;
            Ok(heads)
        })?;

        let total = heads.len();
        let mut read = 0u64;
        for (done, (version_id, language, content)) in heads.into_iter().enumerate() {
            if let Some(progress) = progress {
                progress.report(
                    done as u64,
                    Some(total as u64),
                    format!("reading the lines of {done} of {total} recipes"),
                );
            }
            // One recipe whose content will not parse is one recipe left
            // unread, never a failed Job (#71).
            let Ok(content) = serde_json::from_str::<Value>(&content) else {
                continue;
            };
            read += self.db().with_conn(|conn| {
                // A line every recipe holding the Version corrected by hand is
                // read by nobody, and reading it could make again a Food its
                // correction let go (#849).
                let lines = lines_somebody_reads(conn, &version_id, &language, &content)?;
                Ok(read_unread_lines(
                    conn,
                    &version_id,
                    &language,
                    &content,
                    Some(&lines),
                    None,
                    None,
                )
                .written)
            })?;
        }
        Ok(json!({ "read": read }))
    }

    /// **Read every Ingredient Line in the library again** with the reader
    /// as it stands today, as a Job (#166).
    ///
    /// A save carries each unchanged line's Reading onto the new Version, so a
    /// fix to the reader never reaches a line it already misread. This is the
    /// Operator asking for it to: ADR 0021's Readings are never *silently*
    /// recomputed, and a re-read somebody starts, which reports every change
    /// it made, is not silent.
    ///
    /// It covers every Version some Branch holds, head and history alike. A
    /// Food counts as used while any of them points at it (#162), so leaving
    /// the history out would leave a misread Food alive and undeletable.
    ///
    /// **A Reading a person set is left exactly as it is** (`by_hand`), and so
    /// is a Component, which only a person makes. A line with no Reading is
    /// read like any other, a deliberately cleared one included: clearing
    /// leaves no trace (see [`Self::read_ingredient_lines`]). A line the
    /// reader can no longer make sense of loses the Reading it had, since that
    /// Reading was the reader's own guess.
    ///
    /// The report names each changed line once per recipe, as it stands on
    /// the recipe's head, with how many older Versions changed the same way; a
    /// line changed only in older Versions is named too, marked so. It also
    /// names the Foods the re-read left with nothing pointing at them, which
    /// `delete_food` will now take.
    pub fn reread_ingredient_lines(
        &self,
        person_id: &str,
        progress: Option<&crate::jobs::JobProgress>,
    ) -> Result<Value, OpError> {
        // Read what to walk first and let go of the lock, for the reason
        // `read_ingredient_lines` gives: progress reports take it too.
        let held = self.db().with_conn(|conn| {
            let mut statement = conn
                .prepare(
                    "SELECT branch_versions.version_id, branch_versions.branch_id, \
                            COALESCE(branch_versions.language, branches.language) AS language, \
                            branches.head_version_id = branch_versions.version_id \
                              AND branches.language = COALESCE(branch_versions.language, branches.language) \
                       FROM branch_versions JOIN branches ON branches.id = branch_versions.branch_id \
                       UNION SELECT head_version_id, id, language, 1 FROM branches \
                      ORDER BY 1, 3, 2",
                )
                .map_err(|e| OpError::internal(format!("cannot read the library: {e}")))?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, bool>(3)?,
                    ))
                })
                .map_err(|e| OpError::internal(format!("cannot read the library: {e}")))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| OpError::internal(format!("cannot read the library: {e}")))?;
            Ok(rows)
        })?;
        // A Version can be read in several Languages; each reading belongs
        // to the recipes that hold it in that Language.
        let mut versions: Vec<HeldVersion> = Vec::new();
        for (version_id, branch_id, language, is_head) in held {
            if versions
                .last()
                .is_none_or(|last| last.version_id != version_id || last.language != language)
            {
                versions.push(HeldVersion {
                    version_id,
                    language,
                    held_by: Vec::new(),
                    head_of: Vec::new(),
                });
            }
            let version = versions.last_mut().expect("just pushed");
            if is_head && !version.head_of.contains(&branch_id) {
                version.head_of.push(branch_id.clone());
            }
            if !version.held_by.contains(&branch_id) {
                version.held_by.push(branch_id);
            }
        }

        let total = versions.len();
        // Every change, once per recipe: a line changed the same way on a
        // Branch's head and in its history is one entry, counting the older
        // Versions, and one changed only in the history is an entry of its
        // own, so no change goes unlisted (#166). A Version two Branches hold
        // counts for both.
        let mut changed: Vec<Value> = Vec::new();
        let mut older_versions_changed = 0u64;
        let mut kept_by_hand = 0u64;
        let mut let_go: HashSet<String> = HashSet::new();
        for (done, version) in versions.iter().enumerate() {
            if let Some(progress) = progress {
                progress.report(
                    done as u64,
                    Some(total as u64),
                    format!("reading again the lines of {done} of {total} versions"),
                );
            }
            let reread = self
                .db()
                .with_conn(|conn| reread_version(conn, version, &|_, _| true))?;
            if !version.head_of.is_empty() {
                kept_by_hand += reread.kept_by_hand;
            }
            if version.head_of.len() < version.held_by.len() {
                older_versions_changed += reread.changes.len() as u64;
            }
            let_go.extend(reread.let_go);
            for change in reread.changes {
                for branch_id in &version.held_by {
                    let on_head = version.head_of.contains(branch_id);
                    let entry = match changed.iter_mut().find(|entry| {
                        entry["branch_id"] == json!(branch_id)
                            && entry["line"] == change["line"]
                            && entry["before"] == change["before"]
                            && entry["after"] == change["after"]
                    }) {
                        Some(entry) => entry,
                        None => {
                            let mut entry = change.clone();
                            entry["branch_id"] = json!(branch_id);
                            entry["on_head"] = json!(false);
                            entry["older_versions"] = json!(0);
                            changed.push(entry);
                            changed.last_mut().expect("just pushed")
                        }
                    };
                    if on_head {
                        // The head's own title and position are what a cook
                        // sees, whichever Version was read first.
                        entry["on_head"] = json!(true);
                        entry["title"] = change["title"].clone();
                        entry["line_index"] = change["line_index"].clone();
                    } else {
                        let older = entry["older_versions"].as_u64().unwrap_or(0);
                        entry["older_versions"] = json!(older + 1);
                    }
                }
            }
        }
        changed.sort_by(|a, b| {
            let key = |v: &Value| {
                (
                    v["title"].as_str().unwrap_or_default().to_lowercase(),
                    v["branch_id"].as_str().unwrap_or_default().to_string(),
                    !v["on_head"].as_bool().unwrap_or(false),
                    v["line_index"].as_u64(),
                )
            };
            key(a).cmp(&key(b))
        });

        let emptied_foods = self.db().with_conn(|conn| {
            let reading_language = reading_language_of(conn, person_id)?;
            let mut emptied = Vec::new();
            for food_id in let_go {
                let exists = conn
                    .query_row(
                        "SELECT 1 FROM foods WHERE id = ?1",
                        params![food_id],
                        |_| Ok(()),
                    )
                    .optional()
                    .map_err(|e| OpError::internal(format!("cannot read Food: {e}")))?
                    .is_some();
                if !exists || reachable_reading_count(conn, &food_id)? > 0 {
                    continue;
                }
                let named = food_names_in_order(conn, &food_id)?;
                let name = shown_name(&named, &reading_language).map(|(_, name)| name.clone());
                emptied.push(json!({ "food_id": food_id, "name": name }));
            }
            emptied.sort_by_key(|food| food["name"].as_str().map(str::to_lowercase));
            Ok(emptied)
        })?;

        Ok(json!({
            "changed": changed,
            "older_versions_changed": older_versions_changed,
            "emptied_foods": emptied_foods,
            "kept_by_hand": kept_by_hand,
        }))
    }

    /// Correct a Reading on the Branch's current head Version: Kamosu's
    /// interpretation of one Ingredient Line, addressed by its position in
    /// that line's list. This never mints a Version and appears in no
    /// Thread (ADR 0021) — the row beside the head Version is simply
    /// replaced or removed. `amount`, `unit` and `target` describe the
    /// whole new Reading together, the same whole-state convention
    /// `save_recipe_version` uses for the whole recipe — this is not a
    /// per-field patch, so correcting one field means sending all three
    /// wanted. All three absent or blank clears the Reading entirely,
    /// taking the line back to fully unread.
    ///
    /// A non-blank `target` is matched against the instance's Foods in the
    /// Branch's own Language, creating one where nothing answers to the word
    /// yet (#47, ADR 0022). Which Food it resolved to is internal
    /// bookkeeping alone — the Reading's own shape stays the bare word,
    /// exactly as `set_reading` has always answered.
    ///
    /// **`lineage_id` is the other kind of target**: the Lineage of a
    /// Recipe, which makes this Ingredient a Component (ADR 0008). It is
    /// exclusive with `target` — a Reading points at a Food or at a Recipe,
    /// never at both — and it names a Lineage rather than a Version, so it goes
    /// on resolving to whatever Branch of the dough its reader holds.
    ///
    /// **`shown` is the Version `line_index` counts in** (#849), the one the
    /// page showed. Where the recipe was saved since, the correction lands on
    /// that line where the newest Version has it, and is refused once no line
    /// there reads word for word as it did. `None` counts in the newest.
    pub fn set_reading(
        &self,
        caller: &Caller,
        branch_id: &str,
        shown: Option<&str>,
        line_index: i64,
        sent: Reading<'_>,
    ) -> Result<Value, OpError> {
        let person_id = caller.person_id.as_str();
        let Reading {
            amount,
            unit,
            target,
            lineage_id,
        } = sent;
        if line_index < 0 {
            return Err(OpError::bad_request("line_index must be zero or more"));
        }
        self.db().with_conn(|conn| {
            // The Branch's OWN Lineage, which is what the cooking scale is read
            // against — not the one this Reading may point at.
            let (_, language, head_version_id, content, of_this_branch): (String, String, String, String, String) = conn
                .query_row(
                    "SELECT branches.cookbook_id, branches.language, branches.head_version_id, versions.content, branches.lineage_id \
                       FROM branches JOIN versions ON versions.id = branches.head_version_id \
                      WHERE branches.id = ?1",
                    params![branch_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?
                .ok_or_else(no_such_branch)?;
            // An Operator's agent correcting its Job's recipe reaches it in
            // the Cookbook the Operator put it in (#302).
            ensure_reaches_branch(conn, branch_id, caller)?;

            let content: Value = serde_json::from_str(&content)
                .map_err(|e| OpError::internal(format!("cannot read Version content: {e}")))?;
            let line_index = match shown_against_head(conn, branch_id, shown, &head_version_id, &content)? {
                None => line_index,
                Some(moved) => moved.line(line_index)?,
            };
            let line = content["ingredients"]
                .get(line_index as usize)
                .ok_or_else(|| OpError::bad_request("no Ingredient Line at that index"))?;
            if line["kind"] != "ingredient" {
                return Err(OpError::bad_request(
                    "a Reading belongs to an Ingredient Line, not a section",
                ));
            }

            // Kept as the recipe's Language reads its numbers, since a kept
            // correction is never read again (#849).
            let amount = amount
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(|typed| crate::reading::with_thousands_read(typed, &language));
            let amount = amount.as_deref();
            let unit = unit.map(str::trim).filter(|v| !v.is_empty());
            let target = target.map(str::trim).filter(|v| !v.is_empty());
            let lineage_id = lineage_id.map(str::trim).filter(|v| !v.is_empty());

            // **A Reading's target is either a Food or a Lineage** (ADR 0008).
            // Refused rather than silently preferred one: a line claiming to be
            // both a flour and a dough is a caller's mistake, and quietly
            // dropping half of what they sent would hide it.
            if target.is_some() && lineage_id.is_some() {
                return Err(OpError::bad_request(
                    "a Reading points at a Food or at a Recipe, never both: send `target` or `lineage_id`",
                ));
            }

            // A correction lands on this recipe and on every other recipe
            // holding the Version that its corrector sees, and on no other
            // (#849): a recipe nobody here can see keeps its own Reading.
            let reached = recipes_a_correction_reaches(conn, caller, branch_id, &head_version_id)?;

            if amount.is_none() && unit.is_none() && target.is_none() && lineage_id.is_none() {
                // Taken away by hand: a row saying nothing, so the line stays
                // unread on these recipes while others keep Kamosu's Reading.
                for recipe in &reached {
                    conn.execute(
                        "INSERT INTO readings (version_id, language, branch_id, line_index, by_hand) \
                         VALUES (?1, '', ?2, ?3, 1) \
                         ON CONFLICT (version_id, language, branch_id, line_index) DO UPDATE SET \
                            amount = NULL, unit = NULL, target = NULL, food_id = NULL, lineage_id = NULL, \
                            by_hand = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
                        params![head_version_id, recipe, line_index],
                    )
                    .map_err(|e| OpError::internal(format!("cannot clear Reading: {e}")))?;
                }
                // A cleared Reading has nothing left to measure, so the line
                // beneath goes with it.
                return Ok(json!({
                    "line_index": line_index,
                    "reading": Value::Null,
                    "measured": Value::Null,
                }));
            }

            let food_id = target
                .map(|word| {
                    let named_in =
                        naming_language(conn, &language, &head_version_id, Some(person_id));
                    resolve_line_word(
                        conn,
                        &language,
                        &named_in,
                        word,
                        Some((head_version_id.as_str(), line_index)),
                    )
                    .map(|(food_id, _)| food_id)
                })
                .transpose()?;

            // **A Lineage this instance does not hold is accepted.** ADR 0008
            // is explicit that a Component must survive its recipe being
            // deleted, arriving without its passenger, or never being received
            // — so there is nothing to check here, and checking would refuse
            // the very pointer the decision exists to keep.
            for recipe in &reached {
                conn.execute(
                    // Marked as a person's, so a re-read leaves it (#166),
                    // and in no Language, since it holds in every one (#848).
                    "INSERT INTO readings (version_id, language, branch_id, line_index, amount, unit, target, food_id, lineage_id, by_hand) \
                     VALUES (?1, '', ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1) \
                     ON CONFLICT (version_id, language, branch_id, line_index) DO UPDATE SET \
                        amount = excluded.amount, unit = excluded.unit, target = excluded.target, \
                        food_id = excluded.food_id, lineage_id = excluded.lineage_id, by_hand = 1, \
                        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
                    params![head_version_id, recipe, line_index, amount, unit, target, food_id, lineage_id],
                )
                .map_err(|e| OpError::internal(format!("cannot save Reading: {e}")))?;
            }

            // The corrected Reading's own subordinate line, worked out here
            // rather than left for the next fetch — the moment somebody tells
            // Kamosu it misread a line is the moment they want to see what the
            // corrected line now says (#49).
            let measured = measured_for_line(
                conn,
                (&head_version_id, &language, branch_id),
                line_index,
                line["text"].as_str(),
                &Reader::of(conn, person_id)?,
                cooking_scale(conn, &of_this_branch, branch_id, person_id, &content)?,
            )?;

            Ok(json!({
                "line_index": line_index,
                "reading": {
                    "amount": amount,
                    "unit": unit,
                    "target": target,
                    "lineage_id": lineage_id,
                },
                "measured": measured,
            }))
        })
    }

    /// Every Food this instance knows, each shown in the reader's Reading
    /// Language and falling back to whatever name it does have (#47).
    pub fn list_foods(&self, person_id: &str) -> Result<Vec<Value>, OpError> {
        self.db().with_conn(|conn| {
            let ids: Vec<String> = {
                let mut statement = conn
                    .prepare("SELECT id FROM foods ORDER BY created_at, id")
                    .map_err(|e| OpError::internal(format!("cannot list Foods: {e}")))?;
                statement
                    .query_map([], |row| row.get(0))
                    .map_err(|e| OpError::internal(format!("cannot list Foods: {e}")))?
                    .collect::<Result<_, _>>()
                    .map_err(|e| OpError::internal(format!("cannot list Foods: {e}")))?
            };
            ids.iter()
                .map(|id| food_summary(conn, id, person_id))
                .collect()
        })
    }

    /// Read one Food back: its names, its Cup Weight and how many Readings
    /// currently point at it.
    pub fn get_food(&self, person_id: &str, food_id: &str) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            ensure_food_exists(conn, food_id)?;
            food_summary(conn, food_id, person_id)
        })
    }

    /// Say every name a Food answers to in one Language, in order (#179).
    /// The list replaces what the Food held there: "œufs" and "œuf" are both
    /// the eggs, and a line naming either reads as them, matched exactly as
    /// ADR 0022 says. The first is the one a reader is shown. Names that fold
    /// to the same word are one name, the first spelling kept. An empty list
    /// takes the Language off, except that a Food's last name may not go: it
    /// is known by its words alone.
    ///
    /// Any Person may (GLOSSARY.md) — a Food is instance-wide, not a Kitchen's
    /// to guard. Where a word already answers for a different Food, this
    /// still attaches it here: typing a name onto a Food another already
    /// answers to is the one deliberate way to make a duplicate name
    /// (ADR 0022) rather than an error.
    pub fn set_food_names(
        &self,
        person_id: &str,
        food_id: &str,
        language: &str,
        names: &[&str],
    ) -> Result<Value, OpError> {
        let language = supported_language(language)?;
        let mut wanted: Vec<(String, String)> = Vec::new();
        for name in names {
            let name = required_text(name, "names")?.to_string();
            let folded = food_key(language, &name);
            if !wanted.iter().any(|(_, held)| *held == folded) {
                wanted.push((name, folded));
            }
        }
        self.db().with_conn(|conn| {
            ensure_food_exists(conn, food_id)?;
            if wanted.is_empty() {
                let elsewhere: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM food_names WHERE food_id = ?1 AND language <> ?2",
                        params![food_id, language],
                        |row| row.get(0),
                    )
                    .map_err(|e| OpError::internal(format!("cannot count Food names: {e}")))?;
                if elsewhere == 0 {
                    return Err(OpError::bad_request("a Food must keep at least one name"));
                }
            }

            let transaction = conn
                .unchecked_transaction()
                .map_err(|e| OpError::internal(format!("cannot begin: {e}")))?;
            conn.execute(
                "DELETE FROM food_names WHERE food_id = ?1 AND language = ?2",
                params![food_id, language],
            )
            .map_err(|e| OpError::internal(format!("cannot rename Food: {e}")))?;
            for (position, (name, folded)) in wanted.iter().enumerate() {
                conn.execute(
                    "INSERT INTO food_names (food_id, language, name, name_folded, position) \
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![food_id, language, name, folded, position as i64],
                )
                .map_err(|e| OpError::internal(format!("cannot name Food: {e}")))?;

                // Typing a name onto a Food another already answers to is the
                // one remaining way to make a duplicate name, and it leaves the
                // same trail as an arriving collision does (ADR 0022). The word
                // is not refused: a Food is anybody's to name, and the
                // duplicate is evidence for the Operator rather than an error
                // for the typist.
                for other in &foods_already_answering_to(conn, language, name, food_id)? {
                    record_merge_suggestion(
                        conn,
                        food_id,
                        other,
                        "name_typed_onto_another",
                        &[(language, name.as_str())],
                    )?;
                }
            }
            transaction
                .commit()
                .map_err(|e| OpError::internal(format!("cannot name Food: {e}")))?;

            food_summary(conn, food_id, person_id)
        })
    }

    /// Set or clear a Food's Cup Weight — the one figure that turns a volume
    /// of it into a weight. Kamosu ships none by default; anyone may correct
    /// or add one (GLOSSARY.md). `None` clears it back to "offers millilitres
    /// instead of grams".
    pub fn set_food_cup_weight(
        &self,
        person_id: &str,
        food_id: &str,
        cup_weight_grams: Option<f64>,
    ) -> Result<Value, OpError> {
        if cup_weight_grams.is_some_and(|grams| grams <= 0.0) {
            return Err(OpError::bad_request(
                "cup_weight_grams must be greater than zero",
            ));
        }
        self.db().with_conn(|conn| {
            ensure_food_exists(conn, food_id)?;
            conn.execute(
                "UPDATE foods SET cup_weight_grams = ?2 WHERE id = ?1",
                params![food_id, cup_weight_grams],
            )
            .map_err(|e| OpError::internal(format!("cannot set Cup Weight: {e}")))?;
            food_summary(conn, food_id, person_id)
        })
    }

    /// Every Merge Suggestion this instance holds, newest first: two Foods
    /// something said were probably one thing, and what said it.
    ///
    /// A worklist rather than a hunt (ADR 0022). Kamosu never scans the Food
    /// list looking for words that resemble each other — every row here was
    /// put there by a specific event that is recorded alongside it, and
    /// nothing acts on one automatically.
    pub fn list_merge_suggestions(&self, person_id: &str) -> Result<Vec<Value>, OpError> {
        self.db().with_conn(|conn| {
            let rows: Vec<(String, String, String, String, String)> = {
                let mut statement = conn
                    .prepare(
                        "SELECT food_a_id, food_b_id, reason, words, created_at \
                         FROM merge_suggestions ORDER BY created_at DESC, food_a_id, food_b_id",
                    )
                    .map_err(|e| {
                        OpError::internal(format!("cannot list Merge Suggestions: {e}"))
                    })?;
                statement
                    .query_map([], |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                        ))
                    })
                    .map_err(|e| OpError::internal(format!("cannot list Merge Suggestions: {e}")))?
                    .collect::<Result<_, _>>()
                    .map_err(|e| OpError::internal(format!("cannot list Merge Suggestions: {e}")))?
            };
            rows.into_iter()
                .map(|(food_a_id, food_b_id, reason, words, created_at)| {
                    Ok(json!({
                        "foods": [
                            food_summary(conn, &food_a_id, person_id)?,
                            food_summary(conn, &food_b_id, person_id)?,
                        ],
                        "reason": reason,
                        "words": serde_json::from_str::<Value>(&words).map_err(|e| {
                            OpError::internal(format!("cannot read a Suggestion's words: {e}"))
                        })?,
                        "created_at": created_at,
                    }))
                })
                .collect()
        })
    }

    /// What a Merge is about to do, in plain numbers, without doing any of it.
    ///
    /// This is the whole safety net: a Merge cannot be undone in v1 (ADR 0022),
    /// so the blast radius is stated first, by an Operation that writes
    /// nothing — and `merge_food` then *refuses* to act until the Operator
    /// says the `ingredient_lines` figure back. The saying is therefore
    /// binding rather than advisory: a Merge cannot be reached without having
    /// been told what it moves, and a figure that has gone stale between the
    /// looking and the doing stops the Merge instead of surprising it.
    pub fn preview_food_merge(
        &self,
        person_id: &str,
        survivor_food_id: &str,
        absorbed_food_id: &str,
    ) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let (survivor, absorbed) =
                ensure_mergeable(conn, survivor_food_id, absorbed_food_id, person_id)?;
            let moving = merge_blast_radius(conn, absorbed_food_id)?;
            Ok(json!({
                "survivor": survivor,
                "absorbed": absorbed,
                "ingredient_lines": moving.ingredient_lines,
                "readings": moving.readings,
                "cup_weight_conflict": cup_weight_conflict(conn, survivor_food_id, absorbed_food_id)?
                    .is_some(),
                "survivor_cup_weight_grams": cup_weight_used(conn, survivor_food_id)?,
                "absorbed_cup_weight_grams": cup_weight_used(conn, absorbed_food_id)?,
            }))
        })
    }

    /// Join two Foods into one — the Operator's, and no one else's (ADR 0022).
    ///
    /// The survivor takes every name the absorbed Food had in a Language the
    /// survivor has none for, every Reading that pointed at the absorbed Food
    /// points at the survivor instead, and every Merge Suggestion naming
    /// either is cleared: the question they asked has now been answered.
    ///
    /// `ingredient_lines` is the figure `preview_food_merge` announced, said
    /// back. It must match what the Merge is about to move or the Merge is
    /// refused — which is what makes the saying the safety net GLOSSARY.md
    /// calls it rather than a number nobody had to read.
    ///
    /// Where the two disagree about Cup Weight, `cup_weight_grams` says which
    /// **of the two** figures survives; omitting it on a disagreement is
    /// refused rather than guessed at, and a third figure is refused too — a
    /// Merge settles a disagreement, it does not set a Cup Weight. Where only
    /// one of them knows one, that figure is the answer and nothing needs
    /// saying.
    ///
    /// **There is no un-merge in v1** and nothing here pretends otherwise.
    pub fn merge_food(
        &self,
        person_id: &str,
        survivor_food_id: &str,
        absorbed_food_id: &str,
        ingredient_lines: i64,
        cup_weight_grams: Option<f64>,
    ) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            ensure_mergeable(conn, survivor_food_id, absorbed_food_id, person_id)?;

            // Counted before anything moves, so what is reported is what the
            // preview would have said rather than what is left afterwards.
            let moving = merge_blast_radius(conn, absorbed_food_id)?;
            if ingredient_lines != moving.ingredient_lines {
                return Err(OpError::bad_request(format!(
                    "this Merge moves {} Ingredient Lines, not {ingredient_lines}: \
                     read preview_food_merge again before merging",
                    moving.ingredient_lines
                )));
            }

            let surviving_cup_weight = match (
                cup_weight_grams,
                cup_weight_conflict(conn, survivor_food_id, absorbed_food_id)?,
            ) {
                (Some(chosen), Some((survivor, absorbed))) => {
                    if chosen != survivor && chosen != absorbed {
                        return Err(OpError::bad_request(format!(
                            "cup_weight_grams must be one of the two figures in \
                             dispute, {survivor} or {absorbed}"
                        )));
                    }
                    Some(chosen)
                }
                (Some(_), None) => {
                    return Err(OpError::bad_request(
                        "these two Foods do not disagree about Cup Weight: \
                         a Merge settles a disagreement, it does not set one",
                    ));
                }
                (None, Some(_)) => {
                    return Err(OpError::bad_request(
                        "these two Foods disagree about Cup Weight: say which figure survives",
                    ));
                }
                (None, None) => cup_weight_used(conn, survivor_food_id)?
                    .or(cup_weight_used(conn, absorbed_food_id)?),
            };
            // A figure a person set on either Food stays one a person set.
            let set_by_a_person = [
                cup_weight_of(conn, survivor_food_id)?,
                cup_weight_of(conn, absorbed_food_id)?,
            ]
            .contains(&surviving_cup_weight);

            let carried = food_names_in_order(conn, absorbed_food_id)?;

            conn.execute(
                "UPDATE readings SET food_id = ?1 WHERE food_id = ?2",
                params![survivor_food_id, absorbed_food_id],
            )
            .map_err(|e| OpError::internal(format!("cannot move Readings: {e}")))?;

            // The absorbed Food's own rows go first, so the duplicate-name
            // check below finds only third Foods rather than the one going
            // away. Erasing it clears the Suggestions that named it in the
            // same breath.
            erase_food(conn, absorbed_food_id)?;
            // The survivor's own suggestions are answered too: whatever they
            // asked, the Operator has now said what these Foods are.
            conn.execute(
                "DELETE FROM merge_suggestions WHERE food_a_id = ?1 OR food_b_id = ?1",
                params![survivor_food_id],
            )
            .map_err(|e| OpError::internal(format!("cannot clear Merge Suggestions: {e}")))?;

            // Every word the absorbed Food answered to, the survivor now
            // answers to, after its own and even in a Language it already has
            // a name in (#179). Dropping one would leave the next line that
            // uses it minting the very Food this merge just cleared away.
            for (language, name) in carried {
                add_food_name(conn, survivor_food_id, &language, &name)?;

                // An adopted word may be one some *third* Food already answers
                // to, and a duplicate name leaves the same trail however it was
                // made (ADR 0022). Recorded after the survivor's own
                // suggestions are cleared, so answering this merge's question
                // does not swallow the one this adoption just raised.
                for other in foods_already_answering_to(conn, &language, &name, survivor_food_id)? {
                    record_merge_suggestion(
                        conn,
                        survivor_food_id,
                        &other,
                        "name_typed_onto_another",
                        &[(language.as_str(), name.as_str())],
                    )?;
                }
            }

            // The surviving figure is written on the survivor, unless the
            // joined names alone give it from the shipped table. Left to the
            // names, the first with a figure would decide, and the two Foods'
            // names together may hold two (#844).
            let stored = match surviving_cup_weight {
                Some(_) if set_by_a_person => surviving_cup_weight,
                Some(grams) if shipped_cup_weight_of(conn, survivor_food_id)? == Some(grams) => {
                    None
                }
                other => other,
            };
            conn.execute(
                "UPDATE foods SET cup_weight_grams = ?2 WHERE id = ?1",
                params![survivor_food_id, stored],
            )
            .map_err(|e| OpError::internal(format!("cannot set the surviving Cup Weight: {e}")))?;

            Ok(json!({
                "food": food_summary(conn, survivor_food_id, person_id)?,
                "ingredient_lines": moving.ingredient_lines,
                "readings": moving.readings,
            }))
        })
    }

    /// Delete a Food nothing points at — the Operator's, from the same screen
    /// merging happens on (ADR 0022).
    ///
    /// A Food something still points at is refused rather than cascaded:
    /// deleting a recipe must never quietly discard the fact that a cup of
    /// this flour is 125 g. A Food nothing points at is *kept* by Kamosu on
    /// its own — this Operation is the deliberate act, never a sweep.
    ///
    /// "Points at" means a Reading some Branch still holds
    /// ([`REACHABLE_READING`]). Readings a deleted recipe or a collapsed save
    /// left behind are deleted here with the Food, since nobody can see them
    /// and the foreign key would refuse the Food's row while they stood.
    pub fn delete_food(&self, food_id: &str) -> Result<(), OpError> {
        self.db().with_conn(|conn| {
            ensure_food_exists(conn, food_id)?;
            let reading_count = reachable_reading_count(conn, food_id)?;
            if reading_count > 0 {
                let readings = if reading_count == 1 {
                    "1 Reading still points".to_string()
                } else {
                    format!("{reading_count} Readings still point")
                };
                return Err(OpError::bad_request(format!(
                    "{readings} at this Food: only one nothing points at may be deleted"
                )));
            }
            // One transaction, so a Food is never left standing with the
            // Readings that named it already gone.
            let transaction = conn
                .unchecked_transaction()
                .map_err(|e| OpError::internal(format!("cannot begin: {e}")))?;
            conn.execute("DELETE FROM readings WHERE food_id = ?1", params![food_id])
                .map_err(|e| {
                    OpError::internal(format!("cannot clear a Food's unreachable Readings: {e}"))
                })?;
            erase_food(conn, food_id)?;
            transaction
                .commit()
                .map_err(|e| OpError::internal(format!("cannot delete Food: {e}")))?;
            Ok(())
        })
    }
}

/// **Migration 79's Rust half** (#844), in two parts.
///
/// First, a Food whose lines read a shipped Cup Weight that the new fixed
/// order of its names would change keeps the figure it read: the order used
/// to be the table's own, by each name's folded spelling, and is now the
/// order the Food holds its names in. No amount moves on upgrading.
///
/// Then every Food a recipe in Unknown Language made, which holds its words
/// in `unknown` and so shows no reader a name, is given one. Where a Food
/// answers to one of its words in a real Language, it is folded into that
/// Food (the busiest, where several do), as a line read today would be.
/// Where the two disagree about the Cup Weight their lines use, the fold
/// would change an amount, so its words move to a real Language instead and
/// a Merge Suggestion leaves the join to the Operator. A Food nothing answers
/// to keeps its words, in the Language [`naming_language`] gives a Version
/// that reads it. A Food that has a name in a real Language besides is never
/// folded: joining two named Foods is the Operator's (ADR 0022).
pub(crate) fn name_the_nameless_foods(conn: &Connection) -> Result<(), String> {
    keep_the_cup_weights_lines_read(conn)
        .and_then(|()| give_nameless_foods_a_name(conn))
        .map_err(|e| format!("cannot name the nameless Foods: {e}"))
}

fn keep_the_cup_weights_lines_read(conn: &Connection) -> Result<(), OpError> {
    let fail = |e: rusqlite::Error| OpError::internal(format!("cannot read Food names: {e}"));
    let foods: Vec<(String, String)> = conn
        .prepare(
            "SELECT foods.id, group_concat(food_names.name, char(31) \
                    ORDER BY food_names.language, food_names.name_folded) \
               FROM foods JOIN food_names ON food_names.food_id = foods.id \
              WHERE foods.cup_weight_grams IS NULL GROUP BY foods.id",
        )
        .map_err(fail)?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    for (food_id, names) in foods {
        let read = units::shipped_cup_weight(names.split('\u{1f}'));
        if read.is_some() && read != shipped_cup_weight_of(conn, &food_id)? {
            conn.execute(
                "UPDATE foods SET cup_weight_grams = ?2 WHERE id = ?1",
                params![food_id, read],
            )
            .map_err(|e| OpError::internal(format!("cannot keep a Cup Weight: {e}")))?;
        }
    }
    Ok(())
}

fn give_nameless_foods_a_name(conn: &Connection) -> Result<(), OpError> {
    let fail = |e: rusqlite::Error| OpError::internal(format!("cannot read Food names: {e}"));
    let nameless: Vec<String> = conn
        .prepare(
            "SELECT DISTINCT food_names.food_id FROM food_names JOIN foods ON foods.id = food_names.food_id \
              WHERE food_names.language = ?1 ORDER BY foods.created_at, foods.id",
        )
        .map_err(fail)?
        .query_map(params![crate::language::UNKNOWN], |row| row.get(0))
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    for food_id in nameless {
        let held = food_names_in_order(conn, &food_id)?;
        let words: Vec<&str> = held
            .iter()
            .filter(|(language, _)| crate::language::is_stated_unknown(language))
            .map(|(_, word)| word.as_str())
            .collect();
        let named_elsewhere = words.len() < held.len();
        let hits: Vec<String> = foods_answering_any_of(conn, &words)?
            .into_iter()
            .filter(|hit| *hit != food_id)
            .collect();
        let answering = if hits.is_empty() {
            None
        } else {
            Some(busiest_food_among(
                conn,
                &hits,
                None,
                LEGACY_REACHABLE_READING,
            )?)
        };

        let read_in: Option<String> = conn
            .query_row(
                "SELECT readings.version_id FROM readings \
                   JOIN branch_versions ON branch_versions.version_id = readings.version_id \
                  WHERE readings.food_id = ?1 \
                  ORDER BY branch_versions.created_at DESC, branch_versions.branch_id LIMIT 1",
                params![food_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(fail)?;
        let language = match &read_in {
            Some(version_id) => naming_language(conn, crate::language::UNKNOWN, version_id, None),
            None => NAMED_IN_WITH_NOBODY_TO_ASK.to_string(),
        };

        if let Some(into) = &answering
            && !named_elsewhere
            && cup_weight_conflict_among(conn, into, &food_id, LEGACY_REACHABLE_READING)?.is_none()
        {
            let surviving = cup_weight_used_among(conn, into, LEGACY_REACHABLE_READING)?.or(
                cup_weight_used_among(conn, &food_id, LEGACY_REACHABLE_READING)?,
            );
            conn.execute(
                "UPDATE readings SET food_id = ?1 WHERE food_id = ?2",
                params![into, food_id],
            )
            .map_err(|e| OpError::internal(format!("cannot move Readings: {e}")))?;
            // A word of its own the other Food does not answer to is kept, so
            // the next line naming it finds this Food rather than making one.
            for word in &words {
                if !foods_answering_in_any_language(conn, word)?.contains(into) {
                    add_food_name(conn, into, &language, word)?;
                }
            }
            erase_food(conn, &food_id)?;
            if cup_weight_used_among(conn, into, LEGACY_REACHABLE_READING)? != surviving {
                conn.execute(
                    "UPDATE foods SET cup_weight_grams = ?2 WHERE id = ?1",
                    params![into, surviving],
                )
                .map_err(|e| OpError::internal(format!("cannot set a Cup Weight: {e}")))?;
            }
            continue;
        }

        conn.execute(
            "DELETE FROM food_names WHERE food_id = ?1 AND language = ?2",
            params![food_id, crate::language::UNKNOWN],
        )
        .map_err(|e| OpError::internal(format!("cannot rename a Food: {e}")))?;
        for word in &words {
            add_food_name(conn, &food_id, &language, word)?;
            for other in foods_already_answering_to(conn, &language, word, &food_id)? {
                record_merge_suggestion(
                    conn,
                    &food_id,
                    &other,
                    "name_typed_onto_another",
                    &[(language.as_str(), *word)],
                )?;
            }
        }
        if let Some(into) = answering {
            let named: Vec<(&str, &str)> = words
                .iter()
                .map(|word| (language.as_str(), *word))
                .collect();
            record_merge_suggestion(conn, &food_id, &into, "name_typed_onto_another", &named)?;
        }
    }
    Ok(())
}

/// How much a Merge is about to move, in the two numbers that differ.
///
/// They differ because a Reading is carried forward onto each new Version of
/// its recipe (`carry_forward_readings`), so one flour line in a recipe edited
/// five times is **one** Ingredient Line and **five** Reading rows. Reporting
/// only the row count would tell an Operator a merge touches five lines when
/// one line moves on screen — an inflated safety net is a broken one.
struct MergeBlastRadius {
    /// The Ingredient Lines a cook can actually see move: Readings lying on a
    /// Branch's head Version, which is the recipe as it stands today.
    ingredient_lines: i64,
    /// Every Reading row that changes hands, the head Versions' and the past
    /// Versions' alike. Rows no Branch holds move too but are not counted:
    /// they are on no recipe anybody can open (#162).
    readings: i64,
}

/// Count what a Merge would move, touching nothing.
fn merge_blast_radius(
    conn: &Connection,
    absorbed_food_id: &str,
) -> Result<MergeBlastRadius, OpError> {
    let ingredient_lines: i64 = conn
        .query_row(
            // Each recipe's newest lines as it reads them: its own
            // correction, or the shared Reading of a line it did not correct
            // (#849).
            "SELECT COUNT(*) FROM readings \
               JOIN branches ON branches.head_version_id = readings.version_id \
                 AND (readings.branch_id = branches.id \
                   OR (readings.branch_id = '' AND branches.language = readings.language \
                       AND NOT EXISTS (SELECT 1 FROM readings AS own \
                                        WHERE own.version_id = readings.version_id \
                                          AND own.branch_id = branches.id \
                                          AND own.line_index = readings.line_index))) \
              WHERE readings.food_id = ?1",
            params![absorbed_food_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot count the lines a Merge moves: {e}")))?;
    Ok(MergeBlastRadius {
        ingredient_lines,
        readings: reachable_reading_count(conn, absorbed_food_id)?,
    })
}

/// A Reading on a Version some Branch still holds, as its head or in its
/// history — a condition on a query whose `readings` table is unaliased.
///
/// A Version outlives every Branch that held it (ADR 0004), and so do its
/// Readings: a deleted recipe leaves them, and so does a save the collapse
/// window replaced. No Door reaches those, so they must not keep a Food alive
/// (#162, the choice of 27 September 2026). Every count of a Food's
/// Readings asks this same question, or the Foods screen would offer to
/// delete a Food `delete_food` refuses, or the reverse.
const LEGACY_REACHABLE_READING: &str =
    "EXISTS (SELECT 1 FROM branch_versions WHERE branch_versions.version_id = readings.version_id)";

const REACHABLE_READING: &str = "EXISTS (SELECT 1 FROM branch_versions \
                                   JOIN branches ON branches.id = branch_versions.branch_id \
                                   WHERE branch_versions.version_id = readings.version_id \
                                     AND (readings.branch_id = branches.id \
                                       OR (readings.branch_id = '' \
                                         AND (COALESCE(branch_versions.language, branches.language) = readings.language \
                                           OR (branches.head_version_id = readings.version_id AND branches.language = readings.language)) \
                                         AND NOT EXISTS (SELECT 1 FROM readings AS own \
                                                          WHERE own.version_id = readings.version_id \
                                                            AND own.branch_id = branches.id \
                                                            AND own.line_index = readings.line_index))))";

/// **The Readings one recipe reads a Version by** (#849), as a SQL table
/// expression over the three placeholders naming the Version, the Language
/// it is read in and the Branch reading it.
///
/// Kamosu's own Reading of a line comes from its words, so every recipe
/// holding the Version shares it: those rows name no Branch. A correction by
/// hand is a person's, and belongs to the recipe it was made on and the
/// recipes its corrector could see: those rows name their Branch, and stand
/// in every Language, as a correction kept across a change of Language does
/// (#848). A recipe's own correction takes the place of the shared Reading of
/// its line. One that says nothing at all is a Reading taken away by hand,
/// and leaves the line unread. A Branch of `''` reads the shared rows alone.
pub(super) fn readings_read_by(version: &str, language: &str, branch: &str) -> String {
    format!(
        "(SELECT * FROM readings WHERE version_id = {version} AND language = {language} AND branch_id = '' \
            AND line_index NOT IN (SELECT line_index FROM readings \
                                    WHERE version_id = {version} AND branch_id = {branch} AND branch_id <> '') \
          UNION ALL \
          SELECT * FROM readings WHERE version_id = {version} AND branch_id = {branch} AND branch_id <> '' \
            AND (amount IS NOT NULL OR unit IS NOT NULL OR target IS NOT NULL OR lineage_id IS NOT NULL))"
    )
}

/// How many Readings some Branch still holds point at a Food.
fn reachable_reading_count(conn: &Connection, food_id: &str) -> Result<i64, OpError> {
    conn.query_row(
        &format!("SELECT COUNT(*) FROM readings WHERE food_id = ?1 AND {REACHABLE_READING}"),
        params![food_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot count a Food's Readings: {e}")))
}

/// Delete a Food and everything held about it — its names, and the Merge
/// Suggestions that named it, which without it are dangling rows rather than
/// evidence. Shared by `merge_food` and `delete_food`, the only two ways a
/// Food ever goes.
fn erase_food(conn: &Connection, food_id: &str) -> Result<(), OpError> {
    for statement in [
        "DELETE FROM merge_suggestions WHERE food_a_id = ?1 OR food_b_id = ?1",
        "DELETE FROM food_names WHERE food_id = ?1",
        "DELETE FROM foods WHERE id = ?1",
    ] {
        conn.execute(statement, params![food_id])
            .map_err(|e| OpError::internal(format!("cannot delete Food: {e}")))?;
    }
    Ok(())
}

/// Every other Food already answering to this word in this Language — the
/// duplicate-name check ADR 0022 wants run wherever a name lands on a Food.
fn foods_already_answering_to(
    conn: &Connection,
    language: &str,
    name: &str,
    other_than: &str,
) -> Result<Vec<String>, OpError> {
    let mut statement = conn
        .prepare(
            "SELECT food_id FROM food_names \
             WHERE language = ?1 AND name_folded = ?2 AND food_id <> ?3",
        )
        .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
    let found = statement
        .query_map(
            params![language, food_key(language, name), other_than],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
    Ok(found)
}

/// A Food's Cup Weight, or `None` when it has never been told one.
fn cup_weight_of(conn: &Connection, food_id: &str) -> Result<Option<f64>, OpError> {
    conn.query_row(
        "SELECT cup_weight_grams FROM foods WHERE id = ?1",
        params![food_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read a Food's Cup Weight: {e}")))
}

/// **The Cup Weight a Food's lines use** (#844): the figure a person set on
/// it, and otherwise Kamosu's shipped figure for the first of its names that
/// has one, in the order [`readings_to_measure`] reads them, and otherwise
/// the shipped figure of the word its lines name.
fn cup_weight_used(conn: &Connection, food_id: &str) -> Result<Option<f64>, OpError> {
    cup_weight_used_among(conn, food_id, REACHABLE_READING)
}

fn cup_weight_used_among(
    conn: &Connection,
    food_id: &str,
    reachable: &str,
) -> Result<Option<f64>, OpError> {
    if let Some(grams) = cup_weight_of(conn, food_id)? {
        return Ok(Some(grams));
    }
    if let Some(grams) = shipped_cup_weight_of(conn, food_id)? {
        return Ok(Some(grams));
    }
    // Where its names give none, a line reads the figure of its own word,
    // which a renamed Food's lines still hold.
    let fail = |e: rusqlite::Error| OpError::internal(format!("cannot read a Food's lines: {e}"));
    let targets: Vec<String> = conn
        .prepare(&format!(
            "SELECT DISTINCT target FROM readings \
              WHERE food_id = ?1 AND target IS NOT NULL AND {reachable} ORDER BY target"
        ))
        .map_err(fail)?
        .query_map(params![food_id], |row| row.get(0))
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    Ok(units::shipped_cup_weight(
        targets.iter().map(String::as_str),
    ))
}

/// The shipped figure a Food's names give, the first name with one deciding,
/// in the fixed order [`NAMES_IN_ORDER`] gives.
fn shipped_cup_weight_of(conn: &Connection, food_id: &str) -> Result<Option<f64>, OpError> {
    let names: Option<String> = conn
        .query_row(
            &format!("SELECT {NAMES_IN_ORDER} FROM food_names WHERE food_id = ?1"),
            params![food_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read a Food's names: {e}")))?;
    Ok(units::shipped_cup_weight(
        names.as_deref().unwrap_or_default().split('\u{1f}'),
    ))
}

/// A Food's names joined by char(31), the ASCII unit separator, in one fixed
/// order: by Language, then as the Food holds them. Which shipped Cup Weight
/// a Food takes hangs on the order where two names have different ones, so
/// it is never the order SQLite happens to return rows in (#844). A control
/// character, so no name a cook could type contains one.
const NAMES_IN_ORDER: &str = "group_concat(food_names.name, char(31) \
                              ORDER BY food_names.language, food_names.position)";

/// The two figures, when the two Foods' lines use different ones, shipped
/// figures included (#844). It is the one case where a Merge has a question
/// only the Operator can answer.
fn cup_weight_conflict(
    conn: &Connection,
    survivor_food_id: &str,
    absorbed_food_id: &str,
) -> Result<Option<(f64, f64)>, OpError> {
    cup_weight_conflict_among(conn, survivor_food_id, absorbed_food_id, REACHABLE_READING)
}

fn cup_weight_conflict_among(
    conn: &Connection,
    survivor_food_id: &str,
    absorbed_food_id: &str,
    reachable: &str,
) -> Result<Option<(f64, f64)>, OpError> {
    Ok(
        match (
            cup_weight_used_among(conn, survivor_food_id, reachable)?,
            cup_weight_used_among(conn, absorbed_food_id, reachable)?,
        ) {
            (Some(survivor), Some(absorbed)) if survivor != absorbed => Some((survivor, absorbed)),
            _ => None,
        },
    )
}

/// Both Foods exist and are two rather than one — the checks a Merge and its
/// preview share. Answers them as a reader sees them, which is what both
/// report back.
fn ensure_mergeable(
    conn: &Connection,
    survivor_food_id: &str,
    absorbed_food_id: &str,
    viewer_person_id: &str,
) -> Result<(Value, Value), OpError> {
    if survivor_food_id == absorbed_food_id {
        return Err(OpError::bad_request("a Food cannot be merged into itself"));
    }
    ensure_food_exists(conn, survivor_food_id)?;
    ensure_food_exists(conn, absorbed_food_id)?;
    Ok((
        food_summary(conn, survivor_food_id, viewer_person_id)?,
        food_summary(conn, absorbed_food_id, viewer_person_id)?,
    ))
}

/// Record that two Foods are probably one thing, with the words that said so.
///
/// Evidence, never an instruction (ADR 0022): writing one merges nothing. The
/// pair is stored smaller-id-first, so recording it twice in either order
/// makes one row rather than two.
///
/// Where a pair already has a note, the **stronger** testimony wins.
/// `arrived_as_one` is somebody on another server saying plainly that these
/// words are one Food — ADR 0022 calls a collision "the only trustworthy
/// signal in the whole design" — while a duplicate typed on this instance is
/// merely a coincidence of spelling. So a collision overwrites a typed
/// duplicate, and nothing overwrites a collision.
fn record_merge_suggestion(
    conn: &Connection,
    one_food_id: &str,
    other_food_id: &str,
    reason: &str,
    words: &[(&str, &str)],
) -> Result<(), OpError> {
    if one_food_id == other_food_id {
        return Ok(());
    }
    let (food_a_id, food_b_id) = if one_food_id < other_food_id {
        (one_food_id, other_food_id)
    } else {
        (other_food_id, one_food_id)
    };
    let words = Value::Array(
        words
            .iter()
            .map(|(language, name)| json!({ "language": language, "name": name }))
            .collect(),
    );
    conn.execute(
        "INSERT INTO merge_suggestions (food_a_id, food_b_id, reason, words) \
         VALUES (?1, ?2, ?3, ?4) \
         ON CONFLICT(food_a_id, food_b_id) DO UPDATE SET \
            reason = excluded.reason, words = excluded.words, \
            created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') \
          WHERE merge_suggestions.reason <> 'arrived_as_one' \
            AND excluded.reason = 'arrived_as_one'",
        params![food_a_id, food_b_id, reason, words.to_string()],
    )
    .map_err(|e| OpError::internal(format!("cannot record a Merge Suggestion: {e}")))?;
    Ok(())
}

/// One Version a re-read walks, and the Branches that hold it (#166).
struct HeldVersion {
    version_id: String,
    language: String,
    held_by: Vec<String>,
    head_of: Vec<String>,
}

/// **The recipes a correction to a Version on `branch_id` lands on** (#849):
/// that one, and every other recipe holding the Version, as its head or in
/// its history, in a Cookbook the corrector sees. An agent's Job reaches its
/// own recipe alone, as it reaches nothing else.
pub(super) fn recipes_a_correction_reaches(
    conn: &Connection,
    caller: &Caller,
    branch_id: &str,
    version_id: &str,
) -> Result<Vec<String>, OpError> {
    let mut reached = vec![branch_id.to_string()];
    if caller.job_id.is_some() {
        return Ok(reached);
    }
    let fail =
        |e: rusqlite::Error| OpError::internal(format!("cannot read who holds a Version: {e}"));
    let others: Vec<String> = conn
        .prepare(&format!(
            "SELECT id FROM branches \
              WHERE (head_version_id = ?1 \
                     OR EXISTS (SELECT 1 FROM branch_versions \
                                 WHERE branch_versions.branch_id = branches.id \
                                   AND branch_versions.version_id = ?1)) \
                AND {} ORDER BY id",
            visible_to("branches", "?2")
        ))
        .map_err(fail)?
        .query_map(params![version_id, caller.person_id], |row| row.get(0))
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    for other in others {
        if !reached.contains(&other) {
            reached.push(other);
        }
    }
    Ok(reached)
}

/// Record that a Version has Readings in this Language, even when every
/// line is unread. A cleared Reading stays cleared when the Language changes.
pub(super) fn mark_reading_language(
    conn: &Connection,
    version_id: &str,
    language: &str,
) -> Result<bool, OpError> {
    conn.execute(
        "INSERT OR IGNORE INTO reading_languages (version_id, language) VALUES (?1, ?2)",
        params![version_id, language],
    )
    .map(|inserted| inserted > 0)
    .map_err(|e| OpError::internal(format!("cannot record Reading Language: {e}")))
}

/// Read a Version in a new Language, copying the existing Readings first so
/// unchanged interpretations, corrections and intentionally unread lines survive.
/// Each Language has its own rows, even when Branches share the Version.
pub(super) fn read_again_in_language(
    conn: &Connection,
    version_id: &str,
    old_language: &str,
    new_language: &str,
) -> Result<(), OpError> {
    if old_language == new_language {
        return Ok(());
    }
    // The caller holds the database lock. Use a SQL savepoint because Bundle
    // imports may already be inside a transaction.
    conn.execute_batch("SAVEPOINT reading_language")
        .map_err(|e| OpError::internal(format!("cannot start reading Language: {e}")))?;
    let result = (|| {
        if !mark_reading_language(conn, version_id, new_language)? {
            return Ok(());
        }
        conn.execute(
            "INSERT INTO readings (version_id, language, line_index, amount, unit, target, food_id, lineage_id, by_hand) \
             SELECT version_id, ?3, line_index, amount, unit, target, food_id, lineage_id, by_hand \
               FROM readings WHERE version_id = ?1 AND language = ?2",
            params![version_id, old_language, new_language],
        )
        .map_err(|e| OpError::internal(format!("cannot carry Readings into a Language: {e}")))?;
        let version = HeldVersion {
            version_id: version_id.to_string(),
            language: new_language.to_string(),
            held_by: Vec::new(),
            head_of: Vec::new(),
        };
        let differs = |text: &str, before: Option<&crate::reading::Reading>| {
            before.is_some()
                && crate::reading::read_line(text, old_language)
                    != crate::reading::read_line(text, new_language)
        };
        reread_version(conn, &version, &differs).map(|_| ())
    })();
    if result.is_err() {
        conn.execute_batch("ROLLBACK TO reading_language")
            .map_err(|e| OpError::internal(format!("cannot roll back Reading Language: {e}")))?;
    }
    conn.execute_batch("RELEASE reading_language")
        .map_err(|e| OpError::internal(format!("cannot finish reading Language: {e}")))?;
    result
}

/// Migration 80: the previous store did not say which Language read a line.
/// Correct only automatic Readings that could differ between Languages.
pub(crate) fn repair_reading_languages(conn: &Connection) -> Result<(), String> {
    // Reading a line again speaks of the recipe a Reading belongs to, which
    // migration 82 adds (#849). Here every Reading is still the Version's, so
    // the column says so for each row until then.
    let has_branch: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('readings') WHERE name = 'branch_id')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !has_branch {
        conn.execute_batch("ALTER TABLE readings ADD COLUMN branch_id TEXT NOT NULL DEFAULT ''")
            .map_err(|e| e.to_string())?;
    }
    let versions = conn
        .prepare("SELECT version_id, language FROM reading_languages WHERE EXISTS (SELECT 1 FROM branch_versions WHERE branch_versions.version_id = reading_languages.version_id)")
        .and_then(|mut statement| {
            statement
                .query_map([], |row| {
                    Ok(HeldVersion {
                        version_id: row.get(0)?,
                        language: row.get(1)?,
                        held_by: Vec::new(),
                        head_of: Vec::new(),
                    })
                })?
                .collect::<Result<Vec<_>, _>>()
        })
        .map_err(|e| e.to_string())?;
    for version in versions {
        let differs = |text: &str, before: Option<&crate::reading::Reading>| {
            let Some(before) = before else {
                return false;
            };
            let reading = crate::reading::read_line(text, &version.language);
            // Old Bundles did not identify manual Readings. Only replace a
            // value that matches a known automatic interpretation in another
            // Language, leaving other stored interpretations untouched.
            reading.as_ref() != Some(before)
                && LANGUAGES
                    .iter()
                    .chain([&crate::language::UNKNOWN])
                    .any(|language| {
                        crate::reading::read_line(text, language).as_ref() == Some(before)
                    })
        };
        reread_version(conn, &version, &differs).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The lines of a Version some recipe reads Kamosu's Reading of in
/// `language`: every line but those each recipe holding the Version in that
/// Language corrected by hand (#849). A cooking of a deleted recipe is not
/// asked: reading a line for it alone would make again a Food its
/// correction let go, and it reads its recipe's correction anyway.
fn lines_somebody_reads(
    conn: &Connection,
    version_id: &str,
    language: &str,
    content: &Value,
) -> Result<HashSet<usize>, OpError> {
    let fail = |e: rusqlite::Error| OpError::internal(format!("cannot read corrections: {e}"));
    let corrected_everywhere: HashSet<usize> = conn
        .prepare(
            "SELECT DISTINCT line_index FROM readings AS own \
              WHERE own.version_id = ?1 AND own.branch_id <> '' \
                AND NOT EXISTS (SELECT 1 FROM branches \
                                 WHERE ((branches.head_version_id = ?1 AND branches.language = ?2) \
                                        OR EXISTS (SELECT 1 FROM branch_versions \
                                                    WHERE branch_versions.branch_id = branches.id \
                                                      AND branch_versions.version_id = ?1 \
                                                      AND COALESCE(branch_versions.language, branches.language) = ?2)) \
                                   AND NOT EXISTS (SELECT 1 FROM readings AS theirs \
                                                    WHERE theirs.version_id = ?1 \
                                                      AND theirs.branch_id = branches.id \
                                                      AND theirs.line_index = own.line_index))",
        )
        .map_err(fail)?
        .query_map(params![version_id, language], |row| row.get::<_, i64>(0))
        .map_err(fail)?
        .filter_map(|line| line.ok().and_then(|line| usize::try_from(line).ok()))
        .collect();
    let count = content["ingredients"].as_array().map_or(0, Vec::len);
    Ok((0..count)
        .filter(|line| !corrected_everywhere.contains(line))
        .collect())
}
/// What reading one Version's lines again did.
struct Reread {
    /// One entry per line whose Reading changed: its title, line and the
    /// Reading before and after, either of which may be none.
    changes: Vec<Value>,
    /// Lines left alone because a person set their Reading.
    kept_by_hand: u64,
    /// Every Food a changed line pointed at before, which may now be empty.
    let_go: Vec<String>,
}

/// Read one Version's Ingredient Lines again, all under one hold of the lock
/// so a correction cannot land between reading a row and replacing it.
/// `reads_again` says which lines may be read, from each line's text and
/// whether it has a Reading; the Operator's re-read reads every one.
fn reread_version(
    conn: &Connection,
    version: &HeldVersion,
    reads_again: &dyn Fn(&str, Option<&crate::reading::Reading>) -> bool,
) -> Result<Reread, OpError> {
    let fail = |e: rusqlite::Error| OpError::internal(format!("cannot read a line again: {e}"));
    let mut reread = Reread {
        changes: Vec::new(),
        kept_by_hand: 0,
        let_go: Vec::new(),
    };
    let content: Option<String> = conn
        .query_row(
            "SELECT content FROM versions WHERE id = ?1",
            params![version.version_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(fail)?;
    // One recipe whose content will not parse is one recipe left as it was,
    // never a failed Job (#71).
    let Some(content) = content.and_then(|c| serde_json::from_str::<Value>(&c).ok()) else {
        return Ok(reread);
    };
    // Migration 80 reads lines again before migration 82 makes the recipe
    // part of a Reading's key (#849), so the key is asked for here.
    let per_recipe: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('readings') \
              WHERE name = 'branch_id' AND pk > 0)",
            [],
            |row| row.get(0),
        )
        .map_err(fail)?;
    let shared = " AND branch_id = ''";
    let conflict = if per_recipe {
        "(version_id, language, branch_id, line_index)"
    } else {
        "(version_id, language, line_index)"
    };
    let no_lines = Vec::new();
    for (index, line) in content["ingredients"]
        .as_array()
        .unwrap_or(&no_lines)
        .iter()
        .enumerate()
    {
        if line["kind"] != "ingredient" {
            continue;
        }
        let Some(text) = line["text"].as_str() else {
            continue;
        };
        type Row = (
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            bool,
        );
        let held: Option<Row> = conn
            .query_row(
                &format!(
                    "SELECT amount, unit, target, lineage_id, food_id, by_hand FROM readings \
                      WHERE version_id = ?1 AND line_index = ?2 AND language = ?3{shared}"
                ),
                params![version.version_id, index as i64, version.language],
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
            .map_err(fail)?;
        let before = held
            .as_ref()
            .map(|(amount, unit, target, ..)| crate::reading::Reading {
                amount: amount.clone(),
                unit: unit.clone(),
                target: target.clone(),
            });
        if !reads_again(text, before.as_ref()) {
            continue;
        }
        // A line a person corrected keeps its correction on their recipes,
        // which stand in front of this shared row, so it is counted as kept
        // and the row is still read again for every other recipe (#166, #849).
        let corrected_on_a_recipe: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM readings \
                  WHERE version_id = ?1 AND line_index = ?2 AND branch_id <> '')",
                params![version.version_id, index as i64],
                |row| row.get(0),
            )
            .map_err(fail)?;
        if held
            .as_ref()
            .is_some_and(|(_, _, _, lineage_id, _, by_hand)| *by_hand || lineage_id.is_some())
        {
            reread.kept_by_hand += 1;
            continue;
        }
        if corrected_on_a_recipe {
            reread.kept_by_hand += 1;
        }
        let now = crate::reading::read_line(text, &version.language);
        if before == now {
            continue;
        }
        match &now {
            None => {
                conn.execute(
                    &format!(
                        "DELETE FROM readings WHERE version_id = ?1 AND line_index = ?2 AND language = ?3{shared}"
                    ),
                    params![version.version_id, index as i64, version.language],
                )
                .map_err(fail)?;
            }
            Some(now) => {
                // The word is resolved only for a line that changed: resolving
                // can create a Food (#178).
                let same_food = held.as_ref().and_then(|(_, _, target, _, food_id, _)| {
                    (target == &now.target)
                        .then_some(food_id.as_ref())
                        .flatten()
                        .cloned()
                });
                let food_id = if same_food.is_some() {
                    same_food
                } else {
                    now.target
                        .as_deref()
                        .map(|word| {
                            let named_in =
                                naming_language(conn, &version.language, &version.version_id, None);
                            resolve_line_word(conn, &version.language, &named_in, word, None)
                                .map(|(food_id, _)| food_id)
                        })
                        .transpose()?
                };
                conn.execute(
                    &format!(
                        "INSERT INTO readings (version_id, line_index, amount, unit, target, food_id, lineage_id, by_hand, language) \
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 0, ?7) \
                         ON CONFLICT {conflict} DO UPDATE SET \
                            amount = excluded.amount, unit = excluded.unit, target = excluded.target, \
                            food_id = excluded.food_id, lineage_id = NULL, by_hand = 0, \
                            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')"
                    ),
                    params![
                        version.version_id,
                        index as i64,
                        now.amount,
                        now.unit,
                        now.target,
                        food_id,
                        version.language
                    ],
                )
                .map_err(fail)?;
            }
        }
        if let Some((.., Some(food_id), _)) = held {
            reread.let_go.push(food_id);
        }
        let shown = |reading: Option<crate::reading::Reading>| {
            reading.map(|reading| json!({ "amount": reading.amount, "unit": reading.unit, "target": reading.target }))
        };
        reread.changes.push(json!({
            "title": content["title"],
            "line_index": index,
            "line": text,
            "before": shown(before),
            "after": shown(now),
        }));
    }
    Ok(reread)
}

/// **Read the Ingredient Lines of a Version that nothing has read yet** (#71),
/// laying a Reading over each line Kamosu can make sense of and leaving the
/// rest alone. Answers how many Readings it wrote.
///
/// `lines` names the ones it may touch, or every line when it is `None`.
/// A save passes the lines that actually changed, because a line nobody
/// edited must keep whatever it has — including nothing, where somebody
/// cleared its Reading on purpose. Regenerating that would silently discard a
/// correction, which ADR 0003 refuses in as many words.
///
/// A line that already carries a Reading is never overwritten here, whoever
/// wrote it, and its word is never resolved either: resolving can create a
/// Food, and a read line needs none (#178). The check comes first; the
/// `INSERT OR IGNORE` behind it is what a Reading would meet if it did not.
///
/// **This returns no error, and that is the point** (#71): reading a line may
/// never fail a save, an import or a recipe. A line Kamosu cannot read is not
/// an error, and neither is a whole recipe of them — so a Food that will not
/// resolve, or a row the database refuses, costs that one line its Reading and
/// nothing else. A signature that could fail would leave the promise resting
/// on every caller remembering to ignore it.
///
/// `start_translation` calls it too (#172). Its input is the translated
/// recipe, never the source's words, so its lines are read in the
/// Translation's own Language like any other first Version's. `renders`
/// names the source Version a Translation renders, and a line matched with
/// one of that Version's takes its Food ([`RenderedFoods`], #356).
///
/// It answers how many Readings it wrote and which Foods it created on the
/// way, so a save can name them to whoever saved (#358).
pub(super) fn read_unread_lines(
    conn: &Connection,
    version_id: &str,
    language: &str,
    content: &Value,
    lines: Option<&HashSet<usize>>,
    renders: Option<(&str, &str, &str)>,
    saver: Option<&str>,
) -> LinesRead {
    // Read once, and only for a recipe in Unknown Language: where its word
    // makes a Food, the Food is named in this Language (#844).
    let named_in = std::cell::OnceCell::new();
    let no_lines = Vec::new();
    let ingredients = content["ingredients"].as_array().unwrap_or(&no_lines);
    let rendered = renders.and_then(|source| RenderedFoods::of(conn, source, ingredients));
    let mut read = LinesRead::default();
    if let Err(error) = mark_reading_language(conn, version_id, language) {
        tracing::warn!(target: "kamosu::reading", %error, version_id, "a Version was left unread");
        return read;
    }
    for (index, line) in ingredients.iter().enumerate() {
        if lines.is_some_and(|allowed| !allowed.contains(&index)) {
            continue;
        }
        if line["kind"] != "ingredient" {
            continue;
        }
        let Some(text) = line["text"].as_str() else {
            continue;
        };
        // Before the word is resolved, not after: resolving can create a Food
        // (#178). A failed check leaves the line unread rather than risk one.
        let already_read = conn
            .prepare_cached(
                "SELECT 1 FROM readings WHERE version_id = ?1 AND line_index = ?2 AND language = ?3 AND branch_id = ''",
            )
            .and_then(|mut statement| statement.exists(params![version_id, index as i64, language]))
            .inspect_err(|error| {
                tracing::warn!(
                    target: "kamosu::reading",
                    %error, version_id, index,
                    "a line was left unread"
                )
            });
        if already_read.unwrap_or(true) {
            continue;
        }
        let Some(reading) = crate::reading::read_line(text, language) else {
            continue;
        };
        let taken = rendered
            .as_ref()
            .and_then(|rendered| rendered.food_for(index, &reading, language));
        let food_id = match reading
            .target
            .as_deref()
            .map(|word| match &taken {
                Some(food_id) => Ok::<_, OpError>(food_id.clone()),
                None => {
                    let named_in: &String =
                        named_in.get_or_init(|| naming_language(conn, language, version_id, saver));
                    let (food_id, created) =
                        resolve_line_word(conn, language, named_in, word, None)?;
                    if created {
                        read.foods_created.push(CreatedFood {
                            food_id: food_id.clone(),
                            name: word.to_string(),
                            language: named_in.clone(),
                            line_indexes: Vec::new(),
                        });
                    }
                    Ok(food_id)
                }
            })
            .transpose()
        {
            Ok(food_id) => food_id,
            // One unresolvable Food is one unread line, never a failed save.
            Err(_) => continue,
        };
        match conn.execute(
            "INSERT OR IGNORE INTO readings (version_id, line_index, amount, unit, target, food_id, language) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                version_id,
                index as i64,
                reading.amount,
                reading.unit,
                reading.target,
                food_id,
                language
            ],
        ) {
            Ok(inserted) => {
                read.written += inserted as u64;
                // A second line naming a word this save just created finds
                // that Food, and is one more line read as it.
                if let Some(created) = read
                    .foods_created
                    .iter_mut()
                    .find(|created| inserted > 0 && Some(&created.food_id) == food_id.as_ref())
                {
                    created.line_indexes.push(index);
                }
            }
            Err(error) => tracing::warn!(
                target: "kamosu::reading",
                %error, version_id, index,
                "a line was left unread"
            ),
        }
    }
    read
}

/// What [`read_unread_lines`] did: how many Readings it wrote, and the Foods
/// it created on the way, in the order it created them (#358).
#[derive(Default)]
pub(super) struct LinesRead {
    pub(super) written: u64,
    pub(super) foods_created: Vec<CreatedFood>,
}

/// A Food a save created: the word and Language it was created from, and the
/// lines of the saved Version whose Readings point at it (#358).
pub(super) struct CreatedFood {
    food_id: String,
    name: String,
    language: String,
    line_indexes: Vec<usize>,
}

/// The `foods_created` a save answers, from what reading its lines created.
pub(super) fn foods_created_json(foods: &[CreatedFood]) -> Value {
    foods
        .iter()
        .map(|food| {
            json!({
                "id": food.food_id,
                "name": food.name,
                "language": food.language,
                "line_indexes": food.line_indexes,
            })
        })
        .collect()
}

/// **The Food each line of a Translation may take from the source line it
/// renders** (#356), so a hand correction on the source crosses the Language
/// and a line finds the staple its source line found.
///
/// Lines carry no ids, and the Pairing a divergence reads goes by the words
/// (ADR 0019), which differ in every line of a Translation. So a line is
/// matched with the source line in its place, and only where that cannot
/// mislead (ADR 0050):
///
/// - both lists have the same shape, each section heading and each Ingredient
///   Line in the same place, or no line is matched at all;
/// - the two lines read the same amount and the same Unit: `2 tbsp` and
///   `2 c. à soupe` agree, `2 cups` and `250 g` do not. A line with no amount
///   has nothing to agree on, and a unit outside the closed set cannot be
///   known to be another, so both decline. A source line's Reading set by
///   hand with an amount is measured as it was set (#444).
///
/// Only the Food is taken. The Reading stays the line's own words, and no
/// Food learns a name from them, so a wrong match misreads one line and
/// nothing else in the library. A source line read as a Component, or read
/// as nothing, passes nothing on. Where a match declines, the line is read on
/// its own words like any other.
struct RenderedFoods {
    lines: Vec<Option<SourceLine>>,
    /// The Language the source is written in, whose words read its Units.
    language: String,
}

/// One source line as it is measured, and the Food its Reading points at.
struct SourceLine {
    read: crate::reading::Reading,
    food_id: String,
}

impl RenderedFoods {
    /// Each source line in the source's order, or nothing where the two lists
    /// are not the same shape.
    fn of(
        conn: &Connection,
        (source_version_id, source_language, source_branch): (&str, &str, &str),
        ingredients: &[Value],
    ) -> Option<Self> {
        let source = version_content(conn, source_version_id).ok()?;
        let source_lines = source["ingredients"].as_array()?;
        let same_shape = source_lines.len() == ingredients.len()
            && source_lines
                .iter()
                .zip(ingredients)
                .all(|(theirs, mine)| theirs["kind"] == mine["kind"]);
        if !same_shape {
            return None;
        }
        // The source is read in its own Language, which a Translation's is
        // not: `1,020 g` is a thousand grams only in English (#383).
        let foods = source_foods(conn, source_version_id, source_language, source_branch)
            .inspect_err(|error| {
                tracing::warn!(
                    target: "kamosu::reading",
                    %error, source_version_id,
                    "a Translation's lines were read without their source's Foods"
                )
            })
            .ok()?;
        Some(Self {
            lines: source_lines
                .iter()
                .enumerate()
                .map(|(index, line)| {
                    let food = foods.get(&(index as i64))?;
                    // A Reading a person set is the amount and Unit they
                    // meant, and `2 heads` corrected to two broccoli agrees
                    // with `2 têtes` (#444). Any other is the line read
                    // afresh, so both sides are written by the same reader.
                    let read = match &food.set_by_hand {
                        Some(set) => set.clone(),
                        None => crate::reading::read_line(line["text"].as_str()?, source_language)?,
                    };
                    Some(SourceLine {
                        read,
                        food_id: food.food_id.clone(),
                    })
                })
                .collect(),
            language: source_language.to_string(),
        })
    }

    /// The Food the line at `index`, read as `reading` in `language`, takes
    /// from the source line in its place, or nothing.
    fn food_for(
        &self,
        index: usize,
        reading: &crate::reading::Reading,
        language: &str,
    ) -> Option<String> {
        let source = self.lines.get(index)?.as_ref()?;
        same_measure((&source.read, &self.language), (reading, language))
            .then(|| source.food_id.clone())
    }
}

/// The Food a source line's Reading points at, and that Reading where a
/// person set it with an amount. One set with none corrected the Food and
/// says nothing of the measure, so its line is read afresh as before (#444).
struct SourceFood {
    food_id: String,
    set_by_hand: Option<crate::reading::Reading>,
}

/// The Food of each of a Version's lines that points at one, by line.
fn source_foods(
    conn: &Connection,
    version_id: &str,
    language: &str,
    branch_id: &str,
) -> Result<HashMap<i64, SourceFood>, rusqlite::Error> {
    conn.prepare_cached(&format!(
        "SELECT line_index, food_id, by_hand, amount, unit, target FROM {} AS readings \
          WHERE food_id IS NOT NULL AND lineage_id IS NULL",
        readings_read_by("?1", "?2", "?3")
    ))?
    .query_map(params![version_id, language, branch_id], |row| {
        let set_by_hand = row
            .get::<_, bool>(2)?
            .then(|| {
                Ok::<_, rusqlite::Error>(crate::reading::Reading {
                    amount: row.get(3)?,
                    unit: row.get(4)?,
                    target: row.get(5)?,
                })
            })
            .transpose()?
            .filter(|set| set.amount.is_some());
        Ok((
            row.get(0)?,
            SourceFood {
                food_id: row.get(1)?,
                set_by_hand,
            },
        ))
    })?
    .collect()
}

/// Whether two lines read the same amount of the same Unit, the test a
/// Translation's line meets before it takes its source line's Food (#356).
fn same_measure(
    (theirs, their_language): (&crate::reading::Reading, &str),
    (mine, my_language): (&crate::reading::Reading, &str),
) -> bool {
    use crate::units::{fold, parse_amount};
    use crate::words;
    let amount = match (theirs.amount.as_deref(), mine.amount.as_deref()) {
        (Some(theirs), Some(mine)) => match (parse_amount(theirs), parse_amount(mine)) {
            (Some(theirs), Some(mine)) => (theirs - mine).abs() < 1e-9,
            (None, None) => fold(theirs) == fold(mine),
            _ => false,
        },
        _ => false,
    };
    let unit = match (theirs.unit.as_deref(), mine.unit.as_deref()) {
        (None, None) => true,
        (Some(theirs), Some(mine)) => {
            matches!(
                (words::of(their_language).unit(theirs), words::of(my_language).unit(mine)),
                (Some(theirs), Some(mine)) if theirs.id == mine.id
            )
        }
        _ => false,
    };
    amount && unit
}

/// Every Reading recorded against one Version, laid out as one slot per
/// Ingredient Line — `null` wherever no Reading has been recorded, which is
/// an entirely ordinary and permanent state for a line (ADR 0002).
pub(super) fn readings_for_version(
    conn: &Connection,
    version_id: &str,
    language: &str,
    branch_id: &str,
    line_count: usize,
) -> Result<Vec<Value>, OpError> {
    let mut slots = vec![Value::Null; line_count];
    let mut statement = conn
        .prepare(&format!(
            "SELECT line_index, amount, unit, target, lineage_id FROM {} AS readings",
            readings_read_by("?1", "?2", "?3")
        ))
        .map_err(|e| OpError::internal(format!("cannot read Readings: {e}")))?;
    let rows = statement
        .query_map(params![version_id, language, branch_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })
        .map_err(|e| OpError::internal(format!("cannot read Readings: {e}")))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Readings: {e}")))?;
    for (line_index, amount, unit, target, lineage_id) in rows {
        if let Some(slot) = usize::try_from(line_index)
            .ok()
            .and_then(|index| slots.get_mut(index))
        {
            // A Reading's target is either a Food or a Lineage (ADR 0008), and
            // the two sit in the one slot rather than beside each other: a
            // Component is not a line carrying extra, it is a line pointing
            // somewhere else.
            *slot = json!({
                "amount": amount,
                "unit": unit,
                "target": target,
                "lineage_id": lineage_id,
            });
        }
    }
    Ok(slots)
}

/// **The one subordinate line under each Ingredient Line, and what each Step
/// carries beside its text**, worked out in the Core so both Doors get it and
/// an agent asked *how much flour in grams* answers correctly for free
/// (ADR 0016, ADR 0001).
///
/// One slot per line, in the same order, `null` wherever there is nothing to
/// say — which is the common case. A Step's slot is every conversion it
/// offers — its oven and each amount it writes — as `[{ written, measured }]`
/// in the order written (#150).
///
/// It is nothing where Kamosu read no quantity, where the quantity could not
/// be read, and where the line is already in this reader's measures at the
/// Yield they are reading, so a line would only repeat what is already above
/// it.
///
/// `scale` is how far the Yield being cooked is from the Yield as written; a
/// recipe being read rather than cooked is 1.0. Scaling and conversion are one
/// act and share this one slot, so the reader never has to work out which of
/// the two happened.
///
/// Nothing here is stored. Reading Measures is a preference: changing it makes
/// no Version and writes nothing (ADR 0016).
pub(super) fn measured_for_version(
    conn: &Connection,
    content: &Value,
    version_id: &str,
    written_in_language: &str,
    branch_id: &str,
    reader: &Reader,
    scale: f64,
) -> Result<Value, OpError> {
    let Reader { language, measures } = reader;
    let measures = *measures;

    let no_lines = Vec::new();
    let ingredient_lines = content["ingredients"].as_array().unwrap_or(&no_lines);
    let step_lines = content["steps"].as_array().unwrap_or(&no_lines);

    let readings = readings_to_measure(conn, version_id, written_in_language, branch_id)?;
    // What decides a bare `180°` in a Step, which could be either dial (#150).
    let written_in = units::written_in_words(
        crate::words::of(written_in_language),
        readings.iter().filter_map(|r| r.unit.as_deref()),
    );

    // The sizes of can the lines name, which a Step naming the can keeps at
    // any Yield as the line does (#708).
    let container_sizes: Vec<(String, String)> = readings
        .iter()
        .filter_map(|reading| {
            let line = ingredient_lines.get(usize::try_from(reading.line_index).ok()?)?;
            let text = line["text"].as_str()?;
            Some(units::container_sizes_in(
                text,
                &reading.written_in_language,
                reading.unit.as_deref(),
            ))
        })
        .flatten()
        .collect();

    // A Step's truth is its text, so everything here is an addition beside it
    // and never written into it (GLOSSARY.md, ADR 0016): the oven in the other
    // system, and each amount the Step writes, converted and scaled exactly as
    // an Ingredient Line is (#150). Each is placed straight after what it
    // converts, so they come in the order the text has them. A step already in
    // this reader's measures at this Yield gets nothing.
    let steps: Vec<Value> = step_lines
        .iter()
        .map(|line| {
            if line["kind"] != "step" {
                return Value::Null;
            }
            let Some(text) = line["text"].as_str() else {
                return Value::Null;
            };
            let ovens = units::step_temperature_in(
                written_in_language,
                text,
                measures,
                language,
                written_in,
            )
            .into_iter()
            .map(|oven| (oven.start, oven.written(text), oven.measured));
            // The Step is read in the Language it is written in, and the
            // additions worded in the reader's (#397).
            let amounts = crate::reading::amounts_in_step(text, written_in_language)
                .into_iter()
                .filter_map(|amount| {
                    let line = amount
                        .food
                        .as_deref()
                        .and_then(|food| line_named_first(&readings, food));
                    let cup_weight = match line {
                        Some(reading) => reading.cup_weight,
                        None => amount
                            .food
                            .as_deref()
                            .and_then(|food| unnamed_cup_weight(&readings, food)),
                    };
                    let a_cans_size =
                        units::opens_with_a_container(&text[amount.end..], written_in_language)
                            && container_sizes.iter().any(|(size, unit)| {
                                units::same_measure(
                                    written_in_language,
                                    (&amount.amount, &amount.unit),
                                    (size, unit),
                                )
                            });
                    // As on its line, a can's volume stays one (#735).
                    let cup_weight = cup_weight.filter(|_| !a_cans_size);
                    // Where the Step restates the amount in the reader's own
                    // system, that is the figure they are given (#698).
                    let step_restates = amount
                        .restated
                        .as_ref()
                        .filter(|restated| restated.is_readers_own(measures));
                    // Where it names the very amount of the line it uses, and
                    // the line restates that in the reader's own system, the
                    // line's figure is the one given, so the list and the
                    // Step agree (#705). As written, a Step restating it
                    // keeps its own.
                    let line_restates = line
                        .filter(|_| !amount.each && (scale != 1.0 || step_restates.is_none()))
                        .and_then(|reading| {
                            line_restating(
                                reading,
                                &amount,
                                ingredient_lines,
                                written_in_language,
                                measures,
                            )
                        });
                    // One piece's share is as much at any Yield (#698), and so
                    // is a can of a size the lines name (#708).
                    let scale = if amount.each || a_cans_size {
                        1.0
                    } else {
                        scale
                    };
                    let measured = match (&line_restates, step_restates) {
                        // The line's measure is said even where it is already
                        // the reader's own, since the Step's words do not say it.
                        (Some(restated), _) => units::measured_said_in(
                            written_in_language,
                            &restated.amount,
                            &restated.unit,
                            scale,
                            measures,
                            language,
                            cup_weight,
                        ),
                        (None, Some(restated)) => units::measured_line_in(
                            written_in_language,
                            Some(&restated.amount),
                            Some(&restated.unit),
                            scale,
                            measures,
                            language,
                            cup_weight,
                        ),
                        (None, None) => units::measured_line_in(
                            written_in_language,
                            Some(&amount.amount),
                            Some(&amount.unit),
                            scale,
                            measures,
                            language,
                            cup_weight,
                        ),
                    }?;
                    Some((amount.start, amount.written(text), measured))
                });
            let mut conversions: Vec<_> = ovens.chain(amounts).collect();
            if conversions.is_empty() {
                return Value::Null;
            }
            conversions.sort_by_key(|(start, _, _)| *start);
            conversions
                .into_iter()
                .map(|(_, written, measured)| json!({ "written": written, "measured": measured }))
                .collect()
        })
        .collect();

    let mut ingredients = vec![Value::Null; ingredient_lines.len()];
    for reading in &readings {
        if let Some(slot) = usize::try_from(reading.line_index)
            .ok()
            .and_then(|index| ingredients.get_mut(index))
        {
            let text = ingredient_lines
                .get(usize::try_from(reading.line_index).unwrap_or(usize::MAX))
                .and_then(|line| line["text"].as_str());
            *slot = reading.worded(reader, scale, text);
        }
    }

    let unscaled = not_scaled(
        ingredient_lines,
        &ingredients,
        |index| {
            readings
                .iter()
                .any(|reading| reading.line_index == index as i64 && reading.amount.is_some())
        },
        written_in_language,
        scale,
    );
    Ok(json!({ "ingredients": ingredients, "steps": steps, "not_scaled": unscaled }))
}

/// **Which Ingredient Lines say they were not scaled** at another Yield
/// (#680, #839): each with no scaled line that holds an amount, read or not.
/// A line Kamosu read an amount from that it could not scale is one, and so
/// is a line holding a number it could not read at all, in figures or in
/// words. A line with no number has nothing to scale and says nothing. At the
/// Yield as written no line says it.
pub(super) fn not_scaled(
    lines: &[Value],
    measured: &[Value],
    has_amount: impl Fn(usize) -> bool,
    written_in_language: &str,
    scale: f64,
) -> Vec<bool> {
    lines
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let text = line["text"].as_str().unwrap_or_default();
            scale != 1.0
                && line["kind"] == "ingredient"
                && measured.get(index).is_none_or(Value::is_null)
                && (has_amount(index) || crate::reading::holds_a_number(text, written_in_language))
        })
        .collect()
}

/// **The measure a Step's amount is given from its line** (#705): where the
/// Step names the very amount of the Ingredient Line it uses, `680g` of the
/// line `680g (5 3/4c) All-purpose flour`, and the line restates it in the
/// reader's own system, that restatement. Nothing otherwise.
fn line_restating(
    reading: &Measurable,
    amount: &crate::reading::StepAmount,
    ingredient_lines: &[Value],
    written_in_language: &str,
    measures: units::Measures,
) -> Option<units::Restated> {
    let (line_amount, line_unit) = (reading.amount.as_deref()?, reading.unit.as_deref()?);
    if !units::same_measure(
        written_in_language,
        (&amount.amount, &amount.unit),
        (line_amount, line_unit),
    ) {
        return None;
    }
    let text = ingredient_lines.get(usize::try_from(reading.line_index).ok()?)?["text"].as_str()?;
    units::readers_own_in_line(
        text,
        &reading.written_in_language,
        line_amount,
        line_unit,
        measures,
    )
}

/// The Reading a Step's amount is an amount of: the one named soonest in the
/// words after its Unit, so `1 cup panko, a pinch of salt` is panko and
/// `3 oz. freshly grated Parmesan` is Parmesan. Where two names start at the
/// same word the longer wins, so `all-purpose flour` beats `flour`.
///
/// It is the whole-word join [`named_at`] makes, asked where rather than
/// whether. A Step's `uses` joins more loosely (#184), and this does not.
fn line_named_first<'a>(readings: &'a [Measurable], food: &str) -> Option<&'a Measurable> {
    let food = folded_for_search(food);
    readings
        .iter()
        .filter_map(|reading| {
            let target = folded_for_search(reading.target.as_deref()?.trim());
            named_at(&food, &target).map(|at| ((at, std::cmp::Reverse(target.len())), reading))
        })
        .min_by_key(|(rank, _)| *rank)
        .map(|(_, reading)| reading)
}

/// **The Cup Weight of a Step's amount no line is named by** (#841): `1 cup
/// flour` beside the line `2 cups all-purpose flour`. The Cup Weight of the
/// line whose name ends in the words the Step names, as the list gives it, a
/// figure set on its Food included, and otherwise the shipped one of the Food
/// the Step names. Two such lines that disagree give no line's figure.
fn unnamed_cup_weight(readings: &[Measurable], food: &str) -> Option<f64> {
    let food = folded_for_search(food);
    let weights: Vec<f64> = readings
        .iter()
        .filter(|reading| {
            reading.target.as_deref().is_some_and(|target| {
                folded_for_search(target.trim())
                    .strip_suffix(food.as_str())
                    .is_some_and(|before| before.ends_with([' ', '-']))
            })
        })
        .filter_map(|reading| reading.cup_weight)
        .collect();
    match weights[..] {
        [first, ..] if weights.iter().all(|weight| *weight == first) => Some(first),
        _ => units::shipped_cup_weight([food.as_str()]),
    }
}

/// Every Reading on a Version that could carry a measurement, with the
/// effective Cup Weight of the Food it points at.
///
/// **Effective** is the whole point: the figure somebody set on the Food wins,
/// and the shipped staples table answers where nobody has (ADR 0016 — "an
/// override always beats the shipped figure"). The Food's own names are what
/// the shipped table is searched by, with the Reading's bare target word as a
/// fallback for a Reading that resolved to no Food at all.
pub(super) fn readings_to_measure(
    conn: &Connection,
    version_id: &str,
    language: &str,
    branch_id: &str,
) -> Result<Vec<Measurable>, OpError> {
    let mut statement = conn
        .prepare(&format!(
            "SELECT readings.line_index, readings.amount, readings.unit, readings.target, \
                    foods.cup_weight_grams, \
                    (SELECT {NAMES_IN_ORDER} FROM food_names \
                      WHERE food_names.food_id = readings.food_id), \
                    readings.food_id \
               FROM {} AS readings LEFT JOIN foods ON foods.id = readings.food_id",
            readings_read_by("?1", "?2", "?3")
        ))
        .map_err(|e| OpError::internal(format!("cannot read Readings to measure: {e}")))?;
    let rows = statement
        .query_map(params![version_id, language, branch_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<f64>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })
        .map_err(|e| OpError::internal(format!("cannot read Readings to measure: {e}")))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Readings to measure: {e}")))?;

    Ok(rows
        .into_iter()
        .map(
            |(line_index, amount, unit, target, override_weight, names, food_id)| {
                let cup_weight = override_weight.or_else(|| {
                    let names = names.unwrap_or_default();
                    units::shipped_cup_weight(
                        names
                            .split('\u{1f}')
                            .chain(target.as_deref())
                            .filter(|name| !name.is_empty()),
                    )
                });
                Measurable {
                    line_index,
                    amount,
                    unit,
                    target,
                    cup_weight,
                    written_in_language: language.to_string(),
                    food_id,
                }
            },
        )
        .collect())
}

/// How one Person reads: the Language they read in and the measures they
/// measure in, fetched once and carried. Both are wanted together everywhere a
/// subordinate line is worded, and a recipe has as many Versions as it has been
/// edited — reading the account row inside that loop would be two queries per
/// Version to answer a question about the reader, who does not change.
pub(super) struct Reader {
    pub(super) language: String,
    pub(super) measures: units::Measures,
}

impl Reader {
    pub(super) fn of(conn: &Connection, person_id: &str) -> Result<Self, OpError> {
        Ok(Self {
            language: reading_language_of(conn, person_id)?,
            measures: units::Measures::from_stored(&reading_measures_of(conn, person_id)?),
        })
    }
}

/// A held Version is read in its Branch's Language at the head, or the
/// Language of its latest occurrence in that Branch's history.
pub(super) fn version_language_on_branch(
    conn: &Connection,
    branch_id: &str,
    version_id: &str,
) -> Result<String, OpError> {
    version_language_if_held(conn, branch_id, version_id)?.ok_or_else(|| {
        OpError::internal(format!(
            "cannot read a Version's Language: {branch_id} does not hold {version_id}"
        ))
    })
}

/// [`version_language_on_branch`], or none where the Branch does not hold
/// the Version.
pub(super) fn version_language_if_held(
    conn: &Connection,
    branch_id: &str,
    version_id: &str,
) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT CASE WHEN branches.head_version_id = ?2 THEN branches.language
                 ELSE COALESCE(branch_versions.language, branches.language) END
           FROM branches JOIN branch_versions ON branches.id = branch_versions.branch_id
          WHERE branches.id = ?1 AND branch_versions.version_id = ?2
          ORDER BY branch_versions.sequence DESC LIMIT 1",
        params![branch_id, version_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read a Version's Language: {e}")))
}

/// One Reading that might carry a measurement, with the effective Cup Weight of
/// the Food it points at.
#[derive(Clone)]
pub(super) struct Measurable {
    pub(super) line_index: i64,
    pub(super) amount: Option<String>,
    pub(super) unit: Option<String>,
    /// What the Reading names. A Step's amount is joined to its Ingredient
    /// Line by it, and borrows that line's Cup Weight (#150).
    pub(super) target: Option<String>,
    pub(super) cup_weight: Option<f64>,
    /// The Language the line is written in, whose words say which Unit it
    /// names.
    pub(super) written_in_language: String,
    /// The Food this Reading points at, where it found one. Unused when a
    /// recipe is merely being read; a Shopping Row is built on it (#73), and
    /// it rides here rather than in a reader of its own so that a cup of flour
    /// cannot weigh one thing on a recipe page and another in a shop.
    pub(super) food_id: Option<String>,
}

impl Measurable {
    /// The one subordinate line this Reading produces for one reader, or null.
    ///
    /// At another Yield it is the whole line at the new amount, `text` with
    /// its figure scaled (#680), since the cooking screen leads with it. At the
    /// Yield as written it is the short conversion that sits beside the line.
    fn worded(&self, reader: &Reader, scale: f64, text: Option<&str>) -> Value {
        match text {
            // The same test `scaled_to` makes, so a screen told the amounts
            // are scaled is always handed the whole line.
            Some(text) if scale != 1.0 => units::scaled_line_in(
                text,
                &self.written_in_language,
                self.amount.as_deref(),
                self.unit.as_deref(),
                self.target.as_deref(),
                scale,
                reader.measures,
                &reader.language,
                self.cup_weight,
            ),
            Some(text) => units::measured_line_of(
                text,
                &self.written_in_language,
                self.amount.as_deref(),
                self.unit.as_deref(),
                scale,
                reader.measures,
                &reader.language,
                self.cup_weight,
            ),
            None => units::measured_line_in(
                &self.written_in_language,
                self.amount.as_deref(),
                self.unit.as_deref(),
                scale,
                reader.measures,
                &reader.language,
                self.cup_weight,
            ),
        }
        .map_or(Value::Null, Value::from)
    }
}

/// **A cooking's own Ingredient Lines, read and measured for its cook** (#713):
/// one slot per line of the As Cooked, in the shapes a Version's `readings`
/// and `measured.ingredients` have, and the Yield they were scaled to.
///
/// The cooking screen's editor holds the recipe's own amounts, so a line the
/// cook rewrote or added is scaled to the Yield being cooked exactly as the
/// recipe's lines are, and converted to the cook's measures with them.
///
/// **Nothing is stored.** An As Cooked has no Readings of its own (they arrive
/// at Promotion, see `set_as_cooked`), so each line is read here, on every
/// read, as `measured` itself is worked out. A line left word for word as the
/// Version cooked has it takes that line's stored Reading, or none where it
/// has none, so a Reading a person corrected or cleared stays so. Any other
/// line is read afresh; it takes
/// the Cup Weight of the Version's line naming the same Food, else the one
/// Kamosu ships. A line Kamosu cannot read has a null in both slots and stays
/// as written, as any line does.
pub(super) fn as_cooked_measured(
    conn: &Connection,
    cooked_from_version_id: &str,
    written_in_language: &str,
    cooked_on_branch: &str,
    as_cooked: &Value,
    reader: &Reader,
    cooking_yield: &Value,
) -> Result<AsCookedMeasured, OpError> {
    let cooked_from: Value = conn
        .query_row(
            "SELECT content FROM versions WHERE id = ?1",
            params![cooked_from_version_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read the Version cooked: {e}")))?
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null);
    let no_lines = Vec::new();
    let recipe_lines = cooked_from["ingredients"].as_array().unwrap_or(&no_lines);
    let stored = readings_to_measure(
        conn,
        cooked_from_version_id,
        written_in_language,
        cooked_on_branch,
    )?;
    let stored_slots = readings_for_version(
        conn,
        cooked_from_version_id,
        written_in_language,
        cooked_on_branch,
        recipe_lines.len(),
    )?;
    // Scaled against the Yield the Version cooked was written for, as its own
    // lines are in `get_recipe`.
    let scale = yield_scale(cooking_yield, &cooked_from["yield"]);

    let mut readings = Vec::new();
    let mut measured = Vec::new();
    let lines = as_cooked["ingredients"].as_array().unwrap_or(&no_lines);
    for line in lines {
        let text = line["text"]
            .as_str()
            .filter(|_| line["kind"] == "ingredient");
        let Some(text) = text else {
            readings.push(Value::Null);
            measured.push(Value::Null);
            continue;
        };
        let as_the_recipe_has_it = recipe_lines.iter().position(|recipe_line| {
            recipe_line["kind"] == "ingredient"
                && recipe_line["text"].as_str().map(str::trim) == Some(text.trim())
        });
        let (reading, measurable) = match as_the_recipe_has_it {
            Some(index) => {
                let kept = stored
                    .iter()
                    .find(|reading| usize::try_from(reading.line_index) == Ok(index));
                let Some(kept) = kept else {
                    readings.push(Value::Null);
                    measured.push(Value::Null);
                    continue;
                };
                (stored_slots[index].clone(), kept.clone())
            }
            None => {
                let Some(read) = crate::reading::read_line(text, written_in_language) else {
                    readings.push(Value::Null);
                    measured.push(Value::Null);
                    continue;
                };
                let same_food = |reading: &&Measurable| {
                    reading.target.as_deref().map(str::to_lowercase)
                        == read.target.as_deref().map(str::to_lowercase)
                };
                let cup_weight = stored
                    .iter()
                    .find(|reading| read.target.is_some() && same_food(reading))
                    .and_then(|reading| reading.cup_weight)
                    .or_else(|| units::shipped_cup_weight(read.target.as_deref()));
                (
                    json!({
                        "amount": read.amount,
                        "unit": read.unit,
                        "target": read.target,
                        "lineage_id": Value::Null,
                    }),
                    Measurable {
                        line_index: -1,
                        amount: read.amount,
                        unit: read.unit,
                        target: read.target,
                        cup_weight,
                        written_in_language: written_in_language.to_string(),
                        food_id: None,
                    },
                )
            }
        };
        measured.push(measurable.worded(reader, scale, Some(text)));
        readings.push(reading);
    }
    let unscaled = not_scaled(
        lines,
        &measured,
        |index| {
            readings
                .get(index)
                .is_some_and(|reading| reading["amount"].is_string())
        },
        written_in_language,
        scale,
    );
    Ok(AsCookedMeasured {
        readings,
        not_scaled: unscaled,
        ingredients: measured,
        // Said as a Version's `scaled_to` is, so a screen holding a Yield the
        // Core has not measured for yet can tell (#77).
        scaled_to: if scale == 1.0 {
            Value::Null
        } else {
            cooking_yield.clone()
        },
    })
}

/// What [`as_cooked_measured`] answers.
pub(super) struct AsCookedMeasured {
    pub(super) readings: Vec<Value>,
    pub(super) ingredients: Vec<Value>,
    /// Which lines say they were not scaled, as [`not_scaled`] decides.
    pub(super) not_scaled: Vec<bool>,
    pub(super) scaled_to: Value,
}

/// **How far the Yield being cooked is from the Yield as written**, or 1.0.
///
/// ADR 0016 says the subordinate line is "scaled to the Yield being cooked",
/// and the Yield being cooked is a fact held on this cook's own In Progress
/// Attempt — where the cooking screen (#61) will later set it, and where two
/// devices cooking one dish already read it from. Nothing is asked of the
/// reader and nothing is stored on the recipe: a cook who has told Kamosu she
/// is making eight instead of four simply finds the amounts doubled while that
/// cooking is open, and finds them as written again once it ends.
///
/// It is 1.0 for every recipe merely being read, and 1.0 whenever the two
/// Yields cannot honestly be compared: a Yield nobody wrote, an amount that is
/// not a number (`a dozen`), or two different nouns — four *servings* against
/// two *loaves* is not a ratio, and inventing one would put a wrong number on a
/// worktop.
pub(super) fn cooking_scale(
    conn: &Connection,
    lineage_id: &str,
    branch_id: &str,
    person_id: &str,
    content: &Value,
) -> Result<f64, OpError> {
    Ok(yield_scale(
        &wanted_yield(conn, lineage_id, branch_id, person_id, None)?,
        &content["yield"],
    ))
}

/// **How much of this recipe the reader means**, or null for the recipe as
/// written: the Yield they named, where they named one, and otherwise the one
/// their own In Progress Attempt is cooking to, while it can be resumed and
/// only where it cooks this Branch (#847). A cooking for eight walked away
/// from a fortnight ago is not tonight's amount, and a variation's cooking is
/// not the recipe's.
///
/// Named is the recipe page's scaler (#109) — a view, asked for on a read and
/// stored nowhere, which is why it wins over the cooking: somebody working out
/// what to buy for six is not cooking for six yet. Named as null is the recipe
/// as written, on purpose, and is still a naming.
pub(super) fn wanted_yield(
    conn: &Connection,
    lineage_id: &str,
    branch_id: &str,
    person_id: &str,
    named: Option<&Value>,
) -> Result<Value, OpError> {
    if let Some(named) = named {
        return Ok(named.clone());
    }
    let Some(attempt) = in_progress_attempt(conn, lineage_id, person_id)? else {
        return Ok(Value::Null);
    };
    let version_id = attempt["version_id"].as_str().unwrap_or_default();
    if attempt["resumable"] != json!(true) || !cooks_branch(conn, version_id, branch_id)? {
        return Ok(Value::Null);
    }
    Ok(attempt["cooking_yield"].clone())
}

/// **How far a Yield somebody means is from the Yield as written**, or 1.0.
///
/// One rule, two callers: the Yield being *cooked* on an In Progress Attempt
/// (#61) and the Yield being *shopped for* on a Shopping List (#73). They are
/// the same question — how much of this recipe do you mean — and two spellings
/// of it would be two chances to round a worktop's amounts differently from a
/// shop's.
///
/// It is 1.0 whenever the two Yields cannot honestly be compared: a Yield
/// nobody wrote, an amount that is not a number (`a dozen`), or two different
/// nouns — four *servings* against two *loaves* is not a ratio, and inventing
/// one would put a wrong number on a worktop.
///
/// **A wanted Yield with an empty noun is a multiplier** (#109): `{"amount":
/// "2", "noun": ""}` is twice the recipe, whatever it makes — the one way to
/// scale the third of the library that never says what it makes. No written
/// Yield can have an empty noun (`parse_yield` refuses one), so the two never
/// meet.
pub(crate) fn yield_scale(wanted: &Value, written: &Value) -> f64 {
    let wanted_amount = wanted["amount"].as_str().and_then(units::parse_amount);
    if is_multiplier(wanted) {
        return wanted_amount.filter(|times| *times > 0.0).unwrap_or(1.0);
    }
    let same_noun = wanted["noun"].as_str() == written["noun"].as_str();
    let written_amount = written["amount"].as_str().and_then(units::parse_amount);
    match (same_noun, wanted_amount, written_amount) {
        (true, Some(wanted), Some(written)) if written > 0.0 && wanted > 0.0 => wanted / written,
        _ => 1.0,
    }
}

/// Whether a Yield somebody means is a multiplier — `{"amount": "2", "noun":
/// ""}`, twice the recipe — rather than an amount of what the recipe makes
/// (#109). The one place the empty noun is read as that.
pub(crate) fn is_multiplier(wanted: &Value) -> bool {
    wanted["noun"].as_str() == Some("")
}

/// The subordinate line for ONE Ingredient Line — what `set_reading` answers
/// with, so a corrected Reading redraws its own row without Kamosu working out
/// every other line of the recipe to throw them away.
/// `held` is the Version, the Language it is read in, and the recipe reading
/// it, whose corrections it reads (#849).
fn measured_for_line(
    conn: &Connection,
    (version_id, language, branch_id): (&str, &str, &str),
    line_index: i64,
    text: Option<&str>,
    reader: &Reader,
    scale: f64,
) -> Result<Value, OpError> {
    Ok(readings_to_measure(conn, version_id, language, branch_id)?
        .iter()
        .find(|reading| reading.line_index == line_index)
        .map_or(Value::Null, |reading| reading.worded(reader, scale, text)))
}

/// How this Person measures, as stored on their account. The default is
/// American, a stated convention rather than a guess about anybody (ADR 0016).
pub(super) fn reading_measures_of(conn: &Connection, person_id: &str) -> Result<String, OpError> {
    conn.query_row(
        "SELECT reading_measures FROM people WHERE id = ?1",
        params![person_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read Reading Measures: {e}")))
}

/// Of a set of `(language, name)` pairs, the one to show a reader — their own
/// Reading Language where it has a name there, and otherwise the fixed order
/// of [`LANGUAGES`] rather than whatever order SQLite happened to return
/// rows in. Shared by `tag_summary` (#51) and `food_summary` (#47), which
/// show a per-Language name the identical way.
pub(super) fn shown_name<'a>(
    named: &'a [(String, String)],
    reading_language: &str,
) -> Option<&'a (String, String)> {
    named
        .iter()
        .find(|(language, _)| language == reading_language)
        .or_else(|| {
            LANGUAGES
                .iter()
                .find_map(|wanted| named.iter().find(|(language, _)| language == wanted))
        })
}

/// The same `(language, name)` pairs laid out as `list_tags`/`list_foods`
/// serve them: every name, Languages in [`LANGUAGES`]' fixed order, and
/// within one Language in the order given. A Tag has one name per Language;
/// a Food may have several (#179), the first being the one shown.
pub(super) fn names_json(named: &[(String, String)]) -> Vec<Value> {
    LANGUAGES
        .iter()
        .flat_map(|wanted| {
            named
                .iter()
                .filter(move |(language, _)| language == wanted)
                .map(|(language, name)| json!({ "language": language, "name": name }))
        })
        .collect()
}

/// Kamosu's whole automatic Food Match (#47, ADR 0022): given the name or
/// names one arriving Food is known by — `(language, word)` pairs — resolve
/// which Food this is, creating one if nothing on the instance answers.
///
/// `exclude`, when given, names the one Reading (`version_id`, `line_index`)
/// this resolution is *for* — so that when `set_reading` corrects an
/// already-read line into fresh ambiguity, the busiest-Food tie-break
/// (ADR 0022) counts existing Readings only, not the very row about to be
/// overwritten still carrying its old Food.
///
/// A Reading or Kamosu's own parser always arrives knowing exactly one name
/// ("one rule at every door" — ADR 0022), which is what `resolve_line_word`
/// reduces to below. A Bundle importing a Food from another instance arrives
/// with one entry per Language it has a name in, and is the only situation in
/// which more than one name arrives together. `import_bundle` is therefore
/// the one Operation that reaches the multi-name branches below, through
/// [`FoodMatches`], and
/// `a_food_whose_names_hit_two_foods_here_arrives_as_a_third_and_a_suggestion`
/// drives them through it.
fn resolve_food_for_names(
    conn: &Connection,
    names: &[(&str, &str)],
    exclude: Option<(&str, i64)>,
) -> Result<String, OpError> {
    resolve_or_create_food(conn, names, exclude).map(|(food_id, _)| food_id)
}

/// [`resolve_food_for_names`], saying too whether the Food is one it created
/// just now: none answered, or doubt made a third (#358).
fn resolve_or_create_food(
    conn: &Connection,
    names: &[(&str, &str)],
    exclude: Option<(&str, i64)>,
) -> Result<(String, bool), OpError> {
    assert!(
        !names.is_empty(),
        "a Food always arrives known by at least one name"
    );

    // Every existing Food that any arriving name already answers to, in the
    // same Language, deduplicated — two arriving names may hit the same Food.
    let mut hits: Vec<String> = Vec::new();
    for (language, word) in names {
        let folded = food_key(language, word);
        let mut statement = conn
            .prepare("SELECT food_id FROM food_names WHERE language = ?1 AND name_folded = ?2")
            .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
        let found: Vec<String> = statement
            .query_map(params![language, folded], |row| row.get(0))
            .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?
            .collect::<Result<_, _>>()
            .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
        for food_id in found {
            if !hits.contains(&food_id) {
                hits.push(food_id);
            }
        }
    }

    if names.len() == 1 && hits.len() >= 2 {
        // A lone word asserts nothing about which Food is meant — welding
        // two Foods together on that alone is the very weld ADR 0022
        // refuses. Go with whichever the most Readings already point at.
        return Ok((busiest_food(conn, &hits, exclude)?, false));
    }

    match hits.len() {
        0 => Ok((create_food(conn, names)?, true)),
        1 => {
            // The surviving Food learns every arriving name that matches
            // nothing at all on the instance (ADR 0022). With a single hit,
            // an arriving name either is one of this Food's already or
            // matches nothing, since a name another Food answered to would
            // have been a second hit — so every word it lacks is learnt, in
            // a Language it already has a name in too (#179).
            let food_id = hits.into_iter().next().unwrap();
            for (language, word) in names {
                add_food_name(conn, &food_id, language, word)?;
            }
            Ok((food_id, false))
        }
        _ => {
            // Doubt makes a new Food, never a merge (ADR 0022): a third Food
            // carries every name every hit Food already has, plus every
            // arriving name, each word once (#179). The hit
            // Foods themselves are untouched — nothing merged, nothing
            // destroyed.
            let mut carried: Vec<(String, String)> = Vec::new();
            for food_id in &hits {
                carried.extend(food_names_in_order(conn, food_id)?);
            }
            carried.extend(
                names
                    .iter()
                    .map(|(language, word)| ((*language).to_string(), (*word).to_string())),
            );
            let carried_refs: Vec<(&str, &str)> = carried
                .iter()
                .map(|(language, name)| (language.as_str(), name.as_str()))
                .collect();
            let third = create_food(conn, &carried_refs)?;

            // The collision is testimony, not a resemblance: somebody put
            // these words in one Food, and that is the only trustworthy
            // signal in the whole design (ADR 0022). It is recorded across
            // every pair in the cluster — the Foods that were hit and the
            // third just minted — so the Operator's worklist shows one
            // group to consider rather than a single arbitrary pair.
            let cluster: Vec<&str> = hits
                .iter()
                .map(String::as_str)
                .chain(std::iter::once(third.as_str()))
                .collect();
            for (position, one) in cluster.iter().enumerate() {
                for other in &cluster[position + 1..] {
                    record_merge_suggestion(conn, one, other, "arrived_as_one", names)?;
                }
            }
            Ok((third, true))
        }
    }
}

/// The Food Matches one import has already made, so the same names land on
/// the same Food however many Readings carry them (#292). A Bundle carries a
/// line's Food again on every Version of the chain, and without this each
/// Version's names would hit the third Food the last one minted as well, and
/// mint another.
///
/// Names are the same here as they are to the Food Match: the same Language
/// and the same folded word, in any order, and as many of them. An earlier
/// Match is used again only while each of those names still answers to
/// exactly the Foods it answered to once the Match was made. The lock is let
/// go between two Branches of an import, and an Operator who renames, merges
/// or deletes a Food there has the names matched afresh.
#[derive(Default)]
pub(super) struct FoodMatches(HashMap<Vec<(String, String)>, Matched>);

/// One Match an import made: the Food, and the Foods each name answered to
/// afterwards, in the order of the names.
struct Matched {
    food_id: String,
    answers: Vec<Vec<String>>,
}

impl FoodMatches {
    pub(super) fn resolve(
        &mut self,
        conn: &Connection,
        names: &[(&str, &str)],
    ) -> Result<String, OpError> {
        // A Kamosu from before #844 named the Foods an Unknown recipe made in
        // Unknown alone, and carries them so. A name in Unknown is dropped
        // beside a real one, and alone its words are matched as an Unknown
        // recipe's are, so no Food here is named in it. Nobody's Reading
        // Language says what a received Food is named in.
        let real: Vec<(&str, &str)> = names
            .iter()
            .copied()
            .filter(|(language, _)| !crate::language::is_stated_unknown(language))
            .collect();
        if real.is_empty() && !names.is_empty() {
            let words: Vec<&str> = names.iter().map(|(_, word)| *word).collect();
            return resolve_words_in_no_language(conn, &words, NAMED_IN_WITH_NOBODY_TO_ASK, None)
                .map(|(food_id, _)| food_id);
        }
        let names = real.as_slice();
        let mut known_as: Vec<(String, String)> = names
            .iter()
            .map(|(language, word)| ((*language).to_string(), food_key(language, word)))
            .collect();
        known_as.sort();
        if let Some(matched) = self.0.get(&known_as)
            && matched.answers == answers_to(conn, &known_as)?
        {
            return Ok(matched.food_id.clone());
        }
        let food_id = resolve_food_for_names(conn, names, None)?;
        let answers = answers_to(conn, &known_as)?;
        self.0.insert(
            known_as,
            Matched {
                food_id: food_id.clone(),
                answers,
            },
        );
        Ok(food_id)
    }
}

/// The Foods each already-folded name answers to, in the order of the names.
fn answers_to(
    conn: &Connection,
    known_as: &[(String, String)],
) -> Result<Vec<Vec<String>>, OpError> {
    let mut statement = conn
        .prepare(
            "SELECT food_id FROM food_names WHERE language = ?1 AND name_folded = ?2 \
             ORDER BY food_id",
        )
        .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
    known_as
        .iter()
        .map(|(language, folded)| {
            statement
                .query_map(params![language, folded], |row| row.get(0))
                .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?
                .collect::<Result<_, _>>()
                .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))
        })
        .collect()
}

/// The lone-word reduction of [`resolve_or_create_food`]: what a Reading's
/// `target` or Kamosu's own parser always supplies, read in a recipe written
/// in `language`.
///
/// **A recipe in Unknown Language has no Language to match its words in**
/// (#844), so a word there is matched against every Food's names in every
/// Language: one Food answering takes it, and several go to the busiest, as a
/// lone word hitting two always does (ADR 0022). No Food learns the word, since
/// nothing says which Language it is in. A word no Food answers to makes one
/// named in `named_in`, a real Language, so no Food is ever made with a name
/// no reader is shown.
fn resolve_line_word(
    conn: &Connection,
    language: &str,
    named_in: &str,
    word: &str,
    exclude: Option<(&str, i64)>,
) -> Result<(String, bool), OpError> {
    if !crate::language::is_stated_unknown(language) {
        return resolve_or_create_food(conn, &[(language, word)], exclude);
    }
    resolve_words_in_no_language(conn, &[word], named_in, exclude)
}

/// [`resolve_line_word`]'s Unknown half, for any number of words known to
/// be one Food: every Food answering to any of them in any Language, one
/// taking them, several going to the busiest, and none making a Food named
/// in `named_in` with them all.
fn resolve_words_in_no_language(
    conn: &Connection,
    words: &[&str],
    named_in: &str,
    exclude: Option<(&str, i64)>,
) -> Result<(String, bool), OpError> {
    let hits = foods_answering_any_of(conn, words)?;
    match hits.len() {
        0 => {
            let named: Vec<(&str, &str)> = words.iter().map(|word| (named_in, *word)).collect();
            resolve_or_create_food(conn, &named, exclude)
        }
        1 => Ok((hits.into_iter().next().unwrap(), false)),
        _ => Ok((busiest_food(conn, &hits, exclude)?, false)),
    }
}

/// Every Food answering to any of these words in any Language, each Food once.
fn foods_answering_any_of(conn: &Connection, words: &[&str]) -> Result<Vec<String>, OpError> {
    let mut hits: Vec<String> = Vec::new();
    for word in words {
        for food_id in foods_answering_in_any_language(conn, word)? {
            if !hits.contains(&food_id) {
                hits.push(food_id);
            }
        }
    }
    Ok(hits)
}

/// Every Food answering to a word in any of Kamosu's Languages, each folded
/// as that Language folds it, oldest first.
fn foods_answering_in_any_language(conn: &Connection, word: &str) -> Result<Vec<String>, OpError> {
    let mut statement = conn
        .prepare(
            "SELECT food_names.food_id FROM food_names JOIN foods ON foods.id = food_names.food_id \
              WHERE food_names.language = ?1 AND food_names.name_folded = ?2 \
              ORDER BY foods.created_at, foods.id",
        )
        .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
    let mut hits: Vec<String> = Vec::new();
    for language in LANGUAGES {
        let found: Vec<String> = statement
            .query_map(params![language, food_key(language, word)], |row| {
                row.get(0)
            })
            .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?
            .collect::<Result<_, _>>()
            .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
        for food_id in found {
            if !hits.contains(&food_id) {
                hits.push(food_id);
            }
        }
    }
    Ok(hits)
}

/// **The Language a Food made from a line is named in** (#844): the
/// recipe's own, and for a recipe in Unknown Language, the Reading Language
/// of the cook saving it, or where nobody is, of the person whose Hand wrote
/// the Version last. English where none of them says.
fn naming_language(
    conn: &Connection,
    language: &str,
    version_id: &str,
    saver: Option<&str>,
) -> String {
    if !crate::language::is_stated_unknown(language) {
        return language.to_string();
    }
    let found: Option<String> = match saver {
        Some(person_id) => reading_language_of(conn, person_id).ok(),
        None => conn
            .query_row(
                "SELECT people.reading_language FROM branch_versions \
                   LEFT JOIN cookbook_hands ON cookbook_hands.hand_id = branch_versions.hand_id \
                   JOIN people ON people.id = COALESCE(cookbook_hands.person_id, branch_versions.hand_id) \
                  WHERE branch_versions.version_id = ?1 \
                  ORDER BY branch_versions.created_at DESC, branch_versions.branch_id LIMIT 1",
                params![version_id],
                |row| row.get(0),
            )
            .ok(),
    };
    found
        .filter(|language| LANGUAGES.contains(&language.as_str()))
        .unwrap_or_else(|| NAMED_IN_WITH_NOBODY_TO_ASK.to_string())
}

/// The Language a Food from a recipe in Unknown Language is named in when no
/// cook's Reading Language says (#844).
const NAMED_IN_WITH_NOBODY_TO_ASK: &str = "en";

/// Among Foods a lone ambiguous word hit, the one the most Readings already
/// point at (ADR 0022) — `exclude` left out of that count, see
/// `resolve_food_for_names`. Ties — commonly all-zero, since nothing has
/// read either yet — resolve to whichever Food was minted first, so the
/// same input always resolves the same way rather than to whatever order
/// SQLite happened to return rows in.
fn busiest_food(
    conn: &Connection,
    candidates: &[String],
    exclude: Option<(&str, i64)>,
) -> Result<String, OpError> {
    busiest_food_among(conn, candidates, exclude, REACHABLE_READING)
}

fn busiest_food_among(
    conn: &Connection,
    candidates: &[String],
    exclude: Option<(&str, i64)>,
    reachable: &str,
) -> Result<String, OpError> {
    let placeholders = candidates
        .iter()
        .map(|_| "?")
        .collect::<Vec<_>>()
        .join(", ");
    // Only Readings some Branch holds, so this agrees with the count a Food
    // reports (#162).
    let mut join_condition = format!("readings.food_id = foods.id AND {reachable}");
    if exclude.is_some() {
        join_condition.push_str(" AND NOT (readings.version_id = ? AND readings.line_index = ?)");
    }
    let sql = format!(
        "SELECT foods.id FROM foods \
         LEFT JOIN readings ON {join_condition} \
         WHERE foods.id IN ({placeholders}) \
         GROUP BY foods.id \
         ORDER BY COUNT(readings.food_id) DESC, foods.created_at ASC, foods.id ASC \
         LIMIT 1"
    );
    let mut bound: Vec<&dyn rusqlite::ToSql> = Vec::new();
    if let Some((version_id, line_index)) = &exclude {
        bound.push(version_id);
        bound.push(line_index);
    }
    for candidate in candidates {
        bound.push(candidate);
    }
    conn.query_row(&sql, bound.as_slice(), |row| row.get(0))
        .map_err(|e| OpError::internal(format!("cannot resolve ambiguous Food: {e}")))
}

/// Mint a brand-new Food carrying exactly the given names — the "created
/// automatically from whatever word a Reading found" half of #47.
fn create_food(conn: &Connection, names: &[(&str, &str)]) -> Result<String, OpError> {
    let food_id = new_id("f");
    conn.execute("INSERT INTO foods (id) VALUES (?1)", params![food_id])
        .map_err(|e| OpError::internal(format!("cannot create Food: {e}")))?;
    for (language, word) in names {
        add_food_name(conn, &food_id, language, word)?;
    }
    Ok(food_id)
}

/// Every name a Food answers to, as `(language, name)`, in the order the
/// Food holds them: within a Language, the one shown comes first (#179).
/// Reading them in any other order shows a reader the wrong name.
pub(super) fn food_names_in_order(
    conn: &Connection,
    food_id: &str,
) -> Result<Vec<(String, String)>, OpError> {
    let mut statement = conn
        .prepare("SELECT language, name FROM food_names WHERE food_id = ?1 ORDER BY position")
        .map_err(|e| OpError::internal(format!("cannot read Food names: {e}")))?;
    statement
        .query_map(params![food_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|e| OpError::internal(format!("cannot read Food names: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Food names: {e}")))
}

/// Give a Food one more name in a Language, after the ones it has there, so
/// the name it was shown by stays the one shown. A word the Food already
/// answers to, however it is cased, is left as it is (#179).
fn add_food_name(
    conn: &Connection,
    food_id: &str,
    language: &str,
    name: &str,
) -> Result<(), OpError> {
    conn.execute(
        "INSERT OR IGNORE INTO food_names (food_id, language, name, name_folded, position) \
         SELECT ?1, ?2, ?3, ?4, COALESCE(MAX(position) + 1, 0) FROM food_names \
          WHERE food_id = ?1 AND language = ?2",
        params![food_id, language, name, food_key(language, name)],
    )
    .map_err(|e| OpError::internal(format!("cannot name Food: {e}")))?;
    Ok(())
}

/// **What a Food's name is matched on in this Language**: the name folded, which
/// is the whole of a Food Match, and in Dutch its main word stemmed too (ADR
/// 0057).
fn food_key(language: &str, name: &str) -> String {
    let lists = crate::words::of(language);
    let folded = folded_word(name);
    match lists.grammar {
        crate::words::Grammar::Dutch => crate::dutch::food_key(lists, &folded),
        crate::words::Grammar::Together => folded,
    }
}

/// That a Food exists at all — and, by failing, that it doesn't.
fn ensure_food_exists(conn: &rusqlite::Connection, food_id: &str) -> Result<(), OpError> {
    let exists: bool = conn
        .query_row(
            "SELECT COUNT(*) FROM foods WHERE id = ?1",
            params![food_id],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count > 0)
        .map_err(|e| OpError::internal(format!("cannot look up Food: {e}")))?;
    if !exists {
        return Err(OpError::not_found("no such Food"));
    }
    Ok(())
}

/// One Food as a reader sees it: every name it has, the one to show them —
/// their Reading Language where the Food has a name there, and otherwise
/// whatever name it does have, the same fallback `tag_summary` uses (#51) —
/// its Cup Weight, its (always-null in v1) nutrition slot, and how many
/// Readings currently point at it. The reading count is what lets the
/// ADR 0022 busiest tie-break be verified through Operations rather than
/// taken on faith, and is exactly the number an unreferenced-Food sweep
/// would need to be zero before ever touching one (#48).
fn food_summary(
    conn: &rusqlite::Connection,
    food_id: &str,
    viewer_person_id: &str,
) -> Result<Value, OpError> {
    let cup_weight_grams: Option<f64> = conn
        .query_row(
            "SELECT cup_weight_grams FROM foods WHERE id = ?1",
            params![food_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read Food: {e}")))?;

    let reading_count = reachable_reading_count(conn, food_id)?;

    let named = food_names_in_order(conn, food_id)?;

    let reading_language = reading_language_of(conn, viewer_person_id)?;
    let shown = shown_name(&named, &reading_language);
    let names = names_json(&named);

    Ok(json!({
        "id": food_id,
        "name": shown.map(|(_, name)| name.as_str()),
        "language": shown.map(|(language, _)| language.as_str()),
        "names": names,
        "cup_weight_grams": cup_weight_grams,
        "nutrition": Value::Null,
        "reading_count": reading_count,
    }))
}

#[cfg(test)]
mod tests {
    /// One import matches the same names to the same Food (#292), and
    /// matches them afresh once a Food they hit has changed in between: the
    /// lock is let go between two Branches of an import, so an Operator may
    /// rename a Food meanwhile.
    #[test]
    fn an_import_matches_the_same_names_once_until_their_foods_change() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::Db::open(dir.path()).unwrap();
        db.with_conn(|conn| {
            let food_a = super::create_food(conn, &[("fr", "farine")]).unwrap();
            let food_b = super::create_food(conn, &[("en", "flour")]).unwrap();
            let mut matches = super::FoodMatches::default();
            let names = [("fr", "farine"), ("en", "flour")];

            let third = matches.resolve(conn, &names).unwrap();
            assert_ne!(third, food_a);
            assert_ne!(third, food_b);
            let again = matches
                .resolve(conn, &[("en", "Flour"), ("fr", "farine")])
                .unwrap();
            assert_eq!(again, third, "the same names, cased and ordered otherwise");
            let foods: i64 = conn
                .query_row("SELECT COUNT(*) FROM foods", [], |row| row.get(0))
                .unwrap();
            assert_eq!(foods, 3, "no fourth Food");

            // An Operator takes "flour" off the third between two Branches.
            // The names now hit food_a, food_b and a third answering to
            // farine alone, which is not what the earlier Match saw.
            conn.execute(
                "DELETE FROM food_names WHERE food_id = ?1 AND language = 'en'",
                rusqlite::params![third],
            )
            .unwrap();
            let afresh = matches.resolve(conn, &names).unwrap();
            assert_ne!(afresh, third, "matched afresh, as without the memo");
            Ok(())
        })
        .unwrap();
    }

    /// The "two hits make a third Food" half of ADR 0022 only ever fires for
    /// an arriving Food known by more than one name — exclusively a Bundle
    /// from another instance. The behaviour test drives it through
    /// `import_bundle`; this one pins the matcher itself, including a weaker
    /// suggestion the collision must overwrite.
    #[test]
    fn resolve_food_for_names_makes_a_third_food_on_collision() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::Db::open(dir.path()).unwrap();
        db.with_conn(|conn| {
            let food_a = super::create_food(conn, &[("fr", "farine")]).unwrap();
            let food_b = super::create_food(conn, &[("en", "flour")]).unwrap();

            // A weaker note already stands between them: somebody typed one
            // Food's word onto the other on this instance. The collision
            // below is far stronger testimony — ADR 0022 calls it "the only
            // trustworthy signal in the whole design" — so it must overwrite
            // this one rather than being dropped as a duplicate row.
            super::record_merge_suggestion(
                conn,
                &food_a,
                &food_b,
                "name_typed_onto_another",
                &[("fr", "farine")],
            )
            .unwrap();

            // An arriving Food naming both farine (fr) and flour (en) hits
            // both existing Foods by two different words — doubt makes a
            // third carrying both rather than welding food_a and food_b
            // together.
            let food_c =
                super::resolve_food_for_names(conn, &[("fr", "farine"), ("en", "flour")], None)
                    .unwrap();
            assert_ne!(food_c, food_a, "nothing is merged");
            assert_ne!(food_c, food_b, "nothing is merged");

            let names_of = |food_id: &str| -> Vec<(String, String)> {
                conn.prepare(
                    "SELECT language, name FROM food_names WHERE food_id = ?1 ORDER BY position",
                )
                .unwrap()
                .query_map(rusqlite::params![food_id], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
            };

            assert_eq!(
                names_of(&food_a),
                vec![("fr".to_string(), "farine".to_string())],
                "the original Food is untouched — nothing destroyed"
            );
            assert_eq!(
                names_of(&food_b),
                vec![("en".to_string(), "flour".to_string())],
                "the original Food is untouched — nothing destroyed"
            );
            let mut carried = names_of(&food_c);
            carried.sort();
            assert_eq!(
                carried,
                vec![
                    ("en".to_string(), "flour".to_string()),
                    ("fr".to_string(), "farine".to_string()),
                ],
                "the new Food carries every arriving name"
            );

            // The collision is testimony, and it is kept as such (#48): every
            // pair in the cluster of three is recorded, with the words that
            // said so. Nothing was merged by recording it.
            let suggestions: Vec<(String, String, String, String)> = conn
                .prepare(
                    "SELECT food_a_id, food_b_id, reason, words \
                     FROM merge_suggestions ORDER BY food_a_id, food_b_id",
                )
                .unwrap()
                .query_map([], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
                })
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            assert_eq!(
                suggestions.len(),
                3,
                "the three Foods are pairwise suggested: {suggestions:#?}"
            );
            for (food_a_id, food_b_id, reason, words) in &suggestions {
                assert!(food_a_id < food_b_id, "the pair is held smaller id first");
                assert_eq!(reason, "arrived_as_one");
                assert_eq!(
                    serde_json::from_str::<serde_json::Value>(words).unwrap(),
                    serde_json::json!([
                        { "language": "fr", "name": "farine" },
                        { "language": "en", "name": "flour" },
                    ]),
                    "the arriving words are the evidence"
                );
            }

            // A lone word matching the same two Foods, by contrast, never
            // makes a fourth Food — it goes to the busiest one instead, and
            // records nothing: it is already inside a flagged cluster.
            let (resolved, _) = super::resolve_line_word(conn, "fr", "fr", "farine", None).unwrap();
            assert!(
                resolved == food_a || resolved == food_c,
                "a lone ambiguous word resolves to an existing Food, never a new one"
            );
            let still: i64 = conn
                .query_row("SELECT COUNT(*) FROM merge_suggestions", [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(still, 3, "a lone ambiguous word adds no new evidence");

            Ok(())
        })
        .unwrap();
    }
}

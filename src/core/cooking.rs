//! Cooking: Attempts, from starting one to its judgement, and promoting what
//! was cooked back into the recipe.

use super::*;

/// The rest of an Ingredient Line, ticked on the later Step that uses it
/// (#845). Both are indexes into the Version cooked.
pub struct TickedRest {
    pub step_index: i64,
    pub ingredient_index: i64,
}

/// What [`Core::advance_attempt`] moves, each left as it stood where absent.
pub struct AttemptMove<'a> {
    pub current_step_index: Option<i64>,
    pub ticked_ingredients: Option<&'a [i64]>,
    pub ticked_rests: Option<&'a [TickedRest]>,
    pub cooking_yield: Option<&'a Value>,
}

impl Core {
    // --- Cooking it: Attempts (#57, ADR 0005, ADR 0010) ---------------------

    /// Start cooking a Recipe — creates the Attempt, or hands back the one
    /// already In Progress for this Lineage: the cooking screen *is* that
    /// Attempt while it lives, so starting twice is the same Attempt seen
    /// twice, never a second one. Pinned by fingerprint to the Branch's head
    /// Version at this moment (ADR 0005) — a later edit to the recipe never
    /// turns this Attempt into a lie. "May I see this recipe" is the whole
    /// permission this needs, the same membership `get_recipe` checks.
    ///
    /// `version_id`, given, cooks an older Version read back from the Thread
    /// instead of the head — it must actually be one of this Branch's own
    /// Versions, so an Attempt can never be pinned to content the caller
    /// never had in front of them.
    ///
    /// `attempt_id` and `started_at` are how a cooking started with no
    /// network arrives (#77, ADR 0013). The phone names the Attempt itself,
    /// so everything it did afterwards can say which cooking it belongs to
    /// before the server has ever heard of it; sending the same start twice
    /// hands back the same Attempt. Where the Lineage already has one In
    /// Progress, begun on another device while this one was out, that one
    /// is handed back as always and the phone follows it. Two devices are
    /// one cooking staying in step, and nobody is asked which they meant.
    ///
    /// `lineage_id` comes with such a start too (#537). A recipe deleted, or
    /// gone out of the cook's sight, while the phone was out still leaves the
    /// Version they cooked and its Lineage, so the cooking lands in their
    /// diary with no recipe, as one does whose recipe left after it was
    /// cooked. Only for a start that waited: one sent as it happens is
    /// answered as absent, as ever.
    ///
    /// `finished_at` comes with such a start where the phone finished that
    /// cooking too before it could send anything (#833). A cooking In
    /// Progress that another device began only after that is a different
    /// cooking, so this one is not handed it: it is written as its own,
    /// already finished, and both stay in the diary. Only one may be In
    /// Progress, so it is finished from the start, and the moves the phone
    /// made before its finish still land until that finish arrives.
    ///
    /// A cooking thrown away stays thrown away: its start sent again, by a
    /// phone that never heard the first answer, is answered as absent.
    #[allow(clippy::too_many_arguments)]
    pub fn start_attempt(
        &self,
        person_id: &str,
        branch_id: &str,
        version_id: Option<&str>,
        attempt_id: Option<&str>,
        started_at: Option<&str>,
        lineage_id: Option<&str>,
        finished_at: Option<&str>,
    ) -> Result<Value, OpError> {
        if let Some(id) = attempt_id
            && !is_minted_attempt_id(id)
        {
            return Err(OpError::bad_request(
                "attempt_id must be at_ followed by sixteen lower-case hex digits",
            ));
        }
        self.db().with_conn(|conn| {
            let in_sight = recipe_in_sight(conn, person_id, branch_id)?;
            // A held start for a recipe gone from sight has no chain to read
            // a Branch's cookings by (#847), and goes on as it always did.
            let has_a_chain = in_sight.is_some();
            let (lineage_id, pinned_version_id) = match in_sight {
                Some((lineage_id, head_version_id)) => {
                    let pinned = match version_id {
                        None => head_version_id,
                        Some(requested) => version_standing_for(conn, branch_id, requested)?
                            .ok_or_else(|| {
                                OpError::bad_request("version_id is not a Version of this Branch")
                            })?,
                    };
                    (lineage_id, pinned)
                }
                None => match (attempt_id, started_at, version_id, lineage_id) {
                    (Some(_), Some(_), Some(version), Some(lineage)) => {
                        cooked_where_the_recipe_was(conn, branch_id, lineage, version)?
                    }
                    _ => return Err(no_such_branch()),
                },
            };

            let moment = written_moment(conn, started_at)?;
            // The Language this Branch reads the Version in, kept on the
            // cooking (#883). None where the Branch no longer holds it.
            let (cooked_on, cooked_in) =
                where_cooked(conn, branch_id, &pinned_version_id)?.unzip();

            // The same start sent twice: a phone that sent it and never heard
            // the answer sends it again, and must get the same cooking back.
            if let Some(id) = attempt_id {
                let owner: Option<String> = conn
                    .query_row(
                        "SELECT person_id FROM attempts WHERE id = ?1",
                        params![id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;
                match owner {
                    Some(owner) if owner == person_id => return attempt_by_id(conn, id),
                    Some(_) => return Err(OpError::bad_request("that attempt_id is taken")),
                    None => {}
                }
                let thrown_away: Option<String> = conn
                    .query_row(
                        "SELECT person_id FROM deleted_attempts WHERE id = ?1",
                        params![id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;
                match thrown_away {
                    Some(owner) if owner == person_id => return Err(thrown_away_since()),
                    Some(_) => return Err(OpError::bad_request("that attempt_id is taken")),
                    None => {}
                }
            }

            // Never before the cooking began, whatever a caller sends.
            let finished = match (attempt_id, finished_at) {
                (Some(_), Some(at)) => Some(written_moment(conn, Some(at))?.max(moment.clone())),
                _ => None,
            };
            if let Some(existing) = in_progress_attempt(conn, &lineage_id, person_id)? {
                let id = existing["id"].as_str().expect("id is always a string");
                let begun = existing["created_at"].as_str().unwrap_or_default();
                // A cooking of another Branch (#847): handed back, the screen
                // would show this recipe and record against that one.
                let of_another_branch = has_a_chain
                    && !cooks_branch(
                        conn,
                        existing["version_id"].as_str().unwrap_or_default(),
                        branch_id,
                    )?;
                let over_by = match &finished {
                    // Over before the other device began: a cooking of its own.
                    Some(finished) if finished.as_str() < begun => Some(finished.clone()),
                    // Begun on a phone before the other Branch's cooking began
                    // elsewhere: the cook had gone on to that one by then.
                    _ if of_another_branch && moment.as_str() < begun => Some(begun.to_string()),
                    _ => None,
                };
                if let Some(finished) = over_by {
                    let id = attempt_id.expect("an earlier start is read only with attempt_id");
                    if !has_a_chain {
                        withhold_from_late_cooking(conn, person_id, id, &pinned_version_id)?;
                    }
                    conn.execute(
                        "INSERT INTO attempts (id, lineage_id, person_id, version_id, \
                                               created_at, last_action_at, finished_at, \
                                               finish_awaited_at, branch_id, language) \
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6, ?7, ?8)",
                        params![
                            id,
                            lineage_id,
                            person_id,
                            pinned_version_id,
                            moment,
                            finished,
                            cooked_on,
                            cooked_in
                        ],
                    )
                    .map_err(|e| OpError::internal(format!("cannot start Attempt: {e}")))?;
                    return attempt_by_id(conn, id);
                }
                if !of_another_branch {
                    touch_attempt_at(conn, id, &moment)?;
                    return attempt_by_id(conn, id);
                }
                // The other Branch's cooking ends where its cook last left it,
                // a cooking like any other in the diary, and this one starts
                // below, so one cooking of the dish stays In Progress (ADR 0010).
                end_where_left(conn, id)?;
            }

            let id = attempt_id
                .map(str::to_string)
                .unwrap_or_else(|| new_id("at"));
            if !has_a_chain {
                withhold_from_late_cooking(conn, person_id, &id, &pinned_version_id)?;
            }
            conn.execute(
                "INSERT INTO attempts (id, lineage_id, person_id, version_id, created_at, last_action_at, \
                                       branch_id, language) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7)",
                params![id, lineage_id, person_id, pinned_version_id, moment, cooked_on, cooked_in],
            )
            .map_err(|e| OpError::internal(format!("cannot start Attempt: {e}")))?;
            attempt_by_id(conn, &id)
        })
    }

    /// Move an In Progress Attempt forward: which Step, which Ingredients
    /// are ticked, which rests of one are ticked on a later Step (#845), and
    /// the Yield being cooked to. All are facts about this cooking, held on
    /// the Attempt and never written as a deviation (ADR 0010). Each of the four is sent whole, the same convention
    /// `save_recipe_version` and `set_reading` use — never a per-field
    /// patch — and any absent one is simply left as it stood.
    ///
    /// **The last one moved on is where the cook is** (ADR 0010), and since
    /// #77 that is decided by when a move was made rather than when it
    /// arrived. A move written with no signal and sent hours later, after the
    /// iPad has moved the same cooking on, is older than where the cook now
    /// stands, so it changes nothing and the Attempt comes back as it is.
    pub fn advance_attempt(
        &self,
        person_id: &str,
        attempt_id: &str,
        moved: AttemptMove,
        written_at: Option<&str>,
    ) -> Result<Value, OpError> {
        let AttemptMove {
            current_step_index,
            ticked_ingredients,
            ticked_rests,
            cooking_yield,
        } = moved;
        if current_step_index.is_none()
            && ticked_ingredients.is_none()
            && ticked_rests.is_none()
            && cooking_yield.is_none()
        {
            return Err(OpError::bad_request(
                "advance_attempt takes at least one of current_step_index, \
                 ticked_ingredients, ticked_rests, cooking_yield",
            ));
        }
        if current_step_index.is_some_and(|index| index < 0) {
            return Err(OpError::bad_request(
                "current_step_index must be zero or more",
            ));
        }

        self.db().with_conn(|conn| {
            let state = held_attempt_state(conn, attempt_id, person_id, written_at)?;
            if state.finished_at.is_some() {
                // A move a phone held with no network, arriving after the
                // cooking was finished on another device: a finished cooking
                // is final, so it changes nothing, like any move older than
                // where the cook stands (#77). Asked live, it is a mistake.
                // The one exception is a cooking written finished by its own
                // held start (#833): the moves the phone made before its
                // finish arrive after it, and land until that finish does.
                let Some(written_at) = written_at else {
                    return Err(OpError::bad_request("this Attempt has already finished"));
                };
                let moment = written_moment(conn, Some(written_at))?;
                if !state
                    .finish_awaited_at
                    .as_deref()
                    .is_some_and(|awaited| moment.as_str() <= awaited)
                {
                    return attempt_by_id(conn, attempt_id);
                }
            }
            let moment = written_moment(conn, written_at)?;
            if state
                .moved_at
                .as_deref()
                .is_some_and(|moved| moment.as_str() < moved)
            {
                return attempt_by_id(conn, attempt_id);
            }
            let version_id = state.version_id;

            if let Some(index) = current_step_index {
                // Against the recipe THIS COOKING is walking through, which is
                // the As Cooked once there is one (#58). A cook who inserted a
                // step has more places to stand than the Version has, and
                // validating against the Version would refuse the last of them
                // — silently, because the screen puts a refused move back.
                let steps_len = version_field_len(
                    conn,
                    cooking_version_id(conn, attempt_id)?
                        .as_deref()
                        .unwrap_or(&version_id),
                    "steps",
                )?;
                if index >= steps_len {
                    return Err(OpError::bad_request(
                        "current_step_index is out of range for this recipe",
                    ));
                }
                conn.execute(
                    "UPDATE attempts SET current_step_index = ?2 WHERE id = ?1",
                    params![attempt_id, index],
                )
                .map_err(|e| OpError::internal(format!("cannot advance Attempt: {e}")))?;
            }
            if let Some(indices) = ticked_ingredients {
                let ingredients_len = version_field_len(conn, &version_id, "ingredients")?;
                if indices.iter().any(|&i| i < 0 || i >= ingredients_len) {
                    return Err(OpError::bad_request(
                        "a ticked Ingredient index is out of range for this recipe",
                    ));
                }
                let stored = serde_json::to_string(indices).expect("serialisable indices");
                conn.execute(
                    "UPDATE attempts SET ticked_ingredients = ?2 WHERE id = ?1",
                    params![attempt_id, stored],
                )
                .map_err(|e| OpError::internal(format!("cannot tick Ingredients: {e}")))?;
            }
            if let Some(rests) = ticked_rests {
                let ingredients_len = version_field_len(conn, &version_id, "ingredients")?;
                let steps_len = version_field_len(conn, &version_id, "steps")?;
                if rests.iter().any(|rest| {
                    !(0..steps_len).contains(&rest.step_index)
                        || !(0..ingredients_len).contains(&rest.ingredient_index)
                }) {
                    return Err(OpError::bad_request(
                        "a ticked rest is out of range for this recipe",
                    ));
                }
                let stored: Vec<Value> = rests
                    .iter()
                    .map(|rest| {
                        json!({
                            "step_index": rest.step_index,
                            "ingredient_index": rest.ingredient_index,
                        })
                    })
                    .collect();
                conn.execute(
                    "UPDATE attempts SET ticked_rests = ?2 WHERE id = ?1",
                    params![attempt_id, Value::Array(stored).to_string()],
                )
                .map_err(|e| OpError::internal(format!("cannot tick the rests: {e}")))?;
            }
            if let Some(value) = cooking_yield {
                let stored = match value {
                    Value::Null => None,
                    other => Some(
                        serde_json::to_string(&parse_wanted_yield(other)?)
                            .expect("serialisable Yield"),
                    ),
                };
                conn.execute(
                    "UPDATE attempts SET cooking_yield = ?2 WHERE id = ?1",
                    params![attempt_id, stored],
                )
                .map_err(|e| OpError::internal(format!("cannot set the cooking Yield: {e}")))?;
            }

            conn.execute(
                "UPDATE attempts SET moved_at = ?2 WHERE id = ?1",
                params![attempt_id, moment],
            )
            .map_err(|e| OpError::internal(format!("cannot advance Attempt: {e}")))?;
            touch_attempt_at(conn, attempt_id, &moment)?;
            attempt_by_id(conn, attempt_id)
        })
    }

    /// End an In Progress Attempt, and take the judgement that lands with it
    /// (#59): a **rating**, a **note** and **Photographs**, each optional and
    /// each sent whole. Ending is not what makes the cooking real — starting
    /// already did (ADR 0010) — only what stops it being In Progress, which is
    /// why every one of the three may be left out and the cooking still
    /// counts.
    ///
    /// Finishing writes the same three fields `edit_attempt` does, through
    /// the same code, so that filling them in at the stove and correcting them
    /// a week later cannot validate differently.
    ///
    /// `written_at` is when the cook finished, for a finish that waited on a
    /// phone with no signal (#77): the cooking ended on Saturday, whenever
    /// Monday's connection delivered it. A finish older than the cooking's
    /// last move does not end it (#833).
    pub fn finish_attempt(
        &self,
        person_id: &str,
        attempt_id: &str,
        judgement: Judgement<'_>,
        written_at: Option<&str>,
    ) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let state = held_attempt_state(conn, attempt_id, person_id, written_at)?;
            if state.finished_at.is_some() {
                // Finished twice: once on each device, or a finish sent again
                // by a phone that never heard the answer to the first (#77).
                // Either way it is one cooking finished once, so the second
                // finish keeps the first one's time. What the cook said with
                // it — a rating, a note, pictures — is still theirs to say,
                // exactly as a late `edit_attempt` would land it, and a phone's
                // sending does not fail over it. Like that edit, it changes
                // nothing written since it was (#537).
                if written_at.is_some() {
                    let moment = written_moment(conn, written_at)?;
                    write_attempt_judgement(conn, person_id, attempt_id, &judgement, &moment)?;
                    // The finish a cooking written finished by its own held
                    // start was waiting for (#833): from here it is final.
                    conn.execute(
                        "UPDATE attempts SET finish_awaited_at = NULL WHERE id = ?1",
                        params![attempt_id],
                    )
                    .map_err(|e| OpError::internal(format!("cannot finish Attempt: {e}")))?;
                    return attempt_by_id(conn, attempt_id);
                }
                return Err(OpError::bad_request("this Attempt has already finished"));
            }
            let moment = written_moment(conn, written_at)?;
            write_attempt_judgement(conn, person_id, attempt_id, &judgement, &moment)?;
            // A finish held on the phone, older than a move the iPad has made
            // since (#833): the cook took the cooking up again there, so it
            // goes on. What the finish said lands, each by its own clock.
            if state
                .moved_at
                .as_deref()
                .is_some_and(|moved| moment.as_str() < moved)
            {
                touch_attempt_at(conn, attempt_id, &moment)?;
                return attempt_by_id(conn, attempt_id);
            }
            conn.execute(
                "UPDATE attempts SET finished_at = ?2, \
                                      last_action_at = max(last_action_at, ?2) \
                 WHERE id = ?1",
                params![attempt_id, moment],
            )
            .map_err(|e| OpError::internal(format!("cannot finish Attempt: {e}")))?;
            attempt_by_id(conn, attempt_id)
        })
    }

    /// Change an Attempt's free text, its rating or its Photographs, whether
    /// it is still In Progress or long finished — an Attempt is freely
    /// editable by its cook (GLOSSARY.md, "Attempt"), unlike the recipe it was
    /// cooked from. `None` leaves a field as it stood; `Some(&Value::Null)`
    /// clears it; any other value sets it, validated.
    ///
    /// The last one written is what the cook said (#537), as on the Shopping
    /// List: a note a phone held offline and sends after the iPad rewrote it
    /// changes nothing.
    pub fn edit_attempt(
        &self,
        person_id: &str,
        attempt_id: &str,
        judgement: Judgement<'_>,
        written_at: Option<&str>,
    ) -> Result<Value, OpError> {
        if judgement.is_empty() {
            return Err(OpError::bad_request(
                "edit_attempt takes at least one of note, rating, photographs, add_photographs",
            ));
        }
        self.db().with_conn(|conn| {
            let state = held_attempt_state(conn, attempt_id, person_id, written_at)?;
            let moment = written_moment(conn, written_at)?;
            write_attempt_judgement(conn, person_id, attempt_id, &judgement, &moment)?;

            // Correcting a note or a rating mid-cook is itself an action —
            // the resume window counts from it exactly as advancing a Step
            // does. Once finished, resuming is never offered regardless, so
            // there is nothing to refresh.
            if state.finished_at.is_none() {
                touch_attempt_at(conn, attempt_id, &moment)?;
            }
            attempt_by_id(conn, attempt_id)
        })
    }

    /// Delete an Attempt outright — the explicit way a false start is
    /// undone, or any cooking record put away (ADR 0010). Never
    /// soft-deleted: this is the whole of how an Attempt leaves. Its id is
    /// remembered, so a start sent again does not bring it back (#833).
    ///
    /// `written_at` is when it was thrown away, for a delete held on a phone
    /// with no network (#833). A cooking finished, moved or written since, on
    /// another device, is one the cook took up again after it: it stays, and
    /// the answer is false.
    pub fn delete_attempt(
        &self,
        person_id: &str,
        attempt_id: &str,
        written_at: Option<&str>,
    ) -> Result<bool, OpError> {
        self.db().with_conn(|conn| {
            let state = held_attempt_state(conn, attempt_id, person_id, written_at)?;
            if written_at.is_some() {
                let moment = written_moment(conn, written_at)?;
                if state.touched_at.as_str() > moment.as_str() {
                    return Ok(false);
                }
            }
            conn.execute("DELETE FROM attempts WHERE id = ?1", params![attempt_id])
                .map_err(|e| OpError::internal(format!("cannot delete Attempt: {e}")))?;
            conn.execute(
                "INSERT OR REPLACE INTO deleted_attempts (id, person_id, deleted_at) \
                 VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
                params![attempt_id, person_id],
            )
            .map_err(|e| OpError::internal(format!("cannot delete Attempt: {e}")))?;
            Ok(true)
        })
    }

    /// Promote a Photograph taken while cooking to the recipe's **Main Photo**
    /// or to a **Step's photo**, so the picture you actually took becomes the
    /// recipe's picture (#59).
    ///
    /// This is the one deliberate way a picture crosses from a private cooking
    /// record into the recipe everybody holds, and it is **an ordinary edit
    /// making a Version** — not a special move. It goes through
    /// `save_recipe_version` for exactly that reason: the Main Photo and a
    /// Step's photo are part of the fingerprint (#45), so promoting one is the
    /// same act as rewording a step, and inherits the whole of it — the
    /// collapse window, carrying Readings forward, and taking a **Copy** where
    /// the Branch was written under another Hand (ADR 0007). A Branch held by
    /// a Kitchen the caller does not cook in is refused as absent (#100).
    ///
    /// The Attempt itself is untouched. The picture stays on the cooking
    /// record as well, because a promotion is not a move: the same Photograph
    /// is one stored picture however many things point at it (ADR 0017).
    #[allow(clippy::too_many_arguments)]
    pub fn promote_attempt_photograph(
        &self,
        caller: &Caller,
        attempt_id: &str,
        photograph_id: &str,
        branch_id: &str,
        step_index: Option<i64>,
        change_note: Option<&str>,
    ) -> Result<Value, OpError> {
        let content = self.db().with_conn(|conn| {
            // Yours to promote from: an Attempt is a private record, and
            // reaching into somebody else's for a picture is not a promotion.
            attempt_state_owned_by(conn, attempt_id, &caller.person_id)?;

            // The picture has to be one this cooking actually holds. Promoting
            // an arbitrary Photograph id would make this a second, quieter way
            // to set the Main Photo with none of `save_recipe_version`'s
            // shape checks in front of it.
            if !attempt_photographs(conn, attempt_id)?
                .iter()
                .any(|held| held == photograph_id)
            {
                return Err(OpError::bad_request(
                    "that Photograph is not one of this Attempt's",
                ));
            }

            // The recipe being promoted into must be the dish that was
            // cooked. An Attempt belongs to a Lineage rather than a Branch
            // (ADR 0005), so any Branch of that Lineage one of the caller's
            // Kitchens holds is a legitimate target — including a Translation,
            // and including an arrived one, which `save_recipe_version` will
            // turn into a Copy. One held elsewhere answers as absent before
            // its Lineage is compared, or the comparison would say it exists
            // (#100, ADR 0040).
            let (lineage_id, head_version_id, cookbook_id): (String, String, String) = conn
                .query_row(
                    "SELECT lineage_id, head_version_id, cookbook_id FROM branches WHERE id = ?1",
                    params![branch_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?
                .ok_or_else(no_such_branch)?;
            ensure_sees_or_absent(conn, &cookbook_id, &caller.person_id, no_such_branch)?;
            let attempt_lineage: String = conn
                .query_row(
                    "SELECT lineage_id FROM attempts WHERE id = ?1",
                    params![attempt_id],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;
            if lineage_id != attempt_lineage {
                return Err(OpError::bad_request(
                    "that Branch is not a Branch of the recipe this Attempt cooked",
                ));
            }

            let stored: String = conn
                .query_row(
                    "SELECT content FROM versions WHERE id = ?1",
                    params![head_version_id],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot read Version: {e}")))?;
            let content = serde_json::from_str::<Value>(&stored)
                .map_err(|e| OpError::internal(format!("cannot read Version content: {e}")))?;

            // The name the head Version carries, if any. Carried through the
            // save below because a promotion inside the collapse window folds
            // into that very Version, and a save naming nothing writes its name
            // away — so promoting a picture into a Version somebody had named
            // would quietly un-name it.
            let head_name: Option<String> = conn
                .query_row(
                    "SELECT name FROM branch_versions \
                      WHERE branch_id = ?1 ORDER BY sequence DESC LIMIT 1",
                    params![branch_id],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot read Version name: {e}")))?;

            Ok((content, head_name))
        })?;
        let (content, head_name) = content;

        // The edit itself: the head Version as it stands with one photo
        // changed. `save_recipe_version` re-parses this whole shape, so
        // nothing here has to be trusted.
        let mut edited = content.clone();
        match step_index {
            None => {
                // `edited["main_photo"] = …` would panic where a Version's
                // content is not an object at all — a damaged row is a failure
                // to report, never a crash.
                edited
                    .as_object_mut()
                    .ok_or_else(|| OpError::internal("a Version's content is not readable"))?
                    .insert("main_photo".into(), json!(photograph_id));
            }
            Some(index) => {
                let steps = edited["steps"]
                    .as_array_mut()
                    .ok_or_else(|| OpError::internal("a Version has no steps"))?;
                let step = usize::try_from(index)
                    .ok()
                    .and_then(|index| steps.get_mut(index))
                    .ok_or_else(|| {
                        OpError::bad_request("step_index is out of range for this recipe")
                    })?;
                if step["kind"] != json!("step") {
                    return Err(OpError::bad_request(
                        "step_index names a section heading rather than a Step",
                    ));
                }
                step["photo"] = json!(photograph_id);
            }
        }

        self.save_recipe_version(
            caller,
            branch_id,
            &edited,
            head_name.as_deref(),
            change_note,
            None,
            None,
        )
        .map(promotion_answer)
    }

    /// Write this cooking's **As Cooked**: the complete recipe state the cook
    /// actually cooked, held only where it differed from the Version they
    /// started from (ADR 0005).
    ///
    /// It is not a record of what changed. What is stored is a whole recipe —
    /// ordinary Ingredient Lines and ordinary Step text, in the same shape a
    /// Version takes, going through the same `parse_recipe_content` — so a
    /// cook who added a line, removed one, or grew a step has said so in the
    /// only vocabulary Kamosu has (ADR 0002). `None` clears it.
    ///
    /// **Cooked as written stores nothing, and that is enforced here rather
    /// than trusted to the screen.** A Version is named by a fingerprint of
    /// its content, so content identical to the Version this Attempt pinned to
    /// fingerprints to that same Version — and the column is set to NULL
    /// instead. A client that helpfully posts the whole recipe back unchanged
    /// on every keystroke therefore stores no As Cooked at all, which is the
    /// overwhelming majority of cookings and the reason the common case is
    /// free.
    ///
    /// **No Reading is computed here**, unlike `save_recipe_version`. Reading
    /// a line is work, this runs while somebody is typing at a stove, and
    /// nothing consumes an As Cooked's Readings: the cooking screen draws
    /// which Ingredients a Step uses off the pinned Version, because rewriting
    /// *4 tbsp* as *2 tbsp* does not change which step uses the soy sauce. The
    /// Readings arrive at Promotion, from `save_recipe_version`, on the one
    /// path where they are actually read.
    pub fn set_as_cooked(
        &self,
        person_id: &str,
        attempt_id: &str,
        content: Option<&Value>,
        written_at: Option<&str>,
    ) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let state = held_attempt_state(conn, attempt_id, person_id, written_at)?;
            // What the cook did last is what stands (#833): an As Cooked held
            // on the phone, older than anything done to the cooking on another
            // device since (a finish, a move, a note, another As Cooked),
            // changes nothing. On a cooking written finished by its own held
            // start, the phone's As Cooked from before that finish still
            // lands, as its moves do, unless another As Cooked is newer.
            let moment = written_moment(conn, written_at)?;
            let newer = if state
                .finish_awaited_at
                .as_deref()
                .is_some_and(|awaited| moment.as_str() <= awaited)
            {
                state.as_cooked_written_at.as_deref()
            } else {
                Some(state.touched_at.as_str())
            };
            if written_at.is_some() && newer.is_some_and(|newer| moment.as_str() < newer) {
                return attempt_by_id(conn, attempt_id);
            }

            // The Version cooked, as it is actually stored, compared WORD FOR
            // WORD. Both sides go through `parse_recipe_content` first, so the
            // comparison is between two recipes rather than between two
            // encodings of one — whatever normalising the parser does, it does
            // to the input and to what is on disk alike.
            //
            // #58 wrote it this way because comparing ids was, at the time,
            // wrong: `nutrition` had been added to the recipe (#72) and a
            // Version saved before that day fingerprinted without it, so an
            // identical cooking compared unequal and stored a whole recipe for
            // itself — the one thing ADR 0005 promises never happens. ADR 0038
            // has since removed that whole class of mismatch, and the ids
            // would now answer identically. This stays as it is because it
            // costs one parse and does not lean on the invariant holding.
            let stored = conn
                .query_row(
                    "SELECT content FROM versions WHERE id = ?1",
                    params![state.version_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read the Version cooked: {e}")))?
                .and_then(|stored| serde_json::from_str::<Value>(&stored).ok())
                .unwrap_or(Value::Null);
            // The pictures of what was cooked, and of the recipe it was cooked
            // on while the cook still sees that: a phone that started offline
            // sends the photo its own copy held, replaced since or not.
            let cooked_on: Option<String> = conn
                .query_row(
                    &format!(
                        "SELECT branches.id FROM attempts \
                           JOIN branches ON branches.id = attempts.branch_id \
                          WHERE attempts.id = ?1 AND {}",
                        visible_to("branches", "?2")
                    ),
                    params![attempt_id, person_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read the recipe cooked: {e}")))?;
            // And of what was written down already, which keeping it on the
            // recipe may have given that recipe's pictures.
            let written_before: Value = conn
                .query_row(
                    "SELECT versions.content FROM attempts \
                       JOIN versions ON versions.id = attempts.as_cooked_version_id \
                      WHERE attempts.id = ?1",
                    params![attempt_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read the As Cooked: {e}")))?
                .and_then(|content| serde_json::from_str(&content).ok())
                .unwrap_or(Value::Null);
            let held = |link: &str| match &cooked_on {
                _ if content_shows_photograph(&stored, link)
                    || content_shows_photograph(&written_before, link) =>
                {
                    Ok(true)
                }
                Some(branch_id) => branch_names_photo(conn, branch_id, link),
                None => Ok(false),
            };
            let cooked_content =
                parse_recipe_content(&without_stale_photo_links(&stored, held)?).ok();
            let written = match content {
                None | Some(Value::Null) => None,
                Some(value) => {
                    let content = parse_recipe_content(&without_stale_photo_links(value, held)?)?;
                    ensure_may_name_photographs(conn, person_id, &content, held)?;
                    Some(content)
                }
            };
            let cooked_from = cooked_content.as_ref().map(canonical_json);

            // The cooking screen sends a Step as its words alone (#832), so a
            // Step the cook left its photo off keeps the one it was cooked
            // with. Otherwise a cooking as written would differ by its
            // pictures alone, and a kept one would take them off the recipe.
            let written = written.map(|content| match &cooked_content {
                Some(cooked) => stored_version(&with_the_step_photos_cooked(
                    &whole_where_cut(content, cooked),
                    cooked,
                )),
                None => stored_version(&content),
            });

            let as_cooked_version_id = match &written {
                None => None,
                // Cooked as written after all, so nothing is stored — however
                // faithfully the screen posted the recipe back.
                Some((_, content_text)) if Some(content_text) == cooked_from.as_ref() => None,
                Some((version_id, content_text)) => {
                    conn.execute(
                        "INSERT OR IGNORE INTO versions (id, content) VALUES (?1, ?2)",
                        params![version_id, content_text],
                    )
                    .map_err(|e| OpError::internal(format!("cannot record As Cooked: {e}")))?;
                    Some(version_id.clone())
                }
            };

            conn.execute(
                "UPDATE attempts SET as_cooked_version_id = ?2, as_cooked_written_at = ?3 \
                  WHERE id = ?1",
                params![attempt_id, as_cooked_version_id, moment],
            )
            .map_err(|e| OpError::internal(format!("cannot record As Cooked: {e}")))?;

            // Writing down what you did is an action like any other, so the
            // three-day resume window counts from it. Once finished there is
            // nothing to resume, and correcting the record a week later must
            // not pretend otherwise.
            if state.finished_at.is_none() {
                touch_attempt_at(conn, attempt_id, &moment)?;
            }
            attempt_by_id(conn, attempt_id)
        })
    }

    /// Say that the words this cooking used belong in the diary and **not** in
    /// the recipe — or take that back (#58).
    ///
    /// It answers the offer, and nothing else: the As Cooked stays exactly
    /// where it is, because declining is a decision about the recipe and the
    /// cooking record is untouched by it. Kept because a question already
    /// answered, asked twice, is a nag — the same reason declining Meaning
    /// Search is remembered rather than re-offered.
    pub fn decline_promotion(
        &self,
        person_id: &str,
        attempt_id: &str,
        declined: bool,
    ) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            attempt_state_owned_by(conn, attempt_id, person_id)?;
            conn.execute(
                if declined {
                    "UPDATE attempts SET promotion_declined_at = \
                        strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1"
                } else {
                    "UPDATE attempts SET promotion_declined_at = NULL WHERE id = ?1"
                },
                params![attempt_id],
            )
            .map_err(|e| OpError::internal(format!("cannot record the answer: {e}")))?;
            attempt_by_id(conn, attempt_id)
        })
    }

    /// **Promotion**: an As Cooked becoming an ordinary Version on a Branch
    /// (ADR 0005). The point at which an Attempt's freedoms end and the
    /// recipe's rules begin.
    ///
    /// It is mechanical, and it is mechanical because there is nothing to do.
    /// The As Cooked is already a complete recipe state, already stored in
    /// `versions`, already named by its own fingerprint — so promoting appends
    /// a `branch_versions` row naming a Version that has existed since the
    /// cook wrote it at the stove. Nothing is retyped and no identity is
    /// minted, exactly as ADR 0005 predicted when it chose to reuse the
    /// Version's shape rather than model a deviation twice.
    ///
    /// It goes through `save_recipe_version` for the same reason
    /// `promote_attempt_photograph` does: this is **an ordinary edit of the
    /// recipe**, so it inherits the whole of one — the collapse window,
    /// Readings carried forward and unread lines read, the language offer, and
    /// taking a **Copy** where the Branch was written under another Hand. A
    /// Branch held by a Kitchen the caller does not cook in is refused as
    /// absent (#100).
    ///
    /// **Promoting from an Attempt against an older Version is not a merge.**
    /// `save_recipe_version` appends onto wherever the Branch stands now, so
    /// cooking Tuesday's text and promoting on Friday writes Friday's recipe
    /// with your words in it — one Version, appended, the way any edit would
    /// be. No words are reconciled, because ADR 0004 refuses to combine two
    /// states and this is not an exception to that. The pictures come from
    /// the head (#832) because they are not the cooking's to change: a cook
    /// at the stove writes words, the screen sends no Step photo at all, and
    /// a photo is exact by its contents, with nothing to read or reconcile.
    /// A Step reworded past what Pairing reads as the same Step is a new
    /// Step, and carries no photo.
    ///
    /// **The Attempt keeps its words.** It keeps its As Cooked's text and
    /// keeps pinning to the Version it cooked, so the diary goes on saying
    /// truthfully what happened that afternoon. Where the recipe's pictures
    /// complete the As Cooked, the Attempt names the Version kept once the
    /// save has succeeded. Whether
    /// an As Cooked has already been promoted needs no flag: its `version_id`
    /// is either in the Branch's chain or it is not.
    pub fn promote_as_cooked(
        &self,
        caller: &Caller,
        attempt_id: &str,
        branch_id: &str,
        name: Option<&str>,
        change_note: Option<&str>,
    ) -> Result<Value, OpError> {
        let content = self.db().with_conn(|conn| {
            // Yours to promote from. An Attempt is a private record, and
            // reaching into somebody else's for the words they cooked is not a
            // promotion.
            attempt_state_owned_by(conn, attempt_id, &caller.person_id)?;

            let (lineage_id, as_cooked_version_id): (String, Option<String>) = conn
                .query_row(
                    "SELECT lineage_id, as_cooked_version_id FROM attempts WHERE id = ?1",
                    params![attempt_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;

            let as_cooked_version_id = as_cooked_version_id.ok_or_else(|| {
                OpError::bad_request("this cooking has no As Cooked — it was cooked as written")
            })?;

            // The recipe promoted into must be the dish that was cooked, on a
            // Branch one of the caller's Kitchens holds, checked in that order
            // for the reason `promote_attempt_photograph` records next door.
            let (branch_lineage, cookbook_id): (String, String) = conn
                .query_row(
                    "SELECT lineage_id, cookbook_id FROM branches WHERE id = ?1",
                    params![branch_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?
                .ok_or_else(no_such_branch)?;
            ensure_sees_or_absent(conn, &cookbook_id, &caller.person_id, no_such_branch)?;
            if branch_lineage != lineage_id {
                return Err(OpError::bad_request(
                    "that Branch is not a Branch of the recipe this Attempt cooked",
                ));
            }

            let content_of = |version_id: &str, what: &str| -> Result<Value, OpError> {
                let stored: String = conn
                    .query_row(
                        "SELECT content FROM versions WHERE id = ?1",
                        params![version_id],
                        |row| row.get(0),
                    )
                    .map_err(|e| OpError::internal(format!("cannot read {what}: {e}")))?;
                serde_json::from_str::<Value>(&stored)
                    .map_err(|e| OpError::internal(format!("cannot read {what} content: {e}")))
            };
            let as_cooked = content_of(&as_cooked_version_id, "As Cooked")?;
            let cooked_version_id: String = conn
                .query_row(
                    "SELECT version_id FROM attempts WHERE id = ?1",
                    params![attempt_id],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;
            let cooked_from = content_of(&cooked_version_id, "the Version cooked")?;
            let head_version_id: String = conn
                .query_row(
                    "SELECT head_version_id FROM branches WHERE id = ?1",
                    params![branch_id],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot read Branch head: {e}")))?;
            let head = content_of(&head_version_id, "the recipe")?;

            // The pictures are the recipe's, not the cooking's (#832): the
            // head as it stands now gives them, and the words stay the cook's.
            let content = with_the_recipes_pictures(&as_cooked, &cooked_from, &head);
            // An As Cooked from before ids were checked may hold a link on a
            // Step the recipe no longer has (#857).
            let content =
                with_photo_links_where(&content, |link| Ok(photographs::is_photograph_id(link)))?;
            let completed = content != as_cooked;
            Ok((content, cooked_version_id, completed))
        })?;
        let (content, cooked_version_id, completed) = content;

        // An ordinary save of an ordinary recipe. Deliberately not inside the
        // connection above: `save_recipe_version` takes the database itself.
        //
        // It starts from the Version cooked, not the head (#832), so the
        // guard #536 put on a stale tab's save applies: it folds into
        // nothing saved since the cooking started, inside the hour too. A
        // promotion onto the Version cooked may still fold into it (#209),
        // and a name it leaves out is the one that Version keeps (#165).
        let saved = self.save_recipe_version(
            caller,
            branch_id,
            &content,
            name,
            change_note,
            None,
            Some(&cooked_version_id),
        )?;

        // Where the recipe's pictures completed the As Cooked, the Attempt
        // names the Version kept, once it is kept: a kept cooking is known by
        // its As Cooked standing in the chain, which the promotion band, the
        // Thread and ratings all ask. Same words, so the diary still says
        // what was cooked. Pictures alone were all it changed when that
        // Version is the one cooked, and then it stores nothing, as
        // `set_as_cooked` would.
        if completed && let Some(kept) = saved["version_id"].as_str() {
            let kept = (kept != cooked_version_id).then_some(kept);
            self.db().with_conn(|conn| {
                let kept_on = saved["branch_id"].as_str().unwrap_or(branch_id);
                withhold_from_cooking(conn, &caller.person_id, attempt_id, &content, kept_on)?;
                conn.execute(
                    "UPDATE attempts SET as_cooked_version_id = ?2 WHERE id = ?1",
                    params![attempt_id, kept],
                )
                .map_err(|e| OpError::internal(format!("cannot record As Cooked: {e}")))
            })?;
        }
        Ok(promotion_answer(saved))
    }

    /// Read the caller's own In Progress Attempt for a Lineage, if any —
    /// how two devices cooking the same dish stay in step (the last one to
    /// call `advance_attempt` is where the cook is), and whether resuming
    /// should still be offered. Scoped to the caller's own Attempts alone,
    /// so this needs no membership check of its own: whoever holds one
    /// already passed it when they started.
    pub fn get_current_attempt(&self, person_id: &str, lineage_id: &str) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            Ok(json!({ "attempt": in_progress_attempt(conn, lineage_id, person_id)? }))
        })
    }

    /// **The cooking diary** (#60): every Attempt this Person has made, newest
    /// first, whatever recipe it was against.
    ///
    /// Sorted by date rather than by recipe, which is the whole of why this
    /// exists as a screen: *what did I cook that week* is a question the shelf
    /// cannot answer however it is filtered. Cookings nobody ever finished are
    /// in it beside the finished ones, because starting is what makes a
    /// cooking real (ADR 0010).
    ///
    /// Scoped to the caller's own Attempts and so needing no membership check
    /// of its own — whoever holds one already passed it when they started, the
    /// same reasoning `get_current_attempt` runs on. The recipe named beside
    /// each entry is a second question, and that one is asked once per
    /// *Lineage* rather than once per Attempt: cooking the katsu curry twenty
    /// times is twenty lines of one diary and one recipe to look up.
    ///
    /// Unbounded on purpose. A cap here would silently stop answering the
    /// question the screen exists for — "and before that?" — and this is a
    /// personal library: the real one is 86 recipes, and a lifetime of cooking
    /// them is a few thousand rows.
    pub fn list_attempts(&self, person_id: &str) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let reading_language = reading_language_of(conn, person_id)?;
            let mut statement = conn
                .prepare(&format!(
                    "SELECT {ATTEMPT_COLUMNS} FROM attempts WHERE person_id = ?1 \
                     ORDER BY created_at DESC, id DESC"
                ))
                .map_err(|e| OpError::internal(format!("cannot read the diary: {e}")))?;
            let mut entries: Vec<Value> = statement
                .query_map(params![person_id], attempt_row)
                .map_err(|e| OpError::internal(format!("cannot read the diary: {e}")))?
                .collect::<Result<_, _>>()
                .map_err(|e| OpError::internal(format!("cannot read the diary: {e}")))?;
            for entry in &mut entries {
                measure_as_cooked(conn, entry)?;
            }

            // Keyed by Lineage, the Version cooked and the Language it was
            // cooked in, because those are what the answer turns on: a Lineage
            // that has left the shelf is titled from the Version, two Attempts
            // on one Lineage can be pinned to different Versions, and one
            // Version can be cooked in two Languages (#883).
            let mut looked_up: HashMap<(String, String, Option<String>), Value> = HashMap::new();
            for entry in &mut entries {
                let lineage_id = entry["lineage_id"]
                    .as_str()
                    .expect("lineage_id is always a string")
                    .to_string();
                let version_id = entry["version_id"]
                    .as_str()
                    .expect("version_id is always a string")
                    .to_string();
                let recorded = recorded_language(conn, entry["id"].as_str().unwrap_or_default())?;
                let key = (lineage_id, version_id, recorded);
                let recipe = match looked_up.get(&key) {
                    Some(known) => known.clone(),
                    None => {
                        let found = diary_recipe(
                            conn,
                            person_id,
                            &reading_language,
                            &key.0,
                            &key.1,
                            key.2.clone(),
                        )?;
                        looked_up.insert(key, found.clone());
                        found
                    }
                };
                entry["unkept"] = diary_unkept(conn, person_id, entry, &recipe["branch_id"])?;
                entry["recipe"] = recipe;
            }
            Ok(json!({ "attempts": entries }))
        })
    }
}

/// The Lineage and head Version of a Branch the Person may see, or `None` for
/// one deleted or out of their sight, which answer alike (ADR 0040).
fn recipe_in_sight(
    conn: &Connection,
    person_id: &str,
    branch_id: &str,
) -> Result<Option<(String, String)>, OpError> {
    let found: Option<(String, String, String)> = conn
        .query_row(
            "SELECT lineage_id, cookbook_id, head_version_id FROM branches WHERE id = ?1",
            params![branch_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;
    let Some((lineage_id, cookbook_id, head_version_id)) = found else {
        return Ok(None);
    };
    Ok(sees_cookbook(conn, &cookbook_id, person_id)?.then_some((lineage_id, head_version_id)))
}

/// Where a cooking that waited on a phone with no network lands when its
/// recipe has since been deleted or gone out of its cook's sight (#537): on
/// the Lineage and Version the phone named, which outlive every Branch that
/// held them. A Branch still standing must be of that Lineage, so naming one
/// cannot pin a cooking to another dish. The Version must be one a Branch of
/// that Lineage holds, or held when it was deleted (#857): the diary shows
/// its title and its lines, so a Version's id alone would otherwise read
/// another household's recipe. Anything else answers as the Branch does.
fn cooked_where_the_recipe_was(
    conn: &Connection,
    branch_id: &str,
    lineage_id: &str,
    version_id: &str,
) -> Result<(String, String), OpError> {
    let standing: Option<String> = conn
        .query_row(
            "SELECT lineage_id FROM branches WHERE id = ?1",
            params![branch_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;
    if standing.is_some_and(|standing| standing != lineage_id) {
        return Err(no_such_branch());
    }
    let held: bool = conn
        .query_row(
            &format!(
                "SELECT EXISTS (SELECT 1 FROM branches \
                                  JOIN {VERSIONS_HELD} AS held ON held.branch_id = branches.id \
                                 WHERE branches.lineage_id = ?1 AND held.version_id = ?2) \
                     OR EXISTS (SELECT 1 FROM deleted_recipe_versions \
                                 WHERE lineage_id = ?1 AND version_id = ?2)"
            ),
            params![lineage_id, version_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read Version: {e}")))?;
    if !held {
        return Err(no_such_branch());
    }
    Ok((lineage_id.to_string(), version_id.to_string()))
}

/// The Attempt state every write Operation on it needs before doing
/// anything else: what it was pinned to, and whether it has already
/// finished. Not the full read shape `attempt_by_id` answers — just enough
/// to decide whether the caller may act at all.
struct AttemptState {
    version_id: String,
    finished_at: Option<String>,
    /// When the cook last moved: the Step, the ticks or the Yield (#77).
    moved_at: Option<String>,
    /// When the As Cooked was last written (#833).
    as_cooked_written_at: Option<String>,
    /// The finish a cooking written finished by its own held start waits for
    /// (#833); moves made before it still land.
    finish_awaited_at: Option<String>,
    /// The last time anything was done to it, on any device: started or
    /// taken up, moved, written, finished (#833).
    touched_at: String,
}

/// Look up an Attempt's state and prove the caller owns it — the one check
/// `advance_attempt`, `finish_attempt`, `edit_attempt` and `delete_attempt`
/// all open with, since an Attempt is a private diary until its cook says
/// otherwise (ADR 0005): no Kitchen membership substitutes for it.
fn attempt_state_owned_by(
    conn: &Connection,
    attempt_id: &str,
    person_id: &str,
) -> Result<AttemptState, OpError> {
    let (owner_id, state): (String, AttemptState) = conn
        .query_row(
            "SELECT person_id, version_id, finished_at, moved_at, as_cooked_written_at, \
                    finish_awaited_at, \
                    max(last_action_at, coalesce(finished_at, ''), coalesce(moved_at, ''), \
                        coalesce(note_written_at, ''), coalesce(rating_written_at, ''), \
                        coalesce(photographs_written_at, ''), \
                        coalesce(as_cooked_written_at, '')) \
               FROM attempts WHERE id = ?1",
            params![attempt_id],
            |row| {
                Ok((
                    row.get(0)?,
                    AttemptState {
                        version_id: row.get(1)?,
                        finished_at: row.get(2)?,
                        moved_at: row.get(3)?,
                        as_cooked_written_at: row.get(4)?,
                        finish_awaited_at: row.get(5)?,
                        touched_at: row.get(6)?,
                    },
                ))
            },
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?
        .ok_or_else(no_such_attempt)?;
    // An Attempt Kamosu found from an id the caller named, so somebody else's
    // answers exactly as an id naming nothing does (ADR 0040). An Attempt is a
    // private record, and whose it is is no part of the answer.
    if owner_id != person_id {
        return Err(no_such_attempt());
    }
    Ok(state)
}

/// [`attempt_state_owned_by`] for a write that says when it was made
/// (#833). A cooking thrown away after that moment answers as absent with the
/// reason `thrown_away_since`, so a phone drops the write rather than sending
/// the cooking again: it was thrown away after the cook last touched it there.
/// Thrown away before it, or never known, it answers as absent plainly.
fn held_attempt_state(
    conn: &Connection,
    attempt_id: &str,
    person_id: &str,
    written_at: Option<&str>,
) -> Result<AttemptState, OpError> {
    let refused = match attempt_state_owned_by(conn, attempt_id, person_id) {
        Ok(state) => return Ok(state),
        Err(refused) => refused,
    };
    let Some(written_at) = written_at else {
        return Err(refused);
    };
    let deleted_at: Option<String> = conn
        .query_row(
            "SELECT deleted_at FROM deleted_attempts WHERE id = ?1 AND person_id = ?2",
            params![attempt_id, person_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;
    let moment = written_moment(conn, Some(written_at))?;
    match deleted_at {
        Some(deleted_at) if moment <= deleted_at => Err(thrown_away_since()),
        _ => Err(refused),
    }
}

/// What a write to a cooking thrown away after it was made is answered (#833).
pub const THROWN_AWAY_SINCE: &str = "thrown_away_since";

fn thrown_away_since() -> OpError {
    OpError {
        reason: Some(THROWN_AWAY_SINCE),
        ..OpError::not_found("no such Attempt: it was thrown away after this was written")
    }
}

/// Whether a cooking can still be resumed: In Progress, and moved on within
/// three days (ADR 0010). A macro only so that `concat!` can take it below.
macro_rules! resumable {
    () => {
        "(attempts.finished_at IS NULL \
          AND julianday('now') - julianday(attempts.last_action_at) <= 3.0)"
    };
}
pub(super) const RESUMABLE: &str = resumable!();

/// Read one Attempt back in the shape `attempt_schema` declares.
/// `resumable` is computed in SQL rather than in Rust: still In Progress
/// and within three days of `last_action_at` (ADR 0010) — the same clock
/// every other timestamp in Kamosu is stamped from, `strftime('now')`.
/// The columns `attempt_row` expects, in exactly this order — shared by every
/// query that reads an Attempt back in `attempt_schema`'s shape, so the one
/// query reading a single Attempt and the one listing a Lineage's worth of
/// them can never drift apart on what "resumable" means or how a Yield or
/// ticked Ingredients are stored.
///
/// The As Cooked arrives as a scalar subquery rather than a join, so that
/// every existing query reading Attempts — one by id, one Lineage's worth, the
/// whole diary — grows it without any of them changing their FROM clause.
pub(super) const ATTEMPT_COLUMNS: &str = concat!(
    "id, lineage_id, person_id, version_id, current_step_index, \
     ticked_ingredients, cooking_yield, note, rating, finished_at, \
     created_at, last_action_at, \
     CASE WHEN ",
    resumable!(),
    " THEN 1 ELSE 0 END AS resumable, \
     photographs, \
     promotion_declined_at, \
     as_cooked_version_id, \
     (SELECT content FROM versions WHERE versions.id = attempts.as_cooked_version_id), \
     (SELECT content FROM versions WHERE versions.id = attempts.version_id \
        AND attempts.as_cooked_version_id IS NOT NULL), \
     ticked_rests"
);

/// One Attempt row, in `ATTEMPT_COLUMNS`' order, read into `attempt_schema`'s
/// shape. `resumable` is computed in SQL rather than in Rust: still In
/// Progress and within three days of `last_action_at` (ADR 0010).
pub(super) fn attempt_row(row: &rusqlite::Row) -> rusqlite::Result<Value> {
    let ticked_ingredients: String = row.get(5)?;
    let ticked_rests: String = row.get(18)?;
    let cooking_yield: Option<String> = row.get(6)?;
    let resumable: i64 = row.get(12)?;
    let photographs: String = row.get(13)?;
    // The As Cooked, served whole (#58, ADR 0005): a screen showing what this
    // cook actually did needs the words, and an As Cooked exists only on the
    // cookings that deviated, so nothing is paid for the common case. `null`
    // where the recipe was cooked as written, which is most of them.
    // The cook said these words belong in the diary and not in the recipe.
    // Served as a plain yes-or-no: when it was decided is Kamosu's business.
    let promotion_declined: Option<String> = row.get(14)?;
    let as_cooked_version_id: Option<String> = row.get(15)?;
    let as_cooked_content: Option<String> = row.get(16)?;
    // The Version this cooking was pinned to — fetched only where there is an
    // As Cooked to read against it, so a cooking that followed the recipe (most
    // of them) parses nothing extra.
    let cooked_from: Option<String> = row.get(17)?;
    let as_cooked = match (as_cooked_version_id, as_cooked_content) {
        (Some(version_id), Some(content)) => {
            let content = serde_json::from_str::<Value>(&content).unwrap_or(Value::Null);
            let against = cooked_from
                .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                .map(|from| as_cooked_against(&from, &content))
                .unwrap_or(Value::Null);
            json!({
                "version_id": version_id,
                "content": content,
                "against": against,
                "promotion_declined": promotion_declined.is_some(),
            })
        }
        _ => Value::Null,
    };
    Ok(json!({
        "as_cooked": as_cooked,
        "id": row.get::<_, String>(0)?,
        "lineage_id": row.get::<_, String>(1)?,
        "person_id": row.get::<_, String>(2)?,
        "version_id": row.get::<_, String>(3)?,
        "current_step_index": row.get::<_, i64>(4)?,
        "ticked_ingredients": serde_json::from_str::<Value>(&ticked_ingredients)
            .unwrap_or(json!([])),
        "ticked_rests": serde_json::from_str::<Value>(&ticked_rests).unwrap_or(json!([])),
        "cooking_yield": cooking_yield
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .unwrap_or(Value::Null),
        "note": row.get::<_, Option<String>>(7)?,
        "rating": row.get::<_, Option<String>>(8)?,
        "finished_at": row.get::<_, Option<String>>(9)?,
        "created_at": row.get::<_, String>(10)?,
        "last_action_at": row.get::<_, String>(11)?,
        "resumable": resumable != 0,
        "photographs": serde_json::from_str::<Value>(&photographs).unwrap_or(json!([])),
    }))
}

/// An As Cooked whose Steps without a photo take the photo of the Step of
/// the Version cooked they pair with (#832, ADR 0019). A photo the As Cooked
/// gives a Step itself is kept.
fn with_the_step_photos_cooked(as_cooked: &Value, cooked_from: &Value) -> Value {
    let mut content = as_cooked.clone();
    let cooked = crate::pairing::Line::list_from(cooked_from, "steps");
    let written = crate::pairing::Line::list_from(as_cooked, "steps");
    for row in crate::pairing::read(&cooked, &cooked, &written) {
        let (Some(cooked_step), Some(written_step)) = (row.mine, row.theirs) else {
            continue;
        };
        let photo = &cooked_from["steps"][cooked_step.index]["photo"];
        let step = &mut content["steps"][written_step.index];
        if step.get("photo").is_none_or(Value::is_null) && !photo.is_null() {
            step["photo"] = photo.clone();
        }
    }
    content
}

/// An As Cooked with the recipe's pictures (#832): the Main Photo of the
/// head, and on each Step the photo of the head's Step it pairs with, read
/// with the Version cooked as the Branch Point (ADR 0019). A Step the cook
/// wrote keeps what the As Cooked gave it, which from the cooking screen is
/// nothing. Every word stays the cook's.
fn with_the_recipes_pictures(as_cooked: &Value, cooked_from: &Value, head: &Value) -> Value {
    let mut content = as_cooked.clone();
    let photo = |value: &Value| value.get("photo").cloned().unwrap_or(Value::Null);
    let main_photo = head.get("main_photo").cloned().unwrap_or(Value::Null);
    if as_cooked.get("main_photo").cloned().unwrap_or(Value::Null) != main_photo {
        content["main_photo"] = main_photo;
    }
    let base = crate::pairing::Line::list_from(cooked_from, "steps");
    let mine = crate::pairing::Line::list_from(head, "steps");
    let theirs = crate::pairing::Line::list_from(as_cooked, "steps");
    for row in crate::pairing::read(&base, &mine, &theirs) {
        let (Some(head_step), Some(cooked_step)) = (row.mine, row.theirs) else {
            continue;
        };
        let wanted = photo(&head["steps"][head_step.index]);
        let step = &mut content["steps"][cooked_step.index];
        if photo(step) != wanted {
            step["photo"] = wanted;
        }
    }
    content
}

/// An As Cooked laid over the Version it was cooked from, by the **same
/// Pairing** two Branches are laid over each other with (ADR 0019, which
/// predicted exactly this: "an As Cooked compares against its starting Version
/// by the same Pairing, so an Attempt's deviations need nothing of their own").
///
/// It is read here, in the Core, and never in a screen. Pairing lines is the
/// one piece of judgement in Kamosu that must give the same answer at both
/// Doors and to every client, and an index-based comparison in a frontend would
/// be wrong the moment a cook adds or drops a line — which they now can.
///
/// The Version cooked is both the base and `mine`, because there is only one
/// history here: the recipe as it stood, and what this cook did to it. So a row
/// reads `same` where the cook left the line alone, `changed` where they
/// rewrote it, `only-mine` where they dropped it, and `only-theirs` where they
/// added one.
fn as_cooked_against(cooked_from: &Value, as_cooked: &Value) -> Value {
    let rows = |field: &str| -> Vec<Value> {
        let base = crate::pairing::Line::list_from(cooked_from, field);
        let theirs = crate::pairing::Line::list_from(as_cooked, field);
        crate::pairing::read(&base, &base, &theirs)
            .iter()
            .map(crate::pairing::Row::to_json)
            .collect()
    };
    json!({ "ingredients": rows("ingredients"), "steps": rows("steps") })
}

/// The three things a rating can say (#59): the cook's decision about next
/// time, not a score. A score invites an average, and ADR 0015 refuses to
/// compute one — three words make that refusal obvious rather than a rule.
const RATINGS: [&str; 3] = ["again", "tweak", "no"];

/// Read a rating off an Operation's input. `Value::Null` clears it; any other
/// value must be one of [`RATINGS`].
fn parse_rating(value: &Value) -> Result<Option<String>, OpError> {
    match value {
        Value::Null => Ok(None),
        Value::String(text) if RATINGS.contains(&text.as_str()) => Ok(Some(text.clone())),
        _ => Err(OpError::bad_request(
            "rating must be one of \"again\", \"tweak\", \"no\", or null",
        )),
    }
}

/// Read the Photographs of one Attempt off an Operation's input: a list of
/// Photograph ids already uploaded, sent whole like the ticked Ingredients
/// beside it rather than added one at a time.
///
/// Each id must name a Photograph this instance actually holds, which a
/// Version's `main_photo` need not (#45): a recipe may arrive in a Bundle
/// short of a picture, whereas an Attempt is only ever written by somebody
/// who just uploaded the picture through this same Door. It must be one the
/// cook may see as well (#857), and either refusal says the same.
fn parse_attempt_photographs(
    conn: &Connection,
    person_id: &str,
    value: &Value,
) -> Result<Vec<String>, OpError> {
    let listed = value
        .as_array()
        .ok_or_else(|| OpError::bad_request("photographs must be an array of Photograph ids"))?;
    let mut photographs: Vec<String> = Vec::with_capacity(listed.len());
    for entry in listed {
        let id = entry
            .as_str()
            .ok_or_else(|| OpError::bad_request("each photograph must be a Photograph id"))?;
        let known: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM photographs WHERE hash = ?1",
                params![id],
                |row| row.get(0),
            )
            .map_err(|e| OpError::internal(format!("cannot read Photograph: {e}")))?;
        if known == 0 {
            return Err(OpError::bad_request(photographs::NO_SUCH_PHOTOGRAPH));
        }
        ensure_may_name_photograph(conn, person_id, id)?;
        // The same picture twice is one picture (ADR 0017), so attaching it
        // twice to one cooking is one attachment.
        if !photographs.iter().any(|held| held == id) {
            photographs.push(id.to_string());
        }
    }
    Ok(photographs)
}

/// What finishing or correcting a cooking may say: each field left out stays
/// as it stood, `Some(Null)` clears it, and anything else sets it.
#[derive(Default, Clone, Copy)]
pub struct Judgement<'a> {
    pub note: Option<&'a Value>,
    pub rating: Option<&'a Value>,
    /// The whole list, replacing what was there.
    pub photographs: Option<&'a Value>,
    /// Pictures to put beside what is already there (#77). A cooking
    /// photographed on the phone and on the iPad, one of them offline, keeps
    /// every picture: sending the whole list from each would leave only
    /// whichever list arrived last.
    pub add_photographs: Option<&'a Value>,
}

impl Judgement<'_> {
    fn is_empty(&self) -> bool {
        self.note.is_none()
            && self.rating.is_none()
            && self.photographs.is_none()
            && self.add_photographs.is_none()
    }
}

/// Write what a cook's judgement is made of — a note, a rating and
/// Photographs, whole or added to — onto one Attempt. `None` leaves a field
/// as it stood.
///
/// Shared by `finish_attempt` and `edit_attempt` rather than written twice:
/// filling these in at the stove and correcting them a week later are the
/// same act on the same fields, and two copies of this would eventually
/// disagree about what a rating may be.
///
/// `moment` is when this was written (#537). The note, the rating and the
/// list of Photographs each remember when they were last written, and one
/// written before that is left as it stands, each on its own: a rating held
/// offline still lands after a newer note from the iPad. Pictures *added*
/// always land, as adding is meant to: a list sent whole from another device
/// never knew of the picture this phone took, so it is no reason to lose it.
fn write_attempt_judgement(
    conn: &Connection,
    person_id: &str,
    attempt_id: &str,
    judgement: &Judgement<'_>,
    moment: &str,
) -> Result<(), OpError> {
    let Judgement {
        note,
        rating,
        photographs,
        add_photographs,
    } = *judgement;
    if let Some(value) = note {
        let stored = match value {
            Value::Null => None,
            Value::String(text) => Some(required_text(text, "note")?.to_string()),
            _ => return Err(OpError::bad_request("note must be a string or null")),
        };
        conn.execute(
            "UPDATE attempts SET note = ?2, note_written_at = ?3 \
              WHERE id = ?1 AND (note_written_at IS NULL OR note_written_at <= ?3)",
            params![attempt_id, stored, moment],
        )
        .map_err(|e| OpError::internal(format!("cannot save note: {e}")))?;
    }
    if let Some(value) = rating {
        let stored = parse_rating(value)?;
        conn.execute(
            "UPDATE attempts SET rating = ?2, rating_written_at = ?3 \
              WHERE id = ?1 AND (rating_written_at IS NULL OR rating_written_at <= ?3)",
            params![attempt_id, stored, moment],
        )
        .map_err(|e| OpError::internal(format!("cannot save rating: {e}")))?;
    }
    if let Some(value) = photographs {
        let stored = match value {
            Value::Null => Vec::new(),
            other => parse_attempt_photographs(conn, person_id, other)?,
        };
        let stored = serde_json::to_string(&stored).expect("serialisable Photograph ids");
        conn.execute(
            "UPDATE attempts SET photographs = ?2, photographs_written_at = ?3 \
              WHERE id = ?1 AND (photographs_written_at IS NULL OR photographs_written_at <= ?3)",
            params![attempt_id, stored, moment],
        )
        .map_err(|e| OpError::internal(format!("cannot save Photographs: {e}")))?;
    }
    if let Some(value) = add_photographs {
        let adding = match value {
            Value::Null => Vec::new(),
            other => parse_attempt_photographs(conn, person_id, other)?,
        };
        let mut held = attempt_photographs(conn, attempt_id)?;
        for id in adding {
            if !held.contains(&id) {
                held.push(id);
            }
        }
        let stored = serde_json::to_string(&held).expect("serialisable Photograph ids");
        // Always added, and the list counts as written then, so an older list
        // sent whole afterwards does not take the new picture away.
        conn.execute(
            "UPDATE attempts SET photographs = ?2, \
                    photographs_written_at = max(coalesce(photographs_written_at, ?3), ?3) \
              WHERE id = ?1",
            params![attempt_id, stored, moment],
        )
        .map_err(|e| OpError::internal(format!("cannot save Photographs: {e}")))?;
    }
    Ok(())
}

/// The Photograph ids one Attempt carries.
fn attempt_photographs(conn: &Connection, attempt_id: &str) -> Result<Vec<String>, OpError> {
    let stored: String = conn
        .query_row(
            "SELECT photographs FROM attempts WHERE id = ?1",
            params![attempt_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?
        .ok_or_else(no_such_attempt)?;
    Ok(serde_json::from_str(&stored).unwrap_or_default())
}

fn attempt_by_id(conn: &Connection, id: &str) -> Result<Value, OpError> {
    let mut attempt = conn
        .query_row(
            &format!("SELECT {ATTEMPT_COLUMNS} FROM attempts WHERE id = ?1"),
            params![id],
            attempt_row,
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?
        .ok_or_else(no_such_attempt)?;
    measure_as_cooked(conn, &mut attempt)?;
    Ok(attempt)
}

/// Lay beside an Attempt's As Cooked its lines read and measured for its cook,
/// at the Yield the cooking holds (#713). Nothing where the cooking followed
/// the recipe. Only the cook is ever served an As Cooked, so the cook is the
/// reader.
pub(super) fn measure_as_cooked(conn: &Connection, attempt: &mut Value) -> Result<(), OpError> {
    if attempt["as_cooked"].is_null() {
        return Ok(());
    }
    let person_id = attempt["person_id"]
        .as_str()
        .expect("person_id is always a string");
    let version_id = attempt["version_id"]
        .as_str()
        .expect("version_id is always a string");
    let language = cooked_language(
        conn,
        recorded_language(conn, attempt["id"].as_str().unwrap_or_default())?,
        person_id,
        attempt["lineage_id"].as_str().unwrap_or_default(),
        version_id,
        &version_content(conn, version_id)?,
    )?;
    // The corrections by hand of the recipe it was cooked on (#849). A
    // cooking from before #883 names none, and takes the oldest recipe of its
    // Lineage that holds the Version, as its Language is asked of them.
    let cooked_on: Option<String> = conn
        .query_row(
            "SELECT COALESCE(attempts.branch_id, \
                    (SELECT branches.id FROM branches \
                       JOIN branch_versions ON branch_versions.branch_id = branches.id \
                      WHERE branches.lineage_id = attempts.lineage_id \
                        AND branch_versions.version_id = attempts.version_id \
                      ORDER BY branches.created_at, branches.id LIMIT 1)) \
               FROM attempts WHERE id = ?1",
            params![attempt["id"].as_str().unwrap_or_default()],
            |row| row.get(0),
        )
        .optional()
        .map(Option::flatten)
        .map_err(|e| OpError::internal(format!("cannot read the cooking's recipe: {e}")))?;
    let measured = as_cooked_measured(
        conn,
        version_id,
        &language,
        cooked_on.as_deref().unwrap_or_default(),
        &attempt["as_cooked"]["content"],
        &Reader::of(conn, person_id)?,
        &attempt["cooking_yield"],
    )?;
    attempt["as_cooked"]["readings"] = json!(measured.readings);
    attempt["as_cooked"]["measured"] = json!({
        "ingredients": measured.ingredients,
        "not_scaled": measured.not_scaled,
        "scaled_to": measured.scaled_to,
    });
    Ok(())
}

/// The recipe one diary entry was cooked from: which Branch it opens, and
/// what to call it (#60).
///
/// Two answers, and which one is given turns on a single question — is this
/// Lineage still on the caller's shelf?
///
/// - **It is.** The entry opens the Branch the shelf's own card would open —
///   the one written in the reader's Language, else the oldest — and is
///   titled as that Branch is titled *now*. A recipe you renamed on Tuesday
///   is the recipe you renamed on Tuesday, on every screen that shows it.
/// - **It is not** — the caller left the Kitchen holding it, and leaving is
///   not a deletion (#32's story 20). Then there is no Branch to open, and the
///   title comes off the Version actually cooked: the name it was known by.
///   This is the rule #52 already settled for a Related Recipe whose other end
///   has left the shelf — text is better than a pointer that opens nothing.
fn diary_recipe(
    conn: &Connection,
    person_id: &str,
    reading_language: &str,
    lineage_id: &str,
    version_id: &str,
    recorded: Option<String>,
) -> Result<Value, OpError> {
    let on_the_shelf: Option<(String, Option<String>)> = conn
        .query_row(
            &format!(
                "SELECT branches.id, json_extract(versions.content, '$.title') \
                   FROM branches \
                   JOIN versions ON versions.id = branches.head_version_id \
                  WHERE {} AND branches.lineage_id = ?2 \
                  ORDER BY (branches.language = ?3) DESC, {} \
                  LIMIT 1",
                visible_to("branches", "?1"),
                own_first("branches", "?1"),
            ),
            params![person_id, lineage_id, reading_language],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read the cooked Recipe: {e}")))?;

    // What the Version COOKED says it makes, off that Version rather than the
    // shelf's head, so a recipe edited since still says what it said then
    // beside how much was cooked (#109).
    let cooked: Value = conn
        .query_row(
            "SELECT content FROM versions WHERE id = ?1",
            params![version_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read the Version cooked: {e}")))?
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null);
    let language = cooked_language(conn, recorded, person_id, lineage_id, version_id, &cooked)?;

    // `title` is an `Option` only because reading it out of JSON is: every
    // Version carries a non-empty title by construction (`parse_recipe_content`
    // refuses one without), so the empty string below is the shape of a
    // hand-edited database rather than anything a Door can produce.
    let (branch_id, title) = match on_the_shelf {
        Some((branch_id, title)) => (Some(branch_id), title),
        None => (None, cooked["title"].as_str().map(str::to_string)),
    };
    Ok(json!({
        "branch_id": branch_id,
        "title": title.unwrap_or_default(),
        "written_yield": cooked["yield"],
        "yield_nouns": yield_nouns_of(&cooked["yield"], &language),
    }))
}

/// The Language a cooking recorded when it was written (#883), or none for
/// one written before that, or whose Branch no longer held its Version.
fn recorded_language(conn: &Connection, attempt_id: &str) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT language FROM attempts WHERE id = ?1",
        params![attempt_id],
        |row| row.get(0),
    )
    .optional()
    .map(Option::flatten)
    .map_err(|e| OpError::internal(format!("cannot read the cooking's Language: {e}")))
}

/// The Language the Version cooked is written in, for its Yield's noun (#737)
/// and its As Cooked's Readings.
///
/// The cooking's own record says first (#883): the Language the Branch it
/// was cooked on read the Version in then, moved since only by setting that
/// Branch's Language. A Version is its content (ADR 0004), so another recipe
/// written alike, or a variation, holds the same one and may say another
/// Language of it, and the record keeps the cooking out of theirs once its
/// own recipe is gone.
///
/// A cooking with no record falls back. This asks the Branches of this
/// recipe the cook sees, their own first. A Branch holding it twice had its
/// Language set, and the later occurrence says. Where the cook sees none,
/// the Version's stored Reading Languages keep its interpretation available
/// to the diary.
fn cooked_language(
    conn: &Connection,
    recorded: Option<String>,
    person_id: &str,
    lineage_id: &str,
    version_id: &str,
    content: &Value,
) -> Result<String, OpError> {
    if let Some(recorded) = recorded {
        return Ok(recorded);
    }
    let on_a_branch: Option<String> = conn
        .query_row(
            &format!(
                "SELECT CASE WHEN branches.head_version_id = ?3 THEN branches.language ELSE COALESCE(branch_versions.language, branches.language) END \
                   FROM branch_versions \
                   JOIN branches ON branches.id = branch_versions.branch_id \
                  WHERE branches.lineage_id = ?2 AND {} \
                    AND branch_versions.version_id = ?3 \
                  ORDER BY {}, branch_versions.sequence DESC LIMIT 1",
                visible_to("branches", "?1"),
                own_first("branches", "?1"),
            ),
            params![person_id, lineage_id, version_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read a Version's Language: {e}")))?;
    if let Some(on_a_branch) = on_a_branch {
        return Ok(on_a_branch);
    }
    let detected = crate::language::detect_content(content).unwrap_or(crate::language::UNKNOWN);
    // A diary can outlive its recipe. Prefer a Language in which the Version
    // was actually read so unchanged As Cooked lines keep their Readings.
    let stored = conn.query_row(
        "SELECT language FROM reading_languages WHERE version_id = ?1 ORDER BY language = ?2 DESC, language LIMIT 1",
        params![version_id, detected],
        |row| row.get(0),
    ).optional().map_err(|e| OpError::internal(format!("cannot read the cooked Version's Language: {e}")))?;
    Ok(stored.unwrap_or_else(|| detected.to_string()))
}

/// **One diary entry's changes not yet kept, and where keeping them would
/// land** (#210), or null where there is nothing to keep: the cooking followed
/// the recipe, the recipe has left the caller's shelf, or the As Cooked is
/// already a Version on a Branch of this recipe the caller sees.
///
/// Already kept needs no flag here either: the As Cooked's id is in a chain
/// or it is not (`promote_as_cooked`). Every Branch the caller sees is asked
/// rather than one, because keeping onto somebody else's recipe lands on a
/// Copy, and the Copy is where the Version then is.
///
/// **It lands on the Branch that was cooked**, the one whose chain holds the
/// Version this cooking is pinned to, and that is not always the Branch
/// `shelf_branch_id` names. The diary opens a recipe where the shelf does, in
/// the reader's Language and at their unnamed Branch, while a cook may have
/// cooked a variation or the recipe in its other Language. On the recipe page
/// the cook is standing on the Branch they would change; here nobody is, so
/// keeping a variation's cooking onto the plain recipe would replace what the
/// plain recipe says with the variation. Where several Branches hold the
/// Version, a variation carrying its parent's chain for one, the reader's own
/// comes first (`own_first`). Where none the caller sees does, the shelf's
/// Branch is the answer, as it is on the recipe page.
///
/// **An answer of "leave it in the diary" changes nothing here**, the choice
/// of 10 October 2026 on #210. `promotion_declined` stops the recipe page
/// asking; the diary is where the changes were left, so it is where they can
/// still be kept.
///
/// Whose the recipe is rides along, the same facts `get_recipe` answers, so
/// the diary can say before the tap that keeping starts a Copy (#132) with
/// no second read. `moved_on` is whether the recipe has changed since this
/// cooking: keeping appends onto where the Branch stands now and never merges
/// (ADR 0004), which the screen says first.
fn diary_unkept(
    conn: &Connection,
    person_id: &str,
    entry: &Value,
    shelf_branch_id: &Value,
) -> Result<Value, OpError> {
    let (Some(as_cooked_id), Some(shelf_branch_id)) = (
        entry["as_cooked"]["version_id"].as_str(),
        shelf_branch_id.as_str(),
    ) else {
        return Ok(Value::Null);
    };
    let lineage_id = entry["lineage_id"].as_str();
    let on_a_branch = |version_id: &str| -> Result<Option<String>, OpError> {
        conn.query_row(
            &format!(
                "SELECT branches.id FROM branch_versions                    JOIN branches ON branches.id = branch_versions.branch_id                   WHERE branches.lineage_id = ?2 AND {}                     AND branch_versions.version_id = ?3                   ORDER BY {} LIMIT 1",
                visible_to("branches", "?1"),
                own_first("branches", "?1"),
            ),
            params![person_id, lineage_id, version_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read the recipe's Branches: {e}")))
    };
    if on_a_branch(as_cooked_id)?.is_some() {
        return Ok(Value::Null);
    }
    let cooked_version_id = entry["version_id"].as_str().unwrap_or_default();
    let branch_id = on_a_branch(cooked_version_id)?.unwrap_or_else(|| shelf_branch_id.to_string());
    let (cookbook_id, arrived, head_version_id): (String, bool, String) = conn
        .query_row(
            "SELECT cookbook_id, arrived, head_version_id FROM branches WHERE id = ?1",
            params![branch_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;
    let own_cookbook_id = cookbook_of_person(conn, person_id)?;
    Ok(json!({
        "branch_id": branch_id,
        "moved_on": cooked_version_id != head_version_id,
        "cookbook": cookbook_label(conn, &cookbook_id)?,
        "writes": cookbook_writes_branch(conn, &own_cookbook_id, &branch_id)?,
        "mine": cookbook_id == own_cookbook_id,
        "arrived": arrived,
    }))
}

/// **End a cooking where its cook last left it** (#847): the last moment
/// it was begun, moved on, or written on. Opening it is not cooking it, so
/// the moment it was merely taken up again does not count.
fn end_where_left(conn: &Connection, id: &str) -> Result<(), OpError> {
    conn.execute(
        "UPDATE attempts SET finished_at = max(created_at, coalesce(moved_at, ''), \
                    coalesce(note_written_at, ''), coalesce(rating_written_at, ''), \
                    coalesce(photographs_written_at, ''), coalesce(as_cooked_written_at, '')) \
          WHERE id = ?1",
        params![id],
    )
    .map_err(|e| OpError::internal(format!("cannot end Attempt: {e}")))?;
    Ok(())
}

/// **Whether a cooking pinned to `version_id` cooks this Branch** (#847): the
/// Version stands in the Branch's chain, or was folded into one that does.
/// An Attempt names its Lineage and its Version, never a Branch, so this is
/// how a Branch knows its own cookings from a variation's or a Translation's.
/// A variation not yet changed holds the Version it began from, and a
/// cooking of that Version cooks both, which read the same.
pub(super) fn cooks_branch(
    conn: &Connection,
    version_id: &str,
    branch_id: &str,
) -> Result<bool, OpError> {
    Ok(version_standing_for(conn, branch_id, version_id)?.is_some())
}

/// The one Attempt a Person may have In Progress on a Lineage at a time
/// (ADR 0010), if any.
pub(super) fn in_progress_attempt(
    conn: &Connection,
    lineage_id: &str,
    person_id: &str,
) -> Result<Option<Value>, OpError> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM attempts WHERE lineage_id = ?1 AND person_id = ?2 \
             AND finished_at IS NULL",
            params![lineage_id, person_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))?;
    id.map(|id| attempt_by_id(conn, &id)).transpose()
}

/// Every Attempt on a Lineage whose pinned Version is one the Thread is
/// actually showing — the same shape `attempt_by_id` reads a single one in.
/// An Attempt pinned to a Version on a Branch this caller cannot see (a
/// Kitchen they do not belong to) is left out rather than leaked just
/// because it shares a Lineage id.
/// The Version whose steps this cooking is walking through: the As Cooked
/// where the cook has written one, and otherwise the Version they started
/// from. What `current_step_index` indexes (#58).
fn cooking_version_id(conn: &Connection, attempt_id: &str) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT as_cooked_version_id FROM attempts WHERE id = ?1",
        params![attempt_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read Attempt: {e}")))
}

/// A cooking that is over before Kamosu hears of it: one another app recorded
/// (#418, ADR 0053), written whole and finished, never started.
pub(super) struct FinishedAttempt<'a> {
    /// The Branch it arrived on, whose Language it was cooked in (#883).
    pub branch_id: &'a str,
    pub lineage_id: &'a str,
    pub person_id: &'a str,
    pub version_id: &'a str,
    pub note: &'a str,
    pub photographs: &'a [String],
    pub finished_at: &'a str,
}

/// Write a [`FinishedAttempt`], and answer its id. It never meets the cook's
/// Attempt In Progress on the Lineage, which only an unfinished one could.
pub(super) fn record_finished_attempt(
    conn: &Connection,
    attempt: FinishedAttempt<'_>,
) -> Result<String, OpError> {
    let id = new_id("at");
    // A Version the import offered beside the recipe is on no chain yet,
    // and is read in the recipe's Language.
    let cooked_in = match version_language_if_held(conn, attempt.branch_id, attempt.version_id)? {
        Some(held) => held,
        None => conn
            .query_row(
                "SELECT language FROM branches WHERE id = ?1",
                params![attempt.branch_id],
                |row| row.get(0),
            )
            .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?,
    };
    conn.execute(
        "INSERT INTO attempts (id, lineage_id, person_id, version_id, note, photographs, \
                               finished_at, created_at, last_action_at, branch_id, language) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?7, ?8, ?9)",
        params![
            id,
            attempt.lineage_id,
            attempt.person_id,
            attempt.version_id,
            attempt.note,
            serde_json::to_string(attempt.photographs).expect("Photograph ids serialise"),
            attempt.finished_at,
            attempt.branch_id,
            cooked_in,
        ],
    )
    .map_err(|e| OpError::internal(format!("cannot write the cooking: {e}")))?;
    Ok(id)
}

/// Where a cooking of `version_id` on `branch_id` was cooked (#883): that
/// Branch, and the Language it reads the Version in. None where the Branch
/// no longer holds it, as for a start held on a phone while the recipe was
/// deleted, and the diary then falls back.
fn where_cooked<'a>(
    conn: &Connection,
    branch_id: &'a str,
    version_id: &str,
) -> Result<Option<(&'a str, String)>, OpError> {
    Ok(
        version_language_if_held(conn, branch_id, version_id)?
            .map(|language| (branch_id, language)),
    )
}

/// The cookings recorded on `branch_id` read their Versions in the Language
/// the Branch reads them in now (#883): called wherever a Branch's Language
/// moves, so correcting the recipe you cooked corrects the diary, and a
/// cooking of the same Version through another Branch keeps its own. A
/// cooking of a Version the Branch no longer holds keeps what it has.
pub(super) fn cookings_follow_branch_language(
    conn: &Connection,
    branch_id: &str,
) -> Result<(), OpError> {
    let fail =
        |e: rusqlite::Error| OpError::internal(format!("cannot read the cookings' Language: {e}"));
    let versions: Vec<String> = conn
        .prepare("SELECT DISTINCT version_id FROM attempts WHERE branch_id = ?1")
        .map_err(fail)?
        .query_map(params![branch_id], |row| row.get(0))
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    for version_id in versions {
        if let Some(language) = version_language_if_held(conn, branch_id, &version_id)? {
            conn.execute(
                "UPDATE attempts SET language = ?1 WHERE branch_id = ?2 AND version_id = ?3",
                params![language, branch_id, version_id],
            )
            .map_err(|e| OpError::internal(format!("cannot move the cookings' Language: {e}")))?;
        }
    }
    Ok(())
}

/// The cookings on `from` belong to `to` from now on, `person`'s alone where
/// one is named (#883): a Copy kept on leaving, or a Branch folded into
/// another as two Cookbooks join. Each keeps the Language it was cooked in
/// until `to`'s Language is next set.
pub(super) fn cookings_move_to(
    conn: &Connection,
    from: &str,
    to: &str,
    person: Option<&str>,
) -> Result<(), OpError> {
    conn.execute(
        "UPDATE attempts SET branch_id = ?2 \
          WHERE branch_id = ?1 AND (?3 IS NULL OR person_id = ?3)",
        params![from, to, person],
    )
    .map_err(|e| OpError::internal(format!("cannot move the cookings: {e}")))?;
    Ok(())
}

/// The Version a cooking pinned to `version_id` counts for on this Branch:
/// that Version while the chain holds it, the one that now stands in its
/// place where a collapse replaced it (#548), and none where the Branch never
/// held it. A start held on a phone offline names what the phone had, which
/// a re-save inside the collapse window may have folded away since. Pinned to
/// the Version on the chain, the cooking is found wherever a cooking is
/// looked for: the Thread, what a cook keeps on leaving, the next collapse.
fn version_standing_for(
    conn: &Connection,
    branch_id: &str,
    version_id: &str,
) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT COALESCE( \
             (SELECT version_id FROM branch_versions \
               WHERE branch_id = ?1 AND version_id = ?2 LIMIT 1), \
             (SELECT held.version_id FROM folded_versions AS folded \
                JOIN branch_versions AS held \
                  ON held.branch_id = folded.branch_id AND held.sequence = folded.sequence \
               WHERE folded.branch_id = ?1 AND folded.version_id = ?2))",
        params![branch_id, version_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read Branch chain: {e}")))
}

/// Whether an Attempt id is one a phone may mint: the very shape the server
/// mints its own in, so the two are indistinguishable once stored.
fn is_minted_attempt_id(id: &str) -> bool {
    id.strip_prefix("at_").is_some_and(is_sixteen_hex)
}

/// Record that the cook did something — starting, resuming, advancing,
/// writing — at `moment`, so the three-day resume window (ADR 0010) counts
/// from it. Since #77 that moment may be hours before the action arrives, and
/// an action arriving late never winds the clock back past one that arrived
/// before it.
fn touch_attempt_at(conn: &Connection, id: &str, moment: &str) -> Result<(), OpError> {
    conn.execute(
        "UPDATE attempts SET last_action_at = max(last_action_at, ?2) WHERE id = ?1",
        params![id, moment],
    )
    .map_err(|e| OpError::internal(format!("cannot update Attempt: {e}")))?;
    Ok(())
}

/// How many entries a Version's `"steps"` or `"ingredients"` list holds —
/// the bound `advance_attempt` checks a Step index or a ticked Ingredient
/// index against, read from the pinned Version rather than the recipe's
/// current head, since an Attempt never moves off the Version it started on.
fn version_field_len(conn: &Connection, version_id: &str, field: &str) -> Result<i64, OpError> {
    let content: String = conn
        .query_row(
            "SELECT content FROM versions WHERE id = ?1",
            params![version_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read Version: {e}")))?;
    let content: Value = serde_json::from_str(&content)
        .map_err(|e| OpError::internal(format!("cannot read Version content: {e}")))?;
    Ok(content[field].as_array().map(Vec::len).unwrap_or(0) as i64)
}

/// An Attempt id that names nothing here — and, by ADR 0040, an Attempt that
/// belongs to somebody else.
fn no_such_attempt() -> OpError {
    OpError::not_found("no such Attempt")
}

/// A promotion answers the save it made, as `saved_version_schema` declares
/// it: which Foods the save created is `save_recipe_version`'s to say, not a
/// promotion's (#358).
fn promotion_answer(mut saved: Value) -> Value {
    if let Some(fields) = saved.as_object_mut() {
        fields.remove("foods_created");
    }
    saved
}

//! Translation, and a Branch's Language (ADR 0006).

use super::*;

impl Core {
    /// Start a Translation: a new Branch of the same Lineage in a different
    /// Language, whose first Version records which Version of the source it
    /// renders (ADR 0006).
    ///
    /// **There is no Translation object.** What this makes is an ordinary
    /// Branch — the same row, the same chain, the same Operations from here
    /// on. It is a Translation only in the sense that its Language differs
    /// from the Branch it grew out of and its Versions point at what they
    /// translate, both of which are facts read off ordinary columns rather
    /// than a flag anyone maintains.
    ///
    /// The chain starts fresh at sequence 1 with no parent, which is what
    /// separates this from a Copy: a Copy is the same words continuing, so it
    /// carries the whole chain behind it, whereas a Translation is different
    /// words rendering the same dish and has a history of its own from its
    /// first line.
    ///
    /// An agent asked to translate calls exactly this, under the Person's own
    /// Credential: the Hand on the Branch is that Person's Cookbook's, the Hand
    /// on the Version is the Person's, and the Access Key is recorded locally
    /// and travels nowhere (ADR 0015). A scribe, not an author.
    ///
    /// The Translation is always the caller's own, in their own Cookbook
    /// (ADR 0041): of a recipe they write, it sits beside it there; of anybody
    /// else's they may see, it is a Branch of their own, as a change to it
    /// would be.
    ///
    /// Beside its source in the same Cookbook, it starts filed under every
    /// Tag the source carries (#472): a Tag is named per Language rather than
    /// split by it, so a French Translation shows the Tags' French names at
    /// once. From then on each Branch is filed on its own. In the caller's
    /// own Cookbook, apart from the source's, it starts with none: those Tags
    /// are another Cookbook's words.
    ///
    /// It records the Branch it was called on as its source (#517), so a
    /// Translation of a Variation is measured against that Variation and not
    /// against the older Branch it shares a Version with. Where the caller's
    /// Cookbook already holds a Branch of the recipe in that Language, the
    /// new one needs a name: `branch_name` when given, else the source's own
    /// name ("Vegan"), else whose the source is, as a Copy is named.
    /// `branch_name` names the Branch even where none is needed; `name`
    /// names the first Version, as it does on every save.
    #[allow(clippy::too_many_arguments)]
    pub fn start_translation(
        &self,
        caller: &Caller,
        source_branch_id: &str,
        language: &str,
        input: &Value,
        name: Option<&str>,
        change_note: Option<&str>,
        translates_version_id: Option<&str>,
        branch_name: Option<&str>,
    ) -> Result<Value, OpError> {
        // A blank name is no name, here where one may be left out.
        let given_branch_name = branch_name.map(str::trim).filter(|name| !name.is_empty());
        let language = supported_branch_language(required_text(language, "language")?)?.to_string();
        let branch_id = new_id("b");

        let foods_created = self.db().with_conn(|conn| {
            let source_cookbook_id = ensure_sees_branch(conn, source_branch_id, &caller.person_id)?;
            // The screen sends the source's pictures back with the new words.
            let held = |link: &str| branch_names_photo(conn, source_branch_id, link);
            let content = parse_recipe_content(&without_stale_photo_links(input, held)?)?;
            ensure_may_name_photographs(conn, &caller.person_id, &content, held)?;
            let put_there =
                photographs_put_there(conn, &caller.person_id, &content, source_branch_id)?;
            let (version_id, content_text) = stored_version(&content);
            let (lineage_id, source_language, source_head, source_name): (
                String,
                String,
                String,
                Option<String>,
            ) = conn
                .query_row(
                    "SELECT lineage_id, language, head_version_id, name FROM branches WHERE id = ?1",
                    params![source_branch_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;

            // Unknown can neither be a Translation nor have one (ADR 0006). A
            // recipe that is honestly two Languages has no single source text
            // to render, and nothing to render it into.
            if crate::language::is_stated_unknown(&source_language) {
                return Err(OpError::bad_request(
                    "a recipe whose Language is unknown cannot have a Translation: \
                     it is honestly more than one Language already",
                ));
            }
            if crate::language::is_stated_unknown(&language) {
                return Err(OpError::bad_request(
                    "a Translation is written in a Language, not in unknown",
                ));
            }
            if language == source_language {
                return Err(OpError::bad_request(format!(
                    "a Translation is in a different Language from the recipe it \
                     translates, and this one is already in {source_language}"
                )));
            }

            // Always the caller's own Cookbook, the same rule a save follows.
            let own_cookbook_id = cookbook_of_person(conn, &caller.person_id)?;
            let branch_name = match given_branch_name {
                Some(given) => Some(given.to_string()),
                None => {
                    let fallback = match source_name {
                        Some(source_name) => source_name,
                        None => whose_branch(conn, source_branch_id)?,
                    };
                    name_on_arrival(conn, &own_cookbook_id, &lineage_id, &language, &fallback)?
                }
            };

            // `branch_id` names a Branch that does not exist yet, so the
            // "on some Branch other than this one" half of the check is
            // trivially satisfied here — what it is really asking is that the
            // Version belongs to this Lineage at all. The same call from a
            // save, where the Branch does exist, is where the exclusion earns
            // its keep.
            let translates = match translates_version_id {
                Some(named) => translated_source_version(
                    conn,
                    &lineage_id,
                    &branch_id,
                    required_text(named, "translates_version_id")?,
                )?,
                None => source_head,
            };

            let hand_id = cookbook_hand(conn, &own_cookbook_id)?;

            conn.execute(
                "INSERT OR IGNORE INTO versions (id, content) VALUES (?1, ?2)",
                params![version_id, content_text],
            )
            .map_err(|e| OpError::internal(format!("cannot record Version: {e}")))?;
            conn.execute(
                "INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id, name, started_by, translated_from_branch_id) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    branch_id,
                    lineage_id,
                    own_cookbook_id,
                    hand_id,
                    language,
                    version_id,
                    branch_name,
                    caller.person_id,
                    source_branch_id
                ],
            )
            .map_err(|e| OpError::internal(format!("cannot start Branch: {e}")))?;
            conn.execute(
                "INSERT INTO branch_versions \
                 (branch_id, sequence, version_id, parent_version_id, hand_id, name, change_note, access_key_id, translates_version_id, language) \
                 VALUES (?1, 1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    branch_id,
                    version_id,
                    caller.person_id,
                    name,
                    change_note,
                    caller.access_key_id,
                    translates,
                    language
                ],
            )
            .map_err(|e| OpError::internal(format!("cannot record first Version: {e}")))?;
            carry_withheld_photographs(conn, source_branch_id, &branch_id)?;
            open_photographs(conn, &branch_id, put_there.iter().map(String::as_str))?;
            if source_cookbook_id == own_cookbook_id {
                conn.execute(
                    "INSERT INTO branch_tags (branch_id, tag_id) \
                     SELECT ?1, tag_id FROM branch_tags WHERE branch_id = ?2",
                    params![branch_id, source_branch_id],
                )
                .map_err(|e| OpError::internal(format!("cannot file Translation under Tags: {e}")))?;
            }
            let source = source_occurrence(conn, &lineage_id, &branch_id, &translates)?;
            let source_language = source.as_ref().map(|(branch, _)| language_held_or_folded(conn, branch, &translates).map(|language| (branch.as_str(), language))).transpose()?;
            // The input is the recipe as it now reads in the new Language, so
            // its lines are read here, in that Language, as a new recipe's are
            // (#172). No later save would: it carries an unchanged line's
            // Reading forward, and here there is none to carry. A line paired
            // with the one it renders takes that line's Food (#356).
            Ok(
                read_unread_lines(
                    conn,
                    &version_id,
                    &language,
                    &content,
                    None,
                    source_language.as_ref().map(|(branch, language)| (translates.as_str(), language.as_str(), *branch)),
                    Some(&caller.person_id),
                )
                .foods_created,
            )
        })?;

        let mut recipe = self.get_recipe(caller, &branch_id, None)?;
        recipe["foods_created"] = foods_created_json(&foods_created);
        Ok(recipe)
    }

    /// Say what Language a recipe is written in — the *never changed without
    /// the cook saying so* half of ADR 0006's rule, and the only thing that
    /// acts on a save's `language_offer`. The one Language a save sets is a
    /// guess nobody said (#321).
    ///
    /// **Changing a Language makes a Version.** Once recipes travel between
    /// instances, a label alterable without a trace would be a hole in an
    /// otherwise append-only history, so this appends an occurrence of the
    /// current head content carrying the new Language rather than editing the
    /// Branch quietly. The content is unchanged, so the fingerprint is the
    /// same one — the same Version occurring twice on one Branch, which the
    /// chain has always allowed and which `sequence` tells apart.
    ///
    /// Setting **Unknown** is how a cook says a recipe is honestly more than
    /// one Language. From then on it is offered nothing, marked nothing, and
    /// shown to every reader whatever they read in.
    pub fn set_recipe_language(
        &self,
        caller: &Caller,
        branch_id: &str,
        language: &str,
    ) -> Result<Value, OpError> {
        let language = supported_branch_language(required_text(language, "language")?)?.to_string();
        self.db().with_conn(|conn| {
            ensure_sees_branch(conn, branch_id, &caller.person_id)?;
            let (lineage_id, current, head_version_id): (String, String, String) = conn
                .query_row(
                    "SELECT lineage_id, language, head_version_id FROM branches WHERE id = ?1",
                    params![branch_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .map_err(|e| OpError::internal(format!("cannot read Branch: {e}")))?;
            let own_cookbook_id = cookbook_of_person(conn, &caller.person_id)?;
            let writes_it = cookbook_writes_branch(conn, &own_cookbook_id, branch_id)?;

            if language == current {
                // Already what it says: nothing changed, so no Version. Saying
                // a recipe is in the Language it is already in is not an edit.
                // It is still said, so a guess stops being one (#321), on a
                // Branch the caller's Cookbook writes.
                if writes_it {
                    conn.execute(
                        "UPDATE branches SET language_guessed = 0 WHERE id = ?1",
                        params![branch_id],
                    )
                    .map_err(|e| OpError::internal(format!("cannot keep the Language: {e}")))?;
                }
                return Ok(json!({
                    "branch_id": branch_id,
                    "language": current,
                    "sequence": Value::Null,
                }));
            }

            // A Translation renders one source text, and a recipe that is
            // honestly two Languages renders none — so calling one Unknown
            // would leave a pointer with nothing on the end of it (ADR 0006).
            if crate::language::is_stated_unknown(&language)
                && translation_source(conn, branch_id)?.is_some()
            {
                return Err(OpError::bad_request(
                    "this recipe is a Translation, so it is written in the Language \
                     it was translated into, not in unknown",
                ));
            }
            if crate::language::is_stated_unknown(&language)
                && has_translations(conn, &lineage_id, branch_id)?
            {
                return Err(OpError::bad_request(
                    "this recipe has a Translation, so it is the single Language \
                     that Translation renders, not unknown",
                ));
            }

            // Saying what Language a recipe is in is a change to it, so on a
            // Branch another Cookbook writes — a Kitchen-mate's, or one that
            // arrived in a Bundle — it is a Copy like any other change (ADR
            // 0020, ADR 0041), and the new Language lands on the Copy.
            let asked = branch_id;
            let branch_id = if writes_it {
                branch_id.to_string()
            } else {
                start_copy(
                    conn,
                    branch_id,
                    &lineage_id,
                    &own_cookbook_id,
                    &caller.person_id,
                    &current,
                    &head_version_id,
                )?
            };
            let branch_id = branch_id.as_str();

            let (head_sequence, head_translates): (i64, Option<String>) = conn
                .query_row(
                    "SELECT sequence, translates_version_id FROM branch_versions \
                      WHERE branch_id = ?1 ORDER BY sequence DESC LIMIT 1",
                    params![branch_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .map_err(|e| OpError::internal(format!("cannot read Branch head: {e}")))?;

            // The new occurrence carries the head's own content unchanged — no
            // word of the recipe changed, only what it is said to be written
            // in — so its `version_id` and its `parent_version_id` are both
            // the head Version. That is not a loop: `parent_version_id` names
            // the Version this occurrence *follows on this Branch*, and what
            // it follows is text identical to its own. It is exactly the
            // invariant `ordered_chain` checks — each row's parent is the
            // previous row's Version — and the schema has always allowed one
            // Version id to occur more than once on one Branch, told apart by
            // `sequence`.
            // The lines this Language reads differently are read in it (#397).
            super::readings::read_again_in_language(
                conn,
                &head_version_id,
                &current,
                &language,
            )?;

            conn.execute(
                "INSERT INTO branch_versions \
                 (branch_id, sequence, version_id, parent_version_id, hand_id, access_key_id, translates_version_id, language) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    branch_id,
                    head_sequence + 1,
                    head_version_id,
                    head_version_id,
                    caller.person_id,
                    caller.access_key_id,
                    head_translates,
                    language
                ],
            )
            .map_err(|e| OpError::internal(format!("cannot record the Language change: {e}")))?;
            conn.execute(
                "UPDATE branches SET language = ?1, language_guessed = 0 WHERE id = ?2",
                params![language, branch_id],
            )
            .map_err(|e| OpError::internal(format!("cannot set the Language: {e}")))?;
            // A cook correcting the recipe they cooked corrects their diary
            // (#883). Where the change landed on the caller's Copy, their own
            // cookings of the recipe they asked about go with it.
            if branch_id != asked {
                super::cooking::cookings_move_to(conn, asked, branch_id, Some(&caller.person_id))?;
            }
            super::cooking::cookings_follow_branch_language(conn, branch_id)?;

            Ok(json!({
                "branch_id": branch_id,
                "language": language,
                "sequence": head_sequence + 1,
            }))
        })
    }
}

/// The Language a Branch that has none yet starts in: the one stated outright,
/// or — with none stated — what the recipe's own text reads as, or, where there
/// is too little text to tell, the writer's own Reading Language (ADR 0006).
///
/// This is the *set when blank* half of the rule and the only place detection
/// ever writes. `create_recipe` and a freshly-seen Import candidate share it
/// because they are the same moment: a recipe arriving with no Language yet,
/// and so nothing for detection to disagree with (ADR 0025).
///
/// Falling back to the Reading Language rather than to Unknown is deliberate:
/// Unknown means "honestly more than one Language", which is a statement about
/// the recipe, and a recipe that is nothing but a title has made no such
/// statement. The cook's own Language is the better guess, and it is answered
/// as one: `guessed` is true, and the first save whose text says a Language
/// sets it (#321).
pub(super) fn language_for_new_branch(
    conn: &Connection,
    person_id: &str,
    stated: Option<&str>,
    content: &Value,
) -> Result<NewBranchLanguage, OpError> {
    if let Some(stated) = stated {
        return Ok(NewBranchLanguage {
            language: supported_branch_language(required_text(stated, "language")?)?.to_string(),
            guessed: false,
        });
    }
    if let Some(detected) = crate::language::detect_content(content) {
        return Ok(NewBranchLanguage {
            language: detected.to_string(),
            guessed: false,
        });
    }
    Ok(NewBranchLanguage {
        language: reading_language_of(conn, person_id)?,
        guessed: true,
    })
}

/// The Language a new Branch starts in, and whether it is only the writer's
/// own taken for a text too short to read (#321).
pub(super) struct NewBranchLanguage {
    pub(super) language: String,
    pub(super) guessed: bool,
}

/// Check that a Version being claimed as the source of a Translation really is
/// one: a Version of this Lineage, on some Branch other than the translating
/// one. Answers it back so the caller stores what was checked rather than what
/// was asked for.
///
/// **A Version a collapse replaced counts** (#850): whoever is translating
/// had it open when the original was saved again within the hour, and what
/// they wrote renders that Version, not the one in its place.
///
/// A Translation of its own text is the one shape worth refusing outright —
/// it would make staleness self-referential, and "how far behind itself has it
/// fallen" is not a question.
pub(super) fn translated_source_version(
    conn: &Connection,
    lineage_id: &str,
    translating_branch_id: &str,
    version_id: &str,
) -> Result<String, OpError> {
    let occurs: bool = conn
        .query_row(
            "SELECT EXISTS ( \
                SELECT 1 FROM branch_versions \
                  JOIN branches ON branches.id = branch_versions.branch_id \
                 WHERE branch_versions.version_id = ?1 \
                   AND branches.lineage_id = ?2 \
                   AND branch_versions.branch_id <> ?3 ) \
             OR EXISTS ( \
                SELECT 1 FROM folded_versions \
                  JOIN branches ON branches.id = folded_versions.branch_id \
                 WHERE folded_versions.version_id = ?1 \
                   AND branches.lineage_id = ?2 \
                   AND folded_versions.branch_id <> ?3 )",
            params![version_id, lineage_id, translating_branch_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read the source Version: {e}")))?;
    if !occurs {
        return Err(OpError::bad_request(
            "translates_version_id must name a Version of another Branch of this recipe",
        ));
    }
    Ok(version_id.to_string())
}

/// What this Branch's newest Version translates, if anything — the whole of
/// how "is this a Translation" is answered (ADR 0006). The original is the
/// Branch that translates nothing; nobody declares which one that is.
pub(super) fn translation_source(
    conn: &Connection,
    branch_id: &str,
) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT translates_version_id FROM branch_versions \
          WHERE branch_id = ?1 ORDER BY sequence DESC LIMIT 1",
        params![branch_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read what this Version translates: {e}")))
    .map(Option::flatten)
}

/// Whether any other Branch of this Lineage renders a Version of this one.
///
/// **A Translation renders this Branch where `translation_of_branch` would
/// find it as the source** (#586, #582). Every Cookbook holding a recipe
/// shares its Lineage, so on an instance where a sender and a receiver both
/// live, a Translation the receiver made of their own copy renders a Version
/// the sender's Branch holds too, and it is not the sender's. So a Translation
/// counts where it was started from this Branch, or, where the Branch it
/// records no longer holds that Version or none is recorded, where its
/// translator sees this Branch's Cookbook: its own, or a Kitchen-mate's.
pub(super) fn has_translations(
    conn: &Connection,
    lineage_id: &str,
    branch_id: &str,
) -> Result<bool, OpError> {
    // A Version a collapse replaced is held as much as one on the chain
    // (#850): a Translation may render it.
    let holds_what_it_renders = |branch: &str| {
        format!(
            "(EXISTS (SELECT 1 FROM branch_versions AS held \
                       WHERE held.branch_id = {branch} \
                         AND held.version_id = translation.translates_version_id) \
              OR EXISTS (SELECT 1 FROM folded_versions AS held \
                       WHERE held.branch_id = {branch} \
                         AND held.version_id = translation.translates_version_id))"
        )
    };
    let this_one_holds = holds_what_it_renders("?2");
    let recorded_holds = holds_what_it_renders("branches.translated_from_branch_id");
    conn.query_row(
        &format!(
            "SELECT EXISTS ( \
            SELECT 1 FROM branch_versions AS translation \
              JOIN branches ON branches.id = translation.branch_id \
             WHERE branches.lineage_id = ?1 \
               AND translation.branch_id <> ?2 \
               AND translation.translates_version_id IS NOT NULL \
               AND {this_one_holds} \
               AND (branches.translated_from_branch_id = ?2 \
                    OR (NOT {recorded_holds} \
                        AND (SELECT cookbook_id FROM branches WHERE id = ?2) IN ( \
                          SELECT visible_cookbooks.cookbook_id FROM visible_cookbooks \
                            JOIN cookbook_authors \
                              ON cookbook_authors.person_id = visible_cookbooks.person_id \
                           WHERE cookbook_authors.cookbook_id = branches.cookbook_id))) )"
        ),
        params![lineage_id, branch_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot look for Translations: {e}")))
}

/// How this Branch stands as a Translation: what its newest Version renders,
/// which Branch that Version is on, and how many Versions that Branch has
/// moved on since — the exact staleness ADR 0006 promised, computed from
/// current facts rather than marked by anyone.
///
/// Null for the great majority of recipes, which translate nothing.
pub(super) fn translation_of_branch(
    conn: &Connection,
    lineage_id: &str,
    branch_id: &str,
) -> Result<Value, OpError> {
    let Some(translates_version_id) = translation_source(conn, branch_id)? else {
        return Ok(Value::Null);
    };

    let found = source_occurrence(conn, lineage_id, branch_id, &translates_version_id)?;

    // The source Branch can be absent from a Cookbook that received the
    // Translation alone. The pointer is still the truth about what was
    // translated; how far behind it has fallen is simply unanswerable here,
    // and saying so beats inventing a zero.
    let Some((source_branch_id, source_sequence)) = found else {
        return Ok(json!({
            "translates_version_id": translates_version_id,
            "source_branch_id": Value::Null,
            "versions_behind": Value::Null,
        }));
    };

    let versions_behind: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM branch_versions WHERE branch_id = ?1 AND sequence > ?2",
            params![source_branch_id, source_sequence],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot measure the Translation: {e}")))?;

    Ok(json!({
        "translates_version_id": translates_version_id,
        "source_branch_id": source_branch_id,
        "versions_behind": versions_behind,
    }))
}

/// The source Branch and occurrence a Translation renders, using the same
/// choice for its ingredient Readings and its distance behind the source.
///
/// **A Version a collapse replaced sits just before the place it held**
/// (#850). The row that holds that place now is a change the Translation
/// never saw, so it counts as one the source has moved on.
pub(super) fn source_occurrence(
    conn: &Connection,
    lineage_id: &str,
    branch_id: &str,
    translates_version_id: &str,
) -> Result<Option<(String, i64)>, OpError> {
    // The source Branch, and where in its chain the translated Version sits.
    // The **oldest Branch** holding it, so a Version that later converged onto
    // a second Branch is still measured against the one it was translated from
    // — but that Branch's **newest** occurrence of it.
    //
    // Newest matters, and it is the whole of what makes staleness honest. One
    // Version id may occur more than once on one Branch: saying what Language
    // a recipe is written in appends its current content again, unchanged
    // (ADR 0006), and so does a save that reverts to exact earlier text.
    // Counting from the oldest occurrence would make every such recipe one
    // Version behind for ever, with nothing a cook could do about it — the
    // pointer already names the newest text, so re-pointing would resolve to
    // the old occurrence again. Counting from the newest asks the only
    // question worth asking: since this text was last what the recipe said,
    // how much has been written?
    //
    // **The Branch it was started from comes first** (#517). A Variation
    // shares its head Version with the older Branch it grew from, so the
    // oldest holder of a Version is the wrong answer for a Translation of the
    // Variation. `start_translation` records the Branch it was called on, and
    // receiving a Bundle records the carried Branch it names (#570). While
    // that Branch still holds the translated Version it is the source.
    // A Translation with nothing recorded, or whose recorded Branch no longer
    // holds that Version, is measured against the oldest Branch holding it.
    //
    // **Otherwise the source is in a Cookbook the Translation's own Cookbook
    // sees, its own first** (#582). Every Cookbook holding a recipe shares
    // its Lineage, so on an instance where a sender and a receiver both live,
    // the sender's Branch holds the translated Version too, and is the older:
    // a receiver is measured against their own copy, and one who received the
    // Translation alone against nothing. A Kitchen-mate's recipe translated
    // before #517 recorded anything is still found, in the Cookbook its
    // translator sees it in (ADR 0041). A recorded Branch is the source
    // wherever it now sits, as the recipe page's "not on your shelf" line
    // expects of one a translator no longer sees.
    conn.query_row(
        "SELECT held.branch_id, held.sequence \
               FROM branches AS translation \
               JOIN branches ON branches.lineage_id = translation.lineage_id \
               JOIN (SELECT branch_id, sequence FROM branch_versions WHERE version_id = ?1 \
                     UNION ALL \
                     SELECT branch_id, sequence - 1 FROM folded_versions WHERE version_id = ?1) \
                    AS held ON held.branch_id = branches.id \
              WHERE translation.id = ?3 \
                AND branches.lineage_id = ?2 \
                AND branches.id <> translation.id \
                AND (branches.id = translation.translated_from_branch_id \
                     OR branches.cookbook_id IN ( \
                        SELECT visible_cookbooks.cookbook_id FROM visible_cookbooks \
                          JOIN cookbook_authors \
                            ON cookbook_authors.person_id = visible_cookbooks.person_id \
                         WHERE cookbook_authors.cookbook_id = translation.cookbook_id)) \
              ORDER BY branches.id IS translation.translated_from_branch_id DESC, \
                       branches.cookbook_id = translation.cookbook_id DESC, \
                       branches.created_at ASC, held.sequence DESC LIMIT 1",
        params![translates_version_id, lineage_id, branch_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read the source Branch: {e}")))
}

/// The Language a Branch held this Version in, latest first, counting a
/// Version a collapse replaced as [`source_occurrence`] does (#850). That one
/// has no row of its own, and is read in the Language of the row in its place.
pub(super) fn language_held_or_folded(
    conn: &Connection,
    source_branch_id: &str,
    version_id: &str,
) -> Result<String, OpError> {
    conn.query_row(
        "SELECT CASE WHEN held.version_id = branches.head_version_id THEN branches.language \
                     ELSE COALESCE(held.language, branches.language) END \
           FROM branches \
           JOIN (SELECT branch_id, version_id, language, sequence AS place, 0 AS folded \
                   FROM branch_versions WHERE branch_id = ?1 AND version_id = ?2 \
                 UNION ALL \
                 SELECT row.branch_id, row.version_id, row.language, folded.sequence - 1, 1 \
                   FROM folded_versions AS folded \
                   JOIN branch_versions AS row \
                     ON row.branch_id = folded.branch_id AND row.sequence = folded.sequence \
                  WHERE folded.branch_id = ?1 AND folded.version_id = ?2) \
                AS held ON held.branch_id = branches.id \
          ORDER BY held.place DESC, held.folded DESC LIMIT 1",
        params![source_branch_id, version_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read the source Version's Language: {e}")))
}

/// Whether a Branch is a Translation, one received without its original
/// among them (#850). That one's pointer named a Version this instance never
/// had, so it was dropped on the way in, and what it was translated from is
/// recorded on the Branch instead (`place_carried_branch`).
pub(super) fn is_translation(conn: &Connection, branch_id: &str) -> Result<bool, OpError> {
    if translation_source(conn, branch_id)?.is_some() {
        return Ok(true);
    }
    conn.query_row(
        "SELECT translated_from_branch_id IS NOT NULL FROM branches WHERE id = ?1",
        params![branch_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read what a Branch translates: {e}")))
}

/// One of the Languages Kamosu is written in — the guard on anything named per
/// Language. A Tag or a Food may be named in any of them and need be named in
/// only one.
pub(super) fn supported_language(language: &str) -> Result<&str, OpError> {
    if LANGUAGES.contains(&language) {
        Ok(language)
    } else {
        Err(OpError::bad_request(format!(
            "language must be one of {}",
            LANGUAGES.join(", ")
        )))
    }
}

/// The Languages a **Branch** may carry: those Kamosu is written in, plus
/// **Unknown** for a recipe that is honestly more than one (ADR 0006). Wider
/// than [`supported_language`], which guards a Tag's or a Food's name — a word
/// in no language at all is a mistake, whereas a recipe in no single one is a
/// real and ordinary recipe.
pub(super) fn supported_branch_language(language: &str) -> Result<&str, OpError> {
    if crate::language::BRANCH_LANGUAGES.contains(&language) {
        Ok(language)
    } else {
        Err(OpError::bad_request(format!(
            "language must be one of {}",
            crate::language::BRANCH_LANGUAGES.join(", ")
        )))
    }
}

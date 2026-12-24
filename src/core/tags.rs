//! Tags: making, renaming, merging and deleting them, and putting one on a
//! recipe.

use super::*;

/// The most characters a Tag's name may hold (#956). A Tag is "weeknight" or
/// "too spicy", far short of this. Its name is stored whole, sent back with
/// every list of Tags, and folded while the database is held, so without a
/// limit one name held up everybody else. The Catalogue declares it on every
/// Operation that names a Tag, and [`tag_name_fits`] holds what arrives in a
/// file to the same.
pub const LONGEST_TAG_NAME: usize = 200;

/// Whether a Tag's name from an Import or a Bundle is one Kamosu keeps. A
/// longer one is left out and the recipe lands without it: cut short, it would
/// file the recipe under a word nobody wrote.
pub(super) fn tag_name_fits(name: &str) -> bool {
    name.chars().count() <= LONGEST_TAG_NAME
}

impl Core {
    /// Create a Tag in the caller's own Cookbook, named in one Language. Tags
    /// belong to the Cookbook, with its recipes (#131, question 3), so any of
    /// its Co-authors may and nobody else does, but for an Operator looking
    /// after the Cookbook `into` names (#302).
    ///
    /// A word already used in that Cookbook and Language does not make a second
    /// Tag: the one already there is returned, which is what keeps *dessert*
    /// and *dessert* one Tag (#51). Two people reaching for the same word have
    /// agreed, not collided.
    pub fn create_tag(
        &self,
        caller: &Caller,
        language: &str,
        name: &str,
        into: Option<&str>,
    ) -> Result<Value, OpError> {
        let person_id = caller.person_id.as_str();
        let language = supported_language(language)?;
        let name = required_text(name, "name")?.to_string();
        let tag_id = new_id("t");
        self.db().with_conn(|conn| {
            let cookbook_id = lands_in(conn, caller, into)?;
            if let Some(existing) = tag_id_for_word(conn, &cookbook_id, language, &name)? {
                return tag_summary(conn, &existing, person_id);
            }
            conn.execute(
                "INSERT INTO tags (id, cookbook_id) VALUES (?1, ?2)",
                params![tag_id, cookbook_id],
            )
            .map_err(|e| OpError::internal(format!("cannot create Tag: {e}")))?;
            conn.execute(
                "INSERT INTO tag_names (tag_id, cookbook_id, language, name, name_folded) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![tag_id, cookbook_id, language, name, folded_word(&name)],
            )
            .map_err(|e| OpError::internal(format!("cannot name Tag: {e}")))?;
            tag_summary(conn, &tag_id, person_id)
        })
    }

    /// Every Tag the caller's own Cookbook files by, each shown in the
    /// reader's Reading Language and falling back to whatever name it does
    /// have (#51).
    ///
    /// `everywhere` widens it to every Cookbook the caller may see — the words
    /// a shelf mixing several Cookbooks can be filtered by. There one word is
    /// one entry, whichever Cookbooks use it: "Dessert" from two Cookbooks is
    /// one filter, and filtering by it finds both (#131, question 3).
    ///
    /// Four reaches: your own Cookbook's Tags (the default, what Settings
    /// renames); with a Cookbook, the Tags of that one, which you must see
    /// (#231); with `everywhere`, every word of every Cookbook you may see;
    /// with a Kitchen, every word of the Cookbooks seen in that Kitchen. The
    /// A Cookbook named beside a Kitchen answers for the Cookbook alone. The
    /// last two answer one entry per word, your own first, since a shelf's
    /// filter matches the word across Cookbooks (#131, answer 3).
    ///
    /// Each Tag's `recipes` is counted over the shelf it filters: the Cookbook
    /// or the Kitchen named here, and the whole shelf with neither (#851).
    pub fn list_tags(
        &self,
        caller: &Caller,
        everywhere: bool,
        kitchen_id: Option<&str>,
        cookbook_id: Option<&str>,
    ) -> Result<Vec<Value>, OpError> {
        let person_id = caller.person_id.as_str();
        self.db().with_conn(|conn| {
            let own = cookbook_of_person(conn, person_id)?;
            if let Some(cookbook_id) = cookbook_id {
                ensure_reaches_or_absent(conn, cookbook_id, caller, no_such_cookbook)?;
            }
            if let Some(kitchen_id) = kitchen_id {
                ensure_member(conn, kitchen_id, person_id)?;
            }
            let merged = everywhere || kitchen_id.is_some();
            let ids: Vec<String> = {
                let mut statement = conn
                    .prepare(&format!(
                        "SELECT tags.id FROM tags \
                          WHERE CASE \
                                  WHEN ?5 IS NOT NULL THEN tags.cookbook_id = ?5 \
                                  WHEN ?4 IS NOT NULL THEN tags.cookbook_id IN ({}) \
                                  WHEN ?2 THEN tags.cookbook_id IN \
                                    (SELECT cookbook_id FROM visible_cookbooks WHERE person_id = ?3) \
                                  ELSE tags.cookbook_id = ?1 \
                                END \
                          ORDER BY tags.cookbook_id <> ?1, tags.created_at, tags.id",
                        cookbooks_seen_in("?4"),
                    ))
                    .map_err(|e| OpError::internal(format!("cannot list Tags: {e}")))?;
                statement
                    .query_map(
                        params![own, everywhere, person_id, kitchen_id, cookbook_id],
                        |row| row.get(0),
                    )
                    .map_err(|e| OpError::internal(format!("cannot list Tags: {e}")))?
                    .collect::<Result<_, _>>()
                    .map_err(|e| OpError::internal(format!("cannot list Tags: {e}")))?
            };
            let mut seen: HashSet<String> = HashSet::new();
            let mut tags: Vec<Value> = Vec::new();
            for id in &ids {
                let tag = tag_summary_within(conn, id, person_id, kitchen_id, cookbook_id)?;
                let word = folded_word(tag["name"].as_str().unwrap_or_default());
                if merged && !seen.insert(word) {
                    continue;
                }
                tags.push(tag);
            }
            Ok(tags)
        })
    }

    /// Give a Tag its name in one Language — the first name it has there, or a
    /// different one in place of the name it had.
    ///
    /// Because the Tag is kept once and pointed at, this reaches every recipe
    /// carrying it at once, with nothing to walk and nothing to re-save: no
    /// Version is minted and no fingerprint moves (ADR 0035).
    pub fn rename_tag(
        &self,
        person_id: &str,
        tag_id: &str,
        language: &str,
        name: &str,
    ) -> Result<Value, OpError> {
        let language = supported_language(language)?;
        let name = required_text(name, "name")?.to_string();
        self.db().with_conn(|conn| {
            let cookbook_id = cookbook_of_tag(conn, tag_id)?;
            ensure_writes_or_absent(conn, &cookbook_id, person_id, no_such_tag)?;
            // The word may already be this Tag's own — renaming *dessert* to
            // *Dessert* is a change of spelling, not a collision with itself.
            match tag_id_for_word(conn, &cookbook_id, language, &name)? {
                Some(owner) if owner != tag_id => {
                    return Err(OpError::bad_request(
                        "this Cookbook already files under that word in that Language",
                    ));
                }
                _ => {}
            }
            conn.execute(
                "INSERT INTO tag_names (tag_id, cookbook_id, language, name, name_folded) \
                 VALUES (?1, ?2, ?3, ?4, ?5) \
                 ON CONFLICT(tag_id, language) \
                 DO UPDATE SET name = excluded.name, name_folded = excluded.name_folded",
                params![tag_id, cookbook_id, language, name, folded_word(&name)],
            )
            .map_err(|e| OpError::internal(format!("cannot rename Tag: {e}")))?;
            tag_summary(conn, tag_id, person_id)
        })
    }

    /// Merge two of a Cookbook's Tags into one: every recipe filed under the
    /// merged Tag is filed under the kept one instead, and the merged Tag is
    /// gone. The other half of what GLOSSARY.md says a Tag is — "renaming or
    /// merging one reaches all of them at once".
    ///
    /// The kept Tag keeps its own names. Where it has no name in a Language and
    /// the merged Tag did, that name is adopted rather than thrown away: the
    /// merge is how two words are found to have meant one thing, so the word
    /// the other Language had is worth keeping.
    ///
    /// Like every other act of filing, this mints no Version (ADR 0035).
    pub fn merge_tags(
        &self,
        person_id: &str,
        keep_tag_id: &str,
        merge_tag_id: &str,
    ) -> Result<Value, OpError> {
        if keep_tag_id == merge_tag_id {
            return Err(OpError::bad_request("a Tag cannot be merged into itself"));
        }
        self.db().with_conn(|conn| {
            let keep_cookbook = cookbook_of_tag(conn, keep_tag_id)?;
            let merge_cookbook = cookbook_of_tag(conn, merge_tag_id)?;
            ensure_writes_or_absent(conn, &keep_cookbook, person_id, no_such_tag)?;
            // Both Tags are checked before the two Cookbooks are compared, so
            // that the refusal below is only ever reached by someone who writes
            // both — otherwise naming another household's Tag as the one to
            // merge would tell the caller it exists (ADR 0040).
            ensure_writes_or_absent(conn, &merge_cookbook, person_id, no_such_tag)?;
            // Two Cookbooks' filing systems are separate things, and neither is
            // the other's to fold into (ADR 0007).
            if keep_cookbook != merge_cookbook {
                return Err(OpError::bad_request(
                    "two Tags of different Cookbooks cannot be merged",
                ));
            }

            let carried: Vec<(String, String, String)> = {
                let mut statement = conn
                    .prepare("SELECT language, name, name_folded FROM tag_names WHERE tag_id = ?1")
                    .map_err(|e| OpError::internal(format!("cannot read Tag names: {e}")))?;
                statement
                    .query_map(params![merge_tag_id], |row| {
                        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                    })
                    .map_err(|e| OpError::internal(format!("cannot read Tag names: {e}")))?
                    .collect::<Result<_, _>>()
                    .map_err(|e| OpError::internal(format!("cannot read Tag names: {e}")))?
            };

            // Every recipe under the merged Tag is now under the kept one.
            // OR IGNORE for the recipes already carrying both.
            conn.execute(
                "INSERT OR IGNORE INTO branch_tags (branch_id, tag_id) \
                 SELECT branch_id, ?1 FROM branch_tags WHERE tag_id = ?2",
                params![keep_tag_id, merge_tag_id],
            )
            .map_err(|e| OpError::internal(format!("cannot carry recipes across: {e}")))?;

            // The merged Tag's own rows go before the kept Tag adopts any of
            // its words: one word is unique per Cookbook and Language, so the
            // two Tags may not hold the same word even for an instant.
            for statement in [
                "DELETE FROM branch_tags WHERE tag_id = ?1",
                "DELETE FROM tag_names WHERE tag_id = ?1",
                "DELETE FROM tags WHERE id = ?1",
            ] {
                conn.execute(statement, params![merge_tag_id])
                    .map_err(|e| OpError::internal(format!("cannot merge Tag: {e}")))?;
            }

            for (language, name, folded) in carried {
                conn.execute(
                    "INSERT OR IGNORE INTO tag_names \
                     (tag_id, cookbook_id, language, name, name_folded) \
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![keep_tag_id, keep_cookbook, language, name, folded],
                )
                .map_err(|e| OpError::internal(format!("cannot adopt Tag name: {e}")))?;
            }

            tag_summary(conn, keep_tag_id, person_id)
        })
    }

    /// Take a Tag out of a Cookbook's list, and off every recipe carrying it.
    /// No recipe changes: a Version records what was written, never how it was
    /// filed (ADR 0035).
    pub fn delete_tag(&self, person_id: &str, tag_id: &str) -> Result<(), OpError> {
        self.db().with_conn(|conn| {
            let cookbook_id = cookbook_of_tag(conn, tag_id)?;
            ensure_writes_or_absent(conn, &cookbook_id, person_id, no_such_tag)?;
            for statement in [
                "DELETE FROM branch_tags WHERE tag_id = ?1",
                "DELETE FROM tag_names WHERE tag_id = ?1",
                "DELETE FROM tags WHERE id = ?1",
            ] {
                conn.execute(statement, params![tag_id])
                    .map_err(|e| OpError::internal(format!("cannot delete Tag: {e}")))?;
            }
            Ok(())
        })
    }

    /// File a recipe under Tags, or take it back out of them: `carried`
    /// says which. Both are ordinary filing: neither mints a Version, neither
    /// appears in the Thread, and the recipe's fingerprint is untouched (ADR
    /// 0035). Only the recipe's Co-authors file it (#131, question 3): a
    /// Kitchen-mate does not put your recipe under a word of theirs.
    ///
    /// Several Tags go on or come off together (#472). Every one is checked
    /// before any is written, so a Tag the caller cannot use leaves the
    /// recipe as it was, the others in the list included.
    pub fn set_recipe_tag(
        &self,
        caller: &Caller,
        branch_id: &str,
        tag_ids: &[&str],
        carried: bool,
    ) -> Result<Value, OpError> {
        let person_id = caller.person_id.as_str();
        self.db().with_conn(|conn| {
            let branch_cookbook = ensure_changes_branch(conn, branch_id, caller, no_such_branch)?;

            for tag_id in tag_ids {
                // A Tag belongs to one Cookbook, so a recipe can only be filed
                // under its own Cookbook's words. Reaching across is a request
                // for a Tag this Cookbook does not have.
                let tag_cookbook = cookbook_of_tag(conn, tag_id)?;
                if tag_cookbook != branch_cookbook {
                    // The sentence below says this Tag exists on some other
                    // shelf, which is a fact worth having only if that shelf
                    // is one the caller may see. To anyone else the Tag is not
                    // here at all (ADR 0040).
                    ensure_sees_or_absent(conn, &tag_cookbook, person_id, no_such_tag)?;
                    return Err(OpError::not_found(
                        "no such Tag in the Cookbook holding this recipe",
                    ));
                }
            }

            let transaction = conn
                .unchecked_transaction()
                .map_err(|e| OpError::internal(format!("cannot begin: {e}")))?;
            for tag_id in tag_ids {
                if carried {
                    file_branch_under(conn, branch_id, tag_id)?;
                } else {
                    conn.execute(
                        "DELETE FROM branch_tags WHERE branch_id = ?1 AND tag_id = ?2",
                        params![branch_id, tag_id],
                    )
                    .map_err(|e| OpError::internal(format!("cannot take recipe off Tag: {e}")))?;
                }
            }
            transaction
                .commit()
                .map_err(|e| OpError::internal(format!("cannot commit: {e}")))?;
            Ok(json!({ "tags": tags_of_branch(conn, branch_id, person_id)? }))
        })
    }
}

/// A Tag id that names nothing here — and, by ADR 0040, a Tag of a Cookbook
/// the caller may not see.
pub(super) fn no_such_tag() -> OpError {
    OpError::not_found("no such Tag")
}

/// Which Cookbook a Tag belongs to — and, by failing, that it exists at all.
pub(super) fn cookbook_of_tag(
    conn: &rusqlite::Connection,
    tag_id: &str,
) -> Result<String, OpError> {
    conn.query_row(
        "SELECT cookbook_id FROM tags WHERE id = ?1",
        params![tag_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read Tag: {e}")))?
    .ok_or_else(no_such_tag)
}

/// The Tag a Cookbook already files under this word in this Language, if any.
/// Compared on the fold, which is what the schema holds unique.
pub(super) fn tag_id_for_word(
    conn: &rusqlite::Connection,
    cookbook_id: &str,
    language: &str,
    name: &str,
) -> Result<Option<String>, OpError> {
    conn.query_row(
        "SELECT tag_id FROM tag_names \
           WHERE cookbook_id = ?1 AND language = ?2 AND name_folded = ?3",
        params![cookbook_id, language, folded_word(name)],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot look up Tag: {e}")))
}

/// The Tag a recipe arriving from elsewhere is filed under, in the receiving
/// Cookbook's own list (GLOSSARY.md, "Tag"): a word this Cookbook already files
/// by, in that Language, is that Tag; otherwise one is made, named in every
/// Language it arrived in. `None` when there is no name to file by. A Bundle's
/// tags, a Crouton library's (#128), and a Branch copied from another
/// Cookbook's all land through here.
///
/// A name from outside this instance is held to [`tag_name_fits`] before it
/// comes here. One already stored here is not, so a copy keeps every Tag of
/// the recipe it was made from.
pub(super) fn arriving_tag(
    conn: &rusqlite::Connection,
    cookbook_id: &str,
    names: &[(&str, &str)],
) -> Result<Option<String>, OpError> {
    for (language, name) in names {
        if let Some(found) = tag_id_for_word(conn, cookbook_id, language, name)? {
            return Ok(Some(found));
        }
    }
    if names.is_empty() {
        return Ok(None);
    }
    let tag_id = new_id("t");
    conn.execute(
        "INSERT INTO tags (id, cookbook_id) VALUES (?1, ?2)",
        params![tag_id, cookbook_id],
    )
    .map_err(|e| OpError::internal(format!("cannot create Tag: {e}")))?;
    for (language, name) in names {
        conn.execute(
            "INSERT OR IGNORE INTO tag_names (tag_id, cookbook_id, language, name, name_folded) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![tag_id, cookbook_id, language, name, folded_word(name)],
        )
        .map_err(|e| OpError::internal(format!("cannot name Tag: {e}")))?;
    }
    Ok(Some(tag_id))
}

/// File a Branch under a Tag, a no-op when it already is. Filing only ever
/// adds here: nothing that arrives from elsewhere takes a Tag away.
pub(super) fn file_branch_under(
    conn: &rusqlite::Connection,
    branch_id: &str,
    tag_id: &str,
) -> Result<(), OpError> {
    conn.execute(
        "INSERT OR IGNORE INTO branch_tags (branch_id, tag_id) VALUES (?1, ?2)",
        params![branch_id, tag_id],
    )
    .map_err(|e| OpError::internal(format!("cannot file recipe under Tag: {e}")))?;
    Ok(())
}

/// One Tag as a reader sees it: every name it has, and the one to show them —
/// their Reading Language where the Tag has a name there, and otherwise
/// whatever name it does have (#51). `language` says which of the two happened,
/// so a screen can mark a word standing in from another Language rather than
/// having to guess.
fn tag_summary(
    conn: &rusqlite::Connection,
    tag_id: &str,
    viewer_person_id: &str,
) -> Result<Value, OpError> {
    tag_summary_within(conn, tag_id, viewer_person_id, None, None)
}

/// [`tag_summary`], its `recipes` counted over the shelf of one Kitchen or one
/// Cookbook where one is named. A Cookbook named beside a Kitchen answers
/// alone, as it does in `list_tags`.
fn tag_summary_within(
    conn: &rusqlite::Connection,
    tag_id: &str,
    viewer_person_id: &str,
    kitchen_id: Option<&str>,
    cookbook_id: Option<&str>,
) -> Result<Value, OpError> {
    let of_cookbook = cookbook_of_tag(conn, tag_id)?;
    let named = names_of_tag(conn, tag_id)?;
    let reading_language = reading_language_of(conn, viewer_person_id)?;
    let shown = shown_name(&named, &reading_language);
    let word = shown.map(|(_, name)| folded_word(name));
    let names = names_json(&named);

    Ok(json!({
        "id": tag_id,
        "cookbook_id": of_cookbook,
        "name": shown.map(|(_, name)| name.as_str()),
        "language": shown.map(|(language, _)| language.as_str()),
        "names": names,
        "recipes": recipes_under_word(conn, tag_id, viewer_person_id, word.as_deref(), kitchen_id, cookbook_id)?,
        "own_recipes": recipes_with_tag(conn, tag_id)?,
        // Whether the word above is NOT in this reader's Reading Language
        // (#104). Said here rather than worked out by a screen, for the reason
        // a shelf entry's `language_fallback` is: the Reading Language lives on
        // the account, so a screen comparing against the *interface* locale
        // marks every tag wrongly for anybody whose two settings differ. Only
        // the Core knows which name it just chose and why.
        "language_fallback": shown.is_some_and(|(language, _)| language != &reading_language),
    }))
}

/// Every name a Tag has, as `(language, name)`.
fn names_of_tag(
    conn: &rusqlite::Connection,
    tag_id: &str,
) -> Result<Vec<(String, String)>, OpError> {
    let mut statement = conn
        .prepare("SELECT language, name FROM tag_names WHERE tag_id = ?1")
        .map_err(|e| OpError::internal(format!("cannot read Tag names: {e}")))?;
    statement
        .query_map(params![tag_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|e| OpError::internal(format!("cannot read Tag names: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read Tag names: {e}")))
}

/// Which rows of `branch_tags` are filed under the word of the Tag `?1`, as a
/// SQL condition. `?2` is the reader and `?3` the word they are shown for it,
/// in the fold
/// `tag_names` keeps.
///
/// **By its word, across every Cookbook the reader may see** (#131, question
/// 3). A shelf mixing several Cookbooks shows "Dessert" once however many of
/// them file by it, so filtering by it finds the recipes each of them filed
/// there. That is every Tag holding the word shown, in whatever Language it
/// was named (#851): `list_tags` merges on the word alone, and a French
/// *Pâtisserie* left out of an English one would be listed nowhere. A Tag
/// sharing another of this one's words in the same Language is the same word
/// too, so an English *Soup* that is also a French *Soupe* finds a
/// Kitchen-mate's *Soupe*.
///
/// The shelf's filter and the count beside a Tag both ask this, which is what
/// keeps them one number.
const FILED_UNDER_WORD: &str = "(branch_tags.tag_id = ?1 OR branch_tags.tag_id IN ( \
        SELECT alike.tag_id FROM tag_names AS alike \
         WHERE alike.cookbook_id IN \
               (SELECT cookbook_id FROM visible_cookbooks WHERE person_id = ?2) \
           AND (alike.name_folded = ?3 \
                OR EXISTS (SELECT 1 FROM tag_names AS this \
                            WHERE this.tag_id = ?1 \
                              AND this.language = alike.language \
                              AND this.name_folded = alike.name_folded))))";

/// The Branches filed under one Tag's word, for the shelf's Tag filter (#104).
///
/// Read once before the shelf's loop rather than asked per Lineage: the filter
/// is a set membership test, and forty recipes would otherwise be forty
/// queries.
pub(super) fn branches_with_tag(
    conn: &rusqlite::Connection,
    tag_id: &str,
    person_id: &str,
) -> Result<HashSet<String>, OpError> {
    let named = names_of_tag(conn, tag_id)?;
    let reading_language = reading_language_of(conn, person_id)?;
    let word = shown_name(&named, &reading_language).map(|(_, name)| folded_word(name));
    let mut statement = conn
        .prepare(&format!(
            "SELECT branch_tags.branch_id FROM branch_tags WHERE {FILED_UNDER_WORD}"
        ))
        .map_err(|e| OpError::internal(format!("cannot read a Tag's recipes: {e}")))?;
    statement
        .query_map(params![tag_id, person_id, word], |row| row.get(0))
        .map_err(|e| OpError::internal(format!("cannot read a Tag's recipes: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read a Tag's recipes: {e}")))
}

/// How many recipes the shelf shows when filtered by a Tag: **distinct
/// Lineages, not Branches** (#104), filed under its word in any Cookbook on
/// that shelf (#851).
///
/// Counted that way because it is a number the screen sets beside the shelf's
/// own. A Tag says *9 recipes* in Settings and the shelf says *9 tagged batch
/// cook*, and the shelf is one entry per Lineage (ADR 0027): counting rows of
/// `branch_tags` would say ten the moment somebody tagged both a recipe and its
/// Translation, which is one recipe on every screen that shows it.
fn recipes_under_word(
    conn: &rusqlite::Connection,
    tag_id: &str,
    person_id: &str,
    word: Option<&str>,
    kitchen_id: Option<&str>,
    cookbook_id: Option<&str>,
) -> Result<i64, OpError> {
    conn.query_row(
        &format!(
            "SELECT COUNT(DISTINCT branches.lineage_id) FROM branch_tags \
               JOIN branches ON branches.id = branch_tags.branch_id \
              WHERE {FILED_UNDER_WORD} \
                AND CASE \
                      WHEN ?5 IS NOT NULL THEN branches.cookbook_id = ?5 \
                      WHEN ?4 IS NOT NULL THEN branches.cookbook_id IN ({}) \
                      ELSE 1 \
                    END",
            cookbooks_seen_in("?4"),
        ),
        params![tag_id, person_id, word, kitchen_id, cookbook_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot count a Tag's recipes: {e}")))
}

/// How many recipes this one Tag is on: what renaming, merging or deleting it
/// reaches. Another Tag of the same word, a Kitchen-mate's or this Cookbook's
/// own in another Language, is untouched by all three.
fn recipes_with_tag(conn: &rusqlite::Connection, tag_id: &str) -> Result<i64, OpError> {
    conn.query_row(
        "SELECT COUNT(DISTINCT branches.lineage_id) FROM branch_tags \
         JOIN branches ON branches.id = branch_tags.branch_id \
         WHERE branch_tags.tag_id = ?1",
        params![tag_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot count a Tag's recipes: {e}")))
}

/// The Tags one recipe carries, as its reader sees them.
pub(super) fn tags_of_branch(
    conn: &rusqlite::Connection,
    branch_id: &str,
    viewer_person_id: &str,
) -> Result<Vec<Value>, OpError> {
    tag_ids_of_branch(conn, branch_id)?
        .iter()
        .map(|id| tag_summary(conn, id, viewer_person_id))
        .collect()
}

/// The words of the Tags one recipe carries, as a reader of this Language is
/// shown them. A search reads these on every recipe and shows no count, so
/// none is made.
pub(super) fn tag_words_of_branch(
    conn: &rusqlite::Connection,
    branch_id: &str,
    reading_language: &str,
) -> Result<Vec<String>, OpError> {
    let mut words = Vec::new();
    for tag_id in tag_ids_of_branch(conn, branch_id)? {
        let named = names_of_tag(conn, &tag_id)?;
        words.extend(shown_name(&named, reading_language).map(|(_, name)| name.clone()));
    }
    Ok(words)
}

fn tag_ids_of_branch(conn: &rusqlite::Connection, branch_id: &str) -> Result<Vec<String>, OpError> {
    let mut statement = conn
        .prepare(
            "SELECT branch_tags.tag_id FROM branch_tags \
             JOIN tags ON tags.id = branch_tags.tag_id \
             WHERE branch_tags.branch_id = ?1 ORDER BY tags.created_at, tags.id",
        )
        .map_err(|e| OpError::internal(format!("cannot read a recipe's Tags: {e}")))?;
    statement
        .query_map(params![branch_id], |row| row.get(0))
        .map_err(|e| OpError::internal(format!("cannot read a recipe's Tags: {e}")))?
        .collect::<Result<_, _>>()
        .map_err(|e| OpError::internal(format!("cannot read a recipe's Tags: {e}")))
}

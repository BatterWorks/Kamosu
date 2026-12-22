//! Related Recipes: the link between two Lineages, and reading a recipe's
//! links back as shelf entries (#105).

use super::*;

/// How `set_related_recipe`'s far end was named (#105).
///
/// A Related Recipe link is between two Lineages, so either name resolves to
/// the same row. A Branch is the ordinary way to say it, because that is what
/// a screen and an agent are both holding. A Lineage is the way to say it
/// about a recipe that has since been deleted, which has no Branch left to
/// name and would otherwise leave a link nobody could ever break.
pub enum RelatedSide<'a> {
    Branch(&'a str),
    Lineage(&'a str),
}

impl Core {
    /// Relate a Recipe to another, or take that relation back off. The link is
    /// kept by the Cookbook the first Recipe belongs to, with its recipes
    /// (#131, question 3): only its Co-authors make or break one, and the far
    /// end may be any Recipe they may see, in any Cookbook (question 8). The
    /// stored pair is canonically ordered, so asking from either end of one
    /// Cookbook's link changes the same untyped, two-way link (#52).
    ///
    /// **The other side may be named by its Lineage as well as by its Branch**
    /// (#105), which is what makes a link breakable after the recipe at the far
    /// end is deleted. A deleted Branch leaves its Lineage behind, and the link
    /// was always stored between two Lineages, so naming one names the thing
    /// the link is actually made of. Relating still requires a Recipe the
    /// caller may see: a Lineage with no Branch in sight can only be unlinked,
    /// never linked, because there is no recipe to point at.
    pub fn set_related_recipe(
        &self,
        caller: &Caller,
        branch_id: &str,
        other: RelatedSide<'_>,
        related: bool,
    ) -> Result<Value, OpError> {
        let person_id = caller.person_id.as_str();
        self.db().with_conn(|conn| {
            let no_such_recipe = || OpError::not_found("no such Recipe on this shelf");
            let no_such_related = || OpError::not_found("no such related Recipe on this shelf");

            let (cookbook_id, lineage_id, title) =
                recipe_shelf_identity(conn, branch_id)?.ok_or_else(no_such_recipe)?;
            ensure_changes_branch(conn, branch_id, caller, no_such_recipe)?;
            // The Cookbook an Operator acting as one looks after, whose other
            // recipes they relate this one to and read back (#302).
            let looked_after = looks_after(conn, caller)?.then(|| cookbook_id.clone());

            // The far end's Lineage, and its title where the caller may still
            // see it. A title is only ever written on the way in, so the one
            // case with no title to offer is the one case that cannot insert.
            let (related_lineage_id, related_title) = match other {
                RelatedSide::Branch(related_branch_id) => {
                    let (related_cookbook_id, related_lineage_id, related_title) =
                        recipe_shelf_identity(conn, related_branch_id)?
                            .ok_or_else(no_such_related)?;
                    // Any Recipe the caller may see, in whichever Cookbook; one
                    // they may not is not here at all (ADR 0040). An Operator
                    // acting as one adds the recipes of the Cookbook they look
                    // after, and only those, so that its Co-authors never read
                    // a title they could not see (#302).
                    if looked_after.as_deref() != Some(related_cookbook_id.as_str()) {
                        ensure_sees_or_absent(
                            conn,
                            &related_cookbook_id,
                            person_id,
                            no_such_related,
                        )?;
                    }
                    (related_lineage_id, Some(related_title))
                }
                RelatedSide::Lineage(related_lineage_id) => {
                    // Nothing here reads a Cookbook the caller may not see: the
                    // row this touches is keyed on the recipe's own Cookbook,
                    // and the far end is looked for only among what the caller
                    // may see, so a Lineage id from anywhere reaches nothing
                    // else.
                    //
                    // The name stored is the one the shelf would show this
                    // reader, which is the same one `get_recipe` will answer
                    // with, so the two cannot disagree about what a link is
                    // called.
                    let reading_language = reading_language_of(conn, person_id)?;
                    let on_shelf = related_branch_on_shelf(
                        conn,
                        person_id,
                        looked_after.as_deref(),
                        related_lineage_id,
                        &reading_language,
                    )?;
                    match on_shelf {
                        Some(branch) => (related_lineage_id.to_string(), Some(branch.title)),
                        None if !related => (related_lineage_id.to_string(), None),
                        None => return Err(no_such_related()),
                    }
                }
            };
            if lineage_id == related_lineage_id {
                return Err(OpError::bad_request("a Recipe cannot be Related to itself"));
            }
            // Relating needs both names, since the row remembers them precisely
            // so a line stays readable when either recipe later leaves.
            let related_title = match (related, related_title) {
                (true, None) => return Err(no_such_related()),
                (_, title) => title.unwrap_or_default(),
            };

            let (lineage_a_id, lineage_a_name, lineage_b_id, lineage_b_name) =
                if lineage_id < related_lineage_id {
                    (lineage_id.as_str(), title.as_str(), related_lineage_id.as_str(), related_title.as_str())
                } else {
                    (related_lineage_id.as_str(), related_title.as_str(), lineage_id.as_str(), title.as_str())
                };
            if related {
                conn.execute(
                    "INSERT OR IGNORE INTO related_recipes \
                     (cookbook_id, lineage_a_id, lineage_b_id, lineage_a_name, lineage_b_name) \
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![cookbook_id, lineage_a_id, lineage_b_id, lineage_a_name, lineage_b_name],
                )
                .map_err(|e| OpError::internal(format!("cannot relate Recipes: {e}")))?;
                remember_who_sees(
                    conn,
                    (&cookbook_id, lineage_a_id, lineage_b_id),
                    person_id,
                    looked_after.as_deref(),
                )?;
            } else {
                conn.execute(
                    "DELETE FROM related_recipes WHERE cookbook_id = ?1 AND lineage_a_id = ?2 AND lineage_b_id = ?3",
                    params![cookbook_id, lineage_a_id, lineage_b_id],
                )
                .map_err(|e| OpError::internal(format!("cannot remove Related Recipe: {e}")))?;
            }
            Ok(json!({
                "related_recipes": related_recipes_of_lineage(
                    conn,
                    &cookbook_id,
                    &lineage_id,
                    person_id,
                    looked_after.as_deref(),
                )?
            }))
        })
    }
}

/// Keep who may see each end of a link as it is made: everybody who sees a
/// Branch whose History holds the title the link remembers, and an Operator
/// making it in the Cookbook they look after. They alone are shown that title
/// once they can open no Branch of the recipe (#859). Somebody whose own
/// Branch never had it is not among them: another Branch's title may be one
/// they never saw.
fn remember_who_sees(
    conn: &rusqlite::Connection,
    (cookbook_id, lineage_a_id, lineage_b_id): (&str, &str, &str),
    person_id: &str,
    looked_after: Option<&str>,
) -> Result<(), OpError> {
    conn.execute(
        "INSERT OR IGNORE INTO related_recipe_seen_by \
         (cookbook_id, lineage_a_id, lineage_b_id, lineage_id, person_id) \
         SELECT link.cookbook_id, link.lineage_a_id, link.lineage_b_id, \
                branches.lineage_id, seer.person_id \
           FROM related_recipes AS link \
           JOIN branches ON branches.lineage_id IN (link.lineage_a_id, link.lineage_b_id) \
           JOIN (SELECT person_id, cookbook_id FROM visible_cookbooks \
                 UNION SELECT ?4, ?5) AS seer ON seer.cookbook_id = branches.cookbook_id \
          WHERE link.cookbook_id = ?1 AND link.lineage_a_id = ?2 AND link.lineage_b_id = ?3 \
            AND EXISTS (SELECT 1 FROM branch_versions AS held \
                          JOIN versions ON versions.id = held.version_id \
                         WHERE held.branch_id = branches.id \
                           AND json_extract(versions.content, '$.title') = \
                               CASE WHEN branches.lineage_id = link.lineage_a_id \
                                    THEN link.lineage_a_name ELSE link.lineage_b_name END)",
        params![
            cookbook_id,
            lineage_a_id,
            lineage_b_id,
            person_id,
            looked_after
        ],
    )
    .map(|_| ())
    .map_err(|e| OpError::internal(format!("cannot keep who sees a Related Recipe: {e}")))
}

/// Carry who could see each recipe with the links copied from one Cookbook
/// into another, but not onto a link `into` had already that remembers it by
/// another title.
pub(super) fn copy_who_sees(
    conn: &rusqlite::Connection,
    from: &str,
    into: &str,
) -> Result<(), OpError> {
    conn.execute(
        "INSERT OR IGNORE INTO related_recipe_seen_by \
         (cookbook_id, lineage_a_id, lineage_b_id, lineage_id, person_id) \
         SELECT ?2, seen.lineage_a_id, seen.lineage_b_id, seen.lineage_id, seen.person_id \
           FROM related_recipe_seen_by AS seen \
           JOIN related_recipes AS old USING (cookbook_id, lineage_a_id, lineage_b_id) \
           JOIN related_recipes AS new \
             ON new.cookbook_id = ?2 AND new.lineage_a_id = old.lineage_a_id \
            AND new.lineage_b_id = old.lineage_b_id \
          WHERE seen.cookbook_id = ?1 \
            AND CASE WHEN seen.lineage_id = old.lineage_a_id \
                     THEN old.lineage_a_name = new.lineage_a_name \
                     ELSE old.lineage_b_name = new.lineage_b_name END",
        params![from, into],
    )
    .map(|_| ())
    .map_err(|e| OpError::internal(format!("cannot carry who sees Related Recipes: {e}")))
}

/// The Cookbook, Lineage, and current title of one Branch. These are the three
/// facts a shelf link needs from either end, so the two lookups in
/// `set_related_recipe` cannot drift apart.
fn recipe_shelf_identity(
    conn: &rusqlite::Connection,
    branch_id: &str,
) -> Result<Option<(String, String, String)>, OpError> {
    conn.query_row(
        "SELECT branches.cookbook_id, branches.lineage_id, json_extract(versions.content, '$.title') \
         FROM branches JOIN versions ON versions.id = branches.head_version_id WHERE branches.id = ?1",
        params![branch_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read Recipe: {e}")))
}

/// The Branch a Related Recipe names: its id, its title, its Main Photo where
/// it has one, and the Language it is written in.
struct RelatedBranch {
    branch_id: String,
    title: String,
    main_photo: Option<String>,
    language: String,
}

/// The Branch a Related Recipe names, among what the reader may see, or
/// `None` where they may see no Branch of the Lineage any more.
///
/// **Which Branch is `shelf_of`'s rule**, written here as an ordering rather
/// than a second copy of its reasoning: the one in the reader's own Language,
/// their own before anybody else's, and failing that the oldest, which the
/// caller then marks as a fallback. A Language preference may never hide a
/// recipe from its owner (ADR 0006).
///
/// One function because there are two questions with one answer — whether a
/// link still points at something, and whether something can be pointed at —
/// and when they were two functions they promptly disagreed about Language.
///
/// `looked_after` is a Cookbook an Operator acting as one reaches beyond what
/// they see (#302): its Branches count as on their shelf here.
fn related_branch_on_shelf(
    conn: &rusqlite::Connection,
    person_id: &str,
    looked_after: Option<&str>,
    lineage_id: &str,
    reading_language: &str,
) -> Result<Option<RelatedBranch>, OpError> {
    conn.query_row(
        &format!(
            "SELECT branches.id, json_extract(versions.content, '$.title'), \
                    json_extract(versions.content, '$.main_photo'), branches.language \
             FROM branches JOIN versions ON versions.id = branches.head_version_id \
             WHERE ({} OR branches.cookbook_id = ?4) AND branches.lineage_id = ?2 \
             ORDER BY branches.language = ?3 DESC, {} \
             LIMIT 1",
            visible_to("branches", "?1"),
            own_first("branches", "?1"),
        ),
        params![person_id, lineage_id, reading_language, looked_after],
        |row| {
            Ok(RelatedBranch {
                branch_id: row.get(0)?,
                title: row.get(1)?,
                main_photo: row.get(2)?,
                language: row.get(3)?,
            })
        },
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read related Recipe: {e}")))
}

/// The Related Recipes one Lineage carries in one Cookbook. A Lineage the
/// reader may no longer see is deliberately returned with its remembered title
/// and no Branch id: text is better than a broken pointer (#52). One they
/// could not see when it was related either is left out, since its title was
/// never theirs to read (#859).
pub(super) fn related_recipes_of_lineage(
    conn: &rusqlite::Connection,
    cookbook_id: &str,
    lineage_id: &str,
    person_id: &str,
    looked_after: Option<&str>,
) -> Result<Vec<Value>, OpError> {
    // Which Branch a related recipe names is the shelf's question, answered the
    // shelf's way: the one written in the reader's own Language, and where the
    // Lineage has none, the oldest, marked as a fallback. A preference may never
    // hide a recipe from its owner (ADR 0006), and #105 is what first put these
    // on a screen where the difference is visible.
    let reading_language = reading_language_of(conn, person_id)?;
    let links: Vec<(String, String, bool)> = {
        let mut statement = conn
            .prepare(
                "SELECT CASE WHEN lineage_a_id = ?2 THEN lineage_b_id ELSE lineage_a_id END, \
                        CASE WHEN lineage_a_id = ?2 THEN lineage_b_name ELSE lineage_a_name END, \
                        EXISTS (SELECT 1 FROM related_recipe_seen_by AS seen \
                                 WHERE seen.cookbook_id = link.cookbook_id \
                                   AND seen.lineage_a_id = link.lineage_a_id \
                                   AND seen.lineage_b_id = link.lineage_b_id \
                                   AND seen.lineage_id <> ?2 AND seen.person_id = ?3) \
                 FROM related_recipes AS link \
                 WHERE cookbook_id = ?1 AND (lineage_a_id = ?2 OR lineage_b_id = ?2) \
                 ORDER BY created_at, lineage_a_id, lineage_b_id",
            )
            .map_err(|e| OpError::internal(format!("cannot read Related Recipes: {e}")))?;
        statement
            .query_map(params![cookbook_id, lineage_id, person_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .map_err(|e| OpError::internal(format!("cannot read Related Recipes: {e}")))?
            .collect::<Result<_, _>>()
            .map_err(|e| OpError::internal(format!("cannot read Related Recipes: {e}")))?
    };

    let mut shown = Vec::new();
    for (related_lineage_id, remembered_title, could_see) in links {
        let present = related_branch_on_shelf(
            conn,
            person_id,
            looked_after,
            &related_lineage_id,
            &reading_language,
        )?;
        // A Lineage that has left the shelf keeps its remembered name and
        // gives up everything that pointed at a recipe: no Branch to open,
        // no picture, and no Language to mark, because there is no recipe
        // here to have any of them.
        let (branch_id, title, main_photo, language) = match present {
            Some(branch) => (
                Some(branch.branch_id),
                branch.title,
                branch.main_photo,
                Some(branch.language),
            ),
            None if could_see => (None, remembered_title, None, None),
            None => continue,
        };
        shown.push(json!({
            "lineage_id": related_lineage_id,
            "branch_id": branch_id,
            "title": title,
            "main_photo": main_photo,
            "language": language,
            // The mark, and the whole of the mark, on `shelf_entry`'s rule:
            // an Unknown recipe is honestly more than one Language, so it
            // is not in any Language the reader failed to ask for and is
            // never marked (ADR 0006).
            "language_fallback": language.as_deref().is_some_and(|language| {
                language != reading_language && !crate::language::is_stated_unknown(language)
            }),
        }));
    }
    Ok(shown)
}

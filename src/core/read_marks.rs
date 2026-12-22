//! **A recipe's read mark** (#869): one short value a shelf entry gives a
//! recipe, which `get_recipe`, `get_thread` and `shopping_basis` answer too. A
//! phone keeps those three answers, and learns from the shelf alone which of
//! them Kamosu would answer differently now.
//!
//! **Worked out on every read, and stored nowhere.** It is a hash of the rows
//! the three answers are built from, as this reader reads them, so there is no
//! write that can forget to move it, and a restored Backup cannot bring back a
//! mark a phone holds for something else.
//!
//! **An area adding something to one of those answers adds the rows it reads
//! here.** The three `a_recipes_read_mark_moves` behaviour tests hold the changes
//! there are today.
//!
//! Three things are left out on purpose, since each would have phones read
//! recipes again for something no page shows from the kept copy: how far a
//! cooking has got (`get_current_attempt` answers that), how many recipes
//! share a Tag, and what an Operator acting as one reaches beyond their shelf,
//! where the mark says nothing.

use rusqlite::types::ValueRef;

use super::*;

/// The marks of some of one reader's recipes. Each question is asked once for
/// all of them, so a whole shelf costs about what a few recipes do.
pub(super) struct ReadMarks {
    marks: HashMap<String, String>,
}

/// One recipe's mark as it is worked out, or that of one used as a Component,
/// with what its rows named that a later question answers.
#[derive(Default)]
struct Marking {
    hash: Sha256,
    /// Its Branches the reader may see, each with the Cookbook holding it.
    branches: Vec<(String, String)>,
    hands: Vec<String>,
    foods: Vec<String>,
    components: Vec<String>,
}

/// What keeps a query to the Branches asked about: of the Lineages in `?1`, in
/// the Cookbooks the reader may see, which are `?2`. It is `visible_to` with
/// its list read once, since asking it of every row is what a shelf pays for.
const SEEN: &str = "branches.lineage_id IN (SELECT value FROM json_each(?1)) \
                    AND branches.cookbook_id IN (SELECT value FROM json_each(?2))";

/// The Readings of the Versions `held` picks, on the Branches reading them. A
/// Version's shared Readings are taken in the Languages the Branch reads it
/// in, and of the corrections by hand this Branch's own (`readings_read_by`),
/// a shared Reading a correction overrides included: it moves nothing alone.
fn readings_where(held: &str) -> String {
    format!(
        "SELECT branches.lineage_id, readings.food_id, readings.lineage_id, readings.target, \
                branches.id, readings.version_id, readings.language, readings.branch_id, \
                readings.line_index, readings.amount, readings.unit \
           FROM branches \
           JOIN branch_versions ON branch_versions.branch_id = branches.id \
           JOIN readings ON readings.version_id = branch_versions.version_id \
            AND (readings.branch_id = branches.id \
                 OR (readings.branch_id = '' AND readings.language IN \
                     (branches.language, COALESCE(branch_versions.language, branches.language)))) \
          WHERE {held} \
          ORDER BY branches.id, branch_versions.sequence, readings.branch_id, \
                   readings.language, readings.line_index"
    )
}

fn failed(e: rusqlite::Error) -> OpError {
    OpError::internal(format!("cannot work out a recipe's read mark: {e}"))
}

/// One value into the hash, its kind and length first, so no two different
/// rows can write the same bytes.
fn add(hash: &mut Sha256, value: ValueRef<'_>) {
    let mut bytes = |kind: u8, bytes: &[u8]| {
        hash.update([kind]);
        hash.update((bytes.len() as u64).to_le_bytes());
        hash.update(bytes);
    };
    match value {
        ValueRef::Null => bytes(0, &[]),
        ValueRef::Integer(number) => bytes(1, &number.to_le_bytes()),
        ValueRef::Real(number) => bytes(2, &number.to_le_bytes()),
        ValueRef::Text(text) => bytes(3, text),
        ValueRef::Blob(blob) => bytes(4, blob),
    }
}

fn add_text(hash: &mut Sha256, text: &str) {
    add(hash, ValueRef::Text(text.as_bytes()));
}

/// Every row a query answers, into the mark of the Lineage its first column
/// names, under a name of its own, so no row can pass for another query's.
/// `taken` keeps what a later question needs.
fn add_rows(
    conn: &Connection,
    markings: &mut HashMap<String, Marking>,
    named: &str,
    sql: &str,
    about: &[&dyn rusqlite::ToSql],
    taken: impl Fn(&mut Marking, &rusqlite::Row<'_>) -> rusqlite::Result<()>,
) -> Result<(), OpError> {
    let mut statement = conn.prepare(sql).map_err(failed)?;
    let columns = statement.column_count();
    let mut rows = statement.query(about).map_err(failed)?;
    while let Some(row) = rows.next().map_err(failed)? {
        let lineage_id: String = row.get(0).map_err(failed)?;
        let Some(marking) = markings.get_mut(&lineage_id) else {
            continue;
        };
        add_text(&mut marking.hash, named);
        for column in 1..columns {
            add(&mut marking.hash, row.get_ref(column).map_err(failed)?);
        }
        taken(marking, row).map_err(failed)?;
    }
    Ok(())
}

/// What `add_rows` keeps of a Reading: the Food it names, or the Lineage.
fn keep_targets(marking: &mut Marking, row: &rusqlite::Row<'_>) -> rusqlite::Result<()> {
    marking.foods.extend(row.get::<_, Option<String>>(1)?);
    marking.components.extend(row.get::<_, Option<String>>(2)?);
    Ok(())
}

fn ids(
    conn: &Connection,
    sql: &str,
    about: &[&dyn rusqlite::ToSql],
) -> Result<Vec<String>, OpError> {
    conn.prepare(sql)
        .map_err(failed)?
        .query_map(about, |row| row.get(0))
        .map_err(failed)?
        .collect::<Result<_, _>>()
        .map_err(failed)
}

impl ReadMarks {
    /// The mark of each of these Lineages for this reader, every Branch of it
    /// they may see together: each one's Thread names the others.
    pub(super) fn of(
        conn: &Connection,
        person_id: &str,
        lineage_ids: &[String],
    ) -> Result<Self, OpError> {
        let reader = Reader::of(conn, person_id)?;
        let own_cookbook_id = cookbook_of_person(conn, person_id)?;
        let mut markings: HashMap<String, Marking> = lineage_ids
            .iter()
            .map(|lineage_id| {
                let mut marking = Marking::default();
                add_text(&mut marking.hash, &reader.language);
                add_text(&mut marking.hash, &format!("{:?}", reader.measures));
                add_text(&mut marking.hash, &own_cookbook_id);
                (lineage_id.clone(), marking)
            })
            .collect();
        let asked = json!(lineage_ids).to_string();
        let cookbooks_seen = json!(ids(
            conn,
            "SELECT cookbook_id FROM visible_cookbooks WHERE person_id = ?1",
            params![person_id],
        )?)
        .to_string();
        let seen: &[&dyn rusqlite::ToSql] = params![asked, cookbooks_seen];

        // The Branches of each recipe, and who holds them.
        add_rows(
            conn,
            &mut markings,
            "branch",
            &format!(
                "SELECT branches.lineage_id, branches.id, branches.cookbook_id, \
                        branches.hand_id, branches.name, branches.arrived, branches.language, \
                        branches.origin_address, branches.head_version_id \
                   FROM branches WHERE {SEEN} ORDER BY branches.created_at, branches.id"
            ),
            seen,
            |marking, row| {
                marking.branches.push((row.get(1)?, row.get(2)?));
                marking.hands.push(row.get(3)?);
                Ok(())
            },
        )?;
        // Each one's History. A Version's content is its id.
        add_rows(
            conn,
            &mut markings,
            "version",
            &format!(
                "SELECT branches.lineage_id, branch_versions.hand_id, branch_versions.branch_id, \
                        branch_versions.sequence, branch_versions.version_id, \
                        branch_versions.parent_version_id, branch_versions.name, \
                        branch_versions.change_note, branch_versions.created_at, \
                        branch_versions.translates_version_id, branch_versions.language \
                   FROM branches \
                   JOIN branch_versions ON branch_versions.branch_id = branches.id \
                  WHERE {SEEN} ORDER BY branches.id, branch_versions.sequence"
            ),
            seen,
            |marking, row| {
                marking.hands.push(row.get(1)?);
                Ok(())
            },
        )?;
        add_rows(
            conn,
            &mut markings,
            "step by hand",
            &format!(
                "SELECT branches.lineage_id, by_hand.branch_id, by_hand.version_id, \
                        by_hand.step_index, by_hand.uses \
                   FROM branches \
                   JOIN step_uses_by_hand AS by_hand ON by_hand.branch_id = branches.id \
                  WHERE {SEEN} \
                  ORDER BY by_hand.branch_id, by_hand.version_id, by_hand.step_index"
            ),
            seen,
            |_, _| Ok(()),
        )?;
        add_rows(
            conn,
            &mut markings,
            "tag",
            &format!(
                "SELECT branches.lineage_id, branch_tags.branch_id, branch_tags.tag_id, \
                        tag_names.language, tag_names.name \
                   FROM branches \
                   JOIN branch_tags ON branch_tags.branch_id = branches.id \
                   LEFT JOIN tag_names ON tag_names.tag_id = branch_tags.tag_id \
                  WHERE {SEEN} \
                  ORDER BY branch_tags.branch_id, branch_tags.tag_id, tag_names.language"
            ),
            seen,
            |_, _| Ok(()),
        )?;
        // The cookings of everybody the reader cooks with, theirs included.
        // Whether one In Progress can still be resumed decides the Yield the
        // recipe is read at (`wanted_yield`), and turns with the clock alone.
        // An As Cooked counts here once it is kept as a Version, which decides
        // the Version the cooking is shown on.
        add_rows(
            conn,
            &mut markings,
            "attempt",
            &format!(
                "SELECT attempts.lineage_id, attempts.id, people.id, people.name, \
                        attempts.version_id, attempts.cooking_yield, attempts.note, \
                        attempts.rating, attempts.photographs, attempts.created_at, \
                        attempts.finished_at, \
                        {RESUMABLE}, \
                        (SELECT kept.version_id FROM branch_versions AS kept \
                           JOIN branches ON branches.id = kept.branch_id \
                          WHERE kept.version_id = attempts.as_cooked_version_id \
                            AND branches.lineage_id = attempts.lineage_id AND {} LIMIT 1) \
                   FROM attempts JOIN people ON people.id = attempts.person_id \
                  WHERE attempts.lineage_id IN (SELECT value FROM json_each(?1)) \
                    AND attempts.person_id IN ({}) \
                  ORDER BY attempts.created_at, attempts.id",
                visible_to("branches", "?2"),
                company_of("?2"),
            ),
            params![asked, person_id],
            |_, _| Ok(()),
        )?;
        add_own_as_cooked(conn, &mut markings, params![asked, person_id])?;
        add_rows(
            conn,
            &mut markings,
            "reading",
            &readings_where(SEEN),
            seen,
            keep_targets,
        )?;

        let inner = components(conn, person_id, &markings)?;
        let foods = foods_as_read(conn, &reader, markings.values().chain(inner.values()))?;
        let component_marks: HashMap<String, (String, Vec<String>)> = inner
            .into_iter()
            .map(|(lineage_id, mut marking)| {
                add_foods(&mut marking, &foods);
                (
                    lineage_id,
                    (hex::encode(marking.hash.finalize()), marking.components),
                )
            })
            .collect();

        // Few recipes are Translations or have Related Recipes, so the rest
        // are asked nothing about either.
        let translations: HashSet<String> = ids(
            conn,
            "SELECT DISTINCT branch_id FROM branch_versions WHERE translates_version_id IS NOT NULL",
            params![],
        )?
        .into_iter()
        .collect();
        let related: HashSet<String> = ids(
            conn,
            "SELECT lineage_a_id FROM related_recipes \
             UNION SELECT lineage_b_id FROM related_recipes",
            params![],
        )?
        .into_iter()
        .collect();
        let mut hands: HashMap<String, Option<String>> = HashMap::new();
        let mut cookbooks: HashMap<String, String> = HashMap::new();
        let mut marks = HashMap::new();
        for (lineage_id, mut marking) in markings {
            for hand_id in std::mem::take(&mut marking.hands) {
                if !hands.contains_key(&hand_id) {
                    let name = conn
                        .query_row(
                            &format!("SELECT {}", hand_name_sql("?1")),
                            params![hand_id],
                            |row| row.get(0),
                        )
                        .map_err(failed)?;
                    hands.insert(hand_id.clone(), name);
                }
                let name = hands[&hand_id].as_deref();
                add_text(&mut marking.hash, name.unwrap_or_default());
            }
            // Three answers with a rule of their own, taken whole: what the
            // Cookbook holding each Branch is called and who writes it, how
            // the Branch stands as a Translation, against a source the reader
            // may not see, and the Cookbook's Related Recipes.
            for (branch_id, cookbook_id) in &marking.branches {
                if !cookbooks.contains_key(cookbook_id) {
                    let label = canonical_json(&cookbook_label(conn, cookbook_id)?);
                    cookbooks.insert(cookbook_id.clone(), label);
                }
                add_text(&mut marking.hash, &cookbooks[cookbook_id]);
                if translations.contains(branch_id) {
                    let translation = translation_of_branch(conn, &lineage_id, branch_id)?;
                    add_text(&mut marking.hash, &canonical_json(&translation));
                }
                if related.contains(&lineage_id) {
                    let related = related_recipes_of_lineage(
                        conn,
                        cookbook_id,
                        &lineage_id,
                        person_id,
                        None,
                    )?;
                    add_text(&mut marking.hash, &canonical_json(&json!(related)));
                }
            }
            add_foods(&mut marking, &foods);
            // Every recipe a line names as a Component, to the bottom, once
            // each and in the order met.
            let mut met = HashSet::new();
            let mut to_open = marking.components;
            while let Some(component) = to_open.pop() {
                if let Some((held, components)) = component_marks.get(&component)
                    && met.insert(component)
                {
                    add_text(&mut marking.hash, held);
                    to_open.extend(components.iter().cloned());
                }
            }
            marks.insert(lineage_id, hex::encode(&marking.hash.finalize()[..8]));
        }
        Ok(Self { marks })
    }

    /// The mark of the one Lineage an answer is about.
    pub(super) fn of_one(
        conn: &Connection,
        person_id: &str,
        lineage_id: &str,
    ) -> Result<String, OpError> {
        let lineage_id = lineage_id.to_string();
        let marks = Self::of(conn, person_id, std::slice::from_ref(&lineage_id))?;
        Ok(marks.of_lineage(&lineage_id).to_string())
    }

    /// The mark of one of the Lineages these were made for.
    pub(super) fn of_lineage(&self, lineage_id: &str) -> &str {
        &self.marks[lineage_id]
    }
}

/// What the reader changed at the stove, on each of their own cookings, as the
/// Thread answers it: which words, whether they were declined, and the
/// Readings `measure_as_cooked` lays beside them. Those are read off the
/// Version and the recipe it was cooked from, which may have left the reader's
/// sight since. Nobody else is ever answered it, so nobody else's moves a mark.
///
/// The rows it is worked out from and not the answer, which costs a shelf of
/// changed cookings most of a second. A cooking from before #883 names no
/// recipe, and takes every correction of its Version.
fn add_own_as_cooked(
    conn: &Connection,
    markings: &mut HashMap<String, Marking>,
    own: &[&dyn rusqlite::ToSql],
) -> Result<(), OpError> {
    const OWN: &str = "attempts.lineage_id IN (SELECT value FROM json_each(?1)) \
                       AND attempts.person_id = ?2 AND attempts.as_cooked_version_id IS NOT NULL";
    add_rows(
        conn,
        markings,
        "as cooked",
        &format!(
            "SELECT attempts.lineage_id, attempts.id, attempts.as_cooked_version_id, \
                    attempts.promotion_declined_at IS NOT NULL, attempts.branch_id, \
                    attempts.language \
               FROM attempts WHERE {OWN} ORDER BY attempts.created_at, attempts.id"
        ),
        own,
        |_, _| Ok(()),
    )?;
    add_rows(
        conn,
        markings,
        "as cooked reading",
        &format!(
            "SELECT attempts.lineage_id, readings.food_id, readings.lineage_id, readings.target, \
                    attempts.id, readings.language, readings.branch_id, readings.line_index, \
                    readings.amount, readings.unit \
               FROM attempts \
               JOIN readings ON readings.version_id = attempts.version_id \
                AND (readings.branch_id = '' OR attempts.branch_id IS NULL \
                     OR readings.branch_id = attempts.branch_id) \
              WHERE {OWN} \
              ORDER BY attempts.created_at, attempts.id, readings.branch_id, readings.language, \
                       readings.line_index"
        ),
        own,
        |marking, row| {
            marking.foods.extend(row.get::<_, Option<String>>(1)?);
            Ok(())
        },
    )
}

/// Every recipe these name as a Component, and those name in turn: the Branch
/// of it this reader is given, as `unfold_components` gives it, at its newest
/// Version. One they see no Branch of is marked as nothing but itself.
fn components(
    conn: &Connection,
    person_id: &str,
    markings: &HashMap<String, Marking>,
) -> Result<HashMap<String, Marking>, OpError> {
    let mut inner: HashMap<String, Marking> = HashMap::new();
    let mut to_open: Vec<String> = markings
        .values()
        .flat_map(|marking| marking.components.iter().cloned())
        .collect();
    while let Some(lineage_id) = to_open.pop() {
        if inner.contains_key(&lineage_id) {
            continue;
        }
        let mut marking = Marking::default();
        add_text(&mut marking.hash, &lineage_id);
        let held: Option<(String, String, String)> = conn
            .query_row(
                &format!(
                    "SELECT branches.id, branches.head_version_id, branches.language \
                       FROM branches WHERE branches.lineage_id = ?1 AND {} ORDER BY {} LIMIT 1",
                    visible_to("branches", "?2"),
                    own_first("branches", "?2"),
                ),
                params![lineage_id, person_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(failed)?;
        inner.insert(lineage_id.clone(), marking);
        let Some((branch_id, head_version_id, language)) = held else {
            continue;
        };
        add_rows(
            conn,
            &mut inner,
            "held",
            "SELECT ?1, ?2, ?3, ?4",
            params![lineage_id, branch_id, head_version_id, language],
            |_, _| Ok(()),
        )?;
        // A picture the Component's Branch withholds is left out of it.
        add_rows(
            conn,
            &mut inner,
            "withheld",
            "SELECT ?1, hash FROM photographs_withheld WHERE holder_id = ?2 ORDER BY hash",
            params![lineage_id, branch_id],
            |_, _| Ok(()),
        )?;
        add_rows(
            conn,
            &mut inner,
            "reading",
            &readings_where(
                "branches.id = ?1 AND branch_versions.version_id = branches.head_version_id",
            ),
            params![branch_id],
            keep_targets,
        )?;
        to_open.extend(inner[&lineage_id].components.iter().cloned());
    }
    Ok(inner)
}

/// What a recipe's answers take from each Food these name: the name this
/// reader is shown and its Language, and what a cup of it weighs, set by hand
/// or shipped, as `readings_to_measure` works it out.
fn foods_as_read<'a>(
    conn: &Connection,
    reader: &Reader,
    markings: impl Iterator<Item = &'a Marking>,
) -> Result<HashMap<String, String>, OpError> {
    let named: HashSet<&String> = markings.flat_map(|marking| &marking.foods).collect();
    let mut statement = conn
        .prepare(
            "SELECT foods.id, foods.cup_weight_grams, food_names.language, food_names.name \
               FROM foods LEFT JOIN food_names ON food_names.food_id = foods.id \
              WHERE foods.id IN (SELECT value FROM json_each(?1)) \
              ORDER BY food_names.language, food_names.position",
        )
        .map_err(failed)?;
    let mut rows = statement
        .query(params![json!(named).to_string()])
        .map_err(failed)?;
    // By id: the cup weight set by hand, and each name with its Language.
    type Named = (Option<f64>, Vec<(String, String)>);
    let mut foods: HashMap<String, Named> = HashMap::new();
    while let Some(row) = rows.next().map_err(failed)? {
        let (_, names) = foods
            .entry(row.get(0).map_err(failed)?)
            .or_insert((row.get(1).map_err(failed)?, Vec::new()));
        if let Some(language) = row.get(2).map_err(failed)? {
            names.push((language, row.get(3).map_err(failed)?));
        }
    }
    Ok(foods
        .into_iter()
        .map(|(food_id, (set_by_hand, names))| {
            let cup_weight = set_by_hand
                .or_else(|| units::shipped_cup_weight(names.iter().map(|(_, name)| name.as_str())));
            let as_read = json!([shown_name(&names, &reader.language), cup_weight]);
            (food_id, as_read.to_string())
        })
        .collect())
}

fn add_foods(marking: &mut Marking, foods: &HashMap<String, String>) {
    for food_id in &marking.foods {
        add_text(
            &mut marking.hash,
            foods.get(food_id).map_or("", String::as_str),
        );
    }
}

//! The few small helpers several areas of the Core call and no one area owns.

use super::*;

/// Every Version a Branch holds, as a SQL table of `branch_id` and
/// `version_id`: its chain, and each Version a collapse replaced on it, which
/// a phone or a tab opened before then may still name (#548).
pub(super) const VERSIONS_HELD: &str = "(SELECT branch_id, version_id FROM branch_versions \
      UNION ALL SELECT branch_id, version_id FROM folded_versions)";

pub(super) fn is_sixteen_hex(hex: &str) -> bool {
    hex.len() == 16
        && hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// **When a write was made**, in the form every stored time in Kamosu takes
/// (#77, ADR 0013).
///
/// A phone with no signal keeps the writes it may make, the Attempt's and the
/// Shopping List's, and sends them once it can. Each then says when it was
/// really made, as `written_at`, so an Attempt started at your parents' on
/// Saturday is dated Saturday, and a change made yesterday cannot undo one
/// made this morning on the iPad. Absent is now, which is every write that
/// reached the server when it was made.
///
/// The phone's clock is trusted to say *when*, since it is the cook's own
/// record, but never to say *later than now*: a clock running fast would
/// otherwise win every argument against every other device until the real
/// time caught up.
pub(super) fn written_moment(
    conn: &Connection,
    written_at: Option<&str>,
) -> Result<String, OpError> {
    let (moment, now): (Option<String>, String) = conn
        .query_row(
            "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?1), strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            params![written_at.unwrap_or("now")],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| OpError::internal(format!("cannot read the time: {e}")))?;
    let moment = moment.ok_or_else(|| {
        OpError::bad_request("written_at must be a time, such as 2026-09-19T14:05:00.000Z")
    })?;
    Ok(if moment > now { now } else { moment })
}

/// **A held write's times moved onto the server's clock** (#537). A phone
/// that held writes with no network says, as it sends them, what its own
/// clock reads (`sent_at`). Its `written_at`, `started_at` and a held start's
/// `finished_at` were read off
/// that same clock, so each is moved by the gap between the two, and a phone
/// a minute slow no longer writes a minute in the past. The difference is
/// counted in whole milliseconds, which is how SQLite holds a time, so a
/// phone whose clock agrees moves nothing. `sent_at` goes no further than
/// this: no Operation reads it.
pub(super) fn on_the_servers_clock(conn: &Connection, input: &mut Value) -> Result<(), OpError> {
    let Some(Value::String(sent_at)) = input.as_object_mut().and_then(|o| o.remove("sent_at"))
    else {
        return Ok(());
    };
    let gap: Option<i64> = conn
        .query_row(
            "SELECT CAST(round((julianday('now') - julianday(?1)) * 86400000) AS INTEGER)",
            params![sent_at],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read the time: {e}")))?;
    let gap = gap.ok_or_else(|| {
        OpError::bad_request("sent_at must be a time, such as 2026-09-19T14:05:00.000Z")
    })?;
    for field in ["written_at", "started_at", "finished_at"] {
        let Some(Value::String(at)) = input.get(field) else {
            continue;
        };
        let moved: Option<String> = conn
            .query_row(
                "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?1, printf('%+.3f seconds', ?2 / 1000.0))",
                params![at, gap],
                |row| row.get(0),
            )
            .map_err(|e| OpError::internal(format!("cannot read the time: {e}")))?;
        // A time that does not parse is left for the Operation to refuse in
        // its own words, as it would be without `sent_at`.
        if let Some(moved) = moved {
            input[field] = Value::String(moved);
        }
    }
    Ok(())
}

/// The name a Hand is shown by, as a SQL expression over the column holding
/// it (GLOSSARY.md, "Hand"; ADR 0015). A Hand this instance minted is named
/// live — a Person's from `people`, a Cookbook's from the Cookbook answering
/// to it now (ADR 0041) — so renaming either reaches every Version and Branch
/// at once. A Kitchen's is what a Branch a Kitchen wrote before Cookbooks
/// carries. A Hand that arrived in a Bundle is named by what arrived with it
/// (#67). NULL for a Hand nothing here names, which the screen says in words
/// rather than printing an id.
pub(super) fn hand_name_sql(column: &str) -> String {
    format!(
        "COALESCE((SELECT name FROM people WHERE id = {column}), \
                  (SELECT {} FROM cookbook_hands WHERE cookbook_hands.hand_id = {column}), \
                  (SELECT name FROM kitchens WHERE hand_id = {column}), \
                  (SELECT name FROM arrived_hands WHERE hand_id = {column}))",
        cookbook_name_sql("cookbook_hands.cookbook_id"),
    )
}

/// A Branch id that names nothing here — and, by ADR 0040, a Branch in a
/// Cookbook the caller may not see.
pub(super) fn no_such_branch() -> OpError {
    OpError::not_found("no such Branch")
}

/// One word reduced to the form every spelling of it shares, so a Kitchen can
/// hold one word once. This is Unicode canonical caseless matching — decompose,
/// case-fold, decompose again — written out as a value rather than a comparison
/// so the fold can be stored and indexed.
///
/// It settles both ways one word arrives looking like two. Case: *Été* and
/// *été* are one word, which SQLite's own NOCASE cannot say, folding ASCII
/// alone. And shape: an *é* typed as one character and an *e* followed by a
/// combining accent look identical on screen and are different bytes — a French
/// cookbook meets both, depending on the keyboard.
///
/// What it does not fold is what the Unicode default fold leaves alone: *straße*
/// and *strasse* stay two words. That is the standard's own line, not one drawn
/// here.
pub(super) fn folded_word(name: &str) -> String {
    use caseless::Caseless;
    use unicode_normalization::UnicodeNormalization;
    name.chars().nfd().default_case_fold().nfd().collect()
}

pub(crate) fn random_bytes(n: usize) -> Vec<u8> {
    let mut bytes = vec![0u8; n];
    SysRng
        .try_fill_bytes(&mut bytes)
        .expect("the operating system random source is unavailable");
    bytes
}

std::thread_local! {
    /// What a Sample Library build on this thread is told by, and how many
    /// ids it has made, or nothing outside one.
    static IDS_IN_A_BUILD: std::cell::RefCell<Option<(Vec<u8>, u64)>> =
        const { std::cell::RefCell::new(None) };
}

/// A new id for a row: its prefix, `_`, and sixteen hex digits, as `l_` and a
/// Lineage's. An id names a row and grants nothing: whatever a row lets its
/// holder do goes by a Secret of its own, which `generate_secret` makes.
///
/// Random, save inside a Sample Library build, where each id is the next of
/// one fixed sequence drawn from the story. Every build of the same story then
/// gives every row the same id, and what is drawn from an id is drawn alike
/// each time: a recipe's Cover reads its Lineage id and nothing else, so `just
/// docs-pictures` could not take the same picture twice of a recipe with no
/// photograph (#792). Another story, a step added to it, draws another
/// sequence, so no id of one story's recipe names a different recipe in
/// another's.
pub(crate) fn new_id(prefix: &str) -> String {
    let bytes = IDS_IN_A_BUILD.with(|build| {
        let mut build = build.borrow_mut();
        let (story, count) = build.as_mut()?;
        let mut hasher = Sha256::new();
        hasher.update(&story[..]);
        hasher.update(count.to_le_bytes());
        *count += 1;
        Some(hasher.finalize()[..8].to_vec())
    });
    let bytes = bytes.unwrap_or_else(|| random_bytes(8));
    format!("{prefix}_{}", hex::encode(bytes))
}

/// While it is held, every id this thread makes is the next of the fixed
/// sequence its story draws, from its start; once it is dropped, ids are
/// random again. Only a Sample Library build holds one.
pub(crate) struct SampleLibraryIds(());

impl SampleLibraryIds {
    /// `story` is the story's own text, which the sequence is drawn from.
    pub(crate) fn start(story: &[u8]) -> Self {
        let told_by = Sha256::digest(story).to_vec();
        IDS_IN_A_BUILD.with(|build| *build.borrow_mut() = Some((told_by, 0)));
        Self(())
    }
}

impl Drop for SampleLibraryIds {
    fn drop(&mut self) {
        IDS_IN_A_BUILD.with(|build| *build.borrow_mut() = None);
    }
}

pub(super) fn required_text<'a>(value: &'a str, field: &str) -> Result<&'a str, OpError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(OpError::bad_request(format!("{field} is required")));
    }
    Ok(value)
}

/// A Person's name, looked up live (GLOSSARY.md, "Hand").
pub(super) fn person_name(conn: &Connection, person_id: &str) -> Result<String, OpError> {
    // A Person here is named live. A Hand that arrived in a Bundle is named by
    // what arrived with it, and nothing else ever will name it (#67).
    conn.query_row(
        "SELECT name FROM people WHERE id = ?1 \
         UNION ALL SELECT name FROM arrived_hands WHERE hand_id = ?1 LIMIT 1",
        params![person_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read a Person's name: {e}")))?
    // An account deleted after minting a link leaves the link working — ending
    // one is its own deliberate act (ADR 0018) and closing an account is not
    // it. What is lost is the name, and saying so beats printing an id.
    .ok_or(())
    .or_else(|()| Ok("somebody who has since left".to_string()))
}

#[cfg(test)]
mod tests {
    use super::folded_word;

    /// The fold is what holds one word to one Tag, so it is checked directly
    /// rather than only through the Operations that lean on it.
    #[test]
    fn one_word_folds_to_one_form_however_it_was_typed() {
        // Case, ASCII and beyond it.
        assert_eq!(folded_word("Dessert"), folded_word("dessert"));
        assert_eq!(folded_word("ÉTÉ"), folded_word("été"));
        assert_eq!(folded_word("RÁPIDO"), folded_word("rápido"));

        // Shape: one character, or a letter and a combining accent.
        assert_eq!(folded_word("crème"), folded_word("cre\u{0300}me"));
        assert_eq!(folded_word("Crème"), folded_word("CRE\u{0300}ME"));

        // And words that really are different stay different.
        assert_ne!(folded_word("dessert"), folded_word("desert"));
        assert_ne!(folded_word("été"), folded_word("ete"));
    }
}

#[cfg(test)]
mod ids {
    use super::*;

    #[test]
    fn an_id_is_its_prefix_and_sixteen_hex_digits_and_random_outside_a_build() {
        let one = new_id("l");
        assert!(one.starts_with("l_") && is_sixteen_hex(&one[2..]), "{one}");
        assert_ne!(new_id("l"), new_id("l"));
    }

    #[test]
    fn every_build_of_a_story_makes_the_same_ids_in_the_same_order_and_only_while_it_lasts() {
        let made = |story: &[u8]| {
            let _build = SampleLibraryIds::start(story);
            [new_id("l"), new_id("b"), new_id("t")]
        };
        let first = made(b"a story");
        assert_eq!(first, made(b"a story"));
        assert_ne!(first[0][2..], first[1][2..]);
        // Another story draws another sequence.
        let other = made(b"a story, one step longer");
        assert!(
            first.iter().all(|id| !other[..].contains(id)),
            "{first:?} {other:?}"
        );
        // After the build, ids are random again.
        assert_ne!(new_id("l"), new_id("l"));
        assert!(!first.contains(&new_id("l")));
    }
}

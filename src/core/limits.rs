//! How long the short texts of a recipe and of an account may be (#967), and
//! what becomes of a longer one that no declaration stands in front of: one
//! an Import or a web page brings, and one stored before the limit.
//!
//! What a caller sends is refused by the Catalogue's `maxLength`, before an
//! Operation sees it. What a Bundle carries is held to nothing: its Versions
//! are named by their content, so nothing in one may be cut short.

use super::*;

/// The most characters a name may hold (#967): what a Person, a Kitchen, a
/// Cookbook, a key, a Food or a recipe is called, and the amount and noun of a
/// Yield. Each is a few words, far short of this, is stored whole and comes
/// back with every list that shows it. The Catalogue declares it on each
/// Operation that takes one, so a longer one is refused before it is read.
pub const LONGEST_NAME: usize = 200;

/// The most characters a text of a sentence or two may hold (#538, #967).
pub const LONGEST_LINE: usize = 2_000;

/// The most characters each short text of a recipe may hold (#967), by where
/// it sits in the content. A recipe's title comes back with every shelf, and
/// a Demo's visitor may write all of them in a cooking's changes.
pub const RECIPE_LIMITS: [(&[&str], usize); 5] = [
    (&["title"], LONGEST_NAME),
    (&["yield", "amount"], LONGEST_NAME),
    (&["yield", "noun"], LONGEST_NAME),
    (&["source", "text"], LONGEST_LINE),
    (&["source", "link"], crate::operations::LONGEST_LINK),
];

/// [`required_text`] for a name that no Operation declares, as the sign-in
/// routes take theirs, held to [`LONGEST_NAME`] here.
pub(super) fn required_name<'a>(value: &'a str, field: &str) -> Result<&'a str, OpError> {
    let value = required_text(value, field)?;
    if too_long(value, LONGEST_NAME) {
        return Err(OpError::bad_request(format!(
            "'{field}' must be at most {LONGEST_NAME} characters"
        )));
    }
    Ok(value)
}

pub(crate) fn too_long(text: &str, most: usize) -> bool {
    text.chars().nth(most).is_some()
}

/// `text` shortened to at most `most` characters at a word's end, marked `…`.
fn shortened(text: &str, most: usize) -> String {
    let kept: String = text.chars().take(most - 1).collect();
    let whole_words = match kept.rfind(char::is_whitespace) {
        // One long word, or a last one that would take most of it away.
        Some(at) if at * 2 > kept.len() => &kept[..at],
        _ => &kept,
    };
    format!("{}…", whole_words.trim_end())
}

fn field_at<'a>(content: &'a Value, at: &[&str]) -> Option<&'a str> {
    at.iter()
        .try_fold(content, |held, field| held.get(*field))?
        .as_str()
}

/// **What an Import or a web page brought, within the limits, with nothing
/// lost**: each text that is too long goes whole to the top of the recipe's
/// note. A title and a Source's words also stay where they were, shortened,
/// since a recipe needs the one and a link the other. A Yield is left empty,
/// since a shortened one would count something nobody wrote, and so is a
/// link, which would open nothing. `None` where everything fits.
pub(super) fn fitted_recipe(content: &Value) -> Option<Value> {
    let mut fitted = content.clone();
    let mut moved = Vec::new();
    for (at, most) in RECIPE_LIMITS {
        let Some(text) = field_at(content, at).filter(|text| too_long(text, most)) else {
            continue;
        };
        match at {
            // Both halves are one line of the note, whichever is too long.
            ["yield", _] => {
                if !fitted["yield"].is_null() {
                    let part = |field| field_at(content, &["yield", field]).unwrap_or_default();
                    moved.push(format!("{} {}", part("amount"), part("noun")));
                    fitted["yield"] = Value::Null;
                }
            }
            ["source", "link"] => {
                moved.push(text.to_string());
                fitted["source"]["link"] = Value::Null;
            }
            _ => {
                moved.push(text.to_string());
                *at.iter().fold(&mut fitted, |held, field| &mut held[*field]) =
                    json!(shortened(text, most));
            }
        }
    }
    if moved.is_empty() {
        return None;
    }
    moved.extend(content["note"].as_str().map(str::to_string));
    fitted["note"] = json!(moved.join("\n\n"));
    Some(fitted)
}

/// **A cooking's recipe with the texts its cook never touched put back
/// whole.** The cooking screen sends the recipe it cooked beside the lines the
/// cook changed, and one stored before the limit has a title or a Yield too
/// long to send, so it sends as much of each as the limit takes
/// (`cutToFit` in `ui/src/lib/longest.ts`). That much of the stored text is
/// the stored text: left as sent, the cooking would rename the recipe it is
/// kept on.
pub(super) fn whole_where_cut(mut content: Value, cooked: &Value) -> Value {
    for (at, most) in RECIPE_LIMITS {
        if let (Some(sent), Some(stored)) = (field_at(&content, at), field_at(cooked, at))
            && too_long(stored, most)
            && stored.chars().take(most).collect::<String>().trim_end() == sent
        {
            let stored = json!(stored);
            if let Some(field) = at
                .iter()
                .try_fold(&mut content, |held, field| held.get_mut(*field))
            {
                *field = stored;
            }
        }
    }
    content
}

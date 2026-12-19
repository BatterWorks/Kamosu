//! The figures a source writes as text, read the same way by every importer
//! that meets one (#853): what a recipe makes, its calories, and whether a
//! time says more than its minutes. A web page, a recipe file, and Paprika's
//! and Mealie's exports all write `Serves 4 to 6`, and one reading of it lives here.
//!
//! What a reading cannot hold whole is the caller's to keep in the Note.

use crate::units::{self, is_fraction_glyph};
use crate::words::{self, Words};

/// Whether a Yield's noun says servings and no more, as Paprika's and Mealie's
/// text does in English, so the recipe's Language words it.
pub(crate) fn is_servings(noun: &str) -> bool {
    matches!(
        noun.to_lowercase().as_str(),
        "serving" | "servings" | "people" | "persons"
    )
}

/// Every set of words there is. A figure is read before the recipe's Language
/// is asked, and each word looked up here sits against a number, where no
/// Language's word means something else in another.
fn all_words() -> [&'static Words; 2] {
    // English, French and Spanish are read as one set.
    [words::of("en"), words::of("nl")]
}

/// A Yield read out of free text.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct WrittenYield {
    /// The count, as written: the lower end of a range.
    pub(crate) amount: String,
    /// What is counted, or `None` where the text named nothing, which is
    /// servings in the recipe's Language.
    pub(crate) noun: Option<String>,
    /// Whether the text gave an upper end too, which a Yield cannot hold.
    pub(crate) is_range: bool,
}

/// The Yield in `written`: the first count, the lower end of a range, and the
/// words after it as the noun. `Serves 4`, `4` and `Servings: 4` are four of
/// nothing named; `about 20 rolls` is twenty rolls, and `Two 10-inch pizzas`
/// two `10-inch pizzas`. Text with no count in it, `a big pot` or `(1/2-cup
/// servings)`, is no Yield.
pub(crate) fn recipe_yield(written: &str) -> Option<WrittenYield> {
    let Count {
        amount,
        rest,
        is_range,
    } = first_count(written)?;
    let upper = (!is_range).then(|| past_range(&amount, rest)).flatten();
    let noun = upper
        .unwrap_or(rest)
        .trim_start_matches([':', ',', ')', ' ', '-', '–', '—'])
        .trim();
    Some(WrittenYield {
        noun: (!noun.is_empty()).then(|| noun.to_string()),
        is_range: is_range || upper.is_some(),
        amount,
    })
}

/// The first count in a text.
struct Count<'a> {
    amount: String,
    /// The text after it.
    rest: &'a str,
    /// Whether it was the lower end of a range written with a slash, `4/6`,
    /// whose upper end is no part of `rest`.
    is_range: bool,
}

/// What a number a cook writes out counts, which it does where a figure after
/// it is a size: `Two 10-inch pizzas`. *Un* and *een* are articles as often as
/// they are numbers, so of the words for one only *one* counts.
fn counting_word(word: &str) -> Option<u32> {
    let word = word.to_lowercase();
    all_words()
        .iter()
        .find_map(|words| words.number_words.get(&word))
        .filter(|count| count.fract() == 0.0 && (**count > 1.0 || word == "one"))
        .map(|count| *count as u32)
}

/// How far a figure runs from the start of `text`: `4`, `1.5`, `1/2`, `1½`.
fn figure_end(text: &str) -> usize {
    text.find(|c: char| !(c.is_ascii_digit() || ".,/⁄".contains(c) || is_fraction_glyph(c)))
        .unwrap_or(text.len())
}

/// Whether the figure before `rest` is joined to what it measures, and so is a
/// size and no count: `1/2-cup servings`, `12" pizza`, `9x13 pan`.
fn is_a_size(rest: &str) -> bool {
    rest.starts_with('"')
        || rest
            .strip_prefix('-')
            .is_some_and(|after| after.starts_with(char::is_alphabetic))
        || rest
            .strip_prefix(['x', '×'])
            .is_some_and(|after| after.starts_with(|c: char| c.is_ascii_digit()))
}

/// The fraction after a whole number, `1/2` of `1 1/2 cups` or `½` of `1 ½
/// cups`, and the text after it. `8 3/4-cup servings` has none: its fraction
/// is the size of each.
fn fraction_after(rest: &str) -> Option<(&str, &str)> {
    let after = rest.strip_prefix(' ')?;
    let (fraction, rest) = after.split_at(figure_end(after));
    let is_fraction = fraction.starts_with(is_fraction_glyph)
        || (fraction.contains(['/', '⁄']) && fraction.starts_with(|c: char| c.is_ascii_digit()));
    (is_fraction && !is_a_size(rest)).then_some((fraction, rest))
}

/// The lower end of a range written with a slash, as French writes one: `4/6
/// personnes`. `1/2` is a fraction, and so is `3/4` before a Unit.
fn lower_of_slash<'a>(figure: &'a str, rest: &str) -> Option<&'a str> {
    let (lower, upper) = figure.split_once('/')?;
    let (from, to) = (lower.parse::<f64>().ok()?, upper.parse::<f64>().ok()?);
    let measured = || {
        let word = rest.split_whitespace().next().unwrap_or_default();
        all_words().iter().any(|words| words.unit(word).is_some())
    };
    let is_fraction = units::written_fraction(from, to).is_some() && (from == 1.0 || measured());
    (!is_fraction && from < to).then_some(lower)
}

fn first_count(written: &str) -> Option<Count<'_>> {
    let figure_at = written.find(|c: char| c.is_ascii_digit() || is_fraction_glyph(c));
    let word = written
        .split_inclusive(char::is_whitespace)
        .scan(0, |at, word| {
            let start = *at;
            *at += word.len();
            Some((start, word))
        })
        .take_while(|(start, _)| figure_at.is_none_or(|figure| *start < figure))
        .find_map(|(start, word)| {
            let count = counting_word(word.trim().trim_matches(|c: char| !c.is_alphabetic()))?;
            Some((count, &written[start + word.len()..]))
        });
    if let Some((count, rest)) = word {
        return Some(Count {
            amount: count.to_string(),
            rest: rest.trim_start(),
            is_range: false,
        });
    }

    let from = &written[figure_at?..];
    let (figure, rest) = from.split_at(figure_end(from));
    let figure = figure.trim_end_matches(['.', ',', '/']);
    if is_a_size(rest) {
        return None;
    }
    if let Some(lower) = lower_of_slash(figure, rest) {
        return Some(Count {
            amount: lower.to_string(),
            rest: rest.trim_start(),
            is_range: true,
        });
    }
    let (amount, rest) = match fraction_after(rest) {
        Some((fraction, rest)) => (format!("{figure} {fraction}"), rest),
        None => (figure.to_string(), rest),
    };
    Some(Count {
        amount,
        rest: rest.trim_start(),
        is_range: false,
    })
}

/// The text after the upper end of a range that opens at `lower`, where `rest`
/// goes on with one: `-6`, `– 6`, `to 6`, `à 6`, `to 2 1/2`, `to six`. What
/// follows a dash is no upper end where it is a size or no more than the
/// lower one: `24 - 2 inch cookies`.
fn past_range<'a>(lower: &str, rest: &'a str) -> Option<&'a str> {
    let after = past_joint(rest)?.trim_start();
    let (figure, rest) = after.split_at(figure_end(after));
    let (upper, rest) = if figure.is_empty() {
        let end = after
            .find(|c: char| !c.is_alphabetic())
            .unwrap_or(after.len());
        (counting_word(&after[..end])?.to_string(), &after[end..])
    } else if is_a_size(rest) {
        return None;
    } else if let Some((fraction, rest)) = fraction_after(rest) {
        (format!("{figure} {fraction}"), rest)
    } else {
        (figure.to_string(), rest)
    };
    let is_more = match (units::parse_amount(lower), units::parse_amount(&upper)) {
        (Some(lower), Some(upper)) => upper > lower,
        _ => true,
    };
    is_more.then(|| rest.trim_start())
}

/// The text after what joins a range's two ends: a hyphen, a dash, or the
/// word a Language joins them with.
fn past_joint(rest: &str) -> Option<&str> {
    if let Some(after) = rest.strip_prefix(['-', '–', '—']) {
        return Some(after);
    }
    let (word, after) = rest.split_once(char::is_whitespace)?;
    all_words()
        .iter()
        .any(|words| words.amount_ranges.has(word))
        .then_some(after)
}

/// The calories `written` opens with, or `None` where no one number is sure.
///
/// A separator before three digits is the trouble: `1,200`, `1.200` and
/// `1 200` are twelve hundred in one country or another, and an app that
/// rounds nothing writes `131.725`. No serving holds a hundred thousand
/// calories, so three digits before the separator make it a decimal, and one
/// makes it thousands. Two could be either, `12.500`, and so could a point
/// after five or more, `9.375`: both are left unread.
pub(crate) fn calories(written: &str) -> Option<f64> {
    let digits = |text: &str| {
        text.find(|c: char| !c.is_ascii_digit())
            .unwrap_or(text.len())
    };
    let written = written.trim();
    let (lead, mut rest) = written.split_at(digits(written));
    if lead.is_empty() {
        return None;
    }
    let mut groups: Vec<(char, &str)> = Vec::new();
    while let Some(separator) = rest.chars().next() {
        let after = &rest[separator.len_utf8()..];
        let group = &after[..digits(after)];
        let separates = match separator {
            ',' | '.' => !group.is_empty(),
            '\'' | '’' => group.len() == 3,
            _ => separator.is_whitespace() && group.len() == 3,
        };
        if !separates {
            break;
        }
        groups.push((separator, group));
        rest = &after[group.len()..];
    }

    let Some(((last, tail), before)) = groups.split_last() else {
        return lead.parse().ok();
    };
    let is_point = matches!(last, ',' | '.');
    let whole = |groups: &[(char, &str)]| {
        let grouped = lead.len() <= 3
            && groups
                .iter()
                .all(|(separator, group)| *separator == groups[0].0 && group.len() == 3);
        (groups.is_empty() || grouped).then(|| {
            groups
                .iter()
                .fold(lead.to_string(), |number, (_, group)| number + group)
        })
    };
    let number = if before.is_empty() {
        let decimal = is_point && (tail.len() != 3 || lead.len() >= 3 || lead == "0");
        match (decimal, lead.len()) {
            (true, _) => format!("{lead}.{tail}"),
            (false, 1) if *last != '.' || lead < "5" => format!("{lead}{tail}"),
            (false, _) => return None,
        }
    } else if before.iter().all(|(separator, _)| separator != last) && is_point {
        // `1.200,5`: the last one is the decimal's.
        format!("{}.{tail}", whole(before)?)
    } else {
        whole(&groups)?
    };
    number.parse().ok()
}

/// A length of time read out of free text.
#[derive(Debug, PartialEq)]
pub(crate) struct WrittenTime {
    pub(crate) minutes: f64,
    /// Whether the minutes hold all the text says, so nothing is left for the
    /// Note.
    pub(crate) whole: bool,
}

/// The time in `written`, a field that holds nothing but a time, read as a
/// Step's timer is. A bare `m` is minutes here, where a Step's could be
/// metres. A first figure that counts something else, `1 day 2 hours`, makes
/// it no time: what follows is only part of it.
pub(crate) fn time(written: &str, language: &str) -> Option<WrittenTime> {
    let written = with_minutes_spelled(written);
    if let Some(at) = written.find(|c: char| c.is_ascii_digit() || is_fraction_glyph(c)) {
        let word: String = written[at..]
            .chars()
            .skip_while(|c| !c.is_alphabetic())
            .take_while(|c| c.is_alphabetic())
            .collect();
        let counts_time = all_words().iter().any(|words| {
            words.seconds_each(&word).is_some()
                || words.amount_ranges.has(&word)
                || words.timer_adds.has(&word)
                || words.half_words.has(&word)
        });
        if !counts_time {
            return None;
        }
    }
    let seconds = units::step_duration(&written, language)?;
    Some(WrittenTime {
        minutes: seconds as f64 / 60.0,
        whole: is_only_a_duration(&written),
    })
}

/// `written` in lower case, a bare `m` after a figure as `min`: `1h30m`, `45 m`.
fn with_minutes_spelled(written: &str) -> String {
    let mut spelled = String::with_capacity(written.len());
    let mut last = ' ';
    let lower = written.to_lowercase();
    let mut characters = lower.chars().peekable();
    while let Some(c) = characters.next() {
        let alone = !characters.peek().is_some_and(|next| next.is_alphabetic());
        if c == 'm' && alone && last.is_ascii_digit() {
            spelled.push_str(" min");
        } else {
            spelled.push(c);
        }
        if !c.is_whitespace() {
            last = c;
        }
    }
    spelled
}

/// Whether `written` says a length of time and nothing else, so the minutes
/// read from it hold all of it: `1 hr 30 mins`, `1 1/2 hours`, `3 h, 30 min`.
/// A range, `20/25 minutes` among them, a word such as `about` or
/// `overnight`, or a note in brackets is more than the minutes hold.
fn is_only_a_duration(written: &str) -> bool {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut numeric = false;
    for c in written.chars() {
        let is_numeric = c.is_ascii_digit() || c == '.' || c == '/' || is_fraction_glyph(c);
        if c.is_whitespace() || c == ',' {
            words.push(std::mem::take(&mut word));
        } else if !word.is_empty() && is_numeric != numeric {
            words.push(std::mem::replace(&mut word, c.to_string()));
        } else {
            word.push(c);
        }
        numeric = is_numeric;
    }
    words.push(word);
    words.retain(|word| !word.is_empty());
    let seconds_each = |word: &str| {
        all_words()
            .iter()
            .find_map(|words| words.seconds_each(word))
    };
    words.iter().enumerate().all(|(at, word)| {
        if word.contains('/') {
            // Only an hour is written as a fraction; a slash before minutes
            // is a range.
            return words.get(at + 1).and_then(|unit| seconds_each(unit)) == Some(3600);
        }
        word.starts_with(|c: char| c.is_ascii_digit() || is_fraction_glyph(c))
            || seconds_each(word).is_some()
            || word.eq_ignore_ascii_case("s")
            || all_words().iter().any(|words| words.timer_adds.has(word))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_yield_reads_past_a_range_in_every_language() {
        for (written, amount, noun, is_range) in [
            ("4 à 6 personnes", "4", Some("personnes"), true),
            ("Pour 4 ou 5 personnes", "4", Some("personnes"), true),
            ("4 a 6 raciones", "4", Some("raciones"), true),
            ("4 tot 6 personen", "4", Some("personen"), true),
            ("4—6", "4", None, true),
            ("12 to 14 1-inch balls", "12", Some("1-inch balls"), true),
            ("1½ cups", "1½", Some("cups"), false),
            ("1 ½ cups", "1 ½", Some("cups"), false),
            ("Pour six personnes", "6", Some("personnes"), false),
            ("Voor vier personen", "4", Some("personen"), false),
            ("4/6 personnes", "4", Some("personnes"), true),
            ("3/4 personnes", "3", Some("personnes"), true),
            ("3/4 cup", "3/4", Some("cup"), false),
            ("1/2 loaf", "1/2", Some("loaf"), false),
            ("8 3/4-cup servings", "8", Some("3/4-cup servings"), false),
            ("12 ½-inch rolls", "12", Some("½-inch rolls"), false),
            ("2 to 2 1/2 cups", "2", Some("cups"), true),
            ("3–3 ½ cups", "3", Some("cups"), true),
            ("24 - 2 inch cookies", "24", Some("2 inch cookies"), false),
            ("1 - 9x13 pan", "1", Some("9x13 pan"), false),
            ("4 a la carte plates", "4", Some("a la carte plates"), false),
        ] {
            assert_eq!(
                recipe_yield(written),
                Some(WrittenYield {
                    amount: amount.to_string(),
                    noun: noun.map(str::to_string),
                    is_range
                }),
                "{written}"
            );
        }
        assert_eq!(recipe_yield("9x13 pan"), None);
        assert_eq!(recipe_yield("Un gros plat"), None);
    }

    #[test]
    fn calories_read_past_a_separator_or_not_at_all() {
        for (written, read) in [
            ("308 calories", Some(308.0)),
            ("528.3 calories", Some(528.3)),
            ("131,7 kcal", Some(131.7)),
            ("131.725", Some(131.725)),
            ("0.250", Some(0.25)),
            ("1,200 kcal", Some(1200.0)),
            ("1.200 kcal", Some(1200.0)),
            ("1\u{202f}200 kcal", Some(1200.0)),
            ("1'200 kcal", Some(1200.0)),
            ("1,200.5 kcal", Some(1200.5)),
            ("1.200,5 kcal", Some(1200.5)),
            ("1,234,567", Some(1_234_567.0)),
            ("308.", Some(308.0)),
            ("12.500 kcal", None),
            ("9.375 kcal", None),
            ("9,375 kcal", Some(9375.0)),
            ("12 500 kcal", None),
            ("1.2.3", None),
            ("about 300", None),
            ("", None),
        ] {
            assert_eq!(calories(written), read, "{written}");
        }
    }

    #[test]
    fn a_time_says_whether_its_minutes_hold_it_all() {
        for (written, minutes) in [
            ("30 minutes", 30.0),
            ("1 hr 30 mins", 90.0),
            ("1hr 20mins", 80.0),
            ("4.5hrs", 270.0),
            ("1 1/2 hours", 90.0),
            ("3 h, 30 m", 210.0),
            ("1h30m", 90.0),
            ("1H30M", 90.0),
            ("45 m", 45.0),
            ("1 heure 30 minutes", 90.0),
        ] {
            let read = time(written, "en");
            assert_eq!(
                read,
                Some(WrittenTime {
                    minutes,
                    whole: true
                }),
                "{written}"
            );
        }
        for (written, minutes) in [
            ("about 1 1/2 hours", 90.0),
            ("35 to 40 mins", 35.0),
            ("20/25 minutes", 20.0),
            ("1-2hrs", 60.0),
            ("1 hour + salting", 60.0),
            ("40 mins (plus proving)", 40.0),
        ] {
            let read = time(written, "en");
            assert_eq!(
                read,
                Some(WrittenTime {
                    minutes,
                    whole: false
                }),
                "{written}"
            );
        }
        assert_eq!(
            time("1 uur en 30 minuten", "nl"),
            Some(WrittenTime {
                minutes: 90.0,
                whole: true
            })
        );
        for none in ["1 day 2 hours", "10 servings 30 minutes", "overnight"] {
            assert_eq!(time(none, "en"), None, "{none}");
        }
    }
}

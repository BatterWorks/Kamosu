//! Durations in Step text: the timer a Step offers, read out of its words
//! (ADR 0011, #157). Moved out of [`crate::units`] whole (#736), which
//! re-exports what it offers.

use crate::words::{self, Loose, Words};

use super::{FRACTIONS, fold, parse_plain};

/// The denominators a written fraction of an hour uses — *1/2 hour*,
/// *3/4 hour*, *1 1/8 hours* — the common cooking ones and no others. A slash
/// between two numbers is otherwise a range (*cuire 20/25 minutes*), which is
/// how French writes one.
///
/// **Only an hour is written as a fraction** (#157, chosen there). Before
/// minutes the slash stays a range, because *cuire 3/4 minutes* is French for
/// three to four, and a written fraction of a minute is rare where that range
/// is common.
const DENOMINATORS: &[f64] = &[2.0, 3.0, 4.0, 8.0];

/// One piece of a Step's text, as the duration reader sees it. Whitespace
/// produces nothing at all, so `20-30 min` and `20 - 30 min` are one shape.
enum Piece {
    Number(f64),
    Word(String),
    /// A dash: the punctuation half of a range.
    Dash,
    /// A slash, which is a range too (*20/25 minutes*) unless the two numbers
    /// either side of it read as a fraction (*1/2 hour*).
    Slash,
    /// A mark that ends a clause: a comma, a bracket, a full stop.
    Stop,
    /// Anything else, such as an apostrophe. Present rather than skipped, so
    /// that a range's two ends must genuinely be adjacent.
    Other,
}

/// [`fold`], with combining marks dropped as well — the same second, looser
/// rule `core::folded_for_search` runs on, and for the same reason: *à* and *a*
/// are one range word, and *heures* must read the same however the accent was
/// typed.
///
/// It is not a call to that function because the dependency runs the other way:
/// `core` uses `units`, never the reverse. What the two share is the rule, and
/// the rule is written down in both places rather than in neither.
pub(crate) fn fold_loosely(word: &str) -> String {
    use unicode_normalization::char::is_combining_mark;
    fold(word)
        .chars()
        .filter(|c| !is_combining_mark(*c))
        .collect()
}

/// **The timer a Step offers**, in seconds, or nothing.
///
/// Read out of the Step's own text at display time and stored nowhere
/// (ADR 0011, GLOSSARY.md "Step"): nothing is typed beside the sentence and the
/// Step's truth stays its text. One tap starts it; Kamosu never writes it down.
///
/// Nothing is the answer for roughly three Steps in four — 425 of the 579 real
/// Steps in the real export carry no duration at all — and that is not a
/// failure. A Step with no timer simply offers none.
///
/// **A range answers with its lower end.** 154 real Steps carry a duration and
/// 64 of them are ranges: *simmer for 5-8 minutes*, *knead for 3–4 minutes*.
/// The lower end is the one a cook can act on, because a timer that goes off at
/// five minutes sends you to look at a pan that may need three more, while one
/// that goes off at eight has already let it burn.
///
/// **The first duration in the text wins**, not the largest and not the last.
/// A Step reads in order and the timer belongs to the thing it is telling you
/// to do now.
///
/// **A duration is everything written against its unit**, not only the number
/// before it (#157): *2 minutes 30*, *2 min 30 s*, *2 heures et demie*, *2 and
/// a half minutes*, *1 1/2 hours* and *une demi-heure* each read whole. A sear
/// timer that drops the half minute is a fifth short.
pub fn step_duration(text: &str, language: &str) -> Option<i64> {
    let lists = words::of(language);
    let pieces = tokenise(text);
    for (index, piece) in pieces.iter().enumerate() {
        let Piece::Word(word) = piece else { continue };
        let Some(unit_seconds) = lists.seconds_each(word) else {
            continue;
        };
        let Some((start, written)) = count_before(lists, &pieces, index, unit_seconds) else {
            continue;
        };
        let quantity = lower_end(lists, &pieces, start, written).unwrap_or(written);
        if waited_already(lists, &pieces, start) {
            continue;
        }
        let seconds =
            quantity * unit_seconds as f64 + rest_after_unit(lists, &pieces, index, unit_seconds);
        if !(1.0..=LONGEST_TIMER_SECONDS as f64).contains(&seconds) {
            continue;
        }
        return Some(seconds.round() as i64);
    }
    None
}

/// **Whether the clause puts this duration in the past** (#698): the wait it
/// names happened before this Step, so a timer for it would send the cook into
/// a second one. The pizza dough's *After the total fermentation time of 90
/// minutes, turn the dough out* names the two rests before it.
///
/// The clause is the pieces back to the last [`Piece::Stop`], a comma, a
/// bracket or a full stop. It is in the past where it opens with one of
/// [`Words::past_wait_opens`] (*after*, *once*, *when*) and then either says
/// the wait is done, with one of [`Words::past_wait_done`] at most two words
/// before the number (*once it **has** rested for 2 hours*), or names the wait
/// as a thing right before the number, one of [`Words::past_wait_names`] and
/// then one of [`Words::past_wait_of`] (*the fermentation **time of** 90
/// minutes*). So *when the water has boiled add the pasta and cook for 10
/// minutes*, *after a total of 10 minutes* and *after 10 minutes* each keep
/// their timer.
fn waited_already(lists: &Words, pieces: &[Piece], start: usize) -> bool {
    let clause_start = pieces[..start]
        .iter()
        .rposition(|piece| matches!(piece, Piece::Stop))
        .map_or(0, |stop| stop + 1);
    let clause = &pieces[clause_start..start];
    let word = |piece: &Piece| match piece {
        Piece::Word(word) => Some(word.clone()),
        _ => None,
    };
    let Some(opens) = clause
        .iter()
        .position(|piece| word(piece).is_some_and(|w| lists.past_wait_opens.has(&w)))
    else {
        return false;
    };
    let after_opening = &clause[opens + 1..];
    let done = after_opening
        .iter()
        .rev()
        .take(3)
        .any(|piece| word(piece).is_some_and(|w| lists.past_wait_done.has(&w)));
    let named = match after_opening {
        [.., name, of] => {
            word(name).is_some_and(|w| lists.past_wait_names.has(&w))
                && word(of).is_some_and(|w| lists.past_wait_of.has(&w))
        }
        _ => false,
    };
    done || named
}

/// The longest duration this offers a timer for: a week.
///
/// Not a guess at what a recipe means — a 48-hour ferment and an overnight
/// marinade are real, and the longest in the real export is twelve hours. It
/// is a floor under nonsense: past a week the number was not a duration
/// somebody meant to time, and a countdown running for years is worse than no
/// timer at all.
const LONGEST_TIMER_SECONDS: i64 = 7 * 24 * 60 * 60;

/// What is written after a duration's unit and still belongs to it, in
/// seconds, or zero: the spoken half or quarter (*2 heures et demie*), a
/// written fraction (*2 heures 1/2*), or a number of the next smaller unit,
/// named (*1 hour 30 minutes*, *2 min 30 s*) or left unnamed (*1 h 30*,
/// *2 minutes 30*).
///
/// An unnamed number counts only under sixty, and only where nothing after it
/// claims it ([`claimed`]), so `2 hours 200 g of flour` cannot become three and
/// a bit hours. One under ten counts only where no word follows it at all:
/// *1 h 5.* is an hour and five minutes, but *cook 5 minutes 2 at a time* is a
/// count, and an hour's minutes and a sear's seconds are written in tens.
///
/// None of these is in the real 86-recipe export, which is why they are
/// handled from the language rather than from the corpus: `1 h 30` is how
/// French writes an hour and a half, and *2 minutes 30* how it writes a sear.
fn rest_after_unit(lists: &Words, pieces: &[Piece], unit: usize, unit_seconds: i64) -> f64 {
    let fraction = || fraction_after(pieces, unit).filter(|_| unit_seconds == 3600);
    if let Some((end, part)) = spoken_part_after(lists, pieces, unit).or_else(fraction) {
        return if claimed(lists, pieces, end) {
            0.0
        } else {
            part * unit_seconds as f64
        };
    }
    let smaller = match unit_seconds {
        3600 => 60,
        60 => 1,
        _ => return 0.0,
    };
    let Some(Piece::Number(count)) = pieces.get(unit + 1) else {
        return 0.0;
    };
    if !(1.0..60.0).contains(count) {
        return 0.0;
    }
    let next = pieces.get(unit + 2);
    let named = matches!(next, Some(Piece::Word(word))
        if lists.seconds_each(word) == Some(smaller) || (smaller == 1 && word == "s"));
    let unnamed = !claimed(lists, pieces, unit + 2)
        && (*count >= 10.0 || !matches!(next, Some(Piece::Word(_))));
    if named || unnamed {
        count * smaller as f64
    } else {
        0.0
    }
}

/// Whether what sits at `after` takes the number just before it as its own
/// quantity — `30 g`, `3 times`, `35°C`, `1 1/2 cups` — rather than leaving it
/// to the duration. A range is looked past to what names both its ends:
/// *3 or 4 times* is a count, *1 h 30 - 2 h* a range of durations.
fn claimed(lists: &Words, pieces: &[Piece], after: usize) -> bool {
    if joins_a_range(lists, pieces, after)
        && matches!(pieces.get(after + 1), Some(Piece::Number(_)))
    {
        return !matches!(pieces.get(after + 2), Some(Piece::Word(word))
            if lists.seconds_each(word).is_some());
    }
    match pieces.get(after) {
        Some(Piece::Number(_)) => true,
        Some(Piece::Word(_)) => !is_a_join(lists, &lists.timer_joins, pieces, after),
        _ => false,
    }
}

/// How many of this duration word the text counts, and the piece where that
/// count begins: `2`, `3 more`, `2 and a half`, `1/2` and `1 1/2` of an hour,
/// or a bare `half an` / `demi-` / `media` with no number at all.
fn count_before(
    lists: &Words,
    pieces: &[Piece],
    unit: usize,
    unit_seconds: i64,
) -> Option<(usize, f64)> {
    let spoken = spoken_part_before(lists, pieces, unit);
    let at = match spoken {
        Some((start, _)) => start.checked_sub(1),
        None => unit.checked_sub(1).and_then(|at| match pieces.get(at) {
            Some(Piece::Word(word)) if lists.timer_more.has(word) => at.checked_sub(1),
            _ => Some(at),
        }),
    };
    let part = spoken.map_or(0.0, |(_, part)| part);
    match at.map(|at| (at, pieces.get(at))) {
        // *Een uur of 2* is about two hours, which no timer can say.
        Some((_, Some(Piece::Word(word))))
            if lists.timer_one.has(word) && joins_a_range(lists, pieces, unit + 1) =>
        {
            None
        }
        Some((at, Some(Piece::Word(word)))) if lists.timer_one.has(word) => Some((at, 1.0 + part)),
        Some((at, Some(Piece::Word(word)))) if lists.timer_one_and_a_half.has(word) => {
            Some((at, 1.5 + part))
        }
        Some((at, Some(Piece::Number(number)))) => Some(
            fraction_ending_at(pieces, at)
                .filter(|_| unit_seconds == 3600)
                .map_or((at, number + part), |(start, fraction)| {
                    (start, fraction + part)
                }),
        ),
        _ => half_alone(lists, pieces, unit).map(|start| (start, 0.5)),
    }
}

/// A written fraction whose denominator is the number at `at` — `1/2`, `3/4`,
/// and `1 1/2` with its whole number — and where it begins.
fn fraction_ending_at(pieces: &[Piece], at: usize) -> Option<(usize, f64)> {
    let top_at = at.checked_sub(2)?;
    let (Some(Piece::Number(top)), Some(Piece::Slash), Some(Piece::Number(bottom))) =
        (pieces.get(top_at), pieces.get(top_at + 1), pieces.get(at))
    else {
        return None;
    };
    let fraction = written_fraction(*top, *bottom)?;
    if let Some(whole_at) = top_at.checked_sub(1)
        && let Some(Piece::Number(whole)) = pieces.get(whole_at)
        && whole.fract() == 0.0
        && *whole >= 1.0
    {
        return Some((whole_at, whole + fraction));
    }
    Some((top_at, fraction))
}

/// A written fraction right after the duration word at `unit` — *2 heures
/// 1/2*, which is one way French writes two and a half hours — as the piece
/// after it and what it is worth.
fn fraction_after(pieces: &[Piece], unit: usize) -> Option<(usize, f64)> {
    let (Some(Piece::Number(top)), Some(Piece::Slash), Some(Piece::Number(bottom))) = (
        pieces.get(unit + 1),
        pieces.get(unit + 2),
        pieces.get(unit + 3),
    ) else {
        return None;
    };
    Some((unit + 4, written_fraction(*top, *bottom)?))
}

/// What `top/bottom` is worth, where the slash reads as a fraction rather than
/// a range: a whole numerator smaller than a denominator from [`DENOMINATORS`],
/// in lowest terms. Nobody writes a fraction unreduced, so `2/4 heures` is the
/// French *2 to 4*, not half an hour.
fn written_fraction(top: f64, bottom: f64) -> Option<f64> {
    let reduced = top % 2.0 != 0.0 || bottom % 2.0 != 0.0;
    (top.fract() == 0.0 && top >= 1.0 && top < bottom && DENOMINATORS.contains(&bottom) && reduced)
        .then_some(top / bottom)
}

/// Where a half with no number before it begins — *une demi-heure*, *media
/// hora*, *half an hour* — right against the duration word at `unit`.
fn half_alone(lists: &Words, pieces: &[Piece], unit: usize) -> Option<usize> {
    let before = unit.checked_sub(1)?;
    if matches!(pieces.get(before), Some(Piece::Word(word)) if lists.half_words.has(word)) {
        return Some(before);
    }
    let start = before.checked_sub(1)?;
    let hyphenated = matches!(pieces.get(before), Some(Piece::Dash))
        && lists
            .half_hyphened
            .iter()
            .any(|half| spells(pieces, start, half));
    let with_article = lists
        .half_with_article
        .iter()
        .any(|half| spells(pieces, start, half));
    (hyphenated || with_article).then_some(start)
}

/// The half and the quarter a cook says rather than writes as a number, and
/// what each adds, as a share of the unit it sits against.
fn spoken_parts(lists: &Words) -> impl Iterator<Item = (&[String], f64)> {
    let halves = lists.spoken_half.iter().map(|phrase| (phrase, 0.5));
    let quarters = lists.spoken_quarter.iter().map(|phrase| (phrase, 0.25));
    halves.chain(quarters)
}

/// The spoken half or quarter written directly after the duration word at
/// `unit`, as the piece after it and the share it adds.
fn spoken_part_after(lists: &Words, pieces: &[Piece], unit: usize) -> Option<(usize, f64)> {
    spoken_parts(lists).find_map(|(words, part)| {
        spells(pieces, unit + 1, words).then_some((unit + 1 + words.len(), part))
    })
}

/// The spoken half or quarter written between a number and the duration word
/// at `unit` — *2 and a half minutes* — as where it begins and the share it adds.
fn spoken_part_before(lists: &Words, pieces: &[Piece], unit: usize) -> Option<(usize, f64)> {
    spoken_parts(lists).find_map(|(words, part)| {
        let start = unit.checked_sub(words.len())?;
        spells(pieces, start, words).then_some((start, part))
    })
}

/// Whether the pieces from `start` are exactly these words, in order.
fn spells(pieces: &[Piece], start: usize, words: &[String]) -> bool {
    words.iter().enumerate().all(|(offset, expected)| {
        matches!(pieces.get(start + offset), Some(Piece::Word(word)) if word == expected)
    })
}

/// Whether the piece at `at` joins the two ends of a range: a dash, a slash,
/// or one of [`Words::timer_ranges`].
fn joins_a_range(lists: &Words, pieces: &[Piece], at: usize) -> bool {
    match pieces.get(at) {
        Some(Piece::Dash | Piece::Slash) => true,
        _ => is_a_join(lists, &lists.timer_ranges, pieces, at),
    }
}

/// Whether the piece at `at` is one of these joining words. One that is also
/// in [`Words::choices_before_o`], Spanish *u*, is only before an *o* sound,
/// *7 u 8 minutos* (#744). Elsewhere a lone *u* is the Dutch hour of a recipe
/// whose Language nobody knows, *1 u 30 min*. An hour before 8, 11 or 80s
/// minutes cannot be told from the range, and reads as Spanish.
fn is_a_join(lists: &Words, joins: &Loose, pieces: &[Piece], at: usize) -> bool {
    let Some(Piece::Word(word)) = pieces.get(at) else {
        return false;
    };
    if !joins.has(word) || !lists.choices_before_o.has(word) {
        return joins.has(word);
    }
    match pieces.get(at + 1) {
        Some(Piece::Number(number)) => opens_with_an_o(&number.to_string()),
        Some(Piece::Word(next)) => opens_with_an_o(next),
        _ => false,
    }
}

/// Whether a folded Spanish word or number opens with an *o* sound, the one
/// place Spanish writes *u* for *o*.
pub fn opens_with_an_o(word: &str) -> bool {
    // `8` is *ocho* and `11` is *once*.
    word == "11" || ["o", "ho", "8"].iter().any(|o| word.starts_with(o))
}

/// The lower end of a range whose upper end, worth `upper`, begins at the
/// piece `start`, where the two pieces before it are a range's other half —
/// `5`, `-`, `8` or `1`, `to`, `3`. Nothing where this is a plain duration, and
/// nothing where the supposed lower end is not actually lower, since
/// `30-20 minutes` is not a range anybody wrote.
fn lower_end(lists: &Words, pieces: &[Piece], start: usize, upper: f64) -> Option<f64> {
    if !joins_a_range(lists, pieces, start.checked_sub(1)?) {
        return None;
    }
    match pieces.get(start.checked_sub(2)?)? {
        Piece::Number(lower) if *lower > 0.0 && *lower < upper => Some(*lower),
        _ => None,
    }
}

/// Split a Step's text into the pieces the duration reader compares. Numbers
/// take the French decimal comma the same way [`super::parse_amount`] does, and a
/// vulgar fraction written against a number — `1½ hours` — is added to it.
fn tokenise(text: &str) -> Vec<Piece> {
    let characters: Vec<char> = text.chars().collect();
    let mut pieces = Vec::new();
    let mut index = 0;
    while index < characters.len() {
        let character = characters[index];
        if character.is_whitespace() {
            index += 1;
        } else if character.is_ascii_digit() {
            let start = index;
            while index < characters.len()
                && (characters[index].is_ascii_digit()
                    || ((characters[index] == '.' || characters[index] == ',')
                        && characters.get(index + 1).is_some_and(char::is_ascii_digit)))
            {
                index += 1;
            }
            let digits: String = characters[start..index].iter().collect();
            let mut number = parse_plain(&digits).unwrap_or(0.0);
            if let Some(fraction) = characters
                .get(index)
                .and_then(|c| FRACTIONS.iter().find(|(glyph, _)| glyph == c))
            {
                number += fraction.1;
                index += 1;
            }
            pieces.push(Piece::Number(number));
        } else if character.is_alphabetic() {
            let start = index;
            while index < characters.len() && characters[index].is_alphabetic() {
                index += 1;
            }
            let word: String = characters[start..index].iter().collect();
            pieces.push(Piece::Word(fold_loosely(&word)));
        } else {
            index += 1;
            pieces.push(match character {
                '-' | '\u{2013}' | '\u{2014}' => Piece::Dash,
                '/' => Piece::Slash,
                // A sign that names what the number before it measures, as a
                // word would: the 35 in `30 minutes 35°C` is a temperature.
                '°' | '%' => Piece::Word(character.to_string()),
                ',' | '.' | ';' | ':' | '!' | '?' | '(' | ')' => Piece::Stop,
                _ => Piece::Other,
            });
        }
    }
    pieces
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::UNKNOWN;

    fn timer(text: &str) -> Option<i64> {
        step_duration(text, "nl")
    }

    #[test]
    fn a_dutch_timer_reads_the_way_a_dutch_recipe_writes_one() {
        for (text, seconds) in [
            ("Bak 30 minuten in de oven.", 1800),
            ("Laat 1 uur rusten.", 3600),
            ("Laat een kwartier staan.", 900),
            ("Laat een kwartiertje staan.", 900),
            ("Laat anderhalf uur pruttelen.", 5400),
            ("Bak 2 à 3 minuten.", 120),
            ("Bak 10 tot 15 minuten.", 600),
            ("Laat een half uur rusten.", 1800),
            ("Laat een half uurtje rusten.", 1800),
            ("Bak nog een minuut mee.", 60),
            ("Laat een uur rusten.", 3600),
            ("1 hr 30 mins", 5400),
            ("Laat er de ui een 10tal minuten zweten.", 600),
            ("Bak 10-15 minuutjes.", 600),
            ("Verwarm 30 seconden.", 30),
        ] {
            assert_eq!(timer(text), Some(seconds), "{text}");
        }
        for text in [
            "Bak een paar minuten.",
            "Roer een keer om.",
            "Voeg 2 el olie toe.",
            "Laat een minuut of 5 staan.",
        ] {
            assert_eq!(timer(text), None, "{text}");
        }
    }

    #[test]
    fn a_wait_the_step_says_is_over_offers_no_timer() {
        // The Sample Library's pizza dough, step 6: the 90 minutes are the
        // two rests before it, already waited (#698).
        for (text, language) in [
            (
                "After the total fermentation time of 90 minutes, turn the dough out onto a lightly floured surface.",
                "en",
            ),
            (
                "Once the dough has rested for 2 hours, shape it into a ball.",
                "en",
            ),
            (
                "When the onions have cooked for 10 minutes, add the garlic.",
                "en",
            ),
            (
                "Après le temps de repos de 90 minutes, dégazez la pâte.",
                "fr",
            ),
            (
                "Después del tiempo de reposo de 90 minutos, desgasifica la masa.",
                "es",
            ),
            ("Na de rijstijd van 90 minuten het deeg uitstorten.", "nl"),
        ] {
            assert_eq!(step_duration(text, language), None, "{text}");
        }
    }

    #[test]
    fn a_wait_that_starts_in_the_step_keeps_its_timer() {
        for (text, seconds) in [
            ("After 10 minutes, flip the steak.", 600),
            (
                "Cover and let sit at room temperature for 60 minutes.",
                3600,
            ),
            (
                "Cover the bowl with a lid and let the dough ferment on the counter for 30 minutes.",
                1800,
            ),
            // The past wait is passed over for the one still to come.
            (
                "Once the dough has rested for 2 hours, bake it for 20 minutes.",
                1200,
            ),
            // A clause of its own after the comma is a wait still to come.
            (
                "Once the dough has doubled, about 1 hour, punch it down.",
                3600,
            ),
            ("Après 10 minutes de cuisson, retournez la viande.", 600),
            // Found at review: a done wait far from the number is another
            // thing, and a total or a minimum is no named wait.
            (
                "When the water has boiled add the pasta and cook for 10 minutes.",
                600,
            ),
            ("Once you have added the eggs beat for 2 minutes.", 120),
            ("After a minimum of 30 minutes, punch down the dough.", 1800),
            ("After a total of 10 minutes, flip the steak.", 600),
        ] {
            let language = if text.starts_with("Après") {
                "fr"
            } else {
                "en"
            };
            assert_eq!(step_duration(text, language), Some(seconds), "{text}");
        }
    }

    #[test]
    fn a_spanish_u_before_an_o_sound_joins_a_timers_range() {
        for language in ["es", UNKNOWN] {
            for (text, seconds) in [
                ("Cuece 7 u 8 minutos.", 420),
                ("Cuece 5 o 8 minutos.", 300),
                ("Hornea de 10 u 11 minutos.", 600),
                ("Deja reposar 70 u 80 minutos.", 4200),
                ("Cuece 2 minutos 30 u hornea.", 150),
            ] {
                assert_eq!(
                    step_duration(text, language),
                    Some(seconds),
                    "{text} {language}"
                );
            }
        }
        // A Dutch hour where nobody knows the Language is no *or*.
        assert_eq!(step_duration("Bak 1 u 30 min.", UNKNOWN), Some(1800));
        assert_eq!(
            step_duration("Bak 30 min 12 u voor het eten.", UNKNOWN),
            Some(1800)
        );
        assert_eq!(step_duration("Bak 1 u 30 min.", "nl"), Some(5400));
    }

    #[test]
    fn dutch_timer_words_are_no_timer_in_another_language() {
        assert_eq!(step_duration("Laat een kwartier staan.", "en"), None);
        assert_eq!(step_duration("Laat 1 uur rusten.", "fr"), None);
    }
}

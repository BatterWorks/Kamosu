//! Temperatures in Step text: the oven a Step offers in the other system,
//! beside the sentence and never written into it (ADR 0016, #150). Moved
//! out of [`crate::units`] whole (#736), which re-exports what it offers.

#[cfg(test)]
use crate::language::UNKNOWN;
use crate::words::{self, Words};

use super::{Measures, System, about};

/// The conventional oven ladder, never arithmetic (ADR 0016). 350°F becomes
/// 180°C because that is the number on the dial; 400°F becomes 200°C for the
/// same reason, where the arithmetic would offer 205°C and send the cook back
/// to make the judgement Kamosu was there to make.
///
/// The corpus contradicts itself here — `180C/350F` sits alongside
/// `350°F (175°C)`, four authors and two answers for one temperature — and that
/// disagreement is itself the evidence that no arithmetic result is expected.
const OVEN_LADDER: &[(i32, i32)] = &[
    (200, 95),
    (225, 110),
    (250, 120),
    (275, 140),
    (300, 150),
    (325, 160),
    (350, 180),
    (375, 190),
    (400, 200),
    (425, 220),
    (450, 230),
    (475, 245),
    (500, 260),
    // A pizza at the oven's hottest (#698).
    (525, 275),
    (550, 290),
];

/// The other direction, and a table of its own rather than [`OVEN_LADDER`] read
/// backwards. Each rung is a setting a metric oven actually has, paired with the
/// American dial number nearest to it — so a French recipe's `170 °C` and
/// `210 °C`, neither of which appears anywhere in the American ladder, still
/// answer with a number a US cook can set.
///
/// This is still the ladder rather than the arithmetic, which is the whole of
/// ADR 0016's rule: every answer here is a real dial position, and none of them
/// is the 338°F or 410°F the conversion would otherwise hand back.
const METRIC_LADDER: &[(i32, i32)] = &[
    (90, 200),
    (100, 200),
    (110, 225),
    (120, 250),
    (130, 275),
    (140, 275),
    (150, 300),
    (160, 325),
    (170, 350),
    (180, 350),
    (190, 375),
    (200, 400),
    (210, 400),
    (220, 425),
    (230, 450),
    (240, 475),
    (250, 475),
    (260, 500),
    // The top of a metric dial, where a pizza is baked (#698).
    (270, 525),
    (280, 550),
    (290, 550),
];

/// A temperature found in a Step, and which system it was written in.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Scale {
    Fahrenheit,
    Celsius,
}

/// **The conversion offered beside a Step**, or nothing — an addition beside the
/// sentence and never written into it (GLOSSARY.md: a Step's truth is its text).
///
/// Nothing is the answer where the step carries no temperature, where it
/// already carries both — which 20 of the 39 real steps with a temperature do —
/// and where the reader asked for no conversion.
///
/// `written_in` is the system the recipe's own Readings are in, where they all
/// agree ([`written_in`]). It is what decides a bare `180°`, which could be
/// either dial.
#[cfg(test)]
pub fn step_temperature(
    text: &str,
    measures: Measures,
    language: &str,
    written_in: Option<System>,
) -> Option<StepTemperature> {
    step_temperature_in(UNKNOWN, text, measures, language, written_in)
}

/// [`step_temperature`], for a Step written in `written_in_language`.
pub fn step_temperature_in(
    written_in_language: &str,
    text: &str,
    measures: Measures,
    language: &str,
    written_in: Option<System>,
) -> Option<StepTemperature> {
    let wanted = match measures {
        Measures::Metric => Scale::Celsius,
        Measures::Us => Scale::Fahrenheit,
        Measures::AsWritten => return None,
    };
    let found = temperatures_written(words::of(written_in_language), text, written_in);
    if found.is_empty() {
        return None;
    }
    // Already carrying both: a recipe writer who dual-printed has said
    // everything there is to say, and an addition would repeat them.
    if found.iter().any(|temperature| temperature.scale == wanted) {
        return None;
    }
    // The first temperature that lands on a rung, rather than simply the first
    // number found. A French step can say `1 c. à s. d'huile ... à 180 °C`, and
    // the `1 c` there is a spoonful — the ladder is what tells the two apart,
    // because no oven is set to one degree.
    let (written, converted) = found.iter().find_map(|temperature| {
        let converted = match (temperature.scale, wanted) {
            (Scale::Fahrenheit, Scale::Celsius) => ladder_from_fahrenheit(temperature.degrees),
            (Scale::Celsius, Scale::Fahrenheit) => ladder_from_celsius(temperature.degrees),
            _ => None,
        }?;
        Some((temperature, converted))
    })?;
    let symbol = match wanted {
        Scale::Celsius => "°C",
        Scale::Fahrenheit => "°F",
    };
    Some(StepTemperature {
        start: written.start,
        end: written.end,
        measured: format!("{} {converted} {symbol}", about(language)),
    })
}

/// The oven a Step offers in the other system, and where in the Step's text
/// the temperature it converts was written, in bytes, so the addition can sit
/// straight after it (#150).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepTemperature {
    pub start: usize,
    pub end: usize,
    pub measured: String,
}

impl StepTemperature {
    /// The temperature exactly as the Step wrote it.
    pub fn written<'a>(&self, text: &'a str) -> &'a str {
        &text[self.start..self.end]
    }
}

/// One temperature written in a Step: how many degrees, on which dial, and
/// where in the text, in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FoundTemperature {
    degrees: i32,
    scale: Scale,
    start: usize,
    end: usize,
}

/// Read an American dial and answer with the metric one. The rungs are 25°F
/// apart, so a temperature more than 12°F from one was never a dial setting —
/// a 700°F pizza oven is not something this table can honestly answer, and
/// silence beats a number nobody can set.
fn ladder_from_fahrenheit(degrees: i32) -> Option<i32> {
    nearest_rung(OVEN_LADDER, degrees, 12, |(fahrenheit, _)| *fahrenheit)
        .map(|(_, celsius)| *celsius)
}

/// Read a metric dial and answer with the American one, off [`METRIC_LADDER`]
/// rather than by reversing [`OVEN_LADDER`]. Reversing it leaves holes exactly
/// where French recipes live: its Celsius column is the *American* ladder
/// wearing metric numbers, and it has no 170 and no 210 — two perfectly
/// ordinary settings on an oven sold in France.
fn ladder_from_celsius(degrees: i32) -> Option<i32> {
    nearest_rung(METRIC_LADDER, degrees, 5, |(celsius, _)| *celsius)
        .map(|(_, fahrenheit)| *fahrenheit)
}

/// The rung within `tolerance` of the temperature written, or nothing.
fn nearest_rung(
    ladder: &'static [(i32, i32)],
    degrees: i32,
    tolerance: i32,
    of: impl Fn(&(i32, i32)) -> i32,
) -> Option<&'static (i32, i32)> {
    ladder
        .iter()
        .min_by_key(|rung| (of(rung) - degrees).abs())
        .filter(|rung| (of(rung) - degrees).abs() <= tolerance)
}

/// **Which system a recipe is written in**, read off the Units of its own
/// Readings: the one they all agree on, or nothing where they disagree or there
/// are none.
///
/// Spoons cast no vote. A French recipe measures its oil in `c. à s.` beside
/// its grams, and Kamosu files every spoon as customary, so counting them would
/// call half the French library mixed.
#[cfg(test)]
pub fn written_in<'a>(units: impl IntoIterator<Item = &'a str>) -> Option<System> {
    written_in_words(words::of(UNKNOWN), units)
}

/// [`written_in`], for Units read with `lists`.
pub fn written_in_words<'a>(
    lists: &Words,
    units: impl IntoIterator<Item = &'a str>,
) -> Option<System> {
    let mut systems = units
        .into_iter()
        .filter_map(|unit| lists.unit(unit))
        .filter(|unit| !unit.is_spoon())
        .map(|unit| unit.system);
    let first = systems.next()?;
    systems.all(|system| system == first).then_some(first)
}

/// Every temperature in a Step's text, in the order they were written.
///
/// Without a degree sign a temperature needs its letter. `turn 90 degrees` and
/// `gas 5` both appear in the real corpus and neither is a temperature.
///
/// A degree sign with no letter is how Bon Appétit and most American magazines
/// print every oven (#150), so it counts where only one dial fits: see
/// [`bare_degrees`].
#[cfg(test)]
fn temperatures_in(text: &str, written_in: Option<System>) -> Vec<FoundTemperature> {
    temperatures_written(words::of(UNKNOWN), text, written_in)
}

/// [`temperatures_in`], read with `lists`.
fn temperatures_written(
    lists: &Words,
    text: &str,
    written_in: Option<System>,
) -> Vec<FoundTemperature> {
    // Dutch sites type a temperature with the ordinal sign as often as the
    // degree sign: `160 ºC`. The two are as long as each other in bytes.
    let characters: Vec<char> = text
        .chars()
        .map(|c| {
            if lists.is_dutch() && c == 'º' {
                '°'
            } else {
                c
            }
        })
        .collect();
    // Where each character starts in bytes, and the text's end after the last.
    let bytes: Vec<usize> = text
        .char_indices()
        .map(|(at, _)| at)
        .chain([text.len()])
        .collect();
    let mut found = Vec::new();
    let mut index = 0;
    while index < characters.len() {
        if !characters[index].is_ascii_digit() {
            index += 1;
            continue;
        }
        let start = index;
        while index < characters.len() && characters[index].is_ascii_digit() {
            index += 1;
        }
        let digits: String = characters[start..index].iter().collect();
        let Ok(degrees) = digits.parse::<i32>() else {
            continue;
        };
        let marked = scale_after(lists, &characters, index)
            .or_else(|| {
                let end = degree_sign_after(&characters, index)?;
                let written_in = written_in.or(lists.is_dutch().then_some(System::Metric));
                bare_degrees(degrees, written_in).map(|scale| (scale, end))
            })
            .or_else(|| dutch_degrees(lists, &characters, index, degrees));
        if let Some((scale, end)) = marked {
            found.push(FoundTemperature {
                degrees,
                scale,
                start: bytes[start],
                end: bytes[end],
            });
        }
    }
    found
}

/// **A Dutch `180 graden`**, with no `C` or `F` after it, which is Celsius, as
/// a Dutch oven's dial is. It has to be an oven: `draai het deeg 90 graden` is
/// no temperature, and a rung of [`METRIC_LADDER`] from 100 up is.
fn dutch_degrees(
    lists: &Words,
    characters: &[char],
    index: usize,
    degrees: i32,
) -> Option<(Scale, usize)> {
    if !lists.is_dutch() || degrees < 100 {
        return None;
    }
    ladder_from_celsius(degrees)?;
    let mut at = index;
    while characters.get(at) == Some(&' ') {
        at += 1;
    }
    let word: String = characters[at..]
        .iter()
        .take_while(|c| c.is_alphabetic())
        .collect();
    lists
        .degrees
        .has(&word.to_lowercase())
        .then_some((Scale::Celsius, at + word.chars().count()))
}

/// Where a degree sign following a number ends, spaces allowed between, or
/// nothing where there is none.
fn degree_sign_after(characters: &[char], mut index: usize) -> Option<usize> {
    while characters.get(index) == Some(&' ') {
        index += 1;
    }
    (characters.get(index) == Some(&'°')).then_some(index + 1)
}

/// **Which dial a bare `425°` is on**, or nothing.
///
/// - Above 300 it can only be Fahrenheit: no domestic oven goes that high in
///   Celsius. It still has to be a rung of [`OVEN_LADDER`] to count.
/// - From 150 to 300 it is a setting on both dials — `180°`, `200°`, `220°` —
///   and the recipe's own Readings decide: all cups and pounds is an American
///   oven, all grams a metric one, and anything else is left alone.
/// - Below 150 it is nothing. The one bare degree sign in the 599 Steps of the
///   Crouton export is a Thermomix's `100°`, which is not an oven at all.
fn bare_degrees(degrees: i32, written_in: Option<System>) -> Option<Scale> {
    match degrees {
        301.. => ladder_from_fahrenheit(degrees).map(|_| Scale::Fahrenheit),
        150..=300 => match written_in? {
            System::Customary => Some(Scale::Fahrenheit),
            System::Metric => Some(Scale::Celsius),
        },
        _ => None,
    }
}

/// What follows a number, where what follows it is a temperature marker:
/// optional spaces, an optional degree sign, then `C`, `F`, or the word
/// `degrees` followed by one of those. Answers the scale and where the marker
/// ends, the whole word where the letter is spelled out (`Celsius`).
fn scale_after(lists: &Words, characters: &[char], mut index: usize) -> Option<(Scale, usize)> {
    let skip_spaces = |index: &mut usize| {
        while characters.get(*index).is_some_and(|c| *c == ' ') {
            *index += 1;
        }
    };
    skip_spaces(&mut index);
    // `350 degrees F`, and the French and Spanish words for it.
    for word in lists.degrees.iter() {
        let letters: Vec<char> = word.chars().collect();
        if characters[index..].starts_with(&letters[..]) {
            index += letters.len();
            skip_spaces(&mut index);
            break;
        }
    }
    if characters.get(index) == Some(&'°') {
        index += 1;
        skip_spaces(&mut index);
    }
    let letter = characters.get(index)?;
    let scale = match letter {
        'C' | 'c' => Scale::Celsius,
        'F' | 'f' => Scale::Fahrenheit,
        _ => return None,
    };
    // `Celsius` and `centigrade` are the letter spelled out; `cook`, `cup` and
    // `for` are not temperatures, so the letter must not begin another word.
    let next = characters.get(index + 1);
    let ends_here = next.is_none_or(|c| !c.is_alphanumeric());
    let spelled_out = ["celsius", "centigrade", "fahrenheit"].iter().any(|word| {
        let letters: Vec<char> = word.chars().collect();
        characters[index..]
            .iter()
            .map(|c| c.to_ascii_lowercase())
            .take(letters.len())
            .eq(letters.iter().copied())
    });
    let mut end = index + 1;
    while spelled_out && characters.get(end).is_some_and(|c| c.is_alphabetic()) {
        end += 1;
    }
    (ends_here || spelled_out).then_some((scale, end))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metric(text: &str, written_in: Option<System>) -> Option<String> {
        step_temperature(text, Measures::Metric, "en", written_in).map(|found| found.measured)
    }

    fn us(text: &str, written_in: Option<System>) -> Option<String> {
        step_temperature(text, Measures::Us, "en", written_in).map(|found| found.measured)
    }

    /// The temperature as the Step wrote it, which the addition sits after.
    fn written(text: &str, measures: Measures) -> Option<&str> {
        step_temperature(text, measures, "en", None).map(|found| found.written(text))
    }

    #[test]
    fn a_temperature_answers_where_it_was_written() {
        let parm = "Place a rack in lower third of oven; preheat to 425°. Place 1 lb. chicken.";
        assert_eq!(written(parm, Measures::Metric), Some("425°"));
        assert_eq!(
            written("Preheat the oven to 350°F.", Measures::Metric),
            Some("350°F")
        );
        assert_eq!(
            written("Raise it to 400 degrees F.", Measures::Metric),
            Some("400 degrees F")
        );
        assert_eq!(
            written("Préchauffer à 180 °C.", Measures::Us),
            Some("180 °C")
        );
        assert_eq!(
            written("Bake at 190 Celsius, fan on.", Measures::Us),
            Some("190 Celsius")
        );
    }

    #[test]
    fn a_bare_degree_sign_above_any_celsius_oven_is_fahrenheit() {
        // Bon Appétit's chicken parm (#150), whatever the recipe's other units.
        for written_in in [None, Some(System::Metric), Some(System::Customary)] {
            assert_eq!(
                metric(
                    "Arrange a rack in center of oven; preheat to 425°.",
                    written_in
                ),
                Some("about 220 °C".to_string()),
            );
        }
        assert_eq!(
            metric("Bake at 375° for 20 minutes.", None),
            Some("about 190 °C".into())
        );
        // Above 300 but on no rung: silence beats a number nobody can set.
        assert_eq!(metric("A pizza oven reaches 700°.", None), None);
    }

    #[test]
    fn the_hottest_home_oven_is_on_both_ladders() {
        // The Sample Library's pizza, step 12 (#698).
        let pizza = "Bake at the oven's hottest, 275 °C here: 12 to 14 minutes for the pan pizza, 11 to 12 on a stone or steel.";
        assert_eq!(us(pizza, None), Some("about 525 °F".into()));
        assert_eq!(us("Bake at 285°C.", None), Some("about 550 °F".into()));
        assert_eq!(
            metric("Bake in a preheated oven at 550°F.", None),
            Some("about 290 °C".into())
        );
    }

    #[test]
    fn a_bare_degree_sign_both_dials_have_is_read_by_the_recipes_own_units() {
        // No Readings, or Readings that disagree: no telling which oven.
        assert_eq!(metric("Bake at 180°.", None), None);
        assert_eq!(us("Bake at 180°.", None), None);
        // All grams: a metric oven, so an American is offered her dial.
        assert_eq!(
            us("Bake at 180°.", Some(System::Metric)),
            Some("about 350 °F".into())
        );
        assert_eq!(metric("Bake at 180°.", Some(System::Metric)), None);
        // All cups: an American oven. 180°F is below every rung, so nothing
        // is offered either way — and certainly not the 350 °F it would be as
        // Celsius. Which dial it was read on is asked directly, since silence
        // alone cannot tell the two apart.
        assert_eq!(us("Bake at 180°.", Some(System::Customary)), None);
        assert_eq!(metric("Bake at 180°.", Some(System::Customary)), None);
        let scales = |written_in| {
            temperatures_in("Bake at 180°.", written_in)
                .iter()
                .map(|found| (found.degrees, found.scale))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            scales(Some(System::Customary)),
            vec![(180, Scale::Fahrenheit)]
        );
        assert_eq!(scales(Some(System::Metric)), vec![(180, Scale::Celsius)]);
        assert_eq!(scales(None), vec![]);
        // 200° is a rung on both dials, and answers each way round.
        assert_eq!(
            metric("Keep warm at 200°.", Some(System::Customary)),
            Some("about 95 °C".into())
        );
        assert_eq!(
            us("Keep warm at 200°.", Some(System::Metric)),
            Some("about 400 °F".into())
        );
    }

    #[test]
    fn what_is_not_an_oven_stays_silent() {
        for written_in in [None, Some(System::Metric), Some(System::Customary)] {
            for text in [
                "Turn the tray 90 degrees.",
                "Cook on gas 5 for 20 minutes.",
                // The one bare degree sign in the Crouton export: a Thermomix.
                "Régler 25 min / 100°, vitesse 1.",
            ] {
                assert_eq!(metric(text, written_in), None, "{text}");
                assert_eq!(us(text, written_in), None, "{text}");
            }
        }
    }

    #[test]
    fn a_recipe_is_written_in_the_system_its_units_agree_on() {
        assert_eq!(written_in(["lb", "oz", "cup"]), Some(System::Customary));
        assert_eq!(written_in(["g", "ml", "kg"]), Some(System::Metric));
        // Spoons are in every kitchen, and cast no vote.
        assert_eq!(written_in(["g", "c. à s.", "tsp"]), Some(System::Metric));
        assert_eq!(written_in(["g", "cup"]), None);
        assert_eq!(written_in(["tbsp", "clove"]), None);
        assert_eq!(written_in([]), None);
    }

    fn dutch_oven(text: &str, measures: Measures) -> Option<String> {
        step_temperature_in("nl", text, measures, "en", None).map(|found| found.measured)
    }

    #[test]
    fn a_dutch_oven_needs_no_letter() {
        assert_eq!(
            dutch_oven("Verwarm de oven voor op 180 graden.", Measures::Us),
            Some("about 350 °F".into())
        );
        assert_eq!(
            dutch_oven("Bak op 200 graden boven- en onderwarmte.", Measures::Us),
            Some("about 400 °F".into())
        );
        assert_eq!(
            dutch_oven("Verwarm de oven voor op 200 °C.", Measures::Us),
            Some("about 400 °F".into())
        );
        assert_eq!(
            dutch_oven("Verwarm de oven voor op 160 ºC.", Measures::Us),
            Some("about 325 °F".into())
        );
        assert_eq!(
            step_temperature_in("nl", "Op 180 graden.", Measures::Us, "en", None)
                .map(|found| found.written("Op 180 graden.").to_string()),
            Some("180 graden".into())
        );
        // Already in a metric reader's measures, and no oven at all.
        assert_eq!(dutch_oven("Op 180 graden.", Measures::Metric), None);
        assert_eq!(dutch_oven("Draai het deeg 90 graden.", Measures::Us), None);
    }

    #[test]
    fn grados_with_no_letter_stay_no_temperature() {
        for language in ["es", UNKNOWN] {
            assert_eq!(
                step_temperature_in(language, "Hornear a 180 grados.", Measures::Us, "en", None),
                None
            );
        }
    }
}

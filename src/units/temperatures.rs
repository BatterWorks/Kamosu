//! Temperatures in Step text: the oven a Step offers in the other system,
//! beside the sentence and never written into it (ADR 0016, #150). Moved
//! out of [`crate::units`] whole (#736), which re-exports what it offers.

#[cfg(test)]
use crate::language::UNKNOWN;
use crate::words::{self, Words};

use super::{Measures, System, about, fold_loosely};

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
        .into_iter()
        .next()
}

/// [`step_temperature`], for a Step written in `written_in_language`: every
/// temperature the Step writes that converts, each its own way (#842), so an
/// oven and the thermometer in the same Step are both offered.
pub fn step_temperature_in(
    written_in_language: &str,
    text: &str,
    measures: Measures,
    language: &str,
    written_in: Option<System>,
) -> Vec<StepTemperature> {
    let wanted = match measures {
        Measures::Metric => Scale::Celsius,
        Measures::Us => Scale::Fahrenheit,
        Measures::AsWritten => return Vec::new(),
    };
    let lists = words::of(written_in_language);
    let found = temperatures_written(lists, text, written_in);
    // Already carrying both: a recipe writer who dual-printed a temperature,
    // `180C/350F` or `350°F (175°C)`, has said everything there is to say
    // about it, and an addition would repeat them. Another temperature in the
    // same Step is still offered (#842).
    let restated = |temperature: &FoundTemperature| {
        found.iter().any(|other| {
            other.scale == wanted
                && (other.start.saturating_sub(temperature.end) <= RESTATED_WITHIN
                    && other.start >= temperature.end
                    || temperature.start.saturating_sub(other.end) <= RESTATED_WITHIN
                        && temperature.start >= other.end)
        })
    };
    let symbol = match wanted {
        Scale::Celsius => "°C",
        Scale::Fahrenheit => "°F",
    };
    // Each temperature that lands on a rung, or within a thermometer's reach,
    // rather than every number found. A French step can say `1 c. à s.
    // d'huile ... à 180 °C`, and the `1 c` there is a spoonful: the ladder, or
    // the thermometer's floor, is what tells the two apart, because nothing in
    // a kitchen is set to one degree.
    found
        .iter()
        .filter(|temperature| temperature.scale != wanted && !restated(temperature))
        .filter_map(|temperature| {
            let converted = match read_on(lists, text, temperature.start, temperature.end) {
                ReadOn::Dial => match temperature.scale {
                    Scale::Fahrenheit => ladder_from_fahrenheit(temperature.degrees),
                    Scale::Celsius => ladder_from_celsius(temperature.degrees),
                },
                ReadOn::Thermometer => by_arithmetic(temperature.degrees, temperature.scale),
            }?;
            Some(StepTemperature {
                start: temperature.start,
                end: temperature.end,
                measured: format!("{} {converted} {symbol}", about(language)),
            })
        })
        .collect()
}

/// How far apart, in bytes, a temperature and the same one in the other
/// system are written where the Step prints both: `180C/350F`, `350°F
/// (175°C)`, `180 °C or 350 °F`.
const RESTATED_WITHIN: usize = 12;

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

/// What a temperature in a Step is read on, which decides how it converts
/// (#842).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum ReadOn {
    /// An oven's dial, which converts on the ladder (ADR 0016).
    Dial,
    /// A thermometer in a syrup, in frying oil or in a joint of meat, which
    /// converts by arithmetic: 118 °C is the soft ball stage, and the ladder's
    /// 250 °F would be the next one.
    Thermometer,
}

/// **What the Step's words tie the temperature written from `start` to `end`
/// to**, in bytes: a thermometer or an oven's dial, read off its own clause.
///
/// The clause runs between commas and sentence ends, and an *until*
/// ([`Words::step_until`]) opens a clause of its own, unless it stands
/// straight before the temperature, as in *verhit de frituurpan tot 150 ºC*.
/// So in *roast in the oven at 200 °C until a meat thermometer reads 60 °C*
/// the oven reads on its dial and the meat on a thermometer, and *heat the
/// oil to 180 °C, then bake at 200 °C* reads the oil on a thermometer and the
/// oven on its dial.
///
/// - **One of [`Words::oven_ties`] in the clause is an oven**, whatever else
///   it says: *bake the candy cane cookies at 350 °F*.
/// - **Otherwise one of [`Words::thermometer_ties`] is a thermometer**: the
///   thermometer, a syrup's stage, frying, a joint's inside.
/// - **So is what is heated to it, named right before it**: one of
///   [`Words::heated_to_it`] at most two words before one of
///   [`Words::heated_to`], which stands straight before the temperature.
///   *Heat the oil to 180 °C* is read on a thermometer.
/// - **Anything else is the dial**, as every Step was before #842.
///
/// A word straight after one of [`Words::ties_undone_by`] ties nothing: an
/// *air fryer* has a dial and a *Dutch oven* is a pot.
fn read_on(lists: &Words, text: &str, start: usize, end: usize) -> ReadOn {
    let ends = clause_ends(text);
    let opens = ends
        .iter()
        .rev()
        .find(|at| **at <= start)
        .copied()
        .unwrap_or(0);
    let closes = ends
        .iter()
        .find(|at| **at > end)
        .map_or(text.len(), |at| at - 1);
    let mut before = words_in(&text[opens..start]);
    let mut after = words_in(&text[end..closes]);
    let until = |word: &String| lists.step_until.has(word);
    if let Some(at) = before[..before.len().saturating_sub(1)]
        .iter()
        .rposition(until)
    {
        before.drain(..=at);
    }
    if let Some(at) = after.iter().position(until) {
        after.truncate(at);
    }
    let tied = |list: &words::Loose| {
        [&before, &after].into_iter().any(|words| {
            words.iter().enumerate().any(|(at, word)| {
                list.has(word)
                    && !at
                        .checked_sub(1)
                        .is_some_and(|previous| lists.ties_undone_by.has(&words[previous]))
            })
        })
    };
    let heated = match before.split_last() {
        Some((to, rest)) if lists.heated_to.has(to) => rest
            .iter()
            .rev()
            .take(2)
            .any(|word| lists.heated_to_it.has(word)),
        _ => false,
    };
    if tied(&lists.oven_ties) {
        ReadOn::Dial
    } else if heated || tied(&lists.thermometer_ties) {
        ReadOn::Thermometer
    } else {
        ReadOn::Dial
    }
}

/// Where each clause of a Step after the first begins, in bytes: after a
/// comma, and wherever a sentence ends ([`sentence_ends`]).
fn clause_ends(text: &str) -> Vec<usize> {
    let mut ends: Vec<usize> = text
        .char_indices()
        .filter(|(_, character)| *character == ',')
        .map(|(at, _)| at + 1)
        .chain(sentence_ends(text))
        .collect();
    ends.sort_unstable();
    ends
}

/// Where each sentence of a Step after the first begins, in bytes: after a
/// question or exclamation mark or a semicolon followed by a space, after a
/// full stop followed by a space and a capital, and after a new line. A full
/// stop inside a number, `1.5`, or after a short form, `1 c. à s.` or
/// `approx. 180 °C`, ends nothing.
fn sentence_ends(text: &str) -> Vec<usize> {
    let characters: Vec<(usize, char)> = text.char_indices().collect();
    let mut ends = Vec::new();
    for (index, (at, character)) in characters.iter().enumerate() {
        let next = characters.get(index + 1).map(|(_, next)| *next);
        let after_space = characters
            .iter()
            .skip(index + 1)
            .map(|(_, c)| *c)
            .find(|c| !c.is_whitespace());
        let ends_here = match character {
            '\n' => true,
            '!' | '?' | ';' => next.is_none_or(char::is_whitespace),
            '.' => {
                next.is_none_or(char::is_whitespace) && after_space.is_none_or(char::is_uppercase)
            }
            _ => false,
        };
        if ends_here {
            ends.push(at + character.len_utf8());
        }
    }
    ends
}

/// The words of a stretch of text, folded as the word lists are.
fn words_in(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphabetic())
        .filter(|word| !word.is_empty())
        .map(fold_loosely)
        .collect()
}

/// The coldest and hottest a thermometer in a kitchen is read at, in Celsius:
/// chocolate tempered at about 27 °C, and oil past smoking. Below it a `1 c.`
/// is a French spoonful, not a degree, and above it no syrup or oil goes.
const THERMOMETER_CELSIUS: std::ops::RangeInclusive<f64> = 20.0..=300.0;

/// A thermometer's temperature in the other system, by arithmetic and rounded
/// to the degree, or nothing where it is no thermometer's reading.
fn by_arithmetic(degrees: i32, scale: Scale) -> Option<i32> {
    let degrees = f64::from(degrees);
    let (celsius, converted) = match scale {
        Scale::Celsius => (degrees, degrees * 9.0 / 5.0 + 32.0),
        Scale::Fahrenheit => {
            let celsius = (degrees - 32.0) * 5.0 / 9.0;
            (celsius, celsius)
        }
    };
    THERMOMETER_CELSIUS
        .contains(&celsius)
        .then_some(converted.round() as i32)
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
    // A temperature is typed with the ordinal sign as often as the degree
    // sign, `160 ºC`, in Dutch and Spanish alike, and in any Language (#842).
    // The two are as long as each other in bytes.
    let characters: Vec<char> = text
        .chars()
        .map(|c| if c == 'º' { '°' } else { c })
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
        // A reading the Step ties to a thermometer counts below any oven too
        // (#842): *until the thermometer reads 60°*, *tot de kernthermometer
        // 58 graden aangeeft*.
        let on_a_thermometer =
            |end: usize| read_on(lists, text, bytes[start], bytes[end]) == ReadOn::Thermometer;
        let marked = scale_after(lists, &characters, index)
            .or_else(|| {
                let end = degree_sign_after(&characters, index)?;
                let written_in = written_in.or(lists.is_dutch().then_some(System::Metric));
                let on_its_system = || match written_in? {
                    System::Customary => Some(Scale::Fahrenheit),
                    System::Metric => Some(Scale::Celsius),
                };
                bare_degrees(degrees, written_in)
                    .or_else(|| on_its_system().filter(|_| on_a_thermometer(end)))
                    .map(|scale| (scale, end))
            })
            .or_else(|| dutch_degrees(lists, &characters, index, degrees, on_a_thermometer));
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
/// no temperature, and a rung of [`METRIC_LADDER`] from 100 up is, as is
/// whatever the Step reads `on_a_thermometer` (#842).
fn dutch_degrees(
    lists: &Words,
    characters: &[char],
    index: usize,
    degrees: i32,
    on_a_thermometer: impl Fn(usize) -> bool,
) -> Option<(Scale, usize)> {
    if !lists.is_dutch() {
        return None;
    }
    let mut at = index;
    while characters.get(at) == Some(&' ') {
        at += 1;
    }
    let word: String = characters[at..]
        .iter()
        .take_while(|c| c.is_alphabetic())
        .collect();
    let end = at + word.chars().count();
    let an_oven = degrees >= 100 && ladder_from_celsius(degrees).is_some();
    (lists.degrees.has(&word.to_lowercase()) && (an_oven || on_a_thermometer(end)))
        .then_some((Scale::Celsius, end))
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
        offered("nl", text, measures)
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
                .first()
                .map(|found| found.written("Op 180 graden.").to_string()),
            Some("180 graden".into())
        );
        // Already in a metric reader's measures, and no oven at all.
        assert_eq!(dutch_oven("Op 180 graden.", Measures::Metric), None);
        assert_eq!(dutch_oven("Draai het deeg 90 graden.", Measures::Us), None);
    }

    /// The first temperature a Step in `language` offers.
    fn offered(language: &str, text: &str, measures: Measures) -> Option<String> {
        every_offer(language, text, measures).into_iter().next()
    }

    /// Every temperature a Step in `language` offers, in the order written.
    fn every_offer(language: &str, text: &str, measures: Measures) -> Vec<String> {
        step_temperature_in(language, text, measures, "en", None)
            .into_iter()
            .map(|found| found.measured)
            .collect()
    }

    #[test]
    fn the_ordinal_sign_reads_as_a_degree_in_every_language() {
        for (language, text) in [
            ("es", "Precalentar el horno a 180 ºC."),
            ("fr", "Préchauffer le four à 180 ºC."),
            ("en", "Preheat the oven to 180 ºC."),
            ("nl", "Verwarm de oven voor op 180 ºC."),
            (UNKNOWN, "Precalentar el horno a 180 ºC."),
            // The control.
            ("es", "Hornear a 180 °C durante 20 minutos."),
        ] {
            assert_eq!(
                offered(language, text, Measures::Us),
                Some("about 350 °F".into()),
                "{text} {language}"
            );
        }
        // A Spanish ordinal stays no temperature.
        assert_eq!(
            offered("es", "1º Cortar la cebolla en el horno.", Measures::Us),
            None
        );
    }

    #[test]
    fn a_thermometer_temperature_converts_by_arithmetic() {
        for (language, text, measures, answer) in [
            (
                "en",
                "Boil the syrup to 118°C on a sugar thermometer.",
                Measures::Us,
                "about 244 °F",
            ),
            (
                "en",
                "Cook until it reaches 115 °C on a candy thermometer.",
                Measures::Us,
                "about 239 °F",
            ),
            (
                "en",
                "Boil the sugar to 240 °F, the soft ball stage.",
                Measures::Metric,
                "about 116 °C",
            ),
            (
                "en",
                "Heat the oil to 350°F and fry the fritters in batches.",
                Measures::Metric,
                "about 177 °C",
            ),
            (
                "en",
                "Deep-fry at 180 °C until golden.",
                Measures::Us,
                "about 356 °F",
            ),
            (
                "en",
                "Roast until a meat thermometer reads 60°C.",
                Measures::Us,
                "about 140 °F",
            ),
            (
                "fr",
                "Cuire le sirop à 118 °C au thermomètre.",
                Measures::Us,
                "about 244 °F",
            ),
            (
                "fr",
                "Faites chauffer l'huile à 170 °C et faites frire les beignets.",
                Measures::Us,
                "about 338 °F",
            ),
            (
                "es",
                "Calienta el almíbar a 118 ºC con un termómetro.",
                Measures::Us,
                "about 244 °F",
            ),
            (
                "es",
                "Calienta el aceite a 180 °C y fríe las croquetas.",
                Measures::Us,
                "about 356 °F",
            ),
            (
                "nl",
                "Verhit de suiker tot 118 °C, meet met een suikerthermometer.",
                Measures::Us,
                "about 244 °F",
            ),
            (
                "nl",
                "Verhit de frituurolie tot 175 °C.",
                Measures::Us,
                "about 347 °F",
            ),
        ] {
            assert_eq!(
                offered(language, text, measures),
                Some(answer.into()),
                "{text}"
            );
        }
    }

    #[test]
    fn an_oven_keeps_the_ladder_beside_a_thermometer() {
        // Each temperature in one Step, each its own way.
        assert_eq!(
            every_offer(
                "en",
                "Roast in the oven at 200°C until a meat thermometer reads 60°C.",
                Measures::Us
            ),
            vec!["about 400 °F", "about 140 °F"]
        );
        assert_eq!(
            every_offer(
                "en",
                "Heat the oil to 180 °C, then bake at 200 °C.",
                Measures::Us
            ),
            vec!["about 356 °F", "about 400 °F"]
        );
        assert_eq!(
            every_offer(
                "en",
                "Preheat the oven to 350°F. Heat the oil in a pan.",
                Measures::Metric
            ),
            vec!["about 180 °C"]
        );
        // A full stop after a short form ends no sentence.
        assert_eq!(
            offered("en", "Deep-fry at approx. 180 °C.", Measures::Us),
            Some("about 356 °F".into())
        );
        for (language, text, measures, answer) in [
            // An ingredient beside an oven is no thermometer's.
            (
                "en",
                "Toss the potatoes in oil and roast at 400°F.",
                Measures::Metric,
                "about 200 °C",
            ),
            (
                "en",
                "Roast the vegetables tossed in olive oil at 200 °C for 30 minutes.",
                Measures::Us,
                "about 400 °F",
            ),
            (
                "en",
                "Drizzle with oil and sugar in a 400°F oven.",
                Measures::Metric,
                "about 200 °C",
            ),
            (
                "fr",
                "Napper de sirop et cuire 20 min à 180 °C.",
                Measures::Us,
                "about 350 °F",
            ),
            (
                "es",
                "Pincelar con aceite y cocinar a 200 °C.",
                Measures::Us,
                "about 400 °F",
            ),
            (
                "nl",
                "Bestrooi met suiker en bak 25 minuten op 180 °C.",
                Measures::Us,
                "about 350 °F",
            ),
            // An air fryer has a dial.
            (
                "en",
                "Air fry at 400°F for 12 minutes.",
                Measures::Metric,
                "about 200 °C",
            ),
            // A spoonful of oil is no temperature, however near the oil.
            (
                "fr",
                "Faites chauffer 1 c. à s. d'huile, puis enfournez à 180 °C.",
                Measures::Us,
                "about 350 °F",
            ),
            // The control: an oven alone, as before.
            (
                "en",
                "Bake at 118°C for 2 hours.",
                Measures::Us,
                "about 250 °F",
            ),
        ] {
            assert_eq!(
                offered(language, text, measures),
                Some(answer.into()),
                "{text}"
            );
        }
        // Frying in a Dutch oven is read on a thermometer, the pot no oven.
        assert_eq!(
            offered(
                "en",
                "Heat 2 inches of oil in a large Dutch oven and fry at 350°F.",
                Measures::Metric
            ),
            Some("about 177 °C".into())
        );
    }

    #[test]
    fn a_temperature_reads_what_its_own_clause_says() {
        for (language, text, measures, answers) in [
            (
                "en",
                "Roast the chicken for 1 hour at 200°C, until a thermometer reads 75°C.",
                Measures::Us,
                vec!["about 400 °F", "about 167 °F"],
            ),
            (
                "en",
                "Bake for 30 minutes at 220°C, until the internal temperature reaches 96°C.",
                Measures::Us,
                vec!["about 425 °F", "about 205 °F"],
            ),
            (
                "nl",
                "Bak het brood 30 minuten op 220 graden tot de kerntemperatuur 96 graden is.",
                Measures::Us,
                vec!["about 425 °F", "about 205 °F"],
            ),
            // An oven word in the clause keeps the dial whatever is heated.
            (
                "es",
                "Hornear las patatas con aceite a 200 ºC.",
                Measures::Us,
                vec!["about 400 °F"],
            ),
            (
                "fr",
                "Enfourner la tarte saupoudrée de sucre à 180 °C.",
                Measures::Us,
                vec!["about 350 °F"],
            ),
            (
                "nl",
                "Rooster de pompoen met olie op 200 °C.",
                Measures::Us,
                vec!["about 400 °F"],
            ),
            (
                "en",
                "Bake the candy cane cookies at 350°F.",
                Measures::Metric,
                vec!["about 180 °C"],
            ),
            (
                "en",
                "Crack the eggs on top and cook at 180°C.",
                Measures::Us,
                vec!["about 350 °F"],
            ),
            // A turn is no temperature beside a thermometer's.
            (
                "nl",
                "Draai het vlees 90 graden en gaar tot de kernthermometer 58 graden aangeeft.",
                Measures::Us,
                vec!["about 136 °F"],
            ),
            // A dual-printed oven repeats itself; the thermometer beside it
            // is still offered.
            (
                "en",
                "Roast at 200°C (400°F) until a thermometer reads 60°C.",
                Measures::Us,
                vec!["about 140 °F"],
            ),
            ("en", "Bake at 180C/350F.", Measures::Us, vec![]),
            ("en", "Bake at 180C/350F.", Measures::Metric, vec![]),
        ] {
            assert_eq!(every_offer(language, text, measures), answers, "{text}");
        }
        assert_eq!(
            step_temperature_in(
                "en",
                "Rotate the steaks 90° and cook until the thermometer reads 55°C.",
                Measures::Us,
                "en",
                Some(System::Metric)
            )
            .into_iter()
            .map(|found| found.measured)
            .collect::<Vec<_>>(),
            vec!["about 131 °F"]
        );
    }

    #[test]
    fn a_thermometer_reading_below_any_oven_still_converts() {
        assert_eq!(
            offered(
                "nl",
                "Gaar tot de kernthermometer 58 graden aangeeft.",
                Measures::Us
            ),
            Some("about 136 °F".into())
        );
        assert_eq!(
            step_temperature_in(
                "en",
                "Roast until the thermometer reads 60°.",
                Measures::Us,
                "en",
                Some(System::Metric)
            )
            .first()
            .map(|found| found.measured.clone()),
            Some("about 140 °F".into())
        );
        // Turning the dough is still no temperature.
        assert_eq!(
            offered("nl", "Draai het deeg 90 graden.", Measures::Us),
            None
        );
    }

    #[test]
    fn a_thermometer_reads_from_tempered_chocolate_to_smoking_oil() {
        assert_eq!(by_arithmetic(1, Scale::Celsius), None);
        assert_eq!(by_arithmetic(19, Scale::Celsius), None);
        assert_eq!(by_arithmetic(20, Scale::Celsius), Some(68));
        assert_eq!(by_arithmetic(300, Scale::Celsius), Some(572));
        assert_eq!(by_arithmetic(301, Scale::Celsius), None);
        assert_eq!(by_arithmetic(572, Scale::Fahrenheit), Some(300));
        assert_eq!(by_arithmetic(580, Scale::Fahrenheit), None);
    }

    #[test]
    fn grados_with_no_letter_stay_no_temperature() {
        for language in ["es", UNKNOWN] {
            assert_eq!(
                step_temperature_in(language, "Hornear a 180 grados.", Measures::Us, "en", None),
                vec![]
            );
        }
    }
}

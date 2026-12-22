//! Reading an Ingredient Line — laying a **Reading** over what the cook wrote
//! without touching a character of it (ADR 0002, ADR 0021, #71).
//!
//! **The written line is the truth and nothing here changes it.** What this
//! module produces is the optional second half of ADR 0002: how much, in what
//! **Unit**, of what. A line it cannot read gets no Reading, which is not an
//! error and not a rare case — 239 of the 863 real Ingredient Lines in the
//! corpus carry no quantity at all, and every one of them is a working line.
//!
//! **A Reading produced here is Kamosu's reading, not the cook's** (ADR 0021).
//! It makes no Version, appears in no Thread, and is no part of a fingerprint,
//! which is exactly what lets a future change to this file improve every
//! Reading in the library without re-fingerprinting a single recipe.
//!
//! ## Why this is Kamosu's own code and not a library
//!
//! #71 originally deferred this to an `ingredient-parser-nlp` subprocess
//! worker. Measured against the corpus, the two credible libraries both lost
//! to ninety lines resting on [`crate::units`] — because both carry their own
//! **English-only** vocabulary of Units, and Kamosu already has that
//! vocabulary in several Languages. `20 cl de crème fraîche` is a line neither
//! library reads and this one does. See ADR 0036 for the measurement.
//!
//! **So the split is the only thing here.** Where the number ends, where the
//! Unit ends and where the Food begins is this module's whole question;
//! *what the number is worth* is [`crate::units::parse_amount`] and *what the
//! Unit is* is [`Words::unit`], both of which already existed.
//!
//! ## The one rule that shapes the rest
//!
//! **The set of Units is open; the set Kamosu can convert is closed.** A word
//! is read as a Unit when the closed set knows it, or when it is one of the
//! vessels and handfuls below — never merely because it stands where a Unit
//! would stand. Without that restraint `3 chicken breasts` reads *chicken* as
//! a Unit of breasts, and a Food list fills with words that are not foods.
//!
//! [`Words::open_units`] is therefore not a second vocabulary competing with
//! the closed set, which was the whole objection to the libraries: it is the
//! **open** half ADR 0016 says `units.rs` deliberately does not hold, because
//! nothing in it converts to anything. `units.rs` answers *what is this Unit
//! worth*; these words never have an answer, and are listed only so the split
//! knows where a Food begins. Each Language's words are in its word file
//! ([`crate::words`], ADR 0057).

use crate::units;
use crate::words::{self, Phrases, Words, folded, folded_keeping_accents};

/// What Kamosu read off one Ingredient Line: the three parts of a Reading,
/// each optional and each meaningless without the written line above it.
///
/// `amount` is kept as the text that was written rather than a number, because
/// that is what a Reading stores and what `set_reading` has always taken —
/// `1 1/2` stays `1 1/2`, and what it is worth is `units::parse_amount`'s
/// business at the moment somebody needs the arithmetic.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Reading {
    pub amount: Option<String>,
    pub unit: Option<String>,
    pub target: Option<String>,
}

impl Reading {
    /// Whether there is anything here worth storing. A Reading of three
    /// nothings is the absence of a Reading, and storing one would be a row
    /// claiming Kamosu read a line it did not.
    fn is_something(&self) -> bool {
        self.amount.is_some() || self.unit.is_some() || self.target.is_some()
    }
}

/// Whether a word is holding an amount to a Food rather than being part of
/// either: an article, a preposition, a size, or an elided article left
/// carrying its apostrophe by [`split_elisions`]. That last test is by the
/// apostrophe and not by the letter, because the fold in [`folded`] throws
/// punctuation away and `l'` and `l` would otherwise be one word — one of
/// which is a litre.
fn is_glue(lists: &Words, word: &str) -> bool {
    word.ends_with('\'')
        || word.ends_with('\u{2019}')
        || listed_as_glue(lists, word)
        || lists.sizes.has(word)
}

/// Whether a word is one of [`Words::glue`], which a word of [`Words::accented_names`] is
/// not, whatever [`folded`] makes of it.
fn listed_as_glue(lists: &Words, word: &str) -> bool {
    lists.glue.has(word) && accented_name(lists, word).is_none()
}

/// **The word of [`Words::accented_names`] this is, accent and all**, as the list
/// spells it, and nothing for any other word. The Step linker compares words
/// with their accents gone, and asks this first so that `thé` does not reach
/// [`only_joins`] as `the` (#230).
pub fn accented_name<'a>(lists: &'a Words, word: &str) -> Option<&'a str> {
    lists.accented_names.named(word)
}

/// **Read one Ingredient Line**, or answer nothing where there is nothing
/// honest to say.
///
/// Nothing is an ordinary answer and never an error (ADR 0002). It is what
/// `to taste` alone gets, and what any line whose words Kamosu cannot place
/// gets, and the line goes on working exactly as written. `salt and pepper to
/// taste` is not such a line: the phrase is dropped and it reads as `salt and
/// pepper` does (#163).
///
/// `language` is the Branch's Language, and English is the one it changes:
/// there `1,020 g` is a thousand and twenty grams (#383). A caller that knows
/// no Language passes [`crate::language::UNKNOWN`].
pub fn read_line(line: &str, language: &str) -> Option<Reading> {
    read_with_notes(line, language).0
}

/// **The first measure's amount alone, where a line's Reading adds a second
/// to it** (#872): the Reading of `1 lb 8 oz ground beef`, and the `1` its
/// line writes. Nothing where the Reading holds the amount as one measure.
pub(crate) fn read_with_first_part(line: &str, language: &str) -> Option<(Reading, String)> {
    let (reading, notes) = read_with_notes(line, language);
    reading.zip(notes.first_part)
}

/// What reading a line found beside its [`Reading`].
#[derive(Default)]
struct LineNotes {
    /// A measure restated after a slash was left out of the Food.
    restating: bool,
    /// The first measure's amount, where a second was added to it (#872).
    first_part: Option<String>,
}

/// [`read_line`]'s work, with what else it found.
fn read_with_notes(line: &str, language: &str) -> (Option<Reading>, LineNotes) {
    use unicode_normalization::UnicodeNormalization;
    let lists = words::of(language);
    let opens_with_a_bracket = line.trim_start().starts_with(['(', '[', '{']);
    // An accent typed as its own character is put back on its letter, so one
    // name read from two keyboards is one spelling (#230). Only the Reading
    // is respelt: the line itself is the recipe's, and stays as written.
    let original: String = line.nfc().collect();
    let line: String = without_brackets(line).nfc().collect();
    let line = with_line_thousands_read(lists, &line, language);
    let line = with_asides_cut(lists, &line);
    // A comma straight after an opening aside in brackets ends nothing, since
    // nothing stood before it: `(white part), finely sliced Spring onion` is
    // the aside and then the line itself (#353). Without the bracket the
    // comma is kept, and `, salt` measures nothing and names nothing.
    let line = if opens_with_a_bracket {
        line.trim_start_matches(|c: char| c == ',' || c.is_whitespace())
    } else {
        &line
    };
    // The slashes are stood apart only to find a restated measure. Where
    // there is none, the line is read as written, so `salt/2 tsp pepper`
    // names the Food the cook spelt and not a respaced copy of it (#182).
    let read = match read_split(lists, &slashes_apart(line)) {
        (reading, notes) if notes.restating => (reading, notes),
        _ => read_split(lists, line),
    };
    // A measure in brackets is the cook's aside, unless it is the only one
    // the line holds: `Butter (100 g)` is 100 g of butter (#839).
    if read
        .0
        .as_ref()
        .is_none_or(|reading| reading.amount.is_none())
        && let Some(measure) =
            measure_in_brackets(lists, &with_line_thousands_read(lists, &original, language))
        && let (Some(again), notes) = read_moved(lists, &measure, line)
        && again.amount.is_some()
    {
        return (Some(again), notes);
    }
    read
}

/// **The first measure in brackets that is nothing but a measure**, `(100
/// g)` or `(about 2 cups)`, as words to read, and nothing where no bracket
/// holds one (#839). Only round brackets: `[1]` is a footnote. An amount
/// with no Unit is none, `(4)` or the `(00)` of a flour, and nor is one with
/// words beside it that are no Unit, `(serves 4)`.
fn measure_in_brackets(lists: &Words, line: &str) -> Option<String> {
    let mut depth = 0;
    let mut opened = 0;
    for (at, character) in line.char_indices() {
        match character {
            '(' => {
                if depth == 0 {
                    opened = at + 1;
                }
                depth += 1;
            }
            ')' if depth > 0 => {
                depth -= 1;
                if depth == 0
                    && let Some(measure) = only_a_measure(lists, &line[opened..at])
                {
                    return Some(measure);
                }
            }
            _ => {}
        }
    }
    None
}

/// The words of `inside` as an amount and a Unit, where they are nothing
/// else: an `about` may open them, and the measure may be in two parts, `1 lb
/// 8 oz` (#904), or said twice with a slash between, `1 lb/450 g` (#921). A
/// comma or a semicolon between two measures parts them, and the second says
/// the first again, `(1 cup; 16 tbsp)`.
fn only_a_measure(lists: &Words, inside: &str) -> Option<String> {
    let inside = slashes_apart(inside);
    let in_one_piece = !inside
        .trim_end_matches(|c: char| c.is_whitespace() || ",;".contains(c))
        .split_whitespace()
        .any(|word| word.ends_with([',', ';']));
    let mut words: Vec<&str> = inside
        .split_whitespace()
        .map(|word| word.trim_end_matches([',', ';']))
        .collect();
    let about = words
        .iter()
        .take_while(|word| lists.approximately.has(word))
        .count();
    words.drain(..about);
    stand_the_unit_apart(lists, &mut words, 0);
    let (taken, digits) = leading_amount(lists, &words)?;
    let unit = &words[taken..];
    let amount = digits.clone().unwrap_or_else(|| words[..taken].join(" "));
    let something = units::parse_amount(&amount).is_none_or(|worth| worth > 0.0);
    let measures = something
        && (only_a_unit(lists, unit) || in_one_piece && only_a_whole_measure(lists, &words));
    measures.then(|| {
        let amount = digits.unwrap_or_else(|| words[..taken].join(" "));
        [amount]
            .into_iter()
            .chain(unit.iter().map(|w| w.to_string()))
            .collect::<Vec<_>>()
            .join(" ")
    })
}

/// Whether `words`, which follow an amount, are its Unit and nothing else.
fn only_a_unit(lists: &Words, words: &[&str]) -> bool {
    !words.is_empty() && unit_at(lists, words, words.len(), true) == words.len()
}

/// Whether `words` are an amount, its Unit and then measures that add to it or
/// say it again, and nothing else: `1 lb 8 oz` (#904), `1 lb 450 g` (#916), `1
/// lb / 450 g` (#921). After a slash too the two have to be about the same.
fn only_a_whole_measure(lists: &Words, words: &[&str]) -> bool {
    let Some((taken, _)) = leading_amount(lists, words) else {
        return false;
    };
    let after = &words[taken..];
    let unit = closed_unit_at(lists, after);
    let amount = amount_worth(lists, &words[..taken]);
    let mut measure = MeasureSoFar::of(lists, amount, &after[..unit].join(" "));
    let mut left = &after[unit..];
    loop {
        if let Some(again) = left.strip_prefix(&["/"])
            && !MeasureAgain::at(lists, again).is_some_and(|again| measure.can_be(&again))
        {
            return false;
        }
        let Some(taken) = measure.goes_on(lists, left) else {
            break;
        };
        left = &left[taken..];
    }
    unit > 0 && left.is_empty()
}

/// **An Ingredient Line with its amount said in figures**, and every other
/// word as written, or nothing where it already was (#839): `1.000 g de
/// harina` as `1000 g de harina`, `Two large eggs, beaten` as `2 large eggs,
/// beaten`, `2 cuillères à soupe et demie de sucre` as `2 1/2 cuillères à
/// soupe de sucre`. A Reading stores such an amount in figures, so a scaled
/// line finds it in this and scales the line the cook wrote, words and all.
/// The spaces between words come out single.
pub fn in_figures_line(line: &str, language: &str) -> Option<String> {
    let lists = words::of(language);
    let thousands = with_line_thousands_read(lists, line, language);
    let mut words: Vec<&str> = thousands.split_whitespace().collect();
    let start = a_few_or_a_little_at(lists, &words);
    // The `demi-litre` of `un demi-litre` or `demi-litre` is a half and a
    // litre, as the line reader reads it. Only there: elsewhere the word is
    // the cook's, and `deux demi-litres` counts half-litres.
    let one_before = words
        .get(start)
        .is_some_and(|word| number_worth(lists, word) == Some(1.0));
    let half_at = if one_before { start + 1 } else { start };
    if let Some((half, unit)) = words
        .get(half_at)
        .and_then(|word| half_against_its_unit(lists, word))
    {
        words.splice(half_at..=half_at, [half, unit]);
    }
    let mut said: Vec<String> = words[..start].iter().map(|word| word.to_string()).collect();
    let rest = &words[start..];
    let kept = |words: &[&str]| {
        words
            .iter()
            .map(|word| word.to_string())
            .collect::<Vec<_>>()
    };
    match leading_amount(lists, rest) {
        Some((taken, digits)) => {
            let amount = digits.unwrap_or_else(|| rest[..taken].join(" "));
            let after = &rest[taken..];
            let unit = unit_at(lists, after, after.len(), true);
            let more = units::parse_amount(&amount)
                .filter(|whole| unit > 0 && whole.fract() == 0.0)
                .and_then(|whole| {
                    let (more, length) =
                        said_after_the_unit(lists, &after[..unit], &after[unit..])?;
                    Some((more.added_to(whole), length))
                });
            match more {
                Some((amount, length)) => {
                    said.push(amount);
                    said.extend(kept(&after[..unit]));
                    said.extend(kept(&after[unit + length..]));
                }
                None => {
                    said.push(amount);
                    said.extend(kept(after));
                }
            }
        }
        None => said.extend(kept(rest)),
    }
    let said = said.join(" ");
    (said != line.split_whitespace().collect::<Vec<_>>().join(" ")).then_some(said)
}

/// **Whether a line's amount, if it has one, was read from words** rather
/// than a figure the line opens with (#839): a number said as a word, `Une
/// fois cuit`, or a figure after *about*, `About 10 minutes before`. A step
/// of prose opens like that as often as an ingredient does, so the paste
/// reader, whose weights were measured on lines opening with a figure, does
/// not count such a line as opening with an amount.
pub fn opens_with_words_before_its_amount(line: &str, language: &str) -> bool {
    let lists = words::of(language);
    line.split_whitespace()
        .next()
        .is_some_and(|first| number_worth(lists, first).is_some() || lists.approximately.has(first))
}

/// **Whether an Ingredient Line holds a number**, written in digits or as a
/// word, in brackets or out (#839). A line Kamosu read no amount from that
/// holds one has a number it could not use, and at another Yield it says it
/// was not scaled. A line holding none has nothing to scale and says nothing,
/// as #680 chose. An article is no number here, though *un* and *een* count
/// one, and nor is a half: *half and half* is a cream.
pub fn holds_a_number(line: &str, language: &str) -> bool {
    let lists = words::of(language);
    line.split(|c: char| c.is_whitespace() || "([{".contains(c))
        .any(|word| {
            in_figures(word)
                || (number_worth(lists, word).is_some_and(|worth| worth >= 1.0)
                    && !lists.glue.has(word))
        })
}

/// [`read_line`]'s work on a line with its brackets gone.
fn read_split(lists: &Words, line: &str) -> (Option<Reading>, LineNotes) {
    let Some((before, rest)) = at_the_colon(lists, line) else {
        return read_clauses(lists, line);
    };
    match past_the_colon(lists, rest) {
        // `Eau : 800 ml` is read as `800 ml Eau`, so it cannot read otherwise
        // than its amount-first twin does.
        PastTheColon::Measure(measure) => {
            // The Food before the colon may open with `un peu de`, which is
            // dropped only at the start of what is read (#208).
            let opening = split_elisions(lists, before);
            let opening: Vec<&str> = opening.split_whitespace().collect();
            let food = match a_few_or_a_little_at(lists, &opening) {
                0 => before.to_string(),
                dropped => opening[dropped..].join(" "),
            };
            read_moved(lists, &measure, &food)
        }
        PastTheColon::Aside => read_clauses(lists, before),
        PastTheColon::Unplaced => read_clauses(lists, line),
        // What ends as a sentence does is a step under its heading and not a
        // Food under a label, so the colon cuts nothing there: `Add Garlic:
        // Once the onions are translucent, add the garlic.` The paste reader
        // puts every line it is given through here (#94), and the heading is
        // what kept such a line from reading as a measure.
        PastTheColon::Named if rest.trim_end().ends_with(['.', '!', '?']) => {
            read_clauses(lists, line)
        }
        PastTheColon::Named => {
            let read = read_split(lists, rest);
            // The label is dropped only where what follows reads as a line
            // should. Where it names no Food, or an amount in it has no Unit
            // Kamosu knows, or its Food opens with a number, the amount may
            // be measuring what stands before the colon after all, in a Unit
            // of the open set this reader has never met: `Mozzarella : 1
            // boule`, `Tomates : 2 boîtes de 400 g`, or the `High: 3-4 hours`
            // of a slow cooker. Dropping the label there could drop the Food,
            // so the colon cuts nothing.
            // An amount said as a word, the `un` of `Viande : un T bone`, is
            // an article too, and counts what follows it, never what stands
            // before the colon (#839).
            let in_words = !in_figures(rest.trim_start());
            let placed = read.0.as_ref().is_some_and(|reading| {
                let has_a_name = |food: &String| !food.starts_with(char::is_numeric);
                reading.target.as_ref().is_some_and(has_a_name)
                    && (reading.amount.is_none() || reading.unit.is_some() || in_words)
            });
            if placed {
                read
            } else {
                read_clauses(lists, line)
            }
        }
    }
}

/// What stands after a colon, which says what stood before it (#207).
enum PastTheColon {
    /// A measure and nothing else, `800 ml`: what stands before the colon is
    /// the Food it measures. Held as its words, ready to be read.
    Measure(String),
    /// Words that measure nothing and name nothing, `à convenance` or
    /// `pelées`: what stands before the colon is the Food, with no measure.
    Aside,
    /// Words that name something, `sel`: what stands before the colon was a
    /// label such as `Ingrédients du placard`, and is no part of the Reading.
    Named,
    /// A measure and then words that could be either: in `Beurre : 50 g
    /// fondu` they describe the butter, and in `Sauce: 2 tbsp honey` they are
    /// the Food. The colon cuts nothing, and the line reads as it always has.
    Unplaced,
}

/// **The line cut in two at a colon**, where a colon cuts it (#207):
/// `Eau : 800 ml` and `Ingrédients du placard : sel`. The cut is at the first
/// colon that is neither of the first two below.
///
/// Four colons cut nothing, and the line reads as it always has:
///
/// - one with a digit against it on both sides, the ratio in `sirop 1:1`. A
///   space either side makes it a cut, since `Farine T45 : 200 g` is the
///   commoner line;
/// - one that opens a web address, `https://`;
/// - one with nothing after it, the heading `For the sauce:`;
/// - one in a line that opens with an amount. Such a line already has its
///   measure, and `1 tsp EACH: Dijon Mustard and Honey` would lose it.
fn at_the_colon<'a>(lists: &Words, line: &'a str) -> Option<(&'a str, &'a str)> {
    let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
    let (before, rest) = line.match_indices(':').find_map(|(at, _)| {
        let (before, rest) = (&line[..at], &line[at + 1..]);
        let ratio = digit(before.chars().next_back()) && digit(rest.chars().next());
        (!ratio && !rest.starts_with("//")).then_some((before, rest))
    })?;
    let opening = split_elisions(lists, split_clauses(before)[0]);
    let mut opening: Vec<&str> = opening.split_whitespace().collect();
    opening.drain(..a_few_or_a_little_at(lists, &opening));
    stand_the_unit_apart(lists, &mut opening, 0);
    let cuts = rest.chars().any(char::is_alphanumeric) && amount_words(lists, &opening).is_none();
    cuts.then_some((before, rest))
}

/// Which of the three things what stands after a colon is.
///
/// It is a measure when it is an amount, an amount and its Unit, or a Unit
/// with a word before it that says a Unit is coming: one of [`Words::a_few`], an
/// article or a word of praise, `quelques brins`, `une pincée`, `bonne
/// pincée`. A Unit with nothing before it is a name, since `Spices: cloves`
/// lists a spice. A measure restated after a slash is still the one measure
/// (#182), one in two parts is one measure too, `1 lb 8 oz` (#904), and words
/// after it that only describe are the cook's aside, as in
/// `Ail : 2 gousses hachées`. So is what follows a comma, here as everywhere:
/// `Eau : 800 ml, tiède`.
///
/// Anything else names something, and [`read_split`] decides whether that is
/// enough to drop what stood before the colon.
fn past_the_colon(lists: &Words, rest: &str) -> PastTheColon {
    let head = split_elisions(lists, split_clauses(rest)[0]);
    let mut tokens: Vec<&str> = head.split_whitespace().collect();
    let a_few = a_few_or_a_little_at(lists, &tokens);
    stand_the_unit_apart(lists, &mut tokens, a_few);
    let words = without_to_taste(lists, &tokens[a_few..]);
    if only_describing(lists, words) || without_warmth_or_size(lists, words).is_empty() {
        return PastTheColon::Aside;
    }
    let amount = amount_words(lists, words);
    let measured = &words[amount.unwrap_or(0)..];
    let in_figures = amount.is_some() && words.first().is_some_and(|word| in_figures(word));
    // How many of the words are the measure: up to the end of the Unit and
    // of anything adding to it or restated, where all that is left only
    // describes.
    let measure = [strip_glue(lists, measured), without_praise(lists, measured)]
        .into_iter()
        .find_map(|after| {
            let unit = unit_at(lists, after, after.len(), in_figures);
            let mut left = &after[unit..];
            let worth = amount_worth(lists, &words[..amount.unwrap_or(0)]);
            let mut measure = MeasureSoFar::of(lists, worth, &after[..unit].join(" "));
            while amount.is_some()
                && unit > 0
                && let Some(taken) = measure.goes_on(lists, left)
            {
                left = &left[taken..];
            }
            let announced = a_few > 0 || after.len() < measured.len();
            let is_a_measure = if amount.is_some() {
                unit > 0 || after.is_empty() || !left.is_empty()
            } else {
                unit > 0 && announced
            };
            (is_a_measure && (left.is_empty() || only_describing(lists, left)))
                .then_some(words.len() - left.len())
        });
    // A measure with a name joined to it is a line under a label, `Pour la
    // sauce : 2 c. à soupe de miel`. With no word joining them, nothing says
    // which side of the colon the measure belongs to.
    let after = strip_glue(lists, measured);
    let unit = unit_at(lists, after, after.len().saturating_sub(1), in_figures);
    let joined = after.get(unit).is_some_and(|word| is_glue(lists, word));
    match measure {
        None if amount.is_some() && unit > 0 && !joined => PastTheColon::Unplaced,
        // The `quelques` goes along, for the reader to drop as it does at the
        // start of any line.
        Some(taken) => {
            let measure: Vec<&str> = tokens[..a_few]
                .iter()
                .chain(&words[..taken])
                .copied()
                .collect();
            PastTheColon::Measure(measure.join(" "))
        }
        None => PastTheColon::Named,
    }
}

/// [`read_split`]'s work on a line no colon cuts.
fn read_clauses(lists: &Words, line: &str) -> (Option<Reading>, LineNotes) {
    read_measured(lists, line, false)
}

/// A line whose measure stands after its Food, read with the measure first.
fn read_moved(lists: &Words, measure: &str, food: &str) -> (Option<Reading>, LineNotes) {
    read_measured(lists, &format!("{measure} {food}"), true)
}

/// [`read_clauses`]'s work. Where the measure was `moved` to the front, a
/// container after it is one the line names before it, `Can crushed tomatoes
/// (1 lb 12 oz)`, and not what the measure is the size of (#904).
fn read_measured(lists: &Words, line: &str, mut moved: bool) -> (Option<Reading>, LineNotes) {
    let mut clauses = split_clauses(line).into_iter();
    let head = split_elisions(lists, clauses.next().unwrap_or_default());
    let mut tokens: Vec<&str> = head.split_whitespace().collect();
    tokens.drain(..a_few_or_a_little_at(lists, &tokens));
    // `to taste` goes before anything else is read, so a line reads exactly
    // as it would without the phrase: `cloves to taste` as `cloves` (#163).
    let to_taste = to_taste_at(lists, &tokens, End::Start);
    tokens.drain(..to_taste);
    let to_taste = to_taste_at(lists, &tokens, End::Finish);
    tokens.truncate(tokens.len() - to_taste);
    if !offers_a_choice(lists, &tokens) {
        tokens.drain(..taken_from_at(lists, &tokens));
    }
    if tokens.is_empty() {
        return (None, LineNotes::default());
    }
    stand_the_unit_apart(lists, &mut tokens, 0);
    let pack_restated = drop_the_pack_size(lists, &mut tokens);
    let container_restated = drop_the_container_size(lists, &mut tokens);
    let pack_restated = pack_restated || container_restated;
    // A measure written after the Food is read where a measure is always
    // read, at the start: `Pâtes orzo 200 g` as `200 g Pâtes orzo` (#207).
    if let Some((at, measure)) = measure_at_the_end(lists, &tokens) {
        tokens = measure.into_iter().chain(tokens[..at].to_vec()).collect();
        moved = true;
    }
    // What follows the first comma is ordinarily the cook's aside, never part
    // of the Reading: in `garlic, minced` the cook is talking *about* the
    // garlic. It is kept here only for the cases below where the comma fell
    // between the measure and the thing measured, or inside the thing's name.
    let later: Vec<String> = clauses
        .map(|clause| split_elisions(lists, clause))
        .collect();
    let past_the_comma = later.first();

    let mut reading = Reading::default();

    // The amount: the longest leading run of words Kamosu can read as one
    // quantity, so `1 1/2` beats `1` and `2` beats nothing at all.
    // The words with what [`said_after_the_unit`] took out of them.
    let without_said_after: Vec<&str>;
    let mut rest = tokens.as_slice();
    if let Some((take, digits)) = leading_amount(lists, &tokens) {
        reading.amount = Some(digits.unwrap_or_else(|| tokens[..take].join(" ")));
        rest = &tokens[take..];
    }

    rest = strip_glue(lists, rest);

    // The Unit: the longest window the closed set recognises — `fl oz` and
    // `c. à c.` are two and three words — and failing that one word from the
    // open set.
    //
    // **A Unit is only a Unit while something is left for it to measure.**
    // `pinch of salt` is a pinch of salt; a line reading `cloves` alone is
    // naming the spice, and reading it as a Unit of nothing would put an
    // empty measure on a perfectly good line. A comma straight after it ends
    // the measure as surely as a word does: `1 cup, panko bread crumbs` is a
    // cup of what follows (#160).
    let longest = if past_the_comma.is_some() {
        rest.len()
    } else {
        rest.len().saturating_sub(1)
    };
    // A lone letter is a Unit only after an amount in figures: `un T bone`
    // is a steak (#839).
    let after_an_amount =
        reading.amount.is_some() && tokens.first().is_some_and(|word| in_figures(word));
    let mut unit_taken = unit_at(lists, rest, longest, after_an_amount);
    // Failing that, a Unit behind a word that only praises it: `good pinch`
    // is a pinch (#186). The praise is skipped only when a Unit follows, with
    // or without an amount before it, so `bonne pincée de sel` is a pinch
    // too, while a name that opens with such a word keeps it.
    let praised = without_praise(lists, rest);
    if unit_taken == 0 && praised.len() < rest.len() {
        let longest = longest.saturating_sub(rest.len() - praised.len());
        unit_taken = unit_at(lists, praised, longest, after_an_amount);
        if unit_taken > 0 {
            rest = praised;
        }
    }
    if unit_taken > 0 {
        reading.unit = Some(rest[..unit_taken].join(" "));
        // What the cook says after the Unit may still be the amount's (#839):
        // the half of `2 cuillères à soupe et demie` and the grams of `1 kg
        // 500`. Both are added to it, and the words go.
        // `1 kg 500 g` says its second Unit, so it is a measure adding to the
        // first, below, and not this (#904).
        let second_measure = lists
            .unit(&rest[..unit_taken].join(" "))
            .and_then(|unit| added_measure(lists, &rest[unit_taken..], unit));
        if second_measure.is_none()
            && let Some(value) = reading.amount.as_deref().and_then(units::parse_amount)
            && value.fract() == 0.0
            && let Some((more, taken)) =
                said_after_the_unit(lists, &rest[..unit_taken], &rest[unit_taken..])
        {
            reading.amount = Some(more.added_to(value));
            without_said_after = rest[..unit_taken]
                .iter()
                .chain(&rest[unit_taken + taken..])
                .copied()
                .collect();
            rest = without_said_after.as_slice();
        }
    }

    // The Food is what the measure leaves. Where it leaves nothing, and
    // something *was* measured, the Food is looked for past the comma — the
    // aside after *that* still dropped, so `4 , hamburger buns, toasted if
    // desired` is hamburger buns. Where it leaves only describing words, the
    // comma cut the Food's own name, and the name is read on past it (#163).
    // Where there is nothing there either, the Reading names no Food rather
    // than promoting the Unit or a describing word into one (ADR 0002).
    let mut named = &rest[unit_taken..];
    let mut notes = LineNotes {
        restating: pack_restated,
        first_part: None,
    };
    let has_amount_and_unit = reading.amount.is_some() && reading.unit.is_some();
    if has_amount_and_unit {
        let sizes_containers = reading
            .unit
            .as_deref()
            .and_then(|unit| lists.unit(unit))
            .is_some_and(units::sizes_containers);
        let mut measure = MeasureSoFar::of(
            lists,
            reading
                .amount
                .as_deref()
                .and_then(|amount| units::amount_ends(lists, amount)),
            reading.unit.as_deref().unwrap_or_default(),
        );
        let mut sizes_a_container = false;
        // A measure restated may stand before the container or after it.
        loop {
            // `1 lb 8 oz ground beef` and `3lb 5oz pork belly` name ground
            // beef and pork belly (#840).
            if let Some(taken) = measure.goes_on(lists, named) {
                named = &named[taken..];
            } else if sizes_containers && let Some(inside) = past_a_container(lists, named) {
                named = inside;
                // A size in two parts is the container's (#708).
                sizes_a_container = !moved;
            } else {
                break;
            }
        }
        notes.restating |= measure.restated_after_a_slash;
        if measure.added > 0.0
            && !sizes_a_container
            && let Some(first_unit) = measure.first
            && let Some(first) = reading.amount.as_deref().and_then(units::parse_amount)
        {
            let whole = units::whole_written(first, measure.added, first_unit);
            notes.first_part = reading.amount.replace(whole);
        }
    }
    let measured = reading.amount.is_some() || reading.unit.is_some();
    let mut food = without_warmth_or_size(lists, strip_glue(lists, named));
    // A word of praise opening the Food goes only after a measure (#186):
    // `200 g good dark chocolate` is dark chocolate. The sizes are taken off
    // again after it, since one can stand behind it: `1 good big onion`.
    if measured {
        food = without_warmth_or_size(lists, without_praise(lists, food));
    }
    reading.target = if offers_a_choice(lists, named) {
        None
    } else if !food.is_empty() && !only_describing(lists, food) {
        rejoin(lists, food, has_amount_and_unit)
    } else if !food.is_empty() || measured {
        food_past_the_comma(lists, food, &later, has_amount_and_unit)
    } else {
        None
    };
    (reading.is_something().then_some(reading), notes)
}

/// **Where a measure written after the Food begins**, in `Pâtes orzo 200 g`
/// and `Ail 1 gousse`, the other layout French sites write (#207), and the
/// measure's words.
///
/// It is an amount and then a Unit, with any measure that adds to them,
/// `Ground beef 1 lb 8 oz` (#904), or says them again, `Beef 1 lb 450 g`
/// (#916), and they end the words. The amount may
/// stand against its Unit, `Pâtes orzo 200g`, and the two are parted only
/// where they are that measure (#208). **A number with no Unit behind it is
/// left in the name**, because there it usually is the name: `Pastis 51`,
/// `flour type 55`, `pasta no. 5`.
///
/// Five lines are left as they were. One that opens with an amount already
/// has its measure. One holding a colon that cut nothing was left whole on
/// purpose, `Sucre : 100 + 20 g`. Where the word before the measure only
/// joins, as in `Oeufs de 60 g`, the measure says which Food and not how much
/// of it. Where it offers a choice, `Ground beef 680 g or 1 lb 8 oz`, the
/// measure is the second of two, and the first is no part of a name. And
/// more than [`LONGEST_FOOD_NAME`] words before the measure are a sentence
/// that happens to end in one, `Pour over enough stock to cover by 2 cm`.
fn measure_at_the_end<'a>(lists: &Words, words: &[&'a str]) -> Option<(usize, Vec<&'a str>)> {
    if amount_words(lists, words).is_some() || words.iter().any(|word| word.ends_with(':')) {
        return None;
    }
    (1..words.len().min(LONGEST_FOOD_NAME + 1))
        .find_map(|at| {
            let mut measure = words[at..].to_vec();
            stand_the_unit_apart(lists, &mut measure, 0);
            let unit = &measure[amount_words(lists, &measure)?..];
            (only_a_unit(lists, unit) || only_a_whole_measure(lists, &measure))
                .then_some((at, measure))
        })
        .filter(|(at, _)| {
            let before = words[at - 1];
            !is_glue(lists, before) && before != "/" && !joins_a_choice(lists, words, at - 1)
        })
}

/// The Food's name carried on past a comma: the describing words before it
/// (`boneless`), then each clause in turn while it too only describes
/// (`skinless`), until one names something (`chicken thighs`). The commas the
/// cook wrote stay in the name.
///
/// **Once describing words are carried, the next clause must open with one.**
/// That is what says the run goes on: `boneless, skinless chicken thighs` is
/// one name, and `boneless, cut into 1-inch pieces` is a describing word
/// followed by the cook's aside, which names nothing. With nothing carried,
/// a measure straight before the comma, the first clause is the Food, as
/// #160 made it. A choice, an empty clause, or running out of clauses before
/// anything is named leaves the Reading naming no Food.
fn food_past_the_comma(
    lists: &Words,
    describing: &[&str],
    later: &[String],
    has_amount_and_unit: bool,
) -> Option<String> {
    let mut name: Vec<String> = describing.iter().map(|word| word.to_string()).collect();
    for clause in later {
        let words: Vec<&str> = clause.split_whitespace().collect();
        if offers_a_choice(lists, &words) {
            return None;
        }
        let words =
            without_warmth_or_size(lists, strip_glue(lists, without_to_taste(lists, &words)));
        let carries_on = words.first().is_some_and(|word| lists.describing.has(word));
        if words.is_empty() || !(name.is_empty() || carries_on) {
            return None;
        }
        if let Some(last) = name.last_mut() {
            last.push(',');
        }
        name.extend(words.iter().map(|word| word.to_string()));
        if !only_describing(lists, words) {
            let name: Vec<&str> = name.iter().map(String::as_str).collect();
            return rejoin(lists, &name, has_amount_and_unit);
        }
    }
    None
}

/// Whether every word says how a food is prepared or bought and none says what
/// it is: [`Words::describing`] words, joined by [`Words::describing_joins`] at most.
fn only_describing(lists: &Words, words: &[&str]) -> bool {
    words.iter().any(|word| lists.describing.has(word))
        && words
            .iter()
            .all(|word| lists.describing.has(word) || lists.describing_joins.has(word))
}

/// One option of a choice ([`options_offered`]).
pub struct ChoiceOption {
    /// The Food it names.
    pub name: String,
    /// Whether it has a measure of its own, as both of `1 onion or 1 tsp
    /// garlic powder` have.
    pub measured: bool,
    /// Whether a hyphen hangs on it. In Dutch that says the name goes on in
    /// the other option: `kippen-` of `kippen- of groentebouillon` (#725).
    pub hyphen_hangs: bool,
}

/// **The Foods a line offering a choice names, one per option**, each option
/// read as a line of its own: `½ cup full fat canned coconut milk or heavy
/// cream` names *full fat canned coconut milk* and *heavy cream* (#697).
///
/// The line's Reading still names no Food ([`offers_a_choice`], #148), since
/// a Reading is one Food and the shopping list buys one. This is for what
/// only has to find the line again, a Step naming it by either option. An
/// option the reader reads no Food in, or only a Unit, such as the measure
/// in `4 g or 1 tsp yeast`, gives nothing. An option that is only a word
/// such as *soft* is kept: what may name a line is the Step linker's to
/// judge. A line offering no choice gives nothing at all. What brackets
/// hold is the cook's aside and offers no choice, and so is what follows the
/// comma after a finished choice, `butter or oil, for the pan or grill` (#725).
pub fn options_offered(line: &str, language: &str) -> Vec<ChoiceOption> {
    let lists = words::of(language);
    let line = without_brackets(line);
    let clauses = split_clauses(&line);
    let mut options: Vec<String> = vec![String::new()];
    for (nth, clause) in clauses.iter().enumerate() {
        let words: Vec<&str> = clause.split_whitespace().collect();
        let last_clause = nth + 1 == clauses.len();
        // `butter or margarine, softened, or oil` goes on offering.
        let opens_with_a_choice = words.len() > 1 && is_a_choice(lists, &words, 0);
        if nth > 0 && options.len() > 1 && !opens_with_a_choice {
            let option = options.last().expect("never empty");
            if is_a_finished_option(lists, option, language) {
                continue;
            }
        }
        if nth > 0 {
            options.last_mut().expect("never empty").push(',');
        }
        for (at, word) in words.iter().enumerate() {
            let inside = (nth > 0 || at > 0) && !(last_clause && at + 1 == words.len());
            if inside && is_a_choice(lists, &words, at) {
                options.push(String::new());
            } else {
                let option = options.last_mut().expect("never empty");
                option.push(' ');
                option.push_str(word);
            }
        }
    }
    if options.len() < 2 {
        return Vec::new();
    }
    options
        .iter()
        .filter_map(|option| option_read(option, language))
        .collect()
}

/// One option of a choice, read as a line of its own.
fn option_read(option: &str, language: &str) -> Option<ChoiceOption> {
    let option = option.trim_matches(|c: char| c == ',' || c.is_whitespace());
    // `Zest of 1 lemon or orange` offers the zest of either, so the first
    // option is named whole, as it was before a line read the lemon out of
    // it (#839), and is no lemon a Step may mean.
    let lists = words::of(language);
    let opening = split_elisions(lists, option);
    let opening: Vec<&str> = opening.split_whitespace().collect();
    if taken_from_at(lists, &opening) > 0 {
        return Some(ChoiceOption {
            name: option.to_string(),
            measured: false,
            hyphen_hangs: false,
        });
    }
    let read = read_line(option, language)?;
    Some(ChoiceOption {
        name: read.target.filter(|name| !is_a_unit_word(name))?,
        measured: read.amount.is_some() || read.unit.is_some(),
        hyphen_hangs: option.ends_with('-'),
    })
}

/// Whether an option names a food a comma can end it on: not a measure alone,
/// `1 tsp`, nor only words that describe what follows the comma, `bone-in`.
fn is_a_finished_option(lists: &Words, option: &str, language: &str) -> bool {
    option_read(option, language).is_some_and(|option| {
        option
            .name
            .split_whitespace()
            .any(|word| !names_nothing_alone(lists, word))
    })
}

/// **Whether a Food is made only of describing words**, `boneless` or
/// `minced`: the fault #163 fixed. The corpus test asks this of every Reading,
/// beside [`is_a_unit_word`], so it cannot come back unseen.
pub fn is_only_describing(target: &str) -> bool {
    let words: Vec<&str> = target
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter(|word| !word.is_empty())
        .collect();
    only_describing(words::unknown(), &words)
}

/// One end of a run of words.
#[derive(Clone, Copy)]
enum End {
    Start,
    Finish,
}

/// How many words at one end are a [`Words::to_taste`] phrase, the longest first.
fn to_taste_at(lists: &Words, words: &[&str], end: End) -> usize {
    phrase_at(&lists.to_taste, words, end)
}

/// How many words at one end are one of `phrases`, the longest first.
fn phrase_at(phrases: &Phrases, words: &[&str], end: End) -> usize {
    phrases
        .iter()
        .filter(|phrase| {
            let Some(rest) = words.len().checked_sub(phrase.len()) else {
                return false;
            };
            let there = match end {
                End::Start => &words[..phrase.len()],
                End::Finish => &words[rest..],
            };
            same_words(phrase, there)
        })
        .map(|phrase| phrase.len())
        .max()
        .unwrap_or(0)
}

/// Whether the words open with one of `phrases`.
fn opens_with_one_of(phrases: &Phrases, words: &[&str]) -> bool {
    phrase_at(phrases, words, End::Start) > 0
}

/// Whether two runs of words are the same once folded.
fn same_words(expected: &[String], words: &[&str]) -> bool {
    expected.len() == words.len()
        && expected
            .iter()
            .zip(words)
            .all(|(expected, word)| *expected == folded(word))
}

/// The words with a [`Words::to_taste`] phrase dropped from either end.
fn without_to_taste<'a>(lists: &Words, mut words: &'a [&'a str]) -> &'a [&'a str] {
    words = &words[to_taste_at(lists, words, End::Start)..];
    &words[..words.len() - to_taste_at(lists, words, End::Finish)]
}

/// A Food's name without how warm it is ([`Words::warmth`], at either end) or a size
/// ([`Words::sizes`] before it, [`Words::sizes_after`] after), taken off one at a time until
/// neither end holds one: `oeufs moyens à température ambiante` is *oeufs*,
/// and `cold large eggs` is *eggs*.
fn without_warmth_or_size<'a>(lists: &Words, mut words: &'a [&'a str]) -> &'a [&'a str] {
    loop {
        words = strip_glue(lists, words);
        let from_start = if opens_a_fixed_name(lists, words) {
            0
        } else {
            warmth_at(lists, words, End::Start)
        };
        let from_end = match words.last() {
            Some(word) if lists.sizes_after.has(word) => 1,
            _ => warmth_at(lists, words, End::Finish),
        };
        if from_start + from_end == 0 {
            return words;
        }
        words = &words[from_start..];
        words = &words[..words.len().saturating_sub(from_end)];
    }
}

/// **Whether a Food still carries a size or how warm it is** at either end of
/// its name: the fault #185 fixed, asked by the corpus test of every Reading
/// beside [`is_only_describing`].
pub fn keeps_warmth_or_size(target: &str) -> bool {
    let words: Vec<&str> = target.split_whitespace().collect();
    without_warmth_or_size(words::unknown(), &words).len() < words.len()
}

/// How many words at one end are a [`Words::warmth`] phrase, with the [`Words::very`] word
/// in front of it where there is one.
fn warmth_at(lists: &Words, words: &[&str], end: End) -> usize {
    match end {
        End::Start => {
            let very = usize::from(words.first().is_some_and(|word| lists.very.has(word)));
            match phrase_at(&lists.warmth, &words[very..], End::Start) {
                0 => 0,
                warmth => very + warmth,
            }
        }
        End::Finish => match phrase_at(&lists.warmth, words, End::Finish) {
            0 => 0,
            warmth => {
                let very = words
                    .len()
                    .checked_sub(warmth + 1)
                    .is_some_and(|at| lists.very.has(words[at]));
                warmth + usize::from(very)
            }
        },
    }
}

fn opens_a_fixed_name(lists: &Words, words: &[&str]) -> bool {
    opens_with_one_of(&lists.fixed_names, words)
}

/// **Whether a Food still carries a [`Words::to_taste`] phrase** anywhere in its
/// name, in English, French or Spanish: the other fault #163 fixed, asked by
/// the corpus test of every Reading.
pub fn keeps_to_taste(target: &str) -> bool {
    let words: Vec<&str> = target.split_whitespace().collect();
    words::unknown().to_taste.iter().any(|phrase| {
        words
            .windows(phrase.len())
            .any(|window| same_words(phrase, window))
    })
}

/// **Whether a word says nothing a cook would call a food by, on its own**: an
/// article or preposition, a size or a word of praise, a temperature, a way
/// of preparing it, a measure, or one of [`Words::names_nothing_alone`]. A Step's
/// `uses` lets a shorter part of an ingredient's name count, as *syrup* for
/// *maple syrup*, and this is what keeps that part from being only *the*,
/// *fresh* or *crispy* (#184).
pub fn names_nothing_alone(lists: &Words, word: &str) -> bool {
    let bare = word.trim_end_matches(['\'', '\u{2019}']);
    only_joins(lists, bare)
        || lists.sizes.has(bare)
        || lists.praise.has(bare)
        || lists.describing.has(bare)
        || lists.very.has(bare)
        || lists.names_nothing_alone.has(bare)
        || measures(lists, bare)
        || {
            let folded_bare = folded(bare);
            lists
                .warmth
                .iter()
                .any(|phrase| phrase.contains(&folded_bare))
        }
}

/// **Whether a word makes a name something made from a food**, as *powder*
/// does in *curry powder* (#439).
pub fn made_from(lists: &Words, word: &str) -> bool {
    lists.made_from.has(word)
}

/// **Whether a recipe uses this word for something it makes itself**, as
/// *the sauce* (#439).
pub fn made_here(lists: &Words, word: &str) -> bool {
    lists.made_here.has(word)
}

/// **Whether a word gives way to the word beside it as a name's main word**:
/// a cut, a part or a form of a food, or a word that names nothing alone.
/// *Thighs* gives way to *chicken*, *extrait* to *vanille*, and *fresh* to
/// whatever it describes (#212).
///
/// An amount left in a name gives way too: *3 paquets d'Enoki* is *les
/// enoki*.
pub fn gives_way(lists: &Words, word: &str) -> bool {
    lists.cuts_and_parts.has(word)
        || names_nothing_alone(lists, word)
        || word.starts_with(|c: char| c.is_ascii_digit())
}

/// **Whether a word sets two foods apart inside one name**: *and* in *fresh
/// thyme and basil*. Each side has a main word of its own (#212).
///
/// *Or* does not: a choice the reader kept whole is as often between two
/// kinds of one food, and *chicken or vegetable stock* is no chicken.
pub fn joins_two_foods(lists: &Words, word: &str) -> bool {
    lists.describing_joins.has(word)
}

/// **Whether a word opens the tail of an English name**, which holds no main
/// word (#212).
pub fn opens_a_tail(lists: &Words, word: &str) -> bool {
    lists.name_tails.has(word)
}

/// **Whether a word names its food whatever kind-word follows it**, as
/// *parmesan* does in *Parmesan cheese* (#212).
pub fn names_its_kind(lists: &Words, word: &str) -> bool {
    lists.named_kinds.has(word)
}

/// **Whether a word only joins two others**: an article, a preposition, a
/// conjunction, or an elided article. A part of a name a Step may use never
/// begins or ends on one (#184).
pub fn only_joins(lists: &Words, word: &str) -> bool {
    let bare = word.trim_end_matches(['\'', '\u{2019}']);
    listed_as_glue(lists, bare)
        || lists.describing_joins.has(bare)
        || lists.choices.has(bare)
        || lists.food_ends.has(bare)
        || lists.is_elision(bare)
}

/// Whether a word is a measure: a Unit the closed set recognises, or one of
/// the [`Words::open_units`]. A Food named by one of these is almost always a Unit
/// left standing where the Food should be, the fault #160 fixed, and the
/// corpus test asks this of every Reading so it cannot come back unseen.
///
/// *Almost* always: a line that is only `cloves` names the spice and reads
/// that way on purpose. The corpus holds no such line, so the test can afford
/// the stricter question; a library that does hold one should not.
pub fn is_a_unit_word(word: &str) -> bool {
    measures(words::unknown(), word)
}

/// [`is_a_unit_word`], in one set of words.
fn measures(lists: &Words, word: &str) -> bool {
    lists.unit(word).is_some() || lists.open_units.has(word)
}

/// How many words a measure restated after a slash takes: `/ 0.9 lb` in
/// `400 g / 0.9 lb onion`, the metric-then-imperial line RecipeTin Eats
/// writes (#182). It is the same amount said twice, so it is neither a second
/// amount nor part of the Food.
///
/// **Both halves must be there**: an amount, then a Unit — `0.9 lb`, glued
/// `0.6lb`, or one of the [`Words::open_units`], `1 stick`. A slash before anything else is a Food
/// joined to a Food, and `salt/pepper` stays one name.
fn restated(lists: &Words, words: &[&str]) -> Option<usize> {
    if words.first() != Some(&"/") {
        return None;
    }
    let words = &words[1..];
    let glued = words
        .first()
        .and_then(|first| against_its_unit(lists, first));
    if glued.is_some_and(|(amount, _)| units::parse_amount(amount).is_some()) {
        return Some(2);
    }
    let amount = amount_words(lists, words)?;
    let after = &words[amount..];
    let unit = match closed_unit_at(lists, after) {
        0 if after.first().is_some_and(|word| lists.open_units.has(word)) => 1,
        unit => unit,
    };
    (unit > 0).then_some(1 + amount + unit)
}

/// A measure adding to the one before it, as [`units::AddedOn`] is in a line's
/// text: how many words it takes, what it adds in the base of its family, and
/// whether a word or `+` joins it.
struct AddedWords {
    words: usize,
    base: f64,
    joined: bool,
}

/// **A measure adding to the one before it** (#840):
/// `plus 2 tablespoons` after `1 cup`, `+ 2 tbsp`, or `8 oz` after `1 lb`,
/// as [`units::added_on`] reads it in a scaled line.
fn added_measure(lists: &Words, words: &[&str], first: &units::Unit) -> Option<AddedWords> {
    let joined = words.first().is_some_and(|word| {
        *word == "+" || word.starts_with(char::is_alphabetic) && lists.measure_adds.has(word)
    });
    let after = &words[usize::from(joined)..];
    let (amount, unit, taken) = match after.first().and_then(|word| against_its_unit(lists, word)) {
        Some((amount, unit)) => (amount.to_string(), unit.to_string(), 1),
        None => {
            let amount = amount_words(lists, after)?;
            let unit = closed_unit_at(lists, &after[amount..]);
            (unit > 0).then_some(())?;
            (
                after[..amount].join(" "),
                after[amount..amount + unit].join(" "),
                amount + unit,
            )
        }
    };
    let second = lists.unit(&unit)?;
    let quantity = units::parse_amount(&amount).filter(|quantity| *quantity > 0.0)?;
    units::adds_to(first, second, joined).then(|| AddedWords {
        words: usize::from(joined) + taken,
        base: quantity * second.base,
        joined,
    })
}

/// **A measure read word by word past its Unit**: what adds to it, `1 lb 8
/// oz`, and what says it again, after a slash, `1.5kg/3lb 5oz`, or with
/// nothing between, `1 lb 450 g` (#916). Every place a line may write its
/// measure walks it with this, so a measure is taken as one in all of them by
/// the rule that sums it (#904).
struct MeasureSoFar {
    /// What the amount is worth, from its low end to its high one, the two
    /// alike where it is no range.
    amount: Option<(f64, f64)>,
    /// The Unit the amount is in, where it is one of the closed set.
    first: Option<&'static units::Unit>,
    /// The Unit a measure with nothing joining it adds to: the first, or the
    /// last one restated.
    last: Option<&'static units::Unit>,
    /// What adds to the amount itself, in the base of its Unit's family
    /// (#872).
    added: f64,
    /// Whether a word or `+` joined a measure to it.
    joined: bool,
    /// Whether the measure was said again.
    restated: bool,
    /// Whether it was said again after a slash.
    restated_after_a_slash: bool,
}

impl MeasureSoFar {
    fn of(lists: &Words, amount: Option<(f64, f64)>, unit: &str) -> Self {
        let first = lists.unit(unit);
        MeasureSoFar {
            amount,
            first,
            last: first,
            added: 0.0,
            joined: false,
            restated: false,
            restated_after_a_slash: false,
        }
    }

    /// How many words at the start of `words` go on with the measure, once
    /// they are counted in it, or nothing where it has ended.
    fn goes_on(&mut self, lists: &Words, words: &[&str]) -> Option<usize> {
        if let Some(taken) = restated(lists, words) {
            self.last = unit_ending(lists, &words[..taken]).or(self.last);
            self.restated = true;
            self.restated_after_a_slash = true;
            return Some(taken);
        }
        let more = added_measure(lists, words, self.last?).or_else(|| {
            // `1 cup/120 g plus 2 tablespoons` adds to the cup.
            added_measure(lists, words, self.first?).filter(|more| more.joined)
        });
        let Some(more) = more else {
            return self.said_again(lists, words);
        };
        // With nothing joining it, a measure after a restatement adds to that
        // instead, the `5oz` of `1.5kg/3lb 5oz`.
        if more.joined || !self.restated {
            self.added += more.base;
        }
        self.joined |= more.joined;
        Some(more.words)
    }

    /// How many words say the measure again in the other system with nothing
    /// between, the `450 g` of `1 lb 450 g`, in two parts too, `680 g 1 lb 8
    /// oz` (#916), as [`units::restated_after`] reads it in a scaled line.
    ///
    /// Two weights, or two volumes, have to be about the same amount
    /// ([`units::Worth::can_be`]): `Steaks 8 oz 1 kg` is a kilogram of 8 oz
    /// steaks. After a joining word the measure is a sum, and what follows
    /// may belong to its last part, `1 kg plus 1 lb 8 oz`, so nothing is taken.
    fn said_again(&mut self, lists: &Words, words: &[&str]) -> Option<usize> {
        let first = self.first.filter(|_| !self.restated && !self.joined)?;
        let again = MeasureAgain::at(lists, words)
            .filter(|again| again.unit.system != first.system && self.can_be(again))?;
        self.last = Some(again.unit);
        self.restated = true;
        Some(again.words)
    }

    /// Whether `again` can be this measure said again ([`units::Worth::can_be`]).
    /// Asked of a measure after a slash only in a bracket, where a line that
    /// fails it reads no amount rather than half of one.
    fn can_be(&self, again: &MeasureAgain) -> bool {
        let first = self
            .first
            .zip(self.amount)
            .map(|(unit, ends)| units::Worth::of(ends, unit, self.added));
        first
            .zip(again.worth)
            .is_none_or(|(first, again)| first.can_be(again))
    }
}

/// A measure in the closed set of Units that may say the one before it again,
/// in two parts too, `1 lb 8 oz`.
struct MeasureAgain {
    /// How many words it takes.
    words: usize,
    unit: &'static units::Unit,
    worth: Option<units::Worth>,
}

impl MeasureAgain {
    /// The one `words` open with.
    fn at(lists: &Words, words: &[&str]) -> Option<Self> {
        let mut words = words.to_vec();
        let written = words.len();
        stand_the_unit_apart(lists, &mut words, 0);
        let apart = words.len() - written;
        let amount = amount_words(lists, &words)?;
        let unit_words = closed_unit_at(lists, &words[amount..]);
        let unit = lists.unit(&words[amount..amount + unit_words].join(" "))?;
        let mut taken = amount + unit_words;
        let mut more = 0.0;
        while let Some(part) =
            added_measure(lists, &words[taken..], unit).filter(|part| !part.joined)
        {
            taken += part.words;
            more += part.base;
        }
        let worth =
            amount_worth(lists, &words[..amount]).map(|ends| units::Worth::of(ends, unit, more));
        Some(MeasureAgain {
            words: taken - apart,
            unit,
            worth,
        })
    }
}

/// What the words of one amount are worth, from its low end to its high one.
fn amount_worth(lists: &Words, words: &[&str]) -> Option<(f64, f64)> {
    let (_, digits) = leading_amount(lists, words)?;
    units::amount_ends(lists, &digits.unwrap_or_else(|| words.join(" ")))
}

/// Whether the line says `amount` as a word straight before its `unit`, the
/// `one lb` of `Pasta no. 1: one lb`, so that no figure in it is that amount
/// (#916).
pub(crate) fn says_in_words(line: &str, language: &str, amount: &str, unit: &str) -> bool {
    let lists = words::of(language);
    let worth = units::parse_amount(amount);
    let words: Vec<&str> = line.split_whitespace().collect();
    let unit: Vec<&str> = unit.split_whitespace().collect();
    worth.is_some()
        && words
            .windows(unit.len() + 1)
            .any(|run| number_worth(lists, run[0]) == worth && run[1..] == unit)
}

/// The Unit of the closed set a run of words ends with: the `lb` of `/ 3lb`
/// or of `/ 0.9 lb`.
fn unit_ending(lists: &Words, words: &[&str]) -> Option<&'static units::Unit> {
    (1..=words.len().min(3)).find_map(|take| {
        let last = &words[words.len() - take..];
        lists.unit(&last.join(" ")).or_else(|| {
            (take == 1)
                .then(|| against_its_unit(lists, last[0]))
                .flatten()
                .and_then(|(_, unit)| lists.unit(unit))
        })
    })
}

/// How many words at the start of `words` are a Unit of the closed set: the
/// longest window of up to three it recognises, `fl oz` or `g`, and 0 where
/// none opens them.
fn closed_unit_at(lists: &Words, words: &[&str]) -> usize {
    (1..=words.len().min(3))
        .rev()
        .find(|&take| lists.unit(&words[..take].join(" ")).is_some())
        .unwrap_or(0)
}

/// **A word cut where its number ends and a Unit of the closed set begins**,
/// `100g` into `100` and `g` (#208). Only the closed set counts, so a number
/// against anything else is part of a name and is not cut: `7up`, `3D`,
/// `3oeufs`, `2cm`, `2sachets`. Whether the number is an amount is the
/// caller's to ask.
fn against_its_unit<'a>(lists: &Words, word: &'a str) -> Option<(&'a str, &'a str)> {
    let at = word.find(char::is_alphabetic).filter(|&at| at > 0)?;
    let (number, unit) = word.split_at(at);
    lists.unit(unit).map(|_| (number, unit))
}

/// **An amount written against its Unit stood apart as two words**, so
/// `100g Crème` reads exactly as `100 g Crème` does (#208). `words` are read
/// from `from` on.
///
/// The cut is made only where an amount is read. The number has to end the
/// amount the words open with, alone or after others: `1 1/2tsp`, `2 to
/// 3tbsp`. `1 400g tin tomatoes` is therefore one tin, as it always was,
/// because `1 400` is no amount.
fn stand_the_unit_apart(lists: &Words, words: &mut Vec<&str>, from: usize) {
    let end = words.len().min(from + LONGEST_RANGE);
    let found = (from..end).find_map(|at| {
        let (number, unit) = against_its_unit(lists, words[at])?;
        let mut amount = words[from..at].to_vec();
        amount.push(number);
        (amount_words(lists, &amount) == Some(amount.len())).then_some((at, number, unit))
    });
    if let Some((at, number, unit)) = found {
        words.splice(at..=at, [number, unit]);
    }
}

/// The signs a pack size is multiplied by: `2 x 400 g`, `2 × 400 g`.
pub(crate) const TIMES: &[char] = &['x', 'X', '×'];

/// **A pack size after the amount taken out**, so `2 x 400 g tins of
/// tomatoes` reads as `2 tins of tomatoes` does (#353). Left in, it named a
/// Food `400 g de tomates`, or none at all.
///
/// The amount stays the `2` the line wrote, and is never worked out as
/// `800 g`: that is a number the line does not state.
///
/// A pack size is a sign of [`TIMES`] straight after the amount, then an
/// amount and a Unit of the closed set. The sign may stand against either
/// number, `2x 400g` or `2x400g`. A sign with no measure behind it is left
/// alone, so `2x eggs` is still a name. The pack size restated after a slash
/// goes with it, `2 x 400 g / 14 oz tins`, since left behind it read as an
/// amount of `2 / 14` (#182), and the answer says whether one was.
fn drop_the_pack_size<'a>(lists: &Words, words: &mut Vec<&'a str>) -> bool {
    let parted: Vec<&'a str> = words
        .iter()
        .flat_map(|word| around_the_sign(word))
        .collect();
    let Some(amount) = amount_words(lists, &parted) else {
        return false;
    };
    if !parted.get(amount).is_some_and(|word| is_times(word)) {
        return false;
    }
    let Some((_, measured, restating)) = past_a_size(lists, &parted[amount + 1..]) else {
        return false;
    };
    *words = parted[..amount].iter().chain(&measured).copied().collect();
    restating
}

/// The words past a size that opens them, an amount and a Unit of the closed
/// set, `400 g` or `400g`, and past the size restated after a slash, with
/// the Unit and whether the size was restated. Nothing where no size opens
/// them.
fn past_a_size<'a>(lists: &Words, words: &[&'a str]) -> Option<(String, Vec<&'a str>, bool)> {
    let mut size = words.to_vec();
    stand_the_unit_apart(lists, &mut size, 0);
    let number = amount_words(lists, &size)?;
    let unit = closed_unit_at(lists, &size[number..]);
    if unit == 0 {
        return None;
    }
    let unit_said = size[number..number + unit].join(" ");
    let mut measured = &size[number + unit..];
    let mut restating = false;
    while let Some(taken) = restated(lists, measured) {
        measured = &measured[taken..];
        restating = true;
    }
    Some((unit_said, measured.to_vec(), restating))
}

/// **A container's size after the count of containers taken out**, so `1
/// 28oz can crushed tomatoes` reads as `1 can crushed tomatoes` does (#752).
/// Left in, it named a Food `28oz can crushed tomatoes`.
///
/// The size is an amount and a Unit of the closed set straight after the
/// count, either standing against the other, `28oz`, and a container must
/// follow it, a size or a word of praise allowed between: `1 400 g large tin`.
/// Without the container the measure is left where it was, since nothing
/// says what `1 400 g tomatoes` counts. The size restated after a slash goes
/// with it, as [`drop_the_pack_size`]'s does, and the answer says whether one
/// was.
fn drop_the_container_size(lists: &Words, words: &mut Vec<&str>) -> bool {
    let Some(count) = amount_words(lists, words) else {
        return false;
    };
    let Some((unit, measured, restating)) = past_a_size(lists, &words[count..]) else {
        return false;
    };
    // No can is sold by the spoon or the cup, so `1 2 cup bag flour` is left
    // as it was, as the scaler leaves it.
    let sold_by = lists.unit(&unit).is_some_and(units::sizes_containers);
    // The container must be a Unit the count can measure, or the size would
    // go and leave `tub ricotta` as the Food of `1 400 g tub ricotta`. Every
    // container a word file lists is one since #781, which a test in
    // `words.rs` holds.
    let container = without_praise(lists, &measured);
    let counted = container
        .first()
        .is_some_and(|word| lists.open_units.has(word));
    if !sold_by || !counted || !starts_with_a_container(lists, container) {
        return false;
    }
    *words = words[..count].iter().chain(&measured).copied().collect();
    restating
}

/// Whether a word is one of the [`TIMES`] signs and nothing else.
fn is_times(word: &str) -> bool {
    let mut characters = word.chars();
    matches!((characters.next(), characters.next()), (Some(sign), None) if TIMES.contains(&sign))
}

/// The words after the container a measure is the size of, `crushed tomatoes`
/// of `can crushed tomatoes`, and nothing where they open with no container
/// (#735). A size or a word of praise may stand before it, `large can`, and
/// so may the rest of the measure, the `8 oz` of `1 lb 8 oz jar`. Two
/// containers may be offered, `can/jar` or `can / jar`.
fn past_a_container<'a>(lists: &Words, words: &'a [&'a str]) -> Option<&'a [&'a str]> {
    let words = without_praise(lists, words);
    let words = words.strip_prefix(&["/"]).unwrap_or(words);
    let glued = words
        .first()
        .and_then(|first| against_its_unit(lists, first))
        .is_some_and(|(amount, _)| units::parse_amount(amount).is_some());
    let rest_of_the_measure = match amount_words(lists, words) {
        _ if glued => 1,
        Some(amount) => match closed_unit_at(lists, &words[amount..]) {
            0 => 0,
            unit => amount + unit,
        },
        None => 0,
    };
    let words = without_praise(lists, &words[rest_of_the_measure..]);
    let only_containers = words.first().is_some_and(|word| {
        word.split('/')
            .all(|part| lists.containers.has(part.trim_end_matches('.')))
    });
    (only_containers && starts_with_a_container(lists, words)).then(|| &words[1..])
}

/// Whether the words open with one of [`Words::containers`], `can` or the
/// `can` of `can/jar`, and not with one of [`Words::container_foods`].
pub(crate) fn starts_with_a_container(lists: &Words, words: &[&str]) -> bool {
    // `pot-au-feu` is one word, and `can/jar` is two.
    let first = words.first().and_then(|word| {
        word.split(|c: char| !c.is_alphanumeric() && c != '-')
            .next()
    });
    first.is_some_and(|word| lists.containers.has(word))
        && !opens_with_one_of(&lists.container_foods, words)
}

/// A word cut either side of a [`TIMES`] sign written against a number,
/// `2x` or `x400g` or `2x400g`, and any other word left whole.
fn around_the_sign(word: &str) -> Vec<&str> {
    let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
    let sign = word.char_indices().find(|&(at, c)| {
        let end = at + c.len_utf8();
        TIMES.contains(&c)
            && (digit(word[..at].chars().next_back()) || digit(word[end..].chars().next()))
    });
    match sign {
        Some((at, c)) => {
            let end = at + c.len_utf8();
            [&word[..at], &word[at..end], &word[end..]]
                .into_iter()
                .filter(|part| !part.is_empty())
                .collect()
        }
        None => vec![word],
    }
}

/// How many words open a line only to say *a few*, *a little* or *about*:
/// any of [`Words::a_few`] and [`Words::approximately`], then one
/// [`Words::a_little`] phrase. `About 2 cups flour` measures what `2 cups
/// flour` does (#839), as `ca. 200 g bloem` already did in Dutch.
fn a_few_or_a_little_at(lists: &Words, words: &[&str]) -> usize {
    let a_few = words
        .iter()
        .take_while(|word| lists.a_few.has(word) || lists.approximately.has(word))
        .count();
    a_few + phrase_at(&lists.a_little, &words[a_few..], End::Start)
}

/// **How many words open a line to say what is taken from the food the
/// amount after them counts**: the *juice of* in `Juice of 1 lemon`, or
/// *finely grated zest and juice of* (#839). The lemon is what is bought and
/// what the amount counts, so the line reads as `1 lemon` does.
///
/// The words are one of [`Words::taken_from`] at least, with describing
/// words, the words joining them and articles, ending in a word that joins
/// them to the amount, `of`, `de`, `d'` or `van`. The amount is in figures:
/// `juice of half a lemon` and `le jus d'un citron` are left as written,
/// since a scaled line could not say them again, and so is `lemon juice`. A
/// line offering a choice, `Juice of 1 lemon or 3 tbsp calamansi juice`, is
/// read as it always was.
fn taken_from_at(lists: &Words, words: &[&str]) -> usize {
    let allowed = |word: &str| {
        lists.taken_from.has(word)
            || lists.describing.has(word)
            || lists.describing_joins.has(word)
            || is_glue(lists, word)
    };
    (2..=words.len().min(LONGEST_FOOD_NAME))
        .find(|&at| {
            let opening = &words[..at];
            opening.iter().all(|word| allowed(word))
                && opening.iter().any(|word| lists.taken_from.has(word))
                && is_glue(lists, opening[at - 1])
                && words.get(at).is_some_and(|word| in_figures(word))
                && leading_amount(lists, &words[at..]).is_some()
        })
        .unwrap_or(0)
}

/// How many leading words read as one amount: a range if one opens the line,
/// and otherwise the longest run of up to three, so `1 1/2` beats `1`, or an
/// amount said in words, [`spoken_amount`].
fn amount_words(lists: &Words, words: &[&str]) -> Option<usize> {
    leading_amount(lists, words).map(|(taken, _)| taken)
}

/// What a number written as a word is worth, by [`Words::number_words`], its
/// accents kept: `très` is French for *very* and no Spanish *tres*. English,
/// French and Spanish share their words (`words::of`), and a number before
/// `de`, `of` or `van` is read as a name, so `dos de cabillaud` is no two.
fn number_worth(lists: &Words, word: &str) -> Option<f64> {
    let word = folded_keeping_accents(word);
    lists
        .number_words
        .iter()
        .find(|(listed, _)| folded_keeping_accents(listed) == word)
        .map(|(_, worth)| *worth)
}

/// Whether a word joins a number to what it is a part of, `de`, `of`, `van`
/// or `d'`: after one a number word names something, as in `dos de
/// cabillaud`.
pub fn names_a_part(word: &str) -> bool {
    matches!(folded(word).as_str(), "de" | "of" | "van" | "d")
}

/// Whether a word opens with a figure, a digit or a vulgar fraction, rather
/// than saying its number as a word.
fn in_figures(word: &str) -> bool {
    word.starts_with(|c: char| c.is_ascii_digit() || units::is_fraction_glyph(c))
}

/// **The amount the words open with**: how many words it takes, and the
/// amount in digits where the words do not already say it so (#839). The
/// Reading stores those digits, as it stores `1020` for `1,020` (#383), so
/// that what an amount is worth never needs the Language it was written in:
/// [`units::parse_amount`], the Shopping List and a phone's own sum read it
/// alike.
fn leading_amount(lists: &Words, words: &[&str]) -> Option<(usize, Option<String>)> {
    if let Some(taken) = range_words(lists, words) {
        // `deux à trois` is stored as `2 à 3`.
        let spoken = words[..taken]
            .iter()
            .any(|word| number_worth(lists, word).is_some());
        let digits = spoken.then(|| {
            words[..taken]
                .iter()
                .map(|word| number_worth(lists, word).map_or(word.to_string(), digits_of))
                .collect::<Vec<_>>()
                .join(" ")
        });
        return Some((taken, digits));
    }
    let written = (1..=words.len().min(3))
        .rev()
        .find(|&take| units::parse_amount(&words[..take].join(" ")).is_some());
    match spoken_amount(lists, words) {
        Some((taken, digits)) if written.is_none_or(|written| taken > written) => {
            Some((taken, Some(digits)))
        }
        _ => written.map(|taken| (taken, None)),
    }
}

/// **An amount said in words, or partly**, as its count of words and its
/// value in digits (#839): `deux`, `un demi`, `anderhalve`, `2 and 1/2`,
/// `2 and a half`, `one and a half`.
///
/// A number word is one of [`Words::number_words`]. A half or a quarter is
/// said with the [`Words::spoken_half`] and [`Words::spoken_quarter`] phrases
/// the timer reads, and a fraction is joined to a whole number by those
/// phrases' first word, `and`, `et`, `y` or `en`. A whole number written in
/// digits is no spoken amount on its own: it is the written one.
///
fn spoken_amount(lists: &Words, words: &[&str]) -> Option<(usize, String)> {
    let first = *words.first()?;
    let worth = |word: &str| number_worth(lists, word);
    let half = |word: &str| worth(word) == Some(0.5);
    let joins = |word: &str| {
        let word = folded(word);
        lists
            .spoken_half
            .iter()
            .chain(lists.spoken_quarter.iter())
            .any(|phrase| phrase.first() == Some(&word))
    };
    let (mut taken, whole, spoken) = match words.get(1) {
        // `un demi`, `een halve`: a one and then a half is a half.
        Some(second) if worth(first) == Some(1.0) && half(second) => (2, 0.5, true),
        _ => match worth(first) {
            Some(value) => (1, value, true),
            None if first.bytes().all(|b| b.is_ascii_digit()) => {
                (1, units::parse_amount(first)?, false)
            }
            None => return None,
        },
    };
    // `half and half`, `half & half`, `half om half`: a half said twice is
    // a name. So is a number before what it is a part of, `dos de cabillaud`.
    let said_again = half(words[taken - 1]) && words[taken..].iter().take(2).any(|word| half(word));
    let a_part = spoken && words.get(taken).is_some_and(|word| names_a_part(word));
    // A half with nothing after it halves nothing: `half, om half gehakt`,
    // once its aside is cut off.
    let alone = half(words[taken - 1]) && taken == words.len();
    if said_again || a_part || alone {
        return None;
    }
    let whole_text = if spoken {
        digits_of(whole)
    } else {
        first.to_string()
    };
    if whole.fract() == 0.0 {
        if let Some((length, part)) = spoken_part_at(lists, &words[taken..]) {
            taken += length;
            return Some((taken, digits_of(whole + part)));
        }
        // `2 and 1/2`: the fraction is kept as the cook wrote it.
        if words.get(taken).is_some_and(|word| joins(word))
            && let Some(fraction) = words.get(taken + 1)
            && !fraction.bytes().all(|b| b.is_ascii_digit())
            && units::parse_amount(fraction).is_some_and(|part| part > 0.0 && part < 1.0)
        {
            return Some((taken + 2, format!("{whole_text} {fraction}")));
        }
    }
    spoken.then_some((taken, whole_text))
}

/// What the cook says after a Unit that is still its amount's (#839).
enum SaidAfter {
    /// A half or a quarter, `et demie`, `y medio`, `and a half`.
    Part(f64),
    /// The grams after the kilograms, the `500` of `1 kg 500`, the French
    /// way of writing 1.5 kg, with or without its own `g`.
    Grams(f64),
}

impl SaidAfter {
    /// The whole amount before the Unit with this added, in the digits a
    /// Reading stores. The grams make a decimal, with a full stop, which
    /// [`units::parse_amount`] reads in any Language.
    fn added_to(&self, whole: f64) -> String {
        match self {
            SaidAfter::Part(part) => digits_of(whole + part),
            SaidAfter::Grams(grams) => {
                let kilograms = format!("{:.3}", whole + grams / 1000.0);
                kilograms
                    .trim_end_matches('0')
                    .trim_end_matches('.')
                    .to_string()
            }
        }
    }
}

/// [`SaidAfter`] at the start of `after`, which follows the Unit `unit`, and
/// how many words it takes. Grams follow only a kilogram, and only as a
/// number of three digits standing alone, or before a gram: `1 kg 5` may be
/// the spoken *un kilo cinq*, and is left as written.
fn said_after_the_unit(lists: &Words, unit: &[&str], after: &[&str]) -> Option<(SaidAfter, usize)> {
    if let Some((taken, part)) = spoken_part_at(lists, after) {
        return Some((SaidAfter::Part(part), taken));
    }
    let kilograms = lists
        .unit(&unit.join(" "))
        .is_some_and(|unit| unit.id == "kilogram");
    let grams = after.first()?;
    if !kilograms || grams.len() != 3 || !grams.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let gram_word = after
        .get(1)
        .is_some_and(|word| lists.unit(word).is_some_and(|unit| unit.id == "gram"));
    Some((
        SaidAfter::Grams(grams.parse().ok()?),
        1 + usize::from(gram_word),
    ))
}

/// A spoken half or quarter the words open with, `and a half` or `et
/// demie`, as its count of words and what it adds.
fn spoken_part_at(lists: &Words, words: &[&str]) -> Option<(usize, f64)> {
    let halves = lists.spoken_half.iter().map(|phrase| (phrase, 0.5));
    let quarters = lists.spoken_quarter.iter().map(|phrase| (phrase, 0.25));
    halves.chain(quarters).find_map(|(phrase, part)| {
        let spells = phrase.len() <= words.len()
            && phrase
                .iter()
                .zip(words)
                .all(|(expected, word)| *expected == folded(word));
        spells.then_some((phrase.len(), part))
    })
}

/// An amount in the digits [`units::parse_amount`] reads, its half or
/// quarter as a fraction: `2`, `1/2`, `1 1/2`, `2 1/4`.
fn digits_of(value: f64) -> String {
    let whole = value.trunc();
    let part = match value - whole {
        part if part.abs() < 1e-9 => None,
        part if (part - 0.5).abs() < 1e-9 => Some("1/2"),
        part if (part - 0.25).abs() < 1e-9 => Some("1/4"),
        part if (part - 0.75).abs() < 1e-9 => Some("3/4"),
        _ => return units::as_decimal(value),
    };
    match (whole, part) {
        (_, None) => format!("{whole}"),
        (0.0, Some(part)) => part.to_string(),
        (_, Some(part)) => format!("{whole} {part}"),
    }
}

/// The most words a range takes: an amount of up to three either side of
/// the word that joins them, `1 1/2 to 2 1/2`.
const LONGEST_RANGE: usize = 7;

/// **How many leading words are a range**, `2-3` or `1 1/2 to 2` (#167).
///
/// Both ends must be amounts [`units::parse_amount`] reads, joined by a
/// hyphen, a dash or one of the [`Words::amount_ranges`], with nothing between
/// them. `4 g or 1 tsp` is therefore two measures and no range, and `1-inch`
/// is a number measuring a word.
///
/// The range is kept as written. `parse_amount` answers nothing to it, so it
/// is never added up on a shopping list (ADR 0016), and the line beneath it
/// scales and converts both ends (ADR 0060). What follows it is read as it is
/// after any other amount, so `2-3 basil leaves` names basil leaves.
fn range_words(lists: &Words, words: &[&str]) -> Option<usize> {
    (1..=words.len().min(LONGEST_RANGE)).rev().find(|&take| {
        let words = &words[..take];
        let joined = words
            .iter()
            .position(|word| lists.amount_ranges.has(word) && !word.ends_with('.'))
            .map(|at| (words[..at].join(" "), words[at + 1..].join(" ")));
        let dashed = || {
            let text = words.join(" ");
            let (low, high) = text.split_once(['-', '\u{2013}', '\u{2014}'])?;
            Some((low.to_string(), high.to_string()))
        };
        // An end said as a word, `deux à trois`, is an end too (#839).
        let reads = |end: &str| {
            units::parse_amount(end).is_some()
                || (!end.contains(' ') && number_worth(lists, end).is_some())
        };
        joined
            .or_else(dashed)
            .is_some_and(|(low, high)| reads(&low) && reads(&high))
    })
}

/// Stand a slash that comes before a number apart as its own word, so
/// `400 g/0.9 lb` is the Unit `g` and a restated measure [`restated`] can see.
/// A slash with a digit on both sides is a fraction, `1/2`, and one before a
/// word joins two Foods, `salt/pepper`: both are left exactly as written.
fn slashes_apart(head: &str) -> String {
    let mut out = String::with_capacity(head.len() + 4);
    for (at, character) in head.char_indices() {
        let before = head[..at].trim_end().chars().next_back();
        let after = head[at + character.len_utf8()..]
            .trim_start()
            .chars()
            .next();
        let measure_follows =
            after.is_some_and(|c| c.is_ascii_digit() || units::is_fraction_glyph(c));
        if character == '/' && measure_follows && !before.is_some_and(|c| c.is_ascii_digit()) {
            out.push_str(" / ");
        } else {
            out.push(character);
        }
    }
    out
}

/// **Whether the words offer a choice of two things to buy**, `butter or oil`
/// (#148). Such a line names no Food at any length. Taking the first
/// alternative is wrong more often than right, because the two usually share
/// their last word. `soft or silken tofu` is not a Food called *soft*. And
/// the whole of it, `butter or oil`, is a Food nothing will ever match.
///
/// Something has to follow the word, since a choice needs a second option.
/// It may open the words, as in `4 g or 1 rounded tsp instant yeast`, where
/// the choice is between two measures. An `or` straight after an elided
/// article is French for gold, so `poudre d'or` is one Food. `and/or` and its
/// French and Spanish forms offer the same choice.
fn offers_a_choice(lists: &Words, words: &[&str]) -> bool {
    (0..words.len().saturating_sub(1)).any(|at| {
        // `2 u hojas` is two units of leaves, and offers nothing.
        !(at == 0 && lists.choices_before_o.has(words[0])) && joins_a_choice(lists, words, at)
    })
}

/// [`is_a_choice`], but for the gold of `poudre d'or`, which an elided word
/// before it says it is.
fn joins_a_choice(lists: &Words, words: &[&str], at: usize) -> bool {
    is_a_choice(lists, words, at)
        && !at.checked_sub(1).is_some_and(|before| {
            let word = words[before].to_lowercase().replace('\u{2019}', "'");
            lists.elisions.has(&word)
        })
}

/// Whether the word at `at` is one of [`Words::choices`]. One that is also in
/// [`Words::choices_before_o`], Spanish *u*, is only before an *o* sound:
/// *albahaca u orégano*, *8 u 11*. With a full stop on it such a letter is no *or*:
/// *2 u. ostras* is two of them (#725).
fn is_a_choice(lists: &Words, words: &[&str], at: usize) -> bool {
    let word = words[at];
    if !lists.choices.has(word) {
        return false;
    }
    if !lists.choices_before_o.has(word) {
        return true;
    }
    let before_o = words
        .get(at + 1)
        .is_some_and(|next| units::opens_with_an_o(&folded(next)));
    before_o && !word.ends_with('.')
}

/// How many words at the start of `words` are a Unit, looking at no more than
/// `longest` of them: the longest window the closed set recognises, and
/// failing that one word from the [`Words::open_units`]. Nothing is a Unit at 0.
///
/// A lone `t`, `T`, `c` or `#` is a Unit only after an amount (#208, #326).
/// With none before it a single letter opens a name, `T bone steak`. A lone
/// `c` before one of the [`Words::spoon_after_c`] is a French spoon this
/// reader has no name for, `c. à dessert`, and never a cup.
fn unit_at(lists: &Words, words: &[&str], longest: usize, after_an_amount: bool) -> usize {
    (1..=longest.min(3))
        .rev()
        .find(|&take| {
            let written = words[..take].join(" ");
            let french_spoon = units::lone_cup(&written)
                && words
                    .get(take)
                    .is_some_and(|next| lists.spoon_after_c.has(next));
            let known = lists.unit(&written).is_some()
                && (after_an_amount || !units::lone_letter(&written))
                && !french_spoon;
            // `1 pot roast` is one pot roast, not a pot of roast (#781).
            let open = take == 1
                && lists.open_units.has(words[0])
                && !opens_with_one_of(&lists.container_foods, words);
            known || open
        })
        .unwrap_or(0)
}

/// The words with any [`Words::praise`] word at their start dropped, and the glue
/// and sizes around it: `good big pinch of salt` is `pinch of salt`.
fn without_praise<'a>(lists: &Words, mut words: &'a [&'a str]) -> &'a [&'a str] {
    loop {
        words = strip_glue(lists, words);
        match words.first() {
            Some(word) if lists.praise.has(word) => words = &words[1..],
            _ => return words,
        }
    }
}

/// Glue and size words sit wherever they like — before the Unit as much as
/// after it — and belong to neither the Unit nor the Food. Stripped on both
/// sides of the Unit so `a pinch of salt` reads exactly as `pinch of salt`
/// does, which is the whole point: an article is not a measurement.
fn strip_glue<'a>(lists: &Words, mut words: &'a [&'a str]) -> &'a [&'a str] {
    while !opens_a_fixed_name(lists, words)
        && words.first().is_some_and(|word| is_glue(lists, word))
    {
        words = &words[1..];
    }
    words
}

/// The line with a comma before the first of [`Words::asides`] it holds, and
/// in Dutch without the `+/-` that says *about* before an amount.
fn with_asides_cut(lists: &Words, line: &str) -> String {
    let line = if lists.is_dutch() {
        line.trim_start_matches(|c: char| "+/-±~".contains(c) || c.is_whitespace())
    } else {
        line
    };
    // Lowered by ASCII alone, so a place in it is a place in the line. A
    // phrase may end in a full stop, `van ca. 275 g`.
    let lowered = line.to_ascii_lowercase();
    let aside = lists
        .asides
        .iter()
        .flat_map(|phrase| {
            let phrase = format!(" {}", phrase.join(" "));
            [format!("{phrase} "), format!("{phrase}. ")]
        })
        .filter_map(|phrase| lowered.find(&phrase))
        .min();
    match aside {
        Some(at) => format!("{},{}", &line[..at], &line[at..]),
        None => line.to_string(),
    }
}

/// The text as `language` reads its numbers, its thousands separators taken
/// out: a comma in English (#383, #397), and a full stop or a space in any
/// other Language Kamosu knows (#839). A Language nobody knows reads the text
/// as written, since nothing says which mark is which.
///
/// **So `1.250 kg` is 1250 kg in a French recipe and 1.25 kg in an English
/// one.** French, Spanish and Dutch write a decimal comma, and a full stop
/// before three digits is their thousands separator, as in `1.000 g`. A cook
/// who wrote a decimal point there anyway gets a Reading a thousand times
/// too big, which the figure beneath the line shows at once, and corrects
/// it by hand. Reading it the other way would get every `1.000 g` wrong.
///
/// An amount a person typed into a correction is read the same way, so
/// `1,500` g in an English recipe is kept as 1500 and not 1.5 (#849). A
/// decimal comma stays, as every Reading keeps one.
pub fn with_thousands_read(text: &str, language: &str) -> String {
    match language {
        "en" => without_thousands_commas(text),
        crate::language::UNKNOWN => text.to_string(),
        _ => without_thousands_marks(text, None),
    }
}

/// [`with_thousands_read`] for a whole Ingredient Line, where a space is a
/// thousands separator too outside English: `1 000 g`. Not before a
/// container: there `2 400 g boîtes` counts two tins of 400 g, and the space
/// parts the count from the size (#353, #839). A count before a pack size
/// with no container's word, `6 125 g yaourts`, reads as 6125 g: the words
/// cannot tell it from 6 125 g of flour, and the figure beneath the line
/// shows a cook which it took.
fn with_line_thousands_read(lists: &Words, line: &str, language: &str) -> String {
    match language {
        "en" | crate::language::UNKNOWN => with_thousands_read(line, language),
        _ => without_thousands_marks(line, Some(lists)),
    }
}

/// **A line outside English with its thousands separators taken out**, so
/// `1.000 g` and `1 000 g` are read as `1000 g` (#839). A separator is a full
/// stop or a space, the narrow and the unbreakable included, between a
/// number of one to three digits and exactly three more. A number that is a
/// lone 0, `0.250`, has a decimal point. In English a space parts two
/// numbers, as in `2 400g tins`, and is left alone there.
fn without_thousands_marks(line: &str, spaces_before_no_container: Option<&Words>) -> String {
    let characters: Vec<char> = line.chars().collect();
    let digit = |at: usize| characters.get(at).is_some_and(char::is_ascii_digit);
    let is_space = |c: char| matches!(c, ' ' | '\u{a0}' | '\u{202f}');
    let is_mark = |c: char| c == '.' || (spaces_before_no_container.is_some() && is_space(c));
    // Whether a container's word follows the measure the number opens, a
    // Unit between them, as in `400 g boîtes`.
    let before_a_container = |from: usize| {
        let Some(lists) = spaces_before_no_container else {
            return false;
        };
        let rest: String = characters[from..].iter().collect();
        let rest = rest.trim_start_matches(|c: char| c.is_ascii_digit());
        let words: Vec<&str> = rest.split_whitespace().collect();
        let past_the_unit =
            usize::from(words.first().is_some_and(|word| lists.unit(word).is_some()));
        starts_with_a_container(lists, &words[past_the_unit.min(words.len())..])
    };
    let mut kept = String::with_capacity(line.len());
    let mut at = 0;
    while at < characters.len() {
        let opens_a_number = digit(at)
            && !at
                .checked_sub(1)
                .is_some_and(|before| digit(before) || matches!(characters[before], '.' | ','));
        if !opens_a_number {
            kept.push(characters[at]);
            at += 1;
            continue;
        }
        let mut end = at;
        while digit(end) {
            end += 1;
        }
        kept.extend(&characters[at..end]);
        let lone_zero = end - at == 1 && characters[at] == '0';
        if end - at <= 3 && !lone_zero {
            // One mark throughout, `1.000.000` or `1 000 000`.
            let mark = characters.get(end).copied().filter(|c| is_mark(*c));
            while let Some(mark) = mark
                && characters.get(end) == Some(&mark)
                && (1..=3).all(|ahead| digit(end + ahead))
                && !digit(end + 4)
                && !(is_space(mark) && before_a_container(end + 1))
            {
                kept.extend(&characters[end + 1..end + 4]);
                end += 4;
            }
        }
        at = end;
    }
    kept
}

/// **An English line with its thousands separators taken out**, so `1,020 g`
/// is read as `1020 g` and every later step reads the right number (#383). A
/// comma is one when a digit stands before it and exactly three digits after
/// it. `1,5` and `1,0200` keep theirs, which is a decimal comma even in
/// English, as a European writing English uses one.
fn without_thousands_commas(line: &str) -> String {
    let bytes = line.as_bytes();
    let digit = |at: usize| bytes.get(at).is_some_and(u8::is_ascii_digit);
    let mut kept = String::with_capacity(line.len());
    let mut from = 0;
    for (at, _) in line.match_indices(',') {
        // `0,250` is a decimal comma: no number has a thousands separator
        // after a lone 0 (#839).
        let lone_zero = at > 0 && bytes[at - 1] == b'0' && (at < 2 || !digit(at - 2));
        let separates = at > 0
            && digit(at - 1)
            && !lone_zero
            && (1..=3).all(|ahead| digit(at + ahead))
            && !digit(at + 4);
        if separates {
            kept.push_str(&line[from..at]);
            from = at + 1;
        }
    }
    kept.push_str(&line[from..]);
    kept
}

/// The line cut at each comma that ends a clause. **A comma with a digit on
/// both sides ends nothing**: it is the decimal comma French and Spanish write
/// `1,2` with, and [`units::parse_amount`] reads it as part of the amount
/// (#180). Every other comma is a clause's end, so `salt, 2 pinches` still
/// cuts. An English thousands separator, `1,500 g`, never reaches here:
/// [`read_line`] takes it out of an English line first (#383).
fn split_clauses(line: &str) -> Vec<&str> {
    let digit = |at: Option<usize>| {
        at.and_then(|at| line.as_bytes().get(at))
            .is_some_and(u8::is_ascii_digit)
    };
    let mut pieces = Vec::new();
    let mut from = 0;
    for (at, _) in line.match_indices(',') {
        if !(digit(at.checked_sub(1)) && digit(Some(at + 1))) {
            pieces.push(&line[from..at]);
            from = at + 1;
        }
    }
    pieces.push(&line[from..]);
    pieces
}

/// Anything in brackets is what the cook said *about* this line — what it
/// weighed in the shop, whether to skip it. It is part of the written line
/// and never part of the Reading. What follows a comma is the same kind of
/// thing, and [`read_line`] drops it once it has found the Food.
fn without_brackets(line: &str) -> String {
    let mut kept = String::with_capacity(line.len());
    let mut depth = 0i32;
    for character in line.chars() {
        match character {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1).max(0),
            _ if depth == 0 => kept.push(character),
            _ => {}
        }
    }
    kept
}

/// Whether the line holds no amount outside its brackets, so that a measure in
/// them is the line's own, `Pasta no. 1 (1 lb)` (#839, #916).
pub(crate) fn measures_nothing_outside_brackets(line: &str, language: &str) -> bool {
    read_line(&without_brackets(line), language).is_none_or(|reading| reading.amount.is_none())
}

/// Put a space after an elided article so it is a word the lists can see.
/// [`rejoin`] takes it back out again.
///
/// **The word itself is never rewritten**, only cut. A cook writing `Za’tar`
/// with a typographic apostrophe gets a Food named `Za’tar`: the two
/// apostrophes are one character for the purpose of spotting `d'`, and are
/// still two characters in what gets stored, because a Reading lays over a
/// line and never edits it (ADR 0002).
fn split_elisions(lists: &Words, head: &str) -> String {
    let mut out = String::with_capacity(head.len() + 8);
    for word in head.split_whitespace() {
        let lowered = word.to_lowercase().replace('\u{2019}', "'");
        // Cut by characters and never by bytes: `’` is three bytes where `'`
        // is one, so a byte offset taken from the folded copy would land
        // inside the apostrophe of the original and panic.
        let cut = lists
            .elisions
            .iter()
            .find(|elision| lowered.starts_with(elision))
            .map(|elision| elision.chars().count())
            .and_then(|chars| word.char_indices().nth(chars).map(|(at, _)| at));
        match cut {
            Some(at) => {
                let (article, remainder) = word.split_at(at);
                out.push_str(article);
                out.push(' ');
                out.push_str(remainder);
            }
            None => match half_against_its_unit(lists, word) {
                // `demi-litre` is a half and a litre (#839).
                Some((half, unit)) => {
                    out.push_str(half);
                    out.push(' ');
                    out.push_str(unit);
                }
                None => out.push_str(word),
            },
        }
        out.push(' ');
    }
    out
}

/// A word that is one of [`Words::half_hyphened`] joined to a Unit by a
/// hyphen, as its two halves: `demi` and `litre` of `demi-litre`. A half
/// joined to anything else is a name, `demi-sel`.
fn half_against_its_unit<'a>(lists: &Words, word: &'a str) -> Option<(&'a str, &'a str)> {
    let (half, unit) = word.split_once('-')?;
    let is_half = lists
        .half_hyphened
        .iter()
        .any(|phrase| phrase.len() == 1 && phrase[0] == folded(half));
    let is_unit = lists.unit(unit).is_some() || lists.open_units.has(unit);
    (is_half && is_unit).then_some((half, unit))
}

/// **A Food is one thing to buy, and a sentence is not one.** Past this many
/// words Kamosu is looking at prose, not at a food — the real corpus keeps
/// whole cooking steps and a Q-and-A about substituting wine inside ingredient
/// entries, and a Food named after one of those is a Food nothing will ever
/// match.
///
/// Six is where the corpus separates: *Kosher salt and freshly ground black
/// pepper* is six words and a real thing to buy. Nearly everything longer in
/// 863 real lines is a paragraph. The exceptions are not prose, and none is a
/// Food either. A choice between two things, `1 tsp. Diamond Crystal or ½ tsp.
/// Morton kosher salt`, never gets this far, because [`offers_a_choice`]
/// refuses it at any length. An aside with no comma before it, `Thick
/// bellota steak burgers from the market`, is left unread by this limit on
/// purpose, because the words alone cannot tell the aside from the name
/// (#148).
///
/// **The `de` of a French or Spanish name is not counted.** Those languages
/// write a food as two nouns joined by `de`, `lait de coco` or `huile
/// d'olive`, where English writes two words, `coconut milk`. So `lait de coco
/// non sucré en conserve` is the six words of `canned unsweetened coconut
/// milk`, and not a sentence (#353). Only the name's second word is that
/// `de`: the one in `On pourrait presque faire de l'ASMR !` still counts. A
/// sentence of seven words that opens the same way, `Assez de sel pour
/// relever le goût`, now reads as a Food: the words cannot tell it apart.
///
/// Behind an amount and its Unit a name may run to [`LONGEST_MEASURED_NAME`].
const LONGEST_FOOD_NAME: usize = 6;

/// **How long a name may be behind an amount and its Unit**, where the words
/// are one run of names (#700). `30 g Sui Mi Ya Cai preserved mustard greens`
/// is seven words and all of them the name. A measure says something to buy
/// follows, and [`is_one_run_of_names`] says where the cook went on to speak
/// of it: of the real lines this long behind a measure, every other one holds
/// a word that joins, as in `fresh cilantro leaves torn into little pieces`.
const LONGEST_MEASURED_NAME: usize = 8;

/// Whether nothing among the words opens an aside or a sentence: no word that
/// joins, none of [`Words::not_in_a_long_name`], no number, no mark standing alone,
/// and no word ending as a sentence or a heading does. The `de` that makes
/// one name of two nouns is no such word (#353).
fn is_one_run_of_names(lists: &Words, words: &[&str], joins_two_nouns: bool) -> bool {
    words.iter().enumerate().all(|(at, word)| {
        let joins = only_joins(lists, word) && !(at == 1 && joins_two_nouns);
        !joins
            && !lists.not_in_a_long_name.has(word)
            && !word.ends_with(['.', '!', '?', ':', ';'])
            && !word.contains(char::is_numeric)
            && word.contains(char::is_alphabetic)
    })
}

/// The Food's name, put back together: elisions re-glued to their own word,
/// nothing left if what remains is punctuation, and nothing left if what
/// remains is prose. Refusing to name a Food is ADR 0002's "shown whole rather
/// than guessed at" — the line still reads exactly as written.
fn rejoin(lists: &Words, words: &[&str], has_amount_and_unit: bool) -> Option<String> {
    use unicode_normalization::char::is_combining_mark;
    let joins_two_nouns = words.get(1).is_some_and(|word| {
        let elided = word.ends_with(['\'', '\u{2019}']);
        folded(word) == if elided { "d" } else { "de" }
    });
    let counted = words.len() - usize::from(joins_two_nouns);
    let a_long_name = has_amount_and_unit
        && counted <= LONGEST_MEASURED_NAME
        && is_one_run_of_names(lists, words, joins_two_nouns);
    if counted > LONGEST_FOOD_NAME && !a_long_name {
        return None;
    }
    let name = words
        .join(" ")
        .replace("' ", "'")
        .replace("\u{2019} ", "\u{2019}")
        .trim()
        .trim_start_matches(|c: char| !c.is_alphanumeric())
        // An accent no single character holds is still standing apart here,
        // and belongs to the letter before it, not to the punctuation (#230).
        .trim_end_matches(|c: char| !c.is_alphanumeric() && !is_combining_mark(c))
        .to_string();
    (!name.is_empty() && name.chars().any(char::is_alphanumeric)).then_some(name)
}

/// One amount written inside a Step's text: `1 lb.` in *Place 1 lb. ground
/// chicken in the center* (#150).
///
/// `start..end` is where the amount and its Unit sit in the Step's text, in
/// bytes, so the addition can be placed straight after them. `food` is what
/// the words after the Unit name, glue stripped — what joins this amount to an
/// Ingredient Line, the same way a Step's `uses` is joined.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepAmount {
    pub start: usize,
    pub end: usize,
    pub amount: String,
    pub unit: String,
    pub food: Option<String>,
    /// The same amount said again in brackets in the other system, which
    /// `start..end` takes in (#698).
    pub restated: Option<units::Restated>,
    /// One piece's share, *each weighing about 280g*, which converts and
    /// never scales (#698): see [`Words::step_each`].
    pub each: bool,
}

impl StepAmount {
    /// The amount and Unit exactly as the Step wrote them.
    pub fn written<'a>(&self, text: &'a str) -> &'a str {
        &text[self.start..self.end]
    }
}

/// **Every amount a Step writes that Kamosu can convert**, in the order
/// written (#150).
///
/// The split is [`read_line`]'s, run at every number in a sentence rather than
/// once at the start of a line: the amount is what [`units::parse_amount`]
/// reads, the Unit is what [`units::recognise`] knows. No second list of Units.
///
/// **Only the closed set counts.** An Ingredient Line may carry *2 cloves* or
/// a bare *2 eggs*, because the line is an amount of something by definition.
/// A sentence is not: *2 minutes*, *step 3* and *28–35 minutes* are numbers
/// too, and the one test that tells an amount from any other number in prose
/// is a Unit Kamosu can convert standing right after it. A range, `1–1½
/// cups` or `1 to 2 tbsp`, is one amount from its low end, as on an
/// Ingredient Line, so both ends scale (#841).
///
/// `language` is the Branch's Language, as for [`read_line`]: in English
/// `1,020 g` is a thousand and twenty grams (#397). Only the amount is read
/// without the comma. The Step's text, and every place in it, is as written.
pub fn amounts_in_step(text: &str, language: &str) -> Vec<StepAmount> {
    let lists = words::of(language);
    let words = words_with_places(text);
    let mut found = Vec::new();
    let mut index = 0;
    while index < words.len() {
        match amount_at(lists, text, &words, index, language) {
            Some((amount, taken)) => {
                index += taken;
                found.push(amount);
            }
            None => index += 1,
        }
    }
    found
}

/// **[`amounts_in_step`], each in two parts taken as one** (#872): `1 lb 8 oz
/// ground beef` is 1.5 `lb` of ground beef, as [`read_line`] reads it. For
/// matching a Step's amount to an Ingredient Line's; what a Step shows beside
/// its text still stands after each part.
pub fn whole_amounts_in_step(text: &str, language: &str) -> Vec<StepAmount> {
    let lists = words::of(language);
    let mut whole: Vec<StepAmount> = Vec::new();
    for mut amount in amounts_in_step(text, language) {
        if whole.last().is_some_and(|last| amount.start < last.end) {
            continue;
        }
        if let Some(unit) = lists.unit(&amount.unit)
            && let Some(first) = units::parse_amount(&amount.amount)
            && let Some(added) = units::all_added_on(&text[amount.end..], language, unit)
        {
            amount.end += added.end;
            amount.amount = units::whole_written(first, added.base, unit);
            amount.food = food_after(lists, &text[amount.end..]);
        }
        whole.push(amount);
    }
    whole
}

/// Each whitespace-separated word of `text`, with where it starts and ends.
fn words_with_places(text: &str) -> Vec<(usize, usize)> {
    let mut words = Vec::new();
    let mut start = None;
    for (at, character) in text.char_indices() {
        match (character.is_whitespace(), start) {
            (true, Some(from)) => {
                words.push((from, at));
                start = None;
            }
            (false, None) => start = Some(at),
            _ => {}
        }
    }
    if let Some(from) = start {
        words.push((from, text.len()));
    }
    words
}

/// The amount starting at word `index`, and how many words it took.
fn amount_at(
    lists: &Words,
    text: &str,
    words: &[(usize, usize)],
    index: usize,
    language: &str,
) -> Option<(StepAmount, usize)> {
    let word = |at: usize| words.get(at).map(|(from, to)| &text[*from..*to]);
    // An opening bracket belongs to the sentence, not to the amount:
    // `(½ cup)` is an amount of half a cup.
    let first = word(index)?;
    let opened = first.len() - first.trim_start_matches(['(', '[']).len();

    // The amount: a range before anything else, then `1 and 1/2`, then `1
    // 1/2` before `1`, as on an Ingredient Line, and `680g` with its Unit
    // written against it (#698). The first one a Unit follows is the amount.
    let start = words[index].0 + opened;
    spelt_amount(lists, text, words, index, opened, language)
        .into_iter()
        .chain(figure_amount(lists, text, words, index, opened, language))
        .find_map(|read| amount_with_unit(lists, text, words, index, start, read, language))
}

/// One reading of the amount at a word of a Step: the amount as Kamosu
/// stores it, how many words it takes, and where its Unit sits when it is
/// written against the last of them, `680g` or `1-2tbsp`.
struct AmountRead {
    amount: String,
    words: usize,
    glued: Option<(usize, usize)>,
}

/// The Unit of the closed set written against the end of the figures
/// `text[from..to]` hold, `g` of `680g`, as where it starts and ends, and
/// the figures before it. Nothing where no Unit is written against them.
fn unit_against<'t>(
    lists: &Words,
    text: &'t str,
    from: usize,
    to: usize,
    last_word_from: usize,
) -> Option<(&'t str, (usize, usize))> {
    // The Unit is against the last word's figures, so `to 2tbsp` of a
    // range is looked for in `2tbsp` (#841).
    let last = &text[last_word_from..to];
    let (cut, _) = last.char_indices().find(|(_, c)| c.is_alphabetic())?;
    if cut == 0 {
        return None;
    }
    let unit_start = last_word_from + cut;
    let unit_end = unit_start
        + text[unit_start..to]
            .trim_end_matches(|c: char| !c.is_alphanumeric() && c != '.')
            .len();
    let unit = &text[unit_start..unit_end];
    // `180C` is an oven and `2t` too short to trust in a sentence.
    if units::lone_letter(unit) {
        return None;
    }
    lists.unit(unit)?;
    Some((&text[from..unit_start], (unit_start, unit_end)))
}

/// **An amount a Step spells out over several words** (#841): a range,
/// `1 to 2`, `2 or 3`, `1 - 2` or `1-2`, joined by a hyphen, a dash or one
/// of the Language's [`Words::amount_ranges`], as [`range_words`] reads it
/// on an Ingredient Line, and a whole number joined to a fraction, `1 and
/// 1/2`, as [`spoken_amount`] reads it. Each opens with a figure: a Step's
/// number said as a word is read nowhere.
///
/// A range's low end must be no higher than its high end, so `1-1/2` is the
/// mixed number it is.
fn spelt_amount(
    lists: &Words,
    text: &str,
    words: &[(usize, usize)],
    index: usize,
    opened: usize,
    language: &str,
) -> Vec<AmountRead> {
    let from = words[index].0 + opened;
    let opening: Vec<&str> = words[index..words.len().min(index + LONGEST_RANGE)]
        .iter()
        .map(|(start, end)| &text[(*start).max(from)..*end])
        .collect();
    if !opening.first().is_some_and(|word| in_figures(word)) {
        return Vec::new();
    }
    let a_range = |figures: &str| {
        let read = with_thousands_read(figures, language);
        units::parse_range_in(language, &read).map(|_| read)
    };
    let mut found = Vec::new();
    for take in (1..=opening.len()).rev() {
        let to = words[index + take - 1].1;
        let range = range_words(lists, &opening[..take]) == Some(take);
        if let Some(read) = range.then(|| a_range(&text[from..to])).flatten() {
            found.push(AmountRead {
                amount: read,
                words: take,
                glued: None,
            });
        } else if let Some((figures, glued)) =
            unit_against(lists, text, from, to, words[index + take - 1].0)
            && let Some(read) = a_range(figures)
        {
            found.push(AmountRead {
                amount: read,
                words: take,
                glued: Some(glued),
            });
        }
    }
    if let Some((taken, digits)) = spoken_amount(lists, &opening)
        && taken > 1
        && units::parse_amount(&digits).is_some()
    {
        found.push(AmountRead {
            amount: digits,
            words: taken,
            glued: None,
        });
    }
    found
}

/// **The amount a Step writes in one or two words**: `1 1/2` before `1`, as
/// on an Ingredient Line, and `680g` with its Unit written against it
/// (#698).
fn figure_amount(
    lists: &Words,
    text: &str,
    words: &[(usize, usize)],
    index: usize,
    opened: usize,
    language: &str,
) -> Option<AmountRead> {
    [2, 1].into_iter().find_map(|take| {
        let last = index + take - 1;
        let from = words[index].0 + opened;
        let to = words.get(last)?.1;
        let candidate = &text[from..to];
        let read = with_thousands_read(candidate, language);
        if units::parse_amount(&read).is_some() {
            return Some(AmountRead {
                amount: read,
                words: take,
                glued: None,
            });
        }
        let (figures, glued) = unit_against(lists, text, from, to, words[last].0)?;
        let figure = with_thousands_read(figures, language);
        units::parse_amount(&figure)?;
        Some(AmountRead {
            amount: figure,
            words: take,
            glued: Some(glued),
        })
    })
}

/// The amount `read` found at word `index` of a Step with the Unit that
/// follows it, or nothing where no Unit of the closed set does.
fn amount_with_unit(
    lists: &Words,
    text: &str,
    words: &[(usize, usize)],
    index: usize,
    start: usize,
    read: AmountRead,
    language: &str,
) -> Option<(StepAmount, usize)> {
    let AmountRead {
        amount,
        words: amount_words,
        glued,
    } = read;

    // The Unit: the longest window the closed set recognises, `c. à s.` being
    // three words. Only its last word can carry the sentence's punctuation.
    let unit_from = index + amount_words;
    let (unit_start, unit_end, unit_words) = match glued {
        Some((start, end)) => (start, end, 0),
        None => {
            let (unit_end, unit_words) = (1..=3).rev().find_map(|take| {
                let last = unit_from + take - 1;
                let (from, to) = (words.get(unit_from)?.0, words.get(last)?.1);
                let end = from
                    + text[from..to]
                        .trim_end_matches(|c: char| !c.is_alphanumeric() && c != '.')
                        .len();
                let unit = &text[from..end];
                // `180 C` in a sentence is an oven, never cups (#326).
                if units::lone_cup(unit) {
                    return None;
                }
                lists.unit(unit).map(|_| (end, take))
            })?;
            (words[unit_from].0, unit_end, unit_words)
        }
    };
    let unit_said_end = full_stop_left_out(text, unit_start, unit_end);
    let unit = text[unit_start..unit_said_end].to_string();

    // A bracket straight after that says the amount again in the other
    // system, `680g (about 5 1/3 cups)`, is part of what is written, so the
    // conversion goes after it rather than inside it (#698).
    let restated = lists.unit(&unit).and_then(|source| {
        units::restated_after(&text[unit_said_end..], language, &amount, source, true)
    });
    let end = unit_said_end + restated.as_ref().map_or(0, |restated| restated.end);

    let mut after = unit_from + unit_words;
    while words.get(after).is_some_and(|(from, _)| *from < end) {
        after += 1;
    }
    let food = food_after(lists, &text[end..]);
    let each = one_pieces_share(lists, text, start, end);
    Some((
        StepAmount {
            start,
            end,
            amount,
            unit,
            food,
            restated,
            each,
        },
        after - index,
    ))
}

/// Whether the amount at `start..end` is one piece's share: a
/// [`Words::step_each`] word before it in its clause, or after it as the
/// code below says, or a [`Words::step_per`] word after it, and not one that
/// counts times, *each time* (#698, #841).
fn one_pieces_share(lists: &Words, text: &str, start: usize, end: usize) -> bool {
    let (from, to) = clause_around(text, start, end);
    let words = |part: &str| -> Vec<String> {
        part.split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .map(units::fold_loosely)
            .collect()
    };
    let before = words(&text[from..start]);
    let after = words(&text[end..to]);
    let each_at = |words: &[String], at: usize| {
        words.get(at).is_some_and(|word| lists.step_each.has(word))
            && !words
                .get(at + 1)
                .is_some_and(|next| lists.step_each_time.has(next))
    };
    // After the amount, a share is said with `per`, never `por el tamiz` nor
    // `por 10 minutos` (#841).
    let per_at = |words: &[String], at: usize| {
        words.get(at).is_some_and(|word| lists.step_per.has(word))
            && words.get(at + 1).is_some_and(|next| {
                !lists.step_per_not.has(next) && !next.starts_with(|c: char| c.is_ascii_digit())
            })
    };
    // Or with `each` straight after the amount, `280g each`, or after a word
    // that gives it to each piece, `for each cookie`, `into each mould` (#841),
    // and never `each of`: *1 tsp each of salt and pepper* is a teaspoon of
    // each, and scales. Nor before a number, `cada 5 minutos`.
    let after_each_at = |at: usize| {
        each_at(&after, at)
            && (at == 0
                || at
                    .checked_sub(1)
                    .is_some_and(|given| lists.step_each_given.has(&after[given])))
            && !after
                .get(at + 1)
                .is_some_and(|next| next == "of" || next.starts_with(|c: char| c.is_ascii_digit()))
    };
    (0..before.len()).any(|at| each_at(&before, at))
        || (0..after.len()).any(|at| after_each_at(at) || per_at(&after, at))
}

/// Where the clause of `text` that `start..end` sits in begins and ends: back to the mark before
/// it and on to the mark after it, a comma, a semicolon, a colon or the full
/// stop that ends a sentence. A dot between two digits, or after an
/// abbreviation with the sentence going on, `approx. 280g`, ends nothing.
fn clause_around(text: &str, start: usize, end: usize) -> (usize, usize) {
    let ends_a_clause = |at: usize, c: char| {
        matches!(c, ',' | ';' | ':' | '!' | '?')
            || (c == '.'
                && !text[at + 1..]
                    .trim_start()
                    .chars()
                    .next()
                    .is_some_and(|next| next.is_ascii_digit() || next.is_lowercase()))
    };
    let from = text[..start]
        .char_indices()
        .rfind(|&(at, c)| ends_a_clause(at, c))
        .map_or(0, |(at, c)| at + c.len_utf8());
    let to = text[end..]
        .char_indices()
        .find(|&(at, c)| ends_a_clause(end + at, c))
        .map_or(text.len(), |(at, _)| end + at);
    (from, to)
}

/// Whether the dot after a Unit is the Unit's own or the sentence's. The
/// addition goes after the Unit, so `add 2 cups. Stir` must answer `2 cups`
/// and `3 oz. Parmesan` must answer `3 oz.`.
///
/// Where the sentence plainly goes on, the dot is the Unit's. Otherwise the
/// word's shape decides, which keeps this from being a second list of Units:
/// an abbreviation is two letters or fewer, or has no vowel (`oz`, `lb`,
/// `Tbsp`, `tsp`), and a written-out word has both (`cup`, `cups`, `tasse`).
fn full_stop_left_out(text: &str, start: usize, end: usize) -> usize {
    let Some(word) = text[start..end].strip_suffix('.') else {
        return end;
    };
    // Nothing after it: the Step's own full stop.
    if text[end..].trim().is_empty() {
        return end - 1;
    }
    let goes_on = text[end..]
        .trim_start()
        .chars()
        .next()
        .is_some_and(|c| c.is_lowercase() || c.is_ascii_digit() || c == '(');
    let last = word.rsplit(' ').next().unwrap_or(word);
    let letters: Vec<char> = last.chars().filter(|c| c.is_alphabetic()).collect();
    let abbreviated = letters.len() <= 2
        || !letters
            .iter()
            .any(|c| "aeiouyàâéèêëîïôûùü".contains(c.to_ascii_lowercase()));
    if goes_on || abbreviated { end } else { end - 1 }
}

/// What the words after a Unit name, glue stripped, up to the end of the
/// clause or the first word in [`Words::food_ends`]: `ground chicken` from *1 lb.
/// ground chicken in the center*. Nothing where nothing is named, as in
/// `(½ cup)`.
fn food_after(lists: &Words, rest: &str) -> Option<String> {
    let clause = rest
        .split([',', ';', ':', '(', ')', '.', '!', '?'])
        .next()
        .unwrap_or_default();
    let clause = split_elisions(lists, clause);
    let words: Vec<&str> = clause.split_whitespace().collect();
    let mut from = 0;
    while words.get(from).is_some_and(|word| is_glue(lists, word)) {
        from += 1;
    }
    let until = words[from..]
        .iter()
        .position(|word| lists.food_ends.has(word))
        .map_or(words.len(), |at| from + at);
    let name = without_warmth_or_size(lists, &words[from..until])
        .join(" ")
        .replace("' ", "'")
        .replace("\u{2019} ", "\u{2019}");
    (!name.is_empty()).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A line's Reading as its three parts, `None` where a part is absent.
    fn read(line: &str) -> Option<(Option<String>, Option<String>, Option<String>)> {
        read_line(line, crate::language::UNKNOWN)
            .map(|reading| (reading.amount, reading.unit, reading.target))
    }

    fn parts(
        amount: Option<&str>,
        unit: Option<&str>,
        target: Option<&str>,
    ) -> Option<(Option<String>, Option<String>, Option<String>)> {
        Some((
            amount.map(str::to_string),
            unit.map(str::to_string),
            target.map(str::to_string),
        ))
    }

    /// A measure straight before a container's word is the container's size,
    /// and the Food is what is in it (#735).
    #[test]
    fn a_line_sizing_a_container_names_what_is_in_it() {
        for (line, language, amount, unit, food) in [
            (
                "28oz can crushed tomatoes",
                "en",
                "28",
                "oz",
                "crushed tomatoes",
            ),
            (
                "400 g tin chopped tomatoes",
                "en",
                "400",
                "g",
                "chopped tomatoes",
            ),
            ("400 g can of tomatoes", "en", "400", "g", "tomatoes"),
            ("800 g (28 oz) can chickpeas", "en", "800", "g", "chickpeas"),
            (
                "400 g large tin tomatoes, drained",
                "en",
                "400",
                "g",
                "tomatoes",
            ),
            (
                "14 oz can / 400 g tin tomatoes",
                "en",
                "14",
                "oz",
                "tomatoes",
            ),
            ("400g / 14oz can tomatoes", "en", "400", "g", "tomatoes"),
            ("1 lb 8oz jar passata", "en", "1", "lb", "passata"),
            ("400 g good tin tomatoes", "en", "400", "g", "tomatoes"),
            ("3 lb pot roasts", "en", "3", "lb", "pot roasts"),
            ("1 lb 8 oz jar passata", "en", "1", "lb", "passata"),
            ("28 oz can / jar passata", "en", "28", "oz", "passata"),
            ("28 oz can/jar passata", "en", "28", "oz", "passata"),
            (
                "28 oz can, crushed tomatoes",
                "en",
                "28",
                "oz",
                "crushed tomatoes",
            ),
            (
                "400 g jar good roasted peppers",
                "en",
                "400",
                "g",
                "roasted peppers",
            ),
            (
                "400g blik tomatenblokjes",
                "nl",
                "400",
                "g",
                "tomatenblokjes",
            ),
            ("400 g lata de tomate", "es", "400", "g", "tomate"),
            ("400 g boîte de tomates", "fr", "400", "g", "tomates"),
            ("400 g boîte d'abricots", "fr", "400", "g", "abricots"),
            // A food's own name, a spoon, a word further on.
            ("2 lb pot roast", "en", "2", "lb", "pot roast"),
            ("300 g pak choi", "nl", "300", "g", "pak choi"),
            ("300 g pak choy", "nl", "300", "g", "pak choy"),
            ("500 g pot au feu", "fr", "500", "g", "pot au feu"),
            ("1 tbsp jar pesto", "en", "1", "tbsp", "jar pesto"),
            ("400 g canned tomatoes", "en", "400", "g", "canned tomatoes"),
            (
                "400 g tomatoes from a can",
                "en",
                "400",
                "g",
                "tomatoes from a can",
            ),
        ] {
            let read = read_line(line, language).expect(line);
            assert_eq!(
                (
                    read.amount.as_deref(),
                    read.unit.as_deref(),
                    read.target.as_deref()
                ),
                (Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // A container's size with nothing said to be in it names no Food, and
        // a choice still names none.
        for line in ["28 oz can", "28 oz can tomatoes or passata"] {
            assert_eq!(read_line(line, "en").expect(line).target, None, "{line}");
        }
    }

    /// A count, then a container's size, then the container: the size is no
    /// part of the Reading, as a pack size after its sign is not (#752).
    #[test]
    fn a_count_before_a_containers_size_counts_the_containers() {
        for (line, language, amount, unit, food) in [
            (
                "1 28oz can crushed tomatoes",
                "en",
                "1",
                "can",
                "crushed tomatoes",
            ),
            ("2 14 oz cans tomatoes", "en", "2", "cans", "tomatoes"),
            (
                "2 400 g tins tomatoes, drained",
                "en",
                "2",
                "tins",
                "tomatoes",
            ),
            (
                "1 14 oz (400 g) can chickpeas",
                "en",
                "1",
                "can",
                "chickpeas",
            ),
            ("1 400g / 14oz can tomatoes", "en", "1", "can", "tomatoes"),
            ("1 400 g large tin tomatoes", "en", "1", "tin", "tomatoes"),
            ("2 400 g boîtes de tomates", "fr", "2", "boîtes", "tomates"),
            // Already read, and read as before.
            ("1 1/2 lb beef", "en", "1 1/2", "lb", "beef"),
            ("1 lb 8 oz jar passata", "en", "1", "lb", "passata"),
            ("2 x 400 g tins tomatoes", "en", "2", "tins", "tomatoes"),
        ] {
            let read = read_line(line, language).expect(line);
            assert_eq!(
                (
                    read.amount.as_deref(),
                    read.unit.as_deref(),
                    read.target.as_deref()
                ),
                (Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // A size with no container behind it, a food's own name, or a size no
        // container is sold by, is left where it was.
        assert_eq!(
            read("1 2 cup bag flour"),
            parts(Some("1"), None, Some("2 cup bag flour"))
        );
        assert_eq!(
            read("1 400 g tomatoes"),
            parts(Some("1"), None, Some("400 g tomatoes"))
        );
        assert_eq!(
            read("2 400 g pot roasts"),
            parts(Some("2"), None, Some("400 g pot roasts"))
        );
    }

    /// Every container a Language lists is a Unit a count measures, so `1 tub
    /// ricotta` buys *ricotta* as `1 can tomatoes` buys *tomatoes* (#781).
    #[test]
    fn a_count_of_any_container_reads_the_container_as_its_unit() {
        for (line, language, amount, unit, food) in [
            ("1 tub ricotta", "en", "1", "tub", "ricotta"),
            (
                "2 cartons coconut milk",
                "en",
                "2",
                "cartons",
                "coconut milk",
            ),
            ("1 400 g tub ricotta", "en", "1", "tub", "ricotta"),
            (
                "1 400 ml carton coconut milk",
                "en",
                "1",
                "carton",
                "coconut milk",
            ),
            ("1 pouch tuna", "en", "1", "pouch", "tuna"),
            ("1 punnet strawberries", "en", "1", "punnet", "strawberries"),
            ("1 tube tomato paste", "en", "1", "tube", "tomato paste"),
            ("1 bocal de cornichons", "fr", "1", "bocal", "cornichons"),
            ("1 flacon de vanille", "fr", "1", "flacon", "vanille"),
            ("1 400 g tarro de miel", "es", "1", "tarro", "miel"),
            ("1 brik de nata", "es", "1", "brik", "nata"),
            ("1 bakje aardbeien", "nl", "1", "bakje", "aardbeien"),
        ] {
            let read = read_line(line, language).expect(line);
            assert_eq!(
                (
                    read.amount.as_deref(),
                    read.unit.as_deref(),
                    read.target.as_deref()
                ),
                (Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // A food whose name opens with a container's word keeps its name.
        for (line, amount, unit, food) in [
            ("2 lb pot roast", "2", Some("lb"), "pot roast"),
            ("3 lb pot roasts", "3", Some("lb"), "pot roasts"),
            ("1 pot roast", "1", None, "pot roast"),
            ("2 pot pies", "2", None, "pot pies"),
            ("1 bottle gourd", "1", None, "bottle gourd"),
            ("1 bunch pot marjoram", "1", Some("bunch"), "pot marjoram"),
            ("8 brik pastry sheets", "8", None, "brik pastry sheets"),
        ] {
            assert_eq!(read(line), parts(Some(amount), unit, Some(food)), "{line}");
        }
        for (line, language, food) in [
            ("1 pak choi", "nl", "pak choi"),
            ("1 pot au feu", "fr", "pot au feu"),
        ] {
            let read = read_line(line, language).expect(line);
            assert_eq!(
                (read.unit, read.target.as_deref()),
                (None, Some(food)),
                "{line}"
            );
        }
    }

    #[test]
    fn a_comma_between_the_measure_and_the_food_is_read_past() {
        // The Air-Fryer Spicy Fried-Chicken Sandwich, as Crouton filed it (#160).
        assert_eq!(
            read("1 cup, panko bread crumbs"),
            parts(Some("1"), Some("cup"), Some("panko bread crumbs"))
        );
        assert_eq!(
            read("2 tablespoons, extra-virgin olive oil"),
            parts(
                Some("2"),
                Some("tablespoons"),
                Some("extra-virgin olive oil")
            )
        );
        assert_eq!(
            read("½ teaspoon, garlic powder"),
            parts(Some("½"), Some("teaspoon"), Some("garlic powder"))
        );
        assert_eq!(
            read("4 , hamburger buns, toasted if desired"),
            parts(Some("4"), None, Some("hamburger buns"))
        );
        // A size is dropped past the comma exactly as it is without one, so
        // this is the same Food as `1 large egg`.
        assert_eq!(read("1 , large egg"), read("1 large egg"));
        assert_eq!(read("1 , large egg"), parts(Some("1"), None, Some("egg")));
        // No amount, but a Unit with something past the comma to measure.
        assert_eq!(
            read("a handful , halved cherry tomatoes"),
            parts(None, Some("handful"), Some("halved cherry tomatoes"))
        );
        assert_eq!(
            read("cloves, roughly chopped garlic"),
            parts(None, Some("cloves"), Some("roughly chopped garlic"))
        );
    }

    #[test]
    fn a_pack_size_after_the_amount_is_no_part_of_the_food() {
        // The line #353 was filed from, which read with no Food at all.
        assert_eq!(
            read("2 x 400 g tins of whole peeled tomatoes, drained"),
            read("2 tins of whole peeled tomatoes")
        );
        assert_eq!(
            read("2 x 400 g tins of whole peeled tomatoes, drained"),
            parts(Some("2"), Some("tins"), Some("peeled tomatoes"))
        );
        // Either spelling of the sign, the size against its Unit or against
        // the sign, and in French and Spanish too.
        for line in [
            "2 × 400 g de tomates",
            "2 x 400g de tomates",
            "2 X 400 g de tomates",
            "2x 400 g de tomates",
            "2x400g de tomates",
            "2 ×400 g de tomates",
        ] {
            assert_eq!(
                read(line),
                parts(Some("2"), None, Some("tomates")),
                "{line}"
            );
        }
        assert_eq!(
            read("2 x 400 g latas de tomate triturado"),
            parts(Some("2"), Some("latas"), Some("tomate triturado"))
        );
        assert_eq!(
            read("1 × 200 ml carton crème fraîche"),
            read("1 carton crème fraîche")
        );
        // A sign with no measure behind it is still part of a name, and a pack
        // size with nothing after it to measure leaves the amount alone.
        assert_eq!(read("2x eggs"), parts(None, None, Some("2x eggs")));
        assert_eq!(read("2 x 400 g"), parts(Some("2"), None, None));
        // A pack size restated after a slash goes with it, and is never read
        // as an amount of `2 / 14`.
        for line in [
            "2 x 400 g / 14 oz tins of chopped tomatoes",
            "2 x 400g/14oz tins of chopped tomatoes",
        ] {
            assert_eq!(read(line), read("2 tins of chopped tomatoes"), "{line}");
        }
    }

    #[test]
    fn a_word_that_only_joins_does_not_count_toward_a_long_name() {
        // A French Translation of `500ml / 16 fl oz canned unsweetened coconut
        // milk, well stirred`, which reads as `canned unsweetened coconut
        // milk`: French spends a word on `de` that English does not (#353).
        assert_eq!(
            read("500 ml / 16 fl oz de lait de coco non sucré en conserve, bien mélangé"),
            parts(
                Some("500"),
                Some("ml"),
                Some("lait de coco non sucré en conserve")
            )
        );
        assert_eq!(
            read("500 ml de lait de coco non sucré en conserve"),
            parts(
                Some("500"),
                Some("ml"),
                Some("lait de coco non sucré en conserve")
            )
        );
        // Only the `de` joining a name's two nouns goes uncounted, so seven
        // words are still a sentence elsewhere, in French as in English. The
        // first is a line of the real corpus.
        assert_eq!(read("On pourrait presque faire de l'ASMR !"), None);
        assert_eq!(read("Ajouter un peu plus de sel ensuite"), None);
        assert_eq!(
            read("Thick bellota steak burgers from the local market"),
            None
        );
    }

    #[test]
    fn a_line_that_opens_with_an_aside_in_brackets_reads_what_follows_it() {
        // The bracket is gone, and the comma after it ended nothing (#353).
        assert_eq!(
            read("(white/lower part), finely sliced Spring onion"),
            parts(None, None, Some("finely sliced Spring onion"))
        );
        assert_eq!(
            read("(optional), 2 tbsp honey"),
            parts(Some("2"), Some("tbsp"), Some("honey"))
        );
        assert_eq!(
            read("Spring onion (white part), finely sliced"),
            parts(None, None, Some("Spring onion"))
        );
    }

    #[test]
    fn a_size_in_the_plural_is_dropped_like_one_in_the_singular() {
        // Two of the lines #185 was filed from, beside the singular that
        // already read as `oignon`.
        assert_eq!(
            read("2 petits poireaux, le blanc et le vert clair seulement, émincés finement"),
            parts(Some("2"), None, Some("poireaux"))
        );
        assert_eq!(
            read("5 petites échalotes, émincées finement"),
            parts(Some("5"), None, Some("échalotes"))
        );
        assert_eq!(
            read("1 petit oignon"),
            parts(Some("1"), None, Some("oignon"))
        );
        assert_eq!(read("3 grosses carottes"), read("3 carottes"));
        assert_eq!(read("2 pequeños tomates"), read("2 tomates"));
        // Green peas are *petits pois*, one name, not small *pois*.
        assert_eq!(
            read("200 g de petits pois"),
            parts(Some("200"), Some("g"), Some("petits pois"))
        );
    }

    #[test]
    fn a_size_written_after_the_food_is_dropped_too() {
        // French and Spanish put the size after the noun. From the dev
        // library, where it named a Food *tomates moyennes*.
        assert_eq!(read("2 tomates moyennes"), read("2 tomates"));
        assert_eq!(read("1 oignon moyen"), read("1 oignon"));
        // Coarse salt is a salt of its own, so `gros` after it stays.
        assert_eq!(
            read("1 c. à soupe de sel gros"),
            parts(Some("1"), Some("c. à soupe"), Some("sel gros"))
        );
        assert_eq!(
            read("1 cebolla grande"),
            parts(Some("1"), None, Some("cebolla"))
        );
        // *Whole* is not a size there: whole-wheat flour is a flour of its own.
        assert_eq!(
            read("500 g de farine de blé entier"),
            parts(Some("500"), Some("g"), Some("farine de blé entier"))
        );
    }

    #[test]
    fn how_warm_a_food_is_is_no_part_of_its_name() {
        // The line #185 was filed from, and the choice on it: cold
        // butter is bought as butter.
        assert_eq!(
            read("100 g de beurre froid (7 c. à soupe)"),
            parts(Some("100"), Some("g"), Some("beurre"))
        );
        assert_eq!(read("1 tasse d'eau tiède"), read("1 tasse d'eau"));
        assert_eq!(read("250 ml de lait chaud"), read("250 ml de lait"));
        assert_eq!(read("1 taza de agua tibia"), read("1 taza de agua"));
        assert_eq!(read("1/2 cup cold butter"), read("1/2 cup butter"));
        assert_eq!(read("1 cup warm water"), read("1 cup water"));
        assert_eq!(read("1 cup lukewarm milk"), read("1 cup milk"));
        assert_eq!(read("2 oeufs à température ambiante"), read("2 oeufs"));
        assert_eq!(read("1 cup room temperature butter"), read("1 cup butter"));
        assert_eq!(read("1 cup room-temperature butter"), read("1 cup butter"));
        // *Hot* is left alone, because hot sauce is a thing to buy.
        assert_eq!(
            read("2 tbsp hot sauce"),
            parts(Some("2"), Some("tbsp"), Some("hot sauce"))
        );
        // So is a word for strength: *moutarde forte* is not *moutarde*, and
        // the stock stays as the cook named it.
        assert_eq!(
            read("300 g de fond de volaille corsé (ou 300 g d'eau)"),
            parts(Some("300"), Some("g"), Some("fond de volaille corsé"))
        );
        // A size behind the temperature goes too.
        assert_eq!(read("2 cold large eggs"), read("2 eggs"));
        assert_eq!(read("2 room temperature large eggs"), read("2 eggs"));
        // Where *cold* is the name's own word it stays.
        assert_eq!(
            read("200 g cold cuts"),
            parts(Some("200"), Some("g"), Some("cold cuts"))
        );
        assert_eq!(
            read("1 cup cold brew coffee"),
            parts(Some("1"), Some("cup"), Some("cold brew coffee"))
        );
        // *Very* goes with the temperature it strengthens.
        assert_eq!(read("500 ml d'eau très chaude"), read("500 ml d'eau"));
        assert_eq!(read("1 taza de agua muy fría"), read("1 taza de agua"));
        assert_eq!(read("1/2 cup very cold butter"), read("1/2 cup butter"));
        // A line that is only a temperature names no Food.
        assert_eq!(read("1 cup warm"), parts(Some("1"), Some("cup"), None));
    }

    #[test]
    fn an_english_step_amount_reads_a_comma_before_three_digits_as_thousands() {
        // The cheesecake brownie's Step, which was scaled as 2 g (#397). The
        // amount is read without the comma; the Step still says what it said.
        let text = "Beat in 1,020 g soft cheese until smooth.";
        let english = &amounts_in_step(text, "en")[0];
        assert_eq!(english.amount, "1020");
        assert_eq!(english.written(text), "1,020 g");
        assert_eq!(amounts_in_step("Add 1,5 g salt.", "en")[0].amount, "1,5");
        // French keeps its decimal comma (#180).
        assert_eq!(amounts_in_step(text, "fr")[0].amount, "1,020");
    }

    /// The Sample Library's pizza dough writes its grams against the `g`
    /// (#698): `680g` was one word, and read as nothing.
    #[test]
    fn a_step_reads_an_amount_written_against_its_unit() {
        let text = "Divide into four equal pieces, each weighing about 280g.";
        let found = amounts_in_step(text, "en");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].written(text), "280g");
        assert_eq!(
            (found[0].amount.as_str(), found[0].unit.as_str()),
            ("280", "g")
        );
        assert!(found[0].each, "one piece's weight, as much at any Yield");
        // Found at review: a capital, an abbreviation's dot, and an amount
        // added each time, which still scales.
        let each = |text: &str| amounts_in_step(text, "en")[0].each;
        assert!(each("Divide into 4 pieces. Each should weigh about 280g."));
        assert!(each("Divide into four pieces, each weighing approx. 280g."));
        assert!(each("Divide into four pieces of 280g each."));
        assert!(!each("Add 120 ml of stock each time the pan is dry."));
        assert!(!each("Each time the pan is dry add 120 ml of stock."));
        assert!(!each("Add 100 g sugar to each of the two bowls."));
        assert!(!amounts_in_step("Añade 50 ml de caldo cada vez.", "es")[0].each);
        // An oven is still no cup, written against its letter or not.
        assert!(amounts_in_step("Bake at 180C for 20 minutes.", "en").is_empty());
        assert!(amounts_in_step("Warm it to 86F/30C.", "en").is_empty());
        // A number against other letters is no amount.
        assert!(amounts_in_step("Do it a 2nd time, 4x over.", "en").is_empty());
    }

    /// A Step that restates its amount in brackets in the other system has
    /// one amount, and its conversion goes after the bracket, never inside it
    /// (#698): the pizza dough at 8 read `(about 5 1/3 cups (about 10⅝ cups))`.
    #[test]
    fn a_step_amount_restated_in_brackets_is_one_amount() {
        let text = "Mix warm water with olive oil, yeast, salt, and sugar then use a sturdy spoon to gradually add 680g (about 5 1/3 cups) of all-purpose flour to the bowl and combine until flour has hydrated and has formed into a clump of dough.";
        let found = amounts_in_step(text, "en");
        assert_eq!(found.len(), 1, "{found:?}");
        let flour = &found[0];
        assert_eq!(flour.written(text), "680g (about 5 1/3 cups)");
        assert_eq!((flour.amount.as_str(), flour.unit.as_str()), ("680", "g"));
        assert_eq!(
            flour
                .restated
                .as_ref()
                .map(|restated| (restated.amount.as_str(), restated.unit.as_str())),
            Some(("5 1/3", "cups"))
        );
        assert_eq!(flour.food.as_deref(), Some("all-purpose flour"));
        assert!(!flour.each);

        // A bracket that adds to the amount is no restatement.
        let more = "Add 1 cup (plus 2 tbsp) milk.";
        let found = amounts_in_step(more, "en");
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].written(more), "1 cup");
        assert!(found[0].restated.is_none());
    }

    /// A range in a Step is one amount from its low end, as on an
    /// Ingredient Line, so both ends scale (#841): `1 to 2 tbsp` read as
    /// `2 tbsp` alone, and was drawn `1 to ¼ cup` doubled.
    #[test]
    fn a_step_range_is_one_amount_from_its_low_end() {
        let range = |text: &str, language: &str| {
            amounts_in_step(text, language)
                .iter()
                .map(|found| {
                    (
                        found.written(text).to_string(),
                        found.amount.clone(),
                        found.unit.clone(),
                    )
                })
                .collect::<Vec<_>>()
        };
        let one = |written: &str, amount: &str, unit: &str| {
            vec![(written.to_string(), amount.to_string(), unit.to_string())]
        };
        assert_eq!(
            range("Add 1 to 2 tbsp water.", "en"),
            one("1 to 2 tbsp", "1 to 2", "tbsp")
        );
        assert_eq!(
            range("Add 2 or 3 tbsp water.", "en"),
            one("2 or 3 tbsp", "2 or 3", "tbsp")
        );
        assert_eq!(
            range("Add 1 - 2 tbsp water.", "en"),
            one("1 - 2 tbsp", "1 - 2", "tbsp")
        );
        assert_eq!(
            range("Add 1-2 tbsp water.", "en"),
            one("1-2 tbsp", "1-2", "tbsp")
        );
        assert_eq!(
            range("Add 1 1/2 to 2 cups stock.", "en"),
            one("1 1/2 to 2 cups", "1 1/2 to 2", "cups")
        );
        assert_eq!(
            range("Add 100-150g sugar.", "en"),
            one("100-150g", "100-150", "g")
        );
        assert_eq!(
            range("Add 1 to 2tbsp water.", "en"),
            one("1 to 2tbsp", "1 to 2", "tbsp")
        );
        assert_eq!(
            range("Ajouter 100 à 150g de sucre.", "fr"),
            one("100 à 150g", "100 à 150", "g")
        );
        assert_eq!(
            range("Ajouter 1 - 2 c. à s. d'eau.", "fr"),
            one("1 - 2 c. à s.", "1 - 2", "c. à s.")
        );
        assert_eq!(
            range("Añadir 1 – 2 cucharadas de agua.", "es"),
            one("1 – 2 cucharadas", "1 – 2", "cucharadas")
        );
        assert_eq!(
            range("Voeg 1 - 2 el water toe.", "nl"),
            one("1 - 2 el", "1 - 2", "el")
        );
        assert_eq!(
            range("Ajouter 1 à 2 c. à s. d'eau.", "fr"),
            one("1 à 2 c. à s.", "1 à 2", "c. à s.")
        );
        assert_eq!(
            range("Ajouter 100 ou 150 g de sucre.", "fr"),
            one("100 ou 150 g", "100 ou 150", "g")
        );
        assert_eq!(
            range("Añadir 1 a 2 cucharadas de agua.", "es"),
            one("1 a 2 cucharadas", "1 a 2", "cucharadas")
        );
        assert_eq!(
            range("Voeg 1 tot 2 el water toe.", "nl"),
            one("1 tot 2 el", "1 tot 2", "el")
        );
        // A mixed number with a hyphen is one amount, not a range.
        assert_eq!(
            range("Add 1-1/2 cups milk.", "en"),
            one("1-1/2 cups", "1-1/2", "cups")
        );
        // A range of minutes is still no amount.
        assert!(amounts_in_step("Bake 28 to 35 minutes.", "en").is_empty());
        // Scaled, both ends move, worded as an Ingredient Line's are.
        let found = &amounts_in_step("Add 1 to 2 tbsp water.", "en")[0];
        assert_eq!(
            units::measured_line_in(
                "en",
                Some(&found.amount),
                Some(&found.unit),
                2.0,
                units::Measures::AsWritten,
                "en",
                None,
            )
            .as_deref(),
            Some("2-4 tbsp")
        );
    }

    /// `1 and 1/2 cups` in a Step is one amount, as on an Ingredient Line
    /// (#841): the `1/2 cups` alone was scaled.
    #[test]
    fn a_step_reads_a_mixed_number_joined_by_and_whole() {
        let mixed = |text: &str, language: &str| {
            let found = amounts_in_step(text, language);
            assert_eq!(found.len(), 1, "{text}: {found:?}");
            (
                found[0].written(text).to_string(),
                found[0].amount.clone(),
                found[0].unit.clone(),
            )
        };
        assert_eq!(
            mixed("Add 1 and 1/2 cups flour.", "en"),
            ("1 and 1/2 cups".into(), "1 1/2".into(), "cups".into())
        );
        assert_eq!(
            mixed("Ajouter 1 et 1/2 tasse de lait.", "fr"),
            ("1 et 1/2 tasse".into(), "1 1/2".into(), "tasse".into())
        );
        assert_eq!(
            mixed("Añadir 1 y 1/2 tazas de leche.", "es"),
            ("1 y 1/2 tazas".into(), "1 1/2".into(), "tazas".into())
        );
        assert_eq!(
            mixed("Voeg 1 en 1/2 kopje melk toe.", "nl"),
            ("1 en 1/2 kopje".into(), "1 1/2".into(), "kopje".into())
        );
        // Two amounts joined by `and` are still two.
        let two = amounts_in_step("Add 1 cup flour and 2 cups milk.", "en");
        assert_eq!(two.len(), 2);
    }

    /// A per-piece amount written with `per` or with `each` after the Food
    /// keeps its amount at any Yield (#841).
    #[test]
    fn a_step_amount_per_piece_is_one_pieces_share() {
        let each = |text: &str, language: &str| {
            let found = amounts_in_step(text, language);
            assert_eq!(found.len(), 1, "{text}: {found:?}");
            found[0].each
        };
        assert!(each("Use ¼ cup batter per pancake.", "en"));
        assert!(each("Roll 2 tbsp dough for each cookie.", "en"));
        assert!(each("Pour 1 cup sauce over each.", "en"));
        assert!(each("Verser 50 ml de pâte par crêpe.", "fr"));
        assert!(each("Mettre 1 c. à s. de pâte dans chaque moule.", "fr"));
        assert!(each("Usar 50 ml de masa por tortita.", "es"));
        assert!(each("Poner 1 cucharada de masa por cada galleta.", "es"));
        assert!(each("Gebruik 50 ml beslag per pannenkoek.", "nl"));
        assert!(each("Doe 1 el beslag in elke vorm.", "nl"));
        // `par`, `por` and `per` before what is no piece are no share.
        assert!(!each("Remplacer 100 g de beurre par de l'huile.", "fr"));
        assert!(!each("Ajouter 100 g de sucre par petites quantités.", "fr"));
        assert!(!each("Pasar 200 g de harina por el tamiz.", "es"));
        assert!(!each(
            "Espolvorear 2 cucharadas de azúcar por encima.",
            "es"
        ));
        assert!(!each("Añadir 200 ml de leche por tandas.", "es"));
        // `each` after the Food gives the amount to each piece only after a
        // word that says so, and never before a number.
        assert!(!each(
            "Add 1 cup flour and beat well after each addition.",
            "en"
        ));
        assert!(!each("Add 1 cup flour and beat in each egg.", "en"));
        assert!(!each(
            "Incorporer 300 g de farine en battant après chaque ajout.",
            "fr"
        ));
        assert!(!each("Añadir 1 l de caldo y remover cada 5 minutos.", "es"));
        assert!(!each("Voeg 1 l bouillon toe en roer elke 2 minuten.", "nl"));
        // `por` before a number is a time, and before the amount no share.
        assert!(!each(
            "Agregar 2 tazas de agua y cocinar por 10 minutos.",
            "es"
        ));
        assert!(!each(
            "Calentar por 2 minutos y añadir 200 ml de leche.",
            "es"
        ));
        assert!(!each(
            "Sear 3 minutes per side and add 2 tbsp butter.",
            "en"
        ));
        assert!(!each(
            "Bring 4 qt water to a boil and cook per package directions.",
            "en"
        ));
        // An amount added each time still scales, after the Food too.
        assert!(!each("Add 120 ml stock, stirring each time.", "en"));
        assert!(!each("Add 120 ml stock each time the pan is dry.", "en"));
        assert!(!each("Añade 50 ml de caldo cada vez.", "es"));
    }

    #[test]
    fn a_step_amount_names_the_food_without_its_temperature() {
        let amounts = amounts_in_step("Ajouter 100 g de beurre froid en dés.", "fr");
        assert_eq!(amounts[0].food.as_deref(), Some("beurre"));
    }

    fn names_offered(line: &str, language: &str) -> Vec<String> {
        options_offered(line, language)
            .into_iter()
            .map(|option| option.name)
            .collect()
    }

    #[test]
    fn a_line_offering_a_choice_names_each_option_for_a_step() {
        let names = |line: &str| names_offered(line, "en");
        assert_eq!(
            names("½ cup full fat canned coconut milk or heavy cream"),
            ["full fat canned coconut milk", "heavy cream"]
        );
        assert_eq!(
            names("1/2 lbs ground pork or beef"),
            ["ground pork", "beef"]
        );
        // `soft` is no Food, and a Step never names the line by it alone
        // (`step_uses.rs`, `names_nothing_alone`).
        assert_eq!(names("16 oz soft or silken tofu"), ["soft", "silken tofu"]);
        // A measure on its own names nothing.
        assert_eq!(names("4 g or 1 tsp instant yeast"), ["instant yeast"]);
        // No choice, and none inside the cook's aside.
        assert!(names("2 cups milk").is_empty());
        assert!(names("1 cup milk (whole or skimmed)").is_empty());
        // French gold is no choice: `or` against its elided article is one
        // word with it, `d'or`, and a line breaks only at a word.
        assert!(names_offered("1 pincée de poudre d'or", "fr").is_empty());
        assert_eq!(
            names_offered("200 g de beurre ou d'huile", "fr"),
            ["beurre", "huile"]
        );
    }

    #[test]
    fn an_aside_after_a_choice_offers_no_option() {
        let names = |line: &str| names_offered(line, "en");
        assert_eq!(
            names("2 tbsp butter or oil, for the pan or grill"),
            ["butter", "oil"]
        );
        assert_eq!(
            names("500 g beef or pork, minced, with or without fat"),
            ["beef", "pork"]
        );
        // A comma before the choice is made ends nothing.
        assert_eq!(names("1 cup, butter or oil"), ["butter", "oil"]);
        assert_eq!(names("1 cup butter, or oil"), ["butter", "oil"]);
        assert_eq!(names("butter, margarine or oil"), ["butter", "oil"]);
        assert_eq!(
            names("butter or margarine, softened, or oil"),
            ["butter", "margarine", "oil"]
        );
        // Nor one the comma cut before it named a food.
        assert_eq!(
            names("4 g or 1 tsp, instant yeast or baking powder"),
            ["instant yeast", "baking powder"]
        );
        assert!(
            names("boneless or bone-in, skin-on chicken thighs")
                .iter()
                .any(|name| name.ends_with("chicken thighs"))
        );
        assert_eq!(
            names_offered("albahaca o perejil, u orégano", "es"),
            ["albahaca", "perejil", "orégano"]
        );
        // A decimal comma ends nothing.
        assert_eq!(
            names_offered("1,5 dl de lait ou 2,5 dl de crème", "fr"),
            ["lait", "crème"]
        );
    }

    #[test]
    fn a_spanish_u_before_an_o_sound_offers_a_choice() {
        let es = |line: &str| {
            read_line(line, "es").map(|reading| (reading.amount, reading.unit, reading.target))
        };
        assert_eq!(
            es("1 cucharada de albahaca u orégano"),
            parts(Some("1"), Some("cucharada"), None)
        );
        assert_eq!(
            es("1 taza de pan u hojaldre"),
            es("1 taza de pan o hojaldre")
        );
        // Between two numbers it joins a range, as *o* does.
        assert_eq!(
            es("7 u 8 hojas de albahaca"),
            parts(Some("7 u 8"), Some("hojas"), Some("albahaca"))
        );
        // Before any other sound it is no *or*, nor is the *u* of a unit.
        assert!(es("2 u hojas de laurel").is_some_and(|read| read.2.is_some()));
        assert_eq!(
            es("1 u. 200 g queso").and_then(|read| read.0),
            Some("1".to_string())
        );
        assert_ne!(es("pasta u like"), es("pasta o like"));
        assert_ne!(es("2 u. ostras"), parts(Some("2"), None, None));
    }

    #[test]
    fn a_line_offering_a_choice_names_no_food() {
        // The lines #148 was filed from, as production read them on 2026-09-24.
        assert_eq!(read("Juice of 1 lemon or 3 tbsp calamansi juice"), None);
        assert_eq!(
            read("1 tsp. Diamond Crystal or ½ tsp. Morton kosher salt"),
            parts(Some("1"), Some("tsp."), None)
        );
        // Short enough to pass as one name before #148, which made it the
        // Food "butter or oil". That is neither butter nor oil.
        assert_eq!(
            read("1 cup butter or oil"),
            parts(Some("1"), Some("cup"), None)
        );
        // The two alternatives often share their last word, so the first
        // alone is not the Food either. This is not a Food called "soft".
        assert_eq!(
            read("16 oz soft or silken tofu"),
            parts(Some("16"), Some("oz"), None)
        );
        // Past a comma it is the same choice.
        assert_eq!(
            read("1 cup, butter or oil"),
            parts(Some("1"), Some("cup"), None)
        );
        assert_eq!(read("Olive oil or butter for cooking"), None);
        assert_eq!(
            read("2 tiges ciboule ou ciboulette"),
            parts(Some("2"), None, None)
        );
        assert_eq!(
            read("1 taza de mantequilla o aceite"),
            parts(Some("1"), Some("taza"), None)
        );
        assert_eq!(
            read("1 cup butter OR oil"),
            parts(Some("1"), Some("cup"), None)
        );
        assert_eq!(
            read("1 cup butter and/or oil"),
            parts(Some("1"), Some("cup"), None)
        );
        assert_eq!(
            read("1 c. à s. beurre et/ou huile"),
            parts(Some("1"), Some("c. à s."), None)
        );
        // Two measures of one Food is still a choice the cook makes.
        assert_eq!(
            read("4 g or 1 rounded tsp instant yeast"),
            parts(Some("4"), Some("g"), None)
        );
    }

    #[test]
    fn a_word_that_only_contains_or_is_no_choice() {
        // In French the "or" is gold, glued to its article, and it is the Food.
        assert_eq!(
            read("1 feuille d'or alimentaire"),
            parts(Some("1"), Some("feuille"), Some("or alimentaire"))
        );
        assert_eq!(
            read("1 g de poudre d'or"),
            parts(Some("1"), Some("g"), Some("poudre d'or"))
        );
        assert_eq!(read("1 orange"), parts(Some("1"), None, Some("orange")));
        assert_eq!(
            read("2 tbsp soy sauce"),
            parts(Some("2"), Some("tbsp"), Some("soy sauce"))
        );
        // Only an elided article makes the "or" part of a name. An apostrophe
        // that closes a possessive does not.
        assert_eq!(
            read("1 cup farmers' or goat cheese"),
            parts(Some("1"), Some("cup"), None)
        );
        // A choice said in the cook's aside is dropped with the aside, after
        // brackets and after a comma alike.
        assert_eq!(
            read("1 cup potato starch (or corn starch)"),
            parts(Some("1"), Some("cup"), Some("potato starch"))
        );
        assert_eq!(
            read("4 oz dark chocolate chunk, or your preference"),
            parts(Some("4"), Some("oz"), Some("dark chocolate chunk"))
        );
    }

    #[test]
    fn an_aside_with_no_comma_past_six_words_is_left_unread() {
        // "from the market" is the cook's aside, but with no comma to mark it
        // Kamosu cannot tell it from the name, and `from` can be part of what
        // is bought. Left unread on purpose (#148).
        assert_eq!(read("Thick bellota steak burgers from the market"), None);
    }

    #[test]
    fn a_long_name_behind_a_measure_is_a_food() {
        // A line of an imported Dan Dan Noodles recipe (#700).
        assert_eq!(
            read("30 g Sui Mi Ya Cai preserved mustard greens , finely chopped Note 8 (1/4 cup)"),
            parts(
                Some("30"),
                Some("g"),
                Some("Sui Mi Ya Cai preserved mustard greens")
            )
        );
        assert_eq!(
            read("30 g Sui Mi Ya Cai preserved mustard greens"),
            read("30 g Sui Mi Ya Cai preserved mustard greens, finely chopped")
        );
        // A comma straight after the measure ends nothing (#160).
        assert_eq!(
            read("30 g, Sui Mi Ya Cai preserved mustard greens"),
            read("30 g Sui Mi Ya Cai preserved mustard greens")
        );
        // The `de` joining two nouns is no more a joining word here (#353).
        assert_eq!(
            read("50 ml d'huile d'olive vierge extra bio non filtrée"),
            parts(
                Some("50"),
                Some("ml"),
                Some("huile d'olive vierge extra bio non filtrée")
            )
        );
        // With no measure, nothing says the words are a name.
        assert_eq!(read("Sui Mi Ya Cai preserved mustard greens"), None);
        assert_eq!(
            read("2 Sui Mi Ya Cai preserved mustard greens"),
            parts(Some("2"), None, None)
        );
    }

    #[test]
    fn a_measure_before_a_sentence_makes_it_no_food() {
        // The first two are lines of real recipes: a word that only joins
        // says an aside has begun.
        for (line, language) in [
            (
                "1 Handful fresh cilantro leaves torn into little pieces",
                "en",
            ),
            ("200 grammes lard fumé coupé en tout petits dés", "fr"),
            (
                "1 kg tomaten en een klein beetje zout erover gestrooid",
                "nl",
            ),
            (
                "2 tbsp brown butter melts While nobody stirs anything",
                "en",
            ),
            ("200 g firm white fish like cod haddock pollock", "en"),
            (
                "1 cup all-purpose flour plus more as needed if sticky",
                "en",
            ),
            ("200 g unsalted butter at room temperature cut small", "en"),
            ("2 cups leftover cooked white rice preferably day old", "en"),
            (
                "200 g farine blanche bio tamisée plus quelques pincées supplémentaires",
                "fr",
            ),
            ("200 g harina blanca tamizada según haga mucha falta", "es"),
            (
                "200 g witte bloem liefst gezeefde biologische soort thuis",
                "nl",
            ),
            ("200 g plain white flour sifted 50g rye flour", "en"),
            ("200 g soft salted butter + extra melted butter", "en"),
            (
                "200 g tomatoes peeled seeded. Drain them well afterwards",
                "en",
            ),
            ("200 g hard yellow cheese: grate it very coarsely", "en"),
            // Nine words naming one thing to buy have yet to be met.
            (
                "30 g Sui Mi Ya Cai preserved chopped salted mustard greens",
                "en",
            ),
        ] {
            let reading = read_line(line, language).expect("the measure is read");
            assert!(reading.amount.is_some(), "{line}");
            assert!(reading.unit.is_some(), "{line}");
            assert_eq!(reading.target, None, "{line}");
        }
    }

    #[test]
    fn a_decimal_comma_is_part_of_the_amount() {
        // Beef short ribs, translated into French (#180).
        assert_eq!(
            read("1,2 kg de viande"),
            parts(Some("1,2"), Some("kg"), Some("viande"))
        );
        assert_eq!(
            read("2,5 dl de lait"),
            parts(Some("2,5"), Some("dl"), Some("lait"))
        );
        assert_eq!(
            read("1.2 kg meat"),
            parts(Some("1.2"), Some("kg"), Some("meat"))
        );
        // A decimal comma and a clause comma on one line.
        assert_eq!(
            read("0,5 l de lait, tiède"),
            parts(Some("0,5"), Some("l"), Some("lait"))
        );
        // Any comma not held between two digits still ends the clause.
        assert_eq!(
            read("1 onion, chopped"),
            parts(Some("1"), None, Some("onion"))
        );
        assert_eq!(read("salt, 2 pinches"), parts(None, None, Some("salt")));
        assert_eq!(read("salt,2 pinches"), parts(None, None, Some("salt")));
    }

    #[test]
    fn an_english_comma_before_three_digits_separates_thousands() {
        // Vanilla cheesecake brownie, whose source writes bakery amounts with
        // thousands separators (#383).
        let read_en = |line: &str| {
            read_line(line, "en").map(|reading| (reading.amount, reading.unit, reading.target))
        };
        assert_eq!(
            read_en("1,020 g full-fat soft cheese (Philadelphia type)"),
            parts(Some("1020"), Some("g"), Some("full-fat soft cheese"))
        );
        assert_eq!(
            read_en("1,300 g unsalted butter, softened"),
            parts(Some("1300"), Some("g"), Some("unsalted butter"))
        );
        assert_eq!(
            read_en("1,000,000 g sugar"),
            parts(Some("1000000"), Some("g"), Some("sugar"))
        );
        // A European writing English still writes a decimal comma.
        assert_eq!(
            read_en("1,5 g salt"),
            parts(Some("1,5"), Some("g"), Some("salt"))
        );
        // Four digits after the comma separate no thousands.
        assert_eq!(
            read_en("1,0200 kg flour"),
            parts(Some("1,0200"), Some("kg"), Some("flour"))
        );
        // French and Spanish keep the decimal comma #180 settled.
        assert_eq!(
            read_line("1,200 kg de viande", "fr").map(|r| r.amount),
            Some(Some("1,200".to_string()))
        );
        assert_eq!(
            read_line("1,200 kg de carne", "es").map(|r| r.amount),
            Some(Some("1,200".to_string()))
        );
    }

    #[test]
    fn a_range_is_the_amount_as_written() {
        // The lines #167 was filed from, as production read them on 2026-09-26.
        assert_eq!(
            read("2-3 basil leaves"),
            parts(Some("2-3"), None, Some("basil leaves"))
        );
        assert_eq!(
            read("225-250 g stale bread (about 1/2 loaf), torn"),
            parts(Some("225-250"), Some("g"), Some("stale bread"))
        );
        assert_eq!(
            read("½-1 cup cheese (shredded, goat cheese or feta)"),
            parts(Some("½-1"), Some("cup"), Some("cheese"))
        );
        // A choice names no Food (#148), so this line names none. The range
        // and the Unit are read all the same.
        assert_eq!(
            read("380-400 ml vegetable stock or water"),
            parts(Some("380-400"), Some("ml"), None)
        );
        // An en dash, an em dash, a mixed number either side, and a spaced
        // dash.
        assert_eq!(
            read("2—3 cloves garlic"),
            parts(Some("2—3"), Some("cloves"), Some("garlic"))
        );
        assert_eq!(
            read("2–3 cloves garlic"),
            parts(Some("2–3"), Some("cloves"), Some("garlic"))
        );
        assert_eq!(
            read("1–1½ cups flour"),
            parts(Some("1–1½"), Some("cups"), Some("flour"))
        );
        assert_eq!(
            read("1 1/2-2 cups sugar"),
            parts(Some("1 1/2-2"), Some("cups"), Some("sugar"))
        );
        assert_eq!(
            read("2 - 3 carrots"),
            parts(Some("2 - 3"), None, Some("carrots"))
        );
        assert_eq!(
            read("0.5-1 tsp chilli flakes"),
            parts(Some("0.5-1"), Some("tsp"), Some("chilli flakes"))
        );
    }

    #[test]
    fn a_range_written_with_a_word_is_a_range_too() {
        // Before #167 this read as two of a Food called `to 3 cloves garlic`.
        assert_eq!(
            read("2 to 3 cloves garlic"),
            parts(Some("2 to 3"), Some("cloves"), Some("garlic"))
        );
        // #148 caught this as a choice and named no Food. It is a range of
        // one Food, and the Food is onions.
        assert_eq!(
            read("1 or 2 onions"),
            parts(Some("1 or 2"), None, Some("onions"))
        );
        for (range, single) in [
            ("2 ou 3 gousses d'ail", "3 gousses d'ail"),
            ("2 à 3 c. à s. d'huile d'olive", "3 c. à s. d'huile d'olive"),
            ("2 a 3 dientes de ajo", "3 dientes de ajo"),
            ("1 o 2 cebollas", "2 cebollas"),
        ] {
            let (amount, unit, target) = read(range).expect(range);
            let (_, single_unit, single_target) = read(single).expect(single);
            assert_eq!(
                (unit, target),
                (single_unit, single_target),
                "{range} reads as {single} does"
            );
            let words: Vec<&str> = range.split(' ').take(3).collect();
            assert_eq!(amount.as_deref(), Some(words.join(" ").as_str()));
        }
        // A choice between two measures is still a choice, not a range: a
        // Unit stands between the numbers.
        assert_eq!(
            read("4 g or 1 rounded tsp instant yeast"),
            parts(Some("4"), Some("g"), None)
        );
    }

    #[test]
    fn a_range_leaves_what_already_read_alone() {
        assert_eq!(
            read("1½ cups flour"),
            parts(Some("1½"), Some("cups"), Some("flour"))
        );
        assert_eq!(
            read("1 1/2 cups flour"),
            parts(Some("1 1/2"), Some("cups"), Some("flour"))
        );
        // A hyphen with a word after it is no range: the number measures the
        // word, and nothing here is an amount of two numbers. The line reads
        // as it did before #167.
        assert_eq!(
            read("1-inch piece ginger"),
            parts(None, None, Some("1-inch piece ginger"))
        );
    }

    #[test]
    fn a_range_is_scaled_and_converted_but_never_added_up() {
        // No single number, so nothing to add up on a shopping list and no
        // share of a Component (ADR 0016).
        assert_eq!(units::parse_amount("2-3"), None);
        assert_eq!(
            units::how_much_of(Some("2-3"), Some("cups"), Some("4"), Some("cups")),
            None
        );
        // Beneath the line it scales and converts at both ends (ADR 0060).
        let beneath = |scale| {
            units::measured_line(
                Some("½-1"),
                Some("cup"),
                scale,
                units::Measures::Metric,
                "en",
                None,
            )
        };
        assert_eq!(beneath(1.0), Some("about 120-240 ml".into()));
        assert_eq!(beneath(2.0), Some("about 240-470 ml".into()));
    }

    #[test]
    fn a_range_restated_after_a_slash_is_no_part_of_the_food() {
        assert_eq!(
            read("400-450 g / 0.9-1 lb onions"),
            parts(Some("400-450"), Some("g"), Some("onions"))
        );
    }

    #[test]
    fn a_stock_cube_or_a_bundle_is_counted_not_named() {
        // Both Beef Bourguignons, doubled word and all (#161).
        assert_eq!(
            read("3 cubes beef broth cubes"),
            parts(Some("3"), Some("cubes"), Some("beef broth cubes"))
        );
        assert_eq!(
            read("1 cube de bouillon"),
            parts(Some("1"), Some("cube"), Some("bouillon"))
        );
        assert_eq!(
            read("2 pastillas de caldo"),
            parts(Some("2"), Some("pastillas"), Some("caldo"))
        );
        assert_eq!(
            read("1 cubito de caldo de pollo"),
            parts(Some("1"), Some("cubito"), Some("caldo de pollo"))
        );
        // The Dan Dan Noodles, typed in by hand rather than imported.
        assert_eq!(
            read("2 bundles fresh wheat noodles"),
            parts(Some("2"), Some("bundles"), Some("fresh wheat noodles"))
        );
        // Still the Food it names when there is nothing to count.
        assert_eq!(read("cubes"), parts(None, None, Some("cubes")));
    }

    #[test]
    fn the_french_count_words_are_counted_not_named() {
        // Seen translating recipes into French (#181).
        assert_eq!(
            read("1 bloc de feta"),
            parts(Some("1"), Some("bloc"), Some("feta"))
        );
        assert_eq!(
            read("1 bouteille de vin rouge"),
            parts(Some("1"), Some("bouteille"), Some("vin rouge"))
        );
        assert_eq!(
            read("1 bouteille de vin rouge sec"),
            parts(Some("1"), Some("bouteille"), Some("vin rouge sec"))
        );
        for (line, amount, unit, food) in [
            ("1 barquette de fraises", "1", "barquette", "fraises"),
            ("1 brique de crème", "1", "brique", "crème"),
            ("1 tablette de chocolat", "1", "tablette", "chocolat"),
            ("2 blocs de feta", "2", "blocs", "feta"),
            ("2 bouteilles de vin", "2", "bouteilles", "vin"),
            ("2 barquettes de fraises", "2", "barquettes", "fraises"),
            ("2 briques de crème", "2", "briques", "crème"),
            ("2 tablettes de chocolat", "2", "tablettes", "chocolat"),
            ("1 botella de vino tinto", "1", "botella", "vino tinto"),
            ("2 botellas de vino", "2", "botellas", "vino"),
            ("1 tableta de chocolate", "1", "tableta", "chocolate"),
            ("2 tabletas de chocolate", "2", "tabletas", "chocolate"),
        ] {
            assert_eq!(
                read(line),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // Still the Food it names when there is nothing to count.
        assert_eq!(read("bouteille"), parts(None, None, Some("bouteille")));
    }

    #[test]
    fn a_few_is_no_amount_and_hides_no_unit() {
        // `quelques` counts nothing Kamosu can do arithmetic on, so it is
        // never the amount; it only stood in front of the Unit (#181).
        assert_eq!(
            read("quelques feuilles de menthe"),
            parts(None, Some("feuilles"), Some("menthe"))
        );
        assert_eq!(
            read("unas hojas de menta"),
            parts(None, Some("hojas"), Some("menta"))
        );
        assert_eq!(
            read("unos dientes de ajo"),
            parts(None, Some("dientes"), Some("ajo"))
        );
        // Before a number, `unos` is *about*, and the number is still the
        // amount rather than part of the Food.
        assert_eq!(
            read("unos 200 g de harina"),
            parts(Some("200"), Some("g"), Some("harina"))
        );
        assert_eq!(
            read("unas 3 hojas de laurel"),
            parts(Some("3"), Some("hojas"), Some("laurel"))
        );
    }

    #[test]
    fn the_count_words_that_already_read_still_do() {
        // What #181 must leave alone. `filet` stays a Unit: `un filet
        // d'huile d'olive` is a drizzle and reads right only that way.
        assert_eq!(
            read("2 filets de saumon"),
            parts(Some("2"), Some("filets"), Some("saumon"))
        );
        assert_eq!(
            read("1 filet d'huile d'olive"),
            parts(Some("1"), Some("filet"), Some("huile d'olive"))
        );
        assert_eq!(
            read("des feuilles de basilic"),
            parts(None, Some("feuilles"), Some("basilic"))
        );
        assert_eq!(
            read("1 cube de bouillon"),
            parts(Some("1"), Some("cube"), Some("bouillon"))
        );
        assert_eq!(
            read("2 c. à café de sel"),
            parts(Some("2"), Some("c. à café"), Some("sel"))
        );
        assert_eq!(
            read("1 boîte de tomates"),
            parts(Some("1"), Some("boîte"), Some("tomates"))
        );
    }

    #[test]
    fn a_generous_measure_is_still_a_measure() {
        // The lines #186 was filed from, and the ones its triage found.
        for (line, amount, unit, food) in [
            ("1 good pinch salt", "1", "pinch", "salt"),
            ("1 good handful fresh basil", "1", "handful", "fresh basil"),
            ("1 glug olive oil", "1", "glug", "olive oil"),
            ("1 bonne pincée de sel", "1", "pincée", "sel"),
            (
                "1 bonne poignée de basilic frais",
                "1",
                "poignée",
                "basilic frais",
            ),
            ("1 heaping tablespoon sugar", "1", "tablespoon", "sugar"),
            ("2 heaped tsp cumin", "2", "tsp", "cumin"),
            ("1 generous pinch salt", "1", "pinch", "salt"),
            ("1 heaping handful spinach", "1", "handful", "spinach"),
            ("1 buena pizca de sal", "1", "pizca", "sal"),
            ("1 big glug olive oil", "1", "glug", "olive oil"),
            ("2 glugs olive oil", "2", "glugs", "olive oil"),
            ("200 g good dark chocolate", "200", "g", "dark chocolate"),
            ("1 belle poignée d'épinards", "1", "poignée", "épinards"),
            ("1 scant cup sugar", "1", "cup", "sugar"),
            ("1 level tsp salt", "1", "tsp", "salt"),
            // As the real library writes it.
            (
                "8 ounces good-quality chocolate, semi-sweet",
                "8",
                "ounces",
                "chocolate",
            ),
        ] {
            assert_eq!(
                read(line),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // A size behind the praise goes too.
        assert_eq!(
            read("1 good big onion"),
            parts(Some("1"), None, Some("onion"))
        );
        // Straight before a Unit the praise goes with or without an amount.
        assert_eq!(
            read("une bonne pincée de sel"),
            parts(Some("1"), Some("pincée"), Some("sel"))
        );
        assert_eq!(
            read("a good pinch of salt"),
            parts(None, Some("pinch"), Some("salt"))
        );
        assert_eq!(
            read("bonne pincée de sel"),
            parts(None, Some("pincée"), Some("sel"))
        );
    }

    #[test]
    fn a_word_of_praise_stays_where_nothing_was_measured() {
        // The choice on #186: the word goes only after a measure, so
        // a name that opens with one keeps it.
        assert_eq!(
            read("poulet à la bonne femme"),
            parts(None, None, Some("poulet à la bonne femme"))
        );
        assert_eq!(
            read("good olive oil"),
            parts(None, None, Some("good olive oil"))
        );
        // And what #186 had to leave alone.
        assert_eq!(
            read("1 large handful cilantro"),
            parts(Some("1"), Some("handful"), Some("cilantro"))
        );
        assert_eq!(
            read("1 grosse poignée de coriandre"),
            parts(Some("1"), Some("poignée"), Some("coriandre"))
        );
        assert_eq!(
            read("1 filet d'huile d'olive"),
            parts(Some("1"), Some("filet"), Some("huile d'olive"))
        );
    }

    #[test]
    fn the_short_french_spoons_are_spoons() {
        // Seen translating recipes into French (#161).
        for (line, unit) in [
            ("1 c. à café de cassonade", "c. à café"),
            ("1 c. a cafe de cassonade", "c. a cafe"),
            ("1 cuil. à café de cassonade", "cuil. à café"),
            ("1 cuill. à café de cassonade", "cuill. à café"),
        ] {
            assert_eq!(read(line), parts(Some("1"), Some(unit), Some("cassonade")));
            assert_eq!(units::recognise(unit).map(|u| u.id), Some("teaspoon"));
        }
        for (line, unit) in [
            ("2 c. à soupe d'huile", "c. à soupe"),
            ("2 cuil. à soupe d'huile", "cuil. à soupe"),
            ("2 cuill. a soupe d'huile", "cuill. a soupe"),
        ] {
            assert_eq!(read(line), parts(Some("2"), Some(unit), Some("huile")));
            assert_eq!(units::recognise(unit).map(|u| u.id), Some("tablespoon"));
        }
    }

    #[test]
    fn what_follows_the_food_is_still_the_cooks_aside() {
        assert_eq!(read("garlic, minced"), parts(None, None, Some("garlic")));
        assert_eq!(
            read("1 tbsp olive oil, plus more for drizzling"),
            parts(Some("1"), Some("tbsp"), Some("olive oil"))
        );
        assert_eq!(
            read("2 onions (about 300 g), finely chopped"),
            parts(Some("2"), None, Some("onions"))
        );
        // Nothing before the comma measures anything, so nothing after it is
        // read as the thing measured.
        assert_eq!(read(", Salt and pepper"), None);
        // A Unit with nothing at all to measure is still the Food it names.
        assert_eq!(read("cloves"), parts(None, None, Some("cloves")));
    }

    #[test]
    fn to_taste_is_no_part_of_the_food() {
        // The corpus's own lines: Crouton filed the phrase at the front (#163).
        for (line, food) in [
            ("to taste sea salt", "sea salt"),
            ("to taste pepper", "pepper"),
            ("to taste Salt and pepper", "Salt and pepper"),
            (
                "to taste Freshly ground black pepper",
                "Freshly ground black pepper",
            ),
            ("to taste Blue cheese", "Blue cheese"),
            ("to taste Grated old gouda", "Grated old gouda"),
            // At the end, it reads as the same line would without it.
            ("salt and pepper to taste", "salt and pepper"),
            ("sel au goût", "sel"),
            ("poivre selon le goût", "poivre"),
            ("à volonté sel", "sel"),
            ("sal al gusto", "sal"),
            ("pimienta a gusto", "pimienta"),
        ] {
            assert_eq!(read(line), parts(None, None, Some(food)), "{line}");
        }
        assert_eq!(read("salt and pepper to taste"), read("salt and pepper"));
        assert_eq!(
            read("2 tbsp olive oil to taste"),
            parts(Some("2"), Some("tbsp"), Some("olive oil"))
        );
        // Nothing left once the phrase is gone, so nothing is named.
        assert_eq!(read("to taste"), None);
        assert_eq!(read("2 tbsp to taste"), read("2 tbsp"));
        assert_eq!(read("cloves to taste"), read("cloves"));
        assert_eq!(read("cloves to taste"), parts(None, None, Some("cloves")));
        // Already right inside brackets, and still so.
        assert_eq!(
            read("black pepper (to taste)"),
            parts(None, None, Some("black pepper"))
        );
    }

    #[test]
    fn a_food_is_never_only_describing_words() {
        // The two corpus lines, where the comma cut the food off (#163).
        assert_eq!(
            read("1 1/2 lb boneless, skinless chicken thighs, cut into 1-inch pieces"),
            parts(
                Some("1 1/2"),
                Some("lb"),
                Some("boneless, skinless chicken thighs")
            )
        );
        assert_eq!(
            read("2 , boneless, skinless chicken breasts, trimmed (8-ounce)"),
            parts(Some("2"), None, Some("boneless, skinless chicken breasts"))
        );
        // The cook's aside past the comma, where the measure named no food
        // before it, is not a Food (#160 made this possible).
        assert_eq!(
            read("4 cloves, minced"),
            parts(Some("4"), Some("cloves"), None)
        );
        assert_eq!(
            read("2 tablespoons, divided"),
            parts(Some("2"), Some("tablespoons"), None)
        );
        assert_eq!(read("1 lb boneless"), parts(Some("1"), Some("lb"), None));
        assert_eq!(
            read("1 cup finely chopped"),
            parts(Some("1"), Some("cup"), None)
        );
        assert_eq!(
            read("500 g, désossées"),
            parts(Some("500"), Some("g"), None)
        );
        assert_eq!(
            read("2 gousses, hachées"),
            parts(Some("2"), Some("gousses"), None)
        );
        assert_eq!(
            read("2 dientes, picados"),
            parts(Some("2"), Some("dientes"), None)
        );
        // A describing word before the cook's aside is not the start of a
        // name: the run carries on past a comma only into another one.
        assert_eq!(
            read("1 lb boneless, cut into 1-inch pieces"),
            parts(Some("1"), Some("lb"), None)
        );
        assert_eq!(
            read("1 lb boneless, skinless, cut into pieces"),
            parts(Some("1"), Some("lb"), None)
        );
        assert_eq!(
            read("2 cups cooked, rice"),
            parts(Some("2"), Some("cups"), None)
        );
        // Neither a coffee nor a sauce is a describing word.
        assert_eq!(read("1 cortado"), parts(Some("1"), None, Some("cortado")));
        assert_eq!(
            read("2 tbsp picada"),
            parts(Some("2"), Some("tbsp"), Some("picada"))
        );
        // A describing word beside a food is still part of its name.
        assert_eq!(
            read("2 cloves minced garlic"),
            parts(Some("2"), Some("cloves"), Some("minced garlic"))
        );
        assert_eq!(
            read("1 lb boneless chicken thighs"),
            parts(Some("1"), Some("lb"), Some("boneless chicken thighs"))
        );
    }

    #[test]
    fn a_unit_is_never_left_standing_as_the_food() {
        // Where the comma leaves nothing to name, the Reading names nothing
        // rather than promoting the Unit into a Food (ADR 0002).
        assert_eq!(read("1 cup,"), parts(Some("1"), Some("cup"), None));
        assert_eq!(
            read("2 tbsp, (to taste)"),
            parts(Some("2"), Some("tbsp"), None)
        );
    }

    #[test]
    fn a_measure_restated_after_a_slash_is_no_part_of_the_food() {
        // The Katsu curry, RecipeTin Eats style, and its French Translation
        // (#182).
        for (line, amount, unit, food) in [
            ("400 g / 0.9 lb onion", "400", "g", "onion"),
            ("250 g / 0.6lb potato (peeled)", "250", "g", "potato"),
            (
                "230 g / 0.5lb House Vermont Curry",
                "230",
                "g",
                "House Vermont Curry",
            ),
            ("400 g/0.9 lb onion", "400", "g", "onion"),
            ("400 g /0.9lb onion", "400", "g", "onion"),
            (
                "250 g / 0,6 lb de pommes de terre",
                "250",
                "g",
                "pommes de terre",
            ),
            (
                "230 g / 0,5 lb de roux de curry",
                "230",
                "g",
                "roux de curry",
            ),
            ("1 cup / 250 ml milk", "1", "cup", "milk"),
            ("1 1/2 cups / 375 ml stock", "1 1/2", "cups", "stock"),
            (
                "2 tbsp / 30 ml olive oil, divided",
                "2",
                "tbsp",
                "olive oil",
            ),
            ("1 cup / 240 ml / 8 fl oz water", "1", "cup", "water"),
            ("100 g / 1 stick butter", "100", "g", "butter"),
            ("2 tbsp / 3 cloves garlic", "2", "tbsp", "garlic"),
        ] {
            assert_eq!(
                read(line),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // A slash with no measure after it still joins two Foods.
        assert_eq!(read("salt/pepper"), parts(None, None, Some("salt/pepper")));
        assert_eq!(
            read("salt / pepper"),
            parts(None, None, Some("salt / pepper"))
        );
        assert_eq!(
            read("1 tsp salt/pepper"),
            parts(Some("1"), Some("tsp"), Some("salt/pepper"))
        );
        // Stood apart only where a restated measure is then left out, so a
        // Food is never respaced.
        assert_eq!(
            read("1 tsp salt/2 tsp pepper"),
            parts(Some("1"), Some("tsp"), Some("salt/2 tsp pepper"))
        );
        assert_eq!(read("Salt/1 tsp"), parts(None, None, Some("Salt/1 tsp")));
        // A fraction is still a fraction.
        assert_eq!(
            read("1/2 cup sugar"),
            parts(Some("1/2"), Some("cup"), Some("sugar"))
        );
    }

    #[test]
    fn the_us_quart_is_a_unit() {
        // The Fusilli all'assassina and its French line (#182).
        for (line, unit, food) in [
            ("1 USqt Water", "USqt", "Water"),
            ("1 USqt d'eau", "USqt", "eau"),
            ("1 US qt water", "US qt", "water"),
            ("2 qt chicken stock", "qt", "chicken stock"),
            ("2 qts chicken stock", "qts", "chicken stock"),
            ("1 US quart water", "US quart", "water"),
        ] {
            let amount = &line[..1];
            assert_eq!(
                read(line),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
            assert_eq!(units::recognise(unit).map(|u| u.id), Some("quart"));
        }
        // In French a bare `quart` is a quarter, never a measure.
        assert_eq!(written("Laisser reposer 1 quart d'heure."), vec![]);
        assert_eq!(
            written("Bring 2 qt water to a boil."),
            vec![("2 qt", Some("water".into()))]
        );
    }

    fn written(text: &str) -> Vec<(&str, Option<String>)> {
        amounts_in_step(text, crate::language::UNKNOWN)
            .into_iter()
            .map(|amount| (amount.written(text), amount.food.clone()))
            .collect()
    }

    #[test]
    fn a_step_gives_up_every_amount_with_a_unit_kamosu_converts() {
        // The chicken parm's second step (#150).
        let text = "Whisk 2 large eggs in a small bowl with a fork to combine. Mix together 3 oz. Parmesan, finely grated (½ cup), 1 cup panko, a pinch of kosher salt, and a pinch of freshly ground pepper in another small bowl.";
        assert_eq!(
            written(text),
            vec![
                ("3 oz.", Some("Parmesan".into())),
                ("½ cup", None),
                ("1 cup", Some("panko".into())),
            ]
        );
        let first = &amounts_in_step(text, "en")[0];
        assert_eq!((first.amount.as_str(), first.unit.as_str()), ("3", "oz."));
    }

    #[test]
    fn a_number_without_a_convertible_unit_is_not_an_amount() {
        let text = "Place 1 lb. ground chicken on it, leaving 1\"–2\" border. Bake 28–35 minutes, then 2 more minutes; scatter 8 oz. mozzarella, coarsely grated (1–1½ cups), on top at 425°.";
        // The range in brackets is one amount, and scales at both ends
        // (#841).
        assert_eq!(
            written(text),
            vec![
                ("1 lb.", Some("ground chicken".into())),
                ("8 oz.", Some("mozzarella".into())),
                ("1–1½ cups", None),
            ]
        );
    }

    #[test]
    fn what_an_amount_measures_ends_where_the_sentence_moves_on() {
        // Without the stop, this cup would run on to the flour and be weighed
        // as flour.
        assert_eq!(
            written("Add 1 cup of water to the flour."),
            vec![("1 cup", Some("water".into()))]
        );
        assert_eq!(
            written("Spread 1½ cups homemade or store-bought marinara sauce over."),
            vec![(
                "1½ cups",
                Some("homemade or store-bought marinara sauce".into())
            )]
        );
        // A Step's decimal comma stays inside its word, and one further on
        // only ends the Food (#180).
        assert_eq!(
            written("Ajoutez 1,2 kg de viande, 1,5 dl de lait."),
            vec![
                ("1,2 kg", Some("viande".into())),
                ("1,5 dl", Some("lait".into()))
            ]
        );
    }

    #[test]
    fn a_full_stop_is_not_part_of_the_unit() {
        assert_eq!(written("Add 2 cups. Stir well."), vec![("2 cups", None)]);
        assert_eq!(written("Add 1 cup."), vec![("1 cup", None)]);
        // An abbreviation keeps its dot even at a sentence's end, since
        // `3 oz. Parmesan` looks exactly like it. What it then names, `Stir`,
        // is no Ingredient Line, so it joins to nothing.
        assert_eq!(written("Add 1 lb. Stir.")[0].0, "1 lb.");
        assert_eq!(
            written("Scatter 2 Tbsp. all-purpose flour over."),
            vec![("2 Tbsp.", Some("all-purpose flour".into()))]
        );
    }

    #[test]
    fn french_amounts_are_read_with_their_own_units_and_glue() {
        assert_eq!(
            written("Ajouter 1 c. à s. d'huile puis 200 g de farine et 1 1/2 cup de lait."),
            vec![
                ("1 c. à s.", Some("huile".into())),
                ("200 g", Some("farine".into())),
                ("1 1/2 cup", Some("lait".into())),
            ]
        );
    }

    #[test]
    fn an_accented_word_spelt_like_a_joining_word_is_part_of_the_name() {
        // Tea, and diced pieces, in French (#213).
        assert_eq!(read("1 thé vert"), parts(Some("1"), None, Some("thé vert")));
        assert_eq!(read("thé matcha"), parts(None, None, Some("thé matcha")));
        assert_eq!(
            read("1 Thé Earl Grey"),
            parts(Some("1"), None, Some("Thé Earl Grey"))
        );
        assert_eq!(
            read("2 sachets de thé noir"),
            parts(Some("2"), Some("sachets"), Some("thé noir"))
        );
        assert_eq!(
            read("200 ml de thé"),
            parts(Some("200"), Some("ml"), Some("thé"))
        );
        assert_eq!(
            read("1 sachet de thé"),
            parts(Some("1"), Some("sachet"), Some("thé"))
        );
        assert_eq!(read("thé"), parts(None, None, Some("thé")));
        assert_eq!(
            read("1 c. à c. thé de kombu"),
            parts(Some("1"), Some("c. à c."), Some("thé de kombu"))
        );
        assert_eq!(
            read("100 g de dés de jambon"),
            parts(Some("100"), Some("g"), Some("dés de jambon"))
        );
        assert_eq!(
            read("1 boîte de dés de tomates"),
            parts(Some("1"), Some("boîte"), Some("dés de tomates"))
        );
        assert_eq!(
            read("1 dé de beurre"),
            parts(Some("1"), None, Some("dé de beurre"))
        );
        // Capitals and punctuation change nothing.
        assert_eq!(
            read("2 sachets de THÉ, bio"),
            parts(Some("2"), Some("sachets"), Some("THÉ"))
        );
    }

    #[test]
    fn an_accent_typed_as_its_own_character_reads_as_the_one_character_spelling() {
        // Some keyboards write an accented letter as the letter and then the
        // accent. The name is the same name either way, byte for byte (#230).
        assert_eq!(
            read("1 sel rose\u{301}"),
            parts(Some("1"), None, Some("sel rosé"))
        );
        assert_eq!(
            read("200 ml de the\u{301}"),
            parts(Some("200"), Some("ml"), Some("thé"))
        );
        assert_eq!(
            read("1 sachet de the\u{301}"),
            parts(Some("1"), Some("sachet"), Some("thé"))
        );
        assert_eq!(read("the\u{301}"), parts(None, None, Some("thé")));
        assert_eq!(
            read("1 the\u{301} vert"),
            parts(Some("1"), None, Some("thé vert"))
        );
        assert_eq!(
            read("2 cre\u{300}me bru\u{302}le\u{301}e"),
            parts(Some("2"), None, Some("crème brûlée"))
        );
        // Punctuation after the accent still goes, and the accent stays.
        assert_eq!(
            read("1 pa\u{302}te\u{301},"),
            parts(Some("1"), None, Some("pâté"))
        );
        assert_eq!(
            read("1 sel rose\u{301}."),
            parts(Some("1"), None, Some("sel rosé"))
        );
        assert_eq!(
            read("1 sel rosé."),
            parts(Some("1"), None, Some("sel rosé"))
        );
        assert_eq!(
            read("1 sel rosé,"),
            parts(Some("1"), None, Some("sel rosé"))
        );
        // An accent no single character holds is kept as it was typed.
        assert_eq!(
            read("1 sel x\u{303}"),
            parts(Some("1"), None, Some("sel x\u{303}"))
        );
    }

    #[test]
    fn a_spoon_for_tea_is_a_teaspoon() {
        // What Quebec calls the teaspoon. Its `thé` is part of the Unit, and
        // was dropped as an article until #213 kept it.
        for (line, unit) in [
            ("1 cuillère à thé de sel", "cuillère à thé"),
            ("1 cuillere a the de sel", "cuillere a the"),
            ("1 c. à thé de sel", "c. à thé"),
        ] {
            assert_eq!(read(line), parts(Some("1"), Some(unit), Some("sel")));
            assert_eq!(units::recognise(unit).map(|u| u.id), Some("teaspoon"));
        }
        assert_eq!(
            read("2 cuillères à thé de vanille"),
            parts(Some("2"), Some("cuillères à thé"), Some("vanille"))
        );
    }

    #[test]
    fn a_joining_word_without_the_accent_is_still_dropped() {
        // An unaccented `the` is what an English article looks like, so a
        // cook who leaves the accent off tea corrects the line (#213).
        assert_eq!(read("the salt"), parts(None, None, Some("salt")));
        assert_eq!(read("1 the vert"), parts(Some("1"), None, Some("vert")));
        assert_eq!(
            read("100 g des tomates"),
            parts(Some("100"), Some("g"), Some("tomates"))
        );
        assert_eq!(
            read("2 cups of the flour"),
            parts(Some("2"), Some("cups"), Some("flour"))
        );
        // `à` joins only because its accent is folded away, and still does.
        assert_eq!(
            read("2 à 3 tomates"),
            parts(Some("2 à 3"), None, Some("tomates"))
        );
        assert_eq!(
            read("1 pâte à tarte"),
            parts(Some("1"), None, Some("pâte à tarte"))
        );
    }

    #[test]
    fn a_unit_and_a_size_match_with_their_accents_or_without() {
        assert_eq!(
            read("1 pincée de sel"),
            parts(Some("1"), Some("pincée"), Some("sel"))
        );
        assert_eq!(
            read("1 pincee de sel"),
            parts(Some("1"), Some("pincee"), Some("sel"))
        );
        assert_eq!(
            read("1 gros dé de beurre"),
            parts(Some("1"), None, Some("dé de beurre"))
        );
    }

    #[test]
    fn a_measure_after_a_colon_measures_the_food_before_it() {
        // The layout French recipe sites and meal kits write (#207). Each
        // line reads as its amount-first twin does.
        assert_eq!(
            read("Oignon jaune : 2"),
            parts(Some("2"), None, Some("Oignon jaune"))
        );
        assert_eq!(
            read("Eau : 800 ml"),
            parts(Some("800"), Some("ml"), Some("Eau"))
        );
        assert_eq!(
            read("Oignon frit : 1 sachet"),
            parts(Some("1"), Some("sachet"), Some("Oignon frit"))
        );
        assert_eq!(
            read("Paupiette de dinde : 4"),
            parts(Some("4"), None, Some("Paupiette de dinde"))
        );
        assert_eq!(
            read("Crème : 200 g"),
            parts(Some("200"), Some("g"), Some("Crème"))
        );
        // A Unit standing before the colon is still the Unit.
        assert_eq!(
            read("Gousse d'ail : 2"),
            parts(Some("2"), Some("Gousse"), Some("ail"))
        );
        // No space before the colon, as English writes it.
        assert_eq!(
            read("Water: 800 ml"),
            parts(Some("800"), Some("ml"), Some("Water"))
        );
    }

    #[test]
    fn a_measure_after_a_colon_reads_as_it_does_at_the_start_of_a_line() {
        // A decimal comma (#180), a range (#167) and Units of several words.
        assert_eq!(
            read("Oignon rouge : 0,5"),
            parts(Some("0,5"), None, Some("Oignon rouge"))
        );
        assert_eq!(
            read("Gingembre : 1 à 3 cm"),
            parts(Some("1 à 3"), Some("cm"), Some("Gingembre"))
        );
        assert_eq!(
            read("Farine : 2 c. à soupe"),
            parts(Some("2"), Some("c. à soupe"), Some("Farine"))
        );
        assert_eq!(
            read("Vinaigre : 4 cuillères à soupe"),
            parts(Some("4"), Some("cuillères à soupe"), Some("Vinaigre"))
        );
        for (food_first, amount_first) in [
            ("Oignon rouge : 0,5", "0,5 Oignon rouge"),
            ("Gingembre : 1 à 3 cm", "1 à 3 cm de Gingembre"),
            ("Farine : 2 c. à soupe", "2 c. à soupe de Farine"),
            (
                "Vinaigre : 4 cuillères à soupe",
                "4 cuillères à soupe de Vinaigre",
            ),
            ("Eau : 800 ml", "800 ml d'Eau"),
            ("Aneth : Quelques brins", "Quelques brins d'Aneth"),
        ] {
            assert_eq!(read(food_first), read(amount_first), "{food_first}");
        }
        // *A few* is no amount, and the Unit behind it is still a Unit (#181).
        assert_eq!(
            read("Aneth : Quelques brins"),
            parts(None, Some("brins"), Some("Aneth"))
        );
        // An article is no amount either, and what follows it is the Unit.
        assert_eq!(
            read("Huile d'olive : un filet"),
            read("un filet d'Huile d'olive")
        );
        assert_eq!(
            read("Sel : 1 bonne pincée"),
            parts(Some("1"), Some("pincée"), Some("Sel"))
        );
        // A measure restated after a slash is one measure (#182).
        assert_eq!(
            read("Beurre : 100 g / 3.5 oz"),
            parts(Some("100"), Some("g"), Some("Beurre"))
        );
        assert_eq!(
            read("Sel : bonne pincée"),
            parts(None, Some("pincée"), Some("Sel"))
        );
        // Words after the measure that only describe are the cook's aside.
        assert_eq!(
            read("Ail : 2 gousses hachées"),
            parts(Some("2"), Some("gousses"), Some("Ail"))
        );
        assert_eq!(
            read("Oeufs : 2 gros"),
            parts(Some("2"), None, Some("Oeufs"))
        );
        // A name that ends in a number is no half of a ratio.
        assert_eq!(
            read("Farine T45 : 200 g"),
            parts(Some("200"), Some("g"), Some("Farine T45"))
        );
        // The cook's aside after a comma stays an aside.
        assert_eq!(
            read("Eau : 800 ml, tiède"),
            parts(Some("800"), Some("ml"), Some("Eau"))
        );
    }

    #[test]
    fn words_after_a_colon_that_measure_nothing_leave_the_food_before_it() {
        assert_eq!(
            read("Sel & Poivre : À convenance"),
            parts(None, None, Some("Sel & Poivre"))
        );
        assert_eq!(read("Sel : au goût"), parts(None, None, Some("Sel")));
        assert_eq!(
            read("Tomates : pelées et hachées"),
            parts(None, None, Some("Tomates"))
        );
        // A size or how warm it is names nothing either (#185).
        assert_eq!(read("Eau : tiède"), parts(None, None, Some("Eau")));
        assert_eq!(read("Oeufs : gros"), parts(None, None, Some("Oeufs")));
        // `à convenance` is dropped without a colon too, as `to taste` is.
        assert_eq!(read("Sel à convenance"), parts(None, None, Some("Sel")));
    }

    #[test]
    fn a_label_before_a_colon_is_no_part_of_the_reading() {
        // What follows the colon names a Food, so what stands before it is a
        // heading the site printed on the line (#207).
        assert_eq!(
            read("Ingrédients du placard : sel"),
            parts(None, None, Some("sel"))
        );
        assert_eq!(
            read("Assaisonnement & matières grasses : sel"),
            parts(None, None, Some("sel"))
        );
        assert_eq!(read("votre placard : Sel"), parts(None, None, Some("Sel")));
        assert_eq!(read("Optional: A splash of beer"), read("A splash of beer"));
        assert_eq!(
            read("Pour la sauce : 2 c. à soupe de miel"),
            parts(Some("2"), Some("c. à soupe"), Some("miel"))
        );
        // A Unit with no amount and no *quelques* is a name: cloves, the spice.
        assert_eq!(read("Spices: cloves"), parts(None, None, Some("cloves")));
    }

    #[test]
    fn a_colon_that_cuts_nothing_leaves_the_line_as_it_was() {
        // A heading with nothing after it.
        assert_eq!(
            read("For the sauce:"),
            parts(None, None, Some("For the sauce"))
        );
        // A ratio.
        assert_eq!(
            read("200 ml de sirop 1:1"),
            parts(Some("200"), Some("ml"), Some("sirop 1:1"))
        );
        assert_eq!(read("sirop 1:1"), parts(None, None, Some("sirop 1:1")));
        // A line that opens with its amount keeps it.
        assert_eq!(
            read("1 tsp EACH: Dijon Mustard and Honey"),
            parts(
                Some("1"),
                Some("tsp"),
                Some("EACH: Dijon Mustard and Honey")
            )
        );
        // A measure the reader cannot place is no reason to drop the Food.
        // A number against a Unit of the open set is one: only the closed
        // set is read glued (#208).
        assert_eq!(
            read("Levure : 2sachets"),
            parts(None, None, Some("Levure : 2sachets"))
        );
        assert_eq!(
            read("https://example.com/recipe"),
            parts(None, None, Some("https://example.com/recipe"))
        );
        // An amount in a Unit the reader does not know may measure either
        // side of the colon, so neither is dropped.
        assert_eq!(
            read("High: 3-4 hours"),
            parts(None, None, Some("High: 3-4 hours"))
        );
        assert_eq!(
            read("Mozzarella : 1 boule"),
            parts(None, None, Some("Mozzarella : 1 boule"))
        );
        // Nor is anything dropped where words follow the measure with
        // nothing joining them: they may describe the butter or be the Food.
        assert_eq!(
            read("Beurre : 50 g fondu"),
            parts(None, None, Some("Beurre : 50 g fondu"))
        );
        // Nor is the label dropped where what follows names no Food.
        assert_eq!(read("Matière grasse : beurre ou huile"), None);
        // A measure at the end of a line the colon left whole is left too.
        assert_eq!(
            read("Sucre : 100 + 20 g"),
            parts(None, None, Some("Sucre : 100 + 20 g"))
        );
        // A sentence under a heading is a step, read as it was.
        assert_eq!(
            read("Add Garlic: Once the onions are translucent, add the garlic."),
            None
        );
        // Inside brackets a colon is the cook's aside, as all of it is.
        assert_eq!(
            read("¾ cup desiccated coconut (US: finely shredded unsweetened coconut)"),
            parts(Some("¾"), Some("cup"), Some("desiccated coconut"))
        );
    }

    #[test]
    fn an_amount_and_its_unit_at_the_end_of_a_line_are_its_measure() {
        assert_eq!(
            read("Pâtes orzo 200 g"),
            parts(Some("200"), Some("g"), Some("Pâtes orzo"))
        );
        assert_eq!(
            read("Ail 1 gousse"),
            parts(Some("1"), Some("gousse"), Some("Ail"))
        );
        assert_eq!(
            read("Crème fraîche épaisse 80 g"),
            parts(Some("80"), Some("g"), Some("Crème fraîche épaisse"))
        );
        assert_eq!(
            read("Salade verte 50 g"),
            parts(Some("50"), Some("g"), Some("Salade verte"))
        );
        for (food_first, amount_first) in [
            ("Pâtes orzo 200 g", "200 g de Pâtes orzo"),
            ("Ail 1 gousse", "1 gousse d'Ail"),
            ("Farine 2 c. à soupe", "2 c. à soupe de Farine"),
            ("Gingembre 1 à 3 cm", "1 à 3 cm de Gingembre"),
            ("Lait 1 1/2 l", "1 1/2 l de Lait"),
            ("Oignon rouge 0,5 kg", "0,5 kg d'Oignon rouge"),
        ] {
            assert_eq!(read(food_first), read(amount_first), "{food_first}");
        }
        // A label and a trailing measure on one line.
        assert_eq!(
            read("Placard : Sel 2 g"),
            parts(Some("2"), Some("g"), Some("Sel"))
        );
    }

    #[test]
    fn a_bare_number_at_the_end_of_a_line_stays_in_the_name() {
        // Without a Unit behind it the number is as likely part of the name,
        // and these all are (#207).
        for name in [
            "Oignon 1",
            "Pastis 51",
            "flour type 55",
            "farine T45",
            "pasta no. 5",
            "Vitamin B12",
        ] {
            assert_eq!(read(name), parts(None, None, Some(name)), "{name}");
        }
        // A line that opens with its amount is not turned round.
        assert_eq!(
            read("2 bouteilles de bière 33 cl"),
            parts(Some("2"), Some("bouteilles"), Some("bière 33 cl"))
        );
        // Nor is a sentence that happens to end in a measure.
        assert_eq!(read("Pour over enough stock to cover by 2 cm"), None);
        // Nor is one whose last word before the measure only joins: the
        // measure there describes the Food and is not how much to buy.
        assert_eq!(
            read("Oeufs de 60 g"),
            parts(None, None, Some("Oeufs de 60 g"))
        );
    }

    #[test]
    fn an_amount_written_against_its_unit_reads_as_it_does_with_a_space() {
        // The three lines a cook retyped amount-first and still lost (#208).
        assert_eq!(
            read("100g Crème"),
            parts(Some("100"), Some("g"), Some("Crème"))
        );
        assert_eq!(
            read("180g de Poitrine fumée"),
            parts(Some("180"), Some("g"), Some("Poitrine fumée"))
        );
        assert_eq!(
            read("800ml d'Eau"),
            parts(Some("800"), Some("ml"), Some("Eau"))
        );
        for (glued, spaced) in [
            ("100g flour", "100 g flour"),
            ("2L water", "2 L water"),
            ("250mL milk", "250 mL milk"),
            ("1.5kg potatoes", "1.5 kg potatoes"),
            ("1,5kg de pommes de terre", "1,5 kg de pommes de terre"),
            ("1/2tsp salt", "1/2 tsp salt"),
            ("½tsp salt", "½ tsp salt"),
            ("100gr de farine", "100 gr de farine"),
            ("2càs d'huile", "2 càs d'huile"),
            ("1cup sugar", "1 cup sugar"),
            ("2tbsp honey", "2 tbsp honey"),
            // Sizing a container (#735).
            ("400g can tomatoes", "400 g can tomatoes"),
            // An amount of several words, its last one against the Unit.
            ("1 1/2tsp salt", "1 1/2 tsp salt"),
            ("200-250g de farine", "200-250 g de farine"),
            ("2 to 3tbsp oil", "2 to 3 tbsp oil"),
            ("quelques 200g de farine", "quelques 200 g de farine"),
            // With a measure restated after a slash (#182).
            ("400g/0.9lb onion", "400 g/0.9lb onion"),
            // After a colon and at the end of a line (#207).
            ("Poitrine fumée : 180g", "Poitrine fumée : 180 g"),
            ("Crème : 100g", "Crème : 100 g"),
            ("Eau : 800ml, tiède", "Eau : 800 ml, tiède"),
            ("Pâtes orzo 200g", "Pâtes orzo 200 g"),
            ("Placard : Sel 2g", "Placard : Sel 2 g"),
        ] {
            let twin = read(spaced);
            assert!(
                twin.as_ref().is_some_and(|(_, unit, _)| unit.is_some()),
                "{spaced}"
            );
            assert_eq!(read(glued), twin, "{glued}");
        }
        assert_eq!(
            read("Poitrine fumée : 180g"),
            parts(Some("180"), Some("g"), Some("Poitrine fumée"))
        );
    }

    #[test]
    fn a_number_against_anything_but_a_convertible_unit_stays_in_the_name() {
        // Only the closed set counts, so a name that opens with a number is
        // left whole (#208).
        for name in [
            "7up",
            "3D pasta",
            "100% rye flour",
            "3oeufs",
            "2x eggs",
            "2cm piece ginger",
            "2sachets de levure",
            "T45 flour",
        ] {
            assert_eq!(read(name), parts(None, None, Some(name)), "{name}");
        }
        // A size that is not where an amount is read is not cut into one.
        // Before a container it is the container's size, and goes (#752).
        assert_eq!(
            read("1 400g tin tomatoes"),
            parts(Some("1"), Some("tin"), Some("tomatoes"))
        );
        assert_eq!(
            read("1 tin tomatoes 400g"),
            parts(Some("1"), Some("tin"), Some("tomatoes 400g"))
        );
        assert_eq!(
            read("Oeufs de 60g"),
            parts(None, None, Some("Oeufs de 60g"))
        );
    }

    #[test]
    fn the_short_french_spoons_and_a_pinch_are_units() {
        for (line, amount, unit, food, twin) in [
            ("2 cs de crme fraiche", "2", "cs", "crme fraiche", "c. à s."),
            ("1 c.s. d'huile", "1", "c.s.", "huile", "c. à s."),
            ("2 cc de sucre", "2", "cc", "sucre", "c. à c."),
            // `the` is dropped as a joining word, which is #213's fault.
            ("1 c.c. the de kombu", "1", "c.c.", "kombu", "c. à c."),
        ] {
            assert_eq!(read(line), parts(Some(amount), Some(unit), Some(food)));
            let (short, long) = (units::recognise(unit), units::recognise(twin));
            assert_eq!(short.map(|u| u.id), long.map(|u| u.id), "{line}");
            assert!(short.is_some(), "{line}");
        }
        assert_eq!(
            read("1 pince de piment doux"),
            parts(Some("1"), Some("pince"), Some("piment doux"))
        );
        // The accepted cost: a crab's claws are pinches of crab.
        assert_eq!(
            read("2 pinces de crabe"),
            parts(Some("2"), Some("pinces"), Some("crabe"))
        );
    }

    #[test]
    fn a_lone_t_after_an_amount_is_a_spoon_and_its_case_says_which() {
        for (line, unit, food, spoon) in [
            ("1 t Instant Yeast", "t", "Instant Yeast", "teaspoon"),
            ("1 t. salt", "t.", "salt", "teaspoon"),
            ("1 T sugar", "T", "sugar", "tablespoon"),
            ("1 T. sugar", "T.", "sugar", "tablespoon"),
            ("1T sugar", "T", "sugar", "tablespoon"),
        ] {
            assert_eq!(read(line), parts(Some("1"), Some(unit), Some(food)));
            assert_eq!(units::recognise(unit).map(|u| u.id), Some(spoon), "{line}");
        }
        // Every other spelling stays blind to case.
        for (line, unit, food) in [
            ("1 Tbsp sugar", "Tbsp", "sugar"),
            ("1 TBSP sugar", "TBSP", "sugar"),
            ("1 tasse de lait", "tasse", "lait"),
        ] {
            assert_eq!(read(line), parts(Some("1"), Some(unit), Some(food)));
        }
        // With no amount before it the letter is part of a name.
        assert_eq!(
            read("T bone steak"),
            parts(None, None, Some("T bone steak"))
        );
        assert_eq!(
            read("Viande : un T bone"),
            parts(Some("1"), None, Some("T bone"))
        );
    }

    #[test]
    fn a_lone_c_or_hash_after_an_amount_is_a_cup_or_a_pound() {
        // The shorthand of old American recipe cards (#326).
        for (line, amount, unit, food, id) in [
            ("3/4 c brown sugar", "3/4", "c", "brown sugar", "cup"),
            ("1 c. flour", "1", "c.", "flour", "cup"),
            ("2 C milk", "2", "C", "milk", "cup"),
            ("1c sugar", "1", "c", "sugar", "cup"),
            ("¼ # butter", "¼", "#", "butter", "pound"),
        ] {
            assert_eq!(
                read(line),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
            assert_eq!(units::recognise(unit).map(|u| u.id), Some(id), "{line}");
        }
        // Every French spoon stays a spoon, the ones Kamosu lists by name
        // and the ones it does not: `à` after the letter says *cuillère*.
        assert_eq!(
            read("1 c. à soupe d'huile"),
            parts(Some("1"), Some("c. à soupe"), Some("huile"))
        );
        assert_eq!(
            read("2 c à s de sucre"),
            parts(Some("2"), Some("c à s"), Some("sucre"))
        );
        let unit = |line: &str| read_line(line, "fr").and_then(|reading| reading.unit);
        for line in [
            "1 c. à dessert de miel",
            // Written with no `à`, or with no spoon's name at all.
            "1 c. soupe d'huile",
            "2 c. café de sel",
            "1 c thé de vanille",
            "1 c. de sel",
            "1 c. d'huile",
        ] {
            assert_eq!(unit(line), None, "{line}");
        }
        // With no amount before it the letter is part of a name.
        assert_eq!(read("c flour"), parts(None, None, Some("c flour")));
        assert_eq!(unit("# butter"), None);
    }

    #[test]
    fn a_lone_c_in_a_step_is_no_cup() {
        // An oven written `180 C` is a temperature, not a hundred and eighty
        // cups (#326).
        assert!(amounts_in_step("Bake at 180 C for 20 minutes.", "en").is_empty());
        assert!(amounts_in_step("Add 1 c sugar.", "en").is_empty());
    }

    #[test]
    fn a_little_opening_a_line_is_dropped() {
        for (line, food) in [
            ("un peu de sirop d'érable", "sirop d'érable"),
            ("un peu d'huile", "huile"),
            ("Un peu d\u{2019}huile", "huile"),
            ("a little maple syrup", "maple syrup"),
            ("a bit of salt", "salt"),
            ("un poco de sal", "sal"),
        ] {
            assert_eq!(read(line), read(food), "{line}");
            assert_eq!(read(line), parts(None, None, Some(food)), "{line}");
        }
        // Only the whole phrase, at the start, with no amount before it.
        assert_eq!(
            read("1 little gem lettuce"),
            parts(Some("1"), None, Some("little gem lettuce"))
        );
        assert_eq!(read("peu de sel"), parts(None, None, Some("peu de sel")));
        // Before a colon it opens the line too.
        assert_eq!(
            read("un peu de sel : 2 g"),
            parts(Some("2"), Some("g"), Some("sel"))
        );
    }

    /// A measure that adds to the first is part of the amount, said in the
    /// first measure's Unit (#872).
    #[test]
    fn a_measure_in_two_parts_reads_as_its_whole() {
        for (line, language, amount, unit, food) in [
            ("1 lb 8 oz ground beef", "en", "1.5", "lb", "ground beef"),
            ("1lb 8oz ground beef", "en", "1.5", "lb", "ground beef"),
            (
                "1 cup plus 2 tablespoons flour",
                "en",
                "1.125",
                "cup",
                "flour",
            ),
            ("1 cup + 2 tbsp sugar", "en", "1.125", "cup", "sugar"),
            ("1 1/2 cups plus 2 tbsp milk", "en", "1.625", "cups", "milk"),
            ("one cup plus 2 tbsp milk", "en", "1.125", "cup", "milk"),
            (
                "1 cup plus 1 tbsp plus 1 tbsp milk",
                "en",
                "1.125",
                "cup",
                "milk",
            ),
            // Each part said again in grams, in brackets.
            (
                "1 cup (120 g) plus 2 tbsp (15 g) flour",
                "en",
                "1.125",
                "cup",
                "flour",
            ),
            ("1 kg et 250 g de farine", "fr", "1.25", "kg", "farine"),
            // The ounces add to the pounds, which only restate the kilograms.
            ("1.5kg/3lb 5oz pork belly", "en", "1.5", "kg", "pork belly"),
            // A container's size stays as written (#708).
            ("1 lb 8 oz jar passata", "en", "1", "lb", "passata"),
            ("1 lb 8 oz large jar passata", "en", "1", "lb", "passata"),
            (
                "1 lb 8 oz jar plus 2 oz passata",
                "en",
                "1",
                "lb",
                "passata",
            ),
            // Restated after a slash, and joined to the amount by a word.
            (
                "1 cup/240 ml plus 2 tablespoons/30 ml milk",
                "en",
                "1.125",
                "cup",
                "milk",
            ),
            (
                "1 cup/120 g plus 2 tablespoons/15 g flour",
                "en",
                "1.125",
                "cup",
                "flour",
            ),
            // A third is a fraction, as a cook writes it.
            ("2 tbsp plus 1 tsp sugar", "en", "2 1/3", "tbsp", "sugar"),
            // A range has no one amount to add to.
            ("1-2 cups plus 2 tbsp milk", "en", "1-2", "cups", "milk"),
        ] {
            assert_eq!(
                in_language(line, language),
                Some((Some(amount.into()), Some(unit.into()), Some(food.into()))),
                "{line}"
            );
        }
    }

    /// A measure in two parts reads whole wherever a line writes its
    /// measure: after the food, after a colon and in brackets (#904).
    #[test]
    fn a_measure_in_two_parts_reads_whole_after_the_food() {
        for (line, language, amount, unit, food) in [
            ("Ground beef 1 lb 8 oz", "en", "1.5", "lb", "Ground beef"),
            ("Ground beef 1lb 8oz", "en", "1.5", "lb", "Ground beef"),
            ("Ground beef 1lb 8 oz", "en", "1.5", "lb", "Ground beef"),
            ("Ground beef: 1 lb 8 oz", "en", "1.5", "lb", "Ground beef"),
            ("Ground beef: 1lb 8oz", "en", "1.5", "lb", "Ground beef"),
            ("Beef (1 lb 8 oz)", "en", "1.5", "lb", "Beef"),
            ("Beef (about 1lb 8oz), diced", "en", "1.5", "lb", "Beef"),
            (
                "Flour: 1 cup plus 2 tablespoons",
                "en",
                "1.125",
                "cup",
                "Flour",
            ),
            (
                "Flour 1 cup plus 2 tablespoons",
                "en",
                "1.125",
                "cup",
                "Flour",
            ),
            (
                "Flour (1 cup + 2 tablespoons)",
                "en",
                "1.125",
                "cup",
                "Flour",
            ),
            (
                "Milk: 1 cup plus 1 tbsp plus 1 tbsp, warm",
                "en",
                "1.125",
                "cup",
                "Milk",
            ),
            // Said again after a slash, between the parts and after them.
            (
                "Milk: 1 cup/240 ml plus 2 tablespoons/30 ml",
                "en",
                "1.125",
                "cup",
                "Milk",
            ),
            ("Butter: 1 lb 8 oz softened", "en", "1.5", "lb", "Butter"),
            ("Farine 1 kg et 250 g", "fr", "1.25", "kg", "Farine"),
            ("Farine : 1 kg et 250 g", "fr", "1.25", "kg", "Farine"),
            ("Sucre : 100 g + 20 g", "fr", "120", "g", "Sucre"),
            ("Farine : 1 kg 500 g", "fr", "1.5", "kg", "Farine"),
            // Gold, and no choice.
            ("poudre d'or 1 g", "fr", "1", "g", "poudre d'or"),
            // The container is named before the measure, which is no size.
            (
                "Can crushed tomatoes (1 lb 12 oz)",
                "en",
                "1.75",
                "lb",
                "crushed tomatoes",
            ),
            ("Jar passata: 1 lb 8 oz", "en", "1.5", "lb", "passata"),
            ("Jar passata 1 lb 8 oz", "en", "1.5", "lb", "passata"),
            // The two parts restate the grams, which are no part of the name.
            (
                "Ground beef 680 g / 1 lb 8 oz",
                "en",
                "680",
                "g",
                "Ground beef",
            ),
        ] {
            assert_eq!(
                in_language(line, language),
                Some((Some(amount.into()), Some(unit.into()), Some(food.into()))),
                "{line}"
            );
        }
        // A name that ends in a number keeps it.
        for name in ["flour type 55", "Pastis 51"] {
            assert_eq!(read(name), parts(None, None, Some(name)), "{name}");
        }
        // A container's size after the food stays as written.
        for line in ["Passata: 1 lb 8 oz jar", "Passata 1 lb 8 oz jar"] {
            assert_eq!(read(line), parts(None, None, Some(line)), "{line}");
        }
        assert_eq!(
            read("Passata (1 lb 8 oz jar)"),
            parts(None, None, Some("Passata"))
        );
        // The second of two measures offered is not the line's one measure.
        assert_eq!(read("Ground beef 680 g or 1 lb 8 oz"), None);
        // Ounces with nothing joining them add to no kilogram, so the bracket
        // is no one measure.
        assert_eq!(
            read("Beef (1 kg plus 1 lb 8 oz)"),
            parts(None, None, Some("Beef"))
        );
        // A bracket saying the amount again in a second figure adds nothing.
        assert_eq!(
            read("Butter (1 cup; 16 tbsp)"),
            parts(None, None, Some("Butter"))
        );
    }

    /// A measure said again in the other system with nothing between the two
    /// is no part of the food's name, wherever the line writes it (#916).
    #[test]
    fn a_measure_said_again_with_nothing_between_is_no_part_of_the_food() {
        for (line, amount, unit, food) in [
            ("Beef 1 lb 450 g", "1", "lb", "Beef"),
            ("Beef 1lb 450g", "1", "lb", "Beef"),
            ("Beef 1-2 lb 450-900 g", "1-2", "lb", "Beef"),
            ("Beef: 1 lb 450 g", "1", "lb", "Beef"),
            ("Beef: 1 lb 450 g, diced", "1", "lb", "Beef"),
            ("Beef (1 lb 450 g)", "1", "lb", "Beef"),
            ("1 lb 450 g beef", "1", "lb", "beef"),
            ("Flour 1 cup 120 g", "1", "cup", "Flour"),
            ("100g 6Tbsp tomato paste", "100", "g", "tomato paste"),
            // Either of the two in two parts.
            ("Beef 1 lb 8 oz 680 g", "1.5", "lb", "Beef"),
            ("Beef 680 g 1 lb 8 oz", "680", "g", "Beef"),
            // The name's own slash stays as the cook spelt it.
            ("1 lb 450 g salt/pepper", "1", "lb", "salt/pepper"),
            // Two weights that differ are no one amount said twice, a range
            // or not.
            ("Steaks 8 oz 1 kg", "1", "kg", "Steaks 8 oz"),
            ("Steaks 8-10 oz 1 kg", "1", "kg", "Steaks 8-10 oz"),
            ("Steaks 8 oz 1-1.2 kg", "1-1.2", "kg", "Steaks 8 oz"),
        ] {
            assert_eq!(
                read(line),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // The size of a container after the food stays as written.
        let sized = "Passata 1 lb 450 g jar";
        assert_eq!(read(sized), parts(None, None, Some(sized)));
    }

    /// A Dutch line's Reading, as its three parts.
    fn dutch(line: &str) -> Option<(Option<String>, Option<String>, Option<String>)> {
        read_line(line, "nl").map(|reading| (reading.amount, reading.unit, reading.target))
    }

    fn in_language(
        line: &str,
        language: &str,
    ) -> Option<(Option<String>, Option<String>, Option<String>)> {
        read_line(line, language).map(|reading| (reading.amount, reading.unit, reading.target))
    }

    #[test]
    fn a_dutch_line_is_read_with_dutch_words() {
        assert_eq!(
            dutch("2 el olijfolie"),
            parts(Some("2"), Some("el"), Some("olijfolie"))
        );
        assert_eq!(
            dutch("1,5 kg aardappelen"),
            parts(Some("1,5"), Some("kg"), Some("aardappelen"))
        );
        assert_eq!(
            dutch("1 teentje knoflook"),
            parts(Some("1"), Some("teentje"), Some("knoflook"))
        );
        assert_eq!(dutch("zout naar smaak"), parts(None, None, Some("zout")));
        assert_eq!(dutch("een beetje olie"), parts(None, None, Some("olie")));
        assert_eq!(dutch("2 grote uien"), parts(Some("2"), None, Some("uien")));
        assert_eq!(
            dutch("3 el fijngehakte verse peterselie"),
            parts(Some("3"), Some("el"), Some("peterselie"))
        );
        assert_eq!(
            dutch("1 tot 2 el honing"),
            parts(Some("1 tot 2"), Some("el"), Some("honing"))
        );
        assert_eq!(
            dutch("1 grote rookworst van ongeveer 275 g"),
            parts(Some("1"), None, Some("rookworst"))
        );
        assert_eq!(
            dutch("2 eetlepels olie om in te bakken"),
            parts(Some("2"), Some("eetlepels"), Some("olie"))
        );
        // A choice names no Food, as it does in the other Languages.
        assert_eq!(
            dutch("200 g boter of margarine"),
            parts(Some("200"), Some("g"), None)
        );
    }

    #[test]
    fn the_words_dutch_shares_with_another_language_keep_each_ones_meaning() {
        // Spanish `el` is an article, English `of` is filler, French `en` is
        // *in*: read together as ever.
        assert_eq!(
            in_language("500 g el pollo", "es"),
            parts(Some("500"), Some("g"), Some("pollo"))
        );
        assert_eq!(
            in_language("1 cup of sugar", "en"),
            parts(Some("1"), Some("cup"), Some("sugar"))
        );
        assert_eq!(
            in_language("200 g de lait en poudre", "fr"),
            parts(Some("200"), Some("g"), Some("lait en poudre"))
        );
        // The same words the Dutch way.
        assert_eq!(
            dutch("1 el suiker"),
            parts(Some("1"), Some("el"), Some("suiker"))
        );
        assert_eq!(
            dutch("2 of 3 uien"),
            parts(Some("2 of 3"), None, Some("uien"))
        );
        assert_eq!(
            dutch("peper en zout"),
            parts(None, None, Some("peper en zout"))
        );
    }

    #[test]
    fn a_recipe_of_any_of_the_three_reads_the_others_units() {
        assert_eq!(
            in_language("2 cups farine", "fr"),
            parts(Some("2"), Some("cups"), Some("farine"))
        );
    }

    #[test]
    fn dutch_units_are_no_units_in_another_language() {
        for language in ["es", "en", "fr", crate::language::UNKNOWN] {
            let lists = crate::words::of(language);
            for unit in ["tl", "kopje", "eetlepel"] {
                assert!(lists.unit(unit).is_none(), "{unit} in {language}");
            }
            assert_eq!(
                read_line("2 el pollo", language).and_then(|reading| reading.unit),
                None,
                "el in {language}"
            );
        }
        let dutch = crate::words::of("nl");
        for (unit, id) in [
            ("el", "tablespoon"),
            ("eetlepel", "tablespoon"),
            ("tl", "teaspoon"),
            ("kopje", "cup"),
            ("g", "gram"),
            ("cup", "cup"),
            ("tbsp", "tablespoon"),
        ] {
            assert_eq!(dutch.unit(unit).map(|unit| unit.id), Some(id), "{unit}");
        }
        // No other Language's shorthand reaches a Dutch recipe: `cc` is a
        // cubic centimetre to a Dutch cook, and `T` a capital.
        assert!(dutch.unit("cc").is_none());
        assert!(dutch.unit("T").is_none());
    }

    #[test]
    fn an_amount_in_a_dutch_step_is_read_with_dutch_units() {
        let found = amounts_in_step("Voeg 100 g boter en 2 el olie toe.", "nl");
        let read: Vec<(&str, &str)> = found
            .iter()
            .map(|amount| (amount.amount.as_str(), amount.unit.as_str()))
            .collect();
        assert_eq!(read, [("100", "g"), ("2", "el")]);
        assert_eq!(found[0].food.as_deref(), Some("boter"));
        assert!(amounts_in_step("Add 2 el pollo.", "es").is_empty());
    }

    /// The nine ways of writing an amount #839 found read wrong or not at
    /// all, each beside the line it must read as, in the Language that writes
    /// it.
    fn read_in(
        line: &str,
        language: &str,
    ) -> Option<(Option<String>, Option<String>, Option<String>)> {
        read_line(line, language).map(|reading| (reading.amount, reading.unit, reading.target))
    }

    #[test]
    fn a_thousands_separator_outside_english_is_read() {
        assert_eq!(
            read_in("1.000 g de harina", "es"),
            parts(Some("1000"), Some("g"), Some("harina"))
        );
        assert_eq!(
            read_in("1 000 g de farine", "fr"),
            parts(Some("1000"), Some("g"), Some("farine"))
        );
        assert_eq!(
            read_in("2\u{202f}000 g de farine", "fr"),
            parts(Some("2000"), Some("g"), Some("farine"))
        );
        assert_eq!(
            read_in("1.250 kg bloem", "nl"),
            parts(Some("1250"), Some("kg"), Some("bloem"))
        );
        // Controls: the decimal comma, a dot before fewer than three digits,
        // and a lone 0 before the mark are all decimals.
        let amount = |line: &str, language: &str| read_line(line, language).and_then(|r| r.amount);
        assert_eq!(amount("1,5 kg de pommes", "fr").as_deref(), Some("1,5"));
        assert_eq!(amount("1.5 kg de pommes", "fr").as_deref(), Some("1.5"));
        assert_eq!(amount("0.250 kg de farine", "fr").as_deref(), Some("0.250"));
        // In English a dot is a decimal point, a comma after a lone 0 is a
        // decimal comma, and a space parts two numbers: two tins of 400 g.
        assert_eq!(amount("1.250 kg flour", "en").as_deref(), Some("1.250"));
        assert_eq!(amount("0,250 kg flour", "en").as_deref(), Some("0,250"));
        assert_eq!(amount("2 400g tins tomatoes", "en").as_deref(), Some("2"));
        // A Language nobody knows reads the line as written.
        assert_eq!(
            amount("1.000 g flour", crate::language::UNKNOWN).as_deref(),
            Some("1.000")
        );
    }

    #[test]
    fn a_fraction_written_with_the_fraction_slash_is_a_fraction() {
        assert_eq!(
            read_in("1\u{2044}2 cup sugar", "en"),
            parts(Some("1\u{2044}2"), Some("cup"), Some("sugar"))
        );
        assert_eq!(
            read_in("1 1\u{2044}2 cups flour", "en"),
            parts(Some("1 1\u{2044}2"), Some("cups"), Some("flour"))
        );
    }

    #[test]
    fn a_half_said_in_words_is_part_of_the_amount() {
        assert_eq!(
            read_in("2 and 1/2 cups all-purpose flour", "en"),
            parts(Some("2 1/2"), Some("cups"), Some("all-purpose flour"))
        );
        assert_eq!(
            read_in("1 and ½ cups milk", "en"),
            read_in("1 ½ cups milk", "en")
        );
        assert_eq!(
            read_in("2 and a half cups milk", "en"),
            parts(Some("2 1/2"), Some("cups"), Some("milk"))
        );
        assert_eq!(
            read_in("one and a half cups milk", "en"),
            read_in("1 1/2 cups milk", "en")
        );
        // French and Spanish say the half after the Unit.
        assert_eq!(
            read_in("2 cuillères à soupe et demie de sucre", "fr"),
            parts(Some("2 1/2"), Some("cuillères à soupe"), Some("sucre"))
        );
        assert_eq!(
            read_in("1 litro y medio de leche", "es"),
            parts(Some("1 1/2"), Some("litro"), Some("leche"))
        );
        // Controls: `or` between them is a choice, and `half and half` a cream.
        assert_eq!(
            read_line("half and half", "en").and_then(|r| r.amount),
            None
        );
    }

    #[test]
    fn an_amount_written_as_a_word_is_read() {
        assert_eq!(read_in("un oignon", "fr"), read_in("1 oignon", "fr"));
        assert_eq!(
            read_in("une gousse d'ail", "fr"),
            read_in("1 gousse d'ail", "fr")
        );
        assert_eq!(read_in("deux oeufs", "fr"), read_in("2 oeufs", "fr"));
        assert_eq!(read_in("two eggs", "en"), read_in("2 eggs", "en"));
        assert_eq!(
            read_in("Two large eggs", "en"),
            read_in("2 large eggs", "en")
        );
        assert_eq!(read_in("dos huevos", "es"), read_in("2 huevos", "es"));
        assert_eq!(read_in("twee eieren", "nl"), read_in("2 eieren", "nl"));
        assert_eq!(
            read_in("un demi-litre de lait", "fr"),
            parts(Some("1/2"), Some("litre"), Some("lait"))
        );
        assert_eq!(read_in("een halve ui", "nl"), read_in("1/2 ui", "nl"));
        assert_eq!(
            read_in("anderhalve liter melk", "nl"),
            read_in("1 1/2 liter melk", "nl")
        );
        assert_eq!(
            read_in("media cucharadita de sal", "es"),
            read_in("1/2 cucharadita de sal", "es")
        );
        assert_eq!(
            read_in("half a cup of milk", "en"),
            read_in("1/2 cup of milk", "en")
        );
        // Controls: a little is no amount, and a word starting a name is no
        // number.
        assert_eq!(
            read_line("un peu de sel", "fr").and_then(|r| r.amount),
            None
        );
        assert_eq!(
            read_line("een beetje zout", "nl").and_then(|r| r.amount),
            None
        );
        assert_eq!(
            read_line("five-spice powder", "en").and_then(|r| r.amount),
            None
        );
    }

    #[test]
    fn a_line_opening_with_about_reads_the_amount_after_it() {
        assert_eq!(
            read_in("About 2 cups flour", "en"),
            read_in("2 cups flour", "en")
        );
        assert_eq!(
            read_in("approx. 1 kg potatoes", "en"),
            read_in("1 kg potatoes", "en")
        );
        assert_eq!(
            read_in("environ 200 g de farine", "fr"),
            read_in("200 g de farine", "fr")
        );
        assert_eq!(
            read_in("aprox. 500 g de harina", "es"),
            read_in("500 g de harina", "es")
        );
        assert_eq!(
            read_in("ongeveer 200 g bloem", "nl"),
            read_in("200 g bloem", "nl")
        );
    }

    #[test]
    fn a_mixed_number_written_with_a_hyphen_is_one_amount() {
        assert_eq!(
            read_in("1-1/2 cups flour", "en"),
            parts(Some("1-1/2"), Some("cups"), Some("flour"))
        );
        assert_eq!(units::parse_amount("1-1/2"), Some(1.5));
        // Control: a range stays a range.
        assert_eq!(
            read_in("2-3 cups flour", "en"),
            parts(Some("2-3"), Some("cups"), Some("flour"))
        );
    }

    #[test]
    fn grams_written_after_the_kilograms_are_part_of_the_amount() {
        assert_eq!(
            read_in("1 kg 500 de pommes de terre", "fr"),
            parts(Some("1.5"), Some("kg"), Some("pommes de terre"))
        );
        assert_eq!(
            read_in("2 kg 250 g de farine", "fr"),
            parts(Some("2.25"), Some("kg"), Some("farine"))
        );
        assert_eq!(
            read_in("1 kg 500 potatoes", "en"),
            parts(Some("1.5"), Some("kg"), Some("potatoes"))
        );
    }

    #[test]
    fn the_juice_of_a_lemon_counts_the_lemons() {
        assert_eq!(
            read_in("Juice of 1 lemon", "en"),
            parts(Some("1"), None, Some("lemon"))
        );
        assert_eq!(
            read_in("Zest of 2 oranges", "en"),
            parts(Some("2"), None, Some("oranges"))
        );
        assert_eq!(
            read_in("Finely grated zest and juice of 1 lime", "en"),
            parts(Some("1"), None, Some("lime"))
        );
        assert_eq!(
            read_in("Le jus de 2 citrons", "fr"),
            parts(Some("2"), None, Some("citrons"))
        );
        // Said in words, the amount could not be said again scaled.
        assert_eq!(
            read_line("Le jus d'un citron", "fr").and_then(|r| r.amount),
            None
        );
        assert_eq!(
            read_in("El zumo de 1 limón", "es"),
            parts(Some("1"), None, Some("limón"))
        );
        assert_eq!(
            read_in("Sap van 1 citroen", "nl"),
            parts(Some("1"), None, Some("citroen"))
        );
        // Control: lemon juice measured is lemon juice.
        assert_eq!(
            read_in("2 tbsp lemon juice", "en"),
            parts(Some("2"), Some("tbsp"), Some("lemon juice"))
        );
    }

    #[test]
    fn a_measure_found_only_in_brackets_is_the_lines_measure() {
        assert_eq!(
            read_in("Butter (100 g)", "en"),
            parts(Some("100"), Some("g"), Some("Butter"))
        );
        assert_eq!(
            read_in("Butter (about 100 g), softened", "en"),
            parts(Some("100"), Some("g"), Some("Butter"))
        );
        assert_eq!(
            read_in("Beurre (100 g)", "fr"),
            parts(Some("100"), Some("g"), Some("Beurre"))
        );
        // Said twice with a slash between, in one system or both (#921).
        for (line, amount, unit, food) in [
            ("Beef (1 lb/450 g)", "1", "lb", "Beef"),
            ("Beef (about 1 lb / 450 g)", "1", "lb", "Beef"),
            ("Beef (1/2 lb/225 g)", "1/2", "lb", "Beef"),
            ("Beef (1 lb 8 oz/680 g)", "1.5", "lb", "Beef"),
            ("Butter (1 cup/16 tbsp)", "1", "cup", "Butter"),
            ("Beef (225 g/½ lb)", "225", "g", "Beef"),
        ] {
            assert_eq!(
                read_in(line, "en"),
                parts(Some(amount), Some(unit), Some(food)),
                "{line}"
            );
        }
        // No amount is read where the two sides differ, where a semicolon
        // parts them, or where one is counted in sticks.
        for (line, food) in [
            ("Steaks (8 oz/1 kg)", "Steaks"),
            ("Butter (1 cup; 16 tbsp)", "Butter"),
            ("Butter (113 g/1 stick)", "Butter"),
        ] {
            assert_eq!(read_in(line, "en"), parts(None, None, Some(food)), "{line}");
        }
        // Controls: an amount outside the brackets is the line's, and words
        // in brackets measure nothing.
        assert_eq!(
            read_in("2 eggs (about 100 g)", "en"),
            parts(Some("2"), None, Some("eggs"))
        );
        assert_eq!(
            read_in("Butter (softened)", "en"),
            parts(None, None, Some("Butter"))
        );
        assert_eq!(
            read_in("Salt (serves 4)", "en"),
            parts(None, None, Some("Salt"))
        );
    }

    #[test]
    fn a_line_holding_a_number_is_told_from_one_holding_none() {
        assert!(holds_a_number("Pastis 51", "fr"));
        assert!(holds_a_number("deux à trois oeufs", "fr"));
        assert!(holds_a_number("Salt (½ tsp)", "en"));
        assert!(holds_a_number("Eggs, two", "en"));
        assert!(!holds_a_number("sel", "fr"));
        assert!(!holds_a_number("salt to taste", "en"));
        assert!(!holds_a_number("T45 flour", "en"));
    }

    /// What the review of #839 found the first reading of number words got
    /// wrong, each a line that must read as written or as its twin in figures.
    #[test]
    fn a_number_word_reads_only_where_it_is_a_number() {
        let amount = |line: &str, language: &str| read_line(line, language).and_then(|r| r.amount);
        // English, French and Spanish share their words, and `dos` is a back.
        assert_eq!(amount("Dos de cabillaud", "fr"), None);
        assert!(!holds_a_number("Sel très fin", "fr"), "très is no tres");
        // A range said in words is a range.
        assert_eq!(amount("deux à trois oeufs", "fr").as_deref(), Some("2 à 3"));
        assert_eq!(
            amount("two or three cloves garlic", "en").as_deref(),
            Some("2 or 3")
        );
        // A half said twice is a name.
        assert_eq!(amount("half & half", "en"), None);
        assert_eq!(amount("half om half gehakt", "nl"), None);
        // A choice of the juice or another measure stays unread, and so does
        // juice of a lemon said in words.
        assert_eq!(read("Juice of 1 lemon or 3 tbsp calamansi juice"), None);
        assert_eq!(amount("Juice of half a lemon", "en"), None);
        // A footnote is no measure, and a bare number in brackets is none.
        assert_eq!(amount("Kosher salt [1]", "en"), None);
        assert_eq!(amount("Flour (00)", "en"), None);
        assert_eq!(amount("Eggs (4)", "en"), None);
        // The grams after a kilogram are three digits.
        assert_eq!(amount("1 kg 5 de pommes", "fr").as_deref(), Some("1"));
        // Controls in figures.
        assert_eq!(amount("1/2 cup sugar", "en").as_deref(), Some("1/2"));
        assert_eq!(amount("1 kg de pommes", "fr").as_deref(), Some("1"));
        assert!(holds_a_number("Eggs, one", "en"));
        assert!(!holds_a_number("un peu de sel", "fr"));
    }

    #[test]
    fn a_line_respelt_in_figures_keeps_every_other_word() {
        assert_eq!(
            in_figures_line("1.000 g de harina", "es").as_deref(),
            Some("1000 g de harina")
        );
        assert_eq!(
            in_figures_line("Two large eggs, beaten", "en").as_deref(),
            Some("2 large eggs, beaten")
        );
        assert_eq!(
            in_figures_line("2 cuillères à soupe et demie de sucre", "fr").as_deref(),
            Some("2 1/2 cuillères à soupe de sucre")
        );
        assert_eq!(
            in_figures_line("2 kg 500 de pommes de terre", "fr").as_deref(),
            Some("2.5 kg de pommes de terre")
        );
        assert_eq!(
            in_figures_line("deux à trois oeufs", "fr").as_deref(),
            Some("2 à 3 oeufs")
        );
        assert_eq!(in_figures_line("2 cups flour", "en"), None);
    }
}

//! Units, scaling and conversion — ADR 0016, #49.
//!
//! **The set of Units is open; the set Kamosu can convert is closed.** Whatever
//! the cook wrote is a Unit and is kept exactly as written: *poignée*, *noix*,
//! *sachet* and *bottle* are all perfectly legitimate, and simply never offer a
//! conversion. Against that open set sits [`UNITS`], a closed list Kamosu knows
//! well enough to do arithmetic on, whose spellings each Language keeps in its
//! word file ([`crate::words`]) — so `g`, `gr`, `gramme`, `grammes` and `grams`
//! are one Unit and spelling is not a data-entry problem.
//!
//! **A conversion is never a rewrite.** Nothing here touches an Ingredient Line
//! (ADR 0002). What it produces is one subordinate line — *how much, for you,
//! right now* — which is absent whenever it would only repeat the line
//! unchanged.
//!
//! **Scaling and conversion are one act, so they get one slot.** Both answer
//! the same question, and given one line they never have to negotiate:
//! scaled-not-converted, converted-not-scaled and both look identical.
//!
//! ## The two arithmetic decisions worth knowing
//!
//! **Round last, once.** Scale, then convert, then round the number actually
//! shown. Rounding twice turns three cups into 720 ml when it is 710.
//!
//! **The cup is 236.588 ml, not 240.** ADR 0016 states both figures and they
//! agree: 236.588 is the arithmetic, 240 is what one cup *displays* as once the
//! ladder in [`round_to`] has run — and the ADR's own worked example ("three
//! cups is 710, not 720") only holds on 236.588. The same fall-out gives a
//! tablespoon 15 ml and a teaspoon 5 ml, exactly as the ADR's consequences say.
//! A tablespoon is a sixteenth of a cup and a teaspoon a third of that, so one
//! Cup Weight yields every volume measure of a Food by arithmetic.
//!
//! ## What is deliberately not here
//!
//! No test seam. #49 requires all of this exercised through Operations, so the
//! tables below carry no unit tests of their own — `tests/behaviour.rs` drives
//! them through `get_recipe` against a real database, which is the only way to
//! prove both Doors got it.

#[cfg(test)]
use crate::language::UNKNOWN;
use crate::words;

/// Which arithmetic a Unit takes part in. Cross-family conversion — a volume of
/// a dry good into grams — is the one crossing, and it runs off a Cup Weight.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Family {
    /// Base unit: the gram.
    Mass,
    /// Base unit: the millilitre.
    Volume,
}

/// Where a Unit comes from, which decides who needs it converted. A metric
/// reader needs `2 cups` turned into grams; she needs nothing done to `250 ml`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum System {
    Metric,
    /// American, imperial and the explicitly-named regional variants — every
    /// Unit a metric kitchen has no equipment for.
    Customary,
}

/// One member of the closed convertible set: what it is and how big it is. How
/// each Language spells it is in the word files ([`crate::words`]).
pub struct Unit {
    /// Stable internal name. Never shown; [`display`] renders what is.
    pub id: &'static str,
    pub family: Family,
    pub system: System,
    /// How many grams (Mass) or millilitres (Volume) one of these is.
    pub base: f64,
}

/// The closed set. ADR 0016 names it: gram, kilogram, millilitre, litre,
/// teaspoon, tablespoon, cup, fluid ounce, ounce, pound, and a few explicitly
/// named regional variants.
///
/// Centilitre and decilitre are here for one measured reason: French recipes
/// write `20 cl` where English ones write `200 ml`, and Kamosu's corpus is
/// French-heavy. They are ordinary metric members, not variants. The US quart
/// is here for the same kind of reason: `1 USqt Water` was a real line, and
/// four cups is arithmetic Kamosu already does (#182).
///
/// `imperial tablespoon` and `Australian tablespoon` are ordinary members too,
/// at the cost of one line each — a recipe that names one gets it right without
/// anyone being asked anything. The accepted cost ADR 0016 records is the
/// Australian tablespoon nobody *named*: three tablespoons of soy sauce read as
/// 45 ml where the author meant 60.
pub const UNITS: &[Unit] = &[
    // --- Mass -------------------------------------------------------------
    Unit {
        id: "gram",
        family: Family::Mass,
        system: System::Metric,
        base: 1.0,
    },
    Unit {
        id: "kilogram",
        family: Family::Mass,
        system: System::Metric,
        base: 1000.0,
    },
    Unit {
        id: "ounce",
        family: Family::Mass,
        system: System::Customary,
        base: 28.349_523_125,
    },
    Unit {
        id: "pound",
        family: Family::Mass,
        system: System::Customary,
        base: 453.592_37,
    },
    // --- Volume -----------------------------------------------------------
    Unit {
        id: "millilitre",
        family: Family::Volume,
        system: System::Metric,
        base: 1.0,
    },
    Unit {
        id: "centilitre",
        family: Family::Volume,
        system: System::Metric,
        base: 10.0,
    },
    Unit {
        id: "decilitre",
        family: Family::Volume,
        system: System::Metric,
        base: 100.0,
    },
    Unit {
        id: "litre",
        family: Family::Volume,
        system: System::Metric,
        base: 1000.0,
    },
    Unit {
        id: "teaspoon",
        family: Family::Volume,
        system: System::Customary,
        // A third of a tablespoon, which is a sixteenth of a cup.
        base: 236.588_236_5 / 48.0,
    },
    Unit {
        id: "tablespoon",
        family: Family::Volume,
        system: System::Customary,
        // A sixteenth of a cup — which is what makes one Cup Weight enough to
        // answer every volume measure of a Food (ADR 0016).
        base: 236.588_236_5 / 16.0,
    },
    Unit {
        id: "cup",
        family: Family::Volume,
        system: System::Customary,
        base: 236.588_236_5,
    },
    // The US liquid quart, four cups (#182). The bare word `quart` is left
    // out on purpose: in French it is a quarter, and a Step reading *laisser
    // reposer 1 quart d'heure* would be offered a conversion into litres.
    Unit {
        id: "quart",
        family: Family::Volume,
        system: System::Customary,
        base: 236.588_236_5 * 4.0,
    },
    Unit {
        id: "fluid ounce",
        family: Family::Volume,
        system: System::Customary,
        base: 29.573_529_562_5,
    },
    Unit {
        id: "imperial tablespoon",
        family: Family::Volume,
        system: System::Customary,
        base: 17.758_164_0,
    },
    Unit {
        id: "australian tablespoon",
        family: Family::Volume,
        system: System::Customary,
        base: 20.0,
    },
];

/// How a person measures, held on their account beside their Reading Language.
/// The default is American, a stated convention rather than a guess about
/// anybody (ADR 0016).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Measures {
    Us,
    Metric,
    /// Leave every Unit alone. Scaling still happens: a recipe at double Yield
    /// has a different number on it whatever system it is written in.
    AsWritten,
}

impl Measures {
    /// Read the stored column. Anything unrecognised reads as the stated
    /// default rather than failing a recipe — nothing downstream of a
    /// preference should ever be able to stop a line rendering.
    pub fn from_stored(value: &str) -> Self {
        match value {
            "metric" => Measures::Metric,
            "as_written" => Measures::AsWritten,
            _ => Measures::Us,
        }
    }

    /// A stranger's pick on a Share Link page, `metric` or `us` (#683), and
    /// nothing for anything else: there, an unknown value is no choice at all,
    /// never the stated default, since the page as written is what a link
    /// with no choice shows.
    pub fn picked(value: &str) -> Option<Self> {
        match value {
            "metric" => Some(Measures::Metric),
            "us" => Some(Measures::Us),
            _ => None,
        }
    }
}

/// Fold a written word for comparison against the tables below: the same
/// Unicode fold Kamosu uses on every other word (NFD, then the default case
/// fold, then NFD again — see `core::folded_word`), and additionally forgiving
/// about the punctuation and spacing a unit abbreviation carries, so `c. à c.`
/// and `càc` are one spelling.
///
/// The Unicode half is load-bearing rather than decorative. An *é* typed as one
/// character and an *e* followed by a combining accent look identical on screen
/// and are different bytes, and a French cookbook meets both depending on the
/// keyboard — so a table holding `maïzena` or `pépites de chocolat` and folding
/// only by `to_lowercase` would silently miss half the Foods it names. **Both
/// sides go through this**: the tables are folded at lookup time too, so a
/// literal written here can never be a spelling nothing can reach.
pub fn fold(word: &str) -> String {
    use caseless::Caseless;
    use unicode_normalization::UnicodeNormalization;
    let cased: String = word.chars().nfd().default_case_fold().nfd().collect();
    let mut folded = String::with_capacity(cased.len());
    let mut wants_space = false;
    for character in cased.chars() {
        if character.is_whitespace() || character == '.' {
            // A separator only matters between two kept characters, so a
            // trailing one can never survive: `c. à c.` folds to `c à c`.
            wants_space = !folded.is_empty();
            continue;
        }
        if wants_space {
            folded.push(' ');
            wants_space = false;
        }
        folded.push(character);
    }
    folded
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

impl Unit {
    /// Whether this is a spoon — teaspoon, tablespoon and the regional
    /// tablespoons. Every kitchen has spoons, so a spoon says nothing about
    /// which system a recipe was written in ([`written_in_words`]).
    pub fn is_spoon(&self) -> bool {
        matches!(
            self.id,
            "teaspoon" | "tablespoon" | "imperial tablespoon" | "australian tablespoon"
        )
    }
}

/// The Unit a written word names in a line of no known Language, or nothing.
/// Everything that knows the line's Language asks [`crate::words::of`].
pub fn recognise(word: &str) -> Option<&'static Unit> {
    words::unknown().unit(word)
}

/// **The one Unit whose case matters** (#208). American recipes write a
/// teaspoon as a lone `t` and a tablespoon as a lone `T`, with or without a
/// full stop, and [`fold`] would make the two one word. So this is asked
/// before anything is folded, and every other spelling stays blind to case:
/// `Tbsp` and `TBSP` are the same tablespoon.
///
/// [`words::Words::unit`] asks it first, so reading a line and working out what a
/// stored `T` is worth cannot answer differently.
///
/// The answer is the letter with its full stop gone, `t` or `T`. Two callers
/// need more than the Unit: the reader, because a single letter is a Unit
/// only where an amount stands before it, and the shopping list, because the
/// letter's case has to survive where two Units are compared by spelling.
pub fn lone_spoon(word: &str) -> Option<&'static str> {
    match word.trim().trim_end_matches('.') {
        "t" => Some("t"),
        "T" => Some("T"),
        _ => None,
    }
}

/// Whether a word is a Unit written as one character, `t`, `T`, `c` or `#`:
/// a Unit only where an amount stands before it, since with none a single
/// letter opens a name, `T bone steak` (#208, #326).
pub fn lone_letter(word: &str) -> bool {
    lone_spoon(word).is_some() || lone_cup(word) || fold(word) == "#"
}

/// Whether a word is the lone `c` or `C` of a cup, with or without its full
/// stop (#326). French writes the same letter for a *cuillère*, so the reader
/// asks what follows it, and a Step does not read it at all: `180 C` there is
/// an oven.
pub fn lone_cup(word: &str) -> bool {
    fold(word) == "c"
}

// --- Reading a quantity ------------------------------------------------------

/// The vulgar fractions a recipe actually contains, and what each is worth.
/// Both directions use this table: reading `4½` off a line, and writing `4½`
/// back out for a reader whose cups are marked that way.
const FRACTIONS: &[(char, f64)] = &[
    ('½', 0.5),
    ('⅓', 1.0 / 3.0),
    ('⅔', 2.0 / 3.0),
    ('¼', 0.25),
    ('¾', 0.75),
    ('⅕', 0.2),
    ('⅖', 0.4),
    ('⅗', 0.6),
    ('⅘', 0.8),
    ('⅙', 1.0 / 6.0),
    ('⅚', 5.0 / 6.0),
    ('⅛', 0.125),
    ('⅜', 0.375),
    ('⅝', 0.625),
    ('⅞', 0.875),
];

/// How much a written amount is worth, or nothing where Kamosu cannot read it.
///
/// Nothing is the ordinary answer for a great deal of real writing — `a pinch`,
/// `2-3`, `to taste` — and it is not a failure. A quantity Kamosu could not
/// read is shown whole rather than guessed at (ADR 0002), which here means no
/// subordinate line at all.
///
/// It reads `2`, `2.5`, `2,5` (the decimal comma), `1/2`, `1 1/2`, `½`
/// and `4½`, a fraction written with the fraction slash, `1⁄2` (#839), and a
/// whole number joined to a fraction under one by a hyphen, `1-1/2`, as one
/// American magazine writes every mixed number (#839). `2-3` is a range and
/// no amount, and so is `1/2-1`.
///
/// Nothing here depends on a Language. A thousands separator, a number
/// written as a word and `2 and 1/2` do, so the line reader writes those
/// amounts in digits before they reach here (#383, #839), and a Shopping
/// List added up on a phone reads them the same.
pub fn parse_amount(text: &str) -> Option<f64> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }

    // `1-1/2`: a whole number, a hyphen, and a fraction under one.
    if let Some((whole, fraction)) = text.split_once('-')
        && !whole.is_empty()
        && whole.bytes().all(|b| b.is_ascii_digit())
        && let Some(fraction) = parse_ratio(fraction).or_else(|| lone_glyph(fraction))
        && fraction < 1.0
    {
        return parse_plain(whole).map(|whole| whole + fraction);
    }

    // A trailing vulgar fraction, with or without a whole number before it.
    if let Some(last) = text.chars().next_back()
        && let Some((_, value)) = FRACTIONS.iter().find(|(glyph, _)| *glyph == last)
    {
        let whole = text[..text.len() - last.len_utf8()].trim();
        if whole.is_empty() {
            return Some(*value);
        }
        return parse_plain(whole).map(|number| number + value);
    }

    // `1 1/2` — a whole number and a written fraction.
    if let Some((whole, rest)) = text.split_once(' ')
        && let Some(number) = parse_plain(whole)
        && let Some(fraction) = parse_ratio(rest.trim())
    {
        return Some(number + fraction);
    }

    parse_ratio(text).or_else(|| parse_plain(text))
}

/// Whether a character is one of the vulgar fractions, `½`.
pub fn is_fraction_glyph(character: char) -> bool {
    FRACTIONS.iter().any(|(glyph, _)| *glyph == character)
}

/// One vulgar fraction and nothing else, `½`.
fn lone_glyph(text: &str) -> Option<f64> {
    let mut characters = text.chars();
    let glyph = characters.next()?;
    if characters.next().is_some() {
        return None;
    }
    FRACTIONS
        .iter()
        .find(|(character, _)| *character == glyph)
        .map(|(_, value)| *value)
}

/// The slashes a fraction is written with: the one on every keyboard, the
/// fraction slash `⁄` a typesetter uses, and the division slash `∕` (#839).
const FRACTION_SLASHES: &[char] = &['/', '\u{2044}', '\u{2215}'];

/// `1/2`, `1⁄2` and `1∕2`, and nothing else that contains a slash.
fn parse_ratio(text: &str) -> Option<f64> {
    let (top, bottom) = text.split_once(FRACTION_SLASHES)?;
    let top = parse_plain(top.trim())?;
    let bottom = parse_plain(bottom.trim())?;
    (bottom != 0.0).then_some(top / bottom)
}

/// A plain number, accepting the French decimal comma.
fn parse_plain(text: &str) -> Option<f64> {
    let text = text.trim().replace(',', ".");
    if text.is_empty() {
        return None;
    }
    text.parse::<f64>().ok().filter(|number| number.is_finite())
}

// --- Cup Weight --------------------------------------------------------------

/// The shipped Cup Weight for a Food, found by any of its names: what one cup of
/// a staple weighs, about, from the word files. Nothing is the ordinary answer
/// and is not a gap: a Food with no Cup Weight is a line that offers millilitres
/// instead of grams.
///
/// ADR 0016 costed this precisely: of the 118 real cup rows in the corpus, 42
/// are liquids (pure arithmetic to millilitres) and 58 are baking staples, so
/// roughly twenty hand-checked entries plus plain arithmetic covers 100 of 118.
/// The remaining 18 — sliced mushrooms, spinach, blueberries — are where a cup
/// is a loose handful and a gram figure would be false precision. They are not
/// a gap to close; they are lines that offer millilitres instead.
///
/// A figure stored on the Food always beats the figure here (ADR 0016: "an
/// override always beats the shipped figure"), and #47 already owns that
/// column. The list is curated, checked against USDA SR Legacy's
/// `food_portion.csv`, not an ingest of it. No milk, water, cream or yoghurt:
/// giving a liquid a Cup Weight would turn `2 cups milk` into grams, which is
/// not how anybody measures milk. No salt, vanilla, baking powder or spice mix
/// either: nobody wants those in grams.
///
/// The match is exact on the fold, exactly as a Food Match is (GLOSSARY.md) —
/// `farine T55` is its own Food and gets silence rather than a guess at which
/// flour somebody meant. That silence is the designed failure mode, not a bug.
pub fn shipped_cup_weight<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<f64> {
    names
        .into_iter()
        .find_map(|name| words::CUP_WEIGHTS.get(&fold(name)).copied())
}

// --- How much of a Component is wanted ---------------------------------------

/// **How much of an inner recipe a Component's line asks for**, worked out from
/// the Reading over the line and the inner recipe's Yield — and stored nowhere
/// (ADR 0008). `1.0` is the whole recipe.
///
/// `None` is not a failure. It is the ordinary answer whenever the two cannot
/// be compared — `2 poignées de pâte` against a Yield in kilograms, or an inner
/// recipe with no Yield at all — and it means the inner recipe is shown as
/// written, with Kamosu saying it could not work it out. Refusing to guess here
/// is the same refusal [`measured_line`] makes one layer up.
///
/// It lives in this module rather than beside the unfolding because the
/// question is a Units question: *is this quantity commensurable with that
/// one, and by what factor* — the same closed set of Units, the same base
/// values, the same silence outside them (ADR 0016, ADR 0036).
#[cfg(test)]
pub fn how_much_of(
    amount: Option<&str>,
    unit: Option<&str>,
    yield_amount: Option<&str>,
    yield_noun: Option<&str>,
) -> Option<f64> {
    how_much_of_in(UNKNOWN, UNKNOWN, amount, unit, yield_amount, yield_noun)
}

/// [`how_much_of`], for a line written in `line_language` measured against a
/// Yield written in `yield_language`.
pub fn how_much_of_in(
    line_language: &str,
    yield_language: &str,
    amount: Option<&str>,
    unit: Option<&str>,
    yield_amount: Option<&str>,
    yield_noun: Option<&str>,
) -> Option<f64> {
    // No quantity on the line means the whole recipe. 28% of real Ingredient
    // rows carry none, so this is the common case rather than the edge one.
    let Some(amount) = amount else {
        return Some(1.0);
    };
    let wanted = parse_amount(amount)?;
    if wanted <= 0.0 {
        return None;
    }
    // A count of whole recipes, `1 recipe pie crust`, is that many of the
    // recipe, whatever it makes (#840), unless the recipe is counted in that
    // word itself: `1 batch` of a recipe that yields `2 batches` is half.
    let whole_recipes = &words::of(line_language).whole_recipes;
    if unit.is_some_and(|unit| whole_recipes.has(unit)) {
        let counted_alike = yield_noun
            .and_then(|noun| noun.split_whitespace().next_back())
            .is_some_and(|noun| whole_recipes.has(noun));
        let made = yield_amount
            .and_then(parse_amount)
            .filter(|made| *made > 0.0);
        return match made {
            Some(made) if counted_alike => Some(wanted / made),
            _ => Some(wanted),
        };
    }
    // An inner recipe with no Yield gives nothing to divide by.
    let made = parse_amount(yield_amount?)?;
    if made <= 0.0 {
        return None;
    }
    let noun = yield_noun?.trim();

    // Mass against mass, volume against volume — through the same base values
    // everything else here converts on, so `500 g` of a dough yielding `1 kg`
    // is half of it and `3 tbsp` of an oil yielding `250 ml` is about a fifth.
    if let Some(from) = unit.and_then(|unit| words::of(line_language).unit(unit))
        && let Some(to) = words::of(yield_language).unit(noun)
        && from.family == to.family
    {
        return Some((wanted * from.base) / (made * to.base));
    }

    // **The Yield's own noun, used as a Unit**: `12 cookies' worth` of a recipe
    // that yields `24 cookies`. A line whose quantity carries no Unit at all
    // takes the Yield's noun, because a bare number beside a recipe can mean
    // nothing else.
    match unit {
        None => Some(wanted / made),
        Some(written) if same_noun(written, noun) => Some(wanted / made),
        // A Unit Kamosu knows, measured against a noun it does not — `500 g`
        // of a dough that yields `4 servings`. There is no honest factor here
        // and inventing one would silently mis-scale a whole recipe.
        Some(_) => None,
    }
}

/// **The word counting whole recipes straight after a line's amount**, the
/// `recipe` of `1 recipe pie crust` (#840), for a Reading that names no Unit,
/// as one read before the word was one, or set by hand without it.
pub fn whole_recipes_after<'a>(text: &'a str, language: &str, amount: &str) -> Option<&'a str> {
    let at = amount_at(text, language, amount, None)?;
    let word = text[at + amount.len()..].split_whitespace().next()?;
    words::of(language).whole_recipes.has(word).then_some(word)
}

/// Whether a Reading's Unit word and a Yield's noun are the same noun.
/// `servings` and `serving` are one word; so are `pizzas` and `pizza`. Folded
/// first, so capitals and punctuation are already gone.
fn same_noun(written: &str, noun: &str) -> bool {
    let trim = |word: &str| fold(word).trim_end_matches('s').to_string();
    !noun.is_empty() && trim(written) == trim(noun)
}

/// **The one line beneath a Component's written line**: which Recipe it names,
/// and how much of it — or the one sentence saying why there is no unfolding.
///
/// **Worded here rather than by either screen**, for the reason [`measured_line`]
/// is: the recipe page is rendered twice, once as a Svelte screen and once as a
/// Rust Share Link page, and an agent reads the same recipe at the MCP door. One
/// gradient rendered twice is the drift `assets/app.css` exists to prevent; one
/// sentence worded three times would be the same mistake in prose. So the Core
/// says it once and every reading of it prints what it said.
///
/// The Language is the reader's on a screen and the recipe's on a Share Link,
/// which is the same rule the rest of that page follows: a stranger arriving
/// from a link has told Kamosu nothing, and the one thing known about what they
/// are reading is what it is written in.
///
/// **What belongs here is prose computed from data, not every label.** The
/// heading over a Component's Steps is a page label like *Ingredients* and
/// *Method*, and those already live twice on purpose — once in
/// `share_page::Words` because that page is Rust, once in Paraglide because the
/// app is TypeScript. A third copy of one of them here would be the drift, not
/// the cure.
///
/// The vulgar fractions are the ones already on the measuring cups in
/// [`FRACTIONS`], reused rather than reinvented — a half is a half whether it is
/// half a cup or half a dough. A ratio with no glyph falls back to a plain
/// decimal, which is honest about being a number nobody would write on a jug.
pub fn component_line(
    held: bool,
    stopped: bool,
    title: Option<&str>,
    share: Option<f64>,
    language: &str,
) -> String {
    let title = title.unwrap_or("");
    match language {
        "fr" => component_words(held, stopped, title, share, FR_COMPONENT, language),
        "es" => component_words(held, stopped, title, share, ES_COMPONENT, language),
        "nl" => component_words(held, stopped, title, share, NL_COMPONENT, language),
        _ => component_words(held, stopped, title, share, EN_COMPONENT, language),
    }
}

/// One Language's four sentences: not held, stopped at a repeat, held but with
/// no factor, and held with one. The fourth carries `{title}` and `{share}`.
struct ComponentWords {
    missing: &'static str,
    stopped: &'static str,
    unscaled: &'static str,
    whole: &'static str,
    part: &'static str,
}

const EN_COMPONENT: ComponentWords = ComponentWords {
    missing: "Kamosu does not have this recipe.",
    stopped: "{title} is already open above — Kamosu stops here.",
    unscaled: "{title} — Kamosu could not work out how much, so this is the recipe as written.",
    whole: "{title} · the whole recipe",
    part: "{title} · {share} of the recipe",
};

const FR_COMPONENT: ComponentWords = ComponentWords {
    missing: "Kamosu n'a pas cette recette.",
    stopped: "{title} est déjà ouverte plus haut — Kamosu s'arrête ici.",
    unscaled: "{title} — Kamosu n'a pas pu établir la quantité : voici la recette telle qu'elle est écrite.",
    whole: "{title} · la recette entière",
    part: "{title} · {share} de la recette",
};

const ES_COMPONENT: ComponentWords = ComponentWords {
    missing: "Kamosu no tiene esta receta.",
    stopped: "{title} ya está abierta más arriba — Kamosu se detiene aquí.",
    unscaled: "{title} — Kamosu no pudo calcular la cantidad: esta es la receta tal como está escrita.",
    whole: "{title} · la receta entera",
    part: "{title} · {share} de la receta",
};

const NL_COMPONENT: ComponentWords = ComponentWords {
    missing: "Kamosu heeft dit recept niet.",
    stopped: "{title} staat hierboven al open. Kamosu stopt hier.",
    unscaled: "{title}: Kamosu kon de hoeveelheid niet bepalen, dus dit is het recept zoals het is geschreven.",
    whole: "{title} · het hele recept",
    part: "{title} · {share} van het recept",
};

fn component_words(
    held: bool,
    stopped: bool,
    title: &str,
    share: Option<f64>,
    words: ComponentWords,
    language: &str,
) -> String {
    if !held {
        return words.missing.to_string();
    }
    if stopped {
        return words.stopped.replace("{title}", title);
    }
    match share {
        None => words.unscaled.replace("{title}", title),
        Some(share) if (share - 1.0).abs() < 0.005 => words.whole.replace("{title}", title),
        Some(share) => words
            .part
            .replace("{title}", title)
            .replace("{share}", &share_written(share, language)),
    }
}

// --- The one subordinate line ------------------------------------------------

/// What the subordinate line ends up saying, before it is worded.
struct Measured {
    quantity: f64,
    /// The Unit it is in, where that is one Kamosu knows.
    unit: Option<&'static Unit>,
    /// The cook's own word, kept for a Unit outside the closed set — the
    /// quantity multiplies and the unit is untouched (ADR 0016).
    as_written: Option<String>,
}

/// **The one line beneath the written line**, or nothing.
///
/// Nothing is the right answer far more often than something. It is absent
/// where Kamosu read no quantity, where it could not read the quantity it
/// found, and — the common case — where the line is already in this reader's
/// measures at the Yield they are cooking, so a line would only repeat what is
/// already there.
///
/// `scale` is how far the Yield being cooked is from the Yield as written; 1.0
/// is a recipe read rather than scaled. `cup_weight_grams` is the Food's
/// effective Cup Weight — the override where somebody set one, the shipped
/// figure otherwise — and its absence is what turns a cup of something into
/// millilitres rather than into grams.
#[cfg(test)]
pub fn measured_line(
    amount: Option<&str>,
    unit: Option<&str>,
    scale: f64,
    measures: Measures,
    language: &str,
    cup_weight_grams: Option<f64>,
) -> Option<String> {
    measured_line_in(
        UNKNOWN,
        amount,
        unit,
        scale,
        measures,
        language,
        cup_weight_grams,
    )
}

/// [`measured_line`], for a line written in `written_in_language`, whose words
/// say which Unit it names. `language` is the reader's, whose words say the
/// answer.
pub fn measured_line_in(
    written_in_language: &str,
    amount: Option<&str>,
    unit: Option<&str>,
    scale: f64,
    measures: Measures,
    language: &str,
    cup_weight_grams: Option<f64>,
) -> Option<String> {
    let figure = figure_in(
        written_in_language,
        amount?,
        unit,
        scale,
        measures,
        cup_weight_grams,
    )?;
    // Absent whenever it would only repeat the line unchanged: same Unit, same
    // number.
    if figure.unchanged {
        return None;
    }
    Some(figure.said(language))
}

/// [`measured_line_in`] said even where it is the measure written: for a
/// Step given its line's measure, which its own words do not say (#705).
pub fn measured_said_in(
    written_in_language: &str,
    amount: &str,
    unit: &str,
    scale: f64,
    measures: Measures,
    language: &str,
    cup_weight_grams: Option<f64>,
) -> Option<String> {
    figure_in(
        written_in_language,
        amount,
        Some(unit),
        scale,
        measures,
        cup_weight_grams,
    )
    .map(|figure| figure.said(language))
}

/// **An Ingredient Line read whole at another Yield** (#680): the written line
/// with its amount scaled, and its Unit too where the reader's measures
/// converted it, so `1 head of garlic` at half again is `1½ heads of garlic`.
///
/// It stands in for the line wherever a screen leads with the scaled amount,
/// as the cooking screen does, so it has to say what it is an amount of. The
/// short [`measured_line_in`] was written to sit beside the line and says only
/// the figure.
///
/// The word that counts goes plural or singular with the new number in
/// English: the Unit's own word where the line has one (`head`, `tablespoon`),
/// and otherwise the Food's last word (`onion`). A Unit of the closed set
/// changes only where the line spells its name out, so `tbsp` stays `tbsp`.
/// Other Languages keep their words as written.
///
/// A measure straight before a container's word, `28oz can`, is the size of
/// the container. It is kept and the containers are counted, `2 × 28oz can`
/// (#708).
///
/// Where the amount cannot be found in the line, as after a Reading corrected
/// by hand, the figure is followed by the Food. Nothing is answered where the
/// amount could not be read.
#[allow(clippy::too_many_arguments)]
pub fn scaled_line_in(
    text: &str,
    written_in_language: &str,
    amount: Option<&str>,
    unit: Option<&str>,
    target: Option<&str>,
    scale: f64,
    measures: Measures,
    language: &str,
    cup_weight_grams: Option<f64>,
) -> Option<String> {
    let whole = amount?;
    // The amount as written, before a measure that adds to it is folded in.
    let first = unit.and_then(|unit| first_part(text, written_in_language, whole, unit));
    let amount = first.as_deref().unwrap_or(whole);
    let amount_before_sum = parse_amount(amount);
    // A measure that adds to the amount is scaled with it, as one (#840).
    let summed = unit.and_then(|unit| with_the_sum(text, written_in_language, amount, unit));
    let (text, amount) = match &summed {
        Some(summed) => (summed.text.as_str(), summed.amount.as_str()),
        None => (text, amount),
    };
    let figure_of = |amount: &str| {
        figure_in(
            written_in_language,
            amount,
            unit,
            scale,
            measures,
            cup_weight_grams,
        )
    };
    let mut figure = figure_of(amount)?;
    let number = figure.number(language);
    let english = written_in_language == "en";
    let now_plural = plural(figure.rounded_high(), written_in_language);
    let was_plural = plural(
        amount_before_sum.unwrap_or(figure.written_high),
        written_in_language,
    );
    // A dot after the word stays after it: `1 pkg.` doubled is `2 pkgs.`
    // (#781).
    let recount = |written: &str| -> String {
        let word = written.trim_end_matches('.');
        let dot = &written[word.len()..];
        if !english || now_plural == was_plural || word.is_empty() {
            written.to_string()
        } else if now_plural {
            format!("{}{dot}", english_plural(word))
        } else {
            format!("{}{dot}", english_singular(word))
        }
    };

    // An amount the Reading holds in figures, `1000` of `1.000 g de harina`
    // or `2` of `deux oeufs`, is found in the line said in figures (#839).
    let respelt;
    let in_words = unit
        .is_some_and(|unit| crate::reading::says_in_words(text, written_in_language, amount, unit));
    let text = match amount_at_depth(text, amount, unit, false) {
        Some(_) if !in_words => text,
        _ => match crate::reading::in_figures_line(text, written_in_language) {
            Some(line) if amount_at(&line, written_in_language, amount, unit).is_some() => {
                respelt = line;
                respelt.as_str()
            }
            _ => text,
        },
    };
    let Some(at) = amount_at(text, written_in_language, amount, unit) else {
        // The Food follows the figure alone, so it says the whole of a
        // measure in two parts, `Flour: one cup plus 2 tablespoons` (#904).
        let figure = if summed.is_none() {
            figure_of(whole)?
        } else {
            figure
        };
        let number = figure.number(language);
        let said = match target {
            Some(target) => format!("{number} {} {target}", figure.unit_word(language)),
            None => format!("{number} {}", figure.unit_word(language)),
        };
        let said = said.split_whitespace().collect::<Vec<_>>().join(" ");
        return Some(figure.about_if_due(said, language));
    };
    let before = &text[..at];
    // A can's size is never scaled, so the cans are counted (#708). Where
    // the Reading is the size, `400 g` of `1 x 400g tin`, the count the line
    // writes before it is the one scaled (#795).
    let (counted_after, count) = count_before_a_size(before).unwrap_or((before, "1"));
    if let Some(sized) = containers_counted(
        &text[at..],
        written_in_language,
        count,
        amount,
        unit,
        target,
        scale,
        measures,
        language,
    ) {
        return Some(format!("{counted_after}{sized}"));
    }
    // Where the Reading is the count, the `1` of `1 x 400g tin`, the size
    // after the sign is the can's, and the count is scaled once (#795).
    if let Some(sized_at) = past_the_times_sign(&text[at + amount.len()..]) {
        let sized = &text[at + amount.len() + sized_at..];
        let size = crate::reading::amounts_in_step(sized, written_in_language)
            .into_iter()
            .next()
            .filter(|size| size.start == 0);
        if let Some(size) = size
            && let Some(counted) = containers_counted(
                sized,
                written_in_language,
                amount,
                &size.amount,
                Some(&size.unit),
                target,
                scale,
                measures,
                language,
            )
        {
            return Some(format!("{before}{counted}"));
        }
    }
    let mut rest = text[at + amount.len()..].to_string();

    // The Unit, where the line writes it straight after the amount, or a
    // word or two later, `2 (heaped) tbsp flour`.
    let mut unit_said = String::new();
    if let Some(unit) = unit {
        let gap = rest.len() - rest.trim_start().len();
        if rest[gap..].starts_with(unit) {
            // The whole word the line writes, where it names the same Unit:
            // a Reading corrected by hand to `lb` on the line `1/2 lbs` takes
            // the `s` with it (#712).
            let unit = whole_unit_word(&rest[gap..], unit, written_in_language);
            unit_said = if figure.converted {
                figure.unit_word(language)
            } else if figure.source.is_none_or(|source| spells_out(unit, source)) {
                // A Unit of the closed set is counted only where the line
                // spells its name out: `tbsp` has no plural, `tablespoon` has.
                recount(unit)
            } else if english
                && !now_plural
                && let Some(one) = unit.strip_suffix('s')
                && let Some(source) = figure.source
                && one.eq_ignore_ascii_case(&display(source, language, false))
            {
                // `1/2 lbs` doubled is `1 lb` (#698).
                one.to_string()
            } else {
                unit.to_string()
            };
            rest.replace_range(..gap + unit.len(), "");
        } else if figure.source.is_none()
            && let Some(later) = past_a_containers_size(&rest, unit, written_in_language)
        {
            // `1 28oz can` doubled is `2 28oz cans`: the size stays and the
            // container is counted (#752).
            rest.replace_range(later..later + unit.len(), &recount(unit));
        } else if figure.converted {
            unit_said = figure.unit_word(language);
            if let Some(later) = word_at(&rest, unit, true) {
                let end = later + unit.len();
                let start = rest[..later].trim_end().len();
                rest.replace_range(start..end, "");
            }
        }
    } else if figure.converted {
        unit_said = figure.unit_word(language);
    }

    // A measure the line restates in the other system, `(2t)` or `or 2 tsp`,
    // goes, and where it is the reader's own measure it is the one scaled
    // (#698): an American is handed teaspoons of yeast, not ounces.
    let mut number = number;
    let source = figure.source;
    if let Some(source) = source
        && let Some(restated) = restated_after(&rest, written_in_language, amount, source, false)
    {
        rest.replace_range(..restated.end, "");
        if restated.is_readers_own(measures)
            && let Some(own) = figure_in(
                written_in_language,
                &restated.amount,
                Some(&restated.unit),
                scale,
                measures,
                cup_weight_grams,
            )
        {
            figure = own;
            number = figure.number(language);
            unit_said = figure.unit_word(language);
        }
    }
    // Any other measure the line restates, `(240 ml)` or `/ 0.9-1 lb`, would
    // now say a different amount from the one just scaled, so it goes. Only
    // after a Unit of the closed set: `1 can (14 oz)` is the size of the can.
    if figure.source.is_some() {
        rest = without_restated_measures(&rest, written_in_language);
    }
    // Every other amount the line holds is scaled too, so none is left at
    // the single batch's figure (#840), but for a size the Food's name opens
    // with, the `6-8 oz` of `1 kg 6-8 oz steaks` (#921).
    let name_from = source
        .and_then(|source| size_in_the_name(&rest, written_in_language, amount, source))
        .unwrap_or(0);
    let scaled = scaled_extras(
        &rest[name_from..],
        &Extras {
            written_in_language,
            language,
            unit,
            target,
            scale,
        },
    );
    rest.replace_range(name_from.., &scaled);

    // With no Unit, the Food is what is counted: `1 yellow onion`.
    if unit.is_none()
        && let Some(target) = target
        && let Some(found) = word_at(&rest, target, false)
    {
        let last = target
            .char_indices()
            .rfind(|(_, c)| c.is_whitespace())
            .map_or(found, |(space, c)| found + space + c.len_utf8());
        // The whole word the line writes, so a Food read as `egg` on the
        // line `2 eggs` counts `eggs`.
        let end = rest[last..]
            .find(|c: char| !c.is_alphanumeric())
            .map_or(rest.len(), |length| last + length);
        let counted = recount(&rest[last..end]);
        rest.replace_range(last..end, &counted);
    }

    let figure_said = if unit_said.is_empty() {
        number
    } else {
        format!("{number} {unit_said}")
    };
    // A line that already says *about* before its amount says it once
    // (#839).
    let said_about = before
        .split_whitespace()
        .next_back()
        .is_some_and(|word| words::of(written_in_language).approximately.has(word));
    let figure_said = if said_about {
        figure_said
    } else {
        figure.about_if_due(figure_said, language)
    };
    Some(format!("{before}{figure_said}{rest}"))
}

/// **Containers counted at a scale**, `2 × 28oz can crushed tomatoes`, where
/// `sized` opens with a container's size, `amount` and `unit`, and `count` is
/// how many the line wrote. The size is never scaled, so the count is (#708,
/// #795). A second choice or an addition after the container is scaled as
/// after any other amount, `or 2 tins passata` (#921). Nothing where `sized`
/// names no container's size.
#[allow(clippy::too_many_arguments)]
fn containers_counted(
    sized: &str,
    written_in_language: &str,
    count: &str,
    amount: &str,
    unit: Option<&str>,
    target: Option<&str>,
    scale: f64,
    measures: Measures,
    language: &str,
) -> Option<String> {
    let size = container_size(sized, written_in_language, amount, unit)?;
    let count = figure_in(
        written_in_language,
        count,
        None,
        scale,
        Measures::AsWritten,
        None,
    )?;
    let count = count.about_if_due(count.number(language), language);
    // Said in the reader's measures, unless the line says the size again
    // or in two parts, `1 lb 8 oz jar`, or it would come out as cups,
    // which no can is sold by, or as a range, rounded at both ends. A
    // volume stays one, whatever the Food's Cup Weight: the can says it.
    let converted =
        figure_in(written_in_language, amount, unit, 1.0, measures, None).filter(|figure| {
            figure.converted
                && figure.low.is_none()
                && figure.unit.is_some_and(sizes_containers)
                && !size.said_again
        });
    let size_said = match converted {
        Some(figure) => figure.said(language),
        None => sized[..size.end].to_string(),
    };
    // An amount that nothing joins to the containers is about one of them,
    // `14 oz can / 400 g tomatoes` or `drained weight 240 g`, and stays.
    let joined_at = joined_after_a_container(sized, size.container_end, written_in_language);
    let about_one = &sized[size.end..joined_at];
    let rest = scaled_extras(
        &sized[joined_at..],
        &Extras {
            written_in_language,
            language,
            // What is counted is the container, so a bracket after it is one
            // container's, as in `1 can (14 oz)`.
            unit: Some(size.container),
            target,
            scale,
        },
    );
    Some(format!("{count} × {size_said}{about_one}{rest}"))
}

/// Where a second choice or an addition starts after a container ending at
/// `from`, the `or` of `tins tomatoes or 2 tins passata` or the `plus` of `tin
/// tomatoes, plus 1 tbsp oil`, outside every bracket, and the end of `line`
/// where nothing is joined. An `or` between two numbers joins a range.
fn joined_after_a_container(line: &str, from: usize, language: &str) -> usize {
    let lists = words::of(language);
    let spans = word_spans(&line[from..]);
    spans
        .iter()
        .enumerate()
        .find(|&(index, &(at, word))| {
            let after_a_number = index > 0 && parse_amount(spans[index - 1].1).is_some();
            let joins = word == "+"
                || lists.measure_adds.has(word)
                || lists.choices.has(word) && !after_a_number;
            // `drained and rinsed` joins no amount.
            let next = spans[index + 1..]
                .iter()
                .map(|(_, word)| *word)
                .find(|word| !lists.approximately.has(word));
            joins
                && next.is_some_and(|next| {
                    next.starts_with(|c: char| c.is_ascii_digit() || is_fraction_glyph(c))
                })
                && open_bracket_before(&line[from..], at).is_none()
        })
        .map_or(line.len(), |(_, &(at, _))| from + at)
}

/// **A count and a sign that multiplies the size after them**, the `1 x ` of
/// `1 x 400g tin`, where `before` ends with one: what stands before the
/// count, and the count.
fn count_before_a_size(before: &str) -> Option<(&str, &str)> {
    let before_sign = before.trim_end().strip_suffix(crate::reading::TIMES)?;
    let counted = before_sign.trim_end();
    // A space of more than one byte, `\u{a0}`, is stepped over whole.
    let start = counted
        .char_indices()
        .rfind(|(_, c)| c.is_whitespace())
        .map_or(0, |(space, c)| space + c.len_utf8());
    let count = &counted[start..];
    (!count.is_empty() && count.starts_with(|c: char| c.is_ascii_digit()))
        .then_some((&before[..start], count))
}

/// Where the size starts after a sign that multiplies it, the `400g` of ` x
/// 400g tin` or ` ×400 g tin`, and nothing where `rest` opens with no sign.
fn past_the_times_sign(rest: &str) -> Option<usize> {
    let after = rest
        .trim_start()
        .strip_prefix(crate::reading::TIMES)
        .filter(|after| after.starts_with(|c: char| c.is_whitespace() || c.is_ascii_digit()))?;
    Some(rest.len() - after.trim_start().len())
}

/// **The size of the container an Ingredient Line names**, the `28oz` of
/// `28oz can crushed tomatoes` (#708).
struct ContainerSize<'a> {
    /// Where its Unit ends in the line, in bytes.
    end: usize,
    /// The container's word, `can`.
    container: &'a str,
    /// Where the container's word ends in the line, in bytes.
    container_end: usize,
    /// The line holds another measure after it: the size again, `14 oz can
    /// (400 g)`, or the rest of it, `1 lb 8 oz jar`.
    said_again: bool,
}

/// [`ContainerSize`] where the line's amount and Unit are one, and nothing
/// where they measure the Food.
fn container_size<'a>(
    text: &'a str,
    written_in_language: &str,
    amount: &str,
    unit: Option<&str>,
) -> Option<ContainerSize<'a>> {
    let unit = unit?;
    let source = words::of(written_in_language)
        .unit(unit)
        .filter(|source| sizes_containers(source))?;
    let at = amount_at(text, written_in_language, amount, Some(unit))?;
    let after = text[at + amount.len()..].trim_start();
    let rest = after.strip_prefix(whole_unit_word(after, unit, written_in_language))?;
    if !opens_with_a_container(rest, written_in_language) {
        return None;
    }
    let lists = words::of(written_in_language);
    let (container, word_end) = word_spans(rest).into_iter().find_map(|(at, word)| {
        word.split(|c: char| !c.is_alphanumeric() && c != '-')
            .find(|part| lists.containers.has(part))
            .map(|container| (container, at + word.len()))
    })?;
    Some(ContainerSize {
        end: text.len() - rest.len(),
        container,
        container_end: text.len() - rest.len() + word_end,
        said_again: restated_after(rest, written_in_language, amount, source, false).is_some()
            || !crate::reading::amounts_in_step(rest, written_in_language).is_empty(),
    })
}

/// **Where a container counted before its size is named**, the `can` of ` 28oz
/// can crushed tomatoes` when `rest` follows the count and the Reading's Unit
/// is `can` (#752), and nothing where `rest` opens otherwise.
fn past_a_containers_size(rest: &str, unit: &str, language: &str) -> Option<usize> {
    if !words::of(language).containers.has(unit) {
        return None;
    }
    let size = crate::reading::amounts_in_step(rest, language)
        .into_iter()
        .next()
        .filter(|size| rest[..size.start].trim().is_empty())?;
    let after = &rest[size.end..];
    let later = size.end + word_at(after, unit, true)?;
    opens_with_a_container(after, language).then_some(later)
}

/// Whether a shop sells containers by this Unit. It sells none by the spoon
/// or the cup, so `2 tbsp jar pesto` measures the pesto.
pub(crate) fn sizes_containers(unit: &Unit) -> bool {
    !unit.is_spoon() && unit.id != "cup"
}

/// **Every container's size an Ingredient Line names**, as its amount and
/// Unit: the `28oz` of `28oz can`, and where the line counts them, read as
/// `unit`, the `14 oz` of `1 can (14 oz)` (#708).
pub fn container_sizes_in(text: &str, language: &str, unit: Option<&str>) -> Vec<(String, String)> {
    let lists = words::of(language);
    let counted = unit.is_some_and(|unit| lists.containers.has(unit));
    crate::reading::amounts_in_step(text, language)
        .into_iter()
        .filter(|size| {
            lists.unit(&size.unit).is_some_and(sizes_containers)
                && (counted || opens_with_a_container(&text[size.end..], language))
        })
        .map(|size| (size.amount, size.unit))
        .collect()
}

/// **Whether `rest`, the text after a measure, opens with a container's word**:
/// ` can crushed tomatoes` (#708). The measure may be said again first,
/// ` / 14oz can`, ` (14 oz) can`, ` or 14 oz can`, and a size word may stand
/// before the container, ` large can`.
pub fn opens_with_a_container(rest: &str, language: &str) -> bool {
    let lists = words::of(language);
    let mut rest = rest.trim_start();
    loop {
        if let Some(inside) = rest.strip_prefix('(') {
            let Some(close) = inside.find(')') else {
                return false;
            };
            rest = inside[close + 1..].trim_start();
            continue;
        }
        let Some(first) = rest.split_whitespace().next() else {
            return false;
        };
        if lists.sizes.has(first) {
            rest = rest[first.len()..].trim_start();
            continue;
        }
        let again = match rest.strip_prefix('/') {
            Some(again) => again,
            None if lists.choices.has(first) => &rest[first.len()..],
            None => rest,
        };
        let spans = word_spans(again);
        let texts: Vec<&str> = spans.iter().map(|(_, word)| *word).collect();
        let Some(taken) = measure_words(language, &texts) else {
            break;
        };
        let (last, word) = spans[taken - 1];
        rest = again[last + word.len()..].trim_start();
    }
    let words: Vec<&str> = rest.split_whitespace().collect();
    crate::reading::starts_with_a_container(lists, &words)
}

/// The Unit word at the start of `text`, which starts with `unit`: the whole
/// word where it names the same Unit, `lbs` for a Reading of `lb`, and
/// `unit` itself otherwise.
fn whole_unit_word<'a>(text: &'a str, unit: &'a str, language: &str) -> &'a str {
    let end = text
        .find(|c: char| !c.is_alphabetic())
        .unwrap_or(text.len());
    let word = &text[..end];
    let lists = words::of(language);
    match (lists.unit(word), lists.unit(unit)) {
        (Some(whole), Some(read)) if word.len() > unit.len() && whole.id == read.id => word,
        _ => unit,
    }
}

/// Where `amount` stands in the line as a number of its own: not inside
/// `10`, `1½` or `T45`.
///
/// It is the first from the left where that opens the line, `1 lb beef`.
/// Where words stand before it, it may be part of the food's name, so the
/// first one `unit` follows ([`unit_follows`]) is taken in its place, the
/// second `1` of `Pasta no. 1: 1 lb` (#916).
///
/// A number inside brackets is a candidate only where the line measures
/// nothing outside them, as the line reader reads a measure there only when
/// it is the line's one measure, `Butter (100 g)` (#839) or `Pasta no. 1 (1
/// lb)`. So `(serves 4) 4 eggs` scales the eggs, and a Reading set by hand to
/// the `240 ml` of `1 cup (240 ml) milk` scales no bracket, the cup outside
/// it being left as it is.
fn amount_at(text: &str, language: &str, amount: &str, unit: Option<&str>) -> Option<usize> {
    let first = amount_at_depth(text, amount, unit, false);
    if first.is_some_and(|at| opens_the_line(&text[..at], language)) {
        return first;
    }
    if let Some(unit) = unit {
        // `Pasta no. 1: one lb` writes its amount in no figure at all.
        if crate::reading::says_in_words(text, language, amount, unit) {
            return None;
        }
        let with_its_unit = |bracketed: bool| {
            amounts_at_depth(text, amount, Some(unit), bracketed)
                .find(|&at| unit_follows(text, at, amount, unit, language))
        };
        if let Some(at) = with_its_unit(false) {
            return Some(at);
        }
        if let Some(at) = with_its_unit(true)
            && crate::reading::measures_nothing_outside_brackets(text, language)
        {
            return Some(at);
        }
    }
    let mut depth = 0;
    let figure_outside = text.chars().any(|c| {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1).max(0),
            _ => {}
        }
        depth == 0 && (c.is_ascii_digit() || is_fraction_glyph(c))
    });
    first.or_else(|| {
        (!figure_outside)
            .then(|| amount_at_depth(text, amount, unit, true))
            .flatten()
    })
}

/// Whether what stands `before` an amount leaves it opening the line: nothing,
/// or a word such as *about*.
fn opens_the_line(before: &str, language: &str) -> bool {
    before
        .split_whitespace()
        .filter(|word| word.contains(char::is_alphanumeric))
        .all(|word| words::of(language).approximately.has(word))
}

/// Whether `unit` follows the `amount` standing at `at`: straight after it, or
/// a word or two later, `2 (heaped) tbsp flour`, with no other figure between
/// the two (#916).
fn unit_follows(text: &str, at: usize, amount: &str, unit: &str, language: &str) -> bool {
    // The `2` of `1/2 tbsp` or `1-2 tbsp` is part of another amount.
    let mut before = text[..at].chars().rev();
    if before
        .next()
        .is_some_and(|c| "/\u{2044}-\u{2013}".contains(c))
        && before.next().is_some_and(|c| c.is_ascii_digit())
    {
        return false;
    }
    let after = &text[at + amount.len()..];
    // `1 (14 oz) can` and `2 x 400 g tins` count the containers they size.
    let sized = past_the_times_sign(after).map_or(after, |size| &after[size..]);
    if past_a_containers_size(sized, unit, language).is_some() {
        return true;
    }
    let next_figure = after
        .find(|c: char| c.is_ascii_digit() || is_fraction_glyph(c))
        .unwrap_or(after.len());
    let after = &after[..next_figure];
    after.match_indices(unit).any(|(from, _)| {
        let end = from + whole_unit_word(&after[from..], unit, language).len();
        let inside_a_word = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
        !inside_a_word(after[..from].chars().next_back())
            && !inside_a_word(after[end..].chars().next())
            && after[..from].split_whitespace().count() <= 2
            // `2 lb bags` is a size, and its `2` counts no bags.
            && !after[..from]
                .split_whitespace()
                .any(|word| words::of(language).unit(word).is_some())
    })
}

/// The first of [`amounts_at_depth`].
fn amount_at_depth(text: &str, amount: &str, unit: Option<&str>, bracketed: bool) -> Option<usize> {
    amounts_at_depth(text, amount, unit, bracketed).next()
}

/// Every place `amount` stands as a number of its own outside brackets, or
/// where `bracketed`, inside them.
fn amounts_at_depth<'a>(
    text: &'a str,
    amount: &'a str,
    unit: Option<&'a str>,
    bracketed: bool,
) -> impl Iterator<Item = usize> + 'a {
    text.match_indices(amount)
        .map(|(at, _)| at)
        .filter(move |&at| {
            let depth: i32 = text[..at]
                .chars()
                .map(|c| match c {
                    '(' | '[' | '{' => 1,
                    ')' | ']' | '}' => -1,
                    _ => 0,
                })
                .sum();
            if (depth > 0) != bracketed {
                return false;
            }
            let before = text[..at].chars().next_back();
            let rest = &text[at + amount.len()..];
            let after = rest.chars().next();
            // `400g`: the Unit written against the amount ends it as a space would.
            let glued = unit.is_some_and(|unit| {
                unit.starts_with(char::is_alphabetic) && rest.starts_with(unit)
            });
            // `2x400g`: a sign that multiplies a size ends the count, and opens
            // the size, as a space would (#802).
            // A size is a number: `2x eggs` counts nothing.
            let counts_a_size = past_the_times_sign(rest)
                .is_some_and(|sized| rest[sized..].starts_with(|c: char| c.is_ascii_digit()));
            let sized_by_a_count = count_before_a_size(&text[..at]).is_some();
            let inside_a_word = before.is_some_and(|c| c.is_alphanumeric() || c == '.' || c == ',');
            (!inside_a_word || sized_by_a_count)
                && (glued
                    || counts_a_size
                    || !after.is_some_and(|c| {
                        c.is_alphanumeric() || FRACTIONS.iter().any(|(glyph, _)| *glyph == c)
                    }))
        })
}

/// Where `words` start in `text` as whole words, first from the left.
///
/// The end is free where the words end in a letter the line may go on
/// after, as the plural `eggs` does after the Food `egg`: [`scaled_line_in`]
/// counts the whole word. `ends` asks for the end to be a boundary too.
fn word_at(text: &str, words: &str, ends: bool) -> Option<usize> {
    text.match_indices(words).map(|(at, _)| at).find(|&at| {
        let starts = !text[..at]
            .chars()
            .next_back()
            .is_some_and(char::is_alphanumeric);
        let ended = !ends
            || !text[at + words.len()..]
                .chars()
                .next()
                .is_some_and(char::is_alphanumeric);
        starts && ended
    })
}

/// Whether the line spells a Unit of the closed set out in full, `tablespoon`
/// or `liters`, rather than abbreviating it as `tbsp` or `l`.
fn spells_out(written: &str, unit: &Unit) -> bool {
    let named = english_singular(&written.to_lowercase());
    let american = unit.id.strip_suffix("re").map(|stem| format!("{stem}er"));
    named == unit.id || american.is_some_and(|american| named == american)
}

/// `rest` with every measure in it that only restates the line's own amount
/// taken out: a bracketed `(240 ml)` or `(about 1½ cups)`, and `/ 0.9-1 lb`
/// straight after the Unit.
fn without_restated_measures(rest: &str, language: &str) -> String {
    let mut out = rest.to_string();
    // A slash straight after the Unit restates it, as often as it is written,
    // `1 lb/450 g/16 oz`, in a bracket too.
    while let Some(end) = past_a_slashed_measure(&out, language) {
        out.replace_range(..end, "");
    }
    // Every bracketed aside that is a measure and nothing else.
    let mut from = 0;
    while let Some(open) = out[from..].find('(').map(|at| from + at) {
        let Some(close) = out[open..].find(')').map(|at| open + at) else {
            break;
        };
        // A bracket may say the amount more than once, `(8 Tbsp; 113g)`
        // (#840), and each part has to be a measure.
        let restates = bracket_parts(&out[open + 1..close])
            .into_iter()
            .all(|part| {
                let inner: Vec<&str> = part.split_whitespace().collect();
                // `about` or `approx.` may come before the figure, and nothing
                // else: `(plus 2 tbsp)` says something more.
                let figure_starts = usize::from(
                    inner
                        .first()
                        .is_some_and(|word| words::of(language).approximately.has(word)),
                );
                inner.len() > figure_starts
                    && measure_words(language, &inner[figure_starts..])
                        == Some(inner.len() - figure_starts)
            });
        if restates {
            let start = out[..open].trim_end().len();
            out.replace_range(start..=close, "");
            from = start;
        } else {
            from = close + 1;
        }
    }
    out
}

/// Where a measure behind a slash that opens `rest` ends, both its parts where
/// it has two, ` / 1 lb 8 oz`, and nothing where none does.
fn past_a_slashed_measure(rest: &str, language: &str) -> Option<usize> {
    let rest = &rest[..closing_bracket(rest).unwrap_or(rest.len())];
    let after = rest.trim_start().strip_prefix('/')?;
    let words = measure_spans(after);
    let texts: Vec<&str> = words.iter().map(|(_, word)| *word).collect();
    let taken = measure_words(language, &texts)?;
    let (start, word) = words[taken - 1];
    let (_, unit) = split_measure(language, &after[words[0].0..start + word.len()])?;
    let end = rest.len() - after.len() + start + word.len();
    let more = words::of(language)
        .unit(unit)
        .and_then(|unit| added_on(&rest[end..], language, unit))
        .filter(|more| !more.joined);
    Some(end + more.map_or(0, |more| more.end))
}

/// **A second measure that adds to the first** (#840): the ` plus 2
/// tablespoons` of `1 cup plus 2 tablespoons`, ` + 2 tbsp`, or the ` 8 oz` of
/// `1 lb 8 oz`, at the start of `rest`, the text straight after a Unit `first`
/// of the closed set. Joined by `+` or a [`Words::measure_adds`] word it may
/// be any Unit of the same family. With nothing between, only a smaller Unit
/// of the same system adds, so `100g 6Tbsp` is a restatement and no sum.
///
/// [`Words::measure_adds`]: crate::words::Words::measure_adds
pub(crate) struct AddedOn {
    /// Where it ends in `rest`, in bytes. It starts at the start of `rest`.
    pub(crate) end: usize,
    /// What it adds, in the base of its family.
    pub(crate) base: f64,
    /// Whether a word or `+` joins it. Of several, [`all_added_on`], whether
    /// one joins the first.
    joined: bool,
}

pub(crate) fn added_on(rest: &str, language: &str, first: &Unit) -> Option<AddedOn> {
    let lists = words::of(language);
    let trimmed = rest.trim_start();
    let (after, joined) = match trimmed.strip_prefix('+') {
        Some(after) => (after, true),
        // A word that opens a bracket, `(plus 2 tbsp for dusting)`, keeps
        // its amount apart.
        None => match trimmed.split_whitespace().next() {
            Some(word) if word.starts_with(char::is_alphabetic) && lists.measure_adds.has(word) => {
                (&trimmed[word.len()..], true)
            }
            _ => (trimmed, false),
        },
    };
    let words = measure_spans(after);
    let texts: Vec<&str> = words.iter().map(|(_, word)| *word).collect();
    let taken = measure_words(language, &texts)?;
    let (from, _) = words[0];
    let (last, word) = words[taken - 1];
    let (amount, unit) = split_measure(language, &after[from..last + word.len()])?;
    let quantity = parse_amount(amount).filter(|quantity| *quantity > 0.0)?;
    let second = lists.unit(unit)?;
    adds_to(first, second, joined).then(|| AddedOn {
        end: unit.as_ptr() as usize - rest.as_ptr() as usize + unit.len(),
        base: quantity * second.base,
        joined,
    })
}

/// **Every measure that adds to the first, one after another**, as one
/// [`AddedOn`] (#872). Nothing where they size a container, `1 lb 8 oz jar`:
/// that size stays as written (#708).
pub(crate) fn all_added_on(rest: &str, language: &str, first: &Unit) -> Option<AddedOn> {
    // A measure in brackets is added to by nothing past them, `Beef (1 lb 8
    // oz)` (#904).
    let measured = &rest[..closing_bracket(rest).unwrap_or(rest.len())];
    let mut all = added_on(measured, language, first)?;
    while let Some(more) = added_on(&measured[all.end..], language, first) {
        all.end += more.end;
        all.base += more.base;
    }
    let sizes_one = sizes_containers(first) && opens_with_a_container(&rest[all.end..], language);
    (!sizes_one).then_some(all)
}

/// Where the bracket `rest` starts inside of closes, or nothing where it
/// starts inside none.
fn closing_bracket(rest: &str) -> Option<usize> {
    let mut open = 0;
    rest.char_indices().find_map(|(at, c)| {
        match c {
            '(' | '[' | '{' => open += 1,
            ')' | ']' | '}' if open == 0 => return Some(at),
            ')' | ']' | '}' => open -= 1,
            _ => {}
        }
        None
    })
}

/// An amount and what adds to it, `added` in the base of its family, said in
/// `unit` as a Reading stores it (#872): `1.5`, `1.125`, and thirds as a
/// fraction, `2 1/3`, which no decimal says.
pub(crate) fn whole_written(first: f64, added: f64, unit: &Unit) -> String {
    let whole = first + added / unit.base;
    let thirds = whole * 3.0;
    let is_thirds = (thirds - thirds.round()).abs() < 1e-5 && thirds.round() % 3.0 != 0.0;
    if !is_thirds {
        return exact_decimal(whole);
    }
    let (count, part) = ((thirds.round() / 3.0).floor(), thirds.round() % 3.0);
    if count == 0.0 {
        format!("{part}/3")
    } else {
        format!("{count} {part}/3")
    }
}

/// Whether a measure in `second` adds to one in `first` (#840): any Unit of
/// the same family where a word or `+` joins them, and with nothing between,
/// only a smaller Unit of the same system, `1 lb 8 oz`.
pub(crate) fn adds_to(first: &Unit, second: &Unit, joined: bool) -> bool {
    second.family == first.family
        && (joined || (second.system == first.system && second.base < first.base))
}

/// **The line with a measure that adds to its amount folded into it**
/// (#840), and the sum: `1 cup plus 2 tablespoons flour` is `1.125 cup
/// flour`, so a line scaled or converted says the whole and never the first
/// part alone. Nothing where nothing adds to the amount.
///
/// `amount` is the first part's, as the line writes it ([`first_part`]).
fn with_the_sum(text: &str, language: &str, amount: &str, unit: &str) -> Option<Summed> {
    let source = words::of(language).unit(unit)?;
    let quantity = parse_amount(amount)?;
    let at = amount_at(text, language, amount, Some(unit))?;
    let after = &text[at + amount.len()..];
    let gap = after.len() - after.trim_start().len();
    if !after[gap..].starts_with(unit) {
        return None;
    }
    let rest_at = at + amount.len() + gap + whole_unit_word(&after[gap..], unit, language).len();
    let added = all_added_on(&text[rest_at..], language, source)?;
    let sum = exact_decimal(quantity + added.base / source.base);
    let folded = format!(
        "{}{sum}{}{}",
        &text[..at],
        &text[at + amount.len()..rest_at],
        &text[rest_at + added.end..]
    );
    Some(Summed {
        text: folded,
        amount: sum,
    })
}

/// **The amount the line writes first, where the Reading holds the whole of a
/// measure in two parts** (#872): the `1` of `1 lb 8 oz ground beef`, read as
/// `1.5` `lb`. Nothing where the line reads otherwise than the Reading says,
/// as after one corrected by hand.
fn first_part(text: &str, language: &str, amount: &str, unit: &str) -> Option<String> {
    let whole = parse_amount(amount)?;
    let (read, first) = crate::reading::read_with_first_part(text, language)?;
    let same = read.unit.as_deref() == Some(unit)
        && read.amount.as_deref().and_then(parse_amount) == Some(whole);
    same.then_some(first)
}

/// A line with a measure that adds to its amount folded in, and the amount
/// it now says.
struct Summed {
    text: String,
    amount: String,
}

/// A quantity as a decimal an amount is read back from, to six places.
fn exact_decimal(quantity: f64) -> String {
    trimmed(format!("{quantity:.6}"))
}

/// **Every other amount a scaled line holds, scaled as written** (#840):
/// the `½ tsp` of `or ½ tsp Morton kosher salt`, the `2 tbsp` of `(plus 2
/// tbsp)`, the `12 ounces` of `(about 12 ounces)` and the count of `(2
/// sticks)` or `(about 2 medium)`, a range at both ends. A Unit stays the
/// one written, as the line does, and the figure is said in the reader's
/// `language`. `rest` is what follows the line's own amount, its
/// restatements already gone, or a size in the Food's name, or a counted
/// container.
///
/// Left as written: one piece's share, `(about 200 g each)`; the size of one
/// piece, in brackets after an open Unit, `1 can (14 oz)` or `1 piece (2
/// cm)`, or before the Food, `4 (6 oz) salmon fillets`; a container's size,
/// the `14oz` of `or 1 14oz can`; and a number that is no amount, the `9` of
/// `(9-inch)`, `(85 percent lean)` or `type 55 or 65`.
fn scaled_extras(rest: &str, extras: &Extras<'_>) -> String {
    let mut changes = measures_scaled(rest, extras);
    changes.extend(counts_scaled(rest, extras, &changes));
    changes.sort_by_key(|change| change.start);
    // Each change is made on the text as written, so none may overlap.
    let mut kept: Vec<Change> = Vec::new();
    for change in changes {
        if kept.last().is_none_or(|last| last.end <= change.start) {
            kept.push(change);
        }
    }
    let mut out = rest.to_string();
    for change in kept.into_iter().rev() {
        out.replace_range(change.start..change.end, &change.said);
    }
    out
}

/// What [`scaled_extras`] needs to know of the line around them.
struct Extras<'a> {
    written_in_language: &'a str,
    /// The reader's, which says the figures.
    language: &'a str,
    /// The line's own Unit and Food, as its Reading has them, or the container
    /// as the Unit where [`containers_counted`] counts it.
    unit: Option<&'a str>,
    target: Option<&'a str>,
    scale: f64,
}

impl Extras<'_> {
    /// Whether a bracketed amount starting at `at` in `rest` is the size of
    /// one piece: every bracket after an open Unit, `1 can (14 oz)`, and one
    /// before the Food of a counted line, `4 (6 oz) salmon fillets`.
    fn sizes_one_piece(&self, rest: &str, at: usize) -> bool {
        let Some(open) = open_bracket_before(rest, at) else {
            return false;
        };
        let lists = words::of(self.written_in_language);
        match self.unit {
            Some(unit) => lists.unit(unit).is_none(),
            None => rest[..open].trim().is_empty(),
        }
    }

    /// A figure said in the reader's Language, with "about" before it where
    /// it was rounded and the line does not say so already.
    fn said(&self, rest: &str, at: usize, figure: &Figure, said: String) -> String {
        let lists = words::of(self.written_in_language);
        let said_about = rest[..at]
            .trim_end_matches(['(', ' '])
            .split_whitespace()
            .next_back()
            .is_some_and(|word| lists.approximately.has(word));
        if said_about {
            said
        } else {
            figure.about_if_due(said, self.language)
        }
    }
}

/// One change to the text after a line's amount: what stands from `start`
/// to `end` is to say `said`.
struct Change {
    start: usize,
    end: usize,
    said: String,
}

/// Where the innermost bracket open at `at` opens, or nothing.
fn open_bracket_before(rest: &str, at: usize) -> Option<usize> {
    let mut opens = Vec::new();
    for (index, c) in rest[..at].char_indices() {
        match c {
            '(' | '[' => opens.push(index),
            ')' | ']' => {
                opens.pop();
            }
            _ => {}
        }
    }
    opens.pop()
}

/// The amounts with a Unit of the closed set, scaled.
fn measures_scaled(rest: &str, extras: &Extras<'_>) -> Vec<Change> {
    let language = extras.written_in_language;
    let english = language == "en";
    let mut changes = Vec::new();
    for found in crate::reading::amounts_in_step(rest, language) {
        let written = found.written(rest);
        if found.each
            || extras.sizes_one_piece(rest, found.start)
            || opens_with_a_container(&rest[found.end..], language)
            || !written.starts_with(&found.amount)
        {
            continue;
        }
        // The low end of a range, `1 to` of `1 to 2 tablespoons`, is read
        // with it.
        let from = range_opened_before(rest, found.start, language).unwrap_or(found.start);
        let amount = &rest[from..found.start + found.amount.len()];
        let amount = if from == found.start {
            found.amount.as_str()
        } else {
            amount
        };
        let Some(figure) = figure_in(
            language,
            amount,
            Some(&found.unit),
            extras.scale,
            Measures::AsWritten,
            None,
        ) else {
            continue;
        };
        let Some(unit_at) = written[found.amount.len()..]
            .find(&found.unit)
            .map(|at| found.amount.len() + at)
        else {
            continue;
        };
        let word = whole_unit_word(&written[unit_at..], &found.unit, language);
        let unit_word = match figure.source {
            Some(source) if english && spells_out(word, source) => {
                counted_word(word, figure.rounded_high(), figure.written_high)
            }
            _ => word.to_string(),
        };
        let said = format!(
            "{}{}{unit_word}",
            figure.number(extras.language),
            &written[found.amount.len()..unit_at]
        );
        // A restatement after it in the other system goes, as the line's
        // own does.
        let end = if found.restated.is_some() {
            found.end
        } else {
            found.start + unit_at + word.len()
        };
        changes.push(Change {
            start: from,
            end,
            said: extras.said(rest, from, &figure, said),
        });
    }
    changes
}

/// Where a range ending in the amount at `at` starts: the `1` of `1 to 2`
/// or of `1-2`. Nothing where the amount opens no range.
fn range_opened_before(rest: &str, at: usize, language: &str) -> Option<usize> {
    let lists = words::of(language);
    let before = &rest[..at];
    if let Some(dashed) = before.strip_suffix(['-', '\u{2013}']) {
        let start = dashed
            .rfind(|c: char| c.is_whitespace() || c == '(')
            .map_or(0, |space| space + 1);
        return parse_amount(&dashed[start..]).map(|_| start);
    }
    let spans = word_spans(before);
    let [.., (low_at, low), (_, joining)] = spans.as_slice() else {
        return None;
    };
    let low_at = low_at + low.len() - low.trim_start_matches('(').len();
    (lists.amount_ranges.has(joining)
        && parse_amount(&before[low_at..low_at + low.trim_start_matches('(').len()]).is_some())
    .then_some(low_at)
}

/// The counts that open a bracket or follow a word offering a choice, `(2
/// sticks)`, `(about 2 medium)`, `or 1 egg`, scaled, and the word each
/// counts with it in English. `measured` are the changes already made.
fn counts_scaled(rest: &str, extras: &Extras<'_>, measured: &[Change]) -> Vec<Change> {
    let language = extras.written_in_language;
    let lists = words::of(language);
    let english = language == "en";
    let spans = word_spans(rest);
    let reads = |word: &str| parse_amount(word.trim_start_matches('(')).is_some();
    let mut changes = Vec::new();
    for (index, &(at, word)) in spans.iter().enumerate() {
        let opens_a_bracket = word.starts_with('(');
        // `or` between two numbers joins a range, `type 55 or 65`.
        let after_a_choice = index > 0
            && lists.choices.has(spans[index - 1].1)
            && !(index > 1 && reads(spans[index - 2].1));
        if !opens_a_bracket && !after_a_choice {
            continue;
        }
        let mut next = index;
        let mut start = at + usize::from(opens_a_bracket);
        if lists.approximately.has(&rest[start..at + word.len()]) {
            next += 1;
            let Some(&(later, _)) = spans.get(next) else {
                continue;
            };
            start = later;
        }
        let first = spans[next].1.trim_start_matches('(');
        if measured
            .iter()
            .any(|change| (change.start..change.end).contains(&start))
            || !first.starts_with(|c: char| c.is_ascii_digit() || is_fraction_glyph(c))
            || extras.sizes_one_piece(rest, start)
        {
            continue;
        }
        // The count may run on: `1 1/2`, `2 to 3`.
        let mut last = next;
        let joined = |from: usize, to: usize| {
            let end = spans[to].0 + spans[to].1.len();
            rest[start.max(spans[from].0)..end].to_string()
        };
        if spans
            .get(next + 1)
            .is_some_and(|(_, word)| word.contains('/'))
            && parse_amount(&joined(next, next + 1)).is_some()
        {
            last = next + 1;
        } else if spans
            .get(next + 1)
            .is_some_and(|(_, word)| lists.amount_ranges.has(word))
            && spans.get(next + 2).is_some_and(|(_, word)| reads(word))
        {
            last = next + 2;
        }
        let count = joined(next, last);
        if count_ends_in_a_sign(&count) {
            continue;
        }
        let Some(&(counted_at, counted)) = spans.get(last + 1) else {
            continue;
        };
        let counted = counted.trim_end_matches([')', ',', ';', '.']);
        // In a bracket the count is of something the line measures: an
        // open Unit, a size of the Food, or the Food itself.
        let counts_the_line = lists.open_units.has(counted)
            || lists.sizes.has(counted)
            || extras
                .target
                .and_then(|target| target.split_whitespace().next_back())
                .is_some_and(|food| same_noun(counted, food));
        if lists.unit(counted).is_some() || (opens_a_bracket && !counts_the_line) {
            continue;
        }
        let Some(figure) = figure_in(
            language,
            &count,
            None,
            extras.scale,
            Measures::AsWritten,
            None,
        ) else {
            continue;
        };
        let said = figure.number(extras.language);
        changes.push(Change {
            start,
            end: start + count.len(),
            said: extras.said(rest, start, &figure, said),
        });
        // The word it counts follows the new number in English: an open
        // Unit, `(2 sticks)`, or after a choice the last word of the Food
        // before a comma, a bracket or another amount, `or 2 eggs`.
        // The `x` of `or 1 x 800 g tin` counts nothing.
        let counted_at = if counted.trim_matches(crate::reading::TIMES).is_empty() {
            None
        } else if lists.open_units.has(counted) {
            Some((counted_at, counted))
        } else if after_a_choice && !opens_a_bracket {
            spans[last + 1..]
                .iter()
                .take_while(|(_, word)| {
                    !word.starts_with(['(', '+'])
                        && !word.starts_with(|c: char| c.is_ascii_digit())
                        && !lists.measure_adds.has(word)
                })
                .scan(false, |ended, &(at, word)| {
                    let taken = (!*ended).then_some((at, word));
                    *ended = word.ends_with([',', ';', ')']);
                    taken
                })
                .last()
                .map(|(at, word)| (at, word.trim_end_matches([')', ',', ';', '.'])))
                .filter(|(_, word)| !lists.sizes.has(word))
        } else {
            None
        };
        if english && let Some((at, word)) = counted_at {
            changes.push(Change {
                start: at,
                end: at + word.len(),
                said: counted_word(word, figure.rounded_high(), figure.written_high),
            });
        }
    }
    changes
}

/// Whether a count runs straight into a sign or a word that makes it no
/// count: the `9-inch` of `(9-inch)`, `85%`, `2x`.
fn count_ends_in_a_sign(count: &str) -> bool {
    let last = count.split_whitespace().next_back().unwrap_or(count);
    let figure_end = last
        .find(|c: char| !(c.is_ascii_digit() || is_fraction_glyph(c) || "./,".contains(c)))
        .unwrap_or(last.len());
    !last[figure_end..]
        .trim_end_matches([')', ',', ';'])
        .is_empty()
}

/// An English word that counts, made plural or singular with its new number.
fn counted_word(word: &str, now: f64, then: f64) -> String {
    let (now_plural, was_plural) = (plural(now, "en"), plural(then, "en"));
    if now_plural == was_plural {
        word.to_string()
    } else if now_plural {
        english_plural(word)
    } else {
        english_singular(word)
    }
}

/// The parts of a bracket's text that say an amount again each: split at
/// `;`, `=`, a comma before a space, and a slash between two words, never
/// inside `0,5` or `1/2`.
fn bracket_parts(inner: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut from = 0;
    for (at, c) in inner.char_indices() {
        let next = inner[at + c.len_utf8()..].chars().next();
        let before = inner[..at].chars().next_back();
        let splits = match c {
            ';' | '=' => true,
            ',' => next.is_none_or(char::is_whitespace),
            '/' => {
                !(before.is_some_and(|c| c.is_ascii_digit())
                    && next.is_some_and(|c| c.is_ascii_digit()))
            }
            _ => false,
        };
        if splits {
            parts.push(&inner[from..at]);
            from = at + c.len_utf8();
        }
    }
    parts.push(&inner[from..]);
    parts
}

/// Each word of `text` with the byte where it starts.
fn word_spans(text: &str) -> Vec<(usize, &str)> {
    text.split_whitespace()
        .map(|word| (word.as_ptr() as usize - text.as_ptr() as usize, word))
        .collect()
}

/// [`word_spans`] with a word cut before a slash that a number follows, the
/// `oz/680` of `8 oz/680 g`, as the line reader cuts it. `1/2` stays whole.
fn measure_spans(text: &str) -> Vec<(usize, &str)> {
    word_spans(text)
        .into_iter()
        .flat_map(|(at, word)| {
            let cut = word.char_indices().skip(1).find_map(|(slash, c)| {
                let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
                let next = word[slash + c.len_utf8()..].chars().next();
                (c == '/'
                    && !digit(word[..slash].chars().next_back())
                    && (digit(next) || next.is_some_and(is_fraction_glyph)))
                .then_some(slash)
            });
            let (first, second) = word.split_at(cut.unwrap_or(word.len()));
            [(at, first), (at + first.len(), second)]
        })
        .filter(|(_, word)| !word.is_empty())
        .collect()
}

/// How many leading words are an amount and a Unit of the closed set,
/// `240 ml`, `0.9-1 lb` or `1 2/3c`, or nothing where they are not.
fn measure_words(language: &str, words: &[&str]) -> Option<usize> {
    (1..=words.len().min(5))
        .rev()
        .find(|&taken| split_measure(language, &words[..taken].join(" ")).is_some())
}

/// **A measure, as its amount and its Unit**, `240 ml` or `0.9-1 lb`, or
/// the two written against each other, `2t` and `1 2/3c` (#698). Each is a
/// slice of `text`. Nothing where `text` is anything more or less than an
/// amount, single or a range, and a Unit of the closed set.
fn split_measure<'a>(language: &str, text: &'a str) -> Option<(&'a str, &'a str)> {
    let lists = words::of(language);
    let text = text.trim().trim_end_matches([',', ';']);
    text.char_indices().skip(1).find_map(|(at, character)| {
        // The Unit starts with a letter, so the amount before it is whole.
        if !character.is_alphabetic() && character != '#' {
            return None;
        }
        let amount = text[..at].trim();
        let unit = text[at..].trim();
        let reads = parse_amount(amount).is_some() || parse_range_in(language, amount).is_some();
        (reads && lists.unit(unit).is_some()).then_some((amount, unit))
    })
}

/// **A measure straight after an amount's Unit that says the amount again
/// in the other system** (#698): ` (1 2/3c)`, ` (about 1½ cups)`, and, where
/// `brackets_only` is false, ` / 0.9-1 lb`, ` or 2 tsp` and the bare
/// ` 6Tbsp` of *100g 6Tbsp tomato paste*.
///
/// Only the other system counts. In the same one a second measure adds to
/// the first, `1 lb 8 oz`, or says it again with no news for anybody. With no
/// bracket or slash, two weights or two volumes have to be about the same
/// amount too ([`Worth::can_be`]): `1 kg 6-8 oz steaks` is a kilogram of 6-8
/// oz steaks (#921).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restated {
    /// Where it ends in the text after the Unit, in bytes. It starts at the
    /// start of that text, with the space before it.
    pub end: usize,
    pub amount: String,
    pub unit: String,
    /// The system its Unit is in, never the amount's own.
    pub system: System,
}

/// How a second measure stands after the first.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Standing {
    /// ` (1 2/3c)`.
    Bracketed,
    /// ` / 0.9-1 lb`.
    Slashed,
    /// ` or 2 tsp`.
    Offered,
    /// ` 6Tbsp`, with nothing between.
    Bare,
}

/// A measure straight after an amount's Unit, whatever it says of it.
struct SecondMeasure {
    /// It as a [`Restated`], which it is only once [`restated_after`] has
    /// compared it with the amount: it may be in the amount's own system, or
    /// differ from it.
    said: Restated,
    standing: Standing,
    unit: &'static Unit,
    worth: Option<Worth>,
}

impl SecondMeasure {
    /// Whether it can be `amount` in `source` said again, as [`Worth::can_be`]
    /// has it. An amount that does not read is not compared.
    fn can_be(&self, amount: &str, source: &Unit, language: &str) -> bool {
        amount_ends(words::of(language), amount)
            .zip(self.worth)
            .is_none_or(|(ends, worth)| Worth::of(ends, source, 0.0).can_be(worth))
    }
}

/// How many times one measure may be the other where a line says one amount
/// twice, each rounded for its own kitchen: `1 oz 25 g`, `1 pint 600 ml` or the
/// Dutch `1 kopje 150 ml`, and never `8 oz 1 kg`.
const SAID_AGAIN_WITHIN: f64 = 1.6;

/// **What a written measure is worth**, from its low end to its high one in
/// the base of its family, the two alike where it is no range.
#[derive(Clone, Copy)]
pub(crate) struct Worth {
    family: Family,
    low: f64,
    high: f64,
}

impl Worth {
    /// The two ends of an amount in `unit`, with `added` to each, in the base
    /// of its family.
    pub(crate) fn of((low, high): (f64, f64), unit: &Unit, added: f64) -> Self {
        Worth {
            family: unit.family,
            low: low * unit.base + added,
            high: high * unit.base + added,
        }
    }

    /// **Whether the two can be one amount said twice** (#916, #921). The
    /// line reader and the scaler both ask it. A cup and its grams cannot be
    /// compared, so they can.
    pub(crate) fn can_be(self, other: Worth) -> bool {
        self.family != other.family
            || self.low <= other.high * SAID_AGAIN_WITHIN
                && other.low <= self.high * SAID_AGAIN_WITHIN
    }
}

/// The two ends of an amount as a Reading holds it, alike where it is no
/// range.
pub(crate) fn amount_ends(lists: &words::Words, amount: &str) -> Option<(f64, f64)> {
    parse_amount(amount)
        .map(|worth| (worth, worth))
        .or_else(|| parse_range(lists, amount))
}

/// [`Restated`] in `rest`, the text after `amount` written in `source`.
pub fn restated_after(
    rest: &str,
    language: &str,
    amount: &str,
    source: &Unit,
    brackets_only: bool,
) -> Option<Restated> {
    second_measure(rest, language, source, brackets_only)
        .filter(|second| {
            second.unit.system != source.system
                && (matches!(second.standing, Standing::Bracketed | Standing::Slashed)
                    || second.can_be(amount, source, language))
        })
        .map(|second| second.said)
}

/// **Where a size the Food's name opens with ends in `rest`**, the ` 6-8 oz`
/// of `1 kg 6-8 oz steaks` (#921): a measure in the other system with nothing
/// before it, which cannot be the amount said again. The line reader leaves
/// it in the name, so it is never scaled, and nor is the size said again, ` 8
/// oz / 225 g`, or its other end, ` 6 oz to 8 oz`.
fn size_in_the_name(rest: &str, language: &str, amount: &str, source: &Unit) -> Option<usize> {
    let size = second_measure(rest, language, source, false).filter(|second| {
        second.standing == Standing::Bare
            && second.unit.system != source.system
            && !second.can_be(amount, source, language)
    })?;
    let mut end = size.said.end;
    loop {
        let after = &rest[end..];
        let joining = after.split_whitespace().next().unwrap_or_default();
        let past = if words::of(language).amount_ranges.has(joining) {
            after.len() - after.trim_start().len() + joining.len()
        } else {
            0
        };
        let more = second_measure(&after[past..], language, size.unit, false).filter(|more| {
            let goes_on = if past > 0 {
                Standing::Bare
            } else {
                Standing::Slashed
            };
            more.standing == goes_on && more.can_be(&size.said.amount, size.unit, language)
        });
        let Some(more) = more else {
            return Some(end);
        };
        end += past + more.said.end;
    }
}

/// [`SecondMeasure`] in `rest`, the text after an amount written in `source`.
fn second_measure(
    rest: &str,
    language: &str,
    source: &Unit,
    brackets_only: bool,
) -> Option<SecondMeasure> {
    let lists = words::of(language);
    // Both may stand in one bracket, `Beef (1 lb 450 g)`, and nothing past it
    // is the measure (#916).
    let rest = &rest[..closing_bracket(rest).unwrap_or(rest.len())];
    let trimmed = rest.trim_start();
    let offset = |inner: &str| inner.as_ptr() as usize - rest.as_ptr() as usize;
    let (amount, unit, end, standing) = if let Some(inside) = trimmed.strip_prefix('(') {
        let close = inside.find(')')?;
        // A bracket may say the amount more than once, `(8 Tbsp; 113g)`:
        // each part is a measure, and the first in the other system is the
        // one restated (#840).
        let measures: Vec<(&str, &str)> = bracket_parts(&inside[..close])
            .into_iter()
            .map(|part| {
                let part = part.trim();
                let figure = match part.split_whitespace().next() {
                    Some(word) if lists.approximately.has(word) => part[word.len()..].trim(),
                    _ => part,
                };
                split_measure(language, figure)
            })
            .collect::<Option<_>>()?;
        let (amount, unit) = measures
            .iter()
            .find(|(_, unit)| {
                lists
                    .unit(unit)
                    .is_some_and(|unit| unit.system != source.system)
            })
            .or(measures.first())
            .copied()?;
        (
            amount,
            unit,
            offset(inside) + close + 1,
            Standing::Bracketed,
        )
    } else if brackets_only {
        return None;
    } else {
        let (after, standing) = match trimmed.strip_prefix('/') {
            Some(after) => (after, Standing::Slashed),
            None => match trimmed.split_whitespace().next() {
                Some(word) if lists.choices.has(word) => {
                    (&trimmed[word.len()..], Standing::Offered)
                }
                _ => (trimmed, Standing::Bare),
            },
        };
        let words = measure_spans(after);
        let texts: Vec<&str> = words.iter().map(|(_, word)| *word).collect();
        let taken = measure_words(language, &texts)?;
        let (from, _) = words[0];
        let (last, word) = words[taken - 1];
        let (amount, unit) = split_measure(language, &after[from..last + word.len()])?;
        (amount, unit, offset(unit) + unit.len(), standing)
    };
    let second = lists.unit(unit)?;
    // Said again in two parts, `/3lb 5oz` (#840), the whole is the amount.
    let added =
        added_on(&rest[end..], language, second).filter(|_| standing != Standing::Bracketed);
    // What a word joins to it may be the first amount's, as the line reader
    // has it, so only a part with nothing before it counts in what it is
    // worth.
    let more = added
        .as_ref()
        .filter(|added| !added.joined)
        .map_or(0.0, |added| added.base);
    let worth = amount_ends(lists, amount).map(|ends| Worth::of(ends, second, more));
    let (amount, end) = match parse_amount(amount).zip(added) {
        Some((quantity, added)) => (
            exact_decimal(quantity + added.base / second.base),
            end + added.end,
        ),
        None => (amount.to_string(), end),
    };
    Some(SecondMeasure {
        said: Restated {
            end,
            amount,
            unit: unit.to_string(),
            system: second.system,
        },
        standing,
        unit: second,
        worth,
    })
}

impl Restated {
    /// Whether a reader in `measures` is better given this than the amount
    /// it restates: it is in their own system, and so, being in the other
    /// one, the amount is not (#698). An American is handed the teaspoons
    /// the line wrote, not an ounce figure made from its grams.
    pub fn is_readers_own(&self, measures: Measures) -> bool {
        match measures {
            Measures::Metric => self.system == System::Metric,
            Measures::Us => self.system == System::Customary,
            Measures::AsWritten => false,
        }
    }
}

/// The short line beside an Ingredient Line, [`measured_line_in`], made from
/// the measure the line restates where that is the reader's own
/// ([`Restated::is_readers_own`]): `7g (2t)` read as written, by an American,
/// needs nothing beside it (#698).
#[allow(clippy::too_many_arguments)]
pub fn measured_line_of(
    text: &str,
    written_in_language: &str,
    amount: Option<&str>,
    unit: Option<&str>,
    scale: f64,
    measures: Measures,
    language: &str,
    cup_weight_grams: Option<f64>,
) -> Option<String> {
    // A measure that adds to the amount is measured with it, so `1 lb 8 oz`
    // is about 680 g and not the pound alone (#840).
    let summed = amount.zip(unit).and_then(|(amount, unit)| {
        let first = first_part(text, written_in_language, amount, unit);
        let amount = first.as_deref().unwrap_or(amount);
        with_the_sum(text, written_in_language, amount, unit)
    });
    let (text, amount) = match &summed {
        Some(summed) => (summed.text.as_str(), Some(summed.amount.as_str())),
        None => (text, amount),
    };
    let restated = amount.zip(unit).and_then(|(amount, unit)| {
        readers_own_in_line(text, written_in_language, amount, unit, measures)
    });
    // A can's volume stays one, as in [`scaled_line_in`] (#735).
    let cup_weight_grams = cup_weight_grams.filter(|_| {
        amount
            .and_then(|amount| container_size(text, written_in_language, amount, unit))
            .is_none()
    });
    let (amount, unit) = match &restated {
        Some(restated) => (Some(restated.amount.as_str()), Some(restated.unit.as_str())),
        None => (amount, unit),
    };
    measured_line_in(
        written_in_language,
        amount,
        unit,
        scale,
        measures,
        language,
        cup_weight_grams,
    )
}

/// **The measure an Ingredient Line restates its amount in, where that is
/// the reader's own** ([`Restated::is_readers_own`]): the `5 3/4c` of
/// `680g (5 3/4c) All-purpose flour`, for an American. A Step naming the
/// line's own amount is given it too, so the list and the Step say one
/// figure (#705).
pub fn readers_own_in_line(
    text: &str,
    written_in_language: &str,
    amount: &str,
    unit: &str,
    measures: Measures,
) -> Option<Restated> {
    let source = words::of(written_in_language).unit(unit)?;
    // Only for a Reading of the whole (#872): the first part alone, stored
    // before, is not the amount a restatement after both says.
    let summed = first_part(text, written_in_language, amount, unit)
        .and_then(|first| with_the_sum(text, written_in_language, &first, unit));
    let (text, amount) = match &summed {
        Some(summed) => (summed.text.as_str(), summed.amount.as_str()),
        None => (text, amount),
    };
    let at = amount_at(text, written_in_language, amount, Some(unit))?;
    let after = text[at + amount.len()..].trim_start();
    let rest = after.strip_prefix(whole_unit_word(after, unit, written_in_language))?;
    restated_after(rest, written_in_language, amount, source, false)
        .filter(|restated| restated.is_readers_own(measures))
}

/// Whether two amounts, each with its Unit as written in `language`, are
/// the same measure: `680` `g` and `680` `grams`.
pub fn same_measure(language: &str, one: (&str, &str), other: (&str, &str)) -> bool {
    let lists = words::of(language);
    let unit_of = |unit: &str| lists.unit(unit).map(|unit| unit.id);
    let ends = |amount: &str| amount_ends(lists, amount);
    let close = |a: f64, b: f64| (a - b).abs() < 1e-9;
    unit_of(one.1).is_some()
        && unit_of(one.1) == unit_of(other.1)
        && ends(one.0)
            .zip(ends(other.0))
            .is_some_and(|((low, high), (other_low, other_high))| {
                close(low, other_low) && close(high, other_high)
            })
}

/// Whether one amount is less than another of the same family, each with its
/// Unit as written in `language`: `2` `tbsp` of `1/4` `cup`. Two within a
/// twentieth of each other are the same amount said in two systems, `250` `ml`
/// of `1` `cup`, and neither is less.
pub fn smaller_measure(language: &str, one: (&str, &str), other: (&str, &str)) -> bool {
    let lists = words::of(language);
    let (Some(unit), Some(other_unit)) = (lists.unit(one.1), lists.unit(other.1)) else {
        return false;
    };
    unit.family == other_unit.family
        && amount_ends(lists, one.0)
            .zip(amount_ends(lists, other.0))
            .is_some_and(|((_, high), (low, _))| high * unit.base < low * other_unit.base * 0.95)
}

/// **One amount, scaled and converted, before it is worded.** A range keeps
/// both its ends, each in the Unit the larger one is worded in.
struct Figure {
    low: Option<f64>,
    high: f64,
    /// The larger end as written, before scaling.
    written_high: f64,
    unit: Option<&'static Unit>,
    as_written: Option<String>,
    source: Option<&'static Unit>,
    /// Into another Unit than the one written.
    converted: bool,
    /// Kamosu rounded or converted, so the figure is not exact (#680).
    about: bool,
    /// The line already says this, in this Unit and at this number.
    unchanged: bool,
    /// What is left after a spoon carried up into a bigger tool, in the
    /// smaller ones: the `2 tbsp` of `½ cup + 2 tbsp` (#705).
    smaller: Vec<(f64, &'static Unit)>,
    /// A range converted into ounces, said in whole ounces (#705).
    whole_ounces: bool,
}

impl Figure {
    /// One end rounded to the marks it is said on.
    fn round(&self, quantity: f64) -> f64 {
        if self.whole_ounces {
            quantity.round().max(1.0)
        } else {
            round_line(quantity, self.unit)
        }
    }

    fn rounded_high(&self) -> f64 {
        self.round(self.high)
    }

    fn number(&self, language: &str) -> String {
        let one = |quantity: f64| number_for(self.round(quantity), self.unit, language);
        match self.low {
            Some(low) => format!("{}-{}", one(low), one(self.high)),
            None => one(self.high),
        }
    }

    /// The Unit's word, and the rest in each smaller tool after it where a
    /// spoon was carried up: `cup + 2 tbsp`.
    fn unit_word(&self, language: &str) -> String {
        let word = match (&self.unit, &self.as_written) {
            (Some(unit), _) => display(unit, language, plural(self.rounded_high(), language)),
            (None, Some(written)) => written.clone(),
            (None, None) => String::new(),
        };
        self.smaller.iter().fold(word, |said, &(quantity, unit)| {
            let rounded = round_line(quantity, Some(unit));
            format!(
                "{said} + {} {}",
                number_for(rounded, Some(unit), language),
                display(unit, language, plural(rounded, language))
            )
        })
    }

    /// The figure and its Unit, with "about" where it is due.
    fn said(&self, language: &str) -> String {
        let number = self.number(language);
        let unit = self.unit_word(language);
        let said = if unit.is_empty() {
            number
        } else {
            format!("{number} {unit}")
        };
        self.about_if_due(said, language)
    }

    /// "about" before a figure Kamosu rounded or converted, and nothing
    /// before one that is exact (#680).
    fn about_if_due(&self, said: String, language: &str) -> String {
        if self.about {
            format!("{} {said}", about(language))
        } else {
            said
        }
    }
}

/// **The tool in an American drawer that measures this** (#698), the
/// largest that says it: a cup, then a tablespoon, then a teaspoon, or a
/// pound, then an ounce. The Unit written is held to the same test, so a
/// sixteenth of a cup goes on to the tablespoon. Nothing where the Unit
/// written is the one, or is neither a spoon, a cup nor a weight.
///
/// A tool says it when every end of the amount, `share` being the lower
/// end's share of the higher in a range, sits at or above its smallest
/// measure (a quarter cup, one tablespoon, one pound) and, for a cup made
/// from spoons, on a cup the set has (a quarter or a third), and when it is
/// no further from the arithmetic than the Unit written. So `6 tsp` is
/// `2 tbsp`, `15 tsp` is `5 tbsp`, `16 tsp` is `⅓ cup`, while `4 tsp` stays
/// four rather than become about 1¼ tablespoons and `6 tbsp` is no ⅜ cup.
fn drawers_tool(
    quantity: f64,
    written: &'static Unit,
    share: Option<f64>,
) -> Option<&'static Unit> {
    let tools: &[&'static str] = match written.id {
        "teaspoon" | "tablespoon" | "cup" => &["cup", "tablespoon", "teaspoon"],
        "ounce" | "pound" => &["pound", "ounce"],
        _ => return None,
    };
    let base = quantity * written.base;
    let ends = |unit: &'static Unit| {
        let high = base / unit.base;
        [Some(high), share.map(|share| high * share)]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
    };
    let off = |unit: &'static Unit| -> f64 {
        ends(unit)
            .iter()
            .map(|end| (round_line(*end, Some(unit)) - end).abs() * unit.base)
            .sum()
    };
    let says_it = |unit: &'static Unit| {
        let smallest = match unit.id {
            "cup" => 0.25,
            "tablespoon" | "pound" => 1.0,
            _ => 0.0,
        };
        // Spoons become cups only on a cup the set has. A cup the recipe
        // wrote stays a cup at its eighths, and an eighth no cup holds is
        // said with spoons after it, by `cup_with_spoons` (#712).
        let on_a_mark = |end: f64| unit.id != "cup" || unit.id == written.id || on_the_cups(end);
        ends(unit)
            .iter()
            .all(|&end| end >= smallest - 1e-9 && on_a_mark(end))
            && off(unit) <= off(written) + 1e-9
    };
    tools
        .iter()
        .map(|id| unit_by_id(id))
        .find(|unit| says_it(unit))
        .filter(|unit| unit.id != written.id)
}

/// [`Figure`] for an amount as written, a single one or a range, or nothing
/// where it is neither.
fn figure_in(
    written_in_language: &str,
    amount: &str,
    unit: Option<&str>,
    scale: f64,
    measures: Measures,
    cup_weight_grams: Option<f64>,
) -> Option<Figure> {
    let (low, high) = match parse_amount(amount) {
        Some(quantity) => (None, quantity),
        None => {
            let (low, high) = parse_range_in(written_in_language, amount)?;
            (Some(low), high)
        }
    };
    if !scale.is_finite() || scale <= 0.0 || high <= 0.0 {
        return None;
    }
    let source = unit.and_then(|unit| words::of(written_in_language).unit(unit));
    let mut measured = convert(high * scale, source, unit, measures, cup_weight_grams);
    // Too little for the reader's Unit, `about 0 oz` of yeast: the Unit
    // written says it better than a figure of nothing (#698).
    if measured.unit.map(|u| u.system) != source.map(|u| u.system)
        && rounds_to_nothing(
            measured.quantity,
            line_step(measured.quantity, measured.unit),
        )
    {
        measured = Measured {
            quantity: high * scale,
            unit: source,
            as_written: None,
        };
    }
    // Below one, a kilogram or a litre scaled for a metric reader is said in
    // grams or millilitres, as a scale and a jug mark it (#840): an eighth of
    // `1 l de lait` is about 130 ml, never `0,15 l`.
    if scale != 1.0
        && measures == Measures::Metric
        && let Some(big) = measured.unit.filter(|unit| smaller_metric(unit).is_some())
        && measured.quantity < 1.0
    {
        let base = measured.quantity * big.base;
        let small = match big.family {
            Family::Mass => in_metric_mass(base),
            Family::Volume => in_metric_volume(base),
        };
        // Just under one rounds to a thousand of the smaller Unit, which
        // the bigger one says.
        if round_line(small.quantity, small.unit) < 1000.0 {
            measured = small;
        }
    }
    // Scaled, an American measure is said with the tool that measures it,
    // `6 tsp` as `2 tbsp` (#698). Read as written it is left as the cook
    // wrote it, the rule [`convert`] keeps.
    if scale != 1.0
        && measures == Measures::Us
        && let Some(written) = source
        && measured.unit.map(|u| u.id) == Some(written.id)
        && let Some(tool) = drawers_tool(measured.quantity, written, low.map(|low| low / high))
    {
        measured = Measured {
            quantity: measured.quantity * written.base / tool.base,
            unit: Some(tool),
            as_written: None,
        };
    }
    // Another Unit of the same system is exact arithmetic, `6 tsp` being
    // `2 tbsp`; only another system, or rounding, makes a figure "about".
    let crossed = measured.unit.map(|u| u.system) != source.map(|u| u.system);
    // A scaled spoon that reaches a bigger tool is carried up into it, the
    // rest said with the smaller ones (#705): `10 tbsp` is `½ cup + 2 tbsp`.
    // A scaled cup that no measuring cup holds is said the same way (#712):
    // `⅝ cup` is `½ cup + 2 tbsp`. So is a tablespoon between its own marks
    // (#710), unless it was converted: that is a guess already, and one tool
    // says it.
    let mut smaller = Vec::new();
    let mut carried_inexact = false;
    if scale != 1.0
        && measures == Measures::Us
        && low.is_none()
        && let Some(carried) = carried_up(measured.quantity, measured.unit)
            .or_else(|| cup_with_spoons(measured.quantity, measured.unit))
            .or_else(|| {
                let unit = measured.unit.filter(|_| !crossed)?;
                tablespoons_with_teaspoons(measured.quantity, unit)
            })
    {
        measured = Measured {
            quantity: carried.count,
            unit: Some(carried.big),
            as_written: None,
        };
        smaller = carried.smaller;
        carried_inexact = carried.inexact;
    }
    // Every conversion is a ratio, so the lower end is worth the same share
    // of the larger one after it as before.
    let low_measured = low.map(|low| measured.quantity * low / high);

    // A cup or a spoon said with smaller tools after it is worded anew, as a
    // conversion is.
    let converted = measured.unit.map(|u| u.id) != source.map(|u| u.id) || !smaller.is_empty();
    let rounded = |quantity: f64| (round_line(quantity, measured.unit) - quantity).abs() > 1e-9;
    let about = crossed
        || rounded(measured.quantity)
        || low_measured.is_some_and(rounded)
        || carried_inexact;
    // A range converted into ounces is a guess at both ends already, so it
    // is said in the whole ounces a kitchen scale shows (#705), where whole
    // ounces still tell its ends apart: `20-30 g` is no `1-1 oz`.
    let whole_ounces = crossed
        && measured.unit.is_some_and(|unit| unit.id == "ounce")
        && low_measured
            .is_some_and(|low| low.round() >= 2.0 && low.round() < measured.quantity.round());
    // The comparison is on the rounded figure, because that is the one a
    // reader would be comparing against the line above.
    let same = |now: f64, then: f64| round_line(now, measured.unit) == round_line(then, source);
    let unchanged = !converted
        && same(measured.quantity, high)
        && match (low_measured, low) {
            (Some(now), Some(then)) => same(now, then),
            _ => true,
        };
    Some(Figure {
        low: low_measured,
        high: measured.quantity,
        written_high: high,
        unit: measured.unit,
        as_written: measured.as_written,
        source,
        converted,
        about,
        unchanged,
        smaller,
        whole_ounces,
    })
}

/// Whether a set of measuring cups measures this many cups: whole cups and
/// a quarter, a third, a half, two thirds or three quarters.
fn on_the_cups(cups: f64) -> bool {
    let whole = |n: f64| (n.round() - n).abs() < 1e-9;
    whole(cups * 4.0) || whole(cups * 3.0)
}

/// **A cup amount no measuring cup holds, in cups and spoons** (#712): where
/// the figure a cup line is read to, its eighths and thirds, lands on no cup
/// the set has, the amount carried up from tablespoons, so ⅔ cup at 1¼ is
/// `¾ cup + 1 tbsp + 1 tsp`. Where that needs a fraction of a teaspoon it is
/// the rounded figure carried instead, so 3.9 cups is `about 3¾ cups + 2
/// tbsp` and never adds a teaspoon's eighths to a figure already rounded.
fn cup_with_spoons(quantity: f64, unit: Option<&'static Unit>) -> Option<Carried> {
    let cup = unit.filter(|unit| unit.id == "cup")?;
    let rounded = round_line(quantity, Some(cup));
    if on_the_cups(rounded) {
        return None;
    }
    let tablespoon = unit_by_id("tablespoon");
    let in_spoons = |cups: f64| carried_up(cups * cup.base / tablespoon.base, Some(tablespoon));
    let exact = in_spoons(quantity)?;
    let whole_teaspoons = exact
        .smaller
        .iter()
        .all(|&(count, unit)| unit.id != "teaspoon" || (count.round() - count).abs() < 1e-9);
    if !exact.inexact && whole_teaspoons {
        return Some(exact);
    }
    let mut carried = in_spoons(rounded)?;
    carried.inexact = true;
    Some(carried)
}

/// **A tablespoon amount between the tablespoon's quarter marks, in whole
/// tablespoons and the teaspoons left** (#710), where those say it more
/// nearly than the marks do: `2⅔ tbsp` is `2 tbsp + 2 tsp`. A quarter cup and
/// up is [`carried_up`]'s.
fn tablespoons_with_teaspoons(quantity: f64, unit: &'static Unit) -> Option<Carried> {
    if unit.id != "tablespoon" || quantity < 1.0 - 1e-9 {
        return None;
    }
    let carried = in_tools(quantity * unit.base).filter(|carried| !carried.smaller.is_empty())?;
    let off = |tablespoons: f64| (tablespoons - quantity).abs();
    let by_tablespoon = off(round_line(quantity, Some(unit)));
    (off(carried.base() / unit.base) < by_tablespoon - 1e-9).then_some(carried)
}

/// **A spoon amount carried up into bigger tools** (#705), as an American
/// recipe writes `½ cup + 2 tbsp`: as many quarter cups as it holds, then
/// whole tablespoons, then the teaspoons left.
struct Carried {
    /// The biggest tool, and how many of it.
    big: &'static Unit,
    count: f64,
    /// The rest, in each smaller tool that holds some.
    smaller: Vec<(f64, &'static Unit)>,
    /// Rounding the teaspoons left changed the amount.
    inexact: bool,
}

impl Carried {
    /// What every tool's share comes to, in the Unit's own base.
    fn base(&self) -> f64 {
        let smaller = self.smaller.iter().map(|(count, unit)| count * unit.base);
        self.count * self.big.base + smaller.sum::<f64>()
    }
}

/// [`Carried`] for an amount that reaches a tablespoon, from teaspoons, or a
/// quarter cup, from tablespoons, and nothing for any other.
fn carried_up(quantity: f64, unit: Option<&'static Unit>) -> Option<Carried> {
    let unit = unit?;
    let millilitres = quantity * unit.base;
    let reaches = match unit.id {
        "teaspoon" => unit_by_id("tablespoon").base,
        "tablespoon" => unit_by_id("cup").base / 4.0,
        _ => return None,
    };
    if millilitres < reaches - 1e-9 {
        return None;
    }
    in_tools(millilitres)
}

/// An amount in millilitres as quarter cups, whole tablespoons and the
/// teaspoons left, or nothing where it holds none of them.
fn in_tools(millilitres: f64) -> Option<Carried> {
    let cup = unit_by_id("cup");
    let tablespoon = unit_by_id("tablespoon");
    let teaspoon = unit_by_id("teaspoon");
    let quarter_cup = cup.base / 4.0;
    // The teaspoons past the last whole tablespoon are rounded to a
    // teaspoon's marks first, and may round up to one more tablespoon.
    let teaspoons = millilitres / teaspoon.base;
    let whole_spoons = (teaspoons / 3.0 + 1e-9).floor();
    // Rounded plainly on those marks, a tie always upwards, so a remainder of nothing, or of next
    // to nothing left by the arithmetic, is no teaspoon at all.
    let remainder = teaspoons - whole_spoons * 3.0;
    let mark = line_step(remainder, Some(teaspoon));
    let rounded = whole_spoons * 3.0 + (remainder / mark + 1e-9).round() * mark;
    let inexact = (rounded - teaspoons).abs() > 1e-9;
    let mut left = rounded * teaspoon.base;
    let mut take = |mark: f64| {
        let marks = (left / mark + 1e-9).floor();
        left -= marks * mark;
        marks
    };
    let quarters = take(quarter_cup);
    let spoons = take(tablespoon.base);
    let mut parts = [
        (quarters / 4.0, cup),
        (spoons, tablespoon),
        (left / teaspoon.base, teaspoon),
    ]
    .into_iter()
    .filter(|(count, _)| *count > 1e-9);
    let (count, big) = parts.next()?;
    Some(Carried {
        big,
        count,
        smaller: parts.collect(),
        inexact,
    })
}

/// **A range written as an amount**, `500-700` or `2 to 3`, as its two ends
/// (ADR 0060). The same test the line reader makes: two amounts joined by a
/// hyphen, a dash or one of the Language's range words.
pub(crate) fn parse_range_in(language: &str, text: &str) -> Option<(f64, f64)> {
    parse_range(words::of(language), text)
}

/// [`parse_range_in`], in one set of words.
pub(crate) fn parse_range(lists: &words::Words, text: &str) -> Option<(f64, f64)> {
    let parts: Vec<&str> = text.split_whitespace().collect();
    let joined = parts
        .iter()
        .position(|word| lists.amount_ranges.has(word))
        .map(|at| (parts[..at].join(" "), parts[at + 1..].join(" ")));
    let (low, high) = joined.or_else(|| {
        let (low, high) = text.split_once(['-', '\u{2013}', '\u{2014}'])?;
        Some((low.to_string(), high.to_string()))
    })?;
    let (low, high) = (parse_amount(&low)?, parse_amount(&high)?);
    (low <= high).then_some((low, high))
}

/// The English plural of the word a line counts with: `head` to `heads`,
/// `pinch` to `pinches`, `cherry` to `cherries`. The plurals no rule
/// reaches are words, in the English word file's `irregular` list.
fn english_plural(word: &str) -> String {
    let lower = word.to_lowercase();
    if let Some((many, _)) = words::of("en")
        .irregular
        .iter()
        .find(|(_, one)| **one == lower)
    {
        return with_capital_of(word, many);
    }
    if ["ss", "sh", "ch", "x", "z"]
        .iter()
        .any(|end| lower.ends_with(end))
    {
        return format!("{word}es");
    }
    if lower.ends_with('s') {
        return word.to_string();
    }
    if let Some(stem) = lower.strip_suffix('y')
        && stem
            .chars()
            .next_back()
            .is_some_and(|c| !"aeiou".contains(c))
    {
        return format!("{}ies", &word[..word.len() - 1]);
    }
    format!("{word}s")
}

/// The other way: `heads` to `head`, `cherries` to `cherry`, and a word that
/// only ends in an s, `asparagus`, left as it is.
fn english_singular(word: &str) -> String {
    let lower = word.to_lowercase();
    if let Some(one) = words::of("en").irregular.get(&lower) {
        return with_capital_of(word, one);
    }
    if ["ss", "us", "is"].iter().any(|end| lower.ends_with(end)) {
        return word.to_string();
    }
    if lower.len() > 4 && lower.ends_with("ies") {
        return format!("{}y", &word[..word.len() - 3]);
    }
    if ["sses", "shes", "ches", "xes", "zes", "oes"]
        .iter()
        .any(|end| lower.ends_with(end))
    {
        return word[..word.len() - 2].to_string();
    }
    if lower.ends_with('s') {
        return word[..word.len() - 1].to_string();
    }
    word.to_string()
}

/// **A Yield's noun for one and for many** (#705), in the recipe's Language,
/// whichever of the two it wrote: a screen counting servings one at a time
/// says `1 serving` and `2 servings` from it. The grammar is here and the
/// plurals no rule reaches are the word files' `irregular` lists. Only the
/// last word counts, so `ring cake` is `ring cakes`.
pub struct YieldNouns {
    pub one: String,
    pub many: String,
}

pub fn yield_nouns(amount: &str, noun: &str, language: &str) -> YieldNouns {
    let (head, last) = match noun.rsplit_once(' ') {
        Some((head, last)) => (format!("{head} "), last),
        None => (String::new(), noun),
    };
    // A noun after one, or after a figure in the singular, is the one.
    let written_one = parse_amount(amount).is_some_and(|quantity| !plural(quantity, language));
    let (one, many) = if written_one {
        (last.to_string(), noun_many(last, language))
    } else {
        (noun_one(last, language), last.to_string())
    };
    YieldNouns {
        one: format!("{head}{one}"),
        many: format!("{head}{many}"),
    }
}

/// The singular of a plural noun in `language`.
fn noun_one(word: &str, language: &str) -> String {
    let lower = word.to_lowercase();
    if let Some(one) = words::of(language).irregular.get(&lower) {
        return with_capital_of(word, one);
    }
    let strip = |end: &str| word[..word.len() - end.len()].to_string();
    match language {
        "en" => english_singular(word),
        "fr" if lower.ends_with("eaux") || lower.ends_with("eux") => strip("x"),
        "fr" if lower.len() > 2 && lower.ends_with('s') => strip("s"),
        "es" if lower.ends_with("ones") => format!("{}ón", strip("ones")),
        "es" if lower.ends_with("ces") => format!("{}z", strip("ces")),
        // *Panes* is *pan* and *unidades* *unidad*, a vowel before the
        // last consonant, while *postres* is *postre*.
        "es" if lower.len() > 3
            && lower.ends_with("es")
            && lower[..lower.len() - 2].ends_with(['l', 'n', 'r', 'd', 'j'])
            && lower[..lower.len() - 3].ends_with(|c: char| "aeiouáéíóú".contains(c)) =>
        {
            strip("es")
        }
        "es" if lower.len() > 2 && lower.ends_with('s') => strip("s"),
        "nl" => crate::dutch::singular(words::of(language), word),
        _ => word.to_string(),
    }
}

/// The plural of a singular noun in `language`, or the word itself where
/// the grammar here cannot say.
fn noun_many(word: &str, language: &str) -> String {
    let lower = word.to_lowercase();
    if let Some((many, _)) = words::of(language)
        .irregular
        .iter()
        .find(|(_, one)| **one == lower)
    {
        return with_capital_of(word, many);
    }
    let vowel = |c: char| "aeiouáéíóú".contains(c);
    match language {
        "en" => english_plural(word),
        "fr" if lower.ends_with(['s', 'x', 'z']) => word.to_string(),
        "fr" if lower.ends_with("eau") => format!("{word}x"),
        "fr" => format!("{word}s"),
        "es" if lower.ends_with("ón") => {
            format!("{}ones", &word[..word.len() - "ón".len()])
        }
        "es" if lower.ends_with('z') => format!("{}ces", &word[..word.len() - 1]),
        "es" if lower.ends_with(vowel) => format!("{word}s"),
        "es" => format!("{word}es"),
        "nl" => crate::dutch::plural(words::of(language), word),
        _ => word.to_string(),
    }
}

/// Scale, then convert — never the other way round, and never rounding in
/// between (ADR 0016: "round last, once").
fn convert(
    scaled: f64,
    source: Option<&'static Unit>,
    written: Option<&str>,
    measures: Measures,
    cup_weight_grams: Option<f64>,
) -> Measured {
    // A Unit outside the closed set, or a reader who asked for no conversion:
    // the quantity multiplies and the unit is untouched.
    let Some(source) = source.filter(|_| measures != Measures::AsWritten) else {
        return Measured {
            quantity: scaled,
            unit: source,
            as_written: written.map(str::to_string),
        };
    };

    // A recipe already in your measures is untouched (ADR 0016). Kamosu
    // converts BETWEEN systems and never re-expresses within one: an American
    // told that her `4 tsp` is `about 1¼ tbsp` has been given a second way to
    // say a thing she already has the spoons for, and a line that says nothing
    // new is exactly the line the ADR wanted absent. Scaling still applies —
    // it is what the fall-through below carries.
    let reader = match measures {
        Measures::Metric => System::Metric,
        Measures::Us => System::Customary,
        Measures::AsWritten => unreachable!("as-written left before conversion"),
    };
    if source.system == reader {
        return Measured {
            quantity: scaled,
            unit: Some(source),
            as_written: None,
        };
    }

    let base = scaled * source.base;
    match (measures, source.family) {
        // A metric kitchen has scales, so a customary volume of a dry good
        // becomes a weight — the one cross-family crossing there is, and the
        // whole reason a Cup Weight exists.
        (Measures::Metric, Family::Volume) if source.system == System::Customary => {
            match crossed_into_grams(base, source, measures, cup_weight_grams) {
                Some(grams) => in_metric_mass(grams),
                // A blank Cup Weight is not a gap to close. It is a line that
                // offers millilitres instead, and says nothing about grams.
                None => in_metric_volume(base),
            }
        }
        (Measures::Metric, Family::Volume) => in_metric_volume(base),
        (Measures::Metric, Family::Mass) => in_metric_mass(base),
        // An American kitchen has cups and a set of spoons, so a metric measure
        // becomes one of those. Nothing crosses families this way: she is not
        // short of a cup, and turning her cups into grams would take away the
        // equipment she has.
        (Measures::Us, Family::Volume) => in_customary_volume(base),
        (Measures::Us, Family::Mass) => in_customary_mass(base),
        (Measures::AsWritten, _) => unreachable!("as-written left before conversion"),
    }
}

fn in_metric_mass(grams: f64) -> Measured {
    let unit = if grams >= 1000.0 { "kilogram" } else { "gram" };
    at(grams, unit, if grams >= 1000.0 { 1000.0 } else { 1.0 })
}

fn in_metric_volume(millilitres: f64) -> Measured {
    let big = millilitres >= 1000.0;
    at(
        millilitres,
        if big { "litre" } else { "millilitre" },
        if big { 1000.0 } else { 1.0 },
    )
}

/// Which piece of American equipment this is a measure of. The thresholds are
/// the drawer, not the arithmetic: under a tablespoon you reach for teaspoons,
/// under a quarter cup for tablespoons, and above that for the cup itself.
fn in_customary_volume(millilitres: f64) -> Measured {
    let tablespoon = unit_by_id("tablespoon").base;
    let cup = unit_by_id("cup").base;
    if millilitres < tablespoon {
        at(millilitres, "teaspoon", unit_by_id("teaspoon").base)
    } else if millilitres < cup / 4.0 {
        at(millilitres, "tablespoon", tablespoon)
    } else {
        at(millilitres, "cup", cup)
    }
}

fn in_customary_mass(grams: f64) -> Measured {
    let pound = unit_by_id("pound").base;
    if grams < pound {
        at(grams, "ounce", unit_by_id("ounce").base)
    } else {
        at(grams, "pound", pound)
    }
}

fn at(base_quantity: f64, id: &'static str, per: f64) -> Measured {
    Measured {
        quantity: base_quantity / per,
        unit: Some(unit_by_id(id)),
        as_written: None,
    }
}

/// **Which bucket one contribution to a Shopping Row belongs in** (#73).
///
/// `Some(grams)` puts it with the masses; `None` puts it with the volumes. It
/// is the same crossing [`convert`] makes and no other: a customary volume of a
/// Food with a Cup Weight becomes a weight for a metric kitchen, which has
/// scales, and nothing ever crosses the other way, because an American kitchen
/// is not short of a cup.
///
/// `base` is the amount already in the Unit's own base — grams for a Mass,
/// millilitres for a Volume.
///
/// It takes `measures` for the reason [`convert`] does: which bucket an amount
/// belongs in is a fact about the kitchen reading the list, not about the
/// recipe. A metric reader adds `2 cups flour` to `500 g flour` and gets one
/// weight; an American reader keeps them apart, because they are two things she
/// measures with two different tools.
pub fn in_grams(
    base: f64,
    unit: &'static Unit,
    measures: Measures,
    cup_weight_grams: Option<f64>,
) -> Option<f64> {
    match unit.family {
        Family::Mass => Some(base),
        Family::Volume => crossed_into_grams(base, unit, measures, cup_weight_grams),
    }
}

/// **The one crossing between families Kamosu makes, decided in one place.**
///
/// A metric kitchen has scales, so a *customary* volume of a Food with a Cup
/// Weight becomes a weight — and that is the whole of it. A metric volume is
/// left alone for the reason ADR 0016 gives: Kamosu converts *between* systems
/// and never re-expresses within one, and a reader with a jug is not short of a
/// millilitre. An American keeps her cups, so nothing crosses for her either.
///
/// Two callers need this answered and they need the same answer: [`convert`],
/// wording one line under a recipe, and [`in_grams`], deciding which amount a
/// Shopping Row adds a contribution into. Two spellings of it would be two
/// chances for a cup of flour to weigh one thing on a recipe page and another
/// in a shop.
fn crossed_into_grams(
    base: f64,
    unit: &Unit,
    measures: Measures,
    cup_weight_grams: Option<f64>,
) -> Option<f64> {
    let per_cup = cup_weight_grams?;
    (unit.family == Family::Volume
        && measures == Measures::Metric
        && unit.system == System::Customary)
        .then(|| base / unit_by_id("cup").base * per_cup)
}

/// A Shopping Row's mass, worded for one reader (#73). A weight too little
/// for an ounce mark is said in grams, as a recipe line keeps the Unit written
/// (#702): 3 g of yeast is *about 3 g*, never *about 0 oz*.
pub fn worded_mass(grams: f64, measures: Measures, language: &str) -> String {
    let ounces = in_customary_mass(grams);
    let customary = measures == Measures::Us
        && !rounds_to_nothing(ounces.quantity, step_of(ounces.quantity, ounces.unit));
    let measured = if customary {
        ounces
    } else {
        in_metric_mass(grams)
    };
    word_it(measured, language)
}

/// A Shopping Row's volume, worded for one reader (#73).
pub fn worded_volume(millilitres: f64, measures: Measures, language: &str) -> String {
    let measured = match measures {
        Measures::Us => in_customary_volume(millilitres),
        _ => in_metric_volume(millilitres),
    };
    word_it(measured, language)
}

/// A number with no Unit of Kamosu's own beside it: a count of eggs, or the
/// figure in front of a word Kamosu does not know. Written in eighths or
/// thirds, because a cook's own measure is as likely to be halved as anything
/// else. A figure too little for an eighth is written out, `0.01`: no "about"
/// stands before it, so an eighth in its place would be read as exact (#702).
pub fn plain_number(quantity: f64) -> String {
    if rounds_to_nothing(quantity, step_of(quantity, None)) {
        return smallest_decimal(quantity);
    }
    as_fraction(round_to(quantity, None))
}

/// [`as_decimal`] for an amount under a sixteenth, with as many places as two
/// figures take: `0.0051`, where one would round `0.005` up to `0.01`.
fn smallest_decimal(quantity: f64) -> String {
    let says_something = |said: &str| said.contains(|digit: char| ('1'..='9').contains(&digit));
    (2..=9)
        .find(|&places| says_something(&format!("{quantity:.places$}")))
        .map(|places| format!("{quantity:.*}", places + 1))
        .map(|said| said.trim_end_matches('0').to_string())
        .unwrap_or_else(|| "0".to_string())
}

/// [`plain_number`] with its reader's decimal mark.
pub fn plain_number_in(quantity: f64, language: &str) -> String {
    with_decimal_mark(plain_number(quantity), language)
}

/// A metric total a reader asked to have left as written: a decimal, since a
/// scale has no eighths, and not rounded to any equipment's mark, since no
/// "about" stands before it (#729). A figure that ends within six places is
/// said whole, and one that does not, such as a third's, stops at three. Each
/// is rounded before it is formatted, as on the phone, whose formatter takes
/// a tie another way.
pub fn metric_number_in(quantity: f64, language: &str) -> String {
    let rounded = |places: usize| {
        let scale = 10f64.powi(places as i32);
        (quantity * scale).round() / scale
    };
    let ends = (3..=6).find(|&places| (rounded(places) - quantity).abs() < 1e-9);
    let number = match ends {
        None if quantity > 0.0 && quantity < 0.005 => smallest_decimal(quantity),
        _ => {
            let places = ends.unwrap_or(3);
            trimmed(format!("{:.places$}", rounded(places)))
        }
    };
    with_decimal_mark(number, language)
}

/// **What a row says where nobody wrote an amount** (ADR 0024) — 28% of real
/// Ingredient Lines (#5). Not a blank and not a zero: a statement that the
/// recipe never said, so the thing still gets bought.
///
/// French and Spanish say *no amount written* rather than reaching for *un
/// peu* or *un poco*, which would be Kamosu guessing at a size nobody gave it.
pub fn no_amount_written(language: &str) -> &'static str {
    match language {
        "fr" => "sans quantité",
        "es" => "sin cantidad",
        "nl" => "zonder hoeveelheid",
        _ => "some",
    }
}

pub(crate) fn unit_by_id(id: &'static str) -> &'static Unit {
    by_id(id).expect("every id named here is in UNITS")
}

/// The Unit of the closed set with this id.
pub fn by_id(id: &str) -> Option<&'static Unit> {
    UNITS.iter().find(|unit| unit.id == id)
}

// --- Rounding, which happens last and once -----------------------------------

/// Round to something a scale or a jug can actually show, and never to nothing.
///
/// Every ladder here is equipment, not arithmetic. A kitchen scale reads to the
/// gram under 100 g and nobody trusts its last digit above that; a measuring jug
/// is marked every 10 ml through its useful range; and the cups in the drawer
/// are marked in eighths, which is why an American measure rounds to a fraction
/// and a metric one does not.
///
/// Kept as one function rather than a field on [`Unit`] deliberately: half of
/// these rules turn on the *magnitude* as well as the Unit — a gram rounds to 1
/// under 100 and to 5 above it — so a per-Unit field would carry a rule that
/// still needed reading here. One table of equipment, read top to bottom, is
/// what makes it checkable against a real drawer.
fn round_to(quantity: f64, unit: Option<&'static Unit>) -> f64 {
    round_on(quantity, unit, step_of(quantity, unit))
}

/// The mark [`round_to`] rounds to, which is the equipment's.
fn step_of(quantity: f64, unit: Option<&'static Unit>) -> f64 {
    match unit.map(|unit| unit.id) {
        Some("gram") if quantity < 100.0 => 1.0,
        Some("gram") => 5.0,
        Some("kilogram") | Some("litre") => 0.05,
        Some("millilitre") if quantity < 25.0 => 1.0,
        Some("millilitre") if quantity < 100.0 => 5.0,
        Some("millilitre") => 10.0,
        Some("cup") => 0.125,
        // A set of spoons goes down to an eighth of a teaspoon (#698).
        Some("teaspoon") if quantity < 1.0 => 0.125,
        Some("teaspoon") | Some("tablespoon") | Some("ounce") | Some("pound") => 0.25,
        // A Unit Kamosu does not know still scales, and the cook's own measure
        // is as likely to be halved as anything else.
        _ => 0.125,
    }
}

/// `quantity` on the marks `step` apart, and on two more rules every figure
/// keeps, a line's (#698) and a Shopping Row's sum (#702):
///
/// - a set of cups holds a third and two thirds, and a count is cut in
///   thirds too, whichever is nearer;
/// - a positive amount is never said as nothing: under half the smallest mark
///   it is that mark. [`plain_number`], which says no "about", writes such an
///   amount out instead.
fn round_on(quantity: f64, unit: Option<&'static Unit>, step: f64) -> f64 {
    if rounds_to_nothing(quantity, step) {
        return step;
    }
    let rounded = (quantity / step).round() * step;
    let thirds = (quantity * 3.0).round() / 3.0;
    if unit.is_none_or(|unit| unit.id == "cup")
        && thirds > 0.0
        && (thirds - quantity).abs() < (rounded - quantity).abs()
    {
        return thirds;
    }
    rounded
}

/// Whether `quantity` is under half of the smallest mark it is rounded to, so
/// rounding would say it as nothing.
fn rounds_to_nothing(quantity: f64, step: f64) -> bool {
    quantity > 0.0 && (quantity / step).round() == 0.0
}

/// **[`round_to`] for one amount of one line**, an Ingredient Line's or a
/// Step's, which a cook measures out (#698). One mark differs from a sum's: a
/// count, or a Unit Kamosu does not know, is cut in quarters or thirds, since
/// nobody cuts ⅜ of a chile (#712), while a sum keeps the eighth a cook may
/// have written.
fn round_line(quantity: f64, unit: Option<&'static Unit>) -> f64 {
    round_on(quantity, unit, line_step(quantity, unit))
}

/// The metric Unit a thousandth of this one is, the gram of a kilogram and
/// the millilitre of a litre, which below one says it as finely as a scale
/// or a jug marks it (#840). Nothing for any other Unit.
fn smaller_metric(unit: &Unit) -> Option<&'static Unit> {
    match unit.id {
        "kilogram" => Some(unit_by_id("gram")),
        "litre" => Some(unit_by_id("millilitre")),
        _ => None,
    }
}

/// The mark [`round_line`] rounds to.
fn line_step(quantity: f64, unit: Option<&'static Unit>) -> f64 {
    match unit {
        None => 0.25,
        // Below one, a kilogram or a litre is rounded as finely as its grams
        // or millilitres would be, not to the nearest 50 (#840).
        Some(big)
            if quantity < 1.0
                && let Some(small) = smaller_metric(big) =>
        {
            step_of(quantity * 1000.0, Some(small)) / 1000.0
        }
        Some(_) => step_of(quantity, unit),
    }
}

// --- Wording it --------------------------------------------------------------

/// "about", in the Languages Kamosu words things in.
///
/// A line beneath an Ingredient Line or a Step says it where Kamosu rounded
/// or converted, and nowhere else (ADR 0060): `1 × 1.5` is exactly `1½`, and
/// its absence is then a promise Kamosu keeps. A temperature on the oven
/// ladder and a Shopping Row's sum always say it. Spanish uses *aprox.*
/// rather than *unos*, which would have to agree with a noun this code does
/// not know the gender of.
fn about(language: &str) -> &'static str {
    match language {
        "fr" => "environ",
        "es" => "aprox.",
        "nl" => "ongeveer",
        _ => "about",
    }
}

/// How a Unit is written for a reader, singular and plural. Only the cup needs
/// both: every other member of the closed set is written as an invariant
/// symbol or abbreviation in every Language.
fn display(unit: &Unit, language: &str, plural: bool) -> String {
    let word = match (unit.id, language, plural) {
        ("cup", "fr", false) => "tasse",
        ("cup", "fr", true) => "tasses",
        ("cup", "es", false) => "taza",
        ("cup", "es", true) => "tazas",
        ("cup", "nl", false) => "kopje",
        ("cup", "nl", true) => "kopjes",
        ("cup", _, false) => "cup",
        ("cup", _, true) => "cups",
        ("gram", _, _) => "g",
        ("kilogram", _, _) => "kg",
        ("millilitre", _, _) => "ml",
        ("centilitre", _, _) => "cl",
        ("decilitre", _, _) => "dl",
        ("litre", _, _) => "l",
        ("ounce", _, _) => "oz",
        ("pound", _, _) => "lb",
        ("fluid ounce", _, _) => "fl oz",
        ("quart", _, _) => "qt",
        ("teaspoon", "fr", _) => "c. à c.",
        ("teaspoon", "es", _) => "cdta",
        ("teaspoon", "nl", _) => "tl",
        ("teaspoon", _, _) => "tsp",
        ("tablespoon", "fr", _) => "c. à s.",
        ("tablespoon", "es", _) => "cda",
        ("tablespoon", "nl", _) => "el",
        ("tablespoon", _, _) => "tbsp",
        ("imperial tablespoon", _, _) => "imperial tbsp",
        ("australian tablespoon", _, _) => "australian tbsp",
        (other, _, _) => other,
    };
    word.to_string()
}

/// Whether a Unit is written in the plural after this quantity, which each
/// Language rules on differently (#147): English and Spanish go plural above
/// one (*½ cup*, *1½ cups*), French only from two (*1½ tasse*, *2 tasses*).
/// Only the cup has a plural for this to choose between. The phone's offline
/// copy is `plural` in `ui/src/lib/offline/shopping.ts`, and `shopping_parity`
/// holds the two to the same cases.
fn plural(quantity: f64, language: &str) -> bool {
    match language {
        "fr" => quantity >= 2.0,
        _ => quantity > 1.0,
    }
}

/// The cases the plural rule is held to, in cups and each Language's word for
/// them (#147). `shopping_parity` writes them out for the phone's copy too.
#[cfg(test)]
pub(crate) const CUP_PLURALS: &[(f64, &str, &str)] = &[
    (0.5, "en", "about ½ cup"),
    (1.0, "en", "about 1 cup"),
    (1.5, "en", "about 1½ cups"),
    (2.0, "en", "about 2 cups"),
    (0.5, "fr", "environ ½ tasse"),
    (1.0, "fr", "environ 1 tasse"),
    (1.5, "fr", "environ 1½ tasse"),
    (2.0, "fr", "environ 2 tasses"),
    (0.5, "es", "aprox. ½ taza"),
    (1.0, "es", "aprox. 1 taza"),
    (1.5, "es", "aprox. 1½ tazas"),
    (2.0, "es", "aprox. 2 tazas"),
    (0.5, "nl", "ongeveer ½ kopje"),
    (1.0, "nl", "ongeveer 1 kopje"),
    (1.5, "nl", "ongeveer 1½ kopjes"),
    (2.0, "nl", "ongeveer 2 kopjes"),
];

/// A number of cups as millilitres, for a test that words them back.
#[cfg(test)]
pub(crate) fn cups_in_millilitres(cups: f64) -> f64 {
    cups * unit_by_id("cup").base
}

/// `listed` with a capital where `written` opens with one, `Tomatoes`.
fn with_capital_of(written: &str, listed: &str) -> String {
    let mut letters = listed.chars();
    match (written.chars().next(), letters.next()) {
        (Some(first), Some(head)) if first.is_uppercase() => {
            head.to_uppercase().chain(letters).collect()
        }
        _ => listed.to_string(),
    }
}

/// A rounded figure as its reader writes it. Metric stays whole numbers; the
/// cups in the drawer are marked in fractions, so an American measure, or a
/// count, is written the way the cup is marked.
fn number_for(quantity: f64, unit: Option<&'static Unit>, language: &str) -> String {
    let fractional = unit.is_none_or(|unit| unit.system == System::Customary);
    let number = if fractional {
        as_fraction(quantity)
    } else if unit.and_then(smaller_metric).is_some() {
        // A kilogram or a litre below one is rounded to its thousandths
        // (#840), which two places would round again.
        trimmed(format!("{quantity:.3}"))
    } else {
        as_decimal(quantity)
    };
    with_decimal_mark(number, language)
}

fn word_it(measured: Measured, language: &str) -> String {
    let quantity = round_to(measured.quantity, measured.unit);
    let number = number_for(quantity, measured.unit, language);
    let unit = match (&measured.unit, &measured.as_written) {
        (Some(unit), _) => display(unit, language, plural(quantity, language)),
        // The cook's own word, exactly as written.
        (None, Some(written)) => written.clone(),
        (None, None) => String::new(),
    };
    if unit.is_empty() {
        format!("{} {number}", about(language))
    } else {
        format!("{} {number} {unit}", about(language))
    }
}

/// A written number with the decimal mark its reader writes: `1,5` in Dutch
/// (#496), French and Spanish (#599), `1.5` in English. The
/// phone's offline copy is `withDecimalMark` in `ui/src/lib/offline/shopping.ts`,
/// and `shopping_parity` holds the two to [`DECIMAL_MARKS`].
fn with_decimal_mark(number: String, language: &str) -> String {
    match language {
        "fr" | "es" | "nl" => number.replace('.', ","),
        _ => number,
    }
}

/// How much of a Component's recipe a line takes, as its reader writes it:
/// `½`, or `0,3` in French, Spanish and Dutch where the share has no glyph (#496, #599).
pub fn share_written(share: f64, language: &str) -> String {
    with_decimal_mark(as_fraction(share), language)
}

/// The cases the decimal mark is held to: millilitres, worded for a metric
/// reader in each Language (#496, #599). `shopping_parity` writes them out for the phone's copy too.
#[cfg(test)]
pub(crate) const DECIMAL_MARKS: &[(f64, &str, &str)] = &[
    (1500.0, "en", "about 1.5 l"),
    (1500.0, "fr", "environ 1,5 l"),
    (1500.0, "es", "aprox. 1,5 l"),
    (1500.0, "nl", "ongeveer 1,5 l"),
    (2000.0, "nl", "ongeveer 2 l"),
];

/// `4½`, because that is how the cups in the drawer are marked. Public so the
/// Crouton importer writes a rebuilt line's amount the way this module reads
/// it back (#69).
pub fn as_fraction(quantity: f64) -> String {
    let whole = quantity.trunc();
    let part = quantity - whole;
    let glyph = FRACTIONS
        .iter()
        .find(|(_, value)| (value - part).abs() < 0.005)
        .map(|(glyph, _)| *glyph);
    match glyph {
        Some(glyph) if whole == 0.0 => glyph.to_string(),
        Some(glyph) => format!("{whole:.0}{glyph}"),
        None => as_decimal(quantity),
    }
}

/// An amount as a cook writes it before `unit`, an app's export having
/// kept it as a number (#415, #416): metric as a decimal, anything else as the
/// fraction on the cup where there is one. A decimal keeps three places, as
/// Tandoor shows them: `0.375 kg`, where [`as_decimal`] would make it `0.38`.
/// It writes the very lines a Language is read from, so it knows none, and a
/// Unit it does not recognise is written as a fraction the reader reads back.
pub fn amount_for(amount: f64, unit: Option<&str>) -> String {
    let metric = unit
        .and_then(recognise)
        .is_some_and(|unit| unit.system == System::Metric);
    if !metric {
        let fraction = as_fraction(amount);
        if !fraction.is_ascii() {
            return fraction;
        }
    }
    trimmed(format!("{amount:.3}"))
}

/// A plain number with no trailing zeroes — `250`, `1.5`, never `1.50`.
pub fn as_decimal(quantity: f64) -> String {
    trimmed(format!("{quantity:.2}"))
}

/// A figure written to fixed places, with its trailing zeroes off.
fn trimmed(rendered: String) -> String {
    rendered
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
}

// --- Temperatures and durations in Step text ---------------------------------

// Each reads a Step's text rather than an amount, so each is a module of its
// own (#736). What they offer is re-exported here, at the paths callers use.
mod durations;
mod temperatures;

pub(crate) use durations::written_fraction;
pub use durations::{opens_with_an_o, step_duration};
pub use temperatures::{StepTemperature, step_temperature_in, written_in_words};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cup_goes_plural_where_each_language_says_it_does() {
        for &(cups, language, worded) in CUP_PLURALS {
            assert_eq!(
                worded_volume(cups_in_millilitres(cups), Measures::Us, language),
                worded,
                "{cups} cups in {language}"
            );
        }
    }

    #[test]
    fn a_hundred_and_twenty_millilitres_is_half_a_cup_not_half_cups() {
        // The line that found this, from production (#147).
        assert_eq!(worded_volume(120.0, Measures::Us, "en"), "about ½ cup");
    }

    /// A scaled line reads whole (#680), its counted word in step with the
    /// new number where English has a rule for it.
    #[test]
    fn a_scaled_line_keeps_what_it_is_an_amount_of() {
        let line = |text: &str, amount, unit, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                unit,
                target,
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(
            line(
                "2 tablespoons butter",
                "2",
                Some("tablespoons"),
                Some("butter"),
                0.5
            ),
            Some("1 tablespoon butter".into())
        );
        assert_eq!(
            line("1 tbsp oil", "1", Some("tbsp"), Some("oil"), 2.0),
            Some("2 tbsp oil".into()),
            "an abbreviation has no plural"
        );
        assert_eq!(
            line(
                "2 to 3 cloves garlic",
                "2 to 3",
                Some("cloves"),
                Some("garlic"),
                2.0
            ),
            Some("4-6 cloves garlic".into())
        );
        assert_eq!(
            line("1 pinch of salt", "1", Some("pinch"), Some("salt"), 3.0),
            Some("3 pinches of salt".into())
        );
        assert_eq!(
            line("2 large eggs, beaten", "2", None, Some("eggs"), 0.5),
            Some("1 large egg, beaten".into())
        );
        assert_eq!(
            line("1 tsp salt", "1", Some("tsp"), Some("salt"), 1.1),
            Some("about 1 tsp salt".into()),
            "rounded back to the written figure, and still said whole"
        );
        // A Reading corrected by hand to an amount the line does not write.
        assert_eq!(
            line(
                "a handful of basil",
                "1",
                Some("handful"),
                Some("basil"),
                2.0
            ),
            Some("2 handful basil".into())
        );
        assert_eq!(line("salt to taste", "some", None, Some("salt"), 2.0), None);

        // The Tomato soup's lines, at six servings for four (#680).
        assert_eq!(
            line("1 head of garlic", "1", Some("head"), Some("garlic"), 1.5),
            Some("1½ heads of garlic".into())
        );
        assert_eq!(
            line("1 yellow onion", "1", None, Some("yellow onion"), 1.5),
            Some("1½ yellow onions".into())
        );
        assert_eq!(
            line(
                "500-700 g cherry tomatoes",
                "500-700",
                Some("g"),
                Some("cherry tomatoes"),
                1.5
            ),
            Some("about 1¾-2¼ lb cherry tomatoes".into()),
            "a range converts at both ends for an American reader too"
        );

        // The words counted anew.
        for (text, target, scale, said) in [
            ("2 cookies", "cookies", 0.5, "1 cookie"),
            ("2 pies", "pies", 0.5, "1 pie"),
            ("2 mangoes", "mangoes", 0.5, "1 mango"),
            ("2 asparagus", "asparagus", 0.5, "1 asparagus"),
            ("1 tomato", "tomato", 2.0, "2 tomatoes"),
            ("1 cherry", "cherry", 2.0, "2 cherries"),
            ("2 eggs", "egg", 0.5, "1 egg"),
        ] {
            assert_eq!(
                line(
                    text,
                    text.split(' ').next().unwrap(),
                    None,
                    Some(target),
                    scale
                ),
                Some(said.to_string())
            );
        }
        // The amount is a number of its own, not the 1 inside 10.
        assert_eq!(
            line(
                "10 cm ginger, 1 piece",
                "1",
                Some("piece"),
                Some("ginger"),
                2.0
            ),
            Some("10 cm ginger, 2 pieces".into())
        );
    }

    /// A line read and scaled whole, as the cooking screen shows it.
    fn read_and_scaled(text: &str, language: &str, scale: f64, measures: Measures) -> String {
        let read = crate::reading::read_line(text, language).expect(text);
        scaled_line_in(
            text,
            language,
            read.amount.as_deref(),
            read.unit.as_deref(),
            read.target.as_deref(),
            scale,
            measures,
            language,
            None,
        )
        .expect(text)
    }

    /// Each line at ×2 and ×½, for an American and for a metric reader.
    fn at_each_scale(text: &str, expected: [&str; 4]) {
        let said = [
            read_and_scaled(text, "en", 2.0, Measures::Us),
            read_and_scaled(text, "en", 0.5, Measures::Us),
            read_and_scaled(text, "en", 2.0, Measures::Metric),
            read_and_scaled(text, "en", 0.5, Measures::Metric),
        ];
        assert_eq!(said, expected.map(str::to_string), "{text}");
    }

    /// A second measure that adds to the first is scaled with it, as one
    /// amount, and the Food is what follows both (#840).
    #[test]
    fn a_measure_that_adds_is_scaled_with_the_first() {
        at_each_scale(
            "1 cup plus 2 tablespoons flour",
            [
                "2¼ cups flour",
                "½ cup + 1 tbsp flour",
                "about 530 ml flour",
                "about 130 ml flour",
            ],
        );
        at_each_scale(
            "1 lb 8 oz ground beef",
            [
                "3 lb ground beef",
                "12 oz ground beef",
                "about 1.35 kg ground beef",
                "about 340 g ground beef",
            ],
        );
        at_each_scale(
            "1 cup + 2 tbsp sugar",
            [
                "2¼ cups sugar",
                "½ cup + 1 tbsp sugar",
                "about 530 ml sugar",
                "about 130 ml sugar",
            ],
        );
        for (line, food) in [
            ("1 cup plus 2 tablespoons flour", "flour"),
            ("1 lb 8 oz ground beef", "ground beef"),
            ("1 cup + 2 tbsp sugar", "sugar"),
        ] {
            let read = crate::reading::read_line(line, "en").unwrap();
            assert_eq!(read.target.as_deref(), Some(food), "{line}");
        }
        // A container's size in two parts stays the container's (#708).
        assert_eq!(
            read_and_scaled("1 lb 8 oz jar passata", "en", 2.0, Measures::Us),
            "2 × 1 lb 8 oz jar passata"
        );
    }

    /// At the Yield as written, a metric reader is given the whole of a
    /// measure that adds, never its first part (#840).
    #[test]
    fn the_short_line_measures_the_whole_of_a_measure_that_adds() {
        let short = |text: &str, measures| {
            let read = crate::reading::read_line(text, "en").unwrap();
            measured_line_of(
                text,
                "en",
                read.amount.as_deref(),
                read.unit.as_deref(),
                1.0,
                measures,
                "en",
                None,
            )
        };
        assert_eq!(
            short("1 lb 8 oz ground beef", Measures::Metric),
            Some("about 680 g".into())
        );
        assert_eq!(
            short("1 cup plus 2 tablespoons flour", Measures::Metric),
            Some("about 270 ml".into())
        );
        assert_eq!(
            short("1 lb 8 oz ground beef", Measures::Us),
            None,
            "already in the reader's measures"
        );
    }

    /// The line keeps every word the cook wrote and says the whole once,
    /// whether its Reading holds the whole (#872) or, stored before, the
    /// first part alone.
    #[test]
    fn a_reading_of_the_whole_is_scaled_once() {
        for (text, unit, first, doubled) in [
            (
                "1 lb 8 oz ground beef, browned",
                "lb",
                "1",
                "3 lb ground beef, browned",
            ),
            (
                "1 cup plus 2 tablespoons flour, sifted",
                "cup",
                "1",
                "2¼ cups flour, sifted",
            ),
            // The grams between the two keep them apart, so each is scaled.
            (
                "1 cup (120 g) plus 2 tablespoons (15 g) flour, sifted",
                "cup",
                "1",
                "2 cups plus 4 tablespoons flour, sifted",
            ),
            (
                "one cup plus 2 tablespoons flour, sifted",
                "cup",
                "1",
                "2 cups plus 4 tablespoons flour, sifted",
            ),
        ] {
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Us),
                doubled,
                "{text}"
            );
            assert_eq!(
                scaled_line_in(
                    text,
                    "en",
                    Some(first),
                    Some(unit),
                    None,
                    2.0,
                    Measures::Us,
                    "en",
                    None,
                )
                .as_deref(),
                Some(doubled),
                "{text}, read before"
            );
        }
        // Set by hand to another amount, the figure is that one's.
        assert_eq!(
            scaled_line_in(
                "1 lb 8 oz ground beef",
                "en",
                Some("2"),
                Some("lb"),
                Some("ground beef"),
                2.0,
                Measures::Us,
                "en",
                None,
            ),
            Some("4 lb ground beef".into())
        );
    }

    /// Written after the food, a colon or in brackets, a measure in two parts
    /// is said whole and once, and the line keeps its food (#904).
    #[test]
    fn a_measure_in_two_parts_after_the_food_is_scaled_once() {
        for (text, us, metric) in [
            (
                "Ground beef 1 lb 8 oz",
                "Ground beef 3 lb",
                "Ground beef about 1.35 kg",
            ),
            (
                "Ground beef: 1lb 8oz",
                "Ground beef: 3 lb",
                "Ground beef: about 1.35 kg",
            ),
            ("Beef (1 lb 8 oz)", "Beef (3 lb)", "Beef (about 1.35 kg)"),
            (
                "Beef (1 lb 8 oz), diced",
                "Beef (3 lb), diced",
                "Beef (about 1.35 kg), diced",
            ),
            (
                "Flour: 1 cup plus 2 tablespoons",
                "Flour: 2¼ cups",
                "Flour: about 530 ml",
            ),
            (
                "Can crushed tomatoes (1 lb 8 oz)",
                "Can crushed tomatoes (3 lb)",
                "Can crushed tomatoes (about 1.35 kg)",
            ),
            // The amount is a word, which the line's figures do not hold.
            (
                "Flour: one cup plus 2 tablespoons",
                "2¼ cups Flour",
                "about 530 ml Flour",
            ),
        ] {
            assert_eq!(read_and_scaled(text, "en", 2.0, Measures::Us), us, "{text}");
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Metric),
                metric,
                "{text}"
            );
        }
        assert_eq!(
            read_and_scaled("Farine : 1 kg 500 g, tamisée", "fr", 2.0, Measures::Metric),
            "Farine : 3 kg, tamisée"
        );
        assert_eq!(
            read_and_scaled("Ground beef 680 g / 1 lb 8 oz", "en", 2.0, Measures::Us),
            "Ground beef 3 lb"
        );
        for (text, short) in [
            ("Ground beef 1 lb 8 oz", "about 680 g"),
            ("Ground beef: 1 lb 8 oz", "about 680 g"),
            ("Beef (1 lb 8 oz)", "about 680 g"),
            ("Flour: 1 cup plus 2 tablespoons", "about 270 ml"),
        ] {
            let read = crate::reading::read_line(text, "en").unwrap();
            let beside = |measures| {
                measured_line_of(
                    text,
                    "en",
                    read.amount.as_deref(),
                    read.unit.as_deref(),
                    1.0,
                    measures,
                    "en",
                    None,
                )
            };
            assert_eq!(beside(Measures::Metric).as_deref(), Some(short), "{text}");
            assert_eq!(beside(Measures::Us), None, "{text}");
        }
    }

    /// A number in the food's name is no amount: the figure scaled is the one
    /// the Reading's Unit follows, and the name stays (#916).
    #[test]
    fn a_number_in_the_foods_name_is_not_scaled() {
        for (text, us, metric) in [
            (
                "Pasta no. 1: 1 lb",
                "Pasta no. 1: 2 lb",
                "Pasta no. 1: about 905 g",
            ),
            (
                "Pasta no. 1 1lb",
                "Pasta no. 1 2 lb",
                "Pasta no. 1 about 905 g",
            ),
            (
                "Pasta no. 1: 1 lb 8 oz",
                "Pasta no. 1: 3 lb",
                "Pasta no. 1: about 1.35 kg",
            ),
            (
                "Pasta no. 1 (1 lb)",
                "Pasta no. 1 (2 lb)",
                "Pasta no. 1 (about 905 g)",
            ),
            (
                "Pasta no. 1 (1 lb 8 oz)",
                "Pasta no. 1 (3 lb)",
                "Pasta no. 1 (about 1.35 kg)",
            ),
            (
                "Pasta no. 1: 1 lb (450 g)",
                "Pasta no. 1: 2 lb",
                "Pasta no. 1: 900 g",
            ),
            // The amount is a word, which the line's figures do not hold.
            (
                "Pasta no. 1: one lb",
                "2 lb Pasta no. 1",
                "about 905 g Pasta no. 1",
            ),
            // What opens the line is its amount, whatever follows later.
            (
                "1 (14 oz) can black beans or 1 can kidney beans",
                "2 (14 oz) can black beans or 2 cans kidney beans",
                "2 (14 oz) can black beans or 2 cans kidney beans",
            ),
            // The count is the bags', and the same figure is their size.
            (
                "2 x 2 lb bags flour",
                "4 × 2 lb bags flour",
                "4 × about 905 g bags flour",
            ),
            // The Unit a word or two after its amount, with the same figure
            // before that Unit again later on.
            (
                "2 (heaped) tbsp flour",
                "¼ cup (heaped) flour",
                "about 60 ml (heaped) flour",
            ),
            (
                "2 (heaped) tbsp flour or 2 tbsp oats",
                "¼ cup (heaped) flour or 4 tbsp oats",
                "about 60 ml (heaped) flour or 4 tbsp oats",
            ),
        ] {
            assert_eq!(read_and_scaled(text, "en", 2.0, Measures::Us), us, "{text}");
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Metric),
                metric,
                "{text}"
            );
        }
        // A Unit set by hand that the line writes past a length.
        assert_eq!(
            scaled_line_in(
                "1 1-inch piece ginger",
                "en",
                Some("1"),
                Some("piece"),
                Some("ginger"),
                2.0,
                Measures::Us,
                "en",
                None,
            )
            .as_deref(),
            Some("2 1-inch piece ginger")
        );
        let own = readers_own_in_line(
            "Pasta no. 1: 1 lb (450 g)",
            "en",
            "1",
            "lb",
            Measures::Metric,
        );
        assert_eq!(
            own.map(|own| (own.amount, own.unit)),
            Some(("450".into(), "g".into()))
        );
    }

    /// A measure after the food, said again in the other system with nothing
    /// between, is scaled once and in the reader's own (#916).
    #[test]
    fn a_measure_said_again_after_the_food_is_scaled_once() {
        for (text, us, metric) in [
            ("Beef 1 lb 450 g", "Beef 2 lb", "Beef 900 g"),
            ("Beef 1lb 450g", "Beef 2 lb", "Beef 900 g"),
            ("Beef: 1 lb 450 g", "Beef: 2 lb", "Beef: 900 g"),
            ("Beef (1 lb 450 g)", "Beef (2 lb)", "Beef (900 g)"),
            (
                "Beef (680 g 1 lb 8 oz), diced",
                "Beef (3 lb), diced",
                "Beef (1360 g), diced",
            ),
            ("Beef 1 lb 8 oz 680 g", "Beef 3 lb", "Beef 1360 g"),
            ("Beef 680 g 1 lb 8 oz", "Beef 3 lb", "Beef 1360 g"),
        ] {
            assert_eq!(read_and_scaled(text, "en", 2.0, Measures::Us), us, "{text}");
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Metric),
                metric,
                "{text}"
            );
        }
        // At the amount written the line already says each cook's own.
        for measures in [Measures::Metric, Measures::Us] {
            let beside = measured_line_of(
                "Beef 1 lb 450 g",
                "en",
                Some("1"),
                Some("lb"),
                1.0,
                measures,
                "en",
                None,
            );
            assert_eq!(beside, None);
        }
    }

    /// Two measures that differ are the amount and a size in the food's name:
    /// the amount scales, the size stays, and neither is dropped (#921).
    #[test]
    fn a_size_that_is_not_the_amount_said_again_is_kept() {
        for (text, us, metric) in [
            (
                "8 oz 1 kg steaks",
                "1 lb 1 kg steaks",
                "about 455 g 1 kg steaks",
            ),
            (
                "1 kg 6-8 oz steaks",
                "about 4½ lb 6-8 oz steaks",
                "2 kg 6-8 oz steaks",
            ),
            (
                "1 kg (2.2 lb) 6-8 oz steaks",
                "about 4½ lb 6-8 oz steaks",
                "2 kg 6-8 oz steaks",
            ),
            // The size said again, or its other end, is the name's too.
            (
                "1 kg 8 oz / 225 g steaks",
                "about 4½ lb 8 oz / 225 g steaks",
                "2 kg 8 oz / 225 g steaks",
            ),
            (
                "1 kg 6 oz to 8 oz steaks",
                "about 4½ lb 6 oz to 8 oz steaks",
                "2 kg 6 oz to 8 oz steaks",
            ),
            // Offered as a second choice, it is an amount, and scales.
            (
                "8 oz or 1 kg steaks",
                "1 lb or 2 kg steaks",
                "about 455 g or 2 kg steaks",
            ),
            // The amount said again still goes, a weight beside a volume too.
            ("1 lb 450 g beef", "2 lb beef", "900 g beef"),
            ("1 lb or 450 g beef", "2 lb beef", "900 g beef"),
            (
                "100g 6Tbsp tomato paste",
                "¾ cup tomato paste",
                "200 g tomato paste",
            ),
        ] {
            assert_eq!(read_and_scaled(text, "en", 2.0, Measures::Us), us, "{text}");
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Metric),
                metric,
                "{text}"
            );
        }
        // A Dutch cup is a small one.
        assert_eq!(
            read_and_scaled("1 kopje 150 ml melk", "nl", 2.0, Measures::Metric),
            "300 ml melk"
        );
        // Nor is the size the short line's amount.
        let own = readers_own_in_line("8 oz 1 kg steaks", "en", "8", "oz", Measures::Metric);
        assert_eq!(own, None);
    }

    /// Amounts after a counted container scale as after any other amount, and
    /// the container's own size never does (#921).
    #[test]
    fn an_amount_after_a_counted_container_is_scaled() {
        for (text, us, metric) in [
            (
                "2 x 400 g tins tomatoes or 2 tins passata",
                "4 × about 14 oz tins tomatoes or 4 tins passata",
                "4 × 400 g tins tomatoes or 4 tins passata",
            ),
            (
                "400 g tin tomatoes or 1 jar passata",
                "2 × about 14 oz tin tomatoes or 2 jars passata",
                "2 × 400 g tin tomatoes or 2 jars passata",
            ),
            (
                "400 g tin tomatoes, plus 1 tbsp oil",
                "2 × 400 g tin tomatoes, plus 2 tbsp oil",
                "2 × 400 g tin tomatoes, plus 2 tbsp oil",
            ),
            (
                "14 oz can or 400 g fresh tomatoes",
                "2 × 14 oz can or 800 g fresh tomatoes",
                "2 × 14 oz can or 800 g fresh tomatoes",
            ),
            (
                "2 x 400 g tins tomatoes",
                "4 × about 14 oz tins tomatoes",
                "4 × 400 g tins tomatoes",
            ),
            // The size again, or one container's share.
            (
                "14 oz can / 400 g tomatoes",
                "2 × 14 oz can / 400 g tomatoes",
                "2 × 14 oz can / 400 g tomatoes",
            ),
            (
                "14 oz can 400 g tomatoes",
                "2 × 14 oz can 400 g tomatoes",
                "2 × 14 oz can 400 g tomatoes",
            ),
            (
                "2 x 400 g tins chickpeas (240 g drained)",
                "4 × 400 g tins chickpeas (240 g drained)",
                "4 × 400 g tins chickpeas (240 g drained)",
            ),
            (
                "2 x 400 g tins chickpeas, drained and rinsed, weight 240 g",
                "4 × 400 g tins chickpeas, drained and rinsed, weight 240 g",
                "4 × 400 g tins chickpeas, drained and rinsed, weight 240 g",
            ),
            (
                "2 x 400 g tins tomatoes (2 or 3 cups)",
                "4 × 400 g tins tomatoes (2 or 3 cups)",
                "4 × 400 g tins tomatoes (2 or 3 cups)",
            ),
            (
                "2 x 400 g tins or 1 x 800 g tin tomatoes",
                "4 × 400 g tins or 2 x 800 g tin tomatoes",
                "4 × 400 g tins or 2 x 800 g tin tomatoes",
            ),
            (
                "2 x 400 g tins or 14 oz cans tomatoes",
                "4 × 400 g tins or 14 oz cans tomatoes",
                "4 × 400 g tins or 14 oz cans tomatoes",
            ),
        ] {
            assert_eq!(read_and_scaled(text, "en", 2.0, Measures::Us), us, "{text}");
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Metric),
                metric,
                "{text}"
            );
        }
    }

    /// A bracket saying one measure twice, a slash between, is the line's
    /// measure, scaled once and in the reader's own (#921).
    #[test]
    fn a_measure_said_again_after_a_slash_in_brackets_is_scaled_once() {
        for (text, us, metric) in [
            ("Beef (1 lb/450 g)", "Beef (2 lb)", "Beef (900 g)"),
            (
                "Beef (1 lb / 450 g), diced",
                "Beef (2 lb), diced",
                "Beef (900 g), diced",
            ),
            ("Beef (½ lb/225g)", "Beef (1 lb)", "Beef (450 g)"),
            ("Beef (680 g/1 lb 8 oz)", "Beef (3 lb)", "Beef (1360 g)"),
            ("Milk (1 cup/240 ml)", "Milk (2 cups)", "Milk (480 ml)"),
            ("Beef (1 lb 8 oz/680 g)", "Beef (3 lb)", "Beef (1360 g)"),
            ("1 lb 8 oz/680 g beef", "3 lb beef", "1360 g beef"),
            ("Beef (225 g/½ lb)", "Beef (1 lb)", "Beef (450 g)"),
            ("Beef (1 lb/450 g/16 oz)", "Beef (2 lb)", "Beef (900 g)"),
            // In one system.
            (
                "Butter (1 cup/16 tbsp)",
                "Butter (2 cups)",
                "Butter (about 470 ml)",
            ),
            (
                "Beef (24 oz/1 lb 8 oz)",
                "Beef (3 lb)",
                "Beef (about 1.35 kg)",
            ),
        ] {
            assert_eq!(read_and_scaled(text, "en", 2.0, Measures::Us), us, "{text}");
            assert_eq!(
                read_and_scaled(text, "en", 2.0, Measures::Metric),
                metric,
                "{text}"
            );
        }
    }

    /// The short line measures the whole where grams stand between the two
    /// measures, and a restatement after them is the reader's own (#872).
    #[test]
    fn a_reading_of_the_whole_is_measured_whole() {
        let short = |text: &str| {
            let read = crate::reading::read_line(text, "en").unwrap();
            measured_line_of(
                text,
                "en",
                read.amount.as_deref(),
                read.unit.as_deref(),
                1.0,
                Measures::Metric,
                "en",
                None,
            )
        };
        assert_eq!(
            short("1 cup (240 ml) plus 2 tablespoons (30 ml) milk"),
            Some("about 270 ml".into())
        );
        assert_eq!(
            short("1 cup plus 1 tbsp plus 1 tbsp milk"),
            short("1 cup plus 2 tbsp milk"),
            "in three parts"
        );
        let own = |amount: &str| {
            readers_own_in_line(
                "1 lb 8 oz (680 g) ground beef",
                "en",
                amount,
                "lb",
                Measures::Metric,
            )
            .map(|own| (own.amount, own.unit))
        };
        assert_eq!(own("1.5"), Some(("680".into(), "g".into())));
        assert_eq!(own("1"), None, "the grams are not the first part's");
    }

    /// A line offering two amounts scales both (#840).
    #[test]
    fn a_line_offering_two_amounts_scales_both() {
        at_each_scale(
            "1 tsp Diamond Crystal or ½ tsp Morton kosher salt",
            [
                "2 tsp Diamond Crystal or 1 tsp Morton kosher salt",
                "½ tsp Diamond Crystal or ¼ tsp Morton kosher salt",
                "about 10 ml Diamond Crystal or 1 tsp Morton kosher salt",
                "about 2 ml Diamond Crystal or ¼ tsp Morton kosher salt",
            ],
        );
        at_each_scale(
            "¼ cup butter or 1½ tbsp oil",
            [
                "½ cup butter or 3 tbsp oil",
                "2 tbsp butter or ¾ tbsp oil",
                "about 120 ml butter or 3 tbsp oil",
                "about 30 ml butter or ¾ tbsp oil",
            ],
        );
        at_each_scale(
            "¼ cup applesauce or 1 egg",
            [
                "½ cup applesauce or 2 eggs",
                "2 tbsp applesauce or ½ egg",
                "about 120 ml applesauce or 2 eggs",
                "about 30 ml applesauce or ½ egg",
            ],
        );
    }

    /// A measure restated in two parts goes whole, and leaves the Food its
    /// own name (#840): the BBC Good Food shape.
    #[test]
    fn a_restatement_in_two_parts_goes_whole() {
        at_each_scale(
            "1.5kg/3lb 5oz pork belly",
            [
                "about 6¾ lb pork belly",
                "about 1¾ lb pork belly",
                "3 kg pork belly",
                "750 g pork belly",
            ],
        );
        let read = crate::reading::read_line("1.5kg/3lb 5oz pork belly", "en").unwrap();
        assert_eq!(read.target.as_deref(), Some("pork belly"));
        assert_eq!(read.amount.as_deref(), Some("1.5"));
    }

    /// A bracket that restates the amount more than once goes; one that
    /// counts it in sticks is scaled (#840).
    #[test]
    fn a_bracket_restating_twice_goes_and_a_count_in_it_is_scaled() {
        at_each_scale(
            "½ cup (8 Tbsp; 113g) unsalted butter",
            [
                "1 cup unsalted butter",
                "¼ cup unsalted butter",
                "about 225 g unsalted butter",
                "about 57 g unsalted butter",
            ],
        );
        // A metric reader is given the grams the cook wrote, scaled.
        at_each_scale(
            "1 cup (2 sticks; 226g) butter",
            [
                "2 cups (4 sticks; about 450g) butter",
                "½ cup (1 stick; about 115g) butter",
                "about 470 ml (4 sticks; about 450g) butter",
                "about 120 ml (1 stick; about 115g) butter",
            ],
        );
        assert_eq!(
            read_and_scaled(
                "¾ cup (1 1/2 sticks) unsalted butter",
                "en",
                2.0,
                Measures::Us
            ),
            "1½ cups (3 sticks) unsalted butter",
            "a count in two words is one"
        );
        at_each_scale(
            "1 cup (2 sticks) butter",
            [
                "2 cups (4 sticks) butter",
                "½ cup (1 stick) butter",
                "about 470 ml (4 sticks) butter",
                "about 120 ml (1 stick) butter",
            ],
        );
        // A French decimal comma or a fraction inside a bracket is no
        // second part.
        assert_eq!(
            read_and_scaled("1 tasse (0,25 l) de lait", "fr", 2.0, Measures::Metric),
            "500 ml de lait"
        );
    }

    /// A counted line's bracketed weight or count is scaled with it; one
    /// piece's weight, a container's size and a size in inches are not
    /// (#840).
    #[test]
    fn a_counted_lines_bracketed_amount_is_scaled() {
        at_each_scale(
            "1 large onion (about 12 ounces), diced",
            [
                "2 large onions (about 24 ounces), diced",
                "½ large onion (about 6 ounces), diced",
                "2 large onions (about 24 ounces), diced",
                "½ large onion (about 6 ounces), diced",
            ],
        );
        at_each_scale(
            "2 onions (about 150 g)",
            [
                "4 onions (about 300 g)",
                "1 onion (about 75 g)",
                "4 onions (about 300 g)",
                "1 onion (about 75 g)",
            ],
        );
        at_each_scale(
            "2 cups chopped onion (about 2 medium)",
            [
                "4 cups chopped onion (about 4 medium)",
                "1 cup chopped onion (about 1 medium)",
                "about 950 ml chopped onion (about 4 medium)",
                "about 240 ml chopped onion (about 1 medium)",
            ],
        );
        let us = |text: &str| read_and_scaled(text, "en", 2.0, Measures::Us);
        assert_eq!(
            us("2 chicken breasts (about 200 g each)"),
            "4 chicken breasts (about 200 g each)"
        );
        assert_eq!(us("1 can (14 oz) tomatoes"), "2 cans (14 oz) tomatoes");
        assert_eq!(us("1 (9-inch) pie crust"), "2 (9-inch) pie crusts");
        // The size of one piece, before the Food or after an open Unit.
        assert_eq!(us("4 (6 oz) salmon fillets"), "8 (6 oz) salmon fillets");
        assert_eq!(us("1 (9 inch) pie crust"), "2 (9 inch) pie crusts");
        assert_eq!(us("1 piece ginger (2 cm)"), "2 pieces ginger (2 cm)");
        // Numbers that are no amount of the line.
        for line in [
            "1 lb shrimp (21/25 count), peeled",
            "1 lb ground beef (85 percent lean)",
            "1 lb ground beef (80/20 blend)",
        ] {
            let bracket = &line[line.find('(').unwrap()..=line.find(')').unwrap()];
            assert!(us(line).contains(bracket), "{line}: {}", us(line));
        }
        assert_eq!(
            read_and_scaled("500 g farine (type 55 ou 65)", "fr", 2.0, Measures::Metric),
            "1000 g farine (type 55 ou 65)"
        );
        // A range is scaled at both ends.
        assert_eq!(
            us("2 cups chopped onion (about 2 to 3 medium)"),
            "4 cups chopped onion (about 4-6 medium)"
        );
        assert_eq!(
            read_and_scaled(
                "1 cup stock, plus 1 to 2 tablespoons",
                "en",
                2.0,
                Measures::AsWritten
            ),
            "2 cups stock, plus 2-4 tablespoons"
        );
        // A count after a choice, and a measure after it, each scaled once.
        assert_eq!(
            us("¼ cup applesauce or 1 egg plus 1 tablespoon"),
            "½ cup applesauce or 2 eggs plus 2 tablespoons"
        );
        // A bracket opening with a joining word keeps its amount apart.
        assert_eq!(
            us("1 cup (plus 2 tbsp for dusting) flour"),
            "2 cups (plus 4 tbsp for dusting) flour"
        );
        // The second amount is said in the reader's Language, as the first.
        assert_eq!(
            scaled_line_in(
                "2 oignons (150 g)",
                "fr",
                Some("2"),
                None,
                Some("oignons"),
                0.33,
                Measures::AsWritten,
                "en",
                None,
            ),
            Some("about ⅔ oignons (about 50 g)".into())
        );
    }

    /// Below one, kilograms and litres are said in grams and millilitres
    /// for a metric reader, and rounded as finely as those for a reader
    /// who keeps the Unit written (#840). The line is the Sample Library's
    /// Îles flottantes, written for 8.
    #[test]
    fn kilograms_and_litres_below_one_are_not_rounded_to_fifty() {
        let lait = |scale, measures| read_and_scaled("1 l de lait", "fr", scale, measures);
        assert_eq!(lait(0.125, Measures::Metric), "environ 130 ml de lait");
        assert_eq!(lait(0.375, Measures::Metric), "environ 380 ml de lait");
        assert_eq!(lait(0.25, Measures::Metric), "250 ml de lait");
        assert_eq!(lait(0.125, Measures::AsWritten), "environ 0,13 l de lait");
        assert_eq!(lait(2.0, Measures::Metric), "2 l de lait");
        assert_eq!(lait(0.125, Measures::Us), "environ ½ tasse de lait");
        assert_eq!(
            lait(0.5, Measures::Us),
            "environ 2 tasses + 2 c. à s. de lait"
        );
        assert_eq!(
            read_and_scaled("1,2 l de lait", "fr", 0.83, Measures::Metric),
            "environ 1 l de lait",
            "just under one litre is a litre, never 1000 ml"
        );
        let farine = |scale| read_and_scaled("1 kg de farine", "fr", scale, Measures::Metric);
        assert_eq!(farine(0.5), "500 g de farine");
        assert_eq!(
            read_and_scaled("1 kg de farine", "fr", 0.5, Measures::Us),
            "environ 1 lb de farine"
        );
        assert_eq!(farine(0.03), "30 g de farine");
        assert_eq!(
            read_and_scaled("1 kg de farine", "fr", 0.03, Measures::AsWritten),
            "0,03 kg de farine"
        );
    }

    /// A line counted in recipes or batches is that many whole recipes,
    /// whatever its recipe makes (#840).
    #[test]
    fn a_line_counted_in_recipes_is_the_whole_recipe() {
        let share = |amount, unit| how_much_of(Some(amount), unit, Some("8"), Some("servings"));
        assert_eq!(share("1", Some("recipe")), Some(1.0));
        assert_eq!(share("2", Some("batches")), Some(2.0));
        assert_eq!(share("1", None), Some(0.125), "a bare count is the Yield's");
        assert_eq!(
            how_much_of(Some("1"), Some("batch"), Some("2"), Some("batches")),
            Some(0.5),
            "a recipe counted in batches is counted in its own"
        );
        at_each_scale(
            "1 recipe pie crust",
            [
                "2 recipes pie crust",
                "½ recipe pie crust",
                "2 recipes pie crust",
                "½ recipe pie crust",
            ],
        );
        let read = crate::reading::read_line("1 recipe pie crust", "en").unwrap();
        assert_eq!(read.unit.as_deref(), Some("recipe"));
        assert_eq!(read.target.as_deref(), Some("pie crust"));
        assert_eq!(
            whole_recipes_after("1 recipe pie crust", "en", "1"),
            Some("recipe")
        );
        assert_eq!(whole_recipes_after("1 pie crust", "en", "1"), None);
        assert_eq!(
            whole_recipes_after("1 recette de pâte brisée", "fr", "1"),
            Some("recette")
        );
    }

    /// A measure the line restates says the same amount scaled, so it goes
    /// rather than contradict the figure before it (#680). The size of an
    /// open Unit, `1 can (14 oz)`, is no restatement and stays.
    #[test]
    fn a_scaled_line_drops_a_measure_it_only_restated() {
        let metric = |text: &str, amount, unit, target| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some(unit),
                Some(target),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
        };
        assert_eq!(
            metric("1 cup (240 ml) milk", "1", "cup", "milk"),
            Some("480 ml milk".into()),
            "the millilitres the line wrote, scaled (#698)"
        );
        assert_eq!(
            metric("400-450 g / 0.9-1 lb onions", "400-450", "g", "onions"),
            Some("800-900 g onions".into())
        );
        assert_eq!(
            metric(
                "8 oz. mozzarella, coarsely grated (about 1–1½ cups)",
                "8",
                "oz.",
                "mozzarella"
            ),
            Some("about 455 g mozzarella, coarsely grated".into())
        );
        assert_eq!(
            metric("2 (heaped) tbsp flour", "2", "tbsp", "flour"),
            Some("about 60 ml (heaped) flour".into()),
            "the Unit converted is said once"
        );
        assert_eq!(
            metric("1 can (14 oz) tomatoes", "1", "can", "tomatoes"),
            Some("2 cans (14 oz) tomatoes".into())
        );
        assert_eq!(
            metric("1 cup (plus 2 tbsp) milk", "1", "cup", "milk"),
            Some("about 470 ml (plus 4 tbsp) milk".into()),
            "a measure that adds to the amount is no restatement, and is scaled (#840)"
        );
    }

    /// A measure straight before a container's word is the container's size:
    /// it is kept, and the containers are counted (#708). The first line is
    /// the Sample Library's pizza sauce, the second its ratatouille.
    #[test]
    fn a_scaled_line_counts_cans_rather_than_growing_one() {
        let scaled = |text: &str, language: &str, scale, measures| {
            let read = crate::reading::read_line(text, language).expect(text);
            scaled_line_in(
                text,
                language,
                read.amount.as_deref(),
                read.unit.as_deref(),
                read.target.as_deref(),
                scale,
                measures,
                "en",
                None,
            )
            .expect(text)
        };
        let us = |text: &str, scale| scaled(text, "en", scale, Measures::Us);
        let metric = |text: &str, scale| scaled(text, "en", scale, Measures::Metric);

        let sauce = "28oz can crushed tomatoes";
        assert_eq!(us(sauce, 2.0), "2 × 28oz can crushed tomatoes");
        assert_eq!(us(sauce, 0.5), "½ × 28oz can crushed tomatoes");
        assert_eq!(us(sauce, 1.3), "about 1⅓ × 28oz can crushed tomatoes");
        assert_eq!(
            metric(sauce, 2.0),
            "2 × about 795 g can crushed tomatoes",
            "the size is said in the reader's measures, and never scaled"
        );
        assert_eq!(
            scaled(sauce, "en", 2.0, Measures::AsWritten),
            "2 × 28oz can crushed tomatoes"
        );
        let tin = "400 g tin chopped tomatoes";
        assert_eq!(metric(tin, 2.0), "2 × 400 g tin chopped tomatoes");
        assert_eq!(us(tin, 2.0), "2 × about 14 oz tin chopped tomatoes");
        // A line that counts its containers first scales that count, and
        // says it once (#795).
        let counted = "1 x 400g tin chopped tomatoes";
        assert_eq!(metric(counted, 2.0), "2 × 400g tin chopped tomatoes");
        assert_eq!(us(counted, 2.0), "2 × about 14 oz tin chopped tomatoes");
        assert_eq!(metric("2 x 400g tins", 2.0), "4 × 400g tins");
        assert_eq!(metric("1 × 400 g tin", 2.0), "2 × 400 g tin");
        assert_eq!(metric("2 x 400g tins", 0.5), "1 × 400g tins");
        // A count written against its sign scales as its spaced form does
        // (#802).
        assert_eq!(metric("2x400g tins", 2.0), "4 × 400g tins");
        assert_eq!(metric("1x 400g tin", 2.0), "2 × 400g tin");
        assert_eq!(us("2x400g tins", 2.0), "4 × about 14 oz tins");
        assert_eq!(metric("2X400g tins", 2.0), "4 × 400g tins");
        // The same line read as the size.
        assert_eq!(
            scaled_line_in(
                "2x400g tins",
                "en",
                Some("400"),
                Some("g"),
                Some("tins"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("4 × 400g tins")
        );
        // The size against its sign is found too.
        assert_eq!(
            scaled_line_in(
                "2 x400g tins",
                "en",
                Some("400"),
                Some("g"),
                Some("tins"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("4 × 400g tins")
        );
        // With no size after the sign, the count is not found against it.
        assert_eq!(
            scaled_line_in(
                "2x eggs",
                "en",
                Some("2"),
                None,
                Some("eggs"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("4 eggs")
        );
        // A count is a number of its own: `T45x2` counts no size.
        assert_eq!(
            scaled_line_in(
                "T45x2 flour",
                "en",
                Some("2"),
                None,
                Some("flour"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("4 flour")
        );
        // A letter after the `x` is no sign: `2xl` is not a count.
        assert_eq!(
            scaled_line_in(
                "2xl eggs",
                "en",
                Some("2"),
                None,
                Some("eggs"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("4 eggs")
        );
        // The same line read as the size, as the Sample Library's agent reads
        // it.
        let as_the_size = |measures| {
            scaled_line_in(
                counted,
                "en",
                Some("400"),
                Some("g"),
                Some("chopped tomatoes"),
                2.0,
                measures,
                "en",
                None,
            )
        };
        assert_eq!(
            as_the_size(Measures::Metric).as_deref(),
            Some("2 × 400g tin chopped tomatoes")
        );
        assert_eq!(
            as_the_size(Measures::Us).as_deref(),
            Some("2 × about 14 oz tin chopped tomatoes")
        );
        // A space of more than one byte before the count is no trouble.
        assert_eq!(
            scaled_line_in(
                "Tomatoes:\u{a0}2 x 400g tins",
                "en",
                Some("400"),
                Some("g"),
                Some("tins"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("Tomatoes:\u{a0}4 × 400g tins")
        );
        // With no container after the size, the count stays where it was.
        assert_eq!(
            scaled_line_in(
                "1 x 400g flour",
                "en",
                Some("400"),
                Some("g"),
                Some("flour"),
                2.0,
                Measures::Metric,
                "en",
                None,
            )
            .as_deref(),
            Some("1 x 800 g flour")
        );

        // A size the line says in both systems is left as it is.
        for both in [
            "400g / 14oz can tomatoes",
            "400 g (14 oz) can tomatoes",
            "400 g or 14 oz can tomatoes",
            "14 oz can (400 g) tomatoes",
            "14 oz can tomatoes (400 g)",
            "14 oz can / 400 g tin tomatoes",
            "400 g large (14 oz) tin tomatoes",
            "1 lb 8 oz jar passata",
            "400 ml can coconut milk",
            "400-500 g tin beans",
        ] {
            assert_eq!(us(both, 2.0), format!("2 × {both}"));
            assert_eq!(metric(both, 2.0), format!("2 × {both}"));
        }
        assert_eq!(
            metric("400 g large tin tomatoes, drained", 2.0),
            "2 × 400 g large tin tomatoes, drained"
        );
        assert_eq!(
            scaled("400g blik tomatenblokjes", "nl", 2.0, Measures::Metric),
            "2 × 400g blik tomatenblokjes"
        );
        assert_eq!(
            scaled("400 g lata de tomate", "es", 0.5, Measures::Metric),
            "½ × 400 g lata de tomate"
        );

        assert_eq!(
            metric("14 fl oz can coconut milk", 2.0),
            "2 × about 410 ml can coconut milk"
        );
        // A jar's volume stays one, though sugar has a Cup Weight (#735).
        let jar = "16 fl oz jar sugar";
        assert_eq!(
            scaled_line_in(
                jar,
                "en",
                Some("16"),
                Some("fl oz"),
                Some("sugar"),
                2.0,
                Measures::Metric,
                "en",
                Some(200.0),
            )
            .as_deref(),
            Some("2 × about 470 ml jar sugar")
        );
        assert_eq!(
            measured_line_of(
                jar,
                "en",
                Some("16"),
                Some("fl oz"),
                1.0,
                Measures::Metric,
                "en",
                Some(200.0),
            )
            .as_deref(),
            Some("about 470 ml")
        );

        // A container counted with a dot after its word keeps the dot (#781).
        assert_eq!(us("1 pkg. cream cheese", 2.0), "2 pkgs. cream cheese");
        assert_eq!(us("2 pkgs. cream cheese", 0.5), "1 pkg. cream cheese");
        assert_eq!(us("1 tub ricotta", 2.0), "2 tubs ricotta");

        // Counted before its size: the count scales and the size stays (#752).
        assert_eq!(
            us("1 28oz can crushed tomatoes", 2.0),
            "2 28oz cans crushed tomatoes"
        );
        assert_eq!(metric("2 14 oz cans tomatoes", 0.5), "1 14 oz can tomatoes");
        // Counted already, and scaled as it always was.
        assert_eq!(us("1 can (14 oz) tomatoes", 2.0), "2 cans (14 oz) tomatoes");
        assert_eq!(
            metric("1 can (14 oz) tomatoes", 0.5),
            "½ can (14 oz) tomatoes"
        );
        // No container's size: a food's name, a spoon, a word further on.
        assert_eq!(us("2 lb pot roast", 2.0), "4 lb pot roast");
        assert_eq!(
            scaled("300 g pak choi", "nl", 2.0, Measures::Metric),
            "600 g pak choi"
        );
        assert_eq!(
            scaled("500 g pot au feu", "fr", 2.0, Measures::Metric),
            "1000 g pot au feu"
        );
        assert_eq!(us("1 tbsp jar pesto", 2.0), "2 tbsp jar pesto");
        assert_eq!(
            metric("400 g canned tomatoes", 2.0),
            "800 g canned tomatoes"
        );
        assert_eq!(
            metric("400 g tomatoes from a can", 2.0),
            "800 g tomatoes from a can"
        );
    }

    /// The lines a Reading set by hand, or a bracket, could trip (#680).
    #[test]
    fn a_scaled_line_survives_what_a_cook_can_type() {
        let us = |text: &str, amount, unit, target: &str, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                unit,
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(
            us("2 spring\u{a0}onions", "2", None, "spring\u{a0}onion", 0.5),
            Some("1 spring\u{a0}onion".into()),
            "a Food set by hand with a non-breaking space"
        );
        assert_eq!(
            us("(serves 4) 4 eggs", "4", None, "eggs", 0.5),
            Some("(serves 4) 2 eggs".into())
        );
        assert_eq!(
            us("1 Tomato", "1", None, "Tomato", 2.0),
            Some("2 Tomatoes".into())
        );
    }

    /// A figure too small for the reader's Unit keeps the Unit written, and
    /// no amount is ever said as nothing (#698): the pizza dough's 7 g of
    /// yeast halved was "about 0 oz".
    #[test]
    fn a_scaled_figure_never_says_nothing() {
        let short = |amount, unit, scale| {
            measured_line(Some(amount), Some(unit), scale, Measures::Us, "en", None)
        };
        assert_eq!(short("7", "g", 0.5), Some("about 4 g".into()));
        assert_eq!(short("12", "g", 0.25), Some("3 g".into()));
        assert_eq!(short("1/4", "tsp", 0.25), Some("about ⅛ tsp".into()));
        assert_eq!(short("1/2", "tsp", 0.125), Some("about ⅛ tsp".into()));
        // Big enough for an ounce, still in ounces.
        assert_eq!(short("7", "g", 2.0), Some("about ½ oz".into()));
    }

    /// A scaled American measure is said with the spoon, cup or weight that
    /// measures it, as the drawer holds them (#698): six teaspoons is two
    /// tablespoons. Exact arithmetic says no "about".
    #[test]
    fn a_scaled_measure_is_said_with_the_tool_that_measures_it() {
        let us = |text: &str, amount, unit, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some(unit),
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        // Dan Dan Noodles, doubled.
        assert_eq!(
            us("3 tsp sesame paste", "3", "tsp", "sesame paste", 2.0),
            Some("2 tbsp sesame paste".into())
        );
        assert_eq!(
            us(
                "2 tbsp light soy sauce",
                "2",
                "tbsp",
                "light soy sauce",
                4.0
            ),
            Some("½ cup light soy sauce".into())
        );
        assert_eq!(
            us("3 tbsp chilli oil", "3", "tbsp", "chilli oil", 2.0),
            Some("¼ cup + 2 tbsp chilli oil".into()),
            "no set of cups has a ⅜ cup, found live on Dan Dan Noodles"
        );
        // Found at the second review: past a quarter cup the tablespoon is
        // still tried, a third of a cup is in every set, and both ends of a
        // range must land on a mark.
        assert_eq!(
            us("5 tsp salt", "5", "tsp", "salt", 3.0),
            Some("¼ cup + 1 tbsp salt".into())
        );
        assert_eq!(
            us("4 tsp sugar", "4", "tsp", "sugar", 4.0),
            Some("⅓ cup sugar".into())
        );
        assert_eq!(
            us("6 tbsp butter", "6", "tbsp", "butter", 3.0),
            Some("1 cup + 2 tbsp butter".into())
        );
        assert_eq!(
            us("5 3/4 c flour", "5 3/4", "c", "flour", 0.5),
            Some("2¾ cups + 2 tbsp flour".into()),
            "a cup the recipe wrote stays a cup, and its eighth no cup holds is spoons (#712)"
        );
        assert_eq!(
            us("3-4 tbsp chilli oil", "3-4", "tbsp", "chilli oil", 2.0),
            Some("6-8 tbsp chilli oil".into())
        );
        assert_eq!(
            us("1 cup stock", "1", "cup", "stock", 1.0 / 3.0),
            Some("⅓ cup stock".into())
        );
        assert_eq!(
            us("1/4 cup yacai", "1/4", "cup", "yacai", 0.25),
            Some("1 tbsp yacai".into())
        );
        assert_eq!(
            us(
                "1/2 lbs ground pork or beef",
                "1/2",
                "lbs",
                "ground pork",
                0.25
            ),
            Some("2 oz ground pork or beef".into())
        );
        assert_eq!(
            us(
                "1/2 lbs ground pork or beef",
                "1/2",
                "lbs",
                "ground pork",
                2.0
            ),
            Some("1 lb ground pork or beef".into()),
            "one pound is no plural"
        );
        assert_eq!(
            us("2 ts salt", "2", "ts", "salt", 0.5),
            Some("1 ts salt".into()),
            "`ts` is no plural of `t`"
        );
        assert_eq!(
            us("2 tbs oil", "2", "tbs", "oil", 0.5),
            Some("1 tbs oil".into())
        );
        assert_eq!(
            us(
                "1/2 tsp dark soy sauce",
                "1/2",
                "tsp",
                "dark soy sauce",
                2.0
            ),
            Some("1 tsp dark soy sauce".into())
        );
        assert_eq!(
            measured_line(Some("3"), Some("tsp"), 2.0, Measures::Us, "en", None),
            Some("2 tbsp".into())
        );
        // Read as written, nothing is re-said: three teaspoons stay three.
        assert_eq!(
            measured_line(Some("3"), Some("tsp"), 1.0, Measures::Us, "en", None),
            None
        );
        assert_eq!(
            scaled_line_in(
                "3 tsp sesame paste",
                "en",
                Some("3"),
                Some("tsp"),
                Some("sesame paste"),
                2.0,
                Measures::AsWritten,
                "en",
                None,
            ),
            Some("6 tsp sesame paste".into()),
            "a reader who asked for no conversion keeps the Unit written"
        );
    }

    /// A Yield's noun worded for one and for many, whichever the recipe wrote
    /// (#705): the cooking screen said `1 servings` once a recipe for four was
    /// stepped down to one.
    #[test]
    fn a_yields_noun_is_worded_for_one_and_for_many() {
        let nouns = |amount, noun, language| {
            let worded = yield_nouns(amount, noun, language);
            (worded.one, worded.many)
        };
        let pair = |one: &str, many: &str| (one.to_string(), many.to_string());
        assert_eq!(nouns("4", "servings", "en"), pair("serving", "servings"));
        assert_eq!(nouns("4", "pizzas", "en"), pair("pizza", "pizzas"));
        assert_eq!(nouns("2", "loaves", "en"), pair("loaf", "loaves"));
        assert_eq!(nouns("4", "people", "en"), pair("person", "people"));
        assert_eq!(nouns("1", "loaf", "en"), pair("loaf", "loaves"));
        assert_eq!(
            nouns("1", "ring cake", "en"),
            pair("ring cake", "ring cakes")
        );
        assert_eq!(nouns("8", "slices", "en"), pair("slice", "slices"));
        assert_eq!(nouns("4", "personnes", "fr"), pair("personne", "personnes"));
        assert_eq!(nouns("6", "gâteaux", "fr"), pair("gâteau", "gâteaux"));
        assert_eq!(nouns("1", "plat", "fr"), pair("plat", "plats"));
        assert_eq!(nouns("4", "porciones", "es"), pair("porción", "porciones"));
        assert_eq!(nouns("4", "personas", "es"), pair("persona", "personas"));
        assert_eq!(nouns("2", "panes", "es"), pair("pan", "panes"));
        assert_eq!(nouns("4", "porties", "nl"), pair("portie", "porties"));
        assert_eq!(nouns("4", "personen", "nl"), pair("persoon", "personen"));
        assert_eq!(nouns("4", "pizza's", "nl"), pair("pizza", "pizza's"));
        // Found at review.
        assert_eq!(nouns("4", "taarten", "nl"), pair("taart", "taarten"));
        assert_eq!(nouns("8", "stukken", "nl"), pair("stuk", "stukken"));
        assert_eq!(nouns("1", "taart", "nl"), pair("taart", "taarten"));
        assert_eq!(
            nouns("1", "stuk", "nl"),
            pair("stuk", "stuks"),
            "the word file's plural, as Dutch counts pieces"
        );
        assert_eq!(nouns("1", "portie", "nl"), pair("portie", "porties"));
        assert_eq!(nouns("4", "schalen", "nl"), pair("schaal", "schalen"));
        assert_eq!(nouns("1", "schaal", "nl"), pair("schaal", "schalen"));
        assert_eq!(nouns("6", "tomaten", "nl"), pair("tomaat", "tomaten"));
        assert_eq!(nouns("1", "tomaat", "nl"), pair("tomaat", "tomaten"));
        assert_eq!(nouns("6", "rozen", "nl"), pair("roos", "rozen"));
        assert_eq!(nouns("1", "roos", "nl"), pair("roos", "rozen"));
        assert_eq!(nouns("4", "glazen", "nl"), pair("glas", "glazen"));
        assert_eq!(nouns("12", "muffins", "nl"), pair("muffin", "muffins"));
        assert_eq!(nouns("1", "muffin", "nl"), pair("muffin", "muffins"));
        assert_eq!(nouns("4", "postres", "es"), pair("postre", "postres"));
        assert_eq!(nouns("4", "unidades", "es"), pair("unidad", "unidades"));
        assert_eq!(
            nouns("a dozen", "cookies", "en"),
            pair("cookie", "cookies"),
            "an amount that is no number leaves the noun as the many"
        );
    }

    /// A scaled spoon that reaches the next tool is carried up into it, the
    /// rest said with the smaller one, as an American recipe writes it
    /// (#705): Dan Dan Noodles doubled is `½ cup + 2 tbsp` of chili oil, not
    /// `10 tbsp`, and `1 tbsp + 1 tsp` of ginger, not `4 tsp`.
    #[test]
    fn a_scaled_spoon_is_carried_up_into_the_next_tool() {
        let us = |text: &str, amount, unit, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some(unit),
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(
            us(
                "5 tbsp Sichuan chili oil",
                "5",
                "tbsp",
                "Sichuan chili oil",
                2.0
            ),
            Some("½ cup + 2 tbsp Sichuan chili oil".into())
        );
        assert_eq!(
            us("2 tsp minced ginger", "2", "tsp", "minced ginger", 2.0),
            Some("1 tbsp + 1 tsp minced ginger".into())
        );
        assert_eq!(
            us("1 1/2 tsp cumin", "1 1/2", "tsp", "cumin", 3.0),
            Some("1½ tbsp cumin".into()),
            "a half tablespoon is a mark of the tablespoon, so needs no teaspoon"
        );
        assert_eq!(
            us("1 tbsp soy sauce", "1", "tbsp", "soy sauce", 1.5),
            Some("1½ tbsp soy sauce".into()),
            "under a quarter cup a tablespoon stays a tablespoon"
        );
        assert_eq!(
            us("7 tsp sugar", "7", "tsp", "sugar", 3.0),
            Some("¼ cup + 3 tbsp sugar".into()),
            "left over from a cup, whole tablespoons"
        );
        assert_eq!(
            us("2 1/4 tbsp honey", "2 1/4", "tbsp", "honey", 2.0),
            Some("¼ cup + 1½ tsp honey".into()),
            "less than a tablespoon left over from a cup, in teaspoons"
        );
        assert_eq!(
            us("1 tsp sugar", "1", "tsp", "sugar", 2.0),
            Some("2 tsp sugar".into()),
            "under a tablespoon a teaspoon stays a teaspoon"
        );
        assert_eq!(
            us("2 tsp salt", "2", "tsp", "salt", 1.5),
            Some("1 tbsp salt".into()),
            "a whole tablespoon needs no teaspoon beside it"
        );
        assert_eq!(
            us("3-4 tbsp chilli oil", "3-4", "tbsp", "chilli oil", 2.0),
            Some("6-8 tbsp chilli oil".into()),
            "a range stays in one tool"
        );
        // Found at review: teaspoons past a quarter cup go on to the cup, and
        // teaspoons rounded up into a tablespoon say "about".
        assert_eq!(
            us("4 tsp sugar", "4", "tsp", "sugar", 5.0),
            Some("¼ cup + 2 tbsp + 2 tsp sugar".into())
        );
        assert_eq!(
            us("1 tsp salt", "1", "tsp", "salt", 5.9),
            Some("about 2 tbsp salt".into())
        );
        assert_eq!(
            measured_line(Some("5"), Some("tbsp"), 2.0, Measures::Us, "en", None),
            Some("½ cup + 2 tbsp".into()),
            "a Step's amount is carried up as a line's is"
        );
        assert_eq!(
            scaled_line_in(
                "5 tbsp huile pimentée",
                "fr",
                Some("5"),
                Some("tbsp"),
                Some("huile pimentée"),
                2.0,
                Measures::Us,
                "fr",
                None,
            ),
            Some("½ tasse + 2 c. à s. huile pimentée".into()),
            "each tool in the reader's words"
        );
    }

    /// A range converted into ounces is said in whole ounces, the marks a
    /// kitchen scale shows, since its ends are a guess already (#705): the
    /// tomato soup's `500-700 g` halved was `about 8¾-12¼ oz`.
    #[test]
    fn a_converted_range_rounds_to_whole_ounces() {
        let tomatoes = |scale| {
            scaled_line_in(
                "500-700 g cherry tomatoes",
                "en",
                Some("500-700"),
                Some("g"),
                Some("cherry tomatoes"),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(tomatoes(0.5), Some("about 9-12 oz cherry tomatoes".into()));
        assert_eq!(
            tomatoes(1.5),
            Some("about 1¾-2¼ lb cherry tomatoes".into()),
            "pounds keep their quarters"
        );
        assert_eq!(
            measured_line(Some("250"), Some("g"), 1.0, Measures::Us, "en", None),
            Some("about 8¾ oz".into()),
            "a single figure keeps its quarter ounces"
        );
        // Found at review: where whole ounces would say one figure twice, or
        // more than the range holds, the quarters stay.
        let short =
            |amount, scale| measured_line(Some(amount), Some("g"), scale, Measures::Us, "en", None);
        assert_eq!(short("20-30", 1.0), Some("about ¾-1 oz".into()));
        assert_eq!(short("250-260", 1.0), Some("about 8¾-9¼ oz".into()));
    }

    /// The pizza dough's lines write each amount against its Unit and
    /// restate it in the other system (#698). The amount is found in the line
    /// all the same, and a reader whose own measure the line already gives
    /// is given that one, scaled, rather than a weight of yeast.
    #[test]
    fn a_line_restating_its_amount_is_scaled_in_the_readers_own_measure() {
        let line = |text: &str, amount, unit, target, scale, measures| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some(unit),
                target,
                scale,
                measures,
                "en",
                None,
            )
        };
        let water = "400g (1 2/3c) Warm Water, 86F/30C";
        assert_eq!(
            line(water, "400", "g", Some("Water"), 2.0, Measures::Us),
            Some("3⅓ cups Warm Water, 86F/30C".into())
        );
        assert_eq!(
            line(water, "400", "g", Some("Water"), 2.0, Measures::Metric),
            Some("800 g Warm Water, 86F/30C".into()),
            "a metric reader keeps the grams, and the cups that now say less go"
        );
        let yeast = "7g (2t) Instant Yeast";
        assert_eq!(
            line(yeast, "7", "g", Some("Instant Yeast"), 0.5, Measures::Us),
            Some("1 tsp Instant Yeast".into())
        );
        assert_eq!(
            line(yeast, "7", "g", Some("Instant Yeast"), 2.0, Measures::Us),
            Some("1 tbsp + 1 tsp Instant Yeast".into()),
            "four teaspoons are a tablespoon and a teaspoon (#705)"
        );
        assert_eq!(
            line(
                "680g (5 3/4c) All-purpose flour",
                "680",
                "g",
                Some("All-purpose flour"),
                2.0,
                Measures::Us
            ),
            Some("11½ cups All-purpose flour".into())
        );
        assert_eq!(
            line("12g or 2 tsp salt", "12", "g", None, 2.0, Measures::Us),
            Some("1 tbsp + 1 tsp salt".into())
        );
        assert_eq!(
            line(
                "100g 6Tbsp tomato paste",
                "100",
                "g",
                Some("6Tbsp tomato paste"),
                2.0,
                Measures::Us
            ),
            Some("¾ cup tomato paste".into())
        );
        assert_eq!(
            line(
                "1 cup (240 ml) milk",
                "1",
                "cup",
                Some("milk"),
                2.0,
                Measures::Metric
            ),
            Some("480 ml milk".into()),
            "a metric reader is given the millilitres the line wrote"
        );
    }

    /// Beside a line read as written, a line that already says the reader's
    /// own measure gets nothing (#698).
    #[test]
    fn a_line_already_in_the_readers_measure_needs_nothing_beside_it() {
        let short = |text: &str, amount, unit, scale| {
            measured_line_of(
                text,
                "en",
                Some(amount),
                Some(unit),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(short("7g (2t) Instant Yeast", "7", "g", 1.0), None);
        assert_eq!(
            short("7g (2t) Instant Yeast", "7", "g", 2.0),
            Some("1 tbsp + 1 tsp".into())
        );
        assert_eq!(
            short("7 g instant yeast", "7", "g", 2.0),
            Some("about ½ oz".into())
        );
    }

    /// A count is cut in quarters, not eighths: nobody cuts ⅜ of a chile
    /// (#698), or in thirds where a third is nearer (#712).
    #[test]
    fn a_scaled_count_is_said_in_quarters_or_thirds() {
        let count = |text: &str, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some("1"),
                None,
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(
            count("1 red chile", "red chile", 0.375),
            Some("about ⅓ red chile".into()),
            "⅜ is nearer a third than a half"
        );
        assert_eq!(
            count("1 red chile", "red chile", 0.25),
            Some("¼ red chile".into())
        );
        assert_eq!(
            count("1 red chile", "red chile", 1.0 / 3.0),
            Some("⅓ red chile".into()),
            "a third is exact"
        );
        // The Sample Library's own count line.
        assert_eq!(
            count("1 chili pepper", "chili pepper", 0.375),
            Some("about ⅓ chili pepper".into())
        );
        // A tomato soup for 4, at 5 and at 6 servings (#712).
        let quarter = |scale| {
            scaled_line_in(
                "1/4 red chile",
                "en",
                Some("1/4"),
                None,
                Some("red chile"),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(quarter(1.25), Some("about ⅓ red chile".into()));
        assert_eq!(quarter(1.5), Some("about ⅓ red chile".into()));
        assert_eq!(quarter(2.0), Some("½ red chile".into()));
    }

    /// A scaled cup no measuring cup holds is said as cups and spoons, as a
    /// scaled spoon carried up already is (#712).
    #[test]
    fn a_scaled_cup_off_the_measuring_cups_is_said_with_spoons() {
        let us = |text: &str, amount, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some("cup"),
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        // A tomato soup for 4, at 5 servings.
        assert_eq!(
            us(
                "1/2 cup full fat canned coconut milk",
                "1/2",
                "full fat canned coconut milk",
                1.25
            ),
            Some("½ cup + 2 tbsp full fat canned coconut milk".into())
        );
        assert_eq!(
            us("2/3 cup vegetable stock", "2/3", "vegetable stock", 1.25),
            Some("¾ cup + 1 tbsp + 1 tsp vegetable stock".into())
        );
        // At 6 servings both land on a cup.
        assert_eq!(
            us(
                "1/2 cup full fat canned coconut milk",
                "1/2",
                "full fat canned coconut milk",
                1.5
            ),
            Some("¾ cup full fat canned coconut milk".into())
        );
        assert_eq!(
            us("2/3 cup vegetable stock", "2/3", "vegetable stock", 1.5),
            Some("1 cup vegetable stock".into())
        );
        assert_eq!(
            us("1/4 cup milk", "1/4", "milk", 1.5),
            Some("¼ cup + 2 tbsp milk".into()),
            "⅜ cup"
        );
        assert_eq!(
            us("1 1/4 cups milk", "1 1/4", "milk", 1.3),
            Some("1½ cups + 2 tbsp milk".into()),
            "1⅝ cups"
        );
        assert_eq!(
            us("1 cup milk", "1", "milk", 0.3),
            Some("about ⅓ cup milk".into()),
            "a figure that rounds onto a cup stays a cup"
        );
        assert_eq!(
            us("3 cups stock", "3", "stock", 1.3),
            Some("about 3¾ cups + 2 tbsp stock".into()),
            "3.9 cups needs no teaspoon's eighths on a figure already rounded"
        );
    }

    /// A scaled amount under a quarter cup that falls between a tablespoon's
    /// quarter marks is whole tablespoons and the teaspoons left (#710).
    #[test]
    fn a_scaled_tablespoon_off_its_marks_is_said_with_teaspoons() {
        let us = |text: &str, amount, unit, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some(unit),
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        // A tomato soup for 4, at 1 serving.
        assert_eq!(
            us("⅔ cup vegetable stock", "⅔", "cup", "vegetable stock", 0.25),
            Some("2 tbsp + 2 tsp vegetable stock".into())
        );
        assert_eq!(
            measured_line(Some("⅔"), Some("cup"), 0.25, Measures::Us, "en", None),
            Some("2 tbsp + 2 tsp".into()),
            "a Step's amount is said as its line's is"
        );
        assert_eq!(
            us("1 tbsp soy sauce", "1", "tbsp", "soy sauce", 1.5),
            Some("1½ tbsp soy sauce".into())
        );
        assert_eq!(
            us("1 1/2 tbsp honey", "1 1/2", "tbsp", "honey", 1.5),
            Some("2¼ tbsp honey".into()),
            "what a tablespoon's marks say stays in tablespoons"
        );
        assert_eq!(
            us("1 tbsp soy sauce", "1", "tbsp", "soy sauce", 1.0 / 3.0),
            Some("1 tsp soy sauce".into()),
            "under a tablespoon it is teaspoons"
        );
        assert_eq!(
            us("1 tbsp honey", "1", "tbsp", "honey", 1.3),
            Some("about 1 tbsp + ⅞ tsp honey".into()),
            "nearer than 1¼ tbsp"
        );
        assert_eq!(
            us("2 1/2 tbsp honey", "2 1/2", "tbsp", "honey", 0.75),
            Some("about 1 tbsp + 2¾ tsp honey".into()),
            "2⅝ tsp is no mark of the teaspoon, so the figure is rounded"
        );
        assert_eq!(
            us("2 1/4 tsp salt", "2 1/4", "tsp", "salt", 2.5),
            Some("about 1 tbsp + 2¾ tsp salt".into()),
            "and so it is from teaspoons"
        );
        assert_eq!(
            us("4-8 tbsp stock", "4-8", "tbsp", "stock", 1.0 / 3.0),
            Some("about 1¼-2¾ tbsp stock".into()),
            "a range stays in one tool"
        );
        assert_eq!(
            us("20 ml stock", "20", "ml", "stock", 2.0),
            Some("about 2¾ tbsp stock".into()),
            "a conversion is a guess already, so it stays in one tool"
        );
    }

    /// A Unit corrected by hand to `lb`, on a line that writes `lbs`, is the
    /// whole word `lbs` the line writes (#712): no `s` is left behind.
    #[test]
    fn a_unit_read_shorter_than_the_line_writes_it_is_the_whole_word() {
        let us = |text: &str, amount, unit, target, scale| {
            scaled_line_in(
                text,
                "en",
                Some(amount),
                Some(unit),
                Some(target),
                scale,
                Measures::Us,
                "en",
                None,
            )
        };
        assert_eq!(
            us(
                "1/2 lbs ground pork or beef",
                "1/2",
                "lb",
                "ground pork or beef",
                2.0
            ),
            Some("1 lb ground pork or beef".into())
        );
        assert_eq!(
            us(
                "1/2 lbs ground pork or beef",
                "1/2",
                "lb",
                "ground pork or beef",
                4.0
            ),
            Some("2 lbs ground pork or beef".into())
        );
        // And where the line restates it in the reader's own measure.
        assert_eq!(
            readers_own_in_line(
                "1/2 lbs (225 g) ground pork",
                "en",
                "1/2",
                "lb",
                Measures::Metric
            )
            .map(|restated| (restated.amount, restated.unit)),
            Some(("225".into(), "g".into()))
        );
    }

    /// "about" says Kamosu rounded or converted, and only then (#680).
    #[test]
    fn about_marks_a_rounded_or_converted_figure_only() {
        let line = |amount, unit, scale, measures| {
            measured_line(Some(amount), unit, scale, measures, "en", None)
        };
        assert_eq!(
            line("1", Some("cup"), 1.5, Measures::Us),
            Some("1½ cups".into())
        );
        assert_eq!(
            line("1", Some("tsp"), 1.3, Measures::Us),
            Some("about 1¼ tsp".into())
        );
        assert_eq!(
            line("1", Some("cup"), 1.0, Measures::Metric),
            Some("about 240 ml".into())
        );
        assert_eq!(
            line("1-2", Some("cups"), 1.0, Measures::Metric),
            Some("about 240-470 ml".into()),
            "a range converts at both ends"
        );
    }

    #[test]
    fn a_dutch_spoon_scales_and_converts_in_a_dutch_recipe() {
        let line = |unit, language| {
            measured_line_in(
                language,
                Some("2"),
                Some(unit),
                1.0,
                Measures::Metric,
                "en",
                None,
            )
        };
        assert_eq!(line("el", "nl"), Some("about 30 ml".to_string()));
        assert_eq!(line("kopje", "nl"), Some("about 470 ml".to_string()));
        assert_eq!(line("el", "es"), None);
    }

    /// A Component's share with no glyph is written with the reader's
    /// decimal mark (#496, #599), and a half stays a half.
    #[test]
    fn a_components_share_takes_the_readers_decimal_mark() {
        assert_eq!(
            component_line(true, false, Some("Deeg"), Some(0.3), "nl"),
            "Deeg · 0,3 van het recept"
        );
        assert_eq!(
            component_line(true, false, Some("Deeg"), Some(0.5), "nl"),
            "Deeg · ½ van het recept"
        );
        assert!(component_line(true, false, Some("Pâte"), Some(0.3), "fr").contains("0,3"));
        assert!(component_line(true, false, Some("Masa"), Some(0.3), "es").contains("0,3"));
        assert!(component_line(true, false, Some("Dough"), Some(0.3), "en").contains("0.3"));
    }

    /// The amounts #839 found unread that need no Language to read.
    #[test]
    fn a_fraction_slash_and_a_hyphened_mixed_number_are_read() {
        assert_eq!(parse_amount("1\u{2044}2"), Some(0.5));
        assert_eq!(parse_amount("1 1\u{2044}2"), Some(1.5));
        assert_eq!(parse_amount("1\u{2215}4"), Some(0.25));
        assert_eq!(parse_amount("1-1/2"), Some(1.5));
        assert_eq!(parse_amount("2-3/4"), Some(2.75));
        assert_eq!(parse_amount("1-½"), Some(1.5));
        // Controls: a range is no amount, and nor is a fraction before a
        // hyphen or one of more than one.
        assert_eq!(parse_amount("2-3"), None);
        assert_eq!(parse_amount("1/2-1"), None);
        assert_eq!(parse_amount("1-3/2"), None);
        assert_eq!(parse_range_in("en", "1-1/2"), None);
    }

    /// Each shape of #839 doubled, as the cooking screen leads with it.
    #[test]
    fn each_way_of_writing_an_amount_scales() {
        let doubled = |text: &str, language: &str| {
            let read = crate::reading::read_line(text, language).expect(text);
            scaled_line_in(
                text,
                language,
                read.amount.as_deref(),
                read.unit.as_deref(),
                read.target.as_deref(),
                2.0,
                Measures::AsWritten,
                language,
                None,
            )
            .expect(text)
        };
        assert_eq!(doubled("1\u{2044}2 cup sugar", "en"), "1 cup sugar");
        assert_eq!(doubled("1 1\u{2044}2 cups flour", "en"), "3 cups flour");
        assert_eq!(doubled("1-1/2 cups flour", "en"), "3 cups flour");
        assert_eq!(doubled("About 2 cups flour", "en"), "About 4 cups flour");
        assert_eq!(doubled("Juice of 1 lemon", "en"), "Juice of 2 lemons");
        assert_eq!(doubled("Butter (100 g)", "en"), "Butter (200 g)");
        assert_eq!(doubled("2 and 1/2 cups (188g) flour", "en"), "5 cups flour");
        assert_eq!(doubled("1.000 g de harina", "es"), "2000 g de harina");
        assert_eq!(
            doubled("2 kg 500 de pommes de terre", "fr"),
            "5 kg de pommes de terre"
        );
        assert_eq!(doubled("deux oeufs", "fr"), "4 oeufs");
        assert_eq!(doubled("un demi-litre de crème", "fr"), "1 litre de crème");
        assert_eq!(
            doubled("Deux demi-litres de lait", "fr"),
            "4 demi-litres de lait"
        );
        assert_eq!(
            doubled("une bouteille d'un demi-litre", "fr"),
            "2 bouteille d'un demi-litre"
        );
        assert_eq!(
            doubled("Two large eggs, beaten", "en"),
            "4 large eggs, beaten"
        );
        assert_eq!(doubled("deux à trois oeufs", "fr"), "4-6 oeufs");
        assert_eq!(
            doubled("2 cuillères à soupe et demie de sucre", "fr"),
            "5 cuillères à soupe de sucre"
        );
        // Controls: a line in figures, and the one measure in brackets it
        // already has, which the bracket is not taken for.
        assert_eq!(doubled("1/2 cup sugar", "en"), "1 cup sugar");
        assert_eq!(
            scaled_line_in(
                "1 cup (240 ml) milk",
                "en",
                Some("240"),
                Some("ml"),
                Some("milk"),
                2.0,
                Measures::AsWritten,
                "en",
                None,
            )
            .as_deref(),
            Some("480 ml milk"),
            "a Reading set by hand to the bracketed measure scales no bracket"
        );
    }

    /// The shapes of #839 converted, for a reader of each system.
    #[test]
    fn each_way_of_writing_an_amount_converts() {
        let converted = |text: &str, language: &str, measures| {
            let read = crate::reading::read_line(text, language).expect(text);
            scaled_line_in(
                text,
                language,
                read.amount.as_deref(),
                read.unit.as_deref(),
                read.target.as_deref(),
                2.0,
                measures,
                "en",
                None,
            )
            .expect(text)
        };
        assert_eq!(
            converted("1-1/2 cups milk", "en", Measures::Metric),
            "about 710 ml milk"
        );
        assert_eq!(
            converted("1-1/2 cups milk", "en", Measures::Us),
            "3 cups milk"
        );
        assert_eq!(
            converted("1\u{2044}2 cup milk", "en", Measures::Metric),
            "about 240 ml milk"
        );
        assert_eq!(
            converted("1.000 g de harina", "es", Measures::Us),
            "about 4½ lb de harina"
        );
        assert_eq!(
            converted("About 2 cups milk", "en", Measures::Metric),
            "About 950 ml milk"
        );
    }
}

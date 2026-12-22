//! **Each Language's words, in a file of their own** (ADR 0057, #495).
//!
//! What Kamosu reads a recipe with comes in two halves. A Language's words are
//! data: the files beside this one, `src/words/*.toml`, one per Language, built
//! into the binary and read once. Its grammar is code: where a name's main word
//! sits, how numbers are written, what an elision does. That split is why a
//! missing word is a line in one file, and why a new Language starts from a new
//! file rather than from forty-five lists.
//!
//! **Which files read which recipe.** [`of`] answers that and nothing else asks
//! it. English, French and Spanish are read with their three files together,
//! as they always were, and so is a recipe marked Unknown or with no Language:
//! `2 cups farine` is two cups. A Dutch recipe is read with the Dutch file
//! alone. `every.toml` holds the Unit spellings every Language writes, and goes
//! with whichever files read a recipe. A word the code confines to one Language
//! stays confined by that code, such as French *pour* in `step_uses.rs`.
//!
//! Reading a word file fails at the first use, naming the file and the place,
//! and a test uses every one of them: a spelling mistake in a list's name or in
//! a Unit's cannot reach a build.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use serde::Deserialize;

use crate::language::UNKNOWN;
use crate::units::{self, UNITS, Unit};

/// Fold a word for comparison against a [`List`]: the Unicode fold
/// [`crate::units`] uses, then everything that is not a letter or a digit
/// thrown away, combining marks included, so neither punctuation nor an accent
/// can make one spelling two. `pincée`, `pincee` and `Pincée` are one word
/// here, which is what lets each list be written once.
///
/// [`Words::accented_names`] is the one list an accent does tell apart, and it
/// is compared through [`folded_keeping_accents`].
pub(crate) fn folded(word: &str) -> String {
    fold(word, false)
}

/// [`folded`], with the accents left on: `Thé,` and `thé` are one word here,
/// and `the` is another.
pub(crate) fn folded_keeping_accents(word: &str) -> String {
    fold(word, true)
}

#[cfg(test)]
thread_local! {
    /// How many words this thread has folded, for a test that holds a read to
    /// a number of them (#890).
    pub(crate) static FOLDS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn fold(word: &str, keep_accents: bool) -> String {
    use caseless::Caseless;
    use unicode_normalization::UnicodeNormalization;
    use unicode_normalization::char::is_combining_mark;
    #[cfg(test)]
    FOLDS.set(FOLDS.get() + 1);
    word.chars()
        .nfd()
        .default_case_fold()
        .nfd()
        .filter(|c| c.is_alphanumeric() || (keep_accents && is_combining_mark(*c)))
        .collect()
}

/// A list a word is looked up in by [`folded`], whatever its accents or
/// punctuation.
#[derive(Default)]
pub struct List(HashSet<String>);

impl List {
    pub fn has(&self, word: &str) -> bool {
        let word = folded(word);
        !word.is_empty() && self.0.contains(&word)
    }
}

impl<'de> Deserialize<'de> for List {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let words = Vec::<String>::deserialize(from)?;
        Ok(List(words.iter().map(|word| folded(word)).collect()))
    }
}

/// A list a word already folded by [`units::fold_loosely`] is looked up in, as
/// the timer and the Step linker hold their words.
#[derive(Default)]
pub struct Loose(HashSet<String>);

impl Loose {
    pub fn has(&self, word: &str) -> bool {
        self.0.contains(word)
    }
}

impl<'de> Deserialize<'de> for Loose {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let words = Vec::<String>::deserialize(from)?;
        Ok(Loose(
            words.iter().map(|word| units::fold_loosely(word)).collect(),
        ))
    }
}

/// A list kept exactly as the file spells it.
#[derive(Default, Deserialize)]
#[serde(transparent)]
pub struct Exact(Vec<String>);

impl Exact {
    pub fn has(&self, word: &str) -> bool {
        self.0.iter().any(|entry| entry == word)
    }

    pub fn iter(&self) -> impl Iterator<Item = &str> {
        self.0.iter().map(String::as_str)
    }
}

/// Names only an accent tells from another word, each folded once with its
/// accent kept and pointing at the name as the file spells it.
#[derive(Default)]
pub struct Accented(HashMap<String, String>);

impl Accented {
    /// The name `word` is, as the file spells it. A word of plain letters
    /// alone is none of them, since each holds an accent, so it is answered
    /// without folding: the Step linker asks this of every word it compares.
    pub fn named(&self, word: &str) -> Option<&str> {
        if word.is_ascii() {
            return None;
        }
        self.0
            .get(&folded_keeping_accents(word))
            .map(String::as_str)
    }
}

impl<'de> Deserialize<'de> for Accented {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let names = Vec::<String>::deserialize(from)?;
        names
            .into_iter()
            .map(|name| {
                let folded = folded_keeping_accents(&name);
                if folded.is_ascii() {
                    return Err(serde::de::Error::custom(format!("{name} holds no accent")));
                }
                Ok((folded, name))
            })
            .collect::<Result<_, _>>()
            .map(Accented)
    }
}

/// A list of phrases, each written in a file as its words with spaces between.
#[derive(Default)]
pub struct Phrases(Vec<Vec<String>>);

impl Phrases {
    pub fn iter(&self) -> impl Iterator<Item = &[String]> {
        self.0.iter().map(Vec::as_slice)
    }
}

impl<'de> Deserialize<'de> for Phrases {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let phrases = Vec::<String>::deserialize(from)?;
        Ok(Phrases(
            phrases
                .iter()
                .map(|phrase| phrase.split_whitespace().map(folded).collect())
                .collect(),
        ))
    }
}

/// What each word for a length of time is worth.
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Durations {
    second: Loose,
    minute: Loose,
    hour: Loose,
    quarter_hour: Loose,
    /// The short spellings of the duration words above, `hr`, `min`: a full
    /// stop after one ends no sentence, so *1 hr. 15 min.* is one duration
    /// (#842).
    abbreviated: Loose,
}

/// Adding one file's words to another's.
trait Gather {
    fn gather(&mut self, from: Self);
}

impl Gather for List {
    fn gather(&mut self, from: Self) {
        self.0.extend(from.0);
    }
}

impl Gather for Loose {
    fn gather(&mut self, from: Self) {
        self.0.extend(from.0);
    }
}

impl Gather for Exact {
    fn gather(&mut self, from: Self) {
        self.0.extend(from.0);
    }
}

impl Gather for Accented {
    fn gather(&mut self, from: Self) {
        self.0.extend(from.0);
    }
}

impl Gather for Phrases {
    fn gather(&mut self, from: Self) {
        self.0.extend(from.0);
    }
}

impl Gather for Durations {
    fn gather(&mut self, from: Self) {
        self.second.gather(from.second);
        self.minute.gather(from.minute);
        self.hour.gather(from.hour);
        self.quarter_hour.gather(from.quarter_hour);
        self.abbreviated.gather(from.abbreviated);
    }
}

impl Gather for HashMap<String, Vec<String>> {
    fn gather(&mut self, from: Self) {
        for (unit, spellings) in from {
            self.entry(unit).or_default().extend(spellings);
        }
    }
}

impl Gather for HashMap<String, String> {
    fn gather(&mut self, from: Self) {
        self.extend(from);
    }
}

impl Gather for HashMap<String, f64> {
    fn gather(&mut self, from: Self) {
        self.extend(from);
    }
}

/// Every list a word file may hold. Declared once, so a list is added to the
/// struct, to the reading of a file and to gathering files together by adding
/// it here, and a list name a file misspells refuses that file.
macro_rules! word_lists {
    ($($(#[$meta:meta])* $name:ident: $kind:ty,)*) => {
        /// The words one recipe is read with: one Language's file, or several
        /// together, as [`of`] decides. See the files for the words.
        #[derive(Default, Deserialize)]
        #[serde(default, deny_unknown_fields)]
        pub struct Words {
            $($(#[$meta])* pub $name: $kind,)*
            /// Every spelling of the closed set, folded once. Built from
            /// `units`, never read from a file.
            #[serde(skip)]
            by_spelling: HashMap<String, &'static Unit>,
            /// The `elisions`, folded once, for a word that has lost its
            /// apostrophe. Never read from a file.
            #[serde(skip)]
            elisions_folded: List,
            /// The rules these words are read by.
            #[serde(skip)]
            pub grammar: Grammar,
        }

        impl Words {
            fn gather(&mut self, from: Words) {
                $(self.$name.gather(from.$name);)*
            }
        }
    };
}

word_lists! {
    /// Units outside the closed set that a recipe writes constantly: a vessel,
    /// a piece, a handful. None of them converts to anything, a *gousse* is no
    /// quantity of anything measurable, and that is fine: ADR 0016 keeps the
    /// set of Units open precisely so these are ordinary rather than
    /// exceptional.
    ///
    /// The fold strips accents but a French keyboard produces both, so one
    /// spelling covers them.
    open_units: List,

    /// What a shop sells a food in: a can, a jar, a packet. A measure straight
    /// before one is the container's size, `28oz can crushed tomatoes`, and a
    /// scaled line counts the containers (#708). The Food is what comes after
    /// the container's word, *crushed tomatoes* (#735). Every container is
    /// one of the same file's [`open_units`](Self::open_units) too, so a
    /// count of them reads it as the Unit, `1 tub ricotta` (#781): a word
    /// added here goes there as well, and a test fails until it does. Not
    /// every open Unit is a container: nobody buys a clove of a size.
    containers: List,

    /// Foods whose name opens with a word of
    /// [`containers`](Self::containers) and that come in no container:
    /// `2 lb pot roast`.
    container_foods: Phrases,

    /// Words that stand exactly where a Unit stands and are not one: they
    /// describe the thing rather than measure it. Dropped so `1 large onion`
    /// and `2 onions` point at one Food rather than two.
    ///
    /// Every form a French or Spanish size takes is listed, plurals included,
    /// because the fold strips accents but not endings: without `petits`,
    /// `2 petits poireaux` named a Food *petits poireaux* (#185).
    sizes: List,

    /// The [`sizes`](Self::sizes) French and Spanish write after the food
    /// rather than before it, `2 tomates moyennes` and `1 cebolla grande`,
    /// dropped from the end of the Food's name as the others are from its
    /// start (#185).
    ///
    /// **`entier` is not one of them.** After the food it says *whole* the way
    /// a product does: `farine de blé entier` is whole-wheat flour, and `lait
    /// entier` whole milk, neither the same thing to buy as plain flour or
    /// milk. Nor is `gros`, for the same reason: `sel gros` is coarse salt.
    /// English `whole` before the food is still dropped as a size, as it was
    /// before #185, so `whole milk` reads as *milk*; that was left alone
    /// there.
    ///
    /// Kept as its own list rather than derived from `sizes`: a new French or
    /// Spanish size goes into both.
    sizes_after: List,

    /// Words of praise for a measure, or for how full it is: `1 good pinch
    /// salt`, `1 heaping tablespoon sugar`, `1 scant cup flour`, `1 bonne
    /// poignée de basilic`. Like a size, such a word says nothing about which
    /// Food to buy, but it is dropped only where a measure makes it one
    /// (#186): straight before a Unit, and at the start of a Food that follows
    /// an amount or a Unit. Anywhere else it stays in the name, which is the
    /// choice on #186: *poulet à la bonne femme* is a dish, not a good woman's
    /// chicken.
    ///
    /// Kept apart from `sizes` for that reason, since a size is dropped from
    /// the front of any Food. Every form is listed, as for `sizes`. Words that
    /// are as often part of a name are left out: *Nice* biscuits are a
    /// biscuit.
    praise: List,

    /// The ways a recipe says how warm a food should be when it goes in. How
    /// warm the butter is says nothing about which butter to buy, so a phrase
    /// at either end of a Food's name is dropped: `100 g de beurre froid` is a
    /// Reading of *beurre* (#185).
    ///
    /// **`hot` and `glacé` are left out on purpose.** Hot sauce and a hot dog
    /// are things to buy, and the fold makes `glacé` one word with the `glace`
    /// of *sucre glace*, which is icing sugar. `chaud` is in, although
    /// *chocolat chaud* is a drink: the question answered on #185 named
    /// `chaud` among the words to drop, and an Ingredient Line far more often
    /// means warm milk than hot chocolate.
    ///
    /// A word that only says *very* goes with the temperature it strengthens,
    /// so `eau très chaude` is *eau* and not *eau très* ([`very`](Self::very)).
    ///
    /// Only temperature, and never strength: `fond de volaille corsé` and
    /// `moutarde forte` keep their names, because a strong mustard is not the
    /// mustard beside it on the shelf.
    warmth: Phrases,

    /// The article or preposition gluing an amount to what it is an amount
    /// of. A name never keeps one: `200 g de farine` is a Reading of *farine*,
    /// and a Food called *de farine* would never match the *farine* beside it.
    ///
    /// This is the whole of why the corpus's French lines read correctly here
    /// and do not in either library measured in ADR 0036.
    ///
    /// **`d` and `l` are deliberately absent.** They are glue only as `d'` and
    /// `l'`, which the reader leaves carrying their apostrophe and recognises
    /// by that apostrophe, because a bare `l` is a litre, and `1 l milk` is a
    /// real line in the corpus.
    ///
    /// Ask `reading::listed_as_glue` whether a word is one of these, never
    /// this list: [`accented_names`](Self::accented_names) fold onto three of
    /// them and are not glue (#213).
    glue: List,

    /// Words that fold onto a word of [`glue`](Self::glue) and are no such
    /// thing: French for tea, for diced pieces and for one of them. Each is
    /// glue once the fold throws its accent away, which named a tea after its
    /// colour, `1 thé vert` as *vert*, and left `200 ml de thé` naming nothing
    /// (#213).
    ///
    /// Only the accented spelling is kept. `1 the vert` is what an English
    /// article looks like, and goes on reading as *vert*. A file naming one
    /// with no accent is refused.
    accented_names: Accented,

    /// Words that open a line to say *a few* or *about*. Kamosu can do no
    /// arithmetic on *a few*, so one is never the amount; left standing it hid
    /// the Unit behind it, and `quelques feuilles de menthe` named a Food
    /// after the leaves (#181).
    ///
    /// Dropped only at the start of the line and **before** the amount is
    /// read, never as glue: `unos 200 g de harina` is Spanish for *about*
    /// 200 g, and the 200 has to reach the amount rather than the Food.
    a_few: List,

    /// The ways a line opens to say *a little*. Like [`a_few`](Self::a_few)
    /// it is no amount, and left standing its second word opened the Food:
    /// `un peu de sirop d'érable` named *peu de sirop d'érable* (#208).
    ///
    /// Only the whole phrase, and only at the start of the line. `peu de sel`
    /// and `1 little gem lettuce` read as they always have.
    a_little: Phrases,

    /// What opens the cook's aside where no comma stands before it, read as
    /// though one did.
    asides: Phrases,

    /// The ways a recipe says *as much as you like*. Such a phrase measures
    /// nothing and names nothing, so it is dropped from the front or the end
    /// of what a Reading reads (#163): `to taste sea salt` and `salt and
    /// pepper to taste` read exactly as `sea salt` and `salt and pepper` do.
    /// Inside brackets or after a comma it was already the cook's aside.
    ///
    /// Only the two ends, because in the middle a phrase can mean something
    /// else: `huile au goût de truffe` is truffle-flavoured oil, one thing to
    /// buy.
    to_taste: Phrases,

    /// Words that say how a food is prepared or bought, never what it is: a
    /// Food made of nothing else is not a Food (#163). `4 cloves, minced`
    /// measures garlic that the line never names, and a Food called *minced*
    /// would sit on the shopping list meaning nothing.
    ///
    /// Beside a food they stay part of its name, as they always have: `minced
    /// garlic` and `boneless chicken thighs` are what the cook wrote. Only a
    /// name that is **all** of these is refused, and where a comma cut such a
    /// run off from its food, as in `boneless, skinless chicken thighs`, the
    /// Food is read on past the comma instead.
    ///
    /// Every form a French or Spanish word takes is listed, because the fold
    /// strips accents but not endings. A word that is also a food is left out,
    /// whatever else it means: *fondue*, *cocido*, *confit*, *cortado* the
    /// coffee and *picada* the Catalan sauce.
    describing: List,

    /// What may join two [`describing`](Self::describing) words without
    /// naming anything itself: `peeled and chopped`.
    describing_joins: List,

    /// The elided articles a Language writes against the next word. Split off
    /// so glue can see them, and glued back wherever one survives inside a
    /// name: `un filet d'huile d'olive` keeps its *d'huile*.
    elisions: Exact,

    /// Names that open with a size or warmth word which is no size or
    /// temperature there: *petits pois* are green peas, not small *pois*, and
    /// *cold cuts* are not cold *cuts* (#185). Neither end-stripping touches
    /// the opening word of one.
    fixed_names: Phrases,

    /// The words that strengthen a [`warmth`](Self::warmth) word and mean
    /// nothing without one.
    very: List,

    /// Words that say which kind of a food, or what it is like, and are never
    /// what a cook calls the food by on its own: nobody adds *the crispy* or
    /// *the Greek*. Beside its food such a word stays part of the name, as the
    /// [`describing`](Self::describing) words do; this list only stops a
    /// Step's `uses` from linking *crispy chilli oil* to *the crispy dumpling
    /// base* (#184).
    ///
    /// Colours, textures, sweetness, fat and where a food is from, then the
    /// words that name a form or a use rather than a food (*paste*, *cubes*,
    /// *baking*, *for serving*). Every French and Spanish ending is written
    /// out, for the reason `describing` gives.
    names_nothing_alone: List,

    /// Words for a cut, a part or a form of a food, which a recipe writes
    /// beside the food and a Step leaves off: *chicken thighs* is *the
    /// chicken* by the second Step, and *hauts de cuisse de poulet* is *le
    /// poulet* (#212). Where a name's main word would be one of these, the
    /// word beside it is a main word too.
    ///
    /// A word belongs here only when what is left without it is still the
    /// same food. *Meal*, *stock*, *juice* and *zest* do not: almond meal is
    /// not almonds and lemon juice is not a lemon. A word listed here by
    /// mistake links a Step to one line too many, and a word missing from here
    /// leaves a Step linking only by the cut. The forms `names_nothing_alone`
    /// already holds (*extract*, *powder*, *paste*, *fillet*) and the measures
    /// (*cloves*, *leaves*, *gousses*) give way the same way and are not
    /// repeated.
    ///
    /// French *pâte* and Spanish *pasta* are left out on purpose. *Pâte de
    /// miso* is a form of miso, but *pâte à pizza* is no form of a pizza, and
    /// one list cannot tell them apart.
    cuts_and_parts: List,

    /// Foods whose own name is all a Step needs, though the list writes the
    /// kind of thing after it: *Parmesan cheese* is *the parmesan* (#212).
    /// Such a word is a main word of its name wherever it sits.
    named_kinds: List,

    /// Words that make a name **something made from a food** rather than the
    /// food: curry *powder* is no curry, and lemon *zest* is no lemon. A word
    /// of the title that a Step names a line by still names the dish where the
    /// line is one of these, and a Step naming the food links the food itself
    /// before something made from it, so *the garlic* is the cloves and not
    /// the powder (#439). [`cuts_and_parts`](Self::cuts_and_parts) holds the
    /// other kind, the food itself in pieces.
    ///
    /// French *pâte* and Spanish *pasta* are left out for the reason they are
    /// left out there.
    made_from: List,

    /// Words a recipe calls something it makes itself: *the sauce* is the one
    /// in the pan, not the soy sauce in the list. French *pâte* and Spanish
    /// *masa* are left out, since *la pâte* is as often the *pâte brisée* the
    /// list buys. Such a word never names a line on its own, though a line's
    /// whole name still does, and a food named just before it is describing
    /// it: *the tomato-spice mixture* adds no tomato (#439).
    made_here: List,

    /// The words after which an English name says what the food is for, or
    /// gives an example of it, and no longer names it: *oil for frying*, *dry
    /// sherry such as Amontillado*, *a neutral oil like canola*. Kept to these
    /// three: *to* sits inside *ready to wok udon noodles*, and *in* and *on*
    /// inside *bone-in* and *skin-on*, all before the food they describe.
    name_tails: List,

    /// The words that join the two ends of a range written out, in each
    /// Language: `2 to 3`, `2 ou 3`, `2 o 3`, and `2 a 3`, which the fold
    /// makes French `2 à 3` too. `or`, `ou`, `o` and
    /// `u` are [`choices`](Self::choices) as well: between two numbers they
    /// join a range, and anywhere else they offer a choice, `u` only before an
    /// *o* sound.
    amount_ranges: List,

    /// The words that say a figure is only about right, `about` and `approx.`,
    /// which may open a bracketed measure that restates a line's amount,
    /// `(about 1½ cups)`. A scaled line leaves such a measure out (#680).
    approximately: List,

    /// The word that offers the cook a choice.
    choices: List,

    /// The words that join a second measure adding to the first, `1 cup
    /// **plus** 2 tablespoons`. `+` joins them in every Language, and so does
    /// nothing at all between two Units of one system, the larger first, `1
    /// lb 8 oz`. A scaled line scales the whole, and the second measure is no
    /// part of the Food (#840).
    measure_adds: List,

    /// The words that count a whole recipe, `1 recipe pie crust` or `2
    /// batches dough`, so a line linked to that recipe unfolds it whole per
    /// count, whatever Yield it makes (#840). Each is one of the same file's
    /// [`open_units`](Self::open_units) too.
    whole_recipes: List,

    /// The [`choices`](Self::choices) words that offer a choice between two
    /// foods only before an *o* sound: Spanish writes *u* for *o* there,
    /// *albahaca u orégano* (#725). A timer's joining words
    /// follow the same rule, *7 u 8 minutos* (#744).
    choices_before_o: List,

    /// The words after a French `c.` that say it is a *cuillère* and not the
    /// cup of an American card (#326): `à`, a spoon's name written without
    /// it, `c. soupe`, or the `de` of a spoon left unnamed, `1 c. de sel`. A
    /// cup in French is a `tasse`, so no French line is a lone `c` of
    /// something.
    spoon_after_c: List,

    /// The words that end what an amount in a Step is an amount of: *1 cup of
    /// water **to** the flour* is water, and without this the words would run
    /// on to the flour and weigh the water by its Cup Weight. Prepositions and
    /// conjunctions; `or` is not one, because *homemade or store-bought
    /// marinara sauce* is one Food.
    food_ends: List,

    /// The words, beside those that only join, that no Food's name of more
    /// than six words holds: they open an aside with no comma before it, as in
    /// *all-purpose flour plus more as needed* (#700). *Without* is not one,
    /// in any Language: it sits inside names, as in *sans gluten*.
    not_in_a_long_name: List,

    /// What a degree is called, between a number and its `C` or `F`.
    degrees: Exact,

    /// The words that tie a temperature to a thermometer rather than an
    /// oven's dial anywhere in its clause (#842): the thermometer itself, a
    /// sugar syrup's stage, frying, and a joint's inside. One of
    /// [`oven_ties`](Self::oven_ties) in the same clause wins. See
    /// `units::temperatures::read_on`.
    thermometer_ties: Loose,

    /// The words that tie a temperature to an oven's dial anywhere in its
    /// clause, which keeps the ladder whatever else the clause says: *oven*,
    /// *bake*, *roast*, *preheat* (#842).
    oven_ties: Loose,

    /// The word before a tie that undoes it (#842): an *air fryer* has a dial
    /// and a *Dutch oven* is a pot.
    ties_undone_by: Loose,

    /// What is heated to a temperature on a thermometer, oil, sugar or syrup,
    /// which ties it there only when named right before it, at most two
    /// words before one of [`heated_to`](Self::heated_to): *heat the oil to
    /// 180 °C* (#842). Anywhere else it is an ingredient, *tossed in olive
    /// oil at 200 °C*.
    heated_to_it: Loose,

    /// The word straight before a temperature that something is heated to:
    /// *to*, *à*, *tot* (#842).
    heated_to: Loose,

    /// The word that adds a duration's smaller unit to it, *1 hour **and** 15
    /// minutes* (#842). It counts only where the smaller unit is named after
    /// the number.
    timer_adds: Loose,

    /// The words that make a duration after a comma or one of
    /// [`timer_adds`](Self::timer_adds) a moment rather than more of the
    /// length before it: *simmer 2 hours, 30 minutes **before** the end*
    /// (#842).
    timer_moments: Loose,

    /// The words that join the two ends of a timer's range, beside a dash and
    /// a slash. `a` is here for the Spanish *de 5 a 7 minutos* and takes the
    /// French *à* with it, since the fold drops the accent. The Spanish *u*
    /// joins only before an *o* sound
    /// ([`choices_before_o`](Self::choices_before_o)), here and in
    /// [`timer_joins`](Self::timer_joins).
    timer_ranges: Loose,

    /// The one word a cook is allowed to slip between the number and its unit:
    /// *cook for 3 more minutes*. Four real Steps in the export do it, all of
    /// them with `more`, and none of them with two words; the rest of this
    /// list is that one habit written in the other Languages rather than a
    /// guess at what else might appear.
    timer_more: Loose,

    /// The words that open a clause about a wait already over, when what
    /// follows says so (#698): *after*, *once*, *when*. See
    /// `units::durations::waited_already`.
    past_wait_opens: Loose,

    /// The words that say a wait is done, anywhere after one of
    /// [`past_wait_opens`](Self::past_wait_opens): *once it **has** rested
    /// for 2 hours*.
    past_wait_done: Loose,

    /// The word that joins a wait named as a thing to its number, right
    /// before it: *after the total fermentation time **of** 90 minutes*.
    past_wait_of: Loose,

    /// The names of a wait as a thing, right before
    /// [`past_wait_of`](Self::past_wait_of): *time*, *rest*, *rise*. *After a
    /// total of 10 minutes* names none and keeps its timer.
    past_wait_names: Loose,

    /// The half a cook says rather than writes as a number: *2 heures et
    /// demie*, *2 minutos y medio*. A phrase counts only directly against its
    /// duration: after the unit word (*2 minutes and a half*) or between the
    /// number and it (*2 and a half minutes*). The set was settled in #157;
    /// *trois quarts d'heure* and the other spelled-out fractions are not in
    /// it.
    spoken_half: Phrases,

    /// The quarter a cook says, *1 hour and a quarter*, as for
    /// [`spoken_half`](Self::spoken_half).
    spoken_quarter: Phrases,

    /// The words that may follow a duration's trailing number without taking
    /// it for their own: *2 minutes 30 **de** chaque côté*, *2 min 30 **per**
    /// side*.
    ///
    /// Any other word claims the number: *2 minutes 30 **g** de beurre* is two
    /// minutes and a weight, *stir 2 minutes 3 **times*** two minutes and a
    /// count. A list of the short words that join a sentence is closed and can
    /// be written down; a list of every noun a number might count is not, so
    /// this names the first and treats everything else as the second. Missing
    /// a word here costs a timer that stops at the whole minutes, which is
    /// what every Step offered before #157.
    ///
    /// `d` and `jusqu` are what is left of *d'un* and *jusqu'à* once the
    /// apostrophe splits them.
    timer_joins: Loose,

    /// The words for a half that stand against a duration word with no number:
    /// *une demi-heure*, *media hora*, *medio minuto*. English puts an article
    /// between, which [`half_with_article`](Self::half_with_article) holds.
    half_words: Loose,

    /// A half with an article between it and the duration word: *half an
    /// hour*.
    half_with_article: Phrases,

    /// A half joined to the duration word by a hyphen: *une demi-heure*.
    half_hyphened: Phrases,

    /// The word for *one* that stands against a duration word in place of a
    /// digit: Dutch *een kwartier*.
    timer_one: Loose,

    /// The word for *one and a half* that stands against a duration word:
    /// Dutch *anderhalf uur*.
    timer_one_and_a_half: Loose,

    /// The words that open a clause describing how things should look, never
    /// what goes in: *until*, *jusqu'à* (folded to two words, the first
    /// `jusqu`), and *hasta*. *Till* is English's short *until*.
    ///
    /// French and Spanish also write these for *up to* before an amount, as in
    /// *ajoutez jusqu'à 100 ml d'eau*, where the water does go in. So a number
    /// straight after one, past an `a`, opens no such clause.
    step_until: Loose,

    /// The words that open a clause saying when to do the next thing, which
    /// holds nothing going in either: *when the rice and chicken are ready,
    /// remove the chicken* (#439). It ends where a
    /// [`step_until`](Self::step_until) clause does. One before a word ending
    /// in *-ing* opens none, since *whisk while adding the oil* adds the oil.
    /// French *lorsqu'* is folded to `lorsqu`.
    step_when: Loose,

    /// The words before which a food is what something is for, not what goes
    /// in: *reserving 1 tablespoon for the rice* (#439). French *pour* is also
    /// English *pour*, so `step_uses.rs` counts it only on a Branch written in
    /// French.
    step_for: Loose,

    /// The words for a stock, which a food named beside it describes: *chicken
    /// stock*, *bouillon de poulet*, *caldo de pollo* (#439).
    step_stocks: Loose,

    /// The words for what a food leaves in the pan, which holds none of the
    /// food named before it: *cook the onions in the beef fat* adds no beef
    /// (#704).
    step_left_in_the_pan: Loose,

    /// The words that tell one kind of a food from another, its colour or
    /// its taste: *a sweet wine* is no *red wine* (#704). Never a warmth or
    /// a cut, since *the hot stock* is the chicken stock and *the chopped
    /// onions* the sliced ones.
    step_kinds: Loose,

    /// What joins a French or Spanish thing to the food that describes it, as
    /// *de* does in *le mélange de tomates*.
    step_of: Loose,

    /// What follows a section's heading, or comes before it, where a Step
    /// names the section whole: *all the spice blend ingredients* (#439).
    /// Folded, so French *ingrédients* is here too.
    step_ingredients: Loose,

    /// The articles that may stand between
    /// [`step_for`](Self::step_for) and its food.
    step_articles: Loose,

    /// The words that end a [`step_until`](Self::step_until) clause where no
    /// mark does, since what follows is the next thing to do: *whisk until
    /// pale then fold in the flour* (#294). Spanish *después* is left out,
    /// since *después de* is *after*.
    step_then: Loose,

    /// The things a cook does that end a [`step_until`](Self::step_until)
    /// clause after *and*, *et* or *y*: *cook until soft and add the garlic*.
    /// *And* alone does not, since it joins two foods inside the condition as
    /// often, as in *until the butter and sugar are pale*, and nor does a word
    /// as often a noun, as *top* is in *until the bottom and top are crisp*
    /// (#294).
    step_next_actions: Loose,

    /// What joins the condition to one of the
    /// [`step_next_actions`](Self::step_next_actions).
    step_and: Loose,

    /// The words that join one more food, or one more verb, to what came
    /// before, or say it is all of the food, and are no verb themselves:
    /// *fry the onions and also the garlic* and *fry the onions, with the
    /// garlic* fry the garlic (#780).
    step_also: Loose,

    /// The words that take a food out of what a later cooking word in the
    /// same sentence cooks: *chop the parsley and set aside, then simmer*
    /// leaves the parsley to go in later (#780). Never a word with another
    /// sense there, as French *côté* in *côté peau* or Spanish *aparte* in
    /// *una sartén aparte*.
    step_set_aside: Loose,

    /// The words that leave a food out, as *until* does: *all the baked
    /// ingredients, besides the thyme* adds no thyme (#697).
    step_except: Loose,

    /// The word for an amount beyond the one written, as in *serve with more
    /// chili oil*: a line an earlier Step already used, named after it, is
    /// not going in again (#697).
    step_more: Loose,

    /// The words of a Step that cooks what it uses: a line it used is the
    /// cooked thing from then on, so *combine the noodles* after *boil
    /// noodles* lists no noodles again (#704). Never a word that only cuts or
    /// mixes, since *add the garlic* after *mince the garlic* adds it.
    step_cooks: Loose,

    /// The words that cook with a [`step_cooks`](Self::step_cooks) word
    /// straight after them: *faites revenir les oignons* (#733).
    step_make: Loose,

    /// The [`step_cooks`](Self::step_cooks) words that soften, which cook
    /// nothing where they soften one of the
    /// [`step_softened_foods`](Self::step_softened_foods) (#733). A word here
    /// is in both lists.
    step_softens: Loose,

    /// The foods a softening leaves still to cook or go in: *soften the
    /// butter* makes no finished part, as *melt the butter* makes none, and
    /// *attendrir la viande* only beats it (#733).
    step_softened_foods: Loose,

    /// The [`step_cooks`](Self::step_cooks) words that also name salting a
    /// food to draw its water out, which cooks nothing where only
    /// [`step_salt`](Self::step_salt) stands beside the food: *sweat the
    /// aubergines with the salt*, where *sweat the onions in the oil* cooks
    /// them (#750). A word here is in both lists.
    step_sweats: Loose,

    /// The words for salt, beside which a
    /// [`step_sweats`](Self::step_sweats) word cooks nothing (#750).
    step_salt: Loose,

    /// The words that put back what an earlier Step took out, anywhere in
    /// the sentence: *put the meat, speck and onions back* adds none of the
    /// three again (#704).
    step_back: Loose,

    /// The words for a part of a line's amount, before its food in a clause:
    /// *the green portion of scallions*, *the rest of the butter*. A line an
    /// earlier Step used, named after one, is going in again (#704).
    step_portions: Loose,

    /// The [`step_portions`](Self::step_portions) words for all that is left,
    /// which before *the vegetables* means the lines no earlier Step used
    /// rather than more of each: *the rest of the vegetables* (#706). Before
    /// one food they are what is left of that line: *the remaining sugar*
    /// (#845).
    step_rest: Loose,

    /// The [`step_rest`](Self::step_rest) words that follow the food they are
    /// of, *le sucre restant*. Never a word that is also a verb or *again*
    /// there: *si le riz reste*, *otra vez* (#845).
    step_rest_after: Loose,

    /// The words for a share of a line's amount wherever *of* follows: *a
    /// third of the sugar* (#845). *Quarter the lemons* is no share.
    step_fractions: Loose,

    /// The [`step_portions`](Self::step_portions) words an article may follow
    /// with no *of*: *half the sugar*, never *drizzle the oil* (#845).
    step_half: Loose,

    /// The words that end an Ingredient Line whose amount goes in at more
    /// than one Step: *1 cup sugar, divided* (#845).
    line_divided: Loose,

    /// The words of a name that make it something else than the food a
    /// [`step_other_names`](Self::step_other_names) word stands for: *onion
    /// powder* and *celery seeds* are no vegetables (#706).
    step_other_forms: Loose,

    /// The words that make an amount in a Step one piece's share, *divide
    /// into four pieces, **each** weighing about 280g*: more pizzas are more
    /// pieces of the same weight, so the amount converts and never scales
    /// (#698). Read before the amount in its clause, or straight after it,
    /// *280g each*.
    step_each: Loose,

    /// What after a [`step_each`](Self::step_each) word makes it a time
    /// rather than a piece: *add 120 ml each **time***, *cada **vez***.
    step_each_time: Loose,

    /// The words before a [`step_each`](Self::step_each) word after a Step's
    /// amount that give the amount to each piece: *2 tbsp dough **for** each
    /// cookie*, *1 c. à s. de pâte **dans** chaque moule* (#841). After any
    /// other, *beat well after each addition*, the amount still scales.
    step_each_given: Loose,

    /// The words that make an amount in a Step one piece's share as
    /// [`step_each`](Self::step_each) does, *¼ cup batter **per** pancake*,
    /// read after the amount in its clause (#841). Each is also a word for
    /// *by* or *through*, so it is a share only when what follows it is no
    /// number, *por 10 minutos*, and none of [`step_per_not`](Self::step_per_not).
    step_per: Loose,

    /// What after a [`step_per`](Self::step_per) word makes it something
    /// else than a share: an article, *par **de** l'huile*, *por **el**
    /// tamiz*, a word saying how or where, *por **encima***, or the
    /// portions a food goes in by, *par **petites** quantités*, *por
    /// **tandas***, *por **cucharadas***.
    step_per_not: Loose,

    /// What a Step may call a food by that its name never holds, each with
    /// the names it stands for: *the mince* is the *ground pork* (#697). Beside
    /// a stock in a choice, a food named here is what the stock is of (#725).
    /// Folded as [`List`] folds.
    step_other_names: HashMap<String, Vec<String>>,

    /// The heading a recipe puts over its list of ingredients. It is a Section
    /// like [`paste_sections`](Self::paste_sections), and above it a page says
    /// what it likes, none of which is an Ingredient Line (#301).
    paste_ingredients: Exact,

    /// A line that is exactly one of these, or of
    /// [`paste_ingredients`](Self::paste_ingredients), is a Section, colon or
    /// none. The words a recipe page puts over its two lists: `Préparation`
    /// has no colon, and was read as a step.
    paste_sections: Exact,

    /// A block under one of these is about the recipe rather than in it, and
    /// goes to its `note`.
    paste_notes: Exact,

    /// The first words of a line saying how many a recipe feeds, how long it
    /// takes, how hard it is or who wrote it, with or without a colon after:
    /// never its name, however short.
    paste_not_a_name: Exact,

    /// A food's name of two letters, which a Step may name a line by though
    /// nothing else that short does: Dutch *ui* and *ei*.
    short_foods: List,

    /// The Dutch words a Step may name a compound by, its main word: *bloem*
    /// for *tarwebloem* ([`crate::dutch::is_main_word_of`]).
    compound_heads: List,

    /// Dutch words that end in another food and are no kind of it: an
    /// *aardappel* is no *appel* ([`crate::dutch`]).
    not_compounds: List,

    /// The plurals no rule reaches, folded, each with its singular: Dutch
    /// *eieren*, *ei*, read by [`crate::dutch`], and English *leaves*, *leaf*,
    /// read where a scaled line counts anew (#680). Both also word a Yield's
    /// noun for one and for many, `units::yield_nouns` (#705).
    irregular: HashMap<String, String>,

    /// Each Unit of the closed set's spellings, by the Unit's id. Written the
    /// way a person reads them, since [`units::fold`] is applied to both these
    /// and the cook's word, so punctuation and capitals need no thought.
    ///
    /// Accented and unaccented forms ARE both listed, rather than being folded
    /// together: elsewhere in Kamosu accents are meaning (a Food Match will
    /// not equate *maïs* with *mais*), and a unit table that quietly stripped
    /// them would be the one place that rule did not hold. Listing `cuillere a
    /// cafe` beside `cuillère à café` says the same forgiveness out loud.
    units: HashMap<String, Vec<String>>,

    /// What one cup of a staple weighs, about, in grams, by its name in this
    /// Language: see [`units::shipped_cup_weight`].
    cup_weights: HashMap<String, f64>,

    /// What each number a cook writes as a word is worth: *deux oeufs*, *two
    /// eggs*, *een halve ui* (#839). Only what opens an Ingredient Line's
    /// amount is read, so *Pastis 51* and *the five of them* are no concern.
    /// Each word for a half is worth 0.5, and *un demi*, a one before it, is
    /// still a half. *Un*, *une* and *een* are articles too, and an amount
    /// first: *une gousse d'ail* is one clove.
    ///
    /// A word is compared with its accents kept, so French *très* is no
    /// Spanish *tres*. English, French and Spanish read one another's words,
    /// so Spanish *once* is left out: it is English for *after*.
    number_words: HashMap<String, f64>,

    /// The parts a cook takes from a food and writes before it, with no
    /// amount of their own: the *juice* of `Juice of 1 lemon` (#839). A line
    /// opening with these, joined, then a word that joins them to an amount,
    /// measures the food after it: one lemon.
    taken_from: List,

    /// What each word for a length of time is worth. The bare `h` is here
    /// although the real 86-recipe export contains not one: `1 h 30` is the
    /// ordinary French spelling and its absence from 579 real Steps is a fact
    /// about those recipes rather than about French. What is *not* here is a
    /// bare `m` or `s`: a metre and a gram's neighbour are too close, and a
    /// duration nobody offers is cheaper than a timer offered on `500 g`. The
    /// one place a bare `s` is read is right after minutes, `2 min 30 s`,
    /// where it cannot be anything else.
    durations: Durations,
}

/// Which rules a set of words is read by. The rules each Language keeps in code
/// and the rest of the program asks through this, so that adding a Language is
/// one more arm wherever it reads otherwise.
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub enum Grammar {
    /// English, French and Spanish, and anything of no known Language.
    #[default]
    Together,
    Dutch,
}

impl Words {
    /// One or more files read as one set of words.
    fn gathered(grammar: Grammar, files: &[(&str, &str)]) -> Words {
        let mut words = Words::default();
        for (name, text) in files {
            let file: Words = toml::from_str(text)
                .unwrap_or_else(|fault| panic!("the word file {name} does not read: {fault}"));
            words.gather(file);
        }
        words.by_spelling = spellings_of(&words.units);
        words.elisions_folded = List(words.elisions.iter().map(folded).collect());
        words.grammar = grammar;
        words
    }

    /// The Unit a written word names, or nothing, which is not an error. A
    /// word outside the closed set is no less real a Unit; it simply never
    /// converts.
    pub fn unit(&self, word: &str) -> Option<&'static Unit> {
        if let Some(letter) = units::lone_spoon(word).filter(|_| !self.is_dutch()) {
            let id = if letter == "t" {
                "teaspoon"
            } else {
                "tablespoon"
            };
            return Some(units::unit_by_id(id));
        }
        let folded = units::fold(word);
        if folded.is_empty() {
            return None;
        }
        self.by_spelling.get(&folded).copied()
    }

    /// Whether a word is one of [`elisions`](Self::elisions), its apostrophe
    /// there or lost.
    pub fn is_elision(&self, word: &str) -> bool {
        self.elisions_folded.has(word)
    }

    /// Whether these are the Dutch words, and read by Dutch grammar.
    pub fn is_dutch(&self) -> bool {
        self.grammar == Grammar::Dutch
    }

    /// Whether this duration word is a shortened one, `hr` or `min`, which a
    /// full stop may follow inside one duration (#842).
    pub fn abbreviated_duration(&self, word: &str) -> bool {
        self.durations.abbreviated.has(word)
    }

    /// What one of this duration word is worth in seconds, or nothing where
    /// the word names no duration.
    pub fn seconds_each(&self, word: &str) -> Option<i64> {
        let durations = &self.durations;
        if durations.second.has(word) {
            Some(1)
        } else if durations.minute.has(word) {
            Some(60)
        } else if durations.quarter_hour.has(word) {
            Some(900)
        } else if durations.hour.has(word) {
            Some(3600)
        } else {
            None
        }
    }
}

/// Every spelling in one set of files, folded once, pointing at its Unit.
///
/// Built rather than searched so that the files can be written the way a
/// person reads them, accented, punctuated, in several languages, while every
/// lookup still compares fold against fold. A spelling across two Units would
/// be a table Kamosu could not answer consistently, so it stops the program at
/// the first use rather than being left to shadow silently, and a test uses
/// every set of files.
fn spellings_of(spelled: &HashMap<String, Vec<String>>) -> HashMap<String, &'static Unit> {
    let mut index: HashMap<String, &'static Unit> = HashMap::new();
    for (id, spellings) in spelled {
        let unit = UNITS
            .iter()
            .find(|unit| unit.id == id)
            .unwrap_or_else(|| panic!("a word file spells a Unit Kamosu has not: {id:?}"));
        for spelling in spellings {
            let folded = units::fold(spelling);
            assert!(
                !folded.is_empty(),
                "a Unit spelling folds away to nothing: {spelling:?}"
            );
            if let Some(taken) = index.insert(folded.clone(), unit)
                && taken.id != unit.id
            {
                panic!(
                    "the spelling {folded:?} names two Units: {} and {}",
                    taken.id, unit.id
                );
            }
        }
    }
    index
}

const EVERY: (&str, &str) = ("every.toml", include_str!("words/every.toml"));
const EN: (&str, &str) = ("en.toml", include_str!("words/en.toml"));
const FR: (&str, &str) = ("fr.toml", include_str!("words/fr.toml"));
const ES: (&str, &str) = ("es.toml", include_str!("words/es.toml"));
const NL: (&str, &str) = ("nl.toml", include_str!("words/nl.toml"));

/// English, French and Spanish read as one.
static TOGETHER: LazyLock<Words> =
    LazyLock::new(|| Words::gathered(Grammar::Together, &[EVERY, EN, FR, ES]));

/// Dutch, which several of the others' everyday words would misread: `el` is a
/// tablespoon here and a Spanish article there, `of` is *or* here and English
/// filler there, and `en` is *and* here and French for *in* there.
static DUTCH: LazyLock<Words> = LazyLock::new(|| Words::gathered(Grammar::Dutch, &[EVERY, NL]));

/// **The words a recipe in this Language is read with.** The one place that
/// says which files read which recipe (ADR 0057). `language` is a Branch's, or
/// [`UNKNOWN`] where a caller knows none.
pub fn of(language: &str) -> &'static Words {
    match language {
        "nl" => &DUTCH,
        _ => &TOGETHER,
    }
}

/// The words of a caller that knows no Language.
pub fn unknown() -> &'static Words {
    of(UNKNOWN)
}

/// The shipped staples of every word file, folded once, with what a cup of each
/// weighs. A Food is known by its names in any Language, whichever recipe asks.
pub static CUP_WEIGHTS: LazyLock<HashMap<String, f64>> = LazyLock::new(|| {
    TOGETHER
        .cup_weights
        .iter()
        .chain(&DUTCH.cup_weights)
        .map(|(staple, grams)| (units::fold(staple), *grams))
        .collect()
});

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_word_file_reads() {
        assert!(of("en").unit("g").is_some());
        assert!(of("nl").unit("g").is_some());
        assert!(!CUP_WEIGHTS.is_empty());
    }

    /// Containers that are no Unit a count measures, each with why. None yet:
    /// a word goes here only on purpose (#781).
    const CONTAINERS_COUNTED_BY_NOTHING: &[&str] = &[];

    /// A count of containers is read with the container as its Unit, `1 tub
    /// ricotta`, so every container a file lists is one of its open Units too
    /// (#781). The check is per file: a word another Language happens to list
    /// does not cover a Dutch recipe, which is read with its own file alone.
    #[test]
    fn every_container_is_an_open_unit_of_its_own_file() {
        for (file, text) in [EN, FR, ES, NL] {
            let words: Words = toml::from_str(text).expect(file);
            let mut missing: Vec<&String> = words
                .containers
                .0
                .iter()
                .filter(|word| !words.open_units.has(word))
                .filter(|word| !CONTAINERS_COUNTED_BY_NOTHING.contains(&word.as_str()))
                .collect();
            missing.sort();
            assert!(
                missing.is_empty(),
                "{file} lists containers that are no open Unit: {missing:?}"
            );
        }
    }

    /// A line counted in whole recipes reads the word as its Unit, `1 recipe
    /// pie crust`, so every such word is one of its file's open Units (#840).
    #[test]
    fn every_whole_recipe_word_is_an_open_unit_of_its_own_file() {
        for (file, text) in [EN, FR, ES, NL] {
            let words: Words = toml::from_str(text).expect(file);
            let missing: Vec<&String> = words
                .whole_recipes
                .0
                .iter()
                .filter(|word| !words.open_units.has(word))
                .collect();
            assert!(
                missing.is_empty(),
                "{file} lists whole-recipe words that are no open Unit: {missing:?}"
            );
        }
    }

    /// Open Units written in one form only, each with why: nothing else of
    /// its words is the same word, so no key of its own can fail to add.
    const UNITS_OF_ONE_FORM: &[&str] = &[
        // A length, never a plural.
        "cm",
        // The same for one and for many.
        "noix",
        "tetrabrik",
        "handvol",
        "handjevol",
        "pond",
        "ons",
        "mespunt",
        // Dutch small ones listed without their plural.
        "kuipje",
        "glaasje",
        // A *snee* is a *snede* shortened, whose plural is *sneden*.
        "snee",
        // Dutch Units listed without their plural, which would meet them:
        // *klonten*, *scheppen* and *snuffen* each stem to the singular.
        "klont",
        "schep",
        "snuf",
    ];

    /// **Every singular and plural of an open Unit adds up on the Shopping
    /// List** (#843): each open Unit's key is shared by another word of the
    /// same words, its other number, unless it is written in one form only.
    /// A key standing alone is a singular whose plural folds elsewhere, as
    /// `gousse` and `gousses`, or `fles` and `flessen`, once did. English,
    /// French and Spanish are one set of words (ADR 0057), Dutch another.
    #[test]
    fn every_open_unit_adds_up_with_its_other_number() {
        for language in ["en", "nl"] {
            let words = of(language);
            let keyed: Vec<(&String, String)> = words
                .open_units
                .0
                .iter()
                // The list holds its words folded loosely, accents off, so
                // the keys are compared the same way: `cartón` is listed as
                // `carton`. The accented pairs are in `src/shopping.rs`.
                .map(|word| {
                    let key = crate::shopping::unit_key_in(word, language);
                    (word, units::fold_loosely(&key))
                })
                .collect();
            let mut alone: Vec<String> = keyed
                .iter()
                .filter(|(word, key)| {
                    !keyed
                        .iter()
                        .any(|(other, same)| other != word && same == key)
                })
                .filter(|(word, _)| !UNITS_OF_ONE_FORM.contains(&word.as_str()))
                .map(|(word, key)| format!("{word} → {key}"))
                .collect();
            alone.sort();
            assert!(
                alone.is_empty(),
                "{language}: these open Units add up with no other: {alone:?}"
            );
        }
    }

    #[test]
    fn a_list_a_file_misspells_refuses_the_file() {
        assert!(toml::from_str::<Words>("sizez = [\"large\"]").is_err());
    }

    /// A name with no accent would never be found: a word of plain letters is
    /// answered without looking (#890).
    #[test]
    fn an_accented_name_without_its_accent_refuses_the_file() {
        assert!(toml::from_str::<Words>("accented_names = [\"the\"]").is_err());
        assert!(toml::from_str::<Words>("accented_names = [\"th\u{e9}\"]").is_ok());
    }
}

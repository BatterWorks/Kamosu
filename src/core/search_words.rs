//! The words of a search, and whether a line of a recipe holds one (#851).
//!
//! `ui/src/lib/search-words.ts` is the same rule for the phone's offline
//! search. Change the two together.

use super::folded_for_search;

/// One text folded for a search: [`folded_for_search`], with what a keyboard
/// writes two ways written one way. *œ* is *oe*, *æ* is *ae*, every apostrophe
/// is `'`, and a quotation mark is a space.
///
/// A hyphen is a space in one form and nothing in the other, so *T-bone*
/// answers to *t bone* and to *tbone*.
///
/// It is kept out of [`folded_for_search`] because that one also orders the
/// shelf and reads a Step's ingredients, where none of this was asked for.
pub(super) struct Folded {
    spaced: String,
    joined: String,
}

impl Folded {
    pub(super) fn of(text: &str) -> Folded {
        let text = folded_for_search(text);
        let mut spaced = String::with_capacity(text.len());
        for c in text.chars() {
            match c {
                'œ' => spaced.push_str("oe"),
                'æ' => spaced.push_str("ae"),
                '’' | '‘' | 'ʼ' => spaced.push('\''),
                c if is_quote(c) => spaced.push(' '),
                c => spaced.push(c),
            }
        }
        if !spaced.contains(is_hyphen) {
            return Folded {
                joined: spaced.clone(),
                spaced,
            };
        }
        Folded {
            joined: spaced.replace(is_hyphen, ""),
            spaced: spaced.replace(is_hyphen, " "),
        }
    }

    /// Whether this text holds the word, with its hyphens read either way.
    pub(super) fn holds(&self, word: &Folded) -> bool {
        self.spaced.contains(&word.spaced) || self.joined.contains(&word.joined)
    }
}

/// The words somebody searched for. Their order, the spaces between them,
/// quotation marks, and punctuation at either end of one are no part of them.
pub(super) struct SearchWords(Vec<Folded>);

impl SearchWords {
    pub(super) fn of(query: &str) -> SearchWords {
        SearchWords(
            query
                .split(|c: char| c.is_whitespace() || is_quote(c))
                .map(Folded::of)
                .map(|word| Folded {
                    spaced: word.spaced.trim_matches(is_edge).to_string(),
                    joined: word.joined.trim_matches(is_edge).to_string(),
                })
                .filter(|word| !word.joined.is_empty())
                .collect(),
        )
    }

    pub(super) fn all(&self) -> &[Folded] {
        &self.0
    }

    /// Whether a title is these words in this order and nothing else.
    pub(super) fn are_exactly(&self, title: &str) -> bool {
        let title = SearchWords::of(title);
        let written = |words: &SearchWords, form: fn(&Folded) -> &str| {
            words.0.iter().map(form).collect::<Vec<_>>().join(" ")
        };
        written(self, |word| &word.spaced) == written(&title, |word| &word.spaced)
            || written(self, |word| &word.joined) == written(&title, |word| &word.joined)
    }
}

fn is_quote(c: char) -> bool {
    matches!(c, '"' | '“' | '”' | '„' | '‚' | '«' | '»' | '‹' | '›')
}

/// The hyphen on a keyboard, the two Unicode adds, and the soft one a web page
/// leaves inside a word.
fn is_hyphen(c: char) -> bool {
    matches!(c, '-' | '\u{2010}' | '\u{2011}' | '\u{ad}')
}

/// What is no part of a word at its start or its end.
fn is_edge(c: char) -> bool {
    matches!(
        c,
        ' ' | '\'' | ',' | '.' | ';' | ':' | '!' | '?' | '(' | ')'
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finds(query: &str, line: &str) -> bool {
        let words = SearchWords::of(query);
        let line = Folded::of(line);
        !words.all().is_empty() && words.all().iter().all(|word| line.holds(word))
    }

    #[test]
    fn a_ligature_and_its_two_letters_are_one_spelling() {
        assert!(finds("boeuf", "Bœuf bourguignon"));
        assert!(finds("BŒUF", "Boeuf bourguignon"));
        assert!(finds("oeufs", "3 ŒUFS"));
        assert!(finds("aebleskiver", "Æbleskiver"));
        assert!(finds("æbleskiver", "Aebleskiver"));
        assert!(!finds("buf", "Bœuf"));
    }

    #[test]
    fn case_is_folded_whole_a_character_that_opens_into_two_included() {
        assert!(finds("filet", "ﬁlet mignon"));
        assert!(finds("strasse", "Straße"));
        assert!(finds("ΜΟΥΣΑΚΑΣ", "Μουσακάς"));
    }

    #[test]
    fn every_apostrophe_is_one() {
        for typed in ["za'atar", "za’atar", "za‘atar", "zaʼatar"] {
            for written in ["Za'atar", "Za’atar", "Za‘atar", "Zaʼatar"] {
                assert!(finds(typed, written), "{typed} finds {written}");
            }
        }
    }

    #[test]
    fn a_hyphen_is_a_space_or_nothing() {
        for typed in ["t-bone", "t bone", "tbone", "t\u{2011}bone"] {
            assert!(finds(typed, "T-bone steak"), "{typed}");
        }
        for written in ["T bone", "Tbone", "T\u{2010}bone", "T\u{ad}bone"] {
            assert!(finds("t-bone", written), "{written}");
        }
    }

    #[test]
    fn words_match_in_any_order_whatever_stands_between_them() {
        assert!(finds("dough pizza", "Pizza dough"));
        assert!(finds("pizza  dough", "Pizza dough"));
        assert!(finds("\"dough\" “pizza”", "Pizza dough"));
        assert!(finds("« dough pizza »", "Pizza dough"));
        assert!(finds("‹dough› ‚pizza‘", "Pizza dough"));
        assert!(finds("'dough pizza'", "Pizza dough"));
        assert!(finds("dough, pizza", "Pizza dough"));
        assert!(!finds("dough pasta", "Pizza dough"));
    }

    #[test]
    fn a_query_holding_no_word_finds_nothing() {
        for typed in ["\"", "-", "' '", "« »"] {
            assert!(SearchWords::of(typed).all().is_empty(), "{typed}");
        }
    }

    #[test]
    fn an_exact_title_is_the_same_words_in_the_same_order() {
        let exact = |query: &str, title: &str| SearchWords::of(query).are_exactly(title);
        assert!(exact("\"pizza  dough\"", "Pizza Dough"));
        assert!(exact("tbone steak", "T-bone Steak"));
        assert!(exact("t bone steak", "T-bone Steak"));
        assert!(exact("boeuf", "Bœuf"));
        assert!(!exact("dough pizza", "Pizza Dough"));
        assert!(!exact("pizza", "Pizza Dough"));
    }
}

//! The SQLite file under `/data` — the truth (ADR 0003). WAL mode is a
//! requirement, not a detail: a second process (the recovery command) opens the
//! same file while the server runs.
//!
//! The schema moves forward only (ADR 0030): each change is one numbered
//! [`Migration`], applied in order at startup behind a **Snapshot** of the
//! database taken just before. There is no down-migration and no tool for one —
//! going back is putting the Snapshot file back and running the old image.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension};

use crate::OpError;

pub const DATABASE_FILE: &str = "kamosu.db";

/// One numbered step on the only path the schema walks: forward (ADR 0030).
/// Written carefully once — there is no inverse to get wrong.
#[derive(Debug, Clone, Copy)]
pub struct Migration {
    /// Where this step leaves the schema. Steps apply strictly in order.
    pub version: i64,
    /// What the step does, named for the log and the failure message.
    pub description: &'static str,
    /// The step itself. Runs inside one transaction, together with the
    /// `schema_version` stamp, so a failure leaves nothing half-done.
    pub sql: &'static str,
    /// Whether the step rebuilds a table other tables point at. SQLite's own
    /// procedure for that is to switch foreign keys off around the
    /// transaction and check every one of them before it commits — which is
    /// what the runner does, so a rebuild that leaves a dangling reference
    /// fails exactly as any other broken step does.
    pub foreign_keys_off: bool,
    /// Work the step does in Rust after its SQL, inside the same transaction:
    /// for moving data by rules too long to say well in SQL (#131).
    pub then: Option<RustStep>,
}

/// A migration step's Rust half: handed the connection mid-transaction, and
/// answering why it failed in words.
pub type RustStep = fn(&Connection) -> Result<(), String>;

impl Migration {
    /// The rest of an ordinary step: SQL alone, foreign keys on.
    pub const SQL_ONLY: Migration = Migration {
        version: 0,
        description: "",
        sql: "",
        foreign_keys_off: false,
        then: None,
    };
}

/// Every migration, oldest first. Appending a new tail entry *is* the upgrade;
/// nothing earlier is ever rewritten.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        description: "the base schema: People and their Access Keys",
        sql: r#"
        CREATE TABLE IF NOT EXISTS people (
            id         TEXT PRIMARY KEY,
            name       TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- An Access Key: the Secret a Person mints for an agent to act with.
        -- 256 bits of randomness, stored hashed, shown once at minting, revocable,
        -- ending only when spent or revoked — never on a clock (ADR 0031).
        CREATE TABLE IF NOT EXISTS access_keys (
            secret_hash TEXT PRIMARY KEY,
            person_id   TEXT NOT NULL REFERENCES people(id),
            name        TEXT NOT NULL,
            read_only   INTEGER NOT NULL DEFAULT 0,
            revoked     INTEGER NOT NULL DEFAULT 0,
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            last_used_at TEXT
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 2,
        description: "the Job shape: slow work answers an id at once",
        sql: r#"
        -- A Job: slow work asked for through an Operation. The row is the truth
        -- about the work — its state, its progress, and its result or the reason
        -- it failed — so it survives the request that started it and is read back
        -- through ordinary Operations at both Doors. A Job ends only in a terminal
        -- status; it never vanishes.
        CREATE TABLE IF NOT EXISTS jobs (
            id                TEXT PRIMARY KEY,
            person_id         TEXT REFERENCES people(id),
            read_only         INTEGER NOT NULL DEFAULT 0,
            operation         TEXT NOT NULL,
            input             TEXT NOT NULL,
            status            TEXT NOT NULL DEFAULT 'queued',
            progress_done     INTEGER,
            progress_total    INTEGER,
            progress_message  TEXT,
            result            TEXT,
            error             TEXT,
            error_code        INTEGER,
            created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 3,
        description: "the first Person, their Home Kitchen, and account preferences",
        sql: r#"
        ALTER TABLE people ADD COLUMN password_hash TEXT;
        ALTER TABLE people ADD COLUMN home_kitchen_id TEXT;
        ALTER TABLE people ADD COLUMN reading_language TEXT NOT NULL DEFAULT 'en';
        ALTER TABLE people ADD COLUMN reading_measures TEXT NOT NULL DEFAULT 'us';
        ALTER TABLE people ADD COLUMN is_operator INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE IF NOT EXISTS kitchens (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            hand_id     TEXT NOT NULL UNIQUE,
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE TABLE IF NOT EXISTS kitchen_members (
            kitchen_id TEXT NOT NULL REFERENCES kitchens(id),
            person_id  TEXT NOT NULL REFERENCES people(id),
            PRIMARY KEY (kitchen_id, person_id)
        );
        CREATE TABLE IF NOT EXISTS instance_setup (
            singleton          INTEGER PRIMARY KEY CHECK (singleton = 1),
            operator_person_id TEXT REFERENCES people(id)
        );
        CREATE TABLE IF NOT EXISTS sessions (
            id           TEXT PRIMARY KEY,
            secret_hash  TEXT NOT NULL UNIQUE,
            person_id    TEXT NOT NULL REFERENCES people(id),
            name         TEXT NOT NULL,
            revoked      INTEGER NOT NULL DEFAULT 0,
            created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            last_used_at TEXT
        );
        CREATE TABLE IF NOT EXISTS login_failures (
            name             TEXT PRIMARY KEY,
            consecutive_failures INTEGER NOT NULL DEFAULT 0
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 4,
        description: "a login name names exactly one password-bearing Person",
        sql: r#"
        CREATE UNIQUE INDEX people_login_names_unique
            ON people(name) WHERE password_hash IS NOT NULL;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 5,
        description: "an Access Key is known by an id, not its secret hash",
        sql: r#"
        ALTER TABLE access_keys ADD COLUMN id TEXT;
        UPDATE access_keys SET id = 'ak_' || lower(hex(randomblob(8))) WHERE id IS NULL;
        CREATE UNIQUE INDEX access_keys_id_unique ON access_keys(id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 6,
        description: "a Job remembers whether an Access Key asked for it",
        sql: r#"
        ALTER TABLE jobs ADD COLUMN via_access_key INTEGER NOT NULL DEFAULT 0;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 7,
        description: "Kitchen nicknames and Kitchen invites",
        sql: r#"
        -- A Nickname: one member's own private relabelling of a Kitchen, seen
        -- by nobody else and never travelling (ADR 0007).
        ALTER TABLE kitchen_members ADD COLUMN nickname TEXT;

        -- A Kitchen Invite: a one-use link a member mints, spent the moment
        -- another Person opens it and joins (GLOSSARY.md, "Invite").
        CREATE TABLE IF NOT EXISTS kitchen_invites (
            id          TEXT PRIMARY KEY,
            secret_hash TEXT NOT NULL UNIQUE,
            kitchen_id  TEXT NOT NULL REFERENCES kitchens(id),
            created_by  TEXT NOT NULL REFERENCES people(id),
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            used_at     TEXT,
            used_by     TEXT REFERENCES people(id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 8,
        description: "account links and account states",
        sql: r#"
        ALTER TABLE people ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE people ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE account_links (
            secret_hash TEXT PRIMARY KEY,
            kind TEXT NOT NULL CHECK (kind IN ('invite', 'recovery')),
            person_id TEXT REFERENCES people(id),
            is_operator INTEGER NOT NULL DEFAULT 0,
            spent INTEGER NOT NULL DEFAULT 0,
            revoked INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 9,
        description: "Lineage, Branch and Version: a recipe's identity (ADR 0004)",
        sql: r#"
        -- A Lineage: a recipe's identity in the world. One id, minted once,
        -- never joined to another (ADR 0004).
        CREATE TABLE lineages (
            id         TEXT PRIMARY KEY,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- A Version: one saved state, named by a fingerprint of the words and
        -- Photographs alone (ADR 0004, ADR 0021) — never the Reading, the Hand,
        -- its name, its what-changed line, or the time. Content-addressed and
        -- global: two Branches that reach identical content hold the same row
        -- without having communicated, which is what makes a Branch Point a
        -- computable fact rather than an assertion.
        CREATE TABLE versions (
            id         TEXT PRIMARY KEY,
            content    TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- A Branch: one Kitchen's line of Versions within a Lineage.
        -- `signature` is a slot the acceptance criteria ask for and v1 leaves
        -- unused — nothing here signs it or reads it.
        CREATE TABLE branches (
            id              TEXT PRIMARY KEY,
            lineage_id      TEXT NOT NULL REFERENCES lineages(id),
            kitchen_id      TEXT NOT NULL REFERENCES kitchens(id),
            hand_id         TEXT NOT NULL,
            language        TEXT NOT NULL,
            origin_address  TEXT,
            signature       TEXT,
            head_version_id TEXT NOT NULL REFERENCES versions(id),
            created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- One Branch's occurrence of one Version in its chain: everything a
        -- content hash cannot carry — who wrote it, what it is named, what
        -- changed and why, and (local only, never shared) which Access Key
        -- wrote it. The same Version id may occur on more than one Branch, or
        -- more than once on the same Branch, each with its own parent and
        -- Hand (ADR 0015, ADR 0021) — convergence is about content, never
        -- about authorship. `sequence` is the append-only chain order; a
        -- rapid re-save collapses by replacing the row at the current head
        -- sequence rather than appending one.
        CREATE TABLE branch_versions (
            branch_id          TEXT NOT NULL REFERENCES branches(id),
            sequence           INTEGER NOT NULL,
            version_id         TEXT NOT NULL REFERENCES versions(id),
            parent_version_id  TEXT REFERENCES versions(id),
            hand_id            TEXT NOT NULL,
            name               TEXT,
            change_note        TEXT,
            access_key_id      TEXT REFERENCES access_keys(id),
            created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (branch_id, sequence)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 10,
        description: "the Reading: Kamosu's guess about an Ingredient Line (ADR 0021)",
        sql: r#"
        -- A Reading: Kamosu's interpretation of one Ingredient Line, addressed
        -- by its position in that Version's `ingredients` array. It travels
        -- beside the Version it belongs to, never inside its content, so
        -- correcting one mints no Version (ADR 0021) — this row is simply
        -- replaced or deleted in place. `target` names a Food by its written
        -- word alone; Foods themselves (#47) are not built yet.
        CREATE TABLE readings (
            version_id  TEXT NOT NULL REFERENCES versions(id),
            line_index  INTEGER NOT NULL,
            amount      TEXT,
            unit        TEXT,
            target      TEXT,
            updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (version_id, line_index)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 11,
        description: "the Tag: how a Kitchen files its own cookbook (ADR 0035)",
        sql: r#"
        -- A Tag: a word a Kitchen describes its recipes by. Kept once per
        -- Kitchen and pointed at by every recipe of that Kitchen which uses
        -- it, so renaming one reaches all of them at once (ADR 0007). Flat:
        -- no hierarchy, and no parent column to grow one.
        CREATE TABLE tags (
            id         TEXT PRIMARY KEY,
            kitchen_id TEXT NOT NULL REFERENCES kitchens(id),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- A Tag's name in one Language. Named per Language rather than split
        -- by it (ADR 0006), so *dessert* and *dessert* are one Tag wearing two
        -- words rather than two Tags. `kitchen_id` is carried here as well as
        -- on `tags` purely so one word can be held unique within a Kitchen by
        -- an index rather than by a read-then-write race.
        --
        -- `name` is what the cook typed, kept exactly as typed and always what
        -- is shown. `name_folded` is that word reduced to the form two spellings
        -- of one word share — Unicode canonical caseless matching, computed in
        -- Rust by `folded_word` — and exists only to be compared. Storing the
        -- fold rather than folding at query time is what lets one word be held
        -- unique by an index: SQLite's own NOCASE folds ASCII alone, which
        -- would file "Été" and "été" as two Tags in a cookbook whose Languages
        -- are English, French and Spanish.
        CREATE TABLE tag_names (
            tag_id      TEXT NOT NULL REFERENCES tags(id),
            kitchen_id  TEXT NOT NULL REFERENCES kitchens(id),
            language    TEXT NOT NULL,
            name        TEXT NOT NULL,
            name_folded TEXT NOT NULL,
            PRIMARY KEY (tag_id, language)
        );

        -- One word, one Tag, within one Kitchen and one Language.
        CREATE UNIQUE INDEX tag_names_one_word_per_kitchen
            ON tag_names(kitchen_id, language, name_folded);

        -- Which recipes carry which Tag. On the Branch — the recipe as this
        -- Kitchen holds it — and deliberately not inside a Version's content:
        -- filing is not what a recipe is, so tagging mints no Version and
        -- moves no fingerprint (ADR 0035).
        CREATE TABLE branch_tags (
            branch_id TEXT NOT NULL REFERENCES branches(id),
            tag_id    TEXT NOT NULL REFERENCES tags(id),
            PRIMARY KEY (branch_id, tag_id)
        );
        CREATE INDEX branch_tags_by_tag ON branch_tags(tag_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 12,
        description: "Related Recipes: one shelf-local, two-way Lineage link (#52)",
        sql: r#"
        -- A Related Recipe is a shelf note, not part of either recipe: it links
        -- two distinct Lineages in one Kitchen, has neither type nor direction,
        -- and never enters a Version, fingerprint, Bundle, or Share. The saved
        -- names remain readable if either Lineage later leaves this shelf.
        CREATE TABLE related_recipes (
            kitchen_id     TEXT NOT NULL REFERENCES kitchens(id),
            lineage_a_id   TEXT NOT NULL REFERENCES lineages(id),
            lineage_b_id   TEXT NOT NULL REFERENCES lineages(id),
            lineage_a_name TEXT NOT NULL,
            lineage_b_name TEXT NOT NULL,
            created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (kitchen_id, lineage_a_id, lineage_b_id),
            CHECK (lineage_a_id < lineage_b_id)
        );
        CREATE INDEX related_recipes_by_lineage_a ON related_recipes(kitchen_id, lineage_a_id);
        CREATE INDEX related_recipes_by_lineage_b ON related_recipes(kitchen_id, lineage_b_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 13,
        description: "the Photograph: known by its own contents (#45, ADR 0017)",
        sql: r#"
        -- A Photograph: identified by the picture itself, never a name or a
        -- place. This row only records that the hash exists; the bytes live
        -- under /data/photographs, named by the same hash, so this table is
        -- what makes "does this Photograph already exist" a cheap question
        -- rather than a directory listing.
        CREATE TABLE photographs (
            hash       TEXT PRIMARY KEY,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 14,
        description: "the Food: matched from a Reading's word, doubt makes a new one (#47, ADR 0022)",
        sql: r#"
        -- A Food: an edible thing Kamosu knows about, created automatically
        -- from whatever word a Reading found and shared across every recipe
        -- that uses it. Instance-wide — no kitchen_id — because matching a
        -- Food to nutrition is the expensive part and worth doing once
        -- (ADR 0022). `cup_weight_grams` is the one figure that turns a
        -- volume into a weight; `nutrition` is a foundation slot for the
        -- CIQUAL binding #12 deferred past v1 — no Operation writes it yet,
        -- and it always reads back null. Neither ever travels in a Bundle.
        CREATE TABLE foods (
            id               TEXT PRIMARY KEY,
            cup_weight_grams REAL,
            nutrition        TEXT,
            created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- A Food's name in one Language, at most one per Language (ADR 0006)
        -- — flour and farine are one Food wearing two words. Unlike
        -- tag_names, deliberately carries no unique index on the word: doubt
        -- makes a new Food, never a merge (ADR 0022), so the same folded
        -- word can legitimately end up naming two different Foods once a
        -- collision has happened, or once a name has been typed onto a Food
        -- another already answers to. That duplication is itself the
        -- evidence a Merge Suggestion (#48) will record.
        CREATE TABLE food_names (
            food_id     TEXT NOT NULL REFERENCES foods(id),
            language    TEXT NOT NULL,
            name        TEXT NOT NULL,
            name_folded TEXT NOT NULL,
            PRIMARY KEY (food_id, language)
        );
        CREATE INDEX food_names_by_word ON food_names(language, name_folded);

        -- Which Food a Reading's target word currently resolves to —
        -- internal bookkeeping alone. A Reading's public shape stays the
        -- bare word (ADR 0021: "no id"), so this column is never read by
        -- set_reading's output or carried into a Bundle. It exists so the
        -- busiest-Food tie-break (ADR 0022) can be answered by counting
        -- rather than re-matching.
        ALTER TABLE readings ADD COLUMN food_id TEXT REFERENCES foods(id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 15,
        description: "the Attempt: one cooking, In Progress on the server (#57, ADR 0005, ADR 0010)",
        sql: r#"
        -- An Attempt: one person's record of one cooking. Belongs to a
        -- Lineage rather than a Branch, so cooking the dish is remembered
        -- however it later diverges (ADR 0005), and is pinned by
        -- `version_id` to the fingerprint of the Branch's head Version at
        -- the moment cooking started — a later edit to the recipe never
        -- turns this Attempt into a lie.
        --
        -- `current_step_index`, `ticked_ingredients` (a JSON array of
        -- indices) and `cooking_yield` (a JSON `{amount, noun}` object, or
        -- null) are the In Progress state itself: where the cook has got
        -- to, held on the server so one cooking follows its cook from
        -- phone to iPad (ADR 0010). `finished_at` is null throughout that
        -- and stamped once, deliberately or by simply stopping; an
        -- Attempt is real and counts as a cooking from the moment it is
        -- inserted, finished or not. `note` and `rating` are the free
        -- text and optional five-star score GLOSSARY.md's Attempt holds,
        -- editable at any time by the cook. Never soft-deleted: a `DELETE`
        -- is the whole of how an Attempt is undone (ADR 0010).
        CREATE TABLE attempts (
            id                  TEXT PRIMARY KEY,
            lineage_id          TEXT NOT NULL REFERENCES lineages(id),
            person_id           TEXT NOT NULL REFERENCES people(id),
            version_id          TEXT NOT NULL REFERENCES versions(id),
            current_step_index  INTEGER NOT NULL DEFAULT 0,
            ticked_ingredients  TEXT NOT NULL DEFAULT '[]',
            cooking_yield       TEXT,
            note                TEXT,
            rating              INTEGER,
            finished_at         TEXT,
            created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            last_action_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- One Person may have at most one Attempt In Progress per Lineage
        -- (ADR 0010) — enforced here rather than merely attempted in Rust,
        -- so "which cook do you mean" stays unaskable even under two
        -- devices racing to start at once.
        CREATE UNIQUE INDEX attempts_one_in_progress_per_lineage
            ON attempts(lineage_id, person_id) WHERE finished_at IS NULL;

        CREATE INDEX attempts_by_person_lineage ON attempts(person_id, lineage_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 16,
        description: "the Import ledger: foreign id to Lineage, matched not doubled (#68, ADR 0025)",
        sql: r#"
        -- An Import: one durable channel a Kitchen brings recipes in through,
        -- for one kind of outside source — a Crouton export, a web page, a
        -- Bundle. Lazily created the first time that Kitchen runs an
        -- importer of that kind, and reused by every run after: that is what
        -- lets an importer be re-run instead of feared while its source is
        -- still around (ADR 0025).
        CREATE TABLE imports (
            id          TEXT PRIMARY KEY,
            kitchen_id  TEXT NOT NULL REFERENCES kitchens(id),
            source_kind TEXT NOT NULL,
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            UNIQUE (kitchen_id, source_kind)
        );

        -- The ledger itself: the foreign id an Import read, against the
        -- Lineage and Branch it became. Held by the Import and never by the
        -- recipe (ADR 0025) — in no fingerprint and no Bundle, and gone the
        -- moment its Import is deleted, the recipes it named untouched.
        CREATE TABLE import_ledger (
            import_id  TEXT NOT NULL REFERENCES imports(id),
            foreign_id TEXT NOT NULL,
            lineage_id TEXT NOT NULL REFERENCES lineages(id),
            branch_id  TEXT NOT NULL REFERENCES branches(id),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (import_id, foreign_id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 17,
        description: "the orphan sweep's grace mark on a Photograph (#46, ADR 0017)",
        sql: r#"
        -- When the sweep last found this Photograph referenced by nothing, or
        -- NULL while something still points at it.
        --
        -- This is not a reference count, and the distinction is the whole
        -- point of the design. A count is written at attach and detach time,
        -- so a missed decrement leaks a picture for ever and a missed
        -- increment DELETES ONE STILL ON SCREEN. This column is instead
        -- *recomputed from scratch* by every sweep: the sweep works out what
        -- is referenced by reading the Versions, and then writes this column
        -- to match. It records only how long the current unreferenced spell
        -- has lasted, so a Photograph detached and re-attached inside the
        -- grace week has the mark cleared again and survives.
        --
        -- Wrong values are therefore self-correcting: the next sweep
        -- overwrites them from the truth. A count's errors accumulate.
        ALTER TABLE photographs ADD COLUMN unreferenced_since TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 18,
        description: "a Translation's Versions: what each translates, and in which Language (#56, ADR 0006)",
        sql: r#"
        -- Which Version of the source Branch this Version renders. Null on an
        -- ordinary recipe — the original is simply the Branch that translates
        -- nothing, computed rather than declared (ADR 0006). Set on every
        -- Version of a Translation, and carried forward by an ordinary edit,
        -- so how far behind a Translation has fallen is arithmetic over
        -- current facts: the source Branch has moved this many Versions past
        -- the one this points at. It sits on the occurrence rather than on the
        -- Branch precisely so that arithmetic is exact at every point in the
        -- history, and so it travels in a Bundle with the Version it belongs
        -- to.
        ALTER TABLE branch_versions ADD COLUMN translates_version_id TEXT REFERENCES versions(id);

        -- The Language the Branch stood in when this Version was written.
        -- Duplicated from `branches.language` on purpose: changing a Language
        -- makes a Version (ADR 0006), and a Version that recorded no Language
        -- would leave that change indistinguishable from a save that did
        -- nothing — a label alterable without a trace, which is the hole the
        -- rule exists to close.
        ALTER TABLE branch_versions ADD COLUMN language TEXT;

        -- Every Version already written stood in its Branch's Language: there
        -- has been no way to change one until now, so this is the truth and
        -- not a guess.
        UPDATE branch_versions
           SET language = (SELECT language FROM branches WHERE branches.id = branch_versions.branch_id);

        CREATE INDEX branch_versions_by_translated_version
            ON branch_versions(translates_version_id) WHERE translates_version_id IS NOT NULL;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 19,
        description: "the Merge Suggestion: evidence two Foods are one, never an instruction (#48, ADR 0022)",
        sql: r#"
        -- A Merge Suggestion: a note that two Foods on this instance are
        -- probably one thing, kept with the reason it was made. Evidence and
        -- never an instruction — nothing in Kamosu reads this table and acts
        -- on it, and only an Operator may merge (ADR 0022).
        --
        -- The pair is unordered, held that way by the same trick
        -- `related_recipes` uses: the smaller id first, enforced by a CHECK,
        -- so "A and B" and "B and A" cannot both be recorded. `words` is the
        -- evidence itself as JSON — the arriving names that hit two Foods, or
        -- the single name typed onto a Food another already answers to — so
        -- an Operator reads *why* rather than comparing names by eye.
        --
        -- Merging clears every suggestion naming either Food, and so does
        -- deleting one: a suggestion pointing at a Food that no longer exists
        -- is not evidence, it is a dangling row.
        CREATE TABLE merge_suggestions (
            food_a_id  TEXT NOT NULL REFERENCES foods(id),
            food_b_id  TEXT NOT NULL REFERENCES foods(id),
            reason     TEXT NOT NULL,
            words      TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (food_a_id, food_b_id),
            CHECK (food_a_id < food_b_id)
        );
        CREATE INDEX merge_suggestions_by_food_b ON merge_suggestions(food_b_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 20,
        description: "a rating is a verdict, and an Attempt carries Photographs (#59, ADR 0015)",
        sql: r#"
        -- A rating is one of three verdicts about next time — again, tweak,
        -- no — rather than a score out of five (#59). The cooking work that
        -- shipped first (#57) stored a whole number 1..=5 because a scale had
        -- to be picked before the question was asked; this is the answer.
        --
        -- Three words cannot be averaged, even informally by a reader doing
        -- the arithmetic in their head, which is what makes ADR 0015's refusal
        -- to average self-evident on screen instead of a rule people have to
        -- be told. The public field keeps the name `rating`, because that is
        -- the word the spec and every screen use for it.
        ALTER TABLE attempts RENAME COLUMN rating TO rating_out_of_five;
        ALTER TABLE attempts ADD COLUMN rating TEXT
            CHECK (rating IS NULL OR rating IN ('again', 'tweak', 'no'));

        -- No instance can have had a five-star rating long: the scale existed
        -- only between #57 and this ticket. Converting anyway rather than
        -- dropping the column and declaring the case impossible — a migration
        -- that silently discards somebody's judgement because it was probably
        -- not there is exactly the kind of forward-only step there is no
        -- undoing (ADR 0030). Four and five are enthusiasm, three is the
        -- honest middle, one and two are not again.
        UPDATE attempts SET rating = CASE
            WHEN rating_out_of_five >= 4 THEN 'again'
            WHEN rating_out_of_five  = 3 THEN 'tweak'
            WHEN rating_out_of_five <= 2 THEN 'no'
        END WHERE rating_out_of_five IS NOT NULL;

        ALTER TABLE attempts DROP COLUMN rating_out_of_five;

        -- The Photographs taken during this cooking, as a JSON array of
        -- Photograph ids, in the order they were added — stored the same way
        -- the ticked Ingredients are, since both are a short list belonging to
        -- one Attempt and read back whole.
        --
        -- They hang off the Attempt and NOT off any Version, which is the
        -- whole of why a picture from somebody's kitchen cannot reach a Share
        -- Link: a share renders a Version, and there is no path from a Version
        -- to an Attempt. Promoting one to the Main Photo or to a Step's photo
        -- is the single deliberate way a picture crosses that line, and it is
        -- an ordinary edit making a Version (#59).
        ALTER TABLE attempts ADD COLUMN photographs TEXT NOT NULL DEFAULT '[]';
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 21,
        description: "Meaning Search: the acceptance, and the index it earns (#63, ADR 0029)",
        sql: r#"
        -- Meaning Search's one row. Kamosu ships no model (ADR 0029), so every
        -- instance begins here, in 'unasked', searching by words and complete.
        --
        --   unasked  — nobody has been asked yet, so the offer is live.
        --   declined — an Operator said no. The offer never appears again.
        --   accepted — the terms are accepted; the weights may not be here yet.
        --   on       — accepted, downloaded, indexed, and answering searches.
        --
        -- The Hand that accepted is kept, and how it arrived: by login or by
        -- Access Key. ADR 0029 records who accepted and deliberately does not
        -- pretend to check who they were — the same house rule ADR 0015 states
        -- about every Hand in Kamosu. An agent holding a Key its Person minted
        -- may accept, because minting the Key was the act of authorising it.
        CREATE TABLE meaning_search (
            id                      INTEGER PRIMARY KEY CHECK (id = 1),
            state                   TEXT NOT NULL
                                    CHECK (state IN ('unasked','declined','accepted','on')),
            accepted_by             TEXT REFERENCES people(id),
            accepted_via_access_key INTEGER,
            accepted_at             TEXT,
            -- Which issue of the terms, and which weights, were agreed to.
            -- Kept so that what somebody said yes to can always be told apart
            -- from what this build asks today — which is the fact a later
            -- revision of Gemma's terms would have to be answered against.
            terms_version           TEXT,
            terms_url               TEXT,
            model_repository        TEXT,
            model_revision          TEXT,
            -- Who declined, and when. A record rather than a switch: what
            -- turns the offer off is the state, and this is the answer to
            -- *who decided that* — the same question `accepted_by` answers on
            -- the other side of it.
            declined_by             TEXT REFERENCES people(id),
            declined_at             TEXT,
            -- What the vectors below were produced by, and when. Written for
            -- somebody reading this database directly: the stamp that actually
            -- governs is the one on each row, so nothing reads this back.
            indexed_with            TEXT,
            indexed_at              TEXT
        );
        INSERT INTO meaning_search (id, state) VALUES (1, 'unasked');

        -- The index. Every row here is **derived** from the recipes and can be
        -- rebuilt at any time, which is the whole of why turning Meaning Search
        -- off discards nothing (ADR 0003, ADR 0009).
        --
        -- Two roles, and the difference is the promise ADR 0027 makes:
        --   'block' — what ranking sees. The recipe's own blocks, cut at its
        --             own Sections, because cutting per line scatters the
        --             signal across many weak vectors.
        --   'line'  — what a matched block quotes. These never enter a ranking;
        --             they only choose which line to show among lines already
        --             known to be inside a relevant recipe. That separation is
        --             why display stays precise however coarsely a recipe is
        --             cut for retrieval.
        --
        -- `person_id` is set only on an Attempt's rows: the index reaches each
        -- Person's own Attempts and nobody else's (ADR 0027). Ownership sits on
        -- the row rather than being asked at query time, so there is no
        -- permission check inside a search and no partial rebuild when somebody
        -- changes their mind.
        CREATE TABLE meaning_vectors (
            id          TEXT PRIMARY KEY,
            role        TEXT NOT NULL CHECK (role IN ('block','line')),
            block_id    TEXT REFERENCES meaning_vectors(id),
            lineage_id  TEXT NOT NULL,
            -- Set on a recipe's rows; null on an Attempt's.
            branch_id   TEXT,
            version_id  TEXT,
            -- Set on an Attempt's rows; null on a recipe's.
            attempt_id  TEXT,
            person_id   TEXT,
            -- What produced this vector: which weights, at which revision, at
            -- which width. A row stamped with anything else belongs to a
            -- different embedding space, and comparing it against today's
            -- would answer nonsense while looking perfectly healthy — so a
            -- model change prunes rather than mixes.
            embedding_space TEXT NOT NULL,
            section     TEXT,
            -- Exactly the text this vector was made from — a block's body on
            -- a 'block' row, one line on a 'line' row. Kept rather than
            -- recomputed because it is what tells a stale row from a current
            -- one: an Attempt's note can be corrected without the Attempt
            -- getting a new id, and without this the index would go on
            -- answering with the sentence somebody rewrote.
            embedded_text TEXT NOT NULL,
            -- On a 'line' row: where this line sits, in the same vocabulary a
            -- word match answers in. A reader cannot tell a meaning match from
            -- a word match by looking, and should not have to.
            where_      TEXT,
            step_number INTEGER,
            vector      BLOB NOT NULL
        );
        CREATE INDEX meaning_vectors_blocks ON meaning_vectors(role, lineage_id);
        CREATE INDEX meaning_vectors_lines ON meaning_vectors(block_id);
        CREATE INDEX meaning_vectors_by_branch ON meaning_vectors(branch_id);
        CREATE INDEX meaning_vectors_by_attempt ON meaning_vectors(attempt_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 22,
        description: "recently opened: when each Person last opened each Lineage (#64, ADR 0027)",
        sql: r#"
        -- The one fact Home stores. Everything else on that screen is computed
        -- from recipes and Attempts that already exist (ADR 0009); this is the
        -- exception ADR 0027 named when it added the *recently opened* shelf.
        --
        -- It is **private and local, and it never travels**: it is in no
        -- fingerprint, no Vault, no Bundle and no Share Link. An instance that
        -- lost this table entirely would lose the order of one shelf and
        -- nothing else, which is why nothing anywhere reads it back except
        -- Home.
        --
        -- One row per Person per Lineage rather than a log of every opening:
        -- the shelf asks *what was I last looking at*, and the answer to that
        -- is one timestamp. A log would grow without bound to answer a question
        -- nobody asks.
        CREATE TABLE recipe_opens (
            person_id  TEXT NOT NULL REFERENCES people(id),
            lineage_id TEXT NOT NULL REFERENCES lineages(id),
            opened_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (person_id, lineage_id)
        );

        -- The shelf's one query, exactly: this Person's openings, latest first.
        -- Home reads them in this order rather than sorting them itself, which
        -- is what makes the DESC half of this index load-bearing rather than
        -- decorative.
        CREATE INDEX recipe_opens_by_person ON recipe_opens(person_id, opened_at DESC);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 23,
        description: "which Branches hold a Version: the lookup a collapse asks (#82)",
        sql: r#"
        -- Every save now asks whether another Branch of the same Lineage names
        -- the Version it is about to replace, because collapsing one that a
        -- Copy is holding severs the two Branches for good (#82). The Lineage
        -- is reached by joining `branches`, so the row this index finds is what
        -- the join starts from; without it the question is a scan of every
        -- Version of every recipe on the instance, on the save path. The
        -- sibling index on `translates_version_id` answers the other half of
        -- the same condition.
        CREATE INDEX branch_versions_by_version ON branch_versions(version_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 24,
        description: "Share Links, and the instance's public address (#65, ADR 0026)",
        sql: r#"
        -- A Share Link: one permanent, unguessable address for one Branch.
        -- There are exactly two levels of visibility (ADR 0026) — a recipe is
        -- seen by its Kitchen, or by anyone holding its link — so this table
        -- IS the second level, and its presence or absence is the whole of it.
        -- There is no `visibility` column anywhere because there is no scale.
        --
        -- Stored as a hash of the Secret, like every other Secret in Kamosu:
        -- a stolen database yields no working links. What is stored beside it
        -- is a **token**, never a URL (#65) — the instance's public address
        -- lives in one place below, so setting it later makes every link
        -- already minted render correctly rather than leaving a generation of
        -- links pointing at whatever the address was on the day.
        --
        -- `ended_at` rather than a boolean, and rows are never deleted: ending
        -- a link is permanent, and turning sharing back on mints a NEW row
        -- (ADR 0018). The dead row stays so the old Secret keeps resolving to
        -- "this link was ended" instead of to nothing — the same recipe, and
        -- an honest answer rather than a 404 that reads like a mistake.
        --
        -- `shared_by` is a **Person**, not a Kitchen. A Kitchen's Hand says who
        -- wrote a Branch; sharing is an act somebody takes, and the page names
        -- them ("Shared by Stéphane"). A Kitchen's Nickname could never appear
        -- here in any case — it is private to the member who set it
        -- (GLOSSARY.md, "Kitchen").
        CREATE TABLE share_links (
            id          TEXT PRIMARY KEY,
            branch_id   TEXT NOT NULL REFERENCES branches(id),
            secret_hash TEXT NOT NULL UNIQUE,
            shared_by   TEXT NOT NULL REFERENCES people(id),
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            ended_at    TEXT
        );

        -- One live link per Branch, enforced rather than remembered. Ended rows
        -- are exempt, which is what lets a Branch accumulate a history of dead
        -- links while never having two that work.
        CREATE UNIQUE INDEX share_links_one_live_per_branch
            ON share_links(branch_id) WHERE ended_at IS NULL;

        -- The instance's public address: where a Share Link is reachable from
        -- outside. Asked once, at the first Share Link, and kept HERE rather
        -- than in an environment variable (#65) — an env var would make the
        -- address a property of how the process happened to be started, and a
        -- link minted under one spelling would render wrongly under the next.
        ALTER TABLE instance_setup ADD COLUMN public_address TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 25,
        description: "the Shopping List: the choosing, and nothing computed (#73, ADR 0024)",
        sql: r#"
        -- **The choosing is stored; the rows are computed** (ADR 0024). There
        -- is no table of Shopping Rows here and there never will be: a stored
        -- row is a second copy of a fact the recipe already holds, and it goes
        -- stale the first time anybody corrects a Reading.
        --
        -- There is no `shopping_lists` table either. One Person has exactly
        -- one list, it has no name, it is never archived, and it is always
        -- there — so a row saying "this list exists" would carry no fact.
        -- The list IS these two tables keyed on the Person.
        CREATE TABLE shopping_choices (
            person_id  TEXT NOT NULL REFERENCES people(id),
            -- A **Branch**, never a Lineage, and never a pinned Version
            -- (ADR 0024): a shopping trip is about one particular text, and a
            -- friend's ratatouille may want anchovies where yours does not.
            -- Always that Branch's latest Version, so a recipe edited on
            -- Monday is right on Tuesday.
            branch_id  TEXT NOT NULL REFERENCES branches(id),
            -- The Yield being shopped for, as the recipe's own two fields:
            -- {"amount", "noun"}, exactly as `attempts.cooking_yield` holds
            -- the Yield being cooked. NULL is the recipe as written, which is
            -- what a recipe added without a thought about it means.
            shopping_yield TEXT,
            -- **The name the recipe was known by when it was chosen.** Read
            -- only once the recipe can no longer be reached — the Kitchen
            -- holding it is no longer one this Person cooks in, or the Branch
            -- is gone. A thing that quietly disappears from a shopping list is
            -- a thing that does not get bought (ADR 0024), so the entry stays,
            -- keeps this name, contributes nothing, and says so.
            known_as   TEXT NOT NULL,
            chosen_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (person_id, branch_id)
        );

        -- The list's own query: this Person's choosing, in the order they made
        -- it, which is the order the screen shows the recipes in.
        CREATE INDEX shopping_choices_by_person ON shopping_choices(person_id, chosen_at);

        -- A **Loose Item**: a line typed straight onto the list, belonging to
        -- no recipe. Kept exactly as typed and never interpreted, so it has no
        -- Food, no amount and merges with nothing (ADR 0024) — reading `500g
        -- flour` out of something typed at the door means guessing at a number
        -- about to be shopped by. There is no `folded` column for the same
        -- reason: nothing here is ever matched against anything.
        CREATE TABLE shopping_loose_items (
            id         TEXT PRIMARY KEY,
            person_id  TEXT NOT NULL REFERENCES people(id),
            text       TEXT NOT NULL,
            added_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        CREATE INDEX shopping_loose_items_by_person
            ON shopping_loose_items(person_id, added_at);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 26,
        description: "the Component: a Reading whose target is a Recipe (#50, ADR 0008)",
        sql: r#"
        -- **A Reading's target is either a Food or a Lineage** (ADR 0008,
        -- ADR 0021). `target` holds the Food's written word; this holds the
        -- Lineage a Component names. Exactly one of the two is set, which the
        -- Core enforces — there is no third state where a line claims to be
        -- both a flour and a dough.
        --
        -- **DELIBERATELY NO FOREIGN KEY, and this is the whole point of the
        -- column.** A Lineage id is global by construction (ADR 0004), so it
        -- means the same thing on every instance — and a Component must go on
        -- naming its recipe when this instance does not hold it: deleted with
        -- no ceremony, arrived in a Bundle without its passenger, or never
        -- received at all. `REFERENCES lineages(id)` would refuse to store
        -- exactly the pointer ADR 0008 exists to keep, and turn "the row still
        -- reads correctly" into a write that fails. The dangling pointer is
        -- the feature: the written line carries the human meaning either way
        -- (ADR 0002), so an unresolvable Component degrades into a sentence
        -- rather than a hole.
        ALTER TABLE readings ADD COLUMN lineage_id TEXT;

        -- Answering "which lines of this Version are Components" without
        -- reading every Reading of it. Unfolding walks this on every read of
        -- every recipe, to whatever depth the composition goes.
        CREATE INDEX readings_by_lineage ON readings(lineage_id)
            WHERE lineage_id IS NOT NULL;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 27,
        description: "the As Cooked: a Version that never joined a Branch (#58, ADR 0005)",
        sql: r#"
        -- **An As Cooked is a row in `versions` that no `branch_versions` row
        -- points at.** ADR 0005 says it is "structurally identical to a
        -- Version, differing only in that it never joined a Branch, never
        -- becomes part of the recipe's history, and never travels" — and
        -- because a Version is named by a fingerprint of its own content, that
        -- sentence needs no table of its own to be true. This column is the
        -- whole of the storage.
        --
        -- Three things fall out of it rather than being built:
        --
        --   · **The common case stays free.** NULL is cooked as written, which
        --     is the overwhelming majority, and it costs one nullable column.
        --   · **Two cooks who made the identical change hold the identical
        --     row**, without either knowing about the other. The fingerprint
        --     did that, not this ticket.
        --   · **Promotion mints no new identity.** The As Cooked's id already
        --     IS the Version id, so promoting appends a `branch_versions` row
        --     naming a Version that has existed since the cook wrote it.
        --
        -- REFERENCES versions(id), unlike the Component's Lineage pointer next
        -- door, because this one is local by construction: the Version was
        -- written on this instance, into this table, by the cook. Nothing
        -- deletes a Version (ADR 0004), so the reference cannot dangle.
        ALTER TABLE attempts ADD COLUMN as_cooked_version_id TEXT
            REFERENCES versions(id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 28,
        description: "a Promotion declined stays declined (#58)",
        sql: r#"
        -- When the cook said the words they cooked belong in the diary and
        -- **not** in the recipe.
        --
        -- The offer needs an answer that survives, because Kamosu's position on
        -- being asked twice is already written down: a question already
        -- answered, asked twice, is a nag (the same reason `meaning_search`
        -- keeps `declined_at`). Without this the recipe page would ask about
        -- the same Tuesday every time it was opened.
        --
        -- It says nothing about the As Cooked itself, which stays exactly where
        -- it is: declining is a decision about the RECIPE, and the cooking
        -- record is untouched by it. Deciding the other way later is an
        -- ordinary edit of one's own Attempt (ADR 0005), so this clears.
        ALTER TABLE attempts ADD COLUMN promotion_declined_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 29,
        description: "every Version re-fingerprinted, once and never again (#89, ADR 0038)",
        sql: r#"
        -- **The one time Kamosu rewrites a Version id**, and the reason there
        -- will not be a second (ADR 0038).
        --
        -- #72 added `nutrition` to a recipe. Nothing rewrote what was already
        -- stored -- every row in this table still hashed to the id it sits
        -- under -- but every recipe saved afterwards carried a field the
        -- earlier ones did not, so the same recipe written either side of that
        -- day held two different ids. Content addressing is the whole of how
        -- two people who never spoke are known to hold the same state
        -- (ADR 0004), and a field addition was quietly breaking it.
        --
        -- ADR 0038 closes it at the root: a field holding nothing is no part
        -- of the fingerprint. A field added later starts out empty on every
        -- recipe already written, so it drops out of the hash and moves no id
        -- -- for nutrition, and for whatever v2 adds after it. This step is
        -- the cost of adopting that rule with 142 Versions already written.
        --
        -- It runs behind the ordinary pre-migration Snapshot, inside the one
        -- transaction every step gets, with foreign keys deferred to COMMIT --
        -- ids move in every table at once or in none of them.
        --
        -- **It is also the one exception to migration 27's "nothing deletes a
        -- Version".** That sentence is still true of everything Kamosu does
        -- while running, and it is why `attempts.as_cooked_version_id` may
        -- reference `versions(id)` at all. Here two rows holding one recipe
        -- become one row, and every reference to the one that goes is moved to
        -- the one that stays before it does -- so nothing is left pointing at
        -- a Version that is not there. Migrations are never rewritten, so that
        -- comment stays where it is and this is where the exception is
        -- recorded.
        PRAGMA defer_foreign_keys = ON;

        -- Old id to new. NOT NULL is the guard: `version_fingerprint` answers
        -- NULL on content it cannot read, and a library with one unreadable
        -- Version must stop here with the Snapshot intact rather than remap
        -- around it.
        CREATE TEMP TABLE refingerprint (
            old_id TEXT PRIMARY KEY,
            new_id TEXT NOT NULL
        );
        INSERT INTO temp.refingerprint (old_id, new_id)
            SELECT id, version_fingerprint(content) FROM versions;

        -- Two rows can land on one new id: the same recipe written before and
        -- after a field appeared is now, correctly, one Version. This picks
        -- which row survives. The candidates hold the same words by
        -- construction, so the ordering only decides which copy of them stays:
        -- the one carrying the most Readings first, since a Reading is
        -- authored data that would otherwise be dropped (ADR 0021), then the
        -- fuller content, then the lower id so the choice is deterministic.
        CREATE TEMP TABLE refingerprint_keep (
            new_id TEXT PRIMARY KEY,
            old_id TEXT NOT NULL
        );
        INSERT INTO temp.refingerprint_keep (new_id, old_id)
            SELECT new_id, old_id FROM (
                SELECT r.new_id AS new_id, r.old_id AS old_id,
                       ROW_NUMBER() OVER (
                           PARTITION BY r.new_id
                           ORDER BY (SELECT COUNT(*) FROM readings g
                                      WHERE g.version_id = r.old_id) DESC,
                                    LENGTH(v.content) DESC,
                                    r.old_id ASC
                       ) AS standing
                  FROM temp.refingerprint r
                  JOIN versions v ON v.id = r.old_id
            ) WHERE standing = 1;

        -- Readings move onto the surviving row. The survivor was chosen for
        -- holding the MOST Readings, not all of them, so this genuinely
        -- carries lines across rather than only tidying up. OR IGNORE skips a
        -- line the survivor already has a Reading for -- the two rows are the
        -- same recipe, so one of the two is redundant either way -- and the
        -- delete below clears whatever stayed behind. It suppresses any
        -- constraint on the row, not only the (version_id, line_index) key.
        UPDATE OR IGNORE readings
           SET version_id = (SELECT k.old_id
                               FROM temp.refingerprint r
                               JOIN temp.refingerprint_keep k ON k.new_id = r.new_id
                              WHERE r.old_id = readings.version_id);
        DELETE FROM readings
         WHERE version_id NOT IN (SELECT old_id FROM temp.refingerprint_keep);

        -- Meaning Search's vectors for a row that is going away are discarded
        -- rather than moved: the index is derived and rebuilds from the
        -- recipes (AGENTS.md), so merging two sets of vectors onto one Version
        -- would double every hit for nothing. A block and its lines share a
        -- version_id and therefore go together, leaving no dangling block_id.
        DELETE FROM meaning_vectors
         WHERE version_id IS NOT NULL
           AND version_id NOT IN (SELECT old_id FROM temp.refingerprint_keep);

        DELETE FROM versions
         WHERE id NOT IN (SELECT old_id FROM temp.refingerprint_keep);

        -- Every reference, then the Versions themselves. A dropped row's old
        -- id still maps, and maps to the id the survivor is about to carry, so
        -- anything that pointed at it now points at the row that replaced it.
        UPDATE branches
           SET head_version_id = (SELECT new_id FROM temp.refingerprint
                                   WHERE old_id = head_version_id);
        UPDATE branch_versions
           SET version_id = (SELECT new_id FROM temp.refingerprint
                              WHERE old_id = version_id);
        -- The nullable pointers are matched against the map rather than merely
        -- tested for NULL. A scalar subquery that finds nothing answers NULL,
        -- so a pointer naming a Version that is not in the map -- there should
        -- be none, but this is forward-only and has no inverse (ADR 0030) --
        -- would be quietly erased rather than left alone. The NOT NULL columns
        -- below need no such guard: NULL fails their constraint, the
        -- transaction rolls back, and the Snapshot is still there.
        UPDATE branch_versions
           SET parent_version_id = (SELECT new_id FROM temp.refingerprint
                                     WHERE old_id = parent_version_id)
         WHERE parent_version_id IN (SELECT old_id FROM temp.refingerprint);
        UPDATE branch_versions
           SET translates_version_id = (SELECT new_id FROM temp.refingerprint
                                         WHERE old_id = translates_version_id)
         WHERE translates_version_id IN (SELECT old_id FROM temp.refingerprint);
        UPDATE readings
           SET version_id = (SELECT new_id FROM temp.refingerprint
                              WHERE old_id = version_id);
        UPDATE attempts
           SET version_id = (SELECT new_id FROM temp.refingerprint
                              WHERE old_id = version_id);
        UPDATE attempts
           SET as_cooked_version_id = (SELECT new_id FROM temp.refingerprint
                                        WHERE old_id = as_cooked_version_id)
         WHERE as_cooked_version_id IN (SELECT old_id FROM temp.refingerprint);
        UPDATE meaning_vectors
           SET version_id = (SELECT new_id FROM temp.refingerprint
                              WHERE old_id = version_id)
         WHERE version_id IN (SELECT old_id FROM temp.refingerprint);
        UPDATE versions
           SET id = (SELECT new_id FROM temp.refingerprint WHERE old_id = versions.id);

        -- **Two saves of one recipe are one entry in the Thread.** Where the
        -- rows that collapsed sat next to each other in a Branch's chain, the
        -- later one now names the same Version as the earlier and records
        -- ITSELF as the Version it came from -- which is not a thing a history
        -- can say (ADR 0004). Such a row is the save that, under ADR 0038,
        -- changed nothing, so it goes.
        --
        -- Its keeper is the nearest earlier row in that Branch holding the
        -- same Version and not itself going away. Nearest rather than first,
        -- because a Branch may legitimately hold one Version at two places --
        -- reverting to an earlier state is an ordinary save -- and a run of
        -- three collapsing rows must all land on the one survivor.
        CREATE TEMP TABLE refingerprint_thread (
            branch_id     TEXT NOT NULL,
            gone_sequence INTEGER NOT NULL,
            gone_name     TEXT,
            gone_note     TEXT,
            keeper_sequence INTEGER
        );
        INSERT INTO temp.refingerprint_thread
            SELECT gone.branch_id, gone.sequence, gone.name, gone.change_note,
                   (SELECT MAX(keeper.sequence) FROM branch_versions keeper
                     WHERE keeper.branch_id = gone.branch_id
                       AND keeper.version_id = gone.version_id
                       AND keeper.sequence < gone.sequence
                       AND (keeper.parent_version_id IS NULL
                            OR keeper.parent_version_id <> keeper.version_id))
              FROM branch_versions gone
             WHERE gone.parent_version_id = gone.version_id;

        -- The *what changed* line is the only place the why of an edit ever
        -- comes from, and nothing can infer it later (ADR 0004) -- so a note
        -- or a name written on the row going away is carried to the keeper
        -- wherever the keeper has none of its own.
        UPDATE branch_versions
           SET name = COALESCE(name, (SELECT t.gone_name FROM temp.refingerprint_thread t
                                       WHERE t.branch_id = branch_versions.branch_id
                                         AND t.keeper_sequence = branch_versions.sequence
                                       ORDER BY t.gone_sequence LIMIT 1)),
               change_note = COALESCE(change_note,
                                      (SELECT t.gone_note FROM temp.refingerprint_thread t
                                        WHERE t.branch_id = branch_versions.branch_id
                                          AND t.keeper_sequence = branch_versions.sequence
                                        ORDER BY t.gone_sequence LIMIT 1))
         WHERE EXISTS (SELECT 1 FROM temp.refingerprint_thread t
                        WHERE t.branch_id = branch_versions.branch_id
                          AND t.keeper_sequence = branch_versions.sequence);

        DELETE FROM branch_versions
         WHERE EXISTS (SELECT 1 FROM temp.refingerprint_thread t
                        WHERE t.branch_id = branch_versions.branch_id
                          AND t.gone_sequence = branch_versions.sequence);

        -- An Attempt pinned to a Version that merged into another now names
        -- the surviving row, and an As Cooked that was only ever a deviation
        -- because of the missing field is now the Version it was cooked from.
        -- That is what "cooked exactly as written stores nothing" (ADR 0005)
        -- was always supposed to mean, so clear it.
        UPDATE attempts
           SET as_cooked_version_id = NULL
         WHERE as_cooked_version_id IS NOT NULL
           AND as_cooked_version_id = version_id;

        DROP TABLE temp.refingerprint_thread;
        DROP TABLE temp.refingerprint_keep;
        DROP TABLE temp.refingerprint;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 30,
        description: "the name a Hand arrived under, for a Hand minted elsewhere (#67)",
        sql: r#"
        -- A Hand is a name and a permanent id (GLOSSARY.md, "Hand"). On the
        -- instance that minted it the name is looked up live, from `people`
        -- or `kitchens`, so renaming yourself reaches all your history at
        -- once. A Hand that arrived in a Bundle has no row in either: "anywhere
        -- else the name that arrived is all there will ever be" — and this is
        -- where that name is kept, so a received recipe's Thread and every
        -- reshare of it still say who wrote it.
        --
        -- Never a Hand this instance minted: a returning Bundle that carries
        -- one does not get to rename a Person or a Kitchen here.
        CREATE TABLE arrived_hands (
            hand_id TEXT PRIMARY KEY,
            name    TEXT NOT NULL
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 31,
        description: "when a cook last moved, and when a Shopping List was last written (#77)",
        sql: r#"
        -- **Where the cook is belongs to whoever moved last** (ADR 0010), and
        -- since #77 a move can arrive hours after it was made: a phone with no
        -- signal holds it and sends it when it can. So the moment of the last
        -- move is kept apart from `last_action_at`, which merely opening the
        -- screen on the iPad also refreshes. An older move arriving late is
        -- then told apart from a newer one, and never puts the cook back a
        -- step. NULL on every Attempt already written, which reads as "never
        -- moved", so the first move lands whenever it was made.
        ALTER TABLE attempts ADD COLUMN moved_at TEXT;

        -- The same rule for a Shopping List, kept on the Person because the
        -- list has no row of its own (migration 25): the last device to write
        -- the list wins, so a change written offline yesterday does not undo
        -- one written on the iPad this morning. NULL is a list nobody has
        -- written since this column arrived.
        ALTER TABLE people ADD COLUMN shopping_written_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 32,
        description: "a Branch's travelling id is unique per Kitchen, not per instance (#90)",
        sql: r#"
        -- **A Branch's id was two things at once** (#90, ADR 0020), and they
        -- only ever coincided on the instance that minted it: the id a Bundle
        -- carries, so the sender's next Bundle continues their Branch, and
        -- this instance's primary key for one Kitchen's copy of it. Since the
        -- key is instance-wide, one Branch id could be held by exactly one
        -- Kitchen here -- so Marc sending his pizza to two households on the
        -- same Kamosu reached only the first of them.
        --
        -- The two are separated here, under the two names GLOSSARY.md gives
        -- them. `id` stays the **local id**: every Operation, every URL and all
        -- five foreign keys into this table keep using it, and a received
        -- Branch gets a freshly minted one. `travelling_id` is the
        -- **travelling id**, and it is filled in ONLY on a Branch that arrived
        -- from somewhere else. NULL means "it travels under its own id", which
        -- is the truth of every Branch minted here, so this step fills nothing
        -- in and moves nothing: no Share Link, no Shopping List entry and no
        -- Import ledger row so much as notices.
        --
        -- That NULL is also what keeps the rule from rotting. A Branch minted
        -- here is written by three different INSERTs, and none of them has to
        -- remember this column: leaving it out is already correct. Reading goes
        -- through COALESCE(travelling_id, id), in the two places that care --
        -- writing a Bundle and receiving one.
        ALTER TABLE branches ADD COLUMN travelling_id TEXT;

        -- Unique per Kitchen rather than per instance, which is the whole
        -- point. Two Kitchens here may each hold Marc's Branch; one Kitchen
        -- holding it twice would leave his next Bundle no way to say which of
        -- the two it continues. Indexing the COALESCE rather than the bare
        -- column covers the Branches minted here too, where it repeats what
        -- the primary key already guarantees.
        CREATE UNIQUE INDEX branches_travelling_id_per_kitchen
            ON branches (COALESCE(travelling_id, id), kitchen_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 33,
        description: "a Shopping List entry outlives the recipe it names (#120)",
        sql: r#"
        -- **A recipe can now be deleted** (#120), and migration 25 wrote down
        -- what a Shopping List does when one is: the entry stays, keeps the
        -- name it was known by, contributes no rows, and says it can no longer
        -- be read (ADR 0024). `known_as` exists for exactly that sentence, and
        -- its comment names both ways a recipe becomes unreachable -- the
        -- Kitchen is no longer one this Person cooks in, "or the Branch is
        -- gone".
        --
        -- Only the first of those could happen, so nothing ever tested the
        -- second, and nothing noticed that the foreign key forbids it: with
        -- `foreign_keys` ON, deleting a Branch somebody has on their list
        -- fails the whole delete. The constraint and the intended behaviour
        -- cannot both stand, and the constraint is the one that was never
        -- decided -- it came in with the table because every other id column
        -- got one.
        --
        -- So the reference goes and the column stays. A `branch_id` here is
        -- now a Branch that may or may not still exist, which is precisely
        -- what the reading code has always assumed: the list resolves it
        -- through `branch_head`, treats "no Branch found" as unreadable, and
        -- falls back to `known_as`. Removing the entry instead would be the
        -- one outcome ADR 0024 rules out, because a thing that quietly
        -- disappears from a shopping list is a thing that does not get bought.
        --
        -- SQLite cannot drop one constraint, so the table is rebuilt. Nothing
        -- references `shopping_choices`, so the rename disturbs no other
        -- table's foreign keys, and the rows carry across unchanged.
        ALTER TABLE shopping_choices RENAME TO shopping_choices_before_33;

        CREATE TABLE shopping_choices (
            person_id  TEXT NOT NULL REFERENCES people(id),
            -- A Branch, never a Lineage and never a pinned Version (ADR 0024),
            -- and since #120 not necessarily one that still stands.
            branch_id  TEXT NOT NULL,
            shopping_yield TEXT,
            -- The name the recipe was known by when it was chosen, read once
            -- it can no longer be reached. See migration 25.
            known_as   TEXT NOT NULL,
            chosen_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (person_id, branch_id)
        );

        INSERT INTO shopping_choices
            (person_id, branch_id, shopping_yield, known_as, chosen_at)
            SELECT person_id, branch_id, shopping_yield, known_as, chosen_at
              FROM shopping_choices_before_33;

        DROP TABLE shopping_choices_before_33;

        -- The list's own query, as migration 25 wrote it: this Person's
        -- choosing, in the order they made it. Rebuilding the table drops its
        -- indexes with it.
        CREATE INDEX shopping_choices_by_person ON shopping_choices(person_id, chosen_at);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 34,
        description: "who uploaded a Photograph, so they can read it back (#99)",
        sql: r#"
        -- A Photograph is read by whoever can already see it: a Kitchen whose
        -- recipe shows it, a household whose cooking holds it, or the Person
        -- who uploaded it (#99). The last one is what this records. The writing
        -- screen shows a picture the moment its upload answers, long before a
        -- save names it anywhere, and without this row nobody could read it.
        --
        -- A table rather than a column on `photographs`, because storage is
        -- content-addressed: two Persons uploading the same picture get the
        -- same Photograph, and each must read it back. One column would hand
        -- it to whoever came first and break the second writer's screen.
        --
        -- Starts empty. A picture already on an instance is either attached
        -- to something or inside the orphan grace, and handing an old picture
        -- to a Person who never uploaded it here would be the leak this closes.
        CREATE TABLE photograph_uploads (
            hash        TEXT NOT NULL REFERENCES photographs(hash) ON DELETE CASCADE,
            person_id   TEXT NOT NULL REFERENCES people(id),
            uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (hash, person_id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 35,
        description: "deleting an account frees its Name (#101)",
        sql: r#"
        -- A name is a reminder, not an identity (ADR 0015): the permanent
        -- Person id is what keeps a deleted Marc's history apart from a new
        -- Marc's. So a deleted Person stops holding their name. A live or
        -- disabled one keeps it.
        --
        -- Narrowing the index rather than clearing the deleted rows' passwords
        -- frees every Name deleted before this step as well, with no row
        -- touched. It only ever drops rows from the index, so it cannot fail
        -- on a database that satisfied the old one.
        DROP INDEX people_login_names_unique;
        CREATE UNIQUE INDEX people_login_names_unique
            ON people(name) WHERE password_hash IS NOT NULL AND deleted = 0;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 36,
        description: "a recipe is written in a Cookbook and seen in a Kitchen (ADR 0041, #131)",
        sql: r#"
        -- A Cookbook: where a recipe belongs, and the circle that may change
        -- it (ADR 0041). `name` is NULL until a Co-author gives it one; until
        -- then it is named after its Co-authors, which is worked out when it is
        -- read rather than stored, so renaming a Person reaches it at once.
        -- Its Hand is what every Branch it starts records (ADR 0015).
        CREATE TABLE cookbooks (
            id         TEXT PRIMARY KEY,
            name       TEXT,
            hand_id    TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        -- Who writes in which Cookbook. Every Person has exactly one, which
        -- the index holds rather than the code remembering to.
        CREATE TABLE cookbook_authors (
            cookbook_id TEXT NOT NULL REFERENCES cookbooks(id),
            person_id   TEXT NOT NULL REFERENCES people(id),
            joined_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (cookbook_id, person_id)
        );
        CREATE UNIQUE INDEX cookbook_authors_one_each ON cookbook_authors(person_id);

        -- Every Hand a Cookbook answers to, and whose Cookbook minted it.
        -- `cookbooks.hand_id` is the one it writes new Branches under; this
        -- is how a Branch written under another one is still named after the
        -- Cookbook holding it (ADR 0015). Joining two Cookbooks brings the
        -- joiner's Hands along, and separating takes each Co-author's back,
        -- so what somebody wrote before they joined is theirs again after.
        CREATE TABLE cookbook_hands (
            hand_id     TEXT PRIMARY KEY,
            cookbook_id TEXT NOT NULL REFERENCES cookbooks(id),
            person_id   TEXT REFERENCES people(id)
        );

        -- A Cookbook Invite: the one-use link a Co-author mints to write one
        -- Cookbook with somebody (#131, screen choice 2). Spent when opened
        -- and accepted, or ended when its maker cancels it; stored hashed,
        -- like every Secret (ADR 0031).
        CREATE TABLE cookbook_invites (
            id          TEXT PRIMARY KEY,
            secret_hash TEXT NOT NULL UNIQUE,
            cookbook_id TEXT NOT NULL REFERENCES cookbooks(id),
            created_by  TEXT NOT NULL REFERENCES people(id),
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            used_at     TEXT,
            used_by     TEXT REFERENCES people(id),
            ended_at    TEXT
        );

        -- The Branch, held by a Cookbook instead of a Kitchen. Three new facts:
        --
        -- `name` is the name of a Branch started beside your own on purpose
        -- ("Vegetarian"), and NULL on every other; one Cookbook keeps at most
        -- one unnamed Branch of a Lineage in each Language, which the code
        -- holds when it starts one.
        --
        -- `started_by` is the Person who brought the Branch into being here:
        -- who wrote it, copied it, imported it or received it. It decides who
        -- keeps the Branch itself when Co-authors separate (#131, question 7).
        --
        -- `arrived` is 1 on a Branch somebody else wrote that reached this
        -- Cookbook in a Bundle or from a Share Link. It sits in the Cookbook
        -- under the sender's Hand, and changing it starts a Branch of your own
        -- rather than writing on theirs (ADR 0020). Kitchens told these apart
        -- by comparing Hands; a Cookbook's Hand can be one of several once two
        -- have been joined, so it is said once, here.
        --
        -- `copied_from` names the Branch this one was copied from when two
        -- people parted: a Co-author leaving a Cookbook, or a Kitchen member
        -- keeping what they cooked. Should the two write together again, a
        -- copy nobody has changed since is the same Branch twice, and folds
        -- back into the one it came from, whatever each has since been named.
        CREATE TABLE branches_new (
            id              TEXT PRIMARY KEY,
            lineage_id      TEXT NOT NULL REFERENCES lineages(id),
            cookbook_id     TEXT NOT NULL REFERENCES cookbooks(id),
            hand_id         TEXT NOT NULL,
            language        TEXT NOT NULL,
            origin_address  TEXT,
            signature       TEXT,
            head_version_id TEXT NOT NULL REFERENCES versions(id),
            created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            travelling_id   TEXT,
            name            TEXT,
            started_by      TEXT REFERENCES people(id),
            arrived         INTEGER NOT NULL DEFAULT 0,
            copied_from     TEXT
        );

        -- Tags, Related Recipes and the import ledger move with the recipes,
        -- into the Cookbook (#131, question 3; ADR 0041).
        CREATE TABLE tags_new (
            id          TEXT PRIMARY KEY,
            cookbook_id TEXT NOT NULL REFERENCES cookbooks(id),
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE TABLE tag_names_new (
            tag_id      TEXT NOT NULL REFERENCES tags(id),
            cookbook_id TEXT NOT NULL REFERENCES cookbooks(id),
            language    TEXT NOT NULL,
            name        TEXT NOT NULL,
            name_folded TEXT NOT NULL,
            PRIMARY KEY (tag_id, language)
        );
        CREATE TABLE related_recipes_new (
            cookbook_id    TEXT NOT NULL REFERENCES cookbooks(id),
            lineage_a_id   TEXT NOT NULL REFERENCES lineages(id),
            lineage_b_id   TEXT NOT NULL REFERENCES lineages(id),
            lineage_a_name TEXT NOT NULL,
            lineage_b_name TEXT NOT NULL,
            created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (cookbook_id, lineage_a_id, lineage_b_id),
            CHECK (lineage_a_id < lineage_b_id)
        );
        CREATE TABLE imports_new (
            id          TEXT PRIMARY KEY,
            cookbook_id TEXT NOT NULL REFERENCES cookbooks(id),
            source_kind TEXT NOT NULL,
            created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            UNIQUE (cookbook_id, source_kind)
        );
        "#,
        foreign_keys_off: true,
        then: Some(crate::cookbook_migration::move_to_cookbooks),
    },
    Migration {
        version: 37,
        description: "a deleted Kitchen's Hand keeps its name (#129)",
        sql: r#"
        -- Deleting a Kitchen moves the name of the Hand it once wrote under
        -- here, since no `kitchens` row names it any more (#129). That Hand
        -- was still minted on this instance, so a returning Bundle that
        -- carries it does not get to rename it: the one exception to this
        -- table holding only names that arrived.
        ALTER TABLE arrived_hands ADD COLUMN minted_here INTEGER NOT NULL DEFAULT 0;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 38,
        description: "a Share Link keeps its address readable (#171)",
        sql: r#"
        -- A Share Link's Secret, kept as it was minted so the share screen can
        -- show the address for as long as the link lives (#171, ADR 0031 as
        -- amended). A link grants reading one recipe, and whoever holds this
        -- file already holds every recipe a link could open (ADR 0028), so a
        -- hash here protects nothing. Every other Secret stays hashed.
        --
        -- Null on every row written before, whose Secret was never kept: those
        -- links go on opening by `secret_hash`, and the screen says why it has
        -- no address to show. A visitor is still looked up by the hash alone.
        ALTER TABLE share_links ADD COLUMN secret TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 39,
        description: "a Cookbook join waits for everyone it joins (#135)",
        sql: r#"
        -- A Cookbook Invite accepted by someone who already writes with others,
        -- or sent from a Cookbook that already has several writers, joins
        -- nothing yet (#135, choice C). It waits here until every Co-author of
        -- both Cookbooks has said yes. Who still has to answer is never
        -- stored: it is everyone writing either Cookbook now, less the sender,
        -- the acceptor and whoever is in `cookbook_join_answers`, so someone
        -- leaving meanwhile simply stops being asked.
        --
        -- `refused_by` is who said no, and `ended_at` when the join stopped
        -- waiting for any reason. A join that went ahead leaves no row: the
        -- Cookbook it came from is gone, and these rows with it.
        CREATE TABLE cookbook_joins (
            id            TEXT PRIMARY KEY,
            invite_id     TEXT NOT NULL REFERENCES cookbook_invites(id),
            from_cookbook TEXT NOT NULL REFERENCES cookbooks(id),
            into_cookbook TEXT NOT NULL REFERENCES cookbooks(id),
            accepted_by   TEXT NOT NULL REFERENCES people(id),
            created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            refused_by    TEXT REFERENCES people(id),
            ended_at      TEXT
        );
        CREATE INDEX cookbook_joins_from ON cookbook_joins(from_cookbook);
        CREATE INDEX cookbook_joins_into ON cookbook_joins(into_cookbook);

        -- Every yes a waiting join has had, beyond the two it started with.
        CREATE TABLE cookbook_join_answers (
            join_id     TEXT NOT NULL REFERENCES cookbook_joins(id) ON DELETE CASCADE,
            person_id   TEXT NOT NULL REFERENCES people(id),
            answered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (join_id, person_id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 40,
        description: "a Food answers to several names in one Language (#179)",
        sql: r#"
        -- A Food's names, now any number per Language (#179): "œufs" and
        -- "œuf" are both the eggs, and a line naming either reads as them.
        -- Matching stays exact (ADR 0022); what changed is that a Food may
        -- hold both words instead of one. The key is the folded word, so a
        -- Food never holds the same name twice. `position` orders a Food's
        -- names: within a Language, the lowest is the one shown to a reader.
        -- Every name already held is the only one in its Language, so it
        -- starts at 0 and keeps being the one shown.
        CREATE TABLE food_names_new (
            food_id     TEXT NOT NULL REFERENCES foods(id),
            language    TEXT NOT NULL,
            name        TEXT NOT NULL,
            name_folded TEXT NOT NULL,
            position    INTEGER NOT NULL,
            PRIMARY KEY (food_id, language, name_folded)
        );
        INSERT INTO food_names_new (food_id, language, name, name_folded, position)
            SELECT food_id, language, name, name_folded, 0 FROM food_names;
        DROP TABLE food_names;
        ALTER TABLE food_names_new RENAME TO food_names;
        CREATE INDEX food_names_by_word ON food_names(language, name_folded);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 41,
        description: "a Reading remembers whether a person set it (#166)",
        sql: r#"
        -- Whether a person set this Reading rather than the reader (#166).
        -- A re-read of the library replaces only the reader's own work, so a
        -- correction has to be told apart from it. Nothing recorded that
        -- before now, so what is already here is guessed (the choice
        -- of 27 September 2026). A Component is always a person's: the
        -- reader never names a Lineage. Otherwise, a Reading changed more
        -- than a second after its Version was written is the trace
        -- `set_reading` leaves; the reader writes inside the save itself, and
        -- on production every one of its rows landed within a quarter of a
        -- second. The Rust half follows a correction a later save carried
        -- forward, whose timestamp is the save's.
        ALTER TABLE readings ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 0;
        UPDATE readings SET by_hand = 1
         WHERE lineage_id IS NOT NULL
            OR (julianday(updated_at)
                - julianday((SELECT created_at FROM versions WHERE versions.id = readings.version_id)))
               * 86400 > 1;
        "#,
        then: Some(carry_hand_readings_forward),
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 42,
        description: "Runner Keys: a Secret that acts as no Person (#260)",
        sql: r#"
        -- A Runner Key: the Secret an Operator mints for a Runner (ADR 0048).
        -- It belongs to the instance and names no Person, which is why it has
        -- a table of its own and no person_id. Stored hashed, shown once at
        -- minting, revoked and never on a clock (ADR 0031).
        -- `last_used_at` is any call the Key was presented on, as for every
        -- Secret. `last_asked_at` is the last time it asked for work, which is
        -- what tells a quiet day from a Runner that has stopped.
        CREATE TABLE runner_keys (
            id            TEXT PRIMARY KEY,
            secret_hash   TEXT NOT NULL UNIQUE,
            name          TEXT NOT NULL,
            revoked       INTEGER NOT NULL DEFAULT 0,
            created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            last_used_at  TEXT,
            last_asked_at TEXT
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 43,
        description: "an agent's Job: one that waits for a Runner (#261)",
        sql: r#"
        -- What makes a Job an agent's (ADR 0048): Kamosu does not do the work,
        -- so the Job sits in neither lane and a restart leaves it as it was.
        -- A row here is the whole of that mark, and every other fact about
        -- the Job is in `jobs` as for any Job.
        -- `branch_id` is the recipe the Job is for. It is kept after the
        -- recipe is deleted, so it is no foreign key.
        -- `link` is the page the agent reads.
        CREATE TABLE agent_jobs (
            job_id    TEXT PRIMARY KEY REFERENCES jobs(id),
            branch_id TEXT NOT NULL,
            link      TEXT NOT NULL
        );
        CREATE INDEX agent_jobs_by_branch ON agent_jobs(branch_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 44,
        description: "an agent's Job: which Runner holds it and how it ended (#262)",
        sql: r#"
        -- `held_by` is the Runner Key that took the Job. A Job is held while
        -- it is running and this names a Key: one Runner at a time, and a
        -- Runner one Job at a time. It stays after the Job ends, as the
        -- record of who did the work.
        -- `outcome` is how the Runner said the Job ended: 'completed',
        -- 'failed' when something went wrong on the way, or
        -- 'could_not_be_read' when the agent says the thing holds no recipe.
        -- Both of the last two end the Job as failed in `jobs`, and this is
        -- what tells them apart. It is null on a Job that ended some other
        -- way, such as its recipe being deleted.
        -- `report` is the agent's own report as JSON: what it left undone,
        -- what it was unsure of, likely duplicates and the Foods its
        -- corrections left unused.
        ALTER TABLE agent_jobs ADD COLUMN held_by TEXT;
        ALTER TABLE agent_jobs ADD COLUMN outcome TEXT;
        ALTER TABLE agent_jobs ADD COLUMN report  TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 45,
        description: "an agent's Job: its Job Key (#263)",
        sql: r#"
        -- `job_key_hash` is the hash of the Job Key handed to the Runner with
        -- the Job (ADR 0048). The Secret itself is shown once and stored
        -- nowhere (ADR 0031). It names the Person who asked for the Job only
        -- while the Job is running, so it is spent when the Job ends, however
        -- it ends, with nothing to clear. It is null until a Runner takes the
        -- Job, and a Runner taking the Job again replaces it.
        ALTER TABLE agent_jobs ADD COLUMN job_key_hash TEXT;
        CREATE UNIQUE INDEX agent_jobs_by_job_key ON agent_jobs(job_key_hash)
            WHERE job_key_hash IS NOT NULL;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 46,
        description: "which agent's Job wrote a Version (#265)",
        sql: r#"
        -- `job_id` is the agent's Job whose Job Key saved this row, and null
        -- on every row a Session or an Access Key saved. It is what lets a
        -- Job's saves shape one Version and keeps anybody else's save out of
        -- it (ADR 0048). Local only, as `access_key_id` is: it is no part of
        -- the recipe, so it is in no fingerprint and no Bundle. The Job may
        -- since have been forgotten, so it is no foreign key.
        ALTER TABLE branch_versions ADD COLUMN job_id TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 47,
        description: "an agent's Job: the hold's deadline, its tries, and a Job Key for each ask (#266)",
        sql: r#"
        -- `held_until` is the deadline of the hold on a Job that is being
        -- worked. The Runner renews it, and a Job whose deadline has passed
        -- goes back to waiting. It is null on a Job nobody holds. A Job held
        -- when this migration runs was taken by a Runner that renews nothing,
        -- so its deadline is now.
        -- `tries` counts the times the Job was taken and did not finish: the
        -- hold lapsed, or the Runner reported it failed. A Job that reaches
        -- the limit ends as failed.
        ALTER TABLE agent_jobs ADD COLUMN held_until TEXT;
        ALTER TABLE agent_jobs ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
        UPDATE agent_jobs SET held_until = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE job_id IN (SELECT id FROM jobs WHERE status = 'running');

        -- A Job Key, hashed: one for each ask that was handed the Job. A Job
        -- can have several, because the Job Key of a hold that lapsed is not
        -- spent by the clock (ADR 0031) and the next Runner is handed its
        -- own. Each names the Person who asked for the Job until the Job
        -- ends, so all of them are spent then with nothing to clear.
        -- `runner_key_id` is the Runner Key it was handed to, and `ask` is
        -- that ask's mark: the same ask sent again replaces its Job Key, and
        -- revoking a Runner Key takes its Job Keys with it.
        CREATE TABLE job_keys (
            secret_hash   TEXT PRIMARY KEY,
            job_id        TEXT NOT NULL REFERENCES jobs(id),
            runner_key_id TEXT NOT NULL,
            ask           TEXT NOT NULL
        );
        CREATE INDEX job_keys_by_job ON job_keys(job_id);
        INSERT INTO job_keys (secret_hash, job_id, runner_key_id, ask)
            SELECT job_key_hash, job_id, held_by, '' FROM agent_jobs
             WHERE job_key_hash IS NOT NULL AND held_by IS NOT NULL;
        DROP INDEX agent_jobs_by_job_key;
        ALTER TABLE agent_jobs DROP COLUMN job_key_hash;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 48,
        description: "an agent's Job that reads an Original and creates its recipe (#269)",
        sql: r#"
        -- An agent's Job may read an Original rather than a link: pasted
        -- text, a PDF or a picture, kept as a file under the data directory
        -- and never in this database (ADR 0048). Such a Job waits with no
        -- recipe, since the agent creates it.
        -- `branch_id` is null until the Job's recipe exists, and is set once.
        -- `link` is null on a Job that reads an Original.
        -- `original` is what kind of Original the Job reads: 'pasted_text',
        -- 'pdf' or 'picture'. Null on a Job that reads a link. The file
        -- itself is named by the Job's id.
        -- SQLite cannot drop a NOT NULL, so the table is made again.
        CREATE TABLE agent_jobs_48 (
            job_id     TEXT PRIMARY KEY REFERENCES jobs(id),
            branch_id  TEXT,
            link       TEXT,
            held_by    TEXT,
            outcome    TEXT,
            report     TEXT,
            held_until TEXT,
            tries      INTEGER NOT NULL DEFAULT 0,
            original   TEXT,
            CHECK ((link IS NULL) <> (original IS NULL))
        );
        INSERT INTO agent_jobs_48
               (job_id, branch_id, link, held_by, outcome, report, held_until, tries)
        SELECT job_id, branch_id, link, held_by, outcome, report, held_until, tries
          FROM agent_jobs;
        DROP TABLE agent_jobs;
        ALTER TABLE agent_jobs_48 RENAME TO agent_jobs;
        CREATE INDEX agent_jobs_by_branch ON agent_jobs(branch_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 49,
        description: "when a Job's Original was deleted (#270)",
        sql: r#"
        -- An Original is deleted 30 days after its Job ended (ADR 0048).
        -- `original_deleted_at` is when, null while the file is kept. The
        -- row keeps `original`, so Kamosu still knows what the Job read.
        ALTER TABLE agent_jobs ADD COLUMN original_deleted_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 50,
        description: "a file handed to an agent is known again by its contents (#271)",
        sql: r#"
        -- `original_digest` is the SHA-256 of a PDF or a picture as it was
        -- handed over, in hex. It is the foreign id the Import's ledger
        -- names the recipe by once the agent has created it, and it finds a
        -- Job that still waits on the same file. Null on pasted text, which
        -- is not matched, and on a Job that reads a link.
        ALTER TABLE agent_jobs ADD COLUMN original_digest TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 51,
        description: "a Language guessed for a bare recipe is set by the first text that says one (#321)",
        sql: r#"
        -- 1 while the Branch's Language is the writer's own, taken because
        -- its text was too short to read one out of and nobody stated one.
        -- The first save whose text says a Language sets it and clears this.
        -- Every Branch already here counts as stated: nothing recorded which
        -- of them were guesses.
        ALTER TABLE branches ADD COLUMN language_guessed INTEGER NOT NULL DEFAULT 0;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 52,
        description: "a Version a Bundle carried is no longer being shaped (#328)",
        sql: r#"
        -- 1 once a Bundle has carried this row's Version away as its
        -- Branch's head, through the app or a Share Link. A save after that
        -- starts a new Version rather than collapsing into the one that
        -- left, whose chain the receiver now holds. Every row already here
        -- counts as never carried: nothing recorded an export.
        ALTER TABLE branch_versions ADD COLUMN bundled INTEGER NOT NULL DEFAULT 0;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 53,
        description: "the agent's house notes, an Operator's own (#344)",
        sql: r#"
        -- What an Operator adds to the end of the agent's instructions,
        -- handed over with each Job. Null until one writes some, and again
        -- once they are emptied. Who saved them last and when stay set
        -- after emptying, which is when they were taken away.
        ALTER TABLE instance_setup ADD COLUMN agent_house_notes TEXT;
        ALTER TABLE instance_setup ADD COLUMN house_notes_saved_by TEXT REFERENCES people(id);
        ALTER TABLE instance_setup ADD COLUMN house_notes_saved_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 54,
        description: "an Access Key acts as Operator only when minted to (#369)",
        sql: r#"
        -- Until now every Access Key an Operator minted carried the Operator's
        -- powers. From here a key carries them only when it was minted as an
        -- Operator key, and loses them for good when its Person stops being an
        -- Operator. A key minted before this keeps what it could do, so every
        -- live key of a Person who is an Operator today is an Operator key.
        ALTER TABLE access_keys ADD COLUMN acts_as_operator INTEGER NOT NULL DEFAULT 0;
        UPDATE access_keys SET acts_as_operator = 1
         WHERE person_id IN (SELECT id FROM people WHERE is_operator = 1);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 55,
        description: "passkeys (#370)",
        sql: r#"
        -- A Person's passkeys. `rp_id` is the public address's host when the
        -- passkey was made: it works there and nowhere else, so a passkey
        -- outlives a change of address and works again if the address comes
        -- back. `passkey` is what the WebAuthn library keeps of it, the
        -- public key and its counter, as JSON. Nothing in it is a secret.
        CREATE TABLE passkeys (
            id            TEXT PRIMARY KEY,
            person_id     TEXT NOT NULL REFERENCES people(id),
            name          TEXT NOT NULL,
            rp_id         TEXT NOT NULL,
            credential_id BLOB NOT NULL,
            passkey       TEXT NOT NULL,
            created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            last_used_at  TEXT,
            UNIQUE (rp_id, credential_id)
        );
        CREATE INDEX passkeys_of_a_person ON passkeys(person_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 56,
        description: "a count of wrong passwords is forgotten after an hour (#373)",
        sql: r#"
        -- When a name last had a wrong password. A count whose last miss is
        -- an hour old is deleted, whether or not anyone holds the name, so
        -- made-up names tried by a stranger are not kept for good. A count
        -- kept from before this starts its hour now.
        ALTER TABLE login_failures ADD COLUMN last_failed_at TEXT;
        UPDATE login_failures SET last_failed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
        CREATE INDEX login_failures_by_age ON login_failures(last_failed_at);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 57,
        description: "an index build notes which recipe it is embedding (#389)",
        sql: r#"
        -- The recipe or Attempt an index build has handed to the model, by id
        -- and embedding space, cleared once its rows are written. One still
        -- here when a build starts is one the last build never finished: the
        -- process died inside the model, and a start that keeps dying on it
        -- says so in the log. A Backup taken mid-build carries it too, so the
        -- first build after restoring one says so once, for a build that did
        -- stop there.
        ALTER TABLE meaning_search ADD COLUMN embedding_now TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 58,
        description: "the Security Record (#371)",
        sql: r#"
        -- What happened at the doors: signing in, wrong passwords, keys,
        -- Sessions and passkeys in a Person's own record (`account_id`), and
        -- changes to the instance in every Operator's (`for_operators`).
        -- `by_id` is the Person who acted and `subject_id` the one acted on.
        -- The Credential is named as it was called then, and `detail` is
        -- JSON, null when the event says nothing more. A run of wrong
        -- passwords, or a crowd at the sign-in, is one row whose `count`
        -- grows from `first_at` to `at`. Kept 90 days, swept daily.
        CREATE TABLE security_record (
            id              INTEGER PRIMARY KEY,
            event           TEXT NOT NULL,
            for_operators   INTEGER NOT NULL,
            account_id      TEXT REFERENCES people(id),
            by_id           TEXT REFERENCES people(id),
            subject_id      TEXT REFERENCES people(id),
            credential_kind TEXT,
            credential_name TEXT,
            detail          TEXT,
            count           INTEGER NOT NULL DEFAULT 1,
            first_at        TEXT NOT NULL,
            at              TEXT NOT NULL
        );
        CREATE INDEX security_record_of_an_account ON security_record(account_id, at);
        CREATE INDEX security_record_by_age ON security_record(for_operators, at);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 59,
        description: "a Runner Key names the Person who minted it (#378)",
        sql: r#"
        -- The Person whose Credential minted the key, so a recovery link
        -- used on that account ends it. Null on every key minted before
        -- this, whose maker nobody wrote down: those end on any Operator's
        -- recovery instead.
        ALTER TABLE runner_keys ADD COLUMN minted_by TEXT REFERENCES people(id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 60,
        description: "Meaning Search remembers a recipe with nothing to embed (#391)",
        sql: r#"
        -- A Branch whose head Version Meaning Search looked at and found
        -- nothing in to embed: a title and no ingredients, steps or Note. It
        -- writes no meaning_vectors row, so without this it is owed on every
        -- pass and the index never says it has caught up. Derived like the
        -- vectors, and pruned with them: a row whose Branch is gone, whose
        -- head has moved or whose embedding space is not today's goes.
        CREATE TABLE meaning_nothing_to_embed (
            branch_id       TEXT NOT NULL,
            version_id      TEXT NOT NULL,
            embedding_space TEXT NOT NULL,
            PRIMARY KEY (branch_id, version_id, embedding_space)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 61,
        description: "which cooking another app recorded made which Attempt (#418)",
        sql: r#"
        -- An Import from another app's file may bring its cooking history as
        -- finished Attempts (ADR 0053), each from one record of the app's,
        -- named by the app's own id for it. One row per record the Import has
        -- brought in, so the same file imported again adds none twice, and the
        -- ledger's own Import is what it hangs from: forgetting the Import
        -- forgets these too. An Attempt its cook deleted keeps its row, with
        -- no Attempt, so importing again never brings it back. `branch_id` is
        -- the recipe it was cooked from, whose rows go with it when it moves
        -- to another Cookbook, as its ledger row does.
        CREATE TABLE imported_attempts (
            import_id   TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
            foreign_id  TEXT NOT NULL,
            branch_id   TEXT NOT NULL,
            attempt_id  TEXT REFERENCES attempts(id) ON DELETE SET NULL,
            PRIMARY KEY (import_id, foreign_id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 62,
        description: "a Step's Ingredient Lines corrected by hand (#439, ADR 0054)",
        sql: r#"
        -- Which Ingredient Lines a Step uses is worked out on every read
        -- (`step_uses.rs`). A row here is a person's correction of it, for
        -- one Step of one Version: `uses` is a JSON list of line indexes,
        -- empty for a Step that uses none. A save carries it onto the next
        -- Version while the Step and every line it names stay word for word
        -- as they were, as a Reading is carried, and drops it otherwise.
        CREATE TABLE step_uses_by_hand (
            version_id  TEXT NOT NULL REFERENCES versions(id),
            step_index  INTEGER NOT NULL,
            uses        TEXT NOT NULL,
            updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (version_id, step_index)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 63,
        description: "a phone shares into Kamosu: the Add-only key and several pictures (#452, ADR 0055)",
        sql: r#"
        -- An Add-only key may call only what its declarations mark for it.
        -- It and a Session each keep whether what they share goes to the
        -- agent every time, or only what Kamosu cannot read alone.
        ALTER TABLE access_keys ADD COLUMN add_only INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE access_keys ADD COLUMN everything_to_agent INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE sessions ADD COLUMN everything_to_agent INTEGER NOT NULL DEFAULT 0;
        -- Which refusal a failed Job ended with, where it is one that has a
        -- name (`OpError::reason`), so that `add_this` can say it in the
        -- asker's own words.
        ALTER TABLE jobs ADD COLUMN error_reason TEXT;
        -- How many files an Original is: several pictures are the pages of
        -- one recipe, kept as `<job_id>`, `<job_id>.2`, `<job_id>.3`, in
        -- order. Every Original before this one is one file.
        ALTER TABLE agent_jobs ADD COLUMN original_pages INTEGER NOT NULL DEFAULT 1;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 64,
        description: "a Kitchen invite as a link, and an Operator's Invite into a Kitchen (#469)",
        sql: r#"
        -- A Kitchen Invite's link can be cancelled before anybody opens it,
        -- as a Cookbook Invite's can.
        ALTER TABLE kitchen_invites ADD COLUMN ended_at TEXT;
        -- The Kitchen an Operator's Invite brings its newcomer into, where it
        -- names one. Every Invite before this one names none.
        ALTER TABLE account_links ADD COLUMN kitchen_id TEXT REFERENCES kitchens(id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 65,
        description: "the ledger knows a video by its post, not by the code on its link (#464)",
        sql: r#"
        -- A link is now landed under what it is matched by. Where one video
        -- was landed twice under two codes the first row takes that name, and
        -- the second, which nothing asks for again, stays as it was. A
        -- recipe's Source is left alone: it is part of its Version's id.
        UPDATE OR IGNORE import_ledger SET foreign_id = link_identity(foreign_id)
         WHERE import_id IN (SELECT id FROM imports WHERE source_kind = 'web');
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 66,
        description: "the Meal Plan: a recipe planned on a day (#486, ADR 0058)",
        sql: r#"
        -- A **Planned Meal**: one recipe a Person means to cook on one day.
        -- The plan is these rows keyed on the Person, as the Shopping List is
        -- its choosing (ADR 0024): one plan each, unnamed and always there,
        -- read by nobody else.
        CREATE TABLE planned_meals (
            -- Minted by the server, or by a phone with no network (#77), so a
            -- write held offline can name the meal it planned.
            id         TEXT PRIMARY KEY,
            person_id  TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
            -- A Branch at its newest Version, never pinned, and not
            -- necessarily one that still stands: a deleted recipe stays on the
            -- plan under `known_as`, as a Shopping List entry does.
            branch_id  TEXT NOT NULL,
            -- A calendar date, YYYY-MM-DD, with no time and no time zone: the
            -- day the cook means wherever they are.
            day        TEXT NOT NULL,
            -- Its place among the day's Planned Meals, in the order put there.
            position   INTEGER NOT NULL,
            -- The Yield planned, as `shopping_choices.shopping_yield` holds
            -- one: {"amount", "noun"}, an empty noun a multiplier. NULL is the
            -- recipe as written.
            planned_yield TEXT,
            -- The name it was known by, read once it can no longer be.
            known_as   TEXT NOT NULL,
            planned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        CREATE INDEX planned_meals_by_day ON planned_meals(person_id, day, position);
        CREATE INDEX planned_meals_by_branch ON planned_meals(branch_id);

        -- The plan's own clock, as `shopping_written_at` is the list's: a
        -- write made offline and sent after a later one changes nothing.
        ALTER TABLE people ADD COLUMN plan_written_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 67,
        description: "a Planned Meal on a week with no day, and written words on the plan (#487)",
        sql: r#"
        -- A Planned Meal now stands on a day or on a week with no day, the
        -- week held by its Monday, and is a recipe or a few written words.
        -- Two columns lose NOT NULL, which SQLite cannot drop, so the table is
        -- rebuilt. Nothing references `planned_meals`, and every row carries
        -- across onto the week its day is in.
        CREATE TABLE planned_meals_67 (
            id         TEXT PRIMARY KEY,
            person_id  TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
            -- The recipe, as before; NULL where the meal is written words.
            branch_id  TEXT,
            -- Written words ("leftovers", "eating out"), kept exactly as
            -- written and never read, as a Loose Item is. NULL for a recipe.
            words      TEXT,
            -- The Monday of the week it stands in.
            week       TEXT NOT NULL,
            -- The day, or NULL for any day of the week.
            day        TEXT,
            -- Its place in its list: the day's, or the week's with no day.
            position   INTEGER NOT NULL,
            planned_yield TEXT,
            -- The name a recipe was known by. NULL for written words.
            known_as   TEXT,
            planned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            CHECK ((branch_id IS NULL) <> (words IS NULL)),
            CHECK ((branch_id IS NULL) = (known_as IS NULL))
        );

        INSERT INTO planned_meals_67
            (id, person_id, branch_id, words, week, day, position, planned_yield, known_as, planned_at)
        SELECT id, person_id, branch_id, NULL,
               date(day, '-' || ((CAST(strftime('%w', day) AS INTEGER) + 6) % 7) || ' days'),
               day, position, planned_yield, known_as, planned_at
          FROM planned_meals;

        DROP TABLE planned_meals;
        ALTER TABLE planned_meals_67 RENAME TO planned_meals;

        CREATE INDEX planned_meals_by_week ON planned_meals(person_id, week, day, position);
        CREATE INDEX planned_meals_by_branch ON planned_meals(branch_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 68,
        description: "what a Planned Meal last sent to the Shopping List (#488)",
        sql: r#"
        -- How much of its recipe a Planned Meal last sent to the Shopping
        -- List, as a factor of the recipe as written, and when. NULL is never
        -- sent. Emptying the list leaves both as they are: they say what was
        -- sent, never what the list holds now.
        ALTER TABLE planned_meals ADD COLUMN sent_factor REAL;
        ALTER TABLE planned_meals ADD COLUMN sent_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 69,
        description: "a Person's Calendar Link (#491)",
        sql: r#"
        -- The private address a cook gives their phone's calendar app, which
        -- reads their Meal Plan with it and no sign-in. The Secret is kept
        -- by its hash alone and shown once (ADR 0031). A Person has one live
        -- link at most: making one ends the one before, and an ended row
        -- stays, dead.
        CREATE TABLE calendar_links (
            id           TEXT PRIMARY KEY,
            person_id    TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
            secret_hash  TEXT NOT NULL UNIQUE,
            made_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            -- When a calendar app last fetched it, so the cook can see it works.
            last_read_at TEXT,
            ended_at     TEXT
        );
        CREATE UNIQUE INDEX calendar_links_one_live
            ON calendar_links(person_id) WHERE ended_at IS NULL;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 70,
        description: "which entry of another app's meal plan made which Planned Meal (#492)",
        sql: r#"
        -- An Import from a Mealie backup brings the household's meal plan
        -- into the importing Person's own plan. One row per entry a Person
        -- has had planned from an app's file, keyed on the Person as the plan
        -- is, and on the app, never on a Cookbook's Import: the same file
        -- imported again by the same Person plans none twice, whichever
        -- Cookbook it lands in or has since joined or left, and a Co-author
        -- importing it into their own plan still has theirs. `foreign_id` is
        -- the app's own name for the entry, unique beyond one instance of
        -- the app. A Planned Meal taken off the plan keeps its row, so
        -- importing again never puts it back.
        CREATE TABLE imported_planned_meals (
            person_id       TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
            source_kind     TEXT NOT NULL,
            foreign_id      TEXT NOT NULL,
            planned_meal_id TEXT NOT NULL,
            PRIMARY KEY (person_id, source_kind, foreign_id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 71,
        description: "an id for each Invite and recovery link, to revoke it by (#535)",
        sql: r#"
        -- An Operator sees the live Invites and recovery links and revokes
        -- each one (ADR 0031). A link is kept by its Secret's hash, which is
        -- never shown, so each gets an id of its own to be named by. Every
        -- row written from here on is given one by Kamosu.
        ALTER TABLE account_links ADD COLUMN id TEXT;
        UPDATE account_links SET id = 'al_' || lower(hex(randomblob(8)));
        CREATE UNIQUE INDEX account_links_id ON account_links(id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 72,
        description: "the Versions a collapse replaced, for a start held offline (#548)",
        sql: r#"
        -- A collapse rewrites the head row in place, so the Version it
        -- replaced leaves no trace on the chain. A phone that cached it can
        -- still send a start pinned to it. Each row says which place on the
        -- Branch's chain the folded Version held, and whatever holds that
        -- place now is the Version the cooking counts for. Local
        -- bookkeeping: no Version's content, so no fingerprint, moves.
        CREATE TABLE folded_versions (
            branch_id  TEXT NOT NULL REFERENCES branches(id),
            version_id TEXT NOT NULL,
            sequence   INTEGER NOT NULL,
            PRIMARY KEY (branch_id, version_id)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 73,
        description: "the Branch a Translation was started from (#517)",
        sql: r#"
        -- A Translation names the Version it renders, and a Variation shares
        -- its head Version with the Branch it grew from until either moves,
        -- so the Version alone cannot say which of the two was translated.
        -- `start_translation` writes the Branch it was called on here. Empty
        -- on every Translation made before, and on one that arrived alone in
        -- a Bundle: those keep the old lookup, the oldest Branch holding the
        -- Version. No reference constraint, so a deleted source leaves a
        -- dangling id that the lookup passes over. A row about a Branch, not
        -- a Version's content, so no fingerprint moves.
        ALTER TABLE branches ADD COLUMN translated_from_branch_id TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 74,
        description: "when a cooking's note, rating and Photographs were last written (#537)",
        sql: r#"
        -- The last one written is what the cook said, as migration 31 made it
        -- for where the cook is and the Shopping List: a note a phone held
        -- with no network and sent after the iPad rewrote it is older, and
        -- changes nothing. Each of the three on its own, so a rating held
        -- offline still lands beside a newer note. NULL on every Attempt
        -- already written, which reads as "never written", so the next write
        -- lands whenever it was made.
        ALTER TABLE attempts ADD COLUMN note_written_at TEXT;
        ALTER TABLE attempts ADD COLUMN rating_written_at TEXT;
        ALTER TABLE attempts ADD COLUMN photographs_written_at TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 75,
        description: "which Access Key asked for a Job (#539)",
        sql: r#"
        -- Revoking an Add-only key cancels the Jobs it started, waiting or
        -- held by a Runner, so a key taken from a phone stops spending the
        -- moment it is revoked. NULL on every Job already written, and on
        -- one asked for with a Session, a Job Key or by nobody.
        ALTER TABLE jobs ADD COLUMN access_key_id TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 76,
        description: "one cooking written from two devices keeps what each did last (#833)",
        sql: r#"
        -- When the As Cooked was last written: one a phone held with no
        -- network and sent after the iPad rewrote it is older, and changes
        -- nothing, as a note or a rating already does (migration 74). NULL on
        -- every Attempt already written, so the next write lands.
        ALTER TABLE attempts ADD COLUMN as_cooked_written_at TEXT;

        -- A cooking a phone did whole with no network, whose start arrives
        -- after another device began a cooking of the same dish, is a cooking
        -- of its own. Only one may be In Progress, so it is written finished
        -- at once, at the moment the phone finished it, and this holds that
        -- moment until the phone's own finish arrives: the moves it made
        -- before then, sent between the two, still land. NULL on every other.
        ALTER TABLE attempts ADD COLUMN finish_awaited_at TEXT;

        -- Every cooking thrown away, by id, so a start the phone sends again
        -- after never hearing the answer does not bring it back.
        CREATE TABLE deleted_attempts (
            id          TEXT PRIMARY KEY,
            person_id   TEXT NOT NULL,
            deleted_at  TEXT NOT NULL
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 77,
        description: "the database remembers the newest Backup it took (#837)",
        sql: r#"
        -- The moment of the newest Backup this database took, written before
        -- each archive's snapshot so the archive holds its own moment. A
        -- database put back from a Backup or a Snapshot remembers less than
        -- the backups/ folder holds, and the rotation deletes nothing until
        -- an Operator says the restore is settled (ADR 0064). One row or none:
        -- none until the first Backup this release takes.
        CREATE TABLE backup_record (
            id            INTEGER PRIMARY KEY CHECK (id = 1),
            newest_stamp  TEXT NOT NULL
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 78,
        description: "a chosen Yield keeps the written Yield it was chosen against (#843)",
        sql: r#"
        -- The recipe's written Yield, {"amount", "noun"}, when a Yield was
        -- chosen against it, so the choice is read in the recipe's terms
        -- after its noun is edited: eight servings of a recipe for four is
        -- eight people once it says four people. NULL with no Yield chosen,
        -- or none written. Each is filled from the recipe as it stands now,
        -- which is what every choice so far was read against.
        ALTER TABLE shopping_choices ADD COLUMN yield_against TEXT;
        UPDATE shopping_choices
           SET yield_against = (SELECT json_extract(versions.content, '$.yield')
                                  FROM branches JOIN versions ON versions.id = branches.head_version_id
                                 WHERE branches.id = shopping_choices.branch_id)
         WHERE shopping_yield IS NOT NULL;

        ALTER TABLE planned_meals ADD COLUMN yield_against TEXT;
        UPDATE planned_meals
           SET yield_against = (SELECT json_extract(versions.content, '$.yield')
                                  FROM branches JOIN versions ON versions.id = branches.head_version_id
                                 WHERE branches.id = planned_meals.branch_id)
         WHERE planned_yield IS NOT NULL;

        -- What a Planned Meal last sent, as the Yield it sent and the written
        -- Yield then, in place of a factor of the recipe as written, which an
        -- edit to the written Yield moved (#843). A factor already stored
        -- becomes the multiplier it was, so a meal sent before reads as it
        -- did, unless it is the Yield planned now, in plain figures of the
        -- noun the recipe writes: then what was sent is that Yield, against
        -- the Yield written now, as a send from now on keeps it. `sent_at`
        -- still says whether it was sent at all.
        ALTER TABLE planned_meals ADD COLUMN sent_yield TEXT;
        ALTER TABLE planned_meals ADD COLUMN sent_against TEXT;
        UPDATE planned_meals
           SET sent_yield = planned_meals.planned_yield, sent_against = now.written
          FROM (SELECT branches.id AS branch_id,
                       json_extract(versions.content, '$.yield') AS written,
                       json_extract(versions.content, '$.yield.amount') AS amount,
                       json_extract(versions.content, '$.yield.noun') AS noun
                  FROM branches JOIN versions ON versions.id = branches.head_version_id) AS now
         WHERE now.branch_id = planned_meals.branch_id
           AND planned_meals.sent_factor IS NOT NULL
           AND json_extract(planned_meals.planned_yield, '$.noun') = now.noun
           AND json_extract(planned_meals.planned_yield, '$.amount') NOT GLOB '*[^0-9.]*'
           AND now.amount NOT GLOB '*[^0-9.]*'
           AND CAST(now.amount AS REAL) > 0
           AND abs(planned_meals.sent_factor
                   - CAST(json_extract(planned_meals.planned_yield, '$.amount') AS REAL)
                     / CAST(now.amount AS REAL)) < 1e-9;
        UPDATE planned_meals
           SET sent_yield = json_object('amount', CAST(sent_factor AS TEXT), 'noun', '')
         WHERE sent_factor IS NOT NULL AND sent_yield IS NULL;
        ALTER TABLE planned_meals DROP COLUMN sent_factor;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 79,
        description: "the Foods an Unknown-language recipe made get a name (#844)",
        sql: "",
        foreign_keys_off: false,
        then: Some(crate::core::name_the_nameless_foods),
    },
    Migration {
        version: 80,
        description: "Readings belong to a Version in a Language (#848)",
        sql: r#"
        -- For a Bundle that recorded no occurrence Language, preserve the
        -- Branch Language it was read in before later changes could move it.
        UPDATE branch_versions SET language = (SELECT language FROM branches WHERE id = branch_id)
         WHERE language IS NULL;
        CREATE TABLE reading_languages (
            version_id TEXT NOT NULL REFERENCES versions(id),
            language TEXT NOT NULL,
            PRIMARY KEY (version_id, language)
        );
        INSERT OR IGNORE INTO reading_languages
          SELECT branch_versions.version_id, COALESCE(branch_versions.language, branches.language)
            FROM branch_versions JOIN branches ON branches.id = branch_versions.branch_id;
        INSERT OR IGNORE INTO reading_languages
          SELECT head_version_id, language FROM branches;
        INSERT OR IGNORE INTO reading_languages
          SELECT id, 'unknown' FROM versions
           WHERE NOT EXISTS (SELECT 1 FROM reading_languages WHERE version_id = versions.id);
        UPDATE branch_versions SET language = (SELECT language FROM branches WHERE id = branch_id)
         WHERE sequence = (SELECT MAX(sequence) FROM branch_versions AS held WHERE held.branch_id = branch_versions.branch_id);
        ALTER TABLE readings RENAME TO old_readings;
        CREATE TABLE readings (
            version_id TEXT NOT NULL REFERENCES versions(id),
            language TEXT NOT NULL,
            line_index INTEGER NOT NULL,
            amount TEXT,
            unit TEXT,
            target TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            food_id TEXT REFERENCES foods(id),
            lineage_id TEXT,
            by_hand INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (version_id, language, line_index)
        );
        INSERT INTO readings
          SELECT old_readings.version_id, reading_languages.language, line_index, amount, unit,
                 target, updated_at, food_id, lineage_id, by_hand
            FROM old_readings JOIN reading_languages USING (version_id);
        DROP TABLE old_readings;
        CREATE INDEX readings_by_lineage ON readings(lineage_id) WHERE lineage_id IS NOT NULL;
        "#,
        then: Some(crate::core::repair_reading_languages),
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 81,
        description: "a cooking keeps the Language it was cooked in (#883)",
        sql: r#"
        -- The Branch a cooking was started on and the Language that Branch
        -- read the Version cooked in, so the diary reads an As Cooked as the
        -- cook read it once no Branch holds the Version, or several hold it
        -- in different Languages. No foreign key: a cooking outlives its
        -- recipe. NULL where it was never known, and the diary then asks
        -- the Branches still holding the Version, as before.
        ALTER TABLE attempts ADD COLUMN branch_id TEXT;
        ALTER TABLE attempts ADD COLUMN language TEXT;

        -- A cooking from before this one: where the Branches of its recipe
        -- that held the Version when it began agree on one Language, that
        -- is the one; else where every Branch holding it now agrees, as for
        -- a cooking imported with a date before its recipe arrived. Where
        -- they disagree it stays unknown. A Branch's own head is read in
        -- the Branch's Language, any earlier occurrence in its own. A
        -- variation or Copy carries its chain's dates, so the Branch's own
        -- date says when it began to hold anything.
        CREATE TEMP TABLE held_when_cooked AS
          SELECT attempts.id AS attempt_id, branches.id AS branch_id,
                 CASE WHEN branches.head_version_id = attempts.version_id
                      THEN branches.language
                      ELSE COALESCE(branch_versions.language, branches.language) END AS language,
                 branches.created_at <= attempts.created_at
                   AND branch_versions.created_at <= attempts.created_at AS held_then
            FROM attempts
            JOIN branches ON branches.lineage_id = attempts.lineage_id
            JOIN branch_versions ON branch_versions.branch_id = branches.id
                                AND branch_versions.version_id = attempts.version_id;
        UPDATE attempts SET language = (
            SELECT MIN(language) FROM held_when_cooked
             WHERE attempt_id = attempts.id AND held_then
            HAVING COUNT(DISTINCT language) = 1);
        UPDATE attempts SET language = (
            SELECT MIN(language) FROM held_when_cooked WHERE attempt_id = attempts.id
            HAVING COUNT(DISTINCT language) = 1)
         WHERE language IS NULL;
        -- Of the Branches reading it so, the one its cook opens: their own,
        -- unnamed, oldest, as a shelf chooses.
        UPDATE attempts SET branch_id = (
            SELECT held_when_cooked.branch_id
              FROM held_when_cooked JOIN branches ON branches.id = held_when_cooked.branch_id
             WHERE held_when_cooked.attempt_id = attempts.id
               AND held_when_cooked.language = attempts.language
             ORDER BY held_when_cooked.held_then DESC,
                      branches.cookbook_id IN (SELECT cookbook_id FROM cookbook_authors
                                                WHERE person_id = attempts.person_id) DESC,
                      branches.name IS NULL DESC, branches.created_at, branches.id
             LIMIT 1)
         WHERE language IS NOT NULL;
        DROP TABLE held_when_cooked;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 82,
        description: "a correction by hand belongs to the recipes it was made on (#849)",
        sql: r#"
        -- Kamosu's own Reading of a line is shared by every recipe holding
        -- the Version, and names no Branch. A correction by hand names the
        -- Branch it belongs to, and stands in every Language (`language` is
        -- '' on it). Each correction made before is copied onto every recipe
        -- holding its Version today, so nothing anybody sees changes, in the
        -- Language that recipe reads the Version in where there is one.
        ALTER TABLE readings RENAME TO old_readings;
        CREATE TABLE readings (
            version_id TEXT NOT NULL REFERENCES versions(id),
            language TEXT NOT NULL,
            branch_id TEXT NOT NULL DEFAULT '',
            line_index INTEGER NOT NULL,
            amount TEXT,
            unit TEXT,
            target TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            food_id TEXT REFERENCES foods(id),
            lineage_id TEXT,
            by_hand INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (version_id, language, branch_id, line_index)
        );
        INSERT INTO readings (version_id, language, line_index, amount, unit, target, updated_at, food_id, lineage_id, by_hand)
          SELECT version_id, language, line_index, amount, unit, target, updated_at, food_id, lineage_id, 0
            FROM old_readings WHERE by_hand = 0;
        CREATE TEMP TABLE holders AS
          SELECT branch_versions.branch_id, branch_versions.version_id,
                 COALESCE(branch_versions.language, branches.language) AS language
            FROM branch_versions JOIN branches ON branches.id = branch_versions.branch_id
          UNION
          SELECT id, head_version_id, language FROM branches
          UNION
          -- A cooking reads its recipe's corrections, after the recipe is
          -- gone too (#883).
          SELECT branch_id, version_id, language FROM attempts
           WHERE branch_id IS NOT NULL AND language IS NOT NULL;
        INSERT OR IGNORE INTO readings (version_id, language, branch_id, line_index, amount, unit, target, updated_at, food_id, lineage_id, by_hand)
          SELECT old_readings.version_id, '', holders.branch_id, line_index, amount, unit, target, updated_at, food_id, lineage_id, 1
            FROM old_readings JOIN holders
              ON holders.version_id = old_readings.version_id AND holders.language = old_readings.language
           WHERE old_readings.by_hand = 1;
        INSERT OR IGNORE INTO readings (version_id, language, branch_id, line_index, amount, unit, target, updated_at, food_id, lineage_id, by_hand)
          SELECT old_readings.version_id, '', holders.branch_id, line_index, amount, unit, target, updated_at, food_id, lineage_id, 1
            FROM old_readings JOIN holders ON holders.version_id = old_readings.version_id
           WHERE old_readings.by_hand = 1;
        -- The shared Reading that was a correction is not kept: every recipe
        -- holding the Version has it as its own now, and a recipe that comes
        -- to hold the Version later reads the line afresh rather than take
        -- somebody's correction.
        DROP TABLE old_readings;
        CREATE INDEX readings_by_lineage ON readings(lineage_id) WHERE lineage_id IS NOT NULL;
        CREATE INDEX readings_by_branch ON readings(branch_id, version_id) WHERE branch_id <> '';

        ALTER TABLE step_uses_by_hand RENAME TO old_step_uses_by_hand;
        CREATE TABLE step_uses_by_hand (
            branch_id   TEXT NOT NULL,
            version_id  TEXT NOT NULL REFERENCES versions(id),
            step_index  INTEGER NOT NULL,
            uses        TEXT NOT NULL,
            updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (branch_id, version_id, step_index)
        );
        INSERT OR IGNORE INTO step_uses_by_hand (branch_id, version_id, step_index, uses, updated_at)
          SELECT holders.branch_id, old.version_id, old.step_index, old.uses, old.updated_at
            FROM old_step_uses_by_hand AS old JOIN holders ON holders.version_id = old.version_id;
        DROP TABLE old_step_uses_by_hand;
        DROP TABLE holders;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 83,
        description: "what a Job's recipe held when its Job Key was handed over (#855)",
        sql: r#"
        -- The newest Version of the Job's recipe when the Runner was handed
        -- this Job Key. The Job's first save is refused where the recipe has
        -- another one by then: somebody saved it while the agent worked.
        -- Kept for each key and not for the Job, since two Runners may each
        -- be handed the Job, with the recipe changed in between. Null where
        -- the Job had no recipe yet, and on a key from before this, which is
        -- held to nothing. A migration that gives Versions new ids moves
        -- this with them.
        ALTER TABLE job_keys ADD COLUMN handed_version_id TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 84,
        description: "the words a phone shared around a link (#856)",
        sql: r#"
        -- What an app wrote around the link it shared, often the recipe's
        -- name, for the agent that reads the link. Null where there was
        -- nothing but the link, and on every Job from before this.
        ALTER TABLE agent_jobs ADD COLUMN shared_words TEXT;
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 85,
        description: "what a deleted recipe held, and the pictures a recipe withholds (#857)",
        sql: r#"
        -- A cooking a phone held offline names the Lineage and Version it was
        -- cooked from, and lands there even when the recipe is gone (#537).
        -- Nothing else says the two belong together once the Branch and its
        -- chain are deleted, so each delete keeps it here, a Version a
        -- collapse replaced included. Starts empty: a recipe deleted before
        -- this left no record of what it held. A migration that gives
        -- Versions new ids moves this with them.
        CREATE TABLE deleted_recipe_versions (
            lineage_id TEXT NOT NULL,
            version_id TEXT NOT NULL,
            PRIMARY KEY (lineage_id, version_id)
        );

        -- A picture a Branch's Versions name and the Branch shows to nobody:
        -- it arrived in a Bundle that did not carry the picture. Taking the
        -- name out would change what the Versions are (ADR 0004). The holder
        -- is that Branch, or a cooking that came to name the picture through
        -- one. Kept after the Branch is deleted, for the cookings of it.
        -- `since` tells an upload made to mend it from one made before.
        CREATE TABLE photographs_withheld (
            holder_id TEXT NOT NULL,
            hash      TEXT NOT NULL,
            since     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            PRIMARY KEY (holder_id, hash)
        );
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 86,
        description: "what a Person made ends with their place here (#858)",
        sql: r#"
        -- Whoever made an Invite, so one that names a Kitchen fills it only
        -- while they still cook there. Null on every Invite made before
        -- this, which brings its newcomer into no Kitchen.
        ALTER TABLE account_links ADD COLUMN minted_by TEXT REFERENCES people(id);

        -- What outlived its maker before this release ends here, as it would
        -- have then: an unopened Kitchen Invite of somebody who left the
        -- Kitchen or whose account ended,
        UPDATE kitchen_invites SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE used_at IS NULL AND ended_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM kitchen_members JOIN people ON people.id = person_id
                            WHERE kitchen_members.kitchen_id = kitchen_invites.kitchen_id
                              AND person_id = kitchen_invites.created_by
                              AND disabled = 0 AND deleted = 0);

        -- a Runner Key of somebody who is no Operator now, each in every
        -- Operator's Security Record, the Job it held waiting again with no
        -- try counted and its Job Keys gone, as revoking one by hand does,
        INSERT INTO security_record (event, for_operators, detail, first_at, at)
        SELECT 'runner_key_revoked', 1, json_object('runner_key', runner_keys.name),
               strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
          FROM runner_keys JOIN people ON people.id = runner_keys.minted_by
         WHERE revoked = 0 AND (is_operator = 0 OR disabled = 1 OR deleted = 1);
        UPDATE runner_keys SET revoked = 1
         WHERE revoked = 0
           AND minted_by IN (SELECT id FROM people
                              WHERE is_operator = 0 OR disabled = 1 OR deleted = 1);
        UPDATE jobs SET status = 'queued', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE status = 'running'
           AND id IN (SELECT job_id FROM agent_jobs JOIN runner_keys ON runner_keys.id = held_by
                       WHERE revoked = 1);
        UPDATE agent_jobs SET held_by = NULL, held_until = NULL
         WHERE held_by IN (SELECT id FROM runner_keys WHERE revoked = 1)
           AND job_id IN (SELECT id FROM jobs WHERE status = 'queued');
        DELETE FROM job_keys
         WHERE runner_key_id IN (SELECT id FROM runner_keys WHERE revoked = 1);

        -- and an agent's Job a key asked for that has been revoked since,
        -- saying so (`jobs::KEY_ENDED`, #864).
        UPDATE jobs SET status = 'cancelled', error_reason = 'key_ended', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE status IN ('queued', 'running')
           AND id IN (SELECT job_id FROM agent_jobs)
           AND access_key_id IN (SELECT id FROM access_keys WHERE revoked = 1);
        UPDATE agent_jobs SET held_until = NULL
         WHERE job_id IN (SELECT id FROM jobs WHERE status = 'cancelled');
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 87,
        description: "who could see a Related Recipe when it was related (#859)",
        sql: r#"
        -- Beside each title a link remembers, everybody who could see the
        -- recipe it names, `lineage_id`, when the two were related. They
        -- alone are shown the title once they can open no Branch of it: a
        -- Co-author may relate a recipe the others never saw. A row goes with
        -- its link.
        CREATE TABLE related_recipe_seen_by (
            cookbook_id  TEXT NOT NULL,
            lineage_a_id TEXT NOT NULL,
            lineage_b_id TEXT NOT NULL,
            lineage_id   TEXT NOT NULL,
            person_id    TEXT NOT NULL REFERENCES people(id),
            PRIMARY KEY (cookbook_id, lineage_a_id, lineage_b_id, lineage_id, person_id),
            FOREIGN KEY (cookbook_id, lineage_a_id, lineage_b_id)
                REFERENCES related_recipes (cookbook_id, lineage_a_id, lineage_b_id)
                ON DELETE CASCADE,
            CHECK (lineage_id IN (lineage_a_id, lineage_b_id))
        );

        -- Nothing recorded it for a link made before this, so it is read off
        -- what is here: whoever sees a Branch whose History holds the title
        -- today, and, for a recipe with no Branch left on the instance,
        -- whoever opened or cooked it.
        -- Not where one is left: an opening does not say which Branch it was
        -- of, and another's title may be one they never saw.
        WITH ends AS (
            SELECT cookbook_id, lineage_a_id, lineage_b_id,
                   lineage_a_id AS lineage_id, lineage_a_name AS title FROM related_recipes
            UNION ALL
            SELECT cookbook_id, lineage_a_id, lineage_b_id, lineage_b_id, lineage_b_name
              FROM related_recipes
        ), seen AS (
            SELECT person_id, lineage_id FROM recipe_opens
            UNION
            SELECT person_id, lineage_id FROM attempts
        )
        INSERT INTO related_recipe_seen_by
            (cookbook_id, lineage_a_id, lineage_b_id, lineage_id, person_id)
        SELECT ends.cookbook_id, lineage_a_id, lineage_b_id, ends.lineage_id,
               visible_cookbooks.person_id
          FROM ends
          JOIN branches ON branches.lineage_id = ends.lineage_id
          JOIN visible_cookbooks ON visible_cookbooks.cookbook_id = branches.cookbook_id
         WHERE EXISTS (SELECT 1 FROM branch_versions AS held
                         JOIN versions ON versions.id = held.version_id
                        WHERE held.branch_id = branches.id
                          AND json_extract(versions.content, '$.title') = ends.title)
        UNION
        SELECT ends.cookbook_id, lineage_a_id, lineage_b_id, ends.lineage_id, seen.person_id
          FROM ends JOIN seen ON seen.lineage_id = ends.lineage_id
         WHERE NOT EXISTS (SELECT 1 FROM branches WHERE branches.lineage_id = ends.lineage_id);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 88,
        description: "a Cookbook Invite ends with its maker's account (#912)",
        sql: r#"
        -- One whose maker's account ended before this release ends here, as
        -- it would have then. One already accepted too, so that its join,
        -- called off, does not open it again.
        UPDATE cookbook_invites SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE ended_at IS NULL
           AND created_by IN (SELECT id FROM people WHERE disabled = 1 OR deleted = 1);
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 89,
        description: "a tick of its own for the rest of a line (#845)",
        sql: r#"
        -- Which lines are ticked on a later Step that uses the rest of them,
        -- as a JSON array of { step_index, ingredient_index } into the
        -- Version cooked. A line used half on one Step and half on another
        -- goes in twice, so one tick for the line cannot say both.
        ALTER TABLE attempts ADD COLUMN ticked_rests TEXT NOT NULL DEFAULT '[]';
        "#,
        ..Migration::SQL_ONLY
    },
    Migration {
        version: 90,
        description: "what each send of the plan added, by the id the phone gave it (#975)",
        sql: r#"
        -- A phone whose send reached Kamosu and lost its answer sends it
        -- again, and is answered with what it added the first time. An amount
        -- it chose before that send and writes after it names the send, so
        -- that what it added is added to the amount. `answer` is the send's
        -- own `sent`, `already_sent` and `skipped`, as JSON, for the asking
        -- again. Kept 90 days.
        CREATE TABLE shopping_sends (
            person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
            send_id   TEXT NOT NULL,
            answer    TEXT NOT NULL,
            kept_at   TEXT NOT NULL,
            PRIMARY KEY (person_id, send_id)
        );
        -- What it added of each recipe, for the late amounts: a Yield and the
        -- written Yield it is said against, both carried into the recipe's
        -- terms when those change, as a Shopping List choice's are (#843).
        CREATE TABLE shopping_sent (
            person_id     TEXT NOT NULL,
            send_id       TEXT NOT NULL,
            branch_id     TEXT NOT NULL,
            added_yield   TEXT NOT NULL,
            yield_against TEXT,
            -- Whether the list did not hold the recipe before it.
            put_it_on     INTEGER NOT NULL,
            PRIMARY KEY (person_id, send_id, branch_id),
            FOREIGN KEY (person_id, send_id)
                REFERENCES shopping_sends(person_id, send_id) ON DELETE CASCADE
        );
        CREATE INDEX shopping_sent_by_branch ON shopping_sent(branch_id);
        "#,
        ..Migration::SQL_ONLY
    },
];

/// Migration 41's Rust half: a correction carried forward by a later save.
///
/// `carry_forward_readings` copies a Reading onto the next Version when the
/// line did not change, and the copy's timestamp is the save's, so the SQL
/// half cannot see it was a correction. Walking each Branch's Versions in
/// order and doing what the carry did, a Reading identical to a by-hand
/// Reading on the same unchanged line of the Version before is marked too.
fn carry_hand_readings_forward(conn: &Connection) -> Result<(), String> {
    let fail = |e: rusqlite::Error| format!("cannot mark carried corrections: {e}");
    let history: Vec<(String, String)> = conn
        .prepare("SELECT branch_id, version_id FROM branch_versions ORDER BY branch_id, sequence")
        .map_err(fail)?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    let lines = |version_id: &str| -> Result<Vec<serde_json::Value>, String> {
        let content: String = conn
            .query_row(
                "SELECT content FROM versions WHERE id = ?1",
                [version_id],
                |row| row.get(0),
            )
            .map_err(fail)?;
        let content: serde_json::Value = serde_json::from_str(&content).unwrap_or_default();
        Ok(content["ingredients"]
            .as_array()
            .cloned()
            .unwrap_or_default())
    };
    for pair in history.windows(2) {
        let [(branch, before), (same_branch, after)] = pair else {
            continue;
        };
        if branch != same_branch || before == after {
            continue;
        }
        let (old_lines, new_lines) = (lines(before)?, lines(after)?);
        for (index, (old, new)) in old_lines.iter().zip(new_lines.iter()).enumerate() {
            if old != new {
                continue;
            }
            conn.execute(
                "UPDATE readings SET by_hand = 1 \
                  WHERE version_id = ?2 AND line_index = ?3 AND by_hand = 0 \
                    AND EXISTS (SELECT 1 FROM readings AS earlier \
                                 WHERE earlier.version_id = ?1 AND earlier.line_index = ?3 \
                                   AND earlier.by_hand = 1 \
                                   AND earlier.amount IS readings.amount \
                                   AND earlier.unit IS readings.unit \
                                   AND earlier.target IS readings.target \
                                   AND earlier.lineage_id IS readings.lineage_id)",
                rusqlite::params![before, after, index as i64],
            )
            .map_err(fail)?;
        }
    }
    Ok(())
}

/// The newest step [`MIGRATIONS`] carries: what this binary understands.
pub const LATEST_SCHEMA_VERSION: i64 = MIGRATIONS[MIGRATIONS.len() - 1].version;

/// The database handle shared by the Core.
pub struct Db {
    conn: Mutex<Connection>,
    data_dir: std::path::PathBuf,
}

impl Db {
    /// Open (creating if needed) the database inside `data_dir`, turn on WAL and
    /// the pragmas Kamosu depends on, and bring the schema forward along the
    /// shipped [`MIGRATIONS`].
    pub fn open(data_dir: &Path) -> Result<Db, OpError> {
        Self::open_with_migrations(data_dir, MIGRATIONS)
    }

    /// The machinery of [`Self::open`] with the migration steps chosen by the
    /// caller: tests build databases at an *old* schema by truncating the list,
    /// and force failures by appending a broken step. Startup always uses the
    /// full shipped list.
    pub fn open_with_migrations(data_dir: &Path, migrations: &[Migration]) -> Result<Db, OpError> {
        std::fs::create_dir_all(data_dir).map_err(|e| {
            OpError::internal(format!(
                "cannot create data directory {}: {e}",
                data_dir.display()
            ))
        })?;
        let conn = Connection::open(data_dir.join(DATABASE_FILE))
            .map_err(|e| OpError::internal(format!("cannot open database: {e}")))?;
        Self::initialise(conn, data_dir, migrations)
    }

    pub fn initialise(
        conn: Connection,
        data_dir: &Path,
        migrations: &[Migration],
    ) -> Result<Db, OpError> {
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| OpError::internal(format!("WAL mode refused: {e}")))?;
        // The documented pairing for WAL: safe and fast.
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(|e| OpError::internal(format!("synchronous refused: {e}")))?;
        conn.pragma_update(None, "foreign_keys", "ON")
            .map_err(|e| OpError::internal(format!("foreign_keys refused: {e}")))?;
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| OpError::internal(format!("busy timeout refused: {e}")))?;
        // `version_fingerprint(content)` — what names a Version, available to
        // SQL. Registered before the migrations run because one of them needs
        // it (version 29), and kept afterwards because the invariant it
        // computes is worth being able to ask a live database about.
        crate::fingerprint::register(&conn)
            .map_err(|e| OpError::internal(format!("cannot teach SQLite the fingerprint: {e}")))?;
        crate::video_link::register(&conn)
            .map_err(|e| OpError::internal(format!("cannot teach SQLite video links: {e}")))?;
        let db = Db {
            conn: Mutex::new(conn),
            data_dir: data_dir.to_path_buf(),
        };
        db.with_conn(|conn| migrate(conn, data_dir, migrations))?;
        Ok(db)
    }

    /// Run one closure with the connection. The database is behind a mutex, so
    /// every access serialises; that is plenty for v1 and honest about it.
    pub fn with_conn<T>(
        &self,
        f: impl FnOnce(&Connection) -> Result<T, OpError>,
    ) -> Result<T, OpError> {
        let conn = self.conn.lock().expect("database lock poisoned");
        f(&conn)
    }

    /// Where Kamosu's truth lives: one SQLite file under the one data directory.
    pub fn database_path(&self) -> std::path::PathBuf {
        self.data_dir.join(DATABASE_FILE)
    }

    /// The one data directory everything durable lives under (ADR 0028) — the
    /// database beside it, Photographs and Display Copies below it.
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }
}

fn latest_step(migrations: &[Migration]) -> i64 {
    migrations.last().map(|m| m.version).unwrap_or(0)
}

fn stored_schema_version(conn: &Connection) -> Result<i64, OpError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'schema_version'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| OpError::internal(format!("cannot read schema version: {e}")))?;
    raw.map(|v| v.parse().map_err(|_| ()))
        .unwrap_or(Ok(0))
        .map_err(|_| {
            OpError::internal(
                "the schema_version recorded in meta is not a number; \
                 this file may not be a Kamosu database",
            )
        })
}

fn migrate(conn: &Connection, data_dir: &Path, migrations: &[Migration]) -> Result<(), OpError> {
    // The ledger itself: infrastructure beneath every step, never migrated.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )
    .map_err(|e| OpError::internal(format!("cannot prepare the schema ledger: {e}")))?;

    let current = stored_schema_version(conn)?;
    let latest = latest_step(migrations);

    // An older binary against a newer database stops here, loudly. Running old
    // code over a new cookbook is how recipes get quietly mangled (ADR 0030).
    if current > latest {
        return Err(OpError::internal(format!(
            "this database stands at schema version {current}, which is NEWER \
             than what this Kamosu understands (up to version {latest}). \
             An upgrade went past this binary. Start the newer Kamosu again — \
             do not run this older image against it"
        )));
    }

    let pending: Vec<&Migration> = migrations.iter().filter(|m| m.version > current).collect();
    if pending.is_empty() {
        return Ok(());
    }

    // Before any migration runs, copy the database aside. It is the database
    // alone because a Photograph cannot change once it exists (ADR 0017) — the
    // file alone is a complete way back.
    let snapshot = write_snapshot(conn, data_dir, current, latest)?;

    for step in pending {
        // Schema change and version stamp commit together or not at all: SQLite
        // rolls them back as one, so a failed step leaves exactly what was there.
        if let Err(e) = run_step(conn, step) {
            return Err(OpError::internal(format!(
                "migration {} ({}) failed: {}. Kamosu refuses to serve \
                 half-migrated; nothing was changed. To go back, stop Kamosu and \
                 put the Snapshot back over {} (and remove any -wal/-shm \
                 neighbours of it first) — copy the Snapshot from {}",
                step.version,
                step.description,
                e,
                data_dir.join(DATABASE_FILE).display(),
                snapshot.display()
            )));
        }
    }
    tracing::info!(
        from = current,
        to = latest,
        snapshot = %snapshot.display(),
        "schema migrated forward; Snapshot kept beside the database"
    );
    Ok(())
}

/// One step, in one transaction with its `schema_version` stamp.
///
/// A step that rebuilds a table others point at runs with foreign keys off,
/// the order SQLite documents for it: the pragma is a no-op inside a
/// transaction, so it goes off before `BEGIN`, every reference is checked with
/// `foreign_key_check` before `COMMIT`, and it comes back on whatever happened.
fn run_step(conn: &Connection, step: &Migration) -> Result<(), String> {
    if step.foreign_keys_off {
        conn.execute_batch("PRAGMA foreign_keys = OFF;")
            .map_err(|e| e.to_string())?;
    }
    let outcome = (|| -> Result<(), String> {
        conn.execute_batch(&format!("BEGIN IMMEDIATE;\n{}", step.sql))
            .map_err(|e| e.to_string())?;
        let body = (|| -> Result<(), String> {
            if let Some(then) = step.then {
                then(conn)?;
            }
            if step.foreign_keys_off {
                let dangling: i64 = conn
                    .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
                        r.get(0)
                    })
                    .map_err(|e| e.to_string())?;
                if dangling > 0 {
                    return Err(format!(
                        "{dangling} row(s) would point at nothing afterwards"
                    ));
                }
            }
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('schema_version', ?1) \
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [step.version.to_string()],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        })();
        match body {
            Ok(()) => conn.execute_batch("COMMIT;").map_err(|e| e.to_string()),
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK;");
                Err(e)
            }
        }
    })();
    if outcome.is_err() && !conn.is_autocommit() {
        let _ = conn.execute_batch("ROLLBACK;");
    }
    if step.foreign_keys_off {
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .map_err(|e| e.to_string())?;
    }
    outcome
}

/// Copy the database aside under `/data`, naming the span of versions it
/// undoes.
///
/// The copy is SQLite's own, never a file copy (#130). Opening `kamosu.db`
/// behind SQLite's back and closing it again drops every lock this process
/// holds on the file, SQLite's included, and SQLite is not told: the next
/// process to open and close the database then takes itself for the last one
/// and deletes the WAL this connection is still writing into. `VACUUM INTO`
/// reads through this connection, WAL and all, so the Snapshot is the database
/// as it stands, whole in one file, whether or not a checkpoint could run.
/// A Backup copies the database with the same statement and is still a
/// separate thing (ADR 0039): what they share is SQLite's way of copying, not
/// when a copy is taken, what it holds or how long it is kept.
fn write_snapshot(
    conn: &Connection,
    data_dir: &Path,
    from: i64,
    to: i64,
) -> Result<PathBuf, OpError> {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let dest = data_dir.join(format!("kamosu-snapshot-v{from}-to-v{to}-{seconds}.db"));
    // `VACUUM INTO` refuses a file that already exists. One here is a Snapshot
    // of the same span taken in the same second, by a start whose migration
    // then failed and changed nothing, so it holds what this one would.
    let _ = std::fs::remove_file(&dest);
    conn.execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])
        .map_err(|e| {
            OpError::internal(format!(
                "cannot write the pre-migration Snapshot to {}: {e}",
                dest.display()
            ))
        })?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// **Migration 54 keeps every key an Operator already holds acting as one**
    /// (#369): nothing an Operator set up before the upgrade stops working,
    /// and a key of anybody else never becomes an Operator key.
    #[test]
    fn migration_54_makes_an_operators_existing_keys_operator_keys() {
        let dir = tempfile::tempdir().unwrap();
        let before_54 = MIGRATIONS
            .iter()
            .position(|m| m.version == 54)
            .expect("migration 54");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_54]).unwrap();
            old.with_conn(|conn| {
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name, is_operator) VALUES
                      ('p_operator', 'Stéphane', 1), ('p_person', 'Marie', 0);
                    INSERT INTO access_keys (id, secret_hash, person_id, name, read_only) VALUES
                      ('ak_1', 'h1', 'p_operator', 'agent', 0),
                      ('ak_2', 'h2', 'p_operator', 'reader', 1),
                      ('ak_3', 'h3', 'p_person', 'agent', 0);
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let marked: Vec<(String, bool)> = db
            .with_conn(|conn| {
                let mut statement = conn
                    .prepare("SELECT id, acts_as_operator FROM access_keys ORDER BY id")
                    .unwrap();
                Ok(statement
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap();
        assert_eq!(
            marked,
            [
                ("ak_1".to_string(), true),
                ("ak_2".to_string(), true),
                ("ak_3".to_string(), false),
            ]
        );
    }

    /// **Migration 86 ends what had outlived its maker** (#858): a Kitchen
    /// Invite of somebody gone from the Kitchen or disabled, and a Runner Key
    /// of somebody who is no Operator, named in the Security Record, the Job
    /// it held waiting again and its Job Keys gone. One of a maker still in
    /// place stays, as does a key nobody wrote the maker of. An agent's Job
    /// of a revoked Access Key is cancelled.
    #[test]
    fn migration_86_ends_what_outlived_its_maker() {
        let dir = tempfile::tempdir().unwrap();
        let before_86 = MIGRATIONS
            .iter()
            .position(|m| m.version == 86)
            .expect("migration 86");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_86]).unwrap();
            old.with_conn(|conn| {
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name, is_operator, disabled) VALUES
                      ('p_here', 'Stéphane', 1, 0), ('p_gone', 'Marie', 0, 0),
                      ('p_off', 'Camille', 1, 1);
                    INSERT INTO kitchens (id, name, hand_id) VALUES ('k', 'Family', 'k');
                    INSERT INTO kitchen_members (kitchen_id, person_id) VALUES
                      ('k', 'p_here'), ('k', 'p_off');
                    INSERT INTO kitchen_invites (id, secret_hash, kitchen_id, created_by) VALUES
                      ('ki_gone', 'h1', 'k', 'p_gone'), ('ki_here', 'h2', 'k', 'p_here'),
                      ('ki_off', 'h3', 'k', 'p_off');
                    INSERT INTO runner_keys (id, secret_hash, name, minted_by) VALUES
                      ('rk_gone', 'h1', 'Marie''s', 'p_gone'), ('rk_here', 'h2', 'his', 'p_here'),
                      ('rk_off', 'h3', 'Camille''s', 'p_off'), ('rk_old', 'h4', 'old', NULL);
                    INSERT INTO access_keys (id, secret_hash, person_id, name, read_only, revoked)
                    VALUES ('ak_off', 'h5', 'p_here', 'ended', 0, 1);
                    INSERT INTO jobs (id, person_id, operation, input, status, access_key_id) VALUES
                      ('j_gone', 'p_here', 'read_by_agent', '{}', 'running', NULL),
                      ('j_here', 'p_here', 'read_by_agent', '{}', 'running', NULL),
                      ('j_key', 'p_here', 'read_by_agent', '{}', 'queued', 'ak_off');
                    INSERT INTO agent_jobs (job_id, link, held_by, held_until) VALUES
                      ('j_gone', 'a', 'rk_gone', 'later'), ('j_here', 'b', 'rk_here', 'later'),
                      ('j_key', 'c', NULL, NULL);
                    INSERT INTO job_keys (secret_hash, job_id, runner_key_id, ask) VALUES
                      ('s1', 'j_gone', 'rk_gone', 'a'), ('s2', 'j_here', 'rk_here', 'b');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let read = |sql: &str| -> Vec<String> {
            db.with_conn(|conn| {
                let mut statement = conn.prepare(sql).unwrap();
                Ok(statement
                    .query_map([], |row| row.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap()
        };
        assert_eq!(
            read("SELECT id FROM kitchen_invites WHERE ended_at IS NULL"),
            ["ki_here"]
        );
        assert_eq!(
            read("SELECT id FROM runner_keys WHERE revoked = 0 ORDER BY id"),
            ["rk_here", "rk_old"]
        );
        assert_eq!(
            read(
                "SELECT json_extract(detail, '$.runner_key') FROM security_record \
                  WHERE event = 'runner_key_revoked' AND for_operators = 1 ORDER BY 1"
            ),
            ["Camille's", "Marie's"]
        );
        assert_eq!(
            read(
                "SELECT id || ' ' || status || ' ' || COALESCE(held_by, 'nobody') || ' ' || tries \
                   FROM jobs JOIN agent_jobs ON job_id = id ORDER BY id"
            ),
            [
                "j_gone queued nobody 0",
                "j_here running rk_here 0",
                "j_key cancelled nobody 0"
            ]
        );
        assert_eq!(read("SELECT job_id FROM job_keys"), ["j_here"]);
        // Its cook reads that the key ended, not that they stopped it (#864).
        assert_eq!(
            read("SELECT id FROM jobs WHERE error_reason = 'key_ended'"),
            ["j_key"]
        );
    }

    /// **Migration 88 ends the Cookbook Invites of an ended account** (#912),
    /// one a waiting join has accepted among them. Everybody else's stay.
    #[test]
    fn migration_88_ends_the_cookbook_invites_of_an_ended_account() {
        let dir = tempfile::tempdir().unwrap();
        let before_88 = MIGRATIONS
            .iter()
            .position(|m| m.version == 88)
            .expect("migration 88");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_88]).unwrap();
            old.with_conn(|conn| {
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name, disabled, deleted) VALUES
                      ('p_here', 'Stéphane', 0, 0), ('p_off', 'Camille', 1, 0),
                      ('p_gone', 'Marie', 1, 1);
                    INSERT INTO cookbooks (id, hand_id) VALUES ('c', 'h');
                    INSERT INTO cookbook_invites
                      (id, secret_hash, cookbook_id, created_by, used_at) VALUES
                      ('ci_here', 'h1', 'c', 'p_here', NULL), ('ci_off', 'h2', 'c', 'p_off', NULL),
                      ('ci_gone', 'h3', 'c', 'p_gone', NULL), ('ci_waits', 'h4', 'c', 'p_off', 'then');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let live: Vec<String> = Db::open(dir.path())
            .unwrap()
            .with_conn(|conn| {
                Ok(conn
                    .prepare("SELECT id FROM cookbook_invites WHERE ended_at IS NULL")
                    .unwrap()
                    .query_map([], |row| row.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap();
        assert_eq!(live, ["ci_here"]);
    }

    /// **Migration 87 reads who could see a Related Recipe off what is here**
    /// (#859): whoever sees a Branch whose History holds the title, and whoever opened or cooked a recipe since gone. Not somebody who only sees the link, nor
    /// one who opened and cooked their own Branch of it, which never had that
    /// title, nor anybody for one a rename within the hour replaced.
    #[test]
    fn migration_87_reads_who_could_see_a_related_recipe() {
        let dir = tempfile::tempdir().unwrap();
        let before_87 = MIGRATIONS
            .iter()
            .position(|m| m.version == 87)
            .expect("migration 87");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_87]).unwrap();
            old.with_conn(|conn| {
                conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name) VALUES
                      ('p_camille', 'Camille'), ('p_lucia', 'Lucía'), ('p_mum', 'Mum'),
                      ('p_nadia', 'Nadia');
                    INSERT INTO lineages (id) VALUES ('l_bread'), ('l_crust'), ('l_stew'), ('l_tart');
                    INSERT INTO cookbooks (id, hand_id) VALUES
                      ('c_shared', 'h1'), ('c_mum', 'h2'), ('c_nadia', 'h3');
                    INSERT INTO cookbook_authors (cookbook_id, person_id) VALUES
                      ('c_shared', 'p_camille'), ('c_shared', 'p_lucia'), ('c_mum', 'p_mum'),
                      ('c_nadia', 'p_nadia');
                    INSERT INTO kitchens (id, name, hand_id) VALUES ('k_mum', 'Mum''s', 'h2');
                    INSERT INTO kitchen_members (kitchen_id, person_id) VALUES
                      ('k_mum', 'p_mum'), ('k_mum', 'p_camille');
                    INSERT INTO versions (id, content) VALUES
                      ('v_tart', '{"title":"Tart"}'), ('v_stew', '{"title":"Secret stew"}'),
                      ('v_own', '{"title":"Stew"}'), ('v_folded', '{"title":"Naan"}'),
                      ('v_bread', '{"title":"Bread"}');
                    INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id)
                    VALUES ('b_tart', 'l_tart', 'c_shared', 'h1', 'en', 'v_tart'),
                           ('b_stew', 'l_stew', 'c_mum', 'h2', 'en', 'v_stew'),
                           ('b_own', 'l_stew', 'c_nadia', 'h3', 'en', 'v_own'),
                           ('b_bread', 'l_bread', 'c_nadia', 'h3', 'en', 'v_bread');
                    INSERT INTO branch_versions (branch_id, version_id, sequence, hand_id) VALUES
                      ('b_tart', 'v_tart', 1, 'h1'), ('b_stew', 'v_stew', 1, 'h2'),
                      ('b_own', 'v_own', 1, 'h3'), ('b_bread', 'v_bread', 1, 'h3');
                    INSERT INTO folded_versions (branch_id, version_id, sequence) VALUES
                      ('b_bread', 'v_folded', 1);
                    INSERT INTO recipe_opens (person_id, lineage_id) VALUES
                      ('p_lucia', 'l_crust'), ('p_nadia', 'l_stew');
                    INSERT INTO attempts (id, lineage_id, person_id, version_id) VALUES
                      ('at_crust', 'l_crust', 'p_mum', 'v_tart'),
                      ('at_stew', 'l_stew', 'p_nadia', 'v_own');
                    INSERT INTO related_recipes
                      (cookbook_id, lineage_a_id, lineage_b_id, lineage_a_name, lineage_b_name)
                    VALUES ('c_shared', 'l_stew', 'l_tart', 'Secret stew', 'Tart'),
                           ('c_shared', 'l_crust', 'l_tart', 'Shortcrust', 'Tart'),
                           ('c_shared', 'l_bread', 'l_tart', 'Naan', 'Tart');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let seen_by = |first: &str, end: &str| -> Vec<String> {
            db.with_conn(|conn| {
                let mut statement = conn
                    .prepare(
                        "SELECT person_id FROM related_recipe_seen_by \
                          WHERE lineage_a_id = ?1 AND lineage_id = ?2 ORDER BY person_id",
                    )
                    .unwrap();
                Ok(statement
                    .query_map([first, end], |row| row.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap()
        };
        assert_eq!(seen_by("l_stew", "l_stew"), ["p_camille", "p_mum"]);
        assert_eq!(seen_by("l_crust", "l_crust"), ["p_lucia", "p_mum"]);
        assert_eq!(seen_by("l_bread", "l_bread"), [] as [&str; 0]);
        assert_eq!(
            seen_by("l_crust", "l_tart"),
            ["p_camille", "p_lucia", "p_mum"]
        );
    }

    /// **Migration 65 names a linked video by its post** (#464), in the
    /// ledger of links alone. Where one video landed twice the first row
    /// takes that name, and nothing else moves.
    #[test]
    fn migration_65_names_a_linked_video_by_its_post() {
        let dir = tempfile::tempdir().unwrap();
        let before_65 = MIGRATIONS
            .iter()
            .position(|m| m.version == 65)
            .expect("migration 65");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_65]).unwrap();
            old.with_conn(|conn| {
                conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
                conn.execute_batch(
                    r#"
                    INSERT INTO imports (id, cookbook_id, source_kind) VALUES
                      ('i_web', 'c', 'web'), ('i_file', 'c', 'crouton');
                    INSERT INTO import_ledger (import_id, foreign_id, lineage_id, branch_id) VALUES
                      ('i_web', 'https://youtu.be/VIDEOID?si=one', 'l1', 'b1'),
                      ('i_web', 'https://youtu.be/VIDEOID?si=two', 'l2', 'b2'),
                      ('i_web', 'https://example.org/tart?utm_source=x', 'l3', 'b3'),
                      ('i_file', 'https://youtu.be/VIDEOID?si=one', 'l4', 'b4');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let ledger: Vec<(String, String)> = db
            .with_conn(|conn| {
                let mut statement = conn
                    .prepare("SELECT branch_id, foreign_id FROM import_ledger ORDER BY branch_id")
                    .unwrap();
                Ok(statement
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap();
        let row = |branch: &str, foreign: &str| (branch.to_string(), foreign.to_string());
        assert_eq!(
            ledger,
            [
                row("b1", "https://www.youtube.com/watch?v=VIDEOID"),
                row("b2", "https://youtu.be/VIDEOID?si=two"),
                row("b3", "https://example.org/tart?utm_source=x"),
                row("b4", "https://youtu.be/VIDEOID?si=one"),
            ]
        );
    }

    /// **Migration 67 puts every Planned Meal on its week** (#487): each row
    /// keeps its day and gains the Monday of that day's week, a Sunday's
    /// included, and nothing else about it moves.
    #[test]
    fn migration_67_puts_every_planned_meal_on_its_week() {
        let dir = tempfile::tempdir().unwrap();
        let before_67 = MIGRATIONS
            .iter()
            .position(|m| m.version == 67)
            .expect("migration 67");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_67]).unwrap();
            old.with_conn(|conn| {
                conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name, is_operator) VALUES ('p', 'Stéphane', 0);
                    INSERT INTO planned_meals
                      (id, person_id, branch_id, day, position, planned_yield, known_as) VALUES
                      ('pm_mon', 'p', 'b1', '2026-11-02', 0, NULL, 'Soupe'),
                      ('pm_thu', 'p', 'b2', '2026-11-05', 1, '{"amount":"2","noun":""}', 'Tarte'),
                      ('pm_sun', 'p', 'b3', '2026-11-08', 0, NULL, 'Rôti');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        type Row = (String, String, String, i64, Option<String>, Option<String>);
        let rows: Vec<Row> = db
            .with_conn(|conn| {
                let mut statement = conn
                    .prepare(
                        "SELECT id, week, day, position, planned_yield, words \
                           FROM planned_meals ORDER BY id",
                    )
                    .unwrap();
                Ok(statement
                    .query_map([], |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                            row.get(5)?,
                        ))
                    })
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap();
        let row = |id: &str, day: &str, position: i64, wanted: Option<&str>| {
            (
                id.to_string(),
                "2026-11-02".to_string(),
                day.to_string(),
                position,
                wanted.map(str::to_string),
                None,
            )
        };
        assert_eq!(
            rows,
            [
                row("pm_mon", "2026-11-02", 0, None),
                row("pm_sun", "2026-11-08", 0, None),
                row(
                    "pm_thu",
                    "2026-11-05",
                    1,
                    Some(r#"{"amount":"2","noun":""}"#)
                ),
            ]
        );
    }

    /// **Migration 78 keeps the written Yield each choice was read against**
    /// (#843): a chosen or planned Yield gains the recipe's Yield as it stands,
    /// one with none chosen gains nothing, and a factor already sent becomes
    /// the multiplier it was.
    #[test]
    fn migration_78_keeps_the_written_yield_a_choice_was_read_against() {
        let dir = tempfile::tempdir().unwrap();
        let before_78 = MIGRATIONS
            .iter()
            .position(|m| m.version == 78)
            .expect("migration 78");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_78]).unwrap();
            old.with_conn(|conn| {
                conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name, is_operator) VALUES ('p', 'Stéphane', 0);
                    INSERT INTO versions (id, content) VALUES
                      ('v1', '{"title":"Daube","yield":{"amount":"4","noun":"servings"}}');
                    INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id)
                      VALUES ('b1', 'l1', 'c1', 'h', 'en', 'v1');
                    INSERT INTO shopping_choices (person_id, branch_id, shopping_yield, known_as) VALUES
                      ('p', 'b1', '{"amount":"8","noun":"servings"}', 'Daube');
                    INSERT INTO planned_meals
                      (id, person_id, branch_id, week, day, position, planned_yield, known_as,
                       sent_factor, sent_at) VALUES
                      ('pm_a', 'p', 'b1', '2026-11-02', '2026-11-02', 0,
                       '{"amount":"8","noun":"servings"}', 'Daube', 2.0, '2026-11-01T10:00:00Z'),
                      ('pm_b', 'p', 'b1', '2026-11-02', '2026-11-03', 0, NULL, 'Daube', NULL, NULL),
                      ('pm_c', 'p', 'b1', '2026-11-02', '2026-11-04', 0,
                       '{"amount":"8","noun":"servings"}', 'Daube', 1.5, '2026-11-01T10:00:00Z');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let read = |sql: &str| -> Vec<Option<String>> {
            db.with_conn(|conn| {
                let mut statement = conn.prepare(sql).unwrap();
                Ok(statement
                    .query_map([], |row| row.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap()
        };
        let against = Some(r#"{"amount":"4","noun":"servings"}"#.to_string());
        assert_eq!(
            read("SELECT yield_against FROM shopping_choices"),
            std::slice::from_ref(&against)
        );
        assert_eq!(
            read("SELECT yield_against FROM planned_meals ORDER BY id"),
            [against.clone(), None, against.clone()]
        );
        // Sent at the Yield planned now: kept as that Yield, against the
        // Yield written now.
        assert_eq!(
            read("SELECT sent_yield FROM planned_meals WHERE id = 'pm_a'"),
            [Some(r#"{"amount":"8","noun":"servings"}"#.to_string())]
        );
        assert_eq!(
            read("SELECT sent_against FROM planned_meals WHERE id = 'pm_a'"),
            [against]
        );
        // Sent at another: the multiplier it was.
        let sent = read("SELECT sent_yield FROM planned_meals WHERE id = 'pm_c'");
        let sent: serde_json::Value = serde_json::from_str(sent[0].as_deref().unwrap()).unwrap();
        assert_eq!(sent["noun"], "");
        assert_eq!(
            crate::units::parse_amount(sent["amount"].as_str().unwrap()),
            Some(1.5)
        );
        assert_eq!(
            read("SELECT sent_yield FROM planned_meals WHERE id = 'pm_b'"),
            [None]
        );
    }

    #[test]
    fn migration_80_reads_shared_versions_in_each_held_language() {
        let dir = tempfile::tempdir().unwrap();
        {
            let old = Db::open_with_migrations(
                dir.path(),
                &MIGRATIONS[..MIGRATIONS
                    .iter()
                    .position(|migration| migration.version == 80)
                    .unwrap()],
            )
            .unwrap();
            old.with_conn(|conn| {
                conn.execute_batch(r#"
                    INSERT INTO cookbooks (id, hand_id) VALUES ('c', 'h');
                    INSERT INTO lineages (id) VALUES ('l');
                    -- Two Foods answer to the word read again, so the reader
                    -- asks which is busiest, through the Readings' own key.
                    INSERT INTO foods (id) VALUES ('f_1'), ('f_2');
                    INSERT INTO food_names (food_id, language, name, name_folded, position) VALUES
                        ('f_1', 'nl', 'boter', 'boter', 0), ('f_2', 'nl', 'boter', 'boter', 0);
                    INSERT INTO versions (id, content) VALUES ('v', '{"title":"Soupe","ingredients":[{"kind":"ingredient","text":"1,250 kg de pommes de terre"},{"kind":"ingredient","text":"1,300 g butter"},{"kind":"ingredient","text":"2 eetlepels boter"},{"kind":"ingredient","text":"1,500 g sugar"}]}');
                    INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id) VALUES
                        ('b_en', 'l', 'c', 'h', 'en', 'v'),
                        ('b_fr', 'l', 'c', 'h', 'fr', 'v'),
                        ('b_nl', 'l', 'c', 'h', 'nl', 'v');
                    INSERT INTO branch_versions (branch_id, sequence, version_id, hand_id, language) VALUES
                        ('b_en', 1, 'v', 'h', 'en'),
                        ('b_fr', 1, 'v', 'h', 'fr'),
                        ('b_nl', 1, 'v', 'h', 'nl');
                    INSERT INTO readings (version_id, line_index, amount, unit, target, by_hand) VALUES
                        ('v', 0, '1250', 'kg', 'pommes de terre', 0),
                        ('v', 1, '30', 'g', 'butter', 1),
                        ('v', 2, '2', NULL, 'eetlepels boter', 0),
                        ('v', 3, '42', 'g', 'sugar', 0);
                "#).unwrap();
                Ok(())
            }).unwrap();
        }
        // Read as migration 80 left it: migration 82 later gives each
        // correction to the recipes holding it (#849).
        let db = Db::open_with_migrations(
            dir.path(),
            &MIGRATIONS[..=MIGRATIONS
                .iter()
                .position(|migration| migration.version == 80)
                .unwrap()],
        )
        .unwrap();
        db.with_conn(|conn| {
            let amount = |language: &str, line_index: i64| -> String {
                conn.query_row("SELECT amount FROM readings WHERE version_id = 'v' AND language = ?1 AND line_index = ?2", rusqlite::params![language, line_index], |row| row.get(0)).unwrap()
            };
            assert_eq!(amount("en", 0), "1250");
            assert_eq!(amount("fr", 0), "1,250");
            for language in ["en", "fr", "nl"] { assert_eq!(amount(language, 1), "30");
                assert_eq!(amount(language, 3), "42", "a carried correction stays"); }
            let unit: Option<String> = conn.query_row("SELECT unit FROM readings WHERE version_id = 'v' AND language = 'nl' AND line_index = 2", [], |row| row.get(0)).unwrap();
            assert!(unit.is_some());
            Ok(())
        }).unwrap();
    }

    /// **Migration 81 gives each cooking the Language it was cooked in**
    /// (#883), where the Branches that held its Version when it began agree,
    /// or else every Branch holding it now does. Where they disagree, or none
    /// holds it, it stays unknown and the diary falls back as before.
    #[test]
    fn migration_81_records_the_language_a_cooking_was_cooked_in() {
        let dir = tempfile::tempdir().unwrap();
        let before_81 = MIGRATIONS
            .iter()
            .position(|m| m.version == 81)
            .expect("migration 81");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_81]).unwrap();
            old.with_conn(|conn| {
                conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
                conn.execute_batch(
                    r#"
                    INSERT INTO versions (id, content) VALUES
                      ('v', '{"title":"Pain"}'), ('w', '{"title":"Soup"}'),
                      ('x', '{"title":"Gone"}');
                    INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id, name, created_at) VALUES
                      ('b_fr', 'l', 'c', 'h', 'fr', 'v', NULL, '2026-11-01T10:00:00.000Z'),
                      ('b_en', 'l', 'c', 'h', 'en', 'v', 'English', '2026-11-03T10:00:00.000Z'),
                      ('b_soup', 'm', 'c', 'h', 'en', 'w', NULL, '2026-11-01T10:00:00.000Z'),
                      ('b_soup_too', 'm', 'c', 'h', 'en', 'w', 'Spicier', '2026-11-01T10:00:00.000Z');
                    -- The variation carries its parent's occurrence, date and all.
                    INSERT INTO branch_versions (branch_id, sequence, version_id, hand_id, language, created_at) VALUES
                      ('b_fr', 1, 'v', 'h', 'fr', '2026-11-01T10:00:00.000Z'),
                      ('b_en', 1, 'v', 'h', 'fr', '2026-11-01T10:00:00.000Z'),
                      ('b_en', 2, 'v', 'h', 'en', '2026-11-03T10:05:00.000Z'),
                      ('b_soup', 1, 'w', 'h', 'en', '2026-11-01T10:00:00.000Z'),
                      ('b_soup_too', 1, 'w', 'h', 'en', '2026-11-01T10:00:00.000Z');
                    INSERT INTO attempts (id, lineage_id, person_id, version_id, created_at, last_action_at, finished_at) VALUES
                      ('a_before_the_variation', 'l', 'p', 'v', '2026-11-02T10:00:00.000Z', '2026-11-02T10:00:00.000Z', '2026-11-02T11:00:00.000Z'),
                      ('a_after_the_variation', 'l', 'p', 'v', '2026-11-04T10:00:00.000Z', '2026-11-04T10:00:00.000Z', '2026-11-04T11:00:00.000Z'),
                      ('a_soup', 'm', 'p', 'w', '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z', NULL),
                      ('a_gone', 'n', 'p', 'x', '2026-11-02T10:00:00.000Z', '2026-11-02T10:00:00.000Z', NULL);
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let recorded: Vec<(String, Option<String>, Option<String>)> = db
            .with_conn(|conn| {
                let mut statement = conn
                    .prepare("SELECT id, branch_id, language FROM attempts ORDER BY id")
                    .unwrap();
                Ok(statement
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap();
        let some = |text: &str| Some(text.to_string());
        assert_eq!(
            recorded,
            [
                ("a_after_the_variation".to_string(), None, None),
                (
                    "a_before_the_variation".to_string(),
                    some("b_fr"),
                    some("fr")
                ),
                ("a_gone".to_string(), None, None),
                // Cooked before its Branches held it, as an imported cooking
                // dates it: every Branch holding it agrees, and the unnamed
                // one is the one it is recorded on.
                ("a_soup".to_string(), some("b_soup"), some("en")),
            ]
        );
    }

    /// **Migration 82 keeps every correction on every recipe that held it**
    /// (#849), and lets Kamosu read the shared line again.
    #[test]
    fn migration_82_gives_each_holder_its_own_correction() {
        let dir = tempfile::tempdir().unwrap();
        {
            let old = Db::open_with_migrations(
                dir.path(),
                &MIGRATIONS[..MIGRATIONS
                    .iter()
                    .position(|migration| migration.version == 82)
                    .unwrap()],
            )
            .unwrap();
            old.with_conn(|conn| {
                conn.execute_batch(r#"
                    INSERT INTO cookbooks (id, hand_id) VALUES ('c', 'h'), ('d', 'i');
                    INSERT INTO lineages (id) VALUES ('l'), ('m');
                    INSERT INTO versions (id, content) VALUES ('v', '{"title":"Soup","ingredients":[{"kind":"ingredient","text":"2 cups haricot beans"},{"kind":"ingredient","text":"1 onion"}],"steps":[{"kind":"step","text":"Cook."}]}');
                    INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id) VALUES
                        ('camille', 'l', 'c', 'h', 'en', 'v'),
                        ('mum', 'm', 'd', 'i', 'en', 'v');
                    INSERT INTO branch_versions (branch_id, sequence, version_id, hand_id, language) VALUES
                        ('camille', 1, 'v', 'h', 'en'),
                        ('mum', 1, 'v', 'i', 'en');
                    INSERT INTO reading_languages (version_id, language) VALUES ('v', 'en');
                    INSERT INTO readings (version_id, language, line_index, amount, unit, target, by_hand) VALUES
                        ('v', 'en', 0, '999', 'kg', 'haricot beans', 1),
                        ('v', 'en', 1, '1', NULL, 'onion', 0);
                    INSERT INTO step_uses_by_hand (version_id, step_index, uses) VALUES ('v', 0, '[1]');
                "#).unwrap();
                Ok(())
            }).unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        db.with_conn(|conn| {
            let reading = |branch: &str, line_index: i64| -> (String, Option<String>, i64) {
                conn.query_row(
                    "SELECT amount, unit, by_hand FROM readings WHERE version_id = 'v' AND branch_id = ?1 AND line_index = ?2",
                    rusqlite::params![branch, line_index],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                ).unwrap()
            };
            for branch in ["camille", "mum"] {
                assert_eq!(reading(branch, 0), ("999".into(), Some("kg".into()), 1), "{branch}");
                let uses: String = conn.query_row(
                    "SELECT uses FROM step_uses_by_hand WHERE branch_id = ?1 AND version_id = 'v' AND step_index = 0",
                    [branch], |row| row.get(0)).unwrap();
                assert_eq!(uses, "[1]");
            }
            let shared: i64 = conn.query_row(
                "SELECT COUNT(*) FROM readings WHERE version_id = 'v' AND branch_id = '' AND line_index = 0",
                [], |row| row.get(0)).unwrap();
            assert_eq!(shared, 0, "the correction is no longer anybody's shared Reading");
            assert_eq!(reading("", 1), ("1".into(), None, 0));
            Ok(())
        }).unwrap();
    }

    /// **Migration 79 names the Foods an Unknown-language recipe made**
    /// (#844): one whose word another Food answers to in a real Language is
    /// folded into it, unless their Cup Weights disagree, when it is named
    /// and left as a Merge Suggestion; one nothing answers to is named in the
    /// Reading Language of the cook whose recipe reads it.
    #[test]
    fn migration_79_names_the_foods_an_unknown_language_recipe_made() {
        let dir = tempfile::tempdir().unwrap();
        let before_79 = MIGRATIONS
            .iter()
            .position(|m| m.version == 79)
            .expect("migration 79");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_79]).unwrap();
            old.with_conn(|conn| {
                conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
                conn.execute_batch(
                    r#"
                    INSERT INTO people (id, name, is_operator, reading_language)
                      VALUES ('p', 'Stéphane', 0, 'fr');
                    INSERT INTO versions (id, content) VALUES ('v1', '{"title":"Pain"}');
                    INSERT INTO branches (id, lineage_id, cookbook_id, hand_id, language, head_version_id)
                      VALUES ('b1', 'l1', 'c1', 'h', 'unknown', 'v1');
                    INSERT INTO branch_versions (branch_id, sequence, version_id, hand_id)
                      VALUES ('b1', 1, 'v1', 'p');
                    INSERT INTO foods (id, cup_weight_grams, created_at) VALUES
                      ('f_flour', NULL, '2026-01-01'),
                      ('f_sugar', 200.0, '2026-01-02'),
                      ('f_u1', NULL, '2026-01-03'),
                      ('f_u2', NULL, '2026-01-04'),
                      ('f_u3', 150.0, '2026-01-05'),
                      ('f_two', NULL, '2026-01-06'),
                      ('f_mixed', NULL, '2026-01-07');
                    INSERT INTO food_names (food_id, language, name, name_folded, position) VALUES
                      ('f_flour', 'en', 'flour', 'flour', 0),
                      ('f_sugar', 'en', 'sugar', 'sugar', 0),
                      ('f_u1', 'unknown', 'flour', 'flour', 0),
                      ('f_u1', 'unknown', 'farina', 'farina', 1),
                      ('f_two', 'en', 'wholemeal flour', 'wholemeal flour', 0),
                      ('f_two', 'en', 'bread flour', 'bread flour', 1),
                      ('f_mixed', 'en', 'grain', 'grain', 0),
                      ('f_mixed', 'unknown', 'flour', 'flour', 0),
                      ('f_u2', 'unknown', 'zuckerli', 'zuckerli', 0),
                      ('f_u3', 'unknown', 'sugar', 'sugar', 0);
                    INSERT INTO readings (version_id, line_index, target, food_id) VALUES
                      ('v1', 0, 'flour', 'f_u1'),
                      ('v1', 1, 'zuckerli', 'f_u2'),
                      ('v1', 2, 'sugar', 'f_u3');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let read = |sql: &str| -> Vec<String> {
            db.with_conn(|conn| {
                let mut statement = conn.prepare(sql).unwrap();
                Ok(statement
                    .query_map([], |row| row.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap()
        };
        assert_eq!(
            read("SELECT food_id FROM readings ORDER BY line_index"),
            ["f_flour", "f_u2", "f_u3"],
            "the flour line reads the flour every other recipe reads"
        );
        assert_eq!(
            read("SELECT id FROM foods WHERE id = 'f_u1'"),
            [] as [&str; 0]
        );
        assert_eq!(
            read(
                "SELECT food_id || ' ' || language || ':' || name FROM food_names \
                  ORDER BY food_id, language, position"
            ),
            [
                "f_flour en:flour",
                "f_flour fr:farina",
                "f_mixed en:grain",
                "f_mixed en:flour",
                "f_sugar en:sugar",
                "f_two en:wholemeal flour",
                "f_two en:bread flour",
                "f_u2 fr:zuckerli",
                "f_u3 fr:sugar",
            ],
            "no Food keeps a name in unknown, and the flour keeps every word it was read by"
        );
        assert_eq!(
            read(
                "SELECT food_a_id || ' ' || food_b_id FROM merge_suggestions \
                  ORDER BY food_a_id, food_b_id"
            ),
            ["f_flour f_mixed", "f_sugar f_u3"],
            "two sugars that disagree about a cup, and two Foods that both have names, are the Operator's to join"
        );
        assert_eq!(
            read("SELECT CAST(cup_weight_grams AS TEXT) FROM foods WHERE id = 'f_two'"),
            ["127.0"],
            "a cup of it weighs what its lines read before the upgrade"
        );
        assert_eq!(
            read("SELECT CAST(cup_weight_grams AS TEXT) FROM foods WHERE id = 'f_u3'"),
            ["150.0"]
        );
    }

    /// **Migration 41 guesses which Readings a person set** (#166): a
    /// Component, a Reading changed more than a second after its Version, and
    /// such a correction carried onto the next Version of an unchanged line.
    /// The reader's own rows, written inside the save, stay the reader's.
    #[test]
    fn migration_41_marks_the_readings_a_person_set() {
        let dir = tempfile::tempdir().unwrap();
        let before_41 = MIGRATIONS
            .iter()
            .position(|m| m.version == 41)
            .expect("migration 41");
        {
            let old = Db::open_with_migrations(dir.path(), &MIGRATIONS[..before_41]).unwrap();
            old.with_conn(|conn| {
                conn.execute_batch(
                    r#"
                    PRAGMA foreign_keys = OFF;
                    INSERT INTO versions (id, content, created_at) VALUES
                      ('v_1', '{"ingredients":[{"kind":"ingredient","text":"1 lb boneless chicken thighs"},{"kind":"ingredient","text":"2 tbsp honey"},{"kind":"ingredient","text":"1 pizza dough"}]}', '2026-09-24T10:00:00.000Z'),
                      ('v_2', '{"title":"new","ingredients":[{"kind":"ingredient","text":"1 lb boneless chicken thighs"},{"kind":"ingredient","text":"2 tbsp honey"},{"kind":"ingredient","text":"1 pizza dough"}]}', '2026-09-25T10:00:00.000Z'),
                      ('v_3', '{"ingredients":[{"kind":"ingredient","text":"2 tbsp honey"}]}', '2026-09-26T10:00:00.000Z');
                    INSERT INTO branch_versions (branch_id, sequence, version_id, hand_id) VALUES
                      ('b_1', 1, 'v_1', 'h'), ('b_1', 2, 'v_2', 'h'), ('b_2', 1, 'v_3', 'h');
                    INSERT INTO readings (version_id, line_index, amount, unit, target, lineage_id, updated_at) VALUES
                      ('v_1', 0, '1', 'lb', 'boneless', NULL, '2026-09-24T10:00:00.200Z'),
                      ('v_1', 1, '2', 'tbsp', 'runny honey', NULL, '2026-09-24T10:05:00.000Z'),
                      ('v_1', 2, '1', NULL, NULL, 'l_dough', '2026-09-24T10:00:00.010Z'),
                      ('v_2', 0, '1', 'lb', 'boneless', NULL, '2026-09-25T10:00:00.010Z'),
                      ('v_2', 1, '2', 'tbsp', 'runny honey', NULL, '2026-09-25T10:00:00.010Z'),
                      ('v_2', 2, '1', NULL, NULL, 'l_dough', '2026-09-25T10:00:00.010Z'),
                      ('v_3', 0, '2', 'tbsp', 'honey', NULL, '2026-09-26T10:00:00.050Z');
                    "#,
                )
                .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        }
        // Read as migration 41 left it: migration 82 later gives each
        // correction to the recipes holding it (#849).
        let db = Db::open_with_migrations(dir.path(), &MIGRATIONS[..=before_41]).unwrap();
        let marked: Vec<(String, i64, bool)> = db
            .with_conn(|conn| {
                let mut statement = conn
                    .prepare(
                        "SELECT version_id, line_index, by_hand FROM readings \
                          ORDER BY version_id, line_index",
                    )
                    .unwrap();
                Ok(statement
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap())
            })
            .unwrap();
        let v = |id: &str, line: i64, by_hand: bool| (id.to_string(), line, by_hand);
        assert_eq!(
            marked,
            [
                v("v_1", 0, false),
                v("v_1", 1, true),
                v("v_1", 2, true),
                v("v_2", 0, false),
                v("v_2", 1, true),
                v("v_2", 2, true),
                v("v_3", 0, false),
            ],
            "the reader's rows stay its own; a correction and a Component are a person's, carried ones too"
        );
    }

    /// A step run with foreign keys off is still held to them before it
    /// commits: one that leaves a row pointing at nothing fails whole, and
    /// the database is exactly as it was — foreign keys on again included.
    #[test]
    fn a_step_with_foreign_keys_off_that_leaves_a_dangling_row_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let base = Migration {
            version: 1,
            description: "a parent and a child",
            sql: "CREATE TABLE parent (id TEXT PRIMARY KEY);
                  CREATE TABLE child (parent_id TEXT NOT NULL REFERENCES parent(id));
                  INSERT INTO parent (id) VALUES ('a');
                  INSERT INTO child (parent_id) VALUES ('a');",
            ..Migration::SQL_ONLY
        };
        Db::open_with_migrations(dir.path(), &[base]).unwrap();
        let orphaning = Migration {
            version: 2,
            description: "a rebuild that loses a parent",
            sql: "DELETE FROM parent;",
            foreign_keys_off: true,
            then: None,
        };
        let failure = Db::open_with_migrations(dir.path(), &[base, orphaning])
            .err()
            .expect("a dangling row must fail the step");
        assert!(
            failure.message.contains("point at nothing"),
            "{}",
            failure.message
        );

        let db = Db::open_with_migrations(dir.path(), &[base]).unwrap();
        let (parents, version, enforced): (i64, String, i64) = db
            .with_conn(|c| {
                Ok((
                    c.query_row("SELECT COUNT(*) FROM parent", [], |r| r.get(0))
                        .unwrap(),
                    c.query_row(
                        "SELECT value FROM meta WHERE key = 'schema_version'",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap(),
                    c.query_row("PRAGMA foreign_keys", [], |r| r.get(0))
                        .unwrap(),
                ))
            })
            .unwrap();
        assert_eq!((parents, version.as_str(), enforced), (1, "1", 1));
    }

    #[test]
    fn wal_mode_sticks() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let mode: String = db
            .with_conn(|c| {
                Ok(c.query_row("PRAGMA journal_mode", [], |r| r.get(0))
                    .unwrap())
            })
            .unwrap();
        assert_eq!(mode.to_lowercase(), "wal");
    }
}

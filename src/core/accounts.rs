//! People and how they get in: first setup, logins and Sessions, Access
//! Keys, invites, recovery links, a Person's Reading Language, and who is
//! Operator.

use std::sync::{Condvar, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use super::*;
use crate::slow_work::off_the_request_workers;

/// The answer to minting an Access Key: the raw Secret, shown once and never
/// stored, alongside what the Key is known by afterwards.
pub struct AccessKey {
    pub id: String,
    pub secret: String,
    pub name: String,
    pub read_only: bool,
    /// Whether the Key acts as an Operator: an Operator key (#369).
    pub operator: bool,
    /// Whether the Key may only add recipes: an Add-only key (ADR 0055).
    pub add_only: bool,
    /// Whether what it adds goes to the agent every time (ADR 0055).
    pub everything_to_agent: bool,
}

/// Which of the three kinds of Access Key is minted (ADR 0055).
pub enum KeyKind {
    Ordinary {
        read_only: bool,
    },
    /// Carries its Person's powers as an Operator for as long as they are one
    /// (#369).
    Operator {
        read_only: bool,
    },
    /// The key a phone's Shortcut carries, which may add a recipe with
    /// `add_this`, stage the files it reads and read a Job as its Person may,
    /// and nothing else. It keeps whether what it adds goes to the agent
    /// every time.
    AddOnly {
        everything_to_agent: bool,
    },
}

impl Core {
    /// Mint an Access Key for the caller, as they asked at a Door. The raw
    /// Secret is returned once and stored only as its hash. `by` is the
    /// Credential that minted it, which every Operator's Security Record
    /// names for an Operator key (#371).
    pub fn mint_own_key(
        &self,
        by: &Caller,
        key_name: &str,
        kind: KeyKind,
    ) -> Result<AccessKey, OpError> {
        self.mint_key(Some(by), &by.person_id, key_name, kind)
    }

    /// Mint an Access Key for a Person, one that acts as an ordinary Person
    /// whoever they are. Plumbing, for what asks through no Door.
    pub fn mint_access_key(
        &self,
        person_id: &str,
        key_name: &str,
        read_only: bool,
    ) -> Result<AccessKey, OpError> {
        self.mint_key(None, person_id, key_name, KeyKind::Ordinary { read_only })
    }

    /// The same for an Operator key. Refused for a Person who is not an
    /// Operator now.
    pub fn mint_operator_key(
        &self,
        person_id: &str,
        key_name: &str,
        read_only: bool,
    ) -> Result<AccessKey, OpError> {
        self.mint_key(None, person_id, key_name, KeyKind::Operator { read_only })
    }

    fn mint_key(
        &self,
        by: Option<&Caller>,
        person_id: &str,
        key_name: &str,
        kind: KeyKind,
    ) -> Result<AccessKey, OpError> {
        let (read_only, operator, add_only, everything_to_agent) = match kind {
            KeyKind::Ordinary { read_only } => (read_only, false, false, false),
            KeyKind::Operator { read_only } => (read_only, true, false, false),
            KeyKind::AddOnly {
                everything_to_agent,
            } => (false, false, true, everything_to_agent),
        };
        let key_name = required_text(key_name, "name")?.to_string();
        let secret = generate_secret();
        let hash = hash_secret(&secret);
        let id = new_id("ak");
        self.db().with_conn(|conn| {
            if let Some(by) = by {
                ensure_still_signed_in(conn, by)?;
            }
            let is_operator: Option<bool> = conn
                .query_row("SELECT is_operator FROM people WHERE id = ?1", params![person_id], |r| r.get(0))
                .optional()
                .map_err(|e| OpError::internal(e.to_string()))?;
            let Some(is_operator) = is_operator else {
                return Err(OpError::bad_request(format!("no Person '{person_id}'")));
            };
            if operator && !is_operator {
                return Err(OpError::unauthorized(
                    "only an Operator can mint an Operator key",
                ));
            }
            conn.execute(
                "INSERT INTO access_keys (id, secret_hash, person_id, name, read_only, acts_as_operator, add_only, everything_to_agent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![id, hash, person_id, key_name, read_only as i64, operator as i64, add_only as i64, everything_to_agent as i64],
            )
            .map_err(|e| OpError::internal(format!("cannot mint access key: {e}")))?;
            Ok(())
        })?;
        let key = AccessKey {
            id,
            secret,
            name: key_name,
            read_only,
            operator,
            add_only,
            everything_to_agent,
        };
        self.note_key_minted(by, person_id, &key);
        Ok(key)
    }

    /// Access Keys remain knowable by their name and last use until revoked;
    /// their Secret never appears in this record — only its one-time minting
    /// answer carries it.
    pub fn access_keys_of(&self, person_id: &str) -> Result<Vec<Value>, OpError> {
        self.db().with_conn(|conn| {
            let mut statement = conn.prepare(
                "SELECT id, name, read_only, created_at, last_used_at, revoked, acts_as_operator, add_only, everything_to_agent FROM access_keys WHERE person_id = ?1 ORDER BY created_at DESC",
            ).map_err(|e| OpError::internal(format!("cannot list Access Keys: {e}")))?;
            statement.query_map(params![person_id], |row| Ok(json!({
                "id": row.get::<_, String>(0)?, "name": row.get::<_, String>(1)?,
                "read_only": row.get::<_, i64>(2)? != 0,
                "operator": row.get::<_, i64>(6)? != 0,
                "add_only": row.get::<_, i64>(7)? != 0,
                "everything_to_agent": row.get::<_, i64>(8)? != 0,
                "created_at": row.get::<_, String>(3)?, "last_used_at": row.get::<_, Option<String>>(4)?,
                "revoked": row.get::<_, i64>(5)? != 0,
            }))).map_err(|e| OpError::internal(format!("cannot read Access Keys: {e}")))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| OpError::internal(format!("cannot read Access Keys: {e}")))
        })
    }

    /// Whether what the Credential in hand shares goes to the agent every
    /// time, or only what Kamosu cannot read alone (ADR 0055). A Session
    /// keeps it for its device, an Access Key for whatever holds it. A Job
    /// Key shares nothing, and keeps nothing.
    pub fn everything_to_agent(&self, caller: &Caller) -> Result<bool, OpError> {
        let (table, id) = setting_row_of(caller)?;
        self.db().with_conn(|conn| {
            conn.query_row(
                &format!("SELECT everything_to_agent FROM {table} WHERE id = ?1"),
                params![id],
                |row| row.get::<_, i64>(0),
            )
            .map(|on| on != 0)
            .map_err(|e| OpError::internal(format!("cannot read the agent choice: {e}")))
        })
    }

    /// Set that choice for the Credential in hand.
    pub fn set_everything_to_agent(&self, caller: &Caller, on: bool) -> Result<(), OpError> {
        let (table, id) = setting_row_of(caller)?;
        self.db().with_conn(|conn| {
            conn.execute(
                &format!("UPDATE {table} SET everything_to_agent = ?2 WHERE id = ?1"),
                params![id, on as i64],
            )
            .map_err(|e| OpError::internal(format!("cannot keep the agent choice: {e}")))?;
            Ok(())
        })
    }

    /// Set that choice on one of the caller's own Add-only keys, so the key
    /// list changes it without the phone that holds it (ADR 0055). Any other
    /// key, someone else's included, is not there.
    pub fn set_key_everything_to_agent(
        &self,
        person_id: &str,
        key_id: &str,
        on: bool,
    ) -> Result<(), OpError> {
        let changed = self.db().with_conn(|conn| {
            conn.execute(
                "UPDATE access_keys SET everything_to_agent = ?3
                  WHERE id = ?1 AND person_id = ?2 AND add_only = 1 AND revoked = 0",
                params![key_id, person_id, on as i64],
            )
            .map_err(|e| OpError::internal(format!("cannot keep the agent choice: {e}")))
        })?;
        if changed == 0 {
            return Err(OpError::not_found(
                "no live Add-only key with that id belongs to this Person",
            ));
        }
        Ok(())
    }

    pub fn revoke_access_key(&self, person_id: &str, key_id: &str) -> Result<(), OpError> {
        let ended: Option<(String, bool)> = self.db().with_conn(|conn| {
            conn.query_row(
                "UPDATE access_keys SET revoked = 1 WHERE id = ?1 AND person_id = ?2 AND revoked = 0 \
                 RETURNING name, acts_as_operator",
                params![key_id, person_id],
                |row| Ok((row.get(0)?, row.get::<_, i64>(1)? != 0)),
            )
            .optional()
            .map_err(|e| OpError::internal(format!("cannot revoke Access Key: {e}")))
        })?;
        let Some((name, operator)) = ended else {
            return Err(OpError::not_found(
                "no live Access Key with that id belongs to this Person",
            ));
        };
        self.note(
            Event::theirs("access_key_ended", person_id).naming(Some(Named {
                kind: if operator {
                    "operator_key"
                } else {
                    "access_key"
                },
                name,
            })),
        );
        crate::jobs::cancel_those_of_ended_keys(self, person_id);
        Ok(())
    }

    /// The fresh-instance door: one Person wins it, becomes the Operator, and
    /// receives the Cookbook and Hand that make a Person a complete account.
    pub fn create_first_person(
        &self,
        name: &str,
        password: &str,
        session_name: &str,
    ) -> Result<Value, OpError> {
        // Nobody signs in to a Demo; every visitor arrives (ADR 0052).
        self.refuse_in_a_demo()?;
        let name = required_name(name, "name")?;
        let session_name = required_name(session_name, "session_name")?;
        // Refused before the hash, which is the costly part (#138). The
        // reservation below still decides it, so two racing requests still
        // make one Operator.
        if self.setup_complete()? {
            return Err(OpError::unauthorized(
                "this instance already has its first Person",
            ));
        }
        let password_hash =
            self.noting_a_crowd(self.passwords.work.hash(new_password(password)?))?;
        let person_id = new_id("p");
        let session = Session {
            id: new_id("s"),
            secret: generate_secret(),
        };

        let cookbook_id = self.db().with_conn(|conn| {
            conn.execute_batch("BEGIN IMMEDIATE")
                .map_err(|e| OpError::internal(format!("cannot begin first-person setup: {e}")))?;
            let created = (|| -> Result<String, OpError> {
                if conn.execute(
                    "INSERT OR IGNORE INTO instance_setup(singleton) VALUES (1)",
                    [],
                ).map_err(|e| OpError::internal(format!("cannot reserve first-person setup: {e}")))? == 0 {
                    return Err(OpError::unauthorized("this instance already has its first Person"));
                }
                conn.execute(
                    "INSERT INTO people (id, name, password_hash, is_operator) VALUES (?1, ?2, ?3, 1)",
                    params![person_id, name, password_hash],
                ).map_err(|e| OpError::internal(format!("cannot create first Person: {e}")))?;
                conn.execute(
                    "UPDATE instance_setup SET operator_person_id = ?1 WHERE singleton = 1",
                    params![person_id],
                ).map_err(|e| OpError::internal(format!("cannot name first Operator: {e}")))?;
                // Their own Cookbook, and no Kitchen: a Person cooking alone
                // needs none (ADR 0041).
                let cookbook_id = insert_person_cookbook(conn, &person_id)?;
                conn.execute(
                    "INSERT INTO sessions (id, secret_hash, person_id, name) VALUES (?1, ?2, ?3, ?4)",
                    params![session.id, hash_secret(&session.secret), person_id, session_name],
                ).map_err(|e| OpError::internal(format!("cannot mint first Session: {e}")))?;
                Ok(cookbook_id)
            })();
            match created {
                Ok(cookbook_id) => conn
                    .execute_batch("COMMIT")
                    .map(|()| cookbook_id)
                    .map_err(|e| OpError::internal(format!("cannot finish first-person setup: {e}"))),
                Err(err) => {
                    let _ = conn.execute_batch("ROLLBACK");
                    Err(err)
                }
            }
        })?;
        self.note_signed_in(&person_id, session_name, "setup", None);

        Ok(json!({
            "person": {
                "id": person_id,
                "name": name,
                "hand_id": person_id,
                "cookbook_id": cookbook_id,
                "reading_language": "en",
                "reading_measures": "us",
                "is_operator": true,
            },
            "person_id": person_id,
            "_session_secret": session.secret,
            "session_id": session.id,
        }))
    }

    /// Check a human-chosen password and mint the browser Session it unlocks.
    ///
    /// One try per name is checked at a time, and none while the name waits
    /// out its wrong passwords: those are refused at once as busy, with the
    /// seconds left (#138). Nothing here sleeps.
    pub fn log_in(&self, name: &str, password: &str, session_name: &str) -> Result<Value, OpError> {
        // Nobody signs in to a Demo; every visitor arrives (ADR 0052).
        self.refuse_in_a_demo()?;
        let name = required_text(name, "name")?;
        let session_name = required_name(session_name, "session_name")?;
        let turn = self.passwords.take_turn(name)?;
        let person: Option<(String, String)> = self.db().with_conn(|conn| {
            conn.query_row(
                "SELECT id, password_hash FROM people \
                  WHERE name = ?1 AND password_hash IS NOT NULL AND disabled = 0 AND deleted = 0",
                params![name],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| OpError::internal(format!("cannot read Person for login: {e}")))
        })?;
        let verified = self.noting_a_crowd(self.passwords.work.verify(
            what_counts(password),
            person.as_ref().map(|(_, hash)| hash.as_str()),
        ))?;
        let no_match = || OpError::unauthorized("that name and password do not match");
        let Some((person_id, password_hash)) = person.filter(|_| verified) else {
            turn.missed(self.record_login_failure(name)?);
            return Err(no_match());
        };
        self.db().with_conn(|conn| {
            conn.execute("DELETE FROM login_failures WHERE name = ?1", params![name])
                .map_err(|e| OpError::internal(format!("cannot clear login throttle: {e}")))?;
            Ok(())
        })?;
        turn.matched();
        // The password checked may have been replaced since, as a recovery
        // replaces one somebody else learned, or the account ended (#919).
        let session = self.mint_session(&person_id, session_name, "password", |conn| {
            if !password_still_opens(conn, &person_id, &password_hash)? {
                return Err(no_match());
            }
            Ok(())
        })?;
        Ok(
            json!({ "session_id": session.id, "person_id": person_id, "_session_secret": session.secret }),
        )
    }

    pub fn set_reading_preferences(
        &self,
        person_id: &str,
        language: &str,
        measures: &str,
    ) -> Result<(), OpError> {
        if !matches!(language, "en" | "fr" | "es" | "nl")
            || !matches!(measures, "us" | "metric" | "as_written")
        {
            return Err(OpError::bad_request(
                "reading_language and reading_measures are not supported",
            ));
        }
        self.db().with_conn(|conn| {
            conn.execute(
                "UPDATE people SET reading_language = ?1, reading_measures = ?2 WHERE id = ?3",
                params![language, measures, person_id],
            )
            .map_err(|e| OpError::internal(format!("cannot set reading preferences: {e}")))?;
            Ok(())
        })
    }

    /// How this Person reads: the Language they read Kamosu in and the measures
    /// they measure in. Held on the account rather than in a browser, so a cook
    /// who switches to metric on her phone finds the recipe in metric on the
    /// iPad on the worktop — and so an agent reading through the MCP door gets
    /// the same answer the interface shows.
    pub fn reading_preferences(&self, person_id: &str) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            Ok(json!({
                "reading_language": reading_language_of(conn, person_id)?,
                "reading_measures": reading_measures_of(conn, person_id)?,
            }))
        })
    }

    /// A Person's name is a reminder, not their Hand's identity: records keep
    /// the permanent Person id and render this current value when read.
    ///
    /// It is also the name this Person signs in with, which is why two people
    /// here cannot hold one: migration 35's index refuses it, and the refusal
    /// is said in words rather than passed on as SQLite's. A deleted Person
    /// holds no name (#101), so a name they left behind may be taken.
    pub fn rename_person(&self, person_id: &str, name: &str) -> Result<String, OpError> {
        let name = required_text(name, "name")?;
        self.db().with_conn(|conn| {
            conn.execute(
                "UPDATE people SET name = ?1 WHERE id = ?2",
                params![name, person_id],
            )
            .map_err(|e| refusal_for_a_taken_name(e, name, "cannot rename this Person"))?;
            Ok(())
        })?;
        Ok(name.to_string())
    }

    /// Who this Credential names: the Person's permanent id, which is also
    /// their Hand, and the name they currently go by. What lets a screen say
    /// *you* without matching names, since a name is a reminder (ADR 0015).
    /// `is_operator` is the Person's, not the Credential's: an Operator's
    /// ordinary key still names an Operator, so the interface can tell from
    /// this alone whether to offer the Operator's screens, without asking one
    /// of them and being refused (#533).
    pub fn person(&self, person_id: &str) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let (name, is_operator): (String, bool) = conn
                .query_row(
                    "SELECT name, is_operator FROM people WHERE id = ?1",
                    params![person_id],
                    |row| Ok((row.get(0)?, row.get::<_, i64>(1)? != 0)),
                )
                .map_err(|e| OpError::internal(format!("cannot read this Person: {e}")))?;
            Ok(json!({ "person_id": person_id, "name": name, "is_operator": is_operator }))
        })
    }

    /// Sessions remain knowable by their device name and last use until their
    /// owner revokes them; their Secret never appears in this record. The one
    /// asking is marked `current`, so a Person signed in on three devices can
    /// tell which row is in their hand before they end one (#114).
    pub fn sessions_of(
        &self,
        person_id: &str,
        current: Option<&str>,
    ) -> Result<Vec<Value>, OpError> {
        self.db().with_conn(|conn| {
            let mut statement = conn.prepare(
                "SELECT id, name, created_at, last_used_at, revoked FROM sessions WHERE person_id = ?1 ORDER BY created_at DESC",
            ).map_err(|e| OpError::internal(format!("cannot list Sessions: {e}")))?;
            statement.query_map(params![person_id], |row| Ok(json!({
                "id": row.get::<_, String>(0)?, "name": row.get::<_, String>(1)?,
                "created_at": row.get::<_, String>(2)?, "last_used_at": row.get::<_, Option<String>>(3)?,
                "revoked": row.get::<_, i64>(4)? != 0,
                "current": current == Some(row.get::<_, String>(0)?.as_str()),
            }))).map_err(|e| OpError::internal(format!("cannot read Sessions: {e}")))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| OpError::internal(format!("cannot read Sessions: {e}")))
        })
    }

    /// A Session is named for its device when it is minted, from what the
    /// browser says about itself; this corrects a wrong guess, or names one
    /// minted before that, still called "this browser" (#114). An ended
    /// Session is not renamed: it is gone, not merely unnamed.
    pub fn rename_session(
        &self,
        person_id: &str,
        session_id: &str,
        name: &str,
    ) -> Result<String, OpError> {
        let name = required_text(name, "name")?;
        let changed = self.db().with_conn(|conn| {
            conn.execute(
                "UPDATE sessions SET name = ?1 WHERE id = ?2 AND person_id = ?3 AND revoked = 0",
                params![name, session_id, person_id],
            )
            .map_err(|e| OpError::internal(format!("cannot rename Session: {e}")))
        })?;
        if changed == 0 {
            return Err(OpError::not_found(
                "no live Session with that id belongs to this Person",
            ));
        }
        Ok(name.to_string())
    }

    pub fn revoke_session(&self, person_id: &str, session_id: &str) -> Result<(), OpError> {
        let ended: Option<String> = self.db().with_conn(|conn| {
            conn.query_row(
                "UPDATE sessions SET revoked = 1 WHERE id = ?1 AND person_id = ?2 AND revoked = 0 \
                 RETURNING name",
                params![session_id, person_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| OpError::internal(format!("cannot revoke Session: {e}")))
        })?;
        let Some(name) = ended else {
            return Err(OpError::not_found(
                "no live Session by that name belongs to this Person",
            ));
        };
        self.note(
            Event::theirs("session_ended", person_id).naming(Some(Named {
                kind: "session",
                name,
            })),
        );
        Ok(())
    }

    /// Note a sign-in in its Person's record: the Session it made, and how
    /// it was made. `ended` says what a recovery link ended with it.
    fn note_signed_in(
        &self,
        person_id: &str,
        session_name: &str,
        how: &str,
        ended: Option<&RecoveryEnded>,
    ) {
        let mut detail = json!({ "how": how });
        if let Some(ended) = ended {
            detail["ended_sessions"] = json!(ended.sessions);
            detail["ended_access_keys"] = json!(ended.access_keys);
            detail["ended_runner_keys"] = json!(ended.runner_keys.len());
            detail["ended_passkeys"] = json!(ended.passkeys);
        }
        self.note(
            Event::theirs("signed_in", person_id)
                .naming(Some(Named {
                    kind: "session",
                    name: session_name.to_string(),
                }))
                .saying(detail),
        );
    }

    /// Mint the Session a sign-in unlocks, and note it in the Security
    /// Record with `how` it was signed in: `password`, `passkey` or `demo`.
    /// `still_opens` runs in the same step, and refuses where what was
    /// presented opens the account no longer (#919). It may write there too,
    /// as a passkey notes its use.
    pub(super) fn mint_session(
        &self,
        person_id: &str,
        name: &str,
        how: &str,
        still_opens: impl FnOnce(&Connection) -> Result<(), OpError>,
    ) -> Result<Session, OpError> {
        let secret = generate_secret();
        let id = new_id("s");
        self.db().with_conn(|conn| {
            still_opens(conn)?;
            conn.execute(
                "INSERT INTO sessions (id, secret_hash, person_id, name) VALUES (?1, ?2, ?3, ?4)",
                params![id, hash_secret(&secret), person_id, name],
            )
            .map_err(|e| OpError::internal(format!("cannot mint Session: {e}")))?;
            Ok(())
        })?;
        self.note_signed_in(person_id, name, how, None);
        Ok(Session { id, secret })
    }

    /// Check a signed-in Person's own password before what only they may do
    /// with it: changing it, or adding a passkey (#370). A wrong one counts
    /// against their name exactly as at sign-in, so an unlocked phone left
    /// on the table guesses no faster here than at the door.
    pub(super) fn check_own_password(
        &self,
        person_id: &str,
        password: &str,
    ) -> Result<(), OpError> {
        let (name, hash): (String, Option<String>) = self.db().with_conn(|conn| {
            conn.query_row(
                "SELECT name, password_hash FROM people WHERE id = ?1 AND disabled = 0 AND deleted = 0",
                params![person_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| OpError::internal(format!("cannot read this Person: {e}")))
        })?;
        let turn = self.passwords.take_turn(&name)?;
        let verified = self.noting_a_crowd(off_the_request_workers(|| {
            self.passwords
                .work
                .verify(what_counts(password), hash.as_deref())
        }))?;
        if !verified {
            turn.missed(self.record_login_failure(&name)?);
            return Err(OpError::refused_because(
                "wrong_password",
                "that is not your current password",
            ));
        }
        self.db().with_conn(|conn| {
            conn.execute("DELETE FROM login_failures WHERE name = ?1", params![name])
                .map_err(|e| OpError::internal(format!("cannot clear login throttle: {e}")))?;
            Ok(())
        })?;
        turn.matched();
        Ok(())
    }

    /// A signed-in Person changes their own password (#370), under the rules
    /// of a new one. They choose whether their other Sessions end with it, and
    /// whether their Access Keys do; the Session asking stays signed in, and
    /// their passkeys are left alone. Any recovery link of theirs still
    /// unspent ends (#535).
    pub fn change_password(
        &self,
        caller: &Caller,
        current: &str,
        new: &str,
        sign_out_other_devices: bool,
        end_access_keys: bool,
    ) -> Result<Value, OpError> {
        let new = new_password(new)?;
        self.check_own_password(&caller.person_id, current)?;
        let password_hash =
            self.noting_a_crowd(off_the_request_workers(|| self.passwords.work.hash(new)))?;
        let (ended_sessions, ended_access_keys) = self.db().with_conn(|conn| {
            conn.execute_batch("BEGIN IMMEDIATE")
                .map_err(|e| OpError::internal(e.to_string()))?;
            let result = (|| -> Result<(usize, usize), OpError> {
                // Otherwise whoever held the old password could set theirs
                // over the one a recovery just chose (#919).
                ensure_still_signed_in(conn, caller)?;
                conn.execute(
                    "UPDATE people SET password_hash = ?1 WHERE id = ?2",
                    params![password_hash, caller.person_id],
                )
                .map_err(|e| OpError::internal(format!("cannot change the password: {e}")))?;
                let ended_sessions = if sign_out_other_devices {
                    conn.execute(
                        "UPDATE sessions SET revoked = 1 \
                          WHERE person_id = ?1 AND revoked = 0 AND id IS NOT ?2",
                        params![caller.person_id, caller.session_id],
                    )
                    .map_err(|e| OpError::internal(format!("cannot end Sessions: {e}")))?
                } else {
                    0
                };
                let ended_access_keys = if end_access_keys {
                    conn.execute(
                        "UPDATE access_keys SET revoked = 1 WHERE person_id = ?1 AND revoked = 0",
                        params![caller.person_id],
                    )
                    .map_err(|e| OpError::internal(format!("cannot end Access Keys: {e}")))?
                } else {
                    0
                };
                // A recovery link sent for the old password opens the account
                // no more (#535).
                end_recovery_links_of(conn, &caller.person_id)?;
                Ok((ended_sessions, ended_access_keys))
            })();
            match result {
                Ok(ended) => {
                    conn.execute_batch("COMMIT")
                        .map_err(|e| OpError::internal(e.to_string()))?;
                    Ok(ended)
                }
                Err(e) => {
                    let _ = conn.execute_batch("ROLLBACK");
                    Err(e)
                }
            }
        })?;
        self.note(
            Event::theirs("password_changed", &caller.person_id)
                .naming(self.named_credential(caller))
                .saying(json!({
                    "ended_sessions": ended_sessions,
                    "ended_access_keys": ended_access_keys,
                })),
        );
        crate::jobs::cancel_those_of_ended_keys(self, &caller.person_id);
        Ok(json!({ "ended_sessions": ended_sessions, "ended_access_keys": ended_access_keys }))
    }

    /// Count one more wrong password for this name, and answer how many there
    /// have been since its last right one. A correct password deletes the
    /// count (ADR 0031).
    ///
    /// A count whose last miss is [`FORGOTTEN_AFTER`] old is deleted first,
    /// so guesses at made-up names cannot grow the table without end (#373).
    /// It is every name alike, because forgetting made-up names alone would
    /// say which are real; ADR 0031 says why that costs nothing.
    ///
    /// A wrong password at a Person's name is noted in their Security Record
    /// (#371), as one more in a run. A name nobody holds is noted nowhere:
    /// it is somebody's typing, and there is nobody to tell.
    fn record_login_failure(&self, name: &str) -> Result<i64, OpError> {
        let (in_a_row, person_id) = self.db().with_conn(|conn| {
            conn.execute(
                "DELETE FROM login_failures \
                  WHERE last_failed_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
                params![format!("-{} seconds", FORGOTTEN_AFTER.as_secs())],
            )
            .map_err(|e| OpError::internal(format!("cannot forget old login failures: {e}")))?;
            let in_a_row: i64 = conn
                .query_row(
                    "INSERT INTO login_failures(name, consecutive_failures, last_failed_at) \
                 VALUES (?1, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
                 ON CONFLICT(name) DO UPDATE SET consecutive_failures = consecutive_failures + 1, \
                 last_failed_at = excluded.last_failed_at \
                 RETURNING consecutive_failures",
                    params![name],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot record login failure: {e}")))?;
            let person_id: Option<String> = conn
                .query_row(
                    "SELECT id FROM people \
                      WHERE name = ?1 AND password_hash IS NOT NULL AND deleted = 0",
                    params![name],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| OpError::internal(format!("cannot read Person for login: {e}")))?;
            Ok((in_a_row, person_id))
        })?;
        if let Some(person_id) = person_id {
            self.note_wrong_password(&person_id, in_a_row);
        }
        Ok(in_a_row)
    }

    pub fn mint_invite(&self, is_operator: bool) -> Result<String, OpError> {
        Ok(self.mint_invite_into(is_operator, None, None)?.1)
    }

    /// An Invite with the id its revoking takes (#648), as `mint_invite` the
    /// Operation answers it. It can bring its newcomer into a Kitchen too
    /// (#469): one of the Operator's own, since one they are not in is not
    /// theirs to fill. So `by`, who mints it, is kept beside it, and it
    /// fills the Kitchen only while they are still in it (#858).
    pub fn mint_invite_with_id(
        &self,
        by: &Caller,
        kitchen_id: Option<&str>,
        is_operator: bool,
    ) -> Result<(String, String), OpError> {
        if let Some(kitchen_id) = kitchen_id {
            self.ensure_own_kitchen(&by.person_id, kitchen_id)?;
        }
        self.mint_invite_into(is_operator, kitchen_id, Some(by))
    }

    fn ensure_own_kitchen(&self, person_id: &str, kitchen_id: &str) -> Result<(), OpError> {
        let mine = self
            .db()
            .with_conn(|conn| super::kitchens::is_member(conn, kitchen_id, person_id))?;
        if !mine {
            return Err(OpError::not_found("no Kitchen of yours by that id"));
        }
        Ok(())
    }

    /// The Invite's id and its link's path.
    fn mint_invite_into(
        &self,
        is_operator: bool,
        kitchen_id: Option<&str>,
        by: Option<&Caller>,
    ) -> Result<(String, String), OpError> {
        let minted_by = by.map(|caller| caller.person_id.as_str());
        let secret = generate_secret();
        let id = account_link_id();
        self.db().with_conn(|conn| {
            ensure_maker_still_may(conn, by)?;
            conn.execute("INSERT INTO account_links (id, secret_hash, kind, is_operator, kitchen_id, minted_by) VALUES (?1, ?2, 'invite', ?3, ?4, ?5)", params![id, hash_secret(&secret), is_operator as i64, kitchen_id, minted_by])
                .map_err(|e| OpError::internal(format!("cannot mint Invite: {e}")))?;
            Ok(())
        })?;
        Ok((id, format!("/invite/{secret}")))
    }

    pub fn redeem_invite(
        &self,
        link: &str,
        name: &str,
        password: &str,
        session_name: &str,
    ) -> Result<Value, OpError> {
        // Nobody signs in to a Demo; every visitor arrives (ADR 0052).
        self.refuse_in_a_demo()?;
        let secret = link
            .strip_prefix("/invite/")
            .filter(|s| !s.is_empty())
            .ok_or_else(|| OpError::bad_request("Invite link is invalid"))?;
        let name = required_name(name, "name")?;
        let session_name = required_name(session_name, "session_name")?;
        // Refused before the hash (#138); the transaction below looks again.
        if !self.link_is_live(secret, "invite")? {
            return Err(OpError::unauthorized(
                "this Invite has already been spent or revoked",
            ));
        }
        let password_hash =
            self.noting_a_crowd(self.passwords.work.hash(new_password(password)?))?;
        let person_id = new_id("p");
        let session = Session {
            id: new_id("s"),
            secret: generate_secret(),
        };
        let (operator, cookbook_id) = self.db().with_conn(|conn| {
            conn.execute_batch("BEGIN IMMEDIATE").map_err(|e| OpError::internal(e.to_string()))?;
            let result = (|| -> Result<(bool, String), OpError> {
                let found: Option<(i64, Option<String>, Option<String>)> = conn.query_row("SELECT is_operator, kitchen_id, minted_by FROM account_links WHERE secret_hash=?1 AND kind='invite' AND spent=0 AND revoked=0", params![hash_secret(secret)], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(|e| OpError::internal(e.to_string()))?;
                let (role, kitchen_id, minted_by) = found.ok_or_else(|| OpError::unauthorized("this Invite has already been spent or revoked"))?;
                conn.execute("UPDATE account_links SET spent=1 WHERE secret_hash=?1", params![hash_secret(secret)]).map_err(|e| OpError::internal(e.to_string()))?;
                conn.execute("INSERT INTO people (id,name,password_hash,is_operator) VALUES (?1,?2,?3,?4)", params![person_id,name,password_hash,role]).map_err(|e| refusal_for_a_taken_name(e, name, "cannot create this Person"))?;
                let cookbook_id = insert_person_cookbook(conn, &person_id)?;
                // The Kitchen the Invite names (#469), while whoever made the
                // Invite still cooks in it and their account is open (#858).
                // An Invite from before its maker was kept joins none.
                if let Some(kitchen_id) = kitchen_id {
                    conn.execute("INSERT OR IGNORE INTO kitchen_members (kitchen_id, person_id) SELECT kitchen_id, ?2 FROM kitchen_members JOIN people ON people.id = person_id WHERE kitchen_id = ?1 AND person_id = ?3 AND disabled = 0 AND deleted = 0", params![kitchen_id, person_id, minted_by]).map_err(|e| OpError::internal(format!("cannot join the Invite's Kitchen: {e}")))?;
                }
                conn.execute("INSERT INTO sessions (id,secret_hash,person_id,name) VALUES (?1,?2,?3,?4)", params![session.id,hash_secret(&session.secret),person_id,session_name]).map_err(|e| OpError::internal(e.to_string()))?;
                Ok((role != 0, cookbook_id))
            })();
            match result { Ok(v) => { conn.execute_batch("COMMIT").map_err(|e| OpError::internal(e.to_string()))?; Ok(v) }, Err(e) => { let _=conn.execute_batch("ROLLBACK"); Err(e) } }
        })?;
        self.note_signed_in(&person_id, session_name, "invite", None);
        // An Operator Invite makes an Operator, which every Operator's record
        // says, as it says one raised (#371).
        if operator {
            self.note(
                Event::instance("operator_raised", None)
                    .about(&person_id)
                    .saying(json!({ "how": "invite" })),
            );
        }
        Ok(
            json!({"person":{"id":person_id,"name":name,"hand_id":person_id,"cookbook_id":cookbook_id,"reading_language":"en","reading_measures":"us","is_operator":operator},"person_id":person_id,"session_id":session.id,"_session_secret":session.secret}),
        )
    }

    /// Whether an Invite or recovery link can still be spent: unspent,
    /// unrevoked, and for recovery, its Person still active. Read before any
    /// password is hashed, so a wrong link costs a lookup and nothing more.
    fn link_is_live(&self, secret: &str, kind: &str) -> Result<bool, OpError> {
        self.db().with_conn(|conn| {
            conn.query_row(
                "SELECT 1 FROM account_links LEFT JOIN people ON people.id = account_links.person_id \
                  WHERE secret_hash = ?1 AND kind = ?2 AND spent = 0 AND revoked = 0 \
                    AND (kind = 'invite' OR (people.disabled = 0 AND people.deleted = 0))",
                params![hash_secret(secret), kind],
                |_| Ok(()),
            )
            .optional()
            .map(|found| found.is_some())
            .map_err(|e| OpError::internal(format!("cannot read this link: {e}")))
        })
    }

    /// A recovery link for an active Person. It ends any of theirs still
    /// unspent, as a Calendar Link ends the one before (#535): only the
    /// newest link an Operator sent can take the account. `by` is who mints
    /// it, whose end, standing down (#897) or own recovery (#913) ends it,
    /// and nobody for `kamosu recover`.
    pub fn mint_recovery_link(&self, by: Option<&Caller>, name: &str) -> Result<String, OpError> {
        let minted_by = by.map(|caller| caller.person_id.as_str());
        let secret = generate_secret();
        let name = required_text(name, "name")?;
        self.db().with_conn(|conn| {
            // Immediate, as every write here that reads first: `kamosu
            // recover` runs beside a serving instance, and a deferred one
            // would fail rather than wait if the server wrote between.
            let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)
                .map_err(|e| OpError::internal(e.to_string()))?;
            ensure_maker_still_may(&tx, by)?;
            let person_id: Option<String> = tx.query_row("SELECT id FROM people WHERE name = ?1 AND disabled = 0 AND deleted = 0", params![name], |r| r.get(0)).optional()
                .map_err(|e| OpError::internal(format!("cannot read Person for recovery: {e}")))?;
            let person_id = person_id.ok_or_else(|| OpError::not_found(format!("no active Person '{name}'")))?;
            end_recovery_links_of(&tx, &person_id)?;
            tx.execute("INSERT INTO account_links (id, secret_hash, kind, person_id, minted_by) VALUES (?1, ?2, 'recovery', ?3, ?4)", params![account_link_id(), hash_secret(&secret), person_id, minted_by])
                .map_err(|e| OpError::internal(format!("cannot mint recovery link: {e}")))?;
            tx.commit().map_err(|e| OpError::internal(e.to_string()))
        })?;
        Ok(format!("/recover/{secret}"))
    }

    /// The Invites and recovery links still live (#535): unspent, unrevoked,
    /// and for a recovery link, its Person still active. Each by its id and
    /// when it was made, never its Secret, which is kept by its hash alone
    /// (ADR 0031). An Invite says whether it makes an Operator; a recovery
    /// link says whose account it opens. Nothing says which Kitchen an
    /// Invite brings its newcomer into, since that Kitchen is its minting
    /// Operator's and no other's to see (ADR 0007).
    pub fn list_account_links(&self) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let fail =
                |e: rusqlite::Error| OpError::internal(format!("cannot list the links: {e}"));
            let mut statement = conn
                .prepare(
                    "SELECT account_links.id, kind, account_links.is_operator, people.name, \
                            account_links.created_at \
                       FROM account_links LEFT JOIN people ON people.id = account_links.person_id \
                      WHERE spent = 0 AND revoked = 0 \
                        AND (kind = 'invite' OR (people.disabled = 0 AND people.deleted = 0)) \
                      ORDER BY account_links.created_at DESC, account_links.rowid DESC",
                )
                .map_err(fail)?;
            let links = statement
                .query_map([], |row| {
                    Ok(json!({
                        "id": row.get::<_, String>(0)?,
                        "kind": row.get::<_, String>(1)?,
                        "operator": row.get::<_, i64>(2)? != 0,
                        "person": row.get::<_, Option<String>>(3)?,
                        "created_at": row.get::<_, String>(4)?,
                    }))
                })
                .map_err(fail)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(fail)?;
            Ok(json!({ "links": links }))
        })
    }

    /// Revoke one live Invite or recovery link by its id (#535), noted in
    /// every Operator's Security Record.
    pub fn revoke_account_link(&self, by: &Caller, id: &str) -> Result<(), OpError> {
        let revoked = self.db().with_conn(|conn| {
            conn.query_row(
                "UPDATE account_links SET revoked = 1 \
                  WHERE id = ?1 AND spent = 0 AND revoked = 0 \
                 RETURNING is_operator, person_id",
                params![id],
                EndedLink::from_row,
            )
            .optional()
            .map_err(|e| OpError::internal(format!("cannot revoke the link: {e}")))
        })?;
        let revoked = revoked
            .ok_or_else(|| OpError::not_found("no live Invite or recovery link has that id"))?;
        self.note_links_ended(by, &[revoked]);
        Ok(())
    }

    /// Note each Invite and recovery link ended in every Operator's record,
    /// as revoked by whoever revoked it, or ended its maker's place (#897).
    fn note_links_ended(&self, by: &Caller, ended: &[EndedLink]) {
        for link in ended {
            self.note(
                link.noted(|event| {
                    Event::instance(event, Some(by)).naming(self.named_credential(by))
                }),
            );
        }
    }

    /// Note the Invites and recovery links a recovery ended in every
    /// Operator's record, each as revoked by the recovered Person (#913).
    fn note_links_recovery_ended(&self, person_id: &str, session_name: &str, ended: &[EndedLink]) {
        for link in ended {
            self.note(link.noted(|event| Event::recovery(event, person_id, session_name)));
        }
    }

    pub fn redeem_recovery(
        &self,
        link: &str,
        password: &str,
        session_name: &str,
    ) -> Result<Value, OpError> {
        // Nobody signs in to a Demo; every visitor arrives (ADR 0052).
        self.refuse_in_a_demo()?;
        let secret = link
            .strip_prefix("/recover/")
            .filter(|s| !s.is_empty())
            .ok_or_else(|| OpError::bad_request("recovery link is invalid"))?;
        let session_name = required_name(session_name, "session_name")?;
        // Refused before the hash (#138); the transaction below looks again.
        if !self.link_is_live(secret, "recovery")? {
            return Err(OpError::unauthorized(
                "this recovery link has already been spent or revoked",
            ));
        }
        let password_hash =
            self.noting_a_crowd(self.passwords.work.hash(new_password(password)?))?;
        let session = Session {
            id: new_id("s"),
            secret: generate_secret(),
        };
        let (person_id, ended) = self.db().with_conn(|conn| {
            conn.execute_batch("BEGIN IMMEDIATE").map_err(|e| OpError::internal(e.to_string()))?;
            let result = (|| -> Result<(String, RecoveryEnded), OpError> {
                let person_id: Option<String> = conn.query_row("SELECT people.id FROM account_links JOIN people ON people.id=account_links.person_id WHERE secret_hash=?1 AND kind='recovery' AND spent=0 AND revoked=0 AND disabled=0 AND deleted=0", params![hash_secret(secret)], |r| r.get(0)).optional().map_err(|e| OpError::internal(e.to_string()))?;
                let person_id=person_id.ok_or_else(|| OpError::unauthorized("this recovery link has already been spent or revoked"))?;
                conn.execute("UPDATE account_links SET spent=1 WHERE secret_hash=?1 AND spent=0",params![hash_secret(secret)]).map_err(|e| OpError::internal(e.to_string()))?;
                // Nobody comes back through an Invite or a recovery link made
                // with the old password (#913). Before the line below, which
                // ends one made for this account with nothing noted.
                let ended_links = end_links_made_by(conn, &person_id)?;
                // Nor sees or joins what they cook from through an Invite made
                // with it (#919).
                end_kitchen_invites_of(conn, &person_id, None)?;
                end_cookbook_invites_of(conn, &person_id)?;
                // Nor can an older link take the account back over (#535).
                end_recovery_links_of(conn, &person_id)?;
                conn.execute("UPDATE people SET password_hash=?1 WHERE id=?2",params![password_hash,person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                // Whoever took the old password stays signed in no longer, in a
                // browser or through a key (#369).
                let ended_sessions = conn.execute("UPDATE sessions SET revoked=1 WHERE person_id=?1 AND revoked=0",params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                let ended_access_keys = conn.execute("UPDATE access_keys SET revoked=1 WHERE person_id=?1 AND revoked=0",params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                // Nor through a Runner Key minted with it (#378).
                let ended_runner_keys = Core::end_runner_keys_of(conn, &person_id)?;
                // Nor with a passkey added by whoever held it, which ending
                // a Session does not reach (ADR 0051, #535). The Person adds
                // their own again once signed in.
                let ended_passkeys = conn.execute("DELETE FROM passkeys WHERE person_id=?1",params![person_id]).map_err(|e| OpError::internal(format!("cannot end the passkeys: {e}")))?;
                conn.execute("INSERT INTO sessions (id,secret_hash,person_id,name) VALUES (?1,?2,?3,?4)",params![session.id,hash_secret(&session.secret),person_id,session_name]).map_err(|e| OpError::internal(e.to_string()))?;
                let ended = RecoveryEnded { sessions: ended_sessions, access_keys: ended_access_keys, runner_keys: ended_runner_keys, passkeys: ended_passkeys, links: ended_links };
                Ok((person_id, ended))
            })();
            match result { Ok(ended) => { conn.execute_batch("COMMIT").map_err(|e| OpError::internal(e.to_string()))?; Ok(ended) }, Err(e) => { let _=conn.execute_batch("ROLLBACK"); Err(e) } }
        })?;
        self.note_signed_in(&person_id, session_name, "recovery_link", Some(&ended));
        self.note_runner_keys_recovery_ended(&person_id, session_name, &ended.runner_keys);
        self.note_links_recovery_ended(&person_id, session_name, &ended.links);
        crate::jobs::cancel_those_of_ended_keys(self, &person_id);
        Ok(
            json!({"session_id":session.id,"person_id":person_id,"_session_secret":session.secret,"ended_sessions":ended.sessions,"ended_access_keys":ended.access_keys,"ended_runner_keys":ended.runner_keys.len(),"ended_passkeys":ended.passkeys}),
        )
    }

    /// Who holds an account here (#103). Names only, with the two facts an
    /// Operator administers by: whether they administer too, and whether the
    /// account still opens. Nothing about what anybody cooks — ADR 0007's
    /// boundary is kept by this query answering no question about a recipe, an
    /// Attempt or a Kitchen, rather than by a screen choosing not to ask.
    ///
    /// Only password-bearing rows are people who can sign in — the unique
    /// index of migration 35 is on exactly those, less the deleted, so the
    /// list matches what `disable_account` and its siblings can act on by name.
    pub fn list_accounts(&self, caller_person_id: &str) -> Result<Value, OpError> {
        self.db().with_conn(|conn| {
            let mut statement = conn
                .prepare(
                    "SELECT id, name, is_operator, disabled, created_at FROM people \
                      WHERE deleted = 0 AND password_hash IS NOT NULL \
                      ORDER BY is_operator DESC, name COLLATE NOCASE",
                )
                .map_err(|e| OpError::internal(format!("cannot list accounts: {e}")))?;
            let rows = statement
                .query_map([], |row| {
                    let id: String = row.get(0)?;
                    Ok(json!({
                        "name": row.get::<_, String>(1)?,
                        "is_operator": row.get::<_, i64>(2)? != 0,
                        "disabled": row.get::<_, i64>(3)? != 0,
                        "is_you": id == caller_person_id,
                        "created_at": row.get::<_, String>(4)?,
                    }))
                })
                .map_err(|e| OpError::internal(format!("cannot list accounts: {e}")))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| OpError::internal(format!("cannot list accounts: {e}")))?;
            Ok(json!({ "accounts": rows }))
        })
    }

    /// Make a Person an Operator, or stand them down (#103).
    ///
    /// Taken under `BEGIN IMMEDIATE` so the last-Operator guard cannot be
    /// raced: two Operators standing each other down at the same instant would
    /// both read "somebody else remains" and both be right, and the instance
    /// would end up with nobody.
    pub fn set_operator(
        &self,
        by: &Caller,
        name: &str,
        is_operator: bool,
    ) -> Result<Value, OpError> {
        let name = required_text(name, "name")?;
        let mut changed = None;
        let mut ended_runner_keys = Vec::new();
        let mut ended_links = Vec::new();
        let answer = self.db().with_conn(|conn| {
            conn.execute_batch("BEGIN IMMEDIATE")
                .map_err(|e| OpError::internal(e.to_string()))?;
            let result = (|| -> Result<Value, OpError> {
                ensure_maker_still_may(conn, Some(by))?;
                let person_id = undeleted_person_named(conn, name)?;
                if !is_operator {
                    ensure_an_operator_remains(conn, &person_id, name, "standing them down")?;
                }
                let was: bool = conn
                    .query_row(
                        "SELECT is_operator FROM people WHERE id = ?1",
                        params![person_id],
                        |row| row.get::<_, i64>(0).map(|held| held != 0),
                    )
                    .map_err(|e| OpError::internal(format!("cannot read who administers: {e}")))?;
                if was != is_operator {
                    changed = Some(person_id.clone());
                }
                // Only an Operator may hold a Runner Key, so theirs end with
                // their place (#858). Asked while they still are one. So do
                // the links they made, one of which could make them an
                // Operator again (#897).
                if !is_operator {
                    ended_runner_keys = Core::end_runner_keys_of(conn, &person_id)?;
                    ended_links = end_links_made_by(conn, &person_id)?;
                }
                conn.execute(
                    "UPDATE people SET is_operator = ?1 WHERE id = ?2",
                    params![is_operator as i64, person_id],
                )
                .map_err(|e| OpError::internal(format!("cannot change who administers: {e}")))?;
                // An Operator key acts as one no longer, and stays an ordinary
                // key if they are made Operator again (#369).
                if !is_operator {
                    conn.execute(
                        "UPDATE access_keys SET acts_as_operator = 0 WHERE person_id = ?1",
                        params![person_id],
                    )
                    .map_err(|e| {
                        OpError::internal(format!("cannot end their Operator keys: {e}"))
                    })?;
                }
                Ok(json!({ "name": name, "is_operator": is_operator }))
            })();
            match result {
                Ok(value) => {
                    conn.execute_batch("COMMIT")
                        .map_err(|e| OpError::internal(e.to_string()))?;
                    Ok(value)
                }
                Err(error) => {
                    let _ = conn.execute_batch("ROLLBACK");
                    Err(error)
                }
            }
        })?;
        if let Some(person_id) = changed {
            self.note(
                Event::instance(
                    if is_operator {
                        "operator_raised"
                    } else {
                        "operator_stood_down"
                    },
                    Some(by),
                )
                .naming(self.named_credential(by))
                .about(&person_id),
            );
        }
        self.note_runner_keys_ended(by, &ended_runner_keys);
        self.note_links_ended(by, &ended_links);
        Ok(answer)
    }

    /// Disable an account, or delete it. A deleted Person's own Security
    /// Record goes with them, since nobody can read it again; every
    /// Operator's record keeps that it happened (#371).
    pub fn end_account(&self, by: &Caller, name: &str, deleted: bool) -> Result<(), OpError> {
        let name = required_text(name, "name")?;
        let (person_id, ended_runner_keys, ended_links) = self.db().with_conn(|conn| {
            conn.execute_batch("BEGIN IMMEDIATE").map_err(|e| OpError::internal(e.to_string()))?;
            let result = (|| -> Result<(String, Vec<String>, Vec<EndedLink>), OpError> {
                // An account's end may let a waiting join go ahead (#919).
                ensure_maker_still_may(conn, Some(by))?;
                // #101: a deleted namesake may share this Name, so the Person
                // is found once and every write below is keyed on their id.
                let person_id = undeleted_person_named(conn, name)?;
                // #103: an instance whose last Operator is ended can never
                // appoint another, because every Operation that could is one
                // only an Operator may call. Guarded here in the Core, where
                // both Doors inherit it, rather than in the screen that shows
                // the refusal.
                ensure_an_operator_remains(
                    conn,
                    &person_id,
                    name,
                    if deleted {
                        "deleting the account"
                    } else {
                        "disabling their account"
                    },
                )?;
                conn.execute("UPDATE people SET disabled = 1, deleted = CASE WHEN ?1 THEN 1 ELSE deleted END WHERE id = ?2", params![deleted as i64, person_id])
                    .map_err(|e| OpError::internal(format!("cannot end account: {e}")))?;
                conn.execute("UPDATE sessions SET revoked = 1 WHERE person_id = ?1", params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                conn.execute("UPDATE access_keys SET revoked = 1 WHERE person_id = ?1", params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                // Its Calendar Link ends with its keys, so enabling the
                // account again brings none of them back (#491).
                conn.execute("UPDATE calendar_links SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE person_id = ?1 AND ended_at IS NULL", params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                // So do the Invites and recovery links they made (#897),
                // before the line below ends one they made for themselves
                // with nothing noted.
                let ended_links = end_links_made_by(conn, &person_id)?;
                // And any recovery link of theirs still unspent: hidden while the
                // account is disabled, it would open it again once enabled,
                // to whoever held it (#805).
                end_recovery_links_of(conn, &person_id)?;
                // And the Runner Keys and Kitchen Invites they made (#858).
                let ended_runner_keys = Core::end_runner_keys_of(conn, &person_id)?;
                end_kitchen_invites_of(conn, &person_id, None)?;
                // And their Cookbook Invites (#912), before the joins below
                // are settled, which may open one again.
                end_cookbook_invites_of(conn, &person_id)?;
                // A deleted account's passkeys are forgotten; a disabled one
                // keeps them, and they sign in again once it is enabled (#370).
                if deleted {
                    conn.execute("DELETE FROM passkeys WHERE person_id = ?1", params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                    jobs::end_for_deleted_asker(conn, &person_id)?;
                    forget_cookbook_of(conn, &person_id)?;
                    conn.execute("DELETE FROM security_record WHERE account_id = ?1", params![person_id]).map_err(|e| OpError::internal(e.to_string()))?;
                } else {
                    // A disabled account is no longer asked about a waiting
                    // join, and may have been the last one it waited for (#135).
                    let cookbook_id = cookbook_of_person(conn, &person_id)?;
                    settle_joins_of(conn, &cookbook_id)?;
                }
                Ok((person_id, ended_runner_keys, ended_links))
            })();
            match result {
                Ok(ended) => conn.execute_batch("COMMIT").map(|()| ended).map_err(|e| OpError::internal(e.to_string())),
                Err(error) => { let _ = conn.execute_batch("ROLLBACK"); Err(error) }
            }
        })?;
        self.note(
            Event::instance(
                if deleted {
                    "account_deleted"
                } else {
                    "account_disabled"
                },
                Some(by),
            )
            .naming(self.named_credential(by))
            .about(&person_id),
        );
        self.note_runner_keys_ended(by, &ended_runner_keys);
        self.note_links_ended(by, &ended_links);
        // A disabled account may be enabled again, and its keys' Jobs would
        // then wait for a Runner again. A deleted one's ended above.
        crate::jobs::cancel_those_of_ended_keys(self, &person_id);
        Ok(())
    }

    /// Enable a disabled account again (#805). Its password and the passkeys
    /// the disable kept sign in once more; the Sessions, Access Keys, Runner
    /// Keys, Invites, recovery links and Calendar Link it ended stay ended. An account
    /// already enabled is left as it is, and nothing is noted.
    pub fn enable_account(&self, by: &Caller, name: &str) -> Result<(), OpError> {
        let name = required_text(name, "name")?;
        let enabled = self.db().with_conn(|conn| {
            ensure_maker_still_may(conn, Some(by))?;
            let person_id = undeleted_person_named(conn, name)?;
            let changed = conn
                .execute(
                    "UPDATE people SET disabled = 0 WHERE id = ?1 AND disabled = 1",
                    params![person_id],
                )
                .map_err(|e| OpError::internal(format!("cannot enable account: {e}")))?;
            Ok((changed > 0).then_some(person_id))
        })?;
        if let Some(person_id) = enabled {
            self.note(
                Event::instance("account_enabled", Some(by))
                    .naming(self.named_credential(by))
                    .about(&person_id),
            );
        }
        Ok(())
    }

    /// Create a Person with their own Cookbook. Test plumbing uses this;
    /// real account creation enters through `create_first_person` or an
    /// Invite. Every Person has exactly one Cookbook (ADR 0041), so this never
    /// leaves a Person without one.
    pub fn create_person(&self, name: &str) -> Result<String, OpError> {
        let id = new_id("p");
        self.db().with_conn(|conn| {
            conn.execute(
                "INSERT INTO people (id, name) VALUES (?1, ?2)",
                params![id, name],
            )
            .map_err(|e| OpError::internal(format!("cannot create Person: {e}")))?;
            insert_person_cookbook(conn, &id)?;
            Ok(())
        })?;
        Ok(id)
    }

    /// Whether setup has happened on this instance. Nothing sets it yet — the
    /// first-visitor-wins flow is a later ticket — so a fresh install says false.
    pub fn setup_complete(&self) -> Result<bool, OpError> {
        self.db().with_conn(|conn| {
            let setup: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM instance_setup WHERE singleton = 1)",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| OpError::internal(format!("cannot read instance setup: {e}")))?;
            Ok(setup)
        })
    }

    pub fn mark_setup_complete(&self) -> Result<(), OpError> {
        self.db().with_conn(|conn| {
            conn.execute(
                "INSERT OR IGNORE INTO instance_setup(singleton) VALUES (1)",
                [],
            )
            .map_err(|e| OpError::internal(format!("cannot record setup flag: {e}")))?;
            Ok(())
        })
    }
}

/// Refuse an act that would leave this instance with no Operator (#103).
///
/// ADR 0007 puts it as *the last cannot be demoted*, and the same sentence has
/// to cover disabling and deleting: an Operator who cannot sign in administers
/// nothing. All three end at the same place, and it is a place with no way
/// back — every Operation that could appoint an Operator is one only an
/// Operator may call, so an instance that loses its last one cannot be given
/// another through either Door. The disk is the only remedy, which is precisely
/// the position ADR 0007 says a self-hosted app should be honest about rather
/// than walk its owner into.
///
/// `act` names what was being attempted, so the refusal reads as a sentence
/// about what they did rather than a rule number, and `name` is what the
/// Operator called them.
fn ensure_an_operator_remains(
    conn: &Connection,
    person_id: &str,
    name: &str,
    act: &str,
) -> Result<(), OpError> {
    let is_operator: bool = conn
        .query_row(
            "SELECT is_operator FROM people WHERE id = ?1",
            params![person_id],
            |row| row.get::<_, i64>(0).map(|held| held != 0),
        )
        .map_err(|e| {
            OpError::internal(format!("cannot read whether '{name}' is an Operator: {e}"))
        })?;
    // Somebody who is not an Operator is no threat to the last one.
    if !is_operator {
        return Ok(());
    }
    let others: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM people \
              WHERE is_operator = 1 AND disabled = 0 AND deleted = 0 AND id <> ?1",
            params![person_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot count this instance's Operators: {e}")))?;
    if others == 0 {
        return Err(OpError::bad_request(format!(
            "'{name}' is the only Operator this instance has, and {act} would leave it with \
             nobody able to administer it and no way to appoint anybody. Make somebody else \
             an Operator first."
        )));
    }
    Ok(())
}

/// The one Person an Operator means by `name`: the one with that name who has
/// not been deleted. Deleting frees a name (#101), so a deleted namesake may
/// sit beside them, and anything acting "on Marc" has to find this id once and
/// act on it rather than on the name again.
fn undeleted_person_named(conn: &Connection, name: &str) -> Result<String, OpError> {
    conn.query_row(
        "SELECT id FROM people WHERE name = ?1 AND deleted = 0",
        params![name],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| OpError::internal(format!("cannot read Person '{name}': {e}")))?
    .ok_or_else(|| OpError::not_found(format!("no active Person '{name}'")))
}

/// Turn a failed write to `people` into what the caller is told. A unique
/// constraint there can only be migration 35's index on sign-in names, so it
/// becomes a sentence saying somebody here already signs in as `name`, never
/// SQLite's own `UNIQUE constraint failed: people.name` (#101). A live or
/// disabled Person holds their name; a deleted one does not. Any other
/// failure, another kind of constraint included, is ours and not theirs.
fn refusal_for_a_taken_name(error: rusqlite::Error, name: &str, doing: &str) -> OpError {
    match &error {
        rusqlite::Error::SqliteFailure(failure, _)
            if failure.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE =>
        {
            OpError::bad_request(format!(
                "somebody here already signs in as {name}; choose another name"
            ))
        }
        _ => OpError::internal(format!("{doing}: {error}")),
    }
}

/// A Person's own Reading Language — the first thing consulted whenever
/// something named per Language (a Tag, a Food) is shown back to them.
pub(super) fn reading_language_of(
    conn: &rusqlite::Connection,
    person_id: &str,
) -> Result<String, OpError> {
    conn.query_row(
        "SELECT reading_language FROM people WHERE id = ?1",
        params![person_id],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read reading Language: {e}")))
}

/// Hash a Secret for storage/lookup. The Secret itself is never stored.
/// What deleting an account does to what it wrote (#131, question 11).
///
/// Its Cookbook leaves every Kitchen by the ordinary rule, so each Kitchen-mate
/// keeps a Branch, in their own Cookbook, of every recipe of it they cooked.
/// Then, where the Person wrote the Cookbook alone, its recipes go with them;
/// the Cookbook itself stays, named as it was, because Versions elsewhere
/// still carry its Hand. Where they wrote it with others, the others carry on
/// and the Person simply stops being one of its Co-authors, taking nothing.
fn forget_cookbook_of(conn: &Connection, person_id: &str) -> Result<(), OpError> {
    let mut touched: Vec<String> = {
        let mut statement = conn
            .prepare(
                "SELECT DISTINCT theirs.person_id FROM kitchen_members AS mine \
                   JOIN kitchen_members AS theirs ON theirs.kitchen_id = mine.kitchen_id \
                  WHERE mine.person_id = ?1",
            )
            .map_err(|e| OpError::internal(format!("cannot read Kitchens: {e}")))?;
        statement
            .query_map(params![person_id], |row| row.get(0))
            .map_err(|e| OpError::internal(format!("cannot read Kitchens: {e}")))?
            .collect::<Result<_, _>>()
            .map_err(|e| OpError::internal(format!("cannot read Kitchens: {e}")))?
    };
    touched.sort();
    let kept = keeps_after(
        conn,
        &touched,
        |conn| {
            conn.execute(
                "DELETE FROM kitchen_members WHERE person_id = ?1",
                params![person_id],
            )
            .map_err(|e| OpError::internal(format!("cannot leave Kitchens: {e}")))?;
            Ok(())
        },
        |person| person != person_id,
    )?;
    keep_branches(conn, &kept)?;

    let cookbook_id = cookbook_of_person(conn, person_id)?;
    let alone: bool = conn
        .query_row(
            "SELECT COUNT(*) = 1 FROM cookbook_authors WHERE cookbook_id = ?1",
            params![cookbook_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read Co-authors: {e}")))?;
    if alone {
        let name = cookbook_display_name(conn, &cookbook_id)?;
        conn.execute(
            "UPDATE cookbooks SET name = COALESCE(name, ?1) WHERE id = ?2",
            params![name, cookbook_id],
        )
        .map_err(|e| OpError::internal(format!("cannot keep the Cookbook's name: {e}")))?;
        let branches: Vec<String> = {
            let mut statement = conn
                .prepare("SELECT id FROM branches WHERE cookbook_id = ?1")
                .map_err(|e| OpError::internal(format!("cannot read Branches: {e}")))?;
            statement
                .query_map(params![cookbook_id], |row| row.get(0))
                .map_err(|e| OpError::internal(format!("cannot read Branches: {e}")))?
                .collect::<Result<_, _>>()
                .map_err(|e| OpError::internal(format!("cannot read Branches: {e}")))?
        };
        for branch_id in branches {
            delete_branch_rows(conn, &branch_id)?;
        }
    } else {
        conn.execute(
            "DELETE FROM cookbook_authors WHERE cookbook_id = ?1 AND person_id = ?2",
            params![cookbook_id, person_id],
        )
        .map_err(|e| OpError::internal(format!("cannot leave the Cookbook: {e}")))?;
    }
    // A join waiting on them waits no longer, and one they accepted is off
    // (#135).
    settle_joins_of(conn, &cookbook_id)?;
    Ok(())
}

/// What a recovery link ended with the old password: all but the links are
/// counted for its answer and its line in the Security Record.
struct RecoveryEnded {
    sessions: usize,
    access_keys: usize,
    /// The Runner Keys by name, each noted in every Operator's record.
    runner_keys: Vec<String>,
    passkeys: usize,
    /// The unused Invites and recovery links it had made, each noted in every
    /// Operator's record (#913).
    links: Vec<EndedLink>,
}

/// A new id for an Invite or a recovery link, which an Operator names it by
/// to revoke it (#535).
fn account_link_id() -> String {
    new_id("al")
}

/// An Invite or a recovery link that was live until now, as the Security
/// Record names it.
struct EndedLink {
    makes_operator: bool,
    /// Whose account a recovery link opened. None for an Invite.
    recovers: Option<String>,
}

impl EndedLink {
    /// Read off `RETURNING is_operator, person_id`.
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Self {
            makes_operator: row.get(0)?,
            recovers: row.get(1)?,
        })
    }

    /// Its end as the Security Record notes it. `by_whom` makes an event of
    /// that name, done by whoever ended it.
    fn noted(&self, by_whom: impl FnOnce(&'static str) -> Event) -> Event {
        match &self.recovers {
            Some(person_id) => by_whom("recovery_link_revoked").about(person_id),
            None => by_whom("invite_revoked").saying(json!({ "operator": self.makes_operator })),
        }
    }
}

/// Refuse to make an Invite, a recovery link (#897) or a Runner Key (#913),
/// raise an Operator, or enable or end an account (#919), for somebody who stopped being an Operator since their call was let in, or
/// whose Session or key ended since, as a recovery ends them: what ends the
/// ones they made ran already, and would leave this one live.
pub(super) fn ensure_maker_still_may(
    conn: &Connection,
    by: Option<&Caller>,
) -> Result<(), OpError> {
    let Some(by) = by else {
        return Ok(());
    };
    ensure_still_signed_in(conn, by)?;
    let still_operator: bool = conn
        .query_row(
            "SELECT is_operator FROM people WHERE id = ?1",
            params![by.person_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read who administers: {e}")))?;
    if !still_operator {
        return Err(no_longer());
    }
    Ok(())
}

/// Refuse to make or accept anything that gives access for somebody whose account, or
/// whose Session or key, ended since their call was let in (#919). A recovery
/// ends them because somebody else held the password, and what ends the rest
/// ran already, and would leave this one live. Ask it in the same `with_conn`
/// as the write.
pub(super) fn ensure_still_signed_in(conn: &Connection, by: &Caller) -> Result<(), OpError> {
    let still: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM people WHERE id = ?1 AND disabled = 0 AND deleted = 0) \
                AND (?2 IS NULL OR EXISTS(SELECT 1 FROM sessions WHERE id = ?2 AND revoked = 0)) \
                AND (?3 IS NULL OR EXISTS(SELECT 1 FROM access_keys WHERE id = ?3 AND revoked = 0))",
            params![by.person_id, by.session_id, by.access_key_id],
            |row| row.get(0),
        )
        .map_err(|e| OpError::internal(format!("cannot read who is signed in: {e}")))?;
    if !still {
        return Err(no_longer());
    }
    Ok(())
}

/// Whether the password behind this hash still signs its Person in: it is
/// theirs yet, and their account has not ended.
fn password_still_opens(
    conn: &Connection,
    person_id: &str,
    password_hash: &str,
) -> Result<bool, OpError> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM people WHERE id = ?1 AND password_hash = ?2 \
                        AND disabled = 0 AND deleted = 0)",
        params![person_id, password_hash],
        |row| row.get(0),
    )
    .map_err(|e| OpError::internal(format!("cannot read Person for login: {e}")))
}

fn no_longer() -> OpError {
    OpError::unauthorized("you may no longer do this")
}

/// Revoke every Invite and recovery link this Person made and nobody has used
/// (#897). One from before Kamosu kept who made it is left for an Operator to
/// revoke.
fn end_links_made_by(conn: &Connection, person_id: &str) -> Result<Vec<EndedLink>, OpError> {
    conn.prepare(
        "UPDATE account_links SET revoked = 1 \
          WHERE minted_by = ?1 AND spent = 0 AND revoked = 0 \
         RETURNING is_operator, person_id",
    )
    .and_then(|mut statement| {
        statement
            .query_map(params![person_id], EndedLink::from_row)?
            .collect()
    })
    .map_err(|e| OpError::internal(format!("cannot end the links they made: {e}")))
}

/// Revoke every recovery link of this Person still unspent (#535).
fn end_recovery_links_of(conn: &Connection, person_id: &str) -> Result<(), OpError> {
    conn.execute(
        "UPDATE account_links SET revoked = 1 \
          WHERE person_id = ?1 AND kind = 'recovery' AND spent = 0 AND revoked = 0",
        params![person_id],
    )
    .map(|_| ())
    .map_err(|e| OpError::internal(format!("cannot end the recovery links: {e}")))
}

pub fn hash_secret(secret: &str) -> String {
    hex::encode(Sha256::digest(secret.as_bytes()))
}

/// 256 bits of randomness. Every Secret in Kamosu is this size (ADR 0031) save a
/// Share Link's, which is named after its recipe and minted beside it (#682).
pub fn generate_secret() -> String {
    hex::encode(random_bytes(32))
}

/// The shortest password Kamosu accepts where one is set (#138): NIST SP
/// 800-63B-4 requires fifteen characters of a password that is the only
/// factor, and a Kamosu password is. Login never checks it, so a password set
/// before the minimum keeps working.
pub const PASSWORD_MINIMUM: usize = 15;

/// How many passwords may be hashed or checked at once (#138). Each is ~20 MiB
/// and roughly a tenth of a second of Argon2id (ADR 0031), so a burst of
/// sign-ins costs at most this many cores, and never a request worker.
const PASSWORD_WORKERS: usize = 2;

/// How many more may wait for one of those. A sign-in that finds every worker
/// busy **waits its turn**, because two people signing in at the same moment
/// is ordinary; one that finds this line full too is refused as busy, because
/// a line that grows without end is a crowd holding threads.
const PASSWORD_LINE: usize = 32;

/// The longest a name waits after its wrong passwords, per ADR 0031.
const LONGEST_WAIT: Duration = Duration::from_secs(30);

/// How long after its last wrong password a name's count is kept (#373). A
/// person who mistyped and comes back within it waits as their misses
/// earned; past it they start again. Guesses are checked two at a time and
/// take about a tenth of a second each, so this keeps at most some seventy
/// thousand short rows.
const FORGOTTEN_AFTER: Duration = Duration::from_secs(60 * 60);

/// Password state that is not in the database: whose login tries are waiting
/// or being checked right now, and the few threads allowed to hash or check a
/// password.
#[derive(Default)]
pub(super) struct Passwords {
    names: Mutex<HashMap<String, NameGate>>,
    work: PasswordWork,
}

/// One name's place in the throttle (ADR 0031, #138).
///
/// Kept in memory, not in `login_failures`: the count of misses is durable,
/// but when this name may next be tried is not, so a restart lets one more try
/// through at the wait the count already earned. A restart is not something a
/// stranger at the door can cause.
struct NameGate {
    /// A try at this name is being checked now.
    checking: bool,
    /// The earliest the next try at this name is checked.
    open_at: Instant,
}

impl Passwords {
    /// The name gates. A panic while holding them leaves nothing half-written
    /// that matters, so a poisoned lock is simply taken.
    fn names(&self) -> std::sync::MutexGuard<'_, HashMap<String, NameGate>> {
        self.names.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Start making the stand-in hash at startup, so the first unknown name
    /// is not the one that pays for it and is slower than a known one. Made
    /// beside the startup rather than in it: nothing waits for it but a login.
    pub(super) fn prepare(&self) {
        std::thread::spawn(|| LazyLock::force(&STAND_IN_HASH));
    }

    /// Take this name's one turn to be checked, or be refused at once with
    /// the seconds left. At most one try per name is ever being checked, and
    /// none while it waits, so guesses sent together are no faster than
    /// guesses sent one at a time. The cost is the narrow lockout ADR 0031
    /// accepts: someone hammering one exact name keeps its sign-in refused
    /// while they do.
    fn take_turn<'a>(&'a self, name: &str) -> Result<Turn<'a>, OpError> {
        let mut names = self.names();
        let now = Instant::now();
        if let Some(gate) = names.get_mut(name) {
            if gate.checking {
                // Said apart from a wait, since this name may have no wrong
                // password against it at all. The screen says the wait's words
                // for both: the second of two taps a tenth of a second apart
                // is the only way a browser meets this.
                return Err(OpError::wait(
                    1,
                    "another try at this name is being checked — try again in 1 s",
                ));
            }
            if gate.open_at > now {
                let seconds = whole_seconds(gate.open_at - now);
                return Err(OpError::wait(
                    seconds,
                    format!("too many wrong passwords for this name — try again in {seconds} s"),
                ));
            }
            gate.checking = true;
        } else {
            // A crowd of made-up names would otherwise grow this forever; a
            // gate whose wait is over holds nothing worth keeping.
            if names.len() >= 1024 {
                names.retain(|_, gate| gate.checking || gate.open_at > now);
            }
            names.insert(
                name.to_string(),
                NameGate {
                    checking: true,
                    open_at: now,
                },
            );
        }
        Ok(Turn {
            passwords: self,
            name: name.to_string(),
        })
    }
}

/// A name's turn at being checked. Ended by `missed` or `matched`; dropped
/// without either (the database failed, say), the name is free again at the
/// wait it had.
struct Turn<'a> {
    passwords: &'a Passwords,
    name: String,
}

impl Turn<'_> {
    /// A wrong password: this name waits before its next try, as long as the
    /// misses so far have earned. Two are free, then 1, 2, 4, 8, 16 and 30
    /// seconds (ADR 0031).
    fn missed(self, failures: i64) {
        let wait = if failures < 2 {
            Duration::ZERO
        } else {
            Duration::from_secs(1 << (failures - 2).min(5)).min(LONGEST_WAIT)
        };
        let mut names = self.passwords.names();
        if let Some(gate) = names.get_mut(&self.name) {
            gate.open_at = Instant::now() + wait;
        }
    }

    /// The right password: the name owes nothing.
    fn matched(self) {
        let mut names = self.passwords.names();
        names.remove(&self.name);
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        let mut names = self.passwords.names();
        if let Some(gate) = names.get_mut(&self.name) {
            gate.checking = false;
        }
    }
}

/// Seconds to say, rounded up, and never zero: a refusal that says "try again
/// in 0 s" invites the very try it just refused.
fn whole_seconds(left: Duration) -> u64 {
    left.as_secs() + u64::from(left.subsec_nanos() > 0)
}

/// The threads allowed to hash or check a password: `PASSWORD_WORKERS` at
/// once, and a line of `PASSWORD_LINE` behind them. The web door calls
/// sign-in on the blocking pool, so waiting here holds no request worker.
#[derive(Default)]
struct PasswordWork {
    line: Mutex<PasswordLine>,
    freed: Condvar,
}

#[derive(Default)]
struct PasswordLine {
    running: usize,
    waiting: usize,
    /// Passwords hashed and passwords checked since this Core opened. Read
    /// only by the tests, which prove with them that a refused sign-in did no
    /// password work and an unknown name did the same work as a known one.
    hashed: u64,
    verified: u64,
}

impl PasswordWork {
    fn run<T>(
        &self,
        count: impl FnOnce(&mut PasswordLine),
        work: impl FnOnce() -> T,
    ) -> Result<T, OpError> {
        let mut line = self.line.lock().unwrap_or_else(PoisonError::into_inner);
        if line.running >= PASSWORD_WORKERS {
            if line.waiting >= PASSWORD_LINE {
                return Err(OpError::busy());
            }
            line.waiting += 1;
            while line.running >= PASSWORD_WORKERS {
                line = self
                    .freed
                    .wait(line)
                    .unwrap_or_else(PoisonError::into_inner);
            }
            line.waiting -= 1;
        }
        line.running += 1;
        count(&mut line);
        drop(line);
        // Released on the way out whatever happens, a panic in Argon2 included,
        // or one crash would shrink the pool for good.
        struct Release<'a>(&'a PasswordWork);
        impl Drop for Release<'_> {
            fn drop(&mut self) {
                let mut line = self.0.line.lock().unwrap_or_else(PoisonError::into_inner);
                line.running -= 1;
                self.0.freed.notify_one();
            }
        }
        let _release = Release(self);
        Ok(work())
    }

    /// Salt and hash a new password.
    fn hash(&self, password: &str) -> Result<String, OpError> {
        self.run(|line| line.hashed += 1, || argon2_hash(password))?
    }

    /// Whether `password` matches `encoded`. With no hash to check against,
    /// because no Person has this name, it checks against a stand-in hashed
    /// the same way and answers no: an unknown name costs what a known one
    /// does, so the time taken does not say who has an account here
    /// (ADR 0031).
    fn verify(&self, password: &str, encoded: Option<&str>) -> Result<bool, OpError> {
        self.run(
            |line| line.verified += 1,
            || {
                let stand_in = STAND_IN_HASH
                    .as_deref()
                    .map_err(|e| OpError::internal(e.clone()))?;
                // A stored hash that cannot be read matches nothing, as it
                // always has: it is a wrong password, counted like one.
                let real = encoded.and_then(|encoded| PasswordHash::new(encoded).ok());
                let checked = match &real {
                    Some(parsed) => parsed.clone(),
                    None => PasswordHash::new(stand_in).map_err(|e| {
                        OpError::internal(format!("cannot read the stand-in hash: {e}"))
                    })?,
                };
                let matched = Argon2::default()
                    .verify_password(password.as_bytes(), &checked)
                    .is_ok();
                Ok(matched && real.is_some())
            },
        )?
    }
}

/// What an unknown name's password is checked against. Made once, at the same
/// cost as every real one, of a password nobody chose.
static STAND_IN_HASH: LazyLock<Result<String, String>> =
    LazyLock::new(|| argon2_hash(&generate_secret()).map_err(|e| e.message));

/// Argon2id at the cost ADR 0031 names: 20 MiB, two passes, roughly a tenth of
/// a second. Passwords are short human-chosen secrets, not Secrets, so each is
/// salted and hashed on its own. Called only through `PasswordWork`.
fn argon2_hash(password: &str) -> Result<String, OpError> {
    let params = Params::new(20 * 1024, 2, 1, None)
        .map_err(|e| OpError::internal(format!("cannot configure password hashing: {e}")))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    argon
        .hash_password_with_salt(password.as_bytes(), &random_bytes(16))
        .map(|hash| hash.to_string())
        .map_err(|e| OpError::internal(format!("cannot hash password: {e}")))
}

/// The part of a typed password that counts, the same whether it is being set
/// or checked at login: a space at either end is no part of it (#140, ADR
/// 0031). A passphrase chosen with a stray space, or pasted with one, then
/// signs in whichever way it is typed. Every hash stored before #140 was
/// already of trimmed text, so treating login the same way needed no
/// migration. The sign-in screen counts the minimum on trimmed text too.
fn what_counts(password: &str) -> &str {
    password.trim()
}

/// A password being set, checked for its length first: that is free, and the
/// hash is not.
fn new_password(password: &str) -> Result<&str, OpError> {
    let password = required_text(what_counts(password), "password")?;
    if password.chars().count() < PASSWORD_MINIMUM {
        return Err(OpError::bad_request(format!(
            "a password needs at least {PASSWORD_MINIMUM} characters"
        )));
    }
    Ok(password)
}

/// Where the Credential in hand keeps its agent choice: its Session's row or
/// its Access Key's.
fn setting_row_of(caller: &Caller) -> Result<(&'static str, &str), OpError> {
    match (&caller.session_id, &caller.access_key_id) {
        (Some(session_id), _) => Ok(("sessions", session_id)),
        (None, Some(key_id)) => Ok(("access_keys", key_id)),
        (None, None) => Err(OpError::unauthorized(
            "a Job Key shares nothing, so it keeps no agent choice",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Core on a fresh database of its own, with nobody in it yet.
    fn a_core() -> (tempfile::TempDir, Core) {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open(dir.path()).unwrap());
        (dir, Core::open(db))
    }

    /// Passwords hashed and checked so far: how a test sees password work
    /// without timing it, since a timed test flakes on a busy machine.
    fn work(core: &Core) -> (u64, u64) {
        let line = core.passwords.work.line.lock().unwrap();
        (line.hashed, line.verified)
    }

    const PASSWORD: &str = "a password only its person knows";

    /// Every door that sets a password refuses a request it will refuse
    /// anyway before hashing anything (#138): first-person on an instance
    /// already set up, and an Invite or recovery link that is wrong or spent.
    #[test]
    fn a_refused_door_hashes_nothing() {
        let (_dir, core) = a_core();
        core.create_first_person("cook", PASSWORD, "laptop")
            .unwrap();
        assert_eq!(work(&core), (1, 0));

        let refused = core
            .create_first_person("stranger", PASSWORD, "x")
            .unwrap_err();
        assert_eq!(refused.kind, ErrorKind::Unauthorized, "{refused}");
        let refused = core
            .redeem_invite("/invite/not-a-real-one", "stranger", PASSWORD, "x")
            .unwrap_err();
        assert_eq!(refused.kind, ErrorKind::Unauthorized, "{refused}");
        let refused = core
            .redeem_recovery("/recover/not-a-real-one", PASSWORD, "x")
            .unwrap_err();
        assert_eq!(refused.kind, ErrorKind::Unauthorized, "{refused}");

        // A spent link is refused unhashed too.
        let invite = core.mint_invite(false).unwrap();
        core.redeem_invite(&invite, "Marie", PASSWORD, "x").unwrap();
        assert_eq!(work(&core), (2, 0));
        let refused = core
            .redeem_invite(&invite, "Paul", PASSWORD, "x")
            .unwrap_err();
        assert_eq!(refused.kind, ErrorKind::Unauthorized, "{refused}");
        assert_eq!(work(&core), (2, 0), "no refusal above hashed a password");
    }

    /// A password checked just before a recovery replaced it signs nobody in
    /// just after (#919), and nor does one whose account ended meanwhile. The
    /// sign-in is held at its password check while either changes under it.
    #[test]
    fn a_password_replaced_while_it_was_checked_opens_nothing() {
        let another = argon2_hash("another only they know").unwrap();
        for change in [
            "UPDATE people SET password_hash = ?1",
            "UPDATE people SET disabled = ?1 IS NOT NULL",
        ] {
            overtaken_by(change, &another);
        }
    }

    fn overtaken_by(change: &str, another: &str) {
        let (_dir, core) = a_core();
        core.create_first_person("cook", PASSWORD, "laptop")
            .unwrap();
        let count = |table: &str| -> i64 {
            let count = format!("SELECT COUNT(*) FROM {table}");
            core.db()
                .with_conn(|conn| Ok(conn.query_row(&count, [], |row| row.get(0)).unwrap()))
                .unwrap()
        };
        std::thread::scope(|scope| {
            // Every password worker is busy, so the sign-in waits in line,
            // which it joins once it has read the hash it checks against.
            let passwords = &core.passwords.work;
            passwords.line.lock().unwrap().running = PASSWORD_WORKERS;
            let signing_in = scope.spawn(|| core.log_in("cook", PASSWORD, "not theirs"));
            while passwords.line.lock().unwrap().waiting == 0 {
                assert!(!signing_in.is_finished(), "it never waited: {change}");
                std::thread::sleep(Duration::from_millis(5));
            }
            core.db()
                .with_conn(|conn| {
                    conn.execute(change, params![another]).unwrap();
                    Ok(())
                })
                .unwrap();
            passwords.line.lock().unwrap().running = 0;
            passwords.freed.notify_all();
            let refused = signing_in.join().unwrap().unwrap_err();
            assert_eq!(refused.kind, ErrorKind::Unauthorized, "{refused}");
        });
        assert_eq!(count("sessions"), 1, "the laptop's alone: {change}");
        // The password was right when it was checked, not a wrong one.
        assert_eq!(count("login_failures"), 0, "{change}");
    }

    /// A name nobody holds is checked against a password exactly as a real
    /// one is, so the time a wrong answer takes does not say who has an
    /// account here (ADR 0031, #138).
    #[test]
    fn an_unknown_name_is_checked_like_a_known_one() {
        let (_dir, core) = a_core();
        core.create_first_person("cook", PASSWORD, "laptop")
            .unwrap();
        let before = work(&core).1;
        core.log_in("cook", "not the password", "x").unwrap_err();
        assert_eq!(work(&core).1, before + 1, "a known name is checked once");
        let refused = core
            .log_in("nobody here", "not the password", "x")
            .unwrap_err();
        assert_eq!(
            work(&core).1,
            before + 2,
            "an unknown name is checked once too"
        );
        assert_eq!(refused.message, "that name and password do not match");
        // And the stand-in never lets anyone in, whatever they type.
        core.log_in("nobody at all", "", "x").unwrap_err();
    }

    /// A count of wrong passwords is forgotten an hour after its last miss
    /// (#373), for a name nobody holds as for one somebody does: a crowd of
    /// made-up names cannot grow the table without end, and when a count is
    /// forgotten says nothing about who has an account here (ADR 0031).
    #[test]
    fn a_count_of_misses_is_forgotten_an_hour_after_the_last_for_every_name_alike() {
        let (_dir, core) = a_core();
        core.create_first_person("cook", PASSWORD, "laptop")
            .unwrap();
        let counts = |core: &Core| -> Vec<(String, i64)> {
            core.db()
                .with_conn(|conn| {
                    let mut rows = conn
                        .prepare(
                            "SELECT name, consecutive_failures FROM login_failures ORDER BY name",
                        )
                        .unwrap();
                    Ok(rows
                        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                        .unwrap()
                        .map(Result::unwrap)
                        .collect())
                })
                .unwrap()
        };
        let age = |core: &Core, name: &str, minutes: i64| {
            core.db()
                .with_conn(|conn| {
                    conn.execute(
                        "UPDATE login_failures SET last_failed_at = \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2) WHERE name = ?1",
                        params![name, format!("-{minutes} minutes")],
                    )
                    .map_err(|e| OpError::internal(e.to_string()))
                })
                .unwrap();
        };
        core.log_in("cook", "not the password", "x").unwrap_err();
        core.log_in("nobody here", "not the password", "x")
            .unwrap_err();
        assert_eq!(
            counts(&core),
            [("cook".to_string(), 1), ("nobody here".to_string(), 1)]
        );

        // Within the hour a count stands, whoever's name it is.
        age(&core, "cook", 59);
        age(&core, "nobody here", 59);
        core.log_in("a third name", "not the password", "x")
            .unwrap_err();
        assert_eq!(counts(&core).len(), 3);

        // Past it, both are gone at the next miss of any name.
        age(&core, "cook", 61);
        age(&core, "nobody here", 61);
        core.log_in("a fourth name", "not the password", "x")
            .unwrap_err();
        assert_eq!(
            counts(&core),
            [
                ("a fourth name".to_string(), 1),
                ("a third name".to_string(), 1)
            ]
        );
    }

    /// The minimum is for a password being set. One set before it existed
    /// still signs in, because login never measures a password (#138).
    #[test]
    fn a_short_password_set_before_the_minimum_still_signs_in() {
        let (_dir, core) = a_core();
        core.create_first_person("cook", PASSWORD, "laptop")
            .unwrap();
        let old = argon2_hash("short").unwrap();
        core.db()
            .with_conn(|conn| {
                conn.execute("UPDATE people SET password_hash = ?1", params![old])
                    .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        core.log_in("cook", "short", "phone").unwrap();
    }

    /// A stored hash that cannot be read is a wrong password, counted and
    /// checked like one, not a failure of Kamosu's own.
    #[test]
    fn an_unreadable_hash_is_a_wrong_password() {
        let (_dir, core) = a_core();
        core.create_first_person("cook", PASSWORD, "laptop")
            .unwrap();
        core.db()
            .with_conn(|conn| {
                conn.execute("UPDATE people SET password_hash = 'not a hash'", [])
                    .map_err(|e| OpError::internal(e.to_string()))
            })
            .unwrap();
        let refused = core.log_in("cook", PASSWORD, "phone").unwrap_err();
        assert_eq!(refused.kind, ErrorKind::Unauthorized, "{refused}");
        assert_eq!(work(&core).1, 1);
    }

    /// A space at either end of a password is no part of it, on every path
    /// that sets one and at login alike (#140). Typed as chosen or without the
    /// spaces, it signs in.
    #[test]
    fn outer_spaces_are_no_part_of_a_password() {
        let signs_in = |core: &Core, name: &str, chosen: &str| {
            for typed in [chosen, chosen.trim()] {
                core.log_in(name, typed, "phone")
                    .unwrap_or_else(|e| panic!("{name} typing {typed:?}: {e}"));
            }
        };
        for chosen in ["blue kettle soup ", " blue kettle soup"] {
            let (_dir, core) = a_core();
            core.create_first_person("cook", chosen, "laptop").unwrap();
            signs_in(&core, "cook", chosen);

            let invite = core.mint_invite(false).unwrap();
            core.redeem_invite(&invite, "Marie", chosen, "x").unwrap();
            signs_in(&core, "Marie", chosen);

            // Paul joins with another password, so signing in with the one
            // recovery sets proves recovery set it.
            let invite = core.mint_invite(false).unwrap();
            core.redeem_invite(&invite, "Paul", PASSWORD, "x").unwrap();
            let recovery = core.mint_recovery_link(None, "Paul").unwrap();
            core.redeem_recovery(&recovery, chosen, "x").unwrap();
            signs_in(&core, "Paul", chosen);
        }
    }

    /// Never "try again in 0 s": a part of a second left is a whole one.
    #[test]
    fn the_wait_is_said_in_whole_seconds_rounded_up() {
        assert_eq!(whole_seconds(Duration::from_millis(1)), 1);
        assert_eq!(whole_seconds(Duration::from_secs(2)), 2);
        assert_eq!(whole_seconds(Duration::from_millis(2001)), 3);
    }
}

//! What Kamosu defends, asserted in one place (#79, ADR 0031–0034).
//!
//! Every guarantee here cuts across the whole program rather than belonging to
//! one feature, which is why none of them could be written until the features
//! existed. They are the properties an Operator is promised, checked against
//! the running instance through its real Doors.
//!
//! The companion to this file is prose: `SECURITY.md` says what Kamosu does
//! *not* defend, and that list is maintained alongside these tests. An entry
//! there that stops being true is worse than one that never existed
//! (ADR 0034).

mod support;

use serde_json::{Value, json};

/// The stranger-lane test drives `probe_job`, so it exists only under
/// `test-jobs`. Without the feature this failure stands in for it, as the one
/// in `behaviour.rs` does for that suite (#123): a defence compiled out in
/// silence reads the same as a defence that holds.
#[cfg(not(feature = "test-jobs"))]
#[test]
fn the_defences_need_the_test_jobs_feature() {
    panic!(
        "\n\n    The stranger-lane defence needs `--features test-jobs`: run `just test`, \
         or `cargo test --features test-jobs`.\n\n"
    );
}

/// The first Person on a fresh instance, who is its Operator, and an Access
/// Key that acts as them.
fn operator(app: &support::TestApp) -> (String, String) {
    let (status, created) = app.post_auth(
        "/auth/first-person",
        &json!({
            "name": "Stéphane",
            "password": "a password only its person knows",
            "session_name": "first browser",
        })
        .to_string(),
    );
    assert_eq!(status, 200, "{created}");
    let person = created["result"]["person"]["id"]
        .as_str()
        .expect("the Operator's id")
        .to_string();
    let key = app
        .core
        .mint_operator_key(&person, "agent", false)
        .expect("an Access Key")
        .secret;
    (person, key)
}

/// Every value stored anywhere in the database, as text. Used to ask the one
/// question that matters about a Secret at rest: whether the instance kept a
/// copy of it.
fn everything_stored(app: &support::TestApp) -> String {
    app.core
        .db()
        .with_conn(|conn| {
            let tables: Vec<String> = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
                .and_then(|mut q| {
                    q.query_map([], |row| row.get::<_, String>(0))?
                        .collect::<Result<Vec<_>, _>>()
                })
                .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;

            let mut everything = String::new();
            for table in tables {
                let mut q = conn
                    .prepare(&format!("SELECT * FROM \"{table}\""))
                    .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;
                let columns = q.column_count();
                let mut rows = q
                    .query([])
                    .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;
                while let Some(row) = rows
                    .next()
                    .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?
                {
                    for index in 0..columns {
                        if let Ok(value) = row.get::<_, rusqlite::types::Value>(index) {
                            everything.push_str(&format!("{value:?}"));
                            everything.push('\n');
                        }
                    }
                }
            }
            Ok(everything)
        })
        .expect("read the whole database")
}

/// Every table that carries a Secret, found by looking rather than by being
/// told. A sixth Secret added later is swept into these assertions without
/// anyone remembering to add it here.
fn tables_holding_a_secret(app: &support::TestApp) -> Vec<String> {
    app.core
        .db()
        .with_conn(|conn| {
            let tables: Vec<String> = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
                .and_then(|mut q| {
                    q.query_map([], |row| row.get::<_, String>(0))?
                        .collect::<Result<Vec<_>, _>>()
                })
                .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;
            let mut carrying = Vec::new();
            for table in tables {
                let columns: Vec<String> = conn
                    .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
                    .and_then(|mut q| {
                        q.query_map([], |row| row.get::<_, String>(0))?
                            .collect::<Result<Vec<_>, _>>()
                    })
                    .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;
                if columns.iter().any(|column| column == "secret_hash") {
                    carrying.push(table);
                }
            }
            Ok(carrying)
        })
        .expect("find the tables carrying a Secret")
}

fn columns_of(app: &support::TestApp, table: &str) -> Vec<String> {
    app.core
        .db()
        .with_conn(|conn| {
            conn.prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
                .and_then(|mut q| {
                    q.query_map([], |row| row.get::<_, String>(0))?
                        .collect::<Result<Vec<_>, _>>()
                })
                .map_err(|e| kamosu::core::OpError::internal(e.to_string()))
        })
        .expect("read a table's columns")
}

// --- A header is never authority (ADR 0033) ----------------------------------

/// The headers a reverse proxy conventionally sets, and which a visitor can
/// therefore write for themselves. Kamosu publishes one plain HTTP port and
/// assumes the proxy did nothing but carry the bytes, so not one of these may
/// stand in for a Credential or widen one.
const FORGEABLE: &[(&str, &str)] = &[
    ("X-Forwarded-For", "127.0.0.1"),
    ("X-Real-IP", "127.0.0.1"),
    ("X-Forwarded-Proto", "https"),
    ("X-Forwarded-Host", "kamosu.example"),
    ("X-Forwarded-User", "Stéphane"),
    ("X-Authenticated-User", "Stéphane"),
    ("X-Remote-User", "Stéphane"),
    ("X-Auth-Request-User", "Stéphane"),
    ("X-Forwarded-Access-Token", "anything at all"),
    ("Remote-User", "Stéphane"),
    ("Forwarded", "for=127.0.0.1;proto=https"),
];

/// The test ADR 0033 sets itself: Kamosu on its own port with no proxy in
/// front is exactly as safe as Kamosu behind one, minus encryption in
/// transit. Nothing a request carries, other than the Secret itself, is read
/// as authority to do anything.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_request_header_is_read_as_authority() {
    let app = support::spawn_app();
    let (person, key) = operator(&app);

    // An Operation needing a Person, asked with every forgeable header at once
    // and no Credential. Sent together rather than one at a time because a
    // header that were trusted would be trusted alongside the others too.
    let all_at_once: Vec<(&str, &str)> = FORGEABLE.to_vec();
    let (status, refused) = app.post_op_with_headers("list_jobs", &all_at_once, "{}");
    assert_eq!(
        status, 401,
        "a pile of proxy headers is not a Credential: {refused}"
    );

    // And one at a time, so a single trusted header cannot hide behind the
    // others being ignored. The Person's own id and name are used as the
    // values, which is the most a forged header could ever hope to assert.
    for (field, _) in FORGEABLE {
        for value in [person.as_str(), "Stéphane"] {
            let (status, refused) = app.post_op_with_headers("list_jobs", &[(field, value)], "{}");
            assert_eq!(
                status, 401,
                "{field}: {value} must not authorise anything: {refused}"
            );
        }
    }

    // The same headers must not widen a Credential that *is* real. A read-only
    // Access Key stays read-only however the request is dressed up.
    let read_only = app
        .core
        .mint_access_key(&person, "a read-only agent", true)
        .expect("a read-only Access Key")
        .secret;
    let with_key: Vec<(&str, &str)> = FORGEABLE
        .iter()
        .copied()
        .chain([("Authorization", "Bearer placeholder")])
        .collect();
    let mut dressed_up = with_key.clone();
    let bearer = format!("Bearer {read_only}");
    dressed_up.last_mut().expect("the Authorization header").1 = bearer.as_str();
    let (status, refused) = app.post_op_with_headers(
        "create_kitchen",
        &dressed_up,
        &json!({ "name": "A Kitchen a read-only Key may not create" }).to_string(),
    );
    assert_eq!(
        status, 401,
        "a read-only Key stays read-only whatever headers arrive: {refused}"
    );
    assert!(
        refused["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .contains("read-only"),
        "and is refused for being read-only, not for the headers: {refused}"
    );

    // A real Credential still works, so the test above is not passing because
    // the Operation is simply broken.
    assert_eq!(app.post_op("list_jobs", Some(&key), "{}").0, 200);

    // And the same at the other Door. Both are built by walking one Catalogue
    // (ADR 0001) and `tests/parity.rs` exists because they can still drift, so
    // the header rule is asked of the MCP door in its own words rather than
    // inferred from the web door's answer.
    let call = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": "list_jobs", "arguments": {} },
    })
    .to_string();
    // The positive control first: the same call, under a real Key, succeeds.
    // Without this the loop below would pass just as happily against a Door
    // that refused everything.
    let (_, allowed) = app.post_mcp(&call, Some(&key));
    assert!(
        !allowed["error"].is_object() && !allowed["result"]["isError"].as_bool().unwrap_or(false),
        "a real Key must work at the MCP door, or the loop below proves nothing: {allowed}"
    );

    for (field, value) in FORGEABLE {
        let (_, answered) = app.post_mcp_with_headers(&call, &[(field, value)]);
        let refused = answered["error"].is_object()
            || answered["result"]["isError"].as_bool().unwrap_or(false);
        assert!(
            refused,
            "{field}: {value} must not authorise anything at the MCP door: {answered}"
        );
    }
}

// --- Every Secret but a Share Link is the same shape (ADR 0031, #682) ---------

/// One Secret as some Operation handed it out, and how to end it.
struct Secret {
    /// What it is called in the glossary, for a failure message that names the
    /// thing rather than a row.
    what: &'static str,
    /// The raw Secret, exactly once, as its caller received it.
    raw: String,
    /// The table it is recorded in, so the sweep below can account for every
    /// Secret-bearing table by the end.
    table: &'static str,
}

/// Mint one of every Secret Kamosu has, each through a real Door.
///
/// Minting a Secret that lets an agent act as you is deliberately closed to
/// agents: `mint_access_key`, `mint_invite` and `mint_recovery_link` are all
/// `session_only`, so a leaked Key cannot be turned into an account
/// (ADR 0031). That is why the Session logged in below does most of the work
/// here rather than the Access Key.
fn every_secret(app: &support::TestApp, key: &str) -> Vec<Secret> {
    let mut secrets = Vec::new();

    // A Session, from logging in.
    let logged_in = app.post_auth_response(
        "/auth/login",
        &json!({
            "name": "Stéphane",
            "password": "a password only its person knows",
            "session_name": "laptop",
        })
        .to_string(),
    );
    assert_eq!(logged_in.status, 200, "{}", logged_in.text());
    let session = logged_in
        .headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .and_then(|(_, value)| value.split(';').next())
        .and_then(|pair| pair.strip_prefix("__Host-kamosu_session="))
        .expect("an HttpOnly Session cookie")
        .to_string();
    secrets.push(Secret {
        what: "a Session",
        raw: session.clone(),
        table: "sessions",
    });

    // An Access Key, minted by the logged-in Person rather than by another
    // Key: an agent cannot mint itself a second pair of hands.
    let (status, minted) = app.post_op(
        "mint_access_key",
        Some(&session),
        &json!({ "name": "another agent" }).to_string(),
    );
    assert_eq!(status, 200, "{minted}");
    secrets.push(Secret {
        what: "an Access Key",
        raw: minted["result"]["secret"]
            .as_str()
            .expect("a Secret")
            .into(),
        table: "access_keys",
    });

    // A Calendar Link, which a calendar app reads the plan with (#491), made
    // by the Person logged in, as a key is.
    let (status, made) = app.post_op("make_calendar_link", Some(&session), "{}");
    assert_eq!(status, 200, "{made}");
    secrets.push(Secret {
        what: "a Calendar Link",
        raw: made["result"]["secret"].as_str().expect("a Secret").into(),
        table: "calendar_links",
    });

    // A Runner Key, minted by the Operator logged in directly (ADR 0048).
    let (status, minted) = app.post_op(
        "mint_runner_key",
        Some(&session),
        &json!({ "name": "the kitchen's Runner" }).to_string(),
    );
    assert_eq!(status, 200, "{minted}");
    secrets.push(Secret {
        what: "a Runner Key",
        raw: minted["result"]["secret"]
            .as_str()
            .expect("a Secret")
            .into(),
        table: "runner_keys",
    });

    // A Job Key, which comes with the Job a Runner takes: a link Kamosu
    // cannot read, kept for an agent.
    #[cfg(feature = "test-jobs")]
    kamosu::web_import::allow_loopback_fetches_for_tests();
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral");
    std_listener.set_nonblocking(true).unwrap();
    let listener = tokio::net::TcpListener::from_std(std_listener).expect("async listener");
    let page = format!("http://{}/post", listener.local_addr().expect("local addr"));
    tokio::spawn(async move {
        let router = axum::Router::new().route(
            "/post",
            axum::routing::get(|| async {
                axum::response::Html(
                    "<html><head><title>A post</title></head><body>No recipe.</body></html>",
                )
            }),
        );
        axum::serve(listener, router).await.expect("page server");
    });
    let (status, asked) = app.post_op(
        "import_web_link",
        Some(key),
        &json!({ "url": page }).to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    support::wait_terminal(app, Some(key), asked["result"]["job_id"].as_str().unwrap());
    let runner = secrets.last().expect("the Runner Key").raw.clone();
    let (status, handed) = app.post_op(
        "ask_for_work",
        Some(&runner),
        &json!({ "runner_version": env!("CARGO_PKG_VERSION"), "ask": "the ask that took it" })
            .to_string(),
    );
    assert_eq!(status, 200, "{handed}");
    secrets.push(Secret {
        what: "a Job Key",
        raw: handed["result"]["job"]["job_key"]
            .as_str()
            .expect("a Job Key")
            .into(),
        table: "job_keys",
    });

    // An Invite for a new Person, and a recovery link for an existing one.
    // Both are account links, and both are spent on first use.
    for (what, operation, input) in [
        ("an Invite", "mint_invite", json!({})),
        (
            "a recovery link",
            "mint_recovery_link",
            json!({ "name": "Stéphane" }),
        ),
    ] {
        let (status, minted) = app.post_op(operation, Some(&session), &input.to_string());
        assert_eq!(status, 200, "{minted}");
        let link = minted["result"]["link"].as_str().expect("a link");
        secrets.push(Secret {
            what,
            raw: link.rsplit('/').next().expect("a Secret").to_string(),
            table: "account_links",
        });
    }

    // A Kitchen Invite.
    let (status, kitchen) = app.post_op(
        "create_kitchen",
        Some(key),
        &json!({ "name": "Sunday Kitchen" }).to_string(),
    );
    assert_eq!(status, 200, "{kitchen}");
    let kitchen_id = kitchen["result"]["id"].as_str().expect("a Kitchen");
    let (status, invited) = app.post_op(
        "invite_to_kitchen",
        Some(key),
        &json!({ "kitchen_id": kitchen_id }).to_string(),
    );
    assert_eq!(status, 200, "{invited}");
    secrets.push(Secret {
        what: "a Kitchen Invite",
        raw: invited["result"]["secret"]
            .as_str()
            .expect("a Secret")
            .to_string(),
        table: "kitchen_invites",
    });

    // A Cookbook Invite: the one-use link to write one Cookbook together
    // (#131).
    let (status, invited) = app.post_op("invite_to_cookbook", Some(key), "{}");
    assert_eq!(status, 200, "{invited}");
    secrets.push(Secret {
        what: "a Cookbook Invite",
        raw: invited["result"]["secret"]
            .as_str()
            .expect("a Secret")
            .to_string(),
        table: "cookbook_invites",
    });

    // A Share Link's token.
    let (token, _branch_id) = a_shared_recipe(app, key);
    secrets.push(Secret {
        what: "a Share Link",
        raw: token,
        table: "share_links",
    });

    secrets
}

/// A recipe in its writer's Cookbook, shared, as a stranger would meet it.
/// Answers the Share Link's token and the Branch it names.
fn a_shared_recipe(app: &support::TestApp, key: &str) -> (String, String) {
    let (status, created) = app.post_op(
        "create_recipe",
        Some(key),
        &json!({ "title": "Tarte aux pommes" }).to_string(),
    );
    assert_eq!(status, 200, "{created}");
    let branch_id = created["result"]["branch_id"]
        .as_str()
        .expect("a Branch")
        .to_string();

    support::give_an_address(app);
    let (status, shared) = app.post_op(
        "share_recipe",
        Some(key),
        &json!({ "branch_id": branch_id }).to_string(),
    );
    assert_eq!(status, 200, "{shared}");
    let token = shared["result"]["url"]
        .as_str()
        .expect("a link")
        .rsplit('/')
        .next()
        .expect("a token")
        .to_string();
    (token, branch_id)
}

/// ADR 0031's rule, checked against every Secret the instance can hand out:
/// 256 bits, and kept only as a hash — save the Share Link, which is named
/// after its recipe (#682) and kept readable (#171), and only in its own row
/// (ADR 0031 as amended).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_secret_but_a_share_link_is_256_bits_and_hashed_at_rest() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);
    let secrets = every_secret(&app, &key);

    let stored = everything_stored(&app);
    for secret in &secrets {
        // A Share Link reads one recipe that the disk already holds. So it is
        // kept, for the share screen to show its address again (#171), and it
        // is the recipe's name and a few random characters (#682).
        if secret.what == "a Share Link" {
            continue;
        }
        // 256 bits, written as hex.
        assert_eq!(
            secret.raw.len(),
            64,
            "{} must be 256 bits, got {} characters",
            secret.what,
            secret.raw.len()
        );
        assert!(
            secret.raw.chars().all(|c| c.is_ascii_hexdigit()),
            "{} must be hex: {}",
            secret.what,
            secret.raw
        );

        // Hashed at rest. Whoever holds the disk holds everything Kamosu
        // stores, so what it stores must not be the Secret itself.
        assert!(
            !stored.contains(&secret.raw),
            "{} is stored in the clear somewhere in the database",
            secret.what
        );
    }

    // The Share Link's Secret is kept in its own row and nowhere else, and it
    // is still looked up by its hash.
    let link = &secrets
        .iter()
        .find(|s| s.what == "a Share Link")
        .expect("a Share Link")
        .raw;
    let (kept, hashed): (String, String) = app
        .core
        .db()
        .with_conn(|conn| {
            conn.query_row("SELECT secret, secret_hash FROM share_links", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .map_err(|e| kamosu::core::OpError::internal(e.to_string()))
        })
        .expect("the Share Link's row");
    assert_eq!(&kept, link);
    assert_ne!(
        &hashed, link,
        "the lookup column holds a hash, not the Secret"
    );
    assert_eq!(
        stored.matches(link.as_str()).count(),
        1,
        "a Share Link's Secret is kept once, in its own row, and nowhere else"
    );

    // No two Secrets are alike, which is the entropy claim made concrete
    // rather than asserted about a generator.
    let mut all: Vec<&str> = secrets.iter().map(|s| s.raw.as_str()).collect();
    all.sort_unstable();
    let before = all.len();
    all.dedup();
    assert_eq!(before, all.len(), "two Secrets came out the same");

    // Every kind of Secret the instance can hand out is one this test actually
    // minted. A new kind added later fails here until it is swept in, which is
    // what stops this file quietly becoming a partial sweep.
    let carrying = tables_holding_a_secret(&app);
    assert!(
        carrying.len() >= 6,
        "expected every kind of Secret to be found, got {carrying:?}"
    );
    for table in &carrying {
        assert!(
            secrets.iter().any(|s| s.table == table),
            "a kind of Secret this test never mints exists ({table}); add it to `every_secret`"
        );
    }
}

/// Never on a clock, asked of the Secret rather than of the schema.
///
/// Every Secret is aged a year and then used. A Secret that stopped working
/// because time passed would fail here whatever the column that did it was
/// called, which a sweep for names like `expires_at` could not promise: a
/// column named `dies_at` would sail straight through one.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_secret_still_works_a_year_after_it_was_made() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);
    let secrets = every_secret(&app, &key);

    // Push everything the instance recorded about when these were made, and
    // when they were last used, a year into the past. There is no clock to
    // fast-forward, so the rows move instead.
    for table in tables_holding_a_secret(&app) {
        let columns = columns_of(&app, &table);
        for column in ["created_at", "last_used_at"] {
            if !columns.iter().any(|held| held == column) {
                continue;
            }
            app.core
                .db()
                .with_conn(|conn| {
                    conn.execute(
                        &format!(
                            "UPDATE \"{table}\" SET \"{column}\" = \
                             strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 year') \
                             WHERE \"{column}\" IS NOT NULL"
                        ),
                        [],
                    )
                    .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;
                    Ok(())
                })
                .expect("age the Secrets");
        }
    }

    // A year-old Cookbook Invite is still one somebody may open.
    let cookbook_invite = &secrets
        .iter()
        .find(|s| s.what == "a Cookbook Invite")
        .expect("a Cookbook Invite")
        .raw;
    let invitee = app.core.create_person("Camille").expect("person");
    let invitee_key = app
        .core
        .mint_access_key(&invitee, "browser", false)
        .unwrap()
        .secret;
    let (status, read) = app.post_op(
        "read_cookbook_invite",
        Some(&invitee_key),
        &json!({ "secret": cookbook_invite }).to_string(),
    );
    assert_eq!(
        status, 200,
        "a year-old Cookbook Invite stopped working: {read}"
    );

    // The hold on the Job is a year past its deadline too. That is a clock,
    // so it sends the Job back to waiting and spends no Job Key.
    app.core
        .db()
        .with_conn(|conn| {
            conn.execute(
                "UPDATE agent_jobs SET held_until = \
                 strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 year') WHERE held_until IS NOT NULL",
                [],
            )
            .map_err(|e| kamosu::core::OpError::internal(e.to_string()))
        })
        .expect("the hold moved");
    app.core
        .release_lapsed_holds()
        .expect("lapsed holds released");

    // The four that are Credentials in their own right still open the door.
    for secret in &secrets {
        match secret.what {
            "a Job Key" => assert_eq!(
                app.post_op("search_recipes", Some(&secret.raw), "{}").0,
                200,
                "a Job Key stopped working because a year passed"
            ),
            "a Runner Key" => assert_eq!(
                app.post_op(
                    "ask_for_work",
                    Some(&secret.raw),
                    &json!({ "runner_version": env!("CARGO_PKG_VERSION"), "ask": "the one ask" })
                        .to_string(),
                )
                .0,
                200,
                "a Runner Key stopped working because a year passed"
            ),
            "a Calendar Link" => assert_eq!(
                app.get(&format!("/calendar/{}.ics", secret.raw)).0,
                200,
                "a Calendar Link stopped working because a year passed"
            ),
            "a Session" | "an Access Key" => assert_eq!(
                app.post_op("list_jobs", Some(&secret.raw), "{}").0,
                200,
                "{} stopped working because a year passed",
                secret.what
            ),
            _ => {}
        }
    }

    // And the Share Link, which is the one a stranger holds, still opens.
    let token = &secrets
        .iter()
        .find(|s| s.what == "a Share Link")
        .expect("a Share Link")
        .raw;
    let (status, _, page) = app.get(&format!("/s/{token}"));
    assert_eq!(status, 200, "a year-old Share Link must still open");
    assert!(
        page.contains("Tarte aux pommes"),
        "and must still show the recipe: {page}"
    );
}

/// Shown once: a Secret is answered at the moment it is minted and never
/// again. Listing what exists names it and says when it was last used, which
/// is the whole answer to a leak (ADR 0031). A Share Link's address is read
/// again only through its own recipe's `get_share_link` (#171), never in a
/// listing like these.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_secret_is_never_read_back_in_a_listing() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);
    let secrets = every_secret(&app, &key);

    for (operation, input) in [
        ("list_access_keys", json!({})),
        ("list_sessions", json!({})),
        ("list_runner_keys", json!({})),
        ("get_cookbook", json!({})),
    ] {
        let (status, listed) = app.post_op(operation, Some(&key), &input.to_string());
        assert_eq!(status, 200, "{listed}");
        let text = listed.to_string();
        for secret in &secrets {
            assert!(
                !text.contains(&secret.raw),
                "{operation} answered {} a second time",
                secret.what
            );
        }
    }

    // A Share Link's address is read again only by asking for that recipe's
    // link (`get_share_link`, #171), never in an ordinary answer like this.
    let (status, standing) = app.post_op("list_kitchens", Some(&key), &json!({}).to_string());
    assert_eq!(status, 200, "{standing}");
    assert!(
        !standing
            .to_string()
            .contains(&secrets.last().expect("a Share Link").raw),
        "a Share Link's token must not come back in an ordinary answer"
    );
}

/// Individually revocable: ending one Secret ends that one and leaves every
/// other working.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ending_one_secret_leaves_every_other_one_working() {
    let app = support::spawn_app();
    let (person, _key) = operator(&app);

    let first = app
        .core
        .mint_access_key(&person, "first agent", false)
        .expect("a Key")
        .secret;
    let second = app
        .core
        .mint_access_key(&person, "second agent", false)
        .expect("a Key")
        .secret;

    let (status, listed) = app.post_op("list_access_keys", Some(&first), "{}");
    assert_eq!(status, 200, "{listed}");
    let first_id = listed["result"]["access_keys"]
        .as_array()
        .expect("the Keys")
        .iter()
        .find(|k| k["name"] == json!("first agent"))
        .and_then(|k| k["id"].as_str())
        .expect("the first Key's id")
        .to_string();

    let (status, revoked) = app.post_op(
        "revoke_access_key",
        Some(&second),
        &json!({ "access_key_id": first_id }).to_string(),
    );
    assert_eq!(status, 200, "{revoked}");

    assert_eq!(
        app.post_op("list_jobs", Some(&first), "{}").0,
        401,
        "the revoked Key is finished"
    );
    assert_eq!(
        app.post_op("list_jobs", Some(&second), "{}").0,
        200,
        "the other Key is untouched"
    );
}

// --- Throttling only where the secret is human-chosen (ADR 0031) -------------

/// A login body for the Operator `operator` creates, with the password given.
fn login_as_the_operator(password: &str) -> String {
    json!({
        "name": "Stéphane",
        "password": password,
        "session_name": "somewhere else",
    })
    .to_string()
}

/// The seconds a `busy` refusal says to wait, which the sign-in screen counts
/// down (#138). Absent means the refusal was not the throttle's.
fn seconds_to_wait(refused: &Value) -> Option<u64> {
    refused["error"]["retry_after_seconds"].as_u64()
}

/// A password is short and chosen by a person, so a wrong one makes the next
/// try for that name wait. Every Secret but a Share Link's is 256 bits, which
/// cannot be guessed, so throttling one would defend a door with no handle
/// while implying the size was not enough. A Share Link's is shorter and
/// throttled no more for it: a guess that hits reads one recipe (#682, ADR 0031
/// as amended). Nothing but the password path may slow down.
///
/// The wait holds nothing (#138). A try that arrives before it is over is
/// refused at once as busy, saying how long is left, rather than parked on a
/// thread until then — so a crowd of tries cannot freeze the instance, and
/// the throttle limits them however many arrive together.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn throttling_exists_only_where_the_secret_is_human_chosen() {
    let app = support::spawn_app();
    let (_person, _key) = operator(&app);
    let wrong = login_as_the_operator("not the password");
    let right = login_as_the_operator("a password only its person knows");

    // Two misses are free.
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);

    // The third, straight after, is refused unchecked: the name waits a
    // second first. Even the right password waits it out, which is the narrow
    // lockout ADR 0031 accepts: devices already signed in keep their Session.
    for body in [&wrong, &right] {
        let (status, refused) = app.post_auth("/auth/login", body);
        assert_eq!(status, 503, "{refused}");
        assert_eq!(refused["error"]["kind"], "busy", "{refused}");
        assert_eq!(seconds_to_wait(&refused), Some(1), "{refused}");
    }

    // Once the second has passed, the next try is checked, and a miss doubles
    // the wait.
    std::thread::sleep(std::time::Duration::from_millis(1100));
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);
    let (status, refused) = app.post_auth("/auth/login", &right);
    assert_eq!(status, 503, "{refused}");
    assert_eq!(seconds_to_wait(&refused), Some(2), "{refused}");

    // The right password after the wait gets in, and clears the count: the
    // try after it is free again.
    std::thread::sleep(std::time::Duration::from_millis(2100));
    assert_eq!(
        app.post_auth("/auth/login", &right).0,
        200,
        "wrong guesses must never lock the household out for longer than the wait"
    );
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);
    assert_eq!(
        app.post_auth("/auth/login", &right).0,
        200,
        "a correct password clears the count"
    );

    // Wrong bearer Secrets: refused at full speed, however many times. A
    // 256-bit Secret is answered by its size, not by a rate limit.
    let started = std::time::Instant::now();
    for attempt in 0..30 {
        let guess = format!("{attempt:064x}");
        assert_eq!(app.post_op("list_jobs", Some(&guess), "{}").0, 401);
    }
    let guessing = started.elapsed();
    assert!(
        guessing < std::time::Duration::from_secs(3),
        "guessing a Secret must not be throttled, 30 tries took {guessing:?}"
    );

    // And a Share Link token, which a stranger presents with no account at
    // all, is the same.
    let started = std::time::Instant::now();
    for attempt in 0..30 {
        let guess = format!("tarte-aux-pommes-{attempt:06}");
        let (status, _, _) = app.get(&format!("/s/{guess}"));
        assert_eq!(status, 404, "an unknown token is simply not found");
    }
    let enumerating = started.elapsed();
    assert!(
        enumerating < std::time::Duration::from_secs(3),
        "Share Link lookups must not be throttled, 30 tries took {enumerating:?}"
    );
}

/// Wrong passwords sent together, more of them than the runtime has workers,
/// leave every other request answering (#138). The wait used to sleep on a
/// request worker, so four tries at a throttled name froze the instance for
/// everyone for thirty seconds; and checking a password is ~20 MiB of Argon2
/// that used to run on those same workers.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn wrong_passwords_in_a_crowd_leave_every_other_request_answering() {
    let app = support::spawn_app();
    operator(&app);
    let wrong = login_as_the_operator("not the password");
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);

    // The name now waits. Eight more tries at it, and eight at names nobody
    // holds, each of which is checked against a password all the same.
    let strangers: Vec<String> = (0..8)
        .map(|n| {
            json!({ "name": format!("nobody {n}"), "password": "a guess at it", "session_name": "x" })
                .to_string()
        })
        .collect();
    std::thread::scope(|scope| {
        let crowd: Vec<_> = std::iter::repeat_n(&wrong, 8)
            .chain(strangers.iter())
            .map(|body| scope.spawn(|| app.post_auth("/auth/login", body).0))
            .collect();
        std::thread::sleep(std::time::Duration::from_millis(100));

        let started = std::time::Instant::now();
        let (status, answer) = app.post_op("instance_status", None, "{}");
        let took = started.elapsed();
        assert_eq!(status, 200, "{answer}");
        assert!(
            took < std::time::Duration::from_secs(1),
            "a crowd of wrong passwords froze an unrelated request for {took:?}"
        );
        for attempt in crowd {
            let status = attempt.join().expect("a sign-in attempt");
            assert!(
                matches!(status, 401 | 503),
                "a wrong password answered {status}"
            );
        }
    });
}

/// However many tries at one name arrive together, at most one is checked
/// (#138, choice A). The rest are refused at once as busy, with the seconds
/// left to wait — so sending guesses in parallel buys nothing over sending
/// them one at a time.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tries_at_one_name_sent_together_are_checked_one_at_a_time() {
    let app = support::spawn_app();
    operator(&app);
    let wrong = login_as_the_operator("not the password");
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);
    assert_eq!(app.post_auth("/auth/login", &wrong).0, 401);
    // Past the one-second wait, so exactly one of what follows may be checked.
    std::thread::sleep(std::time::Duration::from_millis(1100));

    let answers: Vec<(u16, Value)> = std::thread::scope(|scope| {
        let tries: Vec<_> = (0..12)
            .map(|_| scope.spawn(|| app.post_auth("/auth/login", &wrong)))
            .collect();
        tries
            .into_iter()
            .map(|t| t.join().expect("a try"))
            .collect()
    });
    let checked = answers.iter().filter(|(status, _)| *status == 401).count();
    assert_eq!(checked, 1, "exactly one try is checked: {answers:?}");
    for (status, answer) in answers.iter().filter(|(status, _)| *status != 401) {
        assert_eq!(*status, 503, "{answer}");
        assert_eq!(answer["error"]["kind"], "busy", "{answer}");
        let seconds = seconds_to_wait(answer).expect("a busy refusal says how long");
        assert!((1..=2).contains(&seconds), "{answer}");
    }
}

/// A new password has a minimum length, NIST SP 800-63B-4's fifteen
/// characters, wherever one is set (#138). The refusal names the number.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_new_password_must_be_fifteen_characters() {
    let app = support::spawn_app();
    let short = "fourteen chars";
    assert_eq!(short.chars().count(), 14);

    let (status, refused) = app.post_auth(
        "/auth/first-person",
        &json!({ "name": "Stéphane", "password": short, "session_name": "x" }).to_string(),
    );
    assert_eq!(status, 400, "{refused}");
    assert!(
        refused["error"]["message"].as_str().unwrap().contains("15"),
        "{refused}"
    );

    operator(&app);
    let invite = app.core.mint_invite(false).expect("an Invite");
    let (status, refused) = app.post_auth(
        "/auth/invite",
        &json!({ "link": invite, "name": "Marie", "password": short, "session_name": "x" })
            .to_string(),
    );
    assert_eq!(status, 400, "{refused}");
    assert!(
        refused["error"]["message"].as_str().unwrap().contains("15"),
        "{refused}"
    );

    let recovery = app
        .core
        .mint_recovery_link(None, "Stéphane")
        .expect("a recovery link");
    let (status, refused) = app.post_auth(
        "/auth/recover",
        &json!({ "link": recovery, "password": short, "session_name": "x" }).to_string(),
    );
    assert_eq!(status, 400, "{refused}");
    assert!(
        refused["error"]["message"].as_str().unwrap().contains("15"),
        "{refused}"
    );

    // Neither link was spent by a refusal: fifteen characters goes through.
    let long_enough = "fifteen charact";
    assert_eq!(long_enough.chars().count(), 15);
    let (status, answer) = app.post_auth(
        "/auth/invite",
        &json!({ "link": invite, "name": "Marie", "password": long_enough, "session_name": "x" })
            .to_string(),
    );
    assert_eq!(status, 200, "{answer}");
    let (status, answer) = app.post_auth(
        "/auth/recover",
        &json!({ "link": recovery, "password": long_enough, "session_name": "x" }).to_string(),
    );
    assert_eq!(status, 200, "{answer}");
}

// --- A stranger causes work, never work that scales (ADR 0032) ---------------

/// Work nobody signed in for runs one piece at a time behind a short line.
/// When the line is full the ask is refused outright, so the worst a stranger
/// can inflict is other strangers waiting. A member never queues behind them.
///
/// It needs `probe_job` to hold the lane's one worker, so it exists only under
/// `test-jobs`, which `just test` builds with.
///
/// The hold is a second, and filling the line takes five asks of a few
/// milliseconds each. That margin is wide but it is still a margin: a probe
/// that waited to be released would remove it, at the cost of a test-only
/// control nothing else needs.
#[cfg(feature = "test-jobs")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn unauthenticated_job_work_runs_in_one_lane() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);

    let (token, branch_id) = a_shared_recipe(&app, &key);

    // Hold the stranger lane's one worker first. A Sheet of this small recipe
    // is made faster than the next ask arrives, so a crowd of Sheets alone
    // never filled the line and the test passed or failed on timing (#154).
    // With the worker busy for a second, the line can only fill.
    let (status, answer) = app.post_op("probe_job", None, r#"{"steps":40,"delay_ms":25}"#);
    assert_eq!(status, 200, "a stranger's probe is taken: {answer}");

    // A crowd of strangers, each asking for a Sheet with no Credential. Asking
    // answers a job id at once, so these stack up rather than taking turns.
    let mut accepted = 0;
    let mut refused = 0;
    for _ in 0..40 {
        let (status, answer) = app.post_op(
            "make_shared_sheet",
            None,
            &json!({ "token": token }).to_string(),
        );
        match status {
            200 => accepted += 1,
            503 => {
                assert_eq!(
                    answer["error"]["kind"], "busy",
                    "a full line says busy: {answer}"
                );
                refused += 1;
            }
            other => panic!("unexpected {other} from a stranger's Sheet: {answer}"),
        }
    }
    assert!(
        refused > 0,
        "the stranger lane must refuse rather than grow: {accepted} accepted, none refused"
    );
    assert!(
        accepted > 0,
        "a stranger may still cause work: none of {refused} asks was accepted"
    );

    // With the stranger lane saturated, a member's own work is still taken.
    let (status, mine) = app.post_op(
        "make_sheet",
        Some(&key),
        &json!({ "branch_id": branch_id }).to_string(),
    );
    assert_eq!(
        status, 200,
        "a member never waits behind strangers (ADR 0032): {mine}"
    );
}

/// The other work a stranger can cause, and the reason it is bounded by
/// something other than a lane. A Share Link sent into a chat is fetched by
/// every messaging app that sees it, so the card those apps show is drawn once
/// and kept against the Version it shows. Varying the picture is not something
/// a stranger can do: a Version is frozen, so the same link is the same card
/// for ever.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_share_links_card_is_drawn_once_and_kept() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);
    let (token, _branch_id) = a_shared_recipe(&app, &key);

    let (status, content_type, first) = app.get_bytes(&format!("/s/{token}/card"), None);
    assert_eq!(status, 200, "a stranger gets the card with no account");
    assert_eq!(content_type, "image/png");
    assert!(!first.is_empty(), "the card has to be a picture");

    // Asked for again, byte for byte the same, and without being drawn again:
    // the kept file is what answers.
    let kept = app
        .data_dir()
        .expect("the test owns the data directory")
        .join("cards");
    let drawn: Vec<_> = std::fs::read_dir(&kept)
        .expect("the card was kept")
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(drawn.len(), 1, "one card was drawn, got {drawn:?}");
    assert!(
        drawn[0].starts_with("v_"),
        "the card is kept against the Version it shows, got {}",
        drawn[0]
    );

    for _ in 0..5 {
        let (status, _, again) = app.get_bytes(&format!("/s/{token}/card"), None);
        assert_eq!(status, 200);
        assert_eq!(again, first, "the same link must answer the same card");
    }
    let after: Vec<_> = std::fs::read_dir(&kept)
        .expect("the cards are still there")
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(
        after, drawn,
        "asking six times must not draw six cards (ADR 0032)"
    );
}

// --- The list is part of the product (ADR 0034) ------------------------------

/// The things Kamosu does not defend, shipped where the people who need
/// them will see them.
///
/// ADR 0034 says the list must be maintained, and an entry that stops being
/// true is worse than one that never existed. It lives in `SECURITY.md`,
/// which the README links. Settings carried a copy until #469 took it out:
/// no app shows its users such a list, so this checks the one place left.
#[test]
fn the_honest_list_is_shipped_whole() {
    let security = std::fs::read_to_string("SECURITY.md").expect("SECURITY.md");

    let list = security
        .split_once("## What Kamosu does not defend")
        .expect("SECURITY.md ships the list")
        .1
        .split("\n## ")
        .next()
        .expect("the section ends somewhere");

    for (what, said) in [
        ("the disk", "holds everything"),
        ("a Hand", "A Hand is not checked"),
        ("a Share Link", "cannot be recalled"),
        ("a guessed link", "can be guessed by somebody patient"),
        ("a stranger waiting", "make another stranger wait"),
        ("a stolen phone", "is a logged-in phone"),
        ("a name held off", "keep you from signing in"),
        ("the first setup", "whoever sets Kamosu up"),
        ("an agent", "including by text it reads"),
        ("an audit", "has not been audited"),
    ] {
        assert!(
            list.contains(said),
            "SECURITY.md stopped naming {what} ({said:?})"
        );
    }
}

// --- An uploaded picture is checked before it is opened (#31) ----------------

/// A picture arriving from anywhere is decided on by its header, before a
/// decoder is handed the bytes. Decoding is the one place an untrusted upload
/// makes Kamosu do arbitrary work, so everything cheap happens first.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_uploaded_picture_is_header_checked_before_it_is_decoded() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);

    use base64::Engine as _;
    let base64_of = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);

    // A picture arrives two ways, as raw bytes out of band or as base64 for a
    // Door that cannot carry them (ADR 0001). Both land on the same check,
    // which is what the pairs below assert rather than assume.

    // SVG is a document that can carry script, not a picture, and Kamosu has
    // no renderer for one.
    let svg = b"<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
    let (status, refused) = app.post_bytes("/api/photographs", Some(&key), "image/svg+xml", svg);
    assert_eq!(status, 400, "SVG must be refused out of band: {refused}");
    assert!(
        refused.to_string().to_ascii_lowercase().contains("svg"),
        "the refusal names SVG: {refused}"
    );
    let (status, refused) = app.post_op(
        "upload_photograph",
        Some(&key),
        &json!({ "data": base64_of(svg) }).to_string(),
    );
    assert_eq!(status, 400, "SVG must be refused as base64 too: {refused}");

    // A decompression bomb: small on disk, enormous once unpacked. The header
    // declares the size, which is the only thing available before paying the
    // cost of decoding, so it is what Kamosu decides on.
    let bomb = png_claiming_to_be(50_000, 50_000);
    assert!(bomb.len() < 1024, "the bomb is small on disk");
    for (how, answer) in [
        (
            "out of band",
            app.post_bytes("/api/photographs", Some(&key), "image/png", &bomb),
        ),
        (
            "as base64",
            app.post_op(
                "upload_photograph",
                Some(&key),
                &json!({ "data": base64_of(&bomb) }).to_string(),
            ),
        ),
    ] {
        let (status, refused) = answer;
        assert_eq!(
            status, 400,
            "a picture claiming 2.5 gigapixels must be refused {how}: {refused}"
        );
        assert!(
            refused.to_string().contains("50000"),
            "the refusal says what the picture claimed: {refused}"
        );
    }

    // An ordinary picture still goes in, so none of the above passes because
    // uploading is broken.
    let ordinary = png_claiming_to_be(0, 0);
    let (status, stored) = app.post_bytes("/api/photographs", Some(&key), "image/png", &ordinary);
    assert_eq!(status, 200, "an ordinary picture is stored: {stored}");
    assert!(
        stored["result"]["photograph_id"].is_string(),
        "and answers its id: {stored}"
    );
}

/// CRC-32 as PNG defines it, over a chunk's type and data.
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for byte in bytes {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// A real 4 × 4 PNG whose header claims to be `width` × `height`. Passing
/// `0, 0` leaves it honest, which is how the same helper provides the ordinary
/// picture the bomb is compared against.
fn png_claiming_to_be(width: u32, height: u32) -> Vec<u8> {
    use image::{DynamicImage, ImageFormat};

    let image = DynamicImage::ImageRgb8(image::RgbImage::from_fn(4, 4, |x, y| {
        image::Rgb([(x * 60) as u8, (y * 60) as u8, 128])
    }));
    let mut png = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut png), ImageFormat::Png)
        .expect("encodes");
    if width == 0 && height == 0 {
        return png;
    }
    // 8 bytes of signature, then IHDR: length, type, and data opening with the
    // two dimensions. The chunk's CRC follows its 13 bytes of data.
    png[16..20].copy_from_slice(&width.to_be_bytes());
    png[20..24].copy_from_slice(&height.to_be_bytes());
    let crc = crc32(&png[12..29]);
    png[29..33].copy_from_slice(&crc.to_be_bytes());
    png
}

/// Everything a stranger can reach, listed rather than counted.
///
/// Five Operations answer with no Credential at all, and each is here for a
/// reason worth being able to recite: the instance says whether it has been
/// set up (a browser has to ask before there is anyone to ask as), a Share
/// Link's recipe and its Sheet are the point of a Share Link, and a Job can be
/// watched and called off by whoever asked for it, since the Job id they hold
/// is the only thing that names it.
///
/// Only the last of those writes. A new name appearing in this list is a new
/// way into the instance, which is a thing to decide on rather than to find
/// out about later.
///
/// `probe_job` is left out on purpose. It is the demonstration Job that exists
/// only behind the `test-jobs` feature, so it is in no instance anybody runs,
/// and counting it here would make this test describe the test build rather
/// than the program.
#[test]
fn only_five_operations_answer_without_a_credential() {
    let shipped = || {
        kamosu::catalogue::OPERATIONS
            .iter()
            .filter(|op| op.name != "probe_job")
    };

    let public: Vec<&str> = shipped()
        .filter(|op| op.permission == kamosu::catalogue::Permission::Public)
        .map(|op| op.name)
        .collect();
    assert_eq!(
        public,
        vec![
            "instance_status",
            "make_shared_sheet",
            "read_shared_recipe",
            "get_job",
            "cancel_job",
        ],
        "the way in for a stranger has changed"
    );

    let writing: Vec<&str> = shipped()
        .filter(|op| op.permission == kamosu::catalogue::Permission::Public && op.write)
        .map(|op| op.name)
        .collect();
    assert_eq!(
        writing,
        vec!["cancel_job"],
        "a stranger may call off their own Job, and change nothing else"
    );
}

// --- A refusal never says whether a thing exists (#97, ADR 0040) -------------

/// One household: a Person, a Credential acting as them, and a Kitchen of their
/// own. Two of these on one instance is the whole setting for the leak below.
fn a_household(app: &support::TestApp, name: &str) -> Household {
    let person = app.core.create_person(name).expect("a Person");
    let key = app
        .core
        .mint_access_key(&person, "browser", false)
        .expect("an Access Key")
        .secret;
    let (status, made) = app.post_op(
        "create_kitchen",
        Some(&key),
        &json!({ "name": format!("{name}'s Kitchen") }).to_string(),
    );
    assert_eq!(status, 200, "{made}");
    let kitchen = made["result"]["id"]
        .as_str()
        .expect("a Kitchen")
        .to_string();
    Household { key, kitchen }
}

struct Household {
    key: String,
    kitchen: String,
}

/// One recipe on a household's own shelf, by its Branch id. It carries one
/// Ingredient Line, because `set_reading` needs a line to read.
fn a_recipe(app: &support::TestApp, who: &Household, title: &str) -> String {
    let (status, made) = app.post_op(
        "create_recipe",
        Some(&who.key),
        &json!({
            "title": title,
            "ingredients": [{ "kind": "ingredient", "text": "200 g flour" }],
        })
        .to_string(),
    );
    assert_eq!(status, 200, "{made}");
    made["result"]["branch_id"]
        .as_str()
        .expect("a Branch")
        .to_string()
}

/// One Tag on a household's own shelf, by its Tag id.
fn a_tag(app: &support::TestApp, who: &Household, word: &str) -> String {
    let (status, made) = app.post_op(
        "create_tag",
        Some(&who.key),
        &json!({ "language": "en", "name": word }).to_string(),
    );
    assert_eq!(status, 200, "{made}");
    made["result"]["id"].as_str().expect("a Tag").to_string()
}

/// One Import ledger on a household's own shelf, by its Import id. The `import`
/// Operation is a Job, so this waits for it.
fn an_import(app: &support::TestApp, who: &Household) -> String {
    let (status, asked) = app.post_op(
        "import",
        Some(&who.key),
        &json!({
            "source_kind": "a place recipes came from",
            "candidates": [{ "foreign_id": "one", "title": "Focaccia" }],
        })
        .to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    let job_id = asked["result"]["job_id"].as_str().expect("a job id");
    let finished = support::wait_terminal(app, Some(&who.key), job_id);
    assert_eq!(finished["status"], json!("completed"), "{finished}");
    finished["result"]["import_id"]
        .as_str()
        .expect("an Import")
        .to_string()
}

/// What one Operation answers, reduced to exactly what the caller can see of a
/// refusal: the status and the error, kind and sentence both. A `200` reduces to
/// a marker rather than its body, because two different successes are not the
/// question here — only whether two refusals can be told apart.
fn answer(
    app: &support::TestApp,
    bearer: &str,
    operation: &str,
    input: serde_json::Value,
) -> String {
    let (status, body) = app.post_op(operation, Some(bearer), &input.to_string());
    if status == 200 {
        return "200 — answered".to_string();
    }
    format!(
        "{status} {} — {}",
        body["error"]["kind"].as_str().unwrap_or("?"),
        body["error"]["message"].as_str().unwrap_or("?"),
    )
}

/// **ADR 0040: where Kamosu worked the Kitchen out, a refusal never says
/// whether the thing exists.** Two households on one instance. Holding a Branch
/// id — which a Bundle hands out, so this is not hypothetical — Nadia must not
/// be able to tell whether Marc's household here holds that recipe.
///
/// Every Operation that takes an id and looks a Kitchen up from it is swept,
/// and each is asked twice: once about something Marc holds, once about an id
/// nobody ever minted. The two answers must be the same string.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_refusal_never_says_whether_another_household_here_holds_the_thing() {
    let app = support::spawn_app();
    support::give_an_address(&app);
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");

    // What Marc holds, and the ids of things that were never here. A minted id
    // is random, so these name nothing and can never come to.
    let his_recipe = a_recipe(&app, &marc, "Pizza");
    let his_tag = a_tag(&app, &marc, "sunday");
    let his_import = an_import(&app, &marc);
    let his_cookbook_invite = {
        let (status, minted) = app.post_op("invite_to_cookbook", Some(&marc.key), "{}");
        assert_eq!(status, 200, "{minted}");
        minted["result"]["invite_id"]
            .as_str()
            .expect("an Invite")
            .to_string()
    };
    // A join into Marc's Cookbook waiting on Paul, who writes it with him
    // (#135): answering it is for the people in it.
    let his_waiting_join = {
        let person = |name: &str| {
            let id = app.core.create_person(name).expect("a Person");
            app.core
                .mint_access_key(&id, "browser", false)
                .expect("an Access Key")
                .secret
        };
        let (paul, lea) = (person("Paul"), person("Léa"));
        let mut join_id = String::new();
        for guest in [&paul, &lea] {
            let (status, minted) = app.post_op("invite_to_cookbook", Some(&marc.key), "{}");
            assert_eq!(status, 200, "{minted}");
            let (status, accepted) = app.post_op(
                "accept_cookbook_invite",
                Some(guest),
                &json!({ "secret": minted["result"]["secret"] }).to_string(),
            );
            assert_eq!(status, 200, "{accepted}");
            join_id = accepted["result"]["joins"][0]["join_id"]
                .as_str()
                .unwrap_or_default()
                .to_string();
        }
        assert!(join_id.starts_with("cj_"), "Léa's join waits on Paul");
        join_id
    };
    let no_recipe = "b_ffffffffffffffff";
    let no_tag = "t_ffffffffffffffff";
    let no_import = "imp_ffffffffffffffff";

    // Nadia's own shelf, so that the Operations taking two ids have one honest
    // id to pair the probe with — and so the same sweep can be run again as a
    // member, where every one of them must still answer.
    let her_recipe = a_recipe(&app, &nadia, "Soupe");
    let her_version = {
        let (status, read) = app.post_op(
            "get_recipe",
            Some(&nadia.key),
            &json!({ "branch_id": her_recipe }).to_string(),
        );
        assert_eq!(status, 200, "{read}");
        read["result"]["head_version_id"].clone()
    };
    let her_other_recipe = a_recipe(&app, &nadia, "Tarte");
    let her_tag = a_tag(&app, &nadia, "weeknight");
    // A second Branch of the *same* Lineage, which is what `divergence` reads
    // between: a variation of her own recipe (ADR 0041).
    let her_copy = {
        let (status, varied) = app.post_op(
            "start_variation",
            Some(&nadia.key),
            &json!({ "branch_id": her_recipe, "name": "Copied" }).to_string(),
        );
        assert_eq!(status, 200, "{varied}");
        varied["result"]["branch_id"]
            .as_str()
            .expect("a variation's Branch")
            .to_string()
    };

    // An Attempt of Marc's: his own private record of a cooking. Every
    // Operation that reaches one does so through a single gate, and it must
    // answer about Marc's exactly as it answers about an id nobody minted.
    let his_attempt = {
        let (status, started) = app.post_op(
            "start_attempt",
            Some(&marc.key),
            &json!({ "branch_id": his_recipe }).to_string(),
        );
        assert_eq!(status, 200, "{started}");
        started["result"]["id"]
            .as_str()
            .expect("an Attempt")
            .to_string()
    };
    let no_attempt = "at_ffffffffffffffff";

    // Nadia's own cooking of her own recipe, sound in every way a promotion
    // checks — an As Cooked to keep, a picture to promote — so that promoting
    // it is refused, if at all, only for the Branch it is aimed at.
    let her_picture = an_upload(&app, &nadia.key, 9);
    let her_attempt = a_finished_cooking(&app, &nadia, &her_recipe, "Soupe", &her_picture);

    // Every Operation that works a Kitchen out from a Branch id, with the
    // Branch under probe first. `save_recipe_version` is here twice: a change,
    // and content identical to Marc's head, which once answered with his head's
    // Version id rather than refusing (#100). So is `edit_recipe` (#164), whose
    // empty edit is that same identical content.
    let by_branch: Vec<(&str, serde_json::Value)> = vec![
        ("save_recipe_version", json!({ "title": "Mine now" })),
        ("edit_recipe", json!({ "title": "Mine now" })),
        ("edit_recipe", json!({})),
        (
            "save_recipe_version",
            json!({
                "title": "Pizza",
                "ingredients": [{ "kind": "ingredient", "text": "200 g flour" }],
            }),
        ),
        ("get_recipe", json!({})),
        ("get_recipe_job", json!({})),
        ("get_thread", json!({})),
        ("note_recipe_opened", json!({})),
        ("rename_version", json!({ "sequence": 1, "name": "a name" })),
        ("set_recipe_language", json!({ "language": "fr" })),
        (
            "start_translation",
            json!({ "language": "es", "title": "Pizza" }),
        ),
        (
            "set_recipe_tag",
            json!({ "tag_id": her_tag, "carried": true }),
        ),
        (
            "set_related_recipe",
            json!({ "related_branch_id": her_other_recipe, "related": true }),
        ),
        ("share_recipe", json!({})),
        ("end_share_link", json!({})),
        ("get_share_link", json!({})),
        ("export_bundle", json!({})),
        ("divergence", json!({ "other_branch_id": her_copy })),
        ("set_reading", json!({ "line_index": 0 })),
        ("start_attempt", json!({})),
        ("shopping_basis", json!({})),
        ("add_to_shopping_list", json!({})),
        ("set_shopping_yield", json!({})),
        ("start_variation", json!({ "name": "a name" })),
        (
            "start_variation",
            json!({ "name": "a name", "version_id": her_version }),
        ),
        ("put_back_version", json!({ "version_id": her_version })),
        ("keep_version_as_copy", json!({ "version_id": her_version })),
        ("rename_branch", json!({ "name": "a name" })),
        ("delete_recipe", json!({})),
    ];
    for (operation, rest) in &by_branch {
        let mut held = rest.clone();
        held["branch_id"] = json!(his_recipe);
        let mut absent = rest.clone();
        absent["branch_id"] = json!(no_recipe);
        assert_eq!(
            answer(&app, &nadia.key, operation, held),
            answer(&app, &nadia.key, operation, absent),
            "{operation} tells Nadia whether Marc's household holds that recipe"
        );
    }

    // Every Operation that reaches an Attempt by its id. An Attempt is one
    // Person's private record, so whose it is must be no part of the answer.
    let by_attempt: Vec<(&str, serde_json::Value)> = vec![
        ("advance_attempt", json!({ "current_step_index": 1 })),
        ("finish_attempt", json!({ "rating": "again" })),
        ("edit_attempt", json!({ "rating": "again" })),
        ("delete_attempt", json!({})),
        ("set_as_cooked", json!({ "as_cooked": Value::Null })),
        ("decline_promotion", json!({ "declined": true })),
        (
            "promote_as_cooked",
            json!({ "branch_id": her_recipe, "name": "a name" }),
        ),
        (
            "promote_attempt_photograph",
            json!({ "branch_id": her_recipe, "photograph_id": "ph_ffffffffffffffff" }),
        ),
    ];
    for (operation, rest) in &by_attempt {
        let mut held = rest.clone();
        held["attempt_id"] = json!(his_attempt);
        let mut absent = rest.clone();
        absent["attempt_id"] = json!(no_attempt);
        assert_eq!(
            answer(&app, &nadia.key, operation, held),
            answer(&app, &nadia.key, operation, absent),
            "{operation} tells Nadia whether that id names another Person's cooking"
        );
    }

    // The remaining paths, where the id under probe is not `branch_id`: the Tag
    // and Import ids, and the *second* id of the Operations that take two. The
    // second-id cases pair Marc's id with Nadia's own, so the refusal is reached
    // from the Kitchen *comparison* rather than from the first check — which is
    // the same oracle by another route, and the one easiest to leave open.
    struct Probe {
        operation: &'static str,
        /// The rest of the input, with the field under probe left out.
        rest: serde_json::Value,
        field: &'static str,
        /// The id Marc holds, and an id nobody ever minted.
        his: String,
        absent: &'static str,
    }
    let probes = vec![
        // The Branch a promotion is aimed at, with Nadia's own sound cooking:
        // Marc's recipe is not the dish she cooked, and saying so would say it
        // exists (#100).
        Probe {
            operation: "promote_as_cooked",
            rest: json!({ "attempt_id": her_attempt }),
            field: "branch_id",
            his: his_recipe.clone(),
            absent: no_recipe,
        },
        Probe {
            operation: "promote_attempt_photograph",
            rest: json!({ "attempt_id": her_attempt, "photograph_id": her_picture }),
            field: "branch_id",
            his: his_recipe.clone(),
            absent: no_recipe,
        },
        Probe {
            operation: "set_related_recipe",
            rest: json!({ "branch_id": her_recipe, "related": true }),
            field: "related_branch_id",
            his: his_recipe.clone(),
            absent: no_recipe,
        },
        Probe {
            operation: "divergence",
            rest: json!({ "branch_id": her_recipe }),
            field: "other_branch_id",
            his: his_recipe.clone(),
            absent: no_recipe,
        },
        // `branch_point` names neither of its ids `branch_id`, so it appears
        // here for both ends rather than in the sweep above. It is the Operation
        // most easily missed: nothing about its input says "branch_id".
        Probe {
            operation: "branch_point",
            rest: json!({ "branch_b_id": her_copy }),
            field: "branch_a_id",
            his: his_recipe.clone(),
            absent: no_recipe,
        },
        Probe {
            operation: "branch_point",
            rest: json!({ "branch_a_id": her_recipe }),
            field: "branch_b_id",
            his: his_recipe.clone(),
            absent: no_recipe,
        },
        Probe {
            operation: "set_recipe_tag",
            rest: json!({ "branch_id": her_recipe, "carried": true }),
            field: "tag_id",
            his: his_tag.clone(),
            absent: no_tag,
        },
        Probe {
            operation: "merge_tags",
            rest: json!({ "keep_tag_id": her_tag }),
            field: "merge_tag_id",
            his: his_tag.clone(),
            absent: no_tag,
        },
        Probe {
            operation: "merge_tags",
            rest: json!({ "merge_tag_id": her_tag }),
            field: "keep_tag_id",
            his: his_tag.clone(),
            absent: no_tag,
        },
        Probe {
            operation: "rename_tag",
            rest: json!({ "language": "en", "name": "monday" }),
            field: "tag_id",
            his: his_tag.clone(),
            absent: no_tag,
        },
        Probe {
            operation: "delete_tag",
            rest: json!({}),
            field: "tag_id",
            his: his_tag.clone(),
            absent: no_tag,
        },
        Probe {
            operation: "forget_import",
            rest: json!({}),
            field: "import_id",
            his: his_import.clone(),
            absent: no_import,
        },
        // A Cookbook Invite of Marc's, still waiting: ending it is his to do,
        // and whether one exists is nothing Nadia may learn (#131).
        Probe {
            operation: "cancel_cookbook_invite",
            rest: json!({}),
            field: "invite_id",
            his: his_cookbook_invite.clone(),
            absent: "ci_ffffffffffffffff",
        },
        // A join waiting on Marc's Cookbook: a no would call it off.
        Probe {
            operation: "answer_cookbook_join",
            rest: json!({ "yes": false }),
            field: "join_id",
            his: his_waiting_join.clone(),
            absent: "cj_ffffffffffffffff",
        },
    ];
    for probe in &probes {
        let mut held = probe.rest.clone();
        held[probe.field] = json!(probe.his);
        let mut absent = probe.rest.clone();
        absent[probe.field] = json!(probe.absent);
        assert_eq!(
            answer(&app, &nadia.key, probe.operation, held),
            answer(&app, &nadia.key, probe.operation, absent),
            "{}'s {} tells Nadia whether Marc's household holds it",
            probe.operation,
            probe.field,
        );
    }

    // `make_sheet` is a Job, so its refusal arrives as the Job's own failure
    // rather than in the answer to the ask. The rule holds there too.
    let sheet_refusal = |branch: &str| {
        let (status, asked) = app.post_op(
            "make_sheet",
            Some(&nadia.key),
            &json!({ "branch_id": branch }).to_string(),
        );
        assert_eq!(status, 200, "{asked}");
        let job_id = asked["result"]["job_id"].as_str().expect("a job id");
        let record = support::wait_terminal(&app, Some(&nadia.key), job_id);
        format!("{} — {}", record["status"], record["error"])
    };
    assert_eq!(
        sheet_refusal(&his_recipe),
        sheet_refusal(no_recipe),
        "make_sheet's failure tells Nadia whether Marc's household holds the recipe"
    );

    // A Job of Marc's, and a Job id nobody minted, at the **web** Door — where
    // the collapse used to be missing because it was written inside the MCP one.
    let (status, asked) = app.post_op(
        "make_sheet",
        Some(&marc.key),
        &json!({ "branch_id": his_recipe }).to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    let his_job = asked["result"]["job_id"]
        .as_str()
        .expect("a job id")
        .to_string();
    support::wait_terminal(&app, Some(&marc.key), &his_job);
    let no_job = "job-nobody-ever-minted";
    for operation in ["get_job", "cancel_job"] {
        // The Job id is in the sentence, and that is no leak: the caller
        // supplied it. Normalised so the two sentences can be compared at all.
        let his = answer(&app, &nadia.key, operation, json!({ "job_id": his_job }))
            .replace(&his_job, "<the id asked for>");
        let none = answer(&app, &nadia.key, operation, json!({ "job_id": no_job }))
            .replace(no_job, "<the id asked for>");
        assert_eq!(
            his, none,
            "{operation} tells Nadia whether that id names another Person's work"
        );
    }

    // The rule lives in the Core, so it is the same refusal at the MCP Door —
    // which is the point. The collapse it used to hand-roll for Jobs is gone.
    let at_mcp = |operation: &str, arguments: serde_json::Value| {
        let call = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": operation, "arguments": arguments },
        });
        let (_, answered) = app.post_mcp(&call.to_string(), Some(&nadia.key));
        answered["result"].clone()
    };
    for (operation, field, his, none) in [
        ("get_recipe", "branch_id", his_recipe.as_str(), no_recipe),
        ("get_job", "job_id", his_job.as_str(), no_job),
    ] {
        let held = at_mcp(operation, json!({ field: his }));
        let absent = at_mcp(operation, json!({ field: none }));
        assert_eq!(held["isError"], json!(true), "{held}");
        assert_eq!(
            held.to_string().replace(his, "<the id asked for>"),
            absent.to_string().replace(none, "<the id asked for>"),
            "{operation} at the MCP Door tells Nadia the difference"
        );
    }

    // `/api/sheets/<id>` is not an Operation but an out-of-band route, and it
    // resolved a **Sheet** id. Marc's finished Sheet and an id naming no Sheet
    // must therefore answer alike — and about Sheets, not about Jobs, or the
    // sentence would itself say the id names somebody's Job.
    let sheet_route = |id: &str| {
        let (status, _type, body) = app.get_bytes(&format!("/api/sheets/{id}"), Some(&nadia.key));
        format!("{status} {}", String::from_utf8_lossy(&body))
    };
    assert_eq!(
        sheet_route(&his_job),
        sheet_route("j_ffffffffffffffffffffffff"),
        "/api/sheets tells Nadia whether that id names another Person's Sheet"
    );

    // --- And the other half of the rule: what must NOT have changed ----------

    // A Kitchen the caller **named** still gets the membership refusal. Being
    // told you do not cook in a Kitchen whose id you just supplied says nothing
    // you did not already know.
    let (status, refused) = app.post_op(
        "rename_kitchen",
        Some(&nadia.key),
        &json!({ "kitchen_id": marc.kitchen, "name": "Not hers" }).to_string(),
    );
    assert_eq!(status, 401, "{refused}");
    assert_eq!(
        refused["error"]["message"],
        json!("this Person does not cook in this Kitchen"),
        "{refused}"
    );

    // And a member still gets the real result from the Operations above.
    //
    // `delete_recipe` gets a recipe of its own rather than the one every other
    // Operation here is run against: it really performs, and a sweep whose
    // correctness depended on it being last in the list would break the first
    // time somebody appended a line below it.
    let her_spare = a_recipe(&app, &nadia, "Soupe de trop");
    for (operation, rest) in &by_branch {
        // Two acts on an older Version of a recipe she writes: putting back
        // the one it stands at, and keeping her own as a copy, are refused
        // in words whoever asks. Their real result is `behaviour.rs`'s (#354).
        if ["put_back_version", "keep_version_as_copy"].contains(operation) {
            continue;
        }
        let mut mine = rest.clone();
        mine["branch_id"] = if *operation == "delete_recipe" {
            json!(her_spare)
        } else {
            json!(her_recipe)
        };
        let (status, answered) = app.post_op(operation, Some(&nadia.key), &mine.to_string());
        assert_eq!(
            status, 200,
            "{operation} refused its own Kitchen: {answered}"
        );
    }
}

// --- May see is not may change (ADR 0041, #131) ----------------------------

/// **A Kitchen-mate sees a recipe and may not change it** (ADR 0041). Nadia
/// cooks in Marc's Kitchen, so his Cookbook is hers to read, cook and share —
/// and nothing of it is hers to change, delete or file. Every Operation that
/// needs a Co-author refuses her in words, as unauthorised, and changes
/// nothing; a save is not refused but starts her own Branch instead. What she
/// may do still answers.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_kitchen_mate_may_see_and_cook_a_recipe_and_change_none_of_it() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let his_recipe = a_recipe(&app, &marc, "Pizza");
    let his_other = a_recipe(&app, &marc, "Focaccia");
    let his_tag = a_tag(&app, &marc, "sunday");
    let his_import = an_import(&app, &marc);
    let her_recipe = a_recipe(&app, &nadia, "Soupe");
    let her_tag = a_tag(&app, &nadia, "weeknight");

    let (status, invite) = app.post_op(
        "invite_to_kitchen",
        Some(&marc.key),
        &json!({ "kitchen_id": marc.kitchen }).to_string(),
    );
    assert_eq!(status, 200, "{invite}");
    let (status, joined) = app.post_op(
        "accept_kitchen_invite",
        Some(&nadia.key),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");

    let before = recipe_rows(&app);
    let refused_as_not_hers: Vec<(&str, serde_json::Value)> = vec![
        ("delete_recipe", json!({ "branch_id": his_recipe })),
        (
            "rename_branch",
            json!({ "branch_id": his_recipe, "name": "Hers" }),
        ),
        (
            "set_recipe_tag",
            json!({ "branch_id": his_recipe, "tag_id": his_tag, "carried": true }),
        ),
        (
            "set_related_recipe",
            json!({ "branch_id": his_recipe, "related_branch_id": his_other, "related": true }),
        ),
        (
            "rename_tag",
            json!({ "tag_id": his_tag, "language": "en", "name": "monday" }),
        ),
        ("delete_tag", json!({ "tag_id": his_tag })),
        (
            "merge_tags",
            json!({ "keep_tag_id": his_tag, "merge_tag_id": her_tag }),
        ),
        ("forget_import", json!({ "import_id": his_import })),
        // A variation is your own recipe branched on purpose; reading his
        // never starts one (ADR 0041). A save starts her own copy instead.
        (
            "start_variation",
            json!({ "branch_id": his_recipe, "name": "Hers" }),
        ),
    ];
    for (operation, input) in &refused_as_not_hers {
        let (status, refused) = app.post_op(operation, Some(&nadia.key), &input.to_string());
        assert_eq!(
            status, 401,
            "{operation} let a reader change Marc's Cookbook: {refused}"
        );
        assert_eq!(refused["error"]["kind"], json!("unauthorized"), "{refused}");
    }
    assert_eq!(recipe_rows(&app), before, "and nothing was written");

    // Her own recipe filed under his word is a request for a Tag her Cookbook
    // does not have — which she may be told, since she sees it.
    let (status, refused) = app.post_op(
        "set_recipe_tag",
        Some(&nadia.key),
        &json!({ "branch_id": her_recipe, "tag_id": his_tag, "carried": true }).to_string(),
    );
    assert_eq!(status, 404, "{refused}");

    // What seeing allows still answers: reading, cooking, sharing, shopping
    // and translating, the last of them, and a save, into her own Cookbook.
    support::give_an_address(&app);
    let allowed: Vec<(&str, serde_json::Value)> = vec![
        ("get_recipe", json!({ "branch_id": his_recipe })),
        ("get_thread", json!({ "branch_id": his_recipe })),
        ("start_attempt", json!({ "branch_id": his_recipe })),
        ("share_recipe", json!({ "branch_id": his_recipe })),
        ("add_to_shopping_list", json!({ "branch_id": his_recipe })),
        ("export_bundle", json!({ "branch_id": his_recipe })),
        (
            "set_reading",
            json!({ "branch_id": his_recipe, "line_index": 0 }),
        ),
        (
            "start_translation",
            json!({ "branch_id": his_recipe, "language": "fr", "title": "Pizza" }),
        ),
        (
            "save_recipe_version",
            json!({ "branch_id": his_recipe, "title": "Pizza, hers" }),
        ),
        (
            "edit_recipe",
            json!({ "branch_id": his_recipe, "note": "Hers too." }),
        ),
    ];
    for (operation, input) in &allowed {
        let (status, answered) = app.post_op(operation, Some(&nadia.key), &input.to_string());
        assert_eq!(status, 200, "{operation} refused a reader: {answered}");
    }
    let (_, his) = app.post_op(
        "get_recipe",
        Some(&marc.key),
        &json!({ "branch_id": his_recipe }).to_string(),
    );
    assert_eq!(
        his["result"]["versions"].as_array().unwrap().len(),
        1,
        "untouched"
    );
}

// --- A Copy starts only from a Branch a Kitchen of yours holds (#100) --------

/// A whole answer, status and body, with nothing reduced. `answer` keeps only
/// what tells two refusals apart; this keeps everything, so two answers equal
/// here are byte for byte the same reply.
fn whole_answer(
    app: &support::TestApp,
    bearer: &str,
    operation: &str,
    input: serde_json::Value,
) -> (u16, String) {
    let (status, body) = app.post_op(operation, Some(bearer), &input.to_string());
    (status, body.to_string())
}

/// How many Branches, Versions on a Branch, and Versions the instance holds:
/// everything a save or a promotion writes.
fn recipe_rows(app: &support::TestApp) -> (i64, i64, i64) {
    app.core
        .db()
        .with_conn(|conn| {
            conn.query_row(
                "SELECT (SELECT COUNT(*) FROM branches), \
                        (SELECT COUNT(*) FROM branch_versions), \
                        (SELECT COUNT(*) FROM versions)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|e| kamosu::core::OpError::internal(e.to_string()))
        })
        .expect("count the recipe rows")
}

/// A cooking a household finished, of a recipe on its own shelf, sound in every
/// way a promotion checks: an As Cooked to keep and a picture to promote.
fn a_finished_cooking(
    app: &support::TestApp,
    who: &Household,
    branch_id: &str,
    title: &str,
    picture: &str,
) -> String {
    let (status, started) = app.post_op(
        "start_attempt",
        Some(&who.key),
        &json!({ "branch_id": branch_id }).to_string(),
    );
    assert_eq!(status, 200, "{started}");
    let attempt = started["result"]["id"]
        .as_str()
        .expect("an Attempt")
        .to_string();
    let (status, cooked) = app.post_op(
        "set_as_cooked",
        Some(&who.key),
        &json!({
            "attempt_id": attempt,
            "as_cooked": { "title": title, "ingredients": [
                { "kind": "ingredient", "text": "250 g flour" }
            ] },
        })
        .to_string(),
    );
    assert_eq!(status, 200, "{cooked}");
    let (status, finished) = app.post_op(
        "finish_attempt",
        Some(&who.key),
        &json!({ "attempt_id": attempt, "photographs": [picture] }).to_string(),
    );
    assert_eq!(status, 200, "{finished}");
    attempt
}

/// Receive one household's Bundle into another's shelf, the way a Share Link
/// reader keeps a recipe, and answer the Branch id it landed under.
fn received(app: &support::TestApp, from: &Household, to: &Household, branch_id: &str) -> String {
    use base64::Engine;
    let (status, _type, bytes) =
        app.get_bytes(&format!("/api/bundles/{branch_id}"), Some(&from.key));
    assert_eq!(status, 200, "the Bundle is fetched");
    let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let (status, asked) = app.post_op(
        "import_bundle",
        Some(&to.key),
        &json!({ "data": data }).to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    let job_id = asked["result"]["job_id"].as_str().expect("a job id");
    let finished = support::wait_terminal(app, Some(&to.key), job_id);
    assert_eq!(finished["status"], json!("completed"), "{finished}");
    finished["result"]["arrived"]
        .as_array()
        .expect("what arrived")
        .iter()
        .find(|row| row["foreign_id"] == json!(branch_id))
        .and_then(|row| row["branch_id"].as_str())
        .unwrap_or_else(|| panic!("{branch_id} arrived: {finished}"))
        .to_string()
}

/// **#100: a Copy starts only from a Branch a Kitchen of yours holds.** A Copy
/// carries the whole chain behind it, so a save onto a Branch nobody gave you
/// used to hand over every Version of another household's recipe: title, notes,
/// lines and their Readings. Now it answers exactly what an id naming nothing
/// answers, and writes nothing. So do both promotions, whether the Branch is
/// of the dish the cook really cooked or of another.
///
/// The legitimate routes into a Copy are untouched, and are run here too: a
/// received Bundle, edited, still makes a Copy carrying the sender's chain.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_copy_starts_only_from_a_branch_a_kitchen_of_yours_holds() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let his_recipe = a_recipe(&app, &marc, "Pizza");
    let his_other_recipe = a_recipe(&app, &marc, "Focaccia");
    let no_recipe = "b_ffffffffffffffff";

    // The body's two-call reproduction, both with a change and with Marc's head
    // word for word: the second once answered with his head's Version id.
    // `edit_recipe` is the same save said field by field (#164), and its
    // empty edit is Marc's head word for word.
    let before = recipe_rows(&app);
    for (operation, content) in [
        ("save_recipe_version", json!({ "title": "Mine now" })),
        (
            "save_recipe_version",
            json!({
                "title": "Pizza",
                "ingredients": [{ "kind": "ingredient", "text": "200 g flour" }],
            }),
        ),
        ("edit_recipe", json!({ "title": "Mine now" })),
        ("edit_recipe", json!({})),
    ] {
        let mut held = content.clone();
        held["branch_id"] = json!(his_recipe);
        let mut absent = content;
        absent["branch_id"] = json!(no_recipe);
        let refused = whole_answer(&app, &nadia.key, operation, held);
        assert_eq!(refused.0, 404, "{}", refused.1);
        assert_eq!(
            refused,
            whole_answer(&app, &nadia.key, operation, absent),
            "{operation} tells Nadia Marc's recipe is here"
        );
    }
    assert_eq!(recipe_rows(&app), before, "a refused save writes nothing");

    // Nadia keeps Marc's recipe the legitimate way, and cooks it. Her cooking
    // is of his Lineage, so only the Kitchen holding his own Branch stands
    // between her promotion and his recipe.
    let hers = received(&app, &marc, &nadia, &his_recipe);
    let picture = an_upload(&app, &nadia.key, 11);
    let attempt = a_finished_cooking(&app, &nadia, &hers, "Pizza", &picture);

    let before = recipe_rows(&app);
    for (operation, rest) in [
        ("promote_as_cooked", json!({ "attempt_id": attempt })),
        (
            "promote_attempt_photograph",
            json!({ "attempt_id": attempt, "photograph_id": picture }),
        ),
    ] {
        // His Branch of the dish she cooked, and one of a dish she did not:
        // the second must not answer with the Lineage-mismatch sentence.
        for target in [&his_recipe, &his_other_recipe] {
            let mut held = rest.clone();
            held["branch_id"] = json!(target);
            let mut absent = rest.clone();
            absent["branch_id"] = json!(no_recipe);
            let refused = whole_answer(&app, &nadia.key, operation, held);
            assert_eq!(refused.0, 404, "{operation}: {}", refused.1);
            assert_eq!(
                refused,
                whole_answer(&app, &nadia.key, operation, absent),
                "{operation} tells Nadia Marc's recipe is here"
            );
        }
    }
    assert_eq!(
        recipe_rows(&app),
        before,
        "a refused promotion writes nothing"
    );

    // What she was given, she may change: promoting into the Branch that
    // arrived makes a Copy of her own, and so does editing it. The Copy carries
    // Marc's chain, so the Branch Point and the Divergence both still answer.
    let (status, promoted) = app.post_op(
        "promote_as_cooked",
        Some(&nadia.key),
        &json!({ "attempt_id": attempt, "branch_id": hers }).to_string(),
    );
    assert_eq!(status, 200, "{promoted}");
    assert_eq!(promoted["result"]["copied"], json!(true), "{promoted}");
    backdate_the_head(&app, &hers);
    let (status, saved) = app.post_op(
        "save_recipe_version",
        Some(&nadia.key),
        &json!({ "branch_id": hers, "title": "Pizza de Nadia" }).to_string(),
    );
    assert_eq!(status, 200, "{saved}");
    assert_eq!(saved["result"]["copied"], json!(true), "{saved}");
    let copy = saved["result"]["branch_id"]
        .as_str()
        .expect("a Copy")
        .to_string();
    let (status, read) = app.post_op(
        "get_recipe",
        Some(&nadia.key),
        &json!({ "branch_id": copy }).to_string(),
    );
    assert_eq!(status, 200, "{read}");
    assert_eq!(
        read["result"]["versions"][0]["content"]["title"],
        json!("Pizza"),
        "the Copy carries the chain it forked from"
    );
    for (operation, input) in [
        (
            "branch_point",
            json!({ "branch_a_id": hers, "branch_b_id": copy }),
        ),
        (
            "divergence",
            json!({ "branch_id": copy, "other_branch_id": hers }),
        ),
    ] {
        let (status, answered) = app.post_op(operation, Some(&nadia.key), &input.to_string());
        assert_eq!(status, 200, "{operation}: {answered}");
    }
}

// --- A Photograph is seen by whoever can already see it (#99, ADR 0026) ------

/// A real, freshly encoded picture, different for each `seed`, so every
/// Photograph below is its own hash.
fn a_picture(seed: u32) -> Vec<u8> {
    let image = image::RgbImage::from_fn(24 + seed, 20, |x, y| {
        image::Rgb([(x % 256) as u8, (y % 256) as u8, (seed * 40 % 256) as u8])
    });
    let mut bytes = Vec::new();
    image::DynamicImage::ImageRgb8(image)
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Jpeg,
        )
        .expect("encodes");
    bytes
}

/// Upload a picture through the out-of-band route, as the writing screen does,
/// and answer its Photograph id.
fn an_upload(app: &support::TestApp, key: &str, seed: u32) -> String {
    let (status, uploaded) = app.post_bytes(
        "/api/photographs",
        Some(key),
        "image/jpeg",
        &a_picture(seed),
    );
    assert_eq!(status, 200, "{uploaded}");
    uploaded["result"]["photograph_id"]
        .as_str()
        .expect("a Photograph id")
        .to_string()
}

/// What one picture route answers, reduced to what the caller can tell apart:
/// the status and the whole body of a refusal, or a marker for bytes served.
fn picture_answer(app: &support::TestApp, key: Option<&str>, path: &str) -> String {
    let (status, _type, body) = app.get_bytes(path, key);
    if status == 200 {
        return "200 — a picture".to_string();
    }
    format!("{status} {}", String::from_utf8_lossy(&body))
}

/// A save more than the collapse window after the last one, so it adds a
/// Version to the Thread rather than replacing the head (ADR 0005).
fn backdate_the_head(app: &support::TestApp, branch_id: &str) {
    app.core
        .db()
        .with_conn(|conn| {
            conn.execute(
                "UPDATE branch_versions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours') \
                 WHERE branch_id = ?1 AND sequence = (SELECT MAX(sequence) FROM branch_versions WHERE branch_id = ?1)",
                rusqlite::params![branch_id],
            )
            .map_err(|e| kamosu::core::OpError::internal(e.to_string()))?;
            Ok(())
        })
        .expect("backdate the head");
}

fn save_version(app: &support::TestApp, key: &str, input: serde_json::Value) -> String {
    let (status, saved) = app.post_op("save_recipe_version", Some(key), &input.to_string());
    assert_eq!(status, 200, "{saved}");
    saved["result"]["branch_id"]
        .as_str()
        .expect("a Branch")
        .to_string()
}

/// **#99: a Photograph is readable by a Person who can already see it
/// somewhere, and by nobody else.** Two households on one instance. A
/// Photograph's id is the hash of its bytes (ADR 0017), so Nadia needs no help
/// to name Marc's picture: holding the same image file is enough. Asking for it
/// must then answer exactly what asking for a picture this instance never held
/// answers, at both routes, and must cost the instance nothing.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_photograph_is_seen_only_by_whoever_can_already_see_it() {
    let app = support::spawn_app();
    let data_dir = app.data_dir().expect("a data directory").to_path_buf();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");

    // Léa cooks in Marc's Kitchen and uploads nothing herself: every picture
    // she reads below, she reads because the household can see it.
    let lea = {
        let person = app.core.create_person("Léa").expect("a Person");
        app.core
            .mint_access_key(&person, "browser", false)
            .expect("an Access Key")
            .secret
    };
    let (status, invite) = app.post_op(
        "invite_to_kitchen",
        Some(&marc.key),
        &json!({ "kitchen_id": marc.kitchen }).to_string(),
    );
    assert_eq!(status, 200, "{invite}");
    let (status, joined) = app.post_op(
        "accept_kitchen_invite",
        Some(&lea),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");

    // What a hash this instance has never held answers, at each route. Every
    // refusal below is held to exactly this.
    let never = "0".repeat(64);
    let unknown = picture_answer(&app, Some(&nadia.key), &format!("/api/photographs/{never}"));
    let unknown_card = picture_answer(
        &app,
        Some(&nadia.key),
        &format!("/api/photographs/{never}/card"),
    );
    assert!(unknown.starts_with("404"), "{unknown}");
    let refused_like_nothing = |who: &str, hash: &str, why: &str| {
        assert_eq!(
            picture_answer(&app, Some(who), &format!("/api/photographs/{hash}")),
            unknown,
            "the Photograph route {why}"
        );
        assert_eq!(
            picture_answer(&app, Some(who), &format!("/api/photographs/{hash}/card")),
            unknown_card,
            "the Display Copy route {why}"
        );
    };
    let readable = |who: &str, hash: &str, why: &str| {
        for suffix in ["", "/card", "/page", "/print"] {
            assert_eq!(
                picture_answer(&app, Some(who), &format!("/api/photographs/{hash}{suffix}")),
                "200 — a picture",
                "{suffix} {why}"
            );
        }
    };

    // --- The writing screen: the uploader reads a picture no recipe names yet.
    let main = an_upload(&app, &marc.key, 1);
    readable(
        &marc.key,
        &main,
        "refuses the uploader their own picture before the save",
    );
    refused_like_nothing(
        &nadia.key,
        &main,
        "hands Nadia a picture only Marc has uploaded",
    );
    refused_like_nothing(
        &lea,
        &main,
        "hands the household a picture no recipe shows yet",
    );

    // --- A saved recipe: its Kitchen sees it, nobody else does.
    let recipe = a_recipe(&app, &marc, "Pizza");
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": recipe, "title": "Pizza", "main_photo": main }),
    );
    readable(
        &lea,
        &main,
        "refuses a member the Main Photo of her own Kitchen's recipe",
    );
    refused_like_nothing(
        &nadia.key,
        &main,
        "tells Nadia that Marc's household holds this picture",
    );

    // A refused ask draws nothing. Nobody has asked for a `print` copy of it
    // yet, so one on disk after Nadia's ask would be work she caused.
    let print_copy = kamosu::photographs::display_path(
        &data_dir,
        &main,
        kamosu::photographs::DisplaySize::Print,
    )
    .unwrap();
    let _ = std::fs::remove_file(&print_copy);
    assert_eq!(
        picture_answer(
            &app,
            Some(&nadia.key),
            &format!("/api/photographs/{main}/print")
        ),
        picture_answer(
            &app,
            Some(&nadia.key),
            &format!("/api/photographs/{never}/print")
        ),
    );
    assert!(
        !print_copy.exists(),
        "a refused request generated a Display Copy"
    );

    // --- A Step's picture, shown only by an older Version in the Thread.
    let step = an_upload(&app, &marc.key, 2);
    save_version(
        &app,
        &marc.key,
        json!({
            "branch_id": recipe,
            "title": "Pizza",
            "main_photo": main,
            "steps": [{ "kind": "step", "text": "Stretch the dough.", "photo": step }],
        }),
    );
    backdate_the_head(&app, &recipe);
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": recipe, "title": "Pizza", "main_photo": main }),
    );
    readable(&lea, &step, "forgets a picture the Thread still shows");
    refused_like_nothing(
        &nadia.key,
        &step,
        "hands Nadia a picture from Marc's Thread",
    );

    // --- A picture shown only by a Translation of the recipe.
    let (status, started) = app.post_op(
        "start_translation",
        Some(&marc.key),
        &json!({ "branch_id": recipe, "language": "fr", "title": "Pizza" }).to_string(),
    );
    assert_eq!(status, 200, "{started}");
    let translation = started["result"]["branch_id"]
        .as_str()
        .expect("a Translation")
        .to_string();
    let translated = an_upload(&app, &marc.key, 3);
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": translation, "title": "Pizza", "main_photo": translated }),
    );
    readable(
        &lea,
        &translated,
        "refuses a member the picture on a Translation",
    );
    refused_like_nothing(
        &nadia.key,
        &translated,
        "hands Nadia a Translation's picture",
    );

    // --- A picture an Attempt holds and no recipe names (#59).
    let (status, attempt) = app.post_op(
        "start_attempt",
        Some(&marc.key),
        &json!({ "branch_id": recipe }).to_string(),
    );
    assert_eq!(status, 200, "{attempt}");
    let plate = an_upload(&app, &marc.key, 4);
    let (status, edited) = app.post_op(
        "edit_attempt",
        Some(&marc.key),
        &json!({ "attempt_id": attempt["result"]["id"], "add_photographs": [plate] }).to_string(),
    );
    assert_eq!(status, 200, "{edited}");
    readable(
        &lea,
        &plate,
        "refuses the household a picture of its own cooking",
    );
    refused_like_nothing(
        &nadia.key,
        &plate,
        "hands Nadia a picture of Marc's cooking",
    );

    // --- Detached from everything: the household stops seeing it at once,
    // rather than a week later when the sweep takes it. A save inside the
    // collapse window replaces the head, so the picture is on nothing.
    let passing = an_upload(&app, &marc.key, 5);
    let pasta = a_recipe(&app, &marc, "Pasta");
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": pasta, "title": "Pasta", "main_photo": passing }),
    );
    readable(
        &lea,
        &passing,
        "refuses a member a picture on her Kitchen's recipe",
    );
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": pasta, "title": "Pasta" }),
    );
    refused_like_nothing(
        &lea,
        &passing,
        "keeps a detached picture readable by the household",
    );

    // --- Nobody without a Credential, as before.
    let (status, _, _) = app.get_bytes(&format!("/api/photographs/{main}"), None);
    assert_eq!(status, 401);
    let (status, _, _) = app.get_bytes(&format!("/api/photographs/{main}/card"), None);
    assert_eq!(status, 401);

    // --- The Share Link is its own route with its own check, untouched: a
    // stranger with a live link reads the shared recipe's picture, and an
    // ended link refuses.
    support::give_an_address(&app);
    let (status, shared) = app.post_op(
        "share_recipe",
        Some(&marc.key),
        &json!({ "branch_id": recipe }).to_string(),
    );
    assert_eq!(status, 200, "{shared}");
    let token = shared["result"]["url"]
        .as_str()
        .expect("a link")
        .rsplit('/')
        .next()
        .expect("a token")
        .to_string();
    let (status, content_type, _) = app.get_bytes(&format!("/s/{token}/photo/{main}"), None);
    assert_eq!((status, content_type.as_str()), (200, "image/webp"));
    let (status, ended) = app.post_op(
        "end_share_link",
        Some(&marc.key),
        &json!({ "branch_id": recipe }).to_string(),
    );
    assert_eq!(status, 200, "{ended}");
    let (status, _, _) = app.get_bytes(&format!("/s/{token}/photo/{main}"), None);
    assert_eq!(status, 404, "an ended link still hands out the picture");
}

// --- A picture id names a picture its saver may see, and nothing else (#857) --

/// Run `sql` on the instance's database, for what no Door can write any more.
fn in_the_database(app: &support::TestApp, sql: &str, values: &[&dyn rusqlite::ToSql]) {
    app.core
        .db()
        .with_conn(|conn| {
            conn.execute(sql, values)
                .map_err(|e| kamosu::core::OpError::internal(e.to_string()))
        })
        .expect("write to the database");
}

/// Every way an ordinary cook names a picture in something they save, each as
/// the Operation and what it is sent. `recipe` and `attempt` are their own.
fn every_save_naming(recipe: &str, attempt: &str, picture: &str) -> Vec<(&'static str, Value)> {
    let on_a_step = json!([{ "kind": "step", "text": "Stir.", "photo": picture }]);
    vec![
        (
            "create_recipe",
            json!({ "title": "Mine", "main_photo": picture }),
        ),
        (
            "create_recipe",
            json!({ "title": "Mine", "steps": on_a_step }),
        ),
        (
            "save_recipe_version",
            json!({ "branch_id": recipe, "title": "Mine", "main_photo": picture }),
        ),
        (
            "save_recipe_version",
            json!({ "branch_id": recipe, "title": "Mine", "steps": on_a_step }),
        ),
        (
            "edit_recipe",
            json!({ "branch_id": recipe, "main_photo": picture }),
        ),
        (
            "start_translation",
            json!({ "branch_id": recipe, "language": "fr", "title": "Le mien",
                    "main_photo": picture }),
        ),
        (
            "set_as_cooked",
            json!({ "attempt_id": attempt,
                    "as_cooked": { "title": "Mine", "main_photo": picture } }),
        ),
        (
            "set_as_cooked",
            json!({ "attempt_id": attempt, "as_cooked": { "title": "Mine", "steps": on_a_step } }),
        ),
        (
            "edit_attempt",
            json!({ "attempt_id": attempt, "photographs": [picture] }),
        ),
        (
            "edit_attempt",
            json!({ "attempt_id": attempt, "add_photographs": [picture] }),
        ),
        (
            "finish_attempt",
            json!({ "attempt_id": attempt, "photographs": [picture] }),
        ),
    ]
}

/// What importing one candidate naming `picture` says of it, with the rows it
/// landed as.
fn an_import_naming(app: &support::TestApp, key: &str, picture: &str) -> Value {
    let (status, asked) = app.post_op(
        "import",
        Some(key),
        &json!({
            "source_kind": "a place recipes came from",
            "candidates": [{ "foreign_id": "one", "title": "Mine", "main_photo": picture }],
        })
        .to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    let job_id = asked["result"]["job_id"].as_str().expect("a job id");
    let finished = support::wait_terminal(app, Some(key), job_id);
    assert_eq!(finished["status"], json!("completed"), "{finished}");
    finished["result"].clone()
}

/// A cooking under way on one's own recipe.
fn a_cooking_begun(app: &support::TestApp, key: &str, branch_id: &str) -> String {
    let (status, started) = app.post_op(
        "start_attempt",
        Some(key),
        &json!({ "branch_id": branch_id }).to_string(),
    );
    assert_eq!(status, 200, "{started}");
    started["result"]["id"]
        .as_str()
        .expect("an Attempt")
        .to_string()
}

fn read_recipe(app: &support::TestApp, key: &str, branch_id: &str) -> Value {
    let (status, read) = app.post_op(
        "get_recipe",
        Some(key),
        &json!({ "branch_id": branch_id }).to_string(),
    );
    assert_eq!(status, 200, "{read}");
    read["result"].clone()
}

/// The newest Version a recipe reads as.
fn newest(recipe: &Value) -> &Value {
    recipe["versions"]
        .as_array()
        .and_then(|versions| versions.last())
        .expect("a Version")
}

/// **A photo link is a Photograph's id and nothing else.** One that is
/// anything else is refused by every save, and one an older Kamosu already
/// stored reaches no file: not read, not told apart from a file that is not
/// there, and no smaller copy written beside it. The recipe holding it can
/// still be changed, and its next save leaves the link behind.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_photo_link_reaches_no_file_but_a_photograph() {
    let beside = tempfile::tempdir().expect("a folder");
    let data_dir = beside.path().join("data");
    let outside = beside.path().join("outside");
    std::fs::create_dir_all(&data_dir).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    let app = support::spawn_app_in(&data_dir);
    let lucia = a_household(&app, "Lucía");
    let recipe = a_recipe(&app, &lucia, "Mine");
    let attempt = a_cooking_begun(&app, &lucia.key, &recipe);

    // A real picture, so nothing but its place keeps it from being served.
    let uploaded = an_upload(&app, &lucia.key, 1);
    let (status, _, picture) =
        app.get_bytes(&format!("/api/photographs/{uploaded}"), Some(&lucia.key));
    assert_eq!(status, 200);
    std::fs::write(outside.join("private.webp"), &picture).unwrap();

    let climbing = "../../outside/private";
    let digest = uploaded.strip_prefix("p_").expect("a Photograph's id");
    let no_ids = [
        climbing.to_string(),
        outside.join("private").to_string_lossy().into_owned(),
        "photo".to_string(),
        "p_".to_string(),
        "p_2c8e0c28a8401c65".to_string(),
        digest.to_string(),
        uploaded.to_uppercase(),
        format!("{uploaded}/../{uploaded}"),
        format!("{uploaded}\n"),
    ];
    for no_id in &no_ids {
        for (operation, input) in every_save_naming(&recipe, &attempt, no_id) {
            let (status, refused) = app.post_op(operation, Some(&lucia.key), &input.to_string());
            assert_eq!(status, 400, "{operation} naming {no_id:?}: {refused}");
        }
        let report = an_import_naming(&app, &lucia.key, no_id);
        assert_eq!(report["arrived"], json!([]), "{no_id:?}: {report}");
        assert_eq!(
            report["unreadable"][0]["foreign_id"],
            json!("one"),
            "{report}"
        );
    }

    // One stored before any of that was refused.
    let content = json!({ "title": "Mine", "main_photo": climbing,
        "steps": [{ "kind": "step", "text": "Stir.", "photo": climbing }] });
    let (version_id, text) = kamosu::fingerprint::stored_version(&content);
    in_the_database(
        &app,
        "INSERT INTO versions (id, content) VALUES (?1, ?2)",
        &[&version_id, &text],
    );
    in_the_database(
        &app,
        "UPDATE branch_versions SET version_id = ?1 WHERE branch_id = ?2",
        &[&version_id, &recipe],
    );
    in_the_database(
        &app,
        "UPDATE branches SET head_version_id = ?1 WHERE id = ?2",
        &[&version_id, &recipe],
    );

    let never = format!("p_{}", "0".repeat(64));
    let asked = climbing.replace('/', "%2F");
    for suffix in ["", "/card", "/page", "/print"] {
        assert_eq!(
            picture_answer(
                &app,
                Some(&lucia.key),
                &format!("/api/photographs/{asked}{suffix}")
            ),
            picture_answer(
                &app,
                Some(&lucia.key),
                &format!("/api/photographs/{never}{suffix}")
            ),
            "a file outside the Photographs is answered apart at {suffix:?}"
        );
    }
    // Nor does a Bundle or a Share Link carry it.
    use std::io::Read;
    let (status, _, bundle) = app.get_bytes(&format!("/api/bundles/{recipe}"), Some(&lucia.key));
    assert_eq!(status, 200);
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bundle)).unwrap();
    for index in 0..archive.len() {
        let mut held = Vec::new();
        archive
            .by_index(index)
            .unwrap()
            .read_to_end(&mut held)
            .unwrap();
        assert_ne!(
            held, picture,
            "a Bundle carried a file that is no Photograph"
        );
    }
    support::give_an_address(&app);
    let (status, shared) = app.post_op(
        "share_recipe",
        Some(&lucia.key),
        &json!({ "branch_id": recipe }).to_string(),
    );
    assert_eq!(status, 200, "{shared}");
    let token = shared["result"]["url"]
        .as_str()
        .and_then(|url| url.rsplit('/').next())
        .expect("a token")
        .to_string();
    let (status, _, _) = app.get_bytes(&format!("/s/{token}/photo/{asked}"), None);
    assert_eq!(
        status, 404,
        "a Share Link reached a file that is no Photograph"
    );
    let (status, _, _) = app.get_bytes(&format!("/s/{token}/card.png"), None);
    assert!(status == 200 || status == 404, "{status}");
    let left: Vec<String> = std::fs::read_dir(&outside)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, ["private.webp"], "a copy was written outside");

    // Cooked as written, it stores no As Cooked, and the recipe is changed as
    // any other is. The link goes with the first save.
    let attempt = {
        let (status, gone) = app.post_op(
            "delete_attempt",
            Some(&lucia.key),
            &json!({ "attempt_id": attempt }).to_string(),
        );
        assert_eq!(status, 200, "{gone}");
        a_cooking_begun(&app, &lucia.key, &recipe)
    };
    let (status, cooked) = app.post_op(
        "set_as_cooked",
        Some(&lucia.key),
        &json!({ "attempt_id": attempt, "as_cooked": { "title": "Mine", "main_photo": climbing,
                 "steps": [{ "kind": "step", "text": "Stir." }] } })
        .to_string(),
    );
    assert_eq!(status, 200, "{cooked}");
    assert_eq!(cooked["result"]["as_cooked"], Value::Null, "{cooked}");
    let (status, translated) = app.post_op(
        "start_translation",
        Some(&lucia.key),
        &json!({ "branch_id": recipe, "language": "fr", "title": "Le mien",
                 "main_photo": climbing })
        .to_string(),
    );
    assert_eq!(status, 200, "{translated}");
    assert_eq!(
        newest(&translated["result"])["content"]["main_photo"],
        Value::Null,
        "{translated}"
    );
    let (status, edited) = app.post_op(
        "edit_recipe",
        Some(&lucia.key),
        &json!({ "branch_id": recipe, "note": "Better the next day." }).to_string(),
    );
    assert_eq!(status, 200, "{edited}");
    let read = read_recipe(&app, &lucia.key, &recipe);
    let content = &newest(&read)["content"];
    assert_eq!(content["note"], json!("Better the next day."));
    assert_eq!(content["main_photo"], Value::Null, "{content}");
    assert_eq!(content["steps"][0]["photo"], Value::Null, "{content}");
}

/// A Bundle with its one Branch's record rewritten, as a stranger may write it.
fn a_bundle_rewritten(bytes: &[u8], change: impl FnOnce(&mut Value)) -> Vec<u8> {
    use std::io::{Read, Write};
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut crafted = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let mut change = Some(change);
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).unwrap();
        let name = entry.name().unwrap().into_owned();
        let mut held = Vec::new();
        entry.read_to_end(&mut held).unwrap();
        if name == ".kamosu/bundle.json" {
            let mut sidecar: Value = serde_json::from_slice(&held).unwrap();
            (change.take().expect("one sidecar"))(&mut sidecar["branches"][0]);
            held = serde_json::to_vec(&sidecar).unwrap();
        }
        crafted
            .start_file(name.as_str(), zip::write::SimpleFileOptions::default())
            .unwrap();
        crafted.write_all(&held).unwrap();
    }
    crafted.finish().unwrap().into_inner()
}

/// Put a photo link on a carried Version, under the id its words then have.
fn name_a_photo(version: &mut Value, link: &str) {
    version["content"]["main_photo"] = json!(link);
    version["version_id"] = json!(kamosu::fingerprint::fingerprint_content(
        &version["content"]
    ));
}

/// Import a Bundle and answer its Report.
fn importing_bundle(app: &support::TestApp, key: &str, bytes: &[u8]) -> Value {
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    let (status, asked) = app.post_op(
        "import_bundle",
        Some(key),
        &json!({ "data": data }).to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    let job_id = asked["result"]["job_id"].as_str().expect("a job id");
    let finished = support::wait_terminal(app, Some(key), job_id);
    assert_eq!(finished["status"], json!("completed"), "{finished}");
    finished["result"].clone()
}

/// **A Bundle naming a picture by anything but a Photograph's id is damaged.**
/// Its words are kept, as any damaged Branch's are, and the link is not.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_bundle_brings_in_no_photo_link_that_is_no_photographs_id() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let recipe = a_recipe(&app, &marc, "Focaccia");
    let (status, _, bytes) = app.get_bytes(&format!("/api/bundles/{recipe}"), Some(&marc.key));
    assert_eq!(status, 200);

    let crafted = a_bundle_rewritten(&bytes, |branch| {
        name_a_photo(&mut branch["versions"][0], "../../outside/private");
    });
    let report = importing_bundle(&app, &nadia.key, &crafted);
    assert_eq!(report["arrived"], json!([]), "{report}");
    let kept = report["unreadable"][0]["kept_as"]["branch_id"]
        .as_str()
        .unwrap_or_else(|| panic!("its words are kept: {report}"));
    let read = read_recipe(&app, &nadia.key, kept);
    assert_eq!(newest(&read)["content"]["title"], json!("Focaccia"));
    assert_eq!(newest(&read)["content"]["main_photo"], Value::Null);
    assert!(
        !everything_stored(&app).contains("outside/private"),
        "the link was stored"
    );
}

/// **A Bundle short of a picture opens nobody else's.** One naming a picture it
/// does not carry lands whole, as one whose sender lost the file does, and
/// the recipe shows no picture: to Nadia, who holds the id of Marc's, through
/// a variation, a translation, an edit, a cooking, a Share Link or a Bundle of
/// it. Whether the picture is here is never said. Once she uploads the same
/// picture and saves, it is hers to show.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_bundle_short_of_a_picture_opens_no_one_elses() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let lea = a_household(&app, "Léa");
    let (_, invite) = app.post_op(
        "invite_to_kitchen",
        Some(&nadia.key),
        &json!({ "kitchen_id": nadia.kitchen }).to_string(),
    );
    let (status, joined) = app.post_op(
        "accept_kitchen_invite",
        Some(&lea.key),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");
    let marcs = an_upload(&app, &marc.key, 1);
    let folded = an_upload(&app, &marc.key, 2);
    let pizza = a_recipe(&app, &marc, "Pizza");
    let (status, _, bytes) = app.get_bytes(&format!("/api/bundles/{pizza}"), Some(&marc.key));
    assert_eq!(status, 200);
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": pizza, "title": "Pizza", "main_photo": marcs }),
    );

    let crafted = a_bundle_rewritten(&bytes, |branch| {
        let mut replaced = json!({ "sequence": 1, "content": branch["versions"][0]["content"] });
        name_a_photo(&mut replaced, &folded);
        branch["folded_versions"] = json!([replaced]);
        name_a_photo(&mut branch["versions"][0], &marcs);
    });
    let never = format!("p_{}", "0".repeat(64));
    let of_nothing = a_bundle_rewritten(&bytes, |branch| {
        branch["branch_id"] = json!("b_0000000000000001");
        name_a_photo(&mut branch["versions"][0], &never);
    });
    let report = importing_bundle(&app, &nadia.key, &crafted);
    let nothings = importing_bundle(&app, &nadia.key, &of_nothing);
    assert_eq!(report["unreadable"], json!([]), "{report}");
    assert_eq!(nothings["unreadable"], json!([]), "{nothings}");
    let recipe = report["arrived"][0]["branch_id"]
        .as_str()
        .expect("it lands")
        .to_string();
    let lineage = report["arrived"][0]["lineage_id"].clone();

    let opens = |key: &str, hash: &str| {
        picture_answer(&app, Some(key), &format!("/api/photographs/{hash}")) == "200 — a picture"
    };
    let nobody_sees = |after: &str| {
        for key in [&nadia.key, &lea.key] {
            assert!(!opens(key, &marcs), "Marc's picture opens after {after}");
            assert!(!opens(key, &folded), "a replaced one opens after {after}");
        }
    };
    let done = |operation: &str, key: &str, input: Value| {
        let (status, answered) = app.post_op(operation, Some(key), &input.to_string());
        assert_eq!(status, 200, "{operation}: {answered}");
        answered["result"].clone()
    };
    nobody_sees("the import");
    // Changing a received recipe starts a Copy of her own (ADR 0007).
    let words = json!([{ "kind": "step", "text": "Bake." }]);
    let own = done(
        "save_recipe_version",
        &nadia.key,
        json!({ "branch_id": recipe, "title": "Pizza", "main_photo": marcs, "steps": words }),
    )["branch_id"]
        .clone();
    assert_ne!(own, json!(recipe));
    nobody_sees("her own Copy");
    let variation = done(
        "start_variation",
        &nadia.key,
        json!({ "branch_id": own, "name": "Spicier" }),
    );
    nobody_sees("a variation");
    for branch in [&own, &variation["branch_id"]] {
        done(
            "save_recipe_version",
            &nadia.key,
            json!({ "branch_id": branch, "title": "Pizza bianca", "main_photo": marcs }),
        );
    }
    nobody_sees("an edit");
    done(
        "edit_recipe",
        &lea.key,
        json!({ "branch_id": recipe, "note": "Léa's own copy." }),
    );
    nobody_sees("a Kitchen-mate's Copy");
    done(
        "start_translation",
        &nadia.key,
        json!({ "branch_id": recipe, "language": "fr", "title": "Pizza", "main_photo": marcs }),
    );
    nobody_sees("a translation");
    let cooking = a_cooking_begun(&app, &nadia.key, &recipe);
    done(
        "set_as_cooked",
        &nadia.key,
        json!({ "attempt_id": cooking, "as_cooked":
            { "title": "Pizza", "main_photo": marcs, "note": "Hotter." } }),
    );
    nobody_sees("a cooking");
    assert!(
        answer(
            &app,
            &nadia.key,
            "create_recipe",
            json!({ "title": "Another", "main_photo": marcs })
        )
        .starts_with("400"),
        "a recipe that withholds the picture lets another name it"
    );

    support::give_an_address(&app);
    let shared = done("share_recipe", &nadia.key, json!({ "branch_id": recipe }));
    let token = shared["url"].as_str().unwrap().rsplit('/').next().unwrap();
    let (status, _, _) = app.get_bytes(&format!("/s/{token}/photo/{marcs}"), None);
    assert_eq!(status, 404, "a Share Link hands out Marc's picture");
    let read = done("read_shared_recipe", &nadia.key, json!({ "token": token }));
    assert!(!read.to_string().contains(&marcs), "{read}");
    let exported = done("export_bundle", &nadia.key, json!({ "branch_id": recipe }));
    assert_eq!(exported["photographs"], json!(0), "{exported}");
    assert_eq!(
        exported["missing_photographs"],
        json!([marcs]),
        "{exported}"
    );
    let (_, _, again) = app.get_bytes(&format!("/api/bundles/{recipe}"), Some(&nadia.key));
    let files = zip::ZipArchive::new(std::io::Cursor::new(again)).unwrap();
    assert!(
        !files
            .file_names()
            .any(|name| name.unwrap().ends_with(".webp")),
        "a Bundle hands out Marc's picture"
    );

    // Uploaded by her and saved, the same picture is on the recipe.
    assert_eq!(an_upload(&app, &nadia.key, 1), marcs);
    assert!(
        !opens(&lea.key, &marcs),
        "an upload alone shows it to others"
    );
    // The same words: she put back the very picture the recipe names.
    done(
        "save_recipe_version",
        &nadia.key,
        json!({ "branch_id": own, "title": "Pizza bianca", "main_photo": marcs }),
    );
    assert!(
        opens(&lea.key, &marcs),
        "her Kitchen does not see what she put there"
    );

    // A late cooking of a Version it replaced opens nothing, the recipe gone.
    let replaced = kamosu::fingerprint::fingerprint_content(&json!({
        "title": "Pizza", "main_photo": folded,
        "ingredients": [{ "kind": "ingredient", "text": "200 g flour" }],
    }));
    done("delete_recipe", &nadia.key, json!({ "branch_id": recipe }));
    done(
        "start_attempt",
        &nadia.key,
        json!({ "branch_id": recipe, "lineage_id": lineage, "version_id": replaced,
                "attempt_id": "at_8570000000000001",
                "started_at": "2026-12-01T18:00:00.000Z",
                "finished_at": "2026-12-01T19:00:00.000Z" }),
    );
    assert!(!opens(&nadia.key, &folded), "a late cooking opens it");
}

/// Somebody joins a household's Kitchen.
fn joins(app: &support::TestApp, host: &Household, guest: &Household) {
    let (_, invite) = app.post_op(
        "invite_to_kitchen",
        Some(&host.key),
        &json!({ "kitchen_id": host.kitchen }).to_string(),
    );
    let (status, joined) = app.post_op(
        "accept_kitchen_invite",
        Some(&guest.key),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");
}

/// **What a recipe withholds is not opened round about.** Nadia's crafted file
/// names Olga's picture and lands beside a recipe of Nadia's own. Neither
/// keeping a cooking of her recipe on it, nor Marc, who cooks with both and
/// does see the picture, mending a typo or translating it, shows it to her.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_withheld_picture_is_not_opened_by_a_cooking_or_by_somebody_who_sees_it() {
    let app = support::spawn_app();
    let olga = a_household(&app, "Olga");
    let nadia = a_household(&app, "Nadia");
    let marc = a_household(&app, "Marc");
    joins(&app, &olga, &marc);
    joins(&app, &nadia, &marc);
    let olgas = an_upload(&app, &olga.key, 1);
    let borscht = a_recipe(&app, &olga, "Borscht");
    save_version(
        &app,
        &olga.key,
        json!({ "branch_id": borscht, "title": "Borscht", "main_photo": olgas }),
    );

    let hers = a_recipe(&app, &nadia, "Soup");
    let (_, _, bytes) = app.get_bytes(&format!("/api/bundles/{hers}"), Some(&nadia.key));
    let crafted = a_bundle_rewritten(&bytes, |branch| {
        branch["branch_id"] = json!("b_0000000000000002");
        name_a_photo(&mut branch["versions"][0], &olgas);
    });
    let report = importing_bundle(&app, &nadia.key, &crafted);
    let beside = report["arrived"][0]["branch_id"]
        .as_str()
        .unwrap_or_else(|| panic!("{report}"))
        .to_string();
    let seen_by = |who: &Household| {
        picture_answer(&app, Some(&who.key), &format!("/api/photographs/{olgas}"))
            == "200 — a picture"
    };
    assert!(seen_by(&marc), "Marc cooks with Olga");
    assert!(!seen_by(&nadia));

    let cooking = a_cooking_begun(&app, &nadia.key, &hers);
    for (who, operation, input) in [
        (
            &nadia,
            "set_as_cooked",
            json!({ "attempt_id": cooking, "as_cooked": { "title": "Soup", "ingredients":
                [{ "kind": "ingredient", "text": "250 g flour" }] } }),
        ),
        (
            &nadia,
            "promote_as_cooked",
            json!({ "attempt_id": cooking, "branch_id": beside }),
        ),
        // The As Cooked has that recipe's picture now, and may be sent back.
        (
            &nadia,
            "set_as_cooked",
            json!({ "attempt_id": cooking, "as_cooked": { "title": "Soup", "main_photo": olgas,
                    "note": "Thicker." } }),
        ),
        (
            &marc,
            "edit_recipe",
            json!({ "branch_id": beside, "note": "A typo mended." }),
        ),
        (
            &marc,
            "start_translation",
            json!({ "branch_id": beside, "language": "fr", "title": "Soupe",
                    "main_photo": olgas }),
        ),
    ] {
        let (status, answered) = app.post_op(operation, Some(&who.key), &input.to_string());
        assert_eq!(status, 200, "{operation}: {answered}");
        assert!(
            !seen_by(&nadia),
            "{operation} opened Olga's picture to Nadia"
        );
    }
}

/// **Two holdings of one recipe joined show what either showed.** Nadia and
/// Léa each received Marc's recipe, Nadia's file short of its picture. Joined,
/// the recipe has it. What only Léa's file named and did not bring stays
/// withheld from both.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn joined_cookbooks_keep_what_a_recipe_shows_and_what_it_withholds() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let lea = a_household(&app, "Léa");
    let shown = an_upload(&app, &marc.key, 1);
    let secret = an_upload(&app, &marc.key, 2);
    let pizza = a_recipe(&app, &marc, "Pizza");
    let (_, _, short) = app.get_bytes(&format!("/api/bundles/{pizza}"), Some(&marc.key));
    let short = a_bundle_rewritten(&short, |branch| {
        name_a_photo(&mut branch["versions"][0], &shown);
    });
    in_the_database(&app, "UPDATE branch_versions SET bundled = 0", &[]);
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": pizza, "title": "Pizza", "main_photo": shown,
                "ingredients": [{ "kind": "ingredient", "text": "200 g flour" }] }),
    );
    let (_, _, whole) = app.get_bytes(&format!("/api/bundles/{pizza}"), Some(&marc.key));
    let whole = a_bundle_rewritten(&whole, |branch| {
        let mut replaced = json!({ "sequence": 1, "content": branch["versions"][0]["content"] });
        name_a_photo(&mut replaced, &secret);
        branch["folded_versions"] = json!([replaced]);
    });
    for (who, file) in [(&nadia, &short), (&lea, &whole)] {
        let report = importing_bundle(&app, &who.key, file);
        assert_eq!(report["unreadable"], json!([]), "{report}");
    }
    let opens = |who: &Household, hash: &str| {
        picture_answer(&app, Some(&who.key), &format!("/api/photographs/{hash}"))
            == "200 — a picture"
    };
    assert!(!opens(&nadia, &shown));
    assert!(opens(&lea, &shown));

    let (_, invite) = app.post_op("invite_to_cookbook", Some(&nadia.key), "{}");
    let (status, joined) = app.post_op(
        "accept_cookbook_invite",
        Some(&lea.key),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");
    let (_, home) = app.post_op("search_recipes", Some(&nadia.key), r#"{"query":"Pizza"}"#);
    let entries = home["result"]["recipes"]
        .as_array()
        .unwrap_or_else(|| panic!("{home}"));
    assert_eq!(entries.len(), 1, "{home}");
    let kept = entries[0]["branch_id"].as_str().unwrap().to_string();
    assert!(opens(&nadia, &shown), "the picture Léa brought is lost");
    let (status, saved) = app.post_op(
        "edit_recipe",
        Some(&nadia.key),
        &json!({ "branch_id": kept, "main_photo": secret }).to_string(),
    );
    assert_eq!(status, 200, "{saved}");
    for who in [&nadia, &lea] {
        assert!(!opens(who, &secret), "joining opened what nobody brought");
    }
}

/// **A picture replaced within the hour may still be sent back.** Léa writes
/// Marc's Cookbook with him. He replaces a recipe's photo while she has it
/// open, so no Version on its chain shows the old one. Her save, her
/// translation and the cooking her phone held offline all still send it, and
/// none is lost for it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_photo_replaced_under_an_open_editor_refuses_no_save() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let lea = a_household(&app, "Léa");
    let (_, invite) = app.post_op("invite_to_cookbook", Some(&marc.key), "{}");
    let (status, joined) = app.post_op(
        "accept_cookbook_invite",
        Some(&lea.key),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");
    let first = an_upload(&app, &marc.key, 1);
    let second = an_upload(&app, &marc.key, 2);
    let recipe = a_recipe(&app, &marc, "Tarte");
    let naming =
        |photo: &str| json!({ "branch_id": recipe, "title": "Tarte", "main_photo": photo });
    save_version(&app, &marc.key, naming(&first));
    let opened = read_recipe(&app, &lea.key, &recipe);
    save_version(&app, &marc.key, naming(&second));
    assert_eq!(
        read_recipe(&app, &lea.key, &recipe)["versions"]
            .as_array()
            .unwrap()
            .len(),
        1,
        "his save replaced the Version she opened"
    );

    let (status, started) = app.post_op(
        "start_attempt",
        Some(&lea.key),
        &json!({ "branch_id": recipe, "lineage_id": opened["lineage_id"],
                 "version_id": opened["head_version_id"],
                 "attempt_id": "at_8570000000000002",
                 "started_at": "2026-12-01T18:00:00.000Z" })
        .to_string(),
    );
    assert_eq!(status, 200, "{started}");
    for (operation, input) in [
        (
            "set_as_cooked",
            json!({ "attempt_id": "at_8570000000000002",
                    "as_cooked": { "title": "Tarte", "main_photo": first, "note": "Less sugar." } }),
        ),
        (
            "start_translation",
            json!({ "branch_id": recipe, "language": "fr", "title": "Tarte",
                    "main_photo": first }),
        ),
        (
            "save_recipe_version",
            json!({ "branch_id": recipe, "title": "Tarte fine", "main_photo": first,
                    "base_version_id": opened["head_version_id"] }),
        ),
    ] {
        let (status, saved) = app.post_op(operation, Some(&lea.key), &input.to_string());
        assert_eq!(status, 200, "{operation}: {saved}");
    }
}

/// **Naming a picture in something you save opens nothing you could not
/// already see.** Nadia holds the id of Marc's picture. Every save naming it
/// answers her what one naming a picture this instance never held does, and
/// she still cannot read it. Léa cooks in Marc's Kitchen and sees it, so she
/// may put it on a recipe of her own.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_save_names_only_a_picture_its_saver_may_see() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let lea = a_household(&app, "Léa");
    let (_, invite) = app.post_op(
        "invite_to_kitchen",
        Some(&marc.key),
        &json!({ "kitchen_id": marc.kitchen }).to_string(),
    );
    let (status, joined) = app.post_op(
        "accept_kitchen_invite",
        Some(&lea.key),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");

    let marcs = an_upload(&app, &marc.key, 1);
    let pizza = a_recipe(&app, &marc, "Pizza");
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": pizza, "title": "Pizza", "main_photo": marcs }),
    );

    let never = format!("p_{}", "0".repeat(64));
    let recipe = a_recipe(&app, &nadia, "Mine");
    let attempt = a_cooking_begun(&app, &nadia.key, &recipe);
    for ((operation, naming_marcs), (_, naming_nothing)) in
        every_save_naming(&recipe, &attempt, &marcs)
            .into_iter()
            .zip(every_save_naming(&recipe, &attempt, &never))
    {
        let refused = answer(&app, &nadia.key, operation, naming_marcs);
        assert!(
            refused.starts_with("400") && refused.contains("no such Photograph"),
            "{operation}: {refused}"
        );
        assert_eq!(
            refused,
            answer(&app, &nadia.key, operation, naming_nothing),
            "{operation} says whether the picture is here"
        );
    }
    let (marcs_report, nothings_report) = (
        an_import_naming(&app, &nadia.key, &marcs),
        an_import_naming(&app, &nadia.key, &never),
    );
    assert_eq!(marcs_report["arrived"], json!([]), "{marcs_report}");
    assert_eq!(marcs_report["unreadable"], nothings_report["unreadable"]);
    assert!(
        picture_answer(&app, Some(&nadia.key), &format!("/api/photographs/{marcs}"))
            .starts_with("404"),
        "Nadia reads Marc's picture"
    );

    // Whoever sees it may name it, and so may whoever uploaded it.
    let hers = a_recipe(&app, &lea, "Hers");
    let cooking = a_cooking_begun(&app, &lea.key, &hers);
    for (operation, input) in every_save_naming(&hers, &cooking, &marcs) {
        let (status, saved) = app.post_op(operation, Some(&lea.key), &input.to_string());
        assert_eq!(status, 200, "{operation}: {saved}");
    }
    let own = an_upload(&app, &nadia.key, 2);
    for (operation, input) in every_save_naming(&recipe, &attempt, &own) {
        let (status, saved) = app.post_op(operation, Some(&nadia.key), &input.to_string());
        assert_eq!(status, 200, "{operation}: {saved}");
    }
}

/// **A cooking a phone sends late lands on a Version its Lineage held, and on
/// no other.** Nadia holds the id of a Version of Marc's recipe. Pairing it
/// with her own recipe, standing or deleted, answers as one that never
/// existed and leaves nothing in her diary. Marc's own cooking still lands
/// once his recipe is deleted, on what it held then, a Version an edit within
/// the hour replaced included.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_late_cooking_lands_only_on_a_version_its_recipe_held() {
    let app = support::spawn_app();
    let marc = a_household(&app, "Marc");
    let nadia = a_household(&app, "Nadia");
    let secret = a_recipe(&app, &marc, "Grand-mère's secret");
    let first = read_recipe(&app, &marc.key, &secret);
    let replaced = first["head_version_id"].as_str().unwrap().to_string();
    let marcs_lineage = first["lineage_id"].as_str().unwrap().to_string();
    save_version(
        &app,
        &marc.key,
        json!({ "branch_id": secret, "title": "Grand-mère's secret, again" }),
    );
    let held = read_recipe(&app, &marc.key, &secret)["head_version_id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(held, replaced);

    let hers = a_recipe(&app, &nadia, "Hers");
    let nadias_lineage = read_recipe(&app, &nadia.key, &hers)["lineage_id"]
        .as_str()
        .unwrap()
        .to_string();
    let deleted = a_recipe(&app, &nadia, "Gone");
    let deleted_lineage = read_recipe(&app, &nadia.key, &deleted)["lineage_id"]
        .as_str()
        .unwrap()
        .to_string();
    let delete = |key: &str, branch_id: &str| {
        let (status, gone) = app.post_op(
            "delete_recipe",
            Some(key),
            &json!({ "branch_id": branch_id }).to_string(),
        );
        assert_eq!(status, 200, "{gone}");
    };
    delete(&nadia.key, &deleted);

    let sent = |branch: &str, lineage: &str, version: &str, number: u32| {
        json!({
            "branch_id": branch, "lineage_id": lineage, "version_id": version,
            "attempt_id": format!("at_{number:016x}"),
            "started_at": "2026-12-01T18:00:00.000Z",
        })
    };
    let no_version = format!("v_{}", "0".repeat(64));
    let nothing = answer(
        &app,
        &nadia.key,
        "start_attempt",
        sent("b_gone", &nadias_lineage, &no_version, 1),
    );
    assert!(nothing.starts_with("404"), "{nothing}");
    // Léa works out the id of a Version from its words and a picture's id.
    // The cooking lands, and shows her no picture.
    let lea = a_household(&app, "Léa");
    let marcs = an_upload(&app, &marc.key, 1);
    let guessed = json!({ "title": "Tarte", "main_photo": marcs });
    let (status, tarte) = app.post_op("create_recipe", Some(&marc.key), &guessed.to_string());
    assert_eq!(status, 200, "{tarte}");
    for (number, branch) in [
        (5, "b_gone"),
        (6, tarte["result"]["branch_id"].as_str().unwrap()),
    ] {
        let mut input = sent(
            branch,
            tarte["result"]["lineage_id"].as_str().unwrap(),
            &kamosu::fingerprint::fingerprint_content(&guessed),
            number,
        );
        input["finished_at"] = json!("2026-12-01T19:00:00.000Z");
        let landed = answer(&app, &lea.key, "start_attempt", input);
        assert!(landed.starts_with("200"), "{landed}");
        assert!(
            picture_answer(&app, Some(&lea.key), &format!("/api/photographs/{marcs}"))
                .starts_with("404"),
            "a late cooking opened Marc's picture"
        );
    }
    let refused_to_nadia = |version: &str| {
        for (branch, lineage) in [
            ("b_gone", nadias_lineage.as_str()),
            (deleted.as_str(), deleted_lineage.as_str()),
            (secret.as_str(), nadias_lineage.as_str()),
        ] {
            assert_eq!(
                answer(
                    &app,
                    &nadia.key,
                    "start_attempt",
                    sent(branch, lineage, version, 2)
                ),
                nothing,
                "a Version of Marc's landed on {lineage} through {branch}"
            );
        }
    };
    refused_to_nadia(&held);
    refused_to_nadia(&replaced);
    delete(&marc.key, &secret);
    refused_to_nadia(&held);
    refused_to_nadia(&replaced);
    let (_, diary) = app.post_op("list_attempts", Some(&nadia.key), "{}");
    assert_eq!(diary["result"]["attempts"], json!([]), "{diary}");

    for (number, version, title) in [
        (3, &held, "Grand-mère's secret, again"),
        (4, &replaced, "Grand-mère's secret"),
    ] {
        let mut input = sent(&secret, &marcs_lineage, version, number);
        input["finished_at"] = json!("2026-12-01T19:00:00.000Z");
        let (status, landed) = app.post_op("start_attempt", Some(&marc.key), &input.to_string());
        assert_eq!(status, 200, "{landed}");
        let attempt = landed["result"]["id"].clone();
        let (status, finished) = app.post_op(
            "finish_attempt",
            Some(&marc.key),
            &json!({ "attempt_id": attempt, "written_at": "2026-12-01T19:00:00.000Z" }).to_string(),
        );
        assert_eq!(status, 200, "{finished}");
        let (_, diary) = app.post_op("list_attempts", Some(&marc.key), "{}");
        let entry = diary["result"]["attempts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["id"] == attempt)
            .expect("in the diary")
            .clone();
        assert_eq!(entry["recipe"]["title"], json!(title), "{entry}");
        assert_eq!(entry["recipe"]["branch_id"], Value::Null, "{entry}");
    }
}

/// **An old Import Report stops following a recipe its reader lost sight of.**
/// Léa writes Marc's Cookbook with him and has a recipe read again. Separated
/// from it, her Report keeps the title it was written with, and no picture
/// she cannot open. Marc's renaming and new picture never reach her.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_import_report_follows_a_recipe_only_while_its_reader_sees_it() {
    let app = support::spawn_app();
    app.core
        .mint_runner_key(None, "the kitchen's Runner")
        .expect("a Runner Key");
    let cook = |name: &str| {
        let person = app.core.create_person(name).expect("a Person");
        let key = app
            .core
            .mint_access_key(&person, "browser", false)
            .expect("an Access Key")
            .secret;
        (person, key)
    };
    let (_, marc) = cook("Marc");
    let (lea_id, lea) = cook("Léa");
    let (_, invite) = app.post_op("invite_to_cookbook", Some(&marc), "{}");
    let (status, joined) = app.post_op(
        "accept_cookbook_invite",
        Some(&lea),
        &json!({ "secret": invite["result"]["secret"] }).to_string(),
    );
    assert_eq!(status, 200, "{joined}");

    let (status, made) = app.post_op(
        "create_recipe",
        Some(&marc),
        &json!({ "title": "Soupe",
                 "source": { "text": "a.example", "link": "https://a.example/soupe" } })
        .to_string(),
    );
    assert_eq!(status, 200, "{made}");
    let recipe = made["result"]["branch_id"].as_str().unwrap().to_string();
    let (status, asked) = app.post_op(
        "read_recipe_again",
        Some(&lea),
        &json!({ "branch_id": recipe }).to_string(),
    );
    assert_eq!(status, 200, "{asked}");
    let job_id = asked["result"]["job_id"].as_str().unwrap().to_string();
    let listed = |key: &str| {
        let (status, job) = app.post_op(
            "get_job",
            Some(key),
            &json!({ "job_id": job_id }).to_string(),
        );
        assert_eq!(status, 200, "{job}");
        job["result"]["result"]["arrived"][0].clone()
    };

    // While she sees it, the Report reads as the recipe does now.
    let first = an_upload(&app, &marc, 1);
    save_version(
        &app,
        &marc,
        json!({ "branch_id": recipe, "title": "Soupe au pistou", "main_photo": first,
                "source": { "text": "a.example", "link": "https://a.example/soupe" } }),
    );
    let seen = listed(&lea);
    assert_eq!(seen["title"], json!("Soupe au pistou"), "{seen}");
    assert_eq!(seen["main_photo"], json!(first), "{seen}");

    let (status, separated) = app.post_op(
        "remove_cookbook_author",
        Some(&marc),
        &json!({ "person_id": lea_id }).to_string(),
    );
    assert_eq!(status, 200, "{separated}");
    let second = an_upload(&app, &marc, 2);
    save_version(
        &app,
        &marc,
        json!({ "branch_id": recipe, "title": "For Marc alone", "main_photo": second }),
    );
    let unseen = listed(&lea);
    assert_eq!(unseen["title"], json!("Soupe"), "{unseen}");
    assert_eq!(unseen["main_photo"], Value::Null, "{unseen}");
    // Marc, whose recipe it is, reads the same Report with it as it stands.
    let his = listed(&marc);
    assert_eq!(his["title"], json!("For Marc alone"), "{his}");
    assert_eq!(his["main_photo"], json!(second), "{his}");
    // A picture the Report was written with, and she can no longer open, is
    // not named either.
    in_the_database(
        &app,
        "UPDATE jobs SET result = json_set(result, '$.arrived[0].main_photo', ?1) WHERE id = ?2",
        &[&second, &job_id],
    );
    let unseen = listed(&lea);
    assert_eq!(unseen["main_photo"], Value::Null, "{unseen}");
}

// --- Every answer tells the browser what the page may do (#139) --------------

/// The inline scripts a page carries, each as the `'sha256-…'` source a
/// Content-Security-Policy must name for the browser to run it.
///
/// A second copy of what `interface.rs` does, on purpose: this one reads the
/// page as it was served, so the test catches a policy worked out from a
/// different shell than the one the browser got.
fn inline_script_hashes(html: &str) -> Vec<String> {
    use base64::Engine;
    use sha2::Digest;
    let mut hashes = Vec::new();
    let mut rest = html;
    while let Some(open) = rest.find("<script") {
        let tag_end = open + rest[open..].find('>').expect("a closed tag");
        let close = tag_end + rest[tag_end..].find("</script>").expect("a closing tag");
        if !rest[open..tag_end].contains("src=") {
            let digest = sha2::Sha256::digest(&rest.as_bytes()[tag_end + 1..close]);
            hashes.push(format!(
                "'sha256-{}'",
                base64::engine::general_purpose::STANDARD.encode(digest)
            ));
        }
        rest = &rest[close..];
    }
    hashes
}

/// Content-Security-Policy, nosniff and a same-origin Referrer-Policy ride on
/// every kind of answer Kamosu gives, from one layer over the whole app. Each
/// backs up a defence that already holds (SameSite cookies, no raw HTML,
/// re-encoded pictures), for the day one of those slips. And the one inline
/// script the interface's shell carries is named by its hash, so the policy
/// that forbids inline script still lets the app start.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_answer_carries_the_browser_safety_headers() {
    let app = support::spawn_app();
    let (_person, key) = operator(&app);
    let (token, branch_id) = a_shared_recipe(&app, &key);
    let photograph = an_upload(&app, &key, 1);
    save_version(
        &app,
        &key,
        json!({ "branch_id": branch_id, "title": "Tarte aux pommes", "main_photo": photograph }),
    );

    let shell = kamosu::http_min::get(app.addr, "/").expect("the shell");
    let deep = kamosu::http_min::get(app.addr, "/recipes").expect("a screen");
    let share = kamosu::http_min::get(app.addr, &format!("/s/{token}")).expect("a Share Link");
    let operation =
        kamosu::http_min::post_json(app.addr, "/api/op/list_kitchens", Some(&key), "{}")
            .expect("an Operation");
    let picture = kamosu::http_min::get_with_bearer(
        app.addr,
        &format!("/api/photographs/{photograph}"),
        Some(&key),
    )
    .expect("a Photograph");
    let stylesheet = kamosu::http_min::get(app.addr, "/assets/app.css").expect("the stylesheet");
    let shared_file =
        kamosu::http_min::get(app.addr, &format!("/s/{token}/bundle")).expect("a shared Bundle");

    for (what, reply) in [
        ("the interface's index.html", &shell),
        ("a screen served from the shell", &deep),
        ("a Share Link page", &share),
        (
            "the recipe file a Share Link hands to another Kamosu",
            &shared_file,
        ),
        ("an Operation's answer", &operation),
        ("a Photograph", &picture),
        ("the stylesheet", &stylesheet),
    ] {
        assert_eq!(reply.status, 200, "{what}: {}", reply.text());
        assert_eq!(
            reply.header("x-content-type-options"),
            Some("nosniff"),
            "{what}"
        );
        assert_eq!(
            reply.header("referrer-policy"),
            Some("same-origin"),
            "{what}"
        );
        let policy = reply
            .header("content-security-policy")
            .unwrap_or_else(|| panic!("{what} carries no Content-Security-Policy"));
        let directives: Vec<&str> = policy.split(';').map(str::trim).collect();
        for wanted in [
            "default-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ] {
            assert!(directives.contains(&wanted), "{what}: {policy}");
        }
        let scripts = directives
            .iter()
            .find(|d| d.starts_with("script-src "))
            .unwrap_or_else(|| panic!("{what}: no script-src in {policy}"));
        assert!(scripts.contains("'self'"), "{what}: {policy}");
        assert!(!scripts.contains("unsafe"), "{what}: {policy}");

        // #368's: what a page may never ask for, and which other site's
        // pages may hold or load Kamosu's.
        let permissions = reply
            .header("permissions-policy")
            .unwrap_or_else(|| panic!("{what} carries no Permissions-Policy"));
        for denied in ["geolocation=()", "microphone=()", "payment=()"] {
            assert!(permissions.contains(denied), "{what}: {permissions}");
        }
        for kept in ["camera", "screen-wake-lock", "clipboard-write", "web-share"] {
            assert!(!permissions.contains(kept), "{what}: {permissions}");
        }
        assert_eq!(
            reply.header("cross-origin-opener-policy"),
            Some("same-origin"),
            "{what}"
        );
        let shared = what.contains("Share Link");
        assert_eq!(
            reply.header("cross-origin-resource-policy"),
            Some(if shared {
                "cross-origin"
            } else {
                "same-origin"
            }),
            "{what}"
        );
        // The public address is https://kamosu.example, and this request
        // was sent to the instance's own port.
        assert_eq!(reply.header("strict-transport-security"), None, "{what}");
    }

    // The shell's bootstrap is inline; without its hash in the policy the
    // browser would refuse it and the app would never start.
    let wanted = inline_script_hashes(&shell.text());
    assert!(!wanted.is_empty(), "the shell carries its bootstrap inline");
    let policy = shell.header("content-security-policy").unwrap();
    for hash in wanted {
        assert!(policy.contains(&hash), "{hash} missing from {policy}");
    }
}

/// A Demo given an Umami lets that one origin load a script and be sent
/// to, and tells the interface which script to load (#408). An instance that
/// is no Demo names it nowhere: its configuration never reads the setting
/// (`config.rs`), and its policy is the one above.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_demo_lets_its_umami_through_and_nothing_else() {
    let umami = kamosu::config::Analytics {
        script: "https://umami.example.com/script.js".into(),
        website_id: "94db1cb1-74f4-4a40-ad6c-962362670409".into(),
        origin: "https://umami.example.com".into(),
    };
    let dir = tempfile::tempdir().expect("temp dir");
    let demo = support::spawn_sample_demo_counting_in(dir.path(), Some(umami));
    let ordinary = support::spawn_app();

    let (status, told) = demo.post_op("instance_status", None, "{}");
    assert_eq!(status, 200, "{told}");
    assert_eq!(
        told["result"]["analytics"],
        json!({
            "script": "https://umami.example.com/script.js",
            "website_id": "94db1cb1-74f4-4a40-ad6c-962362670409",
        }),
        "{told}"
    );
    let (_, told) = ordinary.post_op("instance_status", None, "{}");
    assert_eq!(told["ok"], json!(true), "{told}");
    assert!(told["result"].get("analytics").is_none(), "{told}");

    for path in ["/", "/recipes", "/assets/app.css"] {
        let reply = kamosu::http_min::get(demo.addr, path).expect("an answer");
        let policy = reply.header("content-security-policy").unwrap();
        let directives: Vec<&str> = policy.split(';').map(str::trim).collect();
        let scripts = directives
            .iter()
            .find(|d| d.starts_with("script-src "))
            .unwrap();
        assert!(
            scripts.ends_with(" https://umami.example.com"),
            "{path}: {policy}"
        );
        assert!(
            directives.contains(&"connect-src 'self' https://umami.example.com"),
            "{path}: {policy}"
        );
        assert_eq!(policy.matches("umami").count(), 2, "{path}: {policy}");

        let reply = kamosu::http_min::get(ordinary.addr, path).expect("an answer");
        let policy = reply.header("content-security-policy").unwrap();
        assert!(!policy.contains("umami"), "{path}: {policy}");
        assert!(!policy.contains("connect-src"), "{path}: {policy}");
    }

    // The worker a phone keeps the shell with names the Umami, so a phone
    // that kept it under another policy installs it again; anywhere else
    // it is the build's own, byte for byte.
    let worker = kamosu::http_min::get(demo.addr, "/service-worker.js").expect("the worker");
    let plain = kamosu::http_min::get(ordinary.addr, "/service-worker.js").expect("the worker");
    assert_eq!(plain.status, 200);
    assert!(!plain.text().contains("umami"));
    assert_eq!(
        worker.text(),
        format!(
            "{}\n// This Demo counts its visits with the Umami at https://umami.example.com\n",
            plain.text()
        )
    );
}

// --- The MCP door answers no web page (#145) ---------------------------------

/// The set of accepted origins is empty, for the reasons `refuse_any_origin`
/// gives. A rebound page could reach little here, since the browser sends it
/// no Kamosu cookie, so this asks only that the door refuses, not that
/// anything was at stake.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_mcp_door_refuses_any_request_that_carries_an_origin() {
    let app = support::spawn_app();
    let (_, key) = operator(&app);
    let bearer = format!("Bearer {key}");

    let discover = r#"{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}"#;
    let notification = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
    let initialize = r#"{"jsonrpc":"2.0","id":4,"method":"initialize","params":{}}"#;
    let create_tag = |id: i64, name: &str| {
        json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/call",
            "params": { "name": "create_tag", "arguments": { "language": "en", "name": name } },
        })
        .to_string()
    };

    // The positive controls first: without an Origin each is served, so the
    // refusals below are the header's doing and not a Door that refuses all.
    assert_eq!(app.post_mcp_with_headers(discover, &[]).0, 200);
    assert_eq!(app.post_mcp_with_headers(notification, &[]).0, 202);
    let (_, created) =
        app.post_mcp_with_headers(&create_tag(3, "control"), &[("Authorization", &bearer)]);
    assert_eq!(created["result"]["isError"], json!(false), "{created}");

    for (what, origin, body) in [
        ("a foreign page", "https://evil.example", discover),
        ("a sandboxed or file:// page", "null", discover),
        (
            "an Origin naming Kamosu's own address",
            "http://127.0.0.1:5266",
            discover,
        ),
        ("a notification", "https://evil.example", notification),
        ("a legacy initialize", "https://evil.example", initialize),
        ("an empty body", "https://evil.example", ""),
        (
            "a body that is not JSON",
            "https://evil.example",
            "{not json",
        ),
    ] {
        let (status, refused) = app.post_mcp_with_headers(body, &[("Origin", origin)]);
        assert_eq!(status, 403, "{what}: {refused}");
        assert_eq!(refused["error"]["code"], json!(-32600), "{what}: {refused}");
        assert!(
            refused.get("id").is_none_or(Value::is_null),
            "{what}: a refusal that read nothing names no id: {refused}"
        );
    }

    // A real Access Key does not carry a request past the check, and the
    // Operation it asked for never runs.
    let (status, refused) = app.post_mcp_with_headers(
        &create_tag(2, "rebound"),
        &[
            ("Authorization", &bearer),
            ("Origin", "https://evil.example"),
        ],
    );
    assert_eq!(status, 403, "{refused}");
    let (_, listed) = app.post_op("list_tags", Some(&key), "{}");
    let names: Vec<&str> = listed["result"]["tags"]
        .as_array()
        .expect("the Tags")
        .iter()
        .filter_map(|tag| tag["name"].as_str())
        .collect();
    assert_eq!(names, ["control"], "{listed}");
}

// --- The front door (#368) ----------------------------------------------------

/// One answer to a request written out by hand.
struct Raw {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

impl Raw {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(field, _)| field.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    fn envelope(&self) -> Value {
        serde_json::from_str(&self.body)
            .unwrap_or_else(|_| panic!("not a JSON answer ({}): {}", self.status, self.body))
    }
}

/// Send a request written out whole, `head` without its blank line, and read
/// the answer. For what `post_with_headers` cannot send: a `Host` of the
/// test's choosing, no `Content-Type`, and a body shorter than it declares.
fn send_raw(app: &support::TestApp, head: &str, body: &[u8]) -> Raw {
    use std::io::Write;

    let mut stream = std::net::TcpStream::connect(app.addr).expect("connect");
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(10)))
        .expect("a read timeout");
    // One write, so a body the answer leaves unread is already in the
    // server's hands when it closes, rather than arriving after and turning
    // the close into a reset that loses the answer.
    let mut request = format!("{head}\r\nConnection: close\r\n\r\n").into_bytes();
    request.extend_from_slice(body);
    stream.write_all(&request).expect("write the request");
    read_raw(stream)
}

fn read_raw(mut stream: std::net::TcpStream) -> Raw {
    use std::io::Read;

    let mut raw = Vec::new();
    let _ = stream.read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw).into_owned();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((text.as_str(), ""));
    let status = head
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .unwrap_or(0);
    let headers = head
        .lines()
        .skip(1)
        .filter_map(|line| line.split_once(": "))
        .map(|(field, value)| (field.to_string(), value.to_string()))
        .collect();
    Raw {
        status,
        headers,
        body: body.to_string(),
    }
}

/// A Tag named `name` exists, for asking whether an Operation ran.
fn tag_exists(app: &support::TestApp, key: &str, name: &str) -> bool {
    let (_, listed) = app.post_op("list_tags", Some(key), "{}");
    listed["result"]["tags"]
        .as_array()
        .expect("the Tags")
        .iter()
        .any(|tag| tag["name"] == name)
}

fn create_tag_body(name: &str) -> String {
    json!({ "language": "en", "name": name }).to_string()
}

/// A request with no Credential carries 64 KB at most, refused on what it
/// declares before a byte of the body is read. A member's keeps the 40 MB a
/// camera-original photograph needs.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_strangers_body_is_small_and_a_members_is_not() {
    let app = support::spawn_app();
    let (_, key) = operator(&app);
    let host = app.addr.to_string();

    // Nothing of the body is sent: the answer comes from what was declared.
    for path in ["/api/op/instance_status", "/auth/login", "/api/photographs"] {
        let refused = send_raw(
            &app,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n\
                 Content-Length: 41943040"
            ),
            b"",
        );
        assert_eq!(refused.status, 413, "{path}: {}", refused.body);
        assert_eq!(refused.envelope()["error"]["kind"], "bad_request", "{path}");
    }

    // Just under the cap is read and answered as ever.
    let padded = json!({ "name": "x".repeat(60 * 1024), "password": "p", "session_name": "s" });
    let (status, refused) = app.post_auth("/auth/login", &padded.to_string());
    assert_ne!(status, 413, "{refused}");

    // A member's megabyte reaches the Operation, whose own answer comes back:
    // it knows no such Cookbook. Asked of the member's own, it would take the
    // name and fold its case three times over, a second's work in a test
    // build and past the client's wait on a busy machine (#943).
    let padded = json!({
        "language": "en",
        "name": "x".repeat(1024 * 1024),
        "cookbook_id": "c_nobodys",
    });
    let (status, answered) = app.post_op("create_tag", Some(&key), &padded.to_string());
    assert_eq!(status, 404, "{answered}");
    assert_eq!(answered["error"]["kind"], "not_found", "{answered}");

    // The MCP door holds a stranger to the same.
    let refused = send_raw(
        &app,
        &format!(
            "POST /mcp HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n\
             Content-Length: 1048576"
        ),
        b"",
    );
    assert_eq!(refused.status, 413, "{}", refused.body);
    assert_eq!(refused.envelope()["error"]["code"], json!(-32600));

    // A member's body past the door's own limit was never parsed, so it keeps
    // its status, said in JSON-RPC rather than as a parse error (#534).
    let past_the_limit = vec![b'a'; 2 * 1024 * 1024 + 1024];
    let refused = send_raw(
        &app,
        &format!(
            "POST /mcp HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n\
             Authorization: Bearer {key}\r\nContent-Length: {}",
            past_the_limit.len()
        ),
        &past_the_limit,
    );
    assert_eq!(refused.status, 413, "{}", refused.body);
    assert_eq!(refused.envelope()["error"]["code"], json!(-32600));
    assert_eq!(refused.envelope()["jsonrpc"], json!("2.0"));
}

/// A Secret that names nobody is answered at once, whatever body it declares,
/// and a browser's dead Session cookie is taken back with the answer (#91).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_secret_naming_nobody_is_answered_before_its_body() {
    let app = support::spawn_app();
    operator(&app);
    let host = app.addr.to_string();
    let nobody = "0".repeat(64);

    let refused = send_raw(
        &app,
        &format!(
            "POST /api/op/list_kitchens HTTP/1.1\r\nHost: {host}\r\n\
             Content-Type: application/json\r\nAuthorization: Bearer {nobody}\r\n\
             Content-Length: 41943040"
        ),
        b"",
    );
    assert_eq!(refused.status, 401, "{}", refused.body);
    assert_eq!(refused.header("set-cookie"), None);

    let refused = send_raw(
        &app,
        &format!(
            "POST /api/op/instance_status HTTP/1.1\r\nHost: {host}\r\n\
             Content-Type: application/json\r\nCookie: __Host-kamosu_session={nobody}\r\n\
             Content-Length: 41943040"
        ),
        b"",
    );
    assert_eq!(refused.status, 401, "{}", refused.body);
    let expired = refused.header("set-cookie").expect("the cookie taken back");
    assert!(
        expired.starts_with("__Host-kamosu_session=;") && expired.contains("Max-Age=0"),
        "{expired}"
    );
}

/// The limits, shortened so the test does not wait out a running instance's.
fn short_limits(in_flight: usize) -> kamosu::admission::Limits {
    kamosu::admission::Limits {
        header: std::time::Duration::from_secs(1),
        stranger_body: std::time::Duration::from_secs(1),
        request: std::time::Duration::from_secs(2),
        in_flight,
        strangers: in_flight,
    }
}

/// A slow sender is let go: one that never finishes its headers, a stranger
/// whose body is slow, and a member whose body is slower still.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_slow_sender_is_let_go() {
    use std::io::Write;
    use std::time::{Duration, Instant};

    let app = support::spawn_app_held_to(short_limits(256));
    let (_, key) = operator(&app);
    let host = app.addr.to_string();

    // Headers begun and never finished: the connection is closed.
    let mut stream = std::net::TcpStream::connect(app.addr).expect("connect");
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    stream
        .write_all(format!("POST /api/op/instance_status HTTP/1.1\r\nHost: {host}\r\n").as_bytes())
        .unwrap();
    let started = Instant::now();
    let closed = read_raw(stream);
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "held for {:?}",
        started.elapsed()
    );
    assert_ne!(closed.status, 200, "{}", closed.body);

    // A stranger's body that stops partway is let go after its deadline.
    let started = Instant::now();
    let refused = send_raw(
        &app,
        &format!(
            "POST /api/op/instance_status HTTP/1.1\r\nHost: {host}\r\n\
             Content-Type: application/json\r\nContent-Length: 100"
        ),
        b"{\"a\":",
    );
    assert_eq!(refused.status, 408, "{}", refused.body);
    assert!(started.elapsed() < Duration::from_secs(5));

    // So is a member's, after the whole request's.
    let started = Instant::now();
    let refused = send_raw(
        &app,
        &format!(
            "POST /api/op/list_kitchens HTTP/1.1\r\nHost: {host}\r\n\
             Content-Type: application/json\r\nAuthorization: Bearer {key}\r\n\
             Content-Length: 100"
        ),
        b"{\"a\":",
    );
    assert_eq!(refused.status, 408, "{}", refused.body);
    assert!(started.elapsed() >= Duration::from_secs(2));
    assert!(started.elapsed() < Duration::from_secs(6));
}

/// Past the cap on requests at once, Kamosu answers busy at once, and answers
/// again as soon as a request ends.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn past_the_cap_on_requests_kamosu_answers_busy() {
    use std::io::Write;
    use std::time::Duration;

    let app = support::spawn_app_held_to(short_limits(1));
    let (_, key) = operator(&app);
    let host = app.addr.to_string();

    // One request holds the one place, its body still to come.
    let mut holding = std::net::TcpStream::connect(app.addr).expect("connect");
    holding
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    holding
        .write_all(
            format!(
                "POST /api/op/list_kitchens HTTP/1.1\r\nHost: {host}\r\n\
                 Content-Type: application/json\r\nAuthorization: Bearer {key}\r\n\
                 Content-Length: 100\r\nConnection: close\r\n\r\n{{"
            )
            .as_bytes(),
        )
        .unwrap();
    std::thread::sleep(Duration::from_millis(300));

    let busy = send_raw(&app, &format!("GET / HTTP/1.1\r\nHost: {host}"), b"");
    assert_eq!(busy.status, 503, "{}", busy.body);
    assert_eq!(busy.envelope()["error"]["kind"], "busy");
    assert_eq!(busy.header("retry-after"), Some("1"));
    assert!(
        busy.header("content-security-policy").is_some(),
        "a busy answer carries the safety headers too"
    );

    // The held request is let go at its deadline, and the place with it.
    let let_go = read_raw(holding);
    assert_eq!(let_go.status, 408, "{}", let_go.body);
    let answered = send_raw(&app, &format!("GET / HTTP/1.1\r\nHost: {host}"), b"");
    assert_eq!(answered.status, 200, "{}", answered.body);
}

/// An Operation's input is JSON sent as JSON. A body with no `Content-Type`,
/// which a page on another site can send, is refused rather than run with an
/// empty input.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_operation_sent_without_a_json_content_type_does_not_run() {
    let app = support::spawn_app();
    let (_, key) = operator(&app);
    let host = app.addr.to_string();

    for (what, content_type) in [
        ("no Content-Type", ""),
        ("text/plain", "\r\nContent-Type: text/plain"),
    ] {
        let body = create_tag_body("untyped");
        let refused = send_raw(
            &app,
            &format!(
                "POST /api/op/create_tag HTTP/1.1\r\nHost: {host}\r\n\
                 Authorization: Bearer {key}\r\nContent-Length: {}{content_type}",
                body.len()
            ),
            body.as_bytes(),
        );
        assert_eq!(refused.status, 415, "{what}: {}", refused.body);
        assert_eq!(refused.envelope()["ok"], false, "{what}");
    }
    assert!(!tag_exists(&app, &key, "untyped"));

    // A stranger's Operation that takes no input is refused alike.
    let refused = send_raw(
        &app,
        &format!("POST /api/op/instance_status HTTP/1.1\r\nHost: {host}\r\nContent-Length: 0"),
        b"",
    );
    assert_eq!(refused.status, 415, "{}", refused.body);
}

/// A page on another address is refused, even one holding the Session cookie
/// as a sibling subdomain's page does. A page of the instance's own, and a
/// caller that sends no `Origin` at all, are answered.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_request_from_another_sites_page_is_refused() {
    let app = support::spawn_app();
    let (_, key) = operator(&app);
    let host = app.addr.to_string();
    let send = |path: &str, host: &str, origin: Option<&str>, body: &str| {
        let origin = origin
            .map(|o| format!("\r\nOrigin: {o}"))
            .unwrap_or_default();
        send_raw(
            &app,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n\
                 Authorization: Bearer {key}\r\nContent-Length: {}{origin}",
                body.len()
            ),
            body.as_bytes(),
        )
    };

    for origin in [
        "https://photos.kamosu.example",
        "null",
        "http://127.0.0.1:1",
    ] {
        let refused = send(
            "/api/op/create_tag",
            &host,
            Some(origin),
            &create_tag_body("foreign"),
        );
        assert_eq!(refused.status, 403, "{origin}: {}", refused.body);
        for path in ["/auth/login", "/api/photographs", "/api/uploads"] {
            let refused = send(path, &host, Some(origin), "{}");
            assert_eq!(
                refused.status, 403,
                "{path} from {origin}: {}",
                refused.body
            );
        }
    }
    assert!(!tag_exists(&app, &key, "foreign"));

    let ours = send(
        "/api/op/create_tag",
        &host,
        Some(&format!("http://{host}")),
        &create_tag_body("ours"),
    );
    assert_eq!(ours.status, 200, "{}", ours.body);
    let no_page = send("/api/op/create_tag", &host, None, &create_tag_body("agent"));
    assert_eq!(no_page.status, 200, "{}", no_page.body);

    // Behind a proxy that writes a Host of its own, the public address is
    // the instance's own.
    a_shared_recipe(&app, &key);
    let proxied = send(
        "/api/op/create_tag",
        "127.0.0.1:5266",
        Some("https://kamosu.example"),
        &create_tag_body("proxied"),
    );
    assert_eq!(proxied.status, 200, "{}", proxied.body);
}

/// The headers #368 added. HSTS only on an answer sent to an `https://` public
/// address, the one way Kamosu can know a request came over HTTPS.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn strict_transport_security_is_sent_only_to_the_https_public_address() {
    let app = support::spawn_app();
    let (_, key) = operator(&app);
    let get = |host: &str| send_raw(&app, &format!("GET / HTTP/1.1\r\nHost: {host}"), b"");

    // No public address yet: nothing says the request came over HTTPS.
    assert_eq!(
        get("kamosu.example").header("strict-transport-security"),
        None
    );

    a_shared_recipe(&app, &key);
    assert_eq!(
        get("kamosu.example").header("strict-transport-security"),
        Some("max-age=31536000")
    );
    assert_eq!(
        get(&app.addr.to_string()).header("strict-transport-security"),
        None,
        "a request to the instance's own port came over plain HTTP"
    );
}

/// Strangers sending slowly fill only the places kept for strangers. The next
/// stranger is answered busy, and a member, a page and an agent are answered
/// as ever.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn slow_strangers_hold_up_only_other_strangers() {
    use std::io::Write;
    use std::time::Duration;

    let app = support::spawn_app_held_to(short_limits(1));
    let (_, key) = operator(&app);
    let host = app.addr.to_string();

    // A stranger's sign-in, its body still to come, holds the one stranger's
    // place.
    let mut holding = std::net::TcpStream::connect(app.addr).expect("connect");
    holding
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    holding
        .write_all(
            format!(
                "POST /auth/login HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n\
                 Content-Length: 100\r\nConnection: close\r\n\r\n{{"
            )
            .as_bytes(),
        )
        .unwrap();
    std::thread::sleep(Duration::from_millis(300));

    let next_stranger = send_raw(
        &app,
        &format!(
            "POST /api/op/instance_status HTTP/1.1\r\nHost: {host}\r\n\
             Content-Type: application/json\r\nContent-Length: 2"
        ),
        b"{}",
    );
    assert_eq!(next_stranger.status, 503, "{}", next_stranger.body);

    let (status, member) = app.post_op("list_kitchens", Some(&key), "{}");
    assert_eq!(status, 200, "{member}");
    let page = send_raw(&app, &format!("GET / HTTP/1.1\r\nHost: {host}"), b"");
    assert_eq!(page.status, 200, "{}", page.body);

    let let_go = read_raw(holding);
    assert_eq!(let_go.status, 408, "{}", let_go.body);
}

// --- What somebody made ends with their place here (#858) --------------------

/// Somebody invited by the Operator and signed in at the web door: their
/// Session's Secret. `kitchen_id` is one the Invite brings them into.
fn joined_by_invite(
    app: &support::TestApp,
    operator: &str,
    name: &str,
    kitchen_id: Option<&str>,
) -> String {
    let input = match kitchen_id {
        Some(kitchen_id) => json!({ "kitchen_id": kitchen_id }),
        None => json!({}),
    };
    let invite = done(app, operator, "mint_invite", input);
    redeemed(app, &invite, name)
}

/// The Session an Invite's newcomer signs in with.
fn redeemed(app: &support::TestApp, invite: &Value, name: &str) -> String {
    let joined = link_used(app, &invite["link"], name);
    assert_eq!(joined.status, 200, "{}", joined.text());
    support::session_cookie_secret(&joined)
}

/// What an Operation answers, which has to be done.
fn done(app: &support::TestApp, secret: &str, operation: &str, input: Value) -> Value {
    let (status, answered) = app.post_op(operation, Some(secret), &input.to_string());
    assert_eq!(status, 200, "{operation}: {answered}");
    answered["result"].clone()
}

/// The Operator's Session, which some Operations ask for.
fn operators_session(app: &support::TestApp) -> String {
    operator(app);
    let signed_in = app.post_auth_response(
        "/auth/login",
        &login_as_the_operator("a password only its person knows"),
    );
    assert_eq!(signed_in.status, 200, "{}", signed_in.text());
    support::session_cookie_secret(&signed_in)
}

/// How many Kitchens a Person cooks in.
fn kitchens_of(app: &support::TestApp, secret: &str) -> usize {
    done(app, secret, "list_kitchens", json!({}))["kitchens"]
        .as_array()
        .expect("their Kitchens")
        .len()
}

/// The rows of the Operators' Security Record for one event, newest first.
fn recorded(app: &support::TestApp, operator: &str, event: &str) -> Vec<Value> {
    done(app, operator, "list_instance_security_record", json!({}))["events"]
        .as_array()
        .expect("the record")
        .iter()
        .filter(|row| row["event"] == event)
        .cloned()
        .collect()
}

/// **Only an Operator gives the instance its address**, whichever Operation
/// carries it: recovery links, Invites and passkeys are built on it. A cook's
/// is refused and stored nowhere, an Operator's ordinary Access Key's too.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_an_operator_gives_the_instance_its_address_by_sharing() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let mum = joined_by_invite(&app, &session, "Mum", None);
    let ordinary = done(
        &app,
        &session,
        "mint_access_key",
        json!({ "name": "an agent" }),
    );
    let ordinary = ordinary["secret"].as_str().expect("a Secret").to_string();
    let recipe_of = |secret: &str| {
        done(&app, secret, "create_recipe", json!({ "title": "Tarte" }))["branch_id"].clone()
    };
    let (hers, his) = (recipe_of(&mum), recipe_of(&session));

    for (secret, branch_id) in [(&mum, &hers), (&ordinary, &his)] {
        for input in [
            json!({ "branch_id": branch_id, "public_address": "https://elsewhere.example" }),
            json!({ "branch_id": branch_id, "public_address": "no address at all" }),
            json!({ "branch_id": branch_id }),
        ] {
            let (status, refused) = app.post_op("share_recipe", Some(secret), &input.to_string());
            assert_eq!(status, 400, "{refused}");
            assert_eq!(refused["error"]["reason"], json!("ask_an_operator"));
        }
    }
    let address =
        || done(&app, &session, "get_public_address", json!({}))["public_address"].clone();
    assert_eq!(address(), Value::Null);
    assert!(recorded(&app, &session, "public_address_changed").is_empty());

    done(
        &app,
        &session,
        "share_recipe",
        json!({ "branch_id": his, "public_address": "https://kamosu.example" }),
    );
    assert_eq!(address(), json!("https://kamosu.example"));
    let rows = recorded(&app, &session, "public_address_changed");
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["by"], json!("Stéphane"));
    assert_eq!(
        rows[0]["detail"]["address"],
        json!("https://kamosu.example")
    );

    // Once there is one, anybody shares, and an address they send is ignored.
    let shared = done(
        &app,
        &mum,
        "share_recipe",
        json!({ "branch_id": hers, "public_address": "https://elsewhere.example" }),
    );
    assert!(
        shared["url"]
            .as_str()
            .is_some_and(|url| url.starts_with("https://kamosu.example/s/")),
        "{shared}"
    );
    assert_eq!(address(), json!("https://kamosu.example"));
    assert_eq!(recorded(&app, &session, "public_address_changed").len(), 1);
}

/// **A Kitchen Invite ends with its maker's place in the Kitchen**, removed,
/// gone of their own accord, disabled or deleted. Theirs into another Kitchen
/// and everybody else's stay.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_kitchen_invite_ends_when_its_maker_leaves() {
    for how in ["removed", "left", "disabled", "deleted"] {
        let app = support::spawn_app();
        let session = operators_session(&app);
        let family = done(
            &app,
            &session,
            "create_kitchen",
            json!({ "name": "Family" }),
        )["id"]
            .as_str()
            .expect("a Kitchen")
            .to_string();
        let mum = joined_by_invite(&app, &session, "Mum", Some(&family));
        let newcomer = joined_by_invite(&app, &session, "Nadia", None);
        let friends =
            done(&app, &mum, "create_kitchen", json!({ "name": "Friends" }))["id"].clone();
        let invite = |secret: &str, kitchen: &Value| {
            done(
                &app,
                secret,
                "invite_to_kitchen",
                json!({ "kitchen_id": kitchen }),
            )["secret"]
                .clone()
        };
        let hers = invite(&mum, &json!(family));
        let elsewhere = invite(&mum, &friends);
        let his = invite(&session, &json!(family));

        let mum_id = done(&app, &mum, "get_person", json!({}))["person_id"].clone();
        let leaves = json!({ "kitchen_id": family, "person_id": mum_id });
        match how {
            "removed" => {
                // Looking at what leaving would cost ends nothing.
                done(&app, &session, "preview_leaving_kitchen", leaves.clone());
                let read = json!({ "secret": hers });
                done(&app, &newcomer, "read_kitchen_invite", read);
                done(&app, &session, "remove_kitchen_member", leaves)
            }
            "left" => done(&app, &mum, "remove_kitchen_member", leaves),
            "disabled" => done(&app, &session, "disable_account", json!({ "name": "Mum" })),
            _ => done(&app, &session, "delete_account", json!({ "name": "Mum" })),
        };

        let opens = |who: &str, secret: &Value| {
            let input = json!({ "secret": secret }).to_string();
            app.post_op("accept_kitchen_invite", Some(who), &input).0
        };
        if matches!(how, "removed" | "left") {
            assert_eq!(opens(&mum, &hers), 401, "{how}: she walks back in");
            assert_eq!(opens(&newcomer, &elsewhere), 200, "{how}");
        } else {
            assert_eq!(opens(&newcomer, &elsewhere), 401, "{how}");
        }
        assert_eq!(opens(&newcomer, &hers), 401, "{how}");
        assert_eq!(opens(&newcomer, &his), 200, "{how}");
    }
}

/// A new Cookbook Invite of this Person's, as opening it takes it.
fn cookbook_invite(app: &support::TestApp, secret: &str) -> Value {
    json!({ "secret": done(app, secret, "invite_to_cookbook", json!({}))["secret"] })
}

/// Neither reading a Cookbook Invite nor accepting it does anything.
fn cookbook_invite_refused(app: &support::TestApp, who: &str, invite: &Value, case: &str) {
    for opening in ["read_cookbook_invite", "accept_cookbook_invite"] {
        let (status, answered) = app.post_op(opening, Some(who), &invite.to_string());
        assert_eq!(status, 401, "{case}, {opening}: {answered}");
    }
}

/// **A Cookbook Invite ends with its maker's account** (#912), disabled or
/// deleted, and enabling it brings none back. A Co-author's own into the same
/// Cookbook stays.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cookbook_invite_ends_with_its_makers_account() {
    for operation in ["disable_account", "delete_account"] {
        let app = support::spawn_app();
        let session = operators_session(&app);
        let marie = joined_by_invite(&app, &session, "Marie", None);
        let paul = joined_by_invite(&app, &session, "Paul", None);
        let tom = joined_by_invite(&app, &session, "Tom", None);
        done(
            &app,
            &paul,
            "accept_cookbook_invite",
            cookbook_invite(&app, &marie),
        );
        let (hers, his) = (cookbook_invite(&app, &marie), cookbook_invite(&app, &paul));
        done(&app, &tom, "read_cookbook_invite", hers.clone());
        let let_in = app.core.authenticate(Some(&marie)).expect("Marie");

        done(&app, &session, operation, json!({ "name": "Marie" }));

        // A call of hers let in just before makes no new one.
        assert!(app.core.invite_to_cookbook(&let_in).is_err(), "{operation}");
        cookbook_invite_refused(&app, &tom, &hers, operation);
        if operation == "disable_account" {
            done(&app, &session, "enable_account", json!({ "name": "Marie" }));
            cookbook_invite_refused(&app, &tom, &hers, "enabled again");
        }
        done(&app, &tom, "read_cookbook_invite", his.clone());
        done(&app, &tom, "accept_cookbook_invite", his);
    }
}

/// **A join already accepted outlives its sender's account, and its Invite
/// does not open again** (#912). A join called off reopens its Invite, and
/// one whose maker's account ended meanwhile stays ended: whether a Co-author
/// says no, or the account's end calls the join off itself.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_join_called_off_reopens_no_invite_of_an_ended_account() {
    for operation in ["disable_account", "delete_account"] {
        for maker_writes_alone in [false, true] {
            let case = format!("{operation}, writing alone: {maker_writes_alone}");
            let app = support::spawn_app();
            let session = operators_session(&app);
            let marie = joined_by_invite(&app, &session, "Marie", None);
            let paul = joined_by_invite(&app, &session, "Paul", None);
            let tom = joined_by_invite(&app, &session, "Tom", None);
            // Paul is who the join waits for, on Marie's side or on Tom's.
            let writes_with_paul = if maker_writes_alone { &tom } else { &marie };
            let shared = cookbook_invite(&app, writes_with_paul);
            done(&app, &paul, "accept_cookbook_invite", shared);
            let hers = cookbook_invite(&app, &marie);
            done(&app, &tom, "accept_cookbook_invite", hers.clone());
            let joins = || done(&app, &paul, "get_cookbook", json!({}))["joins"].clone();
            assert_eq!(joins().as_array().map(Vec::len), Some(1), "{case}");

            done(&app, &session, operation, json!({ "name": "Marie" }));

            if !maker_writes_alone {
                let read = done(&app, &tom, "read_cookbook_invite", hers.clone());
                assert_eq!(read["waiting"], json!(true), "{case}: {read}");
                let no = json!({ "join_id": joins()[0]["join_id"], "yes": false });
                done(&app, &paul, "answer_cookbook_join", no);
            }
            assert_eq!(joins(), json!([]), "{case}");
            if operation == "disable_account" {
                done(&app, &session, "enable_account", json!({ "name": "Marie" }));
            }
            cookbook_invite_refused(&app, &tom, &hers, &case);
        }
    }
}

/// **An Invite that makes an account fills a Kitchen only while its maker
/// cooks there.** The account is made all the same. Once its maker's account
/// ends, the Invite makes none (#897).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_account_invite_joins_a_kitchen_only_while_its_maker_is_in_it() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let marie = joined_by_invite(&app, &session, "Marie", None);
    let raise = json!({ "name": "Marie", "is_operator": true });
    done(&app, &session, "set_operator", raise);
    let marie_id = done(&app, &marie, "get_person", json!({}))["person_id"].clone();

    let family = done(&app, &marie, "create_kitchen", json!({ "name": "Family" }))["id"].clone();
    let into_family = || done(&app, &marie, "mint_invite", json!({ "kitchen_id": family }));
    let while_there = into_family();
    let after_leaving = into_family();

    let tom = redeemed(&app, &while_there, "Tom");
    assert_eq!(kitchens_of(&app, &tom), 1);

    let leaves = json!({ "kitchen_id": family, "person_id": marie_id });
    done(&app, &marie, "remove_kitchen_member", leaves);
    assert_eq!(kitchens_of(&app, &redeemed(&app, &after_leaving, "Léa")), 0);
}

/// **A Runner Key ends with its maker's place**, stood down, disabled or
/// deleted, and every Operator's record names it. The Job it held waits
/// again, and another Operator's key works on.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_runner_key_ends_when_its_maker_does() {
    for (operation, input) in [
        (
            "set_operator",
            json!({ "name": "Marie", "is_operator": false }),
        ),
        ("disable_account", json!({ "name": "Marie" })),
        ("delete_account", json!({ "name": "Marie" })),
    ] {
        let app = support::spawn_app();
        let session = operators_session(&app);
        let marie = joined_by_invite(&app, &session, "Marie", None);
        let raise = json!({ "name": "Marie", "is_operator": true });
        done(&app, &session, "set_operator", raise);
        let key = |secret: &str, name: &str| {
            done(&app, secret, "mint_runner_key", json!({ "name": name }))["secret"]
                .as_str()
                .expect("a Secret")
                .to_string()
        };
        let hers = key(&marie, "Marie's Runner");
        let his = key(&session, "the kitchen's Runner");
        // From before Kamosu kept who makes one, so it may be hers (#378).
        let unrecorded = app
            .core
            .mint_runner_key(None, "from before")
            .expect("a Runner Key")
            .secret;
        let job = done(
            &app,
            &session,
            "import_by_agent",
            json!({ "text": "Fig tart\n4 figs" }),
        )["job_id"]
            .clone();
        let asks = |secret: &str| {
            let version = json!({ "runner_version": env!("CARGO_PKG_VERSION"), "ask": "one" });
            app.post_op("ask_for_work", Some(secret), &version.to_string())
        };
        let (status, work) = asks(&hers);
        assert_eq!(status, 200, "{work}");
        assert_eq!(work["result"]["job"]["job_id"], job, "{work}");

        done(&app, &session, operation, input);

        assert_eq!(asks(&hers).0, 401, "{operation}");
        assert_eq!(asks(&unrecorded).0, 401, "{operation}");
        let (status, work) = asks(&his);
        assert_eq!(status, 200, "{work}");
        assert_eq!(work["result"]["job"]["job_id"], job, "{operation}: {work}");
        let rows = recorded(&app, &session, "runner_key_revoked");
        let mut names: Vec<&str> = rows
            .iter()
            .filter_map(|row| row["detail"]["runner_key"].as_str())
            .collect();
        names.sort_unstable();
        assert_eq!(names, ["Marie's Runner", "from before"], "{operation}");
        assert!(
            rows.iter().all(|row| row["by"] == "Stéphane"),
            "{operation}: {rows:?}"
        );
    }
}

/// The link of an Invite this Operator makes.
fn invite_made_by(app: &support::TestApp, secret: &str, is_operator: bool) -> Value {
    let input = json!({ "is_operator": is_operator });
    done(app, secret, "mint_invite", input)["link"].clone()
}

/// The recovery link this Operator makes for `name`.
fn recovery_made_by(app: &support::TestApp, secret: &str, name: &str) -> Value {
    done(app, secret, "mint_recovery_link", json!({ "name": name }))["link"].clone()
}

/// An Invite's or a recovery link used. `name` is what an Invite's newcomer
/// calls themself.
fn link_used(app: &support::TestApp, link: &Value, name: &str) -> kamosu::http_min::Response {
    let mut body = json!({
        "link": link,
        "password": "a password only its person knows",
        "session_name": "a browser",
    });
    let is_invite = link.as_str().expect("a link").starts_with("/invite/");
    if is_invite {
        body["name"] = json!(name);
    }
    let route = if is_invite {
        "/auth/invite"
    } else {
        "/auth/recover"
    };
    app.post_auth_response(route, &body.to_string())
}

/// **The Invites and recovery links an Operator made end with their place**
/// (#897), stood down, disabled or deleted, so none of them brings anybody
/// back as an Operator. Every Operator's record names each, and another
/// Operator's links, and one nobody is recorded as making, stay.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_links_an_operator_made_end_when_they_do() {
    for (operation, input) in [
        (
            "set_operator",
            json!({ "name": "Marie", "is_operator": false }),
        ),
        ("disable_account", json!({ "name": "Marie" })),
        ("delete_account", json!({ "name": "Marie" })),
    ] {
        let app = support::spawn_app();
        let session = operators_session(&app);
        let marie = joined_by_invite(&app, &session, "Marie", None);
        let raise = json!({ "name": "Marie", "is_operator": true });
        done(&app, &session, "set_operator", raise);
        for name in ["Tom", "Nadia", "Olga"] {
            joined_by_invite(&app, &session, name, None);
        }

        // One of hers is spent already, which leaves nothing to end.
        assert_eq!(
            link_used(&app, &invite_made_by(&app, &marie, false), "Zoé").status,
            200
        );
        let hers = [
            invite_made_by(&app, &marie, false),
            invite_made_by(&app, &marie, true),
            recovery_made_by(&app, &marie, "Tom"),
            recovery_made_by(&app, &marie, "Marie"),
        ];
        let his = [
            invite_made_by(&app, &session, true),
            recovery_made_by(&app, &session, "Nadia"),
        ];
        let unrecorded = [
            json!(app.core.mint_invite(false).expect("an Invite")),
            json!(
                app.core
                    .mint_recovery_link(None, "Olga")
                    .expect("a recovery link")
            ),
        ];

        let let_in = app.core.authenticate(Some(&marie)).expect("Marie");

        done(&app, &session, operation, input);

        // A call of hers let in just before finds her an Operator no longer.
        assert!(
            app.core.mint_invite_with_id(&let_in, None, true).is_err(),
            "{operation}"
        );
        assert!(
            app.core.mint_recovery_link(Some(&let_in), "Tom").is_err(),
            "{operation}"
        );

        for link in &hers {
            assert_eq!(
                link_used(&app, link, "Marie again").status,
                401,
                "{operation}: {link}"
            );
        }
        let listed = done(&app, &session, "list_account_links", json!({}));
        assert_eq!(
            listed["links"].as_array().map(Vec::len),
            Some(4),
            "{operation}: {listed}"
        );
        for (link, name) in his.iter().chain(&unrecorded).zip(["Léa", "", "Inès", ""]) {
            assert_eq!(
                link_used(&app, link, name).status,
                200,
                "{operation}: {link}"
            );
        }

        let invites = recorded(&app, &session, "invite_revoked");
        let mut makes_operator: Vec<&Value> = invites
            .iter()
            .map(|row| &row["detail"]["operator"])
            .collect();
        makes_operator.sort_by_key(|made| made.as_bool());
        assert_eq!(makes_operator, [&json!(false), &json!(true)], "{operation}");
        let recoveries = recorded(&app, &session, "recovery_link_revoked");
        let mut whose: Vec<&str> = recoveries
            .iter()
            .filter_map(|row| row["about"].as_str())
            .collect();
        whose.sort_unstable();
        assert_eq!(whose, ["Marie", "Tom"], "{operation}: {recoveries:?}");
        assert!(
            invites
                .iter()
                .chain(&recoveries)
                .all(|row| row["by"] == "Stéphane"),
            "{operation}: {invites:?} {recoveries:?}"
        );
    }
}

/// **Recovering an Operator's account ends the Invites and recovery links it
/// made** (#913), which whoever held the old password could come back through.
/// Every Operator's record names each, as ended by the recovered Person
/// through the Session the link opened, and another Operator's links stay.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_links_an_operator_made_end_when_their_account_is_recovered() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let marie = joined_by_invite(&app, &session, "Marie", None);
    let raise = json!({ "name": "Marie", "is_operator": true });
    done(&app, &session, "set_operator", raise);
    for name in ["Tom", "Nadia"] {
        joined_by_invite(&app, &session, name, None);
    }
    let hers = [
        invite_made_by(&app, &marie, false),
        invite_made_by(&app, &marie, true),
        recovery_made_by(&app, &marie, "Tom"),
    ];
    let his = [
        invite_made_by(&app, &session, true),
        recovery_made_by(&app, &session, "Nadia"),
    ];

    let let_in = app.core.authenticate(Some(&marie)).expect("Marie");

    // Her own link, made by herself: spent, so no row says it was revoked.
    let own = recovery_made_by(&app, &marie, "Marie");
    let recovered = link_used(&app, &own, "");
    assert_eq!(recovered.status, 200, "{}", recovered.text());

    // A call let in on the old Session just before makes nothing just after,
    // though she is still an Operator.
    let core = &app.core;
    assert!(core.mint_invite_with_id(&let_in, None, true).is_err());
    assert!(core.mint_recovery_link(Some(&let_in), "Marie").is_err());
    assert!(core.mint_runner_key(Some(&let_in), "a Runner").is_err());
    let anew = support::session_cookie_secret(&recovered);
    done(&app, &anew, "mint_runner_key", json!({ "name": "hers" }));

    for link in &hers {
        assert_eq!(link_used(&app, link, "Marie again").status, 401, "{link}");
    }
    for link in &his {
        assert_eq!(link_used(&app, link, "Léa").status, 200, "{link}");
    }

    let invites = recorded(&app, &session, "invite_revoked");
    let mut makes_operator: Vec<Option<bool>> = invites
        .iter()
        .map(|row| row["detail"]["operator"].as_bool())
        .collect();
    makes_operator.sort_unstable();
    assert_eq!(makes_operator, [Some(false), Some(true)], "{invites:?}");
    let recoveries = recorded(&app, &session, "recovery_link_revoked");
    assert_eq!(recoveries.len(), 1, "{recoveries:?}");
    assert_eq!(recoveries[0]["about"], "Tom", "{recoveries:?}");
    for row in invites.iter().chain(&recoveries) {
        assert_eq!(row["by"], "Marie", "{row}");
        assert_eq!(row["credential"]["kind"], "session", "{row}");
        assert_eq!(row["credential"]["name"], "a browser", "{row}");
    }
}

/// **Recovering an account ends the Kitchen Invites and Cookbook Invites it
/// made** (#919), which whoever held the old password could still join by. The
/// other member's and the Co-author's stay.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_invites_a_person_made_end_when_their_account_is_recovered() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let marie = joined_by_invite(&app, &session, "Marie", None);
    let paul = joined_by_invite(&app, &session, "Paul", None);
    let tom = joined_by_invite(&app, &session, "Tom", None);
    let shared = cookbook_invite(&app, &marie);
    done(&app, &paul, "accept_cookbook_invite", shared);
    let kitchen = done(&app, &marie, "create_kitchen", json!({ "name": "Family" }))["id"].clone();
    let kitchen_invite = |secret: &str| {
        let input = json!({ "kitchen_id": kitchen });
        json!({ "secret": done(&app, secret, "invite_to_kitchen", input)["secret"] })
    };
    done(&app, &paul, "accept_kitchen_invite", kitchen_invite(&marie));
    let (her_kitchens, her_cookbooks) = (kitchen_invite(&marie), cookbook_invite(&app, &marie));
    let (his_kitchens, his_cookbooks) = (kitchen_invite(&paul), cookbook_invite(&app, &paul));
    done(&app, &tom, "read_kitchen_invite", her_kitchens.clone());
    done(&app, &tom, "read_cookbook_invite", her_cookbooks.clone());

    let link = recovery_made_by(&app, &session, "Marie");
    assert_eq!(link_used(&app, &link, "").status, 200);

    for opening in ["read_kitchen_invite", "accept_kitchen_invite"] {
        let (status, answered) = app.post_op(opening, Some(&tom), &her_kitchens.to_string());
        assert_eq!(status, 401, "{opening}: {answered}");
    }
    cookbook_invite_refused(&app, &tom, &her_cookbooks, "recovered");
    done(&app, &tom, "accept_kitchen_invite", his_kitchens);
    done(&app, &tom, "accept_cookbook_invite", his_cookbooks);
}

/// **A call let in on a Session or a key a recovery ended since makes nothing
/// that gives access** (#919): no key, no Invite, no Calendar Link, no Share
/// Link, no Operator, and no new password over the one just chosen. Nor does
/// it bring them into anybody's Kitchen or Cookbook. The Session the recovery
/// opened does each.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nothing_that_gives_access_is_made_on_a_session_a_recovery_ended() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let marie = joined_by_invite(&app, &session, "Marie", None);
    let raise = json!({ "name": "Marie", "is_operator": true });
    done(&app, &session, "set_operator", raise);
    let address = json!({ "public_address": "https://kamosu.example" });
    done(&app, &session, "set_public_address", address);
    let kitchen = done(&app, &marie, "create_kitchen", json!({ "name": "Family" }))["id"].clone();
    let kitchen = kitchen.as_str().expect("a Kitchen");
    let soup = done(
        &app,
        &marie,
        "create_recipe",
        json!({ "title": "Soup", "steps": [{ "kind": "step", "text": "Simmer." }] }),
    );
    let soup = soup["branch_id"].as_str().expect("a recipe");
    // Agents she trusts with everything, so each refusal is for the key ending.
    let key = json!({ "name": "agent", "operator": true });
    let key = done(&app, &marie, "mint_access_key", key)["secret"].clone();

    // Tom's Invites, a join of Paul's that waits on her, and an account she
    // could enable.
    let tom = joined_by_invite(&app, &session, "Tom", None);
    let toms = done(&app, &tom, "create_kitchen", json!({ "name": "Tom's" }))["id"].clone();
    let toms = json!({ "kitchen_id": toms });
    let to_kitchen = done(&app, &tom, "invite_to_kitchen", toms)["secret"].clone();
    let to_kitchen = to_kitchen.as_str().expect("a Secret");
    let to_cookbook = cookbook_invite(&app, &tom)["secret"].clone();
    let to_cookbook = to_cookbook.as_str().expect("a Secret");
    let lea = joined_by_invite(&app, &session, "Léa", None);
    let paul = joined_by_invite(&app, &session, "Paul", None);
    done(
        &app,
        &lea,
        "accept_cookbook_invite",
        cookbook_invite(&app, &marie),
    );
    done(
        &app,
        &paul,
        "accept_cookbook_invite",
        cookbook_invite(&app, &lea),
    );
    let join = done(&app, &marie, "get_cookbook", json!({}))["joins"][0]["join_id"].clone();
    let join = join.as_str().expect("a join waiting on Marie");
    joined_by_invite(&app, &session, "Nadia", None);
    done(
        &app,
        &session,
        "disable_account",
        json!({ "name": "Nadia" }),
    );
    joined_by_invite(&app, &session, "Zoé", None);
    let lea_id = done(&app, &lea, "get_person", json!({}))["person_id"].clone();
    let lea_id = lea_id.as_str().expect("Léa");

    let core = &app.core;
    let on_session = core.authenticate(Some(&marie)).expect("Marie");
    let on_key = core.authenticate(key.as_str()).expect("Marie's agent");

    let link = recovery_made_by(&app, &session, "Marie");
    let recovered = link_used(&app, &link, "");
    assert_eq!(recovered.status, 200, "{}", recovered.text());
    let chosen = "a password only its person knows";
    let anew = support::session_cookie_secret(&recovered);
    let anew = core.authenticate(Some(&anew)).expect("Marie again");

    use kamosu::core::{Caller, KeyKind, OpError};
    type Making<'a> = Box<dyn Fn(&Caller) -> Result<(), OpError> + 'a>;
    let a_key = |by: &Caller, kind| core.mint_own_key(by, "a key", kind).map(drop);
    let makings: [(&str, Making); 16] = [
        (
            "an Access Key",
            Box::new(|by| a_key(by, KeyKind::Ordinary { read_only: true })),
        ),
        (
            "an Operator key",
            Box::new(|by| a_key(by, KeyKind::Operator { read_only: false })),
        ),
        (
            "an Add-only key",
            Box::new(|by| {
                a_key(
                    by,
                    KeyKind::AddOnly {
                        everything_to_agent: false,
                    },
                )
            }),
        ),
        (
            "a Kitchen Invite",
            Box::new(|by| core.invite_to_kitchen(by, kitchen).map(drop)),
        ),
        (
            "a Cookbook Invite",
            Box::new(|by| core.invite_to_cookbook(by).map(drop)),
        ),
        (
            "a Calendar Link",
            Box::new(|by| core.make_calendar_link(by).map(drop)),
        ),
        (
            "a Share Link",
            Box::new(|by| core.share_recipe(by, soup, None).map(drop)),
        ),
        (
            "a password",
            Box::new(|by| {
                core.change_password(by, chosen, "the old holder's own one", false, false)
                    .map(drop)
            }),
        ),
        (
            "an Operator",
            Box::new(|by| core.set_operator(by, "Tom", true).map(drop)),
        ),
        (
            "an account enabled",
            Box::new(|by| core.enable_account(by, "Nadia")),
        ),
        (
            "a Kitchen joined",
            Box::new(|by| core.accept_kitchen_invite(by, to_kitchen).map(drop)),
        ),
        (
            "a join answered",
            Box::new(|by| core.answer_cookbook_join(by, join, true).map(drop)),
        ),
        (
            "a Co-author removed",
            Box::new(|by| core.remove_cookbook_author(by, lea_id).map(drop)),
        ),
        (
            "a Cookbook left",
            Box::new(|by| core.leave_cookbook(by).map(drop)),
        ),
        (
            "an account ended",
            Box::new(|by| core.end_account(by, "Zoé", false)),
        ),
        (
            "a Cookbook joined",
            Box::new(|by| core.accept_cookbook_invite(by, to_cookbook).map(drop)),
        ),
    ];
    for (what, making) in &makings {
        for (ended, by) in [("Session", &on_session), ("key", &on_key)] {
            let refused = making(by).expect_err(what);
            assert_eq!(
                refused.kind,
                kamosu::core::ErrorKind::Unauthorized,
                "{what} on an ended {ended}: {refused}"
            );
        }
    }
    for (what, making) in &makings {
        if let Err(refused) = making(&anew) {
            panic!("{what} on the new Session: {refused}");
        }
    }
}

/// **No Runner Key is made for somebody no longer an Operator** (#913): a
/// call let in just before its maker is stood down, disabled or deleted finds
/// them an Operator no longer, and leaves no key behind.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_runner_key_asked_for_just_before_its_maker_ends_is_refused() {
    for (operation, input) in [
        (
            "set_operator",
            json!({ "name": "Marie", "is_operator": false }),
        ),
        ("disable_account", json!({ "name": "Marie" })),
        ("delete_account", json!({ "name": "Marie" })),
    ] {
        let app = support::spawn_app();
        let session = operators_session(&app);
        let marie = joined_by_invite(&app, &session, "Marie", None);
        let raise = json!({ "name": "Marie", "is_operator": true });
        done(&app, &session, "set_operator", raise);
        let let_in = app.core.authenticate(Some(&marie)).expect("Marie");

        done(&app, &session, operation, input);

        let asked = app.core.mint_runner_key(Some(&let_in), "Marie's Runner");
        assert!(asked.is_err(), "{operation}");
        let keys = done(&app, &session, "list_runner_keys", json!({}));
        assert_eq!(keys["runner_keys"], json!([]), "{operation}: {keys}");
        let minted = recorded(&app, &session, "runner_key_minted");
        assert!(minted.is_empty(), "{operation}: {minted:?}");
    }
}

/// **A Share Link outlives its maker's place in the Kitchen, on purpose**
/// (ADR 0026, as amended by #858): the recipe has one link whoever made it,
/// and whoever writes the recipe reads who made it and ends it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_share_link_stays_when_its_maker_goes_and_the_writer_ends_it() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let family = done(
        &app,
        &session,
        "create_kitchen",
        json!({ "name": "Family" }),
    )["id"]
        .clone();
    let mum = joined_by_invite(&app, &session, "Mum", family.as_str());
    let mum_id = done(&app, &mum, "get_person", json!({}))["person_id"].clone();
    let recipe = done(&app, &session, "create_recipe", json!({ "title": "Tarte" }));
    let named = json!({ "branch_id": recipe["branch_id"] });
    done(
        &app,
        &session,
        "set_public_address",
        json!({ "public_address": "https://kamosu.example" }),
    );
    let link = done(&app, &mum, "share_recipe", named.clone())["url"].clone();
    // He shares it too, and is handed the link she made.
    assert_eq!(
        done(&app, &session, "share_recipe", named.clone())["url"],
        link
    );
    let path = link
        .as_str()
        .and_then(|url| url.strip_prefix("https://kamosu.example"))
        .expect("a link")
        .to_string();

    done(
        &app,
        &session,
        "remove_kitchen_member",
        json!({ "kitchen_id": family, "person_id": mum_id }),
    );
    assert_eq!(app.get(&format!("{path}/bundle")).0, 200);
    let seen = done(&app, &session, "get_share_link", named.clone());
    assert_eq!(seen["shared_by"], json!("Mum"), "{seen}");
    // She no longer sees the recipe, so its link is nothing of hers.
    let (status, _) = app.post_op("get_share_link", Some(&mum), &named.to_string());
    assert_eq!(status, 404);
    done(&app, &session, "end_share_link", named);
    assert_eq!(app.get(&format!("{path}/bundle")).0, 404);
}

/// **An Access Key takes the agent's Jobs it asked for with it**, waiting or
/// held, and nobody else's. The agent holding one writes nothing more.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn revoking_an_access_key_cancels_the_agents_jobs_it_asked_for() {
    let app = support::spawn_app();
    let session = operators_session(&app);
    let runner = done(
        &app,
        &session,
        "mint_runner_key",
        json!({ "name": "a Runner" }),
    );
    let key = done(
        &app,
        &session,
        "mint_access_key",
        json!({ "name": "agent" }),
    );
    let asked_with = |secret: &str, text: &str| {
        done(&app, secret, "import_by_agent", json!({ "text": text }))["job_id"].clone()
    };
    let keys = key["secret"].as_str().expect("a Secret");
    let held = asked_with(keys, "Lemon tart\n200 g flour");
    let work = done(
        &app,
        runner["secret"].as_str().expect("a Secret"),
        "ask_for_work",
        json!({ "runner_version": env!("CARGO_PKG_VERSION"), "ask": "one" }),
    );
    assert_eq!(work["job"]["job_id"], held, "{work}");
    let waiting = asked_with(keys, "Plum cake\n3 eggs");
    let the_cooks = asked_with(&session, "Fig tart\n4 figs");

    done(
        &app,
        &session,
        "revoke_access_key",
        json!({ "access_key_id": key["id"] }),
    );
    let state =
        |job: &Value| done(&app, &session, "get_job", json!({ "job_id": job }))["status"].clone();
    assert_eq!(state(&held), json!("cancelled"));
    assert_eq!(state(&waiting), json!("cancelled"));
    assert_eq!(state(&the_cooks), json!("queued"));
    let (status, refused) = app.post_op(
        "create_recipe",
        work["job"]["job_key"].as_str(),
        &json!({ "title": "Lemon tart" }).to_string(),
    );
    assert_eq!(status, 401, "{refused}");
}

// --- What a link and a failed Job remember (#859) ----------------------------

/// **A Related Recipe names nothing to a reader who could never see it.**
/// Camille relates the tart she writes with Lucía to a stew only she sees,
/// through Mum's Kitchen. Lucía is not told there is one, in either
/// Operation's answer or in the Cookbook she leaves with. Whoever could see a
/// recipe when it was related keeps its name once it is gone, and somebody who
/// came later does not.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_related_recipes_title_is_kept_from_whoever_could_never_see_it() {
    const STEW: &str = "Mum's secret Sunday stew";
    const CRUST: &str = "Shortcrust";
    let app = support::spawn_app();
    let camille = a_household(&app, "Camille");
    let lucia = a_household(&app, "Lucía");
    let mum = a_household(&app, "Mum");
    let invite = done(&app, &camille.key, "invite_to_cookbook", json!({}));
    done(
        &app,
        &lucia.key,
        "accept_cookbook_invite",
        json!({ "secret": invite["secret"] }),
    );
    joins(&app, &mum, &camille);
    let stew = a_recipe(&app, &mum, STEW);
    let tart = a_recipe(&app, &camille, "Tarte Tatin");
    let crust = a_recipe(&app, &camille, CRUST);
    // Each link a reader is shown: its title, and whether it opens.
    let shown = |answer: &Value| -> Vec<(String, bool)> {
        answer["related_recipes"]
            .as_array()
            .unwrap_or_else(|| panic!("the links: {answer}"))
            .iter()
            .map(|link| {
                (
                    link["title"].as_str().expect("a title").to_string(),
                    link["branch_id"].is_string(),
                )
            })
            .collect()
    };
    let link = |title: &str, opens: bool| (title.to_string(), opens);
    let relate = |who: &Household, far: &str| {
        shown(&done(
            &app,
            &who.key,
            "set_related_recipe",
            json!({ "branch_id": tart, "related_branch_id": far, "related": true }),
        ))
    };

    assert_eq!(relate(&camille, &stew), [link(STEW, true)]);
    assert_eq!(relate(&lucia, &crust), [link(CRUST, true)]);
    let read = |who: &Household| shown(&read_recipe(&app, &who.key, &tart));
    assert_eq!(read(&lucia), [link(CRUST, true)]);
    assert_eq!(read(&camille), [link(STEW, true), link(CRUST, true)]);

    // Both recipes go: the stew from Camille's sight, the crust for good.
    let camille_id = done(&app, &camille.key, "get_person", json!({}))["person_id"].clone();
    done(
        &app,
        &camille.key,
        "remove_kitchen_member",
        json!({ "kitchen_id": mum.kitchen, "person_id": camille_id }),
    );
    done(
        &app,
        &camille.key,
        "delete_recipe",
        json!({ "branch_id": crust }),
    );
    assert_eq!(read(&camille), [link(STEW, false), link(CRUST, false)]);
    assert_eq!(read(&lucia), [link(CRUST, false)]);
    let nadia = a_household(&app, "Nadia");
    joins(&app, &camille, &nadia);
    assert_eq!(read(&nadia), []);

    // Her own Cookbook, once she leaves the one they wrote together.
    done(&app, &lucia.key, "leave_cookbook", json!({}));
    let shelf = done(
        &app,
        &lucia.key,
        "search_recipes",
        json!({ "query": "Tarte" }),
    );
    let hers = shelf["recipes"][0]["branch_id"]
        .as_str()
        .unwrap_or_else(|| panic!("her tart: {shelf}"));
    assert_ne!(hers, tart);
    assert_eq!(
        shown(&read_recipe(&app, &lucia.key, hers)),
        [link(CRUST, false)],
        "what she leaves with"
    );
}

/// **Nor another version's title.** Olga keeps a Copy of Mum's stew from
/// before Mum gave hers the name Camille's link remembers. The link opens
/// Olga's own, and once she deletes that, it does not tell her Mum's name.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_related_recipe_never_shows_the_title_of_a_version_its_reader_never_saw() {
    let app = support::spawn_app();
    let camille = a_household(&app, "Camille");
    let mum = a_household(&app, "Mum");
    let olga = a_household(&app, "Olga");
    joins(&app, &mum, &camille);
    joins(&app, &mum, &olga);
    joins(&app, &camille, &olga);
    let stew = a_recipe(&app, &mum, "Stew");
    let tart = a_recipe(&app, &camille, "Tarte Tatin");
    let hers = done(
        &app,
        &olga.key,
        "edit_recipe",
        json!({ "branch_id": stew, "note": "More thyme." }),
    )["branch_id"]
        .clone();
    assert_ne!(hers, json!(stew), "a Copy of her own");
    let olga_id = done(&app, &olga.key, "get_person", json!({}))["person_id"].clone();
    done(
        &app,
        &olga.key,
        "remove_kitchen_member",
        json!({ "kitchen_id": mum.kitchen, "person_id": olga_id }),
    );
    done(
        &app,
        &mum.key,
        "edit_recipe",
        json!({ "branch_id": stew, "title": "Mum's secret Sunday stew" }),
    );
    done(
        &app,
        &camille.key,
        "set_related_recipe",
        json!({ "branch_id": tart, "related_branch_id": stew, "related": true }),
    );
    let read = || read_recipe(&app, &olga.key, &tart)["related_recipes"].clone();
    assert_eq!(read()[0]["branch_id"], hers);
    assert_eq!(read()[0]["title"], json!("Stew"));
    done(
        &app,
        &olga.key,
        "delete_recipe",
        json!({ "branch_id": hers }),
    );
    assert_eq!(read(), json!([]));
}

/// **Asking a failed Job again acts as an Operator only for one who may.** An
/// Operator had an agent's recipe land in Marie's Cookbook, and it failed.
/// Their ordinary Access Key (#369) does not send it there again; their
/// Operator key does. A Job for their own Cookbook the ordinary key asks again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_operators_ordinary_key_asks_no_job_again_as_the_operator() {
    let app = support::spawn_app();
    let (operator_id, operator_key) = operator(&app);
    let ordinary = app
        .core
        .mint_access_key(&operator_id, "an ordinary agent", false)
        .expect("an Access Key")
        .secret;
    let marie = a_household(&app, "Marie");
    let recipe = a_recipe(&app, &marie, "Gratin");
    let cookbook = read_recipe(&app, &marie.key, &recipe)["cookbook"]["id"].clone();
    let runner = app
        .core
        .mint_runner_key(None, "a Runner")
        .expect("a Runner Key")
        .secret;
    let work = |ask: &str| {
        let version = json!({ "runner_version": env!("CARGO_PKG_VERSION"), "ask": ask });
        done(&app, &runner, "ask_for_work", version)["job"].clone()
    };
    let is_handed_and_fails = |ask: &str, job_id: &Value| {
        assert_eq!(&work(ask)["job_id"], job_id);
        done(
            &app,
            &runner,
            "report_on_job",
            json!({ "job_id": job_id, "outcome": "could_not_be_read", "reason": "Blurred." }),
        );
    };
    let fails = |ask: &str, input: Value| -> Value {
        let job_id = done(&app, &operator_key, "import_by_agent", input)["job_id"].clone();
        is_handed_and_fails(ask, &job_id);
        job_id
    };
    let for_marie = fails(
        "one",
        json!({ "as_operator": true, "text": "Tian\n2 tomatoes", "cookbook_id": cookbook }),
    );
    let for_themselves = fails("two", json!({ "text": "Fig tart\n4 figs" }));

    let (status, refused) = app.post_op(
        "read_job_again",
        Some(&ordinary),
        &json!({ "job_id": for_marie }).to_string(),
    );
    assert_eq!(status, 404, "{refused}");
    assert_eq!(
        work("three"),
        Value::Null,
        "an agent was asked all the same"
    );

    let own = done(
        &app,
        &ordinary,
        "read_job_again",
        json!({ "job_id": for_themselves }),
    );
    is_handed_and_fails("four", &own["job_id"]);
    let theirs = done(
        &app,
        &operator_key,
        "read_job_again",
        json!({ "job_id": for_marie }),
    );
    assert_eq!(work("five")["job_id"], theirs["job_id"]);
}

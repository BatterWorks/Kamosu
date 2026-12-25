//! The parity check: walks the Catalogue and asserts both Doors materialise every
//! Operation. This is ADR 0001's guarantee made visible in one place — hand-writing
//! a route, or dropping an Operation from a Door's walk, breaks the build.

mod support;

use kamosu::catalogue;
use serde_json::{Value, json};

/// Per-request capability declaration for the long-running-task extension, so
/// Job Operations answer CreateTaskResult rather than a bare `{ job_id }`.
fn tasks_capability() -> Value {
    // The identifiers are fixed by the extension spec; MCP_TASKS_EXTENSION
    // carries the same string.
    assert_eq!(kamosu::MCP_TASKS_EXTENSION, "io.modelcontextprotocol/tasks");
    json!({
        "_meta": {
            "io.modelcontextprotocol/clientCapabilities": {
                "extensions": {
                    "io.modelcontextprotocol/tasks": {},
                },
            },
        },
    })
}

/// Arguments that satisfy each Operation's declared input. Most take `{}`;
/// the ones needing more say so here, and their expectation changes with them.
fn arguments_for(name: &str) -> Value {
    match name {
        // A Job id that names nothing is the honest probe for routing.
        "get_job" | "cancel_job" => json!({ "job_id": "parity-no-such-job" }),
        "set_reading_preferences" => json!({ "reading_language": "en", "reading_measures": "us" }),
        "rename_person" => json!({ "name": "Parity" }),
        "revoke_session" => json!({ "session_id": "s_parity" }),
        "rename_session" => json!({ "session_id": "s_parity", "name": "Parity" }),
        "mint_access_key" => json!({ "name": "parity key" }),
        "revoke_access_key" => json!({ "access_key_id": "ak_parity" }),
        "mint_runner_key" => json!({ "name": "parity Runner" }),
        "revoke_runner_key" => json!({ "runner_key_id": "rk_parity" }),
        "ask_for_work" => {
            json!({ "runner_version": env!("CARGO_PKG_VERSION"), "ask": "the one ask" })
        }
        "renew_hold" => json!({ "job_id": "parity-no-such-job" }),
        "report_on_job" => json!({ "job_id": "parity-no-such-job", "outcome": "completed" }),
        "create_kitchen" => json!({ "name": "Parity Kitchen" }),
        "rename_kitchen" => json!({ "kitchen_id": "k_parity", "name": "Parity Kitchen" }),
        "set_kitchen_nickname" => json!({ "kitchen_id": "k_parity", "nickname": "Parity" }),
        "invite_to_kitchen" => json!({ "kitchen_id": "k_parity" }),
        "accept_kitchen_invite" | "read_kitchen_invite" => {
            json!({ "secret": "parity-no-such-invite" })
        }
        "cancel_kitchen_invite" => json!({ "invite_id": "ki_parity" }),
        "remove_kitchen_member" => json!({ "kitchen_id": "k_parity", "person_id": "p_parity" }),
        "delete_kitchen" => json!({ "kitchen_id": "k_parity" }),
        "preview_leaving_kitchen" => json!({ "kitchen_id": "k_parity" }),
        "rename_cookbook" => json!({ "name": "Parity" }),
        "cancel_cookbook_invite" => json!({ "invite_id": "ci_parity" }),
        "read_cookbook_invite" | "accept_cookbook_invite" => {
            json!({ "secret": "parity-no-such-invite" })
        }
        "answer_cookbook_join" => json!({ "join_id": "cj_parity", "yes": true }),
        "remove_cookbook_author" => json!({ "person_id": "p_parity" }),
        "start_variation" => json!({ "branch_id": "b_parity", "name": "Parity" }),
        "put_back_version" => json!({ "branch_id": "b_parity", "version_id": "v_parity" }),
        "keep_version_as_copy" => json!({ "branch_id": "b_parity", "version_id": "v_parity" }),
        "rename_branch" => json!({ "branch_id": "b_parity", "name": "Parity" }),
        "disable_account" | "enable_account" | "delete_account" | "mint_recovery_link" => {
            json!({ "name": "Parity" })
        }
        "revoke_account_link" => json!({ "id": "al_parity" }),
        "set_operator" => json!({ "name": "Parity", "is_operator": true }),
        "create_recipe" => json!({ "title": "Parity Recipe" }),
        "save_recipe_version" => json!({ "branch_id": "b_parity", "title": "Parity Recipe" }),
        "edit_recipe" => json!({ "branch_id": "b_parity", "title": "Parity Recipe" }),
        "read_pasted_recipe" => json!({ "text": "Parity Recipe\n\n1 tsp salt\nStir it in." }),
        "read_recipe_pdf" => json!({ "upload_id": "u_parity" }),
        "import_by_agent" => json!({ "text": "Parity Recipe\n\n1 tsp salt\nStir it in." }),
        "start_translation" => {
            json!({ "branch_id": "b_parity", "language": "fr", "title": "Recette Parité" })
        }
        "set_recipe_language" => json!({ "branch_id": "b_parity", "language": "fr" }),
        "rename_version" => json!({ "branch_id": "b_parity", "sequence": 1, "name": "Parity" }),
        "get_recipe" | "delete_recipe" => json!({ "branch_id": "b_parity" }),
        "read_recipe_again" | "can_read_recipe_again" => json!({ "branch_id": "b_parity" }),
        "read_job_again" => json!({ "job_id": "j_parity" }),
        "export_bundle" | "make_sheet" => json!({ "branch_id": "b_parity" }),
        "import_bundle" => json!({ "data": "" }),
        "import_crouton" | "import_from_another_app" => json!({ "upload_id": "u_parity" }),
        "forget_import" => json!({ "import_id": "i_parity" }),
        "set_reading" => json!({ "branch_id": "b_parity", "line_index": 0 }),
        "set_step_uses" => json!({ "branch_id": "b_parity", "step_index": 0, "uses": [] }),
        "get_food" => json!({ "food_id": "f_parity" }),
        "set_food_names" => json!({ "food_id": "f_parity", "language": "en", "names": ["parity"] }),
        "set_food_cup_weight" => json!({ "food_id": "f_parity", "cup_weight_grams": 100 }),
        "create_tag" => json!({ "language": "en", "name": "parity" }),
        "list_tags" => json!({}),
        "rename_tag" => json!({ "tag_id": "t_parity", "language": "en", "name": "parity" }),
        "delete_tag" => json!({ "tag_id": "t_parity" }),
        "merge_tags" => {
            json!({ "keep_tag_id": "t_parity_keep", "merge_tag_id": "t_parity_merge" })
        }
        "set_recipe_tag" => {
            json!({ "branch_id": "b_parity", "tag_id": "t_parity", "carried": true })
        }
        "set_related_recipe" => {
            json!({ "branch_id": "b_parity", "related_branch_id": "b_related_parity", "related": true })
        }
        "share_recipe" | "end_share_link" | "get_share_link" => {
            json!({ "branch_id": "b_parity" })
        }
        "set_public_address" => json!({ "public_address": "https://parity.example" }),
        // A token nobody minted is the honest probe: the Operation is Public,
        // so what it must demonstrate is that it routes and refuses on the
        // token alone rather than on a Credential.
        "read_shared_recipe" => json!({ "token": "parity-no-such-token" }),
        // Public too, and a Job: asking is accepted on the token alone, and it
        // is the Job that then finds the token opens nothing.
        "make_shared_sheet" => json!({ "token": "parity-no-such-token" }),
        _ => json!({}),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_web_door_materialises_every_operation_in_the_catalogue() {
    let app = support::spawn_app();

    for op in catalogue::OPERATIONS.iter() {
        let (body_text, expected_status) = match op.name {
            "get_job" | "cancel_job" => (r#"{"job_id":"parity-no-such-job"}"#, 404),
            // Person-only Operations answer the stranger with a refusal.
            "list_jobs"
            | "list_sessions"
            | "set_reading_preferences"
            | "get_reading_preferences"
            | "get_person"
            | "rename_person"
            | "revoke_session"
            | "rename_session"
            | "mint_access_key"
            | "list_access_keys"
            | "get_agent_choice"
            | "set_agent_choice"
            | "set_key_agent_choice"
            | "add_this"
            | "revoke_access_key"
            | "mint_runner_key"
            | "list_runner_keys"
            | "revoke_runner_key"
            | "runner_status"
            | "list_replays"
            | "get_house_notes"
            | "list_security_record"
            | "list_instance_security_record"
            | "set_house_notes"
            | "create_kitchen"
            | "list_kitchens"
            | "rename_kitchen"
            | "set_kitchen_nickname"
            | "invite_to_kitchen"
            | "accept_kitchen_invite"
            | "read_kitchen_invite"
            | "cancel_kitchen_invite"
            | "remove_kitchen_member"
            | "delete_kitchen"
            | "preview_leaving_kitchen"
            | "get_cookbook"
            | "rename_cookbook"
            | "invite_to_cookbook"
            | "cancel_cookbook_invite"
            | "read_cookbook_invite"
            | "accept_cookbook_invite"
            | "answer_cookbook_join"
            | "leave_cookbook"
            | "remove_cookbook_author"
            | "start_variation"
            | "put_back_version"
            | "keep_version_as_copy"
            | "rename_branch"
            | "mint_invite"
            | "list_accounts"
            | "list_cookbooks"
            | "set_operator"
            | "disable_account"
            | "enable_account"
            | "delete_account"
            | "mint_recovery_link"
            | "list_account_links"
            | "revoke_account_link"
            | "sweep_photographs"
            | "take_backup"
            | "list_backups"
            | "resume_backups"
            | "create_recipe"
            | "save_recipe_version"
            | "edit_recipe"
            | "read_pasted_recipe"
            | "read_recipe_pdf"
            | "import_by_agent"
            | "start_translation"
            | "set_recipe_language"
            | "import"
            | "import_web_link"
            | "preview_shared_recipe"
            | "import_bundle"
            | "import_crouton"
            | "import_from_another_app"
            | "list_imports"
            | "list_agent_jobs"
            | "forget_import"
            | "rename_version"
            | "search_recipes"
            | "home_shelves"
            | "note_recipe_opened"
            | "get_recipe"
            | "get_recipe_job"
            | "read_recipe_again"
            | "can_read_recipe_again"
            | "read_job_again"
            | "export_bundle"
            | "make_sheet"
            | "get_thread"
            | "branch_point"
            | "divergence"
            | "changed_since"
            | "set_reading"
            | "set_step_uses"
            | "read_ingredient_lines"
            | "reread_ingredient_lines"
            | "create_tag"
            | "list_tags"
            | "rename_tag"
            | "delete_tag"
            | "merge_tags"
            | "set_recipe_tag"
            | "set_related_recipe"
            | "upload_photograph"
            | "list_foods"
            | "get_food"
            | "set_food_names"
            | "set_food_cup_weight"
            | "list_merge_suggestions"
            | "preview_food_merge"
            | "merge_food"
            | "delete_food"
            | "start_attempt"
            | "advance_attempt"
            | "finish_attempt"
            | "edit_attempt"
            | "delete_attempt"
            | "delete_recipe"
            | "list_attempts"
            | "get_current_attempt"
            | "promote_attempt_photograph"
            | "set_as_cooked"
            | "promote_as_cooked"
            | "decline_promotion"
            | "meaning_search_status"
            | "accept_meaning_search_terms"
            | "decline_meaning_search"
            | "download_meaning_model"
            | "build_meaning_index"
            | "turn_off_meaning_search"
            | "share_recipe"
            | "end_share_link"
            | "get_share_link"
            | "get_public_address"
            | "set_public_address"
            | "get_shopping_list"
            | "shopping_basis"
            | "add_to_shopping_list"
            | "remove_from_shopping_list"
            | "set_shopping_yield"
            | "shopping_list_as_text"
            | "empty_shopping_list"
            | "add_loose_item"
            | "list_passkeys"
            | "rename_passkey"
            | "remove_passkey"
            | "start_adding_passkey"
            | "finish_adding_passkey"
            | "change_password"
            | "remove_loose_item"
            | "get_meal_plan"
            | "plan_recipe"
            | "plan_words"
            | "set_planned_words"
            | "move_planned_meal"
            | "set_planned_yield"
            | "remove_planned_meal"
            | "send_to_shopping_list"
            | "make_calendar_link"
            | "get_calendar_link"
            | "end_calendar_link" => ("{}", 401),
            // Public, and answered on the token alone: a token nobody minted
            // is not found, which is the routing this check is after.
            "read_shared_recipe" => (r#"{"token":"parity-no-such-token"}"#, 404),
            "make_shared_sheet" => (r#"{"token":"parity-no-such-token"}"#, 200),
            // The Runner's own: it routes, and refuses whoever holds no Runner Key.
            "ask_for_work" => (r#"{"runner_version":"parity","ask":"parity"}"#, 401),
            "renew_hold" => (r#"{"job_id":"parity"}"#, 401),
            "report_on_job" => (r#"{"job_id":"parity","outcome":"completed"}"#, 401),
            _ => ("{}", 200),
        };
        let (status, body) = app.post_op(op.name, None, body_text);
        assert_eq!(
            status, expected_status,
            "web door does not materialise Operation '{}' ({body})",
            op.name
        );
        if expected_status == 200 {
            assert_eq!(
                body["ok"],
                json!(true),
                "Operation '{}' failed at the web door",
                op.name
            );
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_mcp_door_materialises_every_operation_in_the_catalogue() {
    let app = support::spawn_app();

    let (_, listing) = app.post_mcp(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#, None);
    let tools = listing["result"]["tools"].as_array().expect("tools list");

    let mut served: Vec<&str> = tools
        .iter()
        .map(|t| t["name"].as_str().expect("tool name"))
        .collect();
    served.sort_unstable();

    // The Runner's own Operations are listed to a Runner Key and to nobody
    // else (ADR 0048), so a caller with no Credential is listed the rest.
    let mut expected = listed_to_a_person();
    expected.sort_unstable();

    assert_eq!(
        served, expected,
        "the MCP door's tool list is not exactly the Catalogue, less the Runner's own Operations"
    );

    // And each one answers when called, the Runner's own included: unlisted is
    // not unrouted. Job Operations answer a CreateTaskResult, which is followed
    // through tasks/get to its end before being called good.
    for name in catalogue::OPERATIONS.iter().map(|op| op.name) {
        let arguments = arguments_for(name);
        let payload = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": name,
                "arguments": arguments,
                "_meta": tasks_capability()["_meta"],
            },
        });
        let (status, body) = app.post_mcp(&payload.to_string(), None);
        assert_eq!(status, 200, "tool '{name}' did not answer");
        assert_eq!(
            body["error"],
            serde_json::Value::Null,
            "tool '{name}' errored at the MCP door"
        );
        let result = &body["result"];
        if result["resultType"] == "task" {
            // A Sheet asked for with a token nobody minted is accepted, and then
            // fails on the token — that failure is the routing being proved.
            let ends = if name == "make_shared_sheet" {
                "failed"
            } else {
                "completed"
            };
            follow_task(&app, name, result["taskId"].clone(), ends);
        } else if matches!(
            name,
            "get_job"
                | "list_jobs"
                | "list_sessions"
                | "cancel_job"
                | "set_reading_preferences"
                | "get_reading_preferences"
                | "get_person"
                | "rename_person"
                | "revoke_session"
                | "rename_session"
                | "mint_access_key"
                | "list_access_keys"
                | "get_agent_choice"
                | "set_agent_choice"
                | "set_key_agent_choice"
                | "add_this"
                | "revoke_access_key"
                | "mint_runner_key"
                | "list_runner_keys"
                | "revoke_runner_key"
                | "runner_status"
                | "list_replays"
                | "get_house_notes"
                | "list_security_record"
                | "list_instance_security_record"
                | "set_house_notes"
                | "ask_for_work"
                | "renew_hold"
                | "report_on_job"
                | "create_kitchen"
                | "list_kitchens"
                | "rename_kitchen"
                | "set_kitchen_nickname"
                | "invite_to_kitchen"
                | "accept_kitchen_invite"
                | "read_kitchen_invite"
                | "cancel_kitchen_invite"
                | "remove_kitchen_member"
                | "delete_kitchen"
                | "preview_leaving_kitchen"
                | "get_cookbook"
                | "rename_cookbook"
                | "invite_to_cookbook"
                | "cancel_cookbook_invite"
                | "read_cookbook_invite"
                | "accept_cookbook_invite"
                | "answer_cookbook_join"
                | "leave_cookbook"
                | "remove_cookbook_author"
                | "start_variation"
                | "put_back_version"
                | "keep_version_as_copy"
                | "rename_branch"
                | "mint_invite"
                | "list_accounts"
                | "list_cookbooks"
                | "set_operator"
                | "disable_account"
                | "enable_account"
                | "delete_account"
                | "mint_recovery_link"
                | "list_account_links"
                | "revoke_account_link"
                | "sweep_photographs"
                | "take_backup"
                | "list_backups"
                | "resume_backups"
                | "create_recipe"
                | "save_recipe_version"
                | "edit_recipe"
                | "read_pasted_recipe"
                | "read_recipe_pdf"
                | "import_by_agent"
                | "start_translation"
                | "set_recipe_language"
                | "import"
                | "import_web_link"
                | "preview_shared_recipe"
                | "import_bundle"
                | "import_crouton"
                | "import_from_another_app"
                | "list_imports"
                | "list_agent_jobs"
                | "forget_import"
                | "rename_version"
                | "search_recipes"
                | "home_shelves"
                | "note_recipe_opened"
                | "get_recipe"
                | "get_recipe_job"
                | "read_recipe_again"
                | "can_read_recipe_again"
                | "read_job_again"
                | "export_bundle"
                | "make_sheet"
                | "get_thread"
                | "branch_point"
                | "divergence"
                | "changed_since"
                | "set_reading"
                | "set_step_uses"
                | "read_ingredient_lines"
                | "reread_ingredient_lines"
                | "create_tag"
                | "list_tags"
                | "rename_tag"
                | "delete_tag"
                | "merge_tags"
                | "set_recipe_tag"
                | "set_related_recipe"
                | "upload_photograph"
                | "list_foods"
                | "get_food"
                | "set_food_names"
                | "set_food_cup_weight"
                | "list_merge_suggestions"
                | "preview_food_merge"
                | "merge_food"
                | "delete_food"
                | "start_attempt"
                | "advance_attempt"
                | "finish_attempt"
                | "edit_attempt"
                | "delete_attempt"
                | "delete_recipe"
                | "list_attempts"
                | "get_current_attempt"
                | "promote_attempt_photograph"
                | "set_as_cooked"
                | "promote_as_cooked"
                | "decline_promotion"
                | "meaning_search_status"
                | "accept_meaning_search_terms"
                | "decline_meaning_search"
                | "download_meaning_model"
                | "build_meaning_index"
                | "turn_off_meaning_search"
                | "share_recipe"
                | "end_share_link"
                | "get_share_link"
                | "get_public_address"
                | "set_public_address"
                | "read_shared_recipe"
                | "get_shopping_list"
                | "shopping_basis"
                | "add_to_shopping_list"
                | "remove_from_shopping_list"
                | "set_shopping_yield"
                | "shopping_list_as_text"
                | "empty_shopping_list"
                | "add_loose_item"
                | "list_passkeys"
                | "rename_passkey"
                | "remove_passkey"
                | "start_adding_passkey"
                | "finish_adding_passkey"
                | "change_password"
                | "remove_loose_item"
                | "get_meal_plan"
                | "plan_recipe"
                | "plan_words"
                | "set_planned_words"
                | "move_planned_meal"
                | "set_planned_yield"
                | "remove_planned_meal"
                | "send_to_shopping_list"
                | "make_calendar_link"
                | "get_calendar_link"
                | "end_calendar_link"
        ) {
            // Asked without what they need — a real id or a Credential — they
            // refuse as errors rather than pretending success.
            assert_eq!(
                result["isError"],
                json!(true),
                "'{name}' should refuse this call"
            );
        } else {
            assert_eq!(
                result["isError"],
                json!(false),
                "tool '{name}' reported isError"
            );
        }
    }
}

/// Poll one task to its end and require the end expected — the generic proof
/// that every Job Operation in the Catalogue is readable back through tasks/get.
fn follow_task(app: &support::TestApp, name: &str, task_id: serde_json::Value, ends: &str) {
    for _ in 0..200 {
        let poll = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tasks/get",
            "params": {
                "taskId": task_id,
                "_meta": tasks_capability()["_meta"],
            },
        });
        let (_, body) = app.post_mcp(&poll.to_string(), None);
        let task = &body["result"];
        if task["status"] == "completed"
            || task["status"] == "failed"
            || task["status"] == "cancelled"
        {
            assert_eq!(
                task["status"],
                json!(ends),
                "task for tool '{name}' ended other than {ends}"
            );
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("task for tool '{name}' never reached an end state");
}

/// Every `"description"` written anywhere inside a schema, found by a plain
/// sweep rather than by following the keywords the Door follows, so a meaning
/// the Door's walk misses is still counted here. Only a string counts: a field
/// that happens to be called `description` holds a schema, not a meaning.
fn meanings_in(schema: &Value, out: &mut Vec<String>) {
    match schema {
        Value::Object(map) => {
            for (key, value) in map {
                match (key.as_str(), value) {
                    ("description", Value::String(meaning)) => {
                        if !out.contains(meaning) {
                            out.push(meaning.clone());
                        }
                    }
                    _ => meanings_in(value, out),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|item| meanings_in(item, out)),
        _ => {}
    }
}

/// #187: an agent over MCP is shown a tool's description and inputs, never an
/// `outputSchema`, so what a Catalogue answer field means has to be in the
/// description or it does not arrive at all. Claude Code cuts a description at
/// 2,048 characters, so one that would pass it says how much it left out
/// instead of being cut mid-sentence.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_answer_fields_meaning_reaches_the_mcp_listing() {
    let app = support::spawn_app();
    let (_, listing) = app.post_mcp(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#, None);
    let tools = listing["result"]["tools"].as_array().expect("tools list");

    let mut shortened = Vec::new();
    for tool in tools {
        let name = tool["name"].as_str().expect("tool name");
        let described = tool["description"].as_str().expect("a description");
        assert!(
            described.encode_utf16().count() <= 2048,
            "{name}'s description passes Claude Code's 2,048-character cap: {described}"
        );
        assert!(
            tool.get("outputSchema").is_none(),
            "{name} declares an outputSchema, which a Job's `{{ job_id }}` answer would contradict"
        );

        let op = catalogue::find(name).expect("a listed tool is in the Catalogue");
        let mut meanings = Vec::new();
        meanings_in(&op.output_schema, &mut meanings);
        let missing = meanings
            .iter()
            .filter(|meaning| {
                !described.contains(&format!(": {meaning}\n"))
                    && !described.ends_with(&format!(": {meaning}"))
            })
            .count();
        let left_out = described
            .lines()
            .last()
            .and_then(|line| line.strip_prefix("- "))
            .and_then(|line| {
                line.strip_suffix(" more field meanings are left out for length.")
                    .or_else(|| line.strip_suffix(" more field meaning is left out for length."))
            })
            .map(|count| count.parse::<usize>().expect("a count"));
        assert_eq!(
            left_out.unwrap_or(0),
            missing,
            "{name}: every meaning its answer declares is listed or counted as left out:\n{described}"
        );
        if missing > 0 {
            shortened.push(name);
        }
    }
    // Only the imports' answers are too long to carry whole. What each keeps
    // is its alphabetically first fields, the order the Catalogue holds them in.
    shortened.sort_unstable();
    assert_eq!(
        shortened,
        [
            "import",
            "import_bundle",
            "import_crouton",
            "import_from_another_app",
            "import_web_link"
        ]
    );

    // The pair #177 added for exactly this reader: which recipes tagging will
    // work on, told apart from the search filter of the same name.
    for name in ["home_shelves", "search_recipes"] {
        let described = tools
            .iter()
            .find(|tool| tool["name"] == name)
            .and_then(|tool| tool["description"].as_str())
            .expect("listed");
        assert!(
            described.contains("recipes[].mine: Whether the reader's own Cookbook holds")
                && described.contains("Not the same as the `mine` filter on search_recipes")
                && described.contains("recipes[].writes: Whether an edit by the reader lands"),
            "{name}: {described}"
        );
    }
}

/// The first sentence of a tool's description, found as Hermes finds it
/// (`_short_desc` in its `tools/tool_search_catalog.py`): whitespace runs
/// become one space, and a sentence ends at `.`, `!` or `?` followed by a
/// space or the end of the text, unless the mark closes `e.g.`, `i.e.` or
/// `etc`.
fn first_sentence(description: &str) -> String {
    let text = description.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = text.chars().collect();
    // Whether the mark at `end` closes `word`, which starts at a word boundary.
    let closes = |end: usize, word: &str| {
        let word: Vec<char> = word.chars().collect();
        end >= word.len()
            && chars[end - word.len()..end] == word[..]
            && (end == word.len()
                || !(chars[end - word.len() - 1].is_alphanumeric()
                    || chars[end - word.len() - 1] == '_'))
    };
    for (at, mark) in chars.iter().enumerate() {
        if matches!(mark, '.' | '!' | '?')
            && chars.get(at + 1).is_none_or(|next| next.is_whitespace())
            && !["e.g", "i.e", "etc"].iter().any(|word| closes(at, word))
        {
            return chars[..=at].iter().collect();
        }
    }
    text
}

/// The sentence rule itself, so a fault in it shows here rather than as a
/// tool that seems to fit the listing.
#[test]
fn a_first_sentence_ends_where_hermes_ends_it() {
    assert_eq!(
        first_sentence("Cut, e.g. here. Not this."),
        "Cut, e.g. here."
    );
    assert_eq!(first_sentence("No  end\nat all"), "No end at all");
    assert_eq!(first_sentence("Pay 0.5 now! Later."), "Pay 0.5 now!");
}

/// #190: Hermes lists each tool it has not loaded as its name and the first
/// sentence of its description, cut to 60 characters. A sentence past that
/// ends mid-thought in the one line an agent picks tools from, so none may.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_tools_first_sentence_fits_a_short_listing() {
    let app = support::spawn_app();
    let (_, listing) = app.post_mcp(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#, None);
    let tools = listing["result"]["tools"].as_array().expect("tools list");
    let too_long: Vec<String> = tools
        .iter()
        .filter_map(|tool| {
            let first = first_sentence(tool["description"].as_str().expect("a description"));
            (first.chars().count() > 60).then(|| format!("{}: {first}", tool["name"]))
        })
        .collect();
    assert!(
        too_long.is_empty(),
        "{} first sentences pass 60 characters:\n{}",
        too_long.len(),
        too_long.join("\n")
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_read_only_access_keys_mcp_tool_list_carries_exactly_the_reads() {
    let app = support::spawn_app();
    let person = app.core.create_person("Stéphane").expect("person");
    let read_only_key = app
        .core
        .mint_access_key(&person, "read-only agent", true)
        .unwrap()
        .secret;
    let full_key = app
        .core
        .mint_access_key(&person, "full agent", false)
        .unwrap()
        .secret;

    let (_, listing) = app.post_mcp(
        r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
        Some(&read_only_key),
    );
    let mut served: Vec<&str> = listing["result"]["tools"]
        .as_array()
        .expect("tools list")
        .iter()
        .map(|t| t["name"].as_str().expect("tool name"))
        .collect();
    served.sort_unstable();

    let mut expected_reads: Vec<&str> = catalogue::OPERATIONS
        .iter()
        // Neither key here acts as an Operator, so neither is listed an
        // Operator's Operation either (#534).
        .filter(|op| {
            !op.write
                && !op.session_only
                && op.permission != catalogue::Permission::Runner
                && op.permission != catalogue::Permission::Operator
        })
        .map(|op| op.name)
        .collect();
    expected_reads.sort_unstable();

    assert_eq!(
        served, expected_reads,
        "a read-only Access Key's MCP tool list must be exactly the Catalogue's \
         non-writing Operations an Access Key may call — nothing more, nothing less"
    );

    // A full-power Key's list is every Operation a Person may be listed, writes
    // included, but those no Access Key may call (#347).
    let (_, full_listing) = app.post_mcp(
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
        Some(&full_key),
    );
    let mut full_served: Vec<&str> = full_listing["result"]["tools"]
        .as_array()
        .expect("tools list")
        .iter()
        .map(|t| t["name"].as_str().expect("tool name"))
        .collect();
    full_served.sort_unstable();
    let mut every_operation: Vec<&str> = listed_to_a_person()
        .into_iter()
        .filter(|name| {
            let op = catalogue::find(name).expect("declared");
            !op.session_only && op.permission != catalogue::Permission::Operator
        })
        .collect();
    every_operation.sort_unstable();
    assert_eq!(full_served, every_operation);
}

/// Every Operation but the Runner's own: what the MCP door lists to a caller
/// with no Credential, and to an Operator signed in.
fn listed_to_a_person() -> Vec<&'static str> {
    catalogue::OPERATIONS
        .iter()
        .filter(|op| op.permission != catalogue::Permission::Runner)
        .map(|op| op.name)
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_runner_keys_mcp_tool_list_carries_exactly_the_runners_operations() {
    let app = support::spawn_app();
    let key = app
        .core
        .mint_runner_key(None, "the kitchen's Runner")
        .unwrap();

    let (_, listing) = app.post_mcp(
        r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
        Some(&key.secret),
    );
    let served: Vec<&str> = listing["result"]["tools"]
        .as_array()
        .expect("tools list")
        .iter()
        .map(|t| t["name"].as_str().expect("tool name"))
        .collect();
    // Named here, not read off the Catalogue: the list a Runner Key is shown
    // is the list of what it can do, and it grows by a decision.
    assert_eq!(served, ["ask_for_work", "renew_hold", "report_on_job"]);

    // Being listed against is not being used.
    let keys = app.core.runner_keys().unwrap();
    assert_eq!(keys[0]["last_used_at"], Value::Null, "{}", keys[0]);

    // A revoked Runner Key is nobody again, and is refused the listing as a
    // Secret naming nobody is (#534).
    app.core.revoke_runner_key(None, &key.id).unwrap();
    let listing = r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#;
    let revoked = app.post_mcp(listing, Some(&key.secret));
    assert_eq!(revoked.0, 401, "{}", revoked.1);
    assert_eq!(revoked, app.post_mcp(listing, Some(&"f".repeat(64))));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_route_exists_outside_the_catalogue() {
    let app = support::spawn_app();

    // Also documents ADR 0004: there is no Operation that merges two
    // Lineages, in v1 or ever.
    let (status, _) = app.post_op("merge_lineages", None, "{}");
    assert_eq!(status, 404, "an Operation outside the Catalogue answered");

    let (status, _) = app.post_op("../etc/passwd", None, "{}");
    assert_eq!(status, 404, "a non-Operation path answered");
}

/// Every Operation's declared input compiles into the thing that checks it (#85).
///
/// This is `src/schema.rs`'s guarantee held where `tests/parity.rs` holds ADR
/// 0001's: a declaration the validator cannot compile — a misspelt keyword, an
/// unknown type name, an `additionalProperties` that is not `false`, a
/// `required` naming a field nobody declared — breaks the build here rather
/// than quietly becoming a check that no longer runs.
///
/// It is deliberately not enough to let the Core panic at startup. A JSON
/// Schema validator is *required by its own specification* to ignore a keyword
/// it does not recognise, so the failure this guards against is silent
/// everywhere else: `"requird": ["branch_id"]` would validate nothing and say
/// nothing.
#[test]
fn every_declared_input_compiles_into_its_own_check() {
    for op in catalogue::OPERATIONS.iter() {
        if let Err(reason) = kamosu::schema::compile(&op.input_schema, "") {
            panic!("{}'s declared input does not compile: {reason}", op.name);
        }
    }
}

/// The Catalogue's declared input is what refuses a bad call, at **both** Doors.
///
/// The web Door answers a `bad_request`; the MCP Door answers a tool error. The
/// same undeclared field, refused the same way at each, is the whole of the
/// parity claim — neither Door checks anything itself.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_undeclared_field_is_refused_at_both_doors() {
    let app = support::spawn_app();

    // `instance_status` is Public, so this needs no Credential and the refusal
    // cannot be mistaken for an authorisation answer.
    let (status, body) = app.post_op("instance_status", None, r#"{"unexpected":1}"#);
    assert_eq!(
        status, 400,
        "the web Door accepted an undeclared field: {body}"
    );
    assert_eq!(body["error"]["kind"], "bad_request");
    assert!(
        body["error"]["message"]
            .as_str()
            .expect("a message")
            .contains("unexpected"),
        "the refusal does not name the offending field: {body}"
    );

    let call = |arguments: Value| {
        let payload = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "instance_status", "arguments": arguments },
        });
        app.post_mcp(&payload.to_string(), None).1
    };

    let refused = call(json!({ "unexpected": 1 }));
    assert_eq!(
        refused["result"]["isError"],
        json!(true),
        "the MCP Door accepted an undeclared field: {refused}"
    );
    assert!(
        refused["result"]["content"][0]["text"]
            .as_str()
            .expect("a message")
            .contains("unexpected"),
        "the MCP refusal does not name the offending field: {refused}"
    );

    // Two more shape failures, refused the same way at the same two Doors.
    // `read_shared_recipe` is Public and takes one required string, so this
    // reaches the check without a Credential — validation runs *after*
    // authorisation, so an Operation needing one would answer 401 first.
    for (what, arguments) in [
        ("a missing required field", json!({})),
        ("a wrong type", json!({ "token": 7 })),
    ] {
        let (status, body) = app.post_op("read_shared_recipe", None, &arguments.to_string());
        assert_eq!(status, 400, "the web Door accepted {what}: {body}");
        assert_eq!(body["error"]["kind"], "bad_request", "for {what}");

        let payload = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "read_shared_recipe", "arguments": arguments },
        });
        let refused = app.post_mcp(&payload.to_string(), None).1;
        assert_eq!(
            refused["result"]["isError"],
            json!(true),
            "the MCP Door accepted {what}: {refused}"
        );
    }

    // And the same Operation, called as declared, still answers at both Doors.
    let (status, body) = app.post_op("instance_status", None, "{}");
    assert_eq!(status, 200, "a valid call was refused: {body}");
    let accepted = call(json!({}));
    assert_eq!(
        accepted["result"]["isError"],
        json!(false),
        "a valid MCP call was refused: {accepted}"
    );
}

/// Every text an Operation takes is held to a length by its declaration, or
/// named here with why not (#967). A text with no limit is stored whole and
/// sent back by every list that shows it, so a new field answers the question
/// by being declared.
#[test]
fn every_text_taken_has_a_most_length_or_a_reason() {
    /// By the field's own name, wherever it sits.
    const WITH_NONE: [(&str, &[&str]); 4] = [
        (
            "an id or a Secret, matched and never kept as sent",
            &[
                "add_photographs",
                "before_sends",
                "ceremony_id",
                "credential",
                "id",
                "job_id",
                "keep_tag_id",
                "main_photo",
                "mealie_household",
                "merge_tag_id",
                "photo",
                "photographs",
                "secret",
                "token",
                "upload_ids",
            ],
        ),
        (
            "a day, a week or a moment, parsed",
            &[
                "any_day_of",
                "day",
                "days",
                "finished_at",
                "from",
                "sent_at",
                "started_at",
                "time_zone",
                "to",
                "week",
                "weeks",
                "written_at",
            ],
        ),
        (
            "a recipe's own lines, Steps and note, as long as the recipe is",
            &["note", "ingredients[].text", "steps[].text"],
        ),
        ("who an Operator names, already there", &["name"]),
    ];
    /// Held to a length by the Core, or by the size of a request. Each is named
    /// with its Operation, so a new `text` or `link` is asked the question.
    const HELD_OTHERWISE: [&str; 33] = [
        "add_this.files[].data",
        "add_this.link",
        "add_this.text",
        "ask_for_work.ask",
        "ask_for_work.runner_version",
        "change_password.current_password",
        "change_password.new_password",
        "import_bundle.data",
        "import_by_agent.data",
        "import_by_agent.link",
        "import_by_agent.pictures[].data",
        "import_by_agent.text",
        "import_crouton.data",
        "import_from_another_app.data",
        "import_web_link.url",
        "make_shared_sheet.language",
        "make_shared_sheet.locale",
        "preview_shared_recipe.url",
        "read_pasted_recipe.text",
        "read_recipe_again.data",
        "read_recipe_again.pictures[].data",
        "read_recipe_again.text",
        "read_recipe_pdf.data",
        "report_on_job.reason",
        "report_on_job.report.left_undone[]",
        "report_on_job.report.likely_duplicates[]",
        "report_on_job.report.unsure[]",
        "report_on_job.report.unused_foods[]",
        "set_house_notes.notes",
        "set_public_address.public_address",
        "share_recipe.public_address",
        "start_adding_passkey.password",
        "upload_photograph.data",
    ];
    /// The Operations that name somebody rather than call them something.
    const NAMES_SOMEBODY: [&str; 5] = [
        "delete_account",
        "disable_account",
        "enable_account",
        "mint_recovery_link",
        "set_operator",
    ];
    fn texts(schema: &Value, at: &str, found: &mut Vec<String>) {
        let types = &schema["type"];
        let a_string = types == "string"
            || types
                .as_array()
                .is_some_and(|types| types.iter().any(|each| each == "string"));
        if a_string && schema.get("enum").is_none() && schema.get("maxLength").is_none() {
            found.push(at.to_string());
        }
        for (name, held) in schema["properties"].as_object().into_iter().flatten() {
            texts(held, &format!("{at}.{name}"), found);
        }
        if let Some(items) = schema.get("items") {
            texts(items, &format!("{at}[]"), found);
        }
    }

    let mut unexplained = Vec::new();
    for operation in catalogue::OPERATIONS.iter() {
        let mut found = Vec::new();
        texts(&operation.input_schema, "", &mut found);
        for at in found {
            let field = at.trim_end_matches("[]").rsplit('.').next().unwrap();
            // An app's own name for a recipe is an id Kamosu keeps as sent.
            let explained = (field.ends_with("_id") && field != "foreign_id")
                || HELD_OTHERWISE.contains(&format!("{}{at}", operation.name).as_str())
                || field.ends_with("_ids")
                || WITH_NONE.iter().any(|(_, fields)| {
                    fields
                        .iter()
                        .any(|each| *each == field || at.ends_with(&format!(".{each}")))
                });
            if !explained || (field == "name" && !NAMES_SOMEBODY.contains(&operation.name)) {
                unexplained.push(format!("{}: {at}", operation.name));
            }
        }
    }
    assert!(
        unexplained.is_empty(),
        "each of these takes a text of any length: {unexplained:#?}"
    );
}

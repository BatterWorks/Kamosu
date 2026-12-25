//! The Operations themselves. Each one is declared in `catalogue.rs`; this module
//! holds the functions those declarations name.
//!
//! # Reading input, after #85
//!
//! Shape is no longer checked here. `Core::execute` holds every input to the
//! Operation's own declaration before a handler runs, so a handler is never
//! reached with an unknown field, a missing required one, a wrong type or a
//! value outside a declared `enum`. The hand-written "takes no input" guards
//! that used to open twenty-one of these functions are gone with it: one check,
//! in one place, keyed on the one declaration.
//!
//! What remains, and reads like a shape check without being one, is the
//! `input.get("x").and_then(Value::as_str).ok_or_else(…)` that opens most
//! handlers. That is **extraction**, not validation: the value has to come out
//! of the envelope as a `&str` either way, and Rust offers no way to do that
//! without saying what happens when it is absent. Its error arm is now
//! ordinarily unreachable — the Catalogue refused the call first — and it stays
//! because the alternative is a panic, not because the check is wanted twice.
//!
//! **Semantic checks are a different thing entirely and belong here**: whether
//! a Branch exists, whether this Person may touch it, whether an amount parses.
//! No schema can know any of that, and none of it moved.

use serde_json::Value;
use serde_json::json;

use crate::core::{Caller, Core, Invocation, KeyKind, OpError, Reading, RelatedSide, RunnerCaller};
use crate::jobs;

/// The instance status: the version, whether setup has happened, and the
/// shortest password a sign-in screen should ask for (#138).
///
/// Input: `{}` (declared in the Catalogue). Output: `{ version, setup_complete,
/// password_minimum }`.
pub fn instance_status(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let mut status = json!({
        "version": env!("CARGO_PKG_VERSION"),
        "setup_complete": core.setup_complete()?,
        "password_minimum": crate::core::PASSWORD_MINIMUM,
        // Where a passkey signs in, so the sign-in screen offers one only
        // there (#370). The public address is no secret: every Share Link
        // carries it.
        "passkey_origin": core.passkey_place().ok().map(|place| place.origin_text()),
        // A Demo's visitor arrives rather than signs in (ADR 0052), and the
        // interface asks here which of the two it is doing.
        "demo": core.is_demo(),
    });
    // The key a Demo publishes on its welcome card (#407). It is the same on
    // every Demo and names nothing anywhere else, so it is no secret here.
    if core.is_demo() {
        status["demo_access_key"] = json!(crate::core::DEMO_ACCESS_KEY);
    }
    // The Umami a Demo counts its visits with (#408), which the interface
    // loads. Both halves are in the script tag of any page it counts.
    if let Some(analytics) = core.analytics() {
        status["analytics"] = json!({
            "script": analytics.script,
            "website_id": analytics.website_id,
        });
    }
    Ok(status)
}

pub fn set_reading_preferences(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let language = input
        .get("reading_language")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "set_reading_preferences takes { reading_language, reading_measures }",
            )
        })?;
    let measures = input
        .get("reading_measures")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "set_reading_preferences takes { reading_language, reading_measures }",
            )
        })?;
    let caller = caller_of(invocation)?;
    core.set_reading_preferences(&caller.person_id, language, measures)?;
    Ok(json!({ "reading_language": language, "reading_measures": measures }))
}

pub fn get_reading_preferences(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.reading_preferences(&caller.person_id)
}

pub fn rename_person(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("rename_person takes { name }"))?;
    let caller = caller_of(invocation)?;
    // The name as stored, spaces trimmed, so the screen shows what it will
    // read back rather than what was typed.
    let name = core.rename_person(&caller.person_id, name)?;
    Ok(json!({ "name": name }))
}

pub fn get_person(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.person(&caller.person_id)
}

/// Who holds an account here (#103). `is_you` is answered by the Core rather
/// than left to the screen to work out by matching names, because a name is a
/// reminder and not identification (ADR 0015).
pub fn list_accounts(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.list_accounts(&caller.person_id)
}

/// Make a Person an Operator, or stand them down (#103). The refusal that
/// protects the last one lives in the Core, under both Doors.
pub fn set_operator(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "set_operator takes { name, is_operator }";
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let is_operator = input
        .get("is_operator")
        .and_then(Value::as_bool)
        .ok_or_else(|| OpError::bad_request(takes))?;
    core.set_operator(caller_of(invocation)?, name, is_operator)
}

/// Mint a one-use Invite. The Operator receives the link once; its Secret is
/// stored only hashed and is spent when a stranger uses it.
pub fn mint_invite(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let is_operator = match input.get("is_operator") {
        None => false,
        Some(Value::Bool(value)) => *value,
        _ => {
            return Err(OpError::bad_request(
                "mint_invite takes optional { is_operator, kitchen_id }",
            ));
        }
    };
    let caller = caller_of(invocation)?;
    let kitchen_id = input.get("kitchen_id").and_then(Value::as_str);
    let (id, link) = core.mint_invite_with_id(caller, kitchen_id, is_operator)?;
    Ok(json!({ "id": id, "url": at_public_address(core, &link), "link": link }))
}

/// A link's path at the instance's public address, or `null` while none is
/// set (#648): an invite or a recovery link goes to someone who may be
/// outside, as a Share Link does, so it carries the address the Operator gave
/// rather than the browser's of whoever minted it (#663).
fn at_public_address(core: &Core, path: &str) -> Value {
    match core.public_address() {
        Some(address) => json!(format!("{address}{path}")),
        None => Value::Null,
    }
}

pub fn disable_account(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("disable_account takes { name }"))?;
    core.end_account(caller_of(invocation)?, name, false)?;
    Ok(json!({ "disabled": true }))
}

pub fn enable_account(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("enable_account takes { name }"))?;
    core.enable_account(caller_of(invocation)?, name)?;
    Ok(json!({ "enabled": true }))
}

pub fn delete_account(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("delete_account takes { name }"))?;
    core.end_account(caller_of(invocation)?, name, true)?;
    Ok(json!({ "deleted": true }))
}

pub fn mint_recovery_link(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("mint_recovery_link takes { name }"))?;
    let link = core.mint_recovery_link(Some(caller_of(invocation)?), name)?;
    Ok(json!({ "url": at_public_address(core, &link), "link": link }))
}

pub fn list_account_links(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.list_account_links()
}

pub fn revoke_account_link(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let id = input
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("revoke_account_link takes { id }"))?;
    core.revoke_account_link(caller_of(invocation)?, id)?;
    Ok(json!({ "revoked": true }))
}

pub fn list_sessions(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    Ok(json!({
        "sessions": core.sessions_of(&caller.person_id, caller.session_id.as_deref())?
    }))
}

pub fn rename_session(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let (Some(session_id), Some(name)) = (
        input.get("session_id").and_then(Value::as_str),
        input.get("name").and_then(Value::as_str),
    ) else {
        return Err(OpError::bad_request(
            "rename_session takes { session_id, name }",
        ));
    };
    let caller = caller_of(invocation)?;
    let name = core.rename_session(&caller.person_id, session_id, name)?;
    Ok(json!({ "id": session_id, "name": name }))
}

pub fn revoke_session(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let session_id = input
        .get("session_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("revoke_session takes { session_id }"))?;
    let caller = caller_of(invocation)?;
    core.revoke_session(&caller.person_id, session_id)?;
    // Ending the Session in hand signs the caller out; ending another leaves
    // them signed in, and a browser keeps what it holds (#291).
    let current = caller.session_id.as_deref() == Some(session_id);
    Ok(json!({ "revoked": true, "current": current }))
}

pub fn mint_access_key(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input.get("name").and_then(Value::as_str).ok_or_else(|| {
        OpError::bad_request(
            "mint_access_key takes { name, read_only?, operator?, add_only?, everything_to_agent? }",
        )
    })?;
    let flag = |field| input.get(field).and_then(Value::as_bool).unwrap_or(false);
    let (read_only, operator, add_only) = (flag("read_only"), flag("operator"), flag("add_only"));
    let everything_to_agent = flag("everything_to_agent");
    // An Add-only key may do less than a read-only one in one way and more
    // in another, and is no Operator's (ADR 0055): the kinds do not mix.
    if add_only && (read_only || operator) {
        return Err(OpError::bad_request(
            "an Add-only key is its own kind: it is neither read-only nor an Operator key",
        ));
    }
    if everything_to_agent && !add_only {
        return Err(OpError::bad_request(
            "everything_to_agent is kept by an Add-only key, and this one is not",
        ));
    }
    let caller = caller_of(invocation)?;
    // `mint_access_key` is declared `session_only`, so the caller here is a
    // Session. The Core refuses an Operator key to anybody not an Operator
    // (#369).
    let kind = if add_only {
        KeyKind::AddOnly {
            everything_to_agent,
        }
    } else if operator {
        KeyKind::Operator { read_only }
    } else {
        KeyKind::Ordinary { read_only }
    };
    let key = core.mint_own_key(caller, name, kind)?;
    Ok(json!({
        "id": key.id,
        "name": key.name,
        "read_only": key.read_only,
        "operator": key.operator,
        "add_only": key.add_only,
        "everything_to_agent": key.everything_to_agent,
        "secret": key.secret,
    }))
}

pub fn list_access_keys(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    Ok(json!({ "access_keys": core.access_keys_of(&caller.person_id)? }))
}

pub fn get_agent_choice(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    Ok(json!({ "everything_to_agent": core.everything_to_agent(caller)? }))
}

pub fn set_agent_choice(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    let on = input["everything_to_agent"]
        .as_bool()
        .ok_or_else(|| OpError::bad_request("set_agent_choice takes { everything_to_agent }"))?;
    core.set_everything_to_agent(caller, on)?;
    Ok(json!({ "everything_to_agent": on }))
}

pub fn set_key_agent_choice(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const USAGE: &str = "set_key_agent_choice takes { access_key_id, everything_to_agent }";
    let caller = caller_of(invocation)?;
    let key_id = input["access_key_id"]
        .as_str()
        .ok_or_else(|| OpError::bad_request(USAGE))?;
    let on = input["everything_to_agent"]
        .as_bool()
        .ok_or_else(|| OpError::bad_request(USAGE))?;
    core.set_key_everything_to_agent(&caller.person_id, key_id, on)?;
    Ok(json!({ "everything_to_agent": on }))
}

pub fn revoke_access_key(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let access_key_id = input
        .get("access_key_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("revoke_access_key takes { access_key_id }"))?;
    let caller = caller_of(invocation)?;
    core.revoke_access_key(&caller.person_id, access_key_id)?;
    Ok(json!({ "revoked": true }))
}

/// A text field an Operation needs, or the sentence saying what it takes.
fn text_in<'a>(input: &'a Value, field: &str, takes: &str) -> Result<&'a str, OpError> {
    input
        .get(field)
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes.to_string()))
}

pub fn list_passkeys(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.list_passkeys(&caller_of(invocation)?.person_id)
}

pub fn rename_passkey(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const TAKES: &str = "rename_passkey takes { passkey_id, name }";
    let passkey_id = text_in(&input, "passkey_id", TAKES)?;
    let name = text_in(&input, "name", TAKES)?;
    let name = core.rename_passkey(&caller_of(invocation)?.person_id, passkey_id, name)?;
    Ok(json!({ "name": name }))
}

pub fn remove_passkey(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let passkey_id = text_in(&input, "passkey_id", "remove_passkey takes { passkey_id }")?;
    core.remove_passkey(&caller_of(invocation)?.person_id, passkey_id)?;
    Ok(json!({ "removed": true }))
}

pub fn start_adding_passkey(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let password = text_in(
        &input,
        "password",
        "start_adding_passkey takes { password }",
    )?;
    core.start_adding_passkey(&caller_of(invocation)?.person_id, password)
}

pub fn finish_adding_passkey(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const TAKES: &str = "finish_adding_passkey takes { ceremony_id, credential, name }";
    let ceremony_id = text_in(&input, "ceremony_id", TAKES)?;
    let name = text_in(&input, "name", TAKES)?;
    let credential = text_in(&input, "credential", TAKES)?;
    core.finish_adding_passkey(caller_of(invocation)?, ceremony_id, credential, name)
}

pub fn change_password(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const TAKES: &str = "change_password takes { current_password, new_password, \
                         sign_out_other_devices, end_access_keys }";
    let current = text_in(&input, "current_password", TAKES)?;
    let new = text_in(&input, "new_password", TAKES)?;
    let flag = |field: &str| {
        input
            .get(field)
            .and_then(Value::as_bool)
            .ok_or_else(|| OpError::bad_request(TAKES))
    };
    core.change_password(
        caller_of(invocation)?,
        current,
        new,
        flag("sign_out_other_devices")?,
        flag("end_access_keys")?,
    )
}

/// Read one Job back: its state, its progress, and its result or the reason it
/// failed. This is where watching slow work happens — at both Doors alike.
pub fn get_job(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let job_id = input
        .get("job_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_job takes { job_id }"))?;

    let record = core
        .job_read_by(job_id, invocation.caller())?
        .ok_or_else(|| jobs::no_such_job(job_id))?;
    core.ensure_reads_job(&record, &invocation.caller().cloned(), || {
        jobs::no_such_job(job_id)
    })?;

    Ok(jobs::to_value(&record))
}

/// The agent's Job standing on a recipe (#268). An Operation of its own, so
/// reading a recipe goes on knowing nothing of Jobs (ADR 0048).
pub fn get_recipe_job(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_recipe_job takes { branch_id }"))?;
    core.recipe_job(caller_of(invocation)?, branch_id)
}

pub fn read_recipe_again(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const USAGE: &str = "read_recipe_again takes { branch_id }, and with it { text }, the \
                         recipe pasted again, or { upload_id } or { data }: the PDF or the \
                         picture handed over again, sent to POST /api/uploads or \
                         base64-encoded, or { pictures }, several in order";
    let caller = caller_of(invocation)?;
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(USAGE))?;
    let handed = match input.get("text").and_then(Value::as_str) {
        Some(_)
            if input.get("upload_id").is_some()
                || input.get("data").is_some()
                || input.get("pictures").is_some() =>
        {
            return Err(OpError::bad_request(USAGE));
        }
        Some(text) => Some(crate::core::Handed::Text(text.to_string())),
        None if input.get("pictures").is_some() => {
            if input.get("upload_id").is_some() || input.get("data").is_some() {
                return Err(OpError::bad_request(USAGE));
            }
            core.ensure_may_hand_over_to_read_again(caller, branch_id)?;
            Some(crate::core::Handed::Pages(sent_pictures(
                core,
                caller,
                &input["pictures"],
                USAGE,
            )?))
        }
        None if input.get("upload_id").is_some() || input.get("data").is_some() => {
            // Asked before the staged file is read, which uses it up.
            core.ensure_may_hand_over_to_read_again(caller, branch_id)?;
            Some(crate::core::Handed::File(sent_file(
                core,
                caller,
                &input,
                USAGE,
                Some(crate::core::LARGEST_HANDED_FILE),
            )?))
        }
        None => None,
    };
    core.read_recipe_again(caller, branch_id, handed)
}

/// Hand an agent again the kept Original of a Job that failed on it (#273).
pub fn read_job_again(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let job_id = input
        .get("job_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("read_job_again takes { job_id }"))?;
    core.read_job_again(caller_of(invocation)?, job_id)
}

pub fn can_read_recipe_again(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("can_read_recipe_again takes { branch_id }"))?;
    core.can_read_recipe_again(caller_of(invocation)?, branch_id)
}

/// List the Jobs one Person has asked for, newest first. A stranger has asked
/// for nothing here: anonymous Jobs belong to no Person to list them by.
pub fn list_jobs(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    let records = core.jobs_of(&caller.person_id)?;
    Ok(json!({
        "jobs": records.iter().map(jobs::to_summary).collect::<Vec<_>>(),
    }))
}

/// Cancel a Job. The Person who asked cancels it and nobody else, which is
/// asked apart from who may read it (#267). The cancellation itself lives
/// here in the Core — the MCP door's tasks/cancel is decoration over this
/// Operation, exactly as ADR 0001 asks of anything state-changing.
pub fn cancel_job(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let job_id = input
        .get("job_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("cancel_job takes { job_id }"))?;

    let record = core.job(job_id)?.ok_or_else(|| jobs::no_such_job(job_id))?;
    jobs::ensure_asker(&record, &invocation.caller().cloned(), || {
        jobs::no_such_job(job_id)
    })?;

    let cancelled = core.cancel_job(job_id)?;
    Ok(json!({ "cancelled": cancelled }))
}

pub fn create_kitchen(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("create_kitchen takes { name }"))?;
    let caller = caller_of(invocation)?;
    core.create_kitchen(&caller.person_id, name)
}

pub fn list_kitchens(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    Ok(json!({ "kitchens": core.list_kitchens(&caller.person_id)? }))
}

pub fn rename_kitchen(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let kitchen_id = input
        .get("kitchen_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("rename_kitchen takes { kitchen_id, name }"))?;
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("rename_kitchen takes { kitchen_id, name }"))?;
    let caller = caller_of(invocation)?;
    core.rename_kitchen(&caller.person_id, kitchen_id, name)?;
    Ok(json!({ "name": name }))
}

pub fn set_kitchen_nickname(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let kitchen_id = input
        .get("kitchen_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request("set_kitchen_nickname takes { kitchen_id, nickname }")
        })?;
    if !input
        .get("nickname")
        .is_some_and(|v| v.is_string() || v.is_null())
    {
        return Err(OpError::bad_request(
            "set_kitchen_nickname takes { kitchen_id, nickname }",
        ));
    }
    let nickname = input.get("nickname").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.set_kitchen_nickname(&caller.person_id, kitchen_id, nickname)?;
    Ok(json!({ "nickname": nickname }))
}

pub fn invite_to_kitchen(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let kitchen_id = input
        .get("kitchen_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("invite_to_kitchen takes { kitchen_id }"))?;
    let caller = caller_of(invocation)?;
    let (id, secret) = core.invite_to_kitchen(caller, kitchen_id)?;
    let url = at_public_address(core, &format!("/kitchen-invite/{secret}"));
    Ok(json!({ "invite_id": id, "secret": secret, "url": url }))
}

pub fn accept_kitchen_invite(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let secret = input
        .get("secret")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("accept_kitchen_invite takes { secret }"))?;
    let caller = caller_of(invocation)?;
    core.accept_kitchen_invite(caller, secret)
}

pub fn read_kitchen_invite(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let secret = input
        .get("secret")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("read_kitchen_invite takes { secret }"))?;
    let caller = caller_of(invocation)?;
    core.read_kitchen_invite(&caller.person_id, secret)
}

pub fn cancel_kitchen_invite(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let invite_id = input
        .get("invite_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("cancel_kitchen_invite takes { invite_id }"))?;
    let caller = caller_of(invocation)?;
    core.cancel_kitchen_invite(&caller.person_id, invite_id)?;
    Ok(json!({ "ended": true }))
}

pub fn remove_kitchen_member(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let kitchen_id = input
        .get("kitchen_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request("remove_kitchen_member takes { kitchen_id, person_id }")
        })?;
    let person_id = input
        .get("person_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request("remove_kitchen_member takes { kitchen_id, person_id }")
        })?;
    let caller = caller_of(invocation)?;
    core.remove_kitchen_member(&caller.person_id, kitchen_id, person_id)?;
    Ok(json!({ "removed": true }))
}

pub fn delete_kitchen(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let kitchen_id = input
        .get("kitchen_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("delete_kitchen takes { kitchen_id }"))?;
    let caller = caller_of(invocation)?;
    core.delete_kitchen(caller, kitchen_id)?;
    Ok(json!({ "deleted": true }))
}

/// What removing a Person from a Kitchen would leave each side, before
/// anybody does it (#131, screen choice 4). `person_id` defaults to the
/// caller, which is leaving.
pub fn preview_leaving_kitchen(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let kitchen_id = input
        .get("kitchen_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request("preview_leaving_kitchen takes { kitchen_id, person_id? }")
        })?;
    let caller = caller_of(invocation)?;
    let person_id = input
        .get("person_id")
        .and_then(Value::as_str)
        .unwrap_or(&caller.person_id);
    core.preview_leaving_kitchen(&caller.person_id, kitchen_id, person_id)
}

pub fn get_cookbook(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.get_cookbook(&caller.person_id)
}

pub fn list_cookbooks(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.list_cookbooks(caller)
}

pub fn rename_cookbook(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.rename_cookbook(&caller.person_id, input.get("name").and_then(Value::as_str))
}

pub fn invite_to_cookbook(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    let (id, secret) = core.invite_to_cookbook(caller)?;
    let url = at_public_address(core, &format!("/cookbook-invite/{secret}"));
    Ok(json!({ "invite_id": id, "secret": secret, "url": url }))
}

pub fn cancel_cookbook_invite(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let invite_id = input
        .get("invite_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("cancel_cookbook_invite takes { invite_id }"))?;
    let caller = caller_of(invocation)?;
    core.cancel_cookbook_invite(&caller.person_id, invite_id)?;
    Ok(json!({ "ended": true }))
}

pub fn read_cookbook_invite(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let secret = input
        .get("secret")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("read_cookbook_invite takes { secret }"))?;
    let caller = caller_of(invocation)?;
    core.read_cookbook_invite(&caller.person_id, secret)
}

pub fn accept_cookbook_invite(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let secret = input
        .get("secret")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("accept_cookbook_invite takes { secret }"))?;
    let caller = caller_of(invocation)?;
    core.accept_cookbook_invite(caller, secret)
}

pub fn answer_cookbook_join(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "answer_cookbook_join takes { join_id, yes }";
    let join_id = input
        .get("join_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let yes = input
        .get("yes")
        .and_then(Value::as_bool)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.answer_cookbook_join(caller, join_id, yes)
}

pub fn leave_cookbook(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.leave_cookbook(caller)
}

pub fn remove_cookbook_author(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let person_id = input
        .get("person_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("remove_cookbook_author takes { person_id }"))?;
    let caller = caller_of(invocation)?;
    core.remove_cookbook_author(caller, person_id)
}

/// Start a Branch of a recipe, unchanged, in the caller's own Cookbook, under
/// a name they give it (ADR 0041).
pub fn start_variation(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "start_variation takes { branch_id, name, version_id? }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let version_id = input.get("version_id").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.start_variation(caller, branch_id, name, version_id)
}

/// Put an older Version of a recipe back as the recipe (#354).
pub fn put_back_version(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "put_back_version takes { branch_id, version_id }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let version_id = input
        .get("version_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.put_back_version(caller, branch_id, version_id)
}

/// Keep a Version of somebody else's recipe as your own copy (#354).
pub fn keep_version_as_copy(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "keep_version_as_copy takes { branch_id, version_id, name? }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let version_id = input
        .get("version_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let name = input.get("name").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.keep_version_as_copy(caller, branch_id, version_id, name)
}

pub fn rename_branch(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("rename_branch takes { branch_id, name }"))?;
    let caller = caller_of(invocation)?;
    core.rename_branch(
        &caller.person_id,
        branch_id,
        input.get("name").and_then(Value::as_str),
    )
}

pub fn create_tag(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "create_tag takes { language, name }";
    let language = input
        .get("language")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.create_tag(caller, language, name, landing(&input))
}

pub fn list_tags(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let everywhere = input
        .get("everywhere")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let kitchen_id = input.get("kitchen_id").and_then(Value::as_str);
    let cookbook_id = input.get("cookbook_id").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    Ok(json!({
        "tags": core.list_tags(caller, everywhere, kitchen_id, cookbook_id)?
    }))
}

pub fn rename_tag(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "rename_tag takes { tag_id, language, name }";
    let tag_id = input
        .get("tag_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let language = input
        .get("language")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.rename_tag(&caller.person_id, tag_id, language, name)
}

pub fn merge_tags(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "merge_tags takes { keep_tag_id, merge_tag_id }";
    let keep_tag_id = input
        .get("keep_tag_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let merge_tag_id = input
        .get("merge_tag_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.merge_tags(&caller.person_id, keep_tag_id, merge_tag_id)
}

pub fn delete_tag(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let tag_id = input
        .get("tag_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("delete_tag takes { tag_id }"))?;
    let caller = caller_of(invocation)?;
    core.delete_tag(&caller.person_id, tag_id)?;
    Ok(json!({ "deleted": true }))
}

pub fn set_recipe_tag(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "set_recipe_tag takes { branch_id, tag_id or tag_ids, carried }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    // Exactly one of the two names the Tags, for the reason
    // `set_related_recipe` gives: a schema cannot say "one of these".
    let tag_ids: Vec<&str> = match (
        input.get("tag_id").and_then(Value::as_str),
        input.get("tag_ids").and_then(Value::as_array),
    ) {
        (Some(tag_id), None) => vec![tag_id],
        (None, Some(listed)) => listed.iter().filter_map(Value::as_str).collect(),
        (Some(_), Some(_)) => {
            return Err(OpError::bad_request(
                "set_recipe_tag takes tag_id or tag_ids, not both",
            ));
        }
        (None, None) => return Err(OpError::bad_request(takes)),
    };
    if tag_ids.is_empty() {
        return Err(OpError::bad_request(
            "set_recipe_tag's tag_ids names no Tag",
        ));
    }
    let carried = input
        .get("carried")
        .and_then(Value::as_bool)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.set_recipe_tag(caller, branch_id, &tag_ids, carried)
}

pub fn set_related_recipe(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "set_related_recipe takes { branch_id, related_branch_id or \
                 related_lineage_id, related }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let related = input
        .get("related")
        .and_then(Value::as_bool)
        .ok_or_else(|| OpError::bad_request(takes))?;
    // Exactly one of the two names the far end. The Catalogue's schema checks
    // shape and cannot say "one of these", so the rule is stated here — where
    // both Doors inherit it, since both arrive through this one handler.
    let other = match (
        input.get("related_branch_id").and_then(Value::as_str),
        input.get("related_lineage_id").and_then(Value::as_str),
    ) {
        (Some(branch), None) => RelatedSide::Branch(branch),
        (None, Some(lineage)) => RelatedSide::Lineage(lineage),
        (Some(_), Some(_)) => {
            return Err(OpError::bad_request(
                "set_related_recipe takes related_branch_id or related_lineage_id, not both",
            ));
        }
        (None, None) => return Err(OpError::bad_request(takes)),
    };
    let caller = caller_of(invocation)?;
    core.set_related_recipe(caller, branch_id, other, related)
}

pub fn create_recipe(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let language = input.get("language").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.create_recipe(caller, &input, language, landing(&input))
}

pub fn save_recipe_version(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "save_recipe_version takes { branch_id, title, name?, change_note?, \
             translates_version_id?, yield?, prep_time_minutes?, \
             cook_time_minutes?, note?, source?, ingredients?, steps? }",
            )
        })?;
    let name = input.get("name").and_then(Value::as_str);
    let change_note = input.get("change_note").and_then(Value::as_str);
    let translates_version_id = input.get("translates_version_id").and_then(Value::as_str);
    let base_version_id = input.get("base_version_id").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.save_recipe_version(
        caller,
        branch_id,
        &input,
        name,
        change_note,
        translates_version_id,
        base_version_id,
    )
}

pub fn edit_recipe(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "edit_recipe takes { branch_id, name?, change_note?, \
             translates_version_id?, and any of the recipe's fields to change }",
            )
        })?;
    let name = input.get("name").and_then(Value::as_str);
    let change_note = input.get("change_note").and_then(Value::as_str);
    let translates_version_id = input.get("translates_version_id").and_then(Value::as_str);
    let base_version_id = input.get("base_version_id").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.edit_recipe(
        caller,
        branch_id,
        &input,
        name,
        change_note,
        translates_version_id,
        base_version_id,
    )
}

/// **Read a whole recipe pasted as text** (#94).
///
/// Pure, and the only handler in this file that touches neither the database
/// nor the Person who called it: the parse is a function over a string, and
/// what comes back is shown to whoever pasted it before anything is saved by
/// an ordinary `create_recipe` or `save_recipe_version`.
///
/// It is an Operation rather than TypeScript in `ui/` for three reasons, the
/// open call #94 left to whoever implemented it. The split rests on
/// [`crate::reading`], whose Unit vocabulary is [`crate::units`]'s in three
/// Languages, and a second copy of that in a second language is exactly the
/// objection ADR 0036 raised against the two ingredient-parsing libraries. An
/// agent at the MCP door pastes recipes as readily as a browser does, and a
/// parser only the web could reach is the web-only route ADR 0001 exists to
/// make unrepresentable. And the measurement that says the split works at all
/// lives in `tests/pasting_corpus.rs`, against the real export.
///
/// What it costs is one round trip, paid once when the paste arrives. Moving
/// the boundary afterwards costs none: every line comes back already read, so
/// the split is an index into an answer the screen already holds.
pub fn read_pasted_recipe(
    _core: &Core,
    _invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let text = input
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("read_pasted_recipe takes { text }"))?;

    // A semantic check rather than a shape one, so it belongs here (#85): the
    // Catalogue's declaration says a string and cannot say how long a recipe
    // somebody typed plausibly is.
    // `str::len` is bytes, and so is the bound — a limit on how much text
    // Kamosu will hold, not on how many letters a recipe may have. Said in
    // bytes rather than reported as characters, which it is not: an accented
    // paste would otherwise be refused well before the number it was given.
    if text.len() > crate::pasting::LONGEST_PASTE {
        return Err(OpError::bad_request(format!(
            "a pasted recipe is at most {} bytes of text, and that is {}",
            crate::pasting::LONGEST_PASTE,
            text.len()
        )));
    }

    Ok(pasted_answer(&crate::pasting::read_paste(text)))
}

/// What both readers of a whole recipe answer, in the one shape the
/// Catalogue declares for them.
fn pasted_answer(paste: &crate::pasting::Paste) -> Value {
    serde_json::json!({
        "title": paste.title,
        "lines": paste
            .lines
            .iter()
            .map(|line| serde_json::json!({ "text": line.text, "kind": line.kind.as_str() }))
            .collect::<Vec<_>>(),
        "boundary": paste.boundary,
        "note": paste.note,
    })
}

/// Read a recipe PDF into what `read_pasted_recipe` answers (#176), so it
/// goes to the screen a paste already goes to. Writes nothing.
///
/// The file arrives the two ways `import_crouton`'s does (ADR 0001):
/// `upload_id` names a file already sent to `POST /api/uploads`, and `data`
/// carries it base64-encoded for a Door that can send only JSON. A staged
/// upload is used once and deleted whatever the outcome.
pub fn read_recipe_pdf(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const USAGE: &str = "read_recipe_pdf takes { upload_id } or { data }: the PDF sent to \
                       POST /api/uploads, or base64-encoded";
    let caller = caller_of(invocation)?;
    let bytes = sent_file(core, caller, &input, USAGE, Some(crate::pdf::LARGEST_PDF))?;

    let text = core.pdf_readers().text_of(&bytes)?;
    // The same bound as a paste, for the same reason: past it the text is a
    // book, not a recipe somebody printed.
    if text.len() > crate::pasting::LONGEST_PASTE {
        return Err(OpError::bad_request(format!(
            "a recipe PDF holds at most {} bytes of text, and that one holds {}",
            crate::pasting::LONGEST_PASTE,
            text.len()
        )));
    }
    let paste = crate::pasting::read_printed(&text);
    // Text that is only list markers and blank lines is no text either, and
    // is refused as a scan is, at both Doors alike.
    if paste.title.is_none() && paste.lines.is_empty() && paste.note.is_none() {
        return Err(crate::pdf::no_text());
    }
    Ok(pasted_answer(&paste))
}

/// The longest link handed to an agent, in bytes. A browser's address bar
/// holds far more, but a recipe's page or video is never that long, and the
/// link is held in a Job's row for as long as the Job is kept.
pub(crate) const LONGEST_LINK: usize = 2048;

/// Hand pasted text, a link, a PDF or a picture to an agent (#269, #349).
/// The text comes as `text`, the link as `link`, and a file the two ways
/// `read_recipe_pdf`'s does. Which a file is, is read off its bytes in the
/// Core.
pub fn import_by_agent(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const USAGE: &str = "import_by_agent takes { text }, the recipe pasted, { link }, a web \
                         page or a video, { upload_id } or { data }: a PDF or a picture \
                         sent to POST /api/uploads, or base64-encoded, or { pictures }: \
                         several pictures in order, each { upload_id } or { data }";
    let caller = caller_of(invocation)?;
    core.ensure_has_runner()?;
    if let Some(link) = input.get("link").and_then(Value::as_str) {
        if ["text", "upload_id", "data", "pictures"]
            .iter()
            .any(|field| input.get(field).is_some())
        {
            return Err(OpError::bad_request(USAGE));
        }
        // Semantic, so here rather than in the declaration (#85): Kamosu
        // fetches nothing, but the agent will, and the link is held to what
        // the guarded fetch would set out to read (ADR 0033).
        let link = link.trim();
        if link.len() > LONGEST_LINK || !crate::web_import::is_readable_link(link) {
            return Err(OpError::bad_request(format!(
                "that is not a web address an agent can read: an http:// or https:// link \
                 of at most {LONGEST_LINK} bytes, to no address on the local network"
            )));
        }
        // A short link is handed on as the post it leads to (#497).
        let link = &crate::web_import::followed_if_short(link, LONGEST_LINK);
        return core.import_link_by_agent(caller, link, None, landing(&input));
    }
    let given = ["text", "upload_id", "data", "pictures"]
        .iter()
        .filter(|field| input.get(**field).is_some())
        .count();
    if given > 1 {
        return Err(OpError::bad_request(USAGE));
    }
    let handed = match input.get("text").and_then(Value::as_str) {
        Some(text) => crate::core::Handed::Text(text.to_string()),
        None if input.get("pictures").is_some() => {
            crate::core::Handed::Pages(sent_pictures(core, caller, &input["pictures"], USAGE)?)
        }
        None => crate::core::Handed::File(sent_file(
            core,
            caller,
            &input,
            USAGE,
            Some(crate::core::LARGEST_HANDED_FILE),
        )?),
    };
    core.import_by_agent(caller, handed, landing(&input))
}

/// Several pictures sent to an Operation in order (ADR 0055), each the way
/// one file arrives: `{ upload_id }` or `{ data }`. Every staged one is used
/// up, whatever becomes of the rest, as one file's is.
pub(crate) fn sent_pictures(
    core: &Core,
    caller: &crate::core::Caller,
    pictures: &Value,
    usage: &str,
) -> Result<Vec<Vec<u8>>, OpError> {
    let pictures = pictures
        .as_array()
        .ok_or_else(|| OpError::bad_request(usage.to_string()))?;
    if pictures.len() > crate::core::MOST_PAGES {
        // Refused before anything is read, the staged files left for nothing.
        return Err(OpError::bad_request(format!(
            "one recipe is at most {} pictures, and that is {}",
            crate::core::MOST_PAGES,
            pictures.len()
        )));
    }
    let mut read = Vec::with_capacity(pictures.len());
    let mut refused = None;
    for picture in pictures {
        match sent_file(
            core,
            caller,
            picture,
            usage,
            Some(crate::photographs::MAX_PICTURE_BYTES as u64),
        ) {
            Ok(bytes) => read.push(bytes),
            Err(err) => {
                refused.get_or_insert(err);
            }
        }
    }
    match refused {
        Some(err) => Err(err),
        None => Ok(read),
    }
}

/// Add whatever a phone shared (ADR 0055): exactly one of a link, text or
/// files, and the asking Shortcut's version.
pub fn add_this(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    const USAGE: &str = "add_this takes exactly one of { link }, { text }, { files }: one PDF \
                         or one or more pictures in order, each { upload_id } or { data }, or \
                         { upload_ids }, the same ids separated by commas, and the Shortcut's \
                         own shortcut_version";
    let caller = caller_of(invocation)?;
    let given = ["link", "text", "files", "upload_ids"]
        .iter()
        .filter(|field| input.get(**field).is_some())
        .count();
    if given != 1 {
        return Err(OpError::bad_request(USAGE));
    }
    // A Shortcut sends flat fields: its ids are one string, read as `files`.
    let listed = input["upload_ids"].as_str().map(|ids| {
        json!(
            ids.split(',')
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(|id| json!({ "upload_id": id }))
                .collect::<Vec<_>>()
        )
    });
    let shared = if let Some(link) = input["link"].as_str() {
        crate::core::Shared::Link(link.to_string())
    } else if let Some(text) = input["text"].as_str() {
        crate::core::Shared::Text(text.to_string())
    } else {
        let files = listed.as_ref().unwrap_or(&input["files"]);
        if files.as_array().is_none_or(|files| files.is_empty()) {
            return Err(OpError::bad_request(USAGE));
        }
        crate::core::Shared::Files(if files.as_array().is_some_and(|files| files.len() == 1) {
            // One file may be a PDF, which is larger than any picture.
            vec![sent_file(
                core,
                caller,
                &files[0],
                USAGE,
                Some(crate::core::LARGEST_HANDED_FILE),
            )?]
        } else {
            sent_pictures(core, caller, files, USAGE)?
        })
    };
    core.add_this(caller, shared, input["shortcut_version"].as_u64())
}

/// The bytes of a file sent to an Operation, the two ways a file arrives
/// (ADR 0001, #93): `upload_id` names one already sent to `POST
/// /api/uploads`, used once and deleted whatever the outcome, and `data`
/// carries it base64-encoded for a Door that can send only JSON. `largest`,
/// where given, is measured before a staged file is read, since an upload may
/// be two gigabytes.
fn sent_file(
    core: &Core,
    caller: &crate::core::Caller,
    input: &Value,
    usage: &str,
    largest: Option<u64>,
) -> Result<Vec<u8>, OpError> {
    let too_large = |limit: u64| {
        OpError::bad_request(format!(
            "that file is at most {limit} bytes here, and this one is larger"
        ))
    };
    match (
        input.get("upload_id").and_then(Value::as_str),
        input.get("data").and_then(Value::as_str),
    ) {
        (Some(upload_id), None) => {
            let path = core.staged_upload(&caller.person_id, upload_id)?;
            let cannot =
                |e: std::io::Error| OpError::internal(format!("cannot open the upload: {e}"));
            let read = std::fs::metadata(&path)
                .map_err(cannot)
                .and_then(|staged| match largest {
                    Some(limit) if staged.len() > limit => Err(too_large(limit)),
                    _ => std::fs::read(&path).map_err(cannot),
                });
            let _ = std::fs::remove_file(&path);
            read
        }
        (None, Some(data)) => {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|e| OpError::bad_request(format!("data is not valid base64: {e}")))?;
            match largest {
                Some(limit) if bytes.len() as u64 > limit => Err(too_large(limit)),
                _ => Ok(bytes),
            }
        }
        _ => Err(OpError::bad_request(usage)),
    }
}

/// A file sent to an import read from where it lies rather than into memory,
/// since a library is gigabytes: the two ways `sent_file` takes, and run
/// with the file handed over. A staged upload is used once, deleted whatever
/// the outcome, unless `keeps_upload` says the answer asks for it again.
fn with_handed_file(
    core: &Core,
    caller: &crate::core::Caller,
    input: &Value,
    usage: &str,
    keeps_upload: impl FnOnce(&Value) -> bool,
    run: impl FnOnce(crate::other_apps::Handed) -> Result<Value, OpError>,
) -> Result<Value, OpError> {
    match (
        input.get("upload_id").and_then(Value::as_str),
        input.get("data").and_then(Value::as_str),
    ) {
        (Some(upload_id), None) => {
            let path = core.staged_upload(&caller.person_id, upload_id)?;
            let outcome = run(crate::other_apps::Handed::file(path.clone()));
            if !outcome.as_ref().is_ok_and(keeps_upload) {
                let _ = std::fs::remove_file(&path);
            }
            outcome
        }
        (None, Some(data)) => {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|e| OpError::bad_request(format!("data is not valid base64: {e}")))?;
            run(crate::other_apps::Handed::bytes(bytes))
        }
        _ => Err(OpError::bad_request(usage)),
    }
}

/// Start a Translation: an ordinary Branch of the same Lineage in another
/// Language, whose first Version records what it renders (#56, ADR 0006).
pub fn start_translation(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "start_translation takes { branch_id, language, title, \
                 translates_version_id?, name?, branch_name?, change_note?, yield?, \
                 prep_time_minutes?, cook_time_minutes?, note?, source?, ingredients?, steps? }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let language = input
        .get("language")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let name = input.get("name").and_then(Value::as_str);
    let change_note = input.get("change_note").and_then(Value::as_str);
    let translates_version_id = input.get("translates_version_id").and_then(Value::as_str);
    let branch_name = input.get("branch_name").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.start_translation(
        caller,
        branch_id,
        language,
        &input,
        name,
        change_note,
        translates_version_id,
        branch_name,
    )
}

/// Say what Language a recipe is written in — the only thing that acts on a
/// save's `language_offer`, and it makes a Version (#56, ADR 0006).
pub fn set_recipe_language(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "set_recipe_language takes { branch_id, language }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let language = input
        .get("language")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.set_recipe_language(caller, branch_id, language)
}

/// Import: land a batch of candidates already read from an outside source
/// into the caller's own Cookbook. Reading the source itself is each
/// importer's own job (#69, #70); this Operation is the shared machinery
/// they land through (#68, ADR 0025).
pub fn import(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let source_kind = input
        .get("source_kind")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("import takes { source_kind, candidates }"))?;
    let candidates = input
        .get("candidates")
        .and_then(Value::as_array)
        .ok_or_else(|| OpError::bad_request("import takes { source_kind, candidates }"))?;
    let caller = caller_of(invocation)?;
    core.import(
        caller,
        source_kind,
        candidates,
        landing(&input),
        invocation.job.as_ref(),
    )
}

/// Import a recipe straight from a web link (#70): fetch the page through the
/// guarded client (ADR 0033), read its schema.org JSON-LD, and land the one
/// candidate through the same ledgered machinery every importer shares
/// (`import`, #68, ADR 0025). The page's own address — after redirects — is
/// both the ledger's foreign id and the Version's Source link, so re-running
/// the import on the same page matches instead of doubling the library. A page
/// with no recipe data that a redirect to another site ended on, such as a
/// cookie question or a login page, is kept by the link the cook gave instead
/// (`web_import::link_to_keep`, #853).
///
/// On an instance with a Runner, a link Kamosu cannot read goes to an agent
/// (ADR 0048, #261). That is a page with no structured recipe data, a video
/// among them, and a page that answered the fetch with a refusal. It lands
/// as a bare recipe at once, and a Job for the agent waits on that recipe.
/// This Import still ends here: the agent's Job is a second Job, named in
/// the Report. Something that is no link, an address Kamosu will not dial
/// and a host that never answered are refused as they always were.
///
/// On an instance without one, such a page is read from its own article
/// text, the way a paste is (#301). Where that finds Ingredient Lines,
/// nothing lands and no Import is written: the answer is what it read, for a
/// person to check on the screen a paste is checked on. Where it finds none,
/// the page lands bare as it always did.
///
/// A Kamosu Share Link is not read as a web page (#169). Its page carries no
/// JSON-LD, and flattening it would lose the recipe's History in any case: it
/// is received as the Bundle it serves, exactly as `import_bundle` receives
/// one, whether the link is this instance's or another Kamosu's (ADR 0026).
/// One that hands over nothing is refused in its own page's words.
///
/// A link this instance minted is answered here, with no fetch at all. Its
/// Secret found here is taken as settling whose it is, whatever host the
/// pasted address names: two instances minting one Secret is a chance in
/// hundreds of millions for each two links of one name (#682). And the guarded client refuses a
/// home-network address (ADR 0033), which is where most instances live.
pub fn import_web_link(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let url = input
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("import_web_link takes { url }"))?;
    let caller = caller_of(invocation)?;
    let progress = invocation.job.as_ref();

    if let Some(link) = crate::web_import::share_link(url) {
        if let Some(progress) = progress {
            progress.report(0, None, "asking for the recipe file".to_string());
        }
        if let Some(bytes) = shared_recipe_file(core, &link)? {
            return core.import_bundle(caller, &bytes, landing(&input), progress);
        }
    }

    if let Some(progress) = progress {
        progress.report(0, None, "reading the page".to_string());
    }
    // Asked once, before the fetch, so one answer decides both what a refusal
    // lands and whether a Job follows.
    let has_runner = core.has_runner()?;
    // A phone's `add_this` lands nothing Kamosu cannot read alone, where
    // nobody could check it (ADR 0055): that is for Kamosu itself.
    let refuse_unread = !has_runner && input["refuse_unread"] == json!(true);
    let kept_link = |ended_at: &str| {
        crate::video_link::without_tracking(&crate::web_import::link_to_keep(url, ended_at))
    };
    let (parsed, effective_url) = match crate::web_import::fetch_page(url)? {
        crate::web_import::Page::Read {
            html,
            effective_url,
        } => {
            let mut effective_url = crate::video_link::without_tracking(&effective_url);
            let mut parsed = crate::web_import::extract_recipe(&html, &effective_url);
            if !parsed.found_recipe {
                let kept = kept_link(&effective_url);
                if kept != effective_url {
                    parsed = crate::web_import::extract_recipe(&html, &kept);
                    effective_url = kept;
                }
            }
            if refuse_unread && !parsed.found_recipe {
                return Err(OpError::refused_because(
                    crate::core::NOT_READ_ALONE,
                    "this page holds no recipe data, and with no agent Kamosu cannot read it \
                     on its own. Add the link in Kamosu itself, where what it reads can be \
                     checked before it is saved",
                ));
            }
            // With no agent to hand it to, a page with no recipe data is
            // read from its own text, and nothing lands until a person has
            // checked what was made of it (#301).
            if !has_runner
                && !parsed.found_recipe
                && let Some(paste) = read_page_text(&html)
            {
                let mut to_check = pasted_answer(&paste);
                to_check["source"] = json!({ "text": parsed.source_text, "link": effective_url });
                return Ok(json!({ "to_check": to_check }));
            }
            (parsed, effective_url)
        }
        // A page that refused Kamosu may let an agent in (ADR 0048), so it
        // lands as a bare recipe for the agent to fill.
        crate::web_import::Page::Refused { effective_url, .. } if has_runner => {
            let effective_url = kept_link(&crate::video_link::without_tracking(&effective_url));
            (
                crate::web_import::unread_page(&effective_url),
                effective_url,
            )
        }
        crate::web_import::Page::Refused { status, .. } => {
            return Err(OpError::refused_because(
                crate::core::PAGE_REFUSED,
                format!("that page answered with {status}"),
            ));
        }
    };

    // A photo that failed to fetch, decode or remake never fails the recipe
    // (#45's rule for an uploaded picture, applied the same way to one
    // arriving by URL): the recipe still lands, simply without a photo.
    let main_photo = parsed.image_url.as_deref().and_then(|image_url| {
        if let Some(progress) = progress {
            progress.report(0, None, "fetching the photo".to_string());
        }
        let bytes = crate::web_import::fetch_photo(image_url).ok()?;
        let stored = core.upload_photograph_in_turn(caller, &bytes).ok()?;
        stored
            .get("photograph_id")
            .and_then(Value::as_str)
            .map(str::to_string)
    });

    let ingredients = crate::web_import::ingredient_rows(&parsed.ingredients);
    let steps = crate::web_import::step_rows(&parsed.steps);
    let recipe_yield = parsed
        .yield_amount_noun
        .as_ref()
        .map(|(amount, noun)| json!({ "amount": amount, "noun": noun }));
    // Nutrition rides only where the page's own structured data stated a
    // number (#72, ADR 0025) — never worked out from the Ingredient Lines
    // just read, because a plausible-but-wrong calorie figure is worse than
    // an empty field.
    //
    // The basis is the one thing here not read off the page: schema.org
    // defines every `NutritionInformation` value as being for one serving, so
    // `per_serving` is what the vocabulary the page chose to speak already
    // means. A page that states a number states a per-serving number whether
    // or not it says so, and the alternative — landing the figure with no
    // basis — is not available, since a figure that does not say what it
    // counts is refused (`parse_nutrition`).
    let nutrition = parsed
        .nutrition_calories
        .map(|calories| json!({ "calories": calories, "basis": "per_serving" }));

    let candidate = json!({
        "foreign_id": crate::video_link::link_identity(&effective_url),
        "title": parsed.title,
        "yield": recipe_yield,
        "prep_time_minutes": parsed.prep_time_minutes,
        "cook_time_minutes": parsed.cook_time_minutes,
        "note": parsed.note,
        "main_photo": main_photo,
        "source": { "text": parsed.source_text, "link": effective_url },
        "nutrition": nutrition,
        "ingredients": ingredients,
        "steps": steps,
    });

    let report = core.import(
        caller,
        crate::jobs::LINK_SOURCE,
        &[candidate],
        landing(&input),
        progress,
    )?;
    if has_runner && !parsed.found_recipe {
        return core.hand_link_to_agent(
            caller,
            report,
            &effective_url,
            input["shared_words"].as_str(),
        );
    }
    Ok(report)
}

/// A page's own article read the way a paste is (#301), or nothing where
/// that made no recipe: no text, more text than a paste may be, or no line
/// above the split that is an Ingredient Line rather than a heading.
fn read_page_text(html: &str) -> Option<crate::pasting::Paste> {
    let text = crate::page_text::main_text(html)?;
    if text.len() > crate::pasting::LONGEST_PASTE {
        return None;
    }
    let paste = crate::pasting::read_paste(&text);
    paste.has_ingredient_lines().then_some(paste)
}

/// What importing a Share Link would do, before it does it (#170): the page
/// the Share Link page's **Import this recipe** opens asks this first, and
/// imports with `import_bundle` and the `upload_id` it answers.
///
/// The recipe file is reached exactly as `import_web_link` reaches it — this
/// instance's own link locally, another Kamosu's through the guarded client —
/// so anything that could be imported can be previewed, and nothing else. Who
/// shared it is read the same way: from this instance's own Share Link, or
/// from the far page, which names them for exactly this.
pub fn preview_shared_recipe(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let url = input
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("preview_shared_recipe takes { url }"))?;
    let caller = caller_of(invocation)?;
    let not_shared = || {
        OpError::bad_request(
            "this address is not a Kamosu Share Link, so there is no shared recipe to import",
        )
    };
    let link = crate::web_import::share_link(url).ok_or_else(not_shared)?;
    if let Some(progress) = invocation.job.as_ref() {
        progress.report(0, None, "asking for the recipe file".to_string());
    }
    let bytes = shared_recipe_file(core, &link)?.ok_or_else(not_shared)?;
    let shared_by = match core.read_shared_recipe(&link.token, None) {
        Ok(shared) => shared["shared_by"].as_str().map(str::to_string),
        Err(_) => crate::web_import::fetch_shared_by(&link.page_url),
    };
    core.preview_shared_bundle(caller, &bytes, shared_by.as_deref())
}

/// The recipe file behind an address shaped like a Share Link, or `None` when
/// it is not one after all and should be read as a web page (#169). A link
/// that hands over nothing is an error, in the words its page uses: the Core's
/// here, the far page's from another Kamosu, which is the same sentence. One
/// whose recipe file got no answer is an error too, unless its page opens and
/// is not Kamosu's: read as a page, a shared recipe would lose its History
/// (#856).
fn shared_recipe_file(
    core: &Core,
    link: &crate::web_import::ShareLink,
) -> Result<Option<Vec<u8>>, OpError> {
    match core.read_shared_recipe(&link.token, None) {
        Ok(_) => {
            return core
                .shared_bundle_here(&link.token)
                .map(|written| Some(written.bytes))
                .map_err(|e| match e.kind {
                    // Ended: refused, as a far Kamosu's answer would be.
                    crate::core::ErrorKind::NotFound => OpError::bad_request(e.to_sentence()),
                    _ => e,
                });
        }
        Err(e) if e.kind == crate::core::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    match crate::web_import::fetch_shared_recipe(&link.bundle_url)? {
        crate::web_import::SharedRecipe::Bundle(bytes) => Ok(Some(bytes)),
        crate::web_import::SharedRecipe::Refused(said) => Err(OpError::bad_request(said)),
        crate::web_import::SharedRecipe::NotAShareLink => Ok(None),
        crate::web_import::SharedRecipe::NoAnswer(e) => {
            match crate::web_import::fetch_page(&link.page_url) {
                Ok(crate::web_import::Page::Read { html, .. })
                    if !html.contains(crate::share_page::SHARE_PAGE_MARK) =>
                {
                    Ok(None)
                }
                _ => Err(e),
            }
        }
    }
}

pub fn rename_version(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request("rename_version takes { branch_id, sequence, name }")
        })?;
    let sequence = input
        .get("sequence")
        .and_then(Value::as_i64)
        .ok_or_else(|| {
            OpError::bad_request("rename_version takes { branch_id, sequence, name }")
        })?;
    if !input
        .get("name")
        .is_some_and(|v| v.is_string() || v.is_null())
    {
        return Err(OpError::bad_request(
            "rename_version takes { branch_id, sequence, name }",
        ));
    }
    let name = input.get("name").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    let stored = core.rename_version(&caller.person_id, branch_id, sequence, name)?;
    Ok(json!({ "name": stored }))
}

/// The base64 fallback for a Door that cannot carry raw bytes (ADR 0001). A
/// browser instead calls the out-of-band `POST /api/photographs`; both reach
/// the identical `Core::store_photograph`.
pub fn upload_photograph(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let data = input.get("data").and_then(Value::as_str).ok_or_else(|| {
        OpError::bad_request("upload_photograph takes { data } — the picture, base64-encoded")
    })?;
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| OpError::bad_request(format!("data is not valid base64: {e}")))?;
    core.upload_photograph(caller_of(invocation)?, &bytes)
}

/// Ask for the orphan sweep now rather than waiting for the daily one (#46).
///
/// The sweep takes no arguments and reads nothing from the caller: what it
/// deletes is decided entirely by what the Versions point at. The Operator
/// permission is about who may cause the work, never about what it does.
pub fn sweep_photographs(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.sweep_photographs()
}

/// Take a Backup now (#78). The archive itself never travels through here:
/// this answers what was written and what the instance now holds, and the
/// bytes are fetched out of band at `GET /api/backups/<name>`.
pub fn take_backup(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    core.take_backup(invocation.job.as_ref())
}

/// What Backups this instance holds (#78).
pub fn list_backups(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.list_backups()
}

/// Say a restore is settled, so the rotation of Backups carries on (#837).
pub fn resume_backups(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.resume_backups(caller_of(invocation)?)
}

pub fn search_recipes(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let query = input.get("query").and_then(Value::as_str);
    let kitchen_id = input.get("kitchen_id").and_then(Value::as_str);
    let cookbook_id = input.get("cookbook_id").and_then(Value::as_str);
    let mine = input.get("mine").and_then(Value::as_bool).unwrap_or(false);
    let tag_id = input.get("tag_id").and_then(Value::as_str);
    let cooking: Vec<&str> = input
        .get("cooking")
        .and_then(Value::as_array)
        .map(|held| held.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let caller = caller_of(invocation)?;
    core.search_recipes(
        &caller.person_id,
        query,
        kitchen_id,
        cookbook_id,
        mine,
        tag_id,
        &cooking,
    )
}

/// Home's computed shelves (#64). Like the diary it takes no input: whose Home
/// is not a question, and a `person_id` here would be a permission question
/// wearing a parameter's clothes.
pub fn home_shelves(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.home_shelves(&caller.person_id)
}

pub fn note_recipe_opened(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("note_recipe_opened takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.note_recipe_opened(&caller.person_id, branch_id)
}

pub fn get_recipe(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_recipe takes { branch_id, wanted_yield? }"))?;
    let caller = caller_of(invocation)?;
    core.get_recipe(caller, branch_id, input.get("wanted_yield"))
}

/// Receive a Bundle (#67), landed in the caller's own Cookbook as a Job
/// answering the Import Report.
///
/// The file arrives one of two ways, both carrying the same bytes to the same
/// reader (ADR 0001), and the pair is `import_crouton`'s (#69, #93):
/// `upload_id` names a file already sent out of band to `POST /api/uploads`,
/// which is how a browser sends one recipe's worth of photographs; `data`
/// carries it base64-encoded, the fallback for a Door that can send nothing but
/// JSON. A staged upload is used once — deleted whatever the import's outcome,
/// so a retry sends the file again.
pub fn import_bundle(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    const USAGE: &str = "import_bundle takes { upload_id } or { data }: the Bundle's zip \
                       sent to POST /api/uploads, or base64-encoded";
    let caller = caller_of(invocation)?;
    let progress = invocation.job.as_ref();
    // Neither of these is read into memory (#538): a staged file that does
    // not start as a zip does is answered as any unreadable Bundle is, from
    // its first bytes alone, and one larger than a Bundle may unpack to is
    // refused by `sent_file` from its size.
    if let (Some(upload_id), None) = (
        input.get("upload_id").and_then(Value::as_str),
        input.get("data"),
    ) {
        let head = core.staged_upload_head(&caller.person_id, upload_id, 4)?;
        if !crate::bundles::looks_like_a_zip(&head) {
            core.forget_staged_upload(&caller.person_id, upload_id);
            return core.import_bundle(caller, &head, landing(&input), progress);
        }
    }
    let bytes = sent_file(
        core,
        caller,
        &input,
        USAGE,
        Some(crate::bundles::MOST_IN_ALL),
    )?;
    core.import_bundle(caller, &bytes, landing(&input), progress)
}

/// Bring in a Crouton export (#69) — the whole library as a zip of `.crumb`
/// files, or one `.crumb`. The file arrives one of two ways, both carrying the
/// same bytes to the same reader (ADR 0001): `upload_id` names a file already
/// sent out of band to `POST /api/uploads`, which is how a browser sends a
/// 114 MB library; `data` carries it base64-encoded, the fallback for a Door
/// that can send nothing but JSON. A staged upload is used once: it is deleted
/// whatever the import's outcome, so a retry sends the file again.
pub fn import_crouton(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const USAGE: &str = "import_crouton takes { upload_id } or { data }: the export \
                       sent to POST /api/uploads, or base64-encoded";
    let caller = caller_of(invocation)?;
    let progress = invocation.job.as_ref();
    with_handed_file(
        core,
        caller,
        &input,
        USAGE,
        |_| false,
        |handed| {
            handed
                .open()
                .map_err(|e| OpError::internal(format!("cannot open the upload: {e}")))
                .and_then(crate::crouton::Export::open)
                .and_then(|export| core.import_crouton(caller, export, landing(&input), progress))
        },
    )
}

/// Bring in an export from another recipe app (#412), whichever app's
/// reader knows it. The file arrives the two ways `import_crouton`'s does
/// (ADR 0001), and a staged upload is used once: deleted whatever the
/// outcome, a refusal included, so a retry sends the file again. A Mealie
/// backup whose household is still to be chosen is the one exception (#418):
/// its upload is kept for the call that names one, and swept a day later
/// where none comes.
pub fn import_from_another_app(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    const USAGE: &str = "import_from_another_app takes { upload_id } or { data }: the \
                       export sent to POST /api/uploads, or base64-encoded";
    let caller = caller_of(invocation)?;
    let progress = invocation.job.as_ref();
    let household = input.get("mealie_household").and_then(Value::as_str);
    with_handed_file(
        core,
        caller,
        &input,
        USAGE,
        |answer| answer.get("which_household").is_some(),
        |handed| {
            let handed = handed.in_household(household);
            let mut answer =
                core.import_from_another_app(caller, &handed, landing(&input), progress)?;
            // The upload kept for the answer, so whoever reads the Job later,
            // the Report page among them, can name a household.
            if let (Some(question), Some(upload_id)) =
                (answer.get_mut("which_household"), input.get("upload_id"))
            {
                question["upload_id"] = upload_id.clone();
            }
            Ok(answer)
        },
    )
}

/// What has been brought in from outside, by source, with every arrival (#108).
pub fn list_imports(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.list_imports(&caller.person_id)
}

/// Everything the caller sent to the agent, and how each ended (#463).
pub fn list_agent_jobs(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.list_agent_jobs(caller_of(invocation)?)
}

/// Throw an Import's ledger away whole (ADR 0025); every recipe it made stays.
pub fn forget_import(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let import_id = input
        .get("import_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("forget_import takes { import_id }"))?;
    let caller = caller_of(invocation)?;
    core.forget_import(&caller.person_id, import_id)
}

/// Write a Bundle of one recipe and say where to fetch it (#66, ADR 0020).
pub fn export_bundle(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("export_bundle takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.export_bundle(&caller.person_id, branch_id)
}

/// Set a Sheet of one recipe as this Person sees it (#75, ADR 0023).
pub fn make_sheet(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("make_sheet takes { branch_id, wanted_yield? }"))?;
    let caller = caller_of(invocation)?;
    core.make_sheet(
        &caller.person_id,
        branch_id,
        input.get("wanted_yield"),
        invocation.job.as_ref(),
    )
}

/// Set a Sheet of what a Share Link shows, for whoever holds it (#75).
pub fn make_shared_sheet(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let token = input
        .get("token")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("make_shared_sheet takes { token }"))?;
    core.make_shared_sheet(
        token,
        input.get("language").and_then(Value::as_str),
        input.get("locale").and_then(Value::as_str),
        invocation.job.as_ref(),
    )
}

pub fn set_reading(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "set_reading takes { branch_id, line_index, amount?, unit?, target?, lineage_id? }",
            )
        })?;
    let line_index = input
        .get("line_index")
        .and_then(Value::as_i64)
        .ok_or_else(|| {
            OpError::bad_request(
                "set_reading takes { branch_id, line_index, amount?, unit?, target?, lineage_id? }",
            )
        })?;
    let amount = input.get("amount").and_then(Value::as_str);
    let unit = input.get("unit").and_then(Value::as_str);
    let target = input.get("target").and_then(Value::as_str);
    let lineage_id = input.get("lineage_id").and_then(Value::as_str);
    let shown = input.get("version_id").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.set_reading(
        caller,
        branch_id,
        shown,
        line_index,
        Reading {
            amount,
            unit,
            target,
            lineage_id,
        },
    )
}

pub fn set_step_uses(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let shape = || OpError::bad_request("set_step_uses takes { branch_id, step_index, uses }");
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(shape)?;
    let step_index = input
        .get("step_index")
        .and_then(Value::as_i64)
        .ok_or_else(shape)?;
    let uses = match input.get("uses") {
        Some(Value::Array(lines)) => Some(
            lines
                .iter()
                .map(Value::as_i64)
                .collect::<Option<Vec<i64>>>()
                .ok_or_else(shape)?,
        ),
        Some(Value::Null) => None,
        _ => return Err(shape()),
    };
    let shown = input.get("version_id").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.set_step_uses(caller, branch_id, shown, step_index, uses)
}

pub fn start_attempt(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "start_attempt takes { branch_id, version_id?, attempt_id?, started_at?, lineage_id?, finished_at? }",
            )
        })?;
    let version_id = input.get("version_id").and_then(Value::as_str);
    let attempt_id = input.get("attempt_id").and_then(Value::as_str);
    let started_at = input.get("started_at").and_then(Value::as_str);
    let lineage_id = input.get("lineage_id").and_then(Value::as_str);
    let finished_at = input.get("finished_at").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.start_attempt(
        &caller.person_id,
        branch_id,
        version_id,
        attempt_id,
        started_at,
        lineage_id,
        finished_at,
    )
}

pub fn get_thread(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_thread takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.get_thread(caller, branch_id)
}

// ── Share Links (#65, ADR 0026, ADR 0018) ────────────────────────────────────

pub fn share_recipe(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("share_recipe takes { branch_id, public_address? }"))?;
    let address = input.get("public_address").and_then(Value::as_str);
    core.share_recipe(caller_of(invocation)?, branch_id, address)
}

pub fn end_share_link(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("end_share_link takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.end_share_link(&caller.person_id, branch_id)
}

pub fn get_share_link(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_share_link takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.get_share_link(&caller.person_id, branch_id)
}

/// Where this instance says it is reachable from outside (#103). The read
/// half of `set_public_address`, so the screen that changes it can show what
/// it is changing.
pub fn get_public_address(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let mut answer = core.get_public_address()?;
    // What moving the address would strand: passkeys work at one address
    // alone (#370).
    answer["passkeys"] = json!(core.passkeys_here()?);
    Ok(answer)
}

pub fn set_public_address(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let address = input
        .get("public_address")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("set_public_address takes { public_address }"))?;
    core.set_public_address(caller_of(invocation)?, address)
}

/// What the Share Link page consumes. Public: holding the token is the whole
/// of the permission, so there is no Caller to resolve here at all.
pub fn read_shared_recipe(
    core: &Core,
    _invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let token = input
        .get("token")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("read_shared_recipe takes { token, measures? }"))?;
    // The Catalogue's schema already holds `measures` to `metric` or `us`.
    let measures = input
        .get("measures")
        .and_then(Value::as_str)
        .and_then(crate::units::Measures::picked);
    core.read_shared_recipe(token, measures)
}

pub fn branch_point(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "branch_point takes { branch_a_id, branch_b_id }";
    let branch_a_id = input
        .get("branch_a_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let branch_b_id = input
        .get("branch_b_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.branch_point(&caller.person_id, branch_a_id, branch_b_id)
}

pub fn divergence(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "divergence takes { branch_id, other_branch_id }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let other_branch_id = input
        .get("other_branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.divergence(&caller.person_id, branch_id, other_branch_id)
}

pub fn changed_since(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "changed_since takes { branch_id, version_id }";
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let version_id = input
        .get("version_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.changed_since(&caller.person_id, branch_id, version_id)
}

pub fn advance_attempt(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "advance_attempt takes { attempt_id, current_step_index?, \
                 ticked_ingredients?, ticked_rests?, cooking_yield? }";
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let current_step_index = input.get("current_step_index").and_then(Value::as_i64);
    let ticked_ingredients = match input.get("ticked_ingredients") {
        None => None,
        Some(Value::Array(items)) => {
            let indices = items
                .iter()
                .map(|item| item.as_i64().ok_or_else(|| OpError::bad_request(takes)))
                .collect::<Result<Vec<i64>, OpError>>()?;
            Some(indices)
        }
        Some(_) => return Err(OpError::bad_request(takes)),
    };
    let ticked_rests = match input.get("ticked_rests") {
        None => None,
        Some(Value::Array(items)) => {
            let rests = items
                .iter()
                .map(|item| {
                    item["step_index"]
                        .as_i64()
                        .zip(item["ingredient_index"].as_i64())
                        .map(|(step_index, ingredient_index)| crate::core::TickedRest {
                            step_index,
                            ingredient_index,
                        })
                        .ok_or_else(|| OpError::bad_request(takes))
                })
                .collect::<Result<Vec<_>, OpError>>()?;
            Some(rests)
        }
        Some(_) => return Err(OpError::bad_request(takes)),
    };
    let cooking_yield = input.get("cooking_yield");
    let caller = caller_of(invocation)?;
    core.advance_attempt(
        &caller.person_id,
        attempt_id,
        crate::core::AttemptMove {
            current_step_index,
            ticked_ingredients: ticked_ingredients.as_deref(),
            ticked_rests: ticked_rests.as_deref(),
            cooking_yield,
        },
        written_at(&input),
    )
}

pub fn finish_attempt(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "finish_attempt takes { attempt_id, note?, rating?, photographs? }",
            )
        })?;
    let caller = caller_of(invocation)?;
    core.finish_attempt(
        &caller.person_id,
        attempt_id,
        judgement(&input),
        written_at(&input),
    )
}

/// What finishing or correcting a cooking says, as `finish_attempt` and
/// `edit_attempt` both take it.
fn judgement(input: &Value) -> crate::core::Judgement<'_> {
    crate::core::Judgement {
        note: input.get("note"),
        rating: input.get("rating"),
        photographs: input.get("photographs"),
        add_photographs: input.get("add_photographs"),
    }
}

/// When a write was made, where a phone that held it offline says (#77).
fn written_at(input: &Value) -> Option<&str> {
    input.get("written_at").and_then(Value::as_str)
}

pub fn edit_attempt(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request(
                "edit_attempt takes { attempt_id, note?, rating?, photographs?, add_photographs? }",
            )
        })?;
    let caller = caller_of(invocation)?;
    core.edit_attempt(
        &caller.person_id,
        attempt_id,
        judgement(&input),
        written_at(&input),
    )
}

/// Make a picture taken while cooking the recipe's Main Photo or a Step's
/// photo (#59) — an ordinary edit making a Version, never a special move.
pub fn promote_attempt_photograph(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "promote_attempt_photograph takes { attempt_id, photograph_id, \
                 branch_id, step_index?, change_note? }";
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let photograph_id = input
        .get("photograph_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let step_index = match input.get("step_index") {
        None | Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_i64()
                .filter(|index| *index >= 0)
                .ok_or_else(|| OpError::bad_request("step_index must be zero or more"))?,
        ),
    };
    let change_note = input.get("change_note").and_then(Value::as_str);
    let caller = caller_of(invocation)?;
    core.promote_attempt_photograph(
        caller,
        attempt_id,
        photograph_id,
        branch_id,
        step_index,
        change_note,
    )
}

pub fn set_as_cooked(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "set_as_cooked takes { attempt_id, as_cooked }, where as_cooked is \
                 the whole recipe as it was cooked, or null";
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    // Required by the declaration, so the Core's dispatch has already refused
    // an input without it (#85). Absent and explicitly null mean the same
    // thing here — this cooking followed the recipe.
    let as_cooked = input.get("as_cooked");
    let caller = caller_of(invocation)?;
    core.set_as_cooked(&caller.person_id, attempt_id, as_cooked, written_at(&input))
}

pub fn decline_promotion(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "decline_promotion takes { attempt_id, declined }";
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let declined = input
        .get("declined")
        .and_then(Value::as_bool)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.decline_promotion(&caller.person_id, attempt_id, declined)
}

pub fn promote_as_cooked(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "promote_as_cooked takes { attempt_id, branch_id, name?, change_note? }";
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.promote_as_cooked(
        caller,
        attempt_id,
        branch_id,
        input.get("name").and_then(Value::as_str),
        input.get("change_note").and_then(Value::as_str),
    )
}

/// Take one Branch off the shelf for good (#120). The Lineage's other
/// Branches, and every Attempt ever cooked from it, are untouched.
pub fn delete_recipe(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("delete_recipe takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.delete_recipe(caller, branch_id)?;
    Ok(json!({ "deleted": true }))
}

pub fn delete_attempt(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let attempt_id = input
        .get("attempt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("delete_attempt takes { attempt_id, written_at? }"))?;
    let caller = caller_of(invocation)?;
    let deleted = core.delete_attempt(&caller.person_id, attempt_id, written_at(&input))?;
    Ok(json!({ "deleted": deleted }))
}

pub fn get_current_attempt(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let lineage_id = input
        .get("lineage_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_current_attempt takes { lineage_id }"))?;
    let caller = caller_of(invocation)?;
    core.get_current_attempt(&caller.person_id, lineage_id)
}

/// The cooking diary (#60). It takes no input because there is no whose to
/// ask: a diary is the caller's own, and a `person_id` here would be a
/// permission question wearing a parameter's clothes.
pub fn list_attempts(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.list_attempts(&caller.person_id)
}

pub fn list_foods(core: &Core, invocation: &Invocation, _input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    Ok(json!({ "foods": core.list_foods(&caller.person_id)? }))
}

pub fn get_food(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let food_id = input
        .get("food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("get_food takes { food_id }"))?;
    let caller = caller_of(invocation)?;
    core.get_food(&caller.person_id, food_id)
}

pub fn set_food_names(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "set_food_names takes { food_id, language, names }";
    let food_id = input
        .get("food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let language = input
        .get("language")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let names = input
        .get("names")
        .and_then(Value::as_array)
        .ok_or_else(|| OpError::bad_request(takes))?
        .iter()
        .map(|name| name.as_str().ok_or_else(|| OpError::bad_request(takes)))
        .collect::<Result<Vec<_>, _>>()?;
    let caller = caller_of(invocation)?;
    core.set_food_names(&caller.person_id, food_id, language, &names)
}

pub fn set_food_cup_weight(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let food_id = input
        .get("food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            OpError::bad_request("set_food_cup_weight takes { food_id, cup_weight_grams }")
        })?;
    if !input
        .get("cup_weight_grams")
        .is_some_and(|v| v.is_number() || v.is_null())
    {
        return Err(OpError::bad_request(
            "set_food_cup_weight takes { food_id, cup_weight_grams }",
        ));
    }
    let cup_weight_grams = input.get("cup_weight_grams").and_then(Value::as_f64);
    let caller = caller_of(invocation)?;
    core.set_food_cup_weight(&caller.person_id, food_id, cup_weight_grams)
}

pub fn list_merge_suggestions(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    Ok(json!({ "suggestions": core.list_merge_suggestions(&caller.person_id)? }))
}

pub fn preview_food_merge(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let takes = "preview_food_merge takes { survivor_food_id, absorbed_food_id }";
    let survivor_food_id = input
        .get("survivor_food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let absorbed_food_id = input
        .get("absorbed_food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let caller = caller_of(invocation)?;
    core.preview_food_merge(&caller.person_id, survivor_food_id, absorbed_food_id)
}

pub fn merge_food(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let takes = "merge_food takes { survivor_food_id, absorbed_food_id, ingredient_lines, \
                 cup_weight_grams? }";
    let survivor_food_id = input
        .get("survivor_food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    let absorbed_food_id = input
        .get("absorbed_food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(takes))?;
    // The figure preview_food_merge announced, said back: a Merge cannot be
    // undone, so it may not be reached without having read what it moves.
    let ingredient_lines = input
        .get("ingredient_lines")
        .and_then(Value::as_i64)
        .ok_or_else(|| OpError::bad_request(takes))?;
    if !input
        .get("cup_weight_grams")
        .is_none_or(|v| v.is_number() || v.is_null())
    {
        return Err(OpError::bad_request(takes));
    }
    let cup_weight_grams = input.get("cup_weight_grams").and_then(Value::as_f64);
    let caller = caller_of(invocation)?;
    core.merge_food(
        &caller.person_id,
        survivor_food_id,
        absorbed_food_id,
        ingredient_lines,
        cup_weight_grams,
    )
}

pub fn delete_food(core: &Core, _invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let food_id = input
        .get("food_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("delete_food takes { food_id }"))?;
    core.delete_food(food_id)?;
    Ok(json!({ "deleted": true }))
}

// ── Meaning Search (#63, ADR 0029) ───────────────────────────────────────────
//
// All six exist on every instance, whether or not that instance has a model.
// The Catalogue is the sole source of what Kamosu can do, and one that changed
// shape per server would make an agent's first question unanswerable.

pub fn meaning_search_status(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.meaning_search_status(caller_of(invocation)?)
}

pub fn accept_meaning_search_terms(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.accept_meaning_search_terms(caller_of(invocation)?)
}

pub fn decline_meaning_search(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.decline_meaning_search(caller_of(invocation)?)
}

pub fn download_meaning_model(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.download_meaning_model(invocation.job.as_ref())
}

pub fn build_meaning_index(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.build_meaning_index(invocation.job.as_ref())
}

pub fn read_ingredient_lines(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.read_ingredient_lines(invocation.job.as_ref())
}

pub fn reread_ingredient_lines(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.reread_ingredient_lines(&caller.person_id, invocation.job.as_ref())
}

pub fn turn_off_meaning_search(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.turn_off_meaning_search()
}

pub fn mint_runner_key(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("mint_runner_key takes { name }"))?;
    let key = core.mint_runner_key(Some(caller_of(invocation)?), name)?;
    Ok(json!({ "id": key.id, "name": key.name, "secret": key.secret }))
}

pub fn list_runner_keys(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    Ok(json!({ "runner_keys": core.runner_keys()? }))
}

pub fn revoke_runner_key(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let runner_key_id = input
        .get("runner_key_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("revoke_runner_key takes { runner_key_id }"))?;
    core.revoke_runner_key(Some(caller_of(invocation)?), runner_key_id)?;
    Ok(json!({ "revoked": true }))
}

pub fn runner_status(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.runner_status()
}

pub fn list_replays(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    Ok(json!({ "replays": core.replays() }))
}

pub fn get_house_notes(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.house_notes()
}

pub fn set_house_notes(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    let notes = input
        .get("notes")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("set_house_notes takes { notes }"))?;
    core.set_house_notes(caller, notes)
}

/// Your own Security Record (#371): signing in, wrong passwords at your
/// name, your passkeys, password, Access Keys and Sessions.
pub fn list_security_record(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.security_record_of(&caller_of(invocation)?.person_id)
}

/// The instance's Security Record, which every Operator reads (#371).
pub fn list_instance_security_record(
    core: &Core,
    _invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.instance_security_record()
}

pub fn ask_for_work(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let usage = || OpError::bad_request("ask_for_work takes { runner_version, ask }");
    let runner_version = input
        .get("runner_version")
        .and_then(Value::as_str)
        .ok_or_else(usage)?;
    let ask = input.get("ask").and_then(Value::as_str).ok_or_else(usage)?;
    core.ask_for_work(runner_of(invocation)?, runner_version, ask)
}

pub fn renew_hold(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let job_id = input
        .get("job_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("renew_hold takes { job_id }"))?;
    core.renew_hold(runner_of(invocation)?, job_id)
}

pub fn report_on_job(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let usage =
        || OpError::bad_request("report_on_job takes { job_id, outcome, reason?, report? }");
    let job_id = input
        .get("job_id")
        .and_then(Value::as_str)
        .ok_or_else(usage)?;
    let outcome = input
        .get("outcome")
        .and_then(Value::as_str)
        .and_then(jobs::AgentOutcome::named)
        .ok_or_else(usage)?;
    let reason = input.get("reason").and_then(Value::as_str);
    core.report_on_job(
        runner_of(invocation)?,
        job_id,
        outcome,
        reason,
        input.get("report"),
    )?;
    Ok(json!({ "reported": true }))
}

fn runner_of(invocation: &Invocation) -> Result<&RunnerCaller, OpError> {
    invocation
        .runner()
        .ok_or_else(|| OpError::unauthorized("this Operation requires a Runner Key"))
}

/// The Cookbook a create or an Import names to land in, where it names one
/// (#302). Whether the caller may is the Core's to say.
fn landing(input: &Value) -> Option<&str> {
    input.get("cookbook_id").and_then(Value::as_str)
}

pub fn make_calendar_link(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.make_calendar_link(caller_of(invocation)?)
}

pub fn get_calendar_link(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.get_calendar_link(&caller_of(invocation)?.person_id)
}

pub fn end_calendar_link(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    core.end_calendar_link(caller_of(invocation)?)
}

fn caller_of(invocation: &Invocation) -> Result<&Caller, OpError> {
    invocation.caller().ok_or_else(|| {
        OpError::unauthorized("this Operation requires a Credential naming a Person")
    })
}
/// A demonstration Job, present only in test builds (`--features test-jobs`).
/// It walks a few progress ticks slowly enough to watch, then finishes — or
/// fails on purpose, so both endings are provable through real Doors.
#[cfg(feature = "test-jobs")]
pub fn probe_job(_core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let steps = input
        .get("steps")
        .and_then(Value::as_u64)
        .unwrap_or(3)
        .clamp(1, 60);
    let delay_ms = input
        .get("delay_ms")
        .and_then(Value::as_u64)
        .unwrap_or(100)
        .clamp(1, 500);
    let fail = input.get("fail").and_then(Value::as_bool).unwrap_or(false);
    // Where the ticks stop, if before the last step: a Job that ends without
    // reporting its last step, as a Backup does (#155).
    let stop_after = input
        .get("stop_after")
        .and_then(Value::as_u64)
        .unwrap_or(steps)
        .min(steps);
    let without_total = input
        .get("without_total")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let job = invocation
        .job
        .as_ref()
        .ok_or_else(|| OpError::internal("probe_job can only run as a Job"))?;

    for done in 1..=steps {
        std::thread::sleep(std::time::Duration::from_millis(delay_ms));
        if done > stop_after {
            continue;
        }
        if without_total {
            job.report(done, None, format!("tick {done}"));
        } else {
            job.report(done, Some(steps), format!("tick {done} of {steps}"));
        }
    }

    if fail {
        return Err(OpError::bad_request(
            "the probe was asked to fail, and failed",
        ));
    }

    Ok(json!({ "steps": steps, "message": "finished" }))
}

// ── The Shopping List (#73, ADR 0024) ────────────────────────────────────────
//
// Every one of these answers the whole list. The choosing is what is stored;
// the rows are worked out from it on every read and kept nowhere, so the list
// a change produced is the only honest thing to hand back.

pub fn get_shopping_list(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.shopping_list(&caller.person_id)
}

pub fn shopping_basis(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("shopping_basis takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.shopping_basis(&caller.person_id, branch_id)
}

pub fn shopping_list_as_text(
    core: &Core,
    invocation: &Invocation,
    _input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.shopping_list_as_text(&caller.person_id)
}

pub fn empty_shopping_list(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    // Shape is checked against the declaration before this runs (#85).
    let holds = input.get("holds").map(|holds| {
        let ids = |key: &str| -> Vec<String> {
            holds[key]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|id| id.as_str().map(str::to_string))
                .collect()
        };
        crate::core::Holds {
            branch_ids: ids("branch_ids"),
            item_ids: ids("item_ids"),
        }
    });
    core.empty_shopping_list(&caller.person_id, holds.as_ref(), written_at(&input))
}

/// The sends of the plan a late write was pressed before (#975).
fn beside_sends(input: &Value) -> Result<crate::core::BesideSends<'_>, OpError> {
    let before_sends: Vec<&str> = input
        .get("before_sends")
        .and_then(Value::as_array)
        .map(|ids| ids.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    // A name no send can have would add nothing and say nothing.
    if !before_sends
        .iter()
        .all(|id| crate::core::is_minted_send_id(id))
    {
        return Err(OpError::bad_request(
            "each of before_sends must be ss_ followed by sixteen lower-case hex digits",
        ));
    }
    Ok(crate::core::BesideSends {
        before_sends,
        listed_before: input.get("listed_before").and_then(Value::as_bool),
    })
}

pub fn add_to_shopping_list(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("add_to_shopping_list takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.add_to_shopping_list(
        &caller.person_id,
        branch_id,
        input.get("shopping_yield"),
        &beside_sends(&input)?,
        written_at(&input),
    )
}

pub fn remove_from_shopping_list(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("remove_from_shopping_list takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.remove_from_shopping_list(&caller.person_id, branch_id, written_at(&input))
}

pub fn set_shopping_yield(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let branch_id = input
        .get("branch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("set_shopping_yield takes { branch_id }"))?;
    let caller = caller_of(invocation)?;
    core.set_shopping_yield(
        &caller.person_id,
        branch_id,
        input.get("shopping_yield"),
        &beside_sends(&input)?,
        written_at(&input),
    )
}

pub fn add_loose_item(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let text = input
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("add_loose_item takes { text }"))?;
    let caller = caller_of(invocation)?;
    core.add_loose_item(
        &caller.person_id,
        text,
        input.get("item_id").and_then(Value::as_str),
        written_at(&input),
    )
}

pub fn remove_loose_item(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let item_id = input
        .get("item_id")
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request("remove_loose_item takes { item_id }"))?;
    let caller = caller_of(invocation)?;
    core.remove_loose_item(&caller.person_id, item_id, written_at(&input))
}

// ── The Meal Plan (#486, ADR 0058) ───────────────────────────────────────────
//
// Each write answers the Planned Meal it wrote, as it now stands, or null where
// there is none: a plan is read a week at a time, so there is no one whole to
// hand back as the Shopping List does.

/// A string field every caller of these must send.
fn required<'a>(input: &'a Value, field: &str, operation: &str) -> Result<&'a str, OpError> {
    input
        .get(field)
        .and_then(Value::as_str)
        .ok_or_else(|| OpError::bad_request(format!("{operation} takes {{ {field} }}")))
}

pub fn get_meal_plan(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.meal_plan(
        &caller.person_id,
        required(&input, "from", "get_meal_plan")?,
        required(&input, "to", "get_meal_plan")?,
        input.get("time_zone").and_then(Value::as_str),
    )
}

pub fn plan_recipe(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.plan_recipe(
        &caller.person_id,
        required(&input, "branch_id", "plan_recipe")?,
        place(&input)?,
        input.get("planned_yield"),
        input.get("planned_meal_id").and_then(Value::as_str),
        written_at(&input),
    )
}

/// Where a plan write puts its meal: `day` or `week`, exactly one (#487).
fn place(input: &Value) -> Result<crate::core::Place<'_>, OpError> {
    crate::core::Place::from_input(
        input.get("day").and_then(Value::as_str),
        input.get("week").and_then(Value::as_str),
    )
}

pub fn plan_words(core: &Core, invocation: &Invocation, input: Value) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.plan_words(
        &caller.person_id,
        required(&input, "words", "plan_words")?,
        place(&input)?,
        input.get("planned_meal_id").and_then(Value::as_str),
        written_at(&input),
    )
}

pub fn set_planned_words(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.set_planned_words(
        &caller.person_id,
        required(&input, "planned_meal_id", "set_planned_words")?,
        required(&input, "words", "set_planned_words")?,
        written_at(&input),
    )
}

pub fn move_planned_meal(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.move_planned_meal(
        &caller.person_id,
        required(&input, "planned_meal_id", "move_planned_meal")?,
        place(&input)?,
        input.get("position").and_then(Value::as_i64),
        written_at(&input),
    )
}

pub fn set_planned_yield(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.set_planned_yield(
        &caller.person_id,
        required(&input, "planned_meal_id", "set_planned_yield")?,
        input.get("planned_yield"),
        written_at(&input),
    )
}

pub fn send_to_shopping_list(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    let dates = |field: &str| {
        input
            .get(field)
            .and_then(Value::as_array)
            .map(|dates| dates.iter().filter_map(Value::as_str).collect::<Vec<_>>())
            .unwrap_or_default()
    };
    core.send_to_shopping_list(
        &caller.person_id,
        &dates("days"),
        &dates("weeks"),
        &dates("any_day_of"),
        input.get("send_id").and_then(Value::as_str),
        written_at(&input),
    )
}

pub fn remove_planned_meal(
    core: &Core,
    invocation: &Invocation,
    input: Value,
) -> Result<Value, OpError> {
    let caller = caller_of(invocation)?;
    core.remove_planned_meal(
        &caller.person_id,
        required(&input, "planned_meal_id", "remove_planned_meal")?,
        written_at(&input),
    )
}

//! The MCP door: built by walking the Catalogue, like the web door.
//!
//! Speaks MCP revision `2026-07-28` only — stateless, no handshake. A legacy
//! `initialize` receives a courteous error naming the version this door speaks,
//! and `server/discover`, which that revision requires of every server, says
//! the same thing to a modern client before it asks for anything else (#143).
//! Every other request must carry the headers and `_meta` fields that revision
//! requires, and one missing any is refused with a message naming what to
//! send (#144).
//!
//! It carries the standard long-running-task extension
//! (`io.modelcontextprotocol/tasks`): asking for an Operation declared `Kind::Job`
//! answers a `CreateTaskResult`, whose taskId is Kamosu's job id, and the client
//! polls `tasks/get` until the work ends. A client that did not declare the
//! extension gets the Job's ordinary `{ job_id }` instead and polls `get_job`
//! (#146). Underneath, the tasks path is decoration over ordinary Operations —
//! every poll reads through `get_job`, exactly what the web door serves, so
//! watching slow work is never a feature of one Door alone.
//!
//! It answers no web page: a request carrying an `Origin` header is refused
//! before anything else about it is read (#145). A request with no Credential,
//! or one naming nobody, has had its body read as a stranger's, small and
//! soon, before it reaches this door (`admission::meet`, #368).

use std::sync::Arc;

use axum::extract::rejection::JsonRejection;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{Value, json};

use crate::catalogue;
use crate::core::{Core, ErrorKind};
use crate::jobs;
use crate::{MCP_PROTOCOL_VERSION, MCP_TASKS_EXTENSION, web_door};

/// Build the MCP door from the Catalogue: one stateless route whose listing is
/// the Catalogue itself.
pub fn router(core: Arc<Core>) -> Router {
    Router::new()
        .route(
            "/mcp",
            post(handle).layer(middleware::from_fn(refuse_any_origin)),
        )
        .with_state(core)
}

/// A refusal made before this door read the request (#368): a stranger's body
/// too large or too slow. Nothing of the request was read, so it names no id.
pub fn refusal_before_reading(status: StatusCode, sentence: &str) -> Response {
    send_error(
        status,
        None,
        json_rpc_error(-32600, format!("Invalid Request: {sentence}")),
    )
}

/// The revision requires every server to validate `Origin` against DNS
/// rebinding, and the set this door accepts is empty. Nothing Kamosu serves
/// calls `/mcp`, and a rebound page's `Origin` always matches the request's
/// own `Host`, so no value is worth trusting. A layer rather than a check in
/// `handle`, because "all incoming connections" includes a body the handler's
/// extractor would refuse first. Transport validation, not authorisation: no
/// Credential is read, so no permission check lives here.
async fn refuse_any_origin(request: Request, next: Next) -> Response {
    if !request.headers().contains_key(axum::http::header::ORIGIN) {
        return next.run(request).await;
    }
    // Nothing of the request was read, so the error names no id.
    send_error(
        StatusCode::FORBIDDEN,
        None,
        json_rpc_error(
            -32600,
            "Invalid Request: this endpoint accepts no Origin header, since it serves no web page",
        ),
    )
}

async fn handle(
    State(core): State<Arc<Core>>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> Response {
    // A body that is not JSON is a JSON-RPC parse error, never the extractor's
    // own plain-text refusal (#534). Nothing was read, so it names no id.
    let request = match body {
        Ok(Json(value)) => value,
        Err(JsonRejection::MissingJsonContentType(_)) => {
            return json_rpc_error_response(
                None,
                json_rpc_error(-32700, "Parse error: a JSON-RPC request body is required"),
            );
        }
        Err(rejection @ (JsonRejection::JsonSyntaxError(_) | JsonRejection::JsonDataError(_))) => {
            return json_rpc_error_response(
                None,
                json_rpc_error(-32700, format!("Parse error: {}", rejection.body_text())),
            );
        }
        // A body that could not be read, too large for one, was never parsed:
        // it keeps the extractor's own status, said in JSON-RPC.
        Err(rejection) => {
            return send_error(
                rejection.status(),
                None,
                json_rpc_error(
                    -32600,
                    format!("Invalid Request: {}", rejection.body_text()),
                ),
            );
        }
    };

    let id = request.get("id").cloned();
    let method = request
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    // A notification carries no id and wants no answer. None changes anything
    // at this door, so each is accepted and nothing is done.
    if id.is_none() && !method.is_empty() {
        return StatusCode::ACCEPTED.into_response();
    }
    // MCP narrows JSON-RPC here: a request's id is never null.
    if id.as_ref().is_some_and(Value::is_null) {
        return json_rpc_error_response(
            None,
            json_rpc_error(-32600, "Invalid Request: 'id' may not be null"),
        );
    }

    // The handshake is retired in this revision: requests are self-contained.
    // Answered before the metadata is read, since a legacy client sends none.
    if method == "initialize" {
        return json_rpc_error_response(id, courteous_initialize_refusal(request.get("params")));
    }
    // Checked before the headers: with no method, `Mcp-Method` has nothing to
    // mirror, and a refusal naming the header would send the client astray.
    if method.is_empty() {
        return json_rpc_error_response(
            id,
            json_rpc_error(-32600, "Invalid Request: 'method' is missing"),
        );
    }
    // Every refusal of the metadata is a 400, the -32602 for a malformed
    // `_meta` included, which is why it is not left to the code's own status.
    if let Err(fault) = check_request_metadata(&headers, &request, &method) {
        return send_error(StatusCode::BAD_REQUEST, id, fault);
    }

    let result = match method.as_str() {
        // Needs no Credential: nothing it says depends on who is asking.
        "server/discover" => Ok(server_discover()),
        "tools/list" => match tools_list(&core, &headers) {
            Ok(listing) => Ok(listing),
            // The one refusal answered with HTTP's own status: a Secret that
            // names nobody, so a client shows the key is wrong as it connects
            // rather than at its first call (#534).
            Err(refused) if refused.credential_names_nobody => {
                return send_error(
                    StatusCode::UNAUTHORIZED,
                    id,
                    json_rpc_error(
                        -32600,
                        format!("Invalid Request: {}", refused.to_sentence()),
                    ),
                );
            }
            Err(failed) => Err(json_rpc_error(-32603, failed.to_sentence())),
        },
        "tools/call" => tools_call(&core, &headers, request.get("params")),
        "tasks/get" => tasks_get(&core, &headers, request.get("params")),
        "tasks/update" => tasks_update(&core, &headers, request.get("params")),
        "tasks/cancel" => tasks_cancel(&core, &headers, request.get("params")),
        other => Err(json_rpc_error(
            -32601,
            format!("no method '{other}' at the MCP door"),
        )),
    };

    match result {
        Ok(result) => json_rpc_success(id, result),
        Err(err) => json_rpc_error_response(id, err),
    }
}

/// An `initialize` is how a legacy client asks for its own revision, so it is
/// refused as an unsupported version: the one refusal a legacy client can show
/// its person, and one a modern client recognises and does not fall back from.
fn courteous_initialize_refusal(params: Option<&Value>) -> Value {
    let requested = params
        .and_then(|params| params.get("protocolVersion"))
        .and_then(Value::as_str)
        .unwrap_or("");
    unsupported_version(
        requested,
        format!(
            "Kamosu speaks MCP revision {MCP_PROTOCOL_VERSION} only: stateless, with no \
             handshake. Send each request on its own — no initialize is needed or spoken."
        ),
    )
}

fn unsupported_version(requested: &str, message: impl Into<String>) -> Value {
    json_rpc_error_with_data(
        UNSUPPORTED_PROTOCOL_VERSION,
        message,
        json!({ "supported": [MCP_PROTOCOL_VERSION], "requested": requested }),
    )
}

/// What the revision asks of every request besides its method, checked in the
/// order a client can act on. A version this door does not speak is named
/// first, since a client on another revision sends another set of fields.
/// Then the headers, because the transport is checked before the body: each
/// one missing is named with the value to send, the body's own gaps with them,
/// so that one refusal puts a hand-written request right. Then every header
/// must agree with the body it mirrors. Last, the body's two required `_meta`
/// fields, whose absence makes it malformed: `-32602`, answered 400.
fn check_request_metadata(headers: &HeaderMap, request: &Value, method: &str) -> Result<(), Value> {
    let header = |name: &str| -> Result<Option<&str>, Value> {
        headers
            .get(name)
            .map(|value| {
                value
                    .to_str()
                    .map_err(|_| header_mismatch(format!("the {name} header is not plain text")))
            })
            .transpose()
    };
    let params = request.get("params");
    let meta = params.and_then(|params| params.get("_meta"));

    let body_version = meta
        .and_then(|meta| meta.get(PROTOCOL_VERSION_FIELD))
        .and_then(Value::as_str);
    let header_version = header("MCP-Protocol-Version")?;
    if let (Some(body), Some(header)) = (body_version, header_version)
        && body != header
    {
        return Err(header_mismatch(format!(
            "MCP-Protocol-Version header value '{header}' does not match body value '{body}'"
        )));
    }
    if let Some(requested) = body_version.or(header_version)
        && requested != MCP_PROTOCOL_VERSION
    {
        return Err(unsupported_version(
            requested,
            "Unsupported protocol version",
        ));
    }

    let named_method = header("Mcp-Method")?;
    let named = header("Mcp-Name")?;
    let body_name = name_field(method)
        .and_then(|field| params.and_then(|params| params.get(field)))
        .and_then(Value::as_str);

    // A name the body lacks is the body's fault, refused where it is read.
    let mut missing_headers = Vec::new();
    if header_version.is_none() {
        missing_headers.push(format!("MCP-Protocol-Version: {MCP_PROTOCOL_VERSION}"));
    }
    if named_method.is_none() {
        missing_headers.push(format!("Mcp-Method: {method}"));
    }
    if named.is_none()
        && let Some(body_name) = body_name
    {
        missing_headers.push(format!("Mcp-Name: {body_name}"));
    }
    let missing_meta: Vec<String> = [
        (
            PROTOCOL_VERSION_FIELD,
            body_version.is_some(),
            format!("\"{MCP_PROTOCOL_VERSION}\""),
        ),
        (
            CLIENT_CAPABILITIES_FIELD,
            meta.and_then(|meta| meta.get(CLIENT_CAPABILITIES_FIELD))
                .is_some_and(Value::is_object),
            // Empty is a whole answer: it declares no capability at all.
            "an object such as {}".to_string(),
        ),
    ]
    .into_iter()
    .filter(|(_, present, _)| !present)
    .map(|(field, _, value)| format!("{field} set to {value}"))
    .collect();

    if !missing_headers.is_empty() {
        let mut message = format!(
            "Missing required header{}: send {}",
            if missing_headers.len() == 1 { "" } else { "s" },
            missing_headers.join(", ")
        );
        if !missing_meta.is_empty() {
            message.push_str(&format!(
                ". params._meta also needs {}",
                missing_meta.join(" and ")
            ));
        }
        return Err(json_rpc_error(HEADER_MISMATCH, message));
    }

    if let Some(named) = named_method
        && named != method
    {
        return Err(header_mismatch(format!(
            "Mcp-Method header value '{named}' does not match body value '{method}'"
        )));
    }

    if let Some(named) = named {
        let named = decode_header_value(named)
            .ok_or_else(|| header_mismatch("the Mcp-Name header's Base64 does not decode"))?;
        if body_name != Some(named.as_str()) {
            return Err(header_mismatch(format!(
                "Mcp-Name header value '{named}' does not match body value '{}'",
                body_name.unwrap_or("")
            )));
        }
    }

    if !missing_meta.is_empty() {
        return Err(json_rpc_error(
            -32602,
            format!(
                "Invalid params: params._meta needs {}",
                missing_meta.join(" and ")
            ),
        ));
    }
    Ok(())
}

/// The body field a method's `Mcp-Name` header mirrors, where it has one: a
/// tool's name, or a task's id, which the tasks extension makes the name of
/// every `tasks/*` request. Only the methods this door serves are listed; the
/// behaviour suite's `complete_mcp_request` keeps its own copy, as a client
/// would.
fn name_field(method: &str) -> Option<&'static str> {
    match method {
        "tools/call" => Some("name"),
        "tasks/get" | "tasks/update" | "tasks/cancel" => Some("taskId"),
        _ => None,
    }
}

/// A header value as sent, or decoded out of the `=?base64?…?=` sentinel a
/// client uses for anything that is not plain ASCII.
fn decode_header_value(value: &str) -> Option<String> {
    use base64::Engine;
    match value
        .strip_prefix("=?base64?")
        .and_then(|rest| rest.strip_suffix("?="))
    {
        Some(encoded) => base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok()),
        None => Some(value.to_string()),
    }
}

fn header_mismatch(message: impl Into<String>) -> Value {
    json_rpc_error(
        HEADER_MISMATCH,
        format!("Header mismatch: {}", message.into()),
    )
}

/// How long a client may keep the discovery answer and the tool listing before
/// asking again. Both change only when a new build ships, so five minutes costs
/// an upgrade nothing a person would notice.
const LISTING_TTL_MS: u64 = 5 * 60 * 1000;

/// `server/discover`: what this door serves, read off the Catalogue it walks
/// rather than kept by hand. The tasks extension is claimed only because some
/// Operation is a Job; without one the door would never answer with a task.
fn server_discover() -> Value {
    let mut capabilities = json!({ "tools": {} });
    if catalogue::OPERATIONS
        .iter()
        .any(|op| op.kind == catalogue::Kind::Job)
    {
        capabilities["extensions"] = json!({ MCP_TASKS_EXTENSION: {} });
    }
    json!({
        "resultType": "complete",
        "supportedVersions": [MCP_PROTOCOL_VERSION],
        "capabilities": capabilities,
        "instructions": server_instructions(),
        "ttlMs": LISTING_TTL_MS,
        // The same answer for every caller, Credential or none.
        "cacheScope": "public",
    })
}

/// What an agent needs to know before its first write, which no single tool
/// description can say because it is about choosing between them (#168).
/// Answered publicly, so it must never depend on who is asking. Each rule is
/// also said on the tool it concerns; this is the part an agent reads first.
fn server_instructions() -> String {
    let window_minutes = crate::core::COLLAPSE_WINDOW_SECONDS / 60;
    [
        "Kamosu is a household recipe library. Before changing a recipe:".to_string(),
        "- For a partial change, use edit_recipe and send only the fields that \
         change. save_recipe_version replaces the whole recipe: every field you \
         leave out is erased."
            .to_string(),
        format!(
            "- A save by the same Hand on the same Branch within {window_minutes} \
             minutes of the previous one collapses into the Version being shaped \
             rather than starting a new one, unless another Branch, a \
             Translation or a Bundle already holds that Version, somebody \
             cooked it, or an agent's Job saved it. A save sending a \
             base_version_id other than the newest Version never collapses. \
             Its answer says collapsed: true when it did."
        ),
        // #265: what the line above is for a Job Key, which reads these
        // words too.
        "- With a Job Key, every save of the Job collapses into the one \
         Version the Job started, however long after, and never into a \
         Version from before the Job. A save by anyone else after the \
         Job was handed over has its next save refused, the first included, \
         and the Job fails. So does another Branch, a Translation, a Bundle \
         or a cooking holding the Job's Version."
            .to_string(),
        // #165 is fixed, and this said the opposite until #265 found it.
        "- A collapsed save keeps the name and change_note the Version \
         already has unless it sends new ones."
            .to_string(),
        // #166: nothing re-reads an unchanged line. Goes when that issue is
        // fixed.
        "- A new Version keeps the Reading of each Ingredient Line left word \
         for word as it was, a misreading included; \
         set_reading is how to correct one."
            .to_string(),
    ]
    .join("\n")
}

/// Where Claude Code cuts a tool's description, counted as JavaScript counts a
/// string's length. Its changelog: "MCP tool descriptions and server
/// instructions are now capped at 2KB"; `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH`
/// moves it, on the client, for everything that client reads.
const DESCRIPTION_CAP: usize = 2048;

/// A tool's description, then what its answer fields mean (#187). The
/// meanings go here rather than into an `outputSchema`: Claude Code shows a
/// model a tool's name, description and inputs, and nothing of an
/// `outputSchema`. Declaring none also means a Job's `{ job_id }` answer
/// contradicts nothing. A meaning that would take the description past the
/// cap is counted instead of written, so what is cut is whole lines and the
/// agent is told it was.
fn tool_description(op: &catalogue::Operation) -> String {
    let meanings = op.answer_meanings();
    let mut described = op.description();
    if meanings.is_empty() {
        return described;
    }
    let length = |text: &str| text.encode_utf16().count();
    let heading = match op.kind {
        catalogue::Kind::Immediate => "\n\nAnswer fields:",
        catalogue::Kind::Job => "\n\nFields of the result get_job carries:",
    };
    // A heading with nothing under it is not worth the room it takes.
    if length(&described) + length(heading) + length(&left_out_line(meanings.len()))
        > DESCRIPTION_CAP
    {
        return described;
    }
    described.push_str(heading);
    for (written, (path, meaning)) in meanings.iter().enumerate() {
        let line = format!("\n- {path}: {meaning}");
        let left_out = meanings.len() - written - 1;
        // Room for this line, and for the count if any are still to come.
        let tail = if left_out == 0 {
            0
        } else {
            length(&left_out_line(left_out))
        };
        if length(&described) + length(&line) + tail > DESCRIPTION_CAP {
            described.push_str(&left_out_line(meanings.len() - written));
            return described;
        }
        described.push_str(&line);
    }
    described
}

fn left_out_line(count: usize) -> String {
    match count {
        1 => "\n- 1 more field meaning is left out for length.".to_string(),
        _ => format!("\n- {count} more field meanings are left out for length."),
    }
}

/// The listing itself is not an Operation and carries no permission check, but
/// a read-only Access Key's writes are still absent from it (ADR 0031), and a
/// Runner Key is shown the Runner's own Operations and no other (ADR 0048),
/// as a Job Key is shown the ones marked for it.
/// A Credential naming no Operator is shown none of an Operator's (#534).
/// The Core says which, from the same declarations `Core::execute` refuses
/// by, so the two can never disagree about which Operations those are.
///
/// No Secret is listed as a full Credential is. A Secret that names nobody is
/// refused by the Core, and the caller answers that refusal 401.
fn tools_list(core: &Core, headers: &HeaderMap) -> Result<Value, crate::core::OpError> {
    let secret = web_door::bearer_from_headers(headers);
    let listed = core.operations_listed_to(secret.as_deref())?;
    let tools: Vec<Value> = listed
        .into_iter()
        .map(|op| {
            // A Job's description says what to call after asking. The answer's
            // own text cannot: Claude Code shows a model only the structured
            // `{ job_id }` when both are present, so text beside it never
            // arrives (#146).
            json!({
                "name": op.name,
                "description": tool_description(op),
                "inputSchema": op.input_schema,
            })
        })
        .collect();
    Ok(json!({
        "resultType": "complete",
        "tools": tools,
        "ttlMs": LISTING_TTL_MS,
        // What a read-only Access Key, a Runner Key or a Job Key is shown
        // differs from the rest.
        "cacheScope": "private",
    }))
}

fn tools_call(core: &Core, headers: &HeaderMap, params: Option<&Value>) -> Result<Value, Value> {
    let params = params.cloned().unwrap_or(Value::Null);
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| json_rpc_error(-32602, "params.name is required to call a tool"))?;
    let arguments = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| Value::Object(serde_json::Map::new()));

    let op = catalogue::find(name)
        .ok_or_else(|| json_rpc_error(-32602, format!("no tool named '{name}'")))?;

    let secret = web_door::bearer_from_headers(headers);

    match core.execute(secret.as_deref(), name, arguments) {
        Ok(result) => match op.kind {
            // A Job answers a task only to a client that declared the
            // extension on this request: "Never return a task to a client that
            // did not declare support." The extension governs the answer's
            // shape, not whether the work may be asked for (#146). Every other
            // client gets the Job's ordinary answer, `{ job_id }`, as the web
            // door gives it, and follows it with `get_job` and `cancel_job`,
            // which are tools here like any other.
            catalogue::Kind::Job if declares_tasks_capability(&params) => {
                let job_id = result["job_id"]
                    .as_str()
                    .ok_or_else(|| json_rpc_error(-32603, "a Job answered without an id"))?;
                // The row was durably written inside execute(), so the first
                // tasks/get for this taskId already resolves.
                let record = core
                    .job(job_id)
                    .map_err(|e| json_rpc_error(-32603, e.to_sentence()))?
                    .ok_or_else(|| json_rpc_error(-32603, "the Job vanished as it was created"))?;
                Ok(create_task_result(&record))
            }
            catalogue::Kind::Job | catalogue::Kind::Immediate => Ok(call_tool_result(result)),
        },
        // The Catalogue holds this name, and the Core answers as if it did
        // not: a Job Key calling outside its list (ADR 0048). Said here the
        // way a name the Catalogue never held is said above.
        Err(err) if err.kind == ErrorKind::UnknownOperation => {
            Err(json_rpc_error(-32602, format!("no tool named '{name}'")))
        }
        Err(err) => Ok(json!({
            "resultType": "complete",
            "content": [{ "type": "text", "text": err.to_sentence() }],
            "isError": true,
        })),
    }
}

// --- The long-running-task extension (io.modelcontextprotocol/tasks) ---------

/// Whether this request's `_meta` declares the tasks extension capability.
fn declares_tasks_capability(params: &Value) -> bool {
    params
        .pointer("/_meta/io.modelcontextprotocol~1clientCapabilities/extensions")
        .and_then(|extensions| extensions.get(MCP_TASKS_EXTENSION))
        .is_some()
}

fn missing_tasks_capability_error() -> Value {
    json_rpc_error_with_data(
        MISSING_REQUIRED_CLIENT_CAPABILITY,
        "Missing required client capability",
        json!({ "requiredCapabilities": { "extensions": { MCP_TASKS_EXTENSION: {} } } }),
    )
}

/// The `CreateTaskResult`: the seed state of the task, sent only after the row
/// behind it exists — so the first `tasks/get` for this taskId resolves.
fn create_task_result(record: &jobs::JobRecord) -> Value {
    let mut result = json!({
        "resultType": "task",
        "taskId": record.id,
        // A just-created Job is working, whatever the lane still has queued.
        "status": "working",
        "createdAt": record.created_at,
        "lastUpdatedAt": record.updated_at,
        "ttlMs": null,
        "pollIntervalMs": jobs::POLL_INTERVAL_MS,
    });
    if let Some(message) = &record.progress_message {
        result["statusMessage"] = json!(message);
    }
    result
}

/// `tasks/get`: poll one task. Reads through the ordinary `get_job` Operation —
/// the same ownership rules, the same truth, at both Doors alike.
fn tasks_get(core: &Core, headers: &HeaderMap, params: Option<&Value>) -> Result<Value, Value> {
    let params = params.cloned().unwrap_or(Value::Null);
    if !declares_tasks_capability(&params) {
        return Err(missing_tasks_capability_error());
    }
    let task_id = params
        .get("taskId")
        .and_then(Value::as_str)
        .ok_or_else(|| json_rpc_error(-32602, "params.taskId is required"))?;

    let job = read_job_for_task(core, headers, task_id)?;
    Ok(detailed_task(&job))
}

/// `tasks/update`: the client answering what a task asked of it. No Operation
/// asks anything mid-work, so there is never an answer to apply, but the
/// extension still has a known task acknowledged and an unknown one refused.
fn tasks_update(core: &Core, headers: &HeaderMap, params: Option<&Value>) -> Result<Value, Value> {
    let params = params.cloned().unwrap_or(Value::Null);
    if !declares_tasks_capability(&params) {
        return Err(missing_tasks_capability_error());
    }
    let task_id = params
        .get("taskId")
        .and_then(Value::as_str)
        .ok_or_else(|| json_rpc_error(-32602, "params.taskId is required"))?;

    read_job_for_task(core, headers, task_id)?;
    Ok(json!({ "resultType": "complete" }))
}

/// `tasks/cancel`: signal intent to cancel. Acknowledged either way; honoured
/// while the work still waits in line, and for an agent's Job while a Runner
/// holds it too (#267). One of Kamosu's own that a worker carries runs on.
/// Decoration over the ordinary `cancel_job` Operation — the Catalogue owns
/// cancellation, this only translates it.
fn tasks_cancel(core: &Core, headers: &HeaderMap, params: Option<&Value>) -> Result<Value, Value> {
    let params = params.cloned().unwrap_or(Value::Null);
    if !declares_tasks_capability(&params) {
        return Err(missing_tasks_capability_error());
    }
    let task_id = params
        .get("taskId")
        .and_then(Value::as_str)
        .ok_or_else(|| json_rpc_error(-32602, "params.taskId is required"))?;

    let secret = web_door::bearer_from_headers(headers);
    match core.execute(
        secret.as_deref(),
        "cancel_job",
        json!({ "job_id": task_id }),
    ) {
        Ok(_) => Ok(json!({ "resultType": "complete" })),
        Err(err) => match err.kind {
            // A Job that is not the caller's arrives as a not-found from the
            // Core (ADR 0040), so this Door does not collapse it. An
            // `Unauthorized` reaching here is about the Credential itself and
            // says so, rather than being dressed up as a missing task. A Job
            // Key is answered as if the Operation were not there, which for
            // a task is a Job that is not there.
            ErrorKind::BadRequest | ErrorKind::NotFound | ErrorKind::UnknownOperation => {
                Err(json_rpc_error(
                    -32602,
                    format!("Failed to cancel task: no such Job '{task_id}'"),
                ))
            }
            _ => Err(json_rpc_error(-32603, err.to_sentence())),
        },
    }
}

/// Resolve one taskId to a readable Job, or say it names nothing.
///
/// A forbidden Job and an absent one arrive here as the same refusal already:
/// the Core collapses them (ADR 0040), so this Door no longer does. It used to,
/// and that is exactly the bug ADR 0001 warns about — the collapse lived in one
/// Door, so `get_job` at the web Door never inherited it. An `Unauthorized`
/// reaching this point is now about the Credential itself, and is passed on
/// saying so rather than dressed up as a missing task.
fn read_job_for_task(core: &Core, headers: &HeaderMap, task_id: &str) -> Result<Value, Value> {
    let secret = web_door::bearer_from_headers(headers);
    match core.execute(secret.as_deref(), "get_job", json!({ "job_id": task_id })) {
        Ok(job) => Ok(job),
        Err(err) => match err.kind {
            ErrorKind::BadRequest | ErrorKind::NotFound | ErrorKind::UnknownOperation => {
                Err(json_rpc_error(
                    -32602,
                    format!("Failed to retrieve task: no such Job '{task_id}'"),
                ))
            }
            _ => Err(json_rpc_error(-32603, err.to_sentence())),
        },
    }
}

/// One `tasks/get` response: the full DetailedTask for the current status.
fn detailed_task(job: &Value) -> Value {
    let status = match job["status"].as_str().unwrap_or("") {
        "completed" => "completed",
        "failed" => "failed",
        "cancelled" => "cancelled",
        // Both queued and running are, to a polling client, work in progress.
        _ => "working",
    };

    let mut task = json!({
        "resultType": "complete",
        "taskId": job["id"],
        "status": status,
        "createdAt": job["created_at"],
        "lastUpdatedAt": job["updated_at"],
        "ttlMs": null,
        "pollIntervalMs": jobs::POLL_INTERVAL_MS,
    });
    if let Some(message) = job.pointer("/progress/message").filter(|m| !m.is_null()) {
        task["statusMessage"] = message.clone();
    }
    match status {
        "completed" => {
            // The final result matches the original request's shape: a
            // CallToolResult carrying what the Operation produced.
            task["result"] = call_tool_result(job["result"].clone());
        }
        "failed" => {
            task["error"] = json!({
                "code": job.get("errorCode").and_then(Value::as_i64).unwrap_or(-32603),
                "message": job["error"],
            });
        }
        _ => {}
    }
    task
}

fn call_tool_result(structured: Value) -> Value {
    json!({
        "resultType": "complete",
        "content": [{
            "type": "text",
            "text": serde_json::to_string_pretty(&structured).unwrap_or_default(),
        }],
        "structuredContent": structured,
        "isError": false,
    })
}

// --- JSON-RPC plumbing -------------------------------------------------------

/// The three codes the revision allocates itself. Each is answered 400, which
/// is how a client knows it reached a modern server that refused the request,
/// rather than a legacy one that did not understand it.
const HEADER_MISMATCH: i64 = -32020;
const MISSING_REQUIRED_CLIENT_CAPABILITY: i64 = -32021;
const UNSUPPORTED_PROTOCOL_VERSION: i64 = -32022;

/// The two `_meta` fields the revision requires in every request's body.
const PROTOCOL_VERSION_FIELD: &str = "io.modelcontextprotocol/protocolVersion";
const CLIENT_CAPABILITIES_FIELD: &str = "io.modelcontextprotocol/clientCapabilities";

fn json_rpc_error(code: i64, message: impl Into<String>) -> Value {
    json!({
        "error": { "code": code, "message": message.into() },
    })
}

fn json_rpc_error_with_data(code: i64, message: impl Into<String>, data: Value) -> Value {
    let mut error = json_rpc_error(code, message);
    error["error"]["data"] = data;
    error
}

fn json_rpc_success(id: Option<Value>, mut payload: Value) -> Response {
    // Every result names the server that gave it, since no handshake did.
    payload["_meta"]["io.modelcontextprotocol/serverInfo"] =
        json!({ "name": env!("CARGO_PKG_NAME"), "version": env!("CARGO_PKG_VERSION") });
    let envelope = json!({ "jsonrpc": "2.0", "id": id.unwrap_or(Value::Null), "result": payload });
    send(StatusCode::OK, envelope)
}

fn json_rpc_error_response(id: Option<Value>, payload: Value) -> Response {
    // The HTTP status is how a client tells a modern server from a legacy one
    // without reading further, so the revision names it for these codes.
    let status = match payload["error"]["code"].as_i64() {
        Some(-32601) => StatusCode::NOT_FOUND,
        Some(
            HEADER_MISMATCH | MISSING_REQUIRED_CLIENT_CAPABILITY | UNSUPPORTED_PROTOCOL_VERSION,
        ) => StatusCode::BAD_REQUEST,
        _ => StatusCode::OK,
    };
    send_error(status, id, payload)
}

fn send_error(status: StatusCode, id: Option<Value>, payload: Value) -> Response {
    let envelope =
        json!({ "jsonrpc": "2.0", "id": id.unwrap_or(Value::Null), "error": payload["error"] });
    send(status, envelope)
}

fn send(status: StatusCode, envelope: Value) -> Response {
    let mut headers = HeaderMap::new();
    headers.insert(
        axum::http::header::CONTENT_TYPE,
        "application/json".parse().unwrap(),
    );
    headers.insert(
        "MCP-Protocol-Version",
        MCP_PROTOCOL_VERSION.parse().unwrap(),
    );
    (status, headers, Json(envelope)).into_response()
}

//! The web link importer (#70): a thin, Rust-native schema.org JSON-LD reader,
//! written against the seventeen real-world shapes catalogued in
//! `docs/research/web-link-recipe-ingestion.md`, plus the outbound fetch that
//! feeds it. `recipe-scrapers` is not adopted (45% of its 637 site files are
//! empty stubs, ADR 0025); there is no LLM fallback in v1.
//!
//! Two concerns live here on purpose, and only one of them touches the
//! network: [`extract_recipe`] is a pure function over already-fetched HTML,
//! tested directly against inline fixtures for all seventeen shapes with no
//! server involved. [`fetch_page`], [`fetch_photo`] and, for a Kamosu Share
//! Link, [`fetch_shared_recipe`] (#169) are the guarded fetches (ADR 0033) —
//! every outbound byte Kamosu reads for this feature passes through them, and
//! through no other HTTP client.

use std::time::Duration;

use reqwest_ssrf_guard::Acl;
use scraper::{Html, Selector};
use serde_json::{Value, json};
use url::Url;

use crate::core::OpError;
use crate::entities::decode_entities;

/// Kamosu never pretends to be a browser (ADR 0033, ADR 0015).
const USER_AGENT: &str = "Kamosu/1.0";
/// A size a server declares is a claim, not a fact — this is what is read,
/// whatever `Content-Length` says.
const MAX_HTML_BYTES: usize = 5 * 1024 * 1024;
/// The picture cap lives with the pictures: `photographs` owns it, and a
/// picture fetched from a URL is held to the same number as one handed over
/// directly (ADR 0033).
use crate::photographs::MAX_PICTURE_BYTES as MAX_IMAGE_BYTES;
/// A Share Link's recipe file (#169). One recipe with its Passengers and its
/// Photographs as stored, which is a few megabytes; the cap is there so a
/// stranger's `/s/…/bundle` cannot hand over something unbounded. The file
/// gets longer than a page to arrive, because an instance at home sends it
/// over a home upload.
const MAX_BUNDLE_BYTES: usize = 100 * 1024 * 1024;
const BUNDLE_TIMEOUT_SECS: u64 = 60;
const FETCH_TIMEOUT_SECS: u64 = 10;
const MAX_REDIRECTS: usize = 5;

/// One dish read off a page: everything [`extract_recipe`] could tell, mapped
/// as closely as schema.org's own field names allow. Kamosu's Recipe content
/// schema fields it lands on live in `src/core/recipes.rs::parse_recipe_content` and
/// `src/catalogue.rs::recipe_content_properties` — this type mirrors only
/// what an importer needs to decide, not the stored shape itself.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedRecipe {
    pub title: String,
    /// Whether a Recipe node was actually found, as opposed to the
    /// no-structured-data fallback (title and Source alone, ADR 0025).
    /// `import_web_link` lands whatever was found either way, and on an
    /// instance with a Runner a page where none was found goes to an agent
    /// (ADR 0048).
    pub found_recipe: bool,
    pub yield_amount_noun: Option<(String, String)>,
    pub prep_time_minutes: Option<i64>,
    pub cook_time_minutes: Option<i64>,
    pub ingredients: Vec<String>,
    pub steps: Vec<StepEntry>,
    /// The attribution text for Source — an author's name, a publisher's
    /// name, or the page's own hostname, whichever the page actually gave.
    pub source_text: String,
    /// A candidate photo URL, already screened against looking like a
    /// favicon (ADR 0025) — never itself fetched by this function.
    pub image_url: Option<String>,
    /// What the page wrote of its times, Yield and calories that no field
    /// holds, for the Note: the total time, a range's upper end (#853). The
    /// description, keywords and equipment are left out on purpose, since a
    /// blog writes them for search engines.
    pub note: Option<String>,
    /// Present only where the page's own structured data gave a number
    /// (ADR 0025). `import_web_link` lands it on the recipe as its Nutrition
    /// figure, per serving — schema.org defines `NutritionInformation` that
    /// way — and lands nothing at all where this is `None` (#72).
    pub nutrition_calories: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum StepEntry {
    Section(String),
    Step(String),
}

/// Steps as a recipe's content holds them, none with a photo.
pub(crate) fn step_rows(steps: &[StepEntry]) -> Vec<Value> {
    let row = |kind: &str, text: &str| json!({ "kind": kind, "text": text, "photo": null });
    steps
        .iter()
        .map(|step| match step {
            StepEntry::Section(text) => row("section", text),
            StepEntry::Step(text) => row("step", text),
        })
        .collect()
}

/// Ingredient Lines as a recipe's content holds them.
pub(crate) fn ingredient_rows(lines: &[String]) -> Vec<Value> {
    lines
        .iter()
        .map(|text| json!({ "kind": "ingredient", "text": text }))
        .collect()
}

/// Read a Recipe out of an already-fetched page. Never fails: a page with no
/// usable structured data still yields a title (the page's own `<title>`,
/// falling back to the URL itself) and a Source link, per ADR 0025 — an
/// importer reports what it found, never an error for a bare-name recipe.
pub fn extract_recipe(html: &str, page_url: &str) -> ParsedRecipe {
    let document = Html::parse_document(html);
    let hostname = hostname_of(page_url);

    match find_recipe_node(&document) {
        Some(node) => from_recipe_node(&node, &hostname),
        None => bare(
            page_title(&document).unwrap_or_else(|| page_url.to_string()),
            hostname,
        ),
    }
}

/// A page Kamosu could not read at all, as the recipe it lands as: its own
/// address for a name, and its Source. For a page that refused the fetch
/// (ADR 0048), where there is no HTML to find a title in.
pub fn unread_page(page_url: &str) -> ParsedRecipe {
    bare(page_url.to_string(), hostname_of(page_url))
}

fn hostname_of(page_url: &str) -> String {
    Url::parse(page_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| page_url.to_string())
}

/// The no-structured-data fallback: a title and a Source alone (ADR 0025).
fn bare(title: String, source_text: String) -> ParsedRecipe {
    ParsedRecipe {
        title,
        found_recipe: false,
        yield_amount_noun: None,
        prep_time_minutes: None,
        cook_time_minutes: None,
        ingredients: Vec::new(),
        steps: Vec::new(),
        source_text,
        image_url: None,
        note: None,
        nutrition_calories: None,
    }
}

/// A URL that names a favicon rather than a photograph — a site's tiny icon
/// mistakenly surfaced as a recipe's `image`. Dropped rather than fetched
/// (ADR 0025): seven identical site icons must never enter the library.
fn looks_like_favicon(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.contains("favicon") || lower.ends_with(".ico")
}

fn page_title(document: &Html) -> Option<String> {
    let selector = Selector::parse("title").ok()?;
    let text: String = document
        .select(&selector)
        .next()?
        .text()
        .collect::<String>()
        .trim()
        .to_string();
    if text.is_empty() { None } else { Some(text) }
}

/// Walk every `<script type="application/ld+json">` block looking for the
/// first node whose `@type` names `Recipe` — a bare object, a member of an
/// `@type` array, or nested inside `@graph` (Yoast's shape). One malformed
/// block never stops the search: real pages carry several ld+json blocks
/// from unrelated plugins, and only one needs to parse.
fn find_recipe_node(document: &Html) -> Option<Value> {
    let selector = Selector::parse(r#"script[type="application/ld+json"]"#).ok()?;
    for script in document.select(&selector) {
        let text: String = script.text().collect();
        let Ok(parsed) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        if let Some(node) = search_for_recipe(&parsed) {
            return Some(node);
        }
    }
    None
}

/// The first node in `value` whose `@type` names `Recipe`: `value` itself, a
/// member of an array, or one inside `@graph`. A page's ld+json block is
/// searched this way, and so is a recipe file another app wrote (#416).
pub fn search_for_recipe(value: &Value) -> Option<Value> {
    match value {
        Value::Array(items) => items.iter().find_map(search_for_recipe),
        Value::Object(map) => {
            if is_recipe_type(map.get("@type")) {
                return Some(value.clone());
            }
            if let Some(graph) = map.get("@graph") {
                return search_for_recipe(graph);
            }
            None
        }
        _ => None,
    }
}

fn is_recipe_type(type_field: Option<&Value>) -> bool {
    match type_field {
        Some(Value::String(name)) => name.eq_ignore_ascii_case("recipe"),
        Some(Value::Array(names)) => names
            .iter()
            .any(|n| n.as_str().is_some_and(|n| n.eq_ignore_ascii_case("recipe"))),
        _ => false,
    }
}

/// The text of a Recipe node, a page's or a file's (#416), with its HTML
/// entities undone and nothing blank left in it.
pub(crate) struct RecipeText {
    pub(crate) title: String,
    pub(crate) ingredients: Vec<String>,
    pub(crate) steps: Vec<StepEntry>,
    pub(crate) source_text: String,
    pub(crate) image_url: Option<String>,
}

/// Read a Recipe node's text. `hostname` names the Source where the node names
/// no author or publisher, and the recipe where it has no name.
pub(crate) fn recipe_text(node: &Value, hostname: &str) -> RecipeText {
    // Decoded here, at the one place every text field converges, and never
    // on a URL, which is never HTML-entity-encoded in schema.org's own use of
    // it. A templating system that ran a field through an HTML-escaping
    // function before writing the JSON-LD (a real failure mode on some
    // WordPress recipe plugins) leaves `&amp;` sitting inside an
    // otherwise-valid JSON string; this undoes exactly that. A text can be
    // blank only once decoded, `&#160;`, and a save refuses a blank step or
    // title, so blanks are dropped after it (#853).
    let decoded =
        |text: String| Some(decode_entities(&text)).filter(|text| !text.trim().is_empty());
    let named = |field: &str| first_string_or_field(node.get(field), &["name"]).and_then(decoded);
    RecipeText {
        title: text_field(node, "name")
            .and_then(decoded)
            .unwrap_or_else(|| hostname.to_string()),
        ingredients: string_array(node.get("recipeIngredient"))
            .into_iter()
            .filter_map(decoded)
            .collect(),
        steps: extract_steps(node.get("recipeInstructions"))
            .into_iter()
            .filter_map(|step| match step {
                StepEntry::Section(text) => decoded(text).map(StepEntry::Section),
                StepEntry::Step(text) => decoded(text).map(StepEntry::Step),
            })
            .collect(),
        source_text: named("author")
            .or_else(|| named("publisher"))
            .unwrap_or_else(|| hostname.to_string()),
        image_url: first_string_or_field(node.get("image"), &["url", "contentUrl"])
            .filter(|u| !looks_like_favicon(u)),
    }
}

/// A page's Recipe node as what a web link lands: its text, and its figures
/// read as a recipe file's are (`schema_org::figures`, #853).
fn from_recipe_node(node: &Value, hostname: &str) -> ParsedRecipe {
    let RecipeText {
        title,
        ingredients,
        steps,
        source_text,
        image_url,
    } = recipe_text(node, hostname);
    // The recipe's own Language words a bare count of servings and the Note.
    let language = crate::language::detect_content(&json!({
        "title": title,
        "ingredients": ingredient_rows(&ingredients),
        "steps": step_rows(&steps),
    }));
    let mut figures = crate::schema_org::figures(node, None, language);
    let calories = crate::schema_org::unread_calories(node, &figures, language);
    figures.note.extend(calories);
    ParsedRecipe {
        title,
        found_recipe: true,
        yield_amount_noun: figures.recipe_yield,
        prep_time_minutes: figures.prep_time_minutes,
        cook_time_minutes: figures.cook_time_minutes,
        ingredients,
        steps,
        source_text,
        image_url,
        note: (!figures.note.is_empty()).then(|| figures.note.join("\n\n")),
        nutrition_calories: figures.calories,
    }
}

fn text_field(node: &Value, field: &str) -> Option<String> {
    node.get(field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn string_array(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect(),
        Some(Value::String(text)) => vec![text.trim().to_string()],
        _ => Vec::new(),
    }
}

/// `recipeInstructions` arrives as a single string, a flat array of strings
/// or `HowToStep` objects, or a mix of `HowToStep` and `HowToSection` — the
/// nastiest real-world shape, because an unhandled `HowToSection` looks like
/// a recipe with zero steps rather than an error. Flattened here into
/// Kamosu's own section-or-step step list.
fn extract_steps(value: Option<&Value>) -> Vec<StepEntry> {
    match value {
        Some(Value::String(text)) => text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(|line| StepEntry::Step(line.to_string()))
            .collect(),
        Some(Value::Array(items)) => items.iter().flat_map(extract_step_item).collect(),
        _ => Vec::new(),
    }
}

fn extract_step_item(item: &Value) -> Vec<StepEntry> {
    match item {
        Value::String(text) => vec![StepEntry::Step(text.trim().to_string())],
        Value::Object(_) => {
            let is_section = is_type_named(item, "HowToSection");
            if is_section {
                let mut out = Vec::new();
                if let Some(name) = text_field(item, "name") {
                    out.push(StepEntry::Section(name));
                }
                if let Some(Value::Array(children)) = item.get("itemListElement") {
                    out.extend(children.iter().flat_map(extract_step_item));
                }
                out
            } else {
                // A HowToStep's own text lives in `text`, falling back to
                // `name` for the rare page that only gave that.
                text_field(item, "text")
                    .or_else(|| text_field(item, "name"))
                    .map(StepEntry::Step)
                    .into_iter()
                    .collect()
            }
        }
        _ => Vec::new(),
    }
}

fn is_type_named(value: &Value, name: &str) -> bool {
    match value.get("@type") {
        Some(Value::String(t)) => t.eq_ignore_ascii_case(name),
        Some(Value::Array(ts)) => ts
            .iter()
            .any(|t| t.as_str().is_some_and(|t| t.eq_ignore_ascii_case(name))),
        _ => false,
    }
}

/// A value that arrives as a bare string, an object carrying one of `fields`,
/// or an array of either — take the first usable one. One shape covers
/// `image` (`url`/`contentUrl`), `author` and `publisher` (`name`), since
/// schema.org lets an author and a publisher take exactly the same shapes.
fn first_string_or_field(value: Option<&Value>, fields: &[&str]) -> Option<String> {
    match value? {
        Value::String(text) => Some(text.trim().to_string()).filter(|s| !s.is_empty()),
        Value::Object(_) => fields.iter().find_map(|field| text_field(value?, field)),
        Value::Array(items) => items
            .iter()
            .find_map(|item| first_string_or_field(Some(item), fields)),
        _ => None,
    }
}

/// The longest time a recipe is read as having, in minutes: about 4,000
/// years, far past any real one, and small enough that a recipe's times add
/// up without overflowing (#540). A save refuses more, and every importer
/// reads more as no time (#553).
pub(crate) const MAX_RECIPE_MINUTES: i64 = i32::MAX as i64;

/// Whole minutes an importer read, where they are more than none and no more
/// than [`MAX_RECIPE_MINUTES`]. A file can hold any number, and a save would
/// refuse the whole recipe over a time past the bound (#553).
pub(crate) fn recipe_minutes(minutes: f64) -> Option<i64> {
    let minutes = minutes.round();
    (minutes.is_finite() && (1.0..=MAX_RECIPE_MINUTES as f64).contains(&minutes))
        .then_some(minutes as i64)
}

/// An ISO 8601 duration in whole minutes, or `None` where it has no fixed
/// length (years, months), is negative, or is longer than
/// [`MAX_RECIPE_MINUTES`]. The crate's own `to_std` panics on a negative or
/// huge one (`PT-5M`), and a page or a file can hold either (#540).
pub(crate) fn duration_minutes(duration: &iso8601_duration::Duration) -> Option<i64> {
    if duration.year != 0.0 || duration.month != 0.0 {
        return None;
    }
    let minutes = (f64::from(duration.num_seconds()?) / 60.0).floor();
    (minutes.is_finite() && (0.0..=MAX_RECIPE_MINUTES as f64).contains(&minutes))
        .then_some(minutes as i64)
}

/// Test-only escape hatch, compiled only under the `test-jobs` feature
/// (`just test`'s flag; `just docker-build` never sets it, so a release
/// binary carries neither the flag nor this code at all): lets the
/// behaviour suite's own in-process HTTP server stand in for "the internet"
/// so the fetch-and-extract pipeline can be exercised through real
/// Operations. Not a general "trust the LAN" switch — ADR 0033 rejected
/// exactly that — only the loopback address itself is ever exempted, and
/// only once a test explicitly asks; every other private address, including
/// the one used to prove a redirect is refused, stays denied regardless.
#[cfg(feature = "test-jobs")]
static TEST_ALLOW_LOOPBACK: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[cfg(feature = "test-jobs")]
pub fn allow_loopback_fetches_for_tests() {
    TEST_ALLOW_LOOPBACK.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// The one Access Control List every outbound fetch for this feature shares:
/// public addresses only, at the address actually dialled and at every
/// redirect (ADR 0033). A fresh `Acl` is cheap to build (it is a small
/// composition of rules, not a lookup), so each fetch builds its own rather
/// than reaching for shared mutable state.
fn guarded_acl() -> Acl {
    let acl = Acl::new().deny_local_network();
    #[cfg(feature = "test-jobs")]
    let acl = if TEST_ALLOW_LOOPBACK.load(std::sync::atomic::Ordering::SeqCst) {
        acl.allow_ip_when(|ip| ip.is_loopback())
    } else {
        acl
    };
    acl
}

/// Test-only, under the same feature as [`allow_loopback_fetches_for_tests`]:
/// where the short-link hosts are dialled, so a behaviour test's own server
/// can answer `vm.tiktok.com` and `www.instagram.com` (#497). Only the
/// client that follows a short link reads it.
#[cfg(feature = "test-jobs")]
static TEST_SHORT_LINK_HOSTS: std::sync::OnceLock<std::net::SocketAddr> =
    std::sync::OnceLock::new();

#[cfg(feature = "test-jobs")]
pub fn answer_short_link_hosts_for_tests(at: std::net::SocketAddr) {
    allow_loopback_fetches_for_tests();
    let _ = TEST_SHORT_LINK_HOSTS.set(at);
}

/// Every guarded client starts here: the guard's resolver and redirect
/// check, and no proxy (#526). A proxy named in the environment
/// (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`) would look up the host's name
/// itself, so the guard would never see the address a link leads to.
fn guarded_builder(acl: &Acl) -> reqwest::ClientBuilder {
    acl.configure(reqwest::Client::builder()).no_proxy()
}

fn guarded_client(acl: &Acl) -> Result<reqwest::Client, OpError> {
    let for_redirects = acl.clone();
    let redirect_policy = reqwest::redirect::Policy::custom(move |attempt| {
        // `previous()` names the hops already taken before this one is
        // considered, so refusing at `> MAX_REDIRECTS` — not `>=` — is what
        // lets exactly `MAX_REDIRECTS` redirects through and gives up on the
        // next: confirmed empirically against a real redirect chain, since
        // the crate's own docs don't spell out where the boundary falls.
        if attempt.previous().len() > MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        match for_redirects.validate_url(attempt.url()) {
            Ok(()) => attempt.follow(),
            Err(err) => attempt.error(err.to_string()),
        }
    });
    guarded_builder(acl)
        .redirect(redirect_policy)
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| OpError::internal(format!("cannot build the guarded HTTP client: {e}")))
}

/// How long following a short link may take, every hop together (#497). A
/// phone is waiting for its answer, and a lookup that runs out changes
/// nothing but what the link is compared by.
const SHORT_LINK_TIME: Duration = Duration::from_secs(3);
/// How long asking whether an address is a Share Link may take, for the same
/// reason (#856).
const SHARE_LINK_TIME: Duration = Duration::from_secs(5);

/// Where a short link to a video leads (#497): TikTok's `vm.tiktok.com/<code>/`
/// or Instagram's `/share/reel/<token>/`, which name no post until they are
/// followed. Its redirects are followed one at a time under the guarded
/// fetch's rules, no hop to the local network and at most `MAX_REDIRECTS`,
/// reading no body, and the first address that names a post is the answer,
/// without asking for it. `None` for any other link, and wherever following
/// fails or runs out of time: the short link then goes on as it is.
///
/// Needs a multi-threaded runtime, which every Door and Job runs on, and
/// holds no request worker while it waits.
fn where_short_link_leads(link: &str) -> Option<String> {
    if !crate::video_link::is_short_form(link) {
        return None;
    }
    let handle = tokio::runtime::Handle::try_current().ok()?;
    if handle.runtime_flavor() != tokio::runtime::RuntimeFlavor::MultiThread {
        return None;
    }
    crate::slow_work::off_the_request_workers(|| {
        handle.block_on(async {
            tokio::time::timeout(SHORT_LINK_TIME, follow_to_a_post(link, guarded_acl()))
                .await
                .ok()
                .flatten()
        })
    })
}

async fn follow_to_a_post(link: &str, acl: Acl) -> Option<String> {
    let builder = guarded_builder(&acl)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(SHORT_LINK_TIME)
        .user_agent(USER_AGENT);
    #[cfg(feature = "test-jobs")]
    let builder = match TEST_SHORT_LINK_HOSTS.get() {
        Some(at) => ["vm.tiktok.com", "www.instagram.com"]
            .iter()
            .fold(builder, |builder, host| builder.resolve(host, *at)),
        None => builder,
    };
    let client = builder.build().ok()?;
    let mut at = parse_fetchable_url(link).ok()?;
    for _ in 0..MAX_REDIRECTS {
        acl.validate_url(&at).ok()?;
        let response = client.get(at.clone()).send().await.ok()?;
        if !response.status().is_redirection() {
            return None;
        }
        let location = response.headers().get(reqwest::header::LOCATION)?;
        let next = at.join(location.to_str().ok()?).ok()?;
        if crate::video_link::names_a_post(next.as_str()) {
            return Some(next.into());
        }
        at = next;
    }
    None
}

/// `link` as it is matched and handed on: where it leads, for a short link
/// that can be followed to its post, or `link` itself (#497). An address no
/// longer than `longest` alone replaces it.
pub fn followed_if_short(link: &str, longest: usize) -> String {
    where_short_link_leads(link)
        .filter(|led_to| led_to.len() <= longest)
        .unwrap_or_else(|| link.to_string())
}

/// Whether `link` is one this guarded fetch would set out to read: http or
/// https, with no address on the local network written into it (ADR 0033).
/// A name is not looked up here, so one that leads to such an address passes.
/// Asked of a link an agent is handed without Kamosu fetching it first, as a
/// recipe read again is (#272).
pub fn is_readable_link(link: &str) -> bool {
    parse_fetchable_url(link).is_ok_and(|url| guarded_acl().validate_url(&url).is_ok())
}

fn parse_fetchable_url(url: &str) -> Result<Url, OpError> {
    let parsed = Url::parse(url).map_err(|_| OpError::bad_request("that is not a valid URL"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(OpError::bad_request(
            "only http:// and https:// links can be imported",
        ));
    }
    Ok(parsed)
}

async fn read_capped(mut response: reqwest::Response, cap: usize) -> Result<Vec<u8>, OpError> {
    let mut buf = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| OpError::bad_request(format!("cannot read that response: {e}")))?
    {
        buf.extend_from_slice(&chunk);
        if buf.len() > cap {
            return Err(OpError::bad_request(
                "that page's response was larger than Kamosu will read",
            ));
        }
    }
    Ok(buf)
}

/// What a guarded fetch was answered, before anything is made of it.
struct Answered {
    status: reqwest::StatusCode,
    /// What the far end said it was sending.
    content_type: Option<String>,
    effective_url: String,
    /// The body, or why it could not be read whole. Empty where the caller
    /// asked for none of it.
    body: Result<Vec<u8>, OpError>,
}

/// The one guarded connect-and-answer every fetch here shares: validate the
/// address, build the client, send the GET, and read the body under the cap
/// `cap` names for the status that came back, or none of it for `None`.
/// `noun` names what a failure sentence calls the thing being fetched ("that
/// page", "that photo"). Only a failure to get any answer at all is an `Err`;
/// what a status or a short body means is each caller's question.
///
/// Blocks the current thread on the async client via `Handle::current()`,
/// which only works from inside `tokio::task::spawn_blocking` — exactly
/// where a Job handler always runs (`jobs.rs::carry`). Every caller here is a
/// Job handler reached only through `import_web_link` (`Kind::Job` in the
/// Catalogue); an `Immediate` Operation calling one would panic, which is
/// why none is wired as one.
fn guarded_answer(
    url: &str,
    noun: &str,
    timeout: Duration,
    cap: impl FnOnce(reqwest::StatusCode) -> Option<usize>,
) -> Result<Answered, OpError> {
    let parsed = parse_fetchable_url(url)?;
    let acl = guarded_acl();
    acl.validate_url(&parsed)
        .map_err(|e| OpError::bad_request(format!("that address cannot be fetched: {e}")))?;
    let client = guarded_client(&acl)?;

    tokio::runtime::Handle::current().block_on(async move {
        let response = client
            .get(parsed)
            .timeout(timeout)
            .send()
            .await
            .map_err(|e| OpError::bad_request(format!("cannot reach {noun}: {e}")))?;
        let status = response.status();
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        let effective_url = response.url().to_string();
        let body = match cap(status) {
            Some(cap) => read_capped(response, cap).await,
            None => Ok(Vec::new()),
        };
        Ok(Answered {
            status,
            content_type,
            effective_url,
            body,
        })
    })
}

/// [`guarded_answer`], for a caller that wants only a success.
fn guarded_get(
    url: &str,
    noun: &str,
    cap: usize,
    timeout: Duration,
) -> Result<(Vec<u8>, String), OpError> {
    let answered = guarded_answer(url, noun, timeout, |status| {
        status.is_success().then_some(cap)
    })?;
    if !answered.status.is_success() {
        return Err(OpError::bad_request(format!(
            "{noun} answered with {}",
            answered.status
        )));
    }
    Ok((answered.body?, answered.effective_url))
}

/// What a page answered when it was asked for.
pub enum Page {
    /// Its HTML, and the address it actually ended up at once redirects are
    /// followed. That address is the import ledger's foreign id, so a
    /// re-import of the same page matches (#68).
    Read { html: String, effective_url: String },
    /// The page answered, and what it answered was a refusal: a status that
    /// is no success and does not say the page is missing. This is the page's
    /// own doing, where an `Err` of [`fetch_page`] is a link with nothing
    /// behind it for anybody. An agent fetching from elsewhere may be let in
    /// where Kamosu was not (ADR 0048).
    Refused {
        effective_url: String,
        status: reqwest::StatusCode,
    },
}

/// Fetch a page's HTML, bound to public addresses at the dialled address and
/// at every redirect (ADR 0033).
///
/// An `Err` is something that is no link, an address Kamosu will not dial, a
/// host that never answered, a page that could not be read whole, or a page
/// its site says is not there (404, 410): a mistyped link is refused, and
/// lands no recipe for an agent to fail on.
pub fn fetch_page(url: &str) -> Result<Page, OpError> {
    let answered = guarded_answer(
        url,
        "that page",
        Duration::from_secs(FETCH_TIMEOUT_SECS),
        |status| status.is_success().then_some(MAX_HTML_BYTES),
    )?;
    if matches!(
        answered.status,
        reqwest::StatusCode::NOT_FOUND | reqwest::StatusCode::GONE
    ) {
        return Err(OpError::bad_request(format!(
            "that page answered with {}",
            answered.status
        )));
    }
    if !answered.status.is_success() {
        return Ok(Page::Refused {
            effective_url: answered.effective_url,
            status: answered.status,
        });
    }
    Ok(Page::Read {
        html: decode_page(&answered.body?, answered.content_type.as_deref()),
        effective_url: answered.effective_url,
    })
}

/// How much of a page is looked through for the charset it names, which HTML
/// asks for in the first 1,024 bytes and some pages write later.
const CHARSET_WITHIN: usize = 8 * 1024;

/// A page's bytes as text, by the charset it declares (#853): a byte order
/// mark, then the `Content-Type` header, then the page's own `<meta>`.
///
/// A page that declares nothing, or the western charset a server sends by
/// default, is read as UTF-8 where it plainly is: where more of its letters
/// read as UTF-8 than fail to, since text in the western charset almost never
/// reads as UTF-8 by chance. Otherwise one that declares nothing is read as
/// Windows-1252, as a browser reads it.
fn decode_page(bytes: &[u8], content_type: Option<&str>) -> String {
    let declared = content_type
        .and_then(charset_in)
        .or_else(|| charset_of_meta(bytes))
        .unwrap_or(encoding_rs::WINDOWS_1252);
    if declared == encoding_rs::WINDOWS_1252 {
        let (text, _) = encoding_rs::UTF_8.decode_with_bom_removal(bytes);
        let failed = text.matches(char::REPLACEMENT_CHARACTER).count();
        let read = text.chars().filter(|c| !c.is_ascii()).count() - failed;
        if failed == 0 || read > failed {
            return text.into_owned();
        }
    }
    declared.decode(bytes).0.into_owned()
}

/// The charset a content type names: `text/html; charset="iso-8859-1"`.
fn charset_in(content_type: &str) -> Option<&'static encoding_rs::Encoding> {
    content_type.split(';').skip(1).find_map(|parameter| {
        let (name, value) = parameter.split_once('=')?;
        let value = value.trim().trim_matches(['"', '\'']);
        name.trim()
            .eq_ignore_ascii_case("charset")
            .then(|| encoding_rs::Encoding::for_label(value.as_bytes()))?
    })
}

/// The charset a page's own `<meta>` names. One that says UTF-16 was read far
/// enough as ASCII to say so, which makes it UTF-8, as HTML has it.
fn charset_of_meta(bytes: &[u8]) -> Option<&'static encoding_rs::Encoding> {
    let start = String::from_utf8_lossy(&bytes[..bytes.len().min(CHARSET_WITHIN)]);
    let document = Html::parse_document(&start);
    let selector = Selector::parse("meta").ok()?;
    document.select(&selector).find_map(|meta| {
        let meta = meta.value();
        let named = match meta.attr("charset") {
            Some(label) => encoding_rs::Encoding::for_label(label.as_bytes()),
            None => meta
                .attr("http-equiv")
                .filter(|header| header.eq_ignore_ascii_case("content-type"))
                .and_then(|_| charset_in(meta.attr("content")?)),
        }?;
        Some(named.output_encoding())
    })
}

/// The link a page with no recipe data is kept by, `asked` being the one the
/// cook gave and `ended_at` where its redirects ended (#853).
///
/// That is where they ended, so a page reached two ways matches, unless they
/// left for another site: then what answered may be a cookie question or a
/// login page, and the cook's own link is the only one that leads to the
/// recipe. A link to a video's post, a short one included, is kept the same way when its own
/// site sends it to a page that names none. Redirects that end on a post
/// found what the link is of (#497).
pub fn link_to_keep(asked: &str, ended_at: &str) -> String {
    use crate::video_link::{is_short_form, names_a_post};
    let site = |url: &Url| {
        url.host_str()
            .map(|host| host.strip_prefix("www.").unwrap_or(host).to_string())
    };
    let (Ok(asked), Ok(ended)) = (Url::parse(asked), Url::parse(ended_at)) else {
        return ended_at.to_string();
    };
    let of_a_video = names_a_post(asked.as_str()) || is_short_form(asked.as_str());
    let left = site(&asked) != site(&ended) || of_a_video;
    if left && !names_a_post(ended_at) {
        asked.into()
    } else {
        ended_at.to_string()
    }
}

/// Fetch a candidate photo's bytes, under the same guard as the page itself.
pub fn fetch_photo(url: &str) -> Result<Vec<u8>, OpError> {
    fetch_photo_within(url, Duration::from_secs(FETCH_TIMEOUT_SECS))
}

/// [`fetch_photo`], given up after `time`, or after the usual time for one
/// fetch where that is shorter: an import from another app's export shares
/// one time between every photo it downloads (#414).
pub fn fetch_photo_within(url: &str, time: Duration) -> Result<Vec<u8>, OpError> {
    let time = time.min(Duration::from_secs(FETCH_TIMEOUT_SECS));
    let (bytes, _effective_url) = guarded_get(url, "that photo", MAX_IMAGE_BYTES, time)?;
    Ok(bytes)
}

/// An address shaped like a Kamosu Share Link (#169).
#[derive(Debug, PartialEq)]
pub struct ShareLink {
    /// The link's Secret, which is what this instance would know it by.
    pub token: String,
    /// The page itself, in the Share Link's own Language.
    pub page_url: String,
    /// Where the recipe file sits beside the page.
    pub bundle_url: String,
}

/// Read an address as a Share Link: `/s/<token>`, or one of its Translations at
/// `/s/<token>/in/<language>`, on any host. Every Share Link serves its Bundle
/// at `/s/<token>/bundle` (#66, ADR 0020), the same file whichever of its pages
/// was pasted.
///
/// Only the shape is read here. A stranger's site can have an `/s/…` path
/// too, which is why [`fetch_shared_recipe`] asks what the address answers
/// before anything is taken to be a Share Link.
pub fn share_link(url: &str) -> Option<ShareLink> {
    let mut parsed = Url::parse(url).ok()?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return None;
    }
    let segments: Vec<&str> = parsed.path_segments()?.collect();
    let token = match segments.as_slice() {
        ["s", token] | ["s", token, ""] => token.to_string(),
        ["s", token, "in", language] | ["s", token, "in", language, ""] if !language.is_empty() => {
            token.to_string()
        }
        _ => return None,
    };
    if token.is_empty() {
        return None;
    }
    parsed.set_query(None);
    parsed.set_fragment(None);
    parsed.set_path(&format!("/s/{token}"));
    let page_url = parsed.to_string();
    parsed.set_path(&format!("/s/{token}/bundle"));
    Some(ShareLink {
        token,
        page_url,
        bundle_url: parsed.to_string(),
    })
}

/// What an address shaped like a Share Link turned out to be (#169).
#[derive(Debug)]
pub enum SharedRecipe {
    /// It served a Bundle: the recipe file, to be received as one.
    Bundle(Vec<u8>),
    /// It is a Kamosu Share Link that hands over nothing — ended, or never
    /// minted — and this is what its own page says about that.
    Refused(String),
    /// Not a Share Link after all: read the address as a web page.
    NotAShareLink,
    /// The host did not answer, or answered with a fault of its own, so it has
    /// not said which of these it is.
    NoAnswer(OpError),
}

/// Ask a Share Link's `/bundle` for its recipe file, under the same guard as
/// every other fetch here (ADR 0033).
///
/// A zip that opens as a Bundle is the recipe. A refusal that carries
/// Kamosu's own mark (`share_page::SHARE_PAGE_MARK`) is a link that hands over
/// nothing, and its sentence is kept so the reader is told what the page
/// says. A stranger's 404 or some other download is `NotAShareLink`, and the
/// address is read as the web page it may well be. A host that did not answer,
/// or answered with a fault of its own (a 5xx, as a proxy gives for a Kamosu
/// that is down), is `NoAnswer` (#856). A zip that began arriving and could not
/// be read whole is an error: falling through would land the title-only recipe
/// this exists to prevent.
pub fn fetch_shared_recipe(bundle_url: &str) -> Result<SharedRecipe, OpError> {
    let answered = match guarded_answer(
        bundle_url,
        "that recipe file",
        Duration::from_secs(BUNDLE_TIMEOUT_SECS),
        |status| {
            Some(if status.is_success() {
                MAX_BUNDLE_BYTES
            } else {
                MAX_HTML_BYTES
            })
        },
    ) {
        Ok(answered) => answered,
        Err(e) => return Ok(SharedRecipe::NoAnswer(e)),
    };
    if answered.status.is_success() {
        return match answered.body {
            Ok(bytes) if crate::bundles::open(&bytes).is_ok() => Ok(SharedRecipe::Bundle(bytes)),
            Ok(_) => Ok(SharedRecipe::NotAShareLink),
            Err(e)
                if answered
                    .content_type
                    .is_some_and(|sent| sent.starts_with("application/zip")) =>
            {
                Err(OpError::bad_request(format!(
                    "the recipe file could not be read whole: {}",
                    e.to_sentence()
                )))
            }
            Err(_) => Ok(SharedRecipe::NotAShareLink),
        };
    }
    let body = answered.body.unwrap_or_default();
    let page = String::from_utf8_lossy(&body);
    if !page.contains(crate::share_page::SHARE_PAGE_MARK) {
        if answered.status.is_server_error() {
            return Ok(SharedRecipe::NoAnswer(OpError::bad_request(format!(
                "that address answered with {}, so Kamosu cannot tell whether it is a shared \
                 recipe. Try again in a while",
                answered.status
            ))));
        }
        return Ok(SharedRecipe::NotAShareLink);
    }
    // The refusal page is one heading and one sentence (`share_page::plain_page`);
    // the sentence is the part that says why. Held to a sentence's length, since
    // it becomes the Job's error and the far end wrote it.
    let document = Html::parse_document(&page);
    let said = Selector::parse("p").ok().and_then(|p| {
        let text: String = document.select(&p).next()?.text().collect();
        let text: String = text.trim().chars().take(300).collect();
        (!text.is_empty()).then_some(text)
    });
    Ok(SharedRecipe::Refused(said.unwrap_or_else(|| {
        format!("that Share Link answered with {}", answered.status)
    })))
}

/// Whether an address shaped like a Share Link is surely another site's page,
/// asked while a phone waits for its answer (#856). The recipe file is not
/// fetched: how the address answers for one is enough. One that did not answer
/// in time, or answered with a fault of its own, is not surely anything.
pub fn is_another_sites_page(link: &ShareLink) -> bool {
    let on_workers = tokio::runtime::Handle::try_current()
        .is_ok_and(|at| at.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread);
    if !on_workers {
        return false;
    }
    crate::slow_work::off_the_request_workers(|| {
        let Ok(answered) = guarded_answer(
            &link.bundle_url,
            "that recipe file",
            SHARE_LINK_TIME,
            |status| (!status.is_success()).then_some(MAX_HTML_BYTES),
        ) else {
            return false;
        };
        if answered.status.is_success() {
            return !answered
                .content_type
                .is_some_and(|sent| sent.starts_with("application/zip"));
        }
        let says_kamosu = answered.body.is_ok_and(|body| {
            String::from_utf8_lossy(&body).contains(crate::share_page::SHARE_PAGE_MARK)
        });
        !answered.status.is_server_error() && !says_kamosu
    })
}

/// Who shared the recipe on a Share Link's page, as the page names it for
/// another Kamosu (`share_page::SHARED_BY_META`, #170), under the same guard as
/// every other fetch here. Nothing when the page cannot be read or names no
/// one, which a Kamosu from before #170 never does: a preview then shows no
/// sharer rather than failing over a courtesy.
pub fn fetch_shared_by(page_url: &str) -> Option<String> {
    let (body, _) = guarded_get(
        page_url,
        "that shared page",
        MAX_HTML_BYTES,
        Duration::from_secs(FETCH_TIMEOUT_SECS),
    )
    .ok()?;
    let page = String::from_utf8_lossy(&body);
    let document = Html::parse_document(&page);
    let selector = Selector::parse(&format!(
        r#"meta[name="{}"]"#,
        crate::share_page::SHARED_BY_META
    ))
    .ok()?;
    let name: String = document
        .select(&selector)
        .next()?
        .value()
        .attr("content")?
        .trim()
        .chars()
        .take(100)
        .collect();
    (!name.is_empty()).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ld(json: &str) -> String {
        format!(
            "<html><head><script type=\"application/ld+json\">{json}</script></head><body></body></html>"
        )
    }

    // 1. `@graph` nesting (Yoast).
    #[test]
    fn graph_nesting() {
        let html = ld(r#"{"@context":"https://schema.org","@graph":[
            {"@type":"WebSite","name":"Not a recipe"},
            {"@type":"Recipe","name":"Yoast Cookies","recipeIngredient":["1 cup flour"]}
        ]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert!(parsed.found_recipe);
        assert_eq!(parsed.title, "Yoast Cookies");
        assert_eq!(parsed.ingredients, vec!["1 cup flour"]);
    }

    // 2. `@type` as an array.
    #[test]
    fn type_as_array() {
        let html = ld(r#"{"@type":["Recipe","NewsArticle"],"name":"Array Typed"}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert!(parsed.found_recipe);
        assert_eq!(parsed.title, "Array Typed");
    }

    // 3. Top-level array of nodes.
    #[test]
    fn top_level_array() {
        let html = ld(r#"[{"@type":"WebSite"},{"@type":"Recipe","name":"From Array"}]"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert!(parsed.found_recipe);
        assert_eq!(parsed.title, "From Array");
    }

    // 4. Several ld+json blocks, one malformed.
    #[test]
    fn skips_malformed_block_keeps_looking() {
        let html = "<html><head>\
             <script type=\"application/ld+json\">{ this is not json </script>\
             <script type=\"application/ld+json\">{\"@type\":\"Recipe\",\"name\":\"Survivor\"}</script>\
             </head><body></body></html>";
        let parsed = extract_recipe(html, "https://example.com/r");
        assert!(parsed.found_recipe);
        assert_eq!(parsed.title, "Survivor");
    }

    // 5. No Recipe on the page at all — the ADR 0025 fallback.
    #[test]
    fn no_recipe_falls_back_to_title_and_source() {
        let html = "<html><head><title>Just A Blog Post</title>\
                     <script type=\"application/ld+json\">{\"@type\":\"WebSite\"}</script>\
                     </head><body></body></html>";
        let parsed = extract_recipe(html, "https://example.com/blog/post");
        assert!(!parsed.found_recipe);
        assert_eq!(parsed.title, "Just A Blog Post");
        assert_eq!(parsed.source_text, "example.com");
        assert!(parsed.ingredients.is_empty());
        assert!(parsed.steps.is_empty());
    }

    // 6. `recipeInstructions` as `HowToStep[]`.
    #[test]
    fn instructions_as_howto_steps() {
        let html = ld(r#"{"@type":"Recipe","name":"Steps","recipeInstructions":[
                {"@type":"HowToStep","text":"Mix"},
                {"@type":"HowToStep","text":"Bake"}
            ]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.steps,
            vec![
                StepEntry::Step("Mix".into()),
                StepEntry::Step("Bake".into())
            ]
        );
    }

    // 7. `recipeInstructions` as a single string.
    #[test]
    fn instructions_as_single_string() {
        let html = ld(
            r#"{"@type":"Recipe","name":"One Line","recipeInstructions":"Mix everything and bake."}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.steps,
            vec![StepEntry::Step("Mix everything and bake.".into())]
        );
    }

    // 8. `recipeInstructions` with `HowToSection` — the nastiest shape.
    #[test]
    fn instructions_with_sections_are_flattened() {
        let html = ld(
            r#"{"@type":"Recipe","name":"Sectioned","recipeInstructions":[
                {"@type":"HowToSection","name":"The dough","itemListElement":[
                    {"@type":"HowToStep","text":"Knead"}
                ]},
                {"@type":"HowToSection","name":"The filling","itemListElement":[
                    {"@type":"HowToStep","text":"Chop"},
                    {"@type":"HowToStep","text":"Mix"}
                ]}
            ]}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.steps,
            vec![
                StepEntry::Section("The dough".into()),
                StepEntry::Step("Knead".into()),
                StepEntry::Section("The filling".into()),
                StepEntry::Step("Chop".into()),
                StepEntry::Step("Mix".into()),
            ]
        );
    }

    // 9. `image` as an object with `url`.
    #[test]
    fn image_as_object_with_url() {
        let html = ld(
            r#"{"@type":"Recipe","name":"Pic","image":{"@type":"ImageObject","url":"https://example.com/dish.jpg"}}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.image_url.as_deref(),
            Some("https://example.com/dish.jpg")
        );
    }

    // 10. `image` as a bare string.
    #[test]
    fn image_as_bare_string() {
        let html = ld(r#"{"@type":"Recipe","name":"Pic","image":"https://example.com/dish.jpg"}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.image_url.as_deref(),
            Some("https://example.com/dish.jpg")
        );
    }

    // 11. `image` as an array.
    #[test]
    fn image_as_array_takes_first() {
        let html = ld(
            r#"{"@type":"Recipe","name":"Pic","image":["https://example.com/one.jpg","https://example.com/two.jpg"]}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.image_url.as_deref(),
            Some("https://example.com/one.jpg")
        );
    }

    // The favicon-drop rule for `image`.
    #[test]
    fn favicon_image_is_dropped() {
        let html = ld(
            r#"{"@type":"Recipe","name":"No Real Photo","image":"https://example.com/favicon.ico"}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.image_url, None);
    }

    // 12. `recipeYield` as an array.
    #[test]
    fn yield_as_array() {
        let html = ld(r#"{"@type":"Recipe","name":"Y","recipeYield":["4 servings","4"]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.yield_amount_noun,
            Some(("4".to_string(), "servings".to_string()))
        );
    }

    // 13. `recipeYield` as a bare number.
    #[test]
    fn yield_as_number() {
        let html = ld(r#"{"@type":"Recipe","name":"Y","recipeYield":6}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.yield_amount_noun,
            Some(("6".to_string(), "servings".to_string()))
        );
    }

    // recipeYield as free text with its own noun, kept as written.
    #[test]
    fn yield_as_text_with_noun() {
        let html = ld(r#"{"@type":"Recipe","name":"Y","recipeYield":"24 cookies"}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(
            parsed.yield_amount_noun,
            Some(("24".to_string(), "cookies".to_string()))
        );
    }

    // #853: a range or a leading word is no noun.
    #[test]
    fn yield_as_a_range_or_behind_a_word() {
        for (written, amount, noun) in [
            (r#""4 to 6""#, "4", "servings"),
            (r#""4-6 servings""#, "4", "servings"),
            (r#""4 &#8211; 6 servings""#, "4", "servings"),
            (r#""Serves 4""#, "4", "servings"),
            (r#"["24","24 cookies"]"#, "24", "cookies"),
            (r#"{"value":4,"unitText":"loaves"}"#, "4", "loaves"),
        ] {
            let html = ld(&format!(
                r#"{{"@type":"Recipe","name":"Y","recipeYield":{written}}}"#
            ));
            let parsed = extract_recipe(&html, "https://example.com/r");
            assert_eq!(
                parsed.yield_amount_noun,
                Some((amount.to_string(), noun.to_string())),
                "{written}"
            );
        }
    }

    // 14. `recipeCategory` as an array — must not crash the extractor, even
    // though Kamosu has no field to land it on in v1.
    #[test]
    fn category_as_array_does_not_crash() {
        let html = ld(r#"{"@type":"Recipe","name":"Cat","recipeCategory":["Dessert","Snack"]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.title, "Cat");
    }

    // 15. `author` as a single object.
    #[test]
    fn author_as_object() {
        let html =
            ld(r#"{"@type":"Recipe","name":"A","author":{"@type":"Person","name":"Jane Cook"}}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.source_text, "Jane Cook");
    }

    // 16. ISO-8601 durations.
    #[test]
    fn iso8601_durations() {
        let html = ld(r#"{"@type":"Recipe","name":"D","prepTime":"PT20M","cookTime":"PT12M"}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.prep_time_minutes, Some(20));
        assert_eq!(parsed.cook_time_minutes, Some(12));
    }

    // A genuine (non-entity) special character in ingredient text survives
    // JSON-LD's own string escaping intact, untouched by entity decoding.
    #[test]
    fn ingredient_text_is_preserved_verbatim() {
        let html =
            ld(r#"{"@type":"Recipe","name":"E","recipeIngredient":["¼ tsp ground nutmeg"]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.ingredients, vec!["\u{bc} tsp ground nutmeg"]);
    }

    // 17. HTML entities in ingredient text — a real failure mode where a
    // templating system ran a field through an HTML-escaping function before
    // writing the JSON-LD, leaving `&amp;` sitting inside an otherwise-valid
    // JSON string (`<script>` content is raw text under the HTML5 spec, so
    // this is never undone by ordinary HTML parsing — it must be decoded).
    #[test]
    fn html_entities_in_ingredient_text_are_decoded() {
        let html = ld(
            r#"{"@type":"Recipe","name":"Salt &amp; Pepper","recipeIngredient":["salt &amp; pepper","2 cups flour &#39;00&#39;"]}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.title, "Salt & Pepper");
        assert_eq!(
            parsed.ingredients,
            vec!["salt & pepper", "2 cups flour '00'"]
        );
    }

    #[test]
    fn a_lone_ampersand_with_no_matching_entity_is_kept_literally() {
        let html = ld(r#"{"@type":"Recipe","name":"R&D Kitchen","recipeIngredient":["A & B"]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.title, "R&D Kitchen");
        assert_eq!(parsed.ingredients, vec!["A & B"]);
    }

    // Nutrition: taken only where the source gave a number.
    #[test]
    fn nutrition_calories_parsed_when_present() {
        let html = ld(
            r#"{"@type":"Recipe","name":"N","nutrition":{"@type":"NutritionInformation","calories":"308 calories"}}"#,
        );
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.nutrition_calories, Some(308.0));
    }

    // #853: the figure stopped at its thousands separator.
    #[test]
    fn nutrition_calories_past_a_thousands_separator() {
        for written in ["1,200 kcal", "1 200 kcal", "1.200 kcal", "1&#160;200 kcal"] {
            let html = ld(&format!(
                r#"{{"@type":"Recipe","name":"N","nutrition":{{"calories":"{written}"}}}}"#
            ));
            let parsed = extract_recipe(&html, "https://example.com/r");
            assert_eq!(parsed.nutrition_calories, Some(1200.0), "{written}");
        }
    }

    // #853: what no field holds is in the Note, and what a blog writes for
    // search engines is not.
    #[test]
    fn every_time_is_kept_and_the_description_is_not() {
        let note = |fields: &str| {
            let html = ld(&format!(
                r#"{{"@type":"Recipe","name":"T","description":"The BEST","keywords":"best,easy",
                    "tool":"a pan",{fields}}}"#
            ));
            let parsed = extract_recipe(&html, "https://example.com/r");
            (
                parsed.prep_time_minutes,
                parsed.cook_time_minutes,
                parsed.note,
            )
        };
        let kept = |text: &str| Some(text.to_string());
        assert_eq!(
            note(r#""totalTime":"PT1H30M""#),
            (None, None, kept("Total time: 1 hour 30 minutes"))
        );
        assert_eq!(
            note(r#""prepTime":"20 minutes","cookTime":"1 hour","totalTime":"PT80M""#),
            (Some(20), Some(60), None)
        );
        assert_eq!(
            note(r#""prepTime":"overnight","cookTime":"30&#160;to 40 minutes""#),
            (
                None,
                Some(30),
                kept("Prep time: overnight\n\nCook time: 30\u{a0}to 40 minutes")
            )
        );
        assert_eq!(
            note(r#""prepTime":"PT","cookTime":"0 min","totalTime":"PT0M""#),
            (None, None, None)
        );
        assert_eq!(
            note(r#""recipeYield":"4 to 6","nutrition":{"calories":"12.500","fatContent":"9 g"}"#),
            (
                None,
                None,
                kept("Servings: 4 to 6\n\nNutrition: calories 12.500")
            )
        );
    }

    // #853: every accent was lost on a page that is not UTF-8.
    #[test]
    fn a_page_is_decoded_by_the_charset_it_declares() {
        let latin: &[u8] = b"<p>180\xb0C, cr\xe8me</p>";
        let read = "<p>180°C, crème</p>";
        for declared in [
            Some("text/html; charset=ISO-8859-1"),
            Some("text/html;charset=\"windows-1252\""),
            Some("text/html"),
            None,
        ] {
            assert_eq!(decode_page(latin, declared), read, "{declared:?}");
        }
        // A header that says the western default over a page that is UTF-8.
        assert_eq!(
            decode_page(read.as_bytes(), Some("text/html; charset=iso-8859-1")),
            read
        );
        // One broken byte does not turn a UTF-8 page into another charset.
        let broken = [read.as_bytes(), b"\xff"].concat();
        assert!(decode_page(&broken, None).starts_with(read));
        for meta in [
            r#"<meta charset="iso-8859-2">"#,
            r#"<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-2">"#,
        ] {
            let page = [meta.as_bytes(), b"\xb3"].concat();
            assert!(
                decode_page(&page, Some("text/html")).ends_with('ł'),
                "{meta}"
            );
            // The header comes first.
            assert!(
                decode_page(&page, Some("text/html; charset=windows-1252")).ends_with('³'),
                "{meta}"
            );
        }
        let page = [r#"<meta charset="utf-16">"#.as_bytes(), "é".as_bytes()].concat();
        assert!(decode_page(&page, None).ends_with('é'));
    }

    // #853: a cookie question or a login page took the place of the link.
    #[test]
    fn a_page_with_no_recipe_on_another_site_is_kept_by_the_link_given() {
        let reel = "https://www.instagram.com/reel/POSTID/";
        let video = "https://www.youtube.com/watch?v=VIDEOID";
        for (asked, ended, kept) in [
            (video, "https://consent.youtube.com/m?continue=x", video),
            (reel, "https://www.instagram.com/accounts/login/", reel),
            (
                "https://www.instagram.com/share/reel/TOKEN/",
                "https://www.instagram.com/accounts/login/",
                "https://www.instagram.com/share/reel/TOKEN/",
            ),
            (
                "https://blog.example/tart",
                "https://login.example/?next=tart",
                "https://blog.example/tart",
            ),
            // The same site, with or without its `www.`.
            (
                "http://blog.example/tart",
                "https://www.blog.example/tart/",
                "https://www.blog.example/tart/",
            ),
            // Where the redirects found the video itself.
            ("https://youtu.be/VIDEOID", video, video),
            (
                "https://vm.tiktok.com/CODE/",
                "https://www.tiktok.com/@cook/video/7000",
                "https://www.tiktok.com/@cook/video/7000",
            ),
        ] {
            assert_eq!(link_to_keep(asked, ended), kept, "{asked}");
        }
    }

    // #853: one empty step refused the whole page.
    #[test]
    fn blank_steps_and_lines_are_dropped() {
        let html = ld(r#"{"@type":"Recipe","name":"&#160;","author":" &#160;",
                "recipeIngredient":["flour","&#160;",""],
                "recipeInstructions":["Mix","","&#160;","&nbsp;",{"@type":"HowToStep","text":"&#160;"},
                    {"@type":"HowToSection","name":"&#160;","itemListElement":["Bake"," "]}]}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.title, "example.com");
        assert_eq!(parsed.source_text, "example.com");
        assert_eq!(parsed.ingredients, ["flour"]);
        assert_eq!(
            parsed.steps,
            [
                StepEntry::Step("Mix".to_string()),
                StepEntry::Step("Bake".to_string())
            ]
        );
    }

    #[test]
    fn nutrition_absent_stays_absent() {
        let html = ld(r#"{"@type":"Recipe","name":"N"}"#);
        let parsed = extract_recipe(&html, "https://example.com/r");
        assert_eq!(parsed.nutrition_calories, None);
    }

    // A real fetch of bbcgoodfood.com's own JSON-LD shape (captured in the
    // research doc) — the fixture the recommendation itself was built from.
    #[test]
    fn bbcgoodfood_shape() {
        let html = ld(r#"{"@type":"Recipe","name":"Chocolate chunk cookies",
            "recipeIngredient":["120g butter softened","75g light brown sugar"],
            "cookTime":"PT12M","prepTime":"PT20M",
            "nutrition":{"@type":"NutritionInformation","calories":"308 calories"}}"#);
        let parsed = extract_recipe(
            &html,
            "https://www.bbcgoodfood.com/recipes/chocolate-chunk-cookies",
        );
        assert_eq!(parsed.title, "Chocolate chunk cookies");
        assert_eq!(parsed.ingredients.len(), 2);
        assert_eq!(parsed.prep_time_minutes, Some(20));
        assert_eq!(parsed.cook_time_minutes, Some(12));
        assert_eq!(parsed.nutrition_calories, Some(308.0));
    }

    #[test]
    fn favicon_url_detection() {
        assert!(looks_like_favicon("https://example.com/favicon.ico"));
        assert!(looks_like_favicon(
            "https://example.com/assets/favicon-32.png"
        ));
        assert!(!looks_like_favicon("https://example.com/photos/dish.jpg"));
    }

    /// The guard itself, checked directly against known public and private
    /// addresses (ADR 0033) — no server needed for this part.
    #[test]
    fn the_guard_denies_private_addresses_and_allows_public_ones() {
        let acl = guarded_acl();
        for bad in [
            "http://127.0.0.1/",
            "http://10.0.0.1/",
            "http://192.168.1.1/",
            "http://169.254.169.254/", // cloud metadata endpoint
            "http://[::1]/",
        ] {
            let url = Url::parse(bad).unwrap();
            assert!(
                acl.validate_url(&url).is_err(),
                "{bad} should have been denied"
            );
        }
        let good = Url::parse("http://8.8.8.8/").unwrap();
        assert!(
            acl.validate_url(&good).is_ok(),
            "a public address should be allowed"
        );
    }

    /// A real HTTP round trip against a local server, proving the redirect
    /// *policy* itself — not just address classification — actually rejects
    /// a hop into a private address. The server's own loopback address is
    /// allow-listed purely so the request can be dialled at all; the redirect
    /// target is a different, still-denied private address, so this exercises
    /// exactly the gap ADR 0033 warns about: installing the resolver without
    /// the redirect policy (or vice versa) leaves a hole.
    #[tokio::test]
    async fn a_redirect_to_a_private_address_is_refused() {
        let router = axum::Router::new().route(
            "/start",
            axum::routing::get(|| async {
                axum::response::Redirect::temporary("http://10.0.0.1/private")
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });

        let acl = Acl::new()
            .deny_local_network()
            .allow_ip_when(|ip| ip.is_loopback());
        let client = guarded_client(&acl).unwrap();
        let url = format!("http://127.0.0.1:{}/start", addr.port());
        let result = client.get(&url).send().await;
        assert!(
            result.is_err(),
            "a redirect to a private address must be refused"
        );
    }

    /// Locks in the exact boundary ADR 0033 names ("5 redirects"): a chain of
    /// five hops must complete, and a sixth must be refused. Written after an
    /// off-by-one (`>=` instead of `>`) let only four hops through in an
    /// earlier version of this code — a real HTTP round trip, since the
    /// crate's own docs don't spell out whether `previous().len()` counts the
    /// hop about to be taken or the ones already behind it.
    #[tokio::test]
    async fn exactly_five_redirects_are_allowed_and_a_sixth_is_refused() {
        use axum::response::IntoResponse;

        async fn chain_of(hops: u32) -> String {
            let router = axum::Router::new().route(
                "/hop/{n}",
                axum::routing::get(
                    |axum::extract::Path(n): axum::extract::Path<u32>| async move {
                        if n == 0 {
                            axum::response::Html("done").into_response()
                        } else {
                            axum::response::Redirect::temporary(&format!("/hop/{}", n - 1))
                                .into_response()
                        }
                    },
                ),
            );
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move {
                axum::serve(listener, router).await.unwrap();
            });
            format!("http://127.0.0.1:{}/hop/{hops}", addr.port())
        }

        let acl = Acl::new()
            .deny_local_network()
            .allow_ip_when(|ip| ip.is_loopback());
        let client = guarded_client(&acl).unwrap();

        let five = client.get(chain_of(5).await).send().await;
        assert!(five.is_ok(), "5 redirects must be followed: {five:?}");

        let six = client.get(chain_of(6).await).send().await;
        assert!(six.is_err(), "a 6th redirect must be refused");
    }

    /// A loopback server answering `routes`, on `ip`. Its address and how
    /// many requests reached it.
    async fn counting_server(
        ip: &str,
        routes: axum::Router,
    ) -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = hits.clone();
        let routes = routes.layer(axum::middleware::from_fn(
            move |request: axum::extract::Request, next: axum::middleware::Next| {
                counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                next.run(request)
            },
        ));
        let listener = tokio::net::TcpListener::bind(format!("{ip}:0"))
            .await
            .unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
        (base, hits)
    }

    /// The guard, letting through 127.0.0.1 alone, so a test server can be
    /// dialled there and 127.0.0.2 stands for the local network.
    fn guard_but_for_one_loopback() -> Acl {
        Acl::new()
            .deny_local_network()
            .allow_ip_when(|ip| ip == std::net::IpAddr::from([127, 0, 0, 1]))
    }

    /// A short link is followed hop by hop to the first address that names a
    /// post, which is never asked for itself: here it is TikTok's, and no
    /// test reaches TikTok (#497).
    #[tokio::test]
    async fn a_short_link_is_followed_to_its_post_and_no_further() {
        let (base, hits) = counting_server(
            "127.0.0.1",
            axum::Router::new()
                .route(
                    "/SHORTCODE/",
                    axum::routing::get(|| async { axum::response::Redirect::permanent("/t/HOP/") }),
                )
                .route(
                    "/t/HOP/",
                    axum::routing::get(|| async {
                        axum::response::Redirect::temporary(
                            "https://www.tiktok.com/@somecook/video/7000000000000000000?_r=1&_t=CODE",
                        )
                    }),
                ),
        )
        .await;
        let led_to =
            follow_to_a_post(&format!("{base}/SHORTCODE/"), guard_but_for_one_loopback()).await;
        assert_eq!(
            led_to.as_deref(),
            Some("https://www.tiktok.com/@somecook/video/7000000000000000000?_r=1&_t=CODE")
        );
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    /// A hop to the local network is refused before it is dialled, and the
    /// short link then leads nowhere.
    #[tokio::test]
    async fn a_short_link_is_not_followed_onto_the_local_network() {
        let (inside, inside_hits) = counting_server(
            "127.0.0.2",
            axum::Router::new().route(
                "/{*rest}",
                axum::routing::get(|| async {
                    axum::response::Redirect::temporary("https://www.instagram.com/reel/POSTID/")
                }),
            ),
        )
        .await;
        let (base, _) = counting_server(
            "127.0.0.1",
            axum::Router::new().route(
                "/share/reel/TOKEN/",
                axum::routing::get(move || {
                    let inside = inside.clone();
                    async move { axum::response::Redirect::temporary(&format!("{inside}/hop")) }
                }),
            ),
        )
        .await;
        let led_to = follow_to_a_post(
            &format!("{base}/share/reel/TOKEN/"),
            guard_but_for_one_loopback(),
        )
        .await;
        assert_eq!(led_to, None);
        assert_eq!(inside_hits.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    /// A link that answers with no redirect, or with one that never names a
    /// post, leads nowhere Kamosu knows.
    #[tokio::test]
    async fn a_short_link_that_leads_to_no_post_leads_nowhere() {
        let (base, _) = counting_server(
            "127.0.0.1",
            axum::Router::new()
                .route(
                    "/gone/",
                    axum::routing::get(|| async { axum::http::StatusCode::NOT_FOUND }),
                )
                .route(
                    "/home/",
                    axum::routing::get(|| async { axum::response::Redirect::temporary("/?_r=1") }),
                )
                .route("/", axum::routing::get(|| async { "Home" }))
                .route(
                    "/loop/",
                    axum::routing::get(|| async { axum::response::Redirect::temporary("/loop/") }),
                ),
        )
        .await;
        for path in ["gone", "home", "loop"] {
            let led_to =
                follow_to_a_post(&format!("{base}/{path}/"), guard_but_for_one_loopback()).await;
            assert_eq!(led_to, None, "{path}");
        }
    }

    #[test]
    fn a_share_link_is_known_by_its_shape_and_its_file_sits_beside_it() {
        let on = |url: &str| share_link(url).map(|link| link.bundle_url);
        assert_eq!(
            share_link("https://recipes.example/s/4b8c6f26"),
            Some(ShareLink {
                token: "4b8c6f26".to_string(),
                page_url: "https://recipes.example/s/4b8c6f26".to_string(),
                bundle_url: "https://recipes.example/s/4b8c6f26/bundle".to_string(),
            })
        );
        assert_eq!(
            share_link("http://192.0.2.7:5266/s/4b8c6f26/in/fr?from=chat")
                .map(|link| link.page_url)
                .as_deref(),
            Some("http://192.0.2.7:5266/s/4b8c6f26"),
            "the page that names its sharer is the link's own, whichever Translation was pasted"
        );
        assert_eq!(
            share_link("https://recipes.example/s/oeufs-a-la-creme-k7m2xq/in/en"),
            Some(ShareLink {
                token: "oeufs-a-la-creme-k7m2xq".to_string(),
                page_url: "https://recipes.example/s/oeufs-a-la-creme-k7m2xq".to_string(),
                bundle_url: "https://recipes.example/s/oeufs-a-la-creme-k7m2xq/bundle".to_string(),
            }),
            "a link named after its recipe is one Secret, name and all (#682)"
        );
        assert_eq!(
            on("https://recipes.example/s/4b8c6f26/").as_deref(),
            Some("https://recipes.example/s/4b8c6f26/bundle"),
            "a trailing slash is the same link"
        );
        assert_eq!(
            on("http://192.0.2.7:5266/s/4b8c6f26/in/fr?from=chat#method").as_deref(),
            Some("http://192.0.2.7:5266/s/4b8c6f26/bundle"),
            "a Translation's page shares the one file; query and fragment go"
        );
        for not_one in [
            "https://recipes.example/s/",
            "https://recipes.example/s/4b8c6f26/sheet",
            "https://recipes.example/s/4b8c6f26/in/",
            "https://recipes.example/blog/s/4b8c6f26",
            "https://recipes.example/recipes/s",
            "ftp://recipes.example/s/4b8c6f26",
            "not a url",
        ] {
            assert_eq!(on(not_one), None, "{not_one}");
        }
    }

    // #540: a time the duration crate would panic on, or one too long to
    // add up, is no time, and the recipe still reads.
    #[test]
    fn an_impossible_time_is_no_time() {
        for written in ["PT-5M", "PT99999999999999999999H", "PT1e30M", "1e30"] {
            let html = ld(&format!(
                r#"{{"@type":"Recipe","name":"T","prepTime":"{written}","cookTime":"PT12M"}}"#
            ));
            let parsed = extract_recipe(&html, "https://example.com/r");
            assert_eq!(parsed.title, "T", "{written}");
            assert_eq!(parsed.prep_time_minutes, None, "{written}");
            assert_eq!(parsed.cook_time_minutes, Some(12), "{written}");
        }
    }

    /// Set in the copy of this test binary that
    /// [`a_proxy_variable_routes_no_guarded_fetch`] starts with proxy
    /// variables in its environment.
    const IN_THE_PROXIED_COPY: &str = "KAMOSU_TEST_IN_THE_PROXIED_COPY";

    /// A proxy named in Kamosu's environment is never used by a guarded
    /// fetch (#526). Through a proxy, the proxy looks up the host's name, so
    /// the guard never sees the address a link leads to. The variables are
    /// set on a second copy of this test binary, never on this process, so
    /// no other test running beside it builds a client that reads them.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_proxy_variable_routes_no_guarded_fetch() {
        if std::env::var_os(IN_THE_PROXIED_COPY).is_some() {
            return fetch_through_the_named_proxy().await;
        }
        let proxy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_url = format!("http://{}", proxy.local_addr().unwrap());
        let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = hits.clone();
        tokio::spawn(async move {
            use tokio::io::AsyncWriteExt;
            while let Ok((mut stream, _)) = proxy.accept().await {
                counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 7\r\n\r\nproxied")
                    .await;
            }
        });

        let name = format!(
            "{}::a_proxy_variable_routes_no_guarded_fetch",
            module_path!().split_once("::").unwrap().1
        );
        let mut copy = std::process::Command::new(std::env::current_exe().unwrap());
        copy.args([name.as_str(), "--exact", "--nocapture", "--test-threads=1"])
            .env(IN_THE_PROXIED_COPY, "1")
            .env_remove("NO_PROXY")
            .env_remove("no_proxy");
        for variable in [
            "HTTP_PROXY",
            "http_proxy",
            "HTTPS_PROXY",
            "https_proxy",
            "ALL_PROXY",
            "all_proxy",
        ] {
            copy.env(variable, &proxy_url);
        }
        let ran = tokio::task::spawn_blocking(move || copy.output().unwrap())
            .await
            .unwrap();
        let printed = String::from_utf8_lossy(&ran.stdout);
        assert!(ran.status.success(), "the proxied copy failed:\n{printed}");
        assert!(
            printed.contains("1 passed"),
            "the proxied copy ran no test:\n{printed}"
        );
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "a guarded fetch went through the proxy"
        );
    }

    /// The proxied copy's half: every guarded client asked for `localhost`
    /// at the port the counting proxy listens on. The name resolves to this
    /// machine, so the guard refuses it. Through the proxy, or past a guard
    /// that let it through, the parent counts a hit.
    async fn fetch_through_the_named_proxy() {
        let proxy = std::env::var("HTTP_PROXY").unwrap();
        let port = proxy.rsplit_once(':').unwrap().1;
        let client = guarded_client(&guarded_acl()).unwrap();
        let link = format!("http://localhost:{port}/tart");
        let answer = client.get(&link).send().await;
        assert!(answer.is_err(), "{link} answered: {answer:?}");
        let short = format!("http://localhost:{port}/SHORTCODE/");
        assert_eq!(follow_to_a_post(&short, guarded_acl()).await, None);
    }
}

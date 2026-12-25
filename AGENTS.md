# AGENTS.md

Tracker instructions: `docs/agents/issue-tracker.md`; coding standards: `CODING_STANDARDS.md`, read at review.

Project conventions for Kamosu. Host-specific conventions live in
`AGENTS.local.md`; vocabulary lives in `GLOSSARY.md`; decisions live in
`docs/adr/`. **Where the spec and an ADR disagree, the ADR wins.**

## Dependencies

**The registry is the source of truth for every version number.** A version
you write from memory is a version that was current on your training cutoff,
which is not today.

Add a dependency by letting its package manager resolve it:

```sh
cargo add <crate>              # writes the current version into Cargo.toml
npm install <package>          # writes the current version into package.json
npx sv create                  # scaffolds SvelteKit at its current version
```

A version string typed by hand into `Cargo.toml` or `package.json` is a bug,
the same way a permission check inside a Door is a bug.

**Kamosu's own version is set by `just release-prepare` and by nothing else**
(ADR 0047). It stands in `Cargo.toml`, `Cargo.lock`, `ui/package.json` and
`ui/package-lock.json`, and a hand edit to any of the four is the same bug.

**Svelte's own documentation for models is committed to this repo.** Read
`docs/svelte/llms-small.txt` before writing any Svelte or SvelteKit code, and
search `docs/svelte/llms-full.txt` for what the small file omits. This is not
optional: Svelte was chosen over React on the argument that a model reaching for
Svelte 4 habits is a risk closable at build time, and these files are what closes
it (ADR 0012). Both are pinned; `docs/svelte/README.md` says to which version and
how to refresh them. The small file still shows SvelteKit 2's `svelte.config.js`
and `$lib`: Kamosu is on SvelteKit 3, configured in `ui/vite.config.ts` and
importing shared code as `#lib/<file>.js`, and that README lists what else the
small file has wrong.

**Read the library's current documentation before writing against it.** Use the
**Context7** MCP server before writing code that calls a library API, even when
you believe you know the API. Getting the version number right and then calling
a function that was renamed two releases ago is the same failure wearing a
different hat.

Two calls, in order:

1. `context7_resolve-library-id` with `libraryName` (**and** `query` — both are
   required; the query says what you're trying to do and ranks the results).
2. `context7_query-docs` with the `libraryId` that returned (pin a version when
   one is offered, e.g. `/tokio-rs/axum/axum_v0_8_4`) and a `query` scoped to
   **one concept per call** — multi-concept queries return mush.

**Take the current version when a dependency is first added, then hold it.**
Chasing a major release mid-build is a rewrite, not an upgrade; upgrade
deliberately, as its own piece of work.

**Holding a version is not the same as ignoring an advisory.** `just audit`
checks every tree: cargo-deny against RustSec, and `npm audit` against
GitHub's database for the interface and for the docs site. It is the one
reason to move a version outside a deliberate upgrade. A published vulnerability or a yanked release is a fact about the
world, not a new feature you are chasing. This is why no Dependabot or Renovate
runs here: automated version-bump pull requests would fight the paragraph above
every week, and `just audit` gives the security half without the churn. Read
what it reports rather than obeying it — `npm audit`'s suggested remedy is
routinely a downgrade that breaks more than it fixes. Advisories judged not to
apply are recorded, with the reasoning, in `deny.toml` for the Rust tree,
`ui/npm-audit-exceptions.json` for the interface's and
`site/npm-audit-exceptions.json` for the docs site's.

**`just audit` runs without anyone remembering to**, in
`.github/workflows/audit.yml`: on every pull request into `dev`, and weekly
against `dev`. A failure on the weekly run opens one issue, or comments on it
while it stays open, so it is seen without anyone watching the Actions tab.

**Kamosu pins its compiler.** `rust-toolchain.toml` fixes the Rust version so
every machine and every CI run builds identically. Pinning the toolchain and
letting crates float are not in conflict: one is the kitchen, the other is the
ingredients.

## Branching

All work happens on a branch off `dev`. Never commit to `dev` or `main`
directly, whatever the size of the change. Both are protected on GitHub: each
takes a pull request and nothing else, from an admin too.

Before the first edit, check the current branch and cut one if you are sitting
on a protected branch:

```sh
git branch --show-current
git switch -c <prefix>/<short-slug> dev
```

Use `feature/`, `fix/`, `docs/`, or `refactor/` as the prefix. Push that branch
and open a pull request against `dev`; `main` is the release branch and receives
only merges from `dev`, which `.github/workflows/release-source.yml` checks.

**While a release is open, nothing else merges into `dev`.** From the moment
`just release-prepare` cuts `docs/release-v<version>` until `just
release-publish` has merged the release, leave every other pull request open
(see Releasing).

`dev` refuses a direct push, so cutting the branch after the work is committed
means moving commits off a branch you cannot push, not a quick fix. Check first.

Every merge is a merge commit, including `dev` into `main`. Do not squash, do
not rebase-merge, and never force-push `dev` or `main`.

**Whoever built a pull request merges it.** GitHub asks for nobody's approval,
so the gate is the work's own: `just check` and `just test` pass, the review's findings are
settled, and live acceptance has passed on the code being merged. Run the two
once on the finished, reviewed code, and not again before the commit or the
merge: a run on contents that already passed only reports that pass (see
Building, testing and running). Then merge
with a merge commit, as `gh pr merge <number> --merge` does, and confirm the
merge commit is on `dev`. A host that keeps a second copy of the repository
says in its `AGENTS.local.md` what to do after a merge; do that before moving on.

**A pull request closes its ticket by naming it**: `Closes #N` in the title, the
body or a commit message. GitHub acts on that only for the default branch, which
is `main`, so `.github/workflows/close-issues-on-dev.yml` does it when a pull
request merges into `dev`. It reads one number after each keyword, so two
tickets take `Closes #1, closes #2`, and it does not read the sentence around
the keyword: "does not fix #7" closes #7. Never close a ticket by hand before
its pull request has merged.

## The changelog

`CHANGELOG.md` opens with `## Unreleased`, and a release is cut from it.

**A ticket that changes what a person running Kamosu sees or does adds its line
under `## Unreleased`, in the same commit as the change.** That person is a
cook, an Operator, or an agent at the MCP Door. A ticket with nothing for them
to notice adds no line: a refactor, a test, a tool under `ui/tools/`, a change
to these instructions.

- **One line per change**, written for that reader in the voice the file
  already has: what Kamosu does now, and what it did before where that is the
  news.
- **Under the heading it belongs to**: Added, Changed or Fixed. A change someone
  must act on when upgrading goes under `### After upgrading`, which comes
  first.
- **A fix to something still under `## Unreleased` gets no line of its own.**
  Correct the line already there. The same goes for a change that is reverted
  or replaced before a release: take its line out.
- **End the line with its issue as `[#N]`**, and add `[#N]: <url>` to the block
  of definitions at the foot of the section, in number order. A change with no
  issue names its pull request the same way.
- **The changelog is public.** It names no instance, no host and no person.

**A ticket that changes what a person sees or does also updates its page on
the docs site, in the same commit**, as it adds its changelog line (#800). A
page names the code it describes as `describes:` in its frontmatter, and
`just check` ends by naming each page that describes code the branch
changed. Read each one it names, and change what it says that is no longer
true. It prints and never fails: a change that leaves the page true leaves it
alone. Three tables are held to the code by tests in `site/tests/`: the
settings page's variables against `src/config.rs`, and the Runner reference's
against `src/runner.rs`, `src/model_relay.rs` and `agent-image/`.

## Releasing

A release is cut by two commands and nothing else (ADR 0047). **Read
`docs/releasing.md` before running either**: it is the runbook, with the
checklist, the release hook's contract and every refusal.

```sh
just release-prepare <version>   # retake the pictures, the bump pull request, its checklist and a draft release; run again after the bump merges, the pull request into main
just release-publish <version>   # merge, tag, have the hook build the images, publish, have the hook move the docs site and the demo
just release-library <folder>    # the checklist's library check: a copy of a real library through every migration
just sample-library              # the checklist's Demo check: build the Sample Library from sample-library/story.json
```

- **Only the maintainer approves a release's title and notes.** Show the draft
  as it stands on GitHub and stop. Run `just release-publish` only after the
  reply "approved" in this same session, and ask again if the text changed or
  the session is new.
- **Both commands resume.** One run again after a failure carries on at the
  first step not done. Never finish a step by hand in its place.
- **Neither force-pushes, moves a tag or replaces a published version.** A
  release found broken after publishing is fixed by the next patch version.
- **The bump branch is pushed by `just release-prepare` and no other way.** It
  runs `just check` and `just test` before it pushes, and trusts a commit
  already on the remote to have passed them.
- **The scripts are in `ui/tools/`**, and their tests run in `just test`.
  `release-publish` reads a checklist item only in its exact wording, which
  `ui/tools/release-common.mjs` holds for both commands.

## Building, testing and running

Everything runs through `just` at the repo root — never a hand-rolled
`cargo run &`, which leaks a process holding the port.

```sh
just check      # fmt + clippy + prettier + eslint + svelte-check + the freshness gates (below) + the copy guard
just test       # the behaviour suite (real Operations, real SQLite) + the screen, dev tools' and docs site's tests
just format     # apply Prettier to ui/ — the Svelte half of `cargo fmt`
just audit      # every dependency tree against its advisory database (needs network)
just css        # regenerate assets/app.css and the icon PNGs from ui/ (their source)
just client     # regenerate the typed client from the Catalogue (see The interface)
just ui-build   # build the Svelte app into ui/build, which the binary embeds
just dev-start  # server on 5266 AND vite on 5174, both on 0.0.0.0; prints both URLs
just dev-status # each half running? since when? build-cache size
just dev-logs   # follow .dev/kamosu.log and .dev/vite.log together
just dev-stop   # stops both process groups
just docker-build && just docker-run   # the one-mount-one-port install, as a stranger runs it
just agent-image    # Kamosu's image from this tree, for the Runner, then the agent's image (#315, #317), built by Docker and loaded into Podman (#882)
just runner-start   # both beside the dev instance, settings from ~/.config/kamosu-runner.env
just runner-logs    # follow the Runner and its agent
just runner-stop    # stop both; a Job the Runner held waits again once the hold lapses
KAMOSU_RUNNER_AS=<user> just runner-start   # the same three in that user's rootless Podman, capped (#381)
just site-build     # the docs site into site/dist, static files only; a dead link fails it (#793)
just site-preview   # build the docs site for this machine's LAN address and serve it there on 5267
just site-preview-stop   # stop the docs preview
```

**`just check` and `just test` run only what the branch needs, and their first
line says which mode** (#616). `ui/tools/gate.mjs` decides:

- **Full mode** is everything listed above, exactly as strong as before. It runs
  whenever the branch changed anything but documentation since its merge base
  with `dev`, committed or not, and on every run `just release-prepare` makes.
  Production's nightly has no test step, so this run is the last full check
  before production.
  A full `just test` runs every part whatever the others did (#957), and ends
  by naming each one that failed with the command that runs it alone. Only a
  build that fails stops it at once.
- **Site mode** runs when every changed path is documentation or the docs
  site's (#793): anything under `site/` but `site/describes.mjs`, which the
  gate itself runs and so counts as code (#800), and `CHANGELOG.md`, which the
  site's changelog page reads, as `isSite` in the gate decides. `check` builds the
  site, which fails on a dead link, a token the site wears that
  `ui/src/app.css` lost, or half the counter's settings, then reads what it
  built (`site/check-build.mjs`). `test` runs the site's own tests and the
  tests that read documentation. Nothing else is built. Full mode runs the
  site's two as well, as the last steps of `_check-full` and `_test-full`, so
  a change to the tokens, the fonts or the mark builds the site too.
- **Docs-only mode** runs when every changed path is documentation the site
  does not read: anything
  under `docs/`, and every Markdown file at the repository root but the ones a
  test reads, as `isDocumentation` in the gate decides (#658). A new root
  Markdown file is documentation from the start. `SECURITY.md` is the one
  exception today, because `tests/defences.rs` reads it, so changing it runs
  in full mode. Markdown anywhere else, such as `agent-image/instructions.md`,
  counts as code. Docs-only mode builds nothing.
  `check` runs no step, since none of its checks reads documentation, and
  `test` runs the tests that do, today the Docker Hub page test and the quick
  start test, which holds the README's to the install page's (#798). A new
  test under `ui/tools/` that reads a document under `docs/` or a root
  Markdown file goes into `DOCS_READING_TESTS` in the gate, since docs-only
  mode runs that list. Any other test that reads a root Markdown file, such
  as a Rust one, puts that file on the gate's exception list beside
  `SECURITY.md` instead, so changing it runs in full mode.
- **A remembered pass.** After a pass, each recipe writes a record under the
  Cargo target folder (`kamosu-passes/`, never in Git) naming the hash of the
  files as they stood and the mode. Run again on the same contents with a clean
  worktree, it reports that pass and exits at once. Any edit, or any
  uncommitted or untracked file, runs it again. A pass before a commit counts
  after it, because the record is of the contents, not the commit. A wider
  pass answers a narrower run: full answers site and docs-only, site answers
  docs-only. A narrower pass never answers a wider one.

`KAMOSU_CHECK_MODE=full just check` forces full mode and ignores the record.

**Looking at the dev instance has recipes of its own** (#216), so no ticket
writes a browser script by hand. The scripts are in `ui/tools/`, and Playwright
is a dev dependency of `ui/`: never load it from anywhere else.

```sh
just dev-session <label>          # sign in as the account in .env; prints the cookie file's path, nothing else
just dev-session-end <label>      # end that one Session
just screens <folder> <path>…     # a whole-page picture of each path at every size, in pieces past 32,767px; fails on a console error, a sideways scroll, a size not photographed or a screen still changing after 30s
just screens-same <before> <after>   # names the pictures that differ, and fails if any do
just proto-new <issue>-<slug> <path>…   # .dev/prototypes/<issue>-<slug>/: the real screens as static pages
just proto-serve <name> <port>    # serve .dev/prototypes/<name>/ to the LAN, caching off
just ux-measure <folder> [--everyday | <screen>…]   # the UX audit's counts and pictures of every screen, or of the named ones, on throwaway instances
just ux-walk <folder> [task…]     # each audit task's path as pictures, its Depth, and the evaluators' hand-over command
just docs-pictures [picture…]     # every picture the docs show, or the named ones, retaken from the Sample Library into docs/
```

- **`just ux-measure` never measures the dev instance** (#629). Opening the
  cooking screen starts a cooking and the share screen makes a Share Link, so
  it copies the dev library into a throwaway instance on a spare port, starts a
  second one empty for the empty screens and the pages a secret link opens, and
  removes both. It counts the measures of
  `docs/research/ux-reading-crowding-and-finding.md`, section 3, all but Depth,
  which `just ux-walk` counts. The table and pictures stay in `.dev/`.
- **A UX fix measures its own screens, against the audit's numbers** (#684).
  A full run takes about 25 minutes (19 November 2026), so a fix names its
  screens, the `screen` column of `measures.csv`: `just ux-measure .dev/after
  plan shopping` measures those alone, at every size and Language a full run
  gives them. An unknown name fails at once and lists every name.
  - **Before** is the audit's rows for those screens, committed in
    `docs/design/2026-11-19-ux-audit-measures.csv`, with no run. A screen whose
    code changed since 19 November 2026 (`git log --since=2026-11-19` on its
    route and the components it draws) is measured, named, before the fix
    changes it, and that run is its before.
  - **After** is one named run of the ticket's screens, again after each fix
    that moves them.
  - **Compare the interface's columns**: its words, explanations, controls,
    tapped areas, overlaps, room and the rest. The `content_words_*` columns
    count the recipes', and each run copies the dev library as it stands now,
    so they move with no screen changing: read them as approximate.
  - **Say how long a run will take before starting it.** Each run prints its
    `run time` last; take the figure from the last run of that size, or the
    25 minutes of a full one.
- **`just ux-walk` records each task of the UX audit as pictures** (#639), one
  before every step of its shortest path and one at its finish line, panels and
  messages caught open, at `phone-402` in English. The tasks and their paths
  are declared once, in `ui/tools/ux-tasks.mjs`, each step named by the words
  a person sees, so a changed or missing control fails the run with the task,
  the step and a picture of where it stopped. Each task walks a fresh copy of
  the Sample Library, which the recipe builds first, on a throwaway instance
  signed in through `kamosu recover`, never the dev instance, since the tasks
  write. The link task fetches one real public recipe page. Beside the
  pictures it writes `depth.csv`, the Depth table, and `handover/`, which an
  evaluator's empty folder takes whole: `node walk.mjs` there hands the
  pictures over one at a time and keeps each guess in `guesses.jsonl`. All of
  it stays in `.dev/`.
- **`just docs-pictures` takes every picture the docs show** (#792), the
  README's six among them, each declared once in `ui/tools/docs-pictures.mjs`:
  its file under `docs/`, the cook who looks, its size, its Language, and its
  path, each step named by the words a person sees as `just ux-walk`'s are. It
  builds the Sample Library into a throwaway folder and takes each picture on
  a throwaway instance of it, never the dev instance. It fixes all three
  clocks at the list's `CLOCK`: the Sample Library's build and the instance
  run under libfaketime (the `libfaketime` package), the browser on
  Playwright's clock, so the same code writes the same files on any day. It
  ends naming the files that differ from what is committed, and its run time.
  A picture that needs something the Sample Library lacks gets it in the
  story, never staged by hand. Like `just ux-walk`, it builds `ui/build`, which
  leaves a running vite answering 500: run `just dev-start` after it, as it
  says when it ends. A failed picture leaves where it stopped, and its
  instance's log, in `.dev/docs-pictures/`. `just release-prepare` retakes
  them all and commits the ones that changed on the bump branch, and
  `.github/workflows/pictures.yml` takes them weekly on `dev`, opening an
  issue when a picture's steps broke (#801, ADR 0063).
- **The sizes are written once**, in `ui/tools/sizes.mjs`. A script that needs a
  screen size imports it from there.
- **"Is the phone unchanged?" is two sets of pictures.** Run `just screens` into
  a "before" folder under `.dev/` when a ticket is claimed, while the worktree is
  still clean, and into an "after" folder once it is built. `just screens-same`
  compares them. No stash and no second worktree.
- **A Session's Secret stays out of the transcript.** A script is handed the
  path of a cookie file and gives the cookie to its browser itself, as
  `signedInContext` in `ui/tools/dev.mjs` does. `screens` and `proto-new` sign in
  on their own as a Session named `tools`.
- **`just screens … --webkit` runs in Safari's engine**, which has shown a fault
  Chrome did not (#198). Fetch it once with `cd ui && npx playwright install webkit`.
- **`just screens … --locale nl` draws the screens in Dutch**, or in any
  Language the interface speaks, and so does `just proto-new` (#496). It moves
  only the interface's words: what the server writes follows the account's
  Reading Language.
- **A page taller than 32,767 pixels is photographed in pieces**, top to bottom
  with no gap and no overlap, as `<path>.<size>-1.png`, `-2.png` and on (#522).
  WebKit refuses one picture past that height. Chrome takes it, but `just
  screens` holds both engines to the limit, so they write the same files. `just screens-same` pairs pieces by name, so
  a page that went from one picture to pieces, or to a different count, differs.
- **`.env` at the repo root says where and as whom.** `KAMOSU_DEV_HOST` is the
  dev instance's address, reached over HTTPS because a Session cookie is Secure.
  `KAMOSU_DEV_ADMIN_NAME` and `KAMOSU_DEV_ADMIN_PASSWORD` are the account. The
  browser is the Chrome on the path unless `KAMOSU_DEV_BROWSER` names another.
- **Where no recipe fits, a one-off browser script opens its browser with
  `openBrowser`** from `ui/tools/dev.mjs` (#685), then uses `signedInContext` and
  `openSettled` from there as it needs, with `readSecret` for the cookie file.
  It never calls `chromium.launch()` or another Playwright launcher itself:
  Playwright's own Chromium is not installed, so the call fails. Safari's engine
  is `openBrowser({ webkit: true })`. Only a run `openBrowser` cannot make, with
  a window or a kept profile, calls a launcher, and gives it
  `executablePath: chromePath(devEnv())` from the same file.
- **A path with `?` in it is quoted** at the prompt, as in
  `just screens .dev/after '/recipes?q=tart'`, or the shell reads it as a pattern.
- **`just proto-serve` serves a prototype by name and nothing else.** The whole
  LAN can read what it serves, and the repo root holds `.env`.

**Development is two processes side by side** (ADR 0028): the binary serves the
Operations on **5266**, vite serves the interface on **5174** and proxies
everything the binary owns to it, so a browser only ever talks to one origin.
Open the 5174 URL. Both ports are fixed with no environment variable — 5173 is
taken on the dev host, and vite runs with `--strictPort` so a silent fallback to
another port cannot happen. `dev-start` is always safe to re-run for both.

**`just test` needs Linux and the `sqlite3` command-line tool on the path.**
One behaviour test runs `sqlite3` as the other process that opens the database
beside a running Kamosu, and reads `/proc/self/fdinfo` (#130, #215). The
SQLite Kamosu bundles hides the fault that test looks for, and an older one
does not.

**It needs `python3` on the path too.** The Runner's tests start the real
program as a Runner, and its agent command there is a short Python stand-in
that writes a recipe with the Job Key it was handed (#274).

**And `openssl`.** The dev tools' test that their Chrome speaks HTTP/1.1 to a
server offering HTTP/2 makes a throwaway certificate with it, since Chrome
speaks HTTP/2 over TLS alone (#640).

**And a Chrome**, the one the dev tools drive (`KAMOSU_DEV_BROWSER` in `.env`,
or the first on the path). jsdom lays nothing out, so the screen test that a
long word breaks inside its box hands the drawn page to it to be measured
(#385).

**`.claude/cloud-prepare.sh` gives a Claude Code cloud machine what `just check`
and `just test` need and it lacks**, once, before a session starts there (#966).
Update it when either needs a new tool, or a new folder gets its own libraries.

`dev-clean` reclaims build cache by deleting cargo's intermediate folders
(`deps`, `build`, `incremental`, `.fingerprint`, `examples`) in each profile
folder of the target directory, `CARGO_TARGET_DIR` or `target/`. It keeps the
finished programs at the top of each profile and everything outside the
profiles, so it is safe on a target directory several projects share (#565).
The next build of every project sharing it starts from scratch. Dev state lives
in gitignored `.dev/`.

**Layout is settled by a formatter in both languages** — `cargo fmt` for Rust,
Prettier for `ui/` — and `just check` fails on either. Never argue with them and
never hand-format; run `just format` and move on. Two things `ui/.prettierignore`
excludes are worth knowing before you try to "fix" them: the generated files,
because `just check` compares them byte-for-byte against a fresh regeneration,
and `ui/src/app.css`, because Tailwind passes that file's indentation through
into the compiled stylesheet that ships.

**Lints are held to the same standard in both languages** — `cargo clippy -D
warnings` for Rust, `eslint --max-warnings 0` for `ui/`. The ESLint net is
deliberately narrow, because svelte-check and a strict `tsconfig` already catch
most of what it would: what is left is the part a type checker cannot see.
`ui/eslint.config.js` explains the two Svelte rules Kamosu turns off and what
each was guarding — read the reasoning before turning either back on.

## The docs site

The docs site (#791, #793, [ADR 0062](docs/adr/0062-the-docs-site-is-one-markdown-folder-built-by-starlight.md))
is Astro Starlight in `site/`, a project of its own beside `ui/`, built to
static files. It shows the latest release only.

- **Its pages are plain Markdown** in `site/src/content/docs/<language>/`,
  English in `en/`: frontmatter and CommonMark, GitHub's `> [!NOTE]` notes and
  tables, no MDX and no tabs. A link to another page is written from the root,
  `/en/run/install/`; a page's pictures sit beside it, in
  `<language>/pictures/<page>/`.
- **A page names the code it describes** as `describes:` in its frontmatter
  (#800), which `just check` reads, and `site/describes.mjs` explains.
- **Read `site/src/content/docs/_rules.md` before writing or changing a page.**
  It holds the rules for a page (voice, shape, pictures, words), drawn from
  the maintainer's choices on #793. A page uses the words the interface uses,
  as `GLOSSARY.md` and `ui/messages/en.json` hold them, and names roles, never
  a person.
- **A page's pictures are declared in `ui/tools/docs-pictures.mjs`** and taken
  by `just docs-pictures`, from the Sample Library, never staged by hand.
- **Every page is checked by an agent before it is done**, by the method for
  its reader: `site/src/content/docs/_checking-a-cook-page.md` (a cold reader
  on a throwaway Sample Library) or
  `site/src/content/docs/_checking-an-operator-page.md` (an agent on a clean
  machine, with Docker and with rootless Podman).
- **The look is Kamosu's, read at every build**: `site/kamosu-look.mjs` takes
  the colours and typefaces from `ui/src/app.css`, the fonts from
  `assets/fonts/`, the mark from `assets/img/`. Never write a colour in the
  site's stylesheet; a test fails on one.
- **Every page has a plain-text copy** at its address with `.md` for the
  closing slash, and `llms.txt` lists them.
- **The visit counter is two settings of the build**,
  `KAMOSU_DOCS_UMAMI_SCRIPT` and `KAMOSU_DOCS_UMAMI_WEBSITE_ID`, both or
  neither. `KAMOSU_DOCS_SITE` is the address it is built for. No host but the
  public docs address is named in the repository.
- **Starlight is held at the version it was added at.** Moving it is its own
  piece of work, as any dependency upgrade is.

## Design tokens

What Kamosu looks like is **one generated stylesheet**, `assets/app.css`,
compiled from `ui/src/app.css` — Tailwind 4 theme tokens that replace Tailwind's
palette, type scale, spacing and radii wholesale (`just css` regenerates).

**`ui/src/app.css` is the current value of every token; the dated design records
under `docs/design/` are not.** A record says what was chosen on one day and is
never updated, so a token it names may since have moved — `--hero-h` did, when
#81 put the recipe's title on its hero. Read the record for *why* a direction
was taken and the stylesheet for what is true now, and when you move a token,
say in a comment beside it which decision moved it.
The committed output is what the binary embeds at compile time, so a cargo build
never needs Node — but `just check` regenerates it into a temp directory and
**fails if what is committed has drifted from `ui/`**. Never hand-edit
`assets/app.css`; change `ui/src/app.css` and run `just css`.

**What a control looks like under the pointer is written once**, at the foot of
`ui/src/app.css` (#203, ADR 0044), for every link, button and list row there is.
Never write a `hover:` class on a screen. A surface says what darkens on it through
`--under-pointer`, and a control with a fill of its own is named in that block
fill by fill. A new fill class on something clickable does nothing under the
pointer until it has a line there, and a screen test fails until it does. The rules sit outside every layer on purpose,
so they beat the utility a control was written with. A picture that is itself
the thing to click takes the class `brightens`.

**A type size is a count of `--type-unit`, and no other length is written in rem**
(#228, ADR 0046). The unit is 1px until the reader's own text size moves it, up
to 1.35px, so `calc(26 * var(--type-unit))` is 26px at rest. The root's font
size is the system's text size, and a width in rem would grow with someone's
reading. Never write a font size in px on a screen: use a `text-*` token, and add
one beside the others when a new size is chosen. `ui/src/lib/type-unit.spec.ts`
fails on a px font size or a rem length in `ui/src/app.css`. Kamosu has no dark
mode, on purpose (ADR 0045).

**Tailwind reads `ui/src/` and nothing else**, declared with `source(none)` and
an explicit `@source` at the top of `ui/src/app.css`. The automatic detection
that replaced sweeps every non-gitignored file under `ui/` — including config
files and the prose inside their comments — and a bare utility word written in a
comment emits a real rule into the stylesheet that ships. If a new place ever
holds markup (the Rust-rendered Share Link page will), add an `@source` line for
it rather than removing the scoping.

## The interface

**Read `docs/ux-rules.md` before writing or changing a screen**, as you read
`docs/svelte/llms-small.txt` before writing Svelte. It holds Kamosu's own
interface rules, drawn from the UX audit, each with its source.

The frontend is **Svelte 5 + SvelteKit on `adapter-static` + TypeScript +
Tailwind 4 + Paraglide**, and it is **compiled into the binary** (ADR 0028) —
never copied beside it. `rust-embed` reads `ui/build` from disk in a debug build
and embeds it in a release build, so a frontend change recompiles no Rust and a
release binary that would ship no interface fails in `build.rs` instead.

**The interface calls Kamosu through a client generated from the Catalogue.**
`kamosu catalogue` prints every Operation's declaration as JSON; `just client`
turns that into `ui/src/lib/api/catalogue.ts`. It is the third thing built by
walking the one declaration list, after the two Doors, so the frontend and the
Core cannot disagree about an Operation's shape. Never edit the generated file:
change `src/catalogue.rs`, run `just client`, and commit both. `just check`
fails if what is committed has drifted.

**Screens are tested against a Catalogue-derived stand-in.** `standIn({ … })` in
`ui/src/lib/api/stand-in.ts` answers what a test says — and checks every answer
against the output schema the Catalogue declares first. A test can lie about the
values; it cannot lie about the shape. Screens take their client from context,
never from `fetch`.

**Every bottom sheet is drawn by one frame, `ui/src/lib/SheetFrame.svelte`**
(#196, ADR 0044): a bottom sheet on the phone layout, a window in the middle of
the room on the wide one. This is the panel that rises over a screen, and has
nothing to do with the **Sheet** of `GLOSSARY.md`, a recipe set for paper. The frame owns the dimmed page, Escape, the caret going in and
coming back, and Enter. A screen hands it content and never writes
`role="dialog"` itself; a screen test fails if one does.

**A file or a link is dropped only where a drop has one meaning, and both halves
of that are in `ui/src/lib/drop.svelte.ts`** (#204, ADR 0044). `DropZone` is one
place that takes a drop: it says what is held over it and hands over what was let
go. `keepDropsOut`, started once by the root layout, turns away every drop no
zone took, so a browser never opens a dropped file in place of Kamosu. `FilePlace`
is a zone for one file of one kind, a photograph or a Crouton export (#205): the
place wears `DropCover` where it is big enough and `DropHere` where it is not. A drop is
the act a button already does, run through that button's own code, and it says
offline what the button says. Never read `dataTransfer` on a screen.

**`svelte-check` runs strict and its warnings are failures**, Svelte's
accessibility warnings included (ADR 0012). **Paraglide compiles every phrase to
a function**, so a misspelt key is a build error; messages live in
`ui/messages/<language>.json`, one file per Reading Language, each holding every
phrase. Every Dutch phrase, the server's and the screens', uses the words in
`ui/messages/nl-words.md`.

## Project layout

```
build.rs            refuses a release build that would ship no interface
src/admission.rs    what a request must meet before a Door reads it: the
                    accept loop and its header deadline, the whole-request
                    deadline, the cap on requests at once, a stranger's
                    small body, and which Origin is the instance's own (#368)
src/backups.rs      a Backup: one archive of the database and the
                    Photographs, a daily, a weekly, two monthly and one
                    taken by hand, the rotation paused after a restore
                    (ADR 0039, ADR 0064)
src/bundles.rs      a Bundle: one recipe's worth of Vault, written as a zip of
                    readable notes and a .kamosu/ sidecar (ADR 0020)
src/calendar_file.rs
                    a Calendar Link's file: the Meal Plan as iCalendar text,
                    written by hand, and its route outside the Catalogue,
                    as the Share Link page's is (ADR 0059, #491)
src/catalogue.rs    the Catalogue: every Operation declared once
src/core/           the Core, one file per area, all adding to one `Core`:
  mod.rs            the Core itself, startup, `execute` with the only
                    authorisation check in Kamosu, and Credential resolution
  accounts.rs       people, logins, Sessions, Access Keys, invites, recovery,
                    changing your own password, a Person's Reading
                    Language, Operator
  calendar_links.rs a Person's Calendar Link: making, reading and ending
                    it, and the calendar file its Secret reads (ADR 0059,
                    #491)
  demo.rs           a Demo: the way a visitor arrives, the refusal
                    every route outside the Catalogue gives, and its
                    Sample Library poured in at startup and every day
                    at 04:00 UTC, its dates moved forward, the Meal
                    Plan's days by a step of their own (ADR 0052,
                    #403, #404, #490)
  kitchens.rs       Kitchens, their members, and leaving one: who sees
                    whose recipes (ADR 0041)
  cookbooks.rs      Cookbooks: who may change a recipe, joining and
                    separating two, variations, and the may-see and
                    may-change checks every area calls, an Operator
                    acting as one on a call that says `as_operator`
                    among them (ADR 0041, ADR 0049, #131, #302)
  recipes.rs        creating, saving, reading a recipe; threads and divergence;
                    unfolding components; `parse_recipe_content`; a Step's
                    lines corrected by hand (ADR 0054)
  tags.rs           Tags, and putting one on a recipe
  related.rs        Related Recipes (#105)
  runners.rs        Runner Keys, a Runner taking a Job, renewing its hold and
                    reporting how it ended, the Job Key that comes with one
                    and the one recipe its writes are held to, who reads an
                    agent's Job, whether the instance has a Runner, and the
                    House Notes every Job carries to its agent (ADR
                    0048, #260, #262, #263, #264, #266, #268, #344)
  shelves.rs        the home shelves, and the shelf entry every list shows
  translation.rs    translation and a Branch's Language
  sent_to_agent.rs  everything a Person sent the agent, in one list: what
                    was sent as far as Kamosu holds it, how it ended, and
                    what to do next where it failed (#463)
  reading_again.rs  a Co-author asking for an agent to read a recipe again
                    from its kept Original, a file handed over again, or
                    its Source's link, and whether one can (#272, #273)
  read_marks.rs     a recipe's read mark: one short value a shelf entry gives
                    it, and `get_recipe`, `get_thread` and `shopping_basis`
                    too, by which a phone learns its kept copy is behind.
                    Worked out from the rows those three read, and stored
                    nowhere, so a new fact in one of them is added here
                    (#869)
  readings.rs       Ingredient Lines, Readings, Foods and Food merges
  passkeys.rs       passkeys: signing in with one, adding one after the
                    password, the list a Person keeps, and the address each
                    works at (#370)
  originals.rs      pasted text, a PDF or a picture handed to an agent, or
                    several pictures as the pages of one recipe (#452),
                    kept under originals/ for its Job's Job Key alone and
                    in no Backup, and deleted 30 days after its Job ended.
                    A small copy of a picture and a PDF's first words are
                    kept beside it for the list of sends, and go with it
                    (#463).
                    The same file handed over again is known by its
                    contents, and a Job that failed on one is asked
                    again from it (#269, #270, #271, #273)
  cooking.rs        Attempts and promotion
  keeping_photographs.rs
                    storing, reading and sweeping Photographs
  imports.rs        Crouton, staged uploads, the import ledger
  share_links.rs    Share Links, the public address, and the page a
                    stranger holding one sees (ADR 0018, ADR 0026)
  sheets.rs         Sheets: a recipe set as a PDF (ADR 0023)
  carrying_bundles.rs
                    Bundles out and in: writing one, previewing and
                    receiving one (ADR 0020)
  sharing.rs        adding from a phone's Share menu: `add_this`, which
                    decides where a link, text, photos or a PDF go, waits
                    for a link's page, and words the answer in the asker's
                    Reading Language, and the Shortcut versions it serves
                    (ADR 0055, #452)
  shopping_list.rs  the shopping list
  meal_plan.rs      the Meal Plan: each Person's own days ahead, a recipe
                    planned on a day or a week at a Yield, written words,
                    moving and ordering, the plan following its
                    recipe when Cookbooks join, and days sent to the
                    Shopping List, each meal keeping what it sent, and
                    whether each recipe was cooked, read off the cook's
                    Attempts on their own calendar each time the plan is
                    read (ADR 0058, #486, #487, #488, #489)
  search.rs         word search and Meaning Search
  search_words.rs   the words of a search and whether a line holds one:
                    ligatures, apostrophes and hyphens read either way.
                    ui/src/lib/search-words.ts is the same rule for the
                    phone, so change the two together (#851)
  security_record.rs
                    the Security Record: sign-ins, wrong passwords, keys
                    and changes to the instance, kept 90 days, each also
                    one `kamosu-security` log line (#371, the
                    docs site's /en/run/security/)
  keeping_backups.rs
                    taking and listing Backups, the last failure, and
                    carrying on after a restore (#837)
  limits.rs         how long a recipe's short texts and a name may be, what
                    becomes of a longer one an Import or a web page brings,
                    and a stored one a cooking could only send in part (#967)
  shared.rs         the few helpers several areas call and none owns
src/cookbook_migration.rs
                    migration 36's Rust half: every recipe moved from the
                    Kitchen that held it into a Cookbook (#131)
src/crouton.rs      reading a Crouton export into import candidates: lines rebuilt
                    from split fields, favicons and nutrition text left out (#69)
src/other_apps.rs   another recipe app's export: the one shape every app's
                    reader hands its recipes over in, and the asking of each
                    reader in turn which app made the file, by what is in
                    it. A refusal is data, and unpacking stops at a limit at
                    every level (#412)
src/mealie.rs       Mealie's recipe export in that shape: each line as
                    Mealie shows it, a line pointing at another recipe with
                    Mealie's copy of it, a Step's picture. Its test files,
                    and where each came from, are in tests/fixtures/mealie/
                    (#413)
src/mealie_backup.rs
                    Mealie's backup in that shape: each recipe put back
                    together from Mealie's tables and read by the export's
                    reader, the households a cook chooses between, and each
                    "I Made This" a cooking that lands as a finished Attempt
                    naming its cook (ADR 0053). No password or token column
                    is read. Mealie's own samples of every era are in
                    tests/fixtures/mealie/anonymised/ (#418)
src/paprika.rs      Paprika's export in that shape: a zip of one gzip per
                    recipe, its ingredients and directions split into lines
                    and Steps as written, its own photo before the website's.
                    Its test file is in tests/fixtures/paprika/ (#414)
src/tandoor.rs      Tandoor's default export in that shape: a zip of one zip
                    per recipe, its lines written out from amount, unit,
                    food and note, and each named step's ingredients a
                    Section. Its test files are in tests/fixtures/tandoor/
                    (#415)
src/schema_org.rs   recipe files in the format web pages carry, schema.org's
                    Recipe, as Nextcloud Cookbook, RecipeSage, Recipya,
                    CookCLI and Tandoor write them, in that shape: a
                    recipe's text read by the web-link import's own mapping,
                    and its times, Yield and calories read here for a page
                    and a file alike (#853). What a page lacks is read here, each app under its own source kind told
                    by the file's shape. Its test files are in
                    tests/fixtures/schema-org/ (#416)
src/bar_assistant.rs
                    Bar Assistant's export in that shape: its JSON-LD read as
                    recipe files are, and its own JSON Schema format, which
                    keeps the garnish, the glass and an ingredient's range
                    (#416)
src/kitchenowl.rs   KitchenOwl's household export in that shape: one JSON
                    file, each recipe's steps read out of its markdown
                    description, each line an item's amount and name, and
                    no photo. Its test files are in
                    tests/fixtures/kitchenowl/ (#417)
src/db.rs           the SQLite file under /data — WAL on, migrations forward-only
src/entities.rs     the HTML entities importers undo in text that was never HTML
src/jobs.rs         slow work: two lanes (one for strangers, ADR 0032), progress, results
                    and an agent's Job, which waits for a Runner in neither lane
                    and is running while one holds it, with a Job Key minted
                    each time a Runner takes it. The hold has a deadline, and
                    a Job is tried a fixed number of times. It is cancelled
                    waiting or held. One reading an Original waits with no
                    recipe until its agent creates one, unless it reads a
                    recipe again (ADR 0048, #261, #262, #263, #266, #267,
                    #269, #273)
src/language.rs     a Branch's Language, read off the recipe's own text (ADR 0006)
src/words.rs        which words read which recipe, and every list a word file
                    may hold (ADR 0057). The words themselves are data, one
                    file per Language in src/words/, built into the binary:
                    change a word there, never in code. A Language's grammar
                    stays in code
src/words/          en.toml, fr.toml, es.toml, nl.toml, and every.toml for the
                    Unit spellings every Language writes
src/dutch.rs        Dutch grammar: stems for plurals and diminutives, and how a
                    compound names its main word (#495)
src/meaning.rs      Meaning Search: the model Kamosu does not ship, and the
                    index it builds from the recipes (ADR 0029)
src/operations.rs   the functions the Catalogue's declarations name
src/schema.rs       the Catalogue's declared input, compiled into the thing
                    that checks it — shape only, in the Core at dispatch, so
                    both Doors inherit it (#85)
src/reading.rs      reading an Ingredient Line into a Reading — where the
                    number ends, the Unit ends and the Food begins. Its
                    vocabulary is the word files', not its own (ADR 0036,
                    ADR 0057)
src/step_uses.rs    which Ingredient Lines a Step uses, by the short names
                    recipes call them after the list (#184). A short name
                    holds the name's main word, which sits at the end the
                    Branch's Language puts it (#212). A line is taken from
                    the section the Step works in, and the food itself
                    before what is made from it (#439)
src/units.rs        Units, scaling and conversion: the closed set of Units,
                    reading a quantity, Cup Weight, a Component's share, and
                    the one subordinate line beside an Ingredient Line,
                    rounded and worded (ADR 0016)
  durations.rs      the timer a Step offers, read out of its text (#157)
  temperatures.rs   each temperature a Step offers in the other system:
                    an oven on the ladder (#150), and one the Step reads on
                    a thermometer by arithmetic (#842)
src/video_link.rs   a link to an Instagram, YouTube or TikTok post told
                    apart from the code each share adds: what two links are
                    matched by, also as `link_identity` in SQL, and what a
                    recipe's Source keeps, and a short link told by its
                    shape, which web_import.rs follows to its post. Its
                    real shapes are in tests/fixtures/shared-links.json
                    (#464, #497)
src/web_import.rs   the web link importer: a page's schema.org recipe
                    data, and the guarded fetch every outbound byte for
                    it passes through (ADR 0033), a short video link
                    followed to its post among them (#497)
src/written_figures.rs
                    the figures a source writes as text: what a recipe
                    makes, its calories and its times, read one way for a page, a recipe file,
                    Mealie and Paprika (#853)
src/page_text.rs    the text of a page's own article, found as a reader
                    would and written out as a browser copies it, for a
                    link with no recipe data on an instance with no
                    Runner (#301)
src/runner.rs       the Runner: `kamosu runner`, which asks one Kamosu for
                    Jobs and starts an agent command in a fresh folder for
                    each, or hands each to an agent at a Unix socket. Its
                    client is its own, apart from the guarded one (ADR 0033,
                    ADR 0048, #274, #317)
src/sample_library.rs
                    a Demo's Sample Library built from its story through
                    the real Operations, by a Core with no Door, each
                    step moved back to its own day (#404). `kamosu
                    sample-library` builds it on its own
src/model_relay.rs  the Runner's model relay: the provider's key the Runner
                    holds, added to the agent's model requests for the
                    length of a Job and sent to one address alone, so the
                    agent holds a stand-in worth nothing (#372), and only
                    on a request for a model's answer or the model list
                    (#539)
src/pdf.rs          the text out of a recipe PDF, for the paste reader; a
                    scan holds none and is refused (#176). Read by Kamosu
                    started again as `kamosu read-pdf`, held to a memory
                    cap and a time limit (#373)
src/slow_work.rs    work too slow for a request worker, moved aside: a
                    password, a picture, a PDF's reader (#370, #373)
src/web_door.rs     Axum router generated by walking the Catalogue
src/share_page.rs   the public Share Link page, drawn by the server for a
                    stranger holding the link, outside the Catalogue (ADR
                    0026, #65)
src/mcp_door.rs     MCP endpoint generated by walking the Catalogue
src/browser_policy.rs
                    the three safety headers every answer carries: CSP,
                    nosniff and Referrer-Policy (#139)
src/config.rs       the eight optional environment variables
src/http_min.rs     dependency-free HTTP client for the self-run healthcheck
src/design_tokens.rs embeds and serves the generated stylesheet, fonts and icons
src/interface.rs    embeds and serves the built Svelte app; owns the fallback
tests/parity.rs     both Doors materialise every Operation — drift breaks the build
tests/behaviour.rs  behaviour through real Doors against a real database file
tests/runner.rs     the real program started as a Runner beside a test
                    Kamosu, with a stand-in for the agent: a command, or
                    one at a Unix socket started again after each Job as
                    its container is (#274, #317)
tests/*_corpus.rs   the same, against the real 86-recipe Crouton export —
                    #[ignore]d, since samples/crouton/ is personal and gitignored:
                    run with `cargo test --test <name> -- --ignored`.
                    They carry `test = false`, so `just test` does not build
                    them; `just check` type-checks them instead. Naming one
                    still builds and runs it, exactly as that command does.
                    meaning_corpus.rs also wants a network and ~220 MB of model,
                    which it keeps in .dev/meaning-model between runs
tests/release_library.rs
                    a copy of a real library carried through every migration,
                    for the release checklist. `#[ignore]`d and `test = false`
                    like the corpus checks; `just release-library` runs it
ui/                 the Svelte app; ui/src/app.css is the design tokens' source
ui/tools/           the dev tools `just` runs against the dev instance: sign in,
                    photograph screens, capture and serve a prototype (#216).
                    The two release commands live here too (ADR 0047)
site/               the docs site: Astro Starlight, its pages plain Markdown
                    under src/content/docs/<language>/, built to static
                    files in site/dist (#793, ADR 0062)
sample-library/     the story a Demo's Sample Library is built from, and
                    the photographs it names, embedded in the binary.
                    Its README says how the story is written (#404)
agent-image/        the agent beside a Runner, in an Alpine image of its own,
                    which every release publishes as battermanz/kamosu-agent
                    and builds again only when this folder changed:
                    opencode, the tools a Job needs, the instructions it
                    follows, the program that takes one Job from the
                    Runner through a socket and ends, and the fence that
                    keeps it off the host's network (#315, #317, #345,
                    #372, the docs site's /en/run/runner/)
docs/releasing.md   the release runbook
docs/docker-hub/    the Docker Hub page of the image: its overview and its one-line
                    description, published by a release and never edited on
                    Docker Hub (#235)
docs/svelte/        Svelte's documentation for models, pinned (read this first)
```

## How the program is shaped

Every Operation is declared once in the Catalogue — name, input, output,
required permission, the function that performs it — and **both Doors are built
by walking that declaration list at startup** (ADR 0001). There is no place to
hand-write a web-only route; adding an Operation means adding one entry to the
Catalogue and both Doors grow it in the same commit.

- The web API is deliberately RPC-shaped (`POST /api/op/<name>`). Rewriting it
  as REST destroys the parity guarantee; don't.
- **A permission check written inside a Door is a bug.** Authorisation happens
  once, in the Core, keyed on the Credential. Doors only carry the Secret.
- **What a Job Key may call is the `job_key` mark on each declaration, and that
  mark is a security boundary** (ADR 0048). A new Operation is `JobKey::Never`.
  Marking one for a Job Key takes a decision of the ADR's weight, and
  `the_job_keys_list_is_these_operations` in `tests/behaviour.rs` fails until
  the name is added there on purpose.
- **A Job Key's write is held to its Job's recipe in `Core::execute`, never in
  the Operation** (#264). The mark says which: `WritesItsRecipe` names the
  recipe in `branch_id`, and any other recipe answers as one that is not
  there. `CreatesItsRecipe` creates the recipe of a Job that has none, once,
  and the Core makes it the Job's own (#269). Where the asker's own change
  would start a Copy, the write is refused and the Job fails. No Operation
  decides what a Job may reach. A Job Key may use two routes outside the
  Catalogue: `POST /api/photographs`, by the mark on `upload_photograph`, and
  `GET /api/originals/<job_id>` for its own Job's Original, with
  `/api/originals/<job_id>/<page>` for each later page of several pictures.
- **What an Add-only key may call is the `add_only_key` mark on each
  declaration, and that mark is a security boundary too** (ADR 0055). A phone's
  Shortcut keeps the key in plain view. A new Operation is `false`, and
  `the_add_only_keys_list_is_these_operations` in `tests/behaviour.rs` holds
  the list, `add_this` and `get_job`, by name. Its one route outside the
  Catalogue is `POST /api/uploads`, through `authenticate_to_stage_upload`;
  every other route refuses it in the Core.
- **A save knows which Job is writing, and that is all any Operation knows of
  Jobs** (#265). `save_onto_branch` writes it on the Version's row beside the
  Access Key, folds a Job's saves into the one Version that Job wrote, and
  refuses a save that would leave a second, failing the Job. This is about
  how many Versions a Job leaves, never about what it may reach.
- The MCP door speaks revision `2026-07-28`, stateless, no handshake.

## Changing what a recipe holds

A Version's id is the fingerprint of its content, and that is the whole of how
two people who never spoke are known to hold the same recipe (ADR 0004). **A
field holding nothing is no part of it** (ADR 0038): `null`, the empty list and
the empty object are stripped before the hash, so a field added to a recipe
starts out empty on everything already written and moves no existing id.

That makes the ordinary case free and leaves exactly one trap. **Before adding a
field to `parse_recipe_content`, ask what it defaults to on a recipe that
predates it.**

- **Empty (`null` or `[]`) — the normal answer.** Nothing else to do. No id
  moves, no migration, no Bundle already written is orphaned.
- **Anything else** — `0`, `"metric"`, `false` — **re-fingerprints the entire
  library.** Every Version id changes, and every row naming one has to change
  with it: `branches`, `branch_versions`, `folded_versions`, `readings`,
  `attempts`, `meaning_vectors`, `job_keys`,
  `deleted_recipe_versions`. Migration 29 is the worked example and the only time
  Kamosu has done it. Either give the field an empty default instead, or write
  that migration deliberately and say so in an ADR.

`a_field_added_to_a_recipe_moves_no_existing_id` in `src/core/recipes.rs` fails the build
on the second case. A new field also goes into `CONTENT_FIELDS` beside
`parse_recipe_content`, the list `edit_recipe` merges onto the head (#164);
`an_edit_can_change_every_field_a_recipe_holds` fails the build until it does. Two behaviour tests guard the rest: one sweeps a database
carried forward from an earlier schema, which fails if a migration rewrote
`versions.content` without re-fingerprinting it, and one drives every path that
writes a Version and checks the same thing on what the Doors produced. `version_fingerprint(content)`
is registered on every SQLite connection, so the same question can be asked of
a live instance:

```sh
sqlite3 /data/kamosu.db 'SELECT COUNT(*) FROM versions WHERE id <> version_fingerprint(content);'
```

It answers zero from a Kamosu binary, and only from one — the function is
Kamosu's, not SQLite's.

## Meaning Search ships no model

**Kamosu ships no weights** (ADR 0029), so nothing about EmbeddingGemma is in
the image, in the repository, or in a Backup. An Operator accepts Google's
terms through an ordinary Operation at either Door, `download_meaning_model`
fetches ~220 MB into `/data/model/` at a **pinned revision**, and
`build_meaning_index` reads the library. An instance that never does any of
that searches by words and is complete — which is the state every instance
starts in and most stay in.

Two consequences worth knowing before touching `src/meaning.rs`:

- **The index is derived, never truth.** Every vector rebuilds from the recipes,
  which is what makes turning Meaning Search off a thing that discards nothing.
  It is brought level with the library on a short tick rather than inside a
  save, because re-embedding a recipe is seconds of model inference and a save
  is an Immediate Operation.
- **The database lock is never held across inference.** `build` reads what is
  owed, releases, embeds, and takes the lock again to write one recipe's rows.
  Holding it across a first build would freeze the instance for minutes.
- **Exactly one build runs at a time**, held by a mutex on `MeaningSearch`. What
  is owed is read before anything is written, so two builds would find the same
  recipes owing and put every one of them in the index twice.

What it costs an instance that turns it on: about **220 MB** on disk under
`/data/model/`, a few hundred megabytes of memory once the model is loaded, and
a first index build measured in minutes on a small machine — 86 recipes took
several on the dev host. An instance that leaves it off pays none of that: the
model is never loaded and the tick that keeps the index level returns
immediately.

## Where the truth lives

**The database is the truth; the Vault is a published copy** (ADR 0003). This
inverts Hatchdoor, this project's usual precedent — if you know Hatchdoor, do
not assume its Markdown-is-truth rule applies here. Deleting Kamosu's database
loses every account, cooking history and shopping list, and no Vault rebuilds
them.

Vocabulary lives in `GLOSSARY.md`; decisions live in `docs/adr/`. Where the spec
and an ADR disagree, the ADR wins.

# Kamosu development ritual. Run `just` with no argument to list everything.

# Every later ticket runs the app through these recipes — never by hand, never a
# leaking `cargo run &`. Dev and production share port 5266; no environment
# variable overrides it here.

default:
    @just --list

# ── Knobs set once ────────────────────────────────────────────────────────────

# Warn about the build cache at this many bytes. 20 GiB to start; raise it only
# with a reason written down.
build_cache_limit_bytes := "21474836480"

# Where the dev server keeps its pidfile, logfile and database. Disposable.
dev_dir := ".dev"
pid_file := dev_dir + "/kamosu.pid"
log_file := dev_dir + "/kamosu.log"

# Development is two processes side by side (ADR 0028): the binary serves the
# Operations on 5266, vite serves the interface on 5174 and proxies everything
# the binary owns to it. Both ports are fixed — 5173 is taken on the dev host,
# and vite runs with --strictPort so a silent fallback is impossible.
backend_port := "5266"
vite_port := "5174"
vite_pid_file := dev_dir + "/vite.pid"
vite_log_file := dev_dir + "/vite.log"

# How long a stopping process group gets to exit on its own before it is killed
# outright. The server can take a while: it finishes slow work it already began
# before its process ends, and a first Meaning Search build of 86 recipes took
# several minutes on the dev host. Stopping is meant to wait for that (#130).
stop_timeout_seconds := "300"

# The cargo target directory — respect CARGO_TARGET_DIR where a host sets one.
target_dir := env_var_or_default("CARGO_TARGET_DIR", "target")

# The binary, built once per invocation.
binary := target_dir + "/debug/kamosu"

# ── Running the app ───────────────────────────────────────────────────────────

# Bring the whole thing up: the binary on 5266 and vite on 5174, both bound to
# 0.0.0.0 so they are reachable across the LAN. Open the vite URL — it serves the
# interface and proxies everything the binary owns to it, so a browser only ever
# talks to one origin. Pidfiles and logfiles for both live under .dev/.
#
# Always safe to re-run, for both ports: whatever a previous run tracked is
# stopped, anything else holding either port is killed — including something
# someone started by hand — and each port is waited on until it is actually free.
dev-start:
    #!/usr/bin/env bash
    set -euo pipefail
    just _free-port {{backend_port}} {{pid_file}} "the server"
    just _free-port {{vite_port}} {{vite_pid_file}} "vite"

    mkdir -p "{{dev_dir}}"

    # 1. The binary. Started under its own session so the whole group is ours.
    cargo build
    setsid env KAMOSU_DATA_DIR="{{dev_dir}}/data" \
        "{{binary}}" serve >>"{{log_file}}" 2>&1 &
    echo $! > "{{pid_file}}"
    just _await-port {{backend_port}} "{{log_file}}" "the server"

    # 2. Vite. It proxies to the binary, so it comes up second.
    just _npm-deps
    setsid env sh -c 'cd ui && exec npm run --silent dev' >>"{{vite_log_file}}" 2>&1 &
    echo $! > "{{vite_pid_file}}"
    just _await-port {{vite_port}} "{{vite_log_file}}" "vite"

    lan_ip="$(ip -4 addr show scope global 2>/dev/null | grep -oP '(?<=inet\s)\d+(\.\d+){3}' | head -1)"
    [[ -n "${lan_ip}" ]] || lan_ip="$(hostname -I | awk '{print $1}')"
    echo "started: server pid $(cat {{pid_file}}), vite pid $(cat {{vite_pid_file}})"
    echo "logs:    {{log_file}} and {{vite_log_file}}   (just dev-logs to follow both)"
    echo "app:     http://${lan_ip}:{{vite_port}}      <- open this one"
    echo "api:     http://${lan_ip}:{{backend_port}}"
    just _warn-cache-size

# Internal: make a port free and keep it that way. Stops whatever a previous
# dev-start tracked there (the whole process group, waited on until it has
# exited), stops anything else holding it, including something started by hand,
# and waits for the port to actually free. Always safe to re-run, which is the
# property the whole ritual rests on.
_free-port port pid_file what:
    #!/usr/bin/env bash
    set -euo pipefail
    just _stop-group "{{pid_file}}" "{{what}}" quiet
    squatters="$(ss -ltnp 2>/dev/null | grep ':{{port}} ' | grep -oP 'pid=\K[0-9]+' | sort -u || true)"
    for pid in ${squatters}; do
        echo "stopping stray process on {{port}} (pid ${pid})"
        kill "${pid}" 2>/dev/null || true
    done
    for pid in ${squatters}; do
        just _await-exit pid "${pid}" "stray process ${pid}"
    done
    for _ in $(seq 1 100); do
        if ! ss -ltn 2>/dev/null | grep -q ':{{port}} '; then break; fi
        sleep 0.1
    done
    if ss -ltn 2>/dev/null | grep -q ':{{port}} '; then
        echo "error: port {{port}} is still busy after waiting" >&2
        exit 1
    fi

# Internal: stop the process group a pidfile tracks, and return only once every
# process in it has exited (#130). A freed port is not enough: the server drops
# its listener at once, then finishes slow work it already began before its
# process ends, and all that while it can still write to the database. A new
# server started beside it would be a second writer. `quiet` leaves out the
# lines about nothing having been there to stop.
_stop-group pid_file what quiet="":
    #!/usr/bin/env bash
    set -euo pipefail
    if [[ ! -f "{{pid_file}}" ]]; then
        [[ -n "{{quiet}}" ]] || echo "{{what}} is not tracked (nothing to stop)"
        exit 0
    fi
    pgid="$(cat "{{pid_file}}")"
    if ! kill -0 -- "-${pgid}" 2>/dev/null; then
        rm -f "{{pid_file}}"
        [[ -n "{{quiet}}" ]] || echo "{{what}} was not running"
        exit 0
    fi
    kill -TERM -- "-${pgid}" 2>/dev/null || true
    just _await-exit group "${pgid}" "{{what}} (process group ${pgid})"
    rm -f "{{pid_file}}"
    echo "stopped {{what}} (process group ${pgid})"

# Internal: wait for a process (`pid`) or a whole process group (`group`) that
# has already been asked to stop to be gone. Past the timeout it is killed
# outright, and says so; one that outlives even that is an error.
_await-exit kind id what:
    #!/usr/bin/env bash
    set -euo pipefail
    target="{{id}}"
    [[ "{{kind}}" == group ]] && target="-{{id}}"
    for tick in $(seq 1 $(( {{stop_timeout_seconds}} * 10 ))); do
        kill -0 -- "${target}" 2>/dev/null || exit 0
        # A long wait should not look like a hang.
        (( tick == 20 )) && echo "waiting for {{what}} to exit (up to {{stop_timeout_seconds}}s)..."
        sleep 0.1
    done
    echo "{{what}} did not exit within {{stop_timeout_seconds}}s; killing it" >&2
    kill -KILL -- "${target}" 2>/dev/null || true
    for _ in $(seq 1 50); do
        kill -0 -- "${target}" 2>/dev/null || exit 0
        sleep 0.1
    done
    echo "error: {{what}} is still running after SIGKILL" >&2
    exit 1

# Internal: wait for something to actually answer on a port. A silent failure
# must not look like success, so the last log lines come with the error.
_await-port port log what:
    #!/usr/bin/env bash
    set -euo pipefail
    for _ in $(seq 1 100); do
        if ss -ltn 2>/dev/null | grep -q ':{{port}} '; then exit 0; fi
        sleep 0.2
    done
    echo "error: {{what}} did not come up on {{port}}; last log lines:" >&2
    tail -n 15 "{{log}}" >&2 || true
    exit 1

# Stop both — each as a whole process group, not just the top PID, so neither
# vite's workers nor the server's threads outlive the recipe. Returns only once
# both groups have exited.
dev-stop:
    #!/usr/bin/env bash
    set -uo pipefail
    failed=0
    just _stop-group "{{pid_file}}" "the server" || failed=1
    just _stop-group "{{vite_pid_file}}" "vite" || failed=1
    exit "${failed}"

# Report whether each half is running and since when, and how big the build
# cache is — always, warning or not.
dev-status:
    #!/usr/bin/env bash
    set -euo pipefail
    for pair in "server (:{{backend_port}})|{{pid_file}}" "vite   (:{{vite_port}})|{{vite_pid_file}}"; do
        what="${pair%%|*}"; file="${pair#*|}"
        if [[ -f "${file}" ]] && kill -0 -- "-$(cat "${file}")" 2>/dev/null; then
            pgid="$(cat "${file}")"
            elapsed="$(ps -o etime= --pid "${pgid}" 2>/dev/null | tr -d ' ' || true)"
            echo "${what}: running (process group ${pgid}, up ${elapsed:-unknown})"
        else
            echo "${what}: not running"
        fi
    done
    size="$(just _cache-size)"
    human="$(numfmt --to=iec --suffix=B "${size}" 2>/dev/null || echo "${size} bytes")"
    echo "cargo target directory: {{target_dir}} (${human})"
    just _warn-cache-size

# Follow both logs at once, each line under the name of the file it came from.
dev-logs:
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p "{{dev_dir}}"
    touch "{{log_file}}" "{{vite_log_file}}"
    tail -n 20 -f "{{log_file}}" "{{vite_log_file}}"

# Reclaim the build cache by deleting cargo's intermediate folders (deps, build,
# incremental, .fingerprint, examples) in every profile folder of the target
# directory, `debug/` and `release/` and a cross-compiled `<triple>/debug/` alike.
# Cargo marks each profile folder with a `.cargo-lock`. The finished
# programs at the top of each profile stay, and so does everything outside the
# profiles, because several projects may share the target directory
# (#565). The next build of every project sharing it starts from scratch.
dev-clean:
    #!/usr/bin/env bash
    set -euo pipefail
    dir="${CARGO_TARGET_DIR:-target}"
    if [[ ! -d "${dir}" ]]; then
        echo "nothing to clean: ${dir} does not exist"
        exit 0
    fi
    removed=0
    while IFS= read -r -d '' lock; do
        profile="$(dirname "${lock}")"
        for part in deps build incremental .fingerprint examples; do
            if [[ -e "${profile}/${part}" ]]; then
                rm -rf -- "${profile:?}/${part}"
                echo "removed ${profile}/${part}"
                removed=$((removed + 1))
            fi
        done
    done < <(find "${dir}" -mindepth 2 -maxdepth 3 -name .cargo-lock -type f -print0)
    if (( removed == 0 )); then
        echo "nothing to clean in ${dir}"
        exit 0
    fi
    echo "kept the finished programs and everything outside the profile folders."
    echo "The next build of every project sharing ${dir} starts from scratch."

# Internal: the cache's size in bytes, 0 where there is no folder. A `du` that
# loses a file to a build while it counts prints the size and then fails, so
# what it printed is what counts, never how it ended (#953).
_cache-size:
    #!/usr/bin/env bash
    set -euo pipefail
    counted="$(du -sb "{{target_dir}}" 2>/dev/null || true)"
    size="${counted%%$'\t'*}"
    echo "${size:-0}"

# Internal: warn when the cache crosses the threshold set at the top.
_warn-cache-size:
    #!/usr/bin/env bash
    set -euo pipefail
    size="$(just _cache-size)"
    if (( size >= {{build_cache_limit_bytes}} )); then
        human="$(numfmt --to=iec --suffix=B "${size}" 2>/dev/null || echo "${size} bytes")"
        limit_human="$(numfmt --to=iec --suffix=B {{build_cache_limit_bytes}} 2>/dev/null || echo '{{build_cache_limit_bytes}} bytes')"
        echo ""
        echo "WARNING: build cache {{target_dir}} is ${human}, at or above the ${limit_human} limit."
        echo "         Reclaim it with 'just dev-clean', which deletes cargo's intermediate"
        echo "         folders and keeps the finished programs. The next build of every"
        echo "         project sharing the folder starts from scratch."
    fi

# ── Looking at the dev instance ───────────────────────────────────────────────

# The tools every ticket with something to look at needs (#216): sign in,
# photograph a screen at each size, compare two sets of pictures, capture the
# real screens for a prototype and serve it. The scripts are in ui/tools/, and
# the sizes they all use are in ui/tools/sizes.mjs. They reach the dev instance
# at the address the gitignored .env names in KAMOSU_DEV_HOST, signed in as the
# account .env names beside it, so `just dev-start` comes first.

# The Session `screens` and `proto-new` sign in as. It is kept between runs:
# signing in is throttled, and a ticket runs these many times over. Its cookie
# sits beside .env, which holds the password itself. `just dev-session-end
# tools` ends it.
tools_session := "tools"

# Sign in to the dev instance as the account in .env. The Session is named
# <label> and its cookie is kept in .dev/sessions/<label>.cookie. Prints that
# path and nothing else: hand the path to a script, which reads the cookie
# itself. A label whose Session is still good is handed back as it is.
dev-session label:
    @node ui/tools/dev-session.mjs start "{{label}}"

# End the Session `just dev-session <label>` made, and no other.
dev-session-end label:
    @node ui/tools/dev-session.mjs end "{{label}}"

# Photograph each path on the dev instance at every size, whole page, into
# <folder> as <path>.<size>.png, or in pieces <path>.<size>-1.png, -2.png...
# when the page is taller than one picture may be (#522). Fails when a page
# logged a console error, scrolls sideways or could not be photographed, after
# taking every other size. Take the "before" set when a ticket is claimed, while the
# worktree is still clean, and the "after" set once it is built. Add --webkit
# to run it in Safari's engine, fetched once with
# `cd ui && npx playwright install webkit`, and --locale nl to draw the
# screens in another Language the interface speaks (#496).
screens folder +$paths:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    session="$(just dev-session {{tools_session}})"
    # The paths are split on spaces and nothing more: a `?` or `&` in one is
    # part of the address, not a pattern or a second command.
    set -f
    node ui/tools/screens.mjs --session "${session}" "{{folder}}" ${paths}

# Name the pictures that differ between two folders `just screens` filled, and
# fail if any do. This is the "the phone is unchanged" check.
screens-same before after:
    @node ui/tools/screens-same.mjs "{{before}}" "{{after}}"

# Start a prototype: .dev/prototypes/<name>/ holding each path as the dev
# instance draws it today, at every size, as static pages with no scripts,
# beside the photographs they show and a copy of assets/. <name> is
# <issue>-<slug>, as in `just proto-new 216-tools /recipes`.
proto-new name +$paths:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    session="$(just dev-session {{tools_session}})"
    set -f
    node ui/tools/proto-new.mjs --session "${session}" "{{name}}" ${paths}

# Serve a prototype to the LAN with caching off, and print its address. Stays
# in the foreground until stopped. <folder> is a prototype's name under
# .dev/prototypes/ and nothing else, since the whole LAN can read what it
# serves. The port is one this host lets through its firewall.
proto-serve folder port:
    @node ui/tools/proto-serve.mjs "{{folder}}" "{{port}}"

# Count what each screen holds at the UX audit's sizes and in every Language,
# photograph it in English and French, and write measures.csv, details.json and
# pictures/ into <folder> (#629). It never touches the dev instance: it copies
# the dev library into a throwaway instance of the debug binary, starts a second
# one empty, measures both on 127.0.0.1 and removes them. Like `just test`, it
# builds ui/build first, which leaves a running vite answering 500 until the
# next `just dev-start`. --everyday measures the everyday screens alone; screen
# names (the `screen` column of measures.csv) measure only those (#684).
ux-measure folder *flags:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    node ui/tools/ux-measure.mjs --binary "{{binary}}" --check-only "{{folder}}" {{flags}}
    cargo build
    just ui-build
    node ui/tools/ux-measure.mjs --binary "{{binary}}" "{{folder}}" {{flags}}

# Record each UX audit task's shortest path as pictures at phone-402 (#639):
# one before every step and one at its finish line, panels and messages
# included, into <folder>/<task>/, beside path.json, the Depth table
# depth.csv, and handover/, the command and pictures an evaluator walks one at
# a time. The tasks are in ui/tools/ux-tasks.mjs; naming some records only
# those. It never touches the dev instance: each task walks a fresh copy of
# the Sample Library, built here first, on a throwaway instance on 127.0.0.1.
# Like `just ux-measure`, it builds ui/build, which leaves a running vite
# answering 500 until the next `just dev-start`.
ux-walk folder *tasks:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cargo build
    just ui-build
    just sample-library
    node ui/tools/ux-walk.mjs --binary "{{binary}}" "{{folder}}" {{tasks}}

# Take every picture the docs show, or the named ones (readme/history...),
# from the Sample Library, into the files the README and the docs read (#792).
# The pictures are declared in ui/tools/docs-pictures.mjs. It never touches the
# dev instance: it builds the Sample Library into a throwaway folder and takes
# each picture on a throwaway instance on 127.0.0.1, every clock fixed at the
# list's moment with libfaketime, so the same code gives the same files on any
# day. It ends naming the files that differ from what is committed, and its
# run time. Like `just ux-walk`, it builds ui/build, which leaves a running
# vite answering 500 until the next `just dev-start`.
docs-pictures *pictures:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cargo build
    trap 'echo "ui/build was rebuilt: a running vite answers 500 until the next \`just dev-start\`"' EXIT
    just ui-build
    node ui/tools/take-pictures.mjs --binary "{{binary}}" {{pictures}}

# ── Cutting a release ─────────────────────────────────────────────────────────

# A release is cut by these two commands and nothing else (ADR 0047). The
# runbook is docs/releasing.md: read it before running either. Each works out
# where the release stands from git and GitHub, so running one again after a
# failure carries on at the first step not done. Neither force-pushes, moves a
# tag or replaces a published version.

# Prepare a release. The first run cuts docs/release-v<version> from dev, sets
# the version, dates the changelog, retakes the docs' pictures and commits the
# ones that changed (#801), runs `just check` and `just test`, and
# opens the version-bump pull request with the release checklist beside a draft
# GitHub Release. Run again once the bump has merged, it opens Release
# v<version> from dev into main. It merges nothing. <version> is bare, as in
# `just release-prepare 0.2.0`.
release-prepare version:
    @node ui/tools/release-prepare.mjs '{{version}}'

# Publish a release: merge the release pull request, tag the merge, have the
# release hook build and push the images, publish the GitHub Release as
# latest, and have the hook move the docs site and the public demo to it
# (ADR 0063). Run it only after the maintainer approved the release title and notes
# in this session. KAMOSU_RELEASE_HOOK names the hook.
release-publish version:
    @node ui/tools/release-publish.mjs '{{version}}'

# The release checklist's library check: carry a copy of a library left by the
# previous release through every migration, and count the Versions whose id is
# not the fingerprint of their content, failing unless there are none. <folder> holds a kamosu.db, as an
# unzipped Backup does, and is left as it was.
release-library folder:
    KAMOSU_RELEASE_LIBRARY="$(realpath '{{folder}}')" cargo test --test release_library -- --ignored --nocapture

# The release checklist's Sample Library check: build a Demo's Sample Library
# from this tree's story into .dev/sample-library, as a Demo does when it
# starts, and print what it holds and how long it took. Fails if any step of
# the story does (#404), or if a Demo given a public address shows a shared
# recipe with no link (#468).
sample-library:
    cargo run --quiet -- sample-library .dev/sample-library

# ── Checking the code ─────────────────────────────────────────────────────────

# The first line of output names the mode (#616). In full mode it runs
# `_test-full` below. On a branch that changed only documentation it runs only
# the tests that read documentation, and on contents that already passed, with
# a clean worktree, it reports that pass and runs nothing. ui/tools/gate.mjs
# decides, and says what counts as documentation. `just release-prepare`
# always runs it in full.
#
# Run the tests the branch needs: full, docs-only, or a remembered pass.
test:
    @node ui/tools/gate.mjs test

# The whole of `just test`: the behaviour suite, the interface's screen-seam
# tests, the dev tools' tests and the docs site's own (#793). The interface is
# built first because the behaviour suite serves it: the tests drive what is
# actually shipped, never a stand-in for it. The test-jobs feature adds
# `probe_job`, a demonstration Job, so slow work is provable end-to-end before
# real Jobs (Import, Sheets) arrive in later tickets.
#
# A build that fails stops the run at once. After it, every part runs whatever
# the others did, and the run ends by naming each part that failed, with the
# command that runs it alone (#957). A new part goes in the list here, never
# behind `&&`, where one failure would hide it.
_test-full: ui-build
    #!/usr/bin/env bash
    set -euo pipefail
    cargo test --features test-jobs --no-run
    # Ctrl-C ends the run, not only the part it lands in.
    trap 'exit 130' INT
    failed=()
    # Cargo names each program that failed on its error stream, so that stream
    # is read here and shown as it comes. The tests' own output goes straight
    # to the terminal. The reading stops at the line saying cargo ended, never
    # at the end of the stream: a process a test left behind holds that open.
    # `lastpipe` runs the loop in this shell, which keeps what it finds.
    shopt -s lastpipe
    code=1
    exec 3>&1
    {
        ended=0
        cargo test --features test-jobs --no-fail-fast 2>&1 >&3 3>&- || ended=$?
        echo "cargo ended: $ended"
    } | while IFS= read -r line; do
        if [[ "$line" == *"cargo ended: "* ]]; then
            code="${line##*: }"
            break
        fi
        printf '%s\n' "$line" >&2
        if [[ "$line" == *'to rerun pass `'* ]]; then
            flag="${line#*to rerun pass \`}"
            failed+=("the Rust tests, cargo test --features test-jobs ${flag%%\`*}")
        fi
    done
    exec 3>&-
    if (( code != 0 && ${#failed[@]} == 0 )); then failed=("the Rust tests"); fi
    just _screen-test || failed+=("the screen tests, just _screen-test")
    just _tools-test || failed+=("the dev tools' tests, just _tools-test")
    just _site-test || failed+=("the docs site's tests, just _site-test")
    if (( ${#failed[@]} > 0 )); then
        noun=parts
        if (( ${#failed[@]} == 1 )); then noun=part; fi
        echo "just test: ${#failed[@]} $noun failed:" >&2
        printf '  %s\n' "${failed[@]}" >&2
        exit 1
    fi

# The interface's own tests, then the dev tools', by hand: the first of the two
# to fail ends it.
ui-test: _screen-test _tools-test

# Internal: Svelte screens against a Catalogue-derived stand-in (ADR 0012).
# They are the only thing between a bad-day component and a kitchen.
_screen-test:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && npm run --silent test

# Internal: the tests of the scripts in ui/tools/. The release commands' (#234)
# drive the two scripts against throwaway git repositories and stand-ins for
# `gh`, `just` and the release hook, so they run under Node's own test runner,
# outside jsdom. The Docker Hub page's limits (#235), `just audit`'s npm
# judgement (#374), the gate that picks `just check` and `just test`'s mode
# (#616), the build cache's size (#953) and the parts of `just test` (#957) run
# beside them.
_tools-test:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && node --test tools/*.test.mjs

# Decides as `just test` does (#616). Docs-only mode runs nothing, since no
# check below reads documentation. Its first line names the mode.
#
# Check formatting and lints the branch needs: full, docs-only, or a remembered pass.
check:
    @node ui/tools/gate.mjs check

# The whole of `just check`: formatting and lints, without changing anything,
# and the docs site's build with its link check (#793). Also verifies the
# committed design-token stylesheet and icons are fresh against their sources:
# the build fails if what is committed has drifted from ui/. And it keeps the
# interface's copy short: no em dash in any message file, no English phrase over
# the limit in ui/check-messages.mjs (issue #141).
#
# The corpus checks need naming one by one. They carry `test = false` so
# `just test` does not link twelve binaries to run nothing (see Cargo.toml), and
# `--all-targets` skips a `test = false` target — so without the third pass
# they would quietly stop compiling and nobody would find out until someone ran
# one by hand. Type-checking them costs about two seconds, because clippy reads
# them without linking; it was the linking that was expensive. They cannot ride
# on the second pass: cargo drops every `--test` named beside `--all-targets`.
#
# The second pass lints every target with `test-jobs` on, as `just test` builds
# them: the Runner's tests compile only then (#274), and so does every
# `#[cfg(feature = "test-jobs")]` block in the behaviour suite (#513). The first
# pass stays all the same: it alone lints Kamosu as a release builds it, with
# the feature off, and the `#[cfg(not(feature = "test-jobs"))]` code in the
# tests.
_check-full: _check-tokens-fresh _check-client-fresh _check-cover-fresh _check-messages ui-format-check ui-lint ui-check _site-check
    cargo fmt --check && cargo clippy --all-targets -- -D warnings
    cargo clippy --features test-jobs --all-targets -- -D warnings
    cargo clippy --features test-jobs {{ CORPUS_TARGETS }} -- -D warnings

# Every tests/*_corpus.rs and the release's library check, as clippy target
# flags. One list, used by `_check-full`.
CORPUS_TARGETS := "--test cooking_corpus --test crouton_corpus --test home_corpus --test meaning_corpus --test paprika_corpus --test pasting_corpus --test photographs_corpus --test reading_corpus --test shelf_corpus --test shopping_corpus --test translations_corpus --test release_library"

# svelte-check in strict mode, with Svelte's accessibility warnings treated as
# failures (ADR 0012): the compiler is the reviewer this frontend does not have.
# Paraglide's output is compiled first, by the `check` script in
# ui/package.json, so a checkout that has never built has what svelte-check
# reads (#532).
ui-check:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && npm run --silent check

# Prettier over the interface, reporting only — the other half of what
# `cargo fmt --check` has always done for the Rust side. Layout is not a matter
# of taste in either language; this makes that true for both. Configured in
# ui/.prettierrc.yaml, with the generated and tool-owned files excluded in
# ui/.prettierignore.
ui-format-check:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && npm run --silent format:check

# Internal: fail on an em dash in any message file, or an English phrase longer
# than the limit set when the copy was trimmed (issue #141). It reads three JSON
# files with Node's own modules and imports nothing from node_modules, so it
# skips _npm-deps on purpose.
_check-messages:
    #!/usr/bin/env bash
    set -euo pipefail
    cd ui && node ./check-messages.mjs

# ESLint over the interface — the Svelte half of `cargo clippy`, and held to the
# same standard: `--max-warnings 0`, so a warning fails the build exactly like
# `-D warnings` does on the Rust side. Deliberately a narrow net, because
# svelte-check and a strict tsconfig already catch most of it; what is left is
# the part a type checker cannot see. Configured in ui/eslint.config.js, where
# the two rules Kamosu turns off are explained.
ui-lint:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && npm run --silent lint

# Apply what ui-format-check reports. The Rust equivalent is `cargo fmt`, which
# has no recipe here because nothing but the formatter ever needs to run it —
# same for this one: reach for it when `just check` says a file has drifted.
format:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && npm run --silent format

# Check every dependency tree for published vulnerabilities: cargo-deny against
# the RustSec database, npm audit against GitHub's for the interface and for the
# docs site (#793).
#
# Deliberately NOT part of `just check`. Both halves fetch an advisory database
# over the network, and `just check` has to stay fast and work offline. Run it
# when adding or changing a dependency. It also runs without anyone remembering
# to, in .github/workflows/audit.yml: on every pull request into dev, and weekly
# against dev, because an advisory appears because the world changed, not
# because this repo did. A tree that was clean in March is not clean in June by
# any property of the code (#374).
#
# Both run even when the first one fails, because "what is wrong with my
# dependencies" is a question you want answered in full, once.
audit:
    #!/usr/bin/env bash
    set -uo pipefail
    if ! command -v cargo-deny >/dev/null 2>&1; then
        echo "error: cargo-deny is not installed. Install it with:" >&2
        echo "           cargo install --locked cargo-deny" >&2
        exit 1
    fi
    failed=0

    echo "── Rust (cargo-deny, RustSec) ─────────────────────────────────────────"
    cargo deny check advisories || failed=1

    echo ""
    echo "── The interface (npm audit) ──────────────────────────────────────────"
    just _npm-deps
    # Fails on high and critical only, less what ui/npm-audit-exceptions.json
    # excuses: npm has no ignore list of its own, so that file is deny.toml's
    # for this tree, each entry with its reason (#374). The lows in this tree
    # today are SvelteKit's server-side cookie parser, which Kamosu never runs:
    # the server half is unused (ADR 0012) and the Rust binary serves the built
    # files. npm's own remedy for it is a downgrade, which is not a fix. Lows
    # are still printed — read them, don't obey them.
    ( cd ui && node tools/npm-audit.mjs ) || failed=1

    echo ""
    echo "── The docs site (npm audit) ──────────────────────────────────────────"
    just _site-deps
    # The same judgement, with the site's own list of what it lives with.
    ( cd site && node ../ui/tools/npm-audit.mjs ) || failed=1

    echo ""
    if (( failed )); then
        echo "error: at least one dependency tree has something to answer for." >&2
        exit 1
    fi
    echo "every dependency tree is clean at the levels this gate enforces."

# ── The docs site ─────────────────────────────────────────────────────────────

# The docs site (#793, ADR 0062) is Astro Starlight in site/, its pages plain
# Markdown under site/src/content/docs/<language>/. It builds to static files
# in site/dist and runs nothing on a server. The preview answers the LAN on
# this port, which no other recipe uses.
site_port := "5267"
site_pid_file := dev_dir + "/site-preview.pid"
site_log_file := dev_dir + "/site-preview.log"
site_preview_dir := dev_dir + "/site-preview"

# Internal: make sure the site's dependencies are there, as _npm-deps does for
# the interface's.
_site-deps:
    #!/usr/bin/env bash
    set -euo pipefail
    if [[ ! -d site/node_modules || site/package-lock.json -nt site/node_modules/.package-lock.json ]]; then
        echo "installing the docs site's dependencies (npm ci)"
        ( cd site && npm ci --no-audit --no-fund >/dev/null )
    fi

# Build the docs site into site/dist: static files only. A dead link between
# pages fails it. The counter's two settings, KAMOSU_DOCS_UMAMI_SCRIPT and
# KAMOSU_DOCS_UMAMI_WEBSITE_ID, are read from the environment; unset, the site
# counts nothing. KAMOSU_DOCS_SITE is the address it is built for, the public
# docs address unless set.
site-build:
    #!/usr/bin/env bash
    set -euo pipefail
    just _site-deps
    cd site && npm run --silent build

# Build the site for this machine's LAN address and serve it there, for a
# phone on the same network to read. Always safe to re-run. Stop it with
# `just site-preview-stop`.
#
# Serve the docs site to the LAN on port 5267, built for that address.
site-preview:
    #!/usr/bin/env bash
    set -euo pipefail
    just _free-port {{site_port}} {{site_pid_file}} "the docs preview"
    lan_ip="$(ip -4 addr show scope global 2>/dev/null | grep -oP '(?<=inet\s)\d+(\.\d+){3}' | head -1)"
    [[ -n "${lan_ip}" ]] || lan_ip="$(hostname -I | awk '{print $1}')"
    # A preview counts nothing, whatever this shell holds.
    env -u KAMOSU_DOCS_UMAMI_SCRIPT -u KAMOSU_DOCS_UMAMI_WEBSITE_ID \
        KAMOSU_DOCS_SITE="http://${lan_ip}:{{site_port}}" just site-build
    # Served from a copy of its own, so a later `just check`, which builds
    # site/dist for the public address, leaves what the phone reads alone.
    rm -rf "{{site_preview_dir}}"
    mkdir -p "{{site_preview_dir}}"
    cp -r site/dist/. "{{site_preview_dir}}"
    setsid node site/serve.mjs "{{site_preview_dir}}" {{site_port}} >>"{{site_log_file}}" 2>&1 &
    echo $! > "{{site_pid_file}}"
    just _await-port {{site_port}} "{{site_log_file}}" "the docs preview"
    echo "docs:    http://${lan_ip}:{{site_port}}/"

# Stop the docs preview.
site-preview-stop:
    @just _stop-group "{{site_pid_file}}" "the docs preview"

# Internal: what `just check` runs for the site. The build is the check: it
# fails on a dead link, on a token the site wears that ui/src/app.css lost, and
# on half the counter's settings. Then the built files are read for what a
# build must hold: every page's plain-text copy, llms.txt, no dark theme, and
# no counter when its settings are unset.
_site-check:
    #!/usr/bin/env bash
    set -euo pipefail
    just _site-deps
    cd site
    env -u KAMOSU_DOCS_UMAMI_SCRIPT -u KAMOSU_DOCS_UMAMI_WEBSITE_ID -u KAMOSU_DOCS_SITE npm run --silent build
    node check-build.mjs dist

# Internal: what `just test` runs for the site: its own tests, under Node's
# test runner.
_site-test:
    #!/usr/bin/env bash
    set -euo pipefail
    just _site-deps
    cd site && npm run --silent test

# ── The interface ─────────────────────────────────────────────────────────────

# Internal: make sure the interface's dependencies are there. Every recipe that
# touches ui/ depends on this rather than carrying its own copy of the check.
_npm-deps:
    #!/usr/bin/env bash
    set -euo pipefail
    # Again when the lockfile is newer than the last install, so a pull that
    # adds a package installs it (#532).
    if [[ ! -d ui/node_modules || ui/package-lock.json -nt ui/node_modules/.package-lock.json ]]; then
        echo "installing ui dependencies (npm ci)"
        ( cd ui && npm ci --no-audit --no-fund >/dev/null )
    fi


# Build the Svelte app into ui/build, which the binary embeds (ADR 0028). A
# release build refuses to link without it; a debug build serves from disk, so
# development never needs this — `just dev-start` runs vite instead.
ui-build:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && npm run --silent build

# Regenerate the typed client from the Catalogue. Every Operation is declared
# once in src/catalogue.rs; this is the third thing built by walking that list,
# after the two Doors, so the interface cannot ask for a shape the Core does not
# serve. Safe to run any time.
client:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    mkdir -p "{{dev_dir}}"
    cargo run --quiet -- catalogue > "{{dev_dir}}/catalogue.json"
    cd ui && node ./generate-client.mjs "../{{dev_dir}}/catalogue.json"

# Internal: regenerate the client into a temp directory and compare with what is
# committed. Fails without touching the tree, so a Catalogue change that was
# never carried into the interface cannot pass `just check` unnoticed.
_check-client-fresh:
    #!/usr/bin/env bash
    set -euo pipefail
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    just _npm-deps
    cargo run --quiet -- catalogue > "$tmp/catalogue.json"
    ( cd ui && OUT="$tmp/catalogue.ts" node ./generate-client.mjs "$tmp/catalogue.json" )
    if ! diff -u ui/src/lib/api/catalogue.ts "$tmp/catalogue.ts"; then
        echo "error: the committed typed client has drifted from the Catalogue —" >&2
        echo "       run 'just client' and commit the regenerated file." >&2
        exit 1
    fi

# Regenerate the Cover's faces for the Core. A Cover is drawn twice — by the
# Svelte app and, since #65, by the server-rendered Share Link page — and the
# eight dyes and eight shapes are decided in ui/src/lib/cover/. This writes them
# out as Rust so the artwork cannot drift; the arithmetic beside it in
# src/cover.rs is written in both languages and pinned by its own tests.
# Safe to run any time.
cover:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui && node ./generate-cover.mjs

# Internal: regenerate the Cover's faces into a temp directory and compare with
# what is committed, so a shape changed in the app but never carried to the
# server cannot pass `just check` unnoticed.
_check-cover-fresh:
    #!/usr/bin/env bash
    set -euo pipefail
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    just _npm-deps
    ( cd ui && OUT="$tmp/cover_faces.rs" node ./generate-cover.mjs )
    if ! diff -u src/cover_faces.rs "$tmp/cover_faces.rs"; then
        echo "error: the committed Cover faces have drifted from ui/src/lib/cover/ —" >&2
        echo "       run 'just cover' and commit the regenerated file." >&2
        exit 1
    fi

# ── Design tokens ─────────────────────────────────────────────────────────────

# Regenerate everything that comes from the design tokens: the one generated
# stylesheet (assets/app.css), the icon PNGs, and the web manifest — the last
# two read their colours back out of the stylesheet rather than holding copies.
# Safe to run any time.
css:
    #!/usr/bin/env bash
    set -euo pipefail
    just _npm-deps
    cd ui
    npm run --silent css
    npm run --silent icons
    npm run --silent manifest

# Internal: regenerate the stylesheet, the icons and the manifest into a temp
# directory and compare byte-for-byte with what is committed. Fails without touching the tree,
# so a stale generated file can never pass `just check` unnoticed.
_check-tokens-fresh:
    #!/usr/bin/env bash
    set -euo pipefail
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    mkdir -p "$tmp/assets/icons"
    just _npm-deps
    ( cd ui
      CSS_OUT="$tmp/assets/app.css" npm run --silent css >/dev/null
      node ./generate-icons.mjs "$tmp/assets/icons" "$tmp/assets/app.css" >/dev/null
      node ./generate-manifest.mjs "$tmp/manifest.webmanifest" "$tmp/assets/app.css" >/dev/null
    )
    if ! diff -r assets/app.css "$tmp/assets/app.css" \
        || ! diff -r assets/icons "$tmp/assets/icons" \
        || ! diff ui/static/manifest.webmanifest "$tmp/manifest.webmanifest"; then
        echo "error: committed design-token output has drifted from ui/ —" >&2
        echo "       run 'just css' and commit the regenerated files." >&2
        exit 1
    fi

tokens-fresh: _check-tokens-fresh

# ── Packaging ─────────────────────────────────────────────────────────────────

# Build the distroless image exactly as a stranger would. --load puts it in the
# local image store (a no-op on hosts where docker build already does that).
# Depends on the tokens freshness gate: the image embeds assets/app.css, so a
# stale committed stylesheet must fail here too, not only in `just check`.
docker-build: _check-tokens-fresh _check-client-fresh
    docker build --load -t kamosu .

# The Runner beside an agent in a container of its own (#315, #317). The
# Runner is Kamosu's own image started as `kamosu runner`, because a Kamosu
# refuses a Runner of any other version, so this builds that image from the
# working copy, then the agent's from agent-image/. Docker builds both, so one
# engine keeps one build cache, and Podman, which runs them, is handed the
# finished images under the localhost/ names the recipes below use (#882).
runner_container := "kamosu-runner"
agent_container := "kamosu-agent"
fence_container := "kamosu-agent-fence"
agent_socket_volume := "kamosu-agent-socket"
relay_socket_volume := "kamosu-relay-socket"

agent-image: docker-build
    #!/usr/bin/env bash
    set -euo pipefail
    images=(localhost/kamosu localhost/{{agent_container}})
    docker tag kamosu localhost/kamosu
    docker build --load -t localhost/{{agent_container}} agent-image
    docker save "${images[@]}" | podman load
    # Podman holds them now. Docker's build cache keeps the layers, so the
    # next build is as quick without Docker's own copies.
    docker image rm "${images[@]}" >/dev/null

# Start both beside the dev instance, as the docs site's Runner page
# (site/src/content/docs/en/run/runner.md) starts them with Compose.
# The settings file stays outside the repository and holds KAMOSU_RUNNER_KEY
# and the agent's settings, as the Runner reference's tables name them: the Runner
# is given its KAMOSU_RUNNER_ lines alone and the agent everything else. A
# KAMOSU_RUNNER_MODEL_KEY there, with KAMOSU_RUNNER_MODEL_ADDRESS, has the
# Runner relay the agent's model requests through a socket of its own (#372).
# The agent's container is restarted after every Job, on a read-only image
# with /tmp in memory; the Runner three times at most, never for ever. The
# agent lives in the fence's network, which reaches the internet and the dev
# instance's port alone, never the host or the LAN. The Runner asks the dev
# instance at the host's LAN address, as `dev-start` prints it. The fence and
# the Runner name slirp4netns as their network: Podman 5 defaults to pasta,
# which copies the host's address into the container, so that address would
# reach the container itself and refuse the connection.
#
# KAMOSU_RUNNER_AS=<user> starts the three in that user's rootless Podman
# instead of yours (#381). A page can trick the agent, and that user holds
# none of your keys and has no sudo. Making the user, with no login, no sudo
# and its own Podman socket, is the host's business. The recipes reach its
# Podman through that socket with sudo, never through a `sudo -u` session.
# Containers started from a session take its OOM score, and their health
# checks then fail to set their own. runner-start copies both images you
# built into the user's store, hands it the settings as 0600 files in its
# ~/.config/kamosu-runner/, and caps each container's memory and CPU. Unset,
# the recipes work in your own Podman as they always have. They never look
# in that user's, so run runner-stop before you unset it.
runner_as := env_var_or_default("KAMOSU_RUNNER_AS", "")
runner_podman := if runner_as == "" { "podman" } else { "sudo podman --url unix:///run/user/$(id -u '" + runner_as + "')/podman/podman.sock" }

runner-start settings=(env_var("HOME") / ".config/kamosu-runner.env"): _check-runner-as
    #!/usr/bin/env bash
    set -euo pipefail
    [[ -f "{{settings}}" ]] || { echo "no settings file at {{settings}}" >&2; exit 1; }
    lan_ip="$(ip -4 addr show scope global 2>/dev/null | grep -oP '(?<=inet\s)\d+(\.\d+){3}' | head -1)"
    [[ -n "${lan_ip}" ]] || lan_ip="$(hostname -I | awk '{print $1}')"
    relay=()
    if grep -q '^KAMOSU_RUNNER_MODEL_KEY=.' "{{settings}}"; then
        relay=(-e KAMOSU_RUNNER_MODEL_SOCKET=/run/kamosu-relay/model.sock)
    fi
    fence_limits=() agent_limits=() runner_limits=()
    if [[ -z "{{runner_as}}" ]]; then
        # Opened with exec, because a <(…) in an assignment closes before
        # the next line reads it.
        exec {agent_fd}< <(grep -v '^KAMOSU_RUNNER_' "{{settings}}")
        exec {runner_fd}< <(grep '^KAMOSU_RUNNER_' "{{settings}}")
        agent_env=(--env-file "/dev/fd/${agent_fd}")
        runner_env=(--env-file "/dev/fd/${runner_fd}")
    else
        # sudo closes every descriptor past stderr, so the settings reach
        # its Podman as files, never as <(…).
        as="{{runner_as}}"
        home="$(getent passwd "$as" | cut -d: -f6)"
        group="$(id -gn "$as")"
        dir="$home/.config/kamosu-runner"
        sudo install -d -o "$as" -g "$group" -m 0700 "$home/.config" "$dir"
        # uutils install, Ubuntu's since 26.04, cannot write /dev/stdin over
        # a file that is already there, so the last run's files go first (#387).
        sudo rm -f "$dir/agent.env" "$dir/runner.env"
        { grep -v '^KAMOSU_RUNNER_' "{{settings}}" || true; } \
            | sudo install -o "$as" -g "$group" -m 0600 /dev/stdin "$dir/agent.env"
        { grep '^KAMOSU_RUNNER_' "{{settings}}" || true; } \
            | sudo install -o "$as" -g "$group" -m 0600 /dev/stdin "$dir/runner.env"
        agent_env=(--env-file "$dir/agent.env")
        runner_env=(--env-file "$dir/runner.env")
        # The agent's in-memory /tmp counts against its cap, as in
        # the Runner page's Compose file. --memory-swap equal to --memory
        # allows no swap, which Podman would otherwise grant the same again.
        fence_limits=(--memory 128m --memory-swap 128m --cpus 0.25)
        agent_limits=(--memory 5g --memory-swap 5g --cpus 1)
        runner_limits=(--memory 256m --memory-swap 256m --cpus 0.5)
        podman save -m localhost/kamosu localhost/{{agent_container}} | {{runner_podman}} load >/dev/null
        # Three you started in your own Podman would ask for the same Jobs,
        # with your keys in reach.
        podman rm -f --time 30 {{runner_container}} {{agent_container}} >/dev/null
        podman rm -f {{fence_container}} >/dev/null
        podman volume rm -f {{agent_socket_volume}} {{relay_socket_volume}} >/dev/null
    fi
    # The agent lives in the fence's network, so it goes first.
    {{runner_podman}} rm -f {{runner_container}} {{agent_container}} >/dev/null
    {{runner_podman}} rm -f {{fence_container}} >/dev/null
    {{runner_podman}} volume rm -f {{agent_socket_volume}} {{relay_socket_volume}} >/dev/null
    {{runner_podman}} volume create --opt type=tmpfs --opt device=tmpfs \
        --opt o=size=1m,uid=1000,gid=1000,mode=0755 {{agent_socket_volume}} >/dev/null
    {{runner_podman}} volume create --opt type=tmpfs --opt device=tmpfs \
        --opt o=size=1m,uid=65532,gid=65532,mode=0755 {{relay_socket_volume}} >/dev/null
    {{runner_podman}} run -d --name {{fence_container}} --restart always --user 0:0 \
        --network slirp4netns --read-only --cap-drop all --cap-add NET_ADMIN,SETUID,SETGID \
        --security-opt no-new-privileges "${fence_limits[@]}" \
        -e KAMOSU_AGENT_FENCE_ALLOW="${lan_ip}:{{backend_port}}" \
        --entrypoint /opt/kamosu-agent/fence localhost/{{agent_container}} >/dev/null
    {{runner_podman}} run -d --name {{agent_container}} --restart always \
        --network container:{{fence_container}} \
        --read-only --tmpfs /tmp:rw,exec,mode=1777,size=4g \
        --cap-drop all --security-opt no-new-privileges "${agent_limits[@]}" \
        "${agent_env[@]}" \
        -v {{agent_socket_volume}}:/run/kamosu-agent \
        -v {{relay_socket_volume}}:/run/kamosu-relay \
        localhost/{{agent_container}} >/dev/null
    {{runner_podman}} run -d --name {{runner_container}} --restart on-failure:3 \
        --network slirp4netns --read-only --cap-drop all --security-opt no-new-privileges --no-healthcheck \
        "${runner_limits[@]}" "${runner_env[@]}" "${relay[@]}" \
        -v {{agent_socket_volume}}:/run/kamosu-agent \
        -v {{relay_socket_volume}}:/run/kamosu-relay \
        localhost/kamosu runner --kamosu "http://${lan_ip}:{{backend_port}}" \
        --agent-socket /run/kamosu-agent/agent.sock >/dev/null
    # Each start's copy leaves the previous images untagged in that store.
    [[ -z "{{runner_as}}" ]] || {{runner_podman}} image prune -f >/dev/null
    echo "started: {{runner_container}}, {{agent_container}} and {{fence_container}}{{ if runner_as == "" { "" } else { " as " + runner_as } }}, asking http://${lan_ip}:{{backend_port}}"
    echo "logs:    just runner-logs"

# Follow what the Runner and its agent say.
runner-logs: _check-runner-as
    #!/usr/bin/env bash
    set -euo pipefail
    if [[ -z "{{runner_as}}" ]]; then
        exec podman logs -f --names {{runner_container}} {{agent_container}} {{fence_container}}
    fi
    # Podman over a socket follows one container at a time. Background jobs
    # ignore Ctrl-C, so leaving takes the followers down with it.
    trap 'pkill -P $$ 2>/dev/null || true' EXIT
    for c in {{runner_container}} {{agent_container}} {{fence_container}}; do
        {{runner_podman}} logs -f "$c" 2>&1 | sed -u "s/^/$c /" &
    done
    wait

# Stop the Runner and its agent. A Job the Runner holds waits again once the
# hold lapses.
runner-stop: _check-runner-as
    {{runner_podman}} rm -f --time 30 {{runner_container}} {{agent_container}} >/dev/null
    {{runner_podman}} rm -f {{fence_container}} >/dev/null
    {{runner_podman}} volume rm -f {{agent_socket_volume}} {{relay_socket_volume}} >/dev/null

# Internal: stop a runner recipe whose KAMOSU_RUNNER_AS names no user, or a
# user with no Podman socket, before it asks a socket that is not there.
_check-runner-as:
    #!/usr/bin/env bash
    set -euo pipefail
    [[ -n "{{runner_as}}" ]] || exit 0
    uid="$(id -u "{{runner_as}}" 2>/dev/null)" \
        || { echo "KAMOSU_RUNNER_AS names {{runner_as}}, which is no user here" >&2; exit 1; }
    sudo test -S "/run/user/${uid}/podman/podman.sock" \
        || { echo "{{runner_as}} has no Podman socket at /run/user/${uid}/podman/podman.sock" >&2; exit 1; }

# Run the image as the one-mount-one-port install: ./kamosu-data holds the truth,
# 5266 serves the world. Ctrl-C stops it.
docker-run:
    #!/usr/bin/env bash
    set -euo pipefail
    docker rm -f kamosu-dev >/dev/null 2>&1 || true
    exec docker run --name kamosu-dev -v ./kamosu-data:/data -p 5266:5266 kamosu

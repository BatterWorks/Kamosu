#!/usr/bin/env bash
# Prepares a Claude Code cloud machine for this repository, once, before any
# session starts on it (#966). The machine's own setup script runs this as root
# from the root of a fresh clone, gives it 200 seconds and keeps the disk for
# later sessions. Whatever is missing or unfinished here, the session does
# itself, so a step that fails is said and never stops the others.
#
# It installs what `just check` and `just test` need and the machine lacks,
# downloads every library, and compiles the outside ones for as long as the
# time allows. Both versions are read from the files that pin them.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

# The compile stops here, in seconds, so the script ends inside its 200. The
# downloads took under 50 together; one that hangs is ended by the 200.
COMPILE_UNTIL=185

say() { echo "${SECONDS}s $*"; }

# Node at the major version the image is built with. The machine's own Node is
# older and stays where it is: a session looks in ~/.local/bin before it, and
# that is also where this Node's `npm install -g` puts a command.
node_tools() {
    local major arch url sum archive
    major="$(sed -n 's|^FROM .*/node:\([0-9]*\).*|\1|p' Dockerfile | head -n 1)"
    case "$(uname -m)" in aarch64) arch=arm64 ;; *) arch=x64 ;; esac
    url="https://nodejs.org/dist/latest-v${major}.x"
    read -r sum archive < <(curl -fsSL --retry 2 "${url}/SHASUMS256.txt" | grep -- "-linux-${arch}\.tar\.gz$") &&
        curl -fsSL --retry 2 --max-time 120 -o "/tmp/${archive}" "${url}/${archive}" &&
        echo "${sum}  /tmp/${archive}" | sha256sum --check --quiet &&
        mkdir -p "${HOME}/.local" &&
        tar -xzf "/tmp/${archive}" -C "${HOME}/.local" --strip-components=1 --no-same-owner \
            --wildcards '*/bin' '*/lib' &&
        rm "/tmp/${archive}"
}

# The machine's `just` comes from npm: a Node program that starts the real one.
# The tests that put a stand-in for `node` on the path need the real one there.
just_tool() {
    local package real
    package="$(dirname "$(readlink -f "$(command -v just)")")/.."
    real="$(find "${package}" -path '*/bin/just' -type f | head -n 1)"
    [[ -n "${real}" ]] && mkdir -p "${HOME}/.local/bin" &&
        ln -sfn "$(realpath "${real}")" "${HOME}/.local/bin/just"
}

# One behaviour test runs the sqlite3 command-line tool. A package source that
# refuses the update does not stop the install from the others.
sqlite_tool() {
    command -v sqlite3 >/dev/null && return
    apt-get update -qq
    apt-get install -y -qq sqlite3
}

rust_tools() {
    local channel
    channel="$(sed -n 's/^channel = "\(.*\)"/\1/p' rust-toolchain.toml)"
    rustup toolchain install "${channel}" --no-self-update --profile minimal \
        --component rustfmt --component clippy
}

# The interface's libraries and the docs site's.
node_libraries() {
    export PATH="${HOME}/.local/bin:${PATH}"
    (cd ui && npm ci --no-audit --no-fund) &
    local ui=$!
    (cd site && npm ci --no-audit --no-fund)
    local site=$?
    wait "${ui}" && return "${site}"
}

rust_downloads() {
    cargo fetch --locked
}

# The build `just test` starts with (`_test-full`), which `just check` shares
# in part. Kamosu's own code, which changes with every ticket, comes last.
rust_compile() {
    local left=$((COMPILE_UNTIL - SECONDS))
    if ((left <= 0)); then
        echo "no time left to compile"
        return 1
    fi
    timeout -k 3 "${left}" cargo test --locked --features test-jobs --no-run
}

step() {
    "$1"
    say "$1 exit=$?"
}

(step node_tools; step node_libraries) &
step just_tool
step sqlite_tool &
(step rust_tools; step rust_downloads; step rust_compile) &
wait
say "end; an exit of 124 is the compile stopped by its time limit"

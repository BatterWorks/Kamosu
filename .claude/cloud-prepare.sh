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

# The compile stops here, in seconds, so the script ends inside its 200.
COMPILE_UNTIL=185

say() { echo "${SECONDS}s $*"; }

# Node at the major version the image is built with. The machine's own Node is
# older and stays where it is: a session looks in ~/.local/bin before it.
node_tools() {
    local major arch url sum archive home
    major="$(sed -n 's|^FROM .*/node:\([0-9]*\).*|\1|p' Dockerfile | head -n 1)"
    case "$(uname -m)" in aarch64) arch=arm64 ;; *) arch=x64 ;; esac
    url="https://nodejs.org/dist/latest-v${major}.x"
    home="/opt/kamosu-node${major}"
    read -r sum archive < <(curl -fsSL --retry 2 "${url}/SHASUMS256.txt" | grep -- "-linux-${arch}\.tar\.gz$") &&
        curl -fsSL --retry 2 -o "/tmp/${archive}" "${url}/${archive}" &&
        echo "${sum}  /tmp/${archive}" | sha256sum --check --quiet &&
        mkdir -p "${home}" "${HOME}/.local/bin" &&
        tar -xzf "/tmp/${archive}" -C "${home}" --strip-components=1 &&
        rm "/tmp/${archive}" &&
        ln -sfn "${home}/bin/node" "${home}/bin/npm" "${home}/bin/npx" "${HOME}/.local/bin/"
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

rust_tools() {
    local channel
    channel="$(sed -n 's/^channel = "\(.*\)"/\1/p' rust-toolchain.toml)"
    rustup toolchain install "${channel}" --profile minimal --component rustfmt --component clippy
}

# One behaviour test runs the sqlite3 command-line tool.
sqlite_tool() {
    command -v sqlite3 >/dev/null ||
        { apt-get update -qq && apt-get install -y -qq sqlite3; }
}

# Kamosu's own code comes last in this build, so what the time cuts off is what
# changes with every ticket anyway.
rust_libraries() {
    timeout -k 3 "$((COMPILE_UNTIL - SECONDS))" cargo test --locked --features test-jobs --no-run
}

step() {
    "$@"
    say "$1 exit=$?"
}

(step node_tools; step node_libraries) &
step sqlite_tool &
(step rust_tools; step cargo fetch --locked; step rust_libraries) &
wait
say "end"

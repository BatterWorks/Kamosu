# syntax=docker.io/docker/dockerfile:1.7

# Kamosu ships as one executable in one distroless image (ADR 0028): no shell,
# no Node, no browser, no model. The binary checks its own health because there
# is no curl to do it. One mount (/data) and one port (5266) are the whole install.
#
# **No model** is the literal truth and not a simplification (ADR 0029): the
# ONNX Runtime that Meaning Search would use is linked into the binary, and the
# weights are not here at all. An Operator who wants them accepts Google's terms
# through an ordinary Operation and Kamosu downloads them into /data — so this
# image carries nobody else's licence, and installs with no network at all.
#
# Every image name is written in full (docker.io/library/…): Podman refuses or
# prompts on a short name like `rust:1.100-slim`, where Docker silently assumes
# Docker Hub. Work on Kamosu builds with Docker: `just docker-build`, or `just
# agent-image` for images Podman runs. Any other build made by Podman needs
# `--format docker`, because the OCI format it defaults to has no field for the
# HEALTHCHECK below, and `--ulimit nofile=65536:65536`, because it allows a
# build step 1024 open files and the Paraglide compile writes about 2000 at
# once, dropping the ones refused without an error.

# The interface is built here and compiled *into* the binary below, never copied
# beside it. Node exists in this stage and nowhere else: the artefact is the
# version, so a half-upgraded install — new binary, last month's assets — is not
# something an operator can arrive at.
FROM docker.io/library/node:26-slim AS ui
WORKDIR /ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY ui ./
RUN npm run build

# The Rust version is rust-toolchain.toml's; this tag only saves rustup a
# download. Its Debian release must match the runtime's below (both 13): a
# binary linked against a newer glibc than the one it runs on does not start.
FROM docker.io/library/rust:1.100-slim AS chef
# ONNX Runtime is C++, so linking it needs libstdc++, which the slim image
# leaves out. The runtime image below already carries the shared library.
RUN apt-get update && apt-get install -y --no-install-recommends g++ \
    && rm -rf /var/lib/apt/lists/*
RUN cargo install cargo-chef --version 0.1.78 --locked
WORKDIR /build

# cargo-chef splits the build in two. `prepare` reduces the project to the
# list of libraries it depends on; `cook` compiles only those. The list
# changes when Cargo.lock does, which is rarely, so the compiled libraries
# stay a cached image layer across every change to Kamosu's own code.
FROM chef AS planner
COPY Cargo.toml Cargo.lock rust-toolchain.toml build.rs ./
COPY src ./src
# Never compiled here, but Cargo.toml names the corpus tests as [[test]]
# targets, and Cargo refuses to build anything while a named target's file
# is missing.
COPY tests ./tests
RUN cargo chef prepare --recipe-path recipe.json

# Only the downloads sit in cache mounts. The compiled libraries are written
# into target/ inside this layer on purpose: a cache mount is not part of the
# image, so a build that put target/ in one would keep nothing here, and a
# machine without the cache (a fresh builder, a cleared store) would recompile
# every library despite this stage being cached.
FROM chef AS dependencies
COPY rust-toolchain.toml ./
COPY --from=planner /build/recipe.json recipe.json
RUN --mount=type=cache,id=kamosu-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=kamosu-cargo-git,target=/usr/local/cargo/git,sharing=locked \
    cargo chef cook --release --locked --recipe-path recipe.json

FROM dependencies AS build
COPY Cargo.toml Cargo.lock build.rs ./
COPY src ./src
COPY tests ./tests
# Embedded at compile time by src/design_tokens.rs (include_str!/include_bytes!):
# the generated stylesheet, the self-hosted fonts and the icon PNGs. Their
# source in ui/ is not needed — the output is committed and verified fresh by
# `just check`.
COPY assets ./assets
# Embedded at compile time by src/sample_library.rs: the story a Demo builds
# its Sample Library from, and the photographs it names (#404).
COPY sample-library ./sample-library
# Embedded at compile time by src/interface.rs: the built Svelte app. build.rs
# refuses a release build without it, so this COPY is load-bearing, not optional.
COPY --from=ui /ui/build ./ui/build
# `--locked` builds exactly Cargo.lock.
RUN --mount=type=cache,id=kamosu-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=kamosu-cargo-git,target=/usr/local/cargo/git,sharing=locked \
    cargo build --release --locked \
    && cp target/release/kamosu /kamosu \
    && mkdir /data-empty

# The two build arguments, written to a file the image copies in above its
# labels (see the foot of this file for why). This stage has a shell, which the
# image does not, and nothing is built on it, so a changed argument reruns one
# `printf` and no compile.
FROM chef AS stamp
ARG VERSION=""
ARG GIT_SHA=""
RUN printf '%s\n%s\n' "$VERSION" "$GIT_SHA" > /stamp

# Pinned by digest so a rebuild months from now runs on the same base; move the
# digest deliberately, the way a dependency is upgraded. `nonroot` runs Kamosu
# as uid 65532 rather than root, so an escape from the process lands in an
# account that owns nothing but /data.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
# Keep Microsoft ONNX Runtime telemetry disabled if a future runtime includes it.
ENV ORT_DISABLE_TELEMETRY=1
COPY --from=build /kamosu /app/kamosu
# /data exists in the image, owned by the user who writes it, so a fresh named
# volume mounted there starts out writable. A bind-mounted host folder brings
# its own owner instead: under rootless Podman, give it to this user with
# `podman unshare chown 65532:65532 <folder>`, or run with
# `--userns=keep-id:uid=65532,gid=65532` so it stays yours on the host.
COPY --from=build --chown=65532:65532 /data-empty /data
VOLUME /data
EXPOSE 5266
USER 65532:65532
# Exec form: distroless has no shell to interpret a command string.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD ["/app/kamosu", "health-check"]
ENTRYPOINT ["/app/kamosu"]
CMD ["serve"]
# Which release this image is (#233), the one thing about a build that a
# registry lookup can read. Both are empty unless the build passes them:
# `--build-arg VERSION=0.2.0 --build-arg GIT_SHA=<commit>`.
# Declared here, last in the last stage: a changed argument throws away the
# layers below its declaration, and from here that is the copy of two lines of
# text and the labels.
#
# The COPY is what makes Podman write the labels again. Podman 4.9 reuses a
# LABEL step by its text, `${VERSION}` unread, so with the layers above
# unchanged a new commit kept the last one's label. A copied file is compared
# by what it holds. tests/image_labels.rs holds the file to all of it.
ARG VERSION=""
ARG GIT_SHA=""
COPY --from=stamp /stamp /app/stamp
LABEL org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}"

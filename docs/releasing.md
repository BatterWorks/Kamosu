# Releasing Kamosu

A release is cut by two commands, decided in [ADR 0047](adr/0047-a-release-is-cut-by-two-commands.md):

- `just release-prepare <version>` retakes every picture the docs show, opens the version-bump pull request with the release checklist and the pictures that changed, creates a draft GitHub Release, and once the bump has merged, opens the release pull request into `main`. It merges nothing.
- `just release-publish <version>` merges that pull request, tags the merge, has the release hook build and push the images, publishes the GitHub Release as latest, and has the hook move the docs site and the public demo to it.

An agent carries out the release. The maintainer's one task is to approve the release title and notes, having seen the pictures it retook, and `release-publish` runs only after that approval (see [Approval](#approval)).

Both commands work out where the release stands from git and GitHub on every run. Running one again after a failure, a crash or a closed terminal carries on at the first step not done. Neither command force-pushes, moves a tag, or replaces a published version.

A release moves two things and no others: the docs site and the public demo, which exist to show the latest release ([ADR 0063](adr/0063-a-release-moves-the-docs-site-and-the-demo.md)). Every instance people keep recipes in, the maintainer's included, still follows its own schedule. A release is for the people who pull the published image.

## `dev` is frozen while a release is open

**From the moment `release-prepare` cuts the bump branch until `release-publish` has merged the release, nothing else may merge into `dev`.**

Pull requests can still be merged into `dev` during that time, and GitHub will not stop one. What happens depends on when it lands:

- **Merged while the bump pull request is open**, it rides into the release with the bump merge, and no check sees it. It ships under a version that was tested without it. Its changelog line lands in the dated section when the bump merges, so the changelog lists it, but the draft notes were written before it and do not.
- **Merged after the bump**, it makes `release-publish` refuse with `dev tip`.

Say so in every session that shares the repository before running `release-prepare`, and leave other pull requests open until the release is published. The one way into a release after the bump branch is cut is a commit on that branch.

## Before you start

- Run the commands from the repository root on the maintainer's build machine. `release-publish` needs the release hook and the registry's credentials, which exist only there.
- The working tree must be clean, untracked files included. `release-prepare` refuses otherwise. It switches the checkout to the bump branch, so no other session may be working in the same checkout.
- A clone that has never built the interface runs `just ui-build` once first. `just check` type-checks the screens against the messages a build compiles, and refuses with `just check` in a clone that has none.
- `gh` must be logged in to an account that can push branches and tags, open and merge pull requests, and create releases on the repository.
- `KAMOSU_RELEASE_HOOK` must hold the path to the release hook (see [The release hook](#the-release-hook)). Only `release-publish` reads it.
- `just docs-pictures` must run on the machine: libfaketime (the `libfaketime` package) and a Chrome. `release-prepare` runs it on every run that has a commit to test.
- `## Unreleased` in `CHANGELOG.md` on `dev` must have entries. With nothing under it there is nothing to release.
- The version is a bare semantic version such as `0.2.0`: no `v`, no suffix, no leading zeros, and higher than the latest `v*` tag. The git tag and the GitHub Release add the `v`. The image tags do not.
- Kamosu's version is set by `release-prepare` and by nothing else. Never edit it by hand in any of the four files.

## The release, start to finish

### 1. Open the version-bump pull request and the draft release

```sh
just release-prepare 0.2.0
```

The first run:

1. Fetches `origin` with its tags, and refuses if the version is not higher than the latest release tag or is already published.
2. Cuts `docs/release-v0.2.0` from `origin/dev`.
3. Sets the version in `Cargo.toml`, `Cargo.lock`, `ui/package.json` and `ui/package-lock.json`, renames `## Unreleased` in `CHANGELOG.md` to `## v0.2.0 - <today>`, leaves a new, empty `## Unreleased` above it, and commits.
4. Refuses unless the four files agree on the version, the dated section has entries, and every `[#N]` in it has a `[#N]: <url>` definition somewhere in the file.
5. Retakes every picture the docs show with `just docs-pictures`, from this branch's Sample Library, and commits the ones that changed as `docs: retake the pictures for v0.2.0`. It refuses, with nothing pushed, if a picture's steps no longer reach its screen, or if the run changed a file that is not a picture. A retake takes several minutes, and its output streams to the terminal.
6. Runs `just check`, then `just test`, both in full mode, whatever the branch changed and whatever passed before. A cold build takes several minutes, and the output streams to the terminal.
7. Pushes the branch.
8. Opens **Prepare the v0.2.0 release** into `dev`, carrying the [checklist](#the-checklist) and a section naming every picture the branch changed. The pull request's Files tab shows each one before and after.
9. Creates a draft GitHub Release for `v0.2.0` targeting `main`, titled `v0.2.0`, with the changelog section as its notes. Link definitions the section uses but does not hold are copied in, so `[#N]` markers are links on the release page.

It prints both addresses and stops.

### 2. Work through the checklist

Do each check named in [The checklist](#the-checklist) and tick its box on the version-bump pull request on GitHub. `release-publish` refuses while any box is unticked, and it reads an item only in its exact wording, so change a box's mark and never its text.

When a check finds something to fix, such as a stale README section, fix it on the bump branch:

```sh
git switch docs/release-v0.2.0
# edit, then
git add <the files you changed or added>
git commit -m 'docs: <what the fix does>'
just release-prepare 0.2.0
```

With the bump open, `release-prepare` opens nothing new. It checks the branch again, retakes the pictures and commits any that changed, runs `just check` and `just test` on the new commits, and pushes them, so the fix merges with the bump and ships in this release. When what it pushes changes pictures, it names them in a comment on the bump pull request first.

Push the bump branch only this way, never by hand. `release-prepare` skips the retake and the two gates when the remote branch already holds the local commit, because it pushes only after they pass. A commit pushed any other way makes it refuse with `bump branch`.

A fix that adds a changelog entry goes under the dated `## v0.2.0` section, not under `## Unreleased`.

### 3. Draft the release title and notes

Edit the draft GitHub Release until its title and notes are what should go public:

```sh
gh release edit v0.2.0 --title 'v0.2.0' --notes-file <file>
```

The notes start as the changelog section. Rewrite them for readers of the release page where that helps, and include any entry a review fix added. Then tick **The release title and notes are drafted.**

### 4. Merge the version-bump pull request

Once every box is ticked, merge it with a merge commit, like any other pull request into `dev`. `release-publish` checks that the tip of `dev` is exactly this merge, so that `main` receives what `release-prepare` tested.

### 5. Open the release pull request

```sh
just release-prepare 0.2.0
```

The same command, run again, sees that the bump has merged and opens **Release v0.2.0** from `dev` into `main`. Its body links the version-bump pull request and carries no checklist. If the draft release has gone missing, it creates it again from the changelog on `dev`. It prints both addresses and stops, and it opens nothing twice however often it is run.

### 6. Get the maintainer's approval

Give the maintainer the exact title and notes now on the draft, and every picture the version-bump pull request names as retaken, in its body and its comments, each sent as the file it is on the bump branch. Then stop. Wait for the reply "approved". The rule, and the cases where it must be asked again, are in [Approval](#approval).

### 7. Publish

```sh
KAMOSU_RELEASE_HOOK=/path/to/hook just release-publish 0.2.0
```

Before merging, it refuses unless all of these hold:

- The release hook is set and is an executable file.
- **Release v0.2.0** is open from `dev` into `main` with that exact title.
- The version-bump pull request from `docs/release-v0.2.0` has merged, and every checklist item on it is present in its exact wording and ticked.
- The draft release for `v0.2.0` exists, is still a draft, and has a title and notes.
- `## Unreleased` on `dev` has no entries.
- The tip of `dev` is the merge commit of the version-bump pull request.
- No `v0.2.0` tag exists yet.

Then it:

1. Merges the release pull request with a merge commit, pinned to the `dev` tip it checked, so GitHub refuses the merge if `dev` moved in between.
2. Checks that the merge commit is on `origin/main` and that its second parent is the version-bump merge.
3. Creates the annotated tag `v0.2.0` on the merge commit and pushes it.
4. Runs `<hook> images 0.2.0`.
5. Publishes the draft release and marks it latest.
6. Runs `<hook> deploy 0.2.0`, which moves the docs site and the public demo to the release.

The release goes public at step 5, once the images exist. The docs site and the demo follow at step 6, so neither shows a release that is not public. A machine that keeps a second copy of the repository brings its `main` and `dev` level after this, as it does after any merge.

## The checklist

These are the checks only a reader can make. `release-prepare` puts them on the version-bump pull request as tick boxes, and the agent does each one and ticks it before the bump merges.

- **The changelog section lists everything that shipped since the previous release, and nothing that did not.** Compare the `## v<version>` section against the pull requests merged into `dev` since the last release tag (`git log --merges --first-parent v<previous>..origin/dev`). Nothing listed may have been reverted or replaced, and every change a cook, an Operator or an agent at the MCP Door would notice needs its line. A step someone must take when upgrading sits under `### After upgrading`.
- **The README describes what shipped, and its image-tag examples name this version.** New screens, settings, environment variables and Operations are described, and nothing it describes was removed or changed without an update. An example that names a version tag names this one. `latest` needs no change.
- **The Docker Hub overviews of Kamosu and its agent describe what shipped.** `docs/docker-hub/overview.md` and `docs/docker-hub/short-description.txt` are what the release publishes as the page of `battermanz/kamosu`, and the two files under `docs/docker-hub/agent/` as the page of `battermanz/kamosu-agent` (see [The release hook](#the-release-hook)). Read Kamosu's against the README and `docker-compose.yml`: the Compose file, the tags, the port and the data folder are the ones this release ships, and nothing the page promises was removed. Read the agent's against the docs site's Runner pages (`site/src/content/docs/en/run/runner.md` and `runner-reference.md`) and `agent-image/`: the tools, the settings and the tags are the ones this release ships.
- **No ADR is contradicted by what shipped, and `GLOSSARY.md` holds every word the release added.** An ADR the release went against is amended or superseded, not left stale. A word the interface, the Catalogue or the changelog now uses as a term has its entry.
- **A library left by the previous release opens under this one: every migration runs, and no Version's id differs from the fingerprint of its content.** How to check it is under [The previous release's library](#the-previous-releases-library).
- **A Demo's Sample Library builds on this release: `just sample-library` prints what it holds.** It plays the story in `sample-library/story.json` through this release's Operations, as a Demo does when it starts, into `.dev/sample-library`. A step an Operation now refuses fails it, naming the step. It then pours the library into a Demo of its own under `.dev/sample-library/as-a-demo`, given a public address the way a Demo started with `KAMOSU_DEMO_PUBLIC_ADDRESS` stores one, and fails if a shared recipe there has no link to copy (#468). Fix the story on the bump branch, since a Demo that cannot build its library does not start. `sample-library/README.md` says how the story is written.
- **`just audit` is clean, or each advisory it reports is recorded in `deny.toml` with its reasoning.** Read what it reports instead of obeying it. A remedy `npm audit` suggests is often a downgrade.
- **The agent image has Alpine's security fixes: if the Alpine release it is built on has published fixes for a package in it since it was last built, the bump branch edits the rebuild line in `agent-image/Dockerfile`.** The agent image is built again only when `agent-image/` changes, so without this an unchanged image keeps old copies of ffmpeg, python3 and curl in the one container that fetches what strangers send. The rebuild line names the date of the fixes it was built for. Read [Alpine's security tracker](https://security.alpinelinux.org/) for the release in the Dockerfile's `FROM` lines, for any fix to a package the image installs, or to the base image, since that date. If there is one, write today's date into the line on the bump branch, commit, and run `release-prepare` again. That change to `agent-image/` is what makes the hook build the image again.
- **Kamosu's image is built on the newest base images: the distroless runtime digest, Rust in the Dockerfile and `rust-toolchain.toml`, and the Node major.** A release ships whatever base images the Dockerfile names, and a pinned one never moves by itself, so the image keeps old copies of OpenSSL and zlib from its runtime base until someone moves the pin. On the bump branch:
  - The runtime, `gcr.io/distroless/cc-debian13:nonroot`, is pinned by digest. Set the digest to the one `docker buildx imagetools inspect gcr.io/distroless/cc-debian13:nonroot` prints on its `Digest:` line.
  - Rust moves in both places together: the `rust:<X.Y>-slim` builder tag in the Dockerfile and `channel` in `rust-toolchain.toml`. Set both to the newest stable Rust, the tag to its `X.Y` and the channel to its newest `X.Y.Z`. A new Rust can bring new clippy warnings; `just check` finds them on the next `release-prepare`, and they are fixed on the bump branch.
  - The UI builder, `node:<major>-slim`, is a moving tag, so a build fetches its newest image. Check that its major is still supported upstream, and move it when a newer LTS major is out.
  - When nothing changed, tick the box. Otherwise commit, add a line under the dated `## v<version>` section saying the image is built on updated base images, and run `release-prepare` again.
- **Every step under `### After upgrading` that a Demo needs is made on the public demo before the release moves it.** `release-publish` moves the public demo to this release (step 6 of [Publish](#7-publish)), so a step a Demo cannot start without must be in place first. Read each step under `### After upgrading` against [the Demo page](../site/src/content/docs/en/run/demo.md). A Demo pours its Sample Library in again every day, so a step about the data in a library does not concern it. A new or renamed environment variable, a change to the data folder or a mount, or a new image does. Make each such step on the public demo's set-up, which lives outside this repository, and say on the version-bump pull request what was made. With no such step, tick the box.
- **`THIRD_PARTY_NOTICES.md` matches the dependencies that ship.** Everything bundled in the repository, in the agent image, or downloaded at runtime by an Operator is named there with its licence, and nothing removed since the previous release is still listed. Compare it against `git diff v<previous>..origin/dev -- assets/ Cargo.toml ui/package.json src/meaning.rs agent-image/`.
- **The release title and notes are drafted.** Step 3.

A check that fails is fixed on the bump branch, as in step 2, and its box is ticked once the fix is pushed. Never tick a box that is not true. A fix merged into `dev` by another pull request after the bump makes `release-publish` refuse, so the bump branch is the only way in.

### The previous release's library

`tests/behaviour.rs` carries a database it wrote itself forward from an earlier schema. A release does the same to a copy of a real library, where a migration meets rows no test thought to write.

1. Get a library the previous release left. On an instance still running that release, take a Backup, copy the zip out of `/data/backups`, and unzip it into an empty folder. The folder then holds `kamosu.db`. An instance that follows `dev` has already been migrated and proves nothing here.
2. On the bump branch, run:

   ```sh
   just release-library <folder>
   ```

It copies the database to a temporary folder, opens the copy as Kamosu does at startup, which runs every migration, and then asks the copy how many Versions sit under an id that is not `version_fingerprint(content)`. It prints the count and fails unless it is zero. The folder you gave it is left as it was.

`version_fingerprint` is registered by Kamosu on its own connections, so the `sqlite3` command-line tool cannot ask this. Never open the database of a running instance with another program.

A count above zero means a migration rewrote a Version's content without giving it a new id. Fix the migration on the bump branch. `AGENTS.md`, "Changing what a recipe holds", says what moves an id.

## Approval

Only the maintainer approves a release's title and notes, and the approval is given in the agent's session. This is a rule the agent follows. No script checks it.

1. After the checklist, the agent gives the maintainer the release title and notes as they stand on the draft GitHub Release, and the pictures the release retook, and stops.
2. The agent runs `just release-publish` only after the maintainer replies "approved" to that draft in the current session.
3. A resumed or new session that cannot see that reply in its own conversation asks again.
4. If the title or the notes changed after the reply, the agent asks again.

`release-publish` publishes whatever is on the draft when it runs, so the draft on GitHub must be the text that was approved.

## The release hook

The machines that build the images and the credentials that push them are not described in this repository. One executable outside it handles all of that. `release-publish` knows only this contract:

- `KAMOSU_RELEASE_HOOK` holds its path. A bare command name is not looked up on `PATH`.
- It is called from the repository root as `<hook> images <version>`, then, once the release is published, as `<hook> deploy <version>`, each with the bare version, such as `0.2.0`. Its output streams to the terminal.
- Exit status 0 means done. Anything else fails the run, and the release stays a draft.
- It must be safe to run again. `release-publish` records each step's success in a marker under the git directory, `.git/kamosu-release/v<version>/images-done` and `deploy-done`, and skips the step on the next run. A run on another machine, or after the marker is removed, repeats it.

`images` must:

- Fetch every base image a Dockerfile names from its registry on each build, never reusing a copy the build machine already holds, so a moving tag such as `node:26-slim` gives its newest image.
- Build from the tagged commit, never from a working tree, and pass every build `--build-arg VERSION=<version>` and `--build-arg GIT_SHA=<the tagged commit>`. The Dockerfile writes them to the `org.opencontainers.image.version` and `org.opencontainers.image.revision` labels, which are empty without them.
- Push two tags to `battermanz/kamosu` on Docker Hub, each for amd64 and arm64: `<version>` and `latest`, both naming one image. Docker and Podman both run it, so each half is in Docker's image format, which keeps the health check. Releases up to 0.5.0 also pushed a Podman-built pair, `podman-<version>` and `podman-latest`, which #483 dropped: Podman runs the Docker-built image as it is, so the second build cost a release time and gave readers two pairs to choose between for nothing. Those tags stay on Docker Hub where they are, and `images` never reads or moves them.
- Skip a tag that already points at the image it would push, and refuse if a different image sits under the version. A published version is never overwritten.
- Never move `latest` backwards. A patch to an older line leaves it where it is.
- Publish the Docker Hub page of `battermanz/kamosu` once the tags above are in place: `docs/docker-hub/overview.md` as the overview and the one line of `docs/docker-hub/short-description.txt`, without its final newline, as the short description. Read both from the tagged commit, never from a working tree that may have moved on. Docker Hub accepts at most 25,000 bytes of overview and 100 characters of short description, and `ui/tools/docker-hub-page.test.mjs` holds the files to that in `just test`. Publishing the same text again changes nothing, so the duty is safe to repeat. A failure here fails `images` like any other: the release stays a draft and the next run tries again.
- Publish the page only for the release `latest` points at. A patch to an older line leaves the page as it is, as it leaves `latest`.

`images` publishes the agent's image too (#345), as `battermanz/kamosu-agent` with the same two tags, and must:

- Build it from `agent-image/` of the tagged commit, with the same two build arguments, as one image for amd64 and arm64.
- **Build it only when it changed.** An agent image holds the `agent-image/` of the commit its revision label names. If the agent's `latest` holds the same `agent-image/` as the tagged commit, the same folder contents, the release's version tag points at that image and nothing is built. Otherwise the image is built. So a release that changed nothing in `agent-image/` publishes no new agent image, and editing the rebuild line in `agent-image/Dockerfile` is how a release asks for one. A patch to an older line whose `agent-image/` differs from `latest`'s builds its own.
- Hold a published agent version tag to the same rule as Kamosu's: it is never overwritten, and an image already under it that does not hold this tag's `agent-image/` is refused.
- Move the agent's `latest` together with Kamosu's: to this release when Kamosu's `latest` holds this release, and never otherwise. A reused image keeps the version label of the release that built it, so the agent's own labels cannot say which release its `latest` names.
- Publish the agent's Docker Hub page from `docs/docker-hub/agent/overview.md` and `docs/docker-hub/agent/short-description.txt`, under the same rules as Kamosu's page.
- Publish nothing of either image until both are in place: an agent image that fails to build or push fails `images`, and the release stays a draft.

A release tagged before the agent's image existed, v0.2.0 and earlier, has no `agent-image/` and publishes Kamosu's image alone.

`deploy` must ([ADR 0063](adr/0063-a-release-moves-the-docs-site-and-the-demo.md)):

- Build the docs site from the tagged commit, never from a working tree, with `just site-build` and `KAMOSU_DOCS_SITE` set to the public docs address, and the visit counter's two settings where it counts visits. Put it where the public docs address serves it.
- Move the public demo to the image `<version>` that `images` pushed.
- Move both only forwards: a patch to an older line, or a version below the one either already shows, moves neither. Leave one already on this version as it is.
- Touch no other instance. The instances people keep recipes in follow their own schedule.

A failure fails the run after the release is published: it stays published, and the next run retries `deploy` alone. A correction to the docs between releases is made outside this repository, on the maintainer's request, and the next release's `deploy` replaces it.

The Docker Hub pages change at a release and at no other time. `release-publish` never talks to Docker Hub itself. Edit their files like any other documentation, through a pull request into `dev`, or on the bump branch when the checklist finds them stale.

## When a step fails

Every refusal names its check in brackets, as in `release-prepare refused (changelog links): ...`. Fix the cause and run the same command again. It carries on where it stopped.

### `release-prepare`

| Refusal | What happened | What to do |
| --- | --- | --- |
| `clean working tree` | Local changes, or untracked files, would leak into the bump commit. | Commit, stash or remove them. |
| `version` | Not a bare version, not higher than the latest `v*` tag, or already published. | Pick the next version. A published one is never reused. |
| `changelog` | `## Unreleased` on `dev` is empty, or the bump branch has neither it nor the dated section. | Nothing is ready to release, or the changelog was edited by hand. Fix it through an ordinary pull request first. |
| `changelog` | The dated `## v<version>` section on the bump branch has no entries. | Add the entries on `docs/release-v<version>`, commit, and run again. |
| `changelog` | The bump has merged, but `CHANGELOG.md` on `dev` has no `## v<version>` section. | Something changed the changelog after the bump. Stop and ask the maintainer. |
| `version files` | A version file has no version to set, or the four do not agree on the version after the bump. | Fix the file on `docs/release-v<version>`, commit, and run again. |
| `changelog links` | A `[#N]` in the section has no `[#N]: <url>` definition. | Add the definition at the foot of the section on the bump branch, commit, and run again. |
| `pictures` | `just docs-pictures` failed, because a picture's steps no longer reach its screen, or it changed a file that is not a picture. Nothing was pushed. | Its output names the picture, and `.dev/docs-pictures/` holds a picture of where it stopped and the instance's log. Fix the screen or the picture's declaration in `ui/tools/docs-pictures.mjs` on the bump branch, commit, and run again. A file that is not a picture: read what changed, put it back, and run again. |
| `just check` | A formatter, a lint or a freshness gate failed, on the bump or on a review fix committed after it. | Fix it on the bump branch, commit, and run again. Nothing is pushed until it passes. |
| `just test` | A test failed, on the bump or on a review fix committed after it. | The same. |
| `bump branch` | `origin/docs/release-v<version>` holds commits the local branch lacks, pushed by hand, from another clone or through GitHub. | Bring them in with `git pull --ff-only`, run `just check` and `just test` yourself, since `release-prepare` does not test a commit already on `origin`, and run again. |
| `bump pull request` | The version-bump pull request was closed without merging. | Reopen it, or delete `docs/release-v<version>` on `origin` and locally to start the version over. |
| `release pull request` | A pull request from `dev` into `main` is already open under another title. | Finish or close that release first. GitHub allows only one. |

While the version-bump pull request is open, the command opens nothing. It tests and pushes any commit on the local bump branch that the remote does not have, creates the draft release if a crash lost it, and prints both addresses.

### `release-publish`

| Refusal | What happened | What to do |
| --- | --- | --- |
| `version` | The argument is not a bare version such as `0.2.0`. | Pass the version without a `v` or a suffix. |
| `release hook` | `KAMOSU_RELEASE_HOOK` is unset or does not name an executable file. | Set it to the hook's path. |
| `release pull request` | No open or merged pull request from `dev` into `main` is titled exactly `Release v<version>`. | Restore the title if it was edited, or run `just release-prepare <version>`. |
| `release checklist` | An item on the merged version-bump pull request is unticked, or its wording was changed or deleted. | Do the check and tick the box, or restore the item's exact text. The bump has merged, so a check that finds something to fix can no longer ship it in this release: stop and ask the maintainer. |
| `draft release` | Before the merge: the draft has no title or no notes. | Finish drafting it, and get the maintainer's approval again, since the text changed. |
| `draft release` | Before the merge: there is no draft. | Run `just release-prepare <version>` to create it, redraft the title and notes, and get the maintainer's approval again. |
| `draft release` | The release was published before its pull request merged, or the draft went missing after the merge. | `release-prepare` cannot repair either, because the version then counts as published or tagged. Stop and ask the maintainer. |
| `changelog` | `## Unreleased` on `dev` has entries, added after the bump branch was cut. | Those changes are not in this release's notes. Stop and ask the maintainer: they belong to the next version. |
| `dev tip` | The bump has not merged, or something merged into `dev` after it. | Merge the bump, or stop and ask the maintainer, as above. |
| `tag` | A `v<version>` tag exists before the merge, the local and remote tags differ, the tag is not annotated, or it points away from the release merge. | A tag is never moved. Delete it by hand only if the version was never published. Otherwise work out which is right before going further. |
| `merge commit` | The release merge is not on `origin/main`, its second parent is not the version-bump merge, or the release pull request merged but no merged version-bump pull request from `docs/release-v<version>` exists. | This check runs before tagging, so a first run tagged nothing. Look at what landed on `main` before going further, and stop and ask the maintainer. |
| `images` | The hook's `images` step failed. The tag is pushed and the release is still a draft. | Fix the cause from the hook's output and run again. Publishing waits for the images. |
| `deploy` | The hook's `deploy` step failed. The release is published, and the docs site and the public demo may still show the release before it. | Fix the cause from the hook's output and run again. The run retries `deploy` alone. |

### Errors without a check name

A failed `git` or `gh` call, such as a push, a fetch, `gh pr create` or the merge request to GitHub, is not a refusal. It stops the run with the command that failed and its error output, often with a stack trace. Fix the cause, whether authentication, the network, a conflict or branch protection, and run the same command again. It carries on from where git and GitHub say the release stands.

When GitHub refuses the merge, the usual cause is that `dev` moved after the checks, because the merge is pinned to the tip that was checked. Running again then reports a `dev tip` refusal. A check GitHub requires on `main` that has not finished gives the same kind of error: wait for it and run again.

A release that turns out broken after publishing is never fixed by republishing its version. Release the next patch version.

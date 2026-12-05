# A release moves the docs site and the public demo, and retakes the pictures

_Built for [#801](https://github.com/BatterWorks/Kamosu/issues/801), the last piece of [#791](https://github.com/BatterWorks/Kamosu/issues/791), 4 December 2026. It changes [ADR 0047](./0047-a-release-is-cut-by-two-commands.md), which said a release deploys nothing._

ADR 0047 kept every deploy out of a release: the instances people keep recipes in follow their own schedule, and a release is for whoever pulls the published image. Two things exist only to show the latest release, though, and both were left behind. The public demo ran two releases behind when the plan on #791 was written, because moving it was a hand edit after each release. The docs site ([ADR 0062](./0062-the-docs-site-is-one-markdown-folder-built-by-starlight.md)) shows the latest release only, and would drift the same way. The docs' pictures, declared once and taken from the Sample Library by `just docs-pictures` (#792), would go stale between releases unless something took them again. The maintainer settled all three on #791 on 3 December 2026 (decisions 8 and 9).

## What was decided

- **`just release-publish` has the release hook move the docs site and the public demo**, as `<hook> deploy <version>`, once the GitHub Release is public. The hook decides how: the hosting is outside this repository, as the image builds are. It moves both only forwards, so a patch to an older line moves neither, and it is safe to run again. Its success is a marker under the git directory, like the `images` step's.
- **Nothing else deploys.** The instances people keep recipes in, the maintainer's included, still follow their own schedule. A release moves only what exists to show the latest release.
- **The deploy comes after publishing.** The site and the demo never show a release that is not public. A failed deploy leaves the release published, and running `release-publish` again retries the deploy alone.
- **`just release-prepare` retakes every picture the docs show**, before `just check` and `just test`, on every run that has a commit to test. The pictures that changed are committed to the bump branch, so the gates test them and the release ships them, and the bump pull request names them, in its body when it opens and in a comment when a later commit changes more. The maintainer sees them, with the title and notes, before approving the release.
- **A retake that fails stops the release.** A picture whose steps no longer reach its screen is a screen that changed under the docs, so the docs describe something the release no longer shows. The fix goes on the bump branch like any other.
- **The checklist gains one item**: each step under `### After upgrading` that a Demo needs is made on the public demo before the release moves it. A Demo rebuilds its Sample Library every day, so most such steps do not touch it, and no script can tell which do.
- **A weekly run on `dev` takes every picture**, so a picture whose steps broke is found within the week rather than at the next release.

## Why

- **The demo and the docs are the release's shop window.** A visitor who reads the docs or tries the demo is deciding whether to install the published image. Showing them a release behind is showing them the wrong thing, and a hand step after every release was already forgotten once.
- **A picture is evidence about one release.** Retaking them at the release, from the code being released, is what makes the pictures in the docs and the README true of what ships. Committing them on the bump branch keeps them under the same review and the same gates as the rest.
- **The maintainer approves what goes public.** The pictures go public with the release, so they are shown with its notes.

## Considered options

- **Keep ADR 0047's rule and move the demo and the site by hand.** Rejected: it had already failed once, and the site would add a second hand step.
- **Move them in `release-prepare`, or before publishing.** Rejected: the site and the demo would show a release that may yet be refused.
- **Retake the pictures in a nightly or on every pull request.** Rejected for the commit: a picture changes when a screen does, and the release is the one moment the code and its docs are frozen together. The weekly run only reports a broken step, and commits nothing.

## Consequences

- **The hook's contract gains a step.** A release run against a hook that does not know `deploy` fails at that step after publishing, and goes on once the hook learns it. The step is built outside this repository.
- **`release-prepare` takes longer.** Every run with a commit to test builds the Sample Library and takes each picture on its own throwaway instance before the gates, and needs libfaketime and a Chrome, as `just docs-pictures` does.
- **A correction to the docs between releases** is the maintainer's request, made outside this repository. The next release replaces it.

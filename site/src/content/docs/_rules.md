# The rules for a page

Read this before writing or changing a page of the docs site. The maintainer
set these on #793 by reading the first cook page and the first Operator page
on the preview. This file is not a page of the site: Starlight leaves out a
file whose name starts with `_`.

## Who reads it

Each page has one reader, named in its group:

- **Run it**: the Operator, who installs and runs Kamosu and types commands.
- **Cook with it**: the cook, who was invited, holds a phone and has never
  read a manual.
- **Ideas behind it**: anyone, before or after the other two.

## Voice

- Talk to the reader as *you*, in short plain sentences.
- Say what to do and what happens, not how Kamosu is built. A cook page never
  names a container, a server or an Operation.
- Use the words the interface uses, as `ui/messages/en.json` and
  `GLOSSARY.md` hold them. Name a button or a heading by its exact words, in
  bold: **Start cooking**, **Change amounts**. Words a screen shows but the
  reader does not tap go in italics: *Step 1 of 6*.
- Name roles, never a person. The only addresses a page may name are the
  public demo's and the docs site's.
- No em dashes, and no en dashes used as dashes.

## Shape

- **A cook page follows one task** from its start to its end, in the order a
  cook meets the screens, one section per thing they do. It ends by pointing
  at the page that comes next.
- **An Operator page is followed literally.** What you need, then numbered
  steps. After each command, **You should see**, with the real output. What
  to do when you see something else, in the step or in a table of *What you
  see / What it means / What to do*. A step an agent installing Kamosu would
  take differently, such as creating the first account, gets its way too.
- A note is GitHub's `> [!NOTE]`, a warning `> [!CAUTION]`. A table is a
  plain Markdown table. No MDX, tabs or other Starlight-only syntax, so a page
  reads on GitHub as written.
- A link to another page is written from the site's root: `/en/run/install/`.
- **A page names the code it describes** in its frontmatter, as `describes:`,
  a list of repository paths, a folder with its closing slash. `just check`
  names the page to any branch that changes that code, and a test fails on a
  path that is not there (#800). Name the code behind what the page tells,
  the route of its screen and the file in `src/core/` that does it, not
  every file it touches: a page named on every branch is a page nobody reads.

## Pictures

- **Show every screen the page names, once.** A panel or sheet that opens
  over a screen, such as **Change amounts** or **More**, counts as a screen
  of its own. A second state of a screen already shown (a line ticked, a timer
  counting, a list scrolled) gets no picture.
- A picture sits right after the words that send the reader to that screen.
- Pictures are a phone's, at 390 × 844 in the page's Language, of the Sample
  Library, declared in `ui/tools/docs-pictures.mjs` and taken by
  `just docs-pictures`. Never stage one by hand. Something the Sample Library
  lacks goes into its story. A save made on another device while a screen is
  open is the one thing no story can hold, and is a step of the picture.
- A phone picture is drawn 300 px wide, by the site's stylesheet.
- Every picture has a description that says what the screen shows, in the
  screen's words. The plain-text copy an agent reads shows that description
  in the picture's place.

## The look

The site wears look B: an indigo band across the top, as Kamosu's cooking
screen is indigo, the sidebar on paper, the page on card, titles in the
display face and headings in the interface's face. Its words are the site's
title *Kamosu docs*, the groups *Run it*, *Cook with it* and *Ideas behind
it*, and the front page's *Install Kamosu* and *Start cooking*.

## Before a page is done

- A cook page is followed by a cold reader, by the method in
  `_checking-a-cook-page.md`, fixed from what it found, and read by the
  maintainer on a phone.
- An Operator page passes a clean run with Docker and with rootless Podman,
  by the method in `_checking-an-operator-page.md`.
- `just check` builds the site, so a dead link fails it.

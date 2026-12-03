# Checking a cook page

A cook page is done when an agent that has never seen Kamosu has followed it
on a phone-sized screen, the page has been fixed from what it reported, and
the maintainer has read it on a phone (#791, decision 11). The maintainer
agreed to these agent runs when the plan was settled, so a ticket need not
ask again. This file is not a page of the site: Starlight leaves out a file
whose name starts with `_`.

This is how *Cook a recipe* was checked on #793.

## 1. A throwaway Kamosu with the Sample Library

Run a Demo from a debug build, on a spare port, reachable from this machine
alone, with its data in a scratch folder. A Demo pours the Sample Library in
at startup, and anyone who opens it arrives signed in as its first cook, so
nothing has to be typed or staged. Cooking, planning and shopping save in a
Demo. A page about something a Demo refuses (editing a recipe, importing,
accounts) needs a throwaway instance of the Sample Library signed in through
`kamosu recover` instead, as `just ux-walk` makes one.

```sh
cargo build
mkdir -p <scratch>/cook-reader/data
KAMOSU_DEMO_ERASES_LIBRARY_DAILY=true KAMOSU_DATA_DIR=<scratch>/cook-reader/data \
  KAMOSU_ADDRESS=127.0.0.1 KAMOSU_PORT=<spare port> \
  setsid "$CARGO_TARGET_DIR/debug/kamosu" serve > <scratch>/cook-reader/kamosu.log 2>&1 &
echo $! > <scratch>/cook-reader/kamosu.pid
```

It answers on `http://localhost:<spare port>/`, which the browser counts as a
secure address, so the sign-in cookie holds without HTTPS. `ui/build` must be
built (`just ui-build`), since a debug build serves it from disk.

## 2. The page as the reader will see it

Serve the site with `just site-preview`, so the reader opens the drawn page,
pictures included, at its LAN address.

## 3. The cold reader

Start one agent with no other context: a fresh subagent, its model pinned,
given only the brief below. It uses the browser and nothing else, which keeps
it from reading the code or the repository.

The brief says:

- who it is: a cook who was invited, has never read a manual and holds a
  phone;
- the two addresses: the page, and the throwaway Kamosu, with a note that it
  is a demo copy where nothing matters;
- to set the browser to 390 × 844 before using Kamosu;
- a concrete task that walks the whole page, such as "tonight you are making
  Sunny Side Shakshuka for 4 people", with every part of the page named in it;
- to use only the browser: no files, no shell, no web search, no source;
- to report, as a list: whether it finished; every place it got lost or had
  to guess, with the page's exact words and the screen's exact words; every
  word for a control it could not find as written; what it needed that the
  page did not say; what was unclear or too long for a phone.

## 4. Fix the page from the report

Fix every place where the page and the screen disagree, using the screen's
words. A fault in Kamosu itself, rather than in the page, is a follow-up
ticket, reproduced through a Door first. #795 came from this run. A picture
that shows such a fault is retaken by `just docs-pictures` once the fault is
fixed.

## 5. Clean up

Stop the throwaway Kamosu by its saved PID and remove its scratch folder.
Record in the ticket what the reader found and what changed.

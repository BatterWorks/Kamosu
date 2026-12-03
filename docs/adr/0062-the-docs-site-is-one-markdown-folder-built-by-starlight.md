# The docs site is one Markdown folder, built by Starlight

_Built for [#793](https://github.com/BatterWorks/Kamosu/issues/793), the first piece of [#791](https://github.com/BatterWorks/Kamosu/issues/791), 3 December 2026._

Until 0.7.0 the README was Kamosu's whole manual, 561 lines written for the person who runs it, with three longer guides loose in `docs/`. 0.7.0 is the release announced to people who self-host, and it ships with a documentation website for two readers: the Operator who installs and runs Kamosu, and the cook who was invited and never sees a container. The maintainer settled the plan on #791 on 3 December 2026. This records the choices in it that bind every later piece of work on the site.

## What was decided

- **The site's pages are one folder of plain Markdown**, `site/src/content/docs/`, one folder in it per Language. A page is frontmatter and CommonMark, with GitHub's `> [!NOTE]` notes and tables, and no MDX, tabs or Starlight-only syntax. It reads on GitHub as written, and the same folder can later feed a Help inside Kamosu. A page's pictures sit beside it, in its Language's folder, since a picture shows the interface in one Language.
- **Astro Starlight builds it**, at the version current when it was added (Starlight 0.43.2 on Astro 7.4.14), held there like every dependency here. Moving it is a deliberate upgrade of its own, never a side effect.
- **English first.** English sits in `en/`, so French, Spanish and Dutch arrive as folders beside it, with no page moved. Starlight shows the English page where a translation is missing.
- **The site shows the latest release only.** No page is kept for an older version. The changelog page shows every released version, read from `CHANGELOG.md` where it stands, without its *Unreleased* section.
- **The site is static files**, built into `site/dist`, and runs nothing on a server. A dead link between pages fails the build. Search is Starlight's own Pagefind, with no outside service.
- **Light only, in Kamosu's look.** The site wears Kamosu's paper, indigo, two typefaces and mark. Its colours and typefaces are read from `ui/src/app.css` at every build, never copied, so the two cannot drift. Starlight's theme switch is replaced by nothing and its theme set-up by a line that sets the page light before it is drawn, the override Starlight's maintainers give for a site with one theme. Kamosu has no dark mode ([ADR 0045](./0045-kamosu-has-one-paper-and-no-dark-mode.md)).
- **Every page has a plain-text copy**, at its address with `.md` in place of the closing slash, and the site has `llms.txt` listing them. An agent reads the copy, not the drawn page.
- **Visits are counted only when the build is told how.** The counter's script and site id are two settings of the build, `KAMOSU_DOCS_UMAMI_SCRIPT` and `KAMOSU_DOCS_UMAMI_WEBSITE_ID`, both or neither. Unset, the site loads no counter and its footer says nothing about one, so a fork counts nothing. Astro's own telemetry is off in every command that runs it.
- **The gate builds the site whenever it could have changed.** `just check` and `just test` gained a *site* mode for a branch that changed only documentation and the site's files, `CHANGELOG.md` among them: it builds the site and runs its tests, and nothing else. Full mode builds it too.

## Why

- **One folder serves the site, GitHub and a later Help alike.** A sister project's single Markdown folder already serves its site, its in-app help and the copy built into each install. Syntax that only one renderer reads would break the other two.
- **Starlight was chosen on #791 against VitePress, MkDocs Material and Zensical, mdBook and Docusaurus.** Of the five it alone does all three of a folder per language, a language switch, and the English page where a translation is missing. Its search needs no outside service. Its cost is churn: 12 of its 83 releases in two years broke something, and Astro shipped three majors. Holding the version answers that, and a static site has nothing running to patch.
- **The tokens are read, not copied,** because a dated copy is exactly what the design records under `docs/design/` warn about: a token moves, and the copy does not.
- **Light only is clean in Starlight.** Its two theme components are listed as overridable in its reference. The HTML Starlight writes still says `data-theme="dark"` until the line runs, so a reader without JavaScript gets Kamosu's colours from the site's stylesheet, which sets them on every page whatever the attribute says. Code blocks get one light theme for the same reason.

## Considered options

- **Pages under `docs/`.** Rejected: `docs/` holds contributor material, and the gate treats everything there as documentation that nothing builds. Starlight also reads its pages only from `src/content/docs/` under its own project.
- **A test holding a copy of the tokens to the stylesheet.** Rejected for reading them at build: a copy and its test are two things to keep, where the build can read the one source. A test still holds the reading to the stylesheet's values.
- **The README's quick start kept as the install page.** Rejected: the install page is written to be followed literally, by a person or an agent, and says what to see after each command. The README is trimmed to point at it in a later ticket of #791.

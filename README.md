# Troubleshooting Lab

An interactive mixing-console training simulator for [Audio University](https://www.youtube.com/@AudioUniversity). Single-page app, no build step (React + Babel via CDN). New scenarios are added over time.

## Files

Two parallel pairs — a sandbox and production. `IS_STAGING` auto-detects which is which from the content-script filename, so the two HTML files stay identical except for the one `<script src>` line.

- **`staging.html` + `content-staging.js`** — the development sandbox. Do all work here.
- **`index.html` + `content.js`** — production (the live embed). Promote by copying `staging.html` → `index.html` (pointing the one `<script src>` at `content.js?v=N`) and `content-staging.js` → `content.js`, then bump `N`.
- The app shell holds the engine, UI, and synthesized audio; the content file is the scenario library (`window.LEVELS`, `window.START_HERE`, `window.FEEDBACK_MODE`, etc.). **Edit the content file when adding or changing levels.**

## Hosting

Served via GitHub Pages, embedded in an iframe on the Audio University Circle community. A commit to `main` auto-deploys within about a minute.

Base URL: `https://audiouniversityonline-sketch.github.io/troubleshooting-lab/`. The embeds differ only by URL query. The settings for each Circle page are kept in Audio University's private project files, not here.

`&v=N` is a cache-buster the browser/CDN key on (the root `index.html` shell is cached separately from `content.js?v=N`). **On every production push, bump both `content.js?v=N` and the `&v=N` in the embeds** so visitors get the new shell on first load instead of a stale cached one.

**Email sign-up:** Kit answers 200 even when it holds a sign-up for its security check, so `submitToKit` reads the status: a held visitor sees Kit's check in the box, and the tool opens once they pass it. If Kit can't be reached, or its check page never loads, the visitor gets in.

## Progress and the drip model

Member progress is saved in the browser via `localStorage`, keyed by each level's **stable `id`**. Two rules keep monthly content drops from disturbing anyone's progress:

1. **Every scenario has a stable `id`.** Progress is stored by id, not by position.
2. **Append only. Never renumber existing levels.** New scenarios go on the end with new ids.

Follow those two and you can drop new levels any time without resetting a single student.

## Audio

The app synthesizes its sound in the browser with the Web Audio API. It loads no audio files, so there is nothing to break across hosts. Sound starts off and resumes on the first click (browser autoplay policy).

## Checks

Run all three before promoting anything. Each needs no browser.

- `python3 scripts/lint_copy.py` checks lesson copy against the glossary and the voice rules.
- `node scripts/check_syntax.js` parses every babel block in both HTML files (needs `BABEL_STANDALONE`).
- `node scripts/replay_lessons.js` loads each member lesson against the real engine, confirms it starts unsolved, plays its own hint steps and confirms the win (needs `BABEL_STANDALONE`). Add a solver line for every new lesson.

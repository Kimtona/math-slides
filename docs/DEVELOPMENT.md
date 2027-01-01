# Development

Contributors: start with [`CLAUDE.md`](../CLAUDE.md) and [`PROJECT_STATUS.md`](PROJECT_STATUS.md) (architecture, persistence model, invariants, validation status). Users: see the [README](../README.md).

## Build the app from source

To build your own copy you need an Apple Silicon Mac, [Node.js](https://nodejs.org/) 22 (LTS), and Git:

```bash
git clone https://github.com/Kimtona/math-slides.git
cd math-slides
npm install
npm run dist:mac
```

This creates, in the git-ignored `release/` folder, `MathSlides-<version>-arm64.dmg` and `mac-arm64/MathSlides.app`. A local build is signed ad-hoc like the release DMG and is not notarized, so the [first-launch approval](../README.md#installation) may apply to it too. To update a source checkout, run `git pull && npm install`; this does not change an app already installed in `/Applications`.

## Run and test

```bash
npm install
npm run app:dev     # Electron + Vite dev server with hot reload
npm run app         # production build, then launch in Electron
npm run dev         # browser only, http://localhost:5173 (use Chrome)
```

Running from source uses its own data folder, `~/Library/Application Support/math-slides-dev`, with its own autosave and `config.txt`. The installed app uses `math-slides`, so both can be open at the same time and development does not change your real data. `--user-data-dir=<dir>` picks another folder.

| Command | What it does |
|---|---|
| `npm run typecheck` | TypeScript check (`tsc -b`) |
| `npm run build` | Typecheck + production Vite build into `dist/` |
| `npm test` | Headless model tests + Electron GUI tests (hidden windows, isolated temporary profile; `MATHSLIDES_TEST_VISIBLE=1` to watch) |
| `npm run dist:mac` | Package the macOS app and `.dmg` into `release/` |
| `npm run dist:win` | Windows NSIS installer (configured, not yet validated) |

You can also double-click `MathSlides.command` in Finder to run the app from source.

### Temporary files of the tests

Tests create their temporary folders (Electron profile, Vite cache, screenshots/PDF/PPTX) only through `makeTempDir()` in [`tests/tmp-utils.mjs`](../tests/tmp-utils.mjs), as `mathslides-*` folders in the system temp dir. Each test process tracks what it created and removes exactly those folders when it ends, after everything it printed; no `mathslides-*` pattern is ever deleted in bulk, so tests running at the same time (or in other worktrees) never touch each other's folders.

| Situation | Result |
|---|---|
| Test passes, fails an assertion, or throws | Its folders are removed on exit. A failure prints the error first, then a note on how to keep the folders. |
| `MATHSLIDES_KEEP_TMP=1 node tests/<test>.mjs` | Nothing is removed and the kept paths are printed, for debugging a failure. |
| `MATHSLIDES_TEST_OUTPUT=<dir>` | That folder is yours: it is never tracked or removed. |
| The process ends in any of these ways, or by Ctrl-C (SIGINT) / SIGTERM | The test's own child processes that still run (the Electron app after a failure) are stopped first, then its folders are removed. |
| `kill -9`, a crash of the machine, an out-of-memory kill | **Not cleaned up.** No code can run after SIGKILL, so those folders stay behind (and a stray Electron may keep running). |

Before every delete the path is re-checked: a real directory (not a symlink) owned by you, directly inside the temp dir, named `mathslides-*`. `tests/tmp-cleanup.mjs` (part of `npm test`) checks this policy in sandboxed child processes. Leftovers from an interrupted run can be listed with `ls -d "$TMPDIR"mathslides-*`; make sure no test or app is running, then remove the ones you recognise individually.

**Stack:** React 18 + TypeScript + Vite · TipTap (ProseMirror) for rich text · MathJax 3 (SVG) for equations · zustand + immer for state and undo · IndexedDB autosave · pptxgenjs for PPTX · Electron for the desktop shell and `printToPDF`.

## Export details and known limitations

- **PDF** (desktop app): every slide is rendered 1:1 and printed by Chromium to 960×540 pt pages with embedded fonts (selectable text) and vector equations.
- **PPTX:** text becomes editable PowerPoint text boxes (bold/italic/underline/color/bullets/highlight). Shapes, lines, callouts, blocks, todo checkboxes and code blocks become native shapes with editable text, and images keep native crop. Speaker notes are included.
- Equations in PPTX are SVG pictures (with a PNG fallback), not native PowerPoint equations.
- A PPTX line that contains inline equations is split into several positioned text boxes, so heavy editing in PowerPoint can disturb its layout.
- For PowerPoint to show the same font, install the font you used locally (e.g. NanumSquare). The editor and PDF already embed it.
- No rotation or grouping. Crop is rectangular only.
- Fonts with Korean glyphs (including NanumSquare) display `\` as `₩` in normal text. Equations are unaffected.

## Running tests side by side

`npm test` runs one test after the other, and nothing collides. Three pairs share a fixed port, so the two of a pair must not run at the same time: `hyperlinks` and `user-prefs` (5188), `image-radius` and `emoji-tool` (5189), `table` and `math-favorites` (5190). The second one stops at once with "Port … is already in use" (`strictPort`); it never uses the server of the first. Several tests also use the clipboard. To do: a port of its own for every test.

## The command line `mslides`

Users of it: [`docs/ai/`](ai/README.md). The code is in `cli/`; nothing in `src/` or `electron/` depends on it. `build/afterPack.cjs` puts `dist-cli` into the packaged app for macOS. The other way round, it uses the engine from `src/` and the lock of the app (`electron/fileLock.cjs`, which `cli:build` puts into `dist-cli`).

| | |
|---|---|
| `cli/mslides.mjs`, `cli/lib/` | the command, in plain Node without dependencies: reading and saving files, checking operations files, Markdown, messages |
| `cli/engine.cjs`, `cli/engine/` | the hidden Electron window and its page. The page imports the store, layout engine and renderer from `src/`; it has its own profile and no network |
| `build/afterPack.cjs`, `build/engine/` | the engine app inside the packaged app and `Contents/Resources/bin/mslides` |
| `cli/data/`, `docs/ai/LAYOUTS.md` | generated from `src/model/types.ts` and `src/model/layout/presets.ts` |

- `npm run cli:build` builds `dist-cli` (git-ignored), which runs on its own. After changes in `src/` build it again, or `mslides` uses the old layout engine.
- `npm run cli:data` also writes the generated files. Tests fail when they do not match the code: after a change of the file format or of the layouts, run it and commit the result.
- `npm run cli:typecheck` checks `cli/engine`.
- A new layout also needs a sentence in `cli/build/layouts-doc.mjs`.
- Tests: `tests/cli-model.mjs` (no Electron), `tests/file-lock.mjs` (the lock of a file that is being saved, no Electron), `tests/cli-edit.mjs` (the command with the real engine), `tests/cli-gui.mjs` (one deck edited by `mslides`, the app, and `mslides` again), `tests/file-conflicts.mjs` (a file that is open in the app and changed by `mslides` or another MathSlides; takes names of parts as arguments).

### Archives (`mslides publish`, `mslides site`)

| Place | |
|---|---|
| `cli/engine/publish.ts` | slides as HTML from the print DOM of the app: `pictures.ts` (visible part only, painted anew), `freeze.ts` (line breaks and heights are written down, so Safari shows the same lines), `slide-css.ts` (the rules in use, limited to `.sheet`), `hidden.ts` (what cannot be seen but read) |
| `cli/lib/site.mjs`, `privacy.mjs`, `pages.mjs` | the archive folder and its changes, the rules for text and links, the HTML around the slides |
| `cli/lib/draft.mjs`, `status.mjs`, `private.mjs` | drafts in `.mslides/drafts`, whether a deck has changed since it was published, the folder that never goes online |
| `cli/lib/preview.mjs`, `upload.mjs`, `git.mjs` | the server for this computer; the only code that sends something out, its record and the connection check; how git is run |
| `cli/site/` | the library and the viewer: plain CSS and JS without a build |

- **Themes.** Every color of the pages is a variable in `cli/site/theme.css`; a theme is another set of values. The names begin with `--a-`, and `.sheet` starts from `all: initial` with values of its own, so no theme can reach a slide. `tests/cli-site-view.mjs` changes every variable and compares the slides pixel by pixel. New colors belong into `theme.css`.
- **Published slides are never drawn again.** `data/decks/<slug>.json` keeps their HTML, `r/<hash>/slide.css` their style. A new `mslides` only changes `ui/<hash>/` and the HTML around the slides, so changes of the viewer have to keep working with the `.sheet` of older versions.
- Tests: `tests/cli-site.mjs` (the command, privacy, damage, upload to a git folder on this computer), `tests/cli-draft.mjs` (drafts; `site-steps.mjs` stops a change before every single write, by a kill and by a full disk), `tests/cli-upload.mjs [part]` (kills, cut connections, two computers, sign-in; git folders and servers on this computer only), `tests/cli-site-view.mjs` (pages in a window: slides against `mslides render`, viewer, library, small screens). `SITE_VERBOSE=1` prints the difference of every slide.

**Shipping it (planned, not started).** `mslides` is to come with the app: whoever has MathSlides installed needs no Node.js, no Electron and no source code for it. See "Planned: `mslides` inside the app" in [`PROJECT_STATUS.md`](PROJECT_STATUS.md). `dist-cli` could also become an npm package (`"private": true` keeps it from being published), but that needs Node.js and fetches Electron (about 300 MB).

### The publishing window

`tests/publish-gui.mjs` (first publication, update, managing, taking down) and `tests/publish-trouble.mjs` (everything that can go wrong) use the real app in a hidden window. `tests/publish-app.mjs` gives them a data folder, a home folder, a bare repository and a web site of their own; `github.com` is a folder there, and nothing leaves the computer. `tests/window-size.mjs` measures the toolbar at the smallest size. `MATHSLIDES_TEST_OUTPUT=<folder>` keeps pictures of every state. `MATHSLIDES_APP=<program of a packaged app>` runs `publish-trouble` and `window-size` with that app. `tests/packaged/real-github.mjs` does the same with the real GitHub: by hand, before a release, with a repository made for it.

## CI

| When | What runs |
|---|---|
| Push to a branch | [`quick.yml`](../.github/workflows/quick.yml) on Linux: both type checks, build, the rules of CI, the tests without Electron. It never opens the app |
| Before a merge | the full tests, by hand: `gh workflow run release.yml --ref <branch>`. `-f package=true` also builds and verifies the DMG and runs `tests/packaged/` on it; `-f trial=true` also builds "MathSlides Trial" (`scripts/trial-build.mjs`): the same app with another name, identifier, data folder and file ending, to try a first start beside the installed app |
| Push to `main` | the full tests; not repeated if exactly this commit has passed them (so a fast-forward merge of a tested branch is not tested again) |
| Version tag | always the full tests and the package |
| Only documents changed | nothing. Only the files listed under `paths` count as documents. `docs/ai/` does not: tests and `dist-cli` read it |

- **The full tests** are `npm test` on three Macs. The `test` script in `package.json` stays the only list; `scripts/ci-tests.mjs` divides it, and the job **Full tests** fails unless every test ran exactly once, on this commit, and passed. A new test only has to be added to `npm test`. A test file that is missing there fails the run.
- **Nothing is tried again automatically.** A failure is a failure: find the reason. Only a part that got no machine from GitHub (cancelled with 0 steps) may be started again with `gh run rerun <id> --failed`.
- **What counts as passed before** (`scripts/ci-reuse.mjs`): the same SHA, this workflow and repository, the job "Full tests" green in a first attempt, not older than 7 days. Any doubt runs the tests. A commit on top, even of documents, is another SHA.
- `npm test` on one computer works as before.
- **Cost** (documentation of GitHub, read 2027-01-01): standard runners, `macos-latest` too, are [free and unlimited for public repositories](https://docs.github.com/en/actions/reference/runners/github-hosted-runners); larger runners are not. At most [5 macOS jobs](https://docs.github.com/en/actions/reference/limits) run at once on the plans Free, Pro and Team. In a private repository each job would be rounded up to whole minutes, macOS at [$0.062 a minute](https://docs.github.com/en/billing/reference/actions-runner-pricing).
- **Three Macs for now.** After about ten ordinary runs, compare waiting time, total time and machine time, and choose one, two or three. No runs only for measuring.

## Releases (maintainers)

Pushing a version tag builds the DMG on GitHub Actions ([`release.yml`](../.github/workflows/release.yml)) and attaches it to a **draft** GitHub Release; nothing is published automatically.

1. Set `version` in `package.json` (and the lockfile), commit, and push to `main`.
2. Tag and push: `git tag -a v1.1.0 -m "MathSlides v1.1.0" && git push origin v1.1.0`. A suffix such as `v1.1.0-rc.1` creates a prerelease draft.
3. The workflow checks that the tag matches `package.json`, runs typecheck, tests and build, and packages the DMG with an explicit ad-hoc signature (`mac.identity: "-"` in `package.json`; no Apple credentials). [`scripts/verify-macos-release.sh`](../scripts/verify-macos-release.sh) then checks the DMG layout, the bundle metadata, a strictly valid code signature, the Gatekeeper assessment of a quarantined copy and a launch smoke test. It generates `SHA256SUMS`, uploads both files to a draft, and re-downloads them to confirm they match. It fails rather than touch an existing release.
4. Before publishing, try the draft on a fresh macOS user account or VM, downloading the DMG in Safari, and walk through the [install steps](../README.md#installation). You can also run the same checks locally: `scripts/verify-macos-release.sh release/MathSlides-<version>-arm64.dmg <version> release/SHA256SUMS`. Then publish the release manually on GitHub.

### Dry run (no tag, no release)

To run the same build and checks without creating a tag or a GitHub Release:

Open **Actions → Release → Run workflow**, choose a branch, and tick **Also build and verify the DMG**, or untick **Run the full tests** for only the package. From a terminal: `gh workflow run release.yml --ref <branch> -f package=true`, or `-f run_tests=false`.

A dry run uses the same test and `package` jobs as a release, so it builds the same DMG and runs the same `scripts/verify-macos-release.sh`. It only has read access: the separate `release` job, which alone can create a draft release, runs only when a version tag is pushed (never for a manual run, even one started on a tag). The verified DMG and `SHA256SUMS` are kept for 14 days as an **artifact** on the workflow run page so you can download and try exactly that build.

## Project status

- **Platform:** macOS on Apple Silicon is the primary, tested platform. A Windows installer configuration exists but has **not** been validated on a real Windows machine.
- **Distribution:** ad-hoc signed (not Developer-ID signed), un-notarized Apple Silicon DMGs via [GitHub Releases](https://github.com/Kimtona/math-slides/releases), updated manually; the first launch needs a one-time Open Anyway approval. Developer ID signing, notarization and automatic updates are not implemented.
- **Development stage:** in active use for real presentations. Fixes come from that day-to-day use. Planned work is tracked in [`PROJECT_STATUS.md`](PROJECT_STATUS.md) and [`V2_PLAN.md`](V2_PLAN.md).

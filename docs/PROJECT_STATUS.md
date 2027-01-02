# MathSlides Project Status

**2027-01-02: 1.6.0 is published (tag `v1.6.0` = `a35b07b`) and installed. No development is under way.** Release, backups, known limits: `HANDOFF.md`. What may come next: "Planned after 1.6.0" below.

## Planned after 1.6.0

Nothing here is started. Design and implementation of each item need the approval of the user.

- **Archive Manager** (asked for by the user on 2027-01-01, not designed): one place that shows everything that is published, without opening the files of the decks. From there a deck can be taken down, and its metadata (such as title, category, date, event, tags, abstract) changed. It comes in addition: taking down from the export menu of an open deck stays as it is.
- **A choice of themes for the Slide Archive.** The colors are variables in `cli/site/theme.css` already. A theme changes the pages around the slides, never the slides.
- **Personalization (V2)**: preferences, favorites, templates. The plan is `docs/V2_PLAN.md`, written for 1.0.0. Since then `config.txt`, the Settings popover, layouts and `DeckTheme` were added, so compare it with the present structure first.
- PDF for visitors of the archive, once cropped parts are really removed from it.
- Smaller candidates: "Further work candidates" below. After about ten ordinary runs of the full CI: compare one, two and three Macs.

## AI interface (since 1.6.0)

`.mslides` JSON stays the only source of truth. AI assistants edit it through `cli/mslides.mjs`, never by hand; Markdown is only the way to write a text into an operation. The app has no AI, no API key and no Markdown editor, on purpose. Structure and commands: `docs/DEVELOPMENT.md`; public documents: `docs/ai/`.

- **Untouched means identical.** `cli/lib/merge.mjs` compares the deck before and after the operations *as the app opened it* and keeps the JSON of the file for everything that is equal, so what the app fills in on opening never leaks into slides nobody edited. The engine refuses an edit that would change a slide no operation names.
- **Conflicts.** Each slide has a `base` (hash of its JSON); `apply` needs it for every slide it changes. The file is compared with the bytes that were read again right before the new file takes its place (`saveDeck` in `cli/lib/files.mjs`): temp file, fsync, backup, compare, rename.
- **A deck that is open in the app.** The app notices the change since 1.6.0 ("Changes from outside" below). 1.5.0 does not: saving there overwrites the edit. `apply` therefore still writes a copy unless told otherwise.
- Table cells hold no equations, lists or code (the cell editor would drop them), so `mslides` refuses them.

### Open points from the last independent trial (2026-12-31)

A new session that knew nothing of the project made and edited decks with the committed `cli/` and `docs/ai/`. It succeeded; these are left as they were, so that what was tried is what was committed. After a change here, try again.

- `FORMAT_SPEC.md` says the commands work offline; the first drawing fetches Electron.
- `new` and `apply` save a deck with findings such as `overflow` and exit with 0; only `validate` exits with 2. Not documented clearly.
- Lines in `array` equations (`\hline`, `|`) are not drawn, in the app 1.5.0 as well, and there is no warning. Tall brackets look rough.
- `dense` counts table cells and LaTeX code as words.
- `show` with one unknown slide gives none of the others. "Look at the slides: mslides render" leaves out the file. The documents name each other by file name, not as `mslides docs …`. Where the conclusion of `compare` stands is not documented.

### Slide Archive (phase 2; merged into `main` and first deployed on 2026-12-31)

- Decided: static pages in a **separate GitHub organisation** (an origin apart from Mini Calendar); no login, no server, no Supabase; HTML for reading, WebP only for small pictures; PDF not offered; event and abstract optional; English interface; the look of the approved draft.
- The renderer was not split from the app: `cli/engine` publishes what the app itself draws. `src/` and `electron/` are unchanged.
- Local and public are separate commands. Only the owner decides which deck is published and when anything is sent.
- Online: https://jeongyeon-slides.github.io (organisation `jeongyeon-slides`, repository `jeongyeon-slides.github.io`), with the six example decks. Publishing a real deck needs the owner's approval, each deck by itself.

Known limits:

- **Pictures are not read.** Names, faces and addresses in a screenshot are found only by looking at the preview. The rules for text find patterns (paths, keys, e-mail, phone, student number), not meaning.
- Not tried on a real iPhone or iPad: swipe, pinch, turning the phone, full screen. Checked instead: Chromium at five screen sizes, and WebKit on the Mac at two. Where the browser has no full screen the button is not shown.
- Not tried: the browser's own search (`⌘F`) reaching the slides that are not shown in Present. The search of the page is tested.
- The automated tests upload to a git folder on the same computer. With GitHub, publish, update and unpublish were checked by hand once (2026-12-31); the pages followed after 30 to 50 seconds.
- After an unpublish the files are gone from the site and the branch, but GitHub still serves them to anyone who knows the id of the old commit. Never upload what must not become public.
- Pictures are compressed again (at most twice their size on the slide, WebP). In the real decks up to 1.3% of the pixels of a slide differ visibly in a close comparison with the app; slides without photos are the same.
- PDF is not offered: the PDF of the app still contains the whole of a cropped picture.
- The search finds words of equations only as they are written in LaTeX (`softmax`, `alpha`).
- `kill -9` during a command leaves its temporary folder (`mslides-*` in the temp dir), which can hold parts of the deck. Ctrl+C cleans up.

### App Integration (phase 3; released with 1.6.0)

The design was agreed on 2026-12-31. Each step needs the owner's approval: 3-0 packaging trial (done, see below), 3-1 changes from outside and save conflicts (done, in `main` since 2027-01-01; see "Changes from outside" below), 3-2 the command inside the app (done, in `main` since 2027-01-01; see "The command inside the app"), 3-3 additions to the command (done, in `main` since 2027-01-01; see "Drafts and uploads"), 3-4 the interface (done, in `main` since 2027-01-01; see "The publishing window"), 3-5 validation (done on 2027-01-01, see below). Published as 1.6.0 on 2027-01-02.

Agreed: the app runs the packaged `mslides --json` as a process of its own and has no publishing code of its own; sign-in is the git of the computer, the app keeps no token; a new archive goes to `~/MathSlides Archive`; Apple Silicon Macs only; publishing lives in the export menu, the toolbar gets no new button; nothing about publishing is written into `.mslides`.

**Layout of the bundle (result of 3-0).** The engine is an app of its own inside of the app, with its own identifier:

```
MathSlides.app/Contents
  MacOS/MathSlides                     the editor, unchanged
  Frameworks/*.framework               links to the ones below (they stay inside the bundle)
  Frameworks/MathSlides Helper*.app    unchanged
  Helpers/MathSlides Engine.app        com.mathslides.app.engine, LSUIElement, no document types
    Contents/MacOS/MathSlides Engine   runs the command (ELECTRON_RUN_AS_NODE) and the hidden engine window
    Contents/Frameworks/               Electron itself and helpers of its own
    Contents/Resources/mslides         dist-cli
```

Why not simpler: when the engine runs from the program of the editor, macOS takes it for MathSlides. With the editor closed, a double-clicked file went to the engine and was lost. Handing the file on still lost 1 of 18 (the engine was just ending); the activation policy `prohibited` changed nothing; the Helper program of Electron 44 refuses to start alone; a copy of the program in `Helpers/` or `Frameworks/` cannot find its helpers from inside the sandbox; an engine app that links to frameworks outside of itself has an invalid signature.

**The command inside the app (3-2).** `build/afterPack.cjs` makes this layout from `dist-cli` before electron-builder signs. `Contents/Resources/bin/mslides` is a small shell script that starts the program of the engine as Node.js with `mslides.mjs`; it follows links to itself, so the app may be anywhere. Run by Electron, `cli/lib/engine.mjs` uses the same program for the hidden window and never fetches anything. `MSLIDES_ELECTRON`, `NODE_OPTIONS` of a developer do not reach it, and `ELECTRON_RUN_AS_NODE` is not handed on. An engine app that is opened without a job ends at once.

**Verified** with packaged builds (`tests/packaged/`, in the package job of CI): 34 calls give the same answers, exit codes and decks as the source, the pictures are alike (Chromium itself draws about 3 % of the overviews a little unevenly, as often from the source as from the app: at most 0.013 % of the values); all tests of the command without Node.js in the PATH; all parts of `file-conflicts` between the packaged app and its command; every connection to other computers refused, and none is attempted; spaces and other letters in the path, links, a moved app, a write-protected one, the read-only DMG; engine or editor killed; 1.5.0 → new → 1.5.0 → new on one profile; a changed byte in the script, the command or the engine breaks the signature. Compared with 1.5.0: DMG 132 → 137 MB, installed 295 → 304 MB, start 0.54 → 0.57 s.

**Tried on the installed app** (2027-01-01, trial build of `a1d8680`, the real dialogs of macOS operated from outside): a locked file refuses ⌘S, "save again" and choosing the same file in the save dialog with Replace, and stays byte for byte the same; another name works meanwhile; after the lock is gone the save works. An edit by the embedded command is announced; with own edits both ⌘S and choosing the same file in the dialog lead to the choice; overwriting leaves a backup, loading keeps the own work in the ∑ menu.

**First start of a downloaded copy.** On a CI machine (macOS 26.7, Gatekeeper on) a quarantined, unapproved copy shows the ordinary "Not Opened: Apple could not verify" of an app that is not notarized, and never "damaged"; every file inside carries the quarantine. The command inside ran there although nobody had approved the app. CI machines may be more lenient than the Mac of a user, so this proves nothing for them. **On the Mac of the owner** (2027-01-01, macOS 26.6, two trial builds downloaded with Chrome): after the app was opened and approved once in System Settings (Privacy & Security, Open Anyway), the app and the command inside work, started from the Terminal and without Node.js; the one approval covers the Engine app. Started *before* the approval, the command brings up the warning of macOS, waits, and ends with exit code 137 (killed); after the approval the same copy works. So the app has to be opened and approved by hand once per installed version. Quarantine is never removed and no setting is changed to get around this. While the engine worked, 24 of 24 files opened from the Finder reached the editor, 6 of them with the editor closed.

**Drafts and uploads (3-3).** What the command answers is in `docs/ai/PUBLISHING.md`. How it is built:
- `<archive>/.mslides/` (mode 0700, with a `.gitignore` of its own) has the drafts and `upload.json`. An upload takes only files from the list of the archive, which must also match the known names of public files and be ordinary files; the git tree is made from that list and checked before and after.
- A draft is a complete next state of the archive (`public/` and `data/`). Confirming it swaps exactly those files in, after comparing the archive, the deck file and every file of the draft with what they were.
- An entry of the archive keeps a hash of the visible content of its deck (`content`). Entries from before have none: then the slides are drawn and compared, and a difference is `unknown`, not `changed`.
- The branch online has one commit without a history, so that the branch does not lead to anything taken down. That is no guarantee of deletion: GitHub can still show a replaced commit to someone who knows its number, and copies elsewhere stay (see `docs/ai/PUBLISHING.md`). Each upload therefore replaces the last commit, on the server and only if it is still the one that `upload.json` names (`--force-with-lease=<ref>:<commit>`). Without a record, only identical content is accepted. There is no way around it in the command.
- A try is written down before it is sent. After a failure, and at the next `site status` or `site push`, the branch decides which try arrived.
- Archives need no conversion. An older `mslides` can go on with the same folder; it knows nothing of the record, so after it has uploaded *and* changed the archive again, the new one stops with `online-changed`.
- **Verified** (2027-01-01, `7c06563`, full CI with package at the first attempt; git folders and servers on one computer only): a draft and its confirmation stopped before every single write, by a kill and by a full disk (268 cases), always left the old archive or the new one; uploads killed before, while and after they arrive are judged rightly and never sent twice; of two folders that upload alternately or at the same moment, one is sent and the other stops; cut connection, no answer, refused sign-in and missing rights name the cause and keep the archive; no token in any answer, draft, record or git object; a copy of the real archive (6 decks) opens without conversion and can be used in turn by the `mslides` from before; the command inside the packaged app passes the same tests without Node.js.
- **Not verified:** locks between computers that share one folder through a sync service; loss of power (only killed processes were tried); the real GitHub (at that time; since then see 3-5 below).
- **Limits:** the right to write can be checked without an upload only on GitHub, rules of the branch nowhere (`unconfirmed`). Decks published by another version of `mslides` can be `unknown` instead of `changed` until they are published again.

### The publishing window (3-4)

Export menu → `웹에 게시…`. `electron/publish.cjs` (main process), `src/store/publish.ts` (what the page knows), `src/ui/Publish*.tsx` (window and dialogs).

- **The page cannot run commands.** It asks for one of a few fixed actions; the main process checks every value, makes the arguments itself and starts the `mslides` of the app. The page never gives a path: a folder is chosen in the dialog of macOS.
- **Seen = confirmed = sent.** The preview is the draft itself, shown over `mslides-preview://` (read only, no network port). Confirming takes its version and the deck as it is at that moment; if anything visible is different, a new preview is made and nothing is published.
- **Before something is connected** the archive is a temporary one. Connecting is tried with it first; only when that works does it move to `~/MathSlides Archive`. An existing archive can be chosen instead.
- **One publication at a time, in the main process.** It goes on when the window is closed, and editing goes on meanwhile. Quitting the app does not stop an upload; the next start looks up how it ended.
- **Kept:** `publish.json` in the data folder (archive folder, upload under way, last failure). Nothing about publishing is in the `.mslides` file. Copies of the deck are in a private temporary folder until the app quits.
- Findings are allowed one by one. What was allowed for the published version stays allowed for the same text on the same slide.
- Only in the app for macOS: the app for Windows has no `mslides`, and its menu shows nothing of this.

**Smallest window** (`electron/windowSize.cjs`): 1120 × 640, before 900 × 600. Measured with short and long titles and file names, the toolbar is whole from 1080 px; below that its names wrap. `tests/window-size.mjs` measures it again and fails when less than 12 px are left. The window is never larger than the screen. At the largest text size of a 13-inch MacBook Air (1024 px wide) it therefore takes the whole width, and two names in the toolbar still wrap there. This is a known limit, accepted on 2027-01-01: the smallest size stays as it is.

**Verified** (2027-01-01, `9753b63`, full CI with package: 59 tests, then `publish-trouble` and `window-size` again with the packaged app; git folders, a git that fails on demand and a web site on one computer only): first publication, update with its list of changed slides, confirmed only on this Mac, several decks that go online together, managing, taking down; offline, not signed in, refused, cut off while uploading, app closed while uploading, something else online, a copy of a published deck, taking down without internet; the smallest window with short and long titles. The owner tried the window in a trial app and approved it. The first full CI (`3842b8f`) failed: two tests used `dist/`, which CI does not have. They use the page from the source now.

**Limits.**
- The app has no sign-in of its own. Without one for git on the Mac, the user has to do it once in the Terminal (`gh auth login`).
- Decks that were published before 3-3 have no record of their content. Until they are published again, the menu can say less about them (`unknown`).
- The toolbar at the largest text size of macOS, see above.
- macOS on Apple Silicon only. Lowest version: 13 (`LSMinimumSystemVersion`, which the packaging check compares). Really tested: 26.6.2 (the owner's Mac) and 26.7.3 (CI). Nothing was ever started on 13 to 15.

**Tried with the real GitHub (3-5, 2027-01-01).** A public repository made for it (`jeongyeon-slides/publish-check`), example decks only, the window in real time (`tests/packaged/real-github.mjs`; the git of the Mac, with the PATH of an app from the Finder). The real site was only read.
1. Sign-in: the login that macOS keeps for git is enough, without a Terminal. Not signed in, and a repository that takes nothing: `no-access`, before and during an upload; `site check` says the same beforehand.
2. Upload: first one, update, taking down; online is byte for byte what the preview showed. A protected branch: `server-refused`. A second copy of the archive that is behind: refused. After each failure "try again" works, and nothing online had changed.
3. GitHub Pages: uploads take 4 to 6 s, the web site shows them 20 to 60 s later, a deck that was taken down answers 404 after about 20 s. **Pages turns itself on only for `<owner>.github.io`.** For another name the window and the guide say where to do it. Tried again with an empty repository and the final wording: the note is there right after connecting; with Pages left off, the window says what to do about 3 minutes after the upload, and goes on by itself once Pages is on (online 28 s later).
4. After taking down, the page can still be read from the replaced commit by its number (also from raw.githubusercontent.com). The guide says so.
5. An archive from before there were records (a copy of the real one, 6 decks): recognised when it is chosen; after updating one deck, only its files, the library and the search differ; the other five stay, also after taking the one down.

**Found and corrected in 3-5.** An archive without `upload.json`, like the real one, was refused (`online-unknown`) when it was changed before anybody had asked what is online. The version before the first change is now kept in `.mslides/before.json`; only if exactly that is online, file by file, is it taken for ours. A copy that is behind is still refused.

**An AI without memory or source code (3-5).** One new session of Claude Code got only the path of the command inside the packaged app. It made a deck of 8 slides in Korean (pictures, table with computed numbers, formula, links, notes), looked at it and improved it; in a copy of another deck it changed the title slide and added one, and the other 10 slides stayed identical. 58 tool calls, none into program files or other folders. The deck was then opened in the packaged app, edited by hand, saved, and published to the test repository; online is what the preview showed. What the session found wrong in the documents (`align` of tables, ids after `new --force`, the title, one warning) is corrected.

**1.5.0 and the new version (3-5).** Copies of the owner's data folder (as it is now, and the backup of 2026-12-29) opened by 1.5.0, new, 1.5.0, new: the open deck, recovery list, pictures, settings, `config.txt` and the known files are the same each time. 22 different decks (334 slides), copies, opened and saved by both: same content, same files. 91 pictures of slides differ by traces; 1.5.0 compared with itself has 88 of the same size, so that is Chromium.

**Rules for publishing.**
- What was previewed is what is sent. The draft is made from one snapshot of the document and has a version; only that version can be confirmed. If the document changes afterwards (in the app or by an AI), the window says so and offers a new preview; it never sends something that was not shown.
- Publishing never runs in the process of the editor, and the editor never waits for it.
- A journal in the archive says how far a publication got. After a crash or a failed upload the archive is compared with the branch online before anything else happens: the same → finished; still the old one → offer to send again; something else → stop and ask. Nothing is overwritten by guessing.

## Version 1.5.0

Everything of 1.4.0 (tagged, never published: see `CHANGELOG.md`) plus title slides with four texts, links to slides and on pictures, color opacity. `HANDOFF.md` has the state of the release and the known limits.

Focus rule: a field that opens over a text takes the focus at once (layout effect or `view.focus()`), never in `requestAnimationFrame` and not with TipTap's `commands.focus(position)`, which focuses again a frame later. Otherwise keys typed on a busy computer land in the wrong place. Tests delay the frames: `tests/math-leaf-drag.mjs`, `tests/links.mjs`, `tests/links-build.mjs`.

## Version 1.4.0 (not published)

The scope is final: auto layout, one fixed design, text size settings, marks that follow their target (see "Auto Layout and Design System" below). No features or design changes are to be added to it. What follows up to "Desktop document lifecycle" was written for v1 and still describes the parts it names.

## v1 checkpoint

`c9a50d3 "Keep current slide valid after reconciliation"` — the MathSlides **v1 candidate** (code checkpoint; the later `Update project status for v1` commit only changes this document; check `git log`).

Since the previously documented checkpoint (`7871abf "Move math palette button to the left of the equation footer"`) the commits are:

- `68190fb` Make slash command menu scrollable
- `66f4b3e` Use compact author format for References
- `ba8955e` Generalize References slide handling
- `d814b23` Split overflowing References across slides
- `101542d` Fix Math Palette filename collision on macOS
- `c9a50d3` Keep current slide valid after reconciliation

The persistence/lifecycle architecture below is unchanged since `3e74a25 "Redesign autosave recovery"`, whose recovery UX was manually tested in the installed macOS app (launch; no "Previous Presentations" list in the ∑ menu; unsaved edit + New Presentation creates recovery state; "직전 작업 복구" restores the displaced presentation with the edit preserved).

### Validation status of the v1 candidate

- **macOS (real MacBook):** testing there found the Math Palette filename collision (fixed, `101542d`). After the fix `npm run app` builds and launches; the editor starts fast and feels responsive; References split correctly into `References` / `References (cont.)`, stay within the slide bounds, and collapse again when citations are removed.
- **Current-slide invariant fix (`c9a50d3`):** `npm run typecheck`, `npm run build` and `node tests/current-slide.mjs` passed.
- **References work (`66f4b3e`–`d814b23`):** its focused Stage 1/2/3 checks (in `tests/rich-text.mjs`) and typecheck/build passed during development.
- **Full Electron GUI suite (`tests/rich-text.mjs`): NOT confirmed complete on the final tree.** It was not repeatedly rerun on the busy shared Ubuntu machine because of observed environmental/timing flakiness; the failures seen were unrelated to the features above. Do not claim a full green run until it has actually been observed (e.g. under Xvfb on an idle machine).
- The packaged-app (`dist:mac`) build was not redone for this candidate; `/Applications/MathSlides.app` was not replaced.

## Current product state

MathSlides is an Electron desktop app (React + TipTap + MathJax SVG) for academic slide decks, with a WYSIWYG semantic editor, an editable `.mslides` document format, PDF export, editable PPTX export, presentation mode, thumbnails, autosave, undo/redo and slash commands (`/math`, `/code`, `/callout`, `/block`, `/todo`, `/image`, ...).

Implemented editor features: Code Block, Callout, Academic Blocks, Todo, optional caption on every element (`ElementBase.caption`; text, shape, line, emoji, image, table — not role-managed text; plain text below the element, 6px gap, 14px or the element's `captionSize` (16px in new decks), a line's caption sits below its bounding box, centered, min 120px wide; shared `CaptionButton` / `CaptionInput`, placement in `src/model/caption.ts`), editable text inside shapes, alignment guides (incl. Shift preview), presentation-wide Theme Color, Title Slide insertion, TOC slide, Thank You slide, PowerPoint-style color controls where appropriate, presentation font selection. Shapes: Rectangle, Rounded Rectangle, Ellipse, Line/Arrow and an adjustable Block Arrow (`두꺼운 화살표`: `ShapeElement.shape: 'blockArrow'` with optional `shaft`/`head` ratios; geometry in `src/model/blockArrow.ts`, two canvas adjustment handles, exported to PPTX as a freeform). Text boxes (incl. equation/code content) and images have a box background (full shared palette, 없음) and an optional instance border (`borderColor?`, one 2px solid line, drawn as an outline centered on the bounds; native rectangle in PPTX). Shapes keep their own stroke. Callout icons: the quick row plus a `⋯` button that opens a full searchable emoji picker (`src/editor/EmojiPicker.tsx`, data from `emojibase-data` en/compact, lazy-loaded chunk, standard Unicode groups); the picked Unicode string goes through the same `icon` attribute and history step as the quick icons — no schema change. Equation editing: the popover keeps direct LaTeX typing as the primary workflow and has an optional, hidden-by-default `Ω` button at the left of its footer (before the hint text; `Done ↵` stays alone on the right) that opens the compact Math Palette (`src/editor/MathPalette.tsx`, data + pure insertion logic `applyMathItem` in `src/editor/mathPaletteItems.ts` — named so it never differs from `MathPalette.tsx` only by case, which broke macOS builds, wired in `MathPopover.tsx`). Categories 자주 사용 / 그리스 / 연산 / 스타일 / 구조; cells show the symbol rendered through the existing `renderTex` MathJax path (LaTeX only as hover hint). Insertion is cursor-aware and keeps focus in the textarea: symbols replace the selection / insert at the caret (a bare control word gets a trailing space only if it would fuse with a following letter or ends the text); wrapper templates (`\mathbf{}`, `\mathbb{}`, `\mathcal{}`, `\hat{}`, `\bar{}`, `\text{}`, `\boxed{}`, `\sqrt{}`, norm, fraction) wrap a selection, otherwise put the caret inside the first braces (fraction with a selection: selection becomes the numerator, caret in the denominator); sum/integral/cases/matrix replace the selection and place the caret in the first slot. Escape or an outside click inside the popover closes only the palette; Enter/Shift+Enter/Escape on the equation behave as before. No schema change. Not implemented: `\` command autocomplete, search, history, custom palettes.

**Hyperlinks on text** (`src/editor/linkMark.ts`, `LinkPopover.tsx`, `linkEdit.ts`, pure helpers in `src/model/linkUrl.ts`): user-created links are a separate `userLink` mark (`href`, http/https only) so the generated `link` mark (References, TOC) keeps its plain look and stored shape; the two exclude each other. Typed URLs (`https://`, `http://`, `www.`) become links on Space/Enter (trailing punctuation and unbalanced `)` excluded, Hangul glued to a URL is never linked, nothing inside code or existing links); the link is its own undo step, so the first Cmd+Z removes only the link. A pasted bare URL links the selection or inserts linked text. Cmd/Ctrl+K (or the 🔗 toolbar button) opens the link field to add, edit or remove a link on the selection, the link under the caret or the selected picture (`ImageElement.link`); the display text is never changed. The target is a web address or a slide, stored like the generated TOC links as `#slide-<slide id>` (`src/model/slideLink.ts`), so it follows the slide when slides are moved; a link to a deleted slide is drawn and exported as plain content and comes back with undo. Links are blue + underlined (an explicit per-range text color wins); in the editor every link (text, picture, TOC, reference, footer citation) opens with Cmd/Ctrl+click only and a plain click selects or edits; in the presenter a plain click opens it. Never compare `constructor.name`: the build shortens class names, which kept the field from opening in packaged apps up to 1.4.0. PPTX export reuses the `<a href>` → hyperlink-run path (the run is underlined). Not implemented: links on whole text boxes, shapes, equations and code, mailto/other schemes. Tests: `tests/link-url.mjs` (headless), `tests/hyperlinks.mjs`, `tests/links.mjs` (slides, pictures, click rule, PDF, PPTX), `tests/links-build.mjs` (the production build). The underline is blue like the link; text with a color of its own draws it instead, in that color and opacity (`styles.css`), as PowerPoint does.

**Quick Draw** (`⌥ + Shift` + drag, `src/model/quickDraw.ts`, handler in `src/canvas/Canvas.tsx`): a capture-phase pointer handler on the canvas viewport starts it only when both modifiers are down at pointer-down and nothing is being edited (text, table cell, crop, caption/footer inputs), so it works over any element without selecting or moving it. The preview is local state (no store write); release creates one ordinary Rectangle `ShapeElement` (`#FF0000`, 2px, no fill, radius 0) via `addElements` (one undo step); Esc / pointercancel / blur cancel without history; boxes under 6px are ignored. Plain `⌥` drag (snap off) is unchanged. Test: `tests/quick-draw-model.mjs`.

**Opacity of colors** (`src/model/colors.ts`, `OpacityRow` in `TextColorPalette.tsx`, `setTextOpacity` in `textFormat.ts`): a color stays one string, `#RRGGBB` = opaque (everything saved before), `#RRGGBBAA` = translucent; use `parseColor` / `opacityOf` / `withOpacity` / `opaque`, `parseHex` still accepts opaque colors only. Text, highlight, box fill, shape fill and borders have it; slide background, theme color, table cells/lines and line elements do not. One drag is one undo step, in the editor's own history too. PPTX uses native alpha (`ink`); for highlights pptxgenjs has no option, so `fixXml` writes it from a marker in the run's `lang`. Together with links and title slides: `tests/opacity-links.mjs`.

**Slash menu** (`src/editor/SlashMenu.tsx`): the command list scrolls (max height 340 px, never taller than the room on its side of the caret) and flips above the caret when there is little room below; ArrowUp/Down keep the active command in view (only keyboard moves scroll the list, hover does not).

**References** are generated, system-managed slides (`kind: 'references'`) built from slide citations by `reconcileStructure` (`src/model/structure.ts`). Entry text is derived from the structured citation metadata (`displayCitation` in `src/citations/format.ts`) in a compact form: 1 author `Vaswani, A. (2017)`, 2 authors `Vaswani, A., & Shazeer, N. (2017)`, 3+ `Vaswani, A. et al. (2017)`, then `Title. arXiv:ID.`; a stored `fullCitation` is only a fallback when metadata is missing. Entries are alphabetical and deduplicated by citation id. **Pagination:** an overflowing bibliography is split greedily across consecutive slides titled `References` and `References (cont.)`, using a deterministic text-only height estimate (`src/model/referencesLayout.ts`: no DOM/font measurement, deliberately slightly pessimistic; never produces empty pages; tune constants there). Page n has the deterministic id `references` (n=1) or `references-n`; an older single References slide with any id stands in for page 1. When pages shrink, a generated slide holding only managed text is removed, but one that also has user-added content survives with its list emptied (and is reused if pages grow again); the slide is deleted automatically only when its citations go, and `deleteSlide` refuses to delete a References slide that still holds references. New slides are inserted before the trailing References / Thank You slides. References are ordinary slides with ordinary text elements (roles `references-title` / `references-list`), so editor, thumbnails, presentation mode, PDF and PPTX share one model and render path — no References-specific renderer or exporter.

**Store invariant:** after any `commit` / `live` mutation (including structure reconciliation) `currentSlideId` refers to an existing slide (`keepCurrentValid` in `src/store/store.ts`). If the current slide survives it is left untouched; if it was removed (e.g. a `references-3` page collapses) the slide now at its old index (clamped) becomes current and the selection is cleared — the same rule as undo/redo/`deleteSlide`. Undo/redo use the same `validCurrent` helper via `fixup`.

See `README.md` for usage; source layout: `src/{canvas,editor,export,model,render,store,ui}`, `electron/`, tests in `tests/` (`rich-text.mjs` Electron GUI suite; `current-slide.mjs` headless store test).

## Desktop document lifecycle

**Explicit documents.** `.mslides` files are user-managed: Open, Save, Save As, Finder, double-click. Autosave never overwrites them; Save / Cmd+S writes the file; Save As creates an independent logical document with a new `Deck.id`.

**Startup.** Reopening MathSlides restores the working state from internal autosave. A restart alone creates no new presentation and no recovery entry.

**Finder integration (macOS).**
- extension `.mslides`, UTI `com.mathslides.presentation`, conforming to `public.data` (NOT `public.json`)
- double-click opens in MathSlides; an already-running instance receives open-file requests
- the opened file becomes the current file association; later Save writes to it

The `public.data` relationship is important. Do NOT change it back to `public.json`: that made macOS Quick Look / Finder show raw JSON text thumbnails.

## Document icon

Complete and verified in Finder: landscape ~16:9 light blue-gray card, centered blue (`#2F6FEB`) MathSlides ∑, no text, no folded corner. Generated by `build/icons/make-doc-icon.cjs` (master PNG + `.icns` + `.ico`). Some existing files may show an older cached icon until Finder refreshes them. Do not touch the UTI/document-type setup to work around Finder's per-file icon cache.

## Persistence / recovery architecture

All in IndexedDB (idb-keyval), implemented in `src/store/persistence.ts`.

- **`deck:v1`** — current working-presentation autosave. Updated by a 500 ms debounce while editing, on `pagehide`, and around lifecycle transitions. Restored at startup with the same `Deck.id`. Never overwrites explicit `.mslides`.
- **`recovery:v1`** — bounded displaced-work recovery. When New Presentation / Open / Finder-open replaces meaningful (non-pristine) work, that deck is first stored here: max 3 entries, newest first, one per `Deck.id`. The ∑ menu shows only `직전 작업 복구` while entries exist; it swaps the newest entry with the current work (both decks sit in the stack until the swap completes, so a crash cannot lose either). This is deliberately NOT a history browser.
- **`file:v1`** — current explicit `.mslides` association (file handle or native path + `Deck.id`), and `known`: the hash, date and size of the version of the file the presentation is based on, and hashes of the presentation at that moment. Holds no presentation content. 1.5.0 ignores `known`.
- **`archive:v1`** — LEGACY ONLY. The old unbounded "Previous Presentations" storage. No longer written, shown, or used for recovery, and intentionally NOT deleted. Entries may be the only copy of work never saved as `.mslides`. Do not casually delete, clear, migrate or garbage-collect it; any cleanup needs a separate explicitly approved migration (a safe design: export meaningful entries to `.mslides` first). Assets referenced only by legacy archive entries are protected from asset GC while it is retained — keep it that way.

### Changes from outside

`src/store/fileWatch.ts` (rules), `src/store/fileDisk.ts` (reading and writing), `src/ui/FileConflict.tsx`, `native-stat`/`native-read`/`native-write` in `electron/main.cjs`.

- The date and size of the file are looked at every 2 s while the window is visible, on return to the window and after a start. The content is read only when they differ, and always compared right before a save.
- Only the file changed → notice with 불러오기, which is one undo step. Both changed → nothing is written, the user chooses: save as another file, load the file (own work is kept, see below), overwrite (the old version goes to `<name>.backup-N.mslides`, or is kept in the app for files of the file dialog, whose folder is not known). No automatic merge.
- **Kept sides are never removed by the app** (agreed 2027-01-01): no limit of number or age, only the user deletes, after a warning. ∑ menu → 충돌 때 보관한 내용 열기 lists them with title, date and the space they take. Opening one leaves the copy in place; after a save as `.mslides` the list only says so. `src/store/keptWork.ts`, `src/ui/KeptWork.tsx`.
- They live in a database of their own (`mathslides-kept`) with their own pictures, by content: equal work and equal pictures are stored once, and deleting a copy cannot touch a picture of another presentation. `recovery:v1` keeps the policy of 1.5.0 (3 entries).
- If a copy cannot be written completely (full disk), nothing is loaded or overwritten and the choice stays open. While the disk is full Chromium may not open the database at all; it is readable again as soon as there is space.
- A missing or unreadable file is reported after 1 s, because programs may replace a file in steps. Saving then asks for a place; a deleted file is never created again silently.
- What the app changes by itself (measured heights, a box widened for its equation) is not the user's work: such code runs in `byItself`. Without that, looking at a deck would cause questions.
- Saves run one at a time. The app and `mslides` lock a file with the same module, `electron/fileLock.cjs` (`<file>.lock`, the rules are at its top; `tests/file-lock.mjs` tries every point at which another program can come in). Never write a second version of it: two that differed slightly let two programs save at once. Programs that do not know the lock are noticed by comparing the content right before the file is replaced; only a change in the instant between the two cannot be seen.
- The app has one window. A second MathSlides with the same file is treated like any other program.

**Verified** (2027-01-01, commit `3f569c4`): all 53 tests and the DMG in CI at the first attempt. The lock: 708 orders in which another program can come in, 30 processes of which 24 are killed, 2,125 saves of six programs, none lost. The app against three programs with the saving code of `mslides`: 41 conflicts, one kept copy each, no save lost. `tests/file-conflicts.mjs` eight times in a row on a CI machine. An exFAT disk, which has no links, was tried by hand.

**⌘S and ⌘⇧S work from every field.** `useShortcuts` takes them in the capture phase, before the field with the cursor: many fields stop their keys, and the text editor would strike the text through on ⌘⇧S. A new field needs nothing for this, except that text it only hands over when it is left has to be handed over by the save (as the number fields do). Test: "saving while typing" in `tests/file-conflicts.mjs`.

**One way to save.** In the app, 열기…, the first 저장 and 다른 이름으로 저장 use dialogs of the main process (`native-choose-open`, `native-choose-save`), which give the path and write nothing. Every `.mslides` is then written by `native-write`: lock, comparison, replacement as a whole. The caller has to say which version it replaces (`expected`: a sha, or null for a new file), otherwise it is refused. The dialogs of Chromium are used only in a browser: they hide the path, so nothing can be locked, and their save dialog empties the chosen file at once.
- Choosing the open file in the save dialog (also through a link or in other upper and lower case) is an ordinary save with the conflict window, not a new presentation.
- Another file that is there is replaced after the dialog has asked, but only the version that was there at that moment.
- Versions up to 1.5.0 remember files of 열기… without a path. Such a file asks for its place once, at the first save; what is known about its version is kept. The association that is stored now (a path) is one that 1.5.0 understands too.

**What it cannot do.**
- A program that does not know the lock and replaces the file between the last reading of the file and its replacement (milliseconds, longer for a very large file) is overwritten without notice. macOS offers Node no "replace only if unchanged".
- The lock is for programs on one computer. Two computers with one file in a synchronised or network folder do not see each other's processes; there only the comparison of the content protects.
- A lock is recognised as left behind when its process is gone. If macOS has given the number to another program meanwhile (after a restart, say), saving is refused although nobody saves. Nothing is lost; see below. On disks without links (exFAT) the same holds for a lock without a number.

**When saving is refused because of a lock.** `mslides` answers `locked` and names the lock file. The app waits two seconds and then says 아직 저장하지 못했습니다, with 다시 저장 and 다른 이름으로 저장…; nothing is written and the work stays. From the second time on it names the lock file. A save normally takes less than a second, and a lock left by a crash is normally removed by the next save.
1. Save again after a few seconds, or save under another name.
2. Quit every other MathSlides and `mslides` that may use the file.
3. If it is still refused, look beside the presentation for `<name>.mslides.lock` (or `….lock.lock`) and delete it. **Never delete it while another program may be saving, and never delete the `.mslides` itself.**
4. After a crash, `<name>.mslides.lock.<number>-<letters>` and `<name>.mslides.<number>-<letters>.tmp` may be left. They are of no use to anyone and can be deleted when no program is saving.

Abnormal-exit detection does not exist (no reliable signal in the current architecture); crashes restore silently from `deck:v1`, losing at most the last ~500 ms of edits.

User-visible: `.mslides` → Open / Save / Save As / Finder. Internal: `deck:v1`, `recovery:v1`, `file:v1`, and preserved legacy `archive:v1`. Users should not need to understand internal storage; recovery prevents data loss and is not a document manager.

## Important invariants

Preserve unless a task explicitly redesigns them.

- `.mslides` stays the document extension; UTI stays `com.mathslides.presentation`, conforming to `public.data`.
- Finder double-click opening keeps working.
- Save is explicit; autosave never overwrites `.mslides`; Save As makes an independent document.
- A version of the file that the app has not seen is never overwritten without a question, and the side that is not chosen is kept. Ordinary editing shows no question.
- Restart restores the current working state.
- New/Open/Finder-open never silently destroy meaningful displaced work.
- `recovery:v1` stays bounded; internal autosave history never reappears as a document list.
- Legacy `archive:v1` is not destructively removed without an explicit migration.
- Persistence tests use isolated temporary profiles and never touch the user's real data or existing `.mslides` files.
- Do not replace `/Applications/MathSlides.app` unless explicitly requested.
- Tracked file names must not differ only by case (macOS is case-insensitive); the same applies to import paths.
- `currentSlideId` always refers to an existing slide after any committed deck mutation (see Store invariant).
- Generated References slides keep deterministic ids and are not special-cased in rendering/export.

## Packaging / distribution state

Electron + electron-builder.

- macOS: `npm run app` builds and launches from source (validated on a real MacBook); packaged `.app` and `.dmg` build (`npm run dist:mac`, output in git-ignored `release/`), installable as `/Applications/MathSlides.app`; app icon, `.mslides` document icon and Finder association work; lifecycle/recovery UX manually validated in the packaged app.
- Windows: NSIS configuration exists but has NOT been validated on a real Windows install.
- Releases: `.github/workflows/release.yml` runs on `vX.Y.Z` / `vX.Y.Z-suffix` tags (must equal `package.json` version). On macOS runners it runs typecheck and the full `npm test` (divided over three machines, see "CI" in `DEVELOPMENT.md`), build, then `electron-builder --mac dmg --arm64 --publish never` (explicit ad-hoc signing, see below), runs `scripts/verify-macos-release.sh` (DMG layout, bundle metadata, strict signature check, quarantined-copy Gatekeeper assessment, launch smoke test), writes `SHA256SUMS`, and creates a **draft** GitHub Release (prerelease if the tag has a suffix) with `MathSlides-<version>-arm64.dmg` and `SHA256SUMS`, then re-downloads both to confirm they match. Only the `release` job has write access and it runs only for a pushed version tag. A **dry run** (manual `workflow_dispatch` with `package`) runs the same tests and `package` and keeps the verified DMG and `SHA256SUMS` as a 14-day workflow artifact; it never creates or modifies a tag or release. It uses only the built-in `GITHUB_TOKEN` (`contents: write`), fails if a release for the tag exists, and never moves tags. Publishing is manual. Users download the DMG and update by replacing the app; user data (IndexedDB in userData `math-slides`, `.mslides` files) lives outside the bundle and survives replacement, provided `package.json` `name` and `appId` stay unchanged.
- **Signing (corrected in 1.1.0).** The app is signed **ad-hoc** (`build.mac.identity: "-"`, `hardenedRuntime: false`); it has no Developer ID and is not notarized, so `spctl` rejects it and the first launch needs System Settings → Privacy & Security → Open Anyway (README documents this; it does not recommend removing quarantine). `hardenedRuntime` must stay `false`: with ad-hoc signing, library validation rejects Electron's pre-signed frameworks. **Releases 1.0.0–1.0.2 were NOT validly signed:** without an `identity`, electron-builder skips signing ("no automatic ad-hoc fallback"), so the renamed Electron binary kept its stale linker signature (`Identifier=Electron`, no sealed resources) and `codesign --verify --deep --strict` failed. macOS reports such a quarantined app as "damaged". The fix is a new release, never an edit of a published one. `scripts/verify-macos-release.sh` fails the build if the signature is not a valid, sealed ad-hoc signature with identifier `com.mathslides.app`. Minimum macOS 13.0, arm64 only.
- Not implemented: Developer ID signing, notarization, auto-update. Do not add unless requested.

## Development environment

The Ubuntu development machine is validated for normal development: Node v22.23.2, npm 10.9.8, Electron 44.5.1; `npm run typecheck` and `npm run build` pass. The GUI suite (`tests/rich-text.mjs`) passed in earlier sessions but is timing-sensitive on this busy shared machine and has not been confirmed complete on the v1 candidate (see Validation status). `npm test` runs `tests/current-slide.mjs` (headless, no display needed) and then the GUI suite. The GUI suite launches real Electron windows, so on this shared Ubuntu machine run it under Xvfb, not on the live desktop:

`xvfb-run -a -s "-screen 0 1920x1080x24" npm test`

The test harness already uses an isolated temporary `userData` profile and its own debug port. macOS-specific packaging, `/Applications/MathSlides.app` replacement and final macOS verification stay on the Mac.

## Current development phase: dogfooding

The user keeps the packaged MathSlides pinned in the Dock and uses it for real work. Prefer fixing concrete issues found in real use over speculative redesigns. For a reported UX issue: reproduce/inspect the path, make the smallest coherent fix, preserve lifecycle/document behavior, test, and create a focused checkpoint.

## Auto Layout and Design System (1.4.0)

Done: 1 engine and tokens, 2 layouts in the editor, 3 direct manipulation, 4 object anchoring, 5 design of the whole deck (its popover was removed again before the release), 6 research layouts, overflow, export consistency. User guide: `docs/USER_GUIDE.md`.

- `Slide.layout` + `ElementBase.slot`: the engine (`src/model/layout/engine.ts`, pure) writes ordinary `x/y/w/h`, `style`, `cols`. Without them nothing is touched. Everything runs in `layoutDeck` (`src/store/layout.ts`) after each edit, inside the same undo step.
- Room of empty areas (`src/model/layout/room.ts`): hint, opened box and first letter all use one stand-in, which the engine lays out itself. Centred layouts always count every area; elsewhere `SlideLayout.held` remembers room that was on screen when something was typed around it (set in `keepRoom`, cleared by filling the area, choosing the layout again or deleting the content). Test: `tests/layout-stability.mjs`.
- Title slides have four areas: `eyebrow`, `title`, `meta` (subtitle), `details`; the small ones use the role `small`, always the caption size. `SlideLayout.cover: 'full'` marks them. Slides without it (up to 1.4.0) keep `LayoutPreset.earlier`, title and subtitle; only choosing the layout again changes them.
- `ElementBase.anchor` (`src/model/anchor.ts`): marks follow a picture, table or text.
- `Deck.design` (`src/model/design.ts` tokens, `src/model/deckDesign.ts` everything else that follows them): scale, margins, spacing, accent, page number. **There is no UI for it on purpose**: every new deck gets `newDeckDesign()` (`{ base: 'standard' }`: four sizes 64/40/25/16, normal margins, tight lines, navy, 3/12) written into the file. `base: 'academic'` is its predecessor (24px body, finer steps) for decks saved with it: do not change its numbers. `base: 'classic'` or no design = older deck, never changed (`adoptDesign` exists, but nothing calls it).
- Text sizes have one source: `TYPOGRAPHY` (built-in) → `config.txt` (`src/model/config.ts`; the Settings popover `src/ui/SettingsButton.tsx` edits only its size lines through `withSizeSettings`) → `configuredSizes()`. Whatever is created asks `headingSize()` / `addCaptionTo()` (`src/model/defaults.ts`): a size the user set, else the one of the open deck (`setDeckSizes`). `newDeckDesign()` stores set sizes in the deck, `SlideLayout.sizes` in slides added after a change, `captionSize` on captions. Nothing is looked up when rendering, so Settings never change saved content. `LEGACY_TYPOGRAPHY` (80/50/30/25/14) is what older files rely on: never change it. The formula of an equation slide stays at 32.
- Styles set by hand win: `styleOverrides` on boxes, marks on words, `heading.own` on # lines, own slide backgrounds.
- Part n and References slides get the `section` / `content` layout from the design (`placeGenerated`); their layout cannot be changed by hand.
- `DeckTheme` (`themeOf(deck)` / `withTheme(deck, theme)`) is the complete look of a deck as one value and the only way to change it (`applyTheme`; no UI at present). Saved personal themes (Slide Library) should store and apply exactly this value.

- Phase 6: presets `code` and the conclusion of `compare` (`hug`: it follows the texts instead of sitting at the bottom); titles get `style.balance` (CSS `text-wrap: balance`; the PPTX gets the same breaks as soft breaks, because PowerPoint measures text differently).
- Overflow: `density: 'compact'` or `splitSlide` (`src/model/layout/split.ts`, pure). Units = paragraphs, list items, code lines, pictures, whole tables; `staysWith` keeps headings, equations and their sentences together; marks go with what they point at. Body text is never shrunk automatically.
- `ShapeElement.autoFit` (`src/model/shapeFit.ts`): wanted size of the text in a shape, fitted in a few steps down to 16px. Only new shapes; a size set by hand removes it.
- `ElementBase.cropped` (`src/model/anchor.ts`): a linked mark whose place was cropped away. It is not drawn anywhere (dimmed while cropping) and returns when the crop is widened. Set only by a change of the crop, so labels put beside a cropped picture stay. `leftBehind` finds marks whose target an edit removed; the store offers to delete them in the same undo step.
- `tests/layout-export.mjs` compares editor, thumbnails, presenter, print DOM and PPTX for every layout.

- Starting or ending an edit never moves anything (`tests/layout-editing.mjs`, every text area of every layout). A box just opened in an empty area (`openedBox`) takes no part in the layout until it has content: `openedIn` in `src/store/layout.ts` puts it where the area's hint was, with the hint's words as its placeholder. On centred slides the hints are shifted so that the existing content (or the title alone) stays put. The editor uses `white-space: pre-wrap` like the static text, not ProseMirror's `break-spaces`.

Known limits: tables and single long paragraphs are not split; a two-line title typed while editing re-balances as you type; PowerPoint wraps long body text with its own metrics.

## Further work candidates (not committed requirements)

1. ~~Presentation font selection~~ — DONE: exactly NanumSquare (default), Pretendard, Noto Serif KR, bundled in `src/fonts/` (OFL licenses alongside). `Deck.fontFamily` (absent = NanumSquare) drives the slide `--slide-font`; there is no control for the presentation font any more (`setDeckFont` / `applyTheme` in code; `font` in `config.txt` for new texts); the font control in the text toolbar changes only the selected range. Math and inline-code typography stay separate. No weights beyond 400/700 for the new fonts.
2. **Notion / Markdown / Google Docs → MathSlides import** — map `#`/`##`/`###`, paragraphs, callouts, code, todo, images to the Deck model; one-way import first; needs a design pass.
3. **Finder first-slide thumbnails** — needs a macOS Quick Look Thumbnail Extension; preferably the renderer produces the preview and the native extension only reads it (avoid a Swift re-implementation of the renderer). May motivate evolving `.mslides` into a package (`presentation.json`, `preview.png`, `assets/`). Needs an architecture pass.
4. **Windows validation** — NSIS installer, association, icon, double-click, Open/Save/Save As, restart restoration, recovery.
5. **Legacy archive cleanup** — low priority; see `archive:v1` above; design a safe export/migration first.
6. ~~Dev vs packaged storage separation~~ — DONE: running from source uses `math-slides-dev`, the installed app `math-slides` (`electron/main.cjs`).
7. **Toolbar cleanup (TODO)** — the `Caption` button (`src/ui/CaptionButton.tsx`) sits at a different place in the top props bar depending on the element type (image/table: inside their own control groups; text/shape/line/emoji: appended after the type-specific controls in `PropsBar`). Not a functional bug; give it one consistent position as part of the overall toolbar UI cleanup.

## Preferred feature workflow

1. Start from a clean checkpoint.
2. Inspect only relevant code; for lifecycle/data-safety work, explain existing behavior before changing it.
3. Reuse existing architecture; avoid unrelated refactoring; implement one focused feature.
4. Run TypeScript checking, the production build and `npm test`; add focused tests (temporary isolated Electron profiles for persistence).
5. Create ONE focused local commit; do not push.
6. For significant UX changes, package/install and validate manually when requested; create the remote checkpoint only after approval.

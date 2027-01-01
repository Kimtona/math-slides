# The `mslides` format

What you can write into an operations file, and what the commands do. How to work with it: `AI_GUIDE.md`. The layouts and their room: `LAYOUTS.md`.

## Commands

```
mslides docs     [guide|format|layouts|publishing]  these documents
mslides outline  <file>                      number, id, layout, kind and title of every slide
mslides show     <file> <slide…> [--full]    content of slides (number or id) as JSON; --full adds the stored
                                             fields (exact position, style) of every element
mslides layouts                              layouts, areas, room
mslides new      <ops.json> --out <file>     make a deck       [--force] [--no-backup]
mslides apply    <file> <ops.json>           edit a deck       [--out <file>] [--in-place] [--force] [--no-backup] [--no-base]
mslides validate <file> [slide…] [--info]    look for mistakes; exit code 2 when there are errors
mslides render   <file> [slide…] --out <dir> [--scale 1] [--sheet]
                                             001.png, 002.png … by slide number; --sheet adds overview.png, all in one picture
mslides schema                               JSON Schema of the file (to look things up; not needed to make decks)
```

`publish`, `unpublish`, `status` and `site` make web pages from decks: `mslides docs publishing`. Use them only when the user asks for it.

- `--json` gives every answer as one JSON object: `{"ok": true, …}` or `{"ok": false, "errors": […]}`.
- Exit code: 0 done, 1 not done and **nothing written**, 2 `validate` found errors.
- `-` as operations file reads standard input. Picture paths are then relative to the current folder.
- The commands work offline and never open or change the MathSlides app.

### What `apply` writes

| | Result |
|---|---|
| without options | a copy `<name>.ai.mslides`; the original stays as it is |
| `--out <file>` | that file; refused if it exists (`--force` replaces it) |
| `--in-place` | the file itself |

Whenever a file is replaced, the old one is kept beside it as `<name>.backup-1.mslides`, `-2`, … (`--no-backup` leaves that out). To go back, open the backup or copy it over the file.

All operations of a file are carried out, or none. The deck is written to a temporary file first and takes the place of the old one in one step. If somebody else saved the file in the meantime, nothing is written.

## Operations file

```json
{
  "base": { "<slide id>": "<base from show>" },
  "ops": [ { "op": "…" } ]
}
```

- `base` is needed by `apply` for every existing slide you change. It says which version of the slide you have read. If the slide was changed since, `apply` refuses: read it again. After an edit, `apply` prints the new `base` of the changed slides.
- Paths of pictures are relative to the operations file.
- In JSON every backslash is doubled: `"$\\frac{a}{b}$"`.
- `name` gives a new slide a name for the same file: `"name": "cost"`, then `"after": "$cost"` or `[see the cost](#slide-$cost)`. Links may use the name of a slide that is added later; `after` may not.
- Slides are named by id (from `outline`), not by number. Elements are named by the ids that `show` prints.

### Deck

| Operation | Fields (**needed**) |
|---|---|
| `setDeck` | `title` (the name of the deck; a new title on the title slide changes it too), `themeColor` (`#rrggbb`), `fontFamily` (`NanumSquare`, `Pretendard`, `Noto Serif KR`) |
| `addCitation` | **`arxiv`** (`"1706.03762"`), **`title`**, **`authors`** (list), **`year`**. Only papers you are sure of; nothing is looked up. |

### Slides

| Operation | Fields |
|---|---|
| `addSlide` | `layout` (default `content`), `areas`, `name`, `after`, `notes`, `citations` (arXiv numbers added before), `elements` (free elements), `ratios` |
| `setLayout` | **`slide`**, **`layout`**. The content moves to the matching areas. |
| `setCompact` | **`slide`**, `on` (default true): text and spacing one step smaller |
| `splitSlide` | **`slide`**. What does not fit moves to a new slide behind it. |
| `setRatios` | **`slide`**, **`ratios`**: `{"columns": [60, 40]}`, in `two-row` `{"rows": [50, 50]}`; `null` = back to normal |
| `setNotes` | **`slide`**, **`notes`** (plain text) |
| `setCitations` | **`slide`**, **`citations`**: the whole list; `[]` takes them away |
| `moveSlide` | **`slide`**, `after` (leave out: to the front) |
| `deleteSlide` | **`slide`** |

Without `after`, `addSlide` puts the slide behind the one added just before it in the same file, the first one at the end of the deck. `finish` goes to the end; only the generated References slide comes after it.

### Content

| Operation | Fields |
|---|---|
| `setText` | **`el`**, **`md`** (or `doc`): the whole new text of a text box or shape |
| `replaceText` | **`el`**, **`find`**, **`with`**, `all`: some words of a text or table; everything else, formatting included, stays |
| `setCell` | **`el`**, **`row`**, **`col`** (from 0), **`md`** |
| `insertRow`, `insertColumn` | **`el`**, **`at`** (from 0), **`cells`** (list of texts) |
| `deleteRow`, `deleteColumn` | **`el`**, **`at`** |
| `setImage` | **`el`**, **`image`**: another picture in the same place, in its own proportions |
| `setCaption` | **`el`**, **`caption`** (`null` takes it away) |
| `addBlock` | **`slide`**, **`area`**, **`block`**: behind what is in the area |
| `addElement` | **`slide`**, **`element`**: a free element |
| `updateElement` | **`el`**, **`set`**: see below |
| `deleteElement` | **`el`** |

`updateElement` can set, by type:

- free text: `x`, `y`, `w`, `style`, `borderColor`
- shape: `x`, `y`, `w`, `h`, `shape`, `fill`, `stroke`, `strokeWidth`, `radius`, `textStyle`
- line: `x1`, `y1`, `x2`, `y2`, `stroke`, `strokeWidth`, `arrowStart`, `arrowEnd`, `dashed`
- picture: `x`, `y`, `w`, `h`, `crop`, `link`, `radius`, `borderColor`
- emoji: `x`, `y`, `w`, `h`, `emoji`
- table: `x`, `y`, `headerRow`, `borderColor`, `textStyle`

`style` and `textStyle` hold any of `fontSize`, `color`, `align` (`left`, `center`, `right`), `lineHeight`; what you leave out stays. A table takes no `align`. Position and size of an element in an area belong to the layout and cannot be set.

## Areas and blocks

`areas` maps an area of the layout to a block or a list of blocks, stacked from top to bottom:

- text: `"some **Markdown**"` or `{"md": "…"}`
- picture: `{"image": "plot.png", "caption": "…", "link": "https://…"}`. PNG, JPEG, WebP, GIF, SVG (with width and height). It is scaled to the room of its area and keeps its proportions.
- table: `{"table": {"header": true, "rows": [["Model", "Error"], ["A", "0.1"]]}, "caption": "…"}`. Cells hold short text with bold, italic, colours and links. **No equations or lists in cells**: write O(n²), √d or θ with Unicode letters.

## Markdown in text boxes

One line is one paragraph. Blank lines are ignored.

| Write | Get |
|---|---|
| `**bold**` `*italic*` `++underline++` `~~strike~~` `` `code` `` | styles |
| `$x^2$` | equation in a line (LaTeX) |
| `$$x^2$$`, or `$$` … `$$` on lines of their own | equation in its own row; an area can hold several |
| `- item`, `1. item`; three spaces further in for the next level | lists |
| `- [ ] task`, `- [x] done` | tasks |
| `> text` | quote |
| ```` ```python ```` … ```` ``` ```` | code |
| `:::callout 💡` … `:::` | box with an icon |
| `:::theorem Title` … `:::` | also `definition`, `lemma`, `proposition`, `example`, `remark`, `block` |
| `[text](https://…)`, `[text](#slide-<id>)` | link, link to a slide |
| `[text]{color=#c0392b}`, `[text]{hl=#fff3a3}`, `[text]{size=20}` | text colour, highlight, size: for existing decks; avoid them in new ones |
| `{size=22} text` at the start of a line | size of a paragraph (existing decks) |
| `\` at the end of a line | line break inside a paragraph |
| `{empty}` | empty paragraph |
| `\$ \* \[ \] \# \\` | the character itself |

Titles and headings take the same Markdown, equations too; a heading that begins with "1. " becomes a list and is indented, so write "①" or "Step 1". Captions and notes are plain text without equations.

There are no `#` headings, no Markdown tables, no Markdown pictures, no HTML: titles and headings are areas, pictures and tables are blocks. `mslides` says so if you write them.

Keep words out of equations where you can (`v_1`, not `v_{\text{cat}}`); Korean inside `\text{}` is spaced badly.

`show` gives a text as `md` when Markdown can hold all of it. Otherwise it gives `doc` (JSON) and says why. To change words there use `replaceText`; or edit that JSON and send it back as `"doc"`.

## Free elements

For diagrams (layout `blank`), or on top of a slide. The slide is 1280 × 720; keep 64 free at the sides and 48 at the top and bottom.

```json
{"type": "text",  "x": 64, "y": 120, "w": 400, "md": "…", "style": {"fontSize": 25, "align": "center"}}
{"type": "shape", "shape": "roundRect", "x": 100, "y": 200, "w": 240, "h": 100, "md": "Encoder", "fill": "#eef3fb", "stroke": "#23478b"}
{"type": "line",  "x1": 340, "y1": 250, "x2": 460, "y2": 250, "arrowEnd": true}
{"type": "image", "image": "a.png", "x": 64, "y": 120, "w": 300}
{"type": "emoji", "emoji": "🎯", "x": 600, "y": 100, "w": 96}
```

Shapes: `rect`, `roundRect`, `ellipse`, `blockArrow`. Their text is centred. A text box grows downwards with its text; its height is set for you. Later elements lie in front of earlier ones: add a shape before the text that stands on it. A slide with a layout can have free elements too, but the layout makes no room for them.

## Generated parts

- **Part slides.** Each line of the numbered list of the `toc` slide makes one "Part n" slide. Their names are `$part-1`, `$part-2`, …: put content behind them with `"after": "$part-1"`. The slides added next follow on their own.
- **References.** `citations` puts a short reference at the foot of the slide and makes the References slide at the end.
- `show` marks these texts `"generated": true`. They cannot be edited: change the list or the citations.

## Errors

An error says what is wrong, where, and what to do:

```
error [bad-markdown] the LaTeX command \alpha is outside of an equation
  where: operation 3 (addSlide), field areas.body, line 2 of the text
  fix:   Put the equation between $ and $. For a plain dollar sign write \$. For a backslash write \\.
```

With `--json`: `{"code", "message", "fix"}` and, where they apply, `op` (number of the operation, from 1), `operation`, `field`, `line`, `slide` (id), `n` (number of the slide), `el`. Mistakes in the operations file are reported all at once.

| Code | Meaning |
|---|---|
| `base-missing`, `changed-since-read` | read the slide again with `show`; use its `base` |
| `changed-while-working` | the file was saved by someone else during the edit; read again and repeat |
| `unknown-slide`, `unknown-element`, `unknown-area`, `unknown-name`, `unknown-layout` | the name does not exist; `fix` says which do |
| `unknown-field`, `missing-field`, `bad-value`, `bad-json` | the operations file is written wrongly |
| `bad-markdown`, `equation-in-cell` | the text cannot be read |
| `generated-text`, `generated-slide`, `placed-by-layout`, `wrong-element`, `wrong-area` | not possible for this element; `fix` says what is |
| `file-exists`, `would-overwrite`, `cannot-write` | nothing was saved; choose another place |
| `locked` | another program is saving the file, nothing was saved. Wait a few seconds and try again. If it stays, ask the user: the lock file named in `fix` may only be deleted when neither the app nor another `mslides` is using the deck |

## What `validate` checks

`apply` and `new` check the new and changed slides in the same way.

- **Errors**: broken structure, `bad-latex`, `dead-link`, `missing-image`; text that does not fit (`overflow`, `too-wide`, `shape-text-overflow`), leaves the slide (`off-slide`) or lies on other text (`text-on-text`).
- **Warnings** (probably wrong, may be on purpose): `covered-text`, `partial-overlap`, `distorted` (a note when slight), `empty-part`, `no-title`, `dense` (over 90 words), `sparse` (the content ends in the upper half; only checked for text and picture layouts).
- **Notes** (`--info`): text on pictures or shapes, overlapping pictures, small text, low resolution, a last line of one or two letters.

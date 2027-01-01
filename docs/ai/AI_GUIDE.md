# Making and editing MathSlides decks with `mslides`

A deck is one `.mslides` file. People edit it in the MathSlides app; you edit it with the `mslides` command. **Never write the file yourself**: the command keeps ids, layout and generated slides right.

Read this page, then `FORMAT_SPEC.md` (`mslides docs format`) for the exact syntax and `LAYOUTS.md` (`mslides docs layouts`) for the layouts. That is all you need for making and editing.

## A new deck

1. Plan it first: who listens, what they should remember, one message per slide.
2. Write the operations into a file, e.g. `ops.json`.
3. `mslides new ops.json --out talk.mslides`
4. Read what it reports. Fix every error. Fix every warning, or know why it is fine.
5. `mslides render talk.mslides --out shots --sheet` and **look at every picture** (`overview.png` shows them together: compare titles, density and variety there). The checks find text that does not fit and things that overlap. They do not see a dull slide, a weak title, an unreadable picture or a wrong claim.
6. Improve and go back to 5: change `ops.json` and run `new` again with `--force` (every slide gets a new id, so operations written for the old ids no longer fit), or edit single slides with `apply --in-place`. Add `--no-backup` for a deck you just made yourself.

Do at least one round of improvement after you have seen the slides.

## An existing deck

1. `mslides outline talk.mslides`: one line per slide. Start here, not with the file.
2. `mslides show talk.mslides 7 12`: only the slides you need. Note each slide's `base`.
3. Write operations, with `"base": {"<slide id>": "<base>"}` for every slide you change.
4. `mslides apply talk.mslides ops.json --out talk-new.mslides`. The original stays as it is. Use `--in-place` only when the user wants the file itself changed, and tell them that you did. If the deck is open in the app, the app shows a notice and the user loads your version there. MathSlides 1.5.0 and older do not notice changes from outside: with those, ask the user to **close the deck in the app first**, or saving there would undo your changes.
5. Render the changed slides and look at them. Tell the user which slides changed.

Change only what was asked. Slides you do not name stay exactly the same. For a few words use `replaceText`: formatting and equations around them stay.

Never get past a refusal by force. `changed-since-read` means that someone else worked on the slide: read it again and decide anew.

## What makes a good slide

- **One message per slide.** The title says it: "Attention cost grows with the square of the length", not "Complexity".
- **Use a layout.** Areas place, size and align the text. Do not set positions, sizes or fonts, except in a diagram.
- **Little text.** At most 5 or 6 bullets, one line each where possible, about 40 words. The talk goes into `notes`.
- **No slides that are half empty by accident.** Two short bullets on a `content` slide look unfinished. Add the picture, table or equation that shows the point, or merge the slide with its neighbour.
- **Change the form.** Not more than two bullet slides in a row: use an equation, a comparison, a table, a picture, a `takeaway`.
- **Emphasis is rare**: one or two **bold** phrases per slide. No colours, unless they carry a meaning that the slide explains.
- **Define symbols** on the slide where they first appear.
- **Do not invent** numbers, results or references. Mark examples as examples. Ask, or leave the claim out.

## Choosing a layout

| You have | Layout |
|---|---|
| first slide, last slide | `title` or `title-left`, `finish` |
| a talk with parts | `toc` (makes a slide for each part) |
| one idea in words | `content` |
| one formula and its symbols | `equation` |
| A against B, with a conclusion | `compare` |
| two or three things side by side | `two-column`, `three-column` |
| a picture and its explanation | `image-left`, `image-right`; `figure` if the picture is the point |
| a table or chart and what it shows | `result` |
| program text | `code` |
| one sentence to remember | `takeaway` |
| a diagram of boxes and arrows | `blank` with free elements, or an SVG picture in `figure` |

## Pictures

- You can draw plots and diagrams as SVG (with `width` and `height`) or PNG and put them into `media`. SVG text uses the fonts of the computer: `font-family="Helvetica, Arial, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"` covers Latin and Korean. Use PNG when the letters must look the same everywhere.
- Draw it in the size of its area (`LAYOUTS.md`, column px), text in it at least 16 px at that size, and few colours.
- Say with a caption or in the text what the picture shows and where it comes from.

## Diagrams from free elements

Work on a grid: the same size for the same kind of box, the same gaps, lines that start and end at the edge of a box (its middle: `x + w/2`, `y + h/2`). Write labels into the shapes, not over them. Always look at the picture afterwards.

## When something does not fit

`validate` says `overflow` and what would help. In this order:

1. Say it in fewer words, or move detail to `notes`.
2. Take a layout with more room (`setLayout`).
3. `setCompact`: a little smaller text on this slide only.
4. `splitSlide`: continues on a second slide. Then give both their own title.

Never make text smaller by hand to make it fit.

## Consistency

- One deck, one design: do not mix fonts, sizes or colours. Leave `themeColor` and `fontFamily` alone unless asked.
- The same kind of slide uses the same layout every time.
- In an existing deck follow its style: look at the neighbouring slides with `show` and `render` first. Older decks place everything freely (`"layout": "free"`, elements have a `box`): keep them that way.

## Translating

Change only the words. Keep equations, links, colours, sizes, order and ids. Then render: a translated text is often longer or shorter, and free boxes do not make room around it.

## Before you say it is done

- `mslides validate`: 0 errors, and every warning explained.
- You looked at the picture of every new or changed slide.
- Every part slide is followed by content; links lead to the right slide.
- You told the user: the file, the slides changed, and what you were unsure of.

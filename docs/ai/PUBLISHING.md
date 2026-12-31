# Publishing decks as web pages

`mslides` turns decks into an archive: a library page with search, and a page for every deck where the slides look like in MathSlides, with text that can be selected and links that work. An archive is a plain folder; any host for static files can show it.

**Two separate steps.** `publish`, `unpublish` and everything else change only the folder on this computer. `site push --confirm` is the single command that sends anything online. An AI assistant must not run it, and must not publish a deck, unless the person has named that deck and agreed.

```bash
mslides site init ~/slides --title Slides --owner "Name" --home https://example.org
export MSLIDES_SITE=~/slides        # or --site ~/slides with every command
mslides publish talk.mslides --category Talk --date 2026-12 --tags "optimization, teaching"
mslides site preview                # http://localhost:4321, only on this computer
```

## Publish and update

| Option | |
|---|---|
| `--category` | `Paper`, `Lecture`, `Research` or `Talk`. A new deck needs it |
| `--date` | `2026-12` or `2026-12-31`. A new deck needs it |
| `--tags` | words with commas between them |
| `--event`, `--abstract` | optional. Without them their line is not there |
| `--title` | instead of the title of the deck |
| `--slug` | the address: small letters, digits, `-`. Made from the title when that has Latin letters |
| `--update <slug>` | this file is the new version of that deck |
| `--new` | a different deck, though the title is the same |
| `--allow <code>` | publish in spite of this finding |

Run `publish` again after editing: the same deck (the same `deck.id`) is **updated at the same address**, and options that are left out keep their value (`--event ""` empties one). `mslides apply` gives every copy a new id, so a copy does not replace the original by itself; the message then offers `--update`.

`mslides unpublish <slug>` takes a deck out, with the pictures and fonts only it used. Its address stays reserved, so an old link never leads to another deck; the same deck gets it back.

## What visitors get, and what they do not

Never included: speaker notes, the file itself, the parts of pictures that are cropped away, elements beside the slide, data inside picture files (place, camera, author), comments in LaTeX and SVG, names and paths of files, `deck.id`. Pictures are painted anew, at most twice as large as shown. PDF is not offered.

`publish` stops, and changes nothing, at: `local-path` (a path of a computer), `local-link` (a link that works only on this computer or network), `secret` (keys, passwords in links), `id-number`.

It lists, for a person to decide: `email`, `phone`, `student-id`, `shared-link` (Google Docs and the like), `covered-text`, `covered-picture` (a box over a picture hides nothing in the picture file: crop instead), `invisible-text`.

**It cannot read pictures.** A name or a face in a screenshot is found only by looking at every slide in the preview.

## Going online

```bash
mslides site set --remote https://github.com/<organisation>/<name>.git --url https://<address>/
mslides site push                    # shows what would change, sends nothing
mslides site push --confirm <version>
```

`push` prints the version to confirm; if the archive changes in between, that version is refused. The branch gets one commit without a history and without your name, so nothing that was taken down stays readable there. Copies that others or search engines made cannot be called back. A branch that holds something else is never overwritten.

Keep the folder: `data/` has the entries and the published slides and is never sent. `public/` is made from it (`mslides site rebuild`).

## Later versions

The slides are drawn once, by `publish`, with their own style sheet. A newer MathSlides or `mslides` changes the library and the bars around the slides, never the slides of a deck that is published already; publishing that deck again does.

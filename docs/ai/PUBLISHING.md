# Publishing decks as web pages

`mslides` turns decks into an archive: a library page with search, and a page for every deck where the slides look like in MathSlides, with text that can be selected and links that work. An archive is a plain folder; any host for static files can show it.

**Separate steps.** `publish`, `unpublish` and everything else change only the folder on this computer; with `--draft` not even the archive changes before the draft is confirmed. `site push --confirm` is the single command that sends anything online. An AI assistant must not run it, and must not publish a deck, unless the person has named that deck and agreed.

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
| `--allow <id>` | publish in spite of this finding. Every finding has an id, such as `local-path:1a2b3c4d`. With only the code (`local-path`) all of that kind are allowed, also ones nobody has looked at |

Run `publish` again after editing: the same deck (the same `deck.id`) is **updated at the same address**, and options that are left out keep their value (`--event ""` empties one). `mslides apply` gives every copy a new id, so a copy does not replace the original by itself; the message then offers `--update`.

`mslides unpublish <slug>` takes a deck out, with the pictures and fonts only it used. Its address stays reserved, so an old link never leads to another deck; the same deck gets it back.

## Draft, look, confirm

```bash
mslides publish talk.mslides --draft          # or: mslides unpublish <slug> --draft
mslides site draft preview <version>          # the page exactly as it would be
mslides site draft confirm <version>          # or: mslides site draft discard
```

For an update the answer lists `changes`: every slide that is `added`, `changed`, `moved` or `removed`, with its number and title. Other page numbers, which one more slide gives to all that follow, are no change. `same: true` means that nothing would be different.

| Option of a draft | |
|---|---|
| `--show-blocked` | make the draft even when something must not go online. It can be looked at, but not confirmed before everything in it is corrected or allowed |
| `--source <file>` | the deck was copied for the draft; this is the file it belongs to. Then give the deck as it is now to the confirmation: `site draft confirm <version> --deck <file>` |
| `--drawn <folder>` | keep the drawn slides there. The next draft of the same deck, e.g. with other tags, does not draw them again |

The version is the fingerprint of every public file. The preview, the confirmation and `site push --confirm <version>` use the same one: what was seen is what is sent, or the command stops. It also stops when something visible in the deck (`deck-changed`), the archive (`archive-changed`) or the draft (`draft-changed`) is different from what was previewed: make a new draft and look again. A stopped command leaves the archive as it was.

`mslides status talk.mslides` says whether the deck has changed since it was published: `not-published`, `current`, `changed`, or `unknown` (another version of mslides drew the published slides and it cannot be told). Only what visitors see counts: no speaker notes, nothing beside the slide, no hidden parts of pictures.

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

GitHub turns its web site on by itself only for a repository called `<owner>.github.io`. For another name, do it once after the first upload: on GitHub, Settings → Pages → Branch `main` → Save.

`push` prints the version to confirm; if the archive changes in between, that version is refused. The branch gets one commit without a history and without your name.

**Taking a deck down does not guarantee that it is gone.** `unpublish` and the next upload remove it from the web site and from the branch. But GitHub can go on showing the replaced commit to anyone who knows its number, for a time nobody here controls; browsers and GitHub Pages keep pages for a while; and copies that others, search engines or web archives made cannot be called back. So treat everything that was online once as public for good, and never upload something that must be able to disappear. If it happened anyway: change any password or key that was in it, and ask GitHub Support to remove the cached commit.

**Confirmed, uploaded, shown** are three different things, and `mslides site status` tells them apart (`--local` asks nobody, `--web` asks only the web site):

| | |
|---|---|
| `confirmed` | the version in the archive on this computer |
| `upload.state` | `never`, `waiting` (confirmed, not sent yet), `uploading`, `uploaded`, `failed`, `unknown` (interrupted, and the repository cannot be asked), `online-changed`, `online-unknown`, `online-empty`, `not-this-site`, `no-remote` |
| `web.state` | `live` (the web site shows what was uploaded), `not-yet` (this can take some minutes), `unreachable`, `unchecked` |

**Only what was sent from here is ever replaced.** mslides remembers the commit of its last upload, and the server replaces exactly that one or nothing. If anything else is online (`online-changed`, `online-unknown`), nothing is sent, and there is no option to do it anyway. On a second computer, go on with a copy of the newest archive folder.

**When an upload fails**, what you confirmed stays in the archive. Send it again with the same `site push --confirm <version>`. If the connection ended in the middle (`upload-unknown`), `site status` finds out later whether it arrived; nothing is sent twice.

`mslides site check` looks at git, the address, the repository and the right to write, and sends nothing. What it cannot find out it calls `unconfirmed`: the right to write on servers other than GitHub, and the rules of the branch.

`.mslides/` in the archive has the drafts and the record of uploads. It never goes online, and git ignores it. mslides leaves signing in to git: it never asks for a password or token, and removes them from what git says.

Keep the folder: `data/` has the entries and the published slides and is never sent. `public/` is made from it (`mslides site rebuild`).

## Later versions

The slides are drawn once, by `publish`, with their own style sheet. A newer MathSlides or `mslides` changes the library and the bars around the slides, never the slides of a deck that is published already; publishing that deck again does.

# MathSlides for AI assistants

`mslides` is a command that reads, makes, edits, checks and draws `.mslides` decks. It uses the layout engine and the renderer of the MathSlides app, so a deck looks the same in both, and people and AI assistants can take turns on one file. MathSlides itself contains no AI and needs no API key.

| Document | For |
|---|---|
| [`AI_GUIDE.md`](AI_GUIDE.md) | how to work: the steps, what makes a good slide, which layout. **Start here.** |
| [`FORMAT_SPEC.md`](FORMAT_SPEC.md) | commands, operations, Markdown, errors |
| [`LAYOUTS.md`](LAYOUTS.md) | every layout with its areas and how much fits |
| [`PUBLISHING.md`](PUBLISHING.md) | decks as web pages: what is published, what never is, how it gets online |
| [`examples/`](examples) | the operations file of a complete deck |

To let an assistant work on a deck, it is enough to say: *"Run `mslides docs` and follow it. Then …"*

## Getting the command

It is inside of the MathSlides app for macOS (1.6.0 or newer). The assistant itself is a separate tool: it has to be able to run commands on that Mac, and may need an installation, a sign-in or an API key of its own. MathSlides needs none. Nothing else has to be installed, and apart from `site push` it needs no internet:

```bash
"/Applications/MathSlides.app/Contents/Resources/bin/mslides" docs
```

- **Open MathSlides once by hand first** and approve it, as for every app from the internet ([how](../../README.md#installation)). Until then macOS stops the command, too: a warning appears, and the command hangs and is then killed (exit code 137). Do not remove the quarantine or change a security setting to get around it: ask the user to open MathSlides once. macOS asks once per installed version.
- Wherever these documents say `mslides`, use that whole path, or link it to a folder of your `PATH`: `ln -s "/Applications/MathSlides.app/Contents/Resources/bin/mslides" ~/bin/mslides`. Link it, do not copy it.
- It has the version of the app and is updated with it. It never opens the window of the app, and it does not matter whether the app is running.

From the source (Node.js 22 or newer):

```bash
npm install
npm run cli:build
node dist-cli/mslides.mjs help
```

`dist-cli` runs on its own: copy it anywhere, run `npm install` in it once, and `npm link` there gives the command `mslides` everywhere. Its only dependency is Electron (about 300 MB), which is fetched once, the first time a deck is drawn.

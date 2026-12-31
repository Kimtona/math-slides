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

It is not part of a release yet; it is planned to come with the app, without anything else to install. Until then, from the source (Node.js 22 or newer):

```bash
npm install
npm run cli:build
node dist-cli/mslides.mjs help
```

`dist-cli` runs on its own: copy it anywhere, run `npm install` in it once, and `npm link` there gives the command `mslides` everywhere. The rest of the source is not needed. Its only dependency is Electron (about 300 MB), which is fetched once, the first time a deck is drawn; after that everything works offline.

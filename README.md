<h1>
  <img src="docs/readme/logo.png" alt="MathSlides logo" width="48" height="48" align="absmiddle">
  MathSlides
</h1>

> **Write like Notion. Math like Overleaf. Present as slides.**

<h3 align="center">
  Simple is Best.<br>
  Less formatting, more thinking. 💙
</h3>

<p align="center">
  <a href="https://kimtona.github.io/math-slides/">
    <img src="docs/readme/demo-preview.webp" alt="An 18-second silent preview of MathSlides: typing on a slide, a LaTeX equation after /math, a Definition block, section slides generated from an outline, and the theme color changing across the whole deck" width="100%">
  </a>
</p>

<h3 align="center">
  <a href="https://kimtona.github.io/math-slides/">🎬 Watch the Full Video</a> <sub>(1 min)</sub>
</h3>

<p align="center">
  <a href="https://github.com/Kimtona/math-slides/issues/new?template=bug_report.yml">🐞 Report a Bug</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Kimtona/math-slides/issues/new?template=improvement.yml">💡 Suggest an Improvement</a><br>
  <sub>🎵 Music: <i>Cat Walk</i> by Arulo, from <a href="https://mixkit.co/free-stock-music/cat-walk-371/">Mixkit</a> (<a href="https://mixkit.co/license/#musicFree">Mixkit Stock Music Free License</a>). Not part of this repository's license.</sub>
</p>

## 📦 Installation

Free · No account · Apple Silicon (M1+) · macOS 13+

**[⬇️ Download the latest MathSlides (.dmg)](https://github.com/Kimtona/math-slides/releases/latest)**

1. 📥 **Open** the downloaded `.dmg` and drag **MathSlides** into **Applications**.
2. 🚀 **Launch** it. If macOS shows a warning, click **Done** (not *Move to Trash*).
3. 🔓 **Approve** it in **System Settings → Privacy & Security → Open Anyway**.

<p align="center">
  <img src="docs/readme/macos-open-anyway.png" alt="macOS System Settings, Privacy &amp; Security: the message that MathSlides.app was blocked, with the Open Anyway button (그래도 열기) on the right" width="560">
</p>

4. 🎉 **Done:** from then on, open MathSlides as usual.

- **macOS:** 13 is the lowest version the app is built for. It was actually tested on macOS 26 only (26.6 and 26.7, Apple Silicon); 13 to 15 are expected to work but are untested. If something is wrong there, please [report it](https://github.com/Kimtona/math-slides/issues).
- The warning appears because the app is ad-hoc signed, not notarized. It is a one-time approval per installed version.
- The screenshot is from macOS 26 in Korean; wording differs by version and language (**Done** = 완료, **Open Anyway** = 그래도 열기).
- Standard (non-admin) users are asked for an administrator password when copying to Applications.
- There is no auto-updater. To update, install the newest `.dmg` over the old app (**Replace**). Your files, autosave and preferences are kept.

<details>
<summary>🩺 Troubleshooting</summary>

- **No "Open Anyway" button:** try opening the app once more, then check Privacy & Security again. Managed Macs may block it.
- **"MathSlides is damaged":** use version 1.1.0 or newer (earlier builds had an invalid signature), then verify the download and the installed app. Both commands only read information:

  ```bash
  shasum -a 256 -c SHA256SUMS   # in the folder with the DMG and SHA256SUMS from the release
  codesign --verify --deep --strict --verbose=2 /Applications/MathSlides.app
  ```

  If a check fails, [open an issue](https://github.com/Kimtona/math-slides/issues) with your macOS version and the output.

</details>

## ✨ Features

A local 16:9 slide editor, no account needed. App menus are in Korean; slash commands, LaTeX and shortcuts are language-independent.

**📐 Layouts that keep themselves tidy.** Pick a layout (`/` on an empty spot, or `/two-column` in a text box), fill in the content, and sizes, margins and alignment follow. Drag content between areas, change proportions, or take any element out and place it freely. Marks on a picture or table move with it.

**🖌 One design, nothing to set up.** Every new presentation has the same font, type scale, margins, line spacing, accent color and page numbers. Any text, shape or table can still be styled by hand.

**🤖 Work with an AI assistant.** The app contains `mslides`, a command with which an AI tool on your Mac (Claude Code, for example) can make, edit, check and look at `.mslides` decks. You go on editing the result in the app. MathSlides itself needs no AI API key and no Node.js; the AI tool is separate, and may need its own installation, sign-in or paid plan. **Export → AI용 명령 복사** copies what to tell it. [How it works](docs/ai/README.md)

**🌐 Publish to the web.** **Export → 웹에 게시…** shows the real page first, then puts exactly that on your own free GitHub Pages site. Update it, or take it down, from the same menu. Needs a GitHub account and a one-time sign-in on your Mac. Whatever was public once may stay readable elsewhere, also after you take it down.

📖 [User guide (Korean)](docs/USER_GUIDE.md): first steps, working with AI, publishing step by step

<table>
<tr>
<td width="50%" valign="top"><img src="docs/readme/showcase-equations.png" alt="Slide 'The forward process' with a Definition block, a Remark block, two display equations and a callout"><br><b>🧮 LaTeX &amp; Structured Blocks</b><br>Live vector equations plus Theorem, Definition and callout blocks.</td>
<td width="50%" valign="top"><img src="docs/readme/structure-sections.png" alt="An Outline slide with three numbered sections; the slide list shows the generated 'Part 1', 'Part 2' and 'Part 3' section slides"><br><b>📑 Automatic Contents &amp; Section Slides</b><br>Write the outline once; linked <i>Part N</i> slides are generated for you.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/readme/citation-footer.png" alt="Slide footer before and after: a pasted arXiv URL becomes the short citation 'Deep Unsupervised Learning using Nonequilibrium Thermodynamics, Sohl-Dickstein et al., 2015'"><br><b>📚 arXiv Citations</b><br>Paste an arXiv URL in the footer for a citation and an auto-built References slide.</td>
<td width="50%" valign="top"><img src="docs/readme/theme-colors.png" alt="The Theme color palette with theme colors, standard colors, saved My Colors, and a custom HEX field, over a deck themed navy"><br><b>🎨 Themes &amp; Colors</b><br>Pick one theme color for the whole deck from presets, saved My Colors, or any HEX value.</td>
</tr>
</table>

> ⚙️ **Make MathSlides yours.**
>
> Set the default text sizes with the ⚙️ button in the toolbar. Fonts, shapes and other defaults live in `config.txt`—no restart needed.
>
> `⌘,` → Edit & save → `⌘ + Shift + ,`

<details>
<summary>🔍 More features</summary>

- 📝 **Text:** `#` `##` `###` `####` make headings in the sizes of the deck's design (64 / 40 / 25 / 25, `###` in bold; decks from before 1.4 keep 80 / 50 / 30 / 25); bold, italic, underline, strike, text colors, 6 highlights, inline code, links (`⌘K` or a typed URL), `Tab` / `Shift + Tab` to indent lists, `\| ` for a quote. Font size can also be set per paragraph, word or selection.
- 🖼 **Images and tables:** drag-and-drop or paste images; crop, corner radius, and an optional caption on images and tables. Code blocks support Plain Text / Python / C / Bash.
- 🔷 **Shapes:** rectangle, rounded rectangle, ellipse, line, arrow, block arrow (double-click to type in a shape; long text is fitted down to 16 px), plus emoji with 10 quick emojis and a searchable picker.
- 🧩 **Too much on a slide?** Body text is never shrunk behind your back: choose the compact view, or split the slide. Pictures keep their captions and marks, equations the sentences around them.
- 📐 **Free placement:** alignment guides and snap, align / distribute, z-order, duplicate, nudge. Math has a symbol palette and favorites, and you can color individual symbols of an equation (drag over them, or Shift+← / → from the caret next to it, then use the Text Color palette).
- 🎨 **Style:** a background color per slide; fonts NanumSquare / Pretendard / Noto Serif KR.
- 🎤 **Present and export:** presentation mode, PDF with vector text, editable PPTX with speaker notes ([example PDF](docs/examples/denoising-diffusion-models.pdf)).
- 💾 **Files:** `.mslides` documents, autosave and recovery. If another program changes an open file, the app tells you, and keeps both versions when they conflict. Right-click a slide in the list to add Title, Contents or Thank-you slides.

</details>

## 📝 Slash Commands

Type `/` in a text box, then keep typing to filter. Commands marked ● only appear when `/` is the first character of a line.

| Command | Inserts |
|---|---|
| `/math` | Block equation |
| `/inline` | Inline equation (also `⌘ + Shift + E` or `$$x^2$$`) |
| `/code` ● | Code block |
| `/callout` ● | 💡 Callout |
| `/block` ● | Theorem, Definition and other academic blocks |
| `/image` ● | 🖼 Image from a file |
| `/table` ● | 3×3 table |
| `/todo` ● | ☑️ Checklist item |
| `/divider` ● | Horizontal divider (also `---`) |
| `/bullet` | Bulleted list (also `- `) |
| `/number` | Numbered list (also `1. `) |

Commands for the layout of the slide (also `/` with nothing selected, which opens a chooser with previews):

| Command | Layout |
|---|---|
| `/title` · `/title-left` · `/section` · `/finish` | Title slides, section divider, closing slide |
| `/toc` | Table of contents with generated section slides |
| `/content` · `/two-column` · `/three-column` · `/two-row` | Text |
| `/image-left` · `/image-right` · `/figure` | Picture beside text · large picture |
| `/equation-slide` · `/code-slide` | One equation / code block with its explanation |
| `/compare` · `/result` · `/takeaway` | Two methods and a conclusion · table or chart and a conclusion · one key message |
| `/blank` | No layout |

Extra search words: `/equation` `/latex` `/tex` `/note` `/tip` `/warning` `/theorem` `/definition` `/lemma` `/img` `/photo` `/grid` `/task` `/hr` `/ul` `/ol`.

## ⌨️ Shortcuts

<details>
<summary>Keyboard Shortcuts</summary>

| Action | Shortcut |
|---|---|
| New text box · equation · image | `T` · `M` · `I` (or click an empty spot for text) |
| Rectangle · ellipse · line · arrow | `R` · `O` · `L` · `A` |
| Bold · italic · underline · link | `⌘B` · `⌘I` · `⌘U` · `⌘K` |
| Inline equation | `⌘ + Shift + E` |
| Undo · redo | `⌘Z` · `⌘ + Shift + Z` |
| Copy · paste · cut · duplicate | `⌘C` · `⌘V` · `⌘X` · `⌘D` |
| Nudge (×10) | Arrow keys (`Shift + Arrow`) |
| Bring forward · send backward (to front / back) | `⌘]` · `⌘[` (add `Shift` for front / back) |
| Quick Draw: red highlight box (over anything; `Esc` cancels) | Hold `⌥ + Shift` and drag |
| Disable snapping · preview guides | Hold `⌥` while dragging · hold `Shift` on empty canvas |
| Choose a layout | `/` (nothing being edited) |
| Take an element out of the layout · do not link a mark | Hold `⌘` while dragging |
| Present | `⌘↵` or `F5` |
| Export PDF · PPTX | `⌘P` · `⌘E` |
| Save · save as · open | `⌘S` · `⌘ + Shift + S` · `⌘O` |
| Open config file · apply it | `⌘,` · `⌘ + Shift + ,` |

</details>

## 🔧 Configuration

The **⚙️ button** (right of 이모지) sets the four default text sizes. They are saved as soon as you press Enter or leave the field, and stay after a restart. **기본값으로 되돌리기** resets them.

| Setting | Default | Used for |
|---|---|---|
| 대제목 `#` | 64 px | cover and section titles |
| 제목 `##` | 40 px | slide titles |
| 본문 및 소제목 `###` | 25 px | body text, subtitles, tables, text in shapes; `###` in bold |
| 캡션 | 16 px | captions, sources, slide numbers |

New presentations and content you add from then on use these sizes. Existing content and saved presentations do not change.

Everything is stored in one file, `config.txt`. Edit it to also pick the default font or tune the default look of shapes and images:

1. **`⌘,`** opens `config.txt` in your text editor.
2. Change a value and save.
3. **`⌘ + Shift + ,`** in MathSlides applies it, with no restart.

```ini
# Font
font = NanumSquare

# Text sizes: #, ##, ###, body text (####), captions
heading-1 = 64
heading-2 = 40
heading-3 = 25
body-size = 25
caption-size = 16

# Shapes and images
shape-fill = none
shape-stroke = #000000
shape-stroke-width = 1px
image-radius-preset = 50px
```

`font` can be NanumSquare, Pretendard or Noto Serif KR. A size left at its default follows the open presentation, so slides added to an older deck match it. In a file from before 1.4, unchanged old defaults (80 / 50 / 30) count as today's. Changes apply to new content only, and a mistake in the file is reported while your last working settings stay active.

<sub>Building from source, tests and releases: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).</sub>

## 🗺️ Roadmap

Ideas for future updates:

- 🪟 **Windows Support** — Bring MathSlides to Windows.
- 📝 **Notion → MathSlides** — Turn Notion notes into presentation slides automatically.
- 🏷️ **More Slash Commands** — Add `/badge` and other presentation-friendly blocks.

Have an idea of your own? [Suggest an Improvement](https://github.com/Kimtona/math-slides/issues/new?template=improvement.yml).

---

<p align="center">
  Made with ❤️ for researchers.<br>
  If you find MathSlides useful, consider giving it a ⭐!
</p>

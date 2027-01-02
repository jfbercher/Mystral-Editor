---
title: Customisation Reference
---

## Overview

Mystral Studio reads two optional files at startup. Neither is required: without them, the app runs fine on its built-in defaults.

| File | Purpose |
|---|---|
| `config.json` | Runtime settings: intervals, shortcuts, Pyodide behaviour, export commands, directive registry |
| `custom.css` | Stylesheet overrides, injected after the application stylesheet |

(Where-they-live)=
### Where they live

| Build | Location |
|---|---|
| Web | `src/public/` during development, copied to `dist/` on build; fetched relative to the app's base URL |
| Tauri (macOS) | `~/Library/Application Support/MystralStudio/` |
| Tauri (Linux) | `~/.config/MystralStudio/` |
| Tauri (Windows) | `%APPDATA%\MystralStudio\` |

The desktop build reads **both**: first the `config.json` shipped with the application, which is the one in `src/public/` at the build, then the file in the directory above, which overrides only the keys it names. A project therefore carries its settings with it, and the machine adds what is its own -- a Pyodide path, a font size.

That directory is named after the application's identifier, so renaming the application moves it, and a file left in the old one is read no more. The symptom is a setting that "is not taken into account" while the same file works in the web build.

The defaults live in `src/config-defaults.js`, which is the reference for every key below.

The **Settings** panel has an *Open config.json* button that opens the file for the installation in use, so the paths above rarely need to be typed. In the desktop build it creates the file when it does not exist yet, and opens it in a tab of the editor itself rather than handing it to whatever application opens `.json` — the editor is the only one that knows this file. It is validated as you type against a schema bundled with the application: the keys the configuration accepts are proposed, each is explained on hover, one that does not exist is underlined, and a key whose values form a closed set offers them. The file it writes is the **complete** set of defaults, directive registry included, which is also how it documents itself for any other editor; the hover explanations do not depend on it. Nothing changes until a value is edited. The counterpart is that those values are pinned — a default changed in a later version will not reach a file that names it — so deleting a key is how you go back to following the default. In the web build the file is served with the application and cannot be written from the browser: it opens in a tab for reading, and changing it means editing the file on the server.

The panel's toggles are a different thing: they are remembered per browser, in `localStorage`, and take effect immediately. `config.json` is read once at start-up. **Auto-save** appears among the toggles, seeded from `autoSaveEnabled` below and overriding it once touched.

### How values are merged

`config.json` may contain **any subset** of the keys. It is merged into the defaults *recursively*, so a file naming a single nested key keeps everything else in its section:

```json
{ "export": { "templates": { "pdf": "arxiv_nips" } } }
```

leaves `export.mystPath`, `export.sitePort` and the other templates at their default values. Arrays are the exception: a list in `config.json` replaces the default list entirely, since a partial list is rarely what one means.

An unreadable or malformed `config.json` is not fatal — it is reported in the console and the defaults apply.

---

## Editing and session keys

| Key | Default | Meaning |
|---|---|---|
| `autoSaveEnabled` | `true` | Whether autosave is on when the app starts. The toolbar toggle overrides it for the session. |
| `pastedImagesDir` | `"pasted-images"` | Where an image pasted into a document is written, relative to that document. A folder of its own is what makes cleaning up decidable: in a folder nothing else writes to, *delete what no document refers to any more* can be answered without risk. |
| `autosaveIntervalMs` | `60000` | Delay between two autosaves, in milliseconds. |
| `suspendAfterMs` | `3600000` | How long an inactive tab stays mounted before its editor is suspended to free memory. Its content is restored on reactivation. |
| `checkIntervalMs` | `300000` | How often inactive tabs are checked against the interval above. |
| `recentFilesMax` | `10` | Number of entries kept in the "open a file" dropdown. |
| `defaultFileName` | `"Untitled.md"` | Name given to a document that has never been saved. |
| `foldFrontmatterOnOpen` | `true` | Whether a document opens with its frontmatter folded. This is the starting point only: folding or unfolding one is remembered from session to session and outranks the setting from then on, as the view mode does. |
| `fallbackImage` | a remote placeholder URL | Image shown when a referenced file cannot be resolved. A relative path such as `./assets/image-not-found.png` keeps the app working offline. |
| `captionFontSize` | `"0.9em"` | The type size of figure and table captions, as a length relative to the text they sit under — so it follows the document, the slide and the zoom without being set again. `"1em"` puts a caption back at the size of the body text, which is what it was before this setting existed. A deck may override it with `slides.captionFontSize`, a slide with `% captionFontSize:` at its head, and a single figure or table with the same comment written just above it. |
| `textSizes` | LaTeX's ratios | The ten LaTeX size commands, which exist as roles and as directives (`` {small}`…` ``, `:::{small}`), with the ratio each one means relative to the text around it. Any of the ten may be given another number; a name the table does not know is ignored. It governs the preview and the deck only -- a LaTeX export writes the name, so the document class decides there, and a site reads the stylesheet installed beside the plugins. See [directives and roles](directives-and-roles.md) |
| `topbarScale` | `1` | Size of the buttons in the menu bar, as a multiplier of their usual 40 px. It applies to the buttons alone — their padding, their label and their icon — and to nothing else: the title, the subtitle and the avatars keep their size, and the editing panes keep their room. The bar grows to hold taller buttons; a value below 1 leaves its height alone. Accepted from 0.6 to 3, anything else falls back to 1. The window zoom (Cmd/Ctrl +/−) remains what scales the whole interface at once. |

---

## `shortcuts` — keyboard bindings

| Key | Default | Action |
|---|---|---|
| `shortcuts.save` | `"Mod-Shift-s"` | Save, or Save as… for a document with no file yet |
| `shortcuts.open` | `"Mod-Shift-o"` | Open a file |
| `shortcuts.newTab` | `"Mod-Shift-e"` | New tab |
| `shortcuts.modeDual` | `"Mod-Shift-d"` | Switch to the dual pane |
| `shortcuts.modePreview` | `"Mod-Shift-p"` | Switch to the preview alone |
| `shortcuts.modeInline` | `"Mod-Shift-l"` | Switch to the inline preview |
| `shortcuts.joinLines` | `"Mod-Shift-j"` | Join the broken lines of a passage. Free in the desktop application; in a browser on Windows and Linux, Chrome keeps `Ctrl-Shift-J` for its developer tools |
| `shortcuts.modeHelp` | `"Mod-Shift-h"` | Show the documentation in a pane |
| `shortcuts.bookmarkToggle` | `"Mod-Shift-b"` | Place or remove a bookmark on the current line |
| `shortcuts.bookmarkNext` | `"Mod-Shift-n"` | Go to the next bookmark, cycling |
| `shortcuts.bookmarkPrevious` | `"Mod-Alt-n"` | Go to the previous one. The same letter as the next one, the modifier saying which way: a letter is in the same place on every keyboard layout, where `]` costs two modifiers on a French Mac and `[` cannot be reached at all. |
| `shortcuts.modeSlides` | `"Mod-Shift-m"` | Switch to the slide view. `m` because "slides" has no free initial left; in a browser tab Firefox and Chrome both claim this one, so it only works in the desktop build unless you change it. |

`Mod` is Cmd on macOS and Ctrl elsewhere, following CodeMirror's convention. Modifiers are combined with `-`, for instance `"Mod-Alt-p"`.

These defaults are the same on the three platforms, which is why the inline preview is on `l` rather than the `i` of its name: `Ctrl-Shift-i` opens the developer tools on Windows and Linux, in the webview as in a browser, so the editor never sees it there. One binding that works everywhere keeps `config.json` portable from one machine to the next.

Some keys are still taken by the system, the browser or another application before the editor sees them, and that varies from one setup to the next. If one of these collides with something on yours, change it in `config.json`, which the `Settings` menu at the top left of the editor opens. Two directions worth trying: a letter that nothing claims, or `Alt` in place of `Mod`, which is free more often on Windows. In Firefox, note that `Ctrl-Shift-p` opens a private window.

---

(spellcheck)=
## `sectionTitles` — naming the generated sections

The notes collected from `[^label]` definitions and the bibliography built from the cited keys are appended after the last block of the document. They are generated rather than written, so their headings cannot be typed in the document, and until they could be named they were English whatever the document was.

```json
"sectionTitles": {
  "footnotes": "Footnotes",
  "bibliography": "Bibliography"
}
```

A document overrides either of them from its own frontmatter, with a key of the same name — which is what a document in another language needs:

```yaml
---
sectionTitles:
  footnotes: Notes
  bibliography: Références
---
```

The document has the last word, then `config.json`, then the built-in English — the order `slides:` and `shortCaptions` already follow. mystmd reports the key as one it does not know and ignores it, which is exactly what it is: nothing in an export depends on it.

An empty string is an answer rather than a missing one and drops the heading, which is what a document wants when it writes its own above a `[bibliography]` marker.

Both headings are raw HTML in a generated block, so neither is numbered by the heading numbering nor listed in the table of contents, which shows what the author wrote.

## `docsUrl` — where the Documentation view points

```json
"docsUrl": "https://mystral-studio.readthedocs.io/en/latest/"
```

The Documentation button, and `Mod-Shift-h`, show that address in a pane — the same kind of pane as the MyST site, and a separate view from it, so reading the documentation takes nothing from a site that is being served.

Point it at a local build to read the pages without a network: `myst start` in the editor's `docs` folder gives an address on `localhost`, which the editor's security policy already allows. Any other host has to be added to `frame-src` in `src/index.html`, and some sites refuse to be shown in a frame at all, giving no error when they do — the pane carries a line offering to open the address in the browser, which is the way out in that case.

## `spellcheck` — the language of the spell checker

| Key | Default | Meaning |
|---|-------|---|
| `spellcheck.language` | `"en_US"` | The dictionary used when a document declares no language of its own. |

A document's frontmatter wins over this:

```yaml
---
title: Transformée de Fourier
language: fr
---
```

The language in use is decided in three steps, in this order: **what you chose in the status bar** for this document, else **what the document declares** in its frontmatter `language:`, else this setting. Clicking the dictionary's name at the foot of the window lists what is installed and lets you pick one; that choice is remembered per file in this browser, and *Forget this choice* returns to the document's own language. It is deliberately not written into the file: what belongs to the work is its `language:`, which travels with it and can be set once for a whole project in `myst.yml`.

A dictionary shipped with the application must also be named in `dictionaries/index.json` beside the others, since an HTTP folder does not list itself; the ones you install yourself, in the configuration folder, are found by reading it.

The value is the dictionary's name. A bare language tag is enough: `fr` is looked up as `fr_FR`, which is what the folder is called, and `en` as `en_US`, since there is no `en_EN`. In the desktop application, a bare tag also finds whichever region is in fact installed for it, so `en` will pick up an `en_GB` if that is the only English dictionary there; when several are, the usual region wins. The language is also inherited from the project, being read from the effective frontmatter.

**Adding a language.** `en_US` ships with the application. Any other is a folder in the configuration directory, see [](#Where-they-live), beside `config.json` and holding the two files of a hunspell dictionary:

```
dictionaries/fr_FR/fr_FR.aff
dictionaries/fr_FR/fr_FR.dic
```

A site collecting dictionnaries is [https://github.com/wooorm/dictionaries/](https://github.com/wooorm/dictionaries/). 

The configuration folder is looked at first, so a bundled language can also be replaced by a dictionary you prefer. Hunspell dictionaries are what LibreOffice and Firefox use, and are packaged for every language of any size.

A document declaring a language nobody has installed keeps the checking it had rather than losing it, and the browser console says which dictionary was missing. Note that the configuration folder is read by the desktop build only; in a browser, the dictionaries served with the application are all there is.

---

## `pyodide` — executable code cells

:::{table} 
:label: 

| Key | Default | Meaning |
|---|-----------|---|
| `pyodide.offline` | `"auto"` | Where the Pyodide runtime and its packages are loaded from. `"auto"` uses the copy installed from Settings when there is a complete one, and the CDN otherwise; `"never"` keeps the CDN whatever is on disk, which is what one wants while testing a new version. Note what this key does **not** hold: whether a local copy exists. That is the state of a folder, and the folder answers it — a flag here would go on saying "installed" after the folder was emptied, after a half-finished download, or after an application update moved to another version of Pyodide. |
| `pyodide.offlinePackages` | `[]` | Packages to download with the offline install, beyond numpy, matplotlib and the helpers. Dependencies are resolved from Pyodide's own lock, so naming `pandas` brings what pandas needs. Nothing *needs* naming here: the folder completes itself as packages are used, at any depth, including through `micropip.install` — see below. This list is what makes a machine ready **before** it goes offline, which is the point on a classroom machine, or a laptop about to travel. |
| `pyodide.resetCwdOnRun` | `false` | `false` keeps notebook behaviour: the working directory persists from one cell to the next, so a cell may `os.chdir()` and the following ones stay there. `true` resets to `/local` before every run, which makes each cell reproducible in isolation at the cost of that continuity. |
| `pyodide.figureWidth` | `""` | Default width of the matplotlib figures a cell produces, as a CSS length (`"60%"`, `"20em"`, `"480px"`). Empty leaves each figure at its natural size, bounded by the width of the cell. A cell overrides it with its own `:figwidth:` option. |
| `pyodide.keys.run` | `"Shift-Enter"` | Run the current cell. |
| `pyodide.keys.insertBelow` | `"Mod-Shift-Enter"` | Insert an empty cell below the current one. |
| `pyodide.keys.inspect` | `"Alt-v"` | Open the variable window. |
| `pyodide.keys.clear` | `""` | Clear the current cell's output. |
| `pyodide.keys.runAll` | `""` | Run every cell of the document. |
| `pyodide.keys.clearAll` | `""` | Clear every output. |
| `pyodide.keys.restart` | `""` | Restart the kernel, clearing all variables. |
| `pyodide.keys.deleteCell` | `""` | Delete the current cell. |
| `pyodide.keys.editSource` | `""` | Inline preview only: show this cell as its markdown source (Escape comes back). |
| `pyodide.keys.toggleInput` | `""` | Fold this cell's code away, or back |

### Python without a network

Settings offers **Install Python for offline use**: about 50 MB — the Pyodide runtime, its standard library, and one wheel per package of the default set with its dependencies, seventeen in all. Without it, a cell needs the network on every run, and a machine in a classroom or behind a firewall executes nothing at all.

It lands in `<appDataDir>/pyodide/<version>/`, an exact mirror of the CDN directory, flat. Each wheel is checked against the `sha256` the distribution's own lock file gives; the core files, for which the lock says nothing, are checked for being non-empty and, for the WebAssembly module, for carrying its magic number — enough to catch a proxy that served an error page with a 200.

A file named `complete.json` is written **last**, and it alone says the install is usable. An interrupted download therefore leaves a folder that is never mistaken for a cache, and starting again skips whatever is already verified rather than fetching forty megabytes twice. A new version of Pyodide is a new folder; the old one can be removed from the same button.

One thing about this needs saying, because it is the opposite of what a cache usually does. `indexURL` is a single base: once it points at the local folder, Pyodide resolves **every** wheel of its own distribution there, and nowhere else. Being *known* to Pyodide is therefore what deprives a package of the network — `micropip.install("bokeh")` returned without a word and the import after it failed, advising the reader to run the call they had just run, while `micropip.install("labquiz")`, which Pyodide has never heard of, went to PyPI and worked.

So the folder fills itself as it is used, and `micropip.install` is where that had to be arranged. It is never allowed to ask for a distribution wheel: each round installs with `deps=False`, reads what the package declares from the metadata just written — the real list, for the version actually installed, with no network and no second resolver to disagree with micropip — places and loads the distribution ones, and keeps the PyPI ones for the next round. A chain from PyPI to PyPI to the distribution is therefore covered at any depth. A cell's `:packages:` is completed the same way, before loading.

The reason for that detour is worth recording, since the symptom was bewildering. Asked for a wheel that is not in the folder yet, the asset protocol answers 404 — and on macOS and Linux the webview keeps that 404 for the rest of the session. Writing the file a moment later changed nothing: the next request was served the cached refusal, the integrity check failed on a file that was plainly complete, and only restarting the application cleared it. Windows never showed it, serving the same protocol over http, where a 404 without cache headers is not stored. Hence the rule: do not repair the cache, never create the 404.

When a wheel cannot be fetched — no network, usually — the reason is said at that point rather than left to the next line to discover.

It is usually quicker as well, though the honest claim is narrower than it looks. The gain is certain on a first run, after an application update, and whenever the webview's cache has been evicted — which 37 MB of wheels makes likely. Just after an online session it is close to nothing, the webview serving the very same files from its own disk cache; and the integrity check Pyodide runs on every wheel is paid either way. What does disappear for good is the variance: no network latency, no slow CDN, and no thirty machines of a classroom asking jsDelivr for numpy in the same minute. The console says which base was used and how long the runtime took to be ready, so the comparison can be made rather than assumed.

To set up several machines without each one downloading, install on one and copy that folder to the same place on the others: nothing in it is machine-specific.

:::



Which Python namespace a document's cells run in is not set here: it belongs to the document, through the `python:` key of its frontmatter (`shared`, `isolated`, or a group name). A project can still set it once for all of its documents, in the `project:` block of its `myst.yml`. See [executable-content](executable-content.md).

These shortcuts apply only while the cursor is inside a code-cell editor, and they take precedence there over the editor's own bindings: giving one a key the editor already uses, `"Mod-s"` for instance, shadows it inside cells. An empty string means the action has no shortcut. A binding CodeMirror cannot parse is reported in the browser console and dropped, so a typo costs that one shortcut rather than the cell's whole keymap.

`Tab`, which accepts a completion or indents, and the arrow keys that move between cells are not configurable.

[executable-content](executable-content.md) describes what each action does, and the rest of the code-cell machinery.

---

## `slides` — the slide view and the slide export

One section for both, deliberately: the view, the fullscreen presentation and the export read the same settings and the same cut, so that what is rehearsed is what is projected.

| Key | Default | Meaning |
|---|-------|---|
| `slides.width` | `1280` | Nominal width of a slide, in pixels. A CSS length is accepted too — `20cm`, `960pt` — and resolved to nominal pixels; a percentage or a viewport unit is refused, with a line in the console, since a nominal slide may not depend on the window it is read in. |
| `slides.height` | `720` | Nominal height, read like `width`. `1280×720` is 16:9; set `1024×768` for 4:3. |
| `slides.fontSize` | `28` | Size of the text on a slide, in pixels **of the nominal slide** (a CSS length such as `24pt` is accepted and converted, as it already was on a single slide) — so it means the same in a half-width panel and on the projector. Everything on a slide is sized in em, so this one value scales headings, lists, maths and code together. Roughly 15 lines of body text fit at 28, 11 at 36. |
| `slides.padding` | `"48px 56px"` | The margin inside a slide, as a CSS padding shorthand. It is the space above the header and below the footer as much as around the body, since both sit inside it. |
| `slides.ruled` | `0` | Lines to write between on a slide, as a count down its writing area rather than a spacing — twelve lines mean the same thing at any size of screen. Zero is no guide, which is the default, a blank slide being as often a diagram as a paragraph. A deck that sets it gets a guide on the slides the annotation palette's **+** creates; any slide says `% ruled: 12` or `% ruled: 0` for itself, and `% lines:` is taken as the same word. Drawn by the stylesheet and printed with the slide: nothing enters the document but the comment, which mystmd drops from every output. |
| `slides.ink` | `{color: "#e03131", width: 4, pen: true}` | What a pen writes with on a projected slide: colour, and width in pixels **of the nominal slide**, so a line keeps its weight relative to the text at any size of screen. Also accepted flat, as `inkColor`, `inkWidth`, `inkPen` and `inkPalmSize`. `palmSize` is how wide a touch has to be, in screen pixels, before it is a hand resting rather than a hand writing — 90 by default, against some 63 for a fingertip and 125 to 146 for a palm, measured on an iPad; it matters most in the annotation mode, where touches may draw at all. `palette` and `widths` are what the palette offers under a tap on the write button — six colours and three weights by default — `eraser` is how wide the Pencil's eraser end bites, in pixels of the nominal slide (14 by default), `smooth` is how much of each sample of the pen is believed against what is already drawn — strokes are written down to a tenth of a pixel of the nominal slide, which is what gives this setting something to work with: at whole pixels the rounding of each point is half a pixel of direction on a two-pixel step, more tremor than any filter removes, and the setting measured as doing nothing at all — 0.45 by default, which measured on a slow arc takes the wobble from 40 degrees a segment to 11 at the cost of a seventh of a frame of lag; 0.25 is smoother and begins to be felt at the tip, 1 writes the samples as they come, and a value outside that range is brought back into it rather than refused, so `0` asks for as smooth as it goes and not for the default — and `button` shows or hides the write button in the corner of a projection — shown by default on every machine, since the palette hangs from it and it is the only visible way in. `pen` says whether a talk opens with the pen ready — true by default, so picking one up and writing asks for nothing first; `pen: false` opens a projection nobody can write on by accident, and the palette or `a` then takes the pen up. `touch: true` gives a finger the pen's rights, for a deck shown where there is no pen to hold; left false, a finger navigates whatever tool is in hand. `fit` is how far the line written down may stand from the line drawn, in pixels of the nominal slide: a stroke is drawn live as one curve per sample, which a pen needs and a file does not, and at the lift it is refitted with as few curves as this allows — 0.6 by default, which on ten seconds of tight cursive turned 421 curves into 77 and 10.8 kB into 2.9 kB while moving the line by at most 0.8 px, `0` to keep every sample as it was drawn. `margin` is the share of the pane's width down each side that always turns the page. The band the panorama occupies, where a deck asked for the four tap zones, is kept from the ink in the same way, at its own height rather than this share — a twentieth by default, nothing written there whatever tool is in hand, `0` to give the whole slide to the tool. |
| `slides.inkDebug` | `false` | A panel of numbers over the projection: the pen's events, what became of them, and what the deck's own machinery did between two strokes. For a device with no console; take it out afterwards. |
| `slides.header` | `""` | A line across the top of every slide, in three parts separated by `\|`: left, middle, right. Empty means none, and costs no space. |
| `slides.footer` | `""` | The same, across the foot. |
| `slides.headerStyle` | `""` | CSS declarations applied to the header — `"font-size: 18px; color: #888; border-bottom: 1px solid #ddd"`. |
| `slides.footerStyle` | `""` | The same, for the footer. |
| `slides.background` | `""` | The slide's background, as any CSS colour. Empty follows the theme. |
| `slides.progress` | `true` | Fill the footer — or the header, when a deck has no footer — to the share of the deck already shown, as a progress bar that costs no height. `false` turns it off. A deck with neither line shows none. |
| `slides.progressColor` | `""` | The fill of that bar, as any CSS colour. Empty uses a translucent blue, chosen so a line written over it stays readable; a solid colour reads more sharply when the furniture carries no text. A `headerStyle` or `footerStyle` that sets a background wins over both, being applied inline. |
| `slides.slideTop` | *unset* | Shifts the content of every slide vertically, in pixels; negative pulls it up, which is what tightens the air left above a title or a first list. It adds to the padding rather than replacing anything, so unset — or `0` — nothing moves, and it works whatever a slide starts with. A slide can override it with `% slideTop:`. |
| `slides.captionFontSize` | *unset* | The caption size on a slide, same lengths as `captionFontSize` above. Empty leaves the document's own, which is the point of having two: a slide read from the back of a room often wants its captions smaller than a page does. |
| `slides.verticalAlign` | `"top"` | Where the content sits in the box: `"top"` or `"center"`. |
| `slides.cellFontSize` | `18` | Size of a code cell's text on a slide, same nominal pixels as `fontSize`, and the same lengths accepted. Separate because a cell's stylesheet is written in rem, which is rooted at the document rather than at the slide, so it cannot follow the prose on its own. |
| `slides.cutAtHeading` | `0` | Also start a slide at every heading of this level or above — `2` cuts at `h1` and `h2`. `0` means only the explicit markers cut. |
| `slides.marker` | `"both"` | Which spelling cuts a slide: `"both"`, `"plus"` (only `+++`) or `"dash"` (only `---`). Slide cuts only — `----` and `++++` are always fragments. |
| `slides.tapZones` | `{who: "touch", how: "two"}` | The tap zones of a deck being shown, as two keys. `who`: `touch` (a finger or a pen), `all` (a mouse too), `none`. `how`: `two` -- left is *back*, the rest *forward* -- or `four`, which adds the top band, opening and closing the panorama, and the bottom right corner, which tapped twice leaves the talk. A deck may set either in its own `slides:` block and keeps the project's answer to the one it leaves out; `tapZones: all full` is read as a shorthand for both |
| `slides.transition` | `"slide"` | How one slide gives way to the next while presenting: `"none"`, `"fade"`, `"slide"`, `"slideUp"` or `"zoom"`, optionally followed by a duration on the same line — `"fade 700ms"`, `"slideUp 1.2s"`, or a bare number read as milliseconds. 450ms without one, clamped to 3s. An unknown name falls back to `"slide"`. |

A document can override any of these for itself with a `slides:` block in its frontmatter — geometry and type size usually belong to the deck rather than to the installation. How large the slides are *drawn in the pane* is neither: that is `Ctrl`/`Cmd` and the wheel, remembered across sessions, and it is kept separate on purpose, since enlarging the text would change what fits on a slide and the view would stop agreeing with the projector. See [slides](slides.md).

A slide is laid out at its nominal size and then optically reduced to fit whatever panel it is shown in. That is the reason the size is a setting rather than the panel's width: a preview that reflowed to the panel would show text wrapping differently from the projector, and would report an overflow where there is none, or miss one — which is worse than having no preview.

---

## `export` — export menu (Tauri only)

This section drives the 📦 menu, which shells out to `myst` and therefore exists only in the desktop build.

| Key | Default | Meaning |
|---|-------|---|
| `export.mystPath` | `"myst"` | Command used to invoke mystmd — a path, or a whole command line such as `npx myst`. Commands run through a **login shell**, which reads `/etc/profile` and `~/.profile` but not `~/.zprofile` or `~/.zshrc`, and an application launched from the desktop inherits no terminal environment: the bare name then fails. Leaving this empty is fine — on macOS and Linux the editor looks for mystmd the first time a command is not found and writes what it finds here. On Windows there is nothing to look for: an application started from the desktop inherits the user's PATH from the registry, and the bare name works. When the value is an absolute path, its directory is placed at the head of the PATH before mystmd runs: `myst` is a node script whose shebang resolves `node` through the PATH, so a myst found in one installation would otherwise run under whichever node the login shell happens to see — a mismatch that surfaces as an obscure failure deep inside mystmd rather than as a version error. |
| `export.mystSearchPaths` | `[]` | Extra absolute paths, globs allowed, added to the places searched for mystmd. macOS and Linux only. |
| `export.nodePath` | `""` | Interpreter mystmd must run under. `myst` is a node script whose shebang resolves `node` through the PATH, and the PATH of a login shell is not the one a terminal shows: a myst installed by pip or pipx in `~/.local/bin`, or by Homebrew beside a node the login shell never reaches, then reports `Node.js (node) is required to run MyST, but could not be found`. Leave this empty: the first time myst says so, the editor looks for the **newest** node on the machine — several are usually installed, and the oldest is often the one found first — and records it here. `export.nodeSearchPaths` adds to the places looked at. If the newest node on the machine is older than 22, the editor says so instead of using it: mystmd's own check accepts 18, but a node 20 builds well enough to look healthy and then dies in the site server with an error naming neither Node nor a version. Beware in particular of the node mystmd offers to install for itself when it finds none — it has been seen to install a 20.0.0, below its own requirement. Not used on Windows. |
| `export.beamerScale` | `1` | How much larger than the deck the Beamer export sets its type. `1` keeps the deck's own proportions — the conversion goes through the width, a 1280px slide becoming Beamer's 160mm, so a pixel is worth 0.356pt and type that fills a slide on screen is the same share of the page on paper. LaTeX sets more tightly than a browser, with less leading and closer lists, so the same content leaves the page emptier than the slide was. Whether that wants correcting is a judgement about the room rather than a measurement: `1.25` is a reasonable place to start if the pages look half empty. It multiplies the type sizes and the lengths written in pixels; a nudge written in `em` is relative on both sides and is left alone. |
| `export.beamerVspace` | `false` | Whether the deck's `% slide-vspace` nudges are carried into the Beamer export. They are not by default, and the reason is not a matter of scale: a nudge is written against the slide view's own spacing, where a chunk is a flex column whose margins do not collapse — a paragraph's bottom margin and the next block's top margin add up, and a `-1em` is what cancels that addition. LaTeX never made it, two paragraphs there being a narrow `\parskip` apart, so the same nudge lands on spacing that is already tight and takes a whole line out of it. How many were left out is said in the message at the end. |
| `export.pdfViaTex` | `true` | Produce a PDF by exporting LaTeX, rewriting it (see `postProcessTex`) and running the LaTeX chain here. `myst build --pdf` goes from Markdown to PDF through a `.tex` the editor never sees, so the coloured boxes, the restored proof labels and the injected `\label{}` cannot reach the PDF any other way. The document must then declare a **`tex`** export rather than a `pdf` one — the editor offers to add it, with the template configured for PDF — and a LaTeX installation is required. Set to `false` to let mystmd build the PDF itself, unstyled. |
| `export.pdfCommand` | jtex's own command | Command run on the `.tex` to produce the PDF, in the folder holding it. `{file}` is replaced by the file name and `{engine}` by the engine the template asks for in its `template.yml` — the same `build.engine` jtex reads — falling back to `-xelatex`, jtex's own default, when the template asks for none. The command itself is jtex's, so a document that built under mystmd builds here the same way. Being JSON, inner quotes must be escaped: `-latexoption=\"-shell-escape\"`. |
| `export.latexPath` | `""` | Full path of the program `pdfCommand` names, `latexmk` by default. The same blind spot as `nodePath`, and a worse one to read: a desktop application does not inherit a terminal's PATH, so the LaTeX chain is found in development and missing from a bundled build — and since a run that never started leaves no `.log`, the editor used to quote the one an earlier build had left behind. Leave this empty: the editor looks where TeX distributions install — MacTeX's `/Library/TeX/texbin`, MacPorts, Homebrew, a TeX Live installed by its own installer, the distribution's own packages — then asks an interactive shell, and records what it finds here. `export.latexSearchPaths` adds to the places looked at. The directory found is put at the head of the PATH rather than substituted into the command, because latexmk in turn runs `xelatex`, `biber` and `kpsewhich` by name and they are its neighbours. A recorded path that no longer resolves — what upgrading TeX Live to the next year leaves behind — is dropped and looked for again. Not used on Windows. |
| `export.postProcessTex` | `true` | Rewrite the `.tex` produced by a LaTeX export. Admonitions become coloured boxes carrying their kind and their `:label:`, labels of the proof family that mystmd lowercased are put back as the author typed them — without which a cross-reference resolves to `??` — and a blank line is added after a closing environment, which mystmd runs straight into whatever follows. The rewrite only happens when the source and the `.tex` can be matched beyond doubt: the admonitions of one must line up with the `framed` environments of the other, titles included. Otherwise the file is left exactly as mystmd wrote it and the reason is shown, because rewriting in the wrong places is worse than not rewriting. Only `.tex` exports are concerned: a PDF is produced by mystmd from a `.tex` the editor never sees. |
| `export.admonitionColors` | one colour per kind | Colour of each admonition kind in a LaTeX or PDF export, as an `RRGGBB` hex string (a leading `#` is accepted). mystmd draws every admonition as the same grey box — the kind the author wrote exists in its syntax tree but is never read when it writes LaTeX — so the editor rewrites them as coloured boxes after the export. The frame takes the colour and the background a 6 % tint of it. Keys: `attention`, `caution`, `danger`, `error`, `hint`, `important`, `note`, `seealso`, `tip`, `warning`, and `plain`, used for a generic `{admonition}` with no title. Only the keys you give are changed; a value that is not a six-digit hex colour is reported in the console and the default kept. |
| `export.shortCaptions` | `false` | What `\listoffigures` and `\listoftables` print beside each number. mystmd writes every caption as `\caption[]{…}` — an explicit *empty* short caption — so the lists come out as a column of numbers with nothing beside them; the export removes the empty brackets, and LaTeX falls back on the full caption. A figure or a table can declare its own short form with a `% shortcaption: …` comment written after its caption, which always wins. This key asks for one to be computed for the rest: `"sentence"` keeps the first sentence, a number is a budget in characters — the first sentence if it fits, otherwise the last whole word before the budget followed by an ellipsis — and `false` prints the caption in full. A caption that offers no safe place to cut is left whole whatever the setting: the short caption is a separate argument and has to stand on its own, braces balanced and no half-opened `$…$`. A document overrides it for itself with a `shortCaptions:` key in its frontmatter, and a project with the same key in its `myst.yml` — mystmd reports both as an extra key it ignores, as it does for `slides:`. An unrecognised value is reported and the captions printed in full. |
| `export.sitePort` | `3000` | Port used by `myst start` for the local site preview, and the port the browser is opened on. |
| `export.templates.pdf` | `""` | myst template written into the document's `exports:` frontmatter when the editor creates the entry. |
| `export.templates.docx` | `""` | Same, for Word exports. |
| `export.templates.tex` | `""` | Same, for LaTeX exports. |

An empty template emits no `template:` line at all, which is what myst itself does: it ships no default template for any format. Naming one applies it to the entries the editor creates from then on; entries already present in a document are never rewritten.

```json
{
  "export": {
    "mystPath": "/opt/homebrew/bin/myst",
    "sitePort": 4000,
    "admonitionColors": { "note": "1B6B50", "warning": "C8800F" },
    "templates": { "pdf": "arxiv_nips", "docx": "curvenote" }
  }
}
```

Two conditions must hold before a file can be exported, and myst provides neither by default: a project (`myst.yml`) beside the document, and an `exports:` entry for the wanted format in its frontmatter. When either is missing the editor says so and offers to set both up — `myst init --site --write-toc` in that folder, then the frontmatter entry — rather than doing it silently.

---

## `data_directives` — extending the directive registry

`data_directives` adds to, or overrides, the built-in table that tells the editor how each MyST directive is labelled and numbered. Entries are merged over `BUILTIN_DIRECTIVES`, so naming an existing directive replaces its definition and any other name adds one.

| Field | Meaning |
|---|---|
| `kind` | Counter the directive shares. Directives with the same `kind` are numbered in one sequence. |
| `label` | Human-readable name used in cross-references ("Figure 3", "Table 2"). |
| `numbered` | Whether instances receive a number. |
| `caption` | Where the caption comes from: `"arg"` (the directive argument), `"body"`, or `"both"`. |
| `argIsLabel` | When true, the directive's argument is its label rather than its caption. |
| `reference` | When true, the directive's argument names another target rather than being a caption — the `solution` case, which takes the number of the exercise it answers. |
| `refJoiner` | Read on the `solution` entry only: the word between the two names in a reference, *Solution **to** Exercise 1*. Defaults to `"to"`. |

```json
{
  "data_directives": {
    "definition": { "kind": "definition", "label": "Definition", "numbered": true, "caption": "arg" },
    "figure":     { "kind": "fig", "label": "Fig.", "numbered": true, "caption": "body" }
  }
}
```

> **Note.** The key is `data_directives`. A block named `directives` is read by nothing and silently ignored.

---

(custom_css)=
## `custom.css` — stylesheet overrides

`custom.css` is injected after the application stylesheet, so any rule or variable defined there wins. The active theme is exposed as a `data-theme` attribute on `#myst-css-namespace`, which gives a stable hook for per-theme overrides:

```css
/* Both themes */
#myst-css-namespace {
  --tok-comment: #999999;
}

/* Light theme only */
#myst-css-namespace[data-theme="lightTheme"] {
  --tok-keyword: #8b008b;
}

/* Dark theme only */
#myst-css-namespace[data-theme="darkTheme"] {
  --tok-keyword: #ff99cc;
}
```

The full list of CSS variables — syntax tokens, UI colours and Pyodide cell chrome — is documented separately in [myst-editor-css-variables.md](myst-editor-css-variables.md).

---

## A complete example

```json
{
  "autosaveIntervalMs": 120000,
  "recentFilesMax": 15,
  "fallbackImage": "./assets/image-not-found.png",
  "shortcuts": { "save": "Mod-s" },
  "pyodide": { "resetCwdOnRun": true },
  "export": {
    "sitePort": 4000,
    "templates": { "pdf": "arxiv_nips" }
  },
  "data_directives": {
    "definition": { "kind": "definition", "label": "Definition", "numbered": true, "caption": "arg" }
  }
}
```

Every other key keeps its default.

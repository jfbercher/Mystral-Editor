---
title: Tutorial -- writing a document with Mystral Editor
subtitle: Mystral Editor
authors:
  - jfbercher
  - with a draft by Claude code
date: 2026-12-12
---

This is a guided path rather than a reference. It starts with an empty file and ends with a document that carries numbered figures, cross-references, a bibliography, executable Python, a deck of slides and an export -- in that order, because that is roughly the order in which one needs them. Each step is short and self-contained: follow them in sequence the first time, and come back to a single one later.

Its companion is [the syntax overview](syntax-overview.md), which lists the constructions by family rather than by the order of use. When this tutorial says *write a figure*, the overview says *everything a figure can take*. The deeper notes -- [directives and roles](directives-and-roles.md), [executable content](executable-content.md), [slides](slides.md), [export](export.md) -- are the layer below that, and are linked where they apply.

MyST itself is documented at [mystmd.org/guide](https://mystmd.org/guide/). Everything written there about the language is true here; what this editor adds on top of it is what these pages describe.

## 1. The editor in three minutes

Install the application from the [Releases page](https://github.com/jfbercher/Mystral-Editor/releases) and open it; the [getting started](getting-started.md) page covers the warning macOS and Windows show for an unsigned application. Then **File -> New**, and save the file somewhere of its own -- a folder per document, since the pictures you paste, the bibliography, the exports and the project file will all want to live beside it.

The same document can be looked at in six ways, chosen from the group of buttons at the top left: the source alone, the rendering alone, the two side by side (`Mod-Shift-d`), the rendering drawn *on* the editor's lines (`Mod-Shift-l`), the document cut into slides (`Mod-Shift-m`), and the published site when one is being served. `Mod` is Cmd on macOS and Ctrl elsewhere.

Start in the dual pane. It is the mode in which this tutorial is easiest to follow: you type on the left and see the answer on the right, and the two panes keep their scrolling in step. The bar between them is a handle -- drag it to give one pane more room, and click the small mark that appears on it to go back to an even split.

:::{figure} figures/demo.gif
:name: tut-demo
:width: 95%

The editor in its dual-pane mode: source on the left, live rendering on the
right.
:::

Two habits are worth taking on the first day. A line that begins with `%` is a **comment**: it is not rendered at all, and `Mod-/` comments or uncomments the line or the selection. And the **outline**, in the left panel, is not only a map: a heading can be dragged in it to move the whole section, text and subsections included.

## 2. Plain text first

MyST is Markdown before it is anything else, so the first page needs nothing you do not already know:

```md
# The discrete Fourier transform

A short paragraph, with *emphasis*, **strong emphasis**, `inline code`,
a [link](https://mystmd.org), ~~a correction~~ and ==a highlight==.

- a list
- another item
  - and a nested one

1. ordered
2. and so on

> A quotation.
```

Three of those are MyST's rather than CommonMark's: `~~struck out~~`, ~~struck out~~, `==highlighted==`, ==highlighted==, and **definition lists**, written in the Pandoc spelling:

```md
Fourier series
: A decomposition of a periodic function into harmonics.
```
Fourier series
: A decomposition of a periodic function into harmonics.

Mathematics is written as in LaTeX -- `$e^{i\omega t}$` $e^{i\omega t}$ inline, and `$$ ... $$` for a display -- and rendered by KaTeX as you type.

```md
$$
X(f) = \int_{-\infty}^{+\infty} x(t)\, e^{-2i\pi f t}\, \mathrm{d}t
$$
```

$$
X(f) = \int_{-\infty}^{+\infty} x(t)\, e^{-2i\pi f t}\, \mathrm{d}t
$$

:::{figure} figures/equations.gif
:name: tut-equations
:width: 95%

Writing mathematics: the rendering follows the source as it is typed.
:::

## 3. The frontmatter

At the very top of the file, between two lines of three dashes, a YAML block describes the document. It is rendered as a bibliographic header, and it is where most of the settings in this tutorial end up:

```yaml
---
title: The discrete Fourier transform
subtitle: Lecture 3
authors:
  - name: A. Author
    affiliations: Université Gustave Eiffel
date: 2026-12-12
numbering:
  headings: true
  figure: true
  equation: true
---
```

The block is validated as you type, against a schema that knows the whole of the mystmd frontmatter as well as the keys this editor adds (`python`, `slides`, `css`, `shortCaptions`, `captionFontSize`, …): an unknown key is underlined, hovering over one says what it is for, and completion proposes what may appear where the caret is.

A set of documents that share their settings should not repeat them. The shared block belongs to the **project file**, a `myst.yml` beside the documents, and every document of the project inherits it:

```yaml
version: 1
project:
  numbering:
    headings: true
    figure: true
  exports:
    - format: pdf
      template: arxiv_nips
  extends: ../shared/common.yml
```

Lists are combined, objects deep-merged, and a document's own frontmatter wins over what it inherits. `extends:` chains that project file to one or more shared YAML files, up to five levels deep -- but it belongs to the project file alone. Written in a **document's** frontmatter it is not a MyST key: mystmd accepts it in `myst.yml` only, so the editor ignores it too, with a message in the browser console, rather than let the preview disagree with the build. See [project-frontmatter-extends](project-frontmatter-extends.md).

:::{figure} figures/front-matter.gif
:name: tut-frontmatter
:width: 95%

A frontmatter inherited rather than repeated, and a numbering counter switched
on and off in it.
:::

## 4. Directives: the one piece of syntax to learn

Everything beyond plain markdown -- figures, tables, admonitions, theorems, code cells, grids -- is written as a **directive**: a named block with an optional argument on its first line, optional `:options:` immediately after, then a blank line and its content.

```md
:::{note} An optional title
:class: dropdown

The body of the admonition. It is ordinary MyST, so it may hold anything,
including another directive.
:::
```
:::{note} An optional title
:class: dropdown

The body of the admonition. It is ordinary MyST, so it may hold anything,
including another directive.
:::

Two things are worth getting right from the start, because almost every mistake with directives is one of them.

**The number of colons says the nesting.** A directive written with three colons may contain one written with three colons only if the outer one uses more. The rule to remember: *the outer block always has more colons than the inner one*.

```md
::::{important} Nesting

:::{note} Inside
Content.
:::

::::
```

**The options stop at the first line that is not one.** Option lines are the lines beginning with a colon, immediately under the first line, with no blank line between them. A blank line ends them, and so does any line that does not start with a colon.

A fenced spelling (` ```{note} `) exists and is what notebooks use; it cannot nest, and it has nowhere to put an option that takes a value. Prefer the colons.

Typing `:::{` opens the completion, which lists the directives the editor knows; the same happens for `:` on an option line and for `` {`` on a role. See [completion](completion.md).

## 5. Figures, tables, and their numbers

This is the heart of the matter for a course or an article, so it is worth a careful read.

A figure is a picture, a caption, and a label:

```md
:::{figure} figures/spectrum.png
:label: fig-spectrum
:width: 70%
:alt: Amplitude spectrum of the measured signal

The amplitude spectrum of the measured signal, with the fitted envelope.
:::
```

`:width:` takes any CSS length -- `300px`, `4em`, `70%` -- and is honored as written, so a wide diagram may legitimately exceed the column with `:width: 120%`. For `:height:`, use an absolute unit.

:::{figure} figures/spectrum.png
:label: fig-spectrum
:width: 25%
:align: center
:alt: Amplitude spectrum of the measured signal

The amplitude spectrum of the measured signal, with the fitted envelope.
:::

A table is the same shape, around a markdown table:

```md
:::{table} Measured values
:label: tbl-values

| Frequency | Amplitude |
| --- | --- |
| 50 Hz | 1.00 |
| 100 Hz | 0.43 |
:::
```

`{list-table}` and `{csv-table}` are there for tables that are painful to write by hand, and a `{csv-table}` reads its body exactly as mystmd does, down to the answers on a quoted separator or a newline inside a field.

:::{table} Measured values
:label: tbl-values
:align: center

| Frequency | Amplitude |
| --- | --- |
| 50 Hz | 1.00 |
| 100 Hz | 0.43 |
:::

An equation gets a number by being given a label:

```md
$$
X(f) = \int x(t)\, e^{-2i\pi f t}\, \mathrm{d}t
$$ (eq-dft)
```

**Now the point of all this.** Figures, tables, equations, sections, theorems and exercises are numbered automatically, and every one of them can be pointed at from anywhere in the document:

```md
As [](#fig-spectrum) shows, the envelope follows equation [](#eq-dft).
See also {numref}`tbl-values` and {ref}`fig-spectrum`.
```

After a `(#` a menu of all possible completions in the document popups automatically. 
A `[](#label)` link with no text of its own is filled in entirely -- *Figure 3*, *(2)*, *Table 1*. A link that carries its own text may place the target's values in it:

```md
[Exercise {number}](#my-exercise)      ->  Exercise 4
[see {name}](#sec:method)              ->  see Method and materials
```

The numbers are the document's, computed over the whole file (and over the files it includes), and they update as you write: insert a figure at the top and every reference below it changes by itself. Hovering a reference shows a preview of what it points at.

Which kinds are numbered is a frontmatter decision (`numbering:` above), and the *words* -- "Figure", "Table", "Théorème" -- come from the `data_directives` table in `config.json`, which is how a document in another language is relabelled. See [customisation](customisation.md).

% Figure to add -- a short capture showing a reference being inserted by
% completion (type [](# and pick a label from the list), then the hover preview
% of the target, then a figure inserted above so that the numbers shift and the
% reference updates by itself. Suggested caption below.
% :::{figure} figures/cross-references.gif
% :name: tut-xref
% :width: 95%
%
% Inserting a cross-reference from the completion list, the hover preview of its
% target, and the renumbering that follows an insertion earlier in the document.
% :::

## 6. The furniture of a course

With numbering in place, the rest of what a lecture or an article needs is a matter of picking the right block.

**Admonitions** for anything set aside from the running text: `note`, `warning`, `tip`, `important`, `caution`, `danger`, `error`, `hint`, `seealso`, `attention`, and the generic `admonition`. All take a title, and `:class: dropdown` makes one a fold the reader opens.

**Theorems and exercises** are a family of their own -- `proof:theorem`, `proof:definition`, `proof:example`, `proof:remark`, `exercise`, `solution`, and a dozen more:

```md
:::{proof:theorem} Parseval
:label: thm-parseval

The energy of a signal equals the energy of its spectrum.
:::

:::{exercise}
:label: ex-parseval

Prove the theorem above for a finite sum.
:::

:::{solution} ex-parseval
:class: dropdown

...
:::
```

Write the `proof:` prefix rather than a bare `{theorem}` in anything you intend to export: mystmd knows `proof:theorem` and `prf:theorem`, and silently drops a directive it does not know, *with its content*. Keep the labels of this family **lowercase**, for a reason explained in [export](export.md).

A solution refers back to its exercise and takes its number, so `[](#my-solution)` renders *Solution to Exercise 1*.

:::{figure} figures/admonition.gif
:name: tut-admonition
:width: 95%

Admonitions, with and without a title, and one opened as a dropdown.
:::

**Footnotes** (`[^1]`), **abbreviations**, and an **index** are the small apparatus of a long document. Abbreviations can be declared once in the frontmatter and are then recognized in prose with nothing written at the point of use:

```yaml
abbreviations:
  FFT: Fast Fourier Transform
```

and an index is built from terms marked where they are used:

```md
The {index}`Fourier transform` turns convolution into a product.

:::{show-index}
:::
```

**A table of contents inside the page** -- as opposed to the side outline -- is `:::{toc}:::`, which can be limited to the section it stands in (`:context: section`) and to a depth. See [toc](toc.md).

**Lists of figures and tables**, which a printed document usually wants, are `:::{list-of-figures}:::` and `:::{list-of-tables}:::`. A figure whose caption is too long for such a list can give a short form, as a comment written *after* the caption:

```md
:::{figure} plot.png
:label: fig-spectra

The measured spectra of the three samples, with the fitted envelope and the
residuals below.

% shortcaption: Measured spectra
:::
```

## 7. Bibliography

Put a `.bib` file beside the document, reference it in the frontmatter using the `bibliography: filename.bib` key, then cite with `[@key]`, and print the list where you want it:

```md
The method follows [@shannon1948].

[bibliography]
```

Keys are completed as you type; a hover shows the reference, and the style -- numeric or author-year -- is also a frontmatter setting (`citation-style`). See [scientific authoring](scientific-authoring.md).

:::{figure} figures/bibliography.gif
:name: tut-bibliography
:width: 95%

Citing: completion on the BibTeX keys, and the hover preview of a cited
reference in the rendering.
:::

## 8. Pictures and tables that come from elsewhere

Two conveniences that save a surprising amount of time when writing a course.

**Paste an image** -- a screenshot, a figure copied from a page or a spreadsheet -- and it is written as a file beside the document, in a `pasted-images` folder, with a `{figure}` inserted and the caret waiting on its caption line. The `:name:` is the file's own stem, so the figure is referenceable from the moment it is pasted; rename it to something you would willingly type in a `{ref}`. The `:alt:` is a placeholder that asks to be replaced, and deserves to be.

%  EXPLAIN: "rename it to something you would willingly type in a `{ref}`"

**Paste a table** from a spreadsheet or a web page and the tab-separated text arrives untouched, as it always did -- a paste must never surprise. A notice then appears offering to convert what was just inserted into a MyST table, with a button; ignore it and it fades, press it and a single undo brings the text back. 

**Paste Rich text** -- A fragment copied from a web page or a word processor carries its markup in the clipboard — headings, lists, quotes, code, links — and pasting it as text flattens every one of them. The same notice therefore offers to convert it to Markdown, on the same terms: the paste itself is untouched, the offer is one button, and one undo puts the text back.

See [clipboard](clipboard.md).

% COMPLETE : pasting rich text with optional markdown conversion

## 9. Splitting a document across files

A long course is easier to write in pieces:

```md
:::{include} sections/methods.md
:::
```

The included file is parsed as MyST, so its headings appear in the outline and are numbered in sequence with the host's, its figures and tables are numbered in reading order with the host's, and its labels can be referenced from the host and the host's from it -- one namespace for the document and everything in it. That last point has a consequence to plan for: two definitions of the same label are a conflict, not a merge, so prefix the labels of a file meant to be reused (`meth-`, `tp3-`).

Part of a file can be selected (`:lines:`, `:start-after:`, `:end-before:`), and `:literal:` shows it as a code block instead of parsing it -- which is how a script or a data file is quoted in the text. See [include](include.md).

## 10. Executable Python

A `{code-cell}` is a real Python cell with its own editor, toolbar and output, run by **Pyodide** inside the application: no kernel, no installation, no network once loaded.

```md
:::{code-cell} python
:linenos:

import numpy as np, matplotlib.pyplot as plt
x = np.linspace(0, 1, 400)
plt.plot(x, np.sin(2 * np.pi * 5 * x))
:::
```

`numpy`, `matplotlib` and `micropip` are there at start-up; anything else is installed from a cell with `await micropip.install("pandas")`, or declared on the cell with `:packages: pandas, scipy`. Matplotlib figures are captured automatically -- no `plt.show()` -- and `print()` output appears as it is produced. Cells share one namespace per document, and what they computed is saved beside the document, so a reopened document shows its results, and restore its variables, without running anything.

:::{figure} figures/code-cell.gif
:name: tut-code-cell
:width: 95%

A code cell: its toolbar, its output, and the variable inspector.
:::

The options worth knowing early: `:open: false` opens a cell with its code folded and its output showing, `:description:` names it in its toolbar, `:caption:` turns it into a numbered figure on export, and `:figwidth: 60%` sizes what it draws.

A single expression inside a sentence is the `{eval}` role: `` {eval}`x.mean()` `` renders its value in the text flow, and an object that knows how to draw itself is drawn.

### Making a cell adjustable

This is the feature to reach for when a demonstration needs a knob, and it is deliberately *not* ipywidgets:

```md
:::{code-cell}
:params: n = 1..100 step 1, amp = 0.1..5, grid = true, window = ['hann', 'hamming']

n = 12
amp = 1.0
grid = True
window = 'hann'
...
:::
```

A strip of controls appears under the cell -- a slider for a range, a checkbox for a boolean, a dropdown for a list -- with a single **Apply**. Apply rewrites the cell's own assignment (`n = 12` becomes `n = 37`) and runs it. That is the whole design: the cell stays plain Python that reads a variable its first line sets, so it runs identically in Jupyter, under `myst build --execute`, or for a reader who copies it out. Add `auto` to the list and the cell runs by itself when a control is released -- good exactly as long as the cell is quick.

Declare a float as a float (`z = 1.0..3.0`, or `t = 0..10 step 0.5`): in Python `2` and `2.0` are not the same thing.

:::{figure} figures/code-cell-vars.gif
:name: tut-params
:width: 95%

Parameters: a slider, a checkbox and a dropdown under a cell, and the
assignment rewritten in the source when Apply is pressed.
:::

### Widgets, and which engine answers

Real `ipywidgets` need a real kernel, and Pyodide is not one. The desktop application can run the cells of a document on a **local Jupyter kernel** instead -- *Use a local Jupyter kernel*, in Settings, off by default since turning it on means the editor will start a Python process the first time a cell runs.

With a kernel, everything above is unchanged -- a cell does not know which engine answers it -- and three things are added: widget views are rendered, so an `ipywidgets` slider or an interactive plot works; the real filesystem is accessible, the kernel being placed in the document's folder; and a runaway loop can actually be interrupted. The cost is a kernel to install, a few seconds at first start, and a document that no longer runs for a reader who has nothing.

```md
:::{code-cell} python
import ipywidgets as w
from IPython.display import display

s = w.FloatSlider(value=1.0, min=0.1, max=5.0, description='amplitude')
out = w.Output()
display(w.VBox([s, out]))
:::
```

So: **parameters with Pyodide, widgets with a kernel**. A document meant to be read by others, or published as a site, is better off with parameters -- they survive the export and ask nothing of the reader.

% Figure to add -- a capture of an ipywidgets slider driving a plot in a cell
% running on a local Jupyter kernel, with the engine shown in the status bar.
% Suggested caption below.
% :::{figure} figures/widgets-jupyter.gif
% :name: tut-widgets
% :width: 95%
%
% An `ipywidgets` control inside a code cell, on a local Jupyter kernel: the
% status bar names the engine answering the document.
% :::

A **quiz** from the [labquiz package](https://labquiz.readthedocs.io/en/latest/) is a cell in disguise, shown as a button:

```md
:::{quiz} quiz quiz7
:button: Questionnaire
:dropdown: Answers
:::
```

## 11. The same document as a deck

The slide view (`Mod-Shift-m`) cuts the document into slides without a separate file. The cuts are markers written in the text:

```md
First slide.

+++

Second slide.

++++

Revealed after it.
```

`+++` ends a slide and `++++` ends a *fragment*, the part after it being revealed separately while presenting. `---` and `----` mean the same two things, and `slides.marker` picks one spelling if you want the other back as a horizontal rule. A document written before any of this can be cut at its headings instead, with `cutAtHeading: 2`. Nothing inside a fenced block cuts anything, so a `#` comment in a Python cell is safe.

Remember markdown's own rule: **a blank line before the marker**, or `---` under a line of text is a setext heading rather than a rule.

The deck's shape belongs to the document, in its frontmatter:

```yaml
slides:
  fontSize: 40
  cellFontSize: 28
  width: 1280
  height: 720
  verticalAlign: center
  captionFontSize: 0.8em
  cutAtHeading: 2
```

and a single slide answers for itself in a block of `%` comments written directly under its marker -- where the completion offers the keys as soon as you type `%`:

```md
+++
% fontSize: 44
% verticalAlign: center
% slideTop: -20

# One big idea
```

`% hidden: true` removes a slide from the deck while leaving the text in the document, so a paragraph meant for the reader stays out of the projection. Code cells can run during the presentation. See [slides](slides.md) for the header, footer, background, transitions, the laser pointer and the panorama.

:::{figure} figures/demo.gif
:name: tut-slides
:width: 95%

The slide view beside the editor: the document cut into slides, each one
measured at projector size.
:::

% Figure to add -- the slide view with the editor beside it, showing a fragment
% marker in the margin, an overflow warning on a slide that is too full, and the
% panorama grid opened. Suggested caption below.
% :::{figure} figures/slides-view.gif
% :name: tut-slides-view
% :width: 95%
%
% Preparing a deck: fragment markers in the margin, the overflow warning on a
% slide that holds too much, and the panorama used to jump across the deck.
% :::

## 12. Getting it out

Exports are produced by **mystmd**, which the editor runs as an external command and does not bundle. Install Node.js 22 or later, then mystmd; the editor finds both the first time and records where they are. See [export](export.md).

The 📦 menu then offers **PDF**, **LaTeX** and **Word**, each running `myst build` in the document's folder, the document being saved first. Two things mystmd requires and cannot invent -- a `myst.yml` project and an `exports:` entry in the document's frontmatter -- are proposed by the editor with a button that sets them up and exports in one go:

```yaml
exports:
  - format: pdf
    template: arxiv_nips
```

**Export HTML (rendered)** writes the preview as it stands, stylesheets inlined, and needs no project at all. **myst build (whole project)** and **Start the MyST site** are there for a document that is part of a site.

From the slide view, two more: **Export slides (HTML)** writes one standalone file that opens as a deck in a browser -- and printing it from there, at the slide's own dimensions, is how a slide PDF is made. **Export slides (LaTeX Beamer)** writes a `-beamer-body.tex` holding the frames alone, for dropping into a larger LaTeX document, and a minimal wrapper to compile as a check. It is an export, not a rendering: Beamer breaks lines its own way, so a slide that fits here may overflow there.

Coming the other way, a `.ipynb` **notebook opens like any other document**, converted to MyST as it is read, and *Save As* writes one back.

:::{figure} figures/exports.gif
:name: tut-exports
:width: 95%

The export menu: mystmd is called with the templates declared in the document's
frontmatter.
:::

## 13. Where to go next

The syntax, family by family, is in [the syntax overview](syntax-overview.md), and the exhaustive list of what the editor understands -- with, for each directive, where it comes from -- is in [directives and roles](directives-and-roles.md).

Beyond that, by subject: [scientific authoring](scientific-authoring.md) for the frontmatter, numbering and bibliography; [executable content](executable-content.md) for everything about cells, namespaces and kernels; [slides](slides.md) for the deck; [export](export.md) for the build chain; [completion](completion.md) for what the editor proposes as you type; [include](include.md) and [toc](toc.md) for multi-file documents; [document organisation](document-organisation.md) for the outline and navigation; [customisation](customisation.md) and [the customisation reference](customisation-reference.md) for `config.json`; and [keyboard shortcuts](keyboard_shortcuts_en.md) for the bindings.

For MyST itself, [mystmd.org/guide](https://mystmd.org/guide/) is the reference: the [typography](https://mystmd.org/guide/typography) and [directives](https://mystmd.org/guide/directives) pages in particular say what the language offers independently of any editor.

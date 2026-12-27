---
title: Syntax overview -- MyST as Mystral writes it
subtitle: Mystral Editor
authors:
  - jfbercher
  - with a draft by Claude code
date: 2026-12-12
---

This page is the map: every family of construction MyST offers, with the spelling to write and a line on what it does. It is meant to be skimmed and come back to, where [the tutorial](tutorial.md) is meant to be followed once. Where a family deserves more than a line, the deeper note is linked at the end of its section; the exhaustive list, saying for each directive whether it comes from the markdown-it-docutils library, from the upstream editor or from this work, is [directives and roles](directives-and-roles.md).

MyST's own reference is [mystmd.org/guide](https://mystmd.org/guide/). What follows says the same things in the shape this editor renders them, and marks the few places where it adds something of its own.

## 1. The three shapes of MyST

Everything in a MyST document is one of three things.

**Markdown**, for the running text: paragraphs, emphasis, lists, links, quotations, code fences, tables.

**A directive**, for a block: a named block with an optional argument, optional options, and a body.

```md
:::{figure} spectrum.png
:label: fig-spectrum
:width: 70%

The caption.
:::
```

**A role**, for something inline: a name and a bit of text, inside a sentence.

```md
See {ref}`fig-spectrum`, where the {abbr}`FFT (Fast Fourier Transform)` is
plotted, and {eval}`len(x)` points were used.
```

Two rules govern directives, and nearly every mistake is one of them.

*Nesting is counted in colons.* A block containing another must open with more colons than the one it contains -- four around three, five around four. The fenced spelling ` ```{note} ` exists, is what notebooks carry, and cannot nest or hold an option with a value; prefer the colons everywhere else.

*Options stop at the first line that is not an option.* They are the lines beginning with `:`, written immediately under the first line with no blank line before them. A blank line ends the block of options, and so does any other line. A nested `:::{...}` opening the body is not read as an option.

Typing `:::{` opens the completion on the directives the editor knows, `:` on an option line proposes that directive's options, and `` { `` proposes the roles. See [completion](completion.md).

## 2. Text

| Written | Result |
|---|---|
| `*emphasis*`, `**strong**` | italic, bold |
| `` `code` `` | inline code |
| `~~struck out~~` | a correction; exports as a `delete` node |
| `==highlighted==` | highlighted; see the note below |
| `[text](url)`, `[text][ref]` | links, inline and reference-style |
| `[^1]` | a footnote |
| `$a^2$`, `$$ ... $$` | mathematics, rendered by KaTeX |
| `% a line` | a MyST comment: not rendered at all |
| `` {small}`…` ``, `:::{Large}` | LaTeX's ten size commands, inline and around blocks |

Highlighting has no node in the MyST syntax tree, so what `==…==` becomes depends on where the build is going -- a span on a site, raw LaTeX in a file export, for which the editor adds `soul` to the preamble. `{del}` and `{u}` are the roles mystmd understands natively.

A `%` comment is a line, not a block: `Mod-/` toggles it on the line or the selection. An HTML comment (`<!-- … -->`) is a different thing entirely, and one never closed swallows the rendering down to the next heading.

**Definition lists** are written in the Pandoc spelling mystmd follows -- a term on its own line, each definition introduced by `: ` or `~ `:

```md
Fourier series
: A decomposition of a periodic function into harmonics.

Term _with markup_
~ A first definition
~ A second one
```

A **mermaid diagram** is a fenced block with `mermaid` as its language.

## 3. Figures and images

```md
:::{figure} path/to/picture.png
:label: fig-key
:alt: What the picture shows, for a reader who cannot see it
:width: 70%
:align: center

The caption, which may hold markup, references and mathematics.

% shortcaption: A short form for the list of figures
:::
```

`{image}` is the bare picture without a caption; `{figure-md}` is a figure whose caption is markdown. `:width:` and `:height:` take CSS lengths and are honoured as written -- a percentage for the width, an absolute unit for the height -- so `:width: 120%` legitimately exceeds the column.

**Floating.** `:class: float-left`, `float-right` or `float-center` takes the figure out of the flow and lets the text run beside it, `:figwidth:` setting how wide it is (about 45 % with nothing said). `:::{float-clear}:::` ends the wrapping where it stands. The same word styles the preview, travels to a site as a class, and tells the LaTeX export to wrap.

An image in the clipboard is **pasted as a figure**: the bytes are written to a `pasted-images` folder beside the document and a `{figure}` is inserted with the caret on its caption line. See [clipboard](clipboard.md).

## 4. Tables

```md
:::{table} The caption
:label: tbl-key
:align: center

| Frequency | Amplitude |
| --- | --- |
| 50 Hz | 1.00 |
:::
```

`{list-table}` writes a table as nested lists, which is easier to edit than pipes when the cells hold blocks; `{csv-table}` writes it as CSV, with the option names and the quoting rules mystmd itself uses. A table copied from a spreadsheet is pasted as its tab-separated text, with a notice offering to convert it into a MyST table in one step.

## 5. Mathematics

Inline with `$…$` or the `{math}` role, displayed with `$$…$$`, and numbered by being labelled:

```md
$$
X(f) = \int x(t)\, e^{-2i\pi f t}\, \mathrm{d}t
$$ (eq-dft)
```

The `{math}` directive takes `:label:` and `:enumerated:`. Macros declared in the frontmatter under `math:` are available throughout the document.

## 6. Labels, numbering and references

Every numbered thing carries a label, posed as `:label:` on a directive, as `(label)=` on the line before a heading, or in parentheses after a display equation. Which kinds are numbered is declared in the frontmatter:

```yaml
numbering:
  headings: true
  figure: true
  equation: true
  table: true
```

and the *words* used for each kind come from `data_directives` in `config.json`, which is where a document in another language is relabelled.

| Written | Gives |
|---|---|
| `[](#fig-key)` | the complete text: *Figure 3* |
| `[Exercise {number}](#ex-key)` | *Exercise 4* |
| `[see {name}](#sec-method)` | *see Method and materials* |
| `` {ref}`fig-key` `` | the same, as a role |
| `` {numref}`tbl-key` `` | a numbered reference, `%s` replaced by the number |
| `` {eq}`eq-dft` `` | a reference to an equation |
| `` {proof:ref}`thm-key` `` | the proof family's own numbered reference |

References are resolved through a document-wide reference map, which is what keeps them correct across the chunked rendering and across included files. Hovering one shows a preview of its target.

## 7. Admonitions

`admonition` plus the ten named kinds: `attention`, `caution`, `danger`, `error`, `hint`, `important`, `note`, `seealso`, `tip`, `warning`. All take an optional title as their argument, an `:open:` flag, and render as a fold when given `:class: dropdown`.

```md
:::{tip} Worth knowing
:class: dropdown

Folded until the reader opens it.
:::
```

## 8. Proofs, theorems, exercises

Fifteen kinds -- `theorem`, `lemma`, `corollary`, `proposition`, `property`, `axiom`, `conjecture`, `observation`, `criterion`, `assumption`, `definition`, `example`, `remark`, `proof`, `algorithm` -- each written `proof:<kind>`, and also accepted as `prf:<kind>` and under its bare name.

```md
:::{proof:theorem} Parseval
:label: thm-parseval
...
:::

:::{exercise}
:label: ex-1
...
:::

:::{solution} ex-1
:class: dropdown
...
:::
```

`exercise-start` / `exercise-end` and `solution-start` / `solution-end` open and close a numbered block around content that cannot be nested inside a directive.

Two rules for anything that will be exported: write the `proof:` prefix, since mystmd knows no bare `{theorem}` and drops an unknown directive with its content; and give this family **lowercase** labels, a `myst-to-tex` quirk explained in [export](export.md).

## 9. Executable content

```md
:::{code-cell} python
:linenos:
:packages: pandas
:open: false
:description: what this cell does
:caption: numbered as a figure on export
:params: n = 1..100 step 1, amp = 0.1..5, flag = true, w = ['hann', 'hamming']
:figwidth: 60%
:tags: hide-input

...
:::
```

`{code}` and `{code-block}` are the static blocks. `` {eval}`expr` `` inserts a computed value -- or a drawn figure -- in the middle of a sentence. `:::{quiz} quiz key:::` is a labquiz quiz shown as a button.

`:params:` is the editor's own: it puts a slider, a checkbox or a dropdown under the cell and rewrites the cell's own assignment when Apply is pressed, so the cell stays plain Python. Add `auto` among the declarations to run on release. Real widgets (`ipywidgets`) need a local Jupyter kernel, which the desktop application can use instead of Pyodide. See [executable content](executable-content.md).

## 10. Document structure

| Directive | What it does |
|---|---|
| `toc` (`contents`, `toctree`, …) | a table of contents inside the page, with `:depth:`, `:context: section`, `:dropdown:` |
| `include` | inserts another file, parsed as MyST |
| `literalinclude` | inserts it as a code block |
| `list-of-figures`, `list-of-tables` | the printed lists, becoming `\listoffigures` / `\listoftables` in LaTeX |
| `show-index` | prints the document's index |
| `raw` | a block handed verbatim to one output format |

An included file shares the host's numbering and its single namespace of labels, which makes a duplicated label a conflict rather than a merge -- prefix the labels of a file meant to be reused. Parts of a file are selected with `:lines:`, `:start-at:` / `:end-at:`, `:start-after:` / `:end-before:`, `:start-line:` / `:end-line:`. See [include](include.md) and [toc](toc.md).

## 11. Cards and grids

```md
::::{grid} 1 1 2 3

:::{card} A title
:header: Above
:footer: Below
:link: https://example.org

The body.
:::

::::
```

The arguments of a `{grid}` are column counts per breakpoint, measured on the window. A `{grid-item}` takes `:columns:` over a declared twelve. Note the colon count: a `:::{grid-item}` inside a `::::{grid}` is a nested block, not an option, which is why the outer one needs more colons.

## 12. Index and abbreviations

```md
The {index}`Fourier transform` turns convolution into a product.
The {index}`transform <Fourier transform>` is linear.

:::{show-index}
:::
```

`single:`, `pair:`, `triple:`, `see:` and `seealso:` prefixes are understood, as is the `text <term>` form. The index is the document's, included files included.

Abbreviations are either carried by the role -- `` {abbr}`FFT (Fast Fourier Transform)` `` -- or declared once in the frontmatter and then recognized in prose with nothing written at the point of
use:

```yaml
abbreviations:
  FFT: Fast Fourier Transform
```

Only prose is touched: code, code blocks and already-marked abbreviations are left alone, and the longest declared term wins where two overlap.

## 13. Bibliography

`[@key]` cites, `` {cite}`key` `` is the role form, and `[bibliography]` prints the list. The `.bib` file lives beside the document; keys are completed as you type and a hover previews the reference. `citation-style` (numeric or author-year) and `citation-template` are frontmatter keys. See [scientific authoring](scientific-authoring.md).

## 14. Frontmatter

The YAML block at the top of the file, validated as you type against a schema that knows mystmd's keys and the editor's own.

```yaml
---
title: ...
subtitle: ...
authors: [...]
date: 2026-12-12
license: ...
abbreviations: {FFT: Fast Fourier Transform}
numbering: {headings: true, figure: true, equation: true}
math: {\RR: "\\mathbb{R}"}
kernelspec: {name: python3, display_name: Python 3}
exports:
  - format: pdf
    template: arxiv_nips
# keys this editor adds
python: ...
slides: {fontSize: 40, width: 1280, height: 720, captionFontSize: 0.8em}
captionFontSize: 0.9em
shortCaptions: sentence
css: ...
citation-style: numeric
---
```

A document inherits the frontmatter of its project, written in the `myst.yml` beside it: lists combined, objects deep-merged, the document's own values winning. That project file may itself chain to one or more shared YAML files through `extends:`, up to five levels deep, which is how a set of documents -- or of projects -- shares its numbering, macros, citation style and export entries. `extends:` is a project key and nothing else: in a document's own frontmatter it is not a MyST key, mystmd does not honour it, and neither does the editor. See [project-frontmatter-extends](project-frontmatter-extends.md) and [the customisation reference](customisation-reference.md).

## 15. Slides

Markers in the text, not a separate file:

| Written | Means |
|---|---|
| `+++` or `---` | end of a slide |
| `++++` or `----` | end of a fragment, revealed separately |
| `% key: value` under a marker | a setting for that slide alone |
| `slides:` in the frontmatter | the settings of the whole deck |
| `cutAtHeading: 2` | also start a slide at every `h1` and `h2` |

A blank line must precede the marker, or markdown reads it as a setext heading. Nothing inside a fenced block cuts anything. `slides.marker` restricts cutting to one spelling, giving the other back as a horizontal rule.

Per-slide keys include `fontSize`, `cellFontSize`, `verticalAlign`, `header`, `footer`, `background`, `slideTop`, `titleTop`, `captionFontSize`, and `hidden: true`, which takes the slide out of the deck while leaving the text in the document. `% slide-vspace: -1em` nudges the vertical spacing at the point it is written. The completion offers all of these when `%` is typed at the start of a line in the slide view. See [slides](slides.md).

## 16. What leaves the editor

| Command | Produces |
|---|---|
| 📦 **Export PDF / LaTeX / Word** | `myst build <file> --<format>` in the document's folder |
| 📦 **Export HTML (rendered)** | the preview as it stands, stylesheets inlined, no project needed |
| 📦 **myst build (whole project)** / **Start the MyST site** | the site |
| **Export slides (HTML)** | one standalone deck file; printing it gives the slide PDF |
| **Export slides (LaTeX Beamer)** | `-beamer-body.tex` with the frames alone, plus a wrapper to compile as a check |
| *Save As* | `.md`, `.myst`, `.ipynb` |

Exports need Node.js 22 or later and mystmd installed; the editor finds both once and remembers. A `myst.yml` and an `exports:` entry in the document's own frontmatter are what mystmd requires, and the editor offers to write them. A `.ipynb` opens directly, converted to MyST as it is read. See [export](export.md).

% Figure to add -- a single sheet showing the three shapes side by side
% (markdown, a directive with its options, a role in a sentence) with the colon
% nesting rule drawn on it; useful as a printable cheat sheet for students.
% Suggested caption below.
% :::{figure} figures/syntax-cheatsheet.png
% :name: syntax-cheatsheet
% :width: 95%
%
% The three shapes of MyST on one sheet: running markdown, a directive with its
% argument, options and body, and a role inside a sentence -- with the rule that
% an enclosing block always carries more colons than the block it holds.
% :::

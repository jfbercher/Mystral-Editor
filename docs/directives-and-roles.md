---
title: Directives and roles
extends: mdocs_fm.yml
---

This document presents what directives and roles Mystral Studio understands, and where each piece comes from. 

Three origins are distinguished throughout:

- **Library** — provided by [markdown-it-docutils](https://github.com/executablebooks/markdown-it-docutils), the MyST parser this editor builds on, and used as it ships.

- **Upstream** — present in `antmicro/myst-editor`, the original basis of this project, at the point of the fork (February 2025).

- **This work** — added or rewritten here.

The distinction matters when reading someone else's MyST document: a directive marked *Library* or *Upstream* behaves as these expects, while the others carry behaviour of our own, usually by enhancing the support of [MyST specifications](https://mystmd.org/spec).

## Nesting directives

A directive written inside another must use **fewer** fence characters than the
one around it:

```
::::{note}

:::{image} portrait.jpg
:width: 40%
:::

The text of the note.

::::
```

The reason is that a closing fence is a line made of the fence character alone,
so a bare `:::` closes the innermost block that is open, and nothing says which
one was meant. Written with three colons on both, the outer note is closed by
the image's fence: what follows falls outside it, and the last `:::` closes
nothing. The document is mis-structured without any error being raised -- it
simply renders wrong.

Because the mistake is silent, the editor underlines a closing fence that closes
nothing, with the reason on hover. That mark is the symptom; the cure is to
lengthen the outer fence.

## Directives

### Numbered content and cross-references

This work's central addition is a shared numbering and cross-reference system.
Every directive below can take a `(label)=` anchor or a `:label:` option, gets a number when its kind is numbered, and can be pointed at from `{ref}`, `{numref}` or a `[](#label)` link. Which kinds are numbered, and under which words, is set by the `data_directives` registry in `config.json` — see [customisation](customisation.md). 
👉🏼 This work resolves labels through a document-wide reference map. Anchors are posed upstream (through `:name:` option) but links do not redirect to the element - a numbered class is also posed but has no effect). There was no support for equations. The document-wide reference map enables a reference to remain correct across the chunked rendering (which breaks upstream, since the markdown-it-docutils uses local counters -- chunked rendering has the interest of speed and potential progressive rendering). Every numbered kind below is supported in the current implementation (numbering was not supported Upstream). 
Roles, presented [](#Roles), also follow the same logic.

A `[](#label)` link with no text of its own is filled in entirely — "Figure 3",
"(2)", and so on. A link that carries its own text may place the target's values
in it, with the placeholders mystmd defines:

| Placeholder | Inserts |
|---|---|
| `{number}` | The number of the target. |
| `%s` | The same, in its legacy spelling. |
| `{name}` | The name of the target: the text of the heading, the caption when it has one, and the label itself when it has neither. |

```
[Exercise {number}](#my-exercise)      ->  Exercise 4
[see {name}](#sec:method)              ->  see Method and materials
```


:::{table} Directives's origins
:label: directives_origins


| Directive | Origin | Notes |
| --- | --- | --- |
| `figure` | Library, rewritten | Numbered captions, alignment, explicit labels resolved through the shared reference map |
| `figure-md` | Upstream, rewritten | A figure whose caption is Markdown |
| `image` | Library | Unchanged. Counts as a figure kind for numbering, unnumbered by default |
| `table` | Upstream, rewritten | Numbered captions and labels; the upstream version numbered per render, which broke across chunks |
| `list-table` | Library, rewritten | Same numbering treatment, plus alignment options |
| `csv-table` | This work | A table written as CSV. mystmd knows the directive and exports it as a real `tabular`; the library does not provide it, so the preview is written here, reading the body exactly as mystmd reads it — the same option names, the same defaults, and the same answers on a quoted separator, a doubled quote or a newline inside a field |
| `math` | Library, rewritten | Equation numbering, plus `:label:` and `:enumerated:` options |
:::

### Sizing an image

`:width:` and `:height:` take a CSS length — `300px`, `4em`, and a percentage for the width — and both are honoured, on an `{image}` as on a `{figure}`.

They are written into the element's own style rather than left as the `width` and `height` attributes markdown-it-docutils produces. An attribute is only a presentational hint, which any stylesheet rule outranks: the preview sets `img { max-width: 100%; height: auto }`, which is the right default for an image dropped into a document and which used to override both options outright. A height had no effect at all, in pixels as in percent, and a width was capped at the width of the column. A percentage is not a valid attribute value in HTML either — the attributes take a number of pixels — so it was written on the browser's indulgence.

An explicit width is taken at its word and may exceed the column: `:width: 150%` makes an image half again as wide as the text, which is occasionally what a wide diagram needs.

Give `:height:` an absolute unit — `120px`, `4em`, `30pt`. A percentage is no longer refused outright, docutils accepting one for `:width:` only, but it is not worth reaching for: a percentage height means what CSS means by it, a share of the height of the containing block, and the blocks a figure sits in are as tall as their contents, which makes the share either meaningless or circular. In practice it does nothing in the continuous preview and something in a deck, where the slide box gives the chain a definite height — and even there the share is taken from the figure's own height rather than the slide's, so `:height: 10%` lands on about a tenth of the image's natural size. That is the browser resolving a circular question its own way, not a rule to build on. To scale an image down proportionally, `:width:` is the option, and it takes a percentage happily.

### Admonitions

The supported admonitions, or *call-out* are: `admonition`, and the ten kinds `attention`, `caution`, `danger`, `error`, `hint`, `important`, `note`, `seealso`, `tip`, `warning`.

All come from the library and are all rewritten here: they accept an optional **title argument**, an `:open:` flag, and render as a collapsible `<details>/<summary>` block when given the `dropdown` class. The `note` admonition is numbered by default in the shipped registry; the others are not.

### Proofs, theorems and exercises

:::{table} Proofs, theorems and exercises
:label: proofs

| Directive | Origin |
| --- | --- |
| `proof:theorem`, `proof:lemma`, `proof:corollary`, `proof:proposition`, `proof:property`, `proof:axiom`, `proof:conjecture`, `proof:observation`, `proof:criterion`, `proof:assumption`, `proof:definition`, `proof:example`, `proof:remark`, `proof:proof`, `proof:algorithm` | This work |
| `exercise`, `solution` | This work |
| `exercise-start` / `exercise-end`, `solution-start` / `solution-end` | This work |
:::

These are the fifteen kinds mystmd knows, and each is also accepted under the `prf:` prefix and under its bare name -- `{prf:theorem}` and `{theorem}` are the same directive as `{proof:theorem}`, share its numbering and its label, and differ only in what they become outside the editor. `mystmd` registers these directives under `prf:<kind>` and, since version 1.11.0, under `proof:<kind>`; it knows no bare `{theorem}`, and an unknown directive loses its content at parse time, so a bare one disappears from a LaTeX, PDF or Word export without a trace in the document. The `proof:` form is therefore the one the editor proposes and the one to write; `prf:` is its equivalent for an older `mystmd`, and the bare names are kept for the documents that already use them.

Numbering is configured per family under the unprefixed name: a single `theorem:` entry in the frontmatter governs the three spellings. Each statement counts on its own -- Theorem 1, Theorem 2, Proposition 1 -- with one exception: `lemma` shares the theorem counter, as it does in LaTeX. Putting two of them back on a single sequence is a matter of giving them the same `kind` in the registry. One difference with an exported PDF remains: LaTeX resets most of these counters at every section, numbering them 2.1 and 2.2, where the numbers here run through the document.

The `-start` / `-end` pairs open and close a numbered block around arbitrary content, for cases where the body cannot be nested inside a directive. The `solution` refers back to the exercise it answers rather than carrying a number of its own.

A reference to a solution is therefore written with the exercise's number: `[](#my-solution)` and `` {ref}`my-solution` `` both render as *Solution to Exercise 1*. The joining word comes from `data_directives.solution.refJoiner` in `config.json` (`"to"` by default), and the two names from the `label` of the `solution` and `exercise` entries, so a document in another language renames all three. A solution whose exercise has no number shows the bare word.

### Executable content

This is an important addition in Mystral Studio: the existing placeholder `code-cell`is enhanced as a true Python cell run by Pyodide, with its own editor and toolbar.

:::{table} Executable content
:label: executable_content

| Directive | Origin | Notes |
| --- | --- | --- |
| `code-cell` | Library name, fully rewritten | A Python cell run by Pyodide is introduced, with its own editor and toolbar. See [executable-content](executable-content.md) |
| `code`, `code-block` | Library | Unchanged, static code blocks |
| `quiz` | This work | A labquiz quiz, shown by a button. See *Quizzes*, below |
:::

### Document structure

Two directives are added that address or enhance the documents stucture. The `toc` enable to include (partial) table of contents anywhere in the document. The directive `include` does what its name suggests : include content in currect document. Specific documentations are available: [toc](toc.md), [include](include.md).

:::{table} Document structure
:label: document_structure

| Directive | Origin | Notes |
| --- | --- | --- |
| `toc`, and the aliases `table-of-contents`, `tableofcontents`, `contents`, `toctree` | This work | Table of contents built from the document's headings, with `:depth:`, `:context:`, `:dropdown:` — see [toc](toc.md) |
| `include`, `literalinclude` | This work | Inserts another file, parsed as MyST or shown as a code block — see [include](include.md) |
| `show-index` | This work | Prints the document's index: everything marked with the `{index}` role, in alphabetical order, each term linking back to its occurrences — see *Index*, below |
| `list-of-figures`, `list-of-tables`, and the LaTeX aliases `listoffigures`, `listoftables` | This work | Lists the document's figures, or its tables: number and caption, each linking to its figure. In a LaTeX export they become `\listoffigures` / `\listoftables` — see *Lists of figures and tables*, below |
| `raw` | This work, for the preview only | A block handed verbatim to one output format, named as the argument or in `:format:`. mystmd handles it; what is added here is the preview, which used to show the grey « unknown directive » frame and so reported an error where there is none. It is shown as the literal text it is, labelled with the format it is written for |
:::

### Abbreviations  

The `{abbr}` role carries its own definition, as MyST specifies:

```
{abbr}`FFT (Fast Fourier Transform)`
```

A document — or its project — can instead declare them once in the frontmatter, after which **every occurrence in ordinary prose** carries its definition, with nothing written at the point of use:

```yaml
---
abbreviations:
  MyST: Markedly Structured Text
  FFT: Fast Fourier Transform
---
```

It is worth being clear that this is not a table the role consults; the shape invites that reading and it is wrong. The role already knows its definition. What the frontmatter asks for is something the role cannot do — that words nobody marked become abbreviations — so it is a pass over the rendered text.

Only prose is touched. A term inside inline code or a code block is left alone, and so is anything the `{abbr}` role has already wrapped. A term is recognised standing on its own: `FFTW` is not an `FFT` followed by a stray letter. The longest declared term wins where two overlap.

The definitions are inherited from the project, since they are read from the effective frontmatter: declared once in `myst.yml`, recognised in every document of the project.

### Index  

A term is marked where it is used, and the index is printed where you want it:

```
The {index}`Fourier transform` turns convolution into a product.

:::{show-index}
:::
```

The role shows its text and nothing else — an index entry should not announce itself in the sentence — and `{show-index}` lists every marked term alphabetically, each one linking back to its occurrences, numbered in document order. There are no page numbers to give: the page is the whole document.

Four forms are understood, the ones MyST documents:

| Written | Shown | Filed under |
| --- | --- | --- |
| `` {index}`Fourier transform` `` | Fourier transform | *Fourier transform* |
| `` {index}`the transform <Fourier transform>` `` | the transform | *Fourier transform* |
| `` {index}`pair: transform; Fourier` `` | transform, Fourier | *transform* → Fourier, and *Fourier* → transform |
| `` {index}`see: FFT; Fourier transform` `` | FFT | *FFT*, pointing at Fourier transform |

`single:` is the default and may be written out; `triple:` and `seealso:` work the same way as `pair:` and `see:`. A term marked inside a code block is left alone, as code should be.

Two deliberate limits. A `triple: a; b; c` is filed three ways — each term with the other two — where Sphinx files it six; three is enough to find a term from any of the three, which is what an index is for. And the index is a document's, not a project's: `{show-index}` collects what this file marks, included files included, and knows nothing of its neighbours.

### Lists of figures and tables

A document that is going to be printed usually wants them, and MyST has no directive for either, so these two are this fork's:

```
:::{list-of-figures}
:::

:::{list-of-tables}
:title: Tables
:::
```

What is shown is deliberately plain: the number and the caption, nothing else. A page number would be a lie — the preview has no pages — and a section would say more about the document's structure than about its figures. Every figure is listed, whether or not it is numbered: a list that silently dropped the unnumbered ones would be read as a list of all of them. A caption links to its figure when the figure carries a `:label:`, since that is the only case where there is an anchor to link to.

The optional `:title:` prints a heading above the list. It is an option rather than a heading written by hand because a heading written by hand would appear in the table of contents, which is rarely what is wanted of a list of figures.

The LaTeX spellings `{listoffigures}` and `{listoftables}` are accepted as aliases, for the author who writes them without thinking.

Both survive an export. `myst-plugins/float-lists.mjs`, installed into the project alongside the other plugins, teaches mystmd the two directives and turns each into a raw LaTeX node — `\listoffigures`, `\listoftables` — so LaTeX builds the list from the figures it has itself numbered, with its own page numbers. Nothing is emitted for the HTML site, for Word or for Typst: a raw node written for LaTeX is skipped by every other writer. That is a decision rather than an omission; a site has a sidebar and a search box, and a list of figures there would be furniture nobody asked for.

A figure or a table can say what its own entry should read:

```
:::{figure} plot.png
:label: fig-spectra

The measured spectra of the three samples, with the fitted envelope and the residuals below.

% shortcaption: Measured spectra
:::
```

A comment rather than an option, and the reason is mystmd: an option it does not know draws an « unexpected option » warning on every build and is thrown away before any plugin can read it, while a comment passes in silence and arrives in the tree. The editor shows the short form in its own `{list-of-figures}`, so what you see beside the number is what will be printed.

It must be written **after** the caption. mystmd takes the first block of a figure's body for its caption, so a comment placed first *becomes* the caption and the real one is demoted; the export plugin repairs that case rather than letting the caption vanish, but the rule is simpler than the repair.

The text is plain: it is a comment, which nothing parses, so a `%` or an `&` in it is printed rather than obeyed, and italics or math cannot be had this way. That is the price of a short caption that cannot break the LaTeX run — and it keeps the printed list identical to the one the editor shows.

The captions that declare nothing can be shortened automatically, by first sentence or by a budget in characters. It is off by default, since a caption printed in full is never wrong:

```yaml
---
shortCaptions: sentence     # or a number of characters, e.g. 60
---
```

The key is read from the document's frontmatter, from the project's `myst.yml` through `extends`, or from the editor's own `export.shortCaptions` — in that order, the document having the last word, as for `slides:`. mystmd reports it as an extra key it ignores, which it is: nothing in the export depends on mystmd knowing it. The editor applies the same rule to its own `{list-of-figures}` and `{list-of-tables}`, from the same shared code, so that the list you proof-read is the list that will be printed.

One repair travels with them. `myst-to-tex` writes every caption as `\caption[]{…}`, and the brackets are LaTeX's *short* caption — exactly what the two lists print. Written empty, they give a list of numbers with nothing beside them, which is invisible until the day a document asks for the list. The export's `.tex` post-processing drops the empty brackets, so LaTeX falls back on the real caption; a long caption therefore appears in the list in full, which is what the author wrote and what they alone can shorten.

### Floated figures and tables

A figure or a table can leave the flow and let the text run beside it:

```
:::{figure} spectra.png
:label: fig-spectra
:class: float-right
:figwidth: 40%

The measured spectra.
:::
```

`float-left`, `float-right` and `float-center` are classes rather than an option of their own, and that is the point: `:class:` is an option mystmd knows, so it keeps the word on the node and passes it to the HTML site, where an option it has never heard of is dropped — with a warning — before anything downstream can read it. The same word therefore styles the preview, reaches the site as a class, and tells the LaTeX export what to do.

`:figwidth:` becomes the width of what floats. Failing that, `:width:` is used -- a floated figure is its image plus a caption, so an author who writes `:width: 30%` on one means the thing to be three tenths of the column. With neither, the float takes about 45 % of the column. The image inside fills that width, since it is the figure, not the image, that has left the flow.

`float-center` is not a float at all, and is named one only so the three live together: it is a narrower block with the text above and below it, which is what `figure` already does in LaTeX.

In the preview the float is contained by the chunk that holds it, so the wrapping stops at the next heading — where the author expects it to stop. Without that it escaped into the rest of the document and text three sections below went on wrapping around it.

To stop it earlier, `:::{float-clear}` on its own ends the wrapping where it stands, as `\wrapstuffclear` does in LaTeX: what follows starts below the figure instead of beside it. It is the same thing everywhere -- an empty `div` carrying a class both stylesheets know, plus, for the LaTeX chain alone, a raw node holding the macro the export already uses for the breaks it makes by itself at each section. `{clear}` is accepted as a shorter spelling.

A float inside an admonition is contained by that box, which grows to hold it. Worth saying because it did not: a box is sized by its text, and a figure taller than the text beside it was drawn straight through the bottom border.

In a LaTeX export the figure and the table are wrapped, through the `float-lists.mjs` plugin and the `.tex` post-processing, and the packages are added for you. Two can do the job and the document uses whichever your installation has: `wrapstuff` when it is there, `wrapfig` otherwise.

The difference is a visible defect rather than a preference. With `wrapfig`, when the text beside a figure runs out before the figure does, everything that follows stays indented by the width of the figure — the next section title included. `wrapstuff` provides `\wrapstuffclear`, which ends the wrap where it is asked to, and the export puts one before the next sectioning command of every float it wraps. `wrapstuff` is recent, so an installation of a few years ago will not have it; the document still builds there, with the old behaviour.

On an HTML site the class travels by itself — mystmd keeps a directive's classes on the node and the theme renders them — but the site has no idea what the word should mean. The editor therefore installs `myst-plugins/mystral-site.css` beside the plugins and declares it as `site.options.style`, which is MyST's own hook for a custom style sheet. The file is then copied into the built site under a hashed name, as mystmd does with every file option, so it is not the one to look for in the output folder: what tells you it arrived is the stylesheet link in the page's `<head>`. Only one such file can be declared, so a project that already names one keeps it, and the editor says so rather than overwriting: the rules to copy are in that file.

Two things do not travel by themselves. The first is the layout: a MyST site lays an article out as a CSS grid, one row per top-level block, and a grid item's `float` means nothing to its siblings — the figure came out narrow and aligned left with the text obediently below it. No stylesheet can mend that, since the float and the text have to share a block; the plugin therefore wraps the figure and what follows it, up to the next heading, in a `div` of its own. That is the same grouping the editor's preview gets for free from its chunks, which is why the preview was right from the start. The wrapper costs nothing elsewhere: the LaTeX writer walks a `div` and emits its children, so the `.tex` is unchanged.

The second is the width: `:figwidth:` is read by mystmd into the image, not into the figure, and a figure that still spans the column floats around nothing. The plugin turns the width into a class — `float-w40` and its neighbours, rounded to five points — which the style sheet reads. Without a width the float takes about 45 %, which is also what a floated `{table}` gets: `:width:` is an option of the editor's own table directive and mystmd has none to read.

LaTeX's own limits apply in either case and are worth knowing: a wrapped figure needs text after it to wrap around, two of them close together cannot both wrap — one is deferred, and `wrapfig` says so with `Collision between wrapping environments` — and a wrap does not split across a page break. None of this is visible in the preview, which has neither pages nor LaTeX's placement rules, so a floated figure is the one case where the printed page deserves a look.

### Quizzes

A quiz from the **labquiz** package, presented as a button:

```
:::{quiz} quiz quiz7
:button: Questionnaire
:dropdown: Answers
:::
```

The first argument names the `QuizLab` instance, the second the key of the quiz in its bank. The first argument is the name of the instance the document itself built in an earlier cell, under whatever name its author chose; a single argument leaves it to the usual name `quiz`. `:button:` is what the button says, and `:dropdown:` puts the output in a disclosure, open, so a quiz that has been done can be folded away without clearing it -- with the summary it is given, or the button's label.

The directive actually produces is an ordinary code-cell running `quiz.show('quiz7')`, dressed differently. A quiz is a live widget, so it needs a host that survives the re-render of its chunk, an output area the labquiz shim can draw into, and a place in the kernel -- everything a cell already is, and none of which a role could provide. Only the dressing changes: no toolbar, the code folded away, one button. The button does not run anything itself, it presses Run, so there is one execution path and not two that drift apart. ⌥/Alt-clicking the button opens the cell for checking or editing.  In inline mode, the pencil reveal the directive source which then can be edited. 


A failure is reduced to its last line -- eg `KeyError: "Quiz 'quiz5' not found in bank."`, `NameError: name 'quz' is not defined`.

Hiding the toolbar hid the controls that open the cell, so the button carries them: ⌥/Alt-clicking it opens the cell instead of running it. That is also the way to the directive's own markdown source, through the toolbar's `✎`, which matters because a block holding a code-cell is rendered even with the caret inside it: in inline mode there is no other way to edit a `{quiz}`.

On an HTML site the directive becomes a real executable code cell, through the `quiz.mjs` plugin. A site set up by the editor already declares `jupyter.lite`, so a reader gets a kernel in the browser and the quiz is playable there; labquiz runs under JupyterLite. A static snapshot of the widgets was the alternative and was rejected: it would show a quiz that answers nothing.

In a LaTeX or PDF export, nothing. The same node makes the LaTeX writer print the cell's source, and no `visibility` in mystmd is conditional on the output format, so the `.tex` post-processing removes any environment whose whole content is a single `obj.show('key')` call -- the environment is read rather than chosen, since the template decides whether it is `verbatim` or `lstlisting`.

**A property worth knowing**: that filter identifies the block by its content, which is the only handle left once the writer has dropped everything else. So `obj.show('key')` appears nowhere in a `.tex` or a PDF -- including in a code block an author wrote on purpose, to show how a quiz is displayed.

### Cards and grids

A **card** is a titled block, with an optional header and footer, which may as a whole be a link:

```
:::{card} Card title
:header: A header
:footer: A footer
:link: https://mystmd.org

The body of the card.
:::
```

`:url:` is the specification's own name for the link and `:link:` its alias; both are read. The sphinx-design spelling works too, and means the same thing: a line of `^^^` closes the header, a line of `+++` opens the footer, the rest is the body.

A **card must have a body**. mystmd refuses one that has none -- *required body not provided for directive: card* -- and produces no card at all, so the editor refuses it in the same terms rather than showing something an export would drop.

A **grid** is a responsive row, and its argument is the part that puzzles everyone:

```
::::{grid} 1 1 2 3
:::{card} First
Its body.
:::
:::{card} Second
Its body.
:::
::::
```

Those four numbers are **counts of columns, not widths**, one per screen size: under 768 px, then 768–1024, 1024–1280, and beyond 1280. So `1 1 2 3` means one column on a phone, one still on a small tablet, two on a medium screen and three on a large one. Items fill the columns by themselves -- six cards in a three-column grid make two rows of three. A single number is enough when the layout does not change: `{grid} 2` is two columns everywhere, the last number being repeated for the sizes left unnamed.

`{grid-item}` is how an item takes more than one column, through `:columns:`, counted in the same columns the grid declares:

```
::::{grid} 1 1 12 12
:::{grid-item}
:columns: 4
One third.
:::
:::{grid-item}
:columns: 8
Two thirds.
:::
::::
```

Hence the idiom of declaring twelve columns and using them as a ruler. `grid-item-card` is an alias of `card`: a card placed in a grid is already one.

The breakpoints are measured on the **window**, not on the pane, which is mystmd's own rule and is kept here so that a layout seen in the preview falls the same way on a built site. In dual-pane mode the preview is half the window, so a grid may draw three columns in a panel that is only half as wide as the screen it is sizing itself for.

**In a LaTeX, PDF or Word export**, these are among the directives mystmd itself drops -- `Unhandled LaTeX conversion for node of "card"`, and the node goes *with its children*, so a document whose content lives in cards exports a hole rather than a plainer box. The editor's `cards-grids.mjs` plugin therefore retypes a card as an admonition, which every writer knows, and a grid as a row of LaTeX `minipage`s whose widths come from the grid's column counts and each item's `:columns:`. The same plugin rescues `{dropdown}`, which mystmd writes as an HTML `details` element and the LaTeX writer drops as well: paper does not fold, so what was hidden is simply shown under its title.

A figure inside a grid stops floating: a `figure` inside a `minipage` is not a degraded layout but a failed build (*Not in outer par mode*), so the `.tex` post-processing turns it into a centred block with a `\captionof`, which keeps the number, the cross-references and the entry in the list of figures.

The conversion is asked for rather than automatic. A mystmd transform is told nothing about the format being built, and a plugin cannot teach the LaTeX writer a node type, so converting unconditionally would flatten the cards and lose the grid layout **on the site as well** -- in the editor's own "MyST site" pane and in any build of yours. The editor therefore sets `MYSTRAL_STATIC=1` on its export commands and on nothing else. To get the same treatment from your own command line:

```bash
MYSTRAL_STATIC=1 myst build --pdf
```

(Roles)=
### Text sizes

LaTeX's ten size commands exist here, under their own names, as **roles** for a run of text and as **directives** for whole blocks:

```
A line with {Large}`something bigger` in it, and {small}`an aside`.

:::{footnotesize}
A whole paragraph set smaller, with its lists and its tables.
:::
```

The names are LaTeX's, in LaTeX's order: `tiny`, `scriptsize`, `footnotesize`, `small`, `normalsize`, `large`, `Large`, `LARGE`, `huge`, `Huge`. The capitals are part of the name — `Large` is not `large` — which works because a role name is matched without folding case, here as in mystmd.

Sizes are relative and compound, as they do in LaTeX: a `{small}` inside a `:::{Large}` is small relative to what encloses it, so a slide, whose type size is its own, carries them along without anything being set twice.

What a reader sees depends on where the document is going, and the name is what travels rather than a number. A LaTeX export writes `{\Large …}` inline and `\begingroup\small … \par\endgroup` around blocks, so the document class decides the size — a deck set in 11pt and an article in 10pt each get the `\small` they should. A site reads the class from `mystral-site.css`, which the editor installs beside its plugins, at LaTeX's ratios for 10pt so that the page reads like the preview. In Word the words arrive and the size does not: that writer drops a node it has no handler for *together with its children*, and it knows neither `span` nor `div` — the same trade `==highlight==` makes, and for the same reason.

The ratios used in the preview and in the deck are `textSizes` in `config.json`, which may be changed name by name; see [customisation](customisation.md). They are what this editor shows, not a promise about every medium, which is what makes them safe to adjust.

Both forms reach an export through `text-sizes.mjs`, installed with the other plugins. Without it mystmd would meet a role it does not know, say so, and the words would go with it — the trap the proof family and the exercises fell into before.

## Roles

:::{table} Roles
:label: roles

| Role | Origin | Notes |
| --- | --- | --- |
| `eq` | Library | Reference to a numbered equation |
| `ref` | Library | Reference to a label |
| `numref` | Library | Numbered reference, `%s` substituted with the number |
| `proof:ref`, `prf:ref` | This work | `numref` under the names mystmd gives it for the proof family |
| `math` | Library | Inline mathematics |
| `abbr`, `abbreviation` | Library | Abbreviation with a title |
| `sub`, `subscript`, `sup`, `superscript` | Library | |
| `raw` | Library | |
| `cite` | This work | A bibliography citation; `[@key]` is the usual spelling |
| `eval` | This work | Evaluates a Python expression and inserts its result in the text flow |
| `abbr`, `abbreviation` | markdown-it-docutils | An abbreviation and its definition: `` {abbr}`FFT (Fast Fourier Transform)` ``. Terms declared in the frontmatter are recognised in prose without it — see *Abbreviations*, above |
| `index` | This work | Marks a term for the index, showing it and nothing more. `single`, `pair`, `triple`, `see` and `seealso` prefixes, and the `text <term>` form — see *Index*, above |

:::

`eval` inserts a result, not a string. An object that knows how to draw itself -- through `_repr_html_`, `_repr_svg_` or `_repr_png_`, the protocol Jupyter made standard -- is drawn, so `` {eval}`df.head()` `` renders the table and not its `repr`. A plotting call is the case that protocol does not cover, since `plt.plot(x)` returns a list of `Line2D` and draws into the current figure: the role therefore shows what the expression *drew*, as a notebook does, and the figure wins over the value. Figures that were already open are left alone, so one drawn earlier in the document does not turn up in the middle of a sentence.

That covers static output only. A live widget needs a host that survives the re-render of its chunk, which is what a code-cell provides and a role does not -- see *Quizzes*, above.

On an HTML site, `{eval}` is not evaluated at all: its value is the editor's, computed in the editor, and neither JupyterLite nor thebe updates it. A document exported after a run carries the values it had then, and one exported without a run carries none. Worth knowing before putting a figure in a sentence rather than in a cell.

The three reference roles — `eq`, `ref`, `numref` — are the ones Library already supported, and they are used here **unchanged**. `proof:ref` and `prf:ref` are added as aliases of `numref`, which is what they are in mystmd: there, only the kind `ref` substitutes the target's title, every other kind goes through the numbered template. Writing `` {proof:ref}`my-theorem` `` therefore renders *Theorem 1* here and exports as it stands. 
👉🏼 What *really changed* beneath them is what they point to something: this work resolves labels through a document-wide reference map. 

## Other MyST syntax

Not directives or roles, but part of what the editor renders, and all added in this work (also see [the general presentation](./presentation.md)). 
- `%` line comments: each line starting with a % is not rendered at all. Keyboard shortcuts are `Mod-/ or Mod-:` to quickly comment or uncomment a line or block of text. `Mod` = `Cmd` on macOS, `Ctrl` elsewhere.
  An HTML comment (`<!-- … -->`) is a different thing: it is HTML, and one
  never closed swallows the rendering down to the next heading -- CommonMark's
  rule for an unterminated HTML block, which mystmd applies as well. See
  [document organisation](./document-organisation.md).
- **definition lists**, in the Pandoc spelling mystmd follows: a term on a line of its own, then each definition introduced by `: ` or `~ `. A term may carry markup, a definition may hold several blocks — a quote, a code block, an image — and a term may have more than one definition. mystmd parses them natively and exports them as a LaTeX `description`; the preview renders them as `dl`/`dt`/`dd`.

  ```md
  Fourier series
  : A decomposition of a periodic function into harmonics.

  Term _with markup_
  ~ A first definition
  ~ A second one
  ```
- `~~struck out~~` and `==highlighted==`. Both are rendered in the preview and both survive an export. Striking out becomes a `delete` node, which every writer knows, so it comes out struck in LaTeX, on the site and in Word alike. Highlighting has no node: the MyST syntax tree offers none, and a plugin may add transforms but no renderer, so there is nowhere to teach a writer about one. What it becomes therefore depends on where the build is going: a `span` the site's stylesheet colours, or — for the file exports, which the editor marks as such — the text itself between two raw LaTeX fragments, coloured in LaTeX, where the editor adds `soul` to the preamble of a document that uses it. The reason for the split is that the Word writer drops a node it does not know *together with its children*, and it does not know `span`: a highlight written as a span does not reach Word without its colour, it does not reach Word at all. Two reservations follow from it, both about builds run by hand outside the editor, which sets no such mark: `myst build --docx` takes the site's shape and loses the highlighted words themselves, and `myst build --pdf` keeps the words but not the colour. Prefix either with `MYSTRAL_STATIC=1` to get what the editor gets. The editor's own exports are sound. The roles `` {del}`…` `` and `` {u}`…` `` remain, and are what mystmd understands on its own.
- footnotes (`[^1]`)
- reference-style links (`[text][ref]`),
- BibTeX citations (`[@key]`) with a `[bibliography]` marker,
- and heading numbering driven by the *Number headers* setting.

**Highlights in a LaTeX build of your own.** `MYSTRAL_STATIC=1` is enough for Word, and only half of what LaTeX needs. The colour comes from `\hl`, which belongs to the `soul` package, and a plugin cannot ask for a package: it emits nodes of the document's body, while `\usepackage` lives in the preamble, which belongs to the template. The editor adds it afterwards, as a post-processing pass of its own, which is why its own exports come out coloured. To get the same from your own command line, add the two lines once to your LaTeX template's preamble:

```latex
\usepackage{soul}
\sethlcolor{yellow!35}
```

Without them, LaTeX meets a command it does not know: in its usual non-interactive mode it reports the error and typesets the argument, so the words remain and the colour does not. Under pdfLaTeX, add `\usepackage{soulutf8}` as well — `soul` reads its argument character by character, which is what lets a highlight break across a line and also what makes it stumble on accented letters. XeLaTeX and LuaLaTeX neither need it nor want it.

Mermaid diagrams (as a fenced `mermaid` block) were added upstream. 

## Notes 

### `include`: labels are shared with included files

- Labels form one namespace for the document and everything it includes, and so do the numbers: a figure inside an included file is numbered in reading order along with the host's, and its headings take their place in the outline and in the section numbering. The complementary doc [include](include.md) covers this.

Two definitions of the same label are a conflict, not a merge. The host's definition wins, and the clash is reported on screen as well as in the browser console, naming the file and line of each definition. Prefixing the labels of a file meant to be reused is the usual way to avoid it.

### Frontmatter: `python`

A document's frontmatter chooses the Python namespace its code cells run in: `shared` (the default) for the namespace common to every document that asks for nothing else, `isolated` for one of its own, or a name for a namespace shared by the documents that give the same one. Variables are what is separated; imported modules, matplotlib's state and the working directory stay common. The complementary doc [executable-content](executable-content.md) covers it.

### Frontmatter: inheriting from the project

A document inherits the frontmatter written in its project's `myst.yml`, which may itself inherit from other YAML files through `extends`. Lists are combined, objects deep-merged, and the document's own values win. `extends` written in a document's own frontmatter is not a MyST key and is ignored, as mystmd ignores it.
The complementary doc [project-frontmatter-extends](project-frontmatter-extends.md) covers it.

### Option values that are not YAML

The library the preview is built on reads a directive's options by stripping the `:` from each line, joining what is left into a YAML document and loading it. mystmd does nothing of the kind: an option's value is a string, and the directive decides what to make of it. So two spellings that mystmd accepts — and that its own documentation uses — are not valid YAML:

```md
:header: "Treat", "Quantity", "Description"
:caption: A title: with a colon in it
```

The first opens a quoted scalar and then finds more text; the second looks like a mapping inside a mapping. Both raise a parsing error, so the directive does not render at all — the document exported and would not preview, which is the worst way for the two to differ.

A pass over the source quotes such a value before the library sees it, so YAML reads as a string what the author meant as one. Only values YAML refuses are touched: `:header-rows: 1` is still a number, `:linenos: false` still a boolean, and `:class: full-width` still a plain word. Nothing of this reaches the document — it is the copy handed to the parser that is repaired, not the text you are editing.

### Extending the set of Directives and Roles

The config file `config.json` does not add directives; it configures how the ones above are numbered and labelled, through `data_directives`. Genuinely new directives and roles can be supplied by the host page when the editor is embedded, through the `customDirectives` and `customRoles` options - a transform per target name.

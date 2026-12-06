---
title: Document Organization and Navigation
---

### Table of Contents
A collapsible, resizable left side panel displays a table of contents generated dynamically from document headings. When heading numbering is enabled, numbers appear in the panel. Clicking an entry scrolls both the editor and the preview to the corresponding section. Headings coming from an included file appear there too, in their place in the numbering, shown in italics: they belong to another file, so they cannot be dragged, and clicking one scrolls the preview alone. An entry that has subsections carries a chevron that folds it. Folding is not the panel's own state: it is the editor's, and the preview shows that same state, so a section folded anywhere -- the gutter, the outline, the arrow beside a heading in the preview -- is folded everywhere, in the dual pane as well. In Preview mode, where there is no editor to fold, the preview and the panel fold on their own.

**Drag-and-Drop Section Reordering**

Document sections can be reordered directly from the table-of-contents panel by drag and drop. The operation moves in the Markdown source the full text spanning from the heading to the end of its subtree.

A move is not confined to one parent: a subsection can be carried into another section, and the levels of the moved block follow the place it lands in. Dropping on the upper half of an entry makes the block its previous sibling, and on the lower half its next one — in both cases it takes that entry's level, so a `###` dropped between two `##` becomes a `##`, and everything under it is shifted by as much. Dropping on the lower half of a heading that stands *above* the dragged one means entering its section instead: the block keeps its depth there, lands after whatever prose the section holds in its own name, and the drop line is drawn indented to say so. When the level would change, the entry under the pointer shows the level the block is about to take.

Two moves are refused rather than written: a section dropped inside its own subtree, and one that would push a heading past six levels. A heading not written with hashes cannot be shifted in place either, and the move is refused with a message rather than guessed at.

:::{figure} figures/table-of-contents.gif
:name: toc
:alt: toc
:width: 95%

Table of contents is a collapsible and resizable panel, with drag & drop capabilities to quickly reorder document contents.  
:::

A `:::{toc}` directive (aliases: `table-of-contents`, `contents`, `toctree`) can also insert a table of contents **inline inside the document body**, where it is exported and printed with the rest. It supports an optional title argument, `:depth:` to limit the levels shown, `:context: section` to restrict the list to the section it is written in, and a `:dropdown:` flag that wraps it in a collapsible `<details>/<summary>` block. When heading numbering is active, section numbers are preserved in the inline TOC links. 

:::{figure} figures/toc.gif
:name: toc2
:alt: toc2
:width: 

Demo for inline toc (in section context).
:::

👉🏼 Also see the dedicated [toc](toc.md) document.


### Multi-Document Tabbed Editing

Several documents can be open simultaneously in a tabbed interface. Each tab maintains its own state (file, scroll position, comments, bibliography, theme). Tabs are reordered by drag and drop. Inactive tabs are suspended after a configurable timeout to limit memory use, then restored on reactivation.

:::{figure} figures/tabs.gif
:name: tabs
:alt: 
:width: 95%

Several documents on the tabbed interface, which can be reorganized by drag & drop. 
:::
  

### Section Folding

Headings can be folded individually (chevron marker in the editor gutter) or globally at load time (option `unfoldedHeadings`). The YAML frontmatter can also be folded.

### Comments

This follows MyST spec: lines starting with `%` are hidden from the preview. Keyboard shortcuts are `Mod-/ or Mod-:` to quickly comment or uncomment a line or block of text. `Mod` = `Cmd` on macOS, `Ctrl` elsewhere.

**HTML comments are not the same thing.** A `<!-- … -->` is HTML, so it reaches
the preview as HTML: invisible, which is what one wants, but obeying HTML's
rule rather than MyST's. A comment that is **never closed** swallows everything
after it -- not a defect of the editor but what CommonMark prescribes for an
unterminated HTML block, and what mystmd does at build time too, so the document
would be published with the same hole. The symptom is unmistakable: the
rendering disappears from that point to the next heading, which is where the
preview cuts its chunks. If a passage vanishes for no reason, look for a `<!--`
above it. A `%` comment has no such trap, since it ends with its line.

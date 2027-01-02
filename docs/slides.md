---
title: Slides
---

A deck here is not a different kind of file. It is a document, cut into slides by markers it already knows how to write — which is the whole point: the admonitions, the cross-references, the bibliography, the maths with the document's own macros, the `{include}`s and the outputs of code cells are all still there, because nothing was converted.

:::{note} What exists so far
The **view**, the **presentation** and the **exports** are in place: the document cut into slides, drawn at projector size with the overflows flagged, projected one at a time with the cells still live, and written out as a standalone HTML deck or printed to PDF. A PDF comes out of the print dialog, and the deck exports to one standalone HTML file. What remains is polish, and it reads the same cut — that is the reason the cut lives in a function of its own.
:::

## Cutting a document into slides

Two markers, each in two spellings:

```
First slide.

---

Second slide.

----

Revealed after it.
```

`---` ends a slide. `----` ends a *fragment*: the part after it belongs to the same slide and is revealed separately during the presentation. Fragments are cumulative — what has been revealed stays on screen, which is what one wants when uncovering a list point by point.

In the slide preview a fragment marker shows as a small numbered circle in the slide's left margin, outside the text, saying in which order the parts come up and how many steps the slide takes. It is drawn out of the flow and takes no room: a slide with fragments is laid out exactly like the same slide without them, so the preview shows what the projector will. A marker between two list items is given back the spacing of the single list it was written as; an ordered list, however, starts again at one after the cut, so write the next number yourself (`3.` after the marker) if you want the count to carry on.

`+++` and `++++` mean the same two things:

```
First slide.

+++

Second slide.

++++

Revealed after it.
```

Both spellings work in the same document, and nothing distinguishes them once the deck is cut. Which to use is a matter of where the document comes from and what else you want to write in it.

`---` is what Marp, reveal.js and remark use, so it is what you already write if you have made slides elsewhere. `+++` is MyST's own structural division — the thing that separates the cells of a notebook — so it is already in any document converted from one, and it is the spelling to prefer when a page is both a deck and a notebook.

### Choosing one  

By default both spellings cut, which is convenient and leaves neither free. `slides.marker` picks one instead, and what it buys is what the other spelling goes back to meaning:

```yaml
slides:
  marker: plus
```

With `plus`, only `+++` cuts and `---` is a horizontal rule again — the line you asked for, drawn where you asked for it. With `dash`, only `---` cuts, which is what a document converted from a notebook usually wants: its `+++` lines are cell boundaries, and nobody asked for them to become sixty slides. With `both`, the default, either cuts and neither is free.

It governs **slide cuts only**. `----` and `++++` are fragment markers under every setting: a four-dash rule is an odd thing to write on purpose, where a three-dash one is not. And `***` and `___` are horizontal rules whatever you choose — they have always been the way out, and remain the shortest one.

`+++` can also carry metadata, the way MyST does it — `+++ {"fontSize": 44}` — and that is read. The comment block described under *Settings for one slide* still wins over it, and is the better place: strict JSON with its quotes is a poor thing to ask of someone writing a lecture.

One rule to learn, and it is markdown's own, not ours: **a blank line before the marker**. `----` written directly under a line of text is a level‑2 heading in setext syntax, not a rule — exactly as `---` directly under text is. The same mistake, and the same remedy, for every one of these markers.

A document written before any of this can be cut without touching it: `slides.cutAtHeading: 2` in `config.json` also starts a slide at every `h1` and `h2`. Explicit markers always cut, whatever that setting says.

Nothing inside a fenced block cuts anything. A `# Choix de m` in a Python cell is a comment, a row of dashes in an example is a rule someone is showing, and a `:::{note}` holding a heading is still one admonition. Only what the document says at its own level divides it.

## The view

### Notes and bibliography

The notes collected from `[^label]` definitions and the bibliography built from the cited keys are appended after the last block of the document. In a deck they would make one very tall slide, and there is nothing to be done about it in the source: there is no heading to cut at and no text to write a `+++` into, since the section does not exist until it is rendered.

So a deck spreads them over as many slides as they need, and does it by measuring rather than by counting. Counting would be the obvious thing and is the wrong one: on a default slide the usable height is 622 pixels and the entries of a bibliography run from 36 to 182 — one line to five. A fixed number of entries per slide, set for the short ones, overflows on the long ones; set for the long ones, it leaves half a slide empty.

The section is therefore laid out once in a box that is a slide in every respect — same stylesheet, same geometry, same type — each entry is measured where it will be shown, and the entries are packed into slides greedily. The title and the rule above it go on the first of them only: a heading repeated on three slides reads as three sections. Numbering carries across, and a note longer than a whole slide takes a slide of its own rather than being cut in two mid-sentence — the view marks it as overflowing, as it marks any other slide that does not fit.

The measurement is redone when the section changes or when the geometry does — a different slide size, type size or margin, or a header and footer appearing — and at no other time, so typing in the document costs nothing.


The **Slides** button — or `Mod-Shift-m`, which `shortcuts.modeSlides` can change — puts the cut document in the preview pane, beside the source. The slides follow one another vertically and scroll like a document, so the rhythm of the deck is visible at a glance and the source stays under the author's eyes.

The two panes scroll together, by the slide. Moving the deck puts the source on the first slide seen whole — the one at the top of the pane, or the next one when that one is cut — and moving the source puts the deck on the slide the first visible line belongs to. What is brought to the top of the source pane is where the slide *begins*: its cut, the `---` or `+++` that opens it, or its heading when the deck cuts at headings. A slide's head renders nothing — the cut itself, and the `%` lines that configure the slide — and those lines are the ones most often worth editing, so anchoring on the first line one can see on the slide would have left them just above the top of the pane. It is one rule read from both ends, and the granularity is the slide: scrolling the deck slowly moves the source in steps rather than gliding, there being no line of source halfway down a slide to glide to. Unlike the dual pane, this needs no setting and has none: in slide preparation, reading the source of the slide in front of you is what the two panes are for. Whichever pane the hand is on holds the sync for a fifth of a second, so the correction one pane makes to the other is never read back as a scroll — without which the two would walk each other down the deck.

Each slide is drawn at its **nominal size** — 1280×720 by default, `slides.width` and `slides.height` in `config.json` — and then optically reduced to the width of the pane. This matters more than it sounds. A preview that let the text reflow to the width of the panel would wrap it differently from the projector, and would report an overflow where there is none or miss one that is there; it would lie, which is worse than having no preview. Reduced optically, what fits fits, at any panel width — so a half-width pane is not "too narrow", and the question of how wide to make it stops mattering.

The text is bigger than a document's, as it must be: `slides.fontSize` sets it, 28 pixels by default, and everything on a slide — headings, lists, maths, code, cell outputs — is sized in em, so that one number scales the whole slide together. The size is nominal, measured inside the 1280×720 box and reduced with it, so it means the same thing in a half-width panel and on the projector. As a rule of thumb, about fifteen lines of body text fit at 28 and eleven at 36; raising it is the quickest way to find out which slides are carrying too much.

**Code cells have their own size**, `slides.cellFontSize`, 18 by default. They need one: a cell's stylesheet is written in rem, which is rooted at the document rather than at the slide, so raising `fontSize` leaves every cell exactly as small as it is in an ordinary preview — and code is the one thing on a slide that has to be legible from the back of the room. It is smaller than the prose by default, because a line of code carries more characters and because code shown in a lecture is usually being pointed at rather than read through.

### Per deck, in the frontmatter  

What a deck looks like usually belongs to the deck and not to the machine it is opened on — a 4:3 room, or a lecture whose slides carry three lines in very large type. A `slides:` block in the document's frontmatter overrides `config.json` for that file alone, and travels with it:  

```yaml
---
title: Fourier series
slides:
  fontSize: 40
  cellFontSize: 28
  width: 1024
  height: 768
  verticalAlign: center
  cutAtHeading: 2
---
```

`fontSize`, `font-size` and `fontsize` are all accepted, as are `cutAtHeading` and `cut-at-heading`. The four sizes — `width`, `height`, `fontSize` and `cellFontSize` — take a plain number of nominal pixels or any absolute CSS length: `fontSize: 24pt` and `fontSize: 32` are the same slide, and `2em` is read against the browser's own 16 pixels. A percentage or a viewport unit is refused and the default kept, with a line in the console saying so: both would resolve against something the deck does not know, and a nominal slide that followed the window would stop meaning the same thing in the panel and in the room.

### What `width` and `height` are for  

Not for how big the slides look — that is the zoom, below. They are the **shape of the box and how much goes in it**.

The shape first: `1280×720` is 16:9, `1024×768` is 4:3. Since the slide is always scaled to the width of the pane, what you see of these two numbers is the aspect ratio, and that should be the projector's.

Then the capacity. What decides how much text a slide holds is not the type size on its own but its size *relative to the box*: at `fontSize: 28` in a 1280-wide box a line runs to about seventy characters, and twenty-eight-pixel lines fit about fifteen times into 720. Double the box and leave the type size alone and you have halved the type, in effect, and doubled what fits. So in practice you set the pair once, to the room's projector, and from then on `fontSize` is the knob — it is the only one of the three that says anything about the deck rather than the hardware.

They matter again later, and more literally: the standalone export and the printed PDF will use these as real dimensions.

### A header, a footer, a background  

```yaml
---
title: Fourier series
slides:
  header: "Signal processing — M1 | {section} |"
  footer: "J.-F. Bercher | | Slide {n}/{total}"
  background: "#f7f7f5"
  padding: 28px 56px
  transition: fade 700ms
  headerStyle: "font-size: 18px; color: #888; border-bottom: 1px solid #ddd"
---
```

The header and the footer are the same thing: one line, three parts separated by `|` — left, middle, right. An empty part takes no room, so `Course | | {n}` puts the title at one end and the number at the other, and `| {section} |` leaves a section title alone in the middle. A literal pipe is written `\|`.

The parts are positional, with no special case: two parts are the left and the middle. "Two parts mean the two ends" would have read better in the common case and been a rule to remember everywhere else; writing `| |` says where things go.

Three placeholders are replaced in any of the four:

| | |
|---|---|
| `{n}` | the slide's number |
| `{total}` | how many slides there are |
| `{section}` | the title of the section the slide belongs to |
| `{subsection}` | the title of the sub-section, one heading level below |
| `{time}` | the clock, without its seconds |
| `{elapsed}` | how long the projection has been running |
| `{remaining}` | what is left of `slides.duration` — then past it, negative |

A section is the heading the deck is cut at — with `cutAtHeading: 2`, every `##` opens one, and the slides that follow belong to it until the next. A deck cut by markers alone declares no such level, and level 2 is then assumed: it is where a lecture's parts are usually written, and taking the `h1` instead would name the document on every slide, which says nothing.

A sub-section is the level immediately below, and nothing deeper: with `cutAtHeading: 2`, every `###` opens one. A fourth-level heading is a point inside a slide rather than a division of the lecture, so it names nothing here. A new section clears the sub-section, a sub-section belonging to the section that opened it — unless the same slide carries both, which is how a part and its first topic start together.

The last three move on their own. In full screen there is no clock on the screen and no window behind the slides, so the one place a speaker can look is the slide itself:

```yaml
slides:
  duration: 45
  footer: "{section} | {time} | {n}/{total}"
```

`{time}` is formatted by the platform, so it reads 14:20 here and 2:20 PM on a machine set to think so. `{elapsed}` counts from the moment the projection started and `{remaining}` down from `duration`, in minutes, both written mm:ss with the hour added when there is one. Past the end `{remaining}` goes negative — `-02:34` — which is the number one actually needs at that point. `r` puts the timer back to zero during a talk, for one that starts late or a question session to be timed separately; leaving the deck and coming back starts it again.

A part asking for `{remaining}` when no `duration` is declared shows nothing at all, the same rule as a section a slide has not got. And a deck whose furniture asks for none of the three is never ticked: the clock only runs when something on screen is waiting for it.

Writing `{n}` anywhere takes the number out of the badge in the corner, so it cannot be shown twice; leave it out and the badge stays as it was.

A part that mentions `{section}` or `{subsection}` shows **nothing at all** on a slide that has none — the title slide, or every slide before the first `###`. That is deliberate: `Fourier analysis — 3/12` is wanted and ` — 3/12` is not, and dropping the part is more predictable than guessing which punctuation to tidy away.

The rule applies to each part, not to the whole line, which is the way out of its coarseness. `{section} | | {subsection}` keeps the section at the left end on the slides that open a part, and only the right end stays quiet until the first sub-heading; written as a single part, `{section} — {subsection}`, the whole of it waits for both.

```yaml
slides:
  header: "Signal processing — M1 | {section} |"
  footer: "J.-F. Bercher | | {n}/{total}"
```

**Quote a value that begins with a placeholder.** `header: {section} | | {n}` is not a string to YAML but the beginning of a mapping, and the file will not parse. `header: "{section} | | {n}"` is fine, and so is anything starting with a word: `Section {section}`.

The three columns are laid out with the outer two equal, so the middle one is the middle of the slide and not merely of the space the other parts leave.

`headerStyle` and `footerStyle` take CSS declarations as they stand. They are handed to the browser, which parses them, drops what it does not recognise, and keeps them inside the element they belong to — so a mistake costs that one line and never the stylesheet.

Both lines are part of the slide's column, so they reserve their own space and the overflow check counts them. A slide that no longer fits once it has a footer does not fit, and the editing view says so, which is the honest answer.

`slides.padding` sets the margin inside the slide — a CSS padding shorthand, `48px 56px` by default. It is the space above the header and below the footer as much as around the body, since both sit inside it, so `"28px 56px"` is the way to pull those two lines towards the edges without touching the sides. A value the browser does not accept is ignored rather than applied, so a typo costs the setting and not the layout.

The header and footer are **text**. They cannot hold MyST — a link, a date computed for you, a logo — because of how they are built, and widening that would be a different feature rather than a bigger string.

### How far through the deck one is

A footer that reads `Slide 7/24` is a count, and a count has to be read and then turned into a sense of where one stands. The same line also carries that sense directly: its background is filled, left to right, to the share of the deck already shown.

Nothing has to be asked for. The fill appears as soon as a deck has a header or a footer, since it is their background it borrows — a deck with neither shows none, there being nowhere to put it that would not cost height a slide cannot spare.

It is drawn while presenting, and only then: in the slide view the slides are laid out one after another and there is no *where one stands* to show.

```yaml
slides:
  footer: "J.-F. Bercher | | {n}/{total}"
  progress: true          # the default; false turns it off
  progressColor: "#2f6fd0"
```

The footer carries it when there is one, and the header otherwise — the line at the bottom is where an audience looks for this, but a deck with only a header should not be left without it. The default fill is a translucent blue, chosen so the text written over it stays readable; a solid colour reads more sharply and is the better choice for a line that carries no text. A `headerStyle` or `footerStyle` that sets a background of its own wins, being applied to the element directly.

### Settings for one slide  

A slide can answer for itself, in a block of MyST comments written directly under its marker:

In the slide view the editor suggests them: type `%` at the start of a line and the completion lists what a slide can set, with the colon already placed and the usual values for the key chosen. The list follows where the cursor is — the settings of the head block are offered where they would take effect, and `% slide-vspace:`, `% bookmark` and `% shortcaption:`, which act wherever they are written, everywhere.

```
---
% fontSize: 44
% verticalAlign: center
% header: ""
% background: "#1d1f21"

# One big idea
```

It goes under either spelling of the marker. When the deck is cut at headings (`cutAtHeading`) there is no marker to write under, so the block goes under the heading instead:

```
## A denser topic

% fontSize: 22
% cellFontSize: 16

...
```

Either way, only the block at the very top of a slide counts, so a `%` comment written further down stays a comment, and a second heading ends the block like any other content.

`% slideTop:` shifts everything on the slide up or down, in pixels — `% slideTop: -20` pulls the content twenty pixels towards the top edge, a positive value pushes it down. It is what to reach for when a slide simply starts too low, since it works whatever the slide begins with: a title, a list, a figure. It adds to the slide's padding rather than replacing a margin, so leaving it out, or writing `0`, changes nothing. The same key in the frontmatter's `slides:` block, or in `config.json`, sets it for the whole deck, and a slide that writes its own wins.

`% titleTop:` is the narrower one: it replaces the margin above the slide's own title, so `% titleTop: 0` puts the heading against the padding and a negative value pulls it further. It only does anything when the slide opens with a heading — for anything else, `% slideTop:` above is the answer. Unset, the title keeps the margin it has today, so nothing written before this existed moves.

`% captionFontSize:` sets the type size of this slide's figure and table captions, as a length relative to the slide's own text — `% captionFontSize: 0.7em`. Written anywhere else in the document rather than at the head of a slide, the same comment sizes the caption of the single figure or table written under it, which works in an ordinary document as well as in a deck. Unset, the slide follows `slides.captionFontSize`, and failing that the document's `captionFontSize`.

`% hidden: true` takes the slide out of the deck. The chunk stays in the document, in the ordinary preview and in every export that is not a deck -- a paragraph that explains something to the reader of the page but has no business on a screen read from the back of a room. The deck does not merely hide it: it walks past it, so the slide count and the arrows ignore it, and an exported deck has no blank page in its place. `% skip: true` is the same thing.

### Vertical space inside a slide

A line of the form

```
% slide-vspace: -60px
```

inserts a block of no height carrying that margin: negative, it pulls what follows up; positive, it pushes it down. `px`, `pt`, `em`, `rem` and `%` are accepted, and a bare number means pixels; anything else is left as the comment it was. A percentage is a share of the slide's *width*, not its height — that is CSS's own rule for a margin, and the Beamer export carries it as a share of `\textwidth` so that the nudge means the same thing in the PDF.

It is written as a comment, and not as a role or a directive, on purpose. mystmd ignores comments, so a deck adjusted this way still builds a site and a PDF without a word of warning, where an unknown role would draw one on every build and be thrown away before any plugin could see it. The same reasoning gave `% shortcaption:` its form. Outside the deck the line does nothing at all: it adjusts a slide, and only the slide view reads it.

Writing both — a `---` and then a heading, with `cutAtHeading` on — is one cut and not two. The marker and the heading that follows it belong to the same slide, so the block can go under either. The keys are `fontSize`, `cellFontSize`, `padding`, `background`, `verticalAlign`, `header` and `footer`, each overriding the deck's own for that slide alone. An empty value is an answer and not an omission: `header: ""` is how a title slide asks for no header.

The two cases this earns its place for are a title slide centred in the middle of a deck aligned to the top, and a dense slide that wants a smaller body than the rest.

`%` rather than something on the marker: `---` has to stay a horizontal rule as far as the renderer is concerned — that is what lets the cut be read from the rendered page, and what keeps slide and fragment markers apart. Text after it would stop being a rule and would need a parsing rule of our own, which means touching the cut itself. MyST also gives `---` brace attributes of its own, which is a second reason to leave it alone. A `%` line is already a MyST comment and already invisible.

What a slide declares is carried by the slide element itself, because everything it can override is a custom property the slide's own rules already read. Nothing is applied afterwards, and the exported deck and the printed page inherit it without a line of code. Values are filtered rather than trusted, so a stray quote or semicolon costs the setting and nothing else.

### Centring  

`slides.verticalAlign: center` puts the content in the middle of the box instead of flush with the top. Centring suits a deck of short slides; a lecture whose slides are uneven usually reads better flush to the top, where the titles line up from one slide to the next instead of drifting up and down. It is per deck too, so it can live in the frontmatter.

### Zoom, which is a different thing  

`Ctrl` (or `Cmd`) and the wheel, over the pane, makes the slides **bigger on screen**. There is a detent at 100%, and the level is remembered across sessions, like the width of a pane.

That is deliberately not the same control as the type size, and the distinction is what makes the view worth trusting. The type size changes *what fits on a slide* and belongs to the document; the zoom changes only *how big the picture of the slide is here* and belongs to whoever is looking at it. Enlarging the text to see better — the obvious shortcut — would make the pane disagree with the projector about what overflows, which is the one thing the view exists to get right.

So: if the slides look too small to read comfortably while editing, zoom. If they look too small *projected*, raise `fontSize` — and expect some slides to start overflowing, which is the view telling you something true.

A slide whose content does not fit its box is marked, with a red border and a band across its foot — in the editing view only. Projecting, exporting and printing drop the warning: it is addressed to the author, before the lecture, and by then there is nothing to be done about it anyway. That is the question the view exists to answer: a slide is a fixed box and a document does not know it is one, so the overflow is found here, before the lecture, rather than on the screen during it.

Everything stays alive in this view: the Pyodide kernel, the cell editors, the outputs. A cell can be edited and run while the deck is being written — and, later, during the lecture itself.

## Presenting  

The round **▶** at the top right of the pane starts the presentation, from the slide currently in view rather than from the beginning — so rehearsing the one slide you are working on costs nothing.

The pane then covers the window and asks the browser for real fullscreen. It asks rather than depends: a browser that refuses the request still gives a clean projection, because covering the window is done by the editor itself. `Escape` leaves, and so does `q`, which is the key a hand used to quitting things reaches for; inside a cell both are the editor's, as every key there is.

One slide at a time, centred, as large as the display allows — both dimensions fit, which is why a 4:3 deck on a 16:9 screen gets bars rather than a crop.

### Transitions  

`slides.transition` says how one slide gives way to the next: `none`, `fade`, `slide`, `slideUp`, `zoom`. `slide` and `slideUp` follow the direction of travel, so a slide arrives from the side you are going towards and comes back the way it left.

A duration may follow on the same line, because it is not a separate decision — one does not choose a transition and then, elsewhere, how long it lasts:

```yaml
slides:
  transition: fade 700ms
```

`700ms`, `1.2s` and a bare `700` all work; without one, 450ms, and nothing above three seconds.

There are five and there will not be many more. A transition is there to say *that was a slide, here is another*; past that it becomes a thing the room watches instead of listening to you. Anyone whose system asks for reduced motion gets none of them, whatever the deck declares.

They apply while presenting — the stacked editing view scrolls, so there is nothing to transition — and the exported deck carries them, since it is the same stylesheet and the same navigation.

### Moving through the deck  

| | |
|---|---|
| `Page Down`, `Page Up` | next, previous — **always**, even from inside a cell |
| `→` `↓` `Space` `Enter` | next |
| `←` `↑` `Backspace` | previous |
| `Home`, `End` | first slide, last slide fully revealed |
| click on the slide | next -- or **back**, with a finger, in the left three tenths of the screen; see below |
| `o` | the panorama — the whole deck at once |
| `l` | the laser pointer |
| `a`, `z`, `e` | write with the mouse or a finger, take back the last stroke, wipe the slide |
| `Escape`, `q` | leave |

Each step reveals the next fragment if the slide has one left, and otherwise moves on. Going back to a slide shows it as you left it — fully revealed — rather than making you uncover it again.

A click advances, except on something that was clearly aimed at: a cell's buttons or editor, a link, a figure to open.

**With a finger, the left of the screen goes back.** A tablet has no keys, so a tap that advanced and nothing that returned left a slide passed too soon out of reach. The left three tenths therefore mean *back* and the rest *forward*; the share is `BACK_SHARE` in `markdown/slidesView.js`, and three tenths rather than a half because a hand reaching for the middle of a screen in a dark room means "on". It applies to a finger or a pen and not to a mouse, which has a keyboard beside it and forty years of "a click advances": `slides.tapZones.who` says `touch` by default, `all` to give the mouse the same zones, `none` to restore what there was. A deck may set it for itself in its `slides:` block, and a deck that answers one of the two questions keeps the project's answer to the other.

**How many zones is a separate question from who gets them**, so there are two keys rather than one word trying to say both:

```yaml
slides:
  tapZones:
    who: touch     # touch | all | none
    how: four      # two | four
```

`how: four` gives the two zones a tablet used on its own still lacks. The **top band** of the screen opens the panorama -- and the same band closes it, back where one came from, so the gesture undoes itself; nothing but a title lives up there. The **bottom right corner**, tapped **twice** within the second, leaves the talk: a corner because nobody taps there to say something, and twice because ending a lecture by accident is expensive. A single tap in that corner does nothing at all, neither quitting nor turning the page. Two zones remain the default, since two are what one can learn without being told; the shares each zone takes are `BACK_SHARE`, `TOP_SHARE`, `CORNER_W` and `CORNER_H` in `markdown/slidesView.js`. A one-word shorthand is still read -- `tapZones: all full` -- and replaces both answers at once.

**The exported deck carries them**, as two attributes written into the file, so a lecture shown from the standalone HTML behaves as it does here -- which is the case that matters, a tablet being handed a file far more often than an editor. The four all work there, with one of them meaning something slightly different: the top band opens the deck's panorama, as here, and a click on a thumbnail or beside them puts it away; and the corner, tapped twice, **toggles fullscreen** rather than ending a talk a file does not have -- which is also how a tablet enters fullscreen at all, having no key to ask with. The exported deck also answers `o` and `Escape` for the panorama, as the editor does. Note what `who: touch` means on a desktop: nothing. A mouse keeps the click that advances, so a deck tried with a mouse will look as though the zones were not there at all -- `who: all` is what gives them to it.

### Pointing, and circling

`l` turns on a laser pointer: a red dot that follows the mouse. Hold **Shift**, or the button, and it draws; what it draws fades by itself in about a second and a half — long enough to close a circle around a term and see it whole, short enough that the slide is clean again by the next sentence. Nothing has to be erased, which is the whole difference with an annotation tool.

The key is there because the button often is not: a laptop trackpad has no button one can comfortably hold down while the finger draws, and a presenter remote has no pointer at all. Either gesture does the same thing, and holding both is harmless — the stroke ends when the last of the two is let go. `laserKey` changes which key it is: `Shift`, `Alt`, `Control` or `Meta`.

While the laser is on, a drag over the slide draws instead of selecting the text under it. That is deliberate and it is why the key exists at all: the browser reads a drag over a paragraph as a selection, and on a trackpad that is exactly the gesture one would otherwise make.

While the laser is on, a click **on the slide** no longer advances the deck: the button is drawing. A click **beside** it does — the band the window leaves over once the slide is scaled into it, whose width is whatever the two shapes leave and not a setting. That is the same rule writing has always followed, by simply refusing a contact that lands on no slide: the margin navigates, the slide belongs to the tool in hand. Without it, moving from one slide to the next meant putting the laser away and taking it out again. The keys still move too, which is where a speaker's hand already is. `l` again puts the pointer away, `Escape` leaves the presentation and takes it with it, and the panorama turns it off on the way in.

Colour, stroke width and fade are settings, per deck in the frontmatter or for every deck in `config.json`:

```yaml
slides:
  laserColor: "#ff3b30"
  laserWidth: 10
  laserFade: 1500
  laserKey: Shift
  laserGlow: 1.6
```

The width is in screen pixels and the fade in milliseconds — screen pixels rather than slide units because what the laser draws is a gesture made on the projector, not a part of the slide.

`laserGlow` is the halo around the dot, as a multiple of the dot's own radius: 2.2 is the soft glow a bright laser leaves on a wall, 1.6 the default, and 0 a bare dot with no halo at all. It is a setting of its own because the halo used to be tied to `laserWidth`, which meant a smaller halo could only be had by thinning the stroke as well.

### Writing on a slide

A pen writes. A talk opens with it ready, so nothing has to be turned on first: `pointerType` tells a stylus from a finger, so on a tablet **the finger navigates and the Pencil writes**, and the palm resting on the screen is a touch like any other, which is palm rejection for free. The stroke is red and a little thicker than the prose; `slides.ink` sets the colour and the width — `ink: {color, width}`, or flat as `inkColor` and `inkWidth` beside `laserColor` — both in pixels of the nominal slide, so a line keeps its weight relative to the text at any size of screen. `ink.pen: false`, or `inkPen: off`, opens a projection with nothing in hand, for a deck shown with a stylus and never written on; the palette or `a` then takes the pen up. A stroke is written down to a tenth of a pixel of the nominal slide, fine enough for `slides.ink.smooth` to have something to work with.

**A stroke settles when the pen lifts.** While the hand is moving it is drawn as one curve per sample, because the ink has to appear under the tip and not after it; once the pen comes up, the same line is refitted with as few curves as `slides.ink.fit` allows — six tenths of a pixel by default, `0` to keep every sample as it was drawn. On ten seconds of tight cursive, which is the unfavourable case, 421 curves become 77 and the companion file goes from 10.8 kB to 2.9 kB for that stroke, the drawn line moving by at most 0.8 px against a stroke 4 px wide. The fit costs about two milliseconds, paid once, at the lift. Order matters and measurement said so: run on the raw samples rather than the smoothed ones, the same fit chases the tremor and returns more curves than it replaces, which is why the smoothing above is not made redundant by this.

Writing belongs to the projection: in the ordinary slide view a pen is a pointer like any other, and scrolls the pane and selects the text, which is what one wants while writing a document rather than showing it. A hand resting on the glass is not writing either — a touch wider than `slides.ink.palmSize`, ninety screen pixels by default, is a palm and is ignored. Measured on an iPad, a fingertip reports some 63 pixels across, a palm 125 to 146, a pen tip one.

One tool answers the hand at a time — writing, erasing, choosing, pointing — and the one in force is what the pen and the mouse do. A finger navigates whatever is in hand: on a tablet it is the hand holding the thing, and tapping to move the deck on is worth more than drawing with a thumb. A deck shown where there is no pen to hold says `slides.ink.touch: true` and gives the finger the pen's rights. A talk opens with the pen ready unless the deck says `slides.ink.pen: false`, so picking up a pen and writing asks for nothing first — and turning writing off in the palette is a real answer, which it was not while the pen wrote whatever the palette said. The button in the corner is the way in on any machine: a tap unfolds the palette, where writing is one switch among the tools, and `a` does the same work from the keyboard. `slides.ink.button: false` puts it away for a deck that is only ever shown.

**Lines to write between.** A slide made for writing on can carry a guide: `% ruled: 12` in its head draws twelve faint rules down its writing area, `% ruled: 0` takes them away. A count rather than a spacing, because twelve lines mean the same thing on a laptop and on a projector where a measurement in pixels would not, and they are drawn by the stylesheet rather than written into the document — nothing enters the file but the comment, which mystmd drops from every output, so the page, the site and the PDF are untouched. They print, which is the point of a slide one wrote on. `slides.ruled` sets the deck's habit, zero by default: the palette's **+** gives its new slide a guide when the deck asks for one, and otherwise a clean surface, since a blank slide is as often a diagram as a paragraph.

**A twentieth of the pane down each side always turns the page**, whatever is in hand: nothing is written there, and a tap moves the deck on even while writing or pointing. Where a deck asked for the four zones, the band that opens the panorama is kept the same way, over exactly the height the zone occupies: that deck has already decided the top is a control, and until this the band took ink instead of opening, the click being eaten by the stroke it had just laid -- which reads as tap zones that are not taken into account. This used to be an accident of geometry — a tool refused to act beyond the edge of the slide, so the band around it kept navigating — which meant the way forward changed with the shape of the screen and vanished altogether when a slide filled the window. A rule one relies on in front of a room should be stated, so it is: `slides.ink.margin`, a share of the pane's width, `0` to give the whole slide to the tool.

A tap on it — or a right click, which is the same sentence said with a mouse — unfolds the palette: six colours, three weights shown at the weight they write at rather than as a number, a **+** that writes a blank slide after the one being shown — for the question that is not on any slide and the answer that wants a clean surface; it is born with a name of its own, the deck moves to it, and it is a slide of the document like any other, still there tonight — and the tools and actions a tablet has no keys for — write with a finger or the mouse, point with the laser, erase, pick strokes out with a rectangle, take back the last stroke, and wipe the slide. The laser is drawn in the colour **and the weight** picked here, read afresh on every frame, so changing either while it is on changes it under the hand; a deck's own `laserColor` and `laserWidth` hold until somebody picks one, and the halo follows the weight on its own. That is what the palette is for on a desktop, where there was no other way to set either. Pointing and writing are never both on. It stays open until the button is tapped again, so a colour and a weight can be tried without unfolding it afresh, and the pen writes on the slide but never on the palette itself. `slides.ink.palette` and `slides.ink.widths` say what it offers. What is picked there lasts as long as the editor is open and is written nowhere: a deck says what its ink should look like, a hand at the board says what this one line should look like, and the second is the passing one.

**Erasing** is the bevelled block in the palette — not an outlined square, which beside the rectangle that picks strokes out would be one shape asked to mean two things: turn it on and the pen rubs out whatever it passes over instead of writing, whole strokes at a time — the path itself is asked whether the tip falls on its stroke, within `slides.ink.eraser` pixels of the nominal slide, so a pass beside a stroke erases nothing. Reaching for a colour turns it off again, since picking a colour is asking to write. A pen that has an eraser end — a Surface pen, say — needs none of this and erases by being turned over, WebKit announcing that end as a pointer of its own. An Apple Pencil has no such end, and its double tap is a gesture the system keeps for native apps: it never reaches a web page, which is why the palette carries the switch.

**Moving what is already written** is the dotted rectangle. Turn it on and the pen stops writing: a drag draws a rectangle, and every stroke it encloses is picked out — enclosed and not merely touched, so that half of a neighbouring word is never carried off with the word beside it. A drag inside the rectangle carries the lot; a tap outside lets go. What is picked out is said with a halo rather than a colour, because a hand that has just chosen three words needs to see which three, not a recolouring of them. The move is written into the strokes themselves when the hand lets go, so a file saved afterwards says what the slide looks like now and nothing downstream has to learn a new word. `z` still takes back the last stroke drawn, not the last move. Reaching for a colour comes back to writing, as it does from the eraser.

**What is caught can be carried off.** A rectangle that has caught something puts a small menu above it — **Copy**, **Delete** — which goes away by itself at the first sign it was not wanted: the selection dropped, a new rectangle begun, the selection dragged, the deck moved on, the tool changed. With something taken, a press held still on empty slide, with the pen or a finger, offers to **Paste** it there, middle of what was taken under the point pressed; a press that travels is a rectangle being drawn and takes the offer back. What was pasted arrives selected, so it can be nudged into place at once. Deleting fills the same place a copy would, which is what makes it undoable: press somewhere and paste it back. What is held survives a change of tool and a change of slide and lasts as long as the editor is open; it starts empty. And with a selection standing, the palette turns on what is already there: a colour or a weight picked while the rectangle holds something recolours or re-weights that, rather than setting what the next line will look like. The selection survives it, so one can try a colour, then a weight, then move the lot.

Four tools answer the same pen now — writing, the eraser, the laser, the rectangle — and the button wears the one in force: a pencil, a block, a sun, a dotted rectangle. Exactly one is in force, and pressing the one in hand puts it down, which is how a projection goes back to being navigable everywhere. The palette says it too, but the palette is folded away most of the time and the button never is.

`z` takes back the last stroke of the slide, held down it unwinds them one at a time, and `e` wipes this slide, only ever this one: a key pressed in the middle of a talk must not be able to cost the whole deck. The laser and the ink never run together: one hand over a slide means one thing at a time, and turning on either puts the other away.

A stroke is stored in the coordinates of the nominal slide rather than of the screen, which is what makes it survive a tablet being turned, a different projector, and the deck being scaled to any window — the line stays where it was drawn, on the word it was drawn under. That is also what will let it be written to a file and printed later.

`slides.inkDebug: true` puts a panel of numbers over the projection: what the pen's events were, what became of them — a stroke refused, a slide not found, an end that never arrived — and what the deck's own machinery was doing in between. It exists because a tablet has no console and writing on a slide can only be judged on one. Set it while investigating, take it out afterwards.

**On an iPad, Scribble gets in the way.** iPadOS watches every Pencil stroke to decide whether it is handwriting to be turned into text, and while it deliberates it withholds the pen's pointer events: the first stroke of a letter arrives, the next one does not arrive at all, and a moment later writing works again. A finger meets none of that machinery, which is why a finger always worked and a pen did not. The slide view cancels the stylus's own touch events to keep them from being swallowed — the workaround Apple's forum settled on — and that was enough when tested on an iPad. If writing still stutters, turning off _Settings → Apple Pencil → Scribble_ cures it completely.

**A slide that has been written on gets a name.** When the projection ends, the editor writes one into the document, as a comment under the slide's title:

```
# Fourier series
% id: 3f2a8c1e-7b40-4e5a-9c21-5d0f2a6b7c88
```

mystmd drops comments from every output, so it shows up in no site, no PDF and no exported deck; it travels with the file through git and through mail, which a note kept beside the document could not. It is what lets ink come back onto the slide it was drawn on a year later, after the deck has been edited — rank cannot do that, and a fingerprint of the text dies at the first corrected comma. The price is a line the author did not write and one step of undo, which `% bookmark` already asks for, and for the same reason. The names are written at the end of a talk rather than during it: writing into the document re-renders the slide, and the ink lives in that element — so it is lifted off and laid back on, which you may see as a blink when you leave the projection.

**The ink is kept beside the document.** A deck and its annotations are two files with one name — `cours.md` and `cours.ink.json` — written when the document is saved and read back when it is opened. That is the arrangement a lecturer already knows: a clean document, and a copy of the year carrying what was written on it. "Save as" needs to be told nothing, since the companion is written at the document's own path rather than copied from one place to another, so `cours.md` saved as `cours-2026.md` leaves the first one untouched and gives the second its own ink. Annotate after the copy, not before, if you want the original to stay clean.

Where a browser was given no writable folder — every browser on an iPad reads one as a snapshot — the ink is kept in the browser's own storage instead, and every save says which of the two happened rather than leaving one to wonder. To carry the work off that machine, **💾📎 Save with companions** saves the document and everything that belongs to it, each one downloading itself where nothing can be written: the annotations, and the Python outputs if the document has code cells. What has no content is not written at all, and annotations that have not changed since they last left are not sent a second time. An autosave never does any of this: a browser springing a download nobody asked for, over and over, is worse than not saving.

**A deck travels as one file.** A lecture is a document, its annotations, its figures, its bibliography and the chapters it includes, and carrying those one by one between a tablet and a desk is where they get lost — renamed on arrival, or left behind. **📦 Export doc parcel** puts the lot in one `.zip`; opening one gives them back, unpacked into a folder on a desktop and mounted as a read-only folder in a browser. A parcel also opens **from a link**, and an address of the form `…/?bundle=https://example.org/cours.mystral.zip&mode=present` opens it on the way in, already projected — so a deck published on a site is a deck one hands out: the link opens it with its ink and its figures on whatever machine follows it, each keeping its own annotations from then on. See [local file management](local-file-management.md).

It is not folded into the `.myst.cache.json` next door, which holds cell outputs: that file is a cache and may be deleted without losing anything, and a year of annotations is not of that nature.

Where a browser may not write — every browser on an iPad, where a folder is read as a snapshot and saving means downloading — the companion is offered as a second download, so that the two files stay together wherever they land. A copy is also kept in the browser's own storage, which is what finds the ink again when the same document is reopened in the same browser without a file having travelled.

Strokes are stored in the coordinates of the nominal slide, so a companion file is portable: written on a tablet, read on a desktop, printed from either.

### Enlarging a figure

A projected figure is as small as the room is large, and the moment it matters is the moment somebody asks about it. While the deck is being shown, **a click on a figure puts it on the whole screen**, with its caption, and the next click -- or any key at all -- puts it back. No modifier: a click on an image did nothing in a projection, so nothing was taken from anything, and a tap works the same way on a touch screen.

What is behind it is the deck's own background, not a dark scrim: a line drawing with no background of its own, or a plot whose axes are black, reads on the slide and would disappear on black. The caption keeps the size it has in the deck -- the slide is laid out at its nominal width and drawn scaled, so what the room sees is the slide's type size multiplied by that scale, and the enlarged figure is told that product. Only the size of the picture changes.

The figure shown is a copy, and the original never moves: taking the node out of its slide would lay the whole chunk out again, cells, editors and outputs included, for the length of a question. What that costs is a still picture where a cell's output would have gone on updating.

Any key closes it and does nothing else — one press to put the figure away, the next to move the deck on. The laser stays usable over an enlarged figure, which is the reason it is drawn above it.

A figure drawn by a code cell keeps the viewer it already had, with the wheel to zoom and a drag to move: a plot is something one goes *into*, where a document's figure is composed and wants to be seen whole. The two are now both painted where they should be — that viewer used to open in the page's body, which during a real fullscreen projection is painted nowhere at all.

### Finding a slide: the panorama

A question from the room is rarely about the slide one is on. `o` lays the whole deck out as a grid of thumbnails — *o* for overview — and the arrows move a cursor through it: left and right by one slide, up and down by one row, `Home` and `End` to the ends. The mouse moves the same cursor, so pointing and typing never disagree.

| | |
|---|---|
| `Enter`, `Space`, a click | leave on the slide under the cursor |
| `Escape`, `o`, `q` | leave, back to the slide the panorama was opened from |

The two ways out differ on purpose. Leaving by `Escape` is a change of mind and takes you back where you were; leaving by `Enter` or a click is a move, and the slide you land on arrives with its transition like any other.

The thumbnails *are* the slides — the same elements, reduced — so what is on them is what the room will see: figures, cell outputs, everything. A cell left running goes on running while you look, and its output appears in the thumbnail. Nothing is suspended, there being nothing to gain by it.

How many columns the grid uses is not a setting: it takes the arrangement that makes the thumbnails largest while still showing the whole deck, up to four. A deck too long to fit that way scrolls rather than shrinking into stamps — one reads the titles to find a slide, and ninety unreadable rectangles answer nothing.

The panorama belongs to the presentation inside the editor. The standalone HTML export is a different deck, with its own keys, and does not have it.

### Cells during the lecture  

Everything stays live. A cell can be edited and run in front of the room, which is the reason this was not built on reveal.js or Marp.

That is also why `Page Down` and `Page Up` are listed first and marked *always*: they are what every presenter remote sends, and a remote has to keep working while the caret sits in a cell. The arrows and the space bar navigate too — except when the caret is inside a cell's editor, where they do what they must and move the caret. That single exception is what decides whether the mode is pleasant or unbearable.

A slide can of course overflow if a cell's output turns out longer than expected. That is the author's business, and the editing view flags it beforehand.

## Exporting  

A document cut into slides is still an ordinary document, and the 📦 menu's PDF, LaTeX and Word exports build it as one. The cut markers themselves do not travel: `+++` and `++++` are block breaks to mystmd, which writes nothing for them, while `---` and `----` are thematic breaks, which `myst-to-tex` writes as a centred rule -- a line across the printed page at every cut. The editor takes those out of the `.tex` it post-processes, reading the markers from the source, since in the `.tex` every break looks the same. A rule you asked for is kept: `***` and `___` are never cut markers, and a `---` is kept as well when `slides.marker: plus` has left the dashes free. A document whose breaks cannot be paired one for one -- a thematic break inside an indented code block, which nothing here detects -- is left as mystmd wrote it, with a message saying so, rather than risk taking out the wrong line. In a Word export the rules remain, that file having no such pass.

While the slide view is open, the 📦 menu carries one more entry: 

**Export slides (HTML)** writes one standalone file into `_build/exports` and opens it in your browser. It is also how you get a PDF — see below. It opens as a deck: one slide at a time, filling the window, with the same keys as the presentation — and `f` for fullscreen, since there is no editor around it to ask. The slide number is kept in the address, so a link can point at a slide.

Nothing is loaded from anywhere: the stylesheet, the theme and the navigation are all inside the file. The navigation is about seventy lines, which is the point — a deck that needs two hundred kilobytes of library to turn its own pages is a deck that stops working the day the library does.

The **code cells are frozen**: the code as text, the output as it last stood. Neither Pyodide nor CodeMirror is embedded, and that is deliberate — Pyodide is tens of megabytes of wasm plus its packages, which a file sent by email does not carry, and loading it from a CDN would only move the problem to a room with no network. The live cells stay in the editor, which is where the demonstration happens. An export is an export, and says so.

### LaTeX (Beamer)

**Export slides (LaTeX Beamer)** writes two files beside the document. `<name>-beamer-body.tex` holds the frames and nothing else, which is the one to take elsewhere -- into a larger LaTeX document, or into a colleague's hands. `<name>-beamer.tex` wraps it in a minimal `beamer` document that `\input`s the body, so that the result can be compiled to see whether it holds together; it is a check, not a theme.

It is an export and not a rendering. The HTML export above is what gives a faithful deck; this one gives LaTeX that someone else can edit. Two renderers mean two layouts: a slide that fits here can overflow in Beamer, because line breaking, list spacing and font metrics are LaTeX's own. The slide view's overflow warning measures a box LaTeX knows nothing about.

The work is shared with mystmd rather than taken from it. The document is rewritten into Markdown carrying a plain word wherever a frame opens, pauses or closes; mystmd builds that into LaTeX -- maths, citations, cross-references, figures, tables and the outputs of code cells, all of which it already does well; and those words are read back out and turned into frames. The intermediate file is removed when the build succeeds and kept when it fails, since it is the first thing to look at.

What travels: the cuts, from `+++`, `---` or a heading when the deck cuts at headings, each becoming a `frame`; the heading that opens a slide, becoming its `\frametitle`; the fragments `++++` and `----`, becoming `\pause`; `% verticalAlign`, becoming the frame's `[t]` or `[c]`; `% fontSize`, becoming a `\fontsize` for that frame's body; and `% hidden`, which leaves the slide out. A frame holding verbatim text is declared `fragile`, without which LaTeX stops at the first code block.

Sizes are converted through the width: a 1280px deck becomes Beamer's 160mm, so a pixel is worth 0.356pt and the usual 28px body text comes out at 10pt, close to Beamer's own 11pt. The deck's own size is carried by the wrapper's document class, rounded to one of the few sizes Beamer takes, so that the body imposes none on a document it is dropped into. `export.beamerScale` magnifies all of it: LaTeX packs the same content into less height than a browser does, and a deck that filled its slides can leave the page half empty.

The wrapper's preamble is mystmd's own, less what a document class decides for itself. `arxiv` sets its own page geometry and falls out with `geometry`, which beamer has already settled; `hyperref`, `xcolor` and `graphicx` are beamer's, and loading one again with options of its own is the classic option clash; `enumitem` has nothing left to do, resumed lists being written with the counter. What was left out is named in the message at the end.

The vertical nudges do not travel, and that is deliberate rather than a gap. A `% slide-vspace` is written against this view's own spacing — a slide is a flex column whose margins do not collapse, so a paragraph's bottom margin and the next block's top margin add up, and a `-1em` is what cancels that addition. LaTeX never made that addition, so the same nudge takes a whole line out of spacing that is already tight: carried faithfully, it acts twice. How many were left out is said at the end, and `export.beamerVspace: true` carries them anyway.

What else does not travel is said in the same message rather than left to be discovered: the header and footer lines, slide backgrounds, transitions, the progress bar, `titleTop`, `slideTop`, `captionFontSize`, `codeMaxHeight` and the slide padding. The laser, the clock and the panorama belong to the projection and have no meaning in a file.

The export checks itself before saying it worked: one `frame` per slide that is not hidden, and not one marker left in the LaTeX. A marker that survived would mean a paragraph of ours came out somewhere the second pass did not look, and the frame it belonged to would be wrong -- so the count is reported instead of the success.

### The PDF  

There is no PDF export command, and that is the design rather than a gap. Exporting the deck opens it in your browser; printing it from there — "Save as PDF" in the dialog — gives edge-to-edge pages at exactly the slide's dimensions, one slide per page, every fragment revealed, in the right orientation and with nothing to adjust. Two clicks, and they are the two you were already making.

A PDF command inside the application was built and taken out again, which is worth recording so it is not rebuilt. A stylesheet can declare the size and orientation of a printed page — the `@page` rule — and WebKit, which the desktop application runs inside on macOS, ignores that declaration. From inside the application the deck could therefore only be fitted to whatever sheet the dialog handed it, with the orientation chosen by hand, and the result was never quite right. Browsers honour the declaration, so the exported file prints correctly without any of that.

The remaining alternative would be to bundle a headless browser, which is what reveal.js and Marp both require to make their PDF — a dependency to install, locate on three platforms and explain. A browser already on the machine does the same job for nothing.

The same thing is on `shortcuts.print`, `Mod-Alt-p` by default — not plain `Mod-P`, which is the webview's own print on some platforms and is routinely claimed by a screenshot tool. It is a setting, so take whichever key is free on your machine; and if the key does nothing on yours, the menu entry does the same job.

The page is sized to the slide — 1280×720 or whatever the deck declares — so nothing is scaled or cropped on the way to the paper. That one rule has to be written at the moment of printing rather than kept in the stylesheet, because `@page` cannot read a custom property; it is written and then removed.

Printing is also how this editor avoids a dependency the alternatives carry: reveal.js and Marp both need a headless browser to produce a PDF, which would have to be installed, found and explained. A print dialog is already on every machine.

## How it works, and why it matters

The cut is made **in the source**, before rendering: in slide mode the preview's render chunks *are* the slides. A slide is therefore one element, and the view is a stylesheet.

The alternative — rendering as usual and regrouping the result afterwards — was rejected for a reason worth stating, because it is the constraint the whole feature is built around. Re-rendering a code cell destroys its editor, its output and its attachment to the kernel; the editor goes to some length elsewhere to avoid exactly that. A regrouping pass would also have to be redone at every keystroke. Cutting upstream costs nothing at runtime and leaves the cells alone.

The presentation moves nothing either. The slide being shown carries an attribute and the rest are hidden by a stylesheet; a fragment that has not been reached yet is made *invisible* rather than removed, so the slide does not reflow under the audience as a list is uncovered. Cells therefore survive the presentation exactly as they survive typing — same reason, same mechanism.

Printing reveals everything: a fragment that stayed hidden in a printed copy would hand out slides carrying their first third only, which is the kind of omission one discovers after distributing the file.

One function decides where a cut falls, and both halves of the feature call it. If the view and the export ever disagreed on that, what was rehearsed would not be what is projected.

## Settings

| Key | Default | Meaning |
|---|---|---|
| `slides.width` | `1280` | Nominal width of a slide, in pixels. |
| `slides.height` | `720` | Nominal height. `1280×720` is 16:9, `1024×768` is 4:3. |
| `slides.fontSize` | `28` | Size of the text on a slide, in pixels **of the nominal slide** — so it means the same in a half-width panel and on the projector. Everything on a slide is sized in em, so this one value scales headings, lists, maths and code together. Roughly 15 lines of body text fit at 28, 11 at 36. |
| `slides.padding` | `"48px 56px"` | The margin inside a slide, as a CSS padding shorthand. It is the space above the header and below the footer as much as around the body, since both sit inside it. |
| `slides.header` | `""` | A line across the top of every slide, in three parts separated by `\|`: left, middle, right. Empty means none, and costs no space. |
| `slides.footer` | `""` | The same, across the foot. |
| `slides.headerStyle` | `""` | CSS declarations applied to the header — `"font-size: 18px; color: #888; border-bottom: 1px solid #ddd"`. |
| `slides.footerStyle` | `""` | The same, for the footer. |
| `slides.background` | `""` | The slide's background, as any CSS colour. Empty follows the theme. |
| `slides.progress` | `true` | Fill the footer — or the header, when a deck has no footer — to the share of the deck already shown, as a progress bar that costs no height. `false` turns it off. A deck with neither line shows none. |
| `slides.progressColor` | `""` | The fill of that bar, as any CSS colour. Empty uses a translucent blue, chosen so a line written over it stays readable; a solid colour reads more sharply when the furniture carries no text. A `headerStyle` or `footerStyle` that sets a background wins over both, being applied inline. |
| `slides.marker` | `"both"` | Which spelling cuts a slide: `"both"`, `"plus"` (only `+++`) or `"dash"` (only `---`). Slide cuts only — `----` and `++++` are always fragments. |
| `slides.transition` | `"slide"` | How one slide gives way to the next while presenting: `"none"`, `"fade"`, `"slide"`, `"slideUp"` or `"zoom"`, optionally followed by a duration on the same line — `"fade 700ms"`, `"slideUp 1.2s"`, or a bare number read as milliseconds. 450ms without one, clamped to 3s. An unknown name falls back to `"slide"`. |
| `slides.verticalAlign` | `"top"` | Where the content sits in the box: `"top"` or `"center"`. |
| `slides.cellFontSize` | `18` | Size of a code cell's text on a slide, same nominal pixels as `fontSize`. Separate because a cell's stylesheet is written in rem, which is rooted at the document rather than at the slide, so it cannot follow the prose on its own. |
| `slides.cutAtHeading` | `0` | Also cut at every heading of this level or above. `0` means markers only. |

See [customisation-reference](customisation-reference.md) for where `config.json` lives.

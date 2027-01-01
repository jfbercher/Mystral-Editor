/**
 * The proof family, as `name: [kind, label]`.
 *
 * The fifteen kinds mystmd knows, so that a document written here exports
 * without rewriting. The `kind` is what carries the numbering, and the
 * topology is mystmd's own LaTeX preamble: each statement counts on its own,
 * `lemma` alone sharing the theorem counter (`\newtheorem{lemma}[theorem]`).
 * Two statements can be put back on one sequence by giving them the same kind
 * here -- that is the whole of it.
 *
 * One difference with the PDF remains: LaTeX resets most of these counters at
 * every section (`[section]`), which numbers them 2.1, 2.2, while the numbers
 * here run through the document. See BACKLOG.md.
 */
export const PROOF_FAMILY = {
  proof:       ["proof",       "Proof"],
  theorem:     ["theorem",     "Theorem"],
  lemma:       ["theorem",     "Lemma"],
  corollary:   ["corollary",   "Corollary"],
  proposition: ["proposition", "Proposition"],
  property:    ["property",    "Property"],
  axiom:       ["axiom",       "Axiom"],
  conjecture:  ["conjecture",  "Conjecture"],
  observation: ["observation", "Observation"],
  criterion:   ["criterion",   "Criterion"],
  assumption:  ["assumption",  "Assumption"],
  definition:  ["definition",  "Definition"],
  example:     ["example",     "Example"],
  remark:      ["remark",      "Remark"],
  algorithm:   ["algorithm",   "Algorithm"],
};

/**
 * Each of them under its bare name and under the two prefixes mystmd answers
 * to. `fmKey` keeps the frontmatter numbering keys unprefixed, so one
 * `theorem:` setting governs the three spellings.
 */
const proofFamilyEntries = Object.entries(PROOF_FAMILY).flatMap(([name, [kind, label]]) => {
  const spec = { kind, label, numbered: true, caption: "arg" };
  return [
    [name, spec],
    [`proof:${name}`, { ...spec, fmKey: name }],
    [`prf:${name}`, { ...spec, fmKey: name }],
  ];
});

/**
 * Built-in directive definitions used by the labelling/numbering system.
 * These can be extended or overridden via the `data_directives` key in config.json.
 */
export const BUILTIN_DIRECTIVES = {
  // Media
  figure:       { kind: "fig",       label: "Figure",    numbered: true,  caption: "body" },
  "figure-md":  { kind: "fig",       label: "Figure",    numbered: true,  caption: "body", argIsLabel: true },
  image:        { kind: "fig",       label: "Image",     numbered: false },
  table:        { kind: "table",     label: "Table",     numbered: true,  caption: "both" },
  "list-table": { kind: "table",     label: "Table",     numbered: true,  caption: "both" },
  "csv-table":  { kind: "table",     label: "Table",     numbered: true,  caption: "both" },

  // Math
  math:         { kind: "eq",        label: "Equation",  numbered: true },

  // Executable cells. A counter of their own rather than the figures': mystmd
  // puts a captioned cell among the figures, but in a course document a cell
  // is a listing, not an illustration, and mixing the two makes both numbering
  // sequences harder to read. Change `kind` to "fig" here, or in
  // `data_directives`, to follow mystmd instead.
  // The caption comes from the `:caption:` option rather than from the body,
  // which is the cell's code.
  "code-cell":  { kind: "code",      label: "Code",      numbered: false,  caption: "option" },

  // Exercises — mystmd / sphinx-exercise model
  exercise:         { kind: "exercise",  label: "Exercise", numbered: true,  caption: "arg" },
  solution:         { kind: "solution",  label: "Solution", numbered: false, caption: "arg", reference: true },
  // "Gated" syntax: two independent fences wrapping root content
  "exercise-start": { kind: "exercise",  label: "Exercise", numbered: true,  caption: "arg" },
  "exercise-end":   { kind: null },
  "solution-start": { kind: "solution",  label: "Solution", numbered: false, caption: "arg", reference: true },
  "solution-end":   { kind: null },

  // Proof family: bare names and the `proof:` / `prf:` spellings.
  ...Object.fromEntries(proofFamilyEntries),

  // Admonitions: referenceable but not numbered
  admonition: { kind: "adm", label: "Admonition", numbered: false, caption: "arg" },
  attention:  { kind: "adm", label: "Attention",  numbered: false, caption: "arg" },
  caution:    { kind: "adm", label: "Caution",    numbered: false, caption: "arg" },
  danger:     { kind: "adm", label: "Danger",     numbered: false, caption: "arg" },
  error:      { kind: "adm", label: "Error",      numbered: false, caption: "arg" },
  hint:       { kind: "adm", label: "Hint",       numbered: false, caption: "arg" },
  important:  { kind: "adm", label: "Important",  numbered: false, caption: "arg" },
  note:       { kind: "note",label: "Note",       numbered: true,  caption: "arg" },
  seealso:    { kind: "adm", label: "See also",   numbered: false, caption: "arg" },
  tip:        { kind: "adm", label: "Tip",        numbered: false, caption: "arg" },
  warning:    { kind: "adm", label: "Warning",    numbered: true,  caption: "arg" },
};

/**
 * Default configuration values.
 * These are the baseline settings before any user config.json is applied.
 */
export const DEFAULT_CONFIG = {

  // Initial display mode -- last state will be remembered by the editor afterward
  editorMode: "Both", 

  // Suspend a tab after (eg 60 * 60 * 1000 = 1 hour) of inactivity
  suspendAfterMs:    60 * 60 * 1000,  
  // Interval for inactivity check (eg 5 * 60 * 1000 = 5 minutes)
  checkIntervalMs:    5 * 60 * 1000,  
  // Automatically save modified tabs (true/false)
  // Where an image pasted into a document is written, relative to that
  // document. A folder of its own rather than the project's images folder,
  // and the reason is not tidiness: in a folder nothing else writes to,
  // "delete what no document refers to any more" is a question one can answer
  // without risk, while the same sweep over a general images folder would
  // reach files the author put there by hand. Set it to another name if the
  // project has a convention of its own.
  pastedImagesDir: "pasted-images",
  // Allow automatic save or not (boolean)
  autoSaveEnabled:   true,  
  // Autosave interval (if enabled), eg 60 * 1000 = 1 minute          
  autosaveIntervalMs: 60 * 1000,      


  // How a document opens for a reader who has never said otherwise. As soon as
  // one folds or unfolds a frontmatter, that choice is remembered and outranks
  // this setting, exactly as the view mode remembers the last button pressed.
  foldFrontmatterOnOpen: true,

  // Number of recent files showed in the Open menu
  recentFilesMax:  10, 
  // Default filename for new files
  defaultFileName: "Untitled.md", 

  // Image displayed if the image specified is not found
  fallbackImage:
    "https://upload.wikimedia.org/wikipedia/commons/a/a3/Image-not-found.png",

  // Where the Documentation view points. The published pages by default; set
  // this to a local build -- `myst start` in the docs folder, say -- to read
  // them without a network, or to another address entirely.
  //
  // A site may refuse to be shown inside a frame, and gives no error when it
  // does: the pane carries a line offering to open the address in the
  // browser, which is the way out in that case.
  docsUrl: "https://mystral-editor.readthedocs.io/en/latest/",

  // The headings of the two sections the editor appends to a document: the
  // notes collected from `[^label]` definitions, and the bibliography built
  // from the cited keys. Both sections are generated rather than written, so
  // their heading cannot be typed in the document -- hence this.
  //
  // A document overrides either of them from its own frontmatter, with a key
  // of the same name, which is what a document in another language needs:
  //
  //     sectionTitles:
  //       footnotes: Notes
  //       bibliography: Références
  //
  // mystmd reports it as a key it does not know and ignores it, which is
  // exactly what it is -- nothing in an export depends on it.
  //
  // An empty string drops the heading, for a document that would rather write
  // its own above a `[bibliography]` marker.
  sectionTitles: {
    footnotes: "Footnotes",
    bibliography: "Bibliography",
  },

  // Keyboard shortcuts  
  shortcuts: {
    // Save
    save:   "Mod-Shift-s", 
    // Open an existing file
    open:   "Mod-Shift-o", 
    // Open a new tab
    newTab: "Mod-Shift-e", 
    // Join the lines of the selection, or of the paragraph the caret is in:
    // what a passage pasted from a PDF needs, every printed line arriving as
    // its own. `j` for join. Free in the desktop application; in a browser on
    // Windows and Linux, Chrome keeps Ctrl-Shift-J for its developer tools,
    // which is one more reason these are configurable.
    joinLines: "Mod-Shift-j",
    // Place or remove a bookmark on the current line
    bookmarkToggle:   "Mod-Shift-b",
    //  Move to the next bookmark
    bookmarkNext:     "Mod-Shift-n",
    // Move to previous bookmark
    bookmarkPrevious: "Mod-Alt-n",
    // The documentation in a pane, which is the same view as the site, with
    // another address. `h` for help, and free on the three platforms.
    modeHelp: "Mod-Shift-h",
    // The source alone, and the published site in a pane. Empty: no letter is
    // obviously theirs, and an unused binding is better than one taken from
    // something else. Set either to bind it; the toolbar's tooltip follows.
    modeSource: "",
    modeSite:   "",
    // Switch to dual mode (source+preview)
    modeDual:    "Mod-Shift-d",
    // Switch to preview mode
    modePreview: "Mod-Shift-p",  
    // Keyboard shortcut for inlinePreview - Default: "Mod-Shift-l", `l` rather than the `i` of "inline": Ctrl-Shift-I
    // opens the developer tools on Windows and Linux, in the webview as in a
    // browser, so the editor never sees it there. One binding that works on
    // the three platforms is worth more than a mnemonic that works on one --
    // and it keeps config.json portable between them. Firefox also keeps
    // Ctrl-Shift-P (private window) for itself, which is one of the reasons
    // these are configurable.
    modeInline:  "Mod-Shift-l", 
    // Switch to Slides mode - Default: "Mod-Shift-m" `m` for want of anything better: the initials that would be mnemonic
    // here are all spoken for. Worth knowing if this one ever seems dead: in
    // a browser tab, Firefox keeps Mod-Shift-M for its responsive design view
    // and Chrome for switching profile, so the editor never sees it there.
    // The desktop build has no such claim on it. Mod-Shift-F is the roomiest
    // alternative, being a shortcut of neither; Mod-Shift-J is not, it opens
    // the console in both. This is a setting precisely because that varies.
    modeSlides:  "Mod-Shift-m", // Switch to Slides mode
  },

  // The space between the window and the editing and preview panes, as a CSS
  // padding shorthand: one value for all four sides, two for vertical and
  // horizontal, four for top, right, bottom, left. Nothing above and below by
  // default -- that band of background reads as a frame around the panes --
  // and a little on the sides, where the text would otherwise touch the edge.
  editorPadding: "0 20px",

  // The type size of figure and table captions, as a multiple of the text
  // they sit under -- so it follows the document, the slide or the zoom
  // without being set again. A caption smaller than the body is the usual
  // typographic convention; "1em" puts it back at the size of the text.
  // A slide may override it (slides.captionFontSize), and so may a single
  // figure, with a "% captionFontSize:" comment written above it.
  captionFontSize: "0.9em",

  // The ten LaTeX size commands, which exist here as roles and as directives
  // -- {small}`…` inline, :::{small} around blocks -- with the ratio each one
  // means, relative to the text that holds it. The defaults are LaTeX's own at
  // 10pt, and they compound as LaTeX's do: a `small` inside a `Large` is small
  // relative to what encloses it.
  //
  // What is set here governs the preview and the deck, and only those. A LaTeX
  // export writes the name rather than the number -- `{\Large …}` -- so the
  // document class decides there, which is what one wants; a site reads the
  // ratios from the stylesheet the editor installs beside its plugins. A name
  // this table does not already know is ignored.
  textSizes: {
    tiny: 0.5,
    scriptsize: 0.7,
    footnotesize: 0.8,
    small: 0.9,
    normalsize: 1,
    large: 1.2,
    Large: 1.44,
    LARGE: 1.73,
    huge: 2.07,
    Huge: 2.49,
  },

  // The size of the buttons in the menu bar, as a multiplier of their normal
  // 40px. It applies to the buttons alone -- their padding, their label and
  // their icon -- and to nothing else in the interface, so a bar that is
  // comfortable to aim at on a large display costs neither a larger title nor
  // a smaller editing pane. The window zoom (Cmd/Ctrl +/-) remains what
  // scales everything at once. The bar grows to hold the buttons; below 1 it
  // keeps its height. Accepted from 0.6 to 3.
  topbarScale: 1,

  // The bar at the foot of the window: the branch, the counts, the dictionary
  // in use and the file's path. Clicking the counts opens the full table of
  // statistics. `false` removes it and gives its height back to the panes.
  statusBar: true,

  // Spell checking. The language a document declares in its frontmatter wins;
  // this is what applies when it declares none.
  //
  // The name is the dictionary's: `fr` is accepted and looked up as `fr_FR`,
  // and `en` as `en_US`, since there is no `en_EN`; on the desktop build, a
  // bare tag also finds whichever region is actually installed for it,
  // which is what the folder is called. en_US ships with the application;
  // any other language is a folder <name>/<name>.aff + <name>.dic placed in
  // the configuration directory, beside config.json -- which also lets a
  // bundled language be replaced by a better dictionary.
  spellcheck: {
    language: "en_US",
  },
  
  // Python WASM runtime for executing code-cells
  pyodide: {
    // Where the Pyodide runtime and its packages are loaded from.
    // "auto" uses the copy installed from Settings when there is a complete
    // one, and the CDN otherwise; "never" keeps the CDN whatever is on disk,
    // which is what one wants while testing a new version. Whether a local
    // copy *exists* is never recorded here: that is the state of a folder, and
    // the folder itself answers it -- see pyodideInstall.js.
    offline: "auto",

    // Packages to add to the offline install, beyond numpy, matplotlib and the
    // helpers. Dependencies are resolved from Pyodide's own lock, so naming
    // "pandas" brings what pandas needs. This list matters: once a local copy
    // is in use, Pyodide looks for every wheel in that folder and nowhere
    // else, so a package absent from it fails even with a network. Name here
    // whatever the documents ask for in a cell's `:packages:`.
    offlinePackages: [],

    // false = notebook behaviour: CWD persists across cells 
    // true  = resets os.chdir("/local") before each cell 
    resetCwdOnRun: false,

    // Default width of the matplotlib figures a cell produces, as a CSS length:
    // "60%" of the output area, "20em", "480px". Empty means the figure keeps
    // its natural size, bounded by the width of the cell. A cell overrides it
    // with its own :figwidth: option.
    figureWidth: "",
    // How much larger than its natural size a figure is rasterised for an
    // export. The figures are SVG, which LaTeX cannot include and which the web
    // theme does not render directly, so they are turned into PNG when a
    // document is exported; 2 keeps them sharp in print without weighing much.
    exportImageScale: 2,

    // Keyboard shortcuts of a code-cell editor, in CodeMirror notation:
    // "Mod" is Cmd on macOS and Ctrl elsewhere, then Shift / Alt / Ctrl, and
    // a key name ("Enter", "ArrowUp", "k"). An empty string means no shortcut;
    // a binding that CodeMirror does not understand is reported in the console
    // and ignored, so a typo costs a shortcut rather than the whole cell.
    // They apply inside a cell editor only, and win over the editor's own
    // bindings, so rebinding one to a key the editor already uses (for
    // instance "Mod-s") shadows it while the cursor is in a cell.
    //
    // One combination to avoid on macOS: Alt with neither Cmd nor Ctrl.
    // There Alt composes characters -- the browser reports the composed sign
    // rather than the letter -- and CodeMirror refuses to guess the physical
    // key in that case, on purpose (runHandlers: "Alt-combinations on macOS
    // tend to be typed characters"). Such a binding can never match on a Mac,
    // and the composed character is typed into the cell instead.
    keys: {
      // run this cell
      run:         "Shift-Enter",       
       // insert an empty cell below
      insertBelow: "Mod-Shift-Enter",  
      // open the variable inspector window
      inspect:     "Alt-v",        
      // clear this cell's output     
      clear:       "",        
      // run every cell of the document          
      runAll:      "",     
      // clear every output             
      clearAll:    "",        
      // restart the kernel (clears variables)          
      restart:     "",        
      // delete this cell          
      deleteCell:  "",          
      // inline preview: edit this cell's source        
      editSource:  "",       
      // fold this cell's code away, or back           
      toggleInput: "",                 
      // cut this cell in two at the caret -- the notebook's own gesture
      splitCell:   "Mod-Shift--",
    },
  },

  // Slides: the view, the presentation and the export read the same settings,
  // because a deck rehearsed in the editor has to be the deck that is
  // projected. They are posted here as a set rather than added one at a time.
  slides: {
    // Nominal size of a slide, in pixels. The slide is laid out at this size
    // and then optically reduced to fit the panel, so what fits fits at any
    // panel width -- a preview that reflowed to the panel would say a slide
    // overflows when it does not, or the reverse, which is worse than having
    // no preview at all. 1280x720 is 16:9; 1024x768 is 4:3.
    width: 1280,
    height: 720,
    // How big the text of a slide is, in pixels *of the nominal slide*. It is
    // the one setting of this section one actually fiddles with, so it is a
    // plain number rather than a stylesheet to override: a slide is read from
    // the back of a room, and 16px -- a document's size -- is far too small.
    // Everything on a slide is sized in em, so this one value scales headings,
    // lists, maths and code together. It is nominal, so it does not depend on
    // the width of the pane: 28 looks the same in a half-width panel and on
    // the projector. Roughly 15 lines of body text fit at 28, 11 at 36.
    fontSize: 28,
    // Ink: what a pen writes on a projected slide. The colour and the width
    // are read in pixels of the nominal slide, like everything else here, so
    // a line keeps its weight relative to the text at any size of screen.
    //
    // `pen: false` gives the pen back to navigation, for a deck shown with a
    // stylus and never written on: the annotation mode, `a`, then lets the
    // mouse or a finger draw instead. Nothing is saved yet -- strokes live on
    // the slides of this session.
    //
    // `palmSize` is how wide a touch has to be, in screen pixels, before it
    // is a hand resting rather than a hand writing. Measured on an iPad: a
    // fingertip is around 63, a palm 125 to 146, a pen tip 1. It matters most
    // in the annotation mode, where touches are allowed to draw at all.
    // Lines to write between, on a slide made for writing on. Zero is no
    // guide, which is the default: a blank slide is as often a diagram or a
    // sketch, and ruling under a drawing is a hindrance rather than a help.
    // A deck that sets it gets them on the slides the palette's + creates,
    // and any slide says `% ruled: 12` or `% ruled: 0` for itself.
    ruled: 0,
    ink: {
      color: "#e03131",
      width: 4,
      pen: true,
      touch: false,
      margin: 0.05,
      // How far the line written down may stand from the line drawn, in
      // pixels of the nominal slide. A stroke is drawn live as one curve per
      // sample, which a pen needs and a file does not: at the lift it is
      // refitted with as few curves as this tolerance allows -- four to five
      // times less file, measured, for a line that moves by less than a
      // quarter of its own width. `0` keeps every sample as it was drawn.
      fit: 0.6,
      palmSize: 90,
      // What the palette offers, unfolded by a tap on the write button: six colours legible on a light slide and on a dark one, and
      // three weights -- thin for a formula, the deck's own for writing, and
      // one thick enough to circle something from the back of a room.
      palette: ["#e03131", "#1971c2", "#2f9e44", "#f08c00", "#212529", "#f8f9fa"],
      widths: [2, 4, 9],
      // The button in the corner of a projection: a tap folds/unfolds the palette.
      // Shown on every machine, since on one with a keyboard it is still the only
      // visible way in and the only handle the palette hangs from. `false` puts it
      // away for a deck that is only ever shown, never written on.
      button: true,
      // How much of each sample of the pen is believed, against what is
      // already drawn. A pen reports more often than a hand moves, and the
      // difference is tremor: pulling each sample a fraction of the way
      // hears all of them and follows none exactly. Measured on a slow arc,
      // 0.45 takes the wobble from 40 degrees a segment to 11, and costs a
      // seventh of a frame of lag at 120Hz. 0.25 is smoother and begins to
      // be felt at the tip; 1 writes the samples as they come.
      smooth: 0.45,
    },
    // A panel of numbers over the projection, for working out why a pen
    // behaves badly on a device that has no console. It says what the pen's
    // events were, what became of them, and what the deck's own machinery was
    // doing between two strokes. Set it in a deck's own `slides:` block while
    // investigating, and take it out afterwards.
    inkDebug: false,
    // The margin inside a slide, as a CSS padding shorthand: one value for
    // all four sides, two for vertical and horizontal, four for top, right,
    // bottom, left. "32px 56px" keeps the sides and gives back a third of the
    // height, which is where a dense slide runs out first -- and it is the
    // space above the header and below the footer as much as around the body,
    // since both sit inside it.
    padding: "48px 56px",
    // How far the content of every slide is shifted vertically, in pixels; a
    // negative value pulls it up, which is what tightens the air a title or a
    // first list leaves above itself. It adds to the padding rather than
    // replacing a margin, so 0 means "as written" and leaving it out changes
    // nothing. A slide overrides it for itself with a "% slideTop:" comment.
    slideTop: 0,
    // The caption size on a slide. Empty follows the document's own
    // captionFontSize; a slide read from the back of a room often wants its
    // captions smaller than a page does.
    captionFontSize: "",
    // The tap zones of a deck being shown. Two independent questions, so two
    // keys rather than one word trying to say both:
    //
    //   who: "touch" (a finger or a pen, the default and the reason this
    //        exists -- on a tablet a tap advanced and nothing went back),
    //        "all" (a mouse too, for a lecturer who would rather click back
    //        than reach for the arrow), or "none".
    //   how: "two" (left is back, the rest forward -- what one can learn
    //        without being told) or "four", which adds the two a tablet used
    //        on its own still lacks: the top band of the screen opens the
    //        panorama and closes it again, and the bottom right corner,
    //        tapped twice within the second, leaves the talk. A corner
    //        because nobody taps there to say something, and twice because
    //        ending a lecture by accident is expensive.
    //
    // A deck may say so for itself with `tapZones:` in its `slides:` block,
    // as either of these two or as the one-word shorthand ("all full").
    // The shares of the screen each zone takes are BACK_SHARE, TOP_SHARE,
    // CORNER_W and CORNER_H in markdown/slidesView.js.
    tapZones: { who: "touch", how: "four" },
    // A line across the top of every slide, and one across the foot, each in
    // three parts separated by `|`: left, middle, right. An empty part takes
    // no room, so `Course | | {n}` puts the title at one end and the number
    // at the other, and `| {section} |` centres a section title on its own.
    //
    // Four placeholders are replaced: `{n}`, `{total}`, `{section}` and
    // `{subsection}` -- the heading the deck is cut at, and the one
    // immediately below it. A part that mentions either is left out entirely
    // on a slide that has none, rather than leaving its punctuation
    // stranded; since each part is filled on its own, `{section} | |
    // {subsection}` keeps the section at the left end and lets only the
    // right end go quiet. Writing
    // `{n}` anywhere takes the number out of the badge in the corner, so it
    // cannot be shown twice. A literal pipe is written `\\|`.
    //
    // These are per deck far more often than per installation: a lecture
    // title belongs in the document, not in the application. The frontmatter
    // takes the same keys.
    header: "",
    footer: "",
    // The laser pointer, which `l` turns on while projecting: a red dot that
    // follows the mouse, and -- with the button held -- a stroke that fades
    // by itself. Pointing at a term, circling it and underlining a line are
    // the same gesture; nothing has to be erased afterwards.
    //
    // The width is a stroke width in screen pixels and the fade a duration in
    // milliseconds. Screen pixels rather than slide units because what it
    // draws is a gesture made on the projector, not a part of the slide. A
    // second and a half is long enough to close a circle and see it whole,
    // and short enough that the slide is clean again by the next sentence.
    //
    // The stroke is drawn while the button is held, or while `laserKey` is --
    // "Shift", "Alt", "Control" or "Meta". The key is not a convenience: a
    // laptop trackpad has a button that cannot comfortably be held down while
    // the finger moves, and a presenter remote has no pointer at all.
    laserColor: "#ff3b30",
    laserWidth: 10,
    laserFade: 1500,
    laserKey: "Shift",
    // The halo around the dot, as a multiple of the dot's own radius, which
    // is itself a little over the stroke width. 0 leaves a bare dot; 2.2 is
    // the soft glow a bright laser leaves on a wall.
    laserGlow: 1.6,
    // The length of the talk in minutes, which `{remaining}` counts down from
    // and then past, negative. Zero means no countdown.
    duration: 0,
    // CSS declarations, applied to the header and footer as they stand --
    // "font-size: 18px; color: #888; border-bottom: 1px solid #ddd". The
    // browser parses them and drops what it does not understand, and they
    // cannot reach anything but the element they are given to.
    headerStyle: "",
    // CSS declarations, applied to the header and footer as they stand --
    // "font-size: 18px; color: #888; border-bottom: 1px solid #ddd". The
    // browser parses them and drops what it does not understand, and they
    // cannot reach anything but the element they are given to.
    footerStyle: "",
    // The slide's own background, as any CSS colour. Empty follows the theme.
    background: "",
    // How far through the deck one is, drawn as the background of the footer
    // -- or of the header, when a deck has no footer -- filled to the share
    // already shown. A bar of its own was the alternative; this one costs no
    // height, which on a slide is the scarcest thing there is. It needs a
    // header or a footer to live in, so a deck with neither simply does not
    // show one.
    progress: true,
    // The fill of that bar, as any CSS colour. Empty uses a translucent blue,
    // chosen so the line written over it stays readable; a solid colour reads
    // more sharply and is the better choice when the furniture carries no
    // text. The deck's headerStyle or footerStyle is applied inline and so
    // still wins over both.
    progressColor: "",
    // Where the content of a slide sits in its box: "top" or "center".
    // Centring suits a deck of short slides; a lecture whose slides are uneven
    // reads better flush to the top, where the titles line up from one slide
    // to the next instead of drifting up and down.
    verticalAlign: "top",
    // How big the code of a cell is on a slide, in pixels of the nominal
    // slide, like fontSize.
    //
    // A separate setting because code cells cannot follow the prose: their
    // stylesheet is written in rem, which is rooted at the document and not
    // at the slide, so raising fontSize left them exactly as small as they
    // are in an ordinary preview -- and code is the one thing on a slide that
    // has to be readable from the back of the room. Smaller than the prose by
    // default, because a cell carries more characters per line and because
    // code read aloud is usually being pointed at rather than read.
    cellFontSize: 18,
    // Possibility to rtart a slide at every heading of this level or above, which makes
    // a document that was never written as a deck presentable without touching
    // it. 0 means only the explicit `---` markers cut.
    cutAtHeading: 0,
    // Which spelling cuts a slide: "both", "plus" or "dash".
    //
    // The point of choosing is what it leaves free. Under "plus" only `+++`
    // cuts, so `---` goes back to being the horizontal rule it looks like.
    // Under "dash" only `---` cuts, which is what a document converted from a
    // notebook wants -- its `+++` lines are cell boundaries nobody asked to
    // see as sixty slides. "both" accepts either, and is the default because
    // it is what was there before this setting existed.
    //
    // It governs slide cuts only. `----` and `++++` are always fragments: a
    // four-dash rule is an odd thing to write on purpose, where a three-dash
    // one is not. `***` and `___` are horizontal rules under every setting.
    marker: "both",
    // How one slide gives way to the next, while presenting:
    //
    //   none       the next slide is simply there
    //   fade       it appears
    //   slide      it comes in from the side the deck is moving towards
    //   slideUp    the same, vertically
    //   zoom       it grows the last few per cent into place
    // A duration may follow on the same line -- "fade 700ms", "slideUp 1.2s",
    // or a bare number read as milliseconds -- because it is not a separate
    // decision: one does not choose a transition and then, elsewhere, how
    // long it lasts. Without one, 450ms.
    //
    // Deliberately few: a transition is there to say "that was a slide, here
    // is another", and past that it becomes a thing the room watches instead
    // of listening to you.
    transition: "slide",
  },


// The cell engine: which `jupyter`, and where to find it. Same convention
  // as `export.mystPath`—the name alone means “search,” while a path means
  // “this one and no other.” On macOS, an application launched
  // from the Finder does not inherit any terminal PATH, and `conda init` only works
  // in an interactive shell: without this search, a Jupyter installed
  // in a conda environment is invisible.
  jupyter: {
    command: "jupyter",
    // Additional path patterns, in addition to those the program
    // already recognizes. Wildcards are allowed here: “/opt/*/envs/*/bin/jupyter”.
    searchPaths: [],
  },

  // Tauri-only export menu.
  export: {
    // Command used to invoke mystmd. It is run through a login shell, so the
    // plain name works as long as it is on the PATH of your shell profile;
    // set an absolute path here if it is installed somewhere unusual.
    mystPath: "myst",
    // How much larger than the deck the Beamer export sets its type.
    //
    // 1 keeps the deck's own proportions: the conversion goes through the
    // width -- a 1280px slide becomes Beamer's 160mm, so a pixel is worth
    // 0.356pt -- and type that fills a slide on screen is the same share of
    // the page on paper. LaTeX sets more tightly than a browser, with less
    // leading and closer lists, so the same content leaves the page emptier
    // than the slide was. Whether that wants correcting is a judgement about
    // the room rather than a measurement, so it is a number here: 1.25 is a
    // reasonable place to start if the pages look half empty.
    beamerScale: 1,
    // Whether the deck's "% slide-vspace" nudges are carried into the Beamer
    // export. They are not, by default, and the reason is not a matter of
    // scale: a nudge is written against the slide view's own spacing, where
    // a chunk is a flex column whose margins do not collapse -- a paragraph's
    // bottom margin and the next block's top margin add up, and a "-1em" is
    // what cancels that addition. LaTeX never made it, so the same nudge
    // lands on spacing that is already tight and takes a whole line out of
    // it. Set to true to carry them anyway, scaled like the rest.
    beamerVspace: false,
    // Interpreter myst must run under. mystmd is a node script whose shebang
    // resolves `node` through the PATH, and the PATH of a login shell is not
    // the one your terminal shows: leave this empty and the editor looks for
    // the newest node it can find the first time myst reports none, then
    // records it here.
    nodePath: "",
    // If true, produce a PDF by exporting LaTeX, post-processing it, then running the
    // LaTeX chain here. `myst build --pdf` goes from Markdown to PDF through a
    // .tex the editor never sees, so the styled boxes, the restored proof
    // labels and the injected \label{} could not reach the PDF any other way.
    // The cost is that the document must declare a "tex" export rather than a
    // "pdf" one -- the editor offers to add it -- and that the LaTeX chain
    // below has to be installed. Set to false to let mystmd build the PDF
    // itself, unstyled.
    pdfViaTex: true,
    // The command run on the .tex to produce the PDF, with {file} replaced by
    // the file name. The default is the one jtex uses, so a document that
    // built under mystmd builds here the same way.
    // {engine} is the engine the template asks for in its template.yml, as jtex
    // reads it, and -xelatex when it asks for none -- jtex's own default.
    pdfCommand: 'latexmk -f {engine} -synctex=1 -interaction=batchmode -file-line-error -latexoption="-shell-escape" {file}',
    // Full path of the program pdfCommand names. Same blind spot as nodePath:
    // a desktop application does not inherit a terminal's PATH, so latexmk is
    // found in development and missing from a bundled build -- and a command
    // that never ran writes no .log, so there is nothing to read afterwards
    // either. Leave this empty and the editor looks where TeX distributions
    // install -- MacTeX, MacPorts, Homebrew, TeX Live, the distribution's own
    // packages -- then records what it found here. The directory is put at the
    // head of the PATH rather than substituted into the command, because
    // latexmk runs xelatex and kpsewhich by name and they are its neighbours.
    latexPath: "",
    // Rewrite the .tex produced by a LaTeX export: admonitions become coloured
    // boxes carrying their kind and their label, proof labels mangled by
    // mystmd are put back as typed, and closing environments get a blank line
    // after them. The rewrite only happens when the source and the .tex can be
    // matched beyond doubt; otherwise the file is left exactly as mystmd wrote
    // it and the reason is reported.
    postProcessTex: true,
    // What goes into \listoffigures and \listoftables beside each number.
    // mystmd writes every caption as \caption[]{…} -- an explicit *empty*
    // short caption -- so the lists come out as a column of numbers; the
    // export removes the empty brackets and LaTeX falls back on the full
    // caption. A figure or a table can declare its own short form with a
    // `% shortcaption: …` comment, which always wins. This key asks for one
    // to be computed for the others: "sentence" keeps the first sentence, a
    // number is a budget in characters (the first sentence if it fits,
    // otherwise the last whole word before the budget and an ellipsis), and
    // false -- the default -- prints the caption in full. A caption offering
    // no safe place to cut is left whole whatever the setting: a short
    // caption is a separate argument and must stand on its own.
    shortCaptions: false,
    // Colour of each admonition kind in a LaTeX or PDF export, as an RRGGBB
    // hex string without the leading "#". mystmd draws every admonition as the
    // same grey box, losing the kind the author chose; the export rewrites
    // them as coloured boxes using this table. The frame takes the colour and
    // the background a 6% tint of it. A kind absent from the table is drawn
    // like "plain", which is also what a generic {admonition} with no title
    // gets. Deliberately sober: a box that shouts on paper is a box the reader
    // stops seeing.
    admonitionColors: {
      attention: "B5762A",
      caution: "B5762A",
      danger: "B3261E",
      error: "B3261E",
      hint: "2E7D52",
      important: "7B4FA8",
      note: "4A6FA5",
      seealso: "4A6FA5",
      tip: "2E7D52",
      warning: "C8800F",
      // Not admonition kinds: `{exercise}` and `{solution}`, which a plugin
      // turns into admonitions so that they survive a static export.
      exercise: "1F6F8B",
      solution: "4F7942",
      plain: "666666",
      // Not a box: the colour of a hyperlink inside a box's title bar. A
      // solution's title carries a live reference to its exercise, and
      // hyperref's default red is unreadable on a coloured bar.
      titleLink: "CFE8FF",
    },
    // Port used by "myst start" for the local site preview.
    sitePort: 3000,
    // Port of myst's *content* server, which is not the one the site is read
    // on: `myst start` runs two servers. Named explicitly so that stopping the
    // site knows which ports to free; left to drift it climbed by one at each
    // run. Defaults to sitePort + 100, which is myst's own convention.
    siteContentPort: 3100,
    // Template written into the exports frontmatter when the editor creates the
    // entry, per format. Empty means no `template:` line at all, which is what
    // myst itself defaults to -- there is no built-in template for any format.
    // Example: { "pdf": "arxiv_nips", "docx": "curvenote" }
    templates: {
      pdf: "",
      docx: "",
      tex: "",
    },
  },
};


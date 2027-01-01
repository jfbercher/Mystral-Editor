/**
 * Where a document is cut into slides.
 *
 * One function, used by every part of the feature: the slide view, the
 * fullscreen presentation and the HTML export. That is the point of putting it
 * in a file of its own and keeping it free of the DOM and of the editor -- if
 * the view and the export ever disagreed about where a cut falls, what was
 * rehearsed would not be what is projected.
 *
 * The markers are horizontal rules, told apart by how they were written:
 *
 *   ---     ends a slide
 *   ----    ends a *fragment* of a slide
 *   ***     stays a horizontal rule, and cuts nothing
 *
 * markdown-it renders all three as a bare `<hr>`, but keeps the exact run of
 * characters in `token.markup`, which is what `markdownSlideBreaks.js` turns
 * into a class. The cut then reads the rendered DOM rather than the source,
 * which is what lets it run on content that came from an `{include}` or from a
 * cell's output.
 *
 * Fragments are cumulative: what has been revealed stays on screen. That is
 * what one wants in a lecture, where a list is uncovered point by point
 * without erasing what came before. Sub-slides that *replace* each other would
 * be a different feature, and not the one aimed at.
 */

/** `slide`, `fragment`, or null for anything that is not a break. */
export function breakKind(node) {
  if (!node || String(node.tagName ?? "").toUpperCase() !== "HR") return null;
  const cls = ` ${String(node.className ?? "")} `;
  if (cls.includes(" slide-break ")) return "slide";
  if (cls.includes(" fragment-break ")) return "fragment";
  return null;
}

/** The level of a heading element, or 0. */
function headingLevel(node) {
  const m = /^H([1-6])$/.exec(String(node?.tagName ?? "").toUpperCase());
  return m ? Number(m[1]) : 0;
}

/**
 * Cut an ordered list of top-level rendered nodes into slides.
 *
 * @param {Iterable<Element>} nodes  the rendered blocks, in document order
 * @param {{ cutAtHeading?: number }} [opts]
 *   `cutAtHeading: 2` also starts a slide at every `h1` and `h2`, which is what
 *   makes a document that was never written as a deck presentable without
 *   touching it. 0 disables it, and explicit markers always cut.
 * @returns {{ index: number, fragments: Element[][], nodes: Element[] }[]}
 *   `fragments[0]` is what the slide shows on arrival; the rest are revealed
 *   one at a time. `nodes` is the whole slide, which is what printing and the
 *   export want.
 */
export function cutIntoSlides(nodes, { cutAtHeading = 0 } = {}) {
  const slides = [];
  let fragments = null;

  const open = () => {
    fragments = [[]];
    slides.push(fragments);
  };
  const empty = () => fragments.every((f) => f.length === 0);

  open();
  for (const node of nodes) {
    const kind = breakKind(node);

    if (kind === "slide") {
      // A marker on an empty slide reopens it rather than adding one: two
      // rules in a row, or a rule opening the document, should not produce a
      // blank slide the author never wrote.
      if (!empty()) open();
      continue;
    }
    if (kind === "fragment") {
      if (fragments[fragments.length - 1].length > 0) fragments.push([]);
      continue;
    }

    const level = headingLevel(node);
    if (cutAtHeading && level && level <= cutAtHeading && !empty()) open();

    fragments[fragments.length - 1].push(node);
  }

  return slides
    .filter((f) => f.some((part) => part.length > 0))
    .map((f, index) => ({
      index,
      fragments: f.filter((part) => part.length > 0),
      nodes: f.flat(),
    }));
}

/** How many steps a deck takes to go through: slides plus their fragments. */
export function stepCount(slides) {
  return slides.reduce((n, s) => n + s.fragments.length, 0);
}

/**
 * Split a document's text at slide boundaries.
 *
 * This is the source-side half of the same decision `cutIntoSlides` makes on
 * the rendered DOM, and it exists so that the two cannot disagree: in slide
 * view the preview's render chunks *are* the slides, which is what lets a
 * slide be a box in CSS with no node ever moved. Moving nodes after the render
 * would be undone on each keystroke, and -- worse -- re-rendering a cell host
 * destroys its editor, its output and its link to the kernel.
 *
 * The contract is the one `text.js` already uses for its heading split: the
 * pieces concatenate back to the original text, and every piece after the
 * first starts with the newline that precedes its marker.
 *
 * A `----` is *not* a boundary: a fragment belongs to the slide it is part of.
 * Nor is the closing `---` of a frontmatter block, which is skipped before the
 * split. A `---` inside a fenced block is not one either, and needs no care
 * here: the caller merges a chunk whose fences are unbalanced into the next.
 */
/**
 * A line that opens a slide, as a pattern fragment.
 *
 * Two spellings, and both are wanted. `---` is what Marp, reveal and remark
 * use, so it is what someone arriving from elsewhere writes. `+++` is MyST's
 * own structural division -- the thing that separates the cells of a
 * notebook -- so it is what a document converted from one already contains,
 * and it carries metadata on its own line.
 *
 * Writing `+++` also leaves `---` free to be what it looks like: a horizontal
 * rule inside a slide.
 *
 * Exactly three pluses: a fourth makes it a fragment marker, the way a fourth
 * dash does.
 */
const DASH_MARKER = "-{3}[ \\t]*";
const PLUS_MARKER = "\\+{3}(?!\\+)[^\\n]*";

/** The spellings that cut, for a given `slides.marker`. */
export const MARKERS = ["both", "plus", "dash"];

/**
 * Who gets the tap zones, and how many of them. Two questions, so two keys.
 *
 *     slides:
 *       tapZones:
 *         who: touch      # touch | all | none
 *         how: four       # two | four
 *
 * *Who*: `touch` is the default and the point of the feature -- a finger has
 * no keys, and on a tablet there is nothing else to navigate with. A mouse
 * has a keyboard beside it and forty years of "a click advances", so taking
 * the left of the screen away from it would surprise more than it helps, but
 * `all` is there for a lecturer who projects from a laptop and would rather
 * click back than reach for the arrow. `none` restores what there was.
 *
 * *How*: `two` by default -- left is back, the rest is forward -- since two
 * are what one can learn without being told. `four` adds the two a tablet
 * used on its own still lacks: the top band opens the panorama and closes it
 * again, and the bottom right corner, tapped twice, leaves the talk.
 *
 * The two were one word to begin with, which could not say "a mouse *and*
 * the four zones": a single name for two independent answers never can. The
 * one-word form is still read -- `tapZones: all full` -- as the shorthand it
 * is, and a bare `false` still means none.
 */
export const TAP_WHO = ["touch", "all", "none"];
export const TAP_HOW = ["two", "four"];

const TAP_NONE = ["none", "off", "no", "false"];
const TAP_ALL = ["all", "any", "mouse", "pointer", "pointers"];
const TAP_FOUR = ["four", "full", "corners"];

/**
 * Reads that setting, in either shape, into the two answers the view needs.
 *
 * @returns {{ tapZones: "touch"|"all"|"none", tapFull: boolean }}
 */
export function parseTapZones(value, fallback) {
  const written = value === undefined || value === null || value === "" ? fallback : value;
  if (written === false) return { tapZones: "none", tapFull: false };
  if (written === true) return { tapZones: "touch", tapFull: false };

  if (written && typeof written === "object") {
    // Key by key, so a deck that answers one question keeps the project's
    // answer to the other: `who: all` alone does not quietly take a deck
    // back to two zones because the four were set in `config.json`. A
    // one-word form is a complete statement and replaces both.
    const inherited = written === fallback ? { tapZones: "touch", tapFull: false } : parseTapZones(fallback, undefined);
    const who = written.who ?? written.pointer ?? written.pointers;
    const how = written.how ?? written.zones ?? written.count;
    const w = String(who ?? "").toLowerCase();
    const h = String(how ?? "").toLowerCase();
    const silent = who === undefined || who === null || w === "";
    const nobody = silent ? inherited.tapZones === "none" : who === false || TAP_NONE.includes(w);
    const zones = silent ? inherited.tapZones : nobody ? "none" : TAP_ALL.includes(w) ? "all" : "touch";
    const full = how === undefined || how === null || h === "" ? inherited.tapFull : how === true || TAP_FOUR.includes(h);
    // Nobody gets them, so how many there are is not a question: said plainly
    // here rather than left for every reader of the answer to remember.
    return { tapZones: zones, tapFull: zones === "none" ? false : full };
  }

  const words = String(written ?? "touch")
    .toLowerCase()
    .split(/[\s,+]+/)
    .filter(Boolean);
  if (!words.length) return { tapZones: "touch", tapFull: false };
  if (words.some((w) => TAP_NONE.includes(w))) return { tapZones: "none", tapFull: false };
  return {
    tapZones: words.some((w) => TAP_ALL.includes(w)) ? "all" : "touch",
    tapFull: words.some((w) => TAP_FOUR.includes(w)),
  };
}

function markerPattern(marker) {
  if (marker === "plus") return `(?:${PLUS_MARKER})`;
  if (marker === "dash") return `(?:${DASH_MARKER})`;
  return `(?:${DASH_MARKER}|${PLUS_MARKER})`;
}

export function splitTextForSlides(text, { cutAtHeading = 0, marker = "both" } = {}) {
  const MARKER = markerPattern(marker);
  const src = String(text ?? "");
  const fm = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/.exec(src);
  const head = fm ? fm[0] : "";
  const rest = src.slice(head.length);

  const level = Math.max(0, Math.min(6, Number(cutAtHeading) || 0));
  const cuts = new RegExp(`^(?:${MARKER})$` + (level ? `|^#{1,${level}} ` : ""));

  // Line by line rather than by one regular expression over the whole text,
  // because a cut has to know where it is. A fenced block is content: the
  // `# Choix de m` of a Python cell is a comment, not a heading, and a `---`
  // inside an example is a rule someone is showing. Cut there and a slide
  // ends in the middle of a listing -- which is what happened, with the
  // frame closing inside the code and the comment becoming the next slide's
  // title. The editor's own heading scanner has always skipped these
  // regions; this one did not.
  //
  // The cut falls on the newline *before* the marker, which is what the
  // lookahead used to do: every piece but the first therefore opens with a
  // newline, and the pieces still concatenate back to the original text.
  const FENCE = /^[ \t]{0,3}(`{3,}|~{3,}|:{3,})/;
  const lineStarts = [];
  for (let i = 0, at = 0; at <= rest.length; i += 1) {
    lineStarts.push(at);
    const nl = rest.indexOf("\n", at);
    if (nl === -1) break;
    at = nl + 1;
  }

  const parts = [];
  let from = 0;
  let fence = null;
  for (const start of lineStarts) {
    const end = rest.indexOf("\n", start);
    const line = rest.slice(start, end === -1 ? undefined : end);
    const open = FENCE.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    if (start === 0 || !cuts.test(line)) continue;
    parts.push(rest.slice(from, start - 1));
    from = start - 1;
  }
  parts.push(rest.slice(from));

  // A marker and a heading can fall in the same place -- `---` followed by
  // `## Topic` while the deck also cuts at headings -- and the text between
  // the two cuts is then the marker and nothing else. Left alone that is a
  // slide: empty, numbered, and baffling. Such a piece is folded into the one
  // it opens, so the two cuts count as the one the author made, and the
  // pieces still concatenate back to the original text.
  //
  // "Nothing else" includes the settings written under the marker. They are
  // the head of the slide the marker opens, and a deck that also cuts at
  // headings used to leave them on an empty slide of their own while the
  // content they were meant for went to the next one -- so a centred slide
  // was not centred, and the deck gained a blank page nobody wrote.
  // Except when it says what it is. A piece carrying an identifier is a slide
  // somebody made on purpose -- the blank one the palette's `+` writes, for a
  // question that was not on any slide -- and folding it away gave its name
  // to the slide below, which the deck then jumped to instead.
  const named = /^[ \t]*%[ \t]*id[ \t]*:/im;
  const bare = (piece) =>
    !named.test(piece) &&
    (new RegExp(`^\\n?${MARKER}\\n(?:[ \\t]*%[^\\n]*\\n|[ \\t]*\\n)*$`).test(piece) || new RegExp(`^\\n?${MARKER}\\n*$`).test(piece));
  const out = [];
  let pending = "";
  for (const part of parts) {
    if (bare(part)) {
      pending += part;
      continue;
    }
    out.push(pending + part);
    pending = "";
  }
  // A marker with nothing after it at all: it opens no slide, so it belongs
  // to the end of the last one rather than to a slide of its own.
  if (pending) {
    if (out.length) out[out.length - 1] += pending;
    else out.push(pending);
  }

  if (head) out[0] = head + (out[0] ?? "");
  return out.length ? out : [src];
}

/**
 * The thematic breaks of a document, in reading order, saying for each whether
 * it is a deck marker or a rule the author asked for.
 *
 * It exists for the LaTeX export. mystmd knows nothing of decks: it reads
 * `---` and `----` as thematic breaks like any other, and `myst-to-tex` writes
 * each one as a centred 13cm rule -- so every slide cut and every fragment
 * marker came out as a line across the printed page. (`+++` and `++++` are
 * block breaks to mystmd and write nothing, which is why only the dashes
 * showed.) The breaks cannot be told apart in the `.tex`, where they are all
 * the same three lines, so they are told apart here, in the source, and the
 * export pairs the two lists in order.
 *
 * A fence is content, as it is for `splitTextForSlides`: a row of dashes in an
 * example is a rule someone is showing. The frontmatter block is skipped, and
 * a dash run directly under a line of text is a setext heading rather than a
 * rule -- markdown's own rule, and the same one the markers ask authors to
 * remember.
 *
 * `*` and `_` runs are never deck markers: they have always been the way to
 * write a rule that means a rule, and they stay one.
 *
 * @param {string} text
 * @param {{ marker?: string }} [options]
 * @returns {{ line: number, markup: string, deck: boolean }[]}
 */
export function thematicBreaksIn(text, { marker = "both" } = {}) {
  const src = String(text ?? "");
  const fm = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/.exec(src);
  const lines = src.split("\n");
  const skip = fm ? fm[0].split("\n").length : 0;

  const FENCE = /^[ \t]{0,3}(`{3,}|~{3,}|:{3,})/;
  const BREAK = /^[ \t]{0,3}(-{3,}|\*{3,}|_{3,})[ \t]*$/;
  const dashesCut = marker !== "plus";

  const out = [];
  let fence = null;
  for (let i = skip; i < lines.length; i += 1) {
    const line = lines[i];
    const open = FENCE.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    const hit = BREAK.exec(line);
    if (!hit) continue;
    const markup = hit[1];
    // Setext: a dash run under a paragraph underlines it instead of ruling.
    if (markup[0] === "-" && i > skip && lines[i - 1].trim() !== "") continue;
    const deck = markup[0] === "-" && (markup.length >= 4 || dashesCut);
    out.push({ line: i, markup, deck });
  }
  return out;
}

/** The transitions a deck may ask for; anything else falls back to `slide`. */
export const TRANSITIONS = ["none", "fade", "slide", "slideUp", "zoom"];

const DEFAULT_TRANSITION_MS = 450;

/**
 * A transition and how long it takes, from one declaration.
 *
 *     transition: fade
 *     transition: fade 700ms
 *     transition: slideUp 1.2s
 *
 * The duration sits on the same line because it is not a separate decision:
 * one does not choose a transition and then, elsewhere, how long it lasts.
 * A bare number is read as milliseconds, since that is what anyone writing
 * one means.
 */
export function parseTransition(value, fallback = "slide") {
  const text = String(value ?? "").trim();
  const m = /^([A-Za-z]+)(?:[ \t]+(\d+(?:\.\d+)?)\s*(ms|s)?)?$/.exec(text);
  const name = m && TRANSITIONS.includes(m[1]) ? m[1] : TRANSITIONS.includes(String(fallback)) ? String(fallback) : "slide";

  let ms = DEFAULT_TRANSITION_MS;
  if (m && m[2]) {
    const n = Number(m[2]);
    if (Number.isFinite(n)) ms = m[3] === "s" ? n * 1000 : n;
  }
  // Nothing below a frame, nothing above a few seconds: a transition one has
  // time to grow bored of is not a transition.
  return { name, ms: Math.max(0, Math.min(3000, Math.round(ms))) };
}

/** A positive number, or null. */
const positive = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * The slide settings in effect for a document.
 *
 * Two levels, and they answer different questions. `config.json` is how *this
 * installation* presents; a `slides:` block in the frontmatter is how *this
 * deck* does, and it travels with the file -- a 4:3 room, or a lecture whose
 * slides carry three lines in very large type, is a property of the document
 * and not of the machine it is opened on.
 *
 *     ---
 *     title: Fourier series
 *     slides:
 *       fontSize: 40
 *       width: 1024
 *       height: 768
 *       cutAtHeading: 2
 *     ---
 *
 * Note what is *not* here: how large the slide is drawn in the pane. That is a
 * comfort setting of the viewer, not a property of the deck, and it has to
 * stay separate -- enlarging the text would change what fits on a slide, and
 * the view would stop telling the truth about the projection.
 */
export function resolveSlideSettings(frontmatter, defaults = {}) {
  const fm = (frontmatter && typeof frontmatter === "object" && frontmatter.slides) || {};
  const pick = (...candidates) => {
    for (const c of candidates) {
      const n = positive(c);
      if (n !== null) return n;
    }
    return null;
  };
  // Accept the three spellings a YAML writer reaches for, rather than
  // silently ignoring two of them.
  const fontSize = fm.fontSize ?? fm.fontsize ?? fm["font-size"];
  const cellFontSize = fm.cellFontSize ?? fm.cellfontsize ?? fm["cell-font-size"];
  const cut = fm.cutAtHeading ?? fm.cutatheading ?? fm["cut-at-heading"] ?? defaults.cutAtHeading;
  const cutLevel = Number(cut);

  // Text, taken as written. The empty string means "none", so a deck can turn
  // off what its project sets.
  const text = (...candidates) => {
    for (const c of candidates) if (typeof c === "string" || typeof c === "number") return String(c);
    return "";
  };

  const align = String(fm.verticalAlign ?? fm.verticalalign ?? fm["vertical-align"] ?? defaults.verticalAlign ?? "top").toLowerCase();

  // A length that is meant to be negative as often as positive, so `pick`,
  // which keeps only what is above zero, cannot read it. Null when nothing
  // was written, which is what leaves the stylesheet to its own default.
  const signed = (...candidates) => {
    for (const c of candidates) {
      if (c === undefined || c === null || c === "") continue;
      const n = Number(c);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };

  return {
    verticalAlign: ["center", "centre", "middle"].includes(align) ? "center" : "top",
    width: pick(fm.width, defaults.width) ?? 1280,
    height: pick(fm.height, defaults.height) ?? 720,
    fontSize: pick(fontSize, defaults.fontSize) ?? 28,
    cellFontSize: pick(cellFontSize, defaults.cellFontSize) ?? 18,
    padding: text(fm.padding, defaults.padding) || "48px 56px",
    // How far the content of every slide is shifted vertically, in pixels.
    // A deck-wide `% slideTop:`, which a slide may still override for itself.
    slideTop: signed(fm.slideTop, fm.slidetop, fm["slide-top"], defaults.slideTop),
    // The caption size for the deck. Empty leaves the document's own.
    captionFontSize: text(fm.captionFontSize, fm.captionfontsize, fm["caption-font-size"], defaults.captionFontSize),
    header: text(fm.header, defaults.header),
    footer: text(fm.footer, defaults.footer),
    headerStyle: text(fm.headerStyle, fm.headerstyle, fm["header-style"], defaults.headerStyle),
    footerStyle: text(fm.footerStyle, fm.footerstyle, fm["footer-style"], defaults.footerStyle),
    background: text(fm.background, defaults.background),
    // The laser pointer of a projection: its colour, the width of its stroke
    // in screen pixels, and how long a mark takes to fade, in milliseconds.
    // Screen pixels and not slide units, since what it draws is a gesture on
    // the projector rather than a part of the slide.
    laserColor: text(fm.laserColor, fm.lasercolor, fm["laser-color"], defaults.laserColor) || "#ff3b30",
    laserWidth: pick(fm.laserWidth, fm.laserwidth, fm["laser-width"], defaults.laserWidth) ?? 10,
    laserFade: pick(fm.laserFade, fm.laserfade, fm["laser-fade"], defaults.laserFade) ?? 1500,
    // The key held to draw, beside the button: "Shift", "Alt", "Control" or
    // "Meta", as a keyboard event names them.
    laserKey: text(fm.laserKey, fm.laserkey, fm["laser-key"], defaults.laserKey) || "Shift",
    // The halo around the dot, as a multiple of its radius. Passed through
    // rather than filtered by `pick`, which refuses a zero -- and zero is the
    // answer that asks for a bare dot with no halo at all.
    laserGlow: fm.laserGlow ?? fm.laserglow ?? fm["laser-glow"] ?? defaults.laserGlow,
    // How long the talk is allowed, in minutes, for `{remaining}` to count
    // down from. Unset, there is no countdown and a part asking for one shows
    // nothing -- as with a section a slide has not got.
    duration: pick(fm.duration, defaults.duration) ?? 0,
    // The progress bar, shown unless the deck says otherwise. YAML gives a
    // boolean, and a writer who types `off` or `no` means the same thing and
    // is not made to guess which word this one understands.
    progress: (() => {
      const wanted = fm.progress ?? defaults.progress;
      if (wanted === undefined || wanted === null) return true;
      return !(wanted === false || /^(false|off|no|none)$/i.test(String(wanted)));
    })(),
    progressColor: text(fm.progressColor, fm.progresscolor, fm["progress-color"], defaults.progressColor),
    cutAtHeading: Number.isFinite(cutLevel) ? Math.max(0, Math.min(6, Math.trunc(cutLevel))) : 0,
    marker: MARKERS.includes(String(fm.marker ?? defaults.marker ?? "")) ? String(fm.marker ?? defaults.marker) : "both",
    ...parseTapZones(fm.tapZones ?? fm.tapzones ?? fm["tap-zones"], defaults.tapZones),
    // What a pen writes with. Written as a block -- `ink: {color, width,
    // pen}` -- or flat, `inkColor` beside `laserColor`, since a deck that
    // sets one of those reaches for the other the same way. The width is in
    // pixels of the nominal slide, unlike the laser's, because a stroke is
    // part of the slide and travels with it.
    ink: (() => {
      const block = (fm.ink && typeof fm.ink === "object" && fm.ink) || {};
      const base = (defaults.ink && typeof defaults.ink === "object" && defaults.ink) || {};
      const penSet = block.pen ?? fm.inkPen ?? fm.inkpen ?? fm["ink-pen"] ?? base.pen;
      const buttonSet = block.button ?? fm.inkButton ?? fm.inkbutton ?? fm["ink-button"] ?? base.button;
      const touchSet = block.touch ?? fm.inkTouch ?? fm.inktouch ?? fm["ink-touch"] ?? base.touch;
      return {
        color: text(block.color, fm.inkColor, fm.inkcolor, fm["ink-color"], base.color) || "#e03131",
        width: pick(block.width, fm.inkWidth, fm.inkwidth, fm["ink-width"], base.width) ?? 4,
        // The talk opens with the pen ready unless a deck says otherwise, and
        // `off` or `no` says that as plainly as `false`.
        pen: !(penSet === false || /^(false|off|no|none)$/i.test(String(penSet ?? ""))),
        // A finger navigates while a tool is in hand -- on a tablet it is the
        // hand holding the thing, and tapping to move the deck on is worth
        // more than drawing with a thumb. A deck shown on a machine with no
        // pen to hold says `touch: true` and gets the pen's rights for it.
        touch: touchSet === true || /^(true|on|yes)$/i.test(String(touchSet ?? "")),
        // How far a settled stroke may stand from the drawn one, in pixels of
        // the nominal slide. Zero keeps every sample as it was drawn.
        fit: pick(block.fit, fm.inkFit, fm.inkfit, fm["ink-fit"], base.fit) ?? 0.6,
        // The strip down each side of the pane that always turns the page,
        // as a share of its width. Zero gives the whole pane to the tool.
        margin: pick(block.margin, fm.inkMargin, fm.inkmargin, fm["ink-margin"], base.margin) ?? 0.05,
        palmSize: pick(block.palmSize, fm.inkPalmSize, fm.inkpalmsize, fm["ink-palm-size"], base.palmSize) ?? 90,
        // Lists, taken as given when they are lists and ignored otherwise:
        // a deck that writes `palette: red` has said something, and it is
        // not a palette.
        palette: Array.isArray(block.palette) ? block.palette : Array.isArray(base.palette) ? base.palette : undefined,
        widths: Array.isArray(block.widths) ? block.widths : Array.isArray(base.widths) ? base.widths : undefined,
        button: !(buttonSet === false || /^(false|off|no|none|hidden)$/i.test(String(buttonSet ?? ""))),
        smooth: pick(block.smooth, fm.inkSmooth, fm.inksmooth, fm["ink-smooth"], base.smooth) ?? 0.45,
      };
    })(),
    // Lines to write between on a slide made for writing on. Zero is no
    // guide, which is the default: a blank slide is as often a diagram or a
    // sketch, and ruling under a drawing is a hindrance rather than a help.
    // A deck that sets it gets them on the slides the palette's + creates,
    // and any slide can say `% ruled:` for itself either way.
    ruled: (() => {
      const asked = Number(fm.ruled ?? fm.lines ?? defaults.ruled);
      return Number.isFinite(asked) && asked >= 0 && asked <= 40 ? Math.round(asked) : 0;
    })(),
    // The panel of numbers over a projection, for working out why a pen
    // behaves badly on a device that has no console.
    inkDebug: (() => {
      const wanted = fm.inkDebug ?? fm.inkdebug ?? fm["ink-debug"] ?? defaults.inkDebug;
      if (wanted === undefined || wanted === null || wanted === false) return false;
      return !/^(false|off|no|none)$/i.test(String(wanted));
    })(),
    ...(() => {
      const t = parseTransition(fm.transition ?? defaults.transition);
      return { transition: t.name, transitionMs: t.ms };
    })(),
  };
}

/**
 * Settings that belong to one slide, written as commented YAML under its
 * marker.
 *
 *     ---
 *     % fontSize: 44
 *     % verticalAlign: center
 *     % header: ""
 *
 *     # One big idea
 *
 * Why `%` rather than something on the marker itself: `---` has to stay a
 * horizontal rule as far as markdown-it is concerned -- that is what makes
 * the cut readable from the rendered DOM, and what keeps the slide and
 * fragment markers apart. Text after it would stop being a rule and would
 * need a block rule of our own, which means touching the cut. A `%` line is
 * already a MyST comment, already invisible in the render, and costs nothing.
 * (MyST does give `---` brace attributes of its own, which is a second reason
 * to leave it alone.)
 *
 * Only the block at the very top of the slide counts, so a comment written
 * further down stays a comment. "The top" means past whatever opened the
 * slide -- its marker, the frontmatter on the first one, or, when the deck is
 * cut at headings, the heading itself: a slide opened by `## Topic` has no
 * marker to write under, and the block belongs under the title.
 */
/**
 * What a slide may set for itself, as the editor offers it.
 *
 * Declared beside the code that reads these settings, and not in the
 * completion source, for the reason the proof family is declared beside its
 * numbering: a key added to one and forgotten in the other is a key that
 * works and is never suggested, or is suggested and does nothing.
 *
 * `values` is what makes sense to propose, not what is accepted: a font size
 * is any number, and offering four usual ones saves typing without pretending
 * to be a list of the legal answers.
 */
export const SLIDE_SETTINGS = [
  { key: "verticalAlign", values: ["center", "top"], detail: "center | top", info: "Where the content sits in the slide box." },
  { key: "fontSize", values: ["24", "28", "32", "36", "44"], detail: "pixels", info: "The type size of this slide, which scales everything on it." },
  { key: "cellFontSize", values: ["14", "16", "18", "22"], detail: "pixels", info: "The type size of the code cells on this slide." },
  { key: "slideTop", values: ["0", "-20", "-40"], detail: "pixels", info: "Shifts everything on the slide; negative pulls it up. Works whatever the slide starts with." },
  { key: "titleTop", values: ["0", "-20", "-40"], detail: "pixels", info: "The margin above the slide's own title, replacing its 1em. Only when the slide opens with a heading." },
  { key: "codeMaxHeight", values: ["200", "300", "400"], detail: "pixels", info: "How tall a code cell may grow before it scrolls." },
  { key: "padding", values: ["48px 56px", "24px 32px", "0"], detail: "CSS padding", info: "The margin inside this slide." },
  { key: "background", values: ["#ffffff", "#000000"], detail: "colour", info: "The background of this slide." },
  { key: "header", values: ["", "{section} | | {n}/{total}"], detail: "template", info: "This slide's header. An empty value asks for none." },
  { key: "footer", values: ["", "{section} | | {n}/{total}"], detail: "template", info: "This slide's footer. An empty value asks for none." },
  { key: "hidden", values: ["true", "false"], detail: "true | false", info: "Keep the slide in the document but out of the deck." },
];

/**
 * The comment directives that are not slide settings.
 *
 * They act wherever they are written rather than at the head of a slide, so
 * the editor offers them everywhere a comment is being typed.
 */
export const SLIDE_COMMENTS = [
  { key: "slide-vspace", values: ["-20px", "-40px", "1em"], detail: "length", info: "Vertical space inserted at this point of the slide; negative pulls what follows up." },
  // No colon after this one: a bookmark is `% bookmark my label`, the label
  // being free text rather than a value.
  { key: "bookmark", values: [], colon: false, detail: "label", info: "A bookmark on this line, listed under the outline and reachable by keyboard." },
  { key: "shortcaption", values: [], detail: "text", info: "The short form of the caption above, for a list of figures or tables." },
  // Listed among the comments rather than the settings because it acts in
  // both places: at the head of a slide it sizes that slide's captions, and
  // anywhere else it sizes the caption of the figure or table written under
  // it. One entry, offered wherever it means something.
  {
    key: "captionFontSize",
    values: ["0.9em", "0.8em", "0.7em", "1em"],
    detail: "length",
    info: "Caption size: at the head of a slide, for that slide; above a figure or table, for that one.",
  },
];

export function slideOverrides(text) {
  const src = String(text ?? "");
  const lines = src.split("\n");
  let i = 0;

  // Past the marker that opens the slide, or past a frontmatter block on the
  // first one.
  const out = {};

  if (lines[i]?.trim() === "") i += 1;

  // `+++ {"fontSize": 44}` -- MyST puts metadata on the marker, so it is read
  // here too. The comment block below it still wins, being both the later
  // word and the easier one to write: strict JSON with its quotes is a poor
  // thing to ask of someone writing a lecture.
  const block = /^[ \t]*\+{3}(?!\+)[ \t]*(.*)$/.exec(lines[i] ?? "");
  if (block) {
    i += 1;
    const meta = block[1].trim();
    if (meta.startsWith("{")) {
      try {
        const parsed = JSON.parse(meta);
        if (parsed && typeof parsed === "object") {
          for (const [k, v] of Object.entries(parsed)) out[k] = typeof v === "string" ? v : String(v);
        }
      } catch {
        // Malformed metadata costs its own settings and not the slide.
      }
    }
  } else if (/^-{3,}\s*$/.test(lines[i] ?? "")) {
    if (i === 0 && lines.slice(1).some((l) => /^-{3}\s*$/.test(l))) {
      // A frontmatter block: skip to just past its closing marker.
      const close = lines.findIndex((l, k) => k > 0 && /^-{3}\s*$/.test(l));
      i = close + 1;
    } else {
      i += 1;
    }
  }

  let found = 0;
  let skippedHeading = false;
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") continue;
    // The heading that opens a slide when the deck is cut at headings, or
    // the title written under a marker. Stepped over once, and only before
    // anything has been read, so that a heading further down still ends the
    // block as any other content does.
    if (!found && !skippedHeading && /^#{1,6}\s/.test(line)) {
      skippedHeading = true;
      continue;
    }
    const m = /^\s*%\s*([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!m) break;
    found += 1;
    const key = m[1];
    let value = m[2].trim();
    // One level of quoting, as YAML would: `header: ""` is how a slide says
    // it wants no header, and that has to survive as an empty string rather
    // than as nothing at all.
    if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/**
 * Where a `% key: value` line can be written so that `slideOverrides` reads it.
 *
 * The twin of the scan above, and it has to stay its twin: a line written one
 * row too low lands in the slide's text instead of its settings. The two are
 * kept honest by a test that writes an identifier at this offset and reads it
 * back through `slideOverrides`, rather than by sharing code they would then
 * drift away from in different directions.
 *
 * Returned as a line offset inside the slide's own text, zero-based.
 */
export function slideHeadInsert(text) {
  const lines = String(text ?? "").split("\n");
  let i = 0;
  if (lines[i]?.trim() === "") i += 1;
  if (/^[ \t]*\+{3}(?!\+)/.test(lines[i] ?? "")) {
    i += 1;
  } else if (/^-{3,}\s*$/.test(lines[i] ?? "")) {
    if (i === 0 && lines.slice(1).some((l) => /^-{3}\s*$/.test(l))) {
      i = lines.findIndex((l, k) => k > 0 && /^-{3}\s*$/.test(l)) + 1;
    } else {
      i += 1;
    }
  }
  // Under the slide's title, or at the end of the settings it already has --
  // where a hand would have written it. Blank lines are stepped over without
  // being taken as the place, or the line would come to rest against the
  // first paragraph with the whole head above it.
  let anchor = i;
  let seenHead = false;
  let skippedHeading = false;
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    // A blank line ends the head once the head has begun. The settings a
    // slide declares sit against its title; a `%` line further down, past an
    // empty line, is a comment in the body -- `% slide-vspace` is one -- and
    // writing after it would drop the identifier into the content.
    if (line.trim() === "") {
      if (seenHead) break;
      continue;
    }
    if (!skippedHeading && /^#{1,6}\s/.test(line)) {
      skippedHeading = true;
      seenHead = true;
      anchor = i + 1;
      continue;
    }
    if (/^\s*%\s*[A-Za-z][A-Za-z0-9_-]*\s*:/.test(line)) {
      seenHead = true;
      anchor = i + 1;
      continue;
    }
    break;
  }
  return anchor;
}

/** A CSS value tame enough to put in a style attribute. */
const tameValue = (v) => {
  const t = String(v ?? "").trim();
  if (!t || t.length > 100) return null;
  return /^[A-Za-z0-9 #%.,()\-_/]+$/.test(t) ? t : null;
};

/**
 * The style attribute carrying a slide's own settings.
 *
 * Everything a slide can override is already a custom property the slide's
 * own rules read, so overriding one on the slide is enough -- no new rule, no
 * JavaScript at render time, and the inline style travels into the export and
 * onto the printed page by itself.
 *
 * The values are whitelisted and filtered rather than trusted: this ends up
 * in an attribute, and `"` or `;` in it would break out of the declaration.
 */
export function slideStyle(overrides) {
  const o = overrides ?? {};
  const decls = [];
  const px = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? `${n}px` : tameValue(v);
  };

  const add = (prop, value) => {
    if (value) decls.push(`${prop}: ${value}`);
  };

  // A length that may be zero or negative, which `px` above refuses: pulling
  // a title up is the whole point of `titleTop`.
  const offset = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? `${n}px` : tameValue(v);
  };

  // How much air above the slide's own title. Unset, the rule falls back to
  // `revert` -- the browser's own heading margin -- so a deck written before
  // this existed is untouched.
  if (o.titleTop !== undefined) add("--slide-title-top", offset(o.titleTop));
  // The air above whatever this slide starts with, title or not. Additive
  // rather than a replacement: the spacer it feeds has no height of its own,
  // so zero means "as written" and a negative value pulls the content up.
  if (o.slideTop !== undefined) add("--slide-top", offset(o.slideTop));
  if (o.captionFontSize !== undefined) add("--caption-font", tameValue(o.captionFontSize));
  if (o.codeMaxHeight !== undefined) add("--slide-code-max", px(o.codeMaxHeight));
  if (o.fontSize !== undefined) add("--slide-font", px(o.fontSize));
  if (o.cellFontSize !== undefined) add("--slide-code-font", px(o.cellFontSize));
  if (o.background !== undefined) add("--slide-bg", tameValue(o.background));
  if (o.padding !== undefined) {
    const pad = tameValue(o.padding);
    add("--slide-padding", pad);
    // The top side of that shorthand, on its own: slideTop is added to it,
    // and CSS cannot take one side out of a shorthand. The first token is the
    // top in all four spellings of padding -- one value, two, three or four.
    // Written here because a slide that sets its own padding must carry its
    // own top with it, or it would be added to the deck's.
    if (pad) add("--slide-pad-top", pad.trim().split(/\s+/)[0]);
  }
  if (o.verticalAlign !== undefined) {
    const centred = ["center", "centre", "middle"].includes(String(o.verticalAlign).toLowerCase());
    add("--slide-align", centred ? "center" : "flex-start");
    // The same margin that carries the centring, so a slide that centres
    // itself keeps its header and footer at their edges.
    add("--slide-header-push", centred ? "auto" : "0.7em");
  }
  return decls.join("; ");
}

/** The header and footer a slide overrides, as data attributes. */
export function slideFurnitureData(overrides) {
  const o = overrides ?? {};
  const data = {};
  for (const key of ["header", "footer"]) {
    if (o[key] !== undefined) data[key] = String(o[key]);
  }
  // A slide the deck skips. The chunk stays in the document, in the preview
  // and in every export that is not a deck: this says "not worth projecting",
  // not "not worth keeping" -- a paragraph that explains something to the
  // reader of the page has no place on a screen read from the back of a room.
  // `skip` is taken as a spelling of the same thing.
  // The slide's own identifier, written by the editor when its ink is first
  // kept, and read back from the attribute it becomes. Letters, digits, dash
  // and underscore: it ends up in an attribute and in a file name's company,
  // and a slide that writes something else into it has written a word, not an
  // identifier.
  const id = String(o.id ?? "").trim();
  if (/^[A-Za-z0-9_-]{1,64}$/.test(id)) data.id = id;
  const hide = o.hidden ?? o.skip;
  if (hide !== undefined && !/^(false|no|0|off)$/i.test(String(hide).trim())) data.hidden = "1";
  // Lines to write between, as a count rather than a spacing: a spacing in
  // pixels would have to be worked out again at every size of screen, where
  // "twelve lines down the writing area" means the same thing on a laptop
  // and on a projector. Refused above forty, which is not a guide any more.
  const ruled = Number(o.ruled ?? o.lines);
  if (Number.isFinite(ruled) && ruled >= 1 && ruled <= 40) data.ruled = String(Math.round(ruled));
  return data;
}

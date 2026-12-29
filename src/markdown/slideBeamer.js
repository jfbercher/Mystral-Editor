import { splitTextForSlides, slideOverrides } from "./slideCut.js";

/**
 * The deck, as a Beamer body.
 *
 * Two halves, and the division is the whole design. The first rewrites the
 * document's own Markdown into Markdown that mystmd can build, with a plain
 * word on a line of its own wherever a frame opens, pauses or closes. The
 * second reads those words back out of the LaTeX mystmd produced and turns
 * them into frames. Between the two, mystmd does what it is good at and we
 * have not reimplemented: maths, citations, cross-references, figures,
 * tables, the outputs of code cells.
 *
 * The markers are capitals and digits only. Not `%`, which opens a MyST
 * comment; not a LaTeX command, which mystmd would escape; not punctuation,
 * which a converter may well rewrite. A word in a paragraph of its own
 * travels through every pipeline unchanged, and that is all that is asked of
 * it. What each marker *means* is not written in it either: the index points
 * into a plan the two halves share, so a slide's settings never have to
 * survive a round trip through a text file.
 */

const MARK = {
  open: (i) => `MYSTRALFRAME${i}OPEN`,
  titleEnd: (i) => `MYSTRALFRAME${i}TITLEEND`,
  close: (i) => `MYSTRALFRAME${i}CLOSE`,
  pause: (i) => `MYSTRALPAUSE${i}`,
  vspace: (i) => `MYSTRALVSPACE${i}`,
};

/** Any marker of ours, for the check that none was left behind. */
const ANY_MARK = /\bMYSTRAL(?:FRAME\d+(?:OPEN|TITLEEND|CLOSE)|PAUSE\d+|VSPACE\d+)\b/;

const CUT_HEAD = /^[ \t]*(-{3}|\+{3})[ \t]*$/;
const FRAGMENT = /^[ \t]*(-{4,}|\+{4,})[ \t]*$/;
const COMMENT = /^[ \t]*%(.*)$/;
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t]*$/;
const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/;
const VSPACE_LINE = /^[ \t]*%[ \t]*slide-vspace[ \t]*:[ \t]*(-?[\d.]+)(px|pt|em|rem|%)?[ \t]*$/i;
/** A fenced block, whose content is nobody's markup. */
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,}|:{3,})/;

/** A CSS length in pixels of the nominal slide, or null when it is not one. */
function toPx(value, emPx) {
  const m = /^(-?[\d.]+)(px|pt|em|rem)?$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  switch (m[2] ?? "px") {
    case "px":
      return n;
    case "pt":
      return (n * 4) / 3;
    case "em":
      return n * emPx;
    case "rem":
      return n * 16;
    default:
      return null;
  }
}

/**
 * How many LaTeX points a pixel of the nominal slide is worth.
 *
 * The width decides, because the width is what a slide is laid out against in
 * both worlds: a 1280px deck becomes Beamer's 160mm, so a pixel is 0.356pt
 * and the usual 28px body text comes out at 10pt, which is close to Beamer's
 * own 11pt. It is a conversion of sizes and not of layout -- LaTeX breaks
 * lines, spaces lists and hyphenates by its own rules -- so a slide that fits
 * here can still overflow there. That is the limit of the exercise, and it is
 * the reason this is an export and not a rendering.
 */
function pointsPerPixel(width, height) {
  const ratio = Number(width) / Number(height || 1);
  const wide = Math.abs(ratio - 16 / 9) < Math.abs(ratio - 4 / 3);
  const paperPt = (wide ? 160 : 128) * (72.27 / 25.4);
  return { factor: paperPt / (Number(width) || 1280), aspect: wide ? "169" : "43" };
}

/** A length as LaTeX should read it: em stays em, the rest becomes points. */
function toLatexLength(value, { factor, emPx }) {
  const raw = String(value ?? "").trim();
  const em = /^(-?[\d.]+)(em|rem)$/.exec(raw);
  // An em is relative to the running text on both sides, so it needs no
  // conversion at all -- and a nudge written in em is the one that keeps
  // meaning the same thing once the type size changes.
  if (em) return `${Number(em[1])}em`;
  // A percentage, carried as a share of the frame *width*. It reads oddly for
  // a vertical nudge and it is what CSS does: a percentage margin, top side
  // included, is resolved against the inline size of the containing block, so
  // `-10%` on a 1280-wide slide is 128 pixels of lift. Written against the
  // height it would have meant something else in the PDF than on screen.
  const share = /^(-?[\d.]+)%$/.exec(raw);
  if (share) return `${(Number(share[1]) / 100).toFixed(4)}\\textwidth`;
  const px = toPx(raw, emPx);
  if (px === null) return null;
  return `${(px * factor).toFixed(2)}pt`;
}

/** The settings of the deck that this export cannot carry, named for the report. */
const UNTRANSLATED = [
  ["header", "the header line"],
  ["footer", "the footer line"],
  ["background", "slide backgrounds"],
  ["transition", "transitions"],
  ["progress", "the progress bar"],
  ["titleTop", "titleTop"],
  ["slideTop", "slideTop"],
  ["captionFontSize", "captionFontSize"],
  ["codeMaxHeight", "codeMaxHeight"],
  ["padding", "the slide padding"],
  ["cellFontSize", "cellFontSize"],
];

/**
 * The document, rewritten for mystmd, plus the plan the second half reads.
 *
 * `settings` is the deck as `resolveSlideSettings` leaves it, so the cut here
 * is the cut the view draws: the same markers, the same heading level, the
 * same deck geometry.
 */
export function slidesToBeamerSource(source, settings = {}, { scale = 1, vspace = false } = {}) {
  const text = String(source ?? "");
  const deckFontPx = toPx(settings.fontSize ?? 28, 16) ?? 28;
  // The conversion keeps the deck's proportions: type that fills a slide here
  // comes out the same share of the page there. LaTeX sets more tightly than
  // a browser -- less leading, closer lists -- so the same content leaves the
  // page emptier, and a deck meant to be read from the back of a room may
  // want it magnified. That is a judgement about the room, not a measurement,
  // so it is a setting: `export.beamerScale`, 1 by default.
  const magnified = pointsPerPixel(settings.width ?? 1280, settings.height ?? 720);
  const factor = magnified.factor * (Number(scale) > 0 ? Number(scale) : 1);
  const aspect = magnified.aspect;
  const lengths = { factor, emPx: deckFontPx };

  const pieces = splitTextForSlides(text, {
    cutAtHeading: settings.cutAtHeading,
    marker: settings.marker,
  });

  // The frontmatter opens the document, not the first frame: mystmd reads the
  // title, the bibliography and the numbering from it.
  const head = FRONTMATTER.exec(pieces[0] ?? "");
  if (head) pieces[0] = pieces[0].slice(head[0].length);

  const out = head ? [head[0], ""] : [];
  const slides = [];
  const vspaces = [];
  const dropped = new Set();
  let hidden = 0;
  let pauses = 0;
  let nudges = 0;

  for (const [key, label] of UNTRANSLATED) {
    const value = settings[key];
    if (value !== undefined && value !== null && value !== "" && value !== 0 && value !== false) dropped.add(label);
  }

  for (const piece of pieces) {
    const own = slideOverrides(piece);
    if (own.hidden === "true" || own.skip === "true") {
      hidden += 1;
      continue;
    }
    for (const [key, label] of UNTRANSLATED) if (own[key] !== undefined) dropped.add(label);

    const index = slides.length + 1;
    const body = [];
    let title = null;
    let seenContent = false;
    // Inside a fenced block nothing below is markup: a `%timeit` is an
    // IPython magic, a row of dashes is a separator someone drew, a `#` line
    // is a comment. The same blindness, in the cut rather than here, closed a
    // frame in the middle of a listing.
    let fence = null;

    for (const line of piece.split("\n")) {
      const fenceAt = FENCE.exec(line);
      if (fence) {
        if (fenceAt && fenceAt[1][0] === fence[0] && fenceAt[1].length >= fence.length) fence = null;
        body.push(line);
        seenContent = true;
        continue;
      }
      if (fenceAt) {
        fence = fenceAt[1];
        body.push(line);
        seenContent = true;
        continue;
      }
      if (CUT_HEAD.test(line)) continue; // the marker that opened this slide
      if (FRAGMENT.test(line)) {
        pauses += 1;
        body.push("", MARK.pause(pauses), "");
        continue;
      }
      const nudge = VSPACE_LINE.exec(line);
      if (nudge) {
        // Left behind unless asked for, and the reason is not a matter of
        // scale. A vertical nudge is written against *this* layout: a slide
        // is a flex column where margins do not collapse, so a paragraph's
        // bottom margin and the next block's top margin add up, and a
        // `-1em` is what cancels that addition. LaTeX never made it -- two
        // paragraphs there are a narrow \\parskip apart -- so the same nudge
        // lands on spacing that is already tight and takes a whole line out
        // of it. Carried faithfully, it acts twice.
        nudges += 1;
        if (!vspace) continue;
        const length = toLatexLength(`${nudge[1]}${nudge[2] ?? "px"}`, lengths);
        if (length) {
          vspaces.push(length);
          body.push("", MARK.vspace(vspaces.length), "");
        }
        continue;
      }
      // Every other comment is dropped here rather than left to mystmd, which
      // drops it too: what is read from them has already been read.
      if (COMMENT.test(line)) continue;

      const heading = !seenContent && HEADING.exec(line);
      if (heading) {
        // The heading that opens a slide is its title, wherever the cut came
        // from. It is kept as a paragraph rather than carried in the marker,
        // so that mystmd converts what is inside it -- maths in a title is
        // common, and we are not going to convert it ourselves.
        title = heading[2];
        seenContent = true;
        continue;
      }
      if (line.trim()) seenContent = true;
      body.push(line);
    }

    const content = body.join("\n").trim();
    if (!content && !title) continue;

    const font = own.fontSize ?? null;
    const fontPx = font === null ? null : toPx(font, deckFontPx);
    const align = String(own.verticalAlign ?? settings.verticalAlign ?? "top").toLowerCase();

    slides.push({
      index,
      hasTitle: title !== null,
      // Beamer's own letters: [t] aligns the content at the top, [c] centres
      // it in the frame, which is what verticalAlign says here.
      options: ["center", "centre", "middle"].includes(align) ? "c" : "t",
      fontPt: fontPx === null ? null : Number((fontPx * factor).toFixed(2)),
    });

    out.push(MARK.open(index), "");
    if (title !== null) out.push(title, "", MARK.titleEnd(index), "");
    if (content) out.push(content, "");
    out.push(MARK.close(index), "");
  }

  return {
    markdown: out.join("\n"),
    plan: { slides, vspaces, aspect, factor, deckFontPt: Number((deckFontPx * factor).toFixed(2)) },
    report: { slides: slides.length, pauses, hidden, nudges: vspace ? 0 : nudges, dropped: [...dropped] },
  };
}

/**
 * A list that carries on where the last one stopped, said in plain LaTeX.
 *
 * mystmd writes `\\begin{enumerate}[resume]` for a list an equation or a
 * paragraph interrupted, which is the enumitem package's way of saying
 * "carry on counting". Beamer reads that same optional argument as the
 * *label template*, so it printed the word `resume` in place of every number
 * -- and enumitem is no answer, since it does not sit well with Beamer's own
 * lists.
 *
 * The counter says it instead: the items of the chain are counted, and a
 * resumed list sets `enumi` to that count before its first item. It is
 * ordinary LaTeX, so the body stays as portable as the rest of it -- which
 * matters here, the body being written to be dropped into someone else's
 * document.
 *
 * Only the outer level is counted. A nested list resumed at depth two is not
 * something mystmd writes, and guessing at `enumii` on the strength of that
 * would be inventing a case to be wrong about.
 */
function resumeEnumerates(lines) {
  const out = [];
  const stack = [];
  let counted = 0;

  for (const line of lines) {
    const begins = /^(\s*)\\begin\{(enumerate|itemize|description)\}(?:\[([^\]]*)\])?\s*$/.exec(line);
    if (begins) {
      const [, indent, kind, options] = begins;
      stack.push(kind);
      if (kind === "enumerate" && stack.length === 1) {
        if (/\bresume\b/.test(options ?? "")) {
          out.push(`${indent}\\begin{enumerate}`, `${indent}\\setcounter{enumi}{${counted}}`);
          continue;
        }
        counted = 0;
      }
      // Any other option is the author's or mystmd's and is left alone.
      out.push(line);
      continue;
    }
    const ends = /^\s*\\end\{(enumerate|itemize|description)\}\s*$/.exec(line);
    if (ends) {
      stack.pop();
      out.push(line);
      continue;
    }
    if (/^\s*\\item\b/.test(line) && stack.length === 1 && stack[0] === "enumerate") counted += 1;
    out.push(line);
  }
  return out;
}

/**
 * A frame, assembled once its content is known.
 *
 * Once rather than as it goes, because two of the three decisions cannot be
 * taken at the opening line. A frame holding verbatim text -- which is what a
 * code block becomes -- has to be declared `fragile`, or LaTeX reads the
 * closing of the frame inside the verbatim and stops; and the type size is
 * meant for the body, so it comes after the title rather than over it, where
 * it would fight the theme for the heading.
 */
function frame(slide, content) {
  const body = content.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
  const fragile = /\\begin\{(?:verbatim|Verbatim|lstlisting|minted|alltt)\}/.test(body);
  const options = [fragile ? "fragile" : null, slide.options].filter(Boolean).join(",");
  const out = [`\\begin{frame}[${options}]`];
  if (slide.title !== null) out.push(`\\frametitle{${slide.title}}`);
  if (slide.fontPt) out.push(`\\fontsize{${slide.fontPt}}{${(slide.fontPt * 1.2).toFixed(2)}}\\selectfont`);
  out.push("", body, "\\end{frame}", "");
  return out;
}

/**
 * The LaTeX mystmd produced, with the markers turned into frames.
 *
 * Line by line, because that is how the markers were written: each sits alone
 * in a paragraph of its own, and a paragraph survives the conversion as a
 * line of its own -- checked against mystmd's own converter rather than
 * assumed. Anything outside the frames is kept where it is: a bibliography
 * printed at the end belongs to the document, not to a slide.
 */
export function beamerFromTex(tex, plan) {
  const lines = String(tex ?? "").split("\n");
  const out = [];
  const bySlide = new Map(plan.slides.map((s) => [s.index, s]));
  const problems = [];

  let open = null; // the slide being collected
  let content = [];
  let title = null; // the lines of the title, while they are being read

  for (const line of lines) {
    const token = line.trim();

    const starts = /^MYSTRALFRAME(\d+)OPEN$/.exec(token);
    if (starts) {
      if (open) problems.push(`frame ${open.index} was never closed`);
      open = bySlide.get(Number(starts[1])) ?? null;
      if (!open) problems.push(`frame ${starts[1]} is not in the plan`);
      else open = { ...open, title: null };
      content = [];
      title = open?.hasTitle ? [] : null;
      continue;
    }

    const ends = /^MYSTRALFRAME(\d+)TITLEEND$/.exec(token);
    if (ends) {
      if (open) open.title = (title ?? []).join(" ").replace(/\s+/g, " ").trim();
      title = null;
      continue;
    }

    const closes = /^MYSTRALFRAME(\d+)CLOSE$/.exec(token);
    if (closes) {
      if (open) out.push(...frame(open, content));
      open = null;
      content = [];
      title = null;
      continue;
    }

    const pause = /^MYSTRALPAUSE(\d+)$/.exec(token);
    if (pause) {
      (open ? content : out).push("\\pause");
      continue;
    }

    const vspace = /^MYSTRALVSPACE(\d+)$/.exec(token);
    if (vspace) {
      const length = plan.vspaces[Number(vspace[1]) - 1];
      if (length) (open ? content : out).push(`\\vspace*{${length}}`);
      else problems.push(`vertical space ${vspace[1]} is not in the plan`);
      continue;
    }

    if (title) {
      if (token) title.push(token);
      continue;
    }
    (open ? content : out).push(line);
  }
  if (open) problems.push(`frame ${open.index} was never closed`);

  // Only what belongs between the document's own markers. mystmd writes a
  // whole LaTeX document when it exports to a single file -- preamble,
  // \\begin{document} and all -- and a body meant to be \\input into another
  // document cannot carry a second preamble with it. A split export hands
  // over the part file instead, which has none, and this finds nothing to
  // cut. The preamble is not thrown away: the caller takes it for the wrapper
  // it writes beside the body.
  let text = out.join("\n");
  const opens = text.indexOf("\\begin{document}");
  if (opens !== -1) {
    const closes = text.lastIndexOf("\\end{document}");
    text = text.slice(opens + "\\begin{document}".length, closes === -1 ? undefined : closes);
  }
  // The title page goes with the wrapper rather than with the frames: a body
  // dropped into a larger document has no business making a title of its own.
  const titlePage = /\\maketitle/.test(text);
  text = text.replace(/^[ \t]*\\maketitle[ \t]*$/gm, "");

  const body = resumeEnumerates(text.split("\n"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "\n");
  const frames = (body.match(/\\begin\{frame\}/g) ?? []).length;
  // The check that says the mapping held: one frame per slide, and not one
  // marker left in the file. A marker that survived means a paragraph of ours
  // came out somewhere this pass did not look -- inside an environment, most
  // likely -- and the frame it belonged to would be wrong.
  if (frames !== plan.slides.length) problems.push(`${frames} frames for ${plan.slides.length} slides`);
  const left = body.match(new RegExp(ANY_MARK.source, "g"));
  if (left) problems.push(`${left.length} marker${left.length === 1 ? "" : "s"} left in the LaTeX (${left[0]})`);

  return { body, frames, problems, titlePage };
}

/**
 * The packages a beamer document must not be given.
 *
 * mystmd writes its preamble for a class of its own choosing -- an article,
 * usually a template's -- and some of what it loads there is a document
 * class's business. `arxiv` is a style that sets its own page geometry and
 * falls out with `geometry`, which beamer has already settled for itself;
 * `hyperref`, `xcolor` and `graphicx` are loaded by beamer, and loading one
 * of them again with options of its own is the classic option clash;
 * `enumitem` no longer has anything to do here, the resumed lists being
 * written with the counter above.
 *
 * Named one by one rather than filtered by a rule, because the rule would be
 * "what a document class decides", and a list that can be read is worth more
 * than a rule that cannot.
 */
const CLASS_BUSINESS = ["arxiv", "geometry", "fullpage", "a4wide", "fancyhdr", "titlesec", "hyperref", "xcolor", "color", "graphicx", "enumitem"];

/**
 * A redefinition made safe, by providing what it redefines.
 *
 * The template's own packages are gone, and the lines that configured them
 * stayed: `\\renewcommand{\\headeright}{}` and its neighbours come from
 * `arxiv.sty`, and without it LaTeX stops at "Command \\headeright
 * undefined". Which of them belongs to which package is not ours to know, so
 * LaTeX is left to decide: a `\\providecommand` of the same name goes first.
 * Defined already, it does nothing and the author's redefinition stands;
 * undefined, it is created empty and the redefinition succeeds with nothing
 * to show -- which is exactly what a setting for an absent package should
 * amount to.
 */
function safeRenew(line) {
  const renew = /^(\s*)\\renewcommand\s*\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*(\[\d+\])?/.exec(line);
  if (!renew) return line;
  const [, indent, braced, bare, args] = renew;
  const name = braced ?? bare;
  return `${indent}\\providecommand{\\${name}}${args ?? ""}{}\n${line}`;
}

/** The preamble mystmd wrote, less what belongs to the class, and what was dropped. */
export function beamerPreamble(preamble) {
  const dropped = [];
  const lines = String(preamble ?? "")
    .split("\n")
    .filter((line) => {
      const use = /^\s*\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}/.exec(line);
      if (use) {
        const names = use[1].split(",").map((n) => n.trim());
        const clash = names.filter((n) => CLASS_BUSINESS.includes(n));
        if (clash.length === names.length) {
          dropped.push(...clash);
          return false;
        }
        return true;
      }
      // Page furniture of an article, which beamer draws its own way.
      if (/^\s*\\(?:geometry|pagestyle|pagenumbering)\b/.test(line)) {
        dropped.push(line.trim().replace(/^\\/, "").replace(/\{.*$/, ""));
        return false;
      }
      return true;
    })
    .map(safeRenew);
  return { preamble: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), dropped: [...new Set(dropped)] };
}

/** The class sizes beamer knows; anything else is rounded to one of them. */
const BEAMER_SIZES = [8, 9, 10, 11, 12, 14, 17, 20];

/** A standalone file around the body, for checking that it compiles. */
export function beamerStandalone(bodyInput, plan, { preamble = "", theme = "", titlePage = false } = {}) {
  // The deck's own type size, carried by the class rather than written over
  // every frame: a body meant for another document must not impose a size on
  // it, and the wrapper is where this deck's own choice belongs. Beamer takes
  // only a few sizes, so it is the nearest of them.
  const wanted = plan.deckFontPt || 11;
  const size = BEAMER_SIZES.reduce((best, s) => (Math.abs(s - wanted) < Math.abs(best - wanted) ? s : best), BEAMER_SIZES[0]);
  return [
    `\\documentclass[aspectratio=${plan.aspect},${size}pt]{beamer}`,
    theme ? `\\usetheme{${theme}}` : "\\usetheme{default}",
    "\\setbeamertemplate{navigation symbols}{}",
    preamble.trim(),
    "",
    "\\begin{document}",
    "",
    titlePage ? "\\maketitle\n" : "",
    `\\input{${bodyInput}}`,
    "",
    "\\end{document}",
    "",
  ].join("\n");
}

import { shortCaptionOf } from "../shortCaption.js";

/**
 * Cosmetic tidying of a `.tex` produced by mystmd.
 *
 * Changes nothing LaTeX reads. mystmd closes an environment and starts the
 * next thing on the same line -- `\end{theorem}\begin{definition}`, or
 * `\end{definition}et des références` -- which compiles perfectly and is
 * miserable to read, to diff and to debug. Since the whole point of exporting
 * to LaTeX rather than straight to PDF is that someone opens the file, that is
 * worth a pass of its own.
 */

/**
 * Regions whose content is typeset verbatim.
 *
 * Shared with `texAdmonitions.js`: what is inside one is text on a page, not
 * LaTeX. A `\begin{framed}` shown in a code block is an example of an
 * environment, not an environment, and counting it would shift every pairing
 * that follows.
 */
export const VERBATIM = /\\begin\{(verbatim|lstlisting|minted|Verbatim|alltt)\*?\}[\s\S]*?\\end\{\1\*?\}/g;

/** `\end{env}` followed immediately by something that is not whitespace. */
const GLUED_END = /(\\end\{[^}]+\})(?=\S)/g;

/**
 * Put a blank line after an `\end{…}` that something follows immediately.
 *
 * Verbatim regions are set aside first: inside one, a newline is content, and
 * adding it would change the page rather than the file.
 *
 * The preamble is set aside too, and that one was learned the hard way. This
 * pass tidies the *body*: a blank line there ends a paragraph, which is what
 * is wanted between two environments. In a preamble the same blank line lands
 * inside a macro definition, where it is a `\par` in the macro's own body --
 * `\newcommand{\mystgridendcell}{\end{minipage}` followed by an empty line
 * meant every grid cell ended with a paragraph break, and a row of boxes came
 * out as a column of them. A pass that reformats the body has no business
 * before `\begin{document}`.
 */
export function separateEnvironments(tex) {
  const text = String(tex ?? "");
  const at = text.indexOf("\\begin{document}");
  // No `\begin{document}` at all: a body fragment of a multi-file export, which
  // is all body.
  const head = at === -1 ? "" : text.slice(0, at);
  const body = at === -1 ? text : text.slice(at);

  const kept = [];
  // Replace each verbatim region by a placeholder that cannot occur in LaTeX,
  // tidy what is left, then put them back.
  const masked = body.replace(VERBATIM, (match) => {
    kept.push(match);
    return `\u0000VERBATIM${kept.length - 1}\u0000`;
  });
  const tidied = masked.replace(GLUED_END, "$1\n\n");
  return head + tidied.replace(/\u0000VERBATIM(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

/**
 * A single call of the form `obj.show('key')`, and nothing else.
 *
 * The object may be dotted (`lab.quizzes.show(...)`); the key is a quoted
 * string holding no newline. Anything more -- an argument, a second
 * statement, an assignment of the result -- is a code block an author wrote
 * and means to print.
 */
const SHOW_CALL =
  /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.show\(\s*(['"])(?:(?!\1)[^\\\n]|\\.)*\1\s*\)$/;

/**
 * Any environment holding exactly one line, with what surrounds it.
 *
 * Not a list of the environments code is set in: which one is used is the
 * template's decision, and `plain_latex` writes
 * `\begin{lstlisting}[language=python]` where another writes `verbatim`.
 * Naming them meant the filter below silently matched nothing for the
 * template most people export with. What identifies a quiz is its content,
 * so the environment is read and not chosen.
 *
 * The arguments an environment may carry -- `[language=python]`, `{python}` --
 * are part of its opening line and have to be stepped over to reach the one
 * line of content.
 */
const ONE_LINE_ENVIRONMENT =
  /(\n*)\\begin\{([A-Za-z@]+\*?)\}(?:\[[^\]\n]*\]|\{[^}\n]*\})*[ \t]*\n([^\n]*)\n[ \t]*\\end\{\2\}(\n*)/g;

/**
 * Drop the listings a `{quiz}` leaves in the LaTeX.
 *
 * `{quiz}` becomes an executable code cell, which is what the site needs: a
 * reader with a kernel gets the real quiz. The LaTeX writer sees the same node
 * and prints its source, so a PDF came out with `quz.show('quiz7')` set in
 * verbatim where a quiz was meant -- the one line of the document the author
 * never wrote and never wanted to read.
 *
 * It is removed here rather than suppressed upstream because no `visibility`
 * in mystmd is conditional on the output format: hiding the cell for LaTeX
 * would hide it for the site as well, which is the one place it matters.
 *
 * The match is deliberately narrow -- one statement, one call, nothing around
 * it. A code block an author wrote to *show* how a quiz is displayed has the
 * same shape, and would go too; that is the cost of reading the output rather
 * than carrying a marker through a writer that has no room for one. What is
 * *not* narrow is the environment: any one whose whole content is that call is
 * taken, because the template chooses it.
 *
 * @returns {{text: string, removed: number}}
 */
export function stripQuizListings(tex) {
  let removed = 0;
  const text = String(tex ?? "").replace(ONE_LINE_ENVIRONMENT, (match, before, _env, body, after) => {
    if (!SHOW_CALL.test(body.trim())) return match;
    removed += 1;
    // What stood around the block is kept as one paragraph break, so the text
    // before and after does not run together.
    return before && after ? "\n\n" : before || after;
  });
  return { text, removed };
}

/** The opening of a caption mystmd wrote: `\caption[]{` or `\caption*[]{`. */
const EMPTY_SHORT_CAPTION = /\\caption(\*?)\[\]\{/g;

/** `]` would close the optional argument early; braces around it do not. */
const asOptional = (s) => (s.includes("]") ? `{${s}}` : s);

/**
 * The short caption the author declared, as the export plugin left it.
 *
 * `% shortcaption: …` written in a figure or a table is carried into the
 * `.tex` by `float-lists.mjs` as a LaTeX comment at the head of the caption,
 * its text in base64. The encoding is what makes it safe: base64 holds no
 * brace, bracket or percent sign, so nothing the author writes can break the
 * argument it is about to become, and until this pass runs -- or if it never
 * runs, because the post-processing is off or mystmd was called directly --
 * it is a comment and LaTeX ignores it.
 */
const DECLARED_SHORT = /^%MYSTRALSHORT:([A-Za-z0-9+/=]+)[ \t]*\r?\n/;

const fromBase64 = (b) => {
  const binary = atob(b);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

/**
 * The declared text as LaTeX.
 *
 * It came from a MyST comment, which nothing parses: it is plain text, and
 * every character LaTeX reads as an instruction is escaped so that it is
 * printed instead. An author who wants italics or math in a short caption
 * cannot have them this way, which is the price of a short caption that
 * cannot break the build -- and it keeps the printed list identical to what
 * the editor shows beside it.
 */
const escapeTex = (s) =>
  String(s)
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");

/** What `myst-to-tex` writes for a thematic break: a centred rule, between two
 *  big skips. The rule's measurements are read rather than assumed, so a
 *  change of mind upstream about 13cm or 0.4pt does not silently stop this. */
const TEX_RULE = /\\centerline\{\\rule\{[^{}]*\}\{[^{}]*\}\}/g;

/**
 * Take the slide cuts and fragment markers out of the `.tex`.
 *
 * mystmd reads `---` and `----` as ordinary thematic breaks, so a deck
 * exported to LaTeX came out with a line across the page at every cut. They
 * cannot be recognised here -- every break writes the same three lines,
 * whether the author wrote `----` or `***` -- so `thematicBreaksIn` reads them
 * from the source instead and this pass pairs the two lists in order,
 * removing the breaks that list marks as deck markers and leaving the rules
 * the author asked for.
 *
 * Pairing in order is only sound while the two lists have the same length. A
 * document that puts a break somewhere this scan does not look -- an indented
 * code block, which no scan here detects -- would shift the pairing and take
 * out the wrong rule, which is worse than leaving them all in. So a mismatch
 * changes nothing and says why.
 *
 * @param {string} tex
 * @param {{ deck: boolean }[]} breaks  the source's breaks, in reading order
 * @returns {{text: string, removed: number, ok: boolean, reason?: string}}
 */
export function stripSlideBreaks(tex, breaks) {
  const text = String(tex ?? "");
  const list = Array.isArray(breaks) ? breaks : [];
  const hits = [...text.matchAll(TEX_RULE)];
  if (!hits.length || !list.some((b) => b.deck)) return { text, removed: 0, ok: true };
  if (hits.length !== list.length) {
    return {
      text,
      removed: 0,
      ok: false,
      reason: `the source has ${list.length} thematic break(s) and the .tex ${hits.length}, so the slide cuts could not be told from the rules`,
    };
  }

  // Built back to front, so an index into the text stays valid.
  let out = text;
  let removed = 0;
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    if (!list[i].deck) continue;
    const hit = hits[i];
    let from = hit.index;
    let to = hit.index + hit[0].length;
    // The two `\bigskip`s belong to the break and go with it; so does the
    // blank line it closed on, or the paragraphs around it would run together
    // into one.
    const before = /\n?\\bigskip[ \t]*\n[ \t]*$/.exec(out.slice(0, from));
    if (before) from -= before[0].length;
    const after = /^[ \t]*\n\\bigskip[ \t]*(\n[ \t]*)?/.exec(out.slice(to));
    if (after) to += after[0].length;
    out = out.slice(0, from) + out.slice(to);
    removed += 1;
  }
  return { text: out, removed, ok: true };
}

/**
 * Give a figure back the caption its list of figures should show.
 *
 * `myst-to-tex` writes every caption as `\caption[]{the real caption}`. The
 * bracketed argument is LaTeX's *short* caption -- what goes into
 * `\listoffigures` and `\listoftables` -- and mystmd writes it empty, so the
 * lists come out as a column of numbers with nothing beside them. Nothing
 * else notices: the caption under the figure is the brace argument and is
 * printed in full either way, which is why the loss only shows up the day a
 * document asks for the list.
 *
 * Dropping the empty brackets makes LaTeX fall back on the real caption, its
 * own default, and that is what happens by default here: it is the only
 * choice that cannot be wrong. `export.shortCaptions` asks for a shortened
 * form instead, built by `shortCaptionOf`, which declines whenever it has no
 * safe place to cut -- the caption is then printed in full, as before.
 *
 * Verbatim regions are masked first, for the reason given above: a
 * `\caption[]{…}` shown inside a code block is an example, not a caption.
 */
export function restoreShortCaptions(tex, { rule = false } = {}) {
  const text = String(tex ?? "");
  const kept = [];
  const masked = text.replace(VERBATIM, (match) => {
    kept.push(match);
    return `\u0000VERBATIM${kept.length - 1}\u0000`;
  });

  let out = "";
  let from = 0;
  let fixed = 0;
  let shortened = 0;
  let declared = 0;

  EMPTY_SHORT_CAPTION.lastIndex = 0;
  let m;
  while ((m = EMPTY_SHORT_CAPTION.exec(masked))) {
    // The argument is brace-balanced, so it is walked rather than matched:
    // a caption holding `\textit{…}` has braces of its own and no regular
    // expression closes on the right one.
    let depth = 1;
    let i = EMPTY_SHORT_CAPTION.lastIndex;
    for (; i < masked.length && depth > 0; i++) {
      const c = masked[i];
      if (c === "\\") i += 1;
      else if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
    }
    if (depth !== 0) break; // unbalanced: leave the rest of the file alone

    let body = masked.slice(EMPTY_SHORT_CAPTION.lastIndex, i - 1);

    // What the author declared wins over anything computed here, and is the
    // only thing that gets a short caption on a `\caption*`: the marker is
    // removed in every case, since a comment left inside the braces would
    // comment out the one that closes them.
    const declaredMatch = DECLARED_SHORT.exec(body);
    let short = null;
    if (declaredMatch) {
      body = body.slice(declaredMatch[0].length);
      try {
        short = escapeTex(fromBase64(declaredMatch[1]));
        declared += 1;
      } catch {
        short = null;
      }
    } else if (!m[1]) {
      // Only a real caption takes a computed one: `\caption*` is unnumbered
      // and never appears in a list, and the export uses it for furniture of
      // its own -- the attribution line of a quotation, among others.
      short = shortCaptionOf(body, rule);
      if (short) shortened += 1;
    }
    fixed += 1;

    out += masked.slice(from, m.index);
    out += `\\caption${m[1]}${short ? `[${asOptional(short)}]` : ""}{${body}}`;
    from = i;
    EMPTY_SHORT_CAPTION.lastIndex = i;
  }
  out += masked.slice(from);

  return { text: out.replace(/\u0000VERBATIM(\d+)\u0000/g, (_, i) => kept[Number(i)]), fixed, shortened, declared };
}

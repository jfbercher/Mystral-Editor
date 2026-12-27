/**
 * The ten LaTeX size commands, as roles and as directives mystmd understands.
 *
 * The editor renders `` {small}`…` `` and `:::{small}` itself; this is what
 * makes them survive a build. Without it mystmd meets a role it does not know,
 * says so, and the words go with it -- the same trap the proof family and the
 * exercises fell into, and the reason both have a plugin of their own here.
 *
 * ── What each build gets ──────────────────────────────────────────────────
 *
 *   LaTeX   {\small …} inline, \begingroup\small … \par\endgroup around blocks
 *   site    <span class="myst-size-small"> / <div class="myst-size-small">
 *   Word    the text, plain
 *
 * The name travels rather than a number, which is the point: LaTeX's own
 * sizes are the document class's, so a deck set in 11pt and an article in
 * 10pt each get the `\small` they should have. The site reads the class from
 * `mystral-site.css`, installed beside this file, whose ratios are LaTeX's at
 * 10pt so that a page looks like the preview.
 *
 * Word is the trade `marks.mjs` sets out at length and this follows: its
 * writer drops a node it has no handler for *together with its children*, and
 * it has none for `span` or `div`. So in a file build the text is wrapped in
 * nothing at all and the two `raw` nodes, which have no children, are dropped
 * harmlessly -- the size is lost there, the words are not.
 *
 * ── The block form and `\par` ─────────────────────────────────────────────
 *
 * `{\small …}` is right inline and wrong around paragraphs: a paragraph takes
 * its line spacing from the size in force when it *ends*, so a group closed
 * before the final `\par` sets the text small and leaves the leading of the
 * body size. `\begingroup\small … \par\endgroup` is the form that does not
 * have that flaw, and is what the directive writes.
 */

/** LaTeX's ten, from smallest to largest. Case matters: `Large` is not `large`. */
const NAMES = ["tiny", "scriptsize", "footnotesize", "small", "normalsize", "large", "Large", "LARGE", "huge", "Huge"];

/**
 * Is this a build meant to end in a file rather than on a site?
 *
 * The editor sets this for its own `.tex`, `.pdf` and `.docx` exports, as the
 * other plugins here do; a site build sets nothing.
 */
const staticExport = () => process.env.MYSTRAL_STATIC === "1";

const raw = (tex) => ({ type: "raw", lang: "tex", tex });

/** Inline: a LaTeX group in a file, a span on a site. */
const inlineSized = (name, children) =>
  staticExport() ? [raw(`{\\${name} `), ...children, raw("}")] : [{ type: "span", class: `myst-size-${name}`, children }];

/** Blocks: a LaTeX group closed after `\par`, a div on a site. */
const blockSized = (name, children) =>
  staticExport() ? [raw(`\\begingroup\\${name}\n`), ...children, raw("\n\\par\\endgroup")] : [{ type: "div", class: `myst-size-${name}`, children }];

const roles = NAMES.map((name) => ({
  name,
  doc: `Text set in LaTeX's \\${name} size.`,
  body: { type: "myst", required: true, doc: "The text to size; markup inside it is parsed." },
  run(data) {
    return inlineSized(name, data.body ?? []);
  },
}));

const directives = NAMES.map((name) => ({
  name,
  doc: `Blocks set in LaTeX's \\${name} size.`,
  body: { type: "myst", required: true, doc: "The blocks to size." },
  run(data) {
    return blockSized(name, data.body ?? []);
  },
}));

const plugin = {
  name: "Mystral Editor — LaTeX text sizes",
  roles,
  directives,
};

export default plugin;

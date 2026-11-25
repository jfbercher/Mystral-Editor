import markdownIt from "markdown-it";

/**
 * The sizes a figure asks for, written where they take effect.
 *
 * `:width:` and `:height:` on an image or a figure are turned by
 * markdown-it-docutils into HTML attributes -- `<img width="50%" height="10%">`.
 * That is where they stop working, for two reasons at once.
 *
 * An attribute is a presentational hint, which loses to any rule in a
 * stylesheet. The preview sets `img { max-width: 100%; height: auto }`, which
 * is the right default for an image dropped into a document and the end of
 * both options: measured in a browser, a 400x200 image asked for height="100"
 * came out 400x200, and width="150%" was capped at the width of its figure.
 * `height: auto` wins over the attribute outright, so a height set in pixels
 * did nothing either -- it was not a question of percentages.
 *
 * And a percentage is not a valid attribute value in HTML at all: the width
 * and height attributes take a number of pixels. Browsers still honour one,
 * but it is written on sufferance.
 *
 * So the sizes move into the element's own `style`, which outranks the
 * stylesheet and takes any CSS length. A bare number keeps its attribute as
 * well, which is valid and lets the browser reserve the right box before the
 * image arrives; a value carrying a unit loses the attribute it should never
 * have had.
 *
 * `max-width: none` goes with an explicit width, on the ground that an author
 * who writes a width means it -- `:width: 150%` had no effect whatsoever
 * before, which is harder to explain than an image wider than its column.
 *
 * A percentage height still means what CSS says it means, a share of the
 * containing block's height, and resolves only when that height is definite.
 * In the preview pane it is; in an export it may not be, where the image will
 * simply take its natural height.
 */

/** A CSS length, or a bare number, which the attribute would have read as pixels. */
const LENGTH = /^-?\d+(?:\.\d+)?(?:%|px|em|rem|ex|ch|vw|vh|vmin|vmax|cm|mm|in|pt|pc)?$/;

const bare = (value) => /^-?\d+(?:\.\d+)?$/.test(value);

/** Drop an attribute: a Token keeps them in an array and offers no removal. */
function attrDrop(token, name) {
  if (token.attrs) token.attrs = token.attrs.filter(([key]) => key !== name);
}

/** Add declarations in front of whatever style the element already carries. */
function styleAdd(token, declarations) {
  if (!declarations.length) return;
  const existing = String(token.attrGet("style") ?? "").trim();
  token.attrSet("style", [...declarations, existing].filter(Boolean).join(";").replace(/;;+/g, ";"));
}

/** Move one element's width and height into its style. */
function sizeOne(token) {
  const declarations = [];
  for (const name of ["width", "height"]) {
    const value = String(token.attrGet(name) ?? "").trim();
    if (!value || !LENGTH.test(value)) continue;
    declarations.push(`${name}:${bare(value) ? value + "px" : value}`);
    // A bare number is a valid attribute and worth keeping -- it is what lets
    // the browser lay the page out before the image has loaded. Anything with
    // a unit is not, and only invited the hint to fight the stylesheet.
    if (!bare(value)) attrDrop(token, name);
    if (name === "width") declarations.push("max-width:none");
  }
  styleAdd(token, declarations);
}

/** @param {markdownIt} md */
export default function markdownImageSize(md) {
  md.core.ruler.push("image_size", (state) => {
    for (const token of state.tokens) {
      if (token.tag === "img" || token.tag === "figure") sizeOne(token);
      for (const child of token.children ?? []) if (child.tag === "img") sizeOne(child);
    }
  });
}

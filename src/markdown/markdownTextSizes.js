import { Directive, Role } from "markdown-it-docutils";
import { config } from "../config.js";

/**
 * The LaTeX size commands, as roles and as directives.
 *
 * `{\small …}` is one of the few things in LaTeX that everybody remembers, and
 * a document that says "this line is an aside, set it smaller" has no other
 * way of saying so here: MyST sizes a figure, a caption and a slide, and
 * nothing in between. So the ten names are taken as they are --
 * `` {small}`…` `` inline, `:::{small}` around blocks -- rather than invented
 * afresh, because an author who writes them already knows what they do.
 *
 * The names are case-sensitive, which is the whole point of `Large` beside
 * `large`: markdown-it-docutils matches a role name against its table without
 * folding case, and mystmd does the same, so the LaTeX spellings survive.
 *
 * ── The size itself ───────────────────────────────────────────────────────
 *
 * Written as an inline `font-size` in em, so it compounds the way LaTeX's
 * does: a `{small}` inside a `{Large}` is small relative to what encloses it,
 * and a slide, whose type size is its own, carries these along with it. A
 * class per name would have needed ten rules and a custom property each to
 * stay configurable; this needs neither, and `myst-size` plus `data-size` are
 * there for a stylesheet that wants to say something more.
 *
 * ── What a reader of the export sees ──────────────────────────────────────
 *
 * The ratios below are LaTeX's own at 10pt, and `config.json` may replace
 * them -- but only for the preview and the deck. A LaTeX export writes the
 * *name*, `{\Large …}`, so the document class decides there, as it should; a
 * site reads the class from the plugin's stylesheet. The number is therefore
 * what this editor shows, not a promise about every medium, which is also why
 * it is safe to adjust.
 */
export const TEXT_SIZE_RATIOS = {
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
};

/** The names, in the order they grow -- for the completion and the docs. */
export const TEXT_SIZE_NAMES = Object.keys(TEXT_SIZE_RATIOS);

/**
 * The ratios in force, `config.json` having the last word.
 *
 * Read at render time rather than at load: the configuration is read
 * asynchronously at start-up, and a table frozen at import would hold the
 * defaults for the life of the session.
 */
export function textSizeRatios() {
  const declared = config?.textSizes;
  if (!declared || typeof declared !== "object") return TEXT_SIZE_RATIOS;
  const out = { ...TEXT_SIZE_RATIOS };
  for (const [name, value] of Object.entries(declared)) {
    const ratio = Number(value);
    if (name in out && Number.isFinite(ratio) && ratio > 0) out[name] = ratio;
  }
  return out;
}

/** `font-size: 1.44em`, or nothing at all for a size that means "as it is". */
function sizeStyle(name) {
  const ratio = textSizeRatios()[name];
  return ratio === 1 ? "" : `font-size: ${ratio}em`;
}

/** The attributes every sized element carries, inline or block. */
function dressSize(token, name) {
  token.attrSet("class", "myst-size");
  token.attrSet("data-size", name);
  const style = sizeStyle(name);
  if (style) token.attrSet("style", style);
}

/**
 * `` {small}`a few words` ``.
 *
 * The content is parsed as inline markdown rather than taken as text: a size
 * is a wrapper, and what it wraps may hold emphasis, a reference or maths --
 * which is what `{sc}` and `{u}` learned before it.
 */
const sizeRole = (name) =>
  class extends Role {
    run({ content }) {
      const open = new this.state.Token("span_open", "span", 1);
      dressSize(open, name);
      const children = [];
      this.state.md.inline.parse(content, this.state.md, {}, children);
      return [open, ...children, new this.state.Token("span_close", "span", -1)];
    }
  };

/**
 * `:::{small}` around whole blocks.
 *
 * LaTeX's commands are declarations -- they govern until the group ends --
 * and that is how they are mostly used: a whole paragraph, a whole list, a
 * whole table set smaller. The role could not do that, an inline element
 * being unable to hold a paragraph, so the same names exist as directives.
 */
const sizeDirective = (name) =>
  class extends Directive {
    required_arguments = 0;
    optional_arguments = 0;
    has_content = true;

    run(data) {
      const open = this.createToken("div_open", "div", 1, { map: data.map, block: true });
      dressSize(open, name);
      return [open, ...this.nestedParse(data.body, data.bodyMap[0]), this.createToken("div_close", "div", -1, { block: true })];
    }
  };

const byName = (make) => Object.fromEntries(TEXT_SIZE_NAMES.map((name) => [name, make(name)]));

export const textSizeRoles = byName(sizeRole);
export const textSizeDirectives = byName(sizeDirective);

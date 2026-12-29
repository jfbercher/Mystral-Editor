import MarkdownIt from "markdown-it";
import { Directive, directivePlugin, Role, rolePlugin, rolesDefault } from "markdown-it-docutils";
import { escapeRE } from "markdown-it/lib/common/utils";
import { Cite } from "../markdown/bibliography";
import { EvalRole } from "../markdown/markdownPyodide";
import { IndexRole } from "./markdownIndex.js"
import { textSizeRoles } from "./markdownTextSizes.js";

/**
 * @typedef {{
 *  target: string | RegExp,
 *  transform: (input: string) => string | Promise<string>
 * }} Transform
 *
 * A transformation which will be applied to the output of `markdown-it`.
 * `transform` will be applied to all matches of `target`.
 */

/**
 * Transform results, keyed by the matched input.
 *
 * This is also how async transforms deliver their output: they resolve into the cache, which
 * notifies its listeners, and each mode then re-renders and reads the finished HTML back out.
 * Delivery is therefore identical in Preview and Inline, and nothing depends on the markup a
 * transform produced still being in the document by the time its promise settles.
 */
export class TransformCache extends Map {
  #pending = new Map();
  #listeners = new Set();
  /** Bumped on clear() so in-flight promises cannot write or notify after invalidation. */
  #generation = 0;

  /** @param {(input: string) => void} listener - run with each settled input. @returns {() => void} unsubscribe */
  onChange(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  clear() {
    this.#generation++;
    this.#pending.clear();
    super.clear();
  }

  /** Store `promise`'s result under `input`; repeated inputs share the one in-flight promise. */
  resolve(input, promise, target) {
    if (this.#pending.has(input)) return;
    const generation = this.#generation;
    this.#pending.set(input, promise);

    promise
      .then((result) => {
        if (generation !== this.#generation) return;
        this.set(input, result);
      })
      .catch((err) => {
        console.error("Error in custom transform:", target, "Caused by input:", input, "Error:", err);
        if (generation !== this.#generation) return;
        // Cache the raw input so a failed transform isn't retried on every render.
        this.set(input, input);
      })
      .finally(() => {
        if (this.#pending.get(input) === promise) this.#pending.delete(input);
        if (generation !== this.#generation) return;
        this.#listeners.forEach((listener) => listener(input));
      });
  }
}

/**
 * Adds caching and async support to a transformation.
 *
 * @param {TransformCache} cache
 * @returns {(t: Transform) => Transform}
 */
const overloadTransform =
  (cache) =>
  ({ transform: originalTransform, target, ...rest }) => ({
    target,
    transform: (input, ...params) => {
      // `has`, not truthiness: a transform that legitimately resolves to "" would otherwise be
      // retried on every render, and since resolving now triggers a render, that would not settle.
      if (cache.has(input)) return cache.get(input);

      const result = originalTransform(input, ...params);
      if (typeof result?.then != "function") return result;

      // Async: leave the raw input in place for now. Resolving notifies the cache's listeners,
      // and the re-render that follows picks up the finished HTML from the cache above.
      cache.resolve(input, result, target);
      return input;
    },
    ...rest,
  });

/**
 * @param {string} txt
 * @param {Transform} transform
 */
const applyTransform = (txt, { transform, target }) => txt.replaceAll(target, transform);

/**
 * Unwraps any `<a>` tags a transform's output may contain, keeping their inner content.
 * Used to stop a transform (e.g. issue links) from nesting a link inside a `[]()` link's
 * label, while still letting transforms that just substitute plain text (e.g. `|date|`) work.
 *
 * Attributes are matched quote-aware rather than as `[^>]*`, so that a `>` inside an attribute
 * value does not cut the match short and leave the rest of the tag behind as text.
 *
 * @param {string} html
 */
const stripAnchors = (html) => html.replace(/<a(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>([\s\S]*?)<\/a>/gi, "$1");

/**
 * @param {Transform[]} transforms
 * @returns {function(MarkdownIt): void}
 */
const markdownReplacer = (transforms, cache) => (markdownIt) => {
  const mappedTransforms = transforms.map((t) => ({
    ...overloadTransform(cache)(t),
    /** A regular expression for a transform that only matches at the beggining of a string, useful for parsing */
    beginTarget: new RegExp(`^(?:${t.target instanceof RegExp ? t.target.source : escapeRE(t.target)})`, t.target.flags ?? "g"),
  }));

  // `env` is per-render, so it can flag whether the token being rendered sits inside a `[]()`
  // link - Markdown links cannot nest, so a boolean is enough.
  const trackLink = (rule, insideLink) => {
    const defaultRule = markdownIt.renderer.rules[rule];
    markdownIt.renderer.rules[rule] = (tokens, idx, options, env, self) => {
      env.insideLink = insideLink;
      return (defaultRule ?? self.renderToken.bind(self))(tokens, idx, options, env, self);
    };
  };
  trackLink("link_open", true);
  trackLink("link_close", false);

  const defaultTextRule = markdownIt.renderer.rules.text;
  markdownIt.renderer.rules.text = (tokens, idx, options, env, ...rest) => {
    const transformed = mappedTransforms.reduce(applyTransform, defaultTextRule(tokens, idx, options, env, ...rest));
    // Transforms which produce a link would otherwise nest one inside the link's label.
    return env.insideLink ? stripAnchors(transformed) : transformed;
  };

  // This ruler entry ensures that no preexisting inline Markdown rules will be applied to any text that matches a transform.
  // The `text` rule above will handle it instead.
  markdownIt.inline.ruler.before("text", "transforms", (state, silent) => {
    const src = state.src.slice(state.pos, state.posMax);
    for (const transform of mappedTransforms) {
      /** Check if the current source fragment starts with a transform */
      const match = transform.beginTarget.exec(src);
      if (!match) continue;
      state.pos += match[0].length;
      if (silent) return true;

      const token = state.push("text", "", 0);
      token.content = src.slice(0, match[0].length);
      return true;
    }
    return false;
  });
};

/***************************** CUSTOM ROLES *****************************/

/**
 * @typedef {{
 *  target: string,
 *  transform: (input: string) => string | Promise<string>
 * }} RoleTransform
 *
 * A transformation which will be applied to the content of a MyST role specified as `target`
 */

/**
 * Three inline roles markdown-it-docutils does not ship: small caps, underline
 * and struck-out text. Written in the shape its own `sub` and `sup` use -- an
 * opening token, a text token, a closing one -- so the default renderer prints
 * them and nothing has to be escaped by hand.
 *
 * The content is not parsed as Markdown, exactly as `sub` and `sup` do not parse
 * theirs: `{u}` is for a run of text, not for a nested construction.
 */
const wrappingRoleOld = (tag, className) =>
  class extends Role {
    run({ content }) {
      const open = new this.state.Token(`${tag}_open`, tag, 1);
      if (className) open.attrSet("class", className);
      const text = new this.state.Token("text", "", 0);
      text.content = content; //state.md.inline.parse
      const close = new this.state.Token(`${tag}_close`, tag, -1);
      return [open, text, close];
    }
  };

const wrappingRole = (tag, className) =>
  class extends Role {
    run({ content }) {
      const open = new this.state.Token(`${tag}_open`, tag, 1);

      if (className) open.attrSet("class", className);

      const children = [];
      this.state.md.inline.parse(content, this.state.md, {}, children);

      const close = new this.state.Token(`${tag}_close`, tag, -1);

      return [open, ...children, close];
    }
  };

/** Small caps have no element of their own: a class, styled in preview.css. */
const SmallCaps = wrappingRole("span", "smallcaps");
const Underline = wrappingRole("u");
const Deleted = wrappingRole("del");

const CUSTOM_ROLE_RULE = "custom_role";

/**
 * @param {RoleTransform}
 * @returns {{ name: string, role: Role }}
 */
const toDocutilsRole = ({ target, transform }) => {
  const DocutilsRole = class extends Role {
    run({ content }) {
      const token = new this.state.Token(CUSTOM_ROLE_RULE, "span", 1);
      token.content = transform(content);
      return [token];
    }
  };

  return { name: target, role: DocutilsRole };
};

/**
 *  @param { Transform[] } transforms
 *  @returns {function(MarkdownIt): void}
 */
const useCustomRoles = (transforms, cache) => (markdownIt) => {
  let customRoles = transforms
    .map(overloadTransform(cache))
    .map(toDocutilsRole)
    .reduce((roles, { name, role }) => {
      roles[name] = role;
      return roles;
    }, {});
  customRoles = { ...customRoles, ...{ cite: Cite, eval: EvalRole, sc: SmallCaps, u: Underline, del: Deleted, index: IndexRole } };
  // The ten LaTeX size commands, `` {small}`…` `` to `` {Huge}`…` ``. Added
  // last of the editor's own, and before the aliases below, so that a document
  // or an integrator that defines a role of the same name still wins.
  customRoles = { ...textSizeRoles, ...customRoles };
  // The proof family's own reference role, under both of mystmd's spellings.
  // It is an alias of {numref} there -- only the kind "ref" substitutes the
  // target's title, every other kind goes through the numbered template -- so
  // the same class answers for all three, and markdownMath resolves them alike.
  customRoles = { ...customRoles, "prf:ref": rolesDefault.numref, "proof:ref": rolesDefault.numref };

  // Usually a markdownIt renderer rule would escape all html code. Here we create a rule
  // which explicitly does nothing so that all html returned by transforms is rendered.
  markdownIt.renderer.rules[CUSTOM_ROLE_RULE] = (tokens, idx, options, env, self) =>
    `<span ${self.renderAttrs(tokens[idx])}>${tokens[idx].content}</span>`;
  markdownIt.use(rolePlugin, { roles: customRoles });
};

const CUSTOM_DIRECTIVE_RULE = "custom_directive";

const toDocutilsDirective = ({ target, transform, required_arguments = 0, optional_arguments = 0, option_spec = {} }) => {
  const DocutilsDirective = class extends Directive {
    has_content = true;
    required_arguments = required_arguments;
    optional_arguments = optional_arguments;
    option_spec = option_spec;
    run(data) {
      const token = this.createToken(CUSTOM_DIRECTIVE_RULE, "div", 1, {
        map: data.map,
        block: true,
      });
      // We should support caching and async directives
      token.content = transform(data.body + JSON.stringify(data.args) + JSON.stringify(data.options), data, this);
      return [token];
    }
  };

  return { name: target, directive: DocutilsDirective };
};

const useCustomDirectives = (transforms, cache) => (markdownIt) => {
  const customDirectives = transforms
    .map(overloadTransform(cache))
    .map(toDocutilsDirective)
    .reduce((directives, { name, directive }) => {
      directives[name] = directive;
      return directives;
    }, {});

  markdownIt.renderer.rules[CUSTOM_DIRECTIVE_RULE] = (tokens, idx, options, env, self) =>
    `<div ${self.renderAttrs(tokens[idx])}>${tokens[idx].content}</div>`;
  markdownIt.use(directivePlugin, { directives: customDirectives });
};

/**
Removes MyST-style % comment lines before MarkdownIt parses the document.

It runs before the block parser so that a comment cannot interfere with the
Markdown syntax of the following lines -- which means it works on raw text,
with no idea of what is code and what is prose. A plain regex over the whole
source therefore also deleted "%" lines inside fenced blocks and directives:
a code-cell containing "%whos" lost that line before Python ever saw it, and
any document quoting a percent-first line in an example lost it too.

So the scan tracks fences (```, ~~~ and :::) and leaves their contents alone.
Lines are blanked rather than removed, to keep line numbers -- the source map
pairs rendered elements with source lines by counting them.

A literal "%" at the start of a line is written "\%", which CommonMark renders
as "%" on its own; it is enough here that such a line is not taken for a
comment.

Known limitation: an indented code block (four spaces, no fence) is not
detected, so a "%" line inside one is still treated as a comment.

Usage: markdownIt.use(mystComments);
*/
export function stripMystComments(src) {
  const lines = src.split("\n");
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const marker = /^[ \t]*(`{3,}|~{3,}|:{3,})(.*)$/.exec(line);
    if (marker) {
      const [, ticks, rest] = marker;
      const char = ticks[0];
      if (!fence) {
        fence = { char, len: ticks.length };
      } else if (char === fence.char && ticks.length >= fence.len && rest.trim() === "") {
        fence = null; // a closing fence carries no info string
      }
      continue; // a fence line is never a comment
    }
    if (fence) continue;
    if (/^[ \t]*%/.test(line)) {
      // One comment is not erased but rendered: a slide's vertical nudge.
      //
      //     % slide-vspace: -60px
      //
      // A comment rather than a role or a directive, and deliberately: mystmd
      // ignores comments, so a deck adjusted here still builds a site and a
      // PDF without a word of warning, where an unknown role would draw one on
      // every build and be thrown away. The same reasoning `% shortcaption:`
      // was given. Outside the deck the span is inert, by a stylesheet rule.
      const nudge = /^[ \t]*%[ \t]*slide-vspace[ \t]*:[ \t]*(-?\d+(?:\.\d+)?)(px|pt|em|rem|%)?[ \t]*$/i.exec(line);
      // A div and not a span: CommonMark recognises a block of raw HTML only
      // from a closed list of tag names, and `span` is not on it. Written as a
      // span, the line came out as a paragraph holding inline HTML -- so a
      // positive margin grew the paragraph and showed, while a negative one
      // merely pulled the span up inside it and moved nothing.
      // The caption size of the figure or table written under this line, as
      // a comment for the same reason: mystmd ignores it, so a document
      // adjusted here still builds. The value travels on a marker that the
      // rule below moves onto the figure itself, since a custom property set
      // on a sibling reaches nothing -- CSS inherits down, not across.
      const caption = /^[ \t]*%[ \t]*caption-?font-?size[ \t]*:[ \t]*([\w.%]+)[ \t]*$/i.exec(line);
      lines[i] = nudge
        ? `<div class="myst-slide-vspace" style="margin-top:${nudge[1]}${nudge[2] ?? "px"}"></div>`
        : caption
          ? `<div class="myst-caption-size" data-caption-font="${caption[1]}"></div>`
          : "";
    }
    // A fragment marker, written the MyST way. It is turned into the dash
    // spelling rather than given a path of its own: everything downstream --
    // the class on the rule, the cumulative reveal, the print override --
    // already works on that one, and two spellings of a marker should not
    // mean two mechanisms.
    //
    // Checked before the three-plus case, which would otherwise match it.
    //
    // Erasing it instead -- which is what was done for a while, so that no
    // rule showed in the continuous preview -- took the marker out of the
    // rendered document altogether, and with it the reveal: the fragments of
    // a slide are read from the `hr` elements it holds, so a `++++` that
    // renders nothing divides nothing, and no number appeared in the margin.
    // The rule is hidden in the continuous preview by the stylesheet instead,
    // where hiding it costs nothing and loses nothing.
    if (/^[ \t]*\+{4,}[ \t]*$/.test(line)) lines[i] = "----";
    // Cell separations from an ipynb conversion, and -- in slide mode -- the
    // marker that opens a slide. Erased rather than rendered: the cut is read
    // from the source, so nothing is needed here, and a visible rule across
    // the top of every slide would have to be hidden again in CSS, which is
    // what the dash spelling costs us.
    else if (/^[ \t]*\+{3}/.test(line)) lines[i] = "";
  }
  return lines.join("\n");
}

/** The comments `stripMystComments` renders rather than erases. */
const MARKER_LINE = /^<div class="myst-(?:slide-vspace|caption-size)" (?:style|data-caption-font)="[^"]*"><\/div>$/;

const mystComments = (markdownIt) => {
  markdownIt.core.ruler.before("block", "myst_comments", (state) => {
    state.src = stripMystComments(state.src);
  });

  // The vertical nudge is written as a `<div>`, and CommonMark reads a `<div>`
  // as an HTML block that runs to the next blank line. Followed by one, that
  // is a single line and all is well. Written straight above its paragraph --
  // which is how one writes a setting for the text underneath -- the paragraph
  // was swallowed into the raw HTML and handed through untouched: no
  // citations, no roles, no emphasis, nothing parsed, and the author sees a
  // blank line decide whether a citation resolves.
  //
  // The line is ours, written by stripMystComments and recognisable as such,
  // so it is claimed here before html_block and consumed on its own. It stays
  // an html_block token -- that is what renders it raw, and what carries the
  // line id -- only one that ends where it began.
  markdownIt.block.ruler.before("html_block", "myst_comment_marker", (state, startLine, _endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const line = state.src.slice(start, state.eMarks[startLine]);
    if (!MARKER_LINE.test(line)) return false;
    if (silent) return true;
    const token = state.push("html_block", "", 0);
    token.map = [startLine, startLine + 1];
    token.content = line + "\n";
    state.line = startLine + 1;
    return true;
  });

  // A caption size written above a figure belongs on the figure: a custom
  // property reaches a caption by inheritance, and a sibling inherits
  // nothing. The marker is therefore read here, its value set on the next
  // figure or table, and the marker itself emptied -- it has said what it
  // had to say, and an empty div in the flow is a blank line nobody asked
  // for. After the directives have run, since that is when a `{figure}` has
  // become a figure token.
  //
  // Nothing found within the next few tokens means the comment was written
  // above something that has no caption. Nothing happens then, which is the
  // truth of what was asked.
  markdownIt.core.ruler.after("run_directives", "myst_caption_size", (state) => {
    const MARKER = /^<div class="myst-caption-size" data-caption-font="([^"]*)"><\/div>$/;
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "html_block") continue;
      const match = MARKER.exec(tokens[i].content.trim());
      if (!match) continue;
      for (let j = i + 1; j < Math.min(tokens.length, i + 4); j++) {
        if (tokens[j].tag !== "figure" && tokens[j].tag !== "table") continue;
        tokens[j].attrJoin("style", `--caption-font: ${match[1]}`);
        break;
      }
      // Emptied either way: it has said what it had to say, and a marker that
      // found nothing has nothing to leave behind either.
      tokens[i].content = "";
    }
    return true;
  });
};

export { markdownReplacer, useCustomRoles, useCustomDirectives, mystComments };

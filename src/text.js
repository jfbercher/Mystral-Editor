import { cellsAreNeighbours, mergeCellsText, splitCellText } from "./markdown/cellSplitMerge.js";
import { computed, effect, signal } from "@preact/signals";
import markdownIt from "markdown-it";
import markdownitDocutils, { directivesDefault } from "markdown-it-docutils";
import newDirectives from "./markdown/markdownDirectives";
import { layoutDirectives } from "./markdown/markdownCards.js";
import { titledAdmonitions, numberedDirectives, tocDirectives, codeDirectives, rawDirectives, indexDirectives, floatListDirectives } from "./markdown/markdownDirectives"; // au lieu de l'ancien import figé
import { textSizeDirectives } from "./markdown/markdownTextSizes.js";
// import titledAdmonitions from "./markdown/markdownTitledAdmonitions";
import { markdownReplacer, useCustomDirectives, useCustomRoles, mystComments } from "./markdown/markdownReplacer";
import markdownMermaid from "./markdown/markdownMermaid";
import markdownPyodide, { evalCache } from "./markdown/markdownPyodide";
import { includeDirectives, includeCache } from "./markdown/markdownInclude";
import { expandIncludes, scanHeadingLines } from "./markdown/includeExpansion";
import { readTextRelative, getEditorFileKey, setEditorPythonSpace } from "./utils/local_utils/fs.js";
// From the runtime contract and not from Pyodide: naming a namespace is a
// question about documents, and the answer does not depend on what runs them.
import { spaceKey, spaceLabel } from "./markdown/cellRuntime.js";

/** A chunk containing one of these renders the document's whole heading tree. */
/**
 * A chunk holding one of these renders the whole document's index, so it has
 * to be re-rendered whenever a term is marked anywhere -- exactly the case
 * the table of contents already answers for below. Making every chunk depend
 * on the index would re-render the document on each keystroke inside a marked
 * word, which is what the chunking exists to avoid.
 */
const INDEX_DIRECTIVE_RE = /(?::{3,}|`{3,})\s*\{show-index\}/;

/**
 * Same bargain as the index above: a chunk holding a list of figures or of
 * tables depends on every caption and every number of the document, and no
 * other chunk does.
 */
const FLOAT_LIST_DIRECTIVE_RE = /(?::{3,}|`{3,})\s*\{(?:list-of-figures|listoffigures|list-of-tables|listoftables)\}/;

const TOC_DIRECTIVE_RE = /(?::{3,}|`{3,})\s*\{(?:toc|table-of-contents|tableofcontents|contents|toctree)\}/;
import { showToast } from "./utils/utils_ui";
import markdownSourceMap, { getLineById } from "./markdown/markdownSourceMap";
import { checkLinks } from "./markdown/markdownLinks";
import { colonFencedBlocks } from "./markdown/markdownFence";
import { markdownItMapUrls, overloadMapUrl } from "./markdown/markdownUrlMapping";
import { backslashLineBreakPlugin } from "./markdown/markdownLineBreak";
import IMurMurHash from "imurmurhash";

/**
 * The languages whose preview is the source itself.
 *
 * A configuration file is already its own best presentation: rendering YAML or
 * JSON as markdown turns a key into a paragraph and loses the indentation,
 * which is the one thing worth seeing.
 */
const SOURCE_IS_THE_PREVIEW = new Set(["yaml", "json"]);

import purify from "dompurify";
import { MapMode, StateEffect } from "@codemirror/state";
import { foldEffect, unfoldEffect, foldable, foldedRanges } from "@codemirror/language";
import { programmaticFold } from "./extensions/foldAnnotation.js";
import hljs from "highlight.js/lib/core";
import yamlHighlight from "highlight.js/lib/languages/yaml";
import pythonHighlight from "highlight.js/lib/languages/python";
import { markdownCheckboxes } from "./markdown/markdownCheckboxes";
import { criticMarkup } from "./markdown/markdownCriticMarkup";
import { markdownFrontmatter } from "./markdown/markdownFrontmatter";
import markdownItMath from "./markdown/markdownMath";
import { scanTargets, getSectionLabelsSignature, getNumberedSignature } from "./markdown/scanTargets";
import { effectiveFrontmatter, extendsCache, sectionTitles } from "./markdown/frontmatterUtils";
import { declareDocumentKernel, readKernelspec, kernelTagFor } from "./markdown/engineChoice.js";
import { updateMathMacros, getMacrosSignature } from "./markdown/markdownMath";
import { numberHeadings, flattenToLineMap, annotateHeadingLines } from "./utils/headingNumbering";
import { nestHeadings } from "./extensions/trackHeadings";
import markdownItHeadings from "./markdown/markdownHeadings";
import markdownSlideBreaks from "./markdown/markdownSlideBreaks";
import markdownImageSize from "./markdown/markdownImageSize";
import { splitSectionForSlides, slideGeometryKey } from "./markdown/generatedSectionSplit";
import { scanIndex, indexSignature, markdownIndexRole } from "./markdown/markdownIndex";
import { collectFloatLists, floatListsSignature } from "./markdown/markdownFigureLists";
import { readAbbreviations, abbreviationsSignature, markdownAbbreviations } from "./markdown/markdownAbbreviations";
import markdownDeflist from "markdown-it-deflist";
import markdownMark from "./markdown/markdownMark.js";
import directiveOptionYaml from "./markdown/directiveOptionYaml.js";
import { splitTextForSlides, resolveSlideSettings, slideOverrides, slideStyle, slideFurnitureData } from "./markdown/slideCut";
import { config as appConfig } from "./config.js";
import { getNumberingConfig } from "./markdown/markdownMath";
import { scanFootnotes, markdownItFootnoteRefs, markdownItFootnoteDefs, renderFootnotesSection } from "./markdown/markdownFootnotes";
import {
  ensureBibliographyLoaded,
  scanCitations,
  markdownItCitations,
  markdownItBibliographyMarker,
  renderBibliographySection,
  getBibEntries,
  Cite,
} from "./markdown/bibliography";
import { invalidatePreviewMapCache } from "./utils/previewPopup";
import { moveSectionInText, flattenHeadingsWithLines, computeSectionRange } from "./utils/sectionReorder";
import { scanReferenceLinks, markdownItRefLinks } from "./markdown/markdownRefLinks";


/**
 * Énumère les blocs fence de type code-cell présents dans `src`.
 * Retourne [{ lineStart, codeStart, codeEnd, blockEnd, inside }], dans l'ordre
 * du document.
 *   lineStart : début de la ligne du marqueur d'ouverture
 *   codeStart : début du corps -- le \n qui termine la ligne d'ouverture, ou
 *               celui qui termine le bloc d'options s'il y en a un
 *   codeEnd   : position du \n qui fait partie du match de fermeture
 *   blockEnd  : fin du match de fermeture
 */
/**
 * The indentation of a directive, taken off its content and put back on.
 *
 * A directive opened with leading spaces -- inside a list item, where it is
 * required, or by an author's slip -- sets its own base column, and MyST strips
 * that much from every line of its body. The widget therefore holds code that
 * no longer matches the source, and `findFenceBlock` compares the two for
 * equality: nothing matched, so editing a cell wrote nothing back, deleting it
 * removed nothing, and inserting below it landed at the end of the document --
 * all three without a word, since the only one of them with a fallback used it.
 *
 * Two functions rather than one each way, and used as a pair: the dedent says
 * what the parser did, the indent undoes it, and anything written back has to
 * go through the second or it leaves the container it was in.
 *
 * A line shorter than the indentation loses what it has and no more, which is
 * what the parser does too.
 */
const dedentBody = (text, indent) => {
  if (!indent) return text;
  return String(text)
    .split("\n")
    .map((line) => {
      let i = 0;
      while (i < indent.length && (line[i] === " " || line[i] === "\t")) i += 1;
      return line.slice(i);
    })
    .join("\n");
};

/** Put `indent` back on every line that has something on it. */
const indentBody = (text, indent) => {
  if (!indent) return text;
  return String(text)
    .split("\n")
    .map((line) => (line.trim() === "" ? line : indent + line))
    .join("\n");
};

function listFenceBlocks(src) {
  // The closing marker, not a whole pattern: it has to be built per block,
  // because a directive opened with indentation closes with the same -- and a
  // regex anchored on `\n:::` ran straight past it to the next cell's closing
  // marker in the first column, swallowing everything in between.
  const patterns = [
    { open: ":::{code-cell}", close: ":::" },
    { open: "```{code-cell}", close: "```" },
    { open: "```code-cell", close: "```" },
  ];
  const blocks = [];
  for (const { open, close } of patterns) {
    let pos = 0;
    while (pos < src.length) {
      const openIdx = src.indexOf(open, pos);
      if (openIdx === -1) break;
      // The opening marker may carry an info string -- ":::{code-cell} python".
      // The cell's code starts after that whole line, not after the marker, or
      // the language ends up counted as the first line of code.
      const codeStart = src.indexOf("\n", openIdx + open.length);
      if (codeStart === -1) break;

      const lineStart = openIdx === 0 ? 0 : src.lastIndexOf("\n", openIdx - 1) + 1;
      // What sits before the marker on its own line. Whitespace means an
      // indented directive; anything else means this is not the opening of one
      // at all, and it is left alone.
      const before = src.slice(lineStart, openIdx);
      const indent = /^[ \t]*$/.test(before) ? before : "";

      // Up to the opening indentation, and no more: a closing marker further
      // in belongs to a directive nested inside this one, and one further out
      // closes something that encloses it. `{0,n}` rather than exactly n, so a
      // body closed in the first column -- which is what an author writes by
      // mistake, and what markdown still accepts -- is found as well.
      const closeRe = new RegExp(`\\n[ \\t]{0,${indent.length}}${close}[^\\S\\n]*(?:\\n|$)`, "g");
      closeRe.lastIndex = codeStart;
      const closeM = closeRe.exec(src);
      if (!closeM) { pos = openIdx + 1; continue; }
      const codeEnd = closeM.index;

      // The ":key: value" lines that follow the opening marker are the
      // directive's options, not the cell's code: the widget is built from the
      // body alone (data.body in CodeCellDirective). Counting them in made
      // `inside` differ from what the widget holds, so findFenceBlock() matched
      // nothing and an edit made in the preview was never written back -- and
      // had it matched, the replacement would have wiped the options.
      //
      // bodyStart therefore skips them, and the blank line that separates them
      // from the body, keeping the same meaning as codeStart: the \n that ends
      // the last line before the code.
      let bodyStart = codeStart;
      for (let scan = codeStart + 1; scan < codeEnd; ) {
        const eol = src.indexOf("\n", scan);
        const lineEnd = eol === -1 || eol > codeEnd ? codeEnd : eol;
        if (!/^[ \t]*:[A-Za-z0-9_-]+:/.test(src.slice(scan, lineEnd))) break;
        bodyStart = lineEnd;
        scan = lineEnd + 1;
      }
      if (bodyStart !== codeStart && bodyStart < codeEnd) {
        const eol = src.indexOf("\n", bodyStart + 1);
        const lineEnd = eol === -1 || eol > codeEnd ? codeEnd : eol;
        if (src.slice(bodyStart + 1, lineEnd).trim() === "") bodyStart = lineEnd;
      }

      blocks.push({
        lineStart,
        indent,
        codeStart: bodyStart,
        codeEnd,
        blockEnd: codeEnd + closeM[0].length,
        inside: dedentBody(src.slice(bodyStart, codeEnd), indent).trim(),
      });
      pos = closeM.index + closeM[0].length;
    }
  }
  return blocks.sort((a, b) => a.lineStart - b.lineStart);
}

/**
 * Localise le bloc code-cell dont le contenu vaut `contentTrimmed`.
 *
 * Le contenu seul ne suffit pas : deux cellules portant le même code sont
 * indiscernables, et c'est toujours la première qui l'emportait -- une édition
 * ou une suppression atterrissait silencieusement sur la mauvaise cellule.
 * `hintPos`, la position source de la cellule qui a émis l'événement (dérivée
 * de son data-line-id), sert d'arbitre entre les candidats.
 *
 * @param {string} src
 * @param {string} contentTrimmed
 * @param {number|null} hintPos  position dans le document, ou null
 * @returns {{lineStart:number, codeStart:number, codeEnd:number, blockEnd:number}|null}
 */
function findFenceBlock(src, contentTrimmed, hintPos = null) {
  const candidates = listFenceBlocks(src).filter((b) => b.inside === contentTrimmed);
  if (candidates.length === 0) return null;
  if (candidates.length === 1 || hintPos == null) return candidates[0];
  // Plusieurs cellules identiques : prendre celle qui commence le plus près de
  // la position annoncée par le widget.
  return candidates.reduce((best, b) =>
    Math.abs(b.lineStart - hintPos) < Math.abs(best.lineStart - hintPos) ? b : best);
}

window.moveSectionInText = moveSectionInText;
window.flattenHeadingsWithLines = flattenHeadingsWithLines;
window.testMoveSectionInText = moveSectionInText;
window.testFlattenHeadingsWithLines = flattenHeadingsWithLines;
window.testComputeSectionRange = computeSectionRange;
// ou directement en copiant la fonction dans un scratch pad



export const markdownUpdatedEffect = StateEffect.define();

/**
 * When the document or the caret was last moved by something other than the
 * reader's own hand in the editor.
 *
 * The dual pane scrolls the preview onto the cursor when the cursor moves, or
 * when a render arrives shortly after a keystroke. Both are right when the
 * reader is working in the source, and wrong when the gesture came from the
 * preview.
 *
 * A click in the preview scrolls the editor to the line it came from and
 * places the caret there, which is the right direction: the pane one is
 * reading stays put and the other follows. But placing the caret woke the
 * sync the other way, which scrolled the preview back onto it -- while the
 * editor's own smooth scroll was still in flight, so it aimed at a position
 * that was about to stop being true.
 *
 * So that gesture says so here, and the pane leaves the scroll alone for as
 * long as it would otherwise have taken the change for the reader's. The
 * continuous follower uses the same mark while it drives the other pane.
 *
 * Folding a cell was the second case and is no longer one: the chevron does
 * not write to the document any more, for the reasons set out in
 * src/markdown/cellFold.js.
 */
let programmaticChangeAt = 0;
export const markProgrammaticChange = () => {
  programmaticChangeAt = performance.now();
};
export const sinceProgrammaticChange = () => performance.now() - programmaticChangeAt;
/** Re-project Inline widgets after external data changes (transforms that don't touch the doc text). */
export const inlineRefreshEffect = StateEffect.define();
let timing_debug = false;


hljs.registerLanguage("yaml", yamlHighlight);
hljs.registerLanguage("python", pythonHighlight);


// Utils 
export const lineStarts = (text) => {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
};

/** Numéro de ligne (1-based) pour un offset, en O(log n). */
export const lineAtOffset = (starts, offset) => {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
};

/** This class stores the document text and renders the Markdown in the Preview */
/**
 * A slide's inline style, which is its own plus what cannot be an attribute.
 *
 * A count of ruling lines has to reach the stylesheet as a number, to divide
 * a height by -- `attr()` yields a string wherever it is supported at all.
 * Folded in here rather than set on the element afterwards, because there
 * are two paths to a chunk: the string that builds a new one and the update
 * of one that exists. Setting it on only the second left a slide inserted
 * mid-talk falling back to the stylesheet's own figure until the document
 * was reloaded -- twelve lines where the deck had asked for twenty.
 */
function chunkStyle(chunk) {
  const own = chunk.slideStyle ?? "";
  const ruled = chunk.slideData?.ruled;
  return ruled ? `${own}${own && !own.trim().endsWith(";") ? ";" : ""}--slide-rules:${ruled};` : own;
}

/** A slide's own settings, as attributes of the chunk that renders it. */
function chunkAttrs(chunk) {
  const parts = [];
  if (chunk.hasFloat) parts.push(' data-float="1"');
  const style = chunkStyle(chunk);
  if (style) parts.push(` style="${style.replace(/"/g, "&quot;")}"`);
  for (const [key, value] of Object.entries(chunk.slideData ?? {})) {
    parts.push(` data-slide-${key.toLowerCase()}="${String(value).replace(/[<&"]/g, (c) => ({ "<": "&lt;", "&": "&amp;", '"': "&quot;" })[c])}"`);
  }
  return parts.join("");
}

/** The same, set on an element that already exists. */
function applyChunkAttrs(el, chunk) {
  if (!el) return;
  if (chunk.hasFloat) el.setAttribute("data-float", "1");
  else el.removeAttribute("data-float");
  const style = chunkStyle(chunk);
  if ((el.getAttribute("style") ?? "") !== style) {
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  // Every setting the slide declares, not a list written here: a list has to
  // be extended each time a setting is added, and the one that was not added
  // to it reached the element only on a full rebuild -- that is, on a reload.
  // `hidden` was such a setting. Stale attributes are removed by reading what
  // the element carries rather than what this function knows.
  const data = chunk.slideData ?? {};
  for (const attr of [...el.attributes].map((a) => a.name)) {
    if (attr.startsWith("data-slide-") && data[attr.slice("data-slide-".length)] === undefined) el.removeAttribute(attr);
  }
  for (const [key, wanted] of Object.entries(data)) {
    const attr = `data-slide-${key.toLowerCase()}`;
    if (el.getAttribute(attr) !== wanted) el.setAttribute(attr, wanted);
  }
}

export class TextManager {
  /** @type {number} - pending requestAnimationFrame id, 0 when no render is scheduled */
  #renderFrame = 0;
  /** @type {{ useCache: boolean, staleInputs: Set<string> } | null} */
  #renderPending = null;

  constructor({ initialText, editorView, cache, options, userSettings, headings, outlineHeadings, foldedSections, cleanups }) {

    this.headings = headings;
    this.outlineHeadings = outlineHeadings;
    this.foldedSections = foldedSections;
    this.text = signal(initialText.peek());
    this.lineMap = new Map();
    this.chunks = [];
    /** Whether the preview's DOM has fallen behind `chunks` -- see renderText. */
    this.previewStale = false;
    this.editorView = editorView;
    this.preview = signal(null);
    /** The document's declared language, for the spell checker. */
    this.language = signal("");
    this.options = options;
    this.userSettings = userSettings;
    this.md = computed(() => {
      const md = markdownIt({
        breaks: true,
        linkify: true,
        html: true,
        highlight: (str, lang) => {
          if (lang && hljs.getLanguage(lang)) {
            try {
              const v = hljs.highlight(str, { language: lang }).value;
              return v;
            } catch (err) {
              console.error(`Error while highlighting ${lang}: ${err}`);
            }
            return md.utils.escapeHtml(str);
          }
        },
      })
        //.use(markdownitDocutils, { directives: { ...directivesDefault, ...newDirectives } })
        //.use(markdownitDocutils, { directives: finalDirectives })
        .use(markdownitDocutils, { directives: { ...directivesDefault, ...titledAdmonitions, ...numberedDirectives, ...tocDirectives, ...codeDirectives, ...rawDirectives, ...indexDirectives, ...floatListDirectives, ...includeDirectives, ...layoutDirectives, ...textSizeDirectives, ...newDirectives } })
        .use(markdownReplacer(options.transforms.value, cache.transform))
        .use(mystComments)
        .use(useCustomRoles(options.customRoles.value, cache.transform))
        .use(useCustomDirectives(options.customDirectives.value, cache.transform))
        .use(markdownMermaid, { lineMap: this.lineMap, parent: options.parent, theme: options.mermaidTheme.value })
        .use(markdownPyodide, { parent: options.parent, editorId: options.id.value })
        .use(markdownItMath, this.options.id.value)
        .use(markdownSourceMap)
        .use(markdownSlideBreaks)
        .use(markdownImageSize)
        .use(markdownIndexRole)
        .use(markdownAbbreviations)
        // Definition lists, in the Pandoc spelling mystmd follows: a term on
        // its own line, then `: ` or `~ ` for each definition. mystmd parses
        // them natively and exports them as a LaTeX `description`; the
        // library the preview is built on does not, and this plugin is the
        // one that implements that very specification.
        .use(markdownDeflist)
        .use(markdownMark)
        // Before the directives are read: it repairs the option lines their
        // parser would refuse, and it works on the source, so where it sits
        // in this chain matters only in that it must be here at all.
        .use(directiveOptionYaml)
        .use(markdownItHeadings)
        .use(markdownItFootnoteDefs)
        .use(markdownItFootnoteRefs)
        .use(markdownItBibliographyMarker)
        .use(markdownItCitations)
        .use(markdownItRefLinks)
        .use(checkLinks)
        .use(colonFencedBlocks)
        ////.use(markdownItMapUrls, options.mapUrl.value)
        .use(markdownItMapUrls, overloadMapUrl(cache.transform)(options.mapUrl.value))
        .use(markdownCheckboxes)
        //.use(criticMarkup)
        .use(markdownFrontmatter);
        

      if (options.backslashLineBreak.value) md.use(backslashLineBreakPlugin);
      userSettings.value.filter((s) => s.enabled && s.markdown).forEach((s) => md.use(s.markdown));

      // Customize detecting links
      md.linkify.set({ fuzzyLink: false });

      return md;
    });
    // Doc text and async transform settles share one rAF pipeline (Preview + Inline refresh).
    // Every signal renderText reads has to be touched here: the render itself runs in a rAF
    // callback, where reads aren't tracked, so these are what actually schedule it.
    effect(() => {
      this.text.value;
      this.md.value;
      this.preview.value;
      this.editorView.value;
      this.options.mode.value;
      this.scheduleRender();
    });
    // The preview follows the editor's folds. Reading the signal here is what
    // subscribes: a section folded in the text, in the outline or in the
    // preview itself ends up in the same place, and the three views of it
    // cannot disagree.
    effect(() => {
      this.foldedSections?.value;
      this.foldSections();
    });
    effect(() => (window.myst_editor[options.id.value].text = this.text.value));
    effect(() => this.observePreview());

    // Synchronise les éditions faites dans les cellules code-cell vers le source CM.
    // Utilise findFenceBlock pour localiser le bon bloc (évite les faux positifs
    // quand originalCode est court ou vide).
    // Traduit le data-line-id d'une cellule rendue en position dans le source.
    // Renvoie null si l'id n'est plus dans la lineMap (rendu obsolète) : les
    // appelants retombent alors sur l'appariement par contenu seul.
    this._posFromLineId = (lineId) => {
      if (!lineId) return null;
      const view = this.editorView.value;
      if (!view) return null;
      const lineNumber = getLineById(this.lineMap, lineId);
      if (!lineNumber || lineNumber < 1 || lineNumber > view.state.doc.lines) return null;
      try {
        return view.state.doc.line(lineNumber).from;
      } catch {
        return null;
      }
    };

    /**
     * Apply a change to the document from a code-cell event.
     *
     * These events are raised by the cells, and a cell is inside the view they
     * are about to change -- which is how one of them reached `dispatch` while
     * the view was already updating: the outer editor dispatched, CodeMirror
     * rewrote the DOM selection, the browser blurred the cell's own editor,
     * and its blur handler wrote the code back. CodeMirror refuses a dispatch
     * during an update, and the throw, happening inside an event handler, took
     * the editor down rather than the change.
     *
     * The blur path defers on its own account (pyodideRunner.js). This is the
     * net under all of them: the change is applied at once when that is
     * allowed, and a tick later when it is not, which no reader can tell from
     * the same tick. Only the re-entrancy is caught; any other failure is
     * raised as before, since it would mean something else entirely.
     */
    this._applyCellChange = (view, spec) => {
      try {
        view.dispatch(spec);
      } catch (err) {
        if (!/update is in progress/i.test(String(err?.message ?? err))) throw err;
        console.debug("[cells] the document was written a tick later: the view was updating");
        queueMicrotask(() => {
          try {
            view.dispatch(spec);
          } catch (again) {
            console.warn("[cells] the change could not be applied:", again);
          }
        });
      }
    };

    // A code-cell event is broadcast on `document`, so it reaches every open
    // editor. Only the one that owns the cell may act on it: two documents
    // holding the same cell text at the same line would otherwise both find the
    // fence and both rewrite it.
    const _notMine = (owner) => owner != null && owner !== this.options.id.value;

    this._pyodideEditHandler = ({ detail: { originalCode, newCode, lineId, owner } }) => {
      if (_notMine(owner)) return;
      const view = this.editorView.value;
      if (!view) return;
      // The one place a cell's code reaches the document. Traced on demand --
      // `window.mystralCellDebug = true` -- with the stack, because knowing
      // *that* the document was written says nothing about which of the
      // dozen paths through a cell asked for it.
      if (globalThis.mystralCellDebug) {
        console.log("[cell] document write asked", JSON.stringify({ lineId, owner, chars: String(newCode ?? "").length }), new Error("stack").stack);
      }
      const src = view.state.doc.toString();
      const found = findFenceBlock(src, originalCode.trim(), this._posFromLineId(lineId));
      if (!found) return;
      // Remplace uniquement le contenu interne (codeStart→codeEnd) en conservant les marqueurs.
      // Ré-indenté : l'éditeur de cellule rend le code tel que le parseur l'a
      // donné, c'est-à-dire désindenté, et le réécrire ainsi sortirait la
      // cellule du conteneur qui la porte.
      this._applyCellChange(view, {
        changes: { from: found.codeStart, to: found.codeEnd, insert: "\n" + indentBody(newCode, found.indent) },
      });
    };
    document.addEventListener("pyodide-code-edit", this._pyodideEditHandler);
    cleanups?.push(() => document.removeEventListener("pyodide-code-edit", this._pyodideEditHandler));

    /**
     * Merge a cell with the one next to it, and split one in two.
     *
     * The surgery itself is in src/markdown/cellSplitMerge.js, as functions of
     * a string. What belongs here is finding the blocks: `listFenceBlocks`
     * lists code cells and nothing else, so "the neighbour is a cell" needs no
     * test of its own -- a paragraph simply is not in the list. What does need
     * a test is that nothing stands between the two, which `cellsAreNeighbours`
     * answers.
     */
    const cellBlocks = (code, lineId) => {
      const view = this.editorView.value;
      if (!view) return null;
      const src = view.state.doc.toString();
      const active = findFenceBlock(src, String(code ?? "").trim(), this._posFromLineId(lineId));
      return active ? { view, src, active, blocks: listFenceBlocks(src) } : null;
    };

    this._pyodideMergeHandler = ({ detail: { code, lineId, owner, dir } }) => {
      if (_notMine(owner)) return;
      const found = cellBlocks(code, lineId);
      if (!found) return;
      const { view, src, active, blocks } = found;
      const i = blocks.findIndex((b) => b.lineStart === active.lineStart);
      const j = i + (dir === "up" ? -1 : 1);
      if (i === -1 || j < 0 || j >= blocks.length) return;
      const [first, second] = i < j ? [blocks[i], blocks[j]] : [blocks[j], blocks[i]];
      if (!cellsAreNeighbours(src, first, second)) return;
      this._applyCellChange(view, {
        // Merging upwards, the active cell is the second: its options are the
        // ones kept, since they are the cell the reader is acting from.
        changes: { from: first.lineStart, to: second.blockEnd, insert: mergeCellsText(src, first, second, dir === "up") },
        userEvent: "merge.cell",
      });
    };
    document.addEventListener("pyodide-cell-merge", this._pyodideMergeHandler);
    cleanups?.push(() => document.removeEventListener("pyodide-cell-merge", this._pyodideMergeHandler));

    this._pyodideSplitHandler = ({ detail: { code, lineId, owner, bodyIndex } }) => {
      if (_notMine(owner)) return;
      const found = cellBlocks(code, lineId);
      if (!found) return;
      const { view, src, active } = found;
      const insert = splitCellText(src, active, bodyIndex);
      // Null when one half would be empty: nothing happens rather than an
      // empty cell appearing a keystroke away from being noticed.
      if (!insert) return;
      this._applyCellChange(view, { changes: { from: active.lineStart, to: active.blockEnd, insert }, userEvent: "split.cell" });
    };
    document.addEventListener("pyodide-cell-split", this._pyodideSplitHandler);
    cleanups?.push(() => document.removeEventListener("pyodide-cell-split", this._pyodideSplitHandler));

    // Insère une cellule :::code-cell vide sous la cellule courante.
    // Utilise findFenceBlock pour localiser précisément le bloc, même si currentCode
    // est court ou identique à du texte hors-fence.
    this._pyodideInsertBelowHandler = ({ detail: { currentCode, lineId, owner } }) => {
      if (_notMine(owner)) return;
      const view = this.editorView.value;
      if (!view) return;
      const src = view.state.doc.toString();

      let insertPos = src.length; // défaut : fin de document
      let indent = "";

      const found = findFenceBlock(src, (currentCode ?? "").trim(), this._posFromLineId(lineId));
      if (found) {
        insertPos = found.blockEnd;
        // The new cell is born where the old one lives: a cell inside a list
        // item whose neighbour starts in the first column is no longer in the
        // list.
        indent = found.indent;
      }

      // Le séparateur dépend de ce qui entoure le point d'insertion, et il le
      // faut : quand deux cellules se suivent sans ligne vide, `blockEnd`
      // tombe au début de la ligne de la suivante. Un bloc posé là sans rien
      // derrière lui collait son `:::` de fermeture au `:::{code-cell}` du
      // voisin -- six deux-points sur une ligne, et deux cellules fondues en
      // une. Symétriquement, une ligne vide de trop s'ajoutait devant quand on
      // était déjà en début de ligne.
      const atLineStart = insertPos === 0 || src[insertPos - 1] === "\n";
      const before = atLineStart ? "\n" : "\n\n";
      const after = insertPos < src.length && src[insertPos] !== "\n" ? "\n\n" : "";
      this._applyCellChange(view, {
        changes: { from: insertPos, to: insertPos, insert: before + indentBody(":::{code-cell}\n\n:::", indent) + after },
      });
    };
    document.addEventListener("pyodide-insert-cell-below", this._pyodideInsertBelowHandler);
    cleanups?.push(() => document.removeEventListener("pyodide-insert-cell-below", this._pyodideInsertBelowHandler));

    // Supprime la cellule code-cell dont le code est currentCode.
    this._pyodideDeleteCellHandler = ({ detail: { currentCode, lineId, owner } }) => {
      if (_notMine(owner)) return;
      const view = this.editorView.value;
      if (!view) return;
      const src = view.state.doc.toString();
      const found = findFenceBlock(src, (currentCode ?? "").trim(), this._posFromLineId(lineId));
      if (!found) return;
      let deleteFrom = found.lineStart;
      if (deleteFrom > 0 && src[deleteFrom - 1] === "\n") deleteFrom--;
      this._applyCellChange(view, { changes: { from: deleteFrom, to: found.blockEnd } });
    };
    document.addEventListener("pyodide-delete-cell", this._pyodideDeleteCellHandler);
    cleanups?.push(() => document.removeEventListener("pyodide-delete-cell", this._pyodideDeleteCellHandler));

    const unsubscribe = cache.transform.onChange((input) => this.scheduleRender({ staleInput: input }));
    const unsubscribeEval = evalCache.onChange(() => this.scheduleRender({ useCache: false }));
    // An {include} resolves asynchronously; when its file arrives, render again
    // so the directive finds it in the cache this time.
    const unsubscribeInclude = includeCache.onChange(() => this.scheduleRender({ useCache: false }));
    // Same for a frontmatter `extends`: the inherited file arrives late, and
    // it can change macros, numbering or the bibliography, so everything is
    // rendered again rather than served from the cache.
    const unsubscribeExtends = extendsCache.onChange(() => this.scheduleRender({ useCache: false }));
    cleanups?.push(() => {
      if (this.#renderFrame) clearTimeout(this.#renderFrame);
      // if (this.#renderFrame) cancelAnimationFrame(this.#renderFrame);
      this.#renderFrame = 0;
      this.#renderPending = null;
      unsubscribe();
      unsubscribeEval();
      unsubscribeInclude();
      unsubscribeExtends();
    });
  }

  /**
   * Coalesce Preview + Inline refreshes onto the next animation frame.
   * @param {{ useCache?: boolean, staleInput?: string }} [opts]
   */
  scheduleRender({ useCache = true, staleInput } = {}) {
    if (timing_debug) console.log("scheduleRender appelé, useCache:", useCache, "staleInput:", staleInput, new Error().stack.split("\n")[2]);
 
    if (!this.#renderPending) this.#renderPending = { useCache: true, staleInputs: new Set() };
    this.#renderPending.useCache = this.#renderPending.useCache && useCache;
    if (staleInput) this.#renderPending.staleInputs.add(staleInput);

    if (this.#renderFrame) return;
    //this.#renderFrame = requestAnimationFrame(() => {
    this.#renderFrame = setTimeout(() => {
      this.#renderFrame = 0;
      const { useCache: cached, staleInputs } = this.#renderPending;
      this.#renderPending = null;
      const stale = staleInputs.size > 0 ? (chunkText) => [...staleInputs].some((input) => chunkText.includes(input)) : undefined;
      // Chunks first so Inline's refresh projects the same cached HTML Preview uses.
      this.renderText(cached, false, stale);
      this.editorView.value?.dispatch({ effects: inlineRefreshEffect.of(null) });
    // });
    }, 50);
  }

  /** @param {(chunkText: string) => boolean} [stale] - re-render these chunks even when cached */
  renderText(useCache = true, force = false, stale = undefined) {
    if (!this.editorView.value && !force) {
      this.lastMode = this.options.mode.value;
      return;
    }
    const newMode = this.lastMode && this.options.mode.value !== this.lastMode;
    const cache = (!this.lastMd || this.lastMd == this.md.value) && !newMode && useCache;
    const chunkLookup = cache
      ? this.chunks.reduce((lookup, chunk) => (stale?.(chunk.text) ? lookup : { ...lookup, [chunk.hash]: { html: chunk.html, oldId: chunk.id } }), {})
      : {};
    const newChunks = this.splitTextIntoChunks(chunkLookup);

    const previewVisible = ["Both", "Preview", "Slides"].includes(this.options.mode.value) || force;
    if (this.preview.value && previewVisible) {
      const chunkEls =
        this.chunks.length == newChunks.length ? newChunks.map((c) => this.preview.value.querySelector(`html-chunk#html-chunk-${c.id}`)) : [];

      // `this.chunks` is updated at the end of every render, whether or not the
      // preview was on screen to receive it. So after a spell in Inline mode
      // the array describes the current document while the preview's DOM still
      // holds what it had when it was last visible -- and the patch below,
      // which compares the new chunks against that array, finds nothing to do
      // and leaves the stale rendering in place. That is what showed cells in
      // their old order, or not at all, until an edit happened to make one
      // chunk's html differ again. What was not shown has to be remembered.
      if (this.previewStale || this.chunks.length != newChunks.length || chunkEls.some((el) => !el)) {
        const toRemove = [...this.preview.value.childNodes].filter((c) => !c.classList || !c.classList.contains("cm-previewFocus"));
        toRemove.forEach((c) => this.preview.value.removeChild(c));
        this.preview.value.innerHTML += newChunks
          .map((c) => `<html-chunk id="html-chunk-${c.id}"${chunkAttrs(c)}>${c.html}</html-chunk>`)
          .join("");
      } else {
        // Save scroll position before patching: removing tall elements (code-cell hosts) can cause
        // scrollTop to clamp to 0. We restore it via RAF, which fires after MutationObserver
        // microtasks (which reinstate the evicted hosts) but before the browser paints.
        const previewEl = this.preview.value;
        const savedScrollTop = previewEl.scrollTop;

        // Patch only chunks whose rendered html changed (covers transform output with unchanged source).
        newChunks.forEach((chunk, idx) => {
          if (chunk.html !== this.chunks[idx].html) chunkEls[idx].innerHTML = chunk.html;
          // On this path the element is kept and only its contents are
          // replaced, so a slide's own settings have to be restated: they
          // live on the element, not in the html.
          applyChunkAttrs(chunkEls[idx], chunk);
        });

        requestAnimationFrame(() => { previewEl.scrollTop = savedScrollTop; });
      }
      this.previewStale = false;
    } else {
      // Nothing was drawn: whatever the preview holds no longer describes the
      // document, and the next render that can be seen has to rebuild it.
      this.previewStale = true;
    }

    this.foldSections();

    this.chunks = newChunks;
    this.lastMd = this.md.value;
    this.lastMode = this.options.mode.value;
    invalidatePreviewMapCache(this.options.id.value);
  }

  /**
   * Fresh, uncached render after external data changed (transforms that don't touch the doc text).
   * Goes through the same frame as everything else, so it can safely be called from anywhere -
   * including from within a CodeMirror update, where dispatching synchronously would throw.
   */
  rerender() {
    this.scheduleRender({ useCache: false });
  }

  /** Makes every heading of the preview foldable and hides the blocks under the folded ones. */
  foldSections() {
    // There is no preview in Inline mode, and folding is a property of the
    // preview: nothing to do. Without this the render threw while CodeMirror
    // was building its state, so choosing that mode took the whole editor down
    // rather than just losing the folds.
    if (!this.preview.value) return;
    const useMarker = this.options.collapsibleHeadingMarker.value;
    // What the editor has folded, when there is an editor. The preview then
    // shows that state rather than one of its own: the same section is folded
    // in the text, in the outline and here, and clicking any of the three
    // arrows goes through the editor. With no view -- Preview mode on its own
    // -- the preview keeps the state it holds in `data-fold`, which is the
    // only one there is.
    const editorFolds = this.editorView?.value ? new Set(this.foldedSections?.value ?? []) : null;
    let foldedAt = null;
    // Blocks are walked across chunks, since the section of an `h1`-`h3` heading spans whole chunks.
    for (const block of this.preview.value.querySelectorAll(":scope > html-chunk > *")) {
      // Everything which is not a heading counts as deeper than one, so it belongs to the open fold.
      const level = /^H[1-6]$/.test(block.tagName) ? parseInt(block.tagName[1]) : 7;
      const folded = foldedAt !== null && level > foldedAt;
      block.classList.toggle("myst-folded", folded);
      if (folded || level === 7) continue;

      // `data-fold` survives in chunks which were not rerendered, which keeps this idempotent.
      if (!block.dataset.fold) {
        const marked = useMarker && FOLD_MARKER.test(block.textContent);
        if (marked) stripFoldMarker(block);
        block.dataset.fold = marked ? "closed" : "open";
        // A real element, unlike a pseudo element, can be the target of a click.
        block.insertAdjacentHTML("afterbegin", '<span class="myst-fold-arrow"></span>');
      }
      // The editor's answer outranks what the element remembers, and a
      // heading it says nothing about is open: a fold lifted in the gutter
      // has to open here too, not merely stop being closed elsewhere.
      if (editorFolds) {
        const pos = Number(block.dataset.headingPos);
        if (Number.isFinite(pos)) block.dataset.fold = editorFolds.has(pos) ? "closed" : "open";
      }
      foldedAt = block.dataset.fold === "closed" ? level : null;
    }
  }

  /** Returns whether the click landed on the fold arrow of a heading. */
  toggleFoldOnClick(ev) {
    const heading = ev.target.closest?.(".myst-fold-arrow")?.parentElement;
    if (!heading) return false;
    // Through the editor when there is one, so that the text, the outline and
    // the preview all move together; the preview's own state is the fallback
    // for Preview mode, where there is no view to fold.
    if (!this.toggleEditorFoldAt(Number(heading.dataset.headingPos))) {
      heading.dataset.fold = heading.dataset.fold === "closed" ? "open" : "closed";
      this.foldSections();
    }
    return true;
  }

  /**
   * Folds or unfolds, in the editor, the section whose heading starts at
   * `pos`. False when there is nothing to fold there -- no view, an offset
   * that is not a heading line, a tree not parsed that far -- and the caller
   * is then free to fall back to whatever state it keeps itself.
   */
  toggleEditorFoldAt(pos) {
    const view = this.editorView?.value;
    if (!view || !Number.isFinite(pos)) return false;

    const line = view.state.doc.lineAt(Math.max(0, Math.min(pos, view.state.doc.length)));
    if (!/^[ \t]{0,3}#{1,6}[ \t]/.test(line.text)) return false;

    const range = foldable(view.state, line.from, line.to);
    if (!range) return false;

    let isFolded = false;
    foldedRanges(view.state).between(range.from, range.to, (from) => {
      if (from === range.from) isFolded = true;
    });
    view.dispatch({
      effects: (isFolded ? unfoldEffect : foldEffect).of(range),
      annotations: programmaticFold.of(true),
    });
    return true;
  }

  observePreview() {
    if (!this.preview.value) return;
    const imageObserver = new ResizeObserver(() => {
      // https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver#observation_errors
      // Using this without requestAnimationFrame caused some observation errors while rendering
      requestAnimationFrame(() => this.editorView.value.dispatch({ effects: markdownUpdatedEffect.of(true) }));
    });
    const observer = new MutationObserver(() => {
      this.editorView.value.dispatch({ effects: markdownUpdatedEffect.of(true) });
      this.preview.value.querySelectorAll("img").forEach((i) => imageObserver.observe(i));
    });
    observer.observe(this.preview.value, { childList: true, subtree: true });

    return () => {
      imageObserver.disconnect();
      observer.disconnect();
    };
  }



  /**
   * Say when two things claim the same label.
   *
   * A label is a single namespace for the document and everything it
   * includes, so the same one in two places resolves to whichever the scan
   * saw last, and a reference silently points at the wrong thing with a
   * number that belongs elsewhere. Reported once per distinct set, since the
   * scan runs on every keystroke, and with the file named rather than the
   * virtual line number, which would mean nothing to anyone.
   */
  reportDuplicateLabels(duplicates, expansion) {
    if (!duplicates?.length) {
      this._lastDuplicateLabels = "";
      return;
    }
    const where = (line) => {
      const key = expansion.expanded ? expansion.lineOf[line - 1] : line;
      const file = expansion.includes?.find(
        (i) => key >= i.virtualStart && key < i.virtualStart + i.text.split("\n").length,
      );
      return file ? `${file.path} line ${key - file.virtualStart + 1}` : `line ${key}`;
    };
    const messages = duplicates.map(
      ({ label, first, second }) => `"${label}" is defined at ${where(first)} and at ${where(second)}`,
    );
    const signature = messages.join("|");
    if (signature === this._lastDuplicateLabels) return;
    this._lastDuplicateLabels = signature;
    for (const message of messages) {
      console.warn(`[labels] ${message}; references resolve to the second`);
    }
    // Said on screen as well as in the console. The only sign of a collision
    // otherwise is a number missing from a sequence, which is found by reading
    // the numbers closely -- and usually too late.
    const shown = messages.slice(0, 3).join(" — ");
    const rest = messages.length > 3 ? ` (and ${messages.length - 3} more)` : "";
    showToast(
      `Duplicate label: ${shown}${rest}. References resolve to the second, and the number given to the first is not shown anywhere.`,
      "error",
      0,
    );
  }

  splitTextIntoChunks(chunkLookup = {}) {

    // A data document has no preview to render: it is configuration, not
    // prose. Rendering it as markdown would turn `site:` into a paragraph and
    // swallow the indentation, which is the one thing worth seeing. So the
    // source is shown as it is -- the honest preview of a file that is already
    // its own best presentation -- and the whole chunking machinery below,
    // which exists to re-render only what changed in a long document, is
    // skipped along with it.
    if (SOURCE_IS_THE_PREVIEW.has(this.options.language?.value)) {
      const text = this.text.value;
      const hash = `yaml-${new IMurMurHash(text, 42).result()}`;
      return [
        {
          text,
          hash,
          id: 0,
          html: chunkLookup[hash]?.html ?? `<pre class="data-source">${this.md.value.utils.escapeHtml(text)}</pre>`,
          oldId: chunkLookup[hash]?.oldId,
          startLine: 1,
          endLine: this.text.value.split("\n").length,
          slideStyle: "",
          slideData: {},
          hasFloat: false,
        },
      ];
    }

    if (timing_debug) {const _t0 = performance.now();}
    // Effective: the project's myst.yml with this document's own frontmatter on
    // top. A document with no block of its own still belongs to its project.
    const fm = effectiveFrontmatter(this.text.value);
    // The document's own language, for the spell checker. A signal rather
    // than a plain field: the editor has to hear about it, and it changes
    // when the frontmatter does -- including by inheritance from the project.
    const declaredLanguage = String(fm?.language ?? "").trim();
    if (this.language.value !== declaredLanguage) this.language.value = declaredLanguage;
    updateMathMacros(this.options.id.value, fm);
    const macrosSignature = getMacrosSignature(this.options.id.value);
    if (timing_debug) console.log("frontmatter+macros:", (performance.now() - _t0).toFixed(2), "ms");
    //
    //const refsKindLabel = getKindLabel(fm)
    const { kindLabel, numberingEnabled } = getNumberingConfig(fm);
    // The headings of the generated sections -- notes and bibliography. Read
    // here, with the rest of what the frontmatter governs, and carried in the
    // render environment like kindLabel: the bibliography is also rendered
    // from a `[bibliography]` marker, which sees nothing but that environment.
    const generatedTitles = sectionTitles(fm);

    // Which Python namespace this document's code cells run in.
    // `python: isolated` means one namespace per document, so it is keyed by the
    // file -- not by the tab -- which keeps a document in the same namespace
    // when it is closed and reopened, and lines it up with its sidecar.
    // `namespace:` depuis qu'un document peut tourner ailleurs que dans
    // Python ; `python:` reste lu, et le restera : des documents le portent,
    // et il voulait dire la même chose quand Python était le seul interprète.
    const pythonSpaceValue = fm?.namespace ?? fm?.python;
    // A document that has never been saved has no file key; it is then keyed by
    // its tab, so `python: isolated` still isolates it. It will not find that
    // namespace again after a reload, which is true of everything about an
    // unsaved document.
    // Quel interprète ce document demande, et ce que cela change à son
    // espace : un noyau d'une autre langue en impose un à lui, un espace de
    // noms ne pouvant pas s'étendre sur deux interprètes.
    const kernelspec = readKernelspec(fm);
    const kernelTag = kernelTagFor(kernelspec);
    const docKey = getEditorFileKey(this.options.id.value) ?? `editor:${this.options.id.value}`;
    const pythonSpace = spaceKey(pythonSpaceValue, docKey, kernelTag);
    const pythonSpaceLabel = spaceLabel(pythonSpaceValue, kernelTag);
    setEditorPythonSpace(this.options.id.value, pythonSpace);
    // Le choix du moteur lui-même est fait plus tard, à la première
    // exécution : il peut avoir à poser une question, et un rendu n'est pas un
    // endroit pour cela.
    // Par l'identifiant de l'éditeur, et non par la clé de fichier : c'est
    // lui que la cellule connaît sous le nom d'`owner`, et les deux doivent
    // désigner la même chose pour que le document se reconnaisse. La clé de
    // fichier reste celle de l'espace isolé, qui doit suivre le fichier et non
    // l'onglet.
    declareDocumentKernel(this.options.id.value, kernelspec, pythonSpace);

    // The scanners below walk the text to collect labels, numbers, citations
    // and reference definitions. An {include} is one line there, so what it
    // pulls in was invisible to them. They walk the expanded text instead:
    // the same document with each include replaced by its cached content, in
    // place, which is what the counters need to number in reading order.
    //
    // A document without includes is untouched -- expansion reports that it
    // changed nothing, and the original text is used, so nothing about the
    // existing behaviour depends on this.
    const expansion = expandIncludes(this.text.value, (path) => {
      const entry = includeCache.get(path);
      if (!entry) {
        includeCache.resolve(path, readTextRelative(path));   // renders again when it lands
        return null;
      }
      return entry.error ? null : entry.text;
    });
    const scanText = expansion.expanded ? expansion.text : this.text.value;
    // Given to the renderer so that the {include} directive parses its content
    // at the same virtual lines the scan used, and an equation or a table
    // inside an included file finds its number where the scan left it.
    const includeMap = new Map(expansion.includes.map((i) => [i.hostLine, i]));
    const hostLineCount = this.text.value.split("\n").length;
    // Source-map ids for included content. Kept apart from this.lineMap, which
    // the scroll sync and the inline preview read as editor lines: these are
    // not lines of the editor. Rebuilt with each pass, since the allocation
    // follows the includes.
    const virtualLineMap = new Map();
    // Kept on the manager so the outline can scroll the preview to a heading
    // that came from an included file: it has no editor position, but it does
    // have a rendered element, keyed here.
    this.virtualLineMap = virtualLineMap;

    /**
     * Bring a map keyed by line in the expanded text back to the document's
     * own numbering. A line of the document recovers its number; a line that
     * came from an included file keeps its virtual key, which addresses
     * nothing in the editor and is simply never looked up.
     */
    const toDocumentLines = (map) => {
      if (!expansion.expanded) return map;
      const out = new Map();
      for (const [line, entry] of map.entries()) {
        const key = expansion.lineOf[line - 1];
        if (key != null) out.set(key, entry);
      }
      return out;
    };

    // bibliography

    const bibliographyPath = fm?.bibliography;
    const citationStyle = fm?.["citation-style"] || "numeric";
    const citationTemplate = fm?.["citation-template"];
    const numberingFrontmatter = fm?.["numbering"];
    const numberingSectionsFrontmatter = fm?.["numbering"]?.["headings"];
    const numberingSignature = JSON.stringify(numberingFrontmatter)

    const numberingSetting = this.userSettings.value.find(
      s => s.id === "number-headers"
    );

    if (numberingSectionsFrontmatter !== undefined && numberingSetting) {
      numberingSetting.enabled = numberingSectionsFrontmatter;
    }
    if (timing_debug) {const _t1 = performance.now();}
    const refDefs = scanReferenceLinks(scanText);
    const refDefsSignature = [...refDefs.entries()].map(([k, v]) => `${k}:${v.url}`).join("|");
    if (timing_debug) console.log("scanReferenceLinks+macros:", (performance.now() - _t1).toFixed(2), "ms");

    ensureBibliographyLoaded(this.options.id.value, bibliographyPath, () => this.options.getBibliographyDirectory.value?.(), () => this.rerender());
    if (timing_debug) {const _t2 = performance.now();}
    const { citeMap } = scanCitations(scanText, getBibEntries(this.options.id.value), citationStyle);
    
    const citationsSignature = [...citeMap.entries()].map(([k, v]) => `${k}:${v.number}:${v.entry?.year}`).join("|");
    if (timing_debug) console.log("scanCitations:", (performance.now() - _t2).toFixed(2), "ms");

    const bibSignature = [
      bibliographyPath,
      fm?.["citation-style"],
      fm?.["citation-template"]
    ].join("|");

    // for headings numbering
    if (timing_debug) {const _t3 = performance.now();}
    const numberingSectionsActive = this.userSettings.value.find((s) => s.id === "number-headers")?.enabled ?? false;

    // The heading tree used for numbering, for the {toc} and for anchors is
    // read from the expanded text rather than from CodeMirror's syntax tree,
    // which knows nothing of included files: a heading brought in by an
    // include has to take its place in the sequence, and the headings that
    // follow it have to count it.
    //
    // The sidebar outline keeps using this.headings.value, the editor's own
    // tree. It writes back into the document when sections are dragged, and a
    // heading that is not in the document has no business being draggable.
    const hostLineStarts = lineStarts(this.text.value);
    const numberedHeadings = numberHeadings(nestHeadings(scanHeadingLines(scanText).map((h) => {
      const key = expansion.expanded ? expansion.lineOf[h.line - 1] : h.line;
      const included = key > hostLineCount;
      return {
        ...h,
        line: key,               // document line, or virtual for included content
        expandedLine: h.line,    // line in the text the scanners walk
        included,
        // pos identifies the anchor in the preview, it is not an editor
        // position: a real offset for a heading of this document, and a
        // distinct marker for one that exists only in an included file.
        pos: included ? `v${key}` : (hostLineStarts[key - 1] ?? 0),
      };
    })));

    // Two keyings of the same headings, because the two consumers address
    // different spaces: scanTargets walks the expanded text, while the
    // renderer works in document and virtual lines.
    const headingByLine = new Map();
    const headingByExpandedLine = new Map();
    (function collect(nodes) {
      for (const n of nodes) {
        const info = { number: n.number, isTitle: n.isTitle, text: n.text };
        headingByLine.set(n.line, info);
        headingByExpandedLine.set(n.expandedLine, info);
        if (n.children?.length) collect(n.children);
      }
    })(numberedHeadings);
    const headingMap = { byLine: headingByExpandedLine, active: numberingSectionsActive };
    const renderHeadingMap = { byLine: headingByLine, active: numberingSectionsActive };
    // The outline shows what the document reads, numbers included. Assigned
    // only when it differs, so the panel is not re-rendered on every keystroke.
    if (this.outlineHeadings) {
      const signature = JSON.stringify(numberedHeadings);
      if (signature !== this._lastOutlineSignature) {
        this._lastOutlineSignature = signature;
        this.outlineHeadings.value = numberedHeadings;
      }
    }

    // Map (number|text) → pos, used by markdownHeadings.js to set id="hpos-{pos}"
    // on headings that have no explicit (label)= anchor, and by TocDirective for href.
    const headingPosMap = new Map();
    (function buildPosMap(nodes) {
      for (const n of nodes) {
        if (!n.isTitle) headingPosMap.set(`${n.number ?? ""}|${n.text}`, n.pos);
        if (n.children?.length) buildPosMap(n.children);
      }
    })(numberedHeadings);
    if (timing_debug) console.log("headings, count:", this.headings.value.length, "temps:", (performance.now() - _t3).toFixed(2), "ms");

    if (timing_debug) {const _t4 = performance.now();}
    const scanned = scanTargets(scanText, numberingEnabled, headingMap);
    this.reportDuplicateLabels(scanned.duplicates, expansion);
    const { byLabel, targets } = scanned;
    const byLine = toDocumentLines(scanned.byLine);
    const refMap = { byLine, byLabel };
    if (timing_debug) console.log("scanTargets:", (performance.now() - _t4).toFixed(2), "ms");

    const sectionLabelsSignature = getSectionLabelsSignature(byLabel);
    // A {toc} renders the WHOLE document's heading tree, so the chunk holding
    // one has to be re-rendered whenever that tree changes anywhere. None of the
    // other signatures say so: they are built from labelled targets, and a plain
    // heading carries no label -- so adding or removing a section left the toc's
    // chunk untouched in the cache, and it went on showing the previous outline
    // with its previous numbers.
    //
    // Only the chunks that actually contain a table of contents depend on it.
    // Making every chunk depend on the heading tree would re-render the whole
    // document on each keystroke inside a title, which is what the chunking is
    // there to avoid.
    const headingTreeSignature = (() => {
      const parts = [];
      (function walk(nodes) {
        for (const node of nodes) {
          parts.push(`${node.level}:${node.number ?? ""}:${node.text}`);
          walk(node.children ?? []);
        }
      })(numberedHeadings);
      return parts.join("|");
    })();
    const numberedSignature = getNumberedSignature(byLabel);

    if (timing_debug) {const _t5 = performance.now();}
    // Declared once in the frontmatter, recognised in every chunk -- so
    // unlike the index, whose signature only the chunk holding {show-index}
    // needs, this one belongs in every chunk's hash: changing a definition
    // changes every page that uses the term.
    const abbreviations = readAbbreviations(fm);
    const abbreviationsSig = abbreviationsSignature(abbreviations);

    // Read from the expanded text, like the other scanners: a term marked in
    // an included file belongs in the index of the document that includes it.
    const index = scanIndex(scanText);
    const indexSig = indexSignature(index);

    // Read from the scan's own map, before its lines are brought back to the
    // document's numbering: the lists need the order and the captions, never
    // a line number, and a figure coming from an included file belongs in the
    // list of the document that includes it.
    // The same key the export reads, resolved the same way: the document's
    // frontmatter first, then the editor's setting. The list shown here is
    // then the list that will be printed.
    const floatLists = collectFloatLists(
      scanned.byLine,
      fm?.shortCaptions !== undefined ? fm.shortCaptions : appConfig.export?.shortCaptions,
    );
    const floatListsSig = floatListsSignature(floatLists);

    const { footnoteMap } = scanFootnotes(scanText);
    const footnotesSignature = [...footnoteMap.entries()].map(([l, i]) => `${l}:${i.number}:${i.content}`).join("|");
    if (timing_debug) console.log("scanFootnotes:", (performance.now() - _t5).toFixed(2), "ms");

    this.refMap = refMap; // exposed for external use (e.g. label resolution -> line in Inline mode)
    this.headingMap = renderHeadingMap; // same, for headings if necessary (document lines)
    this.citeMap = citeMap;
    this.footnoteMap = footnoteMap;
    this.citationTemplate = citationTemplate;
    this.kindLabel = kindLabel;
    this.numberingEnabled = numberingEnabled;
    this.sectionTitles = generatedTitles;
    this.bibArray = getBibEntries(this.options.id.value); //getBibEntries: () => getBibEntries(options.id.value)


    if (timing_debug) {const _t6 = performance.now();}
    let renderMs = 0
    let sanitizeMs = 0
    let cacheHits = 0
    // In slide mode the render chunks are the slides. That is not an
    // optimisation but the whole design: a slide is then one `<html-chunk>`,
    // the view is a stylesheet, and no node is ever moved -- which is what
    // keeps a cell's editor, its output and its kernel attachment alive while
    // the document is being typed. See markdown/slideCut.js.
    const slideMode = this.options.mode.value === "Slides";
    // Resolved here because this is where the effective frontmatter already
    // is, and kept on the instance for the view to read: a deck declares its
    // own geometry and type size, and the cut must use the same ones.
    this.slideSettings = resolveSlideSettings(fm, appConfig.slides);
    const realChunks = (slideMode
      ? splitTextForSlides(this.text.value, {
          cutAtHeading: this.slideSettings.cutAtHeading,
          marker: this.slideSettings.marker,
        })
      : this.text.value.split(/(?=\n#{1,3} )/g))
      .reduce((chunks, textChunk) => {
        const lastChunkIdx = chunks.length - 1;
        const lastChunk = chunks[lastChunkIdx];

        let startLine = 1;
        if (lastChunk) {
          if (lastChunkIdx == 0) startLine = lastChunk.startLine + lastChunk.text.split("\n").length;
          else startLine = lastChunk.startLine + lastChunk.text.trimLeft().split("\n").length;
        }
        const endLine = startLine + textChunk.trimStart().split("\n").length - 1;

        const MAX_CHUNK = 50_000;  // That's to limit chunks' size
        const fenceRegex = /^[`:~]{3}/gm;
        const unbalanced = countOccurences(lastChunk?.text, fenceRegex) % 2 != 0;
        if (unbalanced && lastChunk && lastChunk.text.length < MAX_CHUNK) {
          chunks[lastChunkIdx] = { text: lastChunk.text + textChunk, startLine: lastChunk.startLine, endLine };
        } else {
          chunks.push({ text: textChunk, startLine, endLine });
        }
        /*const fenceRegex = /^[`:~]{3}/gm;
        if (countOccurences(lastChunk?.text, fenceRegex) % 2 != 0) {
          chunks[lastChunkIdx] = { text: lastChunk.text + textChunk, startLine: lastChunk.startLine, endLine };
        } else {
          chunks.push({ text: textChunk, startLine, endLine });
        }*/
        return chunks;
      }, [])
      .map(({ text, startLine, endLine }, chunkId) => {
        const headingSignature = numberingSectionsActive ? "on" : "off";
        const tocSignature = TOC_DIRECTIVE_RE.test(text) ? headingTreeSignature : "";
        const indexDirSignature = INDEX_DIRECTIVE_RE.test(text) ? indexSig : "";
        const floatListSignature = FLOAT_LIST_DIRECTIVE_RE.test(text) ? floatListsSig : "";

        const hash = new IMurMurHash(
        //  `${text}\0${chunkId}\0${startLine}\0${macrosSignature}\0${headingSignature}\0${sectionLabelsSignature}\0${footnotesSignature}\0${citationsSignature}\0${numberingFrontmatter}`,
         `${text}\0${chunkId}\0${startLine}\0${macrosSignature}\0${bibSignature}\0${headingSignature}\0${sectionLabelsSignature}\0${footnotesSignature}\0${citationsSignature}\0${numberingSignature}\0${numberedSignature}\0${refDefsSignature}\0${pythonSpace}\0${tocSignature}\0${indexDirSignature}\0${floatListSignature}\0${abbreviationsSig}`,
        42,
        ).result();
        
        if (!(hash in chunkLookup)) {
          for (let l = startLine; l <= endLine; l++) {
            this.lineMap.delete(l);
          }
        }

      

        let html = chunkLookup[hash]?.html;
        if (html === undefined) {
          if (timing_debug) {const _r0 = performance.now();}
          const rendered = this.md.value.render(text, { chunkId,
                      startLine,
                      lineMap: this.lineMap,
                      view: this.editorView.value,
                      refMap,
                      includeMap,
                      hostLineCount,
                      virtualLineMap,
                      docutils: { targets },
                      headingMap: renderHeadingMap,
                      numberedHeadings,
                      headingPosMap,
                      footnoteMap,
                      citeMap, 
                      citationStyle,
                      citationTemplate,
                      kindLabel,
                      numberingEnabled,
                      sectionTitles: generatedTitles,
                      refDefs,
                      pythonSpace,
                      pythonSpaceLabel,
                      // Which spelling cuts: the renderer needs it too, or a
                      // `---` left free by the setting would still be marked
                      // as a cut and hidden by the slide stylesheet.
                      slideMarker: slideMode ? this.slideSettings.marker : "both",
                      // The index itself for {show-index}, and the anchors
                      // the {index} roles take in turn.
                      index,
                      indexIds: index.ids,
                      // The figures and tables of the document, for
                      // {list-of-figures} and {list-of-tables}.
                      floatLists,
                      abbreviations, });
          if (timing_debug) {const _r1 = performance.now();}
          html = sanitize(rendered);
          if (timing_debug) {
            renderMs += _r1 - _r0;
            sanitizeMs += performance.now() - _r1;}
        } else {
          cacheHits++;
        }
        
        /* const html =
          chunkLookup[hash]?.html ||
          sanitize(
            this.md.value.render(text, {
              chunkId,
              startLine,
              lineMap: this.lineMap,
              view: this.editorView.value,
              refMap,
              docutils: { targets },
              headingMap,
              footnoteMap,
              citeMap, 
              citationStyle,
              citationTemplate,
              kindLabel,
              numberingEnabled,
              refDefs,
            }),
          ); */

        // A slide's own settings, read from the commented block under its
        // marker. They are carried by the chunk element itself -- everything
        // a slide can override is a custom property its own rules already
        // read -- so there is nothing to apply afterwards, and the export and
        // the printed page inherit them without a line of code.
        const overrides = slideMode ? slideOverrides(text) : null;
        return {
          text,
          hash,
          id: chunkId,
          html,
          oldId: chunkLookup[hash]?.oldId,
          startLine,
          endLine,
          slideStyle: overrides ? slideStyle(overrides) : "",
          slideData: overrides ? slideFurnitureData(overrides) : {},
          // Read from the rendered html rather than from the source, so it
          // says what actually floats. Never in Slides mode: a slide's chunk
          // is a flex container, which contains its floats already, and the
          // rule that would apply here would undo the slide's own layout.
          hasFloat: !slideMode && (html.includes("float-left") || html.includes("float-right")),
        };
      });

      if (timing_debug) console.log(`chunks: ${realChunks.length}, hits: ${cacheHits}, render: ${renderMs.toFixed(0)}ms, sanitize: ${sanitizeMs.toFixed(0)}ms`);
      if (timing_debug) console.log("splitAndRender:", (performance.now() - _t6).toFixed(2), "ms");

    // The notes and the bibliography, appended after the last block of the
    // document. In a deck they are spread over as many slides as they need:
    // see `splitSectionForSlides`, which measures rather than counts. The
    // measurement is memoised on the key below -- what the section says, what
    // it is called, and the geometry it is laid out in -- so a keystroke
    // elsewhere in the document costs nothing.
    // Whether the deck declares a header and a footer, which the splitter needs
    // before the slide view has furnished anything.
    const furniture = {
      header: Boolean(this.slideSettings?.header),
      footer: Boolean(this.slideSettings?.footer),
    };
    const geometry = slideMode ? slideGeometryKey(this.preview.value, furniture) : "";
    const pushGenerated = (base, render) => {
      const key = `${base}\0${geometry}`;
      let pieces = this._generatedSplit?.[base]?.key === key ? this._generatedSplit[base].pieces : null;
      if (!pieces) {
        const html = render();
        pieces = slideMode ? splitSectionForSlides(html, this.preview.value, furniture) : [html];
        this._generatedSplit = { ...(this._generatedSplit ?? {}), [base]: { key, pieces } };
      }
      pieces.forEach((html, i) => {
        // The title is part of the key: these chunks are cached by their
        // content, and a title changed in the frontmatter changes neither the
        // notes nor the citations, so the cache would have handed back the
        // section with its old heading.
        const hash = `${key}\0${i}`;
        const lastChunk = realChunks[realChunks.length - 1];
        realChunks.push({
          text: "",
          hash,
          id: realChunks.length,
          html,
          oldId: chunkLookup[hash]?.oldId,
          startLine: (lastChunk?.endLine ?? 0) + 1,
          endLine: (lastChunk?.endLine ?? 0) + 1,
        });
      });
    };

    if (footnoteMap.size > 0) {
      pushGenerated(`footnotes-${footnotesSignature}\0${generatedTitles.footnotes}`, () =>
        renderFootnotesSection(footnoteMap, this.md.value, generatedTitles.footnotes),
      );
    }

    if (citeMap.size > 0) {
      const alreadyPlaced = realChunks.some((c) => c.html.includes('class="bibliography"'));
      if (!alreadyPlaced) {
        pushGenerated(`bibliography-${citationsSignature}\0${bibSignature}\0${generatedTitles.bibliography}`, () =>
          renderBibliographySection(citeMap, citationStyle, citationTemplate, this.md.value, generatedTitles.bibliography),
        );
      }
    }

    return realChunks;
}


  shiftLineMap(update) {
    if (update.startState.doc.lines === update.state.doc.lines) return;
    // Mutated in place: markdownMermaid keeps a reference to this map.
    const entries = [...this.lineMap];
    this.lineMap.clear();
    for (const [line, id] of entries) {
      if (line > update.startState.doc.lines) continue;
      const pos = update.changes.mapPos(update.startState.doc.line(line).from, 1, MapMode.TrackAfter);
      if (pos !== null) this.lineMap.set(update.state.doc.lineAt(pos).number, id);
    }
  }

  async copy() {
    this.renderText(true, true);
    const html = this.chunks.map((c) => c.html).join("\n");
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");
    doc.querySelectorAll("[data-line-id]").forEach((n) => n.removeAttribute("data-line-id"));
    // This removes spans added for source mapping purposes.
    doc.querySelectorAll("span").forEach((n) => {
      if (n.attributes.length === 0) {
        n.insertAdjacentHTML("afterend", n.innerHTML);
        n.remove();
      }
    });
    doc.querySelectorAll("[data-remove]").forEach((n) => n.remove());
    // The cached chunk HTML still has the markers, they are only stripped from the preview DOM.
    if (this.options.collapsibleHeadingMarker.value) doc.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach(stripFoldMarker);
    const sanitized = doc.body.innerHTML;

    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([sanitized], { type: "text/plain" }),
        "text/html": new Blob([sanitized], { type: "text/html" }),
      }),
    ]);
  }
}

const countOccurences = (str, pattern) => (str?.match(pattern) || []).length;

/** Trailing marker which makes a heading start folded, e.g. `## Section (^)`. */
export const FOLD_MARKER = /\s*\(\^\)\s*$/;

/** Edits the trailing text node, not `innerHTML`, to leave source mapping spans untouched. */
export function stripFoldMarker(heading) {
  let node = heading;
  while (node.lastChild) node = node.lastChild;
  if (node.nodeType === Node.TEXT_NODE) node.data = node.data.replace(FOLD_MARKER, "");
}

export function sanitize(unsafeHTML) {
  return purify.sanitize(unsafeHTML, {
    ADD_TAGS: ["foreignobject", "iframe"],
    ADD_ATTR: ["dominant-baseline", "target"],
    // Les libellés de Mermaid sont du HTML dans un <foreignObject> : sans cela, DOMPurify les supprime.
    HTML_INTEGRATION_POINTS: { foreignobject: true, "annotation-xml": true },

    ALLOWED_URI_REGEXP: /^(?:(?:https?|ftp|mailto|tel|blob|asset):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  });
}

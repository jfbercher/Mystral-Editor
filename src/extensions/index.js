import {
  lineNumbers,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  keymap,
  ViewPlugin,
} from "@codemirror/view";
import { Compartment, EditorSelection, EditorState, Facet, Prec } from "@codemirror/state";
import { EditorView } from "codemirror";
import { yCollab } from "y-codemirror.next";
import { markdown } from "@codemirror/lang-markdown";
import { indentWithTab, redo, history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import spellcheck from "./spellchecker";
import { commentExtension } from "../comments";
import { commentAuthoring } from "../comments/lineAuthors";
import {
  foldEffect,
  unfoldEffect,
  foldable,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
  bracketMatching,
  foldKeymap,
  HighlightStyle,
  forceParsing,
  foldCode, unfoldCode, foldAll, unfoldAll, toggleFold,
  indentService,
} from "@codemirror/language";
import { frontmatterFoldService, frontmatterFoldMemory } from "./frontmatterFold";
import { syncPreviewWithCursor } from "./syncDualPane";
import { syncScrollContinuously } from "./syncScrollContinuous.js";
import { pasteImage } from "./pasteImage.js";
import { pasteTable } from "./pasteTable.js";

/**
 * How the two panes follow each other, as one extension to put in a
 * compartment.
 *
 * Three states and two extensions: none at all, the preview going to the
 * caret when the caret moves, or the two panes staying level while either is
 * scrolled. The continuous one replaces the other rather than joining it --
 * two mechanisms scrolling the same pane is the one arrangement guaranteed
 * not to work -- which is why this is a choice made in one place and not two
 * conditions written side by side.
 */
export const scrollSyncExtension = ({ on, continuous, text, lastTyped }) => {
  if (!on) return [];
  return continuous ? syncScrollContinuously(text) : syncPreviewWithCursor(text, lastTyped);
};
import { cursorIndicator } from "./cursorIndicator";
import { yaml, yamlFrontmatter } from "@codemirror/lang-yaml";
import { ySync } from "./collab";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { lintKeymap } from "@codemirror/lint";
import { yamlLSPExtension } from "./yamlLSPExtension";
import { jsonLSPExtension } from "./jsonLSPExtension";
import { json } from "@codemirror/lang-json";
import { orphanFence, orphanFenceTheme } from "./orphanFence";
import { proofLabelCase, proofLabelCaseTheme } from "./proofLabelCase";
import { CollaborationClient } from "../collaboration";
import { inlinePreview } from "./inlinePreview";
import { Autolink, Strikethrough } from "@lezer/markdown";
import { checkboxParser, colonFencedCodeParser, customTransformsParser, roleParser, tableParser } from "./lezerMarkdownExtensions";
import { trackHeadings } from "./trackHeadings";
import { trackFoldedSections } from "./foldedSections.js";
import { programmaticFold } from "./foldAnnotation.js";
import { trackActiveSection } from "./activeSection";
import { highlightFocusedActiveLine } from "./activeLineHighlight";
import { classHighlighter, tags } from "@lezer/highlight";
import { loggerFacet } from "../logger";
import { FOLD_MARKER } from "../text";
import { criticHistory, criticMarkup, suggestMode } from "./criticMarkup";
import { codeBlockLanguages } from "./codeBlockLanguages";
import { python } from "@codemirror/lang-python";
import { mystCompletions } from "./mystCompletions";
import { mystComments } from "./mystComments";
import { caretFollowsTheClick } from "./focusClick";
import { bookmarks } from "./bookmarks.js";
import { syncScrollSlides } from "./syncScrollSlides.js";
import { joinLines } from "./joinLines.js";



const getRelativeCursorLocation = (view) => {
  const { from } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  return { line: line.number, ch: from - line.from };
};

const restoreCursorLocation = (view, location) => {
  if (location == undefined || location.line == undefined || location.ch == undefined) return;
  const lineNum = Math.min(view.state.doc.lines, location.line);
  const line = view.state.doc.line(lineNum);
  const pos = Math.min(view.state.doc.length, line.from + location.ch);
  view.dispatch({
    selection: { anchor: pos, head: pos },
    scrollIntoView: true,
  });
};

export const folded = (update) => update.transactions.some((t) => t.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)));

/** Marks folds which the editor performs on its own, so that they are not treated as user actions. */
export { programmaticFold } from "./foldAnnotation.js";
export const collabClientFacet = Facet.define();

const syntaxHighlight = HighlightStyle.define([
  { tag: [tags.heading, tags.strong], fontWeight: "bold" },
  { tag: [tags.link, tags.url], textDecoration: "underline", color: "var(--accent-dark)" },
  { tag: tags.macroName, color: "var(--accent-dark)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.meta, color: "darkgrey" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.keyword, color: "#708" },
  { tag: tags.literal, color: "#164" },
  { tag: tags.string, color: "var(--string-fg)" },
  { tag: tags.deleted, background: "var(--deleted-bg)", textDecoration: "line-through" },
  { tag: tags.inserted, background: "var(--inserted-bg)", textDecoration: "underline" },
  { tag: [tags.regexp, tags.escape, tags.special(tags.string)], color: "#e40" },
  { tag: tags.definition(tags.variableName), color: "#00f" },
  { tag: tags.local(tags.variableName), color: "#30a" },
  { tag: tags.typeName,                    color: "#085" },
  { tag: tags.className, color: "#167" },
  { tag: tags.special(tags.variableName), color: "#256" },
  { tag: tags.definition(tags.propertyName), color: "var(--accent-dark)" },
  { tag: tags.comment, color: "var(--comment-fg, #6a737d)", fontStyle: "italic" },
  { tag: tags.invalid, color: "#f00" },
  // ── Tokens Python (et autres langages) non couverts ci-dessus ────────────
  { tag: tags.number,                       color: "var(--tok-number)" },
  { tag: [tags.bool, tags.null],            color: "var(--tok-bool)" },
  { tag: tags.self,                         color: "var(--tok-self)" },
  { tag: tags.function(tags.variableName),  color: "var(--tok-function)" },
  { tag: tags.function(tags.propertyName),  color: "var(--tok-function)" },
  { tag: tags.atom,                         color: "var(--tok-atom)" }, // decorators @…
  { tag: tags.propertyName,                 color: "var(--tok-property)" }, // obj.attr
  { tag: tags.variableName,                 color: "var(--tok-property)" }, // identifiers (e.g. module names after import)
  { tag: tags.namespace,                    color: "var(--tok-classname)" }, // module namespaces
  { tag: tags.operator,                     color: "var(--tok-operator)" },
]);

export const lineNumbersCompartment = new Compartment();

/**
 * A directive's options are not code, whatever parses them.
 *
 * The body of a `{code-cell}` fence is handed to the Python parser whole, for
 * the highlighting -- and that body includes the directive's own option lines,
 * which are not Python. The parser recovers from them as best it can, and
 * while it is recovering it believes itself inside an unfinished construct:
 * pressing Enter after `:label: refcode` then indented the new line by one
 * unit, as a continuation. Which options were affected looked arbitrary and
 * was not: the `%` of `:figwidth: 30%` and the `]` of `:params: a=[1, 2]` end
 * the recovery, so the lines after them behaved while the lines before did
 * not.
 *
 * Python cannot be blamed for failing to parse what is not Python. So the
 * question is answered before it reaches the parser: a line that follows a
 * directive option takes that option's own indentation -- which is what the
 * options being a vertical list at one level means. `undefined` elsewhere, so
 * every other line is left to the language, and `null` is never returned: it
 * would mean "no indentation at all" and stop the chain.
 */
const DIRECTIVE_OPTION = /^([ \t]*):[\w-]+:/;
const directiveOptionIndent = Prec.high(
  indentService.of((cx, pos) => {
    // Two positions reach here. Pressing Enter asks for the indentation at the
    // caret, which is still on the option line -- the break is only simulated.
    // Indenting an existing line asks at its start, and what matters is then
    // the line above it.
    const here = cx.state.doc.lineAt(pos);
    const onThisLine = DIRECTIVE_OPTION.exec(here.text);
    if (onThisLine && pos >= here.to) return onThisLine[1].length;
    const above = here.number > 1 ? DIRECTIVE_OPTION.exec(cx.state.doc.line(here.number - 1).text) : null;
    return above ? above[1].length : undefined;
  }),
);

export class ExtensionBuilder {
  constructor(base = []) {
    this.important = [EditorState.lineSeparator.of("\n")];
    this.base = [...base];
    this.extensions = ExtensionBuilder.defaultPlugins();
    this.extensions.push(frontmatterFoldService, frontmatterFoldMemory);
  }

  static basicSetup() {
    return new ExtensionBuilder([
      foldGutter({
        markerDOM: (open) => {
          const marker = document.createElement("span");
          marker.className = "cm-foldMarker";
          marker.dataset.fold = open ? "open" : "closed";
          marker.title = open ? "Fold line" : "Unfold line";
          // Folding is handled on `click`, so suppressing the focus shift here is safe. Without it
          // the editor blurs and refocuses, and inline mode rerenders the line under the cursor.
          marker.addEventListener("mousedown", (ev) => ev.preventDefault());
          return marker;
        },
      }),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      directiveOptionIndent,
      indentOnInput(),
      bracketMatching(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightSelectionMatches(),
      // Avant les gestionnaires de CodeMirror, et c'est tout l'intérêt : voir
      // focusClick.js, qui explique pourquoi un clic de retour dans l'éditeur
      // sélectionnait une zone entière.
      caretFollowsTheClick,
      keymap.of([...historyKeymap, ...searchKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap]),
    ]);
  }

/** Directives whose body is code, and may therefore carry a language. */
  static CODE_DIRECTIVES = new Set(["code", "code-block", "code-cell", "literalinclude"]);

  static codeLanguage(name) {
    // Normalize directive info strings like "{code-cell} python" or "{code-cell}"
    let lang = name.trim();
    const directiveMatch = lang.match(/^\{([^}]*)\}(?:\s+(\S+))?/);
    if (directiveMatch) {
      // Only a directive whose body is code may name a language. Anything else
      // -- an admonition, a figure, a theorem -- holds prose. Only code blocks are now
      // colored as pyhton code. 
      // A concern is that  lang-markdown cuts the info string at
      // the first space before calling this (getCodeParser: /\S*/), so what the actual
      // parameter is never passed away and we do not know what is the real language.
      // Therefore code is highlighted as python which if the only supprted language now, 
      // but a development is in order later if we need to support more. 
      const directive = directiveMatch[1].trim().toLowerCase();
      if (!ExtensionBuilder.CODE_DIRECTIVES.has(directive)) return undefined;
      lang = directiveMatch[2] || directive;
    }
    lang = lang.split(/\s+/)[0].toLowerCase();

    if (lang === "yaml") return yaml().language;
    // "code" and "code-block" are here because their own language cannot reach us
    // (see above): Python is the one this editor runs, and it is what they were
    // highlighted as before. "literalinclude" is left out -- its argument is a
    // path to anything at all.
    if (lang === "python" || lang === "ipython3" || lang === "code-cell" || lang === "code" || lang === "code-block")
      return python().language;
  }

  static defaultPlugins() {
    return [
      EditorView.lineWrapping,
      highlightSpecialChars(),
      drawSelection(),
      syntaxHighlighting(classHighlighter),
      syntaxHighlighting(syntaxHighlight),
      highlightFocusedActiveLine,
      keymap.of(defaultKeymap),
      keymap.of([indentWithTab, { key: "Mod-Z", run: redo }]),
    ];
  }

  useLanguage(lang, transforms) {
    const transformParser = customTransformsParser(transforms);
    if (lang === "markdown") {
      const md = markdown({
        codeLanguages: ExtensionBuilder.codeLanguage,
        addKeymap: true,
        extensions: [Autolink, Strikethrough, colonFencedCodeParser, checkboxParser, tableParser, roleParser, transformParser],
      });
      this.extensions.push(yamlFrontmatter({ content: md.language }), md);
      // this.extensions.push(md.language.data.of({ commentTokens: { line: "%" } }));
    } else if (lang === "json") {
      this.extensions.push(json());
    } else if (lang === "yaml") {
      this.extensions.push(
        yaml({
          extensions: [transformParser],
        }),
      );
    } else {
      console.warn(`Unsupported language string in argument to useLanguage(): ${lang}.`);
    }
    return this;
  }


  /**
   * Underline a closing fence that closes nothing -- the symptom of a nesting
   * written with equal fence lengths. See orphanFence.js.
   */
  useOrphanFenceCheck() {
    this.extensions.push(orphanFence, orphanFenceTheme);
    return this;
  }

  /**
   * Underline a label of the proof family that is not all lowercase: mystmd
   * lowercases it in an export while the references to it keep their case.
   * A workaround for an upstream bug; see proofLabelCase.js.
   */
  useProofLabelCaseCheck() {
    this.extensions.push(proofLabelCase, proofLabelCaseTheme);
    return this;
  }

  useMystCompletions(providers) {
    this.extensions.push(mystCompletions(providers));
    return this;
  }

  useMystComments() {
    this.extensions.push(mystComments());
    return this;
  }

  /**
   * Bookmarks: a gutter and three keys. Markdown only, because a bookmark is
   * written as a MyST comment and a configuration file has no such thing.
   */
  /**
   * Source and slides in step, while a deck is being prepared. Always on in
   * that mode: both panes are there precisely to be read together.
   */
  useSlidesScrollSync(text) {
    this.extensions.push(syncScrollSlides(text));
    return this;
  }

  /**
   * Put back together the lines a PDF broke, on the selection or on the
   * paragraph the caret is in. Markdown only: the rule is made of markdown
   * structure, and a configuration file has none.
   */
  useJoinLines() {
    this.extensions.push(joinLines());
    return this;
  }

  useBookmarks() {
    this.extensions.push(bookmarks());
    return this;
  }

  useFoldKeys() {
    this.extensions.push(
      Prec.high(
        keymap.of([
          { key: "Ctrl-Shift-ArrowLeft", run: foldCode, preventDefault: true },
          { key: "Ctrl-Shift-ArrowRight", run: unfoldCode, preventDefault: true },
          { key: "Ctrl-Shift-ArrowUp", run: foldAll, preventDefault: true },
          { key: "Ctrl-Shift-ArrowDown", run: unfoldAll, preventDefault: true },
          { key: "Ctrl-Shift-Space", run: toggleFold, preventDefault: true },
        ]),
      ),
    );
    return this;
  }

  useAppKeymap(bindings) {
    if (!bindings?.length) return this;
    this.base.push(Prec.high(keymap.of(bindings)));
    return this;
  }

  useLineNumbers() {
    this.base.unshift(lineNumbersCompartment.of(lineNumbers()));
    return this;
  }

  /** Keeps text.lineMap in step with every document change, before the plugins added after this one read it. */
  useLineMap(text) {
    this.extensions.push(
      ViewPlugin.define(() => ({
        update(update) {
          if (update.docChanged) text.shiftLineMap(update);
        },
      })),
    );
    return this;
  }

  disable(keys) {
    this.base.push(Prec.highest(keymap.of(keys.map((key) => ({ key, run: () => true })))));
    return this;
  }

  addUpdateListener(f) {
    this.extensions.push(EditorView.updateListener.of(f));
    return this;
  }

  useSpellcheck(opts) {
    this.extensions.push(spellcheck(opts));
    return this;
  }

  useCompartment(compartment, opts) {
    this.extensions.push(compartment.of(opts));
    return this;
  }

  useComments({ ycomments }) {
    this.important.push(commentExtension(ycomments));
    return this;
  }

  useRemoveSelectionOnBlur() {
    this.extensions.push(
      EditorView.domEventHandlers({
        blur(_, /** @type {EditorView} */ view) {
          const head = view.state.selection.main.head;

          // It is not possible to dispatch a CodeMirror update during an update listener. Putting the dispatch in a setTimeout with timeout ms set to 0 circumvents this.
          setTimeout(() => {
            view.dispatch({
              selection: EditorSelection.create([EditorSelection.range(head, head)]),
            });
          }, 0);
        },
      }),
    );

    return this;
  }

  showCommentLineAuthors(lineAuthors) {
    this.important.push(commentAuthoring(lineAuthors));
    return this;
  }

  useReadonly() {
    this.extensions.push(EditorState.readOnly.of(true));
    return this;
  }

  useDefaultHistory() {
    this.base.push(history());
    return this;
  }

  usePasteImage({ options }) {
    this.extensions.push(pasteImage({ options }));
    return this;
  }

  usePasteTable() {
    this.extensions.push(pasteTable());
    return this;
  }

  useSyncPreviewWithCursor({ text, lastTyped }) {
    this.extensions.push(syncPreviewWithCursor(text, lastTyped));
    return this;
  }

  useCursorIndicator({ text }) {
    this.extensions.push(cursorIndicator(text));
    return this;
  }

  /**
   * @param {{ collabClient: CollaborationClient, editorView: EditorView }}
   */
  useCollaboration({ collabClient, editorView }) {
    const collab = yCollab(collabClient.ytext, collabClient.provider.awareness, { undoManager: collabClient.undoManager });
    collab[1] = ySync;
    this.extensions.push(collab);
    this.extensions.push(collabClientFacet.of(collabClient));

    if (collabClient.undoManager) {
      collabClient.undoManager.on("stack-item-added", (event) => {
        event.stackItem.meta.set("cursor-location", getRelativeCursorLocation(editorView.value));
      });
      collabClient.undoManager.on("stack-item-popped", (event) => {
        restoreCursorLocation(editorView.value, event.stackItem.meta.get("cursor-location"));
      });

      this.extensions.push(
        keymap.of([
          { key: "Mod-z", run: () => collabClient.undoManager.undo(), preventDefault: true },
          { key: "Mod-y", run: () => collabClient.undoManager.redo(), preventDefault: true },
          { key: "Mod-Z", run: () => collabClient.undoManager.redo(), preventDefault: true },
        ]),
      );
    }
    return this;
  }

  // This is added due to a bug with Chrome and Codemirror, where folding a section will sometimes scroll to that section.
  useFixFoldingScroll(focusScroll) {
    this.extensions.push(
      EditorState.transactionFilter.of((tr) => {
        if (tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect))) {
          focusScroll.current = window.scrollY;
        }
        return tr;
      }),
      EditorView.updateListener.of((update) => {
        if (!folded(update) || focusScroll.current == null) return;
        window.scrollTo({ top: focusScroll.current });
        focusScroll.current = null;
      }),
    );

    return this;
  }

  /** @param {(b: ExtensionBuilder) => ExtensionBuilder} extender  */
  if(condition, extender) {
    if (condition) {
      return extender(this);
    }
    return this;
  }

  useMoveCursorAfterFold() {
    this.extensions.push(
      EditorState.transactionFilter.of((tr) => {
        if (tr.effects.some((e) => e.is(foldEffect))) {
          const { from, to } = tr.effects[0].value;
          const { head } = tr.startState.selection.main;
          if (head >= from && head <= to) {
            tr.selection = EditorSelection.create([EditorSelection.range(from, from)]);
          }
        }

        return tr;
      }),
      EditorView.updateListener.of((update) => {
        if (!folded(update)) return;
        // Folds done on startup would otherwise make the editor steal focus as soon as it loads.
        if (update.transactions.some((tr) => tr.annotation(programmaticFold))) return;
        update.view.focus();
      }),
    );
    return this;
  }

  useYamlLSPExtension(schema, editorView, linter, lang) {
    if (lang !== "markdown" && lang !== "yaml") {
      console.warn(`Unsupported language string in argument to useLanguage(): ${lang}.`);
      return this;
    }

    this.extensions.push(yamlLSPExtension(schema, editorView, linter, lang));
    return this;
  }

  useJsonLSPExtension(schema, editorView, linter) {
    this.extensions.push(jsonLSPExtension(schema, editorView, linter));
    return this;
  }

  useCodeBlockLanguages(editorView, linter) {
    this.extensions.push(codeBlockLanguages(editorView, linter));
  return this;
}

  useInlinePreview(text, options) {
    this.extensions.push(inlinePreview(text, options));
    return this;
  }

  useTrackHeadings(headings) {
    this.extensions.push(trackHeadings(headings));
    return this;
  }

  useTrackFoldedSections(foldedSections) {
    this.extensions.push(trackFoldedSections(foldedSections));
    return this;
  }

  useTrackActiveSection(headings, activeSection) {
    this.extensions.push(trackActiveSection(headings, activeSection));
    return this;
  }

  useExceptionSink(error) {
    this.extensions.push(
      EditorView.exceptionSink.of((e) => {
        if (error.value) return;
        const err = e instanceof Error ? e : new Error(e.toString());
        console.error(err);
        error.value = { src: "exceptionSink", error: err };
      }),
    );
    return this;
  }

  useLogger(logger) {
    this.extensions.push(loggerFacet.of(logger));
    return this;
  }

  useCmDarkTheme() {
    this.extensions.push(EditorView.darkTheme.of(true));
    return this;
  }

  useCriticMarkup() {
    this.extensions.push([criticMarkup, criticHistory]);
    return this;
  }

  useSuggestMode() {
    this.extensions.push(suggestMode);
    return this;
  }

  create() {
    return [...this.important, ...this.base, ...this.extensions];
  }
}

/** This function folds all top level syntax nodes, while skiping a number of them defined by the `skip` parameter */
export function skipAndFoldAll(/** @type {EditorView} */ view, skip = 0) {
  let { state } = view;
  let effects = [];
  let nProcessedFoldables = 0;
  for (let pos = 0; pos < state.doc.length; ) {
    let line = view.lineBlockAt(pos),
      range = foldable(state, line.from, line.to);
    if (range && nProcessedFoldables >= skip) {
      effects.push(foldEffect.of(range));
    }
    pos = (range ? view.lineBlockAt(range.to) : line).to + 1;
    if (range) nProcessedFoldables++;
  }
  if (effects.length) view.dispatch({ effects, annotations: programmaticFold.of(true) });
}

/** Folds any ATX heading line ending in `(^)` (e.g. `## Section (^)`), so it starts collapsed.
 * Runs once, at editor creation, same timing as `skipAndFoldAll`/`unfoldedHeadings` above.
 *
 * `foldable()` reads a cached parse tree that, this soon after editor creation, may not have
 * reached a marker deep in a large document yet. `forceParsing` parses forward and resyncs that
 * cache (bounded to 300ms — a one-time cost at editor open, not a per-keystroke one), so the
 * plain `foldable()` lookup below then sees a complete tree. */
export function foldMarkedHeadings(/** @type {EditorView} */ view) {
  forceParsing(view, view.state.doc.length, 300);

  const { state } = view;
  const effects = [];
  for (let lineNo = 1; lineNo <= state.doc.lines; lineNo++) {
    const line = state.doc.line(lineNo);
    if (!/^#{1,6}\s/.test(line.text) || !FOLD_MARKER.test(line.text)) continue;
    const range = foldable(state, line.from, line.to);
    if (range) effects.push(foldEffect.of(range));
  }
  if (effects.length) view.dispatch({ effects, annotations: programmaticFold.of(true) });
}

import { useContext, useRef } from "preact/hooks";
import { EditorView } from "codemirror";
import { EditorState } from "@codemirror/state";
import styled, { css } from "styled-components";
import { ExtensionBuilder, scrollSyncExtension, skipAndFoldAll, foldMarkedHeadings } from "../extensions";
import { YCommentsParent } from "./Comment";
import commentIcon from "../icons/comment.svg?raw";
import { MystState } from "../mystState";
import { userExtensionsCompartment, scrollSyncCompartment } from "./Settings";
import { useSignalEffect } from "@preact/signals";
import { FoldChevron, MdStyles } from "./Preview";
import { Logger } from "../logger";
import { foldFrontmatter, shouldFoldFrontmatter } from "../extensions/frontmatterFold.js";
import { useSpellcheckLanguage, storedDictionary } from "../extensions/spellchecker.js";

let timing_debug = false;

const CodeEditor = styled.div`
  border-radius: var(--border-radius);
  background: ${(props) => (props.$mode != "Inline" ? "var(--editor-bg)" : "var(--panel-bg)")};
  font-family: monospace;
  font-size: 16px;
  resize: none;
  border: 0;
  padding: 20px;
  box-sizing: border-box;
  height: 100%;
  scrollbar-width: thin;
  overflow-y: auto;
  overscroll-behavior: contain;
  position: relative;
  box-shadow: inset 0px 0px 4px var(--box-shadow);

  .cm-editor .cm-gutters {
    background-color: ${(props) => (props.$mode != "Inline" ? "var(--editor-bg)" : "var(--panel-bg)")};
    border-right: 1px solid var(--border);
  }

  .comment-gutter-icon {
    height: 17px;
    width: 17px;
    cursor: pointer;
  }

  .comment-image {
    position: absolute;
    display: inline;
    background-image: url("data:image/svg+xml;charset=UTF-8,${() => encodeURIComponent(commentIcon)}");
    filter: invert(var(--icon-invert));
    background-repeat: no-repeat;
  }

  .comment-box {
    width: 95%;
    display: flex;
    margin: 0px;
    padding: 0px;
  }

  .comment-box-hidden {
    position: absolute;
    pointer-events: none;
    margin-top: -5px;
  }

  @media print {
    & {
      display: none;
    }
  }

  .cm-editor .cm-ySelectionInfo {
    font-size: 10px;
    padding: 4px 8px;
    border-top-left-radius: 10px;
    border-top-right-radius: 10px;
    border-bottom-right-radius: 10px;
    font-family: "Lato";
    font-weight: 600;
    transition: none;

    &.active {
      opacity: 1;
    }
  }

  .cm-ySelectionCaretDot {
    transition: none;
    &:has(+ .active) {
      transform: scale(0);
    }
  }

  .cm-widgetBuffer {
    margin-bottom: 0;
  }

  .cm-yLineSelection {
    margin: 0 2px 0 0px;
  }

  .cm-editor {
    outline: 0;
  }

  .cm-scroller {
    overflow: visible;
  }

  .cm-error {
    text-decoration: underline var(--error-bg) 2px;
  }

  .cm-link {
    color: var(--accent-dark);

    .cm-error {
      text-decoration: unset;
    }

    .ͼ6.ͼ5 {
      color: unset;
    }
  }

  .cm-mono {
    color: var(--accent-dark);
  }

  [title="Fold line"] {
    user-select: none;
  }

  .cm-panels-bottom {
    z-index: 3;
  }

  :not(.cm-focused) > .cm-scroller > .cm-selectionLayer .cm-selectionBackground {
    background: transparent;
  }

  .cm-editor.cm-focused {
    outline: none;
  }

  .cm-gutterElement {
    color: var(--editor-gutter-fg);
  }

  /* Rendered blocks are much taller than a line of text, which leaves the number stranded at the
     top of them. CodeMirror sizes every gutter element to its line block, so centering is enough. */
  ${(props) =>
    props.$mode === "Inline" &&
    css`
      .cm-lineNumbers .cm-gutterElement {
        display: flex;
        align-items: center;
        justify-content: flex-end;
      }
    `}

  .cm-foldGutter {
    margin-right: 5px;

    /* Larger than the chevrons drawn in the preview: this one is a target to
       click, in a narrow gutter, and the 4px box it used to be was hard to see
       and harder to hit. */
    .cm-foldMarker {
      ${FoldChevron}
      width: 16px;
      height: 100%;
      opacity: 0.85;

      &:hover {
        opacity: 1;
      }

      &::before {
        width: 7px;
        height: 7px;
        border-right-width: 2px;
        border-bottom-width: 2px;
      }
    }

    .cm-foldMarker[data-fold="closed"]::before {
      transform: rotate(-45deg) translate(-1.25px, -1.25px);
    }
  }

  .cm-line {
    padding-left: 11px;
  }

  .cm-activeLine:not(.comment-wrapper *) {
    position: relative;

    &::before {
      content: "";
      display: block;
      width: 5px;
      height: 100%;
      position: absolute;
      z-index: 200;
      background-color: var(--accent);
      transform: translateX(-11px);
    }
  }

  .cm-tooltip-hover {
    padding: 10px;

    & *:first-child {
      margin-top: 0;
    }

    & *:last-child {
      margin-bottom: 0;
    }
  }

.cm-inline-rendered-md {
  &:not(&.inline-custom-styles) {
    all: initial;
    display: inline-block;
    /* The inset is padding, not margin: with width 100%, a horizontal margin
       adds to the width instead of being taken out of it, so the widget stuck
       out on the right by the sum of the two. Padding is inside the 100%
       because of border-box below, and it is the same 1em the source line uses,
       so a block does not shift when it switches between rendered and source. */
    padding: 0 1em;
    /* Measured, not relative: 100% here would be 100% of cm-content, whose own
       width is set by its widest child, so one unshrinkable block would re-wrap
       every other one. pinContentWidth publishes the real available width; the
       fallback only applies before the first measurement. */
    width: var(--myst-inline-width, 100%);
    vertical-align: top;
    box-sizing: border-box;
    color: inherit;
    font-family: "Lato";
    font-size: 16px;
    word-break: inherit;

    :is(h1, h2, h3, h4, h5, h6) {
      padding-bottom: 1em;
    }

    /* What cannot narrow scrolls inside its own block instead of pushing the
       block -- and with it the whole content -- wider than the pane. */
    :is(table, pre, .code-cell-host) {
      max-width: 100%;
      overflow-x: auto;
    }
  }

    ${MdStyles}

    aside.admonition {
      margin-bottom: 0;
    }

    /* The horizontal inset is applied once, by the widget above (Children get
       none, whatever their depth).
       (Custom directives are wrapped in a div too, hence the second selector.) */
    & > *,
    & > div > * {
      margin: 0 !important;
    }

    & aside.admonition,
    & details.admonition,
    & figure,
    & table,
    & .pyodide-wrapper {
      margin-bottom: var(--inline-block-gap, 0.75em) !important;
      margin-top: var(--inline-block-gap, 0.5em) !important;
    }

    & table {
      word-break: normal;
      overflow-wrap: break-word;
    }
  }

  /* Active inline block shown as source — match Source mode monospace. */
  .cm-line.cm-inline-source-line,
  .cm-line.cm-inline-source-line * {
    font-family: monospace !important;
    font-size: 14px !important;
    line-height: 1.3em !important;
  }

  /* On the descendants only. An inline-block span would be sized against the
     whole line instead of the space left in the row, so it would move down as a
     whole and break the text early. */
  .cm-line.cm-inline-source-line * {
    display: inline !important;
  }

  /* Line up the source with the 1em inset of the rendered widgets, so that a
     block does not jump sideways when it switches to source. */
  .cm-line.cm-inline-source-line {
    padding-left: 1.5em !important;
    padding-right: 2em !important;
  }

  /* The cm-inline-source-multiline class is still set in inlinePreview.js. It
     used to re-enable display:block for a multi-line block, whose lines were
     otherwise laid side by side on a single row with the gutter still numbering
     each of them. Every source line is a block again, so the class no longer
     carries a rule; it is left as a hook for custom CSS. */

  .cm-editor .cm-lintRange-error {
    background-image: none;
    text-decoration: underline var(--error-bg) 2px;
  }

  .cm-editor .cm-diagnostic-error {
    border-left: 5px solid var(--error-bg);
  }

  /*
   * A tooltip follows the theme, which it did not: CodeMirror's base theme
   * paints .cm-tooltip a light grey and that rule knows nothing about the
   * editor being in dark mode, while the text inside inherits --char-col and
   * turns white. White on light grey, which is how this was noticed. The
   * colours are named here for the panel itself and for the documentation
   * pane beside a completion list; the completion list's own rule already
   * carries them, in MystStyles.js, and is left alone.
   */
  .cm-editor .cm-tooltip {
    max-width: min(90vw, 600px);
    background-color: var(--panel-bg);
    color: var(--char-col);
    border: 1px solid var(--border);

    a {
      color: var(--accent-dark);
    }
  }

  /* The documentation panel beside the completion list, same treatment. */
  .cm-editor .cm-completionInfo {
    background-color: var(--panel-bg);
    color: var(--char-col);
    border: 1px solid var(--border);
  }

  .cm-critic-widget {
    display: inline-flex;
    align-items: center;
    margin-left: 4px;
    transform: translateY(2px);

    button {
      padding: 0;
      border: none;
      background: transparent;
      cursor: pointer;
      height: 16px;

      img {
        width: 16px;
        height: auto;
      }
    }
  }

  .cm-critic-meta {
    color: darkgray;
  }

  .cm-critic-ins {
    background: var(--inserted-bg);
    text-decoration: underline;
  }

  .cm-critic-del {
    background: var(--deleted-bg);
    text-decoration: line-through;
  }
`;

const CodeMirror = () => {
  const { editorView, options, collab, userSettings, linter, text, headings, foldedSections, activeSection, error, suggestMode } = useContext(MystState);
  const logger = useContext(Logger);
  const editorMountpoint = useRef(null);
  const focusScroll = useRef(null);
  const lastTyped = useRef(null);
  const renderTimer = useRef(null);

  // The spell checker follows the document. The dictionary is held in a
  // compartment, so changing language reconfigures the editor in place rather
  // than rebuilding it -- and a document that declares none falls back to the
  // configured default. Asked for again on every change, which is cheap: a
  // dictionary is loaded once and kept.
  // The choice made in the status bar is remembered per file, so it has to be
  // read again whenever the tab changes file -- on open, and on save-as.
  useSignalEffect(() => {
    options.dictionaryOverride.value = storedDictionary(options.filePath.value);
  });

  useSignalEffect(() => {
    const view = editorView.value;
    const opts = options.spellcheckOpts.value;
    const declared = text.language.value;
    const chosen = options.dictionaryOverride.value;
    if (!view || !opts) return;
    // The declared language first, the configured default behind it: a
    // document asking for a dictionary nobody installed is still checked,
    // rather than silently checked in nothing.
    //
    // Said while it happens: a dictionary is a megabyte to fetch and parse,
    // seconds on a cold start, and until it lands nothing is underlined --
    // which looks exactly like a document with no mistakes. The status bar
    // shows the wait rather than an empty space.
    options.activeDictionary.value = { name: options.activeDictionary.peek().name, loading: true };
    // In order: what the reader chose here, what the document declares, what
    // the configuration sets. Each is a fallback for the one before it, so a
    // choice that names a dictionary nobody installed still ends up checked.
    useSpellcheckLanguage(view, [chosen, declared, opts.dict], opts.dictionaryPath)
      .then((name) => {
        if (view.destroyed) return;
        options.activeDictionary.value = { name, loading: false };
      })
      .catch((err) => {
        console.warn("[spellcheck] the dictionary could not be loaded:", err?.message ?? err);
        options.activeDictionary.value = { name: null, loading: false };
      });
  });

  useSignalEffect(() => {
    if (!options.collaboration.value.enabled || (collab.value.ready.value && !error.value)) return;
    editorView.value?.destroy();

    const view = new EditorView({
      root: options.parent,
      state: EditorState.create({
        doc: text.text.peek(),
        extensions: ExtensionBuilder.basicSetup().useLanguage(options.language.value, options.transforms.value).useReadonly().create(),
      }),
      parent: editorMountpoint.current,
    });
    view.dom.style.opacity = "0.5";

    collab.value?.ycomments?.registerCodeMirror(view);

    return () => {
      view.destroy();
    };
  }); 

  useSignalEffect(() => {
    const userExtensions = userSettings.value.filter((s) => s.enabled && s.extension).map((s) => s.extension);
    editorView.value?.dispatch?.({
      effects: [
        userExtensionsCompartment.reconfigure(userExtensions),
        // The one setting that chooses an extension rather than adding one.
        scrollSyncCompartment.reconfigure(
          scrollSyncExtension({
            on: options.syncScroll.value && options.mode.value === "Both",
            continuous: userSettings.value.find((s) => s.id === "scroll-sync-continuous")?.enabled ?? false,
            text,
            lastTyped,
          }),
        ),
      ],
    });
  });

  useSignalEffect(() => {
    if (options.collaboration.value.enabled) {
      if (!collab.value.ready.value || error.value) return;

      if (collab.value.ytext.toString().length === 0 && options.initialText.peek().length > 0) {
        console.warn("[Collaboration] Remote state is empty, overriding with local state");
        text.text.value = options.initialText.peek();
        collab.value.ydoc.transact(() => {
          collab.value.ytext.insert(0, options.initialText.peek());
          const metaMap = collab.value.ydoc.getMap("meta");
          metaMap.set("initial", true);
        });
      }

      text.text.value = collab.value.ytext.toString();
      collab.value.ytext.observe((ev, tr) => {
        if (!tr.local) return;
        lastTyped.current = performance.now();
      });
    }
const tA = performance.now();
    const startState = EditorState.create({
      root: options.parent,
      doc: options.collaboration.value.enabled ? collab.value.ytext.toString() : text.text.peek(),
      extensions: ExtensionBuilder.basicSetup()
        .useLanguage(options.language.value, options.transforms.value)
        .useLineNumbers()
        .useCompartment(userExtensionsCompartment, [])
        // Prose only: a configuration file has no prose to check, and underlining
        // every key as a misspelling is noise in the one place where a red line
        // ought to mean the key does not exist.
        .if(options.language.value === "markdown", (b) => b.useSpellcheck(options.spellcheckOpts.value))
        .if(options.collaboration.value.enabled, (b) => {
          return b.useCollaboration({ collabClient: collab.value, editorView });
        })
        .if(!options.collaboration.value.enabled, (b) => b.useDefaultHistory())
        .if(options.collaboration.value.commentsEnabled, (b) => b.useComments({ ycomments: collab.value.ycomments }))
        .addUpdateListener((update) => {
          if (!update.docChanged) return;
          // Apply every update immediately — coalescing this with the text sync dropped
          // intermediate line shifts and broke dual-pane cursor/preview sync.
          text.shiftLineMap(update);
          clearTimeout(renderTimer.current);
          /*renderTimer.current = setTimeout(() => {
            text.text.value = view.state.doc.toString();
          });*/
          const delay = view.state.doc.length > 200000 ? 400 : 120;
          renderTimer.current = setTimeout(() => { 
            text.text.value = view.state.doc.toString();
           }, delay);
        })
        // Before everything else that touches a paste: it answers only when
        // the clipboard holds an image, and leaves every other paste alone.
        .usePasteImage({ options })
        // After the image handler, which takes a paste over; this one never
        // does, and only offers afterwards.
        .usePasteTable()
        .useFixFoldingScroll(focusScroll)
        .useMoveCursorAfterFold()
        .if(options.mode.value === "Both", (b) => b.useCursorIndicator({ text }))
        // Three states, and the two settings that make them: `syncScroll` says
        // whether the panes follow each other at all, the toggle says how. The
        // continuous follower replaces the one that chases the caret rather
        // than joining it -- both of them scroll the preview, and two things
        // scrolling the same pane is the one arrangement guaranteed not to
        // work.
        // In a compartment, so that the toggle takes effect on the spot
        // rather than at the next rebuild -- and so that reading the setting
        // does not subscribe this effect to every other one. `peek` for the
        // same reason: the value is the starting state, the effect below
        // owns the changes.
        .useCompartment(
          scrollSyncCompartment,
          scrollSyncExtension({
            on: options.syncScroll.value && options.mode.value === "Both",
            continuous: userSettings.peek().find((s) => s.id === "scroll-sync-continuous")?.enabled ?? false,
            text,
            lastTyped,
          }),
        )
        .if(options.yamlSchema.value && options.language.value !== "json", (b) =>
          b.useYamlLSPExtension(options.yamlSchema.value, editorView, linter, options.language.value),
        )
        .if(options.language.value === "json", (b) => b.useJsonLSPExtension(null, editorView, linter))
        // Everything from here to the end of the block is about MyST, and a
        // configuration file is not a MyST document: the directive and role
        // completions were being offered inside `slides: {}` beside the keys
        // the schema proposes, and the fence and label checks have nothing to
        // read. They are installed for a markdown document only.
        .if(options.language.value === "markdown", (b) =>
          b
            .useCodeBlockLanguages(editorView, linter)
            .if(options.mode.value === "Inline", (c) => c.useInlinePreview(text, options))
            .if(options.mode.value === "Slides", (c) => c.useSlidesScrollSync(text))
            .useTrackHeadings(headings)
            .useTrackFoldedSections(foldedSections)
            .useTrackActiveSection(headings, activeSection)
            .useMystCompletions({
              getRefMap: () => text.refMap,
              getBibEntries: () => text.bibArray,
              // Read when a completion is asked for rather than when the
              // extension is built, so the suggestions follow the view mode
              // without the editor having to be rebuilt.
              isSlides: () => options.mode.value === "Slides",
              // The level the deck cuts at, read the same way and for the
              // same reason: a slide opened by its own heading has no marker
              // above it, and only this says so.
              cutAtHeading: () => Number(text.slideSettings?.cutAtHeading) || 0,
            })
            .useMystComments()
            .useBookmarks()
            .useJoinLines()
            .useOrphanFenceCheck()
            .useProofLabelCaseCheck(),
        )
        .useFoldKeys()
        .useExceptionSink(error)
        .useLogger(logger)
        .if(options.cmDarkTheme.value, (b) => b.useCmDarkTheme())
        .useCriticMarkup()
        .useAppKeymap(options.appKeymap.value)
        .if(suggestMode.value, (b) => b.useSuggestMode())
        .create(),
    });
    if (timing_debug) console.log("EditorState.create:", (performance.now() - tA).toFixed(0));

      /*const view = new EditorView({
        state: startState,
        parent: editorMountpoint.current,
      });*/
    if (timing_debug) {const t = performance.now();}
    const view = new EditorView({ state: startState, parent: editorMountpoint.current });
    if (timing_debug) console.log("EditorView:", (performance.now() - t).toFixed(0));

    editorView.value = view;
    window.myst_editor[options.id.value].main_editor = view;

    /*if (options.unfoldedHeadings.value != undefined) {
      skipAndFoldAll(view, options.unfoldedHeadings.value);
    }*/
    if (timing_debug) {const t2 = performance.now();}
    if (options.unfoldedHeadings.value != undefined) skipAndFoldAll(view, options.unfoldedHeadings.value);
    if (timing_debug) console.log("skipAndFoldAll:", (performance.now() - t2).toFixed(0));


    /*if (options.collapsibleHeadingMarker.value) {
      foldMarkedHeadings(view);
    }*/
    if (timing_debug) {const t3 = performance.now();}
    if (options.collapsibleHeadingMarker.value) foldMarkedHeadings(view);

    // The view is created with the document already in it when a tab is
    // restored, so `setEditorText` finds nothing to change and never runs: the
    // fold has to be applied here as well as there.
    if (shouldFoldFrontmatter()) foldFrontmatter(view);
    if (timing_debug) console.log("foldMarkedHeadings:", (performance.now() - t3).toFixed(0));

    collab.value?.ycomments?.registerCodeMirror(view);

    /* We call updateMainCodeMirror to recreate spacing for comments. Calling this function immediately inside useSignalEffect
     * would cause an infinite loop (probably because the effect that it triggers interacts with some dependencies of this hook)
     * so instead we call it outside the current hook using setTimeout. */
    setTimeout(() => {
      collab.value?.ycomments?.updateMainCodeMirror();
    }, 100);

    return () => {
      view.destroy();
    };
  });

  return (
    <CodeEditor className="myst-main-editor" ref={editorMountpoint} $mode={options.mode.value} id={`${options.id.value}-editor`}>
    {options.collaboration.value.commentsEnabled && collab.value.ready.value && collab.value.ycomments?.mainCodeMirrorSignal.value && <YCommentsParent />}
</CodeEditor>
  );
};

export default CodeMirror;
export { CodeEditor };

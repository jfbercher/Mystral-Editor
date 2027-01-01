import { render } from "preact";
import { useEffect, useRef, useMemo, useContext, useState } from "preact/hooks";
import { StyleSheetManager, styled } from "styled-components";
import CodeMirror from "./components/CodeMirror";
import Preview, { PreviewFocusHighlight } from "./components/Preview";
import Diff from "./components/Diff";
import { EditorTopbar } from "./components/Topbar";
import StatusBar from "./components/StatusBar";
import ResolvedComments from "./components/Resolved";
import { handlePreviewClickToScroll } from "./extensions/syncDualPane";
import { createMystState, MystState, predefinedButtons, defaultButtons } from "./mystState";
import { batch, computed, signal, effect, useSignal, useSignalEffect } from "@preact/signals";
import { MystContainer } from "./styles/MystStyles";
import { syncCheckboxes } from "./markdown/markdownCheckboxes";
import { TableOfContents } from "./components/TableOfContents";
import { SitePane, HelpPane } from "./components/SitePane";
import ErrorModal from "./components/ErrorModal";
import { GitModal } from "./components/GitPanel";
import ErrorBoundary from "./components/ErrorBoundary";
import { createLogger, Logger } from "./logger";
import { setupPreviewPopups, invalidatePreviewMapCache } from "./utils/previewPopup";
import { attachSlideView } from "./markdown/slidesView";
import { assignSlideIds, insertSlideAfter } from "./markdown/slideIdentity";
import { slideHeadInsert } from "./markdown/slideCut";
import { rememberInk, recallInk, reloadInk, keepInk } from "./utils/local_utils/inkSidecar";



const EditorParent = styled.div`
  ${(props) => props.$status && "--status-bar-h: 25px;"}
  ${(props) => props.$padding && `--editor-padding: ${props.$padding};`}
  /* "captionFontSize" from config.json, read by the one rule that sizes a
     caption. Published here so that the preview and the inline preview, both
     inside this element, read the same value -- and so that a slide or a
     single figure can override it further down by setting the same property
     on itself. */
  ${(props) => props.$captionFont && `--caption-font: ${props.$captionFont};`}
  /* "topbarScale" from config.json, as the two numbers everything else reads:
     the zoom the menu-bar buttons carry, and the height the bar needs to hold
     them. Measured: zoom scales the padding, the label and the icons' own px
     attributes in one property and reflows, so a button keeps its shape and
     its hit area -- a transform would scale the paint and leave the layout
     where it was. The bar only ever grows, never shrinks below its 60px. */
  ${(props) => `--topbar-btn-zoom: ${props.$topbarScale ?? 1}; --topbar-h: ${Math.max(60, Math.round(40 * (props.$topbarScale ?? 1) + 20))}px;`}
  font-family: "Lato";
  display: flex;
  flex-flow: row wrap;
  width: 100%;
  height: 100%;
  ${(props) => props.$fullscreen && "position: fixed; left: 0; top: 0; z-index: 10;"}
  /* While the handle is being dragged: the pointer is over the panes, and
     without this it selects their text on the way. */
  ${(props) => props.$splitting && "user-select: none; cursor: col-resize;"}
  ${(props) => {
    switch (props.mode) {
      case "Preview":
        return "#editor-wrapper { display: none }";
      case "Source":
        return "#preview-wrapper { display: none }";
      case "Diff":
        return "#editor-wrapper { display: none }; #preview-wrapper { display: none }";
      case "Both":
        return "#resolved-wrapper { display: none }";
      case "Resolved":
        return "#preview-wrapper { display: none };";
      case "Outline":
        return "#preview-wrapper { display: none };";
      case "Inline":
        return "#preview-wrapper { display: none }";
      case "Site":
        return "#preview-wrapper { display: none }";
      case "Help":
        return "#preview-wrapper { display: none }";
      // The slides are the preview, re-cut: both panes stay, and the source
      // stays beside them, which is the point -- one edits while watching
      // where the cuts fall.
      case "Slides":
        return "#resolved-wrapper { display: none }";
      default:
        return ``;
    }
  }}
`;


const TocToggleWrapper = styled.div`
  position: relative;
  width: 0;
  z-index: 2;
`;

const TocToggle = styled.button`
  position: absolute;
  top: 10px;
  left: 10px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: var(--panel-bg);
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
`;

const TocPanel = styled.div`
  flex: 0 0 ${(props) => (props.open ? `${props.width}px` : "0px")};
  width: ${(props) => (props.open ? `${props.width}px` : "0px")};
  overflow: hidden;
  transition: ${(props) => (props.resizing ? "none" : "flex-basis 0.2s ease")};
  height: 100%;
  position: relative;
`;

const ResizeHandle = styled.div`
  position: absolute;
  top: 0;
  right: 0;
  width: 6px;
  height: 100%;
  cursor: col-resize;
  z-index: 3;
  &:hover {
    background-color: var(--border);
  }
`;

/**
 * The handle between the editing pane and the preview.
 *
 * Its own element rather than a border on one of the panes: a 6px border
 * would be 6px of that pane, and the pointer would have to find the exact
 * pixel where one stops. This sits between them, is wider than it looks, and
 * draws its line in the middle.
 */
const PaneSplit = styled.div`
  flex: 0 0 10px;
  align-self: stretch;
  cursor: col-resize;
  position: relative;
  z-index: 3;

  &::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 4px;
    width: 2px;
    background: transparent;
    transition: background-color 0.15s ease;
  }

  &:hover::after,
  &.splitting::after {
    background: var(--border);
  }
`;

/**
 * The mark that puts the two panes back to even.
 *
 * Drawn only while they are not: at an even split there is nowhere to go back
 * to, and the mark disappearing is the acknowledgement of the click. It is
 * part of the handle rather than a hole in it -- pressing it and moving
 * drags like anywhere else on the bar, pressing it and letting go evens the
 * panes -- because a grip that refuses to be dragged is a trap.
 */
const SplitHome = styled.button`
  position: absolute;
  top: 50%;
  left: 0;
  transform: translateY(-50%);
  width: 10px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: var(--border);
  opacity: 0.55;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--panel-bg);
  font-size: 9px;
  line-height: 1;

  &:hover {
    opacity: 1;
    background: var(--accent-dark, #06c);
  }
`;

const MystWrapper = styled.div`
  /* A CSS padding shorthand, from "editorPadding" in config.json. None above
     and below by default: that band of panel background, read as a frame
     around the panes, is what it is for. */
  padding: var(--editor-padding, 0 20px);
  display: flex;
  box-sizing: border-box;
  /* The topbar, and the status bar when it is drawn -- both heights declared
     by the bars themselves, so none of the three can disagree about them. */
  height: calc(100% - var(--topbar-h, 60px) - var(--status-bar-h, 0px));
  width: 100%;
  position: relative;
  background-color: var(--panel-bg);
  ${(props) => props.$fullscreen && "box-sizing:border-box; height: calc(100vh - var(--topbar-h, 60px) - var(--status-bar-h, 0px));"}
`;

const StatusBanner = styled.div`
  height: 40px;
  position: sticky;
  z-index: 10;
  width: 100%;
  top: var(--topbar-h, 60px);
  display: flex;
  justify-content: center;
  align-items: center;
  background-color: var(--accent-light);
  font-weight: 600;
`;



/** CSS flexbox takes the content size of elements to determine the layout and ignores padding.
 * This wrapper is here to make sure the padding is added one element deeper and elements are equal width.
 * Ideally we would use CSS Grid but that has some performance issues with CodeMirror on Chromium. */

const FlexWrapper = styled.div`
  /* The two panes share what is left of the window in the ratio of their
     grow factors -- which is what "flex: 1" on both already was. A percentage
     basis would have been a share of the whole container, outline panel and
     handle included, so opening the outline would have made an even split
     uneven. */
  flex: ${(props) => (props.$share != null ? `${props.$share} 1 0` : 1)};
  min-width: 0;
  height: 100%;

  & > * {
    min-height: 500px;
  }
`;

// The share of the width given to the editing pane, per mode and per browser.
// Per mode because the two are different tasks: preparing slides, one wants
// to see the slide; writing, one wants room for the text. Remembered, because
// it is set once and lived with -- and read through a try, since a browser
// with storage blocked must still open the editor.
const SPLIT_KEY = (mode) => `myst/pane-split/${mode}`;
const SPLIT_MIN = 15;
const SPLIT_MAX = 85;
const DEFAULT_SPLIT = 50;
const SPLIT_SNAP_PX = 12;

function storedSplit(mode) {
  try {
    const value = Number(localStorage.getItem(SPLIT_KEY(mode)));
    if (Number.isFinite(value) && value >= SPLIT_MIN && value <= SPLIT_MAX) return value;
  } catch {
    // Storage blocked or unavailable: the default is as good an answer.
  }
  return DEFAULT_SPLIT;
}

/** The modes that draw both panes, and are therefore the ones with a split. */
const SPLIT_MODES = ["Both", "Slides"];

const hideBodyScrollIf = (val) => (document.documentElement.style.overflow = val ? "hidden" : "visible");



const MystEditor = () => {
  const { editorView, cache, options, collab, text, suggestMode } = useContext(MystState);
  const fullscreen = useSignal(false);
  useSignalEffect(() => hideBodyScrollIf(fullscreen.value));

  const preview = useRef(null);
  useEffect(() => {
    text.preview.value = preview.current;
  }, [preview.current]);
  
  useEffect(() => {
    if (options.parent) setupPreviewPopups(options.parent, text);
  }, []);

  // The slide view measures and labels; it never restructures. Attached only
  // while the mode is on, and it undoes everything it set when it leaves.
  useSignalEffect(() => {
    if (options.mode.value !== "Slides") return;
    const el = text.preview.value;
    if (!el) return;
    // The view asks for names when a talk ends; the document is here, not
    // there, so the writing is passed to it rather than reached for.
    return attachSlideView(el, () => text.slideSettings, {
      identify: (chunkEls) =>
        editorView.value ? assignSlideIds(chunkEls, { chunks: text.chunks, view: editorView.value, headInsert: slideHeadInsert }) : null,
      // The strokes are the view's; where they are kept is the document's
      // business, and the two meet here.
      onInk: (data) => rememberInk(options.id.value, data),
      // What is already known, or a fresh look: on the web the folder the
      // companion lives in may have been granted since the document opened.
      savedInk: () => recallInk(options.id.value) ?? reloadInk(options.id.value),
      // Leaving a talk is the moment to be sure: the ink is written down by
      // itself a second after the last stroke, but a projection one walks
      // out of should not depend on a timer having fired.
      keepInk: () => keepInk(options.id.value),
      // A blank slide written into the document, for a question that is not
      // on any slide and an answer that wants a clean surface.
      addSlide: ({ nextEl, ruled, marker }) =>
        editorView.value ? insertSlideAfter({ view: editorView.value, chunks: text.chunks, nextEl, marker, ruled }) : null,
    });
  });

  useEffect(() => {
  return () => {
    document.removeEventListener("mousemove", onResize);
    document.removeEventListener("mouseup", stopResize);
  };
}, []);

  const alert = useSignal(null);
  const alertFor = (alertText, secs) => {
    alert.value = alertText;
    setTimeout(() => (alert.value = null), secs * 1000);
  };

  const buttonActions = useMemo(
    () => ({
      "copy-html": async () => {
        await text.copy();
        alertFor("copied!", 2);
      },
      fullscreen: () => (fullscreen.value = !fullscreen.peek()),
      refresh: () => {
        cache.transform.clear();
        text.rerender();
        alertFor("Rich links refreshed!", 1);
      },
      "suggest-mode": () => (suggestMode.value = !suggestMode.peek()),
    }),
    [],
  );

  const buttons = useMemo(
    () =>
      options.includeButtons.value.map((b) => ({
        ...b,
        action: b.action || buttonActions[b.id],
      })),
    [options.includeButtons.value, buttonActions],
  );


const [tocOpen, setTocOpen] = useState(false);
const [tocWidth, setTocWidth] = useState(260);
const [isResizing, setIsResizing] = useState(false);
const wrapperRef = useRef(null);
const resizing = useRef(false);

function startResize(ev) {
  ev.preventDefault();
  resizing.current = true;
  setIsResizing(true);
  document.addEventListener("mousemove", onResize);
  document.addEventListener("mouseup", stopResize);
}

function onResize(ev) {
  if (!resizing.current || !wrapperRef.current) return;
  const left = wrapperRef.current.getBoundingClientRect().left;
  const newWidth = Math.min(Math.max(ev.clientX - left, 150), 500);
  setTocWidth(newWidth);
}

function stopResize() {
  resizing.current = false;
  setIsResizing(false);
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
}

const splitMode = SPLIT_MODES.includes(options.mode.value) ? options.mode.value : null;
const [splits, setSplits] = useState(() => Object.fromEntries(SPLIT_MODES.map((m) => [m, storedSplit(m)])));
const [splitting, setSplitting] = useState(false);
const splitDrag = useRef(null);
// Whether the gesture that is ending moved at all, which is what tells a
// click on the mark apart from a drag that started on it.
const splitMoved = useRef(false);
// What the end of the gesture reads: its handler is registered on the
// document once, and would otherwise see the shares as they were when the
// hand went down rather than where it let go.
const splitsRef = useRef(splits);
splitsRef.current = splits;

function startSplit(ev) {
  const editorPane = wrapperRef.current?.querySelector("#editor-wrapper");
  const previewPane = wrapperRef.current?.querySelector("#preview-wrapper");
  if (!editorPane || !previewPane || !splitMode) return;
  ev.preventDefault();
  // The width the two panes share between them, measured once at the start:
  // taking it from the container would have included the outline panel and
  // the padding, and the handle would then have run ahead of the pointer.
  splitMoved.current = false;
  splitDrag.current = {
    mode: splitMode,
    startX: ev.clientX,
    editorWidth: editorPane.getBoundingClientRect().width,
    total: editorPane.getBoundingClientRect().width + previewPane.getBoundingClientRect().width,
  };
  setSplitting(true);
  document.addEventListener("mousemove", onSplit);
  document.addEventListener("mouseup", stopSplit);
}

function onSplit(ev) {
  const drag = splitDrag.current;
  if (!drag || drag.total <= 0) return;
  const share = ((drag.editorWidth + ev.clientX - drag.startX) / drag.total) * 100;
  // A detent at the middle, a dozen pixels wide: an even split is the one
  // value worth hitting exactly, and no hand lands on it to the pixel.
  if (ev.clientX !== drag.startX) splitMoved.current = true;
  const snap = (SPLIT_SNAP_PX / drag.total) * 100;
  const detented = Math.abs(share - DEFAULT_SPLIT) < snap ? DEFAULT_SPLIT : share;
  const clamped = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, detented));
  setSplits((previous) => (previous[drag.mode] === clamped ? previous : { ...previous, [drag.mode]: clamped }));
}

function stopSplit() {
  const drag = splitDrag.current;
  splitDrag.current = null;
  setSplitting(false);
  document.removeEventListener("mousemove", onSplit);
  document.removeEventListener("mouseup", stopSplit);
  if (!drag) return;
  // Written at the end of the gesture, not during it: a drag is a hundred
  // moves, and the one that counts is where the hand lets go.
  try {
    localStorage.setItem(SPLIT_KEY(drag.mode), String(Math.round(splitsRef.current[drag.mode])));
  } catch {
    // Storage blocked: the split still holds for this session.
  }
}

function resetSplit() {
  if (!splitMode) return;
  setSplits((previous) => ({ ...previous, [splitMode]: DEFAULT_SPLIT }));
  try {
    localStorage.removeItem(SPLIT_KEY(splitMode));
  } catch {
    // Nothing to forget, then.
  }
}


  return (
    <StyleSheetManager target={options.parent}>
      <MystContainer id="myst-css-namespace">
        <ErrorModal />
        <GitModal />
        <ErrorBoundary>
          <EditorParent
            mode={options.mode.value}
            $fullscreen={fullscreen.value}
            $status={options.statusBar.value}
            $padding={options.editorPadding.value}
            $topbarScale={options.topbarScale.value}
            $captionFont={options.captionFontSize.value}
            $splitting={splitting}
          >
            {options.topbar.value && <EditorTopbar alert={alert} buttons={buttons} />}
            {options.collaboration.value.enabled && !collab.value.ready.value && (
              <StatusBanner>Connecting to the collaboration server ...</StatusBanner>
            )}
            <MystWrapper ref={wrapperRef} className="myst-editor-wrapper" $fullscreen={fullscreen.value}>
              <TocToggleWrapper>
                <TocToggle open={tocOpen} onClick={() => setTocOpen((o) => !o)} title={tocOpen ? "Hide table of contents" : "Show table of contents"}>
                  {tocOpen ? "‹" : "›"}
                </TocToggle>
              </TocToggleWrapper>
              <TocPanel open={tocOpen} width={tocWidth} resizing={isResizing}>
                {tocOpen && <TableOfContents compact />}
                {tocOpen && <ResizeHandle onMouseDown={startResize} />}
              </TocPanel>
              <FlexWrapper id="editor-wrapper" className="flex-wrapper" $share={splitMode ? splits[splitMode] : null}>
                <CodeMirror />
              </FlexWrapper>
              {splitMode && (
                <PaneSplit
                  className={splitting ? "splitting" : ""}
                  title="Drag to resize the panes, double-click to even them out"
                  onMouseDown={startSplit}
                  onDblClick={resetSplit}
                >
                  {Math.round(splits[splitMode]) !== DEFAULT_SPLIT && (
                    <SplitHome
                      type="button"
                      title="Click to even out the panes"
                      aria-label="Even out the panes"
                      onClick={() => {
                        // A press that went nowhere is a click; one that moved
                        // was a drag that happened to start here, and resetting
                        // on it would undo what the hand just did.
                        if (!splitMoved.current) resetSplit();
                      }}
                    />
                  )}
                </PaneSplit>
              )}
              <FlexWrapper id="preview-wrapper" className="flex-wrapper" $share={splitMode ? 100 - splits[splitMode] : null}>
                <Preview
                  className="myst-preview"
                  ref={preview}
                  mode={options.mode.value}
                  onClick={(ev) => {
                    try {
                      if (options.onPreviewClick.value?.(ev)) return;
                      if (text.toggleFoldOnClick(ev)) return;

                      /*const dropdownHeader = ev.target.closest(".admonition.dropdown > header");
                      if (dropdownHeader) {
                        dropdownHeader.parentElement.classList.toggle("open");
                        return;
                      }*/

                      const anchorLink = ev.target.closest('a[href^="#"]');
                      if (anchorLink) {
                        ev.preventDefault();
                        const targetId = decodeURIComponent(anchorLink.getAttribute("href").slice(1));
                        const targetEl = options.parent?.querySelector?.(`#${CSS.escape(targetId)}`);
                        targetEl?.scrollIntoView({ behavior: "smooth", block: "start" });
                        return;
                      }

                      syncCheckboxes(ev, text.lineMap, editorView.value);

                      if (options.syncScroll.value && options.mode.value == "Both") {
                        handlePreviewClickToScroll(ev, text.lineMap, preview, editorView.value);
                      }
                    } catch (e) {
                      console.error("The following error occured while handling a click on the preview pane");
                      console.error(e);
                    }
                  }}
                >
                  <PreviewFocusHighlight className="cm-previewFocus" />
                </Preview>
              </FlexWrapper>
              {options.mode.value === "Diff" && (
                <FlexWrapper className="flex-wrapper">
                  <Diff />
                </FlexWrapper>
              )}
              {options.mode.value == "Resolved" &&
                options.collaboration.value.commentsEnabled &&
                options.collaboration.value.resolvingCommentsEnabled &&
                collab.value.ready.value && (
                  <FlexWrapper id="resolved-wrapper" className="flex-wrapper">
                    <ResolvedComments />
                  </FlexWrapper>
                )}
              {options.mode.value === "Outline" && (
                <FlexWrapper className="flex-wrapper">
                  <TableOfContents />
                </FlexWrapper>
              )}
              {options.mode.value === "Site" && (
                <FlexWrapper id="site-wrapper" className="flex-wrapper">
                  <SitePane />
                </FlexWrapper>
              )}
              {options.mode.value === "Help" && (
                <FlexWrapper id="help-wrapper" className="flex-wrapper">
                  <HelpPane />
                </FlexWrapper>
              )}
            </MystWrapper>
            {options.statusBar.value && <StatusBar />}
          </EditorParent>
        </ErrorBoundary>
      </MystContainer>
    </StyleSheetManager>
  );
};

export default ({ additionalStyles, id, ...params }, /** @type {HTMLElement} */ target) => {
  if (!target.shadowRoot) {
    target.attachShadow({
      mode: "open",
    });
  }
  if (additionalStyles) {
    target.shadowRoot.adoptedStyleSheets = target.shadowRoot.adoptedStyleSheets.filter((s) => !additionalStyles.includes(s));
    target.shadowRoot.adoptedStyleSheets.push(...(Array.isArray(additionalStyles) ? additionalStyles : [additionalStyles]));
  }
  params.parent = target.shadowRoot;

  const editorId = id ?? crypto.randomUUID();
  if (!window.myst_editor) window.myst_editor = {};
  if (editorId in window.myst_editor) {
    throw `Editor with id ${editorId} is already on the page. Pick a different id, or leave it empty for a random one.`;
  }
  window.myst_editor[editorId] = {};

  const form = target.closest("form");
  if (form) {
    form.addEventListener("formdata", (e) => e.formData.append(params.name, window.myst_editor[editorId].text));
  }

  const state = createMystState({ id: editorId, ...params });
  window.myst_editor[editorId].state = state;
  const logger = createLogger(state);
  window.myst_editor[editorId].logger = logger;

  state.options.onReady.value?.({ state, git: null });

  // cleanup function
  function remove() {
    state.cleanups.forEach((c) => c());
    delete window.myst_editor[editorId];
    render(null, target.shadowRoot);
  }
  window.myst_editor[editorId].remove = remove;
  // runs Preact cleanup logic when target is removed
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (Array.prototype.some.call(mutation.removedNodes, (n) => n == target)) {
        remove();
        observer.disconnect();
      }
    }
  });
  observer.observe(target.parentElement, { childList: true });

  render(
    <MystState.Provider value={state}>
      <Logger.Provider value={logger}>
        <MystEditor />
      </Logger.Provider>
    </MystState.Provider>,
    target.shadowRoot,
  );

  return state;
};

export { defaultButtons, predefinedButtons, batch, computed, signal, effect, MystEditor as MystEditorPreact };
export { default as MystEditorGit } from "./myst-git/MystEditorGit";
export { CollaborationClient } from "./collaboration";
export { darkTheme, lightTheme } from "./styles/MystStyles";

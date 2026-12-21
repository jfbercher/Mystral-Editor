import { markdownKeymap } from "@codemirror/lang-markdown";
import { Annotation, Prec } from "@codemirror/state";
import { keymap, lineNumbers, ViewPlugin } from "@codemirror/view";
import { Signal, signal, effect } from "@preact/signals";
import { EditorView } from "codemirror";
import { createContext } from "preact";
import { closeBrackets } from "@codemirror/autocomplete";
import Settings from "./components/Settings";
import { CollaborationClient } from "./collaboration";
import { CodeMirror as VimCM, vim } from "@replit/codemirror-vim";
import { collabClientFacet, lineNumbersCompartment } from "./extensions";
import { TextManager } from "./text";
import { config } from "./config";
import { TransformCache } from "./markdown/markdownReplacer";
import Templates from "./components/Templates";
import { yRemoteAnnotation } from "./extensions/collab";
import { syntaxTree } from "@codemirror/language";

/** @type {{ id: string; tooltip?: string; text?: string; action?: Function; dropdown?: Function }} */
export const predefinedButtons = {
  printToPdf: {
    id: "print-to-pdf",
    tooltip: "Print document as pdf",
    action: () => window.print(),
  },
  templateManager: { id: "templates", tooltip: "Templates", dropdown: Templates },
  copyHtml: { id: "copy-html", tooltip: "Copy document as HTML" },
  fullscreen: { id: "fullscreen", tooltip: "Fullscreen" },
  refresh: { id: "refresh", tooltip: "Refresh issue links" },
  settings: { id: "settings", tooltip: "Editor settings", dropdown: Settings },
  // The git button is not here but in GitPanel.jsx, and deliberately: this
  // module is imported by CodeMirror.jsx, while the git panel reaches
  // CodeMirror through the diff dialog. Naming it here closed that circle, and
  // the dialog's `styled(CodeEditor)` then ran before CodeMirror had finished
  // initialising -- "Cannot access 'CodeEditor' before initialization", at
  // startup, with nothing on screen to say where it came from.
  suggestMode: { id: "suggest-mode", tooltip: "Toggle suggest mode", active: (state) => state.suggestMode.value },
};

export const defaultButtons = [
  predefinedButtons.fullscreen,
  predefinedButtons.settings,
  predefinedButtons.copyHtml,
  predefinedButtons.refresh,
  predefinedButtons.printToPdf,
  predefinedButtons.templateManager,
  predefinedButtons.suggestMode,
];

// The vim plugin stores some functions as globals, but we need to differentiate between editors
const undoManagers = new WeakMap();
const { undo: originalUndo, redo: originalRedo } = VimCM.commands;
VimCM.commands.undo = (cm) => (undoManagers.get(cm)?.undo ?? originalUndo)(cm);
VimCM.commands.redo = (cm) => (undoManagers.get(cm)?.redo ?? originalRedo)(cm);

const reorderAnnotation = Annotation.define();

const formatRelativeNumbers = (line, state) => {
  if (line > state.doc.lines) return "0";
  const cursorLine = state.doc.lineAt(state.selection.main.head).number;
  return Math.abs(cursorLine - line).toString();
};

const defaultUserSettings = [
  {
    id: "auto-markdown",
    title: "Autocomplete Markdown",
    enabled: false,
    extension: Prec.high(keymap.of(markdownKeymap)),
  },
  {
    id: "autoclose-bracket",
    title: "Autoclose brackets",
    enabled: false,
    extension: closeBrackets(),
  },
  {
    id: "number-headers",
    title: "Number headers",
    enabled: false,
  },
  {
    // The third state of the dual pane's scroll sync, and only the third:
    // `syncScroll` in the configuration says whether the panes follow each
    // other at all, this says how. Off, the preview goes to the caret when
    // the caret moves -- a jump, when one is writing. On, the two panes stay
    // level while either is scrolled, the first line showing in one being the
    // line that produced what shows in the other. Read in CodeMirror.jsx,
    // which is where the extension is chosen.
    id: "scroll-sync-continuous",
    title: "Sync scrolling of dual pane",
    enabled: false,
  },
  {
    // Éteint par défaut, et il doit le rester : allumer ce réglage fait
    // lancer un serveur Jupyter local à la première cellule exécutée, et un
    // éditeur qui démarre un processus Python sans qu'on l'ait demandé serait
    // une surprise désagréable. Lu par `markdown/engineChoice.js`, dans le
    // stockage local, puisqu'une cellule n'a pas de contexte Preact.
    id: "jupyter-kernel",
    title: "Use a local Jupyter kernel",
    enabled: false,
  },
  {
    id: "autosave",
    title: "Auto-save (each minute)",
    // Seeded from config.json; the toggle then overrides it and is remembered
    // per browser, like the other settings.
    enabled: config.autoSaveEnabled !== false,
  },
  {
    id: "links-new-tab",
    title: "Open links in new tabs",
    enabled: false,
    markdown(md) {
      const defaultRule = md.renderer.rules.link_open;
      md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
        const render = defaultRule ?? self.renderToken.bind(self);
        tokens[idx].attrSet("target", "_blank");
        tokens[idx].attrSet("rel", "noreferrer");
        return render(tokens, idx, options, env, self);
      };
    },
  },
  {
    id: "scroll-past-end",
    title: "Scroll past last line",
    enabled: false,
    extension: ViewPlugin.fromClass(
      class {
        constructor(view) {
          this.view = view;
          this.observer = new ResizeObserver(() => {
            view.dom.style.paddingBottom = `${view.dom.parentElement.clientHeight - 20 - view.defaultLineHeight}px`;
          });
          this.observer.observe(view.dom.parentElement);
        }
        destroy() {
          this.view.dom.style.paddingBottom = "0px";
          this.observer.disconnect();
        }
      },
    ),
  },
  {
    id: "vim",
    title: "Vim mode",
    enabled: false,
    comments: true,
    extension: [
      Prec.high(vim()),
      ViewPlugin.fromClass(
        class {
          constructor(view) {
            const undoManager = view.state.facet(collabClientFacet)[0]?.undoManager;
            if (undoManager) undoManagers.set(view.cm, { undo: () => undoManager.undo(), redo: () => undoManager.redo() });
          }
        },
      ),
    ],
  },
  {
    id: "relative-line-numbers",
    title: "Relative line numbers",
    enabled: false,
    extension: [
      ViewPlugin.fromClass(
        class {
          constructor(view) {
            this.view = view;
            this.setRelativeLines();
          }
          update(update) {
            if (!update.selectionSet) return;
            this.setRelativeLines();
          }
          setRelativeLines() {
            queueMicrotask(() => {
              this.view.dispatch({
                effects: lineNumbersCompartment.reconfigure(lineNumbers({ formatNumber: formatRelativeNumbers })),
              });
            });
          }
          destroy() {
            queueMicrotask(() => {
              this.view.dispatch({
                effects: lineNumbersCompartment.reconfigure(lineNumbers()),
              });
            });
          }
        },
      ),
    ],
  },
  {
    id: "auto-ordered-lists",
    title: "Automatically number ordered lists",
    enabled: false,
    extension: EditorView.updateListener.of((update) => {
      if (!update.docChanged || update.transactions.some((tr) => tr.annotation(reorderAnnotation) || tr.annotation(yRemoteAnnotation))) return;

      const tree = syntaxTree(update.state);
      const changes = [];
      const visisted = new Set();
      update.changes.iterChangedRanges((_, __, from, to) => {
        tree.iterate({
          from,
          to,
          enter(cursor) {
            if (cursor.name !== "OrderedList") return true;
            if (visisted.has(cursor.node.from)) return false;
            visisted.add(cursor.node.from);

            let lastNum;
            const items = cursor.node.getChildren("ListItem");
            for (const item of items) {
              const markLength = item.tree.children[0].length - 1;
              const num = parseInt(update.state.sliceDoc(item.from, item.from + markLength));
              if (lastNum && num != lastNum + 1) {
                changes.push({ from: item.from, to: item.from + markLength, insert: String(lastNum + 1) });
                lastNum = lastNum + 1;
              } else {
                lastNum = num;
              }
            }

            return false;
          },
        });
      });

      if (changes.length > 0) {
        update.view.dispatch({ changes, annotations: reorderAnnotation.of(true) });
      }
    }),
  },
];

const defaults = {
  id: "",
  title: "",
  subtitle: "",
  /** @type {"Both" | "Preview" | "Source" | "Diff" | "Resolved" | "Outline" | "Inline" | "Site" | "Slides"} */
  mode: "Both",
  /**
   * The page of the running MyST site that shows the current document, or "".
   *
   * Set by the desktop build while `myst start` is running, and empty
   * everywhere else -- which is also what tells the "Site" view mode and its
   * button that there is nothing to show. The editor itself knows nothing of
   * myst: it is handed a URL or it is not.
   */
  siteUrl: "",
  initialText: "",
  includeButtons: defaultButtons,
  topbar: true,
  templatelist: "",
  collaboration: {
    enabled: false,
    commentsEnabled: false,
    resolvingCommentsEnabled: false,
    wsUrl: "ws://localhost:4444",
    username: "",
    room: "0",
    color: "#ff0000",
    mode: "websocket",
  },
  spellcheckOpts: null,
  customRoles: [],
  transforms: [],
  customDirectives: [],
  // this will create a bogus random avatar when no specific getAvatar function is provided
  getAvatar: (login) => `https://secure.gravatar.com/avatar/${login}?s=30&d=identicon`,
  avatarCrossorigin: null,
  getUserUrl: () => "#",
  backslashLineBreak: true,
  hideUsernameDelay: 5000,
  parent: null,
  /**
   * Open a file of the local filesystem in a tab of this editor.
   * The tab manager owns the tabs, and the buttons built in editor_factory.js
   * already receive it by closure; passing it here as well is what lets a
   * component reached through the context -- the settings panel, say -- ask for
   * the same thing. Null when the editor is embedded without a tab manager,
   * which the caller has to expect.
   * @type {((handleOrPath: any) => Promise<void>) | null}
   */
  openFileInTab: null,
  syncScroll: false,
  unfoldedHeadings: null,
  collapsibleHeadingMarker: false,
  mapUrl: (tag, url) => url,
  yamlSchema: null,
  /**
   * The file this tab holds, as a path, for the status bar to show.
   *
   * Set by the tab manager, which is the only place that knows it, and empty
   * for a document that has never been saved.
   */
  filePath: "",
  /** Whether the status bar is drawn at the foot of the editor. */
  statusBar: true,
  /**
   * The dictionary this editor is checking with: `{ name, loading }`.
   *
   * Per editor and not per application: two tabs in two languages have two
   * dictionaries, and the status bar of each shows its own.
   */
  activeDictionary: { name: null, loading: false },
  /**
   * A dictionary chosen by hand for the document this tab holds, or null.
   *
   * Outranks the document's `language:` and the configured default, and is
   * remembered per file in this browser. See `storedDictionary`.
   */
  dictionaryOverride: null,
  /** The padding around the editing and preview panes, as a CSS shorthand. */
  editorPadding: "0 20px",
  /** The size of the menu-bar buttons, as a multiplier of their normal 40px. */
  topbarScale: 1,
  /** The type size of figure and table captions, relative to their text. */
  captionFontSize: "0.9em",
  onPreviewClick: () => {},
  onSubtitleClick: () => false,
  /**
   * How to read and open the files of a folder, for the menu behind the
   * working folder's name in the bar. Null in an embedded editor, which has no
   * file system: the name is then plain text, as it has always been.
   *
   * `{ current(), name(ref), list(ref), open(ref) }` -- the application layer
   * fills it in, since only it knows what a folder is here: a path under
   * Tauri, a directory handle in a browser.
   */
  folderBrowser: null,
  onDiscardChanges: () => {},
  mermaidTheme: "neutral",
  cmDarkTheme: false,
  onExit: false,
  // Let the external integration render the page index instead of the built-in sidebar.
  externalSidebar: false,
  showTitle: true,
  showModeButtons: true,
  // Called with { state, git } once the git API is ready.
  onReady: null,
  language: "markdown",
  // biblio
  getBibliographyDirectory: () => null,
  /** @type {{key: string, run: (view: EditorView) => boolean}[]} */
  appKeymap: [],
};

export const modeChangeAnnotation = Annotation.define();

export function createMystState(/** @type {typeof defaults} */ opts) {
  const fullOptions = { ...defaults, ...opts, initialText: opts.initialText?.replace(/\r/g, "") };
  /** @typedef {Omit<typeof defaults, "parent">} SignalOpts */
  /** @type {{ [key in keyof SignalOpts]: Signal<SignalOpts[key]> } & { parent: DocumentFragment }} */
  const signalOptions = { parent: fullOptions.parent };
  for (const opt in fullOptions) {
    if (Object.prototype.hasOwnProperty.call(fullOptions, opt) && opt != "parent") {
      signalOptions[opt] = signal(fullOptions[opt]);
    }
  }

  let browserSettings = JSON.parse(localStorage.getItem("myst/settings"));
  let userSettings = [...defaultUserSettings];
  if (browserSettings) {
    userSettings = userSettings.map((s) => {
      const browserSetting = browserSettings.find((bSetting) => bSetting.id == s.id);
      return browserSetting ? { ...s, enabled: browserSetting.enabled } : s;
    });
  }
  /** @type {Signal<CollaborationClient>} */
  const collab = signal(null);
  const collabCleanup = effect(() => {
    if (!signalOptions.collaboration.value.enabled) return;
    const client = new CollaborationClient(signalOptions.collaboration.value, {
      id: signalOptions.id.value,
      parent: opts.parent,
      getAvatar: signalOptions.getAvatar.value,
      getUserUrl: signalOptions.getUserUrl.value,
    });
    collab.value = client;
    const destroy = (/** @type {PageTransitionEvent} */ ev) => {
      if (ev.persisted) return;
      client.destroy();
    };
    window.addEventListener("pagehide", destroy);

    return () => {
      client.destroy();
      window.removeEventListener("pagehide", destroy);
    };
  });

  const state = {
    options: signalOptions,
    /** @type {Signal<EditorView?>} */
    editorView: signal(null),
    cache: {
      transform: new TransformCache(),
    },
    userSettings: signal(userSettings),
    collab,
    cleanups: [collabCleanup],
    linter: signal({ status: "disabled", diagnostics: [] }),
    /** @type {TextManager} */
    text: null,
    /** @type {Signal<{level: number, text: string, pos: number}[]>} */
    headings: signal([]),
    /**
     * The heading tree as the document reads, includes expanded and numbered.
     * The outline displays this one; `headings` stays the editor's own tree,
     * which is what section dragging writes back into.
     * @type {Signal<{level: number, text: string, pos: number|string, number: string|null, included?: boolean}[]>}
     */
    outlineHeadings: signal([]),
    /**
     * The line start of every heading whose section is folded in the editor.
     * The outline collapses the same entries, and folds through the editor
     * when one of its chevrons is clicked: one state, two views of it.
     * @type {Signal<number[]>}
     */
    foldedSections: signal([]),
    /**
     * The position of the heading whose section the reader is in -- the caret's
     * section while typing, the visible one while scrolling. `activeSection.js`
     * decides, the outline highlights it, and `null` means the document has not
     * reached its first heading yet.
     * @type {Signal<number|null>}
     */
    activeSection: signal(null),
    /** @type {Signal<{ src: string; error: Error } | null>} */
    error: signal(null),
    suggestMode: signal(false),
  };
  state.text = new TextManager({ ...signalOptions, ...state });

  const ignoredErrors = ["ResizeObserver loop completed with undelivered notifications"];
  // Only pick up errors coming from Myst in production
  window.addEventListener("error", (ev) => {
    if (state.error.value) return;
    if (typeof ev.message == "string" && ignoredErrors.some((ie) => ev.message.startsWith(ie))) return;

    const err = ev.error instanceof Error ? ev.error : new Error(ev.message);
    if (import.meta.env.PROD && !err.stack.includes("MystEditor.js")) return;

    state.error.value = { src: "ErrorEvent", error: err };
  });

  // Yjs catches errors when handling updates so we need this to detect them
  const defaultConsoleError = console.error;
  console.error = (msg, ...args) => {
    if (typeof msg === "string" && msg.startsWith("Caught error while handling a Yjs update")) {
      if (state.error.value == null) {
        state.error.value = { src: "Yjs update error", error: args[0] };
      }
    }

    if (typeof msg === "string" && msg.startsWith("Unable to compute message")) {
      return;
    }

    defaultConsoleError(msg, ...args);
  };

  let initialLoad = true;

  // Update comment positions when changing editor modes
  const modeCleanup = effect(() => {
    state.options.mode.value;
    // It doesn't make sense to update comment positions on initial load because it's already done at src/components/CodeMirror.jsx:389
    if (initialLoad) {
      initialLoad = false;
      return;
    }
    // Prevent tracking further nested signals with queueMicrotask
    queueMicrotask(() => state.collab.peek()?.ycomments?.updateMainCodeMirror());
  });
  state.cleanups.push(modeCleanup);

  return state;
}

/** @type {import("preact").Context<ReturnType<createMystState>>} */
export const MystState = createContext();

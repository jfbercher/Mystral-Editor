import { EditorView } from "codemirror";
import * as localUtils from "./utils/local_utils.js";
import { mountEditor , applyLanguageForFile } from "./editor_factory.js";
import { clearCellCache } from "./markdown/pyodideRunner.js";
import { config, getNewFileTemplate } from "./config.js";
import { isTauri, currentFileDir, workingDirectory, parentDir, fileName as baseNameOf } from "./utils/local_utils/fs.js";



// Helper function to compare handles/paths across Web and Tauri environments
async function areHandlesEqual(handleA, handleB) {
  if (!handleA || !handleB) return false;

  // String comparison for Tauri file paths
  if (typeof handleA === 'string' || typeof handleB === 'string') {
    return handleA === handleB;
  }

  // FileSystemHandle comparison for standard Web API.
  //
  // `isSameEntry` belongs to a real handle and refuses anything else -- it
  // throws rather than answering false. The editor has two kinds that are not
  // real: the one wrapped around a file from an <input>, and the entries of a
  // folder read as a snapshot, which is what a browser gives on a tablet and
  // what an opened parcel is made of. Asking a real handle whether it is one
  // of those threw a TypeError out of the tab manager, so opening a parcel
  // while a file was open failed with a message about a parameter's type.
  const real = (handle) => typeof handle.isSameEntry === 'function' && !handle.isFallback;
  if (real(handleA) && real(handleB)) {
    try {
      return await handleA.isSameEntry(handleB);
    } catch {
      return false;
    }
  }

  // Two snapshots of the same name are the same document, which is the rule
  // the wrapped handles already answer by; a snapshot and a real file are
  // never the same thing.
  if (handleA.isFallback && handleB.isFallback) return handleA === handleB || handleA.name === handleB.name;
  return handleA === handleB;
}

/**
 * Splits a relative link into its path and its fragment, dropping a query
 * string. `decodeURIComponent` is applied to both because a link written to a
 * heading whose label carries an accent or a space reaches us percent-encoded,
 * while the file on disk and the id in the preview do not.
 */
function splitHref(href) {
  const hash = href.indexOf("#");
  const fragment = hash === -1 ? null : href.slice(hash + 1);
  let path = hash === -1 ? href : href.slice(0, hash);
  path = path.split("?")[0];
  const decode = (v) => {
    if (!v) return v;
    try {
      return decodeURIComponent(v);
    } catch {
      return v; // a stray % is not an encoding, and not a reason to fail
    }
  };
  return [decode(path), decode(fragment) || null];
}

/**
 * The line of the document that carries the `(label)=` marker's heading, or
 * null. A fragment is honoured in the editor pane as well as in the preview,
 * and the two panes address different spaces: the preview knows ids, the
 * editor knows lines.
 */
function sourceLineOfLabel(text, label) {
  if (!text) return null;
  const quoted = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lines = text.split("\n");
  const marker = new RegExp(`^\\(${quoted}\\)=\\s*$`);
  for (let i = 0; i < lines.length; i++) {
    // The marker sits on its own line, above what it labels; the line below is
    // the one worth showing.
    if (marker.test(lines[i])) return Math.min(i + 2, lines.length);
  }
  return null;
}

/**
 * Brings the target of a link's fragment into view in a tab, in both panes.
 *
 * Scrolling the preview alone was not enough: the editor of a tab that has
 * just opened sits on line 1, and with the panes synchronised it pulls the
 * preview straight back to the top of the document, which is what a link to a
 * section near the top looked like -- nothing happening at all. Moving the
 * editor to the labelled line leaves the two panes agreeing with each other,
 * and is the only thing that shows anything in the inline mode, where there is
 * no preview pane to scroll.
 *
 * The preview is rendered after the editor mounts, so the target is awaited
 * rather than looked up once, and the scroll is repeated after the images,
 * figures and cell outputs that take their height late have settled.
 */
function scrollToAnchorInTab(editorId, fragment, deadline = 4000) {
  if (!fragment) return;
  const started = Date.now();
  let line;
  let again = false;

  const apply = () => {
    const entry = window.myst_editor?.[editorId];
    const view = entry?.main_editor;
    let moved = false;

    if (view) {
      if (line === undefined) line = sourceLineOfLabel(view.state.doc.toString(), fragment);
      if (line != null && line <= view.state.doc.lines) {
        const pos = view.state.doc.line(line).from;
        view.dispatch({ selection: { anchor: pos, head: pos }, effects: EditorView.scrollIntoView(pos, { y: "start" }) });
        moved = true;
      }
    }

    let target = null;
    try {
      target = entry?.state?.options?.parent?.querySelector?.(`#${CSS.escape(fragment)}`);
    } catch {
      target = null; // a fragment that is not a selector is simply not found
    }
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      moved = true;
    }
    return moved;
  };

  const tick = () => {
    if (apply()) {
      if (!again) {
        again = true;
        setTimeout(tick, 600);
      }
      return;
    }
    if (Date.now() - started < deadline) setTimeout(tick, 100);
    else console.warn(`[tabs] no anchor "${fragment}" in the document opened in ${editorId}`);
  };
  setTimeout(tick, 100);
}


/**
 * Matches a DOM keydown against a shortcut written in CodeMirror notation
 * ("Mod-Shift-s"), so the app shortcuts can be recognised outside the editor.
 * Mod is Cmd on macOS and Ctrl elsewhere, as CodeMirror resolves it.
 */
function matchesShortcut(ev, spec) {
  if (!spec || !ev.key) return false;
  const parts = spec.split("-");
  const key = parts.pop();
  const mods = parts.map((m) => m.toLowerCase());
  const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || "");
  const primary = isMac ? ev.metaKey : ev.ctrlKey;
  if (mods.includes("mod") !== primary) return false;
  if (mods.includes("ctrl") && !ev.ctrlKey) return false;
  if ((mods.includes("cmd") || mods.includes("meta")) && !ev.metaKey) return false;
  if (mods.includes("shift") !== ev.shiftKey) return false;
  if (mods.includes("alt") !== ev.altKey) return false;
  return ev.key.toLowerCase() === key.toLowerCase() || ev.code === `Key${key.toUpperCase()}`;
}

/**
 * The view modes reachable from the keyboard, and the shortcut that each
 * answers to. Set on the active tab's editor and persisted exactly as the
 * toolbar buttons do it (Topbar.jsx), so the two routes cannot drift apart.
 */
const MODE_SHORTCUTS = {
  modeDual: "Both",
  modePreview: "Preview",
  modeInline: "Inline",
  modeSlides: "Slides",
  // Bound to nothing by default -- there is no obvious letter left for
  // either -- but read all the same, so that setting one in config.json is
  // enough to give it a key. The toolbar reads the same table for its
  // tooltips, and would otherwise promise a shortcut that answers to nobody.
  modeSource: "Source",
  modeSite: "Site",
  modeHelp: "Help",
};

function setEditorMode(editorId, mode) {
  const options = window.myst_editor?.[editorId]?.state?.options;
  if (!options?.mode) return false;
  options.mode.value = mode;
  localStorage.setItem("editorMode", mode);
  return true;
}

export class TabManager {
  constructor(editorOptions = {}) {
    this.openTabs = new Map();
    /**
     * The highest tab number ever handed out. See `nextAvailableEditorId`.
     * Seeded by `seedEditorIds()` before any tab is created.
     */
    this.idFloor = 0;
    this.activeTabId = null;
    this.editorOptions = editorOptions;
    this.tabsBarEl = document.getElementById("tabs-bar");
    this.tabsContentEl = document.getElementById("tabs-content");
  }

  getAllEditorIds = () => {
    return [...this.openTabs.entries()].filter(([, t]) => t.mounted).map(([id]) => id);
  };

  async init() {
    document.getElementById("new-tab-button")?.addEventListener("click", () => {
      this.openTab();
    });

    // The app shortcuts are registered in the editor's keymap, so they only
    // fire while CodeMirror has focus: pressing them with the preview pane (or
    // the tab bar) active did nothing.  This fallback runs the same actions on
    // the active tab when no one else has handled the event -- CodeMirror calls
    // preventDefault on the keys it owns, so the two never both fire.
    /**
     * Save every tab that has unsaved work, for whoever asks.
     *
     * Committing is the case: git reads the files on disk, so what is only on
     * screen would be left out of the commit without a word -- the worst kind
     * of surprise, since the author watched the diff and saw it there.
     *
     * The caller collects promises out of `detail` and awaits them: dispatch is
     * synchronous, so by the time it returns every listener has added its own.
     * An event rather than a reference to this object, because the panel that
     * asks lives in a component tree that has no way to reach it.
     */
    document.addEventListener("mystral-save-dirty", (ev) => {
      for (const tabInfo of this.openTabs.values()) {
        if (!tabInfo?.mounted || !tabInfo.tabState?.dirty) continue;
        const saving = tabInfo.tabState.smartSave?.();
        if (saving) ev.detail?.promises?.push(saving);
      }
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.defaultPrevented || ev.repeat) return;
      const tabInfo = this.openTabs.get(this.activeTabId);
      if (!tabInfo?.mounted) return;
      const { save, open, newTab } = config.shortcuts;
      if (matchesShortcut(ev, save)) {
        ev.preventDefault();
        tabInfo.tabState.smartSave()?.catch?.((err) => console.error("Save error:", err));
      } else if (matchesShortcut(ev, open)) {
        ev.preventDefault();
        (async () => {
          const handle = await tabInfo.tabState.selectMarkdownFile();
          if (handle) await this.openFileHandleInTab(handle);
        })().catch((err) => console.error("Open file error:", err));
      } else if (matchesShortcut(ev, newTab)) {
        ev.preventDefault();
        setTimeout(() => this.openTab(), 0);
      } else {
        // The view modes. Handled here rather than in the editor's keymap
        // because the one case that matters most is switching away from
        // Preview, where CodeMirror is hidden and can hold no focus.
        for (const [key, mode] of Object.entries(MODE_SHORTCUTS)) {
          if (!matchesShortcut(ev, config.shortcuts[key])) continue;
          ev.preventDefault();
          setEditorMode(this.activeTabId, mode);
          break;
        }
      }
    });

    await this.restoreTabs();

    setInterval(() => this.checkSuspendInactiveTabs(), config.CHECK_INTERVAL_MS || config.checkIntervalMs);

    setInterval(() => {
      const tabInfo = this.openTabs.get(this.activeTabId);
      if (tabInfo?.mounted) tabInfo.tabState.autosave();
    }, config.autosaveIntervalMs);
  }

  createTabContainer(editorId) {
    const container = document.createElement("div");
    container.id = editorId;
    container.className = "myst-tab-container";
    container.style.width = "100%";
    container.style.height = "100%";
    this.tabsContentEl.appendChild(container);
    return container;
  }

  createTabButton(editorId) {
    const btn = document.createElement("div");
    btn.className = "myst-tab-button";
    btn.dataset.editorId = editorId;

    const label = document.createElement("span");
    label.className = "myst-tab-label";
    btn.appendChild(label);

    const closeBtn = document.createElement("span");
    closeBtn.className = "myst-tab-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.closeTab(editorId);
    });
    btn.appendChild(closeBtn);

    btn.addEventListener("click", () => this.activateTab(editorId));
    this.makeTabDraggable(btn, editorId);
    this.tabsBarEl.appendChild(btn);
    return btn;
  }

  /**
   * Let a tab be dragged to another position in the bar.
   *
   * The conventions are those of the table of contents: "move" effect, a
   * text/plain payload that WebKit requires to accept the drag at all, and a
   * drop-before / drop-after class marking where the tab would land.
   */
  makeTabDraggable(btn, editorId) {
    btn.draggable = true;

    const clearMarks = () => {
      for (const el of this.tabsBarEl.querySelectorAll(".myst-tab-button")) {
        el.classList.remove("drop-before", "drop-after");
      }
    };

    btn.addEventListener("dragstart", (ev) => {
      this.draggedTabId = editorId;
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", editorId);  // required by WebKit
      btn.classList.add("dragging");
    });

    btn.addEventListener("dragover", (ev) => {
      if (!this.draggedTabId || this.draggedTabId === editorId) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "move";
      const rect = btn.getBoundingClientRect();
      const before = ev.clientX - rect.left < rect.width / 2;
      clearMarks();
      btn.classList.add(before ? "drop-before" : "drop-after");
    });

    btn.addEventListener("dragleave", () => btn.classList.remove("drop-before", "drop-after"));

    btn.addEventListener("drop", (ev) => {
      if (!this.draggedTabId || this.draggedTabId === editorId) return;
      ev.preventDefault();
      // Recomputed from the pointer rather than read back from the class: a
      // dragleave fired just before the drop would have cleared it.
      const rect = btn.getBoundingClientRect();
      const before = ev.clientX - rect.left < rect.width / 2;
      const dragged = this.openTabs.get(this.draggedTabId)?.buttonEl;
      clearMarks();
      if (!dragged) return;
      btn.parentNode.insertBefore(dragged, before ? btn : btn.nextSibling);
      this.syncTabOrderFromDom();
    });

    btn.addEventListener("dragend", () => {
      btn.classList.remove("dragging");
      clearMarks();
      this.draggedTabId = null;
    });
  }

  /**
   * Take the bar's order as the truth and align the rest on it.
   *
   * persistTabOrder() writes the keys of openTabs, which is insertion order,
   * not what is on screen: moving a button without rebuilding that Map would
   * store the old order and the tabs would jump back at the next start.
   */
  syncTabOrderFromDom() {
    const ids = [...this.tabsBarEl.querySelectorAll(".myst-tab-button")]
      .map((el) => el.dataset.editorId)
      .filter((id) => this.openTabs.has(id));
    const reordered = new Map();
    for (const id of ids) reordered.set(id, this.openTabs.get(id));
    // Anything the bar does not show keeps its place at the end, so a tab can
    // never be lost by a reordering.
    for (const [id, info] of this.openTabs) if (!reordered.has(id)) reordered.set(id, info);
    this.openTabs = reordered;
    this.persistTabOrder();
  }

  updateTabLabel = (editorId) => {
    const tabInfo = this.openTabs.get(editorId);
    if (!tabInfo) return;
    const label = tabInfo.buttonEl.querySelector(".myst-tab-label");
    const name = tabInfo.tabState.currentFileName || "untitled";
    label.textContent = name;
    tabInfo.buttonEl.classList.toggle("active", editorId === this.activeTabId);
  };

  updateTabLabel = (editorId) => {
  const tabInfo = this.openTabs.get(editorId);
  if (!tabInfo) return;
  const label = tabInfo.buttonEl.querySelector(".myst-tab-label");
  const name = tabInfo.tabState.currentFileName || "untitled";
  label.textContent = name;
  tabInfo.buttonEl.classList.toggle("active", editorId === this.activeTabId);
  
  // The file decides the language, and this is the one place every change of
  // file goes through -- opening, restoring a session, saving under a new
  // name. A no-op unless the language actually changes.
  applyLanguageForFile(editorId, name, tabInfo.tabState.currentFileHandle);

  // Tooltip with complete path (Tauri)
    if (isTauri()) {
      const handle = tabInfo.tabState.currentFileHandle;
      if (handle) {
        tabInfo.buttonEl.title = typeof handle === 'string' ? handle : handle.name;
      } else {
        tabInfo.buttonEl.title = "";
      }
    };
  }

  showOnlyTab(editorId) {
    for (const [id, tabInfo] of this.openTabs.entries()) {
      if (tabInfo.container) tabInfo.container.style.display = id === editorId ? "block" : "none";
      tabInfo.buttonEl.classList.toggle("active", id === editorId);
    }
  }

  touchTab(editorId) {
    const tabInfo = this.openTabs.get(editorId);
    if (tabInfo) tabInfo.lastActiveAt = Date.now();
  }

  async suspendTab(editorId) {
    const tabInfo = this.openTabs.get(editorId);
    if (!tabInfo || !tabInfo.mounted || editorId === this.activeTabId) return;

    try {
      await tabInfo.tabState.autosave();
    } catch (err) {
      console.warn("Autosave before suspend failed:", err);
    }

    tabInfo.savedText = window.myst_editor[editorId]?.text ?? "";
    window.myst_editor[editorId]?.remove();
    // The widgets it built go with it: see `clearCellCache`. A host kept past
    // the instance that made it comes back into a different shadow root, where
    // its editor no longer takes a keystroke.
    clearCellCache(editorId);
    tabInfo.container.innerHTML = "";
    tabInfo.mounted = false;
  }

  checkSuspendInactiveTabs() {
    const now = Date.now();
    for (const [id, tabInfo] of this.openTabs.entries()) {
      if (id === this.activeTabId || !tabInfo.mounted) continue;
      if (now - tabInfo.lastActiveAt > config.suspendAfterMs) this.suspendTab(id);
    }
  }

  async activateTab(editorId) {
    this.activeTabId = editorId;
    this.touchTab(editorId);
    const tabInfo = this.openTabs.get(editorId);
    // A tab mounted before the site was started holds a stale URL for the
    // "MyST site" view; it is asked again each time the tab comes forward.
    tabInfo?.tabState?._refreshSiteUrl?.();
    if (tabInfo.tabState.currentFileHandle && !tabInfo.mounted && !tabInfo.savedText){ //Startup
      const fileHandle = tabInfo.tabState.currentFileHandle;
      await localUtils.loadWorkingFolderOnStartup();
      const fileData = await tabInfo.tabState.loadFileFromHandle(fileHandle);
      if (fileData) {
        await localUtils.addRecentFileHandle(fileHandle);
        tabInfo.savedText = typeof fileData === "string" ? fileData : await fileData.text();
      } else {
        // The file behind the restored handle could not be read. Falling through
        // would mount the new-file template into a tab still pointing at that
        // path, and the first autosave would write the template over it. Break
        // the link instead and say so.
        await tabInfo.tabState.detachFileHandle();
        this.updateTabLabel(editorId);
      }
    } 
    // Read here rather than held in a field: the template is a string
   // config.js already loaded, and a copy taken in the constructor was one more
   // thing that could be stale.
    const content = tabInfo.savedText ?? getNewFileTemplate();

    if (!tabInfo.mounted) {
      mountEditor({
        editorId,
        tab: tabInfo.tabState,
        container: tabInfo.container,
        initialContent: content,
        editorOptions: this.editorOptions,
        getAllEditorIds: this.getAllEditorIds,
        updateTabLabel: this.updateTabLabel,
        openFileHandleInTab: (handle) => this.openFileHandleInTab(handle),
        openTab: () => this.openTab(),
      });
      // S'assurer que le tabState considère ce contenu initial comme propre
      tabInfo.tabState.markSaved(content);
      tabInfo.mounted = true;
    }

    this.showOnlyTab(editorId);
    // Mettre à jour currentFileDir pour le tab actif
    const activeHandle = tabInfo.tabState.currentFileHandle;
    currentFileDir.value = typeof activeHandle === "string" ? parentDir(activeHandle) : null;
    localUtils.saveActiveTabId(this.activeTabId);
    
  }

  closeTab(editorId) {
    const tabInfo = this.openTabs.get(editorId);
    if (!tabInfo) return;

    const removeTab = () => {
      // Marked closed, and its listeners taken down, *before* anything else.
      // Editor ids are reused -- `nextAvailableEditorId()` hands back the
      // lowest free one -- so anything of this tab's that outlives it will
      // answer for the next tab to take that id. A document listener still
      // holding this tab would then write that document's text into this
      // tab's file, which is how a closed tab's file came back holding the
      // contents of a file opened after it.
      tabInfo.tabState.closed = true;
      if (tabInfo.tabState._onCellRan) {
        document.removeEventListener("pyodide-cell-ran", tabInfo.tabState._onCellRan);
        tabInfo.tabState._onCellRan = null;
      }
      if (tabInfo.mounted) window.myst_editor[editorId]?.remove();
      clearCellCache(editorId);
      tabInfo.container.remove();
      tabInfo.buttonEl.remove();
      tabInfo.tabState.delKeyFromDB();
      this.openTabs.delete(editorId);
    };

    if (this.activeTabId !== editorId) {
      removeTab();
    } else {
      const remaining = [...this.openTabs.keys()].filter((id) => id !== editorId); // <-- correctif
      if (remaining.length > 0) {
        removeTab();
        const prev = remaining.sort((a, b) => (this.openTabs.get(b).lastActiveAt ?? 0) - (this.openTabs.get(a).lastActiveAt ?? 0))[0];
        this.activateTab(prev);
      } else {
        this.openTab();
        removeTab();
      }
    }
    this.persistTabOrder();
}

  async persistTabOrder() {
    // Delegated to localUtils to keep TabManager storage-agnostic
    await localUtils.saveOpenTabsOrder([...this.openTabs.keys()]);
  }

  updateTabDirtyIndicator(editorId, isDirty) {
    const tabInfo = this.openTabs.get(editorId);
    if (!tabInfo) return;
    tabInfo.buttonEl.classList.toggle("dirty", isDirty);
  }

  createTabShell(editorId) {
    // const tabState = localUtils.createTabState(editorId, () => this.updateTabLabel(editorId));
    const tabState = localUtils.createTabState(
      editorId,
      () => this.updateTabLabel(editorId),
      (isDirty) => this.updateTabDirtyIndicator(editorId, isDirty),
    );
    const container = this.createTabContainer(editorId);
    const buttonEl = this.createTabButton(editorId);

    this.openTabs.set(editorId, {
      tabState,
      mounted: false,
      lastActiveAt: Date.now(),
      savedText: null,
      container,
      buttonEl,
    });
    return editorId;
  }

  openTab(editorId) {
    editorId = editorId ?? this.nextAvailableEditorId();
    this.createTabShell(editorId);
    this.activateTab(editorId);
    this.updateTabLabel(editorId);
    this.persistTabOrder();
    // this.updateTabDirtyIndicator(editorId);
    // CORRECTION : Passer l'état dirty explicite de tabState
    const tabInfo = this.openTabs.get(editorId);
    this.updateTabDirtyIndicator(editorId, tabInfo?.tabState.dirty ?? false);
    return editorId;
  }

  async restoreTabs() {
    // Before any tab exists, so that a restored id is counted as used rather
    // than handed out again.
    await this.seedEditorIds();
    const savedOrder = await localUtils.getOpenTabsOrder();
    const lastActiveTabId = await localUtils.getActiveTabId();
    console.log("Restoring tabs:", savedOrder);
    if (!savedOrder || savedOrder.length === 0) {
      this.openTab();
      return;
    }

    // A tab per saved id, except when two of them claim the same file. That
    // could happen through paths that bypassed the duplicate check, and once
    // stored the duplicate came back at every start: restoring is where it has
    // to be broken, since nothing else revisits the saved order.
    const seen = new Map();   // file key → editorId that kept it
    for (const editorId of savedOrder) {
      const stored = await localUtils.getStoredFileHandle(editorId);
      const key = typeof stored === "string" ? stored : stored?.name ?? null;
      if (key && seen.has(key)) {
        console.warn(`[tabs] ${editorId} held the same file as ${seen.get(key)} (${key}); dropping the duplicate`);
        await localUtils.setStoredFileHandle(editorId, null);
        continue;
      }
      if (key) seen.set(key, editorId);
      this.createTabShell(editorId);
      await this.prefillTabLabel(editorId);
    }
    if (this.openTabs.size === 0) {
      this.openTab();
      return;
    }
    if (seen.size !== savedOrder.length) await this.persistTabOrder();
    if (lastActiveTabId && this.openTabs.has(lastActiveTabId)) {
      // console.log("Restoring last active tab:", lastActiveTabId);
      this.activateTab(lastActiveTabId);
    } else {
      // Not savedOrder[0]: that id may be one of the duplicates just dropped.
      this.activateTab([...this.openTabs.keys()][0]);
    }
    
  }


  async prefillTabLabel(editorId) {
    const storedHandle = await localUtils.getStoredFileHandle(editorId);
    const tabInfo = this.openTabs.get(editorId);

    if (!tabInfo) return;

    let fileName = "Untitled";

    if (storedHandle) {
      if (typeof storedHandle === "string") {
        // Direct string path (Tauri macOS/Windows)
        fileName = baseNameOf(storedHandle) || "Untitled";
      } else if (typeof storedHandle === "object" && storedHandle.name) {
        // FileSystemFileHandle (Web API)
        fileName = storedHandle.name;
      }
      tabInfo.tabState.currentFileHandle = storedHandle;
    }

    // Assign to tab state and refresh DOM label
    tabInfo.tabState.currentFileName = fileName;
    this.updateTabLabel(editorId);
  }

  /**
   * The highest number already used, read from what the previous sessions left.
   *
   * Derived rather than stored. A persisted counter is a thing that can be lost
   * -- cleared storage, another machine, a corrupted entry -- and losing it
   * would hand out an id that is already in use somewhere, which is the whole
   * defect this is meant to end. What exists cannot be lost without the ids
   * themselves going with it.
   *
   * It also means there is nothing to migrate: the ids of the current session
   * simply become the floor, and the next ones start above them.
   */
  async seedEditorIds() {
    let max = 0;
    const note = (id) => {
      const m = /^myst-(\d+)$/.exec(String(id ?? ""));
      if (m) max = Math.max(max, Number(m[1]));
    };
    try {
      (await localUtils.getOpenTabsOrder())?.forEach?.(note);
    } catch (err) {
      console.warn("[tabs] the saved order could not be read:", err);
    }
    try {
      const PREFIX = "storedFileHandle:";
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(PREFIX)) note(key.slice(PREFIX.length));
      }
    } catch {
      /* no localStorage: the open tabs below are then the only floor */
    }
    [...this.openTabs.keys()].forEach(note);
    this.idFloor = max;
    console.log("[tabs] ids start above", max);
  }

  /**
   * A new id, never one that has been used before.
   *
   * This used to return the lowest free one, so closing `myst-2` and opening a
   * tab gave `myst-2` back. Anything of the first tab's that outlived it -- a
   * listener, a timer, a cache entry, an id noted somewhere -- then answered
   * for the second, silently. That cost two files on 23 October: a document
   * listener still holding the closed tab wrote the new tab's text into the old
   * tab's file.
   *
   * A counter that never goes down turns that whole class of bug into a
   * non-event: whatever still holds a dead id now matches nothing, for ever.
   *
   * No upper bound, deliberately. `Number.MAX_SAFE_INTEGER` is some nine
   * thousand million million; at one new tab per second it takes a few hundred
   * million years. What does grow is the storage each id leaves behind, and
   * that is answered by removing it when the tab closes, not by reusing names.
   */
  nextAvailableEditorId() {
    this.idFloor += 1;
    // Belt and braces: a floor read before a tab existed must not collide with
    // one that does.
    while (this.openTabs.has(`myst-${this.idFloor}`)) this.idFloor += 1;
    return `myst-${this.idFloor}`;
  }

  async findTabForHandle(fileHandle) {
    for (const [, tabInfo] of this.openTabs.entries()) {
      if (await areHandlesEqual(tabInfo.tabState.currentFileHandle, fileHandle)) {
        return tabInfo.tabState.editorId;
      }
    }
    return null;
  }

  async openFileLinkInTab(relativeHref) {
    const cleanHref = relativeHref.replace(/^\.\//, "");
    // A link to another document may carry a fragment, and in principle a
    // query string; neither is part of the path. They used to be left in it,
    // so `doc.md#section` was looked up as a file of that name, which does not
    // exist -- the tab opened empty. The fragment is kept aside instead, and
    // honoured once the file is in front of the reader.
    const [pathPart, fragment] = splitHref(cleanHref);
    const dir = currentFileDir.value

    const absolutePath = `${dir.replace(/\/+$/, "")}/${pathPart}`;
    const targetPath = absolutePath.replaceAll("\\", "/");

    await this.openFileHandleInTab(targetPath, fragment); // reuse the mechanism already in place!
  }

  async openFileHandleInTab(fileHandle, fragment = null) {
    const existingId = await this.findTabForHandle(fileHandle);
    if (existingId) {
      await this.activateTab(existingId);
      scrollToAnchorInTab(existingId, fragment);
      return;
    }

    const editorId = this.nextAvailableEditorId();
    this.createTabShell(editorId);
    const tabInfo = this.openTabs.get(editorId);

    const fileData = await tabInfo.tabState.loadFileFromHandle(fileHandle);
    if (!fileData) {
      // Nothing could be read at that path. The shell is already in the tab
      // bar at this point, and leaving it there is what put an empty
      // "Untitled" tab in front of the reader instead of an error; it goes
      // away again, and the link is reported rather than silently dropped.
      console.warn(`[tabs] no file to open at ${fileHandle}`);
      this.closeTab(editorId);
      return;
    }

    await localUtils.addRecentFileHandle(fileHandle);
    tabInfo.savedText = typeof fileData === "string" ? fileData : await fileData.text();
    await this.activateTab(editorId);
    tabInfo.tabState.markSaved(tabInfo.savedText);
    scrollToAnchorInTab(editorId, fragment);

    this.updateTabLabel(editorId);
    this.persistTabOrder();
  }
}

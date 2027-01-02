import * as localUtils from "./utils/local_utils.js";
import { resetBibliography } from "./markdown/bibliography.js"
import MystEditor, { predefinedButtons } from "./MystEditor.jsx";
import { gitButton } from "./components/GitPanel.jsx";
import { YCommentsParent } from "./components/Comment";
import { effect } from "@preact/signals";
import { h } from "preact";
import { config, configReady, getNewFileTemplate } from "./config.js";
import { modeForDocument, rememberDocumentMode, RESTORABLE_MODES } from "./utils/viewMode.js";

/** A folder's name goes into the bar as HTML, and may hold anything. */
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

await configReady();


// Styles dynamiques
import codeMirrorCss from "./styles/codemirror-addition.css?inline";
import previewCss from "./styles/preview.css?inline";
import frontmatterCss from "./styles/frontmatter.css?inline";
import footnotesCss from "./styles/footnotes.css?inline";
import bibliographyCss from "./styles/biblio.css?inline";
import editorTabsCss from "./styles/editor-tabs.css?inline";
import pyodideCellsCss from "./styles/pyodide-cells.css?inline";
import katexCss from "katex/dist/katex.min.css?inline";

// WorkingDirectory
import { workingDirectory } from "./utils/local_utils.js";

const previewStyle = localUtils.makeStyleSheet(previewCss);
const frontmatterStyle = localUtils.makeStyleSheet(frontmatterCss);
const codeMirrorStyle = localUtils.makeStyleSheet(codeMirrorCss);
const katexCssPlus = katexCss + `
.eq-numbered { position: relative; padding-right: 3em; }
/* Not flush right: inside an admonition the equation div is a direct child of
   the box and gets none of its padding, so a number at \`right: 0\` sat on the
   border. The inset is taken out of the 3em already reserved on the right, so
   nothing moves but the number itself. */
.eq-number { position: absolute; right: 0.5em; top: 50%; transform: translateY(-50%); }
.katex .eqn-num::before { content: none !important; }
`;
const katexStyle = localUtils.makeStyleSheet(katexCssPlus);
const editorTabsStyle = localUtils.makeStyleSheet(editorTabsCss);
const footnotesStyle = localUtils.makeStyleSheet(footnotesCss);
const bibliographyStyle = localUtils.makeStyleSheet(bibliographyCss);
const pyodideCellsStyle = localUtils.makeStyleSheet(pyodideCellsCss);

const usercolors = ["#30bced", "#60c771", "#e6aa3a", "#cbb63e", "#ee6352", "#9ac2c9", "#8acb88", "#14b2c4"];
const urlParams = new URLSearchParams(window.location.search);
const room = urlParams.get("room") || "0";
const username = urlParams.get("username") || Math.floor(Math.random() * 1000).toString();
const color = usercolors[Math.floor(Math.random() * usercolors.length)];

/** A `?bundle=` is followed once, by whichever tab is ready first. */
let bundleOpened = false;

const collabEnabled = !(import.meta.env.VITE_COLLAB == "OFF") && urlParams.get("collab") != "false";
const collabUrl = import.meta.env.VITE_WS_URL ?? urlParams.get("collab_server");

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

import * as mystExport from "./utils/local_utils/mystExport.js";
import { showToast, askForText } from "./utils/utils_ui.js";
// Pour l'effet de bord seul : expose window.mystralJupyterKernels(), la sonde
// du point 50 du backlog. Rien n'en dépend ; elle répond à la question « cette
// machine a-t-elle des noyaux, et mon PATH les voit-il ? ».
import "./utils/local_utils/jupyterKernels.js";
// Idem : window.mystralJupyterStart() / Stop() / Status(), le cycle de vie d'un
// serveur Jupyter local. Rien ne s'en sert ; c'est la marche suivante du même point.
import "./utils/local_utils/jupyterServer.js";
// Et window.mystralJupyterTry() : l'essai de bout en bout par le relais Rust.
import "./utils/local_utils/jupyterLink.js";
// Le moteur Jupyter s'enregistre ici. Il n'est pas choisi pour autant : Pyodide
// s'étant enregistré le premier reste actif jusqu'à useRuntime("jupyter").
import "./markdown/jupyterRuntime.js";
// Le gestionnaire de widgets : importé pour son effet de bord, comme le moteur
// au-dessus. Le module est léger -- les paquets ipywidgets ne sont chargés
// qu'à la première demande, à l'intérieur de `widgetManagerFor` --, mais sans
// cet import rien ne l'évalue et il n'existe pour personne.
import "./markdown/widgetManager.js";


/**
 * A parcel chosen by hand, as a File.
 *
 * An `<input type="file">` rather than the File System Access picker, which
 * Safari does not have at all -- on a tablet this is the only way to reach
 * the Files app, and it is enough, since a parcel is read and never written.
 */
function pickBundleFile() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".zip,application/zip";
    input.style.display = "none";
    document.body.appendChild(input);
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(value);
    };
    input.addEventListener("change", () => settle(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => settle(null), { once: true });
    input.click();
  });
}

export function makeButtons(tab, getAllEditorIds, updateTabLabel, openFileHandleInTab) {
  // Named rather than picked by index out of defaultButtons: the previous
  // [1,2,3,4,6] silently selected something else whenever that list changed.
  const reducedButtons = [
    predefinedButtons.settings,
    // Desktop only: it reads a repository through the git of the machine.
    ...(isTauri ? [gitButton] : []),
    // "Copy document as HTML" and "Print document as pdf" only in the web
    // build. The desktop one has the export menu, which writes real files
    // through myst; on the web these two are the only way to get the document
    // out at all.
    ...(isTauri ? [] : [predefinedButtons.copyHtml, predefinedButtons.printToPdf]),
    // predefinedButtons.refresh — "Refresh issue links" drives the upstream
    // issue-tracker integration, which this fork does not use. Left here
    // rather than deleted, so the button can be brought back if that
    // integration ever is.
    predefinedButtons.suggestMode,
  ];
  return reducedButtons.concat([
    {
      text: h("span", { style: "font-size:1.5em" }, "☀︎/☾"),
      tooltip: "Toggle theme",
      action: async () => await localUtils.toggleEditorTheme(getAllEditorIds),
    },
    {
      id: "recent-files",
      text: h("span", { style: "font-size:1.5em" }, "📂"),
      tooltip: "Open a file",
      action: async () => {
        try {
          const fileHandle = await tab.selectMarkdownFile();
          if (fileHandle) await openFileHandleInTab(fileHandle);
        } catch (err) {
          if (err.name !== "AbortError") console.error("Open file error:", err);
        }
      },
      // The recent files, and under them the other way into a document: a
      // parcel. It belongs here rather than beside the saves -- what one is
      // doing is opening something, and the fact that it arrives zipped is a
      // detail of how it travelled.
      options: async () => [
        ...(await tab.getRecentFileOptions(config.recentFilesMax, openFileHandleInTab)),
        // A link, in the browser only. The application's pages come from
        // inside itself, under an address no server has heard of, so no
        // ordinary server answers a request from it -- a permissive one
        // would, but a web folder is not permissive, and an entry kept for
        // the rare case fails in the common one. Hidden rather than shown
        // and refused, which is how the export menu is handled too. It
        // comes back the day the request goes through the application's own
        // code rather than through its pages; see the backlog.
        !isTauri && {
          id: "open-bundle-url",
          text: "🌐 Open a parcel from a link…",
          action: async () => {
            const address = await askForText({
              title: "Open a course parcel from the web",
              placeholder: "https://example.org/cours/Graphical_models.mystral.zip",
              confirm: "Open",
            });
            if (!address) return;
            try {
              const opened = await tab.openBundleFromUrl(address);
              if (opened) await openFileHandleInTab(opened);
            } catch (err) {
              console.warn("[parcel] the link could not be opened:", err);
              showToast(err?.message ?? "This link could not be opened.", "error", 9000);
            }
          },
        },
        {
          id: "open-bundle",
          text: "📦 Open a parcel…",
          action: async () => {
            const picked = await pickBundleFile();
            if (!picked) return;
            try {
              // A desktop unpacks it into a folder one can edit and commit; a
              // browser mounts it as the read-only folder it already knows how
              // to work in, since it has nowhere to unpack it to.
              const opened = isTauri ? await tab.unpackBundle(picked) : await tab.mountBundle(picked);
              if (opened) await openFileHandleInTab(opened);
            } catch (err) {
              // A file picked by hand may be anything at all -- last week's
              // photos, an archive of something else -- and saying so plainly
              // is the whole of the answer.
              console.warn("[parcel] could not be opened:", err);
              showToast(`${picked.name}: ${err?.message ?? "this file could not be opened."}`, "error", 7000);
            }
          },
        },
      ].filter(Boolean),
    },
    {
      text: h("span", { style: "font-size:1.5em" }, "📄"),
      tooltip: "New file",
      action: async () => {
        //const response = await fetch("./new_file.md");
        //const newFileTemplate = await response.text();
        const newFileTemplate = getNewFileTemplate();
        tab.setEditorText(newFileTemplate);
        await tab.setSubtitle("a new file");
        await tab.setCurrentFile(null);
        updateTabLabel(tab.editorId);
      },
    },
    {
      id: "save-menu",
      text: h("span", { style: "font-size:1.5em" }, "💾"),
      tooltip: tab.currentFileHandle ? "Save" : "Save as...",
      // Clic direct : Sauvegarde intelligente (Save ou Save As selon l'état)
      action: async () => {
        await tab.smartSave();
      },
      // Menu déroulant au survol / clic secondaire
      options: () => [
        {
          id: "save-simple",
          text: "💾 Save",
          action: async () => {
            await tab.smartSave();
          },
        },
        {
          id: "save-as",
          text: "📝 Save as...",
          action: async () => {
            await tab.saveAs();
          },
        },
        // ----
        {
          id: "make-backup",
          text: "⛑️ Make backup",
          action: async () => {
            await tab.handleBackup(); // Call the function to save the backup();
          },
        },
        // ----
        {
          id: "save-reload",
          text: "🔄 Save and reload",
          action: async () => {
            const saved = await tab.smartSave();
            if (!saved) return;
            // Before the reload, and awaited. `beforeunload` cannot do this:
            // stopping the site is asynchronous and the page is gone before it
            // returns, which is why a reload used to leave the port taken. Here
            // there is time, because nothing has been unloaded yet.
            if (mystExport.siteRunning()) {
              try {
                await mystExport.stopSite();
              } catch (err) {
                console.warn("[reload] the site could not be stopped:", err);
              }
            }
            // The Jupyter server too, and for a sharper reason: it is not the
            // port of a preview that it keeps but the kernels themselves. A
            // reloaded page knows of no server and starts another, so each
            // reload used to leave a whole tree behind.
            const jupyterServer = await import("./utils/local_utils/jupyterServer.js");
            if (jupyterServer.jupyterRunning()) {
              try {
                await jupyterServer.stopJupyter();
              } catch (err) {
                console.warn("[reload] the Jupyter server could not be stopped:", err);
              }
            }
            window.location.reload();
          },
        },
        // The document and everything that belongs to it: the cell outputs,
        // the annotations. One entry rather than one per companion, each
        // written only if it exists -- and, on a browser that was given no
        // writable folder, each downloaded, since that is the machine one is
        // usually carrying work off.
        (!isTauri ? {
          id: "save-with-companions",
          text: "💾📎 Save with companions",
          action: async () => { await tab.saveWithCompanions(); },
        } : null),
        // The course as one parcel: a zip, so that a machine without this
        // editor -- the Files app, the Finder -- can still open it.
        {
          id: "export-bundle",
          text: "📦 Export doc parcel",
          action: async () => { await tab.exportBundle(); },
        },
      ].filter(Boolean),
    },
    // Export menu — Tauri only: it shells out to `myst`, which the web build
    // cannot do. Hidden entirely elsewhere rather than shown disabled.
    ...(isTauri ? [{
      id: "export-menu",
      text: h("span", { style: "font-size:1.5em" }, "📦"),
      tooltip: "Export / MyST build",
      // Direct click: the most common export.
      action: async () => { await mystExport.exportCurrentFile(tab, "pdf"); },
      options: () => {
        const running = mystExport.siteRunning();
        // Only while the slide view is open: these two act on the deck as it
        // is cut and drawn on screen, and offering them over an ordinary
        // preview would promise something the pane is not showing.
        const inSlides = window.myst_editor?.[tab.editorId]?.state?.options?.mode?.value === "Slides";
        return [
          {
            id: "export-pdf",
            text: "📕 Export PDF",
            action: async () => { await mystExport.exportCurrentFile(tab, "pdf"); },
          },
          {
            id: "export-tex",
            text: "📐 Export LaTeX",
            action: async () => { await mystExport.exportCurrentFile(tab, "tex"); },
          },
          {
            id: "export-docx",
            text: "📘 Export Word (docx)",
            action: async () => { await mystExport.exportCurrentFile(tab, "docx"); },
          },
          {
            id: "export-html",
            text: "🌐 Export HTML (rendered)",
            action: async () => { await mystExport.exportHtml(tab); },
          },
          ...(inSlides
            ? [
                {
                  id: "export-slides-tex",
                  text: "📐 Export slides (LaTeX Beamer)",
                  action: async () => { await mystExport.exportSlidesLatex(tab); },
                },
                {
                  id: "export-slides-html",
                  // Also the way to a PDF: the exported file opens in the
                  // browser, which prints it as a deck. See docs/slides.md.
                  text: "🖥️ Export slides (HTML)",
                  action: async () => { await mystExport.exportSlides(tab); },
                },
              ]
            : []),
          // ----
          {
            id: "myst-build",
            text: "🏗️ myst build (whole project)",
            action: async () => {
              if (!(await mystExport.hasMystYml(tab))) {
                showToast("No myst.yml in this folder: nothing for myst build to read.", "error", 6000);
                return;
              }
              await mystExport.mystBuild(tab);
            },
          },
          {
            id: "myst-site",
            text: running ? `⏹️ Stop the MyST site` : "🚀 Start the MyST site",
            action: async () => {
              if (mystExport.siteRunning()) {
                await mystExport.stopSite();
                // Through the tab: this menu is built in `makeButtons`, and
                // the function itself lives in `mountEditor`.
                await tab._refreshSiteUrl?.();
                return;
              }
              if (!(await mystExport.hasMystYml(tab))) {
                showToast("No myst.yml in this folder: myst start has no site to serve.", "error", 6000);
                return;
              }
              await mystExport.startSite(tab);
              await tab._refreshSiteUrl?.();
            },
          },
        ];
      },
    }] : []),
    /*{
      text: h("span", { style: "font-size:1.5em" }, "💾"),
      tooltip: "Save file as..",
      action: async () => {
        const content = window.myst_editor[tab.editorId].text;
        if ("showSaveFilePicker" in window) {
          try {
            const handle = await window.showSaveFilePicker({
              suggestedName: tab.currentFileName,
              types: [{ description: "Fichier Markdown", accept: { "text/markdown": [".md"] } }],
            });
            await tab.setCurrentFile(handle);
            const writable = await handle.createWritable();
            await writable.write(content);
            await writable.close();
            updateTabLabel(tab.editorId);
            return;
          } catch (err) {
            if (err.name === "AbortError") return;
          }
        }
        const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = tab.currentFileName;
        a.click();
        URL.revokeObjectURL(a.href);
      },
    },
    {
      id: "saveAndReload",
      text: h("span", { style: "font-size:1.5em" }, "💾↻"),
      tooltip: "Save document and reload page",
      action: async () => {
        const saved = await tab.saveCurrentDoc();
        if (saved) window.location.reload();
      },
    },
    */
    (!isTauri ? {
        id: "workingDirectory",
        text: h("span", { style: "font-size:1.5em" }, "🗃️"),
        tooltip: "Select working directory",
        action: async () => localUtils.selectWorkingFolder(),
      } : {}),
    // The statistics button used to be here. The status bar shows the word and
    // character counts permanently and opens the full table when clicked, so
    // the button had nothing left to say and the toolbar is the shorter for it.
  ]);
}

/**
 * The editor language a file name asks for.
 *
 * Everything is markdown unless the extension says otherwise, which is what
 * the editor is for. YAML is the exception that earns its place: a `myst.yml`
 * opened as markdown has no YAML region at all, so it gets neither colouring
 * nor the language server -- the schema work is wasted on precisely the file
 * it was written for. The map is the place to add `.py` the day there is
 * something to gain from it.
 */
const LANGUAGE_BY_EXTENSION = { yml: "yaml", yaml: "yaml", json: "json" };

export function languageForFile(name) {
  const ext = String(name || "").split(".").pop()?.toLowerCase();
  return LANGUAGE_BY_EXTENSION[ext] ?? "markdown";
}

/**
 * Put a tab in the language its file asks for.
 *
 * Reached through the window registry rather than through a closure, because
 * the caller is the tab manager: the file a tab holds changes after the editor
 * is mounted -- on open, and on save-as -- and the name is known there. The
 * language is a signal the editor's set-up reads, so assigning it rebuilds the
 * editor state over the same text; the guard keeps that from happening on
 * every label refresh, which is most of them.
 */
export function applyLanguage(options, name, path = null) {
  if (!options?.language) return;
  const language = languageForFile(name);
  if (options.language.value !== language) options.language.value = language;
  // The same funnel carries the path: both are facts about the file the tab
  // holds, and both are known at exactly the same moments.
  if (options.filePath) {
    const shown = typeof path === "string" ? path : (path?.name ?? name ?? "");
    if (options.filePath.value !== shown) options.filePath.value = shown;
  }
}

export function applyLanguageForFile(editorId, name, path = null) {
  const options = window.myst_editor?.[editorId]?.state?.options;
  // Nothing to set yet: the tab exists but its editor has not been registered.
  // Not an error and not worth retrying here -- the editor applies it itself
  // once its content is loaded, which is the moment the file is really known.
  if (!options) return;
  applyLanguage(options, name, path);
}

export function mountEditor(mnt_options) {
  const { 
    editorId, 
    tab, 
    container, 
    initialContent, 
    editorOptions, 
    getAllEditorIds, 
    updateTabLabel, 
    openFileHandleInTab, 
    openTab,
  } = mnt_options;
  
  /**
   * Point the "MyST site" view at this document's page, or at nothing.
   *
   * Asked for rather than watched: a server starts and stops from the menu
   * here, and those are the only two moments it can change -- plus the
   * editor's own start-up, in case one was already running. `sitePageUrl`
   * answers "" when there is no server or when it serves another project,
   * which is what makes the view's button disappear.
   *
   * "Site" is deliberately absent from `allowedModes` below: a mode restored
   * from the last session must not open on an empty frame.
   */
  const refreshSiteUrl = async () => {
    const opts = window.myst_editor?.[editorId]?.state?.options;
    if (!opts?.siteUrl) return;
    try {
      opts.siteUrl.value = (await mystExport.sitePageUrl?.(tab)) || "";
    } catch (err) {
      console.warn("[site] the page URL could not be computed:", err);
    }
  };

  // Reachable from the tab manager: a tab activated while a site is already
  // running was mounted before it started, so its URL is stale until asked.
  tab._refreshSiteUrl = refreshSiteUrl;

  //type EditorMode = "Source" | "Preview" | "Both" | "Diff" | "Resolved" | "Outline" | "Inline"; // version typeScript
  const allowedModes = ["Source", "Preview", "Both", "Diff", "Resolved", "Outline", "Inline"];
  const storedMode = localStorage.getItem("editorMode");
  // What this tab's own document was last read in, which wins over all of the
  // above: a mode belongs to a document, and `editorMode` is what is left when
  // there is no document to ask -- a new file. "Slides" is restorable here and
  // not in `allowedModes`, where it would have reopened a plain note as a deck
  // because a deck happened to be the last thing looked at. See utils/viewMode.
  const documentMode = modeForDocument(tab.currentFileKey ?? tab.currentFileHandle);

  // export function mountEditor({ editorId, tab, container, initialContent, editorOptions, getAllEditorIds, updateTabLabel }) {
   MystEditor(
    {
      id: editorId,
      templatelist: "linkedtemplatelist.json",
      initialText: initialContent ?? "",
      title: "[Mystral Studio](https://mystral-studio.readthedocs.io/en/latest/)",
      subtitle: "Template for new files (new_file.md)",
      transforms: editorOptions.transforms ?? [],
      collaboration: {
        enabled: collabEnabled,
        commentsEnabled: collabEnabled,
        resolvingCommentsEnabled: collabEnabled,
        wsUrl: collabUrl ?? "#",
        username,
        room: `${room}-${editorId}`,
        color,
        mode: collabUrl ? "websocket" : "local",
      },
      appKeymap: [
        { key: config.shortcuts.save, preventDefault: true, run: () => { tab.smartSave();  return true; } },
        // Goes through openFileHandleInTab, like the toolbar button: opening
        // straight into this tab is what let the same file end up in two.
        { key: config.shortcuts.open, preventDefault: true, run: () => {
          (async () => {
            const handle = await tab.selectMarkdownFile();
            if (handle) await openFileHandleInTab(handle);
          })().catch((err) => console.error("Open file error:", err));
          return true;
        } },
        { key: config.shortcuts.newTab, preventDefault: true, run: () => { setTimeout(() => openTab(), 0);  return true; } },
      ],
      getBibliographyDirectory: () => localUtils.getWorkingDirectory().value,
      onReady: ({ state }) => {
        // The mode this document is being read in, written down as it changes.
        // Here rather than beside the two places that set it -- the toolbar's
        // buttons and the keyboard shortcuts -- because here is where the tab
        // and its options are both in hand, and because a third route added
        // later would be remembered without knowing about any of this.
        effect(() => {
          const mode = state.options.mode.value;
          rememberDocumentMode(tab.currentFileKey ?? tab.currentFileHandle, mode);
        });
        // The running site follows the runs. A run is the moment the outputs
        // change, and the only one the editor can see -- an output is not a
        // source, so nothing marks the document as modified. Pushing them is
        // therefore a save, and `tab.autosave()` carries the whole condition
        // on its own: it does nothing unless the user has left autosave on,
        // which is their consent to the editor writing by itself. No setting
        // of our own asks again what has already been answered.
        // What the "MyST site" view points at. Empty unless a server is running
        // for this document's project, which is also what makes the view's
        // button appear at all.
        refreshSiteUrl();

        let followTimer = null;
        const onCellRan = (ev) => {
          if (ev.detail?.owner !== editorId) return;
          // Belt and braces against the hazard above: a tab that has been
          // closed never writes again, whatever reaches its listener.
          if (tab.closed) return;
          if (!mystExport.siteRunning?.() || !tab.autoSaveEnabled) return;
          // `runAllCells` clicks the buttons one after another, so this waits
          // for the series to settle rather than saving once per cell.
          clearTimeout(followTimer);
          followTimer = setTimeout(async () => {
            // Closed while the timer was pending: the handle still points at
            // this tab's file, and the editor it would read from belongs to
            // somebody else by now.
            if (tab.closed) return;
            // `tab.autosave()` would be the obvious call and it is the wrong
            // one: it writes only when the document is dirty, and re-running a
            // cell changes no text -- an output is not a source. Nothing was
            // written, so the watcher never fired and the site stayed a run
            // behind. What is wanted here is precisely a write of a document
            // that has not changed. `autoSaveEnabled` is still the condition,
            // since it is the user's consent to the editor writing by itself;
            // only the action differs.
            try {
              if ((await tab.saveCurrentDoc?.({ interactive: false })) === false) {
                showToast("The site was not updated: the document could not be saved.", "warning", 8000);
              }
            } catch (err) {
              console.warn("[site] the follow-up save failed:", err);
            }
          }, 600);
        };
        // Removed first: onReady runs again when a tab is remounted, and a
        // second listener would save twice. The tab manager removes it for
        // good when the tab closes -- `tab._onCellRan` is the handle it uses,
        // and leaving one behind is not a leak but a hazard: editor ids are
        // reused (`nextAvailableEditorId` returns the lowest free one), so a
        // listener outliving its tab answers for the next tab to take that id,
        // and writes that document's text into this tab's file.
        if (tab._onCellRan) document.removeEventListener("pyodide-cell-ran", tab._onCellRan);
        tab._onCellRan = onCellRan;
        document.addEventListener("pyodide-cell-ran", onCellRan);

        let commentsLoaded = false;
        let loadStarted = false;
        effect(async () => {
          const view = state.editorView.value;
          if (view && !tab.editorReady && !loadStarted) {
            loadStarted = true;
            tab.setEditorReady(false);
            await tab.applyThemeAtStartup();
            await localUtils.applyCustomCss(editorId); 
            await localUtils.loadImageFolderOnStartup();
            await localUtils.loadWorkingFolderOnStartup();
            await localUtils.pruneRecentFileHandlesOnce();

            let rawContent = initialContent || null;
            if (!rawContent) {
              const pathResult = await localUtils.loadFileFromPathParam();
              if (pathResult) {
                tab.setCurrentFilePathParam(pathResult.path);
                rawContent = pathResult.content;
              } else {
                const fileData = await tab.loadFileOnStartup();
                rawContent = fileData ? await fileData.text() : "";
                console.log("File read in onReady");
              }
            }

            if (!rawContent) {
              rawContent = initialContent;
            }


            tab.setEditorText(rawContent);
            updateTabLabel(editorId);
            // The file is only known now -- a tab is mounted before its
            // content is read -- and the editor is certainly up here, since
            // this runs from its own onReady. The tab manager's call covers
            // what happens afterwards: an open, a save under another name.
            applyLanguage(state.options, tab.currentFileName, tab.currentFileHandle);
            tab.markSaved(rawContent);
            if (view && !commentsLoaded) {
              commentsLoaded = true;
              await tab.loadCommentsForCurrentFile();
            }
            tab.setEditorReady(true);
            // A course published at an address, opened by following it.
            //
            // `?bundle=` is what makes a parcel a way of distributing a
            // course rather than only of carrying one: a link sent to a
            // class opens the deck, its figures and its annotations, on
            // whatever machine follows it, each keeping its own afterwards.
            // Only the first tab, and only once -- a reload should reopen
            // what is already there rather than fetch it again.
            // The view a link asks for, which is the other half of handing a
            // course out: "open this in the deck" is part of what one means
            // by sending it. An explicit ask outranks what this document was
            // last read in, and the spelling is forgiving -- `?mode=slides`
            // is how a person writes it.
            const modeParam = urlParams.get("mode") ?? urlParams.get("view");
            if (modeParam) {
              // The names a person writes, beside the names the editor uses:
              // one asks for the dual pane and for the deck, not for "Both"
              // and "Slides", and a link refused over a word is a link that
              // looks broken.
              const alias = { dual: "Both", deck: "Slides", slideshow: "Slides", toc: "Outline", src: "Source" };
              const asked = String(modeParam).trim().toLowerCase();
              // A projection is the slide view and then the talk itself: the
              // link a class is given opens the deck on the screen rather
              // than in the editor. True fullscreen is not asked for here --
              // a browser grants it to a gesture and not to an address --
              // but the pane covers the window all the same, which is what
              // the projection was built to survive.
              const projecting = ["present", "presentation", "projection", "projector", "show"].includes(asked);
              const wanted = projecting ? "Slides" : (alias[asked] ?? RESTORABLE_MODES.find((m) => m.toLowerCase() === asked));
              if (wanted) state.options.mode.value = wanted;
              if (projecting) {
                // The view attaches when the mode takes, and it has slides
                // to show only once the document has rendered. Asked for
                // until it can be heard, and given up on rather than left
                // asking: four seconds is a document that is not coming.
                const askToPresent = (tries = 0) => {
                  const pane = state.text.preview.value;
                  if (pane?.querySelector("html-chunk")) return void pane.dispatchEvent(new CustomEvent("myst-present"));
                  if (tries < 40) setTimeout(() => askToPresent(tries + 1), 100);
                  else console.warn("[mode] the address asked for a projection, but no slide was ready to show.");
                };
                askToPresent();
              }
              else console.warn(`[mode] the address asks for "${modeParam}", which is not a view: ${RESTORABLE_MODES.join(", ")}.`);
            }
            const bundleParam = urlParams.get("bundle");
            if (bundleParam && !bundleOpened) {
              bundleOpened = true;
              try {
                const opened = await tab.openBundleFromUrl(bundleParam);
                if (opened) await openFileHandleInTab(opened);
              } catch (err) {
                console.warn("[parcel] the link in the address could not be opened:", err);
                showToast(err?.message ?? "The parcel in this address could not be opened.", "error", 9000);
              }
            }
            // Here the shadowRoot exists, then 
            effect(() => {
              const shadowRoot = document.getElementById(editorId)?.shadowRoot;
              const subtitle = shadowRoot?.getElementById("document-subtitle");
              if (!subtitle) return;

              const text = tab.subtitleText.value;

              let dirName = "Undefined";
              if (isTauri) {
                const dir = localUtils.currentFileDir.value;
                if (dir) dirName = localUtils.fileName(dir);
              } else {
                const dir = workingDirectory.value;
                if (dir) dirName = typeof dir === 'string' ? localUtils.fileName(dir) : dir.name;
              }

              // The folder's name is a control, not a label: `workdir-chip`
              // is what the bar listens for to open the menu of files that
              // can be opened from there. Escaped, since a folder may be
              // called anything at all and this is written as HTML.
              const chip = `<span class="workdir-chip" role="button" tabindex="0" title="Open a file from this folder">${escapeHtml(dirName)}<span class="workdir-caret">\u25BE</span></span>`;
              subtitle.innerHTML = "Editing " + escapeHtml(text) + "  &emsp; - &emsp;   Working dir: " + chip;
            });
          }
        });
          effect(() => {
            const currentText = state.text.text.value;
            tab.checkDirty(currentText);
          });
          // Auto-save is a user setting now, not a toolbar button: the toggle
          // is the single source of truth, and each tab follows it.
          effect(() => {
            const setting = state.userSettings.value.find((s) => s.id === "autosave");
            if (setting) tab.autoSaveEnabled = setting.enabled;
          });
          effect(() => {
            const ycomments = state.collab.value?.ycomments;
            if (ycomments) tab.registerYComments(ycomments);
          });
            // Rerender la preview des images et de la biblio quand le workingDirectory change
          effect(() => {
            const dir = workingDirectory.value;
            if (dir) {
              resetBibliography(editorId);
              state.cache.transform.clear();
              state.text.rerender();
            }
          });
      },
      additionalStyles: [codeMirrorStyle, katexStyle, previewStyle, frontmatterStyle, footnotesStyle, bibliographyStyle, pyodideCellsStyle],
      /*mapUrl: (tag, url) => {
            if (tag !== "img") return url;
            
            // Sous Tauri, on résout le chemin immédiatement de façon synchrone
            if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
              const resolved = localUtils.resolveImageSync(url)
              return localUtils.resolveImageSync(url);
            }
            
            // En version Web standard, on conserve l'appel asynchrone
            return localUtils.resolveImage(url);
          },*/
      mapUrl: (tag, url) => {
        if (tag !== "img") return url;
        return localUtils.resolveImage(url); // async, fonctionne pour Tauri et Web
      },
      //mode: "Both", // Source
      // mode: allowedModes.includes(config.editorMode) ? config.editorMode : "Both",
      mode:
        documentMode ??
        (allowedModes.includes(storedMode) ? storedMode : allowedModes.includes(config.editorMode) ? config.editorMode : "Both"),
      customRoles: editorOptions.customRoles ?? [],
      customDirectives: editorOptions.customDirectives ?? [],
      includeButtons: makeButtons(tab, getAllEditorIds, updateTabLabel, openFileHandleInTab),
      openFileInTab: openFileHandleInTab,
      // The menu behind the folder's name in the bar. The folder is the one
      // the bar names, which under Tauri is the document's own and in the
      // browser the chosen working folder -- the same two the subtitle reads,
      // so the menu can never list a folder other than the one on show.
      folderBrowser: {
        current: () => (isTauri ? localUtils.currentFileDir.value : workingDirectory.value),
        name: (ref) => (typeof ref === "string" ? localUtils.fileName(ref) : (ref?.name ?? "")),
        list: (ref) => localUtils.listDirectory(ref),
        open: (ref) => openFileHandleInTab(ref),
      },
      // `dict` is only the fallback now: a document's own frontmatter
      // `language:` wins, and config.json sets what applies when it declares
      // none. See extensions/spellchecker.js.
      spellcheckOpts: {
        dict: config.spellcheck?.language || "en_US",
        dictionaryPath: `${window.location.pathname}dictionaries`,
      },
      // The schema the YAML language server validates against: completion of
      // the frontmatter keys, and a diagnostic on one that does not exist.
      //
      // Only the frontmatter schema is named. Its sibling `myst.schema.json`
      // is reached by the extension itself, which switches to it for a
      // document that reads like a project configuration -- see
      // extensions/yamlLSPExtension.js. Which of the two applies is a property
      // of the text, not of the editor, so it is not a setting.
      //
      // Same shape as `dictionaryPath` above, and for the same reason: a path
      // relative to where the application is served answers for the desktop
      // build and for the web one alike. `yamlSchema: false` in config.json
      // turns the whole thing off.
      //
      // A path, not a full URL, and deliberately: the worker turns the
      // document's `file:///` uri into `self.location.origin` before fetching
      // (see lsp/yamlLSPWorker.js), so what it needs is something that
      // resolves against the origin. `new URL(...).pathname` is how a page
      // served from `/index.html` still yields `/schemas/...` rather than
      // `/index.htmlschemas/...`.
      yamlSchema:
        config.yamlSchema === undefined
          ? new URL("schemas/frontmatter.schema.json", window.location.href).pathname
          : config.yamlSchema,
      // The foot of the window. A setting rather than a build test: the bar
      // says what it can say on each platform -- the branch and the path are
      // simply absent on the web -- and someone who wants the height back
      // writes `statusBar: false` in config.json.
      statusBar: config.statusBar !== false,
      editorPadding: config.editorPadding ?? "0 20px",
      captionFontSize: config.captionFontSize ?? "0.9em",
      // Clamped rather than trusted: the value ends up in a CSS zoom, where a
      // typo such as 40 instead of 4 would leave a bar with no room for
      // anything else and no obvious way back.
      topbarScale: Math.min(3, Math.max(0.6, Number(config.topbarScale) || 1)),
      syncScroll: true,
    },
    container,
  );
}


/**
 * Sidecar persistence — Pyodide cell outputs and namespace.
 * Tauri: sidecar file co-located with .md  (<name>.myst.cache.json)
 * Web:   IndexedDB entry keyed by stable fileKey (workspaceName_fileName)
 */
import { get as idbGet, set as idbSet } from "idb-keyval";
import { isTauri, workingDirectory, whenEditorPythonSpace } from "./fs.js";
import {
  cellCache,
  OWNER_SEP,
  restoredOutputCache,
} from "../../markdown/pyodideRunner";
// Taking a namespace away and putting it back are verbs of the runtime
// contract; which engine holds that namespace is not this module's business.
import { runtime, SHARED_SPACE } from "../../markdown/cellRuntime.js";
import { chooseEngineForSpace } from "../../markdown/engineChoice.js";
import { evalCache } from "../../markdown/markdownPyodide";
import { showToast } from "../utils_ui.js";

/**
 * Format of the files this module writes.
 *
 * 2 — a snapshot names the namespace it was taken from (`python_space`), and
 *     holds only the variables and the cells of its own document. Since the
 *     day a second engine existed it also names the engine that took it
 *     (`python_engine`); a file written before that is read as Pyodide's,
 *     which is what it was.
 * 1 — written when there was one namespace for every document: the snapshot was
 *     a dump of the shared globals and the cells were everyone's. Such a file
 *     cannot be told apart from a correct one by looking at its contents, so
 *     its namespace is not restored at all -- it would pour other documents'
 *     variables into this one. Its cell outputs are harmless: they are keyed by
 *     the cell's code, so only this document's own cells can match.
 */
const SIDECAR_VERSION = 2;

// ── Path / key helpers ────────────────────────────────────────────────────────

/** /path/to/doc.md → /path/to/doc.myst.cache.json  (Tauri only) */
function getSidecarPath(filePath) {
  return filePath.replace(/(\.[^./]+)?$/, ".myst.cache.json");
}

/** IndexedDB key prefix for web sidecar storage. */
const IDB_SIDECAR_PREFIX = 'myst:sidecar:';

// ── Disk / IDB I/O ────────────────────────────────────────────────────────────

/**
 * Read sidecar JSON, or null if absent / unreadable.
 * @param {string} fileKeyOrPath  Tauri: absolute path; Web: stable fileKey string
 */
export async function loadSidecar(fileKeyOrPath) {
  if (!fileKeyOrPath) return null;
  if (isTauri()) {
    const path = getSidecarPath(fileKeyOrPath);
    try {
      const { readTextFile } = await import("@tauri-apps/plugin-fs");
      const text = await readTextFile(path);
      console.log("[sidecar] loaded from file:", path);
      return JSON.parse(text);
    } catch {
      return null; // file not found — normal on first open
    }
  } else {
    try {
      const data = await idbGet(IDB_SIDECAR_PREFIX + fileKeyOrPath);
      if (data) console.log("[sidecar] loaded from IndexedDB:", fileKeyOrPath);
      return data ?? null;
    } catch {
      return null;
    }
  }
}

/** Write sidecar JSON (Tauri: file; Web: IndexedDB). */
async function writeSidecar(fileKeyOrPath, data) {
  if (isTauri()) {
    const path = getSidecarPath(fileKeyOrPath);
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    await writeTextFile(path, JSON.stringify(data, null, 2));
  } else {
    await idbSet(IDB_SIDECAR_PREFIX + fileKeyOrPath, data);
  }
}

// ── Web-filesystem helpers (workingDirectory) ────────────────────────────────

/** Derive sidecar filename from a markdown filename: foo.md → foo.myst.cache.json */
function getSidecarName(fileName) {
  return fileName.replace(/(\.[^./]+)?$/, ".myst.cache.json");
}

/**
 * Write sidecar JSON to workingDirectory as a real file (web only).
 * Returns true on success, false if workingDirectory unavailable.
 */
async function writeSidecarToWorkdir(fileName, data) {
  const dir = workingDirectory.value;
  if (!dir) return false;
  // A folder read through <input webkitdirectory> is a read-only snapshot:
  // report failure the same way a missing folder does, rather than throwing.
  if (dir.isReadOnlySnapshot) return false;
  const sidecarName = getSidecarName(fileName);
  const fh = await dir.getFileHandle(sidecarName, { create: true });
  const writable = await fh.createWritable();
  await writable.write(JSON.stringify(data, null, 2));
  await writable.close();
  return true;
}

/**
 * Read sidecar JSON from workingDirectory (web only).
 * Returns parsed object or null.
 */
async function loadSidecarFromWorkdir(fileName) {
  const dir = workingDirectory.value;
  if (!dir) return null;
  const sidecarName = getSidecarName(fileName);
  try {
    const fh = await dir.getFileHandle(sidecarName);
    const file = await fh.getFile();
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
}

/**
 * Explicit "Save with Python outputs" action: writes sidecar as a real file
 * in workingDirectory (web), or the standard filesystem sidecar path (Tauri).
 * Called from the editor menu — never from autosave.
 * @param {string} filePath   Tauri: absolute path; Web: ignored (uses currentFileName)
 * @param {string} fileName   Current document filename (e.g. "document.md")
 */
/**
 * What a cache file would hold, without writing one.
 *
 * Lifted out of the save below so that the course parcel can carry the same
 * contents without a file having to exist first. Null when the document has
 * no code cell, which is the same silence the save keeps.
 */
export async function collectSidecarData(editorId = "") {
  if (countCells(editorId) === 0) return null;
  const cells = collectCellOutputs(editorId);
  const space = await whenEditorPythonSpace(editorId);
  const data = { version: SIDECAR_VERSION, saved_at: new Date().toISOString(), cells, namespace: null };
  if (runtime().isReady()) {
    try {
      data.namespace = await runtime(space).snapshot(space);
    } catch (e) {
      console.warn("[sidecar] namespace snapshot failed:", e);
    }
  }
  data.python_space = space;
  data.python_engine = runtime(space).name;
  return data;
}

export async function saveSidecarToFile(filePath, fileName, editorId = "", { download = false } = {}) {
  const data = await collectSidecarData(editorId);
  if (!data) {
    console.log("[sidecar] no code cell in this document — skipping");
    return "none";
  }
  const cells = data.cells;
  const n = Object.keys(cells).length;
  const nsCount = data.namespace ? Object.keys(data.namespace).length : 0;

  try {
    if (isTauri()) {
      await writeSidecar(filePath, data);
    } else {
      const ok = await writeSidecarToWorkdir(fileName, data);
      if (!ok) {
        // Nothing writable here. The cache is kept where it can be kept, and
        // -- when the caller says a download is wanted, which only an
        // explicit ask does -- it leaves as a file of its own, because a
        // machine that cannot write a folder is usually a machine one is
        // carrying work off.
        await idbSet(IDB_SIDECAR_PREFIX + fileName, data);
        console.log(`[sidecar] saved to IndexedDB (no workingDirectory): ${n} cell(s)${nsCount ? `, ${nsCount} vars` : ""}`);
        if (download) {
          offerSidecarDownload(fileName, data);
          return "download";
        }
        return "stored";
      }
    }
    console.log(`[sidecar] saved to file: ${n} cell(s)${nsCount ? `, ${nsCount} vars` : ""}`);
    return "file";
  } catch (e) {
    console.warn("[sidecar] saveSidecarToFile failed:", e);
    return "lost";
  }
}

/** The cache as a file of its own, where no folder can be written to. */
function offerSidecarDownload(fileName, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = getSidecarName(fileName);
  link.click();
  URL.revokeObjectURL(link.href);
}

/** The name the cache takes beside a document, for whoever has to say it. */
export const sidecarName = getSidecarName;

// ── Apply on load ─────────────────────────────────────────────────────────────

/**
 * Populate restoredOutputCache from sidecar data (synchronous).
 * Must be called BEFORE the markdown is rendered so that initCodeCell()
 * picks up the stored outputs on first render.
 */
export function applySidecarOutputs(sidecar, editorId = "") {
  if (!sidecar?.cells) return;
  // The sidecar keys a cell by its code; the runtime cache keys it by code and
  // owning editor, so the outputs are filed under this editor -- otherwise a
  // document would light up the identical cell of the document next to it.
  for (const [cacheKey, entry] of Object.entries(sidecar.cells)) {
    if (entry.output_html) {
      restoredOutputCache.set(editorId + OWNER_SEP + cacheKey, {
        html: entry.output_html,
        ranAt: entry.ran_at ?? null,
      });
    }
  }
}

/**
 * Fire-and-forget: pre-initialize Pyodide, then restore the namespace.
 * Safe to call immediately after applySidecarOutputs().
 */
export function scheduleNamespaceRestore(sidecar) {
  if (!sidecar) return;

  const hasCells = Object.keys(sidecar.cells ?? {}).length > 0;
  if (!hasCells && !sidecar.namespace) return;
  const target = sidecar.python_space ?? SHARED_SPACE;

  // Le moteur d'abord : la restauration vise l'espace du document, et sans
  // cette résolution elle irait au moteur par défaut -- donc à Pyodide, qui
  // refuserait un instantané écrit par un noyau. Le choix est retenu, si bien
  // que la première exécution ne redemandera rien.
  chooseEngineForSpace(target)
    .then(() => runtime(target).ready())
    .then(async () => {
      if (sidecar.namespace && sidecar.version !== SIDECAR_VERSION) {
        console.warn(
          `[sidecar] ignoring the saved variables: this file is version ${sidecar.version ?? "?"}, ` +
            `written before a document had a namespace of its own, so they may not be this document's. ` +
            `Re-run the cells and save to write a current one.`,
        );
      } else if (sidecar.namespace && (sidecar.python_engine ?? "pyodide") !== runtime(target).name) {
        // Un instantané n'est pas portable d'un moteur à l'autre. Les valeurs
        // sont du pickle produit par un interprète donné : relu par un autre,
        // il échoue variable par variable -- classe introuvable, protocole
        // plus récent -- et le document se plaignait alors de variables que
        // la cellule en cours n'utilise même pas. Le refuser une fois, en le
        // disant, vaut mieux qu'une liste d'échecs dont aucun n'est
        // réparable. Les sorties des cellules, elles, sont restaurées : ce
        // sont du texte et des images, qui n'appartiennent à aucun moteur.
        // Dit à l'écran et pas seulement en console : la conséquence n'arrive
        // que plus tard, sous la forme d'un `NameError` sur un nom qu'une
        // cellule antérieure avait importé, et qui n'a l'air d'avoir aucun
        // rapport avec un changement de moteur fait dix minutes plus tôt.
        const written = sidecar.python_engine ?? "pyodide";
        const now = runtime(target).name;
        console.warn(`[sidecar] variables écrites par « ${written} », moteur courant « ${now} » : non restaurées.`);
        showToast(
          `The saved variables of this document were written by the "${written}" engine and it is now running on "${now}", ` +
            `so they were not restored -- a snapshot is not portable between interpreters. ` +
            `Re-run the cells, or switch back to the engine that wrote them.`,
          "warning",
          12000,
        );
      } else if (sidecar.namespace) {
        // A snapshot goes back to the namespace it was taken from, which the
        // sidecar records. When `python:` has changed since the document was
        // saved, the variables return to the namespace they were computed in --
        // the old one -- and the cells, which now run elsewhere, have to be
        // re-run. That is what changing the namespace means.
        await runtime(target).restore(sidecar.namespace, target);
        console.log(`[sidecar] namespace restored into ${target}`);
      }
      // Always clear eval cache after Pyodide is ready + sidecar loaded,
      // so {eval} expressions that errored before namespace was ready re-evaluate.
      // evalCache.clear() triggers onChange → scheduleRender → fresh evaluation.
      evalCache.clear();
    })
    .catch((e) => console.warn("[sidecar] namespace restore failed:", e));
}

// ── Collect for save ──────────────────────────────────────────────────────────

/**
 * How many code cells this document has, whether or not they have run.
 *
 * A count of zero makes the callers return without writing anything, which is
 * right for a document without cells and silently wrong for a caller that
 * forgot its editor id -- the prefix is then the separator alone, no key
 * matches, and the sidecar simply stops being written. That is exactly what
 * happened to the Tauri save when the owner was added to these keys, and it
 * went unnoticed for weeks. A save path always knows which editor it saves, so
 * a missing id while the cache holds cells is reported rather than obeyed.
 */
function countCells(editorId = "") {
  if (!editorId && cellCache.size > 0) {
    console.warn(
      "[sidecar] countCells called without an editor id while the cell cache holds " +
        `${cellCache.size} cell(s): nothing will be saved. The caller is missing its editorId argument.`,
    );
  }
  const prefix = editorId + OWNER_SEP;
  let n = 0;
  for (const key of cellCache.keys()) if (key.startsWith(prefix)) n++;
  return n;
}

/**
 * This document's cell outputs.
 * The cache is shared by every editor and its keys carry the owning editor, so
 * the others are skipped here and the prefix is stripped: what the sidecar
 * stores stays keyed by the cell's code, as it has always been.
 */
function collectCellOutputs(editorId = "") {
  const cells = {};
  const prefix = editorId + OWNER_SEP;
  for (const [cacheKey, el] of cellCache.entries()) {
    if (!cacheKey.startsWith(prefix)) continue;
    const out = el.querySelector(".pyodide-output");
    if (!out || out.hidden || !out.innerHTML.trim()) continue;
    const key = cacheKey.slice(prefix.length);
    // What is stored is the cell's output, not the editor's furniture. The copy
    // button lives inside this area, so capturing it verbatim put a button in
    // the file -- and the next load restored it *inside* the output, where the
    // following save captured two. Hence buttons multiplying at odd places and
    // a copy that carried their glyph. Removed on a copy of the node: the live
    // one must keep its button.
    const kept = out.cloneNode(true);
    kept.querySelectorAll(".pyodide-copy-out").forEach((b) => b.remove());
    // A plot drawn by its own scripts is not stored. What sits in the page is
    // a sandboxed frame (see markdown/scriptedHtml.js); saving its document
    // would store a library and its data as markup, and restoring it would run
    // that markup again -- which is running a saved script, the one thing the
    // frame exists to avoid. It is replaced by a line saying where the plot
    // went, and the cell draws it again when it is run.
    for (const frame of kept.querySelectorAll("iframe.pyodide-html-frame")) {
      const note = document.createElement("div");
      note.className = "pyodide-widget-note";
      note.textContent = "Interactive output — run the cell to draw it again.";
      (frame.closest(".pyodide-html-frame-slot") ?? frame).replaceWith(note);
    }
    cells[key] = { output_html: kept.innerHTML, source_hash: key, ran_at: el.dataset.ranAt ?? null };
  }
  return cells;
}

// ── Save on explicit save ─────────────────────────────────────────────────────

/**
 * Save sidecar with cell outputs + namespace snapshot.
 * Call only on explicit user save (Cmd+S, Save As) — NOT on autosave.
 * @param {string} fileKeyOrPath  Tauri: absolute path; Web: stable fileKey string
 */
export async function saveSidecarWithNamespace(fileKeyOrPath, editorId = "") {
  if (!fileKeyOrPath) return;

  // Written whenever the document has code cells, even if none has run.
  // Keying on the outputs instead made a stale sidecar immortal: a document
  // whose sidecar had been written by an older version -- when the snapshot
  // took the whole shared pot, so it could hold another document's variables
  // and another document's cells -- showed no output of its own, so the save
  // returned here and left that file exactly as it was, complaint included.
  if (countCells(editorId) === 0) return;
  const cells = collectCellOutputs(editorId);

  // Resolved here, not by the caller: right after a document is loaded its
  // namespace is republished by the first render, and an autosave that fired
  // in between would otherwise record the previous document's.
  const space = await whenEditorPythonSpace(editorId);

  const data = {
    version: SIDECAR_VERSION,
    saved_at: new Date().toISOString(),
    cells,
    namespace: null,
  };

  if (runtime().isReady()) {
    try {
      data.namespace = await runtime(space).snapshot(space);
    } catch (e) {
      console.warn("[sidecar] namespace snapshot failed:", e);
    }
  }
  data.python_space = space;
  data.python_engine = runtime(space).name;

  try {
    await writeSidecar(fileKeyOrPath, data);
    const n = Object.keys(cells).length;
    const ns = data.namespace ? `, ${Object.keys(data.namespace).length} namespace vars` : "";
    console.log(`[sidecar] saved: ${n} cell(s)${ns}`);
  } catch (e) {
    console.warn("[sidecar] write failed:", e);
  }
}

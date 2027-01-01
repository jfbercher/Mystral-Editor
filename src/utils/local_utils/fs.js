import { get, set, del } from "idb-keyval";
import { convertFileSrc } from '@tauri-apps/api/core';
import { config } from "../../config.js";
import { signal } from '@preact/signals';
import { showToast } from '../utils_ui.js';

// Helper de détection de l'environnement Tauri
export const isTauri = () => typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);

/**
 * Taking a path apart, on either platform.
 *
 * Building one needs nothing special: Windows accepts the forward slash, so
 * `${dir}/myst.yml` is a valid path there even when `dir` holds backslashes.
 * Taking one apart does: a path handed back by the Windows file dialog is
 * separated by backslashes, and cutting it on `/` alone returns the whole
 * thing as if it were a file name -- which is how a parent directory, and with
 * it the resolution of relative images, bibliographies and data files, goes
 * wrong.
 *
 * The backslash is only treated as a separator on Windows. Elsewhere it is a
 * legal character in a file name, and splitting on it would break the handful
 * of documents that use one.
 */
export const isWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent ?? "");

const SEPARATORS = isWindows ? /[/\\]/ : /\//;

/** The last segment of a path: its file or folder name. */
export function fileName(path) {
  if (!path) return "";
  const parts = String(path).split(SEPARATORS);
  // A trailing separator must not yield an empty name.
  while (parts.length && !parts[parts.length - 1]) parts.pop();
  return parts[parts.length - 1] ?? "";
}

/** Everything above the last segment, without its trailing separator. */
export function parentDir(path) {
  if (!path) return "";
  const text = String(path).replace(/[/\\]+$/, "");
  const cut = isWindows ? Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\")) : text.lastIndexOf("/");
  return cut < 0 ? "" : text.slice(0, cut);
}

// Variables globales d'état (String sous Tauri, DirectoryHandle sous Web)
export let imagesDirectory = null;
export const workingDirectory = signal(null); // Signal WAS let workingDirectory = null
export const currentFileDir = signal(null); 

/**
 * The document each tab is showing, as the sidecar keys it.
 *
 * Every tab has its own editor, but they all share this module and the one
 * Python runtime, so a global "current file" would hold whichever tab bound a
 * file last. This is keyed by editor id, which is what a tab is identified by
 * everywhere else. Undefined for a tab whose document was never saved.
 */
const fileKeyByEditor = new Map();

export function setEditorFileKey(editorId, key) {
  if (key == null) fileKeyByEditor.delete(editorId);
  else fileKeyByEditor.set(editorId, key);
}

export function getEditorFileKey(editorId) {
  return fileKeyByEditor.get(editorId) ?? null;
}

/**
 * The Python namespace each tab's document runs in, as its frontmatter asks.
 * Published by the renderer, which is where the frontmatter is read, and used
 * by the sidecar, which must save and restore the namespace of ITS document
 * rather than whatever the shared pot happens to hold.
 */
const pythonSpaceByEditor = new Map();
const pythonSpaceWaiters = new Map();

export function setEditorPythonSpace(editorId, space) {
  pythonSpaceByEditor.set(editorId, space);
  const waiters = pythonSpaceWaiters.get(editorId);
  if (waiters) {
    pythonSpaceWaiters.delete(editorId);
    waiters.forEach((resolve) => resolve(space));
  }
}

/** Called when a tab binds a new file: what it held is the previous document's. */
export function clearEditorPythonSpace(editorId) {
  pythonSpaceByEditor.delete(editorId);
}

/**
 * The namespace of the document a tab is loading, once it is known.
 *
 * Only the renderer can say: the namespace is in the frontmatter. The sidecar
 * restore starts before the first render, and when Pyodide is already warm it
 * would otherwise read whatever the previous document left here -- and pour a
 * document's variables into its predecessor's namespace. It waits instead,
 * and settles for the shared one if no render comes.
 */
export function whenEditorPythonSpace(editorId, timeoutMs = 5000) {
  if (pythonSpaceByEditor.has(editorId)) return Promise.resolve(pythonSpaceByEditor.get(editorId));
  return new Promise((resolve) => {
    const waiters = pythonSpaceWaiters.get(editorId) ?? [];
    waiters.push(resolve);
    pythonSpaceWaiters.set(editorId, waiters);
    setTimeout(() => resolve(pythonSpaceByEditor.get(editorId) ?? "shared"), timeoutMs);
  });
}

// --- Repli pour les navigateurs sans File System Access API -----------------
//
// Safari et Firefox n'implementent ni showOpenFilePicker, ni showSaveFilePicker,
// ni showDirectoryPicker.  Un <input type="file"> reste possible : il donne un
// File lisible, mais aucune permission d'ecriture et aucun acces au dossier.

/** True when the browser can hand out real FileSystemFileHandle objects. */
export const hasFileSystemAccess = () =>
  typeof window !== "undefined" && typeof window.showOpenFilePicker === "function";

export const hasDirectoryPicker = () =>
  typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

/**
 * Tell a user cancelling a picker apart from a picker that never opened.
 *
 * Both surface as AbortError, but a human needs time to decide: a rejection
 * that comes back in a few milliseconds means no dialog was ever shown -- a
 * desktop portal missing in a bare VM, a blocked permission, an environment
 * where the API exists but cannot work. Treating those as "the user changed
 * their mind" is what makes a button look dead.
 */
const CANCEL_FLOOR_MS = 1000; // was 300
export const looksLikeUserCancel = (err, elapsedMs) =>
  err?.name === "AbortError" && elapsedMs >= CANCEL_FLOOR_MS;

/**
 * Print what this browser actually offers. Call window.__mystralEnvReport()
 * from the console of a machine where file access misbehaves: it answers in one
 * line the questions that otherwise cost a round-trip -- secure context or not,
 * which pickers exist, and whether IndexedDB really accepts a write.
 */
export async function envReport() {
  const report = {
    origin: typeof location !== "undefined" ? location.origin : null,
    secureContext: typeof window !== "undefined" ? window.isSecureContext : null,
    tauri: isTauri(),
    showOpenFilePicker: hasFileSystemAccess(),
    showDirectoryPicker: hasDirectoryPicker(),
    indexedDB: "unknown",
    persisted: null,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
  };
  try {
    const probe = `__mystral_probe_${Date.now()}`;
    await set(probe, { t: Date.now() });
    const back = await get(probe);
    await del(probe);
    report.indexedDB = back ? "read/write OK" : "write accepted but read back empty";
  } catch (e) {
    report.indexedDB = `unavailable: ${e?.name ?? e}`;
  }
  try {
    report.persisted = (await navigator.storage?.persisted?.()) ?? null;
  } catch { /* not supported */ }
  console.log("[env]", report);
  return report;
}
if (typeof window !== "undefined") window.__mystralEnvReport = envReport;

/** True for a handle produced by makeFallbackFileHandle(). */
export const isFallbackHandle = (h) => Boolean(h && h.isFallback);

/**
 * Wrap a File from <input type="file"> in an object exposing the small part of
 * FileSystemFileHandle that this codebase actually uses.
 *
 * It deliberately has NO createWritable(): the browser grants no write-back
 * permission for an <input> file, so saving has to go through the download path
 * that tab.saveAs() already implements.  Callers test isFallbackHandle() rather
 * than probing for the method.
 *
 * It carries methods, so it is not structured-cloneable and must never reach
 * idb-keyval's set(); the persistence helpers below skip it.  That is also the
 * honest behaviour: the File is a snapshot, and silently restoring stale content
 * in a later session would be worse than not restoring at all.
 */
/**
 * A folder that exists only in memory, for whoever has the files in hand.
 *
 * The same stand-in the folder picker builds from an <input webkitdirectory>
 * -- which is how an iPad gives a folder at all -- offered to the one other
 * caller that has a flat map of files and nothing to read them from: a
 * course parcel, unpacked. Nothing downstream learns the difference.
 *
 * @param {Map<string, File>} files  paths relative to the root -> File
 * @param {string} name              what this folder calls itself
 */
export function mountFiles(files, name = "bundle") {
  return makeReadOnlyDirectoryHandle(files, name);
}

export function makeFallbackFileHandle(file) {
  return {
    kind: "file",
    name: file.name,
    isFallback: true,
    getFile: async () => file,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    isSameEntry: async (other) => isFallbackHandle(other) && other.name === file.name,
  };
}

/**
 * Read-only stand-in for a FileSystemDirectoryHandle, built over the flat
 * FileList that <input webkitdirectory> returns.
 *
 * The codebase only ever walks a directory with getDirectoryHandle() and
 * getFileHandle(...).getFile(), so reproducing those two methods is enough for
 * resolveImage(), copyFileToMemfs() and prestageFiles() to work unchanged --
 * they never learn this is not a real handle.
 *
 * Every mutating call ({ create: true }) throws NoModificationAllowedError, and
 * lookups that miss throw NotFoundError, mirroring what the real API does so the
 * existing try/catch blocks behave identically.
 *
 * @param {Map<string, File>} files  paths relative to the picked folder -> File
 * @param {string} name              display name of this directory level
 * @param {string} prefix            path of this level inside `files`
 */
function makeReadOnlyDirectoryHandle(files, name, prefix = "") {
  const READ_ONLY = "This folder was read as a snapshot and cannot be written to.";
  return {
    kind: "directory",
    name,
    isReadOnlySnapshot: true,

    async getDirectoryHandle(subName, options = {}) {
      if (options.create) throw new DOMException(READ_ONLY, "NoModificationAllowedError");
      const next = prefix ? `${prefix}/${subName}` : subName;
      const exists = [...files.keys()].some((path) => path.startsWith(`${next}/`));
      if (!exists) throw new DOMException(`Directory not found: ${next}`, "NotFoundError");
      return makeReadOnlyDirectoryHandle(files, subName, next);
    },

    /**
     * The children of this level, as the real API yields them.
     *
     * The snapshot holds one flat map of paths, so a level's children are the
     * distinct first segments of the paths under it: a segment with nothing
     * after it is a file, one with a slash after it is a folder. Added for the
     * working-folder menu, which walks a directory rather than looking a name
     * up in it -- the only thing the rest of the codebase ever did here.
     */
    async *values() {
      const depth = prefix ? `${prefix}/` : "";
      const seen = new Set();
      for (const path of files.keys()) {
        if (depth && !path.startsWith(depth)) continue;
        const rest = path.slice(depth.length);
        const slash = rest.indexOf("/");
        const child = slash === -1 ? rest : rest.slice(0, slash);
        const key = `${slash === -1 ? "f" : "d"}:${child}`;
        if (!child || seen.has(key)) continue;
        seen.add(key);
        yield slash === -1 ? await this.getFileHandle(child) : makeReadOnlyDirectoryHandle(files, child, `${depth}${child}`);
      }
    },

    async getFileHandle(fileName, options = {}) {
      if (options.create) throw new DOMException(READ_ONLY, "NoModificationAllowedError");
      const full = prefix ? `${prefix}/${fileName}` : fileName;
      const file = files.get(full);
      if (!file) throw new DOMException(`File not found: ${full}`, "NotFoundError");
      return {
        kind: "file",
        name: fileName,
        isFallback: true,
        getFile: async () => file,
        queryPermission: async () => "granted",
        requestPermission: async () => "granted",
      };
    },
  };
}

/** True for a working directory obtained through pickDirectoryWithInput(). */
export const isReadOnlyDirectory = (dir) => Boolean(dir && dir.isReadOnlySnapshot);

/**
 * Pick a working folder without showDirectoryPicker, via <input webkitdirectory>.
 *
 * The browser hands back every file of the folder and its subfolders in one flat
 * list, each carrying a webkitRelativePath such as "myFolder/data/quiz.yaml".
 * The first segment is the folder itself, so it is stripped to get paths
 * relative to it.  The result is a frozen, read-only snapshot.
 *
 * Resolves to a read-only directory handle, or null when the user cancels.
 */
/**
 * Watch for a native file dialog that never opened.
 *
 * Opening one takes the focus away from the page within milliseconds. If, well
 * after the click, the page still has the focus and nothing has happened, the
 * dialog is not there -- which is what Chrome does on a Linux box with no
 * working file dialog. Without this the promise simply never settles and the
 * button looks dead, exactly the symptom the fallback was meant to cure.
 *
 * Returns a cancel function, to be called once the pick settles.
 */
// Long enough that a first, slow folder dialog on a tired machine is not
// mistaken for one that never opened. The watchdog only exists so that a dialog
// which truly cannot appear -- a dead desktop portal, as seen on Linux -- fails
// with a message instead of leaving the caller waiting forever.
const NO_DIALOG_AFTER_MS = 15000;
const DIALOG_MISSING_MESSAGE =
  "This browser could not open a file dialog. On Linux this usually means Chrome has no working one (try Firefox, or install the desktop portal); check whether any other site can open a file chooser.";

function watchForMissingDialog(onMissing) {
  const timer = setTimeout(() => {
    if (typeof document === "undefined") return;
    if (!document.hasFocus() || document.visibilityState !== "visible") return;
    onMissing();
  }, NO_DIALOG_AFTER_MS);
  return () => clearTimeout(timer);
}

export function pickDirectoryWithInput() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.webkitdirectory = true;
    input.setAttribute("webkitdirectory", "");
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    let stopWatch = () => {};
    const settle = (value) => {
      if (settled) return;
      settled = true;
      stopWatch();
      input.remove();
      resolve(value);
    };

    input.addEventListener("change", () => {
      const list = Array.from(input.files || []);
      if (!list.length) return settle(null);
      const rootName = (list[0].webkitRelativePath || list[0].name).split("/")[0];
      const files = new Map();
      for (const file of list) {
        const relative = (file.webkitRelativePath || file.name).split("/").slice(1).join("/");
        if (relative) files.set(relative, file);
      }
      settle(makeReadOnlyDirectoryHandle(files, rootName));
    }, { once: true });
    // A cancelled dialog is reported by "cancel" wherever that event exists,
    // which is every current browser. Where it does not, the only signal is the
    // window regaining focus -- and that one is treacherous here: choosing a
    // folder makes the browser ask a second question ("upload N files?"), so
    // focus comes back while the choice is still pending. Settling on it after
    // 400 ms resolved null under the user's feet, and the real selection then
    // arrived too late to be heard. Hence: only without "cancel", after longer,
    // and only if nothing was in fact selected.
    input.addEventListener("cancel", () => settle(null), { once: true });
    if (!("oncancel" in input)) {
      window.addEventListener(
        "focus",
        () => setTimeout(() => { if (!input.files?.length) settle(null); }, 2000),
        { once: true },
      );
    }

    stopWatch = watchForMissingDialog(() => {
      if (input.files?.length) return;   // it opened after all, and was used
      console.error("[fs] the folder dialog never opened (the browser could not show it)");
      showToast(DIALOG_MISSING_MESSAGE, "error", 0);
      settle(null);
    });

    input.click();
  });
}

/**
 * Open a local document through a transient <input type="file">.
 * Resolves to a fallback handle, or null when the user cancels.
 */
export function pickFileWithInput(accept = ".md,.markdown,.txt,.yml,.yaml") {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    let stopWatch = () => {};
    const settle = (value) => {
      if (settled) return;
      settled = true;
      stopWatch();
      input.remove();
      resolve(value);
    };

    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      settle(file ? makeFallbackFileHandle(file) : null);
    }, { once: true });
    // 'cancel' is recent (Chrome 113, Safari 16.4, Firefox 109); the focus
    // fallback covers older engines so the promise can never hang forever.
    input.addEventListener("cancel", () => settle(null), { once: true });
    window.addEventListener("focus", () => setTimeout(() => settle(null), 400), { once: true });

    stopWatch = watchForMissingDialog(() => {
      console.error("[fs] the file dialog never opened (the browser could not show it)");
      showToast(DIALOG_MISSING_MESSAGE, "error", 0);
      settle(null);
    });

    input.click();
  });
}


const imageExtensions = new Set([
  "gif", "jpg", "jpeg", "png", "webp", "avif", "svg", 
  "bmp", "tif", "tiff", "ico", "heic", "heif"
]);

// --- Core storage helpers for Tab order and file handles ---

export async function saveOpenTabsOrder(tabsArray) {
  return await set("openTabsOrder", tabsArray);
}

export async function getOpenTabsOrder() {
  return await get("openTabsOrder");
}

export async function getStoredFileHandle(editorId) {
  const key = `storedFileHandle:${editorId}`;
  let stored = await get(key);
  if (!stored && typeof localStorage !== 'undefined') {
    stored = localStorage.getItem(key);
  }
  return stored;
}

export async function setStoredFileHandle(editorId, handleOrPath) {
  const key = `storedFileHandle:${editorId}`;
  // null means "this tab no longer has a file". Without this branch the
  // localStorage entry survived, so a Tauri tab kept its old path: the helper
  // could set a handle but not clear one.
  //
  // Deleted rather than set to null. `getStoredFileHandle` tests the value and
  // not the presence of the key, so the two read the same -- but a null left
  // one entry per tab that ever lost its file, and ids are no longer reused, so
  // nothing would ever overwrite it. A tombstone that no one can read is just
  // something growing against the quota.
  if (handleOrPath == null) {
    localStorage.removeItem(key);
    await del(key);
    return;
  }
  if (typeof handleOrPath === 'string') {
    localStorage.setItem(key, handleOrPath);
  }
  await set(key, handleOrPath);
}

// --- Sélection des dossiers (Images & Working Directory) ---

export async function selectImageFolder() {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({ directory: true, multiple: false });
    if (selected) {
      imagesDirectory = selected;
      localStorage.setItem("imagesDirHandle", imagesDirectory);
      console.log("Folder selected and saved (Tauri):", imagesDirectory);
    }
  } else {
    if ('showDirectoryPicker' in window) {
      try {
        imagesDirectory = await window.showDirectoryPicker();
        await set("imagesDirHandle", imagesDirectory);
        console.log("Folder selected and saved (Web):", imagesDirectory.name);
      } catch (err) {
        if (err.name !== 'AbortError') console.error("Error selecting folder (Web):", err);
      }
    }
  }
}

export async function loadImageFolderOnStartup() {
  if (isTauri()) {
    const storedPath = localStorage.getItem("imagesDirHandle");
    if (storedPath) {
      imagesDirectory = storedPath;
      return imagesDirectory;
    }
  } else {
    const storedHandle = await get("imagesDirHandle");
    if (storedHandle) {
      imagesDirectory = storedHandle;
      return imagesDirectory;
    }
  }
  return null;
}

export async function selectWorkingFolder() {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({ directory: true, multiple: false });
    if (selected) {
      workingDirectory.value = selected;                        
      localStorage.setItem("workingDirHandle", selected);
      console.log("Working folder selected and saved (Tauri):", workingDirectory.value);
    }
  } else {
    // <input webkitdirectory> opens a native folder picker but yields a frozen,
    // read-only snapshot. Used when the browser has no showDirectoryPicker
    // (Firefox, Safari) and when it has one that does not deliver.
    const snapshotFallback = async (why) => {
      const snapshot = await pickDirectoryWithInput();
      if (!snapshot) return;
      workingDirectory.value = snapshot;
      // Deliberately not persisted: it carries methods (not structured-
      // cloneable) and is a frozen snapshot, so restoring it later would serve
      // stale content.  The folder has to be picked again each session.
      console.log("Working folder read as a snapshot (Web):", snapshot.name, why ?? "");
      showToast(
        (why ? why + " " : "") +
        "Folder read in snapshot mode: images and data files are readable, but this browser cannot write anything back, will not see later changes on disk, and will ask for the folder again next session. Use Chrome or Edge for full access.",
        "error",
        // 0 = stays until dismissed: a structural limitation worth reading in
        // full, rather than a timer racing the user.
        0
      );
    };

    if (!hasDirectoryPicker()) {
      await snapshotFallback(null);
      return;
    }

    let handle = null;
    const started = performance.now();
    try {
      handle = await window.showDirectoryPicker();
    } catch (err) {
      const elapsed = performance.now() - started;
      if (looksLikeUserCancel(err, elapsed)) {
        return;   // the user said no
      }
      // The API is there but did not deliver. Say so and offer the fallback,
      // rather than leaving a button that appears to do nothing.
      console.error(`Error selecting working folder (Web, after ${Math.round(elapsed)} ms):`, err);
      await snapshotFallback(`This browser has a folder picker but it failed (${err?.name ?? err}).`);
      return;
    }

    workingDirectory.value = handle;
    try {
      await set("workingDirHandle", handle);
      // Read it back: storage that silently refuses the write is exactly what
      // makes a folder come back unknown at the next session.
      if (!(await get("workingDirHandle"))) throw new Error("written but read back empty");
      console.log("Working folder selected and saved (Web):", handle.name);
    } catch (err) {
      console.error("Working folder selected but not persisted:", err);
      showToast(
        `Folder "${handle.name}" works for now, but this browser would not store it (${err?.name ?? err}). It will be asked for again next session — check that site data is not blocked for this site.`,
        "error",
        0,
      );
    }
  }
}

/**
 * The folder of the last session, when there is no folder yet.
 *
 * "On startup" is the whole of it, and the guard says so. It is called
 * whenever a tab is mounted, which is not only at startup: opening a
 * document mounts one, and a folder chosen a moment earlier was being
 * replaced by the one left over from last time. A parcel showed it plainly
 * -- its files were mounted, the document opened from them, and then its
 * figures and its bibliography were looked for in a folder the parcel had
 * nothing to do with, which answered NotFoundError for every one of them.
 *
 * Whatever is already in hand wins: a folder restored from storage is the
 * answer to "there is none", never to "there is one but it is not the one I
 * remember".
 */
export async function loadWorkingFolderOnStartup() {
  if (workingDirectory.value) return workingDirectory;
  if (isTauri()) {
    const storedPath = localStorage.getItem("workingDirHandle");
    if (storedPath) {
      workingDirectory.value = storedPath;
      return workingDirectory;
    }
  } else {
    const storedHandle = await get("workingDirHandle");
    if (storedHandle) {
      workingDirectory.value = storedHandle;
      return workingDirectory;
    }
  }
  return null;
}

export function getWorkingDirectory() {
  return workingDirectory;
}

// --- Résolution des images (Web vs Tauri) ---

export async function resolveImage(path) {
  // Gardes communes (inchangées)
  if (
    !path ||
    /^(https?:|data:|blob:|mailto:|asset:)/i.test(path) ||
    path.startsWith("https://asset.localhost")
  ) return path;

  const extension = path.split("?")[0].split("#")[0].split(".").pop()?.toLowerCase();
  if (!imageExtensions.has(extension)) return path;

  if (isTauri()) {
    const { exists } = await import('@tauri-apps/plugin-fs');
    const cleanPath = path.replace(/^\.?\//, "").replaceAll("\\", "/");
    //const candidates = [currentFileDir.value, workingDirectory.value].filter(Boolean);
    const candidates = [currentFileDir.value].filter(Boolean);

    for (const dir of candidates) {
      const absolutePath = `${dir.replace(/\/$/, "")}/${cleanPath}`;
      if (await exists(absolutePath)) {
        return convertFileSrc(absolutePath).replaceAll("%2F", "/");
      }
    }
    return config.fallbackImage;
  }

  // Web (inchangé)
  if (!workingDirectory.value) return path;
  try {
    const parts = path.replace(/^\.?\//, "").replaceAll("\\", "/").split("/").filter(Boolean);
    const fileName = parts.pop();
    let directory = workingDirectory.value;
    for (const part of parts) {
      directory = await directory.getDirectoryHandle(part);
    }
    const handle = await directory.getFileHandle(fileName);
    const file = await handle.getFile();
    return URL.createObjectURL(file);
  } catch (err) {
    console.error("Image not found (Web):", path, err);
    return config.fallbackImage;
  }
}

/**
 * Read a text file named relatively to the document, for {include}.
 *
 * Resolution follows what images already do: under Tauri, relative to the
 * folder of the current file; on the web, through the working folder handle,
 * which also covers the read-only snapshot since it mimics the same API.
 *
 * Throws with a message meant to be shown, rather than returning a fallback:
 * an include that cannot find its file has to say so.
 */
export async function readTextRelative(path) {
  const clean = String(path).replace(/^\.?\//, "").replaceAll("\\", "/");
  if (!clean) throw new Error("no path given");

  if (isTauri()) {
    const dir = currentFileDir.value;
    if (!dir) throw new Error("the document has no folder yet — save it first");
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    return await readTextFile(`${dir.replace(/\/$/, "")}/${clean}`);
  }

  const wd = workingDirectory.value;
  if (!wd) throw new Error("no working folder selected");
  const parts = clean.split("/").filter(Boolean);
  const fileName = parts.pop();
  let directory = wd;
  for (const part of parts) directory = await directory.getDirectoryHandle(part);
  const handle = await directory.getFileHandle(fileName);
  return await (await handle.getFile()).text();
}

export function resolveImageSync(path) {
  return resolveImage(path)
}

// ----

export function resolveImageSyncOld(path) {
  // 1. Return immediately if empty or already an absolute/converted URL (http, https, blob, data, asset://)
  if (
    !path || 
    /^(https?:|data:|blob:|mailto:|asset:)/i.test(path) ||
    path.startsWith("https://asset.localhost")
  ) {
    return path;
  }

  const extension = path.split("?")[0].split("#")[0].split(".").pop()?.toLowerCase();
  if (!imageExtensions.has(extension)) return path;
  if (!workingDirectory.value) return config.fallbackImage;

  if (isTauri()) {
    try {
      let rawWorkingDir = typeof workingDirectory.value === 'string' 
        ? decodeURIComponent(workingDirectory.value) 
        : workingDirectory.value;

      const cleanWorkingDir = rawWorkingDir.replace(/\/$/, "");
      const cleanRelativePath = path.replace(/^\.?\//, "").replaceAll("\\", "/");
      const absolutePath = `${cleanWorkingDir}/${cleanRelativePath}`;

      let assetUrl = convertFileSrc(absolutePath);
      if (assetUrl.includes("%2F")) {
        assetUrl = assetUrl.replaceAll("%2F", "/");
      }
      return assetUrl;
    } catch (err) {
      console.error("Error resolving image synchronously with Tauri:", err);
      return config.fallbackImage;
    }
  }

  // Sous Web : la résolution synchrone retourne le fallback si non pré-traité par resolveImage
  return config.fallbackImage;
}

export async function resolveImageOld(path) {
  if (!path || /^(https?:|data:|blob:|mailto:)/i.test(path)) return path;

  const extension = path.split("?")[0].split("#")[0].split(".").pop()?.toLowerCase();
  if (!imageExtensions.has(extension)) return path;
  if (!workingDirectory.value) return path + " (no work dir)";

  if (isTauri()) {
    return resolveImageSync(path);
  } else {
    try {
      const parts = path.replace(/^\.?\//, "").replaceAll("\\", "/").split("/").filter(Boolean);
      const fileName = parts.pop();
      let directory = workingDirectory.value;
      for (const part of parts) {
        directory = await directory.getDirectoryHandle(part);
      }
      const handle = await directory.getFileHandle(fileName);
      const file = await handle.getFile();
      return URL.createObjectURL(file);
    } catch (err) {
      console.error("Image not found (Web):", path, err);
      return config.fallbackImage;
    }
  }
}

// --- Fichiers récents ---

export async function getRecentFileHandles() {
  if (isTauri()) {
    const raw = localStorage.getItem("recentFileHandles");
    return raw ? JSON.parse(raw) : [];
  } else {
    const handles = await get("recentFileHandles");
    return Array.isArray(handles) ? handles : [];
  }
}

/**
 * Drop entries of the recent-files list that no longer point at an existing
 * file. Under Tauri the entries are absolute paths, so existence is a cheap
 * filesystem check. On the web they are FileSystemFileHandle objects: we only
 * probe the ones whose permission is already granted, so that pruning never
 * triggers a permission prompt, and we only discard a handle when the browser
 * explicitly reports the file as missing (NotFoundError). Anything we cannot
 * decide is kept.
 * Returns the surviving list.
 */
let recentPrunePromise = null;

/** Prune the recent-files list at most once per session (startup helper). */
export function pruneRecentFileHandlesOnce() {
  if (!recentPrunePromise) {
    recentPrunePromise = pruneRecentFileHandles().catch((e) => {
      console.warn("[recent] pruning failed", e);
      return null;
    });
  }
  return recentPrunePromise;
}

export async function pruneRecentFileHandles() {
  const handles = await getRecentFileHandles();
  if (!handles.length) return handles;

  const survivors = [];
  if (isTauri()) {
    const { exists } = await import('@tauri-apps/plugin-fs');
    for (const path of handles) {
      if (typeof path !== "string" || !path) continue;
      try {
        if (await exists(path)) survivors.push(path);
      } catch (e) {
        // Unreadable location (permissions, unmounted volume): keep the entry.
        survivors.push(path);
      }
    }
    if (survivors.length !== handles.length) {
      localStorage.setItem("recentFileHandles", JSON.stringify(survivors));
    }
  } else {
    for (const handle of handles) {
      if (!handle || typeof handle.getFile !== "function") continue;
      let alive = true;
      try {
        const permission = typeof handle.queryPermission === "function"
          ? await handle.queryPermission({ mode: "read" })
          : "granted";
        if (permission === "granted") {
          await handle.getFile();
        }
      } catch (e) {
        if (e && e.name === "NotFoundError") alive = false;
      }
      if (alive) survivors.push(handle);
    }
    if (survivors.length !== handles.length) {
      await set("recentFileHandles", survivors);
    }
  }

  if (survivors.length !== handles.length) {
    console.log(`[recent] pruned ${handles.length - survivors.length} stale entr${handles.length - survivors.length > 1 ? "ies" : "y"}`);
  }
  return survivors;
}

export async function addRecentFileHandle(fileHandleOrPath) {
  if (isTauri()) {
    const recentHandles = await getRecentFileHandles();
    const filtered = recentHandles.filter(p => p !== fileHandleOrPath);
    filtered.unshift(fileHandleOrPath);
    localStorage.setItem("recentFileHandles", JSON.stringify(filtered));
    return filtered;
  } else {
    // A fallback handle carries methods (not structured-cloneable) and is only a
    // snapshot, so it never joins the persisted recent list.
    if (isFallbackHandle(fileHandleOrPath)) return await getRecentFileHandles();
    const recentHandles = await getRecentFileHandles();
    // Filtrage pour éviter les doublons avec les FileSystemHandle Web
    const filtered = [];
    for (const item of recentHandles) {
      const isSame = typeof item.isSameEntry === 'function' && typeof fileHandleOrPath.isSameEntry === 'function'
        ? await item.isSameEntry(fileHandleOrPath)
        : item === fileHandleOrPath;
      if (!isSame) filtered.push(item);
    }
    filtered.unshift(fileHandleOrPath);
    await set("recentFileHandles", filtered);
    return filtered;
  }
}

// --- Chargement / Sauvegarde des fichiers ---

export async function loadFileFromPathParam() {
  const params = new URLSearchParams(location.search);
  const filePath = params.get("path");
  if (!filePath) return null;
  
  if (isTauri()) {
    try {
      const { readTextFile } = await import('@tauri-apps/plugin-fs');
      const content = await readTextFile(filePath);
      return { path: filePath, content };
    } catch (err) {
      console.error("Failed to load file from path param (Tauri):", err);
      return null;
    }
  }
  return null;
}

export async function saveFileToPathParam(filePath, content) {
  if (isTauri()) {
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    await writeTextFile(filePath, content);
  }
}

/**
 * Creates a backup copy of the current file by replacing its extension with .bak
 * @param {string|FileSystemFileHandle} currentHandleOrPath - Web handle or Tauri file path
 * @param {string} content - The text content to write into the backup
 */
export async function saveBackupFile(currentHandleOrPath, content) {
  if (!currentHandleOrPath) return false;

  if (isTauri()) {
    try {
      const { writeTextFile } = await import('@tauri-apps/plugin-fs');
      
      const backupPath = typeof currentHandleOrPath === 'string'
        ? currentHandleOrPath.replace(/\.[^/.]+$/, "") + ".bak"
        : null;

      if (!backupPath) return false;

      await writeTextFile(backupPath, content);
      console.log("Tauri backup created:", backupPath);
      return true;
    } catch (err) {
      console.error("Backup error (Tauri):", err);
      return false;
    }
  } else {
    try {
      // Web environment: fallback to workingDirectory or prompt using showSaveFilePicker
      if (typeof currentHandleOrPath === 'object' && currentHandleOrPath.name) {
        const originalName = currentHandleOrPath.name;
        const backupName = originalName.replace(/\.[^/.]+$/, "") + ".bak";

        // 1. Primary approach: write inside workingDirectory if available.
        //    A snapshot directory has getFileHandle() but cannot create anything,
        //    so skip straight to the showSaveFilePicker/download path below.
        if (workingDirectory.value
            && !isReadOnlyDirectory(workingDirectory.value)
            && typeof workingDirectory.value.getFileHandle === 'function') {
          const backupHandle = await workingDirectory.value.getFileHandle(backupName, { create: true });
          const writable = await backupHandle.createWritable();
          await writable.write(content);
          await writable.close();
          console.log("Web backup created inside workingDirectory:", backupName);
          return true;
        }

        // 2. Fallback approach: prompt user via standard File System Access API
        if ('showSaveFilePicker' in window) {
          const backupHandle = await window.showSaveFilePicker({
            suggestedName: backupName,
            types: [{
              description: 'Backup File',
              accept: { 'text/plain': ['.bak'] }
            }]
          });
          const writable = await backupHandle.createWritable();
          await writable.write(content);
          await writable.close();
          console.log("Web backup created via save picker:", backupName);
          return true;
        }
      }
      return false;
    } catch (err) {
      if (err.name === 'AbortError') {
        console.log("Backup cancelled by user.");
      } else {
        console.error("Backup error (Web):", err);
      }
      return false;
    }
  }
}


/* ------------------------------------------------------------------ *
 * Reading a folder, for the menu behind the working folder's name
 * ------------------------------------------------------------------ */

/**
 * What the working-folder menu offers to open.
 *
 * Markdown in its three spellings, the two YAML ones, notebooks and JSON --
 * the files this editor opens as documents or as configuration. `.bib` is
 * deliberately absent: a bibliography belongs to a document and is chosen
 * through it, not opened on its own.
 */
export const FOLDER_FILE_EXTENSIONS = [".md", ".myst", ".markdown", ".yml", ".yaml", ".ipynb", ".json"];

/**
 * Folders never worth walking into from that menu: machinery rather than
 * documents. Dot-folders go with them, by the rule rather than by name.
 */
const FOLDER_MENU_SKIP = new Set(["node_modules", "_build", "__pycache__", "dist", "target", "venv", ".venv"]);

/**
 * The folders and the eligible files of one directory, sorted by name.
 *
 * One function for the three shapes a directory takes here: a path, under
 * Tauri; a real `FileSystemDirectoryHandle`, in a browser that has one; and
 * the read-only snapshot `pickDirectoryWithInput` builds, which now answers
 * `values()` like the other two. Each entry carries the reference its own kind
 * needs -- a path or a handle -- so that opening a file asks nothing more of
 * the caller than passing it back.
 *
 * One level, never recursive: the menu walks down a folder at a time, which
 * costs one read per folder opened rather than a sweep of the whole project
 * every time the menu is shown.
 *
 * @param {string|FileSystemDirectoryHandle|null} dirRef
 * @returns {Promise<{folders: {name: string, ref: any}[], files: {name: string, ref: any}[]}>}
 */
export async function listDirectory(dirRef, { extensions = FOLDER_FILE_EXTENSIONS } = {}) {
  const empty = { folders: [], files: [] };
  if (!dirRef) return empty;

  const eligible = (name) => extensions.some((ext) => name.toLowerCase().endsWith(ext));
  const keepFolder = (name) => !name.startsWith(".") && !FOLDER_MENU_SKIP.has(name);
  const folders = [];
  const files = [];

  try {
    if (typeof dirRef === "string") {
      const { readDir } = await import("@tauri-apps/plugin-fs");
      const base = dirRef.replace(/[/\\]+$/, "");
      for (const entry of await readDir(dirRef)) {
        const ref = `${base}/${entry.name}`;
        if (entry.isDirectory) {
          if (keepFolder(entry.name)) folders.push({ name: entry.name, ref });
        } else if (eligible(entry.name)) {
          files.push({ name: entry.name, ref });
        }
      }
    } else if (typeof dirRef.values === "function") {
      for await (const handle of dirRef.values()) {
        if (handle.kind === "directory") {
          if (keepFolder(handle.name)) folders.push({ name: handle.name, ref: handle });
        } else if (eligible(handle.name)) {
          files.push({ name: handle.name, ref: handle });
        }
      }
    } else {
      return empty;
    }
  } catch (err) {
    console.warn("[folder] could not be read:", err);
    throw err;
  }

  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  return { folders: folders.sort(byName), files: files.sort(byName) };
}

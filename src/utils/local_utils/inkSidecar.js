/**
 * The ink of a deck, kept beside the deck.
 *
 * A document and its annotations are two files with one name: `cours.md` and
 * `cours.ink.json`. That is the arrangement a lecturer already knows from
 * GoodNotes -- a clean document, and a copy of the year carrying what was
 * written on it -- and it is the one the editor's "save as" supports without
 * being told anything, since a companion is written at the document's own
 * path rather than copied from one place to another.
 *
 * It is deliberately not folded into the cell-output sidecar next door. That
 * file is a cache: it can be deleted without losing anything, and sometimes
 * should be. A year of annotations is not of that nature.
 *
 * ## Where it goes
 *
 * Beside the document when a file can be written -- in the application, and
 * in a browser whose working folder was opened for writing. When it cannot,
 * which is every browser on an iPad, where a folder is read as a snapshot
 * and saving means downloading, the companion is offered as a second
 * download: one format everywhere, only the delivery differs. A copy is also
 * kept in the browser's own storage, so that reopening the same document in
 * the same browser finds its ink without a file having travelled.
 */

import { get as idbGet, set as idbSet } from "idb-keyval";
import { isTauri, workingDirectory } from "./fs.js";

/**
 * Written compactly, and on purpose.
 *
 * The file holds one path string per piece of stroke and one coordinate pair
 * per sample of a pen: indentation is charged on every one of them, and this
 * is data for a program rather than a page for a reader.
 */

/** Bumped when what is written changes shape, never when it grows a field. */
const VERSION = 1;
const IDB_PREFIX = "myst:ink:";

/** cours.md → cours.ink.json, for a name as for a path. */
export function inkName(fileNameOrPath) {
  return String(fileNameOrPath ?? "document.md").replace(/(\.[^./]+)?$/, ".ink.json");
}

/**
 * What the slide view last drew, by editor.
 *
 * The view holds the strokes and the save path holds the file; neither can
 * see the other, and a module-level note between them is how the cell
 * outputs already travel the same distance.
 */
const kept = new Map();

/**
 * Which document each editor is on, so that its ink can be looked for again.
 *
 * On the web the companion lives in the working folder, and that folder is
 * often chosen after the document is opened -- on an iPad it is chosen by
 * hand every time. A first read that found nothing is therefore not an
 * answer, and the slide view asks again when a deck is opened.
 */
const onFile = new Map();

/**
 * What was last sent out as a file, by document.
 *
 * Only the strokes are compared, never the stamp the file carries: the point
 * is whether the annotations changed, and a second copy of the same ink is
 * noise -- on a machine where "writing a file" means a download, it is a
 * prompt to answer for nothing.
 */
const lastSent = new Map();

/**
 * How long after the last stroke the ink is written down.
 *
 * Long enough that a sentence being written is one write rather than thirty,
 * short enough that nothing is lost by closing the lid. A second and a half
 * of not drawing is a hand that has stopped.
 */
const KEEP_AFTER_MS = 1500;
const keepTimers = new Map();

export function rememberInk(editorId, data, { keep = true } = {}) {
  if (data && typeof data === "object") kept.set(editorId ?? "", data);
  if (!keep) return;
  // Held in memory and nowhere else was the whole of a defect: the ink was
  // written only when the document was saved, so a deck annotated and then
  // closed -- by the double tap that leaves a projection, say -- lost what
  // had just been drawn on it unless an autosave happened to fall in
  // between. Drawing is itself the signal that there is something to keep.
  const key = editorId ?? "";
  clearTimeout(keepTimers.get(key));
  keepTimers.set(
    key,
    setTimeout(() => {
      keepTimers.delete(key);
      keepInk(editorId).catch((e) => console.warn("[ink] could not be kept:", e));
    }, KEEP_AFTER_MS),
  );
}

/**
 * Write what is kept, wherever it can be written without asking.
 *
 * The document this editor is on is already known here -- every save and
 * every load leaves it -- so this needs no tab and no caller's help. Never a
 * download: this runs on its own, and a browser asking to download a file
 * nobody asked for is exactly what an autosave must not do.
 */
export async function keepInk(editorId) {
  const where = onFile.get(editorId ?? "");
  if (!where) return "lost";
  const key = editorId ?? "";
  clearTimeout(keepTimers.get(key));
  keepTimers.delete(key);
  return saveInk(where.filePath, where.fileName, editorId, { download: false });
}

export function recallInk(editorId) {
  return kept.get(editorId ?? "") ?? null;
}

/** The file's contents, from what the view gave us. */
function fileBody(slides, size) {
  return {
    version: VERSION,
    saved_at: new Date().toISOString(),
    // The box the strokes were drawn in. A deck that changes its nominal size
    // later can have its ink placed again rather than thrown away.
    slide: { width: size?.w ?? 1280, height: size?.h ?? 720 },
    slides: slides ?? {},
  };
}

async function writeBesideFile(filePath, body) {
  const { writeTextFile } = await import("@tauri-apps/plugin-fs");
  await writeTextFile(inkName(filePath), JSON.stringify(body));
}

async function writeInWorkdir(fileName, body) {
  const dir = workingDirectory.value;
  // A folder read through <input webkitdirectory> is a snapshot: it answers
  // reads and refuses writes, which is the iPad's whole situation.
  if (!dir || dir.isReadOnlySnapshot) return false;
  const handle = await dir.getFileHandle(inkName(fileName), { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(body));
  await writable.close();
  return true;
}

/** The second download, for a platform where nothing else can be written. */
function offerDownload(fileName, body) {
  const blob = new Blob([JSON.stringify(body)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = inkName(fileName);
  link.click();
  URL.revokeObjectURL(link.href);
}

/**
 * Write the ink of this document.
 *
 * `download` says whether a second download is acceptable here: it is, when
 * the document itself was just saved that way, and it is not on an autosave,
 * where a browser asking to download a file nobody asked for would be a
 * surprise. Returns how the ink was kept, for the message the caller shows.
 */
/**
 * What would be written for this editor, without writing it.
 *
 * For the parcel next door, which needs the contents rather than a file, and
 * for anything else that has to hand the ink to something other than a disk.
 * Null when nothing has been drawn: an empty companion is worse than none.
 */
export function inkBody(editorId) {
  const data = recallInk(editorId);
  if (!data || !data.slides || !Object.keys(data.slides).length) return null;
  return fileBody(data.slides, data.size);
}

export async function saveInk(filePath, fileName, editorId, { download = false } = {}) {
  onFile.set(editorId ?? "", { filePath, fileName });
  const data = recallInk(editorId);
  if (!data || !data.slides || !Object.keys(data.slides).length) return "empty";
  const body = fileBody(data.slides, data.size);
  const key = IDB_PREFIX + (fileName || filePath || "document.md");
  const drawn = JSON.stringify(body.slides);
  try {
    if (isTauri() && filePath) {
      await writeBesideFile(filePath, body);
      lastSent.set(key, drawn);
      return "file";
    }
    if (await writeInWorkdir(fileName || filePath, body)) {
      lastSent.set(key, drawn);
      return "file";
    }
    // Nothing writable: the browser's own storage keeps it for next time, and
    // the file itself goes wherever the document went.
    await idbSet(key, body);
    if (download) {
      if (lastSent.get(key) === drawn) return "unchanged";
      offerDownload(fileName || filePath, body);
      lastSent.set(key, drawn);
      return "download";
    }
    return "stored";
  } catch (err) {
    console.warn("[ink] could not be saved:", err);
    try {
      await idbSet(key, body);
      return "stored";
    } catch {
      return "lost";
    }
  }
}

async function readBesideFile(filePath) {
  try {
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    return JSON.parse(await readTextFile(inkName(filePath)));
  } catch {
    return null;
  }
}

async function readFromWorkdir(fileName) {
  const dir = workingDirectory.value;
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(inkName(fileName));
    const file = await handle.getFile();
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
}

/**
 * The ink of this document, from wherever it was kept.
 *
 * The file first, in both of its homes, and the browser's own storage last:
 * a file that travelled with the document is the newer answer by definition,
 * since what is in storage was put there by a machine that could not write
 * one.
 */
export async function loadInk(filePath, fileName, editorId) {
  onFile.set(editorId ?? "", { filePath, fileName });
  let body = null;
  if (isTauri() && filePath) body = await readBesideFile(filePath);
  if (!body) body = await readFromWorkdir(fileName || filePath);
  if (!body) {
    try {
      body = (await idbGet(IDB_PREFIX + (fileName || filePath || "document.md"))) ?? null;
    } catch {
      body = null;
    }
  }
  if (!body || typeof body !== "object" || !body.slides) return null;
  const data = { slides: body.slides, size: { w: body.slide?.width, h: body.slide?.height } };
  rememberInk(editorId, data, { keep: false });
  return data;
}

/**
 * Look again for the ink of the document this editor is on.
 *
 * What the slide view calls when it opens a deck and has nothing to lay: by
 * then a working folder may have been granted that was not there when the
 * document was opened.
 */
export function reloadInk(editorId) {
  const known = kept.get(editorId ?? "");
  if (known) return known;
  const where = onFile.get(editorId ?? "");
  if (!where) return null;
  return loadInk(where.filePath, where.fileName, editorId).catch(() => null);
}

/**
 * Which view each document was last read in.
 *
 * The mode has always been one thing for the whole application: the last one
 * chosen anywhere was written to `editorMode`, and every tab mounted after
 * that opened in it. That is the wrong unit. A mode is a way of reading *a
 * document* -- a lecture is written in the deck, a long note in the dual pane,
 * a configuration file in its source -- so opening the lecture should open the
 * deck, whichever tab it lands in and whenever it was last read.
 *
 * So the memory is keyed by the document's path. `editorMode` is kept as what
 * it now really is: the mode a tab opens in when there is no document to ask,
 * which is a new file and nothing else.
 *
 * One list rather than a key per path, for two reasons that are the same
 * reason: it can be read at a glance in the developer tools, and it can be
 * trimmed. A key per document would grow for as long as the application is
 * used, with nothing in it saying which entries are still wanted.
 *
 * Everything here is wrapped: `localStorage` throws in a private window and on
 * a quota, and a view mode is not worth an exception on the way to a tab.
 */

import { workingDirectory } from "./local_utils/fs.js";

const KEY = "myst/doc-modes";

/** How many documents are remembered, most recently read first. */
const MAX = 200;

/**
 * The modes a document may be reopened in.
 *
 * "Site" is not one: it shows a server's page, and a document restored into it
 * would open on an empty frame whenever no server is running -- the reason it
 * was already left out of the mode restored at start-up. "Help" is not one
 * either: it is the documentation in a pane, which is something one asks for,
 * not a way of reading the document one came for.
 *
 * "Slides" *is* one, deliberately, and it is the entry that makes this
 * worthwhile: a deck closed as a deck is the thing one wants back.
 */
export const RESTORABLE_MODES = ["Source", "Preview", "Both", "Inline", "Slides", "Diff", "Resolved", "Outline"];

/** The stored list, oldest entries last. Anything unreadable reads as empty. */
function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((e) => Array.isArray(e) && typeof e[0] === "string" && RESTORABLE_MODES.includes(e[1]));
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch (err) {
    console.warn("[mode] the document's view could not be remembered:", err);
  }
}

/**
 * A document, as the key it is stored under.
 *
 * A string is taken as it comes -- the application passes the key the rest of
 * the editor stores a document under, a path in the desktop build and
 * `folder_file` in a browser. Taking the file handle instead was the whole of
 * a defect: a handle is a string only in the desktop build, so on the web
 * every document had no key, nothing was ever written down, and a deck closed
 * as a deck came back as a dual pane. A handle is still accepted, and read
 * the same way the rest of the editor reads one.
 */
function keyOf(document) {
  if (typeof document === "string") return document || null;
  if (!document || typeof document !== "object") return null;
  const name = document.name;
  if (!name) return null;
  const folder = typeof workingDirectory?.value?.name === "string" ? workingDirectory.value.name : "";
  return folder ? `${folder}_${name}` : name;
}

/** The mode this document was last read in, or null. */
export function modeForDocument(handleOrPath) {
  const key = keyOf(handleOrPath);
  if (!key) return null;
  const found = read().find(([path]) => path === key);
  return found ? found[1] : null;
}

/**
 * Remember that this document is being read in this mode.
 *
 * The entry moves to the front whether or not the mode changed, so the list is
 * in the order the documents were last read and the trimming drops the ones
 * nobody has opened for the longest.
 */
export function rememberDocumentMode(handleOrPath, mode) {
  const key = keyOf(handleOrPath);
  if (!key || !RESTORABLE_MODES.includes(mode)) return;
  const list = read().filter(([path]) => path !== key);
  list.unshift([key, mode]);
  write(list);
}

/** The live options of a mounted editor, or null while it is not mounted. */
function optionsOf(editorId) {
  return window.myst_editor?.[editorId]?.state?.options ?? null;
}

/**
 * Put a tab in the mode its document was last read in -- or, when that
 * document has never been read here, remember the mode the tab is already in
 * as its own.
 *
 * Called when a tab takes a document, which is both an open and a "Save as".
 * The second half is what makes the memory complete without watching anything:
 * a document opened and read in the dual pane, its mode never touched, is
 * remembered all the same, because taking it was the moment to write it down.
 */
export function syncDocumentMode(editorId, handleOrPath) {
  const key = keyOf(handleOrPath);
  const options = optionsOf(editorId);
  if (!key || !options?.mode) return;
  const stored = modeForDocument(key);
  if (stored && stored !== options.mode.value) options.mode.value = stored;
  else if (!stored) rememberDocumentMode(key, options.mode.value);
}

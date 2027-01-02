/**
 * A course, gathered into one parcel and taken out of it again.
 *
 * The container is next door in bundle.js; this is what goes in. A document
 * is never alone -- annotations, a bibliography, figures, and the cache of
 * what its Python cells printed -- and the point of the parcel is that those
 * arrive together, on a machine where they cannot be written one by one.
 *
 * Reading one back needs no new machinery at all, which is the happy part.
 * The editor already knows how to work in a folder it may only read: that is
 * what every browser on an iPad gives it, and `mountFiles` builds the same
 * stand-in from the parcel's entries. Images resolve, the bibliography
 * resolves, the annotations and the cache are found by their names, and
 * nothing downstream learns that this folder came out of a zip.
 */

import { makeZip, readZip } from "./bundle.js";
import { workingDirectory, currentFileDir, isTauri, mountFiles } from "./fs.js";
import { inkName, inkBody } from "./inkSidecar.js";
import { sidecarName, collectSidecarData } from "./sidecar.js";
import { documentFrontmatter } from "../../markdown/frontmatterUtils.js";
import { findIncludeBlocks } from "../../markdown/includeExpansion.js";

/**
 * Images a document shows, by the spellings it may show them in.
 *
 * The angle-bracket form has its own pattern, and has to: it is how Markdown
 * writes a path with a space in it, and a folder full of figures named by a
 * person is full of spaces. Read as a bare path, `<images/figure 1.png>`
 * stops at the space and the parcel leaves the figure behind -- which the
 * test caught and reading would not have.
 *
 * A path is taken exactly as the renderer will ask for it, never tidied:
 * what goes in the parcel has to answer to the same name on the way out.
 */
const IMAGE_PATTERNS = [
  /!\[[^\]]*\]\(\s*<([^<>]+)>/g, // ![alt](<path with spaces>)
  /!\[[^\]]*\]\(\s*([^()<>\s]+)[^)]*\)/g, // ![alt](path "title")
  /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi, // <img src="path">
  /^[ \t]*(?::{3,}\{(?:figure|image)\}|```\{(?:figure|image)\})[ \t]*([^\n{}]+?)[ \t]*$/gim, // :::{figure} path
];

/** Anything that is not ours to carry: the web's, or already inline. */
const ELSEWHERE = /^(https?:|data:|blob:|asset:|mailto:|#|\/\/)/i;

export function imagePathsIn(text) {
  const found = new Set();
  for (const pattern of IMAGE_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(String(text ?? ""))) !== null) {
      const path = (match[1] ?? "").trim().replace(/^\.\//, "");
      if (path && !ELSEWHERE.test(path) && !path.startsWith("../")) found.add(path);
    }
  }
  return [...found];
}

/**
 * What a file says it is, which for one kind of image is not optional.
 *
 * A zip carries no types, so a file unpacked from one has to be told what it
 * is. A browser sniffs a PNG or a JPEG from its first bytes and shows it
 * whatever one claims; it never sniffs an SVG, which in an `img` element is
 * refused outright unless it arrives as image/svg+xml. Unpacked without
 * types, a deck of SVG figures came up blank while its PNGs were fine --
 * measured, since the rule is not one anybody would guess.
 */
const MIME = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  ico: "image/x-icon",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  json: "application/json",
  md: "text/markdown",
  markdown: "text/markdown",
  bib: "text/plain",
  txt: "text/plain",
  csv: "text/csv",
  yml: "text/yaml",
  yaml: "text/yaml",
  ipynb: "application/x-ipynb+json",
};

export function mimeOf(name) {
  return MIME[String(name).split(".").pop()?.toLowerCase()] ?? "";
}

/**
 * The documents a document pulls in, by the directive that pulls them.
 *
 * Read with the scanner the editor itself uses rather than a pattern of this
 * module's own: an include written inside a code fence is an example and not
 * a directive, and only that function knows the difference. `literalinclude`
 * counts too -- a file shown as code is as much a part of the course as one
 * shown as prose.
 */
export function includePathsIn(text) {
  return findIncludeBlocks(String(text ?? ""))
    .map((block) =>
      String(block.path ?? "")
        .trim()
        .replace(/^\.\//, ""),
    )
    .filter((path) => path && !ELSEWHERE.test(path) && !path.startsWith("../"));
}

/** The bibliography a document cites, which frontmatter may give as a list. */
export function bibliographyPathsIn(text) {
  const asked = documentFrontmatter(String(text ?? ""))?.bibliography;
  const list = Array.isArray(asked) ? asked : [asked];
  return list.filter((p) => typeof p === "string" && p && !ELSEWHERE.test(p)).map((p) => p.replace(/^\.\//, ""));
}

/**
 * A file the document refers to, or null when it is not there to be read.
 *
 * Two worlds, as everywhere else here: in the application a folder is a path
 * and files are read by it; in a browser it is a handle one walks into. The
 * first version knew only the second, so on the desktop -- where the folder
 * is a string -- every figure and every bibliography was reported missing
 * while sitting in plain view beside the document. Resolved against the
 * document's own folder first, which is what the preview does when it looks
 * an image up.
 */
async function fileAt(path) {
  const clean = path.replaceAll("\\", "/").replace(/^\.?\//, "");
  const leaf = clean.split("/").pop();
  if (isTauri()) {
    const { readFile, exists } = await import("@tauri-apps/plugin-fs");
    const roots = [currentFileDir.value, typeof workingDirectory.value === "string" ? workingDirectory.value : null].filter(Boolean);
    for (const root of roots) {
      const full = `${String(root).replace(/\/$/, "")}/${clean}`;
      try {
        if (await exists(full)) return new File([await readFile(full)], leaf);
      } catch {
        /* the next root, or none */
      }
    }
    return null;
  }
  const root = workingDirectory.value;
  if (!root || typeof root === "string") return null;
  try {
    const parts = clean.split("/").filter(Boolean);
    parts.pop();
    let directory = root;
    for (const part of parts) directory = await directory.getDirectoryHandle(part);
    const handle = await directory.getFileHandle(leaf);
    return await handle.getFile();
  } catch {
    return null;
  }
}

/**
 * The parcel for this document.
 *
 * What cannot be found is left out rather than faked: a figure the folder
 * does not hold, or a bibliography named but absent, is reported back so the
 * message can say what travelled and what did not.
 */
export async function makeCourseBundle({ text, fileName, editorId, withCache = true }) {
  const name = fileName || "document.md";
  const entries = [{ path: name, data: String(text ?? "") }];
  const missing = [];
  const ink = inkBody(editorId);
  if (ink) entries.push({ path: inkName(name), data: JSON.stringify(ink) });
  if (withCache) {
    const cache = await collectSidecarData(editorId);
    if (cache) entries.push({ path: sidecarName(name), data: JSON.stringify(cache, null, 2) });
  }
  // An included document is a part of the course, and has figures and a
  // bibliography of its own -- so the gathering follows it, and follows what
  // it includes in turn. Paths are resolved from the document's folder
  // whatever file names them, which is how the editor resolves them too, so
  // nothing is rebased on the way. Each file is taken once: a chapter
  // included twice, or two chapters sharing a figure, is one entry and not a
  // cycle.
  const taken = new Set([name]);
  const toRead = [String(text ?? "")];
  while (toRead.length) {
    const page = toRead.shift();
    for (const path of [...bibliographyPathsIn(page), ...imagePathsIn(page), ...includePathsIn(page)]) {
      if (taken.has(path)) continue;
      taken.add(path);
      const file = await fileAt(path);
      if (!file) {
        missing.push(path);
        continue;
      }
      entries.push({ path, data: await file.arrayBuffer(), at: new Date(file.lastModified) });
      if (/\.(md|markdown|txt|tex|py|json|yml|yaml|bib|csv)$/i.test(path)) toRead.push(await file.text());
    }
  }
  return { blob: await makeZip(entries), entries: entries.map((e) => e.path), missing };
}

/** The name a parcel takes: the document's, said plainly. */
export function bundleName(fileName) {
  return `${String(fileName || "document.md").replace(/\.[^./]+$/, "")}.mystral.zip`;
}

/**
 * A parcel opened: its files as a folder, and the document to read in it.
 *
 * The document is the one markdown file at the root, or the first one
 * anywhere if the parcel was packed from a subfolder. A parcel holding none
 * is not a course, and says so rather than mounting an empty folder.
 */
export async function openCourseBundle(blob, name = "bundle") {
  // A file chosen by hand may be anything at all, so each way of not being a
  // parcel is told apart: not an archive, an empty archive, an archive of
  // something else. The editor says which rather than failing silently or
  // mounting a folder with nothing to read in it.
  let raw;
  try {
    raw = await readZip(blob);
  } catch {
    throw new Error("this is not a zip archive.");
  }
  if (!raw.size) throw new Error("this archive is empty.");
  // A parcel packed by hand -- the Finder's "Compress", the Files app's -- holds
  // the folder as well as its contents, so every path begins with its name.
  // Mounted as it comes, the document would ask for `images/figure.png` in a
  // folder whose only child is `cours`, and no figure would ever resolve. The
  // single folder everything sits in is the parcel's root, whatever it is
  // called.
  // What a desktop adds to an archive and nobody wants back: the Finder's
  // resource forks, its folder listings, a Windows thumbnail cache. Dropped
  // before anything else, because one of them would otherwise be enough to
  // stop the folder below from being recognised as the parcel's root -- and
  // then every figure would be looked for one level too high.
  for (const path of [...raw.keys()]) {
    if (/(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i.test(path) || path.startsWith("__MACOSX/")) raw.delete(path);
  }
  if (!raw.size) throw new Error("this archive holds nothing but its own housekeeping.");
  const paths = [...raw.keys()];
  const first = paths[0].includes("/") ? paths[0].slice(0, paths[0].indexOf("/") + 1) : "";
  const shared = first && paths.every((p) => p.startsWith(first)) ? first : "";
  const files = new Map();
  for (const [path, bytes] of raw) {
    const inside = shared ? path.slice(shared.length) : path;
    if (!inside) continue;
    const leaf = inside.split("/").pop();
    files.set(inside, new File([bytes], leaf, { type: mimeOf(leaf) }));
  }
  const markdown = [...files.keys()].filter((p) => /\.(md|markdown|ipynb)$/i.test(p));
  const atRoot = markdown.filter((p) => !p.includes("/"));
  const document = atRoot[0] ?? markdown[0] ?? null;
  if (!document) throw new Error(`this archive holds no document (${[...files.keys()].slice(0, 3).join(", ")}${files.size > 3 ? ", …" : ""}).`);
  const folder = mountFiles(files, String(name).replace(/\.myst\.zip$|\.zip$/i, "") || "bundle");
  // The handle too, walked here rather than by the caller: the document may
  // sit in a subfolder, since a parcel packed by hand from the Finder keeps
  // the folder it was packed from.
  const parts = document.split("/");
  const leaf = parts.pop();
  let directory = folder;
  for (const part of parts) directory = await directory.getDirectoryHandle(part);
  const handle = await directory.getFileHandle(leaf);
  return { folder, files, document, handle };
}

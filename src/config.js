import { BUILTIN_DIRECTIVES, DEFAULT_CONFIG } from "./config-defaults.js";
// Statically imported, deliberately, where everything else in this codebase
// loads Tauri lazily.
//
// These modules cannot be code-split anyway: @tauri-apps/api/path is imported
// statically by plugin-fs, and core/event/window by webview and window, so the
// bundler reports every dynamic import of them as ineffective and keeps them in
// the main chunk. What the dynamic import did change was the ORDER of the
// module bodies inside that chunk, and this file runs the very first thing the
// application does. When nothing else pulled path.js in eagerly, its body was
// emitted after the code calling it, and appConfigDir() read BaseDirectory
// before the enum existed -- "undefined is not an object" at start-up, in the
// built app only, where the dev server was fine.
//
// A static import states the dependency instead of hoping for an order. In a
// browser these modules only define functions; nothing touches Tauri until one
// is called, which isTauri guards.
import { appConfigDir, join } from "@tauri-apps/api/path";
import { readTextFile, exists, writeTextFile, mkdir } from "@tauri-apps/plugin-fs";

/**
 * Runtime configuration object — starts from defaults and is mutated by loadConfig().
 * Deep-clone DEFAULT_CONFIG so defaults remain intact for reference.
 */
export const config = {};

/**
 * Copy `source` into `target`, descending into plain objects instead of
 * replacing them, and creating them along the way.
 *
 * Used both to clone the defaults and to apply config.json. A shallow assign
 * would let a file naming a single key wipe out the rest of its section --
 * setting one export template would drop mystPath, sitePort and the other
 * templates. Arrays are replaced, not merged: a list in config.json is meant
 * as the whole list.
 */
function mergeInto(target, source) {
  for (const [key, value] of Object.entries(source ?? {})) {
    const isPlainObject = value !== null && typeof value === "object" && !Array.isArray(value);
    if (isPlainObject) {
      if (target[key] === null || typeof target[key] !== "object" || Array.isArray(target[key])) target[key] = {};
      mergeInto(target[key], value);
    } else {
      target[key] = value;
    }
  }
}

// Deep copy, so the defaults stay intact for reference and nothing mutates them.
mergeInto(config, DEFAULT_CONFIG);

/**
 * True when the app is running inside a Tauri desktop wrapper.
 * Used to switch between web fetch and Tauri fs-plugin reads.
 */
const isTauri = "__TAURI_INTERNALS__" in window;

let configProblem = null;
let directives = BUILTIN_DIRECTIVES;
let customCss  = "";
let newFileTemplate = "";
let ready      = null;

// ---------------------------------------------------------------------------
// Web loader — uses plain fetch() relative to the app's base URL.
// config.json and custom.css must be placed in src/public/ (copied to dist/).
// ---------------------------------------------------------------------------
/**
 * Read the config.json shipped with the build.
 *
 * The same fetch serves both platforms: the file sits beside the script in
 * `dist/`, and the desktop webview serves that folder as the application's
 * own. It is applied first, under the machine's file where there is one, so
 * that a project carries its settings with it -- a checkout cloned onto
 * another machine behaves as its author set it up, and the machine's file
 * overrides only the keys it names.
 *
 * Before this, the desktop read nothing but the file in the OS config
 * directory, named after the application's identifier. Renaming the
 * application therefore moved that directory, and every setting in the old
 * one was silently ignored -- the symptom being a project setting that
 * "is not taken into account" while the same file works on the web.
 */
async function loadShippedConfig() {
  try {
    const res = await fetch(new URL("config.json", import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    _applyConfigData(await res.json());
    return true;
  } catch (err) {
    console.warn("config.json not loaded, using defaults.", err);
    return false;
  }
}

async function loadConfigWeb() {
  await loadShippedConfig();

  try {
    const res = await fetch("custom.css");
    if (res.ok) {
      customCss = await res.text();
      console.log("custom.css loaded (web)");
    }
  } catch {
    // Missing file is normal — not an error.
  }

  try {
    const res = await fetch("newFileTemplate.md");
    if (res.ok) {
      newFileTemplate = await res.text();
      console.log("newFileTemplate.md loaded (web)");
    }
  } catch {
    // Missing file is normal — not an error.
  }
}

// ---------------------------------------------------------------------------
// Tauri loader — reads files from the OS app-config directory via the fs plugin.
//
// Platform locations (identifier = "MystralStudio"):
//   macOS   ~/Library/Application Support/MystralStudio/
//   Linux   ~/.config/MystralStudio/
//   Windows %APPDATA%\MystralStudio\
//
// Place config.json and/or custom.css there to customise the app.
// ---------------------------------------------------------------------------
async function loadConfigTauri() {
  await loadShippedConfig();

  const dir = await appConfigDir();

  // config.json -- the machine's own, over the one just read.
  const configPath = await join(dir, "config.json");
  if (await exists(configPath)) {
    try {
      const data = JSON.parse(await readTextFile(configPath));
      _applyConfigData(data);
      console.log("config.json loaded from", configPath);
    } catch (err) {
      // Kept, and said out loud later: a file that does not parse is not a
      // file with one bad key -- every setting in it is lost and the whole
      // application silently reverts to its defaults. A trailing comma does
      // it, and in a console message nobody is watching, the symptom is
      // "my setting stopped working" with no cause in sight.
      configProblem = `config.json could not be read (${err?.message ?? err}). Every setting in it is ignored until it parses; the defaults are in use.`;
      console.warn("config.json could not be parsed.", err);
    }
  }

  // custom.css
  const cssPath = await join(dir, "custom.css");
  if (await exists(cssPath)) {
    try {
      customCss = await readTextFile(cssPath);
      console.log("custom.css loaded from", cssPath);
    } catch (err) {
      console.warn("custom.css could not be read.", err);
    }
  }

  // newFileTemplate
  const newFileTemplatePath = await join(dir, "newFileTemplate.md");
  if (await exists(newFileTemplatePath)) {
    try {
      newFileTemplate = await readTextFile(newFileTemplatePath);
      console.log("newFileTemplate.md loaded from", newFileTemplatePath);
    } catch (err) {
      console.warn("newFileTemplate.md could not be read.", err);
    }
  }
}

// ---------------------------------------------------------------------------
// Shared helper — merges a parsed config.json object into the live config.
// ---------------------------------------------------------------------------
function _applyConfigData(data) {
  const { data_directives, ...rest } = data;
  // Every section merges the same way, at any depth: shortcuts, pyodide,
  // export.templates and whatever is added later all behave alike.
  mergeInto(config, rest);
  directives = { ...BUILTIN_DIRECTIVES, ...(data_directives ?? {}) };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * The config.json written when the user asks to open one that does not exist.
 *
 * It is the complete set of defaults, including the directive registry: JSON
 * takes no comments, so a full file is the only way for it to document itself
 * -- every key that can be set is there, with the value the application would
 * use anyway, and the file changes nothing until it is edited.
 *
 * The cost is that it pins those values: a default changed in a later version
 * will not reach anyone holding a file that names it. Deleting a key is how you
 * go back to following the default.
 */
const starterConfig = () => ({
  ...structuredClone(DEFAULT_CONFIG),
  data_directives: structuredClone(BUILTIN_DIRECTIVES),
});

/**
 * Open the configuration file of the platform in use.
 *
 * Under Tauri it lives in the OS app-config directory; it is created from a
 * starter if absent, since the system cannot open a file that is not there,
 * and handed to whatever application opens .json files.
 *
 * On the web it is served with the application and cannot be written from the
 * browser: it opens in a tab, for reading. Changing it means editing the file
 * on the server.
 *
 * @returns {Promise<{path: string, created: boolean, editable: boolean}>}
 */
export async function openConfigFile(openInTab = null) {
  if (!isTauri) {
    const url = new URL("config.json", import.meta.url).href;
    window.open(url, "_blank", "noopener");
    return { path: url, created: false, editable: false };
  }

  // The opener is still lazy: it is only reached by a click, long after
  // everything has been evaluated.
  const { openPath } = await import("@tauri-apps/plugin-opener");

  const dir = await appConfigDir();
  const path = await join(dir, "config.json");
  let created = false;
  if (!(await exists(path))) {
    try { await mkdir(dir, { recursive: true }); } catch { /* already there */ }
    await writeTextFile(path, JSON.stringify(starterConfig(), null, 2) + "\n");
    created = true;
  }
  // Opened here rather than handed to whatever the system associates with
  // .json: the editor now knows this file -- it validates it against a schema,
  // explains each key on hover and completes the ones that may follow -- which
  // no general-purpose opener does. `openPath` remains the fallback for a
  // caller that has no tab to open into.
  if (openInTab) await openInTab(path);
  else await openPath(path);
  return { path, created, editable: true };
}

/**
 * Write one value into the user's config.json, and into the live config.
 *
 * Used when the application discovers something the user would otherwise have
 * to find and type -- where `myst` really is, for instance. The file is read
 * and rewritten whole, so comments-free JSON aside, everything the user had
 * put there is preserved; a missing file is created from the starter.
 *
 * @param {string} dottedKey e.g. "export.mystPath"
 * @returns {Promise<string|null>} the path written, or null if it could not be
 */
export async function saveConfigValue(dottedKey, value) {
  const keys = dottedKey.split(".");
  // The live config first: it must hold even when there is no file to write to.
  const patch = {};
  keys.reduce((node, key, i) => (node[key] = i === keys.length - 1 ? value : {}), patch);
  mergeInto(config, patch);

  if (!isTauri) return null;

  try {
    const dir = await appConfigDir();
    const path = await join(dir, "config.json");
    let data = {};
    if (await exists(path)) {
      try {
        data = JSON.parse(await readTextFile(path));
      } catch (err) {
        console.warn("config.json could not be parsed; not overwriting it.", err);
        return null;
      }
    } else {
      try { await mkdir(dir, { recursive: true }); } catch { /* already there */ }
      data = starterConfig();
    }

    let node = data;
    for (const key of keys.slice(0, -1)) {
      if (node[key] === null || typeof node[key] !== "object" || Array.isArray(node[key])) node[key] = {};
      node = node[key];
    }
    node[keys[keys.length - 1]] = value;

    await writeTextFile(path, JSON.stringify(data, null, 2) + "\n");
    return path;
  } catch (err) {
    console.warn("config.json could not be written.", err);
    return null;
  }
}

export async function openNewFileTemplate(openNewFileTemplateInTab=null) {
  if (!isTauri) {
    const url = new URL("newFileTemplate.md", import.meta.url).href;
    window.open(url, "_blank", "noopener");
    return { path: url, created: false, editable: false };
  }

  // The opener is still lazy: it is only reached by a click, long after
  // everything has been evaluated.
  const { openPath } = await import("@tauri-apps/plugin-opener");

  const dir = await appConfigDir();
  const path = await join(dir, "newFileTemplate.md");
  const starterTemplate = `---
title: A title
subtitle: A subtitle
authors:
  - author names, one per line
date: 2026-09-19
license: GPL-3.0-or-later
github: https://github.com/jfbercher/Mystral-Studio
bibliography: references.bib
citation-style: author-year # or numeric
citation-template: "{authors} ({year}). *{title}*. {container}{volume}{pages}.{doilink}"
settings:
    myst_to_tex:
        code_style: listings
    output_stderr: remove
    output_matplotlib_strings: remove
exports:
  - format: docx
  - format: pdf
    template: arxiv_nips
    article_type: article
    chapters: []
numbering:
  headings: true # activate headings numbering
  equations: true 
  figure: true
    #template: Fig. %s # Define the prefix
math:
  '\dr': '\mathrm{d}#1'
  '\wb': '\mathbf{w}'
---


:::{toc} Contents
::: 

## First section
`;
  let created = false;
  if (!(await exists(path))) {
    try { await mkdir(dir, { recursive: true }); } catch { /* already there */ }
    await writeTextFile(path, starterTemplate + "\n");
    created = true;
  }
  // Opening it in a tab is the point -- it is a document of this editor -- but
  // the callback is optional, and an editor embedded without a tab manager has
  // none. Falling back on the system's editor, as openConfigFile does, beats
  // throwing at the click.
  if (openNewFileTemplateInTab) await openNewFileTemplateInTab(path);
  else await openPath(path);
  return { path, created, editable: true };
}

/**
 * Loads user configuration (once). Returns a promise that resolves to config.
 * Safe to call multiple times — subsequent calls return the same promise.
 */
export function loadConfig() {
  ready ??= (async () => {
    // Never reject. app.js awaits this before building the first tab, so a
    // configuration that cannot be read used to take the whole application
    // down with it -- an empty window and nothing in the interface to say why.
    // Defaults are a working application; a warning is enough.
    try {
      if (isTauri) {
        await loadConfigTauri();
      } else {
        await loadConfigWeb();
      }
    } catch (err) {
      console.error("Configuration could not be loaded; using defaults.", err);
    }
    return config;
  })();
  return ready;
}

/** Returns the ready promise, triggering loadConfig() if not yet started. */
export const configReady = () => ready ?? loadConfig();

/**
 * What went wrong while reading config.json, if anything.
 *
 * Read once the interface exists -- see app.js -- because a toast raised while
 * the configuration loads has nowhere to appear.
 */
export const takeConfigProblem = () => {
  const problem = configProblem;
  configProblem = null;
  return problem;
};

/** Returns the active directive map (built-in + any user overrides). */
export const getLabelledDirectives = () => directives;

/** Returns the newFileTemplate string (empty string if none was loaded). */
export const getNewFileTemplate = () => newFileTemplate;

/** Returns the custom CSS string (empty string if none was loaded). */
export const getCustomCss = () => customCss;

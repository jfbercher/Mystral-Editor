/**
 * Export menu backend — Tauri only.
 *
 * Runs `myst build` for the current file (tex / pdf / docx), saves the rendered
 * preview as a self-contained HTML document, and drives the two project-level
 * commands (`myst build`, `myst start`).
 *
 * Everything goes through a LOGIN shell (`sh -lc`). A GUI application launched
 * from the Finder does not inherit the PATH of an interactive shell, so a plain
 * `myst` -- typically installed by npm, nvm or conda -- would not be found. The
 * login shell reads the user's profile and resolves it the same way a terminal
 * does. `config.export.mystPath` overrides the command when needed.
 */

import { config, saveConfigValue } from "../../config.js";
import { showToast } from "../utils_ui.js";
import { workingDirectory, currentFileDir, fileName, parentDir, isWindows, readTextRelative } from "./fs.js";
import { documentFrontmatter, projectFrontmatter, effectiveFrontmatter } from "../../markdown/frontmatterUtils.js";
import { dump as yamlDump } from "js-yaml";
import { cellCache, cellKey } from "../../markdown/pyodideRunner.js";
import { includeCache } from "../../markdown/markdownInclude.js";
import { expandIncludes, findIncludeBlocks } from "../../markdown/includeExpansion.js";
import { findProofLabels } from "../../markdown/scanProofLabels.js";
import { scanAdmonitions } from "./scanAdmonitions.js";
import { framedBlocks, pairAdmonitions, rewriteAdmonitions } from "./texAdmonitions.js";
import { repairProofLabels } from "./texProofLabels.js";
import { separateEnvironments, restoreShortCaptions, stripQuizListings, stripSlideBreaks } from "./texTidy.js";
import { readRule } from "../shortCaption.js";
import { LOGIN_SHELL, WINDOWS_SHELL, windowsScript, shq, q, runShell as runShellWithEnv } from "./shell.js";
import { rewriteFloats } from "./texFloats.js";
import { rewriteGrids } from "./texGrids.js";
import { addHighlightPreamble } from "./texHighlight.js";
import { writePyodideOutputs, refreshPyodideOutputs } from "./pyodideExport.js";
import { slidesToBeamerSource, beamerFromTex, beamerStandalone, beamerPreamble } from "../../markdown/slideBeamer.js";
import { thematicBreaksIn, resolveSlideSettings } from "../../markdown/slideCut.js";
import { BACK_SHARE, TOP_SHARE, CORNER_W, CORNER_H, PANO_GAP, PANO_MAX_COLS, PANO_MIN_SCALE, PANO_MAX_SCALE } from "../../markdown/slidesView.js";
// The two mystmd plugins, embedded in the bundle as text rather than shipped
// as files: `?raw` means they travel with the application, always of the same
// version as the editor that writes them, and there is no resource path to
// resolve differently on each platform.
import exerciseAdmonitionSource from "../../../extras/myst-plugins/exercise-admonition.mjs?raw";
import pyodideOutputsSource from "../../../extras/myst-plugins/pyodide-outputs.mjs?raw";
import floatListsSource from "../../../extras/myst-plugins/float-lists.mjs?raw";
import quizSource from "../../../extras/myst-plugins/quiz.mjs?raw";
import cardsGridsSource from "../../../extras/myst-plugins/cards-grids.mjs?raw";
import marksSource from "../../../extras/myst-plugins/marks.mjs?raw";
import textSizesSource from "../../../extras/myst-plugins/text-sizes.mjs?raw";
import siteStyleSource from "../../../extras/myst-plugins/mystral-site.css?raw";

/**
 * Environment handed to every myst command.
 *
 * `MYSTMD_ALLOW_NODEENV` is read by the pip build of mystmd (mystmd_py's
 * nodeenv.py) and is in none of its documentation. Left alone, a mystmd that
 * finds no node asks `Install Node.js in ...? (y/N)` on stdin -- a prompt with
 * no one in front of it here. Anything that is not yes turns that question
 * into an immediate, explicit refusal with a message of its own, which is what
 * we want: the node it would install is a 20.0.0, below what its own site
 * server works under. Harmless everywhere else, since no other build reads it.
 */
const MYST_ENV = { MYSTMD_ALLOW_NODEENV: "no" };

/**
 * What tells `cards-grids.mjs` that this build is a static one.
 *
 * A mystmd transform is told nothing about the format being built, and a
 * plugin cannot teach the LaTeX writer a node type, so the one plugin that
 * has to behave differently for a `.pdf` than for the site is told through
 * the environment. Carried by the export commands below and by nothing else:
 * `myst start` runs without it, so the site keeps its cards and its grids.
 */
const STATIC_ENV = { MYSTRAL_STATIC: "1" };

/**
 * Every myst command carries `MYST_ENV`; `shell.js` knows nothing of myst, so
 * the environment is bound here, once, rather than at each of the call sites.
 */
const runShell = (line, cwd) => runShellWithEnv(line, cwd, MYST_ENV);

/**
 * `sh` does not exist on Windows outside a Git installation, so the two
 * platforms need different shells, different quoting and different ways of
 * finding the command -- but not a different search: Windows gives a desktop
 * application the user's PATH, read from the registry, so `myst` is simply
 * there. The whole PATH problem below is a Unix one. `isWindows` comes from
 * fs.js, where the path helpers need the same answer.
 */

const EXPORT_DIR = "_build/exports";

/** Found by probing, for this session, when config.json names no path. */
let probedMystPath = null;

/**
 * What the user has actually told us, or nothing.
 *
 * `export.mystPath` defaults to the bare name `"myst"`, so its mere presence
 * says nothing: taking it for a setting is what kept the search below from
 * ever running. Only a value that differs from the default counts as a choice.
 */
const configuredMyst = () => {
  const value = String(config.export?.mystPath ?? "").trim();
  return value && value !== "myst" ? value : null;
};

const mystCmd = () => configuredMyst() || probedMystPath || "myst";

/** Found by probing, for this session, when config.json names no interpreter. */
let probedNodePath = null;

/** The interpreter the user has chosen, or nothing. Empty by default. */
const configuredNode = () => {
  const value = String(config.export?.nodePath ?? "").trim();
  return value || null;
};

const nodeCmd = () => configuredNode() || probedNodePath || null;

/** Found by probing, for this session, when config.json names no LaTeX. */
let probedLatexPath = null;

/** The LaTeX driver the user has chosen, or nothing. Empty by default. */
const configuredLatex = () => {
  const value = String(config.export?.latexPath ?? "").trim();
  return value || null;
};

const latexCmd = () => configuredLatex() || probedLatexPath || null;

/**
 * The command as the shell should receive it.
 *
 * An absolute path is quoted -- a home directory can hold a space -- while
 * anything else is passed through: `export.mystPath` is allowed to be a command
 * line rather than a path, `npx myst` for instance, and quoting would turn that
 * into the name of a file that does not exist.
 */
const mystInvocation = (cmd = mystCmd()) => (/^[/~]/.test(cmd) || (isWindows && /^[A-Za-z]:[\\/]/.test(cmd)) ? q(cmd) : cmd);

/**
 * Put the directory myst lives in at the head of the PATH.
 *
 * Knowing where myst is is not enough to run it: `myst` is a node script whose
 * shebang is `#!/usr/bin/env node`, so the PATH chooses the interpreter, and
 * the login shell's PATH is not the user's. A Homebrew myst found at
 * /opt/homebrew/bin/myst was running under the /usr/local/bin/node that
 * `sh -lc` sees -- node 20 against the node 26 installed beside it -- and died
 * inside mystmd with `The "path" argument must be of type string. Received
 * undefined`, far enough from the cause to look like anything but a version
 * mismatch. A command manager's node sits next to the command it installed, so
 * putting that directory first picks the interpreter the user's own shell
 * would have picked.
 *
 * That guess holds when a package manager installs node beside the command --
 * Homebrew does -- and not at all otherwise: a pip or pipx mystmd lands in
 * ~/.local/bin, where there is no node, and a node installed from nodejs.org
 * or by nvm lives somewhere else entirely. So an interpreter found by probing
 * or named in config.json goes first, and the directory of myst itself stays
 * as the fallback it always was.
 *
 * POSIX only: Windows hands a desktop application the user's real PATH, so
 * there is nothing to repair there and the quoting is better left alone.
 */
const pathPrefix = (cmd) => {
  if (isWindows) return "";
  const node = nodeCmd();
  const dirs = [];
  // The interpreter first when one is known: it was chosen, where the
  // directory below is only a good guess.
  if (node && /^[/~]/.test(node)) dirs.push(parentDir(node));
  if (/^[/~]/.test(cmd)) dirs.push(parentDir(cmd));
  const list = [...new Set(dirs.filter(Boolean))];
  return list.length ? `export PATH=${list.map(shq).join(":")}:"$PATH" && ` : "";
};

/**
 * Where `myst` usually sits when the PATH does not say.
 *
 * A desktop application launched from the Finder does not inherit a terminal's
 * environment, and `sh -lc` reads `/etc/profile` and `~/.profile` -- never
 * `~/.zprofile` or `~/.zshrc`, where a macOS user's PATH additions live. So
 * `myst` is on the PATH in development, launched from a terminal, and gone in
 * a bundled build. These are tested with `[ -x ]`, which costs nothing;
 * `export.mystSearchPaths` in config.json adds to the list.
 */
const MYST_CANDIDATES = [
  "/opt/homebrew/bin/myst",
  "/usr/local/bin/myst",
  "/usr/bin/myst",
  "/snap/bin/myst",
  "$HOME/.local/bin/myst",
  "$HOME/.npm-global/bin/myst",
  "$HOME/.volta/bin/myst",
  "$HOME/.bun/bin/myst",
  "$HOME/.nvm/versions/node/*/bin/myst",
];

/**
 * A command the shell could not find at all, as opposed to one that failed.
 *
 * The exit codes are what to go by: 127 for a POSIX shell, 9009 for `cmd.exe`.
 * Its message is translated, so matching on the text would work in English and
 * nowhere else.
 */
const SHELL_NOT_FOUND = /\b(?:command not found|not found|no such file or directory|is not recognized as an internal or external command)\b/i;

const notFound = (res) => {
  if (res?.code === 127 || res?.code === 9009) return true;
  // The text is only a fallback, and it has to be a narrow one: a shell that
  // cannot find a command says so in a single short line, whereas myst's own
  // output runs to hundreds and contains messages such as "Cross reference
  // target was not found" -- which is how a build that worked came to be
  // reported as a missing myst.
  const err = String(res?.stderr ?? "").trim();
  if (!err || err.length >= 200 || err.includes("\n")) return false;
  // A line myst marked as its own is myst's, whatever it says.
  if (/[⚠⛔📖📚🍡🌎]/u.test(err)) return false;
  return SHELL_NOT_FOUND.test(err);
};

/**
 * Look for myst, cheapest first.
 *
 * The absolute paths are a single shell loop and answer instantly. Only if
 * none matches do we pay for an interactive login shell, which is slow but
 * reads `~/.zshrc` and therefore finds an nvm or a volta installation that
 * nothing else would.
 */
async function probeMyst() {
  // Nothing to look for: Windows hands the application the user's PATH.
  if (isWindows) return null;

  const list = [...MYST_CANDIDATES, ...(config.export?.mystSearchPaths ?? [])].join(" ");
  const quick = await runShell(`for p in ${list}; do [ -x "$p" ] && printf '%s\n' "$p" && exit 0; done; exit 1`);
  const found = quick.code === 0 && quick.stdout.trim().split("\n")[0];
  if (found) return found;

  const deep = await runShell(
    `for s in zsh bash; do command -v $s >/dev/null 2>&1 || continue; ` +
      `p=$("$s" -ilc 'command -v myst' 2>/dev/null | tail -n 1); ` +
      `[ -x "$p" ] && printf '%s\n' "$p" && exit 0; done; exit 1`,
  );
  return (deep.code === 0 && deep.stdout.trim().split("\n")[0]) || null;
}

/**
 * Where a node that myst can run under may sit.
 *
 * mystmd's own message -- `Node.js (node) is required to run MyST, but could
 * not be found` -- is about the PATH of the shell it was started in, not about
 * the machine: the user's terminal usually has one. The node mystmd installs
 * for itself is in the list even though it needs no help finding it, because
 * being able to name it is what tells a machine that has nothing else apart
 * from one that has a real node somewhere. `export.nodeSearchPaths` in
 * config.json adds to the list.
 */
const NODE_CANDIDATES = [
  "/opt/homebrew/bin/node",
  "/usr/local/bin/node",
  "/usr/bin/node",
  "/snap/bin/node",
  "$HOME/.local/bin/node",
  "$HOME/.npm-global/bin/node",
  "$HOME/.volta/bin/node",
  "$HOME/.bun/bin/node",
  "$HOME/.nvm/versions/node/*/bin/node",
  "$HOME/.asdf/shims/node",
  // mystmd's own, last and least: it is the one that comes out too old.
  "$HOME/.local/share/myst/*/bin/node",
  "$HOME/.local/share/myst/*/node",
];

/**
 * The oldest node mystmd actually works under.
 *
 * Its own check asks for 18 and its documentation for 22, and the truth is
 * nearer the documentation: a 20.11 runs `myst build` well enough to look
 * healthy and dies in the theme server with `The "path" argument must be of
 * type string. Received undefined`, which names neither node nor a version.
 * When nothing on the machine reaches this, saying so is worth more than
 * silently picking the least bad.
 */
const MIN_NODE_MAJOR = 22;

/**
 * mystmd refusing to install a node for itself -- because we refused for it.
 *
 * Its own wording, `the user denied the request`, is accurate about the
 * mechanism and misleading about the facts: nobody was asked anything. Said
 * plainly, this is the one message a new installation most needs to read.
 */
const nodeDenied = (res) =>
  /attempt to install Node\.js (?:was unsuccessful|failed because the user denied)/i.test(`${res?.stdout ?? ""}\n${res?.stderr ?? ""}`);

/** myst saying it has no interpreter, as opposed to failing at its work. */
const nodeMissing = (res) => /Node\.js \(node\) is required to run MyST/i.test(`${res?.stdout ?? ""}\n${res?.stderr ?? ""}`);

/**
 * Look for the newest node, not the first one.
 *
 * Taking the first match is what the myst probe does, and it is right there:
 * any myst will do. Any node will not. A machine commonly carries several --
 * a distribution one, an installer one, one per version manager -- and the
 * oldest is often the one a login shell reaches first; the editor has already
 * run a myst under a node 20 that was six years newer on the same disk, and
 * the failure that followed named neither node nor a version. Asking each
 * candidate for its own version costs a handful of processes and removes the
 * guesswork.
 */
async function probeNode() {
  if (isWindows) return null;

  const list = [...NODE_CANDIDATES, ...(config.export?.nodeSearchPaths ?? [])].join(" ");
  const pick = await runShell(
    `best=; bestv=0; ` +
      `for p in ${list}; do ` +
      `[ -x "$p" ] || continue; ` +
      `v=$("$p" -v 2>/dev/null) || continue; ` +
      `v=\${v#v}; v=\${v%%.*}; ` +
      `case "$v" in ""|*[!0-9]*) continue;; esac; ` +
      `if [ "$v" -gt "$bestv" ]; then bestv=$v; best=$p; fi; ` +
      `done; ` +
      `[ -n "$best" ] && printf '%s %s\n' "$bestv" "$best" || exit 1`,
  );
  const best = pick.code === 0 && pick.stdout.trim().split("\n")[0];
  if (best) {
    const [major, ...rest] = best.split(" ");
    return { path: rest.join(" "), major: Number(major) };
  }

  // Nothing where nodes usually are: let the user's own interactive shell
  // answer, which is what nvm and asdf need -- their node exists only as a
  // function or a shim set up by ~/.bashrc or ~/.zshrc.
  const deep = await runShell(
    `for s in zsh bash; do command -v $s >/dev/null 2>&1 || continue; ` +
      `p=$("$s" -ilc 'command -v node' 2>/dev/null | tail -n 1); ` +
      `[ -x "$p" ] || continue; ` +
      `v=$("$p" -v 2>/dev/null); v=\${v#v}; v=\${v%%.*}; ` +
      `case "$v" in ""|*[!0-9]*) continue;; esac; ` +
      `printf '%s %s\n' "$v" "$p" && exit 0; done; exit 1`,
  );
  const line = deep.code === 0 && deep.stdout.trim().split("\n")[0];
  if (!line) return null;
  const [major, ...rest] = line.split(" ");
  return { path: rest.join(" "), major: Number(major) };
}

/** Set once the search has been made, so that a fruitless one is not repeated. */
let nodeProbed = false;

/**
 * Settle on an interpreter, once per session, before myst is ever run.
 *
 * Reacting to `Node.js (node) is required to run MyST` is not enough, because
 * the worst case never produces that message: on a machine with no node at
 * all, mystmd offers to install one for itself and installs a 20.0.0 -- below
 * what it needs. From then on it has an interpreter, says nothing, and fails
 * deep inside the theme server. Looking first is what makes that case visible,
 * and it costs one shell loop.
 *
 * An interpreter is adopted only if it is new enough to be an improvement.
 * Where the newest node on the machine is too old, saying so plainly is the
 * only useful thing left to do: putting it at the head of the PATH could
 * displace something better that myst was finding on its own.
 *
 * Returns true when a usable interpreter was newly adopted, so that a caller
 * that has just failed knows a retry is worth the wait.
 */
async function ensureNode() {
  if (isWindows || configuredNode() || probedNodePath || nodeProbed) return false;
  nodeProbed = true;

  const found = await probeNode();
  if (!found) return false;

  if (found.major < MIN_NODE_MAJOR) {
    showToast(
      `The newest Node.js found is ${found.major} (${found.path}); mystmd needs ${MIN_NODE_MAJOR} or later. ` +
        `Exports may fail with an error that says nothing about Node. Install a current Node.js, or set ` +
        `export.nodePath in config.json.`,
      "warning",
      0,
    );
    return false;
  }

  probedNodePath = found.path;
  const written = await saveConfigValue("export.nodePath", found.path);
  showToast(
    written
      ? `Running myst under Node ${found.major} (${found.path}), recorded in config.json.`
      : `Running myst under Node ${found.major} (${found.path}) for this session.`,
    "success",
    8000,
  );
  return true;
}

/**
 * Is the interpreter we settled on still there?
 *
 * Only an absolute path can be tested: a `~` would have to be expanded, and a
 * value the user wrote by hand deserves the benefit of the doubt rather than a
 * test that quoting makes fail.
 */
async function nodeUsable() {
  const node = nodeCmd();
  if (isWindows || !node || !node.startsWith("/")) return true;
  return (await runShell(`[ -x ${shq(node)} ]`)).code === 0;
}

/**
 * Forget the recorded interpreter and look again.
 *
 * What is written in config.json is a path, not a version, so an upgrade in
 * place -- Homebrew, apt -- changes nothing and needs nothing: the path still
 * points at the newer node. A version manager is the other case: nvm and asdf
 * keep each version in a directory of its own, so an upgrade leaves the
 * recorded path pointing at an older node, or at nothing once the old version
 * is removed. Without this, the recorded value would then be both wrong and
 * unreachable -- `configuredNode()` answers, so no search is made, and the
 * editor would tell the user to set a setting that is already set.
 */
async function refreshNode() {
  const stale = nodeCmd();
  if (stale) await saveConfigValue("export.nodePath", "");
  probedNodePath = null;
  nodeProbed = false;

  const found = await ensureNode();
  if (!found && stale) {
    showToast(
      `The Node.js recorded in config.json (${stale}) is no longer there, and no replacement was found. ` +
        `Install Node ${MIN_NODE_MAJOR} or later, or set export.nodePath yourself.`,
      "error",
      0,
    );
  }
  return found;
}
/**
 * Where a TeX distribution puts its binaries.
 *
 * The same blind spot as myst and node, and the one that took longest to name
 * because the symptom lies: a desktop application does not inherit a
 * terminal's PATH, so `latexmk` is there in development and gone in a bundled
 * build. What made it hard to read is that the editor then found a `.log` left
 * by an earlier run and reported whatever error that stale file held.
 *
 * Directories rather than paths, because the command named in
 * `export.pdfCommand` is configurable -- latexmk by default, but a user may
 * well put `tectonic` or a wrapper of their own there -- and because finding
 * it is only half of it: latexmk runs `xelatex` and `kpsewhich` through the
 * PATH in turn, and they live in the directory it came from.
 * `export.latexSearchPaths` in config.json adds to the list.
 */
const LATEX_DIRS = [
  // macOS: MacTeX's own symlink farm, then MacPorts, then Homebrew.
  "/Library/TeX/texbin",
  "/opt/local/bin",
  "/opt/homebrew/bin",
  "/usr/local/bin",
  // A TeX Live installed by its own installer, on either system.
  "/usr/local/texlive/*/bin/*",
  "$HOME/texlive/*/bin/*",
  // Distribution packages.
  "/usr/bin",
  "$HOME/.local/bin",
  "$HOME/bin",
];

/** The program `export.pdfCommand` actually runs, as opposed to its arguments. */
const latexProgram = () => (config.export?.pdfCommand ?? "").trim().split(/\s+/)[0] || "latexmk";

/**
 * Look for the LaTeX driver, first match wins.
 *
 * Unlike node, where the newest is the one that works, any complete TeX
 * distribution will do: the order of the list is the preference, and the first
 * one that answers is taken. The interactive shell at the end is there for the
 * same reason as in the two other probes -- a TeX Live installed per user adds
 * its directory in `~/.zshrc`, which `sh -lc` never reads.
 */
async function probeLatex() {
  const program = latexProgram();
  // Only a plain command name can be looked for; `export.pdfCommand` is
  // allowed to start with an absolute path, and that one needs no help.
  if (/[/\\]/.test(program)) return null;

  // Windows hands a desktop application the user's real PATH, so there is
  // nothing to repair there and nothing to search: `where` answers the only
  // question worth asking, which is whether the command exists at all. Asking
  // it is what lets a missing TeX distribution be named as such -- an unknown
  // command inside a batch file comes back as plain exit 1, in the machine's
  // own language, and no exit code tells it apart from a LaTeX run that failed.
  if (isWindows) {
    const where = await runShell(`where ${program}`);
    return (where.code === 0 && where.stdout.trim().split(/\r?\n/)[0]) || null;
  }

  const dirs = [...LATEX_DIRS, ...(config.export?.latexSearchPaths ?? [])].join(" ");
  const quick = await runShell(`for d in ${dirs}; do [ -x "$d/${program}" ] && printf '%s\n' "$d/${program}" && exit 0; done; exit 1`);
  const found = quick.code === 0 && quick.stdout.trim().split("\n")[0];
  if (found) return found;

  const deep = await runShell(
    `for s in zsh bash; do command -v $s >/dev/null 2>&1 || continue; ` +
      `p=$("$s" -ilc 'command -v ${program}' 2>/dev/null | tail -n 1); ` +
      `[ -x "$p" ] && printf '%s\n' "$p" && exit 0; done; exit 1`,
  );
  return (deep.code === 0 && deep.stdout.trim().split("\n")[0]) || null;
}

/** Set once the search has been made, so that a fruitless one is not repeated. */
let latexProbed = false;

/** Set when that search came up empty: the chain is not on this machine. */
let latexMissing = false;

/**
 * Settle on a LaTeX driver, once per session, before the chain is ever run.
 *
 * Looking first rather than reacting to a failure, because the failure is not
 * legible: latexmk missing and latexmk stopping on a missing package both end
 * as a non-zero exit with no PDF beside the `.tex`, and the `.log` that would
 * tell them apart is exactly the file that is not written when the command
 * never ran.
 *
 * A path recorded in config.json that no longer resolves is dropped rather
 * than kept: a TeX Live is upgraded by installing the next year beside it and
 * removing the old one, so a recorded `/usr/local/texlive/2024/bin/...` is
 * precisely what an upgrade leaves behind.
 */
async function ensureLatex() {
  const configured = configuredLatex();
  if (configured) {
    // A `~` or a command line rather than a path is the user's business.
    if (isWindows || !configured.startsWith("/")) return false;
    if ((await runShell(`[ -x ${shq(configured)} ]`)).code === 0) return false;
    showToast(`The LaTeX driver recorded in config.json (${configured}) is no longer there; looking for another.`, "warning", 6000);
    await saveConfigValue("export.latexPath", "");
    probedLatexPath = null;
    latexProbed = false;
  }
  if (probedLatexPath || latexProbed) return false;
  latexProbed = true;

  const found = await probeLatex();
  if (!found) {
    // Remembered, so that `compileTex` can say the chain is missing instead of
    // reporting whatever the shell said in whatever language it said it in.
    latexMissing = true;
    return false;
  }

  probedLatexPath = found;
  const written = await saveConfigValue("export.latexPath", found);
  console.debug(`[export] latex found at ${found}${written ? ", recorded in config.json" : ""}`);
  return true;
}

/**
 * Put the TeX distribution's directory at the head of the PATH.
 *
 * Naming latexmk by its absolute path is not enough: it is a Perl script that
 * runs `xelatex`, `biber` and `kpsewhich` by name, and those are its
 * neighbours. Prefixing instead of substituting also leaves
 * `export.pdfCommand` readable -- it still says `latexmk`, which is what the
 * user wrote there.
 */
const latexPrefix = () => {
  if (isWindows) return "";
  const cmd = latexCmd();
  if (!cmd || !/^[/~]/.test(cmd)) return "";
  const dir = parentDir(cmd);
  return dir ? `export PATH=${shq(dir)}:"$PATH" && ` : "";
};

const sitePort = () => config.export?.sitePort ?? 3000;

/**
 * The port myst's *content* server uses, which is not the one the site is read
 * on: `myst start` runs two servers, the application on `--port` and the
 * content on `--server-port`, 3100 by default. It is named explicitly so that
 * stopping the site knows which ports to free -- left to drift, it moved to
 * 3101, 3102 and so on, each run leaking one more.
 */
const siteContentPort = () => config.export?.siteContentPort ?? sitePort() + 100;

const baseName = (p) => fileName(p);

/**
 * Reproduce the name myst gives an export: lowercase, accents stripped, every
 * run of non-alphanumerics collapsed into a single dash.
 */
const slugify = (s) =>
  String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const dirName = (p) => parentDir(p);
const stemOf = (p) => baseName(p).replace(/\.[^.]+$/, "");

/**
 * Directory the myst commands run in: the folder of the current file, falling
 * back to the working folder. myst resolves myst.yml from there.
 */
export function projectDir(tab) {
  const p = tab?.currentFileHandle;
  if (typeof p === "string" && p.includes("/")) return dirName(p);
  const wd = currentFileDir.value || workingDirectory.value;
  return typeof wd === "string" ? wd : null;
}

/** True when the project directory holds a myst.yml. */
export async function hasMystYml(tab) {
  const dir = projectDir(tab);
  if (!dir) return false;
  try {
    const { exists } = await import("@tauri-apps/plugin-fs");
    return await exists(`${dir}/myst.yml`);
  } catch {
    return false;
  }
}

/**
 * Run a myst command line in `cwd`, returning { code, stdout, stderr }.
 *
 * The directory is changed inside the command rather than only through the
 * spawn option: a login shell sources the user's profile, which may move the
 * working directory, and myst then treats the home folder as the project root
 * and walks all of it -- failing on TCC-protected paths such as
 * ~/Library/Accounts. The explicit `cd` runs after the profile and wins.
 */
async function runMyst(argline, cwd, env = {}) {
  // The directory is changed inside the line on POSIX only, where a login
  // shell's profile can move it after the fact. `cmd /d` cannot be moved, so
  // there the `cwd` option is enough -- and it spares the line two quoted
  // paths, which is worth having where quoting is as brittle as it is.
  // `< /dev/null` backs up MYST_ENV above, for a mystmd too old to read it:
  // that install prompt waits on a pipe nothing ever closes, so without one of
  // the two an export hangs for ever instead of failing. The environment
  // variable is much the better of the two -- it ends in a sentence saying
  // what happened, where EOF ends in a Python traceback -- but it costs
  // nothing to keep both.
  const run = (cmd) => {
    const call = `${pathPrefix(cmd)}${mystInvocation(cmd)} ${argline}`;
    return runShellWithEnv(isWindows ? call : `cd ${shq(cwd)} && ${call} < /dev/null`, cwd, { ...MYST_ENV, ...env });
  };

  // Before the first command: myst asked for an interpreter it may well find
  // on its own, and finding it too late is the whole trouble.
  await ensureNode();

  const res = await run(mystCmd());

  // Still without one -- the search came up empty where an interactive shell
  // would have answered, or config.json names a node that has since moved.
  if (nodeMissing(res) || nodeDenied(res)) return (await refreshNode()) ? run(mystCmd()) : res;

  // Only a command that was never found is worth looking for; a myst that ran
  // and failed has nothing to do with where it lives.
  if (!notFound(res) || probedMystPath || configuredMyst()) return res;

  const found = await probeMyst();
  if (!found) return res;

  probedMystPath = found;
  const written = await saveConfigValue("export.mystPath", found);
  showToast(
    written
      ? `myst was not on the PATH; found at ${found} and recorded in config.json.`
      : `myst was not on the PATH; using ${found} for this session.`,
    "success",
    8000,
  );
  const retried = await run(found);
  return nodeMissing(retried) && (await ensureNode()) ? run(found) : retried;
}

/** A line myst marks as a warning rather than an error. */
const isWarningLine = (line) => /^\s*(?:⚠|WARN|warning)/iu.test(line);

/**
 * A warning the editor caused and already knows about.
 *
 * `:description:` is ours: it says what a cell is, in the cell's own toolbar,
 * and mystmd is meant not to know it -- that is the whole point, since an
 * option it knows becomes a caption, a figure and a number. It says so once
 * per cell, which on a course with thirty cells would bury the warnings that
 * matter under thirty that do not.
 *
 * Dropped here rather than silenced in `myst.yml`: `error_rules` would turn
 * off `directive-options-correct` for the whole project, and a mistyped
 * `:lineos:` would then pass unmentioned everywhere. This drops one sentence
 * about one option.
 */
const isOurOwnWarning = (line) => /unexpected option "description" provided/.test(line);

/**
 * What myst actually has to say, warnings last.
 *
 * Taking the last three lines put the warnings in front of the error that
 * ended the run, which is the wrong way round: `myst build` prints its
 * warnings as it goes and its reason for stopping at the end. The lines that
 * are not warnings are therefore the ones worth showing, and the warnings are
 * only counted.
 */
function summarise(res) {
  const lines = String(res?.stderr || res?.stdout || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const warnings = lines.filter((l) => isWarningLine(l) && !isOurOwnWarning(l));
  const errors = lines.filter((l) => !isWarningLine(l) && !isOurOwnWarning(l));
  return {
    warnings: warnings.length,
    onlyWarnings: lines.length > 0 && errors.length === 0,
    detail: (errors.length ? errors : warnings).slice(-2).join(" "),
  };
}

/**
 * A `myst.yml` that is not valid YAML, which stops myst before it starts.
 *
 * It deserves its own message because nothing else in the output is about the
 * document: mystmd throws from `loadConfigYaml`, so what reaches us is a Node
 * stack trace with the real sentence buried three lines above it. Without
 * this, the toast showed the tail of a stack and the only way to learn that a
 * sequence entry was indented wrongly was to open the console -- which a
 * packaged build does not have.
 *
 * The parser's own sentence is kept as it stands ("bad indentation of a
 * sequence entry (20:5)"): it is js-yaml's, it is precise, and rewording it
 * would only make it harder to search for.
 */
/**
 * A template mystmd does not know.
 *
 * Asked for a template that is not in the registry, `myst build` stops at the
 * registry and says
 *
 *   Error: Problem with template link
 *   "https://api.mystmd.org/templates/tex/myst/elsarticle_myst": 404 Not Found
 *
 * and then -- this is the part that matters here -- exits 0. Nothing is
 * written, so the export ended on "myst reported success but no .tex file was
 * found", which is both wrong and unhelpful: it sends the reader to the output
 * folder to look for a file that was never going to be written, and says
 * nothing about the one thing to correct.
 *
 * The name is read from the link rather than from the frontmatter because the
 * link is what myst actually resolved: the kind in it ("tex", "docx") is the
 * one it looked under, which is worth showing when a PDF is built through a
 * LaTeX export.
 */
const templateError = (res) => {
  const text = `${res?.stdout ?? ""}\n${res?.stderr ?? ""}`;
  const hit = /Problem with template link "([^"]+)":\s*([^\n]+)/.exec(text);
  if (!hit) return null;
  const [, link, reason] = hit;
  // .../templates/<format>/<namespace>/<name>, so the format is three
  // segments from the end and not the one just before the name, which is the
  // namespace ("myst") and says nothing useful.
  const parts = /\/templates\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(link);
  return { link, reason: reason.trim(), kind: parts?.[1], name: parts?.[3] ?? link.split("/").filter(Boolean).pop() };
};

/** What to say about one. */
const templateMessage = (tpl) =>
  `myst does not know the ${tpl.kind ? tpl.kind + " " : ""}template "${tpl.name}" (${tpl.reason}), so it built nothing. ` +
  `List the ones it has with \`myst templates list\` in a terminal, then correct the template: of the export entry ` +
  `in the document's frontmatter.`;

const configError = (res) => {
  const text = `${res?.stdout ?? ""}\n${res?.stderr ?? ""}`;
  // `$` is excluded from the path on purpose: node prints the source line it
  // threw from, `throw Error(\`Unable to read config file ${file} as YAML...\`)`,
  // above the error itself, and a search that matches it captures the template
  // placeholder instead of the file.
  const hit = /Unable to read config file ([^\n$]+?) as YAML/.exec(text);
  if (!hit) return null;
  const [, file] = hit;
  const at = hit.index;
  // The reason is the first line with content after the thrown sentence; the
  // numbered extract and the stack that follow are for a console, not a toast.
  const reason = text
    .slice(at)
    .split("\n")
    .slice(1)
    .map((l) => l.trim())
    .find((l) => l && !/^at /.test(l) && !/^\d+ \|/.test(l) && !/^\^+$/.test(l) && !/^-+\^/.test(l));
  const [, line] = /\((\d+):\d+\)/.exec(reason ?? "") ?? [];
  return { file: file ? baseName(file) : "myst.yml", reason: reason ?? "", line };
};

/** Report a command that did not end well, keeping the toast up to be read. */
function reportFailure(what, res) {
  console.error(`[export] ${what} exited ${res?.code}:`, res?.stderr || res?.stdout);

  // The one failure that is not about the document: the command itself is
  // nowhere to be found, and the probe did not turn it up either.
  // `notFound()` is written for myst, whose output is long and marked; its
  // textual fallback catches any short line holding "not found", and
  // `! LaTeX Error: File \`tcolorbox.sty\' not found.` is exactly that. Here
  // only the shell's own verdict counts: 127 means the command does not exist.
  if (res?.code === 127 || res?.code === 9009) {
    showToast(
      "myst could not be found. An application launched from the desktop does not inherit a terminal's PATH. " +
        "Run `which myst` in a terminal and put that path in export.mystPath in config.json.",
      "error",
      0,
    );
    return;
  }

  // A template that does not exist: the one error whose remedy is a single
  // word in the frontmatter, and which the generic summary renders as a bare
  // URL and a status code.
  const tpl = templateError(res);
  if (tpl) {
    showToast(templateMessage(tpl), "error", 0);
    return;
  }

  // Not about the document either: the project file cannot be parsed, so
  // nothing was read and nothing will be until it is fixed.
  const bad = configError(res);
  if (bad) {
    showToast(
      // The parser's own sentence is kept as it stands and carries its own
      // position -- "bad indentation of a sequence entry (20:5)" -- so no
      // line number is added to it. `bad.line` is there for a caller that
      // would want to jump to it.
      `${bad.file} is not valid YAML, so myst stopped before reading anything${bad.reason ? `: ${bad.reason}` : "."}`,
      "error",
      0,
    );
    return;
  }

  // No interpreter anywhere, and the editor declined mystmd's offer to fetch
  // one on its own -- deliberately, since what it fetches is a 20.0.0.
  if (nodeDenied(res) || nodeMissing(res)) {
    showToast(
      `No usable Node.js was found on this machine, and mystmd needs ${MIN_NODE_MAJOR} or later to export. ` +
        "Install the current LTS from nodejs.org or with your package manager, then try again. " +
        "If node is installed somewhere unusual, put its path in export.nodePath in config.json.",
      "error",
      0,
    );
    return;
  }

  const { warnings, onlyWarnings, detail } = summarise(res);
  // "Failed" overstates it when myst wrote its output and merely complained on
  // the way: the output exists, and a warning is not a failure. The shell and
  // the exit code are named because in a packaged build there is no console.
  const headline = onlyWarnings ? `${what} reported warnings` : `${what} reported errors`;
  const counted = warnings && !onlyWarnings ? ` (and ${warnings} warning${warnings > 1 ? "s" : ""})` : "";
  const where = res?.scope ? ` [${res.scope}, exit ${res.code}]` : "";
  showToast(`${headline}${counted}${where}${detail ? ": " + detail : ""}`, onlyWarnings ? "warning" : "error", 0);
}

// ---------------------------------------------------------------------------
// Per-file exports
// ---------------------------------------------------------------------------

/**
 * Export the current file through `myst build <file> --<kind>`.
 * @param {"tex"|"pdf"|"docx"} kind
 */
/** The document's text as it currently stands in the editor. */
const editorText = (tab) => (typeof window !== "undefined" && window.myst_editor?.[tab?.editorId]?.text) || "";

/** The frontmatter block of `src`, or null. */
const frontmatterOf = (src) => /^---\r?\n([\s\S]*?)\r?\n---/.exec(src);

/** The format an `exports` entry names, whichever shape it was written in. */
const formatOf = (entry) => (typeof entry === "string" ? entry : entry?.format);

/** The `exports` of a frontmatter, always as a list. */
const exportsOf = (frontmatter) => {
  const entries = frontmatter?.exports;
  if (!entries) return [];
  return Array.isArray(entries) ? entries : [entries];
};

/**
 * True when the DOCUMENT's own frontmatter declares an export of this format.
 *
 * Deliberately narrower than the effective frontmatter: `myst build <file>`
 * reads the page's own block and ignores the project's `exports` for a
 * single-file build, so an entry inherited from myst.yml would let the export
 * start and come out with the default template instead. The project's entry is
 * still put to use -- see projectExportEntry() -- but as something to copy here,
 * not as a substitute.
 */
export function frontmatterDeclares(tab, kind) {
  return exportsOf(documentFrontmatter(editorText(tab))).some((e) => String(formatOf(e) ?? "").trim() === kind);
}

/** The project's `exports` entry for this format, if myst.yml declares one. */
function projectExportEntry(kind) {
  return exportsOf(projectFrontmatter()).find((e) => String(formatOf(e) ?? "").trim() === kind);
}

/**
 * The YAML item to write under `exports:` for this format.
 *
 * The project's entry when there is one, copied whole -- template, article
 * type, chapters and the rest -- so that writing the exports once in myst.yml
 * still pays off: the project file becomes the model the documents are filled
 * from. Otherwise a bare entry, with the template config.json names for this
 * format, if it names one.
 */
function exportItem(kind, templateKind = kind) {
  const fromProject = projectExportEntry(kind);
  if (fromProject && typeof fromProject === "object") {
    return yamlDump([fromProject], { indent: 2, lineWidth: -1 })
      .trimEnd()
      .split("\n")
      .map((l) => "  " + l)
      .join("\n");
  }
  // myst ships no default template, and inventing one here would silently
  // change how every export looks.
  // A tex entry added to produce a PDF takes the PDF's template: the point is
  // to compile the document the user configured, not a plain one.
  const template = (config.export?.templates?.[templateKind] || config.export?.templates?.[kind] || "").trim();
  return `  - format: ${kind}` + (template ? `\n    template: ${template}` : "");
}

/**
 * Add an `exports:` entry for `kind` to the document's frontmatter.
 *
 * Done in the editor rather than on disk, so it shows up as an ordinary edit
 * the user can read and undo. myst ships no default export, so without this
 * entry `myst build --<kind>` finds nothing to produce and quietly does nothing.
 */
function addExportToFrontmatter(tab, kind, templateKind = kind) {
  const src = editorText(tab);
  const item = exportItem(kind, templateKind);
  const front = frontmatterOf(src);

  let next;
  if (!front) {
    next = `---\nexports:\n${item}\n---\n\n${src}`;
  } else if (/^exports\s*:/m.test(front[1])) {
    // Append an item to the existing list, right under its key.
    const body = front[1].replace(/^(exports\s*:[^\n]*\n?)/m, `$1${item}\n`);
    next = src.slice(0, front.index) + `---\n${body}\n---` + src.slice(front.index + front[0].length);
  } else {
    next = src.slice(0, front.index) + `---\n${front[1]}\nexports:\n${item}\n---` + src.slice(front.index + front[0].length);
  }
  tab.setEditorText(next);

  // The cached text that the save path reads is refreshed by the editor's update
  // listener, which is debounced by about a tenth of a second. Exporting right
  // after this edit therefore wrote the previous revision to disk, and myst,
  // finding no export entry in the file it read, fell back to its default
  // template -- the first export came out as plain_latex and the next ones were
  // right. Kept in step here; the listener writes the same value when it fires.
  const store = typeof window !== "undefined" ? window.myst_editor?.[tab?.editorId] : null;
  if (store) store.text = next;
}

/** Make the folder a MyST project, non-interactively and in place. */
/** Where a project keeps the plugins the editor needs, relative to myst.yml. */
const PLUGIN_DIR = "myst-plugins";

/** Where the cell images are written, and what the site must serve. */
const PYODIDE_OUTPUT_DIR = "_build/pyodide";

const PROJECT_PLUGINS = [
  ["exercise-admonition.mjs", exerciseAdmonitionSource],
  ["pyodide-outputs.mjs", pyodideOutputsSource],
  ["float-lists.mjs", floatListsSource],
  ["quiz.mjs", quizSource],
  ["cards-grids.mjs", cardsGridsSource],
  ["marks.mjs", marksSource],
  ["text-sizes.mjs", textSizesSource],
];

/** The site's style sheet, kept in the same folder as the plugins. */
const SITE_STYLE = "mystral-site.css";
const SITE_STYLE_PATH = `${PLUGIN_DIR}/${SITE_STYLE}`;

/**
 * Add to an existing `plugins:` list the plugins of ours it does not name.
 *
 * A project set up by an earlier version of the editor declares the plugins
 * that existed then. The files themselves are rewritten on every build, so a
 * new one lands on disk -- and is never declared, which is exactly how a
 * `{quiz}` would have come out of a build as an unknown directive while its
 * plugin sat in the folder beside it.
 *
 * Inserted after the first entry of the list rather than parsed and rewritten,
 * for the same reason as everything else here: the file is the user's.
 *
 * @returns {{yml: string|null, missing: string[]}}
 */
export function declareMissingPlugins(yml) {
  const missing = PROJECT_PLUGINS
    .map(([name]) => `${PLUGIN_DIR}/${name}`)
    .filter((entry) => !yml.includes(entry));
  if (!missing.length) return { yml: null, missing };

  const lines = yml.split("\n");
  const at = lines.findIndex((l) => new RegExp(`^\\s*-\\s*\\.?/?${PLUGIN_DIR}/`).test(l));
  if (at === -1) return { yml: null, missing };
  const indent = lines[at].match(/^(\s*)/)[1];
  lines.splice(at + 1, 0, ...missing.map((entry) => `${indent}- ${entry}`));
  return { yml: lines.join("\n"), missing };
}

/**
 * Declare our style sheet as the site's, if the site has none.
 *
 * `site.options.style` takes a single file, so a project that already names
 * one cannot be given ours without losing theirs -- the key is then left
 * alone and the caller says what to add. Written by hand into the lines, like
 * the plugins above and for the same reason: the file is the user's, with
 * their comments and their order, and a round trip through a YAML parser
 * would hand it back rearranged and stripped.
 *
 * Returns the new text, or null when there is nothing to do or nothing safe
 * to do.
 */
export function declareSiteStyle(yml, path = SITE_STYLE_PATH) {
  const lines = yml.split("\n");
  const siteAt = lines.findIndex((l) => /^site:\s*$/.test(l));
  if (siteAt === -1) return { yml: null, reason: "no-site" };

  // The end of the `site:` block: the next line that starts in column one.
  let end = lines.length;
  for (let i = siteAt + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const block = lines.slice(siteAt + 1, end);
  if (block.some((l) => /^\s+style:\s*\S/.test(l))) return { yml: null, reason: "has-style" };

  // `myst init --site` writes `options:` as a comment, so a commented one is
  // not one: the key has to be real to be written into.
  const optionsAt = block.findIndex((l) => /^\s+options:\s*$/.test(l));
  if (optionsAt === -1) {
    // At the end of what is there rather than straight under `site:`, so the
    // block still reads in the order its author wrote it. Trailing blank
    // lines belong to no key and are stepped over.
    let last = block.length;
    while (last > 0 && block[last - 1].trim() === "") last -= 1;
    lines.splice(siteAt + 1 + last, 0, "  options:", `    style: ${path}`);
  } else {
    lines.splice(siteAt + 1 + optionsAt + 1, 0, `    style: ${path}`);
  }
  return { yml: lines.join("\n"), reason: "added" };
}

/**
 * The rule that makes mystmd quiet about the keys it does not know.
 *
 * Every key this editor adds -- `python`, `slides`, `language`, `css`,
 * `shortCaptions`, `citation-style` -- is "extra" to mystmd, which says so on
 * every build: *'frontmatter' extra keys ignored: language, python, slides*.
 * They are ours, they are documented, and the message is noise.
 *
 * Measured before being written, on 1.11 and on 1.12. Naming the rule silences
 * it, in either accepted spelling. The `keys:` filter, which reads as if it
 * could silence our keys and keep the rest, **does not discriminate**: mystmd
 * emits one message per page listing every unknown key, so a filter matching
 * one of them drops the whole line -- a `titel:` typed by mistake went
 * unreported too. It is therefore all or nothing, and this chooses all.
 *
 * What makes that acceptable is that the check has not been lost, only moved
 * earlier: the editor validates the frontmatter against a JSON schema that
 * knows mystmd's keys, its aliases and ours, and underlines an unknown one as
 * it is typed -- three steps before a build, and with a message that names it.
 */
export const FRONTMATTER_RULE = "valid-page-frontmatter";

/**
 * Add the rule to `project.error_rules`, creating the list if there is none.
 *
 * Line-wise like its neighbours, for the same reason: the file is the user's,
 * with their comments and their order.
 *
 * Returns the new text, or null when there is nothing to do.
 */
export function declareErrorRule(yml, rule = FRONTMATTER_RULE) {
  if (new RegExp(`(^|\\s)${rule}(\\s|$)`, "m").test(yml)) return { yml: null, reason: "already" };

  const lines = yml.split("\n");
  const projectAt = lines.findIndex((l) => /^project:\s*$/.test(l));
  if (projectAt === -1) return { yml: null, reason: "no-project" };

  // The end of the `project:` block: the next line starting in column one.
  let end = lines.length;
  for (let i = projectAt + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const rulesAt = lines.slice(projectAt + 1, end).findIndex((l) => /^\s+error_rules:\s*$/.test(l));
  if (rulesAt === -1) {
    // At the end of the block rather than at its head, so the file still
    // reads in the order its author wrote it -- `title:` first, as they left
    // it. Trailing blank lines belong to no key and are stepped over.
    let last = end - (projectAt + 1);
    while (last > 0 && lines[projectAt + last].trim() === "") last -= 1;
    lines.splice(projectAt + 1 + last, 0, "  error_rules:", `    - ${rule}`);
  } else {
    lines.splice(projectAt + 1 + rulesAt + 1, 0, `    - ${rule}`);
  }
  return { yml: lines.join("\n"), reason: "added" };
}

/**
 * Give a project the plugins its documents need, and declare them.
 *
 * Without them a build is silently incomplete: the cell outputs are written to
 * the manifest, correctly, and nobody reads it; exercises and solutions
 * disappear the same way. Nothing fails, nothing is said -- the figures are
 * simply absent, which is the hardest kind of defect to attribute. A project
 * created here had never declared them, so every new folder started broken
 * while an older one, whose myst.yml had been written by hand, worked.
 *
 * Written into the project rather than referenced from the application: a
 * myst.yml pointing at an absolute path inside an app bundle builds on one
 * machine and nowhere else, and would break on the next update. A project
 * carrying its own plugins can be opened by anyone, built without the editor,
 * and committed as it stands.
 */
async function ensureProjectPlugins(dir, { declare = true } = {}) {
  const { exists, mkdir, readTextFile, writeTextFile } = await import("@tauri-apps/plugin-fs");
  try {
    // Without `declare` this only keeps the files in step and writes nothing
    // else: it is called before every build, and a project that has never had
    // our plugins is not to be given them behind its author's back.
    if (!declare && !(await exists(`${dir}/${PLUGIN_DIR}`))) return false;
    await mkdir(`${dir}/${PLUGIN_DIR}`, { recursive: true }).catch(() => {});
    for (const [name, source] of [...PROJECT_PLUGINS, [SITE_STYLE, siteStyleSource]]) {
      const file = `${dir}/${PLUGIN_DIR}/${name}`;
      // Rewritten when it differs: the plugin travels with the application, so
      // an update to the editor has to reach the projects it has set up.
      let current = null;
      if (await exists(file)) current = await readTextFile(file).catch(() => null);
      if (current !== source) await writeTextFile(file, source);
    }

    const ymlPath = `${dir}/myst.yml`;
    if (!(await exists(ymlPath))) return false;
    const yml = await readTextFile(ymlPath);

    // Without `declare` nothing is added to myst.yml -- except the site's
    // style sheet, and only in a project that already names our plugins.
    //
    // The reservation behind `declare` is about a project that has never had
    // any of this and should not be given it behind its author's back. One
    // that already declares the plugins has said yes; the style sheet is a
    // file of the same set, which arrived later, and nothing else will ever
    // add it -- every path but a brand-new project calls this without
    // `declare`, so a floated figure simply never floated on the site. It is
    // reported rather than done quietly.
    if (!declare) {
      if (!yml.includes(PLUGIN_DIR)) return false;
      let current = yml;

      // Two things can be late in a project that already said yes: a plugin
      // that did not exist when it was set up, and the stylesheet, which
      // arrived after the plugins did. Both are added in one write.
      const late = declareMissingPlugins(current);
      if (late.yml) current = late.yml;

      let styled = null;
      if (!current.includes(SITE_STYLE_PATH)) {
        styled = declareSiteStyle(current);
        if (styled.yml) current = styled.yml;
      }
      // Late too, and for every project that said yes to the rest: the keys
      // were always ours, only the way to silence mystmd about them is new.
      const quiet = declareErrorRule(current);
      if (quiet.yml) current = quiet.yml;
      if (current === yml) return false;
      await writeTextFile(ymlPath, current);
      if (late.yml) {
        showToast(`${late.missing.join(", ")} added to myst.yml: the directives they provide need it to reach the exports.`, "success", 8000);
      }
      if (styled?.yml) {
        showToast(`${SITE_STYLE_PATH} declared as the site stylesheet: floated figures need it to float on the site.`, "success", 8000);
      }
      if (quiet.yml) {
        showToast(`${FRONTMATTER_RULE} added to myst.yml: mystmd no longer reports this editor's own frontmatter keys as unknown.`, "success", 8000);
      }
      return true;
    }

    const wanted = PROJECT_PLUGINS.map(([name]) => `${PLUGIN_DIR}/${name}`);
    const missing = wanted.filter((entry) => !yml.includes(entry));
    if (!missing.length && yml.includes(PYODIDE_OUTPUT_DIR) && /^\s*jupyter:/m.test(yml)) {
      // Everything else is already declared, but a project set up before the
      // stylesheet existed still has no site style: offer it on its own.
      let current = yml;
      const only = yml.includes(SITE_STYLE_PATH) ? { yml: null } : declareSiteStyle(yml);
      if (only.yml) current = only.yml;
      const quiet = declareErrorRule(current);
      if (quiet.yml) current = quiet.yml;
      if (current === yml) return false;
      await writeTextFile(ymlPath, current);
      if (only.yml) {
        showToast(`${SITE_STYLE_PATH} declared as the site stylesheet: floated figures need it to float on the site.`, "success", 8000);
      }
      if (quiet.yml) {
        showToast(`${FRONTMATTER_RULE} added to myst.yml: mystmd no longer reports this editor's own frontmatter keys as unknown.`, "success", 8000);
      }
      return true;
    }

    // Inserted under `project:` rather than parsed and rewritten: the file is
    // the user's, with their comments and their order, and a round trip
    // through a YAML parser would return it rearranged and stripped.
    const lines = yml.split("\n");
    const at = lines.findIndex((l) => /^project:\s*$/.test(l));
    if (at === -1) {
      console.warn("[export] myst.yml has no `project:` block; the plugins were not declared");
      return false;
    }
    const block = ["  plugins:", ...missing.map((entry) => `    - ${entry}`)];
    // The folder the cell images live in, served by the site under its own
    // name. Without it the site renders them from a path it does not serve,
    // and a reader who starts a kernel has nowhere for the result to land:
    // the image and the receptacle are the same node, and that node is only
    // valid when its URL resolves. See the plugin's `nodesFor`.
    if (!yml.includes(PYODIDE_OUTPUT_DIR)) block.push("  static_files:", `    - ${PYODIDE_OUTPUT_DIR}`);
    // The in-browser kernel, so that a reader can re-run a cell on the site.
    // It costs nothing to anyone who does not: the outputs the editor computed
    // are shown as they are, and the kernel is only loaded on demand. A
    // document still decides for itself by carrying a `kernelspec` or not.
    if (!/^\s*jupyter:/m.test(yml)) block.push("  jupyter:", "    lite: true");
    lines.splice(at + 1, 0, ...block);

    // The site's own stylesheet, which is what makes a floated figure float
    // on the site: the class travels there by itself, the meaning of the word
    // does not.
    const styled = declareSiteStyle(lines.join("\n"));
    const quiet = declareErrorRule(styled.yml ?? lines.join("\n"));
    await writeTextFile(ymlPath, quiet.yml ?? styled.yml ?? lines.join("\n"));
    showToast(`${PLUGIN_DIR}/ added to myst.yml: cell outputs, exercises and lists of figures need it to reach the exports.`, "success", 8000);
    if (styled.reason === "has-style") {
      showToast(
        `myst.yml already names a site stylesheet, so it was left alone. For floated figures on the site, ` +
          `add the contents of ${SITE_STYLE_PATH} to it.`,
        "warning",
        10000,
      );
    }
    return true;
  } catch (err) {
    console.warn("[export] the project plugins could not be installed:", err);
    return false;
  }
}

async function mystInit(dir) {
  showToast("Creating the MyST project (myst init)…", "success", 4000);
  const res = await runMyst("init --site --write-toc", dir);
  if (res.code !== 0) {
    reportFailure("myst init", res);
    return false;
  }
  // `myst init` knows nothing of our plugins, so a project created here would
  // build without them -- silently, which is the whole trouble.
  await ensureProjectPlugins(dir);
  return true;
}

/**
 * Export the current file through `myst build <file> --<kind>`.
 *
 * Two things are required and myst provides neither by default: a project
 * (myst.yml beside the file) and an `exports:` entry for the wanted format in
 * the document's frontmatter. Both are offered as one explicit action rather
 * than created behind the user's back -- writing into someone's folder and
 * document is not something to do silently.
 *
 * @param {"tex"|"pdf"|"docx"} kind
 */
/**
 * Report anything that escapes, rather than let it vanish.
 *
 * These entry points are called from menu handlers and toast callbacks, none of
 * which await their result: an exception there is an unhandled rejection and
 * the user sees nothing happen at all.
 */
const reported =
  (what, fn) =>
  async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      console.error(`[export] ${what} threw:`, err);
      showToast(`${what} failed: ${err?.message ?? err}`, "error", 0);
    }
  };

export const exportCurrentFile = reported("Export", exportCurrentFileImpl);

/**
 * True when a PDF is produced here rather than by mystmd.
 *
 * `myst build --pdf` goes from Markdown to PDF through a `.tex` we never see,
 * so nothing can be rewritten between the two: the styled boxes and the
 * repaired labels would reach the LaTeX export and not the PDF. Building the
 * LaTeX, post-processing it and running the chain ourselves is the only place
 * that hand can be taken.
 */
const pdfViaTex = () => config.export?.pdfViaTex !== false && config.export?.postProcessTex !== false;

async function exportCurrentFileImpl(tab, kind) {
  const path = tab?.currentFileHandle;
  if (typeof path !== "string" || !path) {
    showToast("Save the document first: myst exports a file on disk.", "error", 5000);
    return;
  }

  // myst builds the file on disk, so what is on screen has to be on disk --
  // and the save is also what refreshes the manifest of cell outputs, since a
  // cell's current code is read from its own editor. Without this, exporting
  // right after editing a cell built the previous version of the document and
  // lost that cell's figure, which looked like an export fault and was not.
  // An ordinary save, the one the toolbar button makes. Asked for it not to be
  // interactive at first, and that was the mistake: `clearedToWrite` gives up
  // silently when it is not, so a file the conflict guard was unhappy about
  // was never written and nothing said so -- myst then built the previous
  // version and the newly edited cell lost its figure. A dialog is the right
  // answer here: the export was asked for, and a question beats a surprise.
  if (flushCellEdits(tab)) await new Promise((r) => requestAnimationFrame(r));
  try {
    if ((await tab?.saveCurrentDoc?.()) === false) {
      showToast("The document was not saved, so the export will build the version on disk.", "warning", 8000);
    }
  } catch (err) {
    console.warn("[export] the document could not be saved before exporting:", err);
  }

  await ensureProjectPlugins(dirName(path), { declare: false });

  // What myst is actually asked to build. A styled PDF is a LaTeX export that
  // we then compile, so it is a "tex" entry the document must declare -- the
  // "pdf" one is never used on that route.
  const buildKind = kind === "pdf" && pdfViaTex() ? "tex" : kind;

  const needProject = !(await hasMystYml(tab));
  const needEntry = !frontmatterDeclares(tab, buildKind);
  const fromProject = needEntry && projectExportEntry(buildKind);

  if (needProject || needEntry) {
    const missing = [
      needProject ? "this folder has no myst.yml" : null,
      needEntry
        ? `the document declares no "${buildKind}" export in its frontmatter` +
          (buildKind !== kind ? " (a styled PDF is built from the LaTeX export)" : "") +
          (fromProject ? ", (and actually myst build reads the document's own, not the project's)" : "")
        : null,
    ]
      .filter(Boolean)
      .join(", and ");
    showToast(`Cannot export ${baseName(path)} to ${kind.toUpperCase()} because ${missing}. myst has no default project or export.`, "error", 0, {
      label: needProject && needEntry ? "Set both up and export" : fromProject ? "Copy the project's entry and export" : "Set it up and export",
      onClick: async () => {
        // Nothing awaits this callback, so an exception here would be lost.
        try {
          if (needProject && !(await mystInit(dirName(path)))) return;
          if (needEntry) addExportToFrontmatter(tab, buildKind, kind);
          await runExport(tab, kind);
        } catch (err) {
          console.error("[export] failed:", err);
          showToast(`Export failed: ${err?.message ?? err}`, "error", 0);
        }
      },
    });
    return;
  }

  await runExport(tab, kind);
}

/** Build and open; assumes the project and the frontmatter entry are in place. */
async function runExport(tab, kind) {
  const path = tab.currentFileHandle;
  // Export what is on screen, not the last saved revision.
  await tab.smartSave();

  const dir = dirName(path);
  const file = baseName(path);
  // A styled PDF is a LaTeX export compiled here; see pdfViaTex().
  const buildKind = kind === "pdf" && pdfViaTex() ? "tex" : kind;
  showToast(`Exporting ${file} to ${kind.toUpperCase()}\u2026`, "success", 4000);

  // Before the build, not after: mystmd reads the manifest while it runs, so
  // what the cells produced has to be on disk first.
  try {
    // The whole shadow root, not just `.myst-preview`: in Inline mode the
    // preview element is never filled and the rendered blocks live in the
    // editor's own widgets, so looking only there found no live cell at all.
    // Both modes are under this root.
    const root = (tab?.editorId && document.getElementById(tab.editorId)?.shadowRoot) || null;
    const written = await writePyodideOutputs(tab, dir, root);
    if (written) {
      showToast(
        `${written.cells} cell output${written.cells === 1 ? "" : "s"} handed to myst` +
          `${written.images ? `, ${written.images} figure${written.images === 1 ? "" : "s"}` : ""}.`,
        "success",
        4000,
      );
    }
  } catch (err) {
    // Not fatal: the document exports without its outputs, which is what it
    // did before this existed.
    console.warn("[export] cell outputs could not be written:", err);
    showToast(`The cell outputs could not be written: ${err?.message ?? err}`, "warning", 8000);
  }

  // Noted before the command, to tell what it wrote from what was already
  // there; see `resolveExport`.
  const builtAt = Date.now();
  const res = await runMyst(`build ${q(file)} --${buildKind}`, dir, STATIC_ENV);
  if (res.code !== 0) return reportFailure(`myst build --${buildKind}`, res);

  // Do not guess the name: myst slugifies it, and its exact rules are its own.
  // Try the expected slug, then fall back to the newest file of that type.
  const out = await resolveExport(`${dir}/${EXPORT_DIR}`, OUTPUT_EXTENSIONS[buildKind] ?? [buildKind], slugify(stemOf(path)), builtAt);
  if (!out) {
    // Exit code 0 is not a verdict: mystmd ends on 0 after refusing an unknown
    // template, and probably after other things it decides are not fatal. What
    // it printed is the only account of what happened, so it is read here as
    // carefully as it is on a non-zero exit -- and written to the console in
    // full, since a packaged build has no terminal to go back to.
    console.error("[export] myst exited 0 but wrote nothing:", res?.stderr || res?.stdout);
    const tpl = templateError(res);
    if (tpl) {
      showToast(templateMessage(tpl), "error", 0);
      return;
    }
    const { detail } = summarise(res);
    showToast(
      `myst exited without an error but wrote no ${(OUTPUT_EXTENSIONS[buildKind] ?? [buildKind]).map((e) => "." + e).join(" or ")} file in ${EXPORT_DIR}` +
        (detail ? `. It reported: ${detail}` : "."),
      "error",
      0,
    );
    return;
  }
  // Relative to the document's folder rather than just the file name: a LaTeX
  // export sits in a subfolder of its own, and saying "_build/exports/x.tex"
  // would send the user looking in the wrong place.
  const shown = out.startsWith(`${dir}/`) ? out.slice(dir.length + 1) : baseName(out);
  const post = buildKind === "tex" ? await postProcessTexFile(out, path) : null;

  if (kind === "pdf" && buildKind === "tex") {
    // Not always the file myst named: a split export is compiled from a main
    // trimmed to this document alone. See `postProcessTexFile`.
    const built = await compileTex(post?.compileFrom ?? out, {
      projectDir: dir,
      template: declaredTemplate(tab, "tex") ?? declaredTemplate(tab, "pdf"),
    });
    if (!built) return;
    // Renamed only where the name is not the document's doing: `index`, which
    // myst gives the project's index page, and the `-only` of a trimmed main.
    // Anywhere else myst's name is either the document's own or one the author
    // chose with `output:` in the frontmatter, and neither is ours to replace.
    const slug = slugify(stemOf(path));
    const stem = baseName(built).replace(/\.pdf$/i, "");
    const core = stem.replace(/-only$/, "");
    const wanted = `${core === "index" && slug !== "index" ? slug : core}.pdf`;
    const pdf = await publishPdf(built, `${dir}/${EXPORT_DIR}`, wanted === baseName(built) ? null : wanted);
    const pdfShown = pdf.startsWith(`${dir}/`) ? pdf.slice(dir.length + 1) : baseName(pdf);
    exportedToast(`Exported to ${pdfShown}`, true);
    await openExported(pdf);
    return;
  }

  exportedToast(`Exported to ${shown}`, kind !== "tex");

  // Open the result in whatever the system uses for it. Not for .tex, which is
  // usually an intermediate the user processes further rather than reads.
  if (kind !== "tex") await openExported(out);
}

/**
 * Put the PDF where the other exports are.
 *
 * A LaTeX export is a folder of its own -- the .tex, its images, its class
 * file -- and the PDF is produced in it, among the .aux, .fls and .fdb files
 * nobody wants to go looking through. Every other export lands directly in
 * _build/exports, so that is where this one is expected too.
 *
 * Copied rather than moved: latexmk decides what to redo by comparing its
 * output with the auxiliary files beside it, so taking the PDF away would make
 * every following build start from nothing. A copy that fails is not an error
 * either -- the PDF exists, it is simply one folder further down, and that is
 * what the toast then names.
 *
 * `name` renames the copy, and the caller passes one only where myst's name
 * says nothing about the document: `index`, which myst gives the project's
 * index page -- the first entry of the `toc` -- whatever the file is called,
 * so that asking for a PDF of `lesson-three.md` produced `index.pdf`. Every
 * other page, in the `toc` or not, is already named after itself, and a name
 * the author chose with `output:` in the frontmatter is theirs; neither is
 * ours to replace. The `.tex` keeps myst's name in every case -- it is myst's
 * file, and the rest of the chain finds it by that name.
 *
 * `myst build -o` would have renamed the export at the source and was tried
 * first: it silently drops the template declared in the frontmatter, with no
 * option to put it back, turning an arxiv_nips PDF into a plain_latex one
 * without a word.
 */
async function publishPdf(pdf, exportsDir, name) {
  const dest = `${exportsDir}/${name || baseName(pdf)}`;
  if (dest === pdf) return pdf;

  // Through the filesystem rather than through a shell. `cp` and `copy` differ
  // in their switches, in their quoting and in what they make of a path that
  // mixes separators -- ours do, being joined with "/" on a machine that
  // writes "\\" -- and a copy is one read and one write. Reading the bytes and
  // writing them back cannot be parsed wrongly by anything.
  try {
    const { readFile, writeFile } = await import("@tauri-apps/plugin-fs");
    await writeFile(dest, await readFile(pdf));
    return dest;
  } catch (err) {
    console.warn("[export] the PDF could not be copied to the exports folder:", err);
  }

  // Failing that -- a permission this build does not carry, most likely -- the
  // shell still knows how to copy a file. `/Y` answers the overwrite question
  // nobody is there to answer: without it a second export waits for ever on a
  // prompt whose output we never show. This line is cmd.exe's, which is what
  // the `windows-shell` scope runs; trying it in PowerShell proves nothing,
  // since `copy` is an alias of `Copy-Item` there and has no `/Y` at all.
  const res = await runShell(isWindows ? `copy /Y ${q(pdf)} ${q(dest)}` : `cp -f ${shq(pdf)} ${shq(dest)}`);
  if (res?.code !== 0) {
    console.warn("[export] the shell could not copy it either:", res?.stderr || res?.stdout);
    showToast(`The PDF was produced but could not be copied beside the other exports; it is in ${baseName(dirName(pdf))}.`, "warning", 8000);
    return pdf;
  }
  return dest;
}

/**
 * Rewrite the `.tex` mystmd just produced, in place.
 *
 * What mystmd writes is correct and plain: every admonition is the same grey
 * box with its kind dropped and no `\label`, the proof family's anchors are
 * lowercased while the references that point at them are not, and
 * environments run into one another on a single line. This repairs the three,
 * each in its own module, and refuses as a whole if the source and the `.tex`
 * cannot be matched -- rewriting in the wrong places is worse than not
 * rewriting.
 *
 * The source is read from disk rather than from the editor: that is the file
 * mystmd saw, and the document was saved before the build. Includes are
 * expanded the same way, since an `{include}` is one line in the source and a
 * whole file in the `.tex`.
 */
/**
 * The file holding this document's body, which is not always the file mystmd
 * named.
 *
 * A `.tex` export of a project with several articles is not one file: jtex
 * writes a main file carrying the preamble and `\begin{document}`, and one
 * part per article, pulled in with `\include{<export slug>-<article slug>}`.
 * The main file then holds no `framed` at all, which is exactly what the
 * pairing reported -- "the source has 10 admonition(s) and the .tex has 0" --
 * a correct refusal asked of the wrong file.
 *
 * The part is chosen by name rather than by content: its own slug is the
 * document's, slugified by the same rules as the export itself. Guessing from
 * the number of `framed` found would pick the wrong article the day two of
 * them hold as many.
 *
 * @returns {{body: string, main: string, parts: string[]}|null} null when the
 *   export is a single file, which is the ordinary case.
 */
function texParts(texPath, mainText, sourcePath) {
  const names = [...mainText.matchAll(/\\(?:include|input)\{([^}]+)\}/g)].map((m) => m[1].trim()).filter(Boolean);
  if (!names.length) return null;

  const dir = dirName(texPath);
  const slug = slugify(stemOf(sourcePath));
  const mainStem = baseName(texPath).replace(/\.tex$/i, "");
  // The document's own slug first, "index" only if that finds nothing: a
  // project's index page is slugged "index" by myst whatever the file is
  // called (see `resolveExport`), but a part genuinely named index must not
  // win over the part that carries this document's name.
  const tailOf = (n) => {
    const base = n
      .replace(/\.tex$/i, "")
      .split("/")
      .pop();
    return base.startsWith(`${mainStem}-`) ? base.slice(mainStem.length + 1) : base;
  };
  const own = names.find((n) => tailOf(n) === slug) ?? names.find((n) => tailOf(n) === "index");
  return {
    body: own ? `${dir}/${own.replace(/\.tex$/i, "")}.tex` : null,
    main: texPath,
    parts: names,
  };
}

async function postProcessTexFile(texPath, sourcePath) {
  const asIs = { compileFrom: texPath };
  if (config.export?.postProcessTex === false) return asIs;

  const { readTextFile, writeTextFile } = await import("@tauri-apps/plugin-fs");

  let source;
  try {
    source = await readTextFile(sourcePath);
  } catch (err) {
    console.warn("[export] could not read the source for post-processing:", err);
    return asIs;
  }

  // `expandIncludes` reads synchronously, so every included file is fetched
  // first: from the cache the editor fills while rendering, and from disk for
  // anything not there -- the export may run on a document opened a moment ago
  // and never scrolled through.
  const texts = new Map();
  const found = findIncludeBlocks(source);
  for (const block of found) {
    if (!block.path || block.literal || texts.has(block.path)) continue;
    const cached = includeCache.get(block.path);
    if (cached && !cached.error && typeof cached.text === "string") {
      texts.set(block.path, cached.text);
      continue;
    }
    try {
      // The same reader the include directive uses, rather than joining paths
      // here: it strips a leading "./" and resolves against the document's
      // folder, which is what the written path means.
      texts.set(block.path, await readTextRelative(block.path));
    } catch (err) {
      // Not fatal here: the pairing below will refuse rather than miscount.
      console.warn("[export] {include} could not be read for post-processing:", block.path, err);
    }
  }
  const expansion = expandIncludes(source, (p) => texts.get(p) ?? null);
  console.debug(
    "[export] post-processing:",
    `${found.length} include block(s) found`,
    `[${found.map((b) => b.path).join(", ")}]`,
    `${texts.size} read`,
    `expanded: ${expansion.expanded}`,
  );

  // Which file actually holds the body: see `texParts`.
  const main = await readTextFile(texPath);
  const split = texParts(texPath, main, sourcePath);
  if (split && !split.body) {
    const reason =
      `the export is split into ${split.parts.length} part(s) and none of them is named after this document ` +
      `(looked for "${slugify(stemOf(sourcePath))}" among ${split.parts.join(", ")})`;
    console.warn("[export] .tex left as mystmd wrote it:", reason);
    showToast(`The .tex was left as mystmd wrote it: ${reason}.`, "warning", 8000);
    return asIs;
  }
  const bodyPath = split ? split.body : texPath;
  if (split) {
    console.debug(`[export] multi-file export: body in ${baseName(bodyPath)}, preamble in ${baseName(texPath)}`);
  }

  const read = split ? await readTextFile(bodyPath) : main;

  // Done first, and written as soon as it is done, so it survives every way
  // out of this function: the admonition pass below can refuse and return the
  // file as mystmd wrote it, and the captions would go with it. See
  // `restoreShortCaptions` -- mystmd writes `\\caption[]{…}` for every figure
  // and table, which is an explicit *empty* entry for `\\listoffigures`.
  // How long a caption may be in the lists is a property of the document far
  // more than of the installation -- one paper wants the first sentence where
  // the next wants the caption in full -- so the frontmatter has the last
  // word, as it does for the slides. Read through `effectiveFrontmatter`, so
  // a project can set it once in its myst.yml for every document.
  const fmShort = effectiveFrontmatter(source)?.shortCaptions;
  const asked = fmShort === undefined ? (config.export?.shortCaptions ?? false) : fmShort;
  const rule = readRule(asked);
  // Said rather than ignored: a misspelt value would otherwise look exactly
  // like a feature that does not work.
  if (asked && asked !== false && rule == null) {
    showToast(
      `shortCaptions: "${asked}" is not understood -- use "sentence", or a number of characters (10 or more). ` +
        `Captions are printed in full.`,
      "warning",
      8000,
    );
  }
  const captions = restoreShortCaptions(read, { rule });
  if (captions.fixed) await writeTextFile(bodyPath, captions.text);
  const tex = captions.text;

  const blocks = framedBlocks(tex);
  // Two plugins now add boxes the source does not call admonitions --
  // exercises and cards -- and whether each was in use for this build is not
  // recorded anywhere. Rather than ask for a setting, every reading is tried
  // and the one that verifies is kept, which is what this did for the
  // exercises alone.
  const readings = [
    { withExercises: true, withCards: true },
    { withExercises: true, withCards: false },
    { withExercises: false, withCards: true },
    { withExercises: false, withCards: false },
  ];
  const attempts = readings.map((reading) => {
    const { items } = scanAdmonitions(expansion.text, reading);
    console.debug(
      `[export] scan with${reading.withExercises ? "" : "out"} exercises and with${reading.withCards ? "" : "out"} cards: ${items.length} admonition(s)`,
    );
    // The count travels with the result: `pairAdmonitions` reports the
    // mismatch in a sentence, and choosing between readings needs the number.
    return { ...pairAdmonitions(items, blocks), counted: items.length };
  });
  // Failing that, the one that came closest: reporting the first reading's
  // complaint said "5 against 4" while another reading was off by one in the
  // other direction, which sends the reader looking in the wrong place.
  const distance = (a) => Math.abs((a.counted ?? 0) - blocks.length);
  const paired = attempts.find((a) => a.ok) ?? [...attempts].sort((x, y) => distance(x) - distance(y))[0];

  if (!paired.ok) {
    console.warn("[export] .tex left as mystmd wrote it:", paired.reason);
    showToast(`The .tex was left as mystmd wrote it: ${paired.reason}`, "warning", 8000);
    return asIs;
  }

  const styled = rewriteAdmonitions(tex, paired.pairs, { colors: config.export?.admonitionColors });
  for (const r of styled.rejected) {
    showToast(`export.admonitionColors -- not a six-digit hex colour, default kept: ${r}`, "warning", 8000);
  }

  const proof = repairProofLabels(styled.text, findProofLabels(expansion.text.split("\n")));
  // Before the floats, and not after: inside a grid a figure stops floating
  // altogether, so it must no longer look like one by the time `rewriteFloats`
  // goes looking for the figures to wrap. A marker left behind on a figure
  // that became a centred block is stripped by that same pass.
  const grids = rewriteGrids(proof.text);
  // After the admonitions: both rewrite environments, and a floated figure
  // inside an admonition should become a wrapfigure inside the box that is
  // already there, not the other way round.
  const floats = rewriteFloats(grids.text);
  // Last, and after the floats: what it removes is a whole block, and taking
  // it out earlier would shift every pairing the passes above counted on.
  const quizzes = stripQuizListings(floats.text);
  if (quizzes.removed) console.debug(`[export] ${quizzes.removed} quiz listing(s) removed from the .tex`);
  // The slide cuts and fragment markers, which mystmd read as thematic breaks
  // and `myst-to-tex` wrote as a centred rule: a line across the printed page
  // at every cut. Read from the source, since the `.tex` writes every break
  // the same way, and paired in order -- see `stripSlideBreaks`. Here rather
  // than in the deck's own export: a document written as a deck is exported
  // to PDF and to Word like any other, and the rules showed there.
  const marker = resolveSlideSettings(effectiveFrontmatter(source), config.slides).marker;
  const breaks = stripSlideBreaks(quizzes.text, thematicBreaksIn(expansion.text, { marker }));
  if (breaks.removed) console.debug(`[export] ${breaks.removed} slide break(s) removed from the .tex`);
  if (!breaks.ok) {
    console.warn("[export] slide breaks left in the .tex:", breaks.reason);
    showToast(`The slide cuts were left in the .tex: ${breaks.reason}.`, "warning", 8000);
  }
  // Last of all: it adds a preamble rather than rewriting the body, so it has
  // nothing to disturb and nothing that could be disturbed by the passes
  // above -- and it has to see the `\hl` the marks plugin wrote, wherever
  // they ended up.
  const marks = addHighlightPreamble(breaks.text);
  await writeTextFile(bodyPath, separateEnvironments(marks.text));

  // In a multi-file export the body carries no preamble; the packages and the
  // box definitions have to go in the file that has `\begin{document}`.
  const pendingPreamble =
    (styled.preambleWritten ? "" : styled.preamble ?? "") +
    (floats.preambleWritten ? "" : floats.preamble ?? "") +
    (grids.preambleWritten ? "" : grids.preamble ?? "") +
    (marks.preambleWritten ? "" : marks.preamble ?? "");
  if (split && pendingPreamble) {
    const at = main.indexOf("\\begin{document}");
    if (at === -1) {
      showToast(
        `${baseName(texPath)} has no \\begin{document}: the boxes were styled but their definitions could not be ` +
          `added, so the LaTeX run will fail. Leave export.postProcessTex off for this project, or export one ` +
          `article at a time.`,
        "error",
        0,
      );
    } else {
      await writeTextFile(texPath, main.slice(0, at) + pendingPreamble + main.slice(at));
    }
  }

  const parts = [`${styled.rewritten} admonition${styled.rewritten === 1 ? "" : "s"} styled`];
  if (grids.grids) parts.push(`${grids.grids} grid${grids.grids === 1 ? "" : "s"} laid out`);
  if (captions.fixed) parts.push(`${captions.fixed} caption${captions.fixed === 1 ? "" : "s"} restored to the lists of figures`);
  if (captions.declared) parts.push(`${captions.declared} short caption${captions.declared === 1 ? "" : "s"} as declared`);
  if (captions.shortened) parts.push(`${captions.shortened} shortened`);
  if (floats.floated) parts.push(`${floats.floated} float${floats.floated === 1 ? "" : "s"} wrapped`);
  if (marks.highlights) parts.push(`${marks.highlights} highlight${marks.highlights === 1 ? "" : "s"}`);
  if (styled.labelled) parts.push(`${styled.labelled} labelled`);
  if (proof.repaired) parts.push(`${proof.repaired} proof label${proof.repaired === 1 ? "" : "s"} restored`);
  // Said rather than left to be discovered: the other parts belong to other
  // documents of the project, whose sources this export never read.
  if (split && split.parts.length > 1) {
    parts.push(`in ${baseName(bodyPath)}; ${split.parts.length - 1} other part(s) left untouched`);
  }
  showToast(parts.join(", ") + ".", "success", 6000);

  // The PDF is the current document's, not the project's. A split main file
  // pulls in every article, so the one handed to LaTeX is a copy of it keeping
  // this document's part alone. The original is left untouched: it is what
  // mystmd produced, and someone may want the whole thing.
  if (!split) return asIs;
  const only = `${dirName(texPath)}/${baseName(texPath).replace(/\.tex$/i, "")}-only.tex`;
  const kept = split.body
    .replace(/\.tex$/i, "")
    .split("/")
    .pop();
  const trimmed = (await readTextFile(texPath)).replace(/\\(?:include|input)\{([^}]+)\}/g, (whole, name) =>
    name
      .trim()
      .replace(/\.tex$/i, "")
      .split("/")
      .pop() === kept
      ? whole
      : "",
  );
  try {
    await writeTextFile(only, trimmed);
    return { compileFrom: only };
  } catch (err) {
    // Not fatal, but the PDF will then hold the whole project rather than this
    // document, which is worth a word rather than a surprise.
    console.warn("[export] the trimmed main could not be written:", err);
    showToast(`${baseName(only)} could not be written; the PDF will hold every article of the project.`, "warning", 8000);
    return asIs;
  }
}

/**
 * The template the document asks for, from its own frontmatter or config.json.
 */
function declaredTemplate(tab, kind) {
  const entry = exportsOf(documentFrontmatter(editorText(tab))).find((e) => String(formatOf(e) ?? "").trim() === kind);
  const fromEntry = entry && typeof entry === "object" ? entry.template : null;
  return String(fromEntry || config.export?.templates?.[kind] || "").trim() || null;
}

/**
 * The LaTeX engine a template asks for, as jtex reads it.
 *
 * jtex takes it from the template's own `template.yml`:
 *
 *   const engine = templateYml?.build?.engine ?? '-xelatex';
 *
 * so hard-coding xelatex would quietly compile with the wrong engine for any
 * template that declares another. The file is not copied next to the export --
 * only the class and style files are -- so it is looked for where mystmd
 * downloads templates, under `_build/templates`. Not finding it is the common
 * case and not an error: the default is jtex's own.
 */
async function templateEngine(projectDir, template) {
  if (!template) return null;
  // `myst/elsarticle_myst` and `elsarticle_myst` name the same folder.
  const name = template.split("/").pop();
  const { exists, readTextFile, readDir } = await import("@tauri-apps/plugin-fs");
  const root = `${projectDir}/_build/templates`;
  if (!(await exists(root))) return null;

  const find = async (dir, depth) => {
    if (depth > 4) return null;
    let entries;
    try {
      entries = await readDir(dir);
    } catch {
      return null;
    }
    for (const e of entries) {
      if (!e.isDirectory) continue;
      if (e.name === name && (await exists(`${dir}/${e.name}/template.yml`))) return `${dir}/${e.name}/template.yml`;
      const deeper = await find(`${dir}/${e.name}`, depth + 1);
      if (deeper) return deeper;
    }
    return null;
  };

  const file = await find(root, 0);
  if (!file) return null;
  try {
    const { load } = await import("js-yaml");
    const engine = load(await readTextFile(file))?.build?.engine;
    return typeof engine === "string" && engine.trim() ? engine.trim() : null;
  } catch (err) {
    console.warn("[export] could not read the template's engine:", file, err);
    return null;
  }
}

/**
 * Run the LaTeX chain on a `.tex`, and return the PDF it produced.
 *
 * The command is jtex's own, so a document that built under mystmd builds
 * here the same way, and it is configurable because a document can need
 * another engine. It runs in the folder holding the `.tex`, which is where its
 * images, its bibliography and its class file are.
 *
 * @returns {Promise<string|null>} absolute path of the PDF, or null on failure
 */
async function compileTex(texPath, { projectDir, template } = {}) {
  const dir = dirName(texPath);
  const file = baseName(texPath);
  const command = config.export?.pdfCommand ?? "";
  if (!command.includes("{file}")) {
    showToast("export.pdfCommand must contain {file}; the PDF was not built.", "error", 0);
    return null;
  }

  // Look for the distribution before running it, not after failing: see
  // `ensureLatex`. It costs one shell loop, once per session.
  await ensureLatex();
  if (latexMissing) {
    showToast(
      `${latexProgram()} is not installed, or not on the PATH this application sees. Install a TeX distribution ` +
        `(MiKTeX or TeX Live on Windows, MacTeX or MacPorts on macOS, texlive-full on Linux), or set ` +
        `export.pdfViaTex to false to let mystmd build the PDF itself, unstyled. The .tex is ready either way.`,
      "error",
      0,
    );
    return null;
  }

  const engine = (await templateEngine(projectDir, template)) ?? "-xelatex";
  showToast(`Compiling ${file}\u2026`, "success", 4000);
  const line = command.replace("{engine}", engine).replace("{file}", q(file));
  console.debug("[export] latex:", latexPrefix() + line);
  const startedAt = Date.now();
  const res = await runShell(isWindows ? line : `cd ${shq(dir)} && ${latexPrefix()}${line}`, dir);

  // Only the shell's own verdict counts here. `notFound()` has a textual
  // fallback written for myst, and `! LaTeX Error: File \`tcolorbox.sty\' not
  // found.` matches it word for word -- which is how a missing LaTeX *package*
  // came to be reported as a missing LaTeX *installation*.
  if (res?.code === 127 || res?.code === 9009) {
    // The exit code and the first line it printed are named: a shell that
    // cannot find a command and a LaTeX run that failed early look alike from
    // here, and telling someone to install a tool they already have is the
    // worst of the two mistakes.
    const first =
      String(res?.stderr || res?.stdout || "")
        .trim()
        .split("\n")[0] ?? "";
    showToast(
      `${latexProgram()} could not be run [exit ${res?.code}]${first ? `: ${first}` : ""}, and it is in none of ` +
        `the places a TeX distribution usually installs. Check it with \`sh -lc 'command -v ${latexProgram()}'\`: ` +
        `if it answers, put that path in export.latexPath in config.json -- a desktop application does not inherit ` +
        `a terminal's PATH. Set export.pdfViaTex to false to let mystmd build the PDF itself, unstyled.`,
      "error",
      0,
    );
    return null;
  }

  const pdf = `${dir}/${file.replace(/\.tex$/i, "")}.pdf`;
  const { exists } = await import("@tauri-apps/plugin-fs");
  if (await exists(pdf)) {
    // latexmk returns non-zero on warnings it was told to ignore (`-f`), so
    // the file on disk is what says whether it worked, not the exit code.
    if (res.code !== 0) showToast("The LaTeX run reported problems; the PDF was produced anyway.", "warning", 8000);
    return pdf;
  }

  await reportLatexFailure(dir, file, res, startedAt);
  return null;
}

/**
 * Say why LaTeX stopped, from its own log.
 *
 * In `batchmode` nothing useful reaches the console: the errors are written to
 * `<name>.log`, each on a line starting with `!`, and the line that follows
 * usually names the file and the line number. Reporting the tail of stderr
 * instead, as the myst commands do, says only that something failed.
 */
async function reportLatexFailure(dir, file, res, startedAt = 0) {
  const stem = file.replace(/\.tex$/i, "");
  let detail = "";
  try {
    const { readTextFile, exists, stat } = await import("@tauri-apps/plugin-fs");
    const logPath = `${dir}/${stem}.log`;
    // Only a log this run wrote may be quoted. A `.log` left by an earlier,
    // successful build sits in the same folder and outlives everything, and
    // reading it is how a LaTeX chain that never started came to be reported
    // as a LaTeX chain that stopped on someone else's old warning.
    const fresh = (await exists(logPath)) && ((await stat(logPath))?.mtime?.getTime?.() ?? 0) >= startedAt;
    if (fresh) {
      const lines = (await readTextFile(logPath)).split("\n");
      const at = lines.findIndex((l) => l.startsWith("!"));
      if (at !== -1) detail = [lines[at], lines[at + 1]].filter(Boolean).join(" ").trim().slice(0, 220);
    }
  } catch (err) {
    console.warn("[export] the LaTeX log could not be read:", err);
  }
  console.error("[export] LaTeX failed:", res?.code, res?.stdout, res?.stderr);
  showToast(
    detail
      ? `LaTeX stopped: ${detail} The full log is ${stem}.log, beside the .tex.`
      : `LaTeX stopped (exit ${res?.code}) without saying why, and wrote no log for this run. ` +
          `The .tex is there; running ${latexProgram()} on it in a terminal will show the error.`,
    "error",
    0,
  );
}

/**
 * What an export says when it is done.
 *
 * An export that opens its result hands the screen to a browser or a PDF
 * viewer within the same breath, and a toast that fades after six seconds
 * fades behind that window: the one line saying where the file went, and how
 * many images it carries, is read by nobody. So when the result is about to be
 * opened, the message waits instead -- it is still there on the way back to
 * the editor, which is when there is someone to read it.
 *
 * Waiting is the whole of it: a zero duration already gives the toast its
 * dismiss cross and the Escape key. There is no button, because there is
 * nothing left to decide -- the file was written and opened before the message
 * appeared, so a button could only mean "I have read this", which the cross
 * says just as well.
 *
 * An export that opens nothing -- a `.tex`, which is usually an intermediate
 * -- keeps the ordinary message that goes away on its own.
 */
function exportedToast(message, opens) {
  return showToast(message, "success", opens ? 0 : 6000);
}

/** Hand a produced file to the system's default application. */
async function openExported(path) {
  try {
    const { openPath } = await import("@tauri-apps/plugin-opener");
    await openPath(path);
  } catch (err) {
    console.warn("[export] could not open", path, err);
  }
}

// The extension myst writes is not always the one the format is called by:
// a docx export can land as ".doc" depending on the template in use. Look for
// every plausible extension rather than assuming the format's own name.
const OUTPUT_EXTENSIONS = {
  tex: ["tex"],
  pdf: ["pdf"],
  docx: ["docx", "doc"],
};

/**
 * Absolute path of the export myst just wrote, or null.
 * @param {string[]} exts  candidate extensions, most likely first
 */
async function resolveExport(dir, exts, slug, since = 0) {
  const { exists, readDir, stat } = await import("@tauri-apps/plugin-fs");
  const suffixes = exts.map((e) => `.${e}`);
  // Only what this build wrote may be returned. Everything below used to end
  // in "the newest file of the right type", which is how the export of another
  // document, left in the folder by an earlier run, came to be post-processed,
  // copied and opened in place of the one asked for -- a document the user had
  // never even opened. A file older than the command that was supposed to
  // produce it is not that command's output, whatever its name.
  const fresh = (t) => t != null && t + 1000 >= since;

  const when = async (full) => {
    try {
      return (await stat(full)).mtime?.getTime?.() ?? 0;
    } catch {
      return null;
    }
  };

  // Several candidates may exist at once -- a stale .docx beside a fresh .doc
  // from a run that changed template. Take the most recently written.
  let newest = null;
  const consider = async (full) => {
    const t = await when(full);
    if (!fresh(t)) return;
    if (!newest || t > newest.when) newest = { full, when: t };
  };

  // The expected names first. LaTeX is the odd one out: myst does not drop a
  // .tex beside the other exports, it writes a folder of its own holding the
  // file and the images it refers to -- "small-demo_tex/small-demo.tex". Looking
  // only beside the exports, we declared the export missing although it had just
  // been produced.
  // "index" is the second expected name, not a guess: myst names an export
  // after the page's slug, and the slug of a project's index page -- its first
  // toc entry -- is "index" whatever the file is called. Building the first
  // file of a two-file project therefore produces index_tex/index.tex, and
  // looking only for <document>.tex found nothing and fell through to the
  // search below, which returned another document's export.
  for (const name of [slug, "index"]) {
    for (const ext of exts) {
      if (await exists(`${dir}/${name}.${ext}`)) await consider(`${dir}/${name}.${ext}`);
      const sub = `${dir}/${name}_${ext}/${name}.${ext}`;
      if (await exists(sub)) await consider(sub);
    }
    if (newest) return newest.full;
  }

  // Failing that, look through the exports folder and one level under it, which
  // is as deep as myst goes. The name myst chose is its own -- it slugifies --
  // so the most recent file of the right type wins, among those this build
  // actually wrote.
  try {
    for (const entry of await readDir(dir)) {
      const full = `${dir}/${entry.name}`;
      if (entry.isFile) {
        if (suffixes.some((sfx) => entry.name.toLowerCase().endsWith(sfx))) await consider(full);
        continue;
      }
      if (!entry.isDirectory) continue;
      try {
        for (const child of await readDir(full)) {
          if (child.isFile && suffixes.some((sfx) => child.name.toLowerCase().endsWith(sfx))) {
            await consider(`${full}/${child.name}`);
          }
        }
      } catch {
        /* an unreadable subfolder is not a reason to give up on the rest */
      }
    }
    return newest?.full ?? null;
  } catch (err) {
    console.warn("[export] could not list", dir, err);
    return null;
  }
}

/** The CSSOM sheets of the <style> elements under a node. */
const styleElementSheets = (node) => [...(node?.querySelectorAll?.("style") ?? [])].map((el) => el.sheet).filter(Boolean);

/**
 * The base the exported page needs, applied after everything that was collected.
 *
 * Last rather than first, and this matters, because what is collected is the
 * styling of an application window rather than of a page. The shell sets
 * `html, body { height: 100vh; overflow: hidden }` so that the editor fills the
 * window and never scrolls, and the preview is a styled-components box sized to
 * fill its pane -- `height: 100%` with its own `overflow-y: auto`. Carried into
 * a standalone page, those two left the document stuck at the top with no
 * scrollbar at all. Here the page itself scrolls and the box grows with its
 * content.
 *
 * The theme variables are scoped to #myst-css-namespace, so nothing outside it
 * can read them -- the page background cannot be written in terms of them. The
 * wrapper therefore covers the viewport and carries the background itself.
 * Without it the page stayed white while the dark theme set the text to white,
 * which is unreadable rather than merely plain.
 */
const EXPORT_BASE_CSS = `
html, body {
  margin: 0;
  padding: 0;
  height: auto;
  min-height: 100%;
  width: auto;
  overflow: visible;
  /* No text inflation on iOS: a slide is a block wider than a tablet window,
     which is what makes WebKit grow its type -- and it grows the type alone,
     so the deck is laid out differently rather than merely larger. */
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}
#myst-css-namespace {
  min-height: 100vh;
  height: auto;
  box-sizing: border-box;
  padding: 20px;
  background: var(--panel-bg, #ffffff);
  color: var(--char-col, #000000);
}
/* Not while presenting. This selector carries an id, so it outranks every
   rule the deck writes with classes -- and the panorama, which asks for
   overflow: auto to scroll a long deck, was overruled here: the thumbnails
   spilled out of a fixed pane, which does not lengthen the page either, and
   nothing scrolled at all. A document's preview still needs the rule, so it
   is the presenting pane that steps out of its way. */
#myst-css-namespace .myst-preview:not(.presenting) {
  height: auto;
  max-height: none;
  overflow: visible;
  background: transparent;
  border: 0;
  box-shadow: none;
  padding: 0;
}
`;

/** Serialize every CSS rule of a list of stylesheets. */
function cssTextOf(sheets) {
  const parts = [];
  for (const sheet of sheets || []) {
    try {
      for (const rule of sheet.cssRules) parts.push(rule.cssText);
    } catch {
      /* a cross-origin sheet cannot be read; skip it */
    }
  }
  return parts.join("\n");
}

/**
 * The custom properties the collected CSS uses, with the values in force.
 *
 * The palette -- `--green-500`, `--border-2` and the rest -- is declared on
 * `MystCSSVars`, a styled.div, so it lives on a class styled-components
 * generates (`.iOuiuE` one day, something else the next build). The exported
 * page wraps its content in `#myst-css-namespace` and carries no such class,
 * so every `var(--green-500)` resolved to nothing: `border: var(--border-2)
 * solid var(--green-500)` is simply invalid, and the admonitions came out
 * without border or colour.
 *
 * Chasing that generated name would mean depending on a build artefact. The
 * values in force are read from the live preview instead and written out
 * explicitly: whatever declares them, and whichever theme is on, what the
 * page gets is what was on screen. That is what an export of a rendering is.
 *
 * The names are taken from the collected CSS rather than enumerated from the
 * computed style, which browsers do not all expose the same way.
 */
function resolvedCustomProperties(css, element) {
  const names = new Set(String(css).match(/--[A-Za-z0-9_-]+(?=\s*:)/g) ?? []);
  if (!names.size || typeof getComputedStyle !== "function") return "";
  const computed = getComputedStyle(element);
  const parts = [];
  for (const name of names) {
    const value = computed.getPropertyValue(name).trim();
    if (value) parts.push(`  ${name}: ${value};`);
  }
  return parts.length ? `#myst-css-namespace {\n${parts.join("\n")}\n}\n` : "";
}

/**
 * Save the rendered preview as a standalone HTML document.
 *
 * The styles are read from the sheets actually adopted at export time -- the
 * shadow root's for the preview itself, the document's for the theme variables,
 * which are scoped to #myst-css-namespace and so need that wrapper to apply.
 */
/**
 * Locate the rendered preview of THIS tab. Scoping to the editor id matters:
 * every open tab has its own shadow root, so picking the first .myst-preview in
 * the page exported whichever document happened to come first in the DOM.
 */
function findPreview(tab) {
  const host = tab?.editorId && document.getElementById(tab.editorId);
  return host?.shadowRoot?.querySelector(".myst-preview") ?? null;
}

/**
 * The rendered body to export, whichever mode the editor is in.
 *
 * In Both and Preview the .myst-preview element holds the rendered chunks and
 * is exported as it stands. In Inline it does not: renderText only fills it for
 * the modes that show it, the rendered blocks living in the editor's widgets
 * instead -- so an export made from Inline produced a page with an empty body.
 * The chunks themselves are up to date in either mode, so the body is rebuilt
 * from them, exactly as the preview would have.
 *
 * Code cells get their live element back: the chunk holds only the placeholder
 * the widget is built from, so without this the cells would come out as empty
 * boxes, without their code and without their output.
 */
/**
 * The rendered HTML, without what belongs to the editor rather than to the
 * document. The cells' copy buttons are the only such furniture so far: in an
 * exported file nothing would answer their click.
 */
function exportedHtml(node) {
  node.querySelectorAll(".pyodide-copy-out").forEach((b) => b.remove());
  return node.outerHTML;
}

function previewHtmlFor(tab, preview) {
  if (preview.querySelector("html-chunk")) return exportedHtml(preview.cloneNode(true));

  const chunks = (typeof window !== "undefined" ? window.myst_editor?.[tab?.editorId]?.state?.text?.chunks : null) ?? [];
  if (!chunks.length) return exportedHtml(preview.cloneNode(true));

  const clone = preview.cloneNode(false);
  clone.innerHTML = chunks.map((c) => `<html-chunk id="html-chunk-${c.id}">${c.html}</html-chunk>`).join("");

  for (const host of clone.querySelectorAll(".code-cell-host")) {
    const live = cellCache.get(cellKey(tab.editorId, host.id, host.dataset.linenos === "true"));
    if (live) host.replaceWith(live.cloneNode(true));
  }
  return exportedHtml(clone);
}

export async function exportHtml(tab) {
  const path = tab?.currentFileHandle;
  const preview = findPreview(tab);
  if (!preview) {
    showToast("No rendered preview to export: open the preview first.", "error", 5000);
    return;
  }
  if (typeof path !== "string" || !path) {
    showToast("Save the document first, so the export has a name and a folder.", "error", 5000);
    return;
  }

  const root = preview.getRootNode();
  // Adopted sheets carry the themes and the editor's own sheets; the <style>
  // elements carry what styled-components injects, which is where the preview's
  // layout and colours live. Only the adopted ones were collected, so in the
  // light theme the result merely looked plainer than the preview -- and in the
  // dark one it came out unreadable.
  const collected = [
    cssTextOf(document.adoptedStyleSheets),
    cssTextOf(root.adoptedStyleSheets),
    cssTextOf(styleElementSheets(root)),
    cssTextOf(styleElementSheets(document.head)),
  ].join("\n");
  // The variables last, so they win over the declarations they were read from.
  const css = [collected, EXPORT_BASE_CSS, resolvedCustomProperties(collected, preview)].join("\n");
  const theme = root.host?.dataset?.theme || document.getElementById("myst-css-namespace")?.dataset?.theme || "lightTheme";
  const title = stemOf(path);

  // Same as the deck: the page carries its images instead of pointing at the
  // document's folder through an address only this application understands.
  const images = await inlineAssetImages(previewHtmlFor(tab, preview));

  const html =
    `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>${title.replace(/[<&]/g, (m) => (m === "<" ? "&lt;" : "&amp;"))}</title>\n` +
    `<style>\n${css}\n</style>\n</head>\n<body>\n` +
    `<div id="myst-css-namespace" data-theme="${theme}">\n${images.html}\n</div>\n` +
    `</body>\n</html>\n`;

  try {
    const { writeTextFile, mkdir } = await import("@tauri-apps/plugin-fs");
    const dir = `${dirName(path)}/${EXPORT_DIR}`;
    await mkdir(dir, { recursive: true }).catch(() => {});
    const name = `${slugify(title)}.html`;
    await writeTextFile(`${dir}/${name}`, html);
    exportedToast(`Exported to ${EXPORT_DIR}/${name}.${imageNote(images, html.length)}`, true);
    await openExported(`${dir}/${name}`);
  } catch (err) {
    console.error("[export] HTML export failed:", err);
    showToast(`HTML export failed: ${err}`, "error", 0);
  }
}

// ---------------------------------------------------------------------------
// Project-level commands
// ---------------------------------------------------------------------------

/** Run a plain `myst build` over everything myst.yml declares. */
export async function mystBuild(tab) {
  const dir = projectDir(tab);
  if (!dir) return;

  // The third place that reads the disk, after an export and a site start, and
  // it would be a version behind for the same reason. `create` is left off:
  // a whole-project build is not the moment to give a folder a manifest it
  // never had -- an export or a site start will, and both are about this
  // document.
  if (flushCellEdits(tab)) await new Promise((r) => requestAnimationFrame(r));
  await ensureProjectPlugins(dir, { declare: false });
  await refreshPyodideOutputs(tab);
  try {
    if ((await tab?.saveCurrentDoc?.()) === false) {
      showToast("The document was not saved; the build will use the version on disk.", "warning", 8000);
    }
  } catch (err) {
    console.warn("[export] the document could not be saved before building:", err);
  }

  showToast("Running myst build…", "success", 4000);
  const res = await runMyst("build", dir, STATIC_ENV);
  if (res.code !== 0) return reportFailure("myst build", res);
  showToast("myst build finished.", "success", 5000);
}

// --- myst start -------------------------------------------------------------

/** How the launching shell tells us the group it put the server in. */
const SITE_PGID_MARK = "MYSTRAL_SITE_PGID:";
const SITE_PGID_RE = new RegExp(`${SITE_PGID_MARK}(\\d+)`);

let siteChild = null;
/**
 * The process group the site runs in, on POSIX.
 *
 * Measured, and it is the crux of the whole business: launched from the editor,
 * `myst start` and the content server it spawns both inherit *the application's*
 * own process group -- the same one as the editor and its dev server. There is
 * therefore no group meaning "the site and nothing else", and no parent link
 * either: the content server's parent is a process that is already gone.
 *
 * Which is also why Ctrl-C works in a terminal and a kill from here does not.
 * A shell puts a foreground job in a *new* group, and Ctrl-C signals that whole
 * group; nothing created such a group for us.
 *
 * `set -m` asks the shell for the same thing: with job control on, a command put
 * in the background gets a group of its own, led by the pid `$!` reports. That
 * pid, echoed on a marker line, is this.
 */
let sitePgid = null;
let sitePortInUse = null;
/** The folder the running server was started in; a site serves one project. */
let siteDir = null;
/** Set while stopping on purpose, so the close handler stays quiet. */
let siteStopping = false;
/** Disarms the opener armed for the current run; a no-op when none is armed. */
let cancelSiteOpener = () => {};

/** True while a `myst start` server spawned from here is running. */
export const siteRunning = () => siteChild !== null;
export const siteUrl = () => `http://localhost:${sitePortInUse ?? sitePort()}`;

export async function startSite(tab) {
  if (siteChild) return;
  const dir = projectDir(tab);
  if (!dir) return;
  const port = sitePort();

  // The site is built from the files on disk, and what is on disk is the last
  // save -- so a cell re-run since then would come out a version behind, from
  // the first page the site ever shows. The follow-up that keeps them in step
  // only arms itself once the site is running, which leaves exactly this gap.
  // `create` because this may be the first site this folder has ever served,
  // and `siteRunning()` is still false here, so the save's own refresh would
  // decline to make a manifest.
  if (flushCellEdits(tab)) await new Promise((r) => requestAnimationFrame(r));
  // A project carries its own copy of the plugins; keep it in step with the
  // application, or a correction made here would never reach a project set up
  // before it. Files only -- `declare: false` writes nothing into myst.yml.
  await ensureProjectPlugins(dir, { declare: false });
  await refreshPyodideOutputs(tab, { create: true });
  try {
    if ((await tab?.saveCurrentDoc?.()) === false) {
      showToast("The document was not saved, so the site will show the version on disk.", "warning", 8000);
    }
  } catch (err) {
    console.warn("[export] the document could not be saved before starting the site:", err);
  }

  // `myst start` is spawned, not executed, so it cannot probe after the fact:
  // look for the command first when nothing has told us where it is.
  if (!configuredMyst() && !probedMystPath) {
    const found = await probeMyst();
    if (found) {
      probedMystPath = found;
      await saveConfigValue("export.mystPath", found);
    }
  }
  // `start` is spawned, not executed, so nothing can retry it after the fact:
  // the interpreter has to be settled before the server is launched -- which
  // is also the one place worth paying for a check that it is still there.
  if (!(await nodeUsable())) await refreshNode();
  await ensureNode();

  const { Command } = await import("@tauri-apps/plugin-shell");
  // `exec` replaces the shell with myst itself, so kill() reaches the server
  // rather than a wrapper that would leave it orphaned. cmd.exe has no such
  // verb: there the server is a grandchild, and stopping it kills the shell
  // first -- to be checked on Windows.
  const ports = `--port ${port} --server-port ${siteContentPort()}`;
  // On POSIX the server is put in the background under job control rather than
  // `exec`ed: `exec` gave a pid that was myst's own, which was convenient and
  // not enough -- the content server is a separate process, and killing myst
  // leaves it holding its port. A background job under `set -m` gets a process
  // group of its own, which is the one thing that names the site and nothing
  // else. The shell stays, waiting on the job, so its output still flows here
  // and its exit still marks the end.
  const line = isWindows
    ? `${mystInvocation()} start ${ports}`
    : `cd ${shq(dir)} && ${pathPrefix(mystCmd())}set -m\n` +
      `${mystInvocation()} start ${ports} < /dev/null &\n` +
      `echo "${SITE_PGID_MARK}$!"\n` +
      `wait $!`;
  console.log("[export] sh -lc", line);
  // Through a script of its own on Windows, for the same two reasons as every
  // other command: quoting that survives, and UTF-8 output -- this one's is
  // read line by line to find the address myst listens on, and a byte that
  // does not decode would take the whole stream with it.
  const winArg = isWindows ? await windowsScript(line, "mystral-site.bat").catch(() => null) : null;
  const [scope, args] = isWindows ? [WINDOWS_SHELL, ["/d", "/s", "/c", winArg ?? `chcp 65001>nul & ${line}`]] : [LOGIN_SHELL, ["-lc", line]];
  const cmd = Command.create(scope, args, { cwd: dir, env: MYST_ENV });
  // myst announces the address it actually listens on, and it is not always
  // the one asked for -- it moves on when the port is taken. Reading it from
  // the output is more reliable than trusting the request.
  const watch = (line) => {
    console.log("[myst start]", line);
    const group = SITE_PGID_RE.exec(String(line));
    if (group) {
      sitePgid = Number(group[1]);
      console.log("[export] the site runs in process group", sitePgid);
    }
    // The port first, so that the address is right when the ready line lands.
    const match = SITE_URL_RE.exec(String(line)) ?? SITE_READY_RE.exec(String(line));
    if (match) sitePortInUse = Number(match[1]);
    openSiteWhenReady(line);
  };
  cmd.stdout.on("data", watch);
  cmd.stderr.on("data", watch);
  cmd.on("close", (data) => {
    // Ending on its own is not the same as being stopped from the menu: the
    // button would simply go back to "start", with nothing said about why.
    const unexpected = siteChild && !siteStopping;
    cancelSiteOpener();
    siteChild = null;
    sitePgid = null;
    sitePortInUse = null;
    siteStopping = false;
    if (unexpected) {
      showToast(`myst start stopped on its own (exit ${data?.code ?? "?"}). See the console for its output.`, "error", 0);
    }
  });

  // Armed before the spawn: the ready line can arrive before the await below
  // has returned, and an opener armed afterwards would miss it.
  cancelSiteOpener = armSiteOpener();

  try {
    siteChild = await cmd.spawn();
    sitePortInUse = port;
    siteDir = dir;
  } catch (err) {
    cancelSiteOpener();
    console.error("[export] myst start failed:", err);
    showToast(`myst start failed: ${err}`, "error", 0);
    return;
  }

  showToast(`Starting the MyST site on port ${port}…`, "success", 5000);
}

/** The address myst prints once it is listening. */
const SITE_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)/i;

/**
 * Open the site when myst says it is listening.
 *
 * A fixed wait was a guess about how long a cold `myst start` takes, and the
 * guess was wrong often enough to land on a "connection refused" page. Polling
 * the address was the obvious cure and the wrong one: the webview's content
 * security policy has no `connect-src` for localhost, so every probe is
 * refused before it leaves. What myst prints is better than either -- it says
 * `Server started on port 3000!` the moment it is ready, and that line arrives
 * through the stream we already read.
 */
let openSiteWhenReady = () => {};

/** The line myst prints once the theme server is up. */
const SITE_READY_RE = /server started on port\s*(\d+)/i;

function armSiteOpener(timeoutMs = 120000) {
  let done = false;

  const open = async () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(siteUrl());
    } catch (err) {
      console.warn("[export] could not open the browser:", err);
    }
  };

  const timer = setTimeout(() => {
    if (done || !siteChild) return;
    done = true;
    showToast(`The MyST site has not announced itself yet. If it is up, open ${siteUrl()} yourself.`, "warning", 0);
  }, timeoutMs);

  openSiteWhenReady = (line) => {
    if (SITE_READY_RE.test(String(line))) open();
  };

  return () => {
    done = true;
    clearTimeout(timer);
  };
}

/**
 * Free the two ports `myst start` was using.
 *
 * `kill()` reaches the process we started and no further: `myst start` runs
 * its application and content servers as children of its own, and those went
 * on holding their ports after every stop. The next run then moved to 3001 and
 * 3101, the one after to 3002 and 3102, and so on for the session.
 *
 * Windows has the straight answer -- `taskkill /T` kills the tree -- so the
 * recorded pid is enough there. On POSIX the equivalent would be killing the
 * process group, which is the application's own group and therefore the
 * application: what is freed instead is precisely the ports that were asked
 * for, and only just after stopping the server that was asked to use them.
 */
async function freeSitePorts(pid) {
  const ports = [sitePortInUse ?? sitePort(), siteContentPort()];
  const line = isWindows
    ? pid
      ? `taskkill /F /T /PID ${pid}`
      : null
    : `for p in ${ports.join(" ")}; do pids=$(lsof -ti tcp:$p -sTCP:LISTEN 2>/dev/null); [ -n "$pids" ] && kill $pids; done; exit 0`;
  if (!line) return;
  const res = await runShell(line);
  if (res?.code !== 0) console.warn("[export] the site's ports may still be held:", res?.stderr || res?.stdout);
}

/**
 * Push what the cells hold now to the running site.
 *
 * The site is rebuilt when the document changes, and the cell outputs live in
 * a manifest beside it, so a cell re-executed without the document being saved
 * leaves the site showing the previous run -- or, when the cell's code was
 * edited, nothing at all: the manifest is keyed by the code, and the old entry
 * is no longer claimed by anything.
 *
 * Saving refreshes the manifest on its own; this is for the case where there
 * is nothing to save. The document is rewritten with the content it already
 * has, which changes nothing but its mtime, and that is what the watcher is
 * waiting for -- writing the manifest alone would not reach it, `_build` being
 * myst's own output folder and not something it watches.
 */
/**
 * Push a cell's pending edit down into the document before anything reads it.
 *
 * A cell's editor writes back to the document on blur, or when the cell is
 * run, inserted or deleted -- never on every keystroke, which would re-render
 * the preview under the cursor. So while the caret is still in a cell, the
 * document does not hold what the cell shows, and saving writes the version
 * from before the edit: the manifest, which reads the cell itself, then keys
 * an output on code the document does not have, and the figure disappears.
 *
 * Blurring is the editor's own way of saying it: the handler that writes back
 * is on blur, so there is nothing else to call and nothing to duplicate.
 */
function flushCellEdits(tab) {
  const root = (tab?.editorId && document.getElementById(tab.editorId)?.shadowRoot) || null;
  const active = root?.activeElement;
  const cell = active?.closest?.(".pyodide-editor");
  if (!cell) return false;
  active.blur?.();
  return true;
}

/**
 * The page of the running site that shows this document, or "".
 *
 * Empty whenever there is nothing to point at -- no server, or a server
 * serving another project -- which is what the editor reads to decide whether
 * the site view exists at all. Better an absent button than one leading to
 * somebody else's document.
 *
 * The index page is the exception that cost an evening elsewhere: myst gives
 * the first entry of the `toc` the slug `index` and serves it at the root,
 * whatever the file is called. The toc is read rather than guessed, since
 * guessing is what went wrong before.
 */
export async function sitePageUrl(tab) {
  const path = tab?.currentFileHandle;
  if (!siteChild || typeof path !== "string" || !path) return "";
  const dir = projectDir(tab);
  if (!dir || (siteDir && dir !== siteDir)) return "";

  const base = `http://localhost:${sitePortInUse ?? sitePort()}`;
  try {
    const { readTextFile, exists } = await import("@tauri-apps/plugin-fs");
    const ymlPath = `${dir}/myst.yml`;
    if (await exists(ymlPath)) {
      const first = /^\s*-\s*file:\s*(.+?)\s*$/m.exec(await readTextFile(ymlPath));
      if (first && baseName(first[1]) === baseName(path)) return `${base}/`;
    }
  } catch (err) {
    console.warn("[export] the project's toc could not be read:", err);
  }
  return `${base}/${slugify(stemOf(path))}`;
}

/**
 * Ask the server to stop, rather than take it away.
 *
 * `Child.kill()` sends SIGKILL, which nothing can catch: myst gets no chance
 * to shut down the content server it launched, and that one goes on holding
 * its port. Ctrl-C in a terminal does not do that -- it sends SIGINT, which
 * myst handles, and it sends it to the whole foreground process group. Both
 * differences matter, and this tries the cheaper of the two first.
 *
 * Through the shell, since the plugin offers no choice of signal. The pid is
 * myst's own: the command line `exec`s, so no wrapper stands between.
 *
 * @returns {Promise<boolean>} whether the signal was delivered
 */
async function interruptSite(pid) {
  if (isWindows) {
    // The tree, and before anything else. `taskkill /T` walks from a pid down
    // through the processes it started, which is the only thing that reaches
    // the content server -- but it can only walk a tree that still stands.
    // Killing the shell first, as this used to, orphaned the children and left
    // `/T` nothing to follow: the node processes went on holding their ports.
    if (!pid) return false;
    const res = await runShell(`taskkill /F /T /PID ${pid}`);
    if (res?.code !== 0) console.warn("[export] taskkill:", res?.stderr || res?.stdout);
    return res?.code === 0;
  }
  // The group when there is one, and only then: a negative pid signals every
  // process in it, which is what a terminal's Ctrl-C does and what makes the
  // content server go with its parent. Without the group this reaches myst
  // alone, which was measured to be useless -- it dies, its child does not.
  const who = sitePgid ? `-${sitePgid}` : pid ? String(pid) : null;
  if (!who) return false;
  const res = await runShell(`kill -INT ${who}`);
  if (res?.code !== 0) console.warn("[export] SIGINT was refused:", res?.stderr || res?.stdout);
  return res?.code === 0;
}

/** Wait, briefly, for the close handler to say the server is gone. */
function siteExited(timeoutMs = 2000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (!siteChild) return resolve(true);
      if (Date.now() - started > timeoutMs) return resolve(false);
      setTimeout(tick, 50);
    };
    tick();
  });
}

export async function stopSite() {
  if (!siteChild) return;
  siteStopping = true;
  cancelSiteOpener();
  const pid = siteChild.pid;
  const group = sitePgid;
  const child = siteChild;

  // Asked first, taken away second.
  const asked = await interruptSite(pid);
  const gone = asked ? await siteExited() : false;
  console.log(
    `[export] site stop: ${isWindows ? "taskkill /T" : "SIGINT"} ${asked ? "sent" : "not sent"} to ` +
      `${group ? `group ${group}` : `pid ${pid}`}, ${gone ? "it exited" : "still there"}`,
  );
  // A group that did not answer the polite signal is taken away whole, which
  // the plugin's own kill() cannot do: it knows one pid.
  if (group && !gone) await runShell(`kill -KILL -${group}`).catch(() => {});

  if (siteChild) {
    try {
      await child.kill();
    } catch (err) {
      console.warn("[export] could not stop the site:", err);
    }
  }
  siteChild = null;
  // The last resort, and only that. It kills whatever listens on those two
  // ports, which is not necessarily ours -- a development server of the
  // author's own on 3000 would go with it. Signalling the group names our
  // processes exactly, so the sweep is kept for the cases where there is no
  // group to name: Windows, where `taskkill /F /T` does the work instead, and
  // a launch whose marker line never arrived.
  // Windows has had its tree taken above, and asks nothing more.
  if (!isWindows && (!group || !gone)) await freeSitePorts(pid);
  sitePortInUse = null;
  siteDir = null;
  showToast("MyST site stopped.", "success", 4000);
}

// A spawned server outlives the page, so make sure a reload or a quit does not
// leave it running with the port taken.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    siteChild?.kill?.();
  });
}

// ---------------------------------------------------------------------------
// Slides export
// ---------------------------------------------------------------------------

/**
 * The navigation of the exported deck.
 *
 * The same rules as the editor's own presentation, written once more because
 * the exported file must stand alone -- no Pyodide, no CodeMirror, no import.
 * It is deliberately small: a deck that needs two hundred kilobytes of library
 * to turn its own pages is a deck that stops working the day the library does.
 */
const SLIDES_EXPORT_JS = `
(function () {
  var pane = document.querySelector(".myst-preview");
  if (!pane) return;
  var slides = Array.prototype.slice.call(pane.children).filter(function (el) {
    return el.tagName.toLowerCase() === "html-chunk";
  });
  if (!slides.length) return;

  var i = 0, f = 0, flash = 0;
  var W = parseFloat(pane.style.getPropertyValue("--slide-w")) || 1280;
  var H = parseFloat(pane.style.getPropertyValue("--slide-h")) || 720;

  function frags(el) { return el.querySelectorAll(":scope > hr.fragment-break").length; }

  function fit() {
    // What is visible, not what is laid out: on a tablet the browser's bar is
    // drawn over the window, so innerHeight counts a strip one cannot see and
    // the foot of the slide hides behind the bar. Not while pinched, though,
    // or the slide would shrink away from the fingers enlarging it.
    var vv = window.visualViewport;
    var vw = vv && vv.scale <= 1.01 ? Math.min(window.innerWidth, vv.width) : window.innerWidth;
    var vh = vv && vv.scale <= 1.01 ? Math.min(window.innerHeight, vv.height) : window.innerHeight;
    pane.style.setProperty("--slide-scale", String(Math.min(vw / W, vh / H)));
  }

  function show() {
    for (var k = 0; k < slides.length; k++) {
      if (k === i) {
        // Set only when it changes, or the entrance animation would replay
        // on every fragment revealed.
        if (slides[k].dataset.slideCurrent !== "1") slides[k].dataset.slideCurrent = "1";
        slides[k].dataset.fragment = String(f);
      } else {
        delete slides[k].dataset.slideCurrent;
        delete slides[k].dataset.fragment;
      }
    }
    if (location.hash !== "#" + (i + 1)) history.replaceState(null, "", "#" + (i + 1));
    if (typeof hidePopup === "function") hidePopup();
  }

  function go(d) {
    // Which way the deck is moving: the transition reads it.
    pane.dataset.slideDir = d > 0 ? "next" : "prev";
    if (d > 0) {
      if (f < frags(slides[i])) f++;
      else if (i < slides.length - 1) { i++; f = 0; }
    } else {
      if (f > 0) f--;
      else if (i > 0) { i--; f = frags(slides[i]); }
    }
    show();
  }

  document.addEventListener("keydown", function (ev) {
    var k = ev.key;
    if (k === "PageDown" || k === "ArrowRight" || k === "ArrowDown" || k === " " || k === "Enter") { ev.preventDefault(); go(1); }
    else if (k === "PageUp" || k === "ArrowLeft" || k === "ArrowUp" || k === "Backspace") { ev.preventDefault(); go(-1); }
    else if (k === "Home") { ev.preventDefault(); i = 0; f = 0; show(); }
    else if (k === "End") { ev.preventDefault(); i = slides.length - 1; f = frags(slides[i]); show(); }
    else if (k === "f") { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }
    else if (k === "o" || k === "O") { ev.preventDefault(); setPano(!pano); }
    else if (k === "Escape" && pano) { ev.preventDefault(); setPano(false); }
  });

  // The hover preview the editor shows, rebuilt from the file itself.
  //
  // In the editor it is resolved from the document's model, which an export
  // does not carry -- but it does not need to: a note and a bibliography
  // entry are both in this very page, on their own slide, and the marker
  // already carries the id of what it points at, in its data-preview. So the
  // preview is the target's own content, which is the same thing the editor
  // shows and cannot drift from it.
  //
  // Appended to the body rather than into the deck, because a slide is scaled
  // by a transform to fit the window: inside it the popup would be scaled too
  // and would be placed in the slide's coordinates rather than the screen's.
  // It carries the pane's own classes, without which the stylesheet -- which
  // is written for what is inside the preview -- would not reach it.
  var popup = document.createElement("div");
  popup.className = "myst-preview-popup";
  popup.style.position = "fixed";
  popup.style.display = "none";
  popup.style.zIndex = "2147483100";

  //
  // The pane's classes, minus the ones that are hooks rather than styles.
  // "presenting" is how a deck covers the window -- fixed at the top left of
  // the viewport, the full size of the screen. Copied onto the wrapper, it
  // made the wrapper that overlay: the text was drawn across the middle of
  // the screen while the popup itself, left with nothing in the flow to
  // measure, collapsed to an empty bubble. One class, three symptoms. The
  // editor's own popup learned this already; the list is its own.
  var PANE_HOOKS = ["myst-preview", "presenting", "measuring-slides", "panorama"];
  var popupBody = document.createElement("div");
  // A doubled backslash: this script is a template literal, where a lone
  // \\s is not a regular expression escape but an unknown string escape, and
  // becomes a bare "s". The class list would have been split on every letter
  // s -- which the tests did not catch, having read the template's source
  // rather than what it produces.
  popupBody.className = pane.className
    .split(/\\s+/)
    .filter(function (c) { return c && PANE_HOOKS.indexOf(c) < 0; })
    .join(" ");
  // And the deck's own measurements, cancelled: a slide box inside a popup is
  // a slide box all the same.
  popupBody.style.cssText =
    "height:auto;max-height:none;width:auto;max-width:none;overflow:visible;" +
    "border:0;box-shadow:none;padding:0;border-radius:0;" +
    "--slide-w:auto;--slide-h:auto;--slide-scale:1;--slide-padding:0;--slide-pad-top:0;--slide-pad-right:0;" +
    "--slide-pad-bottom:0;--slide-pad-left:0;--slide-top:0;--slide-font:inherit";
  popup.appendChild(popupBody);
  document.body.appendChild(popup);

  var popupTimer = 0, popupHide = 0;

  function hidePopup() {
    clearTimeout(popupTimer);
    clearTimeout(popupHide);
    popup.style.display = "none";
  }

  // A projected deck is read from the back of a room, so a note shown beside a
  // slide is set in the slide's own type rather than a document's. What a
  // letter actually measures on screen is the deck's type size times the scale
  // the pane is fitted at, both read from the pane -- the popup is a sibling
  // of it and inherits nothing. The bounds follow in em, a 400-pixel box
  // beside 28-point text holding about three words; and a height at last,
  // with a scrollbar, a long note having nothing to stop it running off the
  // bottom of the screen.
  function sizePopup() {
    var cs = getComputedStyle(pane);
    var font = parseFloat(cs.getPropertyValue("--slide-font")) || 28;
    var scale = parseFloat(cs.getPropertyValue("--slide-scale")) || 1;
    popup.style.fontSize = (Math.round(font * scale * 100) / 100) + "px";
    popup.style.maxWidth = "min(32em, 90vw)";
    popup.style.maxHeight = "70vh";
    popup.style.overflow = "auto";
  }

  function placePopup(el) {
    sizePopup();
    // Measured where it will be read: laid out first, hidden, then moved.
    popup.style.display = "block";
    popup.style.visibility = "hidden";
    popup.style.left = "0px";
    popup.style.top = "0px";
    var box = popup.getBoundingClientRect();
    var rect = el.getBoundingClientRect();
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8));
    // Above the marker, and below it when there is no room above.
    var top = rect.top - box.height - 10;
    if (top < 8) top = rect.bottom + 10;
    popup.style.left = left + "px";
    popup.style.top = top + "px";
    popup.style.visibility = "";
  }

  pane.addEventListener("mouseover", function (ev) {
    var el = ev.target.closest && ev.target.closest("[data-preview]");
    if (!el) return;
    clearTimeout(popupTimer);
    clearTimeout(popupHide);
    popupTimer = setTimeout(function () {
      var target = document.getElementById(el.getAttribute("data-preview"));
      if (!target) return;
      var copy = target.cloneNode(true);
      // The arrow back to the marker means nothing in a box beside it.
      var backs = copy.querySelectorAll(".footnote-backref, .citation-backref");
      for (var k = 0; k < backs.length; k++) backs[k].parentNode.removeChild(backs[k]);
      popupBody.innerHTML = copy.innerHTML;
      placePopup(el);
    }, 250);
  });

  pane.addEventListener("mouseout", function (ev) {
    var el = ev.target.closest && ev.target.closest("[data-preview]");
    if (!el) return;
    // Moving into the box, or between two parts of the marker, is not
    // leaving: a long note is scrollable and has to be reachable.
    if (ev.relatedTarget && (popup.contains(ev.relatedTarget) || el.contains(ev.relatedTarget))) return;
    clearTimeout(popupTimer);
    popupHide = setTimeout(hidePopup, 120);
  });

  popup.addEventListener("mouseover", function () { clearTimeout(popupHide); });
  popup.addEventListener("mouseleave", function () { popupHide = setTimeout(hidePopup, 120); });

  // A link inside the deck: a footnote marker, the backref under a note, a
  // citation, a cross-reference. The browser follows it perfectly well and
  // nothing happens, because the target sits in a slide the stylesheet is
  // hiding -- one slide shows at a time. So the link is read here and turned
  // into a move: find what it points at, find the slide that holds it, and go
  // there with every fragment revealed, or a note hidden behind a break would
  // be jumped to and still not be on screen.
  //
  // Only for a target inside the deck. Anything else -- a link to a site, or
  // to an id this file does not have -- is left to the browser.
  pane.addEventListener("click", function (ev) {
    var link = ev.target.closest && ev.target.closest('a[href^="#"]');
    if (!link) return;
    var id = link.getAttribute("href").slice(1);
    try { id = decodeURIComponent(id); } catch (e) { /* taken as written */ }
    if (!id) return;
    var target = document.getElementById(id);
    if (!target) return;
    var chunk = target.closest("html-chunk");
    var idx = slides.indexOf(chunk);
    if (idx < 0) return;
    ev.preventDefault();
    pane.dataset.slideDir = idx >= i ? "next" : "prev";
    i = idx;
    f = frags(slides[i]);
    show();
    // Say where one has landed: a slide of twenty notes is not a place where
    // the eye finds the right line on its own. The mark takes itself off.
    if (flash) clearTimeout(flash);
    var previous = pane.querySelector("[data-slide-flash]");
    if (previous) previous.removeAttribute("data-slide-flash");
    target.setAttribute("data-slide-flash", "1");
    flash = setTimeout(function () { target.removeAttribute("data-slide-flash"); }, 1600);
  });

  // The panorama: the whole deck at once, to find a slide by sight.
  //
  // The stylesheet is already in this file -- it is the editor's own, and it
  // says what .panorama means -- so what was missing is the arithmetic that
  // chooses how many columns and at what scale. It is the editor's, with its
  // numbers injected rather than written again: see layoutPanorama in
  // markdown/slidesView.js, whose loop this is.
  var PANO_GAP = ${PANO_GAP};
  var PANO_MAX_COLS = ${PANO_MAX_COLS};
  var PANO_MIN_SCALE = ${PANO_MIN_SCALE};
  var PANO_MAX_SCALE = ${PANO_MAX_SCALE};
  var pano = false;

  function panoLayout() {
    var n = slides.length;
    var availW = Math.max(240, pane.clientWidth - 2 * PANO_GAP);
    var availH = Math.max(240, pane.clientHeight - 2 * PANO_GAP);
    var byWidth = function (c) { return (availW - PANO_GAP * (c - 1)) / (c * W); };
    var cols = 1;
    var scale = 0;
    for (var c = 1; c <= Math.min(PANO_MAX_COLS, Math.max(1, n)); c++) {
      var rows = Math.ceil(n / c);
      var sc = Math.min(PANO_MAX_SCALE, byWidth(c), (availH - PANO_GAP * (rows - 1)) / (rows * H));
      if (sc >= scale) { scale = sc; cols = c; }
    }
    if (scale < PANO_MIN_SCALE) { cols = Math.min(PANO_MAX_COLS, Math.max(1, n)); scale = byWidth(cols); }
    scale = Math.max(0.08, Math.min(PANO_MAX_SCALE, scale));
    pane.style.setProperty("--pano-cols", String(cols));
    pane.style.setProperty("--pano-scale", String(scale));
    pane.style.setProperty("--pano-gap", PANO_GAP + "px");
  }

  function setPano(on, pick) {
    pano = !!on;
    pane.classList.toggle("panorama", pano);
    if (pano) { panoLayout(); return; }
    if (typeof pick === "number" && pick >= 0) { pane.dataset.slideDir = pick >= i ? "next" : "prev"; i = pick; f = frags(slides[i]); }
    show();
  }

  // The tap zones, as the editor has them -- the left of the screen goes
  // back -- because a deck is read on a tablet far more often as a file than
  // in the editor, and there a tap advanced and nothing returned.
  //
  // The geometry is written again here rather than shared, as the whole of
  // this navigation is: the reference is tapZoneAt in markdown/slidesView.js,
  // and the shares below are injected from the constants beside it, so the
  // numbers cannot drift even though the lines do.
  //
  // Two of the four zones mean nothing in a file and are said so plainly:
  // there is no panorama to open, so the top band is ordinary ground, and
  // leaving is leaving fullscreen, which is what the corner does.
  var BACK_SHARE = ${BACK_SHARE};
  var TOP_SHARE = ${TOP_SHARE};
  var CORNER_W = ${CORNER_W};
  var CORNER_H = ${CORNER_H};
  var tapWho = pane.dataset.tapWho || "touch";
  var tapFour = pane.dataset.tapHow === "four";
  var lastPointer = "mouse";
  var cornerAt = 0;
  pane.addEventListener("pointerdown", function (ev) { lastPointer = ev.pointerType || "mouse"; }, true);

  pane.addEventListener("click", function (ev) {
    if (ev.target.closest && ev.target.closest("a, img")) return;
    var zoned = tapWho === "all" || (tapWho !== "none" && (lastPointer === "touch" || lastPointer === "pen"));
    var box = pane.getBoundingClientRect();
    var px = box.width > 0 ? (ev.clientX - box.left) / box.width : 0;
    var py = box.height > 0 ? (ev.clientY - box.top) / box.height : 0;

    // In the panorama every click is a choice: a thumbnail is the slide to
    // go to, and the band that opened the view closes it where one was.
    if (pano) {
      var chunk = ev.target.closest && ev.target.closest("html-chunk");
      var idx = chunk ? slides.indexOf(chunk) : -1;
      if (idx >= 0) { setPano(false, idx); return; }
      if (zoned && tapFour && py < TOP_SHARE) setPano(false);
      return;
    }

    if (!zoned || !(box.width > 0) || !(box.height > 0)) { go(1); return; }

    if (tapFour && px > 1 - CORNER_W && py > 1 - CORNER_H) {
      // Twice, as in the editor, and the first tap does nothing at all.
      // Here it toggles fullscreen rather than ending anything: a file has
      // no talk to leave, and entering fullscreen is what a tablet cannot
      // ask for otherwise, having no keyboard at all.
      var now = Date.now();
      if (now - cornerAt < 600) {
        cornerAt = 0;
        if (document.fullscreenElement) document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      } else {
        cornerAt = now;
      }
      return;
    }
    cornerAt = 0;
    if (tapFour && py < TOP_SHARE) { setPano(true); return; }
    go(px < BACK_SHARE ? -1 : 1);
  });

  window.addEventListener("resize", fit);
  // The toolbar sliding in and out moves the visible window without resizing
  // the one the page is laid out in, so resize alone never hears it.
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fit);
    window.visualViewport.addEventListener("scroll", fit);
  }
  pane.dataset.slideDir = "next";
  var start = parseInt((location.hash || "").slice(1), 10);
  if (start >= 1 && start <= slides.length) i = start - 1;
  fit();
  show();
})();
`;

/**
 * Freeze the code cells of a cloned preview.
 *
 * The export carries no Pyodide and no CodeMirror -- tens of megabytes of wasm
 * plus the packages, which a file sent by email does not carry, and which a CDN
 * would only make someone else's problem in a room with no network. So the
 * cells become what they are on paper: the code as text, and the output as it
 * last stood. The live editor keeps the live cells; an export is an export.
 *
 * `live` and `clone` hold the same hosts in the same order, which is how the
 * code is read from the editor that still has it.
 */
function freezeCells(live, clone) {
  const liveHosts = [...live.querySelectorAll(".code-cell-host")];
  const cloneHosts = [...clone.querySelectorAll(".code-cell-host")];

  cloneHosts.forEach((host, i) => {
    const source = liveHosts[i]?.querySelector(".pyodide-editor");
    const code = typeof source?.value === "string" ? source.value : "";

    host.querySelector(".pyodide-header")?.remove();
    host.querySelector(".pyodide-status-bar")?.remove();
    host.querySelector(".pyodide-params-bar")?.remove();

    const row = host.querySelector(".pyodide-editor-row");
    if (row) {
      const pre = clone.ownerDocument.createElement("pre");
      pre.className = "slide-frozen-code";
      pre.textContent = code;
      row.replaceWith(pre);
    }
  });
}

/**
 * Export the deck as one standalone HTML file.
 *
 * It reuses everything: the cut (the render chunks are the slides), the
 * stylesheet of the slide view, the theme snapshot, and the navigation rules
 * of the presentation. That reuse is the reason reveal.js was turned down on
 * both sides rather than only in the editor -- there is no library here, and
 * the file is ours.
 */
/**
 * A deck taken out of the editor: its stylesheet, and a frozen copy of it.
 *
 * Shared by the HTML export and by printing, which need exactly the same
 * thing and differ only in what they do with it. The copy keeps its classes,
 * so the collected stylesheet -- which carries the slide view's own rules --
 * applies to it wherever it is put.
 */
function slidesMaterial(tab, preview) {
  const root = preview.getRootNode();
  const collected = [
    cssTextOf(document.adoptedStyleSheets),
    cssTextOf(root.adoptedStyleSheets),
    cssTextOf(styleElementSheets(root)),
    cssTextOf(styleElementSheets(document.head)),
  ].join("\n");
  const css = [collected, EXPORT_BASE_CSS, resolvedCustomProperties(collected, preview)].join("\n");
  const theme = root.host?.dataset?.theme || document.getElementById("myst-css-namespace")?.dataset?.theme || "lightTheme";

  const clone = preview.cloneNode(true);
  freezeCells(preview, clone);
  // Controls of the editor, which mean nothing in a file or on paper.
  clone.querySelector(".slide-present-btn")?.remove();
  clone.querySelector(".slide-zoom-badge")?.remove();
  // The caret highlight of the dual pane. Hidden by the stylesheet, but it is
  // still a block between the pane and its first slide, and a block is all it
  // takes to push a page.
  clone.querySelector(".cm-previewFocus")?.remove();
  // Slides their header takes out of the deck. Removed rather than hidden: a
  // display:none chunk is still a sibling, and the rule that breaks a page
  // before each slide would have given it a blank sheet of its own.
  clone.querySelectorAll("html-chunk[data-slide-hidden]").forEach((el) => el.remove());

  const settings = window.myst_editor?.[tab?.editorId]?.state?.text?.slideSettings;
  return { css, theme, clone, settings, w: settings?.width ?? 1280, h: settings?.height ?? 720 };
}

/**
 * Images, inlined, so that an exported page stands on its own.
 *
 * Inside the application an image is shown through Tauri's asset protocol:
 * `<img src="asset://localhost//Users/.../figure.png">`. That address means
 * something to the application's own webview and nothing at all to a browser,
 * so an exported page opened by hand showed a column of broken images -- and
 * the path it carried was the document's folder, not the export folder it had
 * just been written to, which is the same thing said twice: the file was
 * pointing at where the image lives rather than carrying it.
 *
 * The bytes are read and written into the page as data URIs. One file, which
 * is the point of exporting a deck: it is sent to someone, or opened on
 * another machine, and a folder of images beside it is one thing to forget.
 * The cost is size, and a deck of photographs makes a large page -- the toast
 * says how large, so a surprise is at least an informed one.
 *
 * An address that is already a data URI, or that points at the web, is left
 * alone. One that cannot be read leaves its image as it was, and is counted:
 * a page with one broken image and a line saying which is better than a page
 * that quietly drops it.
 */
const IMAGE_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

/** The file an asset address names, or null when it names something else. */
function localPathOf(src) {
  const prefixes = [/^asset:\/\/localhost\//i, /^https:\/\/asset\.localhost\//i, /^file:\/\/\/?/i];
  for (const prefix of prefixes) {
    if (!prefix.test(src)) continue;
    let rest = src.replace(prefix, "").split("?")[0].split("#")[0];
    try {
      rest = decodeURIComponent(rest);
    } catch {
      // A path that is not valid percent-encoding is taken as written.
    }
    // `convertFileSrc` keeps the leading slash of a POSIX path, which is why
    // the address holds two of them; a Windows path begins with its drive.
    return /^[a-zA-Z]:/.test(rest) ? rest : `/${rest.replace(/^\/+/, "")}`;
  }
  return null;
}

/** btoa over bytes, in chunks: spreading a large array overflows the stack. */
function base64Of(bytes) {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

async function inlineAssetImages(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const images = [...doc.querySelectorAll("img[src]")].filter((img) => localPathOf(img.getAttribute("src")));
  if (images.length === 0) return { html, inlined: 0, failed: [] };

  const { readFile } = await import("@tauri-apps/plugin-fs");
  const cache = new Map();
  const failed = [];
  let inlined = 0;

  for (const img of images) {
    const file = localPathOf(img.getAttribute("src"));
    if (!cache.has(file)) {
      try {
        const bytes = await readFile(file);
        const ext = file.split(".").pop()?.toLowerCase();
        cache.set(file, `data:${IMAGE_MIME[ext] ?? "application/octet-stream"};base64,${base64Of(bytes)}`);
      } catch (err) {
        console.warn("[export] image not read:", file, err);
        cache.set(file, null);
      }
    }
    const uri = cache.get(file);
    if (uri) {
      img.setAttribute("src", uri);
      inlined++;
    } else if (!failed.includes(file)) {
      failed.push(file);
    }
  }

  return { html: doc.body.innerHTML, inlined, failed };
}

/** What to add to the toast about the images, if anything. */
const imageNote = ({ inlined, failed }, bytes) => {
  const size = bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} kB`;
  const head = inlined ? ` ${inlined} image${inlined === 1 ? "" : "s"} included, ${size} in all.` : "";
  const bad = failed.length ? ` ${failed.length} could not be read: ${failed.map((f) => baseName(f)).join(", ")}.` : "";
  return head + bad;
};

/** The deck is open and rendered, or a message saying which of the two is not. */
function slidesReady(preview) {
  if (!preview) {
    showToast("No rendered preview: open the slide view first.", "error", 5000);
    return false;
  }
  if (!preview.querySelector("html-chunk")) {
    showToast("Switch to the slide view first.", "error", 5000);
    return false;
  }
  return true;
}

/**
 * The rules that make the exported deck print as a deck.
 *
 * They live in the exported file and nowhere else. Printing the deck from
 * inside the application was tried and dropped: a stylesheet can declare the
 * size and orientation of a printed page, and WebKit -- which the desktop
 * build runs inside on macOS -- ignores that declaration, so the deck could
 * only ever be fitted to whatever sheet the dialog handed it, with the
 * orientation chosen by hand. The exported file printed by a browser gets it
 * exactly right and costs nothing; bundling a headless browser, which is what
 * reveal.js and Marp require for their PDF, would have cost a dependency to
 * install, locate and explain.
 */
function slidesPrintCss(w, h) {
  return [
    // A pixel of slack, so that the browser's own rounding of the printable
    // area has somewhere to go. Given to the page rather than taken from the
    // slide, so nothing of the deck is clipped.
    `@page { size: ${w + 1}px ${h + 1}px; margin: 0; }`,
    `@media print {`,
    // The frame the exported page is wrapped in is made for reading on
    // screen: twenty pixels of padding and a full viewport of minimum
    // height. On paper that padding pushed the first slide twenty pixels down
    // its page, so the slide spilled over by exactly that much and the
    // overflow -- empty, since a slide clips its own -- took a second page;
    // the padding at the foot of the deck then added one more at the end. One
    // blank after the first slide and one at the very end, which is a
    // signature worth remembering.
    `  #myst-css-namespace {`,
    `    padding: 0 !important; min-height: 0 !important; background: transparent !important;`,
    `  }`,
    `  .myst-preview {`,
    `    display: block !important; position: static !important;`,
    `    height: auto !important; max-height: none !important; overflow: visible !important;`,
    `    padding: 0 !important; border: 0 !important; box-shadow: none !important; background: transparent !important;`,
    `  }`,
    `  html-chunk {`,
    // Every slide, not the one on screen. The exported pane is in presentation
    // mode, which hides all but the current slide -- so without this, printing
    // produced a one-page PDF of wherever the reader happened to be.
    `    display: flex !important;`,
    `    width: ${w}px !important; height: ${h}px !important;`,
    `    transform: none !important;`,
    `    margin: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important;`,
    `    overflow: hidden; break-inside: avoid;`,
    `  }`,
    // Breaks declared *before* each slide but the first, rather than after
    // each one. `break-after` asks for a break that the next slide's own
    // start can duplicate, and anything at all between two slides -- or a
    // fraction of a pixel of overshoot on the last line -- then costs a blank
    // page. Asking for the break where it is wanted leaves no room for a
    // second one.
    `  html-chunk + html-chunk { break-before: page; }`,
    `  hr.slide-break, hr.fragment-break { display: none !important; }`,
    // A fragment marker between two items ends a list and opens another, and
    // the two carry margins the single list did not. The preview drops them
    // so that a cut list keeps the spacing it was written with; the page has
    // to drop them too, or the same slide is laid out two ways.
    `  hr.fragment-break + ul, hr.fragment-break + ol { margin-top: 0 !important; }`,
    `  ul:has(+ hr.fragment-break), ol:has(+ hr.fragment-break) { margin-bottom: 0 !important; }`,
    // Everything is on the page at once: a reveal that survived into print
    // would hand out slides carrying their first third only.
    `  hr.fragment-break ~ * { visibility: visible !important; }`,
    `}`,
  ].join("\n");
}

export async function exportSlides(tab) {
  const path = tab?.currentFileHandle;
  const preview = findPreview(tab);
  if (!slidesReady(preview)) return;
  if (typeof path !== "string" || !path) {
    showToast("Save the document first, so the export has a name and a folder.", "error", 5000);
    return;
  }

  const title = stemOf(path);
  const { css, theme, clone, w, h } = slidesMaterial(tab, preview);
  // The exported deck is always projecting: one slide, centred, filling the
  // window. The class is the editor's own, so the collected stylesheet
  // already says what it means.
  clone.classList.add("presenting");

  // The deck's tap zones travel with it, as two attributes the exported
  // script reads. Written here rather than built into that script because
  // they are the document's answer, not the exporter's: a deck that says
  // `tapZones: {who: all}` means it wherever it is shown, and the file is
  // shown on a tablet more often than the editor ever is.
  const deck = resolveSlideSettings(effectiveFrontmatter(editorText(tab)), config.slides);
  clone.dataset.tapWho = deck.tapZones ?? "touch";
  clone.dataset.tapHow = deck.tapFull ? "four" : "two";

  // The exported file prints as a deck from any browser: the same page rules
  // as the editor's own printing, with nothing to hide around them. The page
  // size cannot be a custom property, so it is written with the deck's own
  // numbers -- which is why these rules are built rather than kept in a file.
  const extra =
    `${slidesPrintCss(w, h)}\n` +
    `html, body { margin: 0; padding: 0; height: 100%; background: var(--panel-bg, #fff);\n` +
    `  -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }\n` +
    `.slide-frozen-code { margin: 0; padding: 0.6em 0.9em; overflow: auto; font-family: ui-monospace, monospace;\n` +
    `  font-size: 0.75em; line-height: 1.35; background: rgba(127,127,127,0.09); border-radius: 4px; white-space: pre-wrap; }\n` +
    // Where a link just landed. On the element itself rather than around it,
    // so a note in a list is marked without the list moving.
    `[data-slide-flash] { animation: slide-flash 1.6s ease-out; border-radius: 3px; }\n` +
    `@keyframes slide-flash { from { background: rgba(255,205,0,0.55); } to { background: transparent; } }\n`;

  // The deck travels, so it carries its images rather than pointing at them.
  const images = await inlineAssetImages(clone.outerHTML);

  const html =
    `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>${title.replace(/[<&]/g, (m) => (m === "<" ? "&lt;" : "&amp;"))}</title>\n` +
    `<style>\n${css}\n${extra}\n</style>\n</head>\n<body>\n` +
    `<div id="myst-css-namespace" data-theme="${theme}">\n${images.html}\n</div>\n` +
    `<script>${SLIDES_EXPORT_JS}<\/script>\n` +
    `</body>\n</html>\n`;

  try {
    const { writeTextFile, mkdir } = await import("@tauri-apps/plugin-fs");
    const dir = `${dirName(path)}/${EXPORT_DIR}`;
    await mkdir(dir, { recursive: true }).catch(() => {});
    const name = `${slugify(title)}-slides.html`;
    await writeTextFile(`${dir}/${name}`, html);
    exportedToast(`Exported to ${EXPORT_DIR}/${name}.${imageNote(images, html.length)}`, true);
    await openExported(`${dir}/${name}`);
  } catch (err) {
    console.error("[export] slides export failed:", err);
    showToast(`Slides export failed: ${err}`, "error", 0);
  }
}


/**
 * The deck, as LaTeX Beamer.
 *
 * An export and not a rendering: what is wanted is a `.tex` to take
 * elsewhere -- into a larger document, into a colleague's hands -- so the
 * body is written as its own file, with the frames and nothing else, and a
 * small standalone wrapper beside it for checking that the thing compiles.
 *
 * The work is shared with mystmd rather than taken from it. The document is
 * rewritten here into Markdown that carries a plain word wherever a frame
 * opens, pauses or closes; mystmd builds that into LaTeX, doing the part we
 * have not reimplemented -- maths, citations, cross-references, figures,
 * tables, the outputs of code cells; and the words are then read back out and
 * turned into frames. See `markdown/slideBeamer.js`.
 */
async function exportSlidesLatexImpl(tab) {
  const path = tab?.currentFileHandle;
  if (typeof path !== "string" || !path) {
    showToast("Save the document first: myst builds a file on disk.", "error", 5000);
    return;
  }

  const state = window.myst_editor?.[tab.editorId]?.state;
  const settings = state?.text?.slideSettings;
  if (!settings) {
    showToast("The slide settings are not ready yet; open the slide view and try again.", "error", 6000);
    return;
  }

  // The same sequence as every other export: the document on disk is what
  // myst reads, and saving is also what refreshes the manifest of cell
  // outputs. See `exportCurrentFileImpl`.
  if (flushCellEdits(tab)) await new Promise((r) => requestAnimationFrame(r));
  try {
    if ((await tab?.saveCurrentDoc?.()) === false) {
      showToast("The document was not saved, so the export will build the version on disk.", "warning", 8000);
    }
  } catch (err) {
    console.warn("[export] the document could not be saved before exporting:", err);
  }

  const { readTextFile, writeTextFile, remove } = await import("@tauri-apps/plugin-fs");
  const dir = dirName(path);
  const stem = stemOf(path);
  const source = await readTextFile(path);

  // How much larger than the deck the LaTeX should set its type. 1 keeps the
  // deck's own proportions; above that is a judgement about the room, since
  // LaTeX packs the same content into less height than a browser does.
  const scale = Number(config.export?.beamerScale) > 0 ? Number(config.export.beamerScale) : 1;
  // The deck's vertical nudges are written against the browser's own
  // spacing, which LaTeX does not reproduce; see slideBeamer.js.
  const vspace = config.export?.beamerVspace === true;
  const { markdown, plan, report } = slidesToBeamerSource(source, settings, { scale, vspace });
  if (!plan.slides.length) {
    showToast("This document holds no slide to export.", "error", 6000);
    return;
  }

  // Beside the document rather than in a temporary folder: every relative
  // path in it -- a figure, a bibliography, an include -- is relative to the
  // document, and myst resolves them from where the file sits.
  const scratch = `${dir}/${stem}-beamer-src.md`;
  await writeTextFile(scratch, markdown);

  try {
    const root = (tab?.editorId && document.getElementById(tab.editorId)?.shadowRoot) || null;
    await writePyodideOutputs(tab, dir, root);
  } catch (err) {
    console.warn("[export] cell outputs could not be written:", err);
  }

  const builtAt = Date.now();
  const res = await runMyst(`build ${q(scratch)} --tex`, dir, STATIC_ENV);
  const out = res.code === 0 ? await resolveExport(`${dir}/${EXPORT_DIR}`, ["tex"], slugify(`${stem}-beamer-src`), builtAt) : null;

  if (!out) {
    // The scratch file is kept when the build failed: it is what myst was
    // given, and the first thing to look at.
    if (res.code !== 0) return reportFailure("myst build --tex", res);
    const tpl = templateError(res);
    showToast(tpl ? templateMessage(tpl) : "myst exited without an error but wrote no .tex file.", "error", 0);
    return;
  }

  const main = await readTextFile(out);
  // A split export keeps the body in its own file; the frames are in there,
  // not in the main one, which holds only the preamble and an \input.
  const split = texParts(out, main, scratch);
  const texBody = split?.body ? await readTextFile(split.body) : main;

  const { body, frames, problems, titlePage } = beamerFromTex(texBody, plan);
  const bodyPath = `${dir}/${stem}-beamer-body.tex`;
  const wrapPath = `${dir}/${stem}-beamer.tex`;
  // What mystmd put before \begin{document}: the packages the body needs,
  // which the wrapper has to carry for the check to mean anything. Its
  // \documentclass is dropped -- this one is a beamer.
  const raw = main.includes("\\begin{document}")
    ? main.slice(0, main.indexOf("\\begin{document}")).replace(/\\documentclass[^\n]*\n/, "")
    : "";
  // Less what a document class decides for itself: mystmd writes its preamble
  // for an article of its own choosing, and a beamer given that article's
  // page geometry falls over before it prints a frame.
  const { preamble, dropped: dropped4Class } = beamerPreamble(raw);
  await writeTextFile(bodyPath, body);
  await writeTextFile(wrapPath, beamerStandalone(`${stem}-beamer-body`, plan, { preamble, titlePage }));
  await remove(scratch).catch(() => {});

  if (problems.length) {
    console.error("[export] beamer:", problems);
    showToast(`The Beamer export is not right: ${problems.join(" ; ")}. The LaTeX was written all the same.`, "error", 0);
    return;
  }

  const notes = [
    `${frames} frame${frames === 1 ? "" : "s"}`,
    report.pauses ? `${report.pauses} pause${report.pauses === 1 ? "" : "s"}` : null,
    report.hidden ? `${report.hidden} hidden slide${report.hidden === 1 ? "" : "s"} left out` : null,
    report.nudges ? `${report.nudges} vertical nudge${report.nudges === 1 ? "" : "s"} left to LaTeX` : null,
  ].filter(Boolean);
  const dropped = report.dropped.length ? ` Not carried over: ${report.dropped.join(", ")}.` : "";
  const packages = dropped4Class.length ? ` Left out of the preamble, being the class's own business: ${dropped4Class.join(", ")}.` : "";
  showToast(
    `${stem}-beamer-body.tex written beside the document — ${notes.join(", ")}.` +
      ` ${stem}-beamer.tex wraps it for a test compile.${dropped}${packages}`,
    "success",
    0,
  );
}

export const exportSlidesLatex = reported("Beamer export", exportSlidesLatexImpl);

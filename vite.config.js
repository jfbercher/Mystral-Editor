import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { resolve } from "path";
import macrosPlugin from "vite-plugin-babel-macros";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { filePlugin } from "./vite-file-plugin.js";
import { execFileSync } from "child_process";
import { readFileSync } from "fs";

// The version of record is the one the application is built and signed with,
// in src-tauri/tauri.conf.json -- package.json still carries upstream's
// 0.0.0. Read here and handed to the interface as a constant, so that the web
// build, which has no Tauri API to ask, shows the same number as the desktop
// one.
const appVersion = JSON.parse(readFileSync(resolve(import.meta.dirname, "src-tauri/tauri.conf.json"), "utf8")).version ?? "";

// The build: the commit the binary was made from, and the day. Absent rather
// than wrong when the source is a tarball with no repository, or when the
// working tree carries uncommitted changes -- the hash would then name a
// state that is not what is running. A "+" marks that case instead.
const buildId = (() => {
  const git = (...args) => execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const dirty = git("status", "--porcelain") ? "+" : "";
    return `${git("rev-parse", "--short", "HEAD")}${dirty} (${git("log", "-1", "--format=%cs")})`;
  } catch {
    return "";
  }
})();

// https://vitejs.dev/config/
export default defineConfig({
  base: "",
  root: "src",
  // The two mystmd plugins live in extras/, outside the Vite root, and are
  // imported with `?raw` so that the editor can write them into a project it
  // sets up. The build resolves the path by itself; the dev server serves
  // nothing above its root unless it is told to.
  server: { fs: { allow: [resolve("src"), resolve("extras"), resolve("node_modules")] } },
  plugins: [
    macrosPlugin(),
    preact(),
    nodePolyfills({
      include: ["path"],
    }),
    filePlugin(),
  ],
  optimizeDeps: {
    include: [
      '@tauri-apps/plugin-dialog',
      '@tauri-apps/plugin-fs',
      '@tauri-apps/plugin-shell',
      '@tauri-apps/plugin-opener',
    ]
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    sourcemap: false,
    lib: {
      entry: [resolve(import.meta.dirname, "src/MystEditor.jsx"), resolve(import.meta.dirname, "src/index.html"), resolve(import.meta.dirname, "src/myst-git/git.html")],
      formats: ["es"],
    },
    rollupOptions: {
      output: {
        assetFileNames: "MystEditor.css",
        manualChunks: (id) => {
          if (id.includes("index.html")) return "index";
          if (id.includes("myst-git/git.html") || id.includes("myst-git/demo-data") || id.includes("myst-git/stubGitBackend")) {
            return "git";
          }
          return "MystEditor";
        },
      },
    },
  },
  define: {
    "process.env": {},
    __MYSTRAL_VERSION__: JSON.stringify(appVersion),
    __MYSTRAL_BUILD__: JSON.stringify(buildId),
  },
  // https://github.com/redhat-developer/yaml-language-server/issues/1014
  resolve: {
    alias: [
      {
        find: "vscode-json-languageservice/lib/umd",
        replacement: "vscode-json-languageservice/lib/esm",
      },
    ],
  },
});

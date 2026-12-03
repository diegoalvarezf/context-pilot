#!/usr/bin/env node
// Launcher for the plugin's hooks and MCP server. `npx -y context-pilot@x` costs a second or more on every call,
// and the pre-tool hook runs on every tool call. This runs the copy already on disk (a global install or npx's
// cache) in this same process, and only falls back to npx the first time.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(readFileSync(join(here, "..", ".claude-plugin", "plugin.json"), "utf8")).version;
const args = process.argv.slice(2);
const cacheFile = join(process.env.CONTEXT_PILOT_HOME || join(homedir(), ".context-pilot"), "lanzador.json");

const versionAt = (pkgDir) => {
  try {
    return JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;
  } catch {
    return null;
  }
};

function globalDirs() {
  const dirs = [];
  if (process.env.npm_config_prefix) dirs.push(process.platform === "win32" ? join(process.env.npm_config_prefix, "node_modules") : join(process.env.npm_config_prefix, "lib", "node_modules"));
  if (process.platform === "win32" && process.env.APPDATA) dirs.push(join(process.env.APPDATA, "npm", "node_modules"));
  dirs.push(join(dirname(process.execPath), "node_modules"), join(dirname(process.execPath), "..", "lib", "node_modules"));
  return dirs.map((d) => join(d, "context-pilot"));
}

function npxDirs() {
  const cache =
    process.env.npm_config_cache ||
    (process.platform === "win32" && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "npm-cache") : join(homedir(), ".npm"));
  const base = join(cache, "_npx");
  try {
    return readdirSync(base).map((d) => join(base, d, "node_modules", "context-pilot"));
  } catch {
    return [];
  }
}

function find() {
  try {
    const c = JSON.parse(readFileSync(cacheFile, "utf8"));
    if (c.version === VERSION && versionAt(c.dir) === VERSION) return c.dir;
  } catch {
    // no cache yet
  }
  const dir = [...globalDirs(), ...npxDirs()].find((d) => versionAt(d) === VERSION);
  if (dir) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify({ version: VERSION, dir }));
    } catch {
      // next call will look again
    }
  }
  return dir ?? null;
}

const dir = find();
const entry = dir && join(dir, "dist", "index.js");
if (entry && existsSync(entry)) {
  process.argv = [process.argv[0], entry, ...args];
  await import(pathToFileURL(entry).href);
} else {
  const child = spawn("npx", ["-y", `context-pilot@${VERSION}`, ...args], { stdio: "inherit", shell: process.platform === "win32" });
  child.on("exit", (code) => process.exit(code ?? 0));
  child.on("error", () => process.exit(0));
}

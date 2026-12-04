import { Command } from "commander";
import { spawnSync } from "child_process";
import { dirname, resolve } from "path";
import chalk from "chalk";
import ora from "ora";
import {
  cargarReglas,
  carpetaAgentesClaude,
  conMarca,
  ContextEngine,
  crearProyectosMd,
  definicionesAgentes,
  ficheroReglas,
  gitHooksDir,
  leerMarca,
  PREFIJO_MCP_LOCAL,
  PREFIJO_MCP_PLUGIN,
  type Idioma,
} from "context-pilot-engine";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { AGENT_NAMES, installHooks, launcherArgv, parseAgents, runningFromNpx } from "./hook.js";
import { AGENTS, type Agent } from "../agents.js";

const MCP_NAME = "context-pilot";

function run(cmd: string, args: string[], cwd: string): { ok: boolean; out: string } {
  // shell on Windows so `claude.cmd` / `claude.exe` resolve from PATH
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", shell: process.platform === "win32" });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

const winQuote = (a: string) => (process.platform === "win32" && /[\s"]/.test(a) ? `"${a}"` : a);

const onPath = (cmd: string, root: string) => run(cmd, ["--version"], root).ok;

/** Agents that look installed: their CLI on PATH, or their config folder in the project or home. */
export function detectAgents(root: string): Agent[] {
  const home = homedir();
  const has = (...paths: string[]) => paths.some((p) => existsSync(p));
  const found: Agent[] = [];
  if (onPath("claude", root) || has(join(root, ".claude"), join(home, ".claude"))) found.push("claude");
  if (onPath("codex", root) || has(join(root, ".codex"), join(home, ".codex"))) found.push("codex");
  if (has(join(root, ".cursor"), join(home, ".cursor"))) found.push("cursor");
  if (onPath("gemini", root) || has(join(root, ".gemini"), join(home, ".gemini"))) found.push("gemini");
  if (onPath("copilot", root) || has(join(home, ".copilot"))) found.push("copilot");
  return found;
}

/**
 * Writes the four Claude Code agents (cheap, medium, expensive, reviewer) into the user's agents folder, named after
 * the language (mecanico/desarrollo/dificil/revisor or scout/builder/expert/reviewer). Each file carries a
 * `generated-by` mark and a hash of its content: a file we generated and nobody touched is updated when the
 * definition changes; any other existing file is kept, because it may be the user's own.
 */
export function installAgents(idioma: Idioma, dir: string = carpetaAgentesClaude()): { written: string[]; updated: string[]; kept: string[] } {
  const written: string[] = [];
  const updated: string[] = [];
  const kept: string[] = [];
  mkdirSync(dir, { recursive: true });
  // Both server names: the one of a local registration and the one of the plugin
  for (const d of definicionesAgentes(idioma, [PREFIJO_MCP_LOCAL, PREFIJO_MCP_PLUGIN])) {
    const file = join(dir, `${d.nombre}.md`);
    const nuevo = conMarca(d.contenido);
    if (!existsSync(file)) {
      writeFileSync(file, nuevo);
      written.push(d.nombre);
      continue;
    }
    const actual = readFileSync(file, "utf8");
    if (actual === nuevo) continue;
    if (leerMarca(actual).intacto) {
      writeFileSync(file, nuevo);
      updated.push(d.nombre);
    } else kept.push(d.nombre);
  }
  return { written, updated, kept };
}

/**
 * Pins the language the agent names were written for in an existing reglas.json (when it has none or `auto`), so the
 * hooks resolve the same names later. Never creates the file. Returns true when it wrote it.
 */
export function pinLanguage(idioma: Idioma, file: string = ficheroReglas()): boolean {
  // Un fichero creado solo con `idioma` apagaría el aviso de reglas propias a un usuario nuevo: solo se anota en uno que ya existe
  if (!existsSync(file)) return false;
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (json.idioma === "es" || json.idioma === "en") return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...json, idioma }, null, 2) + "\n");
  return true;
}

/** Registers the MCP server with Claude Code for this project (local scope). Replaces an older entry. */
function registerMcp(root: string): "added" | "no-claude" | { error: string } {
  if (!run("claude", ["--version"], root).ok) return "no-claude";
  run("claude", ["mcp", "remove", MCP_NAME, "-s", "local"], root);
  const serve = [...launcherArgv(), "serve", root.replace(/\\/g, "/")].map(winQuote);
  const r = run("claude", ["mcp", "add", "-s", "local", MCP_NAME, "--", ...serve], root);
  return r.ok ? "added" : { error: r.out };
}

export const setupCommand = new Command("setup")
  .description("One-shot setup: index code and history, then hooks and MCP server for every coding agent found")
  .argument("[path]", "Project root path", ".")
  .option("--strict", "Pre-commit hook blocks the commit when files look missing", false)
  .option("--agent <list>", `Agents to set up (default: the ones found): ${AGENTS.join(", ")}`)
  .option("--no-hooks", "Skip the git pre-commit and agent hooks")
  .option("--no-agents", "Do not install the Claude Code agents (cheap, medium, expensive, reviewer)")
  .option("--no-projects", "Do not create the projects index (~/.context-pilot/proyectos.md)")
  .option("--no-claude", "Skip everything Claude Code (hooks and MCP server)")
  .action(async (projectPath: string, options: { strict: boolean; hooks: boolean; claude: boolean; agents: boolean; projects: boolean; agent?: string }) => {
    const root = resolve(projectPath);
    if (!(await gitHooksDir(root))) {
      console.error(chalk.red(`Not a git repository: ${root}`) + chalk.dim(" — context-pilot learns from git history."));
      process.exitCode = 1;
      return;
    }

    console.log(chalk.bold(`Setting up context-pilot in ${root}\n`));

    const spinner = ora("Indexing code and mining git history (first run may take a minute)...").start();
    const engine = new ContextEngine();
    try {
      await engine.init();
      const result = await engine.index({ projectPath: root });
      if (!result.success) {
        spinner.fail(chalk.red("Indexing failed: ") + (result.error ?? "unknown error"));
        process.exitCode = 1;
        return;
      }
      const h = result.history;
      const commits = h?.status === "full" ? ` and ${h.commitsProcessed.toLocaleString()} commits` : "";
      spinner.succeed(`Indexed ${result.totalFiles.toLocaleString()} files${commits}`);
    } finally {
      engine.close();
    }

    let agents = options.agent ? parseAgents(options.agent) : detectAgents(root);
    if (!options.claude) agents = agents.filter((a) => a !== "claude");
    console.log(
      agents.length
        ? `Agents: ${agents.map((a) => AGENT_NAMES[a]).join(", ")}`
        : chalk.yellow("No coding agent found.") + chalk.dim(" Pass --agent claude,codex,cursor,gemini,copilot to choose.")
    );

    if (options.hooks) await installHooks(root, { strict: options.strict, agents });

    if (agents.includes("claude")) {
      const mcp = registerMcp(root);
      if (mcp === "added") console.log(chalk.green("Registered") + " MCP server with Claude Code (this project only)");
      else {
        const cmd = `claude mcp add -s local ${MCP_NAME} -- ${[...launcherArgv(), "serve", root].map(winQuote).join(" ")}`;
        console.log(chalk.yellow(mcp === "no-claude" ? "Claude Code CLI not found." : `Could not register the MCP server: ${mcp.error}`));
        console.log(chalk.dim("  To add it later: ") + chalk.white(cmd));
      }
    }

    if (agents.includes("claude") && options.agents) {
      try {
        const idioma: Idioma = cargarReglas().idioma === "en" ? "en" : "es";
        const r = installAgents(idioma);
        if (r.written.length) console.log(chalk.green("Installed") + ` Claude Code agents: ${r.written.join(", ")} (${carpetaAgentesClaude()})`);
        if (r.updated.length) console.log(chalk.green("Updated") + ` Claude Code agents: ${r.updated.join(", ")}`);
        if (r.kept.length) console.log(chalk.dim(`Kept your own versions of: ${r.kept.join(", ")}`));
        if (pinLanguage(idioma)) console.log(chalk.dim(`Language fixed to "${idioma}" in ${ficheroReglas()} so the hooks use the same agent names.`));
        console.log(
          chalk.dim("The agents are global, but the context-pilot MCP tools they list are registered per project (or by the plugin): outside those they work without them.")
        );
      } catch (e) {
        console.log(chalk.yellow(`Could not install the agents: ${(e as Error).message}`));
      }
    }

    if (options.projects) {
      try {
        // La ruta de las reglas o, sin ella, ~/.context-pilot/proyectos.md; nunca se sobrescribe
        const r = crearProyectosMd(cargarReglas().idioma === "en" ? "en" : "es");
        if (r.creado) console.log(chalk.green("Created") + ` projects index template: ${r.file}` + chalk.dim(" (fill it in: path, deploy targets and databases of each project)"));
      } catch (e) {
        console.log(chalk.yellow(`Could not create the projects index: ${(e as Error).message}`));
      }
    }

    console.log(chalk.green("\nDone.") + " Nothing else to do: your agent gets the map on its own. Try " + chalk.cyan('context-pilot pilot "<a task>"') + " to see it.");
    if (runningFromNpx()) {
      console.log(chalk.dim("Hooks run through npx; for faster hooks: npm i -g context-pilot && context-pilot setup"));
    }
    console.log(chalk.dim("Undo: context-pilot hook uninstall" + (agents.includes("claude") ? " && claude mcp remove -s local context-pilot" : "")));
  });

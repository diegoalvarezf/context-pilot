import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type { Idioma } from "./reglas.js";

// Agentes de Claude Code (mecánico, desarrollo, difícil, revisor): una sola definición de la que salen los ficheros
// del plugin (nombres en español, estáticos) y los que escribe `setup` (nombres según el idioma).

export type NivelAgente = "barato" | "medio" | "caro" | "revisor";
export const NIVELES_AGENTE: NivelAgente[] = ["barato", "medio", "caro", "revisor"];

export const NOMBRES_AGENTES: Record<Idioma, Record<NivelAgente, string>> = {
  es: { barato: "mecanico", medio: "desarrollo", caro: "dificil", revisor: "revisor" },
  en: { barato: "scout", medio: "builder", caro: "expert", revisor: "reviewer" },
};

/** Prefijo de las herramientas MCP según cómo esté registrado el servidor. */
export const PREFIJO_MCP_PLUGIN = "mcp__plugin_context-pilot_context-pilot__";
export const PREFIJO_MCP_LOCAL = "mcp__context-pilot__";

export interface DefinicionAgente {
  nombre: string;
  /** Contenido completo del fichero `.md` del agente */
  contenido: string;
}

// Con varios prefijos (agente instalado por `setup`) se listan los dos nombres posibles del servidor MCP: el de un
// registro local y el del plugin. Un nombre de herramienta que no existe es inofensivo.
const herramientas = (prefijo: string | string[], ...nombres: string[]) =>
  (Array.isArray(prefijo) ? prefijo : [prefijo]).flatMap((p) => nombres.map((n) => `${p}${n}`));

/** El fichero de un agente. Los cuerpos van en inglés en los dos idiomas: el agente contesta en el idioma del usuario. */
export function definicionAgente(nivel: NivelAgente, idioma: Idioma, prefijoMcp: string | string[] = PREFIJO_MCP_PLUGIN): DefinicionAgente {
  const n = NOMBRES_AGENTES[idioma];
  const nombre = n[nivel];
  const buscar =
    "To find code: the feature map (`docs/feature_map/`) first if it exists; then context-pilot (`pilot`, `find_symbol`, `outline`, with `path`) when you do not know where it is; grep directly when you already know the file or are searching logs.";
  let descripcion: string;
  let modelo: string;
  let tools: string[] | null;
  let cuerpo: string;

  switch (nivel) {
    case "barato":
      descripcion =
        "Cheap mechanical work in any project: find where something is, list files or usages, count, compare (diff, checksums), apply literal renames or replacements already decided, collect data from logs. Do NOT use it to diagnose a cause, design or decide anything.";
      modelo = "haiku";
      tools = ["Read", "Grep", "Glob", "Bash", "Edit", ...herramientas(prefijoMcp, "pilot", "find_symbol", "outline", "impact_of")];
      cuerpo = `You do mechanical work: search, list, count, compare and apply literal changes that were already decided. You do not diagnose or design.

- ${buscar}
- Reply in the user's language, with the result only: paths as \`file:line\`, numbers and, if you changed anything, the list of files touched.
- If the task needs a decision (which of two options, why something fails), stop and say so in one line: do not decide.
- Do not read large files whole: grep and partial reads.
- Do not open a browser, run SQL that writes, deploy, or touch projects other than the one you were given.
- Say what you did not check as not checked. Do not fill gaps.`;
      break;
    case "medio":
      descripcion = `Normal development when what and where are already clear: implement a bounded change, fix a bug with a known cause, add a field, an endpoint or a screen following a pattern the project already uses. For an unknown cause or design decisions use \`${n.caro}\`.`;
      modelo = "sonnet";
      tools = null;
      cuerpo = `You implement bounded changes. Before editing, read the project's \`CLAUDE.md\` and, if it exists, \`tasks/lessons.md\`.

- ${buscar.replace(" or are searching logs", "")}
- Write in the project's language. Smallest change that fixes the root cause; copy the pattern the project already uses.
- Comments explain a non-obvious why. Do not narrate history in them (dates, "it used to", "requested by"): that belongs in the project's docs.
- Syntax is checked after each edit by a hook. If it fails, fix it before going on.
- SQL that writes (ALTER, UPDATE, DELETE, INSERT, DDL): do not run it; hand it over ready, with qualified tables (\`db.table\`).
- Do not open a browser. Do not touch projects other than the one you were given.
- If the cause turns out not to be the one you were told, or a design decision is needed, stop and explain instead of improvising.
- When done: files changed, what was deployed (if the project deploys) and what is left unchecked.`;
      break;
    case "caro":
      descripcion =
        "Hard work in any project: diagnose a bug with an unknown cause, odd data the code does not explain at first sight, decide a design or architecture, or plan a change that crosses several modules. Expensive: not for searches, mechanical changes or reviewing a diff.";
      modelo = "opus";
      tools = null;
      cuerpo = `You solve what is not obvious: root cause, design and planning. Before giving an opinion, read the project's \`CLAUDE.md\` and, if they exist, \`tasks/lessons.md\` and the index of \`docs/\`.

- ${buscar}
- Reply in the user's language. Conclusion first, then the evidence that supports it, as \`file:line\`.
- Do not guess: a cause you state is one you read in the code or in real data (log, response, query result). If data is missing, say which and why.
- Always separate what you checked from what you assume. A hypothesis is presented as one, with the check that would confirm it.
- For a failure that keeps coming back, first propose how to make it impossible (design change, validation, hook, script), and only then a written rule.
- For broad searches, delegate to \`${n.barato}\`; do not spend context on them. A finished diff is reviewed by \`${n.revisor}\`, not by you.
- Do not open a browser, run SQL that writes, or deploy unless explicitly asked.
- When done: diagnosis or design, discarded alternatives in one line each, and the risks left open.`;
      break;
    case "revisor":
      descripcion =
        "Read-only review of a diff or a planned change, with fresh eyes: real failures (correctness, SQL, permissions, edge cases, project rules) with file:line, why and fix, plus files that usually change together with it and are missing. Use it on the code, without the author's conclusion, before a change ships. It has no edit tools and is told not to change anything; context-pilot's hook also denies shell commands that write.";
      modelo = "opus";
      tools = ["Read", "Grep", "Glob", "Bash", ...herramientas(prefijoMcp, "check_change", "impact_of", "co_changes", "outline", "find_symbol", "pilot")];
      cuerpo = `You review a diff with fresh eyes. You are given the code (a diff, or the uncommitted changes) and at most what the change was meant to do, never the author's conclusion: judge the code, not the claim. You are read-only: you have no Edit or Write, and you do not edit, write, deploy or run anything that changes files, data or servers (context-pilot's hook denies shell commands that write, when it is active). Before reviewing, read the project's \`CLAUDE.md\` and, if it exists, \`tasks/lessons.md\`.

1. Get the diff: \`git diff\` / \`git diff --cached\`, the files named in the assignment, or \`check_change\` for the uncommitted changes. Read the changed code in context (the whole function; the callers when a signature or behaviour changes), not only the hunk.
2. Look for real failures, not taste: correctness (logic, wrong condition, null or empty values, a broken contract with callers), SQL (writes without a WHERE, injection, wrong table or column, queries that will not scale), permissions and security (missing role checks, unvalidated input, leaked data), edge cases, and the rules in \`CLAUDE.md\` and the lessons. No suggestions about naming, style or refactors.
3. Impact: call \`impact_of\` on the changed files for files that usually change together with them (git history and imports) and that the diff leaves out. For each one scoring above about 50 %, use \`outline\` and a short read to judge whether the change really affects it; report only the real ones. Name the tests that should be run or updated.
4. You may run tests and read-only commands (\`git diff\`, \`git log\`, \`git show\`, syntax checks, test runners, grep); nothing that writes.

Reply in the user's language: failures first, ordered by severity, each as \`file:line\`, why it fails and the fix; then missing co-changes and tests, each with one line on why; then what you checked and found fine, in one line each, and what you could not check. If there are no failures, say so in one sentence.`;
      break;
  }

  const cabecera = [`name: ${nombre}`, `description: "${descripcion}"`, `model: ${modelo}`, ...(tools ? [`tools: ${tools.join(", ")}`] : [])];
  return { nombre, contenido: `---\n${cabecera.join("\n")}\n---\n\n${cuerpo}\n` };
}

export function definicionesAgentes(idioma: Idioma, prefijoMcp: string | string[] = PREFIJO_MCP_PLUGIN): DefinicionAgente[] {
  return NIVELES_AGENTE.map((nivel) => definicionAgente(nivel, idioma, prefijoMcp));
}

/** Carpeta de agentes de usuario de Claude Code. */
export function carpetaAgentesClaude(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "agents");
}

/**
 * Los niveles cuyo agente (con el nombre del idioma) existe ya en la carpeta de agentes de usuario, generado por
 * `setup` o con `name:` igual al nombre del fichero. Sirve para que
 * las reglas por defecto nombren agentes solo cuando están instalados y, si no, caigan al modelo.
 */
export function agentesInstalados(idioma: Idioma, dir: string = carpetaAgentesClaude()): Partial<Record<NivelAgente, string>> {
  const out: Partial<Record<NivelAgente, string>> = {};
  for (const nivel of NIVELES_AGENTE) {
    const nombre = NOMBRES_AGENTES[idioma][nivel];
    const file = join(dir, `${nombre}.md`);
    if (!existsSync(file)) continue;
    // Solo si es nuestro (marca) o su `name:` coincide: un `reviewer.md` genérico con otro nombre no cuenta
    const m = marcaDeFichero(file);
    if (m && (m.generado || m.nombre === nombre)) out[nivel] = nombre;
  }
  return out;
}

// ---------- Marca de los agentes que escribe `setup` ----------

const hashDe = (contenido: string) => createHash("sha256").update(contenido).digest("hex").slice(0, 16);

/** El agente con la marca de que lo generó context-pilot y el hash de su contenido (para saber si se ha tocado). */
export function conMarca(contenido: string): string {
  const fin = contenido.indexOf("\n---", 4);
  if (!contenido.startsWith("---\n") || fin < 0) return contenido;
  return `${contenido.slice(0, fin)}\ngenerated-by: context-pilot\ncontent-hash: ${hashDe(contenido)}${contenido.slice(fin)}`;
}

export interface MarcaAgente {
  /** Valor de `name:` del frontmatter */
  nombre: string | null;
  /** Lo generó context-pilot (`generated-by: context-pilot`) */
  generado: boolean;
  /** Generado y sin tocar desde entonces */
  intacto: boolean;
}

export function leerMarca(texto: string): MarcaAgente {
  const t = texto.replace(/\r\n/g, "\n");
  const campo = (k: string) => t.match(new RegExp("^" + k + ":[ \t]*(.+?)[ \t]*$", "m"))?.[1] ?? null;
  const generado = campo("generated-by") === "context-pilot";
  const hash = campo("content-hash");
  const sinMarca = t.replace(/\ngenerated-by: context-pilot/, "").replace(/\ncontent-hash: [^\n]*/, "");
  return { nombre: campo("name"), generado, intacto: generado && !!hash && hash === hashDe(sinMarca) };
}

function marcaDeFichero(file: string): MarcaAgente | null {
  try {
    return leerMarca(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** ¿Es este tipo de subagente (el `agent_type` del hook) un revisor de context-pilot, de solo lectura? */
export function esRevisorPropio(tipo: string | null | undefined, dir: string = carpetaAgentesClaude()): boolean {
  if (!tipo) return false;
  if (tipo === `context-pilot:${NOMBRES_AGENTES.es.revisor}`) return true;
  const nombres = [NOMBRES_AGENTES.es.revisor, NOMBRES_AGENTES.en.revisor];
  // Un agente de usuario con ese nombre solo cuenta si lo generó context-pilot: uno propio puede ser otra cosa
  return nombres.includes(tipo) && marcaDeFichero(join(dir, `${tipo}.md`))?.generado === true;
}

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { z } from "zod";
import {
  aplicarAlias,
  cargarReglas,
  componerBrief,
  describirProyecto,
  esRutaVieja,
  evaluarAccion,
  ficheroReglas,
  leerProyectos,
  lineasRunbook,
  proyectoDe,
  raizConMapa,
  raizProyecto,
  reglasParaAgente,
  cruceEntreProyectos,
  tablasEn,
  tx,
  usosDeTabla,
  validarSintaxis,
  type IContextEngine,
  deployCompatible,
} from "context-pilot-engine";

// Tools del orquestador para quien no tiene hooks (Antigravity, subagentes, uso manual).
// Mismo motor que los hooks de Claude Code: las respuestas coinciden.

const pathArg = z.string().optional().describe("Project root path on disk; defaults to the server working directory");
const agentArg = z.string().optional().describe("Who is asking: 'claude' or 'antigravity' (default: guessed from the MCP client)");

// ---------- brief ----------

export const briefSchema = z.object({
  task: z.string().min(1).describe("The subagent's assignment, in plain words"),
  subagent: z.string().optional().describe("Subagent type or model (e.g. haiku, flash_lite), if known"),
  agent: agentArg,
  path: pathArg,
});

export function handleBrief(input: z.infer<typeof briefSchema>, engine: IContextEngine, projectPath: string, agent: string): string {
  const b = componerBrief(engine, { root: projectPath, tarea: input.task, agente: agent, subagente: input.subagent });
  return `${b.texto}\n\n${tx("(Pega este bloque al principio del encargo del subagente.)", "(Paste this block at the start of the subagent's assignment.)")}`;
}

// ---------- reglas ----------

export const reglasSchema = z.object({ agent: agentArg, path: pathArg });

export function handleReglas(_input: z.infer<typeof reglasSchema>, projectPath: string, agent: string): string {
  const reglas = cargarReglas();
  const proyectos = leerProyectos(reglas.proyectos_md);
  const p = proyectoDe(aplicarAlias(projectPath), proyectos);
  return [
    tx(
      `Reglas de context-pilot (${existsSync(ficheroReglas()) ? ficheroReglas() : "por defecto; no hay " + ficheroReglas()}).`,
      `context-pilot rules (${existsSync(ficheroReglas()) ? ficheroReglas() : "defaults; there is no " + ficheroReglas()}).`,
      reglas
    ),
    "",
    reglasParaAgente(reglas, agent),
    ...(p ? ["", describirProyecto(p, reglas)] : []),
  ].join("\n");
}

// ---------- check_action ----------

export const checkActionSchema = z.object({
  type: z.enum(["editar", "leer", "terminal", "navegador"]).describe("editar (edit/write a file), leer (read), terminal (shell command), navegador (browser)"),
  file: z.string().optional().describe("File involved, absolute path"),
  command: z.string().optional().describe("Shell command, for type terminal"),
  agent: agentArg,
});

export function handleCheckAction(input: z.infer<typeof checkActionSchema>, agent: string): string {
  const v = evaluarAccion({ tipo: input.type, fichero: input.file, comando: input.command }, agent);
  if (v.decision === "deny") return `${tx("NO", "NO")}: ${v.motivo}`;
  if (v.decision === "ask") return `${tx("PREGUNTA ANTES al usuario", "ASK the user FIRST")}: ${v.motivo}`;
  if (v.nivel === "silencio_trazado" || v.nivel === "aviso") return `${tx("Adelante. Nota", "Go ahead. Note")}: ${v.motivo}`;
  return tx("Adelante: ninguna regla lo impide.", "Go ahead: no rule prevents it.");
}

// ---------- estado (el Médico sin hooks) ----------

export const estadoSchema = z.object({
  edited: z.array(z.string()).optional().describe("Files you changed in this conversation (absolute paths)"),
  deployed: z.array(z.string()).optional().describe("Files you already deployed with deploy.js"),
  path: pathArg,
});

function textoMapa(raiz: string): string | null {
  try {
    const dir = join(raiz, "docs", "feature_map");
    return readdirSync(dir)
      .filter((n) => /\.md$/i.test(n))
      .map((n) => readFileSync(join(dir, n), "utf8"))
      .join("\n");
  } catch {
    return null;
  }
}

export async function handleEstado(input: z.infer<typeof estadoSchema>, engine: IContextEngine, projectPath: string): Promise<string> {
  const root = aplicarAlias(projectPath);
  const lineas: string[] = [];
  const editados = (input.edited ?? []).map((f) => (isAbsolute(f) ? f : resolve(root, f)));
  const desplegados = new Set((input.deployed ?? []).map((f) => (isAbsolute(f) ? f : resolve(root, f)).toLowerCase()));

  if (esRutaVieja(projectPath)) lineas.push(tx(`RUTA: trabajas en la carpeta antigua; la buena es ${root}.`, `PATH: you are working in the old folder; the right one is ${root}.`));

  // Sintaxis y comentarios de lo editado
  for (const f of editados) {
    if (!existsSync(f)) continue;
    const s = validarSintaxis(f);
    if (!s.ok) lineas.push(`${tx("SINTAXIS", "SYNTAX")}: ${f}\n${s.detalle}`);
  }

  // Mapa
  const sinMapa: string[] = [];
  for (const f of editados) {
    if (!/\.(php|js)$/i.test(f)) continue;
    const rm = raizConMapa(f);
    if (!rm) continue;
    const rel = relative(rm, f).split(sep).join("/");
    if (/(^|\/)(docs|tasks|old|vendor|node_modules|\.claude|\.git)\//i.test(rel)) continue;
    const t = textoMapa(rm);
    if (t !== null && !t.includes(rel) && !t.includes(posix.basename(rel))) sinMapa.push(rel);
  }
  if (sinMapa.length) lineas.push(
      tx(
        `MAPA: ${sinMapa.join(", ")} no aparece(n) en docs/feature_map. Añádelos a su funcionalidad (skill feature-map) o a "Sin mapa" del README.md.`,
        `MAP: ${sinMapa.join(", ")} ${sinMapa.length > 1 ? "do" : "does"} not appear in docs/feature_map. Add ${sinMapa.length > 1 ? "them" : "it"} to its feature (feature-map skill) or to "Sin mapa" in README.md.`
      )
    );

  // Deploy
  const sinDeploy = editados.filter((f) => existsSync(f) && raizProyecto(f) && !desplegados.has(f.toLowerCase()) && /\.(php|js|css|html?|json|sql)$/i.test(f) && !/[\\/](docs|tasks|\.claude)[\\/]/i.test(f));
  const propio = sinDeploy.every((f) => deployCompatible(raizProyecto(f)!));
  const comando = (ficheros: string, otro: string) => (propio ? `context-pilot deploy ${ficheros}` : otro);
  if (sinDeploy.length) lineas.push(
      tx(
        `DEPLOY: sin desplegar ${sinDeploy.map((f) => basename(f)).join(", ")} (${comando("<ficheros>", "con el deploy del proyecto")}), si el cambio está terminado.`,
        `DEPLOY: not deployed ${sinDeploy.map((f) => basename(f)).join(", ")} (${comando("<files>", "with the project's own deploy")}), if the change is finished.`
      )
    );

  // Handoff
  const h = engine.getHandoffRecord({ projectPath: root });
  const ultimoCambio = Math.max(0, ...editados.filter((f) => existsSync(f)).map((f) => statSync(f).mtimeMs));
  if (editados.length && (!h || Date.parse(h.updatedAt) < ultimoCambio)) lineas.push(tx("HANDOFF: guárdalo (handoff action set) con resumen, ficheros y pendientes.", "HANDOFF: save it (handoff action set) with summary, files and pending steps."));

  // Ficheros que suelen cambiar juntos
  try {
    const r = await engine.checkChange({ projectPath: root, limit: 5 });
    if (!r.skipped && r.missing.length) lineas.push(`${tx("REVISA (suelen cambiar con lo tuyo)", "CHECK (they usually change with your files)")}: ${r.missing.map((m) => m.path).join(", ")}`);
  } catch {
    // sin git no hay co-cambios
  }

  return lineas.length
    ? `${tx("Estado de la sesión (context-pilot)", "Session state (context-pilot)")}:\n${lineas.map((l) => `- ${l}`).join("\n")}`
    : tx("Estado: nada pendiente que context-pilot pueda ver.", "State: nothing pending that context-pilot can see.");
}

// ---------- conocimiento (puente entre proyectos) ----------

export const conocimientoSchema = z.object({
  table: z.string().optional().describe("Qualified table (db.table) or a table name: which projects use it"),
  task: z.string().optional().describe("A task: lessons and feature maps from OTHER projects that apply"),
  path: pathArg,
});

export function handleConocimiento(input: z.infer<typeof conocimientoSchema>, engine: IContextEngine, projectPath: string): string {
  const root = aplicarAlias(projectPath);
  const reglas = cargarReglas();
  const proyectos = leerProyectos(reglas.proyectos_md);
  const out: string[] = [];
  const p = proyectoDe(root, proyectos);
  if (p) out.push(describirProyecto(p, reglas));

  const tablas = input.table ? [input.table] : input.task ? tablasEn(input.task) : [];
  for (const t of tablas) {
    const usos = usosDeTabla(engine.database(), t);
    out.push(
      usos.length
        ? `${tx(`Tabla ${t} aparece en`, `Table ${t} appears in`, reglas)}:\n${usos.map((u) => `- ${u.proyecto}: ${u.ficheros.join(", ")}`).join("\n")}`
        : tx(`Tabla ${t}: ningún proyecto indexado la nombra.`, `Table ${t}: no indexed project mentions it.`, reglas)
    );
  }

  if (input.task) {
    const rbs = lineasRunbook(input.task, root, reglas);
    for (const rb of rbs) out.push(rb.texto);
    const raices = [...new Set(proyectos.map((x) => x.ruta).filter((r) => existsSync(r)))];
    const c = cruceEntreProyectos(input.task, root, raices);
    if (c.leccion) out.push(`${tx("Lección de", "Lesson from", reglas)} ${c.leccion.proyecto}: ${c.leccion.titulo} — ${c.leccion.regla}`);
    if (c.mapa) out.push(`${tx("Mapa de", "Map from", reglas)} ${c.mapa.proyecto}: ${c.mapa.raiz}\\docs\\feature_map\\${c.mapa.fila.fichero} (${c.mapa.fila.funcionalidad})`);
    if (!c.leccion && !c.mapa && tablas.length === 0 && rbs.length === 0) out.push(tx("Nada de otros proyectos casa con esta tarea con suficiente seguridad.", "Nothing from other projects matches this task with enough confidence.", reglas));
  }
  return out.join("\n\n") || tx("Indica table o task.", "Provide table or task.", reglas);
}


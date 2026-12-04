import { spawnSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { isAbsolute, resolve } from "path";
import {
  aplicarAlias,
  cargarReglas,
  clasificar,
  componerBrief,
  contarCodigo,
  MIN_FICHEROS_MAPA,
  textoPendientes,
  contextoInicial,
  ContextEngine,
  esRutaVieja,
  filtrarDichos,
  lineaRuta,
  lineasRunbook,
  userWords,
  raizProyecto,
  revisarCierre,
  revisarSesion,
  tokensDeContexto,
  tx,
  type Hallazgo,
} from "context-pilot-engine";
import { editedPaths, toolCallsOf } from "./trace.js";
import {
  cargarEstado,
  contexto,
  guardarEstado,
  leerEntrada,
  responderLigero,
  EVENTOS_LIGEROS,
  type Decision,
  type Entrada,
  type EstadoOrq,
  type EventoOrq,
} from "./orquestador-ligero.js";

// El orquestador en los hooks, parte que necesita el motor: brief de subagentes (subagent-start), su recogida
// (subagent-stop), y lo que la Guía y el Médico suman a `on prompt` y `on stop`. Pre y post están en
// orquestador-ligero.ts. Nunca se interpone por un fallo propio.

export { EVENTOS_ORQ, type EventoOrq } from "./orquestador-ligero.js";

// ---------- Raíz del proyecto ----------

export function raizDe(desde: string | null): string | null {
  if (!desde) return null;
  const d = aplicarAlias(desde);
  const deploy = raizProyecto(d);
  if (deploy) return deploy;
  const g = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: existsSync(d) ? d : undefined, encoding: "utf8" });
  if (g.status === 0 && g.stdout.trim()) return resolve(g.stdout.trim());
  let engine: ContextEngine | null = null;
  try {
    engine = new ContextEngine();
    return engine.projectRootFor(d);
  } catch {
    return null;
  } finally {
    engine?.close();
  }
}

/** Inicio de sesión: índice del feature map y lecciones del proyecto. */
function sesionInicio(e: Entrada, agente: string): Decision {
  const root = raizDe(e.cwd);
  if (!root) {
    // Carpeta con código pero sin git ni índice: sin indexar no hay mapa de código ni nada de lo demás
    const reglas = cargarReglas();
    if (!e.cwd || reglas.medico.indice_ausente === "apagado" || contarCodigo(e.cwd) < MIN_FICHEROS_MAPA) return { dicho: false, motivo: "sin proyecto" };
    const texto = textoPendientes([
      {
        clave: "indice_ausente",
        modo: "proponer",
        texto: tx(
          "Índice de código: esta carpeta no es un repositorio git ni está indexada, así que context-pilot no puede guiar. Propón indexarla con la herramienta index_project (path = esta carpeta).",
          "Code index: this folder is not a git repository nor indexed, so context-pilot cannot guide. Propose indexing it with the index_project tool (path = this folder).",
          reglas
        ),
      },
    ], reglas);
    return { stdout: contexto(agente, "session-start", texto), dicho: true, motivo: "inicio:pendiente:indice_ausente", proyecto: e.cwd };
  }
  const i = contextoInicial(root);
  if (!i) return { dicho: false, motivo: "sin mapa ni lecciones", proyecto: root };
  return { stdout: contexto(agente, "session-start", i.texto), dicho: true, motivo: i.pendientes ? `inicio:pendiente:${i.pendientes.join(",")}` : "inicio", ficheros: i.ficheros, proyecto: root };
}

/** Inicio de subagente: el brief con el encargo que le dio el principal. */
function subagenteInicio(e: Entrada, agente: string, estado: EstadoOrq): Decision {
  const i = estado.encargos.findIndex((x) => !e.tipoSubagente || !x.tipo || x.tipo === e.tipoSubagente);
  const encargo = i >= 0 ? estado.encargos.splice(i, 1)[0] : null;
  const root = raizDe(e.cwd);
  if (!root) return { dicho: false, motivo: "sin proyecto" };
  let engine: ContextEngine | null = null;
  try {
    engine = new ContextEngine();
    const b = componerBrief(engine, { root, tarea: encargo?.prompt ?? "", agente, subagente: e.tipoSubagente ?? undefined });
    return { stdout: contexto(agente, "subagent-start", b.texto), dicho: true, motivo: encargo ? "brief" : "brief sin encargo", ficheros: b.ficheros, proyecto: root };
  } finally {
    engine?.close();
  }
}

/** Fin de subagente: ¿editó en la carpeta vieja? Y una nota en el handoff con lo que tocó. */
function subagenteFin(e: Entrada, agente: string): Decision {
  if (e.stopActivo || !e.transcriptSubagente || !existsSync(e.transcriptSubagente)) return { dicho: false, motivo: "sin transcript del subagente" };
  const editados = editedPaths(toolCallsOf(readFileSync(e.transcriptSubagente, "utf8"))).map((f) => (isAbsolute(f) ? f : resolve(e.cwd ?? ".", f)));
  if (!editados.length) return { dicho: false, motivo: "el subagente no editó" };
  const viejos = editados.filter((f) => esRutaVieja(f));
  const root = raizDe(e.cwd);
  if (root) {
    let engine: ContextEngine | null = null;
    try {
      engine = new ContextEngine();
      const resumen = (e.ultimoMensaje ?? "").replace(/\s+/g, " ").slice(0, 300);
      const reglas = cargarReglas();
      engine.addHandoffNote({
        projectPath: root,
        agent: `${agente}/${e.tipoSubagente ?? tx("subagente", "subagent", reglas)}`,
        text: `${tx("Editó", "Edited", reglas)} ${editados.slice(0, 8).join(", ")}${resumen ? `. ${resumen}` : ""}`,
      });
    } catch {
      // la nota es un extra
    } finally {
      engine?.close();
    }
  }
  if (!viejos.length) return { dicho: false, motivo: "nota en handoff", ficheros: editados, proyecto: root };
  const motivo = tx(
    `Has editado en la carpeta antigua (no sincroniza): ${viejos.join(", ")}. Repite esos cambios en la ruta buena (${aplicarAlias(viejos[0])}) y devuelve las rutas correctas.`,
    `You edited in the old folder (it does not sync): ${viejos.join(", ")}. Redo those changes in the right path (${aplicarAlias(viejos[0])}) and return the correct paths.`
  );
  return {
    stdout: agente === "antigravity" ? contexto(agente, "subagent-stop", motivo) : JSON.stringify({ decision: "block", reason: motivo }),
    dicho: true,
    motivo: "ruta_vieja en subagente",
    ficheros: viejos,
    proyecto: root,
  };
}

export async function responderOrquestador(evento: EventoOrq, raw: string, agente: string): Promise<Decision> {
  if (EVENTOS_LIGEROS.includes(evento)) return responderLigero(evento, raw, agente);
  const e = leerEntrada(raw);
  const estado = cargarEstado(e.sesion);
  if (evento === "session-start") return sesionInicio(e, agente);
  const d = evento === "subagent-start" ? subagenteInicio(e, agente, estado) : subagenteFin(e, agente);
  guardarEstado(e.sesion, estado);
  return d;
}

// ---------- Prompt y cierre (se suman a lo que ya dice `on prompt` / `on stop`) ----------

export interface ExtraPrompt {
  /** Rechazar el mensaje (sesión larga, una vez) */
  bloquear?: string;
  /** Para el usuario */
  aviso?: string;
  /** Para el modelo */
  contexto: string[];
  motivos: string[];
}

export function extraPrompt(raw: string, root: string | null, agente: string, esTarea: boolean): ExtraPrompt {
  const e = leerEntrada(raw);
  const out: ExtraPrompt = { contexto: [], motivos: [] };
  const estado = cargarEstado(e.sesion);
  if (e.transcript && existsSync(e.transcript)) {
    try {
      const s = revisarSesion(tokensDeContexto(e.transcript), estado.medico);
      if (s?.bloquear) out.bloquear = s.mensaje;
      else if (s) {
        out.aviso = s.mensaje;
        out.contexto.push(s.contexto);
      }
      if (s) out.motivos.push(s.bloquear ? "sesion_larga:bloqueo" : "sesion_larga:aviso");
    } catch {
      // sin transcript legible no se mide
    }
  }
  if (esTarea && e.prompt) {
    const r = lineaRuta(userWords(e.prompt), { root: root ?? undefined, agente });
    if (r) {
      out.contexto.push(r.texto);
      out.motivos.push(`ruta:${r.tipo ?? "-"}:${r.mapa ?? "-"}`);
    }
  }
  // Los runbooks no dependen de que el prompt sea una tarea de código: una incidencia suele
  // contarse en una frase corta ("le sale AADSTS50105") que el filtro de tareas descarta.
  if (e.prompt) {
    let runbookCasado = false;
    for (const rb of lineasRunbook(userWords(e.prompt), root ?? undefined)) {
      out.contexto.push(rb.texto);
      out.motivos.push(`runbook:${rb.ruta}`);
      runbookCasado = true;
    }
    // Al cerrar, el Médico sugiere un runbook si esta petición era una incidencia, se editó código después y ninguno casó.
    // "incidencia" es el tipo reservado de la guía para esto: si tu guía lo renombra, el aviso no se da.
    if (clasificar(userWords(e.prompt))?.tipo === "incidencia") {
      estado.medico.incidencia = { edicionesAntes: estado.medico.edicionesCodigo ?? 0, runbook: runbookCasado };
    }
  }
  if (root && esRutaVieja(e.cwd ?? root)) {
    out.contexto.push(
      tx(
        `La carpeta de trabajo es la antigua (no sincroniza). Trabaja en ${aplicarAlias(e.cwd ?? root)}.`,
        `The working folder is the old one (it does not sync). Work in ${aplicarAlias(e.cwd ?? root)}.`
      )
    );
    out.motivos.push("ruta_vieja");
  }
  guardarEstado(e.sesion, estado);
  return out;
}

export function extraCierre(raw: string): { texto: string | null; trazados: Hallazgo[] } {
  const e = leerEntrada(raw);
  if (e.stopActivo) return { texto: null, trazados: [] };
  const estado = cargarEstado(e.sesion);
  const todos = revisarCierre(estado.medico);
  const decir = filtrarDichos(estado.medico, todos);
  guardarEstado(e.sesion, estado);
  return { texto: decir.length ? decir.map((h) => h.texto).join("\n\n") : null, trazados: todos.filter((h) => !decir.includes(h)) };
}


import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { isAbsolute, join, resolve } from "path";
import {
  avisoComentarios,
  comandoDeEscritura,
  comentariosQueNarran,
  copiarAntesDeEditar,
  ESTADO_MEDICO_VACIO,
  esEdicion,
  esRevisorPropio,
  evaluarAccion,
  filtrarDichos,
  registrar,
  tx,
  validarSintaxis,
  type Accion,
  type EstadoMedico,
} from "context-pilot-engine/orquestador";

// Parte ligera del orquestador: Policía (pre) y Médico (post). Corre en cada llamada a herramienta, así que
// no carga el motor (SQLite, tree-sitter): solo reglas, regex y ficheros.

export type EventoOrq = "pre" | "post" | "post-fallo" | "subagent-start" | "subagent-stop" | "session-start";
export const EVENTOS_ORQ: EventoOrq[] = ["pre", "post", "post-fallo", "subagent-start", "subagent-stop", "session-start"];
export const EVENTOS_LIGEROS: EventoOrq[] = ["pre", "post", "post-fallo"];

/** Lo que el orquestador dejó en la traza: qué regla habló o calló y por qué */
export interface Decision {
  stdout?: string;
  /** Con exitCode 2, Claude Code devuelve stderr al modelo (sintaxis rota: hay que corregir antes de seguir) */
  stderr?: string;
  exitCode?: number;
  dicho: boolean;
  /** regla o motivo, para la traza */
  motivo: string;
  ficheros?: string[];
  /** El texto para el modelo, sin el formato del agente (para juntarlo con otros) */
  texto?: string;
  proyecto?: string | null;
}

// ---------- Entrada normalizada (Claude Code y Antigravity) ----------

export interface Entrada {
  sesion: string;
  agenteId: string | null;
  tipoSubagente: string | null;
  cwd: string | null;
  prompt: string | null;
  herramienta: string;
  entrada: Record<string, unknown>;
  salida: string;
  fallo: boolean;
  stopActivo: boolean;
  transcript: string | null;
  transcriptSubagente: string | null;
  ultimoMensaje: string | null;
  /** tool_response.type de Write ("create" | "update"): en una reescritura no se sabe qué comentarios son nuevos */
  tipoRespuesta: string | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const txt = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function leerEntrada(raw: string): Entrada {
  let j: Record<string, unknown> = {};
  try {
    j = obj(JSON.parse(raw || "{}"));
  } catch {
    j = {};
  }
  const tc = obj(j.toolCall);
  const resp = j.tool_response ?? j.toolResponse ?? j.result ?? "";
  const salida = typeof resp === "string" ? resp : [obj(resp).stdout, obj(resp).stderr, obj(resp).output].filter((x) => typeof x === "string").join("\n") || JSON.stringify(resp);
  return {
    sesion: txt(j.session_id) ?? txt(j.conversationId) ?? txt(j.sessionId) ?? "default",
    agenteId: txt(j.agent_id),
    tipoSubagente: txt(j.agent_type),
    cwd: txt(j.cwd) ?? (Array.isArray(j.workspacePaths) ? txt(j.workspacePaths[0]) : null),
    prompt: txt(j.prompt) ?? txt(j.userPrompt),
    herramienta: txt(j.tool_name) ?? txt(tc.name) ?? "",
    entrada: obj(j.tool_input ?? tc.args),
    salida: `${salida}${txt(j.error) ? `\n${j.error}` : ""}`,
    fallo: !!j.error || j.hook_event_name === "PostToolUseFailure" || obj(resp).interrupted === true,
    stopActivo: j.stop_hook_active === true || (typeof j.executionNum === "number" && j.executionNum > 0),
    transcript: txt(j.transcript_path),
    transcriptSubagente: txt(j.agent_transcript_path),
    ultimoMensaje: txt(j.last_assistant_message),
    tipoRespuesta: txt(obj(resp).type),
  };
}

// ---------- Estado por sesión ----------

export interface Encargo {
  tipo: string | null;
  prompt: string;
  ts: number;
}

export interface EstadoOrq {
  medico: EstadoMedico;
  encargos: Encargo[];
}

const dirEstado = join(tmpdir(), "context-pilot");
const ficheroEstado = (sesion: string) => join(dirEstado, `orq-${sesion.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "default"}.json`);

const esperar = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function cargarEstado(sesion: string): EstadoOrq {
  const f = ficheroEstado(sesion);
  // Dos hooks pueden coincidir: un JSON a medio escribir se vuelve a leer antes de dar el estado por perdido
  for (let intento = 0; intento < 3; intento++) {
    if (!existsSync(f)) break;
    try {
      const e = JSON.parse(readFileSync(f, "utf8")) as Partial<EstadoOrq>;
      return { medico: { ...structuredClone(ESTADO_MEDICO_VACIO), ...(e.medico ?? {}) }, encargos: e.encargos ?? [] };
    } catch {
      esperar(15);
    }
  }
  return { medico: structuredClone(ESTADO_MEDICO_VACIO), encargos: [] };
}

export function guardarEstado(sesion: string, e: EstadoOrq): void {
  const f = ficheroEstado(sesion);
  const tmp = `${f}.${process.pid}.tmp`;
  try {
    mkdirSync(dirEstado, { recursive: true });
    // Escritura atómica: quien lea ve el estado entero anterior o el nuevo, nunca la mitad
    writeFileSync(tmp, JSON.stringify(e));
    renameSync(tmp, f);
  } catch {
    // sin estado, como mucho se repite algo
  }
}

// ---------- Salidas por agente ----------

export function salidaClaude(evento: string, extra: Record<string, unknown>): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: evento, ...extra } });
}

export const EVENTO_CLAUDE: Record<EventoOrq, string> = {
  pre: "PreToolUse",
  post: "PostToolUse",
  "post-fallo": "PostToolUseFailure",
  "subagent-start": "SubagentStart",
  "subagent-stop": "SubagentStop",
  "session-start": "SessionStart",
};

export const contexto = (agente: string, evento: EventoOrq, texto: string): string =>
  agente === "antigravity"
    ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: texto } }] })
    : salidaClaude(EVENTO_CLAUDE[evento], { additionalContext: texto });

// ---------- Policía (pre) ----------

function accionDe(e: Entrada): Accion | null {
  const h = e.herramienta;
  const f = [e.entrada.file_path, e.entrada.notebook_path, e.entrada.Path, e.entrada.TargetFile, e.entrada.AbsolutePath, e.entrada.path].find(
    (v): v is string => typeof v === "string" && !!v
  );
  if (esEdicion(h)) return { tipo: "editar", fichero: f };
  if (/^(Read|read_file|view_file|view_file_outline|view_code_item|list_dir|find_by_name)$/.test(h)) return { tipo: "leer", fichero: f };
  if (/^(Grep|Glob|grep_search)$/.test(h)) return { tipo: "leer", fichero: [e.entrada.path, e.entrada.pattern, e.entrada.SearchPath].filter((x) => typeof x === "string").join(" ") };
  if (/^(Bash|PowerShell|run_command)$/.test(h)) return { tipo: "terminal", comando: String(e.entrada.command ?? e.entrada.CommandLine ?? "") };
  if (/browser|navigate|computer|Claude_Browser|claude-in-chrome/i.test(h)) return { tipo: "navegador", comando: h };
  return null;
}

function policia(e: Entrada, agente: string): Decision {
  const a = accionDe(e);
  if (!a) return { dicho: false, motivo: "sin regla para esta herramienta" };
  // El revisor es de solo lectura: lo que escriba (editar, o un comando que escribe) se deniega
  if (agente !== "antigravity" && esRevisorPropio(e.tipoSubagente) && (a.tipo === "editar" || (a.tipo === "terminal" && comandoDeEscritura(a.comando ?? "")))) {
    const motivo = tx(
      "El revisor es de solo lectura: no edita ficheros ni ejecuta comandos que escriben. Devuelve el fallo con fichero:línea y arreglo, y que lo aplique quien hizo el cambio.",
      "The reviewer is read-only: it does not edit files or run commands that write. Report the failure with file:line and a fix, and let whoever made the change apply it."
    );
    return { stdout: salidaClaude("PreToolUse", { permissionDecision: "deny", permissionDecisionReason: motivo }), dicho: true, motivo: "policia:revisor_solo_lectura" };
  }
  const v = evaluarAccion(a, agente);
  if (v.decision) {
    const stdout =
      agente === "antigravity"
        ? JSON.stringify({ decision: v.decision, reason: v.motivo })
        : salidaClaude("PreToolUse", { permissionDecision: v.decision, permissionDecisionReason: v.motivo });
    return { stdout, dicho: true, motivo: `policia:${v.regla}` };
  }
  // Copia previa a editar (efecto, nunca bloquea)
  if (a.tipo === "editar" && a.fichero) copiarAntesDeEditar(isAbsolute(a.fichero) ? a.fichero : resolve(e.cwd ?? ".", a.fichero));
  return { dicho: false, motivo: v.regla ? `policia:${v.regla}:${v.nivel}` : "policia: nada" };
}

// ---------- Eventos ----------

/** Pre: guarda el encargo de un subagente (para su brief) y aplica la Policía. */
export function pre(e: Entrada, agente: string, estado: EstadoOrq): Decision {
  if (/^(Agent|Task)$/.test(e.herramienta)) {
    const prompt = String(e.entrada.prompt ?? e.entrada.description ?? "");
    if (prompt) {
      estado.encargos = [...estado.encargos.filter((x) => Date.now() - x.ts < 10 * 60_000), { tipo: txt(e.entrada.subagent_type), prompt, ts: Date.now() }].slice(-10);
    }
    return { dicho: false, motivo: "encargo guardado para el brief" };
  }
  return policia(e, agente);
}

/** Tras una herramienta: el Médico apunta; en Antigravity además sintaxis y comentarios (en Claude lo hacen sus hooks). */
export function post(e: Entrada, agente: string, estado: EstadoOrq, fallo: boolean): Decision {
  const h = registrar(estado.medico, { herramienta: e.herramienta, entrada: e.entrada, salida: e.salida, fallo: fallo || e.fallo, cwd: e.cwd });
  const textos: string[] = [];
  if (h) for (const x of filtrarDichos(estado.medico, [h])) textos.push(x.texto);
  let sintaxisRota = false;
  if (esEdicion(e.herramienta) && !(fallo || e.fallo)) {
    const crudo = String(e.entrada.file_path ?? e.entrada.Path ?? e.entrada.TargetFile ?? "");
    const f = crudo && !isAbsolute(crudo) ? resolve(e.cwd ?? ".", crudo) : crudo;
    if (f && existsSync(f)) {
      // Sintaxis: como sintaxis.js, el error vuelve al modelo y hay que corregirlo antes de seguir
      if (/^(Edit|Write|MultiEdit|edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content)$/.test(e.herramienta)) {
        const s = validarSintaxis(f);
        if (!s.ok) {
          sintaxisRota = true;
          textos.unshift(
            tx(
              `ERROR DE SINTAXIS en ${f}\n${s.detalle}\nCorrígelo antes de continuar o desplegar.`,
              `SYNTAX ERROR in ${f}\n${s.detalle}\nFix it before continuing or deploying.`
            )
          );
        }
      }
      // Comentarios que narran historia: como comentarios.js, solo lo nuevo y solo avisa
      let nuevo = "";
      let viejo = "";
      if (e.herramienta === "Write") {
        if (e.tipoRespuesta === "create") nuevo = String(e.entrada.content ?? "");
      } else if (e.herramienta === "Edit" || e.herramienta === "MultiEdit") {
        const eds = Array.isArray(e.entrada.edits) ? (e.entrada.edits as Array<Record<string, unknown>>) : [e.entrada];
        nuevo = eds.map((x) => String(x.new_string ?? "")).join("\n");
        viejo = eds.map((x) => String(x.old_string ?? "")).join("\n");
      } else {
        nuevo = String(e.entrada.Replacement ?? e.entrada.ReplacementContent ?? e.entrada.Content ?? e.entrada.CodeContent ?? "");
        viejo = String(e.entrada.Target ?? e.entrada.TargetContent ?? "");
      }
      const hall = nuevo ? comentariosQueNarran(f, nuevo, viejo) : [];
      if (hall.length) textos.push(avisoComentarios(f, hall));
    }
  }
  if (sintaxisRota && agente !== "antigravity") {
    return { stderr: textos.join("\n\n"), exitCode: 2, dicho: true, motivo: "policia:sintaxis" };
  }
  const motivo = h ? `medico:${h.regla}:${h.nivel}` : "medico: nada";
  if (!textos.length) return { dicho: false, motivo };
  return { stdout: contexto(agente, fallo ? "post-fallo" : "post", textos.join("\n\n")), texto: textos.join("\n\n"), dicho: true, motivo };
}


/** pre / post / post-fallo, con su estado de sesión. */
export function responderLigero(evento: EventoOrq, raw: string, agente: string): Decision {
  const e = leerEntrada(raw);
  const estado = cargarEstado(e.sesion);
  const d = evento === "pre" ? pre(e, agente, estado) : post(e, agente, estado, evento === "post-fallo");
  guardarEstado(e.sesion, estado);
  return d;
}

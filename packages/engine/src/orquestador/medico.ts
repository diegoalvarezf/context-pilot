import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "fs";
import { dirname, extname, join, posix, relative, resolve, sep } from "path";
import { cargarReglas, tx, type Nivel, type Reglas } from "./reglas.js";
import { raizProyecto } from "./policia.js";
import { deployCompatible } from "./despliegue.js";

// Médico: qué va mal en la sesión. Absorbe sesion_larga.js y mapa_pendiente.js y añade comandos que fallan
// en bucle, deploys olvidados y handoff sin guardar. Todo con estado por sesión y cada aviso una sola vez.

export interface EstadoMedico {
  /** comando normalizado → fallos seguidos */
  fallos: Record<string, number>;
  /** ruta absoluta → ms de la última edición sin deploy posterior */
  sinDeploy: Record<string, number>;
  mapaPendiente: Array<{ raiz: string; rel: string }>;
  editados: string[];
  handoffGuardado: boolean;
  /** Claves de lo que ya se dijo (regla:objeto) */
  dichos: string[];
  sesionBloqueada?: boolean;
  /** Ediciones de código hechas en la sesión (cada llamada cuenta) */
  edicionesCodigo?: number;
  /** Algún deploy.js subió ficheros bien (señal de que el trabajo se da por terminado) */
  desplegado?: boolean;
  /** La última petición clasificada como incidencia: desde cuándo se edita y si ya hay runbook (casado o escrito) */
  incidencia?: { edicionesAntes: number; runbook: boolean };
}

export const ESTADO_MEDICO_VACIO: EstadoMedico = { fallos: {}, sinDeploy: {}, mapaPendiente: [], editados: [], handoffGuardado: false, dichos: [] };

export interface Hallazgo {
  regla: "sintaxis" | "deploy_olvidado" | "mapa_pendiente" | "bucle" | "handoff_sin_guardar" | "runbook_pendiente" | "sesion_larga";
  nivel: Nivel;
  texto: string;
  /** Para decir cada cosa una vez */
  clave: string;
}

const PRIORIDAD: Hallazgo["regla"][] = ["sintaxis", "deploy_olvidado", "mapa_pendiente", "bucle", "handoff_sin_guardar", "runbook_pendiente", "sesion_larga"];

// ---------- Sesión larga ----------

const COLA = 4 * 1024 * 1024;

/** Tokens de entrada de la última respuesta del chat principal (no de subagentes). */
export function tokensDeContexto(transcript: string): number {
  const tam = statSync(transcript).size;
  const desde = Math.max(0, tam - COLA);
  const buf = Buffer.alloc(tam - desde);
  const fd = openSync(transcript, "r");
  try {
    readSync(fd, buf, 0, buf.length, desde);
  } finally {
    closeSync(fd);
  }
  const lineas = buf.toString("utf8").split("\n");
  for (let i = lineas.length - 1; i >= 0; i--) {
    if (!lineas[i].includes('"usage"')) continue;
    try {
      const j = JSON.parse(lineas[i]);
      if (j.type !== "assistant" || j.isSidechain || !j.message?.usage) continue;
      const u = j.message.usage;
      return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    } catch {
      continue;
    }
  }
  return 0;
}

export interface AvisoSesion {
  bloquear: boolean;
  /** Para el usuario */
  mensaje: string;
  /** Para el modelo */
  contexto: string;
}

export function revisarSesion(tokens: number, estado: EstadoMedico, reglas: Reglas = cargarReglas()): AvisoSesion | null {
  const m = reglas.medico;
  if (m.sesion_larga === "apagado" || m.sesion_larga === "silencio_trazado" || tokens < m.sesion_aviso) return null;
  const k = `${Math.round(tokens / 1000)}k`;
  const consejo = tx(
    "Guarda el handoff de context-pilot y abre una sesión nueva para la siguiente tarea, o usa /compact si sigues con la misma.",
    "Save the context-pilot handoff and open a new session for the next task, or use /compact if you stay in this one.",
    reglas
  );
  if (tokens >= m.sesion_bloqueo && m.sesion_larga === "bloqueo_unico" && !estado.sesionBloqueada) {
    estado.sesionBloqueada = true;
    return {
      bloquear: true,
      mensaje: tx(
        `Sesión con ${k} tokens de contexto: cada mensaje ya es muy caro. ${consejo} Si quieres seguir aquí igualmente, reenvía el mensaje.`,
        `Session with ${k} tokens of context: every message is now very expensive. ${consejo} If you want to carry on here anyway, resend the message.`,
        reglas
      ),
      contexto: "",
    };
  }
  // El aviso es una recomendación: se dice una vez al pasar cada umbral, no en cada mensaje; seguir lo decide el usuario
  const clave = tokens >= m.sesion_bloqueo ? "sesion:limite" : "sesion:aviso";
  if (estado.dichos.includes(clave)) return null;
  estado.dichos.push(clave);
  return {
    bloquear: false,
    mensaje: tx(`Sesión larga: ${k} tokens de contexto. ${consejo}`, `Long session: ${k} tokens of context. ${consejo}`, reglas),
    contexto: tx(
      `La sesión lleva ${k} tokens de contexto. Al terminar la tarea en curso, guarda el handoff (context-pilot, action set) y menciona una vez al usuario que puede abrir una sesión nueva o usar /compact; si decide seguir, no lo repitas.`,
      `The session is at ${k} tokens of context. When the current task is done, save the handoff (context-pilot, action set) and mention once to the user that they can open a new session or use /compact; if they decide to continue, do not repeat it.`,
      reglas
    ),
  };
}

// ---------- Registro tras cada herramienta ----------

const EXCLUIR_MAPA = /(^|\/)(docs|tasks|old|vendor|node_modules|\.claude|\.git|TAREAS)\/|-MO-|\.min\.js$/i;
const DESPLEGABLE = /\.(php|js|css|html?|json|sql)$/i;
const NO_DESPLEGABLE = /(^|\/)(docs|tasks|\.claude|\.git|node_modules)\//i;

export function raizConMapa(fichero: string): string | null {
  let dir = dirname(resolve(fichero));
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, "docs", "feature_map"))) return dir;
    const arriba = dirname(dir);
    if (arriba === dir) break;
    dir = arriba;
  }
  return null;
}

function textoMapa(raiz: string): string | null {
  const dir = join(raiz, "docs", "feature_map");
  try {
    return readdirSync(dir)
      .filter((n) => /\.md$/i.test(n))
      .map((n) => readFileSync(join(dir, n), "utf8"))
      .join("\n");
  } catch {
    return null;
  }
}

const nombrado = (texto: string, rel: string) => texto.includes(rel) || texto.includes(posix.basename(rel));

function anotarMapa(estado: EstadoMedico, raiz: string, rel: string): void {
  if (!/\.(php|js)$/i.test(rel) || EXCLUIR_MAPA.test(rel)) return;
  const texto = textoMapa(raiz);
  if (texto === null || nombrado(texto, rel)) return;
  if (!estado.mapaPendiente.some((p) => p.raiz === raiz && p.rel === rel)) estado.mapaPendiente.push({ raiz, rel });
}

const normalizarComando = (c: string) => c.replace(/\s+/g, " ").trim().slice(0, 300);

export interface LlamadaHerramienta {
  herramienta: string;
  entrada: Record<string, unknown>;
  /** Texto de la respuesta (stdout+stderr, o el JSON) */
  salida: string;
  /** La herramienta falló (PostToolUseFailure, exit ≠ 0, error) */
  fallo: boolean;
  cwd: string | null;
  ahora?: number;
}

const ficheroDe = (e: Record<string, unknown>) =>
  [e.file_path, e.notebook_path, e.path, e.Path, e.TargetFile, e.AbsolutePath].find((v): v is string => typeof v === "string" && v.length > 0) ?? null;

export const esEdicion = (h: string) => /^(Edit|Write|MultiEdit|NotebookEdit|edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content)$/.test(h);
export const esTerminal = (h: string) => /^(Bash|PowerShell|run_command)$/.test(h);
const comandoDe = (e: Record<string, unknown>) => String(e.command ?? e.CommandLine ?? "");

/** Actualiza el estado con una llamada terminada. Devuelve un hallazgo inmediato (bucle) o null. */
export function registrar(estado: EstadoMedico, ll: LlamadaHerramienta, reglas: Reglas = cargarReglas()): Hallazgo | null {
  const ahora = ll.ahora ?? Date.now();
  const h = ll.herramienta;

  if (/handoff$/.test(h) && (ll.entrada.action === "set" || ll.entrada.action === "nota" || (!ll.entrada.action && ll.entrada.summary))) {
    estado.handoffGuardado = true;
  }

  if (esEdicion(h) && !ll.fallo) {
    const f = ficheroDe(ll.entrada);
    if (f) {
      const abs = resolve(ll.cwd ?? ".", f);
      if (!estado.editados.includes(abs)) estado.editados.push(abs);
      if (esCodigo(abs)) estado.edicionesCodigo = (estado.edicionesCodigo ?? 0) + 1;
      // Escribir un runbook en la sesión de una incidencia cierra el aviso
      if (estado.incidencia && /[\\/]runbooks[\\/][^\\/]+\.md$/i.test(abs)) estado.incidencia.runbook = true;
      const raiz = raizProyecto(abs);
      if (raiz) {
        const rel = relative(raiz, abs).split(sep).join("/");
        if (DESPLEGABLE.test(rel) && !NO_DESPLEGABLE.test(rel)) estado.sinDeploy[abs] = ahora;
      }
      // Ficheros nuevos de código sin mapa (Write crea; Edit no)
      if (/^(Write|write_file|write_to_file)$/.test(h)) {
        const rm = raizConMapa(abs);
        if (rm) anotarMapa(estado, rm, relative(rm, abs).split(sep).join("/"));
      }
    }
    return null;
  }

  if (!esTerminal(h)) return null;
  const cmd = comandoDe(ll.entrada);

  if (/deploy\.js|context-pilot\S*\s+(deploy|desplegar)\b/.test(cmd) || /^DEPLOY (CORRECTO|OK|INCOMPLETO|INCOMPLETE)/m.test(ll.salida)) {
    // Cada "OK    <destino> <rel> md5=…" es un fichero subido bien; quita sus pendientes
    const subidos = new Set([...ll.salida.matchAll(/^OK\s+\S+\s+(\S+)\s+md5=/gm)].map((m) => m[1].toLowerCase()));
    if (subidos.size) {
      estado.desplegado = true;
      for (const abs of Object.keys(estado.sinDeploy)) {
        const raiz = raizProyecto(abs);
        if (raiz && subidos.has(relative(raiz, abs).split(sep).join("/").toLowerCase())) delete estado.sinDeploy[abs];
      }
    }
    const m = ll.salida.match(/AVISO MAPA: no aparecen en docs\/feature_map: (.+?)\. Si son/);
    if (m) {
      const raiz = raizConMapa(join(ll.cwd ?? process.cwd(), "x"));
      if (raiz) for (const rel of m[1].split(/,\s*/)) anotarMapa(estado, raiz, rel.trim());
    }
  }

  const clave = normalizarComando(cmd);
  if (!clave) return null;
  if (!ll.fallo) {
    delete estado.fallos[clave];
    return null;
  }
  const n = (estado.fallos[clave] ?? 0) + 1;
  estado.fallos[clave] = n;
  if (n < reglas.medico.fallos_seguidos) return null;
  return {
    regla: "bucle",
    nivel: reglas.medico.bucle,
    clave: `bucle:${clave}`,
    texto: tx(
      `El mismo comando ha fallado ${n} veces seguidas (${clave.slice(0, 120)}). Para y cambia de enfoque: lee el error entero, comprueba la ruta y el entorno, o delega el diagnóstico en el agente caro.`,
      `The same command has failed ${n} times in a row (${clave.slice(0, 120)}). Stop and change approach: read the whole error, check the path and the environment, or delegate the diagnosis to the expensive agent.`,
      reglas
    ),
  };
}

// ---------- Al cerrar el turno ----------

/** Lo pendiente al cerrar, ordenado por prioridad; el llamador decide qué se dice según el nivel. */
export function revisarCierre(estado: EstadoMedico, reglas: Reglas = cargarReglas(), ahora = Date.now()): Hallazgo[] {
  const m = reglas.medico;
  const out: Hallazgo[] = [];

  estado.mapaPendiente = estado.mapaPendiente.filter((p) => {
    const t = textoMapa(p.raiz);
    return t !== null && !nombrado(t, p.rel);
  });
  if (estado.mapaPendiente.length) {
    const lista = estado.mapaPendiente.map((p) => `${posix.basename(p.raiz.split(sep).join("/"))}/${p.rel}`).join(", ");
    out.push({
      regla: "mapa_pendiente",
      nivel: m.mapa_pendiente,
      clave: `mapa:${lista}`,
      texto: tx(
        `Feature map pendiente: ${lista} no aparece(n) en docs/feature_map. Usa la skill feature-map para añadirlos a su funcionalidad (o crear su fichero y su línea en README.md). Si es un helper sin funcionalidad de usuario, nómbralo en la sección "Sin mapa" del README.md.`,
        `Feature map pending: ${lista} ${/,/.test(lista) ? "do" : "does"} not appear in docs/feature_map. Use the feature-map skill to add ${/,/.test(lista) ? "them" : "it"} to its feature (or create its file and its line in README.md). If it is a helper with no user-facing feature, name it in the "Sin mapa" section of README.md.`,
        reglas
      ),
    });
  }

  // Solo lo editado hace más de un instante: el turno pudo acabar justo antes del deploy
  const sinDeploy = Object.keys(estado.sinDeploy).filter((f) => existsSync(f) && ahora - estado.sinDeploy[f] >= 0);
  if (sinDeploy.length) {
    const lista = sinDeploy.map((f) => {
      const raiz = raizProyecto(f);
      return raiz ? `${posix.basename(raiz.split(sep).join("/"))}/${relative(raiz, f).split(sep).join("/")}` : f;
    });
    // Solo se propone el comando propio si el deploy.json de cada proyecto es de los que sabe aplicar
    const propio = sinDeploy.every((f) => {
      const raiz = raizProyecto(f);
      return !!raiz && deployCompatible(raiz);
    });
    out.push({
      regla: "deploy_olvidado",
      nivel: m.deploy_olvidado,
      clave: `deploy:${lista.join(",")}`,
      texto: tx(
        `Editado sin desplegar: ${lista.join(", ")}. Si el cambio está terminado, ${propio ? 'súbelo con "context-pilot deploy <ficheros>"' : "despliega con el deploy del proyecto"}; si no, dilo en una línea.`,
        `Edited but not deployed: ${lista.join(", ")}. If the change is finished, ${propio ? 'upload it with "context-pilot deploy <files>"' : "deploy with the project's own deploy"}; if not, say so in one line.`,
        reglas
      ),
    });
  }

  if (estado.editados.length && !estado.handoffGuardado) {
    out.push({
      regla: "handoff_sin_guardar",
      nivel: m.handoff_sin_guardar,
      clave: `handoff:${estado.editados.length}`,
      texto: tx(
        "Hay cambios en esta sesión y no se ha guardado el handoff: guárdalo (context-pilot handoff, action set) con resumen, ficheros y pendientes.",
        "There are changes in this session and the handoff has not been saved: save it (context-pilot handoff, action set) with summary, files and pending steps.",
        reglas
      ),
    });
  }

  // Incidencia arreglada con código (editado después de pedirla), sin runbook casado ni escrito, y el trabajo parece
  // cerrado (handoff guardado o deploy hecho): se sugiere dejar escrito cómo se resolvió. La clave lleva el nº de
  // ediciones, así que se dice una vez por tanda de cambios y no en el primer turno con edición.
  const inc = estado.incidencia;
  const hechas = (estado.edicionesCodigo ?? 0) - (inc?.edicionesAntes ?? 0);
  if (m.runbook_pendiente !== "apagado" && inc && !inc.runbook && hechas > 0 && (estado.handoffGuardado || estado.desplegado)) {
    out.push({
      regla: "runbook_pendiente",
      nivel: m.runbook_pendiente ?? "aviso",
      clave: `runbook:pendiente:${estado.edicionesCodigo}`,
      texto: tx(
        "Esta sesión arregló una incidencia y ningún runbook casó. Si puede repetirse o costó más de un intento, crea o actualiza un runbook con /runbook; si no, ignóralo.",
        "This session fixed an incident and no runbook matched. If it can happen again or took more than one attempt, create or update a runbook with /runbook; otherwise ignore this.",
        reglas
      ),
    });
  }

  return out.sort((a, b) => PRIORIDAD.indexOf(a.regla) - PRIORIDAD.indexOf(b.regla));
}

/** Hallazgos que se dicen (no silenciados ni dichos ya); marca los dichos en el estado. */
export function filtrarDichos(estado: EstadoMedico, hallazgos: Hallazgo[], niveles: Nivel[] = ["bloqueo_unico", "aviso", "deny", "ask"]): Hallazgo[] {
  // El mapa es obligatorio: se repite en cada cierre mientras siga pendiente (el hook no bloquea dos veces seguidas)
  const repetible = (h: Hallazgo) => h.regla === "mapa_pendiente";
  const decir = hallazgos.filter((h) => niveles.includes(h.nivel) && (repetible(h) || !estado.dichos.includes(h.clave)));
  estado.dichos.push(...decir.filter((h) => !repetible(h)).map((h) => h.clave));
  return decir;
}

const EXTENSIONES_CODIGO = /\.(php|js|mjs|cjs|jsx|ts|tsx|vue|svelte|css|scss|html?|py|rb|go|rs|java|kt|cs|swift|c|cc|cpp|h|hpp|sql|sh|bash|ps1)$/i;
export const esCodigo = (f: string) => EXTENSIONES_CODIGO.test(extname(f));

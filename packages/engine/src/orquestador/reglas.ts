import { existsSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { agentesInstalados } from "./agentes.js";

// Un solo fichero de reglas para todos los agentes (Claude Code, Antigravity…): ~/.context-pilot/reglas.json.
// Lo que no traiga el fichero sale de REGLAS_POR_DEFECTO, así que un fichero vacío o ausente sigue funcionando.

/** Cuánto habla una regla. `silencio_trazado`: se evalúa y se apunta en la traza, pero no se dice. */
export type Nivel = "deny" | "ask" | "bloqueo_unico" | "aviso" | "silencio_trazado" | "apagado";

export type TipoAccion = "editar" | "leer" | "terminal" | "navegador" | "*";

export interface ReglaPolicia {
  id: string;
  /** A qué acciones aplica */
  accion: TipoAccion | TipoAccion[];
  /** Regex (sin barras) contra "fichero comando" */
  patron: string;
  /** Regex que además debe casar (p. ej. "y además ejecuta contra la BBDD") */
  y?: string;
  nivel: Nivel;
  motivo: string;
  /** Solo para estos agentes (por defecto, todos) */
  agentes?: string[];
}

export interface PerfilAgente {
  /** Búsquedas, listados, comparaciones, cambios literales */
  barato: string;
  /** Cambios acotados con causa clara */
  medio: string;
  /** Causa desconocida, diseño, planificación */
  caro: string;
  /** Revisión del diff, solo lectura. Si falta (reglas personales antiguas), se usa `caro` */
  revisor?: string;
}

export interface ReglaGuia {
  tipo: string;
  /** Raíces de palabras (sin tildes, minúsculas) que delatan el tipo */
  si: string[];
  /** Pasos: "barato:qué", "medio:qué", "caro:qué", "directo:qué" o "nada" */
  ruta: string[];
}

export interface ReglasMedico {
  sesion_aviso: number;
  sesion_bloqueo: number;
  /** Mismo comando fallando estas veces seguidas → aviso */
  fallos_seguidos: number;
  bucle: Nivel;
  deploy_olvidado: Nivel;
  mapa_pendiente: Nivel;
  /** Sesión de incidencia con código cambiado y ningún runbook casado: se sugiere crear o actualizar uno (`apagado` para no hacerlo) */
  runbook_pendiente?: Nivel;
  /** Proyecto sin feature map al abrir sesión: se encarga crearlo (`apagado` para no hacerlo) */
  mapa_ausente?: Nivel;
  /** Proyecto sin CLAUDE.md / AGENTS.md: se propone crearlo */
  claude_md_ausente?: Nivel;
  /** Sin tasks/lessons.md: se crea con la primera corrección */
  lecciones_ausentes?: Nivel;
  /** Sin ~/.context-pilot/reglas.json: se propone configurarlo, una vez */
  reglas_ausentes?: Nivel;
  /** Sin índice de proyectos (proyectos.md): se propone crearlo, una vez */
  proyectos_ausente?: Nivel;
  /** Carpeta con código sin git ni índice: se propone indexarla */
  indice_ausente?: Nivel;
  handoff_sin_guardar: Nivel;
  sesion_larga: Nivel;
}

export interface Reglas {
  rutas: {
    /** Ruta vieja → ruta buena (prefijos). Se aplica al identificar proyectos y en el brief */
    alias: Record<string, string>;
  };
  agentes: Record<string, PerfilAgente>;
  guia: ReglaGuia[];
  policia: ReglaPolicia[];
  medico: ReglasMedico;
  protegidos_globales: string[];
  /** Reglas duras que viajan en cada brief de subagente */
  brief: string[];
  /** Índice de proyectos (fuente humana); se lee, no se copia. Vacío: ~/.context-pilot/proyectos.md */
  proyectos_md: string;
  /** Bases de datos cuyas tablas cualificadas (bd.tabla) se buscan entre proyectos */
  bases_datos: string[];
  /**
   * Fichero de reglas del equipo (p. ej. en una carpeta compartida). Se aplica entre las de por defecto y las
   * personales: lo común lo pone el equipo y cada uno añade o cambia lo suyo. Solo se lee del fichero personal.
   */
  reglas_equipo?: string;
  /** Idioma de los mensajes: "es", "en" o "auto" (el del sistema). En las reglas efectivas ya va resuelto. */
  idioma?: Idioma | "auto";
  /** Ficheros del proyecto (rutas relativas) que se cargan al abrir sesión, además del mapa y las lecciones */
  inicio?: string[];
  /** Carpetas con runbooks de incidencias (markdown con frontmatter), además de `<proyecto>/docs/runbooks` */
  runbooks_dirs?: string[];
}

// Lo propio de cada instalación (alias de carpetas, nombres de subagentes, bases de datos, reglas extra) va en
// ~/.context-pilot/reglas.json; aquí solo valores genéricos, en el idioma de la instalación.
export type Idioma = "es" | "en";

/** `auto` (o nada): el idioma del sistema; español si empieza por "es", inglés si no. */
export function idiomaDe(pref?: string, env: NodeJS.ProcessEnv = process.env): Idioma {
  if (pref === "es" || pref === "en") return pref;
  let loc = env.LC_ALL || env.LC_MESSAGES || env.LANG || "";
  if (!loc) {
    try {
      loc = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      loc = "";
    }
  }
  return /^es/i.test(loc) ? "es" : "en";
}

export function reglasPorDefecto(idioma: Idioma = "es"): Reglas {
  const t = (es: string, en: string) => (idioma === "en" ? en : es);
  // Último paso de las rutas que cambian código: segunda lectura del diff por un agente que no vio la conclusión
  const revision = t(
    "revisor:revisión cruzada del diff si no es trivial (lógica, SQL, permisos, varios ficheros; no textos ni literales), con el código y sin tu conclusión; si hay fallos, vuelven al mismo agente que lo hizo (máx. 2 vueltas)",
    "revisor:cross-review of the diff unless trivial (logic, SQL, permissions, several files; not texts or literals), giving the code without your conclusion; if it finds failures, they go back to the agent that made the change (max. 2 rounds)"
  );
  return {
    rutas: { alias: {} },
    agentes: {
      claude: { barato: "haiku", medio: "sonnet", caro: "opus", revisor: "opus" },
      antigravity: { barato: "flash_lite", medio: "flash", caro: t("modelo de la sesión", "the session's model"), revisor: t("modelo de la sesión", "the session's model") },
    },
    // Las palabras van en los dos idiomas: la tarea puede venir en cualquiera de ellos
    guia: [
      {
        tipo: "incidencia",
        si: [
          "error", "falla", "fallo", "no funciona", "no va", "no carga", "no sale", "no aparece", "no deja", "no cuadra", "bloque",
          "por debajo del minimo", "no puede entrar", "no puede acceder", "no tiene permisos", "no me deja", "incidencia", "ticket", "se queja", "reporta", "negativo",
          "bug", "broken", "crash", "fails", "failing", "not working", "doesn't work", "does not work", "exception", "stack trace",
          "regression", "wrong result",
        ],
        ruta: [t("caro:diagnóstico", "caro:diagnosis"), t("barato:consultas BBDD y logs", "barato:database queries and logs"), t("medio:cambio de código", "medio:code change"), revision],
      },
      {
        tipo: "busqueda",
        si: [
          "donde esta", "donde se", "busca", "lista", "listar", "compara", "md5", "cuantos", "cuantas", "que ficheros", "quien usa",
          "where is", "where does", "find all", "search for", "list all", "compare", "how many", "which files", "who uses",
        ],
        ruta: [t("barato:buscar y listar", "barato:search and list")],
      },
      {
        tipo: "diseno",
        si: [
          "disena", "diseño", "arquitectura", "audita", "auditoria", "refactoriza", "como deberia", "propuesta", "revisa el codigo",
          "revision de codigo", "code review",
          "design", "architecture", "audit", "how should", "proposal", "review the code",
        ],
        ruta: [t("caro:diseño o plan", "caro:design or plan"), t("revisor:si piden revisar código ya hecho", "revisor:if they ask to review code already written")],
      },
      {
        // Tareas que cruzan muchos ficheros o proyectos: fases con varios agentes y verificación (lo arranca el usuario)
        tipo: "grande",
        si: [
          "herramienta nueva", "nueva herramienta", "todas las herramientas", "todos los modulos", "varios modulos", "todo el proyecto",
          "todos los proyectos", "varios proyectos", "reescribe", "rehacer entera", "migrar todo", "migra todo", "refactor completo", "workflow",
          "whole project", "entire project", "all modules", "several modules", "all projects", "rewrite", "migrate everything", "full refactor",
        ],
        ruta: [t("caro:plan por fases", "caro:phased plan"), t("workflow:reparto y verificación", "workflow:split and verify"), revision],
      },
      {
        tipo: "cambio",
        si: [
          "anade", "añade", "agrega", "cambia", "quita", "elimina", "modifica", "implementa", "crea", "pon ", "mueve", "renombra", "actualiza",
          "add ", "change ", "remove ", "delete ", "modify", "implement", "create ", "rename", "update ", "move ",
        ],
        ruta: [t("medio:cambio acotado (o directo si es pequeño)", "medio:bounded change (or directly if small)"), revision],
      },
    ],
    policia: [
      {
        id: "secretos",
        accion: "*",
        // Claves privadas y credenciales de nube: nunca se leen ni se copian
        patron: "(?<!\\bssh\\b[^|;&]*-i\\s+\\S*|\\bscp\\b[^|;&]*-i\\s+\\S*)(^|[\\\\/\\s])(\\.ssh[\\\\/]+id_[a-z0-9_]+(?!\\.pub)\\b|\\.aws[\\\\/]+credentials|\\.netrc\\b|\\.config[\\\\/]+gcloud[\\\\/]+(credentials|application_default_credentials))",
        nivel: "deny",
        motivo: t(
          "Claves privadas y credenciales (ssh, aws, gcloud, .netrc) no se leen, copian ni modifican desde aquí.",
          "Private keys and credentials (ssh, aws, gcloud, .netrc) are not read, copied or changed from here."
        ),
      },
      {
        id: "sql_escritura",
        accion: "terminal",
        patron:
          "\\b(ALTER\\s+TABLE|DROP\\s+(TABLE|DATABASE|INDEX|VIEW)|TRUNCATE\\s+(TABLE\\s+)?\\w|DELETE\\s+FROM|UPDATE\\s+[`\\w.]+\\s+SET|INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO|CREATE\\s+(TABLE|INDEX|DATABASE|VIEW)|RENAME\\s+TABLE|GRANT\\s+\\w)",
        y: "\\bmysql(\\.exe)?\\b|\\bpsql\\b|\\bsqlite3\\b|\\bmysqli_|\\bnew\\s+mysqli\\b|\\bnew\\s+PDO\\b|->\\s*(query|exec|prepare)\\s*\\(|\\bmysqldump\\b",
        nivel: "deny",
        motivo: t(
          "El SQL de escritura (ALTER, DELETE, UPDATE, INSERT, DDL) no se ejecuta desde aquí: entrégalo listo al usuario con tablas cualificadas (bbdd.tabla).",
          "SQL that writes (ALTER, DELETE, UPDATE, INSERT, DDL) is not run from here: hand it to the user ready, with qualified tables (db.table)."
        ),
      },
    ],
    medico: {
      sesion_aviso: 200_000,
      sesion_bloqueo: 400_000,
      fallos_seguidos: 3,
      sesion_larga: "bloqueo_unico",
      mapa_pendiente: "bloqueo_unico",
      mapa_ausente: "aviso",
      runbook_pendiente: "aviso",
      bucle: "silencio_trazado",
      deploy_olvidado: "silencio_trazado",
      handoff_sin_guardar: "silencio_trazado",
    },
    protegidos_globales: [".env", ".env.local", ".env.production"],
    brief: [
      t(
        "SQL de escritura (ALTER, DELETE, UPDATE, INSERT, DDL): nunca lo ejecutes; devuélvelo listo con bbdd.tabla.",
        "SQL that writes (ALTER, DELETE, UPDATE, INSERT, DDL): never run it; return it ready, with db.table."
      ),
      t(
        "No despliegues ni toques servidores salvo que el encargo lo diga; el principal revisa y despliega.",
        "Do not deploy or touch servers unless the assignment says so; the main agent reviews and deploys."
      ),
      t(
        "Para localizar código usa context-pilot (pilot, find_symbol, outline) pasando path con la ruta del proyecto.",
        "To find code use context-pilot (pilot, find_symbol, outline) with path set to the project folder."
      ),
      t(
        "Devuelve: qué ficheros tocaste (ruta absoluta), qué concluyes y qué queda pendiente.",
        "Return: which files you touched (absolute paths), what you conclude and what is left."
      ),
      t(
        "Si revisas un diff: busca fallos reales (correctitud, SQL, permisos, casos borde, reglas del proyecto), no gustos; cada fallo con fichero:línea, por qué y arreglo propuesto; si no hay fallos, dilo.",
        "If you review a diff: look for real failures (correctness, SQL, permissions, edge cases, project rules), not taste; each one with file:line, why and a proposed fix; if there are none, say so."
      ),
    ],
    proyectos_md: "",
    bases_datos: [],
    inicio: [],
    runbooks_dirs: [],
    idioma,
  };
}

export const REGLAS_POR_DEFECTO: Reglas = reglasPorDefecto("es");

/** Carpeta de runbooks común a todos los proyectos del usuario. */
export function carpetaRunbooksComun(): string {
  return join(process.env.CONTEXT_PILOT_HOME || join(homedir(), ".context-pilot"), "runbooks");
}

export function ficheroReglas(): string {
  return join(process.env.CONTEXT_PILOT_HOME || join(homedir(), ".context-pilot"), "reglas.json");
}

let cache: { clave: string; reglas: Reglas } | null = null;

const mtimeDe = (f: string): number => {
  try {
    return existsSync(f) ? statSync(f).mtimeMs : -1;
  } catch {
    return -1;
  }
};

function leerJson(f: string): Partial<Reglas> {
  try {
    return JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, "")) as Partial<Reglas>;
  } catch {
    return {};
  }
}

/**
 * Las reglas efectivas: por defecto \u2190 equipo (`reglas_equipo` del fichero personal) \u2190 personales.
 * Nunca lanza: un fichero roto o ausente se ignora.
 */
/** Instalado como plugin de Claude Code, los subagentes de la ruta son los que trae el plugin. */
// El plugin lleva ficheros estáticos: sus agentes se llaman siempre igual (en español), sea cual sea el idioma.
export const AGENTES_PLUGIN: PerfilAgente = {
  barato: "context-pilot:mecanico",
  medio: "context-pilot:desarrollo",
  caro: "context-pilot:dificil",
  revisor: "context-pilot:revisor",
};

export function esPlugin(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CONTEXT_PILOT_PLUGIN === "1" || /context-pilot/i.test(env.CLAUDE_PLUGIN_ROOT ?? "");
}

/**
 * Sin plugin: el nivel que tiene su agente instalado (por `setup`, o a mano) en la carpeta de agentes de usuario se
 * nombra con el nombre del idioma; los demás siguen con el modelo, así que una instalación sin agentes no cambia.
 */
function defectoDeAgentes(idioma: Idioma): Partial<Reglas> {
  if (esPlugin()) return { agentes: { claude: AGENTES_PLUGIN } };
  const instalados = agentesInstalados(idioma);
  if (Object.keys(instalados).length === 0) return {};
  return { agentes: { claude: { ...reglasPorDefecto(idioma).agentes.claude, ...instalados } } };
}

export function cargarReglas(file = ficheroReglas()): Reglas {
  const propias = mtimeDe(file) >= 0 ? leerJson(file) : {};
  const equipo = propias.reglas_equipo ? propias.reglas_equipo.replace(/^~(?=[\\/])/, homedir()) : "";
  // Los agentes instalados cambian lo que dicen las reglas: entran en la clave de la caché
  const instalados = `${Object.keys(agentesInstalados("es"))}|${Object.keys(agentesInstalados("en"))}`;
  const clave = `${file}|${mtimeDe(file)}|${equipo}|${equipo ? mtimeDe(equipo) : -1}|${esPlugin()}|${instalados}`;
  if (cache && cache.clave === clave) return cache.reglas;
  const deEquipo = equipo && mtimeDe(equipo) >= 0 ? leerJson(equipo) : {};
  // El fichero del equipo no puede apuntar a otro fichero de equipo
  delete deEquipo.reglas_equipo;
  const idioma = idiomaDe(propias.idioma ?? deEquipo.idioma);
  const reglas = mezclar(mezclar(mezclar(reglasPorDefecto(idioma), defectoDeAgentes(idioma)), deEquipo), propias);
  reglas.idioma = idioma;
  cache = { clave, reglas };
  return reglas;
}

/** Mezcla superficial por sección; las listas de policía se fusionan por id (el fichero manda). */
export function mezclar(base: Reglas, propias: Partial<Reglas>): Reglas {
  const policia = [...base.policia];
  for (const r of propias.policia ?? []) {
    const i = policia.findIndex((p) => p.id === r.id);
    if (i >= 0) policia[i] = { ...policia[i], ...r };
    else policia.push(r);
  }
  return {
    rutas: { alias: { ...base.rutas.alias, ...(propias.rutas?.alias ?? {}) } },
    agentes: { ...base.agentes, ...(propias.agentes ?? {}) },
    guia: propias.guia ?? base.guia,
    policia,
    medico: { ...base.medico, ...(propias.medico ?? {}) },
    protegidos_globales: propias.protegidos_globales ?? base.protegidos_globales,
    brief: propias.brief ?? base.brief,
    proyectos_md: propias.proyectos_md ?? base.proyectos_md,
    bases_datos: propias.bases_datos ?? base.bases_datos,
    inicio: propias.inicio ?? base.inicio ?? [],
    runbooks_dirs: propias.runbooks_dirs ?? base.runbooks_dirs ?? [],
    idioma: propias.idioma ?? base.idioma,
    ...(propias.reglas_equipo ?? base.reglas_equipo ? { reglas_equipo: propias.reglas_equipo ?? base.reglas_equipo } : {}),
  };
}

const clave = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** La ruta con el alias aplicado (ruta vieja → buena), conservando el resto tal cual. */
export function aplicarAlias(path: string, reglas: Reglas = cargarReglas()): string {
  const k = clave(path);
  for (const [vieja, buena] of Object.entries(reglas.rutas.alias)) {
    const kv = clave(vieja);
    if (k === kv || k.startsWith(kv + "/")) {
      const resto = path.replace(/\\/g, "/").slice(kv.length);
      const sepBuena = buena.includes("\\") ? "\\" : "/";
      return buena.replace(/[\\/]+$/, "") + resto.replace(/\//g, sepBuena);
    }
  }
  return path;
}

/** Las otras formas que pudo tener esta ruta antes (la buena → las viejas), para leer datos guardados con ellas. */
export function rutasAntiguas(path: string, reglas: Reglas = cargarReglas()): string[] {
  const k = clave(path);
  const out: string[] = [];
  for (const [vieja, buena] of Object.entries(reglas.rutas.alias)) {
    const kb = clave(buena);
    if (k === kb || k.startsWith(kb + "/")) {
      const resto = path.replace(/\\/g, "/").slice(kb.length);
      out.push(vieja.replace(/[\\/]+$/, "") + resto.replace(/\//g, "\\"));
    }
  }
  return out;
}

/** ¿Está esta ruta bajo una ruta vieja (que ya no se debe usar)? */
export function esRutaVieja(path: string, reglas: Reglas = cargarReglas()): boolean {
  return aplicarAlias(path, reglas) !== path;
}

/** El texto en el idioma de las reglas efectivas. */
export function tx(es: string, en: string, reglas: Reglas = cargarReglas()): string {
  return reglas.idioma === "en" ? en : es;
}

/** "barato:qué" → "qué → haiku" (o el subagente barato de ese agente). */
export function pasoParaAgente(paso: string, agente: string, reglas: Reglas = cargarReglas()): string {
  const perfil = reglas.agentes[agente] ?? reglas.agentes.claude;
  const [nivel, ...resto] = paso.split(":");
  const que = resto.join(":").trim();
  const quien =
    nivel === "barato" ? perfil.barato : nivel === "medio" ? perfil.medio : nivel === "caro" ? perfil.caro : nivel === "revisor" ? perfil.revisor ?? perfil.caro : nivel === "directo"
            ? tx("directo", "directly", reglas)
            : nivel === "workflow"
              ? tx("workflow (propónselo al usuario: lo arranca él pidiendo «usa un workflow»)", "workflow (suggest it to the user: they start it by asking to «use a workflow»)", reglas)
              : nivel;
  return que ? `${que} → ${quien}` : quien;
}

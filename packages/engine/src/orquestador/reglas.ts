import { existsSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";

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
  /** Causa desconocida, diseño, revisión */
  caro: string;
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
  /** Proyecto sin feature map al abrir sesión: se encarga crearlo (`apagado` para no hacerlo) */
  mapa_ausente?: Nivel;
  /** Proyecto sin CLAUDE.md / AGENTS.md: se propone crearlo */
  claude_md_ausente?: Nivel;
  /** Sin tasks/lessons.md: se crea con la primera corrección */
  lecciones_ausentes?: Nivel;
  /** Sin ~/.context-pilot/reglas.json: se propone configurarlo, una vez */
  reglas_ausentes?: Nivel;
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
  /** Índice de proyectos (fuente humana); se lee, no se copia */
  proyectos_md: string;
  /** Bases de datos cuyas tablas cualificadas (bd.tabla) se buscan entre proyectos */
  bases_datos: string[];
  /**
   * Fichero de reglas del equipo (p. ej. en una carpeta compartida). Se aplica entre las de por defecto y las
   * personales: lo común lo pone el equipo y cada uno añade o cambia lo suyo. Solo se lee del fichero personal.
   */
  reglas_equipo?: string;
}

// Lo propio de cada instalación (alias de carpetas, nombres de subagentes, bases de datos, reglas extra) va en
// ~/.context-pilot/reglas.json; aquí solo valores genéricos.
export const REGLAS_POR_DEFECTO: Reglas = {
  rutas: { alias: {} },
  agentes: {
    claude: { barato: "haiku", medio: "sonnet", caro: "opus" },
    antigravity: { barato: "flash_lite", medio: "flash", caro: "modelo de la sesión" },
  },
  guia: [
    {
      tipo: "incidencia",
      si: ["error", "falla", "fallo", "no funciona", "no va", "no carga", "no sale", "no aparece", "no deja", "no cuadra", "bloque", "por debajo del minimo", "incidencia", "ticket", "se queja", "reporta", "negativo"],
      ruta: ["caro:diagnóstico", "barato:consultas BBDD y logs", "medio:cambio de código"],
    },
    {
      tipo: "busqueda",
      si: ["donde esta", "donde se", "busca", "lista", "listar", "compara", "md5", "cuantos", "cuantas", "que ficheros", "quien usa"],
      ruta: ["barato:buscar y listar"],
    },
    {
      tipo: "diseno",
      si: ["disena", "diseño", "arquitectura", "audita", "auditoria", "refactoriza", "como deberia", "propuesta", "revisa el codigo", "revision de codigo", "code review"],
      ruta: ["caro:diseño o revisión"],
    },
    {
      // Tareas que cruzan muchos ficheros o proyectos: fases con varios agentes y verificación (lo arranca el usuario)
      tipo: "grande",
      si: ["herramienta nueva", "nueva herramienta", "todas las herramientas", "todos los modulos", "varios modulos", "todo el proyecto", "todos los proyectos", "varios proyectos", "reescribe", "rehacer entera", "migrar todo", "migra todo", "refactor completo", "workflow"],
      ruta: ["caro:plan por fases", "workflow:reparto y verificación"],
    },
    {
      tipo: "cambio",
      si: ["anade", "añade", "agrega", "cambia", "quita", "elimina", "modifica", "implementa", "crea", "pon ", "mueve", "renombra", "actualiza"],
      ruta: ["medio:cambio acotado (o directo si es pequeño)"],
    },
  ],
  policia: [
    {
      id: "secretos",
      accion: "*",
      patron: "\\.claude[\\\\/]+secretos",
      nivel: "deny",
      motivo: "La carpeta ~/.claude/secretos no se lee, copia, lista ni modifica desde aquí: solo la usa verificar.js.",
    },
    {
      id: "entorno_copia",
      accion: "terminal",
      // El verbo abre un comando (inicio, o tras ; & | () y entorno.php es uno de sus argumentos: no basta con que
      // las dos palabras aparezcan en cualquier parte (un mensaje de commit, un echo)
      patron: "(^|[;&|(]\\s*)(sudo\\s+)?(cp|mv|copy|move|xcopy|robocopy|rsync|Copy-Item|Move-Item)\\b[^;&|\\n]*entorno\\.php",
      nivel: "deny",
      motivo: "entorno.php nunca se copia ni se mueve entre árboles: es distinto en cada entorno.",
    },
    {
      id: "entorno_subida",
      accion: "terminal",
      patron: "(^|[;&|(]\\s*)(scp|sftp|rsync)\\b[^;&|\\n]*entorno\\.php",
      nivel: "ask",
      motivo: "Se va a subir entorno.php a un servidor. Requiere confirmación humana.",
    },
    {
      id: "sql_escritura",
      accion: "terminal",
      patron:
        "\\b(ALTER\\s+TABLE|DROP\\s+(TABLE|DATABASE|INDEX|VIEW)|TRUNCATE\\s+(TABLE\\s+)?\\w|DELETE\\s+FROM|UPDATE\\s+[`\\w.]+\\s+SET|INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO|CREATE\\s+(TABLE|INDEX|DATABASE|VIEW)|RENAME\\s+TABLE|GRANT\\s+\\w)",
      y: "\\bmysql(\\.exe)?\\b|\\bmysqli_|\\bnew\\s+mysqli\\b|\\bnew\\s+PDO\\b|->\\s*(query|exec|prepare)\\s*\\(|\\bmysqldump\\b",
      nivel: "deny",
      motivo: "El SQL de escritura (ALTER, DELETE, UPDATE, INSERT, DDL) no se ejecuta desde aquí: entrégalo listo al usuario con tablas cualificadas (bbdd.tabla).",
    },
    {
      id: "navegador_claude",
      accion: "navegador",
      patron: ".",
      nivel: "silencio_trazado",
      agentes: ["claude"],
      motivo: "En Claude Code no se usa el navegador para probar: valida en local (php -l, node --check, curl) o con verificar.js.",
    },
    {
      id: "navegador_antigravity",
      accion: "navegador",
      patron: ".",
      nivel: "silencio_trazado",
      agentes: ["antigravity"],
      motivo: "En Antigravity el navegador se usa preguntando antes cada vez.",
    },
  ],
  medico: {
    sesion_aviso: 200_000,
    sesion_bloqueo: 400_000,
    fallos_seguidos: 3,
    sesion_larga: "bloqueo_unico",
    mapa_pendiente: "bloqueo_unico",
    mapa_ausente: "aviso",
    bucle: "silencio_trazado",
    deploy_olvidado: "silencio_trazado",
    handoff_sin_guardar: "silencio_trazado",
  },
  protegidos_globales: ["entorno.php", "config.php", "config_prod.php", "ia_config.php", "sftp.json"],
  brief: [
    "SQL de escritura (ALTER, DELETE, UPDATE, INSERT, DDL): nunca lo ejecutes; devuélvelo listo con bbdd.tabla.",
    "No despliegues ni toques servidores salvo que el encargo lo diga; el principal revisa y despliega.",
    "No uses git en las carpetas sincronizadas; no hagas copias a mano (hay copia automática).",
    "Para localizar código usa context-pilot (pilot, find_symbol, outline) pasando path con la ruta del proyecto.",
    "Devuelve: qué ficheros tocaste (ruta absoluta), qué concluyes y qué queda pendiente.",
  ],
  proyectos_md: join(homedir(), ".claude", "proyectos.md"),
  bases_datos: [],
};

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
export const AGENTES_PLUGIN: PerfilAgente = { barato: "context-pilot:mecanico", medio: "context-pilot:desarrollo", caro: "context-pilot:dificil" };

export function esPlugin(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CONTEXT_PILOT_PLUGIN === "1" || /context-pilot/i.test(env.CLAUDE_PLUGIN_ROOT ?? "");
}

function defectoDelPlugin(): Partial<Reglas> {
  return esPlugin() ? { agentes: { claude: AGENTES_PLUGIN } } : {};
}

export function cargarReglas(file = ficheroReglas()): Reglas {
  const propias = mtimeDe(file) >= 0 ? leerJson(file) : {};
  const equipo = propias.reglas_equipo ? propias.reglas_equipo.replace(/^~(?=[\\/])/, homedir()) : "";
  const clave = `${file}|${mtimeDe(file)}|${equipo}|${equipo ? mtimeDe(equipo) : -1}|${esPlugin()}`;
  if (cache && cache.clave === clave) return cache.reglas;
  const deEquipo = equipo && mtimeDe(equipo) >= 0 ? leerJson(equipo) : {};
  // El fichero del equipo no puede apuntar a otro fichero de equipo
  delete deEquipo.reglas_equipo;
  const reglas = mezclar(mezclar(mezclar(REGLAS_POR_DEFECTO, defectoDelPlugin()), deEquipo), propias);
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

/** "barato:qué" → "qué → haiku" (o el subagente barato de ese agente). */
export function pasoParaAgente(paso: string, agente: string, reglas: Reglas = cargarReglas()): string {
  const perfil = reglas.agentes[agente] ?? reglas.agentes.claude;
  const [nivel, ...resto] = paso.split(":");
  const que = resto.join(":").trim();
  const quien =
    nivel === "barato" ? perfil.barato : nivel === "medio" ? perfil.medio : nivel === "caro" ? perfil.caro : nivel === "directo"
            ? "directo"
            : nivel === "workflow"
              ? "workflow (propónselo al usuario: lo arranca él pidiendo «usa un workflow»)"
              : nivel;
  return que ? `${que} → ${quien}` : quien;
}

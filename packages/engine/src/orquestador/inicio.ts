import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, extname, join } from "path";
import { ficheroProyectos } from "./conocimiento.js";
import { leerLecciones } from "./lecciones.js";
import { cargarReglas, ficheroReglas, tx, type Nivel, type Reglas } from "./reglas.js";

// Contexto al abrir sesión: el índice del feature map y las lecciones del proyecto, para que el agente los tenga
// antes de buscar a ciegas. Lo que le falte al proyecto para funcionar así (mapa, CLAUDE.md, lecciones, reglas
// propias) va en un bloque de configuración pendiente: el mapa se crea avisando; el resto, con el OK del usuario.
// Claude Code corta el texto de un hook hacia los 10.000 caracteres.

export const MAX_INICIO = 9500;
const MAX_MAPA = 4000;
/** Por debajo de esto un mapa no compensa: se encuentra todo con una búsqueda */
export const MIN_FICHEROS_MAPA = 15;

export interface Inicio {
  texto: string;
  ficheros: string[];
  /** Claves de lo que faltaba y se ha encargado o propuesto */
  pendientes?: string[];
}

/** Lo que falta en el proyecto. `hacer`: se hace avisando; `proponer`: se hace solo con el OK. */
export interface Pendiente {
  clave: string;
  modo: "hacer" | "proponer" | "al_corregir";
  texto: string;
}

const pendienteMapa = (r: Reglas): Pendiente => ({
  clave: "mapa_ausente",
  modo: "hacer",
  texto: tx(
    "Feature map (docs/feature_map/): créalo en esta sesión con la skill feature-map, antes de la primera tarea o junto a ella. " +
      "4-8 funcionalidades de usuario, cada fichero y función comprobado con grep; si tienes subagentes, reparte la localización en el barato. " +
      "Desde la próxima sesión se carga solo y guía cada tarea.",
    "Feature map (docs/feature_map/): create it in this session with the feature-map skill, before the first task or alongside it. " +
      "4-8 user-facing features, every file and function checked with grep; if you have subagents, hand the locating to the cheap one. " +
      "From the next session it loads by itself and guides every task.",
    r
  ),
});

const pendienteClaudeMd = (r: Reglas): Pendiente => ({
  clave: "claude_md_ausente",
  modo: "proponer",
  texto: tx(
    "CLAUDE.md: el proyecto no tiene instrucciones para agentes. Propón crearlo (/init o a mano): stack, cómo se prueba y se despliega, " +
      "convenciones y ficheros que no se tocan.",
    "CLAUDE.md: the project has no instructions for agents. Propose creating it (/init or by hand): stack, how it is tested and deployed, " +
      "conventions and files that must not be touched.",
    r
  ),
});

const pendienteLecciones = (r: Reglas): Pendiente => ({
  clave: "lecciones_ausentes",
  modo: "al_corregir",
  texto: tx(
    "Lecciones (tasks/lessons.md): cuando el usuario te corrija, créalo y apunta la lección: un bloque «## título (fecha)» con una línea «- Regla: …». " +
      "Se carga en cada sesión y viaja a los subagentes.",
    "Lessons (tasks/lessons.md): when the user corrects you, create it and record the lesson: a \"## title (date)\" block with a \"- Regla: …\" line. " +
      "It is loaded in every session and travels to subagents.",
    r
  ),
});

const pendienteReglas = (r: Reglas): Pendiente => ({
  clave: "reglas_ausentes",
  modo: "proponer",
  texto: tx(
    "Reglas propias (~/.context-pilot/reglas.json): ahora rigen las genéricas. Propón configurarlas con el usuario: ficheros protegidos, bases de datos " +
      "cuyas tablas se cruzan entre proyectos, carpetas movidas (alias) y qué subagente hace cada tipo de trabajo. " +
      "Ejemplo: docs/reglas.ejemplo.json del repo de context-pilot. Esto se propone una sola vez.",
    "Own rules (~/.context-pilot/reglas.json): the generic ones apply for now. Propose configuring them with the user: protected files, databases " +
      "whose tables are shared across projects, moved folders (aliases) and which subagent does each kind of work. " +
      "Example: docs/reglas.ejemplo.json in the context-pilot repo. This is proposed only once.",
    r
  ),
});

const pendienteProyectos = (r: Reglas): Pendiente => ({
  clave: "proyectos_ausente",
  modo: "proponer",
  texto: tx(
    `Índice de proyectos (${ficheroProyectos(r.proyectos_md)}): no existe. Propón crearlo con el usuario: una tabla proyecto | ruta local | destinos de despliegue | bases de datos, ` +
      "y las reglas de cada proyecto. Con él, los agentes reciben la ruta correcta y se cruzan tablas y lecciones entre proyectos. " +
      "`context-pilot setup` crea la plantilla (docs/plantillas/proyectos.md en el repo de context-pilot). Esto se propone una sola vez.",
    `Projects index (${ficheroProyectos(r.proyectos_md)}): it does not exist. Propose creating it with the user: a table of project | local path | deploy targets | databases, ` +
      "and the rules of each project. With it, agents get the right path and tables and lessons are shared across projects. " +
      "`context-pilot setup` creates the template (docs/plantillas/proyectos.md in the context-pilot repo). This is proposed only once.",
    r
  ),
});

const CODIGO = /^\.(php|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|cs|c|cc|cpp|h|hpp|swift|scala|vue|svelte|sql|html?)$/i;
const IGNORAR = new Set(["node_modules", "vendor", "dist", "build", "out", "target", ".git", ".next", "coverage", "__pycache__", ".venv", "venv"]);

/** Ficheros de código del proyecto, contando hasta `tope` (no hace falta el total). */
export function contarCodigo(root: string, tope = MIN_FICHEROS_MAPA, profundidad = 4): number {
  let n = 0;
  const recorrer = (dir: string, nivel: number) => {
    if (n >= tope || nivel > profundidad) return;
    let entradas;
    try {
      entradas = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      if (n >= tope) return;
      if (e.isDirectory()) {
        if (!IGNORAR.has(e.name) && !e.name.startsWith(".")) recorrer(join(dir, e.name), nivel + 1);
      } else if (CODIGO.test(extname(e.name))) n++;
    }
  };
  recorrer(root, 0);
  return n;
}

// Lo que se propone una sola vez en la máquina (no por proyecto) queda apuntado junto a las reglas
const ficheroOfrecido = () => join(dirname(ficheroReglas()), "ofrecido.json");

function yaOfrecido(clave: string): boolean {
  try {
    return !!JSON.parse(readFileSync(ficheroOfrecido(), "utf8"))[clave];
  } catch {
    return false;
  }
}

function apuntarOfrecido(clave: string): void {
  try {
    const f = ficheroOfrecido();
    let previo: Record<string, string> = {};
    try {
      previo = JSON.parse(readFileSync(f, "utf8"));
    } catch {
      previo = {};
    }
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify({ ...previo, [clave]: new Date().toISOString() }, null, 2));
  } catch {
    // si no se puede apuntar, se volverá a proponer
  }
}

const activo = (reglas: Reglas, clave: string): boolean => ((reglas.medico as unknown as Record<string, Nivel | undefined>)[clave] ?? "aviso") !== "apagado";

const tieneInstrucciones = (root: string): boolean => ["CLAUDE.md", "AGENTS.md", join(".claude", "CLAUDE.md")].some((f) => existsSync(join(root, f)));

/** Lo que le falta al proyecto, en el orden en que conviene hacerlo. */
export function pendientesDe(root: string, reglas: Reglas = cargarReglas()): Pendiente[] {
  if (contarCodigo(root) < MIN_FICHEROS_MAPA) return [];
  const out: Pendiente[] = [];
  if (!existsSync(join(root, "docs", "feature_map", "README.md")) && activo(reglas, "mapa_ausente")) out.push(pendienteMapa(reglas));
  if (!tieneInstrucciones(root) && activo(reglas, "claude_md_ausente")) out.push(pendienteClaudeMd(reglas));
  if (!existsSync(join(root, "tasks", "lessons.md")) && activo(reglas, "lecciones_ausentes")) out.push(pendienteLecciones(reglas));
  if (!existsSync(ficheroReglas()) && activo(reglas, "reglas_ausentes") && !yaOfrecido("reglas_ausentes")) out.push(pendienteReglas(reglas));
  if (!existsSync(ficheroProyectos(reglas.proyectos_md)) && activo(reglas, "proyectos_ausente") && !yaOfrecido("proyectos_ausente")) out.push(pendienteProyectos(reglas));
  return out;
}

export function textoPendientes(pendientes: Pendiente[], reglas: Reglas = cargarReglas()): string {
  const etiqueta = {
    hacer: tx("lo haces tú, avisando", "you do it, telling the user", reglas),
    proponer: tx("solo con su OK", "only with their OK", reglas),
    al_corregir: tx("cuando toque", "when it applies", reglas),
  };
  return (
    tx(
      "CONFIGURACIÓN PENDIENTE (context-pilot). Al empezar, dile al usuario en una lista corta qué falta y qué vas a hacer; " +
        "lo marcado «solo con su OK» no lo hagas hasta que lo acepte. Si rechaza algo para siempre, pon \"medico\": { \"<clave>\": \"apagado\" } " +
        "en ~/.context-pilot/reglas.json (con su OK) y no se volverá a proponer.",
      "PENDING SETUP (context-pilot). At the start, tell the user in a short list what is missing and what you are going to do; " +
        "do not do anything marked \"only with their OK\" until they accept it. If they refuse something for good, set \"medico\": { \"<key>\": \"apagado\" } " +
        "in ~/.context-pilot/reglas.json (with their OK) and it will not be proposed again.",
      reglas
    ) +
    "\n\n" +
    pendientes.map((p) => `- [${p.clave}, ${etiqueta[p.modo]}] ${p.texto}`).join("\n")
  );
}

export function contextoInicial(root: string, reglas: Reglas = cargarReglas()): Inicio | null {
  const partes: string[] = [];
  const ficheros: string[] = [];

  const pendientes = pendientesDe(root, reglas);
  if (pendientes.length) {
    partes.push(textoPendientes(pendientes, reglas));
    for (const p of pendientes) if (p.clave === "reglas_ausentes" || p.clave === "proyectos_ausente") apuntarOfrecido(p.clave);
  }

  const readme = join(root, "docs", "feature_map", "README.md");
  const tabla = existsSync(readme)
    ? readFileSync(readme, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.startsWith("|"))
        .join("\n")
        .slice(0, MAX_MAPA)
    : "";
  if (tabla) {
    partes.push(
      tx(
        "FEATURE MAP del proyecto (docs/feature_map/). Antes de buscar dónde está una funcionalidad, localízala en esta tabla y lee SOLO su mapa. Si tocas o mueves una funcionalidad, actualiza su mapa.",
        "Project FEATURE MAP (docs/feature_map/). Before searching for where a feature lives, find it in this table and read ONLY its map. If you touch or move a feature, update its map.",
        reglas
      ) +
        "\n\n" +
        tabla
    );
    ficheros.push(readme);
  }

  const lessons = join(root, "tasks", "lessons.md");
  const texto = existsSync(lessons) ? readFileSync(lessons, "utf8").trim() : "";
  if (texto) {
    const cabecera = tx("LECCIONES DEL PROYECTO (tasks/lessons.md), de obligado cumplimiento:", "PROJECT LESSONS (tasks/lessons.md), mandatory:", reglas) + "\n\n";
    const libre = MAX_INICIO - partes.reduce((n, p) => n + p.length + 2, 0) - cabecera.length;
    if (texto.length <= libre) partes.push(cabecera + texto);
    else partes.push(cabecera + soloReglas(root, libre, reglas));
    ficheros.push(lessons);
  }

  for (const rel of reglas.inicio ?? []) {
    const f = join(root, rel);
    const extra = existsSync(f) ? readFileSync(f, "utf8").trim() : "";
    if (!extra) continue;
    const cabecera = tx(`REGLAS DEL PROYECTO (${rel}), de obligado cumplimiento:`, `PROJECT RULES (${rel}), mandatory:`, reglas) + "\n\n";
    const libre = MAX_INICIO - partes.reduce((n, p) => n + p.length + 2, 0) - cabecera.length;
    partes.push(
      extra.length <= libre
        ? cabecera + extra
        : tx(`LECTURA OBLIGATORIA: ${rel} no cabe aquí. Léelo entero antes de empezar.`, `MANDATORY READING: ${rel} does not fit here. Read it in full before starting.`, reglas)
    );
    ficheros.push(f);
  }

  if (!partes.length) return null;
  return { texto: partes.join("\n\n"), ficheros, ...(pendientes.length ? { pendientes: pendientes.map((p) => p.clave) } : {}) };
}

/** Cuando el fichero no cabe: la regla de cada lección, y el fichero para el detalle. */
function soloReglas(root: string, libre: number, reglas: Reglas): string {
  const pie = tx("\n\nSolo van las reglas; el contexto de cada una está en tasks/lessons.md.", "\n\nOnly the rules are included; the context for each one is in tasks/lessons.md.", reglas);
  const lista = leerLecciones(root).map((l) => `- ${l.titulo}: ${l.regla.replace(/\s+/g, " ")}`);
  const caben: string[] = [];
  let largo = 0;
  for (const r of lista) {
    if (largo + r.length + 1 > libre - pie.length - 120) break;
    caben.push(r);
    largo += r.length + 1;
  }
  const faltan = lista.length - caben.length;
  return (
    caben.join("\n") +
    (faltan
      ? tx(
          `\n\nLECTURA OBLIGATORIA: faltan ${faltan} lecciones que no caben; lee tasks/lessons.md antes de empezar.`,
          `\n\nMANDATORY READING: ${faltan} lessons do not fit; read tasks/lessons.md before starting.`,
          reglas
        )
      : pie)
  );
}

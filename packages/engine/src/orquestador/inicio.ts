import { existsSync, readdirSync, readFileSync } from "fs";
import { extname, join } from "path";
import { leerLecciones } from "./lecciones.js";
import { cargarReglas, type Reglas } from "./reglas.js";

// Contexto al abrir sesión: el índice del feature map y las lecciones del proyecto, para que el agente los tenga
// antes de buscar a ciegas. Si el proyecto no tiene mapa, el encargo de crearlo. Claude Code corta el texto de un
// hook hacia los 10.000 caracteres.

export const MAX_INICIO = 9500;
const MAX_MAPA = 4000;
/** Por debajo de esto un mapa no compensa: se encuentra todo con una búsqueda */
export const MIN_FICHEROS_MAPA = 15;

export interface Inicio {
  texto: string;
  ficheros: string[];
  /** El proyecto no tenía mapa y se ha pedido crearlo */
  crearMapa?: boolean;
}

export const ENCARGO_MAPA =
  "ESTE PROYECTO NO TIENE FEATURE MAP (docs/feature_map/). Créalo en esta sesión con la skill feature-map, antes de la primera tarea o junto a ella: " +
  "4-8 funcionalidades de usuario, cada nombre de fichero y función comprobado con grep. Si tienes subagentes, reparte la localización en el barato " +
  "(una funcionalidad por llamada). Dile al usuario en una línea que lo vas a crear; si te pide que no, no insistas. " +
  "Desde la próxima sesión se cargará solo y guiará cada tarea.";

export const ENCARGO_LECCIONES =
  "Cuando el usuario te corrija, apunta la lección en tasks/lessons.md (créalo si no existe): un bloque «## título (fecha)» con una línea «- Regla: …». " +
  "Se carga en cada sesión y viaja a los subagentes.";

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

export function contextoInicial(root: string, reglas: Reglas = cargarReglas()): Inicio | null {
  const partes: string[] = [];
  const ficheros: string[] = [];
  let crearMapa = false;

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
      "FEATURE MAP del proyecto (docs/feature_map/). Antes de buscar dónde está una funcionalidad, localízala en esta tabla y lee SOLO su mapa. Si tocas o mueves una funcionalidad, actualiza su mapa.\n\n" +
        tabla
    );
    ficheros.push(readme);
  } else if ((reglas.medico.mapa_ausente ?? "aviso") !== "apagado" && contarCodigo(root) >= MIN_FICHEROS_MAPA) {
    partes.push(ENCARGO_MAPA);
    crearMapa = true;
  }

  const lessons = join(root, "tasks", "lessons.md");
  const texto = existsSync(lessons) ? readFileSync(lessons, "utf8").trim() : "";
  if (texto) {
    const cabecera = "LECCIONES DEL PROYECTO (tasks/lessons.md), de obligado cumplimiento:\n\n";
    const libre = MAX_INICIO - partes.reduce((n, p) => n + p.length + 2, 0) - cabecera.length;
    if (texto.length <= libre) partes.push(cabecera + texto);
    else partes.push(cabecera + soloReglas(root, libre));
    ficheros.push(lessons);
  } else if (crearMapa) {
    partes.push(ENCARGO_LECCIONES);
  }

  return partes.length ? { texto: partes.join("\n\n"), ficheros, ...(crearMapa ? { crearMapa } : {}) } : null;
}

/** Cuando el fichero no cabe: la regla de cada lección, y el fichero para el detalle. */
function soloReglas(root: string, libre: number): string {
  const pie = "\n\nSolo van las reglas; el contexto de cada una está en tasks/lessons.md.";
  const reglas = leerLecciones(root).map((l) => `- ${l.titulo}: ${l.regla.replace(/\s+/g, " ")}`);
  const caben: string[] = [];
  let largo = 0;
  for (const r of reglas) {
    if (largo + r.length + 1 > libre - pie.length - 120) break;
    caben.push(r);
    largo += r.length + 1;
  }
  const faltan = reglas.length - caben.length;
  return (
    caben.join("\n") +
    (faltan ? `\n\nLECTURA OBLIGATORIA: faltan ${faltan} lecciones que no caben; lee tasks/lessons.md antes de empezar.` : pie)
  );
}

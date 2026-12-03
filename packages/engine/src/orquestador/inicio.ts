import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { leerLecciones } from "./lecciones.js";

// Contexto al abrir sesión: el índice del feature map y las lecciones del proyecto, para que el agente los tenga
// antes de buscar a ciegas. Claude Code corta el texto de un hook hacia los 10.000 caracteres.

export const MAX_INICIO = 9500;
const MAX_MAPA = 4000;

export interface Inicio {
  texto: string;
  ficheros: string[];
}

export function contextoInicial(root: string): Inicio | null {
  const partes: string[] = [];
  const ficheros: string[] = [];

  const readme = join(root, "docs", "feature_map", "README.md");
  if (existsSync(readme)) {
    const tabla = readFileSync(readme, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.startsWith("|"))
      .join("\n")
      .slice(0, MAX_MAPA);
    if (tabla) {
      partes.push(
        "FEATURE MAP del proyecto (docs/feature_map/). Antes de buscar dónde está una funcionalidad, localízala en esta tabla y lee SOLO su mapa. Si tocas o mueves una funcionalidad, actualiza su mapa.\n\n" +
          tabla
      );
      ficheros.push(readme);
    }
  }

  const lessons = join(root, "tasks", "lessons.md");
  const texto = existsSync(lessons) ? readFileSync(lessons, "utf8").trim() : "";
  if (texto) {
    const cabecera = "LECCIONES DEL PROYECTO (tasks/lessons.md), de obligado cumplimiento:\n\n";
    const libre = MAX_INICIO - partes.reduce((n, p) => n + p.length + 2, 0) - cabecera.length;
    if (texto.length <= libre) partes.push(cabecera + texto);
    else partes.push(cabecera + soloReglas(root, libre));
    ficheros.push(lessons);
  }

  return partes.length ? { texto: partes.join("\n\n"), ficheros } : null;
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

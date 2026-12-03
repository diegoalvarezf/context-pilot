import { existsSync, readFileSync } from "fs";
import { basename, join } from "path";
import { raices } from "./texto.js";

// Lecciones de tasks/lessons.md: un bloque por "## título (fecha)". Se sacan solo las que casan con la tarea.

export interface Leccion {
  proyecto: string;
  titulo: string;
  /** La línea "Regla: …" si la hay; si no, el bloque recortado */
  regla: string;
  texto: string;
}

export function leerLecciones(root: string): Leccion[] {
  const f = join(root, "tasks", "lessons.md");
  if (!existsSync(f)) return [];
  const proyecto = basename(root);
  const out: Leccion[] = [];
  let actual: { titulo: string; lineas: string[] } | null = null;
  const cerrar = () => {
    if (!actual) return;
    const texto = actual.lineas.join("\n").trim();
    const regla = actual.lineas.find((l) => /^\s*-?\s*\*{0,2}Regla\*{0,2}:/i.test(l));
    out.push({
      proyecto,
      titulo: actual.titulo,
      regla: (regla ?? texto).replace(/^\s*-?\s*\*{0,2}Regla\*{0,2}:\s*/i, "").trim().slice(0, 400),
      texto,
    });
  };
  for (const l of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = l.match(/^##\s+(.+)$/);
    if (m) {
      cerrar();
      actual = { titulo: m[1].trim(), lineas: [] };
    } else if (actual) actual.lineas.push(l);
  }
  cerrar();
  return out;
}

export interface LeccionPuntuada extends Leccion {
  puntos: number;
  comunes: string[];
}

/**
 * Lecciones que comparten vocabulario con la tarea, ponderado por rareza (idf) entre todas las lecciones.
 * Hacen falta ≥3 raíces en común y una puntuación mínima: una sola palabra coincidente es casualidad.
 */
export function leccionesPara(tarea: string, lecciones: Leccion[], limite = 3, minimo = 6): LeccionPuntuada[] {
  if (lecciones.length === 0) return [];
  const bolsas = lecciones.map((l) => new Set(raices(`${l.titulo} ${l.texto}`)));
  const df = new Map<string, number>();
  for (const b of bolsas) for (const r of b) df.set(r, (df.get(r) ?? 0) + 1);
  const n = lecciones.length;
  const pedidas = raices(tarea);
  return lecciones
    .map((l, i) => {
      const comunes = pedidas.filter((r) => bolsas[i].has(r));
      // Cada raíz común vale 1 más su rareza: con pocas lecciones manda cuántas coinciden
      const puntos = comunes.reduce((s, r) => s + 1 + Math.log(n / (df.get(r) ?? 1)), 0);
      return { ...l, puntos, comunes };
    })
    .filter((l) => l.comunes.length >= 3 && l.puntos >= minimo)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, limite);
}

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "fs";
import { dirname, join, resolve } from "path";
import { carpetaCopias, copiarAntesDeEditar } from "./policia.js";

// Las copias que la Policía hace antes de cada edición (BASE_COPIAS/<proyecto>/<ruta>/<fecha>.ext): listarlas y
// devolver una al sitio. Restaurar también copia antes lo que hay, así que se puede deshacer.

export interface Copia {
  ruta: string;
  /** "YYYYMMDD-HHMMSS" */
  sello: string;
  fecha: Date;
  bytes: number;
}

const fechaDe = (s: string): Date => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13), +s.slice(13, 15));

/** Copias del fichero, la más reciente primero. */
export function listarCopias(fichero: string): Copia[] {
  const dir = carpetaCopias(resolve(fichero));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => /^\d{8}-\d{6}/.test(n))
    .sort()
    .reverse()
    .map((n) => {
      const ruta = join(dir, n);
      const sello = n.slice(0, 15);
      return { ruta, sello, fecha: fechaDe(sello), bytes: statSync(ruta).size };
    });
}

/** Devuelve al sitio la copia `n` (1 = la más reciente). Lanza si no existe. */
export function restaurarCopia(fichero: string, n = 1): Copia {
  const abs = resolve(fichero);
  const copias = listarCopias(abs);
  const copia = copias[n - 1];
  if (!copia) throw new Error(`no copy #${n} of ${abs} (${copias.length} available)`);
  if (existsSync(abs)) copiarAntesDeEditar(abs);
  else mkdirSync(dirname(abs), { recursive: true });
  copyFileSync(copia.ruta, abs);
  return copia;
}

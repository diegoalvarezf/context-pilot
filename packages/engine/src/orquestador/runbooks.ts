import { existsSync, readdirSync, readFileSync } from "fs";
import { basename, join } from "path";
import { clasificar } from "./guia.js";
import { cargarReglas, carpetaRunbooksComun, tx, type Reglas } from "./reglas.js";
import { contieneFrase, normalizar } from "./texto.js";

// Runbooks de incidencias: markdown con frontmatter (titulo, senales, errores, proyectos, actualizado) que dice
// cómo resolver una incidencia recurrente. Se avisa de ellos cuando la petición los nombra con seguridad.

export interface Runbook {
  ruta: string;
  titulo: string;
  /** Frases que delatan la incidencia (hacen falta 2, o 1 si la petición ya es una incidencia) */
  senales: string[];
  /** Códigos o textos de error (con 1 basta) */
  errores: string[];
  /** `*` = todos; si no, nombres de carpeta de proyecto */
  proyectos: string[];
  actualizado?: string;
}

export interface RunbookElegido {
  ruta: string;
  titulo: string;
  /** Qué casó, para decirlo al agente */
  casan: string[];
}

export const MAX_RUNBOOKS = 2;

function quitarComillas(s: string): string {
  const t = s.trim();
  return /^(".*"|'.*')$/.test(t) && t.length >= 2 ? t.slice(1, -1) : t;
}

/** Lista en línea `[a, "b, c", d]` (respeta comillas) o un valor suelto. */
function parsearLista(v: string): string[] {
  const t = v.trim();
  const interior = t.startsWith("[") && t.endsWith("]") ? t.slice(1, -1) : t;
  const out: string[] = [];
  let actual = "";
  let comilla = "";
  for (const c of interior) {
    if (comilla) {
      if (c === comilla) comilla = "";
      else actual += c;
    } else if (c === '"' || c === "'") comilla = c;
    else if (c === ",") {
      out.push(actual);
      actual = "";
    } else actual += c;
  }
  out.push(actual);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Frontmatter `clave: valor` con listas en línea o en bloque (`- x`). Nunca lanza. */
export function parsearRunbook(texto: string, ruta: string): Runbook | null {
  const m = texto.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const campos = new Map<string, string[]>();
  let clave = "";
  for (const linea of m[1].split(/\r?\n/)) {
    const item = linea.match(/^\s+-\s+(.*)$/);
    if (item && clave) {
      campos.get(clave)!.push(quitarComillas(item[1]));
      continue;
    }
    const kv = linea.match(/^([A-Za-z_ñÑ]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    clave = normalizar(kv[1]).replace(/ /g, "_");
    campos.set(clave, kv[2].trim() ? parsearLista(kv[2]) : []);
  }
  const senales = campos.get("senales") ?? [];
  const errores = campos.get("errores") ?? [];
  if (senales.length === 0 && errores.length === 0) return null;
  return {
    ruta,
    titulo: (campos.get("titulo") ?? [])[0] ?? basename(ruta, ".md"),
    senales,
    errores,
    proyectos: (campos.get("proyectos") ?? ["*"]).length ? campos.get("proyectos") ?? ["*"] : ["*"],
    actualizado: (campos.get("actualizado") ?? [])[0],
  };
}

/** Todos los runbooks de los directorios (solo `.md` del primer nivel). Un fichero o carpeta ilegible se ignora. */
export function leerRunbooks(dirs: string[]): Runbook[] {
  const out: Runbook[] = [];
  const vistos = new Set<string>();
  for (const dir of dirs) {
    try {
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).sort()) {
        if (!/\.md$/i.test(f) || /^readme\.md$/i.test(f)) continue;
        const ruta = join(dir, f);
        if (vistos.has(ruta.toLowerCase())) continue;
        vistos.add(ruta.toLowerCase());
        try {
          const r = parsearRunbook(readFileSync(ruta, "utf8"), ruta);
          if (r) out.push(r);
        } catch {
          // fichero ilegible
        }
      }
    } catch {
      // carpeta ilegible
    }
  }
  return out;
}

/**
 * Los runbooks que casan con la petición, los mejores primero (máximo 2). Un error basta; las señales piden 2,
 * o 1 si la petición se clasifica como incidencia. `proyecto` es el nombre de carpeta del proyecto.
 */
export function elegirRunbooks(peticion: string, dirs: string[], proyecto: string, reglas: Reglas = cargarReglas()): RunbookElegido[] {
  const texto = normalizar(peticion);
  if (!texto) return [];
  const incidencia = clasificar(peticion, reglas)?.tipo === "incidencia";
  const elegidos: (RunbookElegido & { puntos: number })[] = [];
  for (const r of leerRunbooks(dirs)) {
    if (!r.proyectos.includes("*") && !r.proyectos.some((p) => normalizar(p) === normalizar(proyecto))) continue;
    const errores = r.errores.filter((e) => contieneFrase(texto, e));
    const senales = r.senales.filter((s) => contieneFrase(texto, s));
    const vale = errores.length > 0 || senales.length >= 2 || (incidencia && senales.length >= 1);
    if (!vale) continue;
    elegidos.push({ ruta: r.ruta, titulo: r.titulo, casan: [...errores, ...senales], puntos: errores.length * 2 + senales.length });
  }
  return elegidos
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, MAX_RUNBOOKS)
    .map(({ puntos: _p, ...r }) => r);
}

/** Carpetas de runbooks: las de las reglas y `<raíz>/docs/runbooks`. */
export function dirsRunbooks(root: string | undefined, reglas: Reglas = cargarReglas()): string[] {
  const dirs = [...(reglas.runbooks_dirs ?? []), carpetaRunbooksComun()];
  if (root) dirs.push(join(root, "docs", "runbooks"));
  return [...new Set(dirs)];
}

/** Una línea por runbook: "Runbook: <ruta> (casó: …). Léelo antes de diagnosticar." */
export function lineasRunbook(peticion: string, root: string | undefined, reglas: Reglas = cargarReglas()): { texto: string; ruta: string }[] {
  const dirs = dirsRunbooks(root, reglas);
  if (dirs.length === 0) return [];
  return elegirRunbooks(peticion, dirs, root ? basename(root.replace(/[\\/]+$/, "")) : "", reglas).map((r) => ({
    ruta: r.ruta,
    texto: tx(
      `Runbook: ${r.ruta} (casó: ${r.casan.join(", ")}). Léelo antes de diagnosticar.`,
      `Runbook: ${r.ruta} (matched: ${r.casan.join(", ")}). Read it before diagnosing.`,
      reglas
    ),
  }));
}

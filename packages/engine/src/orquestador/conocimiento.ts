import { existsSync, readFileSync } from "fs";
import { homedir } from "os";
import { basename, join, resolve } from "path";
import type { DatabaseSync } from "node:sqlite";
import { aplicarAlias, cargarReglas, tx, type Reglas } from "./reglas.js";
import { leerLecciones, leccionesPara, type LeccionPuntuada } from "./lecciones.js";
import { elegirMapa, filasMapa, type MapaElegido } from "./guia.js";

// Puente entre proyectos: índice de proyectos (~/.context-pilot/proyectos.md), tablas compartidas,
// lecciones y feature maps de otros proyectos.

export interface Proyecto {
  nombre: string;
  ruta: string;
  destino: string;
  bbdd: string;
  /** "Reglas por proyecto" del índice */
  reglas?: string;
}

const celdas = (linea: string) => linea.split("|").slice(1, -1).map((c) => c.trim());
const sinComillas = (s: string) => s.replace(/`/g, "").replace(/\*\*/g, "").trim();

/** Fichero del índice de proyectos: el de las reglas o, si no hay, ~/.context-pilot/proyectos.md. */
export function ficheroProyectos(file: string = cargarReglas().proyectos_md): string {
  return file ? file.replace(/^~(?=[\\/])/, homedir()) : join(process.env.CONTEXT_PILOT_HOME || join(homedir(), ".context-pilot"), "proyectos.md");
}

/**
 * Proyectos de las tablas de proyectos.md, con <base> y repos\ expandidos a rutas absolutas.
 * Los bloques de código (``` … ```) son ejemplo y no cuentan.
 */
export function leerProyectos(file: string = cargarReglas().proyectos_md): Proyecto[] {
  file = ficheroProyectos(file);
  if (!existsSync(file)) return [];
  let enBloque = false;
  const texto = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => {
      if (/^\s*```/.test(l)) {
        enBloque = !enBloque;
        return false;
      }
      return !enBloque;
    })
    .join("\n");
  const base = texto.match(/`([^`]+)`\s*→\s*`<base>`/)?.[1] ?? "";
  const repos = texto.match(/\*\*Repos Git:\*\*\s*`([^`]+)`/)?.[1] ?? join(homedir(), "repos");
  const out: Proyecto[] = [];
  const reglas = new Map<string, string>();
  for (const l of texto.split(/\r?\n/)) {
    const r = l.match(/^-\s+\*\*([^:*]+):\*\*\s*(.+)$/);
    if (r) for (const n of r[1].split("/")) reglas.set(n.trim(), r[2].trim());
  }
  for (const l of texto.split(/\r?\n/)) {
    if (!/^\|\s*`/.test(l)) continue;
    const c = celdas(l);
    if (c.length < 3) continue;
    const nombre = c[0].match(/`([^`]+)`/)?.[1];
    const rutaCruda = c[1].match(/`([^`]+)`/)?.[1];
    if (!nombre || !rutaCruda) continue;
    let ruta = rutaCruda;
    if (ruta.startsWith("<base>")) ruta = base + ruta.slice("<base>".length);
    else if (/^repos[\\/]/.test(ruta)) ruta = join(repos, ruta.slice("repos".length + 1));
    out.push({
      nombre,
      ruta: process.platform === "win32" ? ruta.replace(/\//g, "\\") : ruta,
      destino: sinComillas(c.length >= 5 ? c[2] : c[2]),
      bbdd: sinComillas(c[c.length - 1]),
      reglas: reglas.get(nombre),
    });
  }
  return out;
}

const k = (p: string) => resolve(p).replace(/\\/g, "/").toLowerCase();

/** El proyecto del índice al que pertenece una ruta (el más largo que la contiene). */
export function proyectoDe(ruta: string, proyectos: Proyecto[]): Proyecto | null {
  const r = k(ruta);
  let mejor: Proyecto | null = null;
  for (const p of proyectos) {
    const kp = k(p.ruta);
    if ((r === kp || r.startsWith(kp + "/")) && (!mejor || kp.length > k(mejor.ruta).length)) mejor = p;
  }
  return mejor;
}

/** Nombres cualificados bd.tabla en un texto, para las bases de `bases_datos` de las reglas. */
export function tablasEn(texto: string, bases: string[] = cargarReglas().bases_datos): string[] {
  if (!bases.length) return [];
  const re = new RegExp(`\\b(${bases.join("|")})\\.([A-Za-z0-9_]{3,})\\b`, "g");
  const out = new Set<string>();
  for (const m of texto.matchAll(re)) out.add(`${m[1]}.${m[2]}`.toLowerCase());
  return [...out];
}

export interface UsoTabla {
  proyecto: string;
  raiz: string;
  ficheros: string[];
}

/**
 * Qué proyectos indexados nombran la tabla en su código (por el contenido de los chunks del índice). Busca el
 * nombre de la tabla aunque el código no lo cualifique; un proyecto indexado con varias rutas cuenta una vez.
 */
export function usosDeTabla(db: DatabaseSync, tabla: string, limitePorProyecto = 6): UsoTabla[] {
  const partes = tabla.toLowerCase().split(".");
  const nombre = partes[partes.length - 1];
  const filas = db
    .prepare(
      `SELECT p.root_path AS raiz, f.path AS path
         FROM chunks c JOIN files f ON f.id = c.file_id JOIN projects p ON p.id = f.project_id
        WHERE lower(c.content) LIKE ? GROUP BY p.root_path, f.path ORDER BY p.root_path, f.path`
    )
    .all(`%${nombre}%`) as Array<{ raiz: string; path: string }>;
  const por = new Map<string, { raiz: string; ficheros: Set<string> }>();
  for (const f of filas) {
    const raiz = aplicarAlias(f.raiz);
    const clave = raiz.replace(/\\/g, "/").toLowerCase();
    const e = por.get(clave) ?? { raiz, ficheros: new Set<string>() };
    e.ficheros.add(f.path);
    por.set(clave, e);
  }
  return [...por.values()].map(({ raiz, ficheros }) => {
    const lista = [...ficheros].sort();
    return {
      proyecto: basename(raiz),
      raiz,
      ficheros: lista.slice(0, limitePorProyecto).concat(lista.length > limitePorProyecto ? [`… (+${lista.length - limitePorProyecto})`] : []),
    };
  });
}

export interface Cruce {
  leccion?: LeccionPuntuada;
  mapa?: MapaElegido & { proyecto: string; raiz: string };
}

/**
 * Lo mejor de OTROS proyectos para esta tarea: como mucho una lección y un mapa, y solo con puntuación alta
 * (más exigente que dentro del propio proyecto, para no meter ruido).
 */
export function cruceEntreProyectos(tarea: string, raizActual: string, raices: string[]): Cruce {
  const otras = raices.filter((r) => k(r) !== k(raizActual) && existsSync(r));
  const lecciones = otras.flatMap((r) => leerLecciones(r));
  const leccion = leccionesPara(tarea, lecciones, 1, 6)[0];
  let mapa: Cruce["mapa"];
  for (const r of otras) {
    const m = elegirMapa(tarea, filasMapa(r));
    if (m && m.puntos >= 3 && (!mapa || m.puntos > mapa.puntos)) mapa = { ...m, proyecto: basename(r), raiz: r };
  }
  return { ...(leccion ? { leccion } : {}), ...(mapa ? { mapa } : {}) };
}

/** Texto de la tool `conocimiento`. */
export function describirProyecto(p: Proyecto, reglas: Reglas = cargarReglas()): string {
  return [
    `${tx("Proyecto", "Project", reglas)} ${p.nombre}: ${p.ruta}`,
    `${tx("Destino", "Target", reglas)}: ${p.destino}`,
    `${tx("BBDD", "Database", reglas)}: ${p.bbdd}`,
    ...(p.reglas ? [`${tx("Reglas", "Rules", reglas)}: ${p.reglas}`] : []),
  ].join("\n");
}

export function reglasParaAgente(reglas: Reglas, agente: string): string {
  const perfil = reglas.agentes[agente] ?? reglas.agentes.claude;
  const policia = reglas.policia
    .filter((r) => r.nivel !== "apagado" && (!r.agentes || r.agentes.includes(agente)))
    .map((r) => `- [${r.nivel}] ${r.motivo}`);
  return [
    tx(
      `Delegación (${agente}): búsquedas y cambios literales → ${perfil.barato}; cambios acotados → ${perfil.medio}; causa desconocida, diseño o plan → ${perfil.caro}; revisión de un diff → ${perfil.revisor ?? perfil.caro}.`,
      `Delegation (${agente}): searches and literal changes → ${perfil.barato}; bounded changes → ${perfil.medio}; unknown cause, design or plan → ${perfil.caro}; reviewing a diff → ${perfil.revisor ?? perfil.caro}.`,
      reglas
    ),
    "",
    tx("Reglas que se hacen cumplir:", "Enforced rules:", reglas),
    ...policia,
    "",
    tx("Reglas para subagentes:", "Rules for subagents:", reglas),
    ...reglas.brief.map((b) => `- ${b}`),
    "",
    tx(
      `Ficheros protegidos (piden confirmación): ${reglas.protegidos_globales.join(", ")} + los "protegidos" del .claude/deploy.json del proyecto.`,
      `Protected files (ask for confirmation): ${reglas.protegidos_globales.join(", ")} + the "protegidos" of the project's .claude/deploy.json.`,
      reglas
    ),
  ].join("\n");
}

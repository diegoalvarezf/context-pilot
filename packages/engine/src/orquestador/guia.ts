import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { cargarReglas, pasoParaAgente, tx, type Reglas } from "./reglas.js";
import { contieneFrase, normalizar } from "./texto.js";

// Guía: qué tipo de petición es, qué mapa del feature map aplica y a quién mandar cada parte.
// Precisión antes que cobertura: ante la duda no dice nada.

export interface Clasificacion {
  tipo: string;
  ruta: string[];
  /** Palabras que lo delataron */
  señales: string[];
}

/** El tipo de la petición según las reglas de la guía, o null si nada casa o hay empate entre tipos. */
export function clasificar(peticion: string, reglas: Reglas = cargarReglas()): Clasificacion | null {
  const texto = normalizar(peticion);
  const puntos = reglas.guia
    .map((g) => ({ g, señales: g.si.filter((s) => contieneFrase(texto, s)) }))
    .filter((x) => x.señales.length > 0)
    .sort((a, b) => b.señales.length - a.señales.length);
  if (puntos.length === 0) return null;
  // Un empate entre tipos distintos es duda: el primero gana solo si en reglas va antes (prioridad explícita)
  const mejor = puntos[0];
  return { tipo: mejor.g.tipo, ruta: mejor.g.ruta, señales: mejor.señales };
}

export interface FilaMapa {
  funcionalidad: string;
  fichero: string;
  nombres: string[];
}

/** Filas de la tabla del README del feature map: | Funcionalidad | [`fichero`](fichero) | cómo la nombran | */
export function filasMapa(root: string): FilaMapa[] {
  const readme = join(root, "docs", "feature_map", "README.md");
  if (!existsSync(readme)) return [];
  const filas: FilaMapa[] = [];
  for (const linea of readFileSync(readme, "utf8").split(/\r?\n/)) {
    if (!/^\|/.test(linea)) continue;
    const celdas = linea.split("|").slice(1, -1).map((c) => c.trim());
    if (celdas.length < 3) continue;
    const m = celdas[1].match(/\(([^)]+\.md)\)/) ?? celdas[1].match(/`([^`]+\.md)`/);
    if (!m) continue;
    filas.push({
      funcionalidad: celdas[0].replace(/\*\*/g, ""),
      fichero: m[1],
      nombres: celdas[2]
        .replace(/["“”]/g, ",")
        .split(/[,;/]/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 3),
    });
  }
  return filas;
}

export interface MapaElegido {
  fila: FilaMapa;
  puntos: number;
  casan: string[];
}

/**
 * El mapa de la funcionalidad que nombra la petición. Una frase de varias palabras vale tantos puntos
 * como palabras; una suelta, uno. Solo se elige si el mejor saca ≥2 puntos, o ≥1 y nadie más casa.
 */
export function elegirMapa(peticion: string, filas: FilaMapa[]): MapaElegido | null {
  const texto = normalizar(peticion);
  const puntuadas = filas
    .map((fila) => {
      const casan = [fila.funcionalidad, ...fila.nombres].filter((n) => contieneFrase(texto, n));
      const puntos = [...new Set(casan.map((c) => normalizar(c)))].reduce((s, c) => s + c.split(" ").length, 0);
      return { fila, puntos, casan };
    })
    .filter((x) => x.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos);
  if (puntuadas.length === 0) return null;
  const [mejor, segundo] = puntuadas;
  if (segundo && segundo.puntos >= mejor.puntos) return null;
  if (mejor.puntos < 2 && segundo) return null;
  return mejor;
}

/** "Ruta: incidencia en mapa docs/feature_map/04_x.md → diagnóstico → opus · …" o null si no hay nada seguro que decir. */
export function lineaRuta(
  peticion: string,
  opciones: { root?: string; agente?: string; reglas?: Reglas } = {}
): { texto: string; tipo?: string; mapa?: string } | null {
  const reglas = opciones.reglas ?? cargarReglas();
  const agente = opciones.agente ?? "claude";
  const c = clasificar(peticion, reglas);
  const m = opciones.root ? elegirMapa(peticion, filasMapa(opciones.root)) : null;
  if (!c && !m) return null;
  const partes: string[] = [];
  if (c) partes.push(c.tipo);
  if (m) partes.push(`${tx("mapa", "map", reglas)} docs/feature_map/${m.fila.fichero}`);
  const pasos = c ? c.ruta.map((p) => pasoParaAgente(p, agente, reglas)).join(" · ") : "";
  return {
    texto: `${tx("Ruta", "Route", reglas)}: ${partes.join(tx(" en ", " in ", reglas))}${pasos ? ` → ${pasos}` : ""}`,
    tipo: c?.tipo,
    mapa: m?.fila.fichero,
  };
}

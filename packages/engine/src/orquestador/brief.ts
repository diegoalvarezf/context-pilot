import { basename } from "path";
import type { IContextEngine } from "../types.js";
import { aplicarAlias, cargarReglas, esRutaVieja, pasoParaAgente, tx, type Reglas } from "./reglas.js";
import { clasificar, elegirMapa, filasMapa } from "./guia.js";
import { lineasRunbook } from "./runbooks.js";
import { leerLecciones, leccionesPara } from "./lecciones.js";

// Brief de entrada para un subagente: lo que necesita para no empezar a ciegas ni en la carpeta equivocada.

/** Confianza mínima del mapa de código para poner ficheros en el brief (si no, solo ruta, reglas y lecciones) */
export const BRIEF_MIN_CONFIDENCE = 0.35;
const BRIEF_BUDGET = 450;

export interface BriefInput {
  /** Raíz del proyecto (se le aplica el alias de rutas) */
  root: string;
  /** El encargo del subagente */
  tarea: string;
  /** Agente de la sesión: claude | antigravity */
  agente?: string;
  /** Tipo de subagente o modelo, para el tono del brief */
  subagente?: string;
}

export interface Brief {
  texto: string;
  ficheros: string[];
  lecciones: string[];
  mapa?: string;
}

export function componerBrief(engine: IContextEngine | null, input: BriefInput, reglas: Reglas = cargarReglas()): Brief {
  const root = aplicarAlias(input.root, reglas);
  const partes: string[] = [tx(`BRIEF de context-pilot para este encargo (proyecto ${basename(root)}).`, `context-pilot BRIEF for this task (project ${basename(root)}).`, reglas)];
  const vieja = esRutaVieja(input.root, reglas);
  partes.push(
    tx(
      `Ruta del proyecto: ${root}. Usa siempre esta ruta${vieja ? " (la que te llegó es la antigua, que ya no sincroniza)" : ""}; si tu directorio de trabajo es otro, no trabajes en él.`,
      `Project path: ${root}. Always use this path${vieja ? " (the one you received is the old one, which no longer syncs)" : ""}; if your working directory is different, do not work in it.`,
      reglas
    )
  );

  const m = elegirMapa(input.tarea, filasMapa(root));
  if (m)
    partes.push(
      tx(
        `Mapa de la funcionalidad: ${root}\\docs\\feature_map\\${m.fila.fichero} (léelo antes de buscar).`,
        `Feature map: ${root}\\docs\\feature_map\\${m.fila.fichero} (read it before searching).`,
        reglas
      )
    );

  const c = clasificar(input.tarea, reglas);
  if (c && !input.subagente) partes.push(`${tx("Tipo", "Type", reglas)}: ${c.tipo} → ${c.ruta.map((p) => pasoParaAgente(p, input.agente ?? "claude", reglas)).join(" · ")}`);

  for (const rb of lineasRunbook(input.tarea, root, reglas)) partes.push(rb.texto);

  let ficheros: string[] = [];
  if (engine) {
    try {
      const mapa = engine.pilot({ projectPath: root, task: input.tarea, budget: BRIEF_BUDGET });
      if (mapa.files.length && mapa.confidence >= BRIEF_MIN_CONFIDENCE) {
        ficheros = mapa.files.slice(0, 6).map((f) => f.path);
        partes.push(tx(`Ficheros probables (índice de código, confianza ${Math.round(mapa.confidence * 100)} %): ${ficheros.join(", ")}`, `Likely files (code index, confidence ${Math.round(mapa.confidence * 100)} %): ${ficheros.join(", ")}`, reglas));
      }
    } catch {
      // sin índice, el brief va sin ficheros
    }
  }

  // Un subagente barato hace algo mecánico: como mucho una lección, y solo si casa mucho
  const baratos = Object.values(reglas.agentes).map((p) => p.barato.toLowerCase());
  const barato = !!input.subagente && (baratos.includes(input.subagente.toLowerCase()) || /haiku|flash_lite|explore/i.test(input.subagente));
  const lecciones = leccionesPara(input.tarea, leerLecciones(root), barato ? 1 : 2, barato ? 8 : 6);
  if (lecciones.length) {
    partes.push(tx("Lecciones del proyecto que aplican:", "Project lessons that apply:", reglas));
    for (const l of lecciones) partes.push(`- ${l.titulo}: ${l.regla}`);
  }

  partes.push(tx("Reglas:", "Rules:", reglas));
  for (const r of reglas.brief) partes.push(`- ${r}`);

  return { texto: partes.join("\n"), ficheros, lecciones: lecciones.map((l) => l.titulo), mapa: m?.fila.fichero };
}

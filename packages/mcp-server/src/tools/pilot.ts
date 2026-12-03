import { z } from "zod";
import { aplicarAlias, cruceEntreProyectos, formatHandoffHeader, isRecentHandoff, leerProyectos, cargarReglas, lineaRuta, lineasRunbook, type IContextEngine } from "context-pilot-engine";
import { existsSync } from "node:fs";

export const pilotSchema = z.object({
  task: z.string().min(1).describe("What you are about to do, in plain words (the user's request works)"),
  files: z.array(z.string()).optional().describe("Files you already know are involved, if any"),
  budget: z.number().optional().default(1500).describe("Max tokens for the map"),
  path: z.string().optional().describe("Optional project root path on disk; defaults to the server working directory"),
});

export type PilotInput = z.infer<typeof pilotSchema>;

/** La línea de ruta (tipo, mapa y a quién delegar) y, si casa fuerte, una lección o mapa de otro proyecto. */
export function guidance(task: string, projectPath: string, agent: string): string {
  const out: string[] = [];
  const root = aplicarAlias(projectPath);
  const r = lineaRuta(task, { root, agente: agent });
  if (r) out.push(r.texto);
  for (const rb of lineasRunbook(task, root)) out.push(rb.texto);
  try {
    const raices = [...new Set(leerProyectos(cargarReglas().proyectos_md).map((x) => x.ruta).filter((x) => existsSync(x)))];
    const c = cruceEntreProyectos(task, root, raices);
    if (c.leccion) out.push(`De ${c.leccion.proyecto}: ${c.leccion.titulo} — ${c.leccion.regla}`);
    if (c.mapa) out.push(`Mapa de ${c.mapa.proyecto}: ${c.mapa.raiz}\\docs\\feature_map\\${c.mapa.fila.fichero}`);
  } catch {
    // sin índice de proyectos no hay cruce
  }
  return out.join("\n");
}

export async function handlePilot(input: PilotInput, engine: IContextEngine, projectPath: string, agent = "claude"): Promise<string> {
  projectPath = aplicarAlias(projectPath);
  await engine.ensureFresh({ projectPath });
  const r = engine.pilot({ projectPath, task: input.task, files: input.files, budget: input.budget ?? 1500 });

  let header = "";
  const handoff = engine.getHandoffRecord?.({ projectPath });
  if (handoff && isRecentHandoff(handoff)) {
    header = `${formatHandoffHeader(handoff)}\n\n`;
  }
  const route = guidance(input.task, projectPath, agent);
  if (route) header += `${route}\n\n`;

  if (r.files.length === 0) {
    const emptyMsg = "context-pilot: nothing in the index matches this task. Explore as usual.";
    return header ? `${header}${emptyMsg}` : emptyMsg;
  }
  return `${header}${r.text}\n(map: ~${r.tokens} tokens; reading these files in full: ~${r.tokensIfRead})`;
}

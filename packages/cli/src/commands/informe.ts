import { Command } from "commander";
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { ContextEngine } from "context-pilot-engine";
import { analizarTranscript, resumir, type MetricasSesion } from "../informe.js";
import { filterTrace, parseSince, readTrace } from "../trace.js";
import { usefulness } from "../trace.js";

/** Transcripts mayores se saltan: una sesión antigua de cientos de MB no cabe en memoria de golpe */
const MAX_BYTES = 150 * 1024 * 1024;

function transcripts(dir: string, desde: number): Array<{ file: string; sub: boolean }> {
  const out: Array<{ file: string; sub: boolean }> = [];
  const rec = (d: string, sub: boolean, prof: number) => {
    if (prof > 4) return;
    let entradas: string[] = [];
    try {
      entradas = readdirSync(d);
    } catch {
      return;
    }
    for (const n of entradas) {
      const p = join(d, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) rec(p, sub || n === "subagents", prof + 1);
      else if (n.endsWith(".jsonl") && st.mtimeMs >= desde && st.size <= MAX_BYTES) out.push({ file: p, sub });
    }
  };
  rec(dir, false, 0);
  return out;
}

export const informeCommand = new Command("informe")
  .description("Métricas del orquestador: uso de context-pilot antes de buscar, briefs, delegación, tokens, ruido por regla")
  .option("--since <periodo>", "Periodo: 7d, 24h, 30m", "7d")
  .option("--dir <ruta>", "Carpeta de transcripts de Claude Code", join(homedir(), ".claude", "projects"))
  .action((opts: { since: string; dir: string }) => {
    const ms = parseSince(opts.since) ?? 7 * 86_400_000;
    const desde = Date.now() - ms;
    const sesiones: MetricasSesion[] = [];
    const lista = existsSync(opts.dir) ? transcripts(opts.dir, desde) : [];
    for (const t of lista) {
      try {
        sesiones.push(analizarTranscript(readFileSync(t.file, "utf8"), t.sub));
      } catch {
        // transcript ilegible
      }
    }
    const traza = filterTrace(readTrace(), { sinceMs: ms });
    let uso: Array<{ agent: string | null; tool: string; calls: number }> = [];
    const engine = new ContextEngine();
    try {
      uso = engine
        .database()
        .prepare(`SELECT agent, tool, COUNT(*) AS calls FROM mcp_usage WHERE created_at >= ? GROUP BY agent, tool ORDER BY calls DESC`)
        .all(desde) as typeof uso;
    } catch {
      uso = [];
    } finally {
      engine.close();
    }
    const r = resumir(sesiones, traza, uso);
    console.log(`Informe de context-pilot desde ${new Date(desde).toLocaleString()} (${lista.length} transcripts):\n`);
    for (const l of r.lineas) console.log(l);
    const u = usefulness(traza, (p) => {
      try {
        return readFileSync(p, "utf8");
      } catch {
        return null;
      }
    });
    if (u.length) {
      console.log("\nUtilidad de lo sugerido (ficheros abiertos o editados en las 20 llamadas siguientes):");
      for (const x of u) console.log(`  ${x.event}: ${x.callsWithUse}/${x.calls} veces con uso; ${x.used}/${x.suggested} ficheros`);
    }
  });

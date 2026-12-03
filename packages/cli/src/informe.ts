import { cargarReglas, tx } from "context-pilot-engine";
import { toolCallsOf, type ToolCall, type TraceRecord } from "./trace.js";

// Métricas de docs/orquestador.md §7, a partir de los transcripts de Claude Code y de la traza.

export interface MetricasSesion {
  /** ¿Algún uso de herramientas? (si no, no cuenta) */
  conTrabajo: boolean;
  esSubagente: boolean;
  llamadas: number;
  bash: number;
  /** Primera búsqueda (Grep/Glob o grep/rg en terminal), índice en las llamadas; -1 si no hubo */
  primeraBusqueda: number;
  /** Primera llamada a context-pilot que consulta el mapa (pilot, find_symbol, outline, impact_of…) */
  primerPilot: number;
  delegaciones: Record<string, number>;
  tokens: number;
  editaLecciones: number;
  /** ¿Recibió el brief de context-pilot? (solo subagentes) */
  conBrief: boolean;
  /** Mismo comando con error 3+ veces seguidas */
  bucles: number;
}

const BUSQUEDA_SHELL = /(^|[;&]|\|\||\bthen\b|\bdo\b)\s*(grep|rg|egrep|Select-String)\b/i;
const esBusqueda = (c: ToolCall) =>
  c.name === "Grep" || c.name === "Glob" || ((c.name === "Bash" || c.name === "PowerShell") && !/\bssh\b/.test(String(c.input.command ?? "")) && BUSQUEDA_SHELL.test(String(c.input.command ?? "")));
const esPilot = (c: ToolCall) => /^mcp__context-pilot__(?!handoff|index_project|usage_stats)/.test(c.name);

export function analizarTranscript(texto: string, esSubagente: boolean): MetricasSesion {
  const calls = toolCallsOf(texto);
  const delegaciones: Record<string, number> = {};
  for (const c of calls) {
    if (c.name === "Agent" || c.name === "Task") {
      const t = String(c.input.subagent_type ?? "general-purpose");
      delegaciones[t] = (delegaciones[t] ?? 0) + 1;
    }
  }
  let tokens = 0;
  let bucles = 0;
  const errores = new Map<string, number>();
  const comandoDe = new Map<string, string>();
  for (const linea of texto.split("\n")) {
    if (!linea.trim()) continue;
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(linea);
    } catch {
      continue;
    }
    const msg = (j.message ?? {}) as Record<string, unknown>;
    if (j.type === "assistant" && msg.usage) {
      const u = msg.usage as Record<string, number>;
      tokens += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
    }
    const contenido = Array.isArray(msg.content) ? (msg.content as Array<Record<string, unknown>>) : [];
    for (const b of contenido) {
      if (b.type === "tool_use" && (b.name === "Bash" || b.name === "PowerShell")) {
        comandoDe.set(String(b.id), String((b.input as Record<string, unknown>)?.command ?? "").replace(/\s+/g, " ").trim());
      }
      if (b.type === "tool_result" && comandoDe.has(String(b.tool_use_id))) {
        const cmd = comandoDe.get(String(b.tool_use_id))!;
        if (b.is_error) {
          const n = (errores.get(cmd) ?? 0) + 1;
          errores.set(cmd, n);
          if (n === 3) bucles++;
        } else errores.delete(cmd);
      }
    }
  }
  return {
    conTrabajo: calls.length > 0,
    esSubagente,
    llamadas: calls.length,
    bash: calls.filter((c) => c.name === "Bash" || c.name === "PowerShell").length,
    primeraBusqueda: calls.findIndex(esBusqueda),
    primerPilot: calls.findIndex(esPilot),
    delegaciones,
    tokens,
    editaLecciones: calls.filter((c) => /^(Edit|Write|MultiEdit)$/.test(c.name) && /lessons\.md$/i.test(String(c.input.file_path ?? ""))).length,
    conBrief: texto.includes("BRIEF de context-pilot") || texto.includes("context-pilot BRIEF"),
    bucles,
  };
}

const mediana = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)} %` : "—");

export interface Resumen {
  lineas: string[];
}

/** Las métricas del informe, en texto, a partir de las sesiones y la traza del periodo. */
export function resumir(sesiones: MetricasSesion[], traza: TraceRecord[], usoMcp: Array<{ agent: string | null; tool: string; calls: number }>): Resumen {
  const principales = sesiones.filter((s) => !s.esSubagente && s.conTrabajo);
  const subs = sesiones.filter((s) => s.esSubagente && s.conTrabajo);
  const conBusqueda = principales.filter((s) => s.primeraBusqueda >= 0 || s.primerPilot >= 0);
  const pilotPrimero = conBusqueda.filter((s) => s.primerPilot >= 0 && (s.primeraBusqueda < 0 || s.primerPilot < s.primeraBusqueda));
  const deleg: Record<string, number> = {};
  for (const s of principales) for (const [k, v] of Object.entries(s.delegaciones)) deleg[k] = (deleg[k] ?? 0) + v;
  const llamadas = sesiones.reduce((a, s) => a + s.llamadas, 0);

  const dichas = traza.filter((r) => r.result === "said");
  const porRegla = new Map<string, { dicho: number; callado: number }>();
  for (const r of traza) {
    const claves = (r.reason ?? r.event).split(" | ").map((x) => `${r.event} · ${x.split(":").slice(0, 2).join(":").replace(/\d+/g, "N")}`);
    for (const k of claves) {
      const e = porRegla.get(k) ?? { dicho: 0, callado: 0 };
      if (r.result === "said") e.dicho++;
      else e.callado++;
      porRegla.set(k, e);
    }
  }

  const reglas = cargarReglas();
  const t = (es: string, en: string) => tx(es, en, reglas);
  const l: string[] = [];
  l.push(t(`Sesiones principales con trabajo: ${principales.length}; subagentes: ${subs.length}.`, `Main sessions with work: ${principales.length}; subagents: ${subs.length}.`));
  l.push(t(`context-pilot antes de la primera búsqueda: ${pilotPrimero.length}/${conBusqueda.length} (${pct(pilotPrimero.length, conBusqueda.length)}). Objetivo ≥70 %.`, `context-pilot before the first search: ${pilotPrimero.length}/${conBusqueda.length} (${pct(pilotPrimero.length, conBusqueda.length)}). Target ≥70 %.`));
  l.push(
    t(
      `Subagentes con brief: ${subs.filter((s) => s.conBrief).length}/${subs.length} (${pct(subs.filter((s) => s.conBrief).length, subs.length)}); que usan context-pilot: ${subs.filter((s) => s.primerPilot >= 0).length}. Objetivo brief ≥80 %.`,
      `Subagents with brief: ${subs.filter((s) => s.conBrief).length}/${subs.length} (${pct(subs.filter((s) => s.conBrief).length, subs.length)}); using context-pilot: ${subs.filter((s) => s.primerPilot >= 0).length}. Brief target ≥80 %.`
    )
  );
  const delegTxt = Object.entries(deleg).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ");
  l.push(`${t("Delegación desde el principal", "Delegation from the main session")}: ${delegTxt || t("ninguna", "none")}.`);
  l.push(t(`Bash/PowerShell del principal: total ${principales.reduce((a, s) => a + s.bash, 0)}, máx. en una sesión ${Math.max(0, ...principales.map((s) => s.bash))}.`, `Bash/PowerShell in the main session: total ${principales.reduce((a, s) => a + s.bash, 0)}, max in one session ${Math.max(0, ...principales.map((s) => s.bash))}.`));
  l.push(t(`Tokens por sesión principal (in+cache+out), mediana: ${Math.round(mediana(principales.map((s) => s.tokens)) / 1000)}k.`, `Tokens per main session (in+cache+out), median: ${Math.round(mediana(principales.map((s) => s.tokens)) / 1000)}k.`));
  l.push(t(`Comandos en bucle (≥3 errores seguidos): ${sesiones.reduce((a, s) => a + s.bucles, 0)}. Ediciones de lessons.md: ${principales.reduce((a, s) => a + s.editaLecciones, 0)}.`, `Commands in a loop (≥3 errors in a row): ${sesiones.reduce((a, s) => a + s.bucles, 0)}. lessons.md edits: ${principales.reduce((a, s) => a + s.editaLecciones, 0)}.`));
  const porCien = llamadas ? ((dichas.length / llamadas) * 100).toFixed(1) : "—";
  l.push(t(`Intervenciones de context-pilot: ${dichas.length} en ${llamadas} llamadas a herramientas (${porCien} por 100). Objetivo ≤3.`, `context-pilot interventions: ${dichas.length} in ${llamadas} tool calls (${porCien} per 100). Target ≤3.`));
  if (porRegla.size) {
    l.push(t("Por regla (dicho / callado o trazado):", "By rule (said / silent or traced):"));
    for (const [k, v] of [...porRegla.entries()].sort((a, b) => b[1].dicho - a[1].dicho || b[1].callado - a[1].callado).slice(0, 20)) l.push(`  ${k}: ${v.dicho} / ${v.callado}`);
  }
  if (usoMcp.length) {
    l.push(t("Llamadas MCP por agente y tool:", "MCP calls by agent and tool:"));
    for (const u of usoMcp) l.push(`  ${u.agent ?? t("(sin agente)", "(no agent)")} ${u.tool}: ${u.calls}`);
  }
  return { lineas: l };
}

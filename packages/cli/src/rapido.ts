import { responderLigero, type EventoOrq } from "./orquestador-ligero.js";
import { writeTrace } from "./trace.js";
import { CLI_VERSION } from "./version.js";

// `context-pilot on pre|post|post-fallo`: corre en cada llamada a herramienta. Sin commander ni el motor,
// para que cueste poco más que arrancar node. Nunca se interpone por un fallo propio.

export async function rapido(evento: EventoOrq, agente: string): Promise<void> {
  const started = Date.now();
  let raw = "";
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    raw = Buffer.concat(chunks).toString("utf8");
  }
  let session = "default";
  try {
    const j = JSON.parse(raw || "{}");
    session = String(j.session_id ?? j.conversationId ?? "default");
  } catch {
    session = "default";
  }
  let result: "said" | "silent" | "error" = "silent";
  let reason = "";
  let files: string[] | undefined;
  let exitCode = 0;
  try {
    const d = responderLigero(evento, raw, agente);
    if (d.stdout) process.stdout.write(d.stdout + "\n");
    if (d.stderr) process.stderr.write(d.stderr + "\n");
    exitCode = d.exitCode ?? 0;
    result = d.dicho ? "said" : "silent";
    reason = d.motivo;
    files = d.ficheros;
  } catch (err) {
    result = "error";
    reason = String(err instanceof Error ? err.message : err).slice(0, 200);
  }
  process.exitCode = exitCode;
  // Solo se traza lo que habló, falló o casó con una regla: cada pre de cada herramienta inundaría la traza
  if (result !== "silent" || /:(silencio_trazado|aviso)/.test(reason)) {
    writeTrace({ ts: new Date(started).toISOString(), agent: agente, event: evento, project: null, session, ms: Date.now() - started, result, reason, ...(files?.length ? { files } : {}), version: CLI_VERSION });
  }
}

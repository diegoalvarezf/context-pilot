import { Command } from "commander";
import { spawn, spawnSync } from "child_process";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { isAbsolute, join, relative, resolve } from "path";
import {
  ContextEngine,
  DEFAULT_CHECK_MIN_SCORE,
  formatFindSymbol,
  formatHandoffHeader,
  isRecentHandoff,
  mapForPrompt,
  toProjectPath,
} from "context-pilot-engine";
import { AGENTS, editedFiles, formatReply, HOOK_EVENTS, parseHookInput, searchedName, type Agent, type HookEvent, type HookInput } from "../agents.js";
import { HOOK_FLAG } from "../agent-config.js";
import { EMPTY_HINT_STATE, formatHint, pickHints, recordHint, stateFileName, type HintState } from "../hint.js";
import { DEFAULT_HINT_MIN_SCORE } from "./hint.js";
import { editedPaths, promptHash, toolCallsOf, writeTrace, type TraceRecord, type TraceResult } from "../trace.js";
import { CLI_VERSION } from "../version.js";
import { EVENTOS_ORQ, extraCierre, extraPrompt, responderOrquestador, raizDe, type EventoOrq } from "../orquestador.js";
import { responderLigero } from "../orquestador-ligero.js";
import { basename } from "path";
import { screenPrompt } from "context-pilot-engine";

// The single hook entry point for every agent: `context-pilot on <event> --hook --agent <a>`.
// It never gets in the agent's way: anything unexpected means "nothing to say".

/** Hooks re-index at most this often; the index answers from what it has in between */
const HOOK_FRESH_MS = 30 * 60_000;

export const NOT_A_PROJECT = "not a git repository or an indexed project";

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function normalizePath(p: string): string {
  try {
    return realpathSync.native ? realpathSync.native(p) : realpathSync(p);
  } catch {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  }
}

function gitRoot(dir: string): string | null {
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" });
  return r.status === 0 ? normalizePath(r.stdout.trim()) : null;
}

/** A folder without git is still a project once it has been indexed (`index_project`): synced folders, exports. */
function indexedRoot(dir: string): string | null {
  let engine: ContextEngine | null = null;
  try {
    engine = new ContextEngine();
    const root = engine.projectRootFor(dir);
    return root ? normalizePath(root) : null;
  } catch {
    return null;
  } finally {
    engine?.close();
  }
}

// Per agent session: what we already said, so nothing is repeated
interface SessionState extends HintState {
  searched: string[];
  /** Files the stop hook already pointed at */
  warned: string[];
}
const stateDir = join(tmpdir(), "context-pilot");
function loadState(sessionId: string): SessionState {
  try {
    const s = JSON.parse(readFileSync(join(stateDir, stateFileName(sessionId)), "utf8")) as Partial<SessionState>;
    return { ...EMPTY_HINT_STATE, searched: [], warned: [], ...s };
  } catch {
    return { ...EMPTY_HINT_STATE, searched: [], warned: [] };
  }
}
function saveState(sessionId: string, state: SessionState): void {
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, stateFileName(sessionId)), JSON.stringify(state));
  } catch {
    // a lost state only means something may be said twice
  }
}

/** Project files this session edited, from its transcript and the edit hook; null when there's no way to know. */
function sessionEdits(input: HookInput, root: string, state: SessionState): string[] | null {
  let calls: ReturnType<typeof toolCallsOf> = [];
  try {
    if (input.transcriptPath) calls = toolCallsOf(readFileSync(input.transcriptPath, "utf8"));
  } catch {
    // no transcript: the edit hook may still know
  }
  if (calls.length === 0 && state.edited.length === 0) return null;
  const normRoot = normalizePath(root);
  const inProject = editedPaths(calls)
    .map((f) => {
      const abs = isAbsolute(f) ? f : resolve(input.cwd ?? root, f);
      return relative(normRoot, normalizePath(abs));
    })
    .filter((f) => !f.startsWith(".."))
    .map((f) => toProjectPath(root, f));
  return [...new Set([...state.edited, ...inProject])];
}

/**
 * Without git every file in the folder has to be visited to see what changed, which can take
 * half a minute on a synced drive: the prompt does not wait for it. The index is refreshed in the
 * background, at most once per HOOK_FRESH_MS, and this call answers from what is already there.
 */
function refreshInBackground(root: string): void {
  try {
    mkdirSync(stateDir, { recursive: true });
    const key = createHash("sha1").update(root.toLowerCase()).digest("hex").slice(0, 16);
    const lock = join(stateDir, `reindex-${key}.lock`);
    try {
      if (Date.now() - statSync(lock).mtimeMs < HOOK_FRESH_MS) return;
    } catch {
      // never refreshed from a hook
    }
    writeFileSync(lock, String(Date.now()));
    spawn(process.execPath, [resolve(process.argv[1]), "index", root], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
    // a stale index still answers
  }
}

/** What the hook decided: the text for the agent (or null) and why, for the trace. */
export interface Outcome {
  text: string | null;
  reason?: string;
  confidence?: number;
  files?: string[];
}

const silent = (reason: string, extra: Omit<Outcome, "text" | "reason"> = {}): Outcome => ({ text: null, reason, ...extra });

/** What to tell the agent for this event, and why it says it or not. */
export async function respond(event: HookEvent, input: HookInput, root: string): Promise<Outcome> {
  const engine = new ContextEngine();
  try {
    if (event === "stop") {
      if (input.stopActive) return silent("stop hook already active");
      await engine.mineHistory({ projectPath: root });
      const check = (only?: string[]) => engine.checkChange({ projectPath: root, minScore: DEFAULT_CHECK_MIN_SCORE, limit: 5, only });
      let r = await check();
      if (r.skipped) return silent(r.skipped);
      if (r.changed.length === 0) return silent("no uncommitted changes");
      if (r.missing.length === 0) return silent("nothing looks missing");

      // Uncommitted work may not be this session's: it only answers for what it edited
      const state = loadState(input.sessionId);
      const edited = sessionEdits(input, root, state);
      if (edited) {
        const mine = r.changed.some((c) => edited.includes(c.path) || (c.oldPath && edited.includes(c.oldPath)));
        if (!mine) return silent("changes aren't from this session");
        r = await check(edited);
        if (r.missing.length === 0) return silent("nothing looks missing");
      }

      // The changes stay uncommitted across stops: each file is worth saying once
      const missing = r.missing.filter((m) => !state.warned.includes(m.path));
      if (missing.length === 0) return silent("already said");
      saveState(input.sessionId, { ...state, warned: [...state.warned, ...missing.map((m) => m.path)] });
      return {
        text:
          "context-pilot: these files usually change together with the ones you edited but are untouched. " +
          "Check whether any needs updating; if none does, say so and stop.\n" +
          missing.map((m) => `- ${m.path}: ${m.reasons[0] ?? ""}`).join("\n"),
        files: missing.map((m) => m.path),
      };
    }

    if (existsSync(join(root, ".git"))) await engine.ensureFresh({ projectPath: root, maxAgeMs: HOOK_FRESH_MS });
    else refreshInBackground(root);
    const state = loadState(input.sessionId);

    if (event === "prompt") {
      const r = mapForPrompt(engine, root, input.prompt ?? "");
      if (!r.map) return silent(r.reason ?? "no map", { confidence: r.confidence });
      const files = r.map.files.map((f) => f.path);
      saveState(input.sessionId, { ...state, hinted: [...new Set([...state.hinted, ...files])] });
      const handoff = engine.getHandoffRecord({ projectPath: root });
      const header = handoff && isRecentHandoff(handoff) ? `${formatHandoffHeader(handoff)}\n\n` : "";
      return {
        text: `${header}${r.map.text}\n(context-pilot: from the code index and git history. Tools: pilot, find_symbol, outline.)`,
        confidence: r.map.confidence,
        files,
      };
    }

    if (event === "search") {
      const name = searchedName(input);
      if (!name) return silent("not a symbol search");
      if (state.searched.includes(name)) return silent("already said");
      const found = engine.findSymbol({ projectPath: root, name, limit: 10 });
      if (found.definitions.length === 0) return silent("symbol not in the index");
      saveState(input.sessionId, { ...state, searched: [...state.searched, name] });
      return {
        text: `context-pilot already knows where this is:\n${formatFindSymbol(found)}`,
        files: [...new Set(found.definitions.map((d) => d.path))],
      };
    }

    // edit
    const cwd = input.cwd ?? root;
    const files = editedFiles(input);
    if (files.length === 0) return silent("no edited file in the tool call");
    let reason = "edited file outside the project";
    for (const file of files) {
      const abs = isAbsolute(file) ? file : resolve(cwd, file);
      if (relative(root, abs).startsWith("..")) continue;
      const rel = toProjectPath(root, abs);
      await engine.mineHistory({ projectPath: root });
      const impact = engine.impact({ projectPath: root, files: [abs], limit: 15 });
      const hints = pickHints(impact.results, state, { minScore: DEFAULT_HINT_MIN_SCORE, limit: 3 });
      saveState(input.sessionId, { ...state, ...recordHint(state, rel, hints) });
      if (hints.length) return { text: formatHint(rel, hints), files: hints.map((h) => h.path) };
      reason = impact.results.length === 0 ? "no history for this file" : "nothing new above the threshold";
    }
    return silent(reason);
  } finally {
    engine.close();
  }
}

export const onCommand = new Command("on")
  .description("Hook entry point for coding agents (reads the agent's hook input on stdin)")
  .argument("<event>", `One of: ${[...HOOK_EVENTS, ...EVENTOS_ORQ].join(", ")}`)
  .option("--agent <agent>", `One of: ${[...AGENTS, "antigravity"].join(", ")}`, "claude")
  .option("-p, --project <path>", "Project root path (default: the git repo of the session)")
  .option(HOOK_FLAG, "Marks the hooks context-pilot installed", false)
  .action(async (event: string, options: { agent: string; project?: string }) => {
    const started = Date.now();
    let input: HookInput | null = null;
    let root: string | null = null;
    let result: TraceResult = "skipped";
    let outcome: Outcome = { text: null };
    let raw = "";
    // Orquestador (policía, médico, brief de subagentes): su propio camino, rápido y sin el motor salvo en el brief
    if (EVENTOS_ORQ.includes(event as EventoOrq)) {
      let session = "default";
      try {
        raw = await readStdin();
        try {
          session = String(JSON.parse(raw || "{}").session_id ?? JSON.parse(raw || "{}").conversationId ?? "default");
        } catch {
          session = "default";
        }
        const d = await responderOrquestador(event as EventoOrq, raw, options.agent);
        if (d.stdout) process.stdout.write(d.stdout + "\n");
        process.exitCode = d.exitCode ?? 0;
        result = d.dicho ? "said" : "silent";
        outcome = { text: d.dicho ? d.motivo : null, reason: d.motivo, files: d.ficheros };
        root = d.proyecto ?? null;
      } catch (err) {
        result = "error";
        outcome = silent(String(err instanceof Error ? err.message : err).slice(0, 200));
        process.exitCode = 0;
      }
      // Solo se traza lo que dijo algo o casó con una regla: cada pre de cada herramienta inundaría la traza
      if (result !== "silent" || /:(silencio_trazado|aviso)/.test(outcome.reason ?? "")) {
        writeTrace({
          ts: new Date(started).toISOString(),
          agent: options.agent,
          event,
          project: root,
          session,
          ms: Date.now() - started,
          result,
          reason: outcome.reason,
          ...(outcome.files?.length ? { files: outcome.files } : {}),
          version: CLI_VERSION,
        });
      }
      return;
    }
    try {
      if (!HOOK_EVENTS.includes(event as HookEvent)) outcome = silent("unknown event");
      else if (!AGENTS.includes(options.agent as Agent) && options.agent !== "antigravity") outcome = silent("unknown agent");
      else {
        raw = await readStdin();
        input = parseHookInput(raw);
        // Most tool calls a search hook sees aren't symbol searches (any Bash command, a regex):
        // leave at once, without git, the engine or a trace line
        if (event === "search" && !searchedName(input)) return;
        // Una sola llamada por edición: Policía (sintaxis, comentarios) y Médico van aquí, con las pistas de co-cambios
        // En Antigravity sus propios adaptadores (post_edit.js) ya validan y avisan: aquí solo se apunta para el Médico
        const registro = event === "edit" ? responderLigero("post", raw, options.agent) : null;
        const ligero = options.agent === "antigravity" ? null : registro;
        const sintaxisRota = ligero?.exitCode === 2;
        const edited = editedFiles(input)[0];
        const start = (edited && isAbsolute(edited) ? resolve(edited, "..") : null) ?? input.cwd ?? process.cwd();
        root = options.project ? resolve(options.project) : (gitRoot(start) ?? indexedRoot(start));
        const isProject = !!root && (existsSync(join(root, ".git")) || !!indexedRoot(root));
        // Antigravity no es un agente de `respond` (sus formatos son otros): solo recibe lo del orquestador
        if (sintaxisRota) outcome = { text: null, reason: ligero?.motivo };
        else if (!isProject || options.agent === "antigravity") outcome = silent(isProject ? "antigravity: solo orquestador" : NOT_A_PROJECT);
        else outcome = await respond(event as HookEvent, input, root!);

        // Guía y Médico se suman a lo que dijo el mapa; la sesión larga se mide también fuera de un proyecto
        let texts = outcome.text ? [outcome.text] : [];
        if (ligero?.texto) texts = [ligero.texto, ...texts];
        if (ligero?.dicho) outcome = { ...outcome, reason: [outcome.reason, ligero.motivo].filter(Boolean).join(" | ") };
        let block: string | null = null;
        let userNote: string | undefined;
        const extraReasons: string[] = [];
        try {
          if (event === "prompt") {
            const pRoot = isProject ? root : raizDe(input.cwd);
            const isTask = !!input.prompt && "task" in screenPrompt(input.prompt, basename(pRoot ?? input.cwd ?? "x"));
            const x = extraPrompt(raw, pRoot, options.agent, isTask);
            if (x.bloquear) block = x.bloquear;
            userNote = x.aviso;
            // La ruta va delante del mapa
            texts = [...x.contexto, ...texts];
            extraReasons.push(...x.motivos);
          } else if (event === "stop") {
            const x = extraCierre(raw);
            if (x.texto) texts = [x.texto, ...texts];
            extraReasons.push(...(x.texto ? ["medico:cierre"] : []), ...x.trazados.map((h) => `${h.regla}:${h.nivel}`));
          }
        } catch {
          // el orquestador nunca impide el mapa
        }
        if (extraReasons.length) outcome = { ...outcome, reason: [outcome.reason, ...extraReasons].filter(Boolean).join(" | ") };
        result = texts.length || block || sintaxisRota ? "said" : isProject ? "silent" : "skipped";
        if (sintaxisRota && options.agent !== "antigravity") {
          // Como sintaxis.js: exit 2 devuelve el error al modelo, que debe corregirlo antes de seguir
          process.stderr.write(`${ligero?.stderr ?? ""}\n`);
          process.exitCode = 2;
        } else if (block) {
          const out = options.agent === "antigravity" ? { decision: "deny", reason: block } : { decision: "block", reason: block };
          process.stdout.write(JSON.stringify(out) + "\n");
        } else if (texts.length) {
          const text = texts.join("\n\n");
          if (options.agent === "claude" && event === "prompt") {
            const out = { ...(userNote ? { systemMessage: userNote } : {}), hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } };
            process.stdout.write(JSON.stringify(out) + "\n");
          } else if (options.agent === "antigravity") {
            const out = event === "stop" ? { decision: "continue", reason: text } : { injectSteps: [{ systemMessage: { systemMessage: text } }] };
            process.stdout.write(JSON.stringify(out) + "\n");
          } else {
            const reply = formatReply(options.agent as Agent, event as HookEvent, text);
            if (reply.stdout) process.stdout.write(reply.stdout + "\n");
            if (reply.stderr) process.stderr.write(reply.stderr + "\n");
            process.exitCode = reply.exitCode;
          }
        }
      }
    } catch (err) {
      result = "error";
      outcome = silent(String(err instanceof Error ? err.message : err).slice(0, 200));
      process.exitCode = 0;
    }
    const prompt = event === "prompt" ? input?.prompt?.trim() : undefined;
    const record: TraceRecord = {
      ts: new Date(started).toISOString(),
      agent: options.agent,
      event,
      project: root,
      session: input?.sessionId ?? "default",
      ms: Date.now() - started,
      result,
      ...(outcome.reason && result !== "said" ? { reason: outcome.reason } : {}),
      ...(outcome.confidence !== undefined ? { confidence: Math.round(outcome.confidence * 100) / 100 } : {}),
      ...(outcome.files?.length ? { files: outcome.files } : {}),
      ...(prompt ? { prompt: { length: prompt.length, hash: promptHash(prompt) } } : {}),
      ...(input?.transcriptPath ? { transcript: input.transcriptPath } : {}),
      version: CLI_VERSION,
    };
    writeTrace(record);
  });

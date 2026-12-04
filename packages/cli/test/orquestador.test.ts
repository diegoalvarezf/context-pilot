import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { analizarTranscript } from "../src/informe.js";

const cli = join(__dirname, "..", "dist", "index.js");
const tmp = (n: string) => mkdtempSync(join(tmpdir(), n));

let home: string;
let root: string;
let n = 0;
const run = `${process.pid}-${Date.now()}`;

function on(event: string, input: Record<string, unknown>, agent = "claude") {
  const r = spawnSync(process.execPath, [cli, "on", event, "--hook", "--agent", agent], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, CONTEXT_PILOT_HOME: home },
  });
  return { stdout: r.stdout.trim(), status: r.status, json: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null };
}

beforeAll(() => {
  home = tmp("cp-orq-home-");
  // Reglas propias: el bucle avisa (por defecto solo se traza)
  writeFileSync(join(home, "reglas.json"), JSON.stringify({ medico: { bucle: "aviso", deploy_olvidado: "aviso" } }));
  root = tmp("cp-orq-proj-");
  mkdirSync(join(root, ".claude"));
  writeFileSync(join(root, ".claude", "deploy.json"), "{}");
  mkdirSync(join(root, "tasks"));
  writeFileSync(
    join(root, "tasks", "lessons.md"),
    [
      "## Revisar el guardado de la recomendación (2026-10-26)",
      "- Regla: seguir cada dato de la recomendación hasta el guardado y el comprobante.",
      "## Ceñirse a la incidencia (2026-11-25)",
      "- Regla: al cerrar una incidencia, responder solo sobre ella.",
      "## Contexto no es encargo (2026-12-02)",
      "- Regla: una frase que recuerda en qué se estaba no pide trabajo nuevo.",
      "## Investigar antes de preguntar (2026-12-01)",
      "- Regla: buscar el término en el código antes de preguntar.",
    ].join("\n")
  );
  mkdirSync(join(root, "modules"));
  writeFileSync(join(root, "modules", "a.php"), "<?php\n");
});

describe("on pre / subagent-start: brief de subagente", () => {
  it("guarda el encargo y lo convierte en brief al arrancar el subagente", () => {
    const session = `s${++n}-${run}`;
    const pre = on("pre", { session_id: session, cwd: root, tool_name: "Agent", tool_input: { subagent_type: "desarrollo", prompt: "revisa el guardado de la recomendación y el comprobante" } });
    expect(pre.stdout).toBe("");
    const start = on("subagent-start", { session_id: session, cwd: root, agent_id: "a1", agent_type: "desarrollo" });
    const ctx = start.json?.hookSpecificOutput?.additionalContext as string;
    expect(start.json?.hookSpecificOutput?.hookEventName).toBe("SubagentStart");
    expect(ctx).toMatch(/context-pilot BRIEF/);
    expect(ctx).toContain(root);
    expect(ctx).toMatch(/Revisar el guardado de la recomendación/);
    expect(ctx).toMatch(/SQL that writes/);
  });
});

describe("on pre: policía", () => {
  it("deniega SQL de escritura ejecutado y pide confirmación en protegidos", () => {
    const sql = on("pre", { session_id: "p1", cwd: root, tool_name: "Bash", tool_input: { command: 'mysql -e "UPDATE shop.t SET a=1"' } });
    expect(sql.json?.hookSpecificOutput?.permissionDecision).toBe("deny");
    const prot = on("pre", { session_id: "p1", cwd: root, tool_name: "Edit", tool_input: { file_path: join(root, ".env") } });
    expect(prot.json?.hookSpecificOutput?.permissionDecision).toBe("ask");
    expect(on("pre", { session_id: "p1", cwd: root, tool_name: "Bash", tool_input: { command: "php -l a.php" } }).stdout).toBe("");
  });
  it("deniega leer o buscar claves privadas", () => {
    expect(on("pre", { session_id: "p2", cwd: root, tool_name: "Read", tool_input: { file_path: "C:/Users/x/.ssh/id_rsa" } }).json?.hookSpecificOutput?.permissionDecision).toBe("deny");
    expect(on("pre", { session_id: "p2", cwd: root, tool_name: "Grep", tool_input: { pattern: "x", path: "C:/Users/x/.aws/credentials" } }).json?.hookSpecificOutput?.permissionDecision).toBe("deny");
  });
  it("habla el formato de Antigravity", () => {
    const r = on("pre", { conversationId: "c1", toolCall: { name: "run_command", args: { CommandLine: "cat ~/.ssh/id_rsa" } } }, "antigravity");
    expect(r.json).toEqual(expect.objectContaining({ decision: "deny" }));
  });
});

describe("on post: sintaxis y comentarios (como sintaxis.js y comentarios.js)", () => {
  it("sintaxis rota → exit 2 con el error en stderr", () => {
    const f = join(root, "modules", "roto.js");
    writeFileSync(f, "function x( {\n");
    const r = spawnSync(process.execPath, [cli, "on", "post", "--hook", "--agent", "claude"], {
      input: JSON.stringify({ session_id: `x${++n}-${run}`, cwd: root, tool_name: "Edit", tool_input: { file_path: f, old_string: "a", new_string: "b" }, tool_response: {} }),
      encoding: "utf8",
      env: { ...process.env, CONTEXT_PILOT_HOME: home },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/SYNTAX ERROR in .*roto\.js/);
  });
  it("comentario nuevo que narra historia → aviso, sin bloquear", () => {
    const f = join(root, "modules", "bien.js");
    writeFileSync(f, "// a petición de negocio\nconst a = 1;\n");
    const r = on("post", { session_id: `x${++n}-${run}`, cwd: root, tool_name: "Edit", tool_input: { file_path: f, old_string: "const a = 0;", new_string: "// a petición de negocio\nconst a = 1;" }, tool_response: {} });
    expect(r.status).toBe(0);
    expect(r.json?.hookSpecificOutput?.additionalContext).toMatch(/narrate history/);
  });
});

describe("on post / post-fallo / stop: médico", () => {
  it("avisa a la tercera vez que falla el mismo comando, una sola vez", () => {
    const session = `m${++n}-${run}`;
    const fallo = () => on("post-fallo", { session_id: session, cwd: root, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "php -l roto.php" }, error: "Exit code 255" });
    expect(fallo().stdout).toBe("");
    expect(fallo().stdout).toBe("");
    expect(fallo().json?.hookSpecificOutput?.additionalContext).toMatch(/3 times in a row/);
    expect(fallo().stdout).toBe("");
  });
  it("al cerrar recuerda lo editado sin desplegar", () => {
    const session = `d${++n}-${run}`;
    on("post", { session_id: session, cwd: root, tool_name: "Edit", tool_input: { file_path: join(root, "modules", "a.php") }, tool_response: {} });
    const stop = on("stop", { session_id: session, cwd: root, stop_hook_active: false });
    expect(stop.json?.decision).toBe("block");
    expect(stop.json?.reason).toMatch(/Edited but not deployed: .*modules\/a\.php/);
    // Segunda vez: ya dicho
    expect(on("stop", { session_id: session, cwd: root, stop_hook_active: false }).stdout).toBe("");
  });
});

describe("on prompt / post / stop: runbook pendiente", () => {
  const edita = (session: string) => on("post", { session_id: session, cwd: root, tool_name: "Edit", tool_input: { file_path: join(root, "modules", "a.php") }, tool_response: {} });
  const handoff = (session: string) =>
    on("post", { session_id: session, cwd: root, tool_name: "mcp__context-pilot__handoff", tool_input: { action: "set", summary: "x" }, tool_response: {} });
  it("la incidencia pedida, el arreglo y el cierre con handoff sugieren un runbook, una vez", () => {
    const session = `r${++n}-${run}`;
    on("prompt", { session_id: session, cwd: root, prompt: "el listado da error al filtrar por fecha" });
    edita(session);
    // Aún sin señal de cierre: callado sobre el runbook
    expect(on("stop", { session_id: session, cwd: root, stop_hook_active: false }).json?.reason ?? "").not.toMatch(/runbook/);
    handoff(session);
    const stop = on("stop", { session_id: session, cwd: root, stop_hook_active: false });
    expect(stop.json?.decision).toBe("block");
    expect(stop.json?.reason).toMatch(/create or update a runbook|crea o actualiza un runbook/);
    expect(on("stop", { session_id: session, cwd: root, stop_hook_active: false }).json?.reason ?? "").not.toMatch(/runbook/);
  });
  it("sin petición de incidencia no se sugiere", () => {
    const session = `r${++n}-${run}`;
    on("prompt", { session_id: session, cwd: root, prompt: "añade una columna al listado" });
    edita(session);
    handoff(session);
    expect(on("stop", { session_id: session, cwd: root, stop_hook_active: false }).json?.reason ?? "").not.toMatch(/runbook/);
  });
});

describe("on pre: el revisor es de solo lectura", () => {
  const bash = (agentType: string | null, command: string, tool = "Bash") =>
    on("pre", { session_id: `v${++n}-${run}`, cwd: root, tool_name: tool, tool_input: { command, file_path: join(root, "modules", "a.php") }, ...(agentType ? { agent_id: "a1", agent_type: agentType } : {}) });
  it("deniega comandos que escriben y ediciones del revisor del plugin", () => {
    const sed = bash("context-pilot:revisor", "sed -i 's/a/b/' modules/a.php");
    expect(sed.json?.hookSpecificOutput?.permissionDecision).toBe("deny");
    expect(sed.json?.hookSpecificOutput?.permissionDecisionReason).toMatch(/solo lectura|read-only/);
    expect(bash("context-pilot:revisor", "git commit -m x").json?.hookSpecificOutput?.permissionDecision).toBe("deny");
    expect(bash("context-pilot:revisor", "", "Edit").json?.hookSpecificOutput?.permissionDecision).toBe("deny");
  });
  it("deja pasar la lectura del revisor y la escritura de otros agentes", () => {
    expect(bash("context-pilot:revisor", "git diff --cached").stdout).toBe("");
    expect(bash("context-pilot:revisor", "php -l modules/a.php 2>&1").stdout).toBe("");
    expect(bash("desarrollo", "sed -i 's/a/b/' modules/a.php").stdout).toBe("");
    expect(bash(null, "sed -i 's/a/b/' modules/a.php").stdout).toBe("");
  });
});

describe("informe", () => {
  it("cuenta context-pilot antes de buscar, delegación y briefs", () => {
    const linea = (content: unknown[]) => JSON.stringify({ type: "assistant", timestamp: "2026-12-03T10:00:00Z", message: { content, usage: { input_tokens: 10, output_tokens: 5 } } });
    const t = [
      linea([{ type: "tool_use", id: "1", name: "mcp__context-pilot__pilot", input: { task: "x" } }]),
      linea([{ type: "tool_use", id: "2", name: "Grep", input: { pattern: "x" } }]),
      linea([{ type: "tool_use", id: "3", name: "Agent", input: { subagent_type: "explorer", prompt: "busca" } }]),
    ].join("\n");
    const m = analizarTranscript(t, false);
    expect(m.primerPilot).toBe(0);
    expect(m.primeraBusqueda).toBe(1);
    expect(m.delegaciones).toEqual({ explorer: 1 });
    expect(m.tokens).toBe(45);
    expect(analizarTranscript("BRIEF de context-pilot para este encargo\n" + t, true).conBrief).toBe(true);
    expect(readFileSync(cli, "utf8").length).toBeGreaterThan(0);
  });
});

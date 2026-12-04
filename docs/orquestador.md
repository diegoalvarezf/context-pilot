# Orchestrator

context-pilot does two jobs, as its name says:

- **Context** = a bridge, so knowledge travels between the main agent and its subagents, between AI tools (Claude Code,
  Antigravity…) and between projects.
- **Pilot** = steering, in three roles: **Guide** (which way and who does it), **Police** (what is never done) and
  **Doctor** (what is going wrong in the session).

The rule above all others: **few, precise interventions**. Silence is the default. Each rule says something once per
session, and a new rule starts as `silencio_trazado` (evaluated and traced, never said) until `informe` shows it is right.

## Architecture

```
~/.context-pilot/reglas.json   one rules file for every agent (Claude Code, Antigravity…), over generic defaults
<project>/docs/feature_map/    feature maps (README table: feature | file | how people name it)
<project>/tasks/lessons.md     lessons, one "## title (date)" block each
projects index (proyectos_md)  optional markdown tables: project | local path | target | databases
                               (default ~/.context-pilot/proyectos.md; template in docs/plantillas)
                │
engine/src/orquestador/        reglas · texto · guia · lecciones · brief · policia · medico · conocimiento
                │              (ligero.ts: the parts with no SQLite or tree-sitter)
       ┌────────┴──────────────────────────┐
CLI hooks: context-pilot on <event>     MCP tools, for agents without hooks
```

Every hook call that speaks, fails or matches a rule leaves a line in `~/.context-pilot/trace.jsonl`.

## What covers what

| Need | Claude Code hook | MCP tool (Antigravity, subagents, manual) |
|---|---|---|
| Feature map index and project lessons at session start (only the rule of each lesson when the file is too long). Whatever the project lacks comes in one "pending setup" block: the feature map is built (announced), a CLAUDE.md, an index for a folder without git and personal rules (offered once per machine) only with the user's OK, lessons on the first correction. Each item is turned off with `medico.<key>: "apagado"` (`mapa_ausente`, `claude_md_ausente`, `lecciones_ausentes`, `reglas_ausentes`, `proyectos_ausente`, `indice_ausente`) | `on session-start` | `pilot`, `brief` |
| State between sessions and agents | `on prompt` (handoff header) | `handoff` get / set / `nota` |
| Route for the task: type, feature map, which agent gets each part | `on prompt` (a `Ruta:` line) | `pilot` |
| Brief for a subagent: right project path, map, matching lessons, hard rules | `on pre` (Agent/Task keeps the assignment) → `on subagent-start` (`additionalContext`) | `brief` |
| What a subagent did | `on subagent-stop` (note in the handoff; blocks once if it edited under an old path) | `handoff` `nota` |
| Shared rules | — | `reglas` |
| Police: secrets folder, SQL writes run against a database, environment files, protected files (asks), backup before editing | `on pre` | `check_action` |
| Syntax after an edit (exit 2, like a failing check) and comments that narrate history (warning) | `on edit` (one process per edit, together with the co-change hints) | `estado` |
| Doctor: long session, file missing from the feature map, failing-command loop, forgotten deploy, unsaved handoff | `on prompt`, `on post`, `on post-fallo`, `on stop` | `estado` |
| Across projects: who uses a table, lessons and maps of other projects | inside `pilot` (at most one, high score) | `conocimiento` |

`on pre`, `on post` and `on post-fallo` run on every tool call, so `cli/src/index.ts` sends them to `rapido.ts`, which
skips commander and the engine (about 100 ms over node's own start-up).

## Rules file

`~/.context-pilot/reglas.json` is merged over `REGLAS_POR_DEFECTO` (`engine/src/orquestador/reglas.ts`): `policia`
rules merge by `id`, `rutas.alias`, `agentes` and `medico` merge by key, the rest replace. Example: `docs/reglas.ejemplo.json`.

A team can share rules: point `reglas_equipo` in the personal file to a team file (for instance in a shared folder).
The layers apply as defaults ← team ← personal, so the team sets what is common and each person adds or overrides.

- `rutas.alias`: old folder → current folder. Handoffs and telemetry saved under the old path are read from the new
  one; editing under an old path is denied; terminal commands on it are only traced.
- `agentes`: the cheap / medium / expensive / reviewer subagent or model for each AI tool (`barato`, `medio`, `caro`, `revisor`). `revisor` is optional: a profile without it falls back to `caro`. Defaults are models (`haiku`, `sonnet`, `opus`). Without the plugin, a level whose agent file exists in `~/.claude/agents` (or `$CLAUDE_CONFIG_DIR/agents`) is named after it instead, with the names of the language (`mecanico`, `desarrollo`, `dificil`, `revisor`; `scout`, `builder`, `expert`, `reviewer`), but only if the file carries the `generated-by: context-pilot` mark that `setup` writes or its `name:` is the same as the file name; so agents you already had under those names start being used by the route. As a plugin the route always uses the plugin's agents (`context-pilot:mecanico`…): plugin files are static, so their names do not follow the language. `context-pilot setup` writes the four agents (`--no-agents` skips it): it never overwrites a file that is not its own or that you edited, updates the ones it generated while untouched (mark plus content hash), and fixes `idioma` in `reglas.json` when it was missing or `auto`, so hooks and setup agree on the names. They list the MCP tools under both server names (local registration and plugin); the tools only exist where the server is registered.
- The `revisor` is read-only: it has no Edit/Write tools, and `on pre` denies, for the plugin's reviewer (`agent_type` `context-pilot:revisor`, documented as arriving in PreToolUse inside a subagent) and for a bare `revisor`/`reviewer` whose file `setup` generated, any edit and any shell command that writes (redirections, `sed -i`, `rm`, `mv`, `cp`, `git commit`/`push`/`checkout`…, installs, `scp`/`ssh`, `deploy.js`). It is a safety net for the usual cases, not a sandbox. Antigravity has no subagent type: there it is only an instruction.
- `guia`: task types, the words that give them away and their route. By default `incidencia`, `cambio` and `grande` end with a `revisor` step: cross-review of the diff unless trivial (logic, SQL, permissions, several files), with the code and without the author's conclusion; if it finds failures, they go back to the agent that made the change (max. 2 rounds). The default `brief` also tells any subagent that reviews a diff to report real failures with file:line, reason and fix. A `guia` or `brief` in your own rules replaces the default one, so copy that step if you want to keep it. The type name `incidencia` is reserved: the runbook hints (and the `runbook_pendiente` rule) look for it; rename it and they stop.
- `policia`: regex rules with a level (`deny`, `ask`, `aviso`, `silencio_trazado`, `apagado`), optionally per agent.
- `medico`: thresholds and the level of each Doctor rule. `runbook_pendiente` (default `aviso`, `apagado` to turn it off): when the last request classified as `incidencia` was followed by code edits, no runbook matched or was written, and the work looks finished (handoff saved or a deploy done), the stop hook suggests once to create or update one with `/runbook` (again only after more code edits). It never fires in a session that saves no handoff and deploys nothing.
- `proyectos_md`: the projects index (markdown tables: project | local path | deploy targets | databases, and `- **name:** rule` bullets). Empty means `~/.context-pilot/proyectos.md`, which `context-pilot setup` creates from [docs/plantillas/proyectos.md](plantillas/proyectos.md) (Spanish: `proyectos.es.md`) if missing. Lines indented with 4 spaces are ignored, so the template's example is inert. Without the file, the first session proposes creating it once (`medico.proyectos_ausente`).
- Deploy: optional `context-pilot deploy <files>` for projects with `.claude/deploy.json` (validate, `scp`, md5 over `ssh`); the Doctor's forgotten-deploy warning points to it. See [deploy.md](deploy.md).
- `bases_datos`: databases whose qualified tables (`db.table`) are looked up across projects.
- `idioma`: `es`, `en` or `auto` (the system language). Defaults (task words, messages, brief rules) follow it;
  task words are matched in both languages.
- `inicio`: extra project files (relative paths) loaded at session start, after the map and the lessons.
- `runbooks_dirs`: folders with incident runbooks (markdown with frontmatter `titulo`, `senales`, `errores`, `proyectos`, `actualizado`), plus `<project>/docs/runbooks` and, always, the per-user common folder `~/.context-pilot/runbooks` (ignored if missing). One `errores` match, or two `senales` (one if the request is an incident), adds `Runbook: <path> (casó: …)` to the prompt hook, `pilot`, `conocimiento` and the subagent brief. Max 2. The `runbook` skill of the plugin writes and updates them.

Defaults are generic: private keys and cloud credentials, SQL that writes run against a database, `.env` files
protected. Anything specific to one setup (environment files, browser policy, sync folders) belongs in `reglas.json`.

Backups made before each edit (`~/.claude/copias`, 30 days) are listed and put back with
`context-pilot restore <file> [n]`.

## Measuring

`context-pilot informe --since 7d` reads the Claude Code transcripts (`~/.claude/projects`), the trace and the MCP usage
by agent: share of sessions that used context-pilot before their first search, subagents that got a brief, delegation
per subagent type, shell calls of the main agent, tokens per session, failing-command loops, and how often each rule
spoke or stayed silent. A rule that is ignored more than about 20 % of the time goes down a level or is removed.

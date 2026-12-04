---
name: runbook
description: "Create or update a runbook for a recurring incident (docs/runbooks/ or ~/.context-pilot/runbooks): one file per symptom with the literal errors, the checks in order with their ready-to-run query and the fix. Use it when closing an incident that had happened before or took more than one attempt, when the user asks to write down how something was solved, or when context-pilot points to a runbook that missed a step."
argument-hint: "[symptom or incident] [project path]"
---

# Incident runbook

Goal: the next time the incident repeats, the agent sees the runbook when it reads the message and follows the checks, without rediscovering the fix. context-pilot matches the user's request against each runbook and adds `Runbook: <path>` to the prompt, `pilot`, `conocimiento` and subagent briefs.

Incident: `$ARGUMENTS` (the one just solved in this session if empty).

## When

- First time something happens: one line in `tasks/lessons.md` is enough.
- Second time, or it took several attempts: runbook.
- Third time with the same checks: propose a read-only check script and link it from the runbook.

## Where

- **Shared by several projects**: `~/.context-pilot/runbooks/` (the per-user folder context-pilot always reads). Use `proyectos: [*]` or the list of project folder names.
- **One project only**: `<project>/docs/runbooks/`, `proyectos: [<folder name>]`.
- Name: `NN_short_topic.md`. Before creating, look for one with the same symptom and update it instead of duplicating.

## Template (about 80 lines at most)

```
---
titulo: <symptom in the user's words>
senales: [phrases the user uses to report it, lowercase]
errores: [literal error texts, codes and unambiguous phrases that are enough on their own]
proyectos: [*]
actualizado: YYYY-MM-DD
---
## Symptoms            what the user sees and says; each symptom -> which check it leads to
## Checks in order     each with its ready query/command (db.table) and the expected result
## Fix                 writing SQL as text for the user to run; requests to third parties
## Who else is involved
## Odd cases
## History             YYYY-MM-DD · case · what was missing (one line)
```

The frontmatter keys keep their Spanish names (`titulo`, `senales`, `errores`, `proyectos`, `actualizado`): the matcher reads them. The body can be in the project's language.

## Rules

1. `senales` and `errores` decide whether the runbook fires by itself: one literal `errores` match is enough; `senales` need two, or one if the request is an incident. Write the phrases **as the user said them** and the errors **copied literally**. If a user phrase did not trigger it this time, add it.
2. Everything you write is checked (grep, `SHOW COLUMNS`, a real query). What is not checked: `[GAP: ...]`.
3. Never run writes against a database: they go as text, with qualified tables (`db.table`), for the user to run.
4. No customers' personal data. Internal users only in `History`, by login.
5. Do not duplicate: `tasks/lessons.md` keeps one line with the rule plus `Runbook: <path>`; the feature map only links it under its traps section.

## When updating

Add a line to `History`, fix the check that was missing or wrong, and change `actualizado`.

## At the end

Report the runbook path, what changed and the `[GAP]`s left.

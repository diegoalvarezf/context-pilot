---
name: feature-map
description: "Create or update a project's feature map (docs/feature_map/): one file per user-facing feature saying how a user reaches it, which files and endpoints it lives in and how to check it without a browser. Use when the user asks for a project's feature map, or to update it after adding or moving a feature."
argument-hint: "[project path] [feature to update]"
---

# Feature map

Goal: turn a vague report ("tab X does not load", a screenshot with "???") into feature, file and endpoint in seconds, without searching blindly. context-pilot loads the map's index at session start and uses it to route each task.

Project: `$ARGUMENTS` (the working directory if empty).

## What gets written

In the project's `docs/feature_map/`:

1. `README.md`: index table — feature | map file | words users and the business use for it. This table is what context-pilot reads: keep it a markdown table with those three columns.
2. One file per **user-facing** feature (not per technical module), at most 60 lines, with five sections:
   - `## Sub-features` — what it includes, as a short list.
   - `## How the user gets there` — steps in the UI and useful selectors (`id`, `data-*`).
   - `## Where it lives in the code` — table: piece → file and function, following the whole chain (UI → endpoint → server function → service or table), as `file:line`.
   - `## How to check it without a browser` — endpoint URL, parameters, diagnostic flags it really accepts, the response that proves it works and whether it needs a session.
   - `## Traps` — 3-6 lines, linking to the project's docs instead of copying them.

## How

1. Read the project's `CLAUDE.md` and the index of its docs. Take features from menus, tabs, routes and backend actions. Start with 4-8; few and exact beats many.
2. Find the pieces with context-pilot (`pilot`, `find_symbol`, `outline` with the project `path`), then grep. In the main session you can spread the search over `context-pilot:mecanico`, one feature per call; a subagent cannot start others, so it does it itself. Do not read large files whole.
3. Every file, function, action or parameter name must exist: check it with grep. Mark what you did not check "(unverified)" or leave it out. Do not invent diagnostic flags.
4. When updating: touch only the affected feature's file and its index line. If a path or function no longer exists, fix it; do not leave it.

## When done

List of files created or changed and, separately, everything left "(unverified)".

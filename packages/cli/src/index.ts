#!/usr/bin/env node
// Install the warning filter before anything loads node:sqlite (ESM loads
// static imports during linking, before any module body runs).
import "./quiet-warnings.js";

// Hooks que corren en cada herramienta: camino corto, sin cargar los comandos ni el motor
const [, , cmd, ev] = process.argv;
if (cmd === "on" && (ev === "pre" || ev === "post" || ev === "post-fallo")) {
  const i = process.argv.indexOf("--agent");
  const { rapido } = await import("./rapido.js");
  await rapido(ev, i > 0 ? (process.argv[i + 1] ?? "claude") : "claude");
} else {
  await import("./main.js");
}

import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Los tests no deben depender de los agentes reales de ~/.claude/agents: las reglas nombran el agente de un nivel
// si está instalado, así que cada proceso de test arranca con una carpeta de configuración vacía.
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "cp-claude-"));

// Tampoco deben depender de ~/.context-pilot/reglas.json (idioma, guía, alias) ni del idioma del sistema: sin reglas
// propias y con locale inglés, los textos son los de por defecto en inglés. Los tests que necesitan otro valor lo fijan
// ellos mismos. Se hereda en los procesos hijo (hooks, servidor MCP).
process.env.CONTEXT_PILOT_HOME = join(mkdtempSync(join(tmpdir(), "cp-home-")), ".context-pilot");
process.env.LC_ALL = "en_US.UTF-8";

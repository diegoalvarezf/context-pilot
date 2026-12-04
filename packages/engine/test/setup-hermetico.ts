import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Los tests no deben depender de los agentes reales de ~/.claude/agents: las reglas nombran el agente de un nivel
// si está instalado, así que cada proceso de test arranca con una carpeta de configuración vacía.
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "cp-claude-"));

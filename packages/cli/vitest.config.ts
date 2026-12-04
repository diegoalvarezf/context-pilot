import { defineConfig } from "vitest/config";

// Many CLI tests start node processes (hooks, the MCP server): on a busy Windows machine one start alone can take
// over a second, so the 5 s default made the full suite fail at random.
export default defineConfig({
  test: {
    setupFiles: ["./test/setup-hermetico.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { installAgents } from "../src/commands/setup.js";

describe("installAgents", () => {
  it("writes the four agents with the names of the language and the local MCP prefix", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "cp-agents-")), "agents");
    const r = installAgents("en", dir);
    expect(r.written).toEqual(["scout", "builder", "expert", "reviewer"]);
    expect(existsSync(join(dir, "mecanico.md"))).toBe(false);
    const reviewer = readFileSync(join(dir, "reviewer.md"), "utf8");
    expect(reviewer).toMatch(/^name: reviewer$/m);
    expect(reviewer).toContain("mcp__context-pilot__impact_of");
    expect(reviewer).not.toMatch(/\bEdit\b|\bWrite\b/);
  });
  it("never overwrites a file that already exists", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "cp-agents-")), "agents");
    installAgents("es", dir);
    writeFileSync(join(dir, "mecanico.md"), "mío");
    const r = installAgents("es", dir);
    expect(r.written).toEqual([]);
    expect(r.kept).toEqual(["mecanico"]);
    expect(readFileSync(join(dir, "mecanico.md"), "utf8")).toBe("mío");
  });
});

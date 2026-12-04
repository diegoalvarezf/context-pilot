import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { installAgents, pinLanguage } from "../src/commands/setup.js";
import { conMarca, definicionAgente, leerMarca } from "context-pilot-engine";

describe("installAgents", () => {
  it("writes the four agents with the names of the language, a generated-by mark and both MCP prefixes", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "cp-agents-")), "agents");
    const r = installAgents("en", dir);
    expect(r.written).toEqual(["scout", "builder", "expert", "reviewer"]);
    expect(existsSync(join(dir, "mecanico.md"))).toBe(false);
    const reviewer = readFileSync(join(dir, "reviewer.md"), "utf8");
    expect(reviewer).toMatch(/^name: reviewer$/m);
    expect(reviewer).toMatch(/^generated-by: context-pilot$/m);
    expect(leerMarca(reviewer).intacto).toBe(true);
    expect(reviewer).toContain("mcp__context-pilot__impact_of");
    expect(reviewer).toContain("mcp__plugin_context-pilot_context-pilot__impact_of");
    expect(reviewer.match(/^tools: (.*)$/m)![1]).not.toMatch(/(Edit|Write)/);
  });
  it("is idempotent, never overwrites the user's own file and updates only untouched generated ones", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "cp-agents-")), "agents");
    installAgents("es", dir);
    expect(installAgents("es", dir)).toEqual({ written: [], updated: [], kept: [] });
    // El usuario tenía el suyo
    writeFileSync(join(dir, "mecanico.md"), "mío");
    // Uno generado y retocado a mano
    const toc = readFileSync(join(dir, "desarrollo.md"), "utf8");
    writeFileSync(join(dir, "desarrollo.md"), toc.replace("You implement", "You carefully implement"));
    // Uno generado, sin tocar, de una versión anterior (otro cuerpo con su marca)
    writeFileSync(join(dir, "dificil.md"), conMarca(definicionAgente("caro", "es").contenido.replace("You solve", "You used to solve")));
    const r = installAgents("es", dir);
    expect(r.kept.sort()).toEqual(["desarrollo", "mecanico"]);
    expect(r.updated).toEqual(["dificil"]);
    expect(readFileSync(join(dir, "dificil.md"), "utf8")).not.toContain("used to solve");
    expect(readFileSync(join(dir, "mecanico.md"), "utf8")).toBe("mío");
    expect(readFileSync(join(dir, "desarrollo.md"), "utf8")).toContain("carefully");
  });
});

describe("pinLanguage", () => {
  it("writes the resolved language when reglas.json has none or says auto, and leaves a fixed one alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "cp-pin-"));
    const f = join(dir, "reglas.json");
    // Sin reglas.json no se crea: apagaría el aviso de reglas propias
    expect(pinLanguage("en", f)).toBe(false);
    expect(existsSync(f)).toBe(false);
    writeFileSync(f, "{}");
    expect(pinLanguage("en", f)).toBe(true);
    expect(JSON.parse(readFileSync(f, "utf8")).idioma).toBe("en");
    writeFileSync(f, JSON.stringify({ idioma: "auto", bases_datos: ["a"] }));
    expect(pinLanguage("es", f)).toBe(true);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ idioma: "es", bases_datos: ["a"] });
    expect(pinLanguage("en", f)).toBe(false);
    expect(JSON.parse(readFileSync(f, "utf8")).idioma).toBe("es");
  });
});

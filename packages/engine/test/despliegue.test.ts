import { createHash } from "crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import {
  crearDeployJson,
  crearProyectosMd,
  desplegar,
  ErrorDeploy,
  leerProyectos,
  parsearConfigDeploy,
  PLANTILLA_DEPLOY,
  plantillaProyectos,
  reglasPorDefecto,
  validadorDe,
  validarFichero,
  type Ejecutar,
} from "../src/index.js";

const reglas = reglasPorDefecto("en");
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

const destino = (n: string) => ({ nombre: n, host: `${n}.example.com`, usuario: "deploy", ruta: "/var/www/app" });

/** Proyecto con deploy.json y los ficheros dados. */
function proyecto(config: object, ficheros: Record<string, string>): string {
  const raiz = mkdtempSync(join(tmpdir(), "cp-deploy-"));
  mkdirSync(join(raiz, ".claude"));
  writeFileSync(join(raiz, ".claude", "deploy.json"), JSON.stringify(config));
  for (const [rel, contenido] of Object.entries(ficheros)) {
    mkdirSync(dirname(join(raiz, rel)), { recursive: true });
    writeFileSync(join(raiz, rel), contenido);
  }
  return raiz;
}

interface Llamada {
  cmd: string;
  args: string[];
}

/** Ejecutor falso: registra las llamadas; ssh md5sum devuelve el md5 de `remoto` (o el de los ficheros subidos). */
function falso(opciones: { remoto?: Record<string, string>; falla?: (l: Llamada) => boolean } = {}) {
  const llamadas: Llamada[] = [];
  const subidos: Record<string, string> = {};
  const ejecutar: Ejecutar = (cmd, args, op) => {
    const l = { cmd, args };
    llamadas.push(l);
    if (opciones.falla?.(l)) return { status: 1, stdout: "", stderr: "boom" };
    if (cmd === "scp") {
      const origen = args[args.length - 2];
      const destinoRemoto = args[args.length - 1].split(":")[1];
      subidos[destinoRemoto] = readFileSync(join(op!.cwd!, origen), "utf8");
    }
    if (cmd === "ssh" && /md5sum/.test(args[args.length - 1])) {
      const lineas = Object.entries(subidos).map(([ruta, c]) => `${opciones.remoto?.[ruta] ?? md5(c)}  ${ruta}`);
      return { status: 0, stdout: lineas.join("\n"), stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  return { ejecutar, llamadas };
}

describe("deploy.json", () => {
  it("lee un fichero válido y normaliza la ruta remota", () => {
    const c = parsearConfigDeploy({ clave: "~/.ssh/k", destinos: [{ ...destino("web-1"), ruta: "/var/www/app/", puerto: 2222 }], ignorar: ["tests/"] }, reglas);
    expect(c.destinos[0]).toMatchObject({ host: "web-1.example.com", ruta: "/var/www/app", puerto: 2222 });
    expect(c.ignorar).toEqual(["tests/"]);
  });
  it("rechaza lo que podría inyectar opciones o comandos", () => {
    const malo = (d: object) => () => parsearConfigDeploy({ destinos: [{ ...destino("a"), ...d }] }, reglas);
    expect(malo({ host: "-oProxyCommand=x" })).toThrow(ErrorDeploy);
    expect(malo({ usuario: "a b" })).toThrow(ErrorDeploy);
    expect(malo({ ruta: "relativa" })).toThrow(ErrorDeploy);
    expect(malo({ ruta: "/var/www; rm -rf /" })).toThrow(ErrorDeploy);
    expect(malo({ puerto: 70000 })).toThrow(ErrorDeploy);
    expect(() => parsearConfigDeploy({ destinos: [] }, reglas)).toThrow(/destinos/);
    expect(() => parsearConfigDeploy({ destinos: [destino("a")], validadores: { py: ["x"] } }, reglas)).toThrow(/extension/);
  });
  it("aborta con las claves de otro script (chmod, lint_remoto) y tolera verificar y avisos", () => {
    expect(() => parsearConfigDeploy({ destinos: [destino("a")], chmod: [] }, reglas)).toThrow(/chmod/);
    expect(() => parsearConfigDeploy({ destinos: [destino("a")], lint_remoto: "/php" }, reglas)).toThrow(/lint_remoto/);
    expect(() => parsearConfigDeploy({ destinos: [destino("a")], verificar: {}, avisos: [] }, reglas)).not.toThrow();
  });
  it("el nombre de destino no admite espacios", () => {
    expect(() => parsearConfigDeploy({ destinos: [{ ...destino("a"), nombre: "web 1" }] }, reglas)).toThrow(/nombre/);
  });
  it("la plantilla del producto es válida y la de docs/ es la misma", () => {
    expect(() => parsearConfigDeploy(JSON.parse(PLANTILLA_DEPLOY), reglas)).not.toThrow();
    const docs = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "plantillas", "deploy.json");
    expect(readFileSync(docs, "utf8")).toBe(PLANTILLA_DEPLOY);
  });
  it("--init no sobrescribe", () => {
    const raiz = mkdtempSync(join(tmpdir(), "cp-deploy-"));
    expect(crearDeployJson(raiz).creado).toBe(true);
    writeFileSync(join(raiz, ".claude", "deploy.json"), "{}");
    expect(crearDeployJson(raiz).creado).toBe(false);
    expect(readFileSync(join(raiz, ".claude", "deploy.json"), "utf8")).toBe("{}");
  });
});

describe("validadores por extensión", () => {
  it("un $ en la ruta no se interpreta al sustituir {f}", () => {
    expect(validadorDe("/p/$&x.py", { validadores: { ".py": ["py", "{f}"] } })).toEqual(["py", "/p/$&x.py"]);
  });
  it("por defecto: php, js y json; otras extensiones no se validan", () => {
    expect(validadorDe("/p/a.php", {})).toEqual(["php", "-l", "/p/a.php"]);
    expect(validadorDe("/p/a.MJS", {})![1]).toBe("--check");
    expect(validadorDe("/p/a.css", {})).toBeNull();
  });
  it("los de deploy.json añaden extensiones, sustituyen {f} y pueden desactivar uno por defecto", () => {
    const cfg = { validadores: { ".py": ["python", "-m", "py_compile", "{f}"], ".rb": ["ruby", "-c"], ".php": null } };
    expect(validadorDe("/p/x.py", cfg)).toEqual(["python", "-m", "py_compile", "/p/x.py"]);
    expect(validadorDe("/p/x.rb", cfg)).toEqual(["ruby", "-c", "/p/x.rb"]);
    expect(validadorDe("/p/x.php", cfg)).toBeNull();
  });
  it("ejecuta el comando de la extensión; falla si sale con error y avisa si el intérprete no existe", () => {
    const raiz = proyecto({ destinos: [destino("a")] }, { "a.php": "<?php", "b.json": "{", "c.json": "{}" });
    const llamadas: Llamada[] = [];
    const salida = (r: Partial<ReturnType<Ejecutar>>): Ejecutar => (cmd, args) => (llamadas.push({ cmd, args }), { status: 0, stdout: "", stderr: "", ...r });
    expect(validarFichero(join(raiz, "a.php"), {}, salida({ status: 255, stdout: "Parse error" }), reglas)).toEqual({ ok: false, detalle: "Parse error" });
    expect(llamadas[0].cmd).toBe("php");
    const sin = validarFichero(join(raiz, "a.php"), {}, salida({ error: new Error("ENOENT") }), reglas);
    expect(sin.ok).toBe(true);
    expect(sin.detalle).toMatch(/NOT VALIDATED/);
    // .json no lanza ningún proceso
    const n = llamadas.length;
    expect(validarFichero(join(raiz, "b.json"), {}, salida({}), reglas).ok).toBe(false);
    expect(validarFichero(join(raiz, "c.json"), {}, salida({}), reglas).ok).toBe(true);
    expect(llamadas.length).toBe(n);
  });
});

describe("desplegar", () => {
  const cfg = { destinos: [destino("web-1"), destino("web-2")], ignorar: ["tests/"], protegidos: ["config/secrets.php"] };
  const ficheros = { "src/a.js": "const a = 1;\n", "tests/t.js": "x", "config/secrets.php": "<?php", "README.md": "hi" };

  it("--seco valida en local y lista lo que subiría sin lanzar ssh ni scp", () => {
    const raiz = proyecto(cfg, ficheros);
    const { ejecutar, llamadas } = falso();
    const r = desplegar([join(raiz, "src", "a.js")], { seco: true, reglas, ejecutar });
    expect(r.ok).toBe(true);
    expect(r.lineas).toEqual([`SECO src/a.js md5=${md5(ficheros["src/a.js"]).slice(0, 8)} -> web-1, web-2`]);
    expect(llamadas.map((l) => l.cmd)).toEqual([process.execPath]);
  });

  it("sube a todos los destinos y compara el md5 remoto", () => {
    const raiz = proyecto(cfg, ficheros);
    const { ejecutar, llamadas } = falso();
    const r = desplegar([join(raiz, "src", "a.js"), join(raiz, "README.md")], { reglas, ejecutar });
    expect(r.ok).toBe(true);
    expect(r.lineas.filter((l) => l.startsWith("OK"))).toHaveLength(4);
    expect(r.lineas[0]).toMatch(/^OK\s+web-1 src\/a\.js md5=[0-9a-f]{8}$/);
    expect(r.lineas.at(-1)).toBe("DEPLOY OK: 2 file(s) on 2 target(s).");
    const scp = llamadas.filter((l) => l.cmd === "scp");
    expect(scp.map((l) => l.args.at(-1))).toContain("deploy@web-2.example.com:/var/www/app/src/a.js");
    expect(scp).toHaveLength(4);
  });

  it("un md5 distinto o un scp fallido es FAIL y deja el resultado en error", () => {
    const raiz = proyecto(cfg, ficheros);
    const mal = falso({ remoto: { "/var/www/app/README.md": "0".repeat(32) } });
    const r = desplegar([join(raiz, "README.md")], { reglas, ejecutar: mal.ejecutar });
    expect(r.ok).toBe(false);
    expect(r.lineas.some((l) => /^FAIL web-1 README\.md .*remote=00000000/.test(l))).toBe(true);
    const sinScp = falso({ falla: (l) => l.cmd === "scp" });
    const r2 = desplegar([join(raiz, "README.md")], { reglas, ejecutar: sinScp.ejecutar });
    expect(r2.ok).toBe(false);
    expect(r2.lineas.at(-1)).toMatch(/^DEPLOY INCOMPLETE/);
  });

  it("aborta sin tocar el servidor: sintaxis, ignorados, protegidos, fuera del proyecto y sin deploy.json", () => {
    const raiz = proyecto(cfg, { ...ficheros, "src/mal.json": "{" });
    const { ejecutar, llamadas } = falso();
    const ir = (f: string, o = {}) => () => desplegar([f], { reglas, ejecutar, ...o });
    expect(ir(join(raiz, "src", "mal.json"))).toThrow(/syntax error/);
    expect(ir(join(raiz, "tests", "t.js"))).toThrow(/not deployable/);
    expect(ir(join(raiz, "config", "secrets.php"))).toThrow(/protected/);
    expect(ir(join(raiz, "README.md"), { forzar: true, seco: true })).not.toThrow();
    expect(ir(join(raiz, "config", "secrets.php"), { forzar: true, seco: true })).not.toThrow();
    expect(ir(join(raiz, "no-existe.txt"))).toThrow(/not found/);
    const suelto = mkdtempSync(join(tmpdir(), "cp-sin-"));
    writeFileSync(join(suelto, "a.txt"), "x");
    expect(ir(join(suelto, "a.txt"))).toThrow(/deploy\.json/);
    expect(llamadas.every((l) => l.cmd !== "ssh" && l.cmd !== "scp")).toBe(true);
  });

  it("rechaza nombres de fichero con espacios o caracteres de shell", () => {
    const raiz = proyecto(cfg, { "mi fichero.txt": "x" });
    expect(() => desplegar([join(raiz, "mi fichero.txt")], { reglas, ejecutar: falso().ejecutar })).toThrow(/not supported/);
  });

  it("usa la clave, el puerto y los avisos de intérprete ausente", () => {
    const clave = join(mkdtempSync(join(tmpdir(), "cp-key-")), "k");
    writeFileSync(clave, "x");
    const raiz = proyecto({ clave, destinos: [{ ...destino("a"), puerto: 2222 }] }, { "a.js": "1" });
    const { ejecutar, llamadas } = falso();
    desplegar([join(raiz, "a.js")], { reglas, ejecutar });
    const ssh = llamadas.find((l) => l.cmd === "ssh")!;
    expect(ssh.args).toEqual(expect.arrayContaining(["-i", clave, "-p", "2222", "BatchMode=yes"]));
    expect(llamadas.find((l) => l.cmd === "scp")!.args).toEqual(expect.arrayContaining(["-P", "2222"]));
    expect(ssh.args).toEqual(expect.arrayContaining(["ServerAliveInterval=15"]));
  });

  it("avisa, visible, de un validador que no se puede ejecutar y sigue con la subida", () => {
    const raiz = proyecto({ destinos: [destino("a")], validadores: { ".py": ["no-existe-py", "{f}"] } }, { "x.py": "print(1)" });
    const { ejecutar } = falso();
    const sinPy: Ejecutar = (cmd, args, op) => (cmd === "no-existe-py" ? { status: null, stdout: "", stderr: "", error: new Error("ENOENT") } : ejecutar(cmd, args, op));
    const r = desplegar([join(raiz, "x.py")], { reglas, ejecutar: sinPy });
    expect(r.ok).toBe(true);
    expect(r.lineas[0]).toMatch(/^WARNING: x\.py: NOT VALIDATED/);
  });

  it("nunca sube .claude/ ni .git/, aunque ignorar no los nombre", () => {
    const raiz = proyecto({ destinos: [destino("a")] }, { ".git/hook.js": "1", "src/b.js": "1" });
    expect(() => desplegar([join(raiz, ".claude", "deploy.json")], { reglas, ejecutar: falso().ejecutar })).toThrow(/not deployable/);
    expect(() => desplegar([join(raiz, ".git", "hook.js")], { reglas, ejecutar: falso().ejecutar })).toThrow(/not deployable/);
  });

  it("usa las mayúsculas del disco: no se esquiva ignorar ni se crea otra carpeta remota", () => {
    if (process.platform !== "win32" && process.platform !== "darwin") return;
    const raiz = proyecto(cfg, { "src/a.js": "1", "tests/t.js": "x" });
    expect(() => desplegar([join(raiz, "Tests", "t.js")], { reglas, ejecutar: falso().ejecutar })).toThrow(/not deployable/);
    const r = desplegar([join(raiz, "SRC", "A.JS")], { reglas, seco: true, ejecutar: falso().ejecutar });
    expect(r.lineas[0]).toMatch(/^SECO src\/a\.js /);
  });

  it("rechaza un enlace simbólico que sale del proyecto", () => {
    const fuera = join(mkdtempSync(join(tmpdir(), "cp-fuera-")), "clave.js");
    writeFileSync(fuera, "1");
    const raiz = proyecto(cfg, {});
    try {
      symlinkSync(fuera, join(raiz, "enlace.js"));
    } catch {
      return; // sin permiso para enlaces (Windows sin modo desarrollador)
    }
    expect(() => desplegar([join(raiz, "enlace.js")], { reglas, ejecutar: falso().ejecutar })).toThrow(/outside the project/);
  });
});

describe("índice de proyectos", () => {
  it("la plantilla se lee sin proyectos (el ejemplo con sangría no cuenta) y las de docs/ son las mismas", () => {
    const dir = mkdtempSync(join(tmpdir(), "cp-proy-"));
    for (const idioma of ["en", "es"] as const) {
      const f = join(dir, `${idioma}.md`);
      writeFileSync(f, plantillaProyectos(idioma));
      expect(leerProyectos(f)).toEqual([]);
    }
    const docs = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "plantillas");
    expect(readFileSync(join(docs, "proyectos.md"), "utf8")).toBe(plantillaProyectos("en"));
    expect(readFileSync(join(docs, "proyectos.es.md"), "utf8")).toBe(plantillaProyectos("es"));
  });
  it("el ejemplo dentro de un bloque de código no cuenta, pero lo de fuera sí", () => {
    const f = join(mkdtempSync(join(tmpdir(), "cp-proy-")), "p.md");
    writeFileSync(f, ["```", "| `falso` | `/x` | a | b |", "```", "| `real` | `/y` | a | b |", ""].join("\n"));
    expect(leerProyectos(f).map((p) => p.nombre)).toEqual(["real"]);
  });
  it("lo que se escribe fuera del bloque debajo de la plantilla sí se lee, con <base>", () => {
    const f = join(mkdtempSync(join(tmpdir(), "cp-proy-")), "proyectos.md");
    writeFileSync(
      f,
      plantillaProyectos("en") +
        "\n- **Base folder:** `/work/projects` → `<base>`\n| `shop` | `<base>/shop` | `web-1` → `/var/www/shop` | `shopdb` |\n- **shop:** never touch config.php.\n"
    );
    const [p] = leerProyectos(f);
    expect(p.nombre).toBe("shop");
    expect(p.ruta.replace(/\\/g, "/")).toMatch(/\/work\/projects\/shop$/);
    expect(p.bbdd).toBe("shopdb");
    expect(p.reglas).toMatch(/never touch/);
  });
  it("crearProyectosMd no sobrescribe", () => {
    const f = join(mkdtempSync(join(tmpdir(), "cp-proy-")), "sub", "proyectos.md");
    expect(crearProyectosMd("en", f).creado).toBe(true);
    writeFileSync(f, "mío");
    expect(crearProyectosMd("en", f).creado).toBe(false);
    expect(readFileSync(f, "utf8")).toBe("mío");
    expect(existsSync(f)).toBe(true);
  });
});

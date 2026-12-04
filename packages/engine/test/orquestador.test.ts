import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AGENTES_PLUGIN,
  agentesInstalados,
  comandoDeEscritura,
  conMarca,
  esCodigo,
  esRevisorPropio,
  leerMarca,
  definicionAgente,
  definicionesAgentes,
  NOMBRES_AGENTES,
  pasoParaAgente,
  aplicarAlias,
  cargarReglas,
  clasificar,
  comentariosQueNarran,
  contextoInicial,
  esPlugin,
  MAX_INICIO,
  ContextEngine,
  elegirMapa,
  dirsRunbooks,
  elegirRunbooks,
  leerRunbooks,
  lineasRunbook,
  ESTADO_MEDICO_VACIO,
  evaluarAccion,
  filasMapa,
  filtrarDichos,
  leccionesPara,
  leerLecciones,
  leerProyectos,
  lineaRuta,
  mezclar,
  pendientesDe,
  reglasPorDefecto,
  revisarSesion,
  textoPendientes,
  REGLAS_POR_DEFECTO,
  registrar,
  revisarCierre,
  rutasAntiguas,
  tablasEn,
  type Reglas,
} from "../src/index.js";

const tmp = (n: string) => mkdtempSync(join(tmpdir(), n));

describe("policía: valores genéricos", () => {
  const r = REGLAS_POR_DEFECTO;
  it("deniega claves privadas y credenciales, pero no la clave pública", () => {
    expect(evaluarAccion({ tipo: "leer", fichero: "/home/u/.ssh/id_ed25519" }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "terminal", comando: "cat ~/.aws/credentials" }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "leer", fichero: "/home/u/.ssh/id_ed25519.pub" }, "claude", r).decision).toBe(null);
  });
  it("lo propio de una instalación no viene por defecto", () => {
    expect(evaluarAccion({ tipo: "terminal", comando: "cp entorno.php ../otro/" }, "claude", r).decision).toBe(null);
    expect(evaluarAccion({ tipo: "navegador", comando: "navigate" }, "claude", r).regla).toBeUndefined();
    expect(evaluarAccion({ tipo: "editar", fichero: join(tmp("cp-pol-"), ".env") }, "claude", r).decision).toBe("ask");
  });
});

describe("policía con reglas de una instalación (las de ~/.claude/hooks/reglas.js)", () => {
  // Lo que una instalación pone en su reglas.json (ver docs/reglas.ejemplo.json)
  const r = mezclar(REGLAS_POR_DEFECTO, {
    protegidos_globales: [...REGLAS_POR_DEFECTO.protegidos_globales, "entorno.php"],
    policia: [
      { id: "secretos_claude", accion: "*", patron: "\\.claude[\\\\/]+secretos", nivel: "deny", motivo: "secretos" },
      {
        id: "entorno_copia",
        accion: "terminal",
        patron: "(^|[;&|(]\\s*)(sudo\\s+)?(cp|mv|copy|move|xcopy|robocopy|rsync|Copy-Item|Move-Item)\\b[^;&|\\n]*entorno\\.php",
        nivel: "deny",
        motivo: "entorno",
      },
      { id: "entorno_subida", accion: "terminal", patron: "(^|[;&|(]\\s*)(scp|sftp|rsync)\\b[^;&|\\n]*entorno\\.php", nivel: "ask", motivo: "subida" },
      { id: "navegador_claude", accion: "navegador", patron: ".", nivel: "silencio_trazado", agentes: ["claude"], motivo: "nav" },
      { id: "navegador_antigravity", accion: "navegador", patron: ".", nivel: "silencio_trazado", agentes: ["antigravity"], motivo: "nav" },
    ],
  });
  it("deniega secretos, copiar entorno.php y SQL de escritura ejecutado", () => {
    expect(evaluarAccion({ tipo: "leer", fichero: "C:/Users/x/.claude/secretos/sesion.json" }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "terminal", comando: "cp entorno.php ../otro/" }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "terminal", comando: 'mysql -e "DELETE FROM shop.t WHERE 1"' }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "terminal", comando: "scp entorno.php host:/x" }, "claude", r).decision).toBe("ask");
  });
  it("entorno.php solo cuenta como argumento de un comando de copia, no por aparecer en un texto", () => {
    expect(evaluarAccion({ tipo: "terminal", comando: "cd app && cp entorno.php /tmp/x" }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "terminal", comando: "Copy-Item .\\entorno.php ..\\otro" }, "claude", r).decision).toBe("deny");
    expect(evaluarAccion({ tipo: "terminal", comando: 'git commit -m "no tocar entorno.php; copy del resto"' }, "claude", r).decision).toBe(null);
    expect(evaluarAccion({ tipo: "terminal", comando: "grep -n entorno.php deploy.log | head" }, "claude", r).decision).toBe(null);
  });
  it("deja pasar el SQL de escritura que solo se escribe y los comandos normales", () => {
    expect(evaluarAccion({ tipo: "terminal", comando: "echo 'DELETE FROM shop.t' > sql.txt" }, "claude", r).decision).toBe(null);
    expect(evaluarAccion({ tipo: "terminal", comando: "php -l index.php" }, "claude", r).decision).toBe(null);
  });
  it("deniega editar en la carpeta antigua y pide confirmación en ficheros protegidos", () => {
    const conAlias = mezclar(r, { rutas: { alias: { "C:\\work\\old-share": "C:\\work\\new-share" } } });
    const v = evaluarAccion({ tipo: "editar", fichero: "C:\\work\\old-share\\app\\a.php" }, "claude", conAlias);
    expect(v.decision).toBe("deny");
    expect(v.regla).toBe("ruta_vieja");
    expect(evaluarAccion({ tipo: "editar", fichero: join(tmp("cp-pol-"), "entorno.php") }, "claude", r).decision).toBe("ask");
  });
  it("las reglas en silencio_trazado no deciden pero se identifican, y solo para su agente", () => {
    const v = evaluarAccion({ tipo: "navegador", comando: "navigate" }, "claude", r);
    expect(v.decision).toBe(null);
    expect(v.regla).toBe("navegador_claude");
    expect(evaluarAccion({ tipo: "navegador", comando: "navigate" }, "antigravity", r).regla).toBe("navegador_antigravity");
  });
  it("el fichero de reglas puede cambiar el nivel de una regla por id", () => {
    const propias = mezclar(r, { policia: [{ id: "navegador_claude", nivel: "deny" } as Reglas["policia"][number]] });
    expect(evaluarAccion({ tipo: "navegador", comando: "x" }, "claude", propias).decision).toBe("deny");
  });
  it("detecta comentarios nuevos que narran historia", () => {
    expect(comentariosQueNarran("a.php", "// Añadido a petición de negocio\n$x = 1;", "")).toHaveLength(1);
    expect(comentariosQueNarran("a.php", "// Calcula el tope mínimo\n", "")).toHaveLength(0);
    expect(comentariosQueNarran("a.md", "// cambiado ayer", "")).toHaveLength(0);
  });
});

describe("alias de rutas", () => {
  const vieja = "C:\\work\\old-share";
  const buena = "C:\\work\\new-share";
  const r = mezclar(REGLAS_POR_DEFECTO, { rutas: { alias: { [vieja]: buena } } });
  it("lleva la ruta vieja a la buena y al revés", () => {
    expect(aplicarAlias(`${vieja}\\app`, r)).toBe(`${buena}\\app`);
    expect(aplicarAlias("C:\\otra\\cosa", r)).toBe("C:\\otra\\cosa");
    expect(rutasAntiguas(`${buena}\\app`, r)).toEqual([`${vieja}\\app`]);
  });
});

describe("guía", () => {
  let root: string;
  beforeAll(() => {
    root = tmp("cp-guia-");
    mkdirSync(join(root, "docs", "feature_map"), { recursive: true });
    writeFileSync(
      join(root, "docs", "feature_map", "README.md"),
      [
        "| Funcionalidad | Fichero | Cómo la nombran |",
        "|---|---|---|",
        "| Información cliente | [`02_informacion_cliente.md`](02_informacion_cliente.md) | ficha, cartera, líneas móviles, \"cliente no encontrado\" |",
        "| Nueva oferta de migración | [`04_nueva_oferta_migracion.md`](04_nueva_oferta_migracion.md) | nueva oferta, importe por debajo del mínimo, ARPU, tope mínimo |",
        "| Gestión de cartera | [`09_cartera.md`](09_cartera.md) | cartera, gestión de cartera, retorno de contacto |",
      ].join("\n")
    );
  });
  it("clasifica incidencias y calla con la conversación", () => {
    expect(clasificar("al configurar la oferta sale un error de importe")?.tipo).toBe("incidencia");
    expect(clasificar("dónde está la función que calcula el ARPU")?.tipo).toBe("busqueda");
    expect(clasificar("vale, gracias")).toBe(null);
    // Una herramienta nueva entera: se propone un workflow (lo arranca el usuario)
    const g = lineaRuta("crea una herramienta nueva con su endpoint, js y tabla", { agente: "claude", reglas: REGLAS_POR_DEFECTO });
    expect(g?.tipo).toBe("grande");
    expect(g?.texto).toMatch(/workflow \(propónselo al usuario/);
  });
  it("elige el mapa solo cuando no hay duda", () => {
    const filas = filasMapa(root);
    expect(filas).toHaveLength(3);
    expect(elegirMapa("bloqueo por importe por debajo del mínimo en la nueva oferta", filas)?.fila.fichero).toBe("04_nueva_oferta_migracion.md");
    // "cartera" sola está en dos mapas: duda → nada
    expect(elegirMapa("revisa la cartera", filas)).toBe(null);
    expect(elegirMapa("en gestión de cartera no sale el retorno de contacto", filas)?.fila.fichero).toBe("09_cartera.md");
  });
  it("la línea de ruta usa los agentes de cada IA", () => {
    const c = lineaRuta("el tope mínimo da error en la nueva oferta", { root, agente: "claude", reglas: REGLAS_POR_DEFECTO });
    expect(c?.texto).toMatch(/incidencia en mapa docs\/feature_map\/04_nueva_oferta_migracion\.md/);
    expect(c?.texto).toMatch(/opus/);
    expect(lineaRuta("el tope mínimo da error", { agente: "antigravity", reglas: REGLAS_POR_DEFECTO })?.texto).toMatch(/flash_lite/);
  });
});

describe("revisión cruzada y runbooks por defecto", () => {
  const revisa = (p: string, reglas = REGLAS_POR_DEFECTO) => lineaRuta(p, { agente: "claude", reglas })?.texto ?? "";
  it("las rutas de cambio, incidencia y grande acaban con la revisión cruzada; trivial y búsqueda no", () => {
    expect(revisa("añade una columna al listado")).toMatch(/revisión cruzada del diff.*opus$/);
    expect(revisa("el listado da error al filtrar")).toMatch(/revisión cruzada del diff.*opus$/);
    expect(revisa("crea una herramienta nueva con su endpoint")).toMatch(/revisión cruzada del diff/);
    expect(revisa("dónde está la función que calcula el ARPU")).not.toMatch(/revisión cruzada/);
    expect(revisa("vale, gracias")).toBe("");
  });
  it("el texto sale en inglés con idioma en", () => {
    expect(revisa("add a column to the list", reglasPorDefecto("en"))).toMatch(/cross-review of the diff/);
  });
  it("el brief por defecto trae la regla de revisar diffs en los dos idiomas", () => {
    expect(REGLAS_POR_DEFECTO.brief.join(" ")).toMatch(/Si revisas un diff: busca fallos reales/);
    expect(reglasPorDefecto("en").brief.join(" ")).toMatch(/If you review a diff: look for real failures/);
  });
  it("la carpeta común de runbooks se mira siempre, también con runbooks_dirs propio", () => {
    const termina = (d: string) => d.split("\\").join("/").endsWith(".context-pilot/runbooks");
    expect(dirsRunbooks(undefined, REGLAS_POR_DEFECTO).some(termina)).toBe(true);
    expect(dirsRunbooks("/p", mezclar(REGLAS_POR_DEFECTO, { runbooks_dirs: ["/otra"] })).some(termina)).toBe(true);
  });
  it("el paso de revisión no mete flechas que confundan el separador de la ruta", () => {
    expect(revisa("añade una columna al listado")).not.toMatch(/fallos →/);
    expect(revisa("add a column", reglasPorDefecto("en"))).not.toMatch(/failures →/);
  });
});

describe("lecciones", () => {
  it("saca solo las que comparten vocabulario con la tarea", () => {
    const root = tmp("cp-lecc-");
    mkdirSync(join(root, "tasks"));
    writeFileSync(
      join(root, "tasks", "lessons.md"),
      [
        "# Lecciones",
        "## Dar a los agentes la ruta buena (2026-12-02)",
        "- Contexto: un agente trabajó en la carpeta antigua y modificó una copia vieja.",
        "- Regla: en cada encargo indicar la ruta buena y comprobar con md5.",
        "## Excepción anterior a cambio de cálculo (2026-11-11)",
        "- Contexto: excepción 100 con importe solicitado que no cuadra.",
        "- Regla: el comercial solicita una nueva excepción, no UPDATE.",
      ].join("\n")
    );
    const l = leerLecciones(root);
    expect(l).toHaveLength(2);
    const r = leccionesPara("la excepción tiene un importe solicitado que no cuadra con la oferta", l, 3, 1);
    expect(r[0].titulo).toMatch(/Excepción anterior/);
    expect(r[0].regla).toMatch(/nueva excepción/);
    expect(leccionesPara("cambia el color del botón", l)).toHaveLength(0);
  });
});

describe("médico", () => {
  it("apunta ediciones sin deploy y las quita con la salida de deploy.js", () => {
    const root = tmp("cp-med-");
    mkdirSync(join(root, ".claude"));
    writeFileSync(join(root, ".claude", "deploy.json"), "{}");
    mkdirSync(join(root, "modules"));
    writeFileSync(join(root, "modules", "a.php"), "<?php\n");
    const e = structuredClone(ESTADO_MEDICO_VACIO);
    registrar(e, { herramienta: "Edit", entrada: { file_path: join(root, "modules", "a.php") }, salida: "", fallo: false, cwd: root }, REGLAS_POR_DEFECTO);
    const antes = revisarCierre(e, REGLAS_POR_DEFECTO);
    expect(antes.map((h) => h.regla)).toEqual(["deploy_olvidado", "handoff_sin_guardar"]);
    registrar(e, { herramienta: "Bash", entrada: { command: "node deploy.js modules/a.php" }, salida: "OK    server-1 modules/a.php md5=abc\nDEPLOY CORRECTO", fallo: false, cwd: root }, REGLAS_POR_DEFECTO);
    registrar(e, { herramienta: "mcp__context-pilot__handoff", entrada: { action: "set", summary: "x" }, salida: "", fallo: false, cwd: root }, REGLAS_POR_DEFECTO);
    expect(revisarCierre(e, REGLAS_POR_DEFECTO)).toHaveLength(0);
  });
  it("da por desplegado con la salida de context-pilot deploy, sin depender de cómo se invoque", () => {
    const root = tmp("cp-med-");
    mkdirSync(join(root, ".claude"));
    writeFileSync(join(root, ".claude", "deploy.json"), JSON.stringify({ destinos: [{ host: "h", usuario: "u", ruta: "/x" }] }));
    mkdirSync(join(root, "modules"));
    writeFileSync(join(root, "modules", "a.php"), "<?php\n");
    const salida = "OK    web-1 modules/a.php md5=abc12345\nDEPLOY OK: 1 file(s) on 1 target(s).";
    for (const command of ["context-pilot deploy modules/a.php", "context-pilot desplegar modules/a.php", "npx context-pilot@latest deploy modules/a.php", "node /x/dist/index.js deploy modules/a.php"]) {
      const e = structuredClone(ESTADO_MEDICO_VACIO);
      registrar(e, { herramienta: "Edit", entrada: { file_path: join(root, "modules", "a.php") }, salida: "", fallo: false, cwd: root }, REGLAS_POR_DEFECTO);
      const aviso = revisarCierre(e, REGLAS_POR_DEFECTO).find((h) => h.regla === "deploy_olvidado");
      // Un deploy.json que el comando sabe aplicar: se propone context-pilot deploy
      expect(aviso?.texto).toContain("context-pilot deploy <ficheros>");
      registrar(e, { herramienta: "Bash", entrada: { command }, salida, fallo: false, cwd: root }, REGLAS_POR_DEFECTO);
      expect(revisarCierre(e, REGLAS_POR_DEFECTO).some((h) => h.regla === "deploy_olvidado"), command).toBe(false);
    }
  });
  it("con un deploy.json de otro script no propone context-pilot deploy", () => {
    const root = tmp("cp-med-");
    mkdirSync(join(root, ".claude"));
    writeFileSync(join(root, ".claude", "deploy.json"), JSON.stringify({ destinos: [{ host: "h", usuario: "u", ruta: "/x" }], chmod: [] }));
    writeFileSync(join(root, "a.php"), "<?php\n");
    const e = structuredClone(ESTADO_MEDICO_VACIO);
    registrar(e, { herramienta: "Edit", entrada: { file_path: join(root, "a.php") }, salida: "", fallo: false, cwd: root }, REGLAS_POR_DEFECTO);
    const aviso = revisarCierre(e, REGLAS_POR_DEFECTO).find((h) => h.regla === "deploy_olvidado");
    expect(aviso?.texto).not.toContain("context-pilot deploy");
    expect(aviso?.texto).toContain("deploy del proyecto");
  });
  it("avisa del comando en bucle a la tercera y se reinicia si sale bien", () => {
    const e = structuredClone(ESTADO_MEDICO_VACIO);
    const fallo = () => registrar(e, { herramienta: "Bash", entrada: { command: "php -l x.php" }, salida: "error", fallo: true, cwd: null }, REGLAS_POR_DEFECTO);
    expect(fallo()).toBe(null);
    expect(fallo()).toBe(null);
    expect(fallo()?.regla).toBe("bucle");
    registrar(e, { herramienta: "Bash", entrada: { command: "php -l x.php" }, salida: "ok", fallo: false, cwd: null }, REGLAS_POR_DEFECTO);
    expect(fallo()).toBe(null);
  });
  it("cada aviso se dice una vez y los silenciados no se dicen", () => {
    const e = structuredClone(ESTADO_MEDICO_VACIO);
    const h = { regla: "bucle" as const, nivel: "aviso" as const, texto: "x", clave: "bucle:x" };
    expect(filtrarDichos(e, [h])).toHaveLength(1);
    expect(filtrarDichos(e, [h])).toHaveLength(0);
    expect(filtrarDichos(e, [{ ...h, clave: "otra", nivel: "silencio_trazado" }])).toHaveLength(0);
  });
});

describe("conocimiento entre proyectos", () => {
  it("lee el índice de proyectos con <base> expandido", () => {
    const f = join(tmp("cp-proy-"), "proyectos.md");
    writeFileSync(
      f,
      [
        "- **Carpeta compartida:** `C:\\Base\\Share` → `<base>`.",
        "| Proyecto | Ruta local | Ruta | Clave | BBDD |",
        "|---|---|---|---|---|",
        "| `shop_web` | `<base>\\apps\\shop_web` | `/srv/www/shop` | `~/.ssh/k` | `shop_admin`, `shop` |",
        "- **shop_web:** nunca subir a la raíz.",
      ].join("\n")
    );
    const p = leerProyectos(f);
    expect(p).toHaveLength(1);
    expect(p[0].ruta).toBe("C:\\Base\\Share\\apps\\shop_web");
    expect(p[0].bbdd).toMatch(/shop_admin/);
    expect(p[0].reglas).toMatch(/nunca subir/);
  });
  it("extrae tablas cualificadas", () => {
    expect(tablasEn("SELECT * FROM shop.orders JOIN shop_admin.audit_log", ["shop", "shop_admin"])).toEqual([
      "shop.orders",
      "shop_admin.audit_log",
    ]);
  });
});

describe("handoff: notas y rutas viejas", () => {
  let home: string;
  let engine: ContextEngine;
  const prev = process.env.CONTEXT_PILOT_HOME;
  beforeAll(() => {
    home = tmp("cp-home-");
    process.env.CONTEXT_PILOT_HOME = home;
    writeFileSync(join(home, "reglas.json"), JSON.stringify({ rutas: { alias: { [join(home, "vieja")]: join(home, "nueva") } } }));
    engine = new ContextEngine(join(home, "db.sqlite"));
  });
  afterAll(() => {
    engine.close();
    if (prev === undefined) delete process.env.CONTEXT_PILOT_HOME;
    else process.env.CONTEXT_PILOT_HOME = prev;
  });
  it("aplica las reglas del equipo entre las de por defecto y las personales", () => {
    const equipo = join(home, "equipo.json");
    writeFileSync(equipo, JSON.stringify({ bases_datos: ["shop"], agentes: { claude: { barato: "equipo-barato", medio: "equipo-medio", caro: "equipo-caro" } } }));
    const personal = join(home, "personal.json");
    writeFileSync(personal, JSON.stringify({ reglas_equipo: equipo, agentes: { claude: { barato: "mio", medio: "equipo-medio", caro: "equipo-caro" } } }));
    const r = cargarReglas(personal);
    expect(r.bases_datos).toEqual(["shop"]);
    expect(r.agentes.claude.barato).toBe("mio");
    expect(r.agentes.claude.caro).toBe("equipo-caro");
  });
  it("lee desde la ruta buena el handoff guardado con la vieja, y las notas no pisan el resumen", () => {
    // Guardado como antes del alias: directamente bajo la ruta vieja (sin pasar por aplicarAlias)
    engine.setHandoff({ projectPath: join(home, "nueva", "p"), summary: "resumen", agent: "claude" });
    expect(engine.getHandoffRecord({ projectPath: join(home, "vieja", "p") })?.summary).toBe("resumen");
    const h = engine.addHandoffNote({ projectPath: join(home, "nueva", "p"), text: "subagente editó a.php", agent: "claude/desarrollo" });
    expect(h.summary).toBe("resumen");
    expect(h.notes?.[0].text).toBe("subagente editó a.php");
  });
});

describe("inicio de sesión", () => {
  it("carga el índice del mapa y las lecciones enteras si caben", () => {
    const root = tmp("cp-ini-");
    mkdirSync(join(root, "docs", "feature_map"), { recursive: true });
    mkdirSync(join(root, "tasks"));
    writeFileSync(join(root, "docs", "feature_map", "README.md"), "# Mapa\n\n| Func | Fichero | Nombres |\n|---|---|---|\n| Login | 01.md | entrar |\n");
    writeFileSync(join(root, "tasks", "lessons.md"), "# Lecciones\n\n## Una (2026-01-01)\n- Regla: no hacer X.\n");
    const i = contextoInicial(root)!;
    expect(i.texto).toContain("| Login | 01.md | entrar |");
    expect(i.texto).not.toContain("# Mapa");
    expect(i.texto).toContain("no hacer X");
    expect(i.ficheros).toHaveLength(2);
  });

  it("si las lecciones no caben, solo sus reglas y sin pasarse del límite", () => {
    const root = tmp("cp-ini-");
    mkdirSync(join(root, "tasks"));
    const bloque = (n: number) => `## Lección ${n} (2026-01-01)\n- Contexto: ${"relleno ".repeat(150)}\n- Regla: regla ${n}.\n`;
    writeFileSync(join(root, "tasks", "lessons.md"), Array.from({ length: 12 }, (_, n) => bloque(n)).join("\n"));
    const i = contextoInicial(root)!;
    expect(i.texto).toContain("- Lección 0 (2026-01-01): regla 0.");
    expect(i.texto).not.toContain("relleno");
    expect(i.texto.length).toBeLessThanOrEqual(MAX_INICIO);
  });

  it("sin mapa ni lecciones, en un proyecto pequeño no dice nada", () => {
    const root = tmp("cp-ini-");
    writeFileSync(join(root, "a.js"), "");
    expect(contextoInicial(root)).toBeNull();
  });

  it("en un proyecto con código, lista lo que falta: el mapa se hace, lo demás con OK; las reglas se ofrecen una vez", () => {
    const previo = process.env.CONTEXT_PILOT_HOME;
    process.env.CONTEXT_PILOT_HOME = tmp("cp-home-");
    try {
      const root = tmp("cp-ini-");
      mkdirSync(join(root, "src"));
      for (let n = 0; n < 20; n++) writeFileSync(join(root, "src", `f${n}.ts`), "");
      const i = contextoInicial(root, REGLAS_POR_DEFECTO)!;
      expect(i.pendientes).toEqual(["mapa_ausente", "claude_md_ausente", "lecciones_ausentes", "reglas_ausentes", "proyectos_ausente"]);
      expect(i.texto).toContain("[mapa_ausente, lo haces tú, avisando]");
      expect(i.texto).toContain("[claude_md_ausente, solo con su OK]");
      // Las reglas propias no se vuelven a ofrecer
      expect(contextoInicial(root, REGLAS_POR_DEFECTO)!.pendientes).not.toContain("reglas_ausentes");
      // Con CLAUDE.md y el mapa apagado, solo quedan las lecciones
      writeFileSync(join(root, "CLAUDE.md"), "# x");
      const apagado = mezclar(REGLAS_POR_DEFECTO, { medico: { ...REGLAS_POR_DEFECTO.medico, mapa_ausente: "apagado" } });
      expect(contextoInicial(root, apagado)!.pendientes).toEqual(["lecciones_ausentes"]);
    } finally {
      if (previo === undefined) delete process.env.CONTEXT_PILOT_HOME;
      else process.env.CONTEXT_PILOT_HOME = previo;
    }
  });
});

describe("plugin", () => {
  it("se detecta por la variable del servidor o la raíz del plugin", () => {
    expect(esPlugin({ CONTEXT_PILOT_PLUGIN: "1" })).toBe(true);
    expect(esPlugin({ CLAUDE_PLUGIN_ROOT: "/home/u/.claude/plugins/cache/context-pilot/0.8.0" })).toBe(true);
    expect(esPlugin({ CLAUDE_PLUGIN_ROOT: "/home/u/.claude/plugins/otro" })).toBe(false);
    expect(esPlugin({})).toBe(false);
  });
});

describe("mensajes en inglés (idioma de la instalación)", () => {
  const en = mezclar(REGLAS_POR_DEFECTO, { idioma: "en" });

  it("la Policía da el motivo en inglés", () => {
    const fichero = "C:/Users/x/.ssh/id_rsa";
    const es = evaluarAccion({ tipo: "leer", fichero }, "claude", REGLAS_POR_DEFECTO);
    const ing = evaluarAccion({ tipo: "leer", fichero }, "claude", reglasPorDefecto("en"));
    expect(ing.decision).toBe("deny");
    expect(ing.motivo).not.toBe(es.motivo);
    expect(ing.motivo).not.toMatch(/[áéíóñ]/i);
    const prot = evaluarAccion({ tipo: "editar", fichero: "C:/p/entorno.php" }, "claude", mezclar(en, { protegidos_globales: ["entorno.php"] }));
    expect(prot.motivo).toMatch(/Protected file/);
  });

  it("el Médico avisa de la sesión larga en inglés y en español por defecto", () => {
    const tokens = en.medico.sesion_aviso + 1;
    expect(revisarSesion(tokens, { ...ESTADO_MEDICO_VACIO, dichos: [] }, en)?.mensaje).toMatch(/Long session/);
    expect(revisarSesion(tokens, { ...ESTADO_MEDICO_VACIO, dichos: [] }, REGLAS_POR_DEFECTO)?.mensaje).toMatch(/Sesión larga/);
  });

  it("la configuración pendiente sale en inglés", () => {
    const dir = tmp("cp-en-");
    for (let i = 0; i < 16; i++) writeFileSync(join(dir, `f${i}.js`), "x");
    const texto = textoPendientes(pendientesDe(dir, en), en);
    expect(texto).toMatch(/PENDING SETUP/);
    expect(texto).toMatch(/only with their OK/);
    expect(texto).not.toMatch(/CONFIGURACIÓN PENDIENTE/);
  });

  it("los comentarios en inglés que narran historia también se detectan", () => {
    expect(comentariosQueNarran("a.php", "// Added by request of sales\n$x = 1;", "")).toHaveLength(1);
    expect(comentariosQueNarran("a.php", "// This used to be a loop\n", "")).toHaveLength(1);
    expect(comentariosQueNarran("a.php", "// Computes the minimum cap\n", "")).toHaveLength(0);
  });
});

describe("runbooks de incidencias", () => {
  const dir = tmp("cp-runbooks-");
  beforeAll(() => {
    writeFileSync(
      join(dir, "acceso_sso.md"),
      [
        "---",
        "titulo: Usuario no puede entrar a una app HOW (SSO Azure)",
        "senales: [no puede entrar, no puede acceder, no me deja entrar, sin acceso, dar acceso, alta de usuario, no tiene permisos, acceso denegado]",
        'errores: [AADSTS50105, AADSTS, "n/d no tiene permisos", "usuario n/d"]',
        "proyectos: [*]",
        "actualizado: 2026-12-03",
        "---",
        "# Pasos",
      ].join("\n")
    );
    writeFileSync(join(dir, "solo_otro.md"), "---\ntitulo: Otro\nerrores:\n  - ERR_OTRO\nproyectos: [otro_proyecto]\n---\n");
    writeFileSync(join(dir, "roto.md"), "sin frontmatter");
  });
  const casa = (p: string, proyecto = "howmkt_pyme") => elegirRunbooks(p, [dir], proyecto, REGLAS_POR_DEFECTO);

  it("lee los runbooks e ignora los rotos", () => {
    expect(leerRunbooks([dir, join(dir, "no_existe")]).map((r) => r.titulo)).toEqual(["Usuario no puede entrar a una app HOW (SSO Azure)", "Otro"]);
  });
  it("casa por error, por señal con incidencia y por varias señales", () => {
    expect(casa("usuario no puede entrar, n/d no tiene permisos")).toHaveLength(1);
    expect(casa("le sale AADSTS50105")[0].casan).toContain("AADSTS");
    expect(casa("no me deja entrar a howmkt")).toHaveLength(1);
    expect(casa("necesito dar acceso, es un alta de usuario")).toHaveLength(1);
  });
  it("no casa con peticiones sin relación ni con una señal genérica sin incidencia", () => {
    expect(casa("añade una columna a la tabla")).toHaveLength(0);
    expect(casa("sin acceso a internet hoy")).toHaveLength(0);
  });
  it("respeta el filtro de proyectos y el máximo", () => {
    expect(casa("ERR_OTRO")).toHaveLength(0);
    expect(casa("ERR_OTRO", "otro_proyecto")).toHaveLength(1);
    expect(casa("AADSTS ERR_OTRO", "otro_proyecto").length).toBeLessThanOrEqual(2);
  });
  it("lineasRunbook usa runbooks_dirs de las reglas", () => {
    const reglas = mezclar(REGLAS_POR_DEFECTO, { runbooks_dirs: [dir] });
    const l = lineasRunbook("le sale AADSTS50105", join(tmp("cp-proy-"), "howmkt_pyme"), reglas);
    expect(l[0].texto).toMatch(/^Runbook: .*acceso_sso\.md \(casó: AADSTS50105, AADSTS\)\. Léelo antes de diagnosticar\.$/);
  });
});

describe("agente revisor", () => {
  const ruta = (r: Reglas) => lineaRuta("añade una columna al listado", { agente: "claude", reglas: r })?.texto ?? "";
  it("la revisión cruzada por defecto va al nivel revisor, no al caro", () => {
    const base = mezclar(REGLAS_POR_DEFECTO, { agentes: { claude: { barato: "b", medio: "m", caro: "c", revisor: "r" } } });
    expect(ruta(base)).toMatch(/revisión cruzada del diff.*→ r$/);
    expect(reglasPorDefecto("en").agentes.claude.revisor).toBe("opus");
  });
  it("unas reglas personales sin el nivel revisor caen al caro", () => {
    const antiguas = mezclar(REGLAS_POR_DEFECTO, { agentes: { claude: { barato: "b", medio: "m", caro: "c" } } });
    expect(ruta(antiguas)).toMatch(/revisión cruzada del diff.*→ c$/);
    expect(pasoParaAgente("revisor:x", "claude", antiguas)).toBe("x → c");
  });
  it("en el plugin el revisor es el agente del plugin", () => {
    expect(AGENTES_PLUGIN.revisor).toBe("context-pilot:revisor");
  });
  it("el revisor es de solo lectura (sin Edit ni Write) y absorbe el análisis de impacto", () => {
    const d = definicionAgente("revisor", "es").contenido;
    const tools = d.match(/^tools: (.*)$/m)![1].split(", ");
    expect(tools).not.toContain("Edit");
    expect(tools).not.toContain("Write");
    expect(tools.some((t) => t.endsWith("__impact_of"))).toBe(true);
    expect(d).toMatch(/^model: opus$/m);
  });
  it("los ficheros del plugin salen de la definición y impact-reviewer ya no existe", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugin", "agents");
    for (const d of definicionesAgentes("es")) expect(readFileSync(join(dir, `${d.nombre}.md`), "utf8")).toBe(d.contenido);
    expect(existsSync(join(dir, "impact-reviewer.md"))).toBe(false);
  });
});

describe("nombres de agentes según el idioma", () => {
  it("español: mecanico, desarrollo, dificil, revisor; inglés: scout, builder, expert, reviewer", () => {
    expect(Object.values(NOMBRES_AGENTES.es)).toEqual(["mecanico", "desarrollo", "dificil", "revisor"]);
    expect(Object.values(NOMBRES_AGENTES.en)).toEqual(["scout", "builder", "expert", "reviewer"]);
    expect(definicionAgente("barato", "en").contenido).toMatch(/^name: scout$/m);
    expect(definicionAgente("medio", "en").contenido).toMatch(/use `expert`/);
    expect(definicionAgente("caro", "en").contenido).toMatch(/delegate to `scout`.*reviewed by `reviewer`/);
  });
  it("sin agentes instalados las reglas siguen con modelos; con ellos nombran los del idioma", () => {
    const home = tmp("cp-ag-home-");
    const agentes = tmp("cp-ag-dir-");
    const previo = { h: process.env.CONTEXT_PILOT_HOME, c: process.env.CLAUDE_CONFIG_DIR, p: process.env.CONTEXT_PILOT_PLUGIN, r: process.env.CLAUDE_PLUGIN_ROOT };
    delete process.env.CONTEXT_PILOT_PLUGIN;
    delete process.env.CLAUDE_PLUGIN_ROOT;
    process.env.CONTEXT_PILOT_HOME = home;
    process.env.CLAUDE_CONFIG_DIR = agentes;
    try {
      writeFileSync(join(home, "reglas.json"), JSON.stringify({ idioma: "en" }));
      expect(cargarReglas().agentes.claude).toMatchObject({ barato: "haiku", caro: "opus", revisor: "opus" });
      mkdirSync(join(agentes, "agents"));
      writeFileSync(join(agentes, "agents", "scout.md"), conMarca(definicionAgente("barato", "en").contenido));
      writeFileSync(join(agentes, "agents", "reviewer.md"), conMarca(definicionAgente("revisor", "en").contenido));
      writeFileSync(join(agentes, "agents", "mecanico.md"), "---\nname: mecanico\n---\n");
      const en = cargarReglas().agentes.claude;
      expect(en).toMatchObject({ barato: "scout", medio: "sonnet", caro: "opus", revisor: "reviewer" });
      writeFileSync(join(home, "reglas.json"), JSON.stringify({ idioma: "es" }));
      expect(cargarReglas().agentes.claude).toMatchObject({ barato: "mecanico", medio: "sonnet", revisor: "opus" });
      // Lo que ponga el usuario en sus reglas manda
      writeFileSync(join(home, "reglas.json"), JSON.stringify({ idioma: "en", agentes: { claude: { barato: "mio", medio: "m", caro: "c" } } }));
      expect(cargarReglas().agentes.claude.barato).toBe("mio");
    } finally {
      for (const [k, v] of [["CONTEXT_PILOT_HOME", previo.h], ["CLAUDE_CONFIG_DIR", previo.c], ["CONTEXT_PILOT_PLUGIN", previo.p], ["CLAUDE_PLUGIN_ROOT", previo.r]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("médico: runbook pendiente al cerrar", () => {
  type Estado = typeof ESTADO_MEDICO_VACIO;
  const edita = (e: Estado, f: string) => registrar(e, { herramienta: "Edit", entrada: { file_path: f }, salida: "", fallo: false, cwd: null }, REGLAS_POR_DEFECTO);
  const guardaHandoff = (e: Estado) => registrar(e, { herramienta: "mcp__context-pilot__handoff", entrada: { action: "set", summary: "x" }, salida: "", fallo: false, cwd: null }, REGLAS_POR_DEFECTO);
  const pendiente = (e: Estado, r: Reglas = REGLAS_POR_DEFECTO) => revisarCierre(e, r).filter((h) => h.regla === "runbook_pendiente");
  /** Una incidencia pedida, con un arreglo en código y el trabajo cerrado con handoff */
  const cerrada = () => {
    const e = structuredClone(ESTADO_MEDICO_VACIO);
    e.incidencia = { edicionesAntes: 0, runbook: false };
    edita(e, join(tmp("cp-rb-"), "a.php"));
    guardaHandoff(e);
    return e;
  };
  it("sugiere un runbook si hubo incidencia, se cambió código, ninguno casó y el trabajo está cerrado", () => {
    const h = pendiente(cerrada());
    expect(h).toHaveLength(1);
    expect(h[0].nivel).toBe("aviso");
    expect(h[0].texto).toMatch(/\/runbook/);
    expect(pendiente(cerrada(), reglasPorDefecto("en"))[0].texto).toMatch(/create or update a runbook with \/runbook/);
  });
  it("no salta en el primer turno con edición: espera al handoff o al deploy", () => {
    const e = structuredClone(ESTADO_MEDICO_VACIO);
    e.incidencia = { edicionesAntes: 0, runbook: false };
    edita(e, join(tmp("cp-rb-"), "a.php"));
    expect(pendiente(e)).toHaveLength(0);
    registrar(e, { herramienta: "Bash", entrada: { command: "node deploy.js a.php" }, salida: "OK    s1 a.php md5=abc", fallo: false, cwd: null }, REGLAS_POR_DEFECTO);
    expect(pendiente(e)).toHaveLength(1);
  });
  it("se dice una vez por tanda de cambios: otra edición posterior lo permite de nuevo", () => {
    const e = cerrada();
    expect(filtrarDichos(e, revisarCierre(e, REGLAS_POR_DEFECTO)).some((h) => h.regla === "runbook_pendiente")).toBe(true);
    expect(filtrarDichos(e, revisarCierre(e, REGLAS_POR_DEFECTO)).some((h) => h.regla === "runbook_pendiente")).toBe(false);
    edita(e, join(tmp("cp-rb-"), "b.php"));
    expect(filtrarDichos(e, revisarCierre(e, REGLAS_POR_DEFECTO)).some((h) => h.regla === "runbook_pendiente")).toBe(true);
  });
  it("calla si casó o se escribió un runbook, sin incidencia, sin edición posterior o apagado", () => {
    expect(pendiente({ ...cerrada(), incidencia: { edicionesAntes: 0, runbook: true } })).toHaveLength(0);
    const sinInc = cerrada();
    delete sinInc.incidencia;
    expect(pendiente(sinInc)).toHaveLength(0);
    // la edición fue antes de la incidencia: no es el arreglo de esta petición
    expect(pendiente({ ...cerrada(), incidencia: { edicionesAntes: 1, runbook: false } })).toHaveLength(0);
    expect(pendiente(cerrada(), mezclar(REGLAS_POR_DEFECTO, { medico: { ...REGLAS_POR_DEFECTO.medico, runbook_pendiente: "apagado" } }))).toHaveLength(0);
    const conRunbook = cerrada();
    edita(conRunbook, join(tmp("cp-rb-"), "docs", "runbooks", "sso.md"));
    expect(pendiente(conRunbook)).toHaveLength(0);
  });
  it("cuenta como código también python, go, sql, shell…", () => {
    for (const f of ["a.py", "b.go", "c.sql", "d.sh", "e.ps1", "f.java", "g.cs", "h.rs", "i.rb", "j.kt"]) expect(esCodigo(f)).toBe(true);
    expect(esCodigo("README.md")).toBe(false);
  });
});

describe("revisor de solo lectura: comandos que escriben", () => {
  it("deniega redirecciones, sed -i, rm, git que cambia, instalar y subir", () => {
    for (const c of [
      "echo x > a.txt",
      "cat a >> b",
      "sed -i 's/a/b/' f.php",
      "perl -pi -e 's/a/b/' f",
      "rm -rf dist",
      "mv a b",
      "cp a b",
      "git commit -m x",
      "git push",
      "git -C repo checkout main",
      "pnpm install",
      "npm i left-pad",
      "scp f server:/x",
      "ssh server ls",
      "node ~/.claude/hooks/deploy.js a.php",
      "git diff | tee out.txt",
      "ls && rm x",
      "Set-Content a.txt hola",
    ]) expect(comandoDeEscritura(c), c).toBe(true);
  });
  it("deja pasar lectura, tests y comprobaciones", () => {
    for (const c of [
      "git diff",
      "git diff --cached -- src/a.ts",
      "git log --oneline -5",
      "git -C repo show HEAD",
      "grep -rn 'foo->bar' src",
      "php -l a.php 2>&1",
      "node --check a.js > /dev/null",
      "pnpm test",
      "npx vitest run 2>&1 | tail -20",
      "sed -n '1,20p' f",
      "cat a | head",
      "ls -la",
    ]) expect(comandoDeEscritura(c), c).toBe(false);
  });
  it("solo trata como revisor al del plugin o al generado por setup", () => {
    const dir = tmp("cp-rev-");
    expect(esRevisorPropio("context-pilot:revisor", dir)).toBe(true);
    expect(esRevisorPropio("reviewer", dir)).toBe(false);
    writeFileSync(join(dir, "reviewer.md"), "---\nname: reviewer\ndescription: mío\n---\n");
    expect(esRevisorPropio("reviewer", dir)).toBe(false);
    writeFileSync(join(dir, "reviewer.md"), conMarca(definicionAgente("revisor", "en").contenido));
    expect(esRevisorPropio("reviewer", dir)).toBe(true);
    expect(esRevisorPropio(null, dir)).toBe(false);
    expect(esRevisorPropio("desarrollo", dir)).toBe(false);
  });
});

describe("marca de los agentes generados", () => {
  it("detecta si se ha tocado", () => {
    const c = definicionAgente("barato", "en").contenido;
    const m = conMarca(c);
    expect(leerMarca(c)).toMatchObject({ generado: false, nombre: "scout" });
    expect(leerMarca(m)).toMatchObject({ generado: true, intacto: true, nombre: "scout" });
    expect(leerMarca(m.replace("Do not fill gaps.", "Do fill gaps.")).intacto).toBe(false);
  });
  it("un fichero con otro name: no cuenta como el agente del idioma", () => {
    const dir = tmp("cp-ag-name-");
    writeFileSync(join(dir, "reviewer.md"), "---\nname: otra-cosa\n---\n");
    writeFileSync(join(dir, "scout.md"), "---\nname: scout\n---\n");
    writeFileSync(join(dir, "builder.md"), conMarca(definicionAgente("medio", "en").contenido));
    expect(agentesInstalados("en", dir)).toEqual({ barato: "scout", medio: "builder" });
  });
});

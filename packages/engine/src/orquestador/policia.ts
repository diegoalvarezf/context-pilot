import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "fs";
import { homedir } from "os";
import { basename, dirname, extname, join, posix, relative, resolve, sep } from "path";
import { aplicarAlias, cargarReglas, tx, type Nivel, type Reglas, type TipoAccion } from "./reglas.js";

// Policía: lo que no se hace, verificable y sin abrir el motor (corre en cada llamada a herramienta).
// Mismo comportamiento que ~/.claude/hooks/reglas.js + bloqueo.js + copia.js + sintaxis.js + comentarios.js.

export interface Accion {
  tipo: Exclude<TipoAccion, "*">;
  fichero?: string;
  comando?: string;
}

export interface Veredicto {
  decision: "deny" | "ask" | null;
  /** Nivel de la regla que casó (también silencio_trazado, que no decide) */
  nivel?: Nivel;
  regla?: string;
  motivo: string;
}

/** Sube directorios hasta encontrar .claude/deploy.json. */
export function raizProyecto(desde: string): string | null {
  let dir = resolve(desde);
  try {
    if (statSync(dir).isFile()) dir = dirname(dir);
  } catch {
    dir = dirname(dir);
  }
  for (;;) {
    if (existsSync(join(dir, ".claude", "deploy.json"))) return dir;
    const padre = dirname(dir);
    if (padre === dir) return null;
    dir = padre;
  }
}

export function configDeploy(raiz: string): { protegidos?: string[]; [k: string]: unknown } {
  try {
    return JSON.parse(readFileSync(join(raiz, ".claude", "deploy.json"), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return {};
  }
}

/** `rel` con barras normales relativo a la raíz; las entradas sin barra comparan solo el nombre. */
export function esProtegido(rel: string, lista: string[]): boolean {
  const base = posix.basename(rel).toLowerCase();
  return lista.some((p) => {
    const q = String(p).toLowerCase();
    return q.includes("/") ? rel.toLowerCase() === q : base === q;
  });
}

export function evaluarAccion(a: Accion, agente = "claude", reglas: Reglas = cargarReglas()): Veredicto {
  const fichero = a.fichero ?? "";
  const comando = String(a.comando ?? "");
  const texto = [fichero, comando].filter(Boolean).join(" ");
  let trazado: Veredicto | null = null;

  for (const r of reglas.policia) {
    if (r.nivel === "apagado") continue;
    if (r.agentes && !r.agentes.includes(agente)) continue;
    const acciones = Array.isArray(r.accion) ? r.accion : [r.accion];
    if (!acciones.includes("*") && !acciones.includes(a.tipo)) continue;
    let casa = false;
    try {
      casa = new RegExp(r.patron, "i").test(texto) && (!r.y || new RegExp(r.y, "i").test(texto));
    } catch {
      casa = false;
    }
    if (!casa) continue;
    if (r.nivel === "deny" || r.nivel === "ask") return { decision: r.nivel, nivel: r.nivel, regla: r.id, motivo: r.motivo };
    trazado ??= { decision: null, nivel: r.nivel, regla: r.id, motivo: r.motivo };
  }

  // Carpetas viejas declaradas en rutas.alias: editar ahí se deniega; en terminal (leer, migrar) solo se traza
  if (fichero && (a.tipo === "editar")) {
    const buena = aplicarAlias(fichero, reglas);
    if (buena !== fichero) return { decision: "deny", nivel: "deny", regla: "ruta_vieja", motivo: tx(`Ruta antigua (rutas.alias en reglas.json): trabaja en ${buena}.`, `Old path (rutas.alias in reglas.json): work in ${buena}.`, reglas) };
  }
  if (a.tipo === "terminal" && !trazado) {
    const cmd = comando.replace(/\\/g, "/").toLowerCase();
    if (Object.keys(reglas.rutas.alias).some((v) => cmd.includes(v.replace(/\\/g, "/").toLowerCase()))) {
      trazado = { decision: null, nivel: "silencio_trazado", regla: "ruta_vieja_terminal", motivo: tx("Comando sobre una ruta antigua (rutas.alias).", "Command on an old path (rutas.alias).", reglas) };
    }
  }

  if (a.tipo === "editar" && fichero) {
    const raiz = raizProyecto(fichero);
    let extra: string[] = [];
    let rel = basename(fichero);
    if (raiz) {
      extra = configDeploy(raiz).protegidos ?? [];
      rel = relative(raiz, resolve(fichero)).split(sep).join("/");
    }
    if (esProtegido(rel, [...reglas.protegidos_globales, ...extra])) {
      return { decision: "ask", nivel: "ask", regla: "protegido", motivo: tx(`Fichero protegido (entorno o credenciales): ${rel}. Requiere confirmación humana.`, `Protected file (environment or credentials): ${rel}. Needs human confirmation.`, reglas) };
    }
  }
  return trazado ?? { decision: null, motivo: "" };
}

// ---------- Copia previa a editar (mismo esquema que copia.js, para que restaurar.js siga sirviendo) ----------

export const BASE_COPIAS = join(homedir(), ".claude", "copias");
const MAX_BYTES = 20 * 1024 * 1024;
const DIAS_COPIA = 30;

const md5 = (f: string) => createHash("md5").update(readFileSync(f)).digest("hex");

export function carpetaCopias(fichero: string): string {
  const abs = resolve(fichero);
  const raiz = raizProyecto(abs);
  const proyecto = raiz ? basename(raiz) : "_sin_proyecto";
  const rel = raiz ? relative(raiz, abs) : abs.replace(/^[A-Za-z]:/, "");
  const nombre = rel.split(/[\\/]+/).filter(Boolean).join("__").replace(/[^\w.-]+/g, "_");
  return join(BASE_COPIAS, proyecto, nombre);
}

function sello(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Copia el fichero antes de editarlo. Nunca lanza; devuelve la ruta de la copia o null. */
export function copiarAntesDeEditar(fichero: string): string | null {
  try {
    const abs = resolve(fichero);
    if (/[\\/](Temp|tmp)[\\/]/i.test(abs) || abs.startsWith(BASE_COPIAS)) return null;
    if (!existsSync(abs)) return null;
    const st = statSync(abs);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const dir = carpetaCopias(abs);
    mkdirSync(dir, { recursive: true });
    const previas = readdirSync(dir).sort();
    if (previas.length && md5(join(dir, previas[previas.length - 1])) === md5(abs)) return null;
    const destino = join(dir, sello(new Date()) + extname(abs));
    copyFileSync(abs, destino);
    limpiarCopias();
    return destino;
  } catch {
    return null;
  }
}

function limpiarCopias(): void {
  const marca = join(BASE_COPIAS, ".ultima_limpieza");
  const hoy = sello(new Date()).slice(0, 8);
  try {
    if (existsSync(marca) && readFileSync(marca, "utf8") === hoy) return;
    writeFileSync(marca, hoy);
    const limite = Date.now() - DIAS_COPIA * 86_400_000;
    const rec = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) {
          rec(p);
          if (!readdirSync(p).length) rmdirSync(p);
        } else if (e.name !== ".ultima_limpieza" && statSync(p).mtimeMs < limite) unlinkSync(p);
      }
    };
    rec(BASE_COPIAS);
  } catch {
    // una limpieza fallida no importa
  }
}

// ---------- Sintaxis ----------

const RUIDO = /php\.ini|pdo_mysql|mcrypt|store now, decrypt later|server may need to be upgraded/i;
const limpiar = (t: string) =>
  t
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "" && !RUIDO.test(l))
    .join("\n");

export function validarSintaxis(fichero: string, reglas: Reglas = cargarReglas()): { ok: boolean; detalle: string } {
  const ext = extname(fichero).toLowerCase();
  if (ext === ".json") {
    try {
      JSON.parse(readFileSync(fichero, "utf8").replace(/^\uFEFF/, ""));
      return { ok: true, detalle: "" };
    } catch (e) {
      return { ok: false, detalle: (e as Error).message };
    }
  }
  let r: ReturnType<typeof spawnSync> | null = null;
  if (ext === ".php") r = spawnSync("php", ["-l", fichero], { encoding: "utf8" });
  else if ([".js", ".mjs", ".cjs"].includes(ext)) r = spawnSync(process.execPath, ["--check", fichero], { encoding: "utf8" });
  if (!r) return { ok: true, detalle: "" };
  if (r.error) return { ok: true, detalle: tx(`no se pudo validar: ${r.error.message}`, `could not validate: ${r.error.message}`, reglas) };
  return { ok: r.status === 0, detalle: limpiar(`${r.stdout ?? ""}\n${r.stderr ?? ""}`) };
}

// ---------- Comentarios que narran historia ----------

const CODIGO = /\.(php|js|mjs|cjs|css|html?)$/i;
const NARRA: Array<[RegExp, string]> = [
  [/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b20\d\d-\d\d-\d\d\b/, "fecha"],
  [/\b(pedido|solicitado|petici[oó]n|indicado|decidido)\s+(por|de|del)\b|\ba petici[oó]n\b|\bnos (pidi[oó]|dijo)(?![a-záéíóúñ])|\bseg[uú]n (dijo|pidi[oó])(?![a-záéíóúñ])|\b(requested|asked|suggested|decided|reported)\s+by\b|\b(at|by)\s+(the\s+)?request\s+of\b|\bas\s+(requested|asked)\b|\bper\s+(request|ticket)\b/i, "quién lo pidió"],
  [/\bantes\s+(hac[ií]a|era|se|estaba|devolv[ií]a|usaba|llamaba)\b|\banteriormente\b|\bla versi[oó]n anterior\b|\bya no (se|hace|usa)\b|\bused\s+to\b|\bpreviously\b|\bformerly\b|\bno\s+longer\b|\bthe\s+(old|previous)\s+(version|behaviou?r)\b|\bbefore\s+this\s+(change|fix)\b|\bwas\s+(originally|previously)\b/i, "cómo era antes"],
  [/(^|[^a-záéíóúñ])(se (cambi[oó]|quit[oó]|a[nñ]adi[oó]|borr[oó]|movi[oó]|arregl[oó]|corrigi[oó])|cambiado|modificado|arreglado|corregido|a[nñ]adido|eliminado)(?![a-záéíóúñ])|\b(was|were|been)\s+(changed|added|removed|fixed|moved|deleted|renamed|modified|replaced|rewritten)\b|\b(we|i)\s+(changed|added|removed|fixed|moved|deleted|renamed|replaced|rewrote)\b/i, "relato del cambio"],
  [/\b(fix|hotfix|bugfix|parche)\s*[:(]/i, "etiqueta de arreglo"],
];

const ETIQUETA_EN: Record<string, string> = {
  fecha: "date",
  "quién lo pidió": "who asked",
  "cómo era antes": "how it was before",
  "relato del cambio": "change narration",
  "etiqueta de arreglo": "fix label",
};

function textoDeComentario(linea: string, ext: string): string {
  let m = linea.match(/^\s*\*\s?(.*)$/) ?? linea.match(/\/\*+\s?(.*?)(\*\/)?\s*$/) ?? linea.match(/<!--\s?(.*?)(-->)?\s*$/);
  if (m) return m[1];
  m = linea.match(/(^|[^:"'\\])\/\/\s?(.*)$/);
  if (m) return m[2];
  if (ext === ".php") {
    m = linea.match(/^\s*#\s?(.*)$/);
    if (m) return m[1];
  }
  return "";
}

/** Comentarios nuevos (líneas de `nuevo` que no estaban en `viejo`) que narran historia. */
export function comentariosQueNarran(fichero: string, nuevo: string, viejo = "", reglas: Reglas = cargarReglas()): string[] {
  if (!CODIGO.test(fichero)) return [];
  const ext = extname(fichero).toLowerCase();
  const yaEstaban = new Set(viejo.split(/\r?\n/).map((l) => l.trim()));
  const out: string[] = [];
  for (const l of nuevo.split(/\r?\n/)) {
    if (yaEstaban.has(l.trim())) continue;
    const c = textoDeComentario(l, ext);
    if (!c) continue;
    const motivos = NARRA.filter(([re]) => re.test(c)).map(([, m]) => (reglas.idioma === "en" ? ETIQUETA_EN[m] ?? m : m));
    if (motivos.length) out.push(`[${motivos.join(", ")}] ${l.trim().slice(0, 140)}`);
  }
  return out;
}

export function avisoComentarios(fichero: string, hallazgos: string[], reglas: Reglas = cargarReglas()): string {
  return (
    tx(
      `AVISO (no bloquea): comentario(s) nuevo(s) en ${basename(fichero)} que narran historia en vez de explicar un porqué:`,
      `WARNING (does not block): new comment(s) in ${basename(fichero)} that narrate history instead of explaining a why:`,
      reglas
    ) +
    "\n  " +
    hallazgos.slice(0, 8).join("\n  ") +
    "\n" +
    tx(
      "Si es historia (fecha, quién lo pidió, cómo era antes), quítala del código y, si importa, anótala en la documentación del proyecto. Si es un porqué real, déjalo.",
      "If it is history (date, who asked, how it was before), remove it from the code and, if it matters, record it in the project documentation. If it is a real why, keep it.",
      reglas
    )
  );
}

// ---------- Subagente de solo lectura (revisor) ----------

const PRIMERA_PALABRA_ESCRIBE =
  /^(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|tee|truncate|dd|del|erase|rd|ren|move|copy|xcopy|robocopy|set-content|add-content|out-file|remove-item|new-item|move-item|copy-item|rename-item|scp|sftp|ssh|rsync)$/i;
const SUBCOMANDO_ESCRIBE: Record<string, RegExp> = {
  git: /^(commit|push|pull|checkout|switch|reset|add|merge|rebase|stash|clean|restore|apply|am|cherry-pick|revert|rm|mv|tag|branch|worktree|submodule|config)$/i,
  npm: /^(i|install|ci|add|remove|rm|uninstall|update|up|publish|link|run-script)$/i,
  pnpm: /^(i|install|add|remove|rm|uninstall|update|up|publish|link|import)$/i,
  yarn: /^(install|add|remove|upgrade|publish|link)$/i,
  composer: /^(install|update|require|remove)$/i,
  pip: /^(install|uninstall)$/i,
};

/**
 * ¿Escribe este comando de terminal (redirecciones, sed -i, rm, git commit, instalar, subir a un servidor…)?
 * Es una red de seguridad para el revisor, no un análisis completo: lo dudoso en un comando de lectura (`git diff`,
 * `grep`, `php -l`, el runner de tests) no se bloquea.
 */
export function comandoDeEscritura(comando: string): boolean {
  // Redirecciones inofensivas fuera: 2>&1, >&2, > /dev/null, > NUL; y flechas (->, =>)
  const limpio = comando
    .replace(/\d*>&\d+|&>\s*\/dev\/null|\d*>>?\s*\/dev\/null|\d*>>?\s*nul\b/gi, " ")
    .replace(/[-=]>/g, " ");
  if (/>/.test(limpio)) return true;
  if (/\bdeploy\.js\b/i.test(comando)) return true;
  for (const seg of comando.split(/\|\||&&|[|;&\n(]/)) {
    const p = seg.trim().replace(/^(sudo|env|command|time)\s+/i, "").split(/\s+/);
    const w = (p[0] ?? "").replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
    if (PRIMERA_PALABRA_ESCRIBE.test(w)) return true;
    if (/^(sed|perl)$/i.test(w) && p.some((x) => /^-[a-z]*i/.test(x) || x === "--in-place")) return true;
    const sub = SUBCOMANDO_ESCRIBE[w.toLowerCase()];
    if (sub) {
      // git -C <dir> <subcomando>: el directorio no es el subcomando
      const resto = p[1] === "-C" ? p.slice(3) : p.slice(1);
      const candidato = resto.find((x) => !x.startsWith("-"));
      if (candidato && sub.test(candidato)) return true;
    }
  }
  return false;
}

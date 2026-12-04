import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "fs";
import { homedir } from "os";
import { extname, isAbsolute, posix, relative, resolve, sep } from "path";
import { configDeploy, esProtegido, raizProyecto } from "./policia.js";
import { cargarReglas, tx, type Reglas } from "./reglas.js";

// Despliegue genérico y opcional: lee <proyecto>/.claude/deploy.json, valida la sintaxis de cada fichero, lo sube
// con scp a todos los destinos y compara el md5 local con el remoto (ssh md5sum). Usa el ssh/scp del sistema.
// Las líneas "OK    <destino> <ruta> md5=…" son el formato que el médico reconoce para dar el fichero por desplegado.

export interface DestinoDeploy {
  nombre?: string;
  host: string;
  usuario: string;
  /** Carpeta del proyecto en el servidor (absoluta, debe existir) */
  ruta: string;
  puerto?: number;
}

export interface ConfigDeploy {
  /** Clave privada ssh; sin ella ssh usa su agente y su configuración */
  clave?: string;
  destinos: DestinoDeploy[];
  /** Extensión → comando con "{f}" en el lugar del fichero; `null` desactiva el validador por defecto */
  validadores?: Record<string, string[] | null>;
  protegidos?: string[];
  ignorar?: string[];
}

export interface ResultadoProceso {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type Ejecutar = (cmd: string, args: string[], opciones?: { cwd?: string; input?: string | Buffer }) => ResultadoProceso;

const ejecutarReal: Ejecutar = (cmd, args, opciones = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", cwd: opciones.cwd, input: opciones.input, maxBuffer: 5e7, timeout: 120_000 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
};

/** El despliegue no puede empezar o seguir: el mensaje ya va en el idioma de las reglas. */
export class ErrorDeploy extends Error {}

const NOMBRE_SEGURO = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
// Los nombres de fichero y de carpeta remota pasan por el shell remoto (scp clásico): solo caracteres sin significado especial
const RUTA_SEGURA = /^[A-Za-z0-9_@%+=:,./-]+$/;

const VALIDADORES_POR_DEFECTO: Record<string, string[]> = {
  ".php": ["php", "-l", "{f}"],
  ".js": [process.execPath, "--check", "{f}"],
  ".mjs": [process.execPath, "--check", "{f}"],
  ".cjs": [process.execPath, "--check", "{f}"],
};

/** Claves que entiende este deploy; las de abajo se toleran porque son de otras herramientas y no cambian cómo se sube. */
const CLAVES_PROPIAS = ["clave", "destinos", "validadores", "protegidos", "ignorar"];
const CLAVES_TOLERADAS = ["verificar", "avisos", "$schema"];

/** Claves de deploy.json que este deploy no sabe aplicar (p. ej. chmod o lint_remoto de otro script). */
export function clavesNoSoportadas(crudo: unknown): string[] {
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) return [];
  return Object.keys(crudo).filter((k) => !CLAVES_PROPIAS.includes(k) && !CLAVES_TOLERADAS.includes(k));
}

/** ¿Puede `context-pilot deploy` aplicar el deploy.json de este proyecto tal cual? */
export function deployCompatible(raiz: string): boolean {
  const c = configDeploy(raiz);
  return Object.keys(c).length > 0 && Array.isArray(c.destinos) && clavesNoSoportadas(c).length === 0;
}

/** Valida el contenido de deploy.json. Lanza ErrorDeploy con lo que está mal. */
export function parsearConfigDeploy(crudo: unknown, reglas: Reglas = cargarReglas()): ConfigDeploy {
  const mal = (es: string, en: string) => new ErrorDeploy(tx(`deploy.json: ${es}`, `deploy.json: ${en}`, reglas));
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) throw mal("debe ser un objeto JSON.", "must be a JSON object.");
  const c = crudo as Record<string, unknown>;
  const extra = clavesNoSoportadas(c);
  if (extra.length)
    throw mal(
      `claves que este deploy no aplica: ${extra.join(", ")} (son de otro script de despliegue; usa ese o quítalas).`,
      `keys this deploy does not apply: ${extra.join(", ")} (they belong to another deploy script; use that one or remove them).`
    );
  if (!Array.isArray(c.destinos) || !c.destinos.length) throw mal('falta "destinos" (al menos uno).', 'missing "destinos" (at least one).');
  const destinos = c.destinos.map((d, i): DestinoDeploy => {
    const o = (d ?? {}) as Record<string, unknown>;
    const host = String(o.host ?? "");
    const usuario = String(o.usuario ?? "");
    const ruta = String(o.ruta ?? "");
    if (!NOMBRE_SEGURO.test(host)) throw mal(`destino ${i + 1}: "host" no válido.`, `target ${i + 1}: invalid "host".`);
    if (!NOMBRE_SEGURO.test(usuario)) throw mal(`destino ${i + 1}: "usuario" no válido.`, `target ${i + 1}: invalid "usuario".`);
    if (!ruta.startsWith("/") || ruta === "/" || !RUTA_SEGURA.test(ruta))
      throw mal(`destino ${i + 1}: "ruta" debe ser absoluta (sin espacios ni caracteres especiales).`, `target ${i + 1}: "ruta" must be absolute (no spaces or special characters).`);
    const puerto = o.puerto === undefined ? undefined : Number(o.puerto);
    if (puerto !== undefined && (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535)) throw mal(`destino ${i + 1}: "puerto" no válido.`, `target ${i + 1}: invalid "puerto".`);
    if (o.nombre !== undefined && !NOMBRE_SEGURO.test(String(o.nombre))) throw mal(`destino ${i + 1}: "nombre" no válido (letras, números, . _ -).`, `target ${i + 1}: invalid "nombre" (letters, digits, . _ -).`);
    return { nombre: o.nombre ? String(o.nombre) : undefined, host, usuario, ruta: ruta.replace(/\/+$/, ""), ...(puerto ? { puerto } : {}) };
  });
  const lista = (v: unknown, clave: string): string[] | undefined => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw mal(`"${clave}" debe ser una lista de textos.`, `"${clave}" must be a list of strings.`);
    return v as string[];
  };
  let validadores: Record<string, string[] | null> | undefined;
  if (c.validadores !== undefined) {
    if (!c.validadores || typeof c.validadores !== "object" || Array.isArray(c.validadores)) throw mal('"validadores" debe ser un objeto.', '"validadores" must be an object.');
    validadores = {};
    for (const [ext, cmd] of Object.entries(c.validadores as Record<string, unknown>)) {
      if (!ext.startsWith(".")) throw mal(`validador "${ext}": la clave es una extensión (".py").`, `validator "${ext}": the key is an extension (".py").`);
      if (cmd === null) validadores[ext.toLowerCase()] = null;
      else if (Array.isArray(cmd) && cmd.length && cmd.every((x) => typeof x === "string")) validadores[ext.toLowerCase()] = cmd as string[];
      else throw mal(`validador "${ext}": lista de textos con "{f}" o null.`, `validator "${ext}": a list of strings with "{f}", or null.`);
    }
  }
  return {
    clave: c.clave === undefined ? undefined : String(c.clave),
    destinos,
    validadores,
    protegidos: lista(c.protegidos, "protegidos"),
    ignorar: lista(c.ignorar, "ignorar"),
  };
}

export function leerConfigDeploy(raiz: string, reglas: Reglas = cargarReglas()): ConfigDeploy {
  let texto: string;
  try {
    texto = readFileSync(resolve(raiz, ".claude", "deploy.json"), "utf8").replace(/^\uFEFF/, "");
  } catch {
    throw new ErrorDeploy(tx("no puedo leer .claude/deploy.json.", "cannot read .claude/deploy.json.", reglas));
  }
  let crudo: unknown;
  try {
    crudo = JSON.parse(texto);
  } catch (e) {
    throw new ErrorDeploy(tx(`deploy.json no es JSON válido: ${(e as Error).message}`, `deploy.json is not valid JSON: ${(e as Error).message}`, reglas));
  }
  return parsearConfigDeploy(crudo, reglas);
}

/** Patrones de `ignorar`: "carpeta/" (prefijo), ruta exacta, o comodines (* y **) contra la ruta o el nombre. */
export function coincidePatron(rel: string, patron: string, insensible = false): boolean {
  if (insensible) {
    rel = rel.toLowerCase();
    patron = patron.toLowerCase();
  }
  if (patron.endsWith("/")) return rel.startsWith(patron);
  if (!patron.includes("*")) return rel === patron;
  const re = new RegExp(
    "^" + patron.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*{2,}/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$",
    "i"
  );
  return re.test(rel) || re.test(posix.basename(rel));
}

/** El comando que valida este fichero, o null si su extensión no tiene validador. `{f}` es el fichero. */
export function validadorDe(fichero: string, cfg: Pick<ConfigDeploy, "validadores">): string[] | null {
  const ext = extname(fichero).toLowerCase();
  const propio = cfg.validadores && ext in cfg.validadores ? cfg.validadores[ext] : undefined;
  if (propio === null) return null;
  const cmd = propio ?? VALIDADORES_POR_DEFECTO[ext];
  if (!cmd) return null;
  return cmd.includes("{f}") ? cmd.map((a) => a.replace("{f}", () => fichero)) : [...cmd, fichero];
}

/** Sintaxis de un fichero. `.json` se valida aquí; el resto con el comando de su extensión. */
export function validarFichero(abs: string, cfg: Pick<ConfigDeploy, "validadores">, ejecutar: Ejecutar = ejecutarReal, reglas: Reglas = cargarReglas()): { ok: boolean; detalle: string } {
  if (extname(abs).toLowerCase() === ".json" && !(cfg.validadores && ".json" in cfg.validadores)) {
    try {
      JSON.parse(readFileSync(abs, "utf8").replace(/^\uFEFF/, ""));
      return { ok: true, detalle: "" };
    } catch (e) {
      return { ok: false, detalle: (e as Error).message };
    }
  }
  const cmd = validadorDe(abs, cfg);
  if (!cmd) return { ok: true, detalle: "" };
  const r = ejecutar(cmd[0], cmd.slice(1));
  // Sin el intérprete instalado no se puede juzgar: se avisa, no se bloquea
  if (r.error) return { ok: true, detalle: tx(`SIN VALIDAR (no se pudo ejecutar ${cmd[0]}: ${r.error.message})`, `NOT VALIDATED (could not run ${cmd[0]}: ${r.error.message})`, reglas) };
  return { ok: r.status === 0, detalle: `${r.stdout}\n${r.stderr}`.split(/\r?\n/).filter((l) => l.trim()).join("\n") };
}

// Nunca se despliega: la configuración del agente ni el repositorio
const SIEMPRE_IGNORADO = [".claude/", ".git/"];
// Windows y macOS no distinguen mayúsculas en el disco
const INSENSIBLE = process.platform === "win32" || process.platform === "darwin";

const comillas = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export interface OpcionesDeploy {
  seco?: boolean;
  forzar?: boolean;
  reglas?: Reglas;
  ejecutar?: Ejecutar;
}

export interface ResultadoDeploy {
  ok: boolean;
  lineas: string[];
}

/**
 * Valida, sube y comprueba `ficheros`. Con `seco` valida la sintaxis (local, sin efectos) y lista lo que subiría,
 * sin lanzar ssh ni scp. Lanza ErrorDeploy si no puede empezar; los fallos de subida van en el resultado.
 */
export function desplegar(ficheros: string[], opciones: OpcionesDeploy = {}): ResultadoDeploy {
  const reglas = opciones.reglas ?? cargarReglas();
  const ejecutar = opciones.ejecutar ?? ejecutarReal;
  const t = (es: string, en: string) => tx(es, en, reglas);
  if (!ficheros.length) throw new ErrorDeploy(t("indica al menos un fichero.", "give at least one file."));

  const raizCruda = raizProyecto(resolve(ficheros[0]));
  if (!raizCruda) throw new ErrorDeploy(t(`no encuentro .claude/deploy.json subiendo desde ${ficheros[0]} (crea uno con: context-pilot deploy --init).`, `cannot find .claude/deploy.json going up from ${ficheros[0]} (create one with: context-pilot deploy --init).`));
  // Rutas reales: la mayúscula del disco (Windows y macOS no distinguen) y los enlaces simbólicos no pueden esquivar ignorar ni salir del proyecto
  const raiz = realpathSync.native(raizCruda);
  const cfg = leerConfigDeploy(raiz, reglas);
  const clave = cfg.clave ? cfg.clave.replace(/^~(?=[\\/])/, homedir()) : "";
  if (clave && !existsSync(clave)) throw new ErrorDeploy(t(`no existe la clave ssh: ${cfg.clave}`, `the ssh key does not exist: ${cfg.clave}`));

  const protegidos = [...reglas.protegidos_globales, ...(cfg.protegidos ?? [])];
  const lista = ficheros.map((f) => {
    const pedido = resolve(f);
    if (!existsSync(pedido) || !statSync(pedido).isFile()) throw new ErrorDeploy(t(`no existe el fichero: ${f}`, `file not found: ${f}`));
    const abs = realpathSync.native(pedido);
    const rel = relative(raiz, abs).split(sep).join("/");
    if (rel === ".." || rel.startsWith("../") || isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) throw new ErrorDeploy(t(`fichero fuera del proyecto: ${f}`, `file outside the project: ${f}`));
    if (!RUTA_SEGURA.test(rel)) throw new ErrorDeploy(t(`nombre de fichero no admitido (espacios o caracteres especiales): ${rel}`, `file name not supported (spaces or special characters): ${rel}`));
    if ([...SIEMPRE_IGNORADO, ...(cfg.ignorar ?? [])].some((p) => coincidePatron(rel, p, INSENSIBLE))) throw new ErrorDeploy(t(`fichero marcado como no desplegable: ${rel}`, `file marked as not deployable: ${rel}`));
    if (esProtegido(rel, protegidos) && !opciones.forzar)
      throw new ErrorDeploy(t(`fichero protegido: ${rel} (solo con --forzar y confirmación humana).`, `protected file: ${rel} (only with --forzar and human confirmation).`));
    return { abs, rel, md5: createHash("md5").update(readFileSync(abs)).digest("hex") };
  });

  const lineas: string[] = [];
  for (const f of lista) {
    const v = validarFichero(f.abs, cfg, ejecutar, reglas);
    if (!v.ok) throw new ErrorDeploy(t(`sintaxis incorrecta en ${f.rel}\n${v.detalle}`, `syntax error in ${f.rel}\n${v.detalle}`));
    if (v.detalle) lineas.push(`${t("AVISO", "WARNING")}: ${f.rel}: ${v.detalle}`);
  }

  const nombreDe = (d: DestinoDeploy) => d.nombre || d.host;
  if (opciones.seco) {
    for (const f of lista) lineas.push(`SECO ${f.rel} md5=${f.md5.slice(0, 8)} -> ${cfg.destinos.map(nombreDe).join(", ")}`);
    return { ok: true, lineas };
  }

  const comunes = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "LogLevel=ERROR", ...(clave ? ["-i", clave] : [])];
  const ssh = (d: DestinoDeploy, comando: string) =>
    ejecutar("ssh", [...comunes, ...(d.puerto ? ["-p", String(d.puerto)] : []), `${d.usuario}@${d.host}`, comando]);

  const fallo = t("FALLO", "FAIL");
  let fallos = 0;
  for (const d of cfg.destinos) {
    const nombre = nombreDe(d);
    const dirs = [...new Set(lista.map((f) => posix.dirname(`${d.ruta}/${f.rel}`)))];
    // La raíz debe existir ya: nunca se recrea un árbol retirado del servidor
    const mk = ssh(d, `test -d ${comillas(d.ruta)} || { echo ${comillas("no existe la raiz " + d.ruta)} >&2; exit 1; } ; mkdir -p ${dirs.map(comillas).join(" ")}`);
    if (mk.status !== 0) {
      fallos += lista.length;
      lineas.push(`${fallo} ${nombre} (${t("sin conexión o sin permisos", "no connection or no permission")}): ${(mk.error?.message ?? mk.stderr).trim()}`);
      continue;
    }

    const subido = new Map<string, string>();
    for (const f of lista) {
      const r = ejecutar("scp", [...comunes, ...(d.puerto ? ["-P", String(d.puerto)] : []), "-q", `./${f.rel}`, `${d.usuario}@${d.host}:${d.ruta}/${f.rel}`], { cwd: raiz });
      subido.set(f.rel, r.status === 0 ? "" : (r.error?.message ?? r.stderr).trim() || "scp");
    }

    const sumas = ssh(d, `md5sum ${lista.map((f) => comillas(`${d.ruta}/${f.rel}`)).join(" ")}`);
    const remoto = new Map<string, string>();
    for (const l of sumas.stdout.split(/\r?\n/)) {
      const m = l.match(/^([0-9a-f]{32})\s+\*?(.+)$/);
      if (m) remoto.set(m[2].trim(), m[1]);
    }

    for (const f of lista) {
      const md5Remoto = remoto.get(`${d.ruta}/${f.rel}`);
      const error = subido.get(f.rel) ?? "";
      const ok = error === "" && md5Remoto === f.md5;
      if (!ok) fallos++;
      lineas.push(
        `${ok ? "OK   " : fallo} ${nombre} ${f.rel} md5=${f.md5.slice(0, 8)}` + (ok ? "" : ` ${t("remoto", "remote")}=${md5Remoto ? md5Remoto.slice(0, 8) : t("sin dato", "no data")} ${error}`.trimEnd())
      );
    }
  }

  if (fallos) {
    lineas.push(t(`DEPLOY INCOMPLETO: ${fallos} comprobación(es) fallida(s). Revisa los destinos marcados.`, `DEPLOY INCOMPLETE: ${fallos} failed check(s). Review the marked targets.`));
    return { ok: false, lineas };
  }
  lineas.push(t(`DEPLOY CORRECTO: ${lista.length} fichero(s) en ${cfg.destinos.length} destino(s).`, `DEPLOY OK: ${lista.length} file(s) on ${cfg.destinos.length} target(s).`));
  return { ok: true, lineas };
}


import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { ficheroProyectos } from "./conocimiento.js";
import type { Idioma } from "./reglas.js";

// Plantillas que el producto entrega al usuario: el índice de proyectos y el deploy.json de un proyecto.
// Los mismos textos están en docs/plantillas (un test comprueba que no se desincronicen).

const PROYECTOS_EN = `# Projects index

context-pilot reads this file (\`proyectos_md\` in \`reglas.json\`; by default \`~/.context-pilot/proyectos.md\`). It links each project to where it lives, where it is deployed and which databases it uses, so agents get the right path and the cross-project lookups ("who uses this table?") work.

How it is read:

- A table row that starts with the project name in backticks is a project. Columns: name, local path, target (servers or folders it is deployed to), databases (the last column).
- A path is absolute, or starts with \`<base>\` or \`repos/\` (see the example for how to define them).
- A bullet \`- **name:** text\` is a rule for that project (\`**a/b:**\` for several); it travels with the project.
- Code blocks (fenced with three backticks) are ignored: the example at the end is inert. Write yours outside a block.

## Projects

| Project | Local path | Target | Databases |
|---|---|---|---|

## Rules per project

## Example (in a code block, so it is ignored)

\`\`\`
- **Base folder:** \`C:/work/projects\` → \`<base>\`
- **Repos Git:** \`C:/work/repos\`

| Project | Local path | Target | Databases |
|---|---|---|---|
| \`shop\` | \`<base>/shop\` | \`web-1\`, \`web-2\` → \`/var/www/shop\` | \`shopdb\`, \`shop_admin\` |
| \`tools\` | \`repos/tools\` | none | none |

- **shop:** never upload \`config.php\`; the staging copy lives in \`/var/www/shop_pre\`.
\`\`\`
`;

const PROYECTOS_ES = `# Índice de proyectos

context-pilot lee este fichero (\`proyectos_md\` en \`reglas.json\`; por defecto \`~/.context-pilot/proyectos.md\`). Une cada proyecto con dónde vive, dónde se despliega y qué bases de datos usa, para que los agentes reciban la ruta correcta y funcionen las consultas entre proyectos («¿quién usa esta tabla?»).

Cómo se lee:

- Una fila de tabla que empieza por el nombre del proyecto entre comillas invertidas es un proyecto. Columnas: nombre, ruta local, destino (servidores o carpetas donde se despliega) y bases de datos (la última columna).
- Una ruta es absoluta, o empieza por \`<base>\` o \`repos/\` (el ejemplo muestra cómo definirlas).
- Una viñeta \`- **nombre:** texto\` es una regla de ese proyecto (\`**a/b:**\` para varios); viaja con el proyecto.
- Los bloques de código (entre tres comillas invertidas) se ignoran: el ejemplo del final no cuenta. Escribe lo tuyo fuera de un bloque.

## Proyectos

| Proyecto | Ruta local | Destino | BBDD |
|---|---|---|---|

## Reglas por proyecto

## Ejemplo (en un bloque de código, por eso se ignora)

\`\`\`
- **Carpeta base:** \`C:/trabajo/proyectos\` → \`<base>\`
- **Repos Git:** \`C:/trabajo/repos\`

| Proyecto | Ruta local | Destino | BBDD |
|---|---|---|---|
| \`tienda\` | \`<base>/tienda\` | \`web-1\`, \`web-2\` → \`/var/www/tienda\` | \`tiendadb\`, \`tienda_admin\` |
| \`utiles\` | \`repos/utiles\` | ninguno | ninguna |

- **tienda:** nunca subir \`config.php\`; la copia de preproducción está en \`/var/www/tienda_pre\`.
\`\`\`
`;

export function plantillaProyectos(idioma: Idioma): string {
  return idioma === "en" ? PROYECTOS_EN : PROYECTOS_ES;
}

export const PLANTILLA_DEPLOY = `{
  "clave": "~/.ssh/id_deploy",
  "destinos": [
    { "nombre": "web-1", "host": "web1.example.com", "usuario": "deploy", "ruta": "/var/www/shop" },
    { "nombre": "web-2", "host": "web2.example.com", "usuario": "deploy", "ruta": "/var/www/shop", "puerto": 22 }
  ],
  "validadores": {
    ".py": ["python", "-m", "py_compile", "{f}"],
    ".rb": ["ruby", "-c", "{f}"]
  },
  "protegidos": ["config/secrets.php"],
  "ignorar": [".git/", ".claude/", "tests/"]
}
`;

/** Crea el índice de proyectos si no existe (nunca lo sobrescribe). Devuelve la ruta y si se creó. */
export function crearProyectosMd(idioma: Idioma, file: string = ficheroProyectos()): { file: string; creado: boolean } {
  if (existsSync(file)) return { file, creado: false };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, plantillaProyectos(idioma));
  return { file, creado: true };
}

/** Crea `<raiz>/.claude/deploy.json` de ejemplo si no existe (nunca lo sobrescribe). */
export function crearDeployJson(raiz: string): { file: string; creado: boolean } {
  const file = join(raiz, ".claude", "deploy.json");
  if (existsSync(file)) return { file, creado: false };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, PLANTILLA_DEPLOY);
  return { file, creado: true };
}

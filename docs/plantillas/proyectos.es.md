# Índice de proyectos

context-pilot lee este fichero (`proyectos_md` en `reglas.json`; por defecto `~/.context-pilot/proyectos.md`). Une cada proyecto con dónde vive, dónde se despliega y qué bases de datos usa, para que los agentes reciban la ruta correcta y funcionen las consultas entre proyectos («¿quién usa esta tabla?»).

Cómo se lee:

- Una fila de tabla que empieza por el nombre del proyecto entre comillas invertidas es un proyecto. Columnas: nombre, ruta local, destino (servidores o carpetas donde se despliega) y bases de datos (la última columna).
- Una ruta es absoluta, o empieza por `<base>` o `repos/` (el ejemplo muestra cómo definirlas).
- Una viñeta `- **nombre:** texto` es una regla de ese proyecto (`**a/b:**` para varios); viaja con el proyecto.
- Las líneas con sangría de 4 espacios se ignoran: el ejemplo del final no cuenta. Escribe las tuyas sin sangría.

## Proyectos

| Proyecto | Ruta local | Destino | BBDD |
|---|---|---|---|

## Reglas por proyecto

## Ejemplo (con sangría, por eso se ignora)

    - **Carpeta base:** `C:/trabajo/proyectos` → `<base>`
    - **Repos Git:** `C:/trabajo/repos`

    | Proyecto | Ruta local | Destino | BBDD |
    |---|---|---|---|
    | `tienda` | `<base>/tienda` | `web-1`, `web-2` → `/var/www/tienda` | `tiendadb`, `tienda_admin` |
    | `utiles` | `repos/utiles` | ninguno | ninguna |

    - **tienda:** nunca subir `config.php`; la copia de preproducción está en `/var/www/tienda_pre`.

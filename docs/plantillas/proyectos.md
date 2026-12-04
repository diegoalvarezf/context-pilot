# Projects index

context-pilot reads this file (`proyectos_md` in `reglas.json`; by default `~/.context-pilot/proyectos.md`). It links each project to where it lives, where it is deployed and which databases it uses, so agents get the right path and the cross-project lookups ("who uses this table?") work.

How it is read:

- A table row that starts with the project name in backticks is a project. Columns: name, local path, target (servers or folders it is deployed to), databases (the last column).
- A path is absolute, or starts with `<base>` or `repos/` (see the example for how to define them).
- A bullet `- **name:** text` is a rule for that project (`**a/b:**` for several); it travels with the project.
- Lines indented with 4 spaces are ignored: the example at the end is inert. Write yours without indentation.

## Projects

| Project | Local path | Target | Databases |
|---|---|---|---|

## Rules per project

## Example (indented, so it is ignored)

    - **Base folder:** `C:/work/projects` → `<base>`
    - **Repos Git:** `C:/work/repos`

    | Project | Local path | Target | Databases |
    |---|---|---|---|
    | `shop` | `<base>/shop` | `web-1`, `web-2` → `/var/www/shop` | `shopdb`, `shop_admin` |
    | `tools` | `repos/tools` | none | none |

    - **shop:** never upload `config.php`; the staging copy lives in `/var/www/shop_pre`.

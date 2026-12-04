# Optional deploy

`context-pilot deploy <files>` uploads files to your servers and proves they arrived. It is optional: it only works in a
project with `.claude/deploy.json`, and it uses the system `ssh` and `scp` (no new dependency).

```
context-pilot deploy --init            # writes an example .claude/deploy.json (never overwrites)
context-pilot deploy src/a.php b.js    # validate, upload to every target, compare md5
context-pilot deploy --seco src/a.php  # dry run: validates syntax, lists the targets, runs no ssh or scp
```

Steps: find the project (going up to `.claude/deploy.json`) → refuse ignored and protected files → syntax check →
for each target, check the remote folder exists, `scp` every file, run `ssh md5sum` and compare with the local md5.
It prints one line per file and target (`OK    web-1 src/a.php md5=1a2b3c4d` or `FALLO` / `FAIL` with the remote md5)
and exits with 1 if any check fails. The Doctor recognises the `OK` lines and stops warning about "edited but not deployed".

## `.claude/deploy.json`

Example with made-up values: [plantillas/deploy.json](plantillas/deploy.json).

| Key | Meaning |
|---|---|
| `clave` | Private ssh key (optional; without it ssh uses its agent and config). Never put keys or passwords in the repo |
| `destinos` | List of `{ nombre, host, usuario, ruta, puerto? }`; `ruta` is the absolute project folder on the server and must already exist |
| `validadores` | Extension → command with `{f}` for the file, e.g. `".py": ["python", "-m", "py_compile", "{f}"]`; `null` turns a default off. Defaults: `.php` (`php -l`), `.js` / `.mjs` / `.cjs` (`node --check`), `.json` (parsed) |
| `protegidos` | Files that need `--forzar` (added to the global `protegidos_globales`) |
| `ignorar` | Never deployed: `"dir/"`, exact path or `*` / `**` patterns |

Limits: file names and remote folders only accept letters, digits and `_ @ % + = : , . / -` (they travel through the
remote shell); the server needs `md5sum`; the interpreter of a validator that is not installed gives a warning, not an abort.

## Checking a change without a browser (pattern, not included)

Deploying proves the file arrived, not that the page works. A common companion is a small script that does a `GET` to the
deployed app with a saved session. context-pilot does not ship it because the session is a credential. If you build one:
keep the cookie in a file outside the repo (never in `deploy.json`), send it through curl's stdin (`-K -`) so it is not in
the command line, allow only `GET` and only against one configured base URL, and mask tokens in what it prints.

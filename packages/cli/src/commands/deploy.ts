import { Command } from "commander";
import chalk from "chalk";
import { cargarReglas, crearDeployJson, desplegar, ErrorDeploy } from "context-pilot-engine";

// Despliegue opcional: valida, sube por scp a todos los destinos de .claude/deploy.json y compara el md5 remoto.

export const deployCommand = new Command("deploy")
  .alias("desplegar")
  .description("Validate syntax, upload files with scp to every target of .claude/deploy.json and compare md5 with the remote copy")
  .argument("[files...]", "Files to deploy (the project is found by going up to .claude/deploy.json)")
  .option("--seco", "Validate and list what would be uploaded; no ssh or scp is run")
  .option("--dry-run", "Same as --seco")
  .option("--forzar", "Allow protected files (only with human confirmation)")
  .option("--init", "Write an example .claude/deploy.json in the current folder (never overwrites)")
  .action((files: string[], options: { seco?: boolean; dryRun?: boolean; forzar?: boolean; init?: boolean }) => {
    const reglas = cargarReglas();
    const en = reglas.idioma === "en";
    if (options.init) {
      const r = crearDeployJson(process.cwd());
      console.log(r.creado ? chalk.green(en ? "Created " : "Creado ") + r.file : chalk.yellow(en ? "Already exists: " : "Ya existe: ") + r.file);
      if (r.creado) console.log(chalk.dim(en ? "Edit the targets (host, user, remote path) and the key before deploying." : "Edita los destinos (host, usuario, ruta remota) y la clave antes de desplegar."));
      return;
    }
    try {
      const r = desplegar(files, { seco: options.seco || options.dryRun, forzar: options.forzar, reglas });
      for (const l of r.lineas) console.log(/^(OK|SECO)\b/.test(l) ? l : /^(FALLO|FAIL|DEPLOY INCOMPLET)/.test(l) ? chalk.red(l) : l);
      if (!r.ok) process.exitCode = 1;
    } catch (e) {
      if (!(e instanceof ErrorDeploy)) throw e;
      console.error(chalk.red(en ? "DEPLOY ABORTED: " : "DEPLOY ABORTADO: ") + e.message);
      process.exitCode = 1;
    }
  });

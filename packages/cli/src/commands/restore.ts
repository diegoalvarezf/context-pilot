import { Command } from "commander";
import chalk from "chalk";
import { listarCopias, restaurarCopia } from "context-pilot-engine";

// The copies the orchestrator makes before every edit: list them, or put one back (the current file is copied
// first, so a restore can be undone the same way).

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

export const restoreCommand = new Command("restore")
  .alias("restaurar")
  .description("List or restore the copies made before each edit (newest is 1)")
  .argument("<file>", "The edited file")
  .argument("[n]", "Which copy to restore (1 = newest)")
  .option("-l, --list", "Only list the copies")
  .action((file: string, n: string | undefined, options: { list?: boolean }) => {
    const copias = listarCopias(file);
    if (!copias.length) {
      console.log(chalk.yellow(`No copies of ${file}.`));
      process.exitCode = 1;
      return;
    }
    if (options.list || n === undefined) {
      copias.forEach((c, i) => console.log(`${String(i + 1).padStart(3)}  ${c.fecha.toLocaleString()}  ${chalk.dim(kb(c.bytes))}  ${chalk.dim(c.ruta)}`));
      if (n === undefined && !options.list) console.log(chalk.dim(`\nRestore one with: context-pilot restore "${file}" <n>`));
      return;
    }
    const i = Number(n);
    if (!Number.isInteger(i) || i < 1) {
      console.error(chalk.red(`n must be 1 or more (got ${n}).`));
      process.exitCode = 1;
      return;
    }
    try {
      const c = restaurarCopia(file, i);
      console.log(chalk.green(`Restored ${file} from ${c.fecha.toLocaleString()}.`) + chalk.dim(" The previous content was copied first: restore 1 to undo."));
    } catch (err) {
      console.error(chalk.red(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    }
  });

// Publica l'app sempre contra la base que toca. Ús: npm run deploy (també a Workers Builds).
//
// L'identificador de la base ve de la variable D1_DATABASE_ID i no del repositori. Si falta, no es publica res:
// Wrangler, sense identificador, pot crear una base nova i buida (també si falla la lectura del Worker actual).
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** wrangler.toml amb l'identificador de la base posat. Llança un error si no pot assegurar a quina base va. */
export function configAmbBase(toml, id) {
  const base = (id ?? "").trim();
  if (!base) throw new Error("Falta D1_DATABASE_ID, l'identificador de la base de dades. No s'ha publicat res.");
  if (!UUID.test(base)) throw new Error("D1_DATABASE_ID no sembla un identificador de base de D1. No s'ha publicat res.");
  const lines = toml.split("\n");
  const starts = lines.flatMap((l, i) => (/^\s*\[\[\s*d1_databases\s*\]\]/.test(l) ? [i] : []));
  if (starts.length !== 1) throw new Error(`S'esperava una sola base a wrangler.toml i n'hi ha ${starts.length}. No s'ha publicat res.`);
  const from = starts[0] + 1;
  const next = lines.findIndex((l, i) => i >= from && /^\s*\[/.test(l));
  const to = next < 0 ? lines.length : next;
  const block = lines.slice(from, to);
  const written = block.map((l) => l.match(/^\s*database_id\s*=\s*["']([^"']*)["']/)?.[1]).find(Boolean);
  if (written && written.toLowerCase() !== base.toLowerCase()) throw new Error("D1_DATABASE_ID i wrangler.toml apunten a bases diferents. No s'ha publicat res.");
  const rest = block.filter((l) => !/^\s*database_(id|name)\s*=/.test(l));
  return [...lines.slice(0, from), `database_id = "${base}"`, ...rest, ...lines.slice(to)].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Al costat de wrangler.toml, perquè les rutes relatives siguin les mateixes. Git l'ignora.
  const tmp = "wrangler.desplegament.toml";
  let code = 1;
  try {
    writeFileSync(tmp, configAmbBase(readFileSync("wrangler.toml", "utf8"), process.env.D1_DATABASE_ID));
    code = spawnSync("npx", ["wrangler", "deploy", "--config", tmp, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1;
  } catch (e) {
    console.error(`\n✘ ${e.message}\n`);
  } finally {
    rmSync(tmp, { force: true });
  }
  process.exit(code);
}

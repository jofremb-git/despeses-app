import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";

/** Commit que es publica i la seva data, per saber si n'hi ha un de més nou (Ajustos → Versió). Va a part de l'app: canvia sempre i no ha de fer baixar res. */
function versioGit(): { data: string | null; commit: string | null } {
  try {
    const [commit, d] = execFileSync("git", ["log", "-1", "--format=%H %cI"], { encoding: "utf8" }).trim().split(" ");
    return { data: new Date(d).toISOString(), commit };
  } catch { return { data: null, commit: null }; }
}

/**
 * Escriu dist/sw.js amb la versió (un hash de tot el que es publica) i la llista de fitxers que l'app necessita
 * per obrir-se sense xarxa, i posa la mateixa versió a l'HTML perquè la pàgina sàpiga quina és.
 */
function serviceWorker(): Plugin {
  let out = "", arrel = "";
  return {
    name: "despeses-sw",
    apply: "build",
    configResolved(c) { arrel = c.root; out = join(c.root, c.build.outDir); if (c.build.outDir.startsWith("/")) out = c.build.outDir; },
    closeBundle() {
      const sw = readFileSync(join(arrel, "sw.js"), "utf8"), html = readFileSync(join(out, "index.html"), "utf8");
      const fitxers = readdirSync(join(out, "assets")).sort().map((f) => `/assets/${f}`);
      const h = createHash("sha256").update(sw).update(html);
      for (const f of fitxers) h.update(f).update(readFileSync(join(out, f)));
      const versio = h.digest("hex").slice(0, 12);
      writeFileSync(join(out, "index.html"), html.replace("__VERSIO__", versio)
        // Res no es pinta fins que l'app és a punt (Vite treu aquest atribut de l'original).
        .replace('<script type="module"', '<script type="module" blocking="render"'));
      writeFileSync(join(out, "versio.json"), JSON.stringify(versioGit()));
      writeFileSync(join(out, "sw.js"), sw.replace("__VERSIO__", versio).replace('["__FITXERS__"]', JSON.stringify(fitxers)));
    },
  };
}

export default defineConfig({
  root: "web",
  plugins: [preact(), serviceWorker()],
  build: { outDir: "../dist", emptyOutDir: true },
});

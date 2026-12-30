// @ts-ignore: sense els tipus de Node
import { readFileSync, readdirSync } from "node:fs";

const S = String.raw`"((?:[^"\\]|\\.)*)"`;
/** Tots els textos que es tradueixen dels fitxers d'una carpeta: t("…"), tn(n, "…", "…"), rich("…"), msg("…"), tr(lang, "…"), new Avis("…")… */
export function textos(dirs: string[]): string[] {
  const out = new Set<string>();
  for (const d of dirs) for (const f of readdirSync(d)) {
    if (!/\.tsx?$/.test(f)) continue;
    const src = readFileSync(`${d}/${f}`, "utf8").replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
    for (const m of src.matchAll(new RegExp(String.raw`\btn\([^"\n]*?, ${S}, ${S}`, "g"))) { out.add(m[1]); out.add(m[2]); }
    for (const m of src.matchAll(new RegExp(String.raw`(?:\b(?:t|rich|msg|Avis)\(|\bT\(c, |\btr\((?:lang|langOf\(c\.req\.raw\)), )${S}`, "g"))) out.add(m[1]);
  }
  return [...out].map((x) => JSON.parse(`"${x}"`) as string);
}
export const TEXTOS_APP = () => textos(["web/src"]);
export const TEXTOS_SERVIDOR = () => textos(["src/worker", "src/shared"]);

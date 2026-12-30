// Mira si al repositori públic hi ha una versió més nova que la d'aquesta instal·lació. Només quan es demana: qui
// té la seva còpia l'actualitza a GitHub amb «Sync fork». L'única dada que surt del mòbil és la petició a GitHub.
export const REPO = "jofremb-git/despeses-app";

interface Versio { data: string | null; commit: string | null }
const aqui = async (): Promise<Versio> => {
  try { return (await (await fetch("/versio.json", { cache: "no-store" })).json()) as Versio; } catch { return { data: null, commit: null }; }
};
const github = (cami: string) => fetch(`https://api.github.com/repos/${REPO}/${cami}`, { cache: "no-store", referrerPolicy: "no-referrer" });

/** Data de la versió publicada en aquesta instal·lació, o null si no se sap. */
export const versioAqui = async () => (await aqui()).data;

/** null si no s'ha pogut mirar. */
export async function hiHaNova(): Promise<boolean | null> {
  try {
    const { data, commit } = await aqui();
    if (!data || !commit) return null;
    // Quants commits té el repositori públic que aquí no hi són. Val encara que n'hi hagi de propis.
    const r = await github(`compare/${commit}...main`);
    if (r.ok) return ((await r.json()) as { ahead_by: number }).ahead_by > 0;
    // GitHub no coneix el commit d'aquí: es comparen les dates.
    const m = await github("commits/main");
    return m.ok ? Date.parse(((await m.json()) as { commit: { committer: { date: string } } }).commit.committer.date) > Date.parse(data) : null;
  } catch { return null; }
}

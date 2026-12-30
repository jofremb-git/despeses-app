import { useEffect, useState } from "preact/hooks";
import { api } from "./api";
import { useApp } from "./ctx";
import { msg, t, tn } from "./idioma";

export const STATUS: Record<string, string> = {
  ok: msg("correcta"),
  cupo: msg("cupo diari del banc esgotat, es reprèn a la propera"),
  error: msg("error del banc, es reintentarà"),
  permis_caducat: msg("permís caducat"),
  ignorat: msg("no afegit"),
  prova: msg("prova"),
};

// Una sola sincronització alhora per a tota l'app: si es comença des d'Inici i obres Ajustos,
// el botó d'allà també surt com a «Sincronitzant…» (i al revés).
let running = false;
let lastErr: string | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Sincronitzar ara amb tots els bancs (des d'Inici, des de l'índex d'Ajustos i des de Bancs). */
export function useSync() {
  const { reloadCatalog, toast, bump } = useApp();
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  const sync = async () => {
    if (running) return;
    running = true; lastErr = null; emit();
    try {
      const r = await api<{ account: string; nous: number; status: string }[]>("/banc/sincronitzar", { body: {} });
      const n = r.reduce((s, x) => s + x.nous, 0);
      const bad = r.filter((x) => x.status !== "ok");
      toast(r.length === 0 ? t("No hi ha cap banc connectat") : `${tn(n, "{n} moviment nou", "{n} moviments nous")}${bad.length ? ` · ${bad.map((b) => `${b.account}: ${t(STATUS[b.status] ?? b.status)}`).join(", ")}` : ""}`);
      await reloadCatalog(); bump();
    } catch (e) {
      // Si es talla la connexió, la sincronització pot haver acabat igualment al servidor.
      if ((e as { status?: number }).status === 0) {
        await reloadCatalog().catch(() => {}); bump();
        lastErr = t("No ha arribat la resposta, però pot ser que s'hagi sincronitzat igualment. Mira el registre.");
      } else lastErr = (e as Error).message;
    }
    running = false; emit();
    return lastErr;
  };
  return { sync, syncing: running, err: lastErr };
}

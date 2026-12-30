import { useEffect, useMemo, useState } from "preact/hooks";
import { COUNTRIES, CURRENCIES } from "../../src/shared/config";
import { INITIAL_CATEGORIES, type Initial } from "../../src/shared/inicials";
import { api } from "./api";
import { QueFalta, useConnexio } from "./connexio";
import { useApp } from "./ctx";
import { cap, locale } from "./fmt";
import { GroupIcon, iconOf } from "./groupicon";
import { lang, t } from "./idioma";
import { TriaIdioma } from "./triaidioma";

// El primer cop que s'obre una instal·lació nova: país i moneda, categories i banc. Fins que no s'acaba el segon pas,
// el servidor no sincronitza res ni accepta cap moviment (src/worker/instal.ts).

const keyOf = (c: Initial) => `${c.block}|${c.code}`;
/** El país del mòbil, si hi ha bancs; si no, Espanya. */
function guess(): string {
  for (const l of navigator.languages ?? []) { const r = l.split("-")[1]?.toUpperCase(); if (r && r in COUNTRIES) return r; }
  return "ES";
}

export function Assistent({ onDone }: { onDone: (path?: string) => void }) {
  const { cat, reloadCatalog } = useApp();
  const [step, setStep] = useState<1 | 2 | 3>(cat?.pendent ? 1 : 3);
  const [pais, setPais] = useState(guess);
  const [moneda, setMoneda] = useState(() => COUNTRIES[guess()]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [targeta, setTargeta] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const eb = useConnexio(step === 3);

  const countries = useMemo(() => {
    const n = new Intl.DisplayNames([locale()], { type: "region" });
    return Object.keys(COUNTRIES).map((c) => ({ c, name: n.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale()));
  }, []);
  const coin = useMemo(() => new Intl.DisplayNames([locale()], { type: "currency" }), []);
  const list = INITIAL_CATEGORIES.filter((c) => c.block === "despesa");

  // Ja s'ha passat des d'un altre dispositiu.
  useEffect(() => { if (cat && !cat.pendent && step < 3 && !busy) onDone("/"); }, [cat?.pendent, step, busy]);

  const toggle = (k: string) => { const n = new Set(off); n.has(k) ? n.delete(k) : n.add(k); setOff(n); };
  const create = async () => {
    setBusy(true); setErr(null);
    try {
      await api("/instal", { body: { pais, moneda, idioma: lang, targeta, categories: INITIAL_CATEGORIES.map(keyOf).filter((k) => !off.has(k)) } });
      await reloadCatalog();
      setStep(3);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  return (
    <main class="primer" data-ocupat>
      <div class="primer-in" key={step}>
        <ol class="steps">
          {[t("País"), t("Categories"), t("Banc")].map((x, i) => <li class={step === i + 1 ? "on" : step > i + 1 ? "done" : ""}>{x}</li>)}
        </ol>
        {step === 1 && (
          <>
            <h1>{t("Et donem la benvinguda a Despeses")}</h1>
            <p class="muted">{t("Tres passos i ja la tens a punt.")}</p>
            <label class="field"><span>{t("Idioma")}</span><TriaIdioma /></label>
            <label class="field"><span>{t("On tens els bancs?")}</span>
              <select class="tria" value={pais} onChange={(e) => { setPais(e.currentTarget.value); setMoneda(COUNTRIES[e.currentTarget.value]); }}>
                {countries.map((x) => <option value={x.c}>{x.name}</option>)}
              </select>
            </label>
            <label class="field"><span>{t("Moneda")}</span>
              <select class="tria" value={moneda} onChange={(e) => setMoneda(e.currentTarget.value)}>
                {CURRENCIES.map((m) => <option value={m}>{cap(coin.of(m) ?? m)} ({m})</option>)}
              </select>
            </label>
            <p class="muted small">{t("Tot es compta en aquesta moneda. Quan ja hi hagi moviments no es podrà canviar.")}</p>
            <div class="primer-ft"><button class="btn primary wide big" onClick={() => setStep(2)}>{t("Continuar")}</button></div>
          </>
        )}
        {step === 2 && (
          <>
            <h1>{t("En què gastes?")}</h1>
            <p class="muted">{t("Treu les que no facis servir. Després les podràs canviar quan vulguis.")}</p>
            <div class="chips primer-cats">
              {list.map((c) => {
                const on = !off.has(keyOf(c));
                return (
                  <button type="button" class={`pick withicon ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggle(keyOf(c))}>
                    <GroupIcon icon={iconOf({ name: "", block: c.block, code: c.code } as never)} size={24} />{c.name[lang]}
                  </button>
                );
              })}
            </div>
            <label class="primer-sw">
              <span><b>{t("Tinc targeta de menjar")}</b><small>{t("La que paga l'empresa per dinar.")}</small></span>
              <input type="checkbox" role="switch" checked={targeta} onChange={(e) => setTargeta(e.currentTarget.checked)} />
            </label>
            {err && <p class="error" role="alert">{err}</p>}
            <div class="primer-ft">
              <button class="btn primary wide big" disabled={busy || list.every((c) => off.has(keyOf(c)))} onClick={create}>{busy ? t("Preparant…") : t("Continuar")}</button>
              <button class="link" disabled={busy} onClick={() => setStep(1)}>{t("Enrere")}</button>
            </div>
          </>
        )}
        {step === 3 && (
          <>
            <h1>{t("Connecta el teu banc")}</h1>
            {eb.c?.estat === "ok" && <p class="muted">{t("Enable Banking ja està a punt. Ara tria el banc i autoritza'l.")}</p>}
            <QueFalta x={eb} />
            <div class="primer-ft">
              {eb.c?.estat === "ok" && <button class="btn primary wide big" onClick={() => onDone("/ajustos/bancs?afegir")}>{t("Triar el banc")}</button>}
              <button class="link" onClick={() => onDone("/")}>{eb.c?.estat === "ok" ? t("Ara no") : t("Ho faré més tard")}</button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

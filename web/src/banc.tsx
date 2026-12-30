import { useEffect, useState } from "preact/hooks";
import { COUNTRIES, CURRENCIES, DEFAULT_CONFIG } from "../../src/shared/config";
import { api } from "./api";
import { EB_PANEL, QueFalta, useConnexio } from "./connexio";
import { useApp } from "./ctx";
import { Sheet } from "./fitxa";
import { cap, locale } from "./fmt";
import { BankBadge } from "./ui";
import { rich, t } from "./idioma";

// Ajustos → Bancs i comptes → afegir-ne un, i el país i la moneda. Va a part (diferit.tsx): es fa servir molt de tant en tant.

interface Connectat { comptes: string[]; omesos?: string[] }
const omesos = (r: Connectat) => (r.omesos?.length ? `. ${t("No s'afegeix, en una altra moneda: {noms}.", { noms: r.omesos.join(", ") })}` : "");

/** Assistent per afegir (o renovar) un banc: 1) vincular-lo a Enable Banking, 2) autoritzar-lo des de l'app. */
export function AfegirBanc({ renew, onClose, toast }: { renew?: string; onClose: (ok: boolean) => void; toast: (m: string) => void }) {
  const [step, setStep] = useState<1 | 2>(renew ? 2 : 1);
  // Si a Enable Banking hi falta alguna cosa, es diu abans de triar banc. En renovar no: ja hi va funcionar.
  const eb = useConnexio(!renew);
  const [igualment, setIgualment] = useState(false);
  const falta = !renew && !igualment && !!eb.c && eb.c.estat !== "ok" && eb.c.estat !== "error";
  const [list, setList] = useState<{ name: string; dies: number }[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [paste, setPaste] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (step === 2 && !list) api<{ name: string; dies: number }[]>("/banc/bancs").then((l) => setList(l.sort((a, b) => a.name.localeCompare(b.name))), (e) => setErr(e.message));
  }, [step]);

  const connect = async (name: string) => {
    setBusy(name); setErr(null);
    try {
      const r = await api<{ url: string }>("/banc/connectar", { body: { aspsp: name, renova: !!renew } });
      setAuthUrl(r.url);
      location.href = r.url; // el banc torna sol a l'app
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  };

  const finish = async () => {
    setErr(null);
    try {
      const r = await api<Connectat>("/banc/tornada-manual", { body: { url: paste } });
      toast(t("Connectat: {noms}", { noms: r.comptes.join(", ") }) + omesos(r));
      onClose(true);
    } catch (e) { setErr((e as Error).message); }
  };

  const importSession = async () => {
    setErr(null);
    try {
      const r = await api<Connectat>("/banc/importar", { body: { session_id: sessionId } });
      toast(t("Importat: {noms}", { noms: r.comptes.join(", ") }) + omesos(r));
      onClose(true);
    } catch (e) { setErr((e as Error).message); }
  };

  const shown = (list ?? []).filter((b) => !q.trim() || b.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <Sheet title={renew ? t("Renovar {nom}", { nom: renew }) : t("Afegir un banc")} onClose={() => onClose(false)}>
      {falta && <><QueFalta x={eb} />{eb.c!.estat !== "falta" && <button class="link small" onClick={() => setIgualment(true)}>{t("Continuar igualment")}</button>}</>}
      {!falta && !renew && (
        <ol class="steps">
          <li class={step === 1 ? "on" : "done"}>{t("Vincular")}</li>
          <li class={step === 2 ? "on" : ""}>{t("Connectar")}</li>
        </ol>
      )}

      {!falta && step === 1 && (
        <div class="wizard">
          <h3 class="wtitle">{t("1. Vincula el banc a Enable Banking")}</h3>
          <p>{t("Amb el pla gratuït, Enable Banking només deixa llegir els comptes que hagis vinculat tu al seu panell. Es fa una sola vegada per banc.")}</p>
          <ol class="howto">
            <li>{t("Obre el panell i entra a la teva aplicació.")}</li>
            <li>{rich("Prem <b>Link accounts</b> i tria el banc.")}</li>
            <li>{t("Autoritza'l a l'app del banc i torna aquí.")}</li>
          </ol>
          <a class="btn wide" href={EB_PANEL} target="_blank" rel="noopener">{t("Obrir el panell d'Enable Banking ↗")}</a>
          <button class="btn primary wide" onClick={() => setStep(2)}>{t("Ja l'he vinculat, continuar")}</button>
        </div>
      )}

      {!falta && step === 2 && (
        <div class="wizard">
          <h3 class="wtitle">{renew ? t("Torna a autoritzar el banc") : t("2. Tria el banc i autoritza'l")}</h3>
          <p class="muted small">{t("T'enviarem a la web del banc i després tornaràs aquí sol. Millor des de Safari que des de l'app instal·lada.")}</p>
          {!renew && <p class="muted small">{t("El banc et tornarà a demanar el mateix que en vincular-lo. És normal: abans has demostrat que el compte és teu, i ara deixes que aquesta app el llegeixi.")}</p>}
          {renew ? (
            <button class="btn primary wide" disabled={!!busy} onClick={() => connect(renew)}>{busy ? t("Obrint el banc…") : t("Autoritzar {nom}", { nom: renew })}</button>
          ) : (
            <>
              <input type="search" placeholder={t("Cerca el teu banc")} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
              {!list && !err && <div class="spinner" />}
              <ul class="bankpick">
                {shown.slice(0, q ? 50 : 12).map((b) => (
                  <li>
                    <button disabled={!!busy} onClick={() => connect(b.name)}>
                      <BankBadge name={b.name} size={32} />
                      <span>{b.name}</span>
                      <span class="muted small">{busy === b.name ? t("Obrint…") : "›"}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {list && !q && <p class="muted small">{t("Cerca per veure'n més ({n} disponibles).", { n: list.length })}</p>}
            </>
          )}

          <details>
            <summary>{t("El banc no m'ha tornat a l'app")}</summary>
            <p class="muted small">{t("Copia l'adreça de la pàgina on t'ha deixat el banc i enganxa-la aquí.")}</p>
            <div class="stack">
              {authUrl && <a href={authUrl} target="_blank" rel="noopener" class="small">{t("Tornar a obrir el banc")}</a>}
              <input placeholder="https://…?code=…" value={paste} onInput={(e) => setPaste(e.currentTarget.value)} />
              <button class="btn" disabled={!paste} onClick={finish}>{t("Completar connexió")}</button>
            </div>
          </details>
          <details>
            <summary>{t("Ja tinc un identificador de permís")}</summary>
            <div class="addrow">
              <input placeholder="session_id" value={sessionId} onInput={(e) => setSessionId(e.currentTarget.value)} />
              <button class="btn" disabled={!sessionId} onClick={importSession}>{t("Importar")}</button>
            </div>
          </details>
          {!renew && <button class="link small" onClick={() => setStep(1)}>{t("‹ Tornar al pas 1")}</button>}
        </div>
      )}
      {err && <p class="error">{err}</p>}
    </Sheet>
  );
}

// ---------- País i moneda ----------

export function PaisSec() {
  const { cat, reloadCatalog, toast, bump } = useApp();
  const cur = cat!.config ?? DEFAULT_CONFIG;
  const names = new Intl.DisplayNames([locale()], { type: "region" }), coins = new Intl.DisplayNames([locale()], { type: "currency" });
  const list = Object.keys(COUNTRIES).map((c) => ({ c, name: names.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale()));
  const save = async (x: Partial<typeof cur>) => {
    try { await api("/config", { method: "PUT", body: x }); toast(t("Desat")); } catch (e) { toast((e as Error).message); }
    await reloadCatalog(); bump();
  };
  return (
    <>
      <div class="ajlist ajpad">
        <label class="field"><span>{t("País dels bancs")}</span>
          <select class="tria" value={cur.pais} onChange={(e) => save({ pais: e.currentTarget.value })}>{list.map((x) => <option value={x.c}>{x.name}</option>)}</select>
        </label>
        <label class="field"><span>{t("Moneda")}</span>
          <select class="tria" key={cur.moneda} value={cur.moneda} onChange={(e) => save({ moneda: e.currentTarget.value })}>{CURRENCIES.map((m) => <option value={m}>{cap(coins.of(m) ?? m)} ({m})</option>)}</select>
        </label>
      </div>
      <p class="ajnote">{t("El país decideix quins bancs surten en afegir-ne un. La moneda només es pot canviar mentre no hi hagi moviments, perquè els imports no es converteixen.")}</p>
    </>
  );
}

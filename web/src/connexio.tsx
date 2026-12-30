import { useEffect, useState } from "preact/hooks";
import { api } from "./api";
import { rich, t } from "./idioma";

// Com està la connexió amb Enable Banking i què falta fer, pas a pas. La fan servir l'assistent del primer cop i
// «Afegir un banc». Només pregunta per l'aplicació: no parla amb cap banc ni gasta quota.

export const EB_PANEL = "https://enablebanking.com/cp/applications";
export interface Connexio { estat: "ok" | "falta" | "clau" | "proves" | "adreca" | "inactiva" | "error"; adreca: string; falten?: string[]; detall?: string }

export function useConnexio(on = true) {
  const [c, setC] = useState<Connexio | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true); setErr(null);
    try { setC(await api<Connexio>("/banc/comprova")); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  useEffect(() => { if (on) load(); }, [on]);
  return { c, err, busy, load };
}

/** Un text per copiar sencer, amb el seu botó. */
function Copia({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1800); } catch { /* es pot seleccionar a mà */ } };
  return (
    <div class="copia">
      <code>{text}</code>
      <button type="button" class="btn soft" onClick={copy}>{done ? t("Copiada") : t("Copiar")}</button>
    </div>
  );
}

const Panell = () => <a class="btn wide" href={EB_PANEL} target="_blank" rel="noopener">{t("Obrir Enable Banking ↗")}</a>;

/** El que falta per poder connectar bancs. No surt res si tot és a punt. */
export function QueFalta({ x }: { x: ReturnType<typeof useConnexio> }) {
  const { c, err, busy, load } = x;
  if (!c) return err ? <><p class="error">{err}</p><button class="btn wide" disabled={busy} onClick={load}>{t("Tornar-ho a provar")}</button></> : <div class="spinner" />;
  if (c.estat === "ok") return null;
  const falta = c.falten ?? [];
  return (
    <div class="wizard">
      {c.estat === "falta" && (
        <>
          <p>{t("L'app llegeix els bancs amb Enable Banking, un servei autoritzat a Europa. Cadascú fa servir el seu compte.")}</p>
          <p class="muted small">{t("El pla gratuït és només per a ús personal, no comercial, i només llegeix els comptes teus que hi vinculis.")}</p>
          <ol class="howto">
            <li>{rich("Obre Enable Banking, entra amb el teu correu i crea una aplicació de <b>Production</b>. Deixa que el navegador generi la clau: es baixarà un fitxer <b>.pem</b>.")}</li>
            <li>{rich("A <b>Redirect URLs</b> posa-hi aquesta adreça:")}<Copia text={c.adreca} /></li>
            <li>{rich("Escriu també una descripció i el teu correu. A <b>Privacy URL</b> i <b>Terms URL</b> posa-hi l'adreça d'aquesta app.")}</li>
            <li>{rich("Prem <b>Activate by linking accounts</b> i vincula-hi els teus comptes.")}</li>
            <li>{rich("A Cloudflare, obre el Worker, ves a <b>Settings → Variables and Secrets</b> i afegeix-hi:")}<ul>
                {falta.includes("EB_APP_ID") && <li>{rich("<code>EB_APP_ID</code>: l'identificador de l'aplicació (és el nom del fitxer .pem).")}</li>}
                {falta.includes("EB_PRIVATE_KEY") && <li>{rich("<code>EB_PRIVATE_KEY</code>: tot el contingut del fitxer .pem.")}</li>}
              </ul></li>
          </ol>
        </>
      )}
      {c.estat === "clau" && <p>{rich("Enable Banking no accepta la clau. Mira a Cloudflare que <code>EB_APP_ID</code> i <code>EB_PRIVATE_KEY</code> siguin de la mateixa aplicació i que el contingut del fitxer .pem hi sigui sencer.")}</p>}
      {c.estat === "proves" && <p>{rich("Aquesta aplicació és de proves (<b>Sandbox</b>) i no llegeix bancs de debò. A Enable Banking crea'n una de <b>Production</b> i canvia els dos secrets a Cloudflare.")}</p>}
      {c.estat === "adreca" && <><p>{rich("Falta dir a Enable Banking on ha de tornar el banc. Edita la teva aplicació i afegeix aquesta adreça a <b>Redirect URLs</b>:")}</p><Copia text={c.adreca} /></>}
      {c.estat === "inactiva" && <p>{rich("L'aplicació encara no està activada. A Enable Banking, obre-la, prem <b>Activate by linking accounts</b> i vincula-hi els teus comptes.")}</p>}
      {c.estat === "error" && <p>{t("Ara mateix Enable Banking no respon. Torna-ho a provar d'aquí a una estona.")}</p>}
      {c.estat !== "error" && <Panell />}
      <button class="btn primary wide" disabled={busy} onClick={load}>{busy ? t("Comprovant…") : t("Tornar a comprovar")}</button>
    </div>
  );
}

import { useEffect, useRef, useState } from "preact/hooks";
import { api, entrar, type Account, type Category, type Device } from "./api";
import { groupNames, groupsOf } from "./groups";
import { diferit } from "./diferit";
import { useApp } from "./ctx";
import { TYPE_LABEL, dayLabel, locale } from "./fmt";
import { Sheet } from "./fitxa";
import { accKind, BankBadge, logoFor } from "./ui";
import { GroupIcon, iconOf } from "./groupicon";
import { Importar } from "./importar";
import { STATUS, useSync } from "./sync";
import { LANG_NAME, lang, lower, msg, t, tn } from "./idioma";
import { tagOf } from "../../src/shared/idiomes";
import { TriaIdioma } from "./triaidioma";
import { REPO, hiHaNova, versioAqui } from "./novetats";

const AfegirBanc = diferit(() => import("./banc").then((m) => m.AfegirBanc));
const PaisSec = diferit(() => import("./banc").then((m) => m.PaisSec));

// ---------- Ajustos ----------
// Un índex curt (com els Ajustos de l'iPhone) amb l'estat de la sincronització a dalt.
// Cada apartat s'obre a part, per sobre, a /ajustos/<apartat>, i es tanca lliscant cap a la dreta.

function when(s: string | null): string {
  if (!s) return t("mai");
  const d = new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z"));
  return d.toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const SECTIONS = {
  bancs: msg("Bancs i comptes"),
  pais: msg("País i moneda"),
  importar: msg("Importar extracte"),
  idioma: msg("Idioma"),
  categories: msg("Categories"),
  noms: msg("El teu nom als bancs"),
  persones: msg("Persones"),
  regles: msg("Regles"),
  registre: msg("Registre de sincronitzacions"),
  copia: msg("Còpia de seguretat"),
  historic: msg("Històric de l'Excel"),
  dispositius: msg("Dispositius"),
} as const;
export type Section = keyof typeof SECTIONS;
export const isSection = (s: string): s is Section => s in SECTIONS;

const I = {
  bancs: "M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18",
  idioma: "M4 5h9M8.5 3v2M11 5c-1 4-4 7-7 8M6 8c1 2 3 4 5.5 5M12 21l4.5-10L21 21M13.7 17.5h5.6",
  pais: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  importar: "M12 16V5M7 10l5-5 5 5M5 20h14",
  categories: "M3 12V4h8l10 10-8 8zM7.5 8.5h.01",
  noms: "M3 5h18v14H3zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.5 16a3.5 3.5 0 0 1 7 0M15 9h3M15 13h3",
  persones: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.5a4 4 0 0 1 0 7M22 21v-1a6 6 0 0 0-4-5.6",
  regles: "M4 7h10M4 17h6M18 4v6M15 7h6M14 17h7",
  exportar: "M12 4v11M7 10l5 5 5-5M5 20h14",
  registre: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  copia: "M12 3l8 3v6c0 4.5-3.4 7.8-8 9-4.6-1.2-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5",
  historic: "M3 5h18v4H3zM5 9v10h14V9M10 13h4",
  dispositius: "M4 6h12v8H4zM2 17h16M19 9h3v10h-3z",
  versio: "M20 12a8 8 0 1 1-2.3-5.7M20 3v5h-5",
  codi: "M8 7l-5 5 5 5M16 7l5 5-5 5",
};
const TILE: Partial<Record<keyof typeof I, string>> = {
  bancs: "#2F6FC6", pais: "#3E7FA8", idioma: "#5A64B8", importar: "#1E8A7C", categories: "#C55A22", noms: "#6D4ED6", persones: "#B83B6B", regles: "#5B6B7F",
  dispositius: "#3A4352", versio: "#2E7D4F", codi: "#5B6B7F", exportar: "#3E8E5E", registre: "#8A6A3F", copia: "#2E7D4F", historic: "#6A7380",
};

function Ico({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
}
const Chev = () => <svg class="ajchev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>;
const Plus = () => <svg class="ajplus" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

function Row({ k, label, value, onClick, href, fora }: { k: keyof typeof I; label: string; value?: string; onClick?: () => void; href?: string; /** Obre una altra web en comptes de baixar un fitxer. */ fora?: boolean }) {
  const inner = (
    <>
      <span class={`ajtile${TILE[k] ? "" : " gray"}`} style={TILE[k] ? { background: TILE[k] } : undefined}><Ico d={I[k]} /></span>
      <span class="ajlabel">{label}</span>
      {value && <span class="ajval">{value}</span>}
      <Chev />
    </>
  );
  if (fora) return <a class="ajrow" href={href} target="_blank" rel="noopener">{inner}</a>;
  return href ? <a class="ajrow" href={href} download>{inner}</a> : <button class="ajrow" onClick={onClick}>{inner}</button>;
}

const ownerList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const aliasList = ownerList;


const expiredOf = (a: Account) => a.session_status !== "activa" || (a.valid_until ? new Date(a.valid_until) < new Date() : false);
const soonOf = (a: Account) => !!a.valid_until && new Date(a.valid_until).getTime() - Date.now() < 14 * 86400e3;

export function Ajustos() {
  const { cat, go, toast } = useApp();
  const [versio, setVersio] = useState<string | null>(null);
  const [nova, setNova] = useState(false);
  useEffect(() => { versioAqui().then(setVersio); }, []);
  const miraNova = async () => {
    const r = await hiHaNova();
    setNova(!!r);
    if (!r) toast(r === null ? t("Ara no es pot mirar si hi ha una versió nova") : t("Tens l'última versió"));
  };
  const qs = new URLSearchParams(location.search);
  const [notice, setNotice] = useState<string | null>(
    qs.get("banc") === "ok" ? t("Banc connectat correctament: {comptes}. Prem «Sincronitzar» per baixar els moviments.", { comptes: qs.get("comptes") || "" }) + (qs.get("omesos") ? ` ${t("No s'afegeix, en una altra moneda: {noms}.", { noms: qs.get("omesos")! })}` : "") : qs.get("banc") === "error" ? t("No s'ha pogut connectar: {error}", { error: qs.get("msg") || "" }) : null,
  );
  const [nRules, setNRules] = useState<number | null>(null);
  useEffect(() => { api<unknown[]>("/regles").then((r) => setNRules(r.length), () => {}); }, []);
  const [nDevices, setNDevices] = useState<number | null>(null);
  useEffect(() => { api<{ items: Device[] }>("/dispositius").then((r) => setNDevices(r.items.length), () => {}); }, []);
  const [copia, setCopia] = useState<Copia | null>(null);
  useEffect(() => { api<Copia>("/copia").then(setCopia, () => {}); }, []);
  const { sync, syncing, err } = useSync();
  const banks = cat!.accounts.filter((a) => a.kind === "banc" && a.active);
  const accounts = cat!.accounts.filter((a) => a.active);
  const bad = banks.filter((a) => expiredOf(a) || (a.last_sync_status && a.last_sync_status !== "ok"));
  const soon = banks.filter((a) => !expiredOf(a) && soonOf(a));
  const last = banks.map((a) => a.last_sync_at).filter(Boolean).sort().pop() ?? null;
  const owners = ownerList(cat!.owner_names);
  const nGroups = groupsOf(cat!.categories, "despesa").length;
  const people = cat!.people.map((p) => p.name);
  const open = (s: Section) => go(`/ajustos/${s}`);

  return (
    <>
      <header class="head"><h1 class="ajtitle">{t("Ajustos")}</h1></header>
      {notice && <div class="alert" onClick={() => setNotice(null)}>{notice}</div>}
      <section class="ajstatus">
        <span class={`ajdot ${bad.length ? "bad" : soon.length ? "warn" : ""}`} aria-hidden="true" />
        <span class="ajstatus-t">
          <b>{banks.length === 0 ? t("Cap banc connectat") : bad.length ? t("{noms}: cal revisar-ho", { noms: bad.map((a) => a.name).join(", ") }) : soon.length ? t("Renova {noms} aviat", { noms: soon.map((a) => a.name).join(", ") }) : t("Tot al dia")}</b>
          <span class="muted small">{last ? t("Sincronitzat {data}", { data: when(last) }) : t("Encara no s'ha sincronitzat")}</span>
        </span>
        <button class="btn primary ajsync" disabled={syncing || banks.length === 0} onClick={sync}>{syncing ? t("Sincronitzant…") : t("Sincronitzar")}</button>
      </section>
      {err && <p class="error ajerr">{err}</p>}

      <h3 class="ajsec">{t("Comptes")}</h3>
      <div class="ajlist">
        <Row k="bancs" label={t("Bancs i comptes")} value={String(accounts.length)} onClick={() => open("bancs")} />
        <Row k="importar" label={t("Importar extracte")} onClick={() => open("importar")} />
      </div>

      <h3 class="ajsec">{t("Classificació")}</h3>
      <div class="ajlist">
        <Row k="categories" label={t("Categories")} value={tn(nGroups, "{n} grup", "{n} grups")} onClick={() => open("categories")} />
        <Row k="noms" label={t("El teu nom als bancs")} value={owners.length ? tn(owners.length, "{n} nom", "{n} noms") : t("cap")} onClick={() => open("noms")} />
        <Row k="persones" label={t("Persones")} value={people.length > 2 ? `${people.slice(0, 2).join(", ")}…` : people.join(", ")} onClick={() => open("persones")} />
        <Row k="regles" label={t("Regles")} value={nRules === null ? "" : String(nRules)} onClick={() => open("regles")} />
      </div>

      <h3 class="ajsec">{t("Dades")}</h3>
      <div class="ajlist">
        <Row k="exportar" label={t("Exportar a CSV")} href={`/api/export.csv?idioma=${lang}`} />
        <Row k="registre" label={t("Registre de sincronitzacions")} onClick={() => open("registre")} />
        <Row k="copia" label={t("Còpia de seguretat")} value={copia ? copiaValue(copia) : ""} onClick={() => open("copia")} />
        {cat?.tall && <Row k="historic" label={t("Històric de l'Excel")} value={t("fins al {data}", { data: dayLabel(cat.tall) })} onClick={() => open("historic")} />}
      </div>

      <h3 class="ajsec">{t("Seguretat")}</h3>
      <div class="ajlist">
        <Row k="dispositius" label={t("Dispositius")} value={nDevices === null ? "" : String(nDevices)} onClick={() => open("dispositius")} />
      </div>

      <h3 class="ajsec">{t("General")}</h3>
      <div class="ajlist">
        <Row k="idioma" label={t("Idioma")} value={LANG_NAME[lang]} onClick={() => open("idioma")} />
        <Row k="pais" label={t("País i moneda")} value={`${cat!.config?.pais ?? "ES"} · ${cat!.config?.moneda ?? "EUR"}`} onClick={() => open("pais")} />
        <Row k="versio" label={t("Versió")} value={versio ? dayLabel(versio.slice(0, 10)) : ""} onClick={miraNova} />
        <Row k="codi" label={t("Codi font")} href={`https://github.com/${REPO}`} fora />
      </div>
      {nova && <p class="ajnote">{t("Hi ha una versió nova: a GitHub, obre la teva còpia i prem «Sync fork»")}.</p>}
      <p class="muted small center-text ajfoot">Despeses</p>
    </>
  );
}

/** Un apartat d'Ajustos, obert per sobre de l'índex. */
export function AjustosSec({ sec }: { sec: Section }) {
  return (
    <div class="ajsub">
      <header class="head"><h1 class="ajtitle">{t(SECTIONS[sec])}</h1></header>
      {sec === "bancs" && <Bancs />}
      {sec === "importar" && <ImportarSec />}
      {sec === "idioma" && <div class="ajlist ajpad"><div class="field"><TriaIdioma /></div></div>}
      {sec === "pais" && <PaisSec />}
      {sec === "categories" && <Categories />}
      {sec === "noms" && <Noms />}
      {sec === "persones" && <Persones />}
      {sec === "regles" && <Regles />}
      {sec === "registre" && <Registre />}
      {sec === "copia" && <CopiaSec />}
      {sec === "historic" && <Historic />}
      {sec === "dispositius" && <Dispositius />}
    </div>
  );
}

/** Hora d'aquí d'una hora en punt UTC (les de wrangler.toml). */
const hourOf = (h: number) => new Date(new Date().setUTCHours(h, 0, 0, 0)).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });

// ---------- Bancs i comptes ----------

function Bancs() {
  const { cat, reloadCatalog, bump, toast } = useApp();
  const banks = cat!.accounts.filter((a) => a.kind === "banc");
  const manual = cat!.accounts.filter((a) => a.kind === "manual" && a.active);
  const { sync, syncing, err } = useSync();
  const [adding, setAdding] = useState<null | { renew?: string }>(() => (new URLSearchParams(location.search).has("afegir") ? {} : null));
  const [newManual, setNewManual] = useState<string | null>(null);
  const refresh = async () => { await reloadCatalog(); bump(); };
  const rename = async (a: Account) => {
    const n = prompt(t("Nou nom del compte"), a.name);
    if (n && n.trim() && n !== a.name) { await api(`/comptes/${a.id}`, { method: "PUT", body: { name: n } }); await refresh(); }
  };
  const addManual = async () => {
    if (!newManual?.trim()) { setNewManual(null); return; }
    await api("/comptes", { body: { name: newManual } });
    setNewManual(null);
    await reloadCatalog();
    toast(t("Compte afegit"));
  };
  return (
    <>
      <div class="ajlist">
        {banks.map((a) => {
          const expired = expiredOf(a);
          const st = a.last_sync_status && a.last_sync_status !== "ok" ? ` · ${t(STATUS[a.last_sync_status] ?? a.last_sync_status)}` : "";
          return (
            <div class="ajacc">
              <button class="ajacc-main" onClick={() => rename(a)} aria-label={t("{nom}: canviar el nom", { nom: a.name })}>
                <BankBadge name={`${a.aspsp ?? ""} ${a.name}`} size={38} logo={logoFor(cat?.logos, a.aspsp, a.name)} />
                <span class="ajacc-t">
                  <b>{a.name}</b>
                  <span class={`small ${expired ? "error" : "muted"}`}>
                    {expired ? t("Permís caducat") : t("{data} · fins al {final}", { data: when(a.last_sync_at), final: a.valid_until ? dayLabel(a.valid_until.slice(0, 10)) : "?" })}{st}
                    {a.sync_cursor && " · " + t("baixant historial ({data})", { data: dayLabel(a.sync_cursor) })}
                  </span>
                </span>
              </button>
              {(expired || soonOf(a)) && a.aspsp
                ? <button class="ajrenew" onClick={() => setAdding({ renew: a.aspsp! })}>{t("Renovar")}</button>
                : <span class="ajdot" role="img" aria-label={t("Connectat")} />}
            </div>
          );
        })}
        {manual.map((a) => (
          <div class="ajacc">
            <button class="ajacc-main" onClick={() => rename(a)} aria-label={t("{nom}: canviar el nom", { nom: a.name })}>
              <BankBadge name={a.name} kind={accKind(a)} size={38} logo={logoFor(cat?.logos, a.name)} />
              <span class="ajacc-t"><b>{a.name}</b><span class="muted small">{accKind(a) === "meal_card" && cat!.config?.drecera !== false ? t("Per la drecera d'Apple Pay") : t("Moviments entrats a mà")}</span></span>
            </button>
            <span class="ajtag">{t("a mà")}</span>
          </div>
        ))}
        {newManual !== null && (
          <div class="ajinline">
            <input autoFocus placeholder={t("Nom del compte, p. ex. Targeta viatge")} value={newManual} onInput={(e) => setNewManual(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === "Enter") addManual(); if (e.key === "Escape") setNewManual(null); }} />
            <button class="btn primary" onClick={addManual}>{t("Afegir")}</button>
          </div>
        )}
        <div class="ajactions">
          <button class="btn primary" disabled={syncing || banks.length === 0} onClick={sync}>{syncing ? t("Sincronitzant…") : t("Sincronitzar")}</button>
          <button class="btn soft" onClick={() => setAdding({})}><Plus />{t("Banc")}</button>
          <button class="btn soft" onClick={() => setNewManual("")}><Plus />{t("A mà")}</button>
        </div>
      </div>
      {err && <p class="error ajerr">{err}</p>}
      <p class="ajnote">{t("Se sincronitza sol a les {mati} i a les {vespre}. Obrir l'app no consulta el banc. Toca un compte per canviar-li el nom.", { mati: hourOf(6), vespre: hourOf(18) })}</p>
      {adding && <AfegirBanc renew={adding.renew} onClose={async (ok) => { setAdding(null); if (location.search) history.replaceState(null, "", location.pathname); if (ok) await refresh(); }} toast={toast} />}
    </>
  );
}

function ImportarSec() {
  const { reloadCatalog, bump } = useApp();
  return <Importar bare onDone={async () => { await reloadCatalog(); bump(); }} />;
}

// ---------- El teu nom als bancs ----------

function Pills({ items, onRemove, onAdd, addLabel, placeholder, upper }: {
  items: string[]; onRemove: (x: string) => void; onAdd: (x: string) => void; addLabel: string; placeholder: string; upper?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const busy = useRef(false);
  const save = () => {
    if (busy.current || draft === null) return;
    busy.current = true;
    setTimeout(() => (busy.current = false), 300);
    const v = draft.trim();
    if (v && !items.some((x) => x.toLowerCase() === v.toLowerCase())) onAdd(upper ? v.toUpperCase() : v);
    setDraft(null);
  };
  return (
    <div class="pills">
      {items.map((x) => (
        <span class="pill">{x}<button aria-label={t("Treure {x}", { x })} onClick={() => onRemove(x)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></span>
      ))}
      {draft === null
        ? <button class="pill-add" onClick={() => setDraft("")}><Plus />{addLabel}</button>
        : (
          <span class="pill-new">
            <input autoFocus class={upper ? "upper" : ""} placeholder={placeholder} value={draft} onInput={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setDraft(null); }} onBlur={save} />
          </span>
        )}
    </div>
  );
}

function Noms() {
  const { cat, reloadCatalog, toast, bump } = useApp();
  const names = ownerList(cat!.owner_names);
  const save = async (list: string[]) => {
    const r = await api<{ reprocessats: number }>("/titular", { method: "PUT", body: { owner_names: list.join(", ") } });
    await reloadCatalog(); bump();
    toast(r.reprocessats ? tn(r.reprocessats, "Desat · {n} moviment per revisar reclassificat", "Desat · {n} moviments per revisar reclassificats") : t("Desat"));
  };
  return (
    <>
      <div class="ajlist ajpad">
        <Pills items={names} upper addLabel={t("Nom")} placeholder={t("Com surt al banc")} onRemove={(x) => save(names.filter((n) => n !== x))} onAdd={(x) => save([...names, x])} />
      </div>
      <p class="ajnote">{t("Els bancs posen el teu nom a les transferències. Així no el prenem per un comerç. Afegeix-ne un altre si un banc l'escriu diferent.")}</p>
    </>
  );
}

// ---------- Categories ----------

function Categories() {
  const { cat, reloadCatalog, toast } = useApp();
  const [block, setBlock] = useState<Category["block"]>("despesa");
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<number | null>(null);
  const [newIn, setNewIn] = useState<string | null>(null);
  const [name, setName] = useState("");
  const groups = groupsOf(cat!.categories, block, true);
  const add = async (grp: string | null) => {
    if (!name.trim()) { setNewIn(null); return; }
    await api("/categories", { body: { name, block, grp } });
    setName(""); setNewIn(null);
    await reloadCatalog();
    toast(t("Categoria afegida"));
  };
  const newRow = (grp: string | null, key: string) => newIn === key && (
    <div class="ajinline">
      <input autoFocus placeholder={grp ? t("Nova categoria a {grup}", { grup: grp }) : block === "despesa" ? t("Nova categoria (va sola, sense grup)") : t("Nova categoria")} value={name}
        onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") add(grp); if (e.key === "Escape") setNewIn(null); }} />
      <button class="btn primary" onClick={() => add(grp)}>{t("Afegir")}</button>
    </div>
  );
  return (
    <>
      <div class="seg2 wide three" role="group" aria-label={t("Tipus")}>
        {(["despesa", "ingres", "inversio"] as const).map((b) => (
          <button class={block === b ? "on" : ""} aria-pressed={block === b} onClick={() => { setBlock(b); setOpen(null); setEdit(null); setNewIn(null); }}>{b === "despesa" ? t("Despeses") : b === "ingres" ? t("Ingressos") : t("Inversió")}</button>
        ))}
      </div>
      <div class="ajlist">
        {groups.map((g) => {
          const solo = g.cats.length === 1 && g.cats[0].name === g.name;
          const isOpen = open === g.name;
          const live = g.cats.filter((c) => !c.archived);
          return (
            <div class="ajgrp">
              <button class="ajgrp-h" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : g.name); setEdit(solo && !isOpen ? g.cats[0].id : null); setNewIn(null); }}>
                <GroupIcon icon={g.icon} size={36} />
                <span class="ajgrp-t">
                  <b>{g.name}</b>
                  <span class="muted small">{solo ? (g.cats[0].description || (g.cats[0].tag_label ? t("Per {etiqueta}", { etiqueta: lower(g.cats[0].tag_label) }) : block === "despesa" ? t("Sense subcategories") : "")) : live.map((c) => c.name).join(" · ")}</span>
                </span>
                <svg class={`ajchev down${isOpen ? " up" : ""}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {isOpen && (
                <div class="ajsubs">
                  {solo
                    ? <CatEditor c={g.cats[0]} onDone={() => setOpen(null)} />
                    : g.cats.map((c) => (
                      <div class={`ajcat${c.archived ? " archived" : ""}`}>
                        <button class="ajcat-h" aria-expanded={edit === c.id} onClick={() => setEdit(edit === c.id ? null : c.id)}>
                          <span class="ajcat-t">
                            <span class="ajcat-n"><b>{c.name}</b>{c.tag_label && <span class="ajchip">{t("per {etiqueta}", { etiqueta: lower(c.tag_label) })}</span>}{c.archived ? <span class="ajchip grey">{t("arxivada")}</span> : null}</span>
                            {c.description && <span class="muted small">{c.description}</span>}
                          </span>
                          <Chev />
                        </button>
                        {edit === c.id && <CatEditor c={c} onDone={() => setEdit(null)} />}
                      </div>
                    ))}
                  {!solo && (newIn === g.name ? newRow(g.name, g.name) : <button class="link ajaddsub" onClick={() => { setNewIn(g.name); setName(""); }}><Plus />{t("Subcategoria")}</button>)}
                </div>
              )}
            </div>
          );
        })}
        {newIn === "__" ? newRow(null, "__") : <button class="ajadd" onClick={() => { setNewIn("__"); setName(""); setOpen(null); }}><Plus />{block === "despesa" ? t("Nova categoria o grup") : t("Nova categoria")}</button>}
      </div>
      {block === "despesa" && <p class="ajnote">{t("Per crear un grup nou, crea una categoria i, en editar-la, tria «Un grup nou…».")}</p>}
    </>
  );
}

// Si ja en té una de les dues, surt amb el nom que té desat, encara que l'app estigui en un altre idioma.
const tagKinds = (now: string) => ["", t("Subscripció"), t("Destinació")].map((x) => (x && tagOf(x) === tagOf(now) ? now : x));

/** Editar una categoria: nom, descripció opcional, si demana etiqueta, i arxivar-la. */
function CatEditor({ c, onDone }: { c: Category; onDone: () => void }) {
  const { reloadCatalog, toast } = useApp();
  const [name, setName] = useState(c.name);
  const [desc, setDesc] = useState(c.description ?? "");
  const [kind, setKind] = useState(tagKinds(c.tag_label ?? "").includes(c.tag_label ?? "") ? c.tag_label ?? "" : "altra");
  const [custom, setCustom] = useState(tagKinds(c.tag_label ?? "").includes(c.tag_label ?? "") ? "" : c.tag_label ?? "");
  const { cat } = useApp();
  const groups = groupNames(cat!.categories, c.block);
  const [grp, setGrp] = useState(c.grp ?? "");
  const [newGrp, setNewGrp] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api(`/categories/${c.id}`, { method: "PUT", body: { name, description: desc, tag_label: kind === "altra" ? custom : kind, grp: grp === "+" ? newGrp : grp } });
      await reloadCatalog();
      toast(t("Categoria desada"));
      onDone();
    } catch (e) { toast((e as Error).message); setBusy(false); }
  };
  const toggle = async () => {
    await api(`/categories/${c.id}`, { method: "PUT", body: { archived: !c.archived } });
    await reloadCatalog();
    onDone();
  };
  return (
    <div class="cateditor">
      <label class="field"><span>{t("Nom")}</span><input value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <label class="field">
        <span>{t("Grup")}</span>
        <select value={grp} onChange={(e) => setGrp(e.currentTarget.value)}>
          <option value="">{t("Cap (va sola)")}</option>
          {groups.map((g) => <option value={g}>{g}</option>)}
          <option value="+">{t("Un grup nou…")}</option>
        </select>
        {grp === "+" && <input class="mt" placeholder={t("Nom del grup, p. ex. «Casa»")} value={newGrp} onInput={(e) => setNewGrp(e.currentTarget.value)} />}
      </label>
      <label class="field">
        <span>{t("Descripció (opcional)")}</span>
        <textarea rows={2} placeholder={t("Què hi entra, p. ex. «Benzina, ITV, neteja…»")} value={desc} onInput={(e) => setDesc(e.currentTarget.value)} />
      </label>
      {c.block === "despesa" && (
        <div class="field">
          <span>{t("Etiqueta per desglossar")}</span>
          <div class="seg">
            {[...tagKinds(c.tag_label ?? "").map((k) => [k, k || t("Cap")]), ["altra", t("Una altra")]].map(([k, l]) => (
              <button type="button" class={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>
            ))}
          </div>
          {kind === "altra" && <input class="mt" placeholder={t("Nom de l'etiqueta, p. ex. «Botiga»")} value={custom} onInput={(e) => setCustom(e.currentTarget.value)} />}
        </div>
      )}
      <div class="row2">
        <button class="btn" onClick={toggle}>{c.archived ? t("Recuperar") : t("Arxivar")}</button>
        <button class="btn primary" disabled={busy} onClick={save}>{t("Desar")}</button>
      </div>
    </div>
  );
}

// ---------- Persones ----------

const AVATAR = [["#E9E1F7", "#5B3FA8"], ["#DDEBF8", "#1F5C99"], ["#FBE7DA", "#A4501F"], ["#E2EFE9", "#1A5E4E"], ["#F7E1EA", "#9B2D5A"]];

function Persones() {
  const { cat, reloadCatalog, toast } = useApp();
  const [adding, setAdding] = useState<string | null>(null);
  const add = async () => {
    if (!adding?.trim()) { setAdding(null); return; }
    await api("/people", { body: { name: adding } });
    setAdding(null);
    await reloadCatalog();
  };
  const setAliases = async (id: number, list: string[]) => {
    await api(`/people/${id}`, { method: "PUT", body: { aliases: list.join(", ") } });
    await reloadCatalog();
    toast(t("Desat"));
  };
  const pin = async (id: number, on: boolean) => {
    await api(`/people/${id}`, { method: "PUT", body: { pinned: on } });
    await reloadCatalog();
  };
  return (
    <>
      <div class="ajlist">
        {cat!.people.map((p, i) => {
          const [bg, fg] = AVATAR[i % AVATAR.length];
          const al = aliasList(p.aliases || "");
          return (
            <div class="ajperson">
              <span class="ajavatar" style={{ background: bg, color: fg }} aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span>
              <span class="ajperson-t">
                <b>{p.name}</b>
                <Pills items={al} upper addLabel={(cat!.config?.pais ?? "ES") === "ES" ? "Bizum" : t("Nom")} placeholder={t("Com surt al banc")} onRemove={(x) => setAliases(p.id, al.filter((a) => a !== x))} onAdd={(x) => setAliases(p.id, [...al, x])} />
              </span>
              <button class={`ajpin${p.pinned ? " on" : ""}`} aria-pressed={!!p.pinned} aria-label={p.pinned ? t("Treure {nom} de Revisar", { nom: p.name }) : t("Fixar {nom} a Revisar", { nom: p.name })} onClick={() => pin(p.id, !p.pinned)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5M8 3h8l-1 6 3 3v2H6v-2l3-3z" /></svg>
              </button>
            </div>
          );
        })}
        {adding !== null
          ? <div class="ajinline"><input autoFocus placeholder={t("Nom")} value={adding} onInput={(e) => setAdding(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); if (e.key === "Escape") setAdding(null); }} /><button class="btn primary" onClick={add}>{t("Afegir")}</button></div>
          : <button class="ajadd" onClick={() => setAdding("")}><Plus />{t("Persona")}</button>}
      </div>
      <p class="ajnote">{t("Les fixades surten a les targetes de Revisar. Els noms amb què surten al banc serveixen per reconèixer qui et torna diners.")}</p>
    </>
  );
}

// ---------- Regles ----------

function Regles() {
  const { cat } = useApp();
  const [rules, setRules] = useState<any[] | null>(null);
  const [form, setForm] = useState(false);
  const [pattern, setPattern] = useState("");
  const [type, setType] = useState("despesa");
  const [category, setCategory] = useState<string>("");
  const load = () => api<any[]>("/regles").then(setRules);
  useEffect(() => { load(); }, []);
  const add = async () => {
    if (!pattern.trim()) return;
    await api("/regles", { body: { pattern, type, category_id: category ? Number(category) : null } });
    setPattern(""); setCategory(""); setForm(false);
    load();
  };
  const del = async (id: number) => { await api(`/regles/${id}`, { method: "DELETE" }); load(); };
  const block = type === "despesa" ? "despesa" : type === "ingres" ? "ingres" : type === "inversio" ? "inversio" : null;
  const catOf = (id: number | null) => cat!.categories.find((c) => c.id === id);
  return (
    <>
      <div class="ajlist">
        {rules?.map((r) => {
          const c = catOf(r.category_id);
          return (
            <div class="ajrule">
              <code>{r.pattern}</code>
              <svg class="ajarrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              {c ? <GroupIcon icon={iconOf(c)} size={26} /> : null}
              <span class="ajrule-t">{r.category || t(TYPE_LABEL[r.type])}{r.person ? ` · ${r.person}` : ""}</span>
              <button class="ajdel" aria-label={t("Esborrar la regla {nom}", { nom: r.pattern })} onClick={() => del(r.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
            </div>
          );
        })}
        {rules?.length === 0 && <p class="ajempty">{t("Encara no n'hi ha. També es creen des d'un moviment amb «Fes-ho sempre així».")}</p>}
        {form ? (
          <div class="ajform" data-ocupat={!!category || type !== "despesa" || undefined}>
            <input autoFocus placeholder={t("Text que ha de contenir (p. ex. ryanair)")} value={pattern} onInput={(e) => setPattern(e.currentTarget.value)} />
            <div class="row2">
              <select value={type} onChange={(e) => { setType(e.currentTarget.value); setCategory(""); }}>
                {["despesa", "ingres", "transferencia", "inversio"].map((k) => <option value={k}>{t(TYPE_LABEL[k])}</option>)}
              </select>
              {block && (
                <select class={category ? "" : "empty"} value={category} onChange={(e) => setCategory(e.currentTarget.value)}>
                  <option value="">{t("Tria una categoria")}</option>
                  {cat!.categories.filter((c) => c.block === block && !c.archived).map((c) => <option value={c.id}>{c.name}</option>)}
                </select>
              )}
            </div>
            <div class="row2">
              <button class="btn" onClick={() => setForm(false)}>{t("Cancel·lar")}</button>
              <button class="btn primary" disabled={!pattern.trim()} onClick={add}>{t("Afegir regla")}</button>
            </div>
          </div>
        ) : <button class="ajadd" onClick={() => setForm(true)}><Plus />{t("Regla")}</button>}
      </div>
      <p class="ajnote">{t("Si el comerç o el concepte conté el text, el moviment es classifica sol i es dona per revisat.")}</p>
    </>
  );
}

// ---------- Registre i històric ----------

function Registre() {
  const [log, setLog] = useState<any[] | null>(null);
  useEffect(() => { api<any[]>("/banc/registre").then(setLog); }, []);
  if (!log) return <div class="spinner" />;
  return (
    <div class="ajlist">
      {log.map((l) => (
        <div class="ajlog">
          <span class={`ajdot ${l.status === "ok" ? "" : "bad"}`} aria-hidden="true" />
          <span class="ajlog-t">
            <b>{l.account ?? "—"} · {tn(l.new_tx, "{n} nou", "{n} nous")}</b>
            <span class="muted small">{when(l.at)} · {l.trigger === "cron" ? t("automàtica") : t("manual")} · {t(STATUS[l.status] ?? l.status)}{l.detail ? ` · ${l.detail}` : ""}</span>
          </span>
        </div>
      ))}
      {log.length === 0 && <p class="ajempty">{t("Encara no hi ha cap sincronització.")}</p>}
    </div>
  );
}

interface Copia { repo: string | null; configured: boolean; falla: boolean; last: { ok: boolean; at: string; error?: string; ok_at?: string } | null }
const copiaValue = (c: Copia) => (c.falla ? t("ha fallat") : c.last?.ok ? dayLabel(c.last.at.slice(0, 10)) : c.configured ? t("cap encara") : t("apagada"));

/** Còpia setmanal a GitHub: quan va anar bé l'última i, si falla, per què. */
function CopiaSec() {
  const { toast, bump } = useApp();
  const [c, setC] = useState<Copia | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<Copia>("/copia").then(setC, () => {});
  useEffect(() => { load(); }, []);
  if (!c) return <div class="spinner" />;
  const good = c.last?.ok ? c.last.at : c.last?.ok_at ?? null;
  const now = async () => {
    setBusy(true);
    try { const r = await api<{ ok: boolean }>("/copia", { method: "POST" }); if (r.ok) toast(t("Còpia feta")); } catch (e) { toast((e as Error).message); }
    await load(); bump();
    setBusy(false);
  };
  return (
    <>
      <section class="ajstatus">
        <span class={`ajdot ${c.falla ? "bad" : c.last?.ok ? "" : "warn"}`} aria-hidden="true" />
        <span class="ajstatus-t">
          <b>{c.falla ? t("La còpia ha fallat") : c.last?.ok ? t("Tot al dia") : c.configured ? t("Encara no se n'ha fet cap") : t("Còpies apagades")}</b>
          <span class="muted small">{good ? t("Última còpia bona: {data}", { data: when(good) }) : t("Encara no n'hi ha cap de bona")}</span>
        </span>
        <button class="btn primary ajsync" disabled={busy || !c.configured} onClick={now}>{busy ? t("Copiant…") : t("Copiar ara")}</button>
      </section>
      {c.falla && c.last?.error && <p class="error ajerr">{/^GitHub 40[134]/.test(c.last.error) ? t("GitHub no accepta el permís: pot haver caducat. Cal crear-ne un de nou i desar-lo a Cloudflare (GITHUB_BACKUP_TOKEN).") : c.last.error}</p>}
      <p class="ajnote">{c.configured ? t("Cada diumenge es desa una còpia de totes les dades al teu repositori privat de GitHub.") : t("Per activar-les cal configurar BACKUP_REPO i GITHUB_BACKUP_TOKEN a Cloudflare.")}</p>
    </>
  );
}

function Historic() {
  const { cat } = useApp();
  return (
    <div class="ajlist ajpad">
      <p class="ajtext">{t("Fins al {data} les dades vénen d'un full d'Excel (un moviment per categoria i mes). Els moviments dels bancs i d'Edenred d'abans d'aquesta data es conserven, però no compten enlloc ni surten a Revisar.", { data: cat?.tall ? new Date(cat.tall + "T12:00:00").toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" }) : "—" })}</p>
    </div>
  );
}

// ---------- Dispositius ----------

function ago(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60 * 6) return t("ara fa poc");
  const d = Math.floor(ms / 86400e3);
  if (d < 1) return t("avui");
  if (d < 2) return t("ahir");
  if (d < 31) return tn(d, "fa {n} dia", "fa {n} dies");
  const mo = Math.floor(d / 30);
  return tn(mo, "fa {n} mes", "fa {n} mesos");
}

/** Els Mac i iPhone on ja s'ha entrat. Cadascun queda recordat fins que el dones de baixa. */
function Dispositius() {
  const { toast } = useApp();
  const [data, setData] = useState<{ actual: number | null; items: Device[] } | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const load = () => api<{ actual: number | null; items: Device[] }>("/dispositius").then(setData);
  useEffect(() => { load(); }, []);
  const remove = async (d: Device) => {
    if (asking !== d.id) { setAsking(d.id); return; }
    await api(`/dispositius/${d.id}`, { method: "DELETE" });
    setAsking(null);
    if (d.id === data?.actual) { entrar(); return; }
    toast(t("{nom}: donat de baixa", { nom: d.name }));
    load();
  };
  if (!data) return <div class="spinner" />;
  return (
    <>
      <div class="ajlist">
        {data.items.map((d) => (
          <div class="ajlog ajdev">
            <span class="ajtile" style={{ background: TILE.dispositius }}><Ico d={/iPhone|iPad|Android/.test(d.name) ? "M8 3h8v18H8zM11 18h2" : I.dispositius} /></span>
            <span class="ajlog-t">
              <b>{d.name}</b>
              <span class="muted small">{d.id === data.actual ? <em class="ajthis">{t("Aquest dispositiu")}</em> : t("Últim ús {temps}", { temps: ago(d.seen_ago_ms) })}</span>
              <span class="muted small">{t("Des del {data}", { data: dayLabel(d.created_at.slice(0, 10)) })}</span>
            </span>
            <button class={`ajbaixa${asking === d.id ? " sure" : ""}`} onClick={() => remove(d)} onBlur={() => setAsking((x) => (x === d.id ? null : x))}>
              {asking === d.id ? t("Confirmar") : t("Baixa")}
            </button>
          </div>
        ))}
        {data.items.length === 0 && <p class="ajempty">{t("Encara no hi ha cap dispositiu recordat.")}</p>}
      </div>
      <p class="ajnote">{t("Entres un cop a cada Mac o iPhone i queda recordat, sense caducar mentre el facis servir. Si en perds un, dona'l de baixa aquí i deixarà d'entrar a l'instant.")}</p>
    </>
  );
}

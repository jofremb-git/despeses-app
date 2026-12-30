import { useMemo, useRef, useState } from "preact/hooks";
import { api, type Pot, type Tx } from "./api";
import { fetchFresh, useApiData } from "./cache";
import { buida, pendents } from "./cua";
import { applyOps } from "./cua-vista";
import { useApp } from "./ctx";
import { BankIcon, MonthCapsule } from "./ui";
import { passed, useSwipeItem } from "./swipe";
import { SMALL_DEBT } from "../../src/shared/logic";
import { TYPE_LABEL, dayLabel, dayLong, money, money0, monthInText, thisMonth } from "./fmt";
import { t } from "./idioma";

// ---------- Piezas comunes ----------

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return <div class="monthnav"><MonthCapsule month={month} onChange={onChange} /></div>;
}

function useCatName() {
  const { cat } = useApp();
  return useMemo(() => {
    const m = new Map(cat!.categories.map((c) => [c.id, c.name]));
    return (id: number | null) => (id ? m.get(id) ?? "?" : t("Sense categoria"));
  }, [cat]);
}

function usePersonName() {
  const { cat } = useApp();
  return useMemo(() => {
    const m = new Map(cat!.people.map((p) => [p.id, p.name]));
    return (id: number | null) => (id ? m.get(id) ?? "?" : "");
  }, [cat]);
}

/** Texto corto de cómo está imputado un movimiento. */
export function useAllocLabel() {
  const catName = useCatName();
  const personName = usePersonName();
  return (tx: Tx) => {
    const a = tx.allocations;
    if (!a.length) return "—";
    if (a.length > 1) {
      const people = a.filter((x) => x.person_id).map((x) => personName(x.person_id));
      if (a.some((x) => x.type === "recuperar" && !x.person_id)) people.push(t("amics"));
      const debt = a.find((x) => x.type === "cobrament");
      if (debt) return t("Cobrament · {nom} + ingrés", { nom: debt.person_id ? personName(debt.person_id) : debt.ref_merchant ?? t("compartida") });
      const own = a.find((x) => x.type === "despesa");
      return (own ? catName(own.category_id) + (own.tag ? ` (${own.tag})` : "") + " · " : "") + t("compartit amb {noms}", { noms: people.join(", ") });
    }
    const x = a[0];
    if (x.type === "despesa" && x.amount > 0) return `${t("Reemborsament")} · ${catName(x.category_id)}${x.tag ? ` · ${x.tag}` : ""}`;
    if (x.type === "despesa" || x.type === "ingres" || x.type === "inversio") return catName(x.category_id) + (x.tag ? ` · ${x.tag}` : "");
    if (x.type === "cobrament" && !x.person_id) return t("Cobrament · {nom}", { nom: x.ref_merchant ?? t("compartida") });
    if (x.type === "recuperar" && !x.person_id) return `${t(TYPE_LABEL.recuperar)} · ${t("amics")}`;
    if (x.type === "recuperar" || x.type === "cobrament") return `${t(TYPE_LABEL[x.type])} · ${personName(x.person_id)}`;
    return t(TYPE_LABEL[x.type]);
  };
}

function monthMoved(tx: Tx): string | null {
  const m = tx.allocations[0]?.month;
  return m && m !== tx.date.slice(0, 7) ? m : null;
}

export function TxRow({ tx, onOpen, action, leaving }: { tx: Tx; onOpen: () => void; action?: preact.ComponentChildren; leaving?: boolean }) {
  const label = useAllocLabel();
  const moved = monthMoved(tx);
  return (
    <li class={`tx ${tx.reviewed ? "" : "unrev"} ${leaving ? "leaving" : ""}`}>
      <button class="txmain" onClick={onOpen}>
        <BankIcon accountId={tx.account_id} />
        <span class="txl">
          <span class="txm">{tx.merchant || tx.description || t("Moviment")}</span>
          <span class="txs">
            {dayLabel(tx.date)}
            {moved && <> · <em>{t("compta a {mes}", { mes: monthInText(moved) })}</em></>}
            {!!tx.retornat && tx.amount < 0 && <> · <em class="refunded">{t("te n'han tornat {import}", { import: money(tx.retornat) })}</em></>}
          </span>
          <span class={`chip t-${tx.allocations[0]?.type ?? "despesa"}`}>
            {!tx.reviewed && <i class={`dot c${Math.round(tx.confidence * 2)}`} title={t("Confiança {n} %", { n: Math.round(tx.confidence * 100) })} />}
            <span class="chipt">{label(tx)}</span>
          </span>
        </span>
        <span class={`amt ${tx.amount > 0 ? "pos" : "neg"}`}>{money(tx.amount)}</span>
      </button>
      {action}
    </li>
  );
}

/** Silueta de la pantalla mentre carrega per primer cop (en lloc d'un spinner). */
export function Skeleton() {
  return (
    <div class="skeleton" aria-busy="true" aria-label={t("Carregant")}>
      <i class="sk-title" />
      <i class="sk-card" />
      <i class="sk-row" /><i class="sk-row" /><i class="sk-row" /><i class="sk-row" />
    </div>
  );
}

function Empty({ children }: { children: preact.ComponentChildren }) {
  return <p class="empty">{children}</p>;
}

// ---------- Moviments ----------

/** Llista de moviments amb filtres. Dins d'Analitzar, el mes el porta la pantalla. */
export function Moviments(props: { month?: string; onMonth?: (m: string) => void; categoria?: string; etiqueta?: string } = {}) {
  const { cat, openTx, version } = useApp();
  const qs = new URLSearchParams(location.search);
  const [ownMonth, setOwnMonth] = useState(qs.get("mes") || thisMonth());
  const month = props.month ?? ownMonth;
  const setMonth = props.onMonth ?? setOwnMonth;
  const [compte, setCompte] = useState(qs.get("compte") || "");
  const [categoria, setCategoria] = useState(props.categoria ?? (qs.get("categoria") || ""));
  const [persona, setPersona] = useState(qs.get("persona") || "");
  const [etiqueta, setEtiqueta] = useState(props.etiqueta ?? (qs.get("etiqueta") || ""));
  const [q, setQ] = useState("");
  const p = new URLSearchParams();
  if (month) p.set("mes", month);
  if (compte) p.set("compte", compte);
  if (categoria) p.set("categoria", categoria);
  if (categoria && etiqueta) p.set("etiqueta", etiqueta);
  if (persona) p.set("persona", persona);
  if (q.trim()) p.set("q", q.trim());
  const { data: txs, stale } = useApiData<Tx[]>(`/moviments?${p}`, [version], q ? 250 : 0);

  const groups = useMemo(() => {
    const g = new Map<string, Tx[]>();
    for (const t of txs ?? []) g.set(t.date, [...(g.get(t.date) ?? []), t]);
    return [...g.entries()];
  }, [txs]);

  return (
    <>
      {!props.onMonth && <MonthNav month={month} onChange={setMonth} />}
      <div class="filters">
        <input type="search" placeholder={t("Cerca comerç o concepte")} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        <select value={compte} onChange={(e) => setCompte(e.currentTarget.value)} aria-label={t("Compte")}>
          <option value="">{t("Comptes")}</option>
          {cat!.accounts.map((a) => <option value={a.id}>{a.name}</option>)}
        </select>
        <select value={categoria} onChange={(e) => { setCategoria(e.currentTarget.value); setEtiqueta(""); }} aria-label={t("Categoria")}>
          <option value="">{t("Categories")}</option>
          {cat!.categories.filter((c) => !c.archived).map((c) => <option value={c.id}>{c.name}{c.block !== "despesa" ? ` (${c.block === "ingres" ? t("ingrés") : t("inversió")})` : ""}</option>)}
        </select>
        <select value={persona} onChange={(e) => setPersona(e.currentTarget.value)} aria-label={t("Persona")}>
          <option value="">{t("Persones")}</option>
          {cat!.people.map((p) => <option value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {categoria && etiqueta && (
        <div class="chips">
          <button class="pick on" aria-label={t("Treure el filtre {etiqueta}", { etiqueta })} onClick={() => setEtiqueta("")}>{etiqueta} ✕</button>
        </div>
      )}
      {!txs && <Skeleton />}
      {txs && txs.length === 0 && !stale && <Empty>{t("Cap moviment amb aquests filtres.")}</Empty>}
      <div class={stale ? "stale" : ""}>
        {groups.map(([date, list]) => (
          <section class="day">
            <h3>{dayLong(date)}</h3>
            <ul class="txlist">{list.map((x) => <TxRow tx={x} onOpen={() => openTx(x)} />)}</ul>
          </section>
        ))}
      </div>
    </>
  );
}

// ---------- Persones ----------

interface PeopleResp {
  people: { id: number; name: string; owed: number }[];
  items: { person_id: number; type: string; amount: number; month: string; tx_id: number; date: string; merchant: string | null; description: string | null; note: string | null }[];
}

export function Deutes() {
  const { version, toast, openTx, bump, cat } = useApp();
  const bizum = (cat?.config?.pais ?? "ES") === "ES";
  const { data: d } = useApiData<PeopleResp>("/persones", [version]);
  const { data: pots } = useApiData<Pot[]>("/compartides", [version]);
  const [open, setOpen] = useState<number | null>(null);
  const [openPot, setOpenPot] = useState<number | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  if (!d) return <Skeleton />;

  const closePot = async (p: Pot) => {
    if (!confirm(t("Tancar «{nom}»? Els {import} que falten passaran a ser despesa teva.", { nom: p.merchant ?? t("Despesa"), import: money(p.pending) }))) return;
    try { await buida(); await api(`/compartides/${p.id}/tancar`, { body: {} }); toast(t("Tancada")); bump(); } catch (e) { toast((e as Error).message); }
  };
  const openPots = (pots ?? []).filter((p) => p.pending > 0);
  const donePots = (pots ?? []).filter((p) => p.pending <= 0);
  const potCard = (p: Pot) => (
    <SwipeRow action={p.pending > 0 ? t("Tancar") : null} close onAction={() => closePot(p)}>
      <button class="prow" onClick={() => setOpenPot(openPot === p.id ? null : p.id)}>
        <span class="potname">{p.merchant || t("Despesa")}<small>{t("{data} · total {import}", { data: dayLabel(p.date), import: money(Math.abs(p.amount)) })}</small></span>
        <b class={p.pending > 0 ? "up" : ""}>{p.pending > 0 ? t("falten {import}", { import: money(p.pending) }) : t("saldada")}</b>
      </button>
      <div class="potbar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.round((p.collected / Math.max(1, p.to_collect)) * 100))}%` }} /></div>
      <p class="muted small">{t("Cobrat {import} de {total}", { import: money(p.collected), total: money(p.to_collect) })}</p>
      {openPot === p.id && (
        <div class="pitems">
          <ul>
            <li onClick={() => openItem(p.id)}><span>{t("{data} · Vas pagar", { data: dayLabel(p.date) })}</span><b>{money(Math.abs(p.amount))}</b></li>
            {p.items.map((i) => (
              <li onClick={() => openItem(i.tx_id)}><span>{dayLabel(i.date)} · {i.merchant ?? t("Cobrament")}</span><b>−{money(i.amount)}</b></li>
            ))}
          </ul>
        </div>
      )}
    </SwipeRow>
  );

  const copy = async (pid: number, name: string, owed: number) => {
    const lines = d.items.filter((i) => i.person_id === pid && i.type === "recuperar")
      .map((i) => `· ${dayLabel(i.date)} ${i.merchant ?? i.description ?? ""}: ${money(-i.amount)}`);
    const text = `${t("Hola {nom}! Em deus {import}:", { nom: name, import: money(owed) })}\n${lines.join("\n")}`;
    try { await navigator.clipboard.writeText(text); toast(bizum ? t("Resum copiat per demanar el Bizum a {nom}", { nom: name }) : t("Resum copiat per demanar els diners a {nom}", { nom: name })); } catch { toast(t("No s'ha pogut copiar")); }
  };

  const openItem = async (id: number) => { const p = `/moviments/${id}`; openTx(applyOps(p, await fetchFresh<Tx>(p), pendents())); };

  const settle = async (pid: number, name: string, owed: number) => {
    if (busy) return;
    setBusy(pid);
    try {
      await buida(); // compta amb el que ja s'ha desat
      await api(`/persones/${pid}/saldar`, { body: {} });
      toast(owed > 0 ? t("Saldat amb {nom}: els {import} passen a despesa teva", { nom: name, import: money(owed) }) : t("Saldat amb {nom}: els {import} de més passen a ingrés", { nom: name, import: money(-owed) }));
      bump();
    } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <>
      <header class="head"><h1>{t("Deutes")}</h1></header>
      <div class="owedhero">
        <span class="muted small">{t("Et deuen en total")}</span>
        <span class="spentbig">{money0(d.people.reduce((s, p) => s + Math.max(0, p.owed), 0) + (pots ?? []).reduce((s, p) => s + Math.max(0, p.pending), 0))}</span>
      </div>
      <p class="muted small">{t("Saldo = el que has avançat menys el que t'han tornat. Quan et tornin diners, a Revisar tria «Cobrament».")}</p>
      <ul class="people">
        {d.people.map((p) => {
          const items = d.items.filter((i) => i.person_id === p.id);
          // Uns pocs cèntims que no quadren (el Bizum no era exacte): no és deute, es salda d'un toc.
          const small = p.owed !== 0 && Math.abs(p.owed) < SMALL_DEBT;
          return (
            <SwipeRow
              action={small ? t("Saldar") : p.owed > 0 ? bizum ? t("Demanar Bizum") : t("Demanar") : null}
              settle={small}
              onAction={() => (small ? settle(p.id, p.name, p.owed) : copy(p.id, p.name, p.owed))}
            >
              <div class="prowline">
                <button class="prow" onClick={() => setOpen(open === p.id ? null : p.id)}>
                  <span>{p.name}</span>
                  <b class={small ? "cents" : p.owed > 0 ? "up" : ""}>{money(p.owed)}</b>
                </button>
                {small && (
                  <button class="settle" disabled={busy === p.id} onClick={() => settle(p.id, p.name, p.owed)}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4l3 3 6-6.6" /></svg>{t("Saldar")}</button>
                )}
              </div>
              {open === p.id && (
                <div class="pitems">
                  {items.length === 0 && <p class="muted">{t("Sense moviments.")}</p>}
                  <ul>
                    {items.map((i) => (
                      <li onClick={() => openItem(i.tx_id)}>
                        <span>{dayLabel(i.date)} · {i.merchant ?? i.description}</span>
                        <b>{i.type === "recuperar" ? money(-i.amount) : `−${money(i.amount)}`}</b>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </SwipeRow>
          );
        })}
      </ul>

      <h2 class="sect">{t("Despeses compartides amb amics")}</h2>
      {pots && pots.length === 0 && <p class="muted small">{t("Quan paguis un sopar per a tots, obre'l, activa «Compartir» i tria «Amics, sense noms». El que et tornin ho podràs marcar com a cobrament d'aquella despesa.")}</p>}
      {openPots.length > 0 && <ul class="people">{openPots.map(potCard)}</ul>}
      {pots && pots.length > 0 && openPots.length === 0 && <p class="muted small">{t("Cap despesa pendent de cobrar.")}</p>}
      {donePots.length > 0 && (
        <>
          <button class="link small" onClick={() => setShowDone(!showDone)}>{showDone ? t("Amagar les saldades ({n})", { n: donePots.length }) : t("Veure les saldades ({n})", { n: donePots.length })}</button>
          {showDone && <ul class="people">{donePots.map(potCard)}</ul>}
        </>
      )}
    </>
  );
}

/** Fila de Deutes que, lliscada cap a l'esquerra, fa la seva acció (demanar el Bizum, saldar uns cèntims, tancar). */
function SwipeRow({ action, close, settle, onAction, children }: { action: string | null; close?: boolean; settle?: boolean; onAction: () => void; children: preact.ComponentChildren }) {
  const wrap = useRef<HTMLLIElement | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const setItem = useSwipeItem(action ? {
    dirs: "left",
    move: (dx) => {
      const el = card.current, w = wrap.current;
      if (!el || !w) return;
      const d = Math.min(0, dx);
      el.style.transition = "none";
      el.style.transform = `translate3d(${d}px,0,0)`;
      w.dataset.dir = d < 0 ? "l" : "";
      w.classList.toggle("armed", -d > w.offsetWidth * 0.3);
    },
    end: (dx, v) => {
      const el = card.current, w = wrap.current;
      if (!el || !w) return;
      const go = passed(Math.min(0, dx), Math.min(0, v), w.offsetWidth, 0.3) < 0;
      el.style.transition = "transform .38s cubic-bezier(.25,1.2,.5,1)";
      el.style.transform = "";
      w.classList.remove("armed");
      setTimeout(() => { if (!el.style.transform) w.dataset.dir = ""; }, 380);
      if (go) onAction();
    },
  } : null);
  return (
    <li class="dswipe" data-swipe={action ? "" : undefined} ref={(el) => { wrap.current = el; setItem(el); }}>
      {action && <div class={`dunder ${close ? "close" : ""} ${settle ? "saldar" : ""}`} aria-hidden="true"><span>{action}</span></div>}
      <div class="card" ref={card}>{children}</div>
    </li>
  );
}

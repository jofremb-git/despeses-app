import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import { api, type Allocation, type AllocType, type Pot, type Tx } from "./api";
import { useApp } from "./ctx";
import { desa } from "./cua";
import { whatOf } from "./canvis";
import { TYPE_LABEL, amountText, dayLabel, dayLong, money, parseEuros, symbol } from "./fmt";
import { BankIcon, MonthPicker } from "./ui";
import { groupsOf } from "./groups";
import { RefundList } from "./reemborsar";

/** Per què l'app ha proposat aquesta classificació. */
const SUGGEST_WHY: Record<string, string> = {
  regla: msg("per una regla teva"),
  historial: msg("igual que l'última vegada amb aquest comerç"),
  tipus: msg("pel text del concepte"),
  banc: msg("segons la categoria que hi posa el banc"),
  cap: msg("sense cap pista: revisa-la"),
  reemborsament: msg("perquè és l'import exacte d'una despesa recent"),
};
import { splitShared } from "../../src/shared/logic";
import { msg, t } from "./idioma";
import { tagOf } from "../../src/shared/idiomes";

type MainType = "despesa" | "ingres" | "transferencia" | "cobrament" | "inversio" | "recuperar";

export function Sheet({ title, onClose, children, action, closeRef }: {
  title: string; onClose: () => void; children: preact.ComponentChildren; action?: preact.ComponentChildren;
  /** Ja no fa res: cap full té botó «Tancar» (es tanquen lliscant avall o tocant fora). */
  noClose?: boolean;
  /** Per tancar el full des de dins amb la mateixa animació que en lliscar-lo. */
  closeRef?: { current: (() => void) | null };
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const close = () => {
    if (closing) return;
    setClosing(true);
    // Una mica més que l'animació (.18 s): Safari pot disparar el temporitzador abans de l'últim fotograma.
    setTimeout(onClose, 230);
  };
  if (closeRef) closeRef.current = close;
  useBodyLock();
  useKeyboardFit(overlayRef, bodyRef);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // Lliscar cap avall per tancar, com als fulls d'iOS: des de la capçalera, o des del
  // contingut quan ja és a dalt de tot.
  const drag = useRef<{ y: number; dy: number; active: boolean } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const fromBody = bodyRef.current?.contains(e.target as Node);
    if (fromBody && (bodyRef.current!.scrollTop > 0 || (e.target as HTMLElement).closest("input, select, textarea"))) return;
    drag.current = { y: e.touches[0].clientY, dy: 0, active: false };
  };
  const onTouchMove = (e: TouchEvent) => {
    const d = drag.current;
    if (!d) return;
    d.dy = e.touches[0].clientY - d.y;
    if (!d.active && d.dy > 8) d.active = true;
    if (!d.active) return;
    if (d.dy < 0) { drag.current = null; sheetRef.current!.style.transform = ""; return; }
    e.preventDefault();
    sheetRef.current!.style.transition = "none";
    sheetRef.current!.style.transform = `translateY(${d.dy}px)`;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const d = drag.current;
    drag.current = null;
    const el = sheetRef.current;
    // Toc a «Tancar» o a l'acció de la capçalera: es resol en aixecar el dit, sense esperar el
    // «click» d'iOS, que es pot perdre si el full encara s'està col·locant.
    if (!d?.active && e.type === "touchend") {
      const btn = (e.target as HTMLElement).closest?.(".sheet header button") as HTMLButtonElement | null;
      if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
      return;
    }
    if (!d?.active || !el) return;
    el.style.transition = "";
    if (d.dy > Math.min(140, el.offsetHeight * 0.25)) close();
    else el.style.transform = "";
  };

  // Al <body>: les pestanyes es mouen amb transform i un full a dins quedaria lligat a la pestanya
  // (posició, capes i lliscaments). Fora d'elles, el full és sempre de tota la pantalla.
  return createPortal(
    <div class={`overlay ${closing ? "closing" : ""}`} ref={overlayRef} onClick={(e) => e.target === e.currentTarget && close()}>
      <div
        class="sheet" role="dialog" aria-modal="true" aria-label={title} ref={sheetRef}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}
      >
        <div class="grab" aria-hidden="true" />
        <header class="noclose"><span /><h2>{title}</h2><span class="sheetaction">{action}</span></header>
        <div class="sheetbody" ref={bodyRef}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Amb el teclat obert, Safari d'iOS no encongeix la pàgina: el full quedaria tapat.
 * Ajustem el fons del full a l'àrea visible i portem el camp enfocat a la vista.
 */
function useKeyboardFit(overlayRef: { current: HTMLDivElement | null }, bodyRef: { current: HTMLDivElement | null }) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => {
      const el = overlayRef.current;
      if (!el) return;
      const kb = Math.max(0, innerHeight - vv.height - vv.offsetTop);
      // El fons enfosquit continua cobrint tota la pantalla; només el full puja sobre el teclat.
      el.style.paddingTop = `${vv.offsetTop}px`;
      el.style.paddingBottom = `${kb}px`;
      el.classList.toggle("kb", kb > 80);
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      if (!bodyRef.current?.contains(t) || !t.matches("input, select, textarea")) return;
      setTimeout(() => t.scrollIntoView({ block: "center", behavior: "smooth" }), 280);
    };
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    document.addEventListener("focusin", onFocus);
    fit();
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); document.removeEventListener("focusin", onFocus); };
  }, []);
}

/** Bloqueja el desplaçament de la pàgina de sota mentre hi ha un full obert (a iOS cal `position: fixed`). */
// Hi pot haver un full sobre un altre (p. ex. triar la categoria des del full d'afegir): només el
// primer bloqueja i només l'últim a tancar-se desbloqueja.
let locks = 0, lockY = 0;
function useBodyLock() {
  useEffect(() => {
    if (locks++ === 0) {
      lockY = scrollY;
      Object.assign(document.body.style, { position: "fixed", top: `-${lockY}px`, left: "0", right: "0" });
    }
    return () => {
      if (--locks > 0) return;
      Object.assign(document.body.style, { position: "", top: "", left: "", right: "" });
      scrollTo(0, lockY);
    };
  }, []);
}

function CategorySelect({ block, value, onChange }: { block: "despesa" | "ingres" | "inversio"; value: number | null; onChange: (v: number | null) => void }) {
  const { cat } = useApp();
  const list = cat!.categories.filter((c) => c.block === block && (!c.archived || c.id === value));
  const desc = list.find((c) => c.id === value)?.description;
  return (
    <>
      <select class={value ? "" : "empty"} value={value ?? ""} onChange={(e) => onChange(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
        <option value="">{t("Tria una categoria")}</option>
        {groupsOf(list, block, true).map((g) =>
          g.cats.length === 1 && g.cats[0].name === g.name
            ? <option value={g.cats[0].id}>{g.name}</option>
            : <optgroup label={g.name}>{g.cats.map((c) => <option value={c.id}>{c.name}</option>)}</optgroup>,
        )}
      </select>
      {desc && <p class="muted small catdesc">{desc}</p>}
    </>
  );
}

/** Nom de l'etiqueta que demana la categoria (p. ex. «Subscripció»), o null si no en demana. */
function useTagLabel(category: number | null): string | null {
  const { cat } = useApp();
  return category ? cat!.categories.find((c) => c.id === category)?.tag_label ?? null : null;
}

/** Etiqueta dins la categoria: escriure-la o tocar-ne una de les ja fetes servir. */
function TagField({ category, label, value, onChange, hint }: { category: number; label: string; value: string; onChange: (v: string) => void; hint?: string | null }) {
  const { cat } = useApp();
  const used = (cat!.tags ?? []).filter((t) => t.category_id === category).map((t) => t.tag);
  const q = value.trim().toLowerCase();
  const chips = used.filter((t) => t.toLowerCase() !== q && (!q || t.toLowerCase().includes(q))).slice(0, 8);
  const sug = hint && !value && !used.some((t) => t.toLowerCase() === hint.toLowerCase()) ? hint : null;
  return (
    <div class="field">
      <label for="tagfield" class="flabel">{label}</label>
      <input id="tagfield" autoComplete="off" autoCorrect="off" enterKeyHint="done" maxLength={40}
        placeholder={tagOf(label) === "destination" ? t("P. ex. Saragossa") : sug ? t("P. ex. {nom}", { nom: sug }) : t("Opcional")}
        value={value} onInput={(e) => onChange(e.currentTarget.value)} />
      {(chips.length > 0 || sug) && (
        <div class="chips tagchips">
          {sug && <button type="button" class="pick" onClick={() => onChange(sug)}>{sug}</button>}
          {chips.map((t) => <button type="button" class="pick" onClick={() => onChange(t)}>{t}</button>)}
        </div>
      )}
    </div>
  );
}

/** Nom curt del servei a partir del comerç: «Exemplia* Musica Pro» → «Exemplia», «Bizum: Exemplia» → «Exemplia». */
function serviceHint(merchant: string | null): string | null {
  if (!merchant) return null;
  const m = merchant.replace(/^bizum:\s*/i, "").split(/[*·]/)[0].replace(/\.(com|io|es|net|app)\b.*$/i, "").trim();
  return m && m !== "-" ? m.slice(0, 40) : null;
}

export function PeoplePicker({ value, onChange, multi }: { value: number[]; onChange: (v: number[]) => void; multi: boolean }) {
  const { cat, reloadCatalog, toast } = useApp();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const add = async () => {
    const n = name.trim();
    if (!n) return;
    try {
      const r = await api<{ id: number }>("/people", { body: { name: n } });
      await reloadCatalog();
      onChange(multi ? [...value, r.id] : [r.id]);
      setAdding(false); setName("");
    } catch (e) { toast((e as Error).message); }
  };
  return (
    <div class="chips">
      {cat!.people.map((p) => {
        const on = value.includes(p.id);
        return (
          <button
            type="button"
            class={`pick ${on ? "on" : ""}`}
            aria-pressed={on}
            onClick={() => onChange(multi ? (on ? value.filter((x) => x !== p.id) : [...value, p.id]) : [p.id])}
          >{p.name}</button>
        );
      })}
      {adding ? (
        <span class="newperson">
          <input autoComplete="off" placeholder={t("Nom")} value={name} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} />
          <button type="button" class="pick on" onClick={add}>{t("Afegir")}</button>
          <button type="button" class="link small" onClick={() => { setAdding(false); setName(""); }}>{t("Cancel·lar")}</button>
        </span>
      ) : (
        <button type="button" class="pick addperson" onClick={() => setAdding(true)}>{t("+ Nova persona")}</button>
      )}
    </div>
  );
}

const blockFor = (t: MainType): "despesa" | "ingres" | "inversio" | null =>
  t === "despesa" ? "despesa" : t === "ingres" ? "ingres" : t === "inversio" ? "inversio" : null;

/** Estado del formulario a partir de las imputaciones guardadas. */
function initialState(tx: Tx) {
  const a = tx.allocations;
  const shared = a.some((x) => x.type === "recuperar") && tx.amount < 0;
  const first = a[0] ?? { type: tx.amount < 0 ? "despesa" : "ingres", category_id: null, person_id: null, month: tx.date.slice(0, 7), amount: tx.amount };
  const own = a.find((x) => x.type === "despesa");
  const allForOthers = shared && !own;
  const debt = a.find((x) => x.type === "cobrament");
  const rest = a.find((x) => x.type === "ingres");
  const mixed = !!(debt && rest) && tx.amount > 0;
  const potAlloc = a.find((x) => x.type === "recuperar" && !x.person_id);
  return {
    shareKind: (potAlloc || !shared ? "amics" : "persones") as "amics" | "persones",
    pot: debt?.ref_tx_id ?? null,
    mixed,
    debt: mixed ? amountText(debt!.amount) : "",
    restCat: mixed ? rest!.category_id : null,
    type: (shared ? "despesa" : mixed ? "cobrament" : first.type) as MainType,
    category: (own ?? a.find((x) => x.category_id) ?? first).category_id ?? null,
    tag: (own ?? a.find((x) => x.category_id) ?? first).tag ?? "",
    month: first.month,
    shared,
    mode: (allForOthers ? "tot" : "part") as "tot" | "part",
    people: shared ? a.filter((x) => x.type === "recuperar" && x.person_id).map((x) => x.person_id!) : debt?.person_id ? [debt.person_id] : first.person_id ? [first.person_id] : [],
    mine: shared && own ? amountText(Math.abs(own.amount)) : "",
    // Reemborsament (despesa en positiu): la despesa que et tornen.
    refund: tx.amount > 0 && first.type === "despesa" ? first.ref_tx_id ?? null : null,
  };
}

export function Fitxa({ tx, onClose }: { tx: Tx; onClose: (saved: boolean) => void }) {
  const { toast } = useApp();
  const init = useMemo(() => initialState(tx), [tx]);
  const [type, setType] = useState<MainType>(init.type);
  const [category, setCategory] = useState<number | null>(init.category);
  const [tag, setTag] = useState(init.tag);
  const tagLabel = useTagLabel(category);
  const { cat, reloadCatalog } = useApp();
  const [month, setMonth] = useState(init.month);
  const [shared, setShared] = useState(init.shared);
  const [mode, setMode] = useState(init.mode);
  const [people, setPeople] = useState<number[]>(init.people);
  const [mine, setMine] = useState(init.mine);
  const [shareKind, setShareKind] = useState(init.shareKind);
  const [nPeople, setNPeople] = useState("");
  const [pot, setPot] = useState<number | null>(init.pot);
  const [pots, setPots] = useState<Pot[] | null>(null);
  const [mixed, setMixed] = useState(init.mixed);
  const [debt, setDebt] = useState(init.debt);
  const [restCat, setRestCat] = useState<number | null>(init.restCat);
  const [owedMap, setOwedMap] = useState<Record<number, number> | null>(null);
  const [note, setNote] = useState(tx.note ?? "");
  const [rule, setRule] = useState(false);
  const [refund, setRefund] = useState<number | null>(init.refund);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const out = tx.amount < 0;

  // Què et deu cada persona sense comptar aquest moviment (per suggerir la part de deute).
  useEffect(() => {
    if (type !== "cobrament" || owedMap) return;
    api<{ people: { id: number; owed: number }[] }>("/persones").then((r) => {
      const m: Record<number, number> = {};
      for (const p of r.people) m[p.id] = p.owed;
      for (const x of tx.allocations) if (x.person_id && (x.type === "cobrament" || x.type === "recuperar")) m[x.person_id] = (m[x.person_id] ?? 0) + x.amount;
      setOwedMap(m);
    }).catch(() => setOwedMap({}));
  }, [type]);
  useEffect(() => {
    if (type !== "cobrament" || pots) return;
    api<Pot[]>("/compartides").then(setPots).catch(() => setPots([]));
  }, [type]);
  // El que falta de cada despesa compartida sense comptar aquest moviment.
  const potPending = (p: Pot) => p.pending + tx.allocations.filter((x) => x.type === "cobrament" && x.ref_tx_id === p.id).reduce((s, x) => s + x.amount, 0);
  const potList = (pots ?? []).filter((p) => p.id !== tx.id && (potPending(p) > 0 || p.id === pot));
  const selPot = pot ? (pots ?? []).find((p) => p.id === pot) ?? null : null;
  const owed = type !== "cobrament" ? null
    : pot ? (selPot ? potPending(selPot) : null)
    : people.length && owedMap ? owedMap[people[0]] ?? 0 : null;
  const pickPeople = (v: number[]) => { setPeople(v); if (v.length) setPot(null); };
  const pickPot = (id: number) => { setPot(pot === id ? null : id); setPeople([]); };
  const nShare = Math.max(2, parseInt(nPeople) || 2);
  const debtCents = mixed ? (debt.trim() ? parseEuros(debt) : Math.max(0, Math.min(owed ?? 0, tx.amount))) : null;

  const types: MainType[] = out
    ? ["despesa", "ingres", "transferencia", "inversio", "recuperar"]
    : ["ingres", "cobrament", "despesa", "transferencia"];

  function build(): Allocation[] | string {
    const block = blockFor(type);
    if (type === "despesa" && shared && out && shareKind === "amics") {
      const total = Math.abs(tx.amount);
      const own = mine.trim() ? parseEuros(mine) : Math.round(total / nShare);
      if (isNaN(own) || own < 0 || own >= total) return t("La teva part no és vàlida");
      const allocs: Allocation[] = [];
      if (own > 0) allocs.push({ type: "despesa", category_id: category, person_id: null, amount: -own, month });
      allocs.push({ type: "recuperar", category_id: category, person_id: null, amount: -(total - own), month });
      return allocs;
    }
    if (type === "despesa" && shared && out) {
      if (!people.length) return t("Tria amb qui ho comparteixes");
      let own = 0;
      if (mode === "part") {
        own = mine.trim() ? parseEuros(mine) : Math.round(Math.abs(tx.amount) / (people.length + 1));
        if (isNaN(own) || own < 0 || own > Math.abs(tx.amount)) return t("La teva part no és vàlida");
      }
      return splitShared(tx.amount, own, people, category, month);
    }
    if (type === "cobrament" && !people.length && !pot) return t("Tria qui t'ho torna");
    if (type === "recuperar" && !people.length) return t("Tria la persona");
    if (type === "cobrament" && mixed && !out) {
      const d = debtCents!;
      if (isNaN(d) || d <= 0 || d >= tx.amount) return t("La part de deute ha de ser més que 0 i menys que el total");
      if (!restCat) return t("Tria la categoria de la resta");
      return [
        { type: "cobrament", category_id: null, person_id: pot ? null : people[0], ref_tx_id: pot, amount: d, month },
        { type: "ingres", category_id: restCat, person_id: null, amount: tx.amount - d, month },
      ];
    }
    return [{
      type,
      category_id: block ? category : null,
      person_id: type === "recuperar" || (type === "cobrament" && !pot) ? people[0] : null,
      ref_tx_id: type === "cobrament" ? pot : type === "despesa" && !out ? refund : null,
      amount: tx.amount,
      month,
    }];
  }

  const save = async () => {
    const built = build();
    if (typeof built === "string") { setErr(built); return; }
    // L'etiqueta va a les parts d'aquesta categoria, si la categoria en demana.
    const etiqueta = tagLabel ? tag.trim() : "";
    const allocs = built.map((a) => ({ ...a, tag: etiqueta && a.category_id === category ? etiqueta : null }));
    setBusy(true); setErr(null);
    try {
      // Escrit al mòbil: el full ja es pot tancar (vegeu cua.ts).
      await desa({ method: "PUT", path: `/moviments/${tx.id}`, body: { allocations: allocs, note, reviewed: true, regla: rule && allocs.length === 1 }, what: whatOf(tx) });
      toast(t("Desat"));
      onClose(true);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(t("Esborrar aquest moviment manual?"))) return;
    try { await desa({ method: "DELETE", path: `/moviments/${tx.id}`, what: t("Esborrar {nom}", { nom: whatOf(tx) }) }); } catch (e) { setErr((e as Error).message); return; }
    toast(t("Esborrat"));
    onClose(true);
  };

  const isBizum = tx.bank_category?.toUpperCase() === "BIZUM" || /^bizum\b/i.test(tx.description ?? "");
  const block = blockFor(type);
  const ownPreview = shared && mode === "part" && people.length
    ? (mine.trim() ? parseEuros(mine) : Math.round(Math.abs(tx.amount) / (people.length + 1)))
    : null;

  return (
    <Sheet title={tx.reviewed ? t("Moviment") : t("Revisar moviment")} onClose={() => onClose(false)} action={<button class="link strong" disabled={busy} onClick={save}>{t("Desar")}</button>}>
      <div class="txhead">
        <span class={`amt big ${tx.amount > 0 ? "pos" : "neg"}`}>{money(tx.amount)}</span>
        <strong class="merchant">{tx.merchant || t("Moviment")}</strong>
        <div class="meta">
          <span class="metachip"><BankIcon accountId={tx.account_id} size={22} />{tx.account}</span>
          <span class="metachip">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
            {dayLong(tx.date)}{tx.status !== "BOOK" ? ` · ${t("pendent")}` : ""}
          </span>
        </div>
        {tx.description && !isBizum && tx.description !== tx.merchant && <span class="desc">{tx.description}</span>}
        {out && !!tx.retornat && <span class="desc refunded">{t("Te n'han tornat {import}", { import: money(tx.retornat) })}</span>}
        {!tx.reviewed && tx.suggested_by && (
          <span class="suggest">{t("Proposta automàtica")} {tx.suggested_by && SUGGEST_WHY[tx.suggested_by] ? t(SUGGEST_WHY[tx.suggested_by]) : ""}
            {tx.suggested_by === "banc" && tx.bank_category ? ` («${tx.bank_category.toLowerCase()}»)` : ""}
            {" · "}{tx.confidence >= 0.8 ? t("fiabilitat alta") : tx.confidence >= 0.4 ? t("fiabilitat mitjana") : t("fiabilitat baixa")}</span>
        )}
      </div>

      <label class="field">
        <span>{t("Tipus")}</span>
        <div class="seg">
          {types.map((k) => (
            <button type="button" class={type === k ? "on" : ""} aria-pressed={type === k} onClick={() => { setType(k); if (k !== "despesa") setShared(false); if (k !== "cobrament") setMixed(false); }}>
              {out && k === "ingres" ? t("Resta d'ingrés") : !out && k === "despesa" ? t("Reemborsament") : t(TYPE_LABEL[k])}
            </button>
          ))}
        </div>
      </label>

      {type === "despesa" && !out && (
        <div class="field">
          <span>{t("De quina despesa · opcional")}</span>
          <RefundList amount={tx.amount} date={tx.date} txId={tx.id} value={refund}
            onPick={(r) => {
              if (refund === r.id) { setRefund(null); return; }
              setRefund(r.id);
              if (r.category_id) { setCategory(r.category_id); setTag(r.tag ?? ""); }
              setMonth(r.month);
            }} />
        </div>
      )}

      {block && (
        <label class="field">
          <span>{t("Categoria")}</span>
          <CategorySelect block={block} value={category} onChange={setCategory} />
        </label>
      )}
      {block && category && tagLabel && (
        <TagField category={category} label={tagLabel} value={tag} onChange={setTag} hint={tagOf(tagLabel) === "subscription" ? serviceHint(tx.merchant) : null} />
      )}

      {(type === "cobrament" || type === "recuperar") && (
        <div class="field">
          <span>{type === "cobrament" ? t("Qui t'ho torna") : t("Qui t'ho ha de tornar")}</span>
          <PeoplePicker value={people} onChange={type === "cobrament" ? pickPeople : setPeople} multi={false} />
          {type === "cobrament" && potList.length > 0 && (
            <>
              <span class="sublabel">{t("O una despesa compartida amb amics")}</span>
              <div class="pots">
                {potList.map((p) => (
                  <button type="button" class={`potpick ${pot === p.id ? "on" : ""}`} aria-pressed={pot === p.id} onClick={() => pickPot(p.id)}>
                    <b>{p.merchant || t("Despesa")}</b>
                    <span>{t("{data} · falten {import}", { data: dayLabel(p.date), import: money(Math.max(0, potPending(p))) })}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {owed !== null && (
            <p class="muted small">
              {pot
                ? owed > 0 ? t("D'aquesta despesa en falten {import} per cobrar.", { import: money(owed) }) : t("Aquesta despesa ja estava saldada.")
                : owed > 0 ? t("Abans d'aquest cobrament et devia {import}.", { import: money(owed) }) : t("Ara mateix no et deu res.")}
              {!mixed && owed < tx.amount ? " " + t("Si una part és un regal o un altre ingrés, separa-la a sota.") : ""}
            </p>
          )}
          {type === "cobrament" && !out && (
            <label class="switch">
              <input type="checkbox" checked={mixed} onChange={(e) => setMixed(e.currentTarget.checked)} />
              <span>{t("Només una part és per tornar deute")}</span>
            </label>
          )}
          {type === "cobrament" && mixed && !out && (
            <div class="sharebox">
              <label class="field inline">
                <span>{t("Part que torna deute ({moneda})", { moneda: symbol() })}</span>
                <input inputMode="decimal" placeholder={owed ? amountText(Math.min(owed, tx.amount)) : amountText(0)} value={debt} onInput={(e) => setDebt(e.currentTarget.value)} />
              </label>
              <label class="field">
                <span>{t("La resta és un ingrés de")}</span>
                <CategorySelect block="ingres" value={restCat} onChange={setRestCat} />
              </label>
              {debtCents !== null && !isNaN(debtCents) && debtCents > 0 && debtCents < tx.amount && (
                <p class="muted small">{t("Deute: {deute} · Ingrés: {ingres}", { deute: money(debtCents), ingres: money(tx.amount - debtCents) })}</p>
              )}
            </div>
          )}
        </div>
      )}

      {type === "despesa" && out && (
        <div class="field">
          <label class="switch">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.currentTarget.checked)} />
            <span>{t("Compartir · me'n tornaran una part")}</span>
          </label>
          {shared && (
            <div class="sharebox">
              <div class="seg">
                <button type="button" class={shareKind === "amics" ? "on" : ""} onClick={() => setShareKind("amics")}>{t("Amics, sense noms")}</button>
                <button type="button" class={shareKind === "persones" ? "on" : ""} onClick={() => setShareKind("persones")}>{t("Persones concretes")}</button>
              </div>
              {shareKind === "amics" && (
                <>
                  <label class="field inline">
                    <span>{t("Quants éreu, tu inclòs")}</span>
                    <input inputMode="numeric" placeholder="2" value={nPeople} onInput={(e) => setNPeople(e.currentTarget.value)} />
                  </label>
                  <label class="field inline">
                    <span>{t("La meva part ({moneda})", { moneda: symbol() })}</span>
                    <input inputMode="decimal" placeholder={amountText(Math.round(Math.abs(tx.amount) / nShare))} value={mine} onInput={(e) => setMine(e.currentTarget.value)} />
                  </label>
                  {(() => {
                    const own = mine.trim() ? parseEuros(mine) : Math.round(Math.abs(tx.amount) / nShare);
                    return isNaN(own) ? null : <p class="muted small">{t("Teu: {teu} · A cobrar dels amics: {amics}. Quan t'arribin els pagaments, marca'ls com a cobrament d'aquesta despesa.", { teu: money(own), amics: money(Math.abs(tx.amount) - own) })}</p>;
                  })()}
                </>
              )}
              {shareKind === "persones" && <>
              <div class="seg">
                <button type="button" class={mode === "part" ? "on" : ""} onClick={() => setMode("part")}>{t("Una part és meva")}</button>
                <button type="button" class={mode === "tot" ? "on" : ""} onClick={() => setMode("tot")}>{t("Tot és d'altres")}</button>
              </div>
              <PeoplePicker value={people} onChange={setPeople} multi />
              {mode === "part" && (
                <label class="field inline">
                  <span>{t("La meva part ({moneda})", { moneda: symbol() })}</span>
                  <input inputMode="decimal" placeholder={people.length ? amountText(Math.round(Math.abs(tx.amount) / (people.length + 1))) : t("a parts iguals")} value={mine} onInput={(e) => setMine(e.currentTarget.value)} />
                </label>
              )}
              {people.length > 0 && (
                <p class="muted small">
                  {mode === "tot" || ownPreview === null
                    ? t("Tot ({import}) a recuperar.", { import: money(Math.abs(tx.amount)) })
                    : isNaN(ownPreview) ? "" : t("Teu: {teu} · A recuperar: {altres}", { teu: money(ownPreview), altres: money(Math.abs(tx.amount) - ownPreview) })}
                </p>
              )}
              </>}
            </div>
          )}
        </div>
      )}

      <label class="field">
        <span>{t("Mes en què compta")}</span>
        <MonthPicker value={month} onChange={setMonth} realMonth={tx.date.slice(0, 7)} />
      </label>

      <label class="field">
        <span>{t("Nota")}</span>
        <input value={note} placeholder={t("Opcional")} onInput={(e) => setNote(e.currentTarget.value)} />
      </label>

      {tx.merchant && tx.merchant !== "Bizum: -" && !shared && !mixed && !pot && (
        <label class="switch">
          <input type="checkbox" checked={rule} onChange={(e) => setRule(e.currentTarget.checked)} />
          <span>{t("Fes-ho sempre així amb «{nom}»", { nom: tx.merchant })}</span>
        </label>
      )}

      {err && <p class="error">{err}</p>}
      <button class="btn primary wide" disabled={busy} onClick={save}>{tx.reviewed ? t("Desar") : t("Desar i confirmar")}</button>
      {tx.account_kind === "manual" && <button class="btn danger wide" onClick={remove}>{t("Esborrar")}</button>}
    </Sheet>
  );
}

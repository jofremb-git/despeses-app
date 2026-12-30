import { useEffect, useRef, useState } from "preact/hooks";
import { api, type AllocType } from "./api";
import { useApp } from "./ctx";
import { desa } from "./cua";
import { decimal, hasCents, money, dayLabel, monthLabel, parseEuros, shiftMonth, today, withSymbol } from "./fmt";
import { GroupIcon, iconOf } from "./groupicon";
import { groupsOf } from "./groups";
import { accKind, BankIcon } from "./ui";
import { PeoplePicker, Sheet } from "./fitxa";
import { RefundPicker, type RefundChoice } from "./reemborsar";
import { lower, msg, t } from "./idioma";

// Full del botó + (des. 2026): import gran amb teclat propi (no surt el de l'iPhone), el tipus amb
// el seu color i signe, i categoria, compte i data en tres targetes que obren el seu full.

// Reemborsament: et tornen en efectiu una despesa teva (p. ex. un regal que vas pagar tu).
type Kind = "despesa" | "ingres" | "inversio" | "recuperar" | "cobrament" | "reemborsament";
const KINDS: { k: Kind; label: string; sign: string }[] = [
  { k: "despesa", label: msg("Despesa"), sign: "−" },
  { k: "ingres", label: msg("Ingrés"), sign: "+" },
  { k: "inversio", label: msg("Inversió"), sign: "→" },
  { k: "recuperar", label: msg("Deute"), sign: "" },
  { k: "cobrament", label: msg("Cobrament"), sign: "" },
  { k: "reemborsament", label: msg("Reemborsament"), sign: "↩" },
];
const GROUP = "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a6 6 0 0 1 12 0M17 11a3 3 0 1 0 0-6M22 21a5 5 0 0 0-5-5";
const CAL = "M4 6h16v14H4zM4 10h16M9 3v4M15 3v4";
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"];
const SIGN: Record<Kind, string> = { despesa: "− ", recuperar: "− ", ingres: "+ ", cobrament: "+ ", reemborsament: "+ ", inversio: "" };
const blockOf = (k: Kind) => (k === "despesa" || k === "ingres" || k === "inversio" ? k : null);
const isPerson = (k: Kind) => k === "recuperar" || k === "cobrament";
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

interface Pick { category_id: number; tag: string | null }

export function AltaManual({ onClose }: { onClose: (saved: boolean) => void }) {
  const { cat, toast, reloadCatalog } = useApp();
  const manual = cat!.accounts.filter((a) => a.kind === "manual" && a.active);
  // Compte per defecte segons el tipus: les inversions van al compte d'inversió. Si el tries a mà, es queda.
  // Un reemborsament a mà sol ser en efectiu (els Bizums ja arriben del banc).
  const defaultAcc = (k: Kind) => (k === "inversio" ? manual.find((a) => accKind(a) === "investment")
    : k === "reemborsament" ? manual.find((a) => accKind(a) === "cash") : undefined)?.id ?? manual[0]?.id ?? 0;
  const [account, setAccount] = useState<number>(defaultAcc("despesa"));
  const accChosen = useRef(false);
  const [kind, setKind] = useState<Kind>("despesa");
  const [amount, setAmount] = useState("");
  const [desc, setDesc] = useState("");
  const [pick, setPick] = useState<Pick | null>(null);
  const [person, setPerson] = useState<number | null>(null);
  const [refund, setRefund] = useState<RefundChoice | null>(null);
  const [date, setDate] = useState(today());
  const [sub, setSub] = useState<"cat" | "acc" | "date" | null>(null);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<(() => void) | null>(null);

  /** L'import tal com es veu: per dins, el decimal sempre és una coma. */
  const shown = amount.replace(",", decimal());

  const press = (k: string) => {
    setAmount((a) => {
      if (k === "⌫") return a.slice(0, -1);
      if (k === ",") return a.includes(",") || !hasCents() ? a : (a || "0") + ",";
      if (/,\d\d$/.test(a) || a.replace(",", "").length >= 7) return a;
      return a === "0" ? k : a + k;
    });
  };
  const setType = (k: Kind) => { setKind(k); setPick(null); setPerson(null); setRefund(null); if (!accChosen.current) setAccount(defaultAcc(k)); };

  const chosenCat = pick ? cat!.categories.find((c) => c.id === pick.category_id) : undefined;
  const personName = person ? cat!.people.find((p) => p.id === person)?.name : undefined;
  const t0 = today();
  const dateText = date === t0 ? t("Avui") : date === addDays(t0, -1) ? t("Ahir") : date === addDays(t0, 1) ? t("Demà") : dayLabel(date);
  const acc = manual.find((a) => a.id === account);
  const refundCat = refund ? cat!.categories.find((c) => c.id === refund.category_id) : undefined;
  const word = isPerson(kind) ? t("Persona") : kind === "inversio" ? t("Inversió") : kind === "ingres" ? t("Tipus") : kind === "reemborsament" ? t("És de") : t("Categoria");
  const value = isPerson(kind) ? personName
    : kind === "reemborsament" ? (refund ? refund.ref_merchant?.replace(/^bizum:\s*/i, "") || (refundCat ? (refund.tag ? `${refundCat.name} · ${refund.tag}` : refundCat.name) : undefined) : undefined)
    : chosenCat ? (pick!.tag ? `${chosenCat.name} · ${pick!.tag}` : chosenCat.name) : undefined;
  const cents = parseEuros(amount);
  const ready = !!cents && !isNaN(cents);

  // Teclat físic (ordinador o iPad amb teclat): xifres, coma o punt, esborrar i Retorn per afegir.
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (sub) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const k = /^[0-9]$/.test(e.key) ? e.key : e.key === "," || e.key === "." || e.key === "Decimal" ? "," : e.key === "Backspace" || e.key === "Delete" ? "⌫" : null;
      if (k) { e.preventDefault(); press(k); return; }
      if (e.key === "Enter" && !(t && t.tagName === "BUTTON")) { e.preventDefault(); saveRef.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sub]);

  const save = async () => {
    if (!ready || busy) return;
    if ((isPerson(kind) && !person) || (kind === "reemborsament" && !refund)) { setSub("cat"); return; }
    setBusy(true);
    try {
      const block = blockOf(kind);
      if (kind === "reemborsament") {
        await desa({
          method: "POST", path: "/moviments", what: `${refund!.ref_merchant || t("Reemborsament")} · ${money(Math.abs(cents))}`,
          body: {
            account_id: account, date, amount: Math.abs(cents), description: desc.trim() || (refund!.ref_merchant ? t("Reemborsament: {nom}", { nom: refund!.ref_merchant }) : t("Reemborsament")), type: "despesa", reemborsament: true,
            category_id: refund!.category_id, tag: refund!.tag, month: refund!.month, ref_tx_id: refund!.ref_tx_id, person_id: null,
          },
        });
        toast(t("Afegit"));
        onClose(true);
        return;
      }
      await desa({
        method: "POST", path: "/moviments", what: `${desc.trim() || cat!.categories.find((k) => k.id === pick?.category_id)?.name || t("Moviment")} · ${money(Math.abs(cents))}`,
        body: {
          account_id: account, date, amount: Math.abs(cents), description: desc.trim(), type: kind as AllocType,
          category_id: block ? pick?.category_id ?? null : null, person_id: isPerson(kind) ? person : null, tag: block ? pick?.tag ?? null : null,
        },
      });
      toast(t("Afegit"));
      onClose(true);
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  saveRef.current = save;

  return (
    <Sheet title={t("Nou moviment")} closeRef={closeRef} onClose={() => onClose(false)}>
      <div class={`afegir k-${kind}`}>
        <div class="aftypes" role="group" aria-label={t("Tipus")}>
          {KINDS.map((x) => (
            <button type="button" class={`k-${x.k} ${kind === x.k ? "on" : ""}`} aria-pressed={kind === x.k} onClick={() => setType(x.k)}>
              <span class="afsign" aria-hidden="true">{x.sign || <svg viewBox="0 0 24 24"><path d={GROUP} /></svg>}</span>
              {t(x.label)}
            </button>
          ))}
        </div>
        <div class={`afamount ${amount ? "" : "empty"}`} aria-live="polite">
          {SIGN[kind]}{withSymbol(shown || "0")}
        </div>
        <input class="afdesc" name="concepte" autoComplete="off" autoCorrect="on" enterKeyHint="done" placeholder={t("Concepte")} value={desc} onInput={(e) => setDesc(e.currentTarget.value)} />
        <div class="afcards">
          <button type="button" onClick={() => setSub("cat")}>
            {isPerson(kind)
              ? <span class="aficon person"><svg viewBox="0 0 24 24"><path d={GROUP} /></svg></span>
              : kind === "reemborsament" ? <GroupIcon icon={iconOf(refundCat)} size={30} />
              : <GroupIcon icon={iconOf(chosenCat)} size={30} />}
            <span class="afct"><small>{word}</small><b class={value ? "" : "muted"}>{value ?? t("Tria-la")}</b></span>
          </button>
          <button type="button" onClick={() => setSub("acc")}>
            {acc ? <BankIcon accountId={acc.id} size={30} /> : <span class="aficon" />}
            <span class="afct"><small>{t("Compte")}</small><b>{acc?.name ?? "—"}</b></span>
          </button>
          <button type="button" onClick={() => setSub("date")}>
            <span class="aficon"><svg viewBox="0 0 24 24"><path d={CAL} /></svg></span>
            <span class="afct"><small>{t("Data")}</small><b>{dateText}</b></span>
          </button>
        </div>
        <div class="afkeys">
          {KEYS.map((k) => (
            <button type="button" aria-label={k === "⌫" ? t("Esborrar") : k === "," ? decimal() : k} onPointerDown={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); press(k); }} onClick={(e) => { if (e.detail === 0) press(k); }}>
              {k === "⌫" ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h11v14H9l-6-7zM12 9l5 6M17 9l-5 6" /></svg> : k === "," ? decimal() : k}
            </button>
          ))}
        </div>
        <button type="button" class="btn primary wide afadd" disabled={!ready || busy} onClick={save}>{ready ? t("Afegir {import}", { import: withSymbol(shown) }) : t("Afegir")}</button>
      </div>

      {sub === "cat" && kind === "reemborsament" && (
        <RefundPicker amount={ready ? Math.abs(cents) : 0} date={date} title={t("De què te'l tornen?")} current={refund}
          onPick={(r) => { setRefund(r); setSub(null); }} onClose={() => setSub(null)} />
      )}
      {sub === "cat" && kind !== "reemborsament" && (isPerson(kind)
        ? <PersonSheet value={person} onPick={(id) => { setPerson(id); setSub(null); }} onClose={() => setSub(null)} />
        : <CatSheet block={blockOf(kind)!} value={pick} onPick={(p) => { setPick(p); setSub(null); }} onClose={() => setSub(null)} />)}
      {sub === "acc" && <AccSheet value={account} onPick={(id) => { accChosen.current = true; setAccount(id); setSub(null); }} onClose={() => setSub(null)} />}
      {sub === "date" && <DateSheet value={date} onPick={(d) => { setDate(d); setSub(null); }} onClose={() => setSub(null)} />}
    </Sheet>
  );
}

/** Un full petit que es tanca en triar: primer baixa (com en lliscar-lo) i després es desa la tria. */
function useChoose<T>(onPick: (v: T) => void) {
  const closeRef = useRef<(() => void) | null>(null);
  const chosen = useRef<{ v: T } | null>(null);
  const [picked, setPicked] = useState<{ v: T } | null>(null);
  const choose = (v: T) => {
    if (chosen.current) return;
    chosen.current = { v };
    setPicked({ v });
    closeRef.current ? closeRef.current() : onPick(v);
  };
  const onClose = (fallback: () => void) => () => (chosen.current ? onPick(chosen.current.v) : fallback());
  return { closeRef, choose, picked, onClose };
}

function CatSheet({ block, value, onPick, onClose }: { block: "despesa" | "ingres" | "inversio"; value: Pick | null; onPick: (p: Pick) => void; onClose: () => void }) {
  const { cat } = useApp();
  const { closeRef, choose, picked, onClose: close } = useChoose<Pick>(onPick);
  const sel = picked?.v ?? value;
  const [newTag, setNewTag] = useState<{ id: number; text: string } | null>(null);
  const isOn = (id: number, tag: string | null) => !!sel && sel.category_id === id && (sel.tag ?? null) === tag;
  const chip = (text: string, id: number, tag: string | null, icon?: string) => (
    <button type="button" class={`pick ${isOn(id, tag) ? "on" : ""} ${icon ? "withicon" : ""}`} onClick={() => choose({ category_id: id, tag })}>
      {icon && <GroupIcon icon={icon} size={24} />}{text}
    </button>
  );
  const title = block === "despesa" ? t("Tria la categoria") : block === "ingres" ? t("Tria el tipus d'ingrés") : t("Tria la inversió");
  return (
    <Sheet title={title} closeRef={closeRef} onClose={close(onClose)}>
      <div class="pgroups">
        {groupsOf(cat!.categories, block).map((g) => {
          const single = g.cats.length === 1 && g.cats[0].name === g.name && !g.cats[0].tag_label;
          return (
            <div class={`pgroup ${single ? "inline" : ""}`}>
              {!single && <span class="pgname">{block !== "ingres" && <GroupIcon icon={g.icon} size={24} />}{g.name}</span>}
              <div class="chips">
                {g.cats.flatMap((c) => {
                  if (!c.tag_label) return [chip(c.name, c.id, null, single ? g.icon : undefined)];
                  const tags = (cat!.tags ?? []).filter((x) => x.category_id === c.id).slice(0, 8);
                  return [
                    ...tags.map((x) => chip(x.tag, c.id, x.tag)),
                    chip(t("Sense {etiqueta}", { etiqueta: lower(c.tag_label) }), c.id, null),
                    newTag?.id === c.id ? (
                      <span class="newperson">
                        <input autoFocus autoComplete="off" maxLength={40} placeholder={c.tag_label} value={newTag.text}
                          onInput={(e) => setNewTag({ id: c.id, text: e.currentTarget.value })}
                          onKeyDown={(e) => { if (e.key === "Enter" && newTag.text.trim()) { e.preventDefault(); choose({ category_id: c.id, tag: newTag.text.trim() }); } }} />
                        <button type="button" class="pick on" disabled={!newTag.text.trim()} onClick={() => choose({ category_id: c.id, tag: newTag.text.trim() })}>{t("Afegir")}</button>
                      </span>
                    ) : <button type="button" class="pick addperson" onClick={() => setNewTag({ id: c.id, text: "" })}>+ {c.tag_label}</button>,
                  ];
                })}
              </div>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}

function PersonSheet({ value, onPick, onClose }: { value: number | null; onPick: (id: number) => void; onClose: () => void }) {
  const { closeRef, choose, picked, onClose: close } = useChoose<number>(onPick);
  const sel = picked?.v ?? value;
  return (
    <Sheet title={t("Qui?")} closeRef={closeRef} onClose={close(onClose)}>
      <PeoplePicker value={sel ? [sel] : []} multi={false} onChange={(v) => v[0] && choose(v[0])} />
    </Sheet>
  );
}

function AccSheet({ value, onPick, onClose }: { value: number; onPick: (id: number) => void; onClose: () => void }) {
  const { cat } = useApp();
  const { closeRef, choose, picked, onClose: close } = useChoose<number>(onPick);
  const sel = picked?.v ?? value;
  const manual = cat!.accounts.filter((a) => a.kind === "manual" && a.active);
  return (
    <Sheet title={t("Compte")} closeRef={closeRef} onClose={close(onClose)}>
      <div class="card afacc">
        {manual.map((a) => (
          <button type="button" aria-pressed={sel === a.id} onClick={() => choose(a.id)}>
            <BankIcon accountId={a.id} size={40} />
            <span class="afct"><b>{a.name}</b><small>{accKind(a) === "meal_card" && cat!.config?.drecera !== false ? t("Per la drecera d'Apple Pay") : t("Moviments entrats a mà")}</small></span>
            <svg class={`afchk ${sel === a.id ? "on" : ""}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

const WD = ["dl", "dt", "dc", "dj", "dv", "ds", "dg"];
/** Calendari: qualsevol dia, passat o futur. La data triada és la que compta per al moviment. */
function DateSheet({ value, onPick, onClose }: { value: string; onPick: (d: string) => void; onClose: () => void }) {
  const { closeRef, choose, picked, onClose: close } = useChoose<string>(onPick);
  const sel = picked?.v ?? value;
  const [month, setMonth] = useState(value.slice(0, 7));
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const t0 = today();
  return (
    <Sheet title={t("Data")} closeRef={closeRef} onClose={close(onClose)}>
      <div class="card afcal">
        <div class="afcalhead">
          <button type="button" class="afnav" aria-label={t("Mes anterior")} onClick={() => setMonth(shiftMonth(month, -1))}><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6" /></svg></button>
          <b>{monthLabel(month)}</b>
          <button type="button" class="afnav" aria-label={t("Mes següent")} onClick={() => setMonth(shiftMonth(month, 1))}><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></svg></button>
        </div>
        <div class="afwd" aria-hidden="true">{WD.map((d) => <span>{d}</span>)}</div>
        <div class="afdays">
          {Array.from({ length: lead }, () => <span />)}
          {Array.from({ length: days }, (_, i) => {
            const d = `${month}-${String(i + 1).padStart(2, "0")}`;
            return <button type="button" class={`${d === sel ? "on" : ""} ${d === t0 ? "today" : ""}`} aria-pressed={d === sel} aria-label={dayLabel(d)} onClick={() => choose(d)}>{i + 1}</button>;
          })}
        </div>
      </div>
    </Sheet>
  );
}

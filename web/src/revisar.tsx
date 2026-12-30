import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Allocation, type AllocType, type Pot, type Tx } from "./api";
import { useApiData } from "./cache";
import { useApp } from "./ctx";
import { whatOf } from "./canvis";
import { desa, onCua } from "./cua";
import { Sheet } from "./fitxa";
import { BY_LABEL, dayLabel, dayLong, money, monthInText } from "./fmt";
import { BankIcon } from "./ui";
import { Skeleton, useAllocLabel } from "./screens";
import { catLabel, groupsOf } from "./groups";
import { GroupIcon, iconOf } from "./groupicon";
import { Avatar, Repartir, SplitPie } from "./repartir";
import { passed, useSwipeItem } from "./swipe";
import { RefundPicker, type RefundChoice } from "./reemborsar";
import { lower, msg, t, tn } from "./idioma";

// ---------- Revisar ----------
// Una llista de targetes. Cada una diu si és Despesa o Deute (o Ingrés, Cobrament o Reemborsament,
// si entren diners) i porta una sola proposta. Lliscar-la cap a la dreta la confirma; cap a l'esquerra, la reparteix;
// tocar-la obre totes les opcions.
// Triar una opció ja confirma la targeta: el full es tanca i la targeta es plega al seu lloc
// (amb «Desfer»), sense que la llista salti.

// Reemborsament: et tornen una despesa teva (es desa com una despesa en positiu, vegeu reemborsar.tsx).
type Kind = "despesa" | "recuperar" | "ingres" | "cobrament" | "reemborsament";
const KIND_LABEL: Record<Kind, string> = { despesa: msg("Despesa"), recuperar: msg("Deute"), ingres: msg("Ingrés"), cobrament: msg("Cobrament"), reemborsament: msg("Reemborsament") };
const kindsFor = (tx: Tx): Kind[] => (tx.amount > 0 ? ["ingres", "cobrament", "reemborsament"] : ["despesa", "recuperar"]);
/** El tipus de la targeta per a una imputació: una despesa en positiu és un reemborsament. */
const kindOfAlloc = (a: Allocation): Kind | null =>
  a.type === "despesa" && a.amount > 0 ? "reemborsament" : (["despesa", "recuperar", "ingres", "cobrament"] as string[]).includes(a.type) ? (a.type as Kind) : null;

/** Una opció del full: en què queda el moviment. */
interface Choice {
  type: Kind; category_id?: number | null; person_id?: number | null; ref_tx_id?: number | null; tag?: string | null; label: string;
  /** Reemborsament: mes on compta i la despesa que et tornen. */
  month?: string; ref_merchant?: string | null; ref_date?: string | null;
}

/** La proposta actual d'un moviment, si és d'una sola part i d'un dels cinc tipus. */
function currentChoice(tx: Tx): Choice | null {
  const a = tx.allocations;
  if (a.length !== 1) return null;
  const x = a[0];
  const k = kindOfAlloc(x);
  if (!k) return null;
  if (k === "reemborsament") {
    return x.category_id ? { type: k, category_id: x.category_id, tag: x.tag ?? null, ref_tx_id: x.ref_tx_id ?? null, month: x.month, ref_merchant: x.ref_merchant, ref_date: x.ref_date, label: "" } : null;
  }
  if (x.type === "despesa" || x.type === "ingres") return x.category_id ? { type: x.type as Kind, category_id: x.category_id, tag: x.tag ?? null, label: "" } : null;
  if (x.type === "recuperar") return x.person_id ? { type: "recuperar", person_id: x.person_id, label: "" } : null;
  return x.person_id || x.ref_tx_id ? { type: "cobrament", person_id: x.person_id, ref_tx_id: x.ref_tx_id ?? null, label: "" } : null;
}

const SUGGEST_WHY: Record<string, string> = {
  regla: msg("Per una regla teva"),
  historial: msg("Com l'última vegada"),
  tipus: msg("Pel text del concepte"),
  banc: msg("Segons el banc"),
  manual: msg("Alta manual"),
  reemborsament: msg("Pel mateix import"),
};

/** El servidor el desa en català: «Pagat amb BBVA el 3/12». */
const rebuigText = (s: string) => { const m = s.match(/^Pagat amb (.+) el (\d+)\/(\d+)$/); return m ? t("Pagat amb {nom} el {data}", { nom: m[1], data: dayLabel(`2024-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}`) }) : s; };

/** Per què l'app proposa el que proposa. */
const why = (tx: Tx) => t(SUGGEST_WHY[tx.suggested_by ?? ""] ?? BY_LABEL[tx.suggested_by ?? "cap"] ?? "");

/** Subtítol d'un reemborsament: de quina despesa és i, si no és el mes del moviment, on compta. */
function refundSub(tx: Tx, c: Choice): string {
  const parts: string[] = [];
  if (c.ref_tx_id) parts.push(c.ref_date ? t("De {nom} del {data}", { nom: c.ref_merchant || t("la despesa"), data: dayLabel(c.ref_date) }) : t("De {nom}", { nom: c.ref_merchant || t("la despesa") }));
  else parts.push(why(tx));
  if (c.month && c.month !== tx.date.slice(0, 7)) parts.push(t("compta a {mes}", { mes: monthInText(c.month) }));
  return parts.join(" · ");
}

export function Revisar() {
  const { cat, openTx, version, toast } = useApp();
  const { data: all } = useApiData<Tx[]>("/moviments?revisar=1", [version]);
  const { data: pots } = useApiData<Pot[]>("/compartides", [version]);
  const label = useAllocLabel();
  // Confirmats en aquesta visita: queden plegats a la llista, amb «Desfer».
  const [rep, setRep] = useState<{ tx: Tx; person?: number | null } | null>(null);
  const [done, setDone] = useState<{ tx: Tx; label: string; h?: number }[]>([]);
  // Els confirmats ja no són targetes, encara que el canvi s'estigui enviant. Si el servidor el rebutja, tornen.
  const txs = useMemo(() => {
    const list = all?.filter((t) => !done.some((d) => d.tx.id === t.id));
    // Mentre el full es tanca, la targeta s'hi queda: es plega després, sense que la llista salti.
    return list && rep && !list.some((t) => t.id === rep.tx.id) ? [...list, rep.tx] : list;
  }, [all, done, rep]);
  useEffect(() => onCua((e) => {
    const ids: number[] = e.type === "desat" ? e.res.saltats ?? []
      : e.type === "rebutjat" ? (e.op.body as { ids?: number[] } | undefined)?.ids ?? [Number(e.op.path.split("/")[2])] : [];
    if (!ids.length) return;
    setDone((d) => d.filter((x) => !ids.includes(x.tx.id)));
  }), []);
  const cards = useRef(new Map<number, HTMLElement>());
  const order = useRef<number[]>([]);
  // Desfer: la targeta torna a créixer des de la fila plegada (sense que la resta salti de cop).
  const grow = useRef<{ id: number; from?: number } | null>(null);
  useLayoutEffect(() => {
    const g = grow.current;
    if (!g) return;
    grow.current = null;
    const el = cards.current.get(g.id);
    if (!el || !g.from || !el.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.style.overflow = "hidden";
    el.animate(
      [{ height: `${g.from}px`, opacity: 0.3 }, { height: `${el.offsetHeight}px`, opacity: 1 }],
      { duration: 280, easing: "cubic-bezier(.2,.9,.3,1)" },
    ).onfinish = () => { el.style.overflow = ""; };
  });
  const heightOf = (id: number) => cards.current.get(id)?.offsetHeight;
  // Tipus triat a mà a cada targeta abans de triar la categoria.
  const [kindOf, setKindOf] = useState<Record<number, Kind>>({});
  const [picker, setPicker] = useState<{ tx: Tx; kind: Kind } | null>(null);
  // Despeses (negatius): persona tocada a la targeta. null = és meva (despesa); un id = deute amb aquella persona.
  const [personOf, setPersonOf] = useState<Record<number, number | null>>({});
  const pinned = useMemo(() => cat!.people.filter((p) => p.pinned), [cat]);

  const catById = useMemo(() => new Map(cat!.categories.map((c) => [c.id, c])), [cat]);
  const personName = useMemo(() => new Map(cat!.people.map((p) => [p.id, p.name])), [cat]);
  /** Títol i subtítol de la proposta d'una targeta: la categoria en gran, el grup a sota. */
  const choiceParts = (c: Choice): [string, string | null] => {
    if (c.type === "despesa" || c.type === "ingres" || c.type === "reemborsament") {
      const k = catById.get(c.category_id!);
      if (!k) return ["?", null];
      return [c.tag ? `${k.name} · ${c.tag}` : k.name, k.grp && k.grp !== k.name ? k.grp : null];
    }
    return [choiceLabel(c), null];
  };
  const choiceLabel = (c: Choice) => {
    if (c.type === "despesa" || c.type === "ingres" || c.type === "reemborsament") return catLabel(catById.get(c.category_id!)) + (c.tag ? ` · ${c.tag}` : "");
    if (c.type === "recuperar") return t("A recuperar · {nom}", { nom: personName.get(c.person_id!) ?? "?" });
    if (c.person_id) return t("Cobrament · {nom}", { nom: personName.get(c.person_id) ?? "?" });
    const p = (pots ?? []).find((x) => x.id === c.ref_tx_id);
    return t("Cobrament · {nom}", { nom: p?.merchant ?? t("compartida") });
  };

  if (!txs) return <Skeleton />;

  // Ordre de la llista en aquesta visita: els moviments nous s'afegeixen al final.
  for (const t of txs) if (!order.current.includes(t.id)) order.current.push(t.id);
  const pos = (id: number) => order.current.indexOf(id);

  // Pagament de la drecera d'Apple Pay que el datàfon va rebutjar: no existeix, s'esborra.
  const declined = async (tx: Tx) => {
    try { await desa({ method: "DELETE", path: `/moviments/${tx.id}`, what: t("Esborrar {nom}", { nom: whatOf(tx) }) }); } catch (e) { toast((e as Error).message); }
  };

  /** El que es confirma és el que es veu a cada targeta, encara que al servidor la proposta canviï mentrestant. */
  const seen = (list: Tx[]) => ({ ids: list.map((t) => t.id), vist: list.map((t) => ({
    id: t.id, allocations: t.allocations.map(({ type, amount, month, category_id, person_id, ref_tx_id, tag }) => ({ type, amount, month, category_id, person_id, ref_tx_id, tag })),
  })) });

  /** Desa una opció (o confirma la proposta, si `c` és null) i plega la targeta. */
  const confirm = async (tx: Tx, c: Choice | null) => {
    // A la fila plegada, només la categoria triada (el grup ja es veia a la targeta).
    const cc = c ?? currentChoice(tx);
    const shown = cc ? choiceParts(cc)[0] : label(tx);
    const h = heightOf(tx.id);
    try {
      if (!c) await desa({ method: "POST", path: "/revisar/confirmar", body: seen([tx]), what: whatOf(tx) });
      else {
        // Un reemborsament compta al mes que diu (el de la despesa); la resta, al mes que ja tenia
        // (si abans era un reemborsament proposat, torna al mes del moviment).
        const prev = tx.allocations[0];
        const month = c.type === "reemborsament" ? c.month ?? tx.date.slice(0, 7)
          : prev && kindOfAlloc(prev) !== "reemborsament" ? prev.month : tx.date.slice(0, 7);
        const alloc: Allocation = {
          type: (c.type === "reemborsament" ? "despesa" : c.type) as AllocType, amount: tx.amount, month,
          category_id: c.category_id ?? null, person_id: c.person_id ?? null, ref_tx_id: c.ref_tx_id ?? null, tag: c.tag ?? null,
        };
        await desa({ method: "PUT", path: `/moviments/${tx.id}`, body: { allocations: [alloc], reviewed: true }, what: whatOf(tx) });
      }
      // Escrit al mòbil: ara sí que es plega (al mateix fotograma que marxa la targeta).
      setDone((d) => [{ tx, label: shown, h }, ...d]);
    } catch (e) { toast((e as Error).message); }
  };

  /** Torna la targeta a la llista tal com era. */
  const undo = async (tx: Tx, from?: number) => {
    try {
      // Si la proposta d'abans estava incompleta (p. ex. un cobrament sense qui), torna només a pendent.
      const incomplete = tx.allocations.some((a) => a.type === "cobrament" && !a.person_id && !a.ref_tx_id);
      await desa({ method: "PUT", path: `/moviments/${tx.id}`, body: incomplete ? { reviewed: false } : { allocations: tx.allocations, reviewed: false }, what: t("Desfer {nom}", { nom: whatOf(tx) }), tx });
      grow.current = { id: tx.id, from };
      setDone((d) => d.filter((x) => x.tx.id !== tx.id));
    } catch (e) { toast((e as Error).message); }
  };

  /** La targeta d'una despesa és ara un deute (per la persona tocada o per la proposta)? */
  const isDeute = (tx: Tx) => {
    if (tx.amount >= 0) return false;
    if (tx.id in personOf) return personOf[tx.id] !== null;
    if (tx.allocations.length > 1) return tx.allocations.some((a) => a.type === "recuperar");
    const cur = currentChoice(tx);
    const t0 = tx.allocations.length === 1 ? kindOfAlloc(tx.allocations[0]) : null;
    return (kindOf[tx.id] ?? cur?.type ?? t0) === "recuperar";
  };

  const sure = txs.filter((t) => t.confidence >= 0.8 && currentChoice(t));
  const confirmSure = async () => {
    const ids = sure.map((t) => t.id);
    const hs = new Map(ids.map((id) => [id, heightOf(id)]));
    const rows = sure.map((t) => { const cc = currentChoice(t); return { tx: t, label: cc ? choiceParts(cc)[0] : label(t), h: hs.get(t.id) }; });
    try {
      await desa({ method: "POST", path: "/revisar/confirmar", body: seen(sure), what: tn(ids.length, "Confirmar {n} moviment", "Confirmar {n} moviments") });
      setDone((d) => [...rows, ...d]);
      toast(tn(ids.length, "{n} moviment confirmat", "{n} moviments confirmats"));
    } catch (e) { toast((e as Error).message); }
  };

  return (
    <>
      <header class="head"><h1>{t("Revisar")}</h1><span class={`rcount ${txs.length ? "" : "zero"}`} aria-label={tn(txs.length, "{n} pendent", "{n} pendents")}>{txs.length}</span></header>
      {sure.length > 1 && (
        <button class="btn wide soft" onClick={confirmSure}>{t("Confirmar d'un cop les {n} propostes segures", { n: sure.length })}</button>
      )}
      {txs.length === 0 && done.length === 0 && <p class="empty">{t("Tot revisat. Els moviments nous arribaran amb la propera sincronització.")}</p>}
      <div class="rcards">
        {[...txs.map((tx) => ({ tx, d: null as null | (typeof done)[number] })), ...done.map((d) => ({ tx: d.tx, d }))]
          // L'ordre en què han arribat (el del servidor): cada targeta queda al seu lloc encara que es confirmi o es desfaci.
          .sort((a, b) => pos(a.tx.id) - pos(b.tx.id))
          .map(({ tx, d }) => {
          if (d) return <DoneRow key={`d${tx.id}`} tx={tx} label={d.label} from={d.h} onUndo={(h) => undo(tx, h)} />;
          const cur = currentChoice(tx);
          const split = tx.allocations.length > 1 || (!cur && tx.allocations.length === 1 && !kindOfAlloc(tx.allocations[0]));
          const t0 = tx.allocations.length === 1 ? kindOfAlloc(tx.allocations[0]) : null;
          const kind = kindOf[tx.id] ?? cur?.type ?? (t0 && kindsFor(tx).includes(t0) ? t0 : kindsFor(tx)[0]);
          const shown = cur && cur.type === kind ? cur : null;
          // Què fa lliscar la targeta: → confirma la proposta (o, si no n'hi ha, obre on triar-la); ← reparteix.
          let right: { pick: boolean; run: () => unknown };
          if (split) right = { pick: false, run: () => confirm(tx, null) };
          else if (tx.amount < 0) {
            const touched = tx.id in personOf;
            const curPerson = cur?.type === "recuperar" ? cur.person_id ?? null : null;
            const deute = touched ? personOf[tx.id] !== null : kind === "recuperar";
            const person = touched ? personOf[tx.id] : deute ? curPerson : null;
            const pending: Choice | null = touched && person ? { type: "recuperar", person_id: person, label: "" } : null;
            const desp = !deute && cur?.type === "despesa" ? cur : null;
            if (deute) right = person ? { pick: false, run: () => confirm(tx, pending) } : { pick: true, run: () => setRep({ tx }) };
            else right = desp ? { pick: false, run: () => confirm(tx, null) } : { pick: true, run: () => setPicker({ tx, kind: "despesa" }) };
          } else right = shown ? { pick: false, run: () => confirm(tx, null) } : { pick: true, run: () => setPicker({ tx, kind }) };
          const left = tx.amount < 0 ? () => setRep({ tx }) : null;
          return (
            <SwipeCard key={`c${tx.id}`} right={right} onLeft={left} ocupat={tx.id in personOf || tx.id in kindOf} cls={`rcard ${isDeute(tx) ? "deute" : ""}`} cardRef={(el) => { if (el) cards.current.set(tx.id, el); else cards.current.delete(tx.id); }}>
              <div class="rtop">
                <BankIcon accountId={tx.account_id} size={32} />
                <span class="rname"><b>{tx.merchant || tx.description || t("Moviment")}</b><span>{dayLong(tx.date)}</span></span>
                <span class="ramtcol">
                  <span class={`ramt ${tx.amount > 0 ? "pos" : "neg"}`}>{money(tx.amount)}</span>
                  {isDeute(tx) && <span class="ramtsub">{t("a recuperar")}</span>}
                </span>
              </div>
              {!!tx.apple_pay && (
                <div class={`rap ${tx.rebuig ? "warn" : ""}`}>
                  <span class="rtext"><b>{tx.rebuig ? t("Probablement rebutjat") : t("Per confirmar")}</b><span>{tx.rebuig ? rebuigText(tx.rebuig) : t("Pagat amb el mòbil")}</span></span>
                  <button class="rapbtn" onClick={() => declined(tx)}>{t("No s'ha cobrat")}</button>
                </div>
              )}
              {split ? (
                <div class="rfield">
                  <button class="rprop" onClick={() => (tx.amount < 0 && tx.allocations.some((a) => a.type === "recuperar") ? setRep({ tx }) : openTx(tx))}>
                    <span class="rtext"><b>{label(tx)}</b><span>{t("Repartit en parts · toca per veure-ho")}</span></span>
                  </button>
                </div>
              ) : tx.amount < 0 ? (() => {
                const touched = tx.id in personOf;
                const curPerson = cur?.type === "recuperar" ? cur.person_id ?? null : null;
                const deute = touched ? personOf[tx.id] !== null : kind === "recuperar";
                const person = touched ? personOf[tx.id] : deute ? curPerson : null;
                const desp = !deute && cur?.type === "despesa" ? cur : null;
                const who = person ? cat!.people.find((p) => p.id === person) : undefined;
                return (
                  <>
                    <div class="rwho">
                      <span class={`rwholbl ${deute ? "on" : ""}`}>{deute ? t("Te'l torna:") : t("Te'l torna algú?")}</span>
                      {pinned.map((p) => {
                        const on = deute && person === p.id;
                        return (
                          <button class={`ravatar ${on ? "on" : ""}`} aria-pressed={on} aria-label={p.name}
                            onClick={() => setPersonOf({ ...personOf, [tx.id]: on ? null : p.id })}>
                            <Avatar person={p} size={40} />
                          </button>
                        );
                      })}
                      <button class="rsplit" onClick={() => setRep({ tx })}><SplitPie mine="half" />{t("Repartir")}</button>
                    </div>
                    {deute ? (
                      who ? (
                        <div class="rfield">
                          <button class="rprop" onClick={() => setRep({ tx, person })}>
                            <Avatar person={who} />
                            <span class="rtext"><b>{t("{nom} te'l tornarà", { nom: who.name })}</b><span>{touched ? t("Triat per tu") : why(tx)}</span></span>
                            <span class="rchange deu">{t("Canviar")}</span>
                          </button>
                        </div>
                      ) : (
                        <button class="rprop empty deu" onClick={() => setRep({ tx })}>
                          <span class="rplus" aria-hidden="true">+</span>
                          <span class="rtext"><b>{t("Qui te'l tornarà?")}</b><span>{t("Toca per triar")}</span></span>
                          <span class="rchange deu">{t("Triar")}</span>
                        </button>
                      )
                    ) : desp ? (
                      <div class="rfield">
                        <button class="rprop" onClick={() => setPicker({ tx, kind: "despesa" })}>
                          {desp.category_id && <GroupIcon icon={iconOf(catById.get(desp.category_id))} size={34} />}
                          {(() => {
                            const [title, grp] = choiceParts(desp);
                            return <span class="rtext"><b>{title}</b><span>{grp ? `${grp} · ${why(tx)}` : why(tx)}</span></span>;
                          })()}
                          <span class="rchange">{t("Canviar")}</span>
                        </button>
                      </div>
                    ) : (
                      <button class="rprop empty" onClick={() => setPicker({ tx, kind: "despesa" })}>
                        <span class="rplus" aria-hidden="true">+</span>
                        <span class="rtext"><b>{t("Despesa nova")}</b><span>{t("Toca per triar")}</span></span>
                        <span class="rchange">{t("Triar")}</span>
                      </button>
                    )}
                  </>
                );
              })() : (
                <>
                  <div class={`rseg n${kindsFor(tx).length}`} role="group" aria-label={t("Tipus de moviment")}>
                    {kindsFor(tx).map((k) => (
                      <button class={k === kind ? "on" : ""} aria-pressed={k === kind} onClick={() => setKindOf({ ...kindOf, [tx.id]: k })}>{t(KIND_LABEL[k])}</button>
                    ))}
                  </div>
                  {shown ? (
                    <div class="rfield">
                      <button class="rprop" onClick={() => setPicker({ tx, kind })}>
                        {(shown.type === "despesa" || shown.type === "ingres" || shown.type === "reemborsament") && shown.category_id && <GroupIcon icon={iconOf(catById.get(shown.category_id))} size={34} />}
                        {(() => {
                          const [title, grp] = choiceParts(shown);
                          if (shown.type === "reemborsament") return <span class="rtext"><b>{title}</b><span>{refundSub(tx, shown)}</span></span>;
                          return <span class="rtext"><b>{title}</b><span>{grp ? `${grp} · ${why(tx)}` : why(tx)}</span></span>;
                        })()}
                        <span class="rchange">{t("Canviar")}</span>
                      </button>
                    </div>
                  ) : (
                    <button class="rprop empty" onClick={() => setPicker({ tx, kind })}>
                      <span class="rplus" aria-hidden="true">+</span>
                      <span class="rtext"><b>{kind === "despesa" ? t("Despesa nova") : kind === "recuperar" ? t("Sense persona") : kind === "cobrament" ? t("Sense deute") : kind === "reemborsament" ? t("De quina despesa?") : t("Sense categoria")}</b><span>{t("Toca per triar")}</span></span>
                      <span class="rchange">{t("Triar")}</span>
                    </button>
                  )}
                </>
              )}
            </SwipeCard>
          );
        })}
      </div>
      {rep && (
        <Repartir
          tx={rep.tx}
          person={rep.person}
          onMore={() => { const t = rep.tx; setRep(null); openTx(t); }}
          onClose={(saved, lbl) => {
            const t = rep.tx;
            setRep(null);
            if (!saved) return;
            const h = heightOf(t.id);
            setDone((d) => [{ tx: t, label: lbl ?? "", h }, ...d]);
          }}
        />
      )}
      {picker && picker.kind === "reemborsament" && (
        <RefundPicker
          amount={picker.tx.amount}
          date={picker.tx.date}
          txId={picker.tx.id}
          sub={`${picker.tx.merchant || picker.tx.description} · ${money(picker.tx.amount)}`}
          current={(() => { const c = currentChoice(picker.tx); return c?.type === "reemborsament" ? (c as RefundChoice) : null; })()}
          onPick={(r) => { setPicker(null); const c: Choice = { type: "reemborsament", ...r, label: "" }; confirm(picker.tx, { ...c, label: choiceLabel(c) }); }}
          onMore={() => { const t = picker.tx; setPicker(null); openTx(t); }}
          onClose={() => setPicker(null)}
        />
      )}
      {picker && picker.kind !== "reemborsament" && (
        <Picker
          tx={picker.tx}
          kind={picker.kind}
          pots={pots ?? []}
          current={currentChoice(picker.tx)}
          onPick={(c) => { setPicker(null); confirm(picker.tx, { ...c, label: choiceLabel(c) }); }}
          onMore={() => { const t = picker.tx; setPicker(null); openTx(t); }}
          onClose={() => setPicker(null)}
        />
      )}
    </>
  );
}

/** Full amb totes les opcions del tipus triat. */
function Picker({ tx, kind, pots, current, onPick, onMore, onClose }: {
  tx: Tx; kind: Kind; pots: Pot[]; current: Choice | null;
  onPick: (c: Choice) => void; onMore: () => void; onClose: () => void;
}) {
  const { cat } = useApp();
  // En triar, el xip es marca, el full baixa i, un cop tancat, es desa la tria.
  const closeRef = useRef<(() => void) | null>(null);
  const chosen = useRef<Choice | null>(null);
  const [picked, setPicked] = useState<Choice | null>(null);
  const choose = (c: Choice) => {
    if (chosen.current) return;
    chosen.current = c;
    setPicked(c);
    closeRef.current ? closeRef.current() : onPick(c);
  };
  const sel = picked ?? current;
  const isOn = (c: Partial<Choice>) => !!sel && sel.type === kind &&
    (c.category_id ?? null) === (sel.category_id ?? null) && (c.person_id ?? null) === (sel.person_id ?? null) &&
    (c.ref_tx_id ?? null) === (sel.ref_tx_id ?? null) && (c.tag ?? null) === (sel.tag ?? null);
  const chip = (text: string, c: Omit<Choice, "label">, icon?: string) => (
    <button class={`pick ${isOn(c) ? "on" : ""} ${icon ? "withicon" : ""}`} onClick={() => choose({ ...c, label: text })}>{icon && <GroupIcon icon={icon} size={24} />}{text}</button>
  );
  const title = kind === "despesa" ? t("Tria la categoria") : kind === "ingres" ? t("Tria el tipus d'ingrés") : kind === "recuperar" ? t("Qui t'ho ha de tornar?") : t("Qui t'ho torna?");

  let body;
  if (kind === "despesa" || kind === "ingres") {
    const tagsOf = (id: number) => (cat!.tags ?? []).filter((t) => t.category_id === id).slice(0, 8);
    body = (
      <div class="pgroups">
        {groupsOf(cat!.categories, kind).map((g) => {
          const single = g.cats.length === 1 && g.cats[0].name === g.name && !g.cats[0].tag_label;
          return (
            <div class={`pgroup ${single ? "inline" : ""}`}>
              {!single && <span class="pgname">{kind === "despesa" && <GroupIcon icon={g.icon} size={24} />}{g.name}</span>}
              <div class="chips">
                {g.cats.flatMap((c) => {
                  const tags = c.tag_label ? tagsOf(c.id) : [];
                  if (!tags.length) return [chip(c.name, { type: kind, category_id: c.id, tag: null }, single && kind === "despesa" ? g.icon : undefined)];
                  return [
                    ...tags.map((t) => chip(t.tag, { type: kind, category_id: c.id, tag: t.tag })),
                    chip(t("Sense {etiqueta}", { etiqueta: lower(c.tag_label!) }), { type: kind, category_id: c.id, tag: null }),
                  ];
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  } else {
    const open = kind === "cobrament" ? pots.filter((p) => p.pending > 0) : [];
    body = (
      <div class="pgroups">
        <div class="pgroup">
          <span class="pgname">{t("Persones")}</span>
          <div class="chips">{cat!.people.map((p) => chip(p.name, { type: kind, person_id: p.id }))}</div>
        </div>
        {open.length > 0 && (
          <div class="pgroup">
            <span class="pgname">{t("Despeses compartides amb amics")}</span>
            <div class="chips">{open.map((p) => chip(t("{nom} · falten {import}", { nom: p.merchant ?? t("Despesa"), import: money(p.pending) }), { type: "cobrament", ref_tx_id: p.id }))}</div>
          </div>
        )}
      </div>
    );
  }
  return (
    <Sheet title={title} closeRef={closeRef} onClose={() => (chosen.current ? onPick(chosen.current) : onClose())}>
      <p class="muted small pickfor">{tx.merchant || tx.description} · {money(tx.amount)}</p>
      {body}
      <button class="btn wide" onClick={onMore}>{t("Més opcions: repartir, mes, nota…")}</button>
    </Sheet>
  );
}

/** Targeta confirmada, plegada al seu lloc: s'encongeix des de l'alçada que tenia. */
function DoneRow({ tx, label, from, onUndo }: { tx: Tx; label: string; from?: number; onUndo: (h?: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !from || !el.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = el.offsetHeight;
    el.animate(
      [{ height: `${from}px`, opacity: 0.2 }, { height: `${to}px`, opacity: 1 }],
      { duration: 280, easing: "cubic-bezier(.2,.9,.3,1)" },
    );
  }, []);
  return (
    <div class="rdone" ref={ref}>
      <span aria-hidden="true">✓</span>
      <span class="rdl"><b>{tx.merchant || tx.description || t("Moviment")}</b> · {label}</span>
      <button class="link" onClick={() => onUndo(ref.current?.offsetHeight)}>{t("Desfer")}</button>
    </div>
  );
}

const CHECK = "M5 12l5 5 9-10";
const SPLIT = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18";

/** Targeta que segueix el dit. A sota es veu què passarà en deixar-la anar. */
function SwipeCard({ right, onLeft, cls, ocupat, cardRef, children }: {
  right: { pick: boolean; run: () => unknown }; onLeft: (() => void) | null; cls: string;
  /** Hi has triat alguna cosa i encara no l'has confirmat. */
  ocupat: boolean;
  cardRef: (el: HTMLElement | null) => void; children: preact.ComponentChildren;
}) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const card = useRef<HTMLElement | null>(null);
  const settle = () => {
    const el = card.current, w = wrap.current;
    if (!el || !w) return;
    el.style.transition = "transform .38s cubic-bezier(.25,1.2,.5,1)";
    el.style.transform = "";
    w.classList.remove("armed");
    setTimeout(() => { if (!el.style.transform) delete w.dataset.dir; }, 380);
  };
  const setItem = useSwipeItem({
    dirs: onLeft ? "both" : "right",
    move: (dx) => {
      const el = card.current, w = wrap.current;
      if (!el || !w) return;
      el.style.transition = "none";
      el.style.transform = `translate3d(${dx}px,0,0)`;
      w.dataset.dir = dx > 0 ? "r" : "l";
      w.classList.toggle("armed", Math.abs(dx) > w.offsetWidth * 0.3);
    },
    end: (dx, v) => {
      const el = card.current, w = wrap.current;
      if (!el || !w) return;
      const dir = passed(dx, v, w.offsetWidth, 0.3);
      if (dir > 0 && !right.pick) {
        // Surt per la dreta i, just després, es plega al seu lloc amb «Desfer».
        el.style.transition = "transform .2s cubic-bezier(.4,0,1,1)";
        el.style.transform = `translate3d(${w.offsetWidth + 40}px,0,0)`;
        // Si no s'ha pogut desar, o triga més del normal, la targeta torna.
        setTimeout(async () => { const t = setTimeout(settle, 600); await right.run(); clearTimeout(t); if (card.current) settle(); }, 170);
        return;
      }
      settle();
      if (dir > 0) right.run();
      else if (dir < 0 && onLeft) onLeft();
    },
  });
  return (
    <div class="rswipe" data-swipe ref={(el) => { wrap.current = el; setItem(el); }}>
      <div class={`runder r ${right.pick ? "pick" : ""}`} aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d={right.pick ? "M12 5v14M5 12h14" : CHECK} /></svg><b>{right.pick ? t("Triar") : t("Confirmar")}</b>
      </div>
      {onLeft && (
        <div class="runder l" aria-hidden="true">
          <b>{t("Repartir")}</b><svg viewBox="0 0 24 24"><path d={SPLIT} /></svg>
        </div>
      )}
      <article class={cls} data-ocupat={ocupat || undefined} ref={(el) => { card.current = el; cardRef(el); }}>{children}</article>
    </div>
  );
}

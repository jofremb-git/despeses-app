import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "./api";
import { useApp } from "./ctx";
import { Sheet } from "./fitxa";
import { dayLabel, money } from "./fmt";
import { GroupIcon, iconOf } from "./groupicon";
import { groupsOf } from "./groups";
import { MonthPicker } from "./ui";
import { lower, t } from "./idioma";

// Reemborsament: et tornen (tot o part de) una despesa teva, p. ex. un regal que vas pagar tu.
// Es desa com una despesa en positiu: resta de la categoria i del mes de la despesa, i no és un ingrés.
// Es pot lligar a la despesa original (llavors la categoria i el mes en surten sols) o triar només la categoria.

/** Despesa que et poden tornar. Imports en cèntims positius. */
export interface Refundable {
  id: number; date: string; merchant: string | null; amount: number; own: number; returned: number;
  category_id: number | null; tag: string | null; month: string; exact: boolean;
}

/** En què queda el reemborsament. */
export interface RefundChoice {
  category_id: number; tag: string | null; month: string;
  ref_tx_id: number | null; ref_merchant?: string | null; ref_date?: string | null;
}

export const refundOf = (r: Refundable): RefundChoice | null => r.category_id
  ? { category_id: r.category_id, tag: r.tag, month: r.month, ref_tx_id: r.id, ref_merchant: r.merchant, ref_date: r.date }
  : null;

/** Despeses que et poden tornar: primer les de l'import exacte, després les més recents. Amb cercador. */
export function RefundList({ amount, date, txId, value, onPick }: {
  amount: number; date: string; txId?: number; value: number | null; onPick: (r: Refundable) => void;
}) {
  const { cat } = useApp();
  const [q, setQ] = useState("");
  const [list, setList] = useState<Refundable[] | null>(null);
  useEffect(() => {
    let alive = true;
    const p = new URLSearchParams({ import: String(Math.abs(amount)), data: date, id: String(txId ?? 0), ref: String(value ?? 0) });
    if (q.trim()) p.set("q", q.trim());
    const t = setTimeout(() => {
      api<Refundable[]>(`/reemborsables?${p}`).then((r) => alive && setList(r)).catch(() => alive && setList([]));
    }, q ? 250 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [q, amount, date]);
  const catById = new Map(cat!.categories.map((c) => [c.id, c]));
  return (
    <div class="rflist">
      <input class="rfsearch" type="search" enterKeyHint="search" autoComplete="off" placeholder={t("Busca la despesa")} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      {list === null ? <p class="muted small rfnone">{t("Buscant…")}</p>
        : list.length === 0 ? <p class="muted small rfnone">{q ? t("No hi ha cap despesa amb aquest nom.") : t("No hi ha despeses recents.")}</p>
        : list.map((r) => {
          const c = r.category_id ? catById.get(r.category_id) : undefined;
          const left = r.own - r.returned;
          return (
            <button type="button" class={`rfrow ${value === r.id ? "on" : ""}`} aria-pressed={value === r.id} disabled={!c} onClick={() => onPick(r)}>
              <GroupIcon icon={iconOf(c)} size={34} />
              <span class="rftext">
                <b>{r.merchant || t("Despesa")}</b>
                <span>{dayLabel(r.date)} · {c ? (r.tag ? `${c.name} · ${r.tag}` : c.name) : t("Sense categoria")}</span>
              </span>
              <span class="rfamt">
                <b>{money(r.own)}</b>
                {r.exact ? <span class="rfexact">{t("Mateix import")}</span> : r.returned > 0 ? <span>{t("en queden {import}", { import: money(left) })}</span> : null}
              </span>
            </button>
          );
        })}
    </div>
  );
}

/** Graella de categories de despesa (amb etiquetes), com al full de Revisar. */
function CategoryChips({ isOn, onChoose }: { isOn: (id: number, tag: string | null) => boolean; onChoose: (id: number, tag: string | null) => void }) {
  const { cat } = useApp();
  const chip = (text: string, id: number, tag: string | null, icon?: string) => (
    <button type="button" class={`pick ${isOn(id, tag) ? "on" : ""} ${icon ? "withicon" : ""}`} onClick={() => onChoose(id, tag)}>
      {icon && <GroupIcon icon={icon} size={24} />}{text}
    </button>
  );
  return (
    <div class="pgroups">
      {groupsOf(cat!.categories, "despesa").map((g) => {
        const single = g.cats.length === 1 && g.cats[0].name === g.name && !g.cats[0].tag_label;
        return (
          <div class={`pgroup ${single ? "inline" : ""}`}>
            {!single && <span class="pgname"><GroupIcon icon={g.icon} size={24} />{g.name}</span>}
            <div class="chips">
              {g.cats.flatMap((c) => {
                const tags = c.tag_label ? (cat!.tags ?? []).filter((t) => t.category_id === c.id).slice(0, 8) : [];
                if (!tags.length) return [chip(c.name, c.id, null, single ? g.icon : undefined)];
                return [...tags.map((x) => chip(x.tag, c.id, x.tag)), chip(t("Sense {etiqueta}", { etiqueta: lower(c.tag_label!) }), c.id, null)];
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Full del reemborsament: de quina despesa és (i llavors ja està) o, si no és de cap, la categoria i el mes.
 * En triar, el full baixa i, un cop tancat, es desa la tria.
 */
export function RefundPicker({ amount, date, txId, title, sub, current, onPick, onMore, onClose }: {
  amount: number; date: string; txId?: number; title?: string; sub?: string;
  current: RefundChoice | null; onPick: (c: RefundChoice) => void; onMore?: () => void; onClose: () => void;
}) {
  const closeRef = useRef<(() => void) | null>(null);
  const chosen = useRef<RefundChoice | null>(null);
  const [picked, setPicked] = useState<RefundChoice | null>(null);
  // Mes per a la tria de només categoria: el de la proposta, si no és de cap despesa, o el del moviment.
  const [month, setMonth] = useState(current && !current.ref_tx_id ? current.month : date.slice(0, 7));
  const choose = (c: RefundChoice) => {
    if (chosen.current) return;
    chosen.current = c;
    setPicked(c);
    closeRef.current ? closeRef.current() : onPick(c);
  };
  const sel = picked ?? current;
  return (
    <Sheet title={title ?? t("De què te'l tornen?")} closeRef={closeRef} onClose={() => (chosen.current ? onPick(chosen.current) : onClose())}>
      {sub && <p class="muted small pickfor">{sub}</p>}
      <span class="pgname rfhead">{t("De quina despesa")}</span>
      <RefundList amount={amount} date={date} txId={txId} value={sel?.ref_tx_id ?? null} onPick={(r) => { const c = refundOf(r); if (c) choose(c); }} />
      <div class="rfcat">
        <span class="pgname rfhead">{t("O només la categoria")}</span>
        <label class="rfmonth"><span>{t("Compta a")}</span><MonthPicker value={month} onChange={setMonth} realMonth={date.slice(0, 7)} /></label>
        <CategoryChips
          isOn={(id, tag) => !!sel && !sel.ref_tx_id && sel.category_id === id && (sel.tag ?? null) === tag && sel.month === month}
          onChoose={(id, tag) => choose({ category_id: id, tag, month, ref_tx_id: null })}
        />
      </div>
      {onMore && <button class="btn wide" onClick={onMore}>{t("Més opcions: repartir, nota…")}</button>}
    </Sheet>
  );
}

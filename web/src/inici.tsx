import { useEffect, useState } from "preact/hooks";
import { prefetch, useApiData } from "./cache";
import { useApp } from "./ctx";
import { cap, dayLabel, money0, monthLabel, monthName, months3, shiftMonth, thisMonth } from "./fmt";
import { Skeleton } from "./screens";
import { MonthCapsule } from "./ui";
import { useSync } from "./sync";
import { lang, rich, t } from "./idioma";

export interface Resum {
  month: string;
  totals: { ingressos: number; despesa: number; inversio: number; estalvi: number; sobrant: number };
  prev: number; lastYear: number; varPrev: number | null; varLastYear: number | null;
  owed: number; pending: number;
  byCategory: { category_id: number | null; amount: number }[];
  byTag?: { category_id: number; tag: string; amount: number }[];
  copia_falla?: boolean;
  warnings: { aspsp: string; valid_until: string; status: string }[];
  months?: { month: string; ingressos: number; despesa: number; inversio: number; sobrant: number }[];
  catHist?: Record<string, number[]>;
  byIncome?: { category_id: number | null; amount: number }[];
  byInvest?: { category_id: number | null; amount: number }[];
  otherHist?: Record<string, number[]>;
  pace?: { cur: number[]; prev: number[]; ly?: number[] };
  spentMonths?: Record<string, number>;
}

const GEAR = "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z";
/** Dues fletxes en cercle (com «arrow.triangle.2.circlepath» d'iOS). */
const SYNC = "M20 11a8 8 0 0 0-14.6-4.5L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.6 4.5l1.4-2M20 20v-4.5h-4.5";
/** «a l'octubre», «al novembre». */
const inMonth = (m: string) => { const mes = monthName(m); return lang === "ca" && /^[aeiou]/.test(mes) ? `a l'${mes}` : t("al {mes}", { mes }); };
const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** El mes que es veu a Inici (i la finestra de 6 mesos de les barres) es recorden mentre l'app és oberta. */
let lastMonth = thisMonth();
let lastWin = thisMonth();

export function Inici() {
  const { version, go, cat, toast } = useApp();
  const { sync, syncing } = useSync();
  const hasBanks = !!cat?.accounts.some((a) => a.kind === "banc" && a.active);
  const syncNow = async () => { const e = await sync(); if (e) toast(e); };
  const [month, setMonthState] = useState(lastMonth);
  // Les barres mostren 6 mesos fixos: triar-ne un només el marca. La finestra es mou
  // només si tries un mes de la llista que no s'hi veu.
  const [win, setWinState] = useState(lastWin);
  const setMonth = (m: string) => {
    lastMonth = m; setMonthState(m);
    let w = win;
    if (m > w) w = m;
    else if (m <= shiftMonth(w, -6)) w = shiftMonth(m, 5) > thisMonth() ? thisMonth() : shiftMonth(m, 5);
    if (w !== win) { lastWin = w; setWinState(w); }
  };
  const { data: r, stale, error: err } = useApiData<Resum>(`/resum?mes=${month}`, [version]);
  const { data: rw } = useApiData<Resum>(`/resum?mes=${win}`, [version]);
  // Els 6 mesos de les barres es carreguen per avançat: tocar-ne un canvia les xifres a l'instant.
  useEffect(() => {
    const ms = rw?.months?.map((m) => `/resum?mes=${m.month}`);
    if (ms) prefetch(ms);
  }, [rw]);

  if (err && !r) return <p class="empty">{err}</p>;
  if (!r) return <Skeleton />;
  const tot = r.totals;
  const cur = month === thisMonth();
  const now = new Date();
  const today = now.getUTCDate();
  const pace = r.pace ?? { cur: [], prev: [] };
  const days = pace.cur.length || 30;
  const prevName = monthName(shiftMonth(month, -1));
  // Mentre no ha entrat el sou, el que surt pot passar dels ingressos: llavors els percentatges es
  // calculen sobre el que ha sortit (mai per sobre del 100 %) i l'estalvi negatiu es veu en vermell.
  const base = Math.max(tot.ingressos, tot.despesa + tot.inversio);
  const spentByMonth: Record<string, string> = {};
  for (const m of [...(r.months ?? []), ...(rw?.months ?? [])]) spentByMonth[m.month] = money0(m.despesa);
  for (const [m, v] of Object.entries(r.spentMonths ?? {})) spentByMonth[m] = money0(v);

  return (
    <div class={`inici ${stale ? "stale" : ""}`}>
      <div class="htools">
        {hasBanks && (
          <button type="button" class={`gear hsync ${syncing ? "on" : ""}`} aria-label={syncing ? t("Sincronitzant") : t("Sincronitzar")} aria-busy={syncing} disabled={syncing} onClick={syncNow}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={SYNC} /></svg>
          </button>
        )}
        <a href="/ajustos" class="gear" aria-label={t("Ajustos")} onClick={(e) => { e.preventDefault(); go("/ajustos"); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={GEAR} /></svg>
        </a>
      </div>
      <div class="hmonth">
        <h1 class="sr">{monthLabel(month)}</h1>
        <MonthCapsule month={month} onChange={setMonth} spent={spentByMonth} />
      </div>

      {r.warnings.map((w) => (
        <div class="alert" onClick={() => go("/ajustos")}>
          {w.status !== "activa" || w.valid_until < new Date().toISOString()
            ? t("El permís de {nom} ha caducat. Toca per tornar-lo a autoritzar.", { nom: w.aspsp })
            : t("El permís de {nom} caduca el {data}. Toca per renovar-lo.", { nom: w.aspsp, data: dayLabel(w.valid_until.slice(0, 10)) })}
        </div>
      ))}

      {r.copia_falla && <div class="alert" onClick={() => go("/ajustos/copia")}>{t("La còpia de seguretat ha fallat.")}</div>}

      <div class="spent">
        <span class="spentbig">{money0(tot.despesa)}</span>
        <span class="spentwhen">{rich("gastats<br>{quan}", { quan: cur ? t("aquest mes") : inMonth(month) })}</span>
      </div>

      <Pace
        key={month} cur={pace.cur} prev={pace.prev} ly={pace.ly ?? []} upTo={cur ? today : days}
        prevLabel={cap(prevName)} lyLabel={`${cap(months3()[+month.slice(5) - 1])}. ${Number(month.slice(0, 4)) - 1}`}
        label={t("Despesa acumulada de {mes} comparada amb {anterior} i amb fa un any", { mes: monthName(month), anterior: prevName })}
      />

      <section class="card chartcard">
        <div class="charthead"><span>{t("On van els ingressos")}</span><b>{money0(tot.ingressos)}</b></div>
        <Bars months={rw?.months ?? (win === month ? r.months : undefined) ?? []} sel={month} onPick={setMonth} />
        <ul class="pillars3">
          <li><span><i class="s-desp" />{t("Despeses")}</span><b>{pctOf(tot.despesa, base)} %</b><small>{money0(tot.despesa)}</small></li>
          <li><span><i class="s-inv" />{t("Inversió")}</span><b>{pctOf(tot.inversio, base)} %</b><small>{money0(tot.inversio)}</small></li>
          <li><span><i class="s-sob" />{t("Estalvi")}</span><b>{pctOf(Math.max(0, tot.sobrant), base)} %</b><small class={tot.sobrant < 0 ? "neg" : ""}>{money0(tot.sobrant)}</small></li>
        </ul>
      </section>
    </div>
  );
}

/** Ritme del mes: despesa acumulada d'aquest mes (sòlida), de l'anterior (ratlles) i del mateix mes de
 *  l'any passat (punts). Arrossegant el dit pel gràfic es mira qualsevol dia; en deixar-lo, torna a avui. */
function Pace({ cur, prev, ly, upTo, prevLabel, lyLabel, label }: {
  cur: number[]; prev: number[]; ly: number[]; upTo: number; prevLabel: string; lyLabel: string; label: string;
}) {
  const W = 342, H = 100;
  const days = Math.max(cur.length, 1);
  const kMax = Math.max(1, Math.min(upTo, cur.length));
  const [scrub, setScrub] = useState<number | null>(null);
  const k = scrub === null ? kMax : Math.min(kMax, scrub);
  const hasLy = ly.some((v) => v > 0);
  const top = Math.max(1, ...cur.slice(0, kMax), ...prev, ...(hasLy ? ly : [])) * 1.06;
  const x = (d: number) => (Math.min(d, days) / days) * W;
  const y = (v: number) => H - (v / top) * (H - 6);
  const path = (vals: number[], n: number) => {
    const pts = [`0 ${y(0).toFixed(1)}`];
    for (let d = 1; d <= Math.min(n, days); d++) pts.push(`${x(d).toFixed(1)} ${y(vals[d - 1] ?? 0).toFixed(1)}`);
    return "M" + pts.join(" L");
  };
  const at = (vals: number[]) => (vals.length ? vals[Math.min(k, vals.length) - 1] : 0);
  const c = path(cur, kMax);
  const diff = (other: number[]) => {
    const g = Math.round((at(cur) - at(other)) / 100) * 100;
    return { txt: (g > 0 ? "+" : g < 0 ? "−" : "") + money0(Math.abs(g)), cls: g > 0 ? "up" : g < 0 ? "down" : "" };
  };
  const dp = diff(prev), dl = diff(ly);
  const pick = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setScrub(Math.max(1, Math.min(kMax, Math.round(((e.clientX - r.left) / r.width) * days))));
  };
  const pct = (d: number) => `${(x(d) / W) * 100}%`;
  const ypct = (v: number) => `${(y(v) / H) * 100}%`;
  return (
    <section class="card pacecard">
      <div class="pacehead2"><span>{t("Dia {n}", { n: k })}</span><b>{money0(at(cur))}</b></div>
      <div
        class={`pacewrap ${scrub !== null ? "scrub" : ""}`} data-noswipe
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); pick(e); }}
        onPointerMove={(e) => { if (scrub !== null) pick(e); }}
        onPointerUp={() => setScrub(null)} onPointerCancel={() => setScrub(null)}
      >
        <svg class="pace" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
          {hasLy && <path d={path(ly, ly.length)} class="ply" />}
          {prev.length > 0 && <path d={path(prev, prev.length)} class="pprev" />}
          <path d={`${c} L${x(kMax).toFixed(1)} ${H} L0 ${H} Z`} class="parea" />
          <path d={c} class="pcur" />
        </svg>
        {scrub !== null && <>
          <i class="pacevline" style={{ left: pct(k) }} />
          {prev.length > 0 && <i class="pacemini prev" style={{ left: pct(k), top: ypct(at(prev)) }} />}
          {hasLy && <i class="pacemini ly" style={{ left: pct(k), top: ypct(at(ly)) }} />}
        </>}
        <i class="pacedot" style={{ left: pct(k), top: ypct(at(cur)) }} />
      </div>
      <div class="pacelegend2">
        {prev.length > 0 && <span><svg viewBox="0 0 18 4" aria-hidden="true"><path d="M0 2h18" class="lprev" /></svg>{prevLabel} <b class={dp.cls}>{dp.txt}</b></span>}
        {hasLy && <span><svg viewBox="0 0 18 4" aria-hidden="true"><path d="M1 2h17" class="lly" /></svg>{lyLabel} <b class={dl.cls}>{dl.txt}</b></span>}
      </div>
    </section>
  );
}

/** Barres apilades dels 6 últims mesos: despesa, inversió i estalvi sobre els ingressos. Tocar un mes el tria.
 *  L'alçada s'adapta a l'espai que queda a la pantalla (Inici no fa scroll). */
function Bars({ months, sel, onPick }: { months: NonNullable<Resum["months"]>; sel: string; onPick: (m: string) => void }) {
  const max = Math.max(1, ...months.map((m) => Math.max(m.ingressos, m.despesa + m.inversio)));
  return (
    <div class="mbars">
      {months.map((m) => {
        const parts = ([["s-sob", m.sobrant], ["s-inv", m.inversio], ["s-desp", m.despesa]] as const).filter(([, v]) => v > 0);
        const total = parts.reduce((a, [, v]) => a + v, 0);
        return (
          <button key={m.month} class={m.month === sel ? "on" : ""} aria-pressed={m.month === sel} aria-label={t("{mes}: {import} d'ingressos", { mes: monthLabel(m.month), import: money0(m.ingressos) })} onClick={() => onPick(m.month)}>
            <span class="plot">
              <span class="stack" style={{ height: `${(total / max) * 100}%` }}>
                {parts.map(([cls, v]) => <i key={cls} class={cls} style={{ flexGrow: v }} />)}
              </span>
            </span>
            <span class="ml">{months3()[+m.month.slice(5) - 1]}</span>
          </button>
        );
      })}
    </div>
  );
}

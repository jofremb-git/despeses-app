import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useApiData } from "./cache";
import { useApp } from "./ctx";
import { locale, money0, monthLabel, monthName, months3, shiftMonth, thisMonth } from "./fmt";
import type { Resum } from "./inici";
import { Moviments, Skeleton } from "./screens";
import { groupsOf, type Group } from "./groups";
import type { Category } from "./api";
import { GroupIcon, iconColor } from "./groupicon";
import { MonthCapsule } from "./ui";
import { claim } from "./swipe";
import { msg, t } from "./idioma";


// ---------- Analitzar ----------
// Categories del mes (amb etiquetes i l'evolució dels 6 últims mesos) o la llista de moviments.
// L'ordre de les categories és per import, o el que triï l'usuari mantenint-les premudes i arrossegant-les.

const ORDER_KEY = "analitzar_ordre_grups";
// «Sense categoria» es desa sempre en català: l'ordre no s'ha de perdre en canviar d'idioma.
const SENSE = "Sense categoria";
const readOrder = (): string[] | null => { try { return (JSON.parse(localStorage.getItem(ORDER_KEY) || "null") as string[] | null)?.map((n) => (n === SENSE ? t("Sense categoria") : n)) ?? null; } catch { return null; } };
const saveOrder = (o: string[] | null) => { try { o ? localStorage.setItem(ORDER_KEY, JSON.stringify(o.map((n) => (n === t("Sense categoria") ? SENSE : n)))) : localStorage.removeItem(ORDER_KEY); } catch { /* sense memòria */ } };

const SHUT_KEY = "analitzar_plegats";
const MODE_KEY = "analitzar_vista";
function readJSON<T>(k: string): T | null { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } }
function saveJSON(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sense memòria */ } }

interface Any {
  year: string; months: string[];
  /** Imports en positiu per categoria (ids únics entre blocs). */
  cats: Record<string, number[]>;
  /** El que no té categoria, per tipus. */
  none: Record<"despesa" | "ingres" | "inversio", number[]>;
  tags: Record<string, Record<string, number[]>>;
}

type Block = Category["block"];
const BLOCKS: { b: Block; label: string }[] = [
  { b: "ingres", label: msg("Ingressos") },
  { b: "despesa", label: msg("Despeses") },
  { b: "inversio", label: msg("Inversió") },
];
/** Clau de plegat: les despeses fan servir el nom del grup (com abans); la resta, «bloc:nom». */
const foldKey = (b: Block, name: string) => (b === "despesa" ? name : `${b}:${name}`);

interface Row { kind: "sub" | "tag"; id: number; name: string; tag?: string; v: number }
interface GroupData { name: string; icon: string; subs: { c: Category; v: number; h: number[] }[]; v: number; h: number[]; used: boolean }

let lastMonth = thisMonth();

export function Analitzar() {
  const { cat, version } = useApp();
  const qs = new URLSearchParams(location.search);
  const [month, setMonthState] = useState(qs.get("mes") || lastMonth);
  const setMonth = (m: string) => { lastMonth = m; setMonthState(m); };
  const [view, setView] = useState<"cats" | "movs">(qs.get("vista") === "moviments" || qs.get("categoria") ? "movs" : "cats");
  const [filterCat, setFilterCat] = useState(qs.get("categoria") || "");
  const [filterTag, setFilterTag] = useState(qs.get("etiqueta") || "");
  // Grups plegats (per defecte tot desplegat) i vista mensual o taula de l'any; es recorden al mòbil.
  const [shut, setShutState] = useState<Set<string>>(() => new Set(readJSON<string[]>(SHUT_KEY) ?? []));
  const setShutAll = (names: string[]) => { const n = new Set(names); setShutState(n); saveJSON(SHUT_KEY, [...n]); };
  const toggle = (key: string) => { const n = new Set(shut); n.has(key) ? n.delete(key) : n.add(key); setShutAll([...n]); };
  const [mode, setModeState] = useState<"mes" | "taula">(() => (readJSON<string>(MODE_KEY) === "taula" ? "taula" : "mes"));
  const setMode = (m: "mes" | "taula") => { setModeState(m); saveJSON(MODE_KEY, m); };
  const [order, setOrderState] = useState<string[] | null>(readOrder);
  const setOrder = (o: string[] | null) => { setOrderState(o); saveOrder(o); };
  // Arrossegar: la fila segueix el dit; en passar la meitat de la veïna, s'intercanvien.
  const [drag, setDrag] = useState<{ name: string; dy: number } | null>(null);
  const dragRef = useRef<{ name: string; startY: number; list: string[]; el: HTMLElement } | null>(null);
  const { data: r, stale } = useApiData<Resum>(`/resum?mes=${month}`, [version]);

  const groupsBy = useMemo(() => ({
    despesa: groupsOf(cat!.categories, "despesa", true),
    ingres: groupsOf(cat!.categories, "ingres", true),
    inversio: groupsOf(cat!.categories, "inversio", true),
  }), [cat]);
  const m3 = months3(), L = Array.from({ length: 6 }, (_, i) => m3[+shiftMonth(month, i - 5).slice(5) - 1]);

  const seeMovs = (categoria: number | null, etiqueta = "") => {
    setFilterCat(categoria ? String(categoria) : "");
    setFilterTag(etiqueta);
    setView("movs");
  };

  const yearData = useApiData<Any>(`/any?any=${month.slice(0, 4)}`, [version, mode === "taula" ? 1 : 0], mode === "taula" ? 0 : 400);

  let body;
  if (view === "movs") {
    body = <Moviments month={month} onMonth={setMonth} categoria={filterCat} etiqueta={filterTag} key={`${filterCat}|${filterTag}`} />;
  } else if (!r) {
    body = <Skeleton />;
  } else {
    const zero = [0, 0, 0, 0, 0, 0];
    const prevName = monthName(shiftMonth(month, -1));
    // Cada grup suma les seves categories (import del mes i històric de 6 mesos).
    const build = (b: Block): Map<string, GroupData> => {
      const src = b === "despesa" ? r.byCategory : b === "ingres" ? r.byIncome ?? [] : r.byInvest ?? [];
      const amounts = new Map(src.map((c) => [c.category_id ?? 0, c.amount]));
      const hist = (id: number) => (b === "despesa" ? r.catHist?.[String(id)] : r.otherHist?.[`${b}:${id}`]) ?? zero;
      const G: GroupData[] = groupsBy[b].map((g) => {
        const subs = g.cats.map((c) => ({ c, v: amounts.get(c.id) ?? 0, h: hist(c.id) }));
        return { name: g.name, icon: g.icon, subs, v: subs.reduce((a, x) => a + x.v, 0), h: zero.map((_, j) => subs.reduce((a, x) => a + x.h[j], 0)), used: subs.some((x) => x.v || x.h.some(Boolean)) };
      });
      const unassigned = amounts.get(0) ?? 0;
      if (unassigned) G.push({ name: t("Sense categoria"), icon: "none", subs: [], v: unassigned, h: hist(0), used: true });
      return new Map(G.map((g) => [g.name, g]));
    };
    const D = build("despesa"), Inc = build("ingres"), Inv = build("inversio");
    const names = [...D.values()].filter((g) => g.used).map((g) => g.name);
    const byAmount = [...names].sort((a, b) => D.get(b)!.v - D.get(a)!.v);
    const ordered = order ? [...order.filter((n) => names.includes(n)), ...byAmount.filter((n) => !order.includes(n))] : byAmount;
    const list = ordered.filter((n) => D.get(n)!.v > 0);
    const incList = [...Inc.values()].filter((g) => g.v > 0).sort((a, b) => b.v - a.v).map((g) => g.name);
    const invList = [...Inv.values()].filter((g) => g.v > 0).sort((a, b) => b.v - a.v).map((g) => g.name);
    const sumOf = (m: Map<string, GroupData>, l: string[]) => l.reduce((a, n) => a + m.get(n)!.v, 0);
    // Files de dins de cada grup: les subcategories amb import i, a sota, les seves etiquetes.
    // Si el grup només té una categoria, només les etiquetes.
    const rowsOf = (g: GroupData): Row[] => {
      const solo = g.subs.length === 1;
      const out: Row[] = [];
      for (const { c, v } of g.subs.filter((x) => x.v > 0)) {
        if (!solo) out.push({ kind: "sub", id: c.id, name: c.name, v });
        for (const t of (r.byTag ?? []).filter((t) => t.category_id === c.id)) out.push({ kind: "tag", id: c.id, name: t.tag, tag: t.tag, v: t.amount });
      }
      return out;
    };
    const foldable = [
      ...list.filter((n) => rowsOf(D.get(n)!).length).map((n) => foldKey("despesa", n)),
      ...incList.filter((n) => rowsOf(Inc.get(n)!).length).map((n) => foldKey("ingres", n)),
      ...invList.filter((n) => rowsOf(Inv.get(n)!).length).map((n) => foldKey("inversio", n)),
    ];
    // en passar la meitat de la veïna, s'intercanvien. Mentre dura, cap altre gest no reacciona.
    const hold = (e: TouchEvent | MouseEvent, name: string) => {
      const li = (e.currentTarget as HTMLElement);
      const p0 = "touches" in e ? e.touches[0] : e;
      const y0 = p0.clientY, x0 = p0.clientX;
      let started = false;
      const timer = setTimeout(() => {
        started = true;
        claim(true);
        dragRef.current = { name, startY: y0, list: [...list], el: li };
        setDrag({ name, dy: 0 });
        try { navigator.vibrate?.(10); } catch { /* res */ }
      }, 450);
      const pt = (ev: TouchEvent | MouseEvent) => ("touches" in ev ? ev.touches[0] ?? (ev as TouchEvent).changedTouches[0] : ev);
      const mv = (ev: TouchEvent | MouseEvent) => {
        const p = pt(ev);
        if (!started) {
          if (Math.hypot(p.clientX - x0, p.clientY - y0) > 8) cleanup();
          return;
        }
        if (ev.cancelable) ev.preventDefault();
        const d = dragRef.current;
        if (!d) return;
        let dy = p.clientY - d.startY;
        const i = d.list.indexOf(d.name);
        const gap = 12;
        const next = d.el.nextElementSibling as HTMLElement | null, prev = d.el.previousElementSibling as HTMLElement | null;
        if (next && dy > (next.offsetHeight + gap) / 2 && i < d.list.length - 1) {
          [d.list[i], d.list[i + 1]] = [d.list[i + 1], d.list[i]];
          d.startY += next.offsetHeight + gap; dy -= next.offsetHeight + gap;
          setOrderState([...d.list]);
        } else if (prev && dy < -(prev.offsetHeight + gap) / 2 && i > 0) {
          [d.list[i], d.list[i - 1]] = [d.list[i - 1], d.list[i]];
          d.startY -= prev.offsetHeight + gap; dy += prev.offsetHeight + gap;
          setOrderState([...d.list]);
        }
        setDrag({ name: d.name, dy });
      };
      const end = () => {
        const d = dragRef.current;
        cleanup();
        if (!d) return;
        dragRef.current = null;
        setOrder([...d.list, ...ordered.filter((n) => !d.list.includes(n))]);
        setDrag(null);
        // El toc que segueix (en aixecar el dit) no ha de plegar el grup.
        const stop = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
        addEventListener("click", stop, true);
        setTimeout(() => removeEventListener("click", stop, true), 350);
      };
      function cleanup() {
        clearTimeout(timer);
        claim(false);
        removeEventListener("touchmove", mv);
        removeEventListener("touchend", end);
        removeEventListener("touchcancel", end);
        removeEventListener("mousemove", mv);
        removeEventListener("mouseup", end);
      }
      addEventListener("touchmove", mv, { passive: false });
      addEventListener("touchend", end);
      addEventListener("touchcancel", end);
      if (!("touches" in e)) { addEventListener("mousemove", mv); addEventListener("mouseup", end); }
    };


    const anyOpen = foldable.some((k) => !shut.has(k));
    const tools = (
      <div class="antools">
        <span class="muted small">{mode === "taula" ? t("Tot el {any}", { any: month.slice(0, 4) }) : t("{import} gastats", { import: money0(sumOf(D, list)) })}</span>
        <span class="antools-r">
          {order && mode === "mes" && <button class="link small" onClick={() => setOrder(null)}>{t("Per import")}</button>}
          {(mode === "taula" || foldable.length > 0) && (
            <button class="glass pillbtn" onClick={() => setShutAll(anyOpen ? (mode === "taula" ? tableKeys : foldable) : [])}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={anyOpen ? "M7 4l5 5 5-5M7 20l5-5 5 5" : "M7 8l5-5 5 5M7 16l5 5 5-5"} /></svg>
              {anyOpen ? t("Plegar tot") : t("Desplegar tot")}
            </button>
          )}
          <button class="glass pillbtn icononly" aria-pressed={mode === "taula"} aria-label={mode === "taula" ? t("Veure el mes per grups") : t("Veure tot l'any en una taula")} onClick={() => setMode(mode === "taula" ? "mes" : "taula")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={mode === "taula" ? "M4 5h16v5H4zM4 14h16v5H4z" : "M3 5h18v14H3zM3 10h18M3 15h18M9 5v14"} /></svg>
          </button>
        </span>
      </div>
    );

    // Una targeta per grup: capçalera (icona, nom, diferència amb el mes anterior, evolució i total) i,
    // desplegades, les subcategories amb punts guia fins a l'import.
    const card = (b: Block, g: GroupData, draggable: boolean) => {
      const name = g.name, v = g.v, h = g.h;
      const d = v - (h[4] ?? 0);
      const hm = Math.max(1, ...h);
      const rows = rowsOf(g);
      const solo = g.subs.length === 1 ? g.subs[0].c : null;
      const key = foldKey(b, name);
      const isOpen = rows.length > 0 && !shut.has(key);
      const dragging = draggable && drag?.name === name;
      // Gastar més és vermell; cobrar més és verd; invertir és neutre.
      const tone = d === 0 || b === "inversio" ? "" : (d > 0) === (b === "despesa") ? "up" : "down";
      return (
        <li key={key} class={`agroup${dragging ? " dragging" : ""}`} style={dragging ? { transform: `translateY(${drag!.dy}px) scale(1.02)` } : undefined}
          {...(draggable ? { onTouchStart: (e: TouchEvent) => hold(e, name), onMouseDown: (e: MouseEvent) => hold(e, name) } : {})} onContextMenu={(e) => e.preventDefault()}>
          <button class="aghead" aria-expanded={rows.length ? isOpen : undefined}
            onClick={() => (rows.length ? toggle(key) : seeMovs(solo?.id ?? null))}>
            <GroupIcon icon={g.icon} size={36} />
            <span class="agname">
              <b>{name}</b>
              <span class={`agdiff ${tone}`}>{d === 0 ? t("igual que al {mes}", { mes: prevName }) : `${d > 0 ? "+" : "−"}${money0(Math.abs(d))} vs ${prevName}`}</span>
            </span>
            <span class="agspark" aria-label={t("Últims 6 mesos")} style={{ "--c": iconColor(g.icon) }}>
              {h.map((hv, j) => <i class={j === 5 ? "on" : ""} style={{ height: `${Math.max(2, Math.round((hv / hm) * 22))}px` }} title={`${L[j]} · ${money0(hv)}`} />)}
            </span>
            <b class="agtotal">{money0(v)}</b>
          </button>
          {isOpen && (
            <ul class="agrows">
              {rows.map((x) => (
                <li class={x.kind === "tag" ? (solo ? "tag solo" : "tag") : "sub"}>
                  <button onClick={() => seeMovs(x.id, x.tag ?? "")}>
                    <span class="agn">{x.name}</span><span class="agdots" aria-hidden="true" /><span class="agv">{money0(x.v)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </li>
      );
    };
    const section = (label: string, total: number) => <h3 class="ansec"><span>{label}</span><b>{money0(total)}</b></h3>;

    // Claus de plegat de tots els grups de la taula (perquè «Plegar tot» també hi funcioni).
    const tableKeys = BLOCKS.flatMap(({ b }) => groupsBy[b].filter((g) => g.cats.length > 1 || b === "despesa").map((g) => foldKey(b, g.name))).concat(BLOCKS.map(({ b }) => `sec:${b}`));

    if (mode === "taula") {
      body = <div class={stale ? "stale" : ""}>{tools}<TaulaAny data={yearData.data} month={month} groupsBy={groupsBy} order={ordered} shut={shut} toggle={toggle} onPick={(m, id, tag) => { setMonth(m); seeMovs(id, tag); }} /></div>;
    } else {
      body = (
        <div class={stale ? "stale" : ""}>
          {tools}
          {list.length === 0 && incList.length === 0 && invList.length === 0 && <p class="empty">{t("Encara no hi ha moviments aquest mes.")}</p>}
          {list.length > 0 && (
            <>
              {(incList.length > 0 || invList.length > 0) && section(t("Despeses"), sumOf(D, list))}
              <ul class="agroups">{list.map((n) => card("despesa", D.get(n)!, true))}</ul>
            </>
          )}
          {incList.length > 0 && <>{section(t("Ingressos"), sumOf(Inc, incList))}<ul class="agroups">{incList.map((n) => card("ingres", Inc.get(n)!, false))}</ul></>}
          {invList.length > 0 && <>{section(t("Inversió"), sumOf(Inv, invList))}<ul class="agroups">{invList.map((n) => card("inversio", Inv.get(n)!, false))}</ul></>}
        </div>
      );
    }
  }

  return (
    <>
      <header class="head ahead">
        <h1>{t("Analitzar")}</h1>
        <MonthCapsule month={month} onChange={setMonth} small right label={monthLabel(month).split(" ")[0]} />
      </header>
      <div class="seg2 wide" role="group" aria-label={t("Vista")}>
        <button class={view === "cats" ? "on" : ""} aria-pressed={view === "cats"} onClick={() => setView("cats")}>{t("Categories")}</button>
        <button class={view === "movs" ? "on" : ""} aria-pressed={view === "movs"} onClick={() => { setFilterCat(""); setFilterTag(""); setView("movs"); }}>{t("Moviments")}</button>
      </div>
      {body}
    </>
  );
}

// ---------- Taula de l'any ----------
// Com el full de l'Excel: ingressos, despeses i inversió per mesos, amb el total de l'any i l'estalvi.
// Cada bloc i cada grup es pleguen tocant-los. La primera columna queda fixa i la resta es desplaça de
// costat. El mes triat va ressaltat i les caselles sense res porten un guió gris.


function TaulaAny({ data, month, groupsBy, order, shut, toggle, onPick }: {
  data: Any | undefined; month: string; groupsBy: Record<Block, Group[]>; order: string[]; shut: Set<string>;
  toggle: (key: string) => void; onPick: (month: string, categoria: number | null, etiqueta: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const cur = Number(month.slice(5, 7)) - 1;
  // En obrir-la, el mes triat queda a la vista (amb el total, si hi cap), just a la dreta de la columna fixa.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const th = el.querySelector<HTMLElement>(`th[data-m="${cur}"]`);
    const name = el.querySelector<HTMLElement>("th.name");
    if (!th || !name) return;
    // Columna a columna: la primera visible comença just on acaba la fixa, sense xifres tallades.
    const cols = [...el.querySelectorAll<HTMLElement>("thead th:not(.name)")];
    const left = (c: HTMLElement) => c.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - name.offsetWidth;
    const want = left(th) + th.offsetWidth * 2.2 - (el.clientWidth - name.offsetWidth);
    const start = cols.find((c) => left(c) >= want - 1) ?? th;
    el.scrollLeft = Math.min(left(start), left(th));
  }, [!!data, month]);
  // La taula fa el seu propi scroll (de costat i amunt/avall) i arriba just fins a la barra de baix:
  // així la fila dels mesos i la columna dels noms queden sempre fixes.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => {
      const pane = el.closest<HTMLElement>(".pane");
      const top = el.getBoundingClientRect().top + (pane?.scrollTop ?? 0) - (pane?.getBoundingClientRect().top ?? 0);
      const bar = document.querySelector<HTMLElement>(".tabbar")?.getBoundingClientRect();
      const bottom = bar ? window.innerHeight - bar.top + 12 : 96;
      el.style.maxHeight = `${Math.max(240, (pane?.clientHeight ?? window.innerHeight) - top - bottom)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [!!data]);
  if (!data || data.year !== month.slice(0, 4) || !data.none) return <Skeleton />;
  const z = () => new Array(12).fill(0);
  const add = (a: number[], b: number[]) => a.map((x, i) => x + (b[i] ?? 0));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const rank = (n: string) => { const i = order.indexOf(n); return i < 0 ? 999 : i; };
  const n0 = (c: number) => Math.round(c / 100).toLocaleString(locale());
  const val = (c: number, i: number, cls = "", onClick?: () => void) => (
    <td class={`${cls}${i === cur ? " cur" : ""}${Math.round(c / 100) === 0 ? " nil" : ""}`} onClick={onClick}>{Math.round(c / 100) === 0 ? "–" : n0(c)}</td>
  );
  const totCell = (v: number[]) => { const t = sum(v); return <td class={`tot${Math.round(t / 100) === 0 ? " nil" : ""}`}>{Math.round(t / 100) === 0 ? "–" : n0(t)}</td>; };
  const ym = (i: number) => `${data.year}-${String(i + 1).padStart(2, "0")}`;

  const blocks = BLOCKS.map(({ b, label }) => {
    const G = groupsBy[b].map((g) => {
      const subs = g.cats.map((c) => ({ c, v: data.cats[String(c.id)] ?? z(), tags: Object.entries(data.tags[String(c.id)] ?? {}).sort((x, y) => sum(y[1]) - sum(x[1])) }));
      return { name: g.name, icon: g.icon, subs, v: subs.reduce((a, s) => add(a, s.v), z()) };
    });
    if (sum(data.none[b]) !== 0) G.push({ name: t("Sense categoria"), icon: "none", subs: [], v: data.none[b] });
    const list = G.filter((g) => sum(g.v) !== 0)
      .sort((x, y) => (b === "despesa" ? rank(x.name) - rank(y.name) : 0) || sum(y.v) - sum(x.v));
    return { b, label, list, total: list.reduce((a, g) => add(a, g.v), z()) };
  });
  if (blocks.every((x) => x.list.length === 0)) return <p class="empty">{t("Encara no hi ha moviments aquest any.")}</p>;
  const tot = Object.fromEntries(blocks.map((x) => [x.b, x.total])) as Record<Block, number[]>;
  const estalvi = tot.ingres.map((x, i) => x - tot.despesa[i] - tot.inversio[i]);

  return (
    <div class="ytable card" ref={wrap} data-noswipe>
      <table>
        <thead>
          <tr><th class="name">{data.year}</th>{months3().map((m, i) => <th data-m={i} class={i === cur ? "cur" : ""}>{m}</th>)}<th class="tot">{t("Total")}</th></tr>
        </thead>
        {blocks.filter((x) => x.list.length).map(({ b, label, list, total }) => {
          const secOpen = !shut.has(`sec:${b}`);
          return (
            <tbody class={`blk ${b}`}>
              <tr class="sec" onClick={() => toggle(`sec:${b}`)} aria-expanded={secOpen}>
                <th class="name"><span class="secn"><svg class={`chev${secOpen ? " open" : ""}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>{label}</span></th>
                {total.map((c, i) => val(c, i))}{totCell(total)}
              </tr>
              {secOpen && list.map((g) => {
                const solo = g.subs.length === 1;
                const rows: { name: string; id: number; tag: string; v: number[]; tagRow: boolean }[] = [];
                for (const s of g.subs.filter((s) => sum(s.v) !== 0)) {
                  if (!solo) rows.push({ name: s.c.name, id: s.c.id, tag: "", v: s.v, tagRow: false });
                  for (const [t, v] of s.tags) rows.push({ name: t, id: s.c.id, tag: t, v, tagRow: true });
                }
                const key = foldKey(b, g.name);
                const isOpen = rows.length > 0 && !shut.has(key);
                const soloId = g.subs[0]?.c.id ?? null;
                return (
                  <>
                    <tr class={`g${rows.length ? " fold" : ""}`} onClick={() => rows.length && toggle(key)} aria-expanded={rows.length ? isOpen : undefined}>
                      <th class="name"><span class="gn"><GroupIcon icon={g.icon} size={24} /><span class="nm">{g.name}</span></span></th>
                      {g.v.map((c, i) => val(c, i, "", rows.length || !c ? undefined : () => onPick(ym(i), soloId, "")))}
                      {totCell(g.v)}
                    </tr>
                    {isOpen && rows.map((x, j) => (
                      <tr class={`s${x.tagRow && !solo ? " t" : ""}${j % 2 ? "" : " z"}`}>
                        <th class="name"><span class="nm">{x.name}</span></th>
                        {x.v.map((c, i) => val(c, i, "", c ? () => onPick(ym(i), x.id, x.tag) : undefined))}
                        {totCell(x.v)}
                      </tr>
                    ))}
                  </>
                );
              })}
            </tbody>
          );
        })}
        <tfoot>
          <tr><th class="name">{t("Estalvi")}</th>{estalvi.map((c, i) => val(c, i, c < 0 ? "neg" : ""))}{totCell(estalvi)}</tr>
        </tfoot>
      </table>
    </div>
  );
}

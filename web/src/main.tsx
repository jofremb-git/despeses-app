import { render } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "preact/hooks";
import { ApiError, entrar, type Allocation, type Catalog, type Tx } from "./api";
import { App, type AppState } from "./ctx";
import { Deutes, Skeleton } from "./screens";
import { Inici } from "./inici";
import { Revisar } from "./revisar";
import { Analitzar } from "./analitzar";
import { Ajustos, AjustosSec, isSection } from "./ajustos";
import { Fitxa } from "./fitxa";
import { AltaManual } from "./afegir";
import { clearCache, fetchCached, peek, prefetch, useApiData } from "./cache";
import { onCua, pendents, useCua, vigilaCua } from "./cua";
import { applyOps } from "./cua-vista";
import { AvisCua } from "./canvis";
import { thisMonth, usa } from "./fmt";
import { fastTap } from "./ui";
import { passed, rubber, useSwipeArea } from "./swipe";
import { vigilaVersio } from "./versio";
import "./styles.css";
import { carregaIdioma, msg, t, tn } from "./idioma";

/** Només es baixa a una instal·lació nova. */
const carregaAssistent = () => import("./assistent");

// ---------- Router mínimo ----------

function usePath(): [string, (p: string) => void] {
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    history.scrollRestoration = "manual";
    const on = () => setPath(location.pathname + location.search);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  const go = useCallback((p: string) => {
    if (p === location.pathname + location.search) return;
    history.pushState(null, "", p);
    setPath(p);
  }, []);
  return [path, go];
}

// Inici · Revisar · Analitzar · Deutes, i el + a part (com les barres d'iOS 26).
// Ajustos s'obre amb la roda d'Inici, per sobre de tot.
const TABS = [
  { path: "/", label: msg("Inici"), icon: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" },
  { path: "/revisar", label: msg("Revisar"), icon: "M4 6h16M4 12h10M4 18h7M15 16l2 2 4-4" },
  { path: "/analitzar", label: msg("Analitzar"), icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { path: "/deutes", label: msg("Deutes"), icon: "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a6 6 0 0 1 12 0M17 11a3 3 0 1 0 0-6M22 21a5 5 0 0 0-5-5" },
];
/** Adreces antigues (enllaços desats, la tornada del banc) cap a les pestanyes noves. */
const ALIAS: Record<string, string> = { "/moviments": "/analitzar", "/persones": "/deutes" };
const EASE = "cubic-bezier(.25,1,.5,1)";

function Root() {
  const [path, go] = usePath();
  // El catàleg guardat al mòbil permet pintar l'app a l'instant en obrir-la.
  const [desat, setCat] = useState<Catalog | null>(() => peek<Catalog>("/cataleg") ?? null);
  const [authError, setAuthError] = useState(false);
  const [sheet, setSheet] = useState<{ kind: "tx"; tx: Tx; onDone?: () => void } | { kind: "manual"; onDone?: () => void } | null>(null);
  /** El servidor acaba de dir que falta l'assistent. La còpia del catàleg al mòbil pot ser d'abans de passar-lo. */
  const [falta, setFalta] = useState(false);
  const [Primer, setPrimer] = useState<null | (Awaited<ReturnType<typeof carregaAssistent>>["Assistent"])>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const reloadCatalog = useCallback(async () => {
    try {
      const c = await fetchCached<Catalog>("/cataleg");
      setCat(c); setFalta(!!c.pendent);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { clearCache(); setAuthError(true); }
    }
  }, []);

  useEffect(() => {
    reloadCatalog().then(() => !peek<Catalog>("/cataleg")?.pendent && prefetch([`/resum?mes=${thisMonth()}`, "/moviments?revisar=1", `/moviments?mes=${thisMonth()}`, "/persones", "/compartides"]));
  }, []);
  // El número de Revisar. Es demana alhora que el catàleg (Inici fa la mateixa petició, i s'aprofita) i surt ja en
  // obrir amb el que hi havia l'últim cop. Els canvis que encara s'envien ja no hi compten.
  const { data: resum } = useApiData<{ pending: number }>(`/resum?mes=${thisMonth()}`, [version]);
  const cua = useCua().pendents;
  const cat = useMemo(() => desat && applyOps("/cataleg", desat, cua), [desat, cua.map((o) => o.id).join()]);
  const list = peek<Tx[]>("/moviments?revisar=1");
  const pending = Math.max(0, (resum?.pending ?? 0) - (list ? list.length - applyOps("/moviments?revisar=1", list, pendents()).length : 0));
  useEffect(() => {
    const on = () => { setOnline(navigator.onLine); if (navigator.onLine) setVersion((v) => v + 1); };
    addEventListener("online", on);
    addEventListener("offline", on);
    // En tornar a obrir l'app des de segon pla, refresca les dades.
    const vis = () => { if (document.visibilityState === "visible") setVersion((v) => v + 1); };
    document.addEventListener("visibilitychange", vis);
    return () => { removeEventListener("online", on); removeEventListener("offline", on); document.removeEventListener("visibilitychange", vis); };
  }, []);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    setTimeout(() => setToastMsg((x) => (x === m ? null : x)), 2600);
  }, []);

  useEffect(() => { if (falta) carregaAssistent().then((m) => setPrimer(() => m.Assistent), () => {}); }, [falta, online]);

  const tags = useRef(desat?.tags);
  tags.current = desat?.tags;
  useEffect(() => onCua((e) => {
    if (e.type === "sessio") { clearCache(); setAuthError(true); } // la cua no s'esborra: s'enviarà quan tornis a entrar
    // Ja és tot al servidor: es tornen a demanar els totals.
    if (e.type === "buida") setVersion((v) => v + 1);
    if (e.type === "rebutjat") toast(t("Un canvi no s'ha pogut desar"));
    if (e.type === "desat") {
      if (e.res.saltats?.length) toast(tn(e.res.saltats.length, "Un moviment ha canviat: torna'l a mirar", "{n} moviments han canviat: torna'ls a mirar"));
      if (e.res.aplicats) toast(t("Aplicat a {n} més", { n: e.res.aplicats }));
      const b = (e.op.body ?? {}) as { allocations?: Allocation[]; tag?: string | null; category_id?: number | null };
      if ([...(b.allocations ?? []), b].some((a) => a.tag && !(tags.current ?? []).some((x) => x.category_id === a.category_id && x.tag === a.tag))) { setCat((c) => peek<Catalog>("/cataleg") ?? c); reloadCatalog(); }
    }
  }), []);

  const state: AppState = {
    cat, reloadCatalog, toast, version, go,
    bump: () => setVersion((v) => v + 1),
    openTx: (tx, onDone) => setSheet({ kind: "tx", tx, onDone }),
    openManual: (onDone) => setSheet({ kind: "manual", onDone }),
  };

  if (authError) {
    return (
      <main class="center">
        <h1>{t("Entra a Despeses")}</h1>
        <p class="muted">{t("Només cal fer-ho un cop en aquest dispositiu. Després quedarà recordat.")}</p>
        {pendents().length > 0 && <p class="muted">{tn(pendents().length, "Tens 1 canvi per enviar. S'enviarà quan entris.", "Tens {n} canvis per enviar. S'enviaran quan entris.")}</p>}
        <button class="btn primary" onClick={entrar}>{t("Entrar")}</button>
      </main>
    );
  }
  if (!cat) return <main class="screen"><Skeleton /></main>;
  usa(cat.config?.moneda ?? "EUR");
  // Queda obert fins que es tanca, encara que el catàleg ja digui que la base està a punt: el banc és l'últim pas.
  if (Primer) return <App.Provider value={state}><Primer onDone={(p) => { setPrimer(null); state.bump(); if (p) go(p); }} /></App.Provider>;
  if (cat.pendent) return <main class="screen"><Skeleton /></main>;

  const route0 = path.split("?")[0];
  const route = ALIAS[route0] ?? route0;

  const closeSheet = (saved: boolean) => {
    const done = sheet?.onDone;
    setSheet(null);
    if (saved) done?.();
  };

  return (
    <App.Provider value={state}>
      <div class="statusbar" aria-hidden="true" />
      <Pager path={path} route={route} go={go} pending={pending} onAdd={() => state.openManual()} />
      {(route === "/ajustos" || route.startsWith("/ajustos/")) && <Pushed onBack={() => (history.length > 1 ? history.back() : go("/"))}><Ajustos /></Pushed>}
      {route.startsWith("/ajustos/") && isSection(route.slice(9)) && (
        <Pushed key={route} onBack={() => (history.length > 1 ? history.back() : go("/ajustos"))}><AjustosSec sec={route.slice(9) as never} /></Pushed>
      )}
      {sheet?.kind === "tx" && <Fitxa tx={sheet.tx} onClose={closeSheet} />}
      {sheet?.kind === "manual" && <AltaManual onClose={closeSheet} />}
      <AvisCua online={online} />
      {toastMsg && <div class="toast glass" role="status">{toastMsg}</div>}
    </App.Provider>
  );
}

// ---------- Les quatre pestanyes, una al costat de l'altra ----------
// Lliscar de costat les passa amb el dit (com a Instagram). Cada pestanya té el seu propi scroll,
// de manera que en tornar-hi és on l'havies deixat. Es munten en visitar-les o quan són al costat.

function Pager({ path, route, go, pending, onAdd }: { path: string; route: string; go: (p: string) => void; pending: number; onAdd: () => void }) {
  const idx0 = TABS.findIndex((t) => t.path === route);
  const idx = idx0 < 0 ? 0 : idx0;
  const pagerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLSpanElement>(null);
  const panes = useRef<(HTMLElement | null)[]>([]);
  const [mounted, setMounted] = useState<Set<number>>(() => new Set([idx, idx - 1, idx + 1].filter((i) => i >= 0 && i < TABS.length)));
  // Analitzar es torna a muntar només si canvia el seu filtre (p. ex. ve d'un enllaç a una categoria).
  const anKey = useRef(route === "/analitzar" ? path : "/analitzar");
  if (route === "/analitzar") anKey.current = path;

  useEffect(() => {
    const want = [idx, idx - 1, idx + 1].filter((i) => i >= 0 && i < TABS.length && !mounted.has(i));
    if (want.length) setMounted(new Set([...mounted, ...want]));
  }, [idx]);
  // Un cop pintada la primera, la resta es prepara en segon pla: el primer lliscament ja és fluid.
  useEffect(() => { const t = setTimeout(() => setMounted(new Set(TABS.map((_, i) => i))), 600); return () => clearTimeout(t); }, []);

  const place = (pos: number, animate: boolean) => {
    const tr = trackRef.current, lens = lensRef.current;
    const ms = animate ? `transform .42s ${EASE}` : "none";
    if (tr) { tr.style.transition = ms; tr.style.transform = `translate3d(${-pos * 100}vw,0,0)`; }
    if (lens) { lens.style.transition = animate ? `transform .45s cubic-bezier(.3,1.3,.5,1)` : "none"; lens.style.transform = `translateX(${pos * 100}%)`; }
  };
  const first = useRef(true);
  useLayoutEffect(() => { place(idx, !first.current); first.current = false; }, [idx]);

  useSwipeArea(pagerRef, {
    dirs: "both",
    move: (dx) => {
      const w = innerWidth;
      let d = dx;
      if ((idx === 0 && d > 0) || (idx === TABS.length - 1 && d < 0)) d = rubber(d);
      const tr = trackRef.current;
      if (tr) { tr.style.transition = "none"; tr.style.transform = `translate3d(${-idx * w + d}px,0,0)`; }
      const lens = lensRef.current;
      if (lens) { lens.style.transition = "none"; lens.style.transform = `translateX(${(idx - d / w) * 100}%)`; }
    },
    end: (dx, v) => {
      const dir = passed(dx, v, innerWidth, 0.25);
      const next = Math.max(0, Math.min(TABS.length - 1, idx - dir));
      if (next !== idx) go(TABS[next].path);
      else place(idx, true);
    },
  });

  // La barra: tocar una pestanya hi va; arrossegar el dit per sobre la canvia a mesura que passa.
  const barRef = useRef<HTMLElement>(null);
  const barDrag = useRef<{ x: number; moved: boolean } | null>(null);
  const tabAt = (x: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(TABS.length - 1, Math.floor(((x - r.left) / r.width) * TABS.length)));
  };
  const onBarDown = (e: PointerEvent) => { barDrag.current = { x: e.clientX, moved: false }; };
  const onBarMove = (e: PointerEvent) => {
    const d = barDrag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 8) return;
    d.moved = true;
    const k = tabAt(e.clientX);
    if (TABS[k].path !== route) go(TABS[k].path);
  };
  const onBarUp = () => { barDrag.current = null; };
  const tapTab = (k: number) => {
    // Com a iOS: tocar la pestanya on ja ets torna a dalt de tot.
    if (k === idx && path === TABS[k].path) panes.current[k]?.scrollTo({ top: 0, behavior: "smooth" });
    else go(TABS[k].path);
  };

  return (
    <>
      <div class="pager" ref={pagerRef}>
        <div class="track" ref={trackRef}>
          {TABS.map((x, k) => (
            <main
              class="pane" key={x.path} ref={(el) => { panes.current[k] = el; }}
              inert={k !== idx ? true : undefined} aria-hidden={k !== idx ? true : undefined}
            >
              {/* Inici ocupa just la pantalla: no fa scroll. */}
              <div class={`screen ${k === 0 ? "fit" : ""}`}>
                {mounted.has(k) && (k === 0 ? <Inici /> : k === 1 ? <Revisar /> : k === 2 ? <Analitzar key={anKey.current} /> : <Deutes />)}
              </div>
            </main>
          ))}
        </div>
      </div>
      <nav class="tabbar glass" ref={barRef} aria-label={t("Pestanyes")}
        onPointerDown={(e) => onBarDown(e as PointerEvent)} onPointerMove={(e) => onBarMove(e as PointerEvent)} onPointerUp={onBarUp} onPointerCancel={onBarUp}>
        <span class="lens" ref={lensRef} aria-hidden="true" />
        {TABS.map((x, k) => (
          <a href={x.path} class={k === idx ? "on" : ""} aria-current={k === idx ? "page" : undefined} {...fastTap(() => tapTab(k))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={x.icon} /></svg>
            <span>{t(x.label)}</span>
            {k === 1 && pending > 0 && <b class="badge">{pending > 99 ? "99+" : pending}</b>}
          </a>
        ))}
      </nav>
      <button class="tabadd glass" aria-label={t("Afegir moviment")} {...fastTap(onAdd)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </>
  );
}

// ---------- Pàgina per sobre (Ajustos) ----------
// Entra des de la dreta i es tanca lliscant-la cap a la dreta, sense botó «enrere».

function Pushed({ onBack, children }: { onBack: () => void; children: preact.ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const leave = () => {
    const el = ref.current;
    if (!el || leaving.current) return;
    leaving.current = true;
    el.style.transition = `transform .3s ${EASE}`;
    el.style.transform = "translate3d(100%,0,0)";
    setTimeout(onBack, 280);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && leave();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  useSwipeArea(ref, {
    dirs: "right",
    move: (dx) => { const el = ref.current!; el.style.transition = "none"; el.style.transform = `translate3d(${Math.max(0, dx)}px,0,0)`; },
    end: (dx, v) => {
      if (passed(dx, v, innerWidth, 0.3) > 0) leave();
      else { const el = ref.current!; el.style.transition = `transform .35s ${EASE}`; el.style.transform = ""; }
    },
  });
  return <div class="pushed" ref={ref}><div class="screen">{children}</div></div>;
}

// Abans de pintar: si aquesta versió fallés, encara buscaria la que ho arregla.
vigilaVersio();
vigilaCua();
carregaIdioma().then(() => render(<Root />, document.getElementById("app")!));

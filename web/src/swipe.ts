import { useEffect, useRef } from "preact/hooks";

// ---------- Lliscaments horitzontals ----------
// Un sol àrbitre per a tots els gestos de costat: canviar de pestanya, lliscar una targeta de
// Revisar o una fila de Deutes, i tornar enrere des d'Ajustos.
//
// Regles (pensades perquè cap gest es confongui amb un altre):
//  1. La direcció es decideix als primers ~10 px i ja no canvia. Si el dit va més avall que de
//     costat, és scroll i no passa res més.
//  2. Des de la vora (EDGE px de cada costat) el gest és sempre de l'àrea (canviar de pestanya),
//     encara que comenci sobre una targeta.
//  3. Des del mig d'un element lliscable ([data-swipe]) el gest és de l'element, si accepta aquella
//     direcció; si no (p. ex. una fila que només llisca cap a l'esquerra), passa a l'àrea.
//  4. Un gest de costat mai acaba en un toc: el «click» que segueix s'ignora.

export const EDGE = 28;
const LOCK = 10;

export type Dirs = "both" | "left" | "right";
export interface SwipeHandler {
  dirs: Dirs;
  /** El dit es mou: dx des d'on ha començat (px). */
  move: (dx: number) => void;
  /** El dit s'aixeca: dx final i velocitat (px/ms, positiva cap a la dreta). */
  end: (dx: number, v: number) => void;
}

const items = new WeakMap<Element, { current: SwipeHandler | null }>();
let blockedUntil = 0;
/** Un altre gest (p. ex. reordenar) té el dit: cap àrea ni element no ha de reaccionar. */
let claimed = false;
export const claim = (on: boolean) => { claimed = on; };

const allows = (d: Dirs, dx: number) => d === "both" || (d === "left" ? dx < 0 : dx > 0);

// Després d'un lliscament, el navegador pot enviar un «click» en aixecar el dit: no ha d'activar res.
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    if (Date.now() < blockedUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}

/** Registra un element lliscable (ha de portar l'atribut data-swipe). */
export function useSwipeItem(handler: SwipeHandler | null) {
  const ref = useRef<HTMLElement | null>(null);
  const h = useRef<SwipeHandler | null>(handler);
  h.current = handler;
  const set = (el: HTMLElement | null) => {
    if (el && el !== ref.current) items.set(el, h);
    ref.current = el;
  };
  return set;
}

/** Fa que un element (una àrea: el passador de pestanyes, una pàgina superposada) gestioni lliscaments. */
export function useSwipeArea(ref: { current: HTMLElement | null }, handler: SwipeHandler & { enabled?: () => boolean }) {
  const h = useRef(handler);
  h.current = handler;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let g: {
      id: number; x: number; y: number; owner: SwipeHandler | null; item: SwipeHandler | null;
      state: "wait" | "h" | "off"; lx: number; lt: number; v: number;
    } | null = null;

    const down = (e: PointerEvent) => {
      if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || claimed) return;
      if (h.current.enabled && !h.current.enabled()) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [data-noswipe]")) return;
      const r = el.getBoundingClientRect();
      const edge = e.clientX - r.left < EDGE || r.right - e.clientX < EDGE;
      const itemEl = edge ? null : t.closest("[data-swipe]");
      const item = itemEl && el.contains(itemEl) ? items.get(itemEl)?.current ?? null : null;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, owner: null, item, state: "wait", lx: e.clientX, lt: e.timeStamp, v: 0 };
    };
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id || g.state === "off") return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (g.state === "wait") {
        if (claimed) { g.state = "off"; return; }
        if (Math.abs(dy) > LOCK && Math.abs(dy) >= Math.abs(dx)) { g.state = "off"; return; }
        if (Math.abs(dx) <= LOCK || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        g.owner = g.item && allows(g.item.dirs, dx) ? g.item : allows(h.current.dirs, dx) ? h.current : null;
        if (!g.owner) { g.state = "off"; return; }
        g.state = "h";
        // Amb el ratolí (proves a l'ordinador) cal capturar el punter; amb el dit ja ho fa el navegador.
        if (e.pointerType === "mouse") try { el.setPointerCapture(e.pointerId); } catch { /* res */ }
        // A partir d'aquí comptem des d'on s'ha decidit la direcció: el moviment no fa un salt.
        g.x = e.clientX - Math.sign(dx) * 0.0001;
      }
      const dt = e.timeStamp - g.lt;
      if (dt > 0) g.v = 0.7 * ((e.clientX - g.lx) / dt) + 0.3 * g.v;
      g.lx = e.clientX; g.lt = e.timeStamp;
      g.owner!.move(e.clientX - g.x);
    };
    const up = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const cur = g; g = null;
      if (cur.state !== "h" || !cur.owner) return;
      blockedUntil = Date.now() + 350;
      const v = e.timeStamp - cur.lt > 80 ? 0 : cur.v;
      cur.owner.end(e.type === "pointercancel" ? 0 : e.clientX - cur.x, e.type === "pointercancel" ? 0 : v);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, []);
}

/** Decideix si un lliscament s'ha de completar: prou lluny o prou ràpid en aquella direcció. */
export function passed(dx: number, v: number, width: number, frac = 0.3): number {
  if (dx > width * frac || (v > 0.45 && dx > 24)) return 1;
  if (dx < -width * frac || (v < -0.45 && dx < -24)) return -1;
  return 0;
}

/** Resistència en passar del límit (com quan arribes a la primera o l'última pestanya). */
export const rubber = (d: number) => Math.sign(d) * Math.min(Math.abs(d) / 3, 60);

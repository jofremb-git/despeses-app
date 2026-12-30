// Versions noves de l'app. S'obre sempre des de la còpia del mòbil (web/sw.js) i, per sota, es mira si n'hi ha una
// de nova: en obrir i en tornar a primer pla. Quan ja s'ha baixat sencera, es posa sola en un moment que no molesti:
//  - si encara no has tocat res des que l'has oberta, a l'instant i sense parpelleig;
//  - si no, quan l'app passa a segon pla;
//  - i, si tampoc pot ser, el proper cop que l'obris: sense cap finestra oberta, el navegador ja la canvia sol.
// Mai amb un full obert, text o una tria a mitges, un «Desfer» a la vista o una cosa desant-se.
import { isWriting } from "./api";
import { isSaving } from "./cua";

const mine = document.querySelector<HTMLMetaElement>('meta[name="versio"]')?.content ?? "";
const TRIED = "versio-provada";
/** Si has estat fora aquesta estona, tornar és com obrir l'app de nou: els «Desfer» d'abans ja no compten. */
const LONG_AWAY = 10 * 60_000;
let touched = false;
let hiddenAt = 0;
let fresh = false; // has tornat després d'una bona estona i encara no has tocat res
let reg: ServiceWorkerRegistration | null = null;
/** La versió que ja controla la pàgina però encara no es veu (s'espera un bon moment per recarregar). */
let ready: string | null = null;

/** Hi ha alguna cosa a mitges que es perdria en recarregar? */
function busy(): boolean {
  if (isWriting() || isSaving() || document.querySelector(".overlay, [data-ocupat]")) return true;
  // Les pestanyes que no es veuen segueixen muntades: un «Desfer» o una cerca que has deixat enrere no fan esperar.
  const seen = (e: Element) => !e.closest("[inert]");
  if (!fresh && [...document.querySelectorAll(".rdone")].some(seen)) return true;
  return [...document.querySelectorAll<HTMLInputElement>("input, textarea")].some((i) => !["checkbox", "radio"].includes(i.type) && i.value !== "" && seen(i));
}
const goodMoment = () => (document.visibilityState === "hidden" || !touched) && !busy();

const versionOf = (w: ServiceWorker) => new Promise<string | null>((ok) => {
  const ch = new MessageChannel();
  const t = setTimeout(() => ok(null), 2000);
  ch.port1.onmessage = (e) => { clearTimeout(t); ok(e.data); };
  w.postMessage("versio", [ch.port2]);
});

/** Si hi ha una versió nova a punt i és bon moment, la posa. */
async function apply() {
  if (ready) {
    if (!goodMoment()) return;
    // Un sol intent per versió: si alguna cosa anés malament, no es quedaria recarregant sense parar.
    try { if (sessionStorage.getItem(TRIED) === ready) return; sessionStorage.setItem(TRIED, ready); } catch { return; }
    location.replace(location.href);
    return;
  }
  const w = reg?.waiting;
  if (!w) return;
  // Si és la mateixa versió que ja es veu (ha arribat per la xarxa), activar-la no canvia res a la pantalla.
  if (goodMoment() || (await versionOf(w)) === mine) w.postMessage("activa");
}

const check = () => { reg?.update().catch(() => { /* sense xarxa: ja es tornarà a mirar */ }); };

export function vigilaVersio() {
  if (!("serviceWorker" in navigator) || location.hostname === "localhost") return;
  const sw = navigator.serviceWorker;
  for (const t of ["pointerdown", "keydown", "wheel"]) addEventListener(t, () => { touched = true; fresh = false; }, { capture: true, passive: true });
  sw.addEventListener("controllerchange", async () => {
    const v = sw.controller && (await versionOf(sw.controller));
    if (v && v !== mine) { ready = v; apply(); }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else {
      if (hiddenAt && Date.now() - hiddenAt > LONG_AWAY) { touched = false; fresh = true; }
      check();
    }
    apply();
  });
  addEventListener("versio-antiga", check);
  sw.register("/sw.js", { updateViaCache: "none" }).then((r) => {
    reg = r;
    const follow = (w: ServiceWorker | null) => w?.addEventListener("statechange", () => { if (w.state === "installed") apply(); });
    follow(r.installing);
    r.addEventListener("updatefound", () => follow(r.installing));
    apply();
    check();
  }).catch(() => { /* sense service worker, l'app va per la xarxa */ });
}

import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { t } from "./idioma";

/** Una pantalla que es fa servir poc: el seu codi no es carrega en obrir l'app, sinó quan surt. La còpia del mòbil ja el té. */
export function diferit<P extends object>(load: () => Promise<ComponentType<P>>) {
  let C: ComponentType<P> | null = null;
  return function Diferit(props: P) {
    const [, ready] = useState(false);
    const [err, setErr] = useState(false);
    useEffect(() => { if (!C) load().then((c) => { C = c; ready(true); }, () => setErr(true)); }, []);
    return C ? <C {...props} /> : err ? <p class="error ajerr">{t("No s'ha pogut obrir. Torna-ho a provar amb connexió.")}</p> : null;
  };
}

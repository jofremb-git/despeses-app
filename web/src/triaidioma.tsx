import { LANGS, LANG_NAME, canviaIdioma, chosen, deviceLang, t, type Lang } from "./idioma";

/** Tria l'idioma d'aquest dispositiu. L'app es torna a obrir en canviar-lo. */
export function TriaIdioma() {
  return (
    <select class="tria" value={chosen() ?? ""} onChange={(e) => canviaIdioma((e.currentTarget.value || null) as Lang | null)}>
      <option value="">{t("El del mòbil ({idioma})", { idioma: LANG_NAME[deviceLang()] })}</option>
      {LANGS.map((l) => <option value={l} lang={l}>{LANG_NAME[l]}</option>)}
    </select>
  );
}

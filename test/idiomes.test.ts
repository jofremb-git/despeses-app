import { describe, expect, it } from "vitest";
import { TEXTOS_APP, TEXTOS_SERVIDOR } from "./textos";
import { TEXTOS } from "../src/worker/textos";
import { Avis, importe, langOf, logText, readLog, tr } from "../src/worker/idioma";
import { INITIAL_LANGS, TAG_NAMES, tagOf } from "../src/shared/idiomes";
import { entrar } from "../src/worker/entrar";
import es from "../web/src/idiomes/es";
import en from "../web/src/idiomes/en";
import fr from "../web/src/idiomes/fr";
import it_ from "../web/src/idiomes/it";
import pt from "../web/src/idiomes/pt";
import de from "../web/src/idiomes/de";

const APP: Record<string, Record<string, string>> = { es, en, fr, it: it_, pt, de };
/** El que una traducció no pot perdre: {variables} i etiquetes. */
const marques = (s: string) => (s.match(/\{\w+\}|<\/?\w+[^>]*>/g) ?? []).sort().join(" ");
const req = (accept?: string, path = "/") => new Request(`https://app.test${path}`, accept ? { headers: { "Accept-Language": accept } } : undefined);

describe("traduccions", () => {
  it("troba els textos del codi", () => {
    expect(TEXTOS_APP().length).toBeGreaterThan(400);
    expect(TEXTOS_SERVIDOR().length).toBeGreaterThan(80);
  });
  for (const [l, dic] of Object.entries(APP)) it(`${l}: ni en falta cap ni en sobra, i conserven les variables`, () => {
    const ca = TEXTOS_APP();
    expect(ca.filter((x) => !dic[x])).toEqual([]);
    expect(Object.keys(dic).filter((x) => !ca.includes(x))).toEqual([]);
    expect(ca.filter((x) => marques(x) !== marques(dic[x]))).toEqual([]);
  });
  it("servidor: tots els idiomes, sense textos de més i amb les variables", () => {
    const ca = TEXTOS_SERVIDOR();
    expect(ca.filter((x) => TEXTOS[x]?.filter(Boolean).length !== INITIAL_LANGS.length - 1)).toEqual([]);
    expect(Object.keys(TEXTOS).filter((x) => !ca.includes(x))).toEqual([]);
    expect(ca.filter((x) => TEXTOS[x].some((y) => marques(y) !== marques(x)))).toEqual([]);
  });
  it("tres lletres a tots els mesos", () => {
    const k = "gen feb mar abr mai jun jul ago set oct nov des";
    for (const d of Object.values(APP)) expect(d[k].split(" ").map((x) => x.length)).toEqual(Array(12).fill(3));
  });
});

describe("idioma del servidor", () => {
  it("fa cas de l'adreça, després del dispositiu, i si no el coneix respon en anglès", () => {
    expect(langOf(req("fr-CH,fr;q=0.9,en;q=0.8"))).toBe("fr");
    expect(langOf(req("sv-SE,sv;q=0.9,de;q=0.5"))).toBe("de");
    expect(langOf(req("sv-SE"))).toBe("en");
    expect(langOf(req("fr", "/api/exporta?idioma=pt"))).toBe("pt");
    expect(langOf(req("fr", "/api/exporta?idioma=xx"))).toBe("fr");
    expect(langOf(req())).toBe("ca");
    expect(langOf(req("*"))).toBe("ca");
  });
  it("omple les variables i deixa igual el que no sap", () => {
    expect(tr("es", "Falta el secret {nom} a Cloudflare", { nom: "X" })).toBe("Falta el secreto X en Cloudflare");
    expect(tr("de", "un text desconegut")).toBe("un text desconegut");
  });
  it("el registre es llegeix en l'idioma de qui mira, i els textos d'abans es queden igual", () => {
    const d = logText(new Avis("Falta el secret {nom} a Cloudflare", { nom: "X" }), "Banc Alfa");
    expect(readLog("es", d)).toBe("Banc Alfa: Falta el secreto X en Cloudflare");
    expect(readLog("ca", d)).toBe("Banc Alfa: Falta el secret X a Cloudflare");
    expect(readLog("es", "error antic")).toBe("error antic");
    expect(readLog("es", null)).toBeNull();
    expect(readLog("es", '{"ca":trencat')).toBe('{"ca":trencat');
  });
  it("el que s'ha rebut i els imports s'escriuen bé", () => {
    const d = logText(new Avis("Base64 no vàlid"), undefined, "abc");
    expect(readLog("en", d)).toBe("Invalid Base64 ← abc");
    expect([importe("en", -1250), importe("ca", -1250)]).toEqual(["-12.50", "-12,50"]);
  });
  it("una etiqueta es reconeix en qualsevol idioma, i el nom és el mateix a l'app i al catàleg inicial", () => {
    for (const l of INITIAL_LANGS) expect([tagOf(TAG_NAMES.subscription[l]), tagOf(TAG_NAMES.destination[l])]).toEqual(["subscription", "destination"]);
    for (const [l, d] of Object.entries(APP)) expect([d["Subscripció"], d["Destinació"]]).toEqual([TAG_NAMES.subscription[l as "es"], TAG_NAMES.destination[l as "es"]]);
    expect([tagOf(""), tagOf(null), tagOf("Projecte")]).toEqual([null, null, null]);
  });
  it("la pàgina d'entrada surt en l'idioma del navegador", async () => {
    const html = await (await entrar(req("de-DE", "/entrar"), {} as never)).text();
    expect(html).toContain('lang="de"');
    expect(html).toContain("Der Zugangsschlüssel fehlt");
  });
});

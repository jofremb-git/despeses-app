import { useMemo, useRef, useState } from "preact/hooks";
import { api, type Allocation, type Person, type Tx } from "./api";
import { useApp } from "./ctx";
import { desa } from "./cua";
import { whatOf } from "./canvis";
import { Sheet } from "./fitxa";
import { amountText, dayLong, money, monthLabel, parseEuros, symbol } from "./fmt";
import { BankIcon } from "./ui";
import { catLabel, groupsOf } from "./groups";
import { GroupIcon, iconOf } from "./groupicon";
import { splitShared } from "../../src/shared/logic";
import { t, tn } from "./idioma";

// ---------- Repartir un deute ----------
// Un sol full amb tres preguntes: amb qui (persones, una de nova o un grup sense noms),
// quina part és teva (a parts iguals, te'l tornen tot o un import) i la categoria de la
// teva part. El mes, la nota i la regla queden plegats a «Més detalls».

/** Colors dels cercles de les persones: sempre el mateix per a cada una. */
const AVATARS: [string, string][] = [
  ["#F7F0DA", "#6E5410"], ["#F9E4EC", "#8E2B52"], ["#E3EDFA", "#1F5AA6"], ["#DFF2EF", "#17675D"], ["#EEEAFB", "#4A32A8"], ["#FBE8DC", "#8A3E14"],
];
export function avatarColors(p: Pick<Person, "id" | "color">): { background: string; color: string } {
  const [bg, fg] = AVATARS[(p.color ?? p.id) % AVATARS.length];
  return { background: bg, color: fg };
}

export function Avatar({ person, size = 34 }: { person: Pick<Person, "id" | "name" | "color">; size?: number }) {
  return (
    <span class="avatar" style={{ ...avatarColors(person), width: `${size}px`, height: `${size}px` }} aria-hidden="true">
      {person.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** Pastís petit: la part fosca és teva, la blava és la que et tornen. */
export function SplitPie({ mine, size = 18 }: { mine: "half" | "none" | "quarter"; size?: number }) {
  const d = mine === "half" ? "M16 2A14 14 0 0 0 16 30Z" : mine === "quarter" ? "M16 16L16 2A14 14 0 0 0 2 16Z" : "";
  return (
    <svg class="pie" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="14" class="pie-deu" />
      {d && <path d={d} class="pie-mine" />}
    </svg>
  );
}

type Split = "iguals" | "tot" | "import";

/** Estat inicial a partir del que ja té el moviment. */
function initial(tx: Tx, person?: number | null) {
  const a = tx.allocations;
  const total = Math.abs(tx.amount);
  const own = a.filter((x) => x.type === "despesa").reduce((s, x) => s + Math.abs(x.amount), 0);
  const rec = a.filter((x) => x.type === "recuperar");
  const group = rec.some((x) => !x.person_id);
  const people = person ? [person] : rec.filter((x) => x.person_id).map((x) => x.person_id!);
  const shared = rec.length > 0;
  const n = group ? 0 : people.length + 1;
  let split: Split = "iguals";
  if (shared && own === 0) split = "tot";
  else if (shared && n > 1 && Math.abs(own - Math.round(total / n)) > 1) split = "import";
  if (person && !shared) split = "tot";
  const cat = (a.find((x) => x.type === "despesa") ?? a.find((x) => x.category_id))?.category_id ?? null;
  return {
    people, group, split, cat,
    mine: split === "import" ? amountText(own) : "",
    count: group && own > 0 ? Math.max(2, Math.round(total / own)) : 4,
    month: a[0]?.month ?? tx.date.slice(0, 7),
  };
}

export function Repartir({ tx, person, onClose, onMore }: {
  tx: Tx; person?: number | null;
  onClose: (saved: boolean, label?: string) => void;
  /** Obre el full complet (altres tipus de moviment). */
  onMore: () => void;
}) {
  const { cat, reloadCatalog, toast } = useApp();
  const init = useMemo(() => initial(tx, person), [tx]);
  const [people, setPeople] = useState<number[]>(init.people);
  const [group, setGroup] = useState(init.group);
  const [count, setCount] = useState(init.count);
  const [split, setSplit] = useState<Split>(init.split);
  const [mineTxt, setMineTxt] = useState(init.mine);
  const [category, setCategory] = useState<number | null>(init.cat);
  const [catOpen, setCatOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [month, setMonth] = useState(init.month);
  const [note, setNote] = useState(tx.note ?? "");
  const [rule, setRule] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const result = useRef<{ saved: boolean; label?: string }>({ saved: false });

  const total = Math.abs(tx.amount);
  const n = group ? Math.max(2, count) : people.length + 1;
  const mine = split === "tot" ? 0
    : split === "import" ? (mineTxt.trim() ? parseEuros(mineTxt) : NaN)
    : Math.round(total / n);
  const okMine = !isNaN(mine) && mine >= 0 && mine < total;
  const owed = okMine ? total - mine : 0;
  const nameOf = (id: number) => cat!.people.find((p) => p.id === id)?.name ?? "?";
  const catObj = category ? cat!.categories.find((c) => c.id === category) : undefined;
  const single = !group && people.length === 1 && split === "tot";

  const togglePerson = (id: number) => {
    setGroup(false);
    setPeople(people.includes(id) ? people.filter((x) => x !== id) : [...people, id]);
  };
  const addPerson = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const r = await api<{ id: number }>("/people", { body: { name } });
      await reloadCatalog();
      setGroup(false);
      setPeople([...people, r.id]);
      setAdding(false); setNewName("");
    } catch (e) { toast((e as Error).message); }
  };

  function build(): Allocation[] | string {
    if (!group && !people.length) return t("Tria amb qui");
    if (!okMine) return split === "import" ? t("Escriu la teva part (menys que el total)") : t("La teva part no és vàlida");
    if (mine > 0 && !category) return t("Tria la categoria de la teva part");
    if (group) {
      const out: Allocation[] = [];
      if (mine > 0) out.push({ type: "despesa", category_id: category, person_id: null, amount: -mine, month });
      out.push({ type: "recuperar", category_id: category, person_id: null, amount: -(total - mine), month });
      return out;
    }
    return splitShared(tx.amount, mine, people, category, month) as Allocation[];
  }

  const save = async () => {
    const allocs = build();
    if (typeof allocs === "string") { setErr(allocs); return; }
    setBusy(true); setErr(null);
    try {
      await desa({ method: "PUT", path: `/moviments/${tx.id}`, body: { allocations: allocs, note, reviewed: true, regla: rule && single }, what: whatOf(tx) });
      const who = group ? t("Grup") : people.map(nameOf).join(", ");
      result.current = { saved: true, label: t("{qui} · {import} a recuperar", { qui: who, import: money(owed) }) };
      closeRef.current ? closeRef.current() : onClose(true, result.current.label);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const tiles: { key: Split; label: string; pie: "half" | "none" | "quarter" }[] = [
    { key: "iguals", label: t("A parts iguals"), pie: "half" },
    { key: "tot", label: t("M'ho tornen tot"), pie: "none" },
    { key: "import", label: t("Un import"), pie: "quarter" },
  ];
  const perPerson = group
    ? tn(n - 1, "{n} més: {import}", "Entre {n} més: {import} cadascú", { import: money(Math.round(owed / (n - 1))) })
    : people.length ? people.map((id) => `${nameOf(id)} ${money(Math.round(owed / people.length))}`).join(" · ") : t("Tria amb qui");

  return (
    <Sheet title={t("Qui te'l tornarà?")} noClose closeRef={closeRef} onClose={() => onClose(result.current.saved, result.current.label)}>
      <div class="rep">
        <div class="rep-tx">
          <BankIcon accountId={tx.account_id} size={32} />
          <span class="rname"><b>{tx.merchant || tx.description || t("Moviment")}</b><span>{dayLong(tx.date)}</span></span>
          <b class="ramt neg">{money(tx.amount)}</b>
        </div>

        <section>
          <h3><span>1</span> · {t("Amb qui?")}</h3>
          <div class="rep-pills">
            {cat!.people.map((p) => {
              const on = !group && people.includes(p.id);
              return (
                <button type="button" class={`rep-person ${on ? "on" : ""}`} aria-pressed={on} onClick={() => togglePerson(p.id)}>
                  <Avatar person={p} />{p.name}
                </button>
              );
            })}
            {!adding && (
              <button type="button" class="rep-new" onClick={() => setAdding(true)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>{t("Nova persona")}</button>
            )}
            <button type="button" class={`rep-group ${group ? "on" : ""}`} aria-pressed={group} onClick={() => { setGroup(!group); setPeople([]); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a6 6 0 0 1 12 0M17 11a3 3 0 1 0 0-6M22 21a5 5 0 0 0-5-5" /></svg>{t("Grup")}</button>
          </div>
          {adding && (
            <div class="rep-add">
              <input aria-label={t("Nom de la persona")} autoComplete="off" enterKeyHint="done" placeholder={t("Nom, p. ex. Marta")} value={newName}
                onInput={(e) => setNewName(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addPerson())} />
              <button type="button" class="btn deu" onClick={addPerson}>{t("Afegir")}</button>
            </div>
          )}
          {group && (
            <div class="rep-count">
              <span>{t("Quants éreu, tu inclòs")}</span>
              <button type="button" aria-label={t("Un menys")} onClick={() => setCount(Math.max(2, count - 1))}>−</button>
              <b>{Math.max(2, count)}</b>
              <button type="button" aria-label={t("Un més")} onClick={() => setCount(Math.min(30, count + 1))}>+</button>
            </div>
          )}
        </section>

        <section>
          <h3><span>2</span> · {t("Quina part és teva?")}</h3>
          <div class="rep-tiles">
            {tiles.map((x) => (
              <button type="button" class={split === x.key ? "on" : ""} aria-pressed={split === x.key} onClick={() => setSplit(x.key)}>
                <SplitPie mine={x.pie} size={40} />
                <b>{x.label}</b>
              </button>
            ))}
          </div>
          <div class="rep-legend"><span><i class="mine" />{t("Teu")}</span><span><i class="deu" />{t("Te'l tornen")}</span></div>
          {split === "import" && (
            <label class="rep-mine">
              <span>{t("La meva part ({moneda})", { moneda: symbol() })}</span>
              <input inputMode="decimal" placeholder="0,00" value={mineTxt} onInput={(e) => setMineTxt(e.currentTarget.value)} />
            </label>
          )}
          <div class="rep-bar">
            <div class="bar"><span style={{ width: `${okMine ? Math.round((mine / total) * 100) : 0}%` }} /></div>
            <div class="nums"><span><b>{t("Teu")}</b> {okMine ? money(mine) : "—"}</span><span class="deu"><b>{t("A recuperar")}</b> {money(owed)}</span></div>
            <span class="muted small">{perPerson}</span>
          </div>
        </section>

        {(mine > 0 || category) && (
          <section>
            <h3><span>3</span> · {t("Categoria")}</h3>
            <button type="button" class={`rprop ${category ? "" : "empty"}`} onClick={() => setCatOpen(!catOpen)}>
              {catObj ? <GroupIcon icon={iconOf(catObj)} size={34} /> : <span class="rplus" aria-hidden="true">+</span>}
              <span class="rtext"><b>{catObj ? catLabel(catObj) : t("Tria la categoria")}</b><span>{catObj ? t("La teva part") : t("Toca per triar")}</span></span>
              <span class="rchange">{catOpen ? t("Tancar") : category ? t("Canviar") : t("Triar")}</span>
            </button>
            {catOpen && (
              <div class="pgroups">
                {groupsOf(cat!.categories, "despesa").map((g) => (
                  <div class="pgroup">
                    <span class="pgname"><GroupIcon icon={g.icon} size={24} />{g.name}</span>
                    <div class="chips">
                      {g.cats.map((c) => (
                        <button type="button" class={`pick ${c.id === category ? "on" : ""}`} onClick={() => { setCategory(c.id); setCatOpen(false); }}>{c.name}</button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <div class="rep-more">
          <button type="button" class="rep-morebtn" aria-expanded={more} onClick={() => setMore(!more)}>
            <span><b>{t("Més detalls")}</b><span>{monthLabel(month)} · {note ? t("amb nota") : t("sense nota")}{rule && single ? ` · ${t("regla")}` : ""}</span></span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={more ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} /></svg>
          </button>
          {more && (
            <div class="rep-details">
              <label class="rep-row">
                <span>{t("Mes en què compta")}</span>
                <span class="rep-month">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
                  {monthLabel(month)}
                  <input type="month" value={month} onInput={(e) => e.currentTarget.value && setMonth(e.currentTarget.value)} />
                </span>
              </label>
              <label class="field">
                <span>{t("Nota")}</span>
                <input value={note} placeholder={t("Opcional")} onInput={(e) => setNote(e.currentTarget.value)} />
              </label>
              {single && tx.merchant && (
                <label class="switch">
                  <input type="checkbox" checked={rule} onChange={(e) => setRule(e.currentTarget.checked)} />
                  <span>{t("Fes-ho sempre així amb «{nom}»", { nom: tx.merchant })}</span>
                </label>
              )}
            </div>
          )}
        </div>

        {err && <p class="error">{err}</p>}
        <button type="button" class="btn deu wide big" disabled={busy} onClick={save}>
          {owed > 0 ? t("Desar · {import} a recuperar", { import: money(owed) }) : t("Desar")}
        </button>
        <button type="button" class="link small rep-other" onClick={onMore}>{t("No és un deute? Canviar el tipus de moviment")}</button>
      </div>
    </Sheet>
  );
}

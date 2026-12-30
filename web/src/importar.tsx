import { useState } from "preact/hooks";
import { api } from "./api";
import { useApp } from "./ctx";
import { dayLabel, money } from "./fmt";
import { detectColumns, importIds, parseCsv, toImportRows, type ColumnMap, type ImportRow } from "../../src/shared/import";
import { t, tn } from "./idioma";

/** Llegeix un CSV o Excel com a taula de cel·les. */
async function readTable(file: File): Promise<unknown[][]> {
  if (/\.(xlsx|xls|xlsm|ods)$/i.test(file.name)) {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    // El full amb més files sol ser el dels moviments.
    const sheets = wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null }));
    return sheets.sort((a, b) => b.length - a.length)[0] ?? [];
  }
  const buf = await file.arrayBuffer();
  let text = new TextDecoder("utf-8").decode(buf);
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf);
  return parseCsv(text);
}

const NEW = -1;

export function Importar({ onDone, bare }: { onDone: () => void; bare?: boolean }) {
  const { cat, reloadCatalog, toast } = useApp();
  const accounts = cat!.accounts.filter((a) => a.active);
  const [account, setAccount] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [table, setTable] = useState<unknown[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const [map, setMap] = useState<ColumnMap | null>(null);
  const [flip, setFlip] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const pick = async (f: File | undefined) => {
    setErr(null); setResult(null); setTable(null); setMap(null);
    if (!f) return;
    setFileName(f.name);
    try {
      const files = await readTable(f);
      setTable(files);
      const m = detectColumns(files);
      setMap(m ?? { header: 0, date: -1, desc: -1, amount: -1, debit: -1, credit: -1 });
      if (!m) setErr(t("No he reconegut les columnes. Tria-les a sota."));
    } catch (e) {
      setErr(t("No s'ha pogut llegir el fitxer: {error}", { error: (e as Error).message }));
    }
  };

  const parsed: { rows: ImportRow[]; skipped: number } | null =
    table && map && map.date >= 0 && map.desc >= 0 && (map.amount >= 0 || (map.debit >= 0 && map.credit >= 0))
      ? (() => { const p = toImportRows(table, map); return flip ? { ...p, rows: p.rows.map((r) => ({ ...r, amount: -r.amount })) } : p; })()
      : null;
  const headers = table ? (table[map?.header ?? 0] ?? []).map((h, i) => `${String(h ?? "").trim() || `${t("Columna")} ${i + 1}`}`) : [];
  const dates = parsed?.rows.map((r) => r.date).sort() ?? [];

  const run = async () => {
    if (!parsed?.rows.length) return;
    let acc = account;
    setErr(null);
    try {
      if (acc === null) { setErr(t("Tria el compte on van aquests moviments")); return; }
      if (acc === NEW) {
        if (!newName.trim()) { setErr(t("Posa un nom al compte nou")); return; }
        acc = (await api<{ id: number }>("/comptes", { body: { name: newName.trim() } })).id;
        await reloadCatalog();
        setAccount(acc);
      }
      const ids = importIds(parsed.rows);
      const rows = parsed.rows.map((r, i) => ({ ...r, ext_id: ids[i] }));
      let nous = 0, repetits = 0;
      for (let i = 0; i < rows.length; i += 100) {
        setBusy(t("Important… {fets} de {n}", { fets: Math.min(i + 100, rows.length), n: rows.length }));
        const r = await api<{ nous: number; repetits: number }>("/importar", { body: { account_id: acc, rows: rows.slice(i, i + 100) } });
        nous += r.nous; repetits += r.repetits;
      }
      setResult(`${tn(nous, "{n} moviment nou", "{n} moviments nous")}${repetits ? ` · ${tn(repetits, "{n} ja hi era i no s'ha duplicat", "{n} ja hi eren i no s'han duplicat")}` : ""}.`);
      toast(tn(nous, "{n} moviment importat", "{n} moviments importats"));
      setTable(null); setMap(null); setFileName("");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };

  const col = (label: string, key: keyof ColumnMap) => (
    <label class="field inline">
      <span>{label}</span>
      <select class={map![key] >= 0 ? "" : "empty"} value={map![key]} onChange={(e) => setMap({ ...map!, [key]: Number(e.currentTarget.value) })}>
        <option value={-1}>{t("Tria la columna")}</option>
        {headers.map((h, i) => <option value={i}>{h}</option>)}
      </select>
    </label>
  );

  return (
    <section class="card" data-ocupat={!!table || undefined}>
      {!bare && <h2>{t("Importar extracte")}</h2>}
      <p class="muted small">{t("Per als comptes que no es poden connectar (la targeta de menjar, un broker…). Descarrega els moviments del banc en CSV o Excel i carrega'ls aquí. Pots importar fitxers que se solapin: el que ja hi és no es duplica.")}</p>

      <label class="field">
        <span>{t("Compte")}</span>
        <select class={account === null ? "empty" : ""} value={account ?? ""} onChange={(e) => setAccount(e.currentTarget.value === "" ? null : Number(e.currentTarget.value))}>
          <option value="">{t("Tria el compte")}</option>
          {accounts.map((a) => <option value={a.id}>{a.name}</option>)}
          <option value={NEW}>{t("+ Compte nou…")}</option>
        </select>
      </label>
      {account === NEW && (
        <label class="field">
          <span>{t("Nom del compte nou")}</span>
          <input value={newName} placeholder={t("P. ex. el nom del banc")} onInput={(e) => setNewName(e.currentTarget.value)} />
          <span class="muted small">{t("Si més endavant el connectes amb el banc, fes servir el mateix nom que hi té el banc i l'app hi enganxarà els moviments sense duplicar-los.")}</span>
        </label>
      )}

      <label class="btn wide filebtn">
        {fileName || t("Triar fitxer CSV o Excel")}
        <input type="file" accept=".csv,.txt,.xlsx,.xls,.ods,text/csv" onChange={(e) => pick(e.currentTarget.files?.[0])} />
      </label>

      {map && (
        <div class="importmap">
          {col(t("Data"), "date")}
          {col(t("Concepte"), "desc")}
          {map.amount >= 0 || (map.debit < 0 && map.credit < 0) ? col(t("Import"), "amount") : <>{col(t("Càrrec"), "debit")}{col(t("Abonament"), "credit")}</>}
          <label class="switch">
            <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.currentTarget.checked)} />
            <span>{t("Les despeses surten en positiu (inverteix el signe)")}</span>
          </label>
        </div>
      )}

      {parsed && (
        <>
          <p class="small">
            <b>{tn(parsed.rows.length, "{n} moviment", "{n} moviments")}</b>
            {dates.length > 0 && <> {t("del {inici} al {final}", { inici: dayLabel(dates[0]), final: dayLabel(dates[dates.length - 1]) })}</>}
            {parsed.skipped > 0 && <span class="muted"> · {tn(parsed.skipped, "{n} fila ignorada (total o buida)", "{n} files ignorades (totals o buides)")}</span>}
          </p>
          <ul class="importprev">
            {parsed.rows.slice(0, 5).map((r) => (
              <li><span>{dayLabel(r.date)} · {r.description || "-"}</span><b class={`amt ${r.amount > 0 ? "pos" : "neg"}`}>{money(r.amount)}</b></li>
            ))}
          </ul>
          <button class="btn primary wide" disabled={!!busy || !parsed.rows.length} onClick={run}>{busy ?? tn(parsed.rows.length, "Importar {n} moviment", "Importar {n} moviments")}</button>
        </>
      )}
      {err && <p class="error">{err}</p>}
      {result && <p class="muted small">{`${result} ${t("Els trobaràs a Revisar.")}`}</p>}
    </section>
  );
}

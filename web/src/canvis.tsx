import { useEffect, useState } from "preact/hooks";
import type { Allocation, Tx } from "./api";
import { fetchFresh } from "./cache";
import { useApp } from "./ctx";
import { descarta, enviaAra, reintenta, useCua } from "./cua";
import { applyOps, type Op } from "./cua-vista";
import { Sheet } from "./fitxa";
import { dayLabel, money } from "./fmt";
import { useAllocLabel } from "./screens";
import { t, tn } from "./idioma";

/** Com es diu un moviment a la llista de canvis per enviar. */
export const whatOf = (tx: Tx) => `${tx.merchant || tx.description || t("Moviment")} · ${money(tx.amount)}`;

const n = (k: number, one: string, many: string) => (k === 1 ? `1 ${one}` : `${k} ${many}`);

/** Avís discret de dalt: sense connexió, canvis que encara no s'han pogut enviar i canvis que no s'han desat. */
export function AvisCua({ online }: { online: boolean }) {
  const { pendents, rebutjats, motiu } = useCua();
  const [sending, setSending] = useState(false);
  const send = async () => { setSending(true); try { await enviaAra(); } finally { setSending(false); } };
  const [open, setOpen] = useState(false);
  // Desar triga un moment: només s'avisa si passa més estona del normal.
  const [slow, setSlow] = useState(false);
  const waiting = pendents.length > 0;
  useEffect(() => {
    if (!waiting) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), 2500);
    return () => clearTimeout(t);
  }, [waiting]);
  const toSend = tn(pendents.length, "{n} canvi per enviar", "{n} canvis per enviar");
  const text = rebutjats.length ? tn(rebutjats.length, "{n} canvi no s'ha desat", "{n} canvis no s'han desat")
    : !online ? `${t("Sense connexió")} · ${waiting ? toSend : t("les dades poden no estar al dia")}`
    : waiting && slow ? (motiu === "xarxa" ? `${t("No s'arriba al servidor")} · ${toSend}` : toSend) : null;
  useEffect(() => { if (!waiting && !rebutjats.length) setOpen(false); }, [waiting, rebutjats.length]);
  return (
    <>
      {text && (waiting || rebutjats.length
        ? <button class="offline" onClick={() => setOpen(true)}>{text}</button>
        : <div class="offline" role="status">{text}</div>)}
      {open && (
        <Sheet title={t("Canvis per enviar")} onClose={() => setOpen(false)}>
          {rebutjats.map((op) => <Rebutjat key={op.id} op={op} close={() => setOpen(false)} />)}
          {waiting && (
            <>
              <p class="muted small">{online && motiu === "xarxa" ? t("El mòbil té connexió, però aquesta xarxa no arriba al servidor de l'app. Prova-ho amb les dades mòbils o amb una altra wifi. Els canvis són al mòbil i s'enviaran sols.")
                : online && motiu === "servidor" ? t("El servidor de l'app no respon bé. Els canvis són al mòbil i es tornarà a provar sol.")
                : t("Desats al mòbil. S'enviaran sols quan hi hagi connexió.")}</p>
              <ul class="cua">{pendents.map((op) => <li key={op.id}>{op.what}</li>)}</ul>
              <button class="btn wide" disabled={sending} onClick={send}>{sending ? t("Enviant…") : t("Enviar ara")}</button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

function Rebutjat({ op, close }: { op: Op; close: () => void }) {
  const { openTx, toast } = useApp();
  const label = useAllocLabel();
  // El que havies escrit, per no haver-ho de recordar.
  const b = (op.body ?? {}) as Partial<Allocation> & { allocations?: Allocation[]; date?: string; note?: string };
  const allocations = b.allocations ?? (op.method === "POST" && b.type ? [{ ...b, amount: b.type === "despesa" ? 0 : b.amount } as Allocation] : null);
  const wrote = [b.date && dayLabel(b.date), allocations && label({ allocations } as Tx), b.note && `«${b.note}»`].filter(Boolean).join(" · ");
  const fix = async () => {
    try { openTx(applyOps(op.path, await fetchFresh<Tx>(op.path), [op]), () => descarta(op)); close(); } catch (e) { toast((e as Error).message); }
  };
  return (
    <div class="cuano">
      <b>{op.what}</b>
      {wrote && <span class="small">{wrote}</span>}
      <span class="muted small">{t("No s'ha pogut desar: {error}", { error: op.error ?? "" })}</span>
      <div class="row2">
        <button class="btn" onClick={() => { if (confirm(t("Descartar aquest canvi? No es podrà recuperar."))) descarta(op); }}>{t("Descartar")}</button>
        <button class="btn primary" onClick={() => reintenta(op)}>{op.older ? t("Desar-lo igualment") : t("Tornar a provar")}</button>
      </div>
      {op.method === "PUT" && <button class="link" onClick={fix}>{t("Obrir i corregir")}</button>}
    </div>
  );
}

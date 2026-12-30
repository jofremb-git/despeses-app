import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { Catalog, Tx } from "./api";

// ---------- Estado compartido ----------

export interface AppState {
  cat: Catalog | null;
  reloadCatalog: () => Promise<void>;
  /** Abre la ficha de un movimiento; `onDone` se llama al guardar. */
  openTx: (tx: Tx, onDone?: () => void) => void;
  openManual: (onDone?: () => void) => void;
  toast: (msg: string) => void;
  /** Cambia un número cualquiera para forzar recargas tras guardar. */
  version: number;
  bump: () => void;
  go: (path: string) => void;
}

export const App = createContext<AppState>(null as any);
export const useApp = () => useContext(App);


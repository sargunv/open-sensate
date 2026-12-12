import { useSyncExternalStore } from "react";

import type { WireLogEntry } from "./ble";

const MAX_ENTRIES = 300;

let entries: WireLogEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function appendWireLog(
  entry: Omit<WireLogEntry, "id" | "timestamp">,
): void {
  const next: WireLogEntry = { ...entry, id: nextId++, timestamp: Date.now() };
  entries =
    entries.length >= MAX_ENTRIES
      ? [...entries.slice(entries.length - MAX_ENTRIES + 1), next]
      : [...entries, next];
  emit();
}

export function clearWireLog(): void {
  entries = [];
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWireLog(): readonly WireLogEntry[] {
  return useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  );
}

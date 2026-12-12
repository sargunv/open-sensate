/**
 * Remembers which audio file plays alongside a track the user added, so a
 * generated track keeps its soundscape between visits. Audio stays in this
 * browser's IndexedDB; every call degrades to "nothing stored" when storage
 * is unavailable.
 */

const DB_NAME = "open-sensate";
const STORE = "track-audio";

export interface StoredAudio {
  fileName: string;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve((req.result as T | undefined) ?? null);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("IndexedDB transaction failed"));
      };
    });
  } catch {
    return null;
  }
}

function isStoredAudio(value: unknown): value is StoredAudio {
  return (
    typeof value === "object" &&
    value !== null &&
    "fileName" in value &&
    "blob" in value &&
    typeof value.fileName === "string" &&
    value.blob instanceof Blob
  );
}

export async function loadTrackAudio(
  trackName: string,
): Promise<StoredAudio | null> {
  const value = await withStore<unknown>("readonly", (s) => s.get(trackName));
  return isStoredAudio(value) ? value : null;
}

export async function saveTrackAudio(
  trackName: string,
  file: File,
): Promise<void> {
  const record: StoredAudio = { fileName: file.name, blob: file };
  await withStore("readwrite", (s) => s.put(record, trackName));
}

export async function forgetTrackAudio(trackName: string): Promise<void> {
  await withStore("readwrite", (s) => s.delete(trackName));
}

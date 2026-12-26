/**
 * Build-time catalog extractor for official Sensate V2.9 firmware releases and
 * free-tier sessions (`access === "free"` only).
 *
 * Writes ONLY official Firebase Storage download URLs and metadata into
 * `src/generated/catalog.json` (gitignored). Never downloads or redistributes
 * proprietary binaries/audio, never includes paywall-gated tracks, and never
 * writes the API key into output.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PROJECT_ID = "sensate-96d0d";
const BUCKET = "sensate-96d0d.appspot.com";
const OUTPUT_PATH = path.resolve("src/generated/catalog.json");

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

function unwrap(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ("stringValue" in val) return val.stringValue;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return val.doubleValue;
  if ("arrayValue" in val) {
    return (val.arrayValue?.values ?? []).map(unwrap);
  }
  if ("mapValue" in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields ?? {})) {
      out[k] = unwrap(v);
    }
    return out;
  }
  return undefined;
}

function unwrapDoc(doc: FirestoreDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = unwrap(v);
  }
  return out;
}

function gsToObjectPath(gsUrl: string): string | null {
  const trimmed = gsUrl.trim();
  const prefix = `gs://${BUCKET}/`;
  if (trimmed.startsWith(prefix)) {
    return trimmed.slice(prefix.length);
  }
  if (!trimmed.includes("://") && trimmed.length > 0) {
    return trimmed.replace(/^\/+/, "");
  }
  return null;
}

async function resolveStorageUrl(
  objectPath: string,
  idToken: string,
): Promise<{
  url: string | null;
  sizeBytes: number | null;
  updatedAt: string | null;
}> {
  const encoded = encodeURIComponent(objectPath);
  const metaUrl = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encoded}`;
  const res = await fetch(metaUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    return { url: null, sizeBytes: null, updatedAt: null };
  }
  const meta = (await res.json()) as {
    size?: string;
    updated?: string;
    downloadTokens?: string;
  };
  const token = meta.downloadTokens?.split(",")[0]?.trim();
  const url = token
    ? `${metaUrl}?alt=media&token=${encodeURIComponent(token)}`
    : null;
  const sizeBytes = meta.size ? Number(meta.size) : null;
  return {
    url,
    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : null,
    updatedAt: meta.updated ?? null,
  };
}

// Apply the access filter on the server, before any catalog documents arrive.
async function fetchFreeTracks(idToken: string): Promise<FirestoreDocument[]> {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "tracks" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "access" },
              op: "EQUAL",
              value: { stringValue: "free" },
            },
          },
        },
      }),
    },
  );
  if (!res.ok) throw new Error(`Free catalog query failed: HTTP ${res.status}`);
  const rows = (await res.json()) as { document?: FirestoreDocument }[];
  return rows.flatMap(({ document }) => (document ? [document] : []));
}

async function fetchFirmware(idToken: string): Promise<FirestoreDocument[]> {
  const collection = "TwoNineFirmwareImage";
  const docs: FirestoreDocument[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(
      `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}`,
    );
    url.searchParams.set("pageSize", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) {
      throw new Error(`Firestore ${collection} failed: HTTP ${res.status}`);
    }
    const body = (await res.json()) as {
      documents?: FirestoreDocument[];
      nextPageToken?: string;
    };
    if (body.documents) docs.push(...body.documents);
    pageToken = body.nextPageToken;
  } while (pageToken);
  return docs;
}

function compareSemverDesc(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function deriveTrackName(
  item: Record<string, unknown>,
  midiPath: string | null,
): string {
  const explicit =
    typeof item["filename"] === "string"
      ? item["filename"]
      : typeof item["track_name"] === "string"
        ? item["track_name"]
        : null;
  if (explicit) {
    return explicit.replace(/\.mid$/i, "").trim();
  }
  if (midiPath) {
    const base = path.posix.basename(midiPath).replace(/\.mid$/i, "");
    return base.replace(/m1$/i, "");
  }
  return "track";
}

async function main(): Promise<void> {
  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  const apiKey = process.env["FIREBASE_API_KEY"]?.trim();
  if (!apiKey) {
    const empty = { generatedAt: null, firmware: [], freeTracks: [] };
    await writeFile(OUTPUT_PATH, `${JSON.stringify(empty, null, 2)}\n`);
    console.log(
      "FIREBASE_API_KEY not set; wrote empty catalog placeholder to src/generated/catalog.json",
    );
    return;
  }

  // Anonymous Firebase Auth token
  const authRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnSecureToken: true }),
    },
  );
  if (!authRes.ok) {
    throw new Error(`Firebase anonymous auth failed: HTTP ${authRes.status}`);
  }
  const { idToken } = (await authRes.json()) as { idToken: string };

  // 1. Official V2.9 signed firmware releases
  const fwDocs = await fetchFirmware(idToken);
  const firmware = [];
  for (const doc of fwDocs) {
    const data = unwrapDoc(doc);
    const version =
      typeof data["versionId"] === "string" ? data["versionId"] : null;
    const imageUrl =
      typeof data["imageURL"] === "string" ? data["imageURL"] : null;
    if (!version || !imageUrl) continue;
    const objPath = gsToObjectPath(imageUrl);
    if (!objPath) continue;
    const resolved = await resolveStorageUrl(objPath, idToken);
    firmware.push({
      version,
      isCurrent: Boolean(data["isCurrent"]),
      filename: path.posix.basename(objPath),
      sizeBytes: resolved.sizeBytes,
      updatedAt: resolved.updatedAt,
      downloadUrl: resolved.url,
    });
  }
  firmware.sort((a, b) => compareSemverDesc(a.version, b.version));

  // 2. Free sessions ONLY (`access === "free"` on parent doc, checked again per item)
  const trackDocs = await fetchFreeTracks(idToken);
  const freeTracks = [];
  const seenIds = new Set<string>();

  for (const doc of trackDocs) {
    const parent = unwrapDoc(doc);
    if (parent["access"] !== "free") continue;
    const docId = doc.name.split("/").pop() ?? "track";
    const parentTitle =
      typeof parent["title"] === "string"
        ? parent["title"]
        : typeof parent["name"] === "string"
          ? parent["name"]
          : docId;

    const rawSessions = Array.isArray(parent["items"])
      ? parent["items"]
      : [parent];

    for (const rawItem of rawSessions) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as Record<string, unknown>;
      // Only an absent field inherits the free parent's access.
      if ("access" in item && item["access"] !== "free") continue;

      const midiField =
        typeof item["vibe_s2"] === "string" ? item["vibe_s2"] : null;
      const audioField =
        typeof item["audio"] === "string" ? item["audio"] : null;
      const midiPath = midiField ? gsToObjectPath(midiField) : null;
      const audioPath = audioField ? gsToObjectPath(audioField) : null;
      if (!midiPath) continue;

      const trackName = deriveTrackName(item, midiPath);
      if (seenIds.has(trackName)) continue;
      seenIds.add(trackName);

      const rawDur =
        typeof item["duration"] === "number"
          ? item["duration"]
          : typeof item["duration"] === "string"
            ? Number.parseFloat(item["duration"])
            : null;
      const durationMinutes =
        rawDur !== null && Number.isFinite(rawDur) && rawDur > 0
          ? rawDur > 120
            ? Math.round(rawDur / 60)
            : Math.round(rawDur)
          : null;
      const title =
        durationMinutes !== null
          ? `${parentTitle} (${durationMinutes} min)`
          : parentTitle;

      const midiResolved = await resolveStorageUrl(midiPath, idToken);
      const audioResolved = audioPath
        ? await resolveStorageUrl(audioPath, idToken)
        : { url: null, sizeBytes: null, updatedAt: null };

      freeTracks.push({
        id: trackName,
        title,
        trackName,
        durationMinutes,
        audioUrl: audioResolved.url,
        midiUrl: midiResolved.url,
        audioSizeBytes: audioResolved.sizeBytes,
        midiSizeBytes: midiResolved.sizeBytes,
        audioBundledInApk: !audioResolved.url && trackName === "besens10",
      });
    }
  }

  freeTracks.sort((a, b) => a.title.localeCompare(b.title));

  const catalog = {
    generatedAt: new Date().toISOString(),
    firmware,
    freeTracks,
  };
  await writeFile(OUTPUT_PATH, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(
    `Wrote src/generated/catalog.json (${firmware.length} V2.9 firmware releases, ${freeTracks.length} free tracks)`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

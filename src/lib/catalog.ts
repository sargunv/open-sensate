import * as v from "valibot";

export const FirmwareReleaseSchema = v.object({
  version: v.string(),
  isCurrent: v.boolean(),
  filename: v.string(),
  sizeBytes: v.nullable(v.number()),
  updatedAt: v.nullable(v.string()),
  downloadUrl: v.nullable(v.string()),
});

export const FreeTrackSchema = v.object({
  id: v.string(),
  title: v.string(),
  trackName: v.string(),
  durationMinutes: v.nullable(v.number()),
  audioUrl: v.nullable(v.string()),
  midiUrl: v.nullable(v.string()),
  audioSizeBytes: v.nullable(v.number()),
  midiSizeBytes: v.nullable(v.number()),
  audioBundledInApk: v.boolean(),
});

export const CatalogSchema = v.object({
  generatedAt: v.nullable(v.string()),
  firmware: v.array(FirmwareReleaseSchema),
  freeTracks: v.array(FreeTrackSchema),
});

export type FirmwareRelease = v.InferOutput<typeof FirmwareReleaseSchema>;
export type FreeTrack = v.InferOutput<typeof FreeTrackSchema>;
export type Catalog = v.InferOutput<typeof CatalogSchema>;

export const FIRMWARE_RELEASE_NOTES: Record<string, string> = {
  "0.4.31": "First release for this hardware.",
  "0.4.37": "Recovers cleanly from interrupted track transfers.",
  "0.4.38": "More reliable battery reporting.",
  "0.4.40": "Plays several voices at once and streams long tracks.",
  "0.4.41": "System and storage library updates.",
  "0.4.42":
    "Shows up as Sensate instead of BioSelf in Bluetooth lists, and stays awake longer during sessions.",
  "0.4.43": "Stops playback on its own before a track is removed.",
};

// The catalog is generated before each build (`mise run catalog`) and is
// absent in checkouts that haven't run it.
const generatedModules = import.meta.glob("../generated/catalog.json", {
  eager: true,
  import: "default",
});

function loadCatalog(): Catalog {
  const raw = Object.values(generatedModules)[0];
  if (!raw) {
    return { generatedAt: null, firmware: [], freeTracks: [] };
  }
  const parsed = v.safeParse(CatalogSchema, raw);
  if (!parsed.success) {
    return { generatedAt: null, firmware: [], freeTracks: [] };
  }
  return parsed.output;
}

export const CATALOG: Catalog = loadCatalog();

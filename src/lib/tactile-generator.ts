/**
 * Client-side Sensate V2.9 tactile MIDI generator implementing the unified
 * 24-triad template scorer and zero-phase Viterbi DP approach documented in
 * `docs/tactile-generation.md`.
 */

import {
  buildSensateMidi,
  type MidiCc7Point,
  type MidiNoteEvent,
  type MidiVoiceTrack,
} from "./midi";
import {
  NOTE_NAMES,
  PRESET_VOICES,
  type TexturePreset,
  VOICE_BY_NAME,
  type VoiceSpec,
} from "./protocol";

const TARGET_SR = 4000;
const NFFT = 4096; // ~1.024 s window -> ~0.98 Hz bin resolution
const HOP = 1000; // 0.25 s hop -> 4 Hz frame rate
const ATONAL_CONTRAST_THRESHOLD = 0.08;
const VITERBI_SWITCH_PENALTY = 4.0;

export type TrackingMode = "lock" | "harmony";

export interface GenerationOptions {
  preset: TexturePreset;
  customVoices?: string[];
  tracking: TrackingMode;
  swells: boolean;
  /** Manual pitch class 0..11 (or null for automatic detection / fallback C). */
  fallbackPitchClass: number | null;
}

export interface AudioAnalysis {
  durationSec: number;
  tGrid: Float64Array;
  tactileStartSec: number;
  tactileEndSec: number;
  lowRms: Float64Array;
  /** 12 x T flattened row-major array of per-root triad scores. */
  rootScores: Float64Array;
  numFrames: number;
  globalPitchClass: number;
  triadContrast: number;
  isAtonal: boolean;
}

export interface GeneratedTactileResult {
  midiBytes: Uint8Array;
  notes: MidiNoteEvent[];
  voices: string[];
  resolvedPitchClass: number;
  resolvedPitchName: string;
  pitchModeUsed: "manual" | "atonal-fallback" | "tonic-lock" | "slow-harmony";
  triadContrast: number;
  durationSec: number;
  tactileStartSec: number;
  tactileEndSec: number;
  sectionCount: number;
}

// Precompute 24 unit-norm major/minor triad templates (2 per root, root-weighted)
const TRIAD_TEMPLATES: Float64Array[] = (() => {
  const list: Float64Array[] = [];
  for (let k = 0; k < 12; k++) {
    for (const intervals of [[0, 4, 7] as const, [0, 3, 7] as const]) {
      const v = new Float64Array(12);
      v[k] = 1.0;
      v[(k + intervals[1]) % 12] = 0.6;
      v[(k + intervals[2]) % 12] = 0.75;
      let norm = 0;
      for (let i = 0; i < 12; i++) norm += (v[i] ?? 0) ** 2;
      norm = Math.sqrt(norm);
      for (let i = 0; i < 12; i++) v[i] = (v[i] ?? 0) / norm;
      list.push(v);
    }
  }
  return list;
})();

// Precompute Hann window of length NFFT
const HANN_WINDOW: Float64Array = (() => {
  const w = new Float64Array(NFFT);
  const scale = (2 * Math.PI) / (NFFT - 1);
  for (let i = 0; i < NFFT; i++) {
    w[i] = 0.5 * (1 - Math.cos(scale * i));
  }
  return w;
})();

/**
 * In-place iterative radix-2 Cooley-Tukey FFT.
 * `re` and `im` must have power-of-2 length `n`.
 */
function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >>> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i] ?? 0;
      const ti = im[i] ?? 0;
      re[i] = re[j] ?? 0;
      im[i] = im[j] ?? 0;
      re[j] = tr;
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >>> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1.0;
      let wIm = 0.0;
      for (let j = 0; j < half; j++) {
        const uIdx = i + j;
        const vIdx = uIdx + half;
        const vr = re[vIdx] ?? 0;
        const vi = im[vIdx] ?? 0;
        const tRe = vr * wRe - vi * wIm;
        const tIm = vr * wIm + vi * wRe;
        const ur = re[uIdx] ?? 0;
        const ui = im[uIdx] ?? 0;
        re[uIdx] = ur + tRe;
        im[uIdx] = ui + tIm;
        re[vIdx] = ur - tRe;
        im[vIdx] = ui - tIm;
        const nextRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextRe;
      }
    }
  }
}

/**
 * Downmix and box-filter resample an AudioBuffer (or mono Float32Array) to 4 kHz.
 */
export function downmixTo4kHz(
  channels: Float32Array[],
  sampleRate: number,
): Float32Array {
  const ch0 = channels[0];
  if (!ch0 || ch0.length === 0) return new Float32Array(0);
  const srcLen = ch0.length;
  const numCh = channels.length;

  const ratio = sampleRate / TARGET_SR;
  const dstLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(dstLen);

  for (let i = 0; i < dstLen; i++) {
    const s0 = Math.floor(i * ratio);
    const s1 = Math.min(srcLen, Math.max(s0 + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    const count = (s1 - s0) * numCh;
    for (let c = 0; c < numCh; c++) {
      const ch = channels[c];
      if (!ch) continue;
      for (let s = s0; s < s1; s++) {
        sum += ch[s] ?? 0;
      }
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

function percentile(values: Float64Array, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((p / 100) * (sorted.length - 1))),
  );
  return sorted[idx] ?? 0;
}

/**
 * Analyze mono 4 kHz PCM samples to extract active span, low-band RMS, and
 * per-frame 24-triad root scores.
 */
export function analyzeMono4kHz(samples: Float32Array): AudioAnalysis {
  const durationSec = samples.length / TARGET_SR;
  const numFrames = Math.max(1, Math.floor(samples.length / HOP) + 1);
  const tGrid = new Float64Array(numFrames);
  const totRms = new Float64Array(numFrames);
  const lowRms = new Float64Array(numFrames);
  const rootScores = new Float64Array(12 * numFrames);

  // Precompute bin-to-pitch-class mapping and bass weight for 40..800 Hz
  const binFreqStep = TARGET_SR / NFFT;
  const halfBins = NFFT >>> 1;
  const binPc = new Int8Array(halfBins + 1).fill(-1);
  const binWeight = new Float64Array(halfBins + 1);
  const totMinBin = Math.ceil(25 / binFreqStep);
  const totMaxBin = Math.min(halfBins, Math.floor(1800 / binFreqStep));
  const lowMaxBin = Math.min(halfBins, Math.floor(250 / binFreqStep));

  for (let b = 1; b <= halfBins; b++) {
    const freq = b * binFreqStep;
    if (freq >= 40 && freq <= 800) {
      const midi = 69 + 12 * Math.log2(freq / 440);
      binPc[b] = ((Math.round(midi) % 12) + 12) % 12;
      binWeight[b] = freq <= 250 ? 1.0 : (250 / freq) ** 1.5;
    }
  }

  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  const chroma = new Float64Array(12);
  const cLog = new Float64Array(12);
  const halfWin = NFFT >>> 1;

  for (let frame = 0; frame < numFrames; frame++) {
    const center = frame * HOP;
    tGrid[frame] = center / TARGET_SR;

    const start = center - halfWin;
    for (let i = 0; i < NFFT; i++) {
      const sIdx = start + i;
      const sample =
        sIdx >= 0 && sIdx < samples.length ? (samples[sIdx] ?? 0) : 0;
      re[i] = sample * (HANN_WINDOW[i] ?? 0);
      im[i] = 0;
    }

    fftRadix2(re, im);

    let pTot = 0;
    let pLow = 0;
    chroma.fill(0);

    for (let b = totMinBin; b <= totMaxBin; b++) {
      const br = re[b] ?? 0;
      const bi = im[b] ?? 0;
      const pwr = br * br + bi * bi;
      pTot += pwr;
      if (b <= lowMaxBin) pLow += pwr;
      const pc = binPc[b] ?? -1;
      if (pc >= 0) {
        chroma[pc] = (chroma[pc] ?? 0) + pwr * (binWeight[b] ?? 0);
      }
    }

    totRms[frame] = Math.sqrt(pTot);
    lowRms[frame] = Math.sqrt(pLow);

    let cSum = 0;
    for (let k = 0; k < 12; k++) cSum += chroma[k] ?? 0;
    const invSum = 1 / (cSum + 1e-12);
    let cNormSq = 0;
    for (let k = 0; k < 12; k++) {
      const lv = Math.log1p((chroma[k] ?? 0) * invSum * 15.0);
      cLog[k] = lv;
      cNormSq += lv * lv;
    }
    const invNorm = 1 / (Math.sqrt(cNormSq) + 1e-12);
    for (let k = 0; k < 12; k++) cLog[k] = (cLog[k] ?? 0) * invNorm;

    for (let k = 0; k < 12; k++) {
      const majT = TRIAD_TEMPLATES[k * 2];
      const minT = TRIAD_TEMPLATES[k * 2 + 1];
      let sMaj = 0;
      let sMin = 0;
      for (let i = 0; i < 12; i++) {
        const cv = cLog[i] ?? 0;
        sMaj += (majT?.[i] ?? 0) * cv;
        sMin += (minT?.[i] ?? 0) * cv;
      }
      rootScores[k * numFrames + frame] = Math.max(sMaj, sMin);
    }
  }

  // Active span detection: -35 dB relative to 95th-percentile RMS
  const ref = percentile(totRms, 95) + 1e-12;
  let firstActive = -1;
  let lastActive = -1;
  for (let i = 0; i < numFrames; i++) {
    const dbRel = 20 * Math.log10(((totRms[i] ?? 0) + 1e-12) / ref);
    if (dbRel > -35) {
      if (firstActive === -1) firstActive = i;
      lastActive = i;
    }
  }

  const rawStart = firstActive >= 0 ? (tGrid[firstActive] ?? 0) : 0;
  const rawEnd =
    lastActive >= 0 ? (tGrid[lastActive] ?? durationSec) : durationSec;
  const tactileStartSec = Math.min(
    Math.max(rawStart, 0.5),
    Math.max(0, durationSec - 10),
  );
  const tactileEndSec = Math.max(
    tactileStartSec + Math.min(5, Math.max(1, durationSec - tactileStartSec)),
    Math.min(rawEnd, Math.max(tactileStartSec + 1, durationSec - 2)),
  );

  // Average triad root scores across active span
  const meanScores = new Float64Array(12);
  let activeCount = 0;
  for (let frame = 0; frame < numFrames; frame++) {
    const t = tGrid[frame] ?? 0;
    if (t >= tactileStartSec && t <= tactileEndSec) {
      activeCount += 1;
      for (let k = 0; k < 12; k++) {
        meanScores[k] =
          (meanScores[k] ?? 0) + (rootScores[k * numFrames + frame] ?? 0);
      }
    }
  }
  const denom = Math.max(1, activeCount);
  for (let k = 0; k < 12; k++) meanScores[k] = (meanScores[k] ?? 0) / denom;

  let globalPitchClass = 0;
  let maxScore = -Infinity;
  for (let k = 0; k < 12; k++) {
    const sc = meanScores[k] ?? 0;
    if (sc > maxScore) {
      maxScore = sc;
      globalPitchClass = k;
    }
  }
  const medScore = percentile(meanScores, 50);
  const triadContrast = maxScore - medScore;

  return {
    durationSec,
    tGrid,
    tactileStartSec,
    tactileEndSec,
    lowRms,
    rootScores,
    numFrames,
    globalPitchClass,
    triadContrast,
    isAtonal: triadContrast < ATONAL_CONTRAST_THRESHOLD,
  };
}

function viterbiRoots(
  rootScores: Float64Array,
  numFrames: number,
  switchPenalty = VITERBI_SWITCH_PENALTY,
): Int32Array {
  const dp = new Float64Array(12 * numFrames);
  const back = new Int8Array(12 * numFrames);

  for (let s = 0; s < 12; s++) {
    dp[s * numFrames] = rootScores[s * numFrames] ?? 0;
  }

  for (let t = 1; t < numFrames; t++) {
    let bestS = 0;
    let bestV = -Infinity;
    for (let s = 0; s < 12; s++) {
      const v = dp[s * numFrames + (t - 1)] ?? -Infinity;
      if (v > bestV) {
        bestV = v;
        bestS = s;
      }
    }

    for (let s = 0; s < 12; s++) {
      const stay = dp[s * numFrames + (t - 1)] ?? -Infinity;
      const sw = bestV - switchPenalty;
      const emit = rootScores[s * numFrames + t] ?? 0;
      if (stay >= sw) {
        dp[s * numFrames + t] = stay + emit;
        back[s * numFrames + t] = s;
      } else {
        dp[s * numFrames + t] = sw + emit;
        back[s * numFrames + t] = bestS;
      }
    }
  }

  const path = new Int32Array(numFrames);
  let lastS = 0;
  let lastV = -Infinity;
  for (let s = 0; s < 12; s++) {
    const v = dp[s * numFrames + (numFrames - 1)] ?? -Infinity;
    if (v > lastV) {
      lastV = v;
      lastS = s;
    }
  }
  path[numFrames - 1] = lastS;
  for (let t = numFrames - 2; t >= 0; t--) {
    const nextState = path[t + 1] ?? 0;
    path[t] = back[nextState * numFrames + (t + 1)] ?? 0;
  }
  return path;
}

function computeSwellEnvelope(
  lowRms: Float64Array,
  tGrid: Float64Array,
  startSec: number,
  endSec: number,
  floor = 80,
  tauSec = 8.0,
): Float64Array {
  const n = lowRms.length;
  const dt = n > 1 ? (tGrid[1] ?? 0.25) - (tGrid[0] ?? 0) : 0.25;
  const win = Math.max(3, Math.round(tauSec / Math.max(0.05, dt)));
  const half = win >>> 1;
  const kernel = new Float64Array(win);
  let kSum = 0;
  for (let i = 0; i < win; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (win - 1)));
    kernel[i] = w;
    kSum += w;
  }
  for (let i = 0; i < win; i++) kernel[i] = (kernel[i] ?? 0) / kSum;

  const smooth = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = 0; k < win; k++) {
      const idx = Math.min(n - 1, Math.max(0, i + k - half));
      acc += (lowRms[idx] ?? 0) * (kernel[k] ?? 0);
    }
    smooth[i] = acc;
  }

  const activeVals: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = tGrid[i] ?? 0;
    if (t >= startSec && t <= endSec) activeVals.push(smooth[i] ?? 0);
  }
  const ref = activeVals.length > 0 ? Float64Array.from(activeVals) : smooth;
  const lo = percentile(ref, 10);
  const hi = percentile(ref, 90);
  const out = new Float64Array(n);
  if (hi - lo < 1e-9) {
    out.fill(127);
    return out;
  }
  for (let i = 0; i < n; i++) {
    const norm = Math.min(1, Math.max(0, ((smooth[i] ?? 0) - lo) / (hi - lo)));
    out[i] = floor + norm * (127 - floor);
  }
  return out;
}

export function generateTactileFromAnalysis(
  analysis: AudioAnalysis,
  options: GenerationOptions,
): GeneratedTactileResult {
  const { tGrid, tactileStartSec, tactileEndSec, numFrames } = analysis;
  const activeDur = Math.max(1, tactileEndSec - tactileStartSec);

  let pcTrack: Int32Array;
  let pitchModeUsed: GeneratedTactileResult["pitchModeUsed"];
  let resolvedPitchClass: number;

  if (options.fallbackPitchClass !== null && analysis.isAtonal) {
    resolvedPitchClass = ((options.fallbackPitchClass % 12) + 12) % 12;
    pcTrack = new Int32Array(numFrames).fill(resolvedPitchClass);
    pitchModeUsed = "atonal-fallback";
  } else if (options.fallbackPitchClass !== null) {
    resolvedPitchClass = ((options.fallbackPitchClass % 12) + 12) % 12;
    pcTrack = new Int32Array(numFrames).fill(resolvedPitchClass);
    pitchModeUsed = "manual";
  } else if (analysis.isAtonal) {
    resolvedPitchClass = 0; // C
    pcTrack = new Int32Array(numFrames).fill(0);
    pitchModeUsed = "atonal-fallback";
  } else if (options.tracking === "harmony") {
    pcTrack = viterbiRoots(analysis.rootScores, numFrames);
    resolvedPitchClass = analysis.globalPitchClass;
    pitchModeUsed = "slow-harmony";
  } else {
    resolvedPitchClass = analysis.globalPitchClass;
    pcTrack = new Int32Array(numFrames).fill(resolvedPitchClass);
    pitchModeUsed = "tonic-lock";
  }

  const chosenNames =
    options.preset === "custom"
      ? (options.customVoices ?? []).filter((n) => VOICE_BY_NAME.has(n))
      : PRESET_VOICES[options.preset];
  const palette: VoiceSpec[] = (
    chosenNames.length > 0 ? chosenNames : PRESET_VOICES.drone
  )
    .map((n) => VOICE_BY_NAME.get(n))
    .filter((v): v is VoiceSpec => v !== undefined);

  const sectionDur = palette.length === 1 ? activeDur : 25.0;
  const sections: { startSec: number; endSec: number; voice: VoiceSpec }[] = [];
  let cur = tactileStartSec;
  let secIdx = 0;
  while (cur < tactileEndSec - 1e-6) {
    let nxt = Math.min(tactileEndSec, cur + sectionDur);
    if (tactileEndSec - nxt < 8.0) nxt = tactileEndSec;
    const voice = palette[secIdx % palette.length];
    if (voice) sections.push({ startSec: cur, endSec: nxt, voice });
    cur = nxt;
    secIdx += 1;
  }

  const swellEnv = options.swells
    ? computeSwellEnvelope(
        analysis.lowRms,
        tGrid,
        tactileStartSec,
        tactileEndSec,
      )
    : null;

  const frameAt = (sec: number): number => {
    const dt = numFrames > 1 ? (tGrid[1] ?? 0.25) - (tGrid[0] ?? 0) : 0.25;
    return Math.min(
      numFrames - 1,
      Math.max(0, Math.round(sec / Math.max(0.05, dt))),
    );
  };

  const swellAt = (sec: number): number =>
    swellEnv ? (swellEnv[frameAt(sec)] ?? 127) : 127;

  const voiceMap = new Map<
    string,
    { notes: Omit<MidiNoteEvent, "voice">[]; cc7: MidiCc7Point[] }
  >();
  const ensureVoice = (name: string) => {
    let entry = voiceMap.get(name);
    if (!entry) {
      entry = { notes: [], cc7: [] };
      voiceMap.set(name, entry);
    }
    return entry;
  };

  const fadeInSec = Math.min(2.0, activeDur * 0.25);
  const fadeOutSec = Math.min(4.0, activeDur * 0.35);
  const xfadeSec = sections.length > 1 ? 2.0 : 0;
  const ccStepSec = 0.04;

  const addCcRamp = (
    name: string,
    s0: number,
    s1: number,
    g0: number,
    g1: number,
  ) => {
    const entry = ensureVoice(name);
    if (s1 <= s0) {
      entry.cc7.push({
        timeSec: s0,
        value: Math.round(Math.min(127, Math.max(0, g1 * swellAt(s0)))),
      });
      return;
    }
    const steps = Math.max(2, Math.round((s1 - s0) / ccStepSec));
    let lastVal = -1;
    for (let k = 0; k <= steps; k++) {
      const frac = k / steps;
      const ts = s0 + frac * (s1 - s0);
      const gain = g0 + frac * (g1 - g0);
      const val = Math.round(Math.min(127, Math.max(0, gain * swellAt(ts))));
      if (val !== lastVal) {
        entry.cc7.push({ timeSec: ts, value: val });
        lastVal = val;
      }
    }
  };

  const allNotes: MidiNoteEvent[] = [];

  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    if (!sec) continue;
    const extStart =
      si > 0
        ? Math.max(tactileStartSec, sec.startSec - xfadeSec / 2)
        : sec.startSec;
    const extEnd =
      si < sections.length - 1
        ? Math.min(tactileEndSec, sec.endSec + xfadeSec / 2)
        : sec.endSec;
    const dur = Math.max(0.5, extEnd - extStart);
    const nNotes = Math.max(1, Math.round(dur / sec.voice.naturalDurSec));
    const noteLen = dur / nNotes;
    const entry = ensureVoice(sec.voice.name);

    for (let k = 0; k < nNotes; k++) {
      const ns = extStart + k * noteLen;
      const ne = extStart + (k + 1) * noteLen;
      const pc = pcTrack[frameAt(0.5 * (ns + ne))] ?? 0;
      const midiNote = sec.voice.baseOctaveMidi + (((pc % 12) + 12) % 12);
      entry.notes.push({
        startSec: ns,
        endSec: ne,
        note: midiNote,
        velocity: sec.voice.velocity,
      });
      allNotes.push({
        startSec: ns,
        endSec: ne,
        note: midiNote,
        velocity: sec.voice.velocity,
        voice: sec.voice.name,
      });
    }

    const inDur = si === 0 ? fadeInSec : xfadeSec;
    const outDur = si === sections.length - 1 ? fadeOutSec : xfadeSec;
    const midStart = Math.min(extEnd, extStart + inDur);
    const midEnd = Math.max(midStart, extEnd - outDur);

    if (inDur > 0) {
      addCcRamp(sec.voice.name, extStart, midStart, 0, 1);
    } else {
      addCcRamp(sec.voice.name, extStart, extStart, 1, 1);
    }

    if (swellEnv && midEnd > midStart) {
      let lastVal = -1;
      for (let t = midStart + 0.5; t < midEnd; t += 0.5) {
        const val = Math.round(Math.min(127, Math.max(0, swellAt(t))));
        if (val !== lastVal) {
          entry.cc7.push({ timeSec: t, value: val });
          lastVal = val;
        }
      }
    }

    if (outDur > 0) {
      addCcRamp(sec.voice.name, midEnd, extEnd, 1, 0);
    }
  }

  const tracks: MidiVoiceTrack[] = [];
  const usedVoices: string[] = [];
  for (const v of palette) {
    const data = voiceMap.get(v.name);
    if (!data || data.notes.length === 0) continue;
    usedVoices.push(v.name);
    tracks.push({
      instrumentName: v.name,
      notes: data.notes,
      cc7: data.cc7,
    });
  }

  const midiBytes = buildSensateMidi(tracks);
  allNotes.sort((a, b) => a.startSec - b.startSec);

  return {
    midiBytes,
    notes: allNotes,
    voices: usedVoices,
    resolvedPitchClass,
    resolvedPitchName: NOTE_NAMES[resolvedPitchClass] ?? "C",
    pitchModeUsed,
    triadContrast: analysis.triadContrast,
    durationSec: analysis.durationSec,
    tactileStartSec,
    tactileEndSec,
    sectionCount: sections.length,
  };
}

/**
 * Decodes an audio file and analyzes it in a worker. The browser decodes
 * straight to the analysis rate, which keeps long files small in memory.
 */
export async function analyzeAudioFile(file: Blob): Promise<AudioAnalysis> {
  const ctx = new OfflineAudioContext({
    numberOfChannels: 1,
    length: 1,
    sampleRate: TARGET_SR,
  });
  const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  const channels: Float32Array[] = [];
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    channels.push(decoded.getChannelData(c));
  }
  const mono = downmixTo4kHz(channels, decoded.sampleRate);
  const worker = new Worker(new URL("./analysis-worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise<AudioAnalysis>((resolve, reject) => {
      worker.onmessage = (ev: MessageEvent<AudioAnalysis>) => resolve(ev.data);
      worker.onerror = (ev) =>
        reject(new Error(ev.message || "Couldn't analyze this audio."));
      worker.postMessage(mono, [mono.buffer]);
    });
  } finally {
    worker.terminate();
  }
}

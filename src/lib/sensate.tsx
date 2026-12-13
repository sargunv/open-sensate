/**
 * App-wide Sensate state: the Bluetooth connection, what the device reports,
 * and the player that keeps a session's vibration and soundscape together.
 */

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  type DeviceInfo,
  isWebBluetoothSupported,
  SensateBleClient,
  type TransferProgress,
} from "./ble";
import { CATALOG } from "./catalog";
import { errorMessage } from "./format";
import {
  findSessionLength,
  groupSessions,
  type SessionGroup,
  titleFromTrackName,
} from "./library";
import type { BatteryTelemetry, RgbLedState } from "./protocol";
import { appendWireLog } from "./wire-log";

export const SESSIONS: readonly SessionGroup[] = groupSessions(
  CATALOG.freeTracks,
);

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

export interface AudioSource {
  src: string;
  label: string;
}

export interface PlayRequest {
  /** Library item this playback belongs to. */
  key: string;
  title: string;
  /** Name the device loads: a stored track or a built-in tone. */
  trackName: string;
  audio: AudioSource | null;
  durationMs: number | null;
}

export interface NowPlaying extends PlayRequest {
  loop: boolean;
}

export type PlayerPhase = "starting" | "playing" | "paused" | "ended";

export interface PositionAnchor {
  ms: number;
  /** `performance.now()` when `ms` was true, or null while not advancing. */
  at: number | null;
}

export interface Toast {
  id: number;
  tone: "info" | "error";
  message: string;
}

interface SensateContextValue {
  bluetoothAvailable: boolean;
  status: ConnectionStatus;
  device: DeviceInfo | null;
  battery: BatteryTelemetry | null;
  tracks: readonly string[] | null;
  intensity: number;
  led: RgbLedState | null;

  nowPlaying: NowPlaying | null;
  phase: PlayerPhase | null;
  anchor: PositionAnchor;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  audioVolume: number;

  toasts: readonly Toast[];
  notify: (message: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: number) => void;

  connect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
  refreshTracks: () => Promise<void>;
  start: (request: PlayRequest, loop: boolean) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  setIntensity: (level: number) => void;
  setLed: (led: RgbLedState) => void;
  setAudioVolume: (volume: number) => void;
  uploadTrack: (
    name: string,
    bytes: Uint8Array,
    onProgress?: (p: TransferProgress) => void,
  ) => Promise<boolean>;
  deleteTrack: (name: string) => Promise<boolean>;
  flashFirmware: (
    bytes: Uint8Array,
    onProgress?: (p: TransferProgress) => void,
  ) => Promise<boolean>;
}

const SensateContext = createContext<SensateContextValue | null>(null);

const POLL_PLAYING_MS = 1000;
const POLL_BATTERY_MS = 60_000;
/** Device position updates at buffer boundaries; ignore smaller differences. */
const DRIFT_TOLERANCE_MS = 2500;

function titleForTrack(trackName: string): string {
  const match = findSessionLength(SESSIONS, trackName);
  if (!match) return titleFromTrackName(trackName);
  const { session, length } = match;
  return session.lengths.length > 1 && length.minutes
    ? `${session.title}, ${length.minutes} min`
    : session.title;
}

/**
 * Sends only the newest value when writes arrive faster than the device can
 * acknowledge them, as they do while a slider is dragged.
 */
function useLatestValueWriter<T>(
  write: (value: T) => Promise<void>,
): (value: T) => void {
  const writeRef = useRef(write);
  useEffect(() => {
    writeRef.current = write;
  });
  const pending = useRef<{ value: T } | null>(null);
  const running = useRef(false);
  return useCallback((value: T) => {
    pending.current = { value };
    if (running.current) return;
    running.current = true;
    void (async () => {
      while (pending.current) {
        const next = pending.current.value;
        pending.current = null;
        await writeRef.current(next);
      }
      running.current = false;
    })();
  }, []);
}

export function SensateProvider({ children }: { children: ReactNode }) {
  const clientRef = useRef<SensateBleClient | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const userDisconnectRef = useRef(false);
  const toastIdRef = useRef(1);

  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [battery, setBattery] = useState<BatteryTelemetry | null>(null);
  const [tracks, setTracks] = useState<readonly string[] | null>(null);
  const [intensity, setIntensityState] = useState(30);
  const [led, setLedState] = useState<RgbLedState | null>(null);

  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null);
  const [phase, setPhase] = useState<PlayerPhase | null>(null);
  const [anchor, setAnchor] = useState<PositionAnchor>({ ms: 0, at: null });
  const [audioVolume, setAudioVolumeState] = useState(0.8);

  const [toasts, setToasts] = useState<Toast[]>([]);

  const bluetoothAvailable = useMemo(() => isWebBluetoothSupported(), []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, tone: Toast["tone"] = "info") => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, tone, message }]);
      if (tone === "info") {
        setTimeout(() => dismissToast(id), 5000);
      }
    },
    [dismissToast],
  );

  const notifyError = useCallback(
    (err: unknown) => {
      const message = errorMessage(err);
      if (/cancel/i.test(message)) return;
      notify(message, "error");
    },
    [notify],
  );

  const stopAudio = useCallback((rewind: boolean) => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    if (rewind) el.currentTime = 0;
  }, []);

  const loadAudio = useCallback((source: AudioSource | null) => {
    const el = audioRef.current;
    if (!el) return;
    if (objectUrlRef.current && objectUrlRef.current !== source?.src) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (source?.src.startsWith("blob:")) objectUrlRef.current = source.src;
    if (source) {
      if (el.src !== source.src) el.src = source.src;
    } else {
      el.removeAttribute("src");
      el.load();
    }
  }, []);

  const handleDisconnect = useCallback(() => {
    clientRef.current = null;
    setStatus("disconnected");
    setDevice(null);
    setBattery(null);
    setTracks(null);
    setLedState(null);
    stopAudio(false);
    setPhase((prev) => (prev === null ? null : "ended"));
    setAnchor((prev) => ({ ms: prev.ms, at: null }));
    if (!userDisconnectRef.current) {
      notify(
        "Your Sensate disconnected. If it went to sleep, press its button and connect again.",
      );
    }
    userDisconnectRef.current = false;
  }, [notify, stopAudio]);

  const connect = useCallback(async (): Promise<boolean> => {
    if (clientRef.current) return true;
    setStatus("connecting");
    const client = new SensateBleClient(appendWireLog, handleDisconnect);
    try {
      const info = await client.connect();
      clientRef.current = client;
      setDevice(info);
      const [batt, list, level, rgb, playback] = await Promise.all([
        client.getBatteryTelemetry(),
        client.listTracks(),
        client.getIntensity(),
        client.getLed(),
        client.readPlaybackStatus(),
      ]);
      setBattery(batt);
      setTracks(list);
      setIntensityState(level);
      setLedState(rgb);
      if (playback.state === "playing" || playback.state === "paused") {
        setNowPlaying({
          key:
            findSessionLength(SESSIONS, playback.loadedTrack)?.session.key ??
            `track:${playback.loadedTrack}`,
          title: titleForTrack(playback.loadedTrack),
          trackName: playback.loadedTrack,
          audio: null,
          durationMs: null,
          loop: false,
        });
        setPhase(playback.state);
        setAnchor({
          ms: playback.positionMs,
          at: playback.state === "playing" ? performance.now() : null,
        });
      }
      setStatus("connected");
      return true;
    } catch (err) {
      userDisconnectRef.current = true;
      await client.disconnect().catch(() => undefined);
      clientRef.current = null;
      setStatus("disconnected");
      notifyError(err);
      return false;
    }
  }, [handleDisconnect, notifyError]);

  const disconnect = useCallback(async () => {
    userDisconnectRef.current = true;
    const client = clientRef.current;
    if (client) await client.disconnect();
    handleDisconnect();
  }, [handleDisconnect]);

  const withClient = useCallback(
    async (
      fn: (client: SensateBleClient) => Promise<void>,
    ): Promise<boolean> => {
      const client = clientRef.current;
      if (!client) {
        notify("Connect your Sensate first.", "error");
        return false;
      }
      try {
        await fn(client);
        return true;
      } catch (err) {
        notifyError(err);
        return false;
      }
    },
    [notify, notifyError],
  );

  const refreshTracks = useCallback(async () => {
    await withClient(async (client) => {
      setTracks(await client.listTracks());
    });
  }, [withClient]);

  const start = useCallback(
    async (request: PlayRequest, loop: boolean) => {
      if (!clientRef.current && !(await connect())) return;
      const client = clientRef.current;
      if (!client) return;
      const previousPhase = phase;
      setNowPlaying({ ...request, loop });
      setPhase("starting");
      setAnchor({ ms: 0, at: null });
      stopAudio(true);
      try {
        if (previousPhase === "playing" || previousPhase === "paused") {
          await client.stop();
        }
        await client.selectTrack(request.trackName);
        if (loop) await client.loop();
        else await client.play();
        setPhase("playing");
        setAnchor({ ms: 0, at: performance.now() });
        loadAudio(request.audio);
        const el = audioRef.current;
        if (el && request.audio) {
          el.loop = loop;
          el.currentTime = 0;
          await el.play().catch(() => {
            notify("The soundscape couldn't start. Check your connection.");
          });
        }
      } catch (err) {
        setNowPlaying(null);
        setPhase(null);
        notifyError(err);
      }
    },
    [connect, loadAudio, notify, notifyError, phase, stopAudio],
  );

  const pause = useCallback(async () => {
    await withClient(async (client) => {
      await client.pause();
      stopAudio(false);
      setPhase("paused");
      setAnchor((prev) => ({
        ms: prev.at === null ? prev.ms : prev.ms + performance.now() - prev.at,
        at: null,
      }));
    });
  }, [stopAudio, withClient]);

  const resume = useCallback(async () => {
    await withClient(async (client) => {
      await client.resume();
      setPhase("playing");
      setAnchor((prev) => ({ ms: prev.ms, at: performance.now() }));
      if (nowPlaying?.audio) {
        await audioRef.current?.play().catch(() => undefined);
      }
    });
  }, [nowPlaying?.audio, withClient]);

  const stop = useCallback(async () => {
    await withClient(async (client) => {
      await client.stop();
      stopAudio(true);
      setPhase(null);
      setNowPlaying(null);
      setAnchor({ ms: 0, at: null });
    });
  }, [stopAudio, withClient]);

  const writeIntensity = useLatestValueWriter<number>(async (level) => {
    await withClient((client) => client.setIntensity(level));
  });
  const setIntensity = useCallback(
    (level: number) => {
      setIntensityState(level);
      if (clientRef.current) writeIntensity(level);
    },
    [writeIntensity],
  );

  const writeLed = useLatestValueWriter<RgbLedState>(async (next) => {
    await withClient((client) => client.setLed(next));
  });
  const setLed = useCallback(
    (next: RgbLedState) => {
      setLedState(next);
      writeLed(next);
    },
    [writeLed],
  );

  const setAudioVolume = useCallback((volume: number) => {
    const clamped = Math.min(1, Math.max(0, volume));
    setAudioVolumeState(clamped);
    if (audioRef.current) audioRef.current.volume = clamped;
  }, []);

  const uploadTrack = useCallback(
    async (
      name: string,
      bytes: Uint8Array,
      onProgress?: (p: TransferProgress) => void,
    ) =>
      withClient(async (client) => {
        await client.uploadTrack(name, bytes, 1, onProgress);
        setTracks(await client.listTracks());
      }),
    [withClient],
  );

  const deleteTrack = useCallback(
    async (name: string) =>
      withClient(async (client) => {
        if (nowPlaying?.trackName === name) {
          stopAudio(true);
          setNowPlaying(null);
          setPhase(null);
        }
        await client.deleteTrack(name, device?.firmwareVersion ?? null);
        setTracks(await client.listTracks());
      }),
    [device?.firmwareVersion, nowPlaying?.trackName, stopAudio, withClient],
  );

  const flashFirmware = useCallback(
    async (bytes: Uint8Array, onProgress?: (p: TransferProgress) => void) =>
      withClient((client) => client.flashFirmwareOta(bytes, onProgress)),
    [withClient],
  );

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = audioVolume;
  }, [audioVolume]);

  // Follow the device while a session plays: it ends sessions on its own and
  // its button can pause them.
  useEffect(() => {
    if (status !== "connected") return;
    if (phase !== "playing" && phase !== "paused") return;
    const timer = setInterval(() => {
      const client = clientRef.current;
      if (!client) return;
      void client
        .readPlaybackStatus()
        .then((st) => {
          if (st.state === "stopped" && phase === "playing") {
            stopAudio(false);
            setPhase("ended");
            setAnchor((prev) => ({
              ms:
                prev.at === null
                  ? prev.ms
                  : prev.ms + performance.now() - prev.at,
              at: null,
            }));
          } else if (st.state === "paused" && phase === "playing") {
            stopAudio(false);
            setPhase("paused");
            setAnchor({ ms: st.positionMs, at: null });
          } else if (st.state === "playing" && phase === "paused") {
            setPhase("playing");
            setAnchor({ ms: st.positionMs, at: performance.now() });
            if (nowPlaying?.audio) void audioRef.current?.play();
          } else if (st.state === "playing" && !nowPlaying?.audio) {
            setAnchor((prev) => {
              if (prev.at === null) return prev;
              const predicted = prev.ms + performance.now() - prev.at;
              return Math.abs(predicted - st.positionMs) > DRIFT_TOLERANCE_MS
                ? { ms: st.positionMs, at: performance.now() }
                : prev;
            });
          }
        })
        .catch(() => undefined);
    }, POLL_PLAYING_MS);
    return () => clearInterval(timer);
  }, [nowPlaying?.audio, phase, status, stopAudio]);

  // Show the session on the lock screen and in the system media controls,
  // where play and pause control the Sensate as well as the soundscape.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = nowPlaying
      ? new MediaMetadata({ title: nowPlaying.title, artist: "Sensate" })
      : null;
    session.playbackState =
      phase === "playing" ? "playing" : phase === "paused" ? "paused" : "none";
  }, [nowPlaying, phase]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      [
        "play",
        () => {
          if (phase === "paused") void resume();
          else if (phase === "ended" && nowPlaying)
            void start(nowPlaying, nowPlaying.loop);
        },
      ],
      ["pause", () => void pause()],
      ["stop", () => void stop()],
    ];
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // The browser doesn't support this action.
      }
    };
    for (const [action, handler] of handlers) setHandler(action, handler);
    return () => {
      for (const [action] of handlers) setHandler(action, null);
    };
  }, [nowPlaying, pause, phase, resume, start, stop]);

  useEffect(() => {
    if (status !== "connected") return;
    const timer = setInterval(() => {
      void clientRef.current
        ?.getBatteryTelemetry()
        .then(setBattery)
        .catch(() => undefined);
    }, POLL_BATTERY_MS);
    return () => clearInterval(timer);
  }, [status]);

  const value = useMemo<SensateContextValue>(
    () => ({
      bluetoothAvailable,
      status,
      device,
      battery,
      tracks,
      intensity,
      led,
      nowPlaying,
      phase,
      anchor,
      audioRef,
      audioVolume,
      toasts,
      notify,
      dismissToast,
      connect,
      disconnect,
      refreshTracks,
      start,
      pause,
      resume,
      stop,
      setIntensity,
      setLed,
      setAudioVolume,
      uploadTrack,
      deleteTrack,
      flashFirmware,
    }),
    [
      bluetoothAvailable,
      status,
      device,
      battery,
      tracks,
      intensity,
      led,
      nowPlaying,
      phase,
      anchor,
      audioVolume,
      toasts,
      notify,
      dismissToast,
      connect,
      disconnect,
      refreshTracks,
      start,
      pause,
      resume,
      stop,
      setIntensity,
      setLed,
      setAudioVolume,
      uploadTrack,
      deleteTrack,
      flashFirmware,
    ],
  );

  return (
    <SensateContext.Provider value={value}>
      {children}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- soundscapes have no speech to caption */}
      <audio ref={audioRef} preload="auto" hidden />
    </SensateContext.Provider>
  );
}

export function useSensate(): SensateContextValue {
  const ctx = useContext(SensateContext);
  if (!ctx) throw new Error("useSensate must be used inside SensateProvider.");
  return ctx;
}

/** Current playback position, advancing smoothly between device reports. */
export function usePlaybackPosition(): number {
  const { anchor, nowPlaying, audioRef, phase } = useSensate();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (anchor.at === null) return;
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, [anchor.at]);
  const el = audioRef.current;
  if (
    nowPlaying?.audio &&
    el &&
    !nowPlaying.loop &&
    phase !== "ended" &&
    el.currentTime > 0
  ) {
    return el.currentTime * 1000;
  }
  return anchor.at === null ? anchor.ms : anchor.ms + (now - anchor.at);
}

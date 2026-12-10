/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { RTCPeerConnection } from "react-native-webrtc";
import {
  DET_CMD,
  REC_CMD,
  REC_DATA_CHANNEL_LABEL,
  REC_ERROR_CODE,
  REC_EVENT,
  REC_FETCH_CHUNK_TIMEOUT_MS,
  REC_FETCH_HEADER_BYTES,
  REC_REQUEST_TIMEOUT_MS,
  SNAP_CMD,
  CLOUD_CMD,
} from "@shared/utils/constants";

/**
 * The data channel type is not exported from react-native-webrtc's root, so
 * it is derived from the peer connection factory method instead.
 */
export type RecDataChannel = ReturnType<RTCPeerConnection["createDataChannel"]>;

/** Playback state of THIS viewer's session, as reported by the device. */
export type RecPlaybackStateName = "idle" | "playing" | "paused";

/** SD card status block returned by `rec.status`. */
export interface RecSdStatus {
  present: boolean;
  mounted: boolean;
  free_mb: number;
  total_mb: number;
}

/** Result of `rec.status`. */
export interface RecStatus {
  recording: boolean;
  rec_id: string | null;
  elapsed_ms: number;
  sd: RecSdStatus;
  playback: {
    state: RecPlaybackStateName;
    rec_id: string | null;
    pos_ms: number;
    dur_ms: number;
  };
}

/** One recording as listed by `rec.list`. */
export interface RecListItem {
  rec_id: string;
  /** Wall-clock start (epoch ms); 0 when the device clock was unsynced. */
  start_ms: number;
  dur_ms: number;
  bytes: number;
  w: number;
  h: number;
  has_audio: boolean;
  /** Whether a poster JPEG exists for `rec.poster`. */
  poster: boolean;
  /** A copy was uploaded to the cloud bucket (absent on older firmware). */
  cloud?: boolean;
}

/** Result of `rec.list`. */
export interface RecListResult {
  total: number;
  items: RecListItem[];
}

/** `rec.progress` event (once per second during playback). */
export interface RecProgressEvent {
  evt: typeof REC_EVENT.PROGRESS;
  state: "playing" | "paused";
  rec_id: string;
  pos_ms: number;
  dur_ms: number;
}

/** `rec.ended` event; the session returns to live on its own. */
export interface RecEndedEvent {
  evt: typeof REC_EVENT.ENDED;
  rec_id: string;
}

/** `rec.recording` event (record start/stop and every 5 s while recording). */
export interface RecRecordingEvent {
  evt: typeof REC_EVENT.RECORDING;
  recording: boolean;
  rec_id: string | null;
  elapsed_ms: number;
}

/** `snap.changed` event: the photo list on the card changed. */
export interface SnapChangedEvent {
  evt: typeof REC_EVENT.SNAP_CHANGED;
}

/** What `cloud.status` returns and the `cloud.*` events carry. */
export interface CloudUploadStatus {
  busy: boolean;
  kind: "photo" | "rec";
  id: string | null;
  done_bytes: number;
  total_bytes: number;
  /** The device holds valid file-role credentials. */
  creds: boolean;
}

/** `cloud.progress` (~1/s), `cloud.done`, `cloud.error` events. */
export interface CloudUploadEvent extends CloudUploadStatus {
  evt: typeof REC_EVENT.CLOUD_PROGRESS | typeof REC_EVENT.CLOUD_DONE | typeof REC_EVENT.CLOUD_ERROR;
  /** Device error name on `cloud.error`. */
  error?: string;
}

/** A gesture alert as the camera reports it. */
export interface GestureAlertBase {
  /** Alert id (digits; epoch ms when the camera clock was synced). */
  alert_id: string;
  /** Wall-clock time of the trigger (epoch ms); 0 when the camera clock was unsynced. */
  ts_ms: number;
  /** Gesture class as the classifier names it (`like` = thumbs up). */
  gesture: string;
  /** Camera-side display name for the gesture. */
  name: string;
  /** Classifier confidence, percent. */
  score: number;
  /** Copy of the trigger picture on the SD card, or null without a card. */
  photo_id: string | null;
  w: number;
  h: number;
  bytes: number;
}

/** `det.trigger` event: gesture confirmed, analysis starting. */
export interface DetTriggerEvent extends GestureAlertBase {
  evt: typeof REC_EVENT.DET_TRIGGER;
}

/** `det.partial` event: the description so far. */
export interface DetPartialEvent extends GestureAlertBase {
  evt: typeof REC_EVENT.DET_PARTIAL;
  text: string;
}

/** `det.alert` event: the finished alert. */
export interface DetAlertEvent extends GestureAlertBase {
  evt: typeof REC_EVENT.DET_ALERT;
  /** False when the analysis failed; `text` then carries a short reason. */
  ok: boolean;
  analysis_ms: number;
  text: string;
}

/** One live detection box, normalised to the full camera frame (0..1). */
export interface DetBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Confidence 0..1. */
  s: number;
  /** `face` or the gesture class. */
  l: string;
}

/** `det.boxes` event: what the detector sees in the frame it just inferred. */
export interface DetBoxesEvent {
  evt: typeof REC_EVENT.DET_BOXES;
  n: number;
  boxes: DetBox[];
}

/** `det.enabled` event: detection switched by any path. */
export interface DetEnabledEvent {
  evt: typeof REC_EVENT.DET_ENABLED;
  enabled: boolean;
}

/** One finished or in-flight alert as `det.alerts` / `det.status` list it. */
export interface DetAlertItem extends GestureAlertBase {
  done: boolean;
  ok: boolean;
  text: string;
}

/** Result of `det.status`. */
export interface DetStatus {
  /** What the camera detects: `face` or `gesture` (absent on older firmware = gesture). */
  kind?: "face" | "gesture";
  /** The camera has the detector (models and sink registered). */
  available: boolean;
  enabled: boolean;
  /** Frames are being inferred right now (enabled, streaming, models loaded). */
  running: boolean;
  loaded: boolean;
  /** An alert is being handled. */
  busy: boolean;
  targets: string;
  frames: number;
  triggers: number;
  infer_ms: number;
  cooldown_left_ms: number;
  last?: DetAlertItem;
}

/** Result of `det.alerts`. */
export interface DetAlertsResult {
  items: DetAlertItem[];
}

export type RecEvent =
  | RecProgressEvent
  | RecEndedEvent
  | RecRecordingEvent
  | SnapChangedEvent
  | CloudUploadEvent
  | DetTriggerEvent
  | DetPartialEvent
  | DetAlertEvent
  | DetEnabledEvent
  | DetBoxesEvent;

/** One photo as listed by `snap.list`. */
export interface SnapItem {
  photo_id: string;
  /** Wall-clock capture time (epoch ms); 0 when the device clock was unsynced. */
  ts_ms: number;
  /** Full-size JPEG bytes. */
  bytes: number;
  w: number;
  h: number;
  /** A copy was uploaded to the cloud bucket. */
  cloud: boolean;
}

/** Result of `snap.list`. */
export interface SnapListResult {
  total: number;
  items: SnapItem[];
}

/** Result of `snap.take`. */
export interface SnapTakeResult {
  photo_id: string;
  bytes: number;
  w: number;
  h: number;
}

/**
 * Error raised by {@link RecControlClient.request}. `code` is one of the
 * protocol codes (`no_sd`, `busy`, ...) or a client-side code (`timeout`,
 * `closed`, `not_ready`, `bad_response`).
 */
export class RecError extends Error {
  code: string;

  /**
   * @param code - Protocol or client-side error code.
   * @param message - Human-readable detail from the device, if any.
   */
  constructor(code: string, message?: string) {
    super(message || code);
    this.name = "RecError";
    this.code = code;
  }
}

/** Result of `rec.fetch`, sent after the last binary chunk. */
export interface RecFetchResult {
  /** Total size of the file on the card. */
  size: number;
  /** Offset the transfer started at. */
  off: number;
  /** Bytes actually streamed. */
  len: number;
}

/**
 * Receives one `rec.fetch` chunk. Chunks arrive in order; `bytes` is a view
 * into the channel's message buffer and must be consumed before returning.
 */
export type RecChunkHandler = (offset: number, total: number, bytes: Uint8Array) => void;

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (err: RecError) => void;
  timer: ReturnType<typeof setTimeout>;
  /** Present for `rec.fetch`; re-arms the timer on every chunk. */
  onChunk?: RecChunkHandler;
  timeoutMs: number;
}

/** Listener for the client's open/close transitions. */
export type RecOpenListener = (open: boolean) => void;
/** Listener for device events. */
export type RecEventListener = (evt: RecEvent) => void;

/**
 * Request/response client over the `rec` WebRTC data channel.
 * One instance per data channel (i.e. per peer connection): a reconnect
 * creates a fresh peer connection, so callers create a fresh client and
 * `dispose()` the old one, which rejects everything still in flight.
 */
export class RecControlClient {
  private channel: RecDataChannel;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private eventListeners = new Set<RecEventListener>();
  private openListeners = new Set<RecOpenListener>();
  private disposed = false;

  /** Wires the channel's open/close/message handlers to this client. */
  constructor(channel: RecDataChannel) {
    this.channel = channel;
    // Fetch chunks arrive as ArrayBuffers; blobs would copy through the bridge.
    channel.binaryType = "arraybuffer";
    channel.onopen = () => {
      if (__DEV__) console.log(`[RecControl] channel "${channel.label}" open`);
      this.openListeners.forEach((l) => l(true));
    };
    channel.onclose = () => {
      if (__DEV__) console.log(`[RecControl] channel "${channel.label}" closed`);
      this.rejectAll(new RecError(REC_ERROR_CODE.CLOSED, "Control channel closed"));
      this.openListeners.forEach((l) => l(false));
    };
    channel.onerror = (event: unknown) => {
      if (__DEV__) console.log("[RecControl] channel error:", event);
    };
    channel.onmessage = (event: { data: unknown }) => this.handleMessage(event.data);
  }

  /** Whether the channel is open and requests can be sent. */
  get isOpen(): boolean {
    return !this.disposed && this.channel.readyState === "open";
  }

  /**
   * Sends one command and resolves with its `result` object.
   * @param cmd - Protocol command name (see REC_CMD).
   * @param args - Command arguments; omitted when the command takes none.
   * @param timeoutMs - How long to wait for the device before rejecting.
   * @throws {RecError} on a device error, timeout, or closed channel.
   */
  request<T = Record<string, unknown>>(
    cmd: string,
    args?: Record<string, unknown>,
    timeoutMs: number = REC_REQUEST_TIMEOUT_MS
  ): Promise<T> {
    return this.send<T>(cmd, args, timeoutMs);
  }

  /**
   * Streams one file of a recording from the SD card. Chunks are handed to
   * `onChunk` as they arrive (nothing is buffered here), and the promise
   * resolves once the device sends the closing reply.
   * @param recId - Recording id.
   * @param file - File name inside the recording directory (e.g. `v_000.h264`).
   * @param onChunk - Receives each chunk in order.
   * @param range - Optional byte range; the whole file when omitted.
   * @throws {RecError} on a device error, chunk timeout, or closed channel.
   */
  fetchFile(
    recId: string,
    file: string,
    onChunk: RecChunkHandler,
    range?: { off: number; len: number }
  ): Promise<RecFetchResult> {
    const args: Record<string, unknown> = { rec_id: recId, file };
    if (range) {
      args.off = range.off;
      args.len = range.len;
    }
    return this.send<RecFetchResult>(REC_CMD.FETCH, args, REC_FETCH_CHUNK_TIMEOUT_MS, onChunk);
  }

  /**
   * Streams a photo (full size or its 640x360 thumbnail) from the SD card,
   * chunked like {@link fetchFile}.
   * @param photoId - Photo id.
   * @param thumb - Fetch the thumbnail instead of the full JPEG.
   * @param onChunk - Receives each chunk in order.
   */
  fetchPhoto(photoId: string, thumb: boolean, onChunk: RecChunkHandler): Promise<RecFetchResult> {
    return this.send<RecFetchResult>(
      thumb ? SNAP_CMD.THUMB : SNAP_CMD.FETCH, { photo_id: photoId }, REC_FETCH_CHUNK_TIMEOUT_MS, onChunk
    );
  }

  /**
   * Streams a gesture alert's trigger picture from the camera's RAM (kept for
   * the latest alerts only), chunked like {@link fetchFile}.
   * @param alertId - Alert id.
   * @param onChunk - Receives each chunk in order.
   */
  fetchAlertPhoto(alertId: string, onChunk: RecChunkHandler): Promise<RecFetchResult> {
    return this.send<RecFetchResult>(
      DET_CMD.PHOTO, { alert_id: alertId }, REC_FETCH_CHUNK_TIMEOUT_MS, onChunk
    );
  }

  private send<T>(
    cmd: string,
    args: Record<string, unknown> | undefined,
    timeoutMs: number,
    onChunk?: RecChunkHandler
  ): Promise<T> {
    if (!this.isOpen) {
      return Promise.reject(new RecError(REC_ERROR_CODE.NOT_READY, "Control channel not open"));
    }
    const id = this.nextId++;
    // `args` is always present so the device can parse a fixed shape.
    const frame = JSON.stringify({ id, cmd, args: args ?? {} });
    return new Promise<T>((resolve, reject) => {
      const entry: PendingRequest = {
        resolve: resolve as (result: unknown) => void,
        reject,
        timer: this.armTimeout(id, cmd, timeoutMs),
        onChunk,
        timeoutMs,
      };
      this.pending.set(id, entry);
      try {
        this.channel.send(frame);
      } catch (err: any) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        reject(new RecError(REC_ERROR_CODE.CLOSED, err?.message || "send failed"));
      }
    });
  }

  private armTimeout(id: number, cmd: string, timeoutMs: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const p = this.pending.get(id);
      this.pending.delete(id);
      p?.reject(new RecError(REC_ERROR_CODE.TIMEOUT, `${cmd} timed out`));
    }, timeoutMs);
  }

  /**
   * Subscribes to device events (`rec.progress`, `rec.ended`, `rec.recording`).
   * @returns Unsubscribe function.
   */
  onEvent(listener: RecEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /**
   * Subscribes to open/close transitions of the underlying channel.
   * @returns Unsubscribe function.
   */
  onOpenChange(listener: RecOpenListener): () => void {
    this.openListeners.add(listener);
    return () => {
      this.openListeners.delete(listener);
    };
  }

  /** Rejects all in-flight requests, drops listeners and closes the channel. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rejectAll(new RecError(REC_ERROR_CODE.CLOSED, "Control channel disposed"));
    this.channel.onopen = null;
    this.channel.onclose = null;
    this.channel.onerror = null;
    this.channel.onmessage = null;
    this.eventListeners.clear();
    this.openListeners.clear();
    try {
      this.channel.close();
    } catch {
      // Already closed with the peer connection.
    }
  }

  private rejectAll(err: RecError): void {
    this.pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(err);
    });
    this.pending.clear();
  }

  /**
   * Routes a binary frame to the fetch it belongs to. Frames for an unknown
   * or timed-out request are dropped; the device's closing JSON reply is then
   * ignored the same way.
   */
  private handleBinary(buffer: ArrayBuffer): void {
    if (buffer.byteLength < REC_FETCH_HEADER_BYTES) return;
    const view = new DataView(buffer);
    const id = view.getUint32(0, true);
    const p = this.pending.get(id);
    if (!p?.onChunk) {
      // Device-side `rec dctest` probes (id 0xFFFFFFFF) and late chunks land here.
      if (__DEV__) console.log(`[RecControl] unmatched binary frame id=${id} bytes=${buffer.byteLength}`);
      return;
    }
    clearTimeout(p.timer);
    p.timer = this.armTimeout(id, REC_CMD.FETCH, p.timeoutMs);
    p.onChunk(
      view.getUint32(4, true),
      view.getUint32(8, true),
      new Uint8Array(buffer, REC_FETCH_HEADER_BYTES)
    );
  }

  private handleMessage(data: unknown): void {
    if (data instanceof ArrayBuffer) {
      this.handleBinary(data);
      return;
    }
    if (typeof data !== "string") return;
    let msg: any;
    try {
      msg = JSON.parse(data);
    } catch {
      if (__DEV__) console.log("[RecControl] non-JSON frame dropped:", data.slice(0, 80));
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (typeof msg.evt === "string") {
      this.eventListeners.forEach((l) => l(msg as RecEvent));
      return;
    }

    if (typeof msg.id !== "number") return;
    const p = this.pending.get(msg.id);
    if (!p) return; // late reply after timeout
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok === true) {
      p.resolve(msg.result ?? {});
    } else if (msg.ok === false) {
      p.reject(new RecError(String(msg.error ?? REC_ERROR_CODE.INTERNAL), msg.message));
    } else {
      p.reject(new RecError(REC_ERROR_CODE.BAD_RESPONSE, "Malformed response"));
    }
  }
}

/**
 * Creates the `rec` data channel on a peer connection and wraps it in a
 * client. Must run before `createOffer` so the SCTP m-line is negotiated.
 * @param peerConnection - The connection whose offer is about to be created.
 * @param label - Channel label; `rec-playback` asks the device for a playback-only session.
 * @returns The client, or null when the WebRTC build lacks data channels.
 */
export function createRecControlClient(
  peerConnection: RTCPeerConnection,
  label: string = REC_DATA_CHANNEL_LABEL
): RecControlClient | null {
  try {
    const channel = peerConnection.createDataChannel(label, { ordered: true });
    return new RecControlClient(channel);
  } catch (err) {
    if (__DEV__) console.log("[RecControl] createDataChannel failed:", err);
    return null;
  }
}

/** Command names, re-exported for callers that only import this module. */
export { REC_CMD, SNAP_CMD, CLOUD_CMD };

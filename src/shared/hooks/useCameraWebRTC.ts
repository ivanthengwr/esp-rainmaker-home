/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useRef, useCallback, useEffect } from "react";
import type { ESPCDFAssumeRoleResponse } from "@store";
import { ESPCDFNodeTransport } from "@store";
import { useCDF } from "./useCDF";
import { useToast } from "./useToast";
import { useTranslation } from "react-i18next";
import {
  ensureMicrophonePermission,
  ensurePhoneCameraFeedPermission,
} from "@shared/permissions";
import {
  WEBRTC_CONNECTION_STATE,
  WEBRTC_TRANSLATION_KEYS,
  WEBRTC_DEFAULT_MESSAGES,
  WEBRTC_SIGNALING_EVENTS,
  WEBRTC_MEDIA_KIND_VIDEO,
  WEBRTC_MEDIA_KIND_AUDIO,
  WEBRTC_TRANSCEIVER_DIRECTION_RECVONLY,
  WEBRTC_TRANSCEIVER_DIRECTION_SENDRECV,
  WEBRTC_LOCAL_CAMERA_CONSTRAINTS,
  WEBRTC_LOCAL_CAMERA_MAX_BITRATE_BPS,
  WEBRTC_LOCAL_CAMERA_MIN_BITRATE_BPS,
  WEBRTC_LOCAL_CAMERA_SCALE_DOWN_BY,
  WEBRTC_LOCAL_CAMERA_SEND_FPS,
  WEBRTC_RECONNECT_DELAYS_MS,
  WEBRTC_LOCAL_FALLBACK_TIMEOUT_MS,
  WEBRTC_CLOUD_ANSWER_TIMEOUT_MS,
  WEBRTC_AWS_CREDS_TTL_MS,
  REC_CMD,
  REC_EVENT,
  REC_ERROR_CODE,
  REC_PLAYBACK_CHANNEL_LABEL,
  REC_LIST_PAGE_SIZE,
  REC_ELAPSED_TICK_MS,
  SNAP_CMD,
  DET_CMD,
  DET_BOX_STALE_MS,
  SNAP_LIST_PAGE_SIZE,
  CLOUD_CMD,
} from "@shared/utils/constants";

// WebRTC and KVS imports
import {
  MediaStream,
  RTCPeerConnection,
  RTCSessionDescription,
  RTCIceCandidate,
  mediaDevices,
} from "react-native-webrtc";
import {
  createKvsClient,
  KvsClient,
  KvsSignalingClient,
  type AwsCredentials,
  type IceServer,
} from "@modules/kvs";
import { LocalSignalingClient } from "@shared/utils/camera/localSignalingClient";
import type {
  SignalingTransport,
  LocalTransportConfig,
  CameraRecordingState,
  CameraPlaybackState,
  CameraSessionPath,
} from "@shared/utils/camera/types";
import {
  createRecControlClient,
  RecControlClient,
  RecError,
  type RecEvent,
  type SnapListResult,
  type SnapTakeResult,
  type CloudUploadStatus,
  type DetStatus,
  type DetAlertsResult,
  type DetBox,
  type RecListItem,
  type RecListResult,
  type RecStatus,
} from "@shared/utils/camera/recControl";
import {
  exportRecordingToMp4,
  type RecExportControl,
  type RecExportProgress,
} from "@shared/utils/camera/recExport";
import {
  channelSource,
  forgetLanFileServer,
  httpSource,
  lanFileServerReachable,
  probeHttpSource,
} from "@shared/utils/camera/recSource";
import { libraryDir } from "@shared/utils/camera/recLibrary";
import { logSdPhoto, logSdVideo } from "@shared/utils/camera/playbackLog";
import {
  fetchPhotoViaChannel,
  fetchPhotoViaLan,
  getCachedPhotoUri,
  removeCachedPhoto,
} from "@shared/utils/camera/photoStore";
import {
  getCachedPosterUri,
  removeCachedPoster,
  storePoster,
} from "@shared/utils/camera/recPosterCache";
import {
  fetchAlertPhotoViaChannel,
  gestureAlertFromDevice,
  gestureAlertFromItem,
  getCachedAlertPhotoUri,
  type GestureAlertInfo,
} from "@shared/utils/camera/gestureAlerts";
import {
  bindProcessToWifi,
  unbindProcessFromNetwork,
} from "@shared/utils/camera/wifiNetworkBinding";
import { getVideoStats } from "@shared/utils/camera/getVideoStats";
import { preferBaselineH264, trimOfferToCameraCodecs } from "@shared/utils/camera/sdpBaselineH264";
import { getAwsRegionFromToken } from "@shared/utils/camera/getAwsRegion";
import {
  startWebRtcLoudspeakerRouting,
  stopWebRtcAudioRouting,
} from "@shared/utils/camera/webrtcAudioRoute";
import type { VideoStats } from "@src/types/global";

/**
 * Extended RTCPeerConnection type with event handler properties
 * These are defined via defineEventAttribute in react-native-webrtc but not in TypeScript types
 */
interface ExtendedRTCPeerConnection extends RTCPeerConnection {
  onicecandidate: ((event: { candidate: RTCIceCandidate | null }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  ontrack: ((event: { streams: MediaStream[]; track: any; transceiver: any; receiver: any }) => void) | null;
  oniceconnectionstatechange: (() => void) | null;
  onicegatheringstatechange: (() => void) | null;
  onicecandidateerror: ((event: any) => void) | null;
}

/**
 * Receiver latency that no healthy live stream has: a hardware decoder holding frames, or a
 * jitter buffer that ratcheted after a freeze. Measured on a MediaTek test phone:
 * decode time 20 -> 300 -> 860 -> 1460 ms and a 450-900 ms buffer, neither
 * ever recovering, while fps and loss looked perfect.
 */
const LATENCY_WATCH_DECODE_MS = 250;
const LATENCY_WATCH_JB_MS = 400;
/**
 * Off the LAN the camera (firmware 1.0.7+) lets this phone's buffer follow the round-trip:
 * its playout-delay cap is the RTT + 200 ms, at most 800 ms (a viewer behind a relay in
 * another country: 140-236 ms RTT, cap 350-400 ms). A buffer that size is the cap doing
 * its job, not a ratchet, and the recovery here is a full reconnect. So the buffer limit
 * is LATENCY_WATCH_JB_MS plus the selected pair's RTT, up to this.
 */
const LATENCY_WATCH_JB_MAX_MS = 900;
const LATENCY_WATCH_STRIKES = 3;          /* consecutive 2 s samples before acting */
const LATENCY_WATCH_INTERVAL_MS = 2000;
const LATENCY_RECOVER_MIN_GAP_MS = 60000; /* at most one recovery a minute */

/**
 * Watch the video receiver for runaway latency and ask the owner to recover.
 *
 * The playout-delay cap the camera sends bounds the jitter buffer on a healthy stream,
 * but once libwebrtc or the phone's hardware decoder has ratcheted (after a freeze, a
 * dropped frame or a playback -> live switch) nothing short of a new receiver brings the
 * picture back to real time. The owner's recovery is a fast reconnect.
 * @param peerConnection - The connection to watch
 * @param isLive - False while a recording is playing (that path buffers on purpose)
 * @param onRatchet - Called once the condition has held for LATENCY_WATCH_STRIKES samples
 */
function attachLatencyWatchdog(
  peerConnection: ExtendedRTCPeerConnection,
  isLive: () => boolean,
  onRatchet: (reason: string) => void
): void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let prev: { dec: number; decMs: number; jb: number; jbN: number } | null = null;
  let strikes = 0;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    prev = null;
    strikes = 0;
  };
  (peerConnection as any).__stopLatencyWatch = stop;
  const sample = async () => {
    if (peerConnection.signalingState === "closed") {
      stop();
      return;
    }
    if (!isLive()) {
      prev = null;
      strikes = 0;
      return;
    }
    try {
      const report = await peerConnection.getStats();
      const rows = report instanceof Map ? Array.from(report.values()) : (report as any[]);
      const rx = rows.find((r: any) => r.type === "inbound-rtp" && (r.kind === "video" || r.mediaType === "video"));
      if (!rx) return;
      const transport = rows.find((r: any) => r.type === "transport" && r.selectedCandidatePairId);
      const pair = transport
        ? rows.find((r: any) => r.id === transport.selectedCandidatePairId)
        : rows.find((r: any) => r.type === "candidate-pair" && r.nominated && r.state === "succeeded");
      const rttMs = (pair?.currentRoundTripTime ?? 0) * 1000;
      const jbLimit = Math.min(LATENCY_WATCH_JB_MAX_MS, LATENCY_WATCH_JB_MS + rttMs);
      const cur = {
        dec: rx.framesDecoded ?? 0, decMs: (rx.totalDecodeTime ?? 0) * 1000,
        jb: rx.jitterBufferDelay ?? 0, jbN: rx.jitterBufferEmittedCount ?? 0,
      };
      if (prev) {
        const frames = cur.dec - prev.dec;
        const emitted = cur.jbN - prev.jbN;
        const decodeAvg = frames > 0 ? (cur.decMs - prev.decMs) / frames : 0;
        const jbAvg = emitted > 0 ? ((cur.jb - prev.jb) / emitted) * 1000 : 0;
        const bad = frames > 0 && (decodeAvg > LATENCY_WATCH_DECODE_MS || jbAvg > jbLimit);
        strikes = bad ? strikes + 1 : 0;
        if (strikes >= LATENCY_WATCH_STRIKES) {
          strikes = 0;
          onRatchet(`decode ${decodeAvg.toFixed(0)} ms, buffer ${jbAvg.toFixed(0)} ms (limit ${jbLimit.toFixed(0)}, rtt ${rttMs.toFixed(0)})`);
        }
      }
      prev = cur;
    } catch {
      // stats unavailable while tearing down
    }
  };
  timer = setInterval(() => void sample(), LATENCY_WATCH_INTERVAL_MS);
}

/**
 * Attaches DEV-only ICE diagnostics to a peer connection so failures are
 * attributable: gathering progress, ICE connection state transitions, and
 * per-candidate errors (e.g. TURN allocate failures) all get logged with a
 * transport label. No-ops in release builds.
 * @param peerConnection - The peer connection to instrument.
 * @param label - Transport label for the log lines ("local" | "kvs").
 */
function attachIceDiagnostics(
  peerConnection: ExtendedRTCPeerConnection,
  label: string
): void {
  if (!__DEV__) return;
  let rxTimer: ReturnType<typeof setInterval> | null = null;
  let prev: Record<string, number> | null = null;
  const stopRxLog = () => {
    if (rxTimer) clearInterval(rxTimer);
    rxTimer = null;
    prev = null;
  };
  // The stop path clears the ICE handler before it closes the connection, so
  // the "closed" transition never reached stopRxLog and every finished
  // session left a 2 s getStats poller behind (three of them after an hour of
  // testing). Expose the stop so the owner can call it, and self-stop too.
  (peerConnection as any).__stopRxLog = stopRxLog;
  /**
   * DEV receiver health, one line per 2 s while connected: frames the
   * decoder got vs dropped, packets lost and NACKed, freezes and the jitter
   * buffer / decode time. Read next to the camera's "tx video (2s)" line.
   */
  const logRx = async () => {
    if (peerConnection.signalingState === "closed") {
      stopRxLog();
      return;
    }
    try {
      const report = await peerConnection.getStats();
      const rows = report instanceof Map ? Array.from(report.values()) : (report as any[]);
      const rx = rows.find((r: any) => r.type === "inbound-rtp" && (r.kind === "video" || r.mediaType === "video"));
      if (!rx) return;
      const ax = rows.find((r: any) => r.type === "inbound-rtp" && (r.kind === "audio" || r.mediaType === "audio"));
      const cur: Record<string, number> = {
        recv: rx.framesReceived ?? 0, dec: rx.framesDecoded ?? 0, drop: rx.framesDropped ?? 0,
        lost: rx.packetsLost ?? 0, nack: rx.nackCount ?? 0, pli: rx.pliCount ?? 0,
        freeze: rx.freezeCount ?? 0, freezeMs: (rx.totalFreezesDuration ?? 0) * 1000,
        jb: rx.jitterBufferDelay ?? 0, jbN: rx.jitterBufferEmittedCount ?? 0,
        ajb: ax?.jitterBufferDelay ?? 0, ajbN: ax?.jitterBufferEmittedCount ?? 0,
        decMs: (rx.totalDecodeTime ?? 0) * 1000,
      };
      const p = prev ?? cur;
      const d = (k: string) => cur[k] - p[k];
      const jbAvg = d("jbN") > 0 ? ((cur.jb - p.jb) / d("jbN")) * 1000 : 0;
      /* Audio's own buffer: libwebrtc delays video to match it (lip sync), so a video
       * buffer far above the playout-delay cap usually means audio is late, not video. */
      const ajbAvg = d("ajbN") > 0 ? ((cur.ajb - p.ajb) / d("ajbN")) * 1000 : 0;
      const decAvg = d("dec") > 0 ? d("decMs") / d("dec") : 0;
      console.log(
        `[WebRTC:${label}] rx video (2s): fps=${rx.framesPerSecond ?? "?"} recv=${d("recv")} dec=${d("dec")} ` +
        `drop=${d("drop")} lost=${d("lost")} nack=${d("nack")} pli=${d("pli")} freeze=${d("freeze")} ` +
        `(${d("freezeMs").toFixed(0)}ms) jb=${jbAvg.toFixed(0)}ms decode=${decAvg.toFixed(1)}ms ` +
        `jitter=${((rx.jitter ?? 0) * 1000).toFixed(0)}ms ${rx.frameWidth ?? "?"}x${rx.frameHeight ?? "?"} ` +
        `ajb=${ajbAvg.toFixed(0)}ms ajitter=${((ax?.jitter ?? 0) * 1000).toFixed(0)}ms`
      );
      prev = cur;
    } catch {
      // stats unavailable while tearing down
    }
  };
  peerConnection.oniceconnectionstatechange = () => {
    const state = peerConnection.iceConnectionState;
    console.log(`[WebRTC:${label}] iceConnectionState → ${state}`);
    if (state === "connected" || state === "completed") {
      if (!rxTimer) rxTimer = setInterval(() => void logRx(), 2000);
    } else if (state === "disconnected" || state === "failed" || state === "closed") {
      stopRxLog();
    }
  };
  peerConnection.onicegatheringstatechange = () => {
    console.log(`[WebRTC:${label}] iceGatheringState → ${peerConnection.iceGatheringState}`);
  };
  peerConnection.onicecandidateerror = (event: any) => {
    console.log(
      `[WebRTC:${label}] candidate error: url=${event?.url} code=${event?.errorCode} text=${event?.errorText}`
    );
  };
}

/**
 * Waits for the signaling client WebSocket to open.
 * Resolves immediately on open, rejects on error, so it can be raced
 * in parallel with ICE server credential fetching.
 */
function waitForSignalingOpen(signalingClient: KvsSignalingClient): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOpen = () => {
      signalingClient.off(WEBRTC_SIGNALING_EVENTS.OPEN, onOpen);
      signalingClient.off(WEBRTC_SIGNALING_EVENTS.ERROR, onError);
      resolve();
    };
    const onError = (err: Error) => {
      signalingClient.off(WEBRTC_SIGNALING_EVENTS.OPEN, onOpen);
      signalingClient.off(WEBRTC_SIGNALING_EVENTS.ERROR, onError);
      reject(err);
    };
    signalingClient.on(WEBRTC_SIGNALING_EVENTS.OPEN, onOpen);
    signalingClient.on(WEBRTC_SIGNALING_EVENTS.ERROR, onError);
  });
}

/**
 * Pins the offer's H.264 payload types to Baseline so the phone-camera feed is
 * encoded in the only profile the device's software decoder accepts.
 * @param offer - Offer from createOffer.
 * @returns The same offer with a filtered SDP.
 */
function baselineOffer(offer: RTCSessionDescription): RTCSessionDescription {
  const sdp = trimOfferToCameraCodecs(preferBaselineH264(offer.sdp));
  if (__DEV__) {
    console.log(`[WebRTC] offer SDP ${offer.sdp.length} -> ${sdp.length} bytes`);
    const h264 = sdp.split(/\r?\n/).filter((l) => /^a=fmtp:\d+ .*profile-level-id/.test(l));
    console.log(`[WebRTC] offer H264 fmtp (${sdp === offer.sdp ? "unchanged" : "filtered"}):`, h264);
    // The device stamps playback packets with playout-delay; it can only do so
    // when this offer carries the extension on the video m-line.
    const videoSection = sdp.split(/^m=/m).find((s) => s.startsWith("video")) ?? "";
    console.log("[WebRTC] offer video extmap:", videoSection.match(/^a=extmap:\d+ \S+/gm));
  }
  if (sdp === offer.sdp) return offer;
  return new RTCSessionDescription({ type: offer.type, sdp });
}

/**
 * Puts the camera's audio track in its own media stream so the receiver stops holding
 * video back for lip-sync. The camera answers with both tracks in one stream, and
 * libwebrtc then delays video to the audio jitter buffer (250-480 ms on the camera's
 * bursty audio sends) although video itself needs 10-15 ms. Audio keeps its own buffer;
 * only the sync group is broken, so in playback video may lead audio by that buffer.
 * @param answer - The camera's SDP answer.
 * @returns The answer with the audio m-section in a separate stream, or the input unchanged.
 */
function desyncAudio(answer: RTCSessionDescription): RTCSessionDescription {
  const sdp = answer.sdp ?? "";
  let changed = false;
  const out = sdp
    .split(/(?=^m=)/m)
    .map((section) => {
      if (!section.startsWith("m=audio")) return section;
      const rewritten = section
        .replace(/^(a=msid:)(\S+)/gm, "$1$2-audio")
        .replace(/^(a=ssrc:\d+ msid:)(\S+)/gm, "$1$2-audio")
        .replace(/^(a=ssrc:\d+ mslabel:)(\S+)/gm, "$1$2-audio");
      changed = changed || rewritten !== section;
      return rewritten;
    })
    .join("");
  if (!changed) return answer;
  return new RTCSessionDescription({ type: answer.type, sdp: out });
}

/** How long the local offer waits for the first host candidate before going out without one. */
const WEBRTC_LOCAL_EMBED_CANDIDATES_WAIT_MS = 150;

/**
 * Appends gathered ICE candidates to their m-sections so the offer carries
 * them (the camera's SDK reads `a=candidate` lines from a remote description).
 * @param sdp - Offer SDP.
 * @param candidates - Candidates gathered so far.
 * @returns The SDP with candidate lines appended per media section.
 */
function embedCandidates(sdp: string, candidates: RTCIceCandidate[]): string {
  if (candidates.length === 0) return sdp;
  const lines = sdp.split(/\r?\n/);
  const starts: number[] = [];
  lines.forEach((l, i) => {
    if (l.startsWith("m=")) starts.push(i);
  });
  // Insert from the last section backwards so earlier indexes stay valid.
  for (let sec = starts.length - 1; sec >= 0; sec--) {
    const mine = candidates.filter((c) => (c.sdpMLineIndex ?? 0) === sec && c.candidate);
    if (mine.length === 0) continue;
    const end = sec + 1 < starts.length ? starts[sec + 1] : lines.length;
    // Keep a trailing empty line (from the final CRLF) after the insertion.
    let at = end;
    while (at > starts[sec] + 1 && lines[at - 1] === "") at--;
    lines.splice(at, 0, ...mine.map((c) => `a=${c.candidate}`));
  }
  return lines.join("\r\n");
}

const REC_IDLE_RECORDING: CameraRecordingState = { recording: false, recId: null, elapsedMs: 0 };
const REC_IDLE_PLAYBACK: CameraPlaybackState = { state: "idle", recId: null, posMs: 0, durMs: 0, bufferMs: 0 };
/** Added to the device's buffer_ms before the clock starts: transit and decode. */
const REC_BUFFER_MARGIN_MS = 200;
/** How often the clock advances while the phone plays out its buffer after a pause. */
const REC_PAUSE_TICK_MS = 250;

/**
 * Hook for managing WebRTC video streaming for camera devices
 *
 * This hook handles:
 * - Getting AWS credentials via assume role API
 * - Setting up WebRTC connection with AWS Kinesis Video Streams
 * - Managing video stream state
 * - Error handling
 * @param nodeId - The node ID of the camera device
 * @param channelName - The channel name for video streaming
 * @returns Object containing streaming state and control functions
 */
export const useCameraWebRTC = (
  nodeId: string,
  channelName: string | null,
  localTransport?: LocalTransportConfig | null
) => {
  const { espCDFUser, store } = useCDF();

  /**
   * Evicts the node's stale LOCAL (mDNS) transport from the discovery store.
   * Called when a local attempt fails WITHOUT ever receiving an SDP answer —
   * the signature of an unreachable/stale device address (e.g. the app cached
   * a base URL from a previous network and the camera has since moved to a new
   * IP). Dropping the entry stops the app from re-dialing the dead address on
   * the next attempt; the ongoing mDNS browse re-adds the correct base URL when
   * it next sees the device. A local failure that DID get an answer (device
   * reachable, media path failed) is left untouched — the IP was valid.
   */
  const evictStaleLocalTransport = useCallback((attemptedBaseUrl: string) => {
    try {
      // Only evict if the store's LOCAL base URL is STILL the one we just failed
      // to reach. If mDNS already replaced it with a newer IP while our attempt
      // was timing out, leave that fresh entry alone.
      const currentBaseUrl =
        store?.subscriptionStore?.registeredTransports?.[nodeId]?.[
          ESPCDFNodeTransport.LOCAL
        ]?.metadata?.baseUrl;
      if (currentBaseUrl && String(currentBaseUrl) !== attemptedBaseUrl) {
        return;
      }
      store?.subscriptionStore?.unregisterTransport?.(nodeId, ESPCDFNodeTransport.LOCAL);
      if (__DEV__) {
        console.log(`[WebRTC:local] evicted stale LOCAL transport for ${nodeId} (${attemptedBaseUrl})`);
      }
    } catch {
      // Non-fatal: eviction is best-effort self-healing.
    }
  }, [store, nodeId]);
  const toast = useToast();
  const { t } = useTranslation();

  const [isStreaming, setIsStreaming] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const [credentials, setCredentials] = useState<ESPCDFAssumeRoleResponse | null>(null);
  const [stats, setStats] = useState<VideoStats | null>(null);
  const statsUpdateTimerRef = useRef<NodeJS.Timeout | null>(null);

  const peerConnectionRef = useRef<ExtendedRTCPeerConnection | null>(null);
  const signalingClientRef = useRef<SignalingTransport | null>(null);
  const channelARNRef = useRef<string | null>(null);
  const pendingIceCandidatesRef = useRef<RTCIceCandidate[]>([]);
  const remoteDescriptionSetRef = useRef<boolean>(false);
  /** Cloud path: fires if the camera's SDP answer never arrives (see WEBRTC_CLOUD_ANSWER_TIMEOUT_MS). */
  const answerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoStreamSetRef = useRef<boolean>(false);
  const videoStreamRef = useRef<MediaStream | null>(null);

  // Two-way audio: local mic (send) starts muted; remote audio (receive) can be
  // muted client-side. Refs let the track/cleanup handlers read current state.
  const [isMicEnabled, setIsMicEnabled] = useState<boolean>(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false);
  const localAudioStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<any>(null);
  const remoteAudioTrackRef = useRef<any>(null);
  const isSpeakerMutedRef = useRef<boolean>(false);

  // Phone camera -> device screen. The video transceiver is negotiated
  // sendrecv up front with no local track; turning the camera on later swaps
  // the front-camera track in with replaceTrack, so no renegotiation is needed
  // (the device's signaling has no re-offer path).
  const [isCameraEnabled, setIsCameraEnabled] = useState<boolean>(false);
  const [localVideoStream, setLocalVideoStream] = useState<MediaStream | null>(null);
  const videoTransceiverRef = useRef<any>(null);
  const localVideoStreamRef = useRef<MediaStream | null>(null);
  const cameraBusyRef = useRef<boolean>(false);

  const awsRegionRef = useRef<string>("us-east-1");

  // SD recording / playback control over the "rec" data channel.
  // The client lives and dies with one peer connection: a reconnect makes a
  // new one, so the ref is re-pointed in createPeerConnection and the old
  // client is disposed (rejecting its in-flight requests).
  const recClientRef = useRef<RecControlClient | null>(null);
  const [recControlReady, setRecControlReady] = useState<boolean>(false);
  const [recordingState, setRecordingState] = useState<CameraRecordingState>(REC_IDLE_RECORDING);
  const [playbackState, setPlaybackState] = useState<CameraPlaybackState>(REC_IDLE_PLAYBACK);
  /** Mirror for callbacks that must not re-subscribe on every progress event. */
  const playbackStateRef = useRef<CameraPlaybackState>(REC_IDLE_PLAYBACK);
  playbackStateRef.current = playbackState;
  /** Flips `buffering` to `playing` once the phone's buffer has played out. */
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Defers `rec.ended` by the buffer so the last frames are not cut off. */
  const endedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** After a pause, walks the clock to where the picture actually stops. */
  const pauseTickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearPlaybackTimers = useCallback(() => {
    if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current);
    if (endedTimerRef.current) clearTimeout(endedTimerRef.current);
    if (pauseTickRef.current) clearInterval(pauseTickRef.current);
    bufferTimerRef.current = null;
    endedTimerRef.current = null;
    pauseTickRef.current = null;
  }, []);

  /**
   * Silences the recording's audio the moment the user pauses (the picture
   * still plays out the buffer, sound must not) and restores the speaker
   * setting when it plays again.
   */
  const setPlaybackAudioHeld = useCallback((held: boolean) => {
    const track = remoteAudioTrackRef.current;
    if (track) track.enabled = !held && !isSpeakerMutedRef.current;
  }, []);

  /**
   * Enters `buffering`: the device is sending from `next.posMs`, but the
   * phone shows it only after `bufferMs`. The clock (and the pause button's
   * meaning) start when the picture does.
   */
  const beginBuffering = useCallback((next: CameraPlaybackState) => {
    if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current);
    if (pauseTickRef.current) clearInterval(pauseTickRef.current);
    pauseTickRef.current = null;
    setPlaybackAudioHeld(false);
    setPlaybackState({ ...next, state: "buffering" });
    logSdVideo(`${next.recId} buffering at ${next.posMs} ms (buffer ${next.bufferMs} ms)`);
    bufferTimerRef.current = setTimeout(() => {
      bufferTimerRef.current = null;
      if (playbackStateRef.current.state === "buffering" && playbackStateRef.current.recId === next.recId) {
        logSdVideo(`${next.recId} buffer filled, playing`);
      }
      setPlaybackState((prev) =>
        prev.state === "buffering" && prev.recId === next.recId ? { ...prev, state: "playing" } : prev
      );
    }, next.bufferMs + REC_BUFFER_MARGIN_MS);
  }, [setPlaybackAudioHeld]);
  /** How the current session reaches the camera (shown on the playback badge). */
  const [sessionPath, setSessionPath] = useState<CameraSessionPath | null>(null);
  /** Last elapsed_ms the device reported and when; the REC badge ticks from it. */
  const recordingAnchorRef = useRef<{ elapsedMs: number; at: number } | null>(null);
  /** Last `rec_id:state` logged from `rec.progress`, so the SD playback log shows changes only. */
  const lastProgressLogRef = useRef<string | null>(null);
  /**
   * One deferred rec action (play / export) taken from the recordings sheet
   * while no stream was up: the stream is started and the action runs as soon
   * as the channel opens. A newer action replaces an older unrun one.
   */
  /** Bumped on every `snap.changed` event so photo lists refetch. */
  const [photosVersion, setPhotosVersion] = useState(0);
  /** Cloud upload in progress on the device (from `cloud.*` events), or null. */
  const [cloudUpload, setCloudUpload] = useState<CloudUploadStatus | null>(null);
  /** Bumped when an upload finishes so recording lists refetch their cloud tags. */
  const [cloudVersion, setCloudVersion] = useState(0);
  /**
   * Gesture detection as the camera reports it over the channel (`det.status`
   * on open, `det.enabled` events); null until known or on firmware without it.
   */
  const [gestureDetect, setGestureDetect] = useState<{
    available: boolean; enabled: boolean; running: boolean; kind: "face" | "gesture";
  } | null>(null);
  /** Live detection boxes from the camera (full-frame normalised) and when they arrived. */
  const [detBoxes, setDetBoxes] = useState<{ boxes: DetBox[]; at: number }>({ boxes: [], at: 0 });
  const detBoxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Latest gesture alert seen on this channel (trigger -> partial -> done), or null. */
  const [gestureAlert, setGestureAlert] = useState<GestureAlertInfo | null>(null);
  /** Serialises poster fetches (see getPoster). */
  const posterQueueRef = useRef<Promise<void>>(Promise.resolve());
  /**
   * Next session is playback-only: the rec channel is labelled `rec-playback`
   * so the device never fans live media out to it (no uplink for video the
   * viewer will not show). Set by withRecChannel, cleared by a live start.
   */
  const playbackOnlyRef = useRef(false);
  /** stopStreaming, reachable from callbacks defined before it. */
  const stopStreamingRef = useRef<(() => void) | null>(null);
  const pendingRecActionRef = useRef<{
    run: (client: RecControlClient) => void;
    reject: (err: RecError) => void;
  } | null>(null);

  // Connect-speed pre-warming (cloud path). At mount we optimistically open the
  // KVS signaling WebSocket and acquire the mic so `play` skips those costs
  // (~2 s combined). Both are best-effort with fallback: if the pre-opened
  // socket is closed/expired or the mic wasn't captured by play time, the
  // normal on-demand path runs instead.
  const prewarmSignalingRef = useRef<KvsSignalingClient | null>(null);
  const prewarmMicRef = useRef<MediaStream | null>(null);
  /** Epoch ms when the current assume-role credentials were fetched (0 = never). */
  const credentialsFetchedAtRef = useRef<number>(0);
  /**
   * Streaming attempt generation. Bumped by every startStreaming/stopStreaming
   * so callbacks and timers of a superseded attempt (a second tap on play, a
   * stop) can recognise they are stale and must not touch shared refs/state.
   * Without this, the first attempt's 15 s local fallback timer used to fire
   * after a second attempt had already connected on the LAN, tear that
   * connection down and push the viewer onto the cloud path.
   */
  const attemptRef = useRef<number>(0);
  /** Auto-reconnect after a mid-stream failure (see WEBRTC_RECONNECT_DELAYS_MS). */
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const reconnectingRef = useRef<boolean>(false);
  const startStreamingRef = useRef<(() => Promise<void>) | null>(null);
  /* The connection-state handler is declared before scheduleReconnect (which
   * needs cleanupResources); it reaches it through this ref. */
  const scheduleReconnectRef = useRef<(delayOverrideMs?: number) => boolean>(() => false);
  /** Last time the latency watchdog forced a reconnect (see attachLatencyWatchdog). */
  const latencyRecoverAtRef = useRef<number>(0);

  /**
   * Returns true when temporary AWS keys from assume_role are present AND
   * still fresh. STS credentials expire (~1 h) but the CDF response carries no
   * expiration field, so freshness is tracked from the fetch timestamp — stale
   * keys otherwise 403 the SigV4-signed KVS WebSocket as a generic
   * "Signaling error".
   */
  const validateCredentials = (creds: ESPCDFAssumeRoleResponse | null): boolean => {
    if (!creds) return false;
    if (Date.now() - credentialsFetchedAtRef.current >= WEBRTC_AWS_CREDS_TTL_MS) {
      return false;
    }
    return Boolean(
      creds.accessKey && creds.secretKey && creds.sessionToken
    );
  };

  /**
   * This function gets the AWS credentials
   * @returns AWS credentials from assume role, or null on failure
   * @throws If the user is not authenticated
   */
  const getCredentials = useCallback(async (): Promise<ESPCDFAssumeRoleResponse | null> => {
    if (!espCDFUser) {
      throw new Error("User not authenticated");
    }
    try {
      const creds = await espCDFUser.assumeRole({
        userRole: "videostream",
        nodeIds: [nodeId],
      });
      credentialsFetchedAtRef.current = Date.now();
      setCredentials(creds);
      return creds;
    } catch (err: any) {
      const errorHeader = t("layout.shared.errorHeader") || "Error";
      const errorMessage = err.message || t("device.camera.errors.failedToGetCredentials") || "Failed to get AWS credentials";
      toast.showError(
        errorHeader,
        errorMessage
      );
      setError(errorMessage);
      if (__DEV__) {
        console.error(errorMessage);
      }
      return null;
    }
  }, [espCDFUser, nodeId, toast, t]);

  /**
   * This function validates the channel name
   * @returns True if the channel name is valid, false otherwise
   */
  const validateChannelName = useCallback((): boolean => {
    if (!channelName) {
      const errorMsg = t("device.camera.errors.channelNameRequired") || "Channel name is required";
      const errorHeader = t("layout.shared.errorHeader") || "Error";

      toast.showError(
        errorHeader,
        errorMsg
      );

      setError(errorMsg);
      return false;
    }
    return true;
  }, [channelName, toast, t]);

  /**
   * Reset state for a new stream
   */
  const resetStreamState = useCallback(() => {
    pendingIceCandidatesRef.current = [];
    remoteDescriptionSetRef.current = false;
    videoStreamSetRef.current = false;
  }, []);

  /**
   * Obtain and validate AWS credentials
   */
  const ensureValidCredentials = useCallback(async (): Promise<AwsCredentials | null> => {
    let creds = credentials;
    if (!creds || !validateCredentials(creds)) {
      creds = await getCredentials();
      if (!creds) {
        return null;
      }
    }

    return {
      accessKeyId: creds.accessKey,
      secretAccessKey: creds.secretKey,
      sessionToken: creds.sessionToken,
    };
  }, [credentials, getCredentials]);

  /**
   * One KVS client per hook instance. The module's channel/ICE cache is scoped
   * to the client, so it must be long-lived for the mount-time pre-fetch to
   * benefit `play` (and for the local path to reuse cached STUN/TURN). The
   * client is rebuilt only when the region changes; refreshed STS credentials
   * are pushed in with `updateCredentials` (which drops cached TURN creds).
   */
  const kvsClientRef = useRef<{ region: string; creds: AwsCredentials; client: KvsClient } | null>(null);

  /**
   * Returns the shared, credentials-bound KVS client for the current region.
   * @param awsCredentials - Temporary AWS credentials from assume-role.
   * @returns A {@link KvsClient} instance for signaling helpers.
   */
  const getKvsClient = useCallback((awsCredentials: AwsCredentials): KvsClient => {
    const region = awsRegionRef.current;
    const existing = kvsClientRef.current;
    if (!existing || existing.region !== region) {
      const client = createKvsClient({ region, credentials: awsCredentials });
      kvsClientRef.current = { region, creds: awsCredentials, client };
      return client;
    }
    if (
      existing.creds.accessKeyId !== awsCredentials.accessKeyId ||
      existing.creds.sessionToken !== awsCredentials.sessionToken
    ) {
      existing.client.updateCredentials(awsCredentials);
      existing.creds = awsCredentials;
    }
    return existing.client;
  }, []);

  /**
   * Discovers the KVS signaling channel (ARN + endpoints) via `@modules/kvs`.
   * Results are cached inside the module with in-flight deduplication.
   * @param name - The name of the channel to discover.
   * @param awsCredentials - The AWS credentials to use for the discovery.
   * @returns Channel ARN and signaling endpoints.
   */
  const discoverKVSChannel = useCallback(async (
    name: string,
    awsCredentials: AwsCredentials
  ): Promise<{ channelARN: string; wssEndpoint: string; httpsEndpoint: string }> => {
    const info = await getKvsClient(awsCredentials).signaling.discoverChannel(name);
    channelARNRef.current = info.channelARN;
    return info;
  }, [getKvsClient]);

  /**
   * Fetches ICE servers for WebRTC via `@modules/kvs` (cached).
   * @param name - Channel name used as the cache key.
   * @param channelARN - Signaling channel ARN.
   * @param httpsEndpoint - HTTPS signaling endpoint from discovery.
   * @param awsCredentials - Temporary AWS credentials.
   * @returns ICE server list for RTCPeerConnection.
   */
  const getIceServerConfiguration = useCallback(async (
    name: string,
    channelARN: string,
    httpsEndpoint: string,
    awsCredentials: AwsCredentials
  ): Promise<IceServer[]> => {
    return getKvsClient(awsCredentials).signaling.getIceServers(
      name,
      channelARN,
      httpsEndpoint,
    );
  }, [getKvsClient]);

  /**
   * Generate UUID v4
   * Responsibility: Generate unique client ID
   */
  const generateUUID = useCallback((): string => {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }, []);

  /**
   * Create signaling client only (without a peer connection).
   * Called before ICE server fetch so the WebSocket handshake can overlap
   * with the GetIceServerConfig round-trip.
   * @param channelARN - Signaling channel ARN.
   * @param wssEndpoint - WSS resource endpoint.
   * @param awsCredentials - Temporary AWS credentials.
   * @returns Viewer {@link KvsSignalingClient}.
   */
  const createSignalingClient = useCallback((
    channelARN: string,
    wssEndpoint: string,
    awsCredentials: AwsCredentials
  ): KvsSignalingClient => {
    const signalingClient = getKvsClient(awsCredentials).signaling.createViewerClient({
      channelARN,
      channelEndpoint: wssEndpoint,
      clientId: generateUUID(),
    });
    signalingClientRef.current = signalingClient;
    return signalingClient;
  }, [generateUUID, getKvsClient]);

  /** Applies a recorder snapshot from the device and re-anchors the local elapsed tick. */
  const applyRecordingInfo = useCallback((recording: boolean, recId: string | null, elapsedMs: number) => {
    recordingAnchorRef.current = recording ? { elapsedMs, at: Date.now() } : null;
    setRecordingState({ recording, recId: recording ? recId : null, elapsedMs: recording ? elapsedMs : 0 });
  }, []);

  /** Routes unsolicited device events into recording / playback state. */
  const handleRecEvent = useCallback((evt: RecEvent) => {
    if (__DEV__) console.log("[RecControl] event:", JSON.stringify(evt));
    switch (evt.evt) {
      case REC_EVENT.PROGRESS: {
        // One line per device state change, not per tick.
        const key = `${evt.rec_id}:${evt.state}`;
        if (lastProgressLogRef.current !== key) {
          lastProgressLogRef.current = key;
          logSdVideo(`${evt.rec_id} device ${evt.state} at ${evt.pos_ms}/${evt.dur_ms} ms`);
        }
        setPlaybackState((prev) => {
          // The device reports the frame it just sent; the phone shows it
          // bufferMs later. Hold the clock while the buffer fills, and while
          // paused (the pause tick walks it to where the picture stops).
          if (prev.state === "buffering" || (prev.state === "paused" && evt.state === "paused")) {
            return prev.recId === evt.rec_id ? { ...prev, durMs: evt.dur_ms } : prev;
          }
          return {
            state: evt.state,
            recId: evt.rec_id,
            posMs: Math.max(0, evt.pos_ms - prev.bufferMs),
            durMs: evt.dur_ms,
            bufferMs: prev.bufferMs,
          };
        });
        break;
      }
      case REC_EVENT.ENDED: {
        // The device has sent its last frame; the phone shows it bufferMs later.
        lastProgressLogRef.current = null;
        logSdVideo(`${playbackStateRef.current.recId ?? "?"} device sent its last frame` +
          (playbackOnlyRef.current ? "; closing the playback-only session" : "; back to live"));
        const finish = () => {
          endedTimerRef.current = null;
          setPlaybackState(REC_IDLE_PLAYBACK);
          if (playbackOnlyRef.current) {
            // A playback-only session has nothing left to show (the device
            // sends it no live media): close it and return to the play button.
            playbackOnlyRef.current = false;
            stopStreamingRef.current?.();
          }
          // Otherwise the device returns this session to live on its own.
        };
        const delay = playbackStateRef.current.bufferMs;
        if (endedTimerRef.current) clearTimeout(endedTimerRef.current);
        if (delay > 0) endedTimerRef.current = setTimeout(finish, delay + REC_BUFFER_MARGIN_MS);
        else finish();
        break;
      }
      case REC_EVENT.RECORDING:
        applyRecordingInfo(evt.recording, evt.rec_id, evt.elapsed_ms);
        break;
      case REC_EVENT.SNAP_CHANGED:
        setPhotosVersion((v) => v + 1);
        break;
      case REC_EVENT.CLOUD_PROGRESS:
        setCloudUpload({ ...evt, busy: true });
        break;
      case REC_EVENT.CLOUD_DONE:
      case REC_EVENT.CLOUD_ERROR: {
        setCloudUpload(null);
        setCloudVersion((v) => v + 1);
        const failed = evt.evt === REC_EVENT.CLOUD_ERROR;
        if (failed) {
          toast.showError(
            t("layout.shared.errorHeader") || "Error",
            t("device.camera.cloud.failed")
          );
        } else {
          toast.showSuccess(t("device.camera.cloud.uploaded"));
        }
        break;
      }
      case REC_EVENT.DET_TRIGGER:
        setGestureAlert(gestureAlertFromDevice(evt, "analyzing", ""));
        setPhotosVersion((v) => v + 1);   // the trigger picture is saved as a photo
        break;
      case REC_EVENT.DET_PARTIAL:
        setGestureAlert((prev) =>
          prev && prev.alertId !== evt.alert_id ? prev : gestureAlertFromDevice(evt, "analyzing", evt.text)
        );
        break;
      case REC_EVENT.DET_ALERT:
        setGestureAlert(gestureAlertFromDevice(evt, evt.ok ? "done" : "failed", evt.text));
        break;
      case REC_EVENT.DET_ENABLED:
        setGestureDetect((prev) => ({
          available: true, enabled: evt.enabled, running: prev?.running ?? false, kind: prev?.kind ?? "gesture",
        }));
        break;
      case REC_EVENT.DET_BOXES: {
        const boxes = Array.isArray(evt.boxes) ? evt.boxes : [];
        setDetBoxes({ boxes, at: Date.now() });
        // The camera sends an empty frame when the target leaves; if that
        // message is lost, the overlay still clears on its own.
        if (detBoxTimerRef.current) clearTimeout(detBoxTimerRef.current);
        detBoxTimerRef.current = boxes.length > 0
          ? setTimeout(() => setDetBoxes({ boxes: [], at: Date.now() }), DET_BOX_STALE_MS)
          : null;
        break;
      }
      default:
        if (__DEV__) console.log("[RecControl] unknown event:", evt);
    }
  }, [applyRecordingInfo, toast, t]);

  /**
   * Seeds recording/playback state from `rec.status` when the channel opens,
   * so a viewer joining mid-recording sees the REC badge straight away.
   */
  const refreshRecStatus = useCallback(async (client: RecControlClient) => {
    try {
      const status = await client.request<RecStatus>(REC_CMD.STATUS);
      if (recClientRef.current !== client) return; // superseded while waiting
      applyRecordingInfo(status.recording, status.rec_id, status.elapsed_ms);
      const pb = status.playback;
      setPlaybackState(
        pb && pb.state !== "idle"
          ? { state: pb.state, recId: pb.rec_id, posMs: pb.pos_ms, durMs: pb.dur_ms, bufferMs: 0 }
          : REC_IDLE_PLAYBACK
      );
    } catch (err) {
      if (__DEV__) console.log("[RecControl] rec.status failed:", err);
    }
    // Gesture detection is a separate, optional feature: older firmware
    // answers `bad_args`, which simply leaves it unavailable.
    try {
      const det = await client.request<DetStatus>(DET_CMD.STATUS);
      if (recClientRef.current !== client) return;
      setGestureDetect({
        available: det.available, enabled: det.enabled, running: det.running, kind: det.kind ?? "gesture",
      });
      if (det.last) {
        setGestureAlert((prev) => (prev && prev.alertId === det.last!.alert_id ? prev : gestureAlertFromItem(det.last!)));
      }
    } catch (err) {
      if (__DEV__) console.log("[RecControl] det.status failed:", err);
      if (recClientRef.current === client) setGestureDetect(null);
    }
  }, [applyRecordingInfo]);

  /**
   * Drops the current rec client. Playback is per session, so it is over the
   * moment the connection goes; the recorder state is unknown until the next
   * channel open re-seeds it, so it is reset rather than left stale.
   */
  const disposeRecClient = useCallback(() => {
    if (recClientRef.current) {
      recClientRef.current.dispose();
      recClientRef.current = null;
    }
    recordingAnchorRef.current = null;
    // A queued action survives the reconnect that replaces the client; it is
    // only dropped on an explicit stop (see stopStreaming).
    setRecControlReady(false);
    clearPlaybackTimers();
    setPlaybackState(REC_IDLE_PLAYBACK);
    setRecordingState(REC_IDLE_RECORDING);
    setGestureDetect((prev) => (prev ? { ...prev, running: false } : prev));
    setDetBoxes({ boxes: [], at: 0 });
  }, [clearPlaybackTimers]);

  /**
   * Creates the "rec" data channel on a freshly built peer connection. Runs
   * inside createPeerConnection so both the local and the cloud path get the
   * channel BEFORE createOffer (the device only sees it if it is in the SDP).
   */
  const attachRecChannel = useCallback((peerConnection: ExtendedRTCPeerConnection) => {
    disposeRecClient();
    const client = createRecControlClient(
      peerConnection,
      playbackOnlyRef.current ? REC_PLAYBACK_CHANNEL_LABEL : undefined
    );
    if (!client) return;
    recClientRef.current = client;
    client.onEvent(handleRecEvent);
    client.onOpenChange((open) => {
      if (recClientRef.current !== client) return; // a newer connection owns the state
      setRecControlReady(open);
      if (open) {
        void refreshRecStatus(client);
        const pending = pendingRecActionRef.current;
        pendingRecActionRef.current = null;
        pending?.run(client);
      } else {
        const playing = playbackStateRef.current;
        if (playing.state !== "idle") {
          logSdVideo(`${playing.recId} channel closed while ${playing.state} at ${playing.posMs} ms`);
        }
        lastProgressLogRef.current = null;
        recordingAnchorRef.current = null;
        clearPlaybackTimers();
        setPlaybackState(REC_IDLE_PLAYBACK);
        setRecordingState(REC_IDLE_RECORDING);
      }
    });
  }, [disposeRecClient, handleRecEvent, refreshRecStatus, clearPlaybackTimers]);

  /**
   * Create peer connection with resolved ICE servers.
   * Called after both the signaling WebSocket is open and ICE servers are ready.
   */
  const createPeerConnection = useCallback((
    iceServers: IceServer[]
  ): ExtendedRTCPeerConnection => {
    const peerConnection = new RTCPeerConnection({ iceServers }) as ExtendedRTCPeerConnection;
    peerConnectionRef.current = peerConnection;
    attachRecChannel(peerConnection);
    return peerConnection;
  }, [attachRecChannel]);

  /**
   * Configures the peer connection media for two-way video + two-way audio:
   * a sendrecv video transceiver (device video in; the phone camera can be
   * attached later without renegotiation), plus a sendrecv audio path carrying
   * the local mic (started muted). If the mic is unavailable/denied, falls back
   * to a recvonly audio transceiver so incoming device audio is still received.
   * @param peerConnection - The RTCPeerConnection instance to configure
   */
  const configurePeerConnectionMedia = useCallback(async (
    peerConnection: ExtendedRTCPeerConnection
  ) => {
    videoTransceiverRef.current = peerConnection.addTransceiver(WEBRTC_MEDIA_KIND_VIDEO, {
      direction: WEBRTC_TRANSCEIVER_DIRECTION_SENDRECV,
    });

    try {
      // Reuse the pre-warmed mic when available (skips getUserMedia latency on
      // the play path); otherwise acquire it now.
      let micStream = prewarmMicRef.current;
      if (micStream && micStream.getAudioTracks()[0]?.readyState === "live") {
        prewarmMicRef.current = null; // hand off ownership to this session
      } else {
        if (micStream) {
          micStream.getTracks().forEach((t) => t.stop()); // stale — discard
          prewarmMicRef.current = null;
        }
        if (!(await ensureMicrophonePermission())) {
          throw new Error("Microphone permission not granted");
        }
        micStream = (await mediaDevices.getUserMedia({
          audio: true,
        })) as MediaStream;
      }
      const micTrack = micStream.getAudioTracks()[0];
      if (!micTrack) throw new Error("No microphone track");
      // Start muted — the user unmutes via the mic toggle.
      micTrack.enabled = false;
      localAudioStreamRef.current = micStream;
      localAudioTrackRef.current = micTrack;
      peerConnection.addTrack(micTrack, micStream);
      setIsMicEnabled(false);
    } catch (err) {
      if (__DEV__) {
        console.log("Mic unavailable; receiving audio only:", err);
      }
      // Still negotiate to RECEIVE remote audio even without a local mic.
      peerConnection.addTransceiver(WEBRTC_MEDIA_KIND_AUDIO, {
        direction: WEBRTC_TRANSCEIVER_DIRECTION_RECVONLY,
      });
    }
  }, []);

  /**
   * Setup signaling client event handlers
   * Responsibility: Handle signaling protocol events (SDP_ANSWER, ICE_CANDIDATE, CLOSE, ERROR).
   * NOTE: The OPEN handler is intentionally omitted – offer creation is done
   * explicitly in startStreaming after the parallel ICE + connect phase.
   */
  const setupSignalingClientHandlers = useCallback((
    signalingClient: SignalingTransport,
    peerConnection: ExtendedRTCPeerConnection
  ) => {
    signalingClient.on(WEBRTC_SIGNALING_EVENTS.SDP_ANSWER, async (answer: RTCSessionDescription) => {
      try {
        {
          /* What the camera agreed to on the video m-line: the playout-delay extension
           * (its jitter-buffer cap) only works when this carries it with the offer's id. */
          const vs = (answer.sdp ?? "").split(/^m=/m).find((x) => x.startsWith("video")) ?? "";
          console.log("[WebRTC] answer video extmap:", vs.match(/^a=extmap:\d+ \S+/gm), "msid:", vs.match(/^a=msid:.*/gm));
          const os = (peerConnection.localDescription?.sdp ?? "").split(/^m=/m).find((x) => x.startsWith("video")) ?? "";
          console.log("[WebRTC] offer video extmap:", os.match(/^a=extmap:\d+ \S+/gm));
        }
        const timeoutPromise = new Promise((_, reject) => {
          setTimeout(() => reject(new Error("setRemoteDescription timeout after 10 seconds")), 10000);
        });

        await Promise.race([
          peerConnection.setRemoteDescription(desyncAudio(answer)),
          timeoutPromise,
        ]);

        remoteDescriptionSetRef.current = true;
        if (answerTimerRef.current) {
          clearTimeout(answerTimerRef.current);
          answerTimerRef.current = null;
        }

        // Flush ICE candidates that arrived before the SDP answer
        const pendingCandidates = pendingIceCandidatesRef.current;
        if (pendingCandidates.length > 0) {
          for (let i = 0; i < pendingCandidates.length; i++) {
            try {
              await peerConnection.addIceCandidate(pendingCandidates[i]);
            } catch {
              // ICE candidate errors are often non-fatal
            }
          }
          pendingIceCandidatesRef.current = [];
        }
      } catch (err: any) {
        setError(err?.message || "Failed to set remote description");
        setIsLoading(false);
      }
    });

    signalingClient.on(WEBRTC_SIGNALING_EVENTS.ICE_CANDIDATE, async (candidate: RTCIceCandidate) => {
      if (!remoteDescriptionSetRef.current) {
        pendingIceCandidatesRef.current.push(candidate);
        return;
      }
      try {
        await peerConnection.addIceCandidate(candidate);
      } catch {
        // ICE candidate errors are often non-fatal
      }
    });

    signalingClient.on(WEBRTC_SIGNALING_EVENTS.CLOSE, () => {
      setIsStreaming(false);
    });

    signalingClient.on(WEBRTC_SIGNALING_EVENTS.ERROR, (err: Error) => {
      const errorMessage = err.message || t("device.camera.errors.signalingError") || "Signaling error occurred";
      setError(errorMessage);
      setIsStreaming(false);
      setIsLoading(false);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        errorMessage
      );
    });
  }, [toast, t]);

  /**
   * Create ICE candidate handler
   * Responsibility: Create handler function for ICE candidate events
   * @param signalingClient - The signaling client to send candidates through
   * @returns Handler function for onicecandidate event
   */
  const createIceCandidateHandler = useCallback((
    signalingClient: SignalingTransport
  ): ((event: { candidate: RTCIceCandidate | null }) => void) => {
    return ({ candidate }: { candidate: RTCIceCandidate | null }) => {
      if (candidate && candidate.candidate) {
        signalingClient.sendIceCandidate(candidate);
      }
    };
  }, []);

  /**
   * Create connection state change handler
   * Responsibility: Create handler function for connection state changes
   * @param peerConnection - The RTCPeerConnection instance to track state
   * @returns Handler function for onconnectionstatechange event
   */
  const createConnectionStateChangeHandler = useCallback((
    peerConnection: ExtendedRTCPeerConnection
  ): (() => void) => {
    let previousState = peerConnection.connectionState;

    return () => {
      const state = peerConnection.connectionState;

      if (state !== previousState) {
        previousState = state;

        if (state === WEBRTC_CONNECTION_STATE.CONNECTED) {
          reconnectAttemptRef.current = 0;
          reconnectingRef.current = false;
          setIsStreaming(true);
          setIsLoading(false);
          startWebRtcLoudspeakerRouting();
        } else if (state === WEBRTC_CONNECTION_STATE.CONNECTING) {
          // ICE is still negotiating — show loading ONLY until media actually
          // arrives. Over cloud/TURN the RTCPeerConnection frequently stays in
          // "connecting"/"checking" while it relays media, and connectionState
          // may never report "connected"; the authoritative "live" signal is
          // the video track arriving (ontrack), which clears isLoading. Guard
          // on videoStreamSetRef so a late/flapping "connecting" doesn't put
          // the spinner back over already-playing video.
          if (!videoStreamSetRef.current) {
            setIsLoading(true);
          }
        } else if (state === WEBRTC_CONNECTION_STATE.DISCONNECTED || state === WEBRTC_CONNECTION_STATE.CLOSED) {
          setIsStreaming(false);
        } else if (state === WEBRTC_CONNECTION_STATE.FAILED) {
          // A stream that was live and lost its peer (camera roamed to another
          // access point, rebooted, Wi-Fi blip) comes back on its own; follow
          // it instead of leaving the user on an error.
          if ((videoStreamSetRef.current || reconnectingRef.current) && scheduleReconnectRef.current()) {
            return;
          }
          const errorHeader = t(WEBRTC_TRANSLATION_KEYS.ERROR_HEADER) || WEBRTC_DEFAULT_MESSAGES.ERROR;
          const errorMsg = t(WEBRTC_TRANSLATION_KEYS.CONNECTION_FAILED) || WEBRTC_DEFAULT_MESSAGES.CONNECTION_FAILED;

          setError(errorMsg);
          setIsLoading(false);
          setIsStreaming(false);
          toast.showError(errorHeader, errorMsg);
        }
      }
    };
  }, [toast, t]);

  /**
   * Create track handler for remote media.
   * Sets the remote MediaStream once video arrives; keeps audio tracks on the
   * same stream so upcoming audio playback does not need a second attach path.
   * @returns Handler function for ontrack event
   */
  const createTrackHandler = useCallback((): ((event: { streams: MediaStream[]; track: any; transceiver: any; receiver: any }) => void) => {
    return (event: { streams: MediaStream[]; track: any; transceiver: any; receiver: any }) => {
      // Incoming audio: keep a ref so it can be muted, and apply current state.
      if (event.track && event.track.kind === WEBRTC_MEDIA_KIND_AUDIO) {
        remoteAudioTrackRef.current = event.track;
        event.track.enabled = !isSpeakerMutedRef.current;
        startWebRtcLoudspeakerRouting();
        return;
      }

      if (videoStreamSetRef.current) return;
      if (!event.track || event.track.kind !== WEBRTC_MEDIA_KIND_VIDEO) return;

      if (event.streams && event.streams.length > 0) {
        const stream = event.streams[0] as MediaStream;
        if (stream.getVideoTracks().length > 0) {
          videoStreamSetRef.current = true;
          videoStreamRef.current = stream;
          setVideoStream(stream);
          setIsStreaming(true);
          setIsLoading(false);
        }
      }
    };
  }, []);

  /**
   * Setup peer connection event handlers
   * Responsibility: Attach all peer connection event handlers inline
   * @param peerConnection - The RTCPeerConnection instance
   * @param signalingClient - The signaling client instance
   */
  const setupPeerConnectionHandlers = useCallback((
    peerConnection: ExtendedRTCPeerConnection,
    signalingClient: SignalingTransport
  ) => {
    peerConnection.onicecandidate = createIceCandidateHandler(signalingClient);
    peerConnection.onconnectionstatechange = createConnectionStateChangeHandler(peerConnection);
    peerConnection.ontrack = createTrackHandler();
  }, [createIceCandidateHandler, createConnectionStateChangeHandler, createTrackHandler]);

  /**
   * Reusable cleanup function for WebRTC resources
   * @param updateState - Whether to update React state (set to false for unmount cleanup)
   */
  const cleanupResources = useCallback((updateState: boolean = true) => {
    try {
      stopWebRtcAudioRouting();
      if (answerTimerRef.current) {
        clearTimeout(answerTimerRef.current);
        answerTimerRef.current = null;
      }

      if (updateState) {
        setIsStreaming(false);
        setVideoStream(null);
        setError(null);
      }

      // Reject in-flight rec requests before the transport underneath them goes.
      disposeRecClient();

      if (peerConnectionRef.current) {
        (peerConnectionRef.current as any).__stopRxLog?.();
        (peerConnectionRef.current as any).__stopLatencyWatch?.();
        peerConnectionRef.current.onicecandidate = null;
        peerConnectionRef.current.onconnectionstatechange = null;
        peerConnectionRef.current.ontrack = null;
        peerConnectionRef.current.oniceconnectionstatechange = null;
        peerConnectionRef.current.onicegatheringstatechange = null;
        peerConnectionRef.current.onicecandidateerror = null;
        peerConnectionRef.current.close();
        peerConnectionRef.current = null;
      }

      // Release any Wi-Fi network binding taken for the local path.
      unbindProcessFromNetwork();

      if (signalingClientRef.current) {
        signalingClientRef.current.close();
        signalingClientRef.current = null;
      }

      if (videoStreamRef.current) {
        videoStreamRef.current.getTracks().forEach((track) => track.stop());
        videoStreamRef.current = null;
      }

      // Release any pre-warm resources that were never handed off to a session.
      if (prewarmSignalingRef.current) {
        try { prewarmSignalingRef.current.close(); } catch { /* noop */ }
        prewarmSignalingRef.current = null;
      }
      if (prewarmMicRef.current) {
        prewarmMicRef.current.getTracks().forEach((t) => t.stop());
        prewarmMicRef.current = null;
      }

      // Release the phone camera and reset its toggle state.
      if (localVideoStreamRef.current) {
        localVideoStreamRef.current.getTracks().forEach((track) => track.stop());
        localVideoStreamRef.current = null;
      }
      videoTransceiverRef.current = null;
      cameraBusyRef.current = false;
      if (updateState) {
        setIsCameraEnabled(false);
        setLocalVideoStream(null);
      }

      // Release the local mic and reset audio toggle state.
      if (localAudioStreamRef.current) {
        localAudioStreamRef.current.getTracks().forEach((track) => track.stop());
        localAudioStreamRef.current = null;
      }
      localAudioTrackRef.current = null;
      remoteAudioTrackRef.current = null;
      isSpeakerMutedRef.current = false;
      if (updateState) {
        setIsMicEnabled(false);
        setIsSpeakerMuted(false);
      }

      channelARNRef.current = null;
      pendingIceCandidatesRef.current = [];
      remoteDescriptionSetRef.current = false;
      videoStreamSetRef.current = false;
    } catch (err) {
      if (__DEV__) {
        console.error("Error during cleanup:", err);
      }
    }
  }, [disposeRecClient]);

  /** Drop a pending auto-reconnect (user stop, unmount, or success). */
  const cancelReconnect = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectingRef.current = false;
    reconnectAttemptRef.current = 0;
  }, []);

  /**
   * Schedule the next auto-reconnect attempt after a mid-stream failure.
   * Keeps the spinner up (no error toast) while the camera comes back.
   * @returns false when the schedule is exhausted; the caller then reports the error.
   */
  const scheduleReconnect = useCallback((delayOverrideMs?: number): boolean => {
    // A dropped playback-only session is not worth reviving on its own.
    if (playbackOnlyRef.current) {
      reconnectingRef.current = false;
      reconnectAttemptRef.current = 0;
      return false;
    }
    const n = reconnectAttemptRef.current;
    if (n >= WEBRTC_RECONNECT_DELAYS_MS.length) {
      reconnectingRef.current = false;
      reconnectAttemptRef.current = 0;
      return false;
    }
    const delay = delayOverrideMs ?? WEBRTC_RECONNECT_DELAYS_MS[n];
    reconnectAttemptRef.current = n + 1;
    reconnectingRef.current = true;
    if (__DEV__) console.log(`[WebRTC] stream lost, reconnect attempt ${n + 1}/${WEBRTC_RECONNECT_DELAYS_MS.length} in ${delay} ms`);
    // Tear the dead peer down now; keep pre-warmed signaling resources.
    cleanupResources(false);
    setIsStreaming(false);
    setIsLoading(true);
    setError(null);
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      if (!reconnectingRef.current) return;
      startStreamingRef.current?.().catch(() => { /* reported through handleStreamingError */ });
    }, delay);
    return true;
  }, [cleanupResources]);
  scheduleReconnectRef.current = scheduleReconnect;

  /**
   * Latency watchdog action: the receiver has ratcheted and will not come back on its
   * own, so replace it. A fast reconnect costs the viewer a one to two second spinner
   * on the LAN; the alternative is a permanent half-second to second and a half of lag.
   */
  const recoverFromLatencyRatchet = useCallback((reason: string) => {
    const now = Date.now();
    if (now - latencyRecoverAtRef.current < LATENCY_RECOVER_MIN_GAP_MS) return;
    if (!videoStreamSetRef.current || reconnectingRef.current) return;
    latencyRecoverAtRef.current = now;
    if (__DEV__) console.log(`[WebRTC] receiver latency ratcheted (${reason}); reconnecting for a fresh receiver`);
    reconnectAttemptRef.current = 0;
    scheduleReconnect(0);
  }, [scheduleReconnect]);
  const recoverFromLatencyRatchetRef = useRef(recoverFromLatencyRatchet);
  recoverFromLatencyRatchetRef.current = recoverFromLatencyRatchet;

  /**
   * Handle streaming errors
   * Responsibility: Handle errors and cleanup
   */
  const handleStreamingError = useCallback((err: any) => {
    if (reconnectingRef.current && scheduleReconnect()) {
      if (__DEV__) console.log("[WebRTC] reconnect attempt failed, will retry:", err?.message);
      return;
    }
    const errorMessage = err?.message || t("device.camera.errors.failedToStartStreaming") || "Failed to start streaming";
    setError(errorMessage);
    setIsStreaming(false);
    setIsLoading(false);
    setSessionPath(null);
    pendingRecActionRef.current?.reject(new RecError(REC_ERROR_CODE.NOT_READY, errorMessage));
    pendingRecActionRef.current = null;
    toast.showError(
      t("layout.shared.errorHeader") || "Error",
      errorMessage
    );
    if (__DEV__) {
      console.error(err);
    }
    cleanupResources(true);
  }, [toast, t, cleanupResources, scheduleReconnect]);

  /**
   * Attempts to establish the stream over the device's local-control (LAN)
   * signaling path. Resolves true only once the peer connection actually
   * reaches ICE `connected` — an SDP answer alone proves nothing about media
   * reachability (client-isolated APs, subnet splits, wrong interface), and
   * declaring success early used to strand the UI in `connecting` with no
   * cloud fallback. Resolves false on error, ICE failure, or timeout so the
   * caller can fall back to cloud KVS. Host candidates still win on a flat
   * LAN; a STUN server (cached KVS ICE config when pre-warmed, regional KVS
   * STUN otherwise) provides a server-reflexive fallback pair.
   * @param cfg - Local transport parameters (baseUrl, securityType, pop).
   * @param attempt - Generation of the calling startStreaming (see attemptRef).
   * @returns Whether the local path produced a connected peer connection.
   */
  const runLocalStreaming = useCallback((cfg: LocalTransportConfig, attempt: number): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const isCurrent = () => attempt === attemptRef.current;
      // Objects owned by THIS attempt, so a stale finish can release them
      // without touching the shared refs a newer attempt may already own.
      let activePc: ExtendedRTCPeerConnection | null = null;
      let activeClient: LocalSignalingClient | null = null;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (!isCurrent()) {
          // Superseded (stop, or a newer play): drop our own objects quietly.
          try { activeClient?.close(); } catch { /* noop */ }
          try { (activePc as any)?.__stopRxLog?.(); (activePc as any)?.__stopLatencyWatch?.(); activePc?.close(); } catch { /* noop */ }
          resolve(false);
          return;
        }
        // Self-heal a stale/unreachable local address: if local failed and we
        // never received an SDP answer, the device wasn't reachable at this
        // base URL (e.g. cached from a previous network). Evict it so the next
        // attempt doesn't re-dial the dead IP; mDNS re-adds the correct one.
        if (!ok && !remoteDescriptionSetRef.current) {
          evictStaleLocalTransport(cfg.baseUrl);
        }
        resolve(ok);
      };

      try {
        // STUN on the local path too: reuse the pre-warmed KVS ICE config
        // (STUN + TURN) when cached, else the regional KVS STUN endpoint.
        const cachedIce =
          channelName && kvsClientRef.current
            ? kvsClientRef.current.client.signaling.getCachedIceServers(channelName)
            : null;
        const localIceServers: IceServer[] = cachedIce ?? [
          { urls: [`stun:stun.kinesisvideo.${awsRegionRef.current}.amazonaws.com:443`] },
        ];
        const peerConnection = createPeerConnection(localIceServers);
        activePc = peerConnection;
        attachIceDiagnostics(peerConnection, "local");
        attachLatencyWatchdog(peerConnection, () => playbackStateRef.current.state === "idle",
          (reason) => recoverFromLatencyRatchetRef.current(reason));
        const client = new LocalSignalingClient({
          nodeId,
          baseUrl: cfg.baseUrl,
          securityType: cfg.securityType,
          pop: cfg.pop,
          protocol: cfg.protocol,
        });
        signalingClientRef.current = client;
        activeClient = client;

        client.on(WEBRTC_SIGNALING_EVENTS.SDP_ANSWER, async (answer: RTCSessionDescription) => {
          try {
            await peerConnection.setRemoteDescription(desyncAudio(answer));
            remoteDescriptionSetRef.current = true;
            const pending = pendingIceCandidatesRef.current;
            for (let i = 0; i < pending.length; i++) {
              try {
                await peerConnection.addIceCandidate(pending[i]);
              } catch {
                // ICE candidate errors are often non-fatal
              }
            }
            pendingIceCandidatesRef.current = [];
            // Deliberately NOT finish(true) here — the answer only means the
            // device replied. Success is declared when ICE reaches `connected`
            // (see onconnectionstatechange below); until then the fallback
            // timeout keeps running.
          } catch {
            finish(false);
          }
        });

        client.on(WEBRTC_SIGNALING_EVENTS.ICE_CANDIDATE, async (candidate: RTCIceCandidate) => {
          if (!remoteDescriptionSetRef.current) {
            pendingIceCandidatesRef.current.push(candidate);
            return;
          }
          try {
            await peerConnection.addIceCandidate(candidate);
          } catch {
            // ICE candidate errors are often non-fatal
          }
        });

        // Any signaling error → give up on local; the caller falls back to KVS.
        client.on(WEBRTC_SIGNALING_EVENTS.ERROR, () => finish(false));

        // Host candidates gathered in the first ~150 ms ride inside the offer
        // (one secure round trip) instead of trailing it as separate sends,
        // each a ~170 ms round trip queued behind the offer exchange. The
        // camera then starts its connectivity checks the moment it has the
        // offer, and the host pair is the first one it sees.
        const iceCandidateHandler = createIceCandidateHandler(client);
        const earlyCandidates: RTCIceCandidate[] = [];
        let offerSent = false;
        let wakeEarly: (() => void) | null = null;
        peerConnection.onicecandidate = (event) => {
          if (!isCurrent()) return;
          if (!offerSent && event.candidate && LocalSignalingClient.isCandidateUseful(event.candidate)) {
            earlyCandidates.push(event.candidate);
            wakeEarly?.();
            return;
          }
          iceCandidateHandler(event);
        };
        const baseConnectionStateHandler = createConnectionStateChangeHandler(peerConnection);
        peerConnection.onconnectionstatechange = () => {
          // A superseded attempt's peer connection must not drive UI state.
          if (!isCurrent()) return;
          const state = peerConnection.connectionState;
          if (!settled) {
            if (state === WEBRTC_CONNECTION_STATE.CONNECTED) {
              // Media path is up — signaling is complete, so stop polling the
              // device's httpd (every poll is a secure round trip competing
              // with the encoder), then declare local success.
              client.stopPolling();
              finish(true);
              baseConnectionStateHandler();
            } else if (
              state === WEBRTC_CONNECTION_STATE.FAILED ||
              state === WEBRTC_CONNECTION_STATE.CLOSED
            ) {
              // Local ICE failed — resolve false WITHOUT the base handler so
              // no error toast fires; the caller falls back to cloud KVS.
              finish(false);
            }
            // "connecting"/"disconnected" before settling: keep waiting; the
            // fallback timeout is the backstop.
          } else {
            baseConnectionStateHandler();
          }
        };
        const trackHandler = createTrackHandler();
        peerConnection.ontrack = (event) => {
          if (isCurrent()) trackHandler(event);
        };

        timeoutId = setTimeout(() => finish(false), WEBRTC_LOCAL_FALLBACK_TIMEOUT_MS);

        (async () => {
          await client.open();
          await configurePeerConnectionMedia(peerConnection);
          const offer = baselineOffer(
            await peerConnection.createOffer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: true,
            })
          );
          await peerConnection.setLocalDescription(offer);
          if (earlyCandidates.length === 0) {
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, WEBRTC_LOCAL_EMBED_CANDIDATES_WAIT_MS);
              wakeEarly = () => {
                clearTimeout(t);
                resolve();
              };
            });
            wakeEarly = null;
          }
          offerSent = true;
          const sdp = embedCandidates(offer.sdp, earlyCandidates);
          if (__DEV__) console.log(`[WebRTC:local] offer carries ${earlyCandidates.length} host candidate(s)`);
          client.sendSdpOffer(new RTCSessionDescription({ type: offer.type, sdp }));
        })().catch(() => finish(false));
      } catch {
        finish(false);
      }
    });
  }, [
    nodeId,
    channelName,
    createPeerConnection,
    createIceCandidateHandler,
    createConnectionStateChangeHandler,
    createTrackHandler,
    configurePeerConnectionMedia,
    evictStaleLocalTransport,
  ]);

  /**
   * Start video streaming
   * Flow:
   * 1. Region + credentials resolved in parallel.
   * 2. Channel info fetched (from cache or API).
   * 3. Signaling WebSocket opened AND ICE credentials fetched in parallel.
   * 4. Peer connection created with ICE servers (already available by step 3).
   * 5. SDP offer created and sent immediately
   */
  // Pay the local-control Security2 handshake (~0.6 s) while the screen is
  // open, not after the play tap: the play attempt reuses the native session.
  useEffect(() => {
    if (!localTransport) return;
    LocalSignalingClient.prewarm({ nodeId, ...localTransport });
  }, [nodeId, localTransport]);

  const startStreaming = useCallback(async () => {
    const attempt = ++attemptRef.current;
    try {
      // A play while a previous attempt is still in flight: tear that attempt
      // down first so its peer connection / signaling client cannot outlive it.
      // (Pre-warm resources live in their own refs and are left alone.)
      if (peerConnectionRef.current || signalingClientRef.current) {
        cleanupResources(false);
      }
      setIsLoading(true);
      setError(null);
      resetStreamState();

      // Prefer local-control (LAN) signaling when the node is locally reachable;
      // fall back to cloud KVS on any local failure or timeout.
      if (localTransport) {
        // Android routes UDP over the default network (often cellular) when the
        // Wi-Fi network has no validated internet — bind the process to Wi-Fi so
        // WebRTC's sockets use the interface the camera is actually on.
        // Best-effort: no-ops on iOS and when no Wi-Fi network is available.
        await bindProcessToWifi();
        if (attempt !== attemptRef.current) return;
        const localOk = await runLocalStreaming(localTransport, attempt);
        if (attempt !== attemptRef.current) return; // superseded while waiting
        if (localOk) {
          setSessionPath("lan");
          if (playbackOnlyRef.current) logSdVideo("playback-only session up over the LAN");
          return;
        }
        if (__DEV__) {
          console.log("Local signaling unavailable; falling back to cloud KVS");
        }
        // Cloud fallback must use the default route again (Wi-Fi may lack internet).
        unbindProcessFromNetwork();
        cleanupResources(false);
        resetStreamState();
      }

      // Cloud KVS path (primary when there's no LAN transport, or the fallback).
      if (!validateChannelName()) {
        setIsLoading(false);
        return;
      }

      // Resolve region + credentials in parallel
      const [, awsCredentials] = await Promise.all([
        getAwsRegionFromToken().then((r) => {
          awsRegionRef.current = r;
          return r;
        }),
        ensureValidCredentials(),
      ]);
      if (!awsCredentials || attempt !== attemptRef.current) return;
      setSessionPath("cloud");
      if (playbackOnlyRef.current) logSdVideo("playback-only session going through the cloud (KVS)");

      // Channel discovery (cache hit skips two API calls)
      const { channelARN, wssEndpoint, httpsEndpoint } = await discoverKVSChannel(
        channelName!,
        awsCredentials
      );
      if (attempt !== attemptRef.current) return;

      // Reuse the pre-warmed signaling socket. If its handshake is still in
      // flight (play tapped right after the screen opened), wait for it rather
      // than discarding it: close() on a connecting socket does not stop the
      // connect, so discarding used to leave two viewer sockets with different
      // client ids open at once. Only a socket that already
      // closed/errored (the pre-warm self-clears the ref then) is replaced.
      let signalingClient: KvsSignalingClient;
      const prewarmed = prewarmSignalingRef.current;
      const usePrewarmedSignaling = !!prewarmed;
      if (usePrewarmedSignaling) {
        signalingClient = prewarmed!;
        prewarmSignalingRef.current = null; // hand off ownership to this session
        signalingClientRef.current = signalingClient;
      } else {
        signalingClient = createSignalingClient(channelARN, wssEndpoint, awsCredentials);
      }
      const prewarmStillOpening = usePrewarmedSignaling && !signalingClient.isOpen();

      // ICE credential fetch and (if needed) signaling connect run in parallel.
      // With an open pre-warmed socket the connect is already done, so this only
      // fetches ICE servers (also usually cache-warm from mount).
      const [iceServers] = await Promise.all([
        getIceServerConfiguration(channelName!, channelARN, httpsEndpoint, awsCredentials),
        (async () => {
          if (usePrewarmedSignaling && !prewarmStillOpening) return;
          const opened = waitForSignalingOpen(signalingClient);
          if (!prewarmStillOpening) {
            signalingClient.open().catch(() => { /* surfaced via the ERROR event */ });
          }
          await opened;
        })(),
      ]);
      if (attempt !== attemptRef.current) {
        // Superseded during the connect: a newer attempt (or stop) already
        // cleaned the shared refs; drop this attempt's socket if still ours.
        if (signalingClientRef.current !== signalingClient) {
          try { signalingClient.close(); } catch { /* noop */ }
        }
        return;
      }

      // Create peer connection with the ICE servers that are now available
      const peerConnection = createPeerConnection(iceServers);
      attachIceDiagnostics(peerConnection, "kvs");
      attachLatencyWatchdog(peerConnection, () => playbackStateRef.current.state === "idle",
        (reason) => recoverFromLatencyRatchetRef.current(reason));

      // Attach signaling handlers (SDP_ANSWER, ICE_CANDIDATE, CLOSE, ERROR)
      setupSignalingClientHandlers(signalingClient, peerConnection);

      // Attach peer connection handlers
      setupPeerConnectionHandlers(peerConnection, signalingClient);

      // Negotiate recvonly video + (best-effort) two-way audio before the offer.
      await configurePeerConnectionMedia(peerConnection);

      // Send offer immediately – WebSocket is already open, no onopen wait needed
      const offer = baselineOffer(
        await peerConnection.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        })
      );
      await peerConnection.setLocalDescription(offer);
      signalingClient.sendSdpOffer(offer);

      // The camera answers within a second when its signaling socket is up.
      // Silence means the offer was lost (camera mid-reconnect); re-offer via
      // the auto-reconnect schedule instead of spinning forever.
      if (answerTimerRef.current) clearTimeout(answerTimerRef.current);
      answerTimerRef.current = setTimeout(() => {
        answerTimerRef.current = null;
        if (attempt !== attemptRef.current || remoteDescriptionSetRef.current) return;
        if (__DEV__) console.log(`[WebRTC:kvs] no SDP answer within ${WEBRTC_CLOUD_ANSWER_TIMEOUT_MS} ms, re-offering`);
        reconnectingRef.current = true;
        handleStreamingError(new Error(t("device.camera.errors.failedToStartStreaming") || "Camera did not answer"));
      }, WEBRTC_CLOUD_ANSWER_TIMEOUT_MS);
    } catch (err: any) {
      handleStreamingError(err);
    }
  }, [
    t,
    channelName,
    localTransport,
    runLocalStreaming,
    cleanupResources,
    validateChannelName,
    resetStreamState,
    ensureValidCredentials,
    discoverKVSChannel,
    getIceServerConfiguration,
    createSignalingClient,
    createPeerConnection,
    setupSignalingClientHandlers,
    setupPeerConnectionHandlers,
    configurePeerConnectionMedia,
    handleStreamingError,
  ]);

  /**
   * Stop video streaming
   */
  /** Marks every in-flight streaming attempt as superseded (see attemptRef). */
  const invalidateAttempts = useCallback(() => {
    attemptRef.current++;
  }, []);

  const stopStreaming = useCallback(() => {
    cancelReconnect();
    invalidateAttempts();
    pendingRecActionRef.current?.reject(new RecError(REC_ERROR_CODE.CANCELLED, "Stream stopped"));
    pendingRecActionRef.current = null;
    playbackOnlyRef.current = false;
    setSessionPath(null);
    cleanupResources(true);
  }, [cleanupResources, invalidateAttempts, cancelReconnect]);
  stopStreamingRef.current = stopStreaming;
  startStreamingRef.current = startStreaming;

  /**
   * Toggles the local microphone (audio sent to the device). No-op until a mic
   * track exists (i.e. permission granted and stream started).
   */
  const toggleMic = useCallback(() => {
    const track = localAudioTrackRef.current;
    if (!track) return;
    const next = !track.enabled;
    track.enabled = next;
    setIsMicEnabled(next);
  }, []);

  /**
   * Toggles the phone's front camera feed to the device. On: acquires a small,
   * high-frame-rate front-camera track and swaps it into the already-negotiated
   * video sender (no renegotiation), capping the bitrate for the device's
   * software decoder. Off: detaches the track and releases the camera.
   * No-op until a stream is running.
   */
  const toggleCamera = useCallback(async () => {
    // Resolve the video transceiver from the live peer connection rather than
    // trusting the ref alone: a local-path attempt that fell back to the cloud
    // path leaves the ref pointing at a closed connection's transceiver.
    const pc = peerConnectionRef.current;
    const transceiver =
      pc?.getTransceivers?.().find((t: any) => t.receiver?.track?.kind === WEBRTC_MEDIA_KIND_VIDEO) ??
      videoTransceiverRef.current;
    if (!transceiver) {
      if (__DEV__) console.log("[WebRTC] camera toggle ignored: no video transceiver (stream not running?)");
      return;
    }
    if (cameraBusyRef.current) return;
    if (__DEV__) console.log("[WebRTC] camera toggle:", localVideoStreamRef.current ? "off" : "on");
    videoTransceiverRef.current = transceiver;
    cameraBusyRef.current = true;
    try {
      if (localVideoStreamRef.current) {
        const stream = localVideoStreamRef.current;
        localVideoStreamRef.current = null;
        try {
          await transceiver.sender.replaceTrack(null);
        } catch (err) {
          if (__DEV__) console.log("replaceTrack(null) failed:", err);
        }
        stream.getTracks().forEach((track) => track.stop());
        setLocalVideoStream(null);
        setIsCameraEnabled(false);
        return;
      }

      if (!(await ensurePhoneCameraFeedPermission())) {
        throw new Error("Camera permission not granted");
      }
      const stream = (await mediaDevices.getUserMedia({
        audio: false,
        video: WEBRTC_LOCAL_CAMERA_CONSTRAINTS,
      })) as MediaStream;
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error("No camera track");
      }
      // Stream may have been stopped while the camera was opening.
      if (!videoTransceiverRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      await transceiver.sender.replaceTrack(track);
      try {
        const params = transceiver.sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = WEBRTC_LOCAL_CAMERA_MAX_BITRATE_BPS;
        params.encodings[0].minBitrate = WEBRTC_LOCAL_CAMERA_MIN_BITRATE_BPS;
        params.encodings[0].maxFramerate = WEBRTC_LOCAL_CAMERA_SEND_FPS;
        params.encodings[0].scaleResolutionDownBy = WEBRTC_LOCAL_CAMERA_SCALE_DOWN_BY;
        params.degradationPreference = "maintain-framerate";
        await transceiver.sender.setParameters(params);
      } catch (err) {
        if (__DEV__) console.log("setParameters failed (continuing with defaults):", err);
      }
      localVideoStreamRef.current = stream;
      setLocalVideoStream(stream);
      setIsCameraEnabled(true);
    } catch (err: any) {
      if (__DEV__) console.log("Camera toggle failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        err?.message || "Camera unavailable"
      );
    } finally {
      cameraBusyRef.current = false;
    }
  }, [toast, t]);

  /**
   * Toggles muting of the incoming device audio (speaker). Tracks the desired
   * state in a ref so a not-yet-arrived remote audio track adopts it on arrival.
   */
  const toggleSpeaker = useCallback(() => {
    const nextMuted = !isSpeakerMutedRef.current;
    isSpeakerMutedRef.current = nextMuted;
    setIsSpeakerMuted(nextMuted);
    const track = remoteAudioTrackRef.current;
    // A paused recording stays silent whatever the speaker setting.
    if (track) track.enabled = !nextMuted && playbackStateRef.current.state !== "paused";
  }, []);

  /**
   * Maps a rec failure to a user-facing message. Device codes get their own
   * text; anything else falls back to the per-command message.
   * @param err - The thrown error (usually a {@link RecError}).
   * @param fallbackKey - i18n key used when the code has no dedicated text.
   * @returns Localized message.
   */
  const recErrorMessage = useCallback((err: unknown, fallbackKey: string): string => {
    const code = err instanceof RecError ? err.code : "";
    switch (code) {
      case REC_ERROR_CODE.NO_SD:
        return t("device.camera.recording.noSdCard");
      case REC_ERROR_CODE.FULL:
        return t("device.camera.recording.sdFull");
      case REC_ERROR_CODE.BUSY:
        return t("device.camera.recording.errors.busy");
      case REC_ERROR_CODE.NOT_FOUND:
        return t("device.camera.recording.errors.notFound");
      case REC_ERROR_CODE.BAD_ARGS:
        return t("device.camera.recording.errors.badArgs");
      case REC_ERROR_CODE.TIMEOUT:
        return t("device.camera.recording.errors.timeout");
      case REC_ERROR_CODE.NOT_READY:
      case REC_ERROR_CODE.CLOSED:
        return t("device.camera.recording.errors.notReady");
      default:
        return t(fallbackKey);
    }
  }, [t]);

  /**
   * Sends one rec command on the current channel. Failures are reported with
   * a toast and swallowed (null result) so callers can stay fire-and-forget.
   */
  const runRecCommand = useCallback(async <T,>(
    cmd: string,
    args: Record<string, unknown> | undefined,
    fallbackKey: string,
    timeoutMs?: number
  ): Promise<T | null> => {
    try {
      const client = recClientRef.current;
      if (!client) throw new RecError(REC_ERROR_CODE.NOT_READY);
      return await client.request<T>(cmd, args, timeoutMs);
    } catch (err) {
      if (__DEV__) console.log(`[RecControl] ${cmd} failed:`, err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        recErrorMessage(err, fallbackKey)
      );
      return null;
    }
  }, [toast, t, recErrorMessage]);

  /**
   * Starts an SD recording on the device. Requires the rec channel to be open;
   * the caller falls back to the `Recording` device param otherwise.
   * @returns Whether the device accepted.
   */
  const startRecording = useCallback(async (): Promise<boolean> => {
    const result = await runRecCommand<{ rec_id: string }>(
      REC_CMD.START, undefined, "device.camera.recording.errors.startFailed"
    );
    if (result) applyRecordingInfo(true, result.rec_id, 0);
    return !!result;
  }, [runRecCommand, applyRecordingInfo]);

  /**
   * Stops the SD recording in progress.
   * @returns Whether the device accepted.
   */
  const stopRecording = useCallback(async (): Promise<boolean> => {
    const result = await runRecCommand<{ rec_id: string; dur_ms: number }>(
      REC_CMD.STOP, undefined, "device.camera.recording.errors.stopFailed"
    );
    if (result) applyRecordingInfo(false, null, 0);
    return !!result;
  }, [runRecCommand, applyRecordingInfo]);

  /**
   * Lists recordings on the SD card, newest first as ordered by the device.
   * Throws a {@link RecError} (no toast) so list UIs can render inline errors.
   */
  const listRecordings = useCallback(async (
    offset: number = 0,
    limit: number = REC_LIST_PAGE_SIZE
  ): Promise<RecListResult> => {
    const client = recClientRef.current;
    if (!client) throw new RecError(REC_ERROR_CODE.NOT_READY);
    return client.request<RecListResult>(REC_CMD.LIST, { offset, limit });
  }, []);

  /**
   * Fetches a recording's 240x240 poster, through the on-phone cache so the
   * sheet shows thumbnails with no stream up and never refetches one.
   * @returns `file://` URI of the JPEG. Throws a {@link RecError} when the
   * poster is not cached and the channel is down.
   */
  const getPoster = useCallback((recId: string): Promise<string> => {
    const cached = getCachedPosterUri(nodeId, recId);
    if (cached) return Promise.resolve(cached);
    // The device runs one file transfer at a time, so poster fetches from the
    // list rows are chained rather than fired together (which got `busy`).
    const run = async (): Promise<string> => {
      const client = recClientRef.current;
      if (!client) throw new RecError(REC_ERROR_CODE.NOT_READY);
      const parts: Uint8Array[] = [];
      let total = 0;
      await client.fetchFile(recId, "poster.jpg", (_offset, _size, bytes) => {
        parts.push(bytes.slice());
        total += bytes.length;
      });
      const jpeg = new Uint8Array(total);
      let at = 0;
      for (const part of parts) {
        jpeg.set(part, at);
        at += part.length;
      }
      return storePoster(nodeId, recId, jpeg);
    };
    const next = posterQueueRef.current.then(run, run);
    posterQueueRef.current = next.then(() => undefined, () => undefined);
    return next;
  }, [nodeId]);

  /**
   * Deletes a recording from the SD card over the channel (the panel falls
   * back to the `RecordingCmd` param when the stream is down).
   * @returns Whether the device accepted.
   */
  const deleteRecording = useCallback(async (recId: string): Promise<boolean> => {
    const result = await runRecCommand(
      REC_CMD.RM, { rec_id: recId }, "device.camera.recording.errors.deleteFailed"
    );
    if (result) removeCachedPoster(nodeId, recId);
    return !!result;
  }, [runRecCommand, nodeId]);

  /**
   * Runs `action` with an open rec client. When the stream is down it is
   * started first and the action runs once the channel opens; a second call
   * before that replaces the queued action.
   * @throws {RecError} `not_ready` when the stream cannot be started.
   */
  const withRecChannel = useCallback(<T,>(
    action: (client: RecControlClient) => Promise<T>
  ): Promise<T> => {
    const client = recClientRef.current;
    if (client?.isOpen) return action(client);
    return new Promise<T>((resolve, reject) => {
      pendingRecActionRef.current?.reject(new RecError(REC_ERROR_CODE.CANCELLED, "Superseded"));
      pendingRecActionRef.current = {
        run: (c) => action(c).then(resolve, reject),
        reject,
      };
      if (!peerConnectionRef.current) {
        playbackOnlyRef.current = true;
        logSdVideo("no stream up; starting a playback-only session");
        startStreamingRef.current?.().catch(() => {
          pendingRecActionRef.current = null;
          reject(new RecError(REC_ERROR_CODE.NOT_READY, "Stream could not be started"));
        });
      }
    });
  }, []);

  /**
   * Switches THIS session from live video to a recording. The video keeps
   * flowing on the same tracks, so the RTCView needs no change; only the
   * playback bar appears. Starts the stream first when it is down.
   * @returns Whether the device accepted.
   */
  const playRecording = useCallback(async (recId: string, posMs: number = 0): Promise<boolean> => {
    const args: Record<string, unknown> = { rec_id: recId };
    if (posMs > 0) args.pos_ms = posMs;
    const startedAt = Date.now();
    logSdVideo(`${recId} play requested at ${posMs} ms (channel ${recClientRef.current?.isOpen ? "open" : "not open"})`);
    try {
      const result = await withRecChannel((client) =>
        client.request<{ dur_ms: number; buffer_ms?: number }>(REC_CMD.PLAY, args)
      );
      logSdVideo(`${recId} rec.play accepted in ${Date.now() - startedAt} ms ` +
        `(dur ${result.dur_ms} ms, buffer ${result.buffer_ms ?? 0} ms)`);
      lastProgressLogRef.current = null;
      if (endedTimerRef.current) clearTimeout(endedTimerRef.current);
      endedTimerRef.current = null;
      beginBuffering({
        state: "buffering", recId, posMs, durMs: result.dur_ms, bufferMs: result.buffer_ms ?? 0,
      });
      return true;
    } catch (err) {
      if (err instanceof RecError && err.code === REC_ERROR_CODE.CANCELLED) {
        logSdVideo(`${recId} play cancelled after ${Date.now() - startedAt} ms`, err);
        return false;
      }
      logSdVideo(`${recId} rec.play failed after ${Date.now() - startedAt} ms`, err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        recErrorMessage(err, "device.camera.recording.errors.playFailed")
      );
      return false;
    }
  }, [withRecChannel, toast, t, recErrorMessage, beginBuffering]);

  /**
   * Exports a recording to an MP4 (streamed; see recExport): from the camera's
   * LAN file server when the phone is on its Wi-Fi, else over a (playback-only)
   * session that is started if needed.
   * @param item - Recording to export.
   * @param fileName - Output file name.
   * @param onProgress - Byte progress.
   * @param control - Cancellation flag.
   * @param keep - Write into the on-phone library instead of the share cache.
   * @returns `file://` URI of the MP4. Throws a {@link RecError}.
   */
  const exportRecording = useCallback(async (
    item: RecListItem,
    fileName: string,
    onProgress: RecExportProgress,
    control: RecExportControl,
    keep: boolean = false
  ): Promise<string> => {
    const outDir = keep ? libraryDir(nodeId) : undefined;
    // Same Wi-Fi: pull straight from the camera's file server (no session,
    // nothing in the cloud, Wi-Fi speed). Otherwise go through a session.
    const lanOk = !!localTransport &&
      (await probeHttpSource(localTransport.baseUrl, localTransport.pop, item.rec_id));
    if (__DEV__) {
      console.log(`[RecExport] ${item.rec_id} keep=${keep} source=${lanOk ? "lan" : "session"}`,
        localTransport ? localTransport.baseUrl : "(no local transport)");
    }
    if (lanOk && localTransport) {
      return exportRecordingToMp4(
        httpSource(localTransport.baseUrl, localTransport.pop), item, fileName, onProgress, control, outDir
      );
    }
    return withRecChannel((client) =>
      exportRecordingToMp4(channelSource(client), item, fileName, onProgress, control, outDir)
    );
  }, [withRecChannel, localTransport, nodeId]);

  // ---- photos ------------------------------------------

  /**
   * Switches on-device gesture detection over the channel (instant, no cloud
   * round trip). The panel falls back to the `GestureDetect` param when the
   * stream is down.
   * @returns Whether the device accepted.
   */
  const setGestureDetectEnabled = useCallback(async (enabled: boolean): Promise<boolean> => {
    const result = await runRecCommand<{ enabled: boolean }>(
      DET_CMD.ENABLE, { on: enabled }, "device.camera.gesture.errors.toggleFailed"
    );
    if (result) {
      setGestureDetect((prev) => ({
        available: true, enabled: result.enabled, running: prev?.running ?? false, kind: prev?.kind ?? "gesture",
      }));
    }
    return result !== null;
  }, [runRecCommand]);

  /**
   * Recent gesture alerts kept by the camera (since its boot), newest first.
   * @throws {RecError} when the channel is down.
   */
  const listGestureAlerts = useCallback(async (limit: number = 8): Promise<GestureAlertInfo[]> => {
    const client = recClientRef.current;
    if (!client) throw new RecError(REC_ERROR_CODE.NOT_READY);
    const result = await client.request<DetAlertsResult>(DET_CMD.ALERTS, { limit });
    return result.items.map(gestureAlertFromItem);
  }, []);

  /**
   * Resolves a gesture alert's picture to a cached `file://` URI: the cache,
   * then the SD-card photo (thumbnail, works over the LAN file server too),
   * then the copy the camera keeps in RAM for its latest alerts. Chained with
   * the other picture fetches (one transfer at a time on the channel).
   * @throws {RecError} when no picture can be fetched.
   */
  const getGestureAlertPhoto = useCallback((alertId: string, photoId: string | null): Promise<string> => {
    const cached = getCachedAlertPhotoUri(nodeId, alertId)
      ?? (photoId ? getCachedPhotoUri(nodeId, photoId, true) : null);
    if (cached) return Promise.resolve(cached);
    const run = async (): Promise<string> => {
      if (photoId) {
        if (localTransport && (await lanFileServerReachable(localTransport.baseUrl))) {
          try {
            return await fetchPhotoViaLan(localTransport.baseUrl, localTransport.pop, nodeId, photoId, true);
          } catch (err) {
            forgetLanFileServer(localTransport.baseUrl);
            if (__DEV__) console.log(`[RecControl] LAN alert photo ${photoId} failed, using the channel:`, err);
          }
        }
      }
      const client = recClientRef.current;
      if (!client?.isOpen) throw new RecError(REC_ERROR_CODE.NOT_READY);
      if (photoId) {
        try {
          return await fetchPhotoViaChannel(client, nodeId, photoId, true);
        } catch (err) {
          if (__DEV__) console.log(`[RecControl] alert photo ${photoId} failed, trying RAM copy:`, err);
        }
      }
      return fetchAlertPhotoViaChannel(client, nodeId, alertId);
    };
    const next = posterQueueRef.current.then(run, run);
    posterQueueRef.current = next.then(() => undefined, () => undefined);
    return next;
  }, [nodeId, localTransport]);

  /**
   * Takes a photo on the device over the channel. The panel falls back to the
   * `PhotoCmd` param when the stream is down.
   * @returns The new photo, or null (already toasted).
   */
  const takePhoto = useCallback((): Promise<SnapTakeResult | null> => {
    return runRecCommand<SnapTakeResult>(
      SNAP_CMD.TAKE, undefined, "device.camera.photo.errors.takeFailed"
    );
  }, [runRecCommand]);

  /**
   * Lists photos on the SD card, newest first. Throws a {@link RecError} (no
   * toast) so list UIs can render inline errors.
   */
  const listPhotos = useCallback(async (
    offset: number = 0,
    limit: number = SNAP_LIST_PAGE_SIZE
  ): Promise<SnapListResult> => {
    const client = recClientRef.current;
    if (!client) throw new RecError(REC_ERROR_CODE.NOT_READY);
    return client.request<SnapListResult>(SNAP_CMD.LIST, { offset, limit });
  }, []);

  /**
   * Resolves a photo (thumbnail or full size) to a cached `file://` URI:
   * cache first, then the camera's LAN file server when on its Wi-Fi, else
   * the channel (one transfer at a time, so requests are chained). A full
   * photo starts a playback-only session when no stream is up; a thumbnail
   * does not (the sheet works offline from the cache and the param).
   * @throws {RecError} when the photo cannot be fetched.
   */
  const getPhoto = useCallback((photoId: string, thumb: boolean): Promise<string> => {
    // Thumbnails load by the dozen in the grid: log only their failures.
    const kind = thumb ? "thumb" : "full";
    const cached = getCachedPhotoUri(nodeId, photoId, thumb);
    if (cached) {
      if (!thumb) logSdPhoto(`${photoId} ${kind}: from the phone cache`);
      return Promise.resolve(cached);
    }
    const queuedAt = Date.now();
    const run = async (): Promise<string> => {
      const startedAt = Date.now();
      const waited = startedAt - queuedAt;
      // The local-control address outlives the Wi-Fi it was found on: ask the
      // file server first (one short probe, shared by the whole queue).
      const lanOk = !!localTransport && (await lanFileServerReachable(localTransport.baseUrl));
      if (!thumb) {
        logSdPhoto(`${photoId} ${kind}: fetching (queued ${waited} ms, LAN ` +
          `${!localTransport ? "no" : lanOk ? "yes" : "not reachable from this network"})`);
      }
      if (lanOk && localTransport) {
        try {
          const uri = await fetchPhotoViaLan(localTransport.baseUrl, localTransport.pop, nodeId, photoId, thumb);
          if (!thumb) logSdPhoto(`${photoId} ${kind}: LAN ok in ${Date.now() - startedAt} ms`);
          return uri;
        } catch (err) {
          forgetLanFileServer(localTransport.baseUrl);
          logSdPhoto(`${photoId} ${kind}: LAN failed after ${Date.now() - startedAt} ms, using the channel`, err);
        }
      }
      const client = recClientRef.current;
      const channelAt = Date.now();
      try {
        let uri: string;
        if (client?.isOpen || thumb) {
          if (!client) throw new RecError(REC_ERROR_CODE.NOT_READY);
          uri = await fetchPhotoViaChannel(client, nodeId, photoId, thumb);
        } else {
          logSdPhoto(`${photoId} ${kind}: channel not open, starting a session`);
          uri = await withRecChannel((c) => fetchPhotoViaChannel(c, nodeId, photoId, thumb));
        }
        if (!thumb) logSdPhoto(`${photoId} ${kind}: channel ok in ${Date.now() - channelAt} ms`);
        return uri;
      } catch (err) {
        logSdPhoto(`${photoId} ${kind}: channel failed after ${Date.now() - channelAt} ms`, err);
        throw err;
      }
    };
    const next = posterQueueRef.current.then(run, run);
    posterQueueRef.current = next.then(() => undefined, () => undefined);
    return next;
  }, [nodeId, localTransport, withRecChannel]);

  /**
   * Deletes a photo from the SD card over the channel (the panel falls back
   * to the `PhotoCmd` param when the stream is down).
   * @returns Whether the device accepted.
   */
  const deletePhoto = useCallback(async (photoId: string): Promise<boolean> => {
    const result = await runRecCommand(
      SNAP_CMD.RM, { photo_id: photoId }, "device.camera.photo.errors.deleteFailed"
    );
    if (result) removeCachedPhoto(nodeId, photoId);
    return !!result;
  }, [runRecCommand, nodeId]);

  /**
   * Asks the device to copy a photo or recording to the cloud bucket
   *. Progress arrives as `cloud.*` events; a session
   * is started first when none is up. One upload at a time on the device.
   * @returns Whether the device accepted the job (errors are toasted).
   */
  const uploadToCloud = useCallback(async (kind: "photo" | "rec", id: string): Promise<boolean> => {
    try {
      await withRecChannel((client) => client.request(CLOUD_CMD.UPLOAD, { kind, id }));
      setCloudUpload({ busy: true, kind, id, done_bytes: 0, total_bytes: 0, creds: false });
      return true;
    } catch (err) {
      if (err instanceof RecError && err.code === REC_ERROR_CODE.CANCELLED) return false;
      if (__DEV__) console.log("[RecControl] cloud.upload failed:", err);
      const code = err instanceof RecError ? err.code : "";
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        code === REC_ERROR_CODE.NO_CLOUD
          ? t("device.camera.cloud.notConfigured")
          : code === REC_ERROR_CODE.BUSY
            ? t("device.camera.cloud.busy")
            : recErrorMessage(err, "device.camera.cloud.failed")
      );
      return false;
    }
  }, [withRecChannel, toast, t, recErrorMessage]);

  /**
   * Asks the camera to sign an upload URL for a path under its own bucket
   * folder (`photos/...`, `rec/...`), so the phone can PUT a file it holds
   * straight to S3 with the camera's file-role permission. Starts a
   * playback-only session when no stream is up. Throws a {@link RecError}.
   * @param relPath - Path under the node folder.
   * @returns The presigned PUT URL.
   */
  const presignCloudPut = useCallback((relPath: string): Promise<string> =>
    withRecChannel(async (client) => {
      const res = await client.request<{ url: string; key: string }>(CLOUD_CMD.PRESIGN, { path: relPath });
      if (__DEV__) console.log("[RecControl] cloud.presign ok", { key: res.key });
      return res.url;
    }), [withRecChannel]);

  /** Pauses playback of the current recording (no-op when live). */
  const pausePlayback = useCallback(async (): Promise<boolean> => {
    if (playbackState.state !== "playing" && playbackState.state !== "buffering") return false;
    const result = await runRecCommand(
      REC_CMD.PAUSE, undefined, "device.camera.recording.errors.playbackFailed"
    );
    logSdVideo(`${playbackStateRef.current.recId} pause ${result ? "ok" : "failed"}`);
    if (result) {
      if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current);
      bufferTimerRef.current = null;
      setPlaybackAudioHeld(true);
      // The device stopped at its position; the phone shows the buffered
      // frames up to it first. Let the clock follow the picture to that point.
      const paused = playbackStateRef.current;
      const stopAtMs = paused.posMs + paused.bufferMs;
      const pausedAt = Date.now();
      setPlaybackState({ ...paused, state: "paused" });
      if (pauseTickRef.current) clearInterval(pauseTickRef.current);
      pauseTickRef.current = setInterval(() => {
        const posMs = Math.min(stopAtMs, paused.posMs + (Date.now() - pausedAt));
        setPlaybackState((prev) => (prev.state === "paused" ? { ...prev, posMs } : prev));
        if (posMs >= stopAtMs && pauseTickRef.current) {
          clearInterval(pauseTickRef.current);
          pauseTickRef.current = null;
        }
      }, REC_PAUSE_TICK_MS);
    }
    return !!result;
  }, [playbackState.state, runRecCommand, setPlaybackAudioHeld]);

  /**
   * Resumes paused playback (no-op unless paused). The phone's buffer drained
   * while paused, so the picture returns after it refills.
   */
  const resumePlayback = useCallback(async (): Promise<boolean> => {
    if (playbackState.state !== "paused") return false;
    const result = await runRecCommand(
      REC_CMD.RESUME, undefined, "device.camera.recording.errors.playbackFailed"
    );
    logSdVideo(`${playbackStateRef.current.recId} resume ${result ? "ok" : "failed"}`);
    if (result) beginBuffering(playbackStateRef.current);
    return !!result;
  }, [playbackState.state, runRecCommand, beginBuffering]);

  /**
   * Seeks within the current recording. The device snaps to the previous
   * keyframe and reports where it landed.
   */
  const seekPlayback = useCallback(async (posMs: number): Promise<boolean> => {
    if (playbackState.state === "idle") return false;
    const result = await runRecCommand<{ pos_ms: number; buffer_ms?: number }>(
      REC_CMD.SEEK, { pos_ms: Math.max(0, Math.round(posMs)) },
      "device.camera.recording.errors.playbackFailed"
    );
    logSdVideo(`${playbackStateRef.current.recId} seek to ${Math.round(posMs)} ms ` +
      (result ? `landed at ${result.pos_ms} ms` : "failed"));
    if (result) {
      const prev = playbackStateRef.current;
      const next = { ...prev, posMs: result.pos_ms, bufferMs: result.buffer_ms ?? prev.bufferMs };
      // The new content reaches the screen once the old buffer has played out.
      if (prev.state === "paused") setPlaybackState(next);
      else beginBuffering(next);
    }
    return !!result;
  }, [playbackState.state, runRecCommand, beginBuffering]);

  /** Ends playback and returns this session to live video. */
  const backToLive = useCallback(async (): Promise<boolean> => {
    if (playbackState.state === "idle") return false;
    const result = await runRecCommand(
      REC_CMD.LIVE, undefined, "device.camera.recording.errors.playbackFailed"
    );
    logSdVideo(`${playbackStateRef.current.recId} back to live ${result ? "ok" : "failed"}`);
    lastProgressLogRef.current = null;
    if (result) {
      clearPlaybackTimers();
      setPlaybackAudioHeld(false);
      setPlaybackState(REC_IDLE_PLAYBACK);
      playbackOnlyRef.current = false;   // a reconnect from here is a live session
    }
    return !!result;
  }, [playbackState.state, runRecCommand, clearPlaybackTimers, setPlaybackAudioHeld]);

  // Tick the REC badge once a second from the device's last elapsed report.
  useEffect(() => {
    if (!recordingState.recording) return;
    const timer = setInterval(() => {
      const anchor = recordingAnchorRef.current;
      if (!anchor) return;
      setRecordingState((prev) =>
        prev.recording ? { ...prev, elapsedMs: anchor.elapsedMs + (Date.now() - anchor.at) } : prev
      );
    }, REC_ELAPSED_TICK_MS);
    return () => clearInterval(timer);
  }, [recordingState.recording]);

  // Cleanup WebRTC resources on unmount
  useEffect(() => {
    return () => {
      clearPlaybackTimers();
      cancelReconnect();
      invalidateAttempts();
      cleanupResources(false);
    };
  }, [cleanupResources, invalidateAttempts, cancelReconnect, clearPlaybackTimers]);

  /**
   * Mount-time pre-warm: credentials, channel info and ICE servers are
   * resolved, then the signaling WebSocket is opened and the mic acquired
   * (muted), so `play` only has to create the offer.
   */
  useEffect(() => {
    if (!channelName?.trim() || !nodeId || !espCDFUser) return;
    let cancelled = false;

    (async () => {
      try {
        const [region, creds] = await Promise.all([
          getAwsRegionFromToken(),
          ensureValidCredentials(),
        ]);
        if (cancelled || !creds) return;
        awsRegionRef.current = region;

        const channelInfo = await discoverKVSChannel(channelName.trim(), creds);
        if (cancelled) return;

        await getIceServerConfiguration(
          channelName.trim(),
          channelInfo.channelARN,
          channelInfo.httpsEndpoint,
          creds
        );
        if (cancelled) return;

        // Pre-open the KVS signaling WebSocket so `play` sends the offer
        // immediately instead of waiting on the handshake. As a KVS viewer we
        // receive nothing until we send an offer, so idling the open socket is
        // safe; handlers are attached at stream start. Self-clears the ref on
        // close/error so a stale socket is never reused.
        if (!prewarmSignalingRef.current) {
          try {
            const client = getKvsClient(creds).signaling.createViewerClient({
              channelARN: channelInfo.channelARN,
              channelEndpoint: channelInfo.wssEndpoint,
              clientId: generateUUID(),
            });
            const clearIfCurrent = () => {
              if (prewarmSignalingRef.current === client) {
                prewarmSignalingRef.current = null;
              }
            };
            client.on(WEBRTC_SIGNALING_EVENTS.CLOSE, clearIfCurrent);
            client.on(WEBRTC_SIGNALING_EVENTS.ERROR, clearIfCurrent);
            prewarmSignalingRef.current = client;
            client.open().catch(clearIfCurrent);
          } catch {
            // Best-effort; play falls back to opening on demand.
          }
        }

        // Pre-acquire the mic (muted) so `play` skips getUserMedia latency.
        if (!prewarmMicRef.current) {
          try {
            if (await ensureMicrophonePermission()) {
              const micStream = (await mediaDevices.getUserMedia({ audio: true })) as MediaStream;
              const micTrack = micStream.getAudioTracks()[0];
              if (cancelled || !micTrack) {
                micStream.getTracks().forEach((t) => t.stop());
              } else {
                micTrack.enabled = false; // start muted
                prewarmMicRef.current = micStream;
              }
            }
          } catch {
            // Best-effort; play falls back to acquiring on demand.
          }
        }
      } catch {
        if (__DEV__) {
          console.error("Error fetching credentials, channel info, and ICE servers");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    channelName,
    nodeId,
    espCDFUser,
    ensureValidCredentials,
    discoverKVSChannel,
    getIceServerConfiguration,
    getKvsClient,
    generateUUID,
  ]);

  /**
   * Get stats from peer connection
   * Uses the shared getVideoStats utility function
   * @param peerConnection - The RTCPeerConnection instance to get stats from
   * @returns Parsed video stats or null if unavailable
   */
  const getStats = useCallback(async (
    peerConnection: ExtendedRTCPeerConnection | null
  ): Promise<VideoStats | null> => {
    return getVideoStats(peerConnection);
  }, []);

  /**
   * Enable or disable periodic stats updates
   * Responsibility: Manage stats update interval based on visibility and playing state
   * @param enabled - Whether to enable stats updates
   * @param isPlaying - Whether video is currently playing
   */
  const setStatsUpdatesEnabled = useCallback((enabled: boolean, isPlaying: boolean) => {
    if (statsUpdateTimerRef.current) {
      clearInterval(statsUpdateTimerRef.current);
      statsUpdateTimerRef.current = null;
    }

    if (enabled && isPlaying && peerConnectionRef.current) {
      getStats(peerConnectionRef.current)
        .then((statsData) => {
          setStats(statsData);
        })
        .catch(() => {
          // Error fetching stats - silently handle
        });

      statsUpdateTimerRef.current = setInterval(() => {
        if (peerConnectionRef.current) {
          getStats(peerConnectionRef.current).then(setStats);
        }
      }, 1000);
    } else {
      if (!enabled) {
        setStats(null);
      }
    }
  }, [getStats]);

  // Cleanup stats timer on unmount
  useEffect(() => {
    return () => {
      if (statsUpdateTimerRef.current) {
        clearInterval(statsUpdateTimerRef.current);
        statsUpdateTimerRef.current = null;
      }
    };
  }, []);

  const getConnectionState = (): "connected" | "disconnected" | "live" | "error" => {
    if (error) return "error";
    if (isStreaming && videoStream) return "live";
    if (isStreaming || isLoading) return "connected";
    return "disconnected";
  };

  /** Live stream requested by the user (as opposed to a playback-only session). */
  const startLiveStreaming = useCallback(() => {
    playbackOnlyRef.current = false;
    return startStreaming();
  }, [startStreaming]);

  return {
    isStreaming,
    isLoading,
    error,
    videoStream,
    startStreaming: startLiveStreaming,
    stopStreaming,
    peerConnection: peerConnectionRef.current,
    connectionState: getConnectionState(),
    stats,
    getStats,
    setStatsUpdatesEnabled,
    isMicEnabled,
    toggleMic,
    isSpeakerMuted,
    toggleSpeaker,
    isCameraEnabled,
    toggleCamera,
    localVideoStream,
    // SD recording / playback (rec data channel)
    sessionPath,
    recControlReady,
    recording: recordingState,
    playback: playbackState,
    isPlaybackActive: playbackState.state !== "idle",
    startRecording,
    stopRecording,
    listRecordings,
    getPoster,
    deleteRecording,
    playRecording,
    exportRecording,
    pausePlayback,
    resumePlayback,
    seekPlayback,
    backToLive,
    recErrorMessage,
    // SD photos
    photosVersion,
    takePhoto,
    listPhotos,
    getPhoto,
    deletePhoto,
    // Gesture alerts
    gestureDetect,
    gestureAlert,
    detBoxes,
    setGestureDetectEnabled,
    listGestureAlerts,
    getGestureAlertPhoto,
    // Cloud copies
    cloudUpload,
    cloudVersion,
    uploadToCloud,
    presignCloudPut,
  };
};

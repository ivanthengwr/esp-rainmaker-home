/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared camera signaling types used by local-control transport and the
 * WebRTC hook. Cloud KVS types live in `@modules/kvs`.
 */

import type { RTCSessionDescription, RTCIceCandidate } from "react-native-webrtc";

/**
 * Event types emitted by either the cloud KVS or local-control signaling client.
 * Values must stay aligned with `WEBRTC_SIGNALING_EVENTS` / module `SIGNALING_EVENTS`.
 */
export type SignalingEventType =
  | "open"
  | "close"
  | "error"
  | "sdpAnswer"
  | "iceCandidate";

/**
 * Event handler function signature for {@link SignalingTransport}.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- emitter payloads differ per event
export type SignalingEventHandler = (...args: any[]) => void;

/**
 * Common surface implemented by both the cloud KVS signaling client and the
 * local-control signaling client, so the WebRTC hook can use either as a
 * drop-in transport.
 */
export interface SignalingTransport {
  on(event: SignalingEventType, handler: SignalingEventHandler): void;
  off(event: SignalingEventType, handler: SignalingEventHandler): void;
  open(): Promise<void>;
  sendSdpOffer(offer: RTCSessionDescription): void;
  sendIceCandidate(candidate: RTCIceCandidate): void;
  close(): void;
}

/**
 * Local-control transport parameters for a LAN-reachable node. `pop`/`securityType`
 * come from the node's `esp.service.local_control` service params.
 */
export interface LocalTransportConfig {
  /** Device base URL, e.g. `http://192.168.1.42:8080`. */
  baseUrl: string;
  /** esp_local_ctrl security type (0 none, 1 Security1, 2 Security2). */
  securityType: number;
  /** Proof of possession; "" when not required. */
  pop: string;
  /**
   * Local-control protocol advertised by discovery: `rmaker_local_ctrl`
   * (RainMaker Neo firmware, `rmaker_local_ctrl/*` protocomm endpoints) or
   * undefined for classic `esp_local_ctrl`. Selects the session endpoints.
   */
  protocol?: string;
}

/** How a WebRTC session reaches the camera: local-control signaling on the LAN, or KVS. */
export type CameraSessionPath = "lan" | "cloud";

/** Recorder state mirrored from the device (`rec.status` / `rec.recording`). */
export interface CameraRecordingState {
  /** Whether the device is writing a recording to its SD card. */
  recording: boolean;
  /** Id of the recording in progress, or null. */
  recId: string | null;
  /** Elapsed recording time; ticked locally between the device's 5 s events. */
  elapsedMs: number;
}

/** Playback state of THIS viewer's session (`rec.progress` / `rec.play`). */
export interface CameraPlaybackState {
  /**
   * `idle` means the session shows live video. `buffering` means the device
   * is sending but the phone still holds the picture (see `bufferMs`), so the
   * clock waits until the first frame is on screen.
   */
  state: "idle" | "buffering" | "playing" | "paused";
  /** Id of the recording being played, or null when live. */
  recId: string | null;
  /** Position of the frame on screen (device position minus the buffer). */
  posMs: number;
  /** Recording duration. */
  durMs: number;
  /**
   * Receive buffer the device asked this phone to keep (playout delay): how
   * far the picture lags the device's position. 0 on the LAN or when unknown.
   */
  bufferMs: number;
}

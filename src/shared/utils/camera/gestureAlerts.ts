/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { File } from "expo-file-system";
import type { RecControlClient, GestureAlertBase, DetAlertItem } from "./recControl";
import { recordingCacheDir } from "./recPosterCache";

/**
 * Gesture alerts: the camera watches its live frames for a hand
 * gesture (a thumbs up by default), takes a picture, has an AI agent
 * describe it and tells the phone. The phone sees an alert in two ways:
 *  - live, over the rec data channel (`det.trigger` -> `det.partial`* ->
 *    `det.alert`) while it is viewing the camera,
 *  - later, from the `GestureAlert` device param (the latest finished alert),
 *    which the camera reports together with a push notification.
 */

/** One alert as the panel shows it, from either source. */
export interface GestureAlertInfo {
  alertId: string;
  /** Trigger time (epoch ms); 0 when the camera clock was unsynced. */
  tsMs: number;
  /** Gesture class (`like` = thumbs up). */
  gesture: string;
  /** Confidence, percent. */
  score: number;
  /** Copy on the SD card, if any. */
  photoId: string | null;
  /** `analyzing` until the camera's reply is complete. */
  phase: "analyzing" | "done" | "failed";
  /** Description so far / final description / failure reason. */
  text: string;
}

/**
 * Parses the `GestureAlert` device param:
 * `<ts_ms>,<alert_id>,<gesture>,<photo_id>,<score_pct>,<text>` (text last,
 * may contain commas; the camera strips quotes and control characters).
 * @param value - Raw param value, or anything else → null.
 * @returns The alert, or null when the param is empty or malformed.
 */
export function parseGestureAlertParam(value: unknown): GestureAlertInfo | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const parts = value.split(",");
  if (parts.length < 6) return null;
  const [ts, id, gesture, photoId, score, ...rest] = parts;
  if (!id || !/^[0-9]+$/.test(id)) return null;
  const text = rest.join(",").trim();
  return {
    alertId: id,
    tsMs: Number(ts) || 0,
    gesture: gesture || "like",
    score: Number(score) || 0,
    photoId: photoId && /^[0-9]+$/.test(photoId) ? photoId : null,
    phase: /^Analysis unavailable/.test(text) ? "failed" : "done",
    text,
  };
}

/**
 * Converts a camera event or list item into the panel's shape.
 * @param base - Event / item fields from the camera.
 * @param phase - Where the analysis stands.
 * @param text - Description so far.
 * @returns The alert.
 */
export function gestureAlertFromDevice(
  base: GestureAlertBase,
  phase: GestureAlertInfo["phase"],
  text: string
): GestureAlertInfo {
  return {
    alertId: base.alert_id,
    tsMs: base.ts_ms || 0,
    gesture: base.gesture,
    score: base.score,
    photoId: base.photo_id,
    phase,
    text,
  };
}

/**
 * @param item - A `det.alerts` / `det.status.last` entry.
 * @returns The alert in the panel's shape.
 */
export function gestureAlertFromItem(item: DetAlertItem): GestureAlertInfo {
  return gestureAlertFromDevice(item, item.done ? (item.ok ? "done" : "failed") : "analyzing", item.text);
}

/**
 * i18n key for a gesture class; the panel falls back to the camera's name.
 * @param gesture - Gesture class.
 * @returns Translation key under `device.camera.gesture.names`.
 */
export function gestureNameKey(gesture: string): string {
  return `device.camera.gesture.names.${gesture}`;
}

/**
 * Alert pictures are cached like photos, disposable.
 * @param nodeId - Owning node.
 * @param alertId - Alert id.
 * @returns The cache file (may not exist yet).
 */
function alertCacheFile(nodeId: string, alertId: string): File {
  return new File(recordingCacheDir(), `gesture_${nodeId}_${alertId}.jpg`);
}

/**
 * @param nodeId - Owning node.
 * @param alertId - Alert id.
 * @returns Cached `file://` URI or null.
 */
export function getCachedAlertPhotoUri(nodeId: string, alertId: string): string | null {
  try {
    const file = alertCacheFile(nodeId, alertId);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/**
 * Pulls an alert's trigger picture from the camera's RAM over the rec data
 * channel into the cache (the camera keeps only the latest alerts).
 * @param client - Open rec client.
 * @param nodeId - Owning node.
 * @param alertId - Alert id.
 * @returns `file://` URI of the cached JPEG.
 */
export async function fetchAlertPhotoViaChannel(
  client: RecControlClient,
  nodeId: string,
  alertId: string
): Promise<string> {
  const parts: Uint8Array[] = [];
  let total = 0;
  await client.fetchAlertPhoto(alertId, (_offset, _size, bytes) => {
    parts.push(bytes.slice());
    total += bytes.length;
  });
  const jpeg = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    jpeg.set(part, at);
    at += part.length;
  }
  const file = alertCacheFile(nodeId, alertId);
  // An alert's picture never changes. A queued second fetch must not delete
  // and rewrite the file the card is showing (that blanked the picture).
  if (!file.exists || (file.size ?? 0) === 0) {
    if (file.exists) file.delete();
    file.create();
    file.write(jpeg);
  }
  return file.uri;
}

/** Alerts the user dismissed in this app session, per node (not persisted: a new alert replaces it anyway). */
const dismissed = new Map<string, string>();

/**
 * @param nodeId - Owning node.
 * @param alertId - Alert id.
 * @returns Whether the user dismissed this alert already.
 */
export function isGestureAlertDismissed(nodeId: string, alertId: string): boolean {
  return dismissed.get(nodeId) === alertId;
}

/**
 * Remembers a dismissed alert for the session.
 * @param nodeId - Owning node.
 * @param alertId - Alert id.
 */
export function dismissGestureAlert(nodeId: string, alertId: string): void {
  dismissed.set(nodeId, alertId);
}

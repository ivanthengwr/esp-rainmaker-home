/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { RecListItem } from "./recControl";

/**
 * Parses the `Recordings` device param into list items, so the sheet can show
 * the card's contents without a WebRTC session. The camera reports
 * `<id>,<start_ms>,<dur_ms>,<bytes>[,<cloud 0|1>]` records joined by `;`
 * (plain text rather than JSON: its param reporter cannot carry quotes).
 * Width/height/audio are unknown offline and left at their defaults; posters
 * come from the cache.
 * @param value - Raw param value, or anything else → empty list.
 * @returns Items newest first as ordered by the device.
 */
export function parseRecordingsParam(value: unknown): RecListItem[] {
  if (typeof value !== "string" || value.length === 0) return [];
  const items: RecListItem[] = [];
  for (const record of value.split(";")) {
    const [id, start, dur, bytes, cloud] = record.split(",");
    if (!id || !/^[0-9A-Za-z_]+$/.test(id)) continue;
    items.push({
      rec_id: id,
      start_ms: Number(start) || 0,
      dur_ms: Number(dur) || 0,
      bytes: Number(bytes) || 0,
      w: 0,
      h: 0,
      has_audio: true,
      poster: true,
      cloud: cloud === "1",
    });
  }
  return items;
}

/**
 * Builds the `RecordingCmd` param value that deletes a recording (plain
 * `rm:<id>`, for the same no-quotes reason as above).
 * @param recId - Recording to delete.
 * @returns The param value.
 */
export function buildDeleteRecordingCmd(recId: string): string {
  return `rm:${recId}`;
}

/**
 * Local-time stamp `YYYY-MM-DD_HH-MM-SS` for file names.
 * @param ms - Epoch milliseconds.
 * @returns The stamp in the phone's time zone.
 */
function localStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/**
 * File name for a recording handed to the share sheet, e.g.
 * `Camera_2026-09-25_14-03-07.mp4` (local time; the id when unsynced).
 * @param deviceName - Device display name (sanitised for the file system).
 * @param item - The recording.
 * @returns A file-system-safe name with extension.
 */
export function buildRecordingFileName(deviceName: string | undefined, item: RecListItem): string {
  const base = (deviceName || "Camera").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 32);
  const stamp = item.start_ms > 0 ? localStamp(item.start_ms) : item.rec_id;
  return `${base}_${stamp}.mp4`;
}

/**
 * File name of a copy kept on the phone: the camera's recording id, so the
 * copy and the SD-card entry are the same item (`1790568115319.mp4`).
 * @param recId - Recording id.
 * @returns The library file name.
 */
export function libraryFileName(recId: string): string {
  return `${recId}.mp4`;
}

/**
 * Recording id behind a library file name, or null for other files.
 * @param fileName - e.g. `1790568115319.mp4`.
 * @returns The id.
 */
export function recIdFromLibraryName(fileName: string): string | null {
  const m = /^([0-9A-Za-z_]+)\.mp4$/.exec(fileName);
  return m ? m[1] : null;
}

/**
 * Display title shared by camera rows and phone copies: the recording's start
 * time in the phone's locale. Recording ids are the start time in epoch ms
 * whenever the camera clock was synced, so a copy needs no manifest.
 * @param startMs - Start time; 0 when unknown.
 * @param fallback - Text when the time is unknown.
 * @returns The title.
 */
export function recordingTitle(startMs: number, fallback: string): string {
  return startMs > 0 ? new Date(startMs).toLocaleString() : fallback;
}

/**
 * Start time encoded in a recording id (epoch ms), or 0 when the id is a
 * boot-relative counter from an unsynced clock.
 * @param recId - Recording id.
 * @returns Epoch ms or 0.
 */
export function startMsFromRecId(recId: string): number {
  const n = Number(recId);
  return Number.isFinite(n) && n > 1_000_000_000_000 ? n : 0;
}

/**
 * Formats a duration as `m:ss`, or `h:mm:ss` once it passes an hour, for the
 * REC badge and the playback bar.
 * @param ms - Duration in milliseconds (negative / NaN clamp to 0:00).
 * @returns Clock-style string.
 */
export function formatClockMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mmss = `${minutes.toString().padStart(hours > 0 ? 2 : 1, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
  return hours > 0 ? `${hours}:${mmss}` : mmss;
}

/**
 * Formats a byte count as megabytes with one decimal (`12.3 MB`).
 * @param bytes - Size in bytes.
 * @returns Human-readable size.
 */
export function formatMegabytes(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

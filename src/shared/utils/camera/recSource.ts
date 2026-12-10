/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { File } from "expo-file-system";
import { createDownloadResumable } from "expo-file-system/legacy";
import {
  REC_ERROR_CODE,
  REC_HTTP_CHUNK_BYTES,
  REC_HTTP_PORT,
  REC_HTTP_PROBE_TIMEOUT_MS,
  REC_HTTP_REACH_TTL_MS,
} from "@shared/utils/constants";
import { RecError, type RecChunkHandler, type RecControlClient } from "./recControl";
import { recordingCacheDir } from "./recPosterCache";

/**
 * Where recording files come from. Two transports deliver the same bytes in
 * ordered chunks: the WebRTC data channel (works anywhere a session exists,
 * ~140 KB/s) and the camera's LAN file server (same Wi-Fi only, no session,
 * nothing in the cloud, Wi-Fi speed). Export code is transport-agnostic.
 */
export type RecFileSource = (
  recId: string,
  file: string,
  onChunk: RecChunkHandler
) => Promise<void>;

/**
 * Source backed by an open rec data channel.
 * @param client - Open rec client.
 * @returns The source.
 */
export function channelSource(client: RecControlClient): RecFileSource {
  return async (recId, file, onChunk) => {
    await client.fetchFile(recId, file, onChunk);
  };
}

/**
 * Base URL of the camera's recordings file server, derived from its
 * local-control address (same host, REC_HTTP_PORT).
 * @param localBaseUrl - Local-control base URL, e.g. `http://192.168.1.42:8080`.
 * @returns e.g. `http://192.168.1.42:8090`.
 */
export function recHttpBaseUrl(localBaseUrl: string): string {
  return `${localBaseUrl.replace(/\/+$/, "").replace(/:\d+$/, "")}:${REC_HTTP_PORT}`;
}

/**
 * @param httpBase - From {@link recHttpBaseUrl}.
 * @param pop - Local-control proof of possession (the server's token).
 * @param recId - Recording id.
 * @param file - File name.
 * @returns The file URL.
 */
function fileUrl(httpBase: string, pop: string, recId: string, file: string): string {
  return `${httpBase}/rec/${encodeURIComponent(recId)}/${encodeURIComponent(file)}?t=${encodeURIComponent(pop)}`;
}

/**
 * Checks that the camera's file server answers on the LAN (a short GET of the
 * manifest). Used to prefer the LAN path before falling back to a session.
 * @param localBaseUrl - Local-control base URL.
 * @param pop - Local-control PoP.
 * @param recId - Any recording id on the card.
 * @returns Whether the server answered 200.
 */
export async function probeHttpSource(localBaseUrl: string, pop: string, recId: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REC_HTTP_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(fileUrl(recHttpBaseUrl(localBaseUrl), pop, recId, "manifest.json"), {
      signal: controller.signal,
    });
    if (__DEV__ && !res.ok) console.log(`[RecExport] LAN probe HTTP ${res.status}`);
    return res.ok;
  } catch (err) {
    if (__DEV__) console.log("[RecExport] LAN probe failed:", err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Last answer of each camera's LAN file server, and the probe in flight. */
const lanReach = new Map<string, { ok: boolean; at: number; pending?: Promise<boolean> }>();

/**
 * Whether the camera's LAN file server answers from the network the phone is
 * on now. The local-control address outlives the Wi-Fi it was found on, and a
 * download to an address that no longer routes only fails after the OS connect
 * timeout (31 s on Android), once per file: a sheet of thumbnails then loads
 * nothing for minutes. One short probe decides for every caller, and its
 * answer is kept for REC_HTTP_REACH_TTL_MS.
 * @param localBaseUrl - Local-control base URL.
 * @returns Whether the server answered (any HTTP status counts).
 */
export function lanFileServerReachable(localBaseUrl: string): Promise<boolean> {
  const base = recHttpBaseUrl(localBaseUrl);
  const known = lanReach.get(base);
  if (known?.pending) return known.pending;
  if (known && Date.now() - known.at < REC_HTTP_REACH_TTL_MS) return Promise.resolve(known.ok);
  const probe = (async (): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REC_HTTP_PROBE_TIMEOUT_MS);
    let ok = false;
    try {
      await fetch(`${base}/`, { signal: controller.signal });
      ok = true;
    } catch {
      ok = false;
    } finally {
      clearTimeout(timer);
    }
    lanReach.set(base, { ok, at: Date.now() });
    return ok;
  })();
  lanReach.set(base, { ok: known?.ok ?? false, at: known?.at ?? 0, pending: probe });
  return probe;
}

/**
 * Drops what is known about a camera's LAN file server, so the next caller
 * probes again. Called when a download from it fails.
 * @param localBaseUrl - Local-control base URL.
 */
export function forgetLanFileServer(localBaseUrl: string): void {
  const base = recHttpBaseUrl(localBaseUrl);
  if (!lanReach.get(base)?.pending) lanReach.delete(base);
}

/**
 * Source backed by copies in the deployment's S3 bucket: each
 * file is fetched natively from a presigned URL into the cache, then handed
 * out in ordered chunks like the LAN source. No camera involved.
 * @param urlFor - Presigned GET URL for an object key, or null when unavailable.
 * @param keyPrefix - `<prefix>/<nodeId>/rec/<recId>` in the bucket.
 * @returns The source.
 */
export function s3Source(
  urlFor: (key: string) => string | null,
  keyPrefix: string
): RecFileSource {
  return async (recId, file, onChunk) => {
    const url = urlFor(`${keyPrefix}/${file}`);
    if (!url) throw new RecError(REC_ERROR_CODE.NOT_READY, "No cloud credentials");
    const tmp = new File(recordingCacheDir(), `s3_${recId}_${file}`);
    if (tmp.exists) tmp.delete();
    const result = await createDownloadResumable(url, tmp.uri).downloadAsync();
    if (__DEV__) console.log(`[RecExport] S3 ${file}: HTTP ${result?.status ?? "none"}, ${tmp.exists ? tmp.size : 0} bytes`);
    if (!result || result.status !== 200) {
      if (tmp.exists) tmp.delete();
      throw new RecError(REC_ERROR_CODE.NOT_FOUND, `HTTP ${result?.status ?? "error"} for ${file}`);
    }
    const size = tmp.size ?? 0;
    const handle = tmp.open();
    try {
      let offset = 0;
      while (offset < size) {
        const bytes = handle.readBytes(Math.min(REC_HTTP_CHUNK_BYTES, size - offset));
        if (bytes.length === 0) break;
        onChunk(offset, size, bytes);
        offset += bytes.length;
      }
    } finally {
      handle.close();
      tmp.delete();
    }
  };
}

/**
 * Source backed by the camera's LAN file server. Each file is downloaded
 * natively into the cache (no JS copy of the transfer), then handed out in
 * ordered chunks through a file handle and deleted, so memory stays flat
 * whatever the file size.
 * @param localBaseUrl - Local-control base URL.
 * @param pop - Local-control PoP.
 * @returns The source.
 */
export function httpSource(localBaseUrl: string, pop: string): RecFileSource {
  const base = recHttpBaseUrl(localBaseUrl);
  return async (recId, file, onChunk) => {
    const tmp = new File(recordingCacheDir(), `dl_${recId}_${file}`);
    if (tmp.exists) tmp.delete();
    const task = createDownloadResumable(fileUrl(base, pop, recId, file), tmp.uri);
    const result = await task.downloadAsync();
    if (__DEV__) console.log(`[RecExport] LAN ${file}: HTTP ${result?.status ?? "none"}, ${tmp.exists ? tmp.size : 0} bytes`);
    if (!result || result.status !== 200) {
      if (tmp.exists) tmp.delete();
      throw new RecError(
        result?.status === 401 ? REC_ERROR_CODE.BAD_ARGS : REC_ERROR_CODE.NOT_FOUND,
        `HTTP ${result?.status ?? "error"} for ${file}`
      );
    }
    const size = tmp.size ?? 0;
    const handle = tmp.open();
    try {
      let offset = 0;
      while (offset < size) {
        const bytes = handle.readBytes(Math.min(REC_HTTP_CHUNK_BYTES, size - offset));
        if (bytes.length === 0) break;
        onChunk(offset, size, bytes);
        offset += bytes.length;
      }
    } finally {
      handle.close();
      tmp.delete();
    }
  };
}

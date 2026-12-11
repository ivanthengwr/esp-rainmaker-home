/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Directory, File, Paths } from "expo-file-system";
import { createDownloadResumable } from "expo-file-system/legacy";
import { PHOTO_LIBRARY_DIR, REC_ERROR_CODE } from "@shared/utils/constants";
import { RecError, type RecControlClient, type SnapItem } from "./recControl";
import { recordingCacheDir } from "./recPosterCache";
import { recHttpBaseUrl } from "./recSource";
import { startMsFromRecId } from "./recFormat";

/**
 * Photos taken by the camera onto its SD card. Three places a
 * photo can be on the phone side:
 *  - the `Photos` device param mirror (list with no stream up),
 *  - the app cache: thumbnails (`_t.jpg`) and full JPEGs pulled from the
 *    camera for viewing, disposable,
 *  - the library under the documents dir: copies the user chose to keep.
 */

// ---- device param mirror ----------------------------------------------------

/**
 * Parses the `Photos` device param: `<id>,<ts_ms>,<bytes>,<cloud 0|1>`
 * records joined by `;` (plain text: the reporter cannot carry quotes).
 * @param value - Raw param value, or anything else → empty list.
 * @returns Items newest first as ordered by the device.
 */
export function parsePhotosParam(value: unknown): SnapItem[] {
  if (typeof value !== "string" || value.length === 0) return [];
  const items: SnapItem[] = [];
  for (const record of value.split(";")) {
    const [id, ts, bytes, cloud] = record.split(",");
    if (!id || !/^[0-9]+$/.test(id)) continue;
    items.push({
      photo_id: id,
      ts_ms: Number(ts) || 0,
      bytes: Number(bytes) || 0,
      w: 0,
      h: 0,
      cloud: cloud === "1",
    });
  }
  return items;
}

/** `PhotoCmd` value that takes a photo. */
export const PHOTO_CMD_TAKE = "take";

/**
 * `PhotoCmd` value that deletes a photo.
 * @param photoId - Photo to delete.
 * @returns The param value.
 */
export function buildDeletePhotoCmd(photoId: string): string {
  return `rm:${photoId}`;
}

/**
 * File name for a photo handed to the share sheet, e.g.
 * `Camera_2026-09-29_14-03-07.jpg` (local time; the id when unsynced).
 * @param deviceName - Device display name (sanitised for the file system).
 * @param item - The photo.
 * @returns A file-system-safe name with extension.
 */
export function buildPhotoFileName(deviceName: string | undefined, item: SnapItem): string {
  const base = (deviceName || "Camera").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 32);
  let stamp = item.photo_id;
  if (item.ts_ms > 0) {
    const d = new Date(item.ts_ms);
    const p = (n: number) => n.toString().padStart(2, "0");
    stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  }
  return `${base}_${stamp}.jpg`;
}

// ---- cache (thumbnails + viewed photos) --------------------------------------

/**
 * @param nodeId - Owning node.
 * @param photoId - Photo id.
 * @param thumb - Thumbnail or full photo.
 * @returns The cache file (may not exist yet).
 */
function cacheFile(nodeId: string, photoId: string, thumb: boolean): File {
  return new File(recordingCacheDir(), `photo_${nodeId}_${photoId}${thumb ? "_t" : ""}.jpg`);
}

/**
 * @param nodeId - Owning node.
 * @param photoId - Photo id.
 * @param thumb - Thumbnail or full photo.
 * @returns Cached `file://` URI or null.
 */
export function getCachedPhotoUri(nodeId: string, photoId: string, thumb: boolean): string | null {
  try {
    const file = cacheFile(nodeId, photoId, thumb);
    return isFilled(file) ? file.uri : null;
  } catch {
    return null;
  }
}

/**
 * @param file - A cache slot.
 * @returns Whether it holds a picture (an empty file is a write that failed).
 */
function isFilled(file: File): boolean {
  return file.exists && (file.size ?? 0) > 0;
}

/**
 * Puts a finished file into a cache slot. A photo never changes, and the
 * fetches of one screen are queued: by the time a queued fetch runs, an
 * earlier one may have filled the slot and an image view may be reading it.
 * So a filled slot is kept as it is (deleting and rewriting it blanked the
 * picture on screen), and a new file appears whole, by a move.
 * @param partial - The finished file, beside the slot.
 * @param file - The cache slot.
 */
function moveIntoCache(partial: File, file: File): void {
  if (isFilled(file)) {
    partial.delete();
    return;
  }
  // The move refuses to replace a file: an empty leftover goes first.
  if (file.exists) file.delete();
  partial.move(file);
}

/**
 * @param file - A cache slot.
 * @returns The file a fetch writes to before it is moved into the slot.
 */
function partialFile(file: File): File {
  const partial = new File(recordingCacheDir(), `${file.name}.part`);
  if (partial.exists) partial.delete();
  return partial;
}

/**
 * Downloads a photo into its cache slot; see {@link moveIntoCache}.
 * @param url - Where the JPEG is.
 * @param file - The cache slot.
 * @returns The HTTP status, or 200 when the slot was already filled.
 */
async function downloadIntoCache(url: string, file: File): Promise<number | undefined> {
  if (isFilled(file)) return 200;
  const partial = partialFile(file);
  const result = await createDownloadResumable(url, partial.uri).downloadAsync();
  if (!result || result.status !== 200) {
    if (partial.exists) partial.delete();
    return result?.status;
  }
  moveIntoCache(partial, file);
  return 200;
}

/**
 * Drops both cached files of a deleted photo.
 * @param nodeId - Owning node.
 * @param photoId - Photo id.
 */
export function removeCachedPhoto(nodeId: string, photoId: string): void {
  for (const thumb of [true, false]) {
    try {
      const file = cacheFile(nodeId, photoId, thumb);
      if (file.exists) file.delete();
    } catch {
      // Best-effort; the cache is disposable.
    }
  }
}

/**
 * Pulls a photo over the rec data channel into the cache.
 * @param client - Open rec client.
 * @param nodeId - Owning node.
 * @param photoId - Photo id.
 * @param thumb - Thumbnail or full photo.
 * @returns `file://` URI of the cached JPEG.
 */
export async function fetchPhotoViaChannel(
  client: RecControlClient,
  nodeId: string,
  photoId: string,
  thumb: boolean
): Promise<string> {
  const parts: Uint8Array[] = [];
  let total = 0;
  await client.fetchPhoto(photoId, thumb, (_offset, _size, bytes) => {
    parts.push(bytes.slice());
    total += bytes.length;
  });
  const jpeg = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    jpeg.set(part, at);
    at += part.length;
  }
  const file = cacheFile(nodeId, photoId, thumb);
  if (!isFilled(file)) {
    const partial = partialFile(file);
    partial.create();
    partial.write(jpeg);
    moveIntoCache(partial, file);
  }
  return file.uri;
}

/**
 * Pulls a photo from the camera's LAN file server into the cache (native
 * download, no JS copy).
 * @param localBaseUrl - Local-control base URL.
 * @param pop - Local-control PoP (the server's token).
 * @param nodeId - Owning node.
 * @param photoId - Photo id.
 * @param thumb - Thumbnail or full photo.
 * @returns `file://` URI of the cached JPEG. Throws a {@link RecError}.
 */
export async function fetchPhotoViaLan(
  localBaseUrl: string,
  pop: string,
  nodeId: string,
  photoId: string,
  thumb: boolean
): Promise<string> {
  const name = `${encodeURIComponent(photoId)}${thumb ? "_t" : ""}.jpg`;
  const url = `${recHttpBaseUrl(localBaseUrl)}/photo/${name}?t=${encodeURIComponent(pop)}`;
  const file = cacheFile(nodeId, photoId, thumb);
  const status = await downloadIntoCache(url, file);
  if (status !== 200) {
    throw new RecError(
      status === 401 ? REC_ERROR_CODE.BAD_ARGS : REC_ERROR_CODE.NOT_FOUND,
      `HTTP ${status ?? "error"} for photo ${photoId}`
    );
  }
  return file.uri;
}

/**
 * Pulls a photo from a URL (a presigned S3 GET) into the cache, in the same
 * slot a camera fetch would use, so save/share work the same way.
 * @param url - Presigned URL.
 * @param nodeId - Owning node.
 * @param photoId - Photo id.
 * @returns `file://` URI of the cached JPEG.
 */
export async function fetchPhotoFromUrl(url: string, nodeId: string, photoId: string): Promise<string> {
  const file = cacheFile(nodeId, photoId, false);
  const status = await downloadIntoCache(url, file);
  if (status !== 200) {
    throw new RecError(REC_ERROR_CODE.NOT_FOUND, `HTTP ${status ?? "error"} for cloud photo ${photoId}`);
  }
  return file.uri;
}

// ---- library (kept copies) ---------------------------------------------------

/** One kept photo. */
export interface PhotoLibraryItem {
  /** `file://` URI of the JPEG. */
  uri: string;
  /** File name, `<photo_id>.jpg`. */
  name: string;
  /** Camera photo id this copy was made from (null for foreign files). */
  photoId: string | null;
  /** Capture time from the id (epoch ms), 0 when unknown. */
  tsMs: number;
  /** Size in bytes. */
  bytes: number;
  /** Modification time (epoch ms), used for ordering. */
  savedAt: number;
}

/**
 * @param nodeId - Owning camera.
 * @returns The camera's photo library directory (created on demand).
 */
export function photoLibraryDir(nodeId: string): Directory {
  const dir = new Directory(Paths.document, PHOTO_LIBRARY_DIR, nodeId);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

/**
 * Lists kept photos, newest first.
 * @param nodeId - Owning camera.
 * @returns Items; empty when nothing was kept or the directory is unreadable.
 */
export function listPhotoLibrary(nodeId: string): PhotoLibraryItem[] {
  try {
    const items: PhotoLibraryItem[] = [];
    for (const entry of photoLibraryDir(nodeId).list()) {
      if (!(entry instanceof File) || entry.extension !== ".jpg") continue;
      const info = entry.info();
      const m = /^([0-9]+)\.jpg$/.exec(entry.name);
      const photoId = m ? m[1] : null;
      items.push({
        uri: entry.uri,
        name: entry.name,
        photoId,
        tsMs: photoId ? startMsFromRecId(photoId) : 0,
        bytes: info.size ?? entry.size ?? 0,
        savedAt: info.modificationTime ?? 0,
      });
    }
    return items.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

/**
 * Keeps a copy of a cached photo in the library.
 * @param nodeId - Owning camera.
 * @param photoId - Photo id (the library file name).
 * @param cachedUri - `file://` URI of the full JPEG in the cache.
 * @returns The library item.
 */
export function savePhotoToLibrary(nodeId: string, photoId: string, cachedUri: string): PhotoLibraryItem {
  const src = new File(cachedUri);
  const dest = new File(photoLibraryDir(nodeId), `${photoId}.jpg`);
  if (dest.exists) dest.delete();
  src.copy(dest);
  const info = dest.info();
  return {
    uri: dest.uri,
    name: dest.name,
    photoId,
    tsMs: startMsFromRecId(photoId),
    bytes: info.size ?? dest.size ?? 0,
    savedAt: info.modificationTime ?? Date.now(),
  };
}

/**
 * Removes a kept photo.
 * @param uri - Item URI from {@link listPhotoLibrary}.
 * @returns Whether the file is gone.
 */
export function deletePhotoLibraryItem(uri: string): boolean {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies a cached photo into the share cache under a user-facing name (the
 * share sheet shows the file name on some targets).
 * @param cachedUri - Source `file://` URI.
 * @param fileName - Name from {@link buildPhotoFileName}.
 * @returns `file://` URI of the copy.
 */
export function stagePhotoForShare(cachedUri: string, fileName: string): string {
  const src = new File(cachedUri);
  const dest = new File(recordingCacheDir(), fileName);
  if (dest.exists) dest.delete();
  src.copy(dest);
  return dest.uri;
}

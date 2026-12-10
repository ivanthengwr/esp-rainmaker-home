/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Directory, File, Paths } from "expo-file-system";
import { REC_CACHE_DIR } from "@shared/utils/constants";

/**
 * Poster thumbnails live in the app cache as JPEG files, one per node and
 * recording, so the recordings sheet can show them with no stream up and
 * `<Image>` reads them from disk instead of holding base64 strings in JS.
 * The OS may purge the cache at any time; a missing file is simply refetched.
 */

/**
 * Directory holding all recording caches (posters, exports). Created on demand.
 * @returns The cache directory.
 */
export function recordingCacheDir(): Directory {
  const dir = new Directory(Paths.cache, REC_CACHE_DIR);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

/**
 * @param nodeId - Owning node.
 * @param recId - Recording id.
 * @returns The poster file (may not exist yet).
 */
function posterFile(nodeId: string, recId: string): File {
  return new File(recordingCacheDir(), `${nodeId}_${recId}.jpg`);
}

/**
 * Returns the cached poster URI, if the file is present.
 * @param nodeId - Owning node.
 * @param recId - Recording id.
 * @returns `file://` URI or null.
 */
export function getCachedPosterUri(nodeId: string, recId: string): string | null {
  try {
    const file = posterFile(nodeId, recId);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/**
 * Stores a poster fetched from the device (raw JPEG bytes; `rec.poster`
 * streams the file in chunks like any other fetch).
 * @param nodeId - Owning node.
 * @param recId - Recording id.
 * @param jpeg - Poster JPEG bytes.
 * @returns `file://` URI of the stored poster.
 */
export function storePoster(nodeId: string, recId: string, jpeg: Uint8Array): string {
  const file = posterFile(nodeId, recId);
  if (file.exists) file.delete();
  file.create();
  file.write(jpeg);
  return file.uri;
}

/**
 * Drops the cached poster of a deleted recording.
 * @param nodeId - Owning node.
 * @param recId - Recording id.
 */
export function removeCachedPoster(nodeId: string, recId: string): void {
  try {
    const file = posterFile(nodeId, recId);
    if (file.exists) file.delete();
  } catch {
    // Best-effort; the cache is disposable.
  }
}

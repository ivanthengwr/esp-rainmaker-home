/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Directory, File, Paths } from "expo-file-system";
import { REC_LIBRARY_DIR } from "@shared/utils/constants";
import { recIdFromLibraryName, startMsFromRecId } from "./recFormat";

/**
 * Recordings the user chose to keep on the phone: MP4 files under the app's
 * documents directory (not the purgeable cache), one folder per camera. They
 * play with no session and no cloud involvement.
 */

/** One kept recording. */
export interface RecLibraryItem {
  /** `file://` URI of the MP4. */
  uri: string;
  /** File name, `<rec_id>.mp4`. */
  name: string;
  /** Camera recording id this copy was made from (null for foreign files). */
  recId: string | null;
  /** Recording start time from the id (epoch ms), 0 when unknown. */
  startMs: number;
  /** Size in bytes. */
  bytes: number;
  /** Modification time (epoch ms), used for ordering. */
  savedAt: number;
}

/**
 * @param nodeId - Owning camera.
 * @returns The camera's library directory (created on demand).
 */
export function libraryDir(nodeId: string): Directory {
  const dir = new Directory(Paths.document, REC_LIBRARY_DIR, nodeId);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

/**
 * Lists kept recordings, newest first.
 * @param nodeId - Owning camera.
 * @returns Items; empty when nothing was kept or the directory is unreadable.
 */
export function listLibrary(nodeId: string): RecLibraryItem[] {
  try {
    const items: RecLibraryItem[] = [];
    for (const entry of libraryDir(nodeId).list()) {
      if (!(entry instanceof File) || entry.extension !== ".mp4") continue;
      const info = entry.info();
      const recId = recIdFromLibraryName(entry.name);
      items.push({
        uri: entry.uri,
        name: entry.name,
        recId,
        startMs: recId ? startMsFromRecId(recId) : 0,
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
 * Removes a kept recording.
 * @param uri - Item URI from {@link listLibrary}.
 * @returns Whether the file is gone.
 */
export function deleteLibraryItem(uri: string): boolean {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
    return true;
  } catch {
    return false;
  }
}

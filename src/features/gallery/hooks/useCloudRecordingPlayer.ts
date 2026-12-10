/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useRef, useCallback } from "react";
import { Alert } from "react-native";

import { exportRecordingToMp4, type RecExportControl } from "@shared/utils/camera/recExport";
import { s3Source } from "@shared/utils/camera/recSource";
import { RecError } from "@shared/utils/camera/recControl";
import { recordingTitle, libraryFileName } from "@shared/utils/camera/recFormat";
import { REC_ERROR_CODE } from "@shared/utils/constants";
import type { CloudRecording } from "@shared/utils/camera/nodeS3";

/** State for a {@link CloudVideoPlayer}. */
export interface UseCloudRecordingPlayerReturn {
  /** Recording being downloaded / played, or null. */
  video: { recId: string; title: string } | null;
  /** Playable URI once ready (presigned URL for MP4 copies, `file://` after a remux). */
  uri: string | null;
  /** Download progress while `uri` is null. */
  progress: { done: number; total: number } | null;
  /** Opens a cloud recording. */
  play: (rec: CloudRecording) => Promise<void>;
  /** Closes the player; a download in progress is cancelled. */
  close: () => void;
}

/**
 * Plays a recording that lives in the bucket. A copy the phone uploaded is
 * an MP4 and streams from a presigned URL; the camera's raw layout is pulled
 * into the app cache and remuxed first (same path as the camera export).
 * @param urlFor - Presigned GET URL for an object key.
 * @returns Player state and actions.
 */
export const useCloudRecordingPlayer = (
  urlFor: (key: string) => string | null
): UseCloudRecordingPlayerReturn => {
  const [video, setVideo] = useState<{ recId: string; title: string } | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const controlRef = useRef<RecExportControl | null>(null);

  const play = useCallback(async (rec: CloudRecording): Promise<void> => {
    if (controlRef.current) return;
    const title = recordingTitle(rec.startMs, rec.recId);
    if (rec.mp4Key) {
      const url = urlFor(rec.mp4Key);
      if (!url) return;
      setVideo({ recId: rec.recId, title });
      setProgress(null);
      setUri(url);
      return;
    }
    const control: RecExportControl = { cancelled: false };
    controlRef.current = control;
    setVideo({ recId: rec.recId, title });
    setUri(null);
    setProgress({ done: 0, total: rec.bytes });
    let lastPercent = -1;
    try {
      const out = await exportRecordingToMp4(
        s3Source(urlFor, rec.keyPrefix),
        {
          rec_id: rec.recId, start_ms: rec.startMs, dur_ms: 0, bytes: rec.bytes,
          w: 0, h: 0, has_audio: true, poster: !!rec.posterKey,
        },
        libraryFileName(rec.recId),
        (done, total) => {
          const percent = Math.floor((done / Math.max(1, total)) * 100);
          if (percent !== lastPercent) {
            lastPercent = percent;
            setProgress({ done, total });
          }
        },
        control
      );
      if (!control.cancelled) setUri(out);
    } catch (err) {
      if (!(err instanceof RecError && err.code === REC_ERROR_CODE.CANCELLED)) {
        if (__DEV__) console.log("[CloudRecordingPlayer] download failed:", err);
        setVideo(null);
        Alert.alert("Download failed", err instanceof Error ? err.message : "Please try again.");
      }
    } finally {
      controlRef.current = null;
    }
  }, [urlFor]);

  const close = useCallback((): void => {
    if (controlRef.current) controlRef.current.cancelled = true;
    setVideo(null);
    setUri(null);
    setProgress(null);
  }, []);

  return { video, uri, progress, play, close };
};

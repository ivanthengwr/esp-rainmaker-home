/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Always-on logs for SD-card playback, kept in release builds so a tester's
 * phone can be followed with `adb logcat -s ReactNativeJS` (unlike the
 * `__DEV__` logs). One line per step, never per frame or per progress tick.
 *
 *   adb logcat -s ReactNativeJS | grep -E "\[(SdPhoto|SdVideo)\]"
 */

/** Tag for full-size and thumbnail photo fetches from the camera's SD card. */
export const SD_PHOTO_TAG = "[SdPhoto]";
/** Tag for recording playback from the camera's SD card. */
export const SD_VIDEO_TAG = "[SdVideo]";

/** Formats an error for one log line (RecError code + message, or the value). */
function errText(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return code ? `${String(code)}: ${err.message}` : err.message;
  }
  return String(err);
}

/** Logs one SD photo step. */
export function logSdPhoto(msg: string, err?: unknown): void {
  console.log(err === undefined ? `${SD_PHOTO_TAG} ${msg}` : `${SD_PHOTO_TAG} ${msg}: ${errText(err)}`);
}

/** Logs one SD video playback step. */
export function logSdVideo(msg: string, err?: unknown): void {
  console.log(err === undefined ? `${SD_VIDEO_TAG} ${msg}` : `${SD_VIDEO_TAG} ${msg}: ${errText(err)}`);
}

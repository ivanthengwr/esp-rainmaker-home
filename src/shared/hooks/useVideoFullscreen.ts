/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { Platform } from "react-native";
import { useEvent } from "expo";
import * as ScreenOrientation from "expo-screen-orientation";
import type { VideoPlayer, VideoViewProps } from "expo-video";

/** Fullscreen options accepted by the `VideoView` (the package does not export the type by name). */
type FullscreenOptions = NonNullable<VideoViewProps["fullscreenOptions"]>;

/** Fullscreen props to spread on an expo-video `VideoView`. */
export interface VideoFullscreenProps {
  /** Enables the fullscreen button and, on Android, sets the fullscreen orientation. */
  fullscreenOptions: FullscreenOptions;
  /** Rotates the app for fullscreen where the player cannot do it itself (iOS). */
  onFullscreenEnter: () => void;
  /** Puts the app back in portrait after fullscreen. */
  onFullscreenExit: () => void;
}

/**
 * Makes the native fullscreen of an expo-video `VideoView` fill the screen in
 * the video's own shape. The app is locked to portrait, so the player's
 * default fullscreen only turns with the phone when the system auto-rotate is
 * on (Android) or never (iOS): a landscape recording then stays letterboxed
 * at the size it already had. Android gets the orientation through
 * `fullscreenOptions` (its fullscreen is a separate activity); iOS shares the
 * app's orientation mask, so the app is turned for as long as the fullscreen
 * lasts. A video of unknown size is treated as landscape, the camera's shape.
 * @param player - Player shown by the `VideoView`.
 * @returns Props to spread on the `VideoView`.
 */
export function useVideoFullscreen(player: VideoPlayer): VideoFullscreenProps {
  const { videoTrack } = useEvent(player, "videoTrackChange", { videoTrack: player.videoTrack });
  const size = videoTrack?.size;
  const portrait = !!size && size.height > size.width;
  /** True while this hook holds the iOS landscape lock. */
  const lockedRef = useRef(false);

  const restorePortrait = useCallback(() => {
    if (!lockedRef.current) return;
    lockedRef.current = false;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch((error) => {
      if (__DEV__) console.log("[VideoFullscreen] portrait restore failed:", error);
    });
  }, []);

  const onFullscreenEnter = useCallback(() => {
    if (Platform.OS !== "ios" || portrait) return;
    lockedRef.current = true;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch((error) => {
      if (__DEV__) console.log("[VideoFullscreen] landscape lock failed:", error);
    });
  }, [portrait]);

  // The player can be closed while still fullscreen: never leave the app turned.
  useEffect(() => restorePortrait, [restorePortrait]);

  const fullscreenOptions = useMemo<FullscreenOptions>(
    () => (Platform.OS === "android"
      ? { enable: true, orientation: portrait ? "portrait" : "landscape" }
      : { enable: true }),
    [portrait]
  );

  return { fullscreenOptions, onFullscreenEnter, onFullscreenExit: restorePortrait };
}

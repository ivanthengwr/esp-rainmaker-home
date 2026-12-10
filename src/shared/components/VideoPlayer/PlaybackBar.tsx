/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback } from "react";
import { View, Text, Pressable } from "react-native";
import Slider from "@react-native-community/slider";
import { Play, Pause, Share2, Trash2, Radio } from "lucide-react-native";
import { useTranslation } from "react-i18next";

import { cameraTheme } from "@shared/theme/cameraTheme";
import { videoPlayerStyles as s } from "@shared/theme/VideoPlayerStyle";
import { formatClockMs } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";
import type { CameraPlaybackState } from "@shared/utils/camera/types";

/** Props for the recording playback bar. */
interface PlaybackBarProps {
  /** Playback state of this session (never `idle` while the bar is shown). */
  playback: CameraPlaybackState;
  /** Pauses playback. */
  onPause: () => void;
  /** Resumes paused playback. */
  onResume: () => void;
  /** Seeks to an absolute position (ms). */
  onSeek: (posMs: number) => void;
  /** Returns this session to live video. */
  onBackToLive: () => void;
  /** Exports and shares this recording (button hidden when omitted). */
  onShare?: () => void;
  /** Deletes this recording (button hidden when omitted). */
  onDelete?: () => void;
  /**
   * `panel`: a card under the video (portrait) with a full-width scrubber and
   * large transport buttons. `overlay`: a glass bar over the bottom of the
   * picture (fullscreen).
   */
  variant?: "panel" | "overlay";
  /** Extra bottom offset (fullscreen safe area). */
  bottomOffset?: number;
}

/**
 * Transport controls while a recording is playing in the live view:
 * play/pause, a seek slider, position/duration, share, delete and "Back to
 * live". The slider shows the drag position while scrubbing and hands the
 * final value to `onSeek` on release, so the once-a-second progress events
 * cannot yank the thumb back mid-drag.
 * @param props - Bar props.
 * @returns The bar element.
 */
const PlaybackBar: React.FC<PlaybackBarProps> = ({
  playback,
  onPause,
  onResume,
  onSeek,
  onBackToLive,
  onShare,
  onDelete,
  variant = "overlay",
  bottomOffset = 0,
}) => {
  const { t } = useTranslation();
  const [scrubPos, setScrubPos] = useState<number | null>(null);
  // Buffering counts as playing for the transport: the device is sending and
  // the pause button must pause it.
  const isPlaying = playback.state === "playing" || playback.state === "buffering";
  const durMs = Math.max(0, playback.durMs);
  const shownPos = scrubPos ?? Math.min(playback.posMs, durMs);

  const handleSlidingComplete = useCallback((value: number) => {
    setScrubPos(null);
    onSeek(value);
  }, [onSeek]);

  const slider = (
    <Slider
      style={variant === "panel" ? s.playbackSliderPanel : s.playbackSlider}
      minimumValue={0}
      maximumValue={durMs > 0 ? durMs : 1}
      value={shownPos}
      disabled={durMs <= 0}
      onSlidingStart={(value: number) => setScrubPos(value)}
      onValueChange={(value: number) => {
        // Only track while the user is dragging; programmatic value updates
        // also fire this callback on Android.
        setScrubPos((prev) => (prev === null ? prev : value));
      }}
      onSlidingComplete={handleSlidingComplete}
      minimumTrackTintColor={variant === "panel" ? cameraTheme.accentLine : "#FFFFFF"}
      maximumTrackTintColor={variant === "panel" ? cameraTheme.hairlineStrong : "rgba(255,255,255,0.3)"}
      thumbTintColor={variant === "panel" ? cameraTheme.accent : "#FFFFFF"}
      {...testProps("slider_playback_seek")}
    />
  );

  const toggleLabel = isPlaying ? t("device.camera.recording.pause") : t("device.camera.recording.play");

  if (variant === "panel") {
    return (
      <View style={s.playbackPanel} {...testProps("view_playback_bar")}>
        {slider}
        <View style={s.playbackTimes}>
          <Text style={s.playbackTime}>{formatClockMs(shownPos)}</Text>
          <Text style={s.playbackTime}>{formatClockMs(durMs)}</Text>
        </View>
        <View style={s.playbackControls}>
          <View style={s.playbackSideStart}>
            <Pressable
              style={({ pressed }) => [s.playbackLiveButton, pressed && { opacity: 0.75 }]}
              onPress={onBackToLive}
              accessibilityLabel={t("device.camera.recording.backToLive")}
              {...testProps("button_playback_back_to_live")}
            >
              <Radio size={15} color={cameraTheme.live} />
              <Text style={s.playbackLiveText}>{t("device.camera.ui.playback.live")}</Text>
            </Pressable>
          </View>
          <Pressable
            style={({ pressed }) => [s.playbackMainButton, pressed && { transform: [{ scale: 0.94 }] }]}
            onPress={isPlaying ? onPause : onResume}
            accessibilityLabel={toggleLabel}
            {...testProps("button_playback_toggle")}
          >
            {isPlaying ? (
              <Pause size={24} color="#FFFFFF" fill="#FFFFFF" />
            ) : (
              <Play size={24} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 3 }} />
            )}
          </Pressable>
          <View style={s.playbackSideEnd}>
            {onShare && (
              <Pressable
                style={({ pressed }) => [s.playbackIconButton, pressed && { opacity: 0.75 }]}
                onPress={onShare}
                accessibilityLabel={t("device.camera.recording.share")}
                {...testProps("button_playback_share")}
              >
                <Share2 size={18} color={cameraTheme.text} />
              </Pressable>
            )}
            {onDelete && (
              <Pressable
                style={({ pressed }) => [s.playbackIconButton, pressed && { opacity: 0.75 }]}
                onPress={onDelete}
                accessibilityLabel={t("device.camera.recording.delete")}
                {...testProps("button_playback_delete")}
              >
                <Trash2 size={18} color={cameraTheme.danger} />
              </Pressable>
            )}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      style={[s.playbackOverlay, { bottom: 12 + bottomOffset }]}
      {...testProps("view_playback_bar")}
    >
      <Pressable
        style={s.playbackOverlayButton}
        onPress={isPlaying ? onPause : onResume}
        accessibilityLabel={toggleLabel}
        {...testProps("button_playback_toggle")}
      >
        {isPlaying ? (
          <Pause size={20} color="#FFFFFF" fill="#FFFFFF" />
        ) : (
          <Play size={20} color="#FFFFFF" fill="#FFFFFF" />
        )}
      </Pressable>

      <Text style={s.playbackOverlayTime}>{formatClockMs(shownPos)}</Text>
      {slider}
      <Text style={s.playbackOverlayTime}>{formatClockMs(durMs)}</Text>

      {onShare && (
        <Pressable
          style={s.playbackOverlayButton}
          onPress={onShare}
          accessibilityLabel={t("device.camera.recording.share")}
          {...testProps("button_playback_share")}
        >
          <Share2 size={18} color="#FFFFFF" />
        </Pressable>
      )}

      {onDelete && (
        <Pressable
          style={s.playbackOverlayButton}
          onPress={onDelete}
          accessibilityLabel={t("device.camera.recording.delete")}
          {...testProps("button_playback_delete")}
        >
          <Trash2 size={18} color={cameraTheme.danger} />
        </Pressable>
      )}

      <Pressable
        style={({ pressed }) => [s.playbackLiveButton, pressed && { opacity: 0.75 }]}
        onPress={onBackToLive}
        accessibilityLabel={t("device.camera.recording.backToLive")}
        {...testProps("button_playback_back_to_live")}
      >
        <Radio size={15} color={cameraTheme.live} />
        <Text style={s.playbackLiveText}>{t("device.camera.ui.playback.live")}</Text>
      </Pressable>
    </View>
  );
};

export default PlaybackBar;

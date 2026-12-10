/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from "react-native";
import { Play, Maximize2, Minimize2, Info, WifiOff, RotateCw } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { cameraTheme } from "@shared/theme/cameraTheme";
import { videoPlayerStyles as s, HUD_EDGE } from "@shared/theme/VideoPlayerStyle";
import { testProps } from "@shared/utils/testProps";
import ConnectionStateBadge from "./ConnectionStateBadge";
import RecordingBadge from "./RecordingBadge";
import PlaybackSourceBadge from "./PlaybackSourceBadge";
import LinkQualityPill from "./LinkQualityPill";
import { ConnectionState } from "@src/types/global";
import type { ControlsProps } from "@src/types/global";

/** Maps the hook's connection state string to the badge enum. */
const toConnectionState = (state: ControlsProps["connectionState"]): ConnectionState => {
  switch (state) {
    case "connected":
      return ConnectionState.CONNECTED;
    case "live":
      return ConnectionState.LIVE;
    case "error":
      return ConnectionState.ERROR;
    default:
      return ConnectionState.DISCONNECTED;
  }
};

/**
 * Controls Component
 *
 * The live view's heads-up display, drawn over the picture in both portrait
 * and fullscreen:
 * - top-left: LIVE / CONNECTING status, REC timer, and PLAYBACK + storage
 *   source while a recording plays
 * - link pill (LAN / remote + codec, resolution, frame rate, bitrate) that
 *   opens the stream details; bottom-left in portrait, top-right in fullscreen
 * - fullscreen toggle (portrait, bottom-right) or "Exit full screen"
 *   (fullscreen, top-right; the Android back button does the same)
 * - centre: tap-to-go-live, connecting spinner, buffering, or the
 *   recoverable error with Retry
 *
 * The container passes touches through (`box-none`) so a tap on the picture
 * still reaches the player's tap catcher.
 */
const Controls: React.FC<ControlsProps> = ({
  isPlaying,
  isFullscreen,
  hasVideoStream,
  isLoading,
  error,
  connectionState,
  disabled = false,
  onPlayPress,
  onFullscreenPress,
  onLongPress,
  onStatsPress,
  safeAreaInsets,
  isRecording = false,
  recordingElapsedMs = 0,
  isPlaybackActive = false,
  isBuffering = false,
  playbackSource = null,
  sessionPath = null,
  stats = null,
  statsOpen = false,
}) => {
  const { t } = useTranslation();
  const insets = isFullscreen && safeAreaInsets
    ? safeAreaInsets
    : { top: 0, right: 0, bottom: 0, left: 0 };
  const top = HUD_EDGE + insets.top;
  const left = HUD_EDGE + insets.left;
  const right = HUD_EDGE + insets.right;
  const bottom = HUD_EDGE + insets.bottom;
  const suffix = isFullscreen ? "_fullscreen" : "";

  const isLive = connectionState === "live";
  const showConnecting = !error && (isLoading || (isPlaying && !hasVideoStream));
  const showError = !!error && !isLoading;
  const showIdle = !isPlaying && !hasVideoStream && !isLoading && !error;
  const showBuffering = isBuffering && !isLoading && !showConnecting;
  const showStatus = connectionState !== "disconnected" || isPlaying;
  const showPlayback = isPlaying && isPlaybackActive;

  const linkPill = isLive ? (
    <LinkQualityPill
      path={sessionPath}
      stats={stats}
      onPress={onStatsPress}
      active={statsOpen}
      qaId={isFullscreen ? "button_video_stats_info" : "button_video_stats_info_portrait"}
    />
  ) : null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* Centre: one state at a time */}
      {showConnecting && (
        <View style={[s.centerLayer, s.centerDim]} pointerEvents="none">
          <ActivityIndicator size="large" color="#FFFFFF" />
          <Text style={s.centerCaption}>{t("device.camera.ui.connecting")}</Text>
        </View>
      )}
      {showBuffering && (
        <View style={[s.centerLayer, s.centerDim]} pointerEvents="none">
          <ActivityIndicator color="#FFFFFF" />
          <Text style={s.centerCaption}>{t("device.camera.recording.buffering")}</Text>
        </View>
      )}
      {showError && (
        <View style={[s.centerLayer, s.centerDim]} pointerEvents="box-none">
          <View style={s.errorCircle}>
            <WifiOff size={24} color={cameraTheme.danger} />
          </View>
          <Text style={s.centerTitle}>{t("device.camera.ui.connectionLost")}</Text>
          <Pressable
            style={({ pressed }) => [s.retryButton, (pressed || disabled) && { opacity: 0.7 }]}
            onPress={onPlayPress}
            disabled={disabled}
            {...testProps(`button_video_play${suffix}`)}
          >
            <RotateCw size={14} color={cameraTheme.text} />
            <Text style={s.retryText}>{t("device.camera.ui.retry")}</Text>
          </Pressable>
        </View>
      )}
      {showIdle && (
        <View style={s.centerLayer} pointerEvents="box-none">
          <Pressable
            style={({ pressed }) => [
              s.playCircle,
              disabled && s.playCircleDisabled,
              pressed && { transform: [{ scale: 0.94 }] },
            ]}
            onPress={onPlayPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={t("device.camera.ui.tapToGoLive")}
            {...testProps(`button_video_play${suffix}`)}
          >
            <Play size={28} color="#FFFFFF" fill="#FFFFFF" style={{ marginLeft: 3 }} />
          </Pressable>
          <Text style={s.centerCaption}>
            {t(disabled ? "device.camera.ui.unavailable" : "device.camera.ui.tapToGoLive")}
          </Text>
        </View>
      )}

      {/* Top row */}
      <View style={[s.hudTop, { top, left, right }]} pointerEvents="box-none">
        <View style={s.hudCluster} pointerEvents="box-none">
          {showPlayback ? (
            <>
              <View style={[s.hudPill, s.playbackPill]} pointerEvents="none">
                <Play size={10} color="#FFFFFF" fill="#FFFFFF" />
                <Text style={s.hudPillText}>{t("device.camera.ui.status.playback")}</Text>
              </View>
              {playbackSource && <PlaybackSourceBadge source="sd" via={playbackSource} inline />}
            </>
          ) : (
            showStatus && (
              <ConnectionStateBadge
                state={toConnectionState(connectionState)}
                testId={`connection_state_badge_${isFullscreen ? "fullscreen" : "portrait"}`}
              />
            )
          )}
          {isPlaying && isRecording && <RecordingBadge elapsedMs={recordingElapsedMs} />}
        </View>
        {isFullscreen && (
          <View style={s.hudCluster} pointerEvents="box-none">
            {linkPill}
            {isLive && onStatsPress && !linkPill && (
              <Pressable style={s.glassButton} onPress={onStatsPress} {...testProps("button_video_stats_info")}>
                <Info size={18} color="#FFFFFF" />
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [s.exitPill, pressed && s.hudPillPressed]}
              onPress={onFullscreenPress}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("device.camera.ui.exitFullscreen")}
              {...testProps("button_video_close_fullscreen")}
            >
              <Minimize2 size={15} color="#FFFFFF" />
              <Text style={s.exitText}>{t("device.camera.ui.exitFullscreen")}</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Bottom row (portrait): link pill + fullscreen */}
      {!isFullscreen && (
        <View style={[s.hudBottom, { left, right, bottom }]} pointerEvents="box-none">
          <View style={s.hudCluster} pointerEvents="box-none">{linkPill}</View>
          <Pressable
            style={({ pressed }) => [s.glassButton, pressed && s.hudPillPressed, disabled && { opacity: 0.5 }]}
            onPress={onFullscreenPress}
            disabled={disabled}
            hitSlop={6}
            accessibilityLabel={t("device.camera.ui.fullscreen")}
            {...testProps("button_video_fullscreen")}
          >
            <Maximize2 size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      )}

      {/* Long press (fullscreen, optional) */}
      {isFullscreen && isPlaying && onLongPress && (
        <Pressable
          style={StyleSheet.absoluteFill}
          onLongPress={onLongPress}
          delayLongPress={500}
          hitSlop={0}
        />
      )}
    </View>
  );
};

export default Controls;

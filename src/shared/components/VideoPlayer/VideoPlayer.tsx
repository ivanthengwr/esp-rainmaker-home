/*
 * SPDX-FileCopyrightText: 2025 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback, useEffect, useRef } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { Portal } from "react-native-paper";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

// WebRTC
import { RTCView } from "react-native-webrtc";

// Styles
import { videoPlayerStyles, HUD_EDGE, HUD_PILL_HEIGHT } from "@shared/theme/VideoPlayerStyle";

// Components
import Controls from "./Controls";
import Stats from "./Stats";
import MediaOverlay from "./MediaOverlay";
import PlaybackBar from "./PlaybackBar";
import DetectionOverlay from "./DetectionOverlay";

// Constants
import { CAMERA_CONTROLS_AUTO_HIDE_MS } from "@shared/utils/constants";

// Utils
import { testProps } from "@shared/utils/testProps";

// Types
import type { VideoPlayerProps } from "@src/types/global";

/** Backdrop of the picture before the stream starts. */
const IDLE_GRADIENT = ["#3A4A63", "#1E293B"] as const;
const SCRIM_TOP = ["rgba(0,0,0,0.5)", "rgba(0,0,0,0)"] as const;
const SCRIM_BOTTOM = ["rgba(0,0,0,0)", "rgba(0,0,0,0.45)"] as const;

/**
 * VideoPlayer Component
 * The camera live view: the WebRTC picture with an on-video HUD (status,
 * REC, link quality, fullscreen), the centre call-to-action (go live,
 * connecting, retry), live detection boxes, the phone-camera self-view, a
 * tap-to-show stop button, and the recording playback transport. Portrait
 * fits the parent's width at 16:9; fullscreen covers the screen in a Portal
 * (orientation is handled by expo-screen-orientation).
 * @param props - VideoPlayer component props
 * @returns JSX component for video player
 */
const VideoPlayer: React.FC<VideoPlayerProps> = ({
  isPlaying,
  onPlayPress,
  onFullscreenPress,
  isFullscreen,
  videoStream,
  isLoading = false,
  error = null,
  connectionState = "disconnected",
  stats = null,
  setStatsUpdatesEnabled,
  disabled = false,
  onStop,
  isMicEnabled = false,
  onMicToggle,
  isSpeakerMuted = false,
  onSpeakerToggle,
  isCameraEnabled = false,
  onCameraToggle,
  localVideoStream = null,
  isRecording = false,
  recordingElapsedMs = 0,
  onRecordToggle,
  playback = null,
  detectionBoxes,
  detectionFrame,
  onPlaybackPause,
  onPlaybackResume,
  onPlaybackSeek,
  onBackToLive,
  onPlaybackShare,
  onPlaybackDelete,
  playbackSource = null,
  sessionPath = null,
}) => {
  const { t } = useTranslation();
  const [showStats, setShowStats] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const insets = useSafeAreaInsets();
  const hideTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Whether the in-video media overlay (stop button + fullscreen toggles) is usable.
  const hasMediaControls = isPlaying && !!onStop;
  // A recording is playing in this session (same tracks, recorded frames).
  const isPlaybackActive = !!playback && playback.state !== "idle";
  /** Recording frames are in flight but the phone still holds them. */
  const isBuffering = !!playback && playback.state === "buffering";
  const hasPlaybackBar = isPlaying && isPlaybackActive && !!onBackToLive;
  const hasVideo = !!videoStream;

  // The stats poll (1 Hz) runs while frames arrive: it feeds the HUD's
  // quality pill and the details panel alike.
  useEffect(() => {
    setStatsUpdatesEnabled?.(true, isPlaying && hasVideo);
  }, [isPlaying, hasVideo, setStatsUpdatesEnabled]);

  // Auto-hide the media overlay a few seconds after it is shown.
  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (showControls) {
      hideTimerRef.current = setTimeout(() => setShowControls(false), CAMERA_CONTROLS_AUTO_HIDE_MS);
    }
    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [showControls]);

  // Hide the overlay and the details whenever the stream stops.
  useEffect(() => {
    if (!isPlaying) {
      setShowControls(false);
      setShowStats(false);
    }
  }, [isPlaying]);

  const handleStatsPress = useCallback(() => {
    setShowStats((prev) => !prev);
  }, []);

  const handleTapToDismiss = useCallback(() => {
    if (showStats) setShowStats(false);
  }, [showStats]);

  // Tap on the playing video toggles the media overlay (and dismisses stats in fullscreen).
  const handleVideoTap = useCallback(() => {
    if (isFullscreen && showStats) setShowStats(false);
    setShowControls((prev) => !prev);
  }, [isFullscreen, showStats]);

  /**
   * Everything drawn inside the picture, shared by portrait and fullscreen.
   * @param fullscreen - Laying out for the fullscreen Portal (safe-area offsets).
   * @returns The stage layers, back to front.
   */
  const renderStage = (fullscreen: boolean) => {
    const top = fullscreen ? insets.top : 0;
    const right = fullscreen ? insets.right : 0;
    // The self-view sits under the HUD's top-right controls in fullscreen.
    const selfViewTop = HUD_EDGE + top + (fullscreen ? HUD_PILL_HEIGHT + 18 : 0);
    return (
      <>
        {!isPlaying && (
          <LinearGradient
            colors={IDLE_GRADIENT}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        )}

        {isPlaying && videoStream && (
          <RTCView
            streamURL={videoStream.toURL()}
            style={videoPlayerStyles.videoElement}
            objectFit="contain"
            mirror={false}
            zOrder={0}
          />
        )}

        {/* Soft top / bottom scrims keep the HUD legible on bright scenes */}
        {isPlaying && hasVideo && (
          <>
            <LinearGradient colors={SCRIM_TOP} style={videoPlayerStyles.scrimTop} pointerEvents="none" />
            <LinearGradient colors={SCRIM_BOTTOM} style={videoPlayerStyles.scrimBottom} pointerEvents="none" />
          </>
        )}

        {/* Self-view while the phone camera is streamed to the device */}
        {isPlaying && isCameraEnabled && localVideoStream && (
          <View
            style={[
              videoPlayerStyles.localPreview,
              fullscreen && videoPlayerStyles.localPreviewFullscreen,
              { top: selfViewTop, right: HUD_EDGE + right },
            ]}
            pointerEvents="none"
          >
            <RTCView
              streamURL={localVideoStream.toURL()}
              style={videoPlayerStyles.videoElement}
              objectFit="cover"
              mirror={true}
              zOrder={1}
            />
          </View>
        )}

        {/* Live detection boxes from the camera (faces / gestures) */}
        {isPlaying && !isPlaybackActive && detectionBoxes && detectionBoxes.length > 0 && (
          <DetectionOverlay
            boxes={detectionBoxes}
            frame={detectionFrame ?? { width: 16, height: 9 }}
            labelFor={(l) => t(`device.camera.gesture.names.${l}`, { defaultValue: l })}
          />
        )}

        {/* Tap anywhere on the playing picture to show the stop button */}
        {hasMediaControls && (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleVideoTap}
            {...testProps(fullscreen ? "video_tap_catcher_fullscreen" : "video_tap_catcher")}
          />
        )}

        {/* HUD and centre states */}
        <Controls
          isPlaying={isPlaying}
          isFullscreen={fullscreen}
          hasVideoStream={hasVideo}
          isLoading={isLoading}
          error={error}
          connectionState={connectionState}
          disabled={disabled}
          onPlayPress={onPlayPress}
          onFullscreenPress={onFullscreenPress}
          onLongPress={undefined}
          onStatsPress={handleStatsPress}
          safeAreaInsets={fullscreen ? insets : undefined}
          isRecording={isRecording}
          recordingElapsedMs={recordingElapsedMs}
          isPlaybackActive={isPlaybackActive}
          isBuffering={isBuffering}
          playbackSource={hasPlaybackBar ? playbackSource : null}
          sessionPath={sessionPath}
          stats={stats}
          statsOpen={showStats}
        />

        {hasMediaControls && showControls && (
          <MediaOverlay
            isFullscreen={fullscreen}
            onStop={onStop!}
            isMicEnabled={isMicEnabled}
            onMicToggle={onMicToggle ?? (() => {})}
            isSpeakerMuted={isSpeakerMuted}
            onSpeakerToggle={onSpeakerToggle ?? (() => {})}
            isCameraEnabled={isCameraEnabled}
            onCameraToggle={onCameraToggle}
            isRecording={isRecording}
            onRecordToggle={onRecordToggle}
            mediaTogglesDisabled={isPlaybackActive}
            raised={fullscreen && hasPlaybackBar}
            safeAreaInsets={fullscreen ? insets : undefined}
          />
        )}

        {/* Recording transport over the picture (fullscreen only; portrait shows it below) */}
        {fullscreen && hasPlaybackBar && (
          <PlaybackBar
            variant="overlay"
            playback={playback!}
            onPause={onPlaybackPause ?? (() => {})}
            onResume={onPlaybackResume ?? (() => {})}
            onSeek={onPlaybackSeek ?? (() => {})}
            onBackToLive={onBackToLive!}
            onShare={onPlaybackShare}
            onDelete={onPlaybackDelete}
            bottomOffset={insets.bottom}
          />
        )}
      </>
    );
  };

  // Portrait: the picture at the parent's width, then the transport and details below it.
  const portraitPlayer = !isFullscreen ? (
    <View {...testProps("view_video_player")}>
      <View style={videoPlayerStyles.container}>
        <View style={videoPlayerStyles.videoContainer}>{renderStage(false)}</View>
      </View>

      {hasPlaybackBar && (
        <PlaybackBar
          variant="panel"
          playback={playback!}
          onPause={onPlaybackPause ?? (() => {})}
          onResume={onPlaybackResume ?? (() => {})}
          onSeek={onPlaybackSeek ?? (() => {})}
          onBackToLive={onBackToLive!}
          onShare={onPlaybackShare}
          onDelete={onPlaybackDelete}
        />
      )}

      <Stats
        isVisible={showStats}
        isFullscreen={false}
        isPlaying={isPlaying}
        stats={stats}
        onDismiss={handleTapToDismiss}
      />
    </View>
  ) : null;

  // Fullscreen: covers the whole screen, including the status bar and notch areas.
  const fullscreenPlayer = isFullscreen ? (
    <Portal>
      <View
        style={[
          videoPlayerStyles.fullscreenContainer,
          {
            top: -insets.top,
            left: -insets.left,
            bottom: -insets.bottom,
            right: -insets.right,
          },
        ]}
      >
        {renderStage(true)}
        <Stats
          isVisible={showStats}
          isFullscreen={true}
          isPlaying={isPlaying}
          stats={stats}
          onDismiss={handleTapToDismiss}
        />
      </View>
    </Portal>
  ) : null;

  return (
    <>
      {isFullscreen && <StatusBar hidden={true} />}
      {portraitPlayer}
      {fullscreenPlayer}
    </>
  );
};

export default VideoPlayer;

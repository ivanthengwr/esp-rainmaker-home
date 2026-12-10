/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Pressable } from "react-native";
import { Mic, MicOff, Volume2, VolumeX, Square, Video, VideoOff, Circle } from "lucide-react-native";
import { useTranslation } from "react-i18next";

import { cameraTheme } from "@shared/theme/cameraTheme";
import { videoPlayerStyles } from "@shared/theme/VideoPlayerStyle";
import { testProps } from "@shared/utils/testProps";

/** Props for the in-video media overlay. */
interface MediaOverlayProps {
  /**
   * Whether the player is fullscreen. Portrait shows only the centre stop
   * button (the camera screen's control dock carries the media toggles);
   * fullscreen adds the toggle bar along the bottom edge.
   */
  isFullscreen: boolean;
  /** Stops the stream (center stop-square button). */
  onStop: () => void;
  /** Whether the mic (audio send) is currently on. */
  isMicEnabled: boolean;
  /** Toggles the mic. */
  onMicToggle: () => void;
  /** Whether the incoming device audio is muted. */
  isSpeakerMuted: boolean;
  /** Toggles incoming-audio mute. */
  onSpeakerToggle: () => void;
  /** Whether the phone camera is being sent to the device. */
  isCameraEnabled?: boolean;
  /** Toggles the phone-camera feed; the button is hidden when omitted. */
  onCameraToggle?: () => void;
  /** Safe-area insets, used to keep the toggle row clear of the nav bar in landscape. */
  safeAreaInsets?: { top: number; right: number; bottom: number; left: number };
  /** Whether the device is recording to its SD card (record button turns red). */
  isRecording?: boolean;
  /** Toggles SD recording; the button is hidden when omitted. */
  onRecordToggle?: () => void;
  /**
   * Disables the mic and phone-camera toggles. Set while a recording plays
   * back: the session's tracks carry recorded media, so sending to the device
   * would be meaningless.
   */
  mediaTogglesDisabled?: boolean;
  /** Raises the toggle row above the playback bar. */
  raised?: boolean;
}

/**
 * In-video overlay shown (briefly, tap-to-toggle) while the stream is playing:
 * a centre stop button and, in fullscreen, a glass bar with record, mic-send,
 * incoming-audio mute and phone-camera toggles. The camera toggle sends the
 * phone's front camera to the device screen and is shown only when the
 * caller supplies a handler.
 * @param props - Overlay props.
 * @returns The overlay element.
 */
const MediaOverlay: React.FC<MediaOverlayProps> = ({
  isFullscreen,
  onStop,
  isMicEnabled,
  onMicToggle,
  isSpeakerMuted,
  onSpeakerToggle,
  isCameraEnabled = false,
  onCameraToggle,
  safeAreaInsets,
  isRecording = false,
  onRecordToggle,
  mediaTogglesDisabled = false,
  raised = false,
}) => {
  const { t } = useTranslation();
  const disabledStyle = mediaTogglesDisabled ? videoPlayerStyles.overlayButtonDisabled : null;
  const bottomInset = safeAreaInsets?.bottom ?? 0;
  return (
    <View style={videoPlayerStyles.mediaOverlay} pointerEvents="box-none">
      {/* Centre stop — ends the live view */}
      <Pressable
        style={({ pressed }) => [videoPlayerStyles.overlayStopButton, pressed && { transform: [{ scale: 0.94 }] }]}
        onPress={onStop}
        accessibilityLabel={t("device.camera.ui.stopLive")}
        {...testProps("button_video_stop")}
      >
        <Square size={20} color="#FFFFFF" fill="#FFFFFF" />
      </Pressable>

      {isFullscreen && (
        <View
          style={[
            videoPlayerStyles.overlayBar,
            { bottom: (raised ? 84 : 20) + bottomInset },
          ]}
        >
          {onRecordToggle && (
            <Pressable
              style={[
                videoPlayerStyles.overlayButton,
                isRecording ? videoPlayerStyles.overlayButtonRecording : null,
              ]}
              onPress={onRecordToggle}
              accessibilityLabel={t(isRecording ? "device.camera.recording.stop" : "device.camera.recording.record")}
              {...testProps("button_video_record_toggle")}
            >
              {isRecording ? (
                <Square size={16} color="#FFFFFF" fill="#FFFFFF" />
              ) : (
                <Circle size={20} color={cameraTheme.rec} fill={cameraTheme.rec} />
              )}
            </Pressable>
          )}

          <Pressable
            style={[
              videoPlayerStyles.overlayButton,
              isMicEnabled && !mediaTogglesDisabled ? videoPlayerStyles.overlayButtonActive : null,
              disabledStyle,
            ]}
            onPress={onMicToggle}
            disabled={mediaTogglesDisabled}
            accessibilityLabel={t("device.camera.ui.dock.talk")}
            {...testProps("button_video_mic_toggle")}
          >
            {isMicEnabled ? <Mic size={20} color="#FFFFFF" /> : <MicOff size={20} color="#FFFFFF" />}
          </Pressable>

          <Pressable
            style={videoPlayerStyles.overlayButton}
            onPress={onSpeakerToggle}
            accessibilityLabel={t("device.camera.ui.dock.sound")}
            {...testProps("button_video_speaker_toggle")}
          >
            {isSpeakerMuted ? <VolumeX size={20} color="#FFFFFF" /> : <Volume2 size={20} color="#FFFFFF" />}
          </Pressable>

          {onCameraToggle && (
            <Pressable
              style={[
                videoPlayerStyles.overlayButton,
                isCameraEnabled ? videoPlayerStyles.overlayButtonActive : null,
                disabledStyle,
              ]}
              onPress={onCameraToggle}
              disabled={mediaTogglesDisabled}
              accessibilityLabel={t("device.camera.ui.dock.videoCall")}
              {...testProps("button_video_camera_toggle")}
            >
              {isCameraEnabled ? <Video size={20} color="#FFFFFF" /> : <VideoOff size={20} color="#FFFFFF" />}
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
};

export default MediaOverlay;

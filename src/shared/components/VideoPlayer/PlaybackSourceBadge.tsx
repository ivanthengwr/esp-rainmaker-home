/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, type StyleProp, type ViewStyle } from "react-native";
import { useTranslation } from "react-i18next";
import { Cloud, HardDrive, Smartphone } from "lucide-react-native";

import { videoPlayerStyles } from "@shared/theme/VideoPlayerStyle";
import { testProps } from "@shared/utils/testProps";
import type { CameraSessionPath } from "@shared/utils/camera/types";

/**
 * Where the file being shown is stored: the camera's SD card, a copy kept on
 * this phone, or a copy in the cloud bucket.
 */
export type PlaybackSource = "sd" | "phone" | "cloud";

/** Props for the playback source badge. */
interface PlaybackSourceBadgeProps {
  /** Storage to name. */
  source: PlaybackSource;
  /**
   * SD card only: how the file reaches the phone (camera's Wi-Fi, or through
   * the internet). Named after the storage, never instead of it.
   */
  via?: CameraSessionPath | null;
  /**
   * Laid out by the parent (a HUD row) instead of floating in the top-left
   * corner of the picture.
   */
  inline?: boolean;
  /** Extra positioning (fullscreen safe area). */
  style?: StyleProp<ViewStyle>;
}

/**
 * Glass pill that says where the file being shown is stored: the camera's SD
 * card (with the path it is streamed over), a copy on this phone, or a copy
 * in the cloud bucket. The path of an SD playback is a detail of the SD
 * source: a session through KVS still plays the card, not the cloud.
 * @param props - Badge props.
 * @returns The badge element.
 */
const PlaybackSourceBadge: React.FC<PlaybackSourceBadgeProps> = ({ source, via = null, inline = false, style }) => {
  const { t } = useTranslation();
  const Icon = source === "sd" ? HardDrive : source === "cloud" ? Cloud : Smartphone;
  let label: string;
  if (source === "cloud") {
    label = t("device.camera.recording.sourceCloud");
  } else if (source === "phone") {
    label = t("device.camera.recording.sourcePhone");
  } else if (via === "lan") {
    label = t("device.camera.recording.sourceSdLan");
  } else if (via === "cloud") {
    label = t("device.camera.recording.sourceSdRemote");
  } else {
    label = t("device.camera.recording.sourceSd");
  }
  return (
    <View
      style={[videoPlayerStyles.hudPill, !inline && videoPlayerStyles.floatingBadge, style]}
      pointerEvents="none"
      {...testProps(`badge_playback_source_${source}`)}
    >
      <Icon size={12} color="#FFFFFF" />
      <Text style={videoPlayerStyles.hudPillMeta}>{label}</Text>
    </View>
  );
};

export default PlaybackSourceBadge;

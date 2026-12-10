/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Globe, Wifi } from "lucide-react-native";

import { videoPlayerStyles } from "@shared/theme/VideoPlayerStyle";
import { testProps } from "@shared/utils/testProps";
import type { CameraSessionPath } from "@shared/utils/camera/types";
import type { VideoStats } from "@src/types/global";
import { summarizeStream } from "./streamSummary";

/** Props for the link / quality pill. */
interface LinkQualityPillProps {
  /** How the session reaches the camera (LAN or remote), or null when unknown. */
  path: CameraSessionPath | null;
  /** Latest stream stats (codec, resolution, frame rate, bitrate). */
  stats: VideoStats | null;
  /** Opens / closes the stream details. */
  onPress?: () => void;
  /** The details are open (pill highlighted). */
  active?: boolean;
  /** Test id. */
  qaId: string;
}

/**
 * HUD pill naming the connection path and the measured stream quality, e.g.
 * "LAN | H.264 · 720p · 25 fps · 1.0 Mbps". Tapping it opens the full stream
 * details. Renders nothing until either the path or a measurement is known.
 * @param props - Pill props.
 * @returns The pill, or null.
 */
const LinkQualityPill: React.FC<LinkQualityPillProps> = ({ path, stats, onPress, active = false, qaId }) => {
  const { t } = useTranslation();
  const parts = summarizeStream(stats);
  if (!path && parts.length === 0) return null;
  const Icon = path === "lan" ? Wifi : Globe;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={t("device.camera.ui.details")}
      style={({ pressed }) => [
        videoPlayerStyles.hudPill,
        pressed && videoPlayerStyles.hudPillPressed,
        active && videoPlayerStyles.hudPillActive,
      ]}
      {...testProps(qaId)}
    >
      {path && (
        <>
          <Icon size={12} color="#FFFFFF" />
          <Text style={videoPlayerStyles.hudPillText}>
            {t(path === "lan" ? "device.camera.ui.link.lan" : "device.camera.ui.link.remote")}
          </Text>
        </>
      )}
      {path && parts.length > 0 && <View style={videoPlayerStyles.hudDivider} />}
      {parts.length > 0 && (
        <Text style={videoPlayerStyles.hudPillMeta} numberOfLines={1}>
          {parts.join(" · ")}
        </Text>
      )}
    </Pressable>
  );
};

export default LinkQualityPill;

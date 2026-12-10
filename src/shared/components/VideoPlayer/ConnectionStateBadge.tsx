/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { cameraTheme } from "@shared/theme/cameraTheme";
import { videoPlayerStyles } from "@shared/theme/VideoPlayerStyle";
import type { ConnectionStateBadgeProps } from "@src/types/global";
import { ConnectionState } from "@src/types/global";
import PulseDot from "./PulseDot";

/**
 * ConnectionStateBadge Component
 * Glass status pill drawn over the live view: a breathing green light for
 * LIVE, amber while connecting, red on error and grey when offline.
 * @param props - ConnectionStateBadge component props
 * @returns JSX component for connection state badge
 */
const ConnectionStateBadge: React.FC<ConnectionStateBadgeProps> = ({
  state,
  testId,
}) => {
  const { t } = useTranslation();

  const config = (() => {
    switch (state) {
      case ConnectionState.LIVE:
        return { label: t("device.camera.ui.status.live"), color: cameraTheme.live, pulse: true };
      case ConnectionState.CONNECTED:
        return { label: t("device.camera.ui.status.connecting"), color: cameraTheme.warn, pulse: true };
      case ConnectionState.ERROR:
        return { label: t("device.camera.ui.status.error"), color: cameraTheme.rec, pulse: false };
      case ConnectionState.DISCONNECTED:
      default:
        return { label: t("device.camera.ui.status.offline"), color: cameraTheme.textTertiary, pulse: false };
    }
  })();

  return (
    <View
      style={videoPlayerStyles.hudPill}
      pointerEvents="none"
      {...(testId ? { testID: testId } : {})}
    >
      <PulseDot color={config.color} pulse={config.pulse} />
      <Text style={videoPlayerStyles.hudPillText}>{config.label}</Text>
    </View>
  );
};

export default ConnectionStateBadge;

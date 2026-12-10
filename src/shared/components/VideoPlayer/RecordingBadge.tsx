/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, type StyleProp, type ViewStyle } from "react-native";
import { useTranslation } from "react-i18next";

import { videoPlayerStyles } from "@shared/theme/VideoPlayerStyle";
import { formatClockMs } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";
import PulseDot from "./PulseDot";

/** Props for the REC badge. */
interface RecordingBadgeProps {
  /** Elapsed recording time shown next to the dot. */
  elapsedMs: number;
  /** Extra styling (placement is up to the parent's HUD row). */
  style?: StyleProp<ViewStyle>;
}

/**
 * Red "● REC 0:12" pill shown in the live view's HUD while the device is
 * writing a recording to its SD card. Purely presentational; the parent
 * decides when it is visible and supplies the elapsed time (ticked by the
 * streaming hook).
 * @param props - Badge props.
 * @returns The badge element.
 */
const RecordingBadge: React.FC<RecordingBadgeProps> = ({ elapsedMs, style }) => {
  const { t } = useTranslation();
  return (
    <View
      style={[videoPlayerStyles.hudPill, videoPlayerStyles.recPill, style]}
      pointerEvents="none"
      {...testProps("badge_recording")}
    >
      <PulseDot color="#FFFFFF" pulse />
      <Text style={videoPlayerStyles.hudPillText}>
        {t("device.camera.recording.recording")} {formatClockMs(elapsedMs)}
      </Text>
    </View>
  );
};

export default RecordingBadge;

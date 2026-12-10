/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { Mic, MicOff } from "lucide-react-native";
import { useTranslation } from "react-i18next";

import CameraSettingRow from "./CameraSettingRow";

/** Props for the camera microphone switch. */
export interface CameraMicToggleProps {
  /** The camera's microphone is on (its persisted `Microphone` param). */
  enabled: boolean;
  /** A change is in flight. */
  busy: boolean;
  /** Switch handler. */
  onChange: (enabled: boolean) => void;
}

/**
 * Settings-style row for the camera's own microphone (not the phone's, which
 * the live view's mic button controls). Off stops the camera's audio encoder,
 * so the camera has more CPU for its video and screen.
 * @param props - Toggle props.
 * @returns The row element.
 */
const CameraMicToggle: React.FC<CameraMicToggleProps> = ({ enabled, busy, onChange }) => {
  const { t } = useTranslation();
  return (
    <CameraSettingRow
      icon={enabled ? Mic : MicOff}
      on={enabled}
      title={t("device.camera.mic.title")}
      subtitle={enabled ? t("device.camera.mic.subtitleOn") : t("device.camera.mic.subtitleOff")}
      value={enabled}
      busy={busy}
      onChange={onChange}
      qaId="row_camera_mic"
      switchQaId="switch_camera_mic"
    />
  );
};

export default CameraMicToggle;

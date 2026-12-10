/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { ThumbsUp, ScanFace } from "lucide-react-native";
import { useTranslation } from "react-i18next";

import CameraSettingRow from "./CameraSettingRow";

/** Props for the gesture detection switch. */
export interface GestureDetectToggleProps {
  /** What the camera detects (from `det.status`); faces by default. */
  kind: "face" | "gesture";
  /** Detection switched on (from the camera, or its persisted param). */
  enabled: boolean;
  /** The camera is inferring frames right now (enabled + live stream up). */
  running: boolean;
  /** The camera reported that it has no detector. */
  unavailable: boolean;
  /** A change is in flight. */
  busy: boolean;
  /**
   * Inference is paused on the camera while the phone's own camera is on
   * (two-way video shares the core the decoder needs). The setting is kept;
   * the switch just cannot be changed until the phone camera is off.
   */
  held?: boolean;
  /** Switch handler. */
  onChange: (enabled: boolean) => void;
}

/**
 * Settings-style row that arms the camera's on-device face (or thumbs-up)
 * detection.
 * The subtitle tells the user what the camera is doing: watching, armed for
 * the next stream, or off.
 * @param props - Toggle props.
 * @returns The row element.
 */
const GestureDetectToggle: React.FC<GestureDetectToggleProps> = ({ kind, enabled, running, unavailable, busy, held = false, onChange }) => {
  const { t } = useTranslation();
  const k = kind === "face" ? "face" : "gesture";
  const subtitle = unavailable
    ? t("device.camera.gesture.unavailable")
    : held
      ? t("device.camera.gesture.heldForCamera")
      : !enabled
        ? t(`device.camera.gesture.${k}.subtitleOff`)
        : running
          ? t(`device.camera.gesture.${k}.watching`)
          : t("device.camera.gesture.armed");
  const Icon = kind === "face" ? ScanFace : ThumbsUp;
  const on = enabled && !unavailable;
  return (
    <CameraSettingRow
      icon={Icon}
      on={on}
      title={t(`device.camera.gesture.${k}.title`)}
      subtitle={subtitle}
      subtitleLive={running && enabled && !held}
      value={on}
      disabled={unavailable || held}
      busy={busy}
      onChange={onChange}
      qaId="row_gesture_detect"
      switchQaId="switch_gesture_detect"
    />
  );
};

export default GestureDetectToggle;

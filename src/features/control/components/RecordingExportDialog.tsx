/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Modal, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";

import { cameraTheme as c } from "@shared/theme/cameraTheme";
import { formatMegabytes } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";

/** Props for the export progress dialog. */
export interface RecordingExportDialogProps {
  /** Whether an export is running (dialog shown). */
  visible: boolean;
  /** Bytes transferred so far. */
  doneBytes: number;
  /** Bytes expected. */
  totalBytes: number;
  /** Aborts the export. */
  onCancel: () => void;
  /** Dialog title key; defaults to the SD-card export wording. */
  titleKey?: string;
  /** Progress line key (`{{done}}`, `{{total}}`); defaults to the export wording. */
  progressKey?: string;
  /** Position in a batch ("Item 2 of 5"), shown under the title; omitted for a single item. */
  batchLabel?: string | null;
}

/**
 * Blocking progress dialog shown while a recording is pulled from the camera's
 * SD card and written as an MP4 on the phone, before the share sheet opens.
 * @param props - Dialog props.
 * @returns The dialog element.
 */
const RecordingExportDialog: React.FC<RecordingExportDialogProps> = ({
  visible,
  doneBytes,
  totalBytes,
  onCancel,
  titleKey = "device.camera.recording.exporting",
  progressKey = "device.camera.recording.exportProgress",
  batchLabel = null,
}) => {
  const { t } = useTranslation();
  const fraction = totalBytes > 0 ? Math.min(1, doneBytes / totalBytes) : 0;
  const percent = Math.round(fraction * 100);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
      {...testProps("dialog_recording_export")}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{t(titleKey)}</Text>
          {batchLabel && (
            <Text style={styles.batch} {...testProps("text_export_batch")}>{batchLabel}</Text>
          )}
          <Text style={styles.percent} {...testProps("text_export_percent")}>{percent}%</Text>
          <View style={styles.track} accessibilityRole="progressbar">
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
          <Text style={styles.description}>
            {t(progressKey, {
              done: formatMegabytes(doneBytes),
              total: formatMegabytes(totalBytes),
            })}
          </Text>
          <Pressable
            style={({ pressed }) => [styles.cancelButton, pressed && { opacity: 0.75 }]}
            onPress={onCancel}
            {...testProps("button_cancel_export")}
          >
            <Text style={styles.cancelText}>{t("device.camera.recording.cancel")}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    backgroundColor: c.scrim,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    padding: 22,
    borderRadius: 24,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineStrong,
  },
  title: {
    textAlign: "center",
    fontSize: 17,
    fontWeight: "700",
    color: c.text,
  },
  batch: {
    marginTop: 4,
    textAlign: "center",
    fontSize: 12,
    color: c.textSecondary,
  },
  percent: {
    marginTop: 18,
    textAlign: "center",
    fontSize: 34,
    fontWeight: "700",
    color: c.text,
    fontVariant: ["tabular-nums"],
  },
  track: {
    height: 6,
    marginTop: 14,
    borderRadius: 3,
    backgroundColor: c.surfaceHigh,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 3,
    backgroundColor: c.accentLine,
  },
  description: {
    marginTop: 12,
    textAlign: "center",
    fontSize: 13,
    lineHeight: 18,
    color: c.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  cancelButton: {
    marginTop: 20,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  cancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
});

export default RecordingExportDialog;

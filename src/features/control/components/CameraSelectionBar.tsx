/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { Check, CloudUpload, Download, Trash2 } from "lucide-react-native";

// Utils
import { testProps } from "@shared/utils/testProps";
import { cameraTheme as c } from "@shared/theme/cameraTheme";

/** Props for the multi-select action bar. */
export interface CameraSelectionBarProps {
  /** Number of selected items. */
  count: number;
  /** Progress line while a batch runs (hides the actions), or null. */
  busyLabel: string | null;
  /** Copies the selection to the cloud bucket; undefined hides the action. */
  onUpload?: () => void;
  /** Saves the selection on the phone. */
  onDownload: () => void;
  /** Deletes the selection from the camera (the caller confirms). */
  onDelete: () => void;
  /** Test id suffix (`recordings` / `photos`). */
  qaId: string;
}

/**
 * Bottom bar shown while a sheet is in select mode: upload, save to phone and
 * delete, applied to every selected item. Actions are disabled with nothing
 * selected, and replaced by a progress line while a batch runs.
 * @param props - Bar props.
 * @returns The bar element.
 */
const CameraSelectionBar: React.FC<CameraSelectionBarProps> = ({
  count,
  busyLabel,
  onUpload,
  onDownload,
  onDelete,
  qaId,
}) => {
  const { t } = useTranslation();
  const disabled = count === 0;
  const color = disabled ? c.textTertiary : c.text;

  if (busyLabel) {
    return (
      <View style={styles.bar} {...testProps(`view_selection_busy_${qaId}`)}>
        <ActivityIndicator size="small" color={c.accentText} />
        <Text style={styles.busyText}>{busyLabel}</Text>
      </View>
    );
  }

  return (
    <View style={styles.bar} {...testProps(`view_selection_bar_${qaId}`)}>
      {onUpload && (
        <Pressable
          style={styles.action}
          onPress={onUpload}
          disabled={disabled}
          accessibilityLabel={t("device.camera.cloud.upload")}
          {...testProps(`button_select_upload_${qaId}`)}
        >
          <CloudUpload size={20} color={color} />
          <Text style={[styles.actionText, { color }]}>{t("device.camera.cloud.uploadShort")}</Text>
        </Pressable>
      )}
      <Pressable
        style={styles.action}
        onPress={onDownload}
        disabled={disabled}
        accessibilityLabel={t("device.camera.recording.download")}
        {...testProps(`button_select_download_${qaId}`)}
      >
        <Download size={20} color={color} />
        <Text style={[styles.actionText, { color }]}>{t("device.camera.select.saveShort")}</Text>
      </Pressable>
      <Pressable
        style={styles.action}
        onPress={onDelete}
        disabled={disabled}
        accessibilityLabel={t("device.camera.recording.deleteShort")}
        {...testProps(`button_select_delete_${qaId}`)}
      >
        <Trash2 size={20} color={disabled ? c.textTertiary : c.danger} />
        <Text style={[styles.actionText, { color: disabled ? c.textTertiary : c.danger }]}>
          {t("device.camera.recording.deleteShort")}
        </Text>
      </Pressable>
    </View>
  );
};

/** Props for the round check mark drawn over a selectable row or tile. */
export interface SelectionCheckProps {
  /** Whether the item is selected. */
  selected: boolean;
  /** Overlay placement; `inline` sits in a row, `overlay` floats on a tile. */
  placement?: "inline" | "overlay";
}

/**
 * Check circle for select mode: hollow when unselected, filled when selected.
 * @param props - Check props.
 * @returns The check element.
 */
export const SelectionCheck: React.FC<SelectionCheckProps> = ({ selected, placement = "inline" }) => (
  <View
    style={[
      styles.check,
      placement === "overlay" && styles.checkOverlay,
      selected && styles.checkSelected,
    ]}
  >
    {selected && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
  </View>
);

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    minHeight: 64,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineStrong,
    backgroundColor: c.surface,
  },
  action: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingVertical: 4,
  },
  actionText: {
    fontSize: 11,
    fontWeight: "600",
  },
  busyText: {
    marginLeft: 10,
    fontSize: 14,
    color: c.text,
    fontVariant: ["tabular-nums"],
  },
  check: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: c.textTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  checkOverlay: {
    position: "absolute",
    top: 6,
    left: 6,
    borderColor: "#FFFFFF",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  checkSelected: {
    borderColor: c.accent,
    backgroundColor: c.accent,
  },
});

export default CameraSelectionBar;

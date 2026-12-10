/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { Cloud, HardDrive, Smartphone } from "lucide-react-native";

import { cameraTheme as c } from "@shared/theme/cameraTheme";
import { testProps } from "@shared/utils/testProps";

/** Where a library tab's files live. */
export type CameraStorageTab = "sd" | "phone" | "cloud";

/** Props for the storage switcher. */
export interface CameraStorageTabsProps {
  /** Selected storage. */
  value: CameraStorageTab;
  /** Selects a storage. */
  onChange: (tab: CameraStorageTab) => void;
  /** Item count per storage; omitted or null hides the count. */
  counts?: Partial<Record<CameraStorageTab, number | null>>;
  /** Whether the cloud tab is offered. */
  showCloud: boolean;
  /** Locks the switcher (a batch is running). */
  disabled?: boolean;
  /** Test id prefix (`recordings` / `photos`). */
  qaId: string;
}

const TABS: { key: CameraStorageTab; icon: typeof HardDrive; labelKey: string }[] = [
  { key: "sd", icon: HardDrive, labelKey: "device.camera.ui.storage.sd" },
  { key: "phone", icon: Smartphone, labelKey: "device.camera.ui.storage.phone" },
  { key: "cloud", icon: Cloud, labelKey: "device.camera.ui.storage.cloud" },
];

/**
 * Segmented switcher between the three places a camera file can live: the
 * camera's SD card (where everything is recorded), copies kept on this phone,
 * and copies in the cloud bucket.
 * @param props - Switcher props.
 * @returns The switcher element.
 */
const CameraStorageTabs: React.FC<CameraStorageTabsProps> = ({
  value,
  onChange,
  counts = {},
  showCloud,
  disabled = false,
  qaId,
}) => {
  const { t } = useTranslation();
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {TABS.filter((tab) => showCloud || tab.key !== "cloud").map(({ key, icon: Icon, labelKey }) => {
        const selected = value === key;
        const count = counts[key];
        return (
          <Pressable
            key={key}
            onPress={() => onChange(key)}
            disabled={disabled}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled }}
            style={[styles.tab, selected && styles.tabSelected]}
            {...testProps(`tab_${qaId}_${key}`)}
          >
            <Icon size={15} color={selected ? c.text : c.textSecondary} />
            <Text style={[styles.label, selected && styles.labelSelected]} numberOfLines={1}>
              {t(labelKey)}
            </Text>
            {typeof count === "number" && (
              <Text style={[styles.count, selected && styles.countSelected]}>{count}</Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    padding: 4,
    gap: 4,
    borderRadius: 14,
    backgroundColor: c.surfaceHigh,
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 38,
    borderRadius: 10,
  },
  tabSelected: {
    backgroundColor: c.surface,
    shadowColor: "#0F172A",
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: c.textSecondary,
  },
  labelSelected: {
    color: c.text,
  },
  count: {
    fontSize: 12,
    fontWeight: "600",
    color: c.textTertiary,
    fontVariant: ["tabular-nums"],
  },
  countSelected: {
    color: c.textSecondary,
  },
});

export default CameraStorageTabs;

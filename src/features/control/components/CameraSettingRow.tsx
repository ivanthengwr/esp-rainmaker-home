/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Switch, StyleSheet, ActivityIndicator, Platform } from "react-native";
import type { LucideIcon } from "lucide-react-native";

import { cameraTheme as c } from "@shared/theme/cameraTheme";
import { testProps } from "@shared/utils/testProps";

/** Props for a camera setting row. */
export interface CameraSettingRowProps {
  /** Row icon. */
  icon: LucideIcon;
  /** Icon badge in its "on" colours. */
  on: boolean;
  /** Badge colour while on (accent by default). */
  onColor?: string;
  /** Row title. */
  title: string;
  /** Status line under the title. */
  subtitle: string;
  /** Status line in the live colour (the feature is running right now). */
  subtitleLive?: boolean;
  /** Switch position. */
  value: boolean;
  /** Switch greyed out. */
  disabled?: boolean;
  /** Spinner instead of the switch (a change in flight). */
  busy?: boolean;
  /** Switch handler. */
  onChange: (value: boolean) => void;
  /** Row test id. */
  qaId: string;
  /** Switch test id. */
  switchQaId: string;
}

/**
 * Settings-style row of the camera screen: icon badge, title, status line
 * and a switch. Drawn without a card so rows stack inside a group.
 * @param props - Row props.
 * @returns The row element.
 */
const CameraSettingRow: React.FC<CameraSettingRowProps> = ({
  icon: Icon,
  on,
  onColor = c.accent,
  title,
  subtitle,
  subtitleLive = false,
  value,
  disabled = false,
  busy = false,
  onChange,
  qaId,
  switchQaId,
}) => (
  <View style={styles.row} {...testProps(qaId)}>
    <View style={[styles.icon, on && { backgroundColor: onColor }]}>
      <Icon size={18} color={on ? "#FFFFFF" : c.textSecondary} />
    </View>
    <View style={styles.text}>
      <Text style={styles.title}>{title}</Text>
      <Text style={[styles.subtitle, subtitleLive && styles.subtitleLive]} numberOfLines={2}>
        {subtitle}
      </Text>
    </View>
    {busy ? (
      <ActivityIndicator size="small" color={c.accentText} style={styles.spinner} />
    ) : (
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: c.accent, false: c.switchTrackOff }}
        thumbColor="#FFFFFF"
        ios_backgroundColor={c.switchTrackOff}
        style={Platform.OS === "ios" ? undefined : styles.switchAndroid}
        {...testProps(switchQaId)}
      />
    )}
  </View>
);

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  text: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
  subtitle: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 16,
    color: c.textSecondary,
  },
  subtitleLive: {
    color: c.liveText,
  },
  spinner: {
    width: 51,
  },
  switchAndroid: {
    transform: [{ scaleX: 1.05 }, { scaleY: 1.05 }],
  },
});

export default CameraSettingRow;

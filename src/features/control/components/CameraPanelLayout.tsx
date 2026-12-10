/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { ChevronRight, type LucideIcon } from "lucide-react-native";

import { cameraTheme as c, cameraRadius } from "@shared/theme/cameraTheme";
import { testProps } from "@shared/utils/testProps";

/** Props for a camera screen section. */
export interface CameraSectionProps {
  /** Section title. */
  title: string;
  /** One line under the title. */
  caption?: string;
  /** Icon before the title. */
  icon?: LucideIcon;
  /** Tint of the icon. */
  iconColor?: string;
  /** Section content. */
  children: React.ReactNode;
  /** Test id. */
  qaId?: string;
}

/**
 * Titled block of the camera screen (AI Vision, Library, Camera).
 * @param props - Section props.
 * @returns The section element.
 */
export const CameraSection: React.FC<CameraSectionProps> = ({
  title,
  caption,
  icon: Icon,
  iconColor = c.textSecondary,
  children,
  qaId,
}) => (
  <View style={styles.section} {...(qaId ? testProps(qaId) : {})}>
    <View style={styles.sectionHeader}>
      <View style={styles.sectionTitleRow}>
        {Icon && <Icon size={15} color={iconColor} />}
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {caption ? <Text style={styles.sectionCaption}>{caption}</Text> : null}
    </View>
    {children}
  </View>
);

/**
 * Card that stacks rows with hairline separators (settings-style group).
 * @param props - The rows.
 * @returns The card element.
 */
export const CameraGroup: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.group}>
      {rows.map((row, i) => (
        <React.Fragment key={i}>
          {i > 0 && <View style={styles.separator} />}
          {row}
        </React.Fragment>
      ))}
    </View>
  );
};

/** Props for a library tile. */
export interface CameraLibraryTileProps {
  /** Tile title. */
  title: string;
  /** One line under the title (where the files live). */
  caption: string;
  /** Tile icon. */
  icon: LucideIcon;
  /** Icon tint. */
  tint: string;
  /** Background of the icon badge. */
  tintSoft: string;
  /** Opens the library. */
  onPress: () => void;
  /** Test id. */
  qaId: string;
}

/**
 * Large tappable tile opening one of the camera's libraries (recordings,
 * photos, gallery).
 * @param props - Tile props.
 * @returns The tile element.
 */
export const CameraLibraryTile: React.FC<CameraLibraryTileProps> = ({
  title,
  caption,
  icon: Icon,
  tint,
  tintSoft,
  onPress,
  qaId,
}) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={title}
    style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
    {...testProps(qaId)}
  >
    <View style={styles.tileTop}>
      <View style={[styles.tileIcon, { backgroundColor: tintSoft }]}>
        <Icon size={20} color={tint} />
      </View>
      <ChevronRight size={18} color={c.textTertiary} />
    </View>
    <Text style={styles.tileTitle} numberOfLines={1}>{title}</Text>
    <Text style={styles.tileCaption} numberOfLines={1}>{caption}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  section: {
    marginTop: 28,
  },
  sectionHeader: {
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: c.text,
    letterSpacing: 0.2,
  },
  sectionCaption: {
    marginTop: 4,
    fontSize: 12,
    lineHeight: 17,
    color: c.textTertiary,
  },
  group: {
    borderRadius: cameraRadius.card,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
    overflow: "hidden",
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 64,
    backgroundColor: c.hairlineStrong,
  },
  tile: {
    flex: 1,
    padding: 16,
    borderRadius: cameraRadius.card,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
  },
  tilePressed: {
    backgroundColor: c.surfaceRaised,
  },
  tileTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  tileIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  tileTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: c.text,
  },
  tileCaption: {
    marginTop: 3,
    fontSize: 12,
    color: c.textSecondary,
  },
});

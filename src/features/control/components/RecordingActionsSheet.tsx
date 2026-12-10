/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from "react";
import { View, Text, Modal, Pressable, Image, StyleSheet, ActivityIndicator, Animated } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { Check, Cloud, Film, HardDrive, Share2, Smartphone, Trash2, type LucideIcon } from "lucide-react-native";

import { cameraTheme as c } from "@shared/theme/cameraTheme";
import { formatClockMs, formatMegabytes, recordingTitle } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";
import type { RecListItem } from "@shared/utils/camera/recControl";

/** Props for the recording actions sheet. */
export interface RecordingActionsSheetProps {
  /** Recording the sheet is for; null hides the sheet. */
  item: RecListItem | null;
  /** Cached poster of the recording, if any. */
  posterUri?: string | null;
  /** A copy is kept on this phone. */
  saved: boolean;
  /** A copy is in the cloud bucket. */
  inCloud: boolean;
  /** This recording is being uploaded right now. */
  uploading: boolean;
  /** Another upload is running (the cloud action waits). */
  uploadBusy: boolean;
  /** Closes the sheet. */
  onClose: () => void;
  /** Keeps a copy on the phone. */
  onSave: () => void;
  /** Copies the recording to the cloud bucket (undefined hides the row's action). */
  onUpload?: () => void;
  /** Exports and opens the share sheet. */
  onShare: () => void;
  /** Deletes the recording from the SD card (the caller confirms). */
  onDelete: () => void;
}

/** One storage row: where a copy lives, and the action that puts one there. */
const StorageRow: React.FC<{
  icon: LucideIcon;
  tint: string;
  tintSoft: string;
  title: string;
  caption: string;
  trailing: React.ReactNode;
}> = ({ icon: Icon, tint, tintSoft, title, caption, trailing }) => (
  <View style={styles.storageRow}>
    <View style={[styles.storageIcon, { backgroundColor: tintSoft }]}>
      <Icon size={18} color={tint} />
    </View>
    <View style={styles.storageText}>
      <Text style={styles.storageTitle}>{title}</Text>
      <Text style={styles.storageCaption} numberOfLines={1}>{caption}</Text>
    </View>
    {trailing}
  </View>
);

/** Green "✓ Saved" style status chip. */
const DoneChip: React.FC<{ label: string }> = ({ label }) => (
  <View style={styles.doneChip}>
    <Check size={13} color={c.liveText} strokeWidth={3} />
    <Text style={styles.doneText}>{label}</Text>
  </View>
);

/**
 * Bottom sheet for one recording on the SD card: where its copies live
 * (camera SD card by default, this phone, cloud storage) with the action
 * that adds the missing ones, then share and delete.
 * @param props - Sheet props.
 * @returns The modal element.
 */
const RecordingActionsSheet: React.FC<RecordingActionsSheetProps> = ({
  item,
  posterUri = null,
  saved,
  inCloud,
  uploading,
  uploadBusy,
  onClose,
  onSave,
  onUpload,
  onShare,
  onDelete,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const rise = useRef(new Animated.Value(0)).current;
  const visible = item !== null;

  useEffect(() => {
    if (!visible) {
      rise.setValue(0);
      return;
    }
    Animated.spring(rise, { toValue: 1, friction: 9, tension: 70, useNativeDriver: true }).start();
  }, [visible, rise]);

  if (!item) return null;
  const id = item.rec_id;
  const meta = [
    formatClockMs(item.dur_ms),
    item.w > 0 && item.h > 0 ? `${item.w}×${item.h}` : null,
    item.bytes > 0 ? formatMegabytes(item.bytes) : null,
  ].filter(Boolean).join("  ·  ");

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} {...testProps("modal_recording_actions")}>
      <Pressable style={styles.backdrop} onPress={onClose} {...testProps("backdrop_recording_actions")} />
      <Animated.View
        style={[
          styles.sheet,
          { paddingBottom: 16 + insets.bottom },
          { transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }] },
        ]}
      >
        <View style={styles.grabber} />

        <View style={styles.header}>
          <View style={styles.poster}>
            {posterUri ? (
              <Image source={{ uri: posterUri }} style={styles.posterImage} resizeMode="cover" />
            ) : (
              <Film size={20} color={c.textTertiary} />
            )}
          </View>
          <View style={styles.headerText}>
            <Text style={styles.title} numberOfLines={1}>
              {recordingTitle(item.start_ms, t("device.camera.recording.unsyncedClock"))}
            </Text>
            <Text style={styles.meta} numberOfLines={1}>{meta}</Text>
          </View>
        </View>

        <Text style={styles.sectionLabel}>{t("device.camera.ui.storage.title")}</Text>
        <View style={styles.group}>
          <StorageRow
            icon={HardDrive}
            tint={c.text}
            tintSoft={c.surfaceHigh}
            title={t("device.camera.ui.storage.sdCard")}
            caption={t("device.camera.ui.storage.sdCaption")}
            trailing={<DoneChip label={t("device.camera.ui.storage.default")} />}
          />
          <View style={styles.separator} />
          <StorageRow
            icon={Smartphone}
            tint={c.accentText}
            tintSoft={c.accentSoft}
            title={t("device.camera.ui.storage.thisPhone")}
            caption={t("device.camera.ui.storage.phoneCaption")}
            trailing={
              saved ? (
                <DoneChip label={t("device.camera.ui.storage.saved")} />
              ) : (
                <Pressable
                  style={({ pressed }) => [styles.actionButton, pressed && styles.actionPressed]}
                  onPress={onSave}
                  accessibilityLabel={t("device.camera.recording.download")}
                  {...testProps(`button_download_recording_${id}`)}
                >
                  <Text style={styles.actionText}>{t("device.camera.ui.storage.save")}</Text>
                </Pressable>
              )
            }
          />
          {onUpload && (
            <>
              <View style={styles.separator} />
              <StorageRow
                icon={Cloud}
                tint={c.aiText}
                tintSoft={c.aiSoft}
                title={t("device.camera.ui.storage.cloudStorage")}
                caption={t("device.camera.ui.storage.cloudCaption")}
                trailing={
                  inCloud ? (
                    <DoneChip label={t("device.camera.ui.storage.uploaded")} />
                  ) : uploading ? (
                    <ActivityIndicator size="small" color={c.accentText} style={styles.spinner} />
                  ) : (
                    <Pressable
                      style={({ pressed }) => [
                        styles.actionButton,
                        uploadBusy && styles.actionDisabled,
                        pressed && styles.actionPressed,
                      ]}
                      onPress={onUpload}
                      disabled={uploadBusy}
                      accessibilityLabel={t("device.camera.cloud.upload")}
                      {...testProps(`button_upload_recording_${id}`)}
                    >
                      <Text style={styles.actionText}>{t("device.camera.ui.storage.upload")}</Text>
                    </Pressable>
                  )
                }
              />
            </>
          )}
        </View>

        <View style={styles.footer}>
          <Pressable
            style={({ pressed }) => [styles.footerButton, pressed && styles.actionPressed]}
            onPress={onShare}
            accessibilityLabel={t("device.camera.recording.share")}
            {...testProps(`button_share_recording_${id}`)}
          >
            <Share2 size={18} color={c.text} />
            <Text style={styles.footerText}>{t("device.camera.recording.shareShort")}</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.footerButton, pressed && styles.actionPressed]}
            onPress={onDelete}
            accessibilityLabel={t("device.camera.recording.delete")}
            {...testProps(`button_delete_recording_${id}`)}
          >
            <Trash2 size={18} color={c.danger} />
            <Text style={[styles.footerText, { color: c.danger }]}>
              {t("device.camera.ui.storage.deleteFromSd")}
            </Text>
          </Pressable>
        </View>
      </Animated.View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: c.scrim,
  },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 8,
    paddingHorizontal: 16,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    backgroundColor: c.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineStrong,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: c.hairlineStrong,
    marginBottom: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  poster: {
    width: 96,
    height: 54,
    borderRadius: 10,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceHigh,
  },
  posterImage: {
    width: "100%",
    height: "100%",
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: c.text,
  },
  meta: {
    marginTop: 3,
    fontSize: 12,
    color: c.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  sectionLabel: {
    marginTop: 22,
    marginBottom: 10,
    marginLeft: 4,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.1,
    color: c.textTertiary,
    textTransform: "uppercase",
  },
  group: {
    borderRadius: 18,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 64,
    backgroundColor: c.hairlineStrong,
  },
  storageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  storageIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  storageText: {
    flex: 1,
  },
  storageTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
  storageCaption: {
    marginTop: 2,
    fontSize: 12,
    color: c.textSecondary,
  },
  doneChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    backgroundColor: c.liveSoft,
  },
  doneText: {
    fontSize: 12,
    fontWeight: "700",
    color: c.liveText,
  },
  actionButton: {
    height: 32,
    minWidth: 76,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.accent,
  },
  actionDisabled: {
    opacity: 0.4,
  },
  actionPressed: {
    opacity: 0.75,
  },
  actionText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  spinner: {
    width: 76,
  },
  footer: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  footerButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 48,
    borderRadius: 14,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
  },
  footerText: {
    fontSize: 14,
    fontWeight: "600",
    color: c.text,
  },
});

export default RecordingActionsSheet;

/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Modal, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { X, Share2, Trash2, Download, CloudUpload, Check } from "lucide-react-native";

import { cameraTheme as c } from "@shared/theme/cameraTheme";
import { testProps } from "@shared/utils/testProps";
import ZoomableImage from "@shared/components/ZoomableImage";
import PlaybackSourceBadge, { type PlaybackSource } from "@shared/components/VideoPlayer/PlaybackSourceBadge";
import type { CameraSessionPath } from "@shared/utils/camera/types";

/** Where the shown photo comes from, for the badge and the action set. */
export type PhotoViewerSource = PlaybackSource;

/** Props for the photo viewer. */
export interface PhotoViewerProps {
  /** `file://` URI of the JPEG to show; null hides the viewer. */
  uri: string | null;
  /** True while the full photo is still being fetched (a thumbnail may show meanwhile). */
  loading: boolean;
  /** Title (capture time or file name). */
  title: string;
  /** Where the photo is stored (badge and action set). */
  source: PhotoViewerSource;
  /** SD card photos only: path the photo is fetched over. */
  via?: CameraSessionPath | null;
  /** Whether this photo already has a copy on the phone. */
  saved: boolean;
  /** Whether a copy is in the cloud bucket (camera photos only). */
  inCloud: boolean;
  /** True while the camera is uploading this photo. */
  uploading?: boolean;
  /** Closes the viewer. */
  onClose: () => void;
  /** Keeps a copy on the phone (camera photos only; hidden when saved). */
  onSave?: () => void;
  /** Opens the share sheet. */
  onShare: () => void;
  /** Uploads a copy to the cloud (camera photos, when configured). */
  onUpload?: () => void;
  /** Deletes the photo (after the caller's confirmation). */
  onDelete: () => void;
}

/**
 * Full-screen photo with pinch zoom and the actions that apply to where it
 * lives: a camera photo can be saved, shared, uploaded and deleted from the
 * card; a kept copy can be shared and removed from the phone.
 * @param props - Viewer props.
 * @returns The modal element.
 */
const PhotoViewer: React.FC<PhotoViewerProps> = ({
  uri,
  loading,
  title,
  source,
  via = null,
  saved,
  inCloud,
  uploading = false,
  onClose,
  onSave,
  onShare,
  onUpload,
  onDelete,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const local = source === "phone";

  return (
    <Modal
      visible={uri !== null || loading}
      animationType="fade"
      onRequestClose={onClose}
      {...testProps("modal_photo_viewer")}
    >
      <GestureHandlerRootView
        style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      >
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Pressable
            style={styles.iconButton}
            onPress={onClose}
            hitSlop={8}
            accessibilityLabel={t("device.camera.recording.close")}
            {...testProps("button_close_photo_viewer")}
          >
            <X size={20} color="#FFFFFF" />
          </Pressable>
        </View>

        <View style={styles.imageWrap}>
          {uri ? <ZoomableImage uri={uri} /> : null}
          {loading && (
            <View style={styles.loading} pointerEvents="none">
              <ActivityIndicator size="large" color="#FFFFFF" />
            </View>
          )}
          <PlaybackSourceBadge source={source} via={via} />
        </View>

        <View style={styles.actions}>
          {!local && onSave && (
            <Pressable
              style={styles.action}
              onPress={onSave}
              disabled={saved || loading}
              accessibilityLabel={t("device.camera.photo.save")}
              {...testProps("button_photo_save")}
            >
              <View style={[styles.actionCircle, saved && styles.actionCircleDone]}>
                {saved ? (
                  <Check size={20} color={c.live} strokeWidth={2.5} />
                ) : (
                  <Download size={20} color={loading ? c.textTertiary : "#FFFFFF"} />
                )}
              </View>
              <Text style={[styles.actionText, (saved || loading) && styles.actionTextDim]}>
                {t(saved ? "device.camera.recording.savedTag" : "device.camera.photo.save")}
              </Text>
            </Pressable>
          )}
          <Pressable
            style={styles.action}
            onPress={onShare}
            disabled={loading}
            accessibilityLabel={t("device.camera.photo.share")}
            {...testProps("button_photo_share")}
          >
            <View style={styles.actionCircle}>
              <Share2 size={20} color={loading ? c.textTertiary : "#FFFFFF"} />
            </View>
            <Text style={[styles.actionText, loading && styles.actionTextDim]}>
              {t("device.camera.recording.shareShort")}
            </Text>
          </Pressable>
          {!local && onUpload && (
            <Pressable
              style={styles.action}
              onPress={onUpload}
              disabled={inCloud || uploading}
              accessibilityLabel={t("device.camera.cloud.upload")}
              {...testProps("button_photo_upload")}
            >
              <View style={[styles.actionCircle, inCloud && styles.actionCircleDone]}>
                {uploading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : inCloud ? (
                  <Check size={20} color={c.live} strokeWidth={2.5} />
                ) : (
                  <CloudUpload size={20} color="#FFFFFF" />
                )}
              </View>
              <Text style={[styles.actionText, inCloud && styles.actionTextDim]}>
                {t(uploading
                  ? "device.camera.cloud.uploadingShort"
                  : inCloud ? "device.camera.cloud.inCloud" : "device.camera.cloud.uploadShort")}
              </Text>
            </Pressable>
          )}
          <Pressable
            style={styles.action}
            onPress={onDelete}
            accessibilityLabel={t(local ? "device.camera.recording.deleteLocal" : "device.camera.photo.delete")}
            {...testProps("button_photo_delete")}
          >
            <View style={[styles.actionCircle, styles.actionCircleDanger]}>
              <Trash2 size={20} color={c.danger} />
            </View>
            <Text style={[styles.actionText, { color: c.danger }]}>
              {t("device.camera.recording.deleteShort")}
            </Text>
          </Pressable>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000000",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  imageWrap: {
    flex: 1,
    justifyContent: "center",
  },
  loading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: {
    flexDirection: "row",
    justifyContent: "space-evenly",
    paddingTop: 14,
    paddingBottom: 10,
  },
  action: {
    alignItems: "center",
    gap: 7,
    minWidth: 72,
  },
  actionCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  actionCircleDone: {
    backgroundColor: c.liveSoft,
  },
  actionCircleDanger: {
    backgroundColor: "rgba(231,76,60,0.2)",
  },
  actionText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  actionTextDim: {
    color: "rgba(255,255,255,0.5)",
  },
});

export default PhotoViewer;

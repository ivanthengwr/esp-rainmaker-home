/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Modal, Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useVideoPlayer, VideoView } from "expo-video";
import { X, Share2, Trash2 } from "lucide-react-native";

import { cameraTheme as c } from "@shared/theme/cameraTheme";
import { testProps } from "@shared/utils/testProps";
import PlaybackSourceBadge from "@shared/components/VideoPlayer/PlaybackSourceBadge";
import { useVideoFullscreen } from "@shared/hooks/useVideoFullscreen";

/** Props for the on-phone recording player. */
export interface LocalRecordingPlayerProps {
  /** `file://` URI of the MP4 to play; null hides the player. */
  uri: string | null;
  /** Title shown above the video (file name or recording date). */
  title: string;
  /** Closes the player. */
  onClose: () => void;
  /** Opens the share sheet for this file. */
  onShare: () => void;
  /** Deletes this file (after the caller's confirmation). */
  onDelete: () => void;
}

/**
 * Plays a recording that lives on the phone (exported MP4) with the native
 * player controls. Nothing here touches the camera or the cloud.
 * @param props - Player props.
 * @returns The modal element.
 */
const LocalRecordingPlayer: React.FC<LocalRecordingPlayerProps> = ({
  uri,
  title,
  onClose,
  onShare,
  onDelete,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // A null source keeps the player idle while the modal is hidden.
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    if (uri) p.play();
  });
  const fullscreen = useVideoFullscreen(player);

  return (
    <Modal
      visible={uri !== null}
      animationType="slide"
      onRequestClose={onClose}
      {...testProps("modal_local_recording_player")}
    >
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Pressable
            style={styles.iconButton}
            onPress={onClose}
            hitSlop={8}
            accessibilityLabel={t("device.camera.recording.close")}
            {...testProps("button_close_local_player")}
          >
            <X size={20} color="#FFFFFF" />
          </Pressable>
        </View>

        <View style={styles.videoWrap}>
          <VideoView
            player={player}
            style={styles.video}
            contentFit="contain"
            nativeControls
            {...fullscreen}
            {...testProps("view_local_recording_video")}
          />
          <PlaybackSourceBadge source="phone" />
        </View>

        <View style={styles.actions}>
          <Pressable
            style={styles.action}
            onPress={onShare}
            accessibilityLabel={t("device.camera.recording.share")}
            {...testProps("button_local_share")}
          >
            <Share2 size={18} color="#FFFFFF" />
            <Text style={styles.actionText}>{t("device.camera.recording.shareShort")}</Text>
          </Pressable>
          <Pressable
            style={styles.action}
            onPress={onDelete}
            accessibilityLabel={t("device.camera.recording.deleteLocal")}
            {...testProps("button_local_delete")}
          >
            <Trash2 size={18} color={c.danger} />
            <Text style={[styles.actionText, { color: c.danger }]}>
              {t("device.camera.recording.deleteShort")}
            </Text>
          </Pressable>
        </View>
      </View>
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
  videoWrap: {
    flex: 1,
    width: "100%",
  },
  video: {
    flex: 1,
    width: "100%",
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  action: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 48,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  actionText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
});

export default LocalRecordingPlayer;

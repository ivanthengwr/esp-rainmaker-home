/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { View, Text, Modal, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useVideoPlayer, VideoView } from "expo-video";
import { X } from "lucide-react-native";

import { tokens } from "@shared/theme/tokens";
import { testProps } from "@shared/utils/testProps";
import { formatMegabytes } from "@shared/utils/camera/recFormat";
import PlaybackSourceBadge from "@shared/components/VideoPlayer/PlaybackSourceBadge";
import { useVideoFullscreen } from "@shared/hooks/useVideoFullscreen";

/** Props for the cloud recording player. */
export interface CloudVideoPlayerProps {
  /** Whether the player is shown (downloading or playing). */
  visible: boolean;
  /** `file://` URI of the remuxed MP4 once the download completed; null while downloading. */
  uri: string | null;
  /** Download progress while `uri` is null. */
  progress: { done: number; total: number } | null;
  /** Title (recording date). */
  title: string;
  /** Closes the player and cancels a download in progress. */
  onClose: () => void;
}

/**
 * Plays a recording copied from the cloud bucket: its files are downloaded
 * and remuxed into an MP4 on the phone first (progress shown), then played
 * with the native controls. Nothing goes through the camera.
 * @param props - Player props.
 * @returns The modal element.
 */
const CloudVideoPlayer: React.FC<CloudVideoPlayerProps> = ({ visible, uri, progress, title, onClose }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    if (uri) p.play();
  });
  const fullscreen = useVideoFullscreen(player);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      {...testProps("modal_cloud_video_player")}
    >
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Pressable
            style={styles.iconButton}
            onPress={onClose}
            hitSlop={8}
            accessibilityLabel={t("device.camera.recording.close")}
            {...testProps("button_close_cloud_player")}
          >
            <X size={22} color={tokens.colors.white} />
          </Pressable>
        </View>

        <View style={styles.videoWrap}>
          {uri ? (
            <VideoView
              player={player}
              style={styles.video}
              contentFit="contain"
              nativeControls
              {...fullscreen}
              {...testProps("view_cloud_video")}
            />
          ) : (
            <View style={styles.progress}>
              <ActivityIndicator size="large" color={tokens.colors.white} />
              <Text style={styles.progressText}>{t("device.camera.recording.exporting")}</Text>
              {progress && progress.total > 0 && (
                <Text style={styles.progressMeta}>
                  {formatMegabytes(progress.done)} / {formatMegabytes(progress.total)}
                </Text>
              )}
            </View>
          )}
          <PlaybackSourceBadge source="cloud" />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: tokens.colors.black,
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
    fontSize: tokens.fontSize.md,
    fontWeight: "600",
    color: tokens.colors.white,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  videoWrap: {
    flex: 1,
    justifyContent: "center",
  },
  video: {
    width: "100%",
    aspectRatio: 16 / 9,
  },
  progress: {
    alignItems: "center",
    gap: 12,
  },
  progressText: {
    color: tokens.colors.white,
    fontSize: tokens.fontSize.sm,
  },
  progressMeta: {
    color: tokens.colors.gray,
    fontSize: tokens.fontSize.xs,
  },
});

export default CloudVideoPlayer;

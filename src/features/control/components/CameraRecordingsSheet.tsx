/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  View,
  Text,
  Modal,
  Pressable,
  FlatList,
  Image,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { X, Trash2, ImageOff, Play, Share2, VolumeX, WifiOff, Smartphone, HardDrive, Cloud, MoreHorizontal, Film } from "lucide-react-native";

// Components
import { ConfirmationDialog } from "@shared/components";
import CameraSelectionBar, { SelectionCheck } from "./CameraSelectionBar";
import CameraStorageTabs, { type CameraStorageTab } from "./CameraStorageTabs";
import RecordingActionsSheet from "./RecordingActionsSheet";

// Hooks
import { useToast } from "@shared/hooks/useToast";

// Utils
import { formatClockMs, formatMegabytes, recordingTitle } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";
import { tokens } from "@shared/theme/tokens";
import { cameraTheme as c } from "@shared/theme/cameraTheme";

// Constants
import { REC_LIST_PAGE_SIZE } from "@shared/utils/constants";

// Types
import type { RecListItem, RecListResult } from "@shared/utils/camera/recControl";
import type { RecLibraryItem } from "@shared/utils/camera/recLibrary";
import type { CloudRecording } from "@shared/utils/camera/nodeS3";

/** Props for the device recordings sheet. */
export interface CameraRecordingsSheetProps {
  /** Whether the sheet is shown. */
  visible: boolean;
  /** Closes the sheet. */
  onClose: () => void;
  /** Pages through recordings on the device (`rec.list`, or the list param offline). */
  listRecordings: (offset: number, limit: number) => Promise<RecListResult>;
  /** Resolves a poster to a local `file://` URI (cache first, then `rec.poster`). */
  getPoster: (recId: string) => Promise<string>;
  /** Deletes a recording; resolves false (after toasting) on failure. */
  deleteRecording: (recId: string) => Promise<boolean>;
  /** Starts playback of a recording in the live view. */
  onPlay: (recId: string) => void;
  /** Exports a recording to MP4 and opens the share sheet. */
  onShare: (item: RecListItem) => void;
  /** Exports a recording to MP4 and keeps it on the phone. */
  onDownload: (item: RecListItem) => void;
  /** Asks the camera to copy a recording to the cloud bucket (undefined hides the action). */
  onUpload?: (item: RecListItem) => void;
  /** Exports several recordings to the phone, one after the other (select mode). */
  onDownloadMany: (items: RecListItem[]) => Promise<void>;
  /** Uploads several recordings to the cloud, one after the other (select mode). */
  onUploadMany?: (items: RecListItem[]) => Promise<void>;
  /** Recording id being uploaded right now, or null. */
  uploadingId?: string | null;
  /** Recording ids with a copy in the cloud bucket (from the bucket listing). */
  cloudIds?: Set<string>;
  /** Bumped when the device's list may have changed (an upload finished). */
  refreshKey?: number;
  /** Recordings kept on the phone (newest first). */
  library: RecLibraryItem[];
  /** Plays a kept recording with the on-phone player. */
  onPlayLocal: (item: RecLibraryItem) => void;
  /** Shares a kept recording. */
  onShareLocal: (item: RecLibraryItem) => void;
  /** Removes a kept recording from the phone (the caller confirms). */
  onDeleteLocal: (item: RecLibraryItem) => void;
  /** Copies in the cloud bucket (newest first); undefined hides the section. */
  cloudRecordings?: CloudRecording[];
  /** Shown instead of the cloud list when the deployment has no bucket configured. */
  cloudHint?: string | null;
  /** Whether the cloud listing is loading. */
  cloudLoading?: boolean;
  /** Poster URL for a cloud recording, or null. */
  cloudPosterUri?: (rec: CloudRecording) => string | null;
  /** Plays a cloud copy (streamed, or downloaded + remuxed). */
  onPlayCloud?: (rec: CloudRecording) => void;
  /** Deletes a cloud copy (the caller confirms). */
  onDeleteCloud?: (rec: CloudRecording) => void;
  /** Whether the control channel is up; offline shows a hint and cached posters only. */
  online: boolean;
  /** Maps a failure to a user-facing message. */
  errorMessage: (err: unknown, fallbackKey: string) => string;
}

/** Props for one poster thumbnail. */
interface PosterProps {
  item: RecListItem;
  /** Shared cache so re-renders and re-opens do not refetch 40 KB frames. */
  cache: Map<string, string | null>;
  getPoster: (recId: string) => Promise<string>;
}

/**
 * Lazily resolved poster: the file URI is looked up when the row mounts and
 * remembered per recording id for this sheet instance (the JPEG itself lives
 * in the app cache on disk). A missing or failed poster shows a placeholder
 * rather than an error, since the row is still playable; a failure while
 * offline is retried on the next open once the channel is up.
 * @param props - Poster props.
 * @returns The thumbnail element.
 */
const Poster: React.FC<PosterProps> = ({ item, cache, getPoster }) => {
  const cached = cache.get(item.rec_id);
  const [uri, setUri] = useState<string | null | undefined>(cached);

  useEffect(() => {
    if (!item.poster) {
      setUri(null);
      return;
    }
    if (cache.has(item.rec_id)) {
      setUri(cache.get(item.rec_id));
      return;
    }
    let cancelled = false;
    getPoster(item.rec_id)
      .then((fileUri) => {
        cache.set(item.rec_id, fileUri);
        if (!cancelled) setUri(fileUri);
      })
      .catch((err) => {
        if (__DEV__) console.log("[Recordings] poster failed:", item.rec_id, err);
        if (!cancelled) setUri(null);
      });
    return () => {
      cancelled = true;
    };
  }, [item.rec_id, item.poster, cache, getPoster]);

  return (
    <View style={styles.poster}>
      {uri === undefined ? (
        <ActivityIndicator size="small" color={c.textTertiary} />
      ) : uri ? (
        <Image source={{ uri }} style={styles.posterImage} resizeMode="cover" />
      ) : (
        <ImageOff size={20} color={c.textTertiary} />
      )}
      <View style={styles.posterPlay}>
        <Play size={10} color="#FFFFFF" fill="#FFFFFF" />
      </View>
      {item.dur_ms > 0 && (
        <View style={styles.posterDuration}>
          <Text style={styles.posterDurationText}>{formatClockMs(item.dur_ms)}</Text>
        </View>
      )}
    </View>
  );
};

/**
 * Full-screen modal with the camera's recordings, switched by storage: the
 * camera's SD card (where everything is recorded), copies kept on this phone
 * and copies in the cloud bucket. Tapping an SD row plays it in the live
 * view; its "more" button opens the storage sheet (save to phone, upload to
 * the cloud, share, delete after confirmation). With the stream up, pages
 * come over the rec data channel as the list is scrolled; otherwise the list
 * is the device's `Recordings` param and posters are whatever the phone has
 * cached.
 * @param props - Sheet props.
 * @returns The modal element.
 */
const CameraRecordingsSheet: React.FC<CameraRecordingsSheetProps> = ({
  visible,
  onClose,
  listRecordings,
  getPoster,
  deleteRecording,
  onPlay,
  onShare,
  onDownload,
  onUpload,
  onDownloadMany,
  onUploadMany,
  uploadingId = null,
  cloudIds,
  refreshKey = 0,
  library,
  onPlayLocal,
  onShareLocal,
  onDeleteLocal,
  cloudRecordings,
  cloudHint = null,
  cloudLoading = false,
  cloudPosterUri,
  onPlayCloud,
  onDeleteCloud,
  online,
  errorMessage,
}) => {
  const { t } = useTranslation();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<RecListItem[]>([]);
  const [total, setTotal] = useState(0);
  /** Set once a page comes back short: no further pages, whatever `total` says. */
  const [exhausted, setExhausted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** Select mode: rows toggle membership of `selected` instead of playing. */
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** Progress line while a batch runs (deleting / saving / uploading n of m). */
  const [batchLabel, setBatchLabel] = useState<string | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const posterCache = useRef(new Map<string, string | null>()).current;
  const loadingRef = useRef(false);
  /** Storage shown: the SD card list, copies on this phone, or copies in the cloud. */
  const [tab, setTab] = useState<CameraStorageTab>("sd");
  /** Recording whose storage / share / delete sheet is open. */
  const [actionTarget, setActionTarget] = useState<RecListItem | null>(null);

  const loadPage = useCallback(async (offset: number) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const page = await listRecordings(offset, REC_LIST_PAGE_SIZE);
      setTotal(page.total);
      // A short (or empty) page ends paging even if the device's total
      // disagrees; otherwise onEndReached would refetch forever.
      if (page.items.length < REC_LIST_PAGE_SIZE) setExhausted(true);
      setItems((prev) => (offset === 0 ? page.items : [...prev, ...page.items]));
    } catch (err) {
      if (__DEV__) console.log("[Recordings] list failed:", err);
      setError(errorMessage(err, "device.camera.recording.errors.listFailed"));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [listRecordings, errorMessage]);

  // Fresh list each time the sheet opens, and again when the channel comes up
  // while it is open (offline list -> full device list). Posters resolved
  // while offline are forgotten so the online pass can fetch the missing ones.
  useEffect(() => {
    if (!visible) return;
    if (online) posterCache.clear();
    setItems([]);
    setTotal(0);
    setExhausted(false);
    void loadPage(0);
  }, [visible, online, refreshKey, loadPage, posterCache]);

  // Select mode does not survive a close (a batch export closes the sheet).
  useEffect(() => {
    if (visible) return;
    setSelectMode(false);
    setSelected(new Set());
    setBatchLabel(null);
    setBatchDeleteOpen(false);
    setActionTarget(null);
  }, [visible]);

  /** Select mode works on the SD card list only; another storage leaves it. */
  const handleTabChange = useCallback((next: CameraStorageTab) => {
    setTab(next);
    setSelectMode(false);
    setSelected(new Set());
  }, []);

  /** Runs an action of the actions sheet after closing it. */
  const fromActions = useCallback((run: (item: RecListItem) => void) => {
    const target = actionTarget;
    setActionTarget(null);
    if (target) run(target);
  }, [actionTarget]);

  const handleEndReached = useCallback(() => {
    if (!loading && !exhausted && items.length < total) void loadPage(items.length);
  }, [loading, exhausted, items.length, total, loadPage]);

  const handleConfirmDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleting(true);
    const ok = await deleteRecording(target.rec_id);
    setDeleting(false);
    setDeleteTarget(null);
    if (ok) {
      posterCache.delete(target.rec_id);
      setItems((prev) => prev.filter((i) => i.rec_id !== target.rec_id));
      setTotal((prev) => Math.max(0, prev - 1));
    }
  }, [deleteTarget, deleteRecording, posterCache]);

  const savedIds = useMemo(() => new Set(library.map((l) => l.recId)), [library]);

  // ---- select mode ---------------------------------------------------------

  const toggleSelected = useCallback((recId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(recId)) next.delete(recId);
      else next.add(recId);
      return next;
    });
  }, []);

  const handleToggleSelectMode = useCallback(() => {
    setSelectMode((on) => !on);
    setSelected(new Set());
  }, []);

  const allSelected = items.length > 0 && selected.size === items.length;
  const handleSelectAll = useCallback(() => {
    setSelected(allSelected ? new Set() : new Set(items.map((i) => i.rec_id)));
  }, [allSelected, items]);

  /** Selected rows in list order, with the cloud tag from the bucket listing applied. */
  const selectedItems = useCallback(
    () => items
      .filter((i) => selected.has(i.rec_id))
      .map((i) => (cloudIds?.has(i.rec_id) && !i.cloud ? { ...i, cloud: true } : i)),
    [items, selected, cloudIds]
  );

  /** Deletes the selection one by one; rows that fail stay listed (the caller toasted). */
  const handleConfirmBatchDelete = useCallback(async () => {
    const targets = selectedItems();
    setBatchDeleteOpen(false);
    if (targets.length === 0) return;
    let done = 0;
    for (const target of targets) {
      setBatchLabel(t("device.camera.select.deleting", { done: done + 1, total: targets.length }));
      if (await deleteRecording(target.rec_id)) {
        posterCache.delete(target.rec_id);
        setItems((prev) => prev.filter((i) => i.rec_id !== target.rec_id));
        setTotal((prev) => Math.max(0, prev - 1));
        done += 1;
      }
    }
    setBatchLabel(null);
    setSelected(new Set());
    setSelectMode(false);
  }, [selectedItems, deleteRecording, posterCache, t]);

  /** Saves the selection to the phone; copies already kept are skipped. */
  const handleBatchDownload = useCallback(async () => {
    const targets = selectedItems().filter((i) => !savedIds.has(i.rec_id));
    if (targets.length === 0) {
      toast.showInfo(t("device.camera.select.allSaved"));
      return;
    }
    setBatchLabel(t("device.camera.select.saving", { done: 0, total: targets.length }));
    await onDownloadMany(targets);
    setBatchLabel(null);
  }, [selectedItems, savedIds, onDownloadMany, toast, t]);

  /** Uploads the selection; copies already in the bucket are skipped. */
  const handleBatchUpload = useCallback(async () => {
    if (!onUploadMany) return;
    const targets = selectedItems().filter((i) => !i.cloud);
    if (targets.length === 0) {
      toast.showInfo(t("device.camera.select.allInCloud"));
      return;
    }
    setBatchLabel(t("device.camera.select.uploading", { done: 0, total: targets.length }));
    await onUploadMany(targets);
    setBatchLabel(null);
  }, [selectedItems, onUploadMany, toast, t]);

  const renderItem = useCallback(({ item: raw }: { item: RecListItem }) => {
    const item = cloudIds?.has(raw.rec_id) && !raw.cloud ? { ...raw, cloud: true } : raw;
    const date = recordingTitle(item.start_ms, t("device.camera.recording.unsyncedClock"));
    const saved = savedIds.has(item.rec_id);
    const isSelected = selected.has(item.rec_id);
    return (
      <Pressable
        style={({ pressed }) => [
          styles.row,
          selectMode && isSelected && styles.rowSelected,
          pressed && styles.rowPressed,
        ]}
        onPress={() => (selectMode ? toggleSelected(item.rec_id) : onPlay(item.rec_id))}
        {...testProps(`row_recording_${item.rec_id}`)}
      >
        <Poster item={item} cache={posterCache} getPoster={getPoster} />
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle} numberOfLines={1}>{date}</Text>
          <Text style={styles.rowMeta} numberOfLines={1}>
            {formatMegabytes(item.bytes)}
            {item.w > 0 && item.h > 0 ? `  ·  ${item.w}×${item.h}` : ""}
          </Text>
          <View style={styles.rowTags}>
            <View style={styles.tag}>
              <HardDrive size={11} color={c.textSecondary} />
              <Text style={styles.tagText}>{t("device.camera.ui.storage.sd")}</Text>
            </View>
            {saved && (
              <View style={[styles.tag, styles.tagAccent]}>
                <Smartphone size={11} color={c.accentText} />
                <Text style={[styles.tagText, { color: c.accentText }]}>{t("device.camera.ui.storage.phone")}</Text>
              </View>
            )}
            {item.cloud && (
              <View style={[styles.tag, styles.tagAi]}>
                <Cloud size={11} color={c.aiText} />
                <Text style={[styles.tagText, { color: c.aiText }]}>{t("device.camera.ui.storage.cloud")}</Text>
              </View>
            )}
            {!item.has_audio && <VolumeX size={12} color={c.textTertiary} />}
          </View>
        </View>
        {selectMode ? (
          <SelectionCheck selected={isSelected} />
        ) : uploadingId === item.rec_id ? (
          <ActivityIndicator size="small" color={c.accentText} style={styles.rowAction} />
        ) : (
          <Pressable
            style={({ pressed }) => [styles.rowAction, pressed && styles.rowActionPressed]}
            onPress={() => setActionTarget(item)}
            hitSlop={8}
            accessibilityLabel={t("device.camera.ui.storage.more")}
            {...testProps(`button_more_recording_${item.rec_id}`)}
          >
            <MoreHorizontal size={20} color={c.text} />
          </Pressable>
        )}
      </Pressable>
    );
  }, [t, onPlay, uploadingId, cloudIds, getPoster, posterCache, savedIds,
      selectMode, selected, toggleSelected]);

  /** A kept copy on this phone. */
  const renderLocal = useCallback(({ item }: { item: RecLibraryItem }) => (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={() => onPlayLocal(item)}
      {...testProps(`row_local_recording_${item.name}`)}
    >
      <View style={styles.poster}>
        <Film size={20} color={c.accentText} />
        <View style={styles.posterPlay}>
          <Play size={10} color="#FFFFFF" fill="#FFFFFF" />
        </View>
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {recordingTitle(item.startMs, item.name)}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>{formatMegabytes(item.bytes)}  ·  MP4</Text>
        <View style={styles.rowTags}>
          <View style={[styles.tag, styles.tagAccent]}>
            <Smartphone size={11} color={c.accentText} />
            <Text style={[styles.tagText, { color: c.accentText }]}>{t("device.camera.recording.sourcePhone")}</Text>
          </View>
        </View>
      </View>
      <Pressable
        style={({ pressed }) => [styles.rowAction, pressed && styles.rowActionPressed]}
        onPress={() => onShareLocal(item)}
        hitSlop={8}
        accessibilityLabel={t("device.camera.recording.share")}
        {...testProps(`button_share_local_${item.name}`)}
      >
        <Share2 size={18} color={c.text} />
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.rowAction, pressed && styles.rowActionPressed]}
        onPress={() => onDeleteLocal(item)}
        hitSlop={8}
        accessibilityLabel={t("device.camera.recording.deleteLocal")}
        {...testProps(`button_delete_local_${item.name}`)}
      >
        <Trash2 size={18} color={c.danger} />
      </Pressable>
    </Pressable>
  ), [t, onPlayLocal, onShareLocal, onDeleteLocal]);

  /** A copy in the cloud bucket. */
  const renderCloud = useCallback(({ item: rec }: { item: CloudRecording }) => {
    const poster = cloudPosterUri?.(rec) ?? null;
    return (
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        onPress={() => onPlayCloud?.(rec)}
        {...testProps(`row_cloud_recording_${rec.recId}`)}
      >
        <View style={styles.poster}>
          {poster ? (
            <Image source={{ uri: poster }} style={styles.posterImage} resizeMode="cover" />
          ) : (
            <Cloud size={20} color={c.aiText} />
          )}
          <View style={styles.posterPlay}>
            <Play size={10} color="#FFFFFF" fill="#FFFFFF" />
          </View>
        </View>
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {recordingTitle(rec.startMs, rec.recId)}
          </Text>
          <Text style={styles.rowMeta} numberOfLines={1}>
            {formatMegabytes(rec.bytes)}
            {"  ·  "}{t(rec.mp4Key ? "device.camera.cloud.mp4Copy" : "device.camera.cloud.rawCopy")}
          </Text>
          <View style={styles.rowTags}>
            <View style={[styles.tag, styles.tagAi]}>
              <Cloud size={11} color={c.aiText} />
              <Text style={[styles.tagText, { color: c.aiText }]}>{t("device.camera.recording.sourceCloud")}</Text>
            </View>
          </View>
        </View>
        {onDeleteCloud && (
          <Pressable
            style={({ pressed }) => [styles.rowAction, pressed && styles.rowActionPressed]}
            onPress={() => onDeleteCloud(rec)}
            hitSlop={8}
            accessibilityLabel={t("device.camera.cloud.delete")}
            {...testProps(`button_delete_cloud_${rec.recId}`)}
          >
            <Trash2 size={18} color={c.danger} />
          </Pressable>
        )}
      </Pressable>
    );
  }, [t, cloudPosterUri, onPlayCloud, onDeleteCloud]);

  const actionSaved = actionTarget ? savedIds.has(actionTarget.rec_id) : false;
  const actionInCloud = actionTarget ? !!(actionTarget.cloud || cloudIds?.has(actionTarget.rec_id)) : false;
  const showCloud = cloudRecordings !== undefined;
  const counts = {
    sd: items.length > 0 || exhausted ? total : null,
    phone: library.length,
    cloud: showCloud && !cloudHint ? cloudRecordings!.length : null,
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      {...testProps("modal_camera_recordings")}
    >
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.title} {...testProps("text_recordings_title")}>
            {selectMode
              ? t("device.camera.select.selectedCount", { count: selected.size })
              : t("device.camera.recording.recordings")}
          </Text>
          <View style={styles.headerActions}>
            {selectMode && items.length > 0 && (
              <Pressable
                style={styles.headerTextButton}
                onPress={handleSelectAll}
                disabled={batchLabel !== null}
                hitSlop={8}
                {...testProps("button_select_all_recordings")}
              >
                <Text style={styles.headerTextButtonLabel}>
                  {t(allSelected ? "device.camera.select.selectNone" : "device.camera.select.selectAll")}
                </Text>
              </Pressable>
            )}
            {tab === "sd" && (selectMode || items.length > 0) && (
              <Pressable
                style={[styles.headerTextButton, !selectMode && styles.headerPill]}
                onPress={handleToggleSelectMode}
                disabled={batchLabel !== null}
                hitSlop={8}
                {...testProps("button_select_recordings")}
              >
                <Text style={[styles.headerTextButtonLabel, !selectMode && styles.headerPillLabel]}>
                  {t(selectMode ? "device.camera.select.cancel" : "device.camera.select.select")}
                </Text>
              </Pressable>
            )}
            {!selectMode && (
              <Pressable
                style={styles.closeButton}
                onPress={onClose}
                hitSlop={8}
                accessibilityLabel={t("device.camera.recording.close")}
                {...testProps("button_close_recordings")}
              >
                <X size={20} color={c.text} />
              </Pressable>
            )}
          </View>
        </View>

        <View style={styles.tabs}>
          <CameraStorageTabs
            value={tab}
            onChange={handleTabChange}
            counts={counts}
            showCloud={showCloud}
            disabled={batchLabel !== null}
            qaId="recordings"
          />
        </View>

        {tab === "sd" && (
          <>
            {!online && (
              <View style={styles.offlineHint} {...testProps("view_recordings_offline_hint")}>
                <WifiOff size={14} color={c.textSecondary} />
                <Text style={styles.offlineHintText}>{t("device.camera.recording.offlineHint")}</Text>
              </View>
            )}

            {error && (
              <Pressable style={styles.errorBox} onPress={() => void loadPage(0)}>
                <Text style={styles.errorText}>{error}</Text>
              </Pressable>
            )}

            <FlatList
              data={items}
              keyExtractor={(item) => item.rec_id}
              renderItem={renderItem}
              onEndReached={handleEndReached}
              onEndReachedThreshold={0.4}
              contentContainerStyle={styles.listContent}
              ListEmptyComponent={
                loading || error ? null : (
                  <View style={styles.empty}>
                    <HardDrive size={28} color={c.textTertiary} />
                    <Text style={styles.emptyText}>{t("device.camera.recording.empty")}</Text>
                  </View>
                )
              }
              ListFooterComponent={
                loading ? <ActivityIndicator style={styles.footer} color={c.accentText} /> : null
              }
              {...testProps("list_camera_recordings")}
            />
          </>
        )}

        {tab === "phone" && (
          <FlatList
            data={library}
            keyExtractor={(item) => item.uri}
            renderItem={renderLocal}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Smartphone size={28} color={c.textTertiary} />
                <Text style={styles.emptyText}>{t("device.camera.recording.emptyPhone")}</Text>
              </View>
            }
            {...testProps("view_recordings_on_phone")}
          />
        )}

        {tab === "cloud" && showCloud && (
          <FlatList
            data={cloudHint ? [] : cloudRecordings}
            keyExtractor={(rec) => rec.recId}
            renderItem={renderCloud}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              cloudLoading ? <ActivityIndicator style={styles.footer} color={c.accentText} /> : null
            }
            ListEmptyComponent={
              cloudLoading ? null : (
                <View style={styles.empty}>
                  <Cloud size={28} color={c.textTertiary} />
                  <Text style={styles.emptyText}>{cloudHint ?? t("device.camera.cloud.emptyRecordings")}</Text>
                </View>
              )
            }
            {...testProps("view_recordings_in_cloud")}
          />
        )}

        {selectMode && (
          <CameraSelectionBar
            count={selected.size}
            busyLabel={batchLabel}
            onUpload={onUploadMany ? () => void handleBatchUpload() : undefined}
            onDownload={() => void handleBatchDownload()}
            onDelete={() => setBatchDeleteOpen(true)}
            qaId="recordings"
          />
        )}

        <RecordingActionsSheet
          item={actionTarget}
          posterUri={actionTarget ? posterCache.get(actionTarget.rec_id) ?? null : null}
          saved={actionSaved}
          inCloud={actionInCloud}
          uploading={actionTarget !== null && uploadingId === actionTarget.rec_id}
          uploadBusy={uploadingId !== null}
          onClose={() => setActionTarget(null)}
          onSave={() => fromActions(onDownload)}
          onUpload={onUpload ? () => fromActions(onUpload) : undefined}
          onShare={() => fromActions(onShare)}
          onDelete={() => fromActions(setDeleteTarget)}
        />

        <ConfirmationDialog
          open={batchDeleteOpen}
          title={t("device.camera.recording.delete")}
          description={t("device.camera.select.deleteRecordings", { count: selected.size })}
          confirmText={t("device.camera.recording.deleteShort")}
          cancelText={t("device.camera.recording.cancel")}
          confirmColor={tokens.colors.red}
          onConfirm={() => void handleConfirmBatchDelete()}
          onCancel={() => setBatchDeleteOpen(false)}
          qaId="delete_selected_recordings"
        />

        <ConfirmationDialog
          open={deleteTarget !== null}
          title={t("device.camera.recording.delete")}
          description={t("device.camera.recording.deleteConfirm")}
          confirmText={t("device.camera.recording.delete")}
          cancelText={t("device.camera.recording.close")}
          confirmColor={tokens.colors.red}
          isLoading={deleting}
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => setDeleteTarget(null)}
          qaId="delete_recording"
        />
      </View>
    </Modal>
  );
};

const POSTER_W = 112;
const POSTER_H = 63;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.bg,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    color: c.text,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerTextButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  headerTextButtonLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: c.accentText,
  },
  headerPill: {
    borderRadius: 18,
    backgroundColor: c.surfaceRaised,
  },
  headerPillLabel: {
    color: c.text,
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  tabs: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  listContent: {
    flexGrow: 1,
    paddingHorizontal: 8,
    paddingBottom: 24,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 10,
    gap: 14,
    borderRadius: 16,
  },
  rowPressed: {
    backgroundColor: c.surface,
  },
  rowSelected: {
    backgroundColor: c.accentSoft,
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
  rowMeta: {
    fontSize: 12,
    color: c.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  rowTags: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 3,
  },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 20,
    paddingHorizontal: 7,
    borderRadius: 10,
    backgroundColor: c.surfaceRaised,
  },
  tagAccent: {
    backgroundColor: c.accentSoft,
  },
  tagAi: {
    backgroundColor: c.aiSoft,
  },
  tagText: {
    fontSize: 11,
    fontWeight: "600",
    color: c.textSecondary,
  },
  poster: {
    width: POSTER_W,
    height: POSTER_H,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: c.surfaceRaised,
    alignItems: "center",
    justifyContent: "center",
  },
  posterImage: {
    width: "100%",
    height: "100%",
  },
  posterPlay: {
    position: "absolute",
    left: 6,
    bottom: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: c.glassStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  posterDuration: {
    position: "absolute",
    right: 6,
    bottom: 6,
    paddingHorizontal: 5,
    height: 18,
    borderRadius: 5,
    justifyContent: "center",
    backgroundColor: c.glassStrong,
  },
  posterDurationText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  rowAction: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  rowActionPressed: {
    backgroundColor: c.surfaceRaised,
  },
  offlineHint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
  },
  offlineHintText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: c.textSecondary,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 64,
  },
  emptyText: {
    textAlign: "center",
    color: c.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 32,
  },
  errorBox: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.dangerSoft,
  },
  errorText: {
    color: c.danger,
    fontSize: 13,
    textAlign: "center",
  },
  footer: {
    paddingVertical: 16,
  },
});

export default CameraRecordingsSheet;

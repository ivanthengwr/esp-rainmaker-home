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
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { X, ImageOff, WifiOff, Smartphone, Cloud, HardDrive, Camera as CameraIcon } from "lucide-react-native";

// Components
import { ConfirmationDialog } from "@shared/components";
import CameraSelectionBar, { SelectionCheck } from "./CameraSelectionBar";
import CameraStorageTabs, { type CameraStorageTab } from "./CameraStorageTabs";

// Hooks
import { useToast } from "@shared/hooks/useToast";

// Utils
import { recordingTitle } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";
import { tokens } from "@shared/theme/tokens";
import { cameraTheme as c } from "@shared/theme/cameraTheme";

// Constants
import { SNAP_LIST_PAGE_SIZE } from "@shared/utils/constants";

// Types
import type { SnapItem, SnapListResult } from "@shared/utils/camera/recControl";
import type { PhotoLibraryItem } from "@shared/utils/camera/photoStore";
import type { CloudPhoto } from "@shared/utils/camera/nodeS3";

/** Props for the device photos sheet. */
export interface CameraPhotosSheetProps {
  /** Whether the sheet is shown. */
  visible: boolean;
  /** Closes the sheet. */
  onClose: () => void;
  /** Pages through photos on the device (`snap.list`, or the list param offline). */
  listPhotos: (offset: number, limit: number) => Promise<SnapListResult>;
  /** Resolves a thumbnail to a local `file://` URI (cache, LAN server or `snap.thumb`). */
  getThumb: (photoId: string) => Promise<string>;
  /** Opens a photo in the viewer. */
  onOpen: (item: SnapItem) => void;
  /** Keeps a copy of a photo on the phone (select mode); false after toasting on failure. */
  savePhoto: (item: SnapItem) => Promise<boolean>;
  /** Copies a photo to the cloud bucket (select mode); undefined hides the action. */
  uploadPhoto?: (item: SnapItem) => Promise<boolean>;
  /** Deletes a photo from the camera (select mode); false after toasting on failure. */
  deletePhoto: (item: SnapItem) => Promise<boolean>;
  /** Takes a new photo; the list refreshes through `refreshKey`. */
  onTake: () => void;
  /** True while a take is in flight. */
  taking: boolean;
  /** Bumped whenever the device reports a change to its photo set. */
  refreshKey: number;
  /** Photos kept on the phone (newest first). */
  library: PhotoLibraryItem[];
  /** Photo ids with a copy in the cloud bucket (from the bucket listing). */
  cloudIds?: Set<string>;
  /** Opens a kept photo in the viewer. */
  onOpenLocal: (item: PhotoLibraryItem) => void;
  /** Copies in the cloud bucket (newest first); undefined hides the section. */
  cloudPhotos?: CloudPhoto[];
  /** Shown instead of the cloud grid when the deployment has no bucket configured. */
  cloudHint?: string | null;
  /** Whether the cloud listing is loading. */
  cloudLoading?: boolean;
  /** Thumbnail URL for a cloud photo, or null. */
  cloudThumbUri?: (photo: CloudPhoto) => string | null;
  /** Opens a cloud photo in the viewer. */
  onOpenCloud?: (photo: CloudPhoto) => void;
  /** Whether the control channel is up; offline shows a hint and cached thumbs only. */
  online: boolean;
  /** Maps a failure to a user-facing message. */
  errorMessage: (err: unknown, fallbackKey: string) => string;
}

const GRID_COLUMNS = 3;
const GRID_GAP = 6;
const GRID_SIDE = 16;

/** Props for one thumbnail tile. */
interface TileProps {
  item: SnapItem;
  size: number;
  saved: boolean;
  /** Select mode: a check circle overlays the tile. */
  selecting: boolean;
  selected: boolean;
  /** Shared cache so re-renders and re-opens do not refetch thumbnails. */
  cache: Map<string, string | null>;
  getThumb: (photoId: string) => Promise<string>;
  onPress: () => void;
}

/**
 * Lazily resolved thumbnail: looked up when the tile mounts and remembered per
 * photo id for this sheet instance (the JPEG itself lives in the app cache).
 * @param props - Tile props.
 * @returns The tile element.
 */
const Tile: React.FC<TileProps> = ({ item, size, saved, selecting, selected, cache, getThumb, onPress }) => {
  const cached = cache.get(item.photo_id);
  const [uri, setUri] = useState<string | null | undefined>(cached);

  useEffect(() => {
    if (cached !== undefined) {
      setUri(cached);
      return;
    }
    let active = true;
    getThumb(item.photo_id)
      .then((u) => {
        cache.set(item.photo_id, u);
        if (active) setUri(u);
      })
      .catch(() => {
        cache.set(item.photo_id, null);
        if (active) setUri(null);
      });
    return () => {
      active = false;
    };
  }, [item.photo_id, cached, cache, getThumb]);

  return (
    <Pressable
      style={[styles.tile, { width: size, height: size }]}
      onPress={onPress}
      {...testProps(`tile_photo_${item.photo_id}`)}
    >
      {uri ? (
        <Image source={{ uri }} style={styles.tileImage} resizeMode="cover" />
      ) : uri === null ? (
        <ImageOff size={20} color={c.textTertiary} />
      ) : (
        <ActivityIndicator size="small" color={c.textTertiary} />
      )}
      {(item.cloud || saved) && (
        <View style={styles.tileBadges}>
          {saved && <Smartphone size={11} color="#FFFFFF" />}
          {item.cloud && <Cloud size={11} color="#FFFFFF" />}
        </View>
      )}
      {selecting && <SelectionCheck selected={selected} placement="overlay" />}
      {selecting && selected && <View style={styles.tileSelectedFrame} pointerEvents="none" />}
    </Pressable>
  );
};

/**
 * The camera's photos as a thumbnail grid, switched by storage: the camera's
 * SD card, copies kept on this phone and copies in the cloud bucket. Tapping
 * a tile opens the viewer, which owns save / upload / share / delete; select
 * mode on the SD grid applies them to many photos at once.
 * @param props - Sheet props.
 * @returns The modal element.
 */
const CameraPhotosSheet: React.FC<CameraPhotosSheetProps> = ({
  visible,
  onClose,
  listPhotos,
  getThumb,
  onOpen,
  savePhoto,
  uploadPhoto,
  deletePhoto,
  onTake,
  taking,
  refreshKey,
  library,
  cloudIds,
  onOpenLocal,
  cloudPhotos,
  cloudHint = null,
  cloudLoading = false,
  cloudThumbUri,
  onOpenCloud,
  online,
  errorMessage,
}) => {
  const { t } = useTranslation();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [items, setItems] = useState<SnapItem[]>([]);
  const [total, setTotal] = useState(0);
  const [exhausted, setExhausted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thumbCache = useRef(new Map<string, string | null>()).current;
  const loadingRef = useRef(false);
  const tileSize = Math.floor((width - GRID_SIDE * 2 - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS);
  /** Storage shown: the SD card grid, copies on this phone, or copies in the cloud. */
  const [tab, setTab] = useState<CameraStorageTab>("sd");
  /** Select mode: tiles toggle membership of `selected` instead of opening. */
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** Progress line while a batch runs (deleting / saving / uploading n of m). */
  const [batchLabel, setBatchLabel] = useState<string | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);

  const loadPage = useCallback(async (offset: number) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const page = await listPhotos(offset, SNAP_LIST_PAGE_SIZE);
      setTotal(page.total);
      if (page.items.length < SNAP_LIST_PAGE_SIZE) setExhausted(true);
      setItems((prev) => (offset === 0 ? page.items : [...prev, ...page.items]));
    } catch (err) {
      if (__DEV__) console.log("[Photos] list failed:", err);
      setError(errorMessage(err, "device.camera.photo.errors.listFailed"));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [listPhotos, errorMessage]);

  // Fresh list on open, when the channel comes up, and whenever the device
  // reports a change (a photo taken from its shutter, a delete, an upload).
  useEffect(() => {
    if (!visible) return;
    setExhausted(false);
    void loadPage(0);
  }, [visible, online, refreshKey, loadPage]);

  const handleEndReached = useCallback(() => {
    if (!loading && !exhausted && items.length < total) void loadPage(items.length);
  }, [loading, exhausted, items.length, total, loadPage]);

  // Select mode does not survive a close.
  useEffect(() => {
    if (visible) return;
    setSelectMode(false);
    setSelected(new Set());
    setBatchLabel(null);
    setBatchDeleteOpen(false);
  }, [visible]);

  /** Select mode works on the SD card grid only; another storage leaves it. */
  const handleTabChange = useCallback((next: CameraStorageTab) => {
    setTab(next);
    setSelectMode(false);
    setSelected(new Set());
  }, []);

  const savedIds = useMemo(() => new Set(library.map((l) => l.photoId)), [library]);

  // ---- select mode ---------------------------------------------------------

  const toggleSelected = useCallback((photoId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  }, []);

  const handleToggleSelectMode = useCallback(() => {
    setSelectMode((on) => !on);
    setSelected(new Set());
  }, []);

  const allSelected = items.length > 0 && selected.size === items.length;
  const handleSelectAll = useCallback(() => {
    setSelected(allSelected ? new Set() : new Set(items.map((i) => i.photo_id)));
  }, [allSelected, items]);

  /** Selected tiles in grid order, with the cloud tag from the bucket listing applied. */
  const selectedItems = useCallback(
    () => items
      .filter((i) => selected.has(i.photo_id))
      .map((i) => (cloudIds?.has(i.photo_id) && !i.cloud ? { ...i, cloud: true } : i)),
    [items, selected, cloudIds]
  );

  /**
   * Runs one action over the selection, one photo at a time, with the
   * progress line in the action bar; a failure is toasted by the action and
   * the batch carries on. Leaves select mode when everything succeeded.
   */
  const runBatch = useCallback(async (
    targets: SnapItem[],
    labelKey: string,
    action: (item: SnapItem) => Promise<boolean>,
    onDone?: (item: SnapItem) => void
  ) => {
    let failed = 0;
    for (let i = 0; i < targets.length; i++) {
      setBatchLabel(t(labelKey, { done: i + 1, total: targets.length }));
      if (await action(targets[i])) onDone?.(targets[i]);
      else failed += 1;
    }
    setBatchLabel(null);
    if (failed === 0) {
      setSelected(new Set());
      setSelectMode(false);
    }
  }, [t]);

  const handleConfirmBatchDelete = useCallback(() => {
    setBatchDeleteOpen(false);
    void runBatch(selectedItems(), "device.camera.select.deleting", deletePhoto, (item) => {
      thumbCache.delete(item.photo_id);
      setItems((prev) => prev.filter((i) => i.photo_id !== item.photo_id));
      setTotal((prev) => Math.max(0, prev - 1));
    });
  }, [runBatch, selectedItems, deletePhoto, thumbCache]);

  const handleBatchSave = useCallback(() => {
    const targets = selectedItems().filter((i) => !savedIds.has(i.photo_id));
    if (targets.length === 0) {
      toast.showInfo(t("device.camera.select.allSaved"));
      return;
    }
    void runBatch(targets, "device.camera.select.saving", savePhoto);
  }, [runBatch, selectedItems, savedIds, savePhoto, toast, t]);

  const handleBatchUpload = useCallback(() => {
    if (!uploadPhoto) return;
    const targets = selectedItems().filter((i) => !i.cloud);
    if (targets.length === 0) {
      toast.showInfo(t("device.camera.select.allInCloud"));
      return;
    }
    void runBatch(targets, "device.camera.select.uploading", uploadPhoto);
  }, [runBatch, selectedItems, uploadPhoto, toast, t]);

  const renderItem = useCallback(({ item }: { item: SnapItem }) => (
    <Tile
      item={cloudIds?.has(item.photo_id) && !item.cloud ? { ...item, cloud: true } : item}
      size={tileSize}
      saved={savedIds.has(item.photo_id)}
      selecting={selectMode}
      selected={selected.has(item.photo_id)}
      cache={thumbCache}
      getThumb={getThumb}
      onPress={() => (selectMode ? toggleSelected(item.photo_id) : onOpen(item))}
    />
  ), [tileSize, savedIds, cloudIds, thumbCache, getThumb, onOpen, selectMode, selected, toggleSelected]);

  const renderLocal = useCallback(({ item }: { item: PhotoLibraryItem }) => (
    <Pressable
      style={[styles.tile, { width: tileSize, height: tileSize }]}
      onPress={() => onOpenLocal(item)}
      accessibilityLabel={recordingTitle(item.tsMs, item.name)}
      {...testProps(`tile_local_photo_${item.name}`)}
    >
      <Image source={{ uri: item.uri }} style={styles.tileImage} resizeMode="cover" />
    </Pressable>
  ), [tileSize, onOpenLocal]);

  const renderCloud = useCallback(({ item: photo }: { item: CloudPhoto }) => {
    const uri = cloudThumbUri?.(photo) ?? null;
    return (
      <Pressable
        style={[styles.tile, { width: tileSize, height: tileSize }]}
        onPress={() => onOpenCloud?.(photo)}
        {...testProps(`tile_cloud_photo_${photo.photoId}`)}
      >
        {uri ? (
          <Image source={{ uri }} style={styles.tileImage} resizeMode="cover" />
        ) : (
          <ImageOff size={20} color={c.textTertiary} />
        )}
        <View style={styles.tileBadges}>
          <Cloud size={11} color="#FFFFFF" />
        </View>
      </Pressable>
    );
  }, [tileSize, cloudThumbUri, onOpenCloud]);

  const showCloud = cloudPhotos !== undefined;
  const counts = {
    sd: items.length > 0 || exhausted ? total : null,
    phone: library.length,
    cloud: showCloud && !cloudHint ? cloudPhotos!.length : null,
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      {...testProps("modal_camera_photos")}
    >
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.title} {...testProps("text_photos_title")}>
            {selectMode
              ? t("device.camera.select.selectedCount", { count: selected.size })
              : t("device.camera.photo.photos")}
          </Text>
          <View style={styles.headerActions}>
            {selectMode && items.length > 0 && (
              <Pressable
                style={styles.headerTextButton}
                onPress={handleSelectAll}
                disabled={batchLabel !== null}
                hitSlop={8}
                {...testProps("button_select_all_photos")}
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
                {...testProps("button_select_photos")}
              >
                <Text style={[styles.headerTextButtonLabel, !selectMode && styles.headerPillLabel]}>
                  {t(selectMode ? "device.camera.select.cancel" : "device.camera.select.select")}
                </Text>
              </Pressable>
            )}
            {!selectMode && (
              <Pressable
                style={({ pressed }) => [styles.takeButton, (taking || pressed) && styles.takeButtonDisabled]}
                onPress={onTake}
                disabled={taking}
                accessibilityLabel={t("device.camera.photo.take")}
                {...testProps("button_take_photo")}
              >
                {taking ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <CameraIcon size={16} color="#FFFFFF" />
                )}
                <Text style={styles.takeButtonText}>{t("device.camera.ui.dock.photo")}</Text>
              </Pressable>
            )}
            {!selectMode && (
              <Pressable
                style={styles.closeButton}
                onPress={onClose}
                hitSlop={8}
                accessibilityLabel={t("device.camera.recording.close")}
                {...testProps("button_close_photos")}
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
            qaId="photos"
          />
        </View>

        {tab === "sd" && (
          <>
            {!online && (
              <View style={styles.offlineHint} {...testProps("view_photos_offline_hint")}>
                <WifiOff size={14} color={c.textSecondary} />
                <Text style={styles.offlineHintText}>{t("device.camera.photo.offlineHint")}</Text>
              </View>
            )}

            {error && (
              <Pressable style={styles.errorBox} onPress={() => void loadPage(0)}>
                <Text style={styles.errorText}>{error}</Text>
              </Pressable>
            )}

            <FlatList
              key="sd"
              data={items}
              keyExtractor={(item) => item.photo_id}
              renderItem={renderItem}
              numColumns={GRID_COLUMNS}
              columnWrapperStyle={styles.gridRow}
              onEndReached={handleEndReached}
              onEndReachedThreshold={0.4}
              contentContainerStyle={styles.gridContent}
              ListEmptyComponent={
                loading || error ? null : (
                  <View style={styles.empty}>
                    <HardDrive size={28} color={c.textTertiary} />
                    <Text style={styles.emptyText}>{t("device.camera.photo.empty")}</Text>
                  </View>
                )
              }
              ListFooterComponent={
                loading ? <ActivityIndicator style={styles.footer} color={c.accentText} /> : null
              }
              {...testProps("list_camera_photos")}
            />
          </>
        )}

        {tab === "phone" && (
          <FlatList
            key="phone"
            data={library}
            keyExtractor={(item) => item.uri}
            renderItem={renderLocal}
            numColumns={GRID_COLUMNS}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Smartphone size={28} color={c.textTertiary} />
                <Text style={styles.emptyText}>{t("device.camera.photo.emptyPhone")}</Text>
              </View>
            }
            {...testProps("view_photos_on_phone")}
          />
        )}

        {tab === "cloud" && showCloud && (
          <FlatList
            key="cloud"
            data={cloudHint ? [] : cloudPhotos}
            keyExtractor={(photo) => photo.photoId}
            renderItem={renderCloud}
            numColumns={GRID_COLUMNS}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
            ListHeaderComponent={
              cloudLoading ? <ActivityIndicator style={styles.footer} color={c.accentText} /> : null
            }
            ListEmptyComponent={
              cloudLoading ? null : (
                <View style={styles.empty}>
                  <Cloud size={28} color={c.textTertiary} />
                  <Text style={styles.emptyText}>{cloudHint ?? t("device.camera.cloud.emptyPhotos")}</Text>
                </View>
              )
            }
            {...testProps("view_photos_in_cloud")}
          />
        )}

        {selectMode && (
          <CameraSelectionBar
            count={selected.size}
            busyLabel={batchLabel}
            onUpload={uploadPhoto ? handleBatchUpload : undefined}
            onDownload={handleBatchSave}
            onDelete={() => setBatchDeleteOpen(true)}
            qaId="photos"
          />
        )}

        <ConfirmationDialog
          open={batchDeleteOpen}
          title={t("device.camera.photo.delete")}
          description={t("device.camera.select.deletePhotos", { count: selected.size })}
          confirmText={t("device.camera.recording.deleteShort")}
          cancelText={t("device.camera.recording.cancel")}
          confirmColor={tokens.colors.red}
          onConfirm={handleConfirmBatchDelete}
          onCancel={() => setBatchDeleteOpen(false)}
          qaId="delete_selected_photos"
        />
      </View>
    </Modal>
  );
};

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
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    color: c.text,
  },
  takeButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: c.accent,
  },
  takeButtonDisabled: {
    opacity: 0.7,
  },
  takeButtonText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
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
    paddingBottom: 12,
  },
  tileSelectedFrame: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 3,
    borderColor: c.accentLine,
    borderRadius: 10,
  },
  gridContent: {
    flexGrow: 1,
    paddingHorizontal: GRID_SIDE,
    paddingBottom: 24,
  },
  gridRow: {
    gap: GRID_GAP,
    marginBottom: GRID_GAP,
  },
  tile: {
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: c.surfaceRaised,
    alignItems: "center",
    justifyContent: "center",
  },
  tileImage: {
    width: "100%",
    height: "100%",
  },
  tileBadges: {
    position: "absolute",
    right: 5,
    bottom: 5,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 9,
    backgroundColor: c.glassStrong,
  },
  offlineHint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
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

export default CameraPhotosSheet;

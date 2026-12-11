/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { View, StyleSheet, BackHandler } from "react-native";
import * as ScreenOrientation from "expo-screen-orientation";
import * as NavigationBar from "expo-navigation-bar";
import { useRouter, type Href } from "expo-router";
import {
  Images,
  Camera as CameraIcon,
  Film,
  Mic,
  Volume2,
  VolumeX,
  Video,
  Sparkles,
  FolderOpen,
  SlidersHorizontal,
} from "lucide-react-native";

// Hooks
import { useTranslation } from "react-i18next";
import { useCDF } from "@shared/hooks/useCDF";
import { useToast } from "@shared/hooks/useToast";
import { useCameraWebRTC } from "@shared/hooks/useCameraWebRTC";
import { getLocalTransport } from "@shared/utils/camera/getLocalTransport";
import { findCameraAgentIdParam } from "@shared/utils/camera/cameraAgent";
import { useCameraCommand } from "../../hooks/useCameraCommand";
import {
  CameraRecordingsSheet,
  RecordingExportDialog,
  LocalRecordingPlayer,
  CameraPhotosSheet,
  PhotoViewer,
  GestureAlertCard,
  GestureAlertPlaceholder,
  GestureDetectToggle,
  CameraAgentRow,
  CameraMicToggle,
  CameraControlDock,
  CameraSection,
  CameraGroup,
  CameraLibraryTile,
  type CameraDockAction,
  type CameraDockRecord,
} from "../../components";
import { getFeatures } from "@config/features.config";

// State Management
import { observer } from "mobx-react-lite";

// Components
import {
  VideoPlayer,
  DeviceParamsRenderer,
  WarningBanner,
  ConfirmationDialog,
} from "@shared/components";

// Utils
import { testProps } from "@shared/utils/testProps";
import {
  filterDeviceParamsByType,
  buildParamsMap,
} from "@shared/utils/deviceParams";
import {
  buildDeleteRecordingCmd,
  buildRecordingFileName,
  libraryFileName,
  parseRecordingsParam,
  recordingTitle,
} from "@shared/utils/camera/recFormat";
import { getCachedPosterUri, removeCachedPoster } from "@shared/utils/camera/recPosterCache";
import { useCloudGallery } from "@features/gallery/hooks/useCloudGallery";
import { useCloudRecordingPlayer } from "@features/gallery/hooks/useCloudRecordingPlayer";
import CloudVideoPlayer from "@features/gallery/components/CloudVideoPlayer";
import type { CloudPhoto, CloudRecording } from "@shared/utils/camera/nodeS3";
import type { NodeS3UploadControl } from "@shared/utils/camera/nodeS3";
import {
  PHOTO_CMD_TAKE,
  buildDeletePhotoCmd,
  buildPhotoFileName,
  deletePhotoLibraryItem,
  fetchPhotoFromUrl,
  getCachedPhotoUri,
  listPhotoLibrary,
  parsePhotosParam,
  removeCachedPhoto,
  savePhotoToLibrary,
  stagePhotoForShare,
  type PhotoLibraryItem,
} from "@shared/utils/camera/photoStore";
import { listLibrary, deleteLibraryItem, type RecLibraryItem } from "@shared/utils/camera/recLibrary";
import {
  dismissGestureAlert,
  isGestureAlertDismissed,
  parseGestureAlertParam,
  gestureNameKey,
  type GestureAlertInfo,
} from "@shared/utils/camera/gestureAlerts";
import {
  RecError,
  type RecListItem,
  type RecListResult,
  type SnapItem,
  type SnapListResult,
} from "@shared/utils/camera/recControl";

// Types
import { ControlPanelProps } from "@src/types/global";
import type { RecExportControl } from "@shared/utils/camera/recExport";

// Constants
import {
  ESPRM_NAME_PARAM_TYPE,
  ESPRM_UI_HIDDEN_PARAM_TYPE,
  ESPRM_CHANNEL_PARAM_TYPE,
  ESPRM_CAMERA_RECORDING_PARAM_NAME,
  ESPRM_CAMERA_RECORDINGS_PARAM_NAME,
  ESPRM_CAMERA_RECORDING_CMD_PARAM_NAME,
  ESPRM_CAMERA_PHOTOS_PARAM_NAME,
  ESPRM_CAMERA_PHOTO_CMD_PARAM_NAME,
  ESPRM_CAMERA_GESTURE_DETECT_PARAM_NAME,
  ESPRM_CAMERA_GESTURE_ALERT_PARAM_NAME,
  ESPRM_CAMERA_MIC_PARAM_NAME,
  REC_ERROR_CODE,
} from "@shared/utils/constants";
import { tokens } from "@shared/theme/tokens";
import { cameraTheme } from "@shared/theme/cameraTheme";

/** expo-sharing is loaded at first use so a build without its native module still opens the camera screen. */
const loadSharing = () => import("expo-sharing");

/**
 * Camera Control Panel Component
 * A control panel for camera devices that supports:
 * - YouTube-style video player with play button
 * - Fullscreen toggle (portrait ↔ landscape)
 * - WebRTC video streaming via AWS Kinesis Video Streams
 * - Display of all other device parameters
 * - Warning banner for connection and channel name issues
 *
 * Content-only (no nested ScrollView): Control owns the shared scroll + pull-to-refresh.
 * @param props - Node, device, and optional parent scroll lock callback
 * @returns The rendered camera control panel component
 */
const Camera: React.FC<ControlPanelProps> = ({
  node,
  device,
  setScrollEnabled,
}) => {
  // Hooks
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();

  // State
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [recordingsOpen, setRecordingsOpen] = useState(false);
  /** Export in flight (progress dialog), or null. */
  const [exportState, setExportState] = useState<{ done: number; total: number; batch?: string } | null>(null);
  /** Recording being played that the user asked to delete (confirm dialog). */
  const [playbackDeleteId, setPlaybackDeleteId] = useState<string | null>(null);
  const exportControlRef = useRef<RecExportControl | null>(null);
  /** Recordings kept on this phone (documents dir); refreshed when the sheet opens. */
  const [library, setLibrary] = useState<RecLibraryItem[]>([]);
  /** Kept recording open in the on-phone player, or null. */
  const [localPlaying, setLocalPlaying] = useState<RecLibraryItem | null>(null);
  /** Kept recording the user asked to remove (confirm dialog). */
  const [localDeleteTarget, setLocalDeleteTarget] = useState<RecLibraryItem | null>(null);
  const recordingEnabled = getFeatures().cameraRecording;
  // Gesture alerts ride on the same channel and card as recording.
  const gestureAlertsEnabled = recordingEnabled && getFeatures().cameraGestureAlerts;
  /** A detection switch is in flight (param write or channel command). */
  const [gestureBusy, setGestureBusy] = useState(false);
  /** A camera-microphone switch is in flight (param write). */
  const [micBusy, setMicBusy] = useState(false);
  /** Bumped when the user dismisses the alert card so the memo re-evaluates. */
  const [gestureDismissTick, setGestureDismissTick] = useState(0);
  // Photos (SD card) share the recording feature flag: same channel, same card.
  const [photosOpen, setPhotosOpen] = useState(false);
  const [photoLibrary, setPhotoLibrary] = useState<PhotoLibraryItem[]>([]);
  const [taking, setTaking] = useState(false);
  /** Photo open in the viewer: from the camera, or a kept copy. */
  const [viewer, setViewer] = useState<
    | { kind: "camera"; item: SnapItem }
    | { kind: "local"; item: PhotoLibraryItem }
    | { kind: "cloud"; item: CloudPhoto }
    | null
  >(null);
  const [cloudPhotoDeleteTarget, setCloudPhotoDeleteTarget] = useState<CloudPhoto | null>(null);
  /** Viewer image: the thumbnail first, then the full photo once fetched. */
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [photoDeleteTarget, setPhotoDeleteTarget] = useState<SnapItem | null>(null);
  const [localPhotoDeleteTarget, setLocalPhotoDeleteTarget] = useState<PhotoLibraryItem | null>(null);

  // Computed Values
  const isConnected = node.connectivityStatus?.isConnected || false;
  const nodeId = node.id;

  // Get channel parameter for video streaming
  const channelParam = device?.params?.find(
    (param) => param.type === ESPRM_CHANNEL_PARAM_TYPE
  );
  const channelName = channelParam?.value as string | null;

  // Streaming is gated on having a KVS channel — NOT on the cloud MQTT
  // `isConnected` flag. KVS viewer signaling works whenever the device is
  // present on its signaling channel, so a camera that is "cloud-offline"
  // (MQTT) can still be streamed. (Local-control signaling will extend this.)
  const canStream = !!channelName;

  // Local-control (LAN) signaling config when the node is locally reachable;
  // null → cloud KVS only. Reads the live, discovery-tracked registeredTransports
  // so LAN availability updates reactively (observer re-renders) — no app restart.
  const { store } = useCDF();
  const registeredTransports = store.subscriptionStore.registeredTransports[nodeId];
  // Memoized so the hook's startStreaming identity stays stable across renders
  // (getLocalTransport returns a fresh object every call).
  const localTransport = useMemo(
    () => getLocalTransport(node, registeredTransports),
    [node, registeredTransports]
  );

  // WebRTC hook
  const {
    isStreaming,
    isLoading,
    error,
    videoStream,
    startStreaming,
    stopStreaming,
    connectionState,
    stats,
    setStatsUpdatesEnabled,
    isMicEnabled,
    toggleMic,
    isSpeakerMuted,
    toggleSpeaker,
    isCameraEnabled,
    toggleCamera,
    localVideoStream,
    sessionPath,
    recControlReady,
    recording,
    playback,
    startRecording,
    stopRecording,
    listRecordings,
    getPoster,
    deleteRecording,
    playRecording,
    exportRecording,
    pausePlayback,
    resumePlayback,
    seekPlayback,
    backToLive,
    recErrorMessage,
    photosVersion,
    takePhoto,
    listPhotos,
    getPhoto,
    deletePhoto,
    cloudUpload,
    cloudVersion,
    presignCloudPut,
    gestureDetect,
    gestureAlert,
    detBoxes,
    setGestureDetectEnabled,
    getGestureAlertPhoto,
  } = useCameraWebRTC(nodeId, channelName, localTransport);

  // Cloud copies are made by the phone: the file is pulled from the camera
  // (or is already here) and PUT into the deployment's bucket with the app's
  // node-scoped S3 credentials, so it works with the camera unreachable and
  // needs no device-side policy. The bucket listing is the source of truth
  // for the "In cloud" tags; it is refreshed when a sheet opens.
  const cloud = useCloudGallery(nodeId, { auto: false });
  const { refresh: refreshCloud, cloudIds, uploadPhoto: cloudUploadPhoto, uploadRecordingMp4 } = cloud;
  /** Phone-side upload in flight (progress dialog), or null. */
  const [uploadState, setUploadState] = useState<{ done: number; total: number; batch?: string } | null>(null);
  const [uploadingPhotoId, setUploadingPhotoId] = useState<string | null>(null);
  /** In-flight guard for photo uploads (a ref: batch runs call through one stale closure). */
  const uploadingPhotoRef = useRef(false);
  const [uploadingRecId, setUploadingRecId] = useState<string | null>(null);
  const uploadControlRef = useRef<NodeS3UploadControl | null>(null);
  /** Cloud copy being played from the recordings sheet. */
  const cloudPlayer = useCloudRecordingPlayer(cloud.urlFor);
  const [cloudDeleteTarget, setCloudDeleteTarget] = useState<CloudRecording | null>(null);
  const cloudPosterUri = useCallback(
    (rec: CloudRecording) => (rec.posterKey ? cloud.urlFor(rec.posterKey) : null),
    [cloud]
  );
  /** A cloud copy plays with no camera involved: close the sheet and the live session first. */
  const handlePlayCloud = useCallback((rec: CloudRecording) => {
    setRecordingsOpen(false);
    stopStreaming();
    void cloudPlayer.play(rec);
  }, [stopStreaming, cloudPlayer]);
  const handleConfirmCloudDelete = useCallback(async () => {
    const target = cloudDeleteTarget;
    setCloudDeleteTarget(null);
    if (!target) return;
    try {
      await cloud.deleteRecording(target);
    } catch (err) {
      if (__DEV__) console.log("[Camera] cloud delete failed:", err);
      toast.showError(t("layout.shared.errorHeader") || "Error", t("device.camera.cloud.deleteFailed"));
    }
  }, [cloudDeleteTarget, cloud, toast, t]);
  useEffect(() => {
    if (photosOpen || recordingsOpen) void refreshCloud();
  }, [photosOpen, recordingsOpen, refreshCloud]);

  /** Maps an S3 failure to a message: 403 is the app's role, not the network. */
  // A camera-side upload finished: refresh the bucket listing for the tags / cloud sections.
  useEffect(() => {
    if (cloudVersion > 0) void refreshCloud();
  }, [cloudVersion, refreshCloud]);

  const cloudErrorMessage = useCallback((err: unknown): string =>
    err instanceof RecError
      ? t("device.camera.cloud.needsCamera")
      : err instanceof Error && /HTTP 403/.test(err.message)
        ? t("device.camera.cloud.forbidden")
        : t("device.camera.cloud.failed"),
  [t]);

  // The device mirrors its recorder in a boolean `Recording` param. The rec
  // data channel is the primary control (instant, works over the LAN path
  // without the cloud); the param is the fallback while the stream is down.
  const recordingParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_RECORDING_PARAM_NAME
  );
  const isRecording = recording.recording || (!recControlReady && recordingParam?.value === true);

  const handleRecordToggle = useCallback(async () => {
    if (recControlReady) {
      if (recording.recording) {
        await stopRecording();
      } else {
        await startRecording();
      }
      return;
    }
    if (!recordingParam) {
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.recording.errors.notReady")
      );
      return;
    }
    const next = recordingParam.value !== true;
    try {
      await recordingParam.setValue(next);
    } catch (err) {
      if (__DEV__) console.log("[Camera] Recording param write failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t(next ? "device.camera.recording.errors.startFailed" : "device.camera.recording.errors.stopFailed")
      );
    }
  }, [recControlReady, recording.recording, recordingParam, startRecording, stopRecording, toast, t]);

  // The card's contents are also mirrored in the `Recordings` param (compact,
  // reported on every change), so the sheet works with no stream up. Delete
  // has a param path too (`RecordingCmd`); play and share need the stream and
  // start it themselves.
  const recordingsParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_RECORDINGS_PARAM_NAME
  );
  const recordingCmdParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_RECORDING_CMD_PARAM_NAME
  );
  const recordingsParamValue = recordingsParam?.value;

  const listRecordingsAnywhere = useCallback(async (
    offset: number,
    limit: number
  ): Promise<RecListResult> => {
    if (recControlReady) return listRecordings(offset, limit);
    const items = parseRecordingsParam(recordingsParamValue);
    return { total: items.length, items: items.slice(offset, offset + limit) };
  }, [recControlReady, listRecordings, recordingsParamValue]);

  const deleteRecordingAnywhere = useCallback(async (recId: string): Promise<boolean> => {
    if (recControlReady) return deleteRecording(recId);
    if (!recordingCmdParam) {
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.recording.errors.deleteFailed")
      );
      return false;
    }
    try {
      await recordingCmdParam.setValue(buildDeleteRecordingCmd(recId));
      removeCachedPoster(nodeId, recId);
      return true;
    } catch (err) {
      if (__DEV__) console.log("[Camera] RecordingCmd rm failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.recording.errors.deleteFailed")
      );
      return false;
    }
  }, [recControlReady, deleteRecording, recordingCmdParam, nodeId, toast, t]);

  const handleOpenRecordings = useCallback(() => {
    setRecordingsOpen(true);
  }, []);

  /** Opens the system share sheet for a local MP4. */
  const shareFile = useCallback(async (uri: string) => {
    const Sharing = await loadSharing();
    if (!(await Sharing.isAvailableAsync())) {
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.recording.errors.shareUnavailable")
      );
      return;
    }
    await Sharing.shareAsync(uri, {
      mimeType: "video/mp4",
      UTI: "public.mpeg-4",
      dialogTitle: t("device.camera.recording.shareTitle"),
    });
  }, [toast, t]);

  /**
   * Exports a recording to MP4 with the progress dialog (LAN file server when
   * on the camera's Wi-Fi, else a playback-only session). One export at a
   * time; cancel drops the partial file.
   * @param item - Recording to export.
   * @param keep - Into the on-phone library (true) or the share cache.
   * @param batch - Position line for the dialog when part of a multi-select run.
   * @returns The MP4 URI (null when cancelled / failed, already toasted) and whether the user cancelled.
   */
  const runExport = useCallback(async (
    item: RecListItem,
    keep: boolean,
    batch?: string
  ): Promise<{ uri: string | null; cancelled: boolean }> => {
    if (exportControlRef.current) return { uri: null, cancelled: false };
    const control: RecExportControl = { cancelled: false };
    exportControlRef.current = control;
    setRecordingsOpen(false);
    setExportState({ done: 0, total: item.bytes, batch });
    let lastPercent = -1;
    try {
      // Pause playback so the card is not read by two tasks at once.
      if (playback.state === "playing" || playback.state === "buffering") await pausePlayback();
      const uri = await exportRecording(
        item,
        keep ? libraryFileName(item.rec_id) : buildRecordingFileName(device?.name, item),
        (done, total) => {
          // One state update per percent, not per chunk.
          const percent = Math.floor((done / Math.max(1, total)) * 100);
          if (percent !== lastPercent) {
            lastPercent = percent;
            setExportState({ done, total, batch });
          }
        },
        control,
        keep
      );
      return { uri, cancelled: false };
    } catch (err) {
      const cancelled = err instanceof RecError && err.code === REC_ERROR_CODE.CANCELLED;
      if (!cancelled) {
        if (__DEV__) console.log("[Camera] export failed:", err);
        toast.showError(
          t("layout.shared.errorHeader") || "Error",
          recErrorMessage(err, keep
            ? "device.camera.recording.errors.downloadFailed"
            : "device.camera.recording.errors.exportFailed")
        );
      }
      return { uri: null, cancelled };
    } finally {
      exportControlRef.current = null;
      setExportState(null);
    }
  }, [exportRecording, playback.state, pausePlayback, device?.name, toast, t, recErrorMessage]);

  /** Export to the share cache and hand the MP4 to the share sheet. */
  const handleShareRecording = useCallback(async (item: RecListItem) => {
    const { uri } = await runExport(item, false);
    if (uri) await shareFile(uri);
  }, [runExport, shareFile]);

  /** Export into the on-phone library (the user's choice to keep a copy). */
  const handleDownloadRecording = useCallback(async (item: RecListItem) => {
    const { uri } = await runExport(item, true);
    if (uri) {
      setLibrary(listLibrary(nodeId));
      toast.showSuccess(t("device.camera.recording.saved"));
      setRecordingsOpen(true);
    }
  }, [runExport, nodeId, toast, t]);

  /**
   * Multi-select save: exports one recording after another with the same
   * dialog ("Item 2 of 5"). Cancel stops the whole run; a failed item is
   * toasted and skipped. The sheet reopens at the end either way.
   */
  const handleDownloadRecordings = useCallback(async (items: RecListItem[]) => {
    let saved = 0;
    for (let i = 0; i < items.length; i++) {
      const { uri, cancelled } = await runExport(
        items[i], true, t("device.camera.select.batchItem", { index: i + 1, count: items.length })
      );
      if (uri) saved += 1;
      if (cancelled) break;
    }
    setLibrary(listLibrary(nodeId));
    if (saved > 0) toast.showSuccess(t("device.camera.select.savedCount", { count: saved }));
    setRecordingsOpen(true);
  }, [runExport, nodeId, toast, t]);

  const handleShareLocal = useCallback((item: RecLibraryItem) => {
    void shareFile(item.uri);
  }, [shareFile]);

  /**
   * A copy on the phone plays with no camera involved, so the live session
   * is closed first: keeping it up behind the player only spent bandwidth
   * and, when the link hiccupped, showed reconnect spinners under the modal.
   */
  const handlePlayLocal = useCallback((item: RecLibraryItem) => {
    setRecordingsOpen(false);
    stopStreaming();
    setLocalPlaying(item);
  }, [stopStreaming]);

  const handleCloseLocal = useCallback(() => setLocalPlaying(null), []);
  const handleShareCurrentLocal = useCallback(() => {
    if (localPlaying) void shareFile(localPlaying.uri);
  }, [localPlaying, shareFile]);
  const handleDeleteCurrentLocal = useCallback(() => setLocalDeleteTarget(localPlaying), [localPlaying]);

  const handleConfirmLocalDelete = useCallback(() => {
    const target = localDeleteTarget;
    setLocalDeleteTarget(null);
    if (!target) return;
    deleteLibraryItem(target.uri);
    if (localPlaying?.uri === target.uri) setLocalPlaying(null);
    setLibrary(listLibrary(nodeId));
  }, [localDeleteTarget, localPlaying, nodeId]);

  // Kept copies are read from disk each time the sheet opens (cheap: one dir listing).
  useEffect(() => {
    if (recordingsOpen) setLibrary(listLibrary(nodeId));
  }, [recordingsOpen, nodeId]);

  const handleCancelExport = useCallback(() => {
    if (exportControlRef.current) exportControlRef.current.cancelled = true;
  }, []);

  /** Share the recording being played: the list item is rebuilt from the param mirror. */
  const handlePlaybackShare = useCallback(() => {
    const recId = playback.recId;
    if (!recId) return;
    const item = parseRecordingsParam(recordingsParamValue).find((i) => i.rec_id === recId)
      ?? { rec_id: recId, start_ms: 0, dur_ms: playback.durMs, bytes: 0, w: 0, h: 0, has_audio: true, poster: true };
    void handleShareRecording(item);
  }, [playback.recId, playback.durMs, recordingsParamValue, handleShareRecording]);

  const handleConfirmPlaybackDelete = useCallback(async () => {
    const recId = playbackDeleteId;
    setPlaybackDeleteId(null);
    if (!recId) return;
    await backToLive();
    await deleteRecordingAnywhere(recId);
  }, [playbackDeleteId, backToLive, deleteRecordingAnywhere]);

  // ---- Gesture alerts -------------------------------------------
  // The switch mirrors the persisted `GestureDetect` param; over an open
  // channel it is flipped with `det.enable` (instant, LAN-capable), else by
  // writing the param. The latest alert comes live over the channel
  // (`det.*` events) or, with no stream up, from the `GestureAlert` param
  // the camera reports together with its push notification.
  const gestureDetectParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_GESTURE_DETECT_PARAM_NAME
  );
  const gestureAlertParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_GESTURE_ALERT_PARAM_NAME
  );
  const gestureSupported = gestureAlertsEnabled && !!gestureDetectParam;
  const gestureUnavailable = gestureDetect !== null && !gestureDetect.available;
  const gestureEnabled = gestureDetect && recControlReady
    ? gestureDetect.enabled
    : gestureDetectParam?.value === true;
  const gestureAlertParamValue = gestureAlertParam?.value;

  const handleGestureToggle = useCallback(async (next: boolean) => {
    if (gestureBusy) return;
    setGestureBusy(true);
    try {
      if (recControlReady && gestureDetect?.available) {
        await setGestureDetectEnabled(next);
        return;
      }
      if (!gestureDetectParam) return;
      await gestureDetectParam.setValue(next);
    } catch (err) {
      if (__DEV__) console.log("[Camera] GestureDetect param write failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.gesture.errors.toggleFailed")
      );
    } finally {
      setGestureBusy(false);
    }
  }, [gestureBusy, recControlReady, gestureDetect?.available, setGestureDetectEnabled, gestureDetectParam, toast, t]);

  // ---- Agent ------------------------------------------------------------------
  // The agent that describes the camera's pictures is picked in the app; older
  // firmware has no `Agent ID` param (the agent is set on its console): no row.
  const cameraAgentParam = findCameraAgentIdParam(device);

  // ---- Camera microphone ----------------------------------------------------
  // The camera's own mic (the live view's mic button is the phone's). Off stops
  // the camera's audio encoder, freeing CPU for its video and screen. The
  // persisted `Microphone` param is the source of truth: the camera also flips
  // it from its talk button. Older firmware has no such param: no row.
  const micParam = device?.params?.find((param) => param.name === ESPRM_CAMERA_MIC_PARAM_NAME);
  const cameraMicEnabled = micParam?.value !== false;

  const handleCameraMicToggle = useCallback(async (next: boolean) => {
    if (micBusy || !micParam) return;
    setMicBusy(true);
    try {
      await micParam.setValue(next);
    } catch (err) {
      if (__DEV__) console.log("[Camera] Microphone param write failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.mic.errors.toggleFailed")
      );
    } finally {
      setMicBusy(false);
    }
  }, [micBusy, micParam, toast, t]);

  /** The alert to show: the live one when the channel delivered a newer one than the param. */
  const shownGestureAlert = useMemo((): { alert: GestureAlertInfo; live: boolean } | null => {
    void gestureDismissTick;
    const fromParam = parseGestureAlertParam(gestureAlertParamValue);
    const live = gestureAlert && (!fromParam || gestureAlert.alertId >= fromParam.alertId) ? gestureAlert : null;
    const pick = live ? { alert: live, live: true } : fromParam ? { alert: fromParam, live: false } : null;
    if (!pick || isGestureAlertDismissed(nodeId, pick.alert.alertId)) return null;
    return pick;
  }, [gestureAlert, gestureAlertParamValue, nodeId, gestureDismissTick]);

  const handleDismissGestureAlert = useCallback(() => {
    if (shownGestureAlert) dismissGestureAlert(nodeId, shownGestureAlert.alert.alertId);
    setGestureDismissTick((v) => v + 1);
  }, [shownGestureAlert, nodeId]);

  // A live trigger while the panel is open: a short heads-up on top of the card.
  const lastToastedAlertRef = useRef<string | null>(null);
  useEffect(() => {
    if (!gestureAlert || gestureAlert.phase !== "analyzing" || !gestureAlert.alertId) return;
    if (lastToastedAlertRef.current === gestureAlert.alertId) return;
    lastToastedAlertRef.current = gestureAlert.alertId;
    toast.showInfo(
      t("device.camera.gesture.detected", {
        name: t(gestureNameKey(gestureAlert.gesture), { defaultValue: gestureAlert.gesture }),
      }),
      t("device.camera.gesture.analyzing")
    );
  }, [gestureAlert, toast, t]);

  /** The alert picture full screen: the SD copy opens as a camera photo (save / share / delete). */
  const handleOpenGestureAlertPhoto = useCallback((uri: string) => {
    const alert = shownGestureAlert?.alert;
    if (alert?.photoId) {
      setViewer({ kind: "camera", item: { photo_id: alert.photoId, ts_ms: alert.tsMs, bytes: 0, w: 0, h: 0, cloud: false } });
      setViewerUri(uri);
      setViewerLoading(true);
      getPhoto(alert.photoId, false)
        .then((full) => setViewerUri(full))
        .catch((err) => { if (__DEV__) console.log("[Camera] alert photo full fetch failed:", err); })
        .finally(() => setViewerLoading(false));
      return;
    }
    // No SD copy: show the cached trigger picture as a phone-side file.
    setViewer({
      kind: "local",
      item: { uri, name: "", photoId: null, tsMs: alert?.tsMs ?? 0, bytes: 0, savedAt: Date.now() },
    });
    setViewerUri(uri);
    setViewerLoading(false);
  }, [shownGestureAlert, getPhoto]);

  // Classic snapshot capture (cloud command-response); the Neo camera build
  // takes photos onto the SD card instead (below).
  const { capturing, captureSnapshot } = useCameraCommand(nodeId);

  // ---- SD photos ------------------------------------------------
  // Mirrored in the `Photos` param so the sheet works with no stream up; take
  // and delete have a param path too (`PhotoCmd`).
  const photosParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_PHOTOS_PARAM_NAME
  );
  const photoCmdParam = device?.params?.find(
    (param) => param.name === ESPRM_CAMERA_PHOTO_CMD_PARAM_NAME
  );
  const photosParamValue = photosParam?.value;

  const listPhotosAnywhere = useCallback(async (
    offset: number,
    limit: number
  ): Promise<SnapListResult> => {
    if (recControlReady) return listPhotos(offset, limit);
    const items = parsePhotosParam(photosParamValue);
    return { total: items.length, items: items.slice(offset, offset + limit) };
  }, [recControlReady, listPhotos, photosParamValue]);

  const getThumb = useCallback((photoId: string) => getPhoto(photoId, true), [getPhoto]);

  const handleTakePhoto = useCallback(async () => {
    if (taking) return;
    setTaking(true);
    try {
      if (recControlReady) {
        const result = await takePhoto();
        if (result) toast.showSuccess(t("device.camera.photo.taken"));
        return;
      }
      if (!photoCmdParam) {
        toast.showError(
          t("layout.shared.errorHeader") || "Error",
          t("device.camera.photo.errors.takeFailed")
        );
        return;
      }
      await photoCmdParam.setValue(PHOTO_CMD_TAKE);
      toast.showSuccess(t("device.camera.photo.taken"));
    } catch (err) {
      if (__DEV__) console.log("[Camera] PhotoCmd take failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.photo.errors.takeFailed")
      );
    } finally {
      setTaking(false);
    }
  }, [taking, recControlReady, takePhoto, photoCmdParam, toast, t]);

  const deletePhotoAnywhere = useCallback(async (photoId: string): Promise<boolean> => {
    if (recControlReady) return deletePhoto(photoId);
    if (!photoCmdParam) {
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.photo.errors.deleteFailed")
      );
      return false;
    }
    try {
      await photoCmdParam.setValue(buildDeletePhotoCmd(photoId));
      removeCachedPhoto(nodeId, photoId);
      return true;
    } catch (err) {
      if (__DEV__) console.log("[Camera] PhotoCmd rm failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.photo.errors.deleteFailed")
      );
      return false;
    }
  }, [recControlReady, deletePhoto, photoCmdParam, nodeId, toast, t]);

  /** Opens a camera photo: the cached thumbnail shows while the full JPEG is fetched. */
  const handleOpenPhoto = useCallback(async (item: SnapItem) => {
    setViewer({ kind: "camera", item });
    const full = getCachedPhotoUri(nodeId, item.photo_id, false);
    setViewerUri(full ?? getCachedPhotoUri(nodeId, item.photo_id, true));
    if (full) {
      setViewerLoading(false);
      return;
    }
    setViewerLoading(true);
    try {
      const uri = await getPhoto(item.photo_id, false);
      setViewerUri((prev) => (prev === null || prev.endsWith("_t.jpg") ? uri : prev));
    } catch (err) {
      if (__DEV__) console.log("[Camera] photo fetch failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        recErrorMessage(err, "device.camera.photo.errors.loadFailed")
      );
    } finally {
      setViewerLoading(false);
    }
  }, [nodeId, getPhoto, toast, t, recErrorMessage]);

  /** Opens a cloud copy: the thumbnail shows while the full JPEG is pulled into the cache. */
  const handleOpenCloudPhoto = useCallback(async (item: CloudPhoto) => {
    setViewer({ kind: "cloud", item });
    const cached = getCachedPhotoUri(nodeId, item.photoId, false);
    if (cached) {
      setViewerUri(cached);
      setViewerLoading(false);
      return;
    }
    setViewerUri(item.thumbKey ? cloud.urlFor(item.thumbKey) : null);
    setViewerLoading(true);
    try {
      const url = cloud.urlFor(item.key);
      if (!url) throw new Error("no cloud credentials");
      setViewerUri(await fetchPhotoFromUrl(url, nodeId, item.photoId));
    } catch (err) {
      if (__DEV__) console.log("[Camera] cloud photo fetch failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.photo.errors.loadFailed")
      );
    } finally {
      setViewerLoading(false);
    }
  }, [nodeId, cloud, toast, t]);

  const handleOpenLocalPhoto = useCallback((item: PhotoLibraryItem) => {
    setViewer({ kind: "local", item });
    setViewerUri(item.uri);
    setViewerLoading(false);
  }, []);

  const handleCloseViewer = useCallback(() => {
    setViewer(null);
    setViewerUri(null);
    setViewerLoading(false);
  }, []);

  /** The full photo must be in the cache (the viewer waited for it). */
  const viewerFullUri = useCallback((): string | null => {
    if (!viewer) return null;
    if (viewer.kind === "local") return viewer.item.uri;
    return getCachedPhotoUri(nodeId, viewer.kind === "cloud" ? viewer.item.photoId : viewer.item.photo_id, false);
  }, [viewer, nodeId]);
  /** Photo id of the viewer's item (camera and cloud copies share ids). */
  const viewerPhotoId = viewer?.kind === "camera"
    ? viewer.item.photo_id
    : viewer?.kind === "cloud" ? viewer.item.photoId : null;

  const handleSavePhoto = useCallback(() => {
    if (!viewerPhotoId) return;
    const uri = viewerFullUri();
    if (!uri) return;
    try {
      savePhotoToLibrary(nodeId, viewerPhotoId, uri);
      setPhotoLibrary(listPhotoLibrary(nodeId));
      toast.showSuccess(t("device.camera.photo.saved"));
    } catch (err) {
      if (__DEV__) console.log("[Camera] photo save failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.photo.errors.saveFailed")
      );
    }
  }, [viewerPhotoId, viewerFullUri, nodeId, toast, t]);

  /**
   * Full JPEG of a camera photo as a cached `file://` URI, fetched when the
   * cache has only the thumbnail (multi-select runs on tiles, not the viewer).
   */
  const ensureFullPhoto = useCallback(async (photoId: string): Promise<string> => {
    return getCachedPhotoUri(nodeId, photoId, false) ?? await getPhoto(photoId, false);
  }, [nodeId, getPhoto]);

  /**
   * Keeps a copy of a camera photo on the phone.
   * @param item - Photo on the camera.
   * @param quiet - Skip the per-item success toast (batch runs toast once).
   * @returns False after toasting the failure.
   */
  const savePhotoItem = useCallback(async (item: SnapItem, quiet = false): Promise<boolean> => {
    try {
      savePhotoToLibrary(nodeId, item.photo_id, await ensureFullPhoto(item.photo_id));
      setPhotoLibrary(listPhotoLibrary(nodeId));
      if (!quiet) toast.showSuccess(t("device.camera.photo.saved"));
      return true;
    } catch (err) {
      if (__DEV__) console.log("[Camera] photo save failed:", err);
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        recErrorMessage(err, "device.camera.photo.errors.saveFailed")
      );
      return false;
    }
  }, [nodeId, ensureFullPhoto, toast, t, recErrorMessage]);

  /**
   * Camera photo -> bucket: the phone sends the file, the camera signs the
   * URL (the app's Neo S3 session is read-only).
   * @param item - Photo on the camera.
   * @param quiet - Skip the per-item success toast (batch runs toast once).
   * @returns False after toasting the failure.
   */
  const uploadPhotoItem = useCallback(async (item: SnapItem, quiet = false): Promise<boolean> => {
    if (uploadingPhotoRef.current) return false;
    uploadingPhotoRef.current = true;
    const photoId = item.photo_id;
    setUploadingPhotoId(photoId);
    try {
      const full = await ensureFullPhoto(photoId);
      await cloudUploadPhoto(photoId, full, getCachedPhotoUri(nodeId, photoId, true), presignCloudPut);
      if (!quiet) toast.showSuccess(t("device.camera.cloud.uploaded"));
      return true;
    } catch (err) {
      if (__DEV__) console.log("[Camera] photo upload failed:", err);
      toast.showError(t("layout.shared.errorHeader") || "Error", cloudErrorMessage(err));
      return false;
    } finally {
      uploadingPhotoRef.current = false;
      setUploadingPhotoId(null);
    }
  }, [nodeId, ensureFullPhoto, cloudUploadPhoto, presignCloudPut, toast, t, cloudErrorMessage]);

  const savePhotoQuiet = useCallback((item: SnapItem) => savePhotoItem(item, true), [savePhotoItem]);
  const uploadPhotoQuiet = useCallback((item: SnapItem) => uploadPhotoItem(item, true), [uploadPhotoItem]);
  const deletePhotoItem = useCallback((item: SnapItem) => deletePhotoAnywhere(item.photo_id), [deletePhotoAnywhere]);

  const handleSharePhoto = useCallback(async () => {
    if (!viewer) return;
    const uri = viewerFullUri();
    if (!uri) return;
    const Sharing = await loadSharing();
    if (!(await Sharing.isAvailableAsync())) {
      toast.showError(
        t("layout.shared.errorHeader") || "Error",
        t("device.camera.recording.errors.shareUnavailable")
      );
      return;
    }
    // Camera / cloud photos are cached under their id; share a copy with a readable name.
    const shareUri = viewer.kind === "camera"
      ? stagePhotoForShare(uri, buildPhotoFileName(device?.name, viewer.item))
      : viewer.kind === "cloud"
        ? stagePhotoForShare(uri, buildPhotoFileName(device?.name, {
            photo_id: viewer.item.photoId, ts_ms: viewer.item.tsMs, bytes: viewer.item.bytes, w: 0, h: 0, cloud: true,
          }))
        : uri;
    await Sharing.shareAsync(shareUri, {
      mimeType: "image/jpeg",
      UTI: "public.jpeg",
      dialogTitle: t("device.camera.photo.shareTitle"),
    });
  }, [viewer, viewerFullUri, device?.name, toast, t]);

  /** Photo in the viewer -> bucket. */
  const handleUploadPhoto = useCallback(async () => {
    if (viewer?.kind !== "camera") return;
    await uploadPhotoItem(viewer.item);
  }, [viewer, uploadPhotoItem]);

  /**
   * Recording -> bucket: exported to MP4 first (same dialog as Share, from the
   * LAN server or a session), then sent with an upload progress dialog.
   * @param item - Recording on the camera.
   * @param batch - Position line for the dialogs when part of a multi-select run.
   * @returns What happened; the sheet is left closed for the caller to reopen.
   */
  const uploadRecordingItem = useCallback(async (
    item: RecListItem,
    batch?: string
  ): Promise<"ok" | "failed" | "cancelled"> => {
    if (uploadingRecId) return "failed";
    const { uri: mp4, cancelled } = await runExport(item, false, batch);
    if (!mp4) return cancelled ? "cancelled" : "failed";
    setUploadingRecId(item.rec_id);
    setUploadState({ done: 0, total: 0, batch });
    const control: NodeS3UploadControl = {};
    uploadControlRef.current = control;
    let lastPercent = -1;
    const onProgress = (done: number, total: number) => {
      const percent = Math.floor((done / Math.max(1, total)) * 100);
      if (percent !== lastPercent) {
        lastPercent = percent;
        setUploadState({ done, total, batch });
      }
    };
    try {
      await uploadRecordingMp4(
        item.rec_id, mp4, getCachedPosterUri(nodeId, item.rec_id), presignCloudPut, onProgress, control
      );
      return "ok";
    } catch (err) {
      if (control.cancelled) return "cancelled";
      if (__DEV__) console.log("[Camera] recording upload failed:", err);
      toast.showError(t("layout.shared.errorHeader") || "Error", cloudErrorMessage(err));
      return "failed";
    } finally {
      uploadControlRef.current = null;
      setUploadingRecId(null);
      setUploadState(null);
    }
  }, [uploadingRecId, runExport, uploadRecordingMp4, presignCloudPut, nodeId, toast, t, cloudErrorMessage]);

  const handleUploadRecording = useCallback(async (item: RecListItem) => {
    const outcome = await uploadRecordingItem(item);
    if (outcome === "ok") toast.showSuccess(t("device.camera.cloud.uploaded"));
    setRecordingsOpen(true);
  }, [uploadRecordingItem, toast, t]);

  /** Multi-select upload: one recording after another; cancel stops the run. */
  const handleUploadRecordings = useCallback(async (items: RecListItem[]) => {
    let uploaded = 0;
    for (let i = 0; i < items.length; i++) {
      const outcome = await uploadRecordingItem(
        items[i], t("device.camera.select.batchItem", { index: i + 1, count: items.length })
      );
      if (outcome === "ok") uploaded += 1;
      if (outcome === "cancelled") break;
    }
    if (uploaded > 0) toast.showSuccess(t("device.camera.select.uploadedCount", { count: uploaded }));
    setRecordingsOpen(true);
  }, [uploadRecordingItem, toast, t]);

  const handleDeleteFromViewer = useCallback(() => {
    if (!viewer) return;
    if (viewer.kind === "camera") setPhotoDeleteTarget(viewer.item);
    else if (viewer.kind === "cloud") setCloudPhotoDeleteTarget(viewer.item);
    else setLocalPhotoDeleteTarget(viewer.item);
  }, [viewer]);

  const handleConfirmCloudPhotoDelete = useCallback(async () => {
    const target = cloudPhotoDeleteTarget;
    setCloudPhotoDeleteTarget(null);
    if (!target) return;
    try {
      await cloud.deletePhoto(target);
      if (viewer?.kind === "cloud" && viewer.item.photoId === target.photoId) handleCloseViewer();
    } catch (err) {
      if (__DEV__) console.log("[Camera] cloud photo delete failed:", err);
      toast.showError(t("layout.shared.errorHeader") || "Error", t("device.camera.cloud.deleteFailed"));
    }
  }, [cloudPhotoDeleteTarget, cloud, viewer, handleCloseViewer, toast, t]);
  const cloudThumbUri = useCallback(
    (photo: CloudPhoto) => cloud.urlFor(photo.thumbKey ?? photo.key),
    [cloud]
  );

  const handleConfirmPhotoDelete = useCallback(async () => {
    const target = photoDeleteTarget;
    setPhotoDeleteTarget(null);
    if (!target) return;
    if (await deletePhotoAnywhere(target.photo_id)) handleCloseViewer();
  }, [photoDeleteTarget, deletePhotoAnywhere, handleCloseViewer]);

  const handleConfirmLocalPhotoDelete = useCallback(() => {
    const target = localPhotoDeleteTarget;
    setLocalPhotoDeleteTarget(null);
    if (!target) return;
    deletePhotoLibraryItem(target.uri);
    setPhotoLibrary(listPhotoLibrary(nodeId));
    if (viewer?.kind === "local" && viewer.item.uri === target.uri) handleCloseViewer();
  }, [localPhotoDeleteTarget, nodeId, viewer, handleCloseViewer]);

  // Kept copies are read from disk each time the sheet opens (one dir listing).
  useEffect(() => {
    if (photosOpen) setPhotoLibrary(listPhotoLibrary(nodeId));
  }, [photosOpen, nodeId]);

  const viewerSaved = !!viewerPhotoId && photoLibrary.some((l) => l.photoId === viewerPhotoId);
  const viewerTitle = viewer
    ? recordingTitle(
        viewer.kind === "camera" ? viewer.item.ts_ms : viewer.item.tsMs,
        viewer.kind === "camera" ? viewer.item.photo_id : viewer.kind === "cloud" ? viewer.item.photoId : viewer.item.name
      )
    : "";

  const autoStartAttemptedRef = useRef(false);

  // filtered params (excluding channel and hidden params). The device's
  // `Recording` toggle is a plain boolean param, so it would render as a
  // generic switch under the Recordings entry; the record control lives in
  // the video overlay (and the param still feeds `isRecording` above).
  const filteredParams = useMemo(() => {
    return filterDeviceParamsByType(device?.params, [
      ESPRM_CHANNEL_PARAM_TYPE,
      ESPRM_NAME_PARAM_TYPE,
      ESPRM_UI_HIDDEN_PARAM_TYPE,
    ]).filter((p) => p.name !== ESPRM_CAMERA_RECORDING_PARAM_NAME);
  }, [device?.params]);

  // Create params map for rendering (memoized for performance)
  const paramsMap = useMemo(() => buildParamsMap(), []);

  // Warning message computation
  const warningMessage = useMemo(() => {
    if (!channelName) {
      return t("device.camera.errors.channelNameRequired");
    }
    return null;
  }, [channelName, t]);

  /**
   * Locks Control's shared ScrollView while a param gesture is active.
   * @param updating - True while the control is being interacted with
   */
  const onSetUpdating = (updating: boolean) => {
    setScrollEnabled?.(!updating);
  };

  /**
   * Handles the play/pause button press for video streaming.
   * Toggles between starting and stopping the video stream. If the device
   * is not connected or channel name is missing, the function returns early
   * (a warning banner will be displayed in the UI).
   */
  const handlePlayPress = () => {
    // Early return if conditions are not met (warning will be shown in UI)
    if (!canStream) {
      return;
    }

    if (isStreaming) {
      stopStreaming();
    } else {
      startStreaming();
    }
  };

  /** Fullscreen was entered for a recording picked from the list (see handlePlayRecording). */
  const playbackFullscreenRef = useRef(false);

  /**
   * Enters or leaves fullscreen for the video player. Locks screen orientation
   * to landscape when entering and back to portrait when leaving.
   * @param next - True for fullscreen.
   * @returns Promise that resolves when orientation change completes
   */
  const setFullscreen = useCallback(async (next: boolean) => {
    setIsFullscreen(next);
    if (!next) playbackFullscreenRef.current = false;

    try {
      if (next) {
        // Lock to landscape when entering fullscreen
        await ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.LANDSCAPE
        );
        NavigationBar.setBackgroundColorAsync(tokens.colors.black);
      } else {
        // Lock to portrait orientation when exiting fullscreen
        await ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP
        );
        NavigationBar.setBackgroundColorAsync(tokens.colors.white);
      }
    } catch (error) {
      if (__DEV__) {
        console.error("Failed to change screen orientation:", error);
      }
    }
  }, []);

  /** Switches between the small player and fullscreen. */
  const toggleFullscreen = useCallback(
    () => setFullscreen(!isFullscreen),
    [isFullscreen, setFullscreen]
  );

  // In fullscreen, the Android back button / back gesture returns to the
  // small player instead of leaving the camera screen.
  useEffect(() => {
    if (!isFullscreen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void toggleFullscreen();
      return true;
    });
    return () => sub.remove();
  }, [isFullscreen, toggleFullscreen]);

  /**
   * A recording picked from the list opens straight in the fullscreen player,
   * as phone and cloud copies open their own player, instead of dropping the
   * user back on the control screen with a small player at the top. Leaving
   * fullscreen keeps it playing in the small player.
   * @param recId - Recording to play.
   */
  const handlePlayRecording = useCallback((recId: string) => {
    setRecordingsOpen(false);
    if (!isFullscreen) {
      playbackFullscreenRef.current = true;
      void setFullscreen(true);
    }
    void playRecording(recId).then((ok) => {
      if (!ok && playbackFullscreenRef.current) void setFullscreen(false);
    });
  }, [isFullscreen, playRecording, setFullscreen]);

  // When that playback ends (back to live, end of the file, a dropped session)
  // the fullscreen it opened closes with it.
  const playbackRunning = recordingEnabled && playback.state !== "idle";
  const wasPlaybackRunningRef = useRef(false);
  useEffect(() => {
    const was = wasPlaybackRunningRef.current;
    wasPlaybackRunningRef.current = playbackRunning;
    if (was && !playbackRunning && playbackFullscreenRef.current) void setFullscreen(false);
  }, [playbackRunning, setFullscreen]);

  /**
   * Auto-start the video stream when the panel opens and a channel is available,
   * so the user does not need to tap play first. Runs once per mount; manual stop
   * via the player is respected until the user leaves the screen.
   */
  useEffect(() => {
    if (!canStream || autoStartAttemptedRef.current) {
      return;
    }
    autoStartAttemptedRef.current = true;
    void startStreaming();
  }, [canStream, startStreaming]);

  // Cleanup: restore portrait orientation and white navigation bar when component unmounts
  useEffect(() => {
    return () => {
      // Restore portrait orientation and white navigation bar on unmount
      Promise.all([
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP),
        NavigationBar.setBackgroundColorAsync(tokens.colors.white),
      ]).catch((error) => {
        if (__DEV__) {
          console.error("Failed to restore orientation and navigation bar on unmount:", error);
        }
      });
    };
  }, []);

  // ---- Control dock ----------------------------------------------------------
  // Talk, sound and video call act on the live session, so they wait for the
  // stream; talk and video call also pause while a recording plays (the
  // session carries recorded media). Record and photo also work over the
  // device params with no stream up.
  const isPlaybackActive = recordingEnabled && playback.state !== "idle";
  const sessionControlsOff = !isStreaming;
  const dockStart: CameraDockAction[] = [
    {
      key: "talk",
      label: t(isMicEnabled && !sessionControlsOff ? "device.camera.ui.dock.talking" : "device.camera.ui.dock.talk"),
      icon: Mic,
      onPress: toggleMic,
      active: isMicEnabled && !sessionControlsOff && !isPlaybackActive,
      pulse: true,
      disabled: sessionControlsOff || isPlaybackActive,
      qaId: "button_dock_talk",
    },
    {
      key: "sound",
      label: t(isSpeakerMuted ? "device.camera.ui.dock.muted" : "device.camera.ui.dock.sound"),
      icon: isSpeakerMuted ? VolumeX : Volume2,
      onPress: toggleSpeaker,
      disabled: sessionControlsOff,
      qaId: "button_dock_sound",
    },
  ];
  const photoAction: CameraDockAction = recordingEnabled
    ? {
        key: "photo",
        label: t("device.camera.ui.dock.photo"),
        icon: CameraIcon,
        onPress: () => void handleTakePhoto(),
        busy: taking,
        qaId: "button_take_photo_panel",
      }
    : {
        key: "photo",
        label: t("device.camera.ui.dock.photo"),
        icon: CameraIcon,
        onPress: captureSnapshot,
        busy: capturing,
        disabled: !isConnected,
        qaId: "button_capture_snapshot",
      };
  const dockEnd: CameraDockAction[] = [
    photoAction,
    {
      key: "video",
      label: t(isCameraEnabled && !sessionControlsOff ? "device.camera.ui.dock.onCall" : "device.camera.ui.dock.videoCall"),
      icon: Video,
      onPress: toggleCamera,
      active: isCameraEnabled && !sessionControlsOff,
      disabled: sessionControlsOff || isPlaybackActive,
      qaId: "button_dock_video_call",
    },
  ];
  const dockRecord: CameraDockRecord | undefined = recordingEnabled
    ? {
        recording: isRecording,
        elapsedMs: recording.recording ? recording.elapsedMs : null,
        label: t("device.camera.ui.dock.record"),
        recordingLabel: t("device.camera.recording.recording"),
        stopLabel: t("device.camera.recording.stop"),
        onPress: () => void handleRecordToggle(),
        qaId: "button_dock_record",
      }
    : undefined;

  return (
    <View style={styles.container} {...testProps("view_camera")}>
      <View {...testProps("scroll_camera")}>
        {/* Warning Banner */}
        {warningMessage && (
          <WarningBanner message={warningMessage} qaId="camera_warning" />
        )}

        {/* Live view */}
        <VideoPlayer
          isPlaying={isStreaming}
          onPlayPress={handlePlayPress}
          onFullscreenPress={toggleFullscreen}
          isFullscreen={isFullscreen}
          videoStream={videoStream}
          isLoading={isLoading}
          error={error}
          connectionState={connectionState}
          stats={stats}
          setStatsUpdatesEnabled={setStatsUpdatesEnabled}
          disabled={!canStream}
          onStop={stopStreaming}
          isMicEnabled={isMicEnabled}
          onMicToggle={toggleMic}
          isSpeakerMuted={isSpeakerMuted}
          onSpeakerToggle={toggleSpeaker}
          isCameraEnabled={isCameraEnabled}
          onCameraToggle={toggleCamera}
          localVideoStream={localVideoStream}
          isRecording={recordingEnabled ? isRecording : false}
          recordingElapsedMs={recording.elapsedMs}
          onRecordToggle={recordingEnabled ? handleRecordToggle : undefined}
          playback={recordingEnabled ? playback : null}
          onPlaybackPause={() => void pausePlayback()}
          onPlaybackResume={() => void resumePlayback()}
          onPlaybackSeek={(posMs) => void seekPlayback(posMs)}
          onBackToLive={() => void backToLive()}
          playbackSource={sessionPath}
          sessionPath={sessionPath}
          detectionBoxes={gestureSupported && gestureEnabled ? detBoxes.boxes : undefined}
          onPlaybackShare={recordingEnabled ? handlePlaybackShare : undefined}
          onPlaybackDelete={
            recordingEnabled ? () => setPlaybackDeleteId(playback.recId) : undefined
          }
        />

        {/* Talk · Sound · Record · Photo · Video call */}
        <CameraControlDock start={dockStart} end={dockEnd} record={dockRecord} />

        {/* Camera settings: its own microphone first (kept above AI Vision so it is easy to find),
            then any other device params */}
        {(micParam || filteredParams.length > 0) && (
          <CameraSection
            title={t("device.camera.ui.sections.device")}
            icon={SlidersHorizontal}
            qaId="section_camera_device"
          >
            {micParam && (
              <CameraGroup>
                <CameraMicToggle
                  enabled={cameraMicEnabled}
                  busy={micBusy}
                  onChange={(next) => void handleCameraMicToggle(next)}
                />
              </CameraGroup>
            )}
            {filteredParams.length > 0 && (
              <DeviceParamsRenderer
                params={filteredParams}
                allParams={device?.params || []}
                isConnected={isConnected}
                onSetUpdating={onSetUpdating}
                paramsMap={paramsMap}
              />
            )}
          </CameraSection>
        )}

        {/* AI Vision: the latest alert with the agent's description, and the detection switch */}
        {(gestureSupported || cameraAgentParam) && (
          <CameraSection
            title={t("device.camera.ui.sections.ai")}
            caption={t("device.camera.ui.sections.aiCaption")}
            icon={Sparkles}
            iconColor={cameraTheme.aiText}
            qaId="section_camera_ai"
          >
            {!gestureSupported ? null : shownGestureAlert ? (
              <GestureAlertCard
                alert={shownGestureAlert.alert}
                kind={shownGestureAlert.alert.gesture === "face" ? "face" : "gesture"}
                live={shownGestureAlert.live}
                getPhoto={getGestureAlertPhoto}
                onOpenPhoto={handleOpenGestureAlertPhoto}
                onDismiss={handleDismissGestureAlert}
              />
            ) : (
              <GestureAlertPlaceholder />
            )}
            {gestureSupported && <View style={styles.stackGap} />}
            <CameraGroup>
              {gestureSupported && (
                <GestureDetectToggle
                  kind={gestureDetect?.kind ?? "face"}
                  enabled={!!gestureEnabled}
                  running={!!(gestureDetect?.running && recControlReady)}
                  unavailable={gestureUnavailable}
                  busy={gestureBusy}
                  held={isCameraEnabled}
                  onChange={(next) => void handleGestureToggle(next)}
                />
              )}
              {cameraAgentParam && device && <CameraAgentRow node={node} device={device} />}
            </CameraGroup>
          </CameraSection>
        )}

        {/* Library: recordings and photos on the SD card, the phone and the cloud */}
        <CameraSection
          title={t("device.camera.ui.sections.library")}
          caption={recordingEnabled ? t("device.camera.ui.sections.libraryCaption") : undefined}
          icon={FolderOpen}
          qaId="section_camera_library"
        >
          <View style={styles.tiles}>
            {recordingEnabled ? (
              <>
                <CameraLibraryTile
                  title={t("device.camera.ui.library.recordings")}
                  caption={t("device.camera.ui.library.storage")}
                  icon={Film}
                  tint={cameraTheme.rec}
                  tintSoft={cameraTheme.recSoft}
                  onPress={handleOpenRecordings}
                  qaId="button_open_recordings"
                />
                <CameraLibraryTile
                  title={t("device.camera.ui.library.photos")}
                  caption={t("device.camera.ui.library.storage")}
                  icon={Images}
                  tint={cameraTheme.accentText}
                  tintSoft={cameraTheme.accentSoft}
                  onPress={() => setPhotosOpen(true)}
                  qaId="button_open_photos"
                />
              </>
            ) : (
              <CameraLibraryTile
                title={t("device.camera.gallery")}
                caption={t("device.camera.ui.library.galleryCaption")}
                icon={Images}
                tint={cameraTheme.accentText}
                tintSoft={cameraTheme.accentSoft}
                onPress={() =>
                  router.push(
                    (`/(control)/Gallery?id=${nodeId}&device=${encodeURIComponent(device?.name ?? "")}`) as Href
                  )
                }
                qaId="button_open_gallery"
              />
            )}
          </View>
        </CameraSection>
      </View>

      {recordingEnabled && (
        <>
          <CameraRecordingsSheet
            visible={recordingsOpen}
            onClose={() => setRecordingsOpen(false)}
            listRecordings={listRecordingsAnywhere}
            getPoster={getPoster}
            deleteRecording={deleteRecordingAnywhere}
            onPlay={handlePlayRecording}
            onShare={(item) => void handleShareRecording(item)}
            onDownload={(item) => void handleDownloadRecording(item)}
            onUpload={(item) => void handleUploadRecording(item)}
            onDownloadMany={handleDownloadRecordings}
            onUploadMany={handleUploadRecordings}
            uploadingId={uploadingRecId ?? (cloudUpload?.kind === "rec" ? cloudUpload.id : null)}
            cloudIds={cloudIds}
            refreshKey={cloudVersion}
            library={library}
            onPlayLocal={handlePlayLocal}
            onShareLocal={handleShareLocal}
            onDeleteLocal={setLocalDeleteTarget}
            cloudRecordings={cloud.recordings}
            cloudHint={cloud.enabled ? (cloud.error ?? null) : t("device.camera.cloud.notConfiguredHint")}
            cloudLoading={cloud.loading}
            cloudPosterUri={cloudPosterUri}
            onPlayCloud={handlePlayCloud}
            onDeleteCloud={setCloudDeleteTarget}
            online={recControlReady}
            errorMessage={recErrorMessage}
          />
          <CloudVideoPlayer
            visible={cloudPlayer.video !== null}
            uri={cloudPlayer.uri}
            progress={cloudPlayer.progress}
            title={cloudPlayer.video?.title ?? ""}
            onClose={cloudPlayer.close}
          />
          <ConfirmationDialog
            open={cloudDeleteTarget !== null}
            title={t("device.camera.cloud.delete")}
            description={t("device.camera.cloud.deleteConfirm")}
            confirmText={t("device.camera.recording.deleteShort")}
            cancelText={t("device.camera.recording.cancel")}
            confirmColor={tokens.colors.red}
            onConfirm={() => void handleConfirmCloudDelete()}
            onCancel={() => setCloudDeleteTarget(null)}
            qaId="delete_cloud_recording"
          />
          <LocalRecordingPlayer
            uri={localPlaying?.uri ?? null}
            title={localPlaying ? recordingTitle(localPlaying.startMs, localPlaying.name) : ""}
            onClose={handleCloseLocal}
            onShare={handleShareCurrentLocal}
            onDelete={handleDeleteCurrentLocal}
          />
          <ConfirmationDialog
            open={localDeleteTarget !== null}
            title={t("device.camera.recording.deleteLocal")}
            description={t("device.camera.recording.deleteLocalConfirm")}
            confirmText={t("device.camera.recording.deleteShort")}
            cancelText={t("device.camera.recording.cancel")}
            confirmColor={tokens.colors.red}
            onConfirm={handleConfirmLocalDelete}
            onCancel={() => setLocalDeleteTarget(null)}
            qaId="delete_local_recording"
          />
          <RecordingExportDialog
            visible={exportState !== null}
            doneBytes={exportState?.done ?? 0}
            totalBytes={exportState?.total ?? 0}
            batchLabel={exportState?.batch}
            onCancel={handleCancelExport}
          />
          <RecordingExportDialog
            visible={uploadState !== null}
            doneBytes={uploadState?.done ?? 0}
            totalBytes={uploadState?.total ?? 0}
            batchLabel={uploadState?.batch}
            onCancel={() => uploadControlRef.current?.cancel?.()}
            titleKey="device.camera.cloud.uploadingTitle"
            progressKey="device.camera.cloud.uploadProgress"
          />
          <CameraPhotosSheet
            visible={photosOpen}
            onClose={() => setPhotosOpen(false)}
            listPhotos={listPhotosAnywhere}
            getThumb={getThumb}
            onOpen={(item) => void handleOpenPhoto(item)}
            savePhoto={savePhotoQuiet}
            uploadPhoto={uploadPhotoQuiet}
            deletePhoto={deletePhotoItem}
            onTake={() => void handleTakePhoto()}
            taking={taking}
            refreshKey={photosVersion}
            library={photoLibrary}
            cloudIds={cloudIds}
            cloudPhotos={cloud.photos}
            cloudHint={cloud.enabled ? (cloud.error ?? null) : t("device.camera.cloud.notConfiguredHint")}
            cloudLoading={cloud.loading}
            cloudThumbUri={cloudThumbUri}
            onOpenCloud={(item) => void handleOpenCloudPhoto(item)}
            onOpenLocal={handleOpenLocalPhoto}
            online={recControlReady}
            errorMessage={recErrorMessage}
          />
          <PhotoViewer
            uri={viewerUri}
            loading={viewerLoading}
            title={viewerTitle}
            source={viewer?.kind === "local" ? "phone" : viewer?.kind === "cloud" ? "cloud" : "sd"}
            via={sessionPath ?? (localTransport ? "lan" : "cloud")}
            saved={!!viewerSaved}
            inCloud={viewer?.kind === "camera"
              ? viewer.item.cloud || cloudIds.has(viewer.item.photo_id)
              : viewer?.kind === "cloud"}
            uploading={viewer?.kind === "camera"
              && (uploadingPhotoId === viewer.item.photo_id
                || (cloudUpload?.kind === "photo" && cloudUpload.id === viewer.item.photo_id))}
            onClose={handleCloseViewer}
            onSave={handleSavePhoto}
            onShare={() => void handleSharePhoto()}
            onUpload={viewer?.kind === "cloud" ? undefined : () => void handleUploadPhoto()}
            onDelete={handleDeleteFromViewer}
          />
          <ConfirmationDialog
            open={photoDeleteTarget !== null}
            title={t("device.camera.photo.delete")}
            description={t("device.camera.photo.deleteConfirm")}
            confirmText={t("device.camera.recording.deleteShort")}
            cancelText={t("device.camera.recording.cancel")}
            confirmColor={tokens.colors.red}
            onConfirm={() => void handleConfirmPhotoDelete()}
            onCancel={() => setPhotoDeleteTarget(null)}
            qaId="delete_photo"
          />
          <ConfirmationDialog
            open={cloudPhotoDeleteTarget !== null}
            title={t("device.camera.cloud.delete")}
            description={t("device.camera.cloud.deletePhotoConfirm")}
            confirmText={t("device.camera.recording.deleteShort")}
            cancelText={t("device.camera.recording.cancel")}
            confirmColor={tokens.colors.red}
            onConfirm={() => void handleConfirmCloudPhotoDelete()}
            onCancel={() => setCloudPhotoDeleteTarget(null)}
            qaId="delete_cloud_photo"
          />
          <ConfirmationDialog
            open={localPhotoDeleteTarget !== null}
            title={t("device.camera.recording.deleteLocal")}
            description={t("device.camera.photo.deleteLocalConfirm")}
            confirmText={t("device.camera.recording.deleteShort")}
            cancelText={t("device.camera.recording.cancel")}
            confirmColor={tokens.colors.red}
            onConfirm={handleConfirmLocalPhotoDelete}
            onCancel={() => setLocalPhotoDeleteTarget(null)}
            qaId="delete_local_photo"
          />
          <ConfirmationDialog
            open={playbackDeleteId !== null}
            title={t("device.camera.recording.delete")}
            description={t("device.camera.recording.deleteConfirm")}
            confirmText={t("device.camera.recording.delete")}
            cancelText={t("device.camera.recording.cancel")}
            confirmColor={tokens.colors.red}
            onConfirm={() => void handleConfirmPlaybackDelete()}
            onCancel={() => setPlaybackDeleteId(null)}
            qaId="delete_playing_recording"
          />
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    paddingBottom: 12,
  },
  stackGap: {
    height: 10,
  },
  tiles: {
    flexDirection: "row",
    gap: 10,
  },
});

export default observer(Camera);


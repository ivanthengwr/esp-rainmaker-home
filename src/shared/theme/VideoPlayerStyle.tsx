/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { StyleSheet } from "react-native";
import { cameraTheme as c, cameraRadius } from "@shared/theme/cameraTheme";

/** Distance of the on-video HUD from the picture's edges. */
export const HUD_EDGE = 12;
/** Height of a HUD pill (status, REC, link quality). */
export const HUD_PILL_HEIGHT = 26;

/**
 * VideoPlayer Styles
 *
 * Styles for the camera live view and its parts: the picture frame, the
 * on-video HUD (status / REC / link pills, fullscreen and close buttons, the
 * centre call-to-action), the tap-to-show media overlay, the recording
 * playback transport and the stream details panel. Dark by design: every part
 * is drawn over video or on the camera screen's dark background.
 */
export const videoPlayerStyles = StyleSheet.create({
  // ---- Frame ---------------------------------------------------------------
  container: {
    backgroundColor: "#000000",
    position: "relative",
    overflow: "hidden",
    borderRadius: cameraRadius.video,
    width: "100%",
    aspectRatio: 16 / 9,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineStrong,
  },
  fullscreenContainer: {
    position: "absolute",
    // top, left, bottom, right are set dynamically with negative insets
    backgroundColor: "#000000",
    zIndex: 9999,
    elevation: 20,
  },
  videoContainer: {
    backgroundColor: "#000000",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
    width: "100%",
    height: "100%",
  },
  videoElement: {
    width: "100%",
    height: "100%",
    backgroundColor: "#000000",
  },
  scrimTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 76,
  },
  scrimBottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 76,
  },

  // ---- Centre states (idle / connecting / error / buffering) ---------------
  centerLayer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  centerDim: {
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  playCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.14)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.28)",
  },
  playCircleDisabled: {
    opacity: 0.4,
  },
  errorCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(231,76,60,0.22)",
  },
  centerTitle: {
    color: c.onVideo,
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  centerCaption: {
    color: c.onVideoDim,
    fontSize: 12,
    fontWeight: "500",
  },
  retryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
    paddingHorizontal: 18,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.onVideo,
  },
  retryText: {
    color: c.text,
    fontSize: 13,
    fontWeight: "700",
  },

  // ---- HUD -----------------------------------------------------------------
  hudTop: {
    position: "absolute",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  hudBottom: {
    position: "absolute",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: 8,
  },
  hudCluster: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    flexShrink: 1,
  },
  hudPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: HUD_PILL_HEIGHT,
    paddingHorizontal: 10,
    borderRadius: HUD_PILL_HEIGHT / 2,
    backgroundColor: c.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
  },
  hudPillPressed: {
    backgroundColor: c.glassStrong,
  },
  hudPillActive: {
    borderColor: "rgba(255,255,255,0.6)",
    backgroundColor: "rgba(44,90,160,0.6)",
  },
  hudPillText: {
    color: c.onVideo,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.9,
  },
  hudPillMeta: {
    color: "rgba(245,247,250,0.78)",
    fontSize: 11,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  hudDivider: {
    width: StyleSheet.hairlineWidth,
    height: 12,
    backgroundColor: "rgba(255,255,255,0.3)",
  },
  recPill: {
    backgroundColor: c.rec,
    borderColor: "transparent",
  },
  playbackPill: {
    backgroundColor: c.accent,
    borderColor: "transparent",
  },
  /** Floating placement of a badge used outside the HUD (photo / phone / cloud viewers). */
  floatingBadge: {
    position: "absolute",
    top: HUD_EDGE,
    left: HUD_EDGE,
    zIndex: 20,
  },
  /** "Exit full screen" button, top-right of the fullscreen picture. */
  exitPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: c.glassStrong,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
  },
  exitText: {
    color: c.onVideo,
    fontSize: 13,
    fontWeight: "600",
  },
  glassButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
  },

  // ---- Self-view of the phone camera (two-way video) ----------------------
  localPreview: {
    position: "absolute",
    top: HUD_EDGE,
    right: HUD_EDGE,
    width: 72,
    height: 96,
    borderRadius: 12,
    overflow: "hidden",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.75)",
    backgroundColor: "#000000",
  },
  localPreviewFullscreen: {
    width: 112,
    height: 150,
    borderRadius: 16,
  },

  // ---- Tap-to-show media overlay -------------------------------------------
  mediaOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
  },
  overlayStopButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: c.glassStrong,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
    justifyContent: "center",
    alignItems: "center",
  },
  overlayBar: {
    position: "absolute",
    bottom: 16,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 36,
    backgroundColor: c.glassStrong,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
  },
  overlayBarRaised: {
    bottom: 84,
  },
  overlayButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(255,255,255,0.1)",
    justifyContent: "center",
    alignItems: "center",
  },
  overlayButtonActive: {
    backgroundColor: c.accent,
  },
  overlayButtonRecording: {
    backgroundColor: c.rec,
  },
  overlayButtonDisabled: {
    opacity: 0.35,
  },

  // ---- Recording playback: panel under the video (portrait) ----------------
  playbackPanel: {
    marginTop: 12,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
    borderRadius: cameraRadius.card,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
  },
  playbackSliderPanel: {
    width: "100%",
    height: 36,
  },
  playbackTimes: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    marginTop: -4,
  },
  playbackTime: {
    color: c.textSecondary,
    fontSize: 12,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  playbackControls: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
  },
  playbackSideStart: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 10,
  },
  playbackSideEnd: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
  },
  playbackMainButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.accent,
  },
  playbackIconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  playbackLiveButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    backgroundColor: c.surfaceRaised,
  },
  playbackLiveText: {
    color: c.text,
    fontSize: 13,
    fontWeight: "700",
  },

  // ---- Recording playback: overlay bar (fullscreen) ------------------------
  playbackOverlay: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 30,
    backgroundColor: c.glassStrong,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
    zIndex: 30,
  },
  playbackOverlayButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  playbackSlider: {
    flex: 1,
    height: 36,
  },
  playbackOverlayTime: {
    color: c.onVideo,
    fontSize: 12,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    marginHorizontal: 4,
  },

  // ---- Stream details ------------------------------------------------------
  statsPortraitWrapper: {
    width: "100%",
    marginTop: 12,
    padding: 16,
    borderRadius: cameraRadius.card,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
  },
  statsOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1000,
    backgroundColor: c.scrim,
  },
  statsDrawer: {
    position: "absolute",
    top: 0,
    left: 0,
    bottom: 0,
    width: 320,
    backgroundColor: c.surface,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: c.hairlineStrong,
    zIndex: 1001,
    paddingTop: 20,
    paddingRight: 20,
    paddingBottom: 16,
    paddingLeft: 64,
  },
  statsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  statsCloseButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: c.surfaceRaised,
  },
  statsContainer: {
    flex: 1,
  },
  statsTitle: {
    color: c.text,
    fontSize: 16,
    fontWeight: "700",
  },
  statsSection: {
    marginBottom: 14,
  },
  statsSectionTitle: {
    color: c.textTertiary,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.2,
    marginBottom: 10,
  },
  statsRow: {
    flexDirection: "row",
    marginBottom: 10,
    gap: 12,
  },
  statItem: {
    flex: 1,
  },
  statLabel: {
    color: c.textSecondary,
    fontSize: 11,
    marginBottom: 3,
  },
  statValue: {
    color: c.text,
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});

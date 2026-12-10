/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { tokens } from "@shared/theme/tokens";

const app = tokens.colors;

/**
 * Palette of the camera control screen, built on RainMaker Home's light
 * theme (page `bg5`, white cards, brand blue `primary`, slate text) so the
 * camera screen looks like the rest of the app. Controls drawn over video
 * keep their dark glass (`glass*`, `onVideo*`) whatever the page colours.
 */
export const cameraTheme = {
  /** Screen background. */
  bg: app.bg5,
  /** Cards and grouped rows. */
  surface: app.white,
  /** Round buttons and soft fills on a card. */
  surfaceRaised: "#F1F4F8",
  /** Pressed / selected fills. */
  surfaceHigh: app.bg1,
  hairline: "#E6EAF0",
  hairlineStrong: "#D5DCE5",

  text: app.text_primary,
  textSecondary: app.text_secondary,
  textTertiary: "#94A3B8",

  /** Brand blue: filled buttons and active toggles (white content on top). */
  accent: app.primary,
  /** Brand blue for progress bars, sliders, rings and outlines. */
  accentLine: app.primary,
  /** Brand blue for text and icons. */
  accentText: app.primary,
  accentSoft: app.bg4,
  /** AI accent gradient (alerts, agent descriptions): brand blue into violet. */
  aiFrom: app.primary,
  aiTo: "#6D5BD0",
  aiSoft: "rgba(109,91,208,0.08)",
  aiText: "#5A48BE",

  live: app.green,
  liveSoft: "rgba(39,174,96,0.12)",
  /** Live green dark enough for small text on white. */
  liveText: app.success,
  rec: app.red,
  recSoft: "rgba(231,76,60,0.12)",
  warn: app.orange,
  danger: app.red,
  dangerSoft: "rgba(231,76,60,0.1)",

  /** Translucent fills for controls drawn over video. */
  glass: "rgba(15,23,42,0.5)",
  glassStrong: "rgba(15,23,42,0.78)",
  glassBorder: "rgba(255,255,255,0.16)",
  /** Text drawn over video. */
  onVideo: "#FFFFFF",
  onVideoDim: "rgba(255,255,255,0.8)",
  /** Dimmed backdrop behind dialogs and sheets. */
  scrim: "rgba(15,23,42,0.4)",

  switchTrackOff: "#CBD5E1",
} as const;

/** Corner radii shared by camera surfaces. */
export const cameraRadius = {
  card: 20,
  video: 20,
  tile: 14,
  pill: 999,
} as const;

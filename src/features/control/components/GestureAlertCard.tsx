/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { View, Text, Pressable, Image, StyleSheet, ActivityIndicator, Animated, Easing } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { ThumbsUp, ScanFace, ImageOff, X, Sparkles, Maximize2 } from "lucide-react-native";
import { useTranslation } from "react-i18next";

import { cameraTheme as c, cameraRadius } from "@shared/theme/cameraTheme";
import { testProps } from "@shared/utils/testProps";
import { gestureNameKey, type GestureAlertInfo } from "@shared/utils/camera/gestureAlerts";

/** Props for the gesture alert card. */
export interface GestureAlertCardProps {
  /** The alert to show. */
  alert: GestureAlertInfo;
  /** True when the alert arrived over the live channel (vs. the device param). */
  live: boolean;
  /** Face or hand-gesture alert (icon). */
  kind?: "face" | "gesture";
  /** Resolves the alert picture to a `file://` URI (cached); rejects when unavailable. */
  getPhoto: (alertId: string, photoId: string | null) => Promise<string>;
  /** Opens the picture full screen (undefined hides the action). */
  onOpenPhoto?: (uri: string) => void;
  /** Hides the card. */
  onDismiss: () => void;
}

const AI_GRADIENT = [c.aiFrom, c.aiTo] as const;

/**
 * Relative time for the alert header ("Just now", "5 min ago", or the clock).
 * @param tsMs - Trigger time (epoch ms), 0 when unknown.
 * @param justNow - Translated "just now".
 * @returns Display string.
 */
function alertTime(tsMs: number, justNow: string): string {
  if (!tsMs) return justNow;
  const age = Date.now() - tsMs;
  if (age < 60_000) return justNow;
  const d = new Date(tsMs);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Three dots that light up in turn while the agent is still describing.
 * @returns The dots element.
 */
const ThinkingDots: React.FC = () => {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(phase, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [phase]);
  // Each dot peaks in its own third of the cycle (the first one wraps around).
  const peaks = [
    [1, 0.3, 0.3, 1],
    [0.3, 1, 0.3, 0.3],
    [0.3, 0.3, 1, 0.3],
  ];
  return (
    <View style={styles.dots}>
      {peaks.map((outputRange, i) => (
        <Animated.View
          key={i}
          style={[
            styles.dot,
            { opacity: phase.interpolate({ inputRange: [0, 0.33, 0.66, 1], outputRange }) },
          ]}
        />
      ))}
    </View>
  );
};

/**
 * One AI alert: the trigger picture, when it happened, and the private
 * agent's description of the scene (streamed in while the camera is still
 * answering). Shown in the camera panel for the latest alert, live or from
 * the device's last report.
 * @param props - Card props.
 * @returns The card element.
 */
const GestureAlertCard: React.FC<GestureAlertCardProps> = ({ alert, live, kind = "gesture", getPhoto, onOpenPhoto, onDismiss }) => {
  const BadgeIcon = kind === "face" ? ScanFace : ThumbsUp;
  const { t } = useTranslation();
  const [uri, setUri] = useState<string | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);

  // The picture is fetched once per alert; a new alert id resets it.
  useEffect(() => {
    let cancelled = false;
    setUri(null);
    setPhotoFailed(false);
    getPhoto(alert.alertId, alert.photoId)
      .then((u) => { if (!cancelled) setUri(u); })
      .catch((err) => {
        if (__DEV__) console.log("[GestureAlert] picture unavailable:", err);
        if (!cancelled) setPhotoFailed(true);
      });
    return () => { cancelled = true; };
  }, [alert.alertId, alert.photoId, getPhoto]);

  const name = t(gestureNameKey(alert.gesture), { defaultValue: alert.gesture });
  const analyzing = alert.phase === "analyzing";
  const failed = alert.phase === "failed";
  const highlighted = live || analyzing;
  const meta = [
    alertTime(alert.tsMs, t("device.camera.gesture.justNow")),
    alert.score > 0 ? t("device.camera.gesture.confidence", { score: alert.score }) : null,
  ].filter(Boolean).join("  ·  ");

  const card = (
    <View style={styles.card}>
      <View style={styles.header}>
        <LinearGradient colors={AI_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.badge}>
          <BadgeIcon size={18} color="#FFFFFF" />
        </LinearGradient>
        <View style={styles.headerText}>
          <Text style={styles.title} numberOfLines={1}>
            {t("device.camera.gesture.detected", { name })}
          </Text>
          <Text style={styles.subtitle} numberOfLines={1}>{meta}</Text>
        </View>
        <Pressable
          onPress={onDismiss}
          hitSlop={10}
          style={({ pressed }) => [styles.dismiss, pressed && { opacity: 0.6 }]}
          accessibilityLabel={t("device.camera.gesture.dismiss")}
          {...testProps("button_gesture_alert_dismiss")}
        >
          <X size={16} color={c.textSecondary} />
        </Pressable>
      </View>

      <Pressable
        style={styles.picture}
        disabled={!uri || !onOpenPhoto}
        onPress={() => { if (uri && onOpenPhoto) onOpenPhoto(uri); }}
        {...testProps("button_gesture_alert_photo")}
      >
        {uri ? (
          <Image source={{ uri }} style={styles.pictureImage} resizeMode="cover" />
        ) : photoFailed ? (
          <View style={styles.picturePlaceholder}>
            <ImageOff size={22} color={c.textTertiary} />
            <Text style={styles.placeholderText}>{t("device.camera.gesture.noPhoto")}</Text>
          </View>
        ) : (
          <View style={styles.picturePlaceholder}>
            <ActivityIndicator size="small" color={c.textSecondary} />
          </View>
        )}
        <View style={styles.chip} pointerEvents="none">
          {live && <View style={styles.chipDot} />}
          <Text style={styles.chipText}>
            {t(live ? "device.camera.gesture.liveAlert" : "device.camera.gesture.lastAlert")}
          </Text>
        </View>
        {uri && onOpenPhoto && (
          <Pressable
            style={styles.expand}
            onPress={() => onOpenPhoto(uri)}
            hitSlop={8}
            accessibilityLabel={t("device.camera.gesture.viewPhoto")}
            {...testProps("button_gesture_alert_open")}
          >
            <Maximize2 size={14} color="#FFFFFF" />
          </Pressable>
        )}
      </Pressable>

      <View style={styles.summary}>
        <View style={styles.summaryHeader}>
          <Sparkles size={14} color={failed ? c.warn : c.aiText} />
          <Text style={[styles.summaryLabel, failed && { color: c.warn }]}>
            {t("device.camera.ui.alert.aiSummary")}
          </Text>
          {analyzing && <ThinkingDots />}
        </View>
        {alert.text.length > 0 ? (
          <Text style={styles.description} {...testProps("text_gesture_alert_description")}>
            {alert.text}
          </Text>
        ) : (
          <Text style={[styles.description, styles.descriptionMuted]}>
            {analyzing
              ? t("device.camera.gesture.analyzing")
              : failed
                ? t("device.camera.gesture.failed")
                : "—"}
          </Text>
        )}
      </View>
    </View>
  );

  return highlighted ? (
    <LinearGradient
      colors={AI_GRADIENT}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.frame}
      {...testProps("card_gesture_alert")}
    >
      {card}
    </LinearGradient>
  ) : (
    <View style={[styles.frame, styles.frameQuiet]} {...testProps("card_gesture_alert")}>
      {card}
    </View>
  );
};

/**
 * Placeholder in the AI section before the first alert: says what the
 * camera will do when someone appears.
 * @returns The placeholder element.
 */
export const GestureAlertPlaceholder: React.FC = () => {
  const { t } = useTranslation();
  return (
    <View style={[styles.frame, styles.frameQuiet]} {...testProps("card_gesture_alert_empty")}>
      <View style={[styles.card, styles.emptyCard]}>
        <View style={styles.emptyBadge}>
          <ScanFace size={20} color={c.aiText} />
        </View>
        <View style={styles.headerText}>
          <Text style={styles.title}>{t("device.camera.ui.alert.empty")}</Text>
          <Text style={styles.emptyHint}>{t("device.camera.ui.alert.emptyHint")}</Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  emptyCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  emptyBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.aiSoft,
  },
  emptyHint: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 18,
    color: c.textSecondary,
  },
  frame: {
    borderRadius: cameraRadius.card + 1,
    padding: 1,
  },
  frameQuiet: {
    backgroundColor: c.hairlineStrong,
  },
  card: {
    padding: 14,
    borderRadius: cameraRadius.card,
    backgroundColor: c.surface,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  badge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: c.text,
  },
  subtitle: {
    marginTop: 2,
    fontSize: 12,
    color: c.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  dismiss: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  picture: {
    marginTop: 14,
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: c.surfaceRaised,
  },
  pictureImage: {
    width: "100%",
    height: "100%",
  },
  picturePlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  placeholderText: {
    fontSize: 12,
    color: c.textTertiary,
  },
  chip: {
    position: "absolute",
    top: 10,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
    backgroundColor: c.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
  },
  chipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: c.rec,
  },
  chipText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  expand: {
    position: "absolute",
    right: 10,
    bottom: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glassBorder,
  },
  summary: {
    marginTop: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: c.aiSoft,
  },
  summaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    color: c.aiText,
    textTransform: "uppercase",
  },
  description: {
    marginTop: 8,
    fontSize: 15,
    lineHeight: 22,
    color: c.text,
  },
  descriptionMuted: {
    color: c.textSecondary,
  },
  dots: {
    flexDirection: "row",
    gap: 4,
    marginLeft: 4,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: c.aiText,
  },
});

export default GestureAlertCard;

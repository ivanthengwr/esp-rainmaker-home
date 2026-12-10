/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Animated, Easing } from "react-native";
import type { LucideIcon } from "lucide-react-native";

import { cameraTheme as c, cameraRadius } from "@shared/theme/cameraTheme";
import { formatClockMs } from "@shared/utils/camera/recFormat";
import { testProps } from "@shared/utils/testProps";

/** One round button of the dock. */
export interface CameraDockAction {
  /** Stable key. */
  key: string;
  /** Caption under the button. */
  label: string;
  /** Icon drawn in the button. */
  icon: LucideIcon;
  /** Runs the action. */
  onPress: () => void;
  /** On state (filled with the accent, e.g. talking, on a video call). */
  active?: boolean;
  /** Breathing ring while active (two-way audio). */
  pulse?: boolean;
  /** Greyed out and not pressable. */
  disabled?: boolean;
  /** Spinner instead of the icon (a request in flight). */
  busy?: boolean;
  /** Test id. */
  qaId: string;
}

/** The centre record shutter. */
export interface CameraDockRecord {
  /** The camera is writing to its SD card. */
  recording: boolean;
  /**
   * Elapsed time shown under the shutter while recording; null when the
   * camera has not reported one (recording started without the live channel).
   */
  elapsedMs: number | null;
  /** Caption while idle. */
  label: string;
  /** Caption while recording with no elapsed time known. */
  recordingLabel: string;
  /** Accessibility label while recording. */
  stopLabel: string;
  /** Starts / stops the recording. */
  onPress: () => void;
  /** Greyed out and not pressable. */
  disabled?: boolean;
  /** Test id. */
  qaId: string;
}

/** Props for the camera control dock. */
export interface CameraControlDockProps {
  /** Buttons left of the shutter. */
  start: CameraDockAction[];
  /** Buttons right of the shutter. */
  end: CameraDockAction[];
  /** Centre record shutter; omitted on cameras without SD recording. */
  record?: CameraDockRecord;
}

const BUTTON = 50;
/** Width of a regular button's slot (the shutter is wider). */
const SLOT = 60;
const SHUTTER = 72;
const SHUTTER_DOT = 56;
const SHUTTER_SQUARE = 26;

/**
 * Round dock button with its caption.
 * @param props - The action.
 * @returns The button element.
 */
const DockButton: React.FC<{ action: CameraDockAction }> = ({ action }) => {
  const { icon: Icon, label, onPress, active = false, pulse = false, disabled = false, busy = false, qaId } = action;
  const ring = useRef(new Animated.Value(0)).current;
  const breathing = active && pulse && !disabled;

  useEffect(() => {
    if (!breathing) {
      ring.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(ring, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [breathing, ring]);

  return (
    <View style={[styles.item, disabled && styles.itemDisabled]}>
      <View style={styles.buttonWrap}>
        {breathing && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.ring,
              {
                opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
                transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }],
              },
            ]}
          />
        )}
        <Pressable
          onPress={onPress}
          disabled={disabled || busy}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ selected: active, disabled, busy }}
          style={({ pressed }) => [
            styles.button,
            active && styles.buttonActive,
            pressed && { transform: [{ scale: 0.92 }] },
          ]}
          {...testProps(qaId)}
        >
          {busy ? (
            <ActivityIndicator size="small" color={c.textSecondary} />
          ) : (
            <Icon size={22} color={active ? "#FFFFFF" : c.text} />
          )}
        </Pressable>
      </View>
      <Text style={[styles.label, active && styles.labelActive]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
};

/**
 * Record shutter: a white ring with a red dot that becomes a rounded square
 * while recording, the elapsed time underneath.
 * @param props - Shutter props.
 * @returns The shutter element.
 */
const RecordShutter: React.FC<{ record: CameraDockRecord }> = ({ record }) => {
  const { recording, elapsedMs, label, recordingLabel, stopLabel, onPress, disabled = false, qaId } = record;
  const morph = useRef(new Animated.Value(recording ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(morph, {
      toValue: recording ? 1 : 0,
      friction: 7,
      tension: 80,
      useNativeDriver: false,
    }).start();
  }, [recording, morph]);

  const size = morph.interpolate({ inputRange: [0, 1], outputRange: [SHUTTER_DOT, SHUTTER_SQUARE] });
  const radius = morph.interpolate({ inputRange: [0, 1], outputRange: [SHUTTER_DOT / 2, 7] });

  return (
    <View style={[styles.item, disabled && styles.itemDisabled]}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={recording ? stopLabel : label}
        accessibilityState={{ selected: recording, disabled }}
        style={({ pressed }) => [styles.shutter, recording && styles.shutterRecording, pressed && { transform: [{ scale: 0.94 }] }]}
        {...testProps(qaId)}
      >
        <Animated.View style={[styles.shutterCore, { width: size, height: size, borderRadius: radius }]} />
      </Pressable>
      <Text style={[styles.label, recording && styles.labelRecording]} numberOfLines={1}>
        {recording ? (elapsedMs !== null ? formatClockMs(elapsedMs) : recordingLabel) : label}
      </Text>
    </View>
  );
};

/**
 * The camera screen's main controls under the live view, laid out like a
 * camera app: two-way talk and sound on the left, the record shutter in the
 * middle, photo and video call on the right.
 * @param props - Dock props.
 * @returns The dock element.
 */
const CameraControlDock: React.FC<CameraControlDockProps> = ({ start, end, record }) => (
  <View style={styles.dock} {...testProps("view_camera_dock")}>
    <View style={styles.side}>
      {start.map((a) => <DockButton key={a.key} action={a} />)}
    </View>
    {record && <RecordShutter record={record} />}
    <View style={styles.side}>
      {end.map((a) => <DockButton key={a.key} action={a} />)}
    </View>
  </View>
);

const styles = StyleSheet.create({
  dock: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginTop: 14,
    paddingTop: 16,
    paddingBottom: 12,
    paddingHorizontal: 4,
    borderRadius: cameraRadius.card,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairline,
  },
  side: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "space-evenly",
    alignItems: "flex-start",
  },
  item: {
    alignItems: "center",
    minWidth: SLOT,
  },
  itemDisabled: {
    opacity: 0.35,
  },
  buttonWrap: {
    // As tall as the shutter so every caption sits on one line.
    width: SLOT,
    height: SHUTTER,
    alignItems: "center",
    justifyContent: "center",
  },
  ring: {
    position: "absolute",
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    borderWidth: 2,
    borderColor: c.accentLine,
  },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineStrong,
  },
  buttonActive: {
    backgroundColor: c.accent,
    borderColor: c.accent,
  },
  shutter: {
    width: SHUTTER,
    height: SHUTTER,
    borderRadius: SHUTTER / 2,
    borderWidth: 3,
    borderColor: c.hairlineStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  shutterRecording: {
    borderColor: c.rec,
  },
  shutterCore: {
    backgroundColor: c.rec,
  },
  label: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: "600",
    color: c.textSecondary,
  },
  labelActive: {
    color: c.accentText,
  },
  labelRecording: {
    color: c.rec,
    fontVariant: ["tabular-nums"],
  },
});

export default CameraControlDock;

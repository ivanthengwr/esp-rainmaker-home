/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";

/** One detection box in full-frame normalised coordinates (0..1). */
export interface DetectionBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Confidence 0..1. */
  s: number;
  /** Label (`face`, a gesture class). */
  l: string;
}

/** Props for the detection overlay. */
export interface DetectionOverlayProps {
  /** Boxes to draw; an empty list clears the overlay. */
  boxes: DetectionBox[];
  /** Camera frame size the boxes are normalised to (aspect only matters). */
  frame: { width: number; height: number };
  /** Label text per class (translated); falls back to the raw label. */
  labelFor?: (label: string) => string;
}

const MAX_BOXES = 4;
const GREEN = "#2ECC71";
const CORNER = 14;
const TAG_H = 20;

/**
 * Draws the camera's live detection boxes over the video. The RTCView uses
 * `objectFit="contain"`, so the picture is letterboxed inside the container;
 * the overlay works out that rectangle from its own layout and the frame
 * aspect, then maps the normalised boxes into it. Boxes glide to their new
 * place between the camera's updates (a few per second) instead of jumping.
 *
 * The label tag ("Person 93%") is a sibling of its box, not a child: an
 * absolutely positioned child is limited to its parent's width, which
 * truncated the tag to the label alone on a narrow face box. It sits above
 * the box when there is room and inside its top-left corner when the box
 * touches the top of the picture, so it is never clipped.
 * @param props - Overlay props.
 * @returns The overlay element (absolute, non-interactive).
 */
const DetectionOverlay: React.FC<DetectionOverlayProps> = ({ boxes, frame, labelFor }) => {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const slots = useRef(
    Array.from({ length: MAX_BOXES }, () => ({
      x: new Animated.Value(0),
      y: new Animated.Value(0),
      w: new Animated.Value(0),
      h: new Animated.Value(0),
      opacity: new Animated.Value(0),
    }))
  ).current;

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ w: width, h: height });
  };

  // Letterboxed picture rectangle inside the container.
  const frameAspect = frame.width > 0 && frame.height > 0 ? frame.width / frame.height : 16 / 9;
  let picW = size.w;
  let picH = size.w / frameAspect;
  if (picH > size.h) {
    picH = size.h;
    picW = size.h * frameAspect;
  }
  const offX = (size.w - picW) / 2;
  const offY = (size.h - picH) / 2;

  useEffect(() => {
    if (size.w === 0 || size.h === 0) return;
    slots.forEach((slot, i) => {
      const box = boxes[i];
      if (!box) {
        Animated.timing(slot.opacity, { toValue: 0, duration: 180, useNativeDriver: false }).start();
        return;
      }
      const target = {
        x: offX + box.x * picW,
        y: offY + box.y * picH,
        w: Math.max(8, box.w * picW),
        h: Math.max(8, box.h * picH),
      };
      const jump = (slot.opacity as unknown as { _value?: number })._value === 0;
      if (jump) {
        slot.x.setValue(target.x);
        slot.y.setValue(target.y);
        slot.w.setValue(target.w);
        slot.h.setValue(target.h);
      }
      Animated.parallel([
        Animated.timing(slot.x, { toValue: target.x, duration: 220, useNativeDriver: false }),
        Animated.timing(slot.y, { toValue: target.y, duration: 220, useNativeDriver: false }),
        Animated.timing(slot.w, { toValue: target.w, duration: 220, useNativeDriver: false }),
        Animated.timing(slot.h, { toValue: target.h, duration: 220, useNativeDriver: false }),
        Animated.timing(slot.opacity, { toValue: 1, duration: 120, useNativeDriver: false }),
      ]).start();
    });
  }, [boxes, size.w, size.h, offX, offY, picW, picH, slots]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout}>
      {slots.map((slot, i) => {
        const box = boxes[i];
        const label = box ? (labelFor ? labelFor(box.l) : box.l) : "";
        const pct = box && box.s > 0 ? ` ${Math.round(box.s * 100)}%` : "";
        const inside = box ? offY + box.y * picH < TAG_H + 4 : false;
        const tagTop = inside ? Animated.add(slot.y, 3) : Animated.subtract(slot.y, TAG_H);
        return (
          <React.Fragment key={i}>
            <Animated.View
              style={[
                styles.box,
                { left: slot.x, top: slot.y, width: slot.w, height: slot.h, opacity: slot.opacity },
              ]}
            >
              <View style={[styles.corner, styles.cornerTL]} />
              <View style={[styles.corner, styles.cornerTR]} />
              <View style={[styles.corner, styles.cornerBL]} />
              <View style={[styles.corner, styles.cornerBR]} />
            </Animated.View>
            {label.length > 0 && (
              <Animated.View style={[styles.tag, { left: slot.x, top: tagTop, opacity: slot.opacity }]}>
                <Text style={styles.tagText} numberOfLines={1}>
                  {label}
                  {pct}
                </Text>
              </Animated.View>
            )}
          </React.Fragment>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  box: {
    position: "absolute",
    borderWidth: 1.5,
    borderColor: "rgba(46, 204, 113, 0.55)",
    borderRadius: 6,
  },
  corner: {
    position: "absolute",
    width: CORNER,
    height: CORNER,
    borderColor: GREEN,
  },
  cornerTL: { top: -1.5, left: -1.5, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 6 },
  cornerTR: { top: -1.5, right: -1.5, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 6 },
  cornerBL: { bottom: -1.5, left: -1.5, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 6 },
  cornerBR: { bottom: -1.5, right: -1.5, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 6 },
  tag: {
    position: "absolute",
    height: TAG_H,
    paddingHorizontal: 6,
    justifyContent: "center",
    borderRadius: 4,
    backgroundColor: GREEN,
  },
  tagText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#0B1F14",
  },
});

export default DetectionOverlay;

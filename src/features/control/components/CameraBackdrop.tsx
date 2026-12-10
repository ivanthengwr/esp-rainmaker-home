/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from "react";
import { View, StyleSheet, type LayoutChangeEvent } from "react-native";
import Svg, { Path } from "react-native-svg";

import { cameraTheme } from "@shared/theme/cameraTheme";

interface Pt {
  x: number;
  y: number;
}

/** Point on a quadratic Bézier. */
const bez = (a: Pt, c: Pt, b: Pt, t: number): Pt => ({
  x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
  y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
});

/** Unit tangent of a quadratic Bézier. */
const tangent = (a: Pt, c: Pt, b: Pt, t: number): Pt => {
  const x = 2 * (1 - t) * (c.x - a.x) + 2 * t * (b.x - c.x);
  const y = 2 * (1 - t) * (c.y - a.y) + 2 * t * (b.y - c.y);
  const len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
};

const rotate = (v: Pt, deg: number): Pt => {
  const r = (deg * Math.PI) / 180;
  return { x: v.x * Math.cos(r) - v.y * Math.sin(r), y: v.x * Math.sin(r) + v.y * Math.cos(r) };
};

/** Small deterministic generator so the branches look the same on every visit. */
const seeded = (seed: number) => {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

const f = (n: number) => n.toFixed(1);

/**
 * One pine sprig: a gently curved twig with needles fanning forward along it
 * and a tuft at the tip; the main twig grows two smaller side twigs.
 * @returns SVG path data for the twigs and the needles.
 */
function sprig(a: Pt, c: Pt, b: Pt, needle: number, rand: () => number, depth = 0): { stems: string; needles: string } {
  let stems = `M${f(a.x)} ${f(a.y)}Q${f(c.x)} ${f(c.y)} ${f(b.x)} ${f(b.y)}`;
  let needles = "";
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(6, Math.round(length / (needle * 0.3)));

  for (let i = 2; i <= steps; i++) {
    const t = i / steps;
    const p = bez(a, c, b, t);
    const d = tangent(a, c, b, t);
    const reach = needle * (0.5 + 0.5 * Math.sin(Math.PI * t));
    for (const side of [-1, 1]) {
      for (const angle of [30, 52]) {
        const dir = rotate(d, side * (angle + (rand() - 0.5) * 12));
        const l = reach * (0.82 + rand() * 0.3);
        needles += `M${f(p.x)} ${f(p.y)}L${f(p.x + dir.x * l)} ${f(p.y + dir.y * l)}`;
      }
    }
  }
  // Tuft at the tip.
  const tipDir = tangent(a, c, b, 1);
  for (const angle of [-22, -9, 4, 17]) {
    const dir = rotate(tipDir, angle);
    const l = needle * 0.7;
    needles += `M${f(b.x)} ${f(b.y)}L${f(b.x + dir.x * l)} ${f(b.y + dir.y * l)}`;
  }

  if (depth === 0) {
    for (const [t, side] of [[0.32, 1], [0.58, -1]] as const) {
      const start = bez(a, c, b, t);
      const d = tangent(a, c, b, t);
      const dir = rotate(d, side * 38);
      const len = length * 0.36;
      const bend = rotate(dir, -side * 90);
      const end = { x: start.x + dir.x * len, y: start.y + dir.y * len };
      const ctrl = { x: start.x + dir.x * len * 0.5 + bend.x * len * 0.08, y: start.y + dir.y * len * 0.5 + bend.y * len * 0.08 };
      const twig = sprig(start, ctrl, end, needle * 0.72, rand, depth + 1);
      stems += twig.stems;
      needles += twig.needles;
    }
  }
  return { stems, needles };
}

/**
 * Pine sprigs placed around the edges of a `w` x `h` area.
 * @returns Combined path data.
 */
function buildPines(w: number, h: number): { stems: string; needles: string } {
  const rand = seeded(20261111);
  const branches: [Pt, Pt, Pt, number][] = [
    [{ x: w + 30, y: h * 0.03 }, { x: w * 0.8, y: h * 0.16 }, { x: w * 0.42, y: h * 0.2 }, 34],
    [{ x: -30, y: h * 0.44 }, { x: w * 0.2, y: h * 0.37 }, { x: w * 0.52, y: h * 0.41 }, 30],
    [{ x: w + 30, y: h * 0.86 }, { x: w * 0.76, y: h * 0.73 }, { x: w * 0.38, y: h * 0.77 }, 38],
    [{ x: -24, y: h * 1.02 }, { x: w * 0.12, y: h * 0.92 }, { x: w * 0.3, y: h * 0.87 }, 26],
  ];
  let stems = "";
  let needles = "";
  for (const [a, c, b, needle] of branches) {
    const s = sprig(a, c, b, needle, rand);
    stems += s.stems;
    needles += s.needles;
  }
  return { stems, needles };
}

/**
 * Background of the camera screen: a few pine branches drawn as faint,
 * single-colour line art in the brand blue. Fixed behind the scrolling
 * content and only seen in the gaps between cards, as a quiet texture.
 * @returns The backdrop (absolute, non-interactive).
 */
const CameraBackdrop: React.FC = () => {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const paths = useMemo(() => (size.w > 0 && size.h > 0 ? buildPines(size.w, size.h) : null), [size.w, size.h]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (Math.round(width) !== size.w || Math.round(height) !== size.h) {
      setSize({ w: Math.round(width), h: Math.round(height) });
    }
  };

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout}>
      {paths && (
        <Svg width={size.w} height={size.h}>
          <Path
            d={paths.stems}
            stroke={cameraTheme.accent}
            strokeOpacity={0.13}
            strokeWidth={1.6}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d={paths.needles}
            stroke={cameraTheme.accent}
            strokeOpacity={0.09}
            strokeWidth={1.1}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      )}
    </View>
  );
};

export default CameraBackdrop;

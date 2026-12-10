/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from "react";
import { Animated, Easing } from "react-native";

/** Props for the status dot. */
interface PulseDotProps {
  /** Dot colour. */
  color: string;
  /** Breathes while true (live, connecting, recording); steady otherwise. */
  pulse?: boolean;
  /** Diameter. */
  size?: number;
}

/**
 * Small status dot that breathes while something is in progress: the LIVE
 * and REC lights of the camera HUD.
 * @param props - Dot props.
 * @returns The dot element.
 */
const PulseDot: React.FC<PulseDotProps> = ({ color, pulse = false, size = 7 }) => {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!pulse) {
      opacity.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.25,
          duration: 750,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 750,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, opacity]);

  return (
    <Animated.View
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity }}
    />
  );
};

export default PulseDot;

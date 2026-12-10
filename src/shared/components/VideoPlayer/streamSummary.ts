/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { VideoStats } from "@src/types/global";

/**
 * Short, human-readable parts of the live stream's quality for the HUD pill,
 * e.g. `["H.264", "720p", "25 fps", "1.0 Mbps"]`. Each part is dropped while
 * its value is still unknown (0 or unparsable), so the pill only ever shows
 * measured numbers.
 * @param stats - Latest stats from the peer connection, or null.
 * @returns The parts in display order (empty when nothing is known yet).
 */
export function summarizeStream(stats: VideoStats | null | undefined): string[] {
  if (!stats) return [];
  const parts: string[] = [];

  const codec = /h\.?264/i.test(stats.codec)
    ? "H.264"
    : /h\.?265|hevc/i.test(stats.codec)
      ? "H.265"
      : /vp8|vp9|av1/i.exec(stats.codec)?.[0]?.toUpperCase();
  if (codec) parts.push(codec);

  const res = /(\d+)\s*x\s*(\d+)/.exec(stats.resolution);
  const height = res ? Number(res[2]) : 0;
  if (height > 0) parts.push(`${height}p`);

  const fps = Number.parseFloat(stats.currentFps);
  if (Number.isFinite(fps) && fps > 0) parts.push(`${Math.round(fps)} fps`);

  const kbps = Number.parseFloat(stats.bitrate);
  if (Number.isFinite(kbps) && kbps > 0) {
    parts.push(kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${Math.round(kbps)} kbps`);
  }
  return parts;
}

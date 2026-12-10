/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Restricts the H.264 payload types in an SDP offer's video section to
 * Baseline / Constrained Baseline (profile-level-id 42xxxx).
 *
 * The camera answers with the first H.264 payload type it finds in the offer.
 * Android's libwebrtc lists High profile first, and the ESP32-P4's software
 * decoder (tinyH264) only decodes Baseline, so the phone-camera feed would be
 * encoded in a profile the device rejects. react-native-webrtc's codec
 * capabilities carry only the MIME type, not the profile, so the offer is
 * edited here instead of via setCodecPreferences.
 * @param sdp - The offer SDP.
 * @returns The SDP with non-Baseline H.264 payload types (and their RTX
 *          companions) removed from the video m-section. Returned unchanged
 *          when no Baseline H.264 payload type is present.
 */
export function preferBaselineH264(sdp: string): string {
  const lines = sdp.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith("m=video"));
  if (start < 0) return sdp;
  let end = lines.findIndex((l, i) => i > start && l.startsWith("m="));
  if (end < 0) end = lines.length;

  const h264: Record<string, string | undefined> = {}; // pt -> profile-level-id
  const rtxApt: Record<string, string> = {}; // rtx pt -> apt
  for (let i = start + 1; i < end; i++) {
    const rtpmap = /^a=rtpmap:(\d+) (\S+)\/\d+/.exec(lines[i]);
    if (rtpmap) {
      if (rtpmap[2].toUpperCase() === "H264") h264[rtpmap[1]] = undefined;
      continue;
    }
    const fmtp = /^a=fmtp:(\d+) (.*)$/.exec(lines[i]);
    if (fmtp) {
      const plid = /profile-level-id=([0-9a-fA-F]{6})/.exec(fmtp[2]);
      if (plid && fmtp[1] in h264) h264[fmtp[1]] = plid[1].toLowerCase();
      const apt = /apt=(\d+)/.exec(fmtp[2]);
      if (apt) rtxApt[fmtp[1]] = apt[1];
    }
  }

  const keep = Object.keys(h264).filter((pt) => (h264[pt] ?? "").startsWith("42"));
  if (keep.length === 0) return sdp;
  const remove = new Set(Object.keys(h264).filter((pt) => !keep.includes(pt)));
  for (const [rtxPt, apt] of Object.entries(rtxApt)) {
    if (remove.has(apt)) remove.add(rtxPt);
  }
  if (remove.size === 0) return sdp;

  const mParts = lines[start].split(" ");
  lines[start] = [...mParts.slice(0, 3), ...mParts.slice(3).filter((pt) => !remove.has(pt))].join(" ");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > start && i < end) {
      const m = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)\b/.exec(lines[i]);
      if (m && remove.has(m[1])) continue;
    }
    out.push(lines[i]);
  }
  return out.join("\r\n");
}

/**
 * Keeps only the payload types a RainMaker camera can negotiate: Opus on the
 * audio m-line, Baseline H.264 (plus its RTX) on the video m-line. libwebrtc's
 * default offer lists every codec it has (VP8/VP9/AV1/H.265, red/ulpfec,
 * G.722/PCM/CN/telephone-event); on the LAN the offer crosses the camera's
 * secure local-control endpoint in 2 KB fragments at ~170 ms each, so a 4 KB
 * offer costs a round trip that a 1.6 KB one does not. Apply after
 * preferBaselineH264().
 * @param sdp - Offer SDP.
 * @returns The trimmed SDP, or the input when a section would end up empty.
 */
export function trimOfferToCameraCodecs(sdp: string): string {
  const lines = sdp.split(/\r?\n/);
  const sections: { start: number; end: number; kind: string }[] = [];
  lines.forEach((l, i) => {
    const m = /^m=(\w+) /.exec(l);
    if (m) {
      if (sections.length) sections[sections.length - 1].end = i;
      sections.push({ start: i, end: lines.length, kind: m[1] });
    }
  });
  const drop = new Set<number>();
  for (const sec of sections) {
    if (sec.kind !== "audio" && sec.kind !== "video") continue;
    const codecOf: Record<string, string> = {};
    const aptOf: Record<string, string> = {};
    for (let i = sec.start + 1; i < sec.end; i++) {
      const rtpmap = /^a=rtpmap:(\d+) ([^/]+)\//.exec(lines[i]);
      if (rtpmap) codecOf[rtpmap[1]] = rtpmap[2].toUpperCase();
      const apt = /^a=fmtp:(\d+) .*apt=(\d+)/.exec(lines[i]);
      if (apt) aptOf[apt[1]] = apt[2];
    }
    const keep = new Set<string>();
    for (const [pt, codec] of Object.entries(codecOf)) {
      if (sec.kind === "audio" ? codec === "OPUS" : codec === "H264") keep.add(pt);
    }
    for (const [rtxPt, apt] of Object.entries(aptOf)) {
      if (keep.has(apt)) keep.add(rtxPt);
    }
    if (keep.size === 0) continue;
    const mParts = lines[sec.start].split(" ");
    const pts = mParts.slice(3).filter((pt) => keep.has(pt));
    if (pts.length === 0) continue;
    lines[sec.start] = [...mParts.slice(0, 3), ...pts].join(" ");
    for (let i = sec.start + 1; i < sec.end; i++) {
      const m = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)[ \r]/.exec(lines[i] + " ");
      if (m && !keep.has(m[1])) drop.add(i);
    }
  }
  if (drop.size === 0) return sdp;
  return lines.filter((_, i) => !drop.has(i)).join("\r\n");
}

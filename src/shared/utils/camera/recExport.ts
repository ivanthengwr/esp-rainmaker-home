/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Directory, File } from "expo-file-system";
import { Muxer, StreamTarget } from "mp4-muxer";
import {
  REC_AUDIO_CHANNELS,
  REC_AUDIO_SAMPLE_RATE,
  REC_ERROR_CODE,
} from "@shared/utils/constants";
import { RecError, type RecListItem } from "./recControl";
import { recordingCacheDir } from "./recPosterCache";
import type { RecFileSource } from "./recSource";

/**
 * Exports a recording from the camera's SD card to an MP4 on the phone.
 *
 * The card holds Annex-B H.264 and raw Opus in 60 s segments, each with a
 * 24-byte-per-frame index (see the firmware's rec_format.h). Everything is
 * streamed: segment bytes arrive in ordered chunks from a {@link RecFileSource}
 * (data channel or the LAN file server), are
 * cut into frames as soon as a frame is complete, converted to length-prefixed
 * NAL units and handed to the muxer, which writes straight to a file handle.
 * Peak JS memory is therefore one frame plus one chunk, whatever the
 * recording length. (Static imports on purpose: Metro's lazy bundles are
 * fetched from the dev server on first use and failed whenever the adb
 * tunnel dropped; the muxer is ~90 KB, not worth that fragility.)
 */

/** Progress callback: bytes transferred so far and the expected total. */
export type RecExportProgress = (doneBytes: number, totalBytes: number) => void;

/** Lets the caller abort a running export. */
export interface RecExportControl {
  /** Set to true to stop after the current chunk; the partial file is removed. */
  cancelled: boolean;
}

/** One index entry (matches `rec_index_entry_t`). */
interface IndexEntry {
  offset: number;
  size: number;
  keyframe: boolean;
  ptsUs: number;
}

const INDEX_ENTRY_BYTES = 24;
const FLAG_KEYFRAME = 1;
const NAL_SPS = 7;
const NAL_PPS = 8;
const NAL_AUD = 9;
/** Opus frames are 20 ms; used when the index has a single frame. */
const OPUS_FRAME_US = 20000;
/** Video frame duration when the index has a single frame (15 fps recorder). */
const VIDEO_FRAME_US = 66667;

/**
 * Parses a whole `.idx` file.
 * @param bytes - Raw index bytes (little-endian entries).
 * @returns Entries in file order.
 */
function parseIndex(bytes: Uint8Array): IndexEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = Math.floor(bytes.byteLength / INDEX_ENTRY_BYTES);
  const entries: IndexEntry[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const base = i * INDEX_ENTRY_BYTES;
    entries[i] = {
      offset: view.getUint32(base, true),
      size: view.getUint32(base + 4, true),
      keyframe: (view.getUint32(base + 8, true) & FLAG_KEYFRAME) !== 0,
      // 64-bit pts as two words: avoids BigInt/DataView-BigInt on Hermes.
      ptsUs: view.getUint32(base + 16, true) + view.getUint32(base + 20, true) * 0x100000000,
    };
  }
  return entries;
}

/**
 * Splits an Annex-B access unit into NAL unit payloads (start codes removed).
 * @param au - Access unit bytes.
 * @returns Views into `au`, one per NAL unit.
 */
function splitNalUnits(au: Uint8Array): Uint8Array[] {
  const nals: Uint8Array[] = [];
  const n = au.length;
  let i = 0;
  let start = -1;
  while (i + 2 < n) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1) {
      if (start >= 0) {
        // Trailing zero of a 4-byte start code belongs to the next code.
        let end = i;
        while (end > start && au[end - 1] === 0) end--;
        nals.push(au.subarray(start, end));
      }
      i += 3;
      start = i;
    } else {
      i++;
    }
  }
  if (start >= 0 && start < n) nals.push(au.subarray(start));
  return nals;
}

/**
 * Builds an AVCDecoderConfigurationRecord (`avcC`) from parameter sets.
 * @param sps - SPS NAL unit (payload without start code).
 * @param pps - PPS NAL unit.
 * @returns The record bytes.
 */
function buildAvcC(sps: Uint8Array, pps: Uint8Array): Uint8Array {
  const out = new Uint8Array(11 + sps.length + pps.length);
  out[0] = 1; // configurationVersion
  out[1] = sps[1]; // AVCProfileIndication
  out[2] = sps[2]; // profile_compatibility
  out[3] = sps[3]; // AVCLevelIndication
  out[4] = 0xff; // lengthSizeMinusOne = 3 (4-byte NAL lengths)
  out[5] = 0xe1; // numOfSequenceParameterSets = 1
  out[6] = sps.length >> 8;
  out[7] = sps.length & 0xff;
  out.set(sps, 8);
  let p = 8 + sps.length;
  out[p++] = 1; // numOfPictureParameterSets
  out[p++] = pps.length >> 8;
  out[p++] = pps.length & 0xff;
  out.set(pps, p);
  return out;
}

/**
 * Converts an access unit to AVCC framing (4-byte lengths), dropping parameter
 * sets and access-unit delimiters, which live in `avcC` / are not needed.
 * @param nals - NAL units of the access unit.
 * @returns The sample bytes.
 */
function toAvccSample(nals: Uint8Array[]): Uint8Array {
  let total = 0;
  const kept: Uint8Array[] = [];
  for (const nal of nals) {
    const type = nal[0] & 0x1f;
    if (type === NAL_SPS || type === NAL_PPS || type === NAL_AUD) continue;
    kept.push(nal);
    total += 4 + nal.length;
  }
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let p = 0;
  for (const nal of kept) {
    view.setUint32(p, nal.length);
    out.set(nal, p + 4);
    p += 4 + nal.length;
  }
  return out;
}

/**
 * Reassembles fixed-position frames from a byte stream. `push` is called with
 * each arriving chunk; `onFrame` fires once per completed frame, in order, and
 * only the bytes of the pending frame are retained.
 */
class FrameAssembler {
  private pos = 0;
  private next = 0;
  private partial: Uint8Array | null = null;
  private filled = 0;

  /**
   * @param entries - Index entries of the stream, in file order.
   * @param onFrame - Receives each complete frame with its index entry.
   */
  constructor(
    private readonly entries: IndexEntry[],
    private readonly onFrame: (entry: IndexEntry, bytes: Uint8Array) => void
  ) {}

  /**
   * Consumes one chunk.
   * @param offset - File offset of the chunk.
   * @param bytes - Chunk bytes.
   */
  push(offset: number, bytes: Uint8Array): void {
    if (offset !== this.pos) {
      throw new RecError(REC_ERROR_CODE.BAD_RESPONSE, "Fetch chunk out of order");
    }
    let cursor = 0;
    while (cursor < bytes.length && this.next < this.entries.length) {
      const entry = this.entries[this.next];
      const frameStart = entry.offset;
      const absolute = this.pos + cursor;
      if (absolute < frameStart) {
        // Gap (should not happen with the recorder's layout); skip it.
        cursor += Math.min(frameStart - absolute, bytes.length - cursor);
        continue;
      }
      const need = entry.size - this.filled;
      const take = Math.min(need, bytes.length - cursor);
      if (take === entry.size) {
        // Whole frame inside this chunk: no copy.
        this.onFrame(entry, bytes.subarray(cursor, cursor + take));
      } else {
        if (!this.partial) this.partial = new Uint8Array(entry.size);
        this.partial.set(bytes.subarray(cursor, cursor + take), this.filled);
        this.filled += take;
        if (this.filled === entry.size) {
          this.onFrame(entry, this.partial);
          this.partial = null;
          this.filled = 0;
        }
      }
      cursor += take;
      if (this.filled === 0 && !this.partial) this.next++;
    }
    this.pos += bytes.length;
  }
}

/**
 * ASCII bytes to string (the manifest is plain JSON); avoids relying on
 * TextDecoder being present in the JS runtime.
 * @param bytes - Input bytes.
 * @returns Decoded string.
 */
function asciiToString(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4096) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 4096)));
  }
  return out;
}

/**
 * Downloads a small file (index, manifest) into memory.
 * @param source - File source.
 * @param recId - Recording id.
 * @param file - File name.
 * @returns The file bytes.
 */
async function fetchSmall(source: RecFileSource, recId: string, file: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  await source(recId, file, (_offset, _size, bytes) => {
    parts.push(bytes.slice());
    total += bytes.length;
  });
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/**
 * Exports one recording as an MP4.
 * @param source - Where the recording's files come from (see recSource).
 * @param item - The recording to export.
 * @param fileName - Output file name (see `buildRecordingFileName`).
 * @param onProgress - Byte progress for the UI.
 * @param control - Cancellation flag.
 * @param outDir - Destination; the app cache (one export kept) when omitted.
 * @returns `file://` URI of the MP4.
 * @throws {RecError} `cancelled`, or a fetch/device error.
 */
export async function exportRecordingToMp4(
  source: RecFileSource,
  item: RecListItem,
  fileName: string,
  onProgress: RecExportProgress,
  control: RecExportControl,
  outDir?: Directory
): Promise<string> {
  const manifest = JSON.parse(
    asciiToString(await fetchSmall(source, item.rec_id, "manifest.json"))
  ) as { segments: number; w: number; h: number; fps: number; has_audio: boolean };
  const segments = Math.max(1, manifest.segments | 0);
  const hasAudio = manifest.has_audio !== false;
  const totalBytes = Math.max(1, item.bytes);

  const dir = outDir ?? recordingCacheDir();
  if (!outDir) {
    // Only one export lives in the cache at a time: share targets copy the
    // file on receipt, so earlier exports are just dead weight on disk.
    for (const entry of dir.list()) {
      if (entry instanceof File && entry.extension === ".mp4") {
        try {
          entry.delete();
        } catch {
          // Cache is disposable; ignore.
        }
      }
    }
  }
  const file = new File(dir, fileName);
  if (file.exists) file.delete();
  file.create();
  const handle = file.open();
  let doneBytes = 0;

  const muxer = new Muxer({
    target: new StreamTarget({
      onData: (data, position) => {
        handle.offset = position;
        handle.writeBytes(data);
      },
    }),
    video: {
      codec: "avc",
      width: manifest.w || item.w || 1280,
      height: manifest.h || item.h || 720,
    },
    audio: hasAudio
      ? { codec: "opus", numberOfChannels: REC_AUDIO_CHANNELS, sampleRate: REC_AUDIO_SAMPLE_RATE }
      : undefined,
    fastStart: false,
    // Both tracks share the recorder clock; shift them by the earliest pts.
    firstTimestampBehavior: "cross-track-offset",
  });

  let decoderConfig: { codec: string; description: Uint8Array } | null = null;
  let configSent = false;
  const checkCancelled = () => {
    if (control.cancelled) throw new RecError(REC_ERROR_CODE.CANCELLED, "Export cancelled");
  };

  try {
    for (let seg = 0; seg < segments; seg++) {
      const name = seg.toString().padStart(3, "0");
      const videoIndex = parseIndex(await fetchSmall(source, item.rec_id, `v_${name}.idx`));
      checkCancelled();
      if (videoIndex.length > 0) {
        const durationOf = (i: number) =>
          i + 1 < videoIndex.length ? videoIndex[i + 1].ptsUs - videoIndex[i].ptsUs : VIDEO_FRAME_US;
        let frameNo = 0;
        const assembler = new FrameAssembler(videoIndex, (entry, bytes) => {
          const nals = splitNalUnits(bytes);
          if (!decoderConfig) {
            const sps = nals.find((n) => (n[0] & 0x1f) === NAL_SPS);
            const pps = nals.find((n) => (n[0] & 0x1f) === NAL_PPS);
            if (!sps || !pps) {
              frameNo++;
              return; // cannot start before the first parameter sets
            }
            const hex = (b: number) => b.toString(16).padStart(2, "0");
            decoderConfig = {
              codec: `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`,
              description: buildAvcC(sps, pps),
            };
          }
          const sample = toAvccSample(nals);
          if (sample.length > 0) {
            muxer.addVideoChunkRaw(
              sample,
              entry.keyframe ? "key" : "delta",
              entry.ptsUs,
              Math.max(1, durationOf(frameNo)),
              configSent ? undefined : { decoderConfig }
            );
            configSent = true;
          }
          frameNo++;
        });
        await source(item.rec_id, `v_${name}.h264`, (offset, _total, bytes) => {
          checkCancelled();
          assembler.push(offset, bytes);
          doneBytes += bytes.length;
          onProgress(doneBytes, totalBytes);
        });
      }

      if (!hasAudio) continue;
      const audioIndex = parseIndex(await fetchSmall(source, item.rec_id, `a_${name}.idx`));
      checkCancelled();
      if (audioIndex.length === 0) continue;
      let audioNo = 0;
      const audioAssembler = new FrameAssembler(audioIndex, (entry, bytes) => {
        const duration =
          audioNo + 1 < audioIndex.length ? audioIndex[audioNo + 1].ptsUs - entry.ptsUs : OPUS_FRAME_US;
        muxer.addAudioChunkRaw(bytes, "key", entry.ptsUs, Math.max(1, duration));
        audioNo++;
      });
      await source(item.rec_id, `a_${name}.opus`, (offset, _total, bytes) => {
        checkCancelled();
        audioAssembler.push(offset, bytes);
        doneBytes += bytes.length;
        onProgress(doneBytes, totalBytes);
      });
    }
    if (!decoderConfig) {
      throw new RecError(REC_ERROR_CODE.BAD_RESPONSE, "No decodable video in recording");
    }
    muxer.finalize();
    handle.close();
    return file.uri;
  } catch (err) {
    try {
      handle.close();
    } catch {
      // already closed
    }
    if (file.exists) file.delete();
    throw err;
  }
}

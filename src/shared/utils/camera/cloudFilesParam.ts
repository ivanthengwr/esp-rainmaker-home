/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** Where a camera says its cloud copies live (its `CloudFiles` param). */
export interface CameraCloudFiles {
  bucket: string;
  region: string;
  /** Key prefix above the node folder, e.g. `node-data`. */
  prefix: string;
}

const CLOUD_FILES_BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const CLOUD_FILES_REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d$/;
const CLOUD_FILES_PREFIX_RE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;

/**
 * Parses a camera's `CloudFiles` param (`bucket=<name>;region=<region>;prefix=<prefix>`).
 * The value comes from a device, and the three parts go into a host name and
 * object keys, so each must look like what it claims to be or the whole value
 * is refused.
 * @param value - The param value as reported.
 * @returns The location, or null when the value is empty or malformed.
 */
export function parseCameraCloudFiles(value: unknown): CameraCloudFiles | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return null;
  const fields: Record<string, string> = {};
  for (const part of value.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) return null;
    fields[part.slice(0, eq)] = part.slice(eq + 1);
  }
  const { bucket, region, prefix } = fields;
  if (!bucket || !region || !prefix) return null;
  if (!CLOUD_FILES_BUCKET_RE.test(bucket) || bucket.includes("..")) return null;
  if (!CLOUD_FILES_REGION_RE.test(region)) return null;
  if (prefix.length > 64 || !CLOUD_FILES_PREFIX_RE.test(prefix)) return null;
  return { bucket, region, prefix };
}

/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { createUploadTask, FileSystemUploadType } from "expo-file-system/legacy";
import type { ESPCDFUser, ESPCDFAssumeRoleResponse } from "@store";
import {
  formatSigV4Timestamps,
  sha256Hex,
  signAwsRequest,
  type AwsSigV4Credentials,
} from "@shared/utils/awsSigV4";
import CryptoJS from "crypto-js";
import {
  NODE_S3_CREDS_TTL_MS,
  NODE_S3_LIST_MAX_KEYS,
  NODE_S3_PRESIGNED_URL_TTL_S,
  NODE_S3_PHOTOS_DIR,
  NODE_S3_REC_DIR,
} from "@shared/utils/constants";
import { startMsFromRecId } from "./recFormat";

/**
 * The camera's cloud copies live in the deployment's S3 files bucket under
 * `<prefix>/<nodeId>/`; Neo has no metadata API for
 * them, so the bucket listing is the index. The phone reads the bucket with
 * node-scoped credentials from `assumed-roles {"services":["s3"]}`. Requests
 * are signed here with the app's own SigV4 helper (no AWS SDK in the bundle);
 * objects the UI loads directly (thumbnails, `<Image>`) get presigned URLs.
 */

/** Where the bucket is: bucket name, region and the per-node prefix. */
export interface NodeS3Location {
  bucket: string;
  region: string;
  /** e.g. `nodes/<nodeId>` (no leading or trailing slash). */
  prefix: string;
}

/** One object from a listing. */
export interface NodeS3Object {
  key: string;
  size: number;
  /** Last-modified time (epoch ms). */
  modifiedMs: number;
}

/** A photo in the bucket. */
export interface CloudPhoto {
  photoId: string;
  key: string;
  thumbKey: string | null;
  bytes: number;
  /** Capture time from the id (epoch ms), 0 when unknown. */
  tsMs: number;
  modifiedMs: number;
}

/** A recording in the bucket (its files share one key prefix). */
export interface CloudRecording {
  recId: string;
  /** `<prefix>/rec/<recId>` */
  keyPrefix: string;
  /**
   * `<prefix>/rec/<recId>.mp4` when the phone uploaded its remuxed copy:
   * playable straight from a presigned URL. Null for the camera's raw
   * layout, which is downloaded and remuxed first.
   */
  mp4Key: string | null;
  posterKey: string | null;
  /** All object keys of the recording, for delete. */
  keys: string[];
  /** Sum of all its objects. */
  bytes: number;
  /** Start time from the id (epoch ms), 0 when unknown. */
  startMs: number;
  modifiedMs: number;
}

/** nodeId -> cached S3 credentials. */
const credsCache = new Map<string, { creds: AwsSigV4Credentials; at: number }>();

/**
 * Node-scoped S3 credentials, cached under their validity.
 * @param espCDFUser - Signed-in CDF user.
 * @param nodeId - Camera node.
 * @returns Credentials for signing.
 */
export async function nodeS3Credentials(
  espCDFUser: ESPCDFUser,
  nodeId: string
): Promise<AwsSigV4Credentials> {
  const cached = credsCache.get(nodeId);
  if (cached && Date.now() - cached.at < NODE_S3_CREDS_TTL_MS) return cached.creds;
  const res: ESPCDFAssumeRoleResponse = await espCDFUser.assumeRole({
    userRole: "s3",
    nodeIds: [nodeId],
    extraPayload: { services: ["s3"] },
  } as Parameters<ESPCDFUser["assumeRole"]>[0]);
  const creds: AwsSigV4Credentials = {
    accessKey: res.accessKey,
    secretKey: res.secretKey,
    sessionToken: res.sessionToken,
  };
  credsCache.set(nodeId, { creds, at: Date.now() });
  return creds;
}

/** Forgets cached credentials (after a 403). */
export function forgetNodeS3Credentials(nodeId: string): void {
  credsCache.delete(nodeId);
}

/**
 * @param loc - Bucket location.
 * @returns Virtual-hosted base URL of the bucket.
 */
function bucketUrl(loc: NodeS3Location): string {
  return `https://${loc.bucket}.s3.${loc.region}.amazonaws.com`;
}

/**
 * Encodes a key for the URL path: each segment percent-encoded (keys here are
 * ids and fixed file names, but the rule is applied regardless).
 * @param key - Object key.
 * @returns Encoded path without a leading slash.
 */
function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

/**
 * Sends one signed S3 request.
 * @param loc - Bucket location.
 * @param creds - Signing credentials.
 * @param method - HTTP method.
 * @param path - Path under the bucket (encoded), or `""` for the bucket.
 * @param query - Query parameters.
 * @returns The response.
 */
async function signedFetch(
  loc: NodeS3Location,
  creds: AwsSigV4Credentials,
  method: string,
  path: string,
  query?: Record<string, string>
): Promise<Response> {
  const url = new URL(`${bucketUrl(loc)}/${path}`);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  // S3 requires the payload hash header in the signature (empty body here).
  const { headers } = signAwsRequest({
    method,
    url,
    region: loc.region,
    service: "s3",
    credentials: creds,
    headers: { "x-amz-content-sha256": sha256Hex("") },
  });
  return fetch(url.toString(), { method, headers });
}

/**
 * Parses a ListObjectsV2 XML body with a small regex scanner (the response is
 * flat; a full XML parser would only add bundle weight).
 * @param xml - Response body.
 * @returns Objects and the continuation token, if any.
 */
function parseListing(xml: string): { objects: NodeS3Object[]; next: string | null } {
  const objects: NodeS3Object[] = [];
  const re = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const block = m[1];
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(block)?.[1];
    if (!key) continue;
    const size = Number(/<Size>(\d+)<\/Size>/.exec(block)?.[1] ?? 0);
    const modified = /<LastModified>([^<]+)<\/LastModified>/.exec(block)?.[1];
    objects.push({
      key: decodeXmlEntities(key),
      size,
      modifiedMs: modified ? Date.parse(modified) || 0 : 0,
    });
  }
  const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? null;
  return { objects, next: next ? decodeXmlEntities(next) : null };
}

/**
 * @param text - XML text node content.
 * @returns Text with the five predefined entities decoded.
 */
function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Lists every object under the node prefix (paged).
 * @param loc - Bucket location.
 * @param creds - Signing credentials.
 * @returns All objects, in listing order.
 */
export async function listNodeObjects(
  loc: NodeS3Location,
  creds: AwsSigV4Credentials
): Promise<NodeS3Object[]> {
  const all: NodeS3Object[] = [];
  let token: string | null = null;
  do {
    const query: Record<string, string> = {
      "list-type": "2",
      prefix: `${loc.prefix}/`,
      "max-keys": String(NODE_S3_LIST_MAX_KEYS),
    };
    if (token) query["continuation-token"] = token;
    const res = await signedFetch(loc, creds, "GET", "", query);
    if (!res.ok) throw new Error(`S3 list failed: HTTP ${res.status}`);
    const page = parseListing(await res.text());
    all.push(...page.objects);
    token = page.next;
  } while (token);
  return all;
}

/**
 * Groups a listing into photos and recordings.
 * @param loc - Bucket location (for the prefix).
 * @param objects - From {@link listNodeObjects}.
 * @returns Photos and recordings, newest first.
 */
export function groupNodeObjects(
  loc: NodeS3Location,
  objects: NodeS3Object[]
): { photos: CloudPhoto[]; recordings: CloudRecording[] } {
  const photosDir = `${loc.prefix}/${NODE_S3_PHOTOS_DIR}/`;
  const recDir = `${loc.prefix}/${NODE_S3_REC_DIR}/`;
  const photos = new Map<string, CloudPhoto>();
  const recordings = new Map<string, CloudRecording>();
  for (const obj of objects) {
    if (obj.key.startsWith(photosDir)) {
      const name = obj.key.slice(photosDir.length);
      const m = /^([0-9]+)(_t)?\.jpg$/.exec(name);
      if (!m) continue;
      const photoId = m[1];
      const entry = photos.get(photoId) ?? {
        photoId, key: "", thumbKey: null, bytes: 0, tsMs: startMsFromRecId(photoId), modifiedMs: 0,
      };
      if (m[2]) entry.thumbKey = obj.key;
      else {
        entry.key = obj.key;
        entry.bytes = obj.size;
      }
      entry.modifiedMs = Math.max(entry.modifiedMs, obj.modifiedMs);
      photos.set(photoId, entry);
    } else if (obj.key.startsWith(recDir)) {
      const rest = obj.key.slice(recDir.length);
      // Either `<recId>/<file>` (camera raw layout) or `<recId>.mp4` (phone copy).
      const slash = rest.indexOf("/");
      const mp4 = slash < 0 ? /^([0-9A-Za-z_]+)\.mp4$/.exec(rest) : null;
      if (slash <= 0 && !mp4) continue;
      const recId = mp4 ? mp4[1] : rest.slice(0, slash);
      const file = mp4 ? "" : rest.slice(slash + 1);
      const entry = recordings.get(recId) ?? {
        recId, keyPrefix: `${recDir}${recId}`, mp4Key: null, posterKey: null, keys: [], bytes: 0,
        startMs: startMsFromRecId(recId), modifiedMs: 0,
      };
      entry.keys.push(obj.key);
      entry.bytes += obj.size;
      if (mp4) entry.mp4Key = obj.key;
      if (file === "poster.jpg") entry.posterKey = obj.key;
      entry.modifiedMs = Math.max(entry.modifiedMs, obj.modifiedMs);
      recordings.set(recId, entry);
    }
  }
  // Only complete items: a photo without its full JPEG or a recording with
  // neither an MP4 nor a manifest is an interrupted upload.
  const photoList = [...photos.values()].filter((p) => p.key);
  const recList = [...recordings.values()].filter((r) =>
    r.mp4Key !== null || r.keys.some((k) => k.endsWith("/manifest.json"))
  );
  const newest = (a: { modifiedMs: number }, b: { modifiedMs: number }) => b.modifiedMs - a.modifiedMs;
  return { photos: photoList.sort(newest), recordings: recList.sort(newest) };
}

/**
 * Presigned URL (query-string SigV4) so `<Image>` and the downloader can use
 * a plain URL. The payload is unsigned.
 * @param loc - Bucket location.
 * @param creds - Signing credentials.
 * @param key - Object key.
 * @param method - `GET` or `PUT`.
 * @param expiresS - Validity in seconds.
 * @returns The URL.
 */
function presign(
  loc: NodeS3Location,
  creds: AwsSigV4Credentials,
  key: string,
  method: "GET" | "PUT",
  expiresS: number
): string {
  const url = new URL(`${bucketUrl(loc)}/${encodeKey(key)}`);
  const { amzDate, dateStamp } = formatSigV4Timestamps(new Date());
  const scope = `${dateStamp}/${loc.region}/s3/aws4_request`;
  const params: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${creds.accessKey}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresS)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  if (creds.sessionToken) params.push(["X-Amz-Security-Token", creds.sessionToken]);
  const enc = (v: string) =>
    encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const canonicalQuery = params
    .map(([k, v]) => [enc(k), enc(v)] as [string, string])
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalRequest = [
    method,
    url.pathname,
    canonicalQuery,
    `host:${url.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = CryptoJS.HmacSHA256(dateStamp, `AWS4${creds.secretKey}`);
  const kRegion = CryptoJS.HmacSHA256(loc.region, kDate);
  const kService = CryptoJS.HmacSHA256("s3", kRegion);
  const kSigning = CryptoJS.HmacSHA256("aws4_request", kService);
  const signature = CryptoJS.HmacSHA256(stringToSign, kSigning).toString(CryptoJS.enc.Hex);
  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * Presigned GET URL for `<Image>` and downloads.
 * @param loc - Bucket location.
 * @param creds - Signing credentials.
 * @param key - Object key.
 * @param expiresS - Validity in seconds.
 * @returns The URL.
 */
export function presignGet(
  loc: NodeS3Location,
  creds: AwsSigV4Credentials,
  key: string,
  expiresS: number = NODE_S3_PRESIGNED_URL_TTL_S
): string {
  return presign(loc, creds, key, "GET", expiresS);
}

/** Byte progress of an upload. */
export type NodeS3UploadProgress = (sentBytes: number, totalBytes: number) => void;

/** Lets the caller abort a running upload; `cancel` is set while a PUT runs. */
export interface NodeS3UploadControl {
  cancel?: () => void;
  cancelled?: boolean;
}

/**
 * PUTs a local file to a presigned URL with the native uploader (streams from
 * disk). The URL comes from the camera (`cloud.presign`), which signs with
 * its file role.
 * @param url - Presigned PUT URL.
 * @param fileUri - `file://` URI of the file.
 * @param contentType - Object content type.
 * @param onProgress - Byte progress.
 * @param control - Cancellation handle.
 * @throws Error with the HTTP status and S3 code on a rejected PUT, or `cancelled`.
 */
export async function putToUrl(
  url: string,
  fileUri: string,
  contentType: string,
  onProgress?: NodeS3UploadProgress,
  control?: NodeS3UploadControl
): Promise<void> {
  if (control?.cancelled) throw new Error("cancelled");
  const task = createUploadTask(
    url,
    fileUri,
    {
      httpMethod: "PUT",
      uploadType: FileSystemUploadType.BINARY_CONTENT,
      headers: { "Content-Type": contentType },
    },
    onProgress
      ? (data) => onProgress(data.totalBytesSent, data.totalBytesExpectedToSend)
      : undefined
  );
  if (control) {
    control.cancel = () => {
      control.cancelled = true;
      void task.cancelAsync();
    };
  }
  let result;
  try {
    result = await task.uploadAsync();
  } finally {
    if (control) control.cancel = undefined;
  }
  if (control?.cancelled) throw new Error("cancelled");
  if (!result || result.status < 200 || result.status >= 300) {
    // S3 says which it is (AccessDenied = the role's scope, SignatureDoesNotMatch = us).
    const code = /<Code>([^<]+)<\/Code>/.exec(result?.body ?? "")?.[1];
    if (__DEV__) console.log("[nodeS3] put rejected:", result?.status, (result?.body ?? "").slice(0, 400));
    throw new Error(`S3 put failed: HTTP ${result?.status ?? "error"}${code ? ` (${code})` : ""}`);
  }
}

/**
 * Deletes objects one by one (a handful per item; the multi-object delete
 * needs an MD5-signed XML body for little gain).
 * @param loc - Bucket location.
 * @param creds - Signing credentials.
 * @param keys - Keys to delete.
 */
export async function deleteObjects(
  loc: NodeS3Location,
  creds: AwsSigV4Credentials,
  keys: string[]
): Promise<void> {
  for (const key of keys) {
    const res = await signedFetch(loc, creds, "DELETE", encodeKey(key));
    if (!res.ok && res.status !== 404) throw new Error(`S3 delete failed: HTTP ${res.status}`);
  }
}

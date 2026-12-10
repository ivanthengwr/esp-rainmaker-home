/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useCallback, useEffect, useMemo, useRef } from "react";

// Hooks
import { useCDF } from "@shared/hooks/useCDF";

// Utils
import { getAwsRegionFromToken } from "@shared/utils/camera/getAwsRegion";
import {
  deleteObjects,
  forgetNodeS3Credentials,
  groupNodeObjects,
  listNodeObjects,
  nodeS3Credentials,
  presignGet,
  putToUrl,
  type CloudPhoto,
  type CloudRecording,
  type NodeS3Location,
  type NodeS3UploadControl,
  type NodeS3UploadProgress,
} from "@shared/utils/camera/nodeS3";
import { parseCameraCloudFiles } from "@shared/utils/camera/cloudFilesParam";
import { getRMNeoFilesConfig } from "@config/sdk.config";
import {
  ESPRM_CAMERA_CLOUD_FILES_PARAM_NAME,
  NODE_S3_PHOTOS_DIR,
  NODE_S3_REC_DIR,
} from "@shared/utils/constants";

// Constants
import {
  RECORDINGS_ERROR_UNAUTHENTICATED,
  RECORDINGS_ERROR_LOAD_FAILED,
} from "../utils/constants";

const LOG_PREFIX = "[useCloudGallery]";

/** What the hook returns. */
export interface UseCloudGalleryReturn {
  /** Whether the deployment has a files bucket configured. */
  enabled: boolean;
  photos: CloudPhoto[];
  recordings: CloudRecording[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Presigned URL for an object key (thumbnail, photo, poster, recording file). */
  urlFor: (key: string) => string | null;
  /** Deletes a photo (both objects) from the bucket. */
  deletePhoto: (photo: CloudPhoto) => Promise<void>;
  /** Deletes a recording (all its objects) from the bucket. */
  deleteRecording: (rec: CloudRecording) => Promise<void>;
  /** Bucket location, for the recording downloader. */
  location: NodeS3Location | null;
  /** Photo and recording ids that have a copy in the bucket (from the last listing). */
  cloudIds: Set<string>;
  /**
   * Uploads a photo from the phone (full JPEG, optional thumbnail); the bytes
   * go phone -> S3, each PUT URL comes from `signer` (the camera).
   * @throws Error with the HTTP status on a rejected PUT, or the signer's error.
   */
  uploadPhoto: (
    photoId: string,
    fullUri: string,
    thumbUri: string | null,
    signer: NodeS3PutSigner,
    onProgress?: NodeS3UploadProgress
  ) => Promise<void>;
  /**
   * Uploads a recording as the phone's remuxed MP4 (plus its poster when cached),
   * through URLs from `signer`.
   * @throws Error `cancelled` when aborted through `control`.
   */
  uploadRecordingMp4: (
    recId: string,
    mp4Uri: string,
    posterUri: string | null,
    signer: NodeS3PutSigner,
    onProgress?: NodeS3UploadProgress,
    control?: NodeS3UploadControl
  ) => Promise<void>;
}

/** Returns a presigned PUT URL for a path under the node folder (`photos/...`, `rec/...`). */
export type NodeS3PutSigner = (relPath: string) => Promise<string>;

/** Hook options. */
export interface UseCloudGalleryOptions {
  /** List on mount (the Gallery); false = only when `refresh()` is called (the camera panel). */
  auto?: boolean;
}

/**
 * Camera copies in the deployment's S3 files bucket: lists and
 * reads the node's prefix with the app's node-scoped `s3` credentials and
 * hands out presigned GET URLs. Uploads use PUT URLs signed by the camera
 * (the Neo session policy gives the app no `s3:PutObject`).
 *
 * The bucket comes from the app's deployment configuration (a scanned
 * deployment, or the build's) when that names one. Otherwise it is what the
 * camera reports in its `CloudFiles` param: the camera learns the bucket,
 * region and prefix from its deployment when it connects, and the param is
 * readable with the camera offline.
 * @param nodeId - Camera node.
 * @returns Photos, recordings, URL signer and delete actions.
 */
export const useCloudGallery = (nodeId: string, options: UseCloudGalleryOptions = {}): UseCloudGalleryReturn => {
  const auto = options.auto !== false;
  const { espCDFUser, store } = useCDF();
  const configured = getRMNeoFilesConfig();
  // The camera's own report, for a deployment config that names no bucket.
  const node = nodeId ? store?.nodeStore?.nodesByIDMap?.[nodeId] : undefined;
  let reportedValue: unknown;
  for (const device of node?.devices ?? []) {
    const param = device?.params?.find((p) => p.name === ESPRM_CAMERA_CLOUD_FILES_PARAM_NAME);
    if (param) {
      reportedValue = param.value;
      break;
    }
  }
  const reportedKey = typeof reportedValue === "string" ? reportedValue : "";
  const reported = useMemo(() => parseCameraCloudFiles(reportedKey), [reportedKey]);
  const bucket = configured.bucket ?? reported?.bucket;
  const prefix = configured.bucket ? configured.prefix : (reported?.prefix ?? configured.prefix);
  const reportedRegion = configured.bucket ? undefined : reported?.region;
  const enabled = !!bucket;
  const [photos, setPhotos] = useState<CloudPhoto[]>([]);
  const [recordings, setRecordings] = useState<CloudRecording[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [location, setLocation] = useState<NodeS3Location | null>(null);
  const mountedRef = useRef(true);
  /** Credentials of the last successful listing, for presigning. */
  const credsRef = useRef<Awaited<ReturnType<typeof nodeS3Credentials>> | null>(null);

  const resolveLocation = useCallback(async (): Promise<NodeS3Location | null> => {
    if (!bucket) return null;
    const region = reportedRegion ?? (await getAwsRegionFromToken());
    return { bucket, region, prefix: `${prefix}/${nodeId}` };
  }, [bucket, prefix, nodeId, reportedRegion]);

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || !nodeId) {
      if (__DEV__ && nodeId) console.log(`${LOG_PREFIX} disabled: no files bucket in the deployment config`);
      return;
    }
    if (!espCDFUser) {
      setError(RECORDINGS_ERROR_UNAUTHENTICATED);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const loc = await resolveLocation();
      if (!loc) return;
      const creds = await nodeS3Credentials(espCDFUser, nodeId);
      let objects;
      try {
        objects = await listNodeObjects(loc, creds);
      } catch (err) {
        // Expired credentials: one retry with a fresh set.
        if (!(err instanceof Error && /HTTP 403/.test(err.message))) throw err;
        forgetNodeS3Credentials(nodeId);
        const fresh = await nodeS3Credentials(espCDFUser, nodeId);
        credsRef.current = fresh;
        objects = await listNodeObjects(loc, fresh);
      }
      credsRef.current = credsRef.current ?? creds;
      const grouped = groupNodeObjects(loc, objects);
      if (__DEV__) {
        console.log(`${LOG_PREFIX} listed`, {
          nodeId, objects: objects.length, photos: grouped.photos.length, recordings: grouped.recordings.length,
        });
      }
      if (mountedRef.current) {
        setLocation(loc);
        setPhotos(grouped.photos);
        setRecordings(grouped.recordings);
      }
    } catch (err) {
      if (__DEV__) console.warn(`${LOG_PREFIX} list failed`, { nodeId, err });
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : RECORDINGS_ERROR_LOAD_FAILED);
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [enabled, espCDFUser, nodeId, resolveLocation]);

  /**
   * One PUT of `<node folder>/<rel>` through a URL from `signer`: the camera
   * signs for its own folder (the app's Neo S3 session is read-only).
   */
  const putSigned = useCallback(async (
    rel: string, uri: string, type: string, signer: NodeS3PutSigner,
    onProgress?: NodeS3UploadProgress, control?: NodeS3UploadControl
  ): Promise<void> => {
    await putToUrl(await signer(rel), uri, type, onProgress, control);
  }, []);

  const uploadPhoto = useCallback(async (
    photoId: string, fullUri: string, thumbUri: string | null, signer: NodeS3PutSigner,
    onProgress?: NodeS3UploadProgress
  ): Promise<void> => {
    const base = `${NODE_S3_PHOTOS_DIR}/${photoId}`;
    await putSigned(`${base}.jpg`, fullUri, "image/jpeg", signer, onProgress);
    if (thumbUri) await putSigned(`${base}_t.jpg`, thumbUri, "image/jpeg", signer);
    if (__DEV__) console.log(`${LOG_PREFIX} uploaded photo`, { nodeId, photoId });
    await refresh();
  }, [putSigned, nodeId, refresh]);

  const uploadRecordingMp4 = useCallback(async (
    recId: string, mp4Uri: string, posterUri: string | null, signer: NodeS3PutSigner,
    onProgress?: NodeS3UploadProgress, control?: NodeS3UploadControl
  ): Promise<void> => {
    const base = `${NODE_S3_REC_DIR}/${recId}`;
    await putSigned(`${base}.mp4`, mp4Uri, "video/mp4", signer, onProgress, control);
    if (posterUri) await putSigned(`${base}/poster.jpg`, posterUri, "image/jpeg", signer);
    if (__DEV__) console.log(`${LOG_PREFIX} uploaded recording`, { nodeId, recId });
    await refresh();
  }, [putSigned, nodeId, refresh]);

  const cloudIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of photos) ids.add(p.photoId);
    for (const r of recordings) ids.add(r.recId);
    return ids;
  }, [photos, recordings]);

  const urlFor = useCallback((key: string): string | null => {
    if (!location || !credsRef.current) return null;
    return presignGet(location, credsRef.current, key);
  }, [location]);

  const deletePhoto = useCallback(async (photo: CloudPhoto): Promise<void> => {
    if (!location || !credsRef.current) throw new Error(RECORDINGS_ERROR_LOAD_FAILED);
    const keys = [photo.key, ...(photo.thumbKey ? [photo.thumbKey] : [])];
    await deleteObjects(location, credsRef.current, keys);
    if (mountedRef.current) setPhotos((prev) => prev.filter((p) => p.photoId !== photo.photoId));
  }, [location]);

  const deleteRecording = useCallback(async (rec: CloudRecording): Promise<void> => {
    if (!location || !credsRef.current) throw new Error(RECORDINGS_ERROR_LOAD_FAILED);
    await deleteObjects(location, credsRef.current, rec.keys);
    if (mountedRef.current) setRecordings((prev) => prev.filter((r) => r.recId !== rec.recId));
  }, [location]);

  useEffect(() => {
    mountedRef.current = true;
    if (auto) void refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [auto, refresh]);

  return {
    enabled, photos, recordings, loading, error, refresh, urlFor, deletePhoto, deleteRecording, location,
    cloudIds, uploadPhoto, uploadRecordingMp4,
  };
};

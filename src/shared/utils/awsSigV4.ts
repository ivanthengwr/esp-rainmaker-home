/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import CryptoJS from "crypto-js";

/**
 * Minimal AWS Signature Version 4 header signer for JSON REST calls.
 *
 * The Neo SDK signs its own requests with an internal `ESPSigV4APIManager`
 * that is not exported from the package, so adaptor code that must hit a Neo
 * route the SDK does not wrap (e.g. the per-node assumed-roles route) needs
 * its own signer. This mirrors the SDK's behaviour: `host`, `x-amz-date` and
 * `x-amz-security-token` are the signed headers; `Content-Type` is sent but
 * not signed. Hashing uses `crypto-js`, which the app already bundles.
 */

const SIGV4_ALGORITHM = "AWS4-HMAC-SHA256";
const SIGV4_REQUEST_SUFFIX = "aws4_request";
const SIGV4_KEY_PREFIX = "AWS4";

/** Temporary AWS credentials (identity-pool or role-scoped). */
export interface AwsSigV4Credentials {
  accessKey: string;
  secretKey: string;
  sessionToken?: string;
}

/** Inputs for {@link signAwsRequest}. */
export interface AwsSigV4SignInput {
  /** HTTP method, upper-case (e.g. `POST`). */
  method: string;
  /** Absolute request URL. Query parameters are signed if present. */
  url: URL;
  /** AWS region the endpoint lives in (e.g. `us-east-1`). */
  region: string;
  /** SigV4 service name (e.g. `execute-api`). */
  service: string;
  credentials: AwsSigV4Credentials;
  /** Raw request body as sent on the wire; empty string for none. */
  body?: string;
  /** Extra headers to include in the signature (lower-case names). */
  headers?: Record<string, string>;
  /** Signing time; defaults to now. Exposed for deterministic tests. */
  date?: Date;
}

/** Output of {@link signAwsRequest}: headers to send with the request. */
export interface AwsSigV4SignedHeaders {
  /** All headers (signed ones plus `Authorization`). */
  headers: Record<string, string>;
  /** `x-amz-date` value used in the signature. */
  amzDate: string;
}

/**
 * Hex SHA-256 digest of a UTF-8 string.
 * @param message - Text to hash.
 * @returns Lower-case hex digest.
 */
export function sha256Hex(message: string): string {
  return CryptoJS.SHA256(message).toString(CryptoJS.enc.Hex);
}

/**
 * Formats a date as the SigV4 `x-amz-date` timestamp and `YYYYMMDD` stamp.
 * @param date - Signing time.
 * @returns ISO-8601 basic timestamp and its date prefix.
 */
export function formatSigV4Timestamps(date: Date): {
  amzDate: string;
  dateStamp: string;
} {
  const amzDate = date.toISOString().replace(/[-:]|\.\d{3}/g, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

/**
 * RFC 3986 percent-encoding as required by SigV4 (encodes `!'()*` too).
 * @param value - Text to encode.
 * @returns Encoded text.
 */
function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Builds the canonical URI: each path segment percent-encoded once.
 * `URL.pathname` is already encoded, so decode-then-encode normalises it.
 * @param pathname - `URL.pathname` of the request.
 * @returns Canonical URI (`/` when empty).
 */
function canonicalUri(pathname: string): string {
  if (!pathname) return "/";
  return pathname
    .split("/")
    .map((segment) => {
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        // Keep the raw segment if it is not valid percent-encoding.
      }
      return rfc3986Encode(decoded);
    })
    .join("/");
}

/**
 * Builds the canonical query string: keys and values encoded, sorted by key
 * then value, joined with `&`.
 * @param params - Query parameters of the request.
 * @returns Canonical query string (empty when no parameters).
 */
function canonicalQueryString(params: URLSearchParams): string {
  const pairs: [string, string][] = [];
  params.forEach((value, key) => {
    pairs.push([rfc3986Encode(key), rfc3986Encode(value)]);
  });
  pairs.sort((a, b) =>
    a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]),
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * Signs an HTTP request with AWS SigV4 and returns the headers to send.
 *
 * Signed headers are `host`, `x-amz-date`, `x-amz-security-token` (when a
 * session token is present) plus any caller-supplied `headers`.
 * @param input - Request description and credentials.
 * @returns Headers including `Authorization`.
 */
export function signAwsRequest(input: AwsSigV4SignInput): AwsSigV4SignedHeaders {
  const { method, url, region, service, credentials } = input;
  const body = input.body ?? "";
  const { amzDate, dateStamp } = formatSigV4Timestamps(input.date ?? new Date());

  const headersToSign: Record<string, string> = {
    host: url.host,
    "x-amz-date": amzDate,
    ...(credentials.sessionToken
      ? { "x-amz-security-token": credentials.sessionToken }
      : {}),
  };
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    headersToSign[name.toLowerCase()] = value.trim();
  }

  const signedHeaderNames = Object.keys(headersToSign).sort();
  const canonicalHeaders = signedHeaderNames
    .map((name) => `${name}:${headersToSign[name]}\n`)
    .join("");
  const signedHeaders = signedHeaderNames.join(";");
  const payloadHash = sha256Hex(body);

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri(url.pathname),
    canonicalQueryString(url.searchParams),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/${SIGV4_REQUEST_SUFFIX}`;
  const stringToSign = [
    SIGV4_ALGORITHM,
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = CryptoJS.HmacSHA256(dateStamp, `${SIGV4_KEY_PREFIX}${credentials.secretKey}`);
  const kRegion = CryptoJS.HmacSHA256(region, kDate);
  const kService = CryptoJS.HmacSHA256(service, kRegion);
  const kSigning = CryptoJS.HmacSHA256(SIGV4_REQUEST_SUFFIX, kService);
  const signature = CryptoJS.HmacSHA256(stringToSign, kSigning).toString(CryptoJS.enc.Hex);

  const authorization =
    `${SIGV4_ALGORITHM} Credential=${credentials.accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    headers: { ...headersToSign, Authorization: authorization },
    amzDate,
  };
}

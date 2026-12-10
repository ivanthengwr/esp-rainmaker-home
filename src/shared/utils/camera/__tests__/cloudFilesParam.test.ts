/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseCameraCloudFiles } from "../cloudFilesParam";

describe("parseCameraCloudFiles", () => {
  it("reads bucket, region and prefix", () => {
    expect(parseCameraCloudFiles("bucket=my-files-bucket;region=us-east-1;prefix=node-data")).toEqual({
      bucket: "my-files-bucket",
      region: "us-east-1",
      prefix: "node-data",
    });
  });

  it("accepts the parts in any order and a nested prefix", () => {
    expect(parseCameraCloudFiles("prefix=a/b_c;region=ap-southeast-2;bucket=abc.def-1")).toEqual({
      bucket: "abc.def-1",
      region: "ap-southeast-2",
      prefix: "a/b_c",
    });
  });

  it("returns null for an empty or missing value", () => {
    expect(parseCameraCloudFiles("")).toBeNull();
    expect(parseCameraCloudFiles(undefined)).toBeNull();
    expect(parseCameraCloudFiles(42)).toBeNull();
  });

  it("refuses a value with a part missing", () => {
    expect(parseCameraCloudFiles("bucket=my-files-bucket;region=us-east-1")).toBeNull();
    expect(parseCameraCloudFiles("bucket=my-files-bucket;prefix=node-data")).toBeNull();
  });

  it("refuses anything that could change the host or the key", () => {
    expect(parseCameraCloudFiles("bucket=evil.example.com/x;region=us-east-1;prefix=node-data")).toBeNull();
    expect(parseCameraCloudFiles("bucket=my-bucket;region=us-east-1.evil.com;prefix=node-data")).toBeNull();
    expect(parseCameraCloudFiles("bucket=my-bucket;region=us-east-1;prefix=../other")).toBeNull();
    expect(parseCameraCloudFiles("bucket=My_Bucket;region=us-east-1;prefix=node-data")).toBeNull();
    expect(parseCameraCloudFiles("bucket=a..b;region=us-east-1;prefix=node-data")).toBeNull();
    expect(parseCameraCloudFiles("bucket=my-bucket;region=us-east-1;prefix=/node-data")).toBeNull();
  });

  it("refuses an over-long value", () => {
    expect(parseCameraCloudFiles(`bucket=my-bucket;region=us-east-1;prefix=${"a".repeat(300)}`)).toBeNull();
  });
});

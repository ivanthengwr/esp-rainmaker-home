/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { fetchPhotoViaChannel, fetchPhotoViaLan, getCachedPhotoUri } from "../photoStore";
import type { RecControlClient } from "../recControl";

/** In-memory stand-in for the cache directory: file name -> bytes. */
const mockDisk = new Map<string, Uint8Array>();
/** Every delete and write of a file, to prove a filled slot is left alone. */
const mockTouched: string[] = [];

jest.mock("expo-file-system", () => {
  /** Minimal `File` over the in-memory disk. */
  class MockFile {
    name: string;
    /**
     * @param _dir - Ignored: one flat directory.
     * @param name - File name.
     */
    constructor(_dir: unknown, name: string) {
      this.name = name;
    }
    /** @returns The file URI. */
    get uri(): string {
      return `file:///cache/${this.name}`;
    }
    /** @returns Whether the file is on the disk. */
    get exists(): boolean {
      return mockDisk.has(this.name);
    }
    /** @returns The file size. */
    get size(): number {
      return mockDisk.get(this.name)?.length ?? 0;
    }
    /** Removes the file. */
    delete(): void {
      mockTouched.push(`delete ${this.name}`);
      mockDisk.delete(this.name);
    }
    /** Creates an empty file. */
    create(): void {
      mockDisk.set(this.name, new Uint8Array(0));
    }
    /** @param bytes - New content. */
    write(bytes: Uint8Array): void {
      mockTouched.push(`write ${this.name}`);
      mockDisk.set(this.name, bytes);
    }
    /** @param to - Destination; refuses to replace, like the native move. */
    move(to: MockFile): void {
      if (mockDisk.has(to.name)) throw new Error("destination exists");
      mockDisk.set(to.name, mockDisk.get(this.name) as Uint8Array);
      mockDisk.delete(this.name);
      this.name = to.name;
    }
  }
  return { File: MockFile, Directory: class {}, Paths: {} };
});
const mockDownload = jest.fn();
jest.mock("expo-file-system/legacy", () => ({
  createDownloadResumable: (url: string, uri: string) => ({
    downloadAsync: () => mockDownload(url, uri),
  }),
}));
jest.mock("../recPosterCache", () => ({ recordingCacheDir: () => ({}) }));
jest.mock("../recSource", () => ({ recHttpBaseUrl: (base: string) => base }));
jest.mock("../recFormat", () => ({ startMsFromRecId: () => 0 }));
jest.mock("../recControl", () => ({
  /** Error type the store throws: a code and a message. */
  RecError: class extends Error {
    /**
     * @param code - Error code.
     * @param message - Detail.
     */
    constructor(mockCode: string, message?: string) {
      super(message ?? mockCode);
    }
  },
}));
// The real constants module reads the app's region configuration at import.
jest.mock("@shared/utils/constants", () => ({
  PHOTO_LIBRARY_DIR: "photos",
  REC_ERROR_CODE: { BAD_ARGS: "bad_args", NOT_FOUND: "not_found" },
}));

const SLOT = "photo_node1_42_t.jpg";
const nameOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);
/** A download that writes `bytes` to wherever it was pointed. */
const serve = (bytes: number[]) =>
  mockDownload.mockImplementation(async (_url: string, uri: string) => {
    mockDisk.set(nameOf(uri), new Uint8Array(bytes));
    return { status: 200 };
  });

beforeEach(() => {
  mockDisk.clear();
  mockTouched.length = 0;
  mockDownload.mockReset();
});

describe("photo cache", () => {
  it("downloads beside the slot and moves the finished file in", async () => {
    mockDownload.mockImplementation(async (_url: string, uri: string) => {
      // While the download runs the slot does not exist: nothing can show half a file.
      expect(nameOf(uri)).toBe(`${SLOT}.part`);
      expect(getCachedPhotoUri("node1", "42", true)).toBeNull();
      mockDisk.set(nameOf(uri), new Uint8Array([1, 2, 3]));
      return { status: 200 };
    });
    const uri = await fetchPhotoViaLan("http://cam", "pop", "node1", "42", true);
    expect(uri).toBe(`file:///cache/${SLOT}`);
    expect(Array.from(mockDisk.get(SLOT) ?? [])).toEqual([1, 2, 3]);
    expect(mockDisk.has(`${SLOT}.part`)).toBe(false);
  });

  it("leaves a filled slot alone when a queued second fetch runs", async () => {
    serve([1, 2, 3]);
    await fetchPhotoViaLan("http://cam", "pop", "node1", "42", true);
    mockTouched.length = 0;
    mockDownload.mockClear();

    // The alert card and the photo grid both queued a fetch of the same thumbnail.
    await fetchPhotoViaLan("http://cam", "pop", "node1", "42", true);
    const client = { fetchPhoto: jest.fn() } as unknown as RecControlClient;
    await fetchPhotoViaChannel(client, "node1", "42", true);

    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockTouched.filter((op) => op.endsWith(SLOT))).toEqual([]);
    expect(Array.from(mockDisk.get(SLOT) ?? [])).toEqual([1, 2, 3]);
  });

  it("replaces an empty leftover and reports a failed download", async () => {
    mockDisk.set(SLOT, new Uint8Array(0));
    expect(getCachedPhotoUri("node1", "42", true)).toBeNull();
    mockDownload.mockResolvedValue({ status: 404 });
    await expect(fetchPhotoViaLan("http://cam", "pop", "node1", "42", true)).rejects.toThrow("HTTP 404");

    serve([9]);
    await fetchPhotoViaLan("http://cam", "pop", "node1", "42", true);
    expect(Array.from(mockDisk.get(SLOT) ?? [])).toEqual([9]);
  });
});

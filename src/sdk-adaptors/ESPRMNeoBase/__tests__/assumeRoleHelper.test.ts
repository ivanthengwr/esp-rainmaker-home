/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ESPRMNeoUser } from "@espressif/rainmaker-neo-base-sdk";
import type { ESPCDFAssumeRoleRequest } from "@store";
import { getAssumeRoleCreds } from "../utils/helpers/assumeRoleHelper";

/** Home the CDF store lists the node under; undefined when it lists none. */
let mockStoreHomeId: string | undefined;
/** Home currently selected in the app. */
let mockCurrentHomeId: string | undefined;

jest.mock("@store", () => ({
  ESPCDF: {
    get instance() {
      return {
        getCurrentHome: () =>
          mockCurrentHomeId ? { id: mockCurrentHomeId } : undefined,
      };
    },
  },
}));
jest.mock("../utils/helpers/userHelpers", () => ({
  findSdkHomeGroupInStore: () =>
    mockStoreHomeId ? { groupId: mockStoreHomeId } : undefined,
}));
jest.mock("../utils/helpers/sharedHelpers", () => ({
  throwNormalizedRmneoError: (error: unknown) => {
    throw error;
  },
}));
jest.mock("../utils/logger", () => ({
  Logger: { info: jest.fn(), warn: jest.fn() },
}));

const sdkAssumeRole = jest.fn(async () => ({
  access_key: "AK",
  secret_key: "SK",
  session_token: "ST",
}));
const user = { assumeRole: sdkAssumeRole } as unknown as ESPRMNeoUser;

/**
 * Group id the helper sent to the SDK for one request.
 * @param request - CDF assume-role request.
 * @returns `groupId` of the SDK call's options.
 */
async function groupIdSentFor(
  request: ESPCDFAssumeRoleRequest,
): Promise<string | undefined> {
  sdkAssumeRole.mockClear();
  await getAssumeRoleCreds(user, request);
  const calls = sdkAssumeRole.mock.calls as unknown as [
    string,
    string,
    string,
    { groupId?: string },
  ][];
  return calls[0]?.[3]?.groupId;
}

describe("getAssumeRoleCreds group resolution", () => {
  beforeEach(() => {
    mockStoreHomeId = undefined;
    mockCurrentHomeId = undefined;
    sdkAssumeRole.mockClear();
  });

  it("uses groupIds[0] when the caller passes it", async () => {
    mockStoreHomeId = "home-b";
    mockCurrentHomeId = "home-a";
    await expect(
      groupIdSentFor({ nodeIds: ["cam"], groupIds: ["home-c"] }),
    ).resolves.toBe("home-c");
  });

  it("uses the home that lists the node, not the selected home", async () => {
    mockStoreHomeId = "home-b";
    mockCurrentHomeId = "home-a";
    await expect(groupIdSentFor({ nodeIds: ["cam"] })).resolves.toBe("home-b");
  });

  it("falls back to the selected home when no home lists the node", async () => {
    mockCurrentHomeId = "home-a";
    await expect(groupIdSentFor({ nodeIds: ["cam"] })).resolves.toBe("home-a");
  });

  it("fails when no home is known", async () => {
    await expect(
      getAssumeRoleCreds(user, { nodeIds: ["cam"] }),
    ).rejects.toThrow(/select a current home/);
    expect(sdkAssumeRole).not.toHaveBeenCalled();
  });

  it("maps the SDK credentials to the CDF shape", async () => {
    mockCurrentHomeId = "home-a";
    await expect(
      getAssumeRoleCreds(user, {
        nodeIds: ["cam"],
        extraPayload: { services: ["s3"] },
      }),
    ).resolves.toEqual({ accessKey: "AK", secretKey: "SK", sessionToken: "ST" });
    expect(sdkAssumeRole).toHaveBeenLastCalledWith("", "", "", {
      services: ["s3"],
      nodeId: "cam",
      groupId: "home-a",
    });
  });
});

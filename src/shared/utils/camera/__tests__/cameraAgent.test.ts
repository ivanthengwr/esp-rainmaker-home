/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ESPCDFDevice, ESPCDFNode } from "@store";
import {
  CameraAgentTokenError,
  cameraAgentIdOf,
  findAgentTokenParam,
  findCameraAgentIdParam,
  isCameraAgentId,
  sendAgentTokenToCamera,
} from "../cameraAgent";

// The real constants module reads the app's region configuration at import.
jest.mock("@shared/utils/constants", () => ({
  ESPRM_AGENT_AUTH_SERVICE: "esp.service.agent-auth",
  ESPRM_CAMERA_AGENT_ID_PARAM_NAME: "Agent ID",
  ESPRM_REFRESH_TOKEN_PARAM_TYPE: "esp.param.refresh-token",
}));

const nodeWith = (services: unknown[]): ESPCDFNode => ({ services } as unknown as ESPCDFNode);
const deviceWith = (params: unknown[]): ESPCDFDevice => ({ params } as unknown as ESPCDFDevice);

describe("isCameraAgentId", () => {
  it("accepts what the camera firmware accepts", () => {
    expect(isCameraAgentId("esp_rainmaker_control")).toBe(true);
    expect(isCameraAgentId("a1B2-c3D4")).toBe(true);
  });

  it("refuses ids that are too short, too long or not URL-safe", () => {
    expect(isCameraAgentId("short")).toBe(false);
    expect(isCameraAgentId("a".repeat(64))).toBe(false);
    expect(isCameraAgentId("agent/../other")).toBe(false);
    expect(isCameraAgentId("agent id")).toBe(false);
    expect(isCameraAgentId(undefined)).toBe(false);
  });
});

describe("camera agent params", () => {
  it("finds the Agent ID param and reads its value", () => {
    const param = { name: "Agent ID", value: "my_agent_01" };
    const device = deviceWith([{ name: "Microphone", value: true }, param]);
    expect(findCameraAgentIdParam(device)).toBe(param);
    expect(cameraAgentIdOf(findCameraAgentIdParam(device))).toBe("my_agent_01");
  });

  it("reports no agent for older firmware", () => {
    const device = deviceWith([{ name: "Microphone", value: true }]);
    expect(findCameraAgentIdParam(device)).toBeUndefined();
    expect(cameraAgentIdOf(undefined)).toBe("");
  });

  it("finds the refresh-token param of the agent-auth service only", () => {
    const tokenParam = { name: "Refresh Token", type: "esp.param.refresh-token" };
    const node = nodeWith([
      { type: "esp.service.system", params: [{ name: "Reboot", type: "esp.param.reboot" }] },
      { type: "esp.service.agent-auth", params: [tokenParam] },
    ]);
    expect(findAgentTokenParam(node)).toBe(tokenParam);
    expect(findAgentTokenParam(nodeWith([]))).toBeUndefined();
  });
});

describe("sendAgentTokenToCamera", () => {
  it("writes the agents refresh token to the camera", async () => {
    const setValue = jest.fn().mockResolvedValue(undefined);
    const node = nodeWith([
      { type: "esp.service.agent-auth", params: [{ type: "esp.param.refresh-token", setValue }] },
    ]);
    await sendAgentTokenToCamera(node, "the-refresh-token");
    expect(setValue).toHaveBeenCalledWith("the-refresh-token");
  });

  it("fails for a camera without the service, and when signed out", async () => {
    await expect(sendAgentTokenToCamera(nodeWith([]), "t")).rejects.toMatchObject({
      problem: "no-service",
    });
    const setValue = jest.fn();
    const node = nodeWith([
      { type: "esp.service.agent-auth", params: [{ type: "esp.param.refresh-token", setValue }] },
    ]);
    await expect(sendAgentTokenToCamera(node, null)).rejects.toBeInstanceOf(CameraAgentTokenError);
    expect(setValue).not.toHaveBeenCalled();
  });
});

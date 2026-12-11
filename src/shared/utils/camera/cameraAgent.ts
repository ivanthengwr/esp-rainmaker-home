/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ESPRM_AGENT_AUTH_SERVICE,
  ESPRM_CAMERA_AGENT_ID_PARAM_NAME,
  ESPRM_REFRESH_TOKEN_PARAM_TYPE,
} from "@shared/utils/constants";
import type {
  ESPCDFDevice,
  ESPCDFDeviceParam,
  ESPCDFNode,
  ESPCDFService,
  ESPCDFServiceParam,
} from "@store";

/** What the camera accepts as an agent id: it goes into a URL path as is. */
const CAMERA_AGENT_ID_RE = /^[A-Za-z0-9_-]{8,63}$/;

/** Why the camera could not be given the user's agents sign-in. */
export type CameraAgentTokenProblem = "no-service" | "signed-out";

/** The camera was not given the agents sign-in; `problem` says why. */
export class CameraAgentTokenError extends Error {
  /**
   * Creates the error.
   * @param problem - Why the camera was not given the sign-in.
   */
  constructor(public readonly problem: CameraAgentTokenProblem) {
    super(`CAMERA_AGENT_TOKEN: ${problem}`);
    this.name = "CameraAgentTokenError";
  }
}

/**
 * Whether the camera can take this agent id (letters, digits, `-` and `_`,
 * 8 to 63 characters).
 * @param agentId - Candidate id.
 * @returns True when the camera firmware accepts it.
 */
export function isCameraAgentId(agentId: unknown): agentId is string {
  return typeof agentId === "string" && CAMERA_AGENT_ID_RE.test(agentId);
}

/**
 * The camera's `Agent ID` param. Older firmware has none: the agent is then
 * set on the camera's console and the app shows no agent row.
 * @param device - Camera device.
 * @returns The param, or undefined.
 */
export function findCameraAgentIdParam(
  device: ESPCDFDevice | undefined,
): ESPCDFDeviceParam | undefined {
  return device?.params?.find((param) => param.name === ESPRM_CAMERA_AGENT_ID_PARAM_NAME);
}

/**
 * The agent id the camera reports, or "" when it has none.
 * @param param - The camera's `Agent ID` param.
 * @returns The id in use.
 */
export function cameraAgentIdOf(param: ESPCDFDeviceParam | undefined): string {
  return typeof param?.value === "string" ? param.value : "";
}

/**
 * The write-only refresh-token param of the node's `esp.service.agent-auth`
 * service.
 * @param node - Camera node.
 * @returns The param, or undefined when the node has no such service.
 */
export function findAgentTokenParam(
  node: ESPCDFNode | undefined,
): ESPCDFServiceParam | undefined {
  const services: ESPCDFService[] =
    node?.services ??
    (node as { nodeConfig?: { services?: ESPCDFService[] } } | undefined)?.nodeConfig?.services ??
    [];
  return services
    .find((service) => service.type === ESPRM_AGENT_AUTH_SERVICE)
    ?.params?.find((param) => param.type === ESPRM_REFRESH_TOKEN_PARAM_TYPE);
}

/**
 * Hands the camera the refresh token of the user's agents sign-in; the
 * camera uses it to talk to the agents service as that user. An agent id is
 * of no use to a camera without it, so a camera that cannot be given one is
 * an error.
 * @param node - Camera node.
 * @param refreshToken - The agents refresh token, or null when signed out.
 * @throws CameraAgentTokenError when there is no token or no service to take it.
 */
export async function sendAgentTokenToCamera(
  node: ESPCDFNode | undefined,
  refreshToken: string | null,
): Promise<void> {
  const tokenParam = findAgentTokenParam(node);
  if (!tokenParam) throw new CameraAgentTokenError("no-service");
  if (!refreshToken) throw new CameraAgentTokenError("signed-out");
  await tokenParam.setValue(refreshToken);
}

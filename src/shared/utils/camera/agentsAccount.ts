/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import StorageAdapter from "@native-adaptors/implementations/ESPAsyncStorage";
import { espOauthAdapter } from "@native-adaptors/implementations/ESPOauthAdapter";
import { AGENTS_API_BASE_URL } from "@config/agent.config";
import { getResolvedActiveSdk, getRMSDKConfig } from "@config/sdk.config";
import { isRmneoStackSdkId } from "@config/sdk.identifiers";
import { ESPRM_REFRESH_TOKEN_STORAGE_KEY } from "@shared/utils/constants";

/**
 * The ESP Private Agents account a camera acts as.
 *
 * The agents service takes ESP RainMaker accounts. On the classic RainMaker
 * SDK that is the account the app is signed in to, and its refresh token is
 * used as is. A RainMaker Neo sign-in is a different identity system, whose
 * tokens the agents service does not take: there the user signs in to the
 * agents service once more, in the browser, and that refresh token is kept
 * here, apart from the app's own session.
 */

const AGENTS_REFRESH_TOKEN_KEY = "camera.agents.refreshToken";
const AGENTS_ACCOUNT_NAME_KEY = "camera.agents.accountName";

/** An agent a camera can be pointed at. */
export interface CameraAgentChoice {
  agentId: string;
  name: string;
  /** The user's own agent, or one published for everyone. */
  source: "user" | "template";
}

/** The agents sign-in as the camera screens need it. */
export interface AgentsAccount {
  signedIn: boolean;
  /** Email or user name, when known. */
  name: string;
  /** True when the app's own sign-in is the agents sign-in (classic SDK). */
  usesAppSignIn: boolean;
}

/** The stored sign-in no longer works: the user has to sign in again. */
export class AgentsSignInExpiredError extends Error {
  /** Creates the error. */
  constructor() {
    super("AGENTS_SIGN_IN_EXPIRED");
    this.name = "AgentsSignInExpiredError";
  }
}

let cachedAccess: { token: string; refreshToken: string; expiresAt: number } | null = null;

/**
 * Whether the app's own sign-in doubles as the agents sign-in.
 * @returns True on the classic RainMaker SDK, false on RainMaker Neo.
 */
export function agentsUseAppSignIn(): boolean {
  return !isRmneoStackSdkId(getResolvedActiveSdk());
}

/**
 * The refresh token the camera is to act with.
 * @returns The token, or null when nobody is signed in to the agents service.
 */
export async function getAgentsRefreshToken(): Promise<string | null> {
  const key = agentsUseAppSignIn() ? ESPRM_REFRESH_TOKEN_STORAGE_KEY : AGENTS_REFRESH_TOKEN_KEY;
  return (await StorageAdapter.getItem(key)) || null;
}

/**
 * Who is signed in to the agents service.
 * @returns The account state.
 */
export async function getAgentsAccount(): Promise<AgentsAccount> {
  const usesAppSignIn = agentsUseAppSignIn();
  const signedIn = !!(await getAgentsRefreshToken());
  const name = usesAppSignIn ? "" : (await StorageAdapter.getItem(AGENTS_ACCOUNT_NAME_KEY)) || "";
  return { signedIn, name: signedIn ? name : "", usesAppSignIn };
}

/**
 * The `email` (or user name) claim of an ID token. Display only: the token is
 * not verified here.
 * @param idToken - JWT from the token endpoint.
 * @returns The name, or "".
 */
export function accountNameFromIdToken(idToken: unknown): string {
  if (typeof idToken !== "string") return "";
  const parts = idToken.split(".");
  if (parts.length !== 3) return "";
  try {
    let base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4 !== 0) base64 += "=";
    const payload = JSON.parse(atob(base64)) as Record<string, unknown>;
    const name = payload.email ?? payload["cognito:username"];
    return typeof name === "string" ? name : "";
  } catch {
    return "";
  }
}

/**
 * Signs the user in to the agents service in the browser (the ESP RainMaker
 * sign-in page: email and password, or Google, GitHub, Apple) and keeps the
 * refresh token for the cameras. The app's own session is not touched.
 * @returns The account now signed in.
 * @throws When the sign-in is cancelled or fails, or is not configured.
 */
export async function signInToAgents(): Promise<AgentsAccount> {
  const { authUrl, clientId, redirectUrl } = getRMSDKConfig() as {
    authUrl?: string;
    clientId?: string;
    redirectUrl?: string;
  };
  if (!authUrl || !clientId || !redirectUrl) {
    throw new Error("AGENTS_SIGN_IN_NOT_CONFIGURED");
  }
  const base = authUrl.replace(/\/+$/, "");
  const query = new URLSearchParams({
    redirect_uri: redirectUrl,
    client_id: clientId,
    response_type: "code",
  });
  const code = await espOauthAdapter.getOauthCode(`${base}/authorize?${query.toString()}`);

  const response = await fetch(`${base}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: redirectUrl,
    }).toString(),
  });
  const tokens = (response.ok ? await response.json() : null) as {
    access_token?: string;
    id_token?: string;
    refresh_token?: string;
  } | null;
  if (!tokens?.refresh_token) {
    throw new Error(`AGENTS_SIGN_IN_FAILED: ${response.status}`);
  }
  const name = accountNameFromIdToken(tokens.id_token);
  await StorageAdapter.setItem(AGENTS_REFRESH_TOKEN_KEY, tokens.refresh_token);
  await StorageAdapter.setItem(AGENTS_ACCOUNT_NAME_KEY, name);
  cachedAccess = null;
  return { signedIn: true, name, usesAppSignIn: false };
}

/**
 * Stops waiting for a browser sign-in the user walked away from (the browser
 * tab was closed without finishing). A redirect that still arrives later is
 * accepted as usual.
 */
export function abandonAgentsSignIn(): void {
  espOauthAdapter.stopWaitingForBrowser();
}

/**
 * Forgets the agents sign-in kept for the cameras. A camera that was already
 * given the token keeps working until its token is replaced or lapses.
 */
export async function signOutOfAgents(): Promise<void> {
  cachedAccess = null;
  await StorageAdapter.removeItem(AGENTS_REFRESH_TOKEN_KEY);
  await StorageAdapter.removeItem(AGENTS_ACCOUNT_NAME_KEY);
}

/**
 * A short-lived access token for the agents service, from the refresh token
 * (the same exchange the camera does).
 * @param refreshToken - The stored refresh token.
 * @returns The access token.
 * @throws AgentsSignInExpiredError when the service refuses the refresh token.
 */
async function getAgentsAccessToken(refreshToken: string): Promise<string> {
  if (
    cachedAccess &&
    cachedAccess.refreshToken === refreshToken &&
    cachedAccess.expiresAt > Date.now() + 60_000
  ) {
    return cachedAccess.token;
  }
  const response = await fetch(`${AGENTS_API_BASE_URL}/user/auth/tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new AgentsSignInExpiredError();
  }
  const body = (response.ok ? await response.json() : null) as {
    access_token?: string;
    expires_in?: number;
  } | null;
  if (!body?.access_token) {
    throw new Error(`AGENTS_TOKEN_EXCHANGE_FAILED: ${response.status}`);
  }
  cachedAccess = {
    token: body.access_token,
    refreshToken,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  };
  return body.access_token;
}

/**
 * Reads one agent list of the agents service.
 * @param path - `/user/agents` or `/user/agents/templates`.
 * @param accessToken - Bearer token.
 * @param source - Where the agents come from.
 * @returns The agents; an empty list when the request fails.
 */
async function fetchAgentList(
  path: string,
  accessToken: string,
  source: CameraAgentChoice["source"],
): Promise<CameraAgentChoice[]> {
  const response = await fetch(`${AGENTS_API_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`AGENTS_LIST_FAILED: ${response.status}`);
  const body = (await response.json()) as unknown;
  const list = Array.isArray(body) ? body : (body as { agents?: unknown[] })?.agents;
  if (!Array.isArray(list)) return [];
  const agents: CameraAgentChoice[] = [];
  for (const item of list as { agentId?: unknown; name?: unknown }[]) {
    if (typeof item?.agentId !== "string" || !item.agentId) continue;
    agents.push({
      agentId: item.agentId,
      name: typeof item.name === "string" && item.name ? item.name : item.agentId,
      source,
    });
  }
  return agents;
}

/**
 * The agents the signed-in user can point a camera at: their own first, then
 * the public ones.
 * @returns The list.
 * @throws AgentsSignInExpiredError when nobody is signed in or the sign-in lapsed.
 */
export async function listAgentsForCamera(): Promise<CameraAgentChoice[]> {
  const refreshToken = await getAgentsRefreshToken();
  if (!refreshToken) throw new AgentsSignInExpiredError();
  const accessToken = await getAgentsAccessToken(refreshToken);
  const [own, templates] = await Promise.all([
    fetchAgentList("/user/agents", accessToken, "user"),
    // The public list is a convenience: without it the user's own still show.
    fetchAgentList("/user/agents/templates", accessToken, "template").catch(
      () => [] as CameraAgentChoice[],
    ),
  ]);
  const seen = new Set(own.map((agent) => agent.agentId));
  return [...own, ...templates.filter((agent) => !seen.has(agent.agentId))];
}

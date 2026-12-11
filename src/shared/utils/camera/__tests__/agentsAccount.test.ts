/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AgentsSignInExpiredError,
  accountNameFromIdToken,
  getAgentsAccount,
  getAgentsRefreshToken,
  listAgentsForCamera,
  signInToAgents,
  signOutOfAgents,
} from "../agentsAccount";

const mockStore = new Map<string, string>();
jest.mock("@native-adaptors/implementations/ESPAsyncStorage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockStore.set(key, value),
    removeItem: async (key: string) => void mockStore.delete(key),
  },
}));
const mockGetOauthCode = jest.fn();
jest.mock("@native-adaptors/implementations/ESPOauthAdapter", () => ({
  espOauthAdapter: { getOauthCode: (url: string) => mockGetOauthCode(url) },
}));
jest.mock("@config/agent.config", () => ({ AGENTS_API_BASE_URL: "https://agents.example" }));
let mockSdk = "neo";
jest.mock("@config/sdk.config", () => ({
  getResolvedActiveSdk: () => mockSdk,
  getRMSDKConfig: () => ({
    authUrl: "https://auth.example/",
    clientId: "client-1",
    redirectUrl: "app://host/success",
  }),
}));
jest.mock("@config/sdk.identifiers", () => ({ isRmneoStackSdkId: (id: string) => id === "neo" }));
// The real constants module reads the app's region configuration at import.
jest.mock("@shared/utils/constants", () => ({
  ESPRM_REFRESH_TOKEN_STORAGE_KEY: "com.esprmbase.refreshToken",
}));

const jwt = (payload: object) =>
  `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const mockFetch = jest.fn();

beforeEach(() => {
  mockStore.clear();
  mockSdk = "neo";
  mockFetch.mockReset();
  mockGetOauthCode.mockReset();
  global.fetch = mockFetch as unknown as typeof fetch;
});

describe("accountNameFromIdToken", () => {
  it("reads the email, else the user name", () => {
    expect(accountNameFromIdToken(jwt({ email: "a@b.c" }))).toBe("a@b.c");
    expect(accountNameFromIdToken(jwt({ "cognito:username": "user1" }))).toBe("user1");
  });

  it("gives nothing for anything that is not a token", () => {
    expect(accountNameFromIdToken("not-a-token")).toBe("");
    expect(accountNameFromIdToken("a.!!!.c")).toBe("");
    expect(accountNameFromIdToken(undefined)).toBe("");
  });
});

describe("agents sign-in", () => {
  it("exchanges the browser's code and keeps the refresh token apart from the app session", async () => {
    mockGetOauthCode.mockResolvedValue("the-code");
    mockFetch.mockResolvedValue(
      json(200, { refresh_token: "agents-refresh", id_token: jwt({ email: "a@b.c" }) }),
    );
    await expect(signInToAgents()).resolves.toMatchObject({ signedIn: true, name: "a@b.c" });

    expect(mockGetOauthCode.mock.calls[0][0]).toBe(
      "https://auth.example/authorize?redirect_uri=app%3A%2F%2Fhost%2Fsuccess&client_id=client-1&response_type=code",
    );
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://auth.example/token");
    expect(init.body).toContain("grant_type=authorization_code");
    expect(init.body).toContain("code=the-code");
    expect(await getAgentsRefreshToken()).toBe("agents-refresh");
    expect(mockStore.has("com.esprmbase.refreshToken")).toBe(false);

    await signOutOfAgents();
    await expect(getAgentsAccount()).resolves.toMatchObject({ signedIn: false, name: "" });
  });

  it("fails when the token endpoint gives no refresh token", async () => {
    mockGetOauthCode.mockResolvedValue("the-code");
    mockFetch.mockResolvedValue(json(400, { error: "invalid_grant" }));
    await expect(signInToAgents()).rejects.toThrow("AGENTS_SIGN_IN_FAILED");
    expect(await getAgentsRefreshToken()).toBeNull();
  });

  it("uses the app's own sign-in on the classic SDK", async () => {
    mockSdk = "classic";
    mockStore.set("com.esprmbase.refreshToken", "app-refresh");
    expect(await getAgentsRefreshToken()).toBe("app-refresh");
    await expect(getAgentsAccount()).resolves.toMatchObject({ signedIn: true, usesAppSignIn: true });
  });
});

describe("listAgentsForCamera", () => {
  it("asks for sign-in when nobody is signed in or the service refuses the token", async () => {
    await expect(listAgentsForCamera()).rejects.toBeInstanceOf(AgentsSignInExpiredError);
    mockStore.set("camera.agents.refreshToken", "stale");
    mockFetch.mockResolvedValue(json(401, {}));
    await expect(listAgentsForCamera()).rejects.toBeInstanceOf(AgentsSignInExpiredError);
  });

  it("lists the user's agents first, then the public ones, without duplicates", async () => {
    mockStore.set("camera.agents.refreshToken", "good");
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/user/auth/tokens")) return json(200, { access_token: "acc", expires_in: 3600 });
      if (url.endsWith("/user/agents")) {
        return json(200, { agents: [{ agentId: "mine_0001", name: "Mine" }, { name: "no id" }] });
      }
      return json(200, [{ agentId: "mine_0001", name: "Mine" }, { agentId: "public_01" }]);
    });
    await expect(listAgentsForCamera()).resolves.toEqual([
      { agentId: "mine_0001", name: "Mine", source: "user" },
      { agentId: "public_01", name: "public_01", source: "template" },
    ]);
    const listCall = mockFetch.mock.calls.find(([url]) => String(url).endsWith("/user/agents"));
    expect(listCall?.[1].headers.Authorization).toBe("Bearer acc");
  });
});

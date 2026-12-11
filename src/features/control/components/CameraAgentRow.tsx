/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Bot, Check, ChevronRight, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { observer } from "mobx-react-lite";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useToast } from "@shared/hooks/useToast";
import { cameraRadius, cameraTheme as c } from "@shared/theme/cameraTheme";
import {
  AgentsSignInExpiredError,
  abandonAgentsSignIn,
  getAgentsAccount,
  getAgentsRefreshToken,
  listAgentsForCamera,
  signInToAgents,
  signOutOfAgents,
} from "@shared/utils/camera/agentsAccount";
import type { AgentsAccount, CameraAgentChoice } from "@shared/utils/camera/agentsAccount";
import {
  cameraAgentIdOf,
  findCameraAgentIdParam,
  isCameraAgentId,
  sendAgentTokenToCamera,
} from "@shared/utils/camera/cameraAgent";
import { testProps } from "@shared/utils/testProps";
import type { ESPCDFDevice, ESPCDFNode } from "@store";

/** Props for the camera's agent row. */
export interface CameraAgentRowProps {
  /** Camera node (carries the agent-auth service). */
  node: ESPCDFNode;
  /** Camera device (carries the `Agent ID` param). */
  device: ESPCDFDevice;
}

/** How long after the app is back in front a browser sign-in counts as given up. */
const SIGN_IN_RETURN_GRACE_MS = 2500;

/**
 * Settings-style row naming the agent the camera sends its pictures to, with
 * a sheet to sign in to ESP Private Agents and pick one of the user's agents.
 * Picking one hands the camera that sign-in and the agent id, so nothing has
 * to be typed on the camera's console. Renders nothing for firmware without
 * an `Agent ID` param.
 * @param props - Row props.
 * @returns The row and its sheet, or null.
 */
const CameraAgentRow: React.FC<CameraAgentRowProps> = ({ node, device }) => {
  const { t } = useTranslation();
  const toast = useToast();
  const insets = useSafeAreaInsets();

  const agentIdParam = findCameraAgentIdParam(device);
  const agentId = cameraAgentIdOf(agentIdParam);
  const hasAgent = agentId !== "";

  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState<AgentsAccount | null>(null);
  const [agents, setAgents] = useState<CameraAgentChoice[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** The stored sign-in was refused: say so above the sign-in button. */
  const [expired, setExpired] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const signingInRef = useRef(false);
  /** Agent id being written ("" while the agent is being removed). */
  const [saving, setSaving] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const current = await getAgentsAccount();
      setAccount(current);
      if (!current.signedIn) {
        setAgents(null);
        return;
      }
      const all = await listAgentsForCamera();
      setAgents(all.filter((agent) => isCameraAgentId(agent.agentId)));
      setExpired(false);
    } catch (err) {
      if (err instanceof AgentsSignInExpiredError) {
        // A sign-in kept for the cameras that no longer works is dropped, so
        // the sheet offers to sign in again. The app's own is left alone.
        const current = await getAgentsAccount();
        if (!current.usesAppSignIn) await signOutOfAgents();
        setAccount({ ...current, signedIn: false, name: "" });
        setAgents(null);
        setExpired(true);
      } else {
        if (__DEV__) console.log("[Camera] agent list failed:", err);
        setLoadFailed(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // The camera reports an id; the list turns it into the agent's name.
  useEffect(() => {
    if (hasAgent && agents === null) void refresh();
    // Once per mount: a failed load must not loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAgent]);

  // A browser tab closed without signing in never answers: stop the spinner
  // shortly after the app is back in front.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || !signingInRef.current) return;
      setTimeout(() => {
        if (!signingInRef.current) return;
        signingInRef.current = false;
        setSigningIn(false);
        abandonAgentsSignIn();
      }, SIGN_IN_RETURN_GRACE_MS);
    });
    return () => sub.remove();
  }, []);

  const handleOpen = useCallback(() => {
    setOpen(true);
    void refresh();
  }, [refresh]);

  const handleSignIn = useCallback(async () => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    setSigningIn(true);
    try {
      setAccount(await signInToAgents());
      setExpired(false);
      signingInRef.current = false;
      setSigningIn(false);
      await refresh();
    } catch (err) {
      // Also reached when the user closes the browser: only a sign-in still
      // being waited for is worth an error.
      if (__DEV__) console.log("[Camera] agents sign-in failed:", err);
      if (signingInRef.current) {
        toast.showError(
          t("layout.shared.errorHeader") || "Error",
          t("device.camera.agent.errors.signInFailed"),
        );
      }
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  }, [refresh, toast, t]);

  const handleSignOut = useCallback(async () => {
    await signOutOfAgents();
    setAgents(null);
    setExpired(false);
    setAccount(await getAgentsAccount());
  }, []);

  const handlePick = useCallback(
    async (next: string, name: string) => {
      if (!agentIdParam || saving !== null) return;
      if (next === agentId) {
        setOpen(false);
        return;
      }
      setSaving(next);
      try {
        // The camera acts as the signed-in user: it needs their token before
        // an agent id is of any use to it.
        if (next !== "") await sendAgentTokenToCamera(node, await getAgentsRefreshToken());
        await agentIdParam.setValue(next);
        setOpen(false);
        toast.showSuccess(
          next === ""
            ? t("device.camera.agent.removed")
            : t("device.camera.agent.set", { name }),
        );
      } catch (err) {
        if (__DEV__) console.log("[Camera] agent change failed:", err);
        toast.showError(
          t("layout.shared.errorHeader") || "Error",
          t("device.camera.agent.errors.setFailed"),
        );
      } finally {
        setSaving(null);
      }
    },
    [agentIdParam, agentId, saving, node, toast, t],
  );

  if (!agentIdParam) return null;

  const currentName = agents?.find((agent) => agent.agentId === agentId)?.name || agentId;
  const signedIn = !!account?.signedIn;

  let content: React.ReactNode;
  if (!account || (loading && !agents)) {
    content = (
      <View style={styles.state}>
        <ActivityIndicator color={c.accentText} />
      </View>
    );
  } else if (!signedIn) {
    content = (
      <View style={styles.state}>
        <Text style={styles.stateHint}>
          {account.usesAppSignIn
            ? t("device.camera.agent.appSignInNeeded")
            : expired
              ? t("device.camera.agent.signInExpired")
              : t("device.camera.agent.signInHint")}
        </Text>
        {!account.usesAppSignIn && (
          <Pressable
            style={[styles.primaryButton, signingIn && styles.primaryButtonBusy]}
            disabled={signingIn}
            onPress={() => void handleSignIn()}
            {...testProps("button_camera_agent_sign_in")}
          >
            {signingIn ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryButtonLabel}>{t("device.camera.agent.signIn")}</Text>
            )}
          </Pressable>
        )}
      </View>
    );
  } else if (loadFailed) {
    content = (
      <View style={styles.state}>
        <Text style={styles.stateTitle}>{t("device.camera.agent.errors.loadFailed")}</Text>
        <Pressable
          style={styles.textButton}
          onPress={() => void refresh()}
          {...testProps("button_camera_agent_retry")}
        >
          <Text style={styles.textButtonLabel}>{t("device.camera.agent.retry")}</Text>
        </Pressable>
      </View>
    );
  } else if (!agents?.length) {
    content = (
      <View style={styles.state}>
        <Text style={styles.stateTitle}>{t("device.camera.agent.empty")}</Text>
        <Text style={styles.stateHint}>{t("device.camera.agent.emptyHint")}</Text>
      </View>
    );
  } else {
    content = (
      <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
        {agents.map((agent) => (
          <Pressable
            key={`${agent.source}:${agent.agentId}`}
            style={({ pressed }) => [styles.option, pressed && styles.rowPressed]}
            disabled={saving !== null}
            onPress={() => void handlePick(agent.agentId, agent.name)}
            {...testProps(`option_camera_agent_${agent.agentId}`)}
          >
            <View style={styles.text}>
              <Text style={styles.title} numberOfLines={1}>
                {agent.name}
              </Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {agent.source === "user"
                  ? t("device.camera.agent.sources.user")
                  : t("device.camera.agent.sources.template")}
              </Text>
            </View>
            {saving === agent.agentId ? (
              <ActivityIndicator size="small" color={c.accentText} />
            ) : agent.agentId === agentId ? (
              <Check size={18} color={c.accentText} />
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    );
  }

  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        onPress={handleOpen}
        accessibilityRole="button"
        {...testProps("row_camera_agent")}
      >
        <View style={[styles.icon, hasAgent && styles.iconOn]}>
          <Bot size={18} color={hasAgent ? "#FFFFFF" : c.textSecondary} />
        </View>
        <View style={styles.text}>
          <Text style={styles.title}>{t("device.camera.agent.title")}</Text>
          <Text style={styles.subtitle} numberOfLines={2} {...testProps("text_camera_agent")}>
            {hasAgent ? currentName : t("device.camera.agent.subtitleNone")}
          </Text>
        </View>
        <ChevronRight size={18} color={c.textTertiary} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
        {...testProps("modal_camera_agent")}
      >
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{t("device.camera.agent.sheetTitle")}</Text>
            <Pressable
              style={styles.closeButton}
              onPress={() => setOpen(false)}
              hitSlop={8}
              {...testProps("button_close_camera_agent")}
            >
              <X size={18} color={c.text} />
            </Pressable>
          </View>
          <Text style={styles.sheetCaption}>{t("device.camera.agent.sheetCaption")}</Text>

          {content}

          {signedIn && account && !account.usesAppSignIn && (
            <View style={styles.accountRow}>
              <Text style={styles.accountName} numberOfLines={1}>
                {account.name
                  ? t("device.camera.agent.signedInAs", { name: account.name })
                  : t("device.camera.agent.signedIn")}
              </Text>
              <Pressable
                onPress={() => void handleSignOut()}
                hitSlop={8}
                {...testProps("button_camera_agent_sign_out")}
              >
                <Text style={styles.textButtonLabel}>{t("device.camera.agent.signOut")}</Text>
              </Pressable>
            </View>
          )}

          {hasAgent && (
            <Pressable
              style={styles.remove}
              disabled={saving !== null}
              onPress={() => void handlePick("", "")}
              {...testProps("button_remove_camera_agent")}
            >
              {saving === "" ? (
                <ActivityIndicator size="small" color={c.danger} />
              ) : (
                <Text style={styles.removeLabel}>{t("device.camera.agent.remove")}</Text>
              )}
            </Pressable>
          )}
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  rowPressed: {
    backgroundColor: c.surfaceHigh,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  iconOn: {
    backgroundColor: c.aiTo,
  },
  text: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
  subtitle: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 16,
    color: c.textSecondary,
  },
  scrim: {
    flex: 1,
    backgroundColor: c.scrim,
  },
  sheet: {
    maxHeight: "75%",
    paddingTop: 16,
    paddingHorizontal: 16,
    borderTopLeftRadius: cameraRadius.card,
    borderTopRightRadius: cameraRadius.card,
    backgroundColor: c.surface,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: c.text,
  },
  sheetCaption: {
    marginTop: 6,
    marginBottom: 8,
    fontSize: 13,
    lineHeight: 18,
    color: c.textSecondary,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceRaised,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    paddingBottom: 4,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.hairline,
  },
  state: {
    paddingVertical: 28,
    alignItems: "center",
  },
  stateTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
  stateHint: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    color: c.textSecondary,
  },
  primaryButton: {
    marginTop: 16,
    minWidth: 200,
    height: 46,
    paddingHorizontal: 22,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.accent,
  },
  primaryButtonBusy: {
    opacity: 0.7,
  },
  primaryButtonLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  textButton: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  textButtonLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: c.accentText,
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairline,
  },
  accountName: {
    flex: 1,
    fontSize: 13,
    color: c.textSecondary,
  },
  remove: {
    marginTop: 10,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  removeLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: c.danger,
  },
});

export default observer(CameraAgentRow);

/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Platform, NativeModules } from "react-native";

const LOG_PREFIX = "[WifiNetworkBinding]";

/**
 * Native module (Android only) that binds the app process to the Wi-Fi
 * network so WebRTC's UDP sockets use the Wi-Fi interface instead of the
 * default route. Android keeps the default route on cellular whenever the
 * Wi-Fi network has no validated internet (camera-on-LAN-without-internet,
 * IoT VLANs), which silently breaks local ICE — packets to 192.168.x.x leave
 * via rmnet and vanish. `react-native-webrtc` exposes no interface selection,
 * so binding the process is the only lever.
 *
 * Both calls are best-effort: they no-op on iOS, when the native module is
 * absent (e.g. an old binary running new JS), and when no Wi-Fi network is
 * currently available (e.g. the phone itself is the hotspot — the softAP
 * interface is not a bindable Network on Android).
 */
interface ESPNetworkBindingModuleType {
  bindToWifi(timeoutMs: number): Promise<boolean>;
  unbind(): Promise<boolean>;
}

const nativeModule: ESPNetworkBindingModuleType | undefined =
  NativeModules.ESPNetworkBindingModule;

/** Max wait for ConnectivityManager to hand us a Wi-Fi network. */
const BIND_TIMEOUT_MS = 2000;

/**
 * Binds the app process to the current Wi-Fi network (Android).
 * @returns True when a Wi-Fi network was found and bound; false otherwise.
 */
export async function bindProcessToWifi(): Promise<boolean> {
  if (Platform.OS !== "android" || !nativeModule) return false;
  try {
    const bound = await nativeModule.bindToWifi(BIND_TIMEOUT_MS);
    if (__DEV__) console.log(`${LOG_PREFIX} bindToWifi → ${bound}`);
    return bound;
  } catch (err) {
    if (__DEV__) console.log(`${LOG_PREFIX} bindToWifi failed`, err);
    return false;
  }
}

/**
 * Removes any process network binding, restoring the system default route.
 * Safe to call when nothing is bound.
 */
export function unbindProcessFromNetwork(): void {
  if (Platform.OS !== "android" || !nativeModule) return;
  nativeModule.unbind().catch((err: unknown) => {
    if (__DEV__) console.log(`${LOG_PREFIX} unbind failed`, err);
  });
}

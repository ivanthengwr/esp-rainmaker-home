/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazyOptionalComponent } from "@shared/utils/lazyOptionalComponent";
import type { CloudVideoPlayerProps } from "./CloudVideoPlayerView";

export type { CloudVideoPlayerProps } from "./CloudVideoPlayerView";

/**
 * Cloud recording player, loaded on first render. The implementation imports
 * `expo-video`, whose native module throws at import time on a build that
 * predates it; a static import would then remove every screen that references
 * this component (the whole `(control)` route group) from the router.
 */
const CloudVideoPlayer = lazyOptionalComponent<CloudVideoPlayerProps>(
  () => import("./CloudVideoPlayerView"),
  "CloudVideoPlayer",
);

export default CloudVideoPlayer;

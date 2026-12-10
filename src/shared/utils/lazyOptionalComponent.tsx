/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense } from "react";

/**
 * Wraps a component whose module may fail to load, for example because it
 * imports a native module that the installed build does not ship. The module
 * is loaded on first render instead of at import time, so a throwing import
 * cannot take down the screens that statically reference the component. In
 * development expo-router drops every route whose file fails to evaluate, so
 * one missing native module otherwise removes a whole route group
 * ("Unmatched Route" for every control screen).
 *
 * Metro reports a module whose factory threw as an exports object without a
 * default export rather than as a rejected import, so both cases are handled.
 * @param load - Dynamic import of the module whose default export is the component
 * @param label - Name used in the warning when the module cannot be loaded
 * @returns Component that renders the loaded component, or nothing if it failed to load
 */
export function lazyOptionalComponent<P extends object>(
  load: () => Promise<{ default: React.ComponentType<P> }>,
  label: string,
): React.FC<P> {
  const Unavailable: React.ComponentType<P> = () => null;
  const Lazy = React.lazy(async () => {
    let loaded: { default?: React.ComponentType<P> } | undefined;
    try {
      loaded = await load();
    } catch (error) {
      console.warn(`[lazyOptionalComponent] ${label} failed to load:`, error);
    }
    if (loaded?.default == null) {
      console.warn(
        `[lazyOptionalComponent] ${label} is unavailable; rendering nothing. ` +
          "The installed app is probably missing a native module this component needs.",
      );
      return { default: Unavailable };
    }
    return { default: loaded.default };
  });
  const Wrapped: React.FC<P> = (props) => (
    <Suspense fallback={null}>
      <Lazy {...props} />
    </Suspense>
  );
  Wrapped.displayName = `LazyOptional(${label})`;
  return Wrapped;
}

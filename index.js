// SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
//
// SPDX-License-Identifier: Apache-2.0

// App entry. Polyfills must run before expo-router/entry: in release builds the
// router evaluates group layouts such as app/(automation)/_layout.tsx before the
// root app/_layout.tsx, and their imports reach crypto-js, which captures
// `global.crypto` once at load time. Loading it before
// react-native-get-random-values installs `global.crypto` leaves crypto-js
// without a random source ("Native crypto module could not be used to get
// secure random number"), which breaks every AWS SDK call (camera streaming).
import "./src/polyfills/init";
import "expo-router/entry";

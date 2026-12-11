# Camera features (this fork)

This fork of ESP RainMaker Home adds screens and plumbing for a RainMaker Neo camera that
records to its own SD card. Upstream already has the live view with two-way audio; the
additions here need a camera that speaks the same protocol (the ESP32-P4X-EYE camera firmware
this fork was written for; see its `docs/protocol.md`).

## What is added

- **Recordings on the camera's SD card**: list, play over the live connection (or a
  playback-only session when not streaming), download and share as MP4, delete.
- **Photos**: take on the camera, browse thumbnails, open, save, delete.
- **Cloud copies**: ask the camera to copy a photo or recording to the deployment's file
  storage, and browse those copies with the camera switched off.
- **Face or gesture alerts**: a switch for on-device detection, a card with the latest alert,
  its picture and the description the camera attached.
- **Agent picker**: sign in to ESP Private Agents and choose which of your agents describes
  the camera's pictures; the app hands the camera that sign-in and the agent id.
- **Phone camera feed**: send the phone's camera to the camera's screen (two-way video).
- **Camera microphone switch**, a redesigned control dock and fullscreen player.

## How the pieces are found

- The camera panel appears for a device of type `esp.device.camera`; streaming needs its
  `esp.param.channel` parameter. The extra controls appear when the device has the matching
  parameters (`Recordings`, `Photos`, `GestureDetect`, `Microphone`, `Agent ID`).
- Recordings, photos and alerts are driven over a WebRTC data channel named `rec`, and over
  the camera's LAN file server when the phone is on the same network.
- **Cloud storage location.** The app needs the bucket, its region and the key prefix. It
  takes them from the deployment configuration when that names a bucket (a scanned
  deployment's `FilesBucketName`, or `RMNEO_FILES_BUCKET` at build time). Otherwise it reads
  the camera's hidden `CloudFiles` parameter, `bucket=<name>;region=<region>;prefix=<prefix>`,
  which the camera fills in from its own deployment. The value is validated before use
  (`src/shared/utils/camera/cloudFilesParam.ts`).
- **Agent.** The "AI agent" row appears when the camera has an `Agent ID` parameter. Picking
  an agent writes the agents refresh token to the node's `esp.service.agent-auth` service and
  then the agent's id to `Agent ID` (`src/shared/utils/camera/cameraAgent.ts`).
- **Agents sign-in.** The agents service takes ESP RainMaker accounts. With the classic SDK
  that is the app's own sign-in. A RainMaker Neo sign-in is a different identity system
  (upstream switches its agent features off there), so on Neo the sheet has its own
  "Sign in to ESP Private Agents": the hosted sign-in page (`THIRD_PARTY_AUTH_AUTH_URL`,
  `THIRD_PARTY_AUTH_CLIENT_ID`, `THIRD_PARTY_AUTH_REDIRECT_URL`) through the existing native
  OAuth module. That refresh token is kept apart from the app session and is used only to
  list the user's agents and to hand to cameras (`src/shared/utils/camera/agentsAccount.ts`).
- Credentials for the bucket and for KVS come from the deployment's assumed-roles API for
  that node; nothing is stored in the app.

## Build flags

`.env.global.example` adds `ENABLE_CAMERA_RECORDING` and `ENABLE_CAMERA_GESTURE_ALERTS` (both
on unless set to `false`), and the optional `RMNEO_FILES_BUCKET` / `RMNEO_FILES_PREFIX`.

## Android

- `MODIFY_AUDIO_SETTINGS` lets the call go into communication mode on the loudspeaker, which
  the platform echo canceller needs.
- `BaselineH264EncoderFactory` pins the phone's encoder to Baseline H.264 for the camera's
  software decoder; `ESPNetworkBindingModule` binds LAN requests to Wi-Fi when mobile data is
  also up.
- New native modules (`expo-video`, `expo-sharing`) mean this needs its own build; it cannot
  be delivered as an update to the store app.

## Building an APK of this fork

Sign it with your own key and give it its own application id, so it installs beside the
store app. Nothing below goes into the repository: `.env*` files and keystores are ignored.

1. Node 22.22.3 and `npm ci`.
2. `cp .env.global.example .env.global`, then set in `.env.global`:
   - `ANDROID_APP_APPLICATION_ID` to an id of your own and `APP_NAME` to a name of your own;
   - `ENABLE_NOTIFICATIONS=false` and `ENABLE_NATIVE_GOOGLE_SIGN_IN=false` (both need
     Firebase / Google project files registered for the application id);
   - `ANDROID_KEYSTORE_FILE` (relative to `android/app/`), `ANDROID_KEYSTORE_PASSWORD`,
     `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` for a keystore you made with `keytool`.
3. `npm run build:android:global`. The APK is under
   `android/app/build/outputs/apk/global/release/`.
4. The build step rewrites a few tracked files under `android/` with the values from your
   env file. Put them back before committing: `git checkout -- android`.

The example file already points at the public ESP RainMaker deployments. If the store app is
on the same phone, both answer the `rainmaker://` sign-in redirect: Android asks which one to
open after a Google or Apple sign-in; email and password sign-in is not affected.

## Not covered

- iOS has not been tested with these additions.
- A build of this fork under its own application id has no push notifications: alerts show
  inside the app.

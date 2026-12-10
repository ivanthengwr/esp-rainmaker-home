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
- **Phone camera feed**: send the phone's camera to the camera's screen (two-way video).
- **Camera microphone switch**, a redesigned control dock and fullscreen player.

## How the pieces are found

- The camera panel appears for a device of type `esp.device.camera`; streaming needs its
  `esp.param.channel` parameter. The extra controls appear when the device has the matching
  parameters (`Recordings`, `Photos`, `GestureDetect`, `Microphone`).
- Recordings, photos and alerts are driven over a WebRTC data channel named `rec`, and over
  the camera's LAN file server when the phone is on the same network.
- **Cloud storage location.** The app needs the bucket, its region and the key prefix. It
  takes them from the deployment configuration when that names a bucket (a scanned
  deployment's `FilesBucketName`, or `RMNEO_FILES_BUCKET` at build time). Otherwise it reads
  the camera's hidden `CloudFiles` parameter, `bucket=<name>;region=<region>;prefix=<prefix>`,
  which the camera fills in from its own deployment. The value is validated before use
  (`src/shared/utils/camera/cloudFilesParam.ts`).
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

## Not covered

- iOS has not been tested with these additions.
- A build of this fork under its own application id has no push notifications: alerts show
  inside the app.

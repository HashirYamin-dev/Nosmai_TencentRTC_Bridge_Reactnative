# Nosmai × Tencent RTC Live for React Native

Livestream **Nosmai** beauty filters, AR effects and virtual backgrounds through **Tencent RTC (TRTC)** from a React
Native app. A broadcaster's camera is processed by Nosmai on the GPU and published to a TRTC room; viewers join the same
room and see the processed video. **Android and iOS both work and are tested on devices.**

- **`packages/react-native-nosmai-tencent-live`**: the library. Its
  [README](packages/react-native-nosmai-tencent-live/README.md) is the API reference.
- **Root app**: an example app (Home, Host, Viewer) that uses the library.

It uses the same architecture as the Nosmai × Zoom Live React Native bridge: JavaScript is the control plane
(validation, state machines, UI) and the native module owns the TRTC session and the frame pipeline, so video frames never
cross into JavaScript.

## How it works

```
HOST
 Camera ─► Nosmai (beauty / filter / AR, GPU) ─► NosmaiCameraView (what the host sees)
                  │ processed GL texture, 720x1280 @ 30 fps
                  ▼
        Bridge (native): FrameForwarder
          Android: GPU copy into app-owned textures (CPU I420 fallback) · iOS: CVPixelBuffer, no conversion
          even pacing, optional thermal cap
                  ▼
        TRTC custom video capture ─► Tencent RTC room
        (Android: GPU texture copy, CPU I420 fallback · iOS: Nosmai's CVPixelBuffer handed over as is)

VIEWER
 TRTC room ─► broadcaster's video ─► TXCloudVideoView ─► <NosmaiLiveViewerView />
```

## Requirements

| | |
|---|---|
| React Native | 0.81+ (tested on 0.81.5, new architecture on) |
| Node | 20+ |
| Android | minSdk 24, JDK 17, Android SDK 36. The example builds `arm64-v8a` only (`reactNativeArchitectures` in `android/gradle.properties`) |
| iOS | iOS 15.1+, a recent Xcode, CocoaPods, a real iPhone (only tested on devices) |
| Accounts | A **Nosmai license key** (bound to the app id), a **Tencent RTC application** (SDKAppID and SDKSecretKey) |

Expo Go is not supported (custom native code).

## Quick start (example app)

```bash
npm install

# 1. Nosmai Android SDK (proprietary, git-ignored)
tools/fetch-nosmai-android.sh

# 2. Configuration (git-ignored)
cp config/local.example.json config/local.json                  # fill NOSMAI_LICENSE_KEY (and the iOS key later)
cp config/trtc_secrets.example.json config/trtc_secrets.json    # your SDKAppID and SDKSecretKey, on this machine only

# 3. UserSigs for the host and viewer users (written into config/local.json, valid 24 h)
python3 tools/trtc_usersig.py --room 1001

# 4. Build with an app id your Nosmai key was issued for, install, run
cd android && ./gradlew :app:assembleDebug -PNOSMAI_APP_ID=your.licensed.app.id && cd ..
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081 && npm start
```

iOS (a real iPhone; the Nosmai iOS key and a signing team are needed):

```bash
cd ios && pod install && cd ..
# Release build with the JS bundled in, installed on the phone. The bundle id is passed on the command line only.
DEVELOPMENT_TEAM=YOUR_TEAM_ID BUNDLE_ID=your.licensed.bundle.id tools/ios_build.sh <device-udid>
# or run from Xcode (open ios/NosmaiTencentBridge.xcworkspace) with Metro: npm start
```

On the Home screen open **Host** on one phone (grant camera and microphone, pick a filter, **Start Live**) and **Viewer**
on another, in the same room.

### Configuration (`config/local.json`)

| Key | Meaning |
|---|---|
| `NOSMAI_LICENSE_KEY` | Nosmai key for Android, bound to the Android application id |
| `NOSMAI_IOS_LICENSE_KEY` | Nosmai key for iOS, bound to the iOS bundle identifier (falls back to the Android key if empty) |
| `TRTC_SDK_APP_ID` | Your Tencent RTC SDKAppID |
| `TRTC_ROOM_ID` | A number (numeric room) or a name (named room) |
| `TRTC_HOST_USER_ID`, `TRTC_HOST_USER_SIG` | The broadcaster's user ID and its UserSig |
| `TRTC_VIEWER_USER_ID`, `TRTC_VIEWER_USER_SIG` | The viewer's user ID and its UserSig |
| `TRTC_USERSIG_URL` | Optional UserSig endpoint (`POST {userId, expireSeconds}` → `{userSig}`); with it any user ID works, so several viewers can join |
| `AUTO_ROLE`, `AUTO_START`, `AUTO_STOP_AFTER` | Test automation only: open `host` / `viewer` at launch, go live automatically (`"1"`), and stop the host N seconds after going live |

**Two devices must never use the same user ID**: Tencent removes the older login (the library reports
`Removed from the room. Another device may have logged in with the same userId.`). For more than one viewer run
`python3 tools/trtc_usersig.py --serve` (development only, no authentication) and set `TRTC_USERSIG_URL` to it.

## App ids, keys and secrets

- **The example app ids are placeholders** (Android `applicationId` and iOS bundle identifier are both `com.example.nosmaitencentbridge`). **Nosmai license keys are bound to the app
  id**, so build with the id your key was issued for: `./gradlew :app:assembleDebug -PNOSMAI_APP_ID=your.licensed.id`
  (the id is read only from that Gradle property, so it never has to be written into a file). `PKG=your.licensed.id` does
  the same for `tools/two_phone_test.sh`. On iOS pass `BUNDLE_ID=your.licensed.bundle.id` to `tools/ios_build.sh`, which
  overrides the bundle identifier on the `xcodebuild` command line, and `DEVELOPMENT_TEAM` for signing.
- **Nothing secret is committed.** `config/local.json`, `config/trtc_secrets.json` and `android/app/libs/*.aar` are
  git-ignored.
- **Never ship the Tencent SDKSecretKey in an app.** A UserSig is an HMAC-signed value that only your server can create
  (`TLSSigAPIv2`). `tools/trtc_usersig.py` does it on your machine for development; production apps sign on a server, per
  user, with a short expiry.
- Keys placed in a built app (for example the Nosmai key in a bundled JS bundle) are readable from it. Keep them out of
  the repository and of shared build artifacts.

## Repository layout

| Path | What |
|---|---|
| `packages/react-native-nosmai-tencent-live/src` | TypeScript API: broadcaster, viewer, room session state machine, credentials, stats, hooks, viewer view |
| `packages/react-native-nosmai-tencent-live/android` | Java/Kotlin: TRTC session, Nosmai frame forwarder, GL context, RN module and view manager |
| `packages/react-native-nosmai-tencent-live/NATIVE_CONTRACT.md` | The native module/event/view contract |
| `App.tsx`, `src/` | Example app |
| `__tests__/`, `packages/.../__tests__/` | Jest tests |
| `tools/` | `trtc_usersig.py`, `fetch-nosmai-android.sh`, `two_phone_test.sh`, `ios_build.sh`, `mirror_check.py` |
| `packages/react-native-nosmai-tencent-live/ios` | Objective-C: TRTC session, Nosmai video source and frame tap, RN module and view manager |
| `android/`, `ios/` | The example app's native projects |

## Testing

```bash
npx tsc --noEmit                    # types
npx jest                            # 36 tests: credentials/rooms, state machines against a fake native bridge, license flow, config
python3 tools/test_trtc_usersig.py  # UserSig generator (run from tools/)

npm start                                          # Metro, for a debug build
PKG=your.licensed.id tools/two_phone_test.sh HOST_SERIAL VIEWER_SERIAL   # host live → viewer watches → host stops → repeat
tools/mirror_check.py host.png viewer.png          # is the host preview flipped against the stream?

# iOS: bake a role into the bundle (AUTO_ROLE / AUTO_START / AUTO_STOP_AFTER), install, and read the native log
DEVELOPMENT_TEAM=... BUNDLE_ID=... tools/ios_build.sh <host-udid> host 1 70      # goes live, stops itself after 70 s
DEVELOPMENT_TEAM=... BUNDLE_ID=... tools/ios_build.sh <viewer-udid> viewer
xcrun devicectl device process launch --device <udid> --console --terminate-existing YOUR.BUNDLE.ID
```

The example logs `host state=… preview=… send=… trtc=…fps` and `viewer state=… fps=… rtt=…` once per second (to the
native log on iOS, where JavaScript logs are not visible with `devicectl`).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `license_rejected` | The Nosmai key is not for this app id: build with `-PNOSMAI_APP_ID=<the id of the key>` |
| Join times out, or an error mentioning the UserSig | The UserSig expired, was signed for another user ID, or the SDKSecretKey does not belong to the SDKAppID. Rerun `tools/trtc_usersig.py` |
| "Removed from the room" | Another device logged in with the same user ID |
| Host preview left-right flipped against the viewer | Pass `mirror` to `NosmaiCameraView` (the example does) |
| Android: `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | An app with the same id and another signing key is installed; uninstall it |
| Debug app shows a red/blank screen | Metro is not reachable: `npm start` and `adb reverse tcp:8081 tcp:8081` |
| iOS: "Unable to launch … device was not unlocked" | Unlock the phone before `devicectl ... launch` |
| iOS: signing errors | Set `DEVELOPMENT_TEAM` and a `BUNDLE_ID` your team can register |
| iOS: build fails on missing `ios/build/generated/...` after deleting `ios/build` | Run `pod install` again (React Native's codegen output lives there) |
| Nosmai SDK classes not found at build | Run `tools/fetch-nosmai-android.sh` (it also creates the `nosmai-release.aar` alias the Nosmai RN SDK compiles against) |
| Host shows "No video sent yet" | Keep the Nosmai preview mounted and visible while live; Nosmai only produces frames while it renders |

## Status

Verified on devices:

- **Android** (OnePlus CPH2515 host, OnePlus N200 viewer, debug build): license check, preview and filters, host LIVE
  (preview ~29-30 fps, send ~29-30 fps, GPU texture path, TRTC 720x1280 at about 1.6-2.2 Mbps), viewer playback at 720x1280
  (22-28 fps, ~110 ms RTT, 0% loss), upright and not mirrored against the host preview, host Stop seen by the viewer,
  Stop/Start repeat, no crashes.
- **iOS** (iPhone SE host, iPhone XR viewer, Release build): license check, host LIVE (preview ~30 fps, send ~30 fps,
  0 dropped, TRTC 720x1280 at about 0.9-1.6 Mbps), viewer playback at 720x1280 and 30 fps, ~100-120 ms RTT, 0% loss, host
  auto-stop seen by the viewer (`endedByHost`). No build warnings from this repository's code.

Not done or not verified: the iOS picture orientation and mirroring (by eye), Android↔iOS in one room, release/R8 builds on
Android, long sessions, background/reconnect, weak networks, more than one viewer, named rooms on a device (unit tests only).

## Licenses

The glue code is provided as is; see the library README. The **Nosmai Effects SDK** and the **Tencent RTC SDK** are
third-party products under their own licenses and terms, and are not included here.

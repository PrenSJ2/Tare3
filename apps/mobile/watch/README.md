# Tare3 for Apple Watch

Needs you on the wrist: the count, each thing waiting (project, title, the question or that it is
waiting for you), and the answers the phone offers for it. A complication shows the count.

It is part of the iPhone app, not a separate project, and both mobile clients embed these same
sources. For `apps/mobile`, `plugins/withWatchApp.cjs` copies these folders into `ios/` at prebuild
and adds two targets to the iPhone app's Xcode project. `apps/mobile-nitro`'s
`ios/ReactNitro.xcodeproj` has the same two targets and compiles the folders where they are:

| Folder                   | Target                   | Bundle id                                 |
| ------------------------ | ------------------------ | ----------------------------------------- |
| `TareWatch/`             | `TareWatch` (watchOS 10) | `<iPhone bundle id>.watchkitapp`          |
| `TareWatchComplication/` | `TareWatchComplication`  | `<iPhone bundle id>.watchkitapp.needsyou` |
| `Shared/`                | both                     |                                           |

Both sign with team 4579TV9PFJ and share the App Group `group.<iPhone bundle id>` (the widgets'
group) so the complication can read the last snapshot. Personal Team builds leave the watch out.

## How data moves

- The phone (each client's `src/features/needsYou/WatchNeedsYouBridge.tsx`) encodes Needs you
  with client-runtime's `state/watchNeedsYou.ts` and sends it as the WatchConnectivity application
  context, only while a paired watch has the app. The session itself is
  `modules/t3-watch-connectivity/ios/T3WatchSessionHub.swift`, which `apps/mobile-nitro` links
  into its `T3Platform` module.
- An answer on the watch goes back as a message, or queued user info when the phone is not
  reachable. The phone resolves it against Needs you as it is then and runs the same command the
  phone's own button runs; a failure shows on the watch's row with the next snapshot.

## Build and try it

```sh
APP_VARIANT=development EXPO_NO_GIT_STATUS=1 npx expo prebuild --platform ios --no-install
xcodebuild -project ios/Tare3Dev.xcodeproj -scheme TareWatch -sdk watchsimulator CODE_SIGNING_ALLOWED=NO build
```

From `apps/mobile-nitro` there is no prebuild:

```sh
xcodebuild -project ios/ReactNitro.xcodeproj -scheme TareWatch -sdk watchsimulator CODE_SIGNING_ALLOWED=NO build
```

Launch it in a watch simulator with `-TareWatchSampleData YES` (Debug builds) to see made-up rows
without a phone. The app icon is rendered from `assets/tare3` by `vp run icons:export:tare3`.

The watch app's own copy is English only for now.

The complication's id ends in `.needsyou`, not `.complication`: Apple refused to register
`dev.tare.tare3.watchkitapp.complication` for team 4579TV9PFJ ("not available").

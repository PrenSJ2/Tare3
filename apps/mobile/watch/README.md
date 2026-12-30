# Tare3 for Apple Watch

Needs you on the wrist: the count, each thing waiting (project, title, the question or that it is
waiting for you), and the answers the phone offers for it. A complication shows the count. Talk
sends what you say to a conversation and reads a short version of the reply aloud.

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

- What is said to a conversation goes the same way, as text from watchOS dictation. The phone puts
  it in its outbox under ids made from the watch's own, so one delivered twice, even across a
  relaunch, runs once. Nothing said can answer an approval: conversation ids are never Needs you
  row ids, and only a row's own button sends an approval.
- The phone loads the one conversation last spoken to, until its turn ends, and sends where it
  stands and the reply (`watchTalk.ts`) as `talk` in the snapshot. While a reply is pending and on
  screen, the watch asks after it every 20 seconds, which is also meant to wake a suspended
  phone app (not yet checked on hardware).
- New snapshot fields are optional and leave `v` alone, because a watch or phone that sees a `v` it
  does not know drops the whole message, Needs you included. The watch hides Talk when the phone
  sends no `conversations`.

## Limits

- The watch talks only through the phone app. A reply that finishes after iOS suspends it is heard
  the next time the conversation is open on the watch; a push would need our own relay.
- Speech plays while the watch app is in front.
- Only a project's existing general conversation is listed; the watch cannot start one.

## The Nitro client

`apps/mobile-nitro` has no watch app and gets none with this one. The watch app must be embedded in
the iPhone app it ships with, and a second one would need its own targets, bundle ids and signing.
What the phone sends and accepts lives in `packages/client-runtime`, so when Nitro replaces
`apps/mobile` it needs the Xcode targets, the connectivity module and a bridge, not a new protocol.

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

# Tare3 and T3's services

Tare3 is an unofficial fork based on the T3 Code source code. It is not affiliated with T3 Tools,
Inc., and it does not talk to T3's services: no analytics to T3's ingest, no updates from T3's
releases, no sign-in through T3's Clerk instance, no pushes through T3's relay, and no links into
T3's hosted app. This page lists each service T3 Code used, what Tare3 does instead, and what you
need to create yourself to turn on the features that need an account.

Nothing here is created for you. Every account below is optional; without them Tare3 builds and
runs signed out and local-only.

## What Tare3 points at instead

| T3 Code used                                                                                    | Tare3                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product analytics to `ingest.t3.codes` (PostHog key compiled in)                                | No destination and no key compiled in. Off unless you set one (below).                                                                                                                                                                                                            |
| Agent feedback, sent as an analytics event to T3                                                | Only exists when you set an analytics destination. Otherwise the setting is hidden and agents are not offered the feedback tools. Bugs go to the Tare3 issue tracker.                                                                                                             |
| Relay connection traces to Axiom                                                                | Off by default; needs your relay, a build-time trace endpoint and `T3CODE_TELEMETRY_ENABLED=true`.                                                                                                                                                                                |
| Desktop auto-update feed and release notes from `pingdotgg/t3code`                              | `PrenSJ2/Tare3` GitHub releases (`T3CODE_DESKTOP_UPDATE_REPOSITORY` or `GITHUB_REPOSITORY` at build time overrides it).                                                                                                                                                           |
| CLI self-update, `t3 update` and the npm launcher from `pingdotgg/t3code`                       | `PrenSJ2/Tare3` GitHub releases (`T3CODE_RELEASE_BASE_URL` still selects a mirror).                                                                                                                                                                                               |
| Newest server version from the npm package `t3` ("Update everything", switching Stable/Nightly) | The `PrenSJ2/Tare3` GitHub release index; npm is never asked. Switching tracks stays blocked ("predates database checks") because GitHub releases do not carry the database migration number npm did.                                                                             |
| Install scripts at `t3.codes/install.sh` / `install.ps1`                                        | `https://raw.githubusercontent.com/PrenSJ2/Tare3/tare/scripts/install.sh` (and `install.ps1`), which download from `PrenSJ2/Tare3` releases.                                                                                                                                      |
| "Download" pages at `t3.codes/download`                                                         | `https://github.com/PrenSJ2/Tare3/releases`.                                                                                                                                                                                                                                      |
| Model manifest refreshed from `pingdotgg/t3code` on GitHub                                      | The copy in `PrenSJ2/Tare3` (branch `tare`); the bundled copy is used when that cannot be read.                                                                                                                                                                                   |
| Boot-failure "report a bug", triage reports, docs and FAQ links                                 | `https://github.com/PrenSJ2/Tare3` (issues, and `docs/` on branch `tare`).                                                                                                                                                                                                        |
| GitHub star prompt for `pingdotgg/t3code`                                                       | `PrenSJ2/Tare3`.                                                                                                                                                                                                                                                                  |
| Hosted app `app.t3.codes` (agent sign-in approval, thread links)                                | None. Set `T3CODE_HOSTED_APP_URL` to a hosted app of your own; without it Copy thread and outside MCP clients give `t3-thread://` links, prompt links are `tare3://` links, pairing links use the server's own address, and agent sign-ins are approved on the server's own page. |
| T3 Connect (Clerk `clerk.t3.codes`, relay `relay.t3.codes`)                                     | Empty by default in every app: `.env.example` no longer carries T3's ids, and `apps/mobile-nitro` has none compiled in.                                                                                                                                                           |
| Mobile EAS project, Expo owner, OTA updates, App Store Connect app id                           | Empty by default (see [Mobile app](#mobile-app)).                                                                                                                                                                                                                                 |
| Privacy policy at `t3.codes/privacy-policy`                                                     | Settings → About → Privacy policy opens this page's [analytics section](#analytics-and-feedback).                                                                                                                                                                                 |

## Analytics and feedback

Tare3 sends no product usage data, relay traces or agent feedback anywhere unless you set all of:

| Variable                   | Value                                                                 |
| -------------------------- | --------------------------------------------------------------------- |
| `T3CODE_TELEMETRY_HOST`    | Origin of an ingest that takes T3's v2 events (it posts `/v2/events`) |
| `T3CODE_TELEMETRY_KEY`     | That ingest's project key                                             |
| `T3CODE_TELEMETRY_ENABLED` | `true`                                                                |

`DO_NOT_TRACK=1` and a managed policy with `"telemetry": false` still turn it off. Agent feedback
rides on the same events, so it appears (Settings → Maintenance → Agent feedback) only once a
destination is set. Without one, report problems at
[github.com/PrenSJ2/Tare3/issues](https://github.com/PrenSJ2/Tare3/issues/new).

Exporting traces, metrics and logs to your own OpenTelemetry receiver (Settings → Maintenance →
Diagnostics, or `T3CODE_OTLP_*_URL` / `OTEL_EXPORTER_OTLP_*`) is unchanged; it has no default
destination. See [Product usage data and diagnostics](../user/telemetry.md).

## Updates and releases

Desktop builds read their update feed from the GitHub releases of `PrenSJ2/Tare3`, and the CLI,
install scripts and npm launcher download from the same releases. Until that repository publishes
releases (with the same asset names T3 Code's release workflow produces), update checks find
nothing and the install scripts fail with "release not found". To publish them, run the release
workflow in `PrenSJ2/Tare3` (its publishing jobs are still gated on
`github.repository == 'pingdotgg/t3code'`; change that gate when you set it up), or point a build somewhere else with
`T3CODE_DESKTOP_UPDATE_REPOSITORY=<owner>/<repo>` at build time and `T3CODE_RELEASE_BASE_URL` at
run time.

## T3 Connect (sign-in, relay, remote access, mobile push)

T3 Connect needs three things you create and run yourself:

1. **A Clerk application** ([dashboard.clerk.com](https://dashboard.clerk.com)). From it you need
   the publishable key, a JWT template for the relay, and an OAuth application for the CLI
   (device authorization flow).
2. **A relay**, deployed from `infra/relay` (Cloudflare, via Alchemy; see
   [infra/relay/README.md](../../infra/relay/README.md)). It also delivers mobile push
   notifications, so it needs your own APNs key (Apple team `4579TV9PFJ`) and FCM credentials.
3. **Optionally, a hosted web app** (`apps/web` deployed as a static site) for agent sign-in
   approval and shareable thread links. Its `/.well-known/apple-app-site-association` and
   `assetlinks.json` must list your app ids.

Put the public ids in `.env` (or `.env.local`) at the repository root; `scripts/lib/public-config.ts`
copies them into every app's build:

| Variable                           | What                                          | Used by                      |
| ---------------------------------- | --------------------------------------------- | ---------------------------- |
| `T3CODE_CLERK_PUBLISHABLE_KEY`     | Clerk publishable key (`pk_live_…`)           | server, desktop, web, mobile |
| `T3CODE_CLERK_JWT_TEMPLATE`        | Name of the Clerk JWT template for the relay  | web, mobile                  |
| `T3CODE_CLERK_CLI_OAUTH_CLIENT_ID` | Clerk OAuth application client id for the CLI | server                       |
| `T3CODE_RELAY_URL`                 | `https://` origin of your relay               | server, desktop, web, mobile |
| `T3CODE_HOSTED_APP_URL`            | Origin of your hosted web app (optional)      | server, mobile               |

Without the Clerk key, JWT template and relay URL, every app hides T3 Connect and stays signed
out; pairing by link or QR code on your own network (or Tailscale) keeps working.

`apps/mobile-nitro` (the trial Nitro UI client, not shipped) reads none of these; its values live
in `apps/mobile-nitro/src/cloud/config.ts` and are empty, so it runs signed out.

## Mobile app

Tare3 publishes no store app, and `apps/mobile` builds with none of T3's Expo or App Store ids.
Without the values below it builds and runs signed out and local-only, with no over-the-air
updates. To build it as your own app you need:

| What                     | Where you create it                                       | Where the id goes                                                                                                        |
| ------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| An Expo account          | [expo.dev](https://expo.dev)                              | `T3CODE_EAS_OWNER` (the account or organization name)                                                                    |
| An EAS project           | `eas init` in `apps/mobile`, or the Expo dashboard        | `T3CODE_EAS_PROJECT_ID` (its UUID), and `T3CODE_EAS_SLUG` if its slug is not `tare3`                                     |
| OTA updates (optional)   | EAS Update on that project                                | `T3CODE_MOBILE_UPDATES_ENABLED=1` (needs `T3CODE_EAS_PROJECT_ID`)                                                        |
| Sign-in                  | The Clerk application above, with the native apps enabled | `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_CLERK_JWT_TEMPLATE` (or the `T3CODE_CLERK_*` above)                    |
| Google sign-in           | Google Cloud OAuth clients, added to Clerk                | `EXPO_PUBLIC_CLERK_GOOGLE_{WEB,IOS,ANDROID}_CLIENT_ID`, `EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME`                        |
| Passkeys / Apple sign-in | Derived from the Clerk key's Frontend API host            | `T3CODE_MOBILE_CLERK_RP_DOMAIN` only to override it                                                                      |
| Push notifications       | Your relay (above), with your APNs key and FCM project    | `T3CODE_RELAY_URL`                                                                                                       |
| Thread links             | Your hosted web app (above)                               | `T3CODE_HOSTED_APP_URL`                                                                                                  |
| Store submission         | App Store Connect (team `4579TV9PFJ`) and Google Play     | `eas submit` prompts for it; add `"ascAppId"` under `submit.production.ios` in `apps/mobile/eas.json` to skip the prompt |
| Crash and trace export   | An OTLP endpoint of your own                              | `T3CODE_MOBILE_OTLP_TRACES_URL`, `_DATASET`, `_TOKEN`                                                                    |

The iOS bundle ids (`dev.tare.tare3`, `.preview`, `.dev`) and Apple team `4579TV9PFJ` are
Tare3's own and stay in `apps/mobile/app.config.ts`.

## Not changed

- **`apps/marketing`** is T3's website. Tare3 does not build or ship it (`vp run check` still
  typechecks it). Its links and legal pages are T3's.
- **CI workflows** in `.github/workflows` still describe T3's release, relay and EAS pipelines.
  Their publishing and deploy jobs are gated on `github.repository == 'pingdotgg/t3code'`, so they
  do not publish anything from `PrenSJ2/Tare3`.
- **Local voice** downloads its runtime and voice files from `pingdotgg/audio.cpp` GitHub releases
  (`packages/audio-cpp`, `apps/server/src/speech/LocalSpeechSynthesis.ts`), only when you turn on
  local speech. Mirroring those assets is a decision left open.
- **Legal links** (the T3 terms linked from the desktop custom-frontend page, and the mobile
  About screen's privacy, terms and security pages) still open T3's documents.
- **Copied thread links** in the web and mobile apps still use `https://app.t3.codes/threads/…`
  (`DEFAULT_HOSTED_APP_URL` in `packages/shared/src/connectAuth.ts`, overridable at build time with
  `VITE_HOSTED_APP_URL`), and the apps still recognise such links when pasted. Copying makes no
  request; opening one in a browser would load T3's hosted app.
- **T3 Chat** account linking and tunnel-usage links (`t3.chat`) appear only inside T3 Connect,
  which is off without your own Clerk instance and relay.
- `apps/web/vercel.ts` is T3's hosting configuration for `app.t3.codes`; Tare3 does not deploy it.
- The `t3.json` project-file schema id is still `https://t3.codes/schema/t3.json`; nothing fetches
  it at run time.

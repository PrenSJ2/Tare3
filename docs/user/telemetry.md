# Product usage data and diagnostics

Tare3 sends no product usage events, relay traces or agent feedback to T3 or anyone else by default. It compiles in no analytics destination; see [Tare3 and T3's services](../tare/services.md#analytics-and-feedback). Prompts, responses, file contents, and credentials are never included in any of it (unless you explicitly approve an [agent feedback](#agent-feedback) card with conversation text attached).

## Product usage events

Off unless you configure a destination of your own and turn them on: set `T3CODE_TELEMETRY_HOST` (a PostHog-compatible `/batch/` ingest), `T3CODE_TELEMETRY_KEY`, and `T3CODE_TELEMETRY_ENABLED=true`. Events then go to that host under a hashed random install ID (plus a hashed T3 Connect account ID when signed in, and random client device IDs). Events contain provider, catalog model name (non-catalog models report as custom), reasoning effort, permission mode, turn/request outcome, duration, release channel, and token counts.

## Keep telemetry off

- **Server / CLI**: Leave the variables above unset, or set `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` (`DO_NOT_TRACK=1` takes precedence).
- **Desktop app**: The same variables, exported in your shell profile (macOS/Linux) or user environment variables (Windows).
- **Managed policy**: Administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.
- **Mobile app**: Crash reports and connection traces need a relay and an OTLP endpoint of your own; toggle **Send crash reports** and **Send connection traces** separately in **Settings → About Tare3 → Diagnostics**.

## Relay connection diagnostics

Only with a T3 Connect relay of your own, a relay trace endpoint configured at build time (`T3CODE_RELAY_CLIENT_OTLP_TRACES_*`), and `T3CODE_TELEMETRY_ENABLED=true`: connection timings, request paths, environment/thread IDs, and error types (no addresses, logs, or stack frames). `T3CODE_OTEL_SDK_DISABLED` / `OTEL_SDK_DISABLED` also turn it off.

## Agent feedback

Agent feedback is sent as a product usage event, so it exists only when you configured a destination above. Without one, the setting is hidden and agents are not offered the feedback tools; report Tare3 problems at [github.com/PrenSJ2/Tare3/issues](https://github.com/PrenSJ2/Tare3/issues/new) instead. With one, choose how reports are sent in **Settings → Maintenance → Agent feedback**.

- **When I ask** (default) shows you a report when you ask for one. Nothing is sent until you approve it.
- **Off** disables feedback tools and `tare3 feedback`.
- **Automatic** also lets agents report Tare3 problems on their own. These reports can include the problem kind, tool or command name, error code, provider, and model. They exclude report and conversation text. This mode enables `tare3 feedback` CLI reporting (up to 10 reports per hour).

Approval cards show exact payloads (expected/actual/workaround, turn outline with no text, and optional **Include the conversation** up to 16 KB). File paths, usernames, hostnames, git remotes, and secret-like strings are scrubbed before saving, and reports use one-off random IDs. Inspect local reports with `tare3 feedback list [--json]`.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project/thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is independent of telemetry—turn it off directly on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `T3CODE_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.

// oxlint-disable effecttsgo/node-builtin-import -- This native boundary keeps one `log stream` process open for as long as the app runs.
import * as NodeChildProcess from "node:child_process";
import type * as NodeStream from "node:stream";

// tccd logs one AUTHREQ_PROMPTING line each time it puts a privacy prompt on screen.
export const PRIVACY_PROMPT_LOG_PREDICATE =
  'subsystem == "com.apple.TCC" AND eventMessage CONTAINS "AUTHREQ_PROMPTING"';

export const PRIVACY_PROMPT_NOTICE_INTERVAL_MS = 60_000;

const APP_BUNDLE_ID = "dev.tare.tare3";
// The file and folder prompts, which arrive unasked and stall the bundled server until answered.
const WATCHED_SERVICE_PREFIX = "kTCCServiceSystemPolicy";

export interface PrivacyPromptEvent {
  readonly service: string;
  /** The process touching the data: a bundle ID, or a hashed identity for an unsigned binary. */
  readonly accessingIdentifier: string;
  /** The app macOS names in the prompt. */
  readonly responsibleIdentifier: string;
}

const eventMessageOf = (line: string): string => {
  if (!line.startsWith("{")) return line;
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === "object" && parsed !== null && "eventMessage" in parsed
      ? String(parsed.eventMessage)
      : "";
  } catch {
    return "";
  }
};

/** Reads one `log stream` line, as ndjson or as plain text. Anything else is null. */
export function parsePrivacyPromptLine(line: string): PrivacyPromptEvent | null {
  if (!line.includes("AUTHREQ_PROMPTING")) return null;
  const message = eventMessageOf(line);
  const service = /\bservice=(kTCCService\w+)/.exec(message)?.[1];
  const accessingIdentifier = /\bSub:\{([^}]*)\}/.exec(message)?.[1]?.trim();
  const responsibleIdentifier = /\bResp:\{TCCDProcess:\s*identifier=([^,}]+)/
    .exec(message)?.[1]
    ?.trim();
  if (!service || !accessingIdentifier || !responsibleIdentifier) return null;
  return { service, accessingIdentifier, responsibleIdentifier };
}

/** macOS names the app as responsible even when its helper or bundled server touched the file. */
export function isOwnPrivacyPrompt(event: PrivacyPromptEvent): boolean {
  return (
    event.service.startsWith(WATCHED_SERVICE_PREFIX) &&
    (event.responsibleIdentifier === APP_BUNDLE_ID ||
      event.responsibleIdentifier.startsWith(`${APP_BUNDLE_ID}.`))
  );
}

export function isPrivacyPromptNoticeDue(lastNoticeAtMs: number | null, nowMs: number): boolean {
  return lastNoticeAtMs === null || nowMs - lastNoticeAtMs >= PRIVACY_PROMPT_NOTICE_INTERVAL_MS;
}

// `log stream` outlives its parent, so a shell owns it and stops it when the app's end of stdin
// closes, which also happens when the app is killed. The shell hands its stdout to `log` and
// closes its own copy, so `log` exiting ends the stream here.
// Adapted from orca's macos-tcc-prompt-watch.ts. Copyright (c) 2026 Lovecast Inc., MIT.
const LOG_STREAM_SCRIPT = `set +eu
exec 4>&1 >/dev/null
log_pid=
term=
trap 'term=1; [ -n "$log_pid" ] && kill "$log_pid" 2>/dev/null' TERM INT HUP
/usr/bin/log stream --predicate "$1" --info --style ndjson </dev/null >&4 4>&- &
log_pid=$!
exec 4>&-
if [ -z "$term" ]; then
  read -r _
fi
kill "$log_pid" 2>/dev/null
# A kill that lands between fork and exec is dropped, so send it again once log is running.
sleep 0.2
kill "$log_pid" 2>/dev/null
wait "$log_pid"`;

type LogStream = NodeChildProcess.ChildProcessByStdio<
  NodeStream.Writable,
  NodeStream.Readable,
  null
>;

const spawnLogStream = (): LogStream =>
  NodeChildProcess.spawn("/bin/sh", ["-c", LOG_STREAM_SCRIPT, "sh", PRIVACY_PROMPT_LOG_PREDICATE], {
    stdio: ["pipe", "pipe", "ignore"],
  });

/**
 * Calls `onPrompt` for each privacy prompt macOS raises on the app's behalf. Returns the function
 * that stops the watcher's own process. Never throws: `onUnavailable` reports why it is not running.
 */
export function watchMacPrivacyPrompts(
  onPrompt: (event: PrivacyPromptEvent) => void,
  onUnavailable: (reason: unknown) => void,
  spawn: () => LogStream = spawnLogStream,
): () => void {
  let child: LogStream;
  try {
    child = spawn();
  } catch (error) {
    onUnavailable(error);
    return () => undefined;
  }
  let pending = "";
  let closed = false;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    pending += chunk;
    let end: number;
    while ((end = pending.indexOf("\n")) !== -1) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      if (closed) return;
      const event = parsePrivacyPromptLine(line);
      if (event !== null && isOwnPrivacyPrompt(event)) onPrompt(event);
    }
  });
  const onExit = (reason: unknown) => {
    if (closed) return;
    closed = true;
    onUnavailable(reason);
  };
  child.on("error", onExit);
  child.on("exit", onExit);
  // A closed pipe must not surface as an uncaught error.
  child.stdin.on("error", () => undefined);
  return () => {
    closed = true;
    child.stdout.removeAllListeners("data");
    child.stdin.end();
    child.kill();
  };
}

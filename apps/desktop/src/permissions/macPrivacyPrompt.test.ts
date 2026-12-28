// oxlint-disable effecttsgo/node-builtin-import -- A real shell stands in for the `log stream` process the watcher owns.
import * as NodeChildProcess from "node:child_process";
import { expect, it, vi } from "vite-plus/test";

import {
  isOwnPrivacyPrompt,
  isPrivacyPromptNoticeDue,
  parsePrivacyPromptLine,
  type PrivacyPromptEvent,
  watchMacPrivacyPrompts,
} from "./macPrivacyPrompt.ts";

// Captured from `log show --style ndjson` on macOS 27 after the app was replaced by a new build.
const promptMessage = (service: string, subject: string, responsible: string) =>
  `AUTHREQ_PROMPTING: msgID=34584.3168, service=${service}, subject=Sub:{${subject}}Resp:{TCCDProcess: identifier=${responsible}, pid=43868, auid=501, euid=501, responsible_path=/Applications/Tare3.app/Contents/MacOS/Tare3, binary_path=/Applications/Tare3.app/Contents/MacOS/Tare3},`;
const ndjson = (eventMessage: string) =>
  JSON.stringify({
    messageType: "Default",
    eventType: "logEvent",
    subsystem: "com.apple.TCC",
    category: "access",
    processImagePath: "/System/Library/PrivateFrameworks/TCC.framework/Support/tccd",
    eventMessage,
  });
const documentsPrompt = promptMessage(
  "kTCCServiceSystemPolicyDocumentsFolder",
  "dev.tare.tare3",
  "dev.tare.tare3",
);

it("reads the prompt out of an ndjson line and a plain line alike", () => {
  const event = {
    service: "kTCCServiceSystemPolicyDocumentsFolder",
    accessingIdentifier: "dev.tare.tare3",
    responsibleIdentifier: "dev.tare.tare3",
  };
  expect(parsePrivacyPromptLine(ndjson(documentsPrompt))).toEqual(event);
  expect(
    parsePrivacyPromptLine(`2026-12-28 19:21:54.999 Df tccd[1042:1b5] ${documentsPrompt}`),
  ).toEqual(event);
});

it("ignores lines that are not a complete prompt event", () => {
  expect(
    parsePrivacyPromptLine(
      'Filtering the log data using "subsystem == "com.apple.TCC" AND composedMessage CONTAINS "AUTHREQ_PROMPTING""',
    ),
  ).toBeNull();
  expect(
    parsePrivacyPromptLine(ndjson("AUTHREQ_RESULT: msgID=34584.3168, authValue=2")),
  ).toBeNull();
  expect(parsePrivacyPromptLine('{"eventMessage":"AUTHREQ_PROMPTING: msgID=1, serv')).toBeNull();
  expect(parsePrivacyPromptLine("")).toBeNull();
});

it("claims file prompts attributed to the app, its helper, or a dev build only", () => {
  const own = (service: string, responsible: string) =>
    isOwnPrivacyPrompt(
      parsePrivacyPromptLine(ndjson(promptMessage(service, "node", responsible)))!,
    );
  expect(own("kTCCServiceSystemPolicyDocumentsFolder", "dev.tare.tare3")).toBe(true);
  expect(own("kTCCServiceSystemPolicyDesktopFolder", "dev.tare.tare3.helper")).toBe(true);
  expect(own("kTCCServiceSystemPolicyDownloadsFolder", "dev.tare.tare3.dev.local")).toBe(true);
  expect(own("kTCCServiceSystemPolicyDocumentsFolder", "com.apple.Terminal")).toBe(false);
  expect(own("kTCCServiceSystemPolicyDocumentsFolder", "dev.tare.tare3extra")).toBe(false);
  expect(own("kTCCServiceMicrophone", "dev.tare.tare3")).toBe(false);
});

it("allows one notice a minute", () => {
  expect(isPrivacyPromptNoticeDue(null, 1_000)).toBe(true);
  expect(isPrivacyPromptNoticeDue(1_000, 60_999)).toBe(false);
  expect(isPrivacyPromptNoticeDue(1_000, 61_000)).toBe(true);
});

const hasPosixShell = NodeChildProcess.spawnSync("/bin/sh", ["-c", "true"]).status === 0;

// A real shell stands in for `log stream`: it prints the lines, then waits as `log` does.
const shell = (script: string, lines = "") =>
  NodeChildProcess.spawn("/bin/sh", ["-c", script, "sh", lines], {
    stdio: ["pipe", "pipe", "ignore"],
  });

it.skipIf(!hasPosixShell)(
  "reports only the app's own prompts and stops the one process it spawned",
  async () => {
    const other = ndjson(
      promptMessage("kTCCServiceSystemPolicyDocumentsFolder", "zsh", "com.apple.Terminal"),
    );
    const child = shell(
      `printf '%s\\n' "$1"; read -r _`,
      [other, "not a log line", ndjson(documentsPrompt)].join("\n"),
    );
    const exited = new Promise((resolve) => child.once("exit", resolve));
    const unavailable = vi.fn();
    const prompted: PrivacyPromptEvent[] = [];
    const stop = await new Promise<() => void>((resolve) => {
      const stopWatching = watchMacPrivacyPrompts(
        (event) => {
          prompted.push(event);
          resolve(stopWatching);
        },
        unavailable,
        () => child,
      );
    });
    expect(prompted.map((event) => event.responsibleIdentifier)).toEqual(["dev.tare.tare3"]);
    stop();
    await exited;
    expect(unavailable).not.toHaveBeenCalled();
  },
);

it.skipIf(!hasPosixShell)("stays quiet when the log process cannot start or dies", async () => {
  const unavailable = vi.fn();
  const stop = watchMacPrivacyPrompts(vi.fn(), unavailable, () => {
    throw new Error("spawn EACCES");
  });
  expect(stop).not.toThrow();
  expect(unavailable).toHaveBeenCalledOnce();

  await new Promise<void>((resolve) => {
    watchMacPrivacyPrompts(
      vi.fn(),
      () => resolve(),
      () => shell("exit 3"),
    );
  });
});

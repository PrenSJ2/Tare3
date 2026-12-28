import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { msg } from "gt-i18n";

import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import { m } from "../i18n/messages.ts";
import {
  isPrivacyPromptNoticeDue,
  type PrivacyPromptEvent,
  watchMacPrivacyPrompts,
} from "./macPrivacyPrompt.ts";

const FILES_AND_FOLDERS_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders";

const { logDebug } = makeComponentLogger("desktop-mac-privacy-prompt");

/** macOS only: tells the developer a privacy prompt is waiting, at most once a minute. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    if (environment.platform !== "darwin") return;
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);
    let lastNoticeAtMs: number | null = null;
    let notice: Electron.Notification | null = null;

    const showNotice = Effect.fn("MacPrivacyPromptWatch.showNotice")(function* (
      event: PrivacyPromptEvent,
    ) {
      const nowMs = yield* Clock.currentTimeMillis;
      if (!isPrivacyPromptNoticeDue(lastNoticeAtMs, nowMs)) return;
      lastNoticeAtMs = nowMs;
      yield* logDebug("macOS raised a privacy prompt", { service: event.service });
      const failure = yield* Effect.sync(() => {
        try {
          if (!Electron.app.isReady() || !Electron.Notification.isSupported()) return null;
          // Held here so the click handler survives garbage collection.
          notice = new Electron.Notification({
            title: m(msg`macOS is asking for permission`),
            body: m(
              msg`Click Allow so ${{ appName: environment.displayName }} can continue. The prompt may be behind other windows.`,
            ),
          });
          notice.on("click", () => {
            void Electron.shell.openExternal(FILES_AND_FOLDERS_SETTINGS_URL).catch(() => undefined);
          });
          notice.show();
          return null;
        } catch (error) {
          return { error };
        }
      });
      if (failure !== null) yield* logDebug("could not show the privacy prompt notice", failure);
    });

    const stop = watchMacPrivacyPrompts(
      (event) => void runFork(showNotice(event)),
      (reason) => {
        runFork(logDebug("the privacy prompt watcher is not running", { reason }));
      },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stop();
        notice?.close();
      }),
    );
  }),
);

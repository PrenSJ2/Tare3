import { useAtomValue } from "@effect/atom-react";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  tareAutonomyActivity,
  tareAutonomyApplies,
  tareAutonomyChoiceChanges,
  tareAutonomyDeciding,
  tareAutonomyFit,
  tareAutonomyLevelCopy,
  TARE_AUTONOMY_LEVELS,
} from "@t3tools/client-runtime/state/tare-library";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { TareAutonomyState } from "@t3tools/contracts/tareLibrary";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { tareLibraryEnvironment } from "../../state/tareLibrary.ts";
import { alert, chooseOption } from "../../ui/uikit.ts";

const NO_STATE = Atom.make(AsyncResult.initial<TareAutonomyState>());

/**
 * tare's autonomy for a conversation, for the title menu and the command palette: the level it is
 * carried on at, and a sheet that turns the project's dial or shows what the supervisor did. Null
 * where nothing carries the conversation on (`tareAutonomyApplies`).
 */
export function useTareAutonomy(
  threadRef: ScopedThreadRef | null,
  thread: EnvironmentThreadShell | null,
) {
  const m = useMessages();
  const result = useAtomValue(
    threadRef === null
      ? NO_STATE
      : tareLibraryEnvironment.autonomy({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }),
  );
  const state = AsyncResult.getOrElse(result, () => null);
  const level = state === null ? "normal" : (state.thread?.level ?? state.dial);
  const canSet = useAtomValue(
    tareLibraryEnvironment.setAutonomyDial.permissionAtom(threadRef?.environmentId ?? null),
  );
  const providers = useAtomValue(
    serverEnvironment.configValueAtom(threadRef?.environmentId ?? null),
    (config) => config?.providers,
  );
  if (threadRef === null || thread === null || state === null || !state.installed) return null;
  if (!tareAutonomyApplies({ thread, providers, native: state.native })) {
    return null;
  }

  const copy = tareAutonomyLevelCopy(m);
  const deciding = tareAutonomyDeciding({ state, thread }, m);
  const fit = tareAutonomyFit({
    level,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
  });
  const note =
    state.thread?.from === "own"
      ? m(msg("This conversation set its own level with /autonomy."))
      : fit === "waits-for-approvals"
        ? m(msg("It asks before commands, so High waits for your approvals."))
        : fit === "plans-only"
          ? m(msg("In plan mode, carrying on only adds to the plan."))
          : null;
  // Read when asked for: the supervisor adds a decision each time the conversation stops, long
  // after this menu was built.
  const showActivity = async () => {
    const decisions = await executeAtomQuery(
      appAtomRegistry,
      tareLibraryEnvironment.autonomyDecisions({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId },
      }),
      { refresh: true },
    );
    const activity = tareAutonomyActivity(
      AsyncResult.getOrElse(decisions, () => null),
      m,
    );
    alert(
      m(msg("What the supervisor did")),
      [
        deciding?.detail ?? null,
        note,
        activity.carriedOn,
        ...activity.rows.map((row) => (row.why === "" ? row.title : `${row.title}: ${row.why}`)),
      ]
        .filter((line) => line !== null)
        .join("\n\n") || m(msg("Nothing yet. It decides each time this conversation stops.")),
    );
  };
  return {
    title: m(msg`tare autonomy: ${{ level: copy[level].label }}`),
    /** What the header says while the supervisor works out what to do about a stop. */
    deciding: deciding?.status ?? null,
    canSet,
    open: async () => {
      if (!canSet) return showActivity();
      // While it decides, the sheet's heading is how to call it off.
      const heading = deciding?.detail ?? m(msg("tare autonomy, for this project"));
      const index = await chooseOption(heading, [
        ...TARE_AUTONOMY_LEVELS.map((value) => ({
          title: `${copy[value].label} · ${copy[value].detail}`,
          selected: state.dial === value,
        })),
        { title: m(msg("What the supervisor did")), selected: false },
      ]);
      const picked = TARE_AUTONOMY_LEVELS[index];
      if (index === TARE_AUTONOMY_LEVELS.length) return showActivity();
      if (picked === undefined || !tareAutonomyChoiceChanges(state, picked)) return;
      await runAtomCommand(appAtomRegistry, tareLibraryEnvironment.setAutonomyDial, {
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, level: picked },
      });
    },
  };
}

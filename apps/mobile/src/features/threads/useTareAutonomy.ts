import { useAtomValue } from "@effect/atom-react";
import {
  tareAutonomyApplies,
  tareAutonomyChoiceChanges,
} from "@t3tools/client-runtime/state/tare-library";
import type { ScopedThreadRef, TareAutonomyLevel, TareAutonomyState } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { useQuietThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { useAtomCommand } from "../../state/use-atom-command";

const NO_THREAD = Atom.make(AsyncResult.initial<TareAutonomyState>());

/**
 * tare's autonomy for a conversation, for the title menu, its sheet and the command palette. Null
 * where nothing carries the conversation on: tare is not set up, or an agent started the
 * conversation for itself (`tareAutonomyApplies`).
 */
export function useTareAutonomy(threadRef: ScopedThreadRef | null) {
  const result = useAtomValue(
    threadRef === null
      ? NO_THREAD
      : tareLibraryEnvironment.autonomy({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }),
  );
  const canSet = useAtomValue(
    tareLibraryEnvironment.setAutonomyDial.permissionAtom(threadRef?.environmentId ?? null),
  );
  const setDial = useAtomCommand(tareLibraryEnvironment.setAutonomyDial);
  const thread = useQuietThreadShell(threadRef);
  const providers = useAtomValue(
    serverEnvironment.configValueAtom(threadRef?.environmentId ?? null),
    (config) => config?.providers,
  );
  const state = AsyncResult.getOrElse(result, () => null);
  if (threadRef === null || thread === null || state === null || !state.installed) return null;
  if (!tareAutonomyApplies({ thread, providers, native: state.native })) return null;
  return {
    state,
    thread,
    level: state.thread?.level ?? state.dial,
    canSet,
    setLevel: (level: TareAutonomyLevel) => {
      if (!tareAutonomyChoiceChanges(state, level)) return;
      void setDial({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, level },
      });
    },
  };
}

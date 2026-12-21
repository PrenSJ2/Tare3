import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { tareAutonomyApplies, tareAutonomyFit } from "@t3tools/client-runtime/state/tare-library";
import type {
  EnvironmentId,
  ServerProvider,
  TareAutonomyLevel,
  TareAutonomyState,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { useAtomCommand } from "../../state/use-atom-command";

const LEVELS: ReadonlyArray<TareAutonomyLevel> = ["normal", "medium", "high"];
const NO_THREAD = Atom.make(AsyncResult.initial<TareAutonomyState>());

/**
 * tare's autonomy in the thread title menu: the level this conversation carries on at, and the
 * dial for its project. Absent where tare's autonomy hook is not installed, and on conversations
 * it does not act on: another provider's, or one an agent started for itself.
 */
export function useTareAutonomyMenuItem(
  environmentId: EnvironmentId,
  thread:
    | Pick<
        EnvironmentThreadShell,
        | "id"
        | "runtimeMode"
        | "interactionMode"
        | "lineage"
        | "delegatedFrom"
        | "modelSelection"
        | "runtime"
      >
    | undefined,
  providers: ReadonlyArray<ServerProvider> | undefined,
): AppBarMenuItem | null {
  const gt = useGT();
  const result = useAtomValue(
    thread === undefined
      ? NO_THREAD
      : tareLibraryEnvironment.autonomy({ environmentId, input: { threadId: thread.id } }),
  );
  const canSet = useAtomValue(tareLibraryEnvironment.setAutonomyDial.permissionAtom(environmentId));
  const setDial = useAtomCommand(tareLibraryEnvironment.setAutonomyDial);
  const state = AsyncResult.getOrElse(result, () => null);
  if (thread === undefined || state === null || !state.installed) return null;
  if (!tareAutonomyApplies({ thread, providers })) return null;

  const label = {
    normal: gt({ context: "autonomy level" })`Normal`,
    medium: gt({ context: "autonomy level" })`Medium`,
    high: gt({ context: "autonomy level" })`High`,
  };
  const detail = {
    normal: gt`Stops when it stops`,
    medium: gt`A supervisor reviews each stop and carries on`,
    high: gt`Carries on as you while you are away`,
  };
  const level = state.thread?.level ?? state.dial;
  const fit = tareAutonomyFit({
    level,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
  });
  const note =
    state.thread?.from === "own"
      ? gt`This conversation set its own level with /autonomy.`
      : fit === "waits-for-approvals"
        ? gt`It asks before commands, so High waits for your approvals.`
        : fit === "plans-only"
          ? gt`In plan mode, carrying on only adds to the plan.`
          : null;
  return {
    id: `tare-autonomy:${level}:${state.dial}`,
    title: gt`tare autonomy: ${{ level: label[level] }}`,
    icon: "arrow.clockwise",
    items: [
      // The web control's menu label, as the only row that says which dial these levels turn.
      {
        id: "tare-autonomy:scope",
        title: gt`tare autonomy, for this project`,
        disabled: true,
        onPress: () => undefined,
      },
      ...LEVELS.map((value) => ({
        id: `tare-autonomy:${value}`,
        title: label[value],
        subtitle: detail[value],
        selected: state.dial === value,
        disabled: !canSet,
        onPress: () => {
          if (value === state.dial) return;
          void setDial({
            environmentId,
            input: { threadId: thread.id, level: value },
          });
        },
      })),
      ...(note === null
        ? []
        : [{ id: "tare-autonomy:note", title: note, disabled: true, onPress: () => undefined }]),
    ],
  };
}

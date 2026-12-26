import { useNavigation } from "@react-navigation/native";
import {
  tareAutonomyDeciding,
  tareAutonomyFit,
  tareAutonomyLevelCopy,
  TARE_AUTONOMY_LEVELS,
} from "@t3tools/client-runtime/state/tare-library";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useTareAutonomy } from "./useTareAutonomy";

/**
 * tare's autonomy in the thread title menu: the level this conversation carries on at, the dial
 * for its project, and the way to what the supervisor did. Absent where `useTareAutonomy` is.
 * `deciding` is what the header says while the supervisor works out what to do about a stop.
 */
export function useTareAutonomyMenuItem(
  threadRef: ScopedThreadRef | null,
): { readonly item: AppBarMenuItem; readonly deciding: string | null } | null {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const autonomy = useTareAutonomy(threadRef);
  if (threadRef === null || autonomy === null) return null;

  const { state, level, thread } = autonomy;
  const copy = tareAutonomyLevelCopy(m);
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
  const deciding = tareAutonomyDeciding(autonomy, m);
  const item: AppBarMenuItem = {
    id: `tare-autonomy:${level}:${state.dial}:${deciding === null ? "idle" : "deciding"}`,
    title: gt`tare autonomy: ${{ level: copy[level].label }}`,
    icon: "arrow.clockwise",
    items: [
      ...(deciding === null
        ? []
        : [
            {
              id: "tare-autonomy:deciding",
              title: deciding.detail,
              disabled: true,
              onPress: () => undefined,
            },
          ]),
      // The web control's menu label, as the only row that says which dial these levels turn.
      {
        id: "tare-autonomy:scope",
        title: gt`tare autonomy, for this project`,
        disabled: true,
        onPress: () => undefined,
      },
      ...TARE_AUTONOMY_LEVELS.map((value) => ({
        id: `tare-autonomy:${value}`,
        title: copy[value].label,
        subtitle: copy[value].detail,
        selected: state.dial === value,
        disabled: !autonomy.canSet,
        onPress: () => autonomy.setLevel(value),
      })),
      ...(note === null
        ? []
        : [{ id: "tare-autonomy:note", title: note, disabled: true, onPress: () => undefined }]),
      {
        id: "tare-autonomy:activity",
        title: gt`What the supervisor did`,
        onPress: () => navigation.navigate("ThreadAutonomy", threadRef),
      },
    ],
  };
  return { item, deciding: deciding?.status ?? null };
}

import {
  tareAutonomyLevelCopy,
  TARE_AUTONOMY_LEVELS,
} from "@t3tools/client-runtime/state/tare-library";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, useMessages } from "gt-react";
import { InfinityIcon } from "lucide-react";

import { useTareAutonomy } from "../hooks/useTareAutonomy";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

/** "Set autonomy" for the open conversation, where its header shows the autonomy control. */
export function useCommandPaletteTareAutonomyItem(
  threadRef: ScopedThreadRef | null,
): CommandPaletteSubmenuItem | null {
  const gt = useGT();
  const m = useMessages();
  const autonomy = useTareAutonomy(threadRef);
  if (autonomy === null || !autonomy.canSet) return null;
  const copy = tareAutonomyLevelCopy(m);
  return {
    kind: "submenu",
    value: "action:set-tare-autonomy",
    searchTerms: ["set autonomy", "tare", "carry on", "supervisor", "keep going", "unattended"],
    title: gt`Set autonomy`,
    description: copy[autonomy.level].label,
    icon: <InfinityIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <InfinityIcon className={ADDON_ICON_CLASS} />,
    groups: [
      {
        value: "tare-autonomy",
        label: gt`tare autonomy, for this project`,
        items: TARE_AUTONOMY_LEVELS.map((level) => ({
          kind: "action",
          value: `tare-autonomy:${level}`,
          title: copy[level].label,
          description: copy[level].detail,
          searchTerms: [copy[level].label, "autonomy"],
          icon: <InfinityIcon className={ITEM_ICON_CLASS} />,
          ...(autonomy.state.dial === level
            ? {
                titleTrailingContent: (
                  <span className="text-xs text-muted-foreground/70">
                    <T context="the theme or mode in use now">Current</T>
                  </span>
                ),
              }
            : {}),
          run: async () => autonomy.setLevel(level),
        })),
      },
    ],
  };
}

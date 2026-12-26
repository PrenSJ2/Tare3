import { tareMemoryNeedsYouDecisions } from "@t3tools/client-runtime/state/tare-library";
import { tareStaleNeedsYouDecisions } from "@t3tools/client-runtime/state/tare-memory";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT } from "gt-react-native";
import { useEffect } from "react";

import { useEnvironments } from "../../state/environments";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { registerNeedsYouDecisionSource } from "../../state/needsYou";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareMemoryEnvironment } from "../../state/tareMemory";

/**
 * tare's `tare memory: …` line in Needs you's "To decide", for the first environment, as the
 * Library opens on. Mounted with the tabs, so the badge counts it.
 */
export function TareMemoryNeedsYouSource() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const environmentId = environments[0]?.environmentId ?? null;
  const controls = useWorkspaceTabControls();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers with the app-wide Needs you registry, and removes itself
  useEffect(() => {
    if (environmentId === null) return;
    const attention = tareLibraryEnvironment.attention({ environmentId, input: {} });
    const stale = tareMemoryEnvironment.stale({ environmentId, input: {} });
    const open = async () => controls?.dispatch({ type: "select", tab: "library" });
    const decisionsAtom = Atom.make((get) => [
      ...tareMemoryNeedsYouDecisions({
        // Each waiting proposal has its own row (TareProposalDecisions); this source adds only
        // what is due for review, so proposals are not counted twice.
        attention: dueOnly(AsyncResult.getOrElse(get(attention), () => null)),
        proposalsText: (count) =>
          gt`${plural(
            { count },
            {
              one: part`${{ count }} memory proposal waits for you`,
              other: part`${{ count }} memory proposals wait for you`,
            },
          )}`,
        dueText: (count) =>
          gt`${plural(
            { count },
            {
              one: part`${{ count }} saved memory is due for review`,
              other: part`${{ count }} saved memories are due for review`,
            },
          )}`,
        openLabel: gt({ context: "button, opens memory in the Library" })`Review`,
        open,
      }),
      ...tareStaleNeedsYouDecisions({
        stale: AsyncResult.getOrElse(get(stale), () => null)?.entries ?? null,
        text: (count) =>
          gt`${plural(
            { count },
            {
              one: part`${{ count }} saved memory may be out of date`,
              other: part`${{ count }} saved memories may be out of date`,
            },
          )}`,
        openLabel: gt({ context: "button, opens memory in the Library" })`Review`,
        open,
      }),
    ]);
    return registerNeedsYouDecisionSource({ id: "tare-memory", decisionsAtom });
  }, [environmentId, gt, controls]);
  return null;
}

function dueOnly<A extends { readonly proposals: number }>(attention: A | null): A | null {
  return attention === null ? null : { ...attention, proposals: 0 };
}

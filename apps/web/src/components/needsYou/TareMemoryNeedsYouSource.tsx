import { useAtomValue } from "@effect/atom-react";
import { tareMemoryNeedsYouDecisions } from "@t3tools/client-runtime/state/tare-library";
import { tareStaleNeedsYouDecisions } from "@t3tools/client-runtime/state/tare-memory";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT } from "gt-react";
import { useEffect } from "react";

import { registerNeedsYouDecisionSource } from "~/state/needsYou";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { tareLibraryEnvironment } from "~/state/tareLibrary";
import { tareMemoryEnvironment } from "~/state/tareMemory";

/**
 * tare's `tare memory: …` line in Needs you's "To decide": the proposals waiting, the entries due
 * for review and the ones whose files have changed, each opening the Library on them. Mounted
 * with the badge.
 */
export function TareMemoryNeedsYouSource() {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers with the app-wide Needs you registry, and removes itself
  useEffect(() => {
    if (environmentId === null) return;
    const attention = tareLibraryEnvironment.attention({ environmentId, input: {} });
    const stale = tareMemoryEnvironment.stale({ environmentId, input: {} });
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
        open: () =>
          navigate({
            to: "/library/memory",
            search: { env: environmentId, filter: "needs-a-look" },
          }),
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
        open: () =>
          navigate({
            to: "/library/memory",
            search: { env: environmentId, filter: "out-of-date" },
          }),
      }),
    ]);
    return registerNeedsYouDecisionSource({ id: "tare-memory", decisionsAtom });
  }, [environmentId, gt, navigate]);
  return null;
}

function dueOnly<A extends { readonly proposals: number }>(attention: A | null): A | null {
  return attention === null ? null : { ...attention, proposals: 0 };
}

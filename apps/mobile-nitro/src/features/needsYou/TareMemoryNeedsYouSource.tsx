import { useAtomValue } from "@effect/atom-react";
import { tareMemoryNeedsYouDecisions } from "@t3tools/client-runtime/state/tare-library";
import { tareStaleNeedsYouDecisions } from "@t3tools/client-runtime/state/tare-memory";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural } from "gt-i18n";
import { useEffect } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { openTabDetail } from "../../navigation/rootNavigation.ts";
import { registerNeedsYouDecisionSource } from "../../state/needsYou.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  libraryEnvironmentsAtom,
  libraryMemoryViewAtom,
  libraryPlaceAtom,
  tareLibraryEnvironment,
  tareMemoryEnvironment,
} from "../../state/tareLibrary.ts";

/**
 * tare's `tare memory: …` line in Needs you's "To decide", for the first environment, as the
 * Library opens on.
 */
export function TareMemoryNeedsYouSource() {
  const m = useMessages();
  const environmentId = useAtomValue(
    libraryEnvironmentsAtom,
    (environments) => environments[0]?.environmentId ?? null,
  );
  useEffect(() => {
    if (environmentId === null) return;
    const attention = tareLibraryEnvironment.attention({ environmentId, input: {} });
    const stale = tareMemoryEnvironment.stale({ environmentId, input: {} });
    const open = async (kind: "due" | "out-of-date") => {
      appAtomRegistry.set(libraryMemoryViewAtom, { kind });
      appAtomRegistry.set(libraryPlaceAtom, { view: "memory", coverage: false });
      openTabDetail("SettingsTab", "Library");
    };
    const decisionsAtom = Atom.make((get) => [
      ...tareMemoryNeedsYouDecisions({
        // Each waiting proposal has its own row (TareProposalDecisions); this source adds only
        // what is due for review, so proposals are not counted twice.
        attention: dueOnly(AsyncResult.getOrElse(get(attention), () => null)),
        proposalsText: (count) =>
          m(
            msg`${plural(
              { count },
              {
                one: part`${{ count }} memory proposal waits for you`,
                other: part`${{ count }} memory proposals wait for you`,
              },
            )}`,
          ),
        dueText: (count) =>
          m(
            msg`${plural(
              { count },
              {
                one: part`${{ count }} saved memory is due for review`,
                other: part`${{ count }} saved memories are due for review`,
              },
            )}`,
          ),
        openLabel: m(msg({ context: "button, opens memory in the Library" })`Review`),
        open: () => open("due"),
      }),
      ...tareStaleNeedsYouDecisions({
        stale: AsyncResult.getOrElse(get(stale), () => null)?.entries ?? null,
        text: (count) =>
          m(
            msg`${plural(
              { count },
              {
                one: part`${{ count }} saved memory may be out of date`,
                other: part`${{ count }} saved memories may be out of date`,
              },
            )}`,
          ),
        openLabel: m(msg({ context: "button, opens memory in the Library" })`Review`),
        open: () => open("out-of-date"),
      }),
    ]);
    return registerNeedsYouDecisionSource({ id: "tare-memory", decisionsAtom });
  }, [environmentId, m]);
  return null;
}

function dueOnly<A extends { readonly proposals: number }>(attention: A | null): A | null {
  return attention === null ? null : { ...attention, proposals: 0 };
}

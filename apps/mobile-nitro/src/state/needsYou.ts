import {
  createNeedsYouAtoms,
  createNeedsYouDecisions,
  type NeedsYouDecisionSource,
} from "@t3tools/client-runtime/state/needs-you";
import { createNeedsYouTodayAtoms } from "@t3tools/client-runtime/state/needs-you-today";

import { onAppStateChange } from "../platform/deviceSignals.ts";
import { appAtomRegistry } from "./registry.ts";
import {
  environmentProjects,
  environmentThreadDetails,
  environmentThreadShells,
} from "./threads.ts";

const decisions = createNeedsYouDecisions();

/** For features that ask the developer to decide something (memory proposals, skill drafts). */
export function registerNeedsYouDecisionSource(source: NeedsYouDecisionSource) {
  return decisions.register(appAtomRegistry, source);
}

export const needsYou = createNeedsYouAtoms({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
  projectAtom: environmentProjects.projectAtom,
  decisionsAtom: decisions.decisionsAtom,
});

export const needsYouToday = createNeedsYouTodayAtoms({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  projectAtom: environmentProjects.projectAtom,
  onWake: (wake) =>
    onAppStateChange((state) => {
      if (state === "active") wake();
    }),
});

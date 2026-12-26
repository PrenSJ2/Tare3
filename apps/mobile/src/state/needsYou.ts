import {
  createNeedsYouAtoms,
  createNeedsYouDecisions,
  type NeedsYouDecisionSource,
} from "@t3tools/client-runtime/state/needs-you";
import { createNeedsYouTodayAtoms } from "@t3tools/client-runtime/state/needs-you-today";
import { AppState } from "react-native";

import { appAtomRegistry } from "./atom-registry";
import { environmentProjects } from "./projects";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

const decisions = createNeedsYouDecisions();

/**
 * For features that ask the developer to decide something (memory proposals, skill drafts).
 * @public The Library registers its sources here.
 */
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
  onWake: (wake) => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") wake();
    });
    return () => subscription.remove();
  },
});

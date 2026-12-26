import {
  createNeedsYouAtoms,
  createNeedsYouDecisions,
  type NeedsYouDecisionSource,
} from "@t3tools/client-runtime/state/needs-you";
import { createNeedsYouTodayAtoms } from "@t3tools/client-runtime/state/needs-you-today";

import { appAtomRegistry } from "../rpc/atomRegistry";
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
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  },
});

import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { createTareProposalDecisionSource } from "@t3tools/client-runtime/state/tare-library";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { StackActions } from "@react-navigation/native";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { registerNeedsYouDecisionSource } from "../../state/needsYou";
import { environmentPresentations } from "../../state/presentation";
import { tareLibraryEnvironment } from "../../state/tareLibrary";

// The Library opens on the first machine, so Needs you asks about that machine's tare.
const libraryEnvironmentIdAtom = Atom.make(
  (get): EnvironmentId | null =>
    get(environmentPresentations.presentationsAtom).keys().next().value ?? null,
).pipe(Atom.withLabel("tare-library:needs-you-environment"));

/** Puts tare's memory proposals in Needs you, beside the conversations waiting on an answer. */
export function TareProposalDecisions() {
  const gt = useGT();
  const m = useMessages();
  const keepLabel = gt({ context: "verb, accept a proposal" })`Keep`;
  const rejectLabel = gt({ context: "verb, decline a memory proposal" })`Reject`;
  const reviewLabel = gt({ context: "verb, open a memory proposal in the Library" })`Review`;
  const rejectReasonLabel = gt({
    context: "names the field for why a memory proposal is rejected",
  })`Why not?`;
  const rejectReasonHint = gt({
    context: "placeholder of the field for why a memory proposal is rejected; it may stay empty",
  })`Why not? (optional)`;
  const failedLabel = gt`That did not go through.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Needs you holds its decision sources in the atom registry; this one follows the language its labels are in
  useEffect(
    () =>
      registerNeedsYouDecisionSource(
        createTareProposalDecisionSource({
          environmentIdAtom: libraryEnvironmentIdAtom,
          memoryAtom: (environmentId) =>
            tareLibraryEnvironment.memory({ environmentId, input: {} }),
          canDecideAtom: (environmentId) =>
            tareLibraryEnvironment.keep.permissionAtom(environmentId),
          labels: {
            keep: keepLabel,
            reject: rejectLabel,
            review: reviewLabel,
            rejectReason: rejectReasonLabel,
            rejectReasonHint,
          },
          keep: async (environmentId, proposal) => {
            const result = await runAtomCommand(
              appAtomRegistry,
              tareLibraryEnvironment.keep,
              { environmentId, input: { id: proposal.id } },
              { reportFailure: false },
            );
            if (result._tag === "Failure") {
              const error = squashAtomCommandFailure(result);
              throw new Error(
                (error instanceof Error ? errorDisplayMessage(error, m) : null) ?? failedLabel,
              );
            }
          },
          reject: async (environmentId, proposal, reason) => {
            const result = await runAtomCommand(
              appAtomRegistry,
              tareLibraryEnvironment.reject,
              { environmentId, input: { id: proposal.id, reason } },
              { reportFailure: false },
            );
            if (result._tag === "Failure") {
              const error = squashAtomCommandFailure(result);
              throw new Error(
                (error instanceof Error ? errorDisplayMessage(error, m) : null) ?? failedLabel,
              );
            }
          },
          review: async (environmentId, proposal) =>
            whenRootNavigationReady(() =>
              rootNavigationRef.dispatch(
                StackActions.push(proposal.trait === undefined ? "LibraryMemory" : "LibraryTrait", {
                  environmentId,
                  item: `proposal:${proposal.id}`,
                }),
              ),
            ),
        }),
      ),
    [keepLabel, rejectLabel, reviewLabel, rejectReasonLabel, rejectReasonHint, failedLabel, m],
  );
  return null;
}

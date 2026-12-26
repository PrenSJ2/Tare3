import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { createTareProposalDecisionSource } from "@t3tools/client-runtime/state/tare-library";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { registerNeedsYouDecisionSource } from "~/state/needsYou";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { tareLibraryEnvironment } from "~/state/tareLibrary";

/** Puts tare's memory proposals in Needs you, beside the conversations waiting on an answer. */
export function TareProposalDecisions() {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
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
          environmentIdAtom: primaryEnvironmentIdAtom,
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
              throw new Error(
                thrownErrorMessage(squashAtomCommandFailure(result), m) ?? failedLabel,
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
              throw new Error(
                thrownErrorMessage(squashAtomCommandFailure(result), m) ?? failedLabel,
              );
            }
          },
          review: (environmentId, proposal) =>
            router.navigate({
              to: proposal.trait === undefined ? "/library/memory" : "/library/you",
              search: { env: environmentId, item: `proposal:${proposal.id}` },
            }),
        }),
      ),
    [
      keepLabel,
      rejectLabel,
      reviewLabel,
      rejectReasonLabel,
      rejectReasonHint,
      failedLabel,
      m,
      router,
    ],
  );
  return null;
}

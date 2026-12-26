import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { createTareLearningDecisionSource } from "@t3tools/client-runtime/state/tare-learning";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { registerNeedsYouDecisionSource } from "~/state/needsYou";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { tareLearningEnvironment } from "~/state/tareLearning";

/** Puts tare's lessons and skill drafts in Needs you, beside the conversations waiting on an answer. */
export function TareLearningDecisions() {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const acceptLesson = gt({ context: "verb, add a learned rule to CLAUDE.md" })`Add rule`;
  const acceptDraft = gt({ context: "verb, make a drafted skill usable by Claude" })`Install skill`;
  const reject = gt({ context: "verb, decline a learned rule or a drafted skill" })`Reject`;
  const review = gt({ context: "verb, open a lesson or skill draft in the Library" })`Review`;
  const rejectReason = gt({
    context: "names the field for why a memory proposal is rejected",
  })`Why not?`;
  const rejectReasonHint = gt({
    context: "placeholder of the field for why a memory proposal is rejected; it may stay empty",
  })`Why not? (optional)`;
  const failedLabel = gt`That did not go through.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Needs you holds its decision sources in the atom registry; this one follows the language its labels are in
  useEffect(() => {
    const settled = (result: AtomCommandResult<unknown, unknown>) => {
      if (result._tag === "Failure") {
        throw new Error(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? failedLabel);
      }
    };
    return registerNeedsYouDecisionSource(
      createTareLearningDecisionSource({
        environmentIdAtom: primaryEnvironmentIdAtom,
        lessonsAtom: tareLearningEnvironment.lessons,
        draftsAtom: tareLearningEnvironment.drafts,
        canDecideAtom: (environmentId) =>
          tareLearningEnvironment.settleLesson.permissionAtom(environmentId),
        labels: { acceptLesson, acceptDraft, reject, review, rejectReason, rejectReasonHint },
        acceptLesson: async (environmentId, lesson) =>
          settled(
            await runAtomCommand(
              appAtomRegistry,
              tareLearningEnvironment.settleLesson,
              { environmentId, input: { number: lesson.number, accept: true } },
              { reportFailure: false },
            ),
          ),
        acceptDraft: async (environmentId, draft) =>
          settled(
            await runAtomCommand(
              appAtomRegistry,
              tareLearningEnvironment.acceptDraft,
              { environmentId, input: { name: draft.name } },
              { reportFailure: false },
            ),
          ),
        rejectLesson: async (environmentId, lesson) =>
          settled(
            await runAtomCommand(
              appAtomRegistry,
              tareLearningEnvironment.settleLesson,
              { environmentId, input: { number: lesson.number, accept: false } },
              { reportFailure: false },
            ),
          ),
        rejectDraft: async (environmentId, draft) =>
          settled(
            await runAtomCommand(
              appAtomRegistry,
              tareLearningEnvironment.rejectDraft,
              { environmentId, input: { name: draft.name } },
              { reportFailure: false },
            ),
          ),
        review: (environmentId, item) =>
          router.navigate({ to: "/library/learning", search: { env: environmentId, item } }),
      }),
    );
  }, [
    acceptLesson,
    acceptDraft,
    reject,
    review,
    rejectReason,
    rejectReasonHint,
    failedLabel,
    m,
    router,
  ]);
  return null;
}

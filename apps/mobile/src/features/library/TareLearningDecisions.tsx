import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { createTareLearningDecisionSource } from "@t3tools/client-runtime/state/tare-learning";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { StackActions } from "@react-navigation/native";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { registerNeedsYouDecisionSource } from "../../state/needsYou";
import { environmentPresentations } from "../../state/presentation";
import { tareLearningEnvironment } from "../../state/tareLearning";

// The Library opens on the first machine, so Needs you asks about that machine's tare.
const libraryEnvironmentIdAtom = Atom.make(
  (get): EnvironmentId | null =>
    get(environmentPresentations.presentationsAtom).keys().next().value ?? null,
).pipe(Atom.withLabel("tare-learning:needs-you-environment"));

/** Puts tare's lessons and skill drafts in Needs you, beside the conversations waiting on an answer. */
export function TareLearningDecisions() {
  const gt = useGT();
  const m = useMessages();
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
      if (result._tag !== "Failure") return;
      const error = squashAtomCommandFailure(result);
      throw new Error(
        (error instanceof Error ? errorDisplayMessage(error, m) : null) ?? failedLabel,
      );
    };
    return registerNeedsYouDecisionSource(
      createTareLearningDecisionSource({
        environmentIdAtom: libraryEnvironmentIdAtom,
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
        review: async (environmentId, item) =>
          whenRootNavigationReady(() =>
            rootNavigationRef.dispatch(
              StackActions.push("LibraryLearning", { environmentId, item }),
            ),
          ),
      }),
    );
  }, [acceptLesson, acceptDraft, reject, review, rejectReason, rejectReasonHint, failedLabel, m]);
  return null;
}

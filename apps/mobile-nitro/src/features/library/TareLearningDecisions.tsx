import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { createTareLearningDecisionSource } from "@t3tools/client-runtime/state/tare-learning";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useEffect } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { openTabDetail } from "../../navigation/rootNavigation.ts";
import { registerNeedsYouDecisionSource } from "../../state/needsYou.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { tareLearningEnvironment } from "../../state/tareLearning.ts";
import { libraryEnvironmentsAtom } from "../../state/tareLibrary.ts";

// The Library opens on the first machine, so Needs you asks about that machine's tare.
const libraryEnvironmentIdAtom = Atom.make(
  (get): EnvironmentId | null => get(libraryEnvironmentsAtom)[0]?.environmentId ?? null,
).pipe(Atom.withLabel("nitro:tare-learning:needs-you-environment"));

/** Puts tare's lessons and skill drafts in Needs you, beside the conversations waiting on an answer. */
export function TareLearningDecisions() {
  const m = useMessages();
  useEffect(() => {
    const settled = (result: AtomCommandResult<unknown, unknown>) => {
      if (result._tag !== "Failure") return;
      const error = squashAtomCommandFailure(result);
      throw new Error(
        (error instanceof Error ? errorDisplayMessage(error, m) : null) ??
          m(msg("That did not go through.")),
      );
    };
    return registerNeedsYouDecisionSource(
      createTareLearningDecisionSource({
        environmentIdAtom: libraryEnvironmentIdAtom,
        lessonsAtom: tareLearningEnvironment.lessons,
        draftsAtom: tareLearningEnvironment.drafts,
        canDecideAtom: (environmentId) =>
          tareLearningEnvironment.settleLesson.permissionAtom(environmentId),
        labels: {
          acceptLesson: m(msg({ context: "verb, add a learned rule to CLAUDE.md" })`Add rule`),
          acceptDraft: m(
            msg({ context: "verb, make a drafted skill usable by Claude" })`Install skill`,
          ),
          reject: m(msg({ context: "verb, decline a learned rule or a drafted skill" })`Reject`),
          review: m(msg({ context: "verb, open a lesson or skill draft in the Library" })`Review`),
          rejectReason: m(
            msg({ context: "names the field for why a memory proposal is rejected" })`Why not?`,
          ),
          rejectReasonHint: m(
            msg({
              context:
                "placeholder of the field for why a memory proposal is rejected; it may stay empty",
            })`Why not? (optional)`,
          ),
        },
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
          openTabDetail("SettingsTab", "LibraryLearning", { environmentId, item }),
      }),
    );
  }, [m]);
  return null;
}

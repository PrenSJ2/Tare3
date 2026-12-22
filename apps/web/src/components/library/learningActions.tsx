import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";

import { Button } from "~/components/ui/button";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { tareLearningEnvironment } from "~/state/tareLearning";
import { useAtomCommand } from "~/state/use-atom-command";

/** A refused or failed decision says why; the server's reasons (a conflict, a missing draft) matter. */
export function useLearningOutcome() {
  const gt = useGT();
  const m = useMessages();
  return (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Action failed`,
          description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
        }),
      );
    }
    return false;
  };
}

/** Install a skill tare drafted, or drop it for good. */
export function SkillDraftActions({
  environmentId,
  name,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
}) {
  const accept = useAtomCommand(tareLearningEnvironment.acceptDraft);
  const reject = useAtomCommand(tareLearningEnvironment.rejectDraft);
  const settled = useLearningOutcome();
  const canDecide = useAtomValue(tareLearningEnvironment.acceptDraft.permissionAtom(environmentId));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!canDecide}
          onClick={async () => {
            settled(await accept({ environmentId, input: { name } }));
          }}
        >
          <T context="verb, make a drafted skill usable by Claude">Install skill</T>
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!canDecide}
          onClick={async () => {
            settled(await reject({ environmentId, input: { name } }));
          }}
        >
          <T context="verb, decline a drafted skill">Reject</T>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        <T>
          Installing moves it into your skills, where Claude can use it. Rejecting deletes the
          draft, and tare will not draft this procedure again.
        </T>
      </p>
    </div>
  );
}

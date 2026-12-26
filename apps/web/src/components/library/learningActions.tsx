import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";

import { Button } from "~/components/ui/button";
import { tareLearningEnvironment } from "~/state/tareLearning";
import { useAtomCommand } from "~/state/use-atom-command";

import { useDecisionOutcome } from "./libraryDetail";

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
  const settled = useDecisionOutcome();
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

import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareLesson } from "@t3tools/contracts/tare/learning";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { tareLearningEnvironment } from "~/state/tareLearning";
import { useAtomCommand } from "~/state/use-atom-command";

import { useDecisionOutcome } from "./libraryDetail";

/**
 * Accept and Reject. Reject opens the "Why not?" line Needs you asks with, so one press never
 * rejects; neither a lesson nor a draft keeps what is typed.
 */
function DecisionActions(props: {
  readonly accept: ReactNode;
  readonly disabled: boolean;
  readonly onDecide: (accept: boolean) => Promise<unknown>;
}) {
  const gt = useGT();
  const [rejecting, setRejecting] = useState(false);
  const [running, setRunning] = useState(false);
  const decide = async (accept: boolean) => {
    if (running) return;
    setRunning(true);
    await props.onDecide(accept);
    setRunning(false);
    setRejecting(false);
  };
  const disabled = props.disabled || running;
  const reason = gt({
    context: "placeholder of the field for why a memory proposal is rejected; it may stay empty",
  })`Why not? (optional)`;
  return rejecting ? (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void decide(false);
      }}
    >
      <Input
        autoFocus
        aria-label={reason}
        placeholder={reason}
        readOnly={running}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !running) setRejecting(false);
        }}
      />
      <Button type="submit" size="sm" disabled={disabled}>
        <T context="verb, decline a lesson">Reject</T>
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={running}
        onClick={() => setRejecting(false)}
      >
        <T>Cancel</T>
      </Button>
    </form>
  ) : (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={disabled} onClick={() => void decide(true)}>
        {props.accept}
      </Button>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => setRejecting(true)}>
        <T context="verb, decline a lesson">Reject</T>
      </Button>
    </div>
  );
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
  const settled = useDecisionOutcome();
  const canDecide = useAtomValue(tareLearningEnvironment.acceptDraft.permissionAtom(environmentId));
  return (
    <div className="flex flex-col gap-2">
      <DecisionActions
        accept={<T context="verb, make a drafted skill usable by Claude">Install skill</T>}
        disabled={!canDecide}
        onDecide={async (install) =>
          settled(await (install ? accept : reject)({ environmentId, input: { name } }))
        }
      />
      <p className="text-xs text-muted-foreground">
        <T>
          Installing moves it into your skills, where Claude can use it. Rejecting deletes the
          draft, and tare will not draft this procedure again.
        </T>
      </p>
    </div>
  );
}

/** Add a waiting lesson to CLAUDE.md or reject it; a rejected one can be proposed again. */
export function LessonActions({
  environmentId,
  lesson,
}: {
  readonly environmentId: EnvironmentId;
  readonly lesson: Pick<TareLesson, "number" | "status">;
}) {
  const settle = useAtomCommand(tareLearningEnvironment.settleLesson);
  const repropose = useAtomCommand(tareLearningEnvironment.reproposeLesson);
  const settled = useDecisionOutcome();
  const canDecide = useAtomValue(
    tareLearningEnvironment.settleLesson.permissionAtom(environmentId),
  );
  if (lesson.status === "rejected") {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={!canDecide}
            onClick={async () => {
              settled(await repropose({ environmentId, input: { number: lesson.number } }));
            }}
          >
            <T context="verb, put a rejected lesson back to waiting for a decision">
              Propose again
            </T>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>You rejected this lesson. Proposing it again puts it back in Needs you.</T>
        </p>
      </div>
    );
  }
  if (lesson.status !== "proposed") return null;
  return (
    <div className="flex flex-col gap-2">
      <DecisionActions
        accept={<T context="verb, add a learned rule to CLAUDE.md">Add rule</T>}
        disabled={!canDecide}
        onDecide={async (accept) =>
          settled(await settle({ environmentId, input: { number: lesson.number, accept } }))
        }
      />
      <p className="text-xs text-muted-foreground">
        <T>
          Adding it writes the rule into your global CLAUDE.md, so every Claude Code session on this
          machine reads it. Rejecting keeps tare from proposing it again.
        </T>
      </p>
    </div>
  );
}

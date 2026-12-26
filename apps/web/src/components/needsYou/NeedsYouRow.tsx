import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import {
  needsYouDecisionGroupTitle,
  needsYouDecisionNote,
  needsYouPromptText,
  needsYouQuickReply,
  needsYouQuickReplyAnswers,
  needsYouWhere,
  type NeedsYouDecision,
  type NeedsYouDecisionAction,
  type NeedsYouDecisionGroup,
  type NeedsYouEntry,
} from "@t3tools/client-runtime/state/needs-you";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { PUSH_HOOKS_APPROVAL_QUESTION } from "@t3tools/client-runtime/state/thread-requests";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ApprovalText } from "../chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Input } from "../ui/input";

// More picks than this read better in the conversation itself.
const MAX_INLINE_OPTIONS = 4;

function RowFrame(props: {
  /** Null when the heading above the row already says it. */
  readonly where: string | null;
  readonly tone: "waiting" | "decision";
  readonly since: string;
  readonly children: ReactNode;
  readonly actions: ReactNode;
  readonly error: string | null;
}) {
  return (
    <li className="flex flex-col gap-2 border-b border-border py-3 last:border-b-0">
      {props.where === null ? null : (
        <div className="flex min-w-0 items-baseline gap-2 text-xs">
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-medium",
              props.tone === "waiting" ? "text-warning-foreground" : "text-info-foreground",
            )}
          >
            {props.where}
          </span>
          <span className="shrink-0 text-muted-foreground">
            <RelativeTime timestamp={props.since} />
          </span>
        </div>
      )}
      <div className="flex min-w-0 items-baseline gap-3">
        <div className="min-w-0 flex-1 text-sm leading-snug">{props.children}</div>
        {props.where === null && props.since !== "" ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            <RelativeTime timestamp={props.since} />
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{props.actions}</div>
      {props.error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {props.error}
        </p>
      ) : null}
    </li>
  );
}

function failureText(result: AtomCommandResult<unknown, unknown>, fallback: string) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

export function NeedsYouRow({ entry }: { entry: NeedsYouEntry }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");

  const open = (
    <Button
      size="sm"
      variant="outline"
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(entry.thread),
        })
      }
    >
      <T context="verb, opens the conversation">Open</T>
    </Button>
  );

  const respond = async (run: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    if (!canRespond || responding) return;
    setResponding(true);
    setError(null);
    const result = await run();
    setError(failureText(result, gt`That answer did not reach the conversation.`));
    setResponding(false);
    return result;
  };

  if (entry.kind === "approval") {
    const { approval } = entry;
    return (
      <RowFrame
        where={needsYouWhere(entry)}
        tone="waiting"
        since={entry.waitingSince}
        error={error}
        actions={
          <>
            <ComposerPendingApprovalActions
              environmentId={entry.thread.environmentId}
              requestId={approval.requestId}
              isResponding={responding}
              canRespond={approval.responseCapability === "live"}
              disabled={!canRespond}
              options={approval.options}
              onRespondToApproval={(requestId, decision: ProviderApprovalDecision) =>
                respond(() =>
                  respondToApproval({
                    environmentId: entry.thread.environmentId,
                    input: { threadId: entry.thread.threadId, requestId, decision },
                  }),
                )
              }
            />
            {open}
          </>
        }
      >
        {approval.pushHooks ? (
          <p>{messages(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
        ) : (
          <ApprovalText text={approval.detail || approval.requestKind} />
        )}
        {approval.responseCapability !== "live" ? (
          <p className="mt-1 text-xs text-warning-foreground">
            <T>The agent stopped before you answered. Open the conversation to carry on.</T>
          </p>
        ) : null}
      </RowFrame>
    );
  }

  if (entry.kind === "question") {
    const { request } = entry;
    const quick = needsYouQuickReply(request);
    const send = (answer: { option: string } | { text: string }) => {
      const answers = needsYouQuickReplyAnswers(request, answer);
      if (answers === null) return;
      void respond(() =>
        respondToUserInput({
          environmentId: entry.thread.environmentId,
          input: { threadId: entry.thread.threadId, requestId: request.requestId, answers },
        }),
      ).then((result) => {
        if (result?._tag === "Success") {
          setReply("");
          setReplying(false);
        }
      });
    };
    const disabled = !canRespond || responding;
    return (
      <RowFrame
        where={needsYouWhere(entry)}
        tone="waiting"
        since={entry.waitingSince}
        error={error}
        actions={
          <>
            {quick !== null && quick.options.length <= MAX_INLINE_OPTIONS
              ? quick.options.map((option) => (
                  <Button
                    key={option.value}
                    size="sm-multiline"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => send({ option: option.value })}
                  >
                    {option.label}
                  </Button>
                ))
              : null}
            {quick?.acceptsText && !replying ? (
              <Button size="sm" disabled={disabled} onClick={() => setReplying(true)}>
                <T context="verb, answers a question">Reply</T>
              </Button>
            ) : null}
            {open}
          </>
        }
      >
        <p className="whitespace-pre-wrap">
          {quick?.question ??
            request.questions[0]?.question ??
            gt`The agent is asking you something.`}
        </p>
        {request.questions.length > 1 ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {gt`And ${{ count: request.questions.length - 1 }} more. Open the conversation to answer them all.`}
          </p>
        ) : null}
        {replying ? (
          <form
            className="mt-2 flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              send({ text: reply });
            }}
          >
            <Input
              autoFocus
              aria-label={gt`Your answer`}
              placeholder={gt`Your answer`}
              value={reply}
              onChange={(event) => setReply(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setReplying(false);
              }}
            />
            <Button type="submit" size="sm" disabled={disabled || reply.trim().length === 0}>
              <T context="verb, sends an answer">Send</T>
            </Button>
          </form>
        ) : null}
      </RowFrame>
    );
  }

  return (
    <RowFrame
      where={needsYouWhere(entry)}
      tone="waiting"
      since={entry.waitingSince}
      error={null}
      actions={open}
    >
      <p className="text-muted-foreground">
        <T>Waiting on you. Open the conversation to see what it needs.</T>
      </p>
    </RowFrame>
  );
}

/** One heading of "To decide" and its rows; pressing the heading folds them away. */
export function NeedsYouDecisionGroupSection({ group }: { group: NeedsYouDecisionGroup }) {
  const messages = useMessages();
  const [expanded, setExpanded] = useState(true);
  return (
    <li>
      {/* The header's own inset would set its label right of the rows' text. */}
      <h3 className="-mx-2">
        <CollapsibleSectionHeader
          expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          accessory={<span className="font-normal tabular-nums">{group.decisions.length}</span>}
        >
          {needsYouDecisionGroupTitle(group, messages)}
        </CollapsibleSectionHeader>
      </h3>
      {expanded ? (
        <ul>
          {group.decisions.map((decision) => (
            <NeedsYouDecisionRow key={decision.key} decision={decision} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function NeedsYouDecisionRow({ decision }: { decision: NeedsYouDecision }) {
  const gt = useGT();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askingId, setAskingId] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  // The action whose field just closed: its button takes the focus the field held.
  const refocusId = useRef<string | null>(null);
  const asking = decision.actions.find((action) => action.id === askingId);
  const prompt = asking?.prompt;
  const text = prompt === undefined ? null : needsYouPromptText(prompt, typed);
  const run = (action: NeedsYouDecisionAction, line?: string) => {
    if (running) return;
    setRunning(true);
    setError(null);
    action
      .run(line)
      .then(() => {
        setAskingId(null);
        setTyped("");
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : gt`That did not go through.`),
      )
      .finally(() => setRunning(false));
  };
  const cancel = () => {
    refocusId.current = askingId;
    setAskingId(null);
    setTyped("");
  };
  return (
    <RowFrame
      where={needsYouDecisionNote(decision)}
      tone="decision"
      since={decision.raisedAt}
      error={error}
      actions={
        asking === undefined || prompt === undefined ? (
          decision.actions.map((action) => (
            <Button
              key={action.id}
              ref={(node) => {
                if (node === null || refocusId.current !== action.id) return;
                refocusId.current = null;
                node.focus();
              }}
              size="sm"
              variant={action.primary ? "default" : "outline"}
              disabled={running}
              onClick={() => {
                if (action.prompt === undefined) return run(action);
                setError(null);
                setAskingId(action.id);
              }}
            >
              {action.label}
            </Button>
          ))
        ) : (
          <form
            className="flex w-full items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (text !== null) run(asking, text);
            }}
          >
            <Input
              autoFocus
              aria-label={prompt.label}
              placeholder={prompt.placeholder}
              value={typed}
              readOnly={running}
              onChange={(event) => setTyped(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !running) cancel();
              }}
            />
            <Button type="submit" size="sm" disabled={running || text === null}>
              {asking.label}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={running} onClick={cancel}>
              <T>Cancel</T>
            </Button>
          </form>
        )
      }
    >
      <p>{decision.text}</p>
    </RowFrame>
  );
}

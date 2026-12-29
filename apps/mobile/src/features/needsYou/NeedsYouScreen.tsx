import { useAtomValue } from "@effect/atom-react";
import {
  groupNeedsYouDecisions,
  needsYouDecisionGroupTitle,
  needsYouDecisionNote,
  needsYouPromptText,
  needsYouQuickReply,
  needsYouQuickReplyAnswers,
  needsYouWhere,
  type NeedsYouDecision,
  type NeedsYouDecisionAction,
  type NeedsYouEntry,
} from "@t3tools/client-runtime/state/needs-you";
import {
  needsYouShownList,
  type NeedsYouList,
} from "@t3tools/client-runtime/state/needs-you-today";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  approvalTextParts,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import * as Atom from "effect/reactivity/Atom";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useEnvironments } from "../../state/environments";
import { needsYou, needsYouToday } from "../../state/needsYou";
import { tareOutsideSessionsEnvironment } from "../../state/tareOutsideSessions";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useApprovalOptions } from "../threads/PendingApprovalCard";
import { NeedsYouPills, NeedsYouTodaySections } from "./NeedsYouToday";
import { OutsideSessionsSection } from "./OutsideSessions";

// More picks than this read better in the conversation itself.
const MAX_INLINE_OPTIONS = 4;
const NO_ENTRIES = Atom.make<ReadonlyArray<NeedsYouEntry>>([]);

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
    <View className="gap-2 border-b border-border-subtle px-5 py-3.5">
      {props.where === null && props.since === "" ? null : (
        <View className="flex-row items-baseline gap-2">
          <Text
            numberOfLines={1}
            className={cn(
              "min-w-0 flex-1 font-t3-medium text-xs",
              props.tone === "waiting" ? "text-warning-foreground" : "text-primary",
            )}
          >
            {props.where}
          </Text>
          <Text className="text-xs text-foreground-muted">
            <RelativeTime timestamp={props.since} />
          </Text>
        </View>
      )}
      {props.children}
      <View className="flex-row flex-wrap gap-2">{props.actions}</View>
      {props.error !== null ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {props.error}
        </Text>
      ) : null}
    </View>
  );
}

function failureText(result: AtomCommandResult<unknown, unknown>, fallback: string) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

function NeedsYouRow({ entry }: { entry: NeedsYouEntry }) {
  const gt = useGT();
  const m = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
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
  const approvalOptions = useApprovalOptions(
    entry.thread.environmentId,
    entry.kind === "approval" ? entry.approval : {},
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
  const open = (
    <Button
      size="compact"
      label={gt({ context: "verb, opens the conversation" })`Open`}
      onPress={() =>
        selectDetail({
          name: "Thread",
          params: {
            environmentId: String(entry.thread.environmentId),
            threadId: String(entry.thread.threadId),
          },
        })
      }
    />
  );
  const where = needsYouWhere(entry);

  if (entry.kind === "approval") {
    const { approval } = entry;
    const live = approval.responseCapability === "live";
    const warning = approvalOptions.find((option) => option.warning)?.warning;
    const text = approval.pushHooks
      ? m(PUSH_HOOKS_APPROVAL_QUESTION)
      : approvalTextParts(approval.detail || approval.requestKind)
          .parts.map((part) => part.text)
          .join("");
    return (
      <RowFrame
        where={where}
        tone="waiting"
        since={entry.waitingSince}
        error={error}
        actions={
          <>
            {approvalOptions.map((option) => (
              <Button
                key={option.decision}
                size="compact"
                tone={option.decision === "accept" ? "contrast" : "secondary"}
                label={option.label}
                disabled={!canRespond || !live || responding}
                onPress={() =>
                  void respond(() =>
                    respondToApproval({
                      environmentId: entry.thread.environmentId,
                      input: {
                        threadId: entry.thread.threadId,
                        requestId: approval.requestId,
                        decision: option.decision,
                      },
                    }),
                  )
                }
              />
            ))}
            {open}
          </>
        }
      >
        <Text numberOfLines={4} className="font-mono text-sm text-foreground">
          {text}
        </Text>
        {warning ? <Text className="text-xs text-warning-foreground">{warning}</Text> : null}
        {!live ? (
          <Text className="text-xs text-warning-foreground">
            <T>The agent stopped before you answered. Open the conversation to carry on.</T>
          </Text>
        ) : null}
      </RowFrame>
    );
  }

  if (entry.kind === "question") {
    const { request } = entry;
    const quick = needsYouQuickReply(request);
    const disabled = !canRespond || responding;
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
    return (
      <RowFrame
        where={where}
        tone="waiting"
        since={entry.waitingSince}
        error={error}
        actions={
          <>
            {quick !== null && quick.options.length <= MAX_INLINE_OPTIONS
              ? quick.options.map((option) => (
                  <Button
                    key={option.value}
                    size="compact"
                    label={option.label}
                    disabled={disabled}
                    onPress={() => send({ option: option.value })}
                  />
                ))
              : null}
            {quick?.acceptsText && !replying ? (
              <Button
                size="compact"
                tone="contrast"
                label={gt({ context: "verb, answers a question" })`Reply`}
                disabled={disabled}
                onPress={() => setReplying(true)}
              />
            ) : null}
            {open}
          </>
        }
      >
        <Text className="text-base leading-snug text-foreground">
          {quick?.question ??
            request.questions[0]?.question ??
            gt`The agent is asking you something.`}
        </Text>
        {request.questions.length > 1 ? (
          <Text className="text-xs text-foreground-muted">
            {gt`And ${{ count: request.questions.length - 1 }} more. Open the conversation to answer them all.`}
          </Text>
        ) : null}
        {replying ? (
          <View className="gap-2">
            <TextInput
              autoFocus
              accessibilityLabel={gt`Your answer`}
              placeholder={gt`Your answer`}
              value={reply}
              onChangeText={setReply}
              editable={!responding}
              returnKeyType="send"
              onSubmitEditing={() => send({ text: reply })}
            />
            <View className="flex-row gap-2">
              <Button
                size="compact"
                tone="contrast"
                label={gt({ context: "verb, sends an answer" })`Send`}
                loading={responding}
                disabled={!canRespond || reply.trim().length === 0}
                onPress={() => send({ text: reply })}
              />
              <Button
                size="compact"
                tone="text"
                label={gt({ context: "verb, closes the answer field" })`Cancel`}
                onPress={() => setReplying(false)}
              />
            </View>
          </View>
        ) : null}
      </RowFrame>
    );
  }

  return (
    <RowFrame where={where} tone="waiting" since={entry.waitingSince} error={null} actions={open}>
      <Text className="text-base leading-snug text-foreground-muted">
        <T>Waiting on you. Open the conversation to see what it needs.</T>
      </Text>
    </RowFrame>
  );
}

/** One heading of "To decide"; pressing it folds its rows away. */
function DecisionGroupHeader(props: {
  readonly title: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.expanded }}
      onPress={props.onToggle}
      className="min-h-11 flex-row items-center gap-2 px-5 pt-2"
    >
      <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-sm text-foreground">
        {props.title}
      </Text>
      <Text className="text-xs text-foreground-muted">{props.count}</Text>
      <SymbolView
        name={props.expanded ? "chevron.down" : "chevron.right"}
        size={12}
        tintColorClassName="accent-chevron"
      />
    </Pressable>
  );
}

function NeedsYouDecisionRow({ decision }: { decision: NeedsYouDecision }) {
  const gt = useGT();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askingId, setAskingId] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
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
              size="compact"
              tone={action.primary ? "contrast" : "secondary"}
              label={action.label}
              disabled={running}
              onPress={() => {
                if (action.prompt === undefined) return run(action);
                setError(null);
                setAskingId(action.id);
              }}
            />
          ))
        ) : (
          <>
            <Button
              size="compact"
              tone="contrast"
              label={asking.label}
              loading={running}
              disabled={text === null}
              onPress={() => {
                if (text !== null) run(asking, text);
              }}
            />
            <Button
              size="compact"
              tone="text"
              label={gt({ context: "verb, closes the answer field" })`Cancel`}
              disabled={running}
              onPress={cancel}
            />
          </>
        )
      }
    >
      <Text className="text-base leading-snug text-foreground">{decision.text}</Text>
      {asking !== undefined && prompt !== undefined ? (
        <TextInput
          autoFocus
          accessibilityLabel={prompt.label}
          placeholder={prompt.placeholder}
          value={typed}
          onChangeText={setTyped}
          editable={!running}
          returnKeyType="done"
          onSubmitEditing={() => {
            if (text !== null) run(asking, text);
          }}
        />
      ) : null}
    </RowFrame>
  );
}

export function NeedsYouScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  // A visited tab stays mounted; only the shown one loads each waiting conversation's question.
  const active = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const entries = useAtomValue(active ? needsYou.entriesAtom : NO_ENTRIES);
  const decisions = useAtomValue(needsYou.decisionsAtom);
  const today = useAtomValue(needsYouToday.todayAtom);
  // The first environment, as the Library opens on; asked for only while this tab shows.
  const { environments } = useEnvironments();
  const outside = useAtomValue(
    tareOutsideSessionsEnvironment.sessions(
      active ? (environments[0]?.environmentId ?? null) : null,
    ),
  );
  const [picked, setPicked] = useState<NeedsYouList | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const count = entries.length + decisions.length;
  const counts = { waiting: count, working: today.working.length, done: today.doneCount };
  const shown = needsYouShownList(picked, counts);
  if (picked !== null && shown === null) setPicked(null);
  if (count === 0 && counts.working === 0 && counts.done === 0 && outside.length === 0) {
    return (
      <EmptyState
        variant="plain"
        title={gt`Nothing needs you`}
        detail={gt`Questions and requests from your conversations show here, most urgent first.`}
      />
    );
  }
  const projects = new Set(
    entries.flatMap((entry) => (entry.projectTitle === null ? [] : [entry.projectTitle])),
  ).size;
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      // The rows at the end of the list open a text field, which the keyboard would cover.
      automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
    >
      <NeedsYouPills counts={counts} shown={shown} onPick={setPicked} />
      {count === 0 ? (
        shown === null ? (
          <Text className="px-5 pb-1 pt-3 text-sm text-foreground-muted">
            {gt`Nothing needs you`}
          </Text>
        ) : null
      ) : shown === null || shown === "waiting" ? (
        <>
          <Text className="px-5 pb-1 pt-3 text-sm text-foreground-muted">
            {projects > 1
              ? gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} waiting across ${{ projects }} projects`,
                    other: part`${{ count }} waiting across ${{ projects }} projects`,
                  },
                )}`
              : gt`${plural(
                  { count },
                  { one: part`${{ count }} waiting`, other: part`${{ count }} waiting` },
                )}`}
          </Text>
          {entries.map((entry) => (
            <NeedsYouRow key={entry.key} entry={entry} />
          ))}
          <Text className="px-5 pb-1 pt-5 font-t3-medium text-xs uppercase tracking-[1.1px] text-foreground-muted">
            <T context="section heading, memory and skill decisions">To decide</T>
          </Text>
          {decisions.length > 0 ? (
            groupNeedsYouDecisions(decisions).flatMap((group) => [
              <DecisionGroupHeader
                key={group.key}
                title={needsYouDecisionGroupTitle(group, m)}
                count={group.decisions.length}
                expanded={!folded.has(group.key)}
                onToggle={() => {
                  const next = new Set(folded);
                  if (!next.delete(group.key)) next.add(group.key);
                  setFolded(next);
                }}
              />,
              ...(folded.has(group.key)
                ? []
                : group.decisions.map((decision) => (
                    <NeedsYouDecisionRow key={decision.key} decision={decision} />
                  ))),
            ])
          ) : (
            <Text className="px-5 py-3 text-sm text-foreground-muted">
              <T>Memory proposals and skill drafts will show here.</T>
            </Text>
          )}
        </>
      ) : null}
      <NeedsYouTodaySections today={today} shown={shown} />
      {shown === null ? <OutsideSessionsSection sessions={outside} /> : null}
    </ScreenScrollView>
  );
}

import { useAtomValue } from "@effect/atom-react";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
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
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  approvalTextParts,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { msg, part, plural } from "gt-i18n";
import { useState, type ReactNode } from "react";
import { Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { needsYou, needsYouToday } from "../../state/needsYou.ts";
import { libraryEnvironmentsAtom } from "../../state/tareLibrary.ts";
import { tareOutsideSessionsEnvironment } from "../../state/tareOutsideSessions.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { threadEnvironment } from "../../state/threads.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { dismissKeyboard } from "../../ui/uikit.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { useApprovalOptions } from "../thread/RequestCards.tsx";
import { NeedsYouPills, NeedsYouTodaySections } from "./NeedsYouToday.tsx";
import { OutsideSessionsSection } from "./OutsideSessions.tsx";

// More picks than this read better in the conversation itself.
const MAX_INLINE_OPTIONS = 4;

// Module-level, so the field is focused when it mounts and not again on each render.
function focusOnMount(input: TextInputRef | null) {
  input?.focus();
}

function RowFrame(props: {
  /** Null when the heading above the row already says it. */
  readonly where: string | null;
  readonly tone: "waiting" | "decision";
  readonly since: string;
  readonly children: ReactNode;
  readonly actions: ReactNode;
  readonly error: string | null;
}) {
  const theme = useTheme();
  const m = useMessages();
  return (
    <View>
      <View
        layout={{ gap: 8, paddingLeft: 20, paddingRight: 20, paddingTop: 14, paddingBottom: 14 }}
      >
        {props.where === null && props.since === "" ? null : (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              fontSize={12}
              fontWeight="medium"
              color={props.tone === "waiting" ? theme.warningForeground : theme.primaryText}
              numberOfLines={1}
              iosRenderer="label"
              layout={{ flex: 1 }}
            >
              {props.where ?? ""}
            </Text>
            <Text fontSize={12} color={theme.muted}>
              {formatCompactRelativeTime(props.since, m)}
            </Text>
          </View>
        )}
        {props.children}
        <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{props.actions}</View>
        {props.error === null ? null : (
          <Text fontSize={14} color={theme.danger} numberOfLines={0}>
            {props.error}
          </Text>
        )}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

function failureText(result: AtomCommandResult<unknown, unknown>, fallback: string) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

function NeedsYouRow({ entry }: { readonly entry: NeedsYouEntry }) {
  const theme = useTheme();
  const m = useMessages();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const typography = useAppearanceTypography();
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
    setError(failureText(result, m(msg("That answer did not reach the conversation."))));
    setResponding(false);
    return result;
  };
  const open = (
    <Button
      compact
      label={m(msg({ context: "verb, opens the conversation" })`Open`)}
      onPress={() =>
        openAppLink({
          kind: "thread",
          environmentId: entry.thread.environmentId,
          threadId: entry.thread.threadId,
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
          .parts.map((piece) => piece.text)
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
                compact
                tone={option.decision === "accept" ? "contrast" : "secondary"}
                label={option.label}
                disabled={!canRespond || !live || responding}
                onPress={() =>
                  void respond(() =>
                    runAtomCommand(
                      appAtomRegistry,
                      threadEnvironment.respondToApproval,
                      {
                        environmentId: entry.thread.environmentId,
                        input: {
                          threadId: entry.thread.threadId,
                          requestId: approval.requestId,
                          decision: option.decision,
                        },
                      },
                      { reportFailure: false },
                    ),
                  )
                }
              />
            ))}
            {open}
          </>
        }
      >
        <Text
          fontSize={14}
          {...(typography.monoFont === undefined ? {} : { font: typography.monoFont })}
          color={theme.foreground}
          numberOfLines={4}
        >
          {text}
        </Text>
        {warning ? (
          <Text fontSize={12} color={theme.warningForeground} numberOfLines={0}>
            {warning}
          </Text>
        ) : null}
        {live ? null : (
          <Text fontSize={12} color={theme.warningForeground} numberOfLines={0}>
            {m(msg("The agent stopped before you answered. Open the conversation to carry on."))}
          </Text>
        )}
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
      dismissKeyboard();
      void respond(() =>
        runAtomCommand(
          appAtomRegistry,
          threadEnvironment.respondToUserInput,
          {
            environmentId: entry.thread.environmentId,
            input: { threadId: entry.thread.threadId, requestId: request.requestId, answers },
          },
          { reportFailure: false },
        ),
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
                    compact
                    label={option.label}
                    disabled={disabled}
                    onPress={() => send({ option: option.value })}
                  />
                ))
              : null}
            {quick?.acceptsText && !replying ? (
              <Button
                compact
                tone="contrast"
                label={m(msg({ context: "verb, answers a question" })`Reply`)}
                disabled={disabled}
                onPress={() => setReplying(true)}
              />
            ) : null}
            {open}
          </>
        }
      >
        <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
          {quick?.question ??
            request.questions[0]?.question ??
            m(msg("The agent is asking you something."))}
        </Text>
        {request.questions.length > 1 ? (
          <Text fontSize={12} color={theme.muted} numberOfLines={0}>
            {m(
              msg`And ${{ count: request.questions.length - 1 }} more. Open the conversation to answer them all.`,
            )}
          </Text>
        ) : null}
        {replying ? (
          <View layout={{ gap: 8 }}>
            <View
              layout={{ paddingLeft: 12, paddingRight: 12 }}
              style={{ background: theme.groupedCard, cornerRadius: 12 }}
            >
              <TextInput
                defaultValue=""
                placeholder={m(msg("Your answer"))}
                onTextChanged={(change) => setReply(change.text)}
                ref={focusOnMount}
                layout={{ height: 44 }}
              />
            </View>
            <View layout={{ flexDirection: "row", gap: 8 }}>
              <Button
                compact
                tone="contrast"
                label={m(msg({ context: "verb, sends an answer" })`Send`)}
                disabled={disabled || reply.trim().length === 0}
                onPress={() => send({ text: reply })}
              />
              <Button
                compact
                tone="text"
                label={m(msg({ context: "verb, closes the answer field" })`Cancel`)}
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
      <Text fontSize={16} color={theme.muted} numberOfLines={0}>
        {m(msg("Waiting on you. Open the conversation to see what it needs."))}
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
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onToggle}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 44,
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 8,
      }}
    >
      <Text
        fontSize={14}
        fontWeight="medium"
        color={theme.foreground}
        numberOfLines={1}
        iosRenderer="label"
        layout={{ flex: 1 }}
      >
        {props.title}
      </Text>
      <Text fontSize={12} color={theme.muted}>
        {String(props.count)}
      </Text>
      <Icon
        name={props.expanded ? "chevron.down" : "chevron.right"}
        size={12}
        color={theme.chevron}
      />
    </Pressable>
  );
}

function NeedsYouDecisionRow({ decision }: { readonly decision: NeedsYouDecision }) {
  const theme = useTheme();
  const m = useMessages();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askingId, setAskingId] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const asking = decision.actions.find((action) => action.id === askingId);
  const prompt = asking?.prompt;
  const text = prompt === undefined ? null : needsYouPromptText(prompt, typed);
  const run = (action: NeedsYouDecisionAction, line?: string) => {
    if (running) return;
    dismissKeyboard();
    setRunning(true);
    setError(null);
    action
      .run(line)
      .then(() => {
        setAskingId(null);
        setTyped("");
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : m(msg("That did not go through."))),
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
              compact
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
              compact
              tone="contrast"
              label={asking.label}
              disabled={running || text === null}
              onPress={() => {
                if (text !== null) run(asking, text);
              }}
            />
            <Button
              compact
              tone="text"
              label={m(msg({ context: "verb, closes the answer field" })`Cancel`)}
              disabled={running}
              onPress={cancel}
            />
          </>
        )
      }
    >
      <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
        {decision.text}
      </Text>
      {prompt === undefined ? null : (
        <View
          layout={{ paddingLeft: 12, paddingRight: 12 }}
          style={{ background: theme.groupedCard, cornerRadius: 12 }}
        >
          <TextInput
            defaultValue=""
            placeholder={prompt.placeholder}
            onTextChanged={(change) => setTyped(change.text)}
            ref={focusOnMount}
            layout={{ height: 44 }}
          />
        </View>
      )}
    </RowFrame>
  );
}

/** apps/mobile's Needs you tab: conversations waiting on an answer, then what tare asks to decide. */
export function NeedsYouScreen() {
  const theme = useTheme();
  const m = useMessages();
  const paddingBottom = useListBottomPadding(28);
  const entries = useAtomValue(needsYou.entriesAtom);
  const decisions = useAtomValue(needsYou.decisionsAtom);
  const today = useAtomValue(needsYouToday.todayAtom);
  // The first environment, as the Library opens on.
  const outside = useAtomValue(
    tareOutsideSessionsEnvironment.sessions(
      useAtomValue(
        libraryEnvironmentsAtom,
        (environments) => environments[0]?.environmentId ?? null,
      ),
    ),
  );
  const [picked, setPicked] = useState<NeedsYouList | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const count = entries.length + decisions.length;
  const counts = { waiting: count, working: today.working.length, done: today.doneCount };
  const shown = needsYouShownList(picked, counts);
  if (picked !== null && shown === null) setPicked(null);
  const waitingShown = count > 0 && (shown === null || shown === "waiting");
  const projects = new Set(
    entries.flatMap((entry) => (entry.projectTitle === null ? [] : [entry.projectTitle])),
  ).size;
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{
          text: m(msg({ context: "navigation tab, what waits on the user" })`Needs you`),
        }}
      />
      {count === 0 && counts.working === 0 && counts.done === 0 && outside.length === 0 ? (
        <ListMessage
          icon="bell.badge"
          title={m(msg("Nothing needs you"))}
          detail={m(
            msg("Questions and requests from your conversations show here, most urgent first."),
          )}
        />
      ) : (
        <ScrollPage lazy paddingBottom={paddingBottom}>
          <NeedsYouPills key="pills" counts={counts} shown={shown} onPick={setPicked} />
          {count === 0 && shown === null ? (
            <Text
              key="nothing"
              fontSize={14}
              color={theme.muted}
              layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 4 }}
            >
              {m(msg("Nothing needs you"))}
            </Text>
          ) : null}
          {waitingShown ? (
            <Text
              key="summary"
              fontSize={14}
              color={theme.muted}
              layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 4 }}
            >
              {projects > 1
                ? m(
                    msg`${plural(
                      { count },
                      {
                        one: part`${{ count }} waiting across ${{ projects }} projects`,
                        other: part`${{ count }} waiting across ${{ projects }} projects`,
                      },
                    )}`,
                  )
                : m(
                    msg`${plural(
                      { count },
                      { one: part`${{ count }} waiting`, other: part`${{ count }} waiting` },
                    )}`,
                  )}
            </Text>
          ) : null}
          {waitingShown
            ? entries.map((entry) => <NeedsYouRow key={entry.key} entry={entry} />)
            : null}
          {waitingShown ? (
            <Text
              key="to-decide"
              fontSize={12}
              fontWeight="medium"
              color={theme.muted}
              layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 4 }}
            >
              {m(
                msg({ context: "section heading, memory and skill decisions" })`To decide`,
              ).toLocaleUpperCase()}
            </Text>
          ) : null}
          {!waitingShown ? null : decisions.length > 0 ? (
            // Headings and rows stay siblings: the lazy page draws each as it scrolls into view.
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
            <Text
              key="no-decisions"
              fontSize={14}
              color={theme.muted}
              numberOfLines={0}
              layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
            >
              {m(msg("Memory proposals and skill drafts will show here."))}
            </Text>
          )}
          <NeedsYouTodaySections key="today" today={today} shown={shown} />
          {shown === null ? <OutsideSessionsSection key="outside" sessions={outside} /> : null}
        </ScrollPage>
      )}
    </View>
  );
}

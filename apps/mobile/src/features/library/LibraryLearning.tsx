import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  filterTareLearningRows,
  formatTareLearningTime,
  groupTareLearningRows,
  tareLearningGroupTitle,
  tareLearningNeedsDeciding,
  tareLearningPassLine,
  tareLearningRowLine,
  tareLearningRows,
  tareLearningRowTitle,
  tareLearningStatusLine,
  type TareLearningFilter,
  type TareLearningRow,
} from "@t3tools/client-runtime/state/tare-learning";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type TareLesson, type TareMemoryOutcome } from "@t3tools/contracts/tare/learning";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useContext, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentQuery } from "../../state/query";
import { tareLearningEnvironment } from "../../state/tareLearning";
import { useAtomCommand } from "../../state/use-atom-command";
import type { LibraryLearningParams } from "./libraryPresentation";
import { RecentlyLearned } from "./RecentlyLearned";

/** A refused or failed decision says why; the server's reasons (a conflict, a missing draft) matter. */
function useLearningOutcome() {
  const gt = useGT();
  const m = useMessages();
  return (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        title,
        (error instanceof Error ? errorDisplayMessage(error, m) : null) ?? gt`An error occurred.`,
      );
    }
    return false;
  };
}

/**
 * Accept and Reject. Reject opens the "Why not?" line Needs you asks with, so one press never
 * rejects; neither a lesson nor a draft keeps what is typed.
 */
function DecisionButtons(props: {
  readonly acceptLabel: string;
  readonly disabled: boolean;
  readonly onDecide: (accept: boolean) => Promise<unknown>;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const decide = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    await props.onDecide(accept);
    setBusy(false);
    setRejecting(false);
  };
  const rejectLabel = gt({ context: "verb, decline a lesson or a drafted skill" })`Reject`;
  const reason = gt({
    context: "placeholder of the field for why a memory proposal is rejected; it may stay empty",
  })`Why not? (optional)`;
  if (rejecting) {
    return (
      <View className="gap-2">
        <TextInput
          autoFocus
          accessibilityLabel={reason}
          placeholder={reason}
          editable={!busy}
          returnKeyType="done"
          onSubmitEditing={() => void decide(false)}
        />
        <View className="flex-row gap-2">
          <Button
            size="compact"
            tone="contrast"
            label={rejectLabel}
            loading={busy}
            disabled={props.disabled}
            onPress={() => void decide(false)}
          />
          <Button
            size="compact"
            tone="text"
            label={gt({ context: "verb, closes the answer field" })`Cancel`}
            disabled={busy}
            onPress={() => setRejecting(false)}
          />
        </View>
      </View>
    );
  }
  return (
    <View className="flex-row gap-2">
      <View className="flex-1">
        <Button
          fullWidth
          size="compact"
          tone="primary"
          label={props.acceptLabel}
          disabled={props.disabled || busy}
          onPress={() => void decide(true)}
        />
      </View>
      <View className="flex-1">
        <Button
          fullWidth
          size="compact"
          label={rejectLabel}
          disabled={props.disabled || busy}
          onPress={() => setRejecting(true)}
        />
      </View>
    </View>
  );
}

/** Install a skill tare drafted, or drop it for good. */
export function SkillDraftActions(props: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly onDecided?: () => void;
}) {
  const { environmentId, name } = props;
  const gt = useGT();
  const accept = useAtomCommand(tareLearningEnvironment.acceptDraft);
  const reject = useAtomCommand(tareLearningEnvironment.rejectDraft);
  const settled = useLearningOutcome();
  const canDecide = useAtomValue(tareLearningEnvironment.acceptDraft.permissionAtom(environmentId));
  const installLabel = gt({
    context: "verb, make a drafted skill usable by Claude",
  })`Install skill`;
  return (
    <View className="gap-2">
      <DecisionButtons
        acceptLabel={installLabel}
        disabled={!canDecide}
        onDecide={async (install) => {
          const result = install
            ? await accept({ environmentId, input: { name } })
            : await reject({ environmentId, input: { name } });
          if (settled(install ? installLabel : gt`Reject`, result)) props.onDecided?.();
        }}
      />
      <Text className="text-xs text-foreground-muted">
        {canDecide
          ? gt`Installing moves it into your skills, where Claude can use it. Rejecting deletes the draft, and tare will not draft this procedure again.`
          : gt`This connection can read what tare learned but not decide on it.`}
      </Text>
    </View>
  );
}

/** Add a waiting lesson to CLAUDE.md or reject it; a rejected one can be proposed again. */
function LessonActions(props: {
  readonly environmentId: EnvironmentId;
  readonly lesson: Pick<TareLesson, "number" | "status">;
}) {
  const { environmentId, lesson } = props;
  const { number } = lesson;
  const gt = useGT();
  const settle = useAtomCommand(tareLearningEnvironment.settleLesson);
  const repropose = useAtomCommand(tareLearningEnvironment.reproposeLesson);
  const settled = useLearningOutcome();
  const canDecide = useAtomValue(
    tareLearningEnvironment.settleLesson.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);
  const addLabel = gt({ context: "verb, add a learned rule to CLAUDE.md" })`Add rule`;
  if (lesson.status === "rejected") {
    const again = gt({
      context: "verb, put a rejected lesson back to waiting for a decision",
    })`Propose again`;
    return (
      <View className="flex-row">
        <Button
          size="compact"
          label={again}
          loading={busy}
          disabled={!canDecide}
          onPress={() => {
            setBusy(true);
            void repropose({ environmentId, input: { number } }).then((result) => {
              settled(again, result);
              setBusy(false);
            });
          }}
        />
      </View>
    );
  }
  if (lesson.status !== "proposed") return null;
  return (
    <DecisionButtons
      acceptLabel={addLabel}
      disabled={!canDecide}
      onDecide={async (accept) =>
        settled(
          accept ? addLabel : gt`Reject`,
          await settle({ environmentId, input: { number, accept } }),
        )
      }
    />
  );
}

/** The draft's `SKILL.md`, read here before it is installed. */
function DraftContent(props: { readonly environmentId: EnvironmentId; readonly name: string }) {
  const draft = useEnvironmentQuery(
    tareLearningEnvironment.draft({
      environmentId: props.environmentId,
      input: { name: props.name },
    }),
  );
  return draft.data === null ? null : (
    <Text selectable className="font-mono text-xs text-foreground-secondary">
      {draft.data.content}
    </Text>
  );
}

const LEARNING_FILTERS = [
  { key: "all", label: msg({ context: "filter chip, everything tare learned" })`All` },
  { key: "to-decide", label: msg("To decide") },
  { key: "lessons", label: msg({ context: "filter chip, rules for CLAUDE.md" })`Lessons` },
  { key: "drafts", label: msg({ context: "filter chip, skills tare drafted" })`Skill drafts` },
  {
    key: "outcomes",
    label: msg({ context: "filter chip, how injected memory fared in sessions" })`Outcomes`,
  },
] as const satisfies ReadonlyArray<{
  readonly key: TareLearningFilter;
  readonly label: string | Msg;
}>;

/** When a saved entry was last given and last corrected, and the way to it in Memory. */
function OutcomeDetails(props: {
  readonly environmentId: EnvironmentId;
  readonly outcome: TareMemoryOutcome;
}) {
  const { outcome } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  return (
    <>
      {outcome.lastUsed ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Last given`} {formatTareLearningTime(outcome.lastUsed, locale)}
        </Text>
      ) : null}
      {outcome.lastDisputed ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Last corrected`} {formatTareLearningTime(outcome.lastDisputed, locale)}
        </Text>
      ) : null}
      <View className="-ms-5 flex-row">
        <Button
          tone="text"
          size="compact"
          label={gt`Open it in Memory`}
          onPress={() =>
            navigation.dispatch(
              StackActions.push("LibraryMemory", {
                environmentId: props.environmentId,
                item: `entry:${outcome.name}`,
              }),
            )
          }
        />
      </View>
    </>
  );
}

function LearningRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: TareLearningRow;
}) {
  const { environmentId, row } = props;
  const m = useMessages();
  const line = tareLearningRowLine(row, m);
  const corrected = row.kind === "outcome" && row.outcome.disputed > 0;
  return (
    <View className="gap-2 border-b border-border-subtle px-5 py-3">
      <View className="gap-1">
        <Text className="text-base text-foreground">{tareLearningRowTitle(row)}</Text>
        {line === "" ? null : (
          <Text
            className={cn(
              "text-xs",
              corrected ? "text-warning-foreground" : "text-foreground-muted",
            )}
          >
            {line}
          </Text>
        )}
        {row.kind === "lesson" && row.lesson.why !== "" ? (
          <Text className="text-sm text-foreground-secondary">{row.lesson.why}</Text>
        ) : null}
        {row.kind === "draft" ? (
          <DraftContent environmentId={environmentId} name={row.draft.name} />
        ) : null}
        {row.kind === "outcome" ? (
          <OutcomeDetails environmentId={environmentId} outcome={row.outcome} />
        ) : null}
      </View>
      {row.kind === "lesson" ? (
        <LessonActions environmentId={environmentId} lesson={row.lesson} />
      ) : row.kind === "draft" ? (
        <SkillDraftActions environmentId={environmentId} name={row.draft.name} />
      ) : null}
    </View>
  );
}

function LearningStatusCard(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const status = useEnvironmentQuery(tareLearningEnvironment.status({ environmentId, input: {} }));
  const runNow = useAtomCommand(tareLearningEnvironment.runNow);
  const settled = useLearningOutcome();
  const canRun = useAtomValue(tareLearningEnvironment.runNow.permissionAtom(environmentId));
  const [starting, setStarting] = useState(false);
  if (status.data === null) return null;
  const learnLabel = gt({ context: "verb, start a learn pass" })`Learn now`;
  const errors = status.data.running ? [] : (status.data.lastPass?.errors ?? []);
  const passLine = tareLearningPassLine(status.data, m);
  return (
    <View className="mx-5 mt-3 gap-3 rounded-2xl border border-border-subtle bg-subtle p-4">
      <Text className="text-sm leading-normal text-foreground">
        {tareLearningStatusLine(status.data, m, locale)}
      </Text>
      {passLine === "" ? null : <Text className="text-xs text-foreground-muted">{passLine}</Text>}
      {errors.map((error) => (
        <Text key={error} className="text-xs text-warning-foreground" numberOfLines={3}>
          {error.split("\n")[0]}
        </Text>
      ))}
      {status.data.running ? (
        <Text className="text-xs text-foreground-muted">{gt`Pull down to check again.`}</Text>
      ) : (
        <Button
          fullWidth
          size="compact"
          label={learnLabel}
          disabled={!canRun || status.data.standingDown !== null}
          loading={starting}
          onPress={() => {
            setStarting(true);
            void runNow({ environmentId, input: {} }).then((result) => {
              settled(learnLabel, result);
              setStarting(false);
            });
          }}
        />
      )}
    </View>
  );
}

/** The Library's Learning view: the last pass, then what waits for a decision. */
export function LearningList(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  /** The row Needs you sent the reader to; it is drawn first, ahead of the last pass. */
  readonly item?: string;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [filter, setFilter] = useState<TareLearningFilter>("all");
  const lessons = useEnvironmentQuery(tareLearningEnvironment.lessons(environmentId));
  const drafts = useEnvironmentQuery(tareLearningEnvironment.drafts(environmentId));
  const outcomes = useEnvironmentQuery(
    tareLearningEnvironment.outcomes({ environmentId, input: {} }),
  );
  const error = lessons.error ?? drafts.error ?? outcomes.error;
  if (lessons.data === null || drafts.data === null || outcomes.data === null) {
    return (
      <>
        <LearningStatusCard environmentId={environmentId} />
        <EmptyState
          variant="plain"
          title={
            error === null ? gt`Reading what tare learned…` : gt`Could not read what tare learned`
          }
          detail={error ?? gt`One moment.`}
          {...(error === null
            ? {}
            : {
                actionLabel: gt`Retry`,
                onAction: () => tareLearningEnvironment.reread(environmentId, registry),
              })}
        />
      </>
    );
  }
  const learned = tareLearningRows({
    lessons: lessons.data.lessons,
    drafts: drafts.data.drafts,
    outcomes: outcomes.data.outcomes,
  });
  const toDecide = learned.filter(tareLearningNeedsDeciding).length;
  const rows = filterTareLearningRows(learned, filter, props.query);
  const opened = rows.find((row) => row.key === props.item);
  const groups = groupTareLearningRows(rows.filter((row) => row !== opened));
  return (
    <>
      {opened === undefined ? null : <LearningRow environmentId={environmentId} row={opened} />}
      {learned.length === 0 ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-5 pt-3"
        >
          {LEARNING_FILTERS.map((option) => (
            <Chip
              key={option.key}
              size="small"
              label={
                option.key === "to-decide" && toDecide > 0
                  ? `${m(option.label)} ${toDecide}`
                  : m(option.label)
              }
              selected={option.key === filter}
              onPress={() => setFilter(option.key)}
            />
          ))}
        </ScrollView>
      )}
      <LearningStatusCard environmentId={environmentId} />
      {props.query.trim() === "" ? (
        <RecentlyLearned
          environmentId={environmentId}
          lessons={lessons.data.lessons}
          drafts={drafts.data.drafts}
        />
      ) : null}
      {groups.length === 0 ? (
        opened !== undefined ? null : props.query.trim() !== "" ? (
          <EmptyState
            variant="plain"
            title={gt`No matches`}
            detail={gt`Nothing tare learned mentions that.`}
          />
        ) : filter !== "all" ? (
          <EmptyState
            variant="plain"
            title={gt`Nothing matches`}
            detail={gt`No entry fits this filter and search.`}
          />
        ) : (
          <EmptyState
            variant="plain"
            title={gt`Nothing learned yet`}
            detail={gt`tare reads your Claude Code conversations once they go quiet. Rules it would add to CLAUDE.md and skills it drafts wait here for you to decide.`}
          />
        )
      ) : (
        groups.map((group) => (
          <View key={group.key}>
            <View className="flex-row items-baseline justify-between px-5 pb-1 pt-5">
              <Text className="font-t3-medium text-xs uppercase tracking-wide text-foreground-muted">
                {tareLearningGroupTitle(group.key, m)}
              </Text>
              <Text
                className={cn(
                  "text-xs",
                  group.key === "lessons" || group.key === "drafts"
                    ? "text-warning-foreground"
                    : "text-foreground-muted",
                )}
              >
                {group.rows.length}
              </Text>
            </View>
            {group.rows.map((row) => (
              <LearningRow key={row.key} environmentId={environmentId} row={row} />
            ))}
          </View>
        ))
      )}
    </>
  );
}

/** Learning on its own page, where Needs you sends a lesson or a skill draft to be read whole. */
export function LibraryLearningRouteScreen({ route }: StaticScreenProps<LibraryLearningParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const registry = useContext(RegistryContext);
  const status = useEnvironmentQuery(tareLearningEnvironment.status({ environmentId, input: {} }));
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt({ context: "page title, what tare's learner did and left to decide" })`Learning`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl
            refreshing={status.isPending && status.data !== null}
            onRefresh={() => tareLearningEnvironment.reread(environmentId, registry)}
          />
        }
      >
        <LearningList
          environmentId={environmentId}
          query=""
          {...(route.params.item === undefined ? {} : { item: route.params.item })}
        />
      </ScreenScrollView>
    </View>
  );
}

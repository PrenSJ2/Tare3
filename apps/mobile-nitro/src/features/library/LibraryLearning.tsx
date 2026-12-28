import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  filterTareLearningRows,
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
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareLesson } from "@t3tools/contracts/tare/learning";
import { msg, type Msg } from "gt-i18n";
import { useContext, useState, type ReactNode } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { tareLearningEnvironment } from "../../state/tareLearning.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { dismissKeyboard } from "../../ui/uikit.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import {
  DetailText,
  FilterChips,
  LibraryGroupHeader,
  useDecisionOutcome,
  useLibraryQuery,
} from "./LibraryUI.tsx";
import { RecentlyLearned } from "./RecentlyLearned.tsx";

// Module-level, so the field is focused when it mounts and not again on each render.
function focusOnMount(input: TextInputRef | null) {
  input?.focus();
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
  const theme = useTheme();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const decide = async (accept: boolean) => {
    if (busy) return;
    dismissKeyboard();
    setBusy(true);
    await props.onDecide(accept);
    setBusy(false);
    setRejecting(false);
  };
  const rejectLabel = m(msg({ context: "verb, decline a lesson or a drafted skill" })`Reject`);
  if (rejecting) {
    return (
      <View layout={{ gap: 8 }}>
        <View
          layout={{ paddingLeft: 12, paddingRight: 12 }}
          style={{ background: theme.groupedCard, cornerRadius: 12 }}
        >
          <TextInput
            defaultValue=""
            placeholder={m(
              msg({
                context:
                  "placeholder of the field for why a memory proposal is rejected; it may stay empty",
              })`Why not? (optional)`,
            )}
            ref={focusOnMount}
            layout={{ height: 44 }}
          />
        </View>
        <View layout={{ flexDirection: "row", gap: 8 }}>
          <Button
            compact
            tone="contrast"
            label={rejectLabel}
            disabled={props.disabled || busy}
            onPress={() => void decide(false)}
          />
          <Button
            compact
            tone="text"
            label={m(msg({ context: "verb, closes the answer field" })`Cancel`)}
            disabled={busy}
            onPress={() => setRejecting(false)}
          />
        </View>
      </View>
    );
  }
  return (
    <View layout={{ flexDirection: "row", gap: 8 }}>
      <View layout={{ flex: 1 }}>
        <Button
          fullWidth
          compact
          tone="primary"
          label={props.acceptLabel}
          disabled={props.disabled || busy}
          onPress={() => void decide(true)}
        />
      </View>
      <View layout={{ flex: 1 }}>
        <Button
          fullWidth
          compact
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
  const m = useMessages();
  const settled = useDecisionOutcome();
  const canDecide = useAtomValue(tareLearningEnvironment.acceptDraft.permissionAtom(environmentId));
  const installLabel = m(
    msg({ context: "verb, make a drafted skill usable by Claude" })`Install skill`,
  );
  return (
    <View layout={{ gap: 8 }}>
      <DecisionButtons
        acceptLabel={installLabel}
        disabled={!canDecide}
        onDecide={async (install) => {
          const result = await runAtomCommand(
            appAtomRegistry,
            install ? tareLearningEnvironment.acceptDraft : tareLearningEnvironment.rejectDraft,
            { environmentId, input: { name } },
            { reportFailure: false },
          );
          if (settled(install ? installLabel : m(msg("Reject")), result)) props.onDecided?.();
        }}
      />
      <DetailText
        tone="muted"
        text={
          canDecide
            ? m(
                msg(
                  "Installing moves it into your skills, where Claude can use it. Rejecting deletes the draft, and tare will not draft this procedure again.",
                ),
              )
            : m(msg("This connection can read what tare learned but not decide on it."))
        }
      />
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
  const m = useMessages();
  const settled = useDecisionOutcome();
  const canDecide = useAtomValue(
    tareLearningEnvironment.settleLesson.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);
  const addLabel = m(msg({ context: "verb, add a learned rule to CLAUDE.md" })`Add rule`);
  if (lesson.status === "rejected") {
    const again = m(
      msg({
        context: "verb, put a rejected lesson back to waiting for a decision",
      })`Propose again`,
    );
    return (
      <View layout={{ flexDirection: "row" }}>
        <Button
          compact
          label={again}
          disabled={!canDecide || busy}
          onPress={() => {
            setBusy(true);
            void runAtomCommand(
              appAtomRegistry,
              tareLearningEnvironment.reproposeLesson,
              { environmentId, input: { number } },
              { reportFailure: false },
            ).then((result) => {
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
          accept ? addLabel : m(msg("Reject")),
          await runAtomCommand(
            appAtomRegistry,
            tareLearningEnvironment.settleLesson,
            { environmentId, input: { number, accept } },
            { reportFailure: false },
          ),
        )
      }
    />
  );
}

/** The draft's `SKILL.md`, read here before it is installed. */
function DraftContent(props: { readonly environmentId: EnvironmentId; readonly name: string }) {
  const draft = useLibraryQuery(
    tareLearningEnvironment.draft({
      environmentId: props.environmentId,
      input: { name: props.name },
    }),
  );
  return draft.data === null ? null : <DetailText tone="muted" text={draft.data.content} />;
}

function LearningRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: TareLearningRow;
}) {
  const { environmentId, row } = props;
  const theme = useTheme();
  const m = useMessages();
  const line = tareLearningRowLine(row, m);
  const corrected = row.kind === "outcome" && row.outcome.disputed > 0;
  return (
    <View>
      <View
        layout={{ gap: 8, paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
      >
        <View layout={{ gap: 4 }}>
          <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
            {tareLearningRowTitle(row)}
          </Text>
          {line === "" ? null : (
            <Text
              fontSize={12}
              color={corrected ? theme.warningForeground : theme.muted}
              numberOfLines={0}
            >
              {line}
            </Text>
          )}
          {row.kind === "lesson" && row.lesson.why !== "" ? (
            <Text fontSize={14} color={theme.secondary} numberOfLines={0}>
              {row.lesson.why}
            </Text>
          ) : null}
          {row.kind === "draft" ? (
            <DraftContent environmentId={environmentId} name={row.draft.name} />
          ) : null}
        </View>
        {row.kind === "lesson" ? (
          <LessonActions environmentId={environmentId} lesson={row.lesson} />
        ) : row.kind === "draft" ? (
          <SkillDraftActions environmentId={environmentId} name={row.draft.name} />
        ) : null}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

function LearningStatusCard(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const status = useLibraryQuery(tareLearningEnvironment.status({ environmentId, input: {} }));
  const settled = useDecisionOutcome();
  const canRun = useAtomValue(tareLearningEnvironment.runNow.permissionAtom(environmentId));
  const [starting, setStarting] = useState(false);
  if (status.data === null) return null;
  const learnLabel = m(msg({ context: "verb, start a learn pass" })`Learn now`);
  const errors = status.data.running ? [] : (status.data.lastPass?.errors ?? []);
  const passLine = tareLearningPassLine(status.data, m);
  return (
    <View layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}>
      <View
        layout={{ gap: 12, padding: 16 }}
        style={{ background: theme.groupedCard, cornerRadius: 16 }}
      >
        <DetailText text={tareLearningStatusLine(status.data, m, locale)} />
        {passLine === "" ? null : <DetailText tone="muted" text={passLine} />}
        {errors.map((error) => (
          <DetailText key={error} tone="warning" text={error.split("\n")[0] ?? error} />
        ))}
        {status.data.running ? (
          <DetailText tone="muted" text={m(msg("Pull down to check again."))} />
        ) : (
          <Button
            fullWidth
            compact
            label={learnLabel}
            disabled={!canRun || status.data.standingDown !== null || starting}
            onPress={() => {
              setStarting(true);
              void runAtomCommand(
                appAtomRegistry,
                tareLearningEnvironment.runNow,
                { environmentId, input: {} },
                { reportFailure: false },
              ).then((result) => {
                settled(learnLabel, result);
                setStarting(false);
              });
            }}
          />
        )}
      </View>
    </View>
  );
}

const LEARNING_FILTERS = [
  { value: "all", label: msg({ context: "filter chip, everything tare learned" })`All` },
  { value: "to-decide", label: msg("To decide") },
  { value: "lessons", label: msg({ context: "filter chip, rules for CLAUDE.md" })`Lessons` },
  { value: "drafts", label: msg({ context: "filter chip, skills tare drafted" })`Skill drafts` },
  {
    value: "outcomes",
    label: msg({ context: "filter chip, how injected memory fared in sessions" })`Outcomes`,
  },
] as const satisfies ReadonlyArray<{
  readonly value: TareLearningFilter;
  readonly label: string | Msg;
}>;

/** The Library's Learning view: the last pass, then what waits for a decision. */
export function LearningPage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header?: ReactNode;
  /** The row Needs you sent the reader to; it is drawn first, ahead of the last pass. */
  readonly item?: string;
}) {
  const { environmentId } = props;
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const paddingBottom = useListBottomPadding(28);
  const status = useLibraryQuery(tareLearningEnvironment.status({ environmentId, input: {} }));
  const lessons = useLibraryQuery(tareLearningEnvironment.lessons(environmentId));
  const drafts = useLibraryQuery(tareLearningEnvironment.drafts(environmentId));
  const outcomes = useLibraryQuery(tareLearningEnvironment.outcomes({ environmentId, input: {} }));
  const error = lessons.error ?? drafts.error ?? outcomes.error;
  const reread = () => tareLearningEnvironment.reread(environmentId, registry);
  const [filter, setFilter] = useState<TareLearningFilter>("all");
  const learned =
    lessons.data === null || drafts.data === null || outcomes.data === null
      ? null
      : tareLearningRows({
          lessons: lessons.data.lessons,
          drafts: drafts.data.drafts,
          outcomes: outcomes.data.outcomes,
        });
  const toDecide = learned?.filter(tareLearningNeedsDeciding).length ?? 0;
  const rows = learned === null ? null : filterTareLearningRows(learned, filter, props.query);
  const opened = rows?.find((row) => row.key === props.item);
  const groups = rows === null ? null : groupTareLearningRows(rows.filter((row) => row !== opened));
  return (
    <ScrollPage
      paddingBottom={paddingBottom}
      refreshControl={{ refreshing: status.isPending && status.data !== null, onRefresh: reread }}
    >
      {props.header}
      {opened === undefined ? null : (
        <LearningRow key={opened.key} environmentId={environmentId} row={opened} />
      )}
      {learned === null || learned.length === 0 ? null : (
        <View key="learning-filters" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}>
          <FilterChips
            options={LEARNING_FILTERS.map((option) => ({
              value: option.value,
              label:
                option.value === "to-decide" && toDecide > 0
                  ? `${m(option.label)} ${toDecide}`
                  : m(option.label),
            }))}
            selected={filter}
            onSelect={setFilter}
          />
        </View>
      )}
      <LearningStatusCard key="status" environmentId={environmentId} />
      {lessons.data === null || drafts.data === null || props.query.trim() !== "" ? null : (
        <RecentlyLearned
          key="recent"
          environmentId={environmentId}
          lessons={lessons.data.lessons}
          drafts={drafts.data.drafts}
        />
      )}
      {groups === null ? (
        <ListMessage
          key="state"
          icon="brain"
          title={
            error === null
              ? m(msg("Reading what tare learned…"))
              : m(msg("Could not read what tare learned"))
          }
          detail={error ?? m(msg("One moment."))}
          {...(error === null ? {} : { actionLabel: m(msg("Retry")), onAction: reread })}
        />
      ) : groups.length === 0 ? (
        opened !== undefined ? null : props.query.trim() === "" && filter !== "all" ? (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("Nothing matches"))}
            detail={m(msg("No entry fits this filter and search."))}
          />
        ) : props.query.trim() === "" ? (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("Nothing learned yet"))}
            detail={m(
              msg(
                "tare reads your Claude Code conversations once they go quiet. Rules it would add to CLAUDE.md and skills it drafts wait here for you to decide.",
              ),
            )}
          />
        ) : (
          <ListMessage
            key="state"
            icon="magnifyingglass"
            title={m(msg("No matches"))}
            detail={m(msg("Nothing tare learned mentions that."))}
          />
        )
      ) : (
        groups.flatMap((group) => [
          <LibraryGroupHeader
            key={`group:${group.key}`}
            title={tareLearningGroupTitle(group.key, m)}
            count={group.rows.length}
            asking={group.key === "lessons" || group.key === "drafts"}
          />,
          ...group.rows.map((row) => (
            <LearningRow key={row.key} environmentId={environmentId} row={row} />
          )),
        ])
      )}
    </ScrollPage>
  );
}

/** Learning on its own page, where Needs you sends a lesson or a skill draft to be read whole. */
export function LibraryLearningScreen() {
  const theme = useTheme();
  const m = useMessages();
  const { environmentId, item } = useRoute().params as DetailRoutes["LibraryLearning"];
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{
          text: m(
            msg({ context: "page title, what tare's learner did and left to decide" })`Learning`,
          ),
        }}
      />
      <LearningPage
        environmentId={environmentId}
        query=""
        {...(item === undefined ? {} : { item })}
      />
    </View>
  );
}

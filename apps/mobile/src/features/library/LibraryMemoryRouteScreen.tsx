import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { tareMemoryRowState, tareMemoryRows } from "@t3tools/client-runtime/state/tare-library";
import {
  tareMemoryCanForget,
  tareMemoryCanLink,
  tareMemoryLinkChoices,
  tareMemoryStaleByName,
} from "@t3tools/client-runtime/state/tare-memory";
import {
  tareMemoryUseDetail,
  type TareMemoryUse,
} from "@t3tools/client-runtime/state/tare-memory-activity";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EDITORS } from "@t3tools/contracts/editor";
import { type TareMemoryStaleEntry } from "@t3tools/contracts/tare/memory";
import {
  type TareMemoryEntry,
  type TareProjectTitles,
  type TareProposal,
} from "@t3tools/contracts/tareLibrary";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareMemoryEnvironment } from "../../state/tareMemory";
import { useAtomCommand } from "../../state/use-atom-command";
import { DetailFacts, DetailSection } from "./LibraryDetail";
import { useLibraryDay, useWhere, type LibraryMemoryParams } from "./libraryPresentation";

function Quote(props: { readonly text: string | null }) {
  return props.text ? (
    <View className="border-l-2 border-border py-0.5 pl-3">
      <Text className="text-base italic leading-normal text-foreground-secondary">
        “{props.text}”
      </Text>
    </View>
  ) : (
    <Text className="text-sm text-foreground-muted">
      <T>tare kept no quote for this one.</T>
    </Text>
  );
}

/** A reason or a revision typed before a decision is sent; empty text cannot be sent. */
export function DecisionForm(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly confirmLabel: string;
  readonly confirmTone?: "primary" | "danger";
  readonly initial?: string;
  readonly multiline?: boolean;
  readonly notesLabel?: string;
  readonly onCancel: () => void;
  readonly onSubmit: (text: string, notes: string) => Promise<void>;
}) {
  const gt = useGT();
  const [text, setText] = useState(props.initial ?? "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const sending = useRef(false);
  const submit = async () => {
    if (sending.current || text.trim() === "") return;
    sending.current = true;
    setBusy(true);
    await props.onSubmit(text, notes);
    sending.current = false;
    setBusy(false);
  };
  return (
    <View className="gap-2">
      <TextInput
        autoFocus
        multiline
        value={text}
        editable={!busy}
        accessibilityLabel={props.label}
        placeholder={props.placeholder}
        onChangeText={setText}
        className={cn(
          "rounded-xl border border-input-border bg-input px-3 py-2 text-base text-foreground",
          props.multiline ? "min-h-28" : "min-h-16",
        )}
        textAlignVertical="top"
      />
      {props.notesLabel === undefined ? null : (
        <TextInput
          multiline
          value={notes}
          editable={!busy}
          accessibilityLabel={props.notesLabel}
          placeholder={props.notesLabel}
          onChangeText={setNotes}
          className="min-h-16 rounded-xl border border-input-border bg-input px-3 py-2 text-base text-foreground"
          textAlignVertical="top"
        />
      )}
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            fullWidth
            tone={props.confirmTone ?? "primary"}
            label={props.confirmLabel}
            disabled={text.trim() === ""}
            loading={busy}
            onPress={() => void submit()}
          />
        </View>
        <View className="flex-1">
          <Button fullWidth label={gt`Cancel`} disabled={busy} onPress={props.onCancel} />
        </View>
      </View>
    </View>
  );
}

/** A refused or failed decision says why; the server's reasons (a conflict, already decided) matter. */
export function useDecisionOutcome() {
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

export function ReadOnlyNote() {
  return (
    <Text className="text-xs text-foreground-muted">
      <T>This connection can read tare's memory but not decide on it.</T>
    </Text>
  );
}

/** What a finding links to and what links to it, with a link added or taken away in place. */
function EntryLinks(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: TareMemoryEntry;
  readonly entries: ReadonlyArray<TareMemoryEntry>;
  readonly canDecide: boolean;
  readonly onOpen: (name: string) => void;
}) {
  const { environmentId, entry } = props;
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const link = useAtomCommand(tareMemoryEnvironment.link, { reportFailure: false });
  const unlink = useAtomCommand(tareMemoryEnvironment.unlink, { reportFailure: false });
  const decided = useDecisionOutcome();
  const known = new Set(props.entries.map((candidate) => candidate.name));
  const choices = adding ? tareMemoryLinkChoices(props.entries, entry, query) : [];
  const change = async (run: typeof link, to: string, title: string) => {
    if (busy) return false;
    setBusy(true);
    const result = await run({ environmentId, input: { from: entry.name, to } });
    setBusy(false);
    return decided(title, result);
  };
  const named = (name: string) =>
    known.has(name) ? (
      <Pressable
        accessibilityRole="link"
        className="min-w-0 flex-1 py-1.5"
        onPress={() => props.onOpen(name)}
      >
        <Text className="text-sm text-primary-text" numberOfLines={1}>
          {name}
        </Text>
      </Pressable>
    ) : (
      <Text className="min-w-0 flex-1 py-1.5 text-sm text-foreground-muted" numberOfLines={1}>
        {name}
      </Text>
    );
  return (
    <>
      <DetailSection title={gt({ context: "what this memory entry links to" })`Links`}>
        {entry.links.map((name) => (
          <View key={name} className="flex-row items-center gap-2">
            {named(name)}
            <Button
              size="compact"
              tone="text"
              label={gt({ context: "verb, take a link away" })`Remove`}
              accessibilityLabel={gt`Remove the link to ${{ name }}`}
              disabled={!props.canDecide || busy}
              onPress={() =>
                void change(unlink, name, gt({ context: "verb, take a link away" })`Remove`)
              }
            />
          </View>
        ))}
        {entry.links.length === 0 && !adding ? (
          <Text className="text-sm text-foreground-muted">{gt`Links to nothing yet.`}</Text>
        ) : null}
        {adding ? (
          <View className="gap-1">
            <TextInput
              autoFocus
              value={query}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={gt`Find an entry to link to`}
              placeholder={gt`Find an entry to link to`}
              onChangeText={setQuery}
              className="rounded-xl border border-input-border bg-input px-3 py-2 text-base text-foreground"
            />
            {choices.map((choice) => (
              <Pressable
                key={choice.name}
                accessibilityRole="button"
                disabled={busy}
                className="py-1.5"
                onPress={async () => {
                  const done = await change(
                    link,
                    choice.name,
                    gt({ context: "button, link this memory entry to another" })`Add link`,
                  );
                  if (done) {
                    setAdding(false);
                    setQuery("");
                  }
                }}
              >
                <Text className="text-sm text-foreground" numberOfLines={1}>
                  {choice.name}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {choice.summary}
                </Text>
              </Pressable>
            ))}
            {choices.length === 0 ? (
              <Text className="text-xs text-foreground-muted">
                {gt`Nothing to link to matches.`}
              </Text>
            ) : null}
            <Button size="compact" label={gt`Cancel`} onPress={() => setAdding(false)} />
          </View>
        ) : (
          <Button
            size="compact"
            label={gt({ context: "button, link this memory entry to another" })`Add link`}
            disabled={!props.canDecide}
            onPress={() => setAdding(true)}
          />
        )}
      </DetailSection>
      {entry.backlinks.length > 0 ? (
        <DetailSection title={gt({ context: "entries that link to this one" })`Linked from`}>
          {entry.backlinks.map((name) => (
            <View key={name} className="flex-row">
              {named(name)}
            </View>
          ))}
        </DetailSection>
      ) : null}
    </>
  );
}

function EntryDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: TareMemoryEntry;
  /** Every saved entry, to link to and to tell a link that leads somewhere from one that does not. */
  readonly entries: ReadonlyArray<TareMemoryEntry>;
  readonly titles: TareProjectTitles | undefined;
  readonly onOpen: (name: string) => void;
  readonly due: boolean;
  /** The files it rests on that have changed since it was saved, when any have. */
  readonly stale: TareMemoryStaleEntry | null;
  /** When it was last read or written, if that was lately. */
  readonly use: TareMemoryUse | undefined;
  readonly canForget: boolean;
  readonly onDecided: () => void;
}) {
  const { environmentId, entry } = props;
  const gt = useGT();
  const m = useMessages();
  const where = useWhere(props.titles);
  const day = useLibraryDay();
  const [archiving, setArchiving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirm = useAtomCommand(tareMemoryEnvironment.confirm);
  const archive = useAtomCommand(tareMemoryEnvironment.archive);
  const forget = useAtomCommand(tareMemoryEnvironment.forget, { reportFailure: false });
  const decided = useDecisionOutcome();
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const canDecide = useAtomValue(tareLibraryEnvironment.confirm.permissionAtom(environmentId));
  const canOpen = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { environments } = useEnvironments();
  const machine = environments.find((candidate) => candidate.environmentId === environmentId);
  const availableEditors = machine?.serverConfig?.availableEditors ?? [];
  const editor = EDITORS.find((candidate) => availableEditors.includes(candidate.id))?.id ?? null;
  const archived = entry.status === "archived";
  const kind =
    entry.kind === "finding"
      ? gt({ context: "something tare learned" })`Finding`
      : gt({ context: "a standing choice tare keeps" })`Preference`;
  const meta = [
    entry.source,
    entry.savedOn ? day(entry.savedOn) : null,
    entry.commit ? gt`commit ${{ commit: entry.commit }}` : null,
  ].filter(Boolean);
  const stillTrue = async () => {
    if (confirming) return;
    setConfirming(true);
    const result = await confirm({ environmentId, input: { name: entry.name } });
    setConfirming(false);
    if (decided(archived ? gt`Restore` : gt`Still true`, result)) props.onDecided();
  };
  return (
    <>
      <View className="gap-1">
        <Text className="text-sm text-foreground-muted">
          {kind} · {where(entry.scope, entry.projects, entry.tools)}
        </Text>
        <Text className="font-t3-bold text-xl leading-snug text-foreground">{entry.summary}</Text>
      </View>
      <DetailSection title={gt`Why tare believes it`}>
        <Quote text={entry.evidence} />
        {meta.length > 0 ? (
          <Text className="text-xs text-foreground-muted">{meta.join(" · ")}</Text>
        ) : null}
      </DetailSection>
      {entry.statusNote ? (
        <DetailSection title={archived ? gt`Why it was archived` : gt`What was seen`}>
          <Text className="text-sm text-foreground">{entry.statusNote}</Text>
        </DetailSection>
      ) : null}
      {entry.supersededBy ? (
        <DetailSection title={gt`Replaced by`}>
          <Text className="text-sm text-foreground">{entry.supersededBy}</Text>
        </DetailSection>
      ) : null}
      {props.stale ? (
        <DetailSection title={gt`Changed since it was saved`}>
          <Text className="text-sm text-warning-foreground">{props.stale.changed.join(", ")}</Text>
          <Text className="text-xs text-foreground-muted">
            {gt`If it still holds, say so. If not, archive it.`}
          </Text>
        </DetailSection>
      ) : null}
      <DetailFacts
        facts={[
          {
            label: gt({ context: "where a memory entry is put in front of prompts" })`Applies`,
            value:
              entry.appliesWhen.length > 0
                ? gt`When a prompt mentions ${{ terms: entry.appliesWhen.join(", ") }}`
                : entry.tools.length > 0
                  ? gt`Wherever ${{ tools: entry.tools.join(", ") }} are used`
                  : where(entry.scope, entry.projects, entry.tools),
          },
          {
            label: gt({ context: "how often it was used" })`Use`,
            value: gt`${plural(
              { count: entry.injected },
              {
                "=0": "Not put in front of a prompt yet",
                one: part`Put in front of ${{ count: entry.injected }} prompt`,
                other: part`Put in front of ${{ count: entry.injected }} prompts`,
              },
            )}`,
          },
          ...tareMemoryUseDetail(props.use, m),
          {
            label: gt`Review`,
            value: props.due
              ? gt`Was due ${{ day: day(entry.reviewBy) }}`
              : gt`Next look ${{ day: day(entry.reviewBy) }}`,
            ...(props.due ? { tone: "warning" as const } : {}),
          },
          ...(entry.lastConfirmed
            ? [{ label: gt`Last said to hold`, value: day(entry.lastConfirmed) }]
            : []),
          ...(entry.repoFolder
            ? [
                {
                  label: gt({ context: "a second place a memory entry is saved" })`Also kept in`,
                  value: entry.repoFolder,
                },
              ]
            : []),
        ]}
      />
      {tareMemoryCanLink(entry) ? (
        <EntryLinks
          environmentId={environmentId}
          entry={entry}
          entries={props.entries}
          canDecide={canDecide}
          onOpen={props.onOpen}
        />
      ) : null}
      {archiving ? (
        <DecisionForm
          label={gt`Why archive it`}
          placeholder={gt`Why it no longer holds`}
          confirmLabel={gt`Archive`}
          confirmTone="danger"
          onCancel={() => setArchiving(false)}
          onSubmit={async (reason) => {
            const result = await archive({ environmentId, input: { name: entry.name, reason } });
            if (decided(gt`Archive`, result)) props.onDecided();
          }}
        />
      ) : (
        <View className="gap-2">
          <Button
            fullWidth
            tone="primary"
            label={archived ? gt`Restore` : gt`Still true`}
            disabled={!canDecide}
            loading={confirming}
            onPress={() => void stillTrue()}
          />
          <View className="flex-row gap-2">
            {editor === null || machine === undefined ? null : (
              <View className="flex-1">
                <Button
                  fullWidth
                  label={gt`Edit on ${{ machine: machine.label }}`}
                  disabled={!canOpen}
                  onPress={() =>
                    void openInEditor({
                      environmentId,
                      input: { cwd: entry.path, position: {}, editor },
                    })
                  }
                />
              </View>
            )}
            {archived ? null : (
              <View className="flex-1">
                <Button
                  fullWidth
                  label={gt({ context: "verb" })`Archive`}
                  disabled={!canDecide}
                  onPress={() => setArchiving(true)}
                />
              </View>
            )}
          </View>
          {props.canForget ? (
            <Button
              fullWidth
              tone="danger"
              label={gt({ context: "verb, delete a saved preference" })`Forget`}
              disabled={!canDecide}
              onPress={() =>
                void Dialog.confirm({
                  title: gt`Forget this preference?`,
                  message: gt`Its file is deleted, and that cannot be undone.`,
                  confirmText: gt({ context: "verb, delete a saved preference" })`Forget`,
                  destructive: true,
                  onConfirm: async () => {
                    const result = await forget({ environmentId, input: { name: entry.name } });
                    if (
                      decided(gt({ context: "verb, delete a saved preference" })`Forget`, result)
                    ) {
                      props.onDecided();
                    }
                  },
                })
              }
            />
          ) : null}
        </View>
      )}
      {canDecide ? null : <ReadOnlyNote />}
    </>
  );
}

/** Keep a proposal as it is or in other words, or reject it with a reason. */
export function ProposalActions(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareProposal;
  readonly size?: "compact";
  readonly onDecided?: () => void;
}) {
  const { environmentId, proposal } = props;
  const gt = useGT();
  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const [keeping, setKeeping] = useState(false);
  const keep = useAtomCommand(tareLibraryEnvironment.keep);
  const keepRevised = useAtomCommand(tareLibraryEnvironment.keepRevised);
  const reject = useAtomCommand(tareLibraryEnvironment.reject);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.keep.permissionAtom(environmentId));
  const editable = proposal.kind === "finding" || proposal.kind === "preference";
  const size = props.size === undefined ? {} : { size: props.size };
  const keepIt = async () => {
    if (keeping) return;
    setKeeping(true);
    const result = await keep({ environmentId, input: { id: proposal.id } });
    setKeeping(false);
    if (decided(gt({ context: "verb, accept a proposal" })`Keep`, result)) props.onDecided?.();
  };
  return (
    <>
      {mode === "edit" ? (
        <DecisionForm
          label={gt`What to keep`}
          placeholder={gt`Say it in your own words`}
          confirmLabel={gt`Keep`}
          initial={proposal.text}
          multiline
          notesLabel={gt`Notes (optional)`}
          onCancel={() => setMode("idle")}
          onSubmit={async (text, notes) => {
            const result = await keepRevised({
              environmentId,
              input: { id: proposal.id, text, notes },
            });
            if (decided(gt`Keep`, result)) props.onDecided?.();
          }}
        />
      ) : mode === "reject" ? (
        <DecisionForm
          label={gt`Why reject it`}
          placeholder={gt`Why, so it is not proposed again`}
          confirmLabel={gt`Reject`}
          confirmTone="danger"
          onCancel={() => setMode("idle")}
          onSubmit={async (reason) => {
            const result = await reject({ environmentId, input: { id: proposal.id, reason } });
            if (decided(gt`Reject`, result)) props.onDecided?.();
          }}
        />
      ) : (
        <View className="flex-row gap-2">
          <View className="flex-1">
            <Button
              fullWidth
              {...size}
              tone="primary"
              label={gt({ context: "verb, accept a proposal" })`Keep`}
              disabled={!canDecide}
              loading={keeping}
              onPress={() => void keepIt()}
            />
          </View>
          {editable ? (
            <View className="flex-1">
              <Button
                fullWidth
                {...size}
                label={gt({ context: "verb, change the words before keeping" })`Edit`}
                disabled={!canDecide || keeping}
                onPress={() => setMode("edit")}
              />
            </View>
          ) : null}
          <View className="flex-1">
            <Button
              fullWidth
              {...size}
              label={gt({ context: "verb, decline a proposal" })`Reject`}
              disabled={!canDecide || keeping}
              onPress={() => setMode("reject")}
            />
          </View>
        </View>
      )}
      {canDecide ? null : <ReadOnlyNote />}
    </>
  );
}

function ProposalDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareProposal;
  readonly titles: TareProjectTitles | undefined;
  readonly onDecided: () => void;
}) {
  const { environmentId, proposal } = props;
  const gt = useGT();
  const where = useWhere(props.titles);
  const heading =
    proposal.kind === "contest"
      ? gt`Disputes ${{ target: proposal.target }}`
      : proposal.kind === "supersede"
        ? gt`Replaces ${{ target: proposal.target }}`
        : proposal.kind === "link"
          ? gt`Suggested link from ${{ target: proposal.target }}`
          : proposal.kind === "preference"
            ? gt`Proposed preference`
            : gt`Proposed finding`;
  return (
    <>
      <View className="gap-1">
        <Text className="text-sm text-foreground-muted">
          {heading} · {where(proposal.scope, proposal.projects, proposal.tools)}
          {proposal.by ? ` · ${proposal.by}` : ""}
        </Text>
        <Text className="font-t3-bold text-xl leading-snug text-foreground">{proposal.text}</Text>
      </View>
      <DetailSection title={gt`Why tare believes it`}>
        <Quote text={proposal.excerpt || null} />
        {proposal.source ? (
          <Text className="text-xs text-foreground-muted">{proposal.source}</Text>
        ) : null}
      </DetailSection>
      {proposal.why ? (
        <DetailSection title={gt`Why it matters`}>
          <Text className="text-sm text-foreground">{proposal.why}</Text>
        </DetailSection>
      ) : null}
      {proposal.how ? (
        <DetailSection title={gt`How to apply it`}>
          <Text className="text-sm text-foreground">{proposal.how}</Text>
        </DetailSection>
      ) : null}
      {proposal.when.length > 0 ? (
        <DetailSection title={gt`Where it applies`}>
          <Text className="text-sm text-foreground">
            {gt`When a prompt mentions ${{ terms: proposal.when.join(", ") }}`}
          </Text>
        </DetailSection>
      ) : null}
      {proposal.unsupported.length > 0 ? (
        <DetailSection title={gt`Not backed by the quote`}>
          <Text className="text-sm text-warning-foreground">{proposal.unsupported.join(", ")}</Text>
        </DetailSection>
      ) : null}
      {proposal.duplicateOf ? (
        <DetailSection title={gt`Looks like`}>
          <Text className="text-sm text-foreground">{proposal.duplicateOf}</Text>
        </DetailSection>
      ) : null}
      {proposal.also.length > 0 ? (
        <DetailSection title={gt`Also raised by`}>
          {proposal.also.map((raise) => (
            <Text key={raise.id} className="text-xs text-foreground-muted">
              {raise.by || "session"} {raise.source.slice(0, 8)}: {raise.text}
            </Text>
          ))}
        </DetailSection>
      ) : null}
      <ProposalActions
        environmentId={environmentId}
        proposal={proposal}
        onDecided={props.onDecided}
      />
    </>
  );
}

/** One memory entry or proposal, with the same decisions as the web Library. */
export function LibraryMemoryRouteScreen({ route }: StaticScreenProps<LibraryMemoryParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const stale = tareMemoryStaleByName(
    useEnvironmentQuery(tareMemoryEnvironment.stale({ environmentId, input: {} })).data?.entries ??
      null,
  );
  const uses = useAtomValue(tareLibraryEnvironment.memoryUses(environmentId));
  const row =
    memory.data === null
      ? undefined
      : tareMemoryRows(memory.data).find((candidate) => candidate.key === route.params.item);
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt({ context: "page title, what tare has learned" })`Memory`}
        onBack={goBack}
      />
      {memory.data === null ? (
        <EmptyState
          variant="plain"
          title={
            memory.error === null ? gt`Reading tare's memory…` : gt`Could not read tare's memory`
          }
          detail={memory.error ?? gt`One moment.`}
        />
      ) : row === undefined ? (
        <EmptyState
          variant="plain"
          title={gt`This is no longer in memory`}
          detail={gt`It was decided or removed since the list was read.`}
        />
      ) : (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-5 px-5 pt-3"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          {row.kind === "entry" ? (
            <EntryDetail
              key={row.key}
              environmentId={environmentId}
              entry={row.entry}
              entries={memory.data.entries}
              titles={memory.data.projectTitles}
              onOpen={(name) =>
                navigation.dispatch(
                  StackActions.push("LibraryMemory", {
                    environmentId: route.params.environmentId,
                    item: `entry:${name}`,
                  }),
                )
              }
              due={tareMemoryRowState(row) === "review-due"}
              stale={stale.get(row.entry.name) ?? null}
              use={uses.get(row.entry.name)}
              canForget={tareMemoryCanForget(row)}
              onDecided={goBack}
            />
          ) : (
            <ProposalDetail
              key={row.key}
              environmentId={environmentId}
              proposal={row.proposal}
              titles={memory.data.projectTitles}
              onDecided={goBack}
            />
          )}
        </ScreenScrollView>
      )}
    </View>
  );
}

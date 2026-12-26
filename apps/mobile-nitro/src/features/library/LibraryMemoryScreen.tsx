import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  formatTareLibraryDay,
  tareMemoryRowState,
  tareMemoryRows,
  tareWhere,
} from "@t3tools/client-runtime/state/tare-library";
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
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EDITORS } from "@t3tools/contracts/editor";
import { type TareMemoryStaleEntry } from "@t3tools/contracts/tare/memory";
import {
  type TareMemoryEntry,
  type TareProjectTitles,
  type TareProposal,
} from "@t3tools/contracts/tareLibrary";
import { msg, part, plural } from "gt-i18n";
import { useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { shellEnvironment } from "../../state/shell.ts";
import {
  libraryEnvironmentsAtom,
  tareLibraryEnvironment,
  tareMemoryEnvironment,
} from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAlert } from "../../ui/uikit.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import {
  DecisionForm,
  DetailFacts,
  Field,
  DetailSection,
  DetailText,
  Quote,
  ReadOnlyNote,
  useDecisionOutcome,
  useLibraryQuery,
} from "./LibraryUI.tsx";

function Heading(props: { readonly meta: string; readonly title: string }) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 4 }}>
      <Text fontSize={14} color={theme.muted} numberOfLines={0}>
        {props.meta}
      </Text>
      <Text fontSize={20} fontWeight="bold" color={theme.foreground} numberOfLines={0}>
        {props.title}
      </Text>
    </View>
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
  const theme = useTheme();
  const m = useMessages();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const decided = useDecisionOutcome();
  const known = new Set(props.entries.map((candidate) => candidate.name));
  const choices = adding ? tareMemoryLinkChoices(props.entries, entry, query) : [];
  const addLabel = m(msg({ context: "button, link this memory entry to another" })`Add link`);
  const removeLabel = m(msg({ context: "verb, take a link away" })`Remove`);
  const change = async (command: typeof tareMemoryEnvironment.link, to: string, title: string) => {
    if (busy) return false;
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      command,
      { environmentId, input: { from: entry.name, to } },
      { reportFailure: false },
    );
    setBusy(false);
    return decided(title, result);
  };
  const named = (name: string) =>
    known.has(name) ? (
      <Pressable
        onPress={() => props.onOpen(name)}
        layout={{ flex: 1, paddingTop: 6, paddingBottom: 6 }}
      >
        <Text fontSize={14} color={theme.primaryText} numberOfLines={1}>
          {name}
        </Text>
      </Pressable>
    ) : (
      <View layout={{ flex: 1, paddingTop: 6, paddingBottom: 6 }}>
        <Text fontSize={14} color={theme.muted} numberOfLines={1}>
          {name}
        </Text>
      </View>
    );
  return (
    <>
      <DetailSection title={m(msg({ context: "what this memory entry links to" })`Links`)}>
        {entry.links.map((name) => (
          <View key={name} layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {named(name)}
            {props.canDecide ? (
              <Button
                compact
                tone="text"
                label={removeLabel}
                disabled={busy}
                onPress={() => void change(tareMemoryEnvironment.unlink, name, removeLabel)}
              />
            ) : null}
          </View>
        ))}
        {entry.links.length === 0 && !adding ? (
          <DetailText tone="muted" text={m(msg("Links to nothing yet."))} />
        ) : null}
        {adding ? (
          <View layout={{ gap: 4 }}>
            <Field
              focus
              initial=""
              placeholder={m(msg("Find an entry to link to"))}
              minHeight={36}
              onChange={setQuery}
            />
            {choices.map((choice) => (
              <Pressable
                key={choice.name}
                onPress={() =>
                  void change(tareMemoryEnvironment.link, choice.name, addLabel).then((done) => {
                    if (!done) return;
                    setAdding(false);
                    setQuery("");
                  })
                }
                layout={{ gap: 2, paddingTop: 6, paddingBottom: 6 }}
              >
                <Text fontSize={14} color={theme.foreground} numberOfLines={1}>
                  {choice.name}
                </Text>
                <Text fontSize={12} color={theme.muted} numberOfLines={1}>
                  {choice.summary}
                </Text>
              </Pressable>
            ))}
            {choices.length === 0 ? (
              <DetailText tone="muted" text={m(msg("Nothing to link to matches."))} />
            ) : null}
            <Button compact label={m(msg("Cancel"))} onPress={() => setAdding(false)} />
          </View>
        ) : props.canDecide ? (
          <Button compact label={addLabel} onPress={() => setAdding(true)} />
        ) : null}
      </DetailSection>
      {entry.backlinks.length > 0 ? (
        <DetailSection title={m(msg({ context: "entries that link to this one" })`Linked from`)}>
          {entry.backlinks.map((name) => (
            <View key={name} layout={{ flexDirection: "row" }}>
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
  const m = useMessages();
  const locale = useFormattingLocale();
  const day = (value: string) => formatTareLibraryDay(value, locale);
  const where = tareWhere(entry.scope, entry.projects, entry.tools, m, props.titles);
  const [archiving, setArchiving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.confirm.permissionAtom(environmentId));
  const canOpen = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const machine = useAtomValue(libraryEnvironmentsAtom).find(
    (candidate) => candidate.environmentId === environmentId,
  );
  const editor =
    EDITORS.find((candidate) => machine?.availableEditors.includes(candidate.id))?.id ?? null;
  const archived = entry.status === "archived";
  const kind =
    entry.kind === "finding"
      ? m(msg({ context: "something tare learned" })`Finding`)
      : m(msg({ context: "a standing choice tare keeps" })`Preference`);
  const meta = [
    entry.source,
    entry.savedOn ? day(entry.savedOn) : null,
    entry.commit ? m(msg`commit ${{ commit: entry.commit }}`) : null,
  ].filter(Boolean);
  const stillTrueLabel = archived ? m(msg("Restore")) : m(msg("Still true"));
  const stillTrue = async () => {
    if (confirming) return;
    setConfirming(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      tareMemoryEnvironment.confirm,
      { environmentId, input: { name: entry.name } },
      { reportFailure: false },
    );
    setConfirming(false);
    if (decided(stillTrueLabel, result)) props.onDecided();
  };
  const forgetLabel = m(msg({ context: "verb, delete a saved preference" })`Forget`);
  const forgetIt = async () => {
    const confirmed = await confirmAlert({
      title: m(msg("Forget this preference?")),
      message: m(msg("Its file is deleted, and that cannot be undone.")),
      confirmTitle: forgetLabel,
      destructive: true,
    });
    if (!confirmed) return;
    const result = await runAtomCommand(
      appAtomRegistry,
      tareMemoryEnvironment.forget,
      { environmentId, input: { name: entry.name } },
      { reportFailure: false },
    );
    if (decided(forgetLabel, result)) props.onDecided();
  };
  return (
    <View layout={{ gap: 20 }}>
      <Heading meta={`${kind} · ${where}`} title={entry.summary} />
      <DetailSection title={m(msg("Why tare believes it"))}>
        <Quote text={entry.evidence} />
        {meta.length > 0 ? <DetailText tone="muted" text={meta.join(" · ")} /> : null}
      </DetailSection>
      {entry.statusNote ? (
        <DetailSection title={archived ? m(msg("Why it was archived")) : m(msg("What was seen"))}>
          <DetailText text={entry.statusNote} />
        </DetailSection>
      ) : null}
      {entry.supersededBy ? (
        <DetailSection title={m(msg("Replaced by"))}>
          <DetailText text={entry.supersededBy} />
        </DetailSection>
      ) : null}
      {props.stale ? (
        <DetailSection title={m(msg("Changed since it was saved"))}>
          <DetailText tone="warning" text={props.stale.changed.join(", ")} />
          <DetailText
            tone="muted"
            text={m(msg("If it still holds, say so. If not, archive it."))}
          />
        </DetailSection>
      ) : null}
      <DetailFacts
        facts={[
          {
            label: m(msg({ context: "where a memory entry is put in front of prompts" })`Applies`),
            value:
              entry.appliesWhen.length > 0
                ? m(msg`When a prompt mentions ${{ terms: entry.appliesWhen.join(", ") }}`)
                : entry.tools.length > 0
                  ? m(msg`Wherever ${{ tools: entry.tools.join(", ") }} are used`)
                  : where,
          },
          {
            label: m(msg({ context: "how often it was used" })`Use`),
            value: m(
              msg`${plural(
                { count: entry.injected },
                {
                  "=0": "Not put in front of a prompt yet",
                  one: part`Put in front of ${{ count: entry.injected }} prompt`,
                  other: part`Put in front of ${{ count: entry.injected }} prompts`,
                },
              )}`,
            ),
          },
          ...tareMemoryUseDetail(props.use, m),
          {
            label: m(msg("Review")),
            value: props.due
              ? m(msg`Was due ${{ day: day(entry.reviewBy) }}`)
              : m(msg`Next look ${{ day: day(entry.reviewBy) }}`),
            ...(props.due ? { tone: "warning" as const } : {}),
          },
          ...(entry.lastConfirmed
            ? [{ label: m(msg("Last said to hold")), value: day(entry.lastConfirmed) }]
            : []),
          ...(entry.repoFolder
            ? [
                {
                  label: m(
                    msg({ context: "a second place a memory entry is saved" })`Also kept in`,
                  ),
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
          placeholder={m(msg("Why it no longer holds"))}
          confirmLabel={m(msg("Archive"))}
          confirmTone="danger"
          onCancel={() => setArchiving(false)}
          onSubmit={async (reason) => {
            const result = await runAtomCommand(
              appAtomRegistry,
              tareMemoryEnvironment.archive,
              { environmentId, input: { name: entry.name, reason } },
              { reportFailure: false },
            );
            if (decided(m(msg("Archive")), result)) props.onDecided();
          }}
        />
      ) : (
        <View layout={{ gap: 8 }}>
          {canDecide ? (
            <Button
              fullWidth
              tone="primary"
              label={stillTrueLabel}
              disabled={confirming}
              onPress={() => void stillTrue()}
            />
          ) : null}
          {editor === null || machine === undefined ? null : (
            <Button
              fullWidth
              label={m(msg`Edit on ${{ machine: machine.label }}`)}
              disabled={!canOpen}
              onPress={() =>
                void runAtomCommand(appAtomRegistry, shellEnvironment.openInEditor, {
                  environmentId,
                  input: { cwd: entry.path, position: {}, editor },
                })
              }
            />
          )}
          {archived || !canDecide ? null : (
            <Button
              fullWidth
              label={m(msg({ context: "verb" })`Archive`)}
              disabled={confirming}
              onPress={() => setArchiving(true)}
            />
          )}
          {props.canForget && canDecide ? (
            <Button
              fullWidth
              tone="danger"
              label={forgetLabel}
              disabled={confirming}
              onPress={() => void forgetIt()}
            />
          ) : null}
        </View>
      )}
      {canDecide ? null : <ReadOnlyNote />}
    </View>
  );
}

/** Keep a proposal as it is or in other words, or reject it with a reason. */
export function ProposalActions(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareProposal;
  readonly compact?: boolean;
  readonly onDecided?: () => void;
}) {
  const { environmentId, proposal } = props;
  const m = useMessages();
  const compact = props.compact === true ? { compact: true } : {};
  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const [keeping, setKeeping] = useState(false);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.keep.permissionAtom(environmentId));
  const editable = proposal.kind === "finding" || proposal.kind === "preference";
  const keepLabel = m(msg({ context: "verb, accept a proposal" })`Keep`);
  const keepIt = async () => {
    if (keeping) return;
    setKeeping(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      tareLibraryEnvironment.keep,
      { environmentId, input: { id: proposal.id } },
      { reportFailure: false },
    );
    setKeeping(false);
    if (decided(keepLabel, result)) props.onDecided?.();
  };
  return !canDecide ? (
    <ReadOnlyNote />
  ) : mode === "edit" ? (
    <DecisionForm
      placeholder={m(msg("Say it in your own words"))}
      confirmLabel={m(msg("Keep"))}
      initial={proposal.text}
      tall
      notesLabel={m(msg("Notes (optional)"))}
      onCancel={() => setMode("idle")}
      onSubmit={async (text, notes) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          tareLibraryEnvironment.keepRevised,
          { environmentId, input: { id: proposal.id, text, notes } },
          { reportFailure: false },
        );
        if (decided(m(msg("Keep")), result)) props.onDecided?.();
      }}
    />
  ) : mode === "reject" ? (
    <DecisionForm
      placeholder={m(msg("Why, so it is not proposed again"))}
      confirmLabel={m(msg("Reject"))}
      confirmTone="danger"
      onCancel={() => setMode("idle")}
      onSubmit={async (reason) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          tareLibraryEnvironment.reject,
          { environmentId, input: { id: proposal.id, reason } },
          { reportFailure: false },
        );
        if (decided(m(msg("Reject")), result)) props.onDecided?.();
      }}
    />
  ) : (
    <View layout={{ gap: 8 }}>
      <Button
        fullWidth
        {...compact}
        tone="primary"
        label={keepLabel}
        disabled={keeping}
        onPress={() => void keepIt()}
      />
      <View layout={{ flexDirection: "row", gap: 8 }}>
        {editable ? (
          <View layout={{ flex: 1 }}>
            <Button
              fullWidth
              {...compact}
              label={m(msg({ context: "verb, change the words before keeping" })`Edit`)}
              disabled={keeping}
              onPress={() => setMode("edit")}
            />
          </View>
        ) : null}
        <View layout={{ flex: 1 }}>
          <Button
            fullWidth
            {...compact}
            label={m(msg({ context: "verb, decline a proposal" })`Reject`)}
            disabled={keeping}
            onPress={() => setMode("reject")}
          />
        </View>
      </View>
    </View>
  );
}

function ProposalDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareProposal;
  readonly titles: TareProjectTitles | undefined;
  readonly onDecided: () => void;
}) {
  const { environmentId, proposal } = props;
  const m = useMessages();
  const heading =
    proposal.kind === "contest"
      ? m(msg`Disputes ${{ target: proposal.target }}`)
      : proposal.kind === "supersede"
        ? m(msg`Replaces ${{ target: proposal.target }}`)
        : proposal.kind === "link"
          ? m(msg`Suggested link from ${{ target: proposal.target }}`)
          : proposal.kind === "preference"
            ? m(msg("Proposed preference"))
            : m(msg("Proposed finding"));
  return (
    <View layout={{ gap: 20 }}>
      <Heading
        meta={[
          heading,
          tareWhere(proposal.scope, proposal.projects, proposal.tools, m, props.titles),
          ...(proposal.by ? [proposal.by] : []),
        ].join(" · ")}
        title={proposal.text}
      />
      <DetailSection title={m(msg("Why tare believes it"))}>
        <Quote text={proposal.excerpt || null} />
        {proposal.source ? <DetailText tone="muted" text={proposal.source} /> : null}
      </DetailSection>
      {proposal.why ? (
        <DetailSection title={m(msg("Why it matters"))}>
          <DetailText text={proposal.why} />
        </DetailSection>
      ) : null}
      {proposal.how ? (
        <DetailSection title={m(msg("How to apply it"))}>
          <DetailText text={proposal.how} />
        </DetailSection>
      ) : null}
      {proposal.when.length > 0 ? (
        <DetailSection title={m(msg("Where it applies"))}>
          <DetailText
            text={m(msg`When a prompt mentions ${{ terms: proposal.when.join(", ") }}`)}
          />
        </DetailSection>
      ) : null}
      {proposal.unsupported.length > 0 ? (
        <DetailSection title={m(msg("Not backed by the quote"))}>
          <DetailText tone="warning" text={proposal.unsupported.join(", ")} />
        </DetailSection>
      ) : null}
      {proposal.duplicateOf ? (
        <DetailSection title={m(msg("Looks like"))}>
          <DetailText text={proposal.duplicateOf} />
        </DetailSection>
      ) : null}
      {proposal.also.length > 0 ? (
        <DetailSection title={m(msg("Also raised by"))}>
          {proposal.also.map((raise) => (
            <DetailText
              key={raise.id}
              tone="muted"
              text={`${raise.by || "session"} ${raise.source.slice(0, 8)}: ${raise.text}`}
            />
          ))}
        </DetailSection>
      ) : null}
      <ProposalActions
        environmentId={environmentId}
        proposal={proposal}
        onDecided={props.onDecided}
      />
    </View>
  );
}

/** apps/mobile's LibraryMemoryRouteScreen: one memory entry or proposal, with its decisions. */
export function LibraryMemoryScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId, item } = useRoute().params as DetailRoutes["LibraryMemory"];
  const memory = useLibraryQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const stale = tareMemoryStaleByName(
    useLibraryQuery(tareMemoryEnvironment.stale({ environmentId, input: {} })).data?.entries ??
      null,
  );
  const uses = useAtomValue(tareLibraryEnvironment.memoryUses(environmentId));
  const row =
    memory.data === null
      ? undefined
      : tareMemoryRows(memory.data).find((candidate) => candidate.key === item);
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: m(msg({ context: "page title, what tare has learned" })`Memory`) }}
      />
      {memory.data === null ? (
        <ListMessage
          icon="brain"
          title={
            memory.error === null
              ? m(msg("Reading tare's memory…"))
              : m(msg("Could not read tare's memory"))
          }
          detail={memory.error ?? m(msg("One moment."))}
        />
      ) : row === undefined ? (
        <ListMessage
          icon="brain"
          title={m(msg("This is no longer in memory"))}
          detail={m(msg("It was decided or removed since the list was read."))}
        />
      ) : (
        <ScrollPage lazy paddingTop={12} paddingBottom={24} paddingHorizontal={20}>
          {row.kind === "entry" ? (
            <EntryDetail
              key={row.key}
              environmentId={environmentId}
              entry={row.entry}
              entries={memory.data.entries}
              titles={memory.data.projectTitles}
              onOpen={(name) =>
                navigation.push("LibraryMemory", { environmentId, item: `entry:${name}` })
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
        </ScrollPage>
      )}
    </View>
  );
}

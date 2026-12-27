import { useAtomValue } from "@effect/atom-react";
import {
  tareTraitKindLabel,
  tareTraitProjects,
  tareTraitToldLine,
  tareYouItem,
  type TareTrait,
  type TareTraitProposal,
} from "@t3tools/client-runtime/state/tare-you";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EDITORS } from "@t3tools/contracts/editor";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareMemoryEnvironment } from "../../state/tareMemory";
import { useAtomCommand } from "../../state/use-atom-command";
import { DetailFacts, DetailSection } from "./LibraryDetail";
import {
  DecisionForm,
  ProposalActions,
  ReadOnlyNote,
  useDecisionOutcome,
} from "./LibraryMemoryRouteScreen";
import { TraitQuotes } from "./LibraryYou";
import { useLibraryDay, type LibraryMemoryParams } from "./libraryPresentation";

function Heading(props: { readonly meta: string; readonly title: string }) {
  return (
    <View className="gap-1">
      <Text className="text-sm text-foreground-muted">{props.meta}</Text>
      <Text className="font-t3-bold text-xl leading-snug text-foreground">{props.title}</Text>
    </View>
  );
}

function TraitDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly trait: TareTrait;
  readonly onDecided: () => void;
}) {
  const { environmentId, trait } = props;
  const gt = useGT();
  const m = useMessages();
  const day = useLibraryDay();
  const [archiving, setArchiving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const confirm = useAtomCommand(tareMemoryEnvironment.confirm);
  const archive = useAtomCommand(tareMemoryEnvironment.archive);
  const decided = useDecisionOutcome();
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const canDecide = useAtomValue(tareLibraryEnvironment.confirm.permissionAtom(environmentId));
  const canOpen = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { environments } = useEnvironments();
  const machine = environments.find((candidate) => candidate.environmentId === environmentId);
  const availableEditors = machine?.serverConfig?.availableEditors ?? [];
  const editor = EDITORS.find((candidate) => availableEditors.includes(candidate.id))?.id ?? null;
  const archived = trait.status === "archived";
  const confirmLabel = archived ? gt`Restore` : gt`Still true`;
  const projects = tareTraitProjects(trait.evidence);
  const more = trait.body.trim() === trait.summary.trim() ? "" : trait.body.trim();
  const restore = async () => {
    if (restoring) return;
    setRestoring(true);
    const result = await confirm({ environmentId, input: { name: trait.name } });
    setRestoring(false);
    if (decided(confirmLabel, result)) props.onDecided();
  };
  return (
    <>
      <Heading meta={tareTraitKindLabel(trait.trait, m)} title={trait.summary} />
      {more === "" ? null : (
        <Text selectable className="text-sm leading-normal text-foreground">
          {more}
        </Text>
      )}
      <DetailSection title={gt`What you said`}>
        <TraitQuotes excerpt={trait.evidence} />
      </DetailSection>
      {trait.statusNote ? (
        <DetailSection title={archived ? gt`Why it was archived` : gt`What was seen`}>
          <Text className="text-sm text-foreground">{trait.statusNote}</Text>
        </DetailSection>
      ) : null}
      {trait.supersededBy ? (
        <DetailSection title={gt`Replaced by`}>
          <Text className="text-sm text-foreground">{trait.supersededBy}</Text>
        </DetailSection>
      ) : null}
      <DetailFacts
        facts={[
          {
            label: gt({ context: "who a trait of the developer is told to" })`Told to`,
            value: tareTraitToldLine(trait, m),
          },
          ...(projects.length > 0
            ? [
                {
                  label: gt({ context: "the projects a trait was learned in" })`Learned in`,
                  value: projects.join(", "),
                },
              ]
            : []),
          ...(trait.savedOn
            ? [
                {
                  label: gt({ context: "the day a trait was kept" })`Kept`,
                  value: day(trait.savedOn),
                },
              ]
            : []),
          ...(trait.source
            ? [
                {
                  label: gt({ context: "where a trait came from" })`Source`,
                  value: trait.source,
                },
              ]
            : []),
        ]}
      />
      {archiving ? (
        <DecisionForm
          label={gt`Why archive it`}
          placeholder={gt`Why it no longer holds`}
          confirmLabel={gt`Archive`}
          confirmTone="danger"
          onCancel={() => setArchiving(false)}
          onSubmit={async (reason) => {
            const result = await archive({ environmentId, input: { name: trait.name, reason } });
            if (decided(gt`Archive`, result)) props.onDecided();
          }}
        />
      ) : (
        <View className="gap-2">
          {trait.status === "active" ? null : (
            <Button
              fullWidth
              tone="primary"
              label={confirmLabel}
              disabled={!canDecide}
              loading={restoring}
              onPress={() => void restore()}
            />
          )}
          {archived ? null : (
            <Button
              fullWidth
              label={gt({ context: "verb" })`Archive`}
              disabled={!canDecide}
              onPress={() => setArchiving(true)}
            />
          )}
          {editor === null || machine === undefined ? null : (
            <Button
              fullWidth
              label={gt`Edit on ${{ machine: machine.label }}`}
              disabled={!canOpen}
              onPress={() =>
                void openInEditor({
                  environmentId,
                  input: { cwd: trait.path, position: {}, editor },
                })
              }
            />
          )}
        </View>
      )}
      {canDecide ? null : <ReadOnlyNote />}
    </>
  );
}

function TraitProposalDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareTraitProposal;
  readonly onDecided: () => void;
}) {
  const { proposal } = props;
  const gt = useGT();
  const m = useMessages();
  const projects = tareTraitProjects(proposal.excerpt);
  return (
    <>
      <Heading
        meta={`${tareTraitKindLabel(proposal.trait, m)} · ${gt`Waiting for you`}`}
        title={proposal.text}
      />
      <DetailSection title={gt`What you said`}>
        <TraitQuotes excerpt={proposal.excerpt} />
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
      {projects.length > 0 ? (
        <DetailFacts
          facts={[
            {
              label: gt({ context: "the projects a trait was learned in" })`Learned in`,
              value: projects.join(", "),
            },
          ]}
        />
      ) : null}
      {proposal.duplicateOf ? (
        <DetailSection title={gt`Looks like`}>
          <Text className="text-sm text-foreground">{proposal.duplicateOf}</Text>
        </DetailSection>
      ) : null}
      <Text className="text-xs text-foreground-muted">
        {gt`Keeping it tells the orchestrator and the supervisor in every project. Rejecting it with a reason stops tare proposing it again.`}
      </Text>
      <ProposalActions
        environmentId={props.environmentId}
        proposal={proposal}
        onDecided={props.onDecided}
      />
    </>
  );
}

/** One trait or trait proposal: its words, the quotes it came from, and its decisions. */
export function LibraryTraitRouteScreen({ route }: StaticScreenProps<LibraryMemoryParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const item = memory.data === null ? null : tareYouItem(memory.data, route.params.item);
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt({ context: "page title, what tare learned about the developer" })`You`}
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
      ) : item === null ? (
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
          {item.kind === "entry" ? (
            <TraitDetail
              key={item.key}
              environmentId={environmentId}
              trait={item.entry}
              onDecided={goBack}
            />
          ) : (
            <TraitProposalDetail
              key={item.key}
              environmentId={environmentId}
              proposal={item.proposal}
              onDecided={goBack}
            />
          )}
        </ScreenScrollView>
      )}
    </View>
  );
}

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  searchTareYouSections,
  tareContestedTraitsNote,
  tareContestedTraitsTitle,
  tareTraitGroupTitle,
  tareTraitKey,
  tareTraitKindLabel,
  tareTraitProposalKey,
  tareTraitSeenLine,
  tareYouProfileSizeLine,
  tareYouProjectLine,
  tareYouProjectsToggleLabel,
  tareYouSections,
  tareYouSectionsEmpty,
  tareYouStatusLine,
  type TareTrait,
  type TareTraitProposal,
} from "@t3tools/client-runtime/state/tare-you";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { tareTraitQuotes } from "@t3tools/contracts/tare/you";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useContext, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentQuery } from "../../state/query";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareYouEnvironment } from "../../state/tareYou";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProposalActions, useDecisionOutcome } from "./LibraryMemoryRouteScreen";
import type { LibraryEnvironmentParams } from "./libraryPresentation";

/** The words a trait was learned from, each under the project they were typed in. */
export function TraitQuotes(props: { readonly excerpt: string | null }) {
  const gt = useGT();
  const quotes = tareTraitQuotes(props.excerpt);
  if (quotes.length === 0) {
    return (
      <Text className="text-sm text-foreground-muted">{gt`tare kept no quote for this one.`}</Text>
    );
  }
  return (
    <View className="gap-2">
      {quotes.map((quote, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- quotes are a fixed list and two can read the same
        <View key={index} className="gap-0.5 border-l-2 border-border py-0.5 pl-3">
          <Text className="text-sm italic leading-normal text-foreground-secondary">
            “{quote.quote}”
          </Text>
          {quote.project === "" ? null : (
            <Text className="text-xs text-foreground-muted">{quote.project}</Text>
          )}
        </View>
      ))}
    </View>
  );
}

function GroupHeader(props: {
  readonly title: string;
  readonly count?: number;
  readonly asking?: boolean;
}) {
  return (
    <View className="flex-row items-baseline justify-between px-5 pb-1 pt-5">
      <Text className="font-t3-medium text-xs uppercase tracking-wide text-foreground-muted">
        {props.title}
      </Text>
      {props.count === undefined ? null : (
        <Text
          className={
            props.asking ? "text-xs text-warning-foreground" : "text-xs text-foreground-muted"
          }
        >
          {props.count}
        </Text>
      )}
    </View>
  );
}

function WaitingTrait(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareTraitProposal;
  readonly onOpen: () => void;
}) {
  const { proposal } = props;
  const m = useMessages();
  return (
    <View className="gap-3 border-b border-border-subtle px-5 py-3">
      <Pressable accessibilityRole="button" className="gap-1" onPress={props.onOpen}>
        <Text className="text-xs text-foreground-muted">
          {tareTraitKindLabel(proposal.trait, m)}
        </Text>
        <Text className="text-base text-foreground">{proposal.text}</Text>
      </Pressable>
      <TraitQuotes excerpt={proposal.excerpt} />
      <ProposalActions
        key={proposal.id}
        size="compact"
        environmentId={props.environmentId}
        proposal={proposal}
      />
    </View>
  );
}

function TraitRow(props: { readonly trait: TareTrait; readonly onOpen: () => void }) {
  const { trait } = props;
  const gt = useGT();
  const m = useMessages();
  const line =
    trait.supersededBy !== null
      ? gt`Replaced by ${{ name: trait.supersededBy }}`
      : trait.status === "archived"
        ? gt({ context: "a trait put away, no longer told to anyone" })`Archived`
        : tareTraitSeenLine(trait.evidence, m);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={line === "" ? trait.summary : `${trait.summary}, ${line}`}
      className="gap-1 border-b border-border-subtle px-5 py-3 active:bg-subtle"
      onPress={props.onOpen}
    >
      <Text className="text-base text-foreground" numberOfLines={3}>
        {trait.summary}
      </Text>
      {line === "" ? null : (
        <Text className="text-xs text-foreground-muted" numberOfLines={2}>
          {line}
        </Text>
      )}
    </Pressable>
  );
}

/** Exactly what the orchestrator and the supervisor are told, and which projects override it. */
function ProfileBlock(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const profile = useEnvironmentQuery(tareYouEnvironment.profile(props.environmentId));
  const [showProjects, setShowProjects] = useState(false);
  if (profile.data === null) {
    return profile.error === null ? null : (
      <>
        <GroupHeader title={gt`What tare tells its agents`} />
        <Text className="px-5 text-sm text-warning-foreground">{profile.error}</Text>
      </>
    );
  }
  const { text, projects } = profile.data;
  return (
    <>
      <GroupHeader title={gt`What tare tells its agents`} />
      <View className="mx-5 gap-2 rounded-2xl border border-border-subtle bg-subtle p-4">
        <Text className="text-xs text-foreground-muted">
          {gt`The orchestrator of every project and the supervisor that stands in for you read exactly this.`}
        </Text>
        {text === "" ? (
          <Text className="text-sm text-foreground">
            {gt`Nothing yet. They are told about you once you keep a trait.`}
          </Text>
        ) : (
          <>
            <Text selectable className="font-mono text-xs leading-normal text-foreground">
              {text}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {tareYouProfileSizeLine(profile.data, m)}
            </Text>
          </>
        )}
      </View>
      <GroupHeader title={gt`Projects with their own profile`} count={projects.length} />
      <Text className="px-5 pb-1 text-xs text-foreground-muted">
        {projects.length === 0
          ? gt`No project has its own profile yet, so this is all the supervisor knows of you.`
          : gt`In these projects the supervisor follows the project's own profile where the two differ.`}
      </Text>
      {projects.length === 0 ? null : (
        <View className="px-5 pt-2">
          <Button
            fullWidth
            size="compact"
            label={tareYouProjectsToggleLabel(showProjects, m)}
            onPress={() => setShowProjects(!showProjects)}
          />
        </View>
      )}
      {(showProjects ? projects : []).map((project) => {
        const line = tareYouProjectLine(project, m, locale);
        return (
          <View key={project.name} className="gap-1 border-b border-border-subtle px-5 py-3">
            <Text className="text-base text-foreground" numberOfLines={1}>
              {project.name}
            </Text>
            {line === "" ? null : <Text className="text-xs text-foreground-muted">{line}</Text>}
          </View>
        );
      })}
    </>
  );
}

function YouStatusCard(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const status = useEnvironmentQuery(tareYouEnvironment.status(environmentId));
  const learnNow = useAtomCommand(tareYouEnvironment.learnNow, { reportFailure: false });
  const settled = useDecisionOutcome();
  const canRun = useAtomValue(tareYouEnvironment.learnNow.permissionAtom(environmentId));
  const [starting, setStarting] = useState(false);
  if (status.data === null) {
    return status.error === null ? null : (
      <Text className="px-5 pt-5 text-sm text-warning-foreground">{status.error}</Text>
    );
  }
  const learnLabel = gt({ context: "verb, start a learn pass" })`Learn now`;
  return (
    <View className="mx-5 mt-5 gap-3 rounded-2xl border border-border-subtle bg-subtle p-4">
      <Text
        className={
          status.data.error !== null && !status.data.running
            ? "text-sm leading-normal text-warning-foreground"
            : "text-sm leading-normal text-foreground"
        }
      >
        {tareYouStatusLine(status.data, m, locale)}
      </Text>
      {status.data.running ? (
        <Text className="text-xs text-foreground-muted">{gt`Pull down to check again.`}</Text>
      ) : (
        <Button
          fullWidth
          size="compact"
          label={learnLabel}
          disabled={!canRun || !status.data.modelAvailable}
          loading={starting}
          onPress={() => {
            setStarting(true);
            void learnNow({ environmentId, input: {} }).then((result) => {
              settled(learnLabel, result);
              setStarting(false);
            });
          }}
        />
      )}
      {canRun ? null : (
        <Text className="text-xs text-foreground-muted">
          {gt`This connection can read what tare learned but not decide on it.`}
        </Text>
      )}
    </View>
  );
}

/** The Library's You view: what tare learned about the developer across every project. */
export function YouList(props: { readonly environmentId: EnvironmentId; readonly query: string }) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  if (memory.data === null) {
    return (
      <EmptyState
        variant="plain"
        title={
          memory.error === null ? gt`Reading tare's memory…` : gt`Could not read tare's memory`
        }
        detail={memory.error ?? gt`One moment.`}
        {...(memory.error === null ? {} : { actionLabel: gt`Retry`, onAction: memory.refresh })}
      />
    );
  }
  const all = tareYouSections(memory.data);
  const sections = searchTareYouSections(all, props.query);
  const open = (item: string) =>
    navigation.dispatch(StackActions.push("LibraryTrait", { environmentId, item }));
  return (
    <>
      {!tareYouSectionsEmpty(sections) ? null : tareYouSectionsEmpty(all) ? (
        <EmptyState
          variant="plain"
          title={gt`Nothing learned about you yet`}
          detail={gt`tare reads what you type in every project and proposes what shows up in more than one. What you keep is told to the orchestrator and the supervisor everywhere.`}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={gt`No matches`}
          detail={gt`Nothing tare learned about you mentions that.`}
        />
      )}
      {sections.waiting.length === 0 ? null : (
        <>
          <GroupHeader title={gt`Waiting for you`} count={sections.waiting.length} asking />
          {sections.waiting.map((proposal) => (
            <WaitingTrait
              key={proposal.id}
              environmentId={environmentId}
              proposal={proposal}
              onOpen={() => open(tareTraitProposalKey(proposal))}
            />
          ))}
        </>
      )}
      {sections.kept.map((group) => (
        <View key={group.kind}>
          <GroupHeader title={tareTraitGroupTitle(group.kind, m)} count={group.traits.length} />
          {group.traits.map((trait) => (
            <TraitRow key={trait.name} trait={trait} onOpen={() => open(tareTraitKey(trait))} />
          ))}
        </View>
      ))}
      {sections.contested.length === 0 ? null : (
        <>
          <GroupHeader
            title={tareContestedTraitsTitle(m)}
            count={sections.contested.length}
            asking
          />
          <Text className="px-5 pb-1 text-xs text-foreground-muted">
            {tareContestedTraitsNote(m)}
          </Text>
          {sections.contested.map((trait) => (
            <TraitRow key={trait.name} trait={trait} onOpen={() => open(tareTraitKey(trait))} />
          ))}
        </>
      )}
      {sections.retired.length === 0 ? null : (
        <>
          <GroupHeader title={gt`Archived and replaced`} count={sections.retired.length} />
          {sections.retired.map((trait) => (
            <TraitRow key={trait.name} trait={trait} onOpen={() => open(tareTraitKey(trait))} />
          ))}
        </>
      )}
      {props.query.trim() === "" ? (
        <>
          <ProfileBlock environmentId={environmentId} />
          <YouStatusCard environmentId={environmentId} />
        </>
      ) : null}
    </>
  );
}

/** You on its own page, where the command palette opens it. */
export function LibraryYouRouteScreen({ route }: StaticScreenProps<LibraryEnvironmentParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const registry = useContext(RegistryContext);
  const status = useEnvironmentQuery(tareYouEnvironment.status(environmentId));
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt({ context: "page title, what tare learned about the developer" })`You`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl
            refreshing={status.isPending && status.data !== null}
            onRefresh={() => tareYouEnvironment.reread(environmentId, registry)}
          />
        }
      >
        <YouList environmentId={environmentId} query="" />
      </ScreenScrollView>
    </View>
  );
}

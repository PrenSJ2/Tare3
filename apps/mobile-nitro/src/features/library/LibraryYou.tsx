import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { formatTareLibraryDay } from "@t3tools/client-runtime/state/tare-library";
import {
  searchTareYouSections,
  tareContestedTraitsNote,
  tareContestedTraitsTitle,
  tareTraitGroupTitle,
  tareTraitKey,
  tareTraitKindLabel,
  tareTraitProjects,
  tareTraitProposalKey,
  tareTraitSeenLine,
  tareTraitToldLine,
  tareYouItem,
  tareYouProfileSizeLine,
  tareYouProjectLine,
  tareYouProjectsToggleLabel,
  tareYouSections,
  tareYouSectionsEmpty,
  tareYouStatusLine,
  type TareTrait,
  type TareTraitProposal,
} from "@t3tools/client-runtime/state/tare-you";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EDITORS } from "@t3tools/contracts/editor";
import { tareTraitQuotes } from "@t3tools/contracts/tare/you";
import { msg } from "gt-i18n";
import { useContext, useState, type ReactNode } from "react";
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
import { tareYouEnvironment } from "../../state/tareYou.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { ProposalActions } from "./LibraryMemoryScreen.tsx";
import {
  DecisionForm,
  DetailFacts,
  DetailSection,
  DetailText,
  LibraryGroupHeader,
  LibraryRow,
  ReadOnlyNote,
  useDecisionOutcome,
  useLibraryQuery,
} from "./LibraryUI.tsx";

type Navigation = StackNavigationProp<DetailRoutes>;

const YOU_TITLE = msg({ context: "page title, what tare learned about the developer" })`You`;

/** The words a trait was learned from, each under the project they were typed in. */
function TraitQuotes(props: { readonly excerpt: string | null }) {
  const theme = useTheme();
  const m = useMessages();
  const quotes = tareTraitQuotes(props.excerpt);
  if (quotes.length === 0) {
    return <DetailText tone="muted" text={m(msg("tare kept no quote for this one."))} />;
  }
  return (
    <View layout={{ gap: 8 }}>
      {quotes.map((quote, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- quotes are a fixed list and two can read the same
        <View key={index} layout={{ flexDirection: "row", gap: 12 }}>
          <View layout={{ width: 2 }} style={{ background: theme.border }} />
          <View layout={{ flex: 1, gap: 2 }}>
            <Text fontSize={14} color={theme.secondary} numberOfLines={0}>
              {`“${quote.quote}”`}
            </Text>
            {quote.project === "" ? null : (
              <Text fontSize={12} color={theme.muted} numberOfLines={1}>
                {quote.project}
              </Text>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}

function WaitingTrait(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareTraitProposal;
  readonly onOpen: () => void;
}) {
  const { proposal } = props;
  const theme = useTheme();
  const m = useMessages();
  return (
    <View>
      <View
        layout={{ gap: 12, paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
      >
        <Pressable onPress={props.onOpen} layout={{ gap: 4 }}>
          <Text fontSize={12} color={theme.muted}>
            {tareTraitKindLabel(proposal.trait, m)}
          </Text>
          <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
            {proposal.text}
          </Text>
        </Pressable>
        <TraitQuotes excerpt={proposal.excerpt} />
        <ProposalActions compact environmentId={props.environmentId} proposal={proposal} />
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

/** Exactly what the orchestrator and the supervisor are told. */
function ProfileCard(props: { readonly environmentId: EnvironmentId }) {
  const theme = useTheme();
  const m = useMessages();
  const profile = useLibraryQuery(tareYouEnvironment.profile(props.environmentId));
  if (profile.data === null) {
    return profile.error === null ? null : (
      <View layout={{ paddingLeft: 20, paddingRight: 20 }}>
        <DetailText tone="warning" text={profile.error} />
      </View>
    );
  }
  return (
    <View layout={{ paddingLeft: 20, paddingRight: 20 }}>
      <View
        layout={{ gap: 8, padding: 16 }}
        style={{ background: theme.groupedCard, cornerRadius: 16 }}
      >
        <DetailText
          tone="muted"
          text={m(
            msg(
              "The orchestrator of every project and the supervisor that stands in for you read exactly this.",
            ),
          )}
        />
        {profile.data.text === "" ? (
          <DetailText
            text={m(msg("Nothing yet. They are told about you once you keep a trait."))}
          />
        ) : (
          <>
            <DetailText text={profile.data.text} />
            <DetailText tone="muted" text={tareYouProfileSizeLine(profile.data, m)} />
          </>
        )}
      </View>
    </View>
  );
}

function YouStatusCard(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const status = useLibraryQuery(tareYouEnvironment.status(environmentId));
  const settled = useDecisionOutcome();
  const canRun = useAtomValue(tareYouEnvironment.learnNow.permissionAtom(environmentId));
  const [starting, setStarting] = useState(false);
  if (status.data === null) {
    return status.error === null ? null : (
      <View layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20 }}>
        <DetailText tone="warning" text={status.error} />
      </View>
    );
  }
  const learnLabel = m(msg({ context: "verb, start a learn pass" })`Learn now`);
  const failed = status.data.error !== null && !status.data.running;
  return (
    <View layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20 }}>
      <View
        layout={{ gap: 12, padding: 16 }}
        style={{ background: theme.groupedCard, cornerRadius: 16 }}
      >
        <DetailText
          {...(failed ? { tone: "warning" as const } : {})}
          text={tareYouStatusLine(status.data, m, locale)}
        />
        {status.data.running ? (
          <DetailText tone="muted" text={m(msg("Pull down to check again."))} />
        ) : (
          <Button
            fullWidth
            compact
            label={learnLabel}
            disabled={!canRun || !status.data.modelAvailable || starting}
            onPress={() => {
              setStarting(true);
              void runAtomCommand(
                appAtomRegistry,
                tareYouEnvironment.learnNow,
                { environmentId, input: {} },
                { reportFailure: false },
              ).then((result) => {
                settled(learnLabel, result);
                setStarting(false);
              });
            }}
          />
        )}
        {canRun ? null : (
          <DetailText
            tone="muted"
            text={m(msg("This connection can read what tare learned but not decide on it."))}
          />
        )}
      </View>
    </View>
  );
}

/** The Library's You view: what tare learned about the developer across every project. */
export function YouPage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header?: ReactNode;
}) {
  const { environmentId } = props;
  const navigation = useNavigation<Navigation>();
  const m = useMessages();
  const locale = useFormattingLocale();
  const registry = useContext(RegistryContext);
  const paddingBottom = useListBottomPadding(28);
  const memory = useLibraryQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const profile = useLibraryQuery(tareYouEnvironment.profile(environmentId));
  const reread = () => tareYouEnvironment.reread(environmentId, registry);
  const [showProjects, setShowProjects] = useState(false);
  const all = memory.data === null ? null : tareYouSections(memory.data);
  const sections = all === null ? null : searchTareYouSections(all, props.query);
  const open = (item: string) => navigation.push("LibraryTrait", { environmentId, item });
  const traitRow = (trait: TareTrait) => (
    <LibraryRow
      key={`trait:${trait.name}`}
      title={trait.summary}
      line={
        trait.supersededBy !== null
          ? m(msg`Replaced by ${{ name: trait.supersededBy }}`)
          : trait.status === "archived"
            ? m(msg({ context: "a trait put away, no longer told to anyone" })`Archived`)
            : tareTraitSeenLine(trait.evidence, m)
      }
      onPress={() => open(tareTraitKey(trait))}
    />
  );
  const projects = profile.data?.projects ?? null;
  return (
    <ScrollPage
      paddingBottom={paddingBottom}
      refreshControl={{ refreshing: memory.isPending && memory.data !== null, onRefresh: reread }}
    >
      {props.header}
      {all === null || sections === null ? (
        <ListMessage
          key="state"
          icon="brain"
          title={
            memory.error === null
              ? m(msg("Reading tare's memory…"))
              : m(msg("Could not read tare's memory"))
          }
          detail={memory.error ?? m(msg("One moment."))}
          {...(memory.error === null ? {} : { actionLabel: m(msg("Retry")), onAction: reread })}
        />
      ) : (
        [
          !tareYouSectionsEmpty(sections) ? null : tareYouSectionsEmpty(all) ? (
            <ListMessage
              key="state"
              icon="brain"
              title={m(msg("Nothing learned about you yet"))}
              detail={m(
                msg(
                  "tare reads what you type in every project and proposes what shows up in more than one. What you keep is told to the orchestrator and the supervisor everywhere.",
                ),
              )}
            />
          ) : (
            <ListMessage
              key="state"
              icon="magnifyingglass"
              title={m(msg("No matches"))}
              detail={m(msg("Nothing tare learned about you mentions that."))}
            />
          ),
          ...(sections.waiting.length === 0
            ? []
            : [
                <LibraryGroupHeader
                  key="group:waiting"
                  title={m(msg("Waiting for you"))}
                  count={sections.waiting.length}
                  asking
                />,
                ...sections.waiting.map((proposal) => (
                  <WaitingTrait
                    key={`proposal:${proposal.id}`}
                    environmentId={environmentId}
                    proposal={proposal}
                    onOpen={() => open(tareTraitProposalKey(proposal))}
                  />
                )),
              ]),
          ...sections.kept.flatMap((group) => [
            <LibraryGroupHeader
              key={`group:${group.kind}`}
              title={tareTraitGroupTitle(group.kind, m)}
              count={group.traits.length}
              asking={false}
            />,
            ...group.traits.map(traitRow),
          ]),
          ...(sections.contested.length === 0
            ? []
            : [
                <LibraryGroupHeader
                  key="group:contested"
                  title={tareContestedTraitsTitle(m)}
                  count={sections.contested.length}
                  asking
                />,
                <View
                  key="contested-note"
                  layout={{ paddingLeft: 20, paddingRight: 20, paddingBottom: 4 }}
                >
                  <DetailText tone="muted" text={tareContestedTraitsNote(m)} />
                </View>,
                ...sections.contested.map(traitRow),
              ]),
          ...(sections.retired.length === 0
            ? []
            : [
                <LibraryGroupHeader
                  key="group:retired"
                  title={m(msg("Archived and replaced"))}
                  count={sections.retired.length}
                  asking={false}
                />,
                ...sections.retired.map(traitRow),
              ]),
          ...(props.query.trim() !== ""
            ? []
            : [
                <LibraryGroupHeader
                  key="group:profile"
                  title={m(msg("What tare tells its agents"))}
                  count={profile.data?.shown ?? 0}
                  asking={false}
                />,
                <ProfileCard key="profile" environmentId={environmentId} />,
                ...(projects === null
                  ? []
                  : [
                      <LibraryGroupHeader
                        key="group:projects"
                        title={m(msg("Projects with their own profile"))}
                        count={projects.length}
                        asking={false}
                      />,
                      <View
                        key="projects-note"
                        layout={{ paddingLeft: 20, paddingRight: 20, paddingBottom: 4 }}
                      >
                        <DetailText
                          tone="muted"
                          text={
                            projects.length === 0
                              ? m(
                                  msg(
                                    "No project has its own profile yet, so this is all the supervisor knows of you.",
                                  ),
                                )
                              : m(
                                  msg(
                                    "In these projects the supervisor follows the project's own profile where the two differ.",
                                  ),
                                )
                          }
                        />
                      </View>,
                      projects.length === 0 ? null : (
                        <View
                          key="projects-toggle"
                          layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 8 }}
                        >
                          <Button
                            fullWidth
                            compact
                            label={tareYouProjectsToggleLabel(showProjects, m)}
                            onPress={() => setShowProjects(!showProjects)}
                          />
                        </View>
                      ),
                      ...(showProjects ? projects : []).map((project) => (
                        <ProjectRow
                          key={`project:${project.name}`}
                          name={project.name}
                          line={tareYouProjectLine(project, m, locale)}
                        />
                      )),
                    ]),
                <YouStatusCard key="status" environmentId={environmentId} />,
              ]),
        ]
      )}
    </ScrollPage>
  );
}

function ProjectRow(props: { readonly name: string; readonly line: string }) {
  const theme = useTheme();
  return (
    <View>
      <View
        layout={{ gap: 4, paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
      >
        <Text fontSize={16} color={theme.foreground} numberOfLines={1}>
          {props.name}
        </Text>
        {props.line === "" ? null : (
          <Text fontSize={12} color={theme.muted} numberOfLines={0}>
            {props.line}
          </Text>
        )}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

/** You on its own page, where the command palette opens it. */
export function LibraryYouScreen() {
  const theme = useTheme();
  const m = useMessages();
  const { environmentId } = useRoute().params as DetailRoutes["LibraryYou"];
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(YOU_TITLE) }} />
      <YouPage environmentId={environmentId} query="" />
    </View>
  );
}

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

function TraitDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly trait: TareTrait;
  readonly onDecided: () => void;
}) {
  const { environmentId, trait } = props;
  const m = useMessages();
  const locale = useFormattingLocale();
  const [archiving, setArchiving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.confirm.permissionAtom(environmentId));
  const canOpen = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const machine = useAtomValue(libraryEnvironmentsAtom).find(
    (candidate) => candidate.environmentId === environmentId,
  );
  const editor =
    EDITORS.find((candidate) => machine?.availableEditors.includes(candidate.id))?.id ?? null;
  const archived = trait.status === "archived";
  const projects = tareTraitProjects(trait.evidence);
  const more = trait.body.trim() === trait.summary.trim() ? "" : trait.body.trim();
  const restoreLabel = archived ? m(msg("Restore")) : m(msg("Still true"));
  const archiveLabel = m(msg("Archive"));
  const restore = async () => {
    if (restoring) return;
    setRestoring(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      tareMemoryEnvironment.confirm,
      { environmentId, input: { name: trait.name } },
      { reportFailure: false },
    );
    setRestoring(false);
    if (decided(restoreLabel, result)) props.onDecided();
  };
  return (
    <View layout={{ gap: 20 }}>
      <Heading meta={tareTraitKindLabel(trait.trait, m)} title={trait.summary} />
      {more === "" ? null : <DetailText text={more} />}
      <DetailSection title={m(msg("What you said"))}>
        <TraitQuotes excerpt={trait.evidence} />
      </DetailSection>
      {trait.statusNote ? (
        <DetailSection title={archived ? m(msg("Why it was archived")) : m(msg("What was seen"))}>
          <DetailText text={trait.statusNote} />
        </DetailSection>
      ) : null}
      {trait.supersededBy ? (
        <DetailSection title={m(msg("Replaced by"))}>
          <DetailText text={trait.supersededBy} />
        </DetailSection>
      ) : null}
      <DetailFacts
        facts={[
          {
            label: m(msg({ context: "who a trait of the developer is told to" })`Told to`),
            value: tareTraitToldLine(trait, m),
          },
          ...(projects.length > 0
            ? [
                {
                  label: m(msg({ context: "the projects a trait was learned in" })`Learned in`),
                  value: projects.join(", "),
                },
              ]
            : []),
          ...(trait.savedOn
            ? [
                {
                  label: m(msg({ context: "the day a trait was kept" })`Kept`),
                  value: formatTareLibraryDay(trait.savedOn, locale),
                },
              ]
            : []),
          ...(trait.source
            ? [
                {
                  label: m(msg({ context: "where a trait came from" })`Source`),
                  value: trait.source,
                },
              ]
            : []),
        ]}
      />
      {archiving ? (
        <DecisionForm
          placeholder={m(msg("Why it no longer holds"))}
          confirmLabel={archiveLabel}
          confirmTone="danger"
          onCancel={() => setArchiving(false)}
          onSubmit={async (reason) => {
            const result = await runAtomCommand(
              appAtomRegistry,
              tareMemoryEnvironment.archive,
              { environmentId, input: { name: trait.name, reason } },
              { reportFailure: false },
            );
            if (decided(archiveLabel, result)) props.onDecided();
          }}
        />
      ) : (
        <View layout={{ gap: 8 }}>
          {!canDecide || trait.status === "active" ? null : (
            <Button
              fullWidth
              tone="primary"
              label={restoreLabel}
              disabled={restoring}
              onPress={() => void restore()}
            />
          )}
          {!canDecide || archived ? null : (
            <Button
              fullWidth
              label={m(msg({ context: "verb" })`Archive`)}
              onPress={() => setArchiving(true)}
            />
          )}
          {editor === null || machine === undefined ? null : (
            <Button
              fullWidth
              label={m(msg`Edit on ${{ machine: machine.label }}`)}
              disabled={!canOpen}
              onPress={() =>
                void runAtomCommand(appAtomRegistry, shellEnvironment.openInEditor, {
                  environmentId,
                  input: { cwd: trait.path, position: {}, editor },
                })
              }
            />
          )}
        </View>
      )}
      {canDecide ? null : <ReadOnlyNote />}
    </View>
  );
}

function TraitProposalDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareTraitProposal;
  readonly onDecided: () => void;
}) {
  const { proposal } = props;
  const m = useMessages();
  const projects = tareTraitProjects(proposal.excerpt);
  return (
    <View layout={{ gap: 20 }}>
      <Heading
        meta={`${tareTraitKindLabel(proposal.trait, m)} · ${m(msg("Waiting for you"))}`}
        title={proposal.text}
      />
      <DetailSection title={m(msg("What you said"))}>
        <TraitQuotes excerpt={proposal.excerpt} />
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
      {projects.length > 0 ? (
        <DetailFacts
          facts={[
            {
              label: m(msg({ context: "the projects a trait was learned in" })`Learned in`),
              value: projects.join(", "),
            },
          ]}
        />
      ) : null}
      {proposal.duplicateOf ? (
        <DetailSection title={m(msg("Looks like"))}>
          <DetailText text={proposal.duplicateOf} />
        </DetailSection>
      ) : null}
      <DetailText
        tone="muted"
        text={m(
          msg(
            "Keeping it tells the orchestrator and the supervisor in every project. Rejecting it with a reason stops tare proposing it again.",
          ),
        )}
      />
      <ProposalActions
        environmentId={props.environmentId}
        proposal={proposal}
        onDecided={props.onDecided}
      />
    </View>
  );
}

/** apps/mobile's LibraryTraitRouteScreen: one trait or trait proposal, with its decisions. */
export function LibraryTraitScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { environmentId, item: key } = useRoute().params as DetailRoutes["LibraryTrait"];
  const memory = useLibraryQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const item = memory.data === null ? null : tareYouItem(memory.data, key);
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(YOU_TITLE) }} />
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
      ) : item === null ? (
        <ListMessage
          icon="brain"
          title={m(msg("This is no longer in memory"))}
          detail={m(msg("It was decided or removed since the list was read."))}
        />
      ) : (
        <ScrollPage lazy paddingTop={12} paddingBottom={24} paddingHorizontal={20}>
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
        </ScrollPage>
      )}
    </View>
  );
}

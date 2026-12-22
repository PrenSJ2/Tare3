import { useAtomValue } from "@effect/atom-react";
import {
  filterTareMemoryRows,
  filterTareSkills,
  groupTareMemoryRows,
  groupTareSkills,
  tareMemoryRowLine,
  tareMemoryRows,
  tareSkillKind,
  tareSkillUse,
  type TareMemoryGroupKey,
  type TareSkillGroupKey,
} from "@t3tools/client-runtime/state/tare-library";
import type { EnvironmentId, TareSkill } from "@t3tools/contracts";
import { msg, type Msg } from "gt-i18n";
import { useState, type ReactNode } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { libraryEnvironmentsAtom, tareLibraryEnvironment } from "../../state/tareLibrary.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { FilterChips, ListMessage } from "../forge/ForgeUI.tsx";
import { LearningPage } from "./LibraryLearning.tsx";
import { LibraryGroupHeader, LibraryRow, useLibraryQuery } from "./LibraryUI.tsx";

type LibraryView = "memory" | "skills" | "learning";

const VIEWS = [
  { value: "memory", label: msg({ context: "page title, what tare has learned" })`Memory` },
  { value: "skills", label: msg({ context: "page title, skills and agents" })`Skills` },
  {
    value: "learning",
    label: msg({ context: "page title, what tare's learner did and left to decide" })`Learning`,
  },
] as const satisfies ReadonlyArray<{ readonly value: LibraryView; readonly label: string | Msg }>;

const MEMORY_GROUP_TITLES: Readonly<Record<TareMemoryGroupKey, string | Msg>> = {
  due: msg("Due for review"),
  waiting: msg("Waiting for you"),
  preferences: msg({ context: "standing choices tare keeps" })`Preferences`,
  findings: msg({ context: "things tare learned" })`Findings`,
  "set-aside": msg("Archived and replaced"),
};

const SKILL_GROUP_TITLES: Readonly<Record<TareSkillGroupKey, string | Msg>> = {
  "needs-a-fix": msg("Offered, rarely used"),
  drafts: msg("Drafted by tare"),
  "used-most": msg("Used most"),
  live: msg({ context: "skills Claude can use now" })`Ready to use`,
  shelved: msg({ context: "skills put away" })`Shelved`,
};

/** Groups that ask something of the developer. */
const ASKING: ReadonlySet<string> = new Set(["due", "waiting", "needs-a-fix", "drafts"]);

type Navigation = StackNavigationProp<DetailRoutes>;

function Page(props: {
  readonly header: ReactNode;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly children: ReactNode;
}) {
  const paddingBottom = useListBottomPadding(28);
  return (
    <ScrollPage
      paddingBottom={paddingBottom}
      refreshControl={{ refreshing: props.refreshing, onRefresh: props.onRefresh }}
    >
      {props.header}
      {props.children}
    </ScrollPage>
  );
}

function MemoryPage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header: ReactNode;
}) {
  const navigation = useNavigation<Navigation>();
  const m = useMessages();
  const locale = useFormattingLocale();
  const memory = useLibraryQuery(
    tareLibraryEnvironment.memory({ environmentId: props.environmentId, input: {} }),
  );
  const groups =
    memory.data === null
      ? []
      : groupTareMemoryRows(
          filterTareMemoryRows(tareMemoryRows(memory.data), { kind: "all" }, props.query),
        );
  return (
    <Page
      header={props.header}
      refreshing={memory.isPending && memory.data !== null}
      onRefresh={memory.refresh}
    >
      {memory.data === null ? (
        <ListMessage
          key="state"
          icon="brain"
          title={
            memory.error === null
              ? m(msg("Reading tare's memory…"))
              : m(msg("Could not read tare's memory"))
          }
          detail={memory.error ?? m(msg("One moment."))}
          {...(memory.error === null
            ? {}
            : { actionLabel: m(msg("Retry")), onAction: memory.refresh })}
        />
      ) : groups.length === 0 ? (
        props.query.trim() === "" ? (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("Nothing in memory yet"))}
            detail={m(
              msg(
                "What tare learns from your sessions, and what it proposes to keep, shows up here.",
              ),
            )}
          />
        ) : (
          <ListMessage
            key="state"
            icon="magnifyingglass"
            title={m(msg("No matches"))}
            detail={m(msg("Nothing in memory mentions that."))}
          />
        )
      ) : (
        groups.flatMap((group) => [
          <LibraryGroupHeader
            key={`group:${group.key}`}
            title={m(MEMORY_GROUP_TITLES[group.key])}
            count={group.rows.length}
            asking={ASKING.has(group.key)}
          />,
          ...group.rows.map((row) => (
            <LibraryRow
              key={`${group.key}:${row.key}`}
              title={row.kind === "entry" ? row.entry.summary : row.proposal.text}
              line={tareMemoryRowLine(row, m, locale)}
              onPress={() =>
                navigation.push("LibraryMemory", {
                  environmentId: props.environmentId,
                  item: row.key,
                })
              }
            />
          )),
        ])
      )}
    </Page>
  );
}

function SkillsPage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header: ReactNode;
}) {
  const navigation = useNavigation<Navigation>();
  const theme = useTheme();
  const m = useMessages();
  const [showShelved, setShowShelved] = useState(false);
  const skills = useLibraryQuery(
    tareLibraryEnvironment.skills({ environmentId: props.environmentId, input: {} }),
  );
  const indexed = skills.data?.indexed ?? false;
  const searching = props.query.trim() !== "";
  const groups =
    skills.data === null
      ? []
      : groupTareSkills(filterTareSkills(skills.data.skills, "all", props.query));
  const rowLine = (skill: TareSkill) =>
    [
      tareSkillKind(skill, m),
      tareSkillUse(skill, indexed, m),
      skill.needsFix ? m(msg("description too broad")) : null,
    ]
      .filter((piece) => piece !== null && piece !== "")
      .join(" · ");
  return (
    <Page
      header={props.header}
      refreshing={skills.isPending && skills.data !== null}
      onRefresh={skills.refresh}
    >
      {skills.data === null ? (
        <ListMessage
          key="state"
          icon="brain"
          title={
            skills.error === null ? m(msg("Reading skills…")) : m(msg("Could not read skills"))
          }
          detail={skills.error ?? m(msg("One moment."))}
          {...(skills.error === null
            ? {}
            : { actionLabel: m(msg("Retry")), onAction: skills.refresh })}
        />
      ) : groups.length === 0 ? (
        searching ? (
          <ListMessage
            key="state"
            icon="magnifyingglass"
            title={m(msg("No matches"))}
            detail={m(msg("No skill or agent mentions that."))}
          />
        ) : (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("No skills found"))}
            detail={m(msg("Skills and agents Claude Code can use on this machine show up here."))}
          />
        )
      ) : (
        [
          indexed ? null : (
            <Text
              key="unindexed"
              fontSize={12}
              color={theme.muted}
              numberOfLines={0}
              layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}
            >
              {m(msg("tare has not indexed this machine yet, so use is unknown."))}
            </Text>
          ),
          ...groups.flatMap((group) => [
            <LibraryGroupHeader
              key={`group:${group.key}`}
              title={m(SKILL_GROUP_TITLES[group.key])}
              count={group.skills.length}
              asking={ASKING.has(group.key)}
            />,
            // Shelved skills are many and rarely wanted; a search still finds them.
            ...(group.key === "shelved" && !searching && !showShelved
              ? [
                  <LibraryRow
                    key="show-shelved"
                    title={m(msg("Show shelved skills and agents"))}
                    line={m(msg("tare finds shelved skills when they are needed."))}
                    onPress={() => setShowShelved(true)}
                  />,
                ]
              : group.skills.map((skill) => (
                  <LibraryRow
                    key={`${group.key}:${skill.id}`}
                    title={skill.name}
                    line={rowLine(skill)}
                    {...(skill.needsFix ? { tone: "warning" as const } : {})}
                    onPress={() =>
                      navigation.push("LibrarySkill", {
                        environmentId: props.environmentId,
                        skillId: skill.id,
                      })
                    }
                  />
                ))),
          ]),
        ]
      )}
    </Page>
  );
}

/** apps/mobile's Library tab: what tare remembers and the skills Claude is offered, on one machine. */
export function LibraryScreen() {
  const theme = useTheme();
  const m = useMessages();
  const environments = useAtomValue(libraryEnvironmentsAtom);
  const [view, setView] = useState<LibraryView>("memory");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const environment =
    environments.find((candidate) => candidate.environmentId === picked) ?? environments[0];
  const title = { text: m(msg({ context: "navigation tab, tare's memory and skills" })`Library`) };
  if (environment === undefined) {
    return (
      <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
        <NavigationBar title={title} />
        <ListMessage
          icon="brain"
          title={m(msg("No environment connected"))}
          detail={m(msg("Connect an environment to see what tare remembers on it."))}
        />
      </View>
    );
  }
  const header = [
    <View
      key="views"
      layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 4 }}
    >
      <SegmentedControl
        options={VIEWS.map((option) => ({ ...option, label: m(option.label) }))}
        selected={view}
        onSelect={setView}
      />
    </View>,
    environments.length > 1 ? (
      <View key="environments" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 8 }}>
        <FilterChips
          options={environments.map((candidate) => ({
            value: candidate.environmentId,
            label: candidate.label,
          }))}
          selected={environment.environmentId}
          onSelect={setPicked}
        />
      </View>
    ) : null,
  ];
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={title}
        search={{
          placeholder:
            view === "memory"
              ? m(msg("Search facts and preferences"))
              : view === "skills"
                ? m(msg("Search skills and agents"))
                : m(msg("Search lessons and skill drafts")),
          onChange: setQuery,
        }}
      />
      {view === "memory" ? (
        <MemoryPage
          key={environment.environmentId}
          environmentId={environment.environmentId}
          query={query}
          header={header}
        />
      ) : view === "skills" ? (
        <SkillsPage
          key={environment.environmentId}
          environmentId={environment.environmentId}
          query={query}
          header={header}
        />
      ) : (
        <LearningPage
          key={environment.environmentId}
          environmentId={environment.environmentId}
          query={query}
          header={header}
        />
      )}
    </View>
  );
}

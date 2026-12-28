import { useAtom, useAtomValue } from "@effect/atom-react";
import { tareSkillsMatching } from "@t3tools/client-runtime/state/tare-capabilities";
import { tareCoverageViewLabel } from "@t3tools/client-runtime/state/tare-coverage";
import {
  filterTareSkills,
  groupTareMemoryRows,
  groupTareSkills,
  tareMemoryNeedsALook,
  tareMemoryProjects,
  tareMemoryRowLine,
  tareMemoryRows,
  tareProjectLabel,
  tareSkillKind,
  type TareMemoryGroupKey,
  type TareSkillFilter,
  type TareSkillGroupKey,
} from "@t3tools/client-runtime/state/tare-library";
import {
  searchTareMemoryRows,
  tareMemoryRecallInput,
  tareMemoryRowOutOfDate,
  tareMemoryStaleByName,
  tareMemoryViewKey,
  type TareMemoryView,
} from "@t3tools/client-runtime/state/tare-memory";
import {
  tareSkillRowLine,
  TARE_SKILL_SORTS,
  tareSkillsInOrder,
  tareSkillSortLabel,
  type TareSkillSort,
} from "@t3tools/client-runtime/state/tare-skill-runs";
import { withTareMemoryUse } from "@t3tools/client-runtime/state/tare-memory-activity";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareSkill } from "@t3tools/contracts/tareLibrary";
import { msg, type Msg } from "gt-i18n";
import { useEffect, useState, type ReactNode } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import {
  libraryEnvironmentsAtom,
  libraryMemoryViewAtom,
  libraryPlaceAtom,
  tareCapabilitiesEnvironment,
  tareLibraryEnvironment,
  tareMemoryEnvironment,
} from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { LibraryCoverage } from "./LibraryCoverage.tsx";
import { LearningPage } from "./LibraryLearning.tsx";
import { PagesPage } from "./LibraryPages.tsx";
import { LibraryShelveUnused } from "./LibraryShelveUnused.tsx";
import { FilterChips, LibraryGroupHeader, LibraryRow, useLibraryQuery } from "./LibraryUI.tsx";
import { YouPage } from "./LibraryYou.tsx";

type LibraryView = "memory" | "pages" | "skills" | "learning" | "you";

const VIEWS = [
  { value: "memory", label: msg({ context: "page title, what tare has learned" })`Memory` },
  {
    value: "pages",
    label: msg({
      context: "page title, tare's memory as one readable page per project and tool",
    })`Pages`,
  },
  { value: "skills", label: msg({ context: "page title, skills and agents" })`Skills` },
  {
    value: "learning",
    label: msg({ context: "page title, what tare's learner did and left to decide" })`Learning`,
  },
  {
    value: "you",
    label: msg({ context: "page title, what tare learned about the developer" })`You`,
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

const MEMORY_VIEWS = [
  { value: "all", label: msg({ context: "filter chip, everything in memory" })`All` },
  { value: "needs-a-look", label: msg("Needs a look") },
  {
    value: "out-of-date",
    label: msg({
      context: "filter chip, entries whose files have changed since they were saved",
    })`Out of date`,
  },
  { value: "due", label: msg({ context: "filter chip, entries due for review" })`Due` },
  { value: "archived", label: msg({ context: "filter chip, archived entries" })`Archived` },
  {
    value: "everywhere",
    label: msg({ context: "filter chip, entries for every project" })`Everywhere`,
  },
] as const satisfies ReadonlyArray<{
  readonly value: TareMemoryView["kind"];
  readonly label: string | Msg;
}>;

const SKILL_FILTERS = [
  { value: "all", label: msg({ context: "filter chip, every skill" })`All` },
  { value: "needs-a-fix", label: msg("Needs a fix") },
  { value: "live", label: msg({ context: "filter chip, skills Claude can use now" })`Live` },
  { value: "shelved", label: msg({ context: "filter chip, skills put away" })`Shelved` },
  { value: "drafts", label: msg({ context: "filter chip, skills tare drafted" })`Drafts` },
] as const satisfies ReadonlyArray<{
  readonly value: TareSkillFilter;
  readonly label: string | Msg;
}>;

/** A chip's label with how many it holds, when it holds any. */
const counted = (label: string, count: number) => (count > 0 ? `${label} ${count}` : label);

/** A project's chip; the prefix keeps a project named like a view apart from that view. */
const PROJECT_CHIP = "project:";

/** Long enough that a search is sent for a word, not for each letter of it. */
const RECALL_DEBOUNCE_MS = 250;

function useDebounced<A>(value: A, delayMs: number): A {
  const [debounced, setDebounced] = useState(value);
  // Follows `value` after it holds still for `delayMs`.
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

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

function CoveragePage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header: ReactNode;
  readonly onOpen: (view: TareMemoryView) => void;
  readonly onClose: () => void;
}) {
  const coverage = useLibraryQuery(
    tareMemoryEnvironment.coverage({ environmentId: props.environmentId, input: {} }),
  );
  return (
    <Page
      header={props.header}
      refreshing={coverage.isPending && coverage.data !== null}
      onRefresh={coverage.refresh}
    >
      <LibraryCoverage
        key="coverage"
        environmentId={props.environmentId}
        query={props.query}
        onOpen={props.onOpen}
        onClose={props.onClose}
      />
    </Page>
  );
}

function MemoryPage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header: ReactNode;
  readonly counting: boolean;
  readonly onCountingChange: (counting: boolean) => void;
}) {
  const navigation = useNavigation<Navigation>();
  const m = useMessages();
  const locale = useFormattingLocale();
  const [view, setView] = useAtom(libraryMemoryViewAtom);
  const { kind } = view;
  const { counting, onCountingChange: setCounting } = props;
  // A filter the coverage table set has no chip of its own, so it is given one while it is on.
  const memory = useLibraryQuery(
    tareLibraryEnvironment.memory({ environmentId: props.environmentId, input: {} }),
  );
  const titles = memory.data?.projectTitles;
  const coverageLabel = tareCoverageViewLabel(view, m, titles);
  const stale = tareMemoryStaleByName(
    useLibraryQuery(tareMemoryEnvironment.stale({ environmentId: props.environmentId, input: {} }))
      .data?.entries ?? null,
  );
  const uses = useAtomValue(tareLibraryEnvironment.memoryUses(props.environmentId));
  // The coverage table's search narrows its rows by name; memory itself is not searched.
  const settledQuery = useDebounced(counting ? "" : props.query, RECALL_DEBOUNCE_MS);
  const recalled = useAtomValue(
    tareMemoryEnvironment.recalled(props.environmentId, tareMemoryRecallInput(settledQuery, view)),
  );
  const canRemember = useAtomValue(
    tareMemoryEnvironment.remember.permissionAtom(props.environmentId),
  );
  const rows = memory.data === null ? [] : tareMemoryRows(memory.data);
  const projects = tareMemoryProjects(rows);
  const counts: Partial<Record<TareMemoryView["kind"], number>> = {
    "needs-a-look": rows.filter(tareMemoryNeedsALook).length,
    "out-of-date": stale.size,
  };
  const viewKey = tareMemoryViewKey(view);
  const hasChip =
    MEMORY_VIEWS.some((option) => option.value === viewKey) ||
    (view.kind === "project" && projects.includes(view.project));
  const selectedChip = view.kind === "project" ? `${PROJECT_CHIP}${view.project}` : viewKey;
  const outOfDate = m(
    msg({ context: "memory state, its files changed since it was saved" })`out of date`,
  );
  const groups = groupTareMemoryRows(
    searchTareMemoryRows({ rows, view, query: props.query, stale, recalled }),
  );
  const header = [
    props.header,
    <View key="memory-views" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}>
      <FilterChips<string>
        options={[
          ...MEMORY_VIEWS.map((option) => ({
            value: option.value,
            label: counted(m(option.label), counts[option.value] ?? 0),
          })),
          ...projects.map((project) => ({
            value: `${PROJECT_CHIP}${project}`,
            label: tareProjectLabel(project, titles).label,
          })),
          ...(coverageLabel === null || hasChip
            ? []
            : [{ value: selectedChip, label: coverageLabel }]),
        ]}
        selected={selectedChip}
        onSelect={(value) => {
          const chosen = MEMORY_VIEWS.find((option) => option.value === value);
          if (chosen !== undefined) setView({ kind: chosen.value });
          else if (
            value.startsWith(PROJECT_CHIP) &&
            projects.includes(value.slice(PROJECT_CHIP.length))
          )
            setView({ kind: "project", project: value.slice(PROJECT_CHIP.length) });
        }}
      />
    </View>,
    <View
      key="memory-actions"
      layout={{ flexDirection: "row", gap: 8, paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}
    >
      {canRemember ? (
        <View layout={{ flex: 1 }}>
          <Button
            fullWidth
            label={m(msg({ context: "button, opens the form that saves a preference" })`Remember…`)}
            onPress={() =>
              navigation.push("LibraryRemember", { environmentId: props.environmentId })
            }
          />
        </View>
      ) : null}
      <View layout={{ flex: 1 }}>
        <Button
          fullWidth
          label={m(msg("Check for repeats"))}
          onPress={() => navigation.push("LibraryRepeats", { environmentId: props.environmentId })}
        />
      </View>
    </View>,
  ];
  if (counting) {
    return (
      <CoveragePage
        environmentId={props.environmentId}
        query={props.query}
        header={props.header}
        onOpen={(next) => {
          setView(next);
          setCounting(false);
        }}
        onClose={() => setCounting(false)}
      />
    );
  }
  return (
    <Page
      header={header}
      refreshing={memory.isPending && memory.data !== null}
      onRefresh={memory.refresh}
    >
      <LibraryRow
        key="coverage"
        title={m(msg({ context: "opens a table of what is held and read per project" })`Coverage`)}
        line={m(msg("What is held for each project, and how much of it is read."))}
        onPress={() => setCounting(true)}
      />
      <LibraryRow
        key="map"
        title={m(msg({ context: "view switch, memory drawn as hubs and links" })`Map`)}
        line={m(msg("Memory drawn around its projects and tools, with what links to what."))}
        onPress={() => navigation.push("LibraryMap", { environmentId: props.environmentId })}
      />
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
        props.query.trim() === "" && kind !== "all" ? (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("Nothing here"))}
            detail={m(msg("No saved memory matches this filter."))}
          />
        ) : props.query.trim() === "" ? (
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
              line={
                row.kind === "entry"
                  ? withTareMemoryUse(
                      tareMemoryRowLine(row, m, locale, titles),
                      uses.get(row.entry.name),
                      m,
                    )
                  : tareMemoryRowLine(row, m, locale, titles)
              }
              {...(tareMemoryRowOutOfDate(row, stale) ? { badge: outOfDate } : {})}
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

/** Skills ranked by how well they fit a need, as an agent's own search ranks them. */
function SkillsByIntent(props: {
  readonly environmentId: EnvironmentId;
  readonly words: string;
  readonly skills: ReadonlyArray<TareSkill>;
  readonly rowLine: (skill: TareSkill) => string;
  readonly onOpen: (skill: TareSkill) => void;
}) {
  const m = useMessages();
  // The server records each search, so one is made when asked for and never per keystroke.
  const lookup = useLibraryQuery(
    tareCapabilitiesEnvironment.lookup({
      environmentId: props.environmentId,
      input: { query: props.words, limit: 20 },
    }),
  );
  if (lookup.data === null) {
    return (
      <ListMessage
        icon="magnifyingglass"
        title={lookup.error === null ? m(msg("Searching…")) : m(msg("Could not search"))}
        detail={lookup.error ?? m(msg("One moment."))}
        {...(lookup.error === null
          ? {}
          : { actionLabel: m(msg("Retry")), onAction: lookup.refresh })}
      />
    );
  }
  const matched = tareSkillsMatching(props.skills, lookup.data.matches);
  return matched.length === 0 ? (
    <ListMessage
      icon="magnifyingglass"
      title={m(msg("No matches"))}
      detail={m(msg("No skill or agent fits that."))}
    />
  ) : (
    matched.map((skill) => (
      <LibraryRow
        key={skill.id}
        title={skill.name}
        line={props.rowLine(skill)}
        onPress={() => props.onOpen(skill)}
      />
    ))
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
  const locale = useFormattingLocale();
  const [sort, setSort] = useState<TareSkillSort>("attention");
  const [filter, setFilter] = useState<TareSkillFilter>("all");
  const [showShelved, setShowShelved] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  // The words a search by what a skill does was asked for; typing other words ends it.
  const [asked, setAsked] = useState<string | null>(null);
  const words = props.query.trim();
  const byIntent = asked !== null && asked === words;
  const skills = useLibraryQuery(
    tareLibraryEnvironment.skills({ environmentId: props.environmentId, input: {} }),
  );
  const indexed = skills.data?.indexed ?? false;
  const searching = words !== "";
  const found =
    skills.data === null ? [] : filterTareSkills(skills.data.skills, filter, props.query);
  const groups = groupTareSkills(found);
  const all = skills.data?.skills ?? [];
  const counts: Partial<Record<TareSkillFilter, number>> = {
    "needs-a-fix": all.filter((skill) => skill.needsFix).length,
    drafts: all.filter((skill) => skill.state === "draft").length,
  };
  const filterChips = (
    <View key="skill-filters" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}>
      <FilterChips
        options={SKILL_FILTERS.filter(
          (option) =>
            option.value !== "drafts" || option.value === filter || (counts.drafts ?? 0) > 0,
        ).map((option) => ({
          value: option.value,
          label: counted(m(option.label), counts[option.value] ?? 0),
        }))}
        selected={filter}
        onSelect={setFilter}
      />
    </View>
  );
  // Asking for the shelved ones is asking to see them.
  const shelvedShown = searching || showShelved || filter === "shelved";
  const sorted =
    sort === "attention"
      ? { skills: [], shelved: 0 }
      : tareSkillsInOrder(found, sort, shelvedShown);
  const openSkill = (skill: TareSkill) =>
    navigation.push("LibrarySkill", { environmentId: props.environmentId, skillId: skill.id });
  const searchByIntent = (
    <LibraryRow
      key="by-intent"
      title={m(msg("Search by what it does"))}
      line={m(msg("Finds the skills that fit a need, shelved ones included."))}
      onPress={() => setAsked(words)}
    />
  );
  const rowLine = (skill: TareSkill) =>
    [
      tareSkillKind(skill, m),
      tareSkillRowLine(skill, indexed, m, locale),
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
      ) : sweeping ? (
        <LibraryShelveUnused
          key="sweep"
          environmentId={props.environmentId}
          onClose={() => setSweeping(false)}
        />
      ) : byIntent ? (
        [
          <LibraryRow
            key="by-name"
            title={m(msg("Search names instead"))}
            line={m(msg("Best fits first, shelved skills included."))}
            onPress={() => setAsked(null)}
          />,
          filterChips,
          <SkillsByIntent
            key={`intent:${words}`}
            environmentId={props.environmentId}
            words={words}
            // The chip still narrows the list; the order stays the search's.
            skills={filterTareSkills(skills.data.skills, filter, "")}
            rowLine={rowLine}
            onOpen={openSkill}
          />,
        ]
      ) : groups.length === 0 ? (
        searching ? (
          [
            filterChips,
            <ListMessage
              key="state"
              icon="magnifyingglass"
              title={m(msg("No matches"))}
              detail={m(msg("No skill or agent mentions that."))}
            />,
            searchByIntent,
          ]
        ) : filter !== "all" ? (
          [
            filterChips,
            <ListMessage
              key="state"
              icon="brain"
              title={m(msg("Nothing matches"))}
              detail={m(msg("No entry fits this filter and search."))}
            />,
          ]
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
          searching ? searchByIntent : null,
          filterChips,
          <View key="skill-sorts" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12 }}>
            <FilterChips
              options={TARE_SKILL_SORTS.map((option) => ({
                value: option,
                label: tareSkillSortLabel(option, m),
              }))}
              selected={sort}
              onSelect={setSort}
            />
          </View>,
          ...sorted.skills.map((skill) => (
            <LibraryRow
              key={`sorted:${skill.id}`}
              title={skill.name}
              line={rowLine(skill)}
              {...(skill.needsFix ? { tone: "warning" as const } : {})}
              onPress={() => openSkill(skill)}
            />
          )),
          sorted.shelved > 0 ? (
            <LibraryRow
              key="show-shelved-sorted"
              title={m(msg("Show shelved skills and agents"))}
              line={m(msg("tare finds shelved skills when they are needed."))}
              onPress={() => setShowShelved(true)}
            />
          ) : null,
          ...(sort === "attention" ? groups : []).flatMap((group) => [
            <LibraryGroupHeader
              key={`group:${group.key}`}
              title={m(SKILL_GROUP_TITLES[group.key])}
              count={group.skills.length}
              asking={ASKING.has(group.key)}
            />,
            // Shelved skills are many and rarely wanted; a search still finds them.
            ...(group.key === "shelved" && !shelvedShown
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
                    onPress={() => openSkill(skill)}
                  />
                ))),
          ]),
          searching ? null : (
            <LibraryRow
              key="shelve-unused"
              title={m(msg("Shelve unused skills…"))}
              line={m(msg("See which skills were never used, and put them away."))}
              onPress={() => setSweeping(true)}
            />
          ),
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
  const [place, setPlace] = useAtom(libraryPlaceAtom);
  const { view, coverage: counting } = place;
  const setView = (next: LibraryView) => setPlace({ ...place, view: next });
  const setCounting = (coverage: boolean) => setPlace({ ...place, coverage });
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
              ? counting
                ? m(msg("Search projects"))
                : m(msg("Search facts and preferences"))
              : view === "pages"
                ? m(msg("Search pages"))
                : view === "skills"
                  ? m(msg("Search skills and agents"))
                  : view === "you"
                    ? m(msg("Search what tare learned about you"))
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
          counting={counting}
          onCountingChange={setCounting}
        />
      ) : view === "pages" ? (
        <PagesPage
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
      ) : view === "you" ? (
        <YouPage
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

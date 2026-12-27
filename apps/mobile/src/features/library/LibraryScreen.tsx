import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { tareSkillsMatching } from "@t3tools/client-runtime/state/tare-capabilities";
import { tareCoverageViewLabel } from "@t3tools/client-runtime/state/tare-coverage";
import {
  filterTareSkills,
  groupTareMemoryRows,
  groupTareSkills,
  tareMemoryNeedsALook,
  tareMemoryProjects,
  tareMemoryRows,
  tareProjectLabel,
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
  tareSkillsInOrder,
  TARE_SKILL_SORTS,
  tareSkillSortLabel,
  type TareSkillSort,
} from "@t3tools/client-runtime/state/tare-skill-runs";
import { withTareMemoryUse } from "@t3tools/client-runtime/state/tare-memory-activity";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareSkill } from "@t3tools/contracts/tareLibrary";
import { StackActions, useNavigation } from "@react-navigation/native";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SearchField } from "../../components/ui/SearchField";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { tareLearningEnvironment } from "../../state/tareLearning";
import { tareCapabilitiesEnvironment, tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareMemoryEnvironment } from "../../state/tareMemory";
import { tareYouEnvironment } from "../../state/tareYou";
import { LibraryCoverage } from "./LibraryCoverage";
import { LearningList } from "./LibraryLearning";
import { PagesList } from "./LibraryPages";
import { LibraryShelveUnused } from "./LibraryShelveUnused";
import { YouList } from "./LibraryYou";
import {
  libraryMemoryViewAtom,
  libraryPlaceAtom,
  useMemoryRowLine,
  useSkillKind,
  useSkillRowLine,
  type LibraryView,
} from "./libraryPresentation";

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
  { kind: "all", label: msg({ context: "filter chip, everything in memory" })`All` },
  { kind: "needs-a-look", label: msg("Needs a look") },
  {
    kind: "out-of-date",
    label: msg({
      context: "filter chip, entries whose files have changed since they were saved",
    })`Out of date`,
  },
  { kind: "due", label: msg({ context: "filter chip, entries due for review" })`Due` },
  { kind: "archived", label: msg({ context: "filter chip, archived entries" })`Archived` },
  {
    kind: "everywhere",
    label: msg({ context: "filter chip, entries for every project" })`Everywhere`,
  },
] as const satisfies ReadonlyArray<{
  readonly kind: TareMemoryView["kind"];
  readonly label: string | Msg;
}>;

const SKILL_FILTERS = [
  { key: "all", label: msg({ context: "filter chip, every skill" })`All` },
  { key: "needs-a-fix", label: msg("Needs a fix") },
  { key: "live", label: msg({ context: "filter chip, skills Claude can use now" })`Live` },
  { key: "shelved", label: msg({ context: "filter chip, skills put away" })`Shelved` },
  { key: "drafts", label: msg({ context: "filter chip, skills tare drafted" })`Drafts` },
] as const satisfies ReadonlyArray<{
  readonly key: TareSkillFilter;
  readonly label: string | Msg;
}>;

/** A chip's label with how many it holds, when it holds any. */
const counted = (label: string, count: number) => (count > 0 ? `${label} ${count}` : label);

/** Long enough that a search is sent for a word, not for each letter of it. */
const RECALL_DEBOUNCE_MS = 250;

/** Groups that ask something of the developer; their count is drawn in the warning colour. */
const ASKING: ReadonlySet<string> = new Set(["due", "waiting", "needs-a-fix", "drafts"]);

function LibraryRow(props: {
  readonly title: string;
  readonly line: string;
  readonly tone?: "warning";
  /** A state that asks for a look, said under the line in the warning colour. */
  readonly badge?: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.line, props.badge].filter(Boolean).join(", ")}
      className="gap-1 border-b border-border-subtle px-5 py-3 active:bg-subtle"
      onPress={props.onPress}
    >
      <Text className="text-base text-foreground" numberOfLines={3}>
        {props.title}
      </Text>
      {props.line === "" ? null : (
        <Text
          className={cn(
            "text-xs",
            props.tone === "warning" ? "text-warning-foreground" : "text-foreground-muted",
          )}
          numberOfLines={2}
        >
          {props.line}
        </Text>
      )}
      {props.badge === undefined ? null : (
        <Text className="text-xs text-warning-foreground">{props.badge}</Text>
      )}
    </Pressable>
  );
}

function Group(props: {
  readonly groupKey: string;
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}) {
  return (
    <View>
      <View className="flex-row items-baseline justify-between px-5 pb-1 pt-5">
        <Text className="font-t3-medium text-xs uppercase tracking-wide text-foreground-muted">
          {props.title}
        </Text>
        <Text
          className={cn(
            "text-xs",
            ASKING.has(props.groupKey) ? "text-warning-foreground" : "text-foreground-muted",
          )}
        >
          {props.count}
        </Text>
      </View>
      {props.children}
    </View>
  );
}

function MemoryList(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  /** The coverage table is shown in the list's place; the screen's pull to refresh follows it. */
  readonly counting: boolean;
  readonly onCountingChange: (counting: boolean) => void;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [view, setView] = useAtom(libraryMemoryViewAtom);
  const viewKey = tareMemoryViewKey(view);
  const { counting, onCountingChange: setCounting } = props;
  // A filter the coverage table set has no chip of its own, so it is given one while it is on.
  const memory = useEnvironmentQuery(
    tareLibraryEnvironment.memory({ environmentId: props.environmentId, input: {} }),
  );
  const titles = memory.data?.projectTitles;
  const line = useMemoryRowLine(titles);
  const coverageLabel = tareCoverageViewLabel(view, m, titles);
  const stale = tareMemoryStaleByName(
    useEnvironmentQuery(
      tareMemoryEnvironment.stale({ environmentId: props.environmentId, input: {} }),
    ).data?.entries ?? null,
  );
  const uses = useAtomValue(tareLibraryEnvironment.memoryUses(props.environmentId));
  // The coverage table's search narrows its rows by name; memory itself is not searched.
  const settledQuery = useDebouncedValue(counting ? "" : props.query, RECALL_DEBOUNCE_MS);
  const recalled = useAtomValue(
    tareMemoryEnvironment.recalled(props.environmentId, tareMemoryRecallInput(settledQuery, view)),
  );
  const canRemember = useAtomValue(
    tareMemoryEnvironment.remember.permissionAtom(props.environmentId),
  );
  if (counting) {
    return (
      <LibraryCoverage
        environmentId={props.environmentId}
        query={props.query}
        onOpen={(next) => {
          setView(next);
          setCounting(false);
        }}
        onClose={() => setCounting(false)}
      />
    );
  }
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
  const rows = tareMemoryRows(memory.data);
  const projects = tareMemoryProjects(rows);
  const counts: Partial<Record<TareMemoryView["kind"], number>> = {
    "needs-a-look": rows.filter(tareMemoryNeedsALook).length,
    "out-of-date": stale.size,
  };
  const hasChip =
    MEMORY_VIEWS.some((option) => option.kind === viewKey) ||
    (view.kind === "project" && projects.includes(view.project));
  const outOfDate = gt({
    context: "memory state, its files changed since it was saved",
  })`out of date`;
  const groups = groupTareMemoryRows(
    searchTareMemoryRows({
      rows,
      view,
      query: props.query,
      stale,
      recalled,
    }),
  );
  const open = (name: "LibraryRemember" | "LibraryRepeats" | "LibraryMap") =>
    navigation.dispatch(StackActions.push(name, { environmentId: props.environmentId }));
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-5 pt-3"
      >
        {MEMORY_VIEWS.map((option) => (
          <Chip
            key={option.kind}
            size="small"
            label={counted(m(option.label), counts[option.kind] ?? 0)}
            selected={option.kind === viewKey}
            onPress={() => setView({ kind: option.kind })}
          />
        ))}
        {projects.map((project) => (
          <Chip
            key={project}
            size="small"
            label={tareProjectLabel(project, titles).label}
            selected={view.kind === "project" && view.project === project}
            onPress={() => setView({ kind: "project", project })}
          />
        ))}
        {coverageLabel === null || hasChip ? null : (
          <Chip size="small" label={coverageLabel} selected onPress={() => {}} />
        )}
      </ScrollView>
      <View className="flex-row gap-2 px-5 pt-3">
        {canRemember ? (
          <View className="flex-1">
            <Button
              fullWidth
              label={gt({ context: "button, opens the form that saves a preference" })`Remember…`}
              onPress={() => open("LibraryRemember")}
            />
          </View>
        ) : null}
        <View className="flex-1">
          <Button fullWidth label={gt`Check for repeats`} onPress={() => open("LibraryRepeats")} />
        </View>
      </View>
      <LibraryRow
        title={gt({ context: "opens a table of what is held and read per project" })`Coverage`}
        line={gt`What is held for each project, and how much of it is read.`}
        onPress={() => setCounting(true)}
      />
      <LibraryRow
        title={gt({ context: "view switch, memory drawn as hubs and links" })`Map`}
        line={gt`Memory drawn around its projects and tools, with what links to what.`}
        onPress={() => open("LibraryMap")}
      />
      {groups.length > 0 ? null : props.query.trim() !== "" ? (
        <EmptyState
          variant="plain"
          title={gt`No matches`}
          detail={gt`Nothing in memory mentions that.`}
        />
      ) : view.kind === "all" ? (
        <EmptyState
          variant="plain"
          title={gt`Nothing in memory yet`}
          detail={gt`What tare learns from your sessions, and what it proposes to keep, shows up here.`}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={gt`Nothing here`}
          detail={gt`No saved memory matches this filter.`}
        />
      )}
      {groups.map((group) => (
        <Group
          key={group.key}
          groupKey={group.key}
          title={m(MEMORY_GROUP_TITLES[group.key])}
          count={group.rows.length}
        >
          {group.rows.map((row) => (
            <LibraryRow
              key={row.key}
              title={row.kind === "entry" ? row.entry.summary : row.proposal.text}
              line={
                row.kind === "entry"
                  ? withTareMemoryUse(line(row), uses.get(row.entry.name), m)
                  : line(row)
              }
              {...(tareMemoryRowOutOfDate(row, stale) ? { badge: outOfDate } : {})}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("LibraryMemory", {
                    environmentId: props.environmentId,
                    item: row.key,
                  }),
                )
              }
            />
          ))}
        </Group>
      ))}
    </>
  );
}

function SkillsList(props: { readonly environmentId: EnvironmentId; readonly query: string }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const kindLabel = useSkillKind();
  const describeRuns = useSkillRowLine();
  const [sort, setSort] = useState<TareSkillSort>("attention");
  const [filter, setFilter] = useState<TareSkillFilter>("all");
  const [showShelved, setShowShelved] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  // The words a search by what a skill does was asked for; typing other words ends it.
  const [asked, setAsked] = useState<string | null>(null);
  const words = props.query.trim();
  const byIntent = asked !== null && asked === words;
  const skills = useEnvironmentQuery(
    tareLibraryEnvironment.skills({ environmentId: props.environmentId, input: {} }),
  );
  // The server records each search, so one is made when asked for and never per keystroke.
  const lookup = useEnvironmentQuery(
    byIntent
      ? tareCapabilitiesEnvironment.lookup({
          environmentId: props.environmentId,
          input: { query: words, limit: 20 },
        })
      : null,
  );
  if (skills.data === null) {
    return (
      <EmptyState
        variant="plain"
        title={skills.error === null ? gt`Reading skills…` : gt`Could not read skills`}
        detail={skills.error ?? gt`One moment.`}
        {...(skills.error === null ? {} : { actionLabel: gt`Retry`, onAction: skills.refresh })}
      />
    );
  }
  if (sweeping) {
    return (
      <LibraryShelveUnused environmentId={props.environmentId} onClose={() => setSweeping(false)} />
    );
  }
  const { indexed } = skills.data;
  const searching = words !== "";
  const found = filterTareSkills(skills.data.skills, filter, props.query);
  const groups = groupTareSkills(found);
  const counts: Partial<Record<TareSkillFilter, number>> = {
    "needs-a-fix": skills.data.skills.filter((skill) => skill.needsFix).length,
    drafts: skills.data.skills.filter((skill) => skill.state === "draft").length,
  };
  const filterChips = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="gap-2 px-5 pt-3"
    >
      {SKILL_FILTERS.filter(
        (option) => option.key !== "drafts" || option.key === filter || (counts.drafts ?? 0) > 0,
      ).map((option) => (
        <Chip
          key={option.key}
          size="small"
          label={counted(m(option.label), counts[option.key] ?? 0)}
          selected={option.key === filter}
          onPress={() => setFilter(option.key)}
        />
      ))}
    </ScrollView>
  );
  // Asking for the shelved ones is asking to see them.
  const shelvedShown = searching || showShelved || filter === "shelved";
  const searchByIntent = (
    <LibraryRow
      title={gt`Search by what it does`}
      line={gt`Finds the skills that fit a need, shelved ones included.`}
      onPress={() => setAsked(words)}
    />
  );
  if (groups.length === 0 && !byIntent) {
    return searching ? (
      <>
        {filterChips}
        <EmptyState
          variant="plain"
          title={gt`No matches`}
          detail={gt`No skill or agent mentions that.`}
        />
        {searchByIntent}
      </>
    ) : filter !== "all" ? (
      <>
        {filterChips}
        <EmptyState
          variant="plain"
          title={gt`Nothing matches`}
          detail={gt`No entry fits this filter and search.`}
        />
      </>
    ) : (
      <EmptyState
        variant="plain"
        title={gt`No skills found`}
        detail={gt`Skills and agents Claude Code can use on this machine show up here.`}
      />
    );
  }
  const rowLine = (skill: TareSkill) =>
    [
      kindLabel(skill),
      describeRuns(skill, indexed),
      skill.needsFix ? gt`description too broad` : null,
    ]
      .filter((piece) => piece !== null && piece !== "")
      .join(" · ");
  const sorted =
    sort === "attention"
      ? { skills: [], shelved: 0 }
      : tareSkillsInOrder(found, sort, shelvedShown);
  const openSkill = (skill: TareSkill) =>
    navigation.dispatch(
      StackActions.push("LibrarySkill", {
        environmentId: props.environmentId,
        skillId: skill.id,
      }),
    );
  if (byIntent) {
    // The chip still narrows the list; the order stays the search's.
    const matched = (
      lookup.data === null ? [] : tareSkillsMatching(skills.data.skills, lookup.data.matches)
    ).filter((skill) => filterTareSkills([skill], filter, "").length > 0);
    return (
      <>
        <LibraryRow
          title={gt`Search names instead`}
          line={gt`Best fits first, shelved skills included.`}
          onPress={() => setAsked(null)}
        />
        {filterChips}
        {lookup.data === null ? (
          <EmptyState
            variant="plain"
            title={lookup.error === null ? gt`Searching…` : gt`Could not search`}
            detail={lookup.error ?? gt`One moment.`}
            {...(lookup.error === null ? {} : { actionLabel: gt`Retry`, onAction: lookup.refresh })}
          />
        ) : matched.length === 0 ? (
          <EmptyState
            variant="plain"
            title={gt`No matches`}
            detail={gt`No skill or agent fits that.`}
          />
        ) : (
          matched.map((skill) => (
            <LibraryRow
              key={skill.id}
              title={skill.name}
              line={rowLine(skill)}
              onPress={() => openSkill(skill)}
            />
          ))
        )}
      </>
    );
  }
  return (
    <>
      {indexed ? null : (
        <Text className="px-5 pt-3 text-xs text-foreground-muted">
          {gt`tare has not indexed this machine yet, so use is unknown.`}
        </Text>
      )}
      {searching ? searchByIntent : null}
      {filterChips}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-5 pt-3"
      >
        {TARE_SKILL_SORTS.map((option) => (
          <Chip
            key={option}
            size="small"
            label={tareSkillSortLabel(option, m)}
            selected={option === sort}
            onPress={() => setSort(option)}
          />
        ))}
      </ScrollView>
      {sorted.skills.map((skill) => (
        <LibraryRow
          key={skill.id}
          title={skill.name}
          line={rowLine(skill)}
          {...(skill.needsFix ? { tone: "warning" as const } : {})}
          onPress={() => openSkill(skill)}
        />
      ))}
      {sorted.shelved > 0 ? (
        <LibraryRow
          title={gt`Show shelved skills and agents`}
          line={gt`tare finds shelved skills when they are needed.`}
          onPress={() => setShowShelved(true)}
        />
      ) : null}
      {(sort === "attention" ? groups : []).map((group) => {
        // Shelved skills are many and rarely wanted; a search still finds them.
        const folded = group.key === "shelved" && !shelvedShown;
        return (
          <Group
            key={group.key}
            groupKey={group.key}
            title={m(SKILL_GROUP_TITLES[group.key])}
            count={group.skills.length}
          >
            {folded ? (
              <LibraryRow
                title={gt`Show shelved skills and agents`}
                line={gt`tare finds shelved skills when they are needed.`}
                onPress={() => setShowShelved(true)}
              />
            ) : (
              group.skills.map((skill) => (
                <LibraryRow
                  key={skill.id}
                  title={skill.name}
                  line={rowLine(skill)}
                  {...(skill.needsFix ? { tone: "warning" as const } : {})}
                  onPress={() => openSkill(skill)}
                />
              ))
            )}
          </Group>
        );
      })}
      {searching ? null : (
        <LibraryRow
          title={gt`Shelve unused skills…`}
          line={gt`See which skills were never used, and put them away.`}
          onPress={() => setSweeping(true)}
        />
      )}
    </>
  );
}

/** The Library tab: what tare remembers and the skills Claude is offered, on one machine. */
export function LibraryScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { environments, isReady } = useEnvironments();
  const [place, setPlace] = useAtom(libraryPlaceAtom);
  const { view, coverage: counting } = place;
  const setView = (next: LibraryView) => setPlace({ ...place, view: next });
  const setCounting = (coverage: boolean) => setPlace({ ...place, coverage });
  const [queries, setQueries] = useState<Readonly<Record<LibraryView, string>>>({
    memory: "",
    pages: "",
    skills: "",
    learning: "",
    you: "",
  });
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const searchRef = useRef<TextInputInstance>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the native search field a command asked for, once
  useEffect(() => {
    if (!place.searchFocus) return;
    searchRef.current?.focus();
    setPlace({ ...place, searchFocus: false });
  }, [place, setPlace]);
  const environment =
    environments.find((candidate) => candidate.environmentId === picked) ?? environments[0];
  const refreshTarget: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> | null = environment
    ? view === "memory" || view === "pages"
      ? tareLibraryEnvironment.memory({ environmentId: environment.environmentId, input: {} })
      : view === "skills"
        ? tareLibraryEnvironment.skills({ environmentId: environment.environmentId, input: {} })
        : view === "you"
          ? tareYouEnvironment.status(environment.environmentId)
          : tareLearningEnvironment.status({ environmentId: environment.environmentId, input: {} })
    : null;
  const refreshing = useEnvironmentQuery(
    environment && view === "memory" && counting
      ? tareMemoryEnvironment.coverage({ environmentId: environment.environmentId, input: {} })
      : refreshTarget,
  );
  const registry = useContext(RegistryContext);
  if (environment === undefined) {
    return isReady ? (
      <EmptyState
        variant="plain"
        title={gt`No environment connected`}
        detail={gt`Connect an environment to see what tare remembers on it.`}
      />
    ) : null;
  }
  const query = queries[view];
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing.isPending && refreshing.data !== null}
          onRefresh={
            view === "learning"
              ? () => tareLearningEnvironment.reread(environment.environmentId, registry)
              : view === "you"
                ? () => tareYouEnvironment.reread(environment.environmentId, registry)
                : refreshing.refresh
          }
        />
      }
    >
      <View className="gap-3 px-5 pb-1 pt-3">
        <SegmentedControl
          options={VIEWS.map((option) => ({ ...option, label: m(option.label) }))}
          selected={view}
          onSelect={setView}
          role="tab"
        />
        <View className="flex-row">
          <SearchField
            inputRef={searchRef}
            autoFocus={false}
            accessibilityLabel={gt`Search the library`}
            clearAccessibilityLabel={gt`Clear search`}
            placeholder={
              view === "memory"
                ? counting
                  ? gt`Search projects`
                  : gt`Search facts and preferences`
                : view === "pages"
                  ? gt`Search pages`
                  : view === "skills"
                    ? gt`Search skills and agents`
                    : view === "you"
                      ? gt`Search what tare learned about you`
                      : gt`Search lessons and skill drafts`
            }
            value={query}
            onChangeText={(text) => setQueries((current) => ({ ...current, [view]: text }))}
            onClear={() => setQueries((current) => ({ ...current, [view]: "" }))}
          />
        </View>
      </View>
      {environments.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-5 pt-2"
        >
          {environments.map((candidate) => (
            <Chip
              key={candidate.environmentId}
              label={candidate.label}
              selected={candidate.environmentId === environment.environmentId}
              onPress={() => setPicked(candidate.environmentId)}
            />
          ))}
        </ScrollView>
      ) : null}
      {view === "memory" ? (
        <MemoryList
          environmentId={environment.environmentId}
          query={query}
          counting={counting}
          onCountingChange={setCounting}
        />
      ) : view === "pages" ? (
        <PagesList environmentId={environment.environmentId} query={query} />
      ) : view === "skills" ? (
        <SkillsList environmentId={environment.environmentId} query={query} />
      ) : view === "you" ? (
        <YouList environmentId={environment.environmentId} query={query} />
      ) : (
        <LearningList environmentId={environment.environmentId} query={query} />
      )}
    </ScreenScrollView>
  );
}

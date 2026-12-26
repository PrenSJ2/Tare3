import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  tareMemoryNeedsALook,
  tareMemoryProjects,
  tareMemoryRowState,
  tareMemoryRows,
  tareProjectHint,
  tareProjectLabel,
  tareWhere,
  type TareMemoryRow,
  type TareMemoryState,
} from "@t3tools/client-runtime/state/tare-library";
import { tareCoverageViewLabel } from "@t3tools/client-runtime/state/tare-coverage";
import {
  tareMemoryUseDetail,
  tareMemoryUseLabel,
  type TareMemoryUse,
} from "@t3tools/client-runtime/state/tare-memory-activity";
import {
  searchTareMemoryRows,
  tareMemoryCanForget,
  tareMemoryCanLink,
  tareMemoryLinkChoices,
  tareMemoryRecallInput,
  tareMemoryStaleByName,
  tareMemoryViewFromKey,
  tareMemoryViewKey,
} from "@t3tools/client-runtime/state/tare-memory";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EditorId } from "@t3tools/contracts/editor";
import type { TareMemoryStaleEntry } from "@t3tools/contracts/tare/memory";
import type { TareMemoryEntry, TareProposal } from "@t3tools/contracts/tareLibrary";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { BrainIcon, ChevronDownIcon, XIcon } from "lucide-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { plural, part, T, useGT, useMessages, Var } from "gt-react";
import { useContext, useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useOpenInPreferredEditor } from "~/editorPreferences";
import { ensureLocalApi } from "~/localApi";
import { useDebouncedValue } from "~/state/queries";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareLibraryEnvironment } from "~/state/tareLibrary";
import { tareMemoryEnvironment } from "~/state/tareMemory";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  DetailHeading,
  DetailSection,
  ProposalDecisionButtons,
  Quote,
  ReasonForm,
  useDecisionOutcome,
} from "./libraryDetail";
import { formatLibraryDay } from "./libraryFormat";
import {
  LibraryNoMatches,
  LibraryShell,
  useLibraryEnvironment,
  type LibraryChip,
} from "./LibraryShell";
import type { LibrarySearch } from "./librarySearch";
import { MemoryCoverage } from "./MemoryCoverage";
import { MemoryMap } from "./MemoryMap";
import { MemoryRepeatsDialog } from "./MemoryRepeatsDialog";
import { RememberDialog } from "./RememberDialog";

/** How many projects get a chip of their own; the rest are in the More menu. */
const PROJECT_CHIPS = 5;

/** Long enough that a search is sent for a word, not for each letter of it. */
const RECALL_DEBOUNCE_MS = 250;

export function MemoryPage() {
  const search = useSearch({ from: "/_chat/library/memory" });
  const navigate = useNavigate({ from: "/library/memory" });
  const { environmentId, environments } = useLibraryEnvironment(search);
  const onSearchChange = (patch: Partial<LibrarySearch>) =>
    void navigate({ search: { ...search, ...patch }, replace: true });
  // Pushed, not replaced, so Back returns from the map to the list.
  const onViewChange = (view: LibrarySearch["view"]) =>
    void navigate({ search: { ...search, view } });
  // Pushed as well: Back returns from a coverage row's entries to the table.
  const onCoverageOpen = (filter: string | undefined) =>
    void navigate({
      search: { ...search, view: undefined, filter, q: undefined, item: undefined },
    });
  if (environmentId === null) {
    return (
      <LibraryShell
        view="memory"
        search={search}
        environmentId={null}
        environments={environments}
        chips={[]}
        filter="all"
        onSearchChange={onSearchChange}
        table={<LibraryEmpty />}
        detail={null}
      />
    );
  }
  const availableEditors =
    environments.find((e) => e.environmentId === environmentId)?.serverConfig?.availableEditors ??
    [];
  return (
    <MemoryLibrary
      environmentId={environmentId}
      environments={environments}
      availableEditors={availableEditors}
      search={search}
      onSearchChange={onSearchChange}
      onViewChange={onViewChange}
      onCoverageOpen={onCoverageOpen}
    />
  );
}

function LibraryEmpty({ children }: { readonly children?: ReactNode }) {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <BrainIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>Nothing here yet</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            What tare learns from your conversations shows up here once you keep it, with the words
            it came from.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

function MemoryLibrary({
  environmentId,
  environments,
  availableEditors,
  search,
  onSearchChange,
  onViewChange,
  onCoverageOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly environments: ReturnType<typeof useLibraryEnvironment>["environments"];
  readonly availableEditors: readonly EditorId[];
  readonly search: LibrarySearch;
  readonly onSearchChange: (patch: Partial<LibrarySearch>) => void;
  readonly onViewChange: (view: LibrarySearch["view"]) => void;
  /** Leave the coverage table for the list, on a filter key. */
  readonly onCoverageOpen: (filter: string | undefined) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const query = tareLibraryEnvironment.memory({ environmentId, input: {} });
  const result = useAtomValue(query);
  const list = AsyncResult.getOrElse(result, () => null);
  const rows = list ? tareMemoryRows(list) : [];
  const titles = list?.projectTitles;
  const view = tareMemoryViewFromKey(search.filter);
  const stale = tareMemoryStaleByName(
    AsyncResult.getOrElse(
      useAtomValue(tareMemoryEnvironment.stale({ environmentId, input: {} })),
      () => null,
    )?.entries ?? null,
  );
  const uses = useAtomValue(tareLibraryEnvironment.memoryUses(environmentId));
  const marks = useAtomValue(tareLibraryEnvironment.memoryMarks(environmentId));
  const counting = search.view === "coverage";
  // The coverage table's search narrows its rows by name; memory itself is not searched.
  const settledQuery = useDebouncedValue(counting ? undefined : search.q, RECALL_DEBOUNCE_MS);
  const recalled = useAtomValue(
    tareMemoryEnvironment.recalled(environmentId, tareMemoryRecallInput(settledQuery, view)),
  );
  const shown = searchTareMemoryRows({ rows, view, query: search.q ?? "", stale, recalled });
  const canRemember = useAtomValue(tareMemoryEnvironment.remember.permissionAtom(environmentId));
  const projects = tareMemoryProjects(rows);
  const selected = shown.find((row) => row.key === search.item) ?? shown[0] ?? null;
  // An entry a search or filter is hiding is opened by clearing them, so it can be shown.
  const openEntry = (name: string) => {
    const item = `entry:${name}`;
    onSearchChange(
      shown.some((row) => row.key === item) ? { item } : { item, q: undefined, filter: undefined },
    );
  };
  const needsALook = rows.filter(tareMemoryNeedsALook).length;
  const chips: LibraryChip[] = [
    { key: "all", label: <T context="filter chip, every entry">All</T> },
    {
      key: "needs-a-look",
      label: (
        <T>
          Needs a look <Var>{needsALook}</Var>
        </T>
      ),
    },
    ...projects.slice(0, PROJECT_CHIPS).map((project) => ({
      key: `project:${project}`,
      label: tareProjectLabel(project, titles).label,
    })),
    {
      key: "everywhere",
      label: <T context="filter chip, entries for every project">Everywhere</T>,
    },
    {
      key: "out-of-date",
      label:
        stale.size > 0 ? (
          <T context="filter chip, entries whose files have changed since they were saved">
            Out of date <Var>{stale.size}</Var>
          </T>
        ) : (
          <T context="filter chip, entries whose files have changed since they were saved">
            Out of date
          </T>
        ),
    },
    { key: "due", label: <T context="filter chip, entries due for review">Due</T> },
    { key: "archived", label: <T context="filter chip, archived entries">Archived</T> },
  ];
  // A filter the coverage table set has no chip of its own, so it is given one while it is on.
  const coverageLabel = tareCoverageViewLabel(view, resolve, titles);
  if (coverageLabel !== null && !chips.some((chip) => chip.key === tareMemoryViewKey(view))) {
    chips.push({ key: tareMemoryViewKey(view), label: coverageLabel });
  }
  const table =
    list === null ? (
      result._tag === "Failure" ? (
        <LibraryEmpty>
          <p className="text-sm text-destructive">
            {formatEnvironmentQueryError(result.cause, resolve)}
          </p>
          <Button variant="outline" size="sm" onClick={() => registry.refresh(query)}>
            <T>Retry</T>
          </Button>
        </LibraryEmpty>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">
          <T>Reading tare's memory…</T>
        </p>
      )
    ) : shown.length === 0 ? (
      rows.length > 0 ? (
        <LibraryNoMatches
          onShowAll={() => onSearchChange({ filter: undefined, q: undefined, item: undefined })}
        />
      ) : (
        <LibraryEmpty />
      )
    ) : search.view === "map" ? (
      <MemoryMap
        rows={shown}
        titles={titles}
        stale={new Set(stale.keys())}
        marks={marks}
        selectedKey={selected?.key ?? null}
        onSelect={(key) => onSearchChange({ item: key })}
      />
    ) : (
      <MemoryTable
        environmentId={environmentId}
        rows={shown}
        stale={stale}
        uses={uses}
        selectedKey={selected?.key ?? null}
        onSelect={(key) => onSearchChange({ item: key })}
      />
    );
  return (
    <LibraryShell
      view="memory"
      search={search}
      environmentId={environmentId}
      environments={environments}
      chips={chips}
      filter={counting ? "" : tareMemoryViewKey(view)}
      onSearchChange={(patch) =>
        counting && "filter" in patch ? onCoverageOpen(patch.filter) : onSearchChange(patch)
      }
      actions={
        <>
          {projects.length > PROJECT_CHIPS ? (
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="ghost" />}>
                <T context="button, opens a menu of the projects that have no filter chip">
                  More projects
                </T>
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {projects.slice(PROJECT_CHIPS).map((project) => {
                  const hint = tareProjectHint(project, resolve);
                  return (
                    <MenuItem
                      key={project}
                      onClick={() =>
                        counting
                          ? onCoverageOpen(`project:${project}`)
                          : onSearchChange({ filter: `project:${project}` })
                      }
                    >
                      {tareProjectLabel(project, titles).label}
                      {hint === null ? null : <MenuItemDetail>{hint}</MenuItemDetail>}
                    </MenuItem>
                  );
                })}
              </MenuPopup>
            </Menu>
          ) : null}
          <ToggleGroup
            aria-label={gt`Show memory as`}
            value={[search.view ?? "list"]}
            onValueChange={(next) => {
              const value = next[0];
              if (typeof value === "string") {
                onViewChange(value === "map" || value === "coverage" ? value : undefined);
              }
            }}
          >
            <Toggle value="list">
              <T context="view switch, memory as a table">List</T>
            </Toggle>
            <Toggle value="map">
              <T context="view switch, memory drawn as hubs and links">Map</T>
            </Toggle>
            <Toggle value="coverage">
              <T context="view switch, a table of what is held and read per project">Coverage</T>
            </Toggle>
          </ToggleGroup>
          <Button size="sm" variant="outline" onClick={() => onSearchChange({ open: "repeats" })}>
            <T>Check for repeats</T>
          </Button>
          {canRemember ? (
            <Button size="sm" onClick={() => onSearchChange({ open: "remember" })}>
              <T context="button, opens the form that saves a preference">Remember…</T>
            </Button>
          ) : null}
        </>
      }
      table={
        <>
          {counting ? (
            <MemoryCoverage
              environmentId={environmentId}
              query={search.q ?? ""}
              onOpen={onCoverageOpen}
              onShowAll={() => onSearchChange({ q: undefined })}
            />
          ) : (
            table
          )}
          {search.open === "remember" && canRemember ? (
            <RememberDialog
              environmentId={environmentId}
              projects={projects}
              onClose={() => onSearchChange({ open: undefined })}
              onSaved={(name) =>
                onSearchChange({
                  open: undefined,
                  filter: undefined,
                  q: undefined,
                  item: `entry:${name}`,
                })
              }
            />
          ) : search.open === "repeats" ? (
            <MemoryRepeatsDialog
              environmentId={environmentId}
              onClose={() => onSearchChange({ open: undefined })}
            />
          ) : null}
        </>
      }
      detail={
        counting || selected === null ? null : selected.kind === "entry" ? (
          <EntryDetail
            key={selected.key}
            environmentId={environmentId}
            availableEditors={availableEditors}
            entry={selected.entry}
            state={tareMemoryRowState(selected)}
            stale={stale.get(selected.entry.name) ?? null}
            use={uses.get(selected.entry.name)}
            canForget={tareMemoryCanForget(selected)}
            entries={list?.entries ?? []}
            onOpen={openEntry}
          />
        ) : (
          <ProposalDetail
            key={selected.key}
            environmentId={environmentId}
            proposal={selected.proposal}
          />
        )
      }
    />
  );
}

function useWhere(environmentId: EnvironmentId) {
  const resolve = useMessages();
  const titles = AsyncResult.getOrElse(
    useAtomValue(tareLibraryEnvironment.memory({ environmentId, input: {} })),
    () => null,
  )?.projectTitles;
  return (scope: string, projects: ReadonlyArray<string>, tools: ReadonlyArray<string>) =>
    tareWhere(scope, projects, tools, resolve, titles);
}

function StateBadge({
  state,
  reviewBy,
}: {
  readonly state: TareMemoryState;
  readonly reviewBy?: string;
}) {
  switch (state) {
    case "proposed":
      return (
        <Badge variant="info">
          <T context="memory state, waiting for the developer">proposed</T>
        </Badge>
      );
    case "contested":
      return (
        <Badge variant="warning">
          <T context="memory state, a session saw it fail">disputed</T>
        </Badge>
      );
    case "review-due":
      return (
        <Badge variant="warning">
          <T>review overdue</T>
        </Badge>
      );
    case "superseded":
      return (
        <Badge variant="outline">
          <T context="memory state, another entry took its place">replaced</T>
        </Badge>
      );
    case "archived":
      return (
        <Badge variant="outline">
          <T context="memory state">archived</T>
        </Badge>
      );
    case "active":
      return (
        <span className="text-xs text-muted-foreground">
          <T>
            review <Var>{formatLibraryDay(reviewBy ?? "")}</Var>
          </T>
        </span>
      );
  }
}

function MemoryTable({
  environmentId,
  rows,
  stale,
  uses,
  selectedKey,
  onSelect,
}: {
  readonly environmentId: EnvironmentId;
  readonly rows: ReadonlyArray<TareMemoryRow>;
  readonly stale: ReadonlyMap<string, TareMemoryStaleEntry>;
  readonly uses: ReadonlyMap<string, TareMemoryUse>;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const where = useWhere(environmentId);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>
            <T>What tare knows</T>
          </TableHead>
          <TableHead className="w-36">
            <T context="table column, the projects an entry applies in">Where</T>
          </TableHead>
          <TableHead className="w-40">
            <T context="table column, how often it was used">Use</T>
          </TableHead>
          <TableHead className="w-36">
            <T context="table column">State</T>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const entry = row.kind === "entry" ? row.entry : null;
          const proposal = row.kind === "proposal" ? row.proposal : null;
          const raised = (proposal?.also.length ?? 0) + 1;
          const lately = entry ? tareMemoryUseLabel(uses.get(entry.name), m) : null;
          return (
            <TableRow
              key={row.key}
              data-state={row.key === selectedKey ? "selected" : undefined}
              className="cursor-pointer"
              onClick={() => onSelect(row.key)}
            >
              <TableCell className="whitespace-normal">
                <button
                  type="button"
                  className="text-left leading-snug outline-none focus-visible:underline"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(row.key);
                  }}
                >
                  {entry ? entry.summary : proposal?.text}
                </button>
              </TableCell>
              <TableCell>
                <span className="text-muted-foreground">
                  {entry
                    ? where(entry.scope, entry.projects, entry.tools)
                    : where(
                        proposal?.scope ?? "project",
                        proposal?.projects ?? [],
                        proposal?.tools ?? [],
                      )}
                </span>
              </TableCell>
              <TableCell>
                <span className="text-muted-foreground">
                  {entry
                    ? entry.injectedRecently > 0
                      ? gt`${plural(
                          { count: entry.injectedRecently },
                          {
                            one: part`used ${{ count: entry.injectedRecently }} time in 30 days`,
                            other: part`used ${{ count: entry.injectedRecently }} times in 30 days`,
                          },
                        )}`
                      : entry.injected > 0
                        ? gt`${plural(
                            { count: entry.injected },
                            {
                              one: part`used ${{ count: entry.injected }} time`,
                              other: part`used ${{ count: entry.injected }} times`,
                            },
                          )}`
                        : gt`not used`
                    : gt`${plural(
                        { count: raised },
                        {
                          one: part`${{ count: raised }} conversation`,
                          other: part`${{ count: raised }} conversations`,
                        },
                      )}`}
                </span>
                {lately ? (
                  <span className="block text-xs text-muted-foreground">{lately}</span>
                ) : null}
              </TableCell>
              <TableCell>
                {entry && stale.has(entry.name) && tareMemoryRowState(row) === "active" ? (
                  <Badge variant="warning">
                    <T context="memory state, its files changed since it was saved">out of date</T>
                  </Badge>
                ) : (
                  <StateBadge
                    state={tareMemoryRowState(row)}
                    {...(entry ? { reviewBy: entry.reviewBy } : {})}
                  />
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** What a finding links to and what links to it, with a link added or taken away in place. */
function EntryLinks({
  environmentId,
  entry,
  entries,
  canDecide,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: TareMemoryEntry;
  readonly entries: ReadonlyArray<TareMemoryEntry>;
  readonly canDecide: boolean;
  readonly onOpen: (name: string) => void;
}) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const link = useAtomCommand(tareMemoryEnvironment.link);
  const unlink = useAtomCommand(tareMemoryEnvironment.unlink);
  const decided = useDecisionOutcome();
  const known = new Set(entries.map((candidate) => candidate.name));
  const choices = adding ? tareMemoryLinkChoices(entries, entry, query) : [];
  const named = (name: string) =>
    known.has(name) ? (
      <Button size="xs" variant="link" onClick={() => onOpen(name)}>
        <span className="truncate">{name}</span>
      </Button>
    ) : (
      <span className="truncate px-2 text-muted-foreground">{name}</span>
    );
  return (
    <>
      <DetailSection title={<T context="what this memory entry links to">Links</T>}>
        <ul className="flex flex-col">
          {entry.links.map((name) => (
            <li key={name} className="flex min-w-0 items-center justify-between gap-1">
              {named(name)}
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!canDecide}
                aria-label={gt`Remove the link to ${{ name }}`}
                onClick={async () => {
                  decided(await unlink({ environmentId, input: { from: entry.name, to: name } }));
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
        {entry.links.length === 0 && !adding ? (
          <p className="text-muted-foreground">
            <T>Links to nothing yet.</T>
          </p>
        ) : null}
        {adding ? (
          <div className="mt-1 flex flex-col gap-1">
            <Input
              autoFocus
              size="sm"
              aria-label={gt`Find an entry to link to`}
              placeholder={gt`Find an entry to link to`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setAdding(false);
              }}
            />
            <ul className="flex flex-col">
              {choices.map((choice) => (
                <li key={choice.name} className="flex min-w-0">
                  <Button
                    size="xs"
                    variant="ghost"
                    title={choice.summary}
                    onClick={async () => {
                      const done = decided(
                        await link({
                          environmentId,
                          input: { from: entry.name, to: choice.name },
                        }),
                      );
                      if (done) {
                        setAdding(false);
                        setQuery("");
                      }
                    }}
                  >
                    <span className="truncate">{choice.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
            {choices.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>Nothing to link to matches.</T>
              </p>
            ) : null}
            <div>
              <Button size="xs" variant="ghost" onClick={() => setAdding(false)}>
                <T>Cancel</T>
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-1">
            <Button
              size="xs"
              variant="outline"
              disabled={!canDecide}
              onClick={() => setAdding(true)}
            >
              <T context="button, link this memory entry to another">Add link</T>
            </Button>
          </div>
        )}
      </DetailSection>
      {entry.backlinks.length > 0 ? (
        <DetailSection title={<T context="entries that link to this one">Linked from</T>}>
          <ul className="flex flex-col">
            {entry.backlinks.map((name) => (
              <li key={name} className="flex min-w-0">
                {named(name)}
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}
    </>
  );
}

function EntryDetail({
  environmentId,
  availableEditors,
  entry,
  state,
  stale,
  use,
  canForget,
  entries,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly availableEditors: readonly EditorId[];
  readonly entry: TareMemoryEntry;
  readonly state: TareMemoryState;
  /** The files it rests on that have changed since it was saved, when any have. */
  readonly stale: TareMemoryStaleEntry | null;
  /** When it was last read or written, if that was lately. */
  readonly use: TareMemoryUse | undefined;
  readonly canForget: boolean;
  /** Every saved entry, to link to and to tell a link that leads somewhere from one that does not. */
  readonly entries: ReadonlyArray<TareMemoryEntry>;
  readonly onOpen: (name: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const where = useWhere(environmentId);
  const [archiving, setArchiving] = useState(false);
  const confirm = useAtomCommand(tareMemoryEnvironment.confirm);
  const archive = useAtomCommand(tareMemoryEnvironment.archive);
  const forget = useAtomCommand(tareMemoryEnvironment.forget);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.confirm.permissionAtom(environmentId));
  const openInEditor = useOpenInPreferredEditor(environmentId, availableEditors);
  const kind =
    entry.kind === "finding"
      ? gt({ context: "something tare learned" })`Finding`
      : gt({ context: "a standing choice tare keeps" })`Preference`;
  const meta = [
    entry.source,
    entry.savedOn ? formatLibraryDay(entry.savedOn) : null,
    entry.commit ? gt`commit ${{ commit: entry.commit }}` : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-4">
      <DetailHeading
        kind={
          <>
            {kind} · {where(entry.scope, entry.projects, entry.tools)}
          </>
        }
        title={entry.summary}
      />
      <DetailSection title={<T>Why tare believes it</T>}>
        <Quote text={entry.evidence} />
        {meta.length > 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">{meta.join(" · ")}</p>
        ) : null}
      </DetailSection>
      {entry.statusNote ? (
        <DetailSection
          title={entry.status === "archived" ? <T>Why it was archived</T> : <T>What was seen</T>}
        >
          {entry.statusNote}
        </DetailSection>
      ) : null}
      {entry.supersededBy ? (
        <DetailSection title={<T>Replaced by</T>}>{entry.supersededBy}</DetailSection>
      ) : null}
      {stale ? (
        <DetailSection title={<T>Changed since it was saved</T>}>
          <span className="text-warning-foreground">{stale.changed.join(", ")}</span>
          <p className="text-xs text-muted-foreground">
            <T>If it still holds, say so. If not, archive it.</T>
          </p>
        </DetailSection>
      ) : null}
      <DetailSection title={<T>Where it applies</T>}>
        {entry.appliesWhen.length > 0 ? (
          <T>
            When a prompt mentions <Var>{entry.appliesWhen.join(", ")}</Var>
          </T>
        ) : entry.tools.length > 0 ? (
          <T>
            Wherever <Var>{entry.tools.join(", ")}</Var> are used
          </T>
        ) : (
          where(entry.scope, entry.projects, entry.tools)
        )}
      </DetailSection>
      {entry.repoFolder ? (
        <DetailSection title={<T context="a second place a memory entry is saved">Also kept in</T>}>
          <span className="break-all">{entry.repoFolder}</span>
        </DetailSection>
      ) : null}
      {tareMemoryCanLink(entry) ? (
        <EntryLinks
          environmentId={environmentId}
          entry={entry}
          entries={entries}
          canDecide={canDecide}
          onOpen={onOpen}
        />
      ) : null}
      <DetailSection title={<T context="how often it was used">Use</T>}>
        {gt`${plural(
          { count: entry.injected },
          {
            "=0": "Not put in front of a prompt yet",
            one: part`Put in front of ${{ count: entry.injected }} prompt`,
            other: part`Put in front of ${{ count: entry.injected }} prompts`,
          },
        )}`}
        {tareMemoryUseDetail(use, m).map((fact) => (
          <p key={fact.label} className="text-xs text-muted-foreground">
            {fact.label} · {fact.value}
          </p>
        ))}
      </DetailSection>
      <DetailSection title={<T>Review</T>}>
        {state === "review-due" ? (
          <T>
            Was due <Var>{formatLibraryDay(entry.reviewBy)}</Var>
          </T>
        ) : (
          <T>
            Next look <Var>{formatLibraryDay(entry.reviewBy)}</Var>
          </T>
        )}
        {entry.lastConfirmed ? (
          <p className="text-xs text-muted-foreground">
            <T>
              Last said to hold <Var>{formatLibraryDay(entry.lastConfirmed)}</Var>
            </T>
          </p>
        ) : null}
      </DetailSection>
      {archiving ? (
        <ReasonForm
          label={gt`Why archive it`}
          placeholder={gt`Why it no longer holds`}
          confirmLabel={gt`Archive`}
          onCancel={() => setArchiving(false)}
          onSubmit={async (reason) =>
            decided(await archive({ environmentId, input: { name: entry.name, reason } }))
          }
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!canDecide}
            onClick={async () => {
              decided(await confirm({ environmentId, input: { name: entry.name } }));
            }}
          >
            {entry.status === "archived" ? <T>Restore</T> : <T>Still true</T>}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={availableEditors.length === 0}
            onClick={async () => {
              const result = await openInEditor(entry.path, { exactPath: true });
              if (result._tag === "Success") return;
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Could not open the file`,
                  description:
                    thrownErrorMessage(squashAtomCommandFailure(result), m) ?? entry.path,
                }),
              );
            }}
          >
            <T context="verb, opens the file in an editor">Edit</T>
          </Button>
          {entry.status === "archived" ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={!canDecide}
              onClick={() => setArchiving(true)}
            >
              <T context="verb">Archive</T>
            </Button>
          )}
          {canForget ? (
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={!canDecide}
              onClick={async () => {
                const confirmed = await ensureLocalApi().dialogs.confirm(
                  gt`Forget this preference? Its file is deleted, and that cannot be undone.`,
                  { variant: "destructive" },
                );
                if (confirmed) {
                  decided(await forget({ environmentId, input: { name: entry.name } }));
                }
              }}
            >
              <T context="verb, delete a saved preference">Forget</T>
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ProposalDetail({
  environmentId,
  proposal,
}: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareProposal;
}) {
  const gt = useGT();
  const where = useWhere(environmentId);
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
    <div className="flex flex-col gap-4">
      <DetailHeading
        kind={
          <>
            {heading} · {where(proposal.scope, proposal.projects, proposal.tools)}
            {proposal.by ? ` · ${proposal.by}` : ""}
          </>
        }
        title={proposal.text}
      />
      <DetailSection title={<T>Why tare believes it</T>}>
        <Quote text={proposal.excerpt || null} />
        {proposal.source ? (
          <p className="mt-1 text-xs text-muted-foreground">{proposal.source}</p>
        ) : null}
      </DetailSection>
      {proposal.why ? (
        <DetailSection title={<T>Why it matters</T>}>{proposal.why}</DetailSection>
      ) : null}
      {proposal.how ? (
        <DetailSection title={<T>How to apply it</T>}>{proposal.how}</DetailSection>
      ) : null}
      {proposal.when.length > 0 ? (
        <DetailSection title={<T>Where it applies</T>}>
          <T>
            When a prompt mentions <Var>{proposal.when.join(", ")}</Var>
          </T>
        </DetailSection>
      ) : null}
      {proposal.unsupported.length > 0 ? (
        <DetailSection title={<T>Not backed by the quote</T>}>
          <span className="text-warning-foreground">{proposal.unsupported.join(", ")}</span>
        </DetailSection>
      ) : null}
      {proposal.duplicateOf ? (
        <DetailSection title={<T>Looks like</T>}>{proposal.duplicateOf}</DetailSection>
      ) : null}
      {proposal.also.length > 0 ? (
        <DetailSection title={<T>Also raised by</T>}>
          <ul className="flex flex-col gap-1">
            {proposal.also.map((raise) => (
              <li key={raise.id} className="text-xs text-muted-foreground">
                {raise.by || "session"} {raise.source.slice(0, 8)}: {raise.text}
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}
      <ProposalDecisionButtons environmentId={environmentId} proposal={proposal} />
    </div>
  );
}

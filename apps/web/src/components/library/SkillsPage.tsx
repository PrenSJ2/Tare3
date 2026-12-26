import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  tareShelveKeptReason,
  tareShelveOutcome,
  tareShelvePlanView,
  tareSkillChange,
  tareSkillsMatching,
} from "@t3tools/client-runtime/state/tare-capabilities";
import {
  filterTareSkills,
  tareSkillFilterFromKey,
  tareSkillUse,
  type TareSkillFilter,
} from "@t3tools/client-runtime/state/tare-library";
import {
  sortTareSkills,
  TARE_SKILL_SORTS,
  tareSkillLastRun,
  tareSkillOffersNote,
  tareSkillRunRows,
  tareSkillRunsLine,
  tareSkillRunsNote,
  tareSkillSortFromKey,
  tareSkillSortLabel,
  type TareSkillSort,
} from "@t3tools/client-runtime/state/tare-skill-runs";
import { tareSkillDraftName } from "@t3tools/client-runtime/state/tare-learning";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareSkill, TareSkillList } from "@t3tools/contracts/tareLibrary";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { BlocksIcon } from "lucide-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { plural, part, T, useGT, useMessages, Var } from "gt-react";
import { useContext, useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareCapabilitiesEnvironment, tareLibraryEnvironment } from "~/state/tareLibrary";
import { useAtomCommand } from "~/state/use-atom-command";

import { SkillDraftActions } from "./learningActions";
import {
  LibraryNoMatches,
  LibraryShell,
  useLibraryEnvironment,
  type LibraryChip,
} from "./LibraryShell";
import type { LibrarySearch } from "./librarySearch";

export function SkillsPage() {
  const search = useSearch({ from: "/_chat/library/skills" });
  const navigate = useNavigate({ from: "/library/skills" });
  const { environmentId, environments } = useLibraryEnvironment(search);
  const onSearchChange = (patch: Partial<LibrarySearch>) =>
    void navigate({ search: { ...search, ...patch }, replace: true });
  if (environmentId === null) {
    return (
      <LibraryShell
        view="skills"
        search={search}
        environmentId={null}
        environments={environments}
        chips={[]}
        filter="all"
        onSearchChange={onSearchChange}
        table={<SkillsEmpty />}
        detail={null}
      />
    );
  }
  return (
    <SkillsLibrary
      environmentId={environmentId}
      environments={environments}
      search={search}
      onSearchChange={onSearchChange}
    />
  );
}

function SkillsEmpty({ children }: { readonly children?: ReactNode }) {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <BlocksIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>No skills found</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>Skills and agents Claude Code can use on this machine show up here.</T>
        </EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

function SkillsLibrary({
  environmentId,
  environments,
  search,
  onSearchChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly environments: ReturnType<typeof useLibraryEnvironment>["environments"];
  readonly search: LibrarySearch;
  readonly onSearchChange: (patch: Partial<LibrarySearch>) => void;
}) {
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const query = tareLibraryEnvironment.skills({ environmentId, input: {} });
  const result = useAtomValue(query);
  const list = AsyncResult.getOrElse(result, () => null);
  const filter = tareSkillFilterFromKey(search.filter);
  const sort = tareSkillSortFromKey(search.order);
  // The words a search by what a skill does was asked for; typing other words ends it.
  const [asked, setAsked] = useState<string | null>(null);
  const words = (search.q ?? "").trim();
  const view = { environmentId, environments, search, onSearchChange, filter };
  if (list === null) {
    return (
      <SkillsView {...view} list={null} shown={[]}>
        {result._tag === "Failure" ? (
          <SkillsEmpty>
            <p className="text-sm text-destructive">
              {formatEnvironmentQueryError(result.cause, resolve)}
            </p>
            <Button variant="outline" size="sm" onClick={() => registry.refresh(query)}>
              <T>Retry</T>
            </Button>
          </SkillsEmpty>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            <T>Reading skills…</T>
          </p>
        )}
      </SkillsView>
    );
  }
  if (asked !== null && asked === words) {
    return (
      <SkillsByIntent {...view} list={list} words={words} onNameSearch={() => setAsked(null)} />
    );
  }
  return (
    <SkillsView
      {...view}
      list={list}
      shown={sortTareSkills(filterTareSkills(list.skills, filter, words), sort)}
      sort={sort}
      note={
        words === "" ? null : (
          <Button variant="outline" size="sm" onClick={() => setAsked(words)}>
            <T>Search by what it does</T>
          </Button>
        )
      }
    />
  );
}

interface SkillsViewProps {
  readonly environmentId: EnvironmentId;
  readonly environments: ReturnType<typeof useLibraryEnvironment>["environments"];
  readonly search: LibrarySearch;
  readonly onSearchChange: (patch: Partial<LibrarySearch>) => void;
  readonly filter: TareSkillFilter;
}

/** Skills ranked by how well they fit a need, as an agent's own search ranks them. */
function SkillsByIntent({
  list,
  words,
  onNameSearch,
  ...view
}: SkillsViewProps & {
  readonly list: TareSkillList;
  readonly words: string;
  readonly onNameSearch: () => void;
}) {
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const lookup = tareCapabilitiesEnvironment.lookup({
    environmentId: view.environmentId,
    input: { query: words, limit: 20 },
  });
  const result = useAtomValue(lookup);
  const found = AsyncResult.getOrElse(result, () => null);
  const matched = found === null ? [] : tareSkillsMatching(list.skills, found.matches);
  const back = (
    <Button variant="ghost" size="sm" onClick={onNameSearch}>
      <T>Search names instead</T>
    </Button>
  );
  return (
    <SkillsView
      {...view}
      list={list}
      // The chip still narrows the list; the order stays the search's.
      shown={matched.filter((skill) => filterTareSkills([skill], view.filter, "").length > 0)}
      note={
        <>
          <span className="text-sm text-muted-foreground">
            <T>Best fits first, shelved skills included.</T>
          </span>
          {back}
        </>
      }
    >
      {found !== null ? null : result._tag === "Failure" ? (
        <SkillsEmpty>
          <p className="text-sm text-destructive">
            {formatEnvironmentQueryError(result.cause, resolve)}
          </p>
          <Button variant="outline" size="sm" onClick={() => registry.refresh(lookup)}>
            <T>Retry</T>
          </Button>
        </SkillsEmpty>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">
          <T>Searching…</T>
        </p>
      )}
    </SkillsView>
  );
}

/** The page around a list of skills. `children` stands in for the table while there is none. */
function SkillsView({
  environmentId,
  environments,
  search,
  onSearchChange,
  filter,
  list,
  shown,
  sort,
  note = null,
  children = null,
}: SkillsViewProps & {
  readonly list: TareSkillList | null;
  readonly shown: ReadonlyArray<TareSkill>;
  /** The list's order, where the developer may change it; a search by need keeps its own. */
  readonly sort?: TareSkillSort;
  readonly note?: ReactNode;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const [sweeping, setSweeping] = useState(false);
  const canChange = useAtomValue(tareCapabilitiesEnvironment.shelve.permissionAtom(environmentId));
  const skills = list?.skills ?? [];
  const selected = shown.find((skill) => skill.id === search.item) ?? shown[0] ?? null;
  const needsAFix = skills.filter((skill) => skill.needsFix).length;
  const drafts = skills.filter((skill) => skill.state === "draft").length;
  const chips: LibraryChip[] = [
    { key: "all", label: <T context="filter chip, every skill">All</T> },
    {
      key: "needs-a-fix",
      label: (
        <T>
          Needs a fix <Var>{needsAFix}</Var>
        </T>
      ),
    },
    { key: "live", label: <T context="filter chip, skills Claude can use now">Live</T> },
    { key: "shelved", label: <T context="filter chip, skills put away">Shelved</T> },
    ...(drafts > 0
      ? [
          {
            key: "drafts",
            label: (
              <T>
                Drafts <Var>{drafts}</Var>
              </T>
            ),
          },
        ]
      : []),
  ];
  const table =
    children ??
    (list === null ? null : shown.length === 0 ? (
      skills.length > 0 ? (
        <LibraryNoMatches
          onShowAll={() => onSearchChange({ filter: undefined, q: undefined, item: undefined })}
        />
      ) : (
        <SkillsEmpty />
      )
    ) : (
      <SkillsTable
        skills={shown}
        indexed={list.indexed}
        selectedId={selected?.id ?? null}
        onSelect={(id) => onSearchChange({ item: id })}
      />
    ));
  return (
    <LibraryShell
      view="skills"
      search={search}
      environmentId={environmentId}
      environments={environments}
      chips={chips}
      filter={filter}
      onSearchChange={onSearchChange}
      table={
        <div className="flex flex-col gap-3">
          {list === null ? null : (
            <div className="flex min-h-8 flex-wrap items-center gap-2">
              {note}
              <div className="flex-1" />
              {sort === undefined ? null : (
                <div className="w-48">
                  <Select
                    value={sort}
                    onValueChange={(next) =>
                      onSearchChange({
                        order: next === null || next === "attention" ? undefined : next,
                      })
                    }
                  >
                    <SelectTrigger size="sm" aria-label={gt`Sort skills`}>
                      <SelectValue>{tareSkillSortLabel(sort, m)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {TARE_SKILL_SORTS.map((option) => (
                        <SelectItem key={option} value={option}>
                          {tareSkillSortLabel(option, m)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={!canChange}
                onClick={() => setSweeping(true)}
              >
                <T context="button, opens a preview of the skills that are never used">
                  Shelve unused…
                </T>
              </Button>
            </div>
          )}
          {table}
          {sweeping ? (
            <ShelveUnusedDialog environmentId={environmentId} onClose={() => setSweeping(false)} />
          ) : null}
        </div>
      }
      detail={
        selected === null || children !== null ? null : (
          <SkillDetail
            key={selected.id}
            environmentId={environmentId}
            skill={selected}
            indexed={list?.indexed ?? false}
          />
        )
      }
    />
  );
}

/** A refused change says why: the server's reason (pinned, a name in the way) is the useful part. */
function useChangeOutcome() {
  const gt = useGT();
  const m = useMessages();
  return (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Action failed`,
          description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
        }),
      );
    }
    return false;
  };
}

function ShelveUnusedDialog({
  environmentId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const query = tareCapabilitiesEnvironment.shelvePlan({ environmentId, input: {} });
  const result = useAtomValue(query);
  const plan = AsyncResult.getOrElse(result, () => null);
  const apply = useAtomCommand(tareCapabilitiesEnvironment.applyShelvePlan);
  const changed = useChangeOutcome();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const view = plan === null ? null : tareShelvePlanView(plan);
  const picked = view === null ? [] : view.unused.filter((item) => !left.has(item.id));
  const shelve = async () => {
    setBusy(true);
    const outcome = await apply({ environmentId, input: { ids: picked.map((item) => item.id) } });
    setBusy(false);
    if (outcome._tag !== "Success") {
      changed(outcome);
      return;
    }
    const { shelved, failed } = tareShelveOutcome(outcome.value);
    toastManager.add(
      stackedThreadToast({
        type: failed.length > 0 ? "warning" : "success",
        title: gt`${plural(
          { count: shelved },
          {
            one: part`Shelved ${{ count: shelved }} skill`,
            other: part`Shelved ${{ count: shelved }} skills`,
          },
        )}`,
        description:
          failed.length > 0
            ? gt`Could not shelve ${{ names: failed.map((item) => item.name).join(", ") }}`
            : undefined,
      }),
    );
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            <T>Shelve unused skills</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Shelving takes a skill out of what Claude reads on every turn. Nothing is deleted:
              agents still find a shelved skill when a task needs it, and you can restore any of
              them here.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {view === null || plan === null ? (
            result._tag === "Failure" ? (
              <div className="flex flex-col items-start gap-2">
                <p className="text-sm text-destructive">
                  {formatEnvironmentQueryError(result.cause, resolve)}
                </p>
                <Button variant="outline" size="sm" onClick={() => registry.refresh(query)}>
                  <T>Retry</T>
                </Button>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="xs" /> <T>Checking which skills were never used…</T>
              </p>
            )
          ) : !plan.usageEvidence ? (
            <p className="text-sm">
              <T>
                tare has not seen any skill used on this machine yet, so it cannot tell which ones
                you do without. Nothing is shelved until it has.
              </T>
            </p>
          ) : view.unused.length === 0 ? (
            <p className="text-sm">
              <T>Nothing to shelve: every skill here is used, or something you use calls it.</T>
            </p>
          ) : (
            <ShelvePlanSection
              title={
                <T>
                  Never used · about <Var>{view.tokens.toLocaleString()}</Var> tokens on every turn
                </T>
              }
            >
              {view.unused.map((item) => (
                <label key={item.id} className="flex items-center gap-2.5 py-1 text-sm">
                  <Checkbox
                    checked={!left.has(item.id)}
                    disabled={busy}
                    onCheckedChange={(checked) => {
                      const next = new Set(left);
                      if (checked) next.delete(item.id);
                      else next.add(item.id);
                      setLeft(next);
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.kind === "agent" ? (
                    <span className="text-xs text-muted-foreground">
                      <T context="a Claude Code subagent">agent</T>
                    </span>
                  ) : null}
                </label>
              ))}
            </ShelvePlanSection>
          )}
          {view !== null && plan?.usageEvidence && view.kept.length > 0 ? (
            <ShelvePlanSection title={<T>Never used, and kept</T>}>
              {view.kept.map((item) => (
                <div key={item.id} className="flex items-baseline gap-2.5 py-1 text-sm">
                  <span className="min-w-0 truncate">{item.name}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {tareShelveKeptReason(item, resolve)}
                  </span>
                </div>
              ))}
            </ShelvePlanSection>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={busy || picked.length === 0 || !plan?.usageEvidence} onClick={shelve}>
            {busy ? <Spinner size="xs" /> : null}{" "}
            {gt`${plural(
              { count: picked.length },
              {
                "=0": "Shelve",
                one: part`Shelve ${{ count: picked.length }} skill`,
                other: part`Shelve ${{ count: picked.length }} skills`,
              },
            )}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ShelvePlanSection({
  title,
  children,
}: {
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

function useSkillKind() {
  const gt = useGT();
  return (skill: TareSkill) =>
    skill.state === "draft"
      ? gt`draft by tare`
      : skill.state === "shelved"
        ? gt({ context: "skill state, put away" })`shelved`
        : skill.origin === "plugin"
          ? gt({ context: "skill from a Claude Code plugin" })`plugin`
          : skill.kind === "agent"
            ? gt({ context: "a Claude Code subagent" })`agent`
            : gt({ context: "skill state, Claude can use it" })`live`;
}

function SkillStateBadge({ skill }: { readonly skill: TareSkill }) {
  if (skill.needsFix) {
    return (
      <Badge variant="warning">
        <T>description too broad</T>
      </Badge>
    );
  }
  if (skill.state === "draft") {
    return (
      <Badge variant="info">
        <T>waiting for you</T>
      </Badge>
    );
  }
  return skill.state === "shelved" ? null : (
    <span className="text-muted-foreground/60">
      <T context="skill state, nothing wrong">healthy</T>
    </span>
  );
}

function SkillsTable({
  skills,
  indexed,
  selectedId,
  onSelect,
}: {
  readonly skills: ReadonlyArray<TareSkill>;
  readonly indexed: boolean;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const kindLabel = useSkillKind();
  const m = useMessages();
  return (
    // Fixed layout keeps Kind, Runs, Last run and State whole; the name takes what is left.
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead>
            <T context="table column">Skill</T>
          </TableHead>
          <TableHead className="w-28">
            <T context="table column, live, plugin, shelved or draft">Kind</T>
          </TableHead>
          <TableHead className="w-14 text-right">
            <T context="table column, how many times a skill ran">Runs</T>
          </TableHead>
          <TableHead className="w-28">
            <T context="table column, when a skill last ran">Last run</T>
          </TableHead>
          <TableHead className="w-40">
            <T context="table column">State</T>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {skills.map((skill) => (
          <TableRow
            key={skill.id}
            data-state={skill.id === selectedId ? "selected" : undefined}
            className="cursor-pointer"
            onClick={() => onSelect(skill.id)}
          >
            <TableCell>
              <button
                type="button"
                className="block max-w-full truncate text-left outline-none focus-visible:underline"
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(skill.id);
                }}
              >
                {skill.name}
              </button>
            </TableCell>
            <TableCell>
              <span className="text-muted-foreground">{kindLabel(skill)}</span>
            </TableCell>
            <TableCell className="text-right">
              <span className="tabular-nums">
                {indexed && skill.invocations > 0 ? skill.invocations.toLocaleString() : null}
              </span>
            </TableCell>
            <TableCell>
              <span className="text-muted-foreground">
                {indexed ? tareSkillLastRun(skill, m) : null}
              </span>
            </TableCell>
            <TableCell>
              <SkillStateBadge skill={skill} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function SkillChange({
  environmentId,
  skill,
}: {
  readonly environmentId: EnvironmentId;
  readonly skill: TareSkill;
}) {
  const change = tareSkillChange(skill);
  const shelve = useAtomCommand(tareCapabilitiesEnvironment.shelve);
  const restore = useAtomCommand(tareCapabilitiesEnvironment.restore);
  const canChange = useAtomValue(tareCapabilitiesEnvironment.shelve.permissionAtom(environmentId));
  const changed = useChangeOutcome();
  const [busy, setBusy] = useState(false);
  if (change === null) return null;
  const run = async () => {
    setBusy(true);
    const target = { environmentId, input: { name: skill.id } };
    changed(change === "shelve" ? await shelve(target) : await restore(target));
    setBusy(false);
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-xs text-muted-foreground">
        {change === "shelve" ? (
          <T>
            Shelving takes it out of what Claude reads on every turn. Agents still find it when a
            task needs it, and you can restore it here.
          </T>
        ) : change === "restore" ? (
          <T>
            Shelved: Claude does not read it until a task calls for it. Restore it to load it in
            every session again.
          </T>
        ) : (
          <T>
            Its plugin <Var>{skill.plugin}</Var> is switched off. Switching it on brings back
            everything the plugin has.
          </T>
        )}
      </p>
      <Button size="sm" variant="outline" disabled={!canChange || busy} onClick={run}>
        {busy ? <Spinner size="xs" /> : null}{" "}
        {change === "shelve" ? (
          <T context="verb, puts a skill away">Shelve</T>
        ) : change === "restore" ? (
          <T context="verb, brings a shelved skill back">Restore</T>
        ) : (
          <T>Switch plugin on</T>
        )}
      </Button>
    </div>
  );
}

/** The last few times a skill ran: the day and the project. tare records no outcome for a run. */
function SkillRunList({
  environmentId,
  id,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
}) {
  const m = useMessages();
  const result = useAtomValue(tareLibraryEnvironment.skillRuns({ environmentId, input: { id } }));
  const runs = AsyncResult.getOrElse(result, () => null);
  if (runs === null) {
    return result._tag === "Failure" ? (
      <p className="text-xs text-destructive">{formatEnvironmentQueryError(result.cause, m)}</p>
    ) : null;
  }
  return (
    <ul className="flex flex-col">
      {tareSkillRunRows(runs.runs, m).map((run) => (
        <li key={run.key} className="flex items-baseline gap-3 py-0.5">
          <span className="w-28 shrink-0 text-muted-foreground tabular-nums">{run.day}</span>
          <span className="min-w-0 truncate">{run.project}</span>
        </li>
      ))}
    </ul>
  );
}

function SkillDetail({
  environmentId,
  skill,
  indexed,
}: {
  readonly environmentId: EnvironmentId;
  readonly skill: TareSkill;
  readonly indexed: boolean;
}) {
  const kindLabel = useSkillKind();
  const m = useMessages();
  const offers = tareSkillUse(skill, indexed, m);
  const draftName = tareSkillDraftName(skill);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          {skill.kind === "agent" ? (
            <T context="a Claude Code subagent">Agent</T>
          ) : (
            <T context="a Claude Code skill">Skill</T>
          )}
          {/* A user's own agent is labelled by its kind alone; saying it twice reads as a typo. */}
          {skill.kind === "agent" && skill.origin === "user" && skill.state === "live"
            ? null
            : ` · ${kindLabel(skill)}`}
        </p>
        <h2 className="text-base leading-snug font-medium">{skill.name}</h2>
      </div>
      <blockquote className="border-l-2 border-border py-0.5 pl-3 text-sm leading-relaxed">
        {skill.description || <T>No description.</T>}
      </blockquote>
      {skill.needsFix ? (
        <p className="text-sm text-warning-foreground">
          <T>
            Claude is offered this and rarely opens it. Its description probably matches the wrong
            prompts; narrow it to when it really helps.
          </T>
        </p>
      ) : null}
      {indexed ? (
        <>
          {offers === "" ? null : (
            <section className="flex flex-col gap-1 text-sm">
              <h3 className="text-xs font-medium text-muted-foreground">
                <T context="heading, how often a skill was offered to Claude">Offers</T>
              </h3>
              <p>{offers}</p>
              <p className="text-xs text-muted-foreground">{tareSkillOffersNote(m)}</p>
            </section>
          )}
          <section className="flex flex-col gap-1 text-sm">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T context="heading, the times a skill ran">Runs</T>
            </h3>
            <p>{tareSkillRunsLine(skill, indexed, m)}</p>
            {skill.invocations > 0 ? (
              <SkillRunList environmentId={environmentId} id={skill.id} />
            ) : null}
            <p className="text-xs text-muted-foreground">{tareSkillRunsNote(m)}</p>
          </section>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>tare has not indexed this machine yet, so use is unknown.</T>
        </p>
      )}
      <p className="text-xs break-all text-muted-foreground">{skill.path}</p>
      {draftName === null ? null : (
        <SkillDraftActions environmentId={environmentId} name={draftName} />
      )}
      <SkillChange environmentId={environmentId} skill={skill} />
    </div>
  );
}

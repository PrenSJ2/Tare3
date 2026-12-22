import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  filterTareSkills,
  tareSkillFilterFromKey,
} from "@t3tools/client-runtime/state/tare-library";
import { tareSkillDraftName } from "@t3tools/client-runtime/state/tare-learning";
import type { EnvironmentId, TareSkill } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { BlocksIcon } from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { plural, part, T, useGT, useMessages, Var } from "gt-react";
import { useContext, type ReactNode } from "react";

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
import { formatEnvironmentQueryError } from "~/state/query";
import { tareLibraryEnvironment } from "~/state/tareLibrary";

import { SkillDraftActions } from "./learningActions";
import { formatLibraryDay } from "./libraryFormat";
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
  const skills = list?.skills ?? [];
  const filter = tareSkillFilterFromKey(search.filter);
  const shown = filterTareSkills(skills, filter, search.q ?? "");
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
    list === null ? (
      result._tag === "Failure" ? (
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
      )
    ) : shown.length === 0 ? (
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
    );
  return (
    <LibraryShell
      view="skills"
      search={search}
      environmentId={environmentId}
      environments={environments}
      chips={chips}
      filter={filter}
      onSearchChange={onSearchChange}
      table={table}
      detail={
        selected === null ? null : (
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

function useSkillUse() {
  const gt = useGT();
  return (skill: TareSkill, indexed: boolean) => {
    if (!indexed) return "";
    if (skill.offered > 0) {
      return gt`offered ${{ offered: skill.offered }} · used ${{ used: skill.usedAfterOffer }}`;
    }
    return skill.invocations > 0
      ? gt`${plural(
          { count: skill.invocations },
          {
            one: part`used ${{ count: skill.invocations }} time`,
            other: part`used ${{ count: skill.invocations }} times`,
          },
        )}`
      : gt`not used`;
  };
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
    <span className="text-xs text-muted-foreground">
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
  const describeUse = useSkillUse();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>
            <T context="table column">Skill</T>
          </TableHead>
          <TableHead className="w-32">
            <T context="table column, live, plugin, shelved or draft">Kind</T>
          </TableHead>
          <TableHead className="w-44">
            <T context="table column, how often it was used">Use</T>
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
                className="text-left outline-none focus-visible:underline"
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
            <TableCell>
              <span className="text-muted-foreground">{describeUse(skill, indexed)}</span>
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
  const describeUse = useSkillUse();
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
        <section className="flex flex-col gap-1 text-sm">
          <h3 className="text-xs font-medium text-muted-foreground">
            <T context="how often it was used">Use</T>
          </h3>
          <p>{describeUse(skill, indexed)}</p>
          {skill.lastUsed ? (
            <p className="text-xs text-muted-foreground">
              <T>
                Last used <Var>{formatLibraryDay(skill.lastUsed.slice(0, 10))}</Var>
              </T>
            </p>
          ) : null}
        </section>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>tare has not indexed this machine yet, so use is unknown.</T>
        </p>
      )}
      <p className="text-xs break-all text-muted-foreground">{skill.path}</p>
      {draftName === null ? null : (
        <SkillDraftActions environmentId={environmentId} name={draftName} />
      )}
      {skill.state === "shelved" ? (
        <p className="text-xs text-muted-foreground">
          <T>
            Bring it back with <Var>{`tare activate ${skill.name}`}</Var> in a terminal.
          </T>
        </p>
      ) : skill.state === "live" && skill.origin !== "plugin" ? (
        <p className="text-xs text-muted-foreground">
          <T>
            <Var>{"tare vault"}</Var> in a terminal shows which skills Claude never uses and would
            be shelved; add <Var>{"--apply"}</Var> to shelve them. tare finds shelved skills when
            they are needed.
          </T>
        </p>
      ) : null}
    </div>
  );
}

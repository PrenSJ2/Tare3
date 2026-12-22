import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  filterTareLearningRows,
  formatTareLearningTime,
  tareLearningFilterFromKey,
  tareLearningGroupOf,
  tareLearningNeedsDeciding,
  tareLearningPassLine,
  tareLearningRowLine,
  tareLearningRows,
  tareLearningRowTitle,
  tareLearningStatusLine,
  tareLessonState,
  type TareLearningRow,
} from "@t3tools/client-runtime/state/tare-learning";
import type {
  EnvironmentId,
  TareLearningStatus,
  TareLesson,
  TareMemoryOutcome,
  TareSkillDraftSummary,
} from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { GraduationCapIcon } from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages, Var } from "gt-react";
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
import { tareLearningEnvironment } from "~/state/tareLearning";
import { useAtomCommand } from "~/state/use-atom-command";

import { SkillDraftActions, useLearningOutcome } from "./learningActions";
import {
  LibraryNoMatches,
  LibraryShell,
  useLibraryEnvironment,
  type LibraryChip,
} from "./LibraryShell";
import type { LibrarySearch } from "./librarySearch";

export function LearningPage() {
  const search = useSearch({ from: "/_chat/library/learning" });
  const navigate = useNavigate({ from: "/library/learning" });
  const { environmentId, environments } = useLibraryEnvironment(search);
  const onSearchChange = (patch: Partial<LibrarySearch>) =>
    void navigate({ search: { ...search, ...patch }, replace: true });
  if (environmentId === null) {
    return (
      <LibraryShell
        view="learning"
        search={search}
        environmentId={null}
        environments={environments}
        chips={[]}
        filter="all"
        onSearchChange={onSearchChange}
        table={<LearningEmpty />}
        detail={null}
      />
    );
  }
  return (
    <LearningLibrary
      environmentId={environmentId}
      environments={environments}
      search={search}
      onSearchChange={onSearchChange}
    />
  );
}

function LearningEmpty({ children }: { readonly children?: ReactNode }) {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <GraduationCapIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>Nothing learned yet</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            tare reads your Claude Code conversations once they go quiet. Rules it would add to
            CLAUDE.md and skills it drafts wait here for you to decide.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

function LearningLibrary({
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
  const statusResult = useAtomValue(tareLearningEnvironment.status({ environmentId, input: {} }));
  const lessonsResult = useAtomValue(tareLearningEnvironment.lessons(environmentId));
  const draftsResult = useAtomValue(tareLearningEnvironment.drafts(environmentId));
  const outcomesResult = useAtomValue(
    tareLearningEnvironment.outcomes({ environmentId, input: {} }),
  );
  const status = AsyncResult.getOrElse(statusResult, () => null);
  const lessons = AsyncResult.getOrElse(lessonsResult, () => null);
  const drafts = AsyncResult.getOrElse(draftsResult, () => null);
  const outcomes = AsyncResult.getOrElse(outcomesResult, () => null);
  const failed = [lessonsResult, draftsResult, outcomesResult].find(
    (result) => result._tag === "Failure",
  );
  const loaded = lessons !== null && drafts !== null && outcomes !== null;
  const rows = loaded
    ? tareLearningRows({
        lessons: lessons.lessons,
        drafts: drafts.drafts,
        outcomes: outcomes.outcomes,
      })
    : [];
  const filter = tareLearningFilterFromKey(search.filter);
  const shown = filterTareLearningRows(rows, filter, search.q ?? "");
  const selected = shown.find((row) => row.key === search.item) ?? shown[0] ?? null;
  const toDecide = rows.filter(tareLearningNeedsDeciding).length;
  const chips: LibraryChip[] = [
    { key: "all", label: <T context="filter chip, everything tare learned">All</T> },
    {
      key: "to-decide",
      label: (
        <T>
          To decide <Var>{toDecide}</Var>
        </T>
      ),
    },
    { key: "lessons", label: <T context="filter chip, rules for CLAUDE.md">Lessons</T> },
    { key: "drafts", label: <T context="filter chip, skills tare drafted">Skill drafts</T> },
    {
      key: "outcomes",
      label: <T context="filter chip, how injected memory fared in sessions">Outcomes</T>,
    },
  ];
  const reread = () => tareLearningEnvironment.reread(environmentId, registry);
  const list = !loaded ? (
    failed !== undefined && failed._tag === "Failure" ? (
      <LearningEmpty>
        <p className="text-sm text-destructive">
          {formatEnvironmentQueryError(failed.cause, resolve)}
        </p>
        <Button variant="outline" size="sm" onClick={reread}>
          <T>Retry</T>
        </Button>
      </LearningEmpty>
    ) : (
      <p className="p-4 text-sm text-muted-foreground">
        <T>Reading what tare learned…</T>
      </p>
    )
  ) : shown.length === 0 ? (
    rows.length > 0 ? (
      <LibraryNoMatches
        onShowAll={() => onSearchChange({ filter: undefined, q: undefined, item: undefined })}
      />
    ) : (
      <LearningEmpty />
    )
  ) : (
    <LearningTable
      rows={shown}
      selectedKey={selected?.key ?? null}
      onSelect={(key) => onSearchChange({ item: key })}
    />
  );
  return (
    <LibraryShell
      view="learning"
      search={search}
      environmentId={environmentId}
      environments={environments}
      chips={chips}
      filter={filter}
      onSearchChange={onSearchChange}
      table={
        <div className="flex flex-col gap-4">
          {status === null ? null : (
            <LearningStatus environmentId={environmentId} status={status} onReread={reread} />
          )}
          {list}
        </div>
      }
      detail={
        selected === null ? null : selected.kind === "lesson" ? (
          <LessonDetail key={selected.key} environmentId={environmentId} lesson={selected.lesson} />
        ) : selected.kind === "draft" ? (
          <DraftDetail key={selected.key} environmentId={environmentId} draft={selected.draft} />
        ) : (
          <OutcomeDetail
            key={selected.key}
            outcome={selected.outcome}
            {...(search.env ? { env: search.env } : {})}
          />
        )
      }
    />
  );
}

function LearningStatus({
  environmentId,
  status,
  onReread,
}: {
  readonly environmentId: EnvironmentId;
  readonly status: TareLearningStatus;
  readonly onReread: () => void;
}) {
  const resolve = useMessages();
  const runNow = useAtomCommand(tareLearningEnvironment.runNow);
  const settled = useLearningOutcome();
  const canRun = useAtomValue(tareLearningEnvironment.runNow.permissionAtom(environmentId));
  const errors = status.lastPass?.errors ?? [];
  const passLine = tareLearningPassLine(status, resolve);
  return (
    <section className="flex flex-col gap-2 rounded-xl bg-muted/40 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-sm leading-relaxed">{tareLearningStatusLine(status, resolve)}</p>
          {passLine === "" ? null : <p className="text-xs text-muted-foreground">{passLine}</p>}
        </div>
        {status.running ? (
          <Button variant="outline" size="sm" onClick={onReread}>
            <T context="verb, read the learner's state again">Check again</T>
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={!canRun || status.standingDown !== null}
            onClick={async () => {
              settled(await runNow({ environmentId, input: {} }));
            }}
          >
            <T context="verb, start a learn pass">Learn now</T>
          </Button>
        )}
      </div>
      {errors.length === 0 || status.running ? null : (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            <T>What went wrong in the last pass</T>
          </summary>
          <ul className="mt-1 flex flex-col gap-1 font-mono break-words">
            {errors.map((error) => (
              <li key={error}>{error.split("\n")[0]}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function useRowKind() {
  const gt = useGT();
  return (row: TareLearningRow) =>
    row.kind === "lesson"
      ? gt({ context: "a rule tare would add to CLAUDE.md" })`lesson`
      : row.kind === "draft"
        ? gt({ context: "a skill tare drafted" })`skill draft`
        : gt({ context: "how an injected memory entry fared" })`outcome`;
}

function RowState({ row }: { readonly row: TareLearningRow }) {
  if (tareLearningNeedsDeciding(row)) {
    return (
      <Badge variant="info">
        <T>waiting for you</T>
      </Badge>
    );
  }
  if (row.kind === "outcome" && row.outcome.disputed > 0) {
    return (
      <Badge variant="warning">
        <T context="memory outcome, the developer corrected a session that was given it">
          corrected
        </T>
      </Badge>
    );
  }
  return null;
}

function LearningTable({
  rows,
  selectedKey,
  onSelect,
}: {
  readonly rows: ReadonlyArray<TareLearningRow>;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string) => void;
}) {
  const resolve = useMessages();
  const kindLabel = useRowKind();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>
            <T context="table column, what tare learned">Learned</T>
          </TableHead>
          <TableHead className="w-28">
            <T context="table column, lesson, skill draft or outcome">Kind</T>
          </TableHead>
          <TableHead className="w-36">
            <T context="table column">State</T>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow
            key={row.key}
            data-state={row.key === selectedKey ? "selected" : undefined}
            className="cursor-pointer"
            onClick={() => onSelect(row.key)}
          >
            <TableCell>
              <button
                type="button"
                className="line-clamp-2 text-left outline-none focus-visible:underline"
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(row.key);
                }}
              >
                {tareLearningRowTitle(row)}
              </button>
              <p className="line-clamp-1 text-xs text-muted-foreground">
                {tareLearningRowLine(row, resolve)}
              </p>
            </TableCell>
            <TableCell>
              <span className="text-muted-foreground">{kindLabel(row)}</span>
            </TableCell>
            <TableCell>
              {tareLearningGroupOf(row) === "settled" && row.kind === "lesson" ? (
                <span className="text-xs text-muted-foreground">
                  {tareLessonState(row.lesson, resolve)}
                </span>
              ) : (
                <RowState row={row} />
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function DetailHeading({ kind, title }: { readonly kind: ReactNode; readonly title: string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs text-muted-foreground">{kind}</p>
      <h2 className="text-base leading-snug font-medium break-words">{title}</h2>
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1 text-sm">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function LessonDetail({
  environmentId,
  lesson,
}: {
  readonly environmentId: EnvironmentId;
  readonly lesson: TareLesson;
}) {
  const resolve = useMessages();
  const settle = useAtomCommand(tareLearningEnvironment.settleLesson);
  const settled = useLearningOutcome();
  const canDecide = useAtomValue(
    tareLearningEnvironment.settleLesson.permissionAtom(environmentId),
  );
  const decide = async (accept: boolean) => {
    settled(await settle({ environmentId, input: { number: lesson.number, accept } }));
  };
  return (
    <div className="flex flex-col gap-4">
      <DetailHeading
        kind={<T context="a rule tare would add to CLAUDE.md">Lesson</T>}
        title={lesson.rule}
      />
      {lesson.why ? (
        <DetailSection title={<T context="the reason behind a rule">Why</T>}>
          <p>{lesson.why}</p>
        </DetailSection>
      ) : null}
      <DetailSection title={<T context="where a lesson came from">Said in</T>}>
        <p>{[lesson.project, lesson.session].filter(Boolean).join(" · ")}</p>
      </DetailSection>
      {lesson.status === "proposed" ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!canDecide} onClick={() => decide(true)}>
              <T context="verb, add a learned rule to CLAUDE.md">Add rule</T>
            </Button>
            <Button variant="outline" size="sm" disabled={!canDecide} onClick={() => decide(false)}>
              <T context="verb, decline a lesson">Reject</T>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>
              Adding it writes the rule into your global CLAUDE.md, so every Claude Code session on
              this machine reads it. Rejecting keeps tare from proposing it again.
            </T>
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{tareLessonState(lesson, resolve)}</p>
      )}
    </div>
  );
}

function DraftDetail({
  environmentId,
  draft,
}: {
  readonly environmentId: EnvironmentId;
  readonly draft: TareSkillDraftSummary;
}) {
  const resolve = useMessages();
  const result = useAtomValue(
    tareLearningEnvironment.draft({ environmentId, input: { name: draft.name } }),
  );
  const whole = AsyncResult.getOrElse(result, () => null);
  return (
    <div className="flex flex-col gap-4">
      <DetailHeading kind={<T context="a skill tare drafted">Skill draft</T>} title={draft.name} />
      <blockquote className="border-l-2 border-border py-0.5 pl-3 text-sm leading-relaxed">
        {draft.description || <T>No description.</T>}
      </blockquote>
      <SkillDraftActions environmentId={environmentId} name={draft.name} />
      {whole === null ? (
        result._tag === "Failure" ? (
          <p className="text-sm text-destructive">
            {formatEnvironmentQueryError(result.cause, resolve)}
          </p>
        ) : null
      ) : (
        <pre className="overflow-x-auto rounded-lg bg-background p-3 text-xs leading-relaxed whitespace-pre-wrap">
          {whole.content}
        </pre>
      )}
    </div>
  );
}

function OutcomeDetail({
  outcome,
  env,
}: {
  readonly outcome: TareMemoryOutcome;
  readonly env?: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <DetailHeading
        kind={<T context="how an injected memory entry fared">Memory outcome</T>}
        title={outcome.name}
      />
      <DetailSection title={<T>Conversations it was given to</T>}>
        <p>{outcome.used}</p>
      </DetailSection>
      <DetailSection title={<T>Held up in</T>}>
        <p>{outcome.held}</p>
      </DetailSection>
      <DetailSection title={<T>You corrected the session in</T>}>
        <p>{outcome.disputed}</p>
      </DetailSection>
      {outcome.lastUsed ? (
        <DetailSection title={<T>Last given</T>}>
          <p>{formatTareLearningTime(outcome.lastUsed)}</p>
        </DetailSection>
      ) : null}
      {outcome.lastDisputed ? (
        <DetailSection title={<T>Last corrected</T>}>
          <p>{formatTareLearningTime(outcome.lastDisputed)}</p>
        </DetailSection>
      ) : null}
      <Link
        to="/library/memory"
        search={{ ...(env ? { env } : {}), item: `entry:${outcome.name}` }}
        className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        <T>Open it in Memory</T>
      </Link>
    </div>
  );
}

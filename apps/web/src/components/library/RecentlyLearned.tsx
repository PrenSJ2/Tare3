import { useAtomValue } from "@effect/atom-react";
import {
  TARE_RECENT_COLLAPSED,
  tareRecentAllProjects,
  tareRecentFeed,
  tareRecentKindLabel,
  tareRecentMoreLine,
  tareRecentNoneForProject,
  tareRecentRowLine,
  tareRecentTitle,
  tareRecentToggleLabel,
  type TareRecentRow,
} from "@t3tools/client-runtime/state/tare-recent";
import type { EnvironmentId, TareLesson, TareSkillDraftSummary } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { tareLibraryEnvironment } from "~/state/tareLibrary";

const ALL_PROJECTS = "";

const PAGES = {
  memory: "/library/memory",
  you: "/library/you",
  learning: "/library/learning",
} as const;

/**
 * The newest things tare learned or proposed, over the Learning page's own list. It reads the
 * memory list Needs you already keeps loaded, and the page shows without waiting for it.
 */
export function RecentlyLearned({
  environmentId,
  env,
  lessons,
  drafts,
}: {
  readonly environmentId: EnvironmentId;
  /** The machine named in the URL, carried to the page a row opens. */
  readonly env: string | undefined;
  readonly lessons: ReadonlyArray<TareLesson>;
  readonly drafts: ReadonlyArray<TareSkillDraftSummary>;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [project, setProject] = useState(ALL_PROJECTS);
  const [expanded, setExpanded] = useState(false);
  const memory = AsyncResult.getOrElse(
    useAtomValue(tareLibraryEnvironment.memory({ environmentId, input: {} })),
    () => null,
  );
  if (memory === null) return null;
  const feed = tareRecentFeed({
    memory,
    lessons,
    drafts,
    project: project === ALL_PROJECTS ? null : project,
  });
  if (feed.rows.length === 0 && project === ALL_PROJECTS) return null;
  const rows = expanded ? feed.rows : feed.rows.slice(0, TARE_RECENT_COLLAPSED);
  const toggleLabel = tareRecentToggleLabel(feed, expanded, resolve);
  const allProjects = tareRecentAllProjects(resolve);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{tareRecentTitle(resolve)}</h2>
        {feed.projects.length === 0 ? null : (
          <Select
            value={project}
            onValueChange={(next) => {
              if (typeof next === "string") setProject(next);
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Project`}>
              <SelectValue>{project === ALL_PROJECTS ? allProjects : project}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={ALL_PROJECTS}>{allProjects}</SelectItem>
              {feed.projects.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tareRecentNoneForProject(resolve)}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <RecentRow key={row.key} row={row} env={env} />
          ))}
        </ul>
      )}
      {toggleLabel === "" ? null : (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <Button variant="outline" size="compact" onClick={() => setExpanded(!expanded)}>
            {toggleLabel}
          </Button>
          {expanded ? tareRecentMoreLine(feed, resolve) : null}
        </div>
      )}
    </section>
  );
}

function RecentRow({
  row,
  env,
}: {
  readonly row: TareRecentRow;
  readonly env: string | undefined;
}) {
  const resolve = useMessages();
  // The You page lists a retired trait only under its Archived filter.
  const retired =
    row.target.page === "you" && (row.state === "archived" || row.state === "replaced");
  return (
    <li className="border-b border-border/60 last:border-b-0">
      <Link
        to={PAGES[row.target.page]}
        search={{
          ...(env ? { env } : {}),
          ...(retired ? { filter: "archived" } : {}),
          item: row.target.item,
        }}
        className="flex items-baseline gap-3 rounded-md px-1 py-1.5 text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
      >
        <span className="w-20 shrink-0 text-xs text-muted-foreground">
          {tareRecentKindLabel(row.kind, resolve)}
        </span>
        <span className="min-w-0 flex-1 truncate">{row.text}</span>
        <span className="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground">
          {tareRecentRowLine(row, resolve)}
        </span>
      </Link>
    </li>
  );
}

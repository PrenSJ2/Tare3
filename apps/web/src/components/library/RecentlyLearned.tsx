import { useAtomValue } from "@effect/atom-react";
import {
  TARE_RECENT_COLLAPSED,
  tareRecentAllProjects,
  tareRecentFeed,
  tareRecentKindLabel,
  tareRecentMoreLine,
  tareRecentRowLine,
  tareRecentTitle,
  tareRecentToggleLabel,
  tareRecentUndatedFrom,
  tareRecentUndatedLabel,
  tareRecentWaitingLabel,
  type TareRecentRow,
} from "@t3tools/client-runtime/state/tare-recent";
import { tareProjectLabel } from "@t3tools/client-runtime/state/tare-library";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareLesson, TareSkillDraftSummary } from "@t3tools/contracts/tare/learning";
import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { Fragment, useState } from "react";

import { Badge } from "~/components/ui/badge";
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
  if (feed.rows.length === 0) return null;
  const shownProject = feed.project ?? ALL_PROJECTS;
  const rows = expanded ? feed.rows : feed.rows.slice(0, TARE_RECENT_COLLAPSED);
  const toggleLabel = tareRecentToggleLabel(feed, expanded, resolve);
  const allProjects = tareRecentAllProjects(resolve);
  const undatedFrom = tareRecentUndatedFrom(feed.rows);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{tareRecentTitle(resolve)}</h2>
        {feed.projects.length === 0 ? null : (
          <div className="w-48">
            <Select
              value={shownProject}
              onValueChange={(next) => {
                if (typeof next === "string") setProject(next);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Project`}>
                <SelectValue>
                  {feed.project === null
                    ? allProjects
                    : tareProjectLabel(feed.project, memory.projectTitles).label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_PROJECTS}>{allProjects}</SelectItem>
                {feed.projects.map((name) => (
                  <SelectItem key={name} value={name}>
                    {tareProjectLabel(name, memory.projectTitles).label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
      </div>
      <ul className="flex flex-col">
        {rows.map((row, index) => (
          <Fragment key={row.key}>
            {index === undatedFrom ? (
              <li className="px-1 pt-3 pb-1 text-xs text-muted-foreground">
                {tareRecentUndatedLabel(resolve)}
              </li>
            ) : null}
            <RecentRow row={row} env={env} titles={memory.projectTitles} />
          </Fragment>
        ))}
      </ul>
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
  titles,
}: {
  readonly row: TareRecentRow;
  readonly env: string | undefined;
  readonly titles: TareProjectTitles | undefined;
}) {
  const resolve = useMessages();
  // The You page lists a retired trait only under its Archived filter.
  const retired =
    row.target.page === "you" && (row.state === "archived" || row.state === "replaced");
  const waiting = tareRecentWaitingLabel(row, resolve);
  return (
    <li className="border-b border-border/60 last:border-b-0">
      <Link
        to={PAGES[row.target.page]}
        search={{
          ...(env ? { env } : {}),
          ...(retired ? { filter: "archived" } : {}),
          item: row.target.item,
        }}
        className="flex items-start gap-3 rounded-md px-1 py-2 text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
      >
        <span className="flex w-20 shrink-0">
          <Badge variant="outline">{tareRecentKindLabel(row.kind, resolve)}</Badge>
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 leading-snug">{row.text}</span>
        <span className="flex max-w-[40%] shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {waiting === "" ? null : <Badge variant="info">{waiting}</Badge>}
          <span className="truncate">
            {tareRecentRowLine(row, resolve, undefined, undefined, titles)}
          </span>
        </span>
      </Link>
    </li>
  );
}

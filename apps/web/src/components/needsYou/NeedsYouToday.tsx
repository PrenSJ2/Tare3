import {
  DONE_TODAY_HEADING,
  doneTodayMoreLabel,
  doneTodayOutcomeLabel,
  needsYouPillLabels,
  WORKING_NOW_HEADING,
  type DoneTodayRow,
  type NeedsYouList,
  type NeedsYouToday,
  type WorkingNowRow,
} from "@t3tools/client-runtime/state/needs-you-today";
import { Link } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { buildThreadRouteParams } from "../../threadRoutes";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";

/** The page puts the `waiting` id on the top of the lists that wait on the developer. */
export const NEEDS_YOU_LIST_IDS = {
  waiting: "needs-you-waiting",
  working: "needs-you-working",
  done: "needs-you-done",
} as const satisfies Record<NeedsYouList, string>;

const LISTS = ["waiting", "working", "done"] as const;

/** One glance: what waits on the developer, what is at work, what got done since midnight. */
export function NeedsYouPills(props: { readonly waiting: number; readonly today: NeedsYouToday }) {
  const messages = useMessages();
  const counts = {
    waiting: props.waiting,
    working: props.today.working.length,
    done: props.today.doneCount,
  };
  const labels = needsYouPillLabels(counts, messages);
  return (
    <div className="flex flex-wrap gap-2">
      {LISTS.map((list) => (
        <Button
          key={list}
          size="xs-pill"
          variant="outline"
          disabled={counts[list] === 0}
          onClick={() =>
            document.getElementById(NEEDS_YOU_LIST_IDS[list])?.scrollIntoView({ block: "start" })
          }
        >
          {labels[list]}
        </Button>
      ))}
    </div>
  );
}

function Row(props: { readonly row: WorkingNowRow | DoneTodayRow; readonly children: ReactNode }) {
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(props.row.thread)}
        className="flex min-w-0 items-baseline gap-2 py-2 text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
      >
        {props.row.projectTitle === null ? null : (
          <span className="max-w-40 shrink-0 truncate text-xs font-medium text-muted-foreground">
            {props.row.projectTitle}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{props.row.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{props.children}</span>
      </Link>
    </li>
  );
}

// The relative clock steps once a minute at most, so a running row repaints no more often.
function RunningFor(props: { readonly since: string }) {
  const relative = useRelativeTimeState(props.since);
  return relative.status === "relative" ? relative.value : null;
}

export function NeedsYouTodaySections(props: { readonly today: NeedsYouToday }) {
  const messages = useMessages();
  const { working, done, doneCount } = props.today;
  const more = doneCount - done.length;
  return (
    <>
      {working.length > 0 ? (
        <section aria-labelledby={NEEDS_YOU_LIST_IDS.working} className="flex flex-col">
          <h2
            id={NEEDS_YOU_LIST_IDS.working}
            className="scroll-mt-4 text-xs font-medium text-muted-foreground"
          >
            {messages(WORKING_NOW_HEADING)}
          </h2>
          <ul>
            {working.map((row) => (
              <Row key={row.key} row={row}>
                {row.since === null ? null : <RunningFor since={row.since} />}
              </Row>
            ))}
          </ul>
        </section>
      ) : null}
      {done.length > 0 ? (
        <section aria-labelledby={NEEDS_YOU_LIST_IDS.done} className="flex flex-col">
          <h2
            id={NEEDS_YOU_LIST_IDS.done}
            className="scroll-mt-4 text-xs font-medium text-muted-foreground"
          >
            {messages(DONE_TODAY_HEADING)}
          </h2>
          <ul>
            {done.map((row) => (
              <Row key={row.key} row={row}>
                {doneTodayOutcomeLabel(row.outcome, messages)} · <RelativeTime timestamp={row.at} />
              </Row>
            ))}
          </ul>
          {more > 0 ? (
            <p className="py-2 text-xs text-muted-foreground">
              {doneTodayMoreLabel(more, messages)}
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

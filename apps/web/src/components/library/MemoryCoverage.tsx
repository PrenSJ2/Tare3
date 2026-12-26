import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  filterTareCoverageRows,
  sortTareCoverageRows,
  splitTareCoverageRows,
  TARE_COVERAGE_COLUMNS,
  tareCoverageCount,
  tareCoverageEmptyLine,
  tareCoverageNeverReadShare,
  tareCoverageNeverReadView,
  tareCoverageNotReported,
  tareCoverageRowHint,
  tareCoverageRowKey,
  tareCoverageRowLabel,
  tareCoverageRowView,
} from "@t3tools/client-runtime/state/tare-coverage";
import { tareMemoryViewKey } from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronRightIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useContext, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareMemoryEnvironment } from "~/state/tareMemory";

import { LibraryNoMatches } from "./LibraryShell";

/** Half or more of what a project holds never reached a conversation: the number is set strong. */
const MOSTLY_UNREAD = 0.5;

/** Per project, what tare holds and how much of it conversations read. */
export function MemoryCoverage({
  environmentId,
  query,
  onOpen,
  onShowAll,
}: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  /** Open the Memory list on a filter key. */
  readonly onOpen: (filter: string) => void;
  readonly onShowAll: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const [emptyShown, setEmptyShown] = useState(false);
  const atom = tareMemoryEnvironment.coverage({ environmentId, input: {} });
  const result = useAtomValue(atom);
  const coverage = AsyncResult.getOrElse(result, () => null);
  if (coverage === null) {
    return result._tag === "Failure" ? (
      <div className="flex flex-col items-start gap-2 p-4">
        <p className="text-sm text-destructive">
          {formatEnvironmentQueryError(result.cause, resolve)}
        </p>
        <Button variant="outline" size="sm" onClick={() => registry.refresh(atom)}>
          <T>Retry</T>
        </Button>
      </div>
    ) : (
      <p className="p-4 text-sm text-muted-foreground">
        <T>Reading tare's memory…</T>
      </p>
    );
  }
  const titles = coverage.projectTitles;
  if (coverage.rows.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        <T>Nothing is held for any project yet.</T>
      </p>
    );
  }
  const { held, empty } = splitTareCoverageRows(
    filterTareCoverageRows(sortTareCoverageRows(coverage.rows), query, resolve, titles),
  );
  if (held.length + empty.length === 0) return <LibraryNoMatches onShowAll={onShowAll} />;
  const notReported = tareCoverageNotReported(resolve);
  const folded = tareCoverageEmptyLine(empty, resolve, titles);
  return (
    <div className="flex flex-col gap-3">
      {held.length === 0 ? null : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <T context="table column, the project memory entries are kept for">Project</T>
              </TableHead>
              {TARE_COVERAGE_COLUMNS.map((column) => (
                <TableHead key={column.key} className="w-32">
                  {resolve(column.label)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {held.map((row) => {
              const label = tareCoverageRowLabel(row, resolve, titles);
              const hint = tareCoverageRowHint(row, resolve);
              const view = tareCoverageRowView(row);
              const neverRead = tareCoverageNeverReadView(row);
              const share = tareCoverageNeverReadShare(row);
              const open = view === null ? undefined : () => onOpen(tareMemoryViewKey(view));
              return (
                <TableRow
                  key={tareCoverageRowKey(row)}
                  className={open ? "cursor-pointer" : undefined}
                  onClick={open}
                >
                  <TableCell className="whitespace-normal">
                    {open ? (
                      <button
                        type="button"
                        className="text-left leading-snug outline-none focus-visible:underline"
                        onClick={(event) => {
                          event.stopPropagation();
                          open();
                        }}
                      >
                        {label}
                      </button>
                    ) : (
                      label
                    )}
                    {hint === null ? null : (
                      <Tooltip>
                        <TooltipTrigger render={<span className="ml-2 text-muted-foreground" />}>
                          {hint}
                        </TooltipTrigger>
                        <TooltipPopup>{row.name}</TooltipPopup>
                      </Tooltip>
                    )}
                    {row.names.length > 1 ? (
                      <span className="block text-muted-foreground">
                        {row.names.slice(1).join(", ")}
                      </span>
                    ) : null}
                  </TableCell>
                  {TARE_COVERAGE_COLUMNS.map((column) => {
                    const value = row[column.key];
                    return (
                      <TableCell key={column.key}>
                        {value === null ? (
                          <Tooltip>
                            <TooltipTrigger render={<span className="text-muted-foreground/60" />}>
                              <span aria-hidden>{tareCoverageCount(value)}</span>
                              <span className="sr-only">{notReported}</span>
                            </TooltipTrigger>
                            <TooltipPopup>{notReported}</TooltipPopup>
                          </Tooltip>
                        ) : column.key === "neverRead" && neverRead !== null ? (
                          <span className="flex items-center gap-2 tabular-nums">
                            <button
                              type="button"
                              className={cn(
                                "min-w-[2ch] text-left underline-offset-2 outline-none hover:underline focus-visible:underline",
                                share !== null && share >= MOSTLY_UNREAD && "font-semibold",
                              )}
                              aria-label={gt`Show what was never read in ${{ label }}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpen(tareMemoryViewKey(neverRead));
                              }}
                            >
                              {value}
                            </button>
                            {share === null ? null : (
                              <span
                                aria-hidden
                                className="h-1 w-12 overflow-hidden rounded-full bg-muted"
                              >
                                <span
                                  className="block h-full rounded-full bg-foreground/55"
                                  style={{ width: `${Math.round(share * 100)}%` }}
                                />
                              </span>
                            )}
                          </span>
                        ) : (
                          <span
                            className={cn(
                              "tabular-nums",
                              value === 0 && "text-muted-foreground/60",
                            )}
                          >
                            {tareCoverageCount(value)}
                          </span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {empty.length === 0 ? null : (
        <div className="px-2 text-xs text-muted-foreground">
          <button
            type="button"
            className="flex items-center gap-1 outline-none hover:text-foreground focus-visible:underline"
            aria-expanded={emptyShown}
            onClick={() => setEmptyShown((shown) => !shown)}
          >
            <ChevronRightIcon className={cn("size-3.5", emptyShown && "rotate-90")} />
            {folded.label}
          </button>
          {emptyShown ? <p className="mt-2 pl-4.5 leading-relaxed">{folded.names}</p> : null}
        </div>
      )}
    </div>
  );
}

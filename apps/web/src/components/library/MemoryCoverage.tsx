import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  filterTareCoverageRows,
  sortTareCoverageRows,
  TARE_COVERAGE_COLUMNS,
  tareCoverageCount,
  tareCoverageNeverReadView,
  tareCoverageRowKey,
  tareCoverageRowLabel,
  tareCoverageRowView,
} from "@t3tools/client-runtime/state/tare-coverage";
import { tareMemoryViewKey } from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { useContext } from "react";

import { Button } from "~/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareMemoryEnvironment } from "~/state/tareMemory";

import { LibraryNoMatches } from "./LibraryShell";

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
  if (coverage.rows.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        <T>Nothing is held for any project yet.</T>
      </p>
    );
  }
  const rows = filterTareCoverageRows(sortTareCoverageRows(coverage.rows), query, resolve);
  if (rows.length === 0) return <LibraryNoMatches onShowAll={onShowAll} />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>
            <T context="table column, the project memory entries are kept for">Project</T>
          </TableHead>
          {TARE_COVERAGE_COLUMNS.map((column) => (
            <TableHead key={column.key} className="w-36">
              {resolve(column.label)}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const label = tareCoverageRowLabel(row, resolve);
          const view = tareCoverageRowView(row);
          const neverRead = tareCoverageNeverReadView(row);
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
                {row.names.length > 1 ? (
                  <span className="block text-xs text-muted-foreground">
                    {row.names.slice(1).join(", ")}
                  </span>
                ) : null}
              </TableCell>
              {TARE_COVERAGE_COLUMNS.map((column) => {
                const value = row[column.key];
                return (
                  <TableCell key={column.key}>
                    {column.key === "neverRead" && neverRead !== null ? (
                      <Button
                        size="xs"
                        variant="link"
                        aria-label={gt`Show what was never read in ${{ label }}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpen(tareMemoryViewKey(neverRead));
                        }}
                      >
                        {value}
                      </Button>
                    ) : (
                      <span className={value === null ? "text-muted-foreground" : undefined}>
                        {tareCoverageCount(value, resolve)}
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
  );
}

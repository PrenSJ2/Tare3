import {
  filterTareCoverageRows,
  sortTareCoverageRows,
  splitTareCoverageRows,
  TARE_COVERAGE_COLUMNS,
  tareCoverageCount,
  tareCoverageEmptyLine,
  tareCoverageMostlyUnread,
  tareCoverageNeverReadShare,
  tareCoverageNeverReadView,
  tareCoverageRowKey,
  tareCoverageRowLabel,
  tareCoverageRowLine,
  tareCoverageRowView,
} from "@t3tools/client-runtime/state/tare-coverage";
import type { TareMemoryView } from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { EmptyState } from "../../components/ui/EmptyState";
import { useEnvironmentQuery } from "../../state/query";
import { tareMemoryEnvironment } from "../../state/tareMemory";

const NEVER_READ = TARE_COVERAGE_COLUMNS[3];
const OTHER_COLUMNS = TARE_COVERAGE_COLUMNS.map((column) => column.key).filter(
  (key) => key !== NEVER_READ.key,
);
const ALL_COLUMNS = TARE_COVERAGE_COLUMNS.map((column) => column.key);

/** Per project, what tare holds and how much of it conversations read. */
export function LibraryCoverage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  /** Show the memory list on what a row stands for. */
  readonly onOpen: (view: TareMemoryView) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [emptyShown, setEmptyShown] = useState(false);
  const coverage = useEnvironmentQuery(
    tareMemoryEnvironment.coverage({ environmentId: props.environmentId, input: {} }),
  );
  const back = (
    <View className="px-5 pt-5">
      <Button fullWidth tone="text" label={gt`Back to memory`} onPress={props.onClose} />
    </View>
  );
  if (coverage.data === null) {
    return (
      <View>
        <EmptyState
          variant="plain"
          title={
            coverage.error === null ? gt`Reading tare's memory…` : gt`Could not read tare's memory`
          }
          detail={coverage.error ?? gt`One moment.`}
          {...(coverage.error === null
            ? {}
            : { actionLabel: gt`Retry`, onAction: coverage.refresh })}
        />
        {back}
      </View>
    );
  }
  const titles = coverage.data.projectTitles;
  const { held, empty } = splitTareCoverageRows(
    filterTareCoverageRows(sortTareCoverageRows(coverage.data.rows), props.query, m, titles),
  );
  const folded = tareCoverageEmptyLine(empty, m, titles);
  return (
    <View>
      {held.length + empty.length > 0 ? null : coverage.data.rows.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`Nothing in memory yet`}
          detail={gt`Nothing is held for any project yet.`}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={gt`No matches`}
          detail={gt`No project is called that.`}
        />
      )}
      {held.map((row) => {
        const label = tareCoverageRowLabel(row, m, titles);
        const view = tareCoverageRowView(row);
        const neverRead = tareCoverageNeverReadView(row);
        const share = tareCoverageNeverReadShare(row);
        const columns = neverRead === null ? ALL_COLUMNS : OTHER_COLUMNS;
        const line = tareCoverageRowLine(row, columns, m);
        return (
          <View key={tareCoverageRowKey(row)} className="border-b border-border-subtle">
            <Pressable
              accessibilityRole={view === null ? "text" : "button"}
              accessibilityLabel={`${label}, ${tareCoverageRowLine(row, columns, m, true)}`}
              disabled={view === null}
              className="gap-1 px-5 py-3 active:bg-subtle"
              onPress={() => {
                if (view !== null) props.onOpen(view);
              }}
            >
              <Text className="text-base text-foreground" numberOfLines={2}>
                {label}
              </Text>
              {row.names.length > 1 ? (
                <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                  {row.names.slice(1).join(", ")}
                </Text>
              ) : null}
              <Text className="text-xs text-foreground-muted" numberOfLines={3}>
                {line}
              </Text>
            </Pressable>
            {neverRead === null ? null : (
              <View className="flex-row items-center px-1 pb-2">
                <Button
                  tone="text"
                  size="compact"
                  label={`${m(NEVER_READ.label)} ${tareCoverageCount(row.neverRead)}`}
                  accessibilityLabel={gt`Show what was never read in ${{ label }}`}
                  onPress={() => props.onOpen(neverRead)}
                />
                {share === null ? null : (
                  <View
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    className="h-1 w-12 overflow-hidden rounded-full bg-subtle-strong"
                  >
                    <View
                      className={cn(
                        "h-full rounded-full",
                        tareCoverageMostlyUnread(row) ? "bg-foreground" : "bg-foreground-muted",
                      )}
                      style={{ width: `${Math.round(share * 100)}%` }}
                    />
                  </View>
                )}
              </View>
            )}
          </View>
        );
      })}
      {empty.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: emptyShown }}
          className="gap-1 px-5 py-3 active:bg-subtle"
          onPress={() => setEmptyShown((shown) => !shown)}
        >
          <Text className="text-sm text-foreground-muted">{folded.label}</Text>
          {emptyShown ? (
            <Text className="text-xs text-foreground-muted">{folded.names}</Text>
          ) : null}
        </Pressable>
      )}
      {back}
    </View>
  );
}

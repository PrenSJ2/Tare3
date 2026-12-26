import {
  filterTareCoverageRows,
  sortTareCoverageRows,
  TARE_COVERAGE_COLUMNS,
  tareCoverageCount,
  tareCoverageNeverReadView,
  tareCoverageRowKey,
  tareCoverageRowLabel,
  tareCoverageRowLine,
  tareCoverageRowView,
} from "@t3tools/client-runtime/state/tare-coverage";
import type { TareMemoryView } from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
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
  const rows = filterTareCoverageRows(sortTareCoverageRows(coverage.data.rows), props.query, m);
  return (
    <View>
      {rows.length > 0 ? null : coverage.data.rows.length === 0 ? (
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
      {rows.map((row) => {
        const label = tareCoverageRowLabel(row, m);
        const view = tareCoverageRowView(row);
        const neverRead = tareCoverageNeverReadView(row);
        const line = tareCoverageRowLine(row, neverRead === null ? ALL_COLUMNS : OTHER_COLUMNS, m);
        return (
          <View key={tareCoverageRowKey(row)} className="border-b border-border-subtle">
            <Pressable
              accessibilityRole={view === null ? "text" : "button"}
              accessibilityLabel={`${label}, ${line}`}
              disabled={view === null}
              className="gap-1 px-5 py-3 active:bg-subtle"
              onPress={() => {
                if (view !== null) props.onOpen(view);
              }}
            >
              <Text className="text-base text-foreground" numberOfLines={2}>
                {label}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={3}>
                {line}
              </Text>
            </Pressable>
            {neverRead === null ? null : (
              <View className="px-1 pb-2">
                <Button
                  tone="text"
                  size="compact"
                  label={`${m(NEVER_READ.label)} ${tareCoverageCount(row.neverRead, m)}`}
                  accessibilityLabel={gt`Show what was never read in ${{ label }}`}
                  onPress={() => props.onOpen(neverRead)}
                />
              </View>
            )}
          </View>
        );
      })}
      {back}
    </View>
  );
}

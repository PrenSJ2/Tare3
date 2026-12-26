import {
  filterTareCoverageRows,
  sortTareCoverageRows,
  splitTareCoverageRows,
  TARE_COVERAGE_COLUMNS,
  tareCoverageCount,
  tareCoverageEmptyLine,
  tareCoverageNeverReadView,
  tareCoverageRowKey,
  tareCoverageRowLabel,
  tareCoverageRowLine,
  tareCoverageRowView,
} from "@t3tools/client-runtime/state/tare-coverage";
import type { TareMemoryView } from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { tareMemoryEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { LibraryRow, useLibraryQuery } from "./LibraryUI.tsx";

const NEVER_READ = TARE_COVERAGE_COLUMNS[3];
const OTHER_COLUMNS = TARE_COVERAGE_COLUMNS.map((column) => column.key).filter(
  (key) => key !== NEVER_READ.key,
);
const ALL_COLUMNS = TARE_COVERAGE_COLUMNS.map((column) => column.key);

/**
 * apps/mobile's LibraryCoverage: per project, what tare holds and how much of it conversations
 * read. Rows for the Library's page.
 */
export function LibraryCoverage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  /** Show the memory list on what a row stands for. */
  readonly onOpen: (view: TareMemoryView) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const coverage = useLibraryQuery(
    tareMemoryEnvironment.coverage({ environmentId: props.environmentId, input: {} }),
  );
  const theme = useTheme();
  const [emptyShown, setEmptyShown] = useState(false);
  const titles = coverage.data?.projectTitles;
  const { held, empty } = splitTareCoverageRows(
    coverage.data === null
      ? []
      : filterTareCoverageRows(sortTareCoverageRows(coverage.data.rows), props.query, m, titles),
  );
  const folded = tareCoverageEmptyLine(empty, m, titles);
  return [
    coverage.data === null ? (
      <ListMessage
        key="state"
        icon="brain"
        title={
          coverage.error === null
            ? m(msg("Reading tare's memory…"))
            : m(msg("Could not read tare's memory"))
        }
        detail={coverage.error ?? m(msg("One moment."))}
        {...(coverage.error === null
          ? {}
          : { actionLabel: m(msg("Retry")), onAction: coverage.refresh })}
      />
    ) : held.length + empty.length > 0 ? null : coverage.data.rows.length === 0 ? (
      <ListMessage
        key="state"
        icon="brain"
        title={m(msg("Nothing in memory yet"))}
        detail={m(msg("Nothing is held for any project yet."))}
      />
    ) : (
      <ListMessage
        key="state"
        icon="magnifyingglass"
        title={m(msg("No matches"))}
        detail={m(msg("No project is called that."))}
      />
    ),
    ...held.flatMap((row) => {
      const key = tareCoverageRowKey(row);
      const view = tareCoverageRowView(row);
      const neverRead = tareCoverageNeverReadView(row);
      return [
        <LibraryRow
          key={key}
          title={tareCoverageRowLabel(row, m, titles)}
          line={tareCoverageRowLine(row, neverRead === null ? ALL_COLUMNS : OTHER_COLUMNS, m)}
          onPress={() => {
            if (view !== null) props.onOpen(view);
          }}
        />,
        neverRead === null ? null : (
          <View key={`${key}:never-read`} layout={{ paddingLeft: 4, paddingBottom: 4 }}>
            <Button
              tone="text"
              compact
              label={`${m(NEVER_READ.label)} ${tareCoverageCount(row.neverRead)}`}
              onPress={() => props.onOpen(neverRead)}
            />
          </View>
        ),
      ];
    }),
    empty.length === 0 ? null : (
      <Pressable
        key="empty"
        onPress={() => setEmptyShown((shown) => !shown)}
        layout={{ gap: 4, paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
      >
        <Text fontSize={14} color={theme.muted}>
          {folded.label}
        </Text>
        {emptyShown ? (
          <Text fontSize={12} color={theme.muted}>
            {folded.names}
          </Text>
        ) : null}
      </Pressable>
    ),
    <View key="actions" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20 }}>
      <Button fullWidth tone="text" label={m(msg("Back to memory"))} onPress={props.onClose} />
    </View>,
  ];
}

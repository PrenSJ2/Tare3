import {
  filterTareMemoryPages,
  tareMemoryPageCitation,
  tareMemoryPageCount,
  tareMemoryPageKind,
  tareMemoryPages,
  tareMemoryPageSectionTitle,
  tareMemoryPageTitle,
  type TareMemoryPageFilter,
} from "@t3tools/client-runtime/state/tare-pages";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, type Msg } from "gt-i18n";
import { useState, type ReactNode } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { tareLibraryEnvironment } from "../../state/tareLibrary.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { FilterChips, LibraryGroupHeader, LibraryRow, useLibraryQuery } from "./LibraryUI.tsx";

const PAGE_FILTERS = [
  { value: "all", label: msg({ context: "filter chip, every memory page" })`All` },
  { value: "projects", label: msg({ context: "filter chip, one page per project" })`Projects` },
  { value: "tools", label: msg({ context: "filter chip, one page per tool" })`Tools` },
] as const satisfies ReadonlyArray<{
  readonly value: TareMemoryPageFilter;
  readonly label: string | Msg;
}>;

type Navigation = StackNavigationProp<DetailRoutes>;

/** The Library's Pages view: tare's memory as one page per project and tool. */
export function PagesPage(props: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly header?: ReactNode;
}) {
  const navigation = useNavigation<Navigation>();
  const m = useMessages();
  const paddingBottom = useListBottomPadding(28);
  const memory = useLibraryQuery(
    tareLibraryEnvironment.memory({ environmentId: props.environmentId, input: {} }),
  );
  const pages = memory.data === null ? null : tareMemoryPages(memory.data);
  const [filter, setFilter] = useState<TareMemoryPageFilter>("all");
  const shown = pages === null ? [] : filterTareMemoryPages(pages, filter, props.query);
  return (
    <ScrollPage
      paddingBottom={paddingBottom}
      refreshControl={{
        refreshing: memory.isPending && memory.data !== null,
        onRefresh: memory.refresh,
      }}
    >
      {props.header}
      {pages === null || pages.length === 0 ? null : (
        <View
          key="page-filters"
          layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 4 }}
        >
          <FilterChips
            options={PAGE_FILTERS.map((option) => ({ ...option, label: m(option.label) }))}
            selected={filter}
            onSelect={setFilter}
          />
        </View>
      )}
      {pages === null ? (
        <ListMessage
          key="state"
          icon="brain"
          title={
            memory.error === null
              ? m(msg("Reading tare's memory…"))
              : m(msg("Could not read tare's memory"))
          }
          detail={memory.error ?? m(msg("One moment."))}
          {...(memory.error === null
            ? {}
            : { actionLabel: m(msg("Retry")), onAction: memory.refresh })}
        />
      ) : shown.length === 0 ? (
        pages.length === 0 ? (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("No pages yet"))}
            detail={m(
              msg(
                "Each project and tool gets a page here once tare has a finding about it that you kept.",
              ),
            )}
          />
        ) : props.query.trim() === "" ? (
          <ListMessage
            key="state"
            icon="brain"
            title={m(msg("Nothing matches"))}
            detail={m(msg("No entry fits this filter and search."))}
          />
        ) : (
          <ListMessage
            key="state"
            icon="magnifyingglass"
            title={m(msg("Nothing matches"))}
            detail={m(msg("Try another search."))}
          />
        )
      ) : (
        shown.map((page) => (
          <LibraryRow
            key={page.key}
            title={tareMemoryPageTitle(page, m, memory.data?.projectTitles)}
            line={`${tareMemoryPageKind(page, m)} · ${tareMemoryPageCount(page, m)}`}
            onPress={() =>
              navigation.push("LibraryPage", {
                environmentId: props.environmentId,
                page: page.key,
              })
            }
          />
        ))
      )}
    </ScrollPage>
  );
}

/** One page, read top to bottom; a line opens the entry it states in Memory. */
export function LibraryPageScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { environmentId, page: key } = useRoute().params as DetailRoutes["LibraryPage"];
  const paddingBottom = useListBottomPadding(28);
  const memory = useLibraryQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const page =
    memory.data === null
      ? null
      : (tareMemoryPages(memory.data).find((candidate) => candidate.key === key) ?? null);
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{
          text:
            page === null
              ? m(msg({ context: "page title, one readable page of tare's memory" })`Page`)
              : tareMemoryPageTitle(page, m, memory.data?.projectTitles),
        }}
      />
      <ScrollPage
        paddingBottom={paddingBottom}
        refreshControl={{
          refreshing: memory.isPending && memory.data !== null,
          onRefresh: memory.refresh,
        }}
      >
        {page === null ? (
          <ListMessage
            key="state"
            icon="brain"
            title={
              memory.data !== null
                ? m(msg("This page is empty now"))
                : memory.error === null
                  ? m(msg("Reading tare's memory…"))
                  : m(msg("Could not read tare's memory"))
            }
            detail={
              memory.data !== null
                ? m(msg("Nothing tare keeps is filed under it any more."))
                : (memory.error ?? m(msg("One moment.")))
            }
          />
        ) : (
          [
            <View key="about" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 16 }}>
              <Text fontSize={12} color={theme.muted}>
                {`${tareMemoryPageKind(page, m)} · ${tareMemoryPageCount(page, m)}`}
              </Text>
            </View>,
            ...page.sections.flatMap((section) => [
              <LibraryGroupHeader
                key={`section:${section.heading ?? ""}`}
                title={tareMemoryPageSectionTitle(page, section, m)}
                count={section.lines.length}
                asking={false}
              />,
              ...section.lines.map((line) => (
                <View key={`${section.heading ?? ""}:${line.name}`}>
                  <Pressable
                    onPress={() =>
                      navigation.push("LibraryMemory", {
                        environmentId,
                        item: tareMemoryPageCitation(line.name),
                      })
                    }
                    layout={{
                      gap: 4,
                      paddingLeft: 20,
                      paddingRight: 20,
                      paddingTop: 12,
                      paddingBottom: 12,
                    }}
                  >
                    <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
                      {line.summary}
                    </Text>
                    {line.due ? (
                      <Text fontSize={12} color={theme.warningForeground}>
                        {m(
                          msg({
                            context: "memory entry whose review date has passed",
                          })`review due`,
                        )}
                      </Text>
                    ) : null}
                    {line.when.length === 0 ? null : (
                      <Text fontSize={12} color={theme.muted} numberOfLines={0}>
                        {`${m(
                          msg({
                            context: "the words that bring a preference in front of a prompt",
                          })`When a prompt mentions`,
                        )} ${line.when.join(", ")}`}
                      </Text>
                    )}
                    <Text fontSize={12} color={theme.muted} numberOfLines={0}>
                      {line.name}
                    </Text>
                    {line.seeAlso.length === 0 ? null : (
                      <Text fontSize={12} color={theme.muted} numberOfLines={0}>
                        {`${m(
                          msg({ context: "links to related memory entries follow" })`See also`,
                        )} ${line.seeAlso.join(", ")}`}
                      </Text>
                    )}
                  </Pressable>
                  <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
                </View>
              )),
            ]),
          ]
        )}
      </ScrollPage>
    </View>
  );
}

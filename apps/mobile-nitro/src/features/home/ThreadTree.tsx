// Adapted from Agent Map (https://github.com/tzachbon/t3code-custom-frontends).
// MIT License, Copyright (c) 2026 T3 Tools Inc.; the full text is this repository's LICENSE.
import { useAtomMount } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isThreadTreeOpen,
  setThreadTreeOpen,
  type ThreadTreeRow,
  threadTreeRows,
} from "@t3tools/client-runtime/state/thread-tree";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from "react";
import { Platform } from "nitro-ui-core";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useIsFocused } from "../../lib/screenState.ts";
import { useAtomValueWhileVisible } from "../../lib/useAtomValueWhileVisible.ts";
import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells, threadFamilies } from "../../state/threads.ts";
import { ContextMenu } from "../../ui/ContextMenu.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { settleThread, unsettleThread } from "./threadListActions.ts";
import { threadCardStatus, themeRowStyles, type ThreadRowTone } from "./ThreadListRow.tsx";

const TREE_HIT_SIZE = Platform.OS === "android" ? 48 : 44;
const CHEVRON_SIZE = 10;
const ICON_SIZE = 20;
const INDENT = 16;
/** Deeper rows stay at this level, so their titles keep room on a phone. */
const MAX_INDENTS = 5;

const LINE_LAYOUT = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 8,
  minHeight: TREE_HIT_SIZE,
};
const ICON_LAYOUT = {
  width: ICON_SIZE,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};
const TITLE_LAYOUT = { flex: 1 } as const;
const STATUS_LAYOUT = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 4,
};
const DISABLED_STYLE = { opacity: 0.55 } as const;

/** Measures the list again when an open tree changes its row's height. */
export const ThreadTreeResizeContext = createContext<(() => void) | undefined>(undefined);

/** Whether a listed row has side chats or subagents, and lists them. Costs no request. */
export const threadTreeStateAtom = Atom.family((key: string) => {
  const ref = parseScopedThreadKey(key)!;
  return Atom.make((get): "none" | "closed" | "open" =>
    !get(environmentThreadShells.hasChildThreadsAtom(ref))
      ? "none"
      : isThreadTreeOpen(get(preferencesAtom).threadListTrees, key)
        ? "open"
        : "closed",
  );
});

function toggleThreadTree(key: string, open: boolean) {
  void savePreferences({
    threadListTrees: setThreadTreeOpen(readPreferences().threadListTrees, key, open),
  });
}

/** The chevron before a row's icon, out of the flow, so titles line up with or without it. */
export function ThreadTreeToggle(props: {
  readonly treeKey: string;
  readonly title: string;
  readonly open: boolean;
  /** The chevron's center, from the row's left edge. */
  readonly x: number;
  /** Centers the chevron on the row's first line instead of the whole row. */
  readonly lineHeight?: number;
  readonly color: string;
}) {
  const m = useMessages();
  const left = Math.max(0, props.x - TREE_HIT_SIZE / 2);
  const label = m(msg`Side chats and subagents of ${{ title: props.title }}`);
  return (
    <Pressable
      onPress={() => toggleThreadTree(props.treeKey, !props.open)}
      // Nitro views take no expanded state, so the label says it.
      accessibilityTitle={`${label}, ${props.open ? m(msg("Expanded")) : m(msg("Collapsed"))}`}
      layout={{ position: "absolute", left, top: 0, bottom: 0, width: TREE_HIT_SIZE }}
    >
      <View
        layout={{
          position: "absolute",
          left: props.x - left - CHEVRON_SIZE / 2,
          top: 0,
          ...(props.lineHeight === undefined ? { bottom: 0 } : { height: props.lineHeight }),
          justifyContent: "center",
        }}
      >
        <Icon
          name={props.open ? "chevron.down" : "chevron.right"}
          size={CHEVRON_SIZE}
          color={props.color}
        />
      </View>
    </Pressable>
  );
}

/**
 * A thread's side chats and subagents, listed under its row. Mount it only for an open row: it
 * requests the thread's family.
 */
export function ThreadTree(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The thread open beside the list. */
  readonly openThreadKey: string | null;
  readonly canSettle: boolean;
  /** Selecting threads: the rows stay in place but take no part. */
  readonly disabled: boolean;
  readonly sidebarPane: boolean;
  readonly syncing: boolean | undefined;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const focused = useIsFocused();
  const { environmentId, threadId, openThreadKey, disabled, sidebarPane } = props;
  const ref = { environmentId, threadId };
  useAtomMount(threadFamilies.mountAtom(environmentId, threadId, "thread-tree"));
  const nodes = useAtomValueWhileVisible(environmentThreadShells.childThreadTreeAtom(ref), focused);
  const read = threadFamilyRead(
    useAtomValueWhileVisible(threadFamilies.familyAtom(environmentId, threadId), focused),
  );
  const { threadListTrees: expansion } = useAtomValueWhileVisible(preferencesAtom, focused);
  const [pages, setPages] = useState<ReadonlyMap<string, number>>(new Map());
  const rows = threadTreeRows({
    rootKey: scopedThreadKey(ref),
    nodes,
    expansion,
    pages,
    openThreadKeys: new Set(openThreadKey === null ? [] : [openThreadKey]),
  });
  const onResize = useContext(ThreadTreeResizeContext);
  useLayoutEffect(() => {
    onResize?.();
    return onResize;
  });

  const rowStyles = themeRowStyles(theme);
  const baseTone = sidebarPane ? rowStyles.sidebarTone : rowStyles.screenTone;
  // Children start where the titles of listed rows do.
  const iconLeft = (depth: number) =>
    (sidebarPane ? 40 : 48) + INDENT * Math.min(depth, MAX_INDENTS);
  const lineLayout = (depth: number) => ({
    ...LINE_LAYOUT,
    paddingLeft: iconLeft(depth),
    paddingRight: sidebarPane ? 12 : 20,
  });
  const actionLine = (
    key: string,
    depth: number,
    label: string,
    icon: ReactNode,
    onPress: () => void,
  ) => (
    <Pressable key={key} onPress={onPress} disabled={disabled} layout={lineLayout(depth)}>
      <View layout={ICON_LAYOUT}>{icon}</View>
      <Text fontSize={14} color={baseTone.muted} numberOfLines={1} layout={TITLE_LAYOUT}>
        {label}
      </Text>
    </Pressable>
  );
  const threadLine = (row: Extract<ThreadTreeRow, { kind: "thread" }>) => {
    const { shell } = row;
    const onScreen = row.key === openThreadKey;
    const tone: ThreadRowTone = onScreen && sidebarPane ? rowStyles.sidebarSelectedTone : baseTone;
    const sideChat = shell.lineage.sideChat === true;
    const settled = shell.settledOverride === "settled";
    const { entry } = threadCardStatus(shell, null, {
      selected: onScreen,
      syncing: props.syncing === true,
    });
    const statusColor = entry === undefined ? tone.time : (tone.status ?? entry.color(theme));
    const line = (
      <Pressable
        onPress={() => props.onOpen(shell)}
        disabled={disabled}
        layout={lineLayout(row.depth)}
      >
        <View layout={ICON_LAYOUT}>
          <Icon
            name={sideChat ? "bubble.left.and.bubble.right" : "robot"}
            size={14}
            color={tone.muted}
          />
        </View>
        <Text
          fontSize={14}
          color={sideChat ? tone.foreground : tone.secondary}
          numberOfLines={1}
          iosRenderer="core-text"
          layout={TITLE_LAYOUT}
        >
          {shell.title}
        </Text>
        {row.hiddenCount > 0 ? (
          <Text fontSize={12} color={tone.muted}>
            {String(row.hiddenCount)}
          </Text>
        ) : null}
        {entry === undefined ? null : (
          <View layout={STATUS_LAYOUT}>
            <Icon name={entry.icon} size={13} color={statusColor} />
            <Text fontSize={12} fontWeight="medium" color={statusColor}>
              {m(entry.label)}
            </Text>
          </View>
        )}
      </Pressable>
    );
    return (
      <View
        key={row.id}
        style={
          onScreen ? (sidebarPane ? rowStyles.sidebarSelectedBg : rowStyles.selectedBg) : undefined
        }
      >
        {sideChat && props.canSettle && !disabled ? (
          <ContextMenu
            items={[
              settled
                ? {
                    id: "unsettle",
                    title: m(msg({ context: "verb, thread action" })`Un-settle`),
                    systemImage: "arrow.uturn.backward",
                  }
                : {
                    id: "settle",
                    title: m(msg({ context: "verb, thread action" })`Settle`),
                    systemImage: "checkmark",
                  },
            ]}
            onSelect={(id) => void (id === "settle" ? settleThread : unsettleThread)(shell)}
          >
            {line}
          </ContextMenu>
        ) : (
          line
        )}
        {row.expandable && !disabled ? (
          <ThreadTreeToggle
            treeKey={row.key}
            title={shell.title}
            open={row.expanded}
            x={iconLeft(row.depth) - ICON_SIZE / 2}
            color={tone.muted}
          />
        ) : null}
      </View>
    );
  };

  return (
    <View style={disabled ? DISABLED_STYLE : undefined}>
      {rows.map((row) => {
        switch (row.kind) {
          case "thread":
            return threadLine(row);
          case "finished":
            return actionLine(
              row.id,
              row.depth,
              m(msg`${{ count: row.count }} finished`),
              <Icon
                name={row.expanded ? "chevron.down" : "chevron.right"}
                size={CHEVRON_SIZE}
                color={baseTone.muted}
              />,
              () => toggleThreadTree(row.key, !row.expanded),
            );
          case "more":
            return actionLine(
              row.id,
              row.depth,
              m(msg`Show ${{ count: row.count }} more`),
              null,
              () =>
                setPages((current) =>
                  new Map(current).set(row.key, (current.get(row.key) ?? 0) + 1),
                ),
            );
        }
      })}
      {read === "failed"
        ? actionLine("failed", 0, m(msg("Could not load all subagents. Retry")), null, () =>
            threadFamilies.refresh(appAtomRegistry, environmentId, threadId),
          )
        : rows.length === 0 && read === "pending"
          ? actionLine("loading", 0, m(msg("Loading…")), null, () => {})
          : null}
    </View>
  );
}

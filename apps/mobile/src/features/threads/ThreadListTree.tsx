// Adapted from Agent Map (https://github.com/tzachbon/t3code-custom-frontends).
// MIT License, Copyright (c) 2026 T3 Tools Inc.; the full text is this repository's LICENSE.
import { useAtomValue } from "@effect/atom-react";
import { useNavigationState } from "@react-navigation/native";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveMobileSideThreadPresentation } from "@t3tools/client-runtime/side-thread";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveThreadListRowStatus,
  threadHasUnseenCompletion,
} from "@t3tools/client-runtime/state/thread-list";
import { type ThreadTreeRow, threadTreeRows } from "@t3tools/client-runtime/state/thread-tree";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { type AccessibilityActionEvent, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { useChildThreadTree } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useWorkspacePaneState } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { ThreadGroupTint } from "./ThreadGroupEditSheet";
import type { ThreadInspectorTarget } from "./thread-inspector-navigation";
import {
  ThreadGroupRail,
  ThreadRowStatus,
  threadRowStatusLabel,
  threadRowStatusTimer,
  ThreadTreeToggle,
} from "./thread-list-items";
import { selectedThreadRowColors } from "./thread-list-row-appearance";
import {
  type ThreadListTreeItem,
  useThreadTreeExpansion,
  useToggleThreadTree,
} from "./threadListTrees";

/** The column that holds a row's chevron, and the step each level adds. */
const GUTTER = 20;
/** Deeper rows stay at this level's indent, so their titles keep room on a phone. */
const MAX_INDENT_LEVEL = 5;

function inspectorThreadKey(state: {
  readonly index: number;
  readonly routes: ReadonlyArray<{ readonly name: string; readonly params?: object }>;
}): string | null {
  const params = state.routes.slice(0, state.index + 1).findLast((route) => route.name === "Thread")
    ?.params as { readonly inspector?: ThreadInspectorTarget } | undefined;
  const target = params?.inspector;
  return target?.type === "thread" ? `${target.environmentId}:${target.threadId}` : null;
}

/** A thread's side chats and subagents. Mounting it requests the thread's family. */
export function ThreadListTree(props: {
  readonly item: ThreadListTreeItem;
  readonly pane: "screen" | "sidebar";
  /** The thread shown beside the list, or null where the list has the screen. */
  readonly openThreadKey: string | null;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => unknown;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => unknown;
}) {
  const gt = useGT();
  const { item, openThreadKey } = props;
  const sidebarPane = props.pane === "sidebar";
  const rootRef = scopeThreadRef(item.environmentId, item.threadId);
  const { nodes, read, retry } = useChildThreadTree(rootRef);
  const expansion = useThreadTreeExpansion((value) => value);
  const toggleThreadTree = useToggleThreadTree();
  const [pages, setPages] = useState<ReadonlyMap<string, number>>(new Map());
  const { panes, fileInspector } = useWorkspacePaneState();
  const besideKey = useNavigationState(inspectorThreadKey);
  const selectDetail = useSelectWorkspaceDetail();
  const openThreadKeys = new Set(
    openThreadKey === null
      ? []
      : besideKey !== null && panes.auxiliaryPaneVisible
        ? [openThreadKey, besideKey]
        : [openThreadKey],
  );
  const rows = threadTreeRows({
    rootKey: scopedThreadKey(rootRef),
    nodes,
    expansion,
    pages,
    openThreadKeys,
  });
  if (rows.length === 0 && read === "settled") return null;

  const openChild = (shell: EnvironmentThreadShell) => {
    const child = { environmentId: String(shell.environmentId), threadId: String(shell.id) };
    const presentation = resolveMobileSideThreadPresentation({
      inspectorAvailable: fileInspector.supported,
    });
    selectDetail({
      name: "Thread",
      params:
        presentation === "inspector"
          ? {
              environmentId: String(item.environmentId),
              threadId: String(item.threadId),
              inspector: { type: "thread", ...child },
            }
          : child,
    });
  };
  const inset =
    item.variant === "folder"
      ? sidebarPane
        ? 24
        : 30
      : (sidebarPane ? 12 : 20) + (item.grouped ? 16 : 0);
  const gutterLeft = (depth: number) => inset + GUTTER * Math.min(depth, MAX_INDENT_LEVEL);
  const mutedText = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";

  return (
    <View className={sidebarPane ? undefined : "bg-screen"}>
      {item.groupColor ? <ThreadGroupTint color={item.groupColor} end={item.groupEnd} /> : null}
      {item.grouped && !item.groupEnd ? (
        <ThreadGroupRail through end={false} active={item.groupActive} sidebarPane={sidebarPane} />
      ) : null}
      {rows.map((row) => {
        switch (row.kind) {
          case "thread":
            return (
              <TreeThreadRow
                key={row.id}
                row={row}
                left={gutterLeft(row.depth)}
                sidebarPane={sidebarPane}
                onScreen={openThreadKeys.has(row.key)}
                onOpen={openChild}
                onSettleThread={props.onSettleThread}
                onUnsettleThread={props.onUnsettleThread}
              />
            );
          case "finished":
            return (
              <TreeLine
                key={row.id}
                left={gutterLeft(row.depth)}
                textClassName={mutedText}
                label={gt`${{ count: row.count }} finished`}
                expanded={row.expanded}
                onPress={() => toggleThreadTree(row.key, !row.expanded)}
              >
                <SymbolView
                  name="chevron.down"
                  size={10}
                  tintColorClassName={
                    sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
                  }
                  type="monochrome"
                  style={{ transform: [{ rotate: row.expanded ? "0deg" : "-90deg" }] }}
                />
              </TreeLine>
            );
          case "more":
            return (
              <TreeLine
                key={row.id}
                left={gutterLeft(row.depth)}
                textClassName={mutedText}
                label={gt`Show ${{ count: row.count }} more`}
                onPress={() =>
                  setPages((current) =>
                    new Map(current).set(row.key, (current.get(row.key) ?? 0) + 1),
                  )
                }
              />
            );
        }
      })}
      {read === "failed" ? (
        <TreeLine
          left={gutterLeft(0)}
          textClassName={mutedText}
          label={gt`Could not load all subagents. Retry`}
          onPress={retry}
        />
      ) : rows.length === 0 ? (
        <TreeLine left={gutterLeft(0)} textClassName={mutedText} label={gt`Loading…`} />
      ) : null}
      {item.showTrailingDivider && !sidebarPane ? (
        <View className="ml-5 h-px bg-border-subtle" />
      ) : null}
    </View>
  );
}

/** A line of the tree that is not a thread; without `onPress` it is a status. */
function TreeLine(props: {
  readonly left: number;
  readonly label: string;
  readonly textClassName: string;
  readonly expanded?: boolean;
  readonly onPress?: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={props.onPress ? "button" : "text"}
      accessibilityLabel={props.label}
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      disabled={props.onPress === undefined}
      onPress={props.onPress}
      className="min-h-[44px] flex-row items-center pr-5"
      style={({ pressed }) => ({ paddingLeft: props.left + GUTTER, opacity: pressed ? 0.6 : 1 })}
    >
      <View className="mr-2 w-4 items-center">{props.children}</View>
      <Text className={cn("min-w-0 flex-1 text-sm", props.textClassName)} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function TreeThreadRow(props: {
  readonly row: Extract<ThreadTreeRow, { readonly kind: "thread" }>;
  readonly left: number;
  readonly sidebarPane: boolean;
  readonly onScreen: boolean;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => unknown;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => unknown;
}) {
  const gt = useGT();
  const m = useMessages();
  const { row, onScreen, sidebarPane } = props;
  const { shell } = row;
  const sideChat = shell.lineage.sideChat === true;
  const settled = shell.settledOverride === "settled";
  const canTriage = useAtomValue(threadRowPermissionsAtom, (permissions) => {
    const row = permissions.get(shell.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
    return row.canOperateThread || row.triageOnly;
  });
  const settlementSupported = useAtomValue(threadListEnvironmentsAtom, (environments) =>
    environments.settlementEnvironmentIds.has(shell.environmentId),
  );
  const status = resolveThreadListRowStatus(shell);
  const statusLabel = threadRowStatusLabel(status, {
    goalActive: shell.goal?.status === "active",
    unread: status === "ready" && threadHasUnseenCompletion(shell),
  });
  const mutedText = onScreen
    ? selectedThreadRowColors.mutedForegroundClassName
    : sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted";

  const settleLabel = settled
    ? gt({ context: "verb, thread action" })`Un-settle`
    : gt({ context: "verb, thread action" })`Settle`;
  const toggleSettled = () => (settled ? props.onUnsettleThread : props.onSettleThread)(shell);
  const canSettle = sideChat && canTriage && settlementSupported;
  const accessibility = {
    accessibilityLabel: [shell.title, statusLabel?.label ? m(statusLabel.label) : null]
      .filter(Boolean)
      .join(", "),
    // iOS exposes the menu around the row to VoiceOver, not the row, so both carry the action.
    accessibilityActions: canSettle ? [{ name: "settle", label: settleLabel }] : [],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === "settle") toggleSettled();
    },
  };
  const content = (
    <RowPressable
      {...accessibility}
      accessibilityRole="button"
      accessibilityHint={gt`Opens the thread`}
      accessibilityState={{ selected: onScreen }}
      className={onScreen ? "rounded-xl bg-thread-selected" : undefined}
      interactionClassName={sidebarPane ? "bg-thread-hover" : "bg-row-hover"}
      interactionOpacity={onScreen ? 0 : 1}
      onPress={() => props.onOpen(shell)}
    >
      <View
        className={cn("min-h-[44px] flex-row items-center gap-2", sidebarPane ? "pr-3" : "pr-5")}
        style={{ paddingLeft: props.left + GUTTER }}
      >
        <View className="w-4 items-center">
          <SymbolView
            name={sideChat ? "bubble.left.and.bubble.right" : "robot"}
            size={14}
            tintColorClassName={
              onScreen
                ? selectedThreadRowColors.mutedIconTintClassName
                : sidebarPane
                  ? "accent-drawer-foreground-muted"
                  : "accent-foreground-muted"
            }
            type="monochrome"
          />
        </View>
        <Text
          className={cn(
            "min-w-0 flex-1 text-sm",
            onScreen
              ? selectedThreadRowColors.foregroundClassName
              : !sideChat
                ? mutedText
                : sidebarPane
                  ? "text-drawer-foreground"
                  : "text-foreground",
          )}
          numberOfLines={1}
        >
          {shell.title}
        </Text>
        {row.hiddenCount > 0 ? (
          <Text className={cn("shrink-0 text-xs tabular-nums", mutedText)}>{row.hiddenCount}</Text>
        ) : null}
        {statusLabel ? (
          <ThreadRowStatus
            environmentId={shell.environmentId}
            selected={onScreen}
            value={{
              kind: "run",
              label: statusLabel,
              timerStartedAt: threadRowStatusTimer(status, shell),
            }}
          />
        ) : null}
      </View>
    </RowPressable>
  );
  return (
    <View>
      {canSettle ? (
        <Menu
          {...accessibility}
          title={shell.title}
          actions={[
            {
              id: "settle",
              title: settleLabel,
              image: settled ? "arrow.uturn.backward" : "checkmark",
            },
          ]}
          onPressAction={toggleSettled}
          shouldOpenOnLongPress
        >
          {content}
        </Menu>
      ) : (
        content
      )}
      {row.expandable ? (
        <ThreadTreeToggle
          treeKey={row.key}
          title={shell.title}
          open={row.expanded}
          selected={onScreen}
          sidebarPane={sidebarPane}
          chevronLeft={props.left + 5}
        />
      ) : null}
    </View>
  );
}

// Adapted from Agent Map (https://github.com/tzachbon/t3code-custom-frontends).
// MIT License, Copyright (c) 2026 T3 Tools Inc.; the full text is this repository's LICENSE.
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sideThreadOpenIntentOf } from "@t3tools/client-runtime/side-thread";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type ThreadTreeRow, threadTreeRows } from "@t3tools/client-runtime/state/thread-tree";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BotIcon, CheckIcon, ChevronDownIcon, MessagesSquareIcon, Undo2Icon } from "lucide-react";
import { type CSSProperties, type MouseEvent as ReactMouseEvent, useState } from "react";

import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { openSideThread } from "~/lib/sideChatPane";
import { cn, isMacPlatform } from "~/lib/utils";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";
import { useChildThreadTree } from "~/state/entities";
import { textDirection } from "~/textDirection";
import { useThreadPopout } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { toggleThreadTree, useThreadTreeStore } from "~/threadTreeStore";
import { useUiStateStore } from "~/uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { resolveSidebarThreadStatus, TopStatusIcon } from "./SidebarThreadRow";

const LINE_CLASS_NAME =
  "flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pe-2.5 text-left text-xs outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** The gutter that holds a row's chevron, one step wider per level. */
const gutter = (depth: number) => `calc(var(--spacing) * ${4 * depth})`;

function Chevron({ open }: { readonly open: boolean }) {
  return <ChevronDownIcon aria-hidden className={cn("size-3", !open && "-rotate-90")} />;
}

/** Sits in the gutter before a row's icon, out of the flow, so titles line up with or without it. */
function DisclosureButton(props: {
  readonly rowId: string;
  readonly treeKey: string;
  readonly title: string;
  readonly open: boolean;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      data-sidebar-disclosure-for={props.rowId}
      aria-expanded={props.open}
      aria-label={gt`Side chats and subagents of ${{ title: props.title }}`}
      onClick={(event) => {
        // Inside a thread's row, a click would also open the thread.
        event.stopPropagation();
        toggleThreadTree(props.treeKey, !props.open);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      style={props.style}
      className={cn(
        "absolute z-20 flex cursor-pointer items-center justify-center rounded-sm text-icon-muted outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.className,
      )}
    >
      <Chevron open={props.open} />
    </button>
  );
}

/** The chevron on a row whose thread has side chats or subagents. */
export function SidebarThreadTreeToggle(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly open: boolean;
  readonly className?: string | undefined;
}) {
  const key = scopedThreadKey(props.threadRef);
  return (
    <DisclosureButton
      rowId={key}
      treeKey={key}
      title={props.title}
      open={props.open}
      className={props.className}
    />
  );
}

/** The threads on screen: the main chat, and the one in the tab open beside it. */
function useOnScreenThreadKeys(): ReadonlySet<string> {
  const route = useThreadRouteTarget();
  const mainRef = route?.kind === "server" ? route.threadRef : null;
  // A chat in its own window leaves no side conversation in this one.
  const poppedOut = useThreadPopout(mainRef) !== undefined;
  const beside = useRightPanelStore((state) => {
    const surface = selectActiveRightPanelSurface(state.byThreadKey, mainRef);
    return surface?.kind === "thread" ? surface.threadId : null;
  });
  if (mainRef === null) return new Set();
  const keys = new Set([scopedThreadKey(mainRef)]);
  if (beside !== null && !poppedOut) {
    keys.add(scopedThreadKey(scopeThreadRef(mainRef.environmentId, beside)));
  }
  return keys;
}

/**
 * A thread's side chats and subagents, listed under its row. Mount it only for an open row: it
 * requests the thread's family.
 */
export function SidebarThreadTree(props: {
  readonly threadRef: ScopedThreadRef;
  readonly className?: string | undefined;
  /** Absent while the machine's threads cannot be settled. */
  readonly onSetSettled: ((threadRef: ScopedThreadRef, settled: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const { threadRef } = props;
  const rootKey = scopedThreadKey(threadRef);
  const { nodes, read, retry } = useChildThreadTree(threadRef);
  const expansion = useThreadTreeStore((state) => state.expansion);
  const openThreadKeys = useOnScreenThreadKeys();
  const [pages, setPages] = useState<ReadonlyMap<string, number>>(new Map());
  const rows = threadTreeRows({ rootKey, nodes, expansion, pages, openThreadKeys });
  if (rows.length === 0 && read === "settled") return null;
  return (
    <ul
      className={cn("flex flex-col pt-0.5", props.className)}
      aria-label={gt`Side chats and subagents`}
    >
      {rows.map((row) => {
        switch (row.kind) {
          case "thread":
            return (
              <TreeThreadRow
                key={row.id}
                row={row}
                rootRef={threadRef}
                onScreen={openThreadKeys.has(row.key)}
                onSetSettled={props.onSetSettled}
              />
            );
          case "finished":
            return (
              <li key={row.id}>
                <button
                  type="button"
                  data-sidebar-row={row.id}
                  data-sidebar-parent={row.parentId}
                  aria-expanded={row.expanded}
                  onClick={() => toggleThreadTree(row.key, !row.expanded)}
                  style={{ paddingInlineStart: gutter(row.depth + 1) }}
                  className={cn(LINE_CLASS_NAME, "text-secondary-label")}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <Chevron open={row.expanded} />
                  </span>
                  {gt`${{ count: row.count }} finished`}
                </button>
              </li>
            );
          case "more":
            return (
              <li key={row.id}>
                <button
                  type="button"
                  data-sidebar-row={row.id}
                  data-sidebar-parent={row.parentId}
                  onClick={() =>
                    setPages((current) =>
                      new Map(current).set(row.key, (current.get(row.key) ?? 0) + 1),
                    )
                  }
                  style={{ paddingInlineStart: gutter(row.depth + 1) }}
                  className={cn(LINE_CLASS_NAME, "text-muted-foreground")}
                >
                  <span aria-hidden className="size-4 shrink-0" />
                  {gt`Show ${{ count: row.count }} more`}
                </button>
              </li>
            );
        }
      })}
      {read === "failed" ? (
        <li>
          <button
            type="button"
            data-sidebar-row={`failed:${rootKey}`}
            data-sidebar-parent={rootKey}
            onClick={retry}
            style={{ paddingInlineStart: gutter(1) }}
            className={cn(LINE_CLASS_NAME, "text-muted-foreground")}
          >
            <span aria-hidden className="size-4 shrink-0" />
            {gt`Could not load all subagents. Retry`}
          </button>
        </li>
      ) : rows.length === 0 ? (
        <li role="status" className="flex h-7 items-center ps-9.5 text-xs text-muted-foreground">
          {gt`Loading…`}
        </li>
      ) : null}
    </ul>
  );
}

function TreeThreadRow({
  row,
  rootRef,
  onScreen,
  onSetSettled,
}: {
  readonly row: Extract<ThreadTreeRow, { readonly kind: "thread" }>;
  /** The listed thread, whose panel shows a child opened beside it. */
  readonly rootRef: ScopedThreadRef;
  readonly onScreen: boolean;
  readonly onSetSettled: ((threadRef: ScopedThreadRef, settled: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { shell } = row;
  const ref = scopeThreadRef(shell.environmentId, shell.id);
  const sideChat = shell.lineage.sideChat === true;
  const settled = shell.settledOverride === "settled";
  const settle = sideChat ? onSetSettled : undefined;
  const settleLabel = settled ? gt`Un-settle thread` : gt`Settle thread`;
  const Icon = sideChat ? MessagesSquareIcon : BotIcon;
  const open = (event: ReactMouseEvent) => {
    const goTo = (target: ScopedThreadRef) =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target),
      });
    const place = openSideThread({
      threadRef: ref,
      panelRef: rootRef,
      intent: sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
      navigate: goTo,
    });
    // The tab opened in the listed thread's panel, which may not be on screen.
    if (place === "panel") goTo(rootRef);
  };
  return (
    <li className="group/tree-row relative">
      {row.expandable ? (
        <DisclosureButton
          rowId={row.id}
          treeKey={row.key}
          title={shell.title}
          open={row.expanded}
          className="inset-y-0 w-4"
          style={{ insetInlineStart: gutter(row.depth) }}
        />
      ) : null}
      <button
        type="button"
        data-sidebar-row={row.id}
        data-sidebar-parent={row.parentId}
        aria-current={onScreen ? "true" : undefined}
        onClick={open}
        onAuxClick={(event) => {
          if (event.button === 1) open(event);
        }}
        style={{ paddingInlineStart: gutter(row.depth + 1) }}
        className={cn(
          LINE_CLASS_NAME,
          sideChat ? "text-sidebar-foreground" : "text-muted-foreground",
          // The same mark as the open thread's own row.
          onScreen &&
            "bg-sidebar-row-active text-sidebar-foreground not-focus-visible:light:ring-1 not-focus-visible:light:ring-inset not-focus-visible:light:ring-sidebar-border/70 forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Icon aria-hidden className="size-3.5 text-icon-muted" />
        </span>
        <span className="min-w-0 flex-1 truncate" dir={textDirection(shell.title)}>
          {shell.title}
        </span>
        {row.hiddenCount > 0 ? (
          <span className="shrink-0 tabular-nums">{row.hiddenCount}</span>
        ) : null}
        <span
          className={cn(
            "flex shrink-0 empty:hidden",
            settle &&
              "min-w-3.5 empty:flex group-any-hover/tree-row:opacity-0 group-has-[[data-settle]:focus-visible]/tree-row:opacity-0",
          )}
        >
          <TreeRowStatus shell={shell} threadKey={row.key} />
        </span>
      </button>
      {settle ? (
        <SharedTooltipTrigger
          side="right"
          label={settleLabel}
          render={
            <button
              type="button"
              data-settle
              data-sidebar-action-for={row.id}
              aria-label={settleLabel}
              onClick={() => settle(ref, !settled)}
              className="pointer-events-none absolute inset-y-0 end-0 flex cursor-pointer items-center rounded-md ps-1.5 pe-2.5 text-muted-foreground opacity-0 outline-none hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-any-hover/tree-row:pointer-events-auto group-any-hover/tree-row:opacity-100"
            />
          }
        >
          {settled ? <Undo2Icon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
        </SharedTooltipTrigger>
      ) : null}
    </li>
  );
}

function TreeRowStatus({
  shell,
  threadKey,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly threadKey: string;
}) {
  const gt = useGT();
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const { topStatus } = resolveSidebarThreadStatus(
    shell,
    resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
    null,
    gt,
  );
  return topStatus ? (
    <span role="img" aria-label={topStatus.label} className={cn("flex", topStatus.className)}>
      <TopStatusIcon icon={topStatus.icon} />
    </span>
  ) : null;
}

// Adapted from Agent Map (https://github.com/tzachbon/t3code-custom-frontends).
// MIT License, Copyright (c) 2026 T3 Tools Inc.; the full text is this repository's LICENSE.
import { isLiveSubagentShell } from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";

import { scopedThreadKey } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";

/** Rows a list shows at first, and adds per "Show more": one thread can have hundreds of agents. */
export const THREAD_TREE_PAGE = 10;
const MAX_SAVED_THREAD_TREES = 200;

/** Which lists of children are open, by thread key. `all` covers those without their own choice. */
export const ThreadTreeExpansion = Schema.Struct({
  all: Schema.Boolean,
  byKey: Schema.Record(Schema.String, Schema.Boolean),
});
export type ThreadTreeExpansion = typeof ThreadTreeExpansion.Type;

export const COLLAPSED_THREAD_TREES: ThreadTreeExpansion = { all: false, byKey: {} };
export const EXPANDED_THREAD_TREES: ThreadTreeExpansion = { all: true, byKey: {} };

export function isThreadTreeOpen(expansion: ThreadTreeExpansion, key: string): boolean {
  return expansion.byKey[key] ?? expansion.all;
}

export function setThreadTreeOpen(
  expansion: ThreadTreeExpansion,
  key: string,
  open: boolean,
): ThreadTreeExpansion {
  const others = Object.entries(expansion.byKey).filter(([other]) => other !== key);
  return {
    ...expansion,
    byKey: Object.fromEntries([...others.slice(1 - MAX_SAVED_THREAD_TREES), [key, open]]),
  };
}

type TreeShell = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "createdAt" | "settledOverride" | "lineage" | "delegatedFrom" | "source"
>;

export interface ThreadTreeNode<T extends TreeShell = EnvironmentThreadShell> {
  /** Its `scopedThreadKey`, which the lists' open state and `openThreadKeys` use too. */
  readonly key: string;
  readonly shell: T;
  readonly children: ReadonlyArray<ThreadTreeNode<T>>;
  /** It and everything under it is finished, so lists keep it behind their finished row. */
  readonly finished: boolean;
}

/** The thread a row nests under, or null for a thread with a row of its own. */
export function threadTreeParent(
  environmentId: ScopedThreadRef["environmentId"],
  thread: Pick<EnvironmentThreadShell["source"], "lineage" | "delegatedFrom">,
): ScopedThreadRef | null {
  const { lineage, delegatedFrom } = thread;
  return lineage.parentThreadId !== null &&
    (lineage.relationshipToParent === "subagent" || lineage.sideChat === true)
    ? { environmentId, threadId: lineage.parentThreadId }
    : (delegatedFrom ?? null);
}

// A side chat is a conversation, so it stays until the user settles it. An agent is finished once
// it neither works nor waits on anyone, whether or not the server has settled it yet.
const isFinished = (shell: TreeShell) =>
  shell.lineage.sideChat === true
    ? shell.settledOverride === "settled"
    : !isLiveSubagentShell(shell.source);

/** The side chats and subagents under a thread, nested: side chats first, each kind newest first. */
export function threadTree<T extends TreeShell>(
  rootKey: string,
  shells: ReadonlyArray<T>,
): ReadonlyArray<ThreadTreeNode<T>> {
  const byParent = new Map<string, T[]>();
  for (const shell of shells) {
    const parent = threadTreeParent(shell.environmentId, shell.source);
    if (parent === null) continue;
    const parentKey = scopedThreadKey(parent);
    const siblings = byParent.get(parentKey);
    if (siblings) siblings.push(shell);
    else byParent.set(parentKey, [shell]);
  }
  const nodesUnder = (parentKey: string): ReadonlyArray<ThreadTreeNode<T>> => {
    const siblings = byParent.get(parentKey);
    if (siblings === undefined) return [];
    // Each list is read once, so rows that name each other as parent cannot loop.
    byParent.delete(parentKey);
    return siblings
      .sort(
        (a, b) =>
          Number(b.lineage.sideChat === true) - Number(a.lineage.sideChat === true) ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt),
      )
      .map((shell) => {
        const key = scopedThreadKey({ environmentId: shell.environmentId, threadId: shell.id });
        const children = nodesUnder(key);
        return {
          key,
          shell,
          children,
          finished: isFinished(shell) && children.every((child) => child.finished),
        };
      });
  };
  return nodesUnder(rootKey);
}

/** The side chats in a tree, at any depth, that are not settled yet. */
export function openSideChats<T extends TreeShell>(
  nodes: ReadonlyArray<ThreadTreeNode<T>>,
): ReadonlyArray<T> {
  return nodes.flatMap(({ shell, children }) => [
    ...(shell.lineage.sideChat === true && shell.settledOverride !== "settled" ? [shell] : []),
    ...openSideChats(children),
  ]);
}

/** A row of an open tree. `id` is unique in the thread list; `parentId` is the row it sits under. */
export type ThreadTreeRow<T extends TreeShell = EnvironmentThreadShell> = {
  readonly id: string;
  readonly parentId: string;
  readonly depth: number;
} & (
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly shell: T;
      readonly expandable: boolean;
      readonly expanded: boolean;
      /** Unfinished children a closed row hides. */
      readonly hiddenCount: number;
    }
  /** Opens the finished children. `key` goes to `setThreadTreeOpen`. */
  | {
      readonly kind: "finished";
      readonly key: string;
      readonly count: number;
      readonly expanded: boolean;
    }
  /** Shows `count` more. `key` is the list's entry in `pages`. */
  | { readonly kind: "more"; readonly key: string; readonly count: number }
);

/** The rows an open thread shows under it, in order, each with its depth. */
export function threadTreeRows<T extends TreeShell>(input: {
  readonly rootKey: string;
  readonly nodes: ReadonlyArray<ThreadTreeNode<T>>;
  readonly expansion: ThreadTreeExpansion;
  /** Extra pages asked for with "Show more", by list key. */
  readonly pages: ReadonlyMap<string, number>;
  /** Threads on screen. Their rows stay listed in a closed finished list or past its last page. */
  readonly openThreadKeys: ReadonlySet<string>;
}): ReadonlyArray<ThreadTreeRow<T>> {
  const { expansion, pages, openThreadKeys } = input;
  const rows: Array<ThreadTreeRow<T>> = [];

  const list = (
    listKey: string,
    parentId: string,
    depth: number,
    nodes: ReadonlyArray<ThreadTreeNode<T>>,
    inFinished: boolean,
  ) => {
    const limit = THREAD_TREE_PAGE * (1 + (pages.get(listKey) ?? 0));
    let hidden = 0;
    for (const [index, node] of nodes.entries()) {
      if (index >= limit && !openThreadKeys.has(node.key)) {
        hidden += 1;
        continue;
      }
      const id = `tree:${node.key}`;
      const expanded = node.children.length > 0 && isThreadTreeOpen(expansion, node.key);
      rows.push({
        kind: "thread",
        id,
        parentId,
        depth,
        key: node.key,
        shell: node.shell,
        expandable: node.children.length > 0,
        expanded,
        hiddenCount: expanded ? 0 : node.children.filter((child) => !child.finished).length,
      });
      if (expanded) level(node.key, id, depth + 1, node.children, inFinished);
    }
    if (hidden > 0) {
      const count = Math.min(hidden, THREAD_TREE_PAGE);
      rows.push({ kind: "more", id: `more:${listKey}`, parentId, depth, key: listKey, count });
    }
  };

  const level = (
    ownerKey: string,
    parentId: string,
    depth: number,
    nodes: ReadonlyArray<ThreadTreeNode<T>>,
    inFinished: boolean,
  ) => {
    // The user already opened the finished row above, so nothing under it hides again.
    if (inFinished) return list(ownerKey, parentId, depth, nodes, true);
    const finished = nodes.filter((node) => node.finished);
    list(
      ownerKey,
      parentId,
      depth,
      nodes.filter((node) => !node.finished),
      false,
    );
    if (finished.length === 0) return;
    const key = `finished:${ownerKey}`;
    // Expand all leaves these closed: they can hold every agent a thread ever ran.
    const expanded = expansion.byKey[key] === true;
    rows.push({
      kind: "finished",
      id: key,
      parentId,
      depth,
      key,
      count: finished.length,
      expanded,
    });
    list(
      key,
      key,
      depth,
      expanded ? finished : finished.filter((node) => openThreadKeys.has(node.key)),
      true,
    );
  };

  level(input.rootKey, input.rootKey, 0, input.nodes, false);
  return rows;
}

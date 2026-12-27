import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadGroupRow } from "@t3tools/client-runtime/state/thread-groups";
import type { ThreadListVariant } from "@t3tools/client-runtime/state/thread-list";
import {
  COLLAPSED_THREAD_TREES,
  isThreadTreeOpen,
  setThreadTreeOpen,
  type ThreadTreeExpansion,
} from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ThreadListRowItem } from "./threadList";

/**
 * The side chats and subagents under an open thread, as one list item: only the items the list
 * renders request their family, and the thread rows keep their own type and size average.
 */
export interface ThreadListTreeItem {
  readonly type: "list-thread-tree";
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly variant: ThreadListVariant;
  readonly grouped: boolean;
  readonly groupColor: ThreadGroupRow["color"];
  readonly groupEnd: boolean;
  readonly groupActive: boolean;
  readonly showTrailingDivider: boolean;
}

export function threadListTreesAreEqual(left: ThreadListTreeItem, right: ThreadListTreeItem) {
  return (
    left.key === right.key &&
    left.variant === right.variant &&
    left.grouped === right.grouped &&
    left.groupColor === right.groupColor &&
    left.groupEnd === right.groupEnd &&
    left.groupActive === right.groupActive &&
    left.showTrailingDivider === right.showTrailingDivider
  );
}

export function useThreadTreeExpansion<A>(select: (expansion: ThreadTreeExpansion) => A): A {
  return useAtomValue(mobilePreferencesAtom, (preferences) =>
    select(
      AsyncResult.isSuccess(preferences)
        ? (preferences.value.threadListTrees ?? COLLAPSED_THREAD_TREES)
        : COLLAPSED_THREAD_TREES,
    ),
  );
}

export function useToggleThreadTree() {
  const savePreferences = useAtomCommand(saveMobilePreferences);
  return (key: string, open: boolean) =>
    void savePreferences({
      transform: (current) => ({
        threadListTrees: setThreadTreeOpen(
          current.threadListTrees ?? COLLAPSED_THREAD_TREES,
          key,
          open,
        ),
      }),
    });
}

const NO_KEYS_ATOM = Atom.make("");

/** Adds a tree item under each open thread that has side chats or subagents. */
export function useThreadListTreeItems(
  items: ReadonlyArray<ThreadListRowItem>,
  enabled: boolean,
): ReadonlyArray<ThreadListRowItem | ThreadListTreeItem> {
  const expansion = useThreadTreeExpansion((value) => value);
  const openKeys = useMemo(
    () =>
      enabled && expansion !== COLLAPSED_THREAD_TREES
        ? items
            .flatMap((item) => {
              if (item.type !== "list-thread") return [];
              const key = scopedThreadKey(item.item.thread.environmentId, item.item.thread.id);
              return isThreadTreeOpen(expansion, key) ? [key] : [];
            })
            .join("\n")
        : "",
    [items, enabled, expansion],
  );
  const treeKeysAtom = useMemo(
    () =>
      openKeys === ""
        ? NO_KEYS_ATOM
        : Atom.make((get) =>
            openKeys
              .split("\n")
              .filter((key) => {
                const ref = parseScopedThreadKey(key);
                return ref !== null && get(environmentThreadShells.hasChildThreadsAtom(ref));
              })
              .join("\n"),
          ),
    [openKeys],
  );
  const treeKeys = useAtomValue(treeKeysAtom);
  return useMemo(() => {
    if (treeKeys === "") return items;
    const keys = new Set(treeKeys.split("\n"));
    return items.flatMap((item): ReadonlyArray<ThreadListRowItem | ThreadListTreeItem> => {
      if (item.type !== "list-thread") return [item];
      const { thread, variant, outline, groupEnd, groupActive } = item.item;
      const key = scopedThreadKey(thread.environmentId, thread.id);
      if (!keys.has(key)) return [item];
      return [
        // The divider goes below the tree.
        item.showTrailingDivider ? { ...item, showTrailingDivider: false } : item,
        {
          type: "list-thread-tree",
          key: `list-thread-tree:${key}`,
          environmentId: thread.environmentId,
          threadId: thread.id,
          variant,
          grouped: outline !== undefined,
          groupColor: outline?.color,
          groupEnd: groupEnd === true,
          groupActive: groupActive === true,
          showTrailingDivider:
            item.showTrailingDivider && (outline === undefined || groupEnd === true),
        },
      ];
    });
  }, [items, treeKeys]);
}

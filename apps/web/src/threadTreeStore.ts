import {
  COLLAPSED_THREAD_TREES,
  isThreadTreeOpen,
  setThreadTreeOpen,
  ThreadTreeExpansion,
} from "@t3tools/client-runtime/state/thread-tree";
import { create } from "zustand";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";

const STORAGE_KEY = "t3code:sidebar:thread-trees";
const read = () => readLocalStorageValue(STORAGE_KEY, COLLAPSED_THREAD_TREES, ThreadTreeExpansion);

/** Which threads list their side chats and subagents in the sidebar, kept on this device. */
export const useThreadTreeStore = create<{ readonly expansion: ThreadTreeExpansion }>(() => ({
  expansion: read(),
}));
if (typeof window !== "undefined") {
  subscribeLocalStorageKey(STORAGE_KEY, () => useThreadTreeStore.setState({ expansion: read() }));
}

export function useThreadTreeOpen(key: string): boolean {
  return useThreadTreeStore((state) => isThreadTreeOpen(state.expansion, key));
}

export function updateThreadTrees(
  update: (expansion: ThreadTreeExpansion) => ThreadTreeExpansion,
): void {
  writeLocalStorageValue(STORAGE_KEY, update, COLLAPSED_THREAD_TREES, ThreadTreeExpansion, {
    keepRejected: true,
  });
}

export function toggleThreadTree(key: string, open: boolean): void {
  updateThreadTrees((expansion) => setThreadTreeOpen(expansion, key, open));
}

import { useAtomValue } from "@effect/atom-react";
import {
  setThreadGroupsCollapsed,
  toggleThreadGroupCollapse,
} from "@t3tools/client-runtime/state/thread-groups";
import type { ThreadListGroupHeading } from "@t3tools/client-runtime/state/thread-list";
import {
  COLLAPSED_THREAD_TREES,
  EXPANDED_THREAD_TREES,
} from "@t3tools/client-runtime/state/thread-tree";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useThreadListShelfPreferences() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  const snoozedShelfExpanded =
    loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const settledShelfExpanded =
    loaded && preferencesResult.value.threadListSettledShelfExpanded === true;
  const workingShelfEnabled = loaded && preferencesResult.value.workingShelfEnabled !== false;
  const workingShelfExpanded =
    loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const boringSidebarEnabled = loaded && preferencesResult.value.boringSidebarEnabled === true;
  const collapsedFolders = loaded
    ? preferencesResult.value.threadListCollapsedProjectFolders
    : null;
  const collapsedProjectFolderKeys = useMemo(
    () => new Set(collapsedFolders ?? []),
    [collapsedFolders],
  );
  const toggledGroups = loaded ? preferencesResult.value.threadListToggledGroups : null;
  const toggledGroupKeys = useMemo(() => new Set(toggledGroups ?? []), [toggledGroups]);

  // Transforms read optimistic state so same-frame presses toggle twice.
  const toggleSnoozedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true,
      }),
    });
  };
  const toggleSettledShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSettledShelfExpanded: current.threadListSettledShelfExpanded !== true,
      }),
    });
  };
  const toggleWorkingShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingShelfExpanded: current.threadListWorkingShelfExpanded !== true,
      }),
    });
  };
  const toggleProjectFolder = (folderKey: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.threadListCollapsedProjectFolders ?? []);
        if (!next.delete(folderKey)) next.add(folderKey);
        return { threadListCollapsedProjectFolders: [...next] };
      },
    });
  };

  const toggleThreadGroup = ({ section, group }: ThreadListGroupHeading) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListToggledGroups: toggleThreadGroupCollapse(
          current.threadListToggledGroups ?? [],
          section,
          group.id,
        ),
      }),
    });
  };

  /** Opens or closes every shelf, thread tree, and the given groups and project folders. */
  const setAllExpanded = (
    expanded: boolean,
    listed: { readonly groupIds: Iterable<string>; readonly folderKeys: ReadonlyArray<string> },
  ) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const folders = new Set(current.threadListCollapsedProjectFolders ?? []);
        for (const key of listed.folderKeys) {
          if (expanded) folders.delete(key);
          else folders.add(key);
        }
        return {
          threadListSettledShelfExpanded: expanded,
          threadListSnoozedShelfExpanded: expanded,
          threadListWorkingShelfExpanded: expanded,
          threadListCollapsedProjectFolders: [...folders],
          threadListToggledGroups: setThreadGroupsCollapsed(
            current.threadListToggledGroups ?? [],
            listed.groupIds,
            !expanded,
          ),
          threadListTrees: expanded ? EXPANDED_THREAD_TREES : COLLAPSED_THREAD_TREES,
        };
      },
    });
  };

  return {
    loaded,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    boringSidebarEnabled,
    collapsedProjectFolderKeys,
    toggledGroupKeys,
    toggleThreadGroup,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleProjectFolder,
    setAllExpanded,
  } as const;
}

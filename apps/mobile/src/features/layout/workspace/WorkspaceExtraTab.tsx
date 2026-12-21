import type { ReactNode } from "react";
import { type NavigationTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";
import { LibraryScreen } from "../../library/LibraryScreen";
import { NeedsYouScreen } from "../../needsYou/NeedsYouScreen";

export function WorkspaceExtraTab(props: {
  readonly tab: Extract<NavigationTab, "usage" | "workflows" | "needsYou" | "library">;
  readonly headerTrailing?: ReactNode;
}) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : props.tab === "needsYou" ? (
        <NeedsYouScreen />
      ) : props.tab === "library" ? (
        <LibraryScreen />
      ) : (
        <UsageRouteScreen workspace headerTrailing={props.headerTrailing} />
      )}
    </>
  );
}

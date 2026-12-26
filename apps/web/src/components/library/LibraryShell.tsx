import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironments } from "~/state/environments";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import type { LibrarySearch } from "./librarySearch";

export type LibraryView = "memory" | "pages" | "skills" | "learning" | "you";

/** The machine whose `~/.claude` is shown: the one in the URL, else the primary one. */
export function useLibraryEnvironment(search: LibrarySearch) {
  const { environments } = useEnvironments();
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const chosen = environments.find((environment) => environment.environmentId === search.env);
  const environmentId: EnvironmentId | null =
    chosen?.environmentId ?? primary ?? environments[0]?.environmentId ?? null;
  return { environmentId, environments };
}

/** The table when a filter or search hides everything there is. */
export function LibraryNoMatches({ onShowAll }: { readonly onShowAll: () => void }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          <T>Nothing matches</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>No entry fits this filter and search.</T>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" size="sm" onClick={onShowAll}>
          <T context="clears the library's filter and search">Show everything</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export interface LibraryChip {
  readonly key: string;
  readonly label: ReactNode;
}

export function LibraryShell({
  view,
  search,
  environmentId,
  environments,
  chips,
  filter,
  onSearchChange,
  table,
  detail,
  actions,
}: {
  readonly view: LibraryView;
  readonly search: LibrarySearch;
  readonly environmentId: EnvironmentId | null;
  readonly environments: ReturnType<typeof useLibraryEnvironment>["environments"];
  readonly chips: ReadonlyArray<LibraryChip>;
  readonly filter: string;
  readonly onSearchChange: (patch: Partial<LibrarySearch>) => void;
  readonly table: ReactNode;
  readonly detail: ReactNode;
  /** The page's own buttons, at the end of the search row. */
  readonly actions?: ReactNode;
}) {
  const gt = useGT();
  const pages = [
    {
      view: "memory",
      to: "/library/memory",
      label: <T context="page title, what tare has learned">Memory</T>,
    },
    {
      view: "pages",
      to: "/library/pages",
      label: (
        <T context="page title, tare's memory as one readable page per project and tool">Pages</T>
      ),
    },
    {
      view: "skills",
      to: "/library/skills",
      label: <T context="page title, Claude Code skills and agents">Skills</T>,
    },
    {
      view: "learning",
      to: "/library/learning",
      label: <T context="page title, what tare's learner did and left to decide">Learning</T>,
    },
    {
      view: "you",
      to: "/library/you",
      label: (
        <T context="page title, what tare has learned about the developer across all projects">
          You
        </T>
      ),
    },
  ] as const;
  return (
    <SidebarInset
      {...workspaceAreaProps("library", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Library breadcrumb`}>
            <WorkspaceBreadcrumbItem>
              <T context="sidebar section holding tare's memory and skills">Library</T>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{pages.find((page) => page.view === view)?.label}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            {environments.length > 1 && environmentId !== null ? (
              <Select
                value={environmentId}
                onValueChange={(next) => {
                  if (typeof next === "string") onSearchChange({ env: next, item: undefined });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Machine`}>
                  <SelectValue>
                    {environments.find((e) => e.environmentId === environmentId)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {environments.map((environment) => (
                    <SelectItem key={environment.environmentId} value={environment.environmentId}>
                      {environment.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            {pages
              .filter((page) => page.view !== view)
              .map((page) => (
                <Link
                  key={page.view}
                  to={page.to}
                  search={search.env ? { env: search.env } : {}}
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {page.label}
                </Link>
              ))}
          </div>
        </WorkspacePageHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 px-6 pt-2 pb-6">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              className="w-64"
              size="sm"
              type="search"
              autoFocus={search.open === "search"}
              value={search.q ?? ""}
              aria-label={gt`Search`}
              placeholder={gt`Search`}
              onChange={(event) => onSearchChange({ q: event.target.value || undefined })}
            />
            <ToggleGroup
              aria-label={gt`Filter`}
              value={[filter]}
              onValueChange={(next) => {
                const value = next[0];
                if (typeof value === "string") {
                  onSearchChange({ filter: value === "all" ? undefined : value });
                }
              }}
            >
              {chips.map((chip) => (
                <Toggle key={chip.key} value={chip.key}>
                  {chip.label}
                </Toggle>
              ))}
            </ToggleGroup>
            {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
          </div>
          <div className="flex min-h-0 flex-1 gap-5">
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">{table}</div>
            {detail === null ? null : (
              <aside className="min-h-0 w-80 shrink-0 overflow-y-auto rounded-xl bg-muted/40 p-4">
                {detail}
              </aside>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

import { useAtomValue } from "@effect/atom-react";
import { groupNeedsYouDecisions } from "@t3tools/client-runtime/state/needs-you";
import { T, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { needsYou, needsYouToday } from "../../state/needsYou";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { NeedsYouDecisionGroupSection, NeedsYouRow } from "./NeedsYouRow";
import { NEEDS_YOU_LIST_IDS, NeedsYouPills, NeedsYouTodaySections } from "./NeedsYouToday";
import { OutsideSessionsSection } from "./OutsideSessions";

export function NeedsYouPage() {
  const gt = useGT();
  // Mounted only here: it loads the detail of each waiting conversation for its question.
  const entries = useAtomValue(needsYou.entriesAtom);
  const decisions = useAtomValue(needsYou.decisionsAtom);
  const today = useAtomValue(needsYouToday.todayAtom);
  const empty = entries.length === 0 && decisions.length === 0;
  const quiet = today.working.length === 0 && today.doneCount === 0;
  return (
    <SidebarInset
      {...workspaceAreaProps("needs-you", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Needs you breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page name">Needs you</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer className="min-h-full gap-6">
            {empty && quiet ? null : (
              <NeedsYouPills waiting={entries.length + decisions.length} today={today} />
            )}
            {empty && !quiet ? (
              <p className="text-sm text-muted-foreground">
                <T>Nothing needs you</T>
              </p>
            ) : empty ? (
              <Empty>
                <EmptyMedia variant="icon">
                  <InboxIcon />
                </EmptyMedia>
                <EmptyHeader>
                  <EmptyTitle>
                    <T>Nothing needs you</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>
                      Questions and requests from your conversations show here, most urgent first.
                    </T>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
                <p
                  id={NEEDS_YOU_LIST_IDS.waiting}
                  className="scroll-mt-4 text-sm text-muted-foreground"
                >
                  <T>
                    Conversations waiting on an answer come first; memory and skill decisions after.
                  </T>
                </p>
                {entries.length > 0 ? (
                  <section aria-labelledby="needs-you-conversations" className="flex flex-col">
                    <h2
                      id="needs-you-conversations"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      <T context="section heading, conversations waiting on the user">
                        Conversations
                      </T>
                    </h2>
                    <ul>
                      {entries.map((entry) => (
                        <NeedsYouRow key={entry.key} entry={entry} />
                      ))}
                    </ul>
                  </section>
                ) : null}
                <section aria-labelledby="needs-you-decisions" className="flex flex-col">
                  <h2
                    id="needs-you-decisions"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    <T context="section heading, memory and skill decisions">To decide</T>
                  </h2>
                  {decisions.length > 0 ? (
                    <ul>
                      {groupNeedsYouDecisions(decisions).map((group) => (
                        <NeedsYouDecisionGroupSection key={group.key} group={group} />
                      ))}
                    </ul>
                  ) : (
                    <p className="py-3 text-sm text-muted-foreground">
                      <T>Memory proposals and skill drafts will show here.</T>
                    </p>
                  )}
                </section>
              </>
            )}
            <NeedsYouTodaySections today={today} />
            <OutsideSessionsSection />
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}

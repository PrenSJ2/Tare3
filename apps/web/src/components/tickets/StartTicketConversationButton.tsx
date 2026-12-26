import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type IssueDetail } from "@t3tools/contracts/issue";
import { useRouter } from "@tanstack/react-router";
import { MessageSquarePlusIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { useEnvironmentScope } from "~/state/session";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { startTicketConversation } from "./ticketActions";

/** The issue panel's way into a new conversation on the issue it shows. */
export function StartTicketConversationButton(props: {
  environmentId: EnvironmentId;
  issue: Pick<
    IssueDetail,
    "projectId" | "tracker" | "host" | "scope" | "key" | "url" | "displayKey" | "title" | "state"
  >;
}) {
  const gt = useGT();
  const router = useRouter();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  if (!canOperate) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Start a conversation on ${{ ticket: props.issue.displayKey }}`}
          onClick={() =>
            void startTicketConversation({
              router,
              environmentId: props.environmentId,
              ticket: props.issue,
            })
          }
        />
      }
      label={<T>Start a conversation</T>}
    >
      <MessageSquarePlusIcon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

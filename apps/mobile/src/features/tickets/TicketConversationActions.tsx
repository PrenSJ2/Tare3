import { useNavigation } from "@react-navigation/native";
import { ticketNextState } from "@t3tools/client-runtime/state/tickets";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { type IssueDetail, type IssueState } from "@t3tools/contracts/issue";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { useProject } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { startTicketConversation } from "./ticketActions";

/**
 * A ticket's way into work: a new conversation seeded with its brief, and a move to the next
 * column of the board. Hidden where the device may do neither.
 */
export function TicketConversationActions(props: {
  readonly environmentId: string;
  readonly issue: IssueDetail;
  /** The states the ticket may move to; empty when this device may not move it. */
  readonly states: ReadonlyArray<IssueState>;
  readonly moving: boolean;
  readonly onMove: (state: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { issue } = props;
  const environmentId = EnvironmentId.make(props.environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const project = useProject({ environmentId, projectId: ProjectId.make(issue.projectId) });
  const [starting, setStarting] = useState(false);
  const next = ticketNextState(issue.state, props.states);
  if (!canOperate && next === null) return null;
  const start = async () => {
    if (starting) return;
    setStarting(true);
    await startTicketConversation({
      navigation,
      messages: m,
      environmentId,
      projectTitle: project?.title ?? issue.scope,
      ticket: issue,
    });
    setStarting(false);
  };
  return (
    <View className="gap-2">
      {canOperate ? (
        <Button
          fullWidth
          tone="primary"
          icon="plus.bubble"
          label={gt`New conversation on ${{ ticket: issue.displayKey }}`}
          loading={starting}
          disabled={starting}
          onPress={() => void start()}
        />
      ) : null}
      {next !== null ? (
        <Button
          fullWidth
          tone="secondary"
          label={gt`Move to ${{ state: next }}`}
          loading={props.moving}
          disabled={props.moving}
          onPress={() => props.onMove(next)}
        />
      ) : null}
    </View>
  );
}

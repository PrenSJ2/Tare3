import { ticketNextState } from "@t3tools/client-runtime/state/tickets";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IssueDetail, IssueState } from "@t3tools/contracts/issue";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { startTicketConversation } from "./ticketActions.ts";

/**
 * A ticket's way into work: a new conversation seeded with its brief, and a move to the next
 * column of the board. Hidden where the device may do neither.
 */
export function TicketConversationActions(props: {
  readonly environmentId: EnvironmentId;
  readonly issue: IssueDetail;
  /** The states the ticket may move to; empty when this device may not move it. */
  readonly states: ReadonlyArray<IssueState>;
  readonly moving: boolean;
  readonly onMove: (state: string) => void;
}) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { issue, environmentId } = props;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [starting, setStarting] = useState(false);
  const next = ticketNextState(issue.state, props.states);
  if (!canOperate && next === null) return null;
  const start = async () => {
    if (starting) return;
    setStarting(true);
    await startTicketConversation({ navigation, environmentId, ticket: issue });
    setStarting(false);
  };
  return (
    <View layout={{ gap: 8, paddingBottom: 16 }}>
      {canOperate ? (
        <Button
          fullWidth
          tone="primary"
          icon="plus.bubble"
          label={m(msg`New conversation on ${{ ticket: issue.displayKey }}`)}
          disabled={starting}
          onPress={() => void start()}
        />
      ) : null}
      {next !== null ? (
        <Button
          fullWidth
          tone="secondary"
          label={m(msg`Move to ${{ state: next }}`)}
          disabled={props.moving}
          onPress={() => props.onMove(next)}
        />
      ) : null}
    </View>
  );
}

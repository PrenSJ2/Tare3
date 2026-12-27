import type { WatchTalkRequest } from "@t3tools/client-runtime/state/watch-talk";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";

import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";

export type SpokenMessage = Extract<WatchTalkRequest, { readonly kind: "talk" }>;

/**
 * What was said, as the message the phone queues. Its ids come from the watch's own, so one
 * delivered twice is one command to the server. It names no permission mode, so the
 * conversation's own applies.
 */
export function watchTalkMessage(
  { id, thread, text }: SpokenMessage,
  input: {
    /** The conversation has an approval or question open. */
    readonly awaitsUser: boolean;
    readonly followUpBehavior: FollowUpBehavior;
    readonly createdAt: string;
  },
): QueuedThreadMessage {
  return {
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    messageId: MessageId.make(id),
    commandId: CommandId.make(`watch:${id}`),
    text,
    attachments: [],
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    // Steering could end a turn that waits on an answer, so the message waits for the next one.
    dispatchMode: input.awaitsUser || input.followUpBehavior === "queue" ? "queue" : "auto",
    createdAt: input.createdAt,
  };
}

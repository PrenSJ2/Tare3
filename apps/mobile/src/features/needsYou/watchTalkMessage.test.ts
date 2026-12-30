import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { resolveQueuedThreadSettings } from "../../state/thread-outbox-model";
import { watchTalkMessage } from "./watchTalkMessage";

const spoken = {
  id: "turn-1",
  thread: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") },
  conversationId: "talk:c",
  kind: "talk" as const,
  text: "Run the tests",
};
const input = {
  awaitsUser: false,
  followUpBehavior: "steer" as const,
  createdAt: "2026-12-21T10:00:00.000Z",
};

it("is the same command each time it is delivered, in the conversation's own modes", () => {
  const first = watchTalkMessage(spoken, input);
  const again = watchTalkMessage(spoken, { ...input, createdAt: "2026-12-21T10:05:00.000Z" });
  expect([again.commandId, again.messageId]).toEqual([first.commandId, first.messageId]);
  expect(first).toMatchObject({ text: "Run the tests", dispatchMode: "auto" });
  const planning = {
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "approval-required" as const,
    interactionMode: "plan" as const,
  };
  expect(resolveQueuedThreadSettings(first, planning)).toMatchObject({
    runtimeMode: "approval-required",
    interactionMode: "plan",
  });
});

it("waits behind a turn that has an approval open instead of steering it", () => {
  expect(watchTalkMessage(spoken, { ...input, awaitsUser: true }).dispatchMode).toBe("queue");
});

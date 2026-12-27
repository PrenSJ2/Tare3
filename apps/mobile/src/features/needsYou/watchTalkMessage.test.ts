import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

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

it("is the same command each time it is delivered, in the conversation's own permission mode", () => {
  const first = watchTalkMessage(spoken, input);
  const again = watchTalkMessage(spoken, { ...input, createdAt: "2026-12-21T10:05:00.000Z" });
  expect([again.commandId, again.messageId]).toEqual([first.commandId, first.messageId]);
  expect(first).toMatchObject({ text: "Run the tests", dispatchMode: "auto" });
  expect(first.runtimeMode).toBeUndefined();
});

it("waits behind a turn that has an approval open instead of steering it", () => {
  expect(watchTalkMessage(spoken, { ...input, awaitsUser: true }).dispatchMode).toBe("queue");
});

import { ORCHESTRATOR_THREAD_TAG } from "@t3tools/client-runtime/state/tickets";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedProjectRef } from "@t3tools/contracts/environment";
import { ThreadTag } from "@t3tools/contracts/threadTags";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";

import { slotMarkedDrafts } from "./ticketActions";

const projectRef: ScopedProjectRef = {
  environmentId: EnvironmentId.make("environment-local"),
  projectId: ProjectId.make("project-1"),
};
const logicalKey = scopedProjectKey(projectRef);
const orchestratorDraftId = DraftId.make("draft-orchestrator");
const orchestratorThreadId = ThreadId.make("thread-orchestrator");

const orchestratorMark = {
  environmentId: projectRef.environmentId,
  projectId: projectRef.projectId,
  threadId: orchestratorThreadId,
  draftId: orchestratorDraftId,
  createdAt: "2026-12-01T00:00:00.000Z",
  tag: ThreadTag.make(ORCHESTRATOR_THREAD_TAG),
};

describe("slotMarkedDrafts", () => {
  beforeEach(() => {
    useComposerDraftStore.setState({
      draftsByThreadKey: {},
      draftThreadsByThreadKey: {},
      logicalProjectDraftThreadKeyByLogicalProjectKey: {},
      promotedDraftRedirects: {},
    });
  });

  it("moves an orchestrator draft made before slots out of the project's ordinary draft", () => {
    // Before slots, the orchestrator's empty draft was the project's ordinary draft.
    useComposerDraftStore
      .getState()
      .setLogicalProjectDraftThreadId(logicalKey, projectRef, orchestratorDraftId, {
        threadId: orchestratorThreadId,
      });

    slotMarkedDrafts([orchestratorMark]);

    const store = useComposerDraftStore.getState();
    expect(store.getDraftSessionByLogicalProjectKey(logicalKey)).toBeNull();
    expect(
      store.getDraftSessionByLogicalProjectKey(logicalKey, undefined, "tare:orchestrator")?.draftId,
    ).toBe(orchestratorDraftId);
  });

  it("leaves a slot another draft holds, and an ordinary draft without a mark", () => {
    const ordinaryDraftId = DraftId.make("draft-ordinary");
    const slottedDraftId = DraftId.make("draft-slotted");
    const store = useComposerDraftStore.getState();
    store.setLogicalProjectDraftThreadId(logicalKey, projectRef, slottedDraftId, {
      threadId: ThreadId.make("thread-slotted"),
      slot: "tare:orchestrator",
    });
    store.setLogicalProjectDraftThreadId(logicalKey, projectRef, ordinaryDraftId, {
      threadId: ThreadId.make("thread-ordinary"),
    });
    store.setLogicalProjectDraftThreadId(logicalKey, projectRef, orchestratorDraftId, {
      threadId: orchestratorThreadId,
    });

    slotMarkedDrafts([orchestratorMark]);

    const next = useComposerDraftStore.getState();
    expect(next.getDraftSessionByLogicalProjectKey(logicalKey)?.draftId).toBe(orchestratorDraftId);
    expect(
      next.getDraftSessionByLogicalProjectKey(logicalKey, undefined, "tare:orchestrator")?.draftId,
    ).toBe(slottedDraftId);
  });
});

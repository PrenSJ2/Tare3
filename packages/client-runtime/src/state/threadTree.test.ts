import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../environment/scoped.ts";
import { presentThreadShell } from "./models.ts";
import { v2Now, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  COLLAPSED_THREAD_TREES,
  EXPANDED_THREAD_TREES,
  isThreadTreeOpen,
  openSideChats,
  setThreadTreeOpen,
  type ThreadTreeExpansion,
  threadTree,
  threadTreeRows,
} from "./threadTree.ts";

const environmentId = EnvironmentId.make("environment-v2");
const keyOf = (id: string) => scopedThreadKey({ environmentId, threadId: ThreadId.make(id) });

const child = (
  id: string,
  parent: string,
  minute: number,
  is: { settled?: boolean; sideChat?: boolean; working?: boolean } = {},
) =>
  presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    title: id,
    createdAt: DateTime.add(v2Now, { minutes: minute }),
    settledOverride: is.settled ? "settled" : null,
    activityRunStatus: is.working ? "running" : null,
    lineage: {
      rootThreadId: ThreadId.make("root"),
      parentThreadId: ThreadId.make(parent),
      relationshipToParent: is.sideChat ? "fork" : "subagent",
      ...(is.sideChat ? { sideChat: true } : {}),
    },
  });

const family = [
  child("chat", "root", 1, { sideChat: true }),
  child("settled chat", "root", 2, { sideChat: true, settled: true }),
  child("agent", "root", 3, { working: true, settled: true }),
  child("lead", "root", 4),
  child("lead's agent", "lead", 5, { working: true }),
  child("done", "root", 6),
  child("done's agent", "done", 7),
  child("done's chat", "done's agent", 8, { sideChat: true, settled: true }),
  child("elsewhere", "other", 9),
];

const lines = (
  shells: typeof family,
  expansion: ThreadTreeExpansion,
  options: { open?: string; pages?: ReadonlyMap<string, number> } = {},
) =>
  threadTreeRows({
    rootKey: keyOf("root"),
    nodes: threadTree(keyOf("root"), shells),
    expansion,
    pages: options.pages ?? new Map(),
    openThreadKeys: new Set(options.open === undefined ? [] : [keyOf(options.open)]),
  }).map((row) => {
    const text =
      row.kind === "thread"
        ? `${row.shell.title}${row.hiddenCount > 0 ? ` (${row.hiddenCount})` : ""}`
        : `${row.count} ${row.kind}`;
    return `${"  ".repeat(row.depth)}${text}`;
  });

it("lists side chats first and keeps children behind a count once all under them is finished", () => {
  expect(lines(family, COLLAPSED_THREAD_TREES)).toEqual([
    "chat",
    "lead (1)",
    "agent",
    "2 finished",
  ]);
  const finished = `finished:${keyOf("root")}`;
  const opened = setThreadTreeOpen(EXPANDED_THREAD_TREES, finished, true);
  expect(lines(family, opened)).toEqual([
    "chat",
    "lead",
    "  lead's agent",
    "agent",
    "2 finished",
    "settled chat",
    "done",
    "  done's agent",
    "    done's chat",
  ]);
  // The thread on screen keeps its row in a closed list.
  expect(lines(family, COLLAPSED_THREAD_TREES, { open: "done" }).slice(-2)).toEqual([
    "2 finished",
    "done",
  ]);
});

it("shows a long list in steps", () => {
  const many = Array.from({ length: 24 }, (_, index) =>
    child(`agent ${index}`, "root", index, { working: true }),
  );
  expect(lines(many, COLLAPSED_THREAD_TREES).slice(9)).toEqual(["agent 14", "10 more"]);
  const pages = new Map([[keyOf("root"), 1]]);
  expect(lines(many, COLLAPSED_THREAD_TREES, { pages }).slice(19)).toEqual(["agent 4", "4 more"]);
  expect(lines(many, COLLAPSED_THREAD_TREES, { open: "agent 0" }).slice(10)).toEqual([
    "agent 0",
    "10 more",
  ]);
});

it("finds open side chats at any depth, and ends on threads that name each other as parent", () => {
  const nested = child("nested chat", "done's agent", 10, { sideChat: true });
  const nodes = threadTree(keyOf("root"), [...family, nested]);
  expect(openSideChats(nodes).map((shell) => shell.title)).toEqual(["chat", "nested chat"]);
  expect(threadTree(keyOf("a"), [child("b", "a", 1), child("a", "b", 2)])).toHaveLength(1);
});

it("lets a thread's own choice outlast Expand all until the next Expand or Collapse all", () => {
  const closed = setThreadTreeOpen(EXPANDED_THREAD_TREES, "a", false);
  expect([isThreadTreeOpen(closed, "a"), isThreadTreeOpen(closed, "b")]).toEqual([false, true]);
  let many = COLLAPSED_THREAD_TREES;
  for (let index = 0; index < 250; index += 1) many = setThreadTreeOpen(many, `k${index}`, true);
  expect(Object.keys(many.byKey)).toHaveLength(200);
  expect(isThreadTreeOpen(many, "k249")).toBe(true);
});

/**
 * A conversation as tare's supervisor reads one: what the agent was told, what it said and what it
 * ran, in order. Built from turn items, so it reads the same whichever provider ran the turn.
 */
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  toolCallLine,
  toolResultLine,
  withToolResult,
  type Turn,
} from "@t3tools/tare-supervisor/conversation";
import { parseShellComposerCommand } from "@t3tools/shared/composerTrigger";
import * as DateTime from "effect/DateTime";

const settled = (item: OrchestrationV2TurnItem) =>
  item.status === "completed" || item.status === "failed";

const tool = (
  item: OrchestrationV2TurnItem,
  name: string | null,
  input: unknown,
  result?: { readonly output: unknown; readonly failed: boolean },
): Turn => {
  const call = toolCallLine(name, input);
  return {
    role: "TOOL",
    text:
      result === undefined || !settled(item)
        ? call
        : withToolResult(call, toolResultLine(result.output ?? "", result.failed)),
    at: DateTime.formatIso(item.updatedAt),
  };
};

function turnOf(item: OrchestrationV2TurnItem): Turn | null {
  const failed = item.status === "failed";
  switch (item.type) {
    case "user_message":
      // Everything the agent was told counts, a carry-on included: the idle guard asks whether
      // it ran a tool since it was last told something.
      return item.idleCompaction !== undefined || item.text.trim() === ""
        ? null
        : { role: "DEVELOPER", text: item.text.trim(), at: DateTime.formatIso(item.updatedAt) };
    case "assistant_message":
      return item.streaming || item.text.trim() === ""
        ? null
        : { role: "ASSISTANT", text: item.text.trim(), at: DateTime.formatIso(item.updatedAt) };
    case "command_execution":
      return tool(
        item,
        "Bash",
        { command: item.input },
        {
          output: item.output,
          failed: failed || item.outputIndicatesFailure === true || (item.exitCode ?? 0) !== 0,
        },
      );
    case "file_change":
      return tool(item, "Edit", { file_path: item.fileName }, { output: "", failed });
    case "file_search":
      return tool(item, "Grep", { pattern: item.pattern ?? "" });
    case "web_search":
      return tool(item, "WebSearch", { pattern: (item.patterns ?? []).join(" ") });
    case "subagent":
      return tool(item, "Agent", { description: item.prompt }, { output: item.result, failed });
    case "dynamic_tool":
      return tool(item, item.toolName, item.input, {
        output:
          typeof item.output === "string" || item.output === undefined
            ? item.output
            : JSON.stringify(item.output),
        failed,
      });
    default:
      return null;
  }
}

/** `items` in any order; the turns come back oldest first. */
export const threadTurns = (items: ReadonlyArray<OrchestrationV2TurnItem>): Turn[] =>
  items
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .flatMap((item) => turnOf(item) ?? []);

/** Whether the developer wrote any of what `items` were told, as against tare or another agent. */
export const developerTyped = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  items.some((item) => item.type === "user_message" && item.createdBy === "user");

/** Whether the run was a `! command` the developer ran themselves, with no agent turn. */
export const ranShellCommand = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  items.some(
    (item) =>
      item.type === "user_message" &&
      item.createdBy === "user" &&
      parseShellComposerCommand(item.text) !== null,
  );

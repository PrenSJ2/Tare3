/** Which capabilities are never shelved (`buckets.is_pinned`). Nothing else may decide this. */

const PINNED: ReadonlySet<string> = new Set(["agent-browser", "claude-api", "tare"]);
const PINNED_PREFIXES = ["superpowers"];

/**
 * A plugin skill's node carries only its leaf name, so a pinned plugin is recognised by the parts
 * of its id. The parts are tested one by one: a capability whose own name merely contains a
 * pinned word is not pinned.
 */
export const isPinned = (name: string, nodeId: string) =>
  PINNED.has(name) ||
  nodeId.split(/[:@]/).some((part) => PINNED_PREFIXES.some((prefix) => part.startsWith(prefix)));

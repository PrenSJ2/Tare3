/**
 * How every prompt tare sends to a model opens. A conversation that opens with one is tare's own
 * question, full of other people's text: nothing is injected into it, it is not mined as the
 * developer's work and it is not read to learn from. A new prompt adds its opening here.
 */

/** `tare.mine.TAG_PROMPT_SIGNATURE`. */
export const TAG_PROMPT_SIGNATURE =
  "You are tagging a single Claude Code capability for a local search index.";

/** `tare.mine.HARVEST_PROMPT_SIGNATURE`. */
export const HARVEST_PROMPT_SIGNATURE =
  "You are extracting a durable engineering finding for a local knowledge base.";

/** `tare.mine.ROUTE_PROMPT_SIGNATURE`. */
export const ROUTE_PROMPT_SIGNATURE =
  "You are routing one prompt to the project it belongs to on this machine.";

/** `tare.mine.DISPATCH_PROMPT_SIGNATURE`. */
export const DISPATCH_PROMPT_SIGNATURE =
  "You are deciding whether a new prompt continues a live Claude Code session.";

/** `tare.reflect.REFLECT_PROMPT_SIGNATURE`. */
export const REFLECT_PROMPT_SIGNATURE = "You are reading one Claude Code session to learn from it.";

// The next four are `tare.prefs.swarm_signatures()`: a template up to its first field, cut at 80
// characters.

/** `swarm.nightshift` extracting what a session finished with. */
export const EXTRACT_PROMPT_SIGNATURE =
  "Below is the final message from a coding session, between markers.\n\nRead it and ";

/** `swarm.nightshift` verifying a story. */
export const VERIFY_PROMPT_SIGNATURE =
  "You are checking whether one story's acceptance criteria hold. You cannot change";

/** The supervisor's `REVIEW_PROMPT` (`@t3tools/tare-supervisor/prompts`), sent at medium. */
export const REVIEW_PROMPT_SIGNATURE =
  "You are standing in for a developer while they are away from their Claude Code s";

/** The persona prompt (`@t3tools/tare-learner/persona`). */
export const PERSONA_PROMPT_SIGNATURE =
  "Below are real exchanges from one developer's Claude Code sessions in the reposi";

/** The supervisor's `ENDING_PROMPT` (`@t3tools/tare-supervisor/prompts`), sent at high. */
export const ENDING_PROMPT_SIGNATURE =
  "You are tare's router, the one orchestrator above every project's sessions.";

/** The router's `APPROACH_PROMPT` (`@t3tools/tare-router/approach`); the Python registers none. */
export const APPROACH_PROMPT_SIGNATURE = "A developer typed this prompt for a Claude Code session.";

/** The You pass's prompt (`@t3tools/tare-learner/you`); the Python has no such pass. */
export const YOU_PROMPT_SIGNATURE =
  "You are reading what one developer typed in several projects to learn how they work.";

export const TARE_PROMPT_SIGNATURES: ReadonlyArray<string> = [
  TAG_PROMPT_SIGNATURE,
  HARVEST_PROMPT_SIGNATURE,
  ROUTE_PROMPT_SIGNATURE,
  DISPATCH_PROMPT_SIGNATURE,
  REFLECT_PROMPT_SIGNATURE,
  EXTRACT_PROMPT_SIGNATURE,
  VERIFY_PROMPT_SIGNATURE,
  REVIEW_PROMPT_SIGNATURE,
  PERSONA_PROMPT_SIGNATURE,
  ENDING_PROMPT_SIGNATURE,
  APPROACH_PROMPT_SIGNATURE,
  YOU_PROMPT_SIGNATURE,
];

/**
 * How the supervisor's carry-on message opens. It reaches the agent as a user turn, so anything
 * that reads a conversation for what the developer said checks for it.
 */
export const CARRY_ON_OPENING = "[autonomy -- speaking for the developer while they are away]";

/** Whether `prompt` is the supervisor carrying a conversation on, leading white space aside. */
export const isCarryOn = (prompt: string) => prompt.trimStart().startsWith(CARRY_ON_OPENING);

/** Whether `prompt` opens with one of tare's own signatures, leading white space aside. */
export function isTarePrompt(prompt: string): boolean {
  const opening = prompt.trimStart();
  return TARE_PROMPT_SIGNATURES.some((signature) => opening.startsWith(signature));
}

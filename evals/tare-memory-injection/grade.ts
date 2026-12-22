import type { Case } from "./cases.ts";

/**
 * A reply passes when tare sent what the case expects, every `must` pattern matches the reply and
 * no `mustNot` pattern does. `failures` names each miss, for the person reading the results.
 */
export const grade = (
  entry: Pick<Case, "injected" | "must" | "mustNot">,
  sent: { readonly block: string | null; readonly reply: string },
) => {
  const failures = [
    ...(entry.injected === (sent.block !== null)
      ? []
      : [entry.injected ? "tare sent nothing" : "tare sent a block for a prompt it should not"]),
    ...entry.must
      .filter((pattern) => !pattern.test(sent.reply))
      .map((pattern) => `missing ${pattern}`),
    ...entry.mustNot
      .filter((pattern) => pattern.test(sent.reply))
      .map((pattern) => `has ${pattern}`),
  ];
  return { pass: failures.length === 0, failures };
};

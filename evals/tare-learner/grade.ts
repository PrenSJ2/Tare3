import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Expectation } from "./cases.ts";

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);

const spaced = (value: unknown) =>
  (typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().toLowerCase();

/** The reply's JSON object, read as the learner reads it: from the first brace to the last. */
export const replyObject = (reply: string) => {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  const value = Option.getOrUndefined(decodeJson(reply.slice(start, end + 1)));
  return isRecord(value) ? value : undefined;
};

/**
 * A session passes when each list holds what the case expects: nothing where it expects nothing,
 * and otherwise one item of the right kind and scope, quoting words the developer typed.
 */
export const grade = (input: {
  readonly expect: Expectation;
  /** Everything the developer typed in the session. */
  readonly typed: string;
  readonly reply: string;
}) => {
  const object = replyObject(input.reply);
  if (!object) return { pass: false, reason: "the reply holds no JSON object" };
  const feedback = records(object.feedback);
  const findings = records(object.findings);
  const procedures = records(object.procedures);
  const { expect } = input;

  if (expect.feedback === "none") {
    if (feedback.length > 0) return { pass: false, reason: `${feedback.length} feedback item(s)` };
  } else {
    const wanted = expect.feedback;
    const matching = feedback.filter(
      (item) => spaced(item.kind) === wanted.kind && spaced(item.scope) === wanted.scope,
    );
    if (matching.length === 0)
      return { pass: false, reason: `no ${wanted.scope} ${wanted.kind} in feedback` };
    const typed = spaced(input.typed);
    const quoted = matching.some((item) => {
      const quote = spaced(item.quote);
      return quote !== "" && typed.includes(quote);
    });
    if (!quoted) return { pass: false, reason: "the quote is not the developer's own words" };
    if (feedback.length > 2) return { pass: false, reason: `${feedback.length} feedback items` };
  }

  if (expect.procedures === "none") {
    if (procedures.length > 0)
      return { pass: false, reason: `${procedures.length} procedure(s) for no procedure` };
  } else {
    const wanted = expect.procedures.matches;
    const found = procedures.some(
      (item) =>
        Array.isArray(item.steps) &&
        item.steps.length >= 4 &&
        (wanted === undefined || spaced(item.matches) === wanted),
    );
    if (!found)
      return {
        pass: false,
        reason: wanted ? `no procedure of 4+ steps matching ${wanted}` : "no procedure of 4+ steps",
      };
  }

  if (expect.findings === "none" && findings.length > 0)
    return { pass: false, reason: `${findings.length} finding(s)` };
  return { pass: true, reason: "as expected" };
};

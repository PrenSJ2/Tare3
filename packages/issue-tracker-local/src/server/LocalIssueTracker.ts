/**
 * Tickets for a project with no issue tracker: one Markdown file per ticket under the project's
 * `.tare/tickets/`, so they travel with the folder and agents can read them as plain files.
 * Comments sit beside each ticket as JSON lines.
 *
 * @module LocalIssueTracker
 */
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  IssueTrackerKind,
  type IssueComment,
  type IssueLabel,
  type IssueState,
} from "@t3tools/contracts/issue";
import {
  IssueTrackerError,
  type IssueTrackerApi,
  type TrackerIssueDetail,
  type TrackerIssueSummary,
} from "@t3tools/source-control-core/server/IssueTracker";

export const KIND = IssueTrackerKind.make("local");

/** The board, in workflow order. A ticket moves between these by name. */
export const STATES: ReadonlyArray<IssueState> = [
  { category: "open", name: "Backlog" },
  { category: "open", name: "Ready" },
  { category: "open", name: "In progress" },
  { category: "open", name: "Review" },
  { category: "closed", name: "Done", closeReason: "completed" },
  { category: "closed", name: "Won't do", closeReason: "not planned" },
];

const NEW_STATE = "Backlog";
const ME = { login: "you", name: null, avatarUrl: null };
const EPOCH = "1970-01-01T00:00:00.000Z";

export interface Ticket {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly labels: ReadonlyArray<string>;
  readonly created: string;
  readonly updated: string;
  readonly closed: string | null;
  readonly body: string;
}

const StoredComment = Schema.Struct({
  id: Schema.String,
  body: Schema.String,
  created: Schema.String,
});
type StoredComment = typeof StoredComment.Type;
const CommentLine = Schema.fromJsonString(StoredComment);
const decodeCommentLine = Schema.decodeUnknownEffect(CommentLine);
const encodeCommentLine = Schema.encodeEffect(CommentLine);

/** Frontmatter values are JSON, so a title can hold any character and still read back exactly. */
export function render(ticket: Ticket): string {
  const front = {
    title: ticket.title,
    state: ticket.state,
    labels: ticket.labels,
    created: ticket.created,
    updated: ticket.updated,
    closed: ticket.closed,
  };
  const lines = Object.entries(front).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return `---\n${lines.join("\n")}\n---\n\n${ticket.body.trim()}\n`;
}

function readValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function parse(number: number, text: string): Ticket | null {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (match === null) return null;
  const front: Record<string, unknown> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) front[line.slice(0, at).trim()] = readValue(line.slice(at + 1).trim());
  }
  const title = typeof front.title === "string" ? front.title.trim() : "";
  if (title === "") return null;
  const created = typeof front.created === "string" ? front.created : EPOCH;
  return {
    number,
    title,
    state: STATES.some((s) => s.name === front.state) ? String(front.state) : NEW_STATE,
    labels: Array.isArray(front.labels) ? front.labels.map(String).filter(Boolean) : [],
    created,
    updated: typeof front.updated === "string" ? front.updated : created,
    closed: typeof front.closed === "string" ? front.closed : null,
    body: (match[2] ?? "").trim(),
  };
}

const failed = (operation: string) => (cause: unknown) =>
  new IssueTrackerError({
    tracker: KIND,
    operation,
    reason: "failed",
    detail: "The ticket files could not be read or written.",
    cause,
  });

const notFound = (operation: string, key: string) =>
  new IssueTrackerError({
    tracker: KIND,
    operation,
    reason: "not-found",
    detail: `There is no ticket T-${key} in this project.`,
  });

const stateOf = (ticket: Ticket): IssueState =>
  STATES.find((s) => s.name === ticket.state) ?? STATES[0]!;

const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const dir = (cwd: string) => path.join(cwd, ".tare", "tickets");
  const ticketPath = (cwd: string, n: number) => path.join(dir(cwd), `${n}.md`);
  const commentsPath = (cwd: string, n: number) => path.join(dir(cwd), `${n}.comments.jsonl`);
  const url = (cwd: string, n: number) => `file://${ticketPath(cwd, n)}`;

  const readOne = Effect.fn("LocalIssueTracker.readOne")(function* (cwd: string, key: string) {
    const n = Number(key);
    if (!Number.isInteger(n) || n < 1) return null;
    const file = ticketPath(cwd, n);
    if (!(yield* fs.exists(file))) return null;
    return parse(n, yield* fs.readFileString(file));
  });

  const readAll = Effect.fn("LocalIssueTracker.readAll")(function* (cwd: string) {
    if (!(yield* fs.exists(dir(cwd)))) return [];
    const names = yield* fs.readDirectory(dir(cwd));
    const numbers = names.flatMap((name) => {
      const m = /^(\d+)\.md$/.exec(name);
      return m === null ? [] : [Number(m[1])];
    });
    const tickets = yield* Effect.forEach(numbers, (n) => readOne(cwd, String(n)));
    return tickets.filter((t): t is Ticket => t !== null);
  });

  const readComments = Effect.fn("LocalIssueTracker.readComments")(function* (
    cwd: string,
    n: number,
  ) {
    const file = commentsPath(cwd, n);
    if (!(yield* fs.exists(file))) return [];
    const text = yield* fs.readFileString(file);
    return yield* Effect.forEach(
      text.split("\n").filter((line) => line.trim() !== ""),
      (line) => decodeCommentLine(line),
    );
  });

  /** Writes through a temporary file, so a crash never leaves half a ticket. */
  const write = Effect.fn("LocalIssueTracker.write")(function* (cwd: string, ticket: Ticket) {
    yield* fs.makeDirectory(dir(cwd), { recursive: true });
    const target = ticketPath(cwd, ticket.number);
    const temporary = `${target}.${yield* Clock.currentTimeMillis}.tmp`;
    yield* fs.writeFileString(temporary, render(ticket));
    yield* fs.rename(temporary, target);
  });

  const summary = (cwd: string, ticket: Ticket) =>
    readComments(cwd, ticket.number).pipe(
      Effect.map(
        (comments) =>
          ({
            key: String(ticket.number),
            displayKey: `T-${ticket.number}`,
            title: ticket.title,
            url: url(cwd, ticket.number),
            author: ME,
            state: stateOf(ticket),
            createdAt: ticket.created,
            updatedAt: ticket.updated,
            closedAt: ticket.closed,
            assignees: [],
            labels: ticket.labels.map((name): IssueLabel => ({ name, color: null })),
            commentCount: comments.length,
          }) as TrackerIssueSummary,
      ),
    );

  const existing = (operation: string, cwd: string, key: string) =>
    readOne(cwd, key).pipe(
      Effect.mapError(failed(operation)),
      Effect.filterOrFail(
        (ticket): ticket is Ticket => ticket !== null,
        () => notFound(operation, key),
      ),
    );

  const api: IssueTrackerApi = {
    kind: KIND,
    capabilities: {
      create: true,
      edit: true,
      comment: true,
      labels: true,
      assignees: false,
      reactions: false,
      templates: false,
      linkedPullRequests: false,
      events: false,
      search: true,
    },

    getViewer: () => Effect.succeed(ME.login),

    listIssues: Effect.fn("LocalIssueTracker.listIssues")(
      function* (input) {
        const query = input.query?.trim().toLowerCase() ?? "";
        const wanted = input.labels ?? [];
        const all = (yield* readAll(input.cwd))
          .filter((t) => input.state === "all" || stateOf(t).category === input.state)
          .filter((t) => wanted.every((label) => t.labels.includes(label)))
          .filter((t) => query === "" || `${t.title}\n${t.body}`.toLowerCase().includes(query))
          .sort((a, b) =>
            input.sort === "created"
              ? b.created.localeCompare(a.created)
              : b.updated.localeCompare(a.updated),
          );
        const start = input.cursor === undefined ? 0 : Number(input.cursor) || 0;
        const next = start + input.limit;
        const items = yield* Effect.forEach(all.slice(start, next), (t) => summary(input.cwd, t));
        return { items, nextCursor: next < all.length ? String(next) : null };
      },
      Effect.mapError(failed("listIssues")),
    ),

    getIssueSummaries: (input) =>
      Effect.forEach(input.keys, (key) => readOne(input.cwd, key)).pipe(
        Effect.flatMap((found) =>
          Effect.forEach(
            found.filter((t): t is Ticket => t !== null),
            (t) => summary(input.cwd, t),
          ),
        ),
        Effect.mapError(failed("getIssueSummaries")),
      ),

    getIssue: (input) =>
      existing("getIssue", input.cwd, input.key).pipe(
        Effect.flatMap((ticket) =>
          Effect.all([summary(input.cwd, ticket), readComments(input.cwd, ticket.number)]).pipe(
            Effect.mapError(failed("getIssue")),
            Effect.map(([head, comments]): TrackerIssueDetail => ({
              ...head,
              body: ticket.body,
              viewer: ME.login,
              viewerPermissions: {
                setState: true,
                comment: true,
                edit: true,
                labels: true,
                assignees: false,
              },
              states: STATES,
              comments: comments.map(
                (c) =>
                  ({
                    id: c.id,
                    author: ME,
                    body: c.body,
                    createdAt: c.created,
                    url: null,
                  }) as IssueComment,
              ),
              commentsCursor: null,
              events: [],
              linkedPullRequests: [],
            })),
          ),
        ),
      ),

    getIssueLink: (input) =>
      existing("getIssueLink", input.cwd, input.key).pipe(
        Effect.map((ticket) => ({
          title: ticket.title,
          url: url(input.cwd, ticket.number),
          displayKey: `T-${ticket.number}`,
        })),
      ),

    getComments: () => Effect.succeed({ comments: [], nextCursor: null }),

    create: Effect.fn("LocalIssueTracker.create")(
      function* (input) {
        const tickets = yield* readAll(input.cwd);
        const number = tickets.reduce((max, t) => Math.max(max, t.number), 0) + 1;
        const now = yield* nowIso;
        yield* write(input.cwd, {
          number,
          title: input.title.trim(),
          state: NEW_STATE,
          labels: [...input.labels],
          created: now,
          updated: now,
          closed: null,
          body: input.body,
        });
        return { key: String(number), displayKey: `T-${number}`, url: url(input.cwd, number) };
      },
      Effect.mapError(failed("create")),
    ),

    comment: (input) =>
      existing("comment", input.cwd, input.key).pipe(
        Effect.flatMap((ticket) =>
          Effect.gen(function* () {
            const now = yield* nowIso;
            const line: StoredComment = {
              id: `${ticket.number}-${yield* Clock.currentTimeMillis}`,
              body: input.body,
              created: now,
            };
            yield* fs.writeFileString(
              commentsPath(input.cwd, ticket.number),
              `${yield* encodeCommentLine(line)}\n`,
              { flag: "a" },
            );
            yield* write(input.cwd, { ...ticket, updated: now });
          }).pipe(Effect.mapError(failed("comment"))),
        ),
      ),

    update: (input) =>
      existing("update", input.cwd, input.key).pipe(
        Effect.flatMap((ticket) =>
          nowIso.pipe(
            Effect.flatMap((now) =>
              write(input.cwd, {
                ...ticket,
                title: input.title?.trim() || ticket.title,
                body: input.body ?? ticket.body,
                labels: input.labels ? [...input.labels] : ticket.labels,
                updated: now,
              }),
            ),
            Effect.mapError(failed("update")),
          ),
        ),
      ),

    setState: (input) =>
      existing("setState", input.cwd, input.key).pipe(
        Effect.flatMap((ticket) => {
          const next = STATES.find((s) => s.name === input.state);
          if (next === undefined) {
            return Effect.fail(
              new IssueTrackerError({
                tracker: KIND,
                operation: "setState",
                reason: "failed",
                detail: `A ticket can be ${STATES.map((s) => s.name).join(", ")}.`,
              }),
            );
          }
          return nowIso.pipe(
            Effect.flatMap((now) =>
              write(input.cwd, {
                ...ticket,
                state: next.name,
                updated: now,
                closed: next.category === "closed" ? (ticket.closed ?? now) : null,
              }),
            ),
            Effect.mapError(failed("setState")),
          );
        }),
      ),
  };
  return api;
});

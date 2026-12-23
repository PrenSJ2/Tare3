/**
 * The worktrees this server made for its own threads, each mapped to its project's folder. Usage
 * read from a worktree that has since been removed can then still be attributed to its project,
 * which git alone can no longer answer.
 */
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export class UsageWorktrees extends Context.Service<
  UsageWorktrees,
  {
    /** Worktree path to project folder. Empty when the lookup fails: attribution is best-effort. */
    readonly projectFolders: Effect.Effect<ReadonlyMap<string, string>>;
  }
>()("t3/usage/UsageWorktrees") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projectFolders = Effect.fn("UsageWorktrees.projectFolders")(
    function* () {
      const rows = yield* sql<{ readonly worktree: string; readonly root: string }>`
        SELECT DISTINCT
          json_extract(thread.payload_json, '$.worktreePath') AS worktree,
          project.workspace_root AS root
        FROM orchestration_v2_projection_threads AS thread
        JOIN projection_projects AS project ON project.project_id = thread.project_id
        WHERE json_extract(thread.payload_json, '$.worktreePath') IS NOT NULL
      `.pipe(NodeSqliteClient.readOnly);
      return new Map(rows.map((row) => [row.worktree, row.root])) as ReadonlyMap<string, string>;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("failed to read thread worktrees for usage", { cause }).pipe(
        Effect.as(new Map<string, string>() as ReadonlyMap<string, string>),
      ),
    ),
  );
  return UsageWorktrees.of({ projectFolders: projectFolders() });
});

export const layer = Layer.effect(UsageWorktrees, make);

import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { isTareOrchestratorThread, type TareProposalKind } from "@t3tools/contracts/tareLibrary";
import {
  compileTareMemoryPages,
  tareMemoryPageKey,
  tareMemoryPageMarkdown,
} from "@t3tools/shared/tareMemoryPages";
import { MEMORY_SIGHTINGS } from "@t3tools/tare-library/autoKeep";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as Links from "@t3tools/tare-library/links";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Effect from "effect/Effect";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as TareMemoryRoots from "../../../tare/TareMemoryRoots.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { RECALL_PAGE_MAX, RECALL_REACH, TareMemoryToolkit } from "./tools.ts";

const RECALL_PAGE = 5;
const SUMMARY_CAP = 300;
const BODY_CAP = 6000;
/** Pages named in a result; past this the list is cut and says so by its length. */
const PAGE_LIST_MAX = 80;
const RELATED_CAP = 10;

const cut = (text: string, cap: number) => (text.length > cap ? `${text.slice(0, cap)}…` : text);

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const memory = yield* TareMemory.TareMemory;
  const library = yield* TareLibrary.TareLibrary;
  const roots = yield* TareMemoryRoots.TareMemoryRoots;

  /** The calling thread and the repository its memory is about; nulls for an outside client. */
  const caller = Effect.fn("TareMemoryToolkit.caller")(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const shell =
      scope.thread === undefined
        ? null
        : yield* engine
            .getThreadShell(scope.thread.threadId)
            .pipe(Effect.orElseSucceed(() => null));
    if (shell === null) return { shell, root: null, name: null };
    return { shell, ...(yield* roots.forProject(shell.projectId, shell.worktreePath)) };
  });

  const read = Effect.fn("TareMemoryToolkit.read")(function* (name: string) {
    const wanted = name.replace(/\.md$/, "");
    const { findings } = yield* memory.entries;
    const found = findings.find((loaded) => loaded.item.name === wanted || loaded.stem === wanted);
    if (found === undefined) {
      return yield* refused(`No saved finding is named ${wanted}. Search with \`query\` first.`);
    }
    const { item } = found;
    const known = new Set(findings.map((loaded) => loaded.stem));
    const related = [
      ...new Set([
        ...item.links.filter((link) => known.has(link) && link !== found.stem),
        ...(Links.backlinks(findings.map((loaded) => ({ ...loaded.item, name: loaded.stem }))).get(
          found.stem,
        ) ?? []),
      ]),
    ].slice(0, RELATED_CAP);
    return {
      results: [],
      nextOffset: null,
      entry: {
        name: item.name,
        scope: item.scope,
        projects: item.projects,
        status: item.status,
        ...(item.supersededBy ? { supersededBy: item.supersededBy } : {}),
        body: item.body.slice(0, BODY_CAP),
        truncated: item.body.length > BODY_CAP,
        ...(related.length > 0 ? { related } : {}),
      },
    };
  });

  return {
    tare_recall: McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        if (input.name !== undefined) return yield* read(input.name);
        if (!input.query?.trim()) {
          return yield* refused("Pass `query` to search, or `name` to read one finding.");
        }
        const limit = Math.min(input.limit ?? RECALL_PAGE, RECALL_PAGE_MAX);
        const offset = input.offset ?? 0;
        const { name: project } = yield* caller();
        // One more than the page, so a further page is known to exist without a second search.
        const found = yield* memory.recall(input.query, { project, limit: limit + 1, offset });
        return {
          results: found.slice(0, limit).map((hit) => ({
            name: hit.name,
            summary: cut(hit.summary, SUMMARY_CAP),
            scope: hit.scope,
            ...(hit.confidence && hit.confidence !== "verified"
              ? { confidence: hit.confidence }
              : {}),
            ...(hit.supersededBy ? { supersededBy: hit.supersededBy } : {}),
            ...(hit.inScopeHere ? {} : { anotherProject: true as const }),
          })),
          nextOffset: found.length > limit && offset + limit < RECALL_REACH ? offset + limit : null,
        };
      }),
    ),
    tare_memory_page: McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const list = yield* library.listMemory.pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail }),
          ),
        );
        // Preferences reach an agent with the prompt they apply to, never as a page.
        const pages = compileTareMemoryPages(list.entries).filter((page) => page.kind !== "you");
        const { name: project } = input.page === undefined ? yield* caller() : { name: null };
        const wanted = (input.page ?? project)?.toLowerCase();
        const found =
          wanted === undefined
            ? undefined
            : (pages.find((page) => page.key.toLowerCase() === wanted) ??
              pages.find((page) => page.kind === "project" && page.name.toLowerCase() === wanted) ??
              pages.find((page) => page.name.toLowerCase() === wanted));
        if (found === undefined && input.page !== undefined) {
          return yield* refused(
            `No page is named ${input.page}. Call again without \`page\` to list them.`,
          );
        }
        return {
          ...(found === undefined ? {} : { text: tareMemoryPageMarkdown(found) }),
          pages: pages.slice(0, PAGE_LIST_MAX).map((page) => ({
            page: page.kind === "everywhere" ? tareMemoryPageKey(page.kind, "") : page.name,
            kind: page.kind,
            findings: page.count,
          })),
        };
      }),
    ),
    tare_propose_memory: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const { shell, root, name } = yield* caller();
        const kind: TareProposalKind =
          input.contests !== undefined
            ? "contest"
            : input.supersedes !== undefined
              ? "supersede"
              : (input.when ?? []).length > 0
                ? "preference"
                : "finding";
        const scope = input.scope ?? "project";
        const project = input.project ?? name;
        const proposal = yield* memory
          .propose({
            kind,
            text: input.text,
            scope,
            excerpt: input.evidence,
            root,
            by: shell !== null && isTareOrchestratorThread(shell) ? "orchestrator" : "session",
            ...(shell === null ? {} : { source: `t3:${shell.id}` }),
            ...(input.when === undefined ? {} : { when: input.when }),
            ...(scope === "project" && project !== null ? { projects: [project] } : {}),
            ...(input.tools === undefined ? {} : { tools: input.tools }),
            ...(input.why === undefined ? {} : { why: input.why }),
            ...(input.how === undefined ? {} : { how: input.how }),
            ...(kind === "contest" || kind === "supersede"
              ? { target: input.contests ?? input.supersedes ?? "" }
              : {}),
          })
          .pipe(Effect.mapError((error) => refused(error.detail)));
        return {
          id: proposal.id.slice(0, 8),
          kind: proposal.kind,
          message:
            kind === "contest" || kind === "supersede"
              ? "Proposed. The developer keeps or rejects it in the Library. Carry on with the task."
              : `Proposed. Raised in ${proposal.sightings ?? 1} of the ${MEMORY_SIGHTINGS} conversations it takes: tare saves it at ${MEMORY_SIGHTINGS} and does not remember it before then. Proposing it again from this conversation adds nothing. Carry on with the task.`,
          ...(proposal.duplicateOf ? { looksLike: proposal.duplicateOf } : {}),
          ...(proposal.unsupported.length > 0 ? { unsupported: proposal.unsupported } : {}),
        };
      }),
    ),
  } satisfies McpToolAccess.Handlers<typeof TareMemoryToolkit.tools>;
});

export const layer = McpToolAccess.toLayer(TareMemoryToolkit, make);

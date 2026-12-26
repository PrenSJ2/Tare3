import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageModelFilter,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { refreshUsage, refreshUsageLimits } from "./usage.ts";
import {
  limitWindowProjects,
  OTHER_USAGE_PROJECT,
  usageByProject,
  withUsageProject,
} from "./usageProjects.ts";

const input = {
  sinceDay: UsageDay.make("2026-09-05"),
  untilDay: UsageDay.make("2026-09-05"),
  timeZone: "UTC",
};
const pricing = { status: "fresh" as const, source: "test", fetchedAt: null, knownModels: 1 };
const summary: UsageSummary = {
  ...input,
  contractVersion: USAGE_CONTRACT_VERSION,
  readAt: "2026-09-05T12:00:00Z",
  buckets: [],
  sources: [],
  pricing,
  scanDurationMs: 1,
};
const registries: AtomRegistry.AtomRegistry[] = [];
afterEach(() => {
  for (const registry of registries.splice(0)) registry.dispose();
});

function harness(ids = ["a"], modelFilters: Record<string, UsageModelFilter> = {}) {
  const registry = AtomRegistry.make();
  registries.push(registry);
  const environments = ids.map((id) => {
    const environmentId = EnvironmentId.make(id);
    const rates = Promise.withResolvers<
      AsyncResult.Success<typeof pricing> | AsyncResult.Failure<never, Error>
    >();
    const scan = Promise.withResolvers<UsageSummary>();
    const scanStarted = Promise.withResolvers<void>();
    const presentation = Atom.make({
      connection: { phase: "connected" },
    } as EnvironmentPresentation | null);
    const query = Atom.make(
      Effect.promise(() => {
        scanStarted.resolve();
        return scan.promise;
      }),
    );
    return { environmentId, rates, scan, scanStarted, presentation, query };
  });
  function get(environmentId: EnvironmentId) {
    const environment = environments.find((entry) => entry.environmentId === environmentId);
    if (!environment) throw new Error(`Unknown environment: ${environmentId}`);
    return environment;
  }
  const requested: { environmentId: EnvironmentId; input: UsageSummaryInput }[] = [];
  const options = {
    registry,
    environmentIds: environments.map((entry) => entry.environmentId),
    input,
    server: {
      usageSummary: (target: { environmentId: EnvironmentId; input: UsageSummaryInput }) => {
        requested.push(target);
        return get(target.environmentId).query;
      },
      holdUsageSummary: (_registry, _target, run) => run(() => {}),
      usageModelFilterAtom: (environmentId: EnvironmentId) =>
        Atom.make<UsageModelFilter | undefined>(modelFilters[environmentId]),
      refreshUsageRates: {
        label: "test:rates",
        requiredScopes: () => [],
        permissionAtom: () => Atom.make(true),
        run: (
          _registry: AtomRegistry.AtomRegistry,
          { environmentId }: { environmentId: EnvironmentId },
        ) =>
          Effect.promise(() => get(environmentId).rates.promise).pipe(
            Effect.flatMap((result) =>
              AsyncResult.isSuccess(result)
                ? Effect.succeed(result.value)
                : Effect.failCause(result.cause),
            ),
          ),
      },
    },
    presentations: {
      presentationAtom: (environmentId: EnvironmentId) => get(environmentId).presentation,
    },
  } satisfies Parameters<typeof refreshUsage>[0];
  return { registry, environments, requested, refresh: () => refreshUsage(options) };
}

describe("manual usage refresh", () => {
  it.each(["success"])("waits for the rescan after a pricing %s", async (result) => {
    const {
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    let finished = false;
    const refreshing = refresh().then(() => {
      finished = true;
    });
    expect(finished).toBe(false);
    entry.rates.resolve(
      result === "success"
        ? AsyncResult.success(pricing)
        : AsyncResult.fail(new Error("Pricing offline")),
    );
    await entry.scanStarted.promise;
    expect(finished).toBe(false);
    entry.scan.resolve(summary);
    await refreshing;
    expect(finished).toBe(true);
  });

  it("rescans each environment with its own configured model filter", async () => {
    const modelFilter = { include: [{ provider: "claude" as const, model: "orbit-1" }] };
    const { environments, requested, refresh } = harness(["filtered", "plain"], {
      filtered: modelFilter,
    });
    const refreshing = refresh();
    for (const entry of environments) {
      entry.rates.resolve(AsyncResult.success(pricing));
      entry.scan.resolve(summary);
    }
    await refreshing;
    expect(requested).toEqual([
      { environmentId: "filtered", input: { ...input, modelFilter } },
      { environmentId: "plain", input },
    ]);
  });
});

describe("limits refresh cooldown", () => {
  it("runs a manual refresh after an automatic one and shares it with later refreshes", async () => {
    const id = EnvironmentId.make("limits-in-flight");
    const oldCheck = Promise.withResolvers<string>();
    const first = refreshUsageLimits(id, () => oldCheck.promise, true);
    const newCheck = vi.fn(async () => "new limits");
    const manual = refreshUsageLimits(id, newCheck);
    const otherManual = vi.fn(async () => "other limits");
    const joined = refreshUsageLimits(id, otherManual);
    expect(await refreshUsageLimits(id, newCheck, true)).toBeUndefined();
    expect(newCheck).not.toHaveBeenCalled();
    oldCheck.resolve("old limits");
    expect(await first).toBe("old limits");
    expect(await manual).toBe("new limits");
    expect(await joined).toBe("new limits");
    expect(newCheck).toHaveBeenCalledTimes(1);
    expect(otherManual).not.toHaveBeenCalled();
  });
});

describe("usage by project", () => {
  const home = EnvironmentId.make("home");
  const laptop = EnvironmentId.make("laptop");
  const home2 = EnvironmentId.make("home-2");
  const bucket = (folder: string | undefined, costUsd: number, more?: Partial<UsageBucket>) =>
    ({
      day: UsageDay.make("2026-09-05"),
      provider: "claude",
      model: "claude-fable-5",
      sourcePath: "/h/.claude",
      ...(folder === undefined ? {} : { folder }),
      totals: {
        uncachedInputTokens: costUsd,
        cachedInputTokens: 0,
        cacheCreationTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
      },
      costUsd,
      cacheSavingsUsd: 0,
      costSource: "modelPriced",
      records: 1,
      unpricedRecords: 0,
      sessions: 1,
      ...more,
    }) satisfies UsageBucket;
  const answer = (environmentId: EnvironmentId, hostId: string, buckets: UsageBucket[]) => ({
    environmentId,
    label: environmentId,
    summary: {
      ...summary,
      buckets,
      sources: [
        {
          fingerprint: {
            hostId,
            provider: "claude" as const,
            resolvedHomePath: "/h/.claude",
            volumeId: `vol-${hostId}`,
          },
          status: "ok" as const,
          scannedFiles: 1,
          skippedFiles: 0,
          malformedRecords: 0,
          distinctSessions: 1,
          message: null,
        },
      ],
    },
  });
  const projects = [
    { environmentId: home, key: "app", title: "App", workspaceRoot: "/code/app" },
    { environmentId: home, key: "web", title: "Web", workspaceRoot: "/code/app/web" },
    { environmentId: home, key: "tool", title: "Tool", workspaceRoot: "/code/mono/tool" },
    { environmentId: laptop, key: "app", title: "App", workspaceRoot: "/Users/me/app" },
    { environmentId: home2, key: "app", title: "App", workspaceRoot: "/code/app" },
  ];
  const environments = [
    answer(home, "home", [
      bucket("/code/app/server", 4),
      bucket("/code/app/web/src", 2),
      bucket("/code/application", 1),
      bucket("/code/mono", 3),
      bucket(undefined, 5),
    ]),
    // A second environment on the same machine reads the same history: it must not count twice.
    answer(home2, "home", [bucket("/code/app/server", 4)]),
    answer(laptop, "laptop", [bucket("/Users/me/app", 6), bucket("/code/app", 9)]),
  ];

  it("gathers folders into their project, one row per project across environments", () => {
    expect(
      usageByProject(environments, projects).map((row) => [row.key, row.title, row.costUsd]),
    ).toEqual([
      ["app", "App", 10],
      // A folder that is no project on its environment is its own row, named by where it ends.
      ["folder:/code/app", "code/app", 9],
      ["tool", "Tool", 3],
      ["web", "Web", 2],
      ["folder:/code/application", "code/application", 1],
      [OTHER_USAGE_PROJECT, null, 5],
    ]);
    const filtered = withUsageProject(environments, projects, "app");
    expect(filtered.map((entry) => entry.summary.buckets.map((b) => b.costUsd))).toEqual([
      [4],
      [4],
      [6],
    ]);
  });

  it("estimates a limit window from the usage since it opened", () => {
    const now = Date.parse("2026-09-05T12:00:00Z");
    const daily = [
      answer(home, "home", [
        bucket("/code/app", 8, { day: UsageDay.make("2026-09-01") }),
        bucket("/code/app", 1, { day: UsageDay.make("2026-09-04") }),
        bucket("/code/mono/tool", 3, { day: UsageDay.make("2026-09-05") }),
        bucket("/code/app", 7, { day: UsageDay.make("2026-09-05"), provider: "codex" }),
      ]),
    ];
    const estimate = (resetsAt: string, windowDurationMins: number) =>
      limitWindowProjects({
        provider: "claude",
        windows: [{ label: "Weekly", resetsAt, windowDurationMins }],
        now,
        hourly: [],
        daily,
        projects,
      })?.map((row) => [row.key, row.costUsd]);
    expect(estimate("2026-09-10T00:00:00Z", 7 * 24 * 60)).toEqual([
      ["tool", 3],
      ["app", 1],
    ]);
    // Opened within the day: whole days would count spend from before it, so hours are needed.
    expect(estimate("2026-09-05T14:00:00Z", 5 * 60)).toBeUndefined();
  });
});

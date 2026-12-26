import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  USAGE_CONTRACT_VERSION,
  UsageProviderKind,
  type UsageBucket,
  type UsageSummary,
} from "@t3tools/contracts/usage";
import { isSameOrInsideProjectPath } from "@t3tools/shared/path";
import {
  mergeUsage,
  ownedUsageBuckets,
  usageBucketTokens,
  type MergedUsage,
} from "@t3tools/shared/usageMerge";

import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { EnvironmentProject } from "./models.ts";
import { deriveLogicalProjectKeyFromSettings } from "./projectGrouping.ts";

/** The group for usage whose history names no folder. */
export const OTHER_USAGE_PROJECT = "";

const FOLDER_KEY = "folder:";

/** A folder that is no known project is its own row, named by where it ends: `vive/api`. */
const folderTitle = (folder: string) =>
  folder
    .split(/[\\/]/)
    .filter((part) => part !== "")
    .slice(-2)
    .join("/");

export interface UsageProject {
  readonly environmentId: EnvironmentId;
  /** Shared by the same repository on every environment, so its usage adds up in one row. */
  readonly key: string;
  readonly title: string;
  readonly workspaceRoot: string;
}

interface EnvironmentBuckets {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly summary: UsageSummary | null;
}

export function usageProjects(projects: readonly EnvironmentProject[]): readonly UsageProject[] {
  return projects.map((project) => ({
    environmentId: project.environmentId,
    key: deriveLogicalProjectKeyFromSettings(project, {
      sidebarProjectGroupingMode: "repository",
      sidebarProjectGroupingOverrides: {},
    }),
    title: project.title,
    workspaceRoot: project.workspaceRoot,
  }));
}

/**
 * Names the project a bucket's folder belongs to on its environment: the deepest project the
 * folder is inside, else the only project inside the folder, else the folder itself. Usage
 * with no folder is {@link OTHER_USAGE_PROJECT}.
 */
export function usageProjectResolver(
  projects: readonly UsageProject[],
): (environmentId: EnvironmentId, folder: string | undefined) => string {
  const byEnvironment = new Map<EnvironmentId, UsageProject[]>();
  for (const project of projects) {
    const list = byEnvironment.get(project.environmentId) ?? [];
    list.push(project);
    byEnvironment.set(project.environmentId, list);
  }
  for (const list of byEnvironment.values()) {
    list.sort((a, b) => b.workspaceRoot.length - a.workspaceRoot.length);
  }
  const resolved = new Map<string, string>();
  return (environmentId, folder) => {
    if (folder === undefined) return OTHER_USAGE_PROJECT;
    const cacheKey = `${environmentId}\u0000${folder}`;
    const known = resolved.get(cacheKey);
    if (known !== undefined) return known;
    const candidates = byEnvironment.get(environmentId) ?? [];
    let key = candidates.find((project) =>
      isSameOrInsideProjectPath(project.workspaceRoot, folder),
    )?.key;
    if (key === undefined) {
      const inside = new Set(
        candidates
          .filter((project) => isSameOrInsideProjectPath(folder, project.workspaceRoot))
          .map((project) => project.key),
      );
      key = inside.size === 1 ? [...inside][0]! : `${FOLDER_KEY}${folder}`;
    }
    resolved.set(cacheKey, key);
    return key;
  };
}

export interface ProjectUsageTotals {
  /** {@link OTHER_USAGE_PROJECT} for the row that gathers everything outside a project. */
  readonly key: string;
  /** Null for the other row, which each client names in its own language. */
  readonly title: string | null;
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly costShare: number;
  readonly tokenShare: number;
}

/**
 * Usage per project across the environments, largest cost first and the other row last. A
 * history two environments both read counts once, as it does in the merged totals.
 */
export function usageByProject(
  environments: readonly EnvironmentBuckets[],
  projects: readonly UsageProject[],
  keepBucket?: (bucket: UsageBucket) => boolean,
): readonly ProjectUsageTotals[] {
  const resolve = usageProjectResolver(projects);
  const totals = new Map<string, { costUsd: number; totalTokens: number }>();
  let costUsd = 0;
  let totalTokens = 0;
  const answered = environments.flatMap(({ environmentId, label, summary }) =>
    summary === null ? [] : [{ environmentId, label, summary }],
  );
  for (const { environmentId, bucket } of ownedUsageBuckets(answered, USAGE_CONTRACT_VERSION)) {
    if (keepBucket !== undefined && !keepBucket(bucket)) continue;
    const key = resolve(environmentId, bucket.folder);
    const tokens = usageBucketTokens(bucket);
    const entry = totals.get(key) ?? { costUsd: 0, totalTokens: 0 };
    entry.costUsd += bucket.costUsd;
    entry.totalTokens += tokens;
    totals.set(key, entry);
    costUsd += bucket.costUsd;
    totalTokens += tokens;
  }
  const titles = new Map(projects.map((project) => [project.key, project.title]));
  return [...totals]
    .filter(([, entry]) => entry.costUsd > 0 || entry.totalTokens > 0)
    .map(([key, entry]) => ({
      key,
      title:
        key === OTHER_USAGE_PROJECT
          ? null
          : key.startsWith(FOLDER_KEY)
            ? folderTitle(key.slice(FOLDER_KEY.length))
            : (titles.get(key) ?? null),
      costUsd: entry.costUsd,
      totalTokens: entry.totalTokens,
      costShare: costUsd === 0 ? 0 : entry.costUsd / costUsd,
      tokenShare: totalTokens === 0 ? 0 : entry.totalTokens / totalTokens,
    }))
    .sort(
      (a, b) =>
        Number(a.key === OTHER_USAGE_PROJECT) - Number(b.key === OTHER_USAGE_PROJECT) ||
        b.costUsd - a.costUsd ||
        b.totalTokens - a.totalTokens,
    );
}

/** Narrows each environment's answer to one project's buckets; `null` keeps every project. */
export function withUsageProject<E extends EnvironmentBuckets>(
  environments: readonly E[],
  projects: readonly UsageProject[],
  projectKey: string | null,
): readonly E[] {
  if (projectKey === null) return environments;
  const resolve = usageProjectResolver(projects);
  return environments.map((environment) =>
    environment.summary === null
      ? environment
      : {
          ...environment,
          summary: {
            ...environment.summary,
            buckets: environment.summary.buckets.filter(
              (bucket) => resolve(environment.environmentId, bucket.folder) === projectKey,
            ),
          },
        },
  );
}

/** The merged totals of one project. Sessions stay those of every project: a history counts them. */
export function mergeProjectUsage(
  environments: readonly EnvironmentBuckets[],
  projects: readonly UsageProject[],
  projectKey: string,
): MergedUsage {
  return mergeUsage(
    withUsageProject(environments, projects, projectKey).flatMap(
      ({ environmentId, label, summary }) =>
        summary === null ? [] : [{ environmentId, label, summary }],
    ),
    USAGE_CONTRACT_VERSION,
  );
}

/** One line naming the projects that spent the most of a limit window, marked as an estimate. */
export function limitProjectsLine(
  totals: readonly ProjectUsageTotals[],
  formatShare: (share: number) => string,
  resolve: M = mSource,
): string {
  const ranked = totals.filter((entry) => entry.costUsd > 0).sort((a, b) => b.costUsd - a.costUsd);
  const shares = ranked
    .slice(0, 3)
    .map((entry) => `${entry.title ?? resolve(msg("Other"))} ${formatShare(entry.costShare)}`)
    .join(" · ");
  const more = ranked.length - 3;
  return more > 0
    ? resolve(msg`By project (estimate): ${{ shares }} · ${{ more }} more`)
    : resolve(msg`By project (estimate): ${{ shares }}`);
}

const HOUR_MS = 60 * 60 * 1000;

function dayIn(timeZone: string, at: number): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format("UTC");
  }
}

/**
 * An estimate of which projects spent a limit window, from local cost since the window opened;
 * providers report only a percentage. Null when its start is unknown or nothing was spent.
 * A window opened within the day reads `hourly`: whole days would count spend from before it.
 */
export function limitWindowProjects(input: {
  readonly provider: UsageProviderKind;
  readonly windows: ReadonlyArray<
    Pick<ServerProviderUsageWindow, "label" | "resetsAt" | "windowDurationMins" | "modelIds">
  >;
  readonly now: number;
  readonly hourly: readonly EnvironmentBuckets[];
  readonly daily: readonly EnvironmentBuckets[];
  readonly projects: readonly UsageProject[];
}): readonly ProjectUsageTotals[] | null {
  let startMs: number | null = null;
  for (const window of input.windows) {
    if (window.resetsAt === undefined || window.windowDurationMins === undefined) continue;
    const reset = Date.parse(window.resetsAt);
    if (!Number.isFinite(reset) || reset <= input.now) continue;
    const opened = reset - window.windowDurationMins * 60_000;
    startMs = startMs === null ? opened : Math.min(startMs, opened);
  }
  if (startMs === null) return null;
  const since = startMs;
  const byHour = input.now - since <= 24 * HOUR_MS;
  const inWindow = (byHour ? input.hourly : input.daily).map((environment) => {
    const summary = environment.summary;
    if (summary === null) return environment;
    const sinceDay = dayIn(summary.timeZone, since);
    return {
      ...environment,
      summary: {
        ...summary,
        buckets: summary.buckets.filter(
          (bucket) =>
            bucket.provider === input.provider &&
            (byHour
              ? bucket.hourStart !== undefined && Date.parse(bucket.hourStart) + HOUR_MS > since
              : bucket.day >= sinceDay),
        ),
      },
    };
  });
  // A limit on one model family names it in `modelIds` or, for Claude, only in its label.
  const first = input.windows[0];
  const modelIds = first?.modelIds;
  const family = first?.label.toLowerCase() ?? "";
  const models = new Set(
    inWindow.flatMap((environment) => environment.summary?.buckets ?? []).map((b) => b.model),
  );
  const scoped =
    modelIds !== undefined
      ? (model: string) => modelIds.includes(model)
      : [...models].some((model) => model.toLowerCase().includes(family))
        ? (model: string) => model.toLowerCase().includes(family)
        : undefined;
  const totals = usageByProject(
    inWindow,
    input.projects,
    scoped && ((bucket) => scoped(bucket.model)),
  );
  return totals.some((entry) => entry.costUsd > 0) ? totals : null;
}

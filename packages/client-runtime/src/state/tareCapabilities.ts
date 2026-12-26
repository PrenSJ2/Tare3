import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type TareCapabilityMatch,
  type TareShelvePlan,
  type TareShelvePlanItem,
} from "@t3tools/contracts/tare/capabilities";
import { type TareSkill } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";
import { msg, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/**
 * Finding, shelving and restoring skills. `library.skills` is the Skills list these change, read
 * again after each one.
 */
export function createTareCapabilitiesEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  library: {
    readonly skills: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: {};
    }) => Atom.Atom<unknown>;
  },
) {
  // The server records each search, so one is made when asked for and never per keystroke.
  const lookup = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-capabilities:lookup",
    tag: WS_METHODS.tareCapabilitiesLookup,
    staleTimeMs: 60_000,
    idleTtlMs: 60_000,
  });
  const shelvePlan = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-capabilities:shelve-plan",
    tag: WS_METHODS.tareCapabilitiesShelvePlan,
    staleTimeMs: 0,
    idleTtlMs: 30_000,
  });
  const rereadSkills = (
    target: { readonly environmentId: EnvironmentId },
    registry: { readonly refresh: (atom: Atom.Atom<unknown>) => void },
  ) =>
    Effect.sync(() =>
      registry.refresh(library.skills({ environmentId: target.environmentId, input: {} })),
    );
  return {
    lookup,
    shelvePlan,
    shelve: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-capabilities:shelve",
      tag: WS_METHODS.tareCapabilitiesShelve,
      onSettled: rereadSkills,
    }),
    restore: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-capabilities:restore",
      tag: WS_METHODS.tareCapabilitiesRestore,
      onSettled: rereadSkills,
    }),
    applyShelvePlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-capabilities:apply-shelve-plan",
      tag: WS_METHODS.tareCapabilitiesApplyShelvePlan,
      onSettled: rereadSkills,
    }),
  };
}

/** What the developer can do with a skill from its page, if anything. */
export type TareSkillChange = "shelve" | "restore" | "enable-plugin";

export function tareSkillChange(skill: TareSkill): TareSkillChange | null {
  if (skill.state === "draft") return null;
  if (skill.state === "shelved") return skill.origin === "plugin" ? "enable-plugin" : "restore";
  // A plugin's skill is the plugin's: it is put away by switching the plugin off in Claude Code.
  return skill.origin === "user" ? "shelve" : null;
}

/**
 * The skills a search by intent found, best first. The index names a plugin's skill by its
 * folder and the list by its declared name, so a plugin's skill is matched by name too.
 */
export function tareSkillsMatching(
  skills: ReadonlyArray<TareSkill>,
  matches: ReadonlyArray<TareCapabilityMatch>,
): ReadonlyArray<TareSkill> {
  const found: TareSkill[] = [];
  for (const match of matches) {
    const skill =
      skills.find((candidate) => candidate.id === match.id) ??
      skills.find(
        (candidate) =>
          candidate.kind === match.kind &&
          candidate.plugin !== null &&
          match.id.startsWith(`${match.kind}:${candidate.plugin}@`) &&
          candidate.name === `${candidate.plugin}:${match.name}`,
      );
    if (skill !== undefined && !found.includes(skill)) found.push(skill);
  }
  return found;
}

export interface TareShelvePlanView {
  /** Never used and safe to put away. */
  readonly unused: ReadonlyArray<TareShelvePlanItem>;
  /** Never used, and kept because something depends on it or tare always keeps it. */
  readonly kept: ReadonlyArray<TareShelvePlanItem>;
  /** What the unused ones cost on every turn, in tokens. */
  readonly tokens: number;
}

export function tareShelvePlanView(plan: TareShelvePlan): TareShelvePlanView {
  const unused = plan.items.filter((item) => item.status === "would-shelve");
  return {
    unused,
    kept: plan.items.filter(
      (item) =>
        item.status === "skipped" && (item.reason === "pinned" || item.reason === "protected"),
    ),
    tokens: unused.reduce((total, item) => total + item.estTokens, 0),
  };
}

const withoutKind = (id: string) => id.slice(id.indexOf(":") + 1);

/** Why an unused skill stays where it is. */
export function tareShelveKeptReason(item: TareShelvePlanItem, resolve: M): string {
  return item.reason === "protected" && item.protectedBy !== null
    ? resolve(msg`${{ name: withoutKind(item.protectedBy) }}, which you use, calls it`)
    : resolve(msg("tare always keeps it"));
}

/** What a sweep did: how many it shelved and which it could not. */
export function tareShelveOutcome(plan: TareShelvePlan): {
  readonly shelved: number;
  readonly failed: ReadonlyArray<TareShelvePlanItem>;
} {
  return {
    shelved: plan.items.filter((item) => item.status === "shelved").length,
    failed: plan.items.filter((item) => item.status === "failed"),
  };
}

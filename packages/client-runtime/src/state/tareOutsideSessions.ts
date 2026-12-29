import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type TareOutsideSession,
  type TareOutsideSessionState,
} from "@t3tools/contracts/tare/outsideSessions";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/**
 * Claude Code sessions the developer started by hand in a terminal. The server reads them from
 * files on each ask, so the list is asked for again while something shows it, and never otherwise.
 */
export function createTareOutsideSessionsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-outside-sessions:list",
    tag: WS_METHODS.tareOutsideSessionsList,
    staleTimeMs: 10_000,
    idleTtlMs: 60_000,
    refreshIntervalMs: 15_000,
  });
  const none = Atom.make((): ReadonlyArray<TareOutsideSession> => []);
  const sessions = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get): ReadonlyArray<TareOutsideSession> =>
        // Still loading, or failed: none, so the section stays hidden.
        AsyncResult.getOrElse(get(list({ environmentId, input: {} })), () => null)?.sessions ?? [],
    ),
  );
  return {
    /** An environment's outside sessions; none while there is no environment to ask. */
    sessions: (environmentId: EnvironmentId | null) =>
      environmentId === null ? none : sessions(environmentId),
  };
}

export const tareOutsideSessionsHeading = (resolve: M) =>
  resolve(
    msg({
      context: "section heading, Claude Code sessions started in a terminal outside the app",
    })`Outside sessions`,
  );

/** Under the heading: why these rows have no reply box. */
export const tareOutsideSessionsNote = (resolve: M) =>
  resolve(msg("Claude Code sessions you started in a terminal. Answer them there."));

export const tareOutsideSessionsCommandTitle = (resolve: M) =>
  resolve(msg({ context: "command palette action" })`Show outside sessions`);

export function tareOutsideSessionStateLabel(state: TareOutsideSessionState, resolve: M): string {
  switch (state) {
    case "waiting":
      return resolve(
        msg({ context: "state of a coding session: it stopped for the user" })`Waiting on you`,
      );
    case "working":
      return resolve(msg({ context: "state of a coding session: mid-turn" })`Working`);
    case "idle":
      return resolve(msg({ context: "state of a coding session: nothing to do" })`Idle`);
  }
}

/** What a row is called: the session's own name, else the folder it works in. */
export const tareOutsideSessionTitle = (
  session: Pick<TareOutsideSession, "name" | "project">,
  resolve: M,
): string =>
  session.name.trim() ||
  session.project ||
  resolve(msg({ context: "a coding session with no name and no folder" })`Unnamed session`);

/** A row's second line: its state, and its folder when the title is not already the folder. */
export function tareOutsideSessionMeta(
  session: Pick<TareOutsideSession, "name" | "project" | "state">,
  resolve: M,
): string {
  const state = tareOutsideSessionStateLabel(session.state, resolve);
  return session.name.trim() !== "" && session.project !== ""
    ? `${state} · ${session.project}`
    : state;
}

import { createTareCapabilitiesEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-capabilities";
import { createTareLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-library";
import {
  createTareMemoryEnvironmentAtoms,
  type TareMemoryView,
} from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { environmentPresentations } from "./environments.ts";
import { environmentThreadShells } from "./threads.ts";

export const tareLibraryEnvironment = createTareLibraryEnvironmentAtoms(connectionAtomRuntime, {
  threadShell: environmentThreadShells.quietThreadShellAtom,
});

export const tareCapabilitiesEnvironment = createTareCapabilitiesEnvironmentAtoms(
  connectionAtomRuntime,
  tareLibraryEnvironment,
);

export const tareMemoryEnvironment = createTareMemoryEnvironmentAtoms(
  connectionAtomRuntime,
  tareLibraryEnvironment,
);

/**
 * Where the Library is, kept outside the screen so Needs you can open it on a view. `coverage`
 * shows the coverage table in the memory list's place.
 */
export const libraryPlaceAtom = Atom.make<{
  readonly view: "memory" | "pages" | "skills" | "learning" | "you";
  readonly coverage: boolean;
}>({ view: "memory", coverage: false }).pipe(Atom.keepAlive);

/** The Memory view's filter, beside `libraryPlaceAtom` for the same reason. */
export const libraryMemoryViewAtom = Atom.make<TareMemoryView>({ kind: "all" }).pipe(
  Atom.keepAlive,
);

export interface LibraryEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly availableEditors: ReadonlyArray<string>;
}

let lastLibraryEnvironments: ReadonlyArray<LibraryEnvironment> = [];

/** The machines whose tare the Library can show; it opens on the first, as Needs you asks about. */
export const libraryEnvironmentsAtom = Atom.make((get): ReadonlyArray<LibraryEnvironment> => {
  const next = [...get(environmentPresentations.presentationsAtom).values()].map(
    (presentation) => ({
      environmentId: presentation.entry.target.environmentId,
      label: presentation.entry.target.label,
      availableEditors: presentation.serverConfig?.availableEditors ?? [],
    }),
  );
  const unchanged =
    next.length === lastLibraryEnvironments.length &&
    next.every((environment, index) => {
      const last = lastLibraryEnvironments[index]!;
      return (
        environment.environmentId === last.environmentId &&
        environment.label === last.label &&
        environment.availableEditors.join("\n") === last.availableEditors.join("\n")
      );
    });
  if (unchanged) return lastLibraryEnvironments;
  lastLibraryEnvironments = next;
  return next;
}).pipe(Atom.withLabel("nitro:tare-library:environments"));

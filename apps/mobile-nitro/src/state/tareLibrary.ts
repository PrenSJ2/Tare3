import { createTareCapabilitiesEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-capabilities";
import { createTareLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-library";
import { createTareMemoryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-memory";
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

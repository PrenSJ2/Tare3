import { createTareCapabilitiesEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-capabilities";
import { createTareLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-library";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentThreadShells } from "./threads";

export const tareLibraryEnvironment = createTareLibraryEnvironmentAtoms(connectionAtomRuntime, {
  threadShell: environmentThreadShells.quietThreadShellAtom,
});

export const tareCapabilitiesEnvironment = createTareCapabilitiesEnvironmentAtoms(
  connectionAtomRuntime,
  tareLibraryEnvironment,
);
